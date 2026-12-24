// ACIS intcurve kaydındaki yaklaşık B-spline eğrisi (bs3: "nubs" / "nurbs") — saf mantık.
// İki eğri yüzün kesişim kenarı (ör. dik iki silindir) bu eğriyle örneklenir. Okuma kendini denetler: eğri, kenarın köşelerinden
// geçmiyorsa kullanılmaz (çağıran eski yaklaşıma, uçlar arası doğruya döner). Belge: docs/features/acis3d.md
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Kayıt verisi → {deg, knots, pts, w, closed, reversed} ya da null ("ref" ile başka alt türe başvuran kayıt okunmaz) */
export function readBs3(data) {
  let i = data.findIndex((x) => x === 'nubs' || x === 'nurbs');
  if (i < 0) return null;
  const rational = data[i] === 'nurbs', first = data.find((x) => x === 'forward' || x === 'reversed' || (x && typeof x === 'object' && 'b' in x));
  const reversed = first === 'reversed' || first?.b === true;
  const deg = data[++i];
  if (!Number.isInteger(deg) || deg < 1 || deg > 25) return null;
  const form = data[++i];
  let nk = data[++i];
  while (typeof nk !== 'number' && i < data.length && typeof nk === 'string' && nk !== '}') nk = data[++i]; // nurbs: ek anahtar sözcükler
  if (!Number.isInteger(nk) || nk < 2 || nk > 1e5) return null;
  const nums = [];
  for (let k = i + 1; k < data.length && nums.length < 2e6; k++) { const x = data[k]; if (typeof x === 'number') nums.push(x); else if (Array.isArray(x)) nums.push(...x); else break; }
  if (nums.length < nk * 2) return null;
  const knots = [];
  for (let k = 0; k < nk; k++) {
    const v = nums[k * 2], m = nums[k * 2 + 1];
    if (!Number.isInteger(m) || m < 1 || m > deg + 1 || (k && !(v > nums[k * 2 - 2]))) return null;
    for (let q = 0; q < m; q++) knots.push(v);
  }
  // uç düğümler ACIS'te derece kadar yinelenir; standart biçim için bir artırılır
  if (nums[1] === deg) knots.unshift(knots[0]);
  if (nums[nk * 2 - 1] === deg) knots.push(knots.at(-1));
  const n = knots.length - deg - 1, dim = rational ? 4 : 3;
  if (n < deg + 1 || nums.length < nk * 2 + n * dim) return null;
  const pts = [], w = rational ? [] : null;
  for (let k = 0; k < n; k++) { const o = nk * 2 + k * dim; pts.push([nums[o], nums[o + 1], nums[o + 2]]); if (w) { if (!(nums[o + 3] > 0)) return null; w.push(nums[o + 3]); } }
  if (pts.some((p) => !p.every(Number.isFinite))) return null;
  return { deg, knots, pts, w, closed: form === 'periodic' || form === 'closed' || form === 1 || form === 2, reversed };
}

/** De Boor */
export function evalBs3(c, u) {
  const { deg, knots: K, pts, w } = c, n = pts.length;
  let s = deg;
  while (s < n - 1 && u >= K[s + 1]) s++;
  const d = [];
  for (let j = 0; j <= deg; j++) { const i = s - deg + j, q = w ? w[i] : 1; d.push([pts[i][0] * q, pts[i][1] * q, pts[i][2] * q, q]); }
  for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
    const a = K[j + s - deg], b = K[j + 1 + s - r], t = b > a ? (u - a) / (b - a) : 0;
    for (let k = 0; k < 4; k++) d[j][k] = d[j - 1][k] * (1 - t) + d[j][k] * t;
  }
  const q = d[deg];
  return [q[0] / q[3], q[1] / q[3], q[2] / q[3]];
}

/**
 * Kenar boyunca örnekler (başlangıç köşesinden bitişe). step: komşu kirişler arasındaki en büyük dönme (radyan)
 * @returns {number[][] | null} eğri köşelerden geçmiyorsa null
 */
export function sampleBs3(c, ps, pe, { closed = false, reversed = false, step = 0.087 } = {}) {
  const br = [...new Set(c.knots.slice(c.deg, c.pts.length + 1))], U = [];
  const per = Math.max(8, Math.ceil(64 / (br.length - 1)));
  for (let i = 0; i + 1 < br.length; i++) for (let k = 0; k < per; k++) U.push(br[i] + ((br[i + 1] - br[i]) * k) / per);
  U.push(br.at(-1));
  if (U.length > 2e5) return null;
  let P = U.map((u) => evalBs3(c, u)), L = 0;
  for (let i = 1; i < P.length; i++) L += dist(P[i - 1], P[i]);
  if (!(L > 0)) return null;
  const tol = L * 2e-3, loop = dist(P[0], P.at(-1)) <= tol;
  const at = (p) => { // en yakın parametre (dilim numarası + oran)
    let b = Infinity, r = 0;
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i], e = P[i + 1], d = [e[0] - a[0], e[1] - a[1], e[2] - a[2]], q = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      const t = q > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / q)) : 0;
      const D = Math.hypot(a[0] + d[0] * t - p[0], a[1] + d[1] * t - p[1], a[2] + d[2] * t - p[2]);
      if (D < b - 1e-12 * L) { b = D; r = i + t; }
    }
    return b <= tol ? r : null;
  };
  const N = P.length - 1, back = reversed !== c.reversed; // kenar eğriye, eğri de bs3'e ters olabilir
  let s = ps ? at(ps) : 0, e = pe ? at(pe) : N;
  if (s === null || e === null) return null;
  if (closed) { if (!loop) return null; e = back ? s - N : s + N; } else if (loop) {
    if (back) { while (e >= s) e -= N; } else while (e <= s) e += N;
  }
  if (Math.abs(e - s) < 1e-9) return null;
  // aradaki yoğun noktalar (tur atlayan aralıkta modulo)
  const dir = Math.sign(e - s), Q = [ps || P[0]], lo = Math.min(s, e), hi = Math.max(s, e);
  const ids = [];
  for (let i = Math.floor(lo) + 1; i < hi; i++) if (i - lo > 1e-6 && hi - i > 1e-6) ids.push(i);
  if (dir < 0) ids.reverse();
  for (const i of ids) Q.push(P[((i % N) + N) % N]);
  Q.push(closed ? ps || P[0] : pe || P[N]);
  P = null;
  // eşit dönme payıyla seyrelt
  const turn = [0];
  for (let i = 1; i < Q.length; i++) {
    let a = 0;
    if (i + 1 < Q.length) {
      const u = [0, 1, 2].map((k) => Q[i][k] - Q[i - 1][k]), v = [0, 1, 2].map((k) => Q[i + 1][k] - Q[i][k]);
      const x = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
      a = Math.atan2(x, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]);
    }
    turn.push(turn[i - 1] + a);
  }
  const total = turn.at(-1), m = Math.max(closed ? 8 : 1, Math.ceil(total / step)), out = [Q[0]];
  for (let k = 1, i = 1; k < m; k++) {
    const g = total > 0 ? (total * k) / m : ((Q.length - 1) * k) / m;
    while (i < Q.length - 1 && (total > 0 ? turn[i] : i) < g) i++;
    if (i < Q.length - 1 && Q[i] !== out.at(-1)) out.push(Q[i]);
  }
  out.push(Q.at(-1));
  return out;
}
