// IEC 61660-1 (1997) — santral ve trafo merkezlerindeki DC yardımcı tesislerde kısa devre akımları — saf mantık, DOM yok.
// Belge: docs/features/dcsys.md · Arayüz: src/ext/dcsys.js (DCKISADEVRE)
//
// Yeniden türetilmiş bağıntılar (standart metni kopyalanmamıştır; madde/şekil numaraları 1997 baskısına göredir ve
// kullanıcı tarafından doğrulanmalıdır):
//
//   Standart yaklaşım işlevi (IEC 61660-1 Şekil 2; Denk. 1–3):
//     yükselme   i1(t) = ip · (1 − e^(−t/τ1)) / (1 − e^(−tp/τ1))          0 ≤ t ≤ tp
//     azalma     i2(t) = ip · [(1 − α) · e^(−(t − tp)/τ2) + α],  α = Ik/ip   t ≥ tp
//
//   Kurşun-asit akü (§2.5):
//     EB    = 1,05 · UnB                       (dolu akünün açık devre gerilimi)
//     RBBr  = 0,9 · RB + RBL                   (tepe değerde akü direnci %10 daha küçük alınır)
//     ipB   = EB / RBBr
//     IkB   = 0,95 · EB / (RBBr + 0,1 · RB) = 0,95 · EB / (RB + RBL)   (Denk. 22; arızadan 1 s sonraki değer)
//     1/δB  = 2 / (RBBr/LBBr + 1/TB),  TB = 30 ms (akü zaman sabiti)
//     tpB, τ1B: Şekil 10'dan 1/δB'ye göre okunur. Şekil burada sayısallaştırılmamıştır: değer girilmezse aynı iki kutuplu
//               sistemin (L/R ve TB) fiziksel modelinden kestirilir (bkz. batteryRise) ve "yaklaşık" etiketi taşır.
//     τ2B   = 100 ms
//
//   Üç fazlı köprü doğrultucu (§2.4), AC tarafı empedansı ZN = RN + jXN (AG tarafına indirgenmiş, trafo + şebeke):
//     ρ     = (RN/XN) · (1 + 2·RDBr/(3·RN)) = (RN + 2·RDBr/3) / XN
//     λD    = √[(1 + (RN/XN)²) / (1 + ρ²)]                                   (Şekil 7)
//     IkD   = λD · (3√2/π) · c · UnN / (√3 · ZN)                              (yarı kalıcı DC kısa devre akımı)
//     φD    = arctan(1/ρ)
//     κD    = 1 + (2/π) · e^(−(π/3 + φD)·cot φD) · sin φD · (π/2 − arctan(LDBr/LN))     (Ek A, Denk. 55 = Şekil 8;
//                                                                            RN = RDBr = 0, LDBr = 0 sınırında κD = 2)
//     ipD   = κD · IkD
//     tpD   = (3·κD + 6) ms                (κD ≥ 1,05; LDBr/LN ≤ 1; Denk. 15)
//           = (3·κD + 6 + 4·(LDBr/LN − 1)) ms (κD ≥ 1,05; LDBr/LN > 1; Denk. 16)
//     τ1D   = [2 + (κD − 0,9) · (2,5 + 9·LDBr/LN)] ms                          (κD ≥ 1,05)
//           = [0,7 + (7 − ρ) · (0,1 + 0,2·LDBr/LN)] ms                         (κD < 1,05; alt sınır 0,7 ms)
//     τ2D   = 2 / [(RN/XN)·(0,6 + 0,9·RDBr/RN)] ms = 2·XN / (0,6·RN + 0,9·RDBr) ms   (Denk. 19)
//     Süreler 50 Hz içindir; f ≠ 50 Hz için 50/f ile ölçeklenir.
//     κD < 1,05 ise tepe, yarı kalıcı değere göre ihmal edilir (tpD = Tk); burada eğri için tpD ≈ 3·τ1D alınır ("yaklaşık").
//
//   Toplam akım (§3): kısmi akımlar ortak dal varsa σ düzeltme çarpanlarıyla düzeltilir ve zaman işlevleri toplanır;
//   toplam eğrinin tepe değeri ip ve zamanı tp, yarı kalıcı değeri Ik = ΣIk,cor okunur. τ1 en küçük kareler uydurmasıyla,
//   τ2 eğrinin Ik + (ip − Ik)/e değerine indiği andan bulunur. Ortak dal direnci Rc devre denklemiyle hesaba katılır
//   (standardın σ bağıntıları yerine; standart metninde doğrulanmadı): bara gerilimi V = Rc·Σi, her kaynak bu gerilimi kendi
//   dalına eklenmiş Rx = V/i direnci olarak görür. Tek kaynakta Rx = Rc (seri direnç); çok kaynakta Ik için V ortaktır,
//   tepe için her kaynağın kendi tp anındaki V alınır. Elle girilen kaynağın dal direnci bilinmez: UnDC gerilimli Norton
//   eşdeğeri i·(1 − V/UnDC) kullanılır (akımı reaktansla sınırlı kaynakta düşük kalabilir). Sonuçtaki σp = Σip,cor/Σip ve
//   σk = Ik/ΣIk yalnız azalma oranıdır. Ortak dalın endüktansı ihmal edilir (tek kaynakta kaynağın kendi dalına yazılabilir).
import { t, N_, numIn } from '../i18n.js';

