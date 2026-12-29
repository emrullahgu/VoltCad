// FV string (dizi) boyutlandırma — IEC 62548-1:2023 ve IEC 60364-7-712 esaslı (Dalga 2e-6). Saf mantık, DOM yok.
// Girdi: modül ve evirici verisi (katalog kaydının "pv" alanı: src/pv/schema.js), saha sıcaklıkları, seçenekler, düzen.
// Belge (formüller, kabuller, sınırlar): docs/features/pvstrings.md · Kurallar: src/rules/pv-strings.js · Arayüz: src/ext/pvstrings.js
//
// Bağıntılar (yeniden türetilmiş; standart metni çoğaltılmaz):
//   X(T)          = X_STC · [1 + c_X/100 · (T − 25 °C)]        (c_X: %/K sıcaklık katsayısı; X = Voc, Vmp, Isc)
//   T_hücre,min   = sahanın en düşük ortam sıcaklığı (şafakta ışınım varken hücre ≈ ortam; güvenli taraf)
//   T_hücre,maks  = T_ortam,maks + (NOCT − 20 °C) · G / 800 W/m²   (NOCT yoksa NMOT; ikisi de yoksa + 30 K kabulü)
//   Voc,maks      = Ns · Voc(T_hücre,min)  ≤  min(U_DC,maks evirici, U_sistem,maks modül)
//   N_maks        = floor(U_sınır / Voc(T_hücre,min));  N_min = ceil(U_MPPT,min / Vmp(T_hücre,maks))
//   Vmp penceresi : Ns · Vmp(T_hücre,maks) ≥ U_MPPT,min ve Ns · Vmp(T_hücre,min) ≤ U_MPPT,maks
//   ISC MAX       = K_I · ISC STC, K_I ≥ 1,25 (IEC 62548-1:2023 tanımı; ışınım ve sıcaklık artışını kapsar)
//   MPPT akımı    : Np · ISC MAX ≤ I_SC,maks,MPPT (evirici);  Np · Imp ≤ I_maks,MPPT (aşılırsa akım sınırlama/kırpma)
//   Ters akım     : (Np − 1) · ISC MAX > k · I_MOD_MAX_OCPR ise string aşırı akım koruması gerekir — Np PARALEL string
//                   sayısıdır (seri modül sayısı Ns DEĞİL). k = 1 (IEC 62548-1, varsayılan) ya da 1,35 (IEC 60364-7-712
//                   seçeneği; çarpan lisanslı metinden doğrulanmalı).
//   DC/AC oranı   = Σ(Ns · Np) · Pmax,STC / (n_evirici · P_AC,anma)
// Np burada aynı noktaya (MPPT girişi ya da birleştirme kutusu barası) paralel bağlanan string sayısıdır; farklı MPPT'ler
// arasında ters akım yolu olmadığı kabul edilir (bağımsız DC/DC girişleri). Ortak bara için design.parallelGroup verilir.
import { perMppt } from './schema.js';

import { t, tOut, N_, numLocale, fmtNum } from '../i18n.js';
import { birlesik, alanDenetimi } from '../karar.js';
/** Dayanaklar (madde numaraları lisanslı metinden doğrulanmalıdır; metin çoğaltılmaz) */
export const REFS = {
  std: t('IEC 62548-1:2023 (FV diziler — tasarım gereklilikleri; IEC 62548:2016 yerine)'),
  inst: t('IEC 60364-7-712:2017 (FV güç kaynağı sistemleri)'),
  voc: t('IEC 62548-1:2023 — DC gerilim sınırı: en düşük beklenen hücre sıcaklığında Voc (madde no. doğrulanmalı); IEC 60364-7-712 712.512.1.1'),
  iscmax: t('IEC 62548-1:2023 — ISC MAX = K_I · ISC STC, K_I ≥ 1,25 (madde no. doğrulanmalı)'),
  ocpr: t('IEC 62548-1:2023 string aşırı akım koruması ölçütü; IEC 60364-7-712:2017 712.433 (madde no. ve 1,35 çarpanı doğrulanmalı)'),
  mppt: t('Evirici veri sayfası: MPPT gerilim penceresi ve MPPT başına akım sınırları (IEC 62109-1 ürün güvenliği kapsamı)'),
  dcac: t('Tasarım tercihi (standart sınırı değildir): DC/AC oranı'),
};

export const DEFAULTS = Object.freeze({
  site: Object.freeze({ Tmin: -10, TambMax: 40, G: 1000, TcellMax: null, TcellMin: null }),
  // kI: null → modül kaydının K_I önerisi (pv.kI), o da yoksa KI_MIN; elle girilen değer kaydın önüne geçer
  opts: Object.freeze({ kI: null, revFactor: 1, dcacMin: 0.9, dcacMax: 1.3, targetRatio: 1.15, betaVocDefault: -0.3, dTcellDefault: 30 }),
});
export const KI_MIN = 1.25;
/** Fiziksel olarak anlamlı DC/AC oranı aralığı: dışı birim hatasıdır (W / kW), tasarım tercihi değildir */
export const DCAC_SANE = [0.1, 3];
/** Gerilim / güç sıcaklık katsayısının olabilir en küçük büyüklüğü [%/K]: altı birim hatasıdır (program ölçütü, standart değeri değildir) */
export const COEF_MIN = 0.05;
/** Pmax = Vmp · Imp tanımından izin verilen sapma (yuvarlama payı; üstü birim / yazım hatasıdır — program ölçütü) */
export const PMP_TOL = 0.2;
export const REV_FACTORS = [[1, 'IEC 62548-1: (Np − 1)·ISC MAX > I_MOD_MAX_OCPR'], [1.35, t('IEC 60364-7-712 seçeneği: > 1,35·I_MOD_MAX_OCPR')]];
/** Tipik gPV sigorta anma akımları [A] (IEC 60269-6 serisi; bilgi amaçlı, üretici yelpazesi farklı olabilir) */
export const GPV_RATINGS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 25, 30, 32, 35, 40, 50, 63];

const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const EPS = 1e-9;

/** Sıcaklık katsayısıyla düzeltme: X(T) = X·[1 + c/100·(T − 25)] */
export const atT = (x, coefPct, T) => x * (1 + (coefPct / 100) * (T - 25));

/**
 * Kullanılan sıcaklık katsayıları (%/K) ve kabul notları.
 * βVmp: veri varsa o; yoksa γPmp − αIsc (Pmp = Vmp·Imp → βVmp ≈ γPmp − αImp; αImp yerine αIsc, daha negatif → güvenli taraf);
 * o da yoksa βVoc.
 */
