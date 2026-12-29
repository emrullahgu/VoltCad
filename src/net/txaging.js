// Yağlı trafo yüklenmesi ve ısıl yaşlanma — IEC 60076-7 fark denklemleri (üst yağ + sıcak nokta), göreli yaşlanma ve
// ömür kaybı, 24 saatlik yük çevrimi. Saf mantık, DOM yok. Arayüz: src/ext/thermeq.js (TRAFOYASLANMA)
// Belge: docs/features/thermeq.md · Test: tests/thermeq-txaging.test.js
//
// Bağıntılar (yeniden yazılmış; standart metni gömülmez — madde/denklem numaraları IEC 60076-7:2005, 2018 baskısında karşılıkları
// Ek F/G'dedir):
//   Üst yağ (C.6):       Dθo = Dt/(k11·τo) · ( [(1 + K²R)/(1 + R)]^x · Δθor − (θo − θa) )
//   Sıcak nokta (C.8/9): DΔθh1 = Dt/(k22·τw) · ( k21·Δθhr·K^y − Δθh1 )
//                        DΔθh2 = Dt/(τo/k22) · ( (k21 − 1)·Δθhr·K^y − Δθh2 )
//                        Δθh = Δθh1 − Δθh2 ; θh = θo + Δθh   (C.10, C.11)
//   Başlangıç (kalıcı durum): θo = θa + [(1+K²R)/(1+R)]^x·Δθor, Δθh1 = k21·K^y·Δθhr, Δθh2 = (k21−1)·K^y·Δθhr
//   Göreli yaşlanma (§6.2): ısıl iyileştirilmemiş kâğıt V = 2^((θh − 98)/6)       (denklem 2)
//                           ısıl iyileştirilmiş kâğıt   V = exp(15000/383 − 15000/(θh + 273))  (denklem 3)
//   Ömür kaybı (§6.3):      L = Σ V·Dt
//   Adım: Dt ≤ τw/2 (C.4); 24 h çevrimi dakikalık adımla, periyodik kalıcı duruma ulaşana dek tekrar edilerek çözülür.
//   Isıl sabitler Tablo 5'ten (soğutma türüne göre önerilen değerler); trafoya özgü değerler girilebilir.
//   Sınırlar Tablo 4 (normal çevrimsel / uzun süreli acil / kısa süreli acil yükleme).
// Kayıp oranı R = Pk/P0 kayıp verisinden (src/net/sources.js transformerLossRatio) alınır.
import { inkOn } from '../chartink.js';
import { t, tOut, numLocale, getOutLang, decimalSep } from '../i18n.js';
import { alanDenetimi } from '../karar.js';
import { csvRow } from '../csvout.js';

export const REFS = {
  model: t('IEC 60076-7:2005 §8.2.3 ve Ek C (fark denklemleri); 2018 baskısı Ek F'),
  ageing: t('IEC 60076-7:2005 §6.2 denklem (2) ve (3), §6.3 (ömür kaybı)'),
  consts: t('IEC 60076-7:2005 Tablo 5 (önerilen ısıl karakteristikler)'),
  limits: t('IEC 60076-7:2005 Tablo 4 (yük ve sıcaklık sınırları)'),
};

/** Tablo 5 — önerilen ısıl karakteristikler (x, y, k11, k21, k22, τo [min], τw [min]) */
export const COOLING = {
  DIST: { label: t('Dağıtım trafosu (ONAN)'), x: 0.8, y: 1.6, k11: 1.0, k21: 1.0, k22: 2.0, tauO: 180, tauW: 4 },
  ONAN_R: { label: t('ONAN — kısıtlı yağ akışı'), x: 0.8, y: 1.3, k11: 0.5, k21: 3.0, k22: 2.0, tauO: 210, tauW: 10 },
  ONAN: { label: 'ONAN', x: 0.8, y: 1.3, k11: 0.5, k21: 2.0, k22: 2.0, tauO: 210, tauW: 10 },
  ONAF_R: { label: t('ONAF — kısıtlı yağ akışı'), x: 0.8, y: 1.3, k11: 0.5, k21: 3.0, k22: 2.0, tauO: 150, tauW: 7 },
  ONAF: { label: 'ONAF', x: 0.8, y: 1.3, k11: 0.5, k21: 2.0, k22: 2.0, tauO: 150, tauW: 7 },
  OF_R: { label: t('OF — kısıtlı yağ akışı'), x: 1.0, y: 1.3, k11: 1.0, k21: 1.45, k22: 1.0, tauO: 90, tauW: 7 },
  OF: { label: 'OF', x: 1.0, y: 1.3, k11: 1.0, k21: 1.3, k22: 1.0, tauO: 90, tauW: 7 },
  OD: { label: 'OD', x: 1.0, y: 2.0, k11: 1.0, k21: 1.0, k22: 1.0, tauO: 90, tauW: 7 },
};

