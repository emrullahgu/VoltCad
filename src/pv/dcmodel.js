// GES verim motoru — FV modülü DC modelleri (Dalga 3, pvyield). Saf, DOM'suz. Belge: docs/features/pvyield.md
//
//  • PVWatts DC (Dobos 2014, NREL/TP-6A20-62641, "PVWatts Version 5 Manual", denklem 2 biçimi):
//      P = (E_eff / 1000) · P0 · [1 + γ · (Tc − 25)]
//  • Tek diyot (beş parametre) — De Soto, Klein, Beckman (2006), Solar Energy 80(1) 78-88:
//      I = IL − I0·[exp((V + I·Rs)/a) − 1] − (V + I·Rs)/Rsh ,  a = n·Ns·k·Tc/q
//    Işınım/sıcaklık çevirisi (De Soto denklemleri):
//      IL = S/Sref · [IL,ref + αsc·(Tc − Tref)] ;  a = a_ref · Tc/Tref ;  Rsh = Rsh,ref · Sref/S ;  Rs sabit
//      I0 = I0,ref · (Tc/Tref)³ · exp[Eg,ref/(k·Tref) − Eg/(k·Tc)] ;  Eg = Eg,ref·[1 + dEg/dT·(Tc − Tref)]
//      (Eg,ref = 1,121 eV, dEg/dT = −0,0002677 1/K — kristal Si için De Soto değerleri)
//    Çözüm: Lambert W açık biçimi (Jain & Kapoor 2004); MPP altın oran araması.
//    Parametreler (a) veri sayfasından (Isc, Voc, Imp, Vmp, αIsc, βVoc) beş denklemli sistemle (De Soto 2006 yaklaşımı;
//    Levenberg-Marquardt) ya da (b) PAN dosyasının tek diyot değerlerinden (RSerie, RShunt, Gamma, NCelS) kapalı biçimde
//    bulunur. pvlib-python (BSD-3-Clause) calcparams_desoto / singlediode / fit_desoto ile aynı bağıntılar.
// Bu modül hiçbir üreticinin parametre kütüphanesini içermez; değerler kullanıcının katalog / PAN verisidir.
import { parsePvObjects, decodePvText, pvNum } from './import-panond.js';
import { COEF_MIN } from './strings.js';

import { t, fmtNum } from '../i18n.js';
export const K_EV = 8.617333262e-5; // Boltzmann sabiti [eV/K]
export const T_REF = 298.15; // 25 °C [K]
export const EG_REF = 1.121; // eV
export const DEGDT = -0.0002677; // 1/K
export const PVWATTS_GAMMA_DEFAULT = -0.004; // 1/K (modül verisi yoksa)

const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };

// ------------------------------------------------------------------ PVWatts
/** PVWatts DC gücü [W]; gamma 1/K (ör. −0,004) */
export function pvwattsDc(Eeff, Tc, P0, gamma = PVWATTS_GAMMA_DEFAULT) {
  return (Eeff / 1000) * P0 * (1 + gamma * (Tc - 25));
}

// ------------------------------------------------------------------ Lambert W
/**
 * W(e^x) (Wright omega, gerçek dal): w + ln w = x. Newton yinelemesi soldan tekdüze yakınsar (g içbükey, artan).
 * Büyük x'te taşma olmadan çalışır (I(V), V(I) çözümleri için).
 */
export function lambertWexp(x) {
  if (Number.isNaN(x)) return NaN;
  if (x === Infinity) return Infinity;
  if (x < -40) return Math.exp(x);
  let w;
  if (x > 1) w = x - Math.log(x);
  else { const z = Math.exp(x); w = z / (1 + z); }
  for (let k = 0; k < 60; k++) {
    const d = ((w + Math.log(w) - x) * w) / (1 + w);
    w -= d;
    if (Math.abs(d) <= 1e-15 * Math.max(1, w)) break;
  }
  return w;
}
/** W0(z), z ≥ −1/e (yalnız z ≥ 0 için Wright omega yoluyla) */
export function lambertW(z) {
  if (z === 0) return 0;
  if (z > 0) return lambertWexp(Math.log(z));
  if (z < -1 / Math.E) return NaN;
  let w = -0.5; // Halley
  for (let k = 0; k < 60; k++) {
    const e = Math.exp(w), f = w * e - z;
    const d = f / (e * (w + 1) - ((w + 2) * f) / (2 * w + 2));
    w -= d;
    if (Math.abs(d) < 1e-15) break;
  }
  return w;
}

