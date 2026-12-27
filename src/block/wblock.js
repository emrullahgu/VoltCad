// Ü3.9 WBLOCK — blok, seçim ya da tüm çizimi yeni bir çizim dosyasına (.dxf / .vcad) yazma. Saf mantık, DOM yok.
// Arayüz: src/ext/blocks.js · Belge: docs/features/blocks.md · Testler: tests/block-wblock.test.js
//
// Kaynak:
//   block     bir blok tanımı: nesneleri blok çerçevesinde (taban noktası → 0,0); ATTDEF'ler korunur, böylece dosya başka
//             çizime blok olarak eklendiğinde öznitelikler gelir
//   objects   seçili nesneler: seçilen baz noktası 0,0 olur
//   all       tüm çizim: model + paftalar (pencereleriyle), gruplar, kısıtlar ve eklenti verisi; kullanılmayan blok / katman /
//             çizgi tipi / yazı stili yazılmaz (AutoCAD "Entire drawing"). doc burada model belgesi olmalıdır.
// block / objects: yeni dosya yalnız gereken tanımları taşır (iç içe bloklar, katmanlar, çizgi tipleri, yazı stilleri). Nesnelerin UID ve
// tutamaçları atılır (yeni çizimde yeniden verilir); kaynak çizim değişmez.
import { UNIT_VARS } from '../units.js';
import { translate } from '../geometry.js';
import { blockRefName } from '../blockref.js';
import { mlBlockRefs } from '../mleaderrefs.js';
import { loadStyles } from '../mleader.js';
import { load as loadDimStyles } from '../dimstyle.js';
import { transformEntity, CadDocument } from '../document.js';
import { VCAD_VERSION } from '../vcad-migrate.js';
import { writeDxf2004 } from '../dxf2004.js';
import { blockDeps } from './core.js';
import { purgeScan } from '../hygiene.js';
import { dimStyleNames } from './purge.js';
import { stylesOf } from '../table/transfer.js';
import { newUid } from '../uid.js';
import { namedStylesOf, styleRefs } from '../styletransfer.js';
import { remapUids, dropLooseAssoc } from '../clipboard/clip.js';
import { attribsFor } from './attribs.js';
import { registry } from '../ext-api.js';
import { annoExt, rescaleK, unitRatio } from '../anno/transfer.js'; // ek açıklama ölçekleri
import { sanitizeCfg } from '../annoscale.js';
import { t } from '../i18n.js';

const clone = (o) => structuredClone(o);
const U = (s) => String(s ?? '').toUpperCase();
const TEXTY = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB', 'DIMENSION', 'LEADER', 'MULTILEADER', 'MLEADER']);

function strip(e) {
  delete e.uid; delete e.handle; delete e._bedit; delete e._bjoin; delete e._bout; delete e.ownerBlockRecordSoftId; delete e.ownerHandle;
  for (const a of Array.isArray(e.attribs) ? e.attribs : []) { delete a.uid; delete a.handle; }
  return e;
}
/** Nesneler arası bağlar (ilişkili tarama, ilişkisel ölçü) yazılan kopyalara çevrilir: yalnız bağ kurulan nesne yeni UID alır; dosyaya yazılmayan nesneye giden bağ kopar */
function relink(ents, olds) {
  const map = new Map(), used = new Set();
  ents.forEach((e, i) => { if (olds[i]) map.set(olds[i], (e.uid = newUid())); });
  const look = { has: (u) => map.has(u), get: (u) => { const n = map.get(u); if (n) used.add(n); return n; } }, uids = new Set(map.values());
  const out = ents.map((e) => { remapUids(e, look); return dropLooseAssoc(e, uids); });
  for (const e of out) if (!used.has(e.uid)) delete e.uid;
  return out;
}
function topRefs(ents) {
  const names = new Set();
  for (const e of ents) {
    const r = blockRefName(e);
    if (r) names.add(r);
    for (const n of mlBlockRefs(e)) names.add(n);
  }
  return names;
}