export function tempCoeffs(mod = {}, opts = {}) {
  const notes = [];
  let bVoc = fin(mod.betaVoc_pct);
  const vocAssumed = bVoc == null;
  if (vocAssumed) { bVoc = opts.betaVocDefault ?? DEFAULTS.opts.betaVocDefault; notes.push(t('βVoc verisi yok: {v} %/K kabul edildi', { v: fmtNum(bVoc, 4) })); }
  const aIsc = fin(mod.alphaIsc_pct) ?? 0;
  let bVmp = fin(mod.betaVmp_pct), bVmpSrc = 'veri';
  if (bVmp == null && fin(mod.gammaPmp_pct) != null) { bVmp = mod.gammaPmp_pct - Math.max(0, aIsc); bVmpSrc = 'γPmp − αIsc'; }
  const vmpAssumed = bVmp == null;
  if (vmpAssumed) { bVmp = bVoc; bVmpSrc = 'βVoc'; notes.push(t('βVmp ve γPmp yok: Vmp için βVoc kullanıldı')); }
  return { bVoc, bVmp, bVmpSrc, aIsc, notes, vocAssumed, vmpAssumed };
}

/**
 * Hücre sıcaklıkları: {Tmin, Tmax, basis, notes, minMissing, maxMissing}
 * minMissing / maxMissing: girilmemiş verinin adı (sayı gösterim için varsayılanla üretilir, ama onunla karar VERİLMEZ).
 */
export function cellTemps(mod = {}, site = {}, opts = {}) {
  const s = site || {};
  const notes = [];
  const Tgiven = numv(s.TcellMin) ?? numv(s.Tmin);
  const Tmin = Tgiven ?? DEFAULTS.site.Tmin;
  const minMissing = Tgiven == null ? t('en düşük ortam sıcaklığı') : null;
  if (minMissing) notes.push(t('En düşük ortam sıcaklığı girilmemiş: değerler {v} °C ile gösterildi, gerilim sınırları bununla onaylanmaz', { v: Tmin }));
  let maxMissing = null;
  let Tmax = numv(s.TcellMax), basis = t('elle');
  if (Tmax == null) {
    const Tg = numv(s.TambMax), Gg = numv(s.G);
    const Ta = Tg ?? DEFAULTS.site.TambMax, G = Gg > 0 ? Gg : 1000;
    if (Tg == null) { maxMissing = t('en yüksek ortam sıcaklığı'); notes.push(t('En yüksek ortam sıcaklığı girilmemiş: değerler {v} °C ile gösterildi, MPPT alt sınırı bununla onaylanmaz', { v: Ta })); }
    if ('G' in s && !(Gg > 0)) notes.push(t('Işınım girilmemiş: G = 1000 W/m² alındı'));
    const tn = (v) => (fin(v) > 20 ? v : null); // NOCT / NMOT 20 °C ortamda ölçülür: 20 °C ve altı olanaksızdır, girilmemiş sayılır
    const ref = tn(mod.NOCT_C) ?? tn(mod.NMOT_C);
    if (ref != null) { Tmax = Ta + ((ref - 20) * G) / 800; basis = tn(mod.NOCT_C) != null ? 'NOCT' : 'NMOT'; }
    else { const d = opts.dTcellDefault ?? DEFAULTS.opts.dTcellDefault; Tmax = Ta + d; basis = t('ortam + {d} K', { d }); maxMissing ??= t('modülün NOCT / NMOT değeri'); notes.push(t('NOCT/NMOT yok: en yüksek hücre sıcaklığı ortam + {d} K kabul edildi', { d })); }
  }
  return { Tmin, Tmax, basis, notes, minMissing, maxMissing };
}

/** Modülün T sıcaklığındaki Voc, Vmp, Isc değerleri */
export function moduleAt(mod, T, opts = {}) {
  const c = tempCoeffs(mod, opts);
  return { Voc: atT(mod.Voc_V, c.bVoc, T), Vmp: atT(mod.Vmp_V, c.bVmp, T), Isc: atT(mod.Isc_A, c.aIsc, T), T };
}

/** K_I (en az 1,25) ve ISC MAX = K_I · ISC STC. Öncelik: opts.kI (elle) → mod.kI (kayıt önerisi) → KI_MIN */
export function iscMax(mod = {}, opts = {}) {
  const manual = numv(opts.kI), rec = fin(mod.kI);
  const want = manual ?? rec ?? KI_MIN;
  const kI = Math.max(KI_MIN, want);
  return { kI, want, src: manual != null ? 'elle' : rec != null ? 'kayıt' : 'en az', raised: want < KI_MIN - EPS, Isc: (fin(mod.Isc_A) ?? 0) * kI };
}

/**
 * Seri / paralel sınırları (tek evirici tipi için).
 * @returns {{ok, errors, notes, T, coeffs, vocTmin, vocTmax, vmpTmin, vmpTmax, vLim, vLimBy, nMaxV, nMinMppt, nMaxMppt,
 *            nMinStart, nMin, nMax, iscMax, kI, npMax: number[], npBy: string}}
 */
