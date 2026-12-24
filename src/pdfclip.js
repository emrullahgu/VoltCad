// PDF içe aktarmada kırpma (W / W* işleçleri, form kutusu, sayfa kutusu) — saf geometri. Belge: docs/features/pdfimport2.md
// Kırpma bölgesi sayfa uzayında eksenlere paralel kutu olarak izlenir [x0, y0, x1, y1]; dikdörtgen olmayan kırpma yolu kendi
// kutusuyla temsil edilir (fazladan parça kalabilir, görünen hiçbir şey silinmez).
const TOL = 0.05; // punto: tam sınırdaki çerçeve çizgisi korunur

export const meet = (a, b) => (!a ? b : !b ? a : [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
export const isEmpty = (b) => !!b && (b[2] < b[0] || b[3] < b[1]);
/** Kübik parçanın bir eksendeki değeri */
const cub = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
const at = (s, t) => (s.t === 'L' ? [s.p0[0] + (s.p3[0] - s.p0[0]) * t, s.p0[1] + (s.p3[1] - s.p0[1]) * t] : [0, 1].map((i) => cub(s.p0[i], s.c1[i], s.c2[i], s.p3[i], t)));
const segPts = (s) => (s.t === 'L' ? [s.p0, s.p3] : [s.p0, s.c1, s.c2, s.p3]);
/** Alt yolların kutusu; eğrilerde denetim noktaları (en az gerçek kutu kadar) ya da exact: örneklenmiş */
export function boxOf(subs, exact = false) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const put = ([x, y]) => { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; };
  for (const sp of subs) for (const s of sp.segs) { if (exact && s.t === 'C') for (let i = 0; i <= 16; i++) put(at(s, i / 16)); else segPts(s).forEach(put); }
  return b[0] <= b[2] ? b : null;
}
const inside = (b, c) => b[0] >= c[0] - TOL && b[1] >= c[1] - TOL && b[2] <= c[2] + TOL && b[3] <= c[3] + TOL;
const apart = (b, c) => b[0] > c[2] + TOL || b[1] > c[3] + TOL || b[2] < c[0] - TOL || b[3] < c[1] - TOL;
/** 'in' | 'out' | 'cross' */
export const relate = (b, c) => (!c || !b || inside(b, c) ? 'in' : isEmpty(c) || apart(b, c) ? 'out' : 'cross');

/** Parçanın [t0, t1] aralığı */
function part(s, t0, t1) {
  if (t0 <= 0 && t1 >= 1) return s;
  if (s.t === 'L') return { t: 'L', p0: at(s, t0), p3: at(s, t1) };
  const P = segPts(s), lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const split = (p, t) => { const a = lerp(p[0], p[1], t), b = lerp(p[1], p[2], t), c = lerp(p[2], p[3], t), d = lerp(a, b, t), e = lerp(b, c, t), f = lerp(d, e, t); return [[p[0], a, d, f], [f, e, c, p[3]]]; };
  const r = split(P, t1)[0], q = t1 > 0 ? split(r, t0 / t1)[1] : r;
  return { t: 'C', p0: q[0], c1: q[1], c2: q[2], p3: q[3] };
}
/** Parçanın kutu kenarlarını kestiği t değerleri (0 ve 1 dahil, sıralı) */
function cuts(s, c) {
  const ts = [0, 1], N = s.t === 'L' ? 1 : 24;
  for (const [ax, v] of [[0, c[0]], [0, c[2]], [1, c[1]], [1, c[3]]]) {
    const f = (t) => at(s, t)[ax] - v;
    for (let i = 0; i < N; i++) {
      let a = i / N, b = (i + 1) / N; const fa = f(a), fb = f(b);
      if ((fa < 0) === (fb < 0)) continue;
      if (s.t === 'L') { ts.push(a + (b - a) * (fa / (fa - fb))); continue; }
      for (let k = 0; k < 50; k++) { const m = (a + b) / 2; if ((f(m) < 0) === (fa < 0)) a = m; else b = m; }
      ts.push((a + b) / 2);
    }
  }
  return ts.sort((a, b) => a - b);
}
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
/** Çizgi yolu kırpma: kutunun içinde kalan parçalar (açık alt yollar) */
export function clipStroke(subs, c) {
  if (!c) return subs;
  const out = [];
  for (const sp of subs) {
    const rel = relate(boxOf([sp]), c);
    if (rel === 'in') { out.push(sp); continue; }
    if (rel === 'out') continue;
    const runs = [];
    let cur = null;
    for (const s of sp.segs) {
      const ts = cuts(s, c);
      for (let i = 0; i + 1 < ts.length; i++) {
        if (ts[i + 1] - ts[i] < 1e-9) continue;
        const [x, y] = at(s, (ts[i] + ts[i + 1]) / 2);
        if (x < c[0] - TOL || x > c[2] + TOL || y < c[1] - TOL || y > c[3] + TOL) { cur = null; continue; }
        const q = part(s, ts[i], ts[i + 1]);
        if (!cur) runs.push((cur = { start: q.p0, segs: [], closed: false }));
        cur.segs.push(q);
      }
    }
    const a = runs[0], z = runs[runs.length - 1]; // kapalı yolun başlangıcı içerideyse ilk ve son parça birdir
    if (sp.closed && runs.length > 1 && same(a.segs[0].p0, sp.segs[0].p0) && same(z.segs[z.segs.length - 1].p3, sp.segs[sp.segs.length - 1].p3)) { z.segs.push(...a.segs); runs.shift(); }
    out.push(...runs);
  }
  return out;
}
/** Dolgu kırpma: sınırı aşan halkalar çokgene açılıp kutuyla kesilir */
export function clipFill(subs, c) {
  if (!c) return subs;
  const out = [];
  for (const sp of subs) {
    const rel = relate(boxOf([sp]), c);
    if (rel === 'in') { out.push(sp); continue; }
    if (rel === 'out') continue;
    let r = [];
    for (const s of sp.segs) for (let i = 0, n = s.t === 'L' ? 1 : 16; i < n; i++) r.push(at(s, i / n));
    r.push(sp.segs[sp.segs.length - 1].p3);
    for (const [ax, v, sg] of [[0, c[0], 1], [0, c[2], -1], [1, c[1], 1], [1, c[3], -1]]) {
      const q = [], ok = (p) => (p[ax] - v) * sg >= 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length], A = ok(a), B = ok(b);
        if (A) q.push(a);
        if (A !== B) { const t = (v - a[ax]) / (b[ax] - a[ax]), p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; p[ax] = v; q.push(p); }
      }
      r = q;
    }
    r = r.filter((p, i) => { const q = r[(i + 1) % r.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; });
    if (r.length >= 3) out.push({ start: r[0], closed: true, segs: r.map((p, i) => ({ t: 'L', p0: p, p3: r[(i + 1) % r.length] })) });
  }
  return out;
}
