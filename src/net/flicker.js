// Gerilim dalgalanması / flicker (Dalga 3B motordyn) — analitik Pst/Plt, d parametreleri, IEC 61000-3-7 toplama; saf mantık, DOM yok.
// Arayüz: src/ext/motordyn.js (FLICKER sekmesi) · Belge: docs/features/motordyn.md · Testler: tests/flicker.test.js
//
// Yöntem (araştırma "diğer araçlar" §8.3 "Gerilim dalgalanması / flicker"; standart metni kopyalanmadı, formüller yeniden yazıldı):
//   IEC 61000-3-3 analitik yöntem (değerlendirme yöntemleri tablosunda "analitik yöntem"; şekil faktörü eğrileri standarttadır):
//     tek bir gerilim değişiminin flicker etki süresi   tf = 2,3·(F·dmax)^3,2   [s]   (dmax: % Un, F: şekil faktörü)
//     kısa süreli flicker şiddeti                        Pst = (Σ tf / Tp)^(1/3,2)      (Tp: gözlem süresi, normalde 600 s)
//     uzun süreli flicker şiddeti                        Plt = (Σ_{i=1..N} Pst_i³ / N)^(1/3)   (N = 12 → 2 saat)
//     Analitik yöntem Pst ≈ 1 civarında ve değişimler arası süre ≥ 1 s iken geçerlidir; ardışık değişimler birbirine çok
//     yakınsa (≪ 1 s) yöntem iyimser kalabilir — flickermetre (IEC 61000-4-15) benzetimi gerekir.
//     Şekil faktörü F: basamak değişimde 1; rampa / motor kalkışı biçimlerinde < 1 (değeri standardın şekil faktörü
//     eğrilerinden kullanıcı okur; başlangıç değeri 1 güvenli taraftadır). Eğri değerleri kopyalanmadı.
//   d parametreleri (IEC 61000-3-3 tanımları): d(t) = (U_önce − U(t))/Un; dmax = en büyük |d(t)|; dc = kararlı değişim
//     (önce − sonra); Tmax = d(t) > 3,3 % olduğu toplam süre. Sınırlar (≤ 16 A cihazlar, başvuru empedansında; tesis
//     değerlendirmesinde kullanıcı eşiği olarak): Pst ≤ 1,0; Plt ≤ 0,65; dc ≤ 3,3 %; dmax ≤ 4 % (koşullu 6 / 7 %);
//     Tmax ≤ 500 ms. ≤ 75 A koşullu bağlantı: IEC 61000-3-11.
//   IEC TR 61000-3-7 (OG/YG'de dalgalı yükler): genel toplama yasası  P = (Σ P_i^α)^(1/α), α = 3 (eşzamanlı değişim olasılığı
//     düşük; α = 1: kesin eşzamanlı, α = 2: eşzamanlı rastgele, α = 4: kesin eşzamansız örnekleri belgede açıklanır).
//     Planlama seviyeleri (gösterge): OG Pst 0,9 / Plt 0,7; YG-ÇYG Pst 0,8 / Plt 0,6. Aşama 2 emisyon payı:
//     G = (L_OG^α − T^α·L_YG^α)^(1/α),  E_i = G·(S_i / S_t)^(1/α)  (T: YG → OG aktarım katsayısı).
//   Gerilim değişimi yaklaşık: d ≈ (R·ΔP + X·ΔQ)/U² (doğrusal; motor kalkışı için src/net/motorstart.js approxDipZ).
import { t, tOut, numLocale, getOutLang, decimalSep } from '../i18n.js';
import { csvRow, csvValue } from '../csvout.js';
import { toOut } from '../i18nout.js';
import { overall } from '../verdict.js';
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));

