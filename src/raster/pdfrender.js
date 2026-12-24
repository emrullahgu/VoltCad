// PDF altlığı sayfasını görüntüye çevirme (pdf.js) ve yakınlaşınca keskin parça (r6). Belge: docs/features/pdf-altlik.md
// Sayfa zemini SAYDAM çizilir: yalnız PDF'in çizdiği şeyler görünür (beyaz kutu yok). Sayfanın kendi dönüşü (/Rotate) uygulanır.
// Bellek: taban görüntü en çok BASE_MAX piksel; yakınlaşınca yalnız görünen bölge ayrıca, en çok TILE_MAX pikselle çizilir.
import { loadPdfjs } from '../pdfimport.js';
import { inspectPdf, closePdf } from '../pdfimport2.js';

export const BASE_MAX = 6e6, TILE_MAX = 6e6, PLOT_MAX = 32e6;
const BASE_K = 200 / 72, MAX_K = 4800 / 72, MAX_SIDE = 16000;
/** Ortam (testler değiştirir): pdf.js, tuval, tuval → PNG blob */
export const env = {
  lib: loadPdfjs,
  canvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
  blob: (c) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/png')),
  docOpts: {},
};
/** w × h puntoluk alan için punto başına piksel: istenen k, piksel ve kenar sınırıyla */
export const fitK = (w, h, k, max) => Math.min(k, Math.sqrt(max / (w * h)), MAX_SIDE / Math.max(w, h));

export async function openUnderlayPdf(bytes) {
  const lib = await env.lib();
  return lib.getDocument({ data: bytes.slice(), isEvalSupported: false, ...env.docOpts }).promise; // slice: pdf.js diziyi işçiye taşır
}
/** Sayfa bilgisi: {w, h (punto, dönüş uygulanmış), pages} */
export async function pageInfo(pdf, page) {
  if (!(page >= 1 && page <= pdf.numPages)) return null;
  const v = (await pdf.getPage(page)).getViewport({ scale: 1 });
  return { w: v.width, h: v.height, pages: pdf.numPages };
}
async function ocConfig(pdf, off) {
  if (!off?.length) return undefined;
  const cfg = await pdf.getOptionalContentConfig(), hide = new Set(off);
  for (const g of (await inspectPdf(pdf)).ocgs) if (hide.has(g.name)) cfg.setVisibility(g.id, false);
  return Promise.resolve(cfg);
}
/** Katman listesi [{name, visible}] (aynı adlar birleşir) */
export async function pdfLayers(pdf) {
  const m = new Map();
  for (const g of (await inspectPdf(pdf)).ocgs) m.set(g.name, { name: g.name, visible: !!(m.get(g.name)?.visible || g.visible) });
  return [...m.values()];
}
/** Sayfanın bir bölümünü çizer. box: [x0, y0, x1, y1] punto, sol alt köşeden; yoksa tüm sayfa → tuval */
export async function renderPart(pdf, { page = 1, off = [] }, k, box = null) {
  const pg = await pdf.getPage(page), v0 = pg.getViewport({ scale: 1 }), b = box || [0, 0, v0.width, v0.height];
  const c = env.canvas(Math.max(1, Math.round((b[2] - b[0]) * k)), Math.max(1, Math.round((b[3] - b[1]) * k)));
  const viewport = pg.getViewport({ scale: k, offsetX: -b[0] * k, offsetY: -(v0.height - b[3]) * k });
  const oc = ocConfig(pdf, off);
  await pg.render({ canvasContext: c.getContext('2d'), canvas: c, viewport, background: 'rgba(0,0,0,0)', ...(off?.length ? { optionalContentConfigPromise: oc } : {}) }).promise;
  return c;
}

// ---------------------------------------------------------------- açık PDF'ler

