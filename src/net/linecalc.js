// Hat empedansı (Dalga 3A unbal1): değiştirilmiş Carson denklemleri + Kron indirgemesi, eş merkezli nötrlü kablo,
// simetrili bileşenden faz matrisi, potansiyel katsayılarından şönt admitans — saf mantık, DOM yok.
// Kullanan: src/net/unbal.js (dengesiz 3 faz yük akışı) · Arayüz: src/ext/unbal.js (DENGESIZAKIS) · Belge: docs/features/unbal1.md
//
// Birimler: konum / GMR / yarıçap metre, direnç Ω/km, sonuç Ω/km ve S/km. ABD birimli veriler için FT / MILE çarpanları ve
// perMile() dönüştürücüsü vardır (IEEE test fiderleri Ω/mil ve ft ile yayımlanır).
//
// Bağıntılar (yöntem; metin kopyalanmadı — W. H. Kersting, "Distribution System Modeling and Analysis", bölüm 4–5; J. R. Carson 1926):
//   Değiştirilmiş Carson (toprak dönüşlü, seri açılımın ilk terimleri):
//     z_ii = r_i + π²·f·G + j·4π·f·G·[ln(1/GMR_i) + K]          G = 1e-4 Ω/km (= μ0/4π · 1000)
//     z_ij =       π²·f·G + j·4π·f·G·[ln(1/D_ij)  + K]          K = 6,49038 + ½·ln(ρ/f)   (GMR, D metre; ρ Ω·m; f Hz)
//     (ft biriminde K = 7,6786 + ½·ln(ρ/f); 60 Hz, 100 Ω·m için 0,0953 + j0,12134·(ln(1/GMR_ft) + 7,93402) Ω/mil)
//   Kron indirgemesi (nötr her iki uçta topraklı, V_n = 0):  Z_abc = Z_ij − Z_in·Z_nn⁻¹·Z_nj ;  I_n = t_n·I_abc, t_n = −Z_nn⁻¹·Z_nj
//   Eş merkezli nötr (k tel, tel GMR_s, r_s; teller R yarıçaplı çemberde):  GMR_cn = (GMR_s·k·R^(k−1))^(1/k), r_cn = r_s/k,
//     faz–kendi nötrü uzaklığı R, faz–komşu nötrü (D^k − R^k)^(1/k), nötr–nötr D (merkezler arası)
//   Potansiyel katsayısı (havai hat):  P_ii = ln(S_ii/RD_i)/(2πε0), P_ij = ln(S_ij/D_ij)/(2πε0)  (S: görüntü iletkene uzaklık)
//     C_abc = (Kron(P))⁻¹, Y_abc = j·ω·C_abc
//   Eş merkezli nötrlü kablo şönt admitansı:  y = j·ω·2π·ε0·εr / [ln(R/RD_c) − (1/k)·ln(k·RD_s/R)]
//   Simetrili bileşenlerden:  Z_s = (2·Z1 + Z0)/3, Z_m = (Z0 − Z1)/3 (tam çaprazlanmış hat); Z012 = A⁻¹·Z_abc·A
import * as X from './cmatrix.js';
import { t } from '../i18n.js';

const { C } = X;
export const FT = 0.3048; // m
export const INCH = 0.0254; // m
export const MILE = 1609.344; // m
export const EPS0 = 8.854187817e-12; // F/m
const G_KM = 1e-4; // Ω/km — μ0/(4π)·1000
const K_M = 6.49038; // ln(De)'nin metre cinsinden sabit kısmı (7,6786 − ln(1/0,3048))
export const PHASE_IDX = { a: 0, b: 1, c: 2 };
export const LC_REFS = {
  carson: t('Değiştirilmiş Carson denklemleri (J. R. Carson 1926; W. H. Kersting, Distribution System Modeling and Analysis, bl. 4) — yöntem, metin kopyalanmadı'),
  kron: t('Kron indirgemesi (nötr her iki uçta topraklı, çok noktadan topraklı nötr)'),
  cap: t('Potansiyel katsayıları ve görüntü yöntemi (Kersting bl. 5)'),
};

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/** Faz bağlantısı dizgesi ('abc', 'ac', 'b', 'ABCN' …) → sıralı faz indisleri [0..2] */
export function phaseIdx(ph) {
  const s = String(ph ?? 'abc').toLowerCase();
  const out = [];
  for (const ch of 'abc') if (s.includes(ch)) out.push(PHASE_IDX[ch]);
  return out;
}

