// Kablo akım taşıma kapasitesi (Iz) — IEC 60364-5-52, bakır iletken
//   PVC (70 °C): Tablo B.52.4   XLPE/EPR (90 °C): Tablo B.52.5   (ortam havası 30 °C)
//   Sıcaklık düzeltmesi: Tablo B.52.14 (hava)   Gruplama: Tablo B.52.17
// Yüklü iletken sayısı: 1F → 2, 3F → 3. Alüminyum ve toprak altı (D) döşemede Iz elle girilmelidir.

export const IZ_SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];

export const METHODS = {
  A1: 'A1 — ısı yalıtımlı duvarda boru içinde',
  B1: 'B1 — duvar üstünde boru içinde (tek damarlı)',
  B2: 'B2 — duvar üstünde boru içinde (çok damarlı)',
  C: 'C — duvara / tavaya doğrudan (kroşeli)',
};

// [yüklü iletken 2, yüklü iletken 3] — kesit sırası IZ_SECTIONS
const T = {
  PVC: {
    A1: [[14.5, 19.5, 26, 34, 46, 61, 80, 99, 119, 151, 182, 210, 240, 273, 321, 367], [13.5, 18, 24, 31, 42, 56, 73, 89, 108, 136, 164, 188, 216, 245, 286, 328]],
    B1: [[17.5, 24, 32, 41, 57, 76, 101, 125, 151, 192, 232, 269, 300, 341, 400, 458], [15.5, 21, 28, 36, 50, 68, 89, 110, 134, 171, 207, 239, 262, 296, 346, 394]],
    B2: [[16.5, 23, 30, 38, 52, 69, 90, 111, 133, 168, 201, 232, 258, 294, 344, 394], [15, 20, 27, 34, 46, 62, 80, 99, 118, 149, 179, 206, 225, 255, 297, 339]],
    C: [[19.5, 27, 36, 46, 63, 85, 112, 138, 168, 213, 258, 299, 344, 392, 461, 530], [17.5, 24, 32, 41, 57, 76, 96, 119, 144, 184, 223, 259, 299, 341, 403, 464]],
  },
  XLPE: {
    A1: [[19, 26, 35, 45, 61, 81, 106, 131, 158, 200, 241, 278, 318, 362, 424, 486], [17, 23, 31, 40, 54, 73, 95, 117, 141, 179, 216, 249, 285, 324, 380, 435]],
    B1: [[23, 31, 42, 54, 75, 100, 133, 164, 198, 253, 306, 354, 393, 449, 528, 603], [20, 28, 37, 48, 66, 88, 117, 144, 175, 222, 269, 312, 342, 384, 450, 514]],
    B2: [[22, 30, 40, 51, 69, 91, 119, 146, 175, 221, 265, 305, 334, 384, 459, 532], [19.5, 26, 35, 44, 60, 80, 105, 128, 154, 194, 233, 268, 300, 340, 398, 455]],
    C: [[24, 33, 45, 58, 80, 107, 138, 171, 209, 269, 328, 382, 441, 506, 599, 693], [22, 30, 40, 52, 71, 96, 119, 147, 179, 229, 278, 322, 371, 424, 500, 576]],
  },
};

// B.52.14 — hava, referans 30 °C
const KT = {
  PVC: { 10: 1.22, 15: 1.17, 20: 1.12, 25: 1.06, 30: 1, 35: 0.94, 40: 0.87, 45: 0.79, 50: 0.71, 55: 0.61, 60: 0.5 },
  XLPE: { 10: 1.15, 15: 1.12, 20: 1.08, 25: 1.04, 30: 1, 35: 0.96, 40: 0.91, 45: 0.87, 50: 0.82, 55: 0.76, 60: 0.71, 65: 0.65, 70: 0.58, 75: 0.5, 80: 0.41 },
};
// B.52.17 — satır 1: demet halinde (havada, yüzeyde, gömülü/kapalı); satır 2: duvarda tek sıra
const KG = {
  bunch: { 1: 1, 2: 0.8, 3: 0.7, 4: 0.65, 5: 0.6, 6: 0.57, 7: 0.54, 8: 0.52, 9: 0.5, 12: 0.45, 16: 0.41, 20: 0.38 },
  layer: { 1: 1, 2: 0.85, 3: 0.79, 4: 0.75, 5: 0.73, 6: 0.72, 7: 0.72, 8: 0.71, 9: 0.7 },
};

