// Karmaşık sayı ve düğüm admitans (Y-bus) → empedans (Z-bus) matrisi yardımcıları — saf mantık, DOM yok.
// Kısa devre ağ çözümü (src/net/shortcircuit.js) için. Karmaşık sayı {R, X} (R gerçel, X sanal kısım; sc60909.js ile aynı).
// Yöntem: Y-bus kurulur (dal admitansları + kaynak/motor şönt admitansları), kısmi pivotlu Gauss-Jordan ile tersi alınır;
// Z-bus'ın köşegeni Zii arıza yerindeki Thevenin empedansı, köşegen dışı Zij transfer empedansıdır (pandapower sc
// modülündeki Ybus/Zbus yaklaşımıyla aynı fikir — kod kopyalanmadı).

export const cx = (R = 0, X = 0) => ({ R, X });
export const cadd = (a, b) => ({ R: a.R + b.R, X: a.X + b.X });
export const csub = (a, b) => ({ R: a.R - b.R, X: a.X - b.X });
export const cmul = (a, b) => ({ R: a.R * b.R - a.X * b.X, X: a.R * b.X + a.X * b.R });
export const cscale = (a, k) => ({ R: a.R * k, X: a.X * k });
export const cabs = (a) => Math.hypot(a.R, a.X);
export function cdiv(a, b) {
  const d = b.R * b.R + b.X * b.X;
  if (!(d > 0)) return { R: Infinity, X: 0 };
  return { R: (a.R * b.R + a.X * b.X) / d, X: (a.X * b.R - a.R * b.X) / d };
}
export const cinv = (a) => cdiv({ R: 1, X: 0 }, a);
/** Paralel bağlantı a ∥ b */
export function cpar(a, b) {
  if (!a) return b;
  if (!b) return a;
  const s = cadd(a, b);
  if (!(cabs(s) > 0)) return { R: 0, X: 0 };
  return cdiv(cmul(a, b), s);
}

/** n×n karmaşık matris (satır öncelikli Float64Array çifti) */
export class CMatrix {
  constructor(n) { this.n = n; this.re = new Float64Array(n * n); this.im = new Float64Array(n * n); }
  get(i, j) { const k = i * this.n + j; return { R: this.re[k], X: this.im[k] }; }
  add(i, j, z) { const k = i * this.n + j; this.re[k] += z.R; this.im[k] += z.X; }
  /** Y-bus'a i-j arasına seri empedans z ekler (j < 0: i düğümünden toprağa şönt) */
  addBranch(i, j, z) {
    const y = cinv(z);
    if (!isFinite(y.R) || !isFinite(y.X)) return false;
    this.add(i, i, y);
    if (j >= 0) { this.add(j, j, y); this.add(i, j, { R: -y.R, X: -y.X }); this.add(j, i, { R: -y.R, X: -y.X }); }
    return true;
  }
}

/**
 * Karmaşık matris tersi (kısmi pivotlu Gauss-Jordan). Tekil ise null.
 * @param {CMatrix} A @returns {CMatrix|null}
 */
export function cInvert(A) {
  const n = A.n;
  const ar = Float64Array.from(A.re), ai = Float64Array.from(A.im);
  const B = new CMatrix(n), br = B.re, bi = B.im;
  for (let i = 0; i < n; i++) br[i * n + i] = 1;
  let scale = 0;
  for (let k = 0; k < n * n; k++) scale = Math.max(scale, Math.hypot(ar[k], ai[k]));
  const eps = (scale || 1) * 1e-13;
  for (let k = 0; k < n; k++) {
    let p = k, best = -1;
    for (let r = k; r < n; r++) { const m = Math.hypot(ar[r * n + k], ai[r * n + k]); if (m > best) { best = m; p = r; } }
    if (!(best > eps)) return null;
    if (p !== k) for (let c = 0; c < n; c++) {
      const a = k * n + c, b = p * n + c;
      let t = ar[a]; ar[a] = ar[b]; ar[b] = t; t = ai[a]; ai[a] = ai[b]; ai[b] = t;
      t = br[a]; br[a] = br[b]; br[b] = t; t = bi[a]; bi[a] = bi[b]; bi[b] = t;
    }
    const pr = ar[k * n + k], pi = ai[k * n + k], d = pr * pr + pi * pi;
    const ir = pr / d, ii = -pi / d;
    for (let c = 0; c < n; c++) {
      const a = k * n + c;
      let xr = ar[a], xi = ai[a];
      ar[a] = xr * ir - xi * ii; ai[a] = xr * ii + xi * ir;
      xr = br[a]; xi = bi[a];
      br[a] = xr * ir - xi * ii; bi[a] = xr * ii + xi * ir;
    }
    for (let r = 0; r < n; r++) {
      if (r === k) continue;
      const fr = ar[r * n + k], fi = ai[r * n + k];
      if (fr === 0 && fi === 0) continue;
      for (let c = 0; c < n; c++) {
        const a = r * n + c, b = k * n + c;
        ar[a] -= fr * ar[b] - fi * ai[b]; ai[a] -= fr * ai[b] + fi * ar[b];
        br[a] -= fr * br[b] - fi * bi[b]; bi[a] -= fr * bi[b] + fi * br[b];
      }
    }
  }
  return B;
}

/** Birleşim-bul (sıfır empedanslı kuplaj / bağlantılarla birleşen baralar) */
export class UnionFind {
  constructor() { this.p = new Map(); }
  find(a) {
    if (!this.p.has(a)) { this.p.set(a, a); return a; }
    let r = a;
    while (this.p.get(r) !== r) r = this.p.get(r);
    let x = a;
    while (this.p.get(x) !== r) { const nx = this.p.get(x); this.p.set(x, r); x = nx; }
    return r;
  }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(rb, ra); return ra; }
}