export const FLK_VERSION = 1;
export const TP_DEFAULT = 600; // s — Pst gözlem süresi (10 dk)
export const D_TMAX = 3.3; // % — Tmax için d(t) eşiği
/** Sınır başlangıç değerleri (IEC 61000-3-3; ≤ 16 A cihaz sınırları — tesis etüdünde kullanıcı eşiğidir) */
export const FLK_LIMITS = Object.freeze({ pst: 1.0, plt: 0.65, dc: 3.3, dmax: 4.0, tmax: 0.5 });
/** IEC TR 61000-3-7 gösterge planlama seviyeleri */
export const PLAN_LEVELS = Object.freeze({ MV: Object.freeze({ pst: 0.9, plt: 0.7 }), HV: Object.freeze({ pst: 0.8, plt: 0.6 }) });
export const ALPHAS = Object.freeze({ 1: t('α = 1 (kesin eşzamanlı)'), 2: t('α = 2 (eşzamanlı rastgele)'), 3: t('α = 3 (genel — eşzamanlılık düşük)'), 4: t('α = 4 (kesin eşzamansız)') });
export const REFS = {
  m33: t('IEC 61000-3-3 (≤ 16 A: gerilim değişimi, dalgalanma ve flicker sınırları; analitik yöntem tf = 2,3·(F·dmax)^3,2)'),
  m311: t('IEC 61000-3-11 (≤ 75 A koşullu bağlantı)'),
  m37: t('IEC TR 61000-3-7 (OG/YG dalgalı yükler: toplama yasası, planlama seviyeleri, emisyon payı)'),
  m415: t('IEC 61000-4-15 (flickermetre — Pst/Plt tanımı)'),
};

/** Tek değişimin flicker etki süresi tf [s] — d [% Un], F şekil faktörü */
export function flickerTime(d, F = 1) {
  const x = Math.abs(num(d, 0)) * (pos(F) ?? 1);
  return x > 0 ? 2.3 * Math.pow(x, 3.2) : 0;
}
/**
 * Bir gözlem aralığındaki değişim sayısı. Pst tek bir 10 dk aralığı için tanımlıdır: seyrek olayda (aralık başına ortalama < 1)
 * değişimin olduğu aralıkta sayı 1'dir — ortalama (ör. saatte 1 → 1/6) Pst'yi düşük gösterirdi.
 */
const countIn = (avg, worst) => (avg > 0 ? (worst ? Math.ceil(avg - 1e-9) : Math.max(1, avg)) : 0);
/** Olay listesinden Pst: events [{d %, F?}], Tp [s] */
export function pstFromEvents(events = [], Tp = TP_DEFAULT) {
  const T = pos(Tp) ?? TP_DEFAULT;
  const sum = events.reduce((s, e) => s + flickerTime(e?.d, e?.F ?? 1), 0);
  return sum > 0 ? Math.pow(sum / T, 1 / 3.2) : 0;
}
/**
 * Tekrarlanan aynı değişimden Pst. perHour: saatteki değişim sayısı (motor kalkışı başına bir değişim kabulü; kalkış ve
 * duruşu ayrı sayacaksanız iki katını girin). Seyrek olayda (10 dk'da < 1) olayın bulunduğu aralık esas alınır (n = 1). worst: en kötü 10 dk aralığı (tam sayıya yukarı yuvarlanmış sayı).
 */
export function pstFromRate({ d, F = 1, perHour = 1, Tp = TP_DEFAULT, worst = false } = {}) {
  const T = pos(Tp) ?? TP_DEFAULT;
  const nAvg = Math.max(0, num(perHour, 0)) * T / 3600;
  const n = countIn(nAvg, worst);
  const sum = n * flickerTime(d, F);
  return { pst: sum > 0 ? Math.pow(sum / T, 1 / 3.2) : 0, n, tf: flickerTime(d, F) };
}
/** Pst sınırı için izin verilen dmax [%] (aynı değişim, saatte perHour kez) */
export function dmaxForPst({ pst = 1, F = 1, perHour = 1, Tp = TP_DEFAULT, worst = false } = {}) {
  const T = pos(Tp) ?? TP_DEFAULT;
  const nAvg = Math.max(0, num(perHour, 0)) * T / 3600;
  const n = countIn(nAvg, worst);
  if (!(n > 0)) return Infinity;
  return Math.pow((Math.pow(pst, 3.2) * T) / (n * 2.3), 1 / 3.2) / (pos(F) ?? 1);
}
/** Plt = (Σ Pst³ / N)^(1/3) (N: dizi uzunluğu; 2 saat için 12) */
export function plt(pstList = []) {
  const a = pstList.map((v) => Math.max(0, num(v, 0)));
  if (!a.length) return 0;
  return Math.cbrt(a.reduce((s, v) => s + v * v * v, 0) / a.length);
}
/**
 * Tekrarlanan değişimden Plt: 2 saatteki N = perHour·2 değişim 12 aralığa olabildiğince eşit dağıtılır (aralık başına ⌊⌋/⌈⌉).
 * @returns {{plt, psts: number[]}}
 */
