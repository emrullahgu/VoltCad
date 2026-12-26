// Ü3.9 Blok çekirdeği — BLOCK diyaloğu, INSERT, ATTDEF, EATTEDIT, BATTMAN / ATTSYNC için saf mantık (DOM yok).
// Arayüz ve komutlar: src/ext/blocks.js · Belge: docs/features/blocks.md · Testler: tests/block-core.test.js
//
// Blok tanımı (doc.blocks değeri) çekirdekteki biçimdir: {name, basePoint, entities}. Bu birim isteğe bağlı alanlar ekler
// (.vcad'e olduğu gibi yazılır; DXF/DWG yazıcısı bunları henüz BLOCK_RECORD'a aktarmaz — bkz. belge "Entegrasyon"):
//   description   açıklama (DXF BLOCK 4)
//   units         ekleme birimi, INSUNITS kodu (0 birimsiz; DXF BLOCK_RECORD 70)
//   explodable    false → X / EXPLODE ve INSERT "Parçala" reddedilir (DXF BLOCK_RECORD 280; varsayılan true)
//   scaleUniform  true → eklemede X = Y = Z ölçek zorunlu (DXF BLOCK_RECORD 281)
//   annotative    açıklayıcı blok işareti (AutoCAD AcadAnnotative genişletilmiş verisi)
//
// Öznitelik tanımı (ATTDEF) biçimi src/blockify.js ile aynıdır: {type:'ATTDEF', tag, prompt, text (varsayılan değer),
// startPoint, endPoint, textHeight, rotation, halign, valign, flags, styleName?, lockPosition?}. flags: 1 görünmez,
// 2 sabit, 4 doğrula, 8 ön ayarlı (DXF 70). Eklemenin öznitelikleri (ATTRIB) src/palettes.js attribsFor ile üretilir.
//
// Belge değişiklikleri tek geri alma adımıdır: blok tablosu değişikliği commit kancalarıyla (undo / redo) nesne
// değişiklikleriyle aynı adıma bağlanır (commitBlocks).
import { srcUnits, dstUnits } from '../options/sysvars.js';
import { mlBlockRefs } from '../mleaderrefs.js';
import { mul, translate, rotate, scale, apply, flatInsert } from '../geometry.js';
import { transformEntity } from '../document.js';
import { newItemId } from '../itemid.js';
import { freshIdentity } from '../dxfident.js';
import { attribsFor, unitFactor, unitUnconverted } from '../palettes.js';
import { dependentBlocks, rebuildBlockRefs } from '../arrays.js';
import { explodeEntity } from '../modify.js';
import { nameOk } from '../ops.js';
import { commitAcross } from '../multicommit.js';
import { annoBlock, annotateInsert, syncAnnoAttribs, paperDefinition } from '../anno/insert.js'; // ek açıklamalı blok
import { t, decimalSep } from '../i18n.js';

const clone = (o) => structuredClone(o);
const U = (s) => String(s ?? '').trim().toUpperCase();
/** Model / kâğıt alanı ve anonim (*D, *U, *X…) bloklar kullanıcı listelerinde gösterilmez */
export const isSystemBlock = (name) => /^\*/.test(String(name || ''));
const isXref = (b) => !!(b && (b.xref || b._xref || b.isXref || (b.flags & 4)));

/** Belgede kullanılmayan yeni nesne kimliği */
export function allocId(doc) {
  let id;
  do id = newItemId(); while (doc?.items?.has(id));
  return id;
}

/**
 * Düzenlenebilir sayı metni: binlik ayırıcısız, dilin ondalık ayırıcısıyla ("12500,5"). Binlikli metin ("12.500")
 * düzenlenip geri okunduğunda parseNum tek noktayı ondalık sayar ve 12600 yerine 12,6 çıkardı.
 */
export const editNum = (v, d = 4) => (v != null && v !== '' && Number.isFinite(+v) ? String(+(+v).toFixed(d)).replace('.', decimalSep()) : '');

// ---------------------------------------------------------------- blok tablosu
/** Kullanıcıya gösterilecek bloklar (sistem / dış başvuru blokları ve görünürlük durumundan türetilenler hariç), ada göre sıralı */
export function userBlocks(doc) {
  return [...doc.blocks.entries()].filter(([n, b]) => !isSystemBlock(n) && !isXref(b) && !b?._countTable && !b?._derived)
    .map(([n]) => n).sort((a, b) => a.localeCompare(b, 'tr'));
}

