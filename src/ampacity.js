// Kablo akım taşıma kapasitesi (Iz) — IEC 60364-5-52, bakır iletken
//   A1, B1, B2, C, D1, D2: Tablo B.52.2 (PVC, 2 yüklü) / B.52.3 (XLPE, 2 yüklü) / B.52.4 (PVC, 3 yüklü) / B.52.5 (XLPE, 3 yüklü)
//   E, F: Tablo B.52.10 (PVC) / B.52.12 (XLPE) — E: çok damarlı kablo havada (delikli tava, merdiven tava, konsol);
//         F: tek damarlı kablolar bitişik (2 yüklü: yan yana, 3 yüklü: üçgen/trefoil); F değerleri 25 mm²'den başlar
//   Referans: hava 30 °C (A–F), toprak 20 °C ve toprak ısıl direnci 2,5 K·m/W (D1, D2)
//   Sıcaklık düzeltmesi: hava B.52.14, toprak B.52.15   Gruplama: B.52.17 (hava); gömülü gruplama (B.52.18/B.52.19) elle kg
//   Toprak ısıl direnci düzeltmesi (B.52.16) elle kρ
// Yüklü iletken sayısı: 1F → 2, 3F → 3.
// Alüminyum iletken ve 60 °C kauçuk yalıtımlı (H05RN-F / H07RN-F) kablolarda IEC tablosu kullanılmaz: Iz elle girilmelidir.
// Not: D1/D2 ve F değerleri kullanıma almadan önce standardın geçerli baskısıyla bir kez karşılaştırılmalıdır.
import P from '../data/tcc/tolerance-presets.json' with { type: 'json' };
import { t, tOut, N_ } from './i18n.js';
import { given } from './verdict.js';
import { codeWords } from './cabletext.js';

export const IZ_SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];

/** Döşeme yöntemleri; t parametresi çeviricidir (t: arayüz, tOut: rapor/çıktı — methodsOut) */
const methodsIn = (t) => ({
  A1: t('A1 — ısı yalıtımlı duvarda boru içinde'),
  B1: t('B1 — duvar üstünde boru içinde (tek damarlı)'),
  B2: t('B2 — duvar üstünde boru içinde (çok damarlı)'),
  C: t('C — duvara / deliksiz (dolu) tavaya doğrudan'),
  E: t('E — çok damarlı kablo havada: delikli tava, merdiven tava, konsol'),
  F: t('F — tek damarlı kablolar havada bitişik (delikli / merdiven tava), 25 mm² ve üstü'),
  D1: t('D1 — toprakta boru / kanal içinde (toprak 20 °C, 2,5 K·m/W)'),
  D2: t('D2 — doğrudan toprağa gömülü (toprak 20 °C, 2,5 K·m/W)'),
});
export const METHODS = methodsIn(t);
/** Rapora / çizime yazılan döşeme yöntemi adları (belgenin çıktı dili) */
export const methodsOut = () => methodsIn(tOut);
export const isBuried = (m) => m === 'D1' || m === 'D2';

