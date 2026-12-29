// DC ark parlaması — saf mantık, DOM yok. Arayüz: src/ext/dcsys.js (DCKISADEVRE) · Belge: docs/features/dcsys.md
//
// IEEE 1584-2018'de DC yöntemi yoktur. İki yöntem verilir:
//
// 1) Doan "en büyük güç" yöntemi (D. R. Doan, IEEE Trans. Ind. Appl. 2010; NFPA 70E Ek D'de bilgi amaçlı yer alır —
//    madde numarası baskıya göre doğrulanmalı). MUHAFAZAKÂR YAKLAŞIM: ark direnci sistem direncine eşit kabul edilir,
//    böylece arka aktarılan güç en büyüktür:
//      Iarc = 0,5 · Ibf,   Parc = 0,25 · Vsys · Ibf
//      E [cal/cm²] = 0,01 · Vsys [V] · Iarc [A] · T [s] / D² [cm]   (açık hava, küresel yayılım; 1/(8π) ≈ 0,01 yuvarlaması)
//    Muhafaza içi ark için ~3 kat çarpan önerilir (isteğe bağlı, etikette yazılır). Hesap src/arcflash/dguv.js dcDoan ile
//    aynıdır (tek kaynak); bu modül yöntem etiketini ve sınır kontrollerini ekler.
//
// 2) Stokes–Oppenlander ark gerilimi modeli (A. D. Stokes, W. T. Oppenlander, IEEE Trans. Ind. Appl. 1991; DC ark enerjisi
//    için R. F. Ammerman ve diğ., IEEE Trans. Ind. Appl. 2010 yaklaşımı) — isteğe bağlı, yinelemeli:
//      Varc = (20 + 0,534 · z) · Iarc^0,12          z: elektrot aralığı [mm], Iarc [A]
//      Iarc = (Vsys − Varc) / Rsys,  Rsys = Vsys / Ibf
//      Parc = Varc · Iarc
//      açık hava:   E [J/cm²] = Parc · T / (4π · D²)                D [cm]
//      muhafaza:    E [J/cm²] = k · Parc · T / (a² + D²)            a [cm], k: muhafaza katsayıları (DOĞRULANACAK VARSAYILAN:
//                                                                  a = 10 cm, k = 0,127; kullanıcı kaynağından doğrulanmalı)
//    Bağıntı yalnız geçiş akımının üstünde geçerlidir: It = 10 + 0,2 · z [A]. Altında ark gerilimi akım azaldıkça yükselir;
//    bulunan çalışma noktası kararlı değildir → sonuç verilmez, gerekçe yazılır (Doan kullanılmalı).
//    Diğer aralık aşımlarında uyarı verilir.
//
// Ark parlaması sınırı (AFB): E = 5,0 J/cm² (1,2 cal/cm²) uzaklığı.
import { dcDoan } from './dguv.js';
import { D_MAX_MM, J_PER_CAL } from './ieee1584.js';
import { t, tOut, numIn } from '../i18n.js';
import { alanDenetimi } from '../karar.js';

export const AFB_J = 5.0;
export const DC_ARC_METHODS = {
  doan: t('Doan (en büyük güç) — muhafazakâr yaklaşım'),
  stokes: 'Stokes–Oppenlander (yinelemeli ark gerilimi)',
};
/** Muhafaza katsayıları: DOĞRULANACAK VARSAYILAN (kaynak yayında baskıya göre değişebilir) */
export const BOX_DEFAULTS = { a_mm: 100, k: 0.127, unverified: true };

const numOr = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/**
 * Doan yöntemi — etiketli sonuç.
 * @param {{Vsys_V, Ibf_kA, T_s, D_mm, box?, boxFactor?}} p
 */
export function doanArc(p = {}) {
  const r = dcDoan(p);
  if (!r.ok) return { ...r, method: 'doan', label: DC_ARC_METHODS.doan, conservative: true };
  return {
    ...r, method: 'doan', methodText: r.method, label: DC_ARC_METHODS.doan, conservative: true, warnings: [],
    Varc_V: +p.Vsys_V / 2, Parc_kW: (+p.Vsys_V / 2) * r.Iarc_kA, Rsys_ohm: +p.Vsys_V / (+p.Ibf_kA * 1000),
    labelText: tOut('Yöntem: Doan (muhafazakâr yaklaşım, Iarc = 0,5·Ibf){v}', { v: r.factor !== 1 ? tOut(', muhafaza çarpanı ×{factor}', { factor: r.factor }) : '' }),
  };
}

/** Stokes–Oppenlander ark gerilimi [V] */
export const stokesVarc = (I_A, z_mm) => (20 + 0.534 * z_mm) * Math.pow(Math.max(I_A, 1e-9), 0.12);

/**
 * Stokes–Oppenlander yinelemeli DC ark hesabı.
 * @param {{Vsys_V, Ibf_kA, gap_mm, T_s, D_mm, box?: boolean, a_mm?, k?}} p
 */