/** Tablo 4 — sınırlar: akım [p.u.], sıcak nokta [°C], üst yağ [°C]; null → standartta sınır yok (bkz. §7.2.1) */
export const LIMITS = {
  dist: { label: t('Dağıtım trafosu'), normal: { K: 1.5, h: 120, o: 105 }, longEmerg: { K: 1.8, h: 140, o: 115 }, shortEmerg: { K: 2.0, h: null, o: null } },
  medium: { label: t('Orta güç trafosu'), normal: { K: 1.5, h: 120, o: 105 }, longEmerg: { K: 1.5, h: 140, o: 115 }, shortEmerg: { K: 1.8, h: 160, o: 115 } },
  large: { label: t('Büyük güç trafosu'), normal: { K: 1.3, h: 120, o: 105 }, longEmerg: { K: 1.3, h: 140, o: 115 }, shortEmerg: { K: 1.5, h: 160, o: 115 } },
};
export const LOADING_TYPES = { normal: t('Normal çevrimsel yükleme'), longEmerg: t('Uzun süreli acil yükleme'), shortEmerg: t('Kısa süreli acil yükleme') };
export const PAPERS = { normal: t('Isıl iyileştirilmemiş kâğıt (98 °C, 6 K kuralı)'), upgraded: t('Isıl iyileştirilmiş kâğıt (110 °C, üstel)') };
/** Gaz kabarcığı oluşum riski eşiği (§7.3.1) [°C] */
export const BUBBLE_TEMP = 140;

/**
 * KURGUSAL ÖRNEK günlük yük profili (saatlik K, tepe = 1) — gerçek ölçüm değildir; kendi profilinizi girin.
 * Konut + ticari karışımı biçiminde: gece düşük, akşam tepesi.
 */
export const SAMPLE_PROFILE = [0.55, 0.5, 0.48, 0.47, 0.48, 0.55, 0.68, 0.8, 0.86, 0.88, 0.9, 0.9, 0.88, 0.87, 0.86, 0.87, 0.9, 0.95, 1.0, 1.0, 0.96, 0.85, 0.72, 0.62];
/** Profil kurgusal örnekten mi geliyor: saatlerin yarıdan çoğu örnekle ya da örneğin tepeye ölçeklenmiş biçimiyle aynıysa evet (birkaç saatini değiştirmek onu gerçek profil yapmaz) */
export function isSampleProfile(p) {
  if (!Array.isArray(p) || p.length !== SAMPLE_PROFILE.length) return false;
  const v = p.map((x) => (x === '' || x == null ? NaN : +x)), same = (k) => v.filter((x, i) => Math.abs(x - k * SAMPLE_PROFILE[i]) < 1e-6).length > 12;
  const pk = Math.max(...v.filter(Number.isFinite), 0);
  return same(1) || (pk > 0 && same(pk)); // bütün saatleri 0 olan profil örnek değildir
}

const num = (v, d = NaN) => (v === '' || v == null || !isFinite(+v) ? d : +v);
const trf = (v, d = 2) => (+v).toLocaleString(numLocale(), { maximumFractionDigits: d });

/** Göreli yaşlanma hızı V (§6.2) */
export function ageingRate(thetaH, paper = 'normal') {
  if (!isFinite(thetaH)) return NaN;
  if (paper === 'upgraded') return Math.exp(15000 / (110 + 273) - 15000 / (thetaH + 273));
  return 2 ** ((thetaH - 98) / 6);
}
/** Yaşlanma referans sıcaklığı (V = 1) */
export const refTemp = (paper) => (paper === 'upgraded' ? 110 : 98);