const n = null;
// [yüklü iletken 2, yüklü iletken 3] — kesit sırası IZ_SECTIONS
const T = {
  PVC: {
    A1: [[14.5, 19.5, 26, 34, 46, 61, 80, 99, 119, 151, 182, 210, 240, 273, 321, 367], [13.5, 18, 24, 31, 42, 56, 73, 89, 108, 136, 164, 188, 216, 245, 286, 328]],
    B1: [[17.5, 24, 32, 41, 57, 76, 101, 125, 151, 192, 232, 269, 300, 341, 400, 458], [15.5, 21, 28, 36, 50, 68, 89, 110, 134, 171, 207, 239, 262, 296, 346, 394]],
    B2: [[16.5, 23, 30, 38, 52, 69, 90, 111, 133, 168, 201, 232, 258, 294, 344, 394], [15, 20, 27, 34, 46, 62, 80, 99, 118, 149, 179, 206, 225, 255, 297, 339]],
    C: [[19.5, 27, 36, 46, 63, 85, 112, 138, 168, 213, 258, 299, 344, 392, 461, 530], [17.5, 24, 32, 41, 57, 76, 96, 119, 144, 184, 223, 259, 299, 341, 403, 464]],
    E: [[22, 30, 40, 51, 70, 94, 119, 148, 180, 232, 282, 328, 379, 434, 514, 593], [18.5, 25, 34, 43, 60, 80, 101, 126, 153, 196, 238, 276, 319, 364, 430, 497]],
    F: [[n, n, n, n, n, n, 131, 162, 196, 251, 304, 352, 406, 463, 546, 629], [n, n, n, n, n, n, 110, 137, 167, 216, 264, 308, 356, 409, 485, 561]],
    D1: [[22, 29, 37, 46, 60, 78, 99, 119, 140, 173, 204, 231, 261, 292, 336, 379], [18, 24, 30, 38, 50, 64, 82, 98, 116, 143, 169, 192, 217, 243, 280, 316]],
    D2: [[22, 28, 38, 48, 64, 83, 110, 132, 156, 192, 230, 261, 293, 331, 382, 427], [19, 24, 33, 41, 54, 70, 92, 110, 130, 162, 193, 220, 246, 278, 320, 359]],
  },
  XLPE: {
    A1: [[19, 26, 35, 45, 61, 81, 106, 131, 158, 200, 241, 278, 318, 362, 424, 486], [17, 23, 31, 40, 54, 73, 95, 117, 141, 179, 216, 249, 285, 324, 380, 435]],
    B1: [[23, 31, 42, 54, 75, 100, 133, 164, 198, 253, 306, 354, 393, 449, 528, 603], [20, 28, 37, 48, 66, 88, 117, 144, 175, 222, 269, 312, 342, 384, 450, 514]],
    B2: [[22, 30, 40, 51, 69, 91, 119, 146, 175, 221, 265, 305, 334, 384, 459, 532], [19.5, 26, 35, 44, 60, 80, 105, 128, 154, 194, 233, 268, 300, 340, 398, 455]],
    C: [[24, 33, 45, 58, 80, 107, 138, 171, 209, 269, 328, 382, 441, 506, 599, 693], [22, 30, 40, 52, 71, 96, 119, 147, 179, 229, 278, 322, 371, 424, 500, 576]],
    E: [[26, 36, 49, 63, 86, 115, 149, 185, 225, 289, 352, 410, 473, 542, 641, 741], [23, 32, 42, 54, 75, 100, 127, 158, 192, 246, 298, 346, 399, 456, 538, 621]],
    F: [[n, n, n, n, n, n, 161, 200, 242, 310, 377, 437, 504, 575, 679, 783], [n, n, n, n, n, n, 135, 169, 207, 268, 328, 383, 444, 510, 607, 703]],
    D1: [[25, 33, 43, 53, 71, 91, 116, 139, 164, 203, 239, 271, 306, 343, 395, 446], [21, 28, 36, 44, 58, 75, 96, 115, 135, 167, 197, 223, 251, 281, 324, 365]],
    D2: [[27, 35, 46, 58, 77, 100, 129, 155, 183, 225, 270, 306, 343, 387, 448, 502], [23, 30, 39, 49, 65, 84, 107, 129, 153, 188, 226, 257, 287, 324, 375, 419]],
  },
};