export function pltFromRate({ d, F = 1, perHour = 1, Tp = TP_DEFAULT } = {}) {
  const T = pos(Tp) ?? TP_DEFAULT;
  const slots = Math.max(1, Math.round(7200 / T));
  const N = countIn(Math.max(0, num(perHour, 0)) * 2, false); // 2 saatte bir olaydan seyrekse: olayın olduğu 2 saat
  const tf = flickerTime(d, F);
  const base = Math.floor(N / slots), rem = N - base * slots;
  const psts = [];
  // tam sayı olmayan N: kalan kesir son aralığa (ortalama korunur)
  const extra = Math.floor(rem + 1e-9), frac = rem - extra;
  for (let i = 0; i < slots; i++) {
    const n = base + (i < extra ? 1 : 0) + (i === slots - 1 ? frac : 0);
    psts.push(n > 0 && tf > 0 ? Math.pow((n * tf) / T, 1 / 3.2) : 0);
  }
  return { plt: plt(psts), psts };
}
/** IEC TR 61000-3-7 genel toplama yasası (Σ x^α)^(1/α) */
export function aggregate(values = [], alpha = 3) {
  const a = pos(alpha) ?? 3;
  const s = values.reduce((acc, v) => acc + Math.pow(Math.max(0, num(v, 0)), a), 0);
  return s > 0 ? Math.pow(s, 1 / a) : 0;
}
/** Aşama 2 emisyon payı: G = (L_OG^α − T^α·L_YG^α)^(1/α), E_i = G·(S_i/S_t)^(1/α) */
export function emissionAllocation({ Lmv = PLAN_LEVELS.MV.pst, Lhv = PLAN_LEVELS.HV.pst, T = 1, alpha = 3, Si = null, St = null } = {}) {
  const a = pos(alpha) ?? 3;
  const g = Math.pow(Lmv, a) - Math.pow(Math.max(0, num(T, 1)) * Lhv, a);
  const G = g > 0 ? Math.pow(g, 1 / a) : 0;
  const E = pos(Si) && pos(St) ? G * Math.pow(Math.min(1, Si / St), 1 / a) : null;
  return { G, E };
}
/** Doğrusal gerilim değişimi [%]: d ≈ 100·(R·ΔP + X·ΔQ)/U² — ΔP [W], ΔQ [var], R, X [Ω] (faz başına Y eşdeğeri), U [V hat] */
export function dFromPower({ dP = 0, dQ = 0, R = 0, X = 0, U = 400 } = {}) {
  const u = pos(U) ?? 400;
  return (100 * (num(R, 0) * num(dP, 0) + num(X, 0) * num(dQ, 0))) / (u * u);
}
/**
 * Zaman serisinden d parametreleri (IEC 61000-3-3 tanımları).
 * @param {{t: number[], U: number[]}} ser U: % Un (en düşük faz / fazlar arası) · t [s] artan
 * @param {{Uref: number (% Un, değişim öncesi), dLim?: number}} o — değer bir sonraki örneğe kadar sabit kabul edilir
 * @returns {{dmax, dc, tmax, d0, tEnd}}
 */
export function dParams(ser, { Uref = 100, dLim = D_TMAX } = {}) {
  const t = ser?.t || [], U = ser?.U || [];
  const n = Math.min(t.length, U.length);
  if (!n || !Number.isFinite(+Uref)) return { dmax: null, dc: null, tmax: null, d0: null };
  let dmax = 0, tmax = 0;
  for (let i = 0; i < n; i++) {
    if (U[i] == null) continue;
    const d = Uref - U[i];
    if (Math.abs(d) > Math.abs(dmax)) dmax = d;
    if (d > dLim && i < n - 1) tmax += Math.max(0, t[i + 1] - t[i]);
  }
  const last = U[n - 1];
  return { dmax: Math.abs(dmax), dc: last != null ? Math.abs(Uref - last) : null, tmax, d0: U[0] != null ? Uref - U[0] : null, tEnd: t[n - 1] };
}

