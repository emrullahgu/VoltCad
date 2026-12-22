// Ü2.3 DXF "kaynak belge + yama" yazıcısı — saf mantık, DOM yok.
// Kaynak: src/dxf/sourcedoc.js · Bağlantı: src/dxf2004.js (writeDxf2004 sonunda) · Yükleme/arayüz: src/ext/dxfpatch.js
// Plan: docs/arastirma/2026-12-21-urunlesme-plani.md §4.2 · Belge: docs/features/dxfpatch.md
//
// VoltCAD'in açtığı DXF yine DXF olarak kaydedilirken kaynak kayıt sırası esas alınır:
//  - değişmeyen varlık / tablo kaydı / nesne → kaynaktan AYNEN (özgün satırlar; R2007 öncesinde ASCII dışı karakter \U+XXXX olur)
//  - değişen varlık → writeDxf2004'ün ürettiği kayıt (özgün tutamaçla); kaynağın uzantı sözlüğü / reaktör grubu korunur
//  - silinen varlık → çıkarılır; sahip olduğu nesneler (uzantı sözlüğü ağacı), GROUP üyeliği ve ACDSDATA kaydı temizlenir
//  - yeni varlık → writeDxf2004 kaydı; tutamaç kaynakta yoksa korunur, çakışırsa $HANDSEED'in üstünden yenisi verilir
//  - HEADER: yalnız VoltCAD'in yönettiği değişkenler (INSUNITS, LTSCALE, PSLTSCALE, eklenti kancaları; değişiklik varsa EXTMIN/EXTMAX)
//    ve gerekirse $HANDSEED değişir · TABLES: kayıt bazında birleştirme (yeni katman/stil/blok kaydı eklenir, değişen katman yamanır)
//  - OBJECTS: kaynak aynen; VoltCAD verisi (VOLTCAD_* kök sözlük girdileri) değiştiyse yenilenir; yeni grup / sözlük girdisi eklenir
// Yeni kayıtların ihtiyaç duyduğu tablo kayıtları, bloklar, nesneler ve CLASS kayıtları "kapanış" ile çekilir (tutamaç ve ad başvuruları).
// Uygun olmayan durumda (kaynak yok/bozuk, R12, DXFPASS = 0, pafta yapısı değişti, hata) null döner: çağıran tam yeniden yazar.
import { contentHash, normHandle } from '../dxfident.js';
import { passOptions } from '../dxfpass.js';
import { registry as EXT } from '../ext-api.js';
import { nearestAci, hexToRgb, ACI } from '../colors.js';
import { DXF2004_TEMPLATE } from '../dxf-template.js';
import {
  parseSource, docFromPairs, recVal, sectionOf, sourceTables, sourceBlocks, groupEntities, nodIndex, dictEntries, sourceLayouts,
  asciiEscape, normH, isPointerCode, MIN_VERSION, decodeU, nameKey,
} from './sourcedoc.js';
import { gcRecordPairs, GC_XRECORD } from '../gcdxf.js';
import { plcRecordPairs, PLC_XRECORD } from '../plcdxf.js';
import { refdesRecordPairs, REFDES_XRECORD } from '../refdesdxf.js';
import { INDEX_DICT } from '../layerstates.js';

export const patchOptions = { enabled: true };
/** Son DXF kaydının yama raporu (arayüz ve testler): {mode: 'patch' | 'fallback', reason?, …sayılar} */
export let lastPatchReport = null;

const decU = decodeU;
/** Ad anahtarı: \U+XXXX kaçışı çözülür (yazıcı ve R2007 öncesi kaynak Türkçe adı kaçışla, belge ise düz yazar), büyük harf */
const up = nameKey;
const SPACE_RE = /^\*(model|paper)_space/i;
const DICT_TYPES = new Set(['DICTIONARY', 'ACDBDICTIONARYWDFLT']);
const UID_RE = /[0-9a-z]{25}/g;

// ---------------------------------------------------------------- yükleme anı durumu

/** Belgedeki varlıklar: anahtar → nesne ('s|H' model + pafta, 'v|H' pafta penceresi, 'b|AD|H' blok tanımı) */
export function stateKeys(doc) {
  const m = new Map();
  const add = (pfx, e) => { const h = normHandle(e?.handle); if (h) { const k = pfx + '|' + h; if (!m.has(k)) m.set(k, e); } };
  for (const it of doc?.items?.values?.() || []) add('s', it?.e);
  for (const L of doc?.layouts || []) {
    if (L?._doc) { for (const it of L._doc.items.values()) add('s', it?.e); } else for (const e of L?.entities || []) add('s', e);
    for (const vp of L?.viewports || []) add('v', vp);
  }
  for (const [name, b] of doc?.blocks || []) {
    if (SPACE_RE.test(name)) continue;
    const pfx = 'b|' + up(name);
    for (const e of b?.entities || []) add(pfx, e);
  }
  return m;
}

const layerState = (L) => ({ name: L.name, tr: Number(L.transparency) || 0, color: L.color, off: !!L.off, frozen: !!L.frozen, locked: !!L.locked, lt: L.lt || '', lw: L.lw ?? null });
const layoutSig = (doc) => (doc?.layouts || []).map((l) => up(l.name)).join('\u0000');
/** Blok başlığı: taban noktası ve eklenti başlığı (dış referans bayrakları + yolu) */
function blockInfo(doc, b, name) {
  for (const fn of EXT.blockWriteHooks || []) { try { const r = fn(b, name, doc); if (r) return { flags: r.flags || 0, path: r.path || '' }; } catch { /* yok say */ } }
  return { flags: 0, path: '' };
}
const blockSig = (doc, b, name) => ({ p: contentHash({ p: b?.basePoint || null }), ...blockInfo(doc, b, name) });
const idEnc = (v) => String(v ?? '');
/** VoltCAD'in kök sözlükte sakladığı veriler belgede dolu mu (son öğe silinince yazıcı kayıt üretmez → kaynaktaki de çıkarılır) */
const OWN_NOD = {
  [GC_XRECORD]: (doc) => !!gcRecordPairs(doc, idEnc),
  [PLC_XRECORD]: (doc) => !!plcRecordPairs(doc?.vcPlc),
  [REFDES_XRECORD]: (doc) => !!refdesRecordPairs(doc?.vcRefdes),
  [INDEX_DICT]: (doc) => doc?.layerStates instanceof Map && doc.layerStates.size > 0,
};
const ownNod = (doc) => { const o = new Set(); for (const [k, fn] of Object.entries(OWN_NOD)) { try { if (fn(doc)) o.add(k); } catch { o.add(k); } } return o; };

/**
 * Yükleme sonrası (tüm yükleme kancalarından sonra) durum görüntüsü: değişiklik algısı içerik özetiyle (dxfident contentHash).
 */
export function takeSnapshot(doc) {
  const ents = new Map();
  for (const [k, e] of stateKeys(doc)) ents.set(k, contentHash(e));
  const blocks = new Map();
  for (const [name, b] of doc?.blocks || []) if (!SPACE_RE.test(name)) blocks.set(up(name), blockSig(doc, b, name));
  const layers = new Map(), luid = new Map();
  for (const L of doc?.layers?.values?.() || []) { layers.set(up(L.name), layerState(L)); if (L.uid) luid.set(L.uid, up(L.name)); }
  // VoltCAD'in kendi modeliyle düzenlediği tablo/sözlük verisi: yazı stilleri, çizgi tipleri, katman durumları (kayıt bazında fark için)
  const styles = new Map(), ltypes = new Map(), lstates = new Map();
  for (const [k, st] of doc?.textStyles || []) styles.set(up(k), contentHash(st));
  for (const [k, def] of doc?.ltypes || []) ltypes.set(up(k), contentHash(def));
  if (doc?.layerStates instanceof Map) for (const [k, s] of doc.layerStates) lstates.set(k, contentHash(s));
  const groups = new Map();
  if (doc?.groups instanceof Map) for (const [k, g] of doc.groups) groups.set(up(k), { name: g.name, desc: g.desc || '', selectable: g.selectable !== false, unnamed: !!g.unnamed, ids: [...(g.ids || [])] });
  return { ents, blocks, layers, luid, styles, ltypes, lstates, groups, own: ownNod(doc), layouts: layoutSig(doc), hdr: { units: doc?.units, ltscale: doc?.ltscale, psltscale: doc?.psltscale } };
}

/** Bu yazımda yama yolu denenecek mi */
export function patchActive(doc, opts = {}) {
  return !!(patchOptions.enabled && passOptions.enabled && opts?.patch !== false && doc && !doc.isPaper && doc._srcDxf?.text && doc._srcSnap);
}

/** Yama yolunda kaynaktan aynen yazılacak (değişmemiş) varlık nesneleri — kayıp raporu için */
export function patchUnchanged(doc, opts = {}) {
  const out = new Set();
  const snap = doc?._srcSnap;
  if (!patchActive(doc, opts) || !snap) return out;
  for (const [k, e] of stateKeys(doc)) { const h = snap.ents.get(k); if (h && contentHash(e) === h) out.add(e); }
  return out;
}

let TPL = null;
/** DXF 2004 şablonunun sabit tutamaçları (şablon kayıtları kaynağa ancak bir başvuru gerektirirse eklenir) */
function templateHandles() {
  if (TPL) return TPL;
  TPL = new Set();
  const L = DXF2004_TEMPLATE.split(/\r\n|\r|\n/);
  for (let i = 0; i + 1 < L.length; i += 2) { const c = parseInt(L[i], 10); if (c === 5 || c === 105) { const h = normH(L[i + 1]); if (h) TPL.add(h); } }
  return TPL;
}

