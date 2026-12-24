// TCC tolerans zarfı ve log-log eğri yardımcıları (DOM'suz).
//
// Bir koruma cihazının zaman–akım davranışı iki fonksiyonla tanımlanır:
//   tmin(I): en erken açma (ya da sigortada erime öncesi) süresi — bu süreden önce kesinlikle AÇMAZ
//   tmax(I): en geç açma (toplam kesme) süresi — bu süreye kadar kesinlikle AÇAR
// Açmama: Infinity. İkisi arası "tolerans zarfı"dır (grafikte dolu bant).
//
// Nokta tablolarında ara değer log-log uzayında parçalı monoton kübik Hermite (PCHIP, Fritsch–Carlson) ile bulunur;
// aynı akımda iki nokta (düşey basamak, ör. ani açma eşiği) desteklenir: basamakta düşük süre geçerlidir.
// Akım toleransı: gerçek eğri, anma eğrisinin akım ekseninde k = 1 + δ katı kaydırılmışıdır: t(I) = f(I / k).
// Azalan f için en erken eğri en küçük k (1 + δ_alt), en geç eğri en büyük k (1 + δ_üst) ile elde edilir.

export const EPS = 1e-9;

export function logspace(a, b, n) {
  const la = Math.log10(a), lb = Math.log10(b);
  if (n < 2) return [a];
  return Array.from({ length: n }, (_, i) => 10 ** (la + ((lb - la) * i) / (n - 1)));
}