/**
 * Parametreleri tamamlar: soğutma türünün Tablo 5 değerleri + kullanıcı değerleri.
 * Δθhr verilmemişse H·gr'den (§8.1.2: Δθhr = H·gr).
 * @param {object} p {cooling, x, y, k11, k21, k22, tauO, tauW, R, dThetaOr, dThetaHr, H, gr}
 */
export function normalizeParams(p = {}) {
  const base = COOLING[p.cooling] || COOLING.ONAN;
  const pick = (k) => (num(p[k]) > 0 ? +p[k] : base[k]);
  const H = num(p.H, NaN), gr = num(p.gr, NaN);
  const dThetaHr = num(p.dThetaHr) > 0 ? +p.dThetaHr : (H > 0 && gr > 0 ? H * gr : NaN);
  const out = {
    cooling: COOLING[p.cooling] ? p.cooling : 'ONAN',
    x: pick('x'), y: pick('y'), k11: pick('k11'), k21: pick('k21'), k22: pick('k22'), tauO: pick('tauO'), tauW: pick('tauW'),
    R: num(p.R) > 0 ? +p.R : NaN, dThetaOr: num(p.dThetaOr) > 0 ? +p.dThetaOr : NaN, dThetaHr,
  };
  const errors = [];
  if (!(out.R > 0)) errors.push(t('Kayıp oranı R = Pk/P0 girilmeli (ya da trafonun P0, Pk değerleri)'));
  if (!(out.dThetaOr > 0)) errors.push(t('Anma yükünde üst yağ sıcaklık artışı Δθor (K) girilmeli'));
  if (!(out.dThetaHr > 0)) errors.push(t('Sıcak nokta–üst yağ gradyanı Δθhr (K) ya da H ve gr girilmeli'));
  if (!(out.k21 >= 1)) errors.push(t('k21 ≥ 1 olmalı'));
  // yazılmış olanaksız değer tablo değerine dönmez, küçük artış ya da çok uzun zaman sabiti de sıcaklığı düşük göstermez
  const poz = { bos: true, acik: true }, var_ = (v) => (num(v) > 0 ? v : '');
  errors.push(...alanDenetimi([[p.R, 'R = Pk/P0', 0, 100, poz], [var_(p.dThetaOr), 'Δθor (K)', 1, 200, poz], [p.dThetaHr, 'Δθhr (K)', 1, 200, poz], ...(num(p.dThetaHr) > 0 ? [] : [[var_(p.H), 'H', 0.5, 10, poz], [var_(p.gr), 'gr (K)', 1, 100, poz]]),
    [p.x, 'x', 0, 2, poz], [p.y, 'y', 0, 3, poz], [p.k11, 'k11', 0, 10, poz], [p.k21, 'k21', 0, 10, poz], [p.k22, 'k22', 0, 10, poz], [p.tauO, 'τo (min)', 0, 1000, poz], [p.tauW, 'τw (min)', 0, 100, poz]]));
  out.errors = errors;
  return out;
}

/** Kalıcı durum sıcaklıkları (K ve θa sabit) */
export function steadyState(K, thetaA, p) {
  const dO = ((1 + K * K * p.R) / (1 + p.R)) ** p.x * p.dThetaOr;
  const Ky = K ** p.y * p.dThetaHr;
  const h1 = p.k21 * Ky, h2 = (p.k21 - 1) * Ky;
  return { thetaO: thetaA + dO, h1, h2, dH: h1 - h2, thetaH: thetaA + dO + h1 - h2 };
}

/**
 * Bir zaman adımı (fark denklemleri). state {thetaO, h1, h2} yerinde güncellenir.
 */
export function step(state, K, thetaA, Dt, p) {
  const ult = ((1 + K * K * p.R) / (1 + p.R)) ** p.x * p.dThetaOr;
  const Ky = K ** p.y * p.dThetaHr;
  state.thetaO += (Dt / (p.k11 * p.tauO)) * (ult - (state.thetaO - thetaA));
  state.h1 += (Dt / (p.k22 * p.tauW)) * (p.k21 * Ky - state.h1);
  state.h2 += (Dt / (p.tauO / p.k22)) * ((p.k21 - 1) * Ky - state.h2);
  return state;
}

