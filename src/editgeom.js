// Ü3.4 — Düzenleme geometrisi (saf, DOM yok): FILLET / CHAMFER her eğri çifti (çizgi, yay, daire, elips, spline, polyline
// parçası), LENGTHEN her açık eğri, BLEND geçiş spline'ı. Belge: docs/features/duzenleme-secenekleri.md
//
// Taşıyıcı (carrier): nesnenin ya da polyline parçasının sınırsız eğrisi. t ∈ [t0, t1] nesnenin kendisidir; çizgi iki yana,
// yay ve elips yayı tam tura uzar, spline uzamaz. Kalan kısım s ile verilir: +1 → [t, t1], −1 → [t0, t], 0 → kapalı eğri
// (kırpılmaz).
import { piecesOf, nearestOnPiece, subEntity, writeWidths, elevationOf, uprightClone } from './modify.js';
import { curveOf, nearestParam } from './curves.js';
import { isInf, infEntity, infPiece, infParam } from './infline.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const norm = (a) => ((a % TAU) + TAU) % TAU;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const along = (p, u, s) => [p[0] + u[0] * s, p[1] + u[1] * s];
const mulV = (u, s) => [u[0] * s, u[1] * s];
const angOf = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
const unit = (v) => { const L = Math.hypot(v[0], v[1]) || 1; return [v[0] / L, v[1] / L]; };
const acosC = (x) => Math.acos(Math.max(-1, Math.min(1, x)));
export const CORNER_TYPES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE', 'XLINE', 'RAY'];

// ---------------------------------------------------------------- taşıyıcılar
function pieceCarrier(pc, closed = false) {
  if (pc.k === 'L') {
    const L = dist(pc.a, pc.b), u = L ? mulV(sub(pc.b, pc.a), 1 / L) : [1, 0];
    return { k: 'L', a: pc.a, u, t0: 0, t1: L, closed: false, ev: (t) => along(pc.a, u, t), d: () => u, at: (p) => dot(sub(p, pc.a), u) };
  }
  const s = pc.sw >= 0 ? 1 : -1;
  return {
    k: 'A', c: pc.c, r: pc.r, s, t0: 0, t1: Math.abs(pc.sw), closed, period: TAU, at: (p) => norm(s * (angOf(pc.c, p) - pc.a0)),
    ev: (t) => [pc.c[0] + pc.r * Math.cos(pc.a0 + s * t), pc.c[1] + pc.r * Math.sin(pc.a0 + s * t)],
    d: (t) => [-s * pc.r * Math.sin(pc.a0 + s * t), s * pc.r * Math.cos(pc.a0 + s * t)],
  };
}
/** Sayısal türev (5 nokta, 4. derece; uçlarda tek yanlı) */
function numDeriv(C, t) {
  const h = (C.t1 - C.t0) * 1e-4;
  if (t - 2 * h >= C.t0 && t + 2 * h <= C.t1) { const [a, b, c, e] = [-2, -1, 1, 2].map((k) => C.ev(t + k * h)); return [0, 1].map((i) => (a[i] - 8 * b[i] + 8 * c[i] - e[i]) / (12 * h)); }
  const s = t - 2 * h < C.t0 ? 1 : -1, p = [0, 1, 2, 3, 4].map((k) => C.ev(t + s * k * h));
  return [0, 1].map((i) => (s * (-25 * p[0][i] + 48 * p[1][i] - 36 * p[2][i] + 16 * p[3][i] - 3 * p[4][i])) / (12 * h));
}
/** ELLIPSE / SPLINE taşıyıcısı */
/** Spline'ın ilk noktası orijine taşınmış eğrisi (yalnız türev için) */
function nearOrigin(e) {
  const o = e.controlPoints?.[0] || e.fitPoints?.[0], sh = (l) => l?.map((q) => ({ ...q, x: q.x - o.x, y: q.y - o.y }));
  return curveOf({ ...e, controlPoints: sh(e.controlPoints), fitPoints: sh(e.fitPoints) });
}
function curveCarrier(e) {
  const C = curveOf(e);
  if (!C) return null;
  const base = { C, t0: C.t0, t1: C.t1, closed: C.closed, ev: C.ev };
  if (e.type === 'ELLIPSE') { const c = [e.center.x, e.center.y]; return { ...base, k: 'E', period: TAU, d: (t) => sub(C.ev(t + Math.PI / 2), c), n: 360, knots: [] }; }
  const N = nearOrigin(e); // büyük koordinatta (1e6+) sayısal türev gürültüsü uzunluk hesabını kilitliyordu
  return { ...base, k: 'S', d: (t) => numDeriv(N, Math.min(C.t1, Math.max(C.t0, t))), n: Math.min(1500, Math.max(200, 24 * (e.controlPoints?.length || e.fitPoints?.length || 8))), knots: e.knots || [] };
}

/** XLINE / RAY taşıyıcısı: parametre bazdan uzaklık, uçlar ±sonsuz */
function infCarrier(e) {
  const g = infEntity(e);
  if (!g) return null;
  const a = [g.x, g.y], u = [g.dx, g.dy];
  return { k: 'L', inf: true, a, u, t0: g.ray ? 0 : -Infinity, t1: Infinity, closed: false, ev: (t) => along(a, u, t), d: () => u, at: (p) => dot(sub(p, a), u) };
}
const spanOf = (c) => (c.inf ? 1 : c.t1 - c.t0);