// B.52.14 — hava, referans 30 °C
const KT = {
  PVC: { 10: 1.22, 15: 1.17, 20: 1.12, 25: 1.06, 30: 1, 35: 0.94, 40: 0.87, 45: 0.79, 50: 0.71, 55: 0.61, 60: 0.5 },
  XLPE: { 10: 1.15, 15: 1.12, 20: 1.08, 25: 1.04, 30: 1, 35: 0.96, 40: 0.91, 45: 0.87, 50: 0.82, 55: 0.76, 60: 0.71, 65: 0.65, 70: 0.58, 75: 0.5, 80: 0.41 },
};
// B.52.15 — toprak, referans 20 °C
const KT_GROUND = {
  PVC: { 10: 1.1, 15: 1.05, 20: 1, 25: 0.95, 30: 0.89, 35: 0.84, 40: 0.77, 45: 0.71, 50: 0.63, 55: 0.55, 60: 0.45 },
  XLPE: { 10: 1.07, 15: 1.04, 20: 1, 25: 0.96, 30: 0.93, 35: 0.89, 40: 0.85, 45: 0.8, 50: 0.76, 55: 0.71, 60: 0.65, 65: 0.6, 70: 0.53, 75: 0.46, 80: 0.38 },
};
// B.52.17 — satır 1: demet (havada, yüzeyde, gömülü/kapalı); satır 2: duvarda/zeminde tek sıra;
// satır 4: delikli tavada tek sıra; satır 5: merdiven tava / konsolda tek sıra
const KG = {
  bunch: { 1: 1, 2: 0.8, 3: 0.7, 4: 0.65, 5: 0.6, 6: 0.57, 7: 0.54, 8: 0.52, 9: 0.5, 12: 0.45, 16: 0.41, 20: 0.38 },
  layer: { 1: 1, 2: 0.85, 3: 0.79, 4: 0.75, 5: 0.73, 6: 0.72, 7: 0.72, 8: 0.71, 9: 0.7 },
  tray: { 1: 1, 2: 0.88, 3: 0.82, 4: 0.77, 5: 0.75, 6: 0.73, 7: 0.73, 8: 0.72, 9: 0.72 },
  ladder: { 1: 1, 2: 0.87, 3: 0.82, 4: 0.8, 5: 0.8, 6: 0.79, 7: 0.79, 8: 0.78, 9: 0.78 },
};
const groupModesIn = (t) => ({
  bunch: t('Demet / boru / kapalı kanal'),
  layer: t('Duvarda / zeminde tek sıra'),
  tray: t('Delikli tavada tek sıra'),
  ladder: t('Merdiven tava / konsolda tek sıra'),
});
export const GROUP_MODES = groupModesIn(t);
/** Rapora yazılan gruplama düzeni adları (belgenin çıktı dili) */
export const groupModesOut = () => groupModesIn(tOut);

/**
 * Kablo adından yalıtım sınıfı:
 *   N2X…, NA2X…, …XLPE, …EPR, YXV, XV → 'XLPE' (90 °C)
 *   H05RN / H07RN / H05RR / H07RR (kauçuk, iletken 60 °C) → 'R60' (IEC 60364-5-52'de tablo yok: Iz elle)
 *   diğerleri (NYM, NYY, NHXMH, H05VV, H07V…) → 'PVC' (70 °C)
 */
export function insulationOf(cable) {
  const s = String(cable || ''), any = (re) => codeWords(s).some((w) => re.test(w)); // tip kodu başta olmayabilir: "2x(N2XH 4x95)"
  if (any(/^H0[57]R[NR]/i)) return 'R60';
  return /XLPE|EPR/i.test(s) || any(/^(NA?2X|Y?XV)/i) ? 'XLPE' : 'PVC';
}
/** Bu yalıtım için IEC 60364-5-52 tablosu var mı */
export const hasTable = (ins) => ins === 'PVC' || ins === 'XLPE';

