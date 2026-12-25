// GES verim motoru — hücre (modül) sıcaklığı modelleri (Dalga 3, pvyield). Saf, DOM'suz. Belge: docs/features/pvyield.md
//
// Bağıntılar yeniden türetilmiştir; pvlib-python (BSD-3-Clause, © pvlib python Developers) pvlib.temperature
// fonksiyonlarıyla aynı tanımları izler ve pvlib test değerleriyle sınanır (tests/pvyield.test.js).
//  • Faiman (2008, Prog. Photovolt. 16(4) 307-315): T = Ta + E / (U0 + U1·ws). IEC 61853-2:2016 modül sıcaklığı
//    modelinin biçimidir (madde no. doğrulanmalı). Varsayılan U0 = 25 W/(m²·K), U1 = 6,84 W·s/(m³·K).
//  • PVsyst ısıl dengesi (genel kabul gören biçim): T = Ta + α·E·(1 − ηm) / (Uc + Uv·ws). Varsayılan Uc = 29, Uv = 0
//    (serbest sehpa), α = 0,9 (soğurma), ηm = 0,1 (modül verimi). Yarı tümleşik 20, çatıya tümleşik (yalıtımlı) 15 W/(m²·K).
//  • NOCT basit modeli: T = Ta + (NOCT − 20)/800 · E.
//  • SAPM (King, Boyson, Kratochvil 2004, SAND2004-3535, denklem 11-12): Tm = E·exp(a + b·ws) + Ta ; Tc = Tm + E/1000·ΔT.
//    Açık sehpa cam/cam a = −3,47, b = −0,0594, ΔT = 3; cam/polimer a = −3,56, b = −0,075, ΔT = 3 (PVWatts referans zinciri).
// E: eğik düzlem ışınımı [W/m²] (IAM/kirlenme öncesi, gölge sonrası toplam), Ta: hava sıcaklığı [°C], ws: rüzgâr hızı [m/s].
// Rüzgâr hızı iklim dosyasında genellikle 10 m yüksekliğindedir; katsayılar bu kabulle seçilmelidir (belgeye bakın).
import { t } from '../i18n.js';

const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** Ayar değeri: boş / null alan 0 değil, varsayılan sayılır */
const opt = (v, d) => (v === '' || v == null ? d : fin(+String(v).replace(',', '.'), d));

export const FAIMAN_DEFAULTS = Object.freeze({ u0: 25.0, u1: 6.84 });
export const PVSYST_DEFAULTS = Object.freeze({ uc: 29.0, uv: 0.0, etaM: 0.1, alpha: 0.9 });
/** PVsyst Uc/Uv hazır değerleri (montaj türüne göre; genel kabul) */
export const PVSYST_PRESETS = Object.freeze({
  serbest: Object.freeze({ uc: 29, uv: 0, label: t('Serbest sehpa (arkası açık)') }),
  yari: Object.freeze({ uc: 20, uv: 0, label: t('Yarı tümleşik (arkası kısmen kapalı)') }),
  tumlesik: Object.freeze({ uc: 15, uv: 0, label: t('Çatıya tümleşik (arkası yalıtımlı)') }),
});
/** SAPM katsayıları (King ve ark. 2004, tablo 1; pvlib TEMPERATURE_MODEL_PARAMETERS ile aynı) */
export const SAPM_PRESETS = Object.freeze({
  open_rack_glass_glass: Object.freeze({ a: -3.47, b: -0.0594, deltaT: 3, label: t('Açık sehpa, cam/cam') }),
  close_mount_glass_glass: Object.freeze({ a: -2.98, b: -0.0471, deltaT: 1, label: t('Yakın montaj, cam/cam') }),
  open_rack_glass_polymer: Object.freeze({ a: -3.56, b: -0.075, deltaT: 3, label: t('Açık sehpa, cam/polimer') }),
  insulated_back_glass_polymer: Object.freeze({ a: -2.81, b: -0.0455, deltaT: 0, label: t('Arkası yalıtımlı, cam/polimer') }),
});
export const TEMP_MODELS = Object.freeze({ faiman: 'Faiman (IEC 61853-2)', pvsyst: 'PVsyst Uc/Uv', sapm: 'SAPM (Sandia)', noct: t('NOCT basit') });

