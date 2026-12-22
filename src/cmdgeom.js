// Ü1.10 — Komut seçeneklerinin saf geometrisi (DOM yok): polyline yayları (bulge), TTR daire, kesin kübik spline,
// PEDIT Fit/Spline/Decurve, paralel çizgi yuvarlatma, tek nokta kopma, eşdoğrusal/eşmerkezli birleştirme, LENGTHEN açı.
import { piecesOf, nearestOnPiece, subEntity, filletCurves, filletLines, joinEntities } from './modify.js';
import { curveOf, nearestParam } from './curves.js';
import { splinePts } from './geometry.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
export const norm = (a) => ((a % TAU) + TAU) % TAU;
/** (−π, π] */
export const normPi = (a) => { const x = norm(a); return x > Math.PI ? x - TAU : x; };
export const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const polar = (p, a, d) => [p[0] + d * Math.cos(a), p[1] + d * Math.sin(a)];
export const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const rotAbout = (p, c, a) => { const x = p[0] - c[0], y = p[1] - c[1], k = Math.cos(a), s = Math.sin(a); return [c[0] + x * k - y * s, c[1] + x * s + y * k]; };
export { rotAbout };

// ---------------------------------------------------------------- bulge yayları
/** a'da dir doğrultusuna teğet, b'de biten yayın bulge'ı (b doğrultu üzerindeyse 0) */
export function tangentBulge(a, dir, b) { const h = normPi(ang(a, b) - dir); return Math.abs(h) < 1e-12 ? 0 : Math.tan(h / 2); }
/** Bulge parçasının başlangıç / bitiş teğet açıları */
export const startDir = (a, b, bulge) => ang(a, b) - 2 * Math.atan(bulge || 0);
export const endDir = (a, b, bulge) => ang(a, b) + 2 * Math.atan(bulge || 0);
/** Aynı uçlarla öteki yöndeki yay (Ctrl ile yön değiştirme) */
export const flipBulge = (b) => (b ? -1 / b : 0);
/** a → m → b yayının bulge'ı; doğrusalsa null */
export function bulge3(a, m, b) {
  const cr = (m[0] - a[0]) * (b[1] - a[1]) - (m[1] - a[1]) * (b[0] - a[0]);
  if (Math.abs(cr) < 1e-12 * Math.max(1, dist(a, b) ** 2)) return null;
  const v = Math.abs(normPi(ang(m, a) - ang(m, b))); // çevre açı
  return Math.tan((Math.PI - v) / 2) * (cr > 0 ? 1 : -1);
}
/** Merkez c: a'dan, c → p doğrultusuna saat yönünün tersine (cw: saat yönünde). {q, b} */
export function centerArc(a, c, p, cw = false) {
  const r = dist(c, a), a0 = ang(c, a), a1 = ang(c, p);
  const sw = cw ? -norm(a0 - a1) : norm(a1 - a0);
  if (!(r > 0) || Math.abs(sw) < 1e-12) return null;
  return { q: polar(c, a1, r), b: Math.tan(sw / 4) };
}

/**
 * Yay (ARC) varlığı: iki uç ve bulge → {c, r, a0, a1} (saat yönünün tersine a0 → a1)
 */
export function arcFromBulge(a, b, bulge) {
  const L = dist(a, b);
  if (!bulge || !(L > 0)) return null;
  const th = 4 * Math.atan(bulge), r = L / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
  const c = [(a[0] + b[0]) / 2 - (h * (b[1] - a[1])) / L, (a[1] + b[1]) / 2 + (h * (b[0] - a[0])) / L];
  const s = ang(c, a), e = ang(c, b);
  return { c, r: Math.abs(r), a0: bulge > 0 ? s : e, a1: bulge > 0 ? e : s };
}

// ---------------------------------------------------------------- nesne parçası
/** Tıklanan noktaya en yakın parça: {i, pc, u, d} */
export function nearestPiece(e, p) {
  const P = piecesOf(e);
  if (!P) return null;
  let best = null;
  P.pieces.forEach((pc, i) => { const r = nearestOnPiece(pc, p[0], p[1]); if (!best || r.d < best.d) best = { i, pc, u: r.u, d: r.d, P }; });
  return best;
}
/** Parça → LINE / ARC / CIRCLE varlığı (polyline parçasına TTR, açıortay, XLINE Ötele uygulayabilmek için) */
export function pieceEntity(e, p) {
  if (e.type === 'LINE' || e.type === 'ARC' || e.type === 'CIRCLE') return e;
  const n = nearestPiece(e, p);
  if (!n) return null;
  const { pc } = n;
  if (pc.k === 'L') return { type: 'LINE', layer: e.layer, startPoint: { x: pc.a[0], y: pc.a[1], z: 0 }, endPoint: { x: pc.b[0], y: pc.b[1], z: 0 } };
  const s = pc.sw >= 0 ? pc.a0 : pc.a0 + pc.sw;
  return { type: 'ARC', layer: e.layer, center: { x: pc.c[0], y: pc.c[1], z: 0 }, radius: pc.r, startAngle: norm(s), endAngle: norm(s + Math.abs(pc.sw)) };
}
/** Teğet teğet yarıçap: iki nesneye teğet, teğet noktaları seçim noktalarına en yakın daire. {c, r} | null */
export function ttrCircle(e1, p1, e2, p2, r) {
  const a = pieceEntity(e1, p1), b = pieceEntity(e2, p2);
  if (!a || !b) return null;
  const f = filletCurves(a, p1, b, p2, r);
  return f ? { c: [f.center[0], f.center[1]], r, t1: f.t1, t2: f.t2 } : null;
}

