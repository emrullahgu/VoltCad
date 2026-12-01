// Karmaşık aritmetik çekirdeği (Dalga 2e-3) — saf mantık, DOM yok. Seyrek çözücü (src/net/sparse.js), Y-bus yük akışı
// (src/net/lfybus.js) ve çözücü işçisi (src/net/solver.worker.js) bunu kullanır. Belge: docs/features/netsolver.md
//
// Gösterim: büyük diziler için gerçel ve sanal kısımlar AYRI Float64Array çiftidir (CVec: {re, im}); sıcak döngülerde
// nesne üretilmez. Tekil değerler için iki gösterim vardır ve dönüştürücüler sağlanır:
//   {re, im}  src/net/cmatrix.js (yük akışı)        {R, X}  src/net/sczbus.js, src/sc60909.js (kısa devre)
// Bu modül her ikisini de okur (toC / toRX) ve kendi işlevlerinde ham sayılarla çalışır.

/** Karmaşık vektör: n elemanlı Float64Array çifti */
export class CVec {
  constructor(n = 0) { this.n = n; this.re = new Float64Array(n); this.im = new Float64Array(n); }
  get(i) { return { re: this.re[i], im: this.im[i] }; }
  set(i, re, im = 0) { this.re[i] = re; this.im[i] = im; return this; }
  addAt(i, re, im = 0) { this.re[i] += re; this.im[i] += im; return this; }
  fill(re = 0, im = 0) { this.re.fill(re); this.im.fill(im); return this; }
  copy() { const v = new CVec(this.n); v.re.set(this.re); v.im.set(this.im); return v; }
  /** {re, im} dizisi */
  toArray() { const out = new Array(this.n); for (let i = 0; i < this.n; i++) out[i] = { re: this.re[i], im: this.im[i] }; return out; }
  /** {re, im} | {R, X} | sayı dizisinden */
  static from(arr) { const v = new CVec(arr.length); for (let i = 0; i < arr.length; i++) { const z = toC(arr[i]); v.re[i] = z.re; v.im[i] = z.im; } return v; }
  /** Birim vektör e_i */
  static unit(n, i) { const v = new CVec(n); v.re[i] = 1; return v; }
}

/** Herhangi bir gösterimden {re, im} (sayı → gerçel; tanınmayan → NaN) */
export function toC(z) {
  if (typeof z === 'number') return { re: z, im: 0 };
  if (z && typeof z === 'object') {
    if ('re' in z || 'im' in z) return { re: +z.re || 0, im: +z.im || 0 };
    if ('R' in z || 'X' in z) return { re: +z.R || 0, im: +z.X || 0 };
  }
  return { re: NaN, im: NaN };
}
/** Herhangi bir gösterimden {R, X} */
export const toRX = (z) => { const c = toC(z); return { R: c.re, X: c.im }; };

// ---------------------------------------------------------------- tekil işlemler (ham sayılar)
export const cabs = (re, im) => Math.hypot(re, im);
/** a·b → [re, im] */
export const cmul = (ar, ai, br, bi) => [ar * br - ai * bi, ar * bi + ai * br];
/** a/b → [re, im]; b = 0 ise [NaN, NaN] */
export function cdiv(ar, ai, br, bi) {
  // Smith yöntemi (taşma / alt taşma güvenli)
  if (br === 0 && bi === 0) return [NaN, NaN];
  if (Math.abs(br) >= Math.abs(bi)) {
    const r = bi / br, d = br + bi * r;
    return [(ar + ai * r) / d, (ai - ar * r) / d];
  }
  const r = br / bi, d = br * r + bi;
  return [(ar * r + ai) / d, (ai * r - ar) / d];
}
/** 1/z → [re, im] */
export const cinv = (re, im) => cdiv(1, 0, re, im);
/** Empedans {R, X} | {re, im} → admitans [G, B]; sıfır empedans → null */
export function admittance(z) {
  const c = toC(z);
  if (!(Number.isFinite(c.re) && Number.isFinite(c.im)) || (c.re === 0 && c.im === 0)) return null;
  return cinv(c.re, c.im);
}

// ---------------------------------------------------------------- vektör işlemleri (CVec)
/** y ← y + a·x (a = ar + j·ai) */
export function axpy(y, ar, ai, x) {
  const yr = y.re, yi = y.im, xr = x.re, xi = x.im;
  for (let k = 0; k < y.n; k++) { const r = xr[k], i = xi[k]; yr[k] += ar * r - ai * i; yi[k] += ar * i + ai * r; }
  return y;
}
/** a − b (yeni vektör) */
export function vsub(a, b) { const v = new CVec(a.n); for (let k = 0; k < a.n; k++) { v.re[k] = a.re[k] - b.re[k]; v.im[k] = a.im[k] - b.im[k]; } return v; }
/** En büyük eleman genliği (sonsuz norm) */
export function normInf(v) { let m = 0; for (let k = 0; k < v.n; k++) { const a = Math.hypot(v.re[k], v.im[k]); if (a > m) m = a; } return m; }
/** 2-norm */
export function norm2(v) { let s = 0; for (let k = 0; k < v.n; k++) s += v.re[k] * v.re[k] + v.im[k] * v.im[k]; return Math.sqrt(s); }
/** max |a_k − b_k| */
export function maxAbsDiff(a, b) { let m = 0; for (let k = 0; k < a.n; k++) { const d = Math.hypot(a.re[k] - b.re[k], a.im[k] - b.im[k]); if (d > m) m = d; } return m; }
/** Tüm elemanlar sonlu mu */
export function allFinite(v) { for (let k = 0; k < v.n; k++) if (!Number.isFinite(v.re[k]) || !Number.isFinite(v.im[k])) return false; return true; }

/** Yaklaşık eşitlik (göreli + mutlak tolerans) — {re, im} / {R, X} karışık olabilir */
export function nearC(a, b, rel = 1e-9, abs = 1e-12) {
  const x = toC(a), y = toC(b);
  const d = Math.hypot(x.re - y.re, x.im - y.im);
  return d <= Math.max(abs, rel * Math.max(Math.hypot(x.re, x.im), Math.hypot(y.re, y.im)));
}

/** Biçim: "a ∠ b°" */
export function fmtPolar(z, d = 3) {
  const c = toC(z);
  return `${Math.hypot(c.re, c.im).toFixed(d)}∠${((Math.atan2(c.im, c.re) * 180) / Math.PI).toFixed(2)}°`;
}