export const SC61660_REF = {
  std: 'IEC 61660-1:1997',
  approx: t('Standart yaklaşım işlevi (Şekil 2, Denk. 1–3)'),
  battery: t('§2.5 kurşun-asit sabit akü (Şekil 10: tpB, τ1B)'),
  rectifier: t('§2.4 üç fazlı köprü doğrultucu (Şekil 7–8, Ek A)'),
  total: t('§3 toplam kısa devre akımı (σ düzeltme çarpanları)'),
  verify: t('Madde ve şekil numaraları 1997 baskısına göredir; baskınızla doğrulayın.'),
};

/** Varsayılan sabitler (standartta tanımlı) */
export const BATTERY_CONST = { TB_s: 0.03, tau2_s: 0.1, kE: 1.05, kRp: 0.9, kEk: 0.95, kRk: 0.1 };
export const KAPPA_LIMIT = 1.05;
/** Ortak dallı sonucun bağımsız zaman alanı çözümüyle karşılaştırıldığı ρ sınırı (üstünde sınır durumda Ik √3/2, ip √3/2·3/π katına iner: %14 ve %18 düşük) */
export const RHO_VERIFIED = 1;
export const RHO_IK_MIN = Math.sqrt(3) / 2; // R ≫ X: gerçek (3√2/π)·c·UnN/R, standart bağıntı bunun √3/2'si
const NOTE_RC_RHO = N_('Ortak dal direnci doğrultucu AC reaktansına göre büyük (ρ > 1): standart doğrultucu bağıntısı burada akımı düşük verebilir (bağımsız devre çözümüne göre ip %18, Ik %14’e kadar). Kesme kapasitesinde bu payı bırakın ya da Rc = 0 ile denetleyin');
const NOTE_RC_CUSTOM = N_('Ortak dal direnci Rc ve elle girilen kaynak: kaynağın dal direnci bilinmediğinden UnDC gerilimli eşdeğer kullanıldı; akım gerçekten düşük çıkabilir. Kesme kapasitesi seçiminde bu kaynağın akımını Rc dahil girin ve Rc = 0 ile de denetleyin');
const NOTE_RC_MULTI = N_('Birden çok kaynak ortak dal direnci Rc üzerinden besliyor: toplam akım bara gerilimi denklemiyle bulundu; IEC 61660-1 ortak dal düzeltme çarpanlarıyla doğrulanmadı. Kesme kapasitesi sınıra yakınsa Rc = 0 ile de denetleyin');

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const numOr = (v, d = null) => { const n = typeof v === 'string' ? +v.replace(',', '.') : v; return v === '' || v == null || !Number.isFinite(+n) ? d : +n; };

// ---------------------------------------------------------------- yaklaşım işlevi

/**
 * Standart yaklaşım işlevi (IEC 61660-1 Denk. 1–3).
 * @param {{ip, tp, tau1, tau2, Ik}} s  akımlar A, süreler s
 * @param {number} t s
 */
export function approxCurrent(s, t) {
  if (!(t > 0)) return 0;
  const { ip, tp, tau1, tau2, Ik } = s;
  if (t <= tp) {
    if (!(tp > 0)) return ip;
    if (!(tau1 > 0)) return ip;
    const x = tp / tau1;
    if (x < 1e-9) return ip * t / tp; // τ1 ≫ tp: doğrusal
    return ip * (1 - Math.exp(-t / tau1)) / (1 - Math.exp(-x));
  }
  const a = ip > 0 ? Ik / ip : 1;
  if (!(tau2 > 0)) return Ik;
  return ip * ((1 - a) * Math.exp(-(t - tp) / tau2) + a);
}

// ---------------------------------------------------------------- akü

/**
 * Akü kaynağının fiziksel yükselme modeli (Şekil 10 yerine): EMK yarı kalıcı değere TB zaman sabitiyle iner,
 * akım L/R gecikmesiyle izler. Normalleştirilmiş: hedef y(t) = α + (1 − α)·e^(−t/TB) (ip = 1),
 * i(t) = α·(1 − e^(−t/T)) + (1 − α)·TB/(TB − T)·(e^(−t/TB) − e^(−t/T)), T = L/R.
 * tp: i(t)'nin en büyük olduğu an; τ1: [0, tp] aralığında standart yükselme işlevinin en küçük kareler uydurması.
 * @returns {{tp, tau1, peakRatio, monotonic}}  süreler s
 */
