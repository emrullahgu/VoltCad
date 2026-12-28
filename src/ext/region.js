// BÖLGE (REGION) eklentisi — komutlar, çizim, parçalama, DXF gidiş-dönüşü (geometri: src/region.js).
//   REGION (REG, BOLGE)            : kapalı nesnelerden (polyline, daire, elips, spline; uç uca LINE/ARC zincirleri) bölge
//   UNION (UNI, BIRLESIM)          : seçili bölgelerin birleşimi
//   SUBTRACT (SU, FARK, CIKAR)     : önce çıkarılacağı bölgeler, sonra çıkarılacak bölgeler
//   INTERSECT (IN, KESISIM)        : seçili bölgelerin ortak alanı
//   MASSPROP (KUTLEOZ)             : alan, çevre, ağırlık merkezi, atalet momentleri, asal momentler (+ .mpr dosyası)
//   X / EXPLODE                    : bölge → kapalı LWPOLYLINE'lar (her halka bir polyline)
// Sistem değişkenleri: DELOBJ (0: kaynak nesneler korunur, ≠0: silinir — AutoCAD varsayılanı 3),
//   VCREGIONTOL (elips/spline yaklaşım toleransı, çizim birimi; 0 = otomatik, çizim boyutu × 10⁻⁴).
// DXF 2004: ACIS yazılamadığından bölge her halkası için bir kapalı LWPOLYLINE olarak yazılır; VOLTCAD XDATA'sındaki
//   "_region" = "<anahtar>|<halka no>|<halka sayısı>" ile VoltCAD'de yeniden açılırken tek REGION olarak geri kurulur.
//   .vcad dosyası bölgeyi olduğu gibi (halkalar + _xf) saklar.
import {
  registerCommand, registerAction, registerMenuItem, registerLoadHook, registerXdataField, registerEntityTess, registerExploder,
  registerSysvar, getSysvar, getHost, registry,
} from '../ext-api.js';
import { bulgePts } from '../geometry.js';
import * as SEL from '../selection.js';
import { newId } from '../editor.js';
import { voltcadXdata, entityXdataItems, dynamicIndex } from '../dxfcompat.js';
import { TYPE_TR } from '../qprops.js';
import {
  isNativeRegion, regionLoops, regionToPolylines, makeRegion, buildRegions, normalizeLoops, unionAll, intersectAll, subtractAll,
  massProps, massPropsReport, sameLevel,
} from '../region.js';
import { t, tn, tOut, tnOut, numLocale, getOutLang, tc } from '../i18n.js';

const clone = (o) => structuredClone(o);
if (!TYPE_TR.REGION) TYPE_TR.REGION = tc('geometri', 'Bölge'); // Hızlı Özellikler başlığı
/** XDATA anahtarı (DXF'te bölge halkası işareti) */
export const REGION_XKEY = '_region';

// ---------------------------------------------------------------- sistem değişkenleri
if (!registry.sysvars?.DELOBJ) {
  registerSysvar('DELOBJ', {
    init: 3, type: 'int', desc: t('REGION: kaynak nesneler silinsin mi (0: korunur, 1–3: silinir; AutoCAD varsayılanı 3)'),
    normalize: (v) => { const n = Math.round(+v); if (!Number.isFinite(n) || n < -3 || n > 3) throw new Error(t('DELOBJ −3…3 arası tam sayı olmalı')); return n; },
  });
}
registerSysvar('VCREGIONTOL', {
  init: 0, type: 'real', desc: t('REGION: elips/spline sınırlarının kiriş yaklaşım toleransı (çizim birimi; 0 = otomatik)'),
  normalize: (v) => { const n = +v; if (!Number.isFinite(n) || n < 0) throw new Error(t('VCREGIONTOL ≥ 0 olmalı')); return n; },
});

// ---------------------------------------------------------------- çizim ve parçalama
/** geometry.js tess kancası: her halka kapalı (bulge'lı) çizgi olarak */
export function regionTess(e, api) {
  if (!isNativeRegion(e)) return;
  for (const lp of e.loops) {
    if (!Array.isArray(lp) || lp.length < 2) continue;
    api.pl(bulgePts(lp, true), true, lp.some((v) => v.bulge));
  }
}
registerEntityTess('REGION', regionTess);
registerExploder('REGION', (doc, e) => (isNativeRegion(e) ? regionToPolylines(e) : null));

