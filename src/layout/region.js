// Etkin çizim bölgesi: tuvalin tamamı, MSPACE penceresi ya da model alanının etkin bölmesi. DOM yok. Belge: docs/features/pafta.md
//
// r.view bütün durumlarda TUVAL merkezine göredir ({cx, cy, s}); bölge yalnız "neye sığdırılacak, neresi merkez" sorusunu yanıtlar.
// Dönük pencerede (layout.active.rot) model ekranda döner: toWorld / toScreen (src/renderer.js) aynı dönüşü uygular.
import { vpLocked, vpTwist } from './vp.js';

/** Dönüş {c, n} ya da null (dönük değil) */
export function rotOf(vp) {
  const a = vpTwist(vp), c = Math.cos(a), n = Math.sin(a);
  return Math.abs(n) < 1e-12 && c > 0 ? null : { c, n };
}
/** model farkı → ekran yönlü fark (y yukarı) ve tersi */
export const rotFwd = (R, x, y) => (R ? [R.c * x - R.n * y, R.n * x + R.c * y] : [x, y]);
export const rotInv = (R, u, v) => (R ? [R.c * u + R.n * v, -R.n * u + R.c * v] : [u, v]);
export const activeRot = (r) => r?.layout?.active?.rot || r?.maxView?.rot || null;

/** Model alanı bölmeleri (doc.vtiles): yalnız model alanında ve birden çok bölme varken */
export const tilesOf = (r) => (!r.layout && !r.maxView && r.doc?.vtiles?.list?.length > 1 ? r.doc.vtiles : null);
/** Bölme kutusu (0–1, y yukarı) → piksel [x, y, g, y] */
export const tileRect = (b, W, H) => [b[0] * W, (1 - b[3]) * H, (b[2] - b[0]) * W, (b[3] - b[1]) * H];

/** Etkin bölge [x, y, genişlik, yükseklik] piksel. Kilitli pencerede kâğıt yakınlaşır: bölge tuvalin tamamıdır */
export function regionOf(r) {
  const vp = r.layout?.active?.vp, T = tilesOf(r);
  if (T) return tileRect(T.list[T.act].box, r.W, r.H);
  if (!vp || vpLocked(vp)) return [0, 0, r.W, r.H];
  const P = r.paperView(), c = vp.viewportCenter, w = vp.width * P.s, h = vp.height * P.s;
  return [(c.x - P.cx) * P.s + r.W / 2 - w / 2, r.H / 2 - (c.y - P.cy) * P.s - h / 2, w, h];
}
const full = (g, r) => g[0] === 0 && g[1] === 0 && g[2] === r.W && g[3] === r.H;
/** Bölgenin ortasındaki dünya noktası */
export function regionCenter(r) {
  const g = regionOf(r);
  return full(g, r) ? [r.view.cx, r.view.cy] : r.toWorld(g[0] + g[2] / 2, g[1] + g[3] / 2);
}
/** (x, y) noktasını bölgenin ortasına getiren görünüm */
export function centerView(r, [x, y], s, g = regionOf(r)) {
  if (full(g, r)) return { cx: x, cy: y, s };
  const [dx, dy] = rotInv(activeRot(r), (g[0] + g[2] / 2 - r.W / 2) / s, (r.H / 2 - g[1] - g[3] / 2) / s);
  return { cx: x - dx, cy: y - dy, s };
}
/** Bölgede görünen dünya kutusu [x0, y0, x1, y1] */
export function regionBox(r) {
  const [x, y, w, h] = tilesOf(r) ? regionOf(r) : [0, 0, r.W, r.H], P = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => r.toWorld(a, b));
  return [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
}
/** ZOOM Pencere: a–b ekran dikdörtgenini bölgeye sığdıran görünüm (dönük görünümde); dönük değilse null */
export function quadView(r, a, b) {
  const R = activeRot(r);
  if (!R) return null;
  const [w, h] = rotFwd(R, b[0] - a[0], b[1] - a[1]).map((v) => Math.max(Math.abs(v), 1e-6)), g = regionOf(r);
  return centerView(r, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], Math.min(g[2] / w, g[3] / h), g);
}
/** Ekran dikdörtgeninin model köşeleri (dönük görünümde seçim penceresi); dönük değilse null */
export function screenQuad(r, a, b) {
  const R = activeRot(r);
  if (!R) return null;
  const [w, h] = rotFwd(R, b[0] - a[0], b[1] - a[1]), at = (u, v) => { const [x, y] = rotInv(R, u, v); return [a[0] + x, a[1] + y]; };
  return { pts: [[a[0], a[1]], at(w, 0), [b[0], b[1]], at(0, h)], left: w < 0 };
}
