// PDF altlığındaki çizgilere nesne yakalama (r6): sayfanın vektörleri ilk gerektiğinde bir kez okunur, sayfa puntosunda ızgaraya dizilir;
// imleç çevresindekiler altlığın yerine göre dünya koordinatına çevrilir. Çizime nesne eklenmez. Saf mantık; bağ: src/ext/pdfattach.js, src/editor.js
import { importPdfDoc, inspectPdf } from '../pdfimport2.js';
import { entityShapes, transformShape, shapeBox, closestOn, endpointsOf } from '../snaps.js';
import { imgOrigin, imgU, imgV, clipOn, clipInverted, clipPixels, worldToPixel } from './image.js';
import { layOf, pageOf } from './pdfunder.js';
import { env } from './pdfrender.js';

const N = 128, MAX_ENTS = 200000, MAX_NEAR = 200, MAX_SCAN = 2000;
/** Sayfa nesneleri → {near(x, y, r)}: r puntoluk karede kutusu değen şekiller */
export function snapIndex(ents, W, H) {
  const cell = Math.max(W, H) / N, map = new Map(), shapes = [], boxes = [], c = (v) => Math.max(0, Math.min(N, Math.floor(v / cell)));
  const put = (i, x, y) => { const k = x * (N + 1) + y, a = map.get(k); if (a) a.push(i); else map.set(k, [i]); };
  for (const e of ents) for (const sh of entityShapes(e) || []) {
    const b = shapeBox(sh), i = shapes.length;
    if (!b.every(Number.isFinite)) continue;
    shapes.push(sh); boxes.push(b);
    const y0 = c(b[1]), y1 = c(b[3]);
    for (let x = c(b[0]), x1 = c(b[2]); x <= x1; x++) {
      let p = y0, q = y1;
      if (sh.t === 'seg' && x1 > c(b[0]) && y1 > y0) { // eğik doğru: yalnız geçtiği hücreler
        const at = (v) => { const t = (v - sh.a[0]) / (sh.b[0] - sh.a[0]); return sh.a[1] + (sh.b[1] - sh.a[1]) * Math.max(0, Math.min(1, t)); }, l = at(x * cell), r = at((x + 1) * cell);
        p = c(Math.min(l, r) - 1e-6); q = c(Math.max(l, r) + 1e-6);
      }
      for (let y = p; y <= q; y++) put(i, x, y);
    }
  }
  return {
    size: shapes.length,
    near(x, y, r) {
      const out = new Set(), cx = c(x), cy = c(y), i0 = c(x - r), i1 = c(x + r), j0 = c(y - r), j1 = c(y + r), far = Math.max(cx - i0, i1 - cx, cy - j0, j1 - cy);
      const cell2 = (i, j) => { for (const k of map.get(i * (N + 1) + j) || []) { const b = boxes[k]; if (b[0] <= x + r && b[2] >= x - r && b[1] <= y + r && b[3] >= y - r) out.add(k); } };
      // imleçten dışa doğru halka halka; uzaktan bakarken (karede binlerce çizgi) yakındakiler yeter
      for (let q = 0; q <= far && out.size < MAX_SCAN; q++) for (let i = Math.max(i0, cx - q); i <= Math.min(i1, cx + q); i++) {
        if (Math.abs(i - cx) === q) { for (let j = Math.max(j0, cy - q); j <= Math.min(j1, cy + q); j++) cell2(i, j); continue; }
        if (cy - q >= j0) cell2(i, cy - q);
        if (cy + q <= j1) cell2(i, cy + q);
      }
      return [...out].map((i) => ({ i, sh: shapes[i] }));
    },
  };
}
/** PDF sayfası → ızgara; lay: kapatılan / açılan katmanlar */
export async function pageIndex(pdf, page, lay, W, H) {
  const want = new Map(lay.map((n) => [n.slice(1), n[0] === '+'])), ocgs = (await inspectPdf(pdf)).ocgs;
  const skip = ocgs.filter((g) => !(want.get(g.name) ?? g.visible)).map((g) => g.id);
  const r = await importPdfDoc(pdf, { pages: String(page), scale: 72 / 25.4, units: 4, text: false, fills: false, lineweights: false, linetypes: false, join: false, annotations: true, ocgSkip: skip, maxEntities: MAX_ENTS }, await env.lib());
  return snapIndex(r.entities, W, H);
}
/** Kaydın ızgarası; hazır değilse null (arka planda hazırlanır, bitince ready). rec: yükleyici kaydı (src/raster/store.js) */
export function recIndex(rec, e, ready) {
  if (rec?.st !== 'ok' || !rec.with) return null;
  if (rec.snap?.src !== rec.src) {
    const s = (rec.snap = { src: rec.src, idx: null });
    s.job = rec.with((pdf) => pageIndex(pdf, pageOf(e), layOf(e), rec.w, rec.h)).then((x) => { s.idx = x; ready?.(x); }).catch((err) => { console.warn('PDF altlığı yakalama', err?.message || err); });
  }
  return rec.snap.idx;
}
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
/** Dünya noktası altlığın görünen bölgesinde mi */
export function inView(e) {
  const r = clipOn(e) ? clipPixels(e) : null, inv = clipInverted(e);
  return r ? (x, y) => { const p = worldToPixel(e, x, y); return !!p && inRing(r, p[0], p[1]) !== inv; } : () => true;
}
/** İmleç çevresindeki şekiller, dünya koordinatında: [{sh, d, i}] yakından uzağa */
export function underShapes(idx, e, x, y, tol) {
  const o = imgOrigin(e), u = imgU(e), v = imgV(e), k = Math.min(Math.hypot(u.x, u.y), Math.hypot(v.x, v.y)), p = worldToPixel(e, x, y);
  if (!idx || !p || !(k > 0)) return [];
  const M = [u.x, u.y, v.x, v.y, o.x, o.y], see = inView(e), out = [];
  for (const { i, sh } of idx.near(p[0] + 0.5, e.imageSize.y - p[1] - 0.5, tol / k)) {
    const w = transformShape(sh, M), c = w && closestOn(w, [x, y]);
    if (c && c.d <= tol && (!c.p || see(c.p[0], c.p[1]))) out.push({ sh: w, d: c.d, i });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, MAX_NEAR);
}
/** Uç ve orta noktalar: [{x, y, k: 'end' | 'mid', d}] (yay ortası, merkez, çeyrek ve kesişim çekirdekte şekillerden bulunur) */
export function underPoints(near, e, x, y, tol, on = () => true) {
  const see = inView(e), out = [], add = (p, k) => { const d = Math.hypot(p[0] - x, p[1] - y) * (k === 'mid' ? 1.15 : 1); if (d < tol && see(p[0], p[1])) out.push({ x: p[0], y: p[1], k, d }); };
  for (const { sh } of near) {
    if (on('end')) for (const p of endpointsOf(sh)) add(p, 'end');
    if (on('mid') && sh.t === 'seg') add([(sh.a[0] + sh.b[0]) / 2, (sh.a[1] + sh.b[1]) / 2], 'mid');
  }
  return out;
}
