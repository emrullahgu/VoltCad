// Pano ısıl hesabı: IEC TR 60890 hesap yöntemi ile pano içi hava sıcaklık artışı ve
// DIN 43671 tablo tabanlı bakır bara sıcaklık artışı tahmini. DOM içermez —
// arayüz: src/ext/thermal.js, testler: tests/thermal.test.js, belge: docs/features/thermal.md
//
// Bu bir ANALİTİK yöntemdir (FEA/CFD değildir). Standart metni gömülmemiştir; yalnız bağıntılar
// ve madde/şekil başvuruları verilir. Eğri değerleri (k, c) standarttaki grafiklerin YAKLAŞIK
// sayısallaştırmasıdır — doğrulanmış proje hesabında standarttaki eğriden okunan değer elle girilebilir
// (kManual / cManual).
//
// IEC TR 60890:2014 (IEC 61439-1:2011 madde 10.10.4.2 / 10.10.4.3 hesapla doğrulamanın dayandığı yöntem):
//   Ae      = Σ A0·b                    etkin soğutma yüzeyi (taban yüzeyi sayılmaz)
//             b: açık üst 1,4 · kapalı üst 0,7 · açık yan/ön/arka 0,9 · kapalı yan/arka 0,5
//   Δt0,5   = d·k·P^x                   yarı yükseklikte hava sıcaklık artışı [K], P [W]
//             x = 0,804 (havalandırmasız) · 0,715 (havalandırmalı, Ae > 1,25 m²)
//             k: pano sabiti (Ae ve havalandırma girişi kesitinin fonksiyonu, eğriden)
//             d: yatay bölme sayısı katsayısı (Ae > 1,25 m²; Ae ≤ 1,25 m²'de d = 1)
//   Δt1,0   = c·Δt0,5                   üst seviyede hava sıcaklık artışı
//             c: Ae > 1,25 m²: f = h^1,35/Ab ve kurulum türüne (havalandırmasız) ya da giriş
//                kesitine (havalandırmalı) bağlı; Ae ≤ 1,25 m²: g = h/w'ye bağlı
//   Δt0,75  = Ae > 1,25 m²: (Δt0,5 + Δt1,0)/2 (0,5h–1,0h arası doğrusal profil)
//             Ae ≤ 1,25 m²: Δt1,0 (profil 0,75h'de üst değere ulaşır)
//
// DIN 43671:1975 (bakır baralar, sürekli akım): tablo akımı 35 °C ortam, 65 °C bara (Δθ = 30 K),
// AC ≤ 60 Hz, dik (kenar üstü) yerleşim. Ortam / izin verilen bara sıcaklığı düzeltmesi bu modülde
// Δθ ∝ I^1,7 yaklaşıklığıyla yapılır (bkz. busbarCheck).
import { lowerFirst, tOut, tnOut, numLocale, getOutLang } from './i18n.js';
import { sayi, alanDenetimi } from './karar.js';
import { given } from './verdict.js';
import { rowDeviceText, isMccbMain } from './selectivity.js';
import { neutralS } from './cabletext.js';

// ---------------- Sabitler ----------------
export const AE_SMALL = 1.25; // m² — küçük/büyük pano sınırı (yöntem eğrileri bu sınırda ayrılır)
export const X_NOVENT = 0.804;
export const X_VENT = 0.715;
export const B = { topExposed: 1.4, topCovered: 0.7, exposed: 0.9, covered: 0.5 };
export const I_MAX_METHOD = 3150; // A — yöntemin uygulanabildiği en büyük toplam besleme akımı
// İletken ve cihaz kayıp işlevleri src/losses.js'e taşındı (ağ kaybı raporu da kullanır); geriye uyum için yeniden dışa açılır
import { RHO20, ALPHA20, POLE_LOSS, poleLoss, poleLossSource, breakerLoss, conductorR, conductorLoss, neutralCurrent } from './losses.js';
export { RHO20, ALPHA20, POLE_LOSS, poleLoss, poleLossSource, breakerLoss, conductorR, conductorLoss, neutralCurrent };
import { poleLossOf } from './catalog.js'; // d3c/cabcheck: katalog Pv (kutup başına kayıp, In'de)
export const DEFAULT_TA = 35; // °C — IEC 61439-1 madde 7.1.1: 24 saat ortalaması ≤ 35 °C
export const DEFAULT_TLIM = 55; // °C — cihaz çevre sıcaklığı sınırı (kabul; üretici verisiyle değiştirin)

/** Standart ve madde başvuruları (metin değil, yalnız numara) */
export const REFS = {
  method: 'IEC TR 60890:2014',
  get verify() { return tOut('IEC 61439-1:2011 md. 10.10.4.2 (tek bölmeli, ≤ 630 A) / 10.10.4.3 (≤ 1600 A)'); },
  get test() { return tOut('IEC 61439-1:2011 md. 10.10.2 (deneyle doğrulama)'); },
  get ambient() { return tOut('IEC 61439-1:2011 md. 7.1.1 (normal çevre koşulları)'); },
  get load80() { return tOut('IEC 61439-1:2011 md. 10.10.4.3.1 (cihaz akımı ≤ %80 In koşulu)'); },
  get limits() { return tOut('IEC 61439-1:2011 md. 9.2 / Tablo 6 (sıcaklık artışı sınırları)'); },
  get mcbLoss() { return tOut('IEC 60898-1:2015 kutup başına en büyük güç kaybı tablosu (Tablo 15)'); },
  get conductors() { return tOut('IEC 61439-1:2011 Ek H (kablolar) / Ek N (çıplak bakır bara) — kayıp güç I²·R'); },
  get busbar() { return tOut('DIN 43671:1975 (bakır baraların sürekli akım değerleri)'); },
};

// Kurulum düzenleri (IEC TR 60890 kurulum türü 1…5 ve yüzey katsayıları). Kendi sözlerimizle:
// her yüz için 'e' açık (exposed) / 'c' kapalı (covered: duvar, komşu hücre). Üst yüz ayrıca topCovered ile kapatılabilir.
export const ARRANGEMENTS = {
  free: { get label() { return tOut('Tek pano, dört yanı açık (serbest duran)'); }, type: 1, back: 'e', left: 'e', right: 'e' },
  wall: { get label() { return tOut('Tek pano, duvara monte (arka kapalı)'); }, type: 2, back: 'c', left: 'e', right: 'e' },
  end: { get label() { return tOut('Sıra panonun baş/son hücresi, serbest duran'); }, type: 2, back: 'e', left: 'e', right: 'c' },
  endWall: { get label() { return tOut('Sıra panonun baş/son hücresi, duvar önünde'); }, type: 3, back: 'c', left: 'e', right: 'c' },
  mid: { get label() { return tOut('Sıra panonun orta hücresi, serbest duran'); }, type: 3, back: 'e', left: 'c', right: 'c' },
  midWall: { get label() { return tOut('Sıra panonun orta hücresi, duvar önünde'); }, type: 4, back: 'c', left: 'c', right: 'c' },
};