export function batteryRise({ T, TB = BATTERY_CONST.TB_s, alpha }) {
  const a = Math.min(Math.max(alpha, 0), 0.999999);
  const Tn = Math.max(T, 1e-7);
  const near = Math.abs(TB - Tn) < 1e-9 * TB;
  const i = (t) => {
    const e1 = Math.exp(-t / Tn);
    const rest = near ? (1 - a) * (t / Tn) * e1 : (1 - a) * TB / (TB - Tn) * (Math.exp(-t / TB) - e1);
    return a * (1 - e1) + rest;
  };
  // türev sıfırı: d/dt i = 0 → kapalı biçim (T ≠ TB): e^(−t(1/T − 1/TB)) = [(1−a)/(TB−T)] / [a/T + (1−a)·TB/(T·(TB−T))]
  let tp = null, monotonic = false;
  if (!near) {
    const num = (1 - a) / (TB - Tn);
    const den = a / Tn + (1 - a) * TB / (Tn * (TB - Tn));
    const k = 1 / Tn - 1 / TB;
    const r = num / den;
    if (r > 0 && r < 1 && k > 0) tp = -Math.log(r) / k;
    else if (r > 0 && k < 0 && r > 1) tp = -Math.log(r) / k;
  }
  if (tp == null || !(tp > 0)) {
    // sayısal arama (yakın zaman sabitleri ya da tepe yok)
    const H = 10 * Math.max(Tn, TB);
    let best = 0, bt = 0;
    const N = 4000;
    for (let j = 1; j <= N; j++) { const t = (H * j) / N; const v = i(t); if (v > best + 1e-15) { best = v; bt = t; } }
    tp = bt;
    if (bt >= H * 0.999) { monotonic = true; tp = 5 * Tn; }
  }
  const ip = i(tp);
  const tau1 = fitTau1((t) => i(t) / ip, tp);
  return { tp, tau1, peakRatio: ip, monotonic };
}

/**
 * [0, tp] aralığında f(t)/f(tp) eğrisine standart yükselme işlevini (ip = 1) uydurur.
 * @param {(t) => number} f  normalleştirilmiş eğri (f(tp) = 1)
 * @returns {number} τ1 [s]
 */
export function fitTau1(f, tp, N = 60) {
  if (!(tp > 0)) return 0;
  const ts = Array.from({ length: N }, (_, j) => (tp * (j + 1)) / N);
  const ys = ts.map(f);
  const err = (lt) => {
    const tau = Math.exp(lt);
    let s = 0;
    for (let j = 0; j < N; j++) { const d = approxCurrent({ ip: 1, tp, tau1: tau, tau2: 1, Ik: 1 }, ts[j]) - ys[j]; s += d * d; }
    return s;
  };
  // log τ1 üzerinde altın oran araması [tp/1000, 100·tp]
  let lo = Math.log(tp / 1000), hi = Math.log(tp * 100);
  const g = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = err(x1), f2 = err(x2);
  for (let k = 0; k < 120; k++) {
    if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = err(x1); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = err(x2); }
  }
  return Math.exp((lo + hi) / 2);
}

/**
 * Kurşun-asit sabit akünün kısa devre katkısı (IEC 61660-1 §2.5).
 * @param {{UnB_V, RB_ohm, RBL_ohm?, LBBr_H?, EB_V?, TB_s?, tau2_s?, tp_s?, tau1_s?, name?}} p
 *   RB: akünün iç direnci (dolu; hücre/blok direnci × sayı + hücre bağlantıları); RBL: akü dalındaki iletken direnci;
 *   LBBr: akü dalının (akü + iletken) endüktansı; tp_s/tau1_s: Şekil 10'dan okunan değerler (boşsa model).
 */