/** Tüm çizimde yazılmayacak (kullanılmayan) tanımlar */
function unusedDefs(doc) {
  const s = purgeScan(doc, { keepStyles: dimStyleNames(doc) });
  return { blocks: new Set(s.blocks.filter((n) => !/^\*(model|paper)_space/i.test(n))), layers: new Set(s.layers), ltypes: new Set(s.linetypes), textStyles: new Set(s.textStyles) };
}
function wholeNative(doc) {
  const u = unusedDefs(doc);
  const n = doc.toNative();
  const native = clone({ ...n, blocks: [...doc.blocks].filter(([k]) => !u.blocks.has(k)).map(([, b]) => b), layers: [...doc.layers].filter(([k]) => !u.layers.has(k)).map(([, L]) => L),
    ltypes: n.ltypes.filter((x) => !u.ltypes.has(x.key)), textStyles: [...doc.textStyles].filter(([k]) => !u.textStyles.has(k)).map(([, s]) => s) });
  native.uid = newUid(); // yeni belge; nesne UID'leri kalır (eklenti verisi ve kısıtlar onlara başvurur)
  native.app = 'VoltCAD'; native.saved = new Date().toISOString();
  const layouts = native.layouts || [];
  const entities = native.entities.length + layouts.reduce((s, L) => s + (L.entities?.length || 0), 0);
  if (!entities) return { error: t('Yazılacak nesne yok') };
  return { native, stats: { entities, blocks: native.blocks.filter((b) => !/^\*/.test(b.name)).length, layers: native.layers.length, layouts: layouts.length } };
}
/** Tüm çizim → DXF: normal DXF kaydının aynısı, yalnız kullanılmayan tanımlar tablolardan geçici olarak çıkarılır */
export function wblockAllDxf(doc, version) {
  const u = unusedDefs(doc);
  const keep = { blocks: doc.blocks, layers: doc.layers, ltypes: doc.ltypes, textStyles: doc.textStyles };
  try {
    for (const k of Object.keys(keep)) doc[k] = new Map([...keep[k]].filter(([n]) => !u[k].has(n)));
    return writeDxf2004(doc, doc._srcDxf ? {} : { version }); // DXF'ten açılan çizim kendi sürümünü ve tanınmayan verisini korur
  } finally { Object.assign(doc, keep); }
}

/**
 * Yeni çizimin yerel (.vcad) nesnesi.
 * @param {object} doc
 * @param {{source:'block'|'objects'|'all', name?:string, ids?:any[], base?:number[], units?:number}} o
 * @returns {{error?:string, native?:object, stats?:{entities:number, blocks:number, layers:number, layouts:number}}}
 */
