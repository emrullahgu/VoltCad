// Model alanında döşeli görünüm bölmeleri (VPORTS). DOM yok. Belge: docs/features/pafta.md
//
//   doc.vtiles = {list: [{box: [x0, y0, x1, y1] (0–1, y yukarı), cx, cy, s}], act, W, H} | null (tek görünüm)
//   doc.vtilePrev: Geçiş (Toggle) için önceki düzen · doc.vtileSaved: adlı düzenler {ad: {list, act}}
//
// Etkin bölmenin görünümü r.view'dadır (tuval merkezine göre); listedeki {cx, cy, s} bölmenin KENDİ merkezine göredir ve etkin
// bölme değişirken yazılır. Böylece araçlar, yakalama ve seçim bölmeden habersiz çalışır. Bölmeler belgeyi değiştirmez:
// geri alma adımı oluşturmaz; .vcad dosyasına görünümle birlikte yazılır (packTiles).
import { tilesOf, tileRect, regionCenter, centerView, regionOf } from './region.js';
import { splitBox } from './vp.js';

const EPS = 1e-6, fin = Number.isFinite;
const clone = (T) => ({ list: T.list.map((q) => ({ ...q, box: [...q.box] })), act: T.act, W: T.W, H: T.H });

/** Etkin bölmenin görünümünü listeye yazar */
export function storeTile(r) {
  const T = tilesOf(r);
  if (!T) return null;
  const [cx, cy] = regionCenter(r);
  Object.assign(T.list[T.act], { cx, cy, s: r.view.s });
  T.W = r.W; T.H = r.H;
  return T;
}
/** DXF/DWG'den okunan düzen (vh, vw: görünen dünya boyu) → bu tuvaldeki ölçek */
function fitLoaded(T, r) {
  for (const q of T.list) if (q.vh > 0) { const [, , w, h] = tileRect(q.box, r.W, r.H); q.s = Math.min(h / q.vh, w / (q.vw || q.vh)); delete q.vh; delete q.vw; }
}
/** Etkin bölmenin listedeki görünümünü ekrana uygular (dosyadan yüklendikten sonra da) */
export function show(r) {
  const T = tilesOf(r);
  if (T) { fitLoaded(T, r); const q = T.list[T.act]; T.W = r.W; T.H = r.H; r.view = centerView(r, [q.cx, q.cy], q.s); }
  r.cacheView = null; r.hover = null;
  r.request?.();
}
/** Tuval boyutu değişti: etkin bölmenin ortası yerinde kalır */
export function syncTiles(r) {
  const T = tilesOf(r);
  if (!T || (T.W === r.W && T.H === r.H)) return;
  if (T.W > 0 && T.H > 0) { // eski boyuttaki merkez
    const [x, y, w, h] = tileRect(T.list[T.act].box, T.W, T.H), v = r.view;
    r.view = centerView(r, [v.cx + (x + w / 2 - T.W / 2) / v.s, v.cy + (T.H / 2 - y - h / 2) / v.s], v.s);
  }
  T.W = r.W; T.H = r.H;
}
/** Ekran noktasındaki bölmenin sırası (yoksa -1) */
export function tileAt(r, sx, sy) {
  const T = tilesOf(r);
  if (!T) return -1;
  const x = sx / r.W, y = 1 - sy / r.H;
  return T.list.findIndex(({ box: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
}
export function activateTile(r, i) {
  const T = tilesOf(r);
  if (!T || i === T.act || !T.list[i]) return false;
  storeTile(r);
  T.act = i;
  show(r);
  return true;
}

const keepPrev = (doc, T) => { doc.vtilePrev = clone(T); };
/** Etkin bölmeyi (ya da tek görünümü) n bölmeye ayırır; hepsi aynı yeri gösterir */
export function splitTiles(r, n, mode) {
  const doc = r.doc, T = storeTile(r), box = T ? T.list[T.act].box : [0, 0, 1, 1];
  if (!(n > 1) || box[2] - box[0] < 0.1 || box[3] - box[1] < 0.1) return false; // daha küçük bölme kullanılamaz
  const g = regionOf(r), [cx, cy] = regionCenter(r), parts = splitBox(box, n, mode).map((b) => {
    const q = tileRect(b, r.W, r.H);
    return { box: b, cx, cy, s: r.view.s * Math.min(q[2] / g[2], q[3] / g[3]) };
  });
  const at = T ? T.act : 0, list = T ? T.list : [{}];
  list.splice(at, 1, ...parts);
  let act = at; // 3'lü düzende büyük bölme etkin olur; ötekilerde ilk bölme
  parts.forEach((p, i) => { const a = (q) => (q.box[2] - q.box[0]) * (q.box[3] - q.box[1]); if (a(p) > a(list[act]) + EPS) act = at + i; });
  doc.vtiles = { list, act, W: r.W, H: r.H };
  show(r);
  return true;
}
/** Tek görünüm: etkin bölmenin gösterdiği yer ekrana yayılır */
export function singleTile(r) {
  const T = storeTile(r);
  if (!T) return false;
  const q = T.list[T.act], [, , w, h] = regionOf(r);
  keepPrev(r.doc, T);
  r.doc.vtiles = null;
  r.view = { cx: q.cx, cy: q.cy, s: q.s * Math.min(r.W / w, r.H / h) };
  show(r);
  return true;
}
/** Etkin bölmeyi i. bölmeyle birleştirir (ortak kenarları tam olmalı); görünüm etkin bölmenindir */
export function joinTile(r, i) {
  const T = storeTile(r), a = T?.list[T.act], b = T?.list[i];
  if (!a || !b || a === b) return false;
  const eq = (p, q) => Math.abs(p - q) < EPS, A = a.box, B = b.box;
  const side = eq(A[1], B[1]) && eq(A[3], B[3]) && (eq(A[2], B[0]) || eq(B[2], A[0])), stack = eq(A[0], B[0]) && eq(A[2], B[2]) && (eq(A[3], B[1]) || eq(B[3], A[1]));
  if (!side && !stack) return false;
  a.box = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])];
  T.list.splice(i, 1);
  T.act = T.list.indexOf(a);
  if (T.list.length < 2) { r.doc.vtiles = null; r.view = { cx: a.cx, cy: a.cy, s: a.s }; }
  show(r);
  return true;
}
/** Tek görünüm ↔ son düzen */
export function toggleTiles(r) {
  if (tilesOf(r)) return singleTile(r);
  const P = r.doc.vtilePrev;
  if (!P) return false;
  r.doc.vtiles = clone(P);
  show(r);
  return true;
}

