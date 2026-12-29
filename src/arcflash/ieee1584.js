// Ark parlaması — IEEE 1584-2018 ampirik modeli (3 faz AC, 208 V – 15 kV), saf fonksiyonlar (DOM yok).
//
// Katsayılar: data/arcflash/ieee1584-2018.json (Tablo 1, 2, 3–5, 7; eşitlik 11–12 sabitleri). Akış ve eşitlik
// numaraları IEEE 1584-2018 madde 4 ve Ek D örneklerine göredir; uygulama MIT lisanslı "arcflash" Python paketinden
// (Li-aung Yip, 2022, https://github.com/LiaungYip/arcflash) atıfla JavaScript'e yeniden yazılmıştır.
//
// Birimler (standardın kendi birimleri): Voc kV, Ibf / Iarc kA, G / D / muhafaza ölçüleri mm, T ms, E J/cm².
// Akış:
//   1. Ara ark akımları Iarc_600 / Iarc_2700 / Iarc_14300 (eşitlik 1, Tablo 1)
//   2. Voc > 0,6 kV: Voc'a göre ara değerleme (eşitlik 16–18); Voc ≤ 0,6 kV: son AG ark akımı (eşitlik 25)
//   3. Muhafaza düzeltmesi CF (Tablo 6, eşitlik 11–15, Tablo 7); açık havada (VOA/HOA) CF = 1
//   4. Ara olay enerjileri (eşitlik 3–5; AG için eşitlik 6) ve ara değerleme (eşitlik 19–21)
//   5. Ark parlaması sınırı (eşitlik 7–10; 22–24): E(D) = F·D^k12 olduğundan AFB = (Eb / F)^(1/k12), Eb = 5,0208 J/cm²
//   6. İkinci senaryo: Iarc_min = Iarc·(1 − 0,5·VarCf) (eşitlik 2), açma süresi azaltılmış akımda yeniden bulunur
// Sonuç iki senaryonun büyük olay enerjisidir (madde 4.4 / 4.10 sırası, Ek D).
import C from '../../data/arcflash/ieee1584-2018.json' with { type: 'json' };
import { t } from '../i18n.js';

export const COEF = C;
export const CONFIGS = ['VCB', 'VCBB', 'HCB', 'VOA', 'HOA'];
export const CONFIG_LABEL = {
  VCB: t('VCB — düşey iletkenler, muhafaza içinde'),
  VCBB: t('VCBB — düşey iletkenler, yalıtkan bariyerde sonlanan, muhafaza içinde'),
  HCB: t('HCB — yatay iletkenler, muhafaza içinde'),
  VOA: t('VOA — düşey iletkenler, açık hava'),
  HOA: t('HOA — yatay iletkenler, açık hava'),
};
export const OPEN_AIR = new Set(['VOA', 'HOA']);
/** 1 cal = 4,184 J (termokimyasal kalori) */
export const J_PER_CAL = 4.184;
export const EB = C.Eb_J_cm2; // 1,2 cal/cm²
export const VKEYS = [600, 2700, 14300];

export const jToCal = (E) => E / J_PER_CAL;
export const calToJ = (E) => E * J_PER_CAL;
export const mmToIn = (mm) => mm / 25.4;
export const inToMm = (inch) => inch * 25.4;

const lg = Math.log10;
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const coefRow = (keys, arr) => Object.fromEntries(keys.map((k, i) => [k, arr[i]]));

/** Gerilim seviyesi: Voc ≤ 0,6 kV → 'lv', aksi 'hv' */
export const levelOf = (Voc_kV) => (Voc_kV <= 0.6 ? 'lv' : 'hv');

/** Eşitlik 1: ara ark akımı [kA] (Vkey 600 / 2700 / 14300 V) */
export function iarcIntermediate(config, Vkey, Ibf_kA, G_mm) {
  const row = C.table1[config]?.[String(Vkey)];
  if (!row) throw new Error(t('Tablo 1\'de katsayı yok: {config} / {Vkey} V', { config, Vkey }));
  const k = coefRow(C.table1.keys, row);
  const I = Ibf_kA;
  const x1 = k.k1 + k.k2 * lg(I) + k.k3 * lg(G_mm);
  const x2 = k.k4 * I ** 6 + k.k5 * I ** 5 + k.k6 * I ** 4 + k.k7 * I ** 3 + k.k8 * I ** 2 + k.k9 * I + k.k10;
  return 10 ** x1 * x2;
}