/**
 * Örnek dizisi üzerinde benzetim: series[i] = {K, thetaA} i·Dt anındaki değer; başlangıç series[0] için kalıcı durum;
 * n. adımda series[n] kullanılır (IEC 60076-7 Ek C örneğiyle aynı düzen).
 * @param {object[]} series
 * @param {object} params normalizeParams girdisi
 * @param {object} opts {Dt (min), paper, init: {thetaO, h1, h2} (isteğe bağlı)}
 * @returns {{ok, rows: {t, K, thetaA, thetaO, thetaH, V, L}[], L, errors}}
 */
export function simulateSeries(series, params, opts = {}) {
  const p = params.errors ? params : normalizeParams(params);
  if (p.errors.length) return { ok: false, errors: p.errors, rows: [] };
  const Dt = num(opts.Dt, 1) > 0 ? +opts.Dt : 1;
  const paper = opts.paper === 'upgraded' ? 'upgraded' : 'normal';
  if (!Array.isArray(series) || !series.length) return { ok: false, errors: [t('Yük dizisi boş')], rows: [] };
  const s0 = series[0];
  const ss = steadyState(num(s0.K, 0), num(s0.thetaA, 20), p);
  const st = opts.init ? { ...opts.init } : { thetaO: ss.thetaO, h1: ss.h1, h2: ss.h2 };
  const rows = [];
  let L = 0;
  const push = (i, K, ta) => {
    const thetaH = st.thetaO + st.h1 - st.h2;
    const V = ageingRate(thetaH, paper);
    rows.push({ t: i * Dt, K, thetaA: ta, thetaO: st.thetaO, dH: st.h1 - st.h2, thetaH, V, L });
  };
  push(0, num(s0.K, 0), num(s0.thetaA, 20));
  for (let i = 1; i < series.length; i++) {
    const K = Math.max(0, num(series[i].K, 0)), ta = num(series[i].thetaA, 20);
    step(st, K, ta, Dt, p);
    const thetaH = st.thetaO + st.h1 - st.h2;
    L += ageingRate(thetaH, paper) * Dt;
    push(i, K, ta);
  }
  const warns = [];
  if (Dt > p.tauW / 2 + 1e-9) warns.push(t('Zaman adımı Dt = {Dt} dk, τw/2 = {v1} dk\'den büyük — doğruluk düşer (IEC 60076-7 Ek C)', { Dt, v1: p.tauW / 2 }));
  return { ok: true, errors: [], warnings: warns, rows, L, Dt, paper, params: p, state: st };
}

/** Gün başına en çok adım (Dt ≥ 0,05 dk): daha kısa zaman sabiti trafoda anlamsızdır ve pencereyi dondurur */
const MAX_STEPS = 28800;
/**
 * 24 saatlik yük çevrimi (saatlik basamak). Çevrim periyodik kalıcı duruma ulaşana dek (en çok `maxDays` gün) tekrarlanır;
 * sonuç son günün değerleridir.
 * @param {object} input {profile: K[24] (p.u.), ambient: number | number[24] (°C), params, paper, Dt (min, ≤ τw/2),
 *   trafoClass ('dist'|'medium'|'large'), loading ('normal'|'longEmerg'|'shortEmerg'), maxDays}
 * @returns {object} çözüm sayısal olarak güvenilmezse (adım sınırı, sonlu olmayan sıcaklık, yakınsamama) {ok: false, unsolved: true,
 *   errors: [neden]}: sınırlar için ne "uygun" ne "uygun değil" yargısı verilir
 */
