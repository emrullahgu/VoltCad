// Ü3.5 — Pano içeriği: saf mantık (DOM yok). Ayrıntı: docs/features/pano.md · arayüz: src/ext/clipboard.js
//
//   buildClip(doc, ids, {base, name})    seçili nesneler + kullandıkları blok, katman, çizgi tipi, yazı stili → düz JSON nesnesi
//   encodeClip(clip) / decodeClip(text)  sistem panosu metni: "VOLTCAD-CLIP/1 <kimlik> <n>\n{json}"
//   planPaste(doc, clip)                 hedef çizime uyarlama: birim ölçeği, ad çakışmaları, yeni kimlikler (belgeye dokunmaz)
//   commitPaste / commitPasteBlock       planı tek geri alma adımı olarak uygular
//
// Ad çakışması (AutoCAD): hedefte aynı adlı katman, blok ya da stil varsa HEDEFTEKİ tanım kullanılır. Anonim bloklar
// (*D1, *U3…) dosyaya yereldir: içerik farklıysa yeni adla eklenir ve başvurular güncellenir.
import { transformEntity, newItemId } from '../document.js';
import { translate, scale as scaleM } from '../geometry.js';
import { freshIdentity } from '../dxfident.js';
import { newUid } from '../uid.js';
import { drawingKey, adoptShownText } from '../fields.js';
import { infAnchor } from '../infline.js'; // XLINE / RAY
import { vpValid, vpBox, scaleVpModel } from '../layout/vp.js'; // r6-pafta
import { mapOvr } from '../vplayers.js';
import { assocUids, dropAssoc } from '../hatchassoc.js';
import { jsonSafe, unitFactor, unitUnconverted } from '../palettes.js';
import { estimateBytes } from '../undomem.js';
import { isAbsPath, joinPath, dirName, makeStoredPath, pathTypeOf, samePath } from '../xref.js';
import { customScales, adoptNames, rescaleK, unitRatio } from '../anno/transfer.js'; // ek açıklama ölçekleri
import { stylesOf, cleanTables, cleanStyles, missingStyles, bakeScale, installStyles, redrawOnPaste, redrawPasted } from '../table/transfer.js'; // r5/tablo
import { namedStylesOf, hasStyles, styleRefs, cleanNamedStyles, missingNamed, installNamed } from '../styletransfer.js'; // ölçü ve çoklu kılavuz stilleri

export const CLIP_MIME = 'application/x-voltcad-clip';
export const CLIP_PREFIX = 'VOLTCAD-CLIP/1 ';
const HEAD_RE = /^VOLTCAD-CLIP\/1 ([0-9a-z]{25}) (\d{1,9})\r?\n/;
/** Sistem panosuna yazılacak en büyük metin (karakter); aşılırsa yalnız başlık yazılır (aynı pencerede yapıştırma çalışır) */
export const MAX_TEXT = 128 * 1024 * 1024;

const isObj = (v) => !!v && typeof v === 'object';
const isAnon = (n) => /^\*/.test(n);
const OWNER_KEYS = ['ownerHandle', 'ownerDictionaryHardId', 'ownerDictionarySoftId', 'ownerBlockRecordSoftId', 'ownerBlockRecordHardId', 'ownerSoftId', 'ownerHardId', 'isInPaperSpace', '_srcUid', 'imageDefReactorHandle'];
const ML_TYPES = new Set(['MULTILEADER', 'MLEADER']);

/** Nesnedeki blok başvurularını dolaşır; fn(ad) yeni ad döndürürse yerine yazılır */
function eachBlockRef(e, fn) {
  const visit = (o, k) => { const n = o[k]; if (typeof n !== 'string' || !n) return; const r = fn(n); if (typeof r === 'string' && r !== n) o[k] = r; };
  for (const k of ['name', 'blockName', 'block']) visit(e, k);
  if (ML_TYPES.has(e.type)) { // blok içerikli çoklu kılavuz: ad iç içe nesnededir
    const walk = (o, d) => { if (d > 6 || !isObj(o)) return; for (const [k, v] of Object.entries(o)) { if ((k === 'name' || k === 'blockName' || k === 'block') && typeof v === 'string') visit(o, k); else if (isObj(v)) walk(v, d + 1); } };
    for (const v of Object.values(e)) if (isObj(v)) walk(v, 0);
  }
}
/** Katman taşıyan nesneler: varlık ve öznitelikleri */
function eachLayered(e, fn) { fn(e); for (const a of Array.isArray(e.attribs) ? e.attribs : []) if (isObj(a)) fn(a); }
const cleanEnt = (e) => { const c = jsonSafe(e); if (!isObj(c)) return null; for (const k of OWNER_KEYS) delete c[k]; if (isObj(c._idef)) delete c._idef.h0; return c; }; // h0: resim tanımının kaynak dosyadaki tutamacı (Ü2.4)