// ---------------------------------------------------------------- etüt
/** Ayarlar normalize (girdi değişmez) */
export function normalizeFlkSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const L = o.limits && typeof o.limits === 'object' ? o.limits : {};
  const r = {
    version: FLK_VERSION,
    Tp: pos(o.Tp) ?? TP_DEFAULT,
    alpha: [1, 2, 3, 4].includes(+o.alpha) ? +o.alpha : 3,
    worst: !!o.worst,
    useDyn: o.useDyn !== false,
    pcc: o.pcc == null || o.pcc === '' ? null : String(o.pcc),
    F: pos(o.F) ?? 1, perHour: pos(o.perHour) ?? 1,
    limits: {}, sources: [],
    plan: { level: o.plan?.level === 'HV' ? 'HV' : 'MV', T: num(o.plan?.T) != null && +o.plan.T >= 0 ? +o.plan.T : 1, St: pos(o.plan?.St), Si: pos(o.plan?.Si), on: !!o.plan?.on },
    report: o.report !== false,
  };
  for (const k of Object.keys(FLK_LIMITS)) r.limits[k] = pos(L[k]) ?? FLK_LIMITS[k];
  for (const s of Array.isArray(o.sources) ? o.sources : []) {
    if (!s || typeof s !== 'object') continue;
    const d = num(s.d) >= 0 ? num(s.d) : null; // d'si silinen kaynak listede kalır: runFlicker sonucu "kontrol edilemedi" yapar
    if (d == null && !String(s.name ?? '').trim()) continue;
    r.sources.push({ name: String(s.name ?? '').slice(0, 80) || 'Kaynak', d, F: pos(s.F) ?? 1, perHour: pos(s.perHour) ?? 1, dc: num(s.dc) != null && +s.dc >= 0 ? +s.dc : null, tmax: num(s.tmax) != null && +s.tmax >= 0 ? +s.tmax : null });
  }
  return r;
}

/**
 * Flicker etüdü.
 * ok üç sonuçludur: aşım varsa false; satır yoksa, bir satır eksik veriyle hesaplandıysa (row.missing), etüde giremeyen kaynak
 * varsa (missing) ya da emisyon payı için güç girilmediyse null (kontrol edilemedi). chk / tchk hesaplanan değerin karşılaştırmasıdır.
 * @param {{rows: [{name, d, F?, perHour?, dc?, tmax?, key?, origin?, missing?: string[]}], settings, missing?: string[]}} o
 * @returns {{settings, rows, total: {pst, plt, pstWorst}, ok, issues}}
 */
