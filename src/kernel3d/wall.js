// POLYSOLID gövdesi: yatay bir yol boyunca sabit genişlik ve yükseklikte duvar (saf mantık, DOM yok).
// Köşeler gönyelidir (iki kenar çizgisi öteleme doğrularının kesişiminde buluşur). Belge: docs/features/kernel3d.md
import { extrudeRings, ringArea } from './mesh.js';
import { N_ } from '../i18n.js';

/** İki doğru parçası ortak nokta taşıyor mu (dokunma dahil) */
function hit(a, b, c, d, eps) {
  const o = (p, q, r) => { const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return Math.abs(v) <= eps * Math.hypot(q[0] - p[0], q[1] - p[1]) ? 0 : Math.sign(v); };
  const on = (p, q, r) => Math.min(p[0], q[0]) - eps <= r[0] && r[0] <= Math.max(p[0], q[0]) + eps && Math.min(p[1], q[1]) - eps <= r[1] && r[1] <= Math.max(p[1], q[1]) + eps;
  const p = o(a, b, c), q = o(a, b, d), r = o(c, d, a), s = o(c, d, b);
  if (p * q < 0 && r * s < 0) return true;
  return (p === 0 && on(a, b, c)) || (q === 0 && on(a, b, d)) || (r === 0 && on(c, d, a)) || (s === 0 && on(c, d, b));
}
/** Halkalar kendileriyle ya da birbirleriyle kesişiyor mu (komşu kenarların ortak köşesi sayılmaz) */
function crosses(rings, eps) {
  const E = [];
  rings.forEach((R, k) => R.forEach((p, i) => { const q = R[(i + 1) % R.length]; E.push({ k, i, n: R.length, p, q, x0: Math.min(p[0], q[0]) - eps, x1: Math.max(p[0], q[0]) + eps }); }));
  E.sort((a, b) => a.x0 - b.x0);
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length && E[j].x0 <= E[i].x1; j++) {
    const a = E[i], b = E[j];
    if (a.k === b.k && ((a.i + 1) % a.n === b.i || (b.i + 1) % b.n === a.i)) continue;
    if (hit(a.p, a.q, b.p, b.q, eps)) return true;
  }
  return false;
}

/**
 * @param {number[][]} path  [x, y] noktaları (kapalı yolda ilk nokta yinelenmez)
 * @param {{width, height, justify: 'left'|'center'|'right', closed, z}} o  justify: yolun duvardaki yeri (gidiş yönüne göre)
 * @returns {{mesh, area}}  yol bu genişlikte duvar olamıyorsa hata atar
 */
export function wallMesh(path, { width, height, justify = 'center', closed = false, z = 0 }) {
  if (!(width > 0) || !(Math.abs(height) > 0)) throw new Error(N_('Genişlik ve yükseklik sıfırdan büyük olmalı'));
  const O = path[0] || [0, 0], S = Math.max(width, ...path.map((p) => Math.hypot(p[0] - O[0], p[1] - O[1]))), eps = S * 1e-10;
  let P = path.map((p) => [p[0] - O[0], p[1] - O[1]]).filter((p, i, A) => !i || Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) > eps);
  if (closed && P.length > 1 && Math.hypot(P[0][0] - P.at(-1)[0], P[0][1] - P.at(-1)[1]) <= eps) P = P.slice(0, -1);
  if (P.length < (closed ? 3 : 2)) throw new Error(N_('Yolun en az iki farklı noktası olmalı'));
  const n = P.length, m = closed ? n : n - 1;
  const D = Array.from({ length: m }, (_, i) => { const a = P[i], b = P[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
  const side = (off) => P.map((p, i) => {
    const u = D[closed ? (i + m - 1) % m : Math.max(0, i - 1)], v = D[Math.min(i, m - 1)], k = 1 + u[0] * v[0] + u[1] * v[1];
    if (k < 1e-6) throw new Error(N_('Yol kendi üzerine geri dönüyor'));
    return [p[0] - (off * (u[1] + v[1])) / k, p[1] + (off * (u[0] + v[0])) / k]; // sol normal (−dy, dx), gönye
  });
  const [l, r] = justify === 'left' ? [0, -width] : justify === 'right' ? [width, 0] : [width / 2, -width / 2]; // sol / sağ kenarın ötelemesi
  const L = side(l), R = side(r);
  // öteleme bir kenarı ters çevirdiyse duvar kendi içine katlanır
  for (const Q of [L, R]) for (let i = 0; i < m; i++) { const a = Q[i], b = Q[(i + 1) % n]; if (!((b[0] - a[0]) * D[i][0] + (b[1] - a[1]) * D[i][1] > eps)) throw new Error(N_('Genişlik bu yol için fazla: duvar kendi içine katlanıyor')); }
  let rings = closed ? [L, R] : [[...R, ...L.slice().reverse()]];
  if (closed && Math.abs(ringArea(L)) < Math.abs(ringArea(R))) rings = [R, L];
  if (crosses(rings, eps)) throw new Error(N_('Duvar kendisiyle kesişiyor'));
  const area = Math.abs(ringArea(rings[0])) - (closed ? Math.abs(ringArea(rings[1])) : 0);
  const mesh = extrudeRings(rings, z, height);
  for (let i = 0; i < mesh.pos.length; i += 3) { mesh.pos[i] += O[0]; mesh.pos[i + 1] += O[1]; }
  return { mesh, area };
}