// ---------------------------------------------------------------- yardımcılar

/** Başlık değişkenleri: AD → {k (9 çifti), to (sonraki 9 / kayıt sonu)} */
function headerVars(D) {
  const sec = sectionOf(D, 'HEADER');
  const out = new Map();
  if (!sec) return out;
  const r = D.recs[sec.a];
  let last = null;
  for (let k = r.s + 2; k < r.e; k++) {
    if (D.code[k] !== 9) continue;
    if (last) last.to = k;
    last = { k, to: r.e };
    const nm = D.vl[k].trim();
    if (!out.has(nm)) out.set(nm, last);
  }
  return out;
}
const numEq = (a, b) => { const x = Number(a), y = Number(b); if (!Number.isFinite(x) || !Number.isFinite(y)) return String(a).trim() === String(b).trim(); return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y)); };

/** Sahiplik ağacı (350/360 + sahip 330 eşleşmesi): kayıt dizinleri, kök önce */
function subtree(D, rootH) {
  const out = [], seen = new Set();
  const q = [rootH];
  while (q.length && out.length < 50000) {
    const h = q.shift();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    const i = D.byHandle.get(h);
    if (i == null) continue;
    out.push(i);
    const r = D.recs[i];
    for (let k = r.s + 1; k < r.e; k++) {
      const c = D.code[k];
      if (c !== 350 && c !== 360) continue;
      const ch = normH(D.vl[k]);
      const ci = ch && !seen.has(ch) ? D.byHandle.get(ch) : null;
      if (ci != null && D.recs[ci].own === h) q.push(ch);
    }
  }
  return out;
}

/** Kaydın tutamaç dışı içeriği (karşılaştırma için): [[kod, değer]] — 5/105, işaretçiler ve 102 grupları hariç */
function plainContent(D, i) {
  const r = D.recs[i], out = [r.type];
  let grp = false;
  for (let k = r.s + 1; k < r.e; k++) {
    const c = D.code[k];
    if (c === 102) { grp = D.vl[k].trim().startsWith('{'); continue; }
    if (grp || c === 5 || c === 105 || isPointerCode(c)) continue;
    out.push(c + '=' + decU(D.vl[k].trim()));
  }
  return out.join('\u0001');
}

// ---------------------------------------------------------------- ana yol

/**
 * writeDxf2004'ün tam çıktısı (P: grup çiftleri) + yükleme anı durumu → kaynak üzerine yamanmış DXF metni; uygun değilse null.
 * ctx: {marks: Map(kayıt başı çifti → {h, blk, lay}), docBlocks: Set(yazıcının yazdığı belge blokları)}
 */
export function patchDxf(doc, P, ctx = {}) {
  try {
    const r = patchCore(doc, P, ctx);
    if (typeof r === 'string') return r;
    lastPatchReport = { mode: 'fallback', reason: r?.reason || 'unknown' };
    return null;
  } catch (err) {
    console.warn('DXF yama yazımı başarısız, tam yeniden yazım kullanılıyor', err);
    lastPatchReport = { mode: 'fallback', reason: 'error', error: String(err?.message || err) };
    return null;
  }
}