export function runFlicker({ rows = [], settings = {}, missing: gone = [] } = {}) {
  const hasD = (r) => num(r.d) != null;
  const missing = [...gone, ...rows.filter((r) => r && !hasD(r)).map((r) => `${r.name} (d)`)];
  const st = normalizeFlkSettings(settings);
  const L = st.limits;
  const issues = [];
  const issue = (code, severity, text, extra = {}) => issues.push({ code, severity, text, source: 'flicker', ...extra });
  const out = rows.filter((r) => r && hasD(r)).map((r) => {
    const F = pos(r.F) ?? st.F, perHour = pos(r.perHour) ?? st.perHour;
    const a = pstFromRate({ d: r.d, F, perHour, Tp: st.Tp, worst: false });
    const w = pstFromRate({ d: r.d, F, perHour, Tp: st.Tp, worst: true });
    const l = pltFromRate({ d: r.d, F, perHour, Tp: st.Tp });
    const pst = st.worst ? w.pst : a.pst;
    const dLim = dmaxForPst({ pst: L.pst, F, perHour, Tp: st.Tp, worst: st.worst });
    const chk = {
      pst: pst <= L.pst + 1e-12,
      plt: l.plt <= L.plt + 1e-12,
      dmax: Math.abs(r.d) <= L.dmax + 1e-12,
      // girilmeyen dc / Tmax bilinmiyor; yalnız dmax sınırladığında sağlanır (dc ≤ dmax; dmax ≤ %3,3 ise d(t) %3,3'ü hiç aşmaz, Tmax = 0)
      dc: num(r.dc) == null ? (Math.abs(r.d) <= L.dc + 1e-12 ? true : null) : +r.dc <= L.dc + 1e-12,
      tmax: num(r.tmax) == null ? (Math.abs(r.d) <= D_TMAX + 1e-12 ? true : null) : +r.tmax <= L.tmax + 1e-12,
    };
    const all = overall(Object.values(chk)), blank = r.missing?.length ? [] : [chk.dc === null && 'dc', chk.tmax === null && 'Tmax'].filter(Boolean);
    return { ...r, F, perHour, tf: a.tf, pst, pstAvg: a.pst, pstWorst: w.pst, n: st.worst ? w.n : a.n, plt: l.plt, psts: l.psts, dLim, chk, blank, ok: all && r.missing?.length ? null : all };
  });
  const total = {
    pst: aggregate(out.map((r) => r.pst), st.alpha),
    plt: aggregate(out.map((r) => r.plt), st.alpha),
    pstWorst: aggregate(out.map((r) => r.pstWorst), st.alpha),
  };
  const tchk = { pst: total.pst <= L.pst + 1e-12, plt: total.plt <= L.plt + 1e-12 };
  let plan = null;
  if (st.plan.on) {
    const lv = PLAN_LEVELS[st.plan.level];
    const lp = st.plan.level === 'MV' ? emissionAllocation({ Lmv: lv.pst, Lhv: PLAN_LEVELS.HV.pst, T: st.plan.T, alpha: st.alpha, Si: st.plan.Si, St: st.plan.St }) : { G: lv.pst, E: pos(st.plan.Si) && pos(st.plan.St) ? lv.pst * Math.pow(Math.min(1, st.plan.Si / st.plan.St), 1 / st.alpha) : null };
    const ll = st.plan.level === 'MV' ? emissionAllocation({ Lmv: lv.plt, Lhv: PLAN_LEVELS.HV.plt, T: st.plan.T, alpha: st.alpha, Si: st.plan.Si, St: st.plan.St }) : { G: lv.plt, E: pos(st.plan.Si) && pos(st.plan.St) ? lv.plt * Math.pow(Math.min(1, st.plan.Si / st.plan.St), 1 / st.alpha) : null };
    plan = { level: st.plan.level, Lpst: lv.pst, Lplt: lv.plt, Gpst: lp.G, Gplt: ll.G, Epst: lp.E, Eplt: ll.E, okPst: lp.E == null ? null : total.pst <= lp.E + 1e-12, okPlt: ll.E == null ? null : total.plt <= ll.E + 1e-12 };
    if (plan.okPst === false) issue('flkPlanPst', 'warn', t('Toplam Pst {pst} > emisyon payı E_Pst {E} (IEC TR 61000-3-7, {level})', { pst: nf(total.pst, 3), E: nf(lp.E, 3), level: st.plan.level }));
    if (plan.okPlt === false) issue('flkPlanPlt', 'warn', t('Toplam Plt {plt} > emisyon payı E_Plt {E} (IEC TR 61000-3-7, {level})', { plt: nf(total.plt, 3), E: nf(ll.E, 3), level: st.plan.level }));
  }
  for (const r of out) {
    const k = { key: r.key ?? r.name, ids: r.ids || [] };
    if (!r.chk.pst) issue('flkPst', 'warn', t('{name}: Pst = {pst} > {lim} (d = %{d}, F = {F}, saatte {perHour}; izin verilen d ≈ %{dLim})', { name: r.name, pst: nf(r.pst, 3), lim: nf(L.pst, 2), d: nf(r.d, 2), F: nf(r.F, 2), perHour: nf(r.perHour, 1), dLim: nf(r.dLim, 2) }), k);
    if (!r.chk.plt) issue('flkPlt', 'warn', `${r.name}: Plt = ${nf(r.plt, 3)} > ${nf(L.plt, 2)}`, k);
    if (!r.chk.dmax) issue('flkDmax', 'warn', `${r.name}: dmax = %${nf(r.d, 2)} > %${nf(L.dmax, 1)}`, k);
    if (r.chk.dc === false) issue('flkDc', 'warn', `${r.name}: dc = %${nf(r.dc, 2)} > %${nf(L.dc, 1)}`, k);
    if (r.chk.tmax === false) issue('flkTmax', 'warn', t('{name}: d(t) > %{D_TMAX} süresi {v1} ms > {v2} ms', { name: r.name, D_TMAX: nf(D_TMAX, 1), v1: nf(r.tmax * 1000, 0), v2: nf(L.tmax * 1000, 0) }), k);
  }
  if (out.length > 1 && !tchk.pst) issue('flkTotalPst', 'warn', t('Toplam Pst (α = {alpha}) = {pst} > {pst2}', { alpha: st.alpha, pst: nf(total.pst, 3), pst2: nf(L.pst, 2) }));
  if (out.length > 1 && !tchk.plt) issue('flkTotalPlt', 'warn', t('Toplam Plt (α = {alpha}) = {plt} > {plt2}', { alpha: st.alpha, plt: nf(total.plt, 3), plt2: nf(L.plt, 2) }));
  const gaps = [...new Set([...missing, ...out.flatMap((r) => [...(r.missing || []), ...(r.blank.length ? [`${r.name} (${r.blank.join(', ')})`] : [])])])];
  if (gaps.length) issue('flkMissing', 'unchecked', t('Flicker sınırları kontrol edilemedi — eksik ya da hesaplanamayan: {list}', { list: gaps.join(', ') }));
  if (plan && (plan.okPst == null || plan.okPlt == null)) issue('flkMissing', 'unchecked', t('Emisyon payı kontrol edilemedi: tesis gücü Si ya da toplam besleme gücü St girilmedi'));
  const ok = overall([...out.map((r) => r.ok), ...(out.length ? [tchk.pst, tchk.plt] : []), ...(missing.length ? [null] : []), ...(plan ? [plan.okPst, plan.okPlt] : [])]);
  return { settings: st, rows: out, total, tchk, plan, missing: gaps, ok, issues };
}