/** Seçilen nesne: {e, poly, closed, P, i, c: taşıyıcı, p, tp: seçimin parametresi}. i: parça dizini. Uygun değilse null */
function pickCurve(e, p) {
  if (isInf(e)) { const c = infCarrier(e); return c && { e, poly: false, closed: false, c, p, tp: infParam(e, p[0], p[1]) }; }
  if (e.type === 'ELLIPSE' || e.type === 'SPLINE') {
    const c = curveCarrier(e);
    return c && { e, poly: false, closed: c.closed, c, p, tp: nearestParam(c.C, p[0], p[1]).t };
  }
  const P = piecesOf(e);
  if (!P) return null;
  let best = null;
  P.pieces.forEach((pc, i) => {
    if (pc.k === 'L' ? !(dist(pc.a, pc.b) > 1e-12) : !(pc.r > 0 && Number.isFinite(pc.r))) return; // yozlaşmış parça
    const r = nearestOnPiece(pc, p[0], p[1]);
    if (!best || r.d < best.d) best = { i, u: r.u, d: r.d };
  });
  if (!best) return null;
  const c = pieceCarrier(P.pieces[best.i], !!P.circle);
  return { e, P, i: best.i, poly: !!P.poly, closed: P.closed, c, p, tp: best.u * c.t1 };
}

// ---------------------------------------------------------------- köşe adayları
const xLL = (p, q) => { const den = cross(p.u, q.u); return Math.abs(den) < 1e-10 ? [] : [along(p.a, p.u, cross(sub(q.a, p.a), q.u) / den)]; };
function xLC(p, q) {
  const w = sub(q.c, p.a), t = dot(w, p.u), h = Math.abs(cross(p.u, w)), tol = 1e-9 * Math.max(1, q.r);
  if (h > q.r + tol) return [];
  const s = Math.sqrt(Math.max(0, q.r * q.r - h * h));
  return s < tol ? [along(p.a, p.u, t)] : [along(p.a, p.u, t - s), along(p.a, p.u, t + s)];
}
function xCC(p, q) {
  const v = sub(q.c, p.c), d = Math.hypot(v[0], v[1]), tol = 1e-9 * Math.max(1, p.r, q.r);
  if (d < 1e-12 || d > p.r + q.r + tol || d < Math.abs(p.r - q.r) - tol) return [];
  const a = (p.r * p.r - q.r * q.r + d * d) / (2 * d), h = Math.sqrt(Math.max(0, p.r * p.r - a * a)), m = along(p.c, v, a / d);
  return h < tol ? [m] : [[m[0] + (h * v[1]) / d, m[1] - (h * v[0]) / d], [m[0] - (h * v[1]) / d, m[1] + (h * v[0]) / d]];
}
/** İki taşıyıcının ±r öteleme eğrilerinin kesişimleri (r = 0: kesişim noktaları) → [{c, t1, t2}] */
function candidates(A, B, r) {
  const exact = (g) => g.k === 'L' || g.k === 'A';
  if (!exact(A) || !exact(B)) return numericCandidates(A, B, r);
  const offs = (g) => (g.k === 'L' ? (r ? [r, -r] : [0]).map((s) => ({ k: 'L', a: [g.a[0] - g.u[1] * s, g.a[1] + g.u[0] * s], u: g.u }))
    : (r ? [g.r + r, Math.abs(g.r - r)] : [g.r]).map((R) => ({ k: 'A', c: g.c, r: R })));
  const out = [];
  for (const p of offs(A)) for (const q of offs(B)) {
    for (const c of p.k === 'L' ? (q.k === 'L' ? xLL(p, q) : xLC(p, q)) : q.k === 'L' ? xLC(q, p) : xCC(p, q)) out.push({ c, t1: A.at(c), t2: B.at(c) });
  }
  return out;
}
/** Elips / spline içeren çiftler: örneklenmiş öteleme eğrilerinin kesişiminden başlayan Newton (2×2) */
function numericCandidates(A, B, r) {
  // sonsuz doğru, öteki eğrinin çevresindeki parçasıyla temsil edilir (doğru zaten uçlarının ötesinde de aranır)
  const near = (g, o) => {
    if (!g.inf) return g;
    const ts = Array.from({ length: 33 }, (_, i) => g.at(o.ev(o.t0 + ((o.t1 - o.t0) * i) / 32)));
    return { ...g, t0: Math.min(...ts) - 2 * r - 1, t1: Math.max(...ts) + 2 * r + 1 };
  };
  [A, B] = [near(A, B), near(B, A)];
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (const g of [A, B]) for (let i = 0; i <= 32; i++) { const p = g.ev(g.t0 + ((g.t1 - g.t0) * i) / 32); bb[0] = Math.min(bb[0], p[0]); bb[1] = Math.min(bb[1], p[1]); bb[2] = Math.max(bb[2], p[0]); bb[3] = Math.max(bb[3], p[1]); }
  const size = bb[2] - bb[0] + bb[3] - bb[1] + 2 * r, tol = 1e-11 * Math.max(1, size, Math.abs(bb[0]), Math.abs(bb[1]));
  const off = (g, s) => (t) => { const p = g.ev(t); if (!s) return p; const u = unit(g.d(t)); return [p[0] - u[1] * s, p[1] + u[0] * s]; };
  const sample = (g) => {
    const [lo, hi, n] = g.k === 'L' ? [g.t0 - size * 2, g.t1 + size * 2, 1] : g.period ? [g.t0, g.t0 + TAU, g.n || 360] : [g.t0, g.t1, g.n];
    const ts = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
    const base = ts.map((t) => { const p = g.ev(t), u = r ? unit(g.d(t)) : [0, 0]; return [p, u]; }); // eğri ve teğet bir kez değerlendirilir
    return { ts, base, lo, hi, free: g.k === 'L' || !!g.period };
  };
  const shift = (S, s) => S.base.map(([p, u]) => [p[0] - u[1] * s, p[1] + u[0] * s]);
  const N = 32, blocks = (pts) => { // ardışık N parçanın kutusu: uzak olanlar tek denetimle atlanır
    const out = [];
    for (let i = 0; i + 1 < pts.length; i += N) { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (let j = i; j <= Math.min(i + N, pts.length - 1); j++) { const [x, y] = pts[j]; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; } out.push(b); }
    return out;
  };
  const out = [], signs = r ? [r, -r] : [0], P = sample(A), Q = sample(B), hA = (P.hi - P.lo) * 1e-6, hB = (Q.hi - Q.lo) * 1e-6;
  for (const sa of signs) for (const sb of signs) {
    const f = off(A, sa), g = off(B, sb), Pp = shift(P, sa), Qp = shift(Q, sb), QB = blocks(Qp);
    for (let i = 0; i + 1 < Pp.length; i++) {
      const p0 = Pp[i], p1 = Pp[i + 1], x0 = Math.min(p0[0], p1[0]), x1 = Math.max(p0[0], p1[0]), y0 = Math.min(p0[1], p1[1]), y1 = Math.max(p0[1], p1[1]), D = sub(p1, p0);
      for (let j = 0; j + 1 < Qp.length; j++) {
        if (!(j % N)) { const b = QB[j / N]; if (b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1) { j += N - 1; continue; } }
        const q0 = Qp[j], q1 = Qp[j + 1];
        if ((q0[0] < x0 && q1[0] < x0) || (q0[0] > x1 && q1[0] > x1) || (q0[1] < y0 && q1[1] < y0) || (q0[1] > y1 && q1[1] > y1)) continue;
        const E = sub(q1, q0), W = sub(q0, p0), den = cross(D, E);
        if (!den) continue;
        const u = cross(W, E) / den, v = cross(W, D) / den;
        if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) continue;
        const R = newton2(f, g, P.ts[i] + u * (P.ts[i + 1] - P.ts[i]), Q.ts[j] + v * (Q.ts[j + 1] - Q.ts[j]), hA, hB, tol);
        const inR = (x, S) => S.free || (x >= S.lo - 1e-9 * (S.hi - S.lo) && x <= S.hi + 1e-9 * (S.hi - S.lo));
        if (!R || !inR(R[0], P) || !inR(R[1], Q)) continue;
        const c = f(R[0]);
        if (!out.some((o) => dist(o.c, c) < 1e-7 * Math.max(1, size) && dist(A.ev(o.t1), A.ev(R[0])) < 1e-7 * Math.max(1, size))) out.push({ c, t1: R[0], t2: R[1] });
      }
    }
  }
  return out;
}
/** f(t) = g(w) → [t, w] | null */
function newton2(f, g, t, w, hA, hB, tol) {
  for (let k = 0; k < 40; k++) {
    const F = sub(f(t), g(w));
    if (Math.hypot(F[0], F[1]) < tol) return [t, w];
    const dA = mulV(sub(f(t + hA), f(t - hA)), 1 / (2 * hA)), dB = mulV(sub(g(w + hB), g(w - hB)), 1 / (2 * hB)), det = cross(dA, dB);
    if (!(Math.abs(det) > 1e-300)) return null;
    // F + dA·δt − dB·δw = 0
    t -= cross(F, dB) / det; w -= cross(F, dA) / det;
    if (!Number.isFinite(t + w)) return null;
  }
  return null;
}