function patchCore(doc, P, ctx) {
  const src = doc._srcDxf, snap = doc._srcSnap;
  if (!src?.text || !snap) return { reason: 'nosource' };
  const S = parseSource(src.text);
  if (!S) return { reason: 'parse' };
  if (!S.acadver || S.acadver < MIN_VERSION) return { reason: 'version' };
  if (layoutSig(doc) !== snap.layouts) return { reason: 'layouts' };
  const F = docFromPairs(P);
  if (!F) return { reason: 'fresh' };
  const sEnt = sectionOf(S, 'ENTITIES'), sObj = sectionOf(S, 'OBJECTS'), sTabSec = sectionOf(S, 'TABLES'), sBlkSec = sectionOf(S, 'BLOCKS');
  if (!sEnt || !sObj || !sTabSec || !sBlkSec) return { reason: 'sections' };
  const marks = ctx.marks || new Map();
  const docBlocks = new Set([...(ctx.docBlocks || [])].map(up));
  const cur = stateKeys(doc);
  const tpl = templateHandles();
  const stats = { kept: 0, foreign: 0, changed: 0, added: 0, deleted: 0, notWritten: 0, vpChanged: 0, layersPatched: 0, layersAdded: 0, layersDropped: 0,
    blocksDropped: 0, objAdded: 0, objReplaced: 0, objDropped: 0, tabAdded: 0, uidAdded: 0, hdr: 0, handlesNew: 0,
    layersRenamed: 0, tabPatched: 0, tabDropped: 0, tabNotWritten: 0, symKept: 0, lsChanged: 0, groupsDropped: 0 };
  const keptSymbols = []; // silinmek istenen ama korunan kaynak kayıtlarının başvurduğu semboller: 'LAYER:AD' …

  // ---------- kaynak yapısı
  const sT = sourceTables(S), fT = sourceTables(F);
  const sTab = new Map(sT.map((t) => [t.name, t])), fTab = new Map(fT.map((t) => [t.name, t]));
  const sB = sourceBlocks(S), fB = sourceBlocks(F);
  const sBlkByName = new Map(), sBlkByBr = new Map();
  for (const b of sB) { if (!sBlkByName.has(up(b.name))) sBlkByName.set(up(b.name), b); if (b.br) sBlkByBr.set(b.br, b); }
  const brName = new Map();
  for (const i of sTab.get('BLOCK_RECORD')?.recs || []) { const r = S.recs[i]; if (r.h) brName.set(r.h, up(recVal(S, r, 2))); }
  const sLay = sourceLayouts(S), fLay = sourceLayouts(F);

  // ---------- düzenleme kayıtları (kaynak üzerinde)
  const drop = new Set();         // atlanan kaynak kayıtları
  const repl = new Map();         // kaynak grup başı → {g: kaynak grup, f: taze grup}
  const objRepl = new Map();      // kaynak nesne kaydı → taze kayıt (aynı tutamaçla)
  const before = new Map();       // kaynak kayıt dizini → önüne yazılacak taze kayıtlar [fi]
  const pe = new Map();           // kaynak çift dizini → {to, pairs: [[kod|kodSatırı, değer]]}
  const recAppend = new Map();    // kaynak kayıt dizini → sonuna eklenecek çiftler
  const deleted = new Set();      // silinen kaynak tutamaçları
  const addBefore = (i, fi) => { if (!before.has(i)) before.set(i, []); before.get(i).push(fi); };
  const appendPairs = (i, pairs) => { if (!recAppend.has(i)) recAppend.set(i, []); recAppend.get(i).push(...pairs); };
  const dropRec = (i) => { drop.add(i); const h = S.recs[i].h; if (h) deleted.add(h); };
  const tabDelta = new Map();     // tablo adı → kayıt sayısı farkı

  // ---------- taze (yazıcı) varlık grupları
  const groupsByMark = new Map();
  const markOrder = [];
  for (const secName of ['BLOCKS', 'ENTITIES']) {
    const sec = sectionOf(F, secName);
    if (!sec) continue;
    for (let i = sec.a + 1; i < sec.b; i++) {
      const r = F.recs[i];
      const m = marks.get(P[r.s]);
      if (!m) continue;
      if (m.blk && !docBlocks.has(up(m.blk))) continue; // yazıcının ürettiği blok (ölçü *D, *U sarmalayıcı): blokla birlikte alınır
      let g = groupsByMark.get(m);
      if (!g) { g = { m, recs: [], key: null, used: false }; groupsByMark.set(m, g); markOrder.push(g); }
      g.recs.push(i);
    }
  }
  const fg = new Map();
  for (const g of markOrder) {
    const h = normH(g.m.h);
    if (!h) continue;
    g.key = (g.m.blk ? 'b|' + up(g.m.blk) : 's') + '|' + h;
    g.h = h;
    if (!fg.has(g.key)) fg.set(g.key, g);
  }

  // ---------- silinen bloklar (aday): korunan kaynak kayıtları başvurmuyorsa varlık döngüsünden sonra çıkarılır
  const curBlocks = new Set([...(doc.blocks?.keys?.() || [])].map(up));
  const droppedBlocks = new Set(); // çıkarılan ya da çıkarılmak üzere olan (içerikleri varlık döngüsünde işlenmez)
  const blockCand = [];
  for (const b of sB) {
    const nu = up(b.name);
    if (SPACE_RE.test(b.name) || !snap.blocks.has(nu) || curBlocks.has(nu)) continue;
    blockCand.push(b);
    droppedBlocks.add(b);
  }
  // blok taban noktası değişti → BLOCK kaydının 10/20/30 grupları
  for (const b of sB) {
    const nu = up(b.name);
    if (SPACE_RE.test(b.name) || droppedBlocks.has(b) || !snap.blocks.has(nu)) continue;
    const db = doc.blocks.get(b.name) || [...doc.blocks.entries()].find(([k]) => up(k) === nu)?.[1];
    if (!db) continue;
    const was = snap.blocks.get(nu), now = blockSig(doc, db, db.name || b.name);
    if (was.p === now.p && was.flags === now.flags && was.path === now.path) continue;
    const r = S.recs[b.begin], bp = db.basePoint || {};
    if (was.flags !== now.flags || was.path !== now.path) { // dış referans: yol / bindirme değişti, bağlandı (BIND) ya da eklendi
      let k70 = -1, k1 = -1;
      for (let k = r.s + 1; k < r.e; k++) { if (S.code[k] === 70 && k70 < 0) k70 = k; else if (S.code[k] === 1 && k1 < 0) k1 = k; }
      if (k70 >= 0) pe.set(k70, { to: k70 + 1, pairs: [[S.cl[k70], String(((parseInt(S.vl[k70], 10) || 0) & ~60) | now.flags)]] });
      if (k1 >= 0) pe.set(k1, { to: k1 + 1, pairs: [[S.cl[k1], now.path]] });
      else if (now.path) appendPairs(b.begin, [[1, now.path]]);
    }
    if (was.p !== now.p) for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k];
      if (c === 10 || c === 20 || c === 30) pe.set(k, { to: k + 1, pairs: [[S.cl[k], fmtNum(c === 10 ? bp.x : c === 20 ? bp.y : bp.z)]] });
    }
    stats.changed++;
  }

  // ---------- varlıklar: kaynak sırasıyla
  const srcKeys = new Set();
  const keptE = []; // [{g, e}] değişmeyen VoltCAD varlıkları (UID kalıcılığı için)
  const containers = [{ pfx: 's', groups: groupEntities(S, sEnt.a + 1, sEnt.b) }];
  for (const b of sB) if (!droppedBlocks.has(b)) containers.push({ pfx: SPACE_RE.test(b.name) ? 's' : 'b|' + up(b.name), groups: b.groups });
  for (const c of containers) {
    for (const g of c.groups) {
      const r = S.recs[g[0]], h = r.h;
      if (!h) { stats.foreign++; continue; }
      const key = c.pfx + '|' + h;
      srcKeys.add(key);
      const f = fg.get(key);
      if (snap.ents.has(key)) {
        const e = cur.get(key);
        if (!e) { for (const i of g) dropRec(i); stats.deleted++; continue; }
        if (f) f.used = true;
        if (contentHash(e) === snap.ents.get(key)) { stats.kept++; keptE.push({ g, e, f }); continue; }
        if (!f) { stats.notWritten++; continue; } // yazıcı bu nesneyi yazmadı: kaynak korunur (değişiklik kayıp raporunda)
        repl.set(g[0], { g, f });
        for (let k = 1; k < g.length; k++) drop.add(g[k]);
        stats.changed++;
        continue;
      }
      if (c.pfx === 's' && snap.ents.has('v|' + h)) { // pafta penceresi: yazıcı özgün tutamacı taşımaz → değişiklik yazılamaz
        const e = cur.get('v|' + h);
        if (!e) { for (const i of g) dropRec(i); stats.deleted++; } else if (contentHash(e) !== snap.ents.get('v|' + h)) stats.vpChanged++;
        else stats.kept++;
        continue;
      }
      if (f) f.used = true;
      stats.foreign++; // VoltCAD'in yüklemediği kayıt (ör. genel pafta penceresi, okunamayan tür): aynen
    }
  }

  // ---------- kaynakta kalan kayıtların sembol başvuruları (silinen katman/blok/stil/çizgi tipi hâlâ kullanılıyor mu)
  // ad (8 katman, 6 çizgi tipi, 7 yazı stili, INSERT/DIMENSION 2 blok) ve tutamaç (330 sahip/reaktör dışı işaretçiler) başvuruları;
  // VoltCAD'in yeniden ürettiği VOLTCAD_* kök sözlük ağaçları sayılmaz.
  const refs = buildRefs(S);
  const candOf = new Map(); // silinmek istenen bloğun kayıtları → blok
  for (const b of blockCand) {
    for (let i = b.begin; i <= b.end; i++) candOf.set(i, b);
    const bri = sTab.get('BLOCK_RECORD')?.byName.get(up(b.name));
    if (bri != null) candOf.set(bri, b);
  }
  /** Başvuran kaydın durumu: 'gone' (kendisi ya da sahibi siliniyor), silinmek istenen blok ya da null (kaynakta kalıyor) */
  const holderOf = (i, self) => {
    for (let n = 0; i != null && n < 64; n++) {
      if (i === self || drop.has(i)) return 'gone';
      const b = candOf.get(i);
      if (b) return b;
      const o = S.recs[i].own;
      i = o ? S.byHandle.get(o) : null;
    }
    return null;
  };
  const refList = (table, name, h) => [...(refs.name.get(table + '|' + up(name)) || []), ...((h && refs.h.get(h)) || [])].filter((i) => !repl.has(i));
  if (blockCand.length) { // korunan kayıttan (doğrudan ya da korunan başka blok üzerinden) erişilen blok kalır
    const edges = new Map(), keep = [];
    for (const b of blockCand) {
      const bri = sTab.get('BLOCK_RECORD')?.byName.get(up(b.name));
      for (const i of refList('BLOCK', b.name, bri != null ? S.recs[bri].h : null)) {
        const c = holderOf(i);
        if (c === 'gone' || c === b) continue;
        if (c) { if (!edges.has(c)) edges.set(c, []); edges.get(c).push(b); } else keep.push(b);
      }
    }
    const kept = new Set(keep);
    while (keep.length) for (const c of edges.get(keep.pop()) || []) if (!kept.has(c)) { kept.add(c); keep.push(c); }
    candOf.clear();
    for (const b of blockCand) {
      if (kept.has(b)) { droppedBlocks.delete(b); stats.symKept++; keptSymbols.push('BLOCK:' + decU(b.name)); continue; } // kaynak blok aynen kalır
      const bri = sTab.get('BLOCK_RECORD')?.byName.get(up(b.name));
      for (let i = b.begin; i <= b.end; i++) dropRec(i);
      if (bri != null) { dropRec(bri); tabDelta.set('BLOCK_RECORD', (tabDelta.get('BLOCK_RECORD') || 0) - 1); }
      stats.blocksDropped++;
    }
  }
  /** Silinmek istenen sembol tablosu kaydı: başvuran korunan kayıt varsa kalır (rapor), yoksa çıkarılır */
  const dropSymbol = (table, si, name, skip = null) => {
    if (refList(table, name, S.recs[si].h).some((i) => !skip?.has(i) && holderOf(i, si) !== 'gone')) { stats.symKept++; keptSymbols.push(table + ':' + decU(recVal(S, S.recs[si], 2) ?? name)); return false; }
    dropRec(si); tabDelta.set(table, (tabDelta.get(table) || 0) - 1);
    return true;
  };

  // ---------- katman adı değişikliği (UID ile): kaynak kayıt yerinde yeniden adlandırılır (tutamaç, XDATA, uzantı sözlüğü kalır)
  const sLayer = sTab.get('LAYER'), fLayer = fTab.get('LAYER');
  const curLayers = new Map();
  for (const L of doc.layers?.values?.() || []) curLayers.set(up(L.name), L);
  const layerRenames = new Map(); // yeni AD → {si, old}
  for (const [nu, L] of curLayers) {
    if (snap.layers.has(nu) || sLayer?.byName.has(nu) || !L.uid) continue;
    const old = snap.luid?.get(L.uid);
    const si = old != null ? sLayer?.byName.get(old) : null;
    if (si == null || curLayers.has(old) || old === '0') continue;
    layerRenames.set(nu, { si, old });
  }

  // ---------- tutamaç eşlemesi (taze → çıktı)
  const M = new Map();
  const usedOut = new Set(S.byHandle.keys());
  let seedOut = Math.max(S.handseed || 0, S.maxHandle + 1, 1);
  const alloc = () => { let h; do h = (seedOut++).toString(16).toUpperCase(); while (usedOut.has(h)); usedOut.add(h); stats.handlesNew++; return h; };
  const setM = (fh, sh) => { if (fh && sh && !M.has(fh)) M.set(fh, sh); };
  // eşleşen kayıtların tek değerli işaretçileri birbirine eşlenir (ör. katmanın çizim stili, düzenin blok kaydı)
  const align = (fi, si) => {
    const one = (D, i) => { const r = D.recs[i], o = new Map(); for (let k = r.s + 1; k < r.e; k++) { const c = D.code[k]; if (c === 5 || c === 105 || !isPointerCode(c)) continue; o.set(c, o.has(c) ? null : normH(D.vl[k])); } return o; };
    const a = one(F, fi), b = one(S, si);
    for (const [c, v] of a) { const w = b.get(c); if (v && w) setM(v, w); }
  };
  // tablolar ve kayıtlar (ada göre)
  for (const ft of fT) {
    const st = sTab.get(ft.name);
    if (!st) continue;
    setM(F.recs[ft.head].h, S.recs[st.head].h);
    for (const fi of ft.recs) {
      const nm = up(recVal(F, F.recs[fi], 2));
      const si = nm ? st.byName.get(nm) ?? (ft.name === 'LAYER' ? layerRenames.get(nm)?.si : null) : null;
      if (si == null || drop.has(si)) continue;
      setM(F.recs[fi].h, S.recs[si].h);
      align(fi, si);
    }
  }
  // paftalar (ada göre) ve blok kayıtları
  for (const [nm, fl] of fLay) {
    const sl = sLay.get(nm);
    if (!sl) continue;
    M.set(F.recs[fl.rec].h, S.recs[sl.rec].h);
    if (fl.br && sl.br) M.set(fl.br, sl.br);
  }
  // yazıcının ürettiği anonim blok adı kaynakta varsa yeni ad verilir
  const renames = new Map();
  {
    const taken = new Set([...sBlkByName.keys(), ...fB.map((b) => up(b.name))]);
    for (const fb of fB) {
      const nu = up(fb.name);
      if (!fb.name.startsWith('*') || SPACE_RE.test(fb.name) || docBlocks.has(nu) || !sBlkByName.has(nu)) continue;
      const pre = /^\*([A-Z]+)/i.exec(fb.name)?.[1] || 'U';
      let n = 1, nn;
      do nn = `*${pre}${n++}`; while (taken.has(up(nn)));
      taken.add(up(nn));
      renames.set(fb.name, nn);
    }
  }
  const fBlkByName = new Map();
  for (const fb of fB) fBlkByName.set(up(renames.get(fb.name) ?? fb.name), fb);
  for (const fb of fB) {
    const nu = up(renames.get(fb.name) ?? fb.name);
    const sb = (fb.br && M.has(fb.br) && sBlkByBr.get(M.get(fb.br))) || (!renames.has(fb.name) && sBlkByName.get(nu));
    if (!sb || droppedBlocks.has(sb)) continue;
    setM(F.recs[fb.begin].h, S.recs[sb.begin].h);
    setM(F.recs[fb.end].h, S.recs[sb.end].h);
    if (fb.br && sb.br) setM(fb.br, sb.br);
  }
  // varlıklar: özgün tutamaç
  for (const g of markOrder) {
    if (!g.h) continue;
    const fh = F.recs[g.recs[0]].h;
    if (!fh) continue;
    if (srcKeys.has(g.key) && g.used) { M.set(fh, g.h); continue; }
    if (!S.byHandle.has(g.h) && !usedOut.has(g.h)) { M.set(fh, g.h); usedOut.add(g.h); }
  }

  // ---------- kök sözlük ve sözlükler
  const sNodI = nodIndex(S), fNodI = nodIndex(F);
  const seeds = [];    // ilk içe alınacak taze kayıtlar [fi, yer]
  const groupCmp = []; // [fi, si] eşleşen GROUP nesneleri
  const replacedRoots = new Set();
  const matchDict = (fi, si, depth) => {
    if (depth > 16) return;
    const fr = F.recs[fi], sr = S.recs[si];
    if (!DICT_TYPES.has(fr.type) || !DICT_TYPES.has(sr.type)) return;
    const ses = new Map(dictEntries(S, sr).map((e) => [up(e.key), e])); // sözlük anahtarı büyük/küçük harf duyarsız
    for (const fe of dictEntries(F, fr)) {
      const se = ses.get(up(fe.key));
      const fci = fe.h != null ? F.byHandle.get(fe.h) : null;
      if (fci == null) continue;
      if (se && se.h != null) {
        const sci = S.byHandle.get(se.h);
        if (sci == null) continue;
        setM(fe.h, se.h);
        if (DICT_TYPES.has(F.recs[fci].type)) matchDict(fci, sci, depth + 1);
        else { align(fci, sci); if (F.recs[fci].type === 'GROUP' && S.recs[sci].type === 'GROUP') groupCmp.push([fci, sci, se, fe]); }
      } else if (!tpl.has(fe.h)) {
        for (const i of subtree(F, fe.h)) seeds.push([i, 'obj']);
      }
    }
  };
  let uidNod = null, uidRepl = null;
  if (sNodI >= 0 && fNodI >= 0) {
    setM(F.recs[fNodI].h, S.recs[sNodI].h);
    const sNodL = dictEntries(S, S.recs[sNodI]);
    const sNodE = new Map(sNodL.map((e) => [up(e.key), e]));
    const fNodK = new Set(dictEntries(F, F.recs[fNodI]).map((e) => up(e.key)));
    // VoltCAD verisinin son öğesi silindi (yazıcı kayıt üretmedi): kaynaktaki eski kayıt çıkarılır, yoksa silinen veri geri gelirdi
    const ownNow = ownNod(doc);
    for (const k of snap.own || []) {
      const se = sNodE.get(k);
      if (!se?.h || ownNow.has(k) || fNodK.has(k)) continue;
      const list = subtree(S, se.h);
      if (list.length) { for (const i of list) dropRec(i); stats.objReplaced++; }
    }
    // çözülen (UNGROUP) ya da adı değişen gruplar: kaynak GROUP kaydı çıkarılır
    const gd = sNodE.get('ACAD_GROUP'), gdi = gd?.h ? S.byHandle.get(gd.h) : null;
    if (gdi != null && snap.groups && doc.groups instanceof Map) {
      const cg = new Set([...doc.groups.keys()].map(up));
      for (const e of dictEntries(S, S.recs[gdi])) {
        const gi = e.h && snap.groups.has(up(e.key)) && !cg.has(up(e.key)) ? S.byHandle.get(e.h) : null;
        if (gi != null && S.recs[gi].type === 'GROUP') { dropRec(gi); stats.groupsDropped++; }
      }
    }
    for (const fe of dictEntries(F, F.recs[fNodI])) {
      if (fe.h == null || F.byHandle.get(fe.h) == null) continue;
      const se = sNodE.get(up(fe.key));
      const own = /^VOLTCAD/i.test(fe.key);
      if (se && se.h != null && S.byHandle.has(se.h)) {
        if (!own) { setM(fe.h, se.h); matchDict(F.byHandle.get(fe.h), S.byHandle.get(se.h), 0); continue; }
        const fs = subtree(F, fe.h), ss = subtree(S, se.h);
        const same = fs.length === ss.length && fs.every((fi, k) => plainContent(F, fi) === plainContent(S, ss[k]));
        if (same) { fs.forEach((fi, k) => setM(F.recs[fi].h, S.recs[ss[k]].h)); continue; }
        // VoltCAD verisi değişti: kaynak alt ağaç çıkar, taze ağaç aynı kök tutamaçla yazılır
        // (VOLTCAD_UID: katman/blok UID tablosu yalnız başka bir değişiklik varsa yenilenir — değişmeyen kayıt aynen kalsın)
        const replace = () => {
          for (const si of ss) drop.add(si);
          M.set(fe.h, se.h);
          replacedRoots.add(se.h);
          stats.objReplaced++;
          return fs;
        };
        if (up(fe.key) === 'VOLTCAD_UID') uidRepl = replace;
        else for (const fi of replace()) seeds.push([fi, 'obj']);
      } else if (!tpl.has(fe.h)) {
        const list = subtree(F, fe.h);
        if (up(fe.key) === 'VOLTCAD_UID') uidNod = list; // yalnız başka bir değişiklik varsa (aşağıda)
        else for (const fi of list) seeds.push([fi, 'obj']);
      }
    }
  }

  // ---------- katmanlar (belge durumu)
  const ltNeed = []; // yamalanan katmanların kaynakta olmayabilecek çizgi tipleri (kapanışta LTYPE kaydı çekilir)
  const renamedOld = new Set(), ltMoved = new Set(); // ltMoved: çizgi tipi değişen katman kayıtları (kaynaktaki eski ad artık başvuru değil)
  for (const [nu, L] of curLayers) {
    const rn = layerRenames.get(nu);
    if (rn) {
      const r = S.recs[rn.si];
      // kaynakta kalan kayıtlar (VoltCAD'in yüklemediği varlıklar, $CLAYER …) yeni adı izler
      for (const i of refs.name.get('LAYER|' + rn.old) || []) {
        if (drop.has(i) || repl.has(i)) continue;
        const ri = S.recs[i];
        for (let k = ri.s + 1; k < ri.e; k++) if ((S.code[k] === 8 || S.code[k] === 1003) && up(S.vl[k]) === rn.old && !pe.has(k)) pe.set(k, { to: k + 1, pairs: [[S.cl[k], L.name]] });
      }
      renamedOld.add(rn.old);
      const was = snap.layers.get(rn.old), now = layerState(L);
      patchLayer(S, rn.si, was, now, pe);
      if (was.lt !== now.lt) { ltNeed.push(now.lt); ltMoved.add(rn.si); }
      if (was.tr !== now.tr) stats.tabNotWritten++;
      stats.layersRenamed++;
      continue;
    }
    const was = snap.layers.get(nu);
    const si = sLayer?.byName.get(nu);
    if (!was || si == null) {
      if (si != null) continue;
      const fi = fLayer?.byName.get(nu);
      if (fi != null) { seeds.push([fi, 'tab']); stats.layersAdded++; }
      continue;
    }
    const now = layerState(L);
    if (patchLayer(S, si, was, now, pe)) stats.layersPatched++;
    if (was.lt !== now.lt) { ltNeed.push(now.lt); ltMoved.add(si); }
    if (was.tr !== now.tr) stats.tabNotWritten++; // katman saydamlığını DXF yazıcısı desteklemiyor: rapor
  }
  for (const nu of snap.layers.keys()) {
    if (curLayers.has(nu) || nu === '0' || renamedOld.has(nu)) continue;
    const si = sLayer?.byName.get(nu);
    if (si != null && dropSymbol('LAYER', si, nu)) stats.layersDropped++;
  }

  // ---------- yazı stilleri ve çizgi tipleri (belge durumu): değişen kayıt yerinde yenilenir, yeni kayıt eklenir, silinen çıkarılır
  const tabRepl = new Map(); // kaynak tablo kaydı → taze kayıt (kaynak tutamaç, 102 grupları ve XDATA korunur)
  const hasXref = [...(doc.blocks?.values?.() || [])].some((b) => b?._xref?.status); // dış referansın getirdiği çizgi tipleri dosyaya ait değil
  const tableDiff = (table, cur, was, protect) => {
    const st = sTab.get(table), ft = fTab.get(table);
    if (!st || !was) return;
    for (const [k, v] of cur || []) {
      const nu = up(k), si = st.byName.get(nu), fi = ft?.byName.get(nu);
      if (si == null) { if (!was.has(nu)) { if (fi != null) seeds.push([fi, 'tab']); else if (!hasXref) stats.tabNotWritten++; } continue; } // yeni kayıt (stil kullanılmasa da; yazıcı kullanılmayan çizgi tipini yazmaz → rapor)
      if (!was.has(nu) || was.get(nu) === contentHash(v) || drop.has(si)) continue;
      if (fi == null) { stats.tabNotWritten++; continue; } // yazıcı kaydı üretmedi (ör. kullanılmayan çizgi tipi): kaynak korunur, raporlanır
      tabRepl.set(si, fi); stats.tabPatched++;
    }
    const curU = new Set([...(cur?.keys?.() || [])].map(up));
    for (const nu of was.keys()) {
      if (curU.has(nu) || protect.has(nu)) continue;
      const si = st.byName.get(nu);
      if (si != null && !drop.has(si) && dropSymbol(table, si, nu, table === 'LTYPE' ? ltMoved : null)) stats.tabDropped++;
    }
  };
  tableDiff('LTYPE', doc.ltypes, snap.ltypes, new Set(['BYLAYER', 'BYBLOCK', 'CONTINUOUS']));
  tableDiff('STYLE', doc.textStyles, snap.styles, new Set(['STANDARD']));

  // ---------- katman durumları (LAYER tablo başlığının uzantı sözlüğü → ACAD_LAYERSTATES): durum bazında fark
  const deferred = []; // eşleme (mapH) hazır olunca yapılacak kaynak düzenlemeleri
  const replImports = []; // yerinde yenilenen nesnelerin taze kayıtları (kapanış için)
  if (snap.lstates) {
    const curS = doc.layerStates instanceof Map ? doc.layerStates : new Map();
    const stHash = new Map([...curS].map(([k, v]) => [k, contentHash(v)]));
    // çizimden silinen katmanı içeren durum da yenilenir: yazıcı o katmanı atlar, VoltCAD dizin kaydı (VOLTCAD_LAYERSTATES) girdi sayısıyla eşleşir
    const stale = (k) => (curS.get(k)?.layers || []).some((L) => { const n = up(L.name); return snap.layers.has(n) && !curLayers.has(n); });
    for (const k of stHash.keys()) if (stale(k)) stHash.set(k, 'stale');
    const lsChanged = stHash.size !== snap.lstates.size || [...stHash].some(([k, v]) => snap.lstates.get(k) !== v);
    if (lsChanged && sLayer && fLayer) {
      stats.lsChanged++;
      const sHeadI = sLayer.head, fHeadI = fLayer.head;
      const sXd = xdictOf(S, sHeadI), fXd = xdictOf(F, fHeadI);
      const keyOf = (k) => foldName(decU(k));
      const lsdOf = (D, xd) => { const i = xd ? D.byHandle.get(xd) : null; if (i == null || !DICT_TYPES.has(D.recs[i].type)) return null; const e = dictEntries(D, D.recs[i]).find((x) => up(x.key) === 'ACAD_LAYERSTATES'); return e?.h && D.byHandle.has(e.h) ? e.h : null; };
      const sLsd = lsdOf(S, sXd), fLsd = lsdOf(F, fXd);
      const sXdI = sXd ? S.byHandle.get(sXd) : null;
      if (sLsd) { // kaynakta durum sözlüğü var: durum bazında
        const sLsdI = S.byHandle.get(sLsd);
        const sEnt = new Map(dictEntries(S, S.recs[sLsdI]).map((e) => [keyOf(e.key), e]));
        const fEnt = fLsd ? dictEntries(F, F.recs[F.byHandle.get(fLsd)]) : [];
        if (fXd && sXdI != null) setM(fXd, sXd);
        if (fLsd) setM(fLsd, sLsd);
        for (const fe of fEnt) {
          const k = keyOf(fe.key), se = sEnt.get(k);
          const fci = fe.h != null ? F.byHandle.get(fe.h) : null;
          if (fci == null) continue;
          const sci = se?.h != null ? S.byHandle.get(se.h) : null;
          if (sci == null) { for (const i of subtree(F, fe.h)) seeds.push([i, 'obj']); continue; } // yeni durum
          if (snap.lstates.get(k) === stHash.get(k)) { setM(fe.h, se.h); continue; } // değişmeyen durum: kaynak kaydı aynen
          objRepl.set(sci, fci); setM(fe.h, se.h); replImports.push(fci); stats.objReplaced++;
        }
        for (const [k, se] of sEnt) { // silinen durum (yüklenmişti, artık yok)
          if (!snap.lstates.has(k) || stHash.has(k) || se.h == null) continue;
          for (const i of subtree(S, se.h)) dropRec(i);
        }
      } else if (fLsd) { // kaynakta durum sözlüğü yok: taze ağaç eklenir
        if (sXdI != null && DICT_TYPES.has(S.recs[sXdI].type)) { setM(fXd, sXd); for (const i of subtree(F, fLsd)) seeds.push([i, 'obj']); }
        else if (!sXd && fXd) {
          for (const i of subtree(F, fXd)) seeds.push([i, 'obj']);
          const r = S.recs[sHeadI];
          let k5 = -1; for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 5) { k5 = k; break; }
          if (k5 >= 0) deferred.push(() => peInsertAfter(pe, S, k5, [[102, '{ACAD_XDICTIONARY'], [360, mapH(fXd)], [102, '}']]));
        } else stats.tabNotWritten++; // kaynak başlığın uzantı sözlüğü okunamadı: durumlar yazılamadı (rapor)
      }
    }
  }

  // ---------- değişen / yeni varlık grupları
  const esEnd = sEnt.b;
  const containerEnd = (m) => {
    if (m.blk) { const sb = sBlkByName.get(up(m.blk)); return sb && !droppedBlocks.has(sb) ? sb.end : null; }
    if (m.lay) {
      const L = sLay.get(up(m.lay));
      if (!L) return null;
      const nm = brName.get(L.br);
      if (nm === '*PAPER_SPACE' || nm === '*MODEL_SPACE') return esEnd;
      const sb = sBlkByBr.get(L.br);
      return sb && !droppedBlocks.has(sb) ? sb.end : esEnd;
    }
    return esEnd;
  };
  const imported = new Set(); // taze kayıt dizinleri
  const placeOf = new Map();  // fi → 'ent' | 'obj' | 'tab' | 'blk' | 'cls'
  const queue = [];
  const importRec = (fi, place) => { if (imported.has(fi)) return; imported.add(fi); placeOf.set(fi, place); queue.push(fi); };
  for (const { f } of repl.values()) for (const fi of f.recs) importRec(fi, 'ent');
  for (const fi of [...tabRepl.values(), ...replImports]) importRec(fi, 'repl'); // yerinde yazılır; işaretçileri kapanışa girer
  for (const g of markOrder) {
    if (g.used) continue;
    const end = containerEnd(g.m);
    if (end == null) continue; // yeni bloğun içeriği: blokla birlikte
    for (const fi of g.recs) { importRec(fi, 'ent'); addBefore(end, fi); }
    stats.added++;
  }
  for (const [fi, place] of seeds) importRec(fi, place);

  // ---------- kapanış: başvurulan tablo kayıtları, bloklar, nesneler
  const fTabOf = new Map(); // taze tablo kaydı → tablo adı
  for (const ft of fT) for (const fi of ft.recs) fTabOf.set(fi, ft.name);
  const importBlock = (nu) => {
    if (sBlkByName.has(nu) && !droppedBlocks.has(sBlkByName.get(nu))) return;
    const fb = fBlkByName.get(nu);
    if (!fb || imported.has(fb.begin)) return;
    for (let i = fb.begin; i <= fb.end; i++) importRec(i, 'blk');
    const bri = fTab.get('BLOCK_RECORD')?.recs.find((i) => up(renameOf(recVal(F, F.recs[i], 2))) === nu);
    if (bri != null) importRec(bri, 'tab');
  };
  const renameOf = (n) => renames.get(n) ?? n;
  const nameRef = (table, name) => {
    const nu = up(name);
    if (!nu || nu === 'BYLAYER' || nu === 'BYBLOCK') return;
    if (table === 'BLOCK_RECORD') { importBlock(up(renameOf(String(name).trim()))); return; }
    if (table === 'LAYER' && layerRenames.has(nu)) return; // kaynak kayıt yerinde yeniden adlandırıldı
    const st = sTab.get(table);
    if (st?.byName.has(nu) && !drop.has(st.byName.get(nu))) return;
    const fi = fTab.get(table)?.byName.get(nu);
    if (fi != null) importRec(fi, 'tab');
  };
  const NAME_REFS = { 8: 'LAYER', 6: 'LTYPE', 1001: 'APPID' };
  const fKids = new Map(); // taze sahip tutamacı → OBJECTS kayıtları (tek geçiş)
  { const os = sectionOf(F, 'OBJECTS'); if (os) for (let i = os.a + 1; i < os.b; i++) { const o = F.recs[i].own; if (o) { if (!fKids.has(o)) fKids.set(o, []); fKids.get(o).push(i); } } }
  const closure = () => {
    while (queue.length) {
      const fi = queue.pop();
      const r = F.recs[fi];
      for (let k = r.s + 1; k < r.e; k++) {
        const c = F.code[k];
        const isH = (c === 5 && r.type !== 'DIMSTYLE') || c === 105;
        if (!isH && isPointerCode(c)) {
          const h = normH(F.vl[k]);
          const ti = h && !M.has(h) ? F.byHandle.get(h) : null;
          if (ti == null || imported.has(ti)) continue;
          const tr = F.recs[ti];
          if (tr.sec === 'OBJECTS') importRec(ti, 'obj');
          else if (tr.sec === 'TABLES' && fTabOf.has(ti)) importRec(ti, 'tab');
          else if (tr.sec === 'BLOCKS' && tr.type === 'BLOCK') importBlock(up(renameOf(recVal(F, tr, 2) ?? '')));
          continue;
        }
        if (r.sec !== 'ENTITIES' && r.sec !== 'BLOCKS' && r.type !== 'LAYER') { if (c === 1001) nameRef('APPID', F.vl[k]); continue; }
        if (NAME_REFS[c] && !(c === 6 && r.type === 'BLOCK')) nameRef(NAME_REFS[c], F.vl[k]);
        else if (c === 7 && /^(TEXT|MTEXT|ATTDEF|ATTRIB)$/.test(r.type)) nameRef('STYLE', F.vl[k]);
        else if (c === 3 && /^(DIMENSION|LEADER|TOLERANCE|ARC_DIMENSION)$/.test(r.type)) nameRef('DIMSTYLE', F.vl[k]);
        else if (c === 2 && (r.type === 'INSERT' || r.type === 'DIMENSION')) nameRef('BLOCK_RECORD', F.vl[k]);
      }
      for (const i of r.h ? fKids.get(r.h) || [] : []) if (!imported.has(i) && !M.has(F.recs[i].h)) importRec(i, 'obj'); // sahip olduğu nesneler (uzantı sözlüğü ağacı vb.)
    }
  };
  for (const lt of ltNeed) nameRef('LTYPE', lt || 'CONTINUOUS'); // katmana kaynakta olmayan çizgi tipi verildi → LTYPE kaydı eklenir
  closure();
  const modified = () => stats.changed + stats.added + stats.deleted + stats.layersPatched + stats.layersAdded + stats.layersDropped + stats.blocksDropped + stats.objReplaced
    + stats.layersRenamed + stats.tabPatched + stats.tabDropped + stats.lsChanged + stats.groupsDropped > 0
    || [...imported].some((i) => placeOf.get(i) === 'obj');
  if ((uidNod || uidRepl) && modified()) { for (const fi of uidNod || uidRepl()) importRec(fi, 'obj'); closure(); }

  // ---------- UID kalıcılığı: VoltCAD verisinin başvurduğu değişmeyen varlıklara VOLTCAD XDATA eklenir
  const refUids = new Set();
  for (const fi of imported) { const r = F.recs[fi]; for (let k = r.s + 1; k < r.e; k++) { const c = F.code[k]; if (c === 1 || c === 1000 || c === 300 || c === 301 || c === 302 || c === 303) for (const m of F.vl[k].match(UID_RE) || []) refUids.add(m); } }
  if (refUids.size) {
    for (const { g, e, f } of keptE) {
      if (!e?.uid || !refUids.has(e.uid) || !f) continue;
      const sr = S.recs[g[0]];
      let hasVc = false;
      for (let k = sr.s + 1; k < sr.e; k++) if (S.code[k] === 1001 && up(S.vl[k]) === 'VOLTCAD') { hasVc = true; break; }
      if (hasVc) continue;
      const fr = F.recs[f.recs[0]];
      const xd = [];
      let on = false;
      for (let k = fr.s + 1; k < fr.e; k++) { if (F.code[k] === 1001) on = up(F.vl[k]) === 'VOLTCAD'; if (on) xd.push([F.code[k], F.vl[k]]); }
      if (!xd.length) continue;
      appendPairs(g[0], xd);
      stats.uidAdded++;
      nameRef('APPID', 'VOLTCAD');
    }
    closure();
  }

  // ---------- CLASS kayıtları: içe alınan türler için (kaynakta yoksa)
  const sCls = sectionOf(S, 'CLASSES'), fCls = sectionOf(F, 'CLASSES');
  if (fCls) {
    const have = new Set();
    if (sCls) for (let i = sCls.a + 1; i < sCls.b; i++) have.add(up(recVal(S, S.recs[i], 1)));
    const need = new Set([...imported].map((i) => F.recs[i].type));
    for (let i = fCls.a + 1; i < fCls.b; i++) { const nm = up(recVal(F, F.recs[i], 1)); if (nm && need.has(nm) && !have.has(nm)) importRec(i, 'cls'); }
  }

  // ---------- OBJECTS temizliği: silinen nesnelerin sahip olduğu nesneler, sözlük girdileri, grup üyeliği
  // (sahip → çocuk eşlemesi bir kez kurulur, silinen tutamaçlardan tek geçişte yürünür: kayıt sırası ne olursa olsun doğrusal)
  {
    const kids = new Map();
    for (let i = sObj.a + 1; i < sObj.b; i++) { const o = S.recs[i].own; if (o) { if (!kids.has(o)) kids.set(o, []); kids.get(o).push(i); } }
    const stack = [...deleted], seen = new Set(stack);
    while (stack.length) {
      for (const i of kids.get(stack.pop()) || []) {
        const h = S.recs[i].h;
        if (drop.has(i)) continue;
        dropRec(i); stats.objDropped++;
        if (h && !seen.has(h)) { seen.add(h); stack.push(h); }
      }
    }
  }
  const gone = (h) => h && deleted.has(h) && !replacedRoots.has(h);
  for (let i = sObj.a + 1; i < sObj.b; i++) {
    const r = S.recs[i];
    if (drop.has(i) || objRepl.has(i)) continue;
    if (DICT_TYPES.has(r.type)) {
      for (const e of dictEntries(S, r)) if (gone(e.h)) { pe.set(e.k, { to: e.k + 1, pairs: [] }); pe.set(e.p, { to: e.p + 1, pairs: [] }); }
    } else if (r.type === 'GROUP') {
      for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 340 && gone(normH(S.vl[k]))) pe.set(k, { to: k + 1, pairs: [] });
    }
  }
  // korunan kayıtların reaktör listesinden (102 {ACAD_REACTORS) silinen nesneler çıkarılır (ör. silinen ilişkili taramanın sınırı)
  if (deleted.size) {
    for (let i = 0; i < S.recs.length; i++) {
      const r = S.recs[i];
      if (drop.has(i) || repl.has(i) || objRepl.has(i)) continue;
      let on = false, sub = false;
      for (let k = r.s + 1; k < r.e; k++) {
        const c = S.code[k];
        if (c === 100) { sub = true; on = false; if (r.type !== 'XRECORD') break; continue; }
        // XRECORD verisindeki yumuşak işaretçi (ör. katman durumunda silinen katman): sıra bozulmasın diye boş tutamaç (0)
        if (sub) { if (c === 330 && gone(normH(S.vl[k])) && !pe.has(k)) pe.set(k, { to: k + 1, pairs: [[S.cl[k], '0']] }); continue; }
        if (c === 102) { on = S.vl[k].trim() === '{ACAD_REACTORS'; continue; }
        if (on && c === 330 && gone(normH(S.vl[k])) && !pe.has(k)) pe.set(k, { to: k + 1, pairs: [] });
      }
    }
  }
  const sAcds = sectionOf(S, 'ACDSDATA');
  if (sAcds && deleted.size) {
    for (let i = sAcds.a + 1; i < sAcds.b; i++) {
      const r = S.recs[i];
      if (r.type !== 'ACDSRECORD') continue;
      for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 320 && deleted.has(normH(S.vl[k]))) { drop.add(i); break; }
    }
  }

  // ---------- eşleme yardımcıları ve GROUP karşılaştırması
  const mapH = (h) => {
    if (M.has(h)) return M.get(h);
    if (!F.byHandle.has(h)) return h; // tazede tanımsız (kaynakta korunan nesneye başvuru)
    const n = alloc();
    M.set(h, n);
    return n;
  };
  const freshPairs = (fi) => {
    const r = F.recs[fi], o = [];
    const ren = r.type === 'BLOCK_RECORD' || r.type === 'BLOCK' || r.type === 'INSERT' || r.type === 'DIMENSION';
    for (let k = r.s; k < r.e; k++) {
      const c = F.code[k];
      let v = F.vl[k];
      if ((c === 5 && r.type !== 'DIMSTYLE') || c === 105 || isPointerCode(c)) { const h = normH(v); if (h) v = mapH(h); }
      else if (ren && (c === 2 || (c === 3 && r.type === 'BLOCK')) && renames.has(v)) v = renames.get(v);
      o.push([c, v]);
    }
    return o;
  };
  // GROUP: belgedeki tanım yükleme anına göre değiştiyse yenilenir; VoltCAD'in yüklemediği üyeler (pafta, bilinmeyen tür) kaynaktan korunur
  const groupExtra = new Map(); // kaynak GROUP kaydı → sona eklenecek üye çiftleri
  for (const [fi, si, se, fe] of groupCmp) {
    const nu = up(se.key), a = snap.groups?.get(nu), g = doc.groups instanceof Map ? doc.groups.get(nu) ?? [...doc.groups].find(([k]) => up(k) === nu)?.[1] : null;
    if (!a || !g || drop.has(si)) continue;
    const live = (ids) => new Set(ids.filter((id) => doc.items.has(id)));
    const la = live(a.ids), lg = live(g.ids);
    if (a.name === g.name && a.desc === (g.desc || '') && a.selectable === (g.selectable !== false) && a.unnamed === !!g.unnamed && la.size === lg.size && [...la].every((id) => lg.has(id))) continue;
    const loaded = new Set([...la].map((id) => normH(doc.items.get(id).e?.handle)));
    const r = S.recs[si], extra = [];
    for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 340) { const h = normH(S.vl[k]); if (h && !gone(h) && !loaded.has(h)) extra.push([340, h]); }
    groupExtra.set(si, extra);
    if (a.name !== g.name) pe.set(se.k, { to: se.k + 1, pairs: [[S.cl[se.k], decU(fe.key)]] }); // yalnız harf büyüklüğü değişti
    objRepl.set(si, fi);
    stats.objReplaced++;
  }
  for (const fn of deferred) fn();
  // korunan pafta pencerelerinin donmuş katman listesinden (341) silinen katmanlar çıkarılır
  if (deleted.size) {
    for (let i = 0; i < S.recs.length; i++) {
      const r = S.recs[i];
      if (r.type !== 'VIEWPORT' || drop.has(i) || repl.has(i)) continue;
      for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 341 && gone(normH(S.vl[k])) && !pe.has(k)) pe.set(k, { to: k + 1, pairs: [] });
    }
  }

  // ---------- içe alınan nesnenin sahibi kaynakta korunan bir sözlükse o sözlüğe girdi eklenir (ör. yeni grup, VOLTCAD_* verisi)
  for (const fi of [...imported].filter((i) => placeOf.get(i) === 'obj').sort((a, b) => a - b)) {
    const fr = F.recs[fi], o = fr.own;
    const oi = o ? F.byHandle.get(o) : null;
    if (oi == null || imported.has(oi) || !DICT_TYPES.has(F.recs[oi].type)) continue;
    const sh = M.get(o), si = sh != null ? S.byHandle.get(sh) : null;
    if (si == null || drop.has(si) || !DICT_TYPES.has(S.recs[si].type)) continue;
    const fe = dictEntries(F, F.recs[oi]).find((e) => e.h === fr.h);
    if (!fe || dictEntries(S, S.recs[si]).some((e) => up(e.key) === up(fe.key) && !gone(e.h))) continue;
    appendPairs(si, [[3, fe.key], [F.code[fe.p], mapH(fe.h)]]);
  }

  // ---------- tablo sayıları
  for (const fi of imported) if (placeOf.get(fi) === 'tab') { const t = fTabOf.get(fi); tabDelta.set(t, (tabDelta.get(t) || 0) + 1); stats.tabAdded++; }
  for (const [name, d] of tabDelta) {
    const st = sTab.get(name);
    if (!st || !d) continue;
    const r = S.recs[st.head];
    for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 70) { const n = Math.max(0, (parseInt(S.vl[k], 10) || 0) + d); pe.set(k, { to: k + 1, pairs: [[S.cl[k], String(n).padStart(Math.min(6, S.vl[k].length), ' ')]] }); break; }
  }

  // ---------- başlık
  const sHv = headerVars(S), fHv = headerVars(F), tHv = templateHeader();
  const sHdr = sectionOf(S, 'HEADER');
  const managed = ['$INSUNITS', '$LTSCALE', '$PSLTSCALE'];
  for (const fn of EXT.dxfHeaderHooks || []) { try { for (const [n] of fn(doc) || []) managed.push(n); } catch { /* yok say */ } }
  const isMod = modified();
  if (isMod) managed.push('$EXTMIN', '$EXTMAX');
  const hdrAdd = [];
  for (const nm of new Set(managed)) {
    const fv = fHv.get(nm);
    if (!fv) continue;
    const fpairs = []; for (let k = fv.k + 1; k < fv.to; k++) fpairs.push([F.code[k], F.vl[k]]);
    const sv = sHv.get(nm);
    if (sv) {
      const spairs = []; for (let k = sv.k + 1; k < sv.to; k++) spairs.push([S.code[k], S.vl[k]]);
      if (nm === '$EXTMIN' || nm === '$EXTMAX') extUnion(nm, spairs, fpairs); // kaynağın sınırları daraltılmaz (VoltCAD sonsuz/3B nesneleri saymaz)
      if (spairs.length === fpairs.length && spairs.every((p, i) => p[0] === fpairs[i][0] && numEq(p[1], fpairs[i][1]))) continue;
      pe.set(sv.k + 1, { to: sv.to, pairs: fpairs });
      stats.hdr++;
    } else {
      const tv = tHv.get(nm);
      if (tv && tv.length === fpairs.length && tv.every((p, i) => p[0] === fpairs[i][0] && numEq(p[1], fpairs[i][1]))) continue;
      hdrAdd.push([9, nm], ...fpairs);
      stats.hdr++;
    }
  }
  if (hdrAdd.length && sHdr) appendPairs(sHdr.a, hdrAdd);

  // ---------- yazım
  const esc = S.acadver < 'AC1021' ? asciiEscape : (v) => v;
  const out = [];
  const pad = (c) => String(c).padStart(3, ' ');
  const emitFresh = (pairs) => { for (const [c, v] of pairs) out.push(typeof c === 'string' ? c : pad(c), esc(v)); };
  const emitFreshRec = (fi, extra = null) => {
    const pairs = freshPairs(fi);
    if (extra?.length) { const at = pairs.findIndex((p) => p[0] === 5); pairs.splice(at >= 0 ? at + 1 : 1, 0, ...extra); }
    emitFresh(pairs);
  };
  let seedLine = -1;
  const emitSrcRec = (i) => {
    const r = S.recs[i];
    for (let k = r.s; k < r.e;) {
      const ed = pe.get(k);
      if (ed) { for (const [c, v] of ed.pairs) out.push(typeof c === 'string' ? c : pad(c), esc(String(v))); k = ed.to; continue; }
      if (S.code[k] === 9 && S.vl[k].trim() === '$HANDSEED' && r.type === 'SECTION' && k + 1 < r.e) { out.push(S.cl[k], S.vl[k], S.cl[k + 1]); seedLine = out.length; out.push(S.vl[k + 1]); k += 2; continue; }
      out.push(S.cl[k], esc(S.vl[k]));
      k++;
    }
    const ap = recAppend.get(i);
    if (ap) emitFresh(ap);
  };
  // kaynak grubun 102 grupları (uzantı sözlüğü, reaktörler) değişen kayda taşınır
  const appGroups = (si) => {
    const r = S.recs[si], o = [];
    let on = false;
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k];
      if (c === 100) break;
      if (c === 102) { const v = S.vl[k].trim(); if (v.startsWith('{')) on = true; o.push([S.cl[k], S.vl[k]]); if (v === '}') on = false; continue; }
      if (on) o.push([S.cl[k], S.vl[k]]);
    }
    return o;
  };
  const hasGroup = (fi, name) => { const r = F.recs[fi]; for (let k = r.s + 1; k < r.e; k++) { if (F.code[k] === 100) break; if (F.code[k] === 102 && F.vl[k].trim() === name) return true; } return false; };
  /** Yerinde yenilenen tablo kaydı: taze içerik + kaynağın 102 grupları ve tazede olmayan uygulamaların XDATA'sı */
  const tableReplPairs = (si, fi) => {
    const pairs = freshPairs(fi);
    const extra = [];
    for (const name of ['{ACAD_XDICTIONARY', '{ACAD_REACTORS']) {
      if (hasGroup(fi, name)) continue;
      let on = false;
      for (const p of appGroups(si)) { const v = String(p[1]).trim(); if (v === name) on = true; if (on) extra.push(p); if (on && v === '}') on = false; }
    }
    if (extra.length) { const at = pairs.findIndex((p) => p[0] === 5); pairs.splice(at >= 0 ? at + 1 : 1, 0, ...extra); }
    const fApps = new Set(pairs.filter((p) => p[0] === 1001).map((p) => up(p[1])));
    const sr = S.recs[si];
    const fontChanged = sr.type === 'STYLE' && up(recVal(S, sr, 3)) !== up(recVal(F, F.recs[fi], 3));
    let app = null;
    for (let k = sr.s + 1; k < sr.e; k++) {
      if (S.code[k] === 1001) app = up(S.vl[k]);
      // TrueType ailesi (ACAD XDATA) yazı tipi değişince eskir: atılır
      if (app && !fApps.has(app) && !(fontChanged && app === 'ACAD')) pairs.push([S.cl[k], S.vl[k]]);
    }
    return pairs;
  };
  const byPlace = (place) => [...imported].filter((i) => placeOf.get(i) === place).sort((a, b) => a - b);
  const tabImports = new Map();
  for (const fi of byPlace('tab')) { const t = fTabOf.get(fi); if (!tabImports.has(t)) tabImports.set(t, []); tabImports.get(t).push(fi); }
  const sTabEnd = new Map(sT.map((t) => [t.end, t.name]));
  const sBlkEnd = sBlkSec.b, sObjEnd = sObj.b, sClsEnd = sCls ? sCls.b : -1, sTabSecEnd = sTabSec.b;

  for (let i = 0; i < S.recs.length; i++) {
    const pre = before.get(i);
    if (pre) for (const fi of pre) emitFreshRec(fi);
    if (sTabEnd.has(i)) { for (const fi of tabImports.get(sTabEnd.get(i)) || []) emitFreshRec(fi); tabImports.delete(sTabEnd.get(i)); }
    if (i === sTabSecEnd) { // kaynakta olmayan tablolar
      for (const [name, list] of tabImports) {
        const ft = fTab.get(name);
        if (!ft) continue;
        const head = freshPairs(ft.head).map(([c, v]) => (c === 70 ? [c, String(list.length)] : [c, v]));
        emitFresh(head);
        for (const fi of list) emitFreshRec(fi);
        emitFreshRec(ft.end);
      }
    }
    if (i === sClsEnd) for (const fi of byPlace('cls')) emitFreshRec(fi);
    if (i === sBlkEnd) for (const fi of byPlace('blk')) emitFreshRec(fi);
    if (i === sObjEnd) for (const fi of byPlace('obj')) emitFreshRec(fi);
    const rp = repl.get(i);
    if (rp) {
      const extra = [];
      for (const [, name] of [[0, '{ACAD_XDICTIONARY'], [0, '{ACAD_REACTORS']]) {
        if (hasGroup(rp.f.recs[0], name)) continue;
        const grp = appGroups(rp.g[0]);
        let on = false;
        for (const p of grp) { const v = String(p[1]).trim(); if (v === name) on = true; if (on) extra.push(p); if (on && v === '}') on = false; }
      }
      rp.f.recs.forEach((fi, k) => emitFreshRec(fi, k === 0 ? extra : null));
      continue;
    }
    if (drop.has(i)) continue;
    const orp = objRepl.get(i);
    if (orp != null) { M.set(F.recs[orp].h, S.recs[i].h); emitFreshRec(orp); emitFresh(groupExtra.get(i) || []); continue; }
    const trp = tabRepl.get(i);
    if (trp != null) { emitFresh(tableReplPairs(i, trp)); continue; }
    emitSrcRec(i);
  }
  // $HANDSEED: korunan ve yeni tutamaçların üstünde
  let maxOut = 0;
  for (const h of usedOut) { const v = parseInt(h, 16); if (v > maxOut && v < 2 ** 52) maxOut = v; }
  const newSeed = Math.max(S.handseed || 0, maxOut + 1);
  if (seedLine >= 0 && newSeed !== S.handseed) out[seedLine] = newSeed.toString(16).toUpperCase();
  lastPatchReport = { mode: 'patch', version: S.acadver, ...stats, objAdded: byPlace('obj').length, modified: isMod, keptSymbols };
  return out.join(S.eol) + S.eol;
}