export function stringLimits(mod = {}, inv = {}, site = {}, opts = {}) {
  const errors = [];
  for (const [k, l] of [['Voc_V', 'Voc'], ['Vmp_V', 'Vmp'], ['Isc_A', 'Isc'], ['Imp_A', 'Imp']]) if (!(mod[k] > 0)) errors.push(t('Modül {l} değeri eksik', { l }));
  for (const [k, l] of [['Vdc_max_V', t('en yüksek DC gerilimi')], ['Vmppt_min_V', t('MPPT alt sınırı')], ['Vmppt_max_V', t('MPPT üst sınırı')]]) if (!(inv[k] > 0)) errors.push(t('Evirici {l} eksik', { l }));
  // Olabilirlik sınırları (standart değeri değildir): büyüklük hatası sınırı etkisiz bırakır, MPPT sayısı ise dizi boyudur
  const big = [['VsysMax', mod.VsysMax_V, 1e4], ['Vdc_max', inv.Vdc_max_V, 1e4], ['Vmppt_max', inv.Vmppt_max_V, 1e4], ['nMppt', inv.nMppt, 1000],
    ...[['Imax_mppt', inv.Imax_mppt_A, 1e4], ['Isc_max_mppt', inv.Isc_max_mppt_A, 1e4], ['inputsPerMppt', inv.inputsPerMppt, 1000]].map(([l, v, m]) => [l, Array.isArray(v) ? Math.max(...v.map((x) => +x || 0)) : v, m])];
  for (const [l, v, max] of big) if (+v > max) errors.push(t('{v} olanaksız büyük — değeri ve birimini denetleyin', { v: `${l} = ${f1(+v, 0)}` }));
  const o = { ...DEFAULTS.opts, ...opts };
  const T = cellTemps(mod, site, o);
  const coeffs = tempCoeffs(mod, o);
  const notes = [...coeffs.notes, ...T.notes];
  // Sıcaklık arttıkça Voc, Vmp ve Pmp AZALIR (silisyum ve ince film): artı ya da 0 katsayı işaret hatasıdır, soğukta Voc'yi düşük gösterir
  for (const [k, l] of [['betaVoc_pct', 'βVoc'], ['betaVmp_pct', 'βVmp'], ['gammaPmp_pct', 'γPmp']]) if (fin(mod[k]) != null && mod[k] >= 0) errors.push(t('Modül {l} = {v} %/K: sıcaklık katsayısı eksi olmalı (veri sayfasındaki işareti denetleyin)', { l, v: f1(mod[k], 3) }));
  // %/K yerine 1/K girilmiş katsayı (−0,27 yerine −0,0027) soğuktaki Voc artışını yok eder
  for (const [k, l] of [['betaVoc_pct', 'βVoc'], ['betaVmp_pct', 'βVmp'], ['gammaPmp_pct', 'γPmp']]) if (mod[k] < 0 && mod[k] > -COEF_MIN) errors.push(t('Modül {l} = {v} %/K: olanaksız küçük — birimi (%/K) denetleyin', { l, v: f1(mod[k], 5) }));
  if (mod.Vmp_V >= mod.Voc_V) errors.push(t('Modül Vmp değeri Voc değerinden küçük olmalı'));
  if (mod.Imp_A > mod.Isc_A) errors.push(t('Modül Imp değeri Isc değerinden büyük olamaz'));
  if (T.Tmax > 150) errors.push(t('{v} olanaksız büyük — değeri ve birimini denetleyin', { v: `Tcell = ${f1(T.Tmax, 0)} °C` }));
  if (T.Tmax <= T.Tmin) errors.push(t('En yüksek hücre sıcaklığı en düşükten büyük olmalı'));
  if (errors.length) return { ok: false, errors, notes };
  const cold = moduleAt(mod, T.Tmin, o), hot = moduleAt(mod, T.Tmax, o);
  const vModMax = mod.VsysMax_V > 0 ? fin(mod.VsysMax_V) : null;
  const vLim = Math.min(inv.Vdc_max_V, vModMax ?? Infinity);
  const vLimBy = vModMax != null && vModMax < inv.Vdc_max_V ? t('modül') : t('evirici');
  if (vModMax == null) notes.push(t('Modül en yüksek sistem gerilimi yok: yalnız evirici sınırı kullanıldı'));
  const nMaxV = Math.floor(vLim / cold.Voc + EPS);
  const nMinMppt = Math.ceil(inv.Vmppt_min_V / hot.Vmp - EPS);
  const nMaxMppt = Math.floor(inv.Vmppt_max_V / cold.Vmp + EPS);
  const nMinStart = inv.Vstart_V > 0 ? Math.ceil(inv.Vstart_V / hot.Voc - EPS) : 1;
  const nMin = Math.max(1, nMinMppt, nMinStart);
  const nMax = Math.min(nMaxV, nMaxMppt);
  const isc = iscMax(mod, o);
  if (isc.raised) notes.push(t('K_I en az {v} alınır (girilen değer yükseltildi)', { v: fmtNum(KI_MIN, 4) }));
  const nM = Math.max(1, inv.nMppt || 1);
  const npMax = [];
  let npBy = 'Isc';
  for (let i = 0; i < nM; i++) {
    const iscLim = perMppt(inv.Isc_max_mppt_A, i), imLim = perMppt(inv.Imax_mppt_A, i), inputs = perMppt(inv.inputsPerMppt, i);
    let n = Infinity;
    if (iscLim > 0) n = Math.floor(iscLim / isc.Isc + EPS);
    else if (imLim > 0) { n = Math.floor(imLim / isc.Isc + EPS); npBy = t('Imaks (Isc sınırı yok)'); }
    else npBy = t('bilinmiyor');
    if (inputs > 0) n = Math.min(n, inputs);
    npMax.push(Number.isFinite(n) ? n : null);
  }
  return {
    ok: true, errors: [], notes, T, coeffs, vocTmin: cold.Voc, vocTmax: hot.Voc, vmpTmin: cold.Vmp, vmpTmax: hot.Vmp,
    vLim, vLimBy, nMaxV, nMinMppt, nMaxMppt, nMinStart, nMin, nMax, iscMax: isc.Isc, kI: isc.kI, kIWant: isc.want, kISrc: isc.src, kIRaised: isc.raised, npMax, npBy,
  };
}

/**
 * Ters akım denetimi.
 * @param {object} mod modül verisi
 * @param {number} np aynı noktaya paralel string sayısı
 * @param {number} iscMaxA ISC MAX [A]
 * @param {number} factor 1 (IEC 62548-1) ya da 1,35
 * @returns {{required: boolean|null, Irev, limit, fuseLo, fuseHi, fuseOptions: number[], cableI}}
 */
export function reverseCurrent(mod = {}, np = 1, iscMaxA = 0, factor = 1) {
  const Irev = Math.max(0, np - 1) * iscMaxA;
  const ocpr = fin(mod.ImaxOCPR_A);
  const limit = ocpr != null ? factor * ocpr : null;
  const required = np <= 1 ? false : limit == null ? null : Irev > limit + EPS;
  // gösterge anma aralığı (ikincil kaynaklar; 2e-7 DC koruma birimi ayrıntılandırır): 1,5·Isc < In < 2,4·Isc, In ≤ I_MOD_MAX_OCPR
  const isc = fin(mod.Isc_A) ?? 0;
  const fuseLo = 1.5 * isc, fuseHi = Math.min(2.4 * isc, ocpr ?? Infinity);
  const fuseOptions = GPV_RATINGS.filter((x) => x > fuseLo + EPS && x < 2.4 * isc - EPS && (ocpr == null || x <= ocpr + EPS));
  return { required, Irev, limit, ocpr, fuseLo, fuseHi, fuseOptions, cableI: Irev };
}

/** Evirici verimi [%]: verim eğrisinde doğrusal ara değer (Pdc W); eğri yoksa Avrupa / en yüksek verim */
export function etaAt(inv = {}, Pdc) {
  const c = Array.isArray(inv.effCurve) ? inv.effCurve : [];
  if (c.length >= 2 && Pdc > 0) {
    if (Pdc <= c[0][0]) return c[0][1];
    for (let i = 1; i < c.length; i++) {
      if (Pdc <= c[i][0]) { const [x0, y0] = c[i - 1], [x1, y1] = c[i]; return y0 + ((y1 - y0) * (Pdc - x0)) / (x1 - x0 || 1); }
    }
    return c[c.length - 1][1];
  }
  return fin(inv.eta_euro_pct) ?? fin(inv.eta_max_pct) ?? null;
}

/**
 * Tasarım kaydını kanonik biçime getirir (kopya). Düzen:
 *   config.mppts: [{ns, np}] (MPPT başına) — yoksa config.ns + config.np (sayı ya da MPPT başına dizi) ve config.mpptsUsed.
 */
