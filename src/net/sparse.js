// Seyrek karmaşık doğrusal cebir (Dalga 2e-3) — saf mantık, DOM yok. Belge: docs/features/netsolver.md
// Kullanan: src/net/lfybus.js (Y-bus yük akışı), src/net/sczbus.js (isteğe bağlı Z-bus arka ucu, setZbusBackend),
//           src/net/solver.worker.js (işçi), src/export/net/* değil (dışa aktarıcılar çözücü kullanmaz).
//
// Depolama: CSC (sütun sıkıştırılmış; colPtr, rowIdx, re, im) — sol-bakışlı LU sütun sütun çalıştığından. toCSR() satır
// sıkıştırılmış biçimi de verir (matris-vektör çarpımı ve dışa aktarım için).
//
// Sıralama (dolguyu azaltmak için simetrik sütun permütasyonu, A + Aᵀ örüntüsü üzerinde):
//   'amd'     en küçük derece (yok etme grafiği, belirlenimci eşitlik bozma: küçük numara). Ağaç (radyal) ağda dolgu sıfır.
//   'rcm'     ters Cuthill–McKee (bant genişliği küçültme; sözde-çevresel başlangıç düğümü).
//   'natural' permütasyonsuz.
// Ayrıştırma: sol-bakışlı (Gilbert–Peierls) LU, eşik kısmi pivotlama + köşegen tercihi (|a_kk| ≥ τ·max ise köşegen
//   seçilir; τ = 0,1 varsayılan). Her sütunda simgesel adım (L grafiğinde DFS erişim kümesi, topolojik sıra) + sayısal adım.
//   A·Q = P'·L·U  (Q: sıralama, P': pivot satırları). Faktör yeniden kullanımı: refactor(F, A') aynı örüntülü yeni
//   değerlerle simgesel analizi ve pivot sırasını tekrar kullanır (frekans taraması, kademe / anahtar değişimi); pivot
//   kararsızlaşırsa false döner ve çağıran tam ayrıştırmaya döner.
// Yöntemlerin kaynakları (yalnız yöntem; kod sıfırdan yazıldı): Gilbert & Peierls 1988 (sol-bakışlı LU), George & Liu 1981
//   (RCM, en küçük derece), Davis 2006 "Direct Methods for Sparse Linear Systems" (erişim kümesi / DFS).
import { CVec, toC, cdiv } from './cplx.js';
import { t } from '../i18n.js';

// ---------------------------------------------------------------- kurulum
/** Seyrek matris kurucu: (i, j, değer) toplanır; aynı konum birikir */
export class SparseBuilder {
  constructor(n, m = n) { this.n = n; this.m = m; this.cols = Array.from({ length: m }, () => new Map()); }
  /** A[i][j] += re + j·im */
  add(i, j, re, im = 0) {
    if (!(i >= 0 && i < this.n && j >= 0 && j < this.m)) throw new RangeError(t('Seyrek matris dizini aralık dışı ({i}, {j})', { i, j }));
    const c = this.cols[j], o = c.get(i);
    if (o) { o[0] += re; o[1] += im; } else c.set(i, [re, im]);
    return this;
  }
  /** i–j arasına seri admitans y = g + j·b (j < 0: i'den toprağa şönt) — Y-bus damgası */
  addAdmittance(i, j, g, b) {
    this.add(i, i, g, b);
    if (j >= 0 && j !== i) { this.add(j, j, g, b); this.add(i, j, -g, -b); this.add(j, i, -g, -b); }
    return this;
  }
  /** i–j arasına seri empedans z ({R, X} | {re, im}); sıfır / sonsuz empedans → false (eklenmez) */
  addImpedance(i, j, z) {
    const c = toC(z);
    if (!Number.isFinite(c.re) || !Number.isFinite(c.im) || (c.re === 0 && c.im === 0)) return false;
    const [g, b] = cdiv(1, 0, c.re, c.im);
    this.addAdmittance(i, j, g, b);
    return true;
  }
  /** CSC (satırlar sütun içinde artan) */
  toCSC() {
    let nnz = 0;
    for (const c of this.cols) nnz += c.size;
    const colPtr = new Int32Array(this.m + 1), rowIdx = new Int32Array(nnz), re = new Float64Array(nnz), im = new Float64Array(nnz);
    let p = 0;
    for (let j = 0; j < this.m; j++) {
      colPtr[j] = p;
      const rows = [...this.cols[j].keys()].sort((a, b) => a - b);
      for (const i of rows) { const v = this.cols[j].get(i); rowIdx[p] = i; re[p] = v[0]; im[p] = v[1]; p++; }
    }
    colPtr[this.m] = p;
    return { n: this.n, m: this.m, colPtr, rowIdx, re, im };
  }
  toCSR() { return cscToCsr(this.toCSC()); }
}