let TPLH = null;
function templateHeader() {
  if (TPLH) return TPLH;
  TPLH = new Map();
  const L = DXF2004_TEMPLATE.split(/\r\n|\r|\n/);
  let cur = null;
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = parseInt(L[i], 10), v = L[i + 1];
    if (c === 0 && v.trim() === 'ENDSEC') break;
    if (c === 9) { cur = []; TPLH.set(v.trim(), cur); } else if (cur) cur.push([c, v]);
  }
  return TPLH;
}

/** $EXTMIN/$EXTMAX: kaynak ile VoltCAD sınırlarının birleşimi (fpairs yerinde); kaynak "boş" (1e20) ise VoltCAD değeri */
function extUnion(nm, spairs, fpairs) {
  const sv = new Map(spairs.map(([c, v]) => [c, Number(v)]));
  const empty = [10, 20].some((c) => !Number.isFinite(sv.get(c)) || Math.abs(sv.get(c)) >= 1e19);
  if (empty) return;
  for (const p of fpairs) {
    const a = sv.get(p[0]), b = Number(p[1]);
    if (!Number.isFinite(a)) continue;
    const v = !Number.isFinite(b) ? a : nm === '$EXTMIN' ? Math.min(a, b) : Math.max(a, b);
    p[1] = v === a ? spairs.find((x) => x[0] === p[0])[1] : fmtNum(v);
  }
}