export function normalizeDesign(d = {}) {
  const site = { ...DEFAULTS.site };
  for (const k of Object.keys(site)) { const v = numv(d.site?.[k]); if (v != null) site[k] = v; else if (k !== 'G') site[k] = null; } // boş / verilmemiş sıcaklık boş kalır: varsayılanla karar verilmez
  const opts = { ...DEFAULTS.opts };
  for (const k of Object.keys(opts)) { const v = numv(d.opts?.[k]); if (v != null) opts[k] = v; }
  if (!(opts.revFactor > 0 && opts.revFactor <= 1.35)) opts.revFactor = DEFAULTS.opts.revFactor; // 1 ya da 1,35; büyük çarpan koruma gereksinimini gizlerdi
  const inv = d.inverter || {};
  const nM = Math.max(1, Math.min(1000, Math.round(inv.nMppt || 1))); // üst sınır: stringLimits hatası yazar
  const c = d.config || {};
  let mppts;
  if (Array.isArray(c.mppts) && c.mppts.length) {
    mppts = c.mppts.map((m) => ({ ns: Math.max(0, Math.round(numv(m?.ns) ?? numv(c.ns) ?? 0)), np: Math.max(0, Math.round(numv(m?.np) ?? 0)) }));
  } else {
    const used = Math.max(1, Math.min(1000, Math.round(numv(c.mpptsUsed) ?? nM)));
    const ns = Math.max(0, Math.round(numv(c.ns) ?? 0));
    mppts = Array.from({ length: used }, (_, i) => ({ ns, np: Math.max(0, Math.round(numv(Array.isArray(c.np) ? c.np[Math.min(i, c.np.length - 1)] : c.np) ?? (c.np === null || c.np === '' ? 0 : 1))) })); // boşaltılan Np 1 sayılmaz
  }
  const nInv = Math.max(1, Math.round(numv(c.nInv) ?? 1));
  const pg = numv(d.parallelGroup);
  return {
    id: String(d.id || 'fv-1'), name: String(d.name || t('FV dizi tasarımı')),
    moduleId: d.moduleId ?? null, inverterId: d.inverterId ?? null, ...(d.moduleLabel ? { moduleLabel: String(d.moduleLabel) } : {}), ...(d.inverterLabel ? { inverterLabel: String(d.inverterLabel) } : {}),
    module: d.module || {}, inverter: inv, site, opts,
    config: { mppts, nInv },
    stringFuse: !!d.stringFuse, parallelGroup: pg != null && pg >= 1 ? Math.round(pg) : null,
    report: !!d.report,
  };
}

const f1 = (v, d = 1) => (v == null || v === '' || !Number.isFinite(v) ? '—' : (+v.toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));

/**
 * Tasarımı denetler.
 * @param {object} design normalizeDesign girdisi
 * @returns {{ok: boolean|null, missing: string[], errors: string[], checks: {code, ok: boolean|null, severity, mppt, value, limit, unit, message, clause}[],
 *            limits, totals: {modules, strings, Pdc_W, Pac_W, ratio, eta, perInv: {modules, Pdc_W}}, rev: object[], notes: string[], design}}
 */