export function batteryContribution(p = {}) {
  const errors = [], warnings = [];
  const Un = numOr(p.UnB_V), RB = numOr(p.RB_ohm), RBL = numOr(p.RBL_ohm, 0), L = numOr(p.LBBr_H, 0);
  if (!(Un > 0)) errors.push(t('Akü anma gerilimi UnB pozitif olmalı'));
  if (!(RB > 0)) errors.push(t('Akü iç direnci RB pozitif olmalı'));
  if (!(RBL >= 0)) errors.push(t('Akü dalı iletken direnci RBL negatif olamaz'));
  if (!(L >= 0)) errors.push(t('Akü dalı endüktansı LBBr negatif olamaz'));
  if (errors.length) return { ok: false, kind: 'battery', errors, warnings };
  const C = BATTERY_CONST;
  const TB = numOr(p.TB_s, C.TB_s), tau2 = numOr(p.tau2_s, C.tau2_s);
  const EB = numOr(p.EB_V, C.kE * Un);
  const RBBr = C.kRp * RB + RBL;
  const ip = EB / RBBr;
  const Rk = RBBr + C.kRk * RB; // Denk. 22: RBBr + 0,1·RB (= RB + RBL)
  const Ik = C.kEk * EB / Rk;
  const invDelta = L > 0 ? 2 / (RBBr / L + 1 / TB) : 0;
  const T = L > 0 ? L / RBBr : 0;
  let tp = numOr(p.tp_s), tau1 = numOr(p.tau1_s), approx = false;
  if (!(tp > 0) || !(tau1 > 0)) {
    const m = batteryRise({ T: T || 1e-6, TB, alpha: Ik / ip });
    if (!(tp > 0)) { tp = m.tp; approx = true; }
    if (!(tau1 > 0)) { tau1 = m.tau1; approx = true; }
    if (!(L > 0)) warnings.push(t('LBBr girilmedi: yükselme çok kısa kabul edildi (tp ≈ 0); akü dalı endüktansını girin'));
    if (m.monotonic) warnings.push(t('Akü modelinde belirgin tepe yok (L/R ≫ TB): tp ≈ 5·L/R alındı'));
  }
  if (approx) warnings.push(t('tpB ve τ1B IEC 61660-1 Şekil 10 yerine fiziksel modelden kestirildi (yaklaşık) — şekilden okunan değerleri girebilirsiniz'));
  if (invDelta > 2 * TB + 1e-12) warnings.push(t('1/δB, 2·TB sınırını aşıyor (giriş hatası?)'));
  return {
    ok: true, kind: 'battery', name: p.name || t('Akü'), errors, warnings, approx, src: p,
    EB, RBBr, Rk, ip, Ik, tp, tau1, tau2, TB, invDelta, T, kappa: null,
    steps: [
      ['EB', '1,05 · UnB', EB, 'V'],
      ['RBBr', '0,9 · RB + RBL', RBBr, 'Ω'],
      ['ipB', 'EB / RBBr', ip, 'A'],
      ['IkB', '0,95 · EB / (RBBr + 0,1·RB)', Ik, 'A'],
      ['1/δB', '2 / (RBBr/LBBr + 1/TB)', invDelta * 1000, 'ms'],
      ['tpB', approx ? t('model (Şekil 10 yerine, yaklaşık)') : t('Şekil 10 (girdi)'), tp * 1000, 'ms'],
      ['τ1B', approx ? t('model (Şekil 10 yerine, yaklaşık)') : t('Şekil 10 (girdi)'), tau1 * 1000, 'ms'],
      ['τ2B', t('sabit'), tau2 * 1000, 'ms'],
    ],
  };
}

// ---------------------------------------------------------------- doğrultucu

/**
 * Doğrultucu AC tarafı empedansı (AG tarafına indirgenmiş): şebeke (S"kQ) + trafo (Sr, uk, Pk) + isteğe bağlı komütasyon
 * bobini. IEC 60909-0 yaklaşımı: ZQ = c·Ur²/S"kQ, XQ = 0,995·ZQ, RQ = 0,1·XQ (R/X verilmezse); ZT = uk·Ur²/Sr, RT = Pk·Ur²/Sr².
 * @returns {{RN, XN, ZN, parts}} Ω
 */
export function acImpedance({ Ur_V, SkQ_MVA = null, RXQ = 0.1, c = 1.1, Sr_kVA = null, uk_pct = null, Pk_W = 0, Rc_ohm = 0, Xc_ohm = 0 } = {}) {
  const U = numOr(Ur_V);
  if (!(U > 0)) return { ok: false, errors: [t('AC gerilim (AG tarafı) pozitif olmalı')] };
  const parts = [];
  let R = 0, X = 0;
  const Sk = numOr(SkQ_MVA);
  if (Sk > 0) {
    const Z = numOr(c, 1.1) * U * U / (Sk * 1e6);
    const rx = numOr(RXQ, 0.1);
    const XQ = Z / Math.sqrt(1 + rx * rx), RQ = rx * XQ;
    R += RQ; X += XQ; parts.push({ name: t('Şebeke'), R: RQ, X: XQ });
  }
  const Sr = numOr(Sr_kVA), uk = numOr(uk_pct);
  if (Sr > 0 && uk > 0) {
    const ZT = (uk / 100) * U * U / (Sr * 1e3);
    const RT = Math.max(0, numOr(Pk_W, 0)) * U * U / (Sr * 1e3) ** 2;
    if (uk >= 100) return { ok: false, errors: [t('Trafo kısa devre gerilimi uk %100\'den küçük olmalı')] };
    if (RT >= ZT) return { ok: false, errors: [t('Trafo yük kaybı Pk, uk ile bağdaşmıyor (RT ≥ ZT) — değerleri ve birimleri (W) kontrol edin')] };
    const XT = Math.sqrt(ZT * ZT - RT * RT);
    R += RT; X += XT; parts.push({ name: 'Trafo', R: RT, X: XT });
  }
  const Rc = numOr(Rc_ohm, 0), Xc = numOr(Xc_ohm, 0);
  if (Rc > 0 || Xc > 0) { R += Rc; X += Xc; parts.push({ name: t('Komütasyon bobini / kablo'), R: Rc, X: Xc }); }
  if (!(X > 0)) return { ok: false, errors: [t('AC tarafı reaktansı sıfır: şebeke ya da trafo verisi girin')] };
  return { ok: true, RN: R, XN: X, ZN: Math.hypot(R, X), parts };
}