// ------------------------------------------------------------------ tek diyot çözümü
/** Akım I(V) [A] — p = {IL, I0, Rs, Rsh, a} */
export function iFromV(V, p) {
  const { IL, I0, Rs, Rsh, a } = p;
  if (!(IL > 0)) return 0;
  const G = Rsh > 0 && Number.isFinite(Rsh) ? 1 / Rsh : 0;
  if (!(Rs > 0)) return IL - I0 * Math.expm1(V / a) - V * G;
  const k = Rs * G + 1;
  const lnArg = Math.log((Rs * I0) / (a * k)) + (Rs * (IL + I0) + V) / (a * k);
  return (IL + I0 - V * G) / k - (a / Rs) * lambertWexp(lnArg);
}
/** Gerilim V(I) [V] */
export function vFromI(I, p) {
  const { IL, I0, Rs, Rsh, a } = p;
  if (!(IL > 0)) return 0;
  if (!(Rsh > 0) || !Number.isFinite(Rsh) || Rsh > 1e8) {
    const x = (IL + I0 - I) / I0;
    return x > 0 ? a * Math.log(x) - I * Rs : -I * Rs;
  }
  const lnArg = Math.log((I0 * Rsh) / a) + (Rsh * (IL + I0 - I)) / a;
  return (IL + I0 - I) * Rsh - I * Rs - a * lambertWexp(lnArg);
}

/**
 * Tek diyot eğrisinin karakteristik noktaları.
 * @returns {{isc, voc, imp, vmp, pmp}}
 */
export function singleDiode(p) {
  if (!(p.IL > 0)) return { isc: 0, voc: 0, imp: 0, vmp: 0, pmp: 0 };
  const voc = Math.max(0, vFromI(0, p));
  const isc = iFromV(0, p);
  // altın oran araması P(V) = V·I(V), [0, Voc]
  const g = (Math.sqrt(5) - 1) / 2;
  let lo = 0, hi = voc;
  let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
  let f1 = x1 * iFromV(x1, p), f2 = x2 * iFromV(x2, p);
  for (let k = 0; k < 80 && hi - lo > 1e-10 * Math.max(voc, 1e-6); k++) {
    if (f1 < f2) { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = x2 * iFromV(x2, p); }
    else { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = x1 * iFromV(x1, p); }
  }
  const vmp = (lo + hi) / 2, imp = iFromV(vmp, p);
  return { isc, voc, imp, vmp, pmp: vmp * imp };
}

/**
 * De Soto çevirisi: referans parametreleri → (S, Tc) koşulu.
 * @param {number} S etkin ışınım [W/m²] @param {number} Tc hücre sıcaklığı [°C]
 * @param {{IL_ref, I0_ref, Rs, Rsh_ref, a_ref, alpha_sc (A/K), EgRef?, dEgdT?}} r
 * @returns {{IL, I0, Rs, Rsh, a}}
 */
export function calcparamsDesoto(S, Tc, r, Sref = 1000) {
  const T = Tc + 273.15;
  const EgRef = r.EgRef ?? EG_REF, dEgdT = r.dEgdT ?? DEGDT;
  const Eg = EgRef * (1 + dEgdT * (T - T_REF));
  const a = (r.a_ref * T) / T_REF;
  const IL = S > 0 ? (S / Sref) * (r.IL_ref + r.alpha_sc * (T - T_REF)) : 0;
  const I0 = r.I0_ref * (T / T_REF) ** 3 * Math.exp(EgRef / (K_EV * T_REF) - Eg / (K_EV * T));
  const Rsh = S > 0 ? (r.Rsh_ref * Sref) / S : Infinity;
  return { IL, I0, Rs: r.Rs, Rsh, a };
}