// ---------------------------------------------------------------- DXF 2004 yazımı / geri yükleme
const writeCounter = new WeakMap();
/** DXF yazıcı: yerel REGION → halka başına kapalı LWPOLYLINE + VOLTCAD XDATA (_region; ilk halkada bölgenin kendi alanları, ör. UID) */
export function regionDxfWriter(e, owner, w) {
  if (!isNativeRegion(e)) return false;
  const lws = regionToPolylines(e);
  if (!lws.length) return true; // boş bölge yazılmaz
  const n = (writeCounter.get(w) || 0) + 1;
  writeCounter.set(w, n);
  let base = [];
  try { base = entityXdataItems(w.doc, e, dynamicIndex(w.doc), w); } catch { base = []; } // bölgenin kendi alanları (ör. UID)
  lws.forEach((lw, i) => {
    lw._vcx = [[1000, REGION_XKEY], [1000, `R${n}|${i}|${lws.length}`], ...(i === 0 ? base : [])];
    w.writeEnt(lw, owner);
  });
  return true;
}
// dxfcompat'ın XDATA yazıcısından (writeWithXdata) ÖNCE çalışmalı (aksi hâlde bölgenin XDATA'sı ilk polyline'ınkine
// ikinci kez eklenir); GROUP gözlemcisi (groups.js) ise en başta kalmalı.
{
  const W = registry.dxfWriters;
  const ix = W.findIndex((f) => f.name === 'writeWithXdata');
  if (ix >= 0) W.splice(ix, 0, regionDxfWriter);
  else { const g = W.findIndex((f) => f.name === 'groupDxfObserver'); W.splice(g + 1, 0, regionDxfWriter); }
}
registerXdataField({ key: REGION_XKEY, label: t('Bölge halkası (REGION)'), get: () => undefined, set: (e, v) => { if (typeof v === 'string') e[REGION_XKEY] = v; } });

/** LWPOLYLINE'ın bölge işareti: {key, i, n, uid} ya da null */
function regionTag(e) {
  if (e?.type !== 'LWPOLYLINE' && e?.type !== 'POLYLINE2D') return null;
  let v = e[REGION_XKEY], uid = null;
  if (typeof v !== 'string') {
    let xd = null;
    try { xd = voltcadXdata(e); } catch { xd = null; }
    v = xd?.get(REGION_XKEY);
    uid = xd?.get('_uid') || null;
  }
  const m = typeof v === 'string' ? /^(.+)\|(\d+)\|(\d+)$/.exec(v) : null;
  return m ? { key: m[1], i: +m[2], n: +m[3], uid } : null;
}

/** İşaretli polyline grubundan bölge varlığı (keepUid = false: kopya — yeni UID alır) */
function regionFromGroup(group, keepUid = true) {
  group = group.slice().sort((a, b) => a.tag.i - b.tag.i);
  const first = group[0].e;
  const loops = group.map(({ e }) => (e.vertices || []).filter((p) => !(p.flag & 16)).map((p) => ({ x: p.x, y: p.y, b: p.bulge || 0 })));
  const r = makeRegion(first, normalizeLoops(loops)); // başka CAD'de aynalanmış olabilir: yönler yeniden kurulur
  const uid = keepUid ? group[0].tag.uid || first.uid : null;
  if (uid) r.uid = uid;
  return r;
}

/**
 * Yükleme kancası: VOLTCAD XDATA'lı LWPOLYLINE gruplarını REGION olarak geri kurar (model, paftalar, bloklar).
 * @returns {number} geri kurulan bölge sayısı
 */
