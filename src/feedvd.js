// Dengesiz yüklü üç fazlı (4/5 damarlı) beslemede faz başına gerilim düşümü — saf mantık, DOM yok.
// Nötr empedansı faz iletkenine eşit alınır; faz gerilimleri 120° aralıklıdır (temel bileşen), her fazın kendi cosφ değeri olabilir:
//   ΔUa = Re{ (R + jX) · [Ia + (Ia + Ib + Ic)] · e^(+j0) },  Ia = |Ia|·e^(−jφa), Ib = |Ib|·e^(−j(φb+120°)), Ic = |Ic|·e^(−j(φc−120°))
// Dengeli yükte bilinen %e = 100·√3·I·(R·cosφ + X·sinφ)/U sonucuna, tek fazda yüklemede 2·I·(…)/U0 sonucuna iner.
// Belge: docs/features/pano-tutarlilik.md

/**
 * @param {{I: number[], cos: number|number[], R: number, X: number, U0: number}} o  I: [L1, L2, L3] A; cos: ortak ya da faz başına; R, X: bir iletkenin Ω değeri
 * @returns {number[]} faz başına %e (eksi: o fazda yükselme)
 */
export function phaseDrops({ I, cos, R, X, U0 }) {
  const h = Math.sqrt(3) / 2;
  const J = [0, 1, 2].map((i) => { const c = Math.min(1, Math.max(0.01, +(Array.isArray(cos) ? cos[i] : cos) || 1)), m = +I[i] || 0; return [m * c, -m * Math.sqrt(1 - c * c)]; });
  return [0, 1, 2].map((i) => {
    const [a, b, d] = [J[i], J[(i + 1) % 3], J[(i + 2) % 3]];
    // 2·Ia + Ib·e^(−j120°) + Ic·e^(+j120°); sonra (R + jX) ile çarpımın gerçek kısmı
    const ir = 2 * a[0] - (b[0] + d[0]) / 2 + h * (b[1] - d[1]), ii = 2 * a[1] - (b[1] + d[1]) / 2 + h * (d[0] - b[0]);
    return (100 * (ir * R - ii * X)) / U0;
  });
}
