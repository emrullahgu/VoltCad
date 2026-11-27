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
  const U = +o.U, cos = Math.min(1, Math.max(0.01, +o.cosphi || 1)), sin = Math.sqrt(1 - cos * cos);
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
  return { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000 }[units] ?? 0.001;
}