/** Ark akımı değişim düzeltme katsayısı VarCf (Tablo 2, Voc kV) */
export function varCf(config, Voc_kV) {
  const row = C.table2[config];
  if (!row) throw new Error(t('Tablo 2\'de katsayı yok: {config}', { config }));
  const k = coefRow(C.table2.keys, row), V = Voc_kV;
  return k.k1 * V ** 6 + k.k2 * V ** 5 + k.k3 * V ** 4 + k.k4 * V ** 3 + k.k5 * V ** 2 + k.k6 * V + k.k7;
}

/** Eşitlik 2: azaltılmış ark akımı */
export const iarcMin = (Iarc, VarCf) => Iarc * (1 - 0.5 * VarCf);

/** Eşitlik 16–24: 600 / 2700 / 14300 V ara değerlerinden Voc'taki değer (Voc > 0,6 kV) */
export function interpolate(Voc_kV, x600, x2700, x14300) {
  const V = Voc_kV;
  const x1 = ((x2700 - x600) / 2.1) * (V - 2.7) + x2700; // 16 / 19 / 22
  const x2 = ((x14300 - x2700) / 11.6) * (V - 14.3) + x14300; // 17 / 20 / 23
  const x3 = (x1 * (2.7 - V)) / 2.1 + (x2 * (V - 0.6)) / 2.1; // 18 / 21 / 24
  return V <= 2.7 ? x3 : x2;
}

/** Eşitlik 25: AG son ark akımı [kA] (Voc ≤ 0,6 kV) */
export function iarcFinalLv(Voc_kV, Iarc600, Ibf_kA) {
  const V = Voc_kV;
  const x = (0.6 / V) ** 2 * (1 / Iarc600 ** 2 - (0.6 ** 2 - V ** 2) / (0.6 ** 2 * Ibf_kA ** 2));
  return 1 / Math.sqrt(x);
}

/**
 * Ark akımları: {lv, Iarc, Iarc600, Iarc2700?, Iarc14300?, VarCf, reduced: {Iarc, Iarc600, Iarc2700?, Iarc14300?}}
 * Azaltılmış senaryo: AG'de Iarc·(1 − 0,5·VarCf); OG'de ara akımlar azaltılıp yeniden ara değerlenir (Ek D.1 adım 9–10).
 */
export function iarc({ config, Voc_kV, Ibf_kA, G_mm }) {
  const lv = levelOf(Voc_kV) === 'lv';
  const vcf = varCf(config, Voc_kV), m = 1 - 0.5 * vcf;
  const I600 = iarcIntermediate(config, 600, Ibf_kA, G_mm);
  if (lv) {
    const Ia = iarcFinalLv(Voc_kV, I600, Ibf_kA);
    return { lv, Iarc: Ia, Iarc600: I600, VarCf: vcf, reduced: { Iarc: Ia * m, Iarc600: I600 } };
  }
  const I2700 = iarcIntermediate(config, 2700, Ibf_kA, G_mm), I14300 = iarcIntermediate(config, 14300, Ibf_kA, G_mm);
  const r = { Iarc600: I600 * m, Iarc2700: I2700 * m, Iarc14300: I14300 * m };
  r.Iarc = interpolate(Voc_kV, r.Iarc600, r.Iarc2700, r.Iarc14300);
  return { lv, Iarc: interpolate(Voc_kV, I600, I2700, I14300), Iarc600: I600, Iarc2700: I2700, Iarc14300: I14300, VarCf: vcf, reduced: r };
}

/**
 * Muhafaza boyutu düzeltme katsayısı CF (Tablo 6, eşitlik 11–15, Tablo 7).
 * @returns {{CF, type: 'Typical'|'Shallow'|'open', W1, H1, EES (inç), clamped: string[]}}
 */
