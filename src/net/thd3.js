// Üçün katı harmoniklerin kablo kapasitesine etkisi (IEC 60364-5-52 Ek E) — saf hesap. BOYUTLANDIR (dimension.js), PANO (../panel.js) ve
// HARMONIK (../harmonics.js) aynı tabloyu ve aynı kuralı kullanır. Belge: docs/features/dimension.md

/** IEC 60364-5-52:2009/AMD1:2024 Tablo E.52.1: [THDi3n %, k (nötr = faz kesiti), k (nötr = faz kesitinin yarısı; null: NA)] */
export const ANNEX_E_2024 = [
  [5, 0.99, 0.99], [10, 0.98, 0.97], [15, 0.96, 0.93], [20, 0.93, null], [25, 0.89, null],
  [30, 0.86, null], [35, 0.82, null], [40, 0.78, null], [45, 0.74, null], [50, 0.71, null],
];
/**
 * Güncel Ek E: IL ≤ Iz = k·IzB (E.52.1), IL: şebeke frekanslı yük akımı (I1), THDi3n = √ΣI3n² / I1.
 * Tablo ara değerlerinde bir üst satır kullanılır (güvenli taraf kabulü); THDi3n > %50 tablo dışı.
 */
export function annexE2024(I1, I3n) {
  const x = I1 > 0 ? (I3n / I1) * 100 : NaN;
  if (!(x >= 0)) return null;
  if (x <= 1e-9) return { x: 0, row: 0, kEq: 1, kHalf: 1, IzEq: I1, IzHalf: I1 };
  const row = ANNEX_E_2024.find(([t]) => x <= t + 1e-9);
  if (!row) return { x, row: null, kEq: null, kHalf: null, IzEq: null, IzHalf: null, outOfTable: true };
  const [t, kEq, kHalf] = row;
  return { x, row: t, kEq, kHalf, IzEq: I1 / kEq, IzHalf: kHalf ? I1 / kHalf : null };
}
/**
 * AMD1:2024 öncesi Ek E (IEC 60364-5-52:2009; 2001 baskısında Ek D) — faz akımındaki 3. harmonik içeriği h3 = I3n / Ifaz:
 * 0–15 % faz akımı, k = 1 · 15–33 % faz akımı, k = 0,86 · 33–45 % nötr akımı, k = 0,86 · > 45 % nötr akımı, k = 1. IN = 3·I3n.
 */
export function annexE2009(Iphase, I3n) {
  if (!(Iphase > 0)) return null;
  const h3 = (I3n / Iphase) * 100, IN = 3 * I3n;
  const [basis, k] = h3 <= 15 + 1e-9 ? ['phase', 1] : h3 <= 33 + 1e-9 ? ['phase', 0.86] : h3 <= 45 + 1e-9 ? ['neutral', 0.86] : ['neutral', 1];
  const base = basis === 'phase' ? Iphase : IN;
  return { h3, IN, basis, k, Isize: base / k };
}

/**
 * Üç fazlı, nötrlü devrede Ek E yükü. Ib: temel bileşen; h3: THDi3 [%]; thd: THDi [%]; hand: THDi3 elle girildi (seçilen tablonun kendi yüzdesidir).
 * HARMONIK'in THDi3n'i I1'in yüzdesidir: 2009 tablosu için etkin faz akımına çevrilir.
 * @returns {{edition, Isize, basis, k, Ibase, x, IN, other?}|{outOfTable: true, x, edition}|null}
 */
export function annexLoad(Ib, h3, { thd = 0, hand = false, edition = '2009' } = {}) {
  if (!(h3 > 0 && Ib > 0)) return null;
  const If = Ib * Math.sqrt(1 + (Math.max(0, +thd || 0) / 100) ** 2);
  if (edition === '2024') {
    const a = annexE2024(Ib, (Ib * h3) / 100);
    if (!a) return null;
    if (a.outOfTable) return { outOfTable: true, x: a.x, edition: '2024' };
    // k yalnız 3'ün katlarını ısıtır; öbür harmonikler faz akımına bir kez eklenir
    const other = (Ib * Math.sqrt(Math.max(0, thd * thd - h3 * h3))) / 100;
    return { edition: '2024', basis: 'phase', k: a.kEq, Ibase: Ib, other, Isize: other > 0 ? Math.hypot(a.IzEq, other) : a.IzEq, x: a.x, IN: 3 * (Ib * h3) / 100 };
  }
  const a = annexE2009(If, ((hand ? If : Ib) * h3) / 100);
  return a ? { edition: '2009', basis: a.basis, k: a.k, Ibase: a.basis === 'phase' ? If : a.IN, Isize: a.Isize, x: a.h3, IN: a.IN } : null;
}
/** Yalnız elle girilen THDi3 [%] bilinirken etkin akımın temel bileşene en küçük oranı (2024: I3/I1, 2009: I3/Irms); girilmemişse 0 */
export const handRms = (h3, edition) => (!(h3 > 0) ? 0 : edition === '2024' ? Math.hypot(1, h3 / 100) : 1 / Math.sqrt(1 - Math.min(h3 / 100, 0.99) ** 2));

let editionFn = null;
/** PANO'nun Ek E baskısı BOYUTLANDIR ayarındakiyle aynıdır (src/ext/dimension.js bağlar); bağlı değilse 2009 */
export function setAnnexEdition(fn) { const prev = editionFn; editionFn = typeof fn === 'function' ? fn : null; return () => { if (editionFn === fn) editionFn = prev; }; }
const edition = () => { try { return editionFn?.() === '2024' ? '2024' : '2009'; } catch { return '2009'; } };
/** PANO satırında elle girilen THDi3: {k: kapasite çarpanı (Iz,h = k·Iz′), F: etkin akımın en küçük oranı, out: 2024 tablosu dışında, x} ya da null */
export function handHarm(h3, three) {
  if (!(+h3 > 0)) return null;
  const e = edition(), a = three ? annexLoad(1, +h3, { hand: true, edition: e }) : null;
  return { k: a && !a.outOfTable ? Math.min(1, 1 / a.Isize) : 1, F: handRms(+h3, e), out: !!a?.outOfTable, x: +h3 };
}