// ---------------------------------------------------------------- FILLET / CHAMFER
const seg = (e) => [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]];
/** Paralel iki çizgi: çapı aradaki uzaklık olan yarım daire. İlk çizginin seçime yakın ucundan başlar; ikinci çizgi o hizaya kırpılır/uzar. */
export function filletParallel(e1, p1, e2, p2, trim = true) {
  const [a1, b1] = seg(e1), [a2, b2] = seg(e2);
  const L = dist(a1, b1);
  if (!(L > 0) || !(dist(a2, b2) > 0)) return null;
  const u = [(b1[0] - a1[0]) / L, (b1[1] - a1[1]) / L];
  const w = [b2[0] - a2[0], b2[1] - a2[1]];
  if (Math.abs(u[0] * w[1] - u[1] * w[0]) > 1e-9 * Math.hypot(...w)) return null; // paralel değil
  const h = (a2[0] - a1[0]) * -u[1] + (a2[1] - a1[1]) * u[0]; // işaretli uzaklık
  if (Math.abs(h) < 1e-12) return null;
  const nearEnd = dist(p1, b1) <= dist(p1, a1);
  const E = nearEnd ? b1 : a1, out = nearEnd ? 1 : -1; // yay ilk çizginin dışına bakar
  const Q = [E[0] - u[1] * h, E[1] + u[0] * h];
  const c = mid(E, Q), r = Math.abs(h) / 2;
  const [s, t] = Math.sign(h) * out > 0 ? [E, Q] : [Q, E];
  const arc = { type: 'ARC', layer: e1.layer, colorIndex: e1.colorIndex ?? 256, center: { x: c[0], y: c[1], z: 0 }, radius: r, startAngle: norm(ang(c, s)), endAngle: norm(ang(c, t)), extrusionDirection: { x: 0, y: 0, z: 1 } };
  if (!trim) return { lines: null, arc };
  // ikinci çizgi: iç taraftaki uç korunur, öteki uç Q olur
  const s2 = (p) => ((p[0] - Q[0]) * u[0] + (p[1] - Q[1]) * u[1]) * out;
  const keep = s2(a2) <= s2(b2) ? a2 : b2;
  const n2 = clone(e2); delete n2.handle;
  n2.startPoint = { x: keep[0], y: keep[1], z: 0 }; n2.endPoint = { x: Q[0], y: Q[1], z: 0 };
  return { lines: [clone(e1), n2], arc };
}
/** PAH uzunluk + açı yöntemi: ikinci mesafe (aradaki açı φ, pah açısı A derece); olanaksızsa null */
export function chamferD2(e1, p1, e2, p2, len, deg) {
  const b = filletLines(e1, p1, e2, p2, 0);
  if (!b) return null;
  const [n1, n2] = b.lines, X = [n1.startPoint.x, n1.startPoint.y];
  const phi = Math.abs(normPi(ang(X, [n1.endPoint.x, n1.endPoint.y]) - ang(X, [n2.endPoint.x, n2.endPoint.y])));
  const A = (deg * Math.PI) / 180, third = Math.PI - A - phi;
  if (!(A >= 0) || third <= 1e-9) return null;
  return (len * Math.sin(A)) / Math.sin(third);
}