/**
 * Üç fazlı köprü doğrultucunun kısa devre katkısı (IEC 61660-1 §2.4).
 * @param {{UnN_V, c?, RN_ohm, XN_ohm, RDBr_ohm?, LDBr_H?, f_Hz?, kappa?, tp_s?, tau1_s?, tau2_s?, Ilim_A?, name?}} p
 *   UnN: doğrultucu AC girişindeki anma faz arası gerilim; RN, XN: AC tarafı empedansı (AG'ye indirgenmiş);
 *   RDBr, LDBr: doğrultucu DC dalı (yumuşatma bobini + iletken) direnç ve endüktansı;
 *   kappa: κD elle verilecekse (boşsa Ek A, Denk. 55); Ilim_A: elektronik akım sınırlaması (varsa) — yalnız Ik'yı sınırlar.
 */
export function rectifierContribution(p = {}) {
  const errors = [], warnings = [];
  const U = numOr(p.UnN_V), RN = numOr(p.RN_ohm, 0), XN = numOr(p.XN_ohm), RD = numOr(p.RDBr_ohm, 0), LD = numOr(p.LDBr_H, 0);
  const f = numOr(p.f_Hz, 50), c = numOr(p.c, 1.1);
  if (!(U > 0)) errors.push(t('Doğrultucu AC anma gerilimi UnN pozitif olmalı'));
  if (p.z && p.z.ok === false) errors.push(...p.z.errors);
  else if (!(XN > 0)) errors.push(t('AC tarafı reaktansı XN pozitif olmalı'));
  if (!(RN >= 0)) errors.push(t('AC tarafı direnci RN negatif olamaz'));
  if (!(RD >= 0) || !(LD >= 0)) errors.push(t('DC dalı direnci/endüktansı negatif olamaz'));
  if (!(f > 0)) errors.push(t('Frekans pozitif olmalı'));
  if (errors.length) return { ok: false, kind: 'rectifier', errors, warnings };
  const ZN = Math.hypot(RN, XN);
  const LN = XN / (2 * Math.PI * f);
  const lr = LD / LN; // LDBr/LN
  const rho = (RN + (2 / 3) * RD) / XN;
  const lambda = Math.sqrt((1 + (RN / XN) ** 2) / (1 + rho * rho));
  const Ik0 = lambda * (3 * Math.SQRT2 / Math.PI) * c * U / (Math.sqrt(3) * ZN);
  const phi = Math.atan(1 / Math.max(rho, 1e-12));
  const kappa0 = 1 + (2 / Math.PI) * Math.exp(-(Math.PI / 3 + phi) / Math.tan(phi)) * Math.sin(phi) * (Math.PI / 2 - Math.atan(lr));
  let kappa = numOr(p.kappa), kappaSrc = t('Şekil 8 (girdi)');
  const kappaIn = kappa >= 1;
  if (!kappaIn) {
    if (kappa != null) warnings.push(t('Girilen κD 1\'den küçük olamaz: Ek A denklemiyle hesaplandı'));
    kappa = kappa0; kappaSrc = t('Ek A, Denk. 55');
  } else if (kappa > 2) warnings.push(t('Girilen κD = {k} fiziksel sınır 2,0\'ın üstünde — değeri kontrol edin', { k: numIn(t, kappa, 2) }));
  const fs = 50 / f; // süre ölçeği
  let tp = numOr(p.tp_s), tau1 = numOr(p.tau1_s), tau2 = numOr(p.tau2_s), approx = false;
  const tau1Calc = kappa >= KAPPA_LIMIT
    ? (2 + (kappa - 0.9) * (2.5 + 9 * lr)) * 1e-3 * fs
    : Math.max(0.7, 0.7 + (7 - rho) * (0.1 + 0.2 * lr)) * 1e-3 * fs;
  if (!(tau1 > 0)) tau1 = tau1Calc;
  if (!(tp > 0)) {
    if (kappa >= KAPPA_LIMIT) tp = (3 * kappa + 6 + 4 * Math.max(0, lr - 1)) * 1e-3 * fs;
    else { tp = 3 * tau1; approx = true; warnings.push(t('κD < 1,05: tepe yarı kalıcı değere göre ihmal edilir; eğri için tpD ≈ 3·τ1D alındı (yaklaşık)')); }
  }
  if (!(tau2 > 0)) tau2 = (2 / Math.max((0.6 * RN + 0.9 * RD) / XN, 1e-3)) * 1e-3 * fs; // dirençsiz sınırda 2 s ile sınırlı
  let Ik = Ik0, ip = kappa * Ik0, limited = false;
  const Ilim = numOr(p.Ilim_A);
  if (Ilim > 0 && Ilim < Ik0) {
    Ik = Ilim; limited = true;
    if (ip < Ik) ip = Ik;
    warnings.push(t('Akım sınırlaması: yarı kalıcı akım {Ilim} A ile sınırlandı (tepe değer sınırlanmadı — elektronik sınırlama gecikmesi kabulü)', { Ilim: numIn(t, Ilim, 0) }));
  }
  return {
    ok: true, kind: 'rectifier', name: p.name || t('Doğrultucu'), errors, warnings, approx, limited, src: p,
    ZN, LN, lr, rho, lambda, phi, kappa, kappa0, kappaSrc, Ik0, ip, Ik, tp, tau1, tau2, f, c,
    steps: [
      ['ZN', '√(RN² + XN²)', ZN * 1000, 'mΩ'],
      ['LN', 'XN / (2πf)', LN * 1e6, 'µH'],
      ['ρ', '(RN + 2·RDBr/3) / XN', rho, ''],
      ['λD', '√[(1 + (RN/XN)²) / (1 + ρ²)]', lambda, ''],
      ['IkD', 'λD · (3√2/π) · c · UnN / (√3 · ZN)', Ik0, 'A'],
      ['φD', 'arctan(1/ρ)', phi, 'rad'],
      ['κD', kappaIn ? kappaSrc : '1 + (2/π)·e^(−(π/3 + φD)·cot φD)·sin φD·(π/2 − arctan(LDBr/LN))', kappa, ''],
      ['ipD', 'κD · IkD', kappa * Ik0, 'A'],
      ['LDBr/LN', '', lr, ''],
      ['tpD', kappa >= KAPPA_LIMIT ? (lr <= 1 ? '(3κD + 6) ms' : '(3κD + 6 + 4(LDBr/LN − 1)) ms') : t('≈ 3·τ1D (yaklaşık)'), tp * 1000, 'ms'],
      ['τ1D', kappa >= KAPPA_LIMIT ? '[2 + (κD − 0,9)(2,5 + 9·LDBr/LN)] ms' : '[0,7 + (7 − ρ)(0,1 + 0,2·LDBr/LN)] ms', tau1 * 1000, 'ms'],
      ['τ2D', '2·XN / (0,6·RN + 0,9·RDBr) ms', tau2 * 1000, 'ms'],
    ],
  };
}