// ---- k (pano sabiti), havalandırmasız, Ae > 1,25 m² — eğrinin yaklaşık sayısallaştırması (Ae m², k) ----
export const K_NOVENT = [
  [1.25, 0.524], [1.5, 0.45], [2, 0.35], [2.5, 0.275], [3, 0.225], [3.5, 0.195], [4, 0.17], [4.5, 0.152], [5, 0.138],
  [5.5, 0.126], [6, 0.115], [6.5, 0.105], [7, 0.1], [7.5, 0.094], [8, 0.089], [8.5, 0.083], [9, 0.08], [9.5, 0.077],
  [10, 0.074], [10.5, 0.071], [11, 0.069], [11.5, 0.066], [12, 0.064], [12.5, 0.062], [13, 0.06], [13.5, 0.058], [14, 0.056],
];
// ---- k, Ae ≤ 1,25 m² (havalandırmasız): sayısallaştırılmış eğriye uyan kuvvet yasası k = 3,973·(Ae/0,08)^−0,737 ----
export const K_SMALL = { A0: 0.08, k0: 3.973, n: 0.737 };
// ---- k, havalandırmalı, Ae > 1,25 m²: satır = giriş açıklığı kesiti [cm²], sütun = Ae [m²] ----
export const VENT_AE = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 14];
export const VENT_IN = [50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700];
export const K_VENT = [
  [0.36, 0.33, 0.3, 0.28, 0.26, 0.24, 0.22, 0.208, 0.194, 0.18, 0.165, 0.145, 0.135],
  [0.293, 0.27, 0.25, 0.233, 0.22, 0.203, 0.187, 0.175, 0.165, 0.153, 0.14, 0.128, 0.119],
  [0.247, 0.227, 0.21, 0.198, 0.187, 0.173, 0.16, 0.15, 0.143, 0.135, 0.123, 0.114, 0.107],
  [0.213, 0.197, 0.183, 0.172, 0.163, 0.151, 0.141, 0.135, 0.127, 0.12, 0.11, 0.103, 0.097],
  [0.19, 0.176, 0.164, 0.154, 0.146, 0.136, 0.127, 0.121, 0.115, 0.11, 0.1, 0.095, 0.09],
  [0.17, 0.158, 0.148, 0.139, 0.132, 0.124, 0.116, 0.11, 0.105, 0.1, 0.093, 0.088, 0.084],
  [0.152, 0.142, 0.133, 0.126, 0.12, 0.112, 0.105, 0.1, 0.096, 0.093, 0.087, 0.082, 0.079],
  [0.138, 0.129, 0.121, 0.115, 0.11, 0.103, 0.097, 0.093, 0.09, 0.087, 0.081, 0.077, 0.075],
  [0.126, 0.118, 0.111, 0.106, 0.101, 0.095, 0.09, 0.087, 0.084, 0.082, 0.076, 0.073, 0.07],
  [0.116, 0.109, 0.103, 0.098, 0.094, 0.088, 0.084, 0.081, 0.079, 0.076, 0.072, 0.069, 0.066],
  [0.107, 0.101, 0.096, 0.091, 0.088, 0.083, 0.079, 0.076, 0.074, 0.072, 0.068, 0.065, 0.063],
  [0.1, 0.094, 0.089, 0.085, 0.082, 0.077, 0.074, 0.071, 0.069, 0.067, 0.064, 0.062, 0.06],
  [0.094, 0.088, 0.084, 0.08, 0.077, 0.073, 0.07, 0.068, 0.065, 0.064, 0.061, 0.059, 0.057],
  [0.089, 0.083, 0.079, 0.076, 0.073, 0.069, 0.066, 0.064, 0.062, 0.06, 0.058, 0.056, 0.054],
];
// ---- d: yatay bölme sayısı (0…3) ----
export const D_NOVENT = [1, 1.05, 1.15, 1.3];
export const D_VENT = [1, 1.05, 1.1, 1.15];
// ---- c, havalandırmasız, Ae > 1,25 m²: satır = kurulum türü 1…5, sütun = f ----
export const C_F = [0.6, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
export const C_NOVENT = [
  [1.225, 1.24, 1.265, 1.285, 1.305, 1.325, 1.35, 1.37, 1.395, 1.415, 1.435, 1.45, 1.47, 1.48, 1.495, 1.51, 1.52, 1.535, 1.55, 1.56],
  [1.21, 1.225, 1.245, 1.27, 1.29, 1.31, 1.33, 1.355, 1.375, 1.395, 1.415, 1.435, 1.45, 1.47, 1.48, 1.49, 1.505, 1.52, 1.53, 1.54],
  [1.19, 1.21, 1.235, 1.255, 1.275, 1.295, 1.315, 1.335, 1.36, 1.38, 1.4, 1.42, 1.435, 1.45, 1.465, 1.475, 1.49, 1.5, 1.515, 1.525],
  [1.17, 1.185, 1.21, 1.235, 1.255, 1.275, 1.29, 1.31, 1.33, 1.35, 1.37, 1.385, 1.4, 1.415, 1.43, 1.44, 1.455, 1.47, 1.48, 1.49],
  [1.113, 1.14, 1.17, 1.19, 1.21, 1.23, 1.255, 1.275, 1.295, 1.31, 1.325, 1.34, 1.355, 1.37, 1.38, 1.39, 1.405, 1.415, 1.425, 1.435],
];
// ---- c, havalandırmalı, Ae > 1,25 m²: satır = f, sütun = giriş kesiti VENT_IN ----
export const CV_F = [1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export const C_VENT = [
  [1.3, 1.41, 1.5, 1.56, 1.61, 1.65, 1.68, 1.71, 1.74, 1.76, 1.77, 1.8, 1.81, 1.83],
  [1.31, 1.43, 1.52, 1.58, 1.63, 1.67, 1.71, 1.74, 1.77, 1.79, 1.81, 1.83, 1.84, 1.86],
  [1.33, 1.46, 1.55, 1.62, 1.68, 1.72, 1.76, 1.79, 1.82, 1.85, 1.87, 1.89, 1.91, 1.92],
  [1.35, 1.48, 1.58, 1.66, 1.71, 1.76, 1.8, 1.83, 1.86, 1.89, 1.91, 1.93, 1.95, 1.97],
  [1.36, 1.5, 1.61, 1.68, 1.74, 1.79, 1.83, 1.87, 1.9, 1.92, 1.95, 1.97, 1.99, 2.0],
  [1.37, 1.52, 1.63, 1.71, 1.77, 1.82, 1.86, 1.89, 1.92, 1.95, 1.98, 2.0, 2.02, 2.03],
  [1.38, 1.53, 1.65, 1.73, 1.79, 1.84, 1.88, 1.92, 1.95, 1.98, 2.0, 2.02, 2.04, 2.06],
  [1.39, 1.54, 1.66, 1.75, 1.81, 1.86, 1.9, 1.94, 1.97, 2.0, 2.02, 2.05, 2.07, 2.08],
  [1.4, 1.55, 1.67, 1.76, 1.83, 1.88, 1.92, 1.96, 1.99, 2.02, 2.04, 2.07, 2.09, 2.1],
  [1.41, 1.56, 1.68, 1.77, 1.84, 1.89, 1.94, 1.98, 2.01, 2.04, 2.06, 2.09, 2.11, 2.12],
];
// ---- c, Ae ≤ 1,25 m²: g = h/w ----
export const C_SMALL = [[0, 1.0], [0.5, 1.09], [1, 1.19], [1.5, 1.28], [2, 1.37], [2.5, 1.45], [3, 1.53]];

// ---------------- Yardımcılar ----------------
const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };

/** İsteğe bağlı elle değer: boş bırakılabilir, 0 olamaz (alanDenetimi) */
const ELLE = { acik: true, bos: true };

/** Doğrusal ara değer (tablo dışında sınır değerine kenetlenir). xs artan sıralı. */
export function interp1(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  const n = xs.length - 1;
  if (x >= xs[n]) return ys[n];
  let i = 0;
  while (x > xs[i + 1]) i++;
  const t = (x - xs[i]) / (xs[i + 1] - xs[i]);
  return ys[i] + t * (ys[i + 1] - ys[i]);
}
/** Çift doğrusal ara değer: grid[i][j], i ↔ rows, j ↔ cols */
export function interp2(rows, cols, grid, r, c) {
  const col = (i) => interp1(cols, grid[i], c);
  if (r <= rows[0]) return col(0);
  const n = rows.length - 1;
  if (r >= rows[n]) return col(n);
  let i = 0;
  while (r > rows[i + 1]) i++;
  const t = (r - rows[i]) / (rows[i + 1] - rows[i]);
  return col(i) + t * (col(i + 1) - col(i));
}
const inRange = (xs, x) => x >= xs[0] - 1e-9 && x <= xs[xs.length - 1] + 1e-9;

// ---------------- IEC TR 60890 ----------------
/**
 * Etkin soğutma yüzeyi Ae = Σ A0·b (taban sayılmaz).
 * @param {{W:number,H:number,D:number}} dims m cinsinden genişlik, yükseklik, derinlik
 * @param {string} arrangement ARRANGEMENTS anahtarı
 * @param {boolean} topCovered üst yüzey örtülü (ör. tavan altına gömme, üstü kapalı)
 */
export function coolingSurface({ W, H, D }, arrangement = 'free', topCovered = false) {
  const ar = ARRANGEMENTS[arrangement] || ARRANGEMENTS.free;
  const bOf = (s) => (s === 'c' ? B.covered : B.exposed);
  const faces = [
    { key: 'top', label: tOut('Üst'), A0: W * D, b: topCovered ? B.topCovered : B.topExposed, covered: !!topCovered },
    { key: 'front', label: tOut('Ön'), A0: W * H, b: B.exposed, covered: false },
    { key: 'back', label: tOut('Arka'), A0: W * H, b: bOf(ar.back), covered: ar.back === 'c' },
    { key: 'left', label: tOut('Sol yan'), A0: D * H, b: bOf(ar.left), covered: ar.left === 'c' },
    { key: 'right', label: tOut('Sağ yan'), A0: D * H, b: bOf(ar.right), covered: ar.right === 'c' },
  ];
  for (const f of faces) f.Ae = f.A0 * f.b;
  const Ae = faces.reduce((s, f) => s + f.Ae, 0);
  // kurulum türü: üstü örtülü orta hücre (duvar önü) tür 5; diğerlerinde üst örtü türü bir artırır (en çok 5) — kabul
  const type = Math.min(5, ar.type + (topCovered ? 1 : 0));
  return { faces, Ae, Ab: W * D, type };
}

/**
 * Pano sabiti k
 * @returns {{k:number, src:string, warn:string|null, risk?:boolean, up?:number}} risk: alınan sınır değeri gerçekten daha iyimserdir; up: eğri dışında güvenli taraftaki k
 */
export function enclosureK(Ae, { vent = false, inlet = 0 } = {}) {
  if (!(Ae > 0)) return { k: NaN, src: '', warn: tOut('Ae sıfır') };
  if (Ae <= AE_SMALL) {
    const k = K_SMALL.k0 * Math.pow(Ae / K_SMALL.A0, -K_SMALL.n);
    return { k, src: tOut('Ae ≤ 1,25 m² eğrisi'), warn: Ae < K_SMALL.A0 ? tOut('Ae = {ae} m² eğri aralığının (≥ 0,08 m²) altında — dış değerleme', { ae: fmtN(Ae, 3) }) : null };
  }
  if (vent) {
    const k = interp2(VENT_IN, VENT_AE, K_VENT, inlet, Ae);
    const w = [];
    if (!inRange(VENT_IN, inlet)) w.push(tOut('giriş kesiti {inlet} cm² eğri aralığı (50…700 cm²) dışında — sınır değeri alındı', { inlet: fmtN(inlet, 0) }));
    if (Ae > VENT_AE[VENT_AE.length - 1]) w.push(tOut('Ae = {ae} m² > 14 m² — eğri sınırı alındı (güvenli tarafta)', { ae: fmtN(Ae, 2) }));
    return { k, src: tOut('havalandırmalı, Ae > 1,25 m² eğrisi'), warn: w.join('; ') || null, risk: inlet < VENT_IN[0] - 1e-9 };
  }
  const xs = K_NOVENT.map((p) => p[0]), last = K_NOVENT.length - 1;
  if (Ae > xs[last]) {
    // son iki noktadan log-log dış değer (k ∝ Ae^−n)
    const [a1, k1] = K_NOVENT[last - 1], [a2, k2] = K_NOVENT[last];
    const n = Math.log(k1 / k2) / Math.log(a2 / a1);
    return { k: k2 * Math.pow(Ae / a2, -n), src: tOut('havalandırmasız, Ae > 1,25 m² eğrisi'), warn: tOut('Ae = {ae} m² > 14 m² — eğri dışı değer (log-log)', { ae: fmtN(Ae, 2) }), up: k2 };
  }
  // log-log ara değer (eğri log ölçekte düzgündür)
  let i = 0;
  while (Ae > xs[i + 1]) i++;
  const [a1, k1] = K_NOVENT[i], [a2, k2] = K_NOVENT[i + 1];
  const u = Math.log(Ae / a1) / Math.log(a2 / a1);
  return { k: Math.exp(Math.log(k1) + u * Math.log(k2 / k1)), src: tOut('havalandırmasız, Ae > 1,25 m² eğrisi'), warn: null };
}

/** Yatay bölme katsayısı d (Ae > 1,25 m²; küçük panoda 1) */
export function partitionD(n, vent, large = true) {
  if (!large) return 1;
  const i = Math.max(0, Math.min(3, Math.round(n || 0)));
  return (vent ? D_VENT : D_NOVENT)[i];
}

/** Eğrinin son noktasından sonra son parçanın eğimiyle uzatma: azalan eğimli eğride gerçek değerin üstünde kalır (program kabulü, standart değeri değildir) */
const uzat = (xs, ys, x) => { const n = xs.length - 1; return x > xs[n] ? ys[n] + ((ys[n] - ys[n - 1]) / (xs[n] - xs[n - 1])) * (x - xs[n]) : null; };
/** Sıcaklık dağılım katsayısı c. up: eğri aralığının üstünde güvenli taraftaki değer (yalnız yargı için) */
export function cFactor({ large, vent, f, g, type = 1, inlet = 0 }) {
  if (!large) {
    const xs = C_SMALL.map((p) => p[0]);
    return { c: interp1(xs, C_SMALL.map((p) => p[1]), g), src: `g = h/w = ${fmtN(g, 3)} (Ae ≤ 1,25 m²)`, warn: inRange(xs, g) ? null : tOut('g = {g} eğri aralığı (0…3) dışında — sınır değeri alındı', { g: fmtN(g, 2) }), up: uzat(xs, C_SMALL.map((p) => p[1]), g) };
  }
  if (vent) {
    const w = [];
    if (!inRange(CV_F, f)) w.push(tOut('f = {f} eğri aralığı (1,5…10) dışında — sınır değeri alındı', { f: fmtN(f, 2) }));
    if (!inRange(VENT_IN, inlet)) w.push(tOut('giriş kesiti eğri aralığı dışında — sınır değeri alındı'));
    return { c: interp2(CV_F, VENT_IN, C_VENT, f, inlet), src: tOut('f = h^1,35/Ab = {f}, giriş {inlet} cm²', { f: fmtN(f, 3), inlet: fmtN(inlet, 0) }), warn: w.join('; ') || null, risk: f > CV_F[CV_F.length - 1] + 1e-9 };
  }
  const ty = Math.max(1, Math.min(5, Math.round(type || 1)));
  return { c: interp1(C_F, C_NOVENT[ty - 1], f), src: tOut('f = h^1,35/Ab = {f}, kurulum türü {type}', { f: fmtN(f, 3), type: ty }), warn: inRange(C_F, f) ? null : tOut('f = {f} eğri aralığı (0,6…10) dışında — sınır değeri alındı', { f: fmtN(f, 2) }), up: uzat(C_F, C_NOVENT[ty - 1], f) };
}

function fmtN(v, d = 2) { return v == null || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }); }