/** Ad karşılaştırma anahtarı: büyük/küçük harf duyarsız (AutoCAD); Türkçe ı / İ, I / i ile karıştırılmaz ("KAPI" ≠ "kapı") */
export const nameKey = (s) => String(s ?? '').replace(/ı/g, '\uE001').replace(/İ/g, '\uE002').toUpperCase();
/** Çizimdeki blok adı (birebir, yoksa büyük/küçük harf duyarsız eşleşen) ya da null */
export function findBlockName(doc, name) {
  const n = String(name ?? '');
  if (doc.blocks.has(n)) return n;
  const k = nameKey(n);
  for (const x of doc.blocks.keys()) if (nameKey(x) === k) return x;
  return null;
}

/** Blok adı denetimi: hata metni ya da null. opts.redefine: var olan ad kabul edilir */
export function blockNameError(doc, name, { redefine = false } = {}) {
  const n = String(name ?? '');
  if (!n.trim()) return t('Blok adı boş olamaz');
  if (n.trim() !== n) return t('Blok adı boşlukla başlayamaz / bitemez');
  if (isSystemBlock(n)) return t('"*" ile başlayan adlar sistem bloklarına ayrılmıştır');
  if (!nameOk(n)) return t('Geçersiz blok adı (< > / \\ " : ; ? * | = , ` yasak)');
  const old = findBlockName(doc, n);
  if (old != null && isXref(doc.blocks.get(old))) return t('"{name}" bir dış referans; blok olarak tanımlanamaz', { name: old });
  if (!redefine && old != null) return t('"{name}" adında blok zaten var', { name: old });
  return null;
}

/** BLOK_1, BLOK_2… ilk boş ad */
export function suggestName(doc, prefix = 'BLOK_') {
  let i = 1;
  while (findBlockName(doc, `${prefix}${i}`) != null) i++;
  return `${prefix}${i}`;
}

/** Blok başvuru sayıları: model + paftalar + diğer blok tanımlarının içi. Map(ad → {model, layouts, nested}) */
export function blockUsage(doc) {
  const m = new Map();
  const get = (n) => { let r = m.get(n); if (!r) { r = { model: 0, layouts: 0, nested: 0 }; m.set(n, r); } return r; };
  const refName = (e) => ((e?.type === 'INSERT' || e?.type === 'DIMENSION') && typeof e.name === 'string' ? e.name : null);
  for (const it of doc.items.values()) { const n = refName(it.e); if (n) get(n).model++; }
  for (const L of doc.layouts || []) {
    const ents = L._doc ? [...L._doc.items.values()].map((it) => it.e) : L.entities || [];
    for (const e of ents) { const n = refName(e); if (n) get(n).layouts++; }
  }
  for (const [bn, b] of doc.blocks) for (const e of b?.entities || []) { const n = refName(e); if (n && n !== bn) get(n).nested++; }
  return m;
}

/** a bloğu (dolaylı) b bloğunu içeriyor mu — döngü denetimi */
export function blockContains(blocks, a, b, seen = new Set()) {
  if (a === b) return true;
  if (seen.has(a)) return false;
  seen.add(a);
  for (const e of blocks.get(a)?.entities || []) if (e?.type === 'INSERT' && typeof e.name === 'string' && blockContains(blocks, e.name, b, seen)) return true;
  return false;
}

/** Modelin kurulmuş bütün belgeleri (model + açılmış paftalar); extra: ayrıca etkin belge */
export function builtDocs(model, extra = null) {
  return [...new Set([model, ...(model?.layouts || []).map((L) => L._doc), extra].filter(Boolean))];
}
/** Blok tanımı değişince ona başvuran nesneleri modelde VE açılmış bütün paftalarda yeniden çizer */
export function rebuildRefsAll(model, names, extra = null) {
  for (const d of builtDocs(model, extra)) rebuildBlockRefs(d, names);
}

/**
 * Blok tablosu + nesne değişikliklerini TEK geri alma adımında uygular.
 * @param {object} doc
 * @param {string} label
 * @param {{name:string, before:object|null, after:object|null}[]} blockChanges  after null → silinir
 * @param {{id, before, after}[]} [changes]
 * @param {{onRestore?: (side:string) => void, model?: object, linked?: Map<object, any[]>}} [o]  model: model belgesi (doc
 *   pafta belgesiyse; tablolar ortaktır); linked: öteki alanların nesne değişiklikleri (belge → değişiklikler), aynı adıma bağlanır
 * @returns {object|undefined} geri alma adımı (doc.commit gibi)
 */
