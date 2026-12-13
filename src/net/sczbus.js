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

/**
 * Seyrek simetrik Y-bus (Y = Yᵀ; dal ve şönt admitanslarından kurulur). CMatrix ile aynı add / addBranch arayüzü.
 * Büyük ağlarda yoğun O(n³) ters yerine zSolve ile çarpanlarına ayrılır.
 */
export class SparseY {
  constructor(n) { this.n = n; this.dr = new Float64Array(n); this.di = new Float64Array(n); this.off = Array.from({ length: n }, () => new Map()); }
  add(i, j, z) {
    if (i === j) { this.dr[i] += z.R; this.di[i] += z.X; return; }
    const m = this.off[i], o = m.get(j);
    if (o) { o[0] += z.R; o[1] += z.X; } else m.set(j, [z.R, z.X]);
  }
  addBranch(i, j, z) {
    const y = cinv(z);
    if (!isFinite(y.R) || !isFinite(y.X)) return false;
    this.add(i, i, y);
    if (j >= 0 && j !== i) { this.add(j, j, y); this.add(i, j, { R: -y.R, X: -y.X }); this.add(j, i, { R: -y.R, X: -y.X }); }
    return true;
  }
}

/**
 * Seyrek simetrik Y-bus'ın Z-bus elemanları: karmaşık LDLᵀ (en küçük derece sıralaması, pivotsuz) — tam ters alınmaz.
 * Pivotsuz ayrıştırma güvenlidir: her dal / şönt empedansı z = R + jX (R, X ≥ 0) olduğundan admitansları dördüncü
 * çeyrektedir; e^(jπ/4)·Y'nin gerçel kısmı pozitif ağırlıklı Laplasyen + pozitif şönt, yani simetrik pozitif tanımlıdır
 * (her bağlı bileşende en az bir şönt varsa). Şöntsüz (yüzen) bileşende pivot sıfıra iner → null (cInvert ile aynı).
 * Radyal (ağaç) ağda dolgu oluşmaz: çarpanlama O(n), köşegen elemanı yok-ağacı yolu boyunca, sütun O(n).
 * @param {SparseY} Y @returns {{n, get(i, j): {R, X}, diag(i), col(j)}|null}
 *   get(i, j): Zij; Z simetrik olduğundan j sütunundan okunur (sık istenen kaynak / motor düğümü j'ye yazılmalı).
 */