/** CSC → CSR ({n, m, rowPtr, colIdx, re, im}) */
export function cscToCsr(A) {
  const { n, m, colPtr, rowIdx } = A, nnz = colPtr[m];
  const rowPtr = new Int32Array(n + 1);
  for (let p = 0; p < nnz; p++) rowPtr[rowIdx[p] + 1]++;
  for (let i = 0; i < n; i++) rowPtr[i + 1] += rowPtr[i];
  const next = rowPtr.slice(0, n), colIdx = new Int32Array(nnz), re = new Float64Array(nnz), im = new Float64Array(nnz);
  for (let j = 0; j < m; j++) for (let p = colPtr[j]; p < colPtr[j + 1]; p++) { const q = next[rowIdx[p]]++; colIdx[q] = j; re[q] = A.re[p]; im[q] = A.im[p]; }
  return { n, m, rowPtr, colIdx, re, im };
}

/** Yoğun ({re, im} | {R, X} satır dizileri) → CSC (sıfırlar atlanır) */
export function fromDense(rows) {
  const n = rows.length, m = rows[0]?.length || 0, B = new SparseBuilder(n, m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const c = toC(rows[i][j]); if (c.re !== 0 || c.im !== 0) B.add(i, j, c.re, c.im); }
  return B.toCSC();
}
/** CSC → yoğun {re, im} satır dizileri (test / küçük boyut) */
export function toDense(A) {
  const out = Array.from({ length: A.n }, () => Array.from({ length: A.m }, () => ({ re: 0, im: 0 })));
  for (let j = 0; j < A.m; j++) for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) { const z = out[A.rowIdx[p]][j]; z.re += A.re[p]; z.im += A.im[p]; }
  return out;
}
/** src/net/sczbus.js SparseY (dr, di, off: Map[]) → CSC */
export function fromSparseY(Y) {
  const B = new SparseBuilder(Y.n);
  for (let i = 0; i < Y.n; i++) {
    if (Y.dr[i] !== 0 || Y.di[i] !== 0) B.add(i, i, Y.dr[i], Y.di[i]);
    for (const [j, v] of Y.off[i]) B.add(i, j, v[0], v[1]);
  }
  return B.toCSC();
}

/** y = A·x (CSC, x: CVec | {re, im}[]) → CVec */
export function spmv(A, x) {
  const X = x instanceof CVec ? x : CVec.from(x);
  const y = new CVec(A.n);
  for (let j = 0; j < A.m; j++) {
    const xr = X.re[j], xi = X.im[j];
    if (xr === 0 && xi === 0) continue;
    for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) {
      const i = A.rowIdx[p], ar = A.re[p], ai = A.im[p];
      y.re[i] += ar * xr - ai * xi; y.im[i] += ar * xi + ai * xr;
    }
  }
  return y;
}

// ---------------------------------------------------------------- sıralama
/** A + Aᵀ örüntüsünün köşegensiz komşuluk listeleri (Int32Array[], artan) */
export function symPattern(A) {
  const sets = Array.from({ length: A.n }, () => new Set());
  for (let j = 0; j < A.m; j++) for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) {
    const i = A.rowIdx[p];
    if (i !== j && j < A.n) { sets[i].add(j); sets[j].add(i); }
  }
  return sets.map((s) => Int32Array.from([...s].sort((a, b) => a - b)));
}