/** Fritsch–Carlson monoton kübik Hermite (xs artan); aralık dışında null */
export function pchip(xs, ys) {
  const n = xs.length;
  if (n === 0) return () => null;
  if (n === 1) return (x) => (Math.abs(x - xs[0]) < EPS ? ys[0] : null);
  const h = [], d = [];
  for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); d.push((ys[i + 1] - ys[i]) / h[i]); }
  const m = new Array(n);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  // uç eğimler: tek yönlü (monotonluğu bozmaması için sınırlandırılır)
  if (n > 2) {
    const end = (h0, h1, d0, d1) => { let s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1); if (Math.sign(s) !== Math.sign(d0)) s = 0; else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(s) > Math.abs(3 * d0)) s = 3 * d0; return s; };
    m[0] = end(h[0], h[1], d[0], d[1]);
    m[n - 1] = end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
  }
  return (x) => {
    if (x < xs[0] - EPS || x > xs[n - 1] + EPS) return null;
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

/**
 * Nokta tablosundan log-log ara değerli süre fonksiyonu: (I) => t.
 * İlk noktanın altında Infinity (açmaz); son noktanın üstünde beyond: 'hold' son süre sabit, 'i2t' I²t sabit
 * (t = t_son·(I_son/I)²), 'inf' Infinity.
 * pts: [[I, t], …] (I artan sıraya dizilir; aynı I iki kez → düşey basamak).
 */
export function curveFn(pts, { beyond = 'hold' } = {}) {
  const P = (pts || []).filter((p) => Array.isArray(p) && p[0] > 0 && p[1] > 0).map(([I, t]) => [+I, +t]);
  if (!P.length) return () => Infinity;
  P.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  // basamaklarda koşu (run) böl
  const runs = [];
  let cur = [P[0]];
  for (let i = 1; i < P.length; i++) {
    if (Math.abs(P[i][0] - cur[cur.length - 1][0]) <= EPS * P[i][0]) { runs.push(cur); cur = [P[i]]; } else cur.push(P[i]);
  }
  runs.push(cur);
  const fns = runs.map((r) => ({ I0: r[0][0], I1: r[r.length - 1][0], t0: r[0][1], tl: r[r.length - 1][1], f: pchip(r.map((p) => Math.log10(p[0])), r.map((p) => Math.log10(p[1]))) }));
  const first = fns[0].I0, last = fns[fns.length - 1];
  return (I) => {
    if (!(I > 0)) return Infinity;
    if (I < first * (1 - EPS)) return Infinity;
    if (I > last.I1 * (1 + EPS)) return beyond === 'hold' ? last.tl : beyond === 'i2t' ? last.tl * (last.I1 / I) ** 2 : Infinity;
    // aynı I'da birden çok koşu varsa sonuncusu (düşük süre) geçerli
    let r = fns[0];
    for (const x of fns) if (I >= x.I0 * (1 - EPS)) r = x;
    if (I > r.I1) return r.tl; // iki koşu arası (olmamalı)
    if (r.I0 === r.I1) return r.t0;
    const v = r.f(Math.log10(I));
    return v == null ? Infinity : 10 ** v;
  };
}

/** Akım toleransı: f(I / k) */
export const shiftI = (f, k) => (I) => f(I / k);
/** Süre çarpanı */
export const scaleT = (f, k) => (I) => { const t = f(I); return isFinite(t) ? t * k : t; };
/** Bileşik açma: bölgelerin en küçüğü (ilk açan bölge açar) */
export const minOf = (fns) => (I) => { let t = Infinity; for (const f of fns) { const v = f(I); if (v < t) t = v; } return t; };

/**
 * Fonksiyonu log ızgarada örnekler; eşik akımlarında (breaks) düşey basamak çizilebilsin diye hemen alt/üst değer eklenir.
 * Sonsuz/sınır dışı noktalarda çizgi bölünür → [[I,t]…][] (parçalar).
 */
export function sampleFn(f, { I0 = 1, I1 = 1e5, n = 200, breaks = [], T0 = 1e-4, T1 = 1e5 } = {}) {
  const xs = [...logspace(I0, I1, n), ...breaks.flatMap((b) => [b * (1 - 1e-6), b * (1 + 1e-6)])].filter((x) => x >= I0 && x <= I1).sort((a, b) => a - b);
  const segs = [];
  let seg = [];
  for (const x of xs) {
    const t = f(x);
    if (isFinite(t) && t > 0 && t <= T1) seg.push([x, Math.max(T0, t)]);
    else if (seg.length) { segs.push(seg); seg = []; }
  }
  if (seg.length) segs.push(seg);
  return segs;
}

/** Tek parça poligon için: en uzun parça (bant çizimi) */
export const longest = (segs) => segs.reduce((a, s) => (s.length > a.length ? s : a), []);

/**
 * Seçicilik taraması: [Ia, Ib] aralığında downMax(I) + dt < upMin(I) koşulunun bozulduğu aralıklar.
 * breaks: süre basamaklarının akımları (açma eşikleri) — ızgara aralığından dar örtüşme de yakalansın diye iki yanı örneklenir.
 * upMin = Infinity (üst cihaz hiç açmaz) seçicidir; downMax = Infinity ve upMin sonlu ise seçici değildir.
 * @returns {{first: number|null, intervals: [Ia, Ib][], samples: number}}
 */
export function scanSelectivity(upMin, downMax, Ia, Ib, { n = 400, dt = 0, breaks = [] } = {}) {
  const ok = (I) => { const u = upMin(I); if (!isFinite(u)) return true; const d = downMax(I); return isFinite(d) && d + dt < u; };
  if (!(Ia > 0) || !(Ib > Ia)) return { first: null, intervals: [], samples: 0 };
  const edge = breaks.filter((b) => b > Ia && b < Ib).flatMap((b) => [b * (1 - 1e-6), b * (1 + 1e-6)]).filter((x) => x > Ia && x < Ib);
  const xs = edge.length ? [...logspace(Ia, Ib, n), ...edge].sort((a, b) => a - b) : logspace(Ia, Ib, n);
  const intervals = [];
  let start = null, prevX = null, prevOk = true;
  const refine = (a, b, wantOk) => { // a: ok !== wantOk, b: ok === wantOk → geçiş noktası
    for (let i = 0; i < 50; i++) { const m = Math.sqrt(a * b); if (ok(m) === wantOk) b = m; else a = m; if (b / a < 1 + 1e-7) break; }
    return b;
  };
  for (const x of xs) {
    const o = ok(x);
    if (!o && start == null) start = prevX == null ? x : refine(prevX, x, false);
    if (o && start != null) { intervals.push([start, refine(prevX, x, true)]); start = null; }
    prevX = x; prevOk = o;
  }
  if (start != null) intervals.push([start, Ib]);
  void prevOk;
  return { first: intervals.length ? intervals[0][0] : null, intervals, samples: xs.length };
}

/** Değeri listedeki en yakın adıma oturtur (liste boşsa değer aynen) */
export function snap(v, steps) {
  if (!Array.isArray(steps) || !steps.length || !isFinite(v)) return v;
  let best = steps[0];
  for (const s of steps) if (Math.abs(Math.log(s / v)) < Math.abs(Math.log(best / v))) best = s;
  return best;
}