export function wblockNative(doc, o) {
  let ents = [], olds = [];
  if (o.source === 'block') {
    const blk = doc.blocks.get(o.name);
    if (!blk) return { error: t('Blok yok: {name}', { name: o.name }) };
    const bp = blk.basePoint || { x: 0, y: 0 };
    const m = translate(-(bp.x || 0), -(bp.y || 0));
    olds = (blk.entities || []).map((e) => e.uid);
    ents = (blk.entities || []).map((e) => { const c = strip(clone(e)); if (bp.x || bp.y) transformEntity(c, m); return c; });
  } else if (o.source === 'objects') {
    const ids = (o.ids || []).filter((id) => doc.items.has(id) && doc.items.get(id).e.type !== 'VIEWPORT');
    if (!ids.length) return { error: t('Nesne seçilmedi') };
    const b = o.base || [0, 0];
    const m = translate(-b[0], -b[1]);
    const order = new Map(doc.order.map((id, i) => [id, i]));
    ids.sort((a, c) => (order.get(a) ?? 0) - (order.get(c) ?? 0));
    olds = ids.map((id) => doc.items.get(id).e.uid);
    ents = ids.map((id) => { const c = strip(clone(doc.items.get(id).e)); if (b[0] || b[1]) transformEntity(c, m); return c; });
  } else if (o.source === 'all') {
    return wholeNative(doc);
  } else return { error: t('Bilinmeyen kaynak: {source}', { source: o.source }) };
  const dyn = o.source === 'block' && !!doc.blocks.get(o.name)._vis?.states?.length;
  if (dyn) { // dinamik blok düzleştirilmez (bütün durumlar üst üste binerdi): tanımı ve ilk durumda bir eklemesi yazılır
    const ins = { type: 'INSERT', layer: '0', colorIndex: 256, name: o.name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }, at = attribsFor(doc.blocks.get(o.name), ins);
    ents = [at.length ? { ...ins, attribs: at } : ins];
    olds = []; // yazılan tek nesne yeni eklemedir
  }
  if (!ents.length) return { error: t('Yazılacak nesne yok') };
  ents = relink(ents, olds);
  // bağımlılıklar
  let deps = blockDeps(doc.blocks, topRefs(ents));
  const inside = () => [...ents, ...[...deps].flatMap((n) => doc.blocks.get(n)?.entities || [])];
  const named = namedStylesOf(doc, inside()), refs = styleRefs(named, inside());
  if (refs.blocks.length) deps = blockDeps(doc.blocks, new Set([...topRefs(ents), ...refs.blocks.filter((n) => doc.blocks.has(n))]));
  if (o.source === 'block' && !dyn) deps.delete(o.name); // tanımın kendisi dosyanın modelidir
  const blocks = [...deps].map((n) => { const b = clone(doc.blocks.get(n)), was = (b.entities || []).map((e) => e.uid); if (b.entities) b.entities = relink(b.entities.map(strip), was); delete b.handle; return b; });
  const all = [...ents, ...blocks.flatMap((b) => b.entities || [])];
  const layerNames = new Set(['0']), ltNames = new Set(), styleNames = new Set();
  const visit = (e) => {
    if (!e || typeof e !== 'object') return;
    layerNames.add(e.layer || '0');
    if (e.lineType) ltNames.add(U(e.lineType));
    const tx = e.text && typeof e.text === 'object' ? e.text : e;
    if (TEXTY.has(e.type) && tx.styleName) styleNames.add(U(tx.styleName));
    for (const a of e.attribs || []) visit(a);
  };
  for (const e of all) visit(e);
  for (const n of refs.text) styleNames.add(U(n));
  const layers = [];
  for (const n of layerNames) {
    const L = doc.layers.get(n);
    layers.push(L ? clone(L) : { name: n, color: '#ffffff', off: false, frozen: false, locked: false });
    if (L?.lt) ltNames.add(U(L.lt));
  }
  const ltypes = [...(doc.ltypes || new Map())].filter(([k]) => ltNames.has(U(k))).map(([key, def]) => ({ key, def: clone(def) }));
  const textStyles = [...(doc.textStyles || new Map())].filter(([k]) => styleNames.has(U(k)) || U(k) === 'STANDARD').map(([, s]) => clone(s));
  const units = Number.isInteger(o.units) ? o.units : (o.source === 'block' && (doc.blocks.get(o.name)?.units || (doc.blocks.get(o.name)?.annotative && doc.units ? 4 : 0))) || // açıklayıcı tanım kâğıt mm'sindedir
    (doc.units ?? 4); // 0: birimsiz çizim birimsiz kalır
  const ur = unitRatio(doc.units, units); // birim etiketi değişir, geometri sayıları aynı kalır: kâğıt boyutu yeni birimden
  for (const e of all) rescaleK(e, ur, true);
  const ext = annoExt(doc);
  const native = {
    format: 'voltcad', version: VCAD_VERSION, units, ltscale: doc.ltscale || 1, header: { INSUNITS: units, ...Object.fromEntries(UNIT_VARS.filter((k) => doc.header?.[k] != null).map((k) => [k, doc.header[k]])) }, layers, ltypes, textStyles, psltscale: doc.psltscale === 0 ? 0 : 1,
    blocks, entities: ents, constraints: [], idMap: [], layouts: [], app: 'VoltCAD', saved: new Date().toISOString(), ...(ext ? { docExt: ext } : {}),
  };
  const tbl = stylesOf(doc, all), names = Object.keys(tbl); // r5/tablo
  const more = { ...(names.length && { tablestyles: { cur: names[0], tbl } }), ...(Object.keys(named.dim).length && { dimstyle: { v: 1, tbl: named.dim, cur: 'Standard', ovr: {} } }), ...(Object.keys(named.ml).length && { mleader: named.ml }) };
  if (Object.keys(more).length) native.docExt = { ...native.docExt, ...more }; // ölçek listesinin (ext) üzerine yazılmaz
  return { native, stats: { entities: ents.length, blocks: blocks.length, layers: layers.length, layouts: 0 } };
}

/** Yerel nesneden geçici belge (DXF yazımı ya da test için) */
export function docFromNative(native, name = 'wblock.dxf') {
  const d = new CadDocument();
  // eklenti kancaları çalıştırılmaz: bazıları açık çizimin oturum durumunu tutar (ör. KARŞILAŞTIR), geçici belge onu sıfırlardı
  const hooks = registry.nativeHooks;
  registry.nativeHooks = [];
  try { d.loadNative(clone(native), name); } finally { registry.nativeHooks = hooks; }
  if (native.docExt?.scalelist) d._scaleList = clone(native.docExt.scalelist.list);
  if (native.docExt?.annoscale) d.annoscale = sanitizeCfg(native.docExt.annoscale, d);
  if (native.docExt?.tablestyles?.tbl) d.tableStyles = clone(native.docExt.tablestyles);
  if (native.docExt?.dimstyle) loadDimStyles(d, clone(native.docExt.dimstyle));
  if (native.docExt?.mleader) loadStyles(d, clone(native.docExt.mleader));
  return d;
}

/** Yerel nesneden DXF metni. version: AC1018 (varsayılan) … AC1032 */
export function wblockDxf(native, name = 'wblock.dxf', version = undefined) {
  return writeDxf2004(docFromNative(native, name), { version });
}

/** Önerilen dosya adı (geçersiz karakterler _) */
export function wblockFileName(o, docName = 'cizim') {
  const base = o.source === 'block' ? String(o.name || 'blok') : `${String(docName).replace(/\.[^.]+$/, '')}_${o.source === 'all' ? 'tum' : 'secim'}`;
  return base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120) || 'blok';
}