/** Seviye katsayısı m: Δt(seviye) = m·Δt0,5 */
export function levelFactor(level, c, large) {
  if (String(level) === '0.5') return 1;
  if (String(level) === '0.75') return large ? (1 + c) / 2 : c;
  return c;
}

/** Nemli olmayan havanın hacimsel ısı kapasitesi ρ·cp [J/(m³·K)] (deniz seviyesi, T °C) */
export function airRhoCp(T = 35) { return (101325 / (287.05 * (T + 273.15))) * 1007; }

/**
 * IEC TR 60890 pano içi hava sıcaklık artışı.
 * @param {object} p {W,H,D (mm), arrangement, topCovered, vent, inlet, outlet (cm²), partitions,
 *   P (W), Ta, Tlim (°C), level ('0.5'|'0.75'|'1.0'), kManual, cManual, AeManual, Itot (A), Pfixed (W)}
 */
export function iec60890(p) {
  const errors = [], warnings = [], cond = []; // cond: sağlanmayan / doğrulanmayan yöntem koşulu — sonuç "uygun" olamaz
  const kosul = (m) => { warnings.push(m); cond.push(m); };
  const W = pos(p.W), H = pos(p.H), D = pos(p.D);
  if (!W || !H || !D) errors.push(tOut('Pano boyutları (G, Y, D) sıfırdan büyük olmalı'));
  const P = num(p.P);
  if (!(P >= 0)) errors.push(tOut('Toplam güç kaybı P ≥ 0 olmalı'));
  const Ta = num(p.Ta, DEFAULT_TA), Tlim = num(p.Tlim, DEFAULT_TLIM);
  if (!isFinite(Ta)) errors.push(tOut('Ortam sıcaklığı geçersiz'));
  if (errors.length) return { ok: false, errors, warnings };
  const dims = { W: W / 1000, H: H / 1000, D: D / 1000 };
  const surf = coolingSurface(dims, p.arrangement, !!p.topCovered);
  const AeMan = pos(p.AeManual);
  const Ae = AeMan ?? surf.Ae;
  const large = Ae > AE_SMALL;
  let vent = !!p.vent;
  const inlet = num(p.inlet, 0), outlet = num(p.outlet, 0);
  if (vent && !large) { warnings.push(tOut('Havalandırma açıklıklı yöntem yalnız Ae > 1,25 m² panolar için tanımlıdır — havalandırmasız hesaplandı (güvenli tarafta)')); vent = false; }
  if (vent) {
    if (!(inlet > 0)) { errors.push(tOut('Havalandırma girişi kesiti (cm²) girilmeli')); return { ok: false, errors, warnings }; }
    if (!(outlet >= 1.1 * inlet - 1e-9)) kosul(tOut('Çıkış açıklığı kesiti girişin en az 1,1 katı olmalı (uygulama koşulu): {outlet} < {min} cm²', { outlet: fmtN(outlet, 0), min: fmtN(1.1 * inlet, 0) }));
  }
  let parts = Math.round(num(p.partitions, 0));
  if (parts < 0) parts = 0;
  if (parts > 3) { kosul(tOut('{parts} yatay bölme: yöntem en çok 3 yatay bölmeye kadar geçerlidir — d katsayısı 3 bölme için alındı', { parts })); parts = 3; }
  if (parts > 0 && !large) warnings.push(tOut('Ae ≤ 1,25 m² panoda yatay bölme katsayısı tanımlı değil (d = 1)'));
  if (vent && parts > 0 && p.partOpen !== true) kosul(tOut('Havalandırmalı ve bölmeli panoda her yatay bölmedeki açıklık, bölmenin yatay kesitinin en az %50\'si olmalı (uygulama koşulu)'));
  const Itot = num(p.Itot, 0);
  if (Itot > I_MAX_METHOD) kosul(tOut('Toplam besleme akımı {i} A > {max} A — yöntemin uygulama sınırı aşıldı', { i: fmtN(Itot, 0), max: I_MAX_METHOD }));
  const x = vent ? X_VENT : X_NOVENT;
  const kr = enclosureK(Ae, { vent, inlet });
  const kMan = pos(p.kManual);
  const elle = (m, alan) => kosul(`${m}; ${tOut('standarttaki eğriden okunan değeri "{alan}" alanına girin', { alan })}`);
  const k = kMan ?? kr.k;
  const d = partitionD(parts, vent, large);
  const f = Math.pow(dims.H, 1.35) / surf.Ab;
  const g = dims.H / dims.W;
  const cr = cFactor({ large, vent, f, g, type: num(p.type, surf.type) || surf.type, inlet });
  const cMan = pos(p.cManual);
  const c = cMan ?? cr.c;
  const dt05 = d * k * Math.pow(P, x);
  const dt10 = c * dt05;
  const dt075 = large ? (dt05 + dt10) / 2 : dt10;
  const T05 = Ta + dt05, T075 = Ta + dt075, T10 = Ta + dt10;
  const level = ['0.5', '0.75', '1.0'].includes(String(p.level)) ? String(p.level) : '1.0';
  const m = levelFactor(level, c, large);
  const Tdev = Ta + m * dt05;
  // eğrinin dışına uzatılan k: eğrinin son değeriyle sınır aşılıyorsa sonuç onaylanmaz (aşağıda c için de aynı kural)
  if (kr.warn) (!kMan && (kr.risk || (kr.up && isFinite(Tlim) && Ta + (m * dt05 * kr.up) / k > Tlim + 1e-9)) ? (m2) => elle(m2, tOut('k elle')) : (m2) => warnings.push(m2))(kr.warn);
  // eğri aralığının üstünde c gerçekte daha büyüktür: güvenli taraftaki değerle sınır aşılıyorsa sonuç onaylanmaz
  if (cr.warn && !cMan) (cr.risk || (cr.up && isFinite(Tlim) && Ta + levelFactor(level, cr.up, large) * dt05 > Tlim + 1e-9) ? (m2) => elle(m2, tOut('c elle')) : (m2) => warnings.push(m2))(cr.warn);
  // P = 0 W: pano boş ya da kayıp verisi yok — iç hava = ortam çıkar, bu bir "uygun" sonucu değildir
  const okDev = !isFinite(Tlim) ? null : Tdev > Tlim + 1e-9 ? false : P > 0 && !(p.missing > 0) && !(p.missingRows > 0) && !cond.length ? true : null;
  // ---- kullanıma göre öneri (ters çözüm) ----
  const dTallow = Tlim - Ta;
  let Pallow = null, lambda = null, fanM3h = null, AeReq = null;
  if (dTallow > 0) {
    Pallow = Math.pow(dTallow / (m * d * k), 1 / x);
    const Pfixed = Math.max(0, Math.min(P, num(p.Pfixed, 0)));
    const Pvar = P - Pfixed;
    if (P > Pallow) {
      lambda = Pvar > 0 ? Math.sqrt(Math.max(0, Pallow - Pfixed) / Pvar) : 0;
      fanM3h = ((P - Pallow) * 3600) / (airRhoCp(Ta) * dTallow);
      AeReq = requiredAe(P, dTallow / (m * d), { vent, inlet, x, kOverride: !!kMan });
    }
  }
  if (!(dTallow > 0)) warnings.push(tOut('Ortam sıcaklığı ({ta} °C) cihaz sınırına ({lim} °C) eşit/üstünde — pasif soğutma yeterli olamaz', { ta: fmtN(Ta, 1), lim: fmtN(Tlim, 1) }));
  if (kMan) warnings.push(tOut('k elle girildi ({manual}); eğri değeri {curve}', { manual: fmtN(kMan, 4), curve: fmtN(kr.k, 4) }));
  if (cMan) warnings.push(tOut('c elle girildi ({manual}); eğri değeri {curve}', { manual: fmtN(cMan, 3), curve: fmtN(cr.c, 3) }));
  if (AeMan) warnings.push(tOut('Ae elle girildi ({manual} m²); boyutlardan {calc} m²', { manual: fmtN(AeMan, 3), calc: fmtN(surf.Ae, 3) }));
  return {
    ok: true, errors, warnings, dims, surf, Ae, AeCalc: surf.Ae, large, vent, inlet, outlet, parts, x, k, kCurve: kr.k, kSrc: kMan ? 'elle' : kr.src, d,
    f, g, c, cCurve: cr.c, cSrc: cMan ? 'elle' : cr.src, type: num(p.type, surf.type) || surf.type, P, Ta, Tlim, dt05, dt075, dt10, T05, T075, T10,
    level, m, Tdev, okDev, missing: p.missing || 0, missingRows: p.missingRows || 0, missingNames: p.missingNames || [], cond, dTallow, Pallow, lambda, fanM3h, AeReq, Itot,
  };
}