export function enclosureCF({ config, Voc_kV, H_mm, W_mm, Dp_mm }) {
  if (OPEN_AIR.has(config)) return { CF: 1, type: 'open', W1: null, H1: null, EES: null, clamped: [] };
  const shallow = Voc_kV < 0.6 && H_mm < 508 && W_mm < 508 && Dp_mm <= 203.2;
  const type = shallow ? 'Shallow' : 'Typical';
  const [A, B] = C.eq11[config];
  const k = C.eq11.mm_to_in, DMAX = C.range.dim_max_mm;
  const eq = (dim) => (660.4 + (dim - 660.4) * ((Voc_kV + A) / B)) / 25.4;
  const clamped = [];
  let W1;
  if (W_mm < 508) W1 = shallow ? k * W_mm : 20;
  else if (W_mm <= 660.4) W1 = k * W_mm;
  else if (W_mm <= DMAX) W1 = eq(W_mm);
  else { W1 = eq(DMAX); clamped.push('W'); }
  let H1;
  if (H_mm < 508) H1 = shallow ? k * H_mm : 20;
  else if (H_mm <= 660.4) H1 = k * H_mm;
  else if (H_mm <= DMAX) H1 = config === 'VCB' ? k * H_mm : eq(H_mm);
  else { H1 = config === 'VCB' ? 49 : eq(DMAX); clamped.push('H'); }
  let EES = (H1 + W1) / 2; // eşitlik 13
  if (type === 'Typical' && EES < 20) EES = 20; // tipik muhafazada EES en az 20
  const b = C.table7[type][config];
  const x = b[0] * EES ** 2 + b[1] * EES + b[2];
  return { CF: type === 'Typical' ? x : 1 / x, type, W1, H1, EES, clamped };
}

/** Eşitlik 3–6: ara olay enerjisi [J/cm²]; Iarc600lv verilirse AG eşitlik 6 (pay Iarc_600) */
export function intermediateE({ config, Vkey, Iarc, Ibf_kA, T_ms, G_mm, D_mm, CF, Iarc600lv = null }) {
  const row = C.tableE[String(Vkey)]?.[config];
  if (!row) throw new Error(t('Tablo 3–5\'te katsayı yok: {config} / {Vkey} V', { config, Vkey }));
  const k = coefRow(C.tableE.keys, row), I = Ibf_kA;
  const den = k.k4 * I ** 7 + k.k5 * I ** 6 + k.k6 * I ** 5 + k.k7 * I ** 4 + k.k8 * I ** 3 + k.k9 * I ** 2 + k.k10 * I;
  const x = k.k1 + k.k2 * lg(G_mm) + (k.k3 * (Iarc600lv ?? Iarc)) / den + k.k11 * lg(I) + k.k13 * lg(Iarc) + lg(1 / CF) + k.k12 * lg(D_mm);
  return (12.552 / 50) * T_ms * 10 ** x;
}

/** Mesafe üssü k12 (Tablo 3–5) */
export const distanceExponent = (config, Vkey) => C.tableE[String(Vkey)][config][11];

/** Eşitlik 7–10'un kapalı biçimi: E(D) = F·D^k12 → D_b = (Eb / F)^(1/k12) [mm] */
export function boundaryFromE(E, D_mm, k12, Eb = EB) {
  if (!(E > 0)) return 0;
  const F = E / D_mm ** k12;
  return (Eb / F) ** (1 / k12);
}

/** Tek senaryo (tam ya da azaltılmış ark akımı) için olay enerjisi ve sınır */
function scenario(p, I, T_ms, Eb) {
  const { config, Voc_kV, Ibf_kA, G_mm, D_mm, CF } = p;
  if (I.lv !== false && levelOf(Voc_kV) === 'lv') {
    const E = intermediateE({ config, Vkey: 600, Iarc: I.Iarc, Ibf_kA, T_ms, G_mm, D_mm, CF, Iarc600lv: I.Iarc600 });
    return { E, AFB: boundaryFromE(E, D_mm, distanceExponent(config, 600), Eb) };
  }
  const out = {};
  for (const v of VKEYS) {
    const Ia = I[`Iarc${v}`];
    const E = intermediateE({ config, Vkey: v, Iarc: Ia, Ibf_kA, T_ms, G_mm, D_mm, CF });
    out[`E${v}`] = E;
    out[`AFB${v}`] = boundaryFromE(E, D_mm, distanceExponent(config, v), Eb);
  }
  out.E = interpolate(Voc_kV, out.E600, out.E2700, out.E14300);
  out.AFB = interpolate(Voc_kV, out.AFB600, out.AFB2700, out.AFB14300);
  return out;
}

