// Katı ağında yüz bulma ve yüzü çekme / itme (saf mantık). Yüz: eş düzlemli ve bitişik üçgenlerin tümü.
import { makeMesh, meshBBox } from './mesh.js';
import { toleranceOf } from './csg.js';
import { separateSheets } from './localcsg.js';

const V = (m, i) => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(...a);
const corners = (m, t) => [V(m, m.tri[t * 3]), V(m, m.tri[t * 3 + 1]), V(m, m.tri[t * 3 + 2])];
const normal = ([a, b, c]) => { const n = cross(sub(b, a), sub(c, a)), l = len(n); return l > 0 ? n.map((v) => v / l) : null; };

/** Noktanın üçgene uzaklığı (en yakın nokta: Ericson, bölge sınaması) */
function distTo([a, b, c], p) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap), at = (u, v) => len([0, 1, 2].map((i) => a[i] + ab[i] * u + ac[i] * v - p[i]));
  if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 >= d3 && d5 >= d6) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return at(1 - w, w); }
  const s = va + vb + vc;
  return at(vb / s, vc / s);
}

/** Noktaya değen yüz: {tri, n} | {edge: true} (nokta birden çok yüzün sınırında) | null */
export function faceAt(m, p, tol) {
  const b = meshBBox(m);
  if (!b || p.some((v, i) => v < b[i] - tol || v > b[i + 3] + tol)) return null;
  let r = null;
  for (let t = 0; t < m.tri.length / 3; t++) {
    const T = corners(m, t), n = normal(T);
    if (!n || distTo(T, p) > tol) continue;
    if (!r) r = { tri: t, n }; else if (dot(r.n, n) < 1 - 1e-6) return { edge: true };
  }
  return r;
}
/** Plan görünüşünde (x, y) noktasının gördüğü en üst yüz: {tri, n, z} ya da null */
export function topFaceAt(m, x, y) {
  let r = null;
  for (let t = 0; t < m.tri.length / 3; t++) {
    const [a, b, c] = corners(m, t), d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (!(d > 0)) continue; // yalnız yukarı bakan
    const u = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / d, v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    const z = a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v, n = normal([a, b, c]);
    if (n && (!r || z > r.z)) r = { tri: t, n, z };
  }
  return r;
}

/** Üçgenin yüzü: {tris, n, area}; bitişik üçgenler düzlemden sapma toleransı içindeyse aynı yüzdür */
export function faceRegion(m, t0) {
  const nV = m.pos.length / 3, E = new Map(), nT = m.tri.length / 3, tol = toleranceOf(meshBBox(m), 100);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) E.set(m.tri[t * 3 + k] * nV + m.tri[t * 3 + ((k + 1) % 3)], t);
  const n = normal(corners(m, t0)), o = V(m, m.tri[t0 * 3]), seen = new Set([t0]), st = [t0];
  while (st.length) {
    const t = st.pop();
    for (let k = 0; k < 3; k++) {
      const q = E.get(m.tri[t * 3 + ((k + 1) % 3)] * nV + m.tri[t * 3 + k]);
      if (q === undefined || seen.has(q)) continue;
      const T = corners(m, q), nq = normal(T);
      if (T.some((p) => Math.abs(dot(sub(p, o), n)) > tol) || (nq && dot(nq, n) < 0.999)) continue;
      seen.add(q); st.push(q);
    }
  }
  let area = 0;
  for (const t of seen) { const [a, b, c] = corners(m, t); area += len(cross(sub(b, a), sub(c, a))) / 2; }
  return { tris: [...seen], n, area };
}

/** Yüzün n·h kadar ötelenmesiyle süpürülen kapalı prizma (h < 0: katının içine) */
export function facePrism(m, F, h) {
  const nV = m.pos.length / 3, id = new Map(), pos = [], tri = [], E = new Map();
  const at = (v) => { let k = id.get(v); if (k === undefined) { k = pos.length / 3; id.set(v, k); const p = V(m, v); pos.push(...p, p[0] + F.n[0] * h, p[1] + F.n[1] * h, p[2] + F.n[2] * h); } return k; };
  for (const t of F.tris) {
    const [a, b, c] = [0, 1, 2].map((k) => m.tri[t * 3 + k]), [A, B, C] = [a, b, c].map(at);
    tri.push(A, C, B, A + 1, B + 1, C + 1);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) { const r = y * nV + x; if (E.has(r)) E.delete(r); else E.set(x * nV + y, [at(x), at(y)]); }
  }
  for (const [a, b] of E.values()) tri.push(a, b, b + 1, a, b + 1, a + 1);
  if (h < 0) for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
  return separateSheets(makeMesh(pos, tri)); // yüzün iki parçası bir köşede değiyorsa ortak düşey kenar ayrılır
}