/** Sonlu birleşik kutu [x0, y0, x1, y1] | null */
function boxOf(items) {
  let b = null;
  for (const it of items) {
    const q = it?.bbox;
    if (!q || !q.every(Number.isFinite)) continue;
    b = b ? [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] : [...q];
  }
  return b;
}

/**
 * Seçimden pano içeriği. base verilmezse seçim kutusunun sol alt köşesi (AutoCAD COPYCLIP).
 * @returns {object|null} nesne yoksa null
 */
export function buildClip(doc, ids, { base = null, name = doc.name } = {}) {
  const set = new Set(ids);
  const items = doc.order.filter((id) => set.has(id)).map((id) => doc.items.get(id)).filter(Boolean); // çizim sırası korunur
  const entities = [], at = new Map(); // kimlik → sıra (grup üyeliği için)
  for (const it of items) { const e = cleanEnt(it.e); if (e) { at.set(it.id, entities.length); entities.push(e); } }
  const groups = []; // bütün üyeleri kopyalanan gruplar (yapıştırınca adsız grup: replaced.js copyGroups)
  for (const g of doc.groups?.values?.() || []) { const m = g.ids.filter((id) => doc.items.has(id)); if (m.length > 1 && m.every((id) => at.has(id))) groups.push({ desc: g.desc || '', selectable: g.selectable !== false, i: m.map((id) => at.get(id)) }); }
  // r6-pafta: pafta pencereleri çizim sırasında değildir; ayrı listede taşınır ve yalnız paftaya yapıştırılır
  const vpItems = doc._vps ? (() => { const by = new Map([...set].map((id) => doc.items.get(id)).filter((it) => it?.e.type === 'VIEWPORT').map((it) => [it.e, it])); return doc._vps.L.viewports.map((v) => by.get(v)).filter(Boolean); })() : [];
  const viewports = vpItems.map((it) => cleanEnt(it.e)).filter(Boolean);
  if (!entities.length && !viewports.length) return null;
  const blocks = new Map(), layers = new Map(), ltypes = new Map(), styles = new Map();
  const addLtype = (n) => { const k = String(n || '').toUpperCase(); const d = k && doc.ltypes?.get(k); if (d) ltypes.set(k, d); };
  const addStyle = (n) => { const k = String(n || '').toUpperCase(); const d = k && doc.textStyles?.get(k); if (d) styles.set(k, d); };
  const need = (e) => {
    eachLayered(e, (o) => {
      const L = o.layer != null ? doc.layers.get(o.layer) : null;
      if (L && !layers.has(o.layer)) { layers.set(o.layer, L); addLtype(L.lt); }
      addLtype(o.lineType); addStyle(o.styleName); addStyle(o.textStyle); if (isObj(o.text)) addStyle(o.text.styleName);
    });
    eachBlockRef(e, addBlock);
  };
  const addBlock = (n) => {
    const b = blocks.has(n) ? null : doc.blocks.get(n);
    if (!b) return;
    const def = { ...jsonSafe({ ...b, entities: [] }), name: n, entities: (b.entities || []).map(cleanEnt).filter(Boolean) };
    delete def.handle; delete def.uid; delete def._pass;
    blocks.set(n, def); // önce kaydedilir: döngüsel başvuruda sonsuz yineleme olmaz
    def.entities.forEach(need);
  };
  entities.forEach(need);
  viewports.forEach(need);
  const every = [...entities, ...[...blocks.values()].flatMap((b) => b.entities)], named = namedStylesOf(doc, every), refs = styleRefs(named, every);
  refs.blocks.forEach(addBlock); refs.text.forEach(addStyle);
  const tableStyles = stylesOf(doc, [...entities, ...[...blocks.values()].flatMap((b) => b.entities)]);
  for (const s of Object.values(tableStyles)) for (const k of ['title', 'header', 'data']) addStyle(s[k].st);
  for (const v of viewports) for (const o of Object.values(v.layerOvr || {})) addLtype(o?.lt);
  const bbox = boxOf([...items, ...vpItems.map((it) => (it.bbox ? it : { bbox: vpBox(it.e) }))]);
  const b = base || (bbox ? [bbox[0], bbox[1]] : infAnchor(items) || [0, 0]);
  const annoN = customScales(doc, [...entities, ...[...blocks.values()].flatMap((x) => x.entities)]);
  return {
    format: 'voltcad-clip', version: 1, id: newUid(), from: drawingKey(doc), name: String(name || ''), units: Number.isInteger(doc.units) ? doc.units : 0,
    base: [b[0], b[1]], entities, ...(groups.length ? { groups } : {}), ...(viewports.length ? { viewports } : {}), ...(doc.isPaper ? { paper: true } : {}), blocks: [...blocks.values()],
    layers: [...layers.values()].map((L) => { const o = jsonSafe(L); delete o.uid; delete o.handle; delete o._pass; return o; }),
    ltypes: [...ltypes].map(([key, def]) => ({ key, def: jsonSafe(def) })), textStyles: [...styles.values()].map((s) => jsonSafe(s)), ...(Object.keys(tableStyles).length ? { tableStyles } : {}), ...(hasStyles(named) ? { named } : {}),
    ...(annoN.length ? { annoN } : {}),
  };
}