/**
 * Giriş denetimi (madde 4.2 geçerlilik aralığı).
 * @returns {{errors: string[], warnings: string[], inRange: boolean}} errors: hesap yapılamaz; inRange false: etiket üretilmez
 */
/** Çalışma mesafesi için olabilirlik sınırı [mm] (standart değeri değildir): üstünde olay enerjisi yanıltıcı biçimde sıfıra iner */
export const D_MAX_MM = 10000;
export function checkInputs(p) {
  const errors = [], warnings = [];
  const R = C.range;
  const { config, Voc_kV, Ibf_kA, G_mm, D_mm } = p;
  if (!CONFIGS.includes(config)) errors.push(t('Bilinmeyen elektrot düzeni: {config}', { config }));
  for (const [k, v] of [['Voc', Voc_kV], ['Ibf', Ibf_kA], ['G', G_mm], ['D', D_mm]]) if (!fin(v) || v <= 0) errors.push(t('{k} pozitif sayı olmalı', { k }));
  if (D_mm > D_MAX_MM) errors.push(t('Çalışma mesafesi {v} mm olanaksız büyük — birimi (mm) denetleyin', { v: D_mm }));
  if (!OPEN_AIR.has(config)) for (const [k, v] of [[t('Yükseklik'), p.H_mm], [t('Genişlik'), p.W_mm], [t('Derinlik'), p.Dp_mm]]) if (!fin(v) || v <= 0) errors.push(t('{k} pozitif sayı olmalı (muhafaza ölçüsü, mm)', { k }));
  if (errors.length) return { errors, warnings, inRange: false };
  let inRange = true;
  const out = (s) => { warnings.push(s); inRange = false; };
  if (Voc_kV < R.Voc_kV[0] || Voc_kV > R.Voc_kV[1]) out(t('Voc = {Voc_kV} kV model aralığı dışında ({v}–{v2} kV)', { Voc_kV, v: R.Voc_kV[0], v2: R.Voc_kV[1] }));
  const lv = levelOf(Voc_kV) === 'lv', r = lv ? R.lv : R.hv;
  if (Ibf_kA < r.Ibf_kA[0] || Ibf_kA > r.Ibf_kA[1]) out(t('Ibf = {Ibf_kA} kA aralık dışında ({v}: {v2}–{v3} kA)', { Ibf_kA: round(Ibf_kA, 3), v: lv ? 'AG' : 'OG', v2: r.Ibf_kA[0], v3: r.Ibf_kA[1] }));
  if (G_mm < r.G_mm[0] || G_mm > r.G_mm[1]) out(t('G = {G_mm} mm aralık dışında ({v}: {v2}–{v3} mm)', { G_mm, v: lv ? 'AG' : 'OG', v2: r.G_mm[0], v3: r.G_mm[1] }));
  if (D_mm < R.D_min_mm) out(t('Çalışma mesafesi D = {D_mm} mm < {D_min_mm} mm', { D_mm, D_min_mm: R.D_min_mm }));
  if (!OPEN_AIR.has(config)) {
    if (p.W_mm < R.width_min_xG * G_mm) out(t('Muhafaza genişliği {W_mm} mm < 4·G ({v} mm)', { W_mm: p.W_mm, v: 4 * G_mm }));
    if (p.W_mm > R.dim_max_mm || p.H_mm > R.dim_max_mm) out(t('Muhafaza açıklığı {dim_max_mm} mm (49 inç) sınırını aşıyor — model sınırı dışında', { dim_max_mm: R.dim_max_mm }));
  }
  if (p.f_Hz != null && !R.f_Hz.includes(+p.f_Hz)) warnings.push(t('Frekans {f_Hz} Hz: model 50/60 Hz için', { f_Hz: p.f_Hz }));
  return { errors, warnings, inRange };
}
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * IEEE 1584-2018 tam hesap: iki senaryo (tam / azaltılmış Iarc), her birinde açma süresi ayrı.
 * @param {object} p {config, Voc_kV, Ibf_kA, G_mm, D_mm, H_mm, W_mm, Dp_mm, f_Hz?,
 *   T_ms?: sabit süre (iki senaryo için), T_ms_min?: azaltılmış senaryo süresi,
 *   tripTime?: (Iarc_kA, which: 'full'|'reduced') => {t_s, source?, note?, noTrip?} | null  (açma süresi; T_ms verilmezse;
 *     noTrip: cihaz var ama bu akımda açmıyor),
 *   capT_s?: sayı — süre sınırı (IEEE 1584 Ek B mühendislik kararı; yalnız kullanıcı isterse; açmayan (noTrip) senaryoya da uygulanır), Eb?: J/cm²}
 * Senaryolardan birinin süresi yoksa (ve sınır uygulanmadıysa) sonuç ok=false olur: en kötü durum belirlenemez.
 * @returns {{ok, errors, warnings, inRange, lv, CF, enc, VarCf, Iarc, full, reduced, worst, E, E_cal, AFB, T_ms}}
 */