/** t noktasından s yönündeki kısım kalacaksa geçerli parametre (yay/elips turu açılır); kalan kısım yoksa null */
function keptParam(o, t, s) {
  const c = o.c, eps = 1e-9 * spanOf(c);
  if (!s) return t;
  if (c.period) {
    let x = c.t0 + norm(t - c.t0); if (c.t0 + TAU - x < eps) x = c.t0;
    if (s < 0) return x - c.t0 > eps ? x : null;
    return x < c.t1 - eps ? x : x - TAU;
  }
  if (c.k === 'S') t = Math.min(c.t1, Math.max(c.t0, t));
  return (s < 0 ? t - c.t0 : c.t1 - t) > eps ? t : null;
}
const sidesOf = (o) => (o.force ? [o.force] : o.closed && !o.poly ? [0] : [1, -1]);
/** Seçim noktası kalan kısımda mı */
const inKept = (o, t, s) => !s || (s > 0 ? o.tp >= t - 1e-9 : o.tp <= t + 1e-9);

/**
 * En uygun köşe: seçim noktalarına en yakın teğet noktaları veren, kalan kısımlarla teğet sürekli kısa yay.
 * Dönüş: {c, T1, T2, t1, t2, s1, s2, sw} | null — sw: T1'den T2'ye işaretli açı (r = 0'da 0: keskin köşe)
 */
