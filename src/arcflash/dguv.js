// Ark parlaması — Avrupa yaklaşımı (DGUV-I 203-077, kutu testi / APC sınıfları) ve DC ark (Doan) — saf mantık.
//
// DGUV-I 203-077 (09/2020) yöntemi (yeniden yazım; DGUV Excel aracı kopyalanmaz):
//   Beklenen ark enerjisi          W_LB  = kP · S"k · tk,     S"k = √3 · Un · I"k3   (kP: normalleştirilmiş ark gücü)
//   Sınıfın eşdeğer dayanımı       W_LBäq = W_LP · (a / a_test)^k · kT      (a ≥ a_test için)
//      W_LP  : kutu testi sınıfının (APC 1 / APC 2, IEC 61482-1-2) test ark enerjisi
//      a     : çalışma mesafesi, a_test: test mesafesi, k = 2, kT: iletim katsayısı
//      kT = 1,0 küçük kapalı hacim (en olumsuz, varsayılan); 1,5–1,9 daha büyük hacim / yalnız arka duvar; 2,4 açık ark
//   Değerlendirme: W_LB ≤ W_LBäq → o sınıf yeterli. Hiçbir sınıf yetmiyorsa teknik / örgütsel önlem gerekir.
//   Tüm sayısal varsayılanlar data/arcflash/dguv-203-077.json içindedir ve "DOĞRULANACAK VARSAYILAN" olarak işaretlidir.
//   Bu yöntem IEEE 1584 ile KARIŞTIRILMAZ: sonuç ayrı tabloda, ayrı etiket alanı olmadan raporlanır.
//
// DC ark (IEEE 1584'te DC yöntemi YOKTUR):
//   Doan "en büyük güç" yöntemi (NFPA 70E Ek D, D.5.1 — madde no baskıya göre doğrulanmalı):
//     Iarc = 0,5 · Ibf (en büyük güç aktarımı varsayımı)
//     E [cal/cm²] = 0,01 · Vsys [V] · Iarc [A] · Tarc [s] / D² [cm]
//   Muhafaza içi ark ("arc-in-a-box") için Ek D yaklaşık 3 kat çarpan önerir (isteğe bağlı, açıkça etiketlenir).
import G from '../../data/arcflash/dguv-203-077.json' with { type: 'json' };
import { D_MAX_MM, J_PER_CAL } from './ieee1584.js';
import { t, tOut, fmtNum } from '../i18n.js';

export const DGUV = G;
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** DGUV ayarlarının varsayılanı (proje verisinde saklanır, kullanıcı değiştirebilir) */
export const DGUV_REV = 2;
export function defaultDguvSettings() {
  return {
    rev: DGUV_REV,
    classes: G.classes.map((c) => ({ ...c })),
    a_test_mm: G.a_test_mm,
    kOpen: G.transmissionExponent.open, kBox: G.transmissionExponent.box,
    kT: G.deviceFactor.default,
    kPa: G.kP.a, kPb: G.kP.b,
    verified: false,
  };
}

/** Eski (kT'ye bölen) ayarları günceller: üs, kT ve eski sınıf enerjileri yeni varsayılana döner; kullanıcının kendi sınıfları ve kP katsayıları korunur */
export function upgradeDguvSettings(raw) {
  const d = defaultDguvSettings();
  if (!raw || typeof raw !== 'object') return d;
  const OLD = { APC1: 158, APC2: 318 };
  const classes = Array.isArray(raw.classes) && raw.classes.length ? raw.classes.map((c) => (OLD[c?.key] === +c?.W_LP_kJ ? { ...c, W_LP_kJ: d.classes.find((x) => x.key === c.key)?.W_LP_kJ ?? c.W_LP_kJ } : { ...c })) : d.classes;
  return { ...raw, classes, rev: DGUV_REV, kOpen: d.kOpen, kBox: d.kBox, kT: d.kT };
}

/** Ark gücü kaynağın verebileceğinin (S"k/2) üstüne çıkamaz */
export const KP_MAX = 0.5;
/** kP üst sınır yaklaşımı a/(R/X)^b, en çok 0,5; R/X geçersizse null */
export function kPof(RX, s = defaultDguvSettings()) {
  if (!fin(RX) || RX <= 0) return null;
  return Math.min(KP_MAX, s.kPa / RX ** s.kPb);
}

/**
 * DGUV değerlendirmesi.
 * @param {{Un_V, Ik3_kA, tk_s, a_mm, RX?, kP?, box?: boolean, kT?, settings?}} p
 * @returns {{ok, errors, warnings, W_LB_kJ, kP, Sk_MVA, classes: [{key, label, W_LBaeq_kJ, pass: true|false|null}], pick: string|null, unverified}}
 */