export function restoreRegions(db, doc) {
  let count = 0;
  /**
   * İşaretli öğeleri bölge gruplarına ayırır. Aynı anahtar birden çok kez görülebilir (başka CAD'de COPY XDATA'yı da
   * kopyalar): dosya sırasıyla her öğe, o halka numarasını henüz içermeyen ve halka sayısı aynı olan ilk alt gruba
   * girer; böylece özgün bölge ve kopyaları ayrı bölgeler olur. UID yalnız ilk alt grupta kalır (kopya yeni UID alır).
   */
  const groupList = (list) => {
    const g = new Map();
    list.forEach((e, k) => {
      const tag = regionTag(e);
      if (!tag) return;
      if (!g.has(tag.key)) g.set(tag.key, []);
      const subs = g.get(tag.key);
      let sub = subs.find((s) => s.n === tag.n && !s.seen.has(tag.i));
      if (!sub) { sub = { n: tag.n, seen: new Set(), items: [] }; subs.push(sub); }
      sub.seen.add(tag.i);
      sub.items.push({ e, tag, k });
    });
    return [...g.values()].flatMap((subs) => subs.map((s, j) => ({ items: s.items, copy: j > 0 })));
  };
  /** Tüm gruplar tek geçişte: ilk halkanın konumu (k) → bölge; grubun bütün halkaları atılır */
  const plan = (list) => {
    const at = new Map(), drop = new Set();
    for (const { items, copy } of groupList(list)) {
      const r = regionFromGroup(items, !copy);
      for (const x of items) drop.add(x.k);
      if (r.loops.length) { at.set(Math.min(...items.map((x) => x.k)), r); count++; }
    }
    return { at, drop };
  };
  // model alanı: O(n) — silmeler ve eklemeler toplanır, sıra bir kez yeniden kurulur
  const order = doc.order.slice();
  const { at, drop } = plan(order.map((id) => doc.items.get(id)?.e));
  if (drop.size) {
    for (const k of drop) { const it = doc.items.get(order[k]); if (it) doc.grid?.remove(it); doc.items.delete(order[k]); }
    // sıra baştan kurulur: _insert yeni kimliği o anki sona (= ilk halkanın yeri) ekler
    doc.order = [];
    order.forEach((id, k) => {
      if (at.has(k)) doc._insert(at.get(k));
      else if (!drop.has(k)) doc.order.push(id);
    });
  }
  // paftalar ve bloklar: dizideki ilk halkanın yerine
  const inArray = (arr) => {
    if (!Array.isArray(arr)) return;
    const { at: at2, drop: drop2 } = plan(arr);
    if (!drop2.size) return;
    const rest = [];
    arr.forEach((e, k) => { if (at2.has(k)) rest.push(at2.get(k)); else if (!drop2.has(k)) rest.push(e); });
    arr.length = 0; arr.push(...rest);
  };
  for (const L of doc.layouts || []) inArray(L.entities);
  for (const b of doc.blocks?.values?.() || []) inArray(b?.entities);
  return count;
}
registerLoadHook((db, doc) => {
  const n = restoreRegions(db, doc);
  const H = getHost();
  if (n && H?.app?.message) setTimeout(() => H.app.message(tn('DXF: {n} bölge (REGION) geri kuruldu', n)), 0);
});

// ---------------------------------------------------------------- belge işlemleri (geri alınabilir, tek adım)
const regionIds = (doc, ids) => ids.filter((id) => isNativeRegion(doc.items.get(id)?.e));
const loopsOf = (doc, id) => regionLoops(doc.items.get(id).e);
const replaced = (e, loops) => { const { _xf, loops: _l, ...rest } = e; return { ...rest, loops: loops.map((lp) => lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b }))) }; };

/**
 * REGION: seçili nesnelerden bölgeler.
 * @returns {{ok:boolean, msg:string, ids:number[]}}
 */