// ---------------------------------------------------------------- Carson ilkel matrisi
/**
 * İletken listesi için ilkel (primitive) empedans matrisi [Ω/km].
 * @param {{x, y, gmr, r}[]} conds   x, y [m] (y yerden yükseklik; Carson'da yalnız yatay/düşey uzaklıklar kullanılır), gmr [m], r [Ω/km]
 * @param {{f?: number, rho?: number}} o  f [Hz] (varsayılan 50), ρ toprak özdirenci [Ω·m] (varsayılan 100)
 * @returns {object[][]} n×n karmaşık matris
 */
export function carsonPrimitive(conds, { f = 50, rho = 100 } = {}) {
  const n = conds.length;
  const Re = Math.PI * Math.PI * f * G_KM, Xk = 4 * Math.PI * f * G_KM;
  const K = K_M + 0.5 * Math.log(rho / f);
  const Z = X.zeros(n);
  for (let i = 0; i < n; i++) {
    const ci = conds[i];
    if (!(+ci.gmr > 0)) throw new Error(t('İletken {v1}: GMR > 0 olmalı', { v1: i + 1 }));
    Z[i][i] = C((+ci.r || 0) + Re, Xk * (Math.log(1 / ci.gmr) + K));
    for (let j = i + 1; j < n; j++) {
      const cj = conds[j];
      const D = Math.hypot(ci.x - cj.x, ci.y - cj.y);
      if (!(D > 0)) throw new Error(t('İletken {v1} ve {v2} aynı konumda', { v1: i + 1, v2: j + 1 }));
      Z[i][j] = Z[j][i] = C(Re, Xk * (Math.log(1 / D) + K));
    }
  }
  return Z;
}

/**
 * Kron indirgemesi: ilk p satır/sütun faz, kalanlar topraklı (V = 0) iletkenler.
 * @returns {{Z: p×p, tn: (n−p)×p | null}}  tn: I_nötr = tn·I_faz (nötr iletken akımları)
 */
export function kron(Zp, p) {
  const n = Zp.length;
  if (n === p) return { Z: Zp.map((r) => r.slice()), tn: null };
  const Zij = Zp.slice(0, p).map((r) => r.slice(0, p));
  const Zin = Zp.slice(0, p).map((r) => r.slice(p));
  const Znj = Zp.slice(p).map((r) => r.slice(0, p));
  const Znn = Zp.slice(p).map((r) => r.slice(p));
  const W = X.solve(Znn, Znj); // Znn⁻¹·Znj  ((n−p)×p)
  const corr = X.matMul(Zin, W);
  const Z = Zij.map((r, i) => r.map((z, j) => X.sub(z, corr[i][j])));
  const tn = W.map((r) => r.map((z) => X.neg(z)));
  return { Z, tn };
}

/** p×p (fazların sırasıyla) matrisini 3×3 abc yuvasına yerleştirir (olmayan fazlar sıfır) */
export function embed3(Zp, idx) {
  const Z = X.zeros(3);
  idx.forEach((a, i) => idx.forEach((b, j) => { Z[a][b] = Zp[i][j]; }));
  return Z;
}
/** tn ((n−p)×p) → (n−p)×3 */
function embedTn(tn, idx) {
  if (!tn) return null;
  return tn.map((r) => { const o = [C(), C(), C()]; idx.forEach((a, i) => { o[a] = r[i]; }); return o; });
}

// ---------------------------------------------------------------- havai hat (geometri)
/**
 * Havai hat geometrisi → faz empedans matrisi [Ω/km] ve şönt admitans [S/km].
 * @param {object} g
 *   phases: [{ph: 'a'|'b'|'c', x, y, gmr, r, d?}]   d: iletken dış çapı [m] (şönt admitans için; yoksa Y hesaplanmaz)
 *   neutrals: [{x, y, gmr, r, d?}]                 topraklı nötr(ler); boş: 3 telli hat
 *   f, rho                                         Hz, Ω·m
 *   kron: true (varsayılan) → nötr indirgenir (Z 3×3, tn verilir); false → 4×4 açık nötr (Z4) döner
 * @returns {{Zabc, tn, Z4?, Yabc, phases: string, idx, prim}}
 */