function bestCorner(o1, o2, r) {
  let best = null;
  for (const q of candidates(o1.c, o2.c, r)) for (const s1 of sidesOf(o1)) for (const s2 of sidesOf(o2)) {
    const t1 = keptParam(o1, q.t1, s1), t2 = keptParam(o2, q.t2, s2);
    if (t1 == null || t2 == null) continue;
    const T1 = o1.c.ev(t1), T2 = o2.c.ev(t2);
    let sw = 0;
    if (r) {
      const v1 = sub(T1, q.c), v2 = sub(T2, q.c), tol = 1e-6 * Math.max(1, r);
      if (Math.abs(Math.hypot(v1[0], v1[1]) - r) > tol || Math.abs(Math.hypot(v2[0], v2[1]) - r) > tol) continue;
      const a = Math.atan2(cross(v1, v2), dot(v1, v2)), k1 = s1 && mulV(o1.c.d(t1), s1), k2 = s2 && mulV(o2.c.d(t2), s2);
      if (Math.abs(a) < 1e-9) continue;
      // yay T1'den kalan kısmın tersine çıkar, T2'ye kalan kısmın yönünde varır
      const smooth = (w) => { const g = Math.sign(w); return (!k1 || g * cross(v1, k1) < 0) && (!k2 || g * cross(v2, k2) > 0); };
      sw = smooth(a) ? a : Math.PI - Math.abs(a) < 1e-9 && smooth(-a) ? -a : 0;
      if (!sw) continue;
    }
    const score = dist(T1, o1.p) * (inKept(o1, t1, s1) ? 1 : 2) + dist(T2, o2.p) * (inKept(o2, t2, s2) ? 1 : 2);
    if (!best || score < best.score - 1e-9) best = { c: q.c, T1, T2, t1, t2, s1, s2, sw, score };
  }
  return best;
}
/** Paralel iki doğru: aralarındaki uzaklık çaplı yarım daire (yarıçaptan bağımsız); ikinci doğru birincinin ucuna hizalanır */
function parallelCorner(o1, o2) {
  const A = o1.c, B = o2.c, h = cross(A.u, sub(B.a, A.a));
  if (A.inf && A.t0 < 0) { // XLINE'ın ucu yok: öteki nesnenin ucuna hizalanır
    const k = B.inf && B.t0 < 0 ? null : parallelCorner(o2, o1);
    return k && { ...k, T1: k.T2, T2: k.T1, t1: k.t2, t2: k.t1, s1: k.s2, s2: k.s1, sw: -k.sw };
  }
  if (Math.abs(h) < 1e-9 * Math.max(1, spanOf(A), spanOf(B))) return null; // eşdoğrusal
  const s1 = o1.force || (o1.tp >= A.t1 / 2 ? -1 : 1), t1 = s1 < 0 ? A.t1 : 0, T1 = A.ev(t1), t2 = B.at(T1), T2 = B.ev(t2);
  const k1 = mulV(A.u, s1), s2 = Math.sign(dot(k1, B.u));
  if ((o2.force && o2.force !== s2) || keptParam(o2, t2, s2) == null) return null;
  const c = mulV([T1[0] + T2[0], T1[1] + T2[1]], 0.5);
  return { c, r: Math.abs(h) / 2, T1, T2, t1, t2, s1, s2, sw: cross(sub(T1, c), k1) < 0 ? Math.PI : -Math.PI };
}
/** PAH: iki doğrunun kesişiminden, kalan kısımlar boyunca uzaklıklar. dd(φ) → [d1, d2]; φ: kalan kısımlar arasındaki açı */
function chamferCorner(o1, o2, dd) {
  const [X] = xLL(o1.c, o2.c);
  if (!X) return null;
  const x1 = o1.c.at(X), x2 = o2.c.at(X), side = (o, x) => o.force || (o.tp >= x ? 1 : -1), s1 = side(o1, x1), s2 = side(o2, x2);
  const [d1, d2] = dd(acosC(dot(o1.c.u, o2.c.u) * s1 * s2));
  if (!(d1 >= 0 && d2 >= 0)) return null;
  const t1 = keptParam(o1, x1 + s1 * d1, s1), t2 = keptParam(o2, x2 + s2 * d2, s2);
  return t1 == null || t2 == null ? null : { t1, t2, s1, s2, T1: o1.c.ev(t1), T2: o2.c.ev(t2), sharp: d1 <= 1e-12 && d2 <= 1e-12 };
}

// ---------------------------------------------------------------- parça işlemleri
const evalW = (w, u) => w[0] + (w[1] - w[0]) * Math.max(0, Math.min(1, u));
/** Parçayı taşıyıcı parametresiyle [ta, tb] keser (aralık dışı: uzatma) */
function cutPiece(pc, ta, tb) {
  const c = pieceCarrier(pc), L = c.t1 || 1, w = pc.w && [evalW(pc.w, ta / L), evalW(pc.w, tb / L)];
  return pc.k === 'L' ? { k: 'L', a: c.ev(ta), b: c.ev(tb), w } : { k: 'A', c: pc.c, r: pc.r, a0: pc.a0 + c.s * ta, sw: c.s * (tb - ta), w };
}
export const pieceLen = (pc) => (pc.k === 'L' ? dist(pc.a, pc.b) : Math.abs(pc.r * pc.sw));
export const pieceStart = (pc) => (pc.k === 'L' ? pc.a : along(pc.c, [Math.cos(pc.a0), Math.sin(pc.a0)], pc.r));
export const pieceEnd = (pc) => (pc.k === 'L' ? pc.b : along(pc.c, [Math.cos(pc.a0 + pc.sw), Math.sin(pc.a0 + pc.sw)], pc.r));
export const reversePieces = (ps) => ps.slice().reverse().map((pc) => ({ ...(pc.k === 'L' ? { k: 'L', a: pc.b, b: pc.a } : { k: 'A', c: pc.c, r: pc.r, a0: pc.a0 + pc.sw, sw: -pc.sw }), ...(pc.w ? { w: [pc.w[1], pc.w[0]] } : {}) }));
/** Parça dizisi → polyline (genişlikler korunur); sıfır uzunluklu parçalar atılır */
export function polyFromPieces(pieces, base, closed = false) {
  const ps = pieces.filter((pc) => pieceLen(pc) > 1e-12);
  if (!ps.length) return null;
  const v = ps.map((pc) => { const p = pieceStart(pc); return { x: p[0], y: p[1], bulge: pc.k === 'A' ? Math.tan(pc.sw / 4) : 0 }; });
  if (!closed) { const p = pieceEnd(ps.at(-1)); v.push({ x: p[0], y: p[1], bulge: 0 }); }
  const e = { ...uprightClone(base), type: 'LWPOLYLINE', flag: ((base.flag || 0) & ~7) | (closed ? 1 : 0), vertices: v, constantWidth: 0, extrusionDirection: { x: 0, y: 0, z: 1 } };
  delete e.startWidth; delete e.endWidth;
  return writeWidths(e, ps.map((pc) => pc.w));
}
/** Polyline parçaları; sabit genişlik parçalara dağıtılmış */
export function widePieces(e, P = piecesOf(e)) {
  const c = e.constantWidth || e.startWidth || 0;
  return c && P.poly ? P.pieces.map((pc) => ({ ...pc, w: [c, c] })) : P.pieces;
}
/** Kalan kısım, yolun kendi yönünde parça dizisi */
function keptPieces(o, t, s) {
  const ps = widePieces(o.e, o.P);
  return s < 0 ? [...ps.slice(0, o.i), cutPiece(ps[o.i], 0, t)] : [cutPiece(ps[o.i], t, o.c.t1), ...ps.slice(o.i + 1)];
}
/** Tek nesnenin kırpılmış / uzatılmış hâli (tanıtıcısı ve yönü korunur); değişmiyorsa null */
function keptEntity(o, t, s) {
  if (!s) return null;
  const c = o.c, eps = 1e-12 * Math.max(1, spanOf(c));
  if (s < 0 ? (!o.poly || o.i === o.P.pieces.length - 1) && Math.abs(t - c.t1) < eps : !o.i && Math.abs(t - c.t0) < eps) return null;
  if (o.poly) return polyFromPieces(keptPieces(o, t, s), o.e);
  if (c.inf) { const x = infPiece(o.e, s < 0 ? c.t0 : t, s < 0 ? t : c.t1); return x && x.type === o.e.type ? keepHandle(x, o.e) : x; } // XLINE → RAY, RAY → LINE
  if (c.C) return keepHandle(c.C.make(s < 0 ? c.t0 : t, s < 0 ? t : c.t1), o.e);
  return pieceToEntity(cutPiece(o.P.pieces[0], s < 0 ? 0 : t, s < 0 ? t : c.t1), o.e);
}
function keepHandle(e, src) { if (src.handle != null) e.handle = src.handle; else delete e.handle; return e; }
function pieceToEntity(pc, base, z = 0) {
  const e = uprightClone(base);
  if (pc.k === 'L') {
    const { startPoint: a, endPoint: b } = base, z0 = a.z || 0, z1 = b.z || 0, D = [b.x - a.x, b.y - a.y], L2 = dot(D, D) || 1;
    const P = (q) => ({ x: q[0], y: q[1], z: z0 + ((z1 - z0) * dot([q[0] - a.x, q[1] - a.y], D)) / L2 });
    e.startPoint = P(pc.a); e.endPoint = P(pc.b); return e;
  }
  const s = pc.sw >= 0 ? pc.a0 : pc.a0 + pc.sw;
  return Object.assign(e, { center: { x: pc.c[0], y: pc.c[1], z: base.center ? elevationOf(base) : z }, radius: pc.r, startAngle: norm(s), endAngle: norm(s + Math.abs(pc.sw)), extrusionDirection: { x: 0, y: 0, z: 1 } });
}