export function commitBlocks(doc, label, blockChanges, changes = [], o = {}) {
  const names = blockChanges.map((b) => b.name);
  const set = (side) => { for (const b of blockChanges) { const v = b[side]; if (v) doc.blocks.set(b.name, v); else doc.blocks.delete(b.name); } };
  const model = o.model || doc;
  const rebuild = () => { if (names.length) rebuildRefsAll(model, names, doc); };
  const hooks = {
    undo: () => { set('before'); rebuild(); o.onRestore?.('undo'); },
    redo: () => { set('after'); rebuild(); o.onRestore?.('redo'); },
  };
  set('after');
  const per = new Map([...(o.linked || [])].filter(([d, ch]) => d !== doc && ch?.length));
  let op;
  if (per.size) { per.set(doc, changes); op = commitAcross(doc, per, label, hooks).op; }
  else op = doc.commit(label, changes, blockChanges.length || o.onRestore ? hooks : null);
  rebuild();
  doc.dirty = true; model.dirty = true;
  return op;
}

// ---------------------------------------------------------------- BLOCK (diyalog)
/** Tanım özellikleri (yalnız varsayılandan farklılar yazılır) */
export function blockProps(o = {}) {
  const p = {};
  if (o.description != null && String(o.description).trim()) p.description = String(o.description).trim().slice(0, 1000);
  const u = Number(o.units);
  if (Number.isInteger(u) && u > 0 && u <= 24) p.units = u;
  if (o.explodable === false) p.explodable = false;
  if (o.scaleUniform) p.scaleUniform = true;
  if (o.annotative) p.annotative = true;
  return p;
}

/**
 * Tanımdan nesne çıkarır. Dinamik bloğun görünürlük durumları (_vis.states[].idx) nesne SIRA NUMARASI tuttuğundan
 * yeni sıraya göre yeniden eşlenir (yoksa durumlar yanlış nesneyi gösterirdi).
 * @param {object} blk
 * @param {(e, i) => boolean} drop
 */
export function dropEntities(blk, drop) {
  const entities = [], to = new Map();
  (blk.entities || []).forEach((e, i) => { if (drop(e, i)) return; to.set(i, entities.length); entities.push(e); });
  return remapVis({ ...blk, entities }, to);
}
function remapVis(blk, to) {
  if (!blk._vis?.states) return blk;
  return { ...blk, _vis: { ...blk._vis, states: blk._vis.states.map((s) => ({ ...s, idx: (s.idx || []).filter((i) => to.has(i)).map((i) => to.get(i)).sort((a, b) => a - b) })) } };
}

/**
 * BLOCK diyaloğunun planı (belge değişmez).
 * @param {object} doc
 * @param {{name:string, base:number[], ids:any[], objects?:'retain'|'convert'|'delete', redefine?:boolean,
 *          description?, units?, explodable?, scaleUniform?, annotative?, props?:object, newId?:() => any}} o
 * @returns {{error?:string, name?:string, def?:object, before?:object|null, changes?:any[], insert?:object|null, insId?:any}}  name: yazılacak tablo anahtarı
 */