/** Ters Cuthill–McKee: perm[k] = k. sırada yok edilecek düğüm */
export function rcm(adj) {
  const n = adj.length, deg = adj.map((a) => a.length), seen = new Uint8Array(n), out = [];
  const bfs = (s, mark) => {
    const lvl = new Int32Array(n).fill(-1), order = [s];
    lvl[s] = 0;
    for (let h = 0; h < order.length; h++) for (const v of adj[order[h]]) if (lvl[v] < 0 && !mark[v]) { lvl[v] = lvl[order[h]] + 1; order.push(v); }
    return { order, lvl };
  };
  // en küçük dereceli ziyaret edilmemiş düğümden başla (belirlenimci)
  const byDeg = [...Array(n).keys()].sort((a, b) => deg[a] - deg[b] || a - b);
  for (const s0 of byDeg) {
    if (seen[s0]) continue;
    // sözde-çevresel düğüm: en uzak düzeydeki en küçük dereceli düğüme birkaç kez sıçra
    let s = s0, ecc = -1;
    for (let g = 0; g < 8; g++) {
      const { order, lvl } = bfs(s, seen);
      const e = lvl[order[order.length - 1]];
      if (e <= ecc) break;
      ecc = e;
      let best = s;
      for (const v of order) if (lvl[v] === e && (deg[v] < deg[best] || (deg[v] === deg[best] && v < best) || lvl[best] !== e)) best = v;
      s = best;
    }
    const comp = [s];
    seen[s] = 1;
    for (let h = 0; h < comp.length; h++) {
      const nb = [...adj[comp[h]]].filter((v) => !seen[v]).sort((a, b) => deg[a] - deg[b] || a - b);
      for (const v of nb) { seen[v] = 1; comp.push(v); }
    }
    out.push(...comp);
  }
  return Int32Array.from(out.reverse());
}

/** En küçük derece sıralaması (yok etme grafiği; eşitlikte küçük numara) */
export function minDegree(adj) {
  const n = adj.length;
  const g = adj.map((a) => new Set(a));
  const done = new Uint8Array(n), out = new Int32Array(n);
  // tembel ikili yığın: (derece, düğüm)
  const hd = [], hn = [];
  const less = (a, b) => hd[a] < hd[b] || (hd[a] === hd[b] && hn[a] < hn[b]);
  const swap = (a, b) => { let t = hd[a]; hd[a] = hd[b]; hd[b] = t; t = hn[a]; hn[a] = hn[b]; hn[b] = t; };
  const push = (d, v) => {
    hd.push(d); hn.push(v);
    let k = hd.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (!less(k, p)) break; swap(k, p); k = p; }
  };
  const pop = () => {
    const d = hd[0], v = hn[0], last = hd.length - 1;
    swap(0, last); hd.pop(); hn.pop();
    let k = 0;
    for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < hd.length && less(l, m)) m = l; if (r < hd.length && less(r, m)) m = r; if (m === k) break; swap(k, m); k = m; }
    return [d, v];
  };
  for (let v = 0; v < n; v++) push(g[v].size, v);
  for (let step = 0; step < n; step++) {
    let p;
    for (;;) { const [d, v] = pop(); if (!done[v] && d === g[v].size) { p = v; break; } }
    done[p] = 1; out[step] = p;
    const nb = [...g[p]];
    for (const a of nb) g[a].delete(p);
    for (let x = 0; x < nb.length; x++) {
      const a = nb[x], ga = g[a];
      for (let y = 0; y < nb.length; y++) if (y !== x) ga.add(nb[y]);
      push(ga.size, a);
    }
    g[p].clear();
  }
  return out;
}

/** Sıralama seçici: 'amd' | 'rcm' | 'natural' | Int32Array (hazır permütasyon) */
export function ordering(A, kind = 'amd') {
  if (kind instanceof Int32Array || Array.isArray(kind)) return Int32Array.from(kind);
  if (kind === 'natural') return Int32Array.from({ length: A.n }, (_, i) => i);
  const adj = symPattern(A);
  return kind === 'rcm' ? rcm(adj) : minDegree(adj);
}

// ---------------------------------------------------------------- LU ayrıştırma
/** Tekil matris hatası (step: pivot bulunamayan adım, col: özgün sütun) */
export class SingularError extends Error {
  constructor(step, col) { super(t('Tekil seyrek matris (adım {step}, sütun {col})', { step, col })); this.name = 'SingularError'; this.step = step; this.col = col; }
}

/**
 * Sol-bakışlı seyrek LU.
 * @param {object} A CSC kare matris
 * @param {{ordering?: 'amd'|'rcm'|'natural'|Int32Array, pivotTol?: number, eps?: number}} o
 *   pivotTol: köşegen tercih eşiği τ (0 < τ ≤ 1; 1 = saf kısmi pivotlama) · eps: göreli tekillik eşiği (ölçek = max|aij|)
 * @returns {object} F faktör ({n, q, prow, pinv, L*, U*, Ud*, stats}); tekilse SingularError fırlatır
 */