// ---------------------------------------------------------------- FILLET / CHAMFER
/** Aynı polyline'da iki parça: arası kaldırılıp köşe konur. En çok bir parça arayla (yay ya da kısa kenar) ya da açık polyline'ın iki ucu */
function sameSpan(P, i, j) {
  const n = P.pieces.length;
  if (i === j) return null;
  if (i > j) [i, j] = [j, i];
  const gap = j - i, wrap = P.closed ? i + n - j : Infinity;
  if (gap <= 2 && gap <= wrap) return { a: i, b: j };
  if (wrap <= 2) return { a: j, b: i, around: true };
  return !P.closed && i === 0 && j === n - 1 ? { a: j, b: i, around: true } : null;
}
/** Bağlantı parçası komşu genişlikleri birleştirir */
const linkPieces = (a, b, link) => (link ? [a?.w || b?.w ? { ...link, w: [a?.w?.[1] || 0, b?.w?.[0] || 0] } : link] : []);

/**
 * FILLET / CHAMFER köşesi. e1 === e2: aynı polyline'ın iki parçası. p1, p2: seçim noktaları.
 * @param {{r?:number, d1?:number, d2?:number|((phi:number)=>number), chamfer?:boolean, trim?:boolean, props?:object}} o props: yeni yay/pahın özellikleri
 * @returns {{a?, b?, add?, joined?:boolean, error?:string}} a, b: değişen nesneler (null: aynı); add: yeni yay/pah;
 *   joined: iki nesne tek polyline (a) oldu, ikincisi silinir.
 *   error: 'segments' | 'closed' | 'parallel' | 'lines' | 'fit'
 */