export function planBlock(doc, o) {
  let name = String(o.name ?? '');
  const err = blockNameError(doc, name, { redefine: !!o.redefine });
  if (err) return { error: err };
  name = findBlockName(doc, name) ?? name; // "kapi" → var olan "KAPI" (yeniden tanımlama aynı anahtara yazılır)
  const ids = (o.ids || []).filter((id) => doc.items.has(id) && doc.items.get(id).e.type !== 'VIEWPORT'); // pafta penceresi blok içinde olamaz;
  if (!ids.length) return { error: t('Nesne seçilmedi') };
  const base = Array.isArray(o.base) ? o.base : [0, 0];
  if (!Number.isFinite(base[0]) || !Number.isFinite(base[1])) return { error: t('Geçersiz baz noktası') };
  // kendine başvuru: seçimde bu bloğu (dolaylı) içeren bir ekleme varsa tanım döngüye girer
  for (const id of ids) {
    const e = doc.items.get(id).e;
    if (e.type === 'INSERT' && (e.name === name || blockContains(doc.blocks, e.name, name))) return { error: t('Seçimde "{name}" bloğunun kendisine başvuran ekleme var', { name }) };
  }
  const m = translate(-base[0], -base[1]);
  const entities = ids.map((id) => { const e = clone(doc.items.get(id).e); freshIdentity(doc, e, { uid: true }); delete e._bedit; delete e._bjoin; delete e._bout; transformEntity(e, m); return e; });
  if (o.annotative) paperDefinition(doc, entities, transformEntity); // açıklayıcı blok tanımı kâğıt mm'sindedir
  const before = doc.blocks.get(name) || null;
  // _vis (görünürlük durumları) ve sayım tablosu verisi eski nesne listesine aittir: yeni içerikle taşınmaz
  const def = { ...(before && o.redefine ? Object.fromEntries(Object.entries(before).filter(([k]) => !['_vis', '_derived', '_dynOf', '_countTable', '_countSig', 'entities', 'basePoint', 'description', 'units', 'explodable', 'scaleUniform', 'annotative'].includes(k))) : {}),
    name, basePoint: { x: 0, y: 0, z: 0 }, entities, ...blockProps(o.annotative && !doc.isPaper && o.units ? { ...o, units: 4 } : o) };
  const objects = o.objects || 'convert';
  const changes = [];
  let insert = null, insId = null;
  if (objects === 'convert' || objects === 'delete') for (const id of ids) changes.push({ id, before: clone(doc.items.get(id).e), after: null });
  if (objects === 'convert') {
    insert = { type: 'INSERT', layer: '0', colorIndex: 256, lineType: '', isVisible: true, ...(o.props || {}), name,
      insertionPoint: { x: base[0], y: base[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } };
    const at = attribsFor(def, insert);
    if (at.length) insert.attribs = at;
    annotateInsert(doc, insert, def);
    insId = (o.newId || (() => allocId(doc)))();
    changes.push({ id: insId, before: null, after: insert });
  }
  return { name, def, before, changes, insert, insId };
}

// ---------------------------------------------------------------- INSERT
/** Ekleme dönüşümü: dünya ← blok (taban noktası ekleme noktasına) */
export function insertMatrix(ins, blk) {
  ins = flatInsert(ins);
  const bp = blk?.basePoint || { x: 0, y: 0 };
  const p = ins.insertionPoint || { x: 0, y: 0 };
  return mul(translate(p.x, p.y), mul(rotate(ins.rotation || 0), mul(scale(ins.xScale ?? 1, ins.yScale ?? 1), translate(-(bp.x || 0), -(bp.y || 0)))));
}

/**
 * INSERT planı (belge değişmez).
 * @param {object} doc
 * @param {string} name
 * @param {{pt:number[], sx?:number, sy?:number, sz?:number, uniform?:boolean, rotation?:number (rad), explode?:boolean,
 *          unitScale?:boolean, values?:Object<string,string>, props?:object,
 *          base?:number[] (blok koordinatı), cols?, rows?, colSp?, rowSp? (MINSERT)}} o
 * @returns {{error?:string, entities?:object[], insert?:object, factor?:number, unitNote?:string}}
 */
export function planInsert(doc, name, o = {}) {
  const blk = doc.blocks.get(name);
  if (!blk) return { error: t('Blok yok: {name}', { name }) };
  const pt = o.pt || [0, 0];
  if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return { error: t('Geçersiz ekleme noktası') };
  let sx = Number.isFinite(o.sx) && o.sx !== 0 ? o.sx : 1;
  let sy = Number.isFinite(o.sy) && o.sy !== 0 ? o.sy : sx;
  let sz = Number.isFinite(o.sz) && o.sz !== 0 ? o.sz : sx;
  if (o.uniform || blk.scaleUniform) { sy = Math.sign(sy) * Math.abs(sx); sz = Math.abs(sx); }
  let factor = 1, unitNote = '';
  const from = srcUnits(blk.units), to = annoBlock(doc, blk) ? 4 : dstUnits(doc.units); // açıklayıcı blok önce kâğıt mm'sine; // Ü5.5: INSUNITSDEFSOURCE / INSUNITSDEFTARGET
  if (o.unitScale !== false && from) {
    factor = unitFactor(from, to);
    if (unitUnconverted(from, to)) unitNote = t('Blok birimi çevrilemedi, ölçek ×1');
    sx *= factor; sy *= factor; sz *= factor;
  }
  const insert = { type: 'INSERT', layer: '0', colorIndex: 256, lineType: '', isVisible: true, ...(o.props || {}), name,
    insertionPoint: { x: pt[0], y: pt[1], z: 0 }, xScale: sx, yScale: sy, zScale: sz, rotation: Number.isFinite(o.rotation) ? o.rotation : 0,
    columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } };
  if (o.base) { // INSERT "Taban noktası": bloğun bu noktası (blok koordinatı) ekleme noktasına oturur
    const q = apply(insertMatrix(insert, blk), o.base[0], o.base[1]);
    insert.insertionPoint = { x: 2 * pt[0] - q[0], y: 2 * pt[1] - q[1], z: 0 };
  }
  if (o.cols > 1 || o.rows > 1) Object.assign(insert, { columnCount: o.cols || 1, rowCount: o.rows || 1, columnSpacing: o.colSp || 0, rowSpacing: o.rowSp || 0 }); // MINSERT
  const at = attribsFor(blk, insert);
  if (at.length) {
    const vals = o.values || {};
    for (const a of at) { const v = vals[a.tag] ?? vals[U(a.tag)]; if (v != null) a.text = String(v); }
    insert.attribs = at;
  }
  annotateInsert(doc, insert, blk, factor); // açıklayıcı blok / öznitelik: geçerli ek açıklama ölçeğinde
  if (o.explode) {
    if (blk.explodable === false) return { error: t('"{name}" bloğu parçalanamaz olarak tanımlı', { name }) };
    const parts = explodeEntity(doc, insert); // görünür öznitelik değerleri çekirdekte yazıya (TEXT) çevrilir
    // blok var ama null: açılım TESS_LIMITS sınırını aştı (boş blok [] verir)
    if (!parts) return { error: t('"{name}" bloğu parçalanamayacak kadar büyük; "parçala" kapalı ekleyin', { name }) };
    return { entities: parts.map((p) => { delete p.uid; delete p.handle; return p; }), insert, factor, unitNote };
  }
  return { entities: [insert], insert, factor, unitNote };
}