// ---------------------------------------------------------------- SPLINE
/** Üç köşegenli çözüm (Thomas); d: [[x,y]…] */
function thomas(a, b, c, d) {
  const n = b.length, cp = new Array(n), dp = new Array(n);
  cp[0] = c[0] / b[0]; dp[0] = [d[0][0] / b[0], d[0][1] / b[0]];
  for (let i = 1; i < n; i++) {
    const m = b[i] - a[i] * cp[i - 1];
    cp[i] = c[i] / m; dp[i] = [(d[i][0] - a[i] * dp[i - 1][0]) / m, (d[i][1] - a[i] * dp[i - 1][1]) / m];
  }
  for (let i = n - 2; i >= 0; i--) dp[i] = [dp[i][0] - cp[i] * dp[i + 1][0], dp[i][1] - cp[i] * dp[i + 1][1]];
  return dp;
}
/** Düğüm parametreleri: 0 kiriş, 1 merkezcil (karekök), 2 eşit */
export function fitParams(P, knots = 0) {
  const u = [0];
  for (let i = 1; i < P.length; i++) { const d = dist(P[i - 1], P[i]); u.push(u[i - 1] + (knots === 2 ? 1 : knots === 1 ? Math.sqrt(d) : d)); }
  return u;
}
/**
 * Uydurma noktalarından geçen C2 sürekli kübik spline → {controlPoints, knots, degree}. t0/t1: birim uç teğetleri
 * (yoksa doğal uç: ikinci türev 0). closed: periyodik (uçlarda da C2).
 */
export function fitSpline(points, { knots = 0, t0 = null, t1 = null, closed = false } = {}) {
  let P = points.filter((p, i) => !i || dist(p, points[i - 1]) > 1e-12).map((p) => [p[0], p[1]]);
  if (closed && P.length > 2 && dist(P[0], P[P.length - 1]) > 1e-12) P = [...P, P[0]];
  const n = P.length;
  if (n < 2) return null;
  const u = fitParams(P, knots), h = [];
  for (let i = 0; i < n - 1; i++) h.push(u[i + 1] - u[i]);
  const slope = (i) => [(P[i + 1][0] - P[i][0]) / h[i], (P[i + 1][1] - P[i][1]) / h[i]];
  let D;
  const inner = (i, j) => { const s0 = slope(j), s1 = slope(i); return [3 * (h[i] * s0[0] + h[j] * s1[0]), 3 * (h[i] * s0[1] + h[j] * s1[1])]; };
  if (closed && n > 3) {
    // çevrimsel sistem (Sherman–Morrison): bilinmeyen D0 … D(n−2)
    const m = n - 1, a = [], b = [], c = [], d = [];
    for (let i = 0; i < m; i++) { const j = (i - 1 + m) % m; a.push(h[i]); b.push(2 * (h[i] + h[j])); c.push(h[j]); d.push(inner(i, j)); }
    const g = -b[0], al = c[m - 1], be = a[0];
    const bb = [...b]; bb[0] -= g; bb[m - 1] -= (al * be) / g;
    const x = thomas(a, bb, c, d), U = d.map((_, i) => (i === 0 ? [g, 0] : i === m - 1 ? [al, 0] : [0, 0]));
    const z = thomas(a, bb, c, U);
    const den = 1 + z[0][0] + (be * z[m - 1][0]) / g;
    const fx = (x[0][0] + (be * x[m - 1][0]) / g) / den, fy = (x[0][1] + (be * x[m - 1][1]) / g) / den;
    D = x.map((v, i) => [v[0] - fx * z[i][0], v[1] - fy * z[i][0]]);
    D.push(D[0]);
  } else {
    const a = [0], b = [], c = [], d = [];
    if (t0) { b.push(1); c.push(0); d.push([t0[0], t0[1]]); } else { b.push(2); c.push(1); const s = slope(0); d.push([3 * s[0], 3 * s[1]]); }
    for (let i = 1; i < n - 1; i++) { a.push(h[i]); b.push(2 * (h[i] + h[i - 1])); c.push(h[i - 1]); d.push(inner(i, i - 1)); }
    if (t1) { a.push(0); b.push(1); d.push([t1[0], t1[1]]); } else { a.push(1); b.push(2); const s = slope(n - 2); d.push([3 * s[0], 3 * s[1]]); }
    c.push(0);
    // birim teğetler parametre hızına ölçeklenir (kiriş parametresinde hız ≈ 1)
    if (t0) { const k = dist(P[0], P[1]) / h[0]; d[0] = [d[0][0] * k, d[0][1] * k]; }
    if (t1) { const k = dist(P[n - 2], P[n - 1]) / h[n - 2]; d[n - 1] = [d[n - 1][0] * k, d[n - 1][1] * k]; }
    D = thomas(a, b, c, d);
  }
  // Bezier parçaları → B-spline kontrol noktaları (polar biçim / blossom)
  const bez = (i) => [P[i], [P[i][0] + (D[i][0] * h[i]) / 3, P[i][1] + (D[i][1] * h[i]) / 3], [P[i + 1][0] - (D[i + 1][0] * h[i]) / 3, P[i + 1][1] - (D[i + 1][1] * h[i]) / 3], P[i + 1]];
  const K = [u[0], u[0], u[0], u[0], ...u.slice(1, -1), u[n - 1], u[n - 1], u[n - 1], u[n - 1]];
  const ctrl = [];
  for (let j = 0; j < n + 2; j++) {
    const i = Math.max(0, Math.min(n - 2, j - 2));
    let q = bez(i);
    for (const v of [K[j + 1], K[j + 2], K[j + 3]]) { const s = (v - u[i]) / h[i]; q = q.slice(1).map((r, k) => [(1 - s) * q[k][0] + s * r[0], (1 - s) * q[k][1] + s * r[1]]); }
    ctrl.push({ x: q[0][0], y: q[0][1], z: 0 });
  }
  return { controlPoints: ctrl, knots: K, degree: 3 };
}
/** Uydurma toleransı: eğri tüm noktalardan en çok tol uzakta kalacak biçimde gereksiz ara noktalar atılır */
export function fitWithTolerance(points, tol, opts = {}) {
  if (!(tol > 0) || points.length < 3) return points;
  let keep = points.map((p, i) => i);
  const within = (idx) => {
    const S = fitSpline(idx.map((i) => points[i]), opts);
    if (!S) return false;
    const C = curveOf({ type: 'SPLINE', flag: 8, ...S });
    return points.every((p) => nearestParam(C, p[0], p[1], 120).d <= tol);
  };
  for (let i = 1; i < points.length - 1; i++) { const t = keep.filter((k) => k !== i); if (within(t)) keep = t; }
  return keep.map((i) => points[i]);
}
/** Kontrol noktalarından spline (CV yöntemi). closed: periyodik, düğümler eşit */
export function cvSpline(points, degree = 3, closed = false) {
  const d = Math.max(1, Math.min(degree, points.length - 1));
  let P = points.map((p) => ({ x: p[0], y: p[1], z: 0 }));
  let knots;
  if (closed && P.length > 2) {
    P = [...P, ...P.slice(0, d).map((p) => ({ ...p }))];
    knots = Array.from({ length: P.length + d + 1 }, (_, i) => i);
  } else { const n = P.length; knots = Array.from({ length: n + d + 1 }, (_, i) => (i <= d ? 0 : i >= n ? n - d : i - d)); }
  return { controlPoints: P, knots, degree: d };
}

