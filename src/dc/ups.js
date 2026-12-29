// KGK (UPS) akü özerkliği — saf mantık, DOM yok. Arayüz: src/ext/dcsys.js (AKUBOYUT → KGK) · Belge: docs/features/dcsys.md
//
// IEC 62040-3, KGK'nın "depolanmış enerji süresi"ni (stored energy time / özerklik) tanımlar ve belirtilen yükte deneyle
// doğrulanmasını ister (tanım ve deney maddeleri baskıya göre doğrulanmalı). Bu modül tasarım aşamasında özerkliği
// tahmin eder (yeniden türetilmiş bağıntılar):
//   Akü tarafı güç      Pdc = P / ηinv                                   (P: yükün aktif gücü, ηinv: DC→AC verimi)
//   Akü akımı           Idc = Pdc / (n · Uort),  Uort = (Unom + Uend)/2 hücre başına (ortalama boşalma gerilimi kabulü)
//   Etkin kapasite      Cet = C / (AF · Tt)                               (yaşlanma ve sıcaklık payı)
//   Özerklik (Peukert)  t = H · (Cet / (Idc · H))^k  [h]                  (H: anma boşalma süresi, k: Peukert üssü)
//   Gerekli kapasite    C = Idc · H · (t / H)^(1/k) · AF · Tt
// Üreticinin sabit güç tablosu (W/hücre — süre) girilirse özerklik tablodan log–log ara değerle okunur (tercih edilen yol).
import { CHEMS, unreadable } from './battery.js';
import { t, numIn } from '../i18n.js';
import { alanDenetimi } from '../karar.js';

export const UPS_REF = {
  std: 'IEC 62040-3',
  note: t('Yedekleme süresi tasarım tahminidir; IEC 62040-3 deneyi (belirtilen yük ve ortamda) ve üretici tablosu esastır.'),
};

const numOr = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/** Ortak girdi çözümlemesi */
function base(p) {
  const chem = CHEMS[p.chem] ? p.chem : 'PbA-VRLA';
  const ch = CHEMS[chem];
  const errors = [];
  const P = numOr(p.P_W), eta = numOr(p.eta, 0.94), n = Math.round(numOr(p.n, 0));
  const Vend = numOr(p.Vend, ch.Vend), Vnom = numOr(p.Vnom, ch.Vnom);
  const k = numOr(p.k, ch.peukert), H = numOr(p.H_h, ch.Href);
  const AF = numOr(p.AF, 1), Tt = numOr(p.Tt, 1), strings = numOr(p.strings, 1);
  errors.push(...unreadable(p, [['eta', 'η'], ['Vend', 'Vend'], ['Vnom', 'Vnom'], ['k', 'k'], ['H_h', 'H [h]'], ['AF', 'AF'], ['Tt', 'Tt'], ['strings', t('Paralel dizi')]]));
  const dizi = alanDenetimi([[p.strings, t('Paralel dizi'), 1, 1000, { bos: true }]]).filter(() => Number.isFinite(+p.strings));
  errors.push(...dizi);
  if (!(P > 0)) errors.push(t('Yük gücü P pozitif olmalı'));
  if (!(eta > 0 && eta <= 1)) errors.push(t('Evirici verimi 0–1 aralığında olmalı'));
  if (!(n > 0)) errors.push(t('Seri hücre sayısı n pozitif olmalı'));
  if (!dizi.length && !Number.isInteger(strings)) errors.push(t('Paralel dizi sayısı pozitif tam sayı olmalı'));
  if (!(k >= 1)) errors.push(t('Peukert üssü ≥ 1 olmalı'));
  if (!(H > 0)) errors.push(t('Anma boşalma süresi H pozitif olmalı'));
  if (!(AF > 0 && Tt > 0)) errors.push(t('Tasarım payı, yaşlanma ve sıcaklık çarpanları pozitif olmalı'));
  if (!(Vend > 0 && Vend < Vnom)) errors.push(t('Hücre bitiş gerilimi sıfırdan büyük ve anma geriliminden ({Vnom} V) küçük olmalı', { Vnom }));
  const Uavg = n * (Vnom + Vend) / 2;
  const Pdc = P / eta;
  const Idc = Pdc / Uavg;
  return { chem, ch, errors, P, eta, n, Vend, Vnom, k, H, AF, Tt, strings, Uavg, Pdc, Idc };
}

/**
 * Özerklik tahmini.
 * @param {{P_W, eta?, chem?, n, C_Ah?, strings?, H_h?, k?, Vnom?, Vend?, AF?, Tt?, table?: [t_dk, W_hücre][]}} p
 * @returns {{ok, t_min, sinir?: '≥'|null, t_max?, Idc, Pdc, Uavg, method, ...}}  sinir '≥': t_min alt sınırdır; ok = false iken t_max: süre bundan kısadır
 */