export function dguvAssess(p) {
  const s = { ...defaultDguvSettings(), ...(p.settings || {}) };
  const errors = [], warnings = [];
  const Un = +p.Un_V, Ik = +p.Ik3_kA, tk = +p.tk_s, a = +p.a_mm;
  if (!(Un > 0)) errors.push(t('Un pozitif olmalı'));
  if (!(Ik > 0)) errors.push(t('I"k3 pozitif olmalı'));
  if (!(tk > 0)) errors.push(t('Ark süresi tk pozitif olmalı (koruma açma süresi)'));
  if (!(a > 0)) errors.push(t('Çalışma mesafesi a pozitif olmalı'));
  else if (a > D_MAX_MM) errors.push(t('Çalışma mesafesi {v} mm olanaksız büyük — birimi (mm) denetleyin', { v: a }));
  let kP = fin(p.kP) && p.kP > 0 ? +p.kP : kPof(+p.RX, s);
  if (kP == null) errors.push(t('kP için R/X ya da doğrudan kP girin'));
  const [kTmin, kTmax] = G.deviceFactor.range;
  const kT = p.kT == null || p.kT === '' ? +s.kT : +p.kT;
  if (!(kT >= kTmin && kT <= kTmax)) errors.push(t('kT {min} ile {max} arasında olmalı', { min: kTmin, max: kTmax }));
  if (errors.length) return { ok: false, errors, warnings, classes: [], pick: null, unverified: true };
  if (Un > 1000) warnings.push(t('DGUV-I 203-077 kutu testi değerlendirmesi AG içindir; OG için uygun değil'));
  const Sk = Math.sqrt(3) * Un * Ik * 1000; // VA
  const W_LB = (kP * Sk * tk) / 1000; // kJ
  const k = p.box === false ? s.kOpen : s.kBox;
  // a < a_test bağıntının geçerlilik aralığı dışında: enerji zaten aşılıyorsa yetersiz, aşılmıyorsa kontrol edilemedi (pass null)
  const near = a < s.a_test_mm - 1e-9 || Un > 1000; // OG: kutu testi sınıfları geçerli değil, "yeterli" denemez
  const classes = s.classes.map((c) => {
    const W = (c.W_LP_kJ * (a / s.a_test_mm) ** k) * kT;
    return { key: c.key, label: c.label, W_LP_kJ: c.W_LP_kJ, W_LBaeq_kJ: W, pass: W_LB <= W ? (near ? null : true) : false };
  });
  if (a < s.a_test_mm - 1e-9) warnings.push(t('a = {a} mm < {a_test} mm: bağıntı yalnız a ≥ {a_test} mm için verilmiştir', { a, a_test: s.a_test_mm }));
  if (fin(p.kP) && p.kP > KP_MAX) warnings.push(t('Girilen kP = {v} olanaksız: ark gücü kısa devre gücünün yarısını aşamaz (kP ≤ 0,5)', { v: fmtNum(p.kP, 3) }));
  else if (!(fin(p.kP) && p.kP > 0) && kP === KP_MAX) warnings.push(t('R/X = {v} çok düşük: kP üst sınırı 0,5 alındı, R/X değerini denetleyin', { v: fmtNum(+p.RX, 4) }));
  const pick = classes.find((c) => c.pass)?.key ?? null;
  if (classes.every((c) => c.pass === false)) warnings.push(t('Hiçbir kutu testi sınıfı beklenen ark enerjisini karşılamıyor — teknik / örgütsel önlem gerekir'));
  const unverified = !s.verified || s.classes.some((c) => c.verified === false);
  if (unverified) warnings.push(t('DGUV sınıf değerleri ve katsayıları "doğrulanacak varsayılan" — kullanıcı doğrulaması gerekir'));
  return { ok: true, errors, warnings, W_LB_kJ: W_LB, kP, k, kT, Sk_MVA: Sk / 1e6, classes, pick, unverified };
}

/**
 * DC ark — Doan yöntemi.
 * @param {{Vsys_V, Ibf_kA, T_s, D_mm, box?: boolean, boxFactor?: number}} p
 * @returns {{ok, errors, Iarc_kA, E_cal, E_J, AFB_mm, factor, method, note, noteOut}}  note: arayüz dili, noteOut: çıktı dili (rapor)
 */
export function dcDoan(p) {
  const errors = [];
  const V = +p.Vsys_V, Ibf = +p.Ibf_kA, T = +p.T_s, D = +p.D_mm;
  if (!(V > 0)) errors.push(t('Vsys pozitif olmalı'));
  if (!(Ibf > 0)) errors.push(t('Ibf pozitif olmalı'));
  if (!(T > 0)) errors.push(t('Ark süresi pozitif olmalı'));
  if (!(D > 0)) errors.push(t('Çalışma mesafesi pozitif olmalı'));
  else if (D > D_MAX_MM) errors.push(t('Çalışma mesafesi {v} mm olanaksız büyük — birimi (mm) denetleyin', { v: D }));
  if (errors.length) return { ok: false, errors };
  const factor = p.box ? (fin(p.boxFactor) && p.boxFactor > 0 ? +p.boxFactor : 3) : 1;
  const Iarc = 0.5 * Ibf; // kA
  const Dcm = D / 10;
  const k = 0.01 * V * Iarc * 1000 * T * factor; // cal·cm²/cm² → E·D²
  const E_cal = k / Dcm ** 2;
  const AFB_mm = Math.sqrt(k / 1.2) * 10; // E = 1,2 cal/cm² mesafesi
  return {
    ok: true, errors, Iarc_kA: Iarc, E_cal, E_J: E_cal * J_PER_CAL, AFB_mm, factor,
    method: 'Doan (NFPA 70E Ek D.5.1), Iarc = 0,5·Ibf',
    note: t('IEEE 1584\'te DC yöntemi yoktur. Doan yöntemi açık hava içindir{v}.', { v: factor !== 1 ? t('; muhafaza içi ark için ×{factor} çarpanı uygulandı (Ek D önerisi)', { factor }) : '' }),
    noteOut: tOut('IEEE 1584\'te DC yöntemi yoktur. Doan yöntemi açık hava içindir{v}.', { v: factor !== 1 ? tOut('; muhafaza içi ark için ×{factor} çarpanı uygulandı (Ek D önerisi)', { factor }) : '' }),
  };
}