const MAX_OPEN = 3;
const open = new Map(); // anahtar → {pdf: Promise, users, dead}
const drop = (key) => { const o = open.get(key); if (!o) return; open.delete(key); o.dead = true; if (!o.users) o.pdf.then(closePdf, () => {}); };
/** PDF'i açık tutarak iş yapar; read: baytları getirir (yalnız açık değilse çağrılır) */
export async function withPdf(key, read, fn) {
  let o = open.get(key);
  if (o) { open.delete(key); open.set(key, o); }
  else {
    o = { users: 0, dead: false, pdf: Promise.resolve().then(read).then((b) => { if (!b) throw new Error('PDF okunamadı'); return openUnderlayPdf(b); }) };
    open.set(key, o);
    o.pdf.catch(() => { if (open.get(key) === o) open.delete(key); });
  }
  o.users++;
  for (const k of [...open.keys()].slice(0, Math.max(0, open.size - MAX_OPEN))) drop(k);
  try { return await fn(await o.pdf); } finally { o.users--; if (o.dead && !o.users) o.pdf.then(closePdf, () => {}); }
}
/** Dosya yeniden okunacak ya da çizim kapandı */
export function dropPdfs(test = () => true) { for (const k of [...open.keys()]) if (test(k)) drop(k); }

// ---------------------------------------------------------------- keskin parçalar

/** src → {rec, tiles: [{box, k, img}], busy} */
const tiles = new Map();
export function registerTiles(src, rec) { tiles.set(src, { rec, list: [], busy: false }); }
export function dropTiles(src) { tiles.delete(src); }
export const underRec = (src) => tiles.get(src)?.rec || null;

/** Görünen bölge için gereken parça: {box, k} ya da null (taban yeterli). p: ilkel, vis: görünen dünya kutusu, scr: ekran pikseli / birim */
export function tileNeed(p, baseK, vis, scr) {
  const ul = Math.hypot(...p.u), vl = Math.hypot(...p.v), det = p.u[0] * p.v[1] - p.u[1] * p.v[0], need = Math.min(MAX_K, Math.max(ul, vl) * scr);
  if (!(need > baseK * 1.15) || !(Math.abs(det) > 0)) return null;
  const xs = [], ys = [];
  for (const [x, y] of [[vis[0], vis[1]], [vis[2], vis[1]], [vis[2], vis[3]], [vis[0], vis[3]]]) { const dx = x - p.o[0], dy = y - p.o[1]; xs.push((dx * p.v[1] - dy * p.v[0]) / det); ys.push((p.u[0] * dy - p.u[1] * dx) / det); }
  const b = [Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)), Math.min(p.W, Math.max(...xs)), Math.min(p.H, Math.max(...ys))];
  return b[2] > b[0] && b[3] > b[1] ? { box: b, k: need } : null;
}
const holds = (a, b) => a[0] <= b[0] + 1e-6 && a[1] <= b[1] + 1e-6 && a[2] >= b[2] - 1e-6 && a[3] >= b[3] - 1e-6;
const meets = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
/** Çizici: eldeki en iyi parça; eksikse arka planda hazırlanır, bitince again() çağrılır */
export function tileFor(p, vis, scr, again) {
  const t = tiles.get(p.src);
  if (!t) return null;
  const n = tileNeed(p, t.rec.k, vis, scr);
  if (!n) return null;
  const best = t.list.filter((q) => meets(q.box, n.box)).sort((a, b) => holds(b.box, n.box) - holds(a.box, n.box) || b.k - a.k)[0] || null;
  const kMax = fitK(n.box[2] - n.box[0], n.box[3] - n.box[1], n.k, TILE_MAX);
  if (!(best && holds(best.box, n.box) && best.k >= kMax * 0.7)) { t.want = n; if (!t.busy) { t.busy = true; setTimeout(() => make(p.src, t, again), 120); } }
  return best;
}
async function make(src, t, again) {
  const n = t.want, { w, h } = { w: t.rec.w, h: t.rec.h };
  try {
    const mx = (n.box[2] - n.box[0]) * 0.2, my = (n.box[3] - n.box[1]) * 0.2;
    const box = [Math.max(0, n.box[0] - mx), Math.max(0, n.box[1] - my), Math.min(w, n.box[2] + mx), Math.min(h, n.box[3] + my)];
    const k = fitK(box[2] - box[0], box[3] - box[1], n.k, TILE_MAX);
    if (k > t.rec.k) { const img = await t.rec.with((pdf) => renderPart(pdf, t.rec.pdf, k, box)); t.list.unshift({ box, k, img }); t.list.length = Math.min(2, t.list.length); }
  } catch (err) { t.fail = (t.fail || 0) + 1; console.warn('PDF altlığı parçası', err?.message || err); }
  if ((t.fail || 0) < 3) t.busy = false; // üç hatadan sonra taban görüntüyle yetinilir
  if (tiles.get(src) === t) again?.();
}