export function checkDesign(design = {}) {
  const d = normalizeDesign(design);
  const mod = d.module, inv = d.inverter, o = d.opts;
  const L = stringLimits(mod, inv, d.site, o);
  if (!L.ok) return { ok: false, errors: L.errors, checks: [], limits: L, totals: null, rev: [], notes: L.notes || [], design: d };
  if (mod.Pmax_W > 0 && mod.Vmp_V > 0 && mod.Imp_A > 0 && Math.abs((mod.Vmp_V * mod.Imp_A) / mod.Pmax_W - 1) > PMP_TOL) return { ok: false, errors: [t('Modül verisi bağdaşmıyor: Vmp · Imp = {v} W, Pmax = {v2} W — değerleri ve birimlerini denetleyin', { v: f1(mod.Vmp_V * mod.Imp_A, 2), v2: f1(mod.Pmax_W, 2) })], checks: [], limits: L, totals: null, rev: [], notes: L.notes, design: d };
  const checks = [];
  const add = (code, ok, severity, mppt, value, limit, unit, message, clause) => checks.push({ code, ok, severity: ok === true ? 'ok' : ok === null ? 'unchecked' : severity, mppt, value, limit, unit, message, clause });
  const isc = L.iscMax;
  const nM = Math.max(1, inv.nMppt || 1);
  // Gerilim / sıcaklık denetimi: girdi eksikse varsayılanla "uygun" denmez. STC'de (25 °C) bile sağlanmayan sınır (soğukta gerilim
  // daha yüksek, sıcakta daha düşüktür) kesin uygunsuzdur; gerisi kontrol edilemedi.
  const missing = new Set();
  const G = limitGaps(L);
  const gate = (names, ok, okStc) => { if (!names.length) return ok; for (const n of names) missing.add(n); return okStc ? null : false; };
  const gap = (names, ok) => (ok === null ? t(' — kontrol edilemedi: {v} girilmemiş', { v: names.join(', ') }) : '');
  const used = d.config.mppts.filter((m) => m.np > 0 && m.ns > 0);
  if (!used.length) return { ok: false, errors: [t('En az bir MPPT girişinde string (Ns ≥ 1, Np ≥ 1) olmalı')], checks: [], limits: L, totals: null, rev: [], notes: L.notes, design: d };
  // kapatılmış (Np = 0) MPPT kullanılmıyordur; ancak kullanılan en son satır evirici girişlerinin içinde kalmalıdır
  const lastUsed = d.config.mppts.findLastIndex((m) => m.np > 0 && m.ns > 0) + 1, nUsed = lastUsed <= nM ? used.length : lastUsed;
  if (!(inv.nMppt > 0) && lastUsed > 1) missing.add(t('evirici MPPT sayısı'));
  add('PV.MPPT', !(inv.nMppt > 0) && lastUsed > 1 ? null : lastUsed <= nM, 'error', null, nUsed, nM, '',
    t('Kullanılan MPPT sayısı {length}, eviricide {nM} MPPT var', { length: nUsed, nM: !(inv.nMppt > 0) && lastUsed > 1 ? '—' : nM }), REFS.mppt);
  // yarım doldurulmuş MPPT satırı "kullanılmıyor" sayılıp atlanmaz (Np = 0 açıkça yazılmışsa kullanılmıyordur)
  (Array.isArray(design.config?.mppts) ? design.config.mppts : []).forEach((m, i) => {
    const ns = numv(m?.ns) ?? numv(design.config.ns), np = numv(m?.np);
    const lack = np > 0 && !(ns > 0) ? t('seri modül sayısı (Ns)') : ns > 0 && (np == null || np < 0) ? t('paralel string sayısı (Np)') : null;
    if (!lack) return;
    missing.add(`MPPT ${i + 1} ${lack}`);
    add('PV.MPPT', null, 'unchecked', i, null, null, '', t('MPPT {n} kontrol edilemedi: {v} girilmemiş (kullanılmıyorsa Np = 0 yazın)', { n: i + 1, v: lack }), REFS.mppt);
  });
  if ([null, ''].includes(design.config?.nInv) || numv(design.config?.nInv) <= 0 && design.config?.nInv !== undefined) {
    missing.add(t('evirici sayısı'));
    add('PV.DCAC', null, 'unchecked', null, null, null, '', t('Evirici sayısı girilmemiş: toplam güç ve akımlar 1 evirici için hesaplandı, onaylanmadı'), REFS.dcac);
  }
  // yazılmış ama kullanılamayan değer "otomatik" sayılıp onaylanmaz
  const ISTEGE = { bos: true }, girdi = (code, a, clause) => alanDenetimi([a]).forEach((m) => { missing.add(a[1]); add(code, null, 'unchecked', null, null, null, '', m, clause); });
  girdi('PV.REV', [design.parallelGroup, t('Ortak bara paralel string sayısı'), 1, 1e4, ISTEGE], REFS.mppt);
  if (!Array.isArray(design.config?.mppts) || !design.config.mppts.length) girdi('PV.MPPT', [design.config?.mpptsUsed, t('Kullanılan MPPT'), 1, 1000, ISTEGE], REFS.mppt);
  // kesirli adet yuvarlanıp onaylanmaz
  const C = design.config || {}, satir = Array.isArray(C.mppts) && C.mppts.length ? C.mppts : null;
  for (const [v, ad] of [...(satir ? satir.flatMap((m, i) => [[m?.ns, `MPPT ${i + 1} Ns`], [m?.np, `MPPT ${i + 1} Np`]]) : [[C.ns, t('Seri modül Ns')], ...[C.np].flat().map((v) => [v, t('MPPT başına paralel string Np')]), [C.mpptsUsed, t('Kullanılan MPPT')]]), [C.nInv, t('Evirici sayısı')], [design.parallelGroup, t('Ortak bara paralel string sayısı')]]) {
    if (numv(v) == null || Number.isInteger(numv(v))) continue;
    missing.add(ad); add('PV.MPPT', null, 'unchecked', null, null, null, '', t('{alan}: tam sayı olmalı (girilen "{v}")', { alan: ad, v: String(v) }), REFS.mppt);
  }
  if (numv(C.nInv) > 1) girdi('PV.DCAC', [C.nInv, t('Evirici sayısı'), 1, 1e5, ISTEGE], REFS.dcac);
  girdi('PV.DCAC', [design.opts?.dcacMin, t('DC/AC oranı alt / üst'), 0, 10, { acik: true }], REFS.dcac); girdi('PV.DCAC', [design.opts?.dcacMax, t('DC/AC oranı alt / üst'), 0, 10, { acik: true }], REFS.dcac);
  const rev = [];
  d.config.mppts.forEach((m, i) => {
    if (!(m.np > 0 && m.ns > 0)) return;
    const tag = nM > 1 || d.config.mppts.length > 1 ? `MPPT ${i + 1}: ` : '';
    const vocMax = m.ns * L.vocTmin;
    const vocStc = m.ns * mod.Voc_V, vmpStc = m.ns * mod.Vmp_V;
    const okInv = gate(G.voc, vocMax <= inv.Vdc_max_V + EPS, vocStc <= inv.Vdc_max_V + EPS);
    add('PV.VOC.INV', okInv, 'error', i, vocMax, inv.Vdc_max_V, 'V',
      t('{tag}Voc,maks = {ns} × {voc} V = {vocMax} V (T = {T} °C) {op} evirici {Vdc} V', { tag, ns: m.ns, voc: f1(L.vocTmin, 2), vocMax: f1(vocMax), T: f1(L.T.Tmin), op: vocMax <= inv.Vdc_max_V + EPS ? '≤' : '>', Vdc: f1(inv.Vdc_max_V, 0) }) + gap(G.voc, okInv), REFS.voc);
    const okMod = mod.VsysMax_V > 0 ? gate(G.voc, vocMax <= mod.VsysMax_V + EPS, vocStc <= mod.VsysMax_V + EPS) : null;
    if (mod.VsysMax_V > 0) add('PV.VOC.MOD', okMod, 'error', i, vocMax, mod.VsysMax_V, 'V',
      t('{tag}Voc,maks = {vocMax} V {v} modül en yüksek sistem gerilimi {VsysMax_V} V', { tag, vocMax: f1(vocMax), v: vocMax <= mod.VsysMax_V + EPS ? '≤' : '>', VsysMax_V: f1(mod.VsysMax_V, 0) }) + gap(G.voc, okMod), REFS.voc);
    else missing.add(t('modül en yüksek sistem gerilimi (VsysMax)')) && add('PV.VOC.MOD', null, 'unchecked', i, vocMax, null, 'V', t('{tag}Modül en yüksek sistem gerilimi (VsysMax) yok — Voc,maks = {vocMax} V modül sınırıyla kontrol edilemedi', { tag, vocMax: f1(vocMax) }), REFS.voc);
    const vmpHot = m.ns * L.vmpTmax, vmpCold = m.ns * L.vmpTmin;
    const okLo = gate(G.hot, vmpHot >= inv.Vmppt_min_V - EPS, vmpStc >= inv.Vmppt_min_V - EPS), okHi = gate(G.cold, vmpCold <= inv.Vmppt_max_V + EPS, vmpStc <= inv.Vmppt_max_V + EPS);
    add('PV.VMP.MIN', okLo, 'warning', i, vmpHot, inv.Vmppt_min_V, 'V',
      t('{tag}Vmp({Tmax} °C) = {ns} × {vmpTmax} V = {vmpHot} V {v} MPPT alt sınırı {Vmppt_min_V} V', { tag, Tmax: f1(L.T.Tmax), ns: m.ns, vmpTmax: f1(L.vmpTmax, 2), vmpHot: f1(vmpHot), v: vmpHot >= inv.Vmppt_min_V - EPS ? '≥' : '<', Vmppt_min_V: f1(inv.Vmppt_min_V, 0) }) + gap(G.hot, okLo), REFS.mppt);
    add('PV.VMP.MAX', okHi, 'warning', i, vmpCold, inv.Vmppt_max_V, 'V',
      t('{tag}Vmp({Tmin} °C) = {vmpCold} V {v} MPPT üst sınırı {Vmppt_max_V} V', { tag, Tmin: f1(L.T.Tmin), vmpCold: f1(vmpCold), v: vmpCold <= inv.Vmppt_max_V + EPS ? '≤' : '>', Vmppt_max_V: f1(inv.Vmppt_max_V, 0) }) + gap(G.cold, okHi), REFS.mppt);
    if (inv.Vstart_V > 0) {
      const vs = m.ns * L.vocTmax;
      const okS = gate(G.start, vs >= inv.Vstart_V - EPS, vocStc >= inv.Vstart_V - EPS);
      add('PV.VSTART', okS, 'info', i, vs, inv.Vstart_V, 'V', t('{tag}Voc({Tmax} °C) = {vs} V {v} başlama gerilimi {Vstart_V} V', { tag, Tmax: f1(L.T.Tmax), vs: f1(vs), v: vs >= inv.Vstart_V - EPS ? '≥' : '<', Vstart_V: f1(inv.Vstart_V, 0) }) + gap(G.start, okS), REFS.mppt);
    }
    const iscLim = perMppt(inv.Isc_max_mppt_A, i), imLim = perMppt(inv.Imax_mppt_A, i), inputs = perMppt(inv.inputsPerMppt, i);
    const iTot = m.np * isc;
    if (iscLim > 0) add('PV.ISC', iTot <= iscLim + EPS, 'error', i, iTot, iscLim, 'A',
      t('{tag}Np · ISC MAX = {np} × {isc} A = {iTot} A {v} MPPT kısa devre akımı sınırı {iscLim} A (K_I = {kI})', { tag, np: m.np, isc: f1(isc, 2), iTot: f1(iTot, 2), v: iTot <= iscLim + EPS ? '≤' : '>', iscLim: f1(iscLim, 1), kI: f1(L.kI, 2) }), REFS.iscmax);
    // Isc sınırı yoksa en büyük giriş akımı güvenli taraftadır: altında kalan uygun, üstündeki (sınır bilinmediği için) belirsizdir
    else if (imLim > 0) add('PV.ISC', iTot <= imLim + EPS ? true : (missing.add(t('evirici MPPT kısa devre akımı sınırı')), null), 'warning', i, iTot, imLim, 'A',
      t('{tag}Evirici MPPT kısa devre akımı sınırı yok; Np · ISC MAX = {iTot} A {v} en büyük giriş akımı {imLim} A (yaklaşık denetim)', { tag, iTot: f1(iTot, 2), v: iTot <= imLim + EPS ? '≤' : '>', imLim: f1(imLim, 1) }), REFS.iscmax);
    else missing.add(t('evirici MPPT akım sınırları')) && add('PV.ISC', null, 'unchecked', i, iTot, null, 'A', t('{tag}Evirici MPPT akım sınırları yok — Np · ISC MAX = {iTot} A kontrol edilemedi', { tag, iTot: f1(iTot, 2) }), REFS.iscmax);
    if (imLim > 0) {
      const iop = m.np * mod.Imp_A;
      add('PV.IMP', iop <= imLim + EPS, 'warning', i, iop, imLim, 'A',
        t('{tag}Np · Imp = {np} × {Imp_A} A = {iop} A {v} MPPT en büyük giriş akımı {imLim} A{v2}', { tag, np: m.np, Imp_A: f1(mod.Imp_A, 2), iop: f1(iop, 2), v: iop <= imLim + EPS ? '≤' : '>', imLim: f1(imLim, 1), v2: iop > imLim + EPS ? t(' (evirici akımı sınırlar: verim kaybı)') : '' }), REFS.mppt);
    } else missing.add(t('evirici MPPT en büyük giriş akımı')) && add('PV.IMP', null, 'unchecked', i, m.np * mod.Imp_A, null, 'A', t('{tag}Evirici MPPT en büyük giriş akımı yok — Np · Imp = {iop} A kontrol edilemedi', { tag, iop: f1(m.np * mod.Imp_A, 2) }), REFS.mppt);
    if (inputs > 0) add('PV.INPUTS', m.np <= inputs, 'error', i, m.np, inputs, '', t('{tag}{np} string, MPPT başına {inputs} giriş{v}', { tag, np: m.np, inputs, v: m.np > inputs ? t(' — harici birleştirme (Y bağlantı / kutu) gerekir') : '' }), REFS.mppt);
    else missing.add(t('evirici MPPT başına giriş sayısı')) && add('PV.INPUTS', null, 'unchecked', i, m.np, null, '', t('{tag}MPPT başına giriş sayısı bilinmiyor — {np} string kontrol edilemedi', { tag, np: m.np }), REFS.mppt);
    // ters akım: aynı noktaya paralel string sayısı (MPPT başına ya da ortak bara)
    const ng = Math.max(m.np, d.parallelGroup ?? 0); // aynı MPPT'deki stringler zaten paraleldir: ortak bara sayısı Np'den küçük olamaz
    const r = reverseCurrent(mod, ng, isc, o.revFactor);
    rev.push({ mppt: i, np: ng, ...r });
    if (ng <= 1) add('PV.REV', true, 'info', i, 0, r.limit, 'A', t('{tag}Tek string: ters akım yok', { tag }), REFS.ocpr);
    else if (r.required == null) missing.add(t('modülün seri sigorta değeri (I_MOD_MAX_OCPR)')) && add('PV.REV', null, 'unchecked', i, r.Irev, null, 'A',
      t('{tag}(Np − 1) · ISC MAX = ({ng} − 1) × {isc} A = {Irev} A; modülün seri sigorta değeri (I_MOD_MAX_OCPR) yok — string koruma gereksinimi belirlenemedi', { tag, ng, isc: f1(isc, 2), Irev: f1(r.Irev, 2) }), REFS.ocpr);
    else if (!r.required) add('PV.REV', true, 'info', i, r.Irev, r.limit, 'A',
      t('{tag}(Np − 1) · ISC MAX = {Irev} A ≤ {v}I_MOD_MAX_OCPR {ocpr} A: string aşırı akım koruması gerekmez', { tag, Irev: f1(r.Irev, 2), v: o.revFactor !== 1 ? f1(o.revFactor, 2) + ' × ' : '', ocpr: f1(r.ocpr, 0) }), REFS.ocpr);
    else {
      const range = r.fuseOptions.length ? t('gösterge gPV aralığı {fuseLo}…{fuseHi} A (ör. {fuseOptions} A)', { fuseLo: f1(r.fuseLo, 1), fuseHi: f1(r.fuseHi, 1), fuseOptions: r.fuseOptions.join(', ') }) : t('gösterge aralıkta ({fuseLo}…{fuseHi} A) standart gPV değeri yok — veri sayfasını denetleyin', { fuseLo: f1(r.fuseLo, 1), fuseHi: f1(r.fuseHi, 1) });
      add('PV.REV', d.stringFuse ? true : false, 'error', i, r.Irev, r.limit, 'A',
        t('{tag}(Np − 1) · ISC MAX = ({ng} − 1) × {isc} A = {Irev} A > {v}I_MOD_MAX_OCPR {ocpr} A: string aşırı akım koruması gerekli{v2}; {range}', { tag, ng, isc: f1(isc, 2), Irev: f1(r.Irev, 2), v: o.revFactor !== 1 ? f1(o.revFactor, 2) + ' × ' : '', ocpr: f1(r.ocpr, 0), v2: d.stringFuse ? t(' (tasarımda var)') : t(' — tasarımda yok'), range }), REFS.ocpr);
    }
  });
  if (L.kIRaised) add('PV.KI', false, 'warning', null, L.kIWant, KI_MIN, '', t('K_I = {kIWant} {v}; en az {KI_MIN} alındı', { kIWant: f1(L.kIWant, 2), v: L.kISrc === 'kayıt' ? t('modül kaydında') : t('girildi'), KI_MIN: f1(KI_MIN, 2) }), REFS.iscmax);
  // toplamlar
  const perInvModules = used.reduce((s, m) => s + m.ns * m.np, 0);
  const strings = used.reduce((s, m) => s + m.np, 0) * d.config.nInv;
  const modules = perInvModules * d.config.nInv;
  const hasP = mod.Pmax_W > 0, hasPac = inv.Pac_nom_W > 0;
  const Pdc = hasP ? modules * mod.Pmax_W : null, PdcInv = hasP ? perInvModules * mod.Pmax_W : null;
  const Pac = hasPac ? inv.Pac_nom_W * d.config.nInv : null;
  const ratio = hasP && hasPac ? Pdc / Pac : null;
  if (ratio == null) {
    const n = [!hasP && t('modül gücü (Pmax)'), !hasPac && t('evirici AC gücü (Pac)')].filter(Boolean);
    for (const x of n) missing.add(x);
    add('PV.DCAC', null, 'unchecked', null, null, null, '', t('DC/AC oranı kontrol edilemedi: {v} girilmemiş', { v: n.join(', ') }), REFS.dcac);
  }
  if (ratio != null) {
    const hi = ratio > o.dcacMax + EPS, lo = ratio < o.dcacMin - EPS;
    // tasarım tercihi değil, olanaksız büyüklük: neredeyse her zaman W / kW karışıklığıdır
    const absurd = ratio > DCAC_SANE[1] || ratio < DCAC_SANE[0];
    if (absurd) add('PV.DCAC', false, 'error', null, ratio, ratio > 1 ? DCAC_SANE[1] : DCAC_SANE[0], '', t('DC/AC oranı = {v} kWp / {v2} kW = {ratio}: olanaksız — modül ya da evirici gücünün birimini (W / kW) denetleyin', { v: f1(Pdc / 1000, 2), v2: f1(Pac / 1000, 2), ratio: f1(ratio, 3) }), REFS.dcac);
    else add('PV.DCAC', hi ? false : lo ? false : true, hi ? 'warning' : 'info', null, ratio, hi ? o.dcacMax : o.dcacMin, '',
      t('DC/AC oranı = {v} kWp / {v2} kW = {ratio}{v3}', { v: f1(Pdc / 1000, 2), v2: f1(Pac / 1000, 2), ratio: f1(ratio, 2), v3: hi ? t(' > {dcacMax} (kırpma kaybı artar)', { dcacMax: f1(o.dcacMax, 2) }) : lo ? t(' < {dcacMin} (evirici az yüklü)', { dcacMin: f1(o.dcacMin, 2) }) : t(' (hedef aralık {dcacMin}…{dcacMax})', { dcacMin: f1(o.dcacMin, 2), dcacMax: f1(o.dcacMax, 2) }) }), REFS.dcac);
  }
  if (inv.Pdc_max_W > 0 && !hasP) add('PV.PDC', null, 'unchecked', null, null, inv.Pdc_max_W, 'W', t('Evirici başına DC güç kontrol edilemedi: {v} girilmemiş', { v: t('modül gücü (Pmax)') }), REFS.mppt);
  else if (inv.Pdc_max_W > 0) add('PV.PDC', PdcInv <= inv.Pdc_max_W + EPS, 'warning', null, PdcInv, inv.Pdc_max_W, 'W',
    t('Evirici başına DC güç {v} kWp {v2} en büyük DC güç {v3} kW', { v: f1(PdcInv / 1000, 2), v2: PdcInv <= inv.Pdc_max_W + EPS ? '≤' : '>', v3: f1(inv.Pdc_max_W / 1000, 2) }), REFS.mppt);
  // Uyarı düzeyindeki uygunsuzluk (akım sınırlama, MPPT penceresi …) genel kararı düşürmez, "uyarılarla" gösterilir; denetlenemeyen düşürür.
  const ok = birlesik(checks.map((c) => (c.ok === false && c.severity !== 'error' ? true : c.ok)));
  return {
    ok, missing: [...missing], errors: [], checks, limits: L, rev, notes: L.notes, design: d,
    totals: { modules, strings, Pdc_W: Pdc, Pac_W: Pac, ratio, eta: hasP ? etaAt(inv, PdcInv) : null, perInv: { modules: perInvModules, Pdc_W: PdcInv } },
  };
}