// ---------------------------------------------------------------- PEDIT Fit / Spline / Decurve (POLYLINE2D bayrakları)
// Köşe bayrakları AutoCAD VERTEX 70 ile aynı: 1 eğri uydurma köşesi, 8 spline köşesi, 16 spline kontrol (çerçeve) köşesi.
// Çerçeve köşeleri e.vertices içinde kalır: taşıma/döndürme onları da dönüştürür, çizim ve hesaplar 16 bayraklıları atlar.
const V = (v, extra = {}) => ({ x: v.x, y: v.y, bulge: 0, ...(v.startWidth || v.endWidth ? { startWidth: v.startWidth || 0, endWidth: v.endWidth || 0 } : {}), ...(v._tan != null ? { _tan: v._tan } : {}), ...extra });
/** Özgün köşeler: çerçeve varsa o, yoksa eğri uydurma köşeleri dışındakiler */
export function frameVertices(e) {
  const v = e.vertices || [];
  const f = v.filter((q) => q.flag & 16);
  if (f.length) return f.map((q) => V(q));
  return v.filter((q) => !(q.flag & (1 | 8))).map((q) => V(q));
}
const isClosed = (e) => (e.flag & 1) === 1;
const polyBase = (e) => { const x = clone(e); delete x.handle; return x; };
/** Düzleştir: uydurma/spline köşeleri atılır, tüm parçalar doğru olur */
export function decurvePoly(e) { return { ...polyBase(e), type: 'LWPOLYLINE', flag: e.flag & ~(2 | 4), vertices: frameVertices(e) }; }
/** İki noktada teğeti verilen çift yay: {j, b0, b1} */
export function biarc(p0, a0, p1, a1) {
  const v = [p1[0] - p0[0], p1[1] - p0[1]], vv = v[0] ** 2 + v[1] ** 2;
  const T0 = [Math.cos(a0), Math.sin(a0)], T1 = [Math.cos(a1), Math.sin(a1)];
  const a = 2 * (1 - (T0[0] * T1[0] + T0[1] * T1[1])), b = 2 * (v[0] * (T0[0] + T1[0]) + v[1] * (T0[1] + T1[1]));
  let d;
  if (Math.abs(a) < 1e-12) d = Math.abs(b) < 1e-12 * vv ? Math.sqrt(vv) / 2 : vv / b;
  else d = (-b + Math.sqrt(b * b + 4 * a * vv)) / (2 * a);
  if (!(d > 0) || !Number.isFinite(d)) d = Math.sqrt(vv) / 2;
  const j = [(p0[0] + d * T0[0] + p1[0] - d * T1[0]) / 2, (p0[1] + d * T0[1] + p1[1] - d * T1[1]) / 2];
  return { j, b0: tangentBulge(p0, a0, j), b1: Math.tan(normPi(a1 - ang(j, p1)) / 2) };
}
/** Eğri uydur (Fit): her köşeden geçen teğet sürekli yay çiftleri. Teğet: komşu üç noktanın çemberi ya da köşe teğeti (_tan) */
export function fitCurvePoly(e) {
  const v = frameVertices(e), closed = isClosed(e), n = v.length;
  if (n < 3) return null;
  const P = v.map((q) => [q.x, q.y]);
  const tan = P.map((p, i) => {
    if (v[i]._tan != null) return v[i]._tan;
    if (!closed && (i === 0 || i === n - 1)) return null;
    const a = P[(i - 1 + n) % n], b = P[(i + 1) % n], B = bulge3(a, p, b);
    if (B == null) return ang(a, b);
    // a → p → b yayının p'deki teğeti: a–p kirişi ile a–b yayının p–b payından
    const half = 2 * Math.atan(B), total = half * 2; // toplam süpürme
    const c1 = dist(a, p), c2 = dist(p, b), r = Math.abs(dist(a, b) / (2 * Math.sin(half)));
    const s1 = 2 * Math.asin(Math.min(1, c1 / (2 * r))), s2 = 2 * Math.asin(Math.min(1, c2 / (2 * r)));
    const w = Math.abs(total) - (s1 + s2) > 1e-6 ? (c1 > c2 ? TAU - s1 : s1) : s1; // büyük yay
    return ang(a, p) + (Math.sign(B) * w) / 2;
  });
  if (!closed) {
    if (tan[0] == null) tan[0] = 2 * ang(P[0], P[1]) - tan[1];
    if (tan[n - 1] == null) tan[n - 1] = 2 * ang(P[n - 2], P[n - 1]) - tan[n - 2];
  }
  const out = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const k = (i + 1) % n, B = biarc(P[i], tan[i], P[k], tan[k]);
    out.push({ ...v[i], bulge: B.b0 }, { x: B.j[0], y: B.j[1], bulge: B.b1, flag: 1, ...(v[i].startWidth || v[i].endWidth ? { startWidth: v[i].endWidth, endWidth: v[i].endWidth } : {}) });
  }
  if (!closed) out.push({ ...v[n - 1] });
  return { ...polyBase(e), type: 'POLYLINE2D', flag: (e.flag & ~4) | 2, vertices: out };
}
/** B-spline noktası (de Boor) */
function deBoor(P, U, d, u) {
  let k = d; while (k < P.length - 1 && u >= U[k + 1]) k++;
  const q = []; for (let j = 0; j <= d; j++) q.push(P[k - d + j]);
  for (let r = 1; r <= d; r++) for (let j = d; j >= r; j--) { const i = k - d + j, w = U[i + d + 1 - r] - U[i], a = w ? (u - U[i]) / w : 0; q[j] = [(1 - a) * q[j - 1][0] + a * q[j][0], (1 - a) * q[j - 1][1] + a * q[j][1]]; }
  return q[d];
}
/** Spline (PEDIT): köşeler B-spline kontrol noktasıdır; eğri SPLINESEGS × kontrol parçası kadar doğruyla çizilir */
export function splinePoly(e, { type = 6, segs = 8 } = {}) {
  const v = frameVertices(e), closed = isClosed(e);
  if (v.length < 3) return null;
  const S = cvSpline(v.map((q) => [q.x, q.y]), type === 5 ? 2 : 3, closed);
  const P = S.controlPoints.map((p) => [p.x, p.y]), d = S.degree, u0 = S.knots[d], u1 = S.knots[P.length];
  const n = Math.max(1, segs) * (closed ? v.length : v.length - 1), curve = [];
  for (let i = 0; i <= (closed ? n - 1 : n); i++) { const q = i === n ? (closed ? P[0] : P[P.length - 1]) : deBoor(P, S.knots, d, u0 + ((u1 - u0) * i) / n); curve.push({ x: q[0], y: q[1], bulge: 0, flag: 8 }); }
  return { ...polyBase(e), type: 'POLYLINE2D', flag: (e.flag & ~2) | 4, vertices: [...curve, ...v.map((q) => ({ ...q, flag: 16 }))] };
}
/** Spline uydurulmuş polyline → SPLINE varlığı (SPLINE komutu Nesne seçeneği) */
export function polyToSpline(e, type = 6) {
  if (!(e.vertices || []).some((q) => q.flag & 16)) return null;
  const closed = isClosed(e), v = frameVertices(e), S = cvSpline(v.map((q) => [q.x, q.y]), type === 5 ? 2 : 3, closed);
  return { type: 'SPLINE', layer: e.layer, colorIndex: e.colorIndex ?? 256, lineType: e.lineType || '', flag: 8 | (closed ? 1 : 0), ...S, fitPoints: [], numberOfFitPoints: 0 };
}