export function upsAutonomy(p = {}) {
  const b = base(p);
  const tab = Array.isArray(p.table) ? p.table.map(([t, w]) => [+t, +w]).filter(([t, w]) => t > 0 && w > 0).sort((x, y) => x[0] - y[0]) : [];
  const table = tab.length >= 2 ? tab : null; // okunabilir iki satır yoksa Peukert yolu
  const C = numOr(p.C_Ah);
  if (!table && !(C > 0)) b.errors.push(t('Akü anma kapasitesi C pozitif olmalı (ya da sabit güç tablosu girin)'));
  if (b.errors.length) return { ok: false, errors: b.errors };
  const warnings = [];
  if (table) {
    // gereken hücre gücü (yaşlanma/sıcaklık payı güçle çarpılır: ömür sonu hücre daha az güç verir)
    const Wcell = (b.Pdc * b.AF * b.Tt) / (b.n * b.strings);
    const ws = table.map((r) => r[1]), ts = table.map((r) => r[0]);
    let tt, sinir = null, t_max = null; // tablo dışı uzatılmaz: süre yalnız sınırıyla verilir
    if (Wcell > ws[0]) { tt = null; t_max = ts[0]; warnings.push(t('Hücre başına güç {Wcell} W, tablonun en kısa süre değerini ({ws} W) aşıyor', { Wcell: numIn(t, Wcell, 1), ws: numIn(t, ws[0]) })); }
    else if (Wcell < ws[ws.length - 1]) { tt = ts[ts.length - 1]; sinir = '≥'; warnings.push(t('Hücre gücü tablonun en uzun süre değerinden küçük: yedekleme süresi ≥ {ts} dk', { ts: ts[ts.length - 1] })); }
    else {
      let j = 0;
      while (j < ws.length - 2 && Wcell < ws[j + 1]) j++;
      const x0 = Math.log(ws[j]), x1 = Math.log(ws[j + 1]), y0 = Math.log(ts[j]), y1 = Math.log(ts[j + 1]);
      tt = Math.exp(y0 + ((Math.log(Wcell) - x0) * (y1 - y0)) / (x1 - x0));
    }
    return { ok: tt != null, errors: tt == null ? [t('Tablo aralığı dışında')] : [], warnings, method: 'table', t_min: tt, sinir, t_max, Wcell, ...pick(b) };
  }
  const Cet = (C * b.strings) / (b.AF * b.Tt);
  const t_h = b.H * Math.pow(Cet / (b.Idc * b.H), b.k);
  if (t_h * 60 < 5) warnings.push(t('Çok kısa yedekleme süresi: Peukert yaklaşımı kısa sürelerde güvenilir değildir — üretici sabit güç tablosunu kullanın'));
  return { ok: true, errors: [], warnings, method: 'peukert', t_min: t_h * 60, Cet, C, ...pick(b) };
}

/**
 * İstenen özerklik için gerekli akü kapasitesi (Peukert) ve enerji.
 * @param {{P_W, t_min, eta?, chem?, n, strings?, H_h?, k?, Vnom?, Vend?, AF?, Tt?, sizes?: number[]}} p
 */
export function upsRequired(p = {}) {
  const b = base(p);
  const tm = numOr(p.t_min);
  if (!(tm > 0)) b.errors.push(t('İstenen yedekleme süresi t pozitif olmalı'));
  if (b.errors.length) return { ok: false, errors: b.errors };
  const warnings = [];
  const C1 = b.Idc * b.H * Math.pow(tm / 60 / b.H, 1 / b.k); // ham (tek dizi)
  const C = (C1 * b.AF * b.Tt) / b.strings;
  const E_Wh = (b.Pdc * tm) / 60;
  const sizes = (p.sizes || []).map(Number).filter((x) => x > 0).sort((a, c) => a - c);
  const pickC = sizes.find((x) => x >= C - 1e-9) ?? null;
  if (tm < 5) warnings.push(t('Çok kısa yedekleme süresi: Peukert yaklaşımı kısa sürelerde güvenilir değildir — üretici sabit güç tablosunu kullanın'));
  return { ok: true, errors: [], warnings, t_min: tm, C_Ah: C, C_raw: C1, E_Wh, pick: pickC, ...pick(b) };
}

const pick = (b) => ({ chem: b.chem, P: b.P, eta: b.eta, n: b.n, strings: b.strings, Vend: b.Vend, Vnom: b.Vnom, k: b.k, H: b.H, AF: b.AF, Tt: b.Tt, Uavg: b.Uavg, Pdc: b.Pdc, Idc: b.Idc });
