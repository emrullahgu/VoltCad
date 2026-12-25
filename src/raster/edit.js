// Resim tanımı düzenlemeleri (Ü2.4): yol değiştirme ve ayırma. Aynı tanımı kullanan bütün IMAGE'ler (model, paftalar, bloklar)
// TEK geri alma adımında değişir. DOM yok.
import { commitAcross } from '../multicommit.js';
import { isRaster, isSpaceBlock } from './image.js';
import { rebuildImages } from './store.js';
import { rasterState } from './state.js';
import { pathKind } from './paths.js';
import { makeStoredPath, samePath, joinPath, dirName, isAbsPath } from '../xref.js';

const up = (s) => String(s ?? '').toUpperCase();
const normH = (h) => up(h).trim().replace(/^0+/, '');
const clone = (e) => structuredClone(e);
export const sameDef = (e, d) => isRaster(e) && !!e._idef && (d.anyKey || up(e._idef.key) === up(d.key)) && e._idef.path === d.path;
/** Dış referans içeriği başka dosyaya aittir, burada değiştirilmez */
export const foreignBlock = (b) => !!(b?._xref || b?._xdep);

/** fn(e) → yeni varlık ya da null (sil). @returns {number} değişen varlık */
export function editDef(doc, cur, d, label, fn, { undo, redo } = {}) {
  const per = new Map(), blk = [], lay = [];
  let n = 0;
  const live = (D) => {
    const ch = [];
    for (const [id, it] of D.items) if (sameDef(it.e, d)) { ch.push({ id, before: clone(it.e), after: fn(clone(it.e)) }); n++; }
    if (ch.length) per.set(D, ch);
  };
  const list = (ents) => {
    let hit = false;
    const out = [];
    for (const e of ents) {
      if (!sameDef(e, d)) { out.push(e); continue; }
      hit = true; n++;
      const q = fn(clone(e));
      if (q) out.push(q);
    }
    return hit ? out : null;
  };
  live(doc);
  for (const L of doc.layouts || []) {
    if (L._doc) live(L._doc);
    else if (L.entities) { const a = list(L.entities); if (a) lay.push([L, L.entities, a]); }
  }
  for (const [name, b] of doc.blocks) {
    if (isSpaceBlock(name) || foreignBlock(b) || !b?.entities) continue;
    const a = list(b.entities);
    if (a) blk.push([name, b, { ...b, entities: a }]);
  }
  if (!n) return 0;
  const swap = (k) => {
    for (const [L, a, b] of lay) L.entities = k ? b : a;
    for (const [name, a, b] of blk) doc.blocks.set(name, k ? b : a);
    (k ? redo : undo)?.();
    if (blk.length || lay.length) rebuildImages(doc, blk.map((x) => x[0]));
  };
  const lead = cur && (cur === doc || (doc.layouts || []).some((L) => L._doc === cur)) ? cur : doc;
  commitAcross(lead, per, label, { undo: () => swap(0), redo: () => swap(1) });
  swap(1);
  return n;
}
/** PDF'te aynı dosyanın bütün sayfaları (ayrı tanımlar) birlikte değişir */
export const setDefPath = (doc, cur, d, path, label) => editDef(doc, cur, d.pdf ? { ...d, anyKey: true } : d, label, (e) => { e._idef = { ...e._idef, path }; return e; });