/** X / EXPLODE kancası (registerExploder 'INSERT'): parçalanamaz blokta boş dizi → parçalanmaz; değilse null (çekirdeğe bırak) */
export function explodeGuard(doc, e) {
  const blk = e?.type === 'INSERT' ? doc?.blocks?.get(e.name) : null;
  return blk && blk.explodable === false ? [] : null;
}

// ---------------------------------------------------------------- ATTDEF
export const ATT_FLAGS = Object.freeze({ invisible: 1, constant: 2, verify: 4, preset: 8 });
/** Etiket denetimi: hata metni ya da null (AutoCAD: boşluk ve "!" içeremez) */
export function tagError(tag) {
  const s = String(tag ?? '').trim();
  if (!s) return t('Etiket boş olamaz');
  if (/\s/.test(s)) return t('Etiket boşluk içeremez');
  if (/[!<>"]/.test(s)) return t('Etiket ! < > " içeremez');
  if (s.length > 255) return t('Etiket en çok 255 karakter');
  return null;
}
/** Bayrak nesnesi ↔ DXF 70 */
export const flagsOf = (m = {}) => Object.entries(ATT_FLAGS).reduce((s, [k, v]) => (m[k] ? s | v : s), 0);
export const modesOf = (f = 0) => Object.fromEntries(Object.entries(ATT_FLAGS).map(([k, v]) => [k, !!(f & v)]));

/**
 * Öznitelik tanımı nesnesi.
 * @param {{tag, prompt?, value?, modes?:{invisible,constant,verify,preset}, lockPosition?, pt:number[], height?, rotation? (rad),
 *          halign?, valign?, styleName?, layer?, colorIndex?}} o
 */
export function makeAttdef(o) {
  const err = tagError(o.tag);
  if (err) throw new Error(err);
  const tag = U(o.tag);
  const pt = o.pt || [0, 0];
  const a = {
    type: 'ATTDEF', layer: o.layer || '0', colorIndex: o.colorIndex ?? 256, tag, prompt: o.prompt != null && String(o.prompt) !== '' ? String(o.prompt) : tag,
    text: o.value != null ? String(o.value) : '', startPoint: { x: pt[0], y: pt[1], z: 0 }, endPoint: { x: pt[0], y: pt[1], z: 0 },
    textHeight: Number(o.height) > 0 ? Number(o.height) : 2.5, rotation: Number.isFinite(o.rotation) ? o.rotation : 0, xScale: 1,
    halign: Number.isInteger(o.halign) ? o.halign : 0, valign: Number.isInteger(o.valign) ? o.valign : 0, flags: flagsOf(o.modes),
  };
  if (o.styleName) a.styleName = o.styleName;
  if (o.lockPosition) a.lockPosition = true;
  return a;
}
/** ATTDEF metin alanları (çekirdekte düz ya da .text nesnesinde olabilir) */
export const attText = (a) => (a?.text && typeof a.text === 'object' ? a.text : a);
const attValue = (a) => String((a?.text && typeof a.text === 'object' ? a.text.text : a?.text) ?? '');
/** Sonraki öznitelik için "öncekinin altına hizala" noktası (yükseklik × 1,5 aşağı) */
export function belowPoint(prev) {
  const tx = attText(prev);
  const p = tx?.startPoint || { x: 0, y: 0 };
  const h = tx?.textHeight || 2.5, r = tx?.rotation || 0;
  return [p.x + Math.sin(r) * h * 1.5, p.y - Math.cos(r) * h * 1.5];
}

// ---------------------------------------------------------------- BATTMAN
/** Bloğun öznitelik tanımları (sırasıyla): [{index, tag, prompt, value, modes, def}] */
export function attdefList(blk) {
  const out = [];
  (blk?.entities || []).forEach((e, index) => {
    if (e?.type !== 'ATTDEF') return;
    out.push({ index, tag: String(e.tag ?? ''), prompt: String(e.prompt ?? ''), value: attValue(e), modes: modesOf(e.flags || 0), def: e });
  });
  return out;
}
/** Öznitelik tanımı olan kullanıcı blokları */
export const attributedBlocks = (doc) => userBlocks(doc).filter((n) => attdefList(doc.blocks.get(n)).length > 0);

/** Yeni blok tanımı: ATTDEF'ler verilen etiket sırasıyla (diğer nesnelerin yeri korunur; listede olmayanlar sona) */
export function reorderAttdefs(blk, tags) {
  const ents = blk.entities || [];
  const slots = [], defs = [];
  ents.forEach((e, i) => { if (e?.type === 'ATTDEF') { slots.push(i); defs.push(e); } });
  const rank = new Map(tags.map((tg, i) => [U(tg), i]));
  const sorted = defs.map((d, i) => ({ d, i })).sort((a, b) => (rank.get(U(a.d.tag)) ?? 1e9 + a.i) - (rank.get(U(b.d.tag)) ?? 1e9 + b.i)).map((x) => x.d);
  const out = ents.slice();
  slots.forEach((s, k) => { out[s] = sorted[k]; });
  const to = new Map(ents.map((_, i) => [i, i]));
  slots.forEach((s, k) => to.set(ents.indexOf(sorted[k]), s));
  return remapVis({ ...blk, entities: out }, to);
}
/** Bir tanımı değiştirir: patch {tag?, prompt?, value?, modes?, height?, rotation?, layer?, colorIndex?, lockPosition?} */
export function updateAttdef(blk, tag, patch) {
  const T = U(tag);
  let found = false;
  if (patch.tag != null) {
    const err = tagError(patch.tag);
    if (err) throw new Error(err);
    if (U(patch.tag) !== T && attdefList(blk).some((x) => U(x.tag) === U(patch.tag))) throw new Error(t('"{tag}" etiketi zaten var', { tag: U(patch.tag) }));
  }
  const entities = (blk.entities || []).map((e) => {
    if (found || e?.type !== 'ATTDEF' || U(e.tag) !== T) return e;
    found = true;
    const a = clone(e);
    const tx = attText(a);
    if (patch.tag != null) a.tag = U(patch.tag);
    if (patch.prompt != null) a.prompt = String(patch.prompt);
    if (patch.value != null) { if (a.text && typeof a.text === 'object') a.text.text = String(patch.value); else a.text = String(patch.value); }
    if (patch.modes) a.flags = flagsOf({ ...modesOf(a.flags || 0), ...patch.modes });
    if (Number(patch.height) > 0) tx.textHeight = Number(patch.height);
    if (Number.isFinite(patch.rotation)) tx.rotation = patch.rotation;
    if (patch.layer) a.layer = String(patch.layer);
    if (Number.isInteger(patch.colorIndex)) a.colorIndex = patch.colorIndex;
    if (patch.lockPosition != null) { if (patch.lockPosition) a.lockPosition = true; else { delete a.lockPosition; delete a.lockPositionFlag; } }
    return a;
  });
  if (!found) throw new Error(t('Etiket bulunamadı: {tag}', { tag: T }));
  return { ...blk, entities };
}
/** Tanımı kaldırır */
export function removeAttdef(blk, tag) {
  const T = U(tag);
  let done = false;
  return dropEntities(blk, (e) => { if (!done && e?.type === 'ATTDEF' && U(e.tag) === T) { done = true; return true; } return false; });
}
/**
 * BATTMAN taslağındaki etiket geçmişi (syncChanges renames): İLK etiket → şimdiki etiket, tanım kaldırıldıysa null.
 * from: taslaktaki etiket; to: yeni etiket ya da null (kaldır). Yeni nesne döner.
 */
export function trackTag(renames, from, to) {
  const orig = Object.keys(renames).find((k) => renames[k] === U(from)) ?? U(from);
  return { ...renames, [orig]: to == null ? null : U(to) };
}

/**
 * ATTSYNC: bloğun eklemelerindeki öznitelikleri tanımlarla eşitler (değerler korunur; konum, yükseklik, katman ve kip
 * tanımdan gelir; tanımı olmayan öznitelik kaldırılır, eksik olan varsayılan değerle eklenir).
 * @param {object} doc
 * @param {string} name
 * @param {{renames?: Object<string,string|null>, blk?: object, ids?: any[], keepOrphans?: boolean}} [o]  renames: ESKİ → YENİ etiket (null: tanım kaldırıldı); blk: henüz uygulanmamış
 *   yeni tanım; keepOrphans: tanımı olmayan öznitelikler silinmez, sona eklenir (AUDIT onarımı)
 * @returns {{id, before, after}[]}
 */
export function syncChanges(doc, name, o = {}) {
  const blk = o.blk || doc.blocks.get(name);
  if (!blk) return [];
  const sync = insertSyncer(doc, blk, o);
  const only = o.ids ? new Set(o.ids) : null;
  const out = [];
  for (const [id, it] of doc.items) {
    const e = it.e;
    if (e?.type !== 'INSERT' || e.name !== name || (only && !only.has(id))) continue;
    const after = sync(e);
    if (after) out.push({ id, before: clone(e), after });
  }
  return out;
}
/** Tek eklemeyi blk tanımıyla eşitleyen işlev: e → yeni ekleme ya da null (değişmez) */
function insertSyncer(doc, blk, o) {
  const ren = new Map(Object.entries(o.renames || {}).map(([a, b]) => [U(a), b == null ? null : U(b)]));
  const taken = new Set([...ren.values()].filter(Boolean));
  return (e) => {
    const vals = new Map();
    // yeniden adlandırılan etiketin değeri önceliklidir: A kaldırılıp B → A yapılınca yeni A, eski A'nın değerini almaz
    const own = (e.attribs || []).filter((a) => a && a.type !== 'ATTDEF');
    for (const a of own) { const k = ren.get(U(a.tag)); if (k && !vals.has(k)) vals.set(k, a); }
    for (const a of own) { const k = U(a.tag); if (!ren.has(k) && !taken.has(k) && !vals.has(k)) vals.set(k, a); }
    const fresh = attribsFor(blk, e);
    for (const a of fresh) {
      const old = vals.get(U(a.tag));
      if (old) { a.text = attValue(old); if (old.handle) a.handle = old.handle; if (old.uid) a.uid = old.uid; }
    }
    if (o.keepOrphans) { const tags = new Set(fresh.map((a) => U(a.tag))); for (const a of e.attribs || []) if (a && a.type !== 'ATTDEF' && !tags.has(ren.get(U(a.tag)) || U(a.tag))) fresh.push(clone(a)); }
    const after = { ...clone(e), attribs: fresh };
    if (!fresh.length) delete after.attribs;
    syncAnnoAttribs(after, blk, blk.units ? unitFactor(blk.units, dstUnits(doc.units)) : 1);
    return JSON.stringify(after.attribs || []) === JSON.stringify(e.attribs || []) ? null : after;
  };
}
/**
 * Başka blok TANIMLARININ içindeki eklemeleri eşitler (A bloğu B'nin içindeyse yalnız çizimdeki A'lar değil B'deki de güncellenir).
 * @returns {{blocks: {name, before, after}[], n: number}} commitBlocks blok değişiklikleri ve eşitlenen ekleme sayısı
 */
export function syncBlockDefs(doc, names, o = {}) {
  const by = new Map(), blocks = [];
  for (const nm of [].concat(names)) { const blk = o.blk || doc.blocks.get(nm); if (blk) by.set(nm, insertSyncer(doc, blk, o)); }
  let n = 0;
  for (const [name, b] of doc.blocks) {
    if (/^\*(model|paper)_space/i.test(name)) continue;
    let k = 0;
    const entities = (b.entities || []).map((e) => { const x = e?.type === 'INSERT' && by.get(e.name)?.(e); if (x) k++; return x || e; });
    if (k) { blocks.push({ name, before: b, after: { ...b, entities } }); n += k; }
  }
  return { blocks, n };
}

/**
 * syncChanges bütün alanlarda (model + paftalar): Map(belge → değişiklikler). Uygun eklemesi olan açılmamış pafta
 * (layout.entities) belge olarak kurulur (paperDoc), böylece değişiklik onun commit hattından geçer.
 */
export function syncAllChanges(model, names, o = {}) {
  const out = new Map();
  const list = [].concat(names), set = new Set(list);
  const run = (d) => { const ch = list.flatMap((n) => syncChanges(d, n, o)); if (ch.length) out.set(d, ch); };
  run(model);
  for (const L of model.layouts || []) {
    if (!L._doc && !(L.entities || []).some((e) => e?.type === 'INSERT' && set.has(e.name))) continue;
    run(model.paperDoc(L));
  }
  return out;
}
/** Map(belge → değişiklikler) toplamı */
export const changeCount = (per) => [...per.values()].reduce((s, c) => s + c.length, 0);

// ---------------------------------------------------------------- EATTEDIT
/** Eklemenin düzenlenebilir öznitelikleri: [{i, tag, prompt, value, height, rotation, layer, colorIndex, invisible}] */
export function insertAttribs(doc, e) {
  const defs = new Map(attdefList(doc.blocks.get(e?.name)).map((d) => [U(d.tag), d]));
  const out = [];
  (e?.attribs || []).forEach((a, i) => {
    if (!a || a.type === 'ATTDEF') return;
    const tx = attText(a);
    out.push({ i, tag: String(a.tag ?? ''), prompt: defs.get(U(a.tag))?.prompt || String(a.tag ?? ''), value: attValue(a), height: tx.textHeight || 2.5,
      rotation: tx.rotation || 0, layer: a.layer || e.layer || '0', colorIndex: a.colorIndex ?? 256, invisible: !!(a.flags & 1), verify: !!defs.get(U(a.tag))?.modes.verify });
  });
  return out;
}
/** Düzenlenmiş ekleme nesnesi: edits [{i, value?, height?, rotation?, layer?, colorIndex?, invisible?}] */
export function editAttribs(e, edits) {
  const after = clone(e);
  for (const ed of edits || []) {
    const a = after.attribs?.[ed.i];
    if (!a || a.type === 'ATTDEF') continue;
    const tx = attText(a);
    if (ed.value != null) { if (a.text && typeof a.text === 'object') a.text.text = String(ed.value); else a.text = String(ed.value); }
    if (Number(ed.height) > 0) tx.textHeight = Number(ed.height);
    if (Number.isFinite(ed.rotation)) tx.rotation = ed.rotation;
    if (ed.layer) a.layer = String(ed.layer);
    if (Number.isInteger(ed.colorIndex)) a.colorIndex = ed.colorIndex;
    if (ed.invisible != null) a.flags = ed.invisible ? (a.flags | 1) : (a.flags & ~1);
  }
  return after;
}

/** Öznitelik değerleri yalnız kendi bloğunda anımsanır: başka bloğa geçince boşalır (yanlış etiket yazılmasın) */
export const insertValuesFor = (last, name) => (last && last.name === name ? { ...(last.values || {}) } : {});

/** Tanım özellikleri değişikliği (BATTMAN / blok özellikleri): yeni tanım */
export function withBlockProps(blk, o) {
  const keep = Object.fromEntries(Object.entries(blk).filter(([k]) => !['description', 'units', 'explodable', 'scaleUniform', 'annotative'].includes(k)));
  return { ...keep, ...blockProps(o) };
}

/** Bloğa bağlı (iç içe) tüm blok adları (WBLOCK bağımlılıkları) */
export const blockDeps = (blocks, names) => {
  const out = new Set();
  const visit = (n) => {
    if (out.has(n) || !blocks.has(n)) return;
    out.add(n);
    for (const e of blocks.get(n).entities || []) {
      if ((e?.type === 'INSERT' || e?.type === 'DIMENSION') && typeof e.name === 'string') visit(e.name);
      for (const n of mlBlockRefs(e)) visit(n);
    }
  };
  for (const n of names) visit(n);
  return out;
};
export { dependentBlocks };
