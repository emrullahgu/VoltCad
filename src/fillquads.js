// Delikli / adalı / çok parçalı dolu alan → dört köşeli parçalar (yatay şeritler). HATCH taşımayan çıktılar SOLID ile doldurur. Saf modül.

/**
 * Çift-tek kuralıyla dolu alanın parçaları: [[sol alt], [sağ alt], [sol üst], [sağ üst]] (SOLID köşe sırası; üçgende son iki köşe aynıdır).
 * Aynı iki kenarın arasında kalan ardışık şeritler tek parçadır. Kendini kesen sınırda şerit kesişme noktasında bölünür.
 * @param {number[][]} rings  [x0, y0, x1, y1, …] halkaları
 */
export function fillQuads(rings) {
  const E = [], ys = new Set();
  for (const r of rings) for (let i = 0, n = r.length; i < n; i += 2) {
    const a = [r[i], r[i + 1]], b = [r[(i + 2) % n], r[(i + 3) % n]];
    ys.add(a[1]);
    if (a[1] !== b[1]) E.push(a[1] < b[1] ? [a, b] : [b, a]);
  }
  E.sort((p, q) => p[0][1] - q[0][1]);
  const Y = [...ys].sort((p, q) => p - q), eps = 1e-9 * (Y.at(-1) - Y[0]), out = [];
  const at = ([a, b], y) => (y === a[1] ? a[0] : y === b[1] ? b[0] : a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
  let open = [], act = [], k = 0; // open: [sol kenar, sağ kenar, y0, y1]
  const close = ([l, r, y0, y1]) => {
    const q = [[at(l, y0), y0], [at(r, y0), y0], [at(l, y1), y1], [at(r, y1), y1]], w = (m) => Math.abs(q[m][0] - q[m + 1][0]) <= eps;
    if (w(0) && w(2)) return;
    out.push(w(0) ? [q[2], q[3], q[0], q[0]] : w(2) ? [q[0], q[1], q[2], q[2]] : q);
  };
  const slab = (y0, y1) => {
    const ym = (y0 + y1) / 2, L = act.map((e) => [at(e, ym), e]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
    for (let i = 1; i < L.length; i++) { // kenarlar şeridin içinde kesişiyor
      const d0 = at(L[i], y0) - at(L[i - 1], y0), d1 = at(L[i], y1) - at(L[i - 1], y1);
      if (Math.min(d0, d1) >= -eps) continue;
      const y = y0 + ((y1 - y0) * d0) / (d0 - d1);
      if (y - y0 > eps && y1 - y > eps) { slab(y0, y); slab(y, y1); return; }
    }
    const next = [];
    for (let i = 0; i + 1 < L.length; i += 2) {
      const j = open.findIndex((o) => o[0] === L[i] && o[1] === L[i + 1]);
      if (j < 0) next.push([L[i], L[i + 1], y0, y1]); else { const [o] = open.splice(j, 1); o[3] = y1; next.push(o); }
    }
    open.forEach(close); open = next;
  };
  for (let i = 0; i + 1 < Y.length; i++) {
    act = act.filter((e) => e[1][1] > Y[i]);
    while (k < E.length && E[k][0][1] <= Y[i]) act.push(E[k++]);
    slab(Y[i], Y[i + 1]);
  }
  open.forEach(close);
  return out;
}