/**
 * Elle girilen kaynak (kondansatör, DC motor ya da başka bir hesaptan gelen katkı): ip, tp, τ1, τ2, Ik doğrudan.
 */
export function customContribution(p = {}) {
  const ip = numOr(p.ip_A), Ik = p.Ik_A === undefined ? 0 : numOr(p.Ik_A, NaN) /* boş alan 0 A değildir */, tp = numOr(p.tp_s), tau1 = numOr(p.tau1_s), tau2 = numOr(p.tau2_s);
  const errors = [];
  if (!(ip > 0)) errors.push(t('ip pozitif olmalı'));
  if (!(Ik >= 0) || Ik > ip) errors.push(t('Ik, 0 ile ip arasında olmalı'));
  if (!(tp > 0) || !(tau1 > 0) || !(tau2 > 0)) errors.push(t('tp, τ1, τ2 pozitif olmalı'));
  if (errors.length) return { ok: false, kind: 'custom', errors, warnings: [] };
  return { ok: true, kind: 'custom', name: p.name || 'Elle girilen kaynak', errors, warnings: [], ip, Ik, tp, tau1, tau2, approx: false, steps: [['ip', 'girdi', ip, 'A'], ['Ik', 'girdi', Ik, 'A']] };
}

/** Kaynak tanımından katkı (tür alanına göre) */
export function contribution(src = {}) {
  if (src.girdi?.length) return { ok: false, kind: src.kind, errors: src.girdi, warnings: [] }; // study.js: aralık dışı alan varsayılanla hesaplanmaz
  if (src.kind === 'battery') return batteryContribution(src);
  if (src.kind === 'rectifier') return rectifierContribution(src);
  return customContribution(src);
}

// ---------------------------------------------------------------- toplam