export function stokesArc(p = {}) {
  const errors = [], warnings = [];
  const V = numOr(p.Vsys_V), Ibf = numOr(p.Ibf_kA), z = numOr(p.gap_mm), T = numOr(p.T_s), D = numOr(p.D_mm);
  if (!(V > 0)) errors.push(t('Vsys pozitif olmalı'));
  if (!(Ibf > 0)) errors.push(t('Ibf pozitif olmalı'));
  if (!(z > 0)) errors.push(t('Elektrot aralığı pozitif olmalı'));
  if (!(T > 0)) errors.push(t('Ark süresi pozitif olmalı'));
  if (!(D > 0)) errors.push(t('Çalışma mesafesi pozitif olmalı'));
  else if (D > D_MAX_MM) errors.push(t('Çalışma mesafesi {v} mm olanaksız büyük — birimi (mm) denetleyin', { v: D }));
  // k = 0 enerjiyi ve sınırı 0 gösterirdi; boş alan varsayılandır
  if (p.box) errors.push(...alanDenetimi([[p.a_mm, t('Muhafaza a [mm]'), 0, 5000, { acik: true, bos: true }], [p.k, t('Muhafaza k'), 0, 10, { acik: true, bos: true }]]));
  if (errors.length) return { ok: false, errors, method: 'stokes', label: DC_ARC_METHODS.stokes };
  const Ibf_A = Ibf * 1000, R = V / Ibf_A;
  // g(I) = V − R·I − Varc(I) azalan; kök (0, Ibf) aralığında ikiye bölme
  const g = (I) => V - R * I - stokesVarc(I, z);
  let sustained = true, I = 0;
  if (g(Ibf_A * 1e-6) <= 0) { sustained = false; }
  else {
    // g tekdüze azalır (R·I ve Varc birlikte artar): tek kök
    let lo = Ibf_A * 1e-6, hi = Ibf_A;
    for (let k = 0; k < 200; k++) { const m = (lo + hi) / 2; if (g(m) > 0) lo = m; else hi = m; }
    I = (lo + hi) / 2;
  }
  if (!sustained || !(I > 0)) {
    return { ok: true, method: 'stokes', label: DC_ARC_METHODS.stokes, sustained: false, errors, warnings: [t('Ark sürmez: sistem gerilimi ark gerilimini karşılamıyor (Varc ≥ Vsys)')],
      Iarc_kA: 0, Varc_V: null, Parc_kW: 0, E_J: 0, E_cal: 0, AFB_mm: 0, labelText: tOut('Yöntem: Stokes–Oppenlander — ark sürmez') };
  }
  const It = 10 + 0.2 * z;
  if (I < It) return { ok: false, method: 'stokes', label: DC_ARC_METHODS.stokes, belowTransition: true, It_A: It, warnings,
    errors: [t('Ark akımı {I} A, Stokes–Oppenlander bağıntısının alt sınırı It = 10 + 0,2·z = {It} A altında: model geçersiz — Doan yöntemini kullanın', { I: numIn(t, I, 1), It: numIn(t, It, 1) })] };
  const Varc = stokesVarc(I, z), P = Varc * I; // W
  const Dcm = D / 10;
  const box = !!p.box;
  const a_cm = numOr(p.a_mm, BOX_DEFAULTS.a_mm) / 10, kb = numOr(p.k, BOX_DEFAULTS.k);
  let E_J, AFB_mm;
  if (box) {
    E_J = (kb * P * T) / (a_cm * a_cm + Dcm * Dcm);
    const d2 = (kb * P * T) / AFB_J - a_cm * a_cm;
    AFB_mm = d2 > 0 ? Math.sqrt(d2) * 10 : 0;
    if (numOr(p.a_mm) == null || numOr(p.k) == null) warnings.push(t('Muhafaza katsayıları (a = 10 cm, k = 0,127) doğrulanacak varsayılandır'));
  } else {
    E_J = (P * T) / (4 * Math.PI * Dcm * Dcm);
    AFB_mm = Math.sqrt((P * T) / (4 * Math.PI * AFB_J)) * 10;
  }
  if (z < 5 || z > 500) warnings.push(t('Elektrot aralığı {z} mm, modelin ölçüm aralığı dışında olabilir', { z }));
  if (I < 100 || I > 100e3) warnings.push(t('Ark akımı modelin ölçüm aralığı dışında olabilir'));
  return {
    ok: true, method: 'stokes', label: DC_ARC_METHODS.stokes, sustained: true, errors, warnings, box,
    Iarc_kA: I / 1000, Varc_V: Varc, Rarc_ohm: Varc / I, Rsys_ohm: R, Parc_kW: P / 1000,
    E_J, E_cal: E_J / J_PER_CAL, AFB_mm,
    labelText: tOut('Yöntem: Stokes–Oppenlander (z = {z} mm{v})', { z, v: box ? tOut(', muhafaza') : tOut(', açık hava') }),
  };
}

/**
 * Seçilen yönteme göre DC ark. method: 'doan' (varsayılan) | 'stokes' | 'both' (ikisi; Doan etiket için esas).
 * @returns {{ok, method, doan?, stokes?, main}}  main: etikete yazılan sonuç
 */
export function dcArc(p = {}) {
  const m = p.method || 'doan';
  const out = { method: m };
  if (m === 'doan' || m === 'both') out.doan = doanArc(p);
  if (m === 'stokes' || m === 'both') out.stokes = stokesArc(p);
  out.main = m === 'stokes' ? out.stokes : out.doan;
  out.ok = !!out.main?.ok;
  return out;
}