/** Sıcaklık katsayısı (aradaki değerlerde bir üst sıcaklığın — güvenli tarafta — katsayısı); ground: toprak tablosu B.52.15 */
export function tempFactor(ins, t, ground = false) {
  const set = ground ? KT_GROUND : KT;
  const tab = set[ins] || set.PVC;
  const keys = Object.keys(tab).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= t - 1e-9);
  return k == null ? 0 : tab[k];
}
/** Toprak katsayısı için olabilirlik sınırı (standart değeri değildir): üstü, katsayı yerine K·m/W yazılmış sayılır */
const KSOIL_MAX = 2;
/** Olanaklı en düşük ortam / toprak sıcaklığı (olabilirlik sınırı, standart değeri değildir); üst uç tabloda zaten 0 katsayı verir */
const tempOk = (v) => v >= -60;
/** Boru / kapalı kanal (A1, A2, B1, B2): B.52.17'nin yalnız 1. satırı (demet) geçerlidir; tek sıra düzenleri (2, 4, 5) C, E ve F içindir */
export const groupModeOf = (method, mode) => (/^[AB]/.test(method || '') ? 'bunch' : mode);
/** Güzergâhtaki devre sayısına n paralel kablonun eklenmesi; geçersiz sayı (0, −2) olduğu gibi kalır (izMiss), paralel kabloyla geçerli sayıya dönmez */
export const groupWith = (g, n) => (g == null ? n : given(g) && Number.isInteger(+g) && +g >= 1 ? +g + n - 1 : g);
/** Elle girilen kg, girildiği andaki paralel kablo sayısı içindir. kgFor {n, kg: [değerler]}: sayı sonradan arttı (BOYUTLANDIR, pano penceresi yazar); kg yeniden girilene dek bilinmiyor */
export const kgStale = (c, kg, n) => !!c?.kgFor && n > +c.kgFor.n && (c.kgFor.kg || []).includes(+kg);
/** Paralel kablo sayısı n0'dan büyüdü: elle girilen kg'nin hangi sayı için olduğunu yazar (döşeme sonradan gömülü seçilebilir: yönteme bakılmaz). ends: kablonun denetlendiği pano(lar) */
export function markKg(c, ends, n0) {
  const kg = ends.filter(Boolean).map((p) => +(c.kgBuried || p.kgBuried)).filter((v) => v > 0);
  if (kg.length) c.kgFor = { n: kg.some((v) => c.kgFor?.kg?.includes(v)) ? Math.min(+c.kgFor.n, n0) : n0, kg };
}
/** kg alanına değer (aynısı da) yeniden yazıldı: bugünkü paralel sayısı için onaylanmıştır */
export function unmarkKg(c, kg) {
  if (c?.kgFor && !(c.kgFor.kg = c.kgFor.kg.filter((v) => v !== +kg)).length) delete c.kgFor;
}
/** Demet düzeninde devre sayısı B.52.17'nin son sütununu (20) aşıyor mu: gerçek katsayı tablodaki son değerden küçüktür */
export const groupBeyondTable = (n, mode = 'bunch') => (!KG[mode] || mode === 'bunch') && (+n || 1) > 20;
/** Gruplama katsayısı (aradaki sayılarda bir üst devre sayısının katsayısı; tek sıra düzenlerinde 9'dan sonra azalma yok) */
export function groupFactor(n, mode = 'bunch') {
  n = Math.max(1, +n || 1); // kesirli sayıda üst devre sayısı (1,4 → 2)
  const tab = KG[mode] || KG.bunch;
  const keys = Object.keys(tab).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= n) ?? keys[keys.length - 1];
  return tab[k];
}

/** Tablo Iz (A) — bulunamazsa (tablo yok, kesit yok veya F'de 25 mm² altı) null */
export function izTable(S, { ins = 'PVC', method = 'C', loaded = 3 } = {}) {
  const i = IZ_SECTIONS.indexOf(+S);
  const col = T[ins]?.[method]?.[loaded === 2 ? 0 : 1];
  return i < 0 || !col ? null : col[i] ?? null;
}