/** Kaynağın kendi dalına Rx eklenmiş katkısı (elle girilen kaynakta dal direnci yoktur) */
const withR = (x, Rx) => (x.kind === 'battery' ? batteryContribution({ ...x.src, RBL_ohm: numOr(x.src.RBL_ohm, 0) + Rx }) : rectifierContribution({ ...x.src, RDBr_ohm: numOr(x.src.RDBr_ohm, 0) + Rx }));
/** Bara gerilimi V iken kaynağın akımı (key: 'ip' | 'Ik') ve gördüğü ek direnç Rx = V/i; kaynak V'yi besleyemiyorsa i = 0 */
function atVoltage(x, V, key, Un) {
  if (x.kind === 'custom') return { i: Un > 0 ? x[key] * Math.max(0, 1 - V / Un) : x[key], Rx: 0 };
  if (!(V > 0)) return { i: x[key], Rx: 0 };
  if (x.kind === 'battery') {
    const i = key === 'ip' ? (x.EB - V) / x.RBBr : (BATTERY_CONST.kEk * x.EB - V) / x.Rk;
    return i > 0 ? { i, Rx: V / i } : { i: 0, Rx: 0 };
  }
  // doğrultucu: Rx·i(Rx) artan işlevdir, V'ye eşitlenir
  let lo = 0, hi = V / x[key];
  while (hi * withR(x, hi)[key] < V) { lo = hi; hi *= 2; if (hi > 1e7) return { i: 0, Rx: 0 }; }
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (m * withR(x, m)[key] < V) lo = m; else hi = m; }
  return { i: withR(x, lo)[key], Rx: lo };
}
/** Ortak dal direnciyle düzeltilmiş kaynaklar: [{...x, ipCor, IkCor, tp, tau1, tau2}] */
function commonBranch(ok, Rc, Un) {
  if (ok.length === 1 && ok[0].kind !== 'custom') { const y = withR(ok[0], Rc); return [{ ...ok[0], tp: y.tp, tau1: y.tau1, tau2: y.tau2, ipCor: y.ip, IkCor: y.Ik, rhoCor: y.rho }]; }
  // yarı kalıcı durum: ΣIk(V) = V/Rc (sol yan V ile azalır)
  let lo = 0, hi = Rc * ok.reduce((s, x) => s + x.Ik, 0);
  for (let k = 0; k < 60; k++) { const V = (lo + hi) / 2; if (ok.reduce((s, x) => s + atVoltage(x, V, 'Ik', Un).i, 0) * Rc > V) lo = V; else hi = V; }
  const K = ok.map((x) => atVoltage(x, lo, 'Ik', Un)), Ik = K.map((x) => x.i);
  const rho = ok.map((x, j) => (x.kind !== 'rectifier' ? 0 : Ik[j] > 0 ? withR(x, K[j].Rx).rho : Infinity)); // katkısı 0 bulunan doğrultucu da doğrulanmamış bölgededir
  // tepe: her kaynağın tp anındaki toplam akımla sabit nokta yinelemesi (sönümlü)
  let V = ok.map(() => 0), cor = null;
  for (let k = 0; k < 60; k++) {
    cor = ok.map((x, j) => {
      const a = atVoltage(x, V[j], 'ip', Un), y = a.Rx > 0 ? withR(x, a.Rx) : x;
      return { ...x, tp: y.tp, tau1: y.tau1, tau2: y.tau2, ipCor: Math.max(a.i, Ik[j]), IkCor: Ik[j], rhoCor: rho[j] };
    });
    const next = cor.map((x) => Rc * cor.reduce((s, y) => s + approxCurrent({ ip: y.ipCor, tp: y.tp, tau1: y.tau1, tau2: y.tau2, Ik: y.IkCor }, x.tp), 0));
    const d = Math.max(...next.map((v, j) => Math.abs(v - V[j])));
    V = V.map((v, j) => (v + next[j]) / 2);
    if (d < 1e-5 * Math.max(...next)) break;
  }
  return cor;
}

/**
 * Kısmi akımların toplamı (IEC 61660-1 §3).
 * @param {object[]} parts  batteryContribution / rectifierContribution / customContribution sonuçları (ok)
 * @param {{UnDC_V, Rc_ohm?, Tk_s?, samples?}} opt  Rc: kaynakların ortak dalı (bara → arıza yeri); Tk: Joule integrali süresi
 * @returns {{ok, ip, tp, Ik, tau1, tau2, sigmaP, sigmaK, parts, curve(t), Ith, joule, single}}
 */