export function luFactor(A, { ordering: ord = 'amd', pivotTol = 0.1, eps = 1e-13 } = {}) {
  const n = A.n;
  if (A.m !== n) throw new Error('LU: kare matris gerekli');
  const q = ordering(A, ord);
  let scale = 0;
  for (let p = 0; p < A.colPtr[n]; p++) scale = Math.max(scale, Math.hypot(A.re[p], A.im[p]));
  const tiny = (scale || 1) * eps;
  const pinv = new Int32Array(n).fill(-1), prow = new Int32Array(n);
  const Li = new Array(n), Lr = new Array(n), Lm = new Array(n);
  const Ui = new Array(n), Ur = new Array(n), Um = new Array(n);
  const Udr = new Float64Array(n), Udi = new Float64Array(n);
  const xr = new Float64Array(n), xi = new Float64Array(n);
  const mark = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n), pstack = new Int32Array(n), reach = new Int32Array(n);
  let nnzL = 0, nnzU = 0;
  for (let k = 0; k < n; k++) {
    const j = q[k];
    // simgesel: A[:, j] örüntüsünden L grafiğinde erişim kümesi (top: reach[top..n-1] topolojik sırada)
    let top = n;
    for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) {
      const r0 = A.rowIdx[p];
      if (mark[r0] === k) continue;
      // yinelemesiz DFS
      let head = 0;
      stack[0] = r0; mark[r0] = k; pstack[0] = 0;
      while (head >= 0) {
        const r = stack[head], s = pinv[r];
        let pushed = false;
        if (s >= 0) {
          const rows = Li[s];
          for (let t = pstack[head]; t < rows.length; t++) {
            const c = rows[t];
            if (mark[c] === k) continue;
            pstack[head] = t + 1;
            head++; stack[head] = c; pstack[head] = 0; mark[c] = k;
            pushed = true;
            break;
          }
        }
        if (!pushed) { head--; reach[--top] = r; }
      }
    }
    // sayısal: x = A[:, j]; erişim sırasıyla L sütunları uygulanır
    for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) { xr[A.rowIdx[p]] += A.re[p]; xi[A.rowIdx[p]] += A.im[p]; }
    const ui = [], ur = [], um = [];
    for (let t = top; t < n; t++) {
      const r = reach[t], s = pinv[r];
      if (s < 0) continue;
      const br = xr[r], bi = xi[r];
      ui.push(s); ur.push(br); um.push(bi);
      if (br === 0 && bi === 0) continue;
      const rows = Li[s], lr = Lr[s], lm = Lm[s];
      for (let a = 0; a < rows.length; a++) { const c = rows[a]; xr[c] -= lr[a] * br - lm[a] * bi; xi[c] -= lr[a] * bi + lm[a] * br; }
    }
    // pivot: köşegen tercihli eşik kısmi pivotlama
    let best = -1, bestAbs = -1;
    for (let t = top; t < n; t++) {
      const r = reach[t];
      if (pinv[r] >= 0) continue;
      const a = Math.hypot(xr[r], xi[r]);
      if (a > bestAbs || (a === bestAbs && r < best)) { bestAbs = a; best = r; }
    }
    if (!(bestAbs > tiny)) {
      for (let t = top; t < n; t++) { xr[reach[t]] = 0; xi[reach[t]] = 0; }
      throw new SingularError(k, j);
    }
    let piv = best;
    if (pinv[j] < 0 && mark[j] === k && Math.hypot(xr[j], xi[j]) >= pivotTol * bestAbs) piv = j;
    const pr = xr[piv], pm = xi[piv];
    Udr[k] = pr; Udi[k] = pm; pinv[piv] = k; prow[k] = piv;
    const li = [], lr = [], lm = [];
    for (let t = top; t < n; t++) {
      const r = reach[t];
      if (pinv[r] >= 0) continue; // pivotlanmış satırlar (piv dahil) L'ye girmez
      const [vr, vi] = cdiv(xr[r], xi[r], pr, pm);
      li.push(r); lr.push(vr); lm.push(vi);
    }
    for (let t = top; t < n; t++) { xr[reach[t]] = 0; xi[reach[t]] = 0; }
    Li[k] = Int32Array.from(li); Lr[k] = Float64Array.from(lr); Lm[k] = Float64Array.from(lm);
    Ui[k] = Int32Array.from(ui); Ur[k] = Float64Array.from(ur); Um[k] = Float64Array.from(um);
    nnzL += li.length; nnzU += ui.length;
  }
  const nnzA = A.colPtr[n];
  return {
    n, q, prow, pinv, Li, Lr, Lm, Ui, Ur, Um, Udr, Udi, pivotTol, eps, tiny,
    stats: { n, nnzA, nnzL, nnzU, fill: nnzA ? (nnzL + nnzU + n) / nnzA : 0, ordering: ord instanceof Int32Array || Array.isArray(ord) ? t('özel') : ord },
  };
}

