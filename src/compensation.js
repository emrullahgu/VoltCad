// Reaktif güç kompanzasyonu: gerekli güç, kademe planı, paralel rezonans kontrolü, filtreli (detuned) reaktör
//   Qc = P·(tanφ1 − tanφ2)
//   Paralel rezonans harmonik mertebesi (bara): h_r ≈ √(Sk / Qc)   (Sk: baradaki kısa devre gücü, ör. trafo için Sr·100/uk)
//   Filtreli kademe (reaktör oranı p = XL/XC): rezonans frekansı fr = f/√p, kondansatör gerilimi Uc = Un/(1−p),
//   verilen reaktif güç Q = Qr·(Un/Ur)² / (1−p)   (Qr: kondansatörün Ur anma gerilimindeki gücü)

import { t } from './i18n.js';
import { given } from './verdict.js';

/** Olabilirlik sınırları (program ölçütü, standart değeri değildir): üstü yazım / birim hatasıdır */
export const HUGE = 1e6, STEP_MAX = 100;

/**
 * Hesap penceresi girdi denetimi: P > 0, 0 < cosφ ≤ 1, reaktör oranı 0 ≤ p < %100, gerilimler > 0. Sorun yoksa null, varsa gerekçe.
 * (tanOf aralık dışı cosφ'yi sessizce kırpar; kullanıcı girdisi bu yüzden önce buradan geçer.)
 */
export function compInputError({ P, c1, c2, n = 1, p = 0, Un = 400 } = {}) {
  if (!(+P > 0)) return t('Aktif güç P > 0 olmalı');
  if (+P >= HUGE) return t('{v} olanaksız büyük — değeri ve birimini denetleyin', { v: t('Aktif güç P [kW]') });
  for (const c of [c1, c2]) if (!(+c > 0 && +c <= 1)) return t('cos φ 0 ile 1 arasında olmalı (ör. 0,85)');
  if (!(+n >= 1)) return t('Kademe sayısı en az 1 olmalı');
  if (!Number.isInteger(+n)) return t('{alan}: tam sayı olmalı (girilen "{v}")', { alan: t('Kademe sayısı'), v: String(n) });
  if (+n > STEP_MAX) return t('Kademe sayısı en çok {n} olabilir', { n: STEP_MAX }); // plan dizisi kademe sayısı kadar büyür
  if (!(+p >= 0 && +p < 100)) return t('Reaktör oranı p %0 ile %100 arasında olmalı');
  // reaktörlü kademede kondansatör gerilimi Un'den gelir: boş Un 400 V sayılıp Uc ≤ Ur onaylanmaz
  if ((+p > 0 || (Un !== '' && Un != null)) && !(+Un > 0 && +Un < HUGE)) return t('Şebeke gerilimi Un > 0 olmalı');
  return null;
}

export const tanOf = (c) => Math.tan(Math.acos(Math.min(1, Math.max(0.01, c))));
export const requiredQc = (P, c1, c2) => P * (tanOf(c1) - tanOf(c2));

/** Kademe deseni ağırlıkları: '1:1:1…', '1:2:2…', '1:2:4:4…' */
export function stepWeights(pattern, n) {
  n = Math.max(1, Math.round(n));
  if (pattern === '1:1') return Array(n).fill(1);
  if (pattern === '1:2:4') return Array.from({ length: n }, (_, i) => (i === 0 ? 1 : i === 1 ? 2 : 4));
  return Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 2)); // 1:2:2…
}

/** Kademe planı: birim adım = Qc / Σağırlık (isteğe bağlı yukarı yuvarlama adımı) */
export function stepPlan(Qc, pattern, n, roundTo = 0) {
  const w = stepWeights(pattern, n);
  const sum = w.reduce((a, b) => a + b, 0);
  let unit = Qc / sum;
  if (roundTo > 0) unit = Math.ceil(unit / roundTo - 1e-9) * roundTo;
  const steps = w.map((k) => k * unit);
  return { unit, steps, total: steps.reduce((a, b) => a + b, 0), levels: sum, resolution: unit };
}

/** Paralel rezonans mertebesi ve yakın harmonik uyarısı (±%10 yakınlık kabulü) */
export function resonance(SkMVA, QkVAr, orders = [5, 7, 11, 13], f = 50) {
  if (!(SkMVA > 0) || !(QkVAr > 0)) return null;
  const hr = Math.sqrt((SkMVA * 1000) / QkVAr);
  const near = orders.filter((h) => Math.abs(hr - h) <= 0.1 * h);
  return { hr, fr: hr * f, near };
}

/** Filtreli (detuned) kademe */
export function detuned({ p, f = 50, Un = 400, Qr, Ur }) {
  if (!(+p > 0 && +p < 100)) return null; // p = 0: reaktörsüz; p ≥ %100: anlamsız
  const pp = p / 100;
  const fr = f / Math.sqrt(pp);
  const Uc = Un / (1 - pp);
  const Q = Qr > 0 && Ur > 0 ? (Qr * (Un / Ur) ** 2) / (1 - pp) : null;
  return { fr, hr: fr / f, Uc, Q, ok: !(Ur > 0) || Uc <= Ur + 1e-9 };
}

// ---- Reaktif enerji oranı kontrolü ----
// EPDK tüketici mevzuatındaki reaktif enerji sınırları: çekilen endüktif reaktif enerji / aktif enerji ve verilen kapasitif
// reaktif enerji / aktif enerji oranları. Varsayılan sınırlar (endüktif %20, kapasitif %15) yürürlükteki yönetmelikten
// ve dağıtım şirketinin bağlantı şartlarından doğrulanmalı; değiştirilebilir parametredir.
export const REACTIVE_LIMITS = { ind: 20, cap: 15 };

/** Hedef cos φ için ulaşılabilecek endüktif oran (%) = 100·tanφ ve bu oranı sağlayan en düşük cos φ */
export function cosForRatio(ratioPct) { return Math.cos(Math.atan(ratioPct / 100)); }

/**
 * Ölçülen (veya hedef) enerjilerle oran kontrolü.
 * Girilmemiş (ya da eksi) okuma 0 sayılmaz: ilgili oran ve yargı null döner ("okuma girilmedi").
 * @param {object} o {Wa: aktif kWh, Wri: endüktif kvarh, Wrc: kapasitif kvarh, ind, cap: sınırlar %}
 */
export function reactiveCheck({ Wa, Wri, Wrc, ind = REACTIVE_LIMITS.ind, cap = REACTIVE_LIMITS.cap }) {
  if (!(+Wa > 0)) return null;
  const ratio = (v) => (given(v) && +v >= 0 ? (100 * +v) / +Wa : null);
  const ri = ratio(Wri), rc = ratio(Wrc);
  return { ri, rc, okInd: ri == null || ind == null ? null : ri <= ind + 1e-9, okCap: rc == null || cap == null ? null : rc <= cap + 1e-9, ind, cap, cosMinInd: ind == null ? null : cosForRatio(ind) };
}
