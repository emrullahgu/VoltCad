// Elektrik hesapları: gerilim düşümü (AG kablo hatları)
//
// Bağıntılar (iletken sıcaklığı için k iletkenlik katsayısı, m/(Ω·mm²)):
//   R = L / (k · S)                 [Ω]   (tek iletken, gidiş)
//   X = x' · L / 1000               [Ω]   (x' Ω/km)
//   3 fazlı : ΔU = √3 · I · (R·cosφ + X·sinφ)      I = P / (√3 · U · cosφ)
//   1 fazlı : ΔU = 2 · I · (R·cosφ + X·sinφ)       I = P / (U · cosφ)
//   %e = 100 · ΔU / U
// X = 0 alındığında klasik formüle indirgenir:
//   3F: %e = 100·P·L / (k·S·U²)      1F: %e = 200·P·L / (k·S·U²)

import { UNIT_METERS } from './units.js';

export const SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];
export const K = { Cu: 56, Al: 35 }; // m/(Ω·mm²) — yaygın proje kabulü (20 °C civarı)

/**
 * @param {object} o
 * @param {1|3} o.phase
 * @param {number} o.U       Hat (3F) veya faz-nötr (1F) gerilimi [V]
 * @param {number} [o.P]     Aktif güç [kW]  (P veya I verilmeli)
 * @param {number} [o.I]     Akım [A]
 * @param {number} o.cosphi
 * @param {number} o.L       Hat uzunluğu [m]
 * @param {number} o.S       Faz iletkeni kesiti [mm²]
 * @param {'Cu'|'Al'} o.mat
 * @param {number} [o.x]     Reaktans [Ω/km] (0: ihmal)
 * @param {number} [o.k]     İletkenlik katsayısı (verilmezse malzemeden)
 * @param {number} [o.parallel] Paralel kablo sayısı
 */
export function voltageDrop(o) {
  const phase = o.phase === 1 ? 1 : 3;
  const c0 = o.cosphi == null || o.cosphi === '' || isNaN(+o.cosphi) ? 1 : +o.cosphi; // girilmemiş: 1; girilen 0 (tam reaktif akım) 1 sayılmaz
  const U = +o.U, cos = Math.min(1, Math.max(+o.I ? 0 : 0.01, c0)), sin = Math.sqrt(1 - cos * cos);
  const n = Math.max(1, Math.round(o.parallel || 1));
  const k = +o.k || K[o.mat] || 56;
  const L = +o.L, S = +o.S * n;
  let I = +o.I || 0;
  const Pw = (+o.P || 0) * 1000;
  if (!I && Pw) I = phase === 3 ? Pw / (Math.sqrt(3) * U * cos) : Pw / (U * cos);
  const R = L / (k * S);
  const X = ((+o.x || 0) * L) / 1000 / n;
  const f = phase === 3 ? Math.sqrt(3) : 2;
  const dU = f * I * (R * cos + X * sin);
  const pct = (100 * dU) / U;
  const P = Pw || (phase === 3 ? Math.sqrt(3) * U * I * cos : U * I * cos);
  return { I, R, X, dU, pct, P: P / 1000, k, phase };
}

/** Limiti sağlayan en küçük standart kesit */
export function minSection(o, limitPct) {
  for (const S of SECTIONS) if (voltageDrop({ ...o, S }).pct <= limitPct + 1e-12) return S;
  return null;
}

/** Çizim birimi → metre çarpanı */
export function unitToMeter(units) {
  return UNIT_METERS[units] ?? 0.001;
}

// ---------- Topraklama ----------
/**
 * Düşey çubuk — basitleştirilmiş bağıntı: R = ρ/(2πL)·ln(4L/d)   ρ [Ω·m], L [m], d [m]
 * Dwight bağıntısından (aşağıda) tipik çubuklarda %3–6 büyük sonuç verir (güvenli taraf).
 */
export function rodResistance(rho, L, d) { return (rho / (2 * Math.PI * L)) * Math.log((4 * L) / d); }
/** Düşey çubuk — Dwight (1936): R = ρ/(2πL)·[ln(8L/d) − 1]  (= ρ/(2πL)·[ln(4L/a) − 1], a = d/2) */
export function rodResistanceDwight(rho, L, d) { return (rho / (2 * Math.PI * L)) * (Math.log((8 * L) / d) - 1); }
/** n paralel çubuk: R ≈ R1 / (n·η)  (η: karşılıklı etkileşim verimi, aralığa bağlı; kullanıcı girer) */
export function parallelRods(R1, n, eta) { return R1 / (n * eta); }
/** Topraklama ağı (Laurent–Niemann): R = ρ/4·√(π/A) + ρ/Ltop   A [m²], Ltop gömülü iletken toplam uzunluğu [m] */
export function meshResistance(rho, A, Ltot) { return (rho / 4) * Math.sqrt(Math.PI / A) + rho / Ltot; }

// ---------- Kısa devre ısıl dayanımı (adyabatik): S ≥ I·√t / k ----------
/** k değerleri (A·√s/mm²) — IEC 60364-4-43, faz iletkenleri, başlangıç/son sıcaklıklara göre */
export const K_THERMAL = { 'Cu-PVC': 115, 'Cu-XLPE': 143, 'Al-PVC': 76, 'Al-XLPE': 94 };
/** 300 mm² üstü iletkende k (PVC); XLPE'de değişmez */
const K_THERMAL_GT300 = { 'Cu-PVC': 103, 'Al-PVC': 68 };
export const kThermal = (key, S = 0) => (+S > 300 && K_THERMAL_GT300[key]) || K_THERMAL[key];
/** Bu sürenin altında yalnız Ik²·t ile yargı verilmez: üreticinin geçirilen enerji (I²t) verisi gerekir (IEC 60364-4-43 434.5.2) */
export const THERMAL_TMIN = 0.1;
/**
 * Isıl dayanım denetimi. key: K_THERMAL anahtarı, S: bir kablonun kesiti, n: paralel kablo.
 * @returns {{k, kMin, Smin, Imax, ok: boolean|null}} k: S'nin, kMin: Smin'in k değeri; ok null: t < 0,1 s, denetlenemedi
 */
export function thermalCheck({ Ika, t, key, S, n = 1 }) {
  const np = Math.max(1, Math.round(+n || 1)), k = kThermal(key, S);
  let kMin = K_THERMAL[key];
  if (thermalMinSection(Ika, t, kMin) / np > 300 + 1e-9) kMin = kThermal(key, 301);
  const Imax = thermalMaxCurrent(S * np, t, k);
  return { k, kMin, Smin: thermalMinSection(Ika, t, kMin), Imax, ok: +t < THERMAL_TMIN - 1e-12 ? null : Imax >= Ika * (1 - 1e-12) };
}
export function thermalMinSection(Ika, t, k) { return (Ika * 1000 * Math.sqrt(t)) / k; }
export function thermalMaxCurrent(S, t, k) { return (k * S) / Math.sqrt(t) / 1000; } // kA
