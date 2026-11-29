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
import { newId } from '../editor.js';
import { voltcadXdata, entityXdataItems, dynamicIndex } from '../dxfcompat.js';
import { TYPE_TR } from '../qprops.js';
import {
  isNativeRegion, regionLoops, regionToPolylines, makeRegion, buildRegions, normalizeLoops, unionAll, intersectAll, subtractAll,
  massProps, massPropsReport,
} from '../region.js';

const clone = (o) => structuredClone(o);
if (!TYPE_TR.REGION) TYPE_TR.REGION = 'Bölge'; // Hızlı Özellikler başlığı
/** XDATA anahtarı (DXF'te bölge halkası işareti) */
export const REGION_XKEY = '_region';

// ---------------------------------------------------------------- sistem değişkenleri
if (!registry.sysvars?.DELOBJ) {
  registerSysvar('DELOBJ', {
    init: 3, type: 'int', desc: 'REGION: kaynak nesneler silinsin mi (0: korunur, 1–3: silinir; AutoCAD varsayılanı 3)',
    normalize: (v) => { const n = Math.round(+v); if (!Number.isFinite(n) || n < -3 || n > 3) throw new Error('DELOBJ −3…3 arası tamsayı olmalı'); return n; },
  });
}
registerSysvar('VCREGIONTOL', {
  init: 0, type: 'real', desc: 'REGION: elips/spline sınırlarının kiriş yaklaşım toleransı (çizim birimi; 0 = otomatik)',
  normalize: (v) => { const n = +v; if (!Number.isFinite(n) || n < 0) throw new Error('VCREGIONTOL ≥ 0 olmalı'); return n; },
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
registerXdataField({ key: REGION_XKEY, label: 'Bölge halkası (REGION)', get: () => undefined, set: (e, v) => { if (typeof v === 'string') e[REGION_XKEY] = v; } });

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

/** İşaretli polyline grubundan bölge varlığı */
function regionFromGroup(group) {
  group.sort((a, b) => a.tag.i - b.tag.i);
  const first = group[0].e;
  const loops = group.map(({ e }) => (e.vertices || []).filter((p) => !(p.flag & 16)).map((p) => ({ x: p.x, y: p.y, b: p.bulge || 0 })));
  const r = makeRegion(first, normalizeLoops(loops)); // başka CAD'de aynalanmış olabilir: yönler yeniden kurulur
  const uid = group[0].tag.uid || first.uid;
  if (uid) r.uid = uid;
  return r;
}

/**
 * Yükleme kancası: VOLTCAD XDATA'lı LWPOLYLINE gruplarını REGION olarak geri kurar (model, paftalar, bloklar).
 * @returns {number} geri kurulan bölge sayısı
 */
export function restoreRegions(db, doc) {
  let count = 0;
  const groupList = (list) => {
    const g = new Map();
    list.forEach((e, k) => { const tag = regionTag(e); if (!tag) return; if (!g.has(tag.key)) g.set(tag.key, []); g.get(tag.key).push({ e, tag, k }); });
    return [...g.values()];
  };
  // model alanı
  const order = doc.order.slice();
  const ents = order.map((id) => doc.items.get(id)?.e);
  for (const grp of groupList(ents)) {
    const ids = grp.map((x) => order[x.k]);
    const r = regionFromGroup(grp);
    const idx = doc.order.indexOf(ids[0]);
    const drop = new Set(ids);
    for (const id of ids) { const it = doc.items.get(id); if (it) doc.grid?.remove(it); doc.items.delete(id); }
    doc.order = doc.order.filter((id) => !drop.has(id));
    if (r.loops.length) { doc._insert(r, undefined, idx); count++; }
  }
  // paftalar ve bloklar: dizideki ilk halkanın yerine
  const inArray = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const grp of groupList(arr)) {
      const r = regionFromGroup(grp);
      const ks = grp.map((x) => x.k).sort((a, b) => a - b);
      const set = new Set(grp.map((x) => x.e));
      const at = ks[0];
      const rest = arr.filter((e, k) => k === at || !set.has(e));
      const pos = rest.indexOf(arr[at]);
      if (r.loops.length) rest[pos] = r; else rest.splice(pos, 1);
      arr.length = 0; arr.push(...rest);
      if (r.loops.length) count++;
    }
  };
  for (const L of doc.layouts || []) inArray(L.entities);
  for (const b of doc.blocks?.values?.() || []) inArray(b?.entities);
  return count;
}
registerLoadHook((db, doc) => {
  const n = restoreRegions(db, doc);
  const H = getHost();
  if (n && H?.app?.message) setTimeout(() => H.app.message(`DXF: ${n} bölge (REGION) geri kuruldu`), 0);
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
  const rej = r.rejected.length ? ` ${new Set(r.rejected.map((x) => x.id)).size} nesne reddedildi (${[...new Set(r.rejected.map((x) => x.why))].join(', ')}).` : '';
  if (!r.regions.length) return { ok: false, msg: `0 döngü çıkarıldı. 0 bölge oluşturuldu.${rej} Kapalı polyline, daire, elips, kapalı spline ya da uç uca bağlı çizgi/yay seçin.`, ids: [] };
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
  doc.commit('Bölge (REGION)', changes);
  const approx = r.regions.some((g) => g.approx) ? ' Elips/spline sınırları kiriş yaklaşımıyla (VCREGIONTOL) alındı.' : '';
  return { ok: true, msg: `${r.regions.length} döngü çıkarıldı. ${r.regions.length} bölge oluşturuldu.${rej}${approx}`, ids: out };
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

/** UNION */
export function unionCommand(doc, ids) {
  const rs = regionIds(doc, ids);
  if (rs.length < 2) return { ok: false, msg: 'En az 2 bölge seçilmeli (REGION ile oluşturun)' };
  const loops = unionAll(rs.map((id) => loopsOf(doc, id)));
  applyResult(doc, 'Bölge birleşimi (UNION)', rs[0], rs, loops);
  return { ok: true, msg: `${rs.length} bölge birleştirildi → ${loops.length} halka`, id: loops.length ? rs[0] : null };
}

/** INTERSECT */
export function intersectCommand(doc, ids) {
  const rs = regionIds(doc, ids);
  if (rs.length < 2) return { ok: false, msg: 'En az 2 bölge seçilmeli (REGION ile oluşturun)' };
  const loops = intersectAll(rs.map((id) => loopsOf(doc, id)));
  applyResult(doc, 'Bölge kesişimi (INTERSECT)', rs[0], rs, loops);
  return loops.length ? { ok: true, msg: `${rs.length} bölgenin kesişimi → ${loops.length} halka`, id: rs[0] } : { ok: true, msg: 'Ortak alan yok: boş bölge oluştu — silindi', id: null };
}

/** SUBTRACT: fromIds − subIds */
export function subtractCommand(doc, fromIds, subIds) {
  const A = regionIds(doc, fromIds), from = new Set(A);
  const B = regionIds(doc, subIds).filter((id) => !from.has(id));
  if (!A.length) return { ok: false, msg: 'Çıkarılacağı bölge seçilmedi' };
  if (!B.length) return { ok: false, msg: 'Çıkarılacak bölge seçilmedi' };
  const loops = subtractAll(A.map((id) => loopsOf(doc, id)), B.map((id) => loopsOf(doc, id)));
  applyResult(doc, 'Bölge farkı (SUBTRACT)', A[0], [...A, ...B], loops);
  return loops.length ? { ok: true, msg: `${A.length} bölgeden ${B.length} bölge çıkarıldı → ${loops.length} halka`, id: A[0] } : { ok: true, msg: 'Sonuç boş bölge — silindi', id: null };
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

const done = (ed, r, selId = null) => {
  ed.sel.clear();
  if (selId != null && ed.doc.items.has(selId)) ed.sel.add(selId);
  ed.selectionChanged();
  ed.app.message(r.msg, !r.ok);
};

registerAction('region', (ed) => {
  const r = regionCommand(ed.doc, [...ed.sel]);
  ed.sel.clear();
  for (const id of r.ids) ed.sel.add(id);
  ed.selectionChanged();
  ed.app.message(r.msg, !r.ok);
}, { needsSel: true });

registerAction('regunion', (ed) => { const r = unionCommand(ed.doc, [...ed.sel]); done(ed, r, r.id); }, { needsSel: true });
registerAction('regintersect', (ed) => { const r = intersectCommand(ed.doc, [...ed.sel]); done(ed, r, r.id); }, { needsSel: true });

registerAction('regsubtract', async (ed) => {
  const from = regionIds(ed.doc, [...ed.sel]);
  if (!from.length) { done(ed, { ok: false, msg: 'FARK: önce çıkarılacağı bölgeleri seçin (seçimde bölge yok)' }); return; }
  ed.sel.clear(); ed.selectionChanged();
  const sub = ed.askSelection ? await ed.askSelection(`FARK — ${from.length} bölgeden çıkarılacak bölgeleri seçin, ardından Enter (Esc: iptal)`) : null;
  if (!sub) { ed.app.message('FARK iptal edildi'); return; }
  const r = subtractCommand(ed.doc, from, sub);
  done(ed, r, r.id);
}, { needsSel: true });

registerAction('massprop', (ed) => {
  const H = getHost(), { h } = H;
  const res = massPropsOf(ed.doc, [...ed.sel]);
  if (!res.total) { ed.app.message('MASSPROP: seçimde bölge yok (REGION ile oluşturun)', true); return; }
  const fmt = (v) => (+(+v).toPrecision(10)).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
  const parts = [];
  if (res.each.length > 1) parts.push(`Toplam (${res.each.length} bölge; integraller toplanır — örtüşen bölgeler iki kez sayılır)\n${massPropsReport(res.total, fmt)}`);
  res.each.forEach((x, i) => parts.push(`${res.each.length > 1 ? `Bölge ${i + 1}\n` : ''}${massPropsReport(x.mp, fmt)}`));
  const text = parts.join('\n\n');
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, `Kütle özellikleri (MASSPROP) — ${res.each.length} bölge`),
      h('pre', { style: 'max-height:55vh;overflow:auto;user-select:text;font-size:12px' }, text),
      h('p', { class: 'muted' }, `Değerler çizim biriminde (alan: birim², moment: birim⁴), WCS'ye göre. Yaylar tam formülle hesaplanır; elips/spline'dan oluşturulan bölgelerde sınır kiriş yaklaşımıdır.${res.skipped ? ` ${res.skipped} bölge olmayan nesne atlandı.` : ''}`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { try { navigator.clipboard?.writeText(text); ed.app.message('Panoya kopyalandı'); } catch { /* yok say */ } } }, 'Kopyala'),
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob('massprop.mpr', text.replace(/\n/g, '\r\n'), 'text/plain', [{ name: 'MASSPROP raporu', extensions: ['mpr', 'txt'] }]) }, 'Dosyaya yaz (.mpr)'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}, { needsSel: true });

registerMenuItem({ label: 'Bölge oluştur (REGION)', kbd: 'REG', run: () => getHost().editor.run('REGION') });
registerMenuItem({ label: 'Bölge birleşim (UNION)', kbd: 'UNI', run: () => getHost().editor.run('UNION') });
registerMenuItem({ label: 'Bölge fark (SUBTRACT)', kbd: 'SU', run: () => getHost().editor.run('SUBTRACT') });
registerMenuItem({ label: 'Bölge kesişim (INTERSECT)', kbd: 'IN', run: () => getHost().editor.run('INTERSECT') });
registerMenuItem({ label: 'Kütle özellikleri (MASSPROP)', run: () => getHost().editor.run('MASSPROP') });
