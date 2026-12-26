// Çizdirmede eğri inceltme — saf mantık, DOM yok. Ayrıntı: docs/features/plot.md "Yazılar, çizgiler, noktalar"
// Çember, yay, elips ve bulge'lar geometry.js'te en çok 3,75°'lik kirişlerle gelir; kâğıtta büyük yarıçapta (ör. 1:500 yol yayı) kirişler
// görünür. Eşit açılı noktalar çemberin (blok ölçeğiyle: elipsin) üstündedir: C merkez, d adım ise P[i-1] + P[i+1] − 2C = 2cos d (P[i] − C).
// Bu bağıntıyı sağlayan ardışık dört nokta gerçek yaydır; araya aynı yayın noktaları konur. Kullanıcının çokgeni (adımı > 3,75°) değişmez.
const COS_MAX = Math.cos((3.76 * Math.PI) / 180);
/** Kâğıtta kirişin yaydan izin verilen uzaklığı (mm) */
export const ARC_TOL = 0.02;

/** pts: [x, y, …] çizim birimi; k: kâğıt mm / birim. İncelik yeterliyse pts'nin kendisi döner */
export function smoothArcs(pts, k, tol = ARC_TOL) {
  const N = pts.length >> 1;
  let seg = null; // parça → [cx, cy, d, alt parça sayısı]
  for (let i = 0; i + 3 < N; i++) {
    const j = 2 * i, x1 = pts[j + 2], y1 = pts[j + 3];
    const ax = x1 - pts[j], ay = y1 - pts[j + 1], bx = pts[j + 4] - x1, by = pts[j + 5] - y1;
    const sx = bx - ax, sy = by - ay, mag = Math.hypot(sx, sy); // ≈ r·d² = 8 × kiriş yüksekliği
    if (!((mag * k) / 8 > tol)) continue;
    const ex = pts[j + 6] - pts[j + 4], ey = pts[j + 7] - pts[j + 5], L = bx * bx + by * by, c = ((ax + ex) * bx + (ay + ey) * by) / (2 * L);
    if (!(c > COS_MAX && c < 1 - 1e-12)) continue;
    if (!(Math.hypot(ax + ex - 2 * c * bx, ay + ey - 2 * c * by) <= 1e-6 * Math.sqrt(L) + 1e-14 * (Math.abs(x1) + Math.abs(y1)))) continue;
    const q = 2 * (1 - c), rec = [x1 + sx / q, y1 + sy / q, Math.acos(c), Math.min(64, Math.ceil(Math.sqrt((mag * k) / 8 / tol)))];
    seg ||= new Map();
    for (let s = i; s < i + 3; s++) if (!seg.has(s)) seg.set(s, rec);
  }
  if (!seg) return pts;
  const out = [pts[0], pts[1]];
  for (let i = 0; i + 1 < N; i++) {
    const r = seg.get(i), j = 2 * i;
    if (r) {
      const [cx, cy, d, n] = r, ux = pts[j] - cx, uy = pts[j + 1] - cy, vx = pts[j + 2] - cx, vy = pts[j + 3] - cy, S = Math.sin(d);
      for (let m = 1; m < n; m++) { const a = Math.sin(((n - m) / n) * d) / S, b = Math.sin((m / n) * d) / S; out.push(cx + a * ux + b * vx, cy + a * uy + b * vy); }
    }
    out.push(pts[j + 2], pts[j + 3]);
  }
  return out;
}
