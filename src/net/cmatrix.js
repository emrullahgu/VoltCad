// Karmaşık sayı ve küçük karmaşık matris yardımcıları — saf mantık, DOM yok.
// Kullanan: src/net/loadflow.js (yük akışı: fazör, göz/kırılma noktası empedans matrisi), ileride kısa devre Z-bus (2c-6).
// Belge: docs/features/loadflow.md
//
// Gösterim: karmaşık sayı {re, im} düz nesnesidir (değişmez kabul edilir; işlevler yeni nesne döndürür).
// Matris: satır dizilerinden oluşan dizi (M[i][j] karmaşık). Boyutlar küçüktür (göz sayısı); yoğun Gauss eleme yeterlidir.
import { t } from '../i18n.js';

/** Karmaşık sayı */
export const C = (re = 0, im = 0) => ({ re: +re || 0, im: +im || 0 });
export const ZERO = Object.freeze(C(0, 0));
export const ONE = Object.freeze(C(1, 0));
/** Kutupsal → karmaşık (açı radyan) */
export const polar = (r, th) => C(r * Math.cos(th), r * Math.sin(th));
/** Kutupsal → karmaşık (açı derece) */
export const polarDeg = (r, deg) => polar(r, (deg * Math.PI) / 180);
export const add = (a, b) => C(a.re + b.re, a.im + b.im);
export const sub = (a, b) => C(a.re - b.re, a.im - b.im);
export const mul = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const scale = (a, k) => C(a.re * k, a.im * k);
export const conj = (a) => C(a.re, -a.im);
export const neg = (a) => C(-a.re, -a.im);
export const abs = (a) => Math.hypot(a.re, a.im);
export const abs2 = (a) => a.re * a.re + a.im * a.im;
/** Açı [rad] */
export const arg = (a) => Math.atan2(a.im, a.re);
/** Açı [°] */
export const argDeg = (a) => (Math.atan2(a.im, a.re) * 180) / Math.PI;
export function div(a, b) {
  const d = b.re * b.re + b.im * b.im;
  if (!(d > 0)) return C(NaN, NaN);
  return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
}
export const inv = (a) => div(ONE, a);
/** Toplam (dizi) */
export const sum = (arr) => arr.reduce((s, x) => add(s, x), C());
export const isFiniteC = (a) => Number.isFinite(a?.re) && Number.isFinite(a?.im);
/** Yaklaşık eşitlik (göreli + mutlak tolerans) */
export const near = (a, b, eps = 1e-9) => abs(sub(a, b)) <= eps * Math.max(1, abs(a), abs(b));

// ---------------------------------------------------------------- simetrili bileşenler (IEC 60909-0 / genel)
/** a = 1∠120° işleci */
export const A = Object.freeze(polarDeg(1, 120));
export const A2 = Object.freeze(polarDeg(1, 240));
/**
 * Faz büyüklüklerinden simetrili bileşenler: [V0, V1, V2]
 *   V0 = (Va + Vb + Vc)/3, V1 = (Va + a·Vb + a²·Vc)/3, V2 = (Va + a²·Vb + a·Vc)/3
 */
export function sequence([a, b, c]) {
  return [
    scale(add(add(a, b), c), 1 / 3),
    scale(add(add(a, mul(A, b)), mul(A2, c)), 1 / 3),
    scale(add(add(a, mul(A2, b)), mul(A, c)), 1 / 3),
  ];
}
/** Gerilim dengesizlik oranı [%] = |V2| / |V1| · 100 (IEC 61000-4-30 tanımı: negatif / pozitif bileşen oranı) */
export function unbalancePct(V3) {
  const [, v1, v2] = sequence(V3);
  const m = abs(v1);
  return m > 0 ? (abs(v2) / m) * 100 : 0;
}

// ---------------------------------------------------------------- matris
/** n×m sıfır matris */
export const zeros = (n, m = n) => Array.from({ length: n }, () => Array.from({ length: m }, () => C()));
/** Birim matris */
export const eye = (n) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? C(1) : C())));
export function matMul(X, Y) {
  const n = X.length, m = Y[0]?.length || 0, k = Y.length;
  const R = zeros(n, m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { let s = C(); for (let t = 0; t < k; t++) s = add(s, mul(X[i][t], Y[t][j])); R[i][j] = s; }
  return R;
}
/** Matris × vektör */
export function matVec(X, v) {
  return X.map((row) => row.reduce((s, x, j) => add(s, mul(x, v[j])), C()));
}
/**
 * Doğrusal sistem X·x = b (kısmi satır pivotlamalı Gauss eleme). b vektör ya da matris (sütunlar) olabilir.
 * Tekil (pivot ≤ eps·ölçek) ise Error fırlatır. Girdi değişmez.
 */
export function solve(X, b, eps = 1e-14) {
  const n = X.length;
  const vec = !Array.isArray(b[0]);
  const B = vec ? b.map((x) => [x]) : b.map((r) => r.slice());
  const M = X.map((r) => r.slice());
  let scaleMax = 0;
  for (const r of M) for (const x of r) scaleMax = Math.max(scaleMax, abs(x));
  const tol = eps * Math.max(1e-300, scaleMax);
  for (let c = 0; c < n; c++) {
    let p = c, best = abs(M[c][c]);
    for (let r = c + 1; r < n; r++) { const v = abs(M[r][c]); if (v > best) { best = v; p = r; } }
    if (!(best > tol)) throw new Error(t('Ağ çözülemedi: bir dalın empedansı sıfır ya da kaynağa bağlı olmayan bara var. Kablo boyu ve kesiti ile kaynak bağlantılarını denetleyin.'));
    if (p !== c) { [M[p], M[c]] = [M[c], M[p]]; [B[p], B[c]] = [B[c], B[p]]; }
    const piv = M[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = div(M[r][c], piv);
      if (f.re === 0 && f.im === 0) continue;
      for (let k = c; k < n; k++) M[r][k] = sub(M[r][k], mul(f, M[c][k]));
      for (let k = 0; k < B[r].length; k++) B[r][k] = sub(B[r][k], mul(f, B[c][k]));
    }
  }
  const m = B[0]?.length || 0;
  const Xs = zeros(n, m);
  for (let r = n - 1; r >= 0; r--) {
    for (let k = 0; k < m; k++) {
      let s = B[r][k];
      for (let j = r + 1; j < n; j++) s = sub(s, mul(M[r][j], Xs[j][k]));
      Xs[r][k] = div(s, M[r][r]);
    }
  }
  return vec ? Xs.map((r) => r[0]) : Xs;
}
/** Ters matris */
export const invert = (X) => solve(X, eye(X.length));
/** Biçim: "a ∠ b°" (bilgi / rapor) */
export const fmtPolar = (z, d = 2) => `${abs(z).toFixed(d)}∠${argDeg(z).toFixed(1)}°`;