const fmtNum = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };
const ltName = (n) => (n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n === 'CONTINUOUS' ? 'Continuous' : n);

/** Kaynak LAYER kaydını değişen özelliklerle yamalar (diğer gruplar aynen). Değişiklik varsa true */
function patchLayer(S, si, was, now, pe) {
  const r = S.recs[si];
  let changed = false;
  const find = (c) => { for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === c) return k; return -1; };
  const set = (k, v) => { pe.set(k, { to: k + 1, pairs: [[S.cl[k], v]] }); changed = true; };
  if (was.name !== now.name) { // yeniden adlandırma (UID) ya da yalnız harf büyüklüğü
    const k2 = find(2);
    if (k2 >= 0) set(k2, now.name);
  }
  // dış referans katmanı (REF|KATMAN) bağlanınca (REF$0$KATMAN) bağımlılık bayrakları (16 + 32) kalkar
  const unDep = was.name.includes('|') && !now.name.includes('|') ? 48 : 0;
  const k70 = find(70), k62 = find(62), k420 = find(420), k6 = find(6), k370 = find(370);
  if (was.frozen !== now.frozen || was.locked !== now.locked || unDep) {
    if (k70 >= 0) { const old = parseInt(S.vl[k70], 10) || 0; set(k70, String((old & ~(5 | unDep)) | (now.frozen ? 1 : 0) | (now.locked ? 4 : 0))); }
  }
  if (was.color !== now.color || was.off !== now.off) {
    const hex = now.color === '#000000' ? '#ffffff' : now.color;
    let aci = Math.abs(parseInt(k62 >= 0 ? S.vl[k62] : '7', 10)) || 7;
    const colorChanged = was.color !== now.color;
    if (colorChanged) aci = nearestAci(hex);
    const pairs = [[k62 >= 0 ? S.cl[k62] : ' 62', String(now.off ? -aci : aci)]];
    if (colorChanged && ACI[aci].toLowerCase() !== String(hex).toLowerCase()) { const [rr, gg, bb] = hexToRgb(hex); pairs.push([420, String((rr << 16) | (gg << 8) | bb)]); }
    if (k62 >= 0) pe.set(k62, { to: k62 + 1, pairs }); else if (k70 >= 0) peInsertAfter(pe, S, k70, pairs);
    if (colorChanged && k420 >= 0) pe.set(k420, { to: k420 + 1, pairs: [] });
    changed = true;
  }
  // kaynakta grup yoksa (isteğe bağlı) bayrak grubunun ardına eklenir
  const anchor = () => (k62 >= 0 ? k62 : k70);
  if (was.lt !== now.lt) {
    const v = ltName(now.lt || 'CONTINUOUS');
    if (k6 >= 0) set(k6, v); else if (anchor() >= 0) { peInsertAfter(pe, S, anchor(), [[6, v]]); changed = true; }
  }
  if (was.lw !== now.lw) {
    const v = String(now.lw != null ? now.lw : -3);
    if (k370 >= 0) set(k370, v); else if (anchor() >= 0) { peInsertAfter(pe, S, anchor(), [[370, v]]); changed = true; }
  }
  return changed;
}