export function cornerEntities(e1, p1, e2, p2, { r = 0, d1 = 0, d2 = 0, chamfer = false, trim = true, props = {} } = {}) {
  let o1 = pickCurve(e1, p1), o2 = pickCurve(e2, p2), swap = false;
  if (!o1 || !o2) return { error: 'fit' };
  if (chamfer && (o1.c.k !== 'L' || o2.c.k !== 'L')) return { error: 'lines' };
  const span = e1 === e2 ? o1.poly && sameSpan(o1.P, o1.i, o2.i) : null;
  if (e1 === e2) {
    if (!span) return { error: 'segments' };
    if (span.a !== o1.i) { [o1, o2] = [o2, o1]; swap = true; }
    o1.force = -1; o2.force = 1; // yol yönünde: önce a parçası biter, sonra b başlar
  } else if (trim && ((o1.poly && o1.closed) || (o2.poly && o2.closed))) return { error: 'closed' };
  const par = o1.c.k === 'L' && o2.c.k === 'L' && Math.abs(cross(o1.c.u, o2.c.u)) < 1e-9;
  const k = chamfer ? chamferCorner(o1, o2, (phi) => { const b = typeof d2 === 'function' ? d2(phi) : d2; return swap ? [b, d1] : [d1, b]; }) : par ? parallelCorner(o1, o2) : bestCorner(o1, o2, r);
  if (!k) return { error: par && !(o1.c.inf && o2.c.inf && !chamfer) ? 'parallel' : 'fit' };
  const link = chamfer ? (k.sharp ? null : { k: 'L', a: k.T1, b: k.T2 }) : k.sw ? { k: 'A', c: k.c, r: k.r ?? r, a0: angOf(k.c, k.T1), sw: k.sw } : null;
  const z = elevationOf(e1), P3 = (p) => ({ x: p[0], y: p[1], z }); // yeni yay/pah ilk nesnenin yükseltisinde
  const add = !link ? null : link.k === 'L' ? { type: 'LINE', ...props, startPoint: P3(k.T1), endPoint: P3(k.T2) } : pieceToEntity(link, { type: 'ARC', ...props }, z);
  if (!trim) return { a: null, b: null, add };
  if (span) {
    const ps = widePieces(e1, o1.P), A = cutPiece(ps[o1.i], 0, k.t1), Z = cutPiece(ps[o2.i], k.t2, o2.c.t1), L = linkPieces(A, Z, link);
    return { a: polyFromPieces(span.around ? [Z, ...ps.slice(o2.i + 1, o1.i), A, ...L] : [...ps.slice(0, o1.i), A, ...L, Z, ...ps.slice(o2.i + 1)], e1, span.around || o1.closed), b: null, add: null };
  }
  const open = (o) => !o.c.inf && (o.poly || o.c.k === 'L' || (o.c.k === 'A' && !o.closed)); // XLINE / RAY polyline'a katılmaz
  if ((o1.poly || o2.poly) && open(o1) && open(o2)) {
    // çizgi/yay polyline'a katılır, polyline'ın sabit genişliğini alır
    const main = o1.poly ? o1 : o2, cw = o1.poly && o2.poly ? 0 : main.e.constantWidth || main.e.startWidth || 0;
    const side = (o, t, s) => { const ps = keptPieces(o, t, s); return o.poly || !cw ? ps : ps.map((pc) => ({ ...pc, w: [cw, cw] })); };
    let A = side(o1, k.t1, k.s1), B = side(o2, k.t2, k.s2);
    if (k.s1 > 0) A = reversePieces(A);
    if (k.s2 < 0) B = reversePieces(B);
    const all = [...A, ...linkPieces(A.at(-1), B[0], link), ...B];
    return { a: polyFromPieces((main === o1 ? k.s1 > 0 : k.s2 < 0) ? reversePieces(all) : all, main.e), b: null, add: null, joined: true }; // polyline'ın yönü korunur
  }
  return { a: keptEntity(o1, k.t1, k.s1), b: keptEntity(o2, k.t2, k.s2), add };
}

/** FILLET Polyline: birbirine yaklaşan iki doğru arasındaki yaylar kaldırılır, doğrular kesişime uzar → {e, n} (AutoCAD) */
export function sharpenArcs(e0) {
  const e = clone(e0), v = (e.vertices || []).filter((q) => !(q.flag & 16)), closed = (e.flag & 1) === 1;
  let n = 0;
  for (let i = 0; i < v.length && v.length > 3; i++) {
    const m = v.length, at = (k) => v[((k % m) + m) % m];
    if (!(Math.abs(at(i).bulge || 0) > 1e-12) || (!closed && (i < 1 || i > m - 3))) continue;
    const [p, a, b, q] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    if (Math.abs(p.bulge || 0) > 1e-12 || Math.abs(b.bulge || 0) > 1e-12) continue;
    const L1 = pieceCarrier({ k: 'L', a: [p.x, p.y], b: [a.x, a.y] }), L2 = pieceCarrier({ k: 'L', a: [b.x, b.y], b: [q.x, q.y] }), [X] = xLL(L1, L2);
    if (!X || L1.at(X) < L1.t1 - 1e-9 || L2.at(X) > 1e-9) continue; // yaya doğru yaklaşmıyorlar
    b.x = X[0]; b.y = X[1]; v.splice(i, 1); n++; i--;
  }
  if (n) { e.vertices = v; e.type = 'LWPOLYLINE'; e.flag = (e.flag || 0) & ~6; }
  return { e, n };
}