export function arcFlash(p) {
  const chk = checkInputs(p);
  const res = { ok: false, errors: chk.errors, warnings: [...chk.warnings], inRange: chk.inRange };
  if (chk.errors.length) return res;
  const enc = enclosureCF(p);
  if (enc.clamped.length) res.warnings.push(t('Eşdeğer muhafaza ölçüsü {dim_max_mm} mm\'ye sınırlandı ({clamped})', { dim_max_mm: C.range.dim_max_mm, clamped: enc.clamped.join(', ') }));
  const q = { ...p, CF: enc.CF };
  const I = iarc(q);
  const Eb = p.Eb ?? EB;
  const timeFor = (which, Ia) => {
    const fixed = which === 'full' ? p.T_ms : (p.T_ms_min ?? p.T_ms);
    if (fin(fixed) && fixed > 0) return { T_ms: fixed, source: 'elle' };
    const r = p.tripTime ? p.tripTime(Ia, which) : null;
    if (!r || !fin(r.t_s) || r.t_s <= 0) return { T_ms: null, source: r?.source || 'yok', note: r?.note || t('açma süresi bulunamadı'), noTrip: r?.noTrip === true };
    return { T_ms: r.t_s * 1000, source: r.source || 'koruma', note: r.note || '' };
  };
  const one = (which, Iset) => {
    const tt = timeFor(which, Iset.Iarc);
    const o = { which, Iarc: Iset.Iarc, Iarc600: Iset.Iarc600, Iarc2700: Iset.Iarc2700, Iarc14300: Iset.Iarc14300, T_ms: tt.T_ms, Tsource: tt.source, Tnote: tt.note || '', capped: false, noTrip: !!tt.noTrip };
    const cap = fin(p.capT_s) && p.capT_s > 0;
    if (!fin(o.T_ms)) {
      // Cihaz var ama bu akımda açmıyor (noTrip): yalnız kullanıcı sınır seçtiyse Ek B sınırı uygulanır; cihaz/süre hiç
      // yoksa (girdi eksik) sınır uygulanmaz — hesap yapılmaz
      if (!cap || !o.noTrip) { o.E = null; o.AFB = null; return o; }
      o.T_raw_ms = null; o.T_ms = p.capT_s * 1000; o.capped = true;
      o.Tnote = t('{v}açma yok; kullanıcı seçimiyle {capT_s} s sınırı (IEEE 1584 Ek B mühendislik kararı)', { v: o.Tnote ? `${o.Tnote} — ` : '', capT_s: p.capT_s });
    } else if (cap && p.capT_s > 0 && o.T_ms > p.capT_s * 1000) { o.T_raw_ms = o.T_ms; o.T_ms = p.capT_s * 1000; o.capped = true; }
    Object.assign(o, scenario(q, I.lv ? { lv: true, Iarc: Iset.Iarc, Iarc600: I.Iarc600 } : { lv: false, ...Iset }, o.T_ms, Eb));
    return o;
  };
  const full = one('full', I);
  const reduced = one('reduced', I.reduced);
  // İki senaryonun (tam / azaltılmış Iarc, eşitlik 2) her biri kendi açma süresiyle değerlendirilir; biri açmıyorsa en kötü durum
  // bilinemez — sessizce diğerine düşmek tehlikeyi küçük gösterir. Bu durumda sonuç geçersizdir (etiket üretilmez).
  const missing = [full, reduced].filter((s) => !fin(s.E));
  const cand = [full, reduced].filter((s) => fin(s.E));
  const worst = cand.length && !missing.length ? cand.reduce((a, b) => (b.E > a.E ? b : a)) : null;
  Object.assign(res, {
    ok: !!worst, lv: I.lv, CF: enc.CF, enc, VarCf: I.VarCf, Iarc: I, full, reduced, worst: worst?.which ?? null,
    E: worst?.E ?? null, E_cal: worst ? jToCal(worst.E) : null, AFB: worst?.AFB ?? null, T_ms: worst?.T_ms ?? null,
    D_mm: p.D_mm, Voc_kV: p.Voc_kV, Ibf_kA: p.Ibf_kA, config: p.config,
  });
  if (!worst) {
    const nm = (w) => (w === 'full' ? t('tam') : t('azaltılmış'));
    const lost = missing.filter((s) => !s.noTrip && s.Tsource !== 'yok'), why = [...new Set(lost.map((s) => s.Tnote).filter(Boolean))].join('; ');
    res.errors = [...res.errors, cand.length && lost.length // cihaz var, süresi bilinmiyor: "açmıyor" denmez
      ? t('{v} senaryosunda açma süresi bilinmiyor ({why}) — en kötü durum belirlenemedi, etiket üretilmez', { v: lost.map((s) => `${nm(s.which)} Iarc (${round(s.Iarc, 3)} kA)`).join(', '), why })
      : cand.length
      ? t('{v} senaryosunda açma süresi yok{v2}: koruma bu ark akımında açmıyor — en kötü durum belirlenemedi, etiket üretilmez (koruma ayarını gözden geçirin, süreyi elle girin ya da 2 s sınırını seçin)', { v: missing.map((s) => `${nm(s.which)} Iarc (${round(s.Iarc, 3)} kA)`).join(', '), v2: missing[0].Tnote ? ` (${missing[0].Tnote})` : '' })
      : t('Açma süresi yok: olay enerjisi hesaplanamadı (koruma cihazı seçin ya da süreyi elle girin)') + (why ? ` — ${why}` : '')];
  }
  return res;
}