// ---------------------------------------------------------------- adlı düzenler
const key = (doc, name) => Object.keys(doc.vtileSaved || {}).find((k) => k.toLocaleUpperCase('en-US') === String(name).trim().toLocaleUpperCase('en-US'));
export const savedNames = (doc) => Object.keys(doc.vtileSaved || {}).sort((a, b) => a.localeCompare(b));
export function saveTiles(r, name) {
  const T = storeTile(r) || { list: [{ box: [0, 0, 1, 1], cx: r.view.cx, cy: r.view.cy, s: r.view.s }], act: 0, W: r.W, H: r.H }, old = key(r.doc, name);
  if (old != null) delete r.doc.vtileSaved[old];
  (r.doc.vtileSaved ||= {})[String(name).trim()] = clone(T);
}
export function restoreTiles(r, name) {
  const k = key(r.doc, name), S = k != null ? r.doc.vtileSaved[k] : null;
  if (!S) return false;
  const cur = storeTile(r);
  if (cur) keepPrev(r.doc, cur);
  const T = clone(S);
  fitLoaded(T, r);
  if (T.list.length > 1) r.doc.vtiles = T; else { r.doc.vtiles = null; const q = T.list[0]; r.view = { cx: q.cx, cy: q.cy, s: q.s }; }
  show(r);
  return true;
}
export function deleteSaved(doc, name) { const k = key(doc, name); if (k == null) return false; delete doc.vtileSaved[k]; return true; }

// ---------------------------------------------------------------- dosya (.vcad)
const okTile = (q) => Array.isArray(q?.box) && q.box.length === 4 && q.box.every((v) => fin(v) && v >= -EPS && v <= 1 + EPS) && q.box[2] - q.box[0] > 0.01 && q.box[3] - q.box[1] > 0.01 && fin(q.cx) && fin(q.cy) && fin(q.s) && q.s > 0;
const okSet = (T) => Array.isArray(T?.list) && T.list.length > 0 && T.list.length <= 64 && T.list.every(okTile);
const slim = (T) => ({ list: T.list.map(({ box, cx, cy, s, vh, vw }) => ({ box: [...box], cx, cy, s, ...(vh > 0 ? { vh, vw } : {}) })), act: Math.max(0, Math.min(T.list.length - 1, T.act | 0)), W: +T.W || 0, H: +T.H || 0 });
/** Belgenin düzenleri (dosyaya); yoksa undefined. r verilirse (etkin belge) geçerli görünüm önce listeye yazılır */
export function packTiles(doc, r = null) {
  if (r?.doc === doc && !r.layout) storeTile(r);
  const o = {};
  if (doc?.vtiles?.list?.length > 1) o.cur = slim(doc.vtiles);
  if (Object.keys(doc?.vtileSaved || {}).length) o.saved = Object.fromEntries(Object.entries(doc.vtileSaved).map(([k, T]) => [k, slim(T)]));
  return o.cur || o.saved ? o : undefined;
}
/** Dosyadan: bozuk düzen atlanır */
export function unpackTiles(doc, o) {
  doc.vtiles = okSet(o?.cur) && o.cur.list.length > 1 ? slim(o.cur) : null;
  doc.vtilePrev = null;
  doc.vtileSaved = {};
  for (const [k, T] of Object.entries(o?.saved && typeof o.saved === 'object' ? o.saved : {})) if (okSet(T)) doc.vtileSaved[k] = slim(T);
}

// ---------------------------------------------------------------- çizim (src/renderer.js draw)
/** Bütün bölmeler ve aralarındaki çizgiler (önbellek tuvaline) */
export function drawTiles(r, ctx, W, H) {
  const T = storeTile(r);
  for (const q of T.list) {
    const [x, y, w, h] = tileRect(q.box, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.translate(x, y);
    r.drawTo(ctx, w, h, { cx: q.cx, cy: q.cy, s: q.s });
    ctx.restore();
  }
}
/** Çerçeveler: etkin bölme vurgulu */
export function drawTileFrames(r, ctx, W, H) {
  const T = tilesOf(r), sel = r.colors?.sel || '#4da3ff';
  ctx.save();
  ctx.lineWidth = 1; ctx.strokeStyle = r.darkBg ? '#5b6470' : '#9aa3ad';
  for (const q of T.list) ctx.strokeRect(...tileRect(q.box, W, H));
  const [x, y, w, h] = tileRect(T.list[T.act].box, W, H);
  ctx.lineWidth = 2; ctx.strokeStyle = sel; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  ctx.restore();
}
