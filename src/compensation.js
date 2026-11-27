// Reaktif güç kompanzasyonu: gerekli güç, kademe planı, paralel rezonans kontrolü, filtreli (detuned) reaktör
//   Qc = P·(tanφ1 − tanφ2)
//   Paralel rezonans harmonik mertebesi (bara): h_r ≈ √(Sk / Qc)   (Sk: baradaki kısa devre gücü, ör. trafo için Sr·100/uk)
//   Filtreli kademe (reaktör oranı p = XL/XC): rezonans frekansı fr = f/√p, kondansatör gerilimi Uc = Un/(1−p),
//   verilen reaktif güç Q = Qr·(Un/Ur)² / (1−p)   (Qr: kondansatörün Ur anma gerilimindeki gücü)

export const tanOf = (c) => Math.tan(Math.acos(Math.min(1, Math.max(0.01, c))));
export const requiredQc = (P, c1, c2) => P * (tanOf(c1) - tanOf(c2));

/** Kademe deseni ağırlıkları: '1:1:1…', '1:2:2…', '1:2:4:4…' */
export function stepWeights(pattern, n) {
  n = Math.max(1, Math.round(n));
  if (pattern === '1:1') return Array(n).fill(1);
  if (pattern === '1:2:4') return Array.from({ length: n }, (_, i) => (i === 0 ? 1 : i === 1 ? 2 : 4));
  return Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 2)); // 1:2:2…
}

/** Kademe planı: birim adım = Qc / Σağırlık (isteğe bağlı yukarı yuvarlama adımı) */
export function stepPlan(Qc, pattern, n, roundTo = 0) {
  const w = stepWeights(pattern, n);
  const sum = w.reduce((a, b) => a + b, 0);
  let unit = Qc / sum;
  if (roundTo > 0) unit = Math.ceil(unit / roundTo - 1e-9) * roundTo;
  const steps = w.map((k) => k * unit);
  return { unit, steps, total: steps.reduce((a, b) => a + b, 0), levels: sum, resolution: unit };
}

/** Paralel rezonans mertebesi ve yakın harmonik uyarısı (±%10 yakınlık kabulü) */
export function resonance(SkMVA, QkVAr, orders = [5, 7, 11, 13]) {
  if (!(SkMVA > 0) || !(QkVAr > 0)) return null;
  const hr = Math.sqrt((SkMVA * 1000) / QkVAr);
  const near = orders.filter((h) => Math.abs(hr - h) <= 0.1 * h);
  return { hr, fr: hr * 50, near };
}

/** Filtreli (detuned) kademe */
export function detuned({ p, f = 50, Un = 400, Qr, Ur }) {
  const pp = p / 100;
  const fr = f / Math.sqrt(pp);
  const Uc = Un / (1 - pp);
  const Q = Qr > 0 && Ur > 0 ? (Qr * (Un / Ur) ** 2) / (1 - pp) : null;
  return { fr, hr: fr / f, Uc, Q, ok: !(Ur > 0) || Uc <= Ur + 1e-9 };
}