export function regionCommand(doc, ids, { delobj = getSysvar('DELOBJ', 3), tol = getSysvar('VCREGIONTOL', 0) } = {}) {
  const items = ids.map((id) => ({ id, e: doc.items.get(id)?.e })).filter((x) => x.e);
  const r = buildRegions(items, { tol });
  const rej = r.rejected.length ? ' ' + tn('{n} nesne reddedildi ({why}).', new Set(r.rejected.map((x) => x.id)).size, { why: [...new Set(r.rejected.map((x) => x.why))].join(', ') }) : '';
  if (!r.regions.length) return { ok: false, msg: t('0 döngü çıkarıldı. 0 bölge oluşturuldu.') + rej + ' ' + t('Kapalı polyline, daire, elips, kapalı spline ya da uç uca bağlı çizgi/yay seçin.'), ids: [] };
  const changes = [], out = [];
  for (const g of r.regions) {
    const src = doc.items.get(g.ids[0]).e;
    const id = newId();
    out.push(id);
    changes.push({ id, before: null, after: makeRegion(src, [g.loop]) });
  }
  if (delobj) {
    const used = new Set(r.regions.flatMap((g) => g.ids));
    for (const id of used) changes.push({ id, before: clone(doc.items.get(id).e), after: null });
  }
  doc.commit(t('Bölge (REGION)'), changes);
  const approx = r.regions.some((g) => g.approx) ? ' ' + t('Elips/spline sınırları kiriş yaklaşımıyla (VCREGIONTOL) alındı.') : '';
  return { ok: true, msg: tn('{n} döngü çıkarıldı. {n} bölge oluşturuldu.', r.regions.length) + rej + approx, ids: out };
}

/** Sonucu ilk bölgeye yazar, diğerlerini siler (ilk bölgenin kimliği/UID'si korunur); boş sonuçta hepsi silinir */
function applyResult(doc, label, keepId, dropIds, loops) {
  const changes = [];
  const it = doc.items.get(keepId);
  if (loops.length) changes.push({ id: keepId, before: clone(it.e), after: replaced(it.e, loops) });
  else changes.push({ id: keepId, before: clone(it.e), after: null });
  for (const id of dropIds) if (id !== keepId && doc.items.has(id)) changes.push({ id, before: clone(doc.items.get(id).e), after: null });
  doc.commit(label, changes);
}

/** Çizim toleransı altında kalan (kesişen ya da sınıra çok yakın) küçük halkalar için uyarı eki */
const tinyWarn = (info) => (info.tiny ? ' ' + tn('Uyarı: {n} halka çizim boyutunun ~10⁻⁶\'sından küçük ve öteki bölgenin sınırına çok yakın; sonuçta kaybolmuş ya da bozulmuş olabilir.', info.tiny) : '');

/** Sonucun alanı girdilerle tutmuyor (region.js areaHolds): bölgeler silinmez */
const badResult = () => ({ ok: false, msg: t('Bölge işlemi doğrulanamadı: sonuç alanı girdilerle tutmuyor. Çizim değiştirilmedi.') });

/** Farklı yükseklikteki bölgeler aynı düzlemde değildir: boolean yapılmaz, bölgeler kalır */
const levelFault = (doc, ids) => (sameLevel(ids.map((id) => doc.items.get(id).e)) ? null : { ok: false, msg: t('Bölgeler farklı yükseklikte: işlem yalnız aynı düzlemdeki bölgelerle yapılır. Çizim değiştirilmedi.') });

/** UNION */
export function unionCommand(doc, ids) {
  const rs = regionIds(doc, ids);
  if (rs.length < 2) return { ok: false, msg: t('En az 2 bölge seçilmeli (REGION ile oluşturun)') };
  const fault = levelFault(doc, rs);
  if (fault) return fault;
  const info = { check: true };
  const loops = unionAll(rs.map((id) => loopsOf(doc, id)), info);
  if (info.bad) return badResult();
  applyResult(doc, t('Bölge birleşimi (UNION)'), rs[0], rs, loops);
  return { ok: true, msg: tn('{n} bölge birleştirildi → {loops} halka', rs.length, { loops: loops.length }) + tinyWarn(info), id: loops.length ? rs[0] : null };
}

/** INTERSECT */
export function intersectCommand(doc, ids) {
  const rs = regionIds(doc, ids);
  if (rs.length < 2) return { ok: false, msg: t('En az 2 bölge seçilmeli (REGION ile oluşturun)') };
  const fault = levelFault(doc, rs);
  if (fault) return fault;
  const info = { check: true };
  const loops = intersectAll(rs.map((id) => loopsOf(doc, id)), info);
  if (info.bad) return badResult();
  applyResult(doc, t('Bölge kesişimi (INTERSECT)'), rs[0], rs, loops);
  return loops.length ? { ok: true, msg: tn('{n} bölgenin kesişimi → {loops} halka', rs.length, { loops: loops.length }) + tinyWarn(info), id: rs[0] } : { ok: true, msg: t('Ortak alan yok: boş bölge oluştu — silindi') + tinyWarn(info), id: null };
}