export function combine(parts, opt = {}) {
  const ok = (parts || []).filter((x) => x?.ok);
  if (!ok.length) return { ok: false, errors: [t('Geçerli kaynak yok')] };
  const Un = numOr(opt.UnDC_V), Rc = numOr(opt.Rc_ohm, 0);
  const sumP = ok.reduce((s, x) => s + x.ip, 0), sumK = ok.reduce((s, x) => s + x.Ik, 0);
  const warnings = [], notes = [];
  const custom = Rc > 0 && ok.some((x) => x.kind === 'custom');
  if (custom && !(Un > 0)) warnings.push(t('Ortak dal direnci var ama DC anma gerilimi yok: σ = 1 alındı'));
  else if (custom) notes.push(t(NOTE_RC_CUSTOM));
  if (Rc > 0 && ok.length > 1) notes.push(t(NOTE_RC_MULTI));
  const cor = Rc > 0 ? commonBranch(ok, Rc, Un) : ok.map((x) => ({ ...x, ipCor: x.ip, IkCor: x.Ik }));
  const rhoBig = Rc > 0 && cor.some((x) => x.rhoCor > RHO_VERIFIED);
  if (rhoBig) notes.push(t(NOTE_RC_RHO));
  const sigmaP = Rc > 0 ? cor.reduce((s, x) => s + x.ipCor, 0) / sumP : 1, sigmaK = Rc > 0 && sumK > 0 ? cor.reduce((s, x) => s + x.IkCor, 0) / sumK : 1;
  const curve = (t) => cor.reduce((s, x) => s + approxCurrent({ ip: x.ipCor, tp: x.tp, tau1: x.tau1, tau2: x.tau2, Ik: x.IkCor }, t), 0);
  const Ik = cor.reduce((s, x) => s + x.IkCor, 0);
  // kabullerin izin verdiği en büyük Ik (Rc = 0 toplamını aşamaz): bununla Ik arasındaki kesme kapasitesi doğrulanmış sayılmaz.
  // Birden çok kaynakta sonuç IEC 61660-1 ortak dal çarpanlarıyla doğrulanmadığından (NOTE_RC_MULTI) üst uç Rc = 0 toplamıdır.
  const IkMax = custom || (Rc > 0 && ok.length > 1) ? sumK : rhoBig ? Math.min(sumK, Ik / RHO_IK_MIN) : Ik;
  if (cor.length === 1) {
    const x = cor[0];
    const r = { ok: true, single: true, ip: x.ipCor, tp: x.tp, Ik, IkMax, tau1: x.tau1, tau2: x.tau2, sigmaP, sigmaK, parts: cor, curve, warnings, notes };
    return withJoule(r, opt);
  }
  // tepe: tüm kaynak tp'lerinin ve sonrasının taranması
  const tEnd = Math.max(...cor.map((x) => x.tp + 6 * x.tau2));
  const N = Math.max(2000, numOr(opt.samples, 20000));
  let ip = 0, tp = 0;
  const cand = new Set(cor.map((x) => x.tp));
  for (let j = 1; j <= N; j++) cand.add((tEnd * j) / N);
  for (const t of cand) { const v = curve(t); if (v > ip) { ip = v; tp = t; } }
  // tepe çevresinde altın oran inceltme
  { let lo = Math.max(0, tp - tEnd / N), hi = tp + tEnd / N; const g = (Math.sqrt(5) - 1) / 2;
    for (let k = 0; k < 80; k++) { const a = hi - g * (hi - lo), b = lo + g * (hi - lo); if (curve(a) > curve(b)) hi = b; else lo = a; }
    const t = (lo + hi) / 2, v = curve(t); if (v > ip) { ip = v; tp = t; } }
  const tau1 = fitTau1((t) => curve(t) / ip, tp);
  let tau2 = Math.max(...cor.map((x) => x.tau2));
  if (ip - Ik > 1e-9 * ip) {
    const target = Ik + (ip - Ik) / Math.E;
    let lo = tp, hi = tEnd;
    if (curve(hi) <= target) {
      for (let k = 0; k < 100; k++) { const m = (lo + hi) / 2; if (curve(m) > target) lo = m; else hi = m; }
      tau2 = (lo + hi) / 2 - tp;
    }
  }
  return withJoule({ ok: true, single: false, ip, tp, Ik, IkMax, tau1, tau2, sigmaP, sigmaK, parts: cor, curve, warnings, notes }, opt);
}

/** Joule integrali ∫i²dt (0…Tk) ve ısıl eşdeğer akım Ith = √(∫i²dt / Tk) — sayısal (Simpson) */
function withJoule(r, opt) {
  const Tk = numOr(opt.Tk_s, 1);
  if (!(Tk > 0)) return r;
  const tMin = Math.min(...r.parts.map((x) => Math.min(x.tp, x.tau1 || x.tp)));
  const N = 2 * Math.min(200000, Math.max(2000, Math.ceil(Tk / Math.max(tMin / 20, 1e-6))));
  const h = Tk / N;
  let s = r.curve(0) ** 2 + r.curve(Tk) ** 2;
  for (let j = 1; j < N; j++) s += (j % 2 ? 4 : 2) * r.curve(j * h) ** 2;
  const joule = (s * h) / 3;
  return { ...r, Tk, joule, Ith: Math.sqrt(joule / Tk) };
}

/**
 * Tam çalışma: kaynak listesi → kısmi katkılar + toplam.
 * @param {{sources: object[], UnDC_V, Rc_ohm?, Tk_s?}} input
 */
export function dcShortCircuit(input = {}) {
  const parts = (input.sources || []).filter((s) => s && s.on !== false).map((s) => ({ ...contribution(s), src: s }));
  const errors = [];
  for (const p of parts) if (!p.ok) errors.push(`${p.src?.name || p.kind}: ${p.errors.join('; ')}`);
  const total = combine(parts, input);
  // hesaplanamayan kaynak toplama girmez: toplam yalnız alt sınırdır ("en az"), ona dayanan karar verilmez
  const missing = parts.filter((p) => !p.ok).map((p) => p.src?.name || p.kind);
  if (missing.length) { total.incomplete = true; total.missing = missing; }
  return { ok: total.ok, parts, total, errors, warnings: [...parts.flatMap((p) => (p.warnings || []).map((w) => `${p.name || p.src?.name}: ${w}`)), ...(total.warnings || [])] };
}

/** Eğri örnekleri (grafik / CSV): [[t s, i A]] */
export function sampleCurve(total, tEnd = null, n = 200) {
  if (!total?.ok) return [];
  const T = tEnd || Math.max(total.tp * 3, total.tp + 3 * total.tau2);
  return Array.from({ length: n + 1 }, (_, j) => { const t = (T * j) / n; return [t, total.curve(t)]; });
}