/** Faiman modeli [°C] */
export function faiman(E, Ta, ws = 1, u0 = FAIMAN_DEFAULTS.u0, u1 = FAIMAN_DEFAULTS.u1) {
  const w = Math.max(0, fin(ws, 1));
  const U = u0 + u1 * w;
  return Ta + Math.max(0, E) / (U > 0 ? U : 1e-9);
}

/** PVsyst ısıl dengesi [°C] */
export function pvsystCell(E, Ta, ws = 1, { uc = PVSYST_DEFAULTS.uc, uv = PVSYST_DEFAULTS.uv, etaM = PVSYST_DEFAULTS.etaM, alpha = PVSYST_DEFAULTS.alpha } = {}) {
  const w = Math.max(0, fin(ws, 1));
  const U = uc + uv * w;
  return Ta + (alpha * Math.max(0, E) * (1 - etaM)) / (U > 0 ? U : 1e-9);
}

/** NOCT basit modeli [°C] */
export function noctCell(E, Ta, noct = 45) {
  return Ta + ((fin(noct, 45) - 20) / 800) * Math.max(0, E);
}

/** SAPM hücre sıcaklığı [°C] */
export function sapmCell(E, Ta, ws = 1, a = -3.56, b = -0.075, deltaT = 3) {
  const e = Math.max(0, E), w = Math.max(0, fin(ws, 1));
  return Ta + e * Math.exp(a + b * w) + (e / 1000) * deltaT;
}

/**
 * Modele göre hücre sıcaklığı işlevi.
 * @param {{model?:'faiman'|'pvsyst'|'sapm'|'noct', u0?, u1?, uc?, uv?, etaM?, alpha?, noct?, preset?, a?, b?, deltaT?}} p
 * @returns {(E:number, Ta:number, ws:number) => number}
 */
export function cellTempFn(p = {}) {
  const m = String(p.model || 'faiman').toLowerCase();
  if (m === 'faiman') {
    const u0 = opt(p.u0, FAIMAN_DEFAULTS.u0), u1 = opt(p.u1, FAIMAN_DEFAULTS.u1);
    return (E, Ta, ws) => faiman(E, Ta, ws, u0, u1);
  }
  if (m === 'pvsyst') {
    const o = { uc: opt(p.uc, PVSYST_DEFAULTS.uc), uv: opt(p.uv, PVSYST_DEFAULTS.uv), etaM: opt(p.etaM, PVSYST_DEFAULTS.etaM), alpha: opt(p.alpha, PVSYST_DEFAULTS.alpha) };
    return (E, Ta, ws) => pvsystCell(E, Ta, ws, o);
  }
  if (m === 'noct') { const n = opt(p.noct, 45); return (E, Ta) => noctCell(E, Ta, n); }
  if (m === 'sapm') {
    const pre = SAPM_PRESETS[p.preset] || SAPM_PRESETS.open_rack_glass_polymer;
    const a = opt(p.a, pre.a), b = opt(p.b, pre.b), dT = opt(p.deltaT, pre.deltaT);
    return (E, Ta, ws) => sapmCell(E, Ta, ws, a, b, dT);
  }
  throw new Error(t('Bilinmeyen hücre sıcaklığı modeli: {model}', { model: p.model }));
}

/**
 * Seri hesap. Eksik hava sıcaklığı 20 °C (ya da opts.TaDefault), eksik rüzgâr 1 m/s alınır.
 * @returns {Float64Array}
 */
export function cellTempSeries(E, Ta, ws, p = {}, { TaDefault = 20, wsDefault = 1 } = {}) {
  const f = cellTempFn(p);
  const n = E.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ta = Ta && Number.isFinite(Ta[i]) ? Ta[i] : TaDefault;
    const w = ws && Number.isFinite(ws[i]) ? ws[i] : wsDefault;
    out[i] = f(Number.isFinite(E[i]) ? E[i] : 0, ta, w);
  }
  return out;
}