/** Kaynak çiftinin ardına çift ekler (aynı çiftteki önceki düzenlemeyle birleşir) */
function peInsertAfter(pe, S, k, pairs) {
  const ed = pe.get(k);
  if (ed) ed.pairs.push(...pairs);
  else pe.set(k, { to: k + 1, pairs: [[S.cl[k], S.vl[k]], ...pairs] });
}

/** Kaydın uzantı sözlüğü tutamacı (102 {ACAD_XDICTIONARY → 360) */
function xdictOf(D, i) {
  const r = D.recs[i];
  let on = false;
  for (let k = r.s + 1; k < r.e; k++) {
    const c = D.code[k];
    if (c === 102) { on = D.vl[k].trim() === '{ACAD_XDICTIONARY'; continue; }
    if (on && c === 360) return normH(D.vl[k]);
  }
  return null;
}
/** Katman durumu anahtarı (src/layerstates.js fold ile aynı) */
const foldName = (s) => String(s ?? '').trim().toUpperCase().replace(/İ/g, 'I');

const TEXT_TYPES = /^(TEXT|MTEXT|ATTDEF|ATTRIB)$/;
/**
 * Kaynak kayıtların sembol başvuruları: {name: Map('TABLO|AD' → [kayıt]), h: Map(tutamaç → [kayıt])}.
 * Ad: 8 → LAYER, 6 → LTYPE, 7 (yazı türleri) → STYLE, INSERT/DIMENSION 2 → BLOCK; başlıkta $CLAYER/$CELTYPE/$TEXTSTYLE.
 * Tutamaç: 330 (sahip/reaktör) ve pafta penceresinin donmuş katman listesi (341) dışındaki işaretçiler.
 * VoltCAD'in her kayıtta yeniden ürettiği VOLTCAD_* kök sözlük ağaçları sayılmaz.
 */