/** SUBTRACT: fromIds − subIds */
export function subtractCommand(doc, fromIds, subIds) {
  const A = regionIds(doc, fromIds), from = new Set(A);
  const B = regionIds(doc, subIds).filter((id) => !from.has(id));
  if (!A.length) return { ok: false, msg: t('Kalacak bölge seçilmedi (çıkarma bundan yapılır)') };
  if (!B.length) return { ok: false, msg: t('Çıkarılacak bölge seçilmedi') };
  const fault = levelFault(doc, [...A, ...B]);
  if (fault) return fault;
  const info = { check: true };
  const loops = subtractAll(A.map((id) => loopsOf(doc, id)), B.map((id) => loopsOf(doc, id)), info);
  if (info.bad) return badResult();
  applyResult(doc, t('Bölge farkı (SUBTRACT)'), A[0], [...A, ...B], loops);
  return loops.length ? { ok: true, msg: t('{a} bölgeden {b} bölge çıkarıldı → {loops} halka', { a: A.length, b: B.length, loops: loops.length }) + tinyWarn(info), id: A[0] } : { ok: true, msg: t('Sonuç boş bölge — silindi') + tinyWarn(info), id: null };
}

/** MASSPROP: [{id, mp}] + toplam (birden çok bölgede integraller toplanır) */
export function massPropsOf(doc, ids) {
  const rs = regionIds(doc, ids);
  const each = rs.map((id) => ({ id, mp: massProps(loopsOf(doc, id)) })).filter((x) => x.mp);
  const total = each.length > 1 ? massProps(rs.flatMap((id) => loopsOf(doc, id))) : each[0]?.mp || null;
  return { each, total, skipped: ids.length - rs.length };
}

// ---------------------------------------------------------------- komutlar
registerCommand(['REGION', 'REG', 'BOLGE', 'BÖLGE'], 'region');
registerCommand(['UNION', 'UNI', 'BIRLESIM', 'BİRLEŞİM'], 'regunion');
registerCommand(['SUBTRACT', 'SU', 'FARK', 'CIKAR', 'ÇIKAR'], 'regsubtract');
registerCommand(['INTERSECT', 'IN', 'KESISIM', 'KESİŞİM'], 'regintersect');
registerCommand(['MASSPROP', 'KUTLEOZ', 'KÜTLEÖZ'], 'massprop');

/**
 * Bölge komutunun sonucu seçili bırakılır (MASSPROP, TAŞI …) ama kullanıcının seçimi değildir: ardından çalışan FARK bütün
 * sonuçları "çıkarılacağı bölge" saymaz, AutoCAD gibi önce onları sorar. Kullanıcı seçimi değiştirir ya da aynı nesneleri kendisi
 * seçerse işaret düşer (selection.js dropAuto) ve ön seçimdir.
 */
const markAuto = (ed) => { ed.autoSel = { doc: ed.doc, ids: [...ed.sel] }; };
const isAuto = (ed) => SEL.sameAuto(ed);
/** Seçimi baştan sorar (null: vazgeçildi) */
async function reselect(ed, text) {
  ed.sel.clear(); ed.selectionChanged();
  return ed.askSelection ? ed.askSelection(text) : null;
}

const done = (ed, r, selId = null) => {
  ed.sel.clear();
  if (selId != null && ed.doc.items.has(selId)) ed.sel.add(selId);
  markAuto(ed);
  ed.selectionChanged();
  ed.app.message(r.msg, !r.ok);
};

registerAction('region', (ed) => {
  const r = regionCommand(ed.doc, [...ed.sel]);
  ed.sel.clear();
  for (const id of r.ids) ed.sel.add(id);
  markAuto(ed);
  ed.selectionChanged();
  ed.app.message(r.msg, !r.ok);
}, { needsSel: true });