// ---------------------------------------------------------------- BREAK / JOIN / LENGTHEN
/** Tek noktadan kopar: iki parça (kapalı polyline o noktadan açılır; tam daire ve elips koparılamaz → null) */
export function breakAt(e0, p) {
  const P = piecesOf(e0);
  if (P) {
    if (P.circle) return null;
    const n = nearestPiece(e0, p), a = n.i + n.u, N = P.pieces.length;
    if (P.closed) { const r = subEntity(e0, { ...P, pieces: [...P.pieces, ...P.pieces] }, a, a + N); return r ? [r] : null; }
    if (a < 1e-9 || a > N - 1e-9) return null;
    return [subEntity(e0, P, 0, a), subEntity(e0, P, a, N)].filter(Boolean);
  }
  const C = curveOf(e0);
  if (!C || C.closed) return null;
  const { t } = nearestParam(C, p[0], p[1]);
  if (t - C.t0 < 1e-9 || C.t1 - t < 1e-9) return null;
  return [C.make(C.t0, t), C.make(t, C.t1)];
}
/** ELLIPSE / SPLINE iki noktadan kopar (tam elipste ilk noktadan ikinciye saat yönünün tersine olan kısım silinir) */
export function breakCurve(e0, p1, p2) {
  const C = curveOf(e0);
  if (!C) return null;
  let a = nearestParam(C, p1[0], p1[1]).t, b = nearestParam(C, p2[0], p2[1]).t;
  if (Math.abs(a - b) < 1e-9) return null;
  if (C.periodic) return [C.make(b, a <= b ? a + TAU : a)];
  if (a > b) [a, b] = [b, a];
  const out = [];
  if (a - C.t0 > 1e-9) out.push(C.make(C.t0, a));
  if (C.t1 - b > 1e-9) out.push(C.make(b, C.t1));
  return out;
}

