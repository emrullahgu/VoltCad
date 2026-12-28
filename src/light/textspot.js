// Hesap yazısının oda içindeki yeri (saf). L biçimli odada köşelerin ortalaması ya da ağırlık merkezi odanın dışına düşebilir.
import { pointInRing } from './glare.js';

/** Doğru parçası dikdörtgene değiyor mu (Liang–Barsky) */
function segInBox(ax, ay, bx, by, x0, y0, x1, y1) {
  let a = 0, b = 1; const dx = bx - ax, dy = by - ay;
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
    if (p === 0) { if (q <= 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > a) a = r; } else if (r < b) b = r;
    if (a >= b) return false;
  }
  return true;
}
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
};

/**
 * w × h boyundaki ortalı yazının yeri: ağırlık merkezi, yazı oraya sığmıyorsa sığdığı en yakın yer; hiçbir yere sığmıyorsa duvarlardan
 * en uzak iç nokta.
 * @param {number[]} ring düz halka [x0,y0,x1,y1,…] @returns {[number, number]}
 */
export function textSpot(ring, w, h) {
  const n = ring.length / 2;
  let A = 0, cx = 0, cy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ox = ring[0], oy = ring[1]; // büyük koordinatta (harita) yuvarlama hatası olmasın
  const E = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ax = ring[2 * i] - ox, ay = ring[2 * i + 1] - oy, bx = ring[2 * j] - ox, by = ring[2 * j + 1] - oy, c = ax * by - bx * ay;
    E.push([ax, ay, bx, by]); A += c; cx += (ax + bx) * c; cy += (ay + by) * c;
    x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); y0 = Math.min(y0, ay); y1 = Math.max(y1, ay);
  }
  if (Math.abs(A) > 1e-12) { cx /= 3 * A; cy /= 3 * A; } else { cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; }
  const loc = E.flatMap((e) => [e[0], e[1]]), hw = w / 2, hh = h / 2;
  const fits = (x, y) => pointInRing(loc, x, y) && !E.some((e) => segInBox(...e, x - hw, y - hh, x + hw, y + hh));
  if (fits(cx, cy)) return [cx + ox, cy + oy];
  const G = 48; let near = null, dn = Infinity, deep = null, best = -Infinity;
  for (let i = 0; i <= G; i++) for (let k = 0; k <= G; k++) {
    const x = x0 + ((x1 - x0) * (i + 0.5)) / (G + 1), y = y0 + ((y1 - y0) * (k + 0.5)) / (G + 1);
    if (!pointInRing(loc, x, y)) continue;
    const d = Math.hypot(x - cx, y - cy), c = Math.min(...E.map((e) => segDist(x, y, ...e))) - d * 1e-6;
    if (d < dn && fits(x, y)) { dn = d; near = [x, y]; }
    if (c > best) { best = c; deep = [x, y]; }
  }
  const r = near || deep || [cx, cy];
  return [r[0] + ox, r[1] + oy];
}
/** Üst kenarın sol köşesi [x, y] (düz dizi: x0, y0, x1, y1 …). Sınır kutusunun köşesi L biçimli alanda alanın dışına, komşu odaya düşer */
export function topLeft(pts) {
  let y1 = -Infinity, y0 = Infinity, x0 = Infinity;
  for (let i = 1; i < pts.length; i += 2) { y1 = Math.max(y1, pts[i]); y0 = Math.min(y0, pts[i]); }
  for (let i = 0; i < pts.length; i += 2) if (pts[i + 1] >= y1 - (y1 - y0) * 1e-3) x0 = Math.min(x0, pts[i]);
  return [x0, y1];
}
/** MTEXT içeriğinin (\P ayraçlı) yaklaşık boyu [genişlik, yükseklik] */
export const textBox = (text, th) => { const L = String(text).split('\\P'); return [Math.max(...L.map((s) => s.length)) * th * 0.75, L.length * th * 1.67]; };