/** İçerikte ana çizimin klasörüne göre çözülen dosya başvuruları: doğrudan kullanılan dış referans blokları ve resim / PDF altlıkları (dış referansın içindekiler kendi dosyasına göredir) */
function relSources(clip) {
  const own = clip.blocks.filter((b) => !b._xref && !b._xdep), used = new Set(), imgs = [];
  for (const e of [...clip.entities, ...own.flatMap((b) => b.entities || [])]) {
    if (e?.type === 'INSERT') used.add(e.name);
    if (typeof e?._idef?.path === 'string' && e._idef.path && !/^([a-z][\w+.-]+:|[\\/])/i.test(e._idef.path) && !isAbsPath(e._idef.path)) imgs.push(e);
  }
  return { xrefs: clip.blocks.filter((b) => typeof b._xref?.path === 'string' && b._xref.path && used.has(b.name) && !isAbsPath(b._xref.path)), imgs };
}
/** Kopyalarken: göreli başvuruların asıl yeri. path: kopyalanan çizimin yolu; imageAt(yol): resmin bulunduğu yer (yoksa null) */
export function noteSources(clip, path, imageAt = () => null) {
  const { xrefs, imgs } = relSources(clip), at = (p) => (path && isAbsPath(path) ? joinPath(dirName(path), p) : null), files = {};
  for (const b of xrefs) if (!b._xref.found) b._xref = { ...b._xref, found: at(b._xref.path) };
  for (const e of imgs) { const f = imageAt(e._idef.path) || at(e._idef.path); if (f && isAbsPath(f)) files[e._idef.path] = f; }
  if (Object.keys(files).length) clip.files = files;
  return clip;
}
/** Yapıştırırken: göreli yollar hedef çizimin klasörüne göre yeniden kurulur (kaydedilmemiş hedefte tam yol); yoksa hedefin klasöründeki aynı adlı başka dosya yüklenirdi. Pano içeriği değişmez */
export function rebaseSources(clip, path) {
  const { xrefs, imgs } = relSources(clip), dir = path && isAbsPath(path) ? dirName(path) : null, xs = new Set(xrefs), is = new Set(imgs);
  const to = (p, at) => (!at || !isAbsPath(at) || (dir && samePath(joinPath(dir, p), at)) ? p : makeStoredPath(at, path, 'relative'));
  const ents = (l) => (l || []).map((e) => { const p = is.has(e) ? to(e._idef.path, clip.files?.[e._idef.path]) : null; return p && p !== e._idef.path ? { ...e, _idef: { ...e._idef, path: p } } : e; });
  return { ...clip, entities: ents(clip.entities), blocks: clip.blocks.map((b) => {
    if (!xs.has(b)) return { ...b, entities: ents(b.entities) };
    const p = to(b._xref.path, b._xref.found);
    return p === b._xref.path ? b : { ...b, _xref: { ...b._xref, path: p, pathType: pathTypeOf(p) === 'full' ? 'full' : 'relative' } };
  }) };
}

