// Dengesiz yüklü üç fazlı (4/5 damarlı) beslemede faz başına gerilim düşümü — saf mantık, DOM yok.
// Nötr empedansı faz iletkenine eşit alınır; faz akımları aynı cosφ ile 120° aralıklıdır (temel bileşen):
//   ΔUa = Re{ (R + jX) · [Ia + (Ia + Ib + Ic)] · e^(+j0) },  Ia = |Ia|·e^(−jφ), Ib = |Ib|·e^(−j(φ+120°)), Ic = |Ic|·e^(−j(φ−120°))
// Dengeli yükte bilinen %e = 100·√3·I·(R·cosφ + X·sinφ)/U sonucuna, tek fazda yüklemede 2·I·(…)/U0 sonucuna iner.
// Belge: docs/features/pano-tutarlilik.md

/**
 * @param {{I: number[], cos: number, R: number, X: number, U0: number}} o  I: [L1, L2, L3] A; R, X: bir iletkenin Ω değeri
 * @returns {number[]} faz başına %e (eksi: o fazda yükselme)
 */
export function phaseDrops({ I, cos, R, X, U0 }) {
  const c = Math.min(1, Math.max(0.01, +cos || 1)), s = Math.sqrt(1 - c * c), h = Math.sqrt(3) / 2;
  return [0, 1, 2].map((i) => {
    const a = +I[i] || 0, b = +I[(i + 1) % 3] || 0, d = +I[(i + 2) % 3] || 0;
    const re = 2 * a - (b + d) / 2, im = h * (d - b);
    // (re + j·im)·(cosφ − j·sinφ)·(R + jX) ifadesinin gerçek kısmı
    const ir = re * c + im * s, ii = im * c - re * s;
    return (100 * (ir * R - ii * X)) / U0;
  });
}