/** Genel karar metni (ekran; out: rapor dili): uygun · uygun (uyarılarla) · uygun değil · kontrol edilemedi: eksikler */
export function designVerdict(res, { out = false } = {}) {
  const T = out ? tOut : t;
  if (res.ok === false) return T(N_('Tasarım UYGUN DEĞİL'));
  if (res.ok == null) return T(N_('Tasarımın uygunluğu kontrol edilemedi — eksik: {v}'), { v: (res.missing || []).join(', ') || '—' });
  return worstStatus(res) === 'ok' ? T(N_('Tasarım uygun')) : T(N_('Tasarım uygun (uyarılarla)'));
}

/** Karar için gerekli ama girilmemiş veriler (stringLimits sonucundan): soğuk Voc, soğuk Vmp, sıcak Vmp ve sıcak Voc (başlama) */
export function limitGaps(L) {
  const T = L.T || {}, c = L.coeffs || {};
  const list = (...a) => a.filter(Boolean);
  const bVoc = c.vocAssumed ? 'βVoc' : null, bVmp = c.vmpAssumed ? 'βVmp / γPmp' : null;
  return { voc: list(T.minMissing, bVoc), cold: list(T.minMissing, bVmp), hot: list(T.maxMissing, bVmp), start: list(T.maxMissing, bVoc) };
}