/**
 * Faktörü aynı örüntülü (ya da alt örüntülü) yeni değerlerle yeniden hesaplar: simgesel analiz ve pivot sırası korunur.
 * Örüntü dışı eleman ya da küçük pivot (|pivot| < τ·max|L sütunu| veya ≤ tekillik eşiği) → false (F değişmeden kalmaz;
 * false dönünce F kullanılmamalı, luFactor ile yeniden ayrıştırılmalıdır).
 * @returns {boolean}
 */
export function refactor(F, A) {
  const n = F.n;
  if (A.n !== n || A.m !== n) return false;
  let scale = 0;
  for (let p = 0; p < A.colPtr[n]; p++) scale = Math.max(scale, Math.hypot(A.re[p], A.im[p]));
  const tiny = (scale || 1) * F.eps;
  const xr = new Float64Array(n), xi = new Float64Array(n), mark = new Int32Array(n).fill(-1);
  const { q, prow, Li, Lr, Lm, Ui, Ur, Um } = F;
  for (let k = 0; k < n; k++) {
    const j = q[k];
    // örüntü: U satırları (pivot satırları) + köşegen pivot + L satırları
    const U = Ui[k], L = Li[k];
    for (let a = 0; a < U.length; a++) mark[prow[U[a]]] = k;
    mark[prow[k]] = k;
    for (let a = 0; a < L.length; a++) mark[L[a]] = k;
    for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) {
      const r = A.rowIdx[p];
      if (mark[r] !== k) return false;
      xr[r] += A.re[p]; xi[r] += A.im[p];
    }
    const ur = Ur[k], um = Um[k];
    for (let a = 0; a < U.length; a++) {
      const s = U[a], r = prow[s], br = xr[r], bi = xi[r];
      ur[a] = br; um[a] = bi;
      xr[r] = 0; xi[r] = 0;
      if (br === 0 && bi === 0) continue;
      const rows = Li[s], lr = Lr[s], lm = Lm[s];
      for (let t = 0; t < rows.length; t++) { const c = rows[t]; xr[c] -= lr[t] * br - lm[t] * bi; xi[c] -= lr[t] * bi + lm[t] * br; }
    }
    const pr = xr[prow[k]], pm = xi[prow[k]], pa = Math.hypot(pr, pm);
    xr[prow[k]] = 0; xi[prow[k]] = 0;
    let lmax = 0;
    for (let a = 0; a < L.length; a++) lmax = Math.max(lmax, Math.hypot(xr[L[a]], xi[L[a]]));
    if (!(pa > tiny) || pa < F.pivotTol * lmax * 1e-3) { for (let a = 0; a < L.length; a++) { xr[L[a]] = 0; xi[L[a]] = 0; } return false; }
    F.Udr[k] = pr; F.Udi[k] = pm;
    const lr = Lr[k], lm = Lm[k];
    for (let a = 0; a < L.length; a++) {
      const r = L[a];
      const [vr, vi] = cdiv(xr[r], xi[r], pr, pm);
      lr[a] = vr; lm[a] = vi;
      xr[r] = 0; xi[r] = 0;
    }
  }
  F.tiny = tiny;
  return true;
}

/**
 * A·x = b çözümü (faktör F ile). b: CVec | {re, im}[] | {R, X}[]. Dönüş CVec.
 * @param {object} F luFactor çıktısı @param {object} b @param {{stopAt?: number}} [o] iç kullanım (yalnız x[stopAt] gerekli)
 */
export function luSolve(F, b, { stopAt = -1 } = {}) {
  const n = F.n, B = b instanceof CVec ? b : CVec.from(b);
  const wr = Float64Array.from(B.re), wi = Float64Array.from(B.im);
  const zr = new Float64Array(n), zi = new Float64Array(n);
  const { prow, Li, Lr, Lm, Ui, Ur, Um, Udr, Udi, q } = F;
  // ileri: L'·z = b (birim köşegen pivot satırında)
  for (let s = 0; s < n; s++) {
    const r0 = prow[s], br = wr[r0], bi = wi[r0];
    zr[s] = br; zi[s] = bi;
    if (br === 0 && bi === 0) continue;
    const rows = Li[s], lr = Lr[s], lm = Lm[s];
    for (let a = 0; a < rows.length; a++) { const c = rows[a]; wr[c] -= lr[a] * br - lm[a] * bi; wi[c] -= lr[a] * bi + lm[a] * br; }
  }
  // geri: U·y = z (sütun yönlü)
  const kStop = stopAt >= 0 ? stopAt : 0;
  for (let k = n - 1; k >= kStop; k--) {
    const [yr, yi] = cdiv(zr[k], zi[k], Udr[k], Udi[k]);
    zr[k] = yr; zi[k] = yi;
    if (yr === 0 && yi === 0) continue;
    const rows = Ui[k], ur = Ur[k], um = Um[k];
    for (let a = 0; a < rows.length; a++) { const s = rows[a]; zr[s] -= ur[a] * yr - um[a] * yi; zi[s] -= ur[a] * yi + um[a] * yr; }
  }
  const x = new CVec(n);
  for (let k = kStop; k < n; k++) { x.re[q[k]] = zr[k]; x.im[q[k]] = zi[k]; }
  return x;
}