// ------------------------------------------------------------------ küçük doğrusal cebir
function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}
/** Levenberg-Marquardt (sayısal Jacobian) — küçük sistemler için */
export function levmar(fun, x0, { maxIter = 300, tol = 1e-12 } = {}) {
  let x = x0.slice(), r = fun(x), cost = r.reduce((s, v) => s + v * v, 0), lam = 1e-3;
  const n = x.length;
  for (let it = 0; it < maxIter; it++) {
    if (!Number.isFinite(cost)) break;
    const J = r.map(() => new Array(n).fill(0));
    for (let j = 0; j < n; j++) {
      const h = 1e-7 * Math.max(1, Math.abs(x[j]));
      const xp = x.slice(); xp[j] += h;
      const rp = fun(xp);
      for (let i = 0; i < r.length; i++) J[i][j] = (rp[i] - r[i]) / h;
    }
    const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0)));
    const Jtr = Array.from({ length: n }, (_, a) => J.reduce((s, row, i) => s + row[a] * r[i], 0));
    let improved = false;
    for (let t = 0; t < 30; t++) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v * (1 + lam) + 1e-30 : v)));
      const d = solveLinear(A, Jtr.map((v) => -v));
      if (!d) { lam *= 10; continue; }
      const xn = x.map((v, i) => v + d[i]);
      const rn = fun(xn), cn = rn.reduce((s, v) => s + v * v, 0);
      if (Number.isFinite(cn) && cn < cost) { x = xn; r = rn; cost = cn; lam = Math.max(lam / 10, 1e-15); improved = true; break; }
      lam *= 10;
    }
    if (!improved || cost < tol * tol) break;
  }
  return { x, r, cost, maxRes: Math.max(...r.map(Math.abs)) };
}

// ------------------------------------------------------------------ parametre bulma
/**
 * Veri sayfasından De Soto referans parametreleri (beş denklem: kısa devre, açık devre, MPP, dP/dV = 0, Voc sıcaklık
 * katsayısı — T2 = Tref + 10 K noktasında). Bilinmeyenler logaritmik ölçekte (IL hariç) aranır.
 * @param {{Isc_A, Voc_V, Imp_A, Vmp_V, alphaIsc_pct, betaVoc_pct, cellsSeries?}} mod
 * @returns {{ok, params:{IL_ref, I0_ref, Rs, Rsh_ref, a_ref, alpha_sc, EgRef, dEgdT}, maxRes, n, Ns, notes:string[]}}
 */
export function fitDesoto(mod, hints = {}) {
  const Isc = numv(mod.Isc_A), Voc = numv(mod.Voc_V), Imp = numv(mod.Imp_A), Vmp = numv(mod.Vmp_V);
  const notes = [];
  if (!(Isc > 0 && Voc > 0 && Imp > 0 && Vmp > 0 && Imp < Isc && Vmp < Voc)) return { ok: false, params: null, notes: ['Isc, Voc, Imp, Vmp gerekli (Imp < Isc, Vmp < Voc)'], maxRes: Infinity };
  const aPct = numv(mod.alphaIsc_pct) ?? 0.05, bPct = numv(mod.betaVoc_pct) ?? -0.3;
  if (numv(mod.alphaIsc_pct) == null) notes.push(t('αIsc yok: 0,05 %/K kabul edildi'));
  if (numv(mod.betaVoc_pct) == null) notes.push(t('βVoc yok: −0,30 %/K kabul edildi'));
  const alpha_sc = (aPct / 100) * Isc, beta_voc = (bPct / 100) * Voc;
  const Ns = Math.max(1, Math.round(numv(mod.cellsSeries) ?? numv(hints.Ns) ?? Voc / 0.68));
  const Vth = K_EV * T_REF;
  const a0 = numv(hints.gamma) ? hints.gamma * Ns * Vth : 1.5 * Ns * Vth;
  const IL0 = Isc;
  const I00 = Isc * Math.exp(-Voc / a0);
  let Rs0 = numv(hints.Rs) ?? (a0 * Math.log1p((IL0 - Imp) / I00) - Vmp) / Imp;
  if (!(Rs0 > 1e-6)) Rs0 = 0.01 * (Vmp / Imp);
  const Rsh0 = numv(hints.Rsh) ?? 100 * (Voc / Isc);
  const dT = 10, T2 = T_REF + dT;
  const Eg2 = EG_REF * (1 + DEGDT * dT);
  const unpack = (x) => ({ IL: x[0], I0: Math.exp(x[1]), Rs: Math.exp(x[2]), Rsh: Math.exp(x[3]), a: Math.exp(x[4]) });
  const fun = (x) => {
    const { IL, I0, Rs, Rsh, a } = unpack(x);
    const vMp = Vmp + Imp * Rs, eMp = Math.exp(vMp / a);
    const r1 = IL - I0 * Math.expm1((Isc * Rs) / a) - (Isc * Rs) / Rsh - Isc;
    const r2 = IL - I0 * Math.expm1(Voc / a) - Voc / Rsh;
    const r3 = IL - I0 * (eMp - 1) - vMp / Rsh - Imp;
    const r4 = Imp - (Vmp * ((I0 / a) * eMp + 1 / Rsh)) / (1 + ((I0 * Rs) / a) * eMp + Rs / Rsh);
    const a2 = (a * T2) / T_REF, IL2 = IL + alpha_sc * dT, Voc2 = Voc + beta_voc * dT;
    const I02 = I0 * (T2 / T_REF) ** 3 * Math.exp(EG_REF / (K_EV * T_REF) - Eg2 / (K_EV * T2));
    const r5 = IL2 - I02 * Math.expm1(Voc2 / a2) - Voc2 / Rsh;
    return [r1 / Isc, r2 / Isc, r3 / Isc, r4 / Imp, r5 / Isc];
  };
  const sol = levmar(fun, [IL0, Math.log(I00), Math.log(Rs0), Math.log(Rsh0), Math.log(a0)]);
  const u = unpack(sol.x);
  const ok = sol.maxRes < 1e-6 && u.Rs < Voc / Isc && u.I0 > 0;
  if (!ok) notes.push(t('Tek diyot parametreleri yakınsamadı (en büyük artık {v}) — PVWatts modeli önerilir', { v: sol.maxRes.toExponential(2) }));
  const n = u.a / (Ns * Vth);
  if (ok && (n < 0.5 || n > 2.5)) notes.push(t('Diyot idealite çarpanı n = {n} olağan aralık dışında (hücre sayısı Ns = {Ns} denetlenmeli)', { n: fmtNum(n, 2), Ns }));
  return { ok, params: { IL_ref: u.IL, I0_ref: u.I0, Rs: u.Rs, Rsh_ref: u.Rsh, a_ref: u.a, alpha_sc, EgRef: EG_REF, dEgdT: DEGDT }, maxRes: sol.maxRes, n, Ns, notes };
}