/**
 * Düzeltilmiş Iz' = Iz · kθ · kg (· kρ gömülüde)
 * o: {ins, method, loaded, ambient (hava °C), ground (toprak °C), group, groupMode, kgBuried, ksoil}
 * Gömülü (D1/D2): kθ toprak tablosundan, kg = kgBuried (B.52.18/19 elle; boşsa 1 — birden fazla devrede kgMissing),
 * kρ = ksoil (B.52.16 elle; boşsa 1 = 2,5 K·m/W).
 * kgMissing / kgOut (demette 20'den çok devre): gerçek kg bilinmiyor, IzC yalnız üst sınırdır → In ≤ Iz′ "uygun" denemez.
 * kgOld: girilen kg eski paralel kablo sayısınındır (kgStale) → izMiss 'kgN'.
 * izMiss: silinmiş ya da geçersiz düzeltme girdileri ('ambient' | 'ground' | 'group' | 'kg' | 'ksoil'); izUnk: üçünden biri var.
 */
export function izCorrected(S, o = {}) {
  const iz = izTable(S, o);
  if (iz == null) return null;
  const buried = isBuried(o.method);
  // alanı hiç olmayan eski kayıt: tablo referansı (30 / 20 °C, 1 devre; çıktıda yazılır). Silinmiş ya da geçersiz değer: izMiss
  const izMiss = [], adet = (n) => Number.isInteger(n) && n >= 1; // 1,4 devre yuvarlanıp onaylanmaz
  const val = (v, d, key, ok) => (v == null ? d : given(v) && ok(+v) ? +v : (izMiss.push(key), d));
  const kt = buried ? tempFactor(o.ins || 'PVC', val(o.ground, 20, 'ground', tempOk), true) : tempFactor(o.ins || 'PVC', val(o.ambient, 30, 'ambient', tempOk));
  let kg, kgMissing = false, kgOut = false;
  if (buried) {
    if (o.kgBuried != null && o.kgBuried !== '') { if (!(+o.kgBuried > 0 && +o.kgBuried <= 1)) izMiss.push('kg'); else if (o.kgOld) izMiss.push('kgN'); } // 1'den büyük gruplama katsayısı olamaz (0,65 yerine 65)
    kg = +o.kgBuried > 0 && +o.kgBuried <= 1 ? +o.kgBuried : 1;
    if (o.kgBuried == null || o.kgBuried === '') kgMissing = val(o.group, 1, 'group', adet) > 1;
  } else { const g = val(o.group, 1, 'group', adet); const m = groupModeOf(o.method, o.groupMode); kg = groupFactor(g, m); kgOut = groupBeyondTable(g, m); }
  if (buried && o.ksoil != null && o.ksoil !== '' && !(+o.ksoil > 0 && +o.ksoil <= KSOIL_MAX)) izMiss.push('ksoil');
  const ksoil = buried && +o.ksoil > 0 && +o.ksoil <= KSOIL_MAX ? +o.ksoil : 1;
  return { Iz: iz, kt, kg, ksoil, kgMissing, kgOut, izMiss, izUnk: kgMissing || kgOut || izMiss.length > 0, IzC: iz * kt * kg * ksoil };
}

/** izMiss kodlarının adı. T: çevirmen (arayüz: t, çıktı: tOut) */
export const izMissText = (list, T = t) => (list || []).map((k) => ({ ambient: () => T('Hava sıcaklığı'), ground: () => T('Toprak sıcaklığı'), group: () => T('Gruplanan devre'), n: () => T('Paralel kablo'), kg: () => T('kg (B.52.18/19)'), kgN: () => T(N_('kg (B.52.18/19; paralel kablo sayısı arttı: PANO penceresinde "kg göm." alanına yeni sayının katsayısını yazın, değer aynıysa onu yeniden yazın)')), ksoil: () => 'kρ (B.52.16)', Ta: () => T('Hava sıcaklığı'), bwR: () => T('bara kanalı In, R′20') }[k]?.() ?? k)).join(', ');

/** In ≤ Iz' sağlayan en küçük kesit */
export function minSectionForIn(In, o = {}) {
  for (const S of IZ_SECTIONS) { const r = izCorrected(S, o); if (r && r.IzC >= In - 1e-9) return S; }
  return null;
}