/**
 * JOIN (AutoCAD): hepsi eşdoğrusal çizgi → tek LINE (boşluklar kapanır); hepsi aynı çember üzerinde yay → tek ARC
 * (kaynaktan saat yönünün tersine; tam tur → CIRCLE); aksi hâlde uç uca gelenler → polyline.
 * Dönüş: {entity, used:[dizin…], leftover} | null
 */
export function joinSmart(ents, tol = 1e-6) {
  if (ents.length < 2) return null;
  const src = ents[0], base = { layer: src.layer, colorIndex: src.colorIndex ?? 256, lineType: src.lineType || '' };
  const same = (list) => ({ used: list, leftover: ents.length - list.length });
  if (ents.every((e) => e.type === 'LINE')) {
    const [a, b] = seg(src), L = dist(a, b);
    if (L > 0) {
      const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const off = (p) => Math.abs((p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]), at = (p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
      const hit = ents.map((e, i) => i).filter((i) => seg(ents[i]).every((p) => off(p) <= Math.max(tol, 1e-9 * L)));
      if (hit.length === ents.length) {
        const s = hit.flatMap((i) => seg(ents[i]).map(at)), lo = Math.min(...s), hi = Math.max(...s);
        const e = clone(src); delete e.handle;
        e.startPoint = { x: a[0] + u[0] * lo, y: a[1] + u[1] * lo, z: src.startPoint.z || 0 }; e.endPoint = { x: a[0] + u[0] * hi, y: a[1] + u[1] * hi, z: src.endPoint.z || 0 };
        return { entity: e, ...same(hit) };
      }
    }
  }
  if (ents.every((e) => e.type === 'ARC' && dist([e.center.x, e.center.y], [src.center.x, src.center.y]) <= tol && Math.abs(e.radius - src.radius) <= tol)) {
    // kaynağın başından saat yönünün tersine en uzak bitiş
    let sw = 0;
    for (const e of ents) { const s = norm(e.startAngle - src.startAngle + 1e-12) - 1e-12; let w = norm(e.endAngle - e.startAngle); if (w < 1e-12) w = TAU; sw = Math.max(sw, s + w); }
    const all = ents.map((_, i) => i);
    if (sw >= TAU - 1e-9) return { entity: { type: 'CIRCLE', ...base, center: { ...src.center }, radius: src.radius, extrusionDirection: { x: 0, y: 0, z: 1 } }, ...same(all) };
    const e = clone(src); delete e.handle; e.endAngle = norm(src.startAngle + sw);
    return { entity: e, ...same(all) };
  }
  const r = joinEntities(ents, tol);
  if (!r || r.joined < 2 || !r.used.includes(0)) return null;
  return { entity: r.entity, used: r.used, leftover: r.leftover };
}

/**
 * JOIN, birden çok nesne birlikte seçildiğinde: seçim sırasından bağımsız gruplar. Önce uç uca bağlı zincirler, sonra kalan
 * (ve zincirden çıkan) çizgiler arasında eşdoğrusal olanlar, yaylar arasında aynı çember üzerinde olanlar birleşir.
 * Dönüş: [{entity, used:[dizin…]}] (yalnız en az iki nesnenin birleştiği gruplar)
 */
export function joinGroups(ents, tol = 1e-6) {
  // uç noktası çakışan nesneler (ızgara karması + birleşim-bul)
  const up = ents.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const cell = Math.max(tol, 1e-9) * 2, grid = new Map();
  ents.forEach((e, i) => {
    const P = piecesOf(e);
    if (!P || P.closed || !P.pieces.length) return;
    const F = P.pieces[0], Z = P.pieces.at(-1), on = (pc, a) => [pc.c[0] + pc.r * Math.cos(a), pc.c[1] + pc.r * Math.sin(a)];
    for (const p of [F.k === 'L' ? F.a : on(F, F.a0), Z.k === 'L' ? Z.b : on(Z, Z.a0 + Z.sw)]) {
      const x = Math.round(p[0] / cell), y = Math.round(p[1] / cell);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [j, q] of grid.get(`${x + a},${y + b}`) || []) if (dist(p, q) <= tol) up[root(i)] = root(j);
      const k = `${x},${y}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([i, p]);
    }
  });
  const comps = new Map();
  ents.forEach((_, i) => { const r = root(i); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(i); });
  let atoms = []; // {entity, used}
  const join = (list) => { // list: atomlar → {entity, used} | null; birleşmeyenler atoms'ta kalır
    while (list.length > 1) {
      const r = joinSmart(list.map((a) => a.entity), tol);
      if (!r) { atoms.push(list.shift()); continue; }
      atoms.push({ entity: r.entity, used: r.used.flatMap((k) => list[k].used) });
      const u = new Set(r.used); list = list.filter((_, k) => !u.has(k));
    }
    atoms.push(...list);
  };
  for (const c of comps.values()) join(c.map((i) => ({ entity: ents[i], used: [i] })));
  const merge = (type, same) => {
    let rest = atoms.filter((a) => a.entity.type === type);
    atoms = atoms.filter((a) => a.entity.type !== type);
    while (rest.length) { const f = rest[0], g = [f], o = []; for (const a of rest.slice(1)) (same(f.entity, a.entity) ? g : o).push(a); join(g); rest = o; }
  };
  merge('LINE', (e, f) => { const [a, b] = seg(e), L = dist(a, b); return L > 0 && seg(f).every((p) => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L <= Math.max(tol, 1e-9 * L)); });
  merge('ARC', (e, f) => dist([e.center.x, e.center.y], [f.center.x, f.center.y]) <= tol && Math.abs(e.radius - f.radius) <= tol);
  return atoms.filter((a) => a.used.length > 1).sort((a, b) => Math.min(...a.used) - Math.min(...b.used));
}

/** Nesnenin uzunluğu ve (yayda) kapsanan açısı derece: {length, angle} */
export function lengthOf(e) {
  const P = piecesOf(e);
  if (P) {
    let L = 0;
    for (const pc of P.pieces) L += pc.k === 'L' ? dist(pc.a, pc.b) : Math.abs(pc.r * pc.sw);
    return { length: L, angle: e.type === 'ARC' ? (Math.abs(P.pieces[0].sw) * 180) / Math.PI : null };
  }
  const C = curveOf(e);
  if (!C) return null;
  const N = 2000; let L = 0, a = C.ev(C.t0);
  for (let i = 1; i <= N; i++) { const b = C.ev(C.t0 + ((C.t1 - C.t0) * i) / N); L += dist(a, b); a = b; }
  return { length: L, angle: null };
}
/** LENGTHEN Açı: yayın kapsanan açısını değiştirir (mode 'delta' | 'total', derece). Seçime yakın uç oynar */
export function lengthenArcAngle(e0, mode, deg, p) {
  if (e0.type !== 'ARC') return null;
  const e = clone(e0), sw = norm(e.endAngle - e.startAngle) || TAU;
  const ns = mode === 'delta' ? sw + (deg * Math.PI) / 180 : (deg * Math.PI) / 180;
  if (!(ns > 1e-9) || ns >= TAU - 1e-9) return null;
  const c = [e.center.x, e.center.y];
  if (dist(p, polar(c, e.endAngle, e.radius)) <= dist(p, polar(c, e.startAngle, e.radius))) e.endAngle = norm(e.startAngle + ns); else e.startAngle = norm(e.endAngle - ns);
  return e;
}
/** LENGTHEN Dinamik: seçime (pick) yakın uç, q noktasının izdüşümüne taşınır (LINE, ARC, uç parçası doğru olan açık polyline) */
export function lengthenDynamic(e0, pick, q) {
  const e = clone(e0);
  const onLine = (A, B) => { const L = dist(A, B); if (!L) return null; const u = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], s = (q[0] - A[0]) * u[0] + (q[1] - A[1]) * u[1]; return s > 1e-9 ? [A[0] + u[0] * s, A[1] + u[1] * s] : null; };
  if (e.type === 'LINE') {
    const [a, b] = seg(e), end = dist(pick, b) <= dist(pick, a), r = end ? onLine(a, b) : onLine(b, a);
    if (!r) return null;
    Object.assign(end ? e.endPoint : e.startPoint, { x: r[0], y: r[1] }); return e;
  }
  if (e.type === 'ARC') {
    const c = [e.center.x, e.center.y], an = norm(ang(c, q));
    if (dist(pick, polar(c, e.endAngle, e.radius)) <= dist(pick, polar(c, e.startAngle, e.radius))) e.endAngle = an; else e.startAngle = an;
    return norm(e.endAngle - e.startAngle) > 1e-9 ? e : null;
  }
  if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && !(e.flag & 1) && e.vertices?.length >= 2) {
    const v = e.vertices, n = v.length, W = (i) => [v[i].x, v[i].y], end = dist(pick, W(n - 1)) <= dist(pick, W(0));
    if (Math.abs((end ? v[n - 2] : v[0]).bulge || 0) > 1e-12) return null;
    const r = end ? onLine(W(n - 2), W(n - 1)) : onLine(W(1), W(0));
    if (!r) return null;
    Object.assign(v[end ? n - 1 : 0], { x: r[0], y: r[1] }); return e;
  }
  return null;
}
/** LINE / ARC → tek parçalı LWPOLYLINE; ELLIPSE / SPLINE → noktalardan LWPOLYLINE */
export function toPolyline(e) {
  const base = clone(e); delete base.handle;
  const P = piecesOf(e);
  let vertices = null, flag = 0;
  if (e.type === 'LINE' || e.type === 'ARC') {
    const pc = P.pieces[0], a = pc.k === 'L' ? pc.a : polar(pc.c, pc.a0, pc.r), b = pc.k === 'L' ? pc.b : polar(pc.c, pc.a0 + pc.sw, pc.r);
    vertices = [{ x: a[0], y: a[1], bulge: pc.k === 'A' ? Math.tan(pc.sw / 4) : 0 }, { x: b[0], y: b[1], bulge: 0 }];
  } else if (e.type === 'SPLINE') {
    const f = splinePts(e); vertices = [];
    for (let i = 0; i + 1 < f.length; i += 2) vertices.push({ x: f[i], y: f[i + 1], bulge: 0 });
    if (e.flag & 1) { flag = 1; vertices.pop(); }
  }
  if (!vertices) return null;
  for (const k of ['startPoint', 'endPoint', 'center', 'radius', 'startAngle', 'endAngle', 'controlPoints', 'fitPoints', 'knots', 'weights', 'degree', 'numberOfFitPoints']) delete base[k];
  return { ...base, type: 'LWPOLYLINE', flag, constantWidth: 0, vertices, extrusionDirection: { x: 0, y: 0, z: 1 } };
}
/** PELLIPSE 1: tam elips → 16 köşeli, teğet sürekli yaylardan oluşan kapalı polyline */
export function ellipsePoly(c, major, ratio, props = {}) {
  const n = 16, P = [], T = [];
  for (let i = 0; i < n; i++) {
    const t = (i * TAU) / n, k = Math.cos(t), s = Math.sin(t);
    P.push([c[0] + major[0] * k - ratio * major[1] * s, c[1] + major[1] * k + ratio * major[0] * s]);
    T.push(Math.atan2(-major[1] * s + ratio * major[0] * k, -major[0] * s - ratio * major[1] * k));
  }
  const v = [];
  for (let i = 0; i < n; i++) { const j = (i + 1) % n, B = biarc(P[i], T[i], P[j], T[j]); v.push({ x: P[i][0], y: P[i][1], bulge: B.b0 }, { x: B.j[0], y: B.j[1], bulge: B.b1 }); }
  return { type: 'LWPOLYLINE', ...props, flag: 1, constantWidth: 0, vertices: v };
}
/** x,y noktalarında üç noktadan daire: [cx, cy, r] | null */
export function circum(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] ** 2 + a[1] ** 2, b2 = b[0] ** 2 + b[1] ** 2, c2 = c[0] ** 2 + c[1] ** 2;
  const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return [ux, uy, Math.hypot(a[0] - ux, a[1] - uy)];
}