/**
 * PAN tek diyot değerlerinden (Rs, Rsh, γ = idealite, Ns) De Soto referans parametreleri — IL ve I0 kısa devre ve açık
 * devre denklemlerinden kapalı biçimde:
 *   I0 = [Isc·(1 + Rs/Rsh) − Voc/Rsh] / [exp(Voc/a) − exp(Isc·Rs/a)] ;  IL = I0·[exp(Voc/a) − 1] + Voc/Rsh
 */
export function desotoFromDiode({ Isc, Voc, Rs, Rsh, gamma, Ns, alphaIsc_pct = 0.05 }) {
  const isc = numv(Isc), voc = numv(Voc), rs = numv(Rs) ?? 0, rsh = numv(Rsh), g = numv(gamma), ns = numv(Ns);
  if (!(isc > 0 && voc > 0 && rsh > 0 && g > 0 && ns > 0)) return { ok: false, params: null, notes: [t('PAN tek diyot verisi eksik (RShunt, Gamma, NCelS)')] };
  const a = g * ns * K_EV * T_REF;
  const I0 = (isc * (1 + rs / rsh) - voc / rsh) / (Math.exp(voc / a) - Math.exp((isc * rs) / a));
  const IL = I0 * Math.expm1(voc / a) + voc / rsh;
  const ok = I0 > 0 && IL > 0;
  return { ok, params: { IL_ref: IL, I0_ref: I0, Rs: rs, Rsh_ref: rsh, a_ref: a, alpha_sc: ((numv(alphaIsc_pct) ?? 0.05) / 100) * isc, EgRef: EG_REF, dEgdT: DEGDT }, n: g, Ns: ns, notes: ok ? [] : [t('PAN tek diyot değerleri tutarsız (I0 ≤ 0)')] };
}

/** PAN metninden tek diyot ipuçları: {Rs, Rsh, gamma, Ns, muGamma, Rsh0, RshExp} (bulunamayan null) */
export function panDiodeHints(data) {
  const text = decodePvText(data);
  const { root } = parsePvObjects(text);
  const g = (k) => pvNum(root?.props?.[k.toLowerCase()]);
  return { Rs: g('RSerie'), Rsh: g('RShunt'), gamma: g('Gamma'), Ns: g('NCelS'), muGamma: g('muGamma'), Rsh0: g('Rp_0'), RshExp: g('Rp_Exp') };
}

// ------------------------------------------------------------------ model fabrikası
/**
 * DC model nesnesi (modül başına).
 * @param {object} mod katalog "pv" kaydı (Pmax_W, Voc_V, Isc_A, Vmp_V, Imp_A, αIsc, βVoc, γPmp, cellsSeries …)
 * @param {{model?:'pvwatts'|'desoto', gamma?:number (1/K), diode?:{Rs,Rsh,gamma,Ns}|null}} o
 * @returns {{type, P0, kq, params, notes, at(S, Tc):{p, vmp, imp, voc, isc}, pAtV(S, Tc, V):number}}
 *   P0 = etiket gücü [W]; desoto'da STC model gücü etiket gücüne kq çarpanıyla eşitlenir.
 */