/** Tek seferlik çözüm: A·x = b (b CVec ya da dizi; birden çok sağ taraf için luFactor + luSolve kullanın) */
export function sparseSolve(A, b, opts = {}) { return luSolve(luFactor(A, opts), b); }

/** Göreli artık ‖A·x − b‖∞ / (‖A‖·‖x‖ + ‖b‖) — doğruluk denetimi */
export function residual(A, x, b) {
  const B = b instanceof CVec ? b : CVec.from(b), X = x instanceof CVec ? x : CVec.from(x);
  const r = spmv(A, X);
  let num = 0, an = 0, xn = 0, bn = 0;
  for (let i = 0; i < A.n; i++) num = Math.max(num, Math.hypot(r.re[i] - B.re[i], r.im[i] - B.im[i]));
  for (let p = 0; p < A.colPtr[A.m]; p++) an = Math.max(an, Math.hypot(A.re[p], A.im[p]));
  for (let i = 0; i < X.n; i++) xn = Math.max(xn, Math.hypot(X.re[i], X.im[i]));
  for (let i = 0; i < B.n; i++) bn = Math.max(bn, Math.hypot(B.re[i], B.im[i]));
  return num / (an * xn + bn || 1);
}

// ---------------------------------------------------------------- Z-bus görünümü
/**
 * Y-bus faktöründen Z-bus görünümü (tam ters alınmaz): Zij = (Y⁻¹)ij. src/net/sczbus.js zSolve ile AYNI arayüz:
 *   {n, get(i, j) → {R, X}, diag(i) → {R, X}, col(j) → {re: Float64Array, im: Float64Array}}
 * Y simetrik kabul edilir (Y-bus: dal ve şönt damgaları); get(i, j) önbellekteki i ya da j sütunundan okunur.
 * Köşegen değerleri önbelleğe alınır (sütun saklanmaz: n büyükken bellek n² olmasın).
 * @param {object} F luFactor çıktısı
 */
export function zbusView(F) {
  const n = F.n, cols = new Map(), dg = new Map();
  const qinv = new Int32Array(n);
  for (let k = 0; k < n; k++) qinv[F.q[k]] = k;
  const col = (j) => {
    let c = cols.get(j);
    if (c) return c;
    const x = luSolve(F, CVec.unit(n, j));
    c = { re: x.re, im: x.im };
    cols.set(j, c);
    return c;
  };
  const diag = (i) => {
    let d = dg.get(i);
    if (d) return d;
    const c = cols.get(i);
    if (c) d = { R: c.re[i], X: c.im[i] };
    else { const x = luSolve(F, CVec.unit(n, i), { stopAt: qinv[i] }); d = { R: x.re[i], X: x.im[i] }; }
    dg.set(i, d);
    return d;
  };
  const get = (i, j) => {
    if (i === j) return diag(i);
    let c = cols.get(j);
    if (!c) { const ci = cols.get(i); if (ci) return { R: ci.re[j], X: ci.im[j] }; c = col(j); }
    return { R: c.re[i], X: c.im[i] };
  };
  return { n, get, diag, col, stats: F.stats, backend: 'lu' };
}

/**
 * src/net/sczbus.js SparseY için LU arka ucu (setZbusBackend ile takılır). Tekil (yüzen bileşen) → null (zSolve ile aynı).
 * @param {object} Y SparseY @param {{ordering?, pivotTol?}} o
 */
export function zSolveLU(Y, o = {}) {
  try { return zbusView(luFactor(fromSparseY(Y), { ordering: 'amd', ...o })); } catch (err) { if (err instanceof SingularError) return null; throw err; }
}
