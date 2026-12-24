// Rapor, keşif ve hak ediş için Excel ROUND ile aynı yarım değer kuralı.
export function round(v, d = 2) {
  const f = 10 ** d;
  return Math.sign(v) * Math.round(Math.abs(v) * f * (1 + Number.EPSILON) + 1e-9) / f;
}