export function overheadLine(g = {}) {
  const ph = (g.phases || []).filter((c) => c && PHASE_IDX[String(c.ph).toLowerCase()] != null);
  if (!ph.length) throw new Error(t('Hat geometrisinde faz iletkeni yok'));
  const seen = new Set();
  for (const c of ph) { const k = String(c.ph).toLowerCase(); if (seen.has(k)) throw new Error(t('Faz {k} iki kez tanımlı', { k })); seen.add(k); }
  ph.sort((a, b) => PHASE_IDX[String(a.ph).toLowerCase()] - PHASE_IDX[String(b.ph).toLowerCase()]);
  const ne = (g.neutrals || []).filter(Boolean);
  const f = num(g.f, 50), rho = num(g.rho, 100);
  const conds = [...ph, ...ne];
  const prim = carsonPrimitive(conds, { f, rho });
  const idx = ph.map((c) => PHASE_IDX[String(c.ph).toLowerCase()]);
  const p = ph.length;
  const out = { phases: idx.map((i) => 'abc'[i]).join(''), idx, prim, f, rho };
  const kr = kron(prim, p);
  out.Zabc = embed3(kr.Z, idx);
  out.tn = embedTn(kr.tn, idx);
  if (g.kron === false && ne.length === 1) {
    // açık nötr: 4×4 (a, b, c, n) — nötr gerilimi izlenir (yalnız kaynakta topraklı)
    const Z4 = X.zeros(4);
    const map = [...idx, 3];
    for (let i = 0; i < conds.length; i++) for (let j = 0; j < conds.length; j++) Z4[map[i]][map[j]] = prim[i][j];
    out.Z4 = Z4;
  }
  // şönt admitans (tüm iletkenlerin çapı verilmişse)
  if (conds.every((c) => +c.d > 0) && conds.every((c) => +c.y > 0)) {
    const k = 1 / (2 * Math.PI * EPS0); // m/F
    const n = conds.length;
    const P = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      P[i][i] = k * Math.log((2 * conds[i].y) / (conds[i].d / 2));
      for (let j = i + 1; j < n; j++) {
        const S = Math.hypot(conds[i].x - conds[j].x, conds[i].y + conds[j].y);
        const D = Math.hypot(conds[i].x - conds[j].x, conds[i].y - conds[j].y);
        P[i][j] = P[j][i] = k * Math.log(S / D);
      }
    }
    const Pc = P.map((r) => r.map((v) => C(v)));
    const Pk = kron(Pc, p).Z;
    const Cm = X.invert(Pk); // F/m
    const w = 2 * Math.PI * f;
    out.Yabc = embed3(Cm.map((r) => r.map((z) => C(0, w * z.re * 1000))), idx); // S/km
  } else out.Yabc = null;
  return out;
}

// ---------------------------------------------------------------- eş merkezli nötrlü kablo
/**
 * Eş merkezli nötrlü (concentric neutral) yeraltı kabloları. Her faz kendi kablosundadır.
 * @param {object} g
 *   cables: [{ph, x, y}]   kablo merkezleri [m] (y: derinlik, yalnız uzaklık için kullanılır)
 *   phase: {gmr, r, d}      faz iletkeni GMR [m], r [Ω/km], çap d [m]
 *   strand: {gmr, r, d, k}  nötr teli GMR [m], r [Ω/km], çap [m], tel sayısı k
 *   dod                     kablo dış çapı (nötr tellerin dışından) [m]
 *   extraNeutral?: {x, y, gmr, r}   ayrı nötr iletkeni (varsa)
 *   f, rho, epsr (varsayılan 2,3)
 * @returns {{Zabc, tn, Yabc, phases, idx}}
 */