/** Kablo adından yalıtım: N2X…, …XLPE, …EPR → XLPE; diğerleri (NYM, NYY, H05VV, H07V…) → PVC */
export function insulationOf(cable) {
  return /^N2X|^NA2X|XLPE|EPR|^H07RN|^YXV|^XV/i.test(String(cable || '').trim()) ? 'XLPE' : 'PVC';
}

/** Tablodaki ortam sıcaklığı katsayısı (aradaki değerlerde bir üst sıcaklığın — güvenli tarafta — katsayısı) */
export function tempFactor(ins, t) {
  const tab = KT[ins] || KT.PVC;
  const keys = Object.keys(tab).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= t - 1e-9);
  return k == null ? 0 : tab[k];
}
/** Gruplama katsayısı (aradaki sayılarda bir üst devre sayısının katsayısı; tek sıra 9'dan sonra azalma yok) */
export function groupFactor(n, mode = 'bunch') {
  n = Math.max(1, Math.round(+n || 1));
  const tab = KG[mode] || KG.bunch;
  const keys = Object.keys(tab).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= n) ?? keys[keys.length - 1];
  return tab[k];
}

/** Tablo Iz (A) — bulunamazsa null */
export function izTable(S, { ins = 'PVC', method = 'C', loaded = 3 } = {}) {
  const i = IZ_SECTIONS.indexOf(+S);
  const col = T[ins]?.[method]?.[loaded === 2 ? 0 : 1];
  return i < 0 || !col ? null : col[i];
}

/** Düzeltilmiş Iz' = Iz · kθ · kg */
export function izCorrected(S, o = {}) {
  const iz = izTable(S, o);
  if (iz == null) return null;
  const kt = tempFactor(o.ins || 'PVC', o.ambient ?? 30), kg = groupFactor(o.group ?? 1, o.groupMode);
  return { Iz: iz, kt, kg, IzC: iz * kt * kg };
}

/** In ≤ Iz' sağlayan en küçük kesit */
export function minSectionForIn(In, o = {}) {
  for (const S of IZ_SECTIONS) { const r = izCorrected(S, o); if (r && r.IzC >= In - 1e-9) return S; }
  return null;
}

// ---- TN sisteminde otomatik kesme (IEC 60364-4-41, 411.4.4): Zs · Ia ≤ U0 ----
// MCB ani açma eşiği (IEC 60898-1 üst sınır): B 5·In, C 10·In, D 20·In
export const MAGNETIC = { B: 5, C: 10, D: 20 };
/**
 * Arıza döngü empedansı: Zs = Ze + (Rf + Rpe), R = c·L/(k·S); c = 1,2 (iletkenin 20 °C → ~70 °C işletme sıcaklığına çıkışı için kabul)
 * PE kesiti faz kesitine eşit kabul edilir (çok damarlı kablo). Reaktans ihmal.
 */
export function loopCheck({ Ze, L, S, Spe, k = 56, curve = 'B', In, U0 = 230, c = 1.2 }) {
  const R = (c * L) / (k * S) + (c * L) / (k * (Spe || S));
  const Zs = (+Ze || 0) + R;
  const Ia = (MAGNETIC[curve] || 5) * In;
  const Ik = U0 / Zs;
  const Lmax = Ia > 0 ? Math.max(0, (U0 / Ia - (+Ze || 0)) / ((c / (k * S)) + (c / (k * (Spe || S))))) : null;
  return { Zs, Ia, Ik, ok: Zs * Ia <= U0 + 1e-9, Lmax };
}