const fx = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
/** Flicker sonucu CSV */
export function flickerCsv(R) {
  const L = R.settings.limits;
  const rows = [[tOut('VoltCAD flicker (analitik yöntem)'), `Tp = ${csvValue(R.settings.Tp)} s`, `α = ${csvValue(R.settings.alpha)}`, tOut('sınırlar: Pst ≤ {pst}, Plt ≤ {plt}, dmax ≤ %{dmax}, dc ≤ %{dc}, Tmax ≤ {tmax} s', { pst: csvValue(L.pst), plt: csvValue(L.plt), dmax: csvValue(L.dmax), dc: csvValue(L.dc), tmax: csvValue(L.tmax) })], []];
  rows.push([tOut('Kaynak'), tOut('Köken'), 'd %', 'F', tOut('Saatte'), 'tf s', 'Pst', tOut('Pst en kötü 10 dk'), 'Plt', 'dc %', 'Tmax s', tOut('İzin verilen d %'), tOut('Durum')]);
  for (const r of R.rows) rows.push([r.name, r.origin || tOut('el ile'), fx(r.d, 3), fx(r.F, 2), fx(r.perHour, 2), fx(r.tf, 2), fx(r.pst, 4), fx(r.pstWorst, 4), fx(r.plt, 4), fx(r.dc, 3), fx(r.tmax, 3), fx(r.dLim, 3), r.ok ? tOut('uygun') : r.ok === null ? tOut('kontrol edilemedi') : tOut('aşıldı')]);
  rows.push([tOut('Toplam'), `α = ${csvValue(R.settings.alpha)}`, '', '', '', '', fx(R.total.pst, 4), fx(R.total.pstWorst, 4), fx(R.total.plt, 4)]);
  rows.push([]);
  for (const i of R.issues) rows.push([tOut('Bulgu'), i.severity, toOut(i.text)]);
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}
export const FLK_RULES = { 'FLK.PST': ['flkPst', 'flkTotalPst', 'flkPlanPst'], 'FLK.PLT': ['flkPlt', 'flkTotalPlt', 'flkPlanPlt'], 'FLK.D': ['flkDmax', 'flkDc', 'flkTmax'], 'FLK.EKSIK': ['flkMissing'] };