export function concentricCable(g = {}) {
  const cab = (g.cables || []).filter((c) => c && PHASE_IDX[String(c.ph).toLowerCase()] != null)
    .sort((a, b) => PHASE_IDX[String(a.ph).toLowerCase()] - PHASE_IDX[String(b.ph).toLowerCase()]);
  if (!cab.length) throw new Error(t('Kablo konumu yok'));
  const P = g.phase || {}, s = g.strand || {};
  const k = Math.round(num(s.k, 0));
  if (!(k >= 1) || !(+s.gmr > 0) || !(+P.gmr > 0) || !(+g.dod > 0) || !(+s.d > 0)) throw new Error(t('Eş merkezli nötr verisi eksik (tel sayısı, GMR, dış çap)'));
  const R = (g.dod - s.d) / 2; // nötr tel merkezlerinin çember yarıçapı
  const GMRcn = Math.pow(s.gmr * k * Math.pow(R, k - 1), 1 / k);
  const rcn = s.r / k;
  const f = num(g.f, 50), rho = num(g.rho, 100);
  const Re = Math.PI * Math.PI * f * G_KM, Xk = 4 * Math.PI * f * G_KM, K = K_M + 0.5 * Math.log(rho / f);
  const p = cab.length;
  // iletkenler: fazlar (0..p−1), eş merkezli nötrler (p..2p−1), varsa ayrı nötr
  const n = 2 * p + (g.extraNeutral ? 1 : 0);
  const D = (i, j) => {
    const isN = (q) => q >= p && q < 2 * p, base = (q) => (q < p ? q : q - p);
    if (i === j) return null;
    if (g.extraNeutral && (i === 2 * p || j === 2 * p)) {
      const o = i === 2 * p ? j : i, e = g.extraNeutral, c = cab[base(o)];
      const d = Math.hypot(c.x - e.x, c.y - e.y);
      return isN(o) ? d : d; // yaklaşık: merkezler arası
    }
    const ci = cab[base(i)], cj = cab[base(j)];
    const dc = Math.hypot(ci.x - cj.x, ci.y - cj.y);
    if (base(i) === base(j)) return R; // faz – kendi nötrü
    if (isN(i) && isN(j)) return dc; // nötr – nötr
    if (isN(i) || isN(j)) return Math.pow(Math.pow(dc, k) - Math.pow(R, k), 1 / k); // faz – komşu nötr
    return dc; // faz – faz
  };
  const self = (i) => (i < p ? { gmr: P.gmr, r: P.r } : i < 2 * p ? { gmr: GMRcn, r: rcn } : { gmr: g.extraNeutral.gmr, r: g.extraNeutral.r });
  const Zp = X.zeros(n);
  for (let i = 0; i < n; i++) {
    const si = self(i);
    Zp[i][i] = C((+si.r || 0) + Re, Xk * (Math.log(1 / si.gmr) + K));
    for (let j = i + 1; j < n; j++) { const d = D(i, j); Zp[i][j] = Zp[j][i] = C(Re, Xk * (Math.log(1 / d) + K)); }
  }
  const idx = cab.map((c) => PHASE_IDX[String(c.ph).toLowerCase()]);
  const kr = kron(Zp, p);
  const epsr = num(g.epsr, 2.3);
  let Yabc = null;
  if (+P.d > 0) {
    const den = Math.log(R / (P.d / 2)) - (1 / k) * Math.log((k * (s.d / 2)) / R);
    const y = (2 * Math.PI * f) * 2 * Math.PI * EPS0 * epsr / den * 1000; // S/km
    const Y = X.zeros(3);
    for (const i of idx) Y[i][i] = C(0, y);
    Yabc = Y;
  }
  return { Zabc: embed3(kr.Z, idx), tn: embedTn(kr.tn, idx), Yabc, phases: idx.map((i) => 'abc'[i]).join(''), idx, GMRcn, rcn, R };
}

// ---------------------------------------------------------------- simetrili bileşenler
/**
 * Pozitif / sıfır bileşen empedansından tam çaprazlanmış hat faz matrisi.
 * @param {{re, im}|{R, X}} Z1  @param {{re, im}|{R, X}} Z0  (Ω/km ya da Ω)
 * @param {string} phases  'abc' | 'ab' | 'a' …
 */