function* allEntities(doc) {
  for (const it of doc.items.values()) yield it.e;
  for (const L of doc.layouts || []) { if (L._doc) for (const it of L._doc.items.values()) yield it.e; else yield* L.entities || []; }
  for (const [name, b] of doc.blocks) if (!isSpaceBlock(name) && !foreignBlock(b)) yield* b?.entities || [];
}
/** Ayır: bütün örnekler silinir, tanım dosyadan da kaldırılır */
export function detachDef(doc, cur, d, label) {
  const h = new Set();
  for (const e of allEntities(doc)) if (sameDef(e, d) && e._idef.h0) h.add(e._idef.h0);
  // yorumlanamadan (ham) taşınan altlık hâlâ bu tanımı gösteriyorsa tanım dosyada kalır (r6)
  for (const e of allEntities(doc)) if (e?.type === 'PDFUNDERLAY' && e._pass?.raw) for (const [c, v] of e._pass.raw) if (c === 340) for (const x of h) if (normH(x) === normH(v)) h.delete(x);
  const before = doc._raster || null;
  const after = [...(before?.removed || []), ...h];
  // yalnız 'removed' geri alınır: arada değişen çerçeve ayarı (IMAGEFRAME) korunur
  const set = (removed) => { doc._raster = !removed && !before && !doc._raster?.vars ? null : { vars: null, unused: [], ...(doc._raster || {}), removed }; };
  return editDef(doc, cur, d, label, () => null, { undo: () => set(before?.removed), redo: () => set(after) });
}
function* historyEnts(doc) {
  const ops = function* (list) { for (const op of list || []) { if (op?.ops) yield* ops(op.ops); for (const c of Array.isArray(op?.changes) ? op.changes : []) for (const e of [c?.before, c?.after]) if (isRaster(e) && e._idef) yield e; } };
  for (const d of [doc, ...(doc.layouts || []).map((L) => L._doc)]) { yield* ops(d?.undoStack); yield* ops(d?.redoStack); }
}
/** Geri al / yinele adımlarındaki resim ve PDF yolları */
export const historyPaths = (doc) => new Set([...historyEnts(doc)].map((e) => e._idef.path));
/** Yolları yerinde değiştirir; geri al adımlarındaki kopyalar da (geri alma adımı yok; farklı kaydederken göreli yol tazeleme). map: eski yol → yeni yol */
export function rewritePaths(doc, map) {
  let n = 0;
  const own = new Set(allEntities(doc)), seen = new Set();
  for (const e of [...own, ...historyEnts(doc)]) {
    if (seen.has(e)) continue; // adımdaki nesne çizimdekinin kendisi olabilir: iki kez değişmesin
    seen.add(e);
    const p = isRaster(e) && e._idef && map.get(e._idef.path);
    if (p) { e._idef = { ...e._idef, path: p }; if (own.has(e)) n++; }
  }
  return n;
}
/** Kopyalanan göreli yolların bulunduğu dosyalar: {kayıtlı yol: tam yol} | null */
export function clipFiles(blocks, clip) {
  const recs = [...rasterState(blocks).files.values()], out = {};
  for (const e of [clip.entities, ...clip.blocks.map((b) => b.entities)].flat()) {
    const p = isRaster(e) && e._idef?.path;
    if (p && pathKind(p) === 'rel') { const f = recs.find((r) => r.path === p && r.found)?.found; if (f && pathKind(f) === 'abs') out[p] = f; }
  }
  return Object.keys(out).length ? out : null;
}
/** Başka klasördeki çizime yapıştırırken göreli yol yeni çizime göre kurulur; dosya aynı kalır. host: hedef çizimin yolu | null */
export function relinkClip(clip, blocks, host) {
  if (!clip?.files) return clip;
  const recs = [...rasterState(blocks).files.values()], map = new Map();
  for (const [p, abs] of Object.entries(clip.files)) {
    if (typeof abs !== 'string' || pathKind(p) !== 'rel' || pathKind(abs) !== 'abs') continue; // ağ yolu panodan alınmaz
    if (recs.some((r) => r.path === p && r.found && samePath(r.found, abs)) || (host && samePath(joinPath(dirName(host), p), abs))) continue;
    map.set(p, makeStoredPath(abs, host, 'relative'));
  }
  if (!map.size) return clip;
  const fix = (e) => { const p = isRaster(e) && map.get(e._idef?.path); return p ? { ...e, _idef: { ...e._idef, path: p } } : e; };
  return { ...clip, entities: clip.entities.map(fix), blocks: clip.blocks.map((b) => (foreignBlock(b) ? b : { ...b, entities: b.entities.map(fix) })) };
}
/** İçeriği başka çizime alınacak kaynak çizim (tasarım merkezi, blok kitaplığı, şablon): göreli resim yolları kaynağın klasörüne göre tam yola çevrilir */
export function anchorPaths(doc, file) {
  const map = new Map();
  if (isAbsPath(file)) for (const e of allEntities(doc)) { const p = isRaster(e) && e._idef?.path; if (p && pathKind(p) === 'rel') map.set(p, joinPath(dirName(file), p)); }
  return map.size ? rewritePaths(doc, map) : 0;
}