export function makeDcModel(mod = {}, o = {}) {
  const P0 = numv(mod.Pmax_W) ?? ((numv(mod.Vmp_V) ?? 0) * (numv(mod.Imp_A) ?? 0));
  if (!(P0 > 0)) throw new Error(t('Modül etiket gücü (Pmax) yok'));
  const notes = [];
  const type = String(o.model || 'pvwatts').toLowerCase();
  if (type === 'pvwatts') {
    const g = numv(o.gamma) ?? (numv(mod.gammaPmp_pct) != null ? mod.gammaPmp_pct / 100 : null);
    const gamma = g ?? PVWATTS_GAMMA_DEFAULT;
    // %/K değerinin (−0,37) 1/K alanına yazılması gücü 28 °C üstünde sıfırlar; artı işaret sıcakta güç artırır (STRING ile aynı alt sınır)
    if (!(gamma > -0.02 && gamma <= -COEF_MIN / 100)) throw new Error(t('Güç sıcaklık katsayısı γ = {v} 1/K ({p} %/K) olanaksız: eksi olmalı ve büyüklüğü 0,0005 ile 0,02 1/K arasında kalmalı (ör. −0,0037 1/K = −0,37 %/K)', { v: fmtNum(gamma, 6), p: fmtNum(gamma * 100, 4) }));
    if (g == null) notes.push(t('Güç sıcaklık katsayısı yok: γ = {v} %/K kabul edildi', { v: fmtNum(PVWATTS_GAMMA_DEFAULT * 100, 2) }));
    const vmp0 = numv(mod.Vmp_V), bv = (numv(mod.betaVmp_pct) ?? numv(mod.betaVoc_pct) ?? -0.3) / 100;
    return {
      type, P0, kq: 1, gamma, params: { gamma }, notes,
      at(S, Tc) { const p = S > 0 ? pvwattsDc(S, Tc, P0, gamma) : 0; return { p: Math.max(0, p), vmp: vmp0 ? vmp0 * (1 + bv * (Tc - 25)) : null, imp: null, voc: null, isc: null }; },
      pAtV: null,
    };
  }
  if (type !== 'desoto') throw new Error(`Bilinmeyen DC model: ${o.model}`);
  let fit = null;
  if (o.diode && numv(o.diode.Rsh) > 0 && numv(o.diode.gamma) > 0) {
    fit = desotoFromDiode({ Isc: mod.Isc_A, Voc: mod.Voc_V, Rs: o.diode.Rs, Rsh: o.diode.Rsh, gamma: o.diode.gamma, Ns: o.diode.Ns ?? mod.cellsSeries, alphaIsc_pct: mod.alphaIsc_pct });
    if (fit.ok) notes.push(t('Tek diyot parametreleri PAN değerlerinden (Rs, Rsh, γ) alındı'));
    else notes.push(...fit.notes);
  }
  if (!fit?.ok) fit = fitDesoto(mod, o.diode || {});
  notes.push(...(fit.notes || []));
  if (!fit.ok) throw new Error(t('Tek diyot modeli kurulamadı: {notes}', { notes: (fit.notes || []).join('; ') }));
  const r = fit.params;
  const stc = singleDiode(calcparamsDesoto(1000, 25, r));
  const kq = stc.pmp > 0 ? P0 / stc.pmp : 1;
  if (Math.abs(kq - 1) > 0.02) notes.push(t('Tek diyot modelinin STC gücü {pmp} W, etiket {P0} W — model etikete ölçeklendi (×{kq})', { pmp: fmtNum(stc.pmp, 1), P0: fmtNum(P0, 1), kq: fmtNum(kq, 3) }));
  return {
    type, P0, kq, params: r, n: fit.n, Ns: fit.Ns, stc, notes,
    at(S, Tc) {
      if (!(S > 0)) return { p: 0, vmp: 0, imp: 0, voc: 0, isc: 0 };
      const d = singleDiode(calcparamsDesoto(S, Tc, r));
      return { p: d.pmp * kq, vmp: d.vmp, imp: d.imp * kq, voc: d.voc, isc: d.isc };
    },
    pAtV(S, Tc, V) {
      if (!(S > 0)) return 0;
      const p = calcparamsDesoto(S, Tc, r);
      const i = iFromV(V, p);
      return i > 0 ? V * i * kq : 0;
    },
  };
}