export function simulateCycle(input = {}) {
  const p = normalizeParams(input.params || {});
  if (p.errors.length || input._hata?.length) return { ok: false, errors: [...(input._hata || []), ...p.errors], warnings: [] };
  // okunamayan değer sessizce 0 yük / 20 °C sayılmaz: sonuç iyimser çıkardı
  const bad = (v, min, max = Infinity) => !(num(v) >= min && num(v) <= max);
  if (Array.isArray(input.profile) && input.profile.some((v) => bad(v, 0))) return { ok: false, errors: [t('Yük profilinde okunamayan ya da negatif değer var (K ≥ 0 girin)')], warnings: [] };
  if (input.ambient != null && (Array.isArray(input.ambient) ? input.ambient : [input.ambient]).some((v) => bad(v, -90, 100))) return { ok: false, errors: [t('Ortam sıcaklığında okunamayan değer var')], warnings: [] };
  const prof = (Array.isArray(input.profile) ? input.profile : []).map((v) => Math.max(0, num(v, 0)));
  if (prof.length !== 24) return { ok: false, errors: [t('Yük profili 24 saatlik değer içermeli')], warnings: [] };
  const amb = Array.isArray(input.ambient) ? input.ambient.map((v) => num(v, 20)) : Array(24).fill(num(input.ambient, 20));
  if (amb.length !== 24) return { ok: false, errors: [t('Ortam sıcaklığı 24 değer ya da tek değer olmalı')], warnings: [] };
  const unsolved = (why) => ({ ok: false, unsolved: true, converged: false, errors: [t('Sıcaklık ve yaşlanma kontrol edilemedi: {v}', { v: why })], warnings: [] });
  let Dt = Math.min(num(input.Dt, 1) > 0 ? num(input.Dt, 1) : 1, p.tauW / 2);
  // açık fark denklemi her zaman sabitinde kararlı olmalı (yalnız τw değil): adım en küçük sabitin yarısını aşmaz
  const tMin = Math.min(p.k11 * p.tauO, p.k22 * p.tauW, p.tauO / p.k22);
  if (Dt > tMin / 2) Dt = 1440 / Math.ceil(1440 / (tMin / 2));
  const nDay = Math.round(1440 / Dt);
  if (!(nDay <= MAX_STEPS)) return unsolved(t('en küçük zaman sabiti {v1} dk, hesap adımı için çok kısa (k11·τo, k22·τw, τo/k22 değerlerini denetleyin)', { v1: trf(+Math.min(tMin, p.tauW).toPrecision(2), 12) }));
  const series = [];
  // i. örnek ((i−1)·Dt, i·Dt] aralığını temsil eder; saat basamağı aralığın sonuna göre seçilir
  for (let i = 0; i <= nDay; i++) { const hr = i === 0 ? 0 : Math.min(23, Math.floor((i * Dt - 1e-9) / 60)); series.push({ K: prof[hr], thetaA: amb[hr] }); }
  // başlangıç: ortalama K ve θa için kalıcı durum
  const meanK = Math.sqrt(prof.reduce((s, k) => s + k * k, 0) / 24);
  const meanA = amb.reduce((s, a) => s + a, 0) / 24;
  const ss = steadyState(meanK, meanA, p);
  let init = { thetaO: ss.thetaO, h1: ss.h1, h2: ss.h2 };
  const maxDays = Math.max(1, Math.round(num(input.maxDays, Math.max(10, Math.min(100, Math.floor(288000 / nDay)))))); // yavaş (büyük τo) trafoda 10 gün yetmez
  let res = null, days = 0, conv = false;
  for (; days < maxDays; days++) {
    res = simulateSeries(series, p, { Dt, paper: input.paper, init });
    const end = res.state;
    const d = Math.max(Math.abs(end.thetaO - init.thetaO), Math.abs(end.h1 - init.h1), Math.abs(end.h2 - init.h2));
    init = { ...end };
    if (d < 0.01) { conv = true; days++; break; }
  }
  const rows = res.rows;
  if (rows.some((r) => !Number.isFinite(r.thetaH) || !Number.isFinite(r.thetaO))) return unsolved(t('hesap sonlu bir sıcaklık vermedi'));
  if (!conv) return unsolved(t('çevrim {maxDays} günde periyodik kalıcı duruma ulaşmadı', { maxDays }));
  let maxH = rows[0], maxO = rows[0];
  for (const r of rows) { if (r.thetaH > maxH.thetaH) maxH = r; if (r.thetaO > maxO.thetaO) maxO = r; }
  const Lmin = res.L; // gün başına dakika
  const Vavg = Lmin / 1440;
  const cls = LIMITS[input.trafoClass] ? input.trafoClass : 'dist';
  const lt = LOADING_TYPES[input.loading] ? input.loading : 'normal';
  const lim = LIMITS[cls][lt];
  const Kmax = Math.max(...prof);
  const checks = [
    { key: 'K', label: t('Yük akımı (p.u.)'), value: Kmax, limit: lim.K, ok: lim.K == null ? null : Kmax <= lim.K + 1e-9 },
    { key: 'h', label: t('Sıcak nokta (°C)'), value: maxH.thetaH, limit: lim.h, ok: lim.h == null ? null : maxH.thetaH <= lim.h + 1e-9 },
    { key: 'o', label: t('Üst yağ (°C)'), value: maxO.thetaO, limit: lim.o, ok: lim.o == null ? null : maxO.thetaO <= lim.o + 1e-9 },
  ];
  const warnings = [...(res.warnings || [])];
  if (maxH.thetaH > BUBBLE_TEMP) warnings.push(t('Sıcak nokta {v1} °C > {BUBBLE_TEMP} °C: gaz kabarcığı oluşumu riski (IEC 60076-7 §7)', { v1: trf(maxH.thetaH, 1), BUBBLE_TEMP }));
  if (Vavg > 1 + 1e-9) warnings.push(t('Ortalama göreli yaşlanma V = {v1} > 1: günlük ömür tüketimi anma değerinin üstünde', { v1: trf(Vavg, 2) }));
  // saatlik özet
  const hourly = [];
  for (let h = 0; h < 24; h++) {
    const seg = rows.filter((r) => r.t > h * 60 - 1e-9 && r.t <= (h + 1) * 60 + 1e-9 && r.t > 0);
    const at = seg[seg.length - 1] || rows[0];
    hourly.push({ h, K: prof[h], thetaA: amb[h], thetaO: at.thetaO, thetaH: Math.max(...seg.map((r) => r.thetaH)), V: seg.reduce((s, r) => s + r.V, 0) / Math.max(1, seg.length) });
  }
  return {
    ok: true, errors: [], warnings, params: p, paper: res.paper, Dt, days, converged: conv, rows, hourly,
    maxThetaH: maxH.thetaH, tMaxH: maxH.t, maxThetaO: maxO.thetaO, tMaxO: maxO.t, Kmax, Lmin, Lh: Lmin / 60, Vavg,
    lifeFactor: Vavg > 0 ? 1 / Vavg : Infinity, cls, loading: lt, lim, checks, ok2: checks.every((c) => c.ok !== false),
  };
}