/** Pano metni. Çok büyükse yalnız başlık: {text, full} */
export function encodeClip(clip, max = MAX_TEXT) {
  const head = `${CLIP_PREFIX}${clip.id} ${clip.entities.length + (clip.viewports?.length || 0)}\n`;
  const json = JSON.stringify(clip);
  return json.length > max ? { text: head, full: false } : { text: head + json, full: true };
}
export const isClipText = (s) => typeof s === 'string' && HEAD_RE.test(s.slice(0, 80));

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const nameOk = (n) => typeof n === 'string' && n.length > 0 && n.length <= 255 && !BAD_KEYS.has(n);
const entOk = (e) => isObj(e) && !Array.isArray(e) && typeof e.type === 'string';
function trimSrc(e) { // gömülü resim yalnız data: adresi olabilir (dışarıdan gelen metin ağ isteği başlatamasın)
  if (e._src != null && !(typeof e._src === 'string' && /^data:image\//i.test(e._src))) delete e._src;
  return e;
}

/**
 * Pano metnini çözer ve denetler (metin başka bir programdan da gelebilir: güvenilmez girdi).
 * @param {string} text
 * @param {object|null} [mem] bu penceredeki son pano içeriği: kimlik tutarsa ayrıştırma atlanır
 * @returns {object|null} geçersizse null
 */
export function decodeClip(text, mem = null) {
  const m = typeof text === 'string' ? HEAD_RE.exec(text.slice(0, 80)) : null;
  if (!m) return null;
  if (mem && mem.id === m[1]) return mem;
  let o;
  try { o = JSON.parse(text.slice(m[0].length), (k, v) => (BAD_KEYS.has(k) ? undefined : v)); } catch { return null; }
  if (!isObj(o) || o.format !== 'voltcad-clip' || o.version !== 1 || !Array.isArray(o.entities)) return null;
  const arr = (v) => (Array.isArray(v) ? v : []);
  const entities = o.entities.filter(entOk).map(trimSrc), whole = entities.length === o.entities.length;
  const viewports = arr(o.viewports).filter((v) => entOk(v) && v.type === 'VIEWPORT' && vpValid(v) && Number.isFinite(v.viewportCenter.x) && Number.isFinite(v.viewportCenter.y));
  if (!entities.length && !viewports.length) return null;
  cleanTables(entities);
  const base = Array.isArray(o.base) && o.base.length === 2 && o.base.every(Number.isFinite) ? o.base : [0, 0];
  return {
    format: o.format, version: 1, id: m[1], from: String(o.from || '').slice(0, 40), name: String(o.name || '').slice(0, 260), units: Number.isInteger(o.units) ? o.units : 0, base, entities, ...(viewports.length ? { viewports } : {}), ...(o.paper === true ? { paper: true } : {}),
    blocks: arr(o.blocks).filter((b) => isObj(b) && nameOk(b.name)).map((b) => ({ ...b, entities: cleanTables(arr(b.entities).filter(entOk).map(trimSrc)) })),
    layers: arr(o.layers).filter((L) => isObj(L) && nameOk(L.name)).map((L) => ({ ...L, color: /^#[0-9a-f]{6}$/i.test(L.color) ? L.color : '#ffffff' })),
    ltypes: arr(o.ltypes).filter((x) => isObj(x) && nameOk(x.key) && isObj(x.def) && Array.isArray(x.def.pattern)),
    textStyles: arr(o.textStyles).filter((s) => isObj(s) && nameOk(s.name)), ...(isObj(o.tableStyles) ? { tableStyles: cleanStyles(o.tableStyles) } : {}), ...(isObj(o.named) ? { named: cleanNamedStyles(o.named) } : {}),
    ...(arr(o.annoN).length ? { annoN: arr(o.annoN).slice(0, 1000) } : {}),
    ...(isObj(o.files) ? { files: Object.fromEntries(Object.entries(o.files).filter(([, v]) => typeof v === 'string')) } : {}),
    groups: whole ? arr(o.groups).filter((g) => isObj(g) && Array.isArray(g.i) && g.i.every((k) => Number.isInteger(k) && k >= 0 && k < entities.length)).map((g) => ({ desc: String(g.desc || ''), selectable: g.selectable !== false, i: [...new Set(g.i)] })) : [],
  };
}

// ------------------------------------------------------------------ yapıştırma
/** Büyük/küçük harf duyarsız ad arama (AutoCAD sembol tabloları) */
function ciFinder(map) {
  let idx = null;
  return (n) => { if (map.has(n)) return n; idx ||= new Map([...map.keys()].map((k) => [String(k).toUpperCase(), k])); return idx.get(String(n).toUpperCase()) ?? null; };
}
const upper = (s) => String(s ?? '').toUpperCase();
const basePt = (b) => ['x', 'y', 'z'].map((k) => Number(b?.basePoint?.[k]) || 0);
/**
 * Blok tanımı karşılaştırma anahtarı: baz noktası + nesneler (kimlikler hariç). Yapıştırırken adlar değişebildiği için
 * katman ve blok adları harf duyarsızdır, anonim blok başvurusu adıyla değil içeriğiyle karşılaştırılır.
 * @param {Map<string, object>} blocks  ad → tanım
 * @param {Map<string, number>} intern  karşılaştırılacak anahtar üreticileri arasında ortak
 * @returns {(name: string) => number}
 */
function defKeyer(blocks, intern) {
  const memo = new Map();
  const key = (name) => {
    if (memo.has(name)) return memo.get(name);
    memo.set(name, -1); // döngüsel başvuru
    const b = blocks.get(name);
    const ents = (b?.entities || []).map((e) => {
      const c = cleanEnt(e) || {};
      delete c._pass;
      for (const o of [c, ...(Array.isArray(c.attribs) ? c.attribs.filter(isObj) : [])]) { delete o.uid; delete o.handle; }
      eachLayered(c, (o) => { o.layer = typeof o.layer === 'string' && o.layer ? upper(o.layer) : '0'; });
      eachBlockRef(c, (n) => (isAnon(n) && blocks.has(n) ? `*#${key(n)}` : upper(n)));
      return c;
    });
    const s = JSON.stringify([basePt(b), ents]);
    if (!intern.has(s)) intern.set(s, intern.size);
    memo.set(name, intern.get(s));
    return intern.get(s);
  };
  return key;
}

/** Nesneye yeni kimlik; eski → yeni UID eşlemesi map'e yazılır */
function reidentify(doc, e, map) {
  const list = [e, ...(Array.isArray(e.attribs) ? e.attribs.filter(isObj) : [])];
  const old = list.map((x) => x.uid);
  freshIdentity(doc, e, { uid: true });
  list.forEach((x, i) => { if (old[i]) map.set(old[i], x.uid); });
  return old[0];
}
/** Eklenti alanlarındaki (_dassoc, _hassoc…) UID başvurularını kopyalara çevirir */
export function remapUids(e, map) {
  const walk = (o, d) => {
    if (d > 12) return;
    for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'string') { const n = map.get(v); if (n) o[k] = n; } else if (isObj(v)) walk(v, d + 1); }
  };
  for (const k of Object.keys(e)) if (k[0] === '_' && k !== '_pass' && isObj(e[k])) walk(e[k], 0);
  if (map.has(e._wno)) e._wno = map.get(e._wno); // tel numarası etiketi (src/wirenum.js) kopyalanan teli izler
}
/** Panoya alınmamış nesneye bağlı ilişki kopar (AutoCAD: yalnız ölçü / tarama yapıştırılırsa ilişkisiz olur) */
export function dropLooseAssoc(e, uids) {
  if (e._hsrc) { e = { ...e }; delete e._hsrc; } // dosyadaki sınır tutamaçları kopyada geçersizdir
  if (e.type === 'HATCH' && e._hassoc && !assocUids(e._hassoc).every((u) => uids.has(u))) return dropAssoc(e);
  if (e._dassoc) {
    let loose = false;
    const walk = (o) => { for (const [k, v] of Object.entries(o)) { if ((k === 'u' || k === 'u2') && typeof v === 'string' && !uids.has(v)) loose = true; else if (isObj(v)) walk(v); } };
    walk(e._dassoc);
    if (loose) delete e._dassoc;
  }
  return e;
}

/**
 * Yapıştırma planı — belgeyi DEĞİŞTİRMEZ (tutamaç tohumu dışında).
 * @returns {{ents: object[], base: [number, number], factor: number, unconverted: boolean, blocks: Map, layers: Map, ltypes: Map, textStyles: Map, kept: string[]}}
 */
export function planPaste(doc, clip) {
  const src = structuredClone({ entities: clip.entities, blocks: clip.blocks, layers: clip.layers, viewports: clip.viewports || [] });
  const paper = !!(clip.paper && doc.isPaper), modelF = unitFactor(clip.units, doc.units); // r6-pafta: kâğıt her çizimde mm'dir — paftadan paftaya boy değişmez
  const factor = paper ? 1 : modelF;
  const plan = { ents: [], base: [clip.base[0] * factor, clip.base[1] * factor], factor, unconverted: !paper && unitUnconverted(clip.units, doc.units), blocks: new Map(), layers: new Map(), ltypes: new Map(), textStyles: new Map(), kept: [], tableStyles: missingStyles(doc, clip.tableStyles, factor), named: missingNamed(doc, clip.named, factor) };
  const findLayer = ciFinder(doc.layers), findBlock = ciFinder(doc.blocks);
  const srcLayers = new Map(src.layers.map((L) => [L.name, L])), srcBlocks = new Map(src.blocks.map((b) => [b.name, b]));
  const layerMap = new Map(), blockMap = new Map();
  const mapLayer = (n) => {
    if (layerMap.has(n)) return layerMap.get(n);
    const hit = findLayer(n);
    if (hit == null && !plan.layers.has(n)) plan.layers.set(n, { color: '#ffffff', off: false, frozen: false, locked: false, ...srcLayers.get(n), name: n });
    layerMap.set(n, hit ?? n);
    return hit ?? n;
  };
  const anonKind = (n) => upper(/^\*([A-Za-z]+)/.exec(n)?.[1] || 'U');
  const intern = new Map();
  const srcKey = defKeyer(new Map(clip.blocks.map((b) => [b.name, b])), intern), dstKey = defKeyer(doc.blocks, intern); // clip: değişmemiş özgün
  /** Çizimde aynı içerikli anonim blok (ör. önceki yapıştırmanın eklediği) */
  const anonTwin = (n) => {
    const L = anonKind(n), def = srcBlocks.get(n), base = String(basePt(def));
    for (const [k, b] of doc.blocks) if (isAnon(k) && anonKind(k) === L && (b?.entities?.length || 0) === def.entities.length && String(basePt(b)) === base && dstKey(k) === srcKey(n)) return k;
    return null;
  };
  const freshAnon = (n) => {
    const L = anonKind(n);
    for (let i = 1; ; i++) { const x = `*${L}${i}`; if (findBlock(x) == null && !plan.blocks.has(x) && !srcBlocks.has(x)) return x; }
  };
  const mapBlock = (n) => {
    if (blockMap.has(n)) return blockMap.get(n);
    const def = srcBlocks.get(n), hit = findBlock(n);
    if (!def) { blockMap.set(n, n); return n; } // blok başvurusu değil ya da tanımı yok
    let target = n;
    if (hit != null) {
      const same = dstKey(hit) === srcKey(n);
      if (!isAnon(n) || same) { if (!same) plan.kept.push(hit); blockMap.set(n, hit); return hit; }
      const twin = anonTwin(n);
      if (twin != null) { blockMap.set(n, twin); return twin; }
      target = freshAnon(n);
    }
    blockMap.set(n, target); // önce kaydedilir (döngü)
    const nb = { ...def, name: target };
    plan.blocks.set(target, nb);
    for (const e of nb.entities) { freshIdentity(doc, e, { uid: true }); fix(e); }
    return target;
  };
  const fix = (e) => {
    eachLayered(e, (o) => { o.layer = typeof o.layer === 'string' && o.layer ? mapLayer(o.layer) : '0'; });
    eachBlockRef(e, mapBlock);
    adoptNames(doc, e, clip.annoN);
  };
  const uidMap = new Map(), olds = src.entities.map((e) => reidentify(doc, e, uidMap));
  const uids = new Set(uidMap.values());
  const m = factor !== 1 ? scaleM(factor, factor) : null;
  const redraw = [], foreign = clip.from !== drawingKey(doc);
  src.entities.forEach((e, i) => {
    if (foreign) adoptShownText(e);
    if (redrawOnPaste(doc, clip.tableStyles, e, factor)) { redraw.push(e); eachLayered(e, (o) => { o.layer = typeof o.layer === 'string' && o.layer ? mapLayer(o.layer) : '0'; }); for (const row of e._tbl.cells) for (const x of row || []) if (x?.blk) x.blk.name = mapBlock(x.blk.name); } else fix(e); // r5/tablo
    remapUids(e, uidMap);
    e = dropLooseAssoc(e, uids);
    if (m) { transformEntity(e, m); if (Math.abs(unitRatio(clip.units, doc.units) / factor - 1) < 1e-9) rescaleK(e, factor); bakeScale(e, factor); } // ölçek başına konum yeni birimde
    e._srcUid = olds[i] || e.uid; // "kopya" işareti (annoscale.js); commit sonunda silinir
    plan.ents.push(e);
  });
  for (const n of styleRefs(cleanNamedStyles(clip.named), plan.ents).blocks) if (srcBlocks.has(n)) mapBlock(n); // yalnız stilin kullandığı ok / içerik bloğu
  plan.groups = clip.groups || [];
  plan.vpSkipped = doc._vps ? 0 : src.viewports.length; // pencere yalnız paftada olur
  if (doc._vps) for (const v of src.viewports) {
    const was = v.clipUid;
    freshIdentity(doc, v, { uid: true });
    v.layer = typeof v.layer === 'string' && v.layer ? mapLayer(v.layer) : '0';
    v.clipUid = (was && uidMap.get(was)) || null; // sınırı panoda yoksa dikdörtgen olur
    if (v.frozenLayers) v.frozenLayers = v.frozenLayers.map(findLayer).filter(Boolean);
    if (v.layerOvr) v.layerOvr = mapOvr(v.layerOvr, findLayer);
    if (m) transformEntity(v, m);
    scaleVpModel(v, modelF); // 1:N ölçeği ve gösterilen yer korunur
    plan.ents.push(v);
  }
  for (const { key, def } of clip.ltypes) if (!doc.ltypes.has(key)) plan.ltypes.set(key, structuredClone(def));
  for (const s of clip.textStyles) { const k = String(s.name).toUpperCase(); if (!doc.textStyles.has(k)) plan.textStyles.set(k, structuredClone(s)); }
  redrawPasted(doc, plan, redraw);
  return plan;
}

const TABLES = ['ltypes', 'textStyles', 'layers', 'blocks'];
/** document.js _ensureLayer'ın yinelemede kendiliğinden açtığı katman mı */
const isBareLayer = (L) => JSON.stringify({ ...L, name: '' }) === '{"name":"","color":"#ffffff","off":false,"frozen":false,"locked":false}';

/** Belgelerde ve added dışındaki tanımlarda kullanılan adlar (büyük harf). Eklenen blok yalnız kendisi kullanılıyorsa sayılır */
function usedNames(doc, docs, added) {
  const used = { layers: new Set(['0']), ltypes: new Set(), textStyles: new Set(), blocks: new Set() };
  const cand = new Map([...added.blocks].map(([k, b]) => [upper(k), b]));
  const visit = (e) => {
    if (!isObj(e)) return;
    eachLayered(e, (o) => {
      used.layers.add(upper(o.layer)); used.ltypes.add(upper(o.lineType));
      for (const s of [o.styleName, o.textStyle, o.text?.styleName]) used.textStyles.add(upper(s));
    });
    eachBlockRef(e, (n) => { const k = upper(n); if (!used.blocks.has(k)) { used.blocks.add(k); cand.get(k)?.entities?.forEach(visit); } });
  };
  for (const [k, b] of doc.blocks) if (!cand.has(upper(k))) (b?.entities || []).forEach(visit);
  for (const d of new Set([doc, ...docs])) {
    if (!d) continue;
    if (d.items) for (const it of d.items.values()) visit(it.e); else (d.entities || []).forEach(visit);
  }
  for (const [k, L] of doc.layers) if (!added.layers.has(k) || used.layers.has(upper(k))) used.ltypes.add(upper(L.lt));
  return used;
}

/**
 * Plandaki tablo kayıtlarını (blok, katman, çizgi tipi, stil) çizime ekler; eklenenleri geri alan / yineleyen commit
 * kancalarını döndürür (hiçbir şey eklenmediyse null).
 * Geri alınca yalnız bu adımın eklediği ve başka yerde (ör. sonradan paftada) kullanılmayan kayıtlar silinir.
 * opts.docs(): tabloları paylaşan öteki belgeler / paftalar ({items} ya da {entities}); opts.onTables(): kancadan sonra.
 */
function installTables(doc, plan, ids, { docs = () => [], onTables = () => {} } = {}) {
  const added = {};
  let n = 0;
  for (const T of TABLES) { added[T] = new Map(); for (const [k, v] of plan[T]) if (!doc[T].has(k)) { doc[T].set(k, v); added[T].set(k, v); n++; } }
  const ts = plan.tableStyles?.size ? installStyles(doc, plan.tableStyles) : null; // r5/tablo
  const ns = installNamed(doc, plan.named);
  if (!n && !ts && !ns) return null;
  return {
    undo: () => {
      ts?.undo(); ns?.undo();
      const used = usedNames(doc, docs(), added);
      for (const T of TABLES) {
        for (const [k, v] of added[T]) {
          const cur = doc[T].get(k);
          // katman ayarları kopyalanarak değişebilir (ops.js): ad yeter. Ötekilerde yeniden tanımlanan kayıt kullanıcınındır
          if (!cur || used[T].has(upper(k)) || (T !== 'layers' && cur !== v)) continue;
          doc[T].delete(k); added[T].set(k, cur);
        }
      }
      onTables();
    },
    redo: () => { ts?.redo(); ns?.redo(); // nesneler bu noktada eklenmiştir, ama tanımlar yokken çizildi
      for (const T of TABLES) for (const [k, v] of added[T]) if (!doc[T].has(k) || (T === 'layers' && isBareLayer(doc.layers.get(k)))) doc[T].set(k, v);
      for (const id of ids) { const it = doc.items.get(id); if (it) doc._build(it); }
      onTables();
    },
    bytes: estimateBytes(TABLES.map((T) => added[T])), // geri alma bellek bütçesi (undomem.js)
  };
}
const add = (e) => ({ id: newItemId(), before: null, after: e, keepUid: true });

/** Planı (dx, dy) ötelemesiyle uygular; plan tek kullanımlıktır. opts: bkz. installTables. Dönen: yeni nesne kimlikleri */
export function commitPaste(doc, plan, [dx, dy], label, opts) {
  if (dx || dy) { const m = translate(dx, dy); for (const e of plan.ents) transformEntity(e, m); }
  const ch = plan.ents.map((e) => ({ ...add(e), grp: [] })), ids = ch.map((c) => c.id);
  for (const g of plan.groups || []) for (const i of g.i) ch[i]?.grp.push(g);
  doc.commit(label, ch, installTables(doc, plan, ids, opts));
  return ids;
}

/** AutoCAD PASTEBLOCK adı: A$C + 8 onaltılık hane */
export function pasteBlockName(doc, rnd = () => Math.floor(Math.random() * 0x100000000)) {
  const has = ciFinder(doc.blocks);
  for (;;) { const n = 'A$C' + (rnd() >>> 0).toString(16).toUpperCase().padStart(8, '0'); if (has(n) == null) return n; }
}
/** Planı rastgele adlı blok olarak p noktasına ekler (props: ed.newEntityProps()). opts: bkz. installTables. Dönen: {id, name} */
export function commitPasteBlock(doc, plan, p, props, label, opts) {
  plan.ents = plan.ents.filter((e) => e.type !== 'VIEWPORT'); // pencere blok içinde olamaz
  if (!plan.ents.length) return null;
  const name = pasteBlockName(doc);
  const m = translate(-plan.base[0], -plan.base[1]);
  for (const e of plan.ents) { transformEntity(e, m); delete e._srcUid; }
  plan.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: plan.ents });
  const c = add({ type: 'INSERT', ...props, name, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } });
  delete c.keepUid; // yeni nesne: UID'yi commit verir
  doc.commit(label, [c], installTables(doc, plan, [c.id], opts));
  return { id: c.id, name };
}

/** Düz metin → MTEXT içeriği (denetim karakterleri kaçışlı) */
export function plainToMText(s, max = 100000) {
  return String(s ?? '').slice(0, max).replace(/\r\n?/g, '\n').replace(/\n+$/, '').replace(/[\\{}]/g, '\\$&').replace(/\n/g, '\\P');
}