// ---------------------------------------------------------------- LENGTHEN
const GL = [[0, 128 / 225], [0.5384693101056831, 0.47862867049936647], [-0.5384693101056831, 0.47862867049936647], [0.906179845938664, 0.23692688505618908], [-0.906179845938664, 0.23692688505618908]];
/** Taşıyıcının [a, b] arası yay uzunluğu (Gauss–Legendre; spline düğümlerinde bölünür) */
function arcLength(c, a, b) {
  if (a === b) return 0;
  const lo = Math.min(a, b), hi = Math.max(a, b), cut = [lo, ...[...new Set(c.knots)].filter((x) => x > lo && x < hi).sort((x, y) => x - y), hi], full = c.t1 - c.t0;
  const rule = (x, y) => { let s = 0; for (const [u, w] of GL) { const d = c.d((x + y) / 2 + ((y - x) / 2) * u); s += (w * (y - x) * Math.hypot(d[0], d[1])) / 2; } return s; };
  // keskin dönüşte (|C′| ≈ 0) aralık ikiye bölünerek sıklaşır (toplam bölme sınırlı: yakınsamayan eğride komut donmaz)
  let budget = 20000;
  const refine = (x, y, s, k) => { const m = (x + y) / 2, a1 = rule(x, m), b1 = rule(m, y); return k <= 0 || budget-- <= 0 || Math.abs(a1 + b1 - s) <= 1e-9 * (a1 + b1) + 1e-13 ? a1 + b1 : refine(x, m, a1, k - 1) + refine(m, y, b1, k - 1); };
  let L = 0;
  for (let i = 0; i + 1 < cut.length; i++) {
    const n = Math.max(3, Math.ceil((24 * (cut[i + 1] - cut[i])) / full)), h = (cut[i + 1] - cut[i]) / n;
    for (let j = 0; j < n; j++) { const x = cut[i] + h * j; L += refine(x, x + h, rule(x, x + h), 16); }
  }
  return L;
}
/** a'dan dir (±1) yönünde L uzunluğundaki parametre; [lo, hi] dışına çıkıyorsa null */
function paramAt(c, a, dir, L, lo, hi) {
  const far = dir > 0 ? hi : lo;
  if (arcLength(c, a, far) < L) return null;
  let pt = a, pl = 0; // son hesaplanan nokta: yalnız aradaki fark yeniden toplanır
  const len = (q) => { pl += (dir * (q - pt) >= 0 ? 1 : -1) * arcLength(c, pt, q); pt = q; return pl; };
  let x = a, y = far; // ikiye bölmeyle korunan Newton
  let t = (x + y) / 2;
  for (let k = 0; k < 100; k++) {
    const f = len(t) - L;
    if (Math.abs(f) < 1e-12 * Math.max(1, L)) break;
    if (f > 0) y = t; else x = t;
    const d = c.d(t), n = t - (dir * f) / (Math.hypot(d[0], d[1]) || 1);
    t = n > Math.min(x, y) && n < Math.max(x, y) ? n : (x + y) / 2;
    if (Math.abs(y - x) < 1e-15 * Math.max(1, Math.abs(t))) break;
  }
  return t;
}
/** Açık yolun toplam uzunluğu ve seçime (yol boyunca) yakın ucu: {L, end, P, len} | {L, end, c}; kapalıysa null */
function openPath(e, p) {
  const P = piecesOf(e);
  if (P) {
    if (P.closed || !P.pieces.length) return null;
    const len = P.pieces.map(pieceLen), L = len.reduce((a, b) => a + b, 0);
    let best = null, acc = 0;
    P.pieces.forEach((pc, i) => { const r = nearestOnPiece(pc, p[0], p[1]); if (!best || r.d < best.d) best = { d: r.d, s: acc + r.u * len[i] }; acc += len[i]; });
    return L > 0 ? { P, len, L, end: best.s >= L / 2 } : null;
  }
  const c = curveCarrier(e);
  if (!c || c.closed) return null;
  const L = arcLength(c, c.t0, c.t1);
  return { c, L, end: arcLength(c, c.t0, nearestParam(c.C, p[0], p[1]).t) >= L / 2 };
}
/** ELLIPSE / SPLINE uzunluğu (kapalı olanlar dahil); öteki türlerde null */
export function curveLength(e) { const c = curveCarrier(e); return c && arcLength(c, c.t0, c.t1); }
/** Nesne boyunca kesin konum (DIVIDE, MEASURE): {L, closed, at(s) → {x, y, angle}} — yay, elips ve spline kirişe değil eğriye göre; tanınmayan türde null */
export function alongPath(e) {
  const P = piecesOf(e);
  if (P) {
    const len = P.pieces.map(pieceLen), L = len.reduce((a, b) => a + b, 0);
    if (!(L > 0)) return null;
    const cum = [0]; for (const l of len) cum.push(cum.at(-1) + l);
    return { L, closed: P.closed, at(s) {
      let i = 0, j = len.length - 1;
      while (i < j) { const m = (i + j) >> 1; if (cum[m + 1] >= s - 1e-12 * L) j = m; else i = m + 1; }
      const pc = P.pieces[i], u = len[i] ? Math.max(0, Math.min(1, (s - cum[i]) / len[i])) : 0;
      if (pc.k === 'L') return { x: pc.a[0] + (pc.b[0] - pc.a[0]) * u, y: pc.a[1] + (pc.b[1] - pc.a[1]) * u, angle: Math.atan2(pc.b[1] - pc.a[1], pc.b[0] - pc.a[0]) };
      const a = pc.a0 + pc.sw * u, k = Math.sign(pc.sw);
      return { x: pc.c[0] + pc.r * Math.cos(a), y: pc.c[1] + pc.r * Math.sin(a), angle: Math.atan2(k * Math.cos(a), -k * Math.sin(a)) };
    } };
  }
  const c = curveCarrier(e);
  if (!c) return null;
  const N = 256, T = Array.from({ length: N + 1 }, (_, i) => (i === N ? c.t1 : c.t0 + ((c.t1 - c.t0) * i) / N)), cum = [0];
  for (let i = 0; i < N; i++) cum.push(cum[i] + arcLength(c, T[i], T[i + 1]));
  const L = cum[N];
  return L > 0 ? { L, closed: !!c.closed, at(s) {
    let i = 0, j = N - 1;
    while (i < j) { const m = (i + j) >> 1; if (cum[m + 1] >= s) j = m; else i = m + 1; }
    const t = paramAt(c, T[i], 1, Math.max(0, s - cum[i]), T[i], T[i + 1]) ?? T[i + 1], p = c.C.ev(t), d = c.d(t);
    return { x: p[0], y: p[1], angle: Math.atan2(d[1], d[0]) };
  } } : null;
}
/** Uç parçası değişen nesne (polyline'da öteki parçalar aynen kalır) */
function withPiece(e, P, i, pc) {
  return P.poly ? polyFromPieces(widePieces(e, P).map((q, k) => (k === i ? { ...pc, w: q.w } : q)), e) : pieceToEntity(pc, e);
}
/**
 * LENGTHEN: seçime yakın uç d kadar uzar (d < 0: kısalır). Çizgi, yay, elips yayı, açık polyline (yay ucu dahil; kısaltma
 * birden çok parçayı aşabilir) ve açık spline (yalnız kısalır). Olanaksızsa null
 */