/**
 * Sıcak nokta sınırını aşmadan izin verilen en büyük profil ölçeği (tepe K): profil·k ile benzetim, bisection.
 * @returns {number|null} k (profil çarpanı); benzetimlerden biri çözülemezse null
 */
export function maxProfileScale(input, { limitH = null, tol = 0.002 } = {}) {
  const base = simulateCycle(input);
  if (!base.ok) return null;
  const lim = limitH ?? base.lim.h ?? 120;
  const run = (k) => simulateCycle({ ...input, profile: input.profile.map((v) => v * k) });
  let lo = 0, hi = 3;
  const top = run(hi);
  if (!top.ok) return null;
  if (top.maxThetaH <= lim) return hi;
  for (let i = 0; i < 40 && hi - lo > tol; i++) {
    const m = (lo + hi) / 2;
    const r = run(m);
    if (!r.ok) return null;
    if (r.maxThetaH <= lim) lo = m; else hi = m;
  }
  return lo;
}

/**
 * 24 saatlik sıcaklık grafiği (SVG metni; yalnız sayısal içerik): θh, θo, θa ve K (sağ eksen), sıcak nokta sınırı.
 * @param {object} res simulateCycle sonucu
 */
export function agingChartSvg(res, { w = 560, h = 220, dark = false } = {}) {
  if (!res?.ok) return '';
  const fg = dark ? '#ddd' : '#333', grid = dark ? '#444' : '#ddd';
  const ink = (s) => s.replace(/fill="(#[0-9a-f]{3})"/g, (_, c) => `fill="${inkOn(c, dark ? '#1b1f26' : '#f3f5f8')}"`); // yazılar pencere zemininde okunsun
  const L = 42, Rm = 36, T = 12, B = 26, W = w - L - Rm, H = h - T - B;
  const rows = res.rows;
  const lim = res.lim?.h;
  const tMax = Math.max(...rows.map((r) => r.thetaH), lim || 0);
  const tMin = Math.min(...rows.map((r) => r.thetaA));
  const y0 = Math.floor(Math.min(0, tMin) / 10) * 10, y1 = Math.ceil((tMax + 5) / 10) * 10;
  const kMax = Math.max(1.5, Math.ceil(Math.max(...rows.map((r) => r.K)) * 2) / 2);
  const X = (t) => L + (t / 1440) * W, Y = (v) => T + H - ((v - y0) / (y1 - y0)) * H, YK = (k) => T + H - (k / kMax) * H;
  const path = (f, ys = Y) => rows.map((r, i) => `${i ? 'L' : 'M'}${X(r.t).toFixed(1)},${ys(f(r)).toFixed(1)}`).join('');
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif" font-size="10">`];
  // yanlış yazılan yük (K = 5000) ekseni milyonlarca dereceye çıkarır: çizgi sayısı sınırlı kalır
  const dv = Math.max(10, Math.ceil((y1 - y0) / 250) * 10), dk = Math.max(0.5, Math.ceil(kMax / 6) * 0.5);
  for (let v = y0; v <= y1; v += dv) parts.push(`<line x1="${L}" x2="${L + W}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${grid}"/><text x="${L - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" fill="${fg}">${v}</text>`);
  for (let hh = 0; hh <= 24; hh += 3) parts.push(`<text x="${X(hh * 60).toFixed(1)}" y="${h - 10}" text-anchor="middle" fill="${fg}">${String(hh).padStart(2, '0')}</text>`);
  for (let k = 0; k <= kMax + 1e-9; k += dk) parts.push(ink(`<text x="${L + W + 4}" y="${(YK(k) + 3).toFixed(1)}" fill="#7a5">${k.toFixed(1).replace('.', decimalSep(getOutLang()))}</text>`));
  if (lim) parts.push(ink(tOut('<line x1="{L}" x2="{v1}" y1="{v2}" y2="{v2}" stroke="#c33" stroke-dasharray="5 3"/><text x="{v3}" y="{v4}" fill="#c33">θh sınırı {lim} °C</text>', { L, v1: L + W, v2: Y(lim).toFixed(1), v3: L + 4, v4: (Y(lim) - 3).toFixed(1), lim })));
  parts.push(`<path d="${path((r) => r.K, YK)}" fill="none" stroke="#7a5" stroke-width="1"/>`);
  parts.push(`<path d="${path((r) => r.thetaA)}" fill="none" stroke="#888" stroke-width="1"/>`);
  parts.push(`<path d="${path((r) => r.thetaO)}" fill="none" stroke="#36c" stroke-width="1.5"/>`);
  parts.push(`<path d="${path((r) => r.thetaH)}" fill="none" stroke="#d62" stroke-width="1.8"/>`);
  parts.push(`<rect x="${L}" y="${T}" width="${W}" height="${H}" fill="none" stroke="${fg}"/>`);
  parts.push(ink(tOut('<text x="{v1}" y="{v2}" text-anchor="end" fill="{fg}"><tspan fill="#d62">θh</tspan>  <tspan fill="#36c">θo</tspan>  <tspan fill="#888">θa</tspan> (°C, sol)  <tspan fill="#7a5">K (p.u., sağ)</tspan></text>', { v1: L + W - 4, v2: T + 12, fg })));
  parts.push(`<text x="${L + W / 2}" y="${h - 1}" text-anchor="middle" fill="${fg}">${tOut('saat')}</text></svg>`);
  return parts.join('');
}

/** CSV (; ayraçlı, Türkçe ondalık) — saatlik özet */
export function agingCsv(res) {
  if (!res?.ok) return '';
  const f = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
  const lines = [csvRow(tOut('Saat;K (p.u.);θa (°C);θo (°C);θh en yüksek (°C);V ortalama').split(';'))];
  for (const r of res.hourly) lines.push(csvRow([`${String(r.h).padStart(2, '0')}:00`, f(r.K, 3), f(r.thetaA, 1), f(r.thetaO, 1), f(r.thetaH, 1), f(r.V, 4)]));
  lines.push(csvRow([tOut('Günlük ömür kaybı (h);{v1}', { v1: '' }).replace(/;$/, ''), f(res.Lh, 3)]));
  return lines.join('\r\n');
}