export function zSolve(Y) {
  if (ZBUS_BACKEND) { const r = ZBUS_BACKEND(Y); if (r !== undefined) return r; }
  return zSolveLDL(Y);
}
// İsteğe bağlı Z-bus arka ucu (2e-3, src/net/sparse.js zSolveLU; docs/features/netsolver.md). fn(Y) → görünüm | null |
// undefined (undefined: yerleşik LDLᵀ kullanılır). Varsayılan yok: sonuçlar değişmez. Önceki arka ucu döndürür.
let ZBUS_BACKEND = null;
export function setZbusBackend(fn) { const prev = ZBUS_BACKEND; ZBUS_BACKEND = typeof fn === 'function' ? fn : null; return prev; }
/** Yerleşik pivotsuz LDLᵀ (arka uçtan bağımsız) */
export function zSolveLDL(Y) {
  const n = Y.n;
  const dr = Float64Array.from(Y.dr), di = Float64Array.from(Y.di);
  const off = Y.off.map((m) => { const c = new Map(); for (const [k, v] of m) c.set(k, [v[0], v[1]]); return c; });
  let scale = 0;
  for (let i = 0; i < n; i++) { scale = Math.max(scale, Math.hypot(dr[i], di[i])); for (const v of off[i].values()) scale = Math.max(scale, Math.hypot(v[0], v[1])); }
  const eps = (scale || 1) * 1e-13;
  const done = new Uint8Array(n);
  const order = new Int32Array(n), pos = new Int32Array(n);
  const Dr = new Float64Array(n), Di = new Float64Array(n);
  const Lj = new Array(n), Lr = new Array(n), Li = new Array(n);
  for (let step = 0; step < n; step++) {
    // en küçük derece (eşitlikte küçük numara) — kararlı, belirlenimci sıra
    let p = -1, best = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && off[i].size < best) { best = off[i].size; p = i; if (best === 0) break; }
    const pr = dr[p], pi = di[p], d = pr * pr + pi * pi;
    if (!(Math.sqrt(d) > eps)) return null;
    const ir = pr / d, ii = -pi / d; // 1/dp
    const nb = [...off[p].keys()];
    const m = nb.length;
    const ar = new Float64Array(m), ai = new Float64Array(m), lr = new Float64Array(m), li = new Float64Array(m);
    for (let a = 0; a < m; a++) {
      const v = off[p].get(nb[a]);
      ar[a] = v[0]; ai[a] = v[1];
      lr[a] = v[0] * ir - v[1] * ii; li[a] = v[0] * ii + v[1] * ir; // l = a/dp
    }
    // Schur tümleyeni: A[j][k] −= a_pj · l_k
    for (let a = 0; a < m; a++) {
      const j = nb[a], row = off[j];
      row.delete(p);
      dr[j] -= ar[a] * lr[a] - ai[a] * li[a]; di[j] -= ar[a] * li[a] + ai[a] * lr[a];
      for (let b = 0; b < m; b++) {
        if (b === a) continue;
        const k = nb[b];
        const xr = ar[a] * lr[b] - ai[a] * li[b], xi = ar[a] * li[b] + ai[a] * lr[b];
        const o = row.get(k);
        if (o) { o[0] -= xr; o[1] -= xi; } else row.set(k, [-xr, -xi]);
      }
    }
    off[p].clear();
    done[p] = 1; order[step] = p; pos[p] = step;
    Dr[p] = pr; Di[p] = pi; Lj[p] = Int32Array.from(nb); Lr[p] = lr; Li[p] = li;
  }
  // yok ağacı: ebeveyn = L sütunundaki en erken yok edilen düğüm
  const parent = new Int32Array(n).fill(-1);
  for (let p = 0; p < n; p++) { let b = Infinity; for (const j of Lj[p]) if (pos[j] < b) { b = pos[j]; parent[p] = j; } }
  const wr = new Float64Array(n), wi = new Float64Array(n);
  const dgr = new Float64Array(n), dgi = new Float64Array(n), dgok = new Uint8Array(n);
  /** Zii = Σk wk²/Dk, w = L⁻¹·ei (sıfırdan farklı elemanlar yalnız i'nin yok-ağacı yolunda) */
  const diag = (i) => {
    if (dgok[i]) return { R: dgr[i], X: dgi[i] };
    let sr = 0, si = 0;
    wr[i] = 1; wi[i] = 0;
    for (let k = i; k >= 0; k = parent[k]) {
      const xr = wr[k], xi = wi[k];
      wr[k] = 0; wi[k] = 0;
      if (xr === 0 && xi === 0) continue;
      const qr = xr * xr - xi * xi, qi = 2 * xr * xi, d = Dr[k] * Dr[k] + Di[k] * Di[k];
      sr += (qr * Dr[k] + qi * Di[k]) / d; si += (qi * Dr[k] - qr * Di[k]) / d;
      const J = Lj[k], R = Lr[k], I = Li[k];
      for (let a = 0; a < J.length; a++) { const j = J[a]; wr[j] -= R[a] * xr - I[a] * xi; wi[j] -= R[a] * xi + I[a] * xr; }
    }
    dgr[i] = sr; dgi[i] = si; dgok[i] = 1;
    return { R: sr, X: si };
  };
  const cols = new Map();
  /** j sütunu: Y·x = ej (ileri, köşegen, geri yerine koyma) */
  const col = (j) => {
    let c = cols.get(j);
    if (c) return c;
    const xr = new Float64Array(n), xi = new Float64Array(n);
    xr[j] = 1;
    for (let s = 0; s < n; s++) {
      const k = order[s], br = xr[k], bi = xi[k];
      if (br === 0 && bi === 0) continue;
      const J = Lj[k], R = Lr[k], I = Li[k];
      for (let a = 0; a < J.length; a++) { const t = J[a]; xr[t] -= R[a] * br - I[a] * bi; xi[t] -= R[a] * bi + I[a] * br; }
    }
    for (let k = 0; k < n; k++) { const d = Dr[k] * Dr[k] + Di[k] * Di[k], r = xr[k], i = xi[k]; xr[k] = (r * Dr[k] + i * Di[k]) / d; xi[k] = (i * Dr[k] - r * Di[k]) / d; }
    for (let s = n - 1; s >= 0; s--) {
      const k = order[s], J = Lj[k], R = Lr[k], I = Li[k];
      let r = xr[k], i = xi[k];
      for (let a = 0; a < J.length; a++) { const t = J[a]; r -= R[a] * xr[t] - I[a] * xi[t]; i -= R[a] * xi[t] + I[a] * xr[t]; }
      xr[k] = r; xi[k] = i;
    }
    c = { re: xr, im: xi };
    cols.set(j, c);
    return c;
  };
  const get = (i, j) => {
    if (i === j) return diag(i);
    let c = cols.get(j);
    if (!c) { const ci = cols.get(i); if (ci) return { R: ci.re[j], X: ci.im[j] }; c = col(j); }
    return { R: c.re[i], X: c.im[i] };
  };
  return { n, get, diag, col };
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