/**
 * Başka bir çalışma mesafesindeki olay enerjisi [J/cm²]. Iarc ve açma süresi D'den bağımsız olduğundan aynı girdiyle
 * yalnız D değiştirilerek yeniden hesaplanır (mesafe sınırı D ≥ 305 mm uyarısı sonuçta görünür).
 * @param {object} p arcFlash girdisi · @param {'full'|'reduced'|'worst'} which · @param {number} D_mm
 */
export function energyAt(p, which, D_mm) {
  const r = arcFlash({ ...p, D_mm });
  if (!r.ok) return null;
  return which === 'worst' ? r.E : r[which]?.E ?? null;
}

/** Kullanıcı eşiği (ör. 40 cal/cm²) için sınır mesafesi [mm]: AG'de tek üs; OG'de ara sınırlar ara değerlenir */
export function boundaryForThreshold(res, Eth_J) {
  const s = res?.[res?.worst];
  if (!s || !fin(s.E)) return null;
  if (res.lv) return boundaryFromE(s.E, res.D_mm, distanceExponent(res.config, 600), Eth_J);
  const b = VKEYS.map((v) => boundaryFromE(s[`E${v}`], res.D_mm, distanceExponent(res.config, v), Eth_J));
  return interpolate(res.Voc_kV, b[0], b[1], b[2]);
}

/** Tablo 8/10 tipik sınıfları (başlangıç değerleri; doğrulanmalı) */
export const TYPICAL = C.typical.classes;
export function typicalFor(key) { return TYPICAL.find((t) => t.key === key) || null; }
/** Gerilime göre önerilen tipik sınıf */
export function suggestTypical(Voc_kV) {
  if (Voc_kV <= 0.6) return typicalFor('ag-pano');
  if (Voc_kV <= 5) return typicalFor('og5-hucre');
  return typicalFor('og15-hucre');
}