/** Gereken Ae (ters çözüm, c ve d sabit tutularak): k(Ae)·P^x ≤ target */
export function requiredAe(P, target, { vent = false, inlet = 0, x = X_NOVENT, kOverride = false } = {}) {
  if (kOverride || !(P > 0) || !(target > 0)) return null;
  const kReq = target / Math.pow(P, x);
  const kOf = (A) => enclosureK(A, { vent: vent && A > AE_SMALL, inlet }).k;
  let lo = 0.02, hi = 60;
  if (kOf(hi) > kReq) return Infinity;
  if (kOf(lo) <= kReq) return lo;
  for (let i = 0; i < 80; i++) { const mid = Math.sqrt(lo * hi); if (kOf(mid) > kReq) lo = mid; else hi = mid; }
  return hi;
}

// ---------------- Kayıp güçler ----------------
// poleLoss / breakerLoss / conductorR / conductorLoss / neutralCurrent: src/losses.js (yukarıda yeniden dışa açılır)

// ---------------- DIN 43671 bara ----------------
// Tek bara (faz başına), AC, 35 °C ortam / 65 °C bara, dik yerleşim: [çıplak, boyalı] A
export const DIN43671 = {
  '12x2': [108, 123], '15x2': [128, 148], '15x3': [162, 187], '20x2': [162, 189], '20x3': [204, 237], '20x5': [274, 319],
  '20x10': [427, 497], '25x3': [245, 287], '25x5': [327, 384], '30x3': [285, 337], '30x5': [379, 447], '30x10': [573, 676],
  '40x3': [366, 435], '40x5': [482, 573], '40x10': [715, 850], '50x5': [583, 697], '50x10': [852, 1020], '60x5': [688, 826],
  '60x10': [985, 1180], '80x5': [885, 1070], '80x10': [1240, 1500], '100x5': [1080, 1300], '100x10': [1490, 1810],
  '120x10': [1740, 2110], '160x10': [2220, 2700], '200x10': [2690, 3290],
};
export const BAR_SIZES = Object.keys(DIN43671);
// Faz başına paralel bara sayısı katsayısı (bara kalınlığı kadar aralıkla; DIN 43671 çoklu bara sütunlarından türetilmiş yaklaşık oran)
export const BAR_MULTI = { 1: 1, 2: 1.7, 3: 2.35, 4: 2.9 };
export const BAR_FLAT = 0.85; // yatık (düz) yerleşim yaklaşık azaltma katsayısı (kabul)
export const BAR_EXP = 1.7; // Δθ ∝ I^1,7 yaklaşıklığı
export const DIN_TA = 35, DIN_DT = 30;

/**
 * n paralel baranın taşıma akımının tek bara akımına oranı için sınırlar [alt, üst] (bara aralığı = kalınlık).
 * Isı dengesi: n baralı pakette toplam akım I için kayıp (I²·R1/n)·K, tek baranın attığı ısı Q1 = I1²·R1 → I/I1 = √((n/K)·Qn/Q1).
 *   alt = 1  : paketin dış yüzeyi tek baranınkinden küçük olamaz (Qn ≥ Q1); deri / yakınlık etkisi ve akım paylaşımı kaybı
 *              eşit paylaşımın n katını aşmadıkça (K ≤ n) paket en az tek bara kadar akım taşır.
 *   üst      : ek AC kaybı ve paylaşım farkı yok (K = 1). Işınım yalnız dış zarftan; taşınım dış zarf + aralıklar. Dış yüzey
 *              laminer düşey levha Nu = 0,59·Ra^¼, aralık kısa düşey kanal Nu = (El/24)·(1 − e^(−35/El))^¾. Boyalı ε = 0,8;
 *              çıplakta ε = 0 alınır (ışınım oranı düşürdüğünden sonuç üst sınırdır). Her bara tek başınaymış gibi: ≤ n.
 */
export function multiBarLimits(w, th, n, { painted = false, Ta = DIN_TA, thetaMax = 65 } = {}) {
  if (!(n > 1)) return [1, 1];
  const h = Math.max(w, th) / 1000, g = Math.min(w, th) / 1000, dT = Math.max(thetaMax - Ta, 1);
  const Ts = thetaMax + 273.15, Tu = Ta + 273.15, Tf = (Ts + Tu) / 2;
  const nu = 1.79e-5 * (Tf / 323) ** 1.7, k = 0.0279 * (Tf / 323) ** 0.8, gr = (9.81 * dT) / (Tf * nu * (nu / 0.7)); // hava özellikleri
  const hc = (0.59 * (gr * h ** 3) ** 0.25 * k) / h, El = (gr * g ** 4) / h;
  const hg = Math.min(hc, ((El / 24) * (1 - Math.exp(-35 / El)) ** 0.75 * k) / g);
  const hr = painted ? (0.8 * 5.67e-8 * (Ts ** 4 - Tu ** 4)) / dT : 0;
  const env = h + (2 * n - 1) * g, one = h + g; // çevre / 2
  return [1, Math.min(n, Math.sqrt((n * ((hc + hr) * env + hg * (n - 1) * h)) / ((hc + hr) * one)))];
}

/**
 * Bara sıcaklık artışı tahmini (DIN 43671 tablo akımı + ortam düzeltmesi).
 * Birden çok barada üretici akımı (Itab) yoksa Iizin yalnız tahmindir; yargı multiBarLimits sınırlarıyla üç sonuçludur (pass null = kontrol edilemedi).
 * Iizin = Itab·kn·kd·((θmax − θa)/30)^(1/1,7);  Δθ = 30·(I/(Itab·kn·kd))^1,7;  θbara = θa + Δθ
 * @param {object} p {size:'40x10', n, painted, flat, I, Ta (baranın çevresindeki hava), thetaMax, Itab (elle)}
 */
export function busbarCheck(p) {
  const errors = [], warnings = [];
  const size = String(p.size || '');
  const [w, th] = size.split('x').map(Number);
  const n = Math.max(1, Math.min(4, Math.round(num(p.n, 1))));
  const tab = DIN43671[size];
  const ItabMan = pos(p.Itab);
  if (!tab && !ItabMan) errors.push(tOut('Bara boyutu {size} DIN 43671 tablosunda yok — tablo akımını elle girin', { size: size || '?' }));
  if (!(w > 0) || !(th > 0)) errors.push(tOut('Bara boyutu "genişlik x kalınlık" (mm) biçiminde olmalı'));
  const I = num(p.I, 0), Ta = num(p.Ta, DIN_TA), thetaMax = num(p.thetaMax, 85);
  if (!(I >= 0)) errors.push(tOut('Bara akımı ≥ 0 olmalı'));
  if (errors.length) return { ok: false, errors, warnings };
  const Itab = ItabMan ?? tab[p.painted ? 1 : 0];
  const [lo, hi] = ItabMan ? [1, 1] : multiBarLimits(w, th, n, { painted: !!p.painted, Ta, thetaMax });
  const kn = ItabMan ? 1 : Math.min(BAR_MULTI[n], hi); // yaklaşık katsayı fiziksel üst sınırı aşamaz
  const kd = p.flat ? BAR_FLAT : 1;
  const Ibase = Itab * kn * kd;
  const dTa = thetaMax - Ta;
  const k2 = dTa > 0 ? Math.pow(dTa / DIN_DT, 1 / BAR_EXP) : 0;
  const Iallow = Ibase * k2;
  const dTheta = DIN_DT * Math.pow(I / Ibase, BAR_EXP);
  const theta = Ta + dTheta;
  // θa ≥ θmax ise bara hiç akım taşıyamaz (Iizin = 0) — I = 0 olsa bile uygun sayılmaz
  let ok = Iallow > 0 && I <= Iallow + 1e-9;
  // paralel bara: yaklaşık katsayı yargı veremez — tek bara akımına kadar uygun, ideal üst sınırın üstünde uygun değil, arası kontrol edilemedi
  let Imin = null, Imax = null, why = '';
  if (n > 1 && !ItabMan) {
    Imin = Itab * lo * kd * k2; Imax = Itab * hi * k2; // yatıkta da dik paketin sınırı: üst sınır küçültülmez
    ok = !(Iallow > 0) || I > Imax + 1e-9 ? false : I <= Imin + 1e-9 ? true : null;
    if (ok == null) why = tOut('{n} paralel baranın akımı doğrulanamadı: üreticinin {n} baralı toplam akımını "Tablo akımı elle" alanına girin', { n });
  }
  if (!(dTa > 0)) warnings.push(tOut('Bara çevresindeki hava (θa) izin verilen bara sıcaklığına (θmax) ulaşıyor/aşıyor — Iizin = 0, bara akım taşıyamaz'));
  if (n > 1 && !ItabMan) warnings.push(tOut('{n} paralel bara katsayısı {k} yaklaşıktır (bara aralığı = kalınlık kabulü)', { n, k: fmtN(kn, 2) }));
  if (Imax > 0) warnings.push(tOut('Paralel bara: tek bara akımına ({lo} A) kadar uygun, ideal ısı dengesi üst sınırının ({hi} A) üstünde uygun değil, arada kontrol edilemedi sayılır; yaklaşık katsayı sonuçta kullanılmaz', { lo: fmtN(Imin, 0), hi: fmtN(Imax, 0) }));
  if (p.flat) warnings.push(tOut('Yatık yerleşim katsayısı {k} kabuldür', { k: BAR_FLAT }));
  if (I > 0 && I / Ibase > 2.5) warnings.push(tOut('Akım tablo değerinin 2,5 katından büyük — tahmin geçerlilik dışı'));
  if (Ta > 60) warnings.push(tOut('Bara çevresindeki hava 60 °C\'nin üzerinde — DIN 43671 düzeltmesi bu bölgede güvenilir değil'));
  if (thetaMax > 105) warnings.push(tOut('İzin verilen bara sıcaklığı 105 °C\'den büyük — mesnet/terminal malzemesinin sınırını (IEC 61439-1 Tablo 6) kontrol edin'));
  const S = w * th * n; // mm²
  return { ok: true, errors, warnings, size, w, t: th, n, painted: !!p.painted, flat: !!p.flat, S, Itab, ItabManual: !!ItabMan, kn, kd, Ibase, k2, Iallow, I, Ta, thetaMax, dTheta, theta, Imin, Imax, why, pass: ok, util: Iallow > 0 ? I / (Imin ?? Iallow) : Infinity };
}