// ---- TN sisteminde otomatik kesme (IEC 60364-4-41, 411.4.4): Zs · Ia ≤ U0 ----
// MCB ani açma eşiği (IEC 60898-1 üst sınır): B 5·In, C 10·In, D 20·In; K 14,4 ve Z 3,6·In, üretici belgelerindeki en yüksek üst sınır (tek kaynak: data/tcc/tolerance-presets.json)
export const MAGNETIC = Object.fromEntries(Object.entries(P.mcb.mag).map(([k, m]) => [k, m[1]]));
/** IEC 60898-1'de tanımlı olmayan eğriler: ani açma aralığı yalnız tipik üretici değeridir */
export const typicalCurve = (c) => c === 'K' || c === 'Z';
/**
 * Sıcak iletken payı c (IEC 60909-0: 1 + 0,004·(θ − 20)): PVC ve 60 °C kauçukta ~70 °C → 1,2; XLPE/EPR'de 90 °C → 1,28.
 * ins: insulationOf sonucu. Bütün döngü empedansı hesapları (pano satırı, besleme, BOYUTLANDIR) bunu kullanır.
 */
export const hotFactor = (ins) => (ins === 'XLPE' ? 1.28 : 1.2);
export const CMIN = 0.9; // IEC 60909-0:2016 Tablo 1, AG +%10 toleranslı sistem (2001 baskısında ve +%6 toleransta 0,95)
/**
 * Arıza döngü empedansı: Zs = Ze + √((Rf + Rpe)² + (2·x·L/n)²), R = c·L/(k·S); c: iletkenin işletme sıcaklığına çıkışı (hotFactor: PVC ~70 °C 1,2; XLPE 90 °C 1,28)
 * PE kesiti verilmezse faz kesitine eşit kabul edilir (çok damarlı kablo). x: Ω/km (iletken başına), n: paralel
 * kablo sayısı (S ve Spe toplam kesit verilir); büyüklükler aritmetik toplanır (güvenli taraf; src/net/dimension.js ile aynı).
 * Ia: verilirse eğriden hesaplanmaz (kompakt şalter: 1,2·Ii)
 * rcd: {IdN [mA]} verilirse KAK ile otomatik kesme de değerlendirilir (TN-S, IEC 60364-4-41 411.4.5): Zs · IΔn ≤ U0
 * Ikmin ≈ cmin·U0/Zs (en küçük faz-PE arıza akımı)
 * Ulim: Zs·Ia'nın sınırı (boşsa U0); IT'de ikinci arıza koşulu 2·Ia·Zs ≤ U için U/2 (411.6.4)
 */
export function loopCheck({ Ze, L, S, Spe, k = 56, curve = 'B', In, Ia: IaIn = null, U0 = 230, c = 1.2, rcd = null, x = 0, n = 1, Ulim = U0 }) {
  const z1 = Math.hypot(c / (k * S) + c / (k * (Spe || S)), (2 * (x > 0 ? x : 0)) / 1000 / n); // Ω/m
  const Zs = (+Ze || 0) + z1 * L;
  const Ia = IaIn > 0 ? +IaIn : (MAGNETIC[curve] || 5) * In;
  const Ik = U0 / Zs;
  const Lmax = Ia > 0 ? Math.max(0, (Ulim / Ia - (+Ze || 0)) / z1) : null;
  const ok = Zs * Ia <= Ulim + 1e-9;
  const IdN = rcd && +rcd.IdN > 0 ? +rcd.IdN / 1000 : null;
  const okRcd = IdN != null ? Zs * IdN <= U0 + 1e-9 : null;
  return { Zs, Ia, c, Ik, Ikmin: CMIN * Ik, Ulim, ok, okRcd, viaRcd: !ok && !!okRcd, okAny: ok || !!okRcd, Lmax };
}