export function zabcFromSeq(Z1, Z0, phases = 'abc') {
  const z1 = toCx(Z1), z0 = toCx(Z0);
  const Zs = X.scale(X.add(X.scale(z1, 2), z0), 1 / 3), Zm = X.scale(X.sub(z0, z1), 1 / 3);
  const idx = phaseIdx(phases);
  const Z = X.zeros(3);
  for (const i of idx) for (const j of idx) Z[i][j] = i === j ? Zs : Zm;
  return Z;
}
/** Faz matrisi → simetrili bileşen matrisi Z012 = A⁻¹·Z_abc·A */
export function seqMatrix(Zabc) {
  const a = X.A, a2 = X.A2, one = C(1);
  const A = [[one, one, one], [one, a2, a], [one, a, a2]];
  const Ai = X.invert(A);
  return X.matMul(X.matMul(Ai, Zabc), A);
}
const toCx = (z) => (z && typeof z === 'object' ? ('re' in z || 'im' in z ? C(z.re, z.im) : C(z.R, z.X)) : C(+z || 0));

// ---------------------------------------------------------------- birim yardımcıları
/** Ω/km (ya da S/km) matrisi → Ω/mil */
export const perMile = (Z) => Z.map((r) => r.map((z) => X.scale(z, MILE / 1000)));
/** Ω/mil matrisi → Ω/km */
export const perKmFromMile = (Z) => Z.map((r) => r.map((z) => X.scale(z, 1000 / MILE)));
/** Matrisi uzunlukla çarp (Ω/km × km) */
export const scaleMat = (Z, k) => Z.map((r) => r.map((z) => X.scale(z, k)));

/**
 * Hat tanımından (src/net/model.js 'line' alanı) faz matrisi [Ω] ve şönt admitans [S] üretir.
 * @param {object} spec  {type: 'geometry'|'cn'|'seq'|'matrix', L (m), phases, …}
 *   geometry: overheadLine girdisi (spec.geom) · cn: concentricCable girdisi (spec.cn)
 *   seq: {R1, X1, R0, X0} Ω/km (+ isteğe bağlı B1 µS/km) · matrix: {Z: [[{re,im}]] Ω/km, Y?: S/km}
 * @returns {{Z: 3×3 Ω, Y: 3×3 S | null, tn, Z4?: 4×4 Ω, phases, note}}
 */
export function lineFromSpec(spec = {}, { f = 50 } = {}) {
  const L = num(spec.L, 0) / 1000; // km
  if (!(L > 0)) throw new Error(t('Hat uzunluğu yok'));
  const type = spec.type || 'seq';
  if (type === 'geometry') {
    const r = overheadLine({ f, ...spec.geom });
    return { Z: scaleMat(r.Zabc, L), Y: r.Yabc ? scaleMat(r.Yabc, L) : null, tn: r.tn, Z4: r.Z4 ? scaleMat(r.Z4, L) : null, phases: r.phases, note: t('Carson + Kron (havai hat)') };
  }
  if (type === 'cn') {
    const r = concentricCable({ f, ...spec.cn });
    return { Z: scaleMat(r.Zabc, L), Y: r.Yabc ? scaleMat(r.Yabc, L) : null, tn: r.tn, phases: r.phases, note: t('Carson + Kron (eş merkezli nötrlü kablo)') };
  }
  if (type === 'matrix') {
    const Zm = (spec.Z || []).map((r) => r.map(toCx));
    if (Zm.length !== 3 || Zm.some((r) => r.length !== 3)) throw new Error(t('Faz matrisi 3×3 olmalı'));
    const Ym = spec.Y ? spec.Y.map((r) => r.map(toCx)) : null;
    return { Z: scaleMat(Zm, L), Y: Ym ? scaleMat(Ym, L) : null, tn: null, phases: spec.phases || 'abc', note: t('kullanıcı faz matrisi') };
  }
  // seq
  const ph = spec.phases || 'abc';
  const Z = zabcFromSeq(C(num(spec.R1, 0), num(spec.X1, 0)), C(num(spec.R0, num(spec.R1, 0)), num(spec.X0, num(spec.X1, 0))), ph);
  let Y = null;
  if (num(spec.B1) > 0) { Y = X.zeros(3); for (const i of phaseIdx(ph)) Y[i][i] = C(0, spec.B1 * 1e-6); }
  return { Z: scaleMat(Z, L), Y: Y ? scaleMat(Y, L) : null, tn: null, phases: ph, note: t('simetrili bileşen (tam çaprazlanmış)') };
}