export function lengthenBy(e, d, p) {
  const o = openPath(e, p);
  if (!o || !(o.L + d > 1e-9 * Math.max(1, o.L))) return null;
  if (Math.abs(d) < 1e-14) return clone(e);
  const { end } = o;
  if (o.P) {
    const { P, len } = o, N = P.pieces.length, step = end ? -1 : 1;
    let i = end ? N - 1 : 0;
    if (d < 0) {
      let rest = -d; while (rest >= len[i]) { rest -= len[i]; i += step; }
      const u = rest / len[i], out = end ? subEntity(e, P, 0, i + 1 - u) : subEntity(e, P, i + u, N);
      return out && keepHandle(out, e);
    }
    while (!(len[i] > 1e-12)) i += step;
    const pc = P.pieces[i], c = pieceCarrier(pc), k = pc.k === 'L' ? d : d / pc.r;
    if (pc.k === 'A' && c.t1 + k >= TAU - 1e-9) return null;
    return withPiece(e, P, i, end ? cutPiece(pc, 0, c.t1 + k) : cutPiece(pc, -k, c.t1));
  }
  const { c } = o;
  if (d > 0 && !c.period) return null; // spline uzatılmaz
  const from = end ? c.t1 : c.t0, dir = d > 0 === end ? 1 : -1, room = d > 0 ? TAU - (c.t1 - c.t0) - 1e-9 : c.t1 - c.t0;
  const t = paramAt(c, from, dir, Math.abs(d), from - room, from + room);
  return t == null ? null : keepHandle(end ? c.C.make(c.t0, t) : c.C.make(t, c.t1), e);
}
/** mode: 'delta' | 'percent' | 'total' */
export function lengthenCurve(e, mode, v, p) {
  const L = openPath(e, p)?.L;
  return L == null ? null : lengthenBy(e, (mode === 'delta' ? v : mode === 'percent' ? L * (v / 100 - 1) : v - L), p);
}
/** LENGTHEN Dinamik: seçime yakın uç, q'nun uç parçası üzerindeki izdüşümüne gider */
export function lengthenTo(e, p, q) {
  const o = openPath(e, p);
  if (!o) return null;
  const { end } = o, i = end && o.P ? o.P.pieces.length - 1 : 0, c = o.P ? pieceCarrier(o.P.pieces[i]) : o.c;
  let t = o.P ? c.at(q) : nearestParam(c.period ? { ev: c.ev, t0: c.t0, t1: c.t0 + TAU } : c.C, q[0], q[1]).t;
  if (c.period && !end) t = c.t1 - norm(c.t1 - t);
  const [a, b] = end ? [c.t0, t] : [t, c.t1], span = c.t1 - c.t0;
  if (!(b - a > 1e-9 * Math.max(1e-3, span)) || (c.period && b - a >= TAU - 1e-9)) return null;
  return o.P ? withPiece(e, o.P, i, cutPiece(o.P.pieces[i], a, b)) : keepHandle(c.C.make(a, b), e);
}

// ---------------------------------------------------------------- BLEND
export const BLEND_TYPES = ['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE'];
/** Açık eğrinin seçime yakın ucu: {P, T: dışa bakan birim teğet, K: eğrilik vektörü κN} | null */
export function endInfo(e, p) {
  const o = openPath(e, p);
  if (!o) return null;
  const { end } = o, c = o.P ? pieceCarrier(o.P.pieces[end ? o.P.pieces.length - 1 : 0]) : o.c, t = end ? c.t1 : c.t0, s = end ? 1 : -1, d = c.d(t), v = Math.hypot(d[0], d[1]);
  if (!(v > 0)) return null;
  const T = mulV(d, s / v), P = c.ev(t);
  if (c.k === 'L') return { P, T, K: [0, 0] };
  if (c.k === 'A') return { P, T, K: mulV(sub(c.c, P), 1 / (c.r * c.r)) };
  // κN = (C″ − (C″·T)T) / |C′|²; elipste C″ = merkez − C
  let a;
  if (c.k === 'E') a = sub([e.center.x, e.center.y], P);
  else { const h = ((c.t1 - c.t0) * 1e-3) * -s, D = [0, 1, 2].map((k) => c.d(t + k * h)); a = [0, 1].map((i) => (-3 * D[0][i] + 4 * D[1][i] - D[2][i]) / (2 * h)); }
  const g = dot(a, T);
  return { P, T, K: [0, 1].map((i) => (a[i] - g * T[i]) / (v * v)) };
}
/**
 * İki eğrinin seçime yakın uçlarını birleştiren SPLINE. smooth: eğrilik de sürekli (5. derece), yoksa teğet sürekli (3. derece).
 * Kol uzunluğu simetrik uçlarda çember yayına çok yakın eğri verir: h = 2d / (3(1 + cos θ))
 */
export function blendSpline(e1, p1, e2, p2, { smooth = false, props = {} } = {}) {
  const a = endInfo(e1, p1), b = endInfo(e2, p2), d = a && b ? dist(a.P, b.P) : 0;
  if (!(d > 1e-9)) return null;
  const u = unit(sub(b.P, a.P)), cs = Math.max(-0.5, (dot(a.T, u) - dot(b.T, u)) / 2), h = ((2 * d) / (3 * (1 + cs))) * (smooth ? 0.6 : 1);
  const H = (X) => along(X.P, X.T, h), H2 = (X) => along(along(X.P, X.T, 2 * h), X.K, 1.25 * h * h); // C″(0) = 20(P2 − 2P1 + P0), |C′(0)| = 5h
  const P = smooth ? [a.P, H(a), H2(a), H2(b), H(b), b.P] : [a.P, H(a), H(b), b.P], n = P.length;
  return { type: 'SPLINE', ...props, flag: 8, degree: n - 1, knots: [...Array(n).fill(0), ...Array(n).fill(1)], controlPoints: P.map(([x, y]) => ({ x, y, z: 0 })), weights: P.map(() => 1), fitPoints: [], numberOfFitPoints: 0 };
}