function buildRefs(S) {
  const name = new Map(), h = new Map();
  const add = (m, k, i) => { let l = m.get(k); if (!l) m.set(k, (l = [])); if (l[l.length - 1] !== i) l.push(i); };
  const skip = new Set();
  const nod = nodIndex(S);
  if (nod >= 0) {
    for (const e of dictEntries(S, S.recs[nod])) if (/^VOLTCAD/i.test(e.key) && e.h) for (const i of subtree(S, e.h)) skip.add(i);
  }
  const hdr = sectionOf(S, 'HEADER');
  for (let i = 0; i < S.recs.length; i++) {
    if (skip.has(i)) continue;
    const r = S.recs[i];
    const isHdr = hdr && i === hdr.a;
    if (r.type === 'SECTION' && !isHdr) continue;
    const ent = r.sec === 'ENTITIES' || r.sec === 'BLOCKS';
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k];
      if (c >= 1000) { if (c === 1003) add(name, 'LAYER|' + up(S.vl[k]), i); continue; } // XDATA: yalnız katman adı
      if (c === 8 && (ent || isHdr || r.sec === 'OBJECTS')) add(name, 'LAYER|' + up(S.vl[k]), i);
      else if (c === 6 && r.type !== 'BLOCK' && (ent || isHdr || r.type === 'LAYER')) add(name, 'LTYPE|' + up(S.vl[k]), i);
      else if (c === 7 && (isHdr || TEXT_TYPES.test(r.type))) add(name, 'STYLE|' + up(S.vl[k]), i);
      else if (c === 2 && (r.type === 'INSERT' || r.type === 'DIMENSION')) add(name, 'BLOCK|' + up(S.vl[k]), i);
      else if (!isHdr && c !== 330 && !(c === 341 && r.type === 'VIEWPORT') && isPointerCode(c)) { const v = normH(S.vl[k]); if (v && v !== r.h) add(h, v, i); }
    }
  }
  return { name, h };
}