/** Denetim sonucunun en ağır durumu: 'error' | 'warning' | 'unchecked' | 'info' | 'ok' */
export function worstStatus(res) {
  if (!res || res.errors?.length) return 'error';
  const failing = (res.checks || []).filter((c) => c.ok !== true);
  for (const s of ['error', 'warning', 'unchecked', 'info']) if (failing.some((c) => c.severity === s)) return s;
  return 'ok';
}

/**
 * Uygun düzen seçenekleri: Ns ∈ [N_min, N_maks], tüm kullanılan MPPT'lerde eşit Np (1…Np,maks), kullanılan MPPT sayısı.
 * Sıralama: hedef DC/AC oranına yakınlık, sonra büyük Ns (daha az string / kablo).
 * stringFuse (tasarımda string sigortası var mı) ve parallelGroup verilirse ters akım da değerlendirilir; stringFuse boşsa bu ölçüt dışarıda kalır.
 * @returns {{ok, errors, limits, options: {ns, np, mpptsUsed, modules, Pdc_W, ratio, status, warnings: string[]}[]}}
 */
export function stringOptions(mod = {}, inv = {}, site = {}, opts = {}, { nInv = 1, max = 40, allowOutsideMppt = false, stringFuse = null, parallelGroup = null } = {}) {
  const o = { ...DEFAULTS.opts, ...Object.fromEntries(Object.entries(opts || {}).filter(([, v]) => numv(v) != null).map(([k, v]) => [k, numv(v)])) };
  const L = stringLimits(mod, inv, site, o);
  if (!L.ok) return { ok: false, errors: L.errors, limits: L, options: [] };
  const nM = Math.max(1, inv.nMppt || 1);
  const npCap = Math.min(...L.npMax.map((x) => (x == null ? 8 : x)));
  const nLo = allowOutsideMppt ? 1 : L.nMin, nHi = allowOutsideMppt ? L.nMaxV : L.nMax;
  if (nHi < nLo || npCap < 1) return { ok: true, errors: [], limits: L, options: [], total: 0, empty: nHi < nLo ? t('gerilim penceresi') : t('akım sınırı') };
  const nsHi = Math.min(nHi, 200);
  const target = o.targetRatio;
  const Pmax = mod.Pmax_W || 0, Pac = (inv.Pac_nom_W || 0) * nInv;
  const imLim = inv.Imax_mppt_A != null ? Math.min(...[].concat(inv.Imax_mppt_A)) : null;
  const keep = Math.max(1, Math.round(max) || 1);
  const { revFactor } = normalizeDesign({ opts: o }).opts;
  // eksik veriyle seçenek "uygun" gösterilmez: status 'unchecked' ve eksik girdinin adı
  const gaps = limitGaps(L);
  const lack = [...new Set([...gaps.voc, ...gaps.cold, ...gaps.hot, !(mod.VsysMax_V > 0) && t('modül en yüksek sistem gerilimi (VsysMax)'), !(Pmax > 0) && t('modül gücü (Pmax)'), !(Pac > 0) && t('evirici AC gücü (Pac)'), L.npMax.some((x) => x == null) && t('evirici MPPT akım sınırları')].filter(Boolean))];
  const lackRev = stringFuse === false && !(mod.ImaxOCPR_A > 0) ? [...lack, t('modülün seri sigorta değeri (I_MOD_MAX_OCPR)')] : lack; // yalnız paralel string varsa gerekir
  // Np üst sınırı yalnız evirici akımı / giriş sayısıdır (sabit üst sınır yok: merkezi eviricide yüzlerce string olabilir).
  // Tüm (Ns, MPPT, Np) bileşenlerini üretip sıralamak yerine: sabit (Ns, MPPT) için oran Np ile doğrusal, uyarılar
  // (akım sınırlama, DC gücü) büyük Np'de başlar → ilk `keep` sıradaki aday, hedef orana en yakın Np'nin ±keep
  // komşuluğunda kalır. Oran yoksa (P_AC bilinmiyor) sıralama Ns ve ekleme sırasıdır → Np = 1…keep yeterli.
  // En iyi `keep` aday sıralı tampon içinde tutulur (eşitlikte ekleme sırası korunur — kararlı sıralama ile aynı sonuç).
  const cmp = (a, b) => (a.ok === b.ok ? 0 : a.ok ? -1 : 1)
    || (a.ratio == null || b.ratio == null ? 0 : Math.abs(a.ratio - target) - Math.abs(b.ratio - target))
    || b.ns - a.ns;
  const best = [];
  for (let ns = nLo; ns <= nsHi; ns++) {
    for (let used = nM; used >= 1; used--) {
      let lo = 1, hi = Math.min(npCap, keep);
      if (Pac > 0 && Pmax > 0) {
        const c = Math.min(npCap, Math.max(1, Math.round((target * Pac) / (ns * used * nInv * Pmax))));
        lo = Math.max(1, c - keep); hi = Math.min(npCap, c + keep);
      }
      for (let np = lo; np <= hi; np++) {
        const modules = ns * np * used * nInv;
        const Pdc = modules * Pmax;
        const ratio = Pac > 0 ? Pdc / Pac : null;
        const wLo = ns < L.nMin, wHi = ns > L.nMaxMppt, wI = imLim != null && np * mod.Imp_A > imLim + EPS;
        const wP = inv.Pdc_max_W > 0 && Pdc / nInv > inv.Pdc_max_W + EPS;
        const rHi = ratio != null && ratio > o.dcacMax + EPS, rLo = ratio != null && ratio < o.dcacMin - EPS;
        const wRev = stringFuse === false && reverseCurrent(mod, Math.max(np, numv(parallelGroup) ?? 0), L.iscMax, revFactor).required === true; // checkDesign (PV.REV) ile aynı
        const cand = { ok: !(wLo || wHi || wI || wP || rHi || rLo || wRev), ratio, ns };
        if (best.length >= keep && cmp(cand, best[best.length - 1]) >= 0) continue;
        const warnings = [];
        if (wLo) warnings.push(t('Vmp MPPT alt sınırının altında'));
        if (wHi) warnings.push(t('soğukta Vmp MPPT üst sınırının üstünde'));
        if (wI) warnings.push(t('akım sınırlama'));
        if (wP) warnings.push(t('en büyük DC gücü aşıyor'));
        if (wRev) warnings.push(t('string sigortası gerekli'));
        if (rHi) warnings.push(t('DC/AC oranı yüksek'));
        if (rLo) warnings.push(t('DC/AC oranı düşük'));
        const lk = Math.max(np, numv(parallelGroup) ?? 0) > 1 ? lackRev : lack;
        const opt = { ns, np, mpptsUsed: used, modules, Pdc_W: Pdc, ratio, status: !cand.ok ? 'warning' : lk.length ? 'unchecked' : 'ok', warnings: lk.length ? [...warnings, t('kontrol edilemedi: {v} girilmemiş', { v: lk.join(', ') })] : warnings, ok: cand.ok };
        let a = 0, b = best.length; // üst sınır ikili arama: eşitlerin sonuna ekle
        while (a < b) { const m = (a + b) >> 1; if (cmp(opt, best[m]) < 0) b = m; else a = m + 1; }
        best.splice(a, 0, opt);
        if (best.length > keep) best.pop();
      }
    }
  }
  const options = best.map(({ ok, ...x }) => x);
  // total: değerlendirilen değil, tüm geçerli bileşenlerin sayısı (Ns aralığı × MPPT seçeneği × Np)
  return { ok: true, errors: [], limits: L, options, total: (nsHi - nLo + 1) * nM * npCap };
}
