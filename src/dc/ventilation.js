// Akü odası havalandırması — IEC 62485-2 (sabit aküler) — saf mantık, DOM yok.
// Arayüz: src/ext/dcsys.js (AKUBOYUT → Havalandırma) · Belge: docs/features/dcsys.md
//
// Yeniden türetilmiş bağıntılar (madde numaraları baskıya göre doğrulanmalı; IEC 62485-2:2010 §7):
//   Gerekli hava debisi   Q = v · q · s · n · Igas · Crt · 10⁻³   [m³/h]
//       v = (100 − 4)/4 = 24   hidrojeni %4 alt patlama sınırının altına seyreltme oranı
//       q = 0,42·10⁻³ m³/Ah    1 Ah'de açığa çıkan hidrojen (20 °C, 1013 hPa)
//       s = 5                  genel güvenlik çarpanı
//       → v·q·s = 0,0504 ≈ 0,05 m³/Ah:  Q = 0,05 · n · Igas · Crt · 10⁻³
//   Igas = Ifloat|boost · fg · fs  [mA/Ah]  (gaz üreten akım: şarj akımı × gaz emisyon çarpanı × güvenlik çarpanı)
//   n: hücre sayısı, Crt: anma kapasitesi [Ah] (kurşun-asit C10, Ni-Cd C5 — Uend'e göre)
//   Doğal havalandırma açıklığı (giriş ve çıkış, hava hızı 0,1 m/s kabulü):  A = 28 · Q  [cm²]
//   Akü yakınında güvenlik mesafesi (yarıküresel yayılım):  d = 28,8 · ∛Igas · ∛Crt  [mm]
// Igas için verilen değerler TİPİKTİR (standart tablosundan kullanıcı doğrulamalıdır).
import { CHEMS } from './battery.js';
import { t } from '../i18n.js';
import { alanDenetimi } from '../karar.js';

export const VENT_REF = {
  std: 'IEC 62485-2 (EN IEC 62485-2)',
  Q: 'Q = 0,05 · n · Igas · Crt · 10⁻³ m³/h',
  A: t('A = 28 · Q cm² (doğal havalandırma)'),
  d: 'd = 28,8 · ∛Igas · ∛Crt mm',
  verify: t('Madde numaraları ve Igas tablo değerleri baskıya göre doğrulanmalı.'),
};
export const V_DILUTION = 24, Q_H2 = 0.42e-3, S_SAFETY = 5;
export const VQS = V_DILUTION * Q_H2 * S_SAFETY; // 0,0504

const numOr = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/**
 * Gerekli havalandırma.
 * @param {{n, Crt_Ah, Igas?: number, Icharge?: number, fg?: number, fs?: number, chem?, mode?: 'float'|'boost', exact?: boolean}} p
 *   Igas doğrudan [mA/Ah] ya da Icharge · fg · fs; ikisi de yoksa kimya profilinin tipik değeri (uyarıyla).
 *   exact: true → v·q·s = 0,0504 kullanılır; varsayılan standarttaki yuvarlanmış 0,05.
 */
export function ventilation(p = {}) {
  const errors = [], warnings = [];
  const n = numOr(p.n), C = numOr(p.Crt_Ah);
  if (!(n > 0)) errors.push(t('Hücre sayısı n pozitif olmalı'));
  if (!(C > 0)) errors.push(t('Anma kapasitesi Crt pozitif olmalı'));
  errors.push(...alanDenetimi([[p.Igas, 'Igas [mA/Ah]', 0, 1000, { acik: true, bos: true }]]));
  let Igas = numOr(p.Igas), src = 'girdi';
  if (!(Igas > 0)) {
    const Ic = numOr(p.Icharge), fg = numOr(p.fg), fs = numOr(p.fs, 5);
    if (Ic > 0 && fg > 0) { Igas = Ic * fg * fs; src = `Icharge·fg·fs = ${Ic}·${fg}·${fs}`; }
    else {
      const ch = CHEMS[p.chem] || CHEMS['PbA-VRLA'];
      Igas = p.mode === 'boost' ? ch.IgasBoost : ch.IgasFloat;
      src = t('tipik ({label}, {mode})', { label: ch.label, mode: p.mode === 'boost' ? t('hızlı şarj') : t('tampon şarj') });
      warnings.push(t('Igas tipik değerden alındı — IEC 62485-2 tablosundan / üretici verisinden doğrulayın'));
    }
  }
  if (errors.length) return { ok: false, errors, warnings };
  const k = p.exact ? VQS : 0.05;
  const Q = k * n * Igas * C * 1e-3;
  const A = 28 * Q;
  const d = 28.8 * Math.cbrt(Igas) * Math.cbrt(C);
  return { ok: true, errors, warnings, n, Crt: C, Igas, IgasSrc: src, k, Q_m3h: Q, A_cm2: A, d_mm: d };
}