/** Birleşim / kesişim: önceki komutun tek sonucu seçiliyse iki bölge yoktur, seçim sorulur */
const combine = (fn, ask) => async (ed) => {
  let ids = [...ed.sel];
  if (ids.length < 2 && isAuto(ed)) { ids = await reselect(ed, ask()); if (!ids) return; }
  const r = fn(ed.doc, ids);
  done(ed, r, r.id);
};
registerAction('regunion', combine(unionCommand, () => t('BİRLEŞİM — Birleştirilecek bölgeleri seçin, ardından Enter (Esc: iptal)')), { needsSel: true });
registerAction('regintersect', combine(intersectCommand, () => t('KESİŞİM — Kesiştirilecek bölgeleri seçin, ardından Enter (Esc: iptal)')), { needsSel: true });

registerAction('regsubtract', async (ed) => {
  let base = [...ed.sel];
  if (isAuto(ed)) {
    base = await reselect(ed, t('FARK — Önce kalacak bölgeleri seçin (çıkarma bunlardan yapılır), ardından Enter (Esc: iptal)'));
    if (!base) { ed.app.message(t('FARK iptal edildi')); return; }
  }
  const from = regionIds(ed.doc, base);
  if (!from.length) { done(ed, { ok: false, msg: t('FARK: önce kalacak bölgeleri seçin (seçimde bölge yok)') }); return; }
  ed.sel.clear(); ed.selectionChanged();
  const sub = ed.askSelection ? await ed.askSelection(tn('FARK — {n} bölgeden çıkarılacak bölgeleri seçin, ardından Enter (Esc: iptal)', from.length)) : null;
  if (!sub) { ed.app.message(t('FARK iptal edildi')); return; }
  const r = subtractCommand(ed.doc, from, sub);
  done(ed, r, r.id);
}, { needsSel: true });

registerAction('massprop', (ed) => {
  const H = getHost(), { h } = H;
  const res = massPropsOf(ed.doc, [...ed.sel]);
  if (!res.total) { ed.app.message(t('MASSPROP: seçimde bölge yok (REGION ile oluşturun)'), true); return; }
  // rapor .mpr dosyasına da yazılır: çıktı dilinin sayı biçimi
  const fmt = (v) => (+(+v).toPrecision(10)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 4 });
  const parts = [];
  if (res.each.length > 1) parts.push(tnOut('Toplam ({n} bölge; integraller toplanır — örtüşen bölgeler iki kez sayılır)', res.each.length) + '\n' + massPropsReport(res.total, fmt));
  res.each.forEach((x, i) => parts.push((res.each.length > 1 ? tOut('Bölge {n}', { n: i + 1 }) + '\n' : '') + massPropsReport(x.mp, fmt)));
  const text = parts.join('\n\n');
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, tn('Kütle özellikleri (MASSPROP) — {n} bölge', res.each.length)),
      h('pre', { style: 'max-height:55vh;overflow:auto;user-select:text;font-size:12px' }, text),
      h('p', { class: 'muted' }, t('Değerler çizim biriminde (alan: birim², moment: birim⁴), WCS\'ye göre. Yaylar tam formülle hesaplanır; elips/spline\'dan oluşturulan bölgelerde sınır kiriş yaklaşımıdır.') + (res.skipped ? ' ' + tn('{n} bölge olmayan nesne atlandı.', res.skipped) : '')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { try { navigator.clipboard?.writeText(text); ed.app.message(t('Kopyalandı (Ctrl+V ile yapıştırın)')); } catch { /* yok say */ } } }, t('Kopyala')),
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob('massprop.mpr', text.replace(/\n/g, '\r\n'), 'text/plain', [{ name: t('MASSPROP raporu'), extensions: ['mpr', 'txt'] }]) }, t('Dosyaya yaz (.mpr)')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}, { needsSel: true });

registerMenuItem({ label: t('Bölge oluştur (REGION)'), kbd: 'REG', run: () => getHost().editor.run('REGION') });
registerMenuItem({ label: t('Bölge birleşim (UNION)'), kbd: 'UNI', run: () => getHost().editor.run('UNION') });
registerMenuItem({ label: t('Bölge fark (SUBTRACT)'), kbd: 'SU', run: () => getHost().editor.run('SUBTRACT') });
registerMenuItem({ label: t('Bölge kesişim (INTERSECT)'), kbd: 'IN', run: () => getHost().editor.run('INTERSECT') });
registerMenuItem({ label: t('Kütle özellikleri (MASSPROP)'), run: () => getHost().editor.run('MASSPROP') });