// ---------------- Panodan kayıp tablosu ----------------
export const DEFAULTS = {
  src: 'panel', Pmanual: 300, W: 600, H: 800, D: 250, arrangement: 'wall', topCovered: false, vent: false, inlet: 200, outlet: 250,
  partitions: 0, partOpen: false, type: '', Ta: DEFAULT_TA, Tlim: DEFAULT_TLIM, level: '1.0', kManual: '', cManual: '', AeManual: '',
  rdf: 1, useKs: true, Lw: 1, thetaCable: 70, LwFeed: 1, mainPoles: 3,
  bus: { on: false, size: '30x5', n: 1, painted: false, flat: false, L: '', kac: 1, thetaMax: 85, pos: '1.0', Itab: '', check: 'In' },
  overrides: {}, custom: [], report: false,
};
/** Varsayılanlarla tamamlanmış durum (eksik anahtarlar eklenir; nesne yerinde güncellenir) */
export function fillDefaults(st) {
  for (const [k, v] of Object.entries(DEFAULTS)) {
    if (!(k in st)) st[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  for (const [k, v] of Object.entries(DEFAULTS.bus)) if (!(k in st.bus)) st.bus[k] = v;
  if (!st.overrides || typeof st.overrides !== 'object') st.overrides = {};
  if (!Array.isArray(st.custom)) st.custom = [];
  return st;
}

const PH = ['L1', 'L2', 'L3'];
let harmSource = null;
/** Devre harmoniklerini bağlar (src/ext/dimension.js): (pn) => ((row) => {THDi, THDi3n} | null) | null, I1'in yüzdesi; PANOISI ile PANOYERLESIM aynı sayıyı verir */
export function setThermalHarm(fn) { harmSource = typeof fn === 'function' ? fn : null; }
/** Faz iletkenleri faz kesitiyle, nötr kendi kesitiyle (küçük nötrün direnci büyüktür; kalın nötr faz gibi sayılır): Σ I²·R */
const wireLoss = ({ I, IN = 0, S, SN, ...o }) => conductorLoss({ currents: I, S, ...o }) + conductorLoss({ currents: [IN], S: SN > 0 ? Math.min(SN, S) : S, ...o });

/**
 * Pano sonucundan (panel.js computePanel/computeProject satırları) kayıp güç satırları.
 * Cihaz: P = n·Ppol·(rdf·Ib/In)²;  pano içi iletken: P = Σ I²·R'(θ)·Lw;  bara: Σ I²·R'(θbara)·L
 * @param {object} pn pano (panel.js)
 * @param {object} res computePanel sonucu
 * @param {object} st ısıl durum (fillDefaults)
 * @param {number} thetaBar bara iletken sıcaklığı (°C; yineleme için)
 * @param {{harm?: ((row)=>{THDi, THDi3n}|null)|null, lookup?: (id)=>object|null, extra?: [{key, label, P, src}]}} opts d3c/cabcheck: lookup verilirse cihazın katalog
 *   kaydındaki Pv (losses.table / Pv_W_per_pole_at_In) kutup başına kayıp olarak kullanılır (öncelik: elle > katalog > tablo);
 *   katalog kaydı olan KAK (rcdCatalogId) ayrı satır olur. extra: sabit kayıplı ek cihaz satırları (ör. pano yerleşimindeki
 *   güç kaynağı, kontaktör — katalog P_W); {eksik: true} kaybı bilinmeyen cihazdır. opts verilmezse davranış eskisiyle aynıdır.
 */
export function panelLosses(pn, res, st, thetaBar = 65, opts = {}) {
  const harmOf = opts?.harm !== undefined ? opts.harm : harmSource?.(pn) ?? null;
  const ov = st.overrides || {};
  const look = typeof opts?.lookup === 'function' ? opts.lookup : null;
  const catPole = (id, In) => {
    if (!look || !id) return null;
    let rec = null;
    try { rec = look(id); } catch { rec = null; }
    const v = rec ? poleLossOf(rec, In) : null;
    return v != null && isFinite(+v) && +v >= 0 ? { P: +v, id: rec.id || id } : null;
  };
  const isRcbo = (c) => {
    if (!look || c.virtual || !c.catalogId) return false;
    try { return look(c.catalogId)?.kind === 'RCBO'; } catch { return false; }
  };
  const rdf = num(st.rdf, 1) > 0 ? num(st.rdf, 1) : 1;
  const Lw = Math.max(0, num(st.Lw, 1)), thetaC = num(st.thetaCable, 70);
  const rows = [];
  const phase = { L1: 0, L2: 0, L3: 0 };
  const dist = { L1: 0, L2: 0, L3: 0 }, other = { L1: 0, L2: 0, L3: 0 }; let trip = 0; // Σ I1·THDi, 3'ün katları dışındaki harmonikler (faz başına) ve Σ I1·THDi3n: harmonikler aritmetik toplanır (güvenli taraf)
  const add = (r) => {
    const o = ov[r.key] || {};
    r.off = !!o.off;
    if (r.kind === 'device') {
      r.PpoleAuto = poleLoss(r.In);
      const cat = catPole(r.catalogId, r.In);
      if (cat) { r.PpoleCat = cat.P; r.catalogId = cat.id; }
      r.Ppole = pos(o.Ppole) ?? (cat ? cat.P : r.PpoleAuto);
      // PpoleKind: dilden bağımsız kaynak kodu (karşılaştırmalar için); PpoleSrc yalnız gösterim/rapor metni
      r.PpoleKind = pos(o.Ppole) ? 'manual' : cat ? 'catalog' : 'table';
      r.PpoleSrc = pos(o.Ppole) ? tOut('elle') : cat ? tOut('katalog {id}', { id: cat.id }) : poleLossSource(r.In);
      r.Pcalc = breakerLoss({ In: r.In, currents: r.currents, Ppole: r.Ppole });
    }
    if (o.P !== '' && o.P != null && isFinite(+o.P) && +o.P >= 0) r.Pman = +o.P;
    r.P = r.off ? 0 : (r.Pman ?? r.Pcalc ?? 0);
    rows.push(r);
  };
  /** Kesiti, anma akımı ya da akımı bilinmeyen satır: 0 W değil, eksik (elle W yazılmış ya da kapatılmışsa eksik değildir) */
  const addEksik = (r) => { add({ ...r, Pcalc: 0 }); if (!r.off && rows.at(-1).Pman == null && !rows.at(-1).off) rows.at(-1).eksik = rows.at(-1).veri = true; };
  for (const c of res.rows || []) {
    // tali pano çıkışında tek fazlı yüklerin gerçek faz dağılımı (panel.js row.phS)
    const If = c.phS ? PH.map((k) => 3 * (+c.I || 0) * rdf * (c.phS[k] || 0)) : null, I1 = If ? Math.max(...If) : (+c.I || 0) * rdf;
    const H = I1 > 0 ? harmOf?.(c) : null, h3 = Math.max(0, +H?.THDi3n || 0) / 100, hd = Math.max(0, +H?.THDi || 0) / 100, ho = Math.sqrt(Math.max(0, hd * hd - h3 * h3));
    const F = Math.sqrt(1 + hd * hd); // cihaz ve iletken etkin akımla ısınır: Irms = I1·√(1 + THDi²)
    const Iph = If ? If.map((x) => x * F) : null, I = I1 * F;
    const In = +c.InUsed || 0;
    const three = c.phase === '3F';
    const taban = PH.map((k, i) => (If ? If[i] : three || c.phase === k ? I1 : 0)); // temel bileşen
    PH.forEach((k, i) => { phase[k] += taban[i]; dist[k] += taban[i] * hd; other[k] += taban[i] * ho; trip += taban[i] * h3; });
    // üç fazlı satırın nötrü: dengesizlik akımı (öbür harmoniklerin dengesizliği de nötrden döner) ile üç fazın 3'ün katı harmoniklerinin toplamı
    const INu = three ? Math.hypot(If ? neutralCurrent(...If) * Math.sqrt(1 + ho * ho) : 0, taban[0] * h3 + taban[1] * h3 + taban[2] * h3) : 0, IN = INu > 1e-6 * I1 ? INu : 0;
    const id = c.virtual ? c.no : String(c.no);
    // d3c/cabcheck: KAK katalogdan ayrı satır olarak sayılıyorsa devre cihazı 1 kutuplu (KAK'ın kutupları KAK satırında).
    // Devre cihazı RCBO ise (pano yerleşimi src/cabinet.js devicesFromPanel ayrı KAK koymaz) ayrı KAK satırı açılmaz.
    const rcdSep = !!(look && In > 0 && c.rcd && c.rcdCatalogId && !isRcbo(c) && catPole(c.rcdCatalogId, In));
    const poles = three ? 3 : c.rcd && !rcdSep ? 2 : 1;
    const label = c.virtual ? tOut('{name} besleme şalteri', { name: c.no.slice(1) }) : tOut('Devre {no} {desc}', { no: c.no, desc: c.desc || '' }).trim();
    if (In > 0) add({ key: 'c:' + id, kind: 'device', label: `${label} (${rowDeviceText(c)}, ${poles}K)`, In, Ib: I, poles, currents: Iph || Array(poles).fill(I), catalogId: c.catalogId || null });
    else if (I > 0 && !c.spare) addEksik({ key: 'c:' + id, kind: 'catalog', label, src: '' });
    // d3c/cabcheck: katalog kaydı olan KAK (RCCB) — yalnız lookup ile ve kayıtta kayıp verisi varsa ayrı satır
    if (rcdSep) {
      const rp = three ? 4 : 2;
      add({ key: 'r:' + id, kind: 'device', label: `${label} KAK (${rp}K)`, In, Ib: I, poles: rp, currents: three ? [I, I, I, 0] : [I, I], catalogId: c.rcdCatalogId });
    }
    const S = +c.S || 0;
    const nc0 = three ? (IN > 0 ? 4 : 3) : 2, np = Math.max(1, Math.round(num(c.n, 1))), nc = np > 1 ? `${np}×${nc0}` : nc0; // np: paralel kablo
    if (Lw > 0 && !c.spare && (c.I == null || (I > 0 && !(S > 0)))) addEksik({ key: 'w:' + id, kind: 'wire', label: c.virtual ? tOut('{name} pano içi iletken {nc}×{s} mm², {l} m', { name: c.no.slice(1), nc, s: fmtN(S || null, 1), l: fmtN(Lw, 2) }) : tOut('Devre {no} pano içi iletken {nc}×{s} mm², {l} m', { no: c.no, nc, s: fmtN(S || null, 1), l: fmtN(Lw, 2) }), Ib: c.I == null ? null : I, L: Lw, nc });
    else if (Lw > 0 && S > 0) {
      const cur = Iph || Array(three ? 3 : 2).fill(I);
      add({ key: 'w:' + id, kind: 'wire', label: (c.virtual ? tOut('{name} pano içi iletken {nc}×{s} mm², {l} m', { name: c.no.slice(1), nc, s: fmtN(S, 1), l: fmtN(Lw, 2) }) : tOut('Devre {no} pano içi iletken {nc}×{s} mm², {l} m', { no: c.no, nc, s: fmtN(S, 1), l: fmtN(Lw, 2) })), Ib: I, S, L: Lw, nc, currents: IN > 0 ? [...cur, IN] : cur, Pcalc: wireLoss({ I: cur, IN, S: S * np, SN: neutralS(c) * np, L: Lw, theta: thetaC, mat: c.mat || 'Cu' }) });
    }
  }
  // ana şalter / besleme / bara: faz başına Σ devre akımı (aritmetik toplam, güvenli taraf) · ks (pano eşzamanlılık katsayısı)
  // talep profili seçiliyse etkin katsayı (PANO, YUKAKISI ve KAYIPRAPOR ile aynı)
  const ks = st.useKs === false ? 1 : res.demand ? Math.max(0, num(res.demand.k, 1)) : (num(pn.ks, 1) > 0 ? Math.min(1, num(pn.ks, 1)) : 1);
  const IL1 = PH.map((k) => phase[k] * ks), IL = PH.map((k, i) => (dist[k] > 0 ? Math.hypot(IL1[i], dist[k] * ks) : IL1[i]));
  const IN = trip > 0 || PH.some((k) => other[k] > 0) ? Math.hypot(neutralCurrent(...IL1), neutralCurrent(...PH.map((k) => other[k] * ks)), trip * ks) : neutralCurrent(...IL1);
  const Imax = Math.max(...IL);
  const main = +res.main || 0;
  if (main > 0) {
    const mp = num(st.mainPoles, 3) === 4 ? 4 : 3;
    const cur = mp === 4 ? [...IL, IN] : IL;
    add({ key: 'main', kind: 'device', label: tOut('Ana şalter {type}{main} ({mp}K)', { type: isMccbMain(pn, main) ? 'MCCB ' : (pn.mainCurve || 'C'), main, mp }), In: main, Ib: Imax, poles: mp, currents: cur, catalogId: pn.mainCatalogId || null });
  } else if (Imax > 0) addEksik({ key: 'main', kind: 'catalog', label: tOut('Ana şalter'), src: '' });
  const feed = pn.feeder || {};
  const LwF = Math.max(0, num(st.LwFeed, 1));
  const nBad = given(feed.n) && !(Number.isInteger(sayi(feed.n)) && sayi(feed.n) >= 1); // 1,5 kablo yuvarlanmaz
  const nPar = nBad ? 1 : +feed.n || 1;
  const Sf = (+feed.S || 0) * nPar;
  if (LwF > 0 && Imax > 0 && (nBad || !(Sf > 0))) addEksik({ key: 'feed', kind: 'wire', label: tOut('Besleme iletkeni pano içi {par}{s} mm², {l} m (L1-L3 + N)', { par: '', s: fmtN(+feed.S || null, 1), l: fmtN(LwF, 2) }), Ib: Imax, L: LwF, nc: 4 });
  else if (LwF > 0 && Sf > 0) {
    const cur = [...IL, IN];
    add({ key: 'feed', kind: 'wire', label: tOut('Besleme iletkeni pano içi {par}{s} mm², {l} m (L1-L3 + N)', { par: nPar > 1 ? nPar + '×' : '', s: fmtN(+feed.S, 1), l: fmtN(LwF, 2) }), Ib: Imax, S: Sf, L: LwF, nc: 4, currents: cur, Pcalc: wireLoss({ I: IL, IN, S: Sf, SN: neutralS(feed) * nPar, L: LwF, theta: thetaC, mat: feed.mat || 'Cu' }) });
  }
  const bus = st.bus || {};
  if (bus.on) {
    const [w, th] = String(bus.size || '').split('x').map(Number);
    const n = Math.max(1, Math.min(4, Math.round(num(bus.n, 1))));
    const Lb = pos(bus.L) ?? (num(st.W, 600) / 1000);
    if (w > 0 && th > 0) {
      const S = w * th * n, kac = pos(bus.kac) ?? 1;
      const cur = [...IL, IN];
      add({ key: 'bus', kind: 'bus', label: tOut('Ana bara {par}{size} mm Cu, {l} m (L1-L3 + N, θ ≈ {theta} °C)', { par: n > 1 ? n + '×' : '', size: bus.size, l: fmtN(Lb, 2), theta: fmtN(thetaBar, 0) }), Ib: Imax, S, L: Lb, nc: 4, currents: cur, theta: thetaBar, Pcalc: conductorLoss({ currents: cur, S, L: Lb, theta: thetaBar, mat: 'Cu', kac }) });
    } else addEksik({ key: 'bus', kind: 'wire', label: tOut('Ana bara'), Ib: Imax, L: Lb, nc: 4 });
  }
  for (const x of Array.isArray(opts?.extra) ? opts.extra : []) {
    if (!x || !x.key) continue;
    if (x.eksik) { // panodaki cihazın kaybı bilinmiyor: elle yazılmış, satırı kapatılmış ya da adıyla ek kayıp satırına yazılmışsa eksik değildir
      const r = { key: x.key, kind: 'catalog', label: x.label || x.key, Pcalc: 0, src: '', at: x.at };
      add(r);
      const named = !!x.tag && st.custom.some((c) => sayi(c.W) != null && String(c.name ?? '').split(/[\s,;()]+/).includes(x.tag));
      if (!r.off && r.Pman == null && !named) r.eksik = true;
      continue;
    }
    if (!(num(x.P, -1) >= 0)) continue;
    add({ key: x.key, kind: 'catalog', label: x.label || x.key, P: +x.P, Pcalc: +x.P, src: x.src || '', ...(x.at ? { at: x.at } : {}) });
  }
  for (let i = 0; i < st.custom.length; i++) {
    const c = st.custom[i];
    const eksik = !((sayi(c.W) ?? -1) >= 0) || (c.qty != null && !((sayi(c.qty) ?? -1) >= 0)); // boş ya da eksi güç / adet 0 W değildir (adet anahtarı olmayan eski satır: 1)
    const q = Math.max(0, num(c.qty, 1)), Pw = Math.max(0, num(c.W, 0));
    rows.push({ key: 'x:' + i, kind: 'custom', label: `${c.name || tOut('Ek kayıp')}${q !== 1 ? ` × ${fmtN(q, 2)}` : ''}`, P: q * Pw, Pcalc: q * Pw, custom: true, idx: i, ...(eksik ? { eksik } : {}) });
  }
  const total = rows.reduce((s, r) => s + (r.P || 0), 0);
  const fixed = rows.filter((r) => r.kind === 'custom' || r.kind === 'catalog' || r.Pman != null).reduce((s, r) => s + (r.P || 0), 0);
  return { rows, total, fixed, IL, IN, Imax, main, rdf, ks };
}

/**
 * Pano için tam ısıl analiz: kayıplar ↔ iç sıcaklık ↔ bara sıcaklığı yinelemesi.
 * @param {object} pn pano (panel.js) ya da null (elle P)
 * @param {object} res computePanel/computeProject sonucu ya da null
 * @param {object} st ısıl durum
 */
// Bara konumuna göre çevre havası: UI seçimi sayı (0.5) ya da metin ('0.5') olabilir — ikisi de kabul edilir
const busAirT = (r, pos) => { const p = String(pos); return p === '0.5' ? r.T05 : p === '0.75' ? r.T075 : r.T10; };

export function thermalAnalysis(pn, res, st, opts = {}) {
  fillDefaults(st);
  const usePanel = st.src !== 'manual' && pn && res;
  const bus0 = usePanel && st.bus?.on ? st.bus : null;
  if (!usePanel && sayi(st.Pmanual) == null) return { ok: false, errors: [tOut('Toplam güç kaybı girilmedi: P [W] değerini girin (0 yazılabilir)')], warnings: [], usePanel: false, losses: null, r: null, bus: null };
  const bad = alanDenetimi([
    ...(usePanel ? [] : [[st.Pmanual, tOut('Toplam güç kaybı P [W]'), 0, 1e6]]),
    [st.partitions, tOut('Yatay bölme sayısı'), 0, 100, { tam: true }], [st.Ta, tOut('Ortam sıcaklığı Ta [°C]'), -60, 80], [st.Tlim, tOut('Cihaz çevre sıcaklığı sınırı [°C]'), -60, 200],
    [st.kManual, tOut('k elle'), 0, 100, ELLE], [st.cManual, tOut('c elle'), 0, 100, ELLE], [st.AeManual, tOut('Ae elle [m²]'), 0, 1000, ELLE],
    ...(st.vent ? [[st.inlet, tOut('Giriş açıklığı [cm²]'), 0, 1e6], [st.outlet, tOut('Çıkış açıklığı [cm²]'), 0, 1e6]] : []),
    ...(usePanel ? [[st.rdf, tOut('Devre yükleme katsayısı (RDF)'), 0, 1, { acik: true }], [st.Lw, tOut('Pano içi iletken boyu / devre [m]'), 0, 100],
      [st.LwFeed, tOut('Besleme iletkeni pano içi boyu [m]'), 0, 100], [st.thetaCable, tOut('İletken sıcaklığı θ [°C]'), -60, 250]] : []),
    ...(bus0 ? [[bus0.n, tOut('Faz başına bara sayısı'), 1, 4, { tam: true }], [bus0.L, tOut('Bara boyu [m]'), 0, 100, ELLE], [bus0.kac, tOut('AC direnç katsayısı kac'), 1, 10],
      [bus0.thetaMax, tOut('İzin verilen bara sıcaklığı [°C]'), 0, 250], [bus0.Itab, tOut('Tablo akımı elle [A]'), 0, 1e5, ELLE]] : []),
    ...(usePanel ? panelLosses(pn, res, st, 65, opts).rows : []).filter((x) => st.overrides[x.key] && !x.off).flatMap((x) => [
      [st.overrides[x.key].P, `${x.label}, ${tOut('Elle W')}`, 0, 1e6, { bos: true }],
      ...(x.kind === 'device' ? [[st.overrides[x.key].Ppole, `${x.label}, Ppol W`, 0, 1e6, ELLE]] : [])]),
  ], tOut);
  if (bad.length) return { ok: false, errors: bad, warnings: [], usePanel: !!usePanel, losses: usePanel ? panelLosses(pn, res, st, 65, opts) : null, r: null, bus: null };
  let losses = null, r = null, bus = null, thetaBar = 65;
  const busOn = !!bus0;
  for (let it = 0; it < 30; it++) {
    losses = usePanel ? panelLosses(pn, res, st, thetaBar, opts) : null;
    const P = usePanel ? losses.total : Math.max(0, num(st.Pmanual, 0));
    // akımı hesaplanamayan devrenin kaybı 0 sayılmıştır: toplam yalnız alt sınırdır
    const missing = usePanel ? (res.rows || []).filter((c) => !c.spare && c.I == null && !losses.rows.some((x) => x.key === `c:${c.no}` && (x.off || x.Pman != null))).length : 0;
    const eksik = usePanel ? losses.rows.filter((x) => x.eksik) : [];
    r = iec60890({ ...st, P, missing, missingRows: eksik.length, missingNames: eksik.filter((x) => x.veri).map((x) => x.label), Itot: usePanel ? losses.main || losses.Imax : 0, Pfixed: usePanel ? losses.fixed : 0 });
    if (!r.ok || !busOn) break;
    const airT = busAirT(r, st.bus.pos);
    bus = busbarCheck({ ...st.bus, I: losses.Imax, Ta: airT });
    if (!bus.ok) break;
    const next = Math.min(250, bus.theta);
    if (Math.abs(next - thetaBar) < 0.01) { thetaBar = next; break; }
    thetaBar = next;
  }
  if (busOn && r?.ok) {
    const airT = busAirT(r, st.bus.pos);
    const Ichk = st.bus.check === 'load' ? losses.Imax : (losses.main || losses.Imax);
    bus = busbarCheck({ ...st.bus, I: Ichk, Ta: airT });
    if (bus.ok && bus.pass && missingLoss(r)) bus.pass = null; // kayıp eksik: çevre havası (θa) ve yük akımı yalnız alt sınır — uygun denemez
    if (bus.ok) { bus.Iload = losses.Imax; bus.thetaLoad = thetaBar; bus.checkMode = st.bus.check === 'load' ? 'load' : 'In'; }
  }
  const warnings = r?.ok ? [...r.warnings] : [];
  let scope = null; // yöntemin kapsamı dışında kalan pano: hesap sonucu doğrulama sayılmaz (raporun sonucuna gider)
  if (usePanel) {
    const over = losses.rows.filter((x) => x.kind === 'device' && !x.off && x.In > 0 && x.Ib > 0.8 * x.In + 1e-9);
    if (over.length) warnings.push(tnOut('{n} cihazda Ib > %80 In ({devices}) — {ref} koşulu sağlanmıyor', over.length, { devices: over.slice(0, 4).map((x) => x.label.split(' (')[0]).join(', ') + (over.length > 4 ? '…' : ''), ref: REFS.load80 }));
    if (losses.main > 1600) warnings.push(scope = tOut('Pano anma akımı {main} A > 1600 A: hesapla doğrulama kapsam dışı — {test}', { main: losses.main, test: REFS.test }));
    // kapsam dışı pano "uygun" olamaz (sınır aşımı yine kesindir); %80 koşulu iç hava sıcaklığını değiştirmez, sonucun neyi kapsadığını sınırlar
    if (r?.ok && r.okDev && scope) { r.okDev = null; r.cond.push(scope); }
    if (r?.ok && r.okDev && over.length) r.airOnly = warnings[r.warnings.length];
    if (!scope && losses.main > 630 && r?.ok && r.parts === 0) warnings.push(tOut('Anma akımı > 630 A: doğrulama {ref} kapsamındadır', { ref: REFS.verify.split(' / ')[1] }));
  }
  // d3c/cabcheck: cihaz yükseklikleri verilirse her cihazın çevre havası sıcaklığı (Δt profili)
  let devices = null;
  if (r?.ok && Array.isArray(opts?.devices) && opts.devices.length) {
    devices = deviceAmbient(r, opts.devices, { H: st.H, Tlim: st.Tlim });
    const hot = devices.filter((d) => d.ok === false);
    if (hot.length) warnings.push(tnOut('{n} cihazın bulunduğu yükseklikte iç hava {t} °C > sınır ({devices})', hot.length, { t: fmtN(Math.max(...hot.map((d) => d.T)), 1), devices: hot.slice(0, 4).map((d) => d.tag || d.key).join(', ') + (hot.length > 4 ? '…' : '') }));
  }
  return { ok: !!r?.ok, r, losses, bus, warnings, scope, thetaBar, usePanel: !!usePanel, errors: r?.errors || [], devices };
}

// ---------------- d3c/cabcheck: yüksekliğe göre iç hava sıcaklığı ----------------

/**
 * Göreli yükseklikte (z = h_cihaz / H, 0…1) hava sıcaklık artışı Δt(z) — IEC TR 60890 profili:
 *   Ae > 1,25 m²: 0,5H'de Δt0,5, 1,0H'de Δt1,0, arası doğrusal;
 *   Ae ≤ 1,25 m²: 0,5H'de Δt0,5, 0,75H'de Δt1,0 (üst değere ulaşır), 0,75H üstü sabit.
 *   Alt yarı (z < 0,5) için yöntem ayrı değer vermez — Δt0,5 alınır (güvenli taraf; kabul, doğrulanmalı).
 * @param {object} r iec60890 sonucu (dt05, dt10, large)
 */
export function airRiseAt(r, z) {
  const t = Math.max(0, Math.min(1, num(z, 1)));
  const a = r.dt05, b = r.dt10;
  if (t <= 0.5) return a;
  if (r.large) return a + (b - a) * (t - 0.5) / 0.5;
  return t >= 0.75 ? b : a + (b - a) * (t - 0.5) / 0.25;
}

/**
 * Cihaz çevre sıcaklıkları: T = Ta + Δt(z_üst / H). z_üst: cihaz üst kenarının muhafaza tabanından yüksekliği [mm].
 * Cihazın kendi sınırı (Tlim) verilmezse pano sınırı alınır.
 * @param {object} r iec60890 sonucu · @param {[{key, tag?, zTop, Tlim?}]} devices · @param {{H (mm), Tlim}} o
 * @returns {[{key, tag, zTop, z, dt, T, Tlim, ok}]}
 */
export function deviceAmbient(r, devices, { H, Tlim } = {}) {
  const Hm = pos(H);
  return (devices || []).map((d) => {
    const z = Hm ? Math.max(0, Math.min(1, num(d.zTop, Hm) / Hm)) : 1;
    const dt = airRiseAt(r, z);
    const T = r.Ta + dt;
    const lim = num(d.Tlim, num(Tlim, r.Tlim));
    return { key: d.key, tag: d.tag || '', label: d.label || '', zTop: num(d.zTop, null), z: Math.round(z * 1000) / 1000, dt, T, Tlim: lim, ok: !isFinite(lim) ? null : T > lim + 1e-9 ? false : r.P === 0 || r.missing > 0 || r.missingRows > 0 || r.cond?.length ? null : true };
  });
}

/** Görüntüleme/rapor için adım adım bağıntılar */
export function calcSteps(r) {
  if (!r?.ok) return [];
  const S = [];
  const G = (t) => S.push({ group: t });
  const R = (sym, formula, v, unit = '', dg = 3) => S.push({ sym, formula, v, unit, dg });
  G(tOut('Etkin soğutma yüzeyi'));
  for (const f of r.surf.faces) R(`A0·b (${lowerFirst(f.label, getOutLang())})`, `${fmtN(f.A0, 3)} m² · ${fmtN(f.b, 1)}${f.covered ? tOut(' (kapalı)') : ''}`, f.Ae, 'm²', 3);
  R('Ae', r.Ae === r.AeCalc ? tOut('Σ A0·b (taban yüzeyi sayılmaz)') : tOut('elle girildi'), r.Ae, 'm²', 3);
  R('Ab', tOut('G·D (taban alanı)'), r.surf.Ab, 'm²', 3);
  G(tOut('Katsayılar ({size}, {vent})', { size: r.large ? 'Ae > 1,25 m²' : 'Ae ≤ 1,25 m²', vent: r.vent ? tOut('havalandırmalı, giriş {inlet} cm²', { inlet: fmtN(r.inlet, 0) }) : tOut('havalandırmasız') }));
  R('k', tOut('pano sabiti — {src}', { src: r.kSrc }), r.k, '', 4);
  R('d', r.large ? tOut('yatay bölme sayısı {n}', { n: r.parts }) : 'Ae ≤ 1,25 m²: 1', r.d, '', 2);
  R('x', r.vent ? tOut('havalandırmalı') : tOut('havalandırmasız'), r.x, '', 3);
  if (r.large) R('f', 'h^1,35 / Ab', r.f, '', 3); else R('g', 'h / w', r.g, '', 3);
  R('c', tOut('sıcaklık dağılım katsayısı — {src}', { src: r.cSrc }), r.c, '', 3);
  G(tOut('Sıcaklık artışları ve iç hava sıcaklıkları'));
  R('P', tOut('toplam etkin güç kaybı'), r.P, 'W', 1);
  R('Δt0,5', tOut('d·k·P^x (yarı yükseklik)'), r.dt05, 'K', 1);
  R('Δt0,75', r.large ? '(Δt0,5 + Δt1,0)/2' : 'Δt1,0 (Ae ≤ 1,25 m²)', r.dt075, 'K', 1);
  R('Δt1,0', tOut('c·Δt0,5 (üst seviye)'), r.dt10, 'K', 1);
  R('T0,5', 'Ta + Δt0,5', r.T05, '°C', 1);
  R('T0,75', 'Ta + Δt0,75', r.T075, '°C', 1);
  R('T1,0', 'Ta + Δt1,0', r.T10, '°C', 1);
  return S;
}

/** Kayıp toplamı eksik ya da yöntem koşulu sağlanmıyorsa nedeni (belge dili), değilse '' */
export const missingLoss = (r) => {
  const ad = r.missingNames || [], ek = (r.missingRows || 0) - ad.length;
  return [ek > 0 ? tnOut('{n} ek kayıp satırında güç ya da adet girilmedi: kayıp yalnız alt sınır', ek) : '', r.missing ? tnOut('{n} devrenin akımı bilinmiyor: kayıp yalnız alt sınır', r.missing) : '',
    ad.length ? tOut('kesit, anma akımı ya da akım bilinmiyor ({list}): kayıp yalnız alt sınır', { list: ad.slice(0, 4).join(', ') + (ad.length > 4 ? '…' : '') }) : '', ...(r.cond || [])].filter(Boolean).join('; ');
};
/** Bara denetimi yapılamadıysa nedeni (belge dili) */
export const busReason = (b, r) => [b.why, missingLoss(r)].filter(Boolean).join('; ');
/** Bara uygunsuz ya da denetlenemediyse bulgu metni (belge dili); uygunsa null — pencere dışındaki yerler (rapor sonucu, pano denetimi) aynı yargıyı buradan alır */
export function busFinding(b, r, name = '') {
  if (!b?.ok || b.pass === true) return null;
  if (b.pass == null) return tOut('Ana bara ({name}): I = {I} A — KONTROL EDİLEMEDİ: {why}', { name, I: fmtN(b.I, 1), why: busReason(b, r) });
  return tOut('Ana bara ({v}): I = {I} A > Iizin = {Iallow} A{v1}', { v: name, I: fmtN(b.I, 1), Iallow: fmtN(b.Imax ?? b.Iallow, 0), v1: b.Iallow > 0 ? '' : ' (θa ≥ θmax)' });
}
/** Sonuç yalnız iç hava sıcaklığını kapsıyorsa (cihaz akımı > %80 In) cümlenin eki, değilse '' (belge dili) */
export const airOnlyText = (r) => (r?.okDev && r.airOnly ? ` (${tOut('yalnız iç hava sıcaklığı; standarda göre hesapla doğrulama sayılmaz: {v}', { v: r.airOnly })})` : '');
/** Sonuç özeti ve öneriler (metin) */
export function advice(r) {
  if (!r?.ok) return [];
  const out = [];
  const lv = { '0.5': '0,5h', '0.75': '0,75h', '1.0': tOut('1,0h (üst)') }[r.level];
  if (r.okDev) {
    out.push(tOut('Cihaz seviyesinde ({level}) iç hava {t} °C ≤ {lim} °C — UYGUN', { level: lv, t: fmtN(r.Tdev, 1), lim: fmtN(r.Tlim, 1) }) + airOnlyText(r));
    if (r.Pallow != null) out.push(tOut('Pasif soğutmayla bu seviyede izin verilen en büyük kayıp ≈ {p} W (yedek: {spare} W)', { p: fmtN(r.Pallow, 0), spare: fmtN(r.Pallow - r.P, 0) }));
    return out;
  }
  if (r.okDev == null) {
    out.push(`${tOut('KONTROL EDİLEMEDİ')} — ${[r.P > 0 || r.missingRows > 0 || r.missing > 0 ? '' : tOut('güç kaybı 0 W (pano boş ya da kayıp verisi yok)'), missingLoss(r)].filter(Boolean).join('; ') || tOut('cihaz sıcaklık sınırı girilmedi')}`);
    return out;
  }
  out.push(tOut('Cihaz seviyesinde ({level}) iç hava {t} °C > {lim} °C — UYGUN DEĞİL', { level: lv, t: fmtN(r.Tdev, 1), lim: fmtN(r.Tlim, 1) }));
  if (r.Pallow == null) { out.push(tOut('Ortam sıcaklığı cihaz sınırına ulaşmış: iklimlendirme (soğutma cihazı) gerekir')); return out; }
  out.push(tOut('İzin verilen en büyük kayıp ≈ {p} W; fazla ≈ {excess} W', { p: fmtN(r.Pallow, 0), excess: fmtN(r.P - r.Pallow, 0) }));
  if (r.lambda != null) out.push(r.lambda > 0
    ? tOut('Yük azaltma: akımlar ≈ %{pct} düzeyine düşürülürse (kayıplar ∝ I²) sınır sağlanır', { pct: fmtN(r.lambda * 100, 0) })
    : tOut('Sabit (akımdan bağımsız) kayıplar tek başına sınırı aşıyor — yük azaltma yeterli değil'));
  if (r.AeReq != null) out.push(isFinite(r.AeReq) ? tOut('Daha büyük pano: etkin soğutma yüzeyi Ae ≈ {req} m² (şimdi {now} m²; c, d sabit kabulüyle)', { req: fmtN(r.AeReq, 2), now: fmtN(r.Ae, 2) }) : tOut('Pano büyütmek tek başına yeterli değil (eğri aralığı dışında)'));
  if (!r.vent && r.large) out.push(tOut('Havalandırma açıklıkları (alt giriş, üst çıkış ≥ 1,1×giriş) eklenerek yeniden hesaplayın'));
  if (r.fanM3h != null) out.push(tOut('Cebri havalandırma: V̇ ≈ (P − Pizin)·3600/(ρ·cp·ΔT) = {flow} m³/h (filtre kayıpları için üretici payı ekleyin) ya da ≥ {p} W soğutma cihazı', { flow: fmtN(r.fanM3h, 0), p: fmtN(r.P - r.Pallow, 0) }));
  out.push(tOut('Alternatif: cihazları sıcaklığa göre azaltılmış (derating) anma akımıyla seçin — üretici sıcaklık azaltma tablolarına bakın'));
  return out;
}

// ---- d3b/busbar: bara verisi paylaşımı (src/busbar-calc.js IEC 60865-1 kuvvet hesabı aynı bara kaydını okur) ----
/**
 * Isıl durumdaki bara kaydından (st.bus: {size:'60x10', n, painted, flat, L, kac}) geometri. Salt okunur; kayıt değişmez.
 * w = genişlik, t = kalınlık [mm] (size "genişlik x kalınlık"; ters yazılmışsa büyük olan genişlik), n = faz başına paralel bara,
 * L = bara boyu [m] (boşsa null). Geçersiz boyutta null.
 */
export function barGeometry(bus) {
  if (!bus || typeof bus !== 'object') return null;
  const [a, b] = String(bus.size || '').toLowerCase().replace(',', '.').split(/\s*[x×*]\s*/).map(Number);
  if (!(a > 0) || !(b > 0)) return null;
  const w = Math.max(a, b), t = Math.min(a, b);
  const n = Math.max(1, Math.min(4, Math.round(num(bus.n, 1))));
  return { size: `${w}x${t}`, w, t, n, S: w * t * n, painted: !!bus.painted, flat: !!bus.flat, L: pos(bus.L), mat: 'Cu', on: !!bus.on };
}
