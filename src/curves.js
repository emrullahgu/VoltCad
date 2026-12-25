// Serbest eğriler (ELLIPSE, SPLINE) için kesin parametrik işlemler:
// değerlendirme, alt eğri çıkarma (NURBS düğüm ekleme — Boehm), doğru parçasıyla kesişim (örnekleme + ikiye bölme),
// öteleme (fit noktalı SPLINE olarak).

import { tameAngle } from './angle.js'; // Ü7
const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;

function uniformKnots(n, deg) { const k = []; for (let i = 0; i <= n + deg; i++) k.push(i <= deg ? 0 : i >= n ? n - deg : i - deg); return k; }

/** Uydurma noktalı (Catmull-Rom, VoltCAD) eğriyi tam eşdeğer parçalı Bezier NURBS'e çevirir */
function catmullToNurbs(fp, closed) {
  const n = fp.length;
  const get = (i) => (closed ? fp[(i + n) % n] : fp[Math.max(0, Math.min(n - 1, i))]);
  const segs = closed ? n : n - 1;
  const ctrl = [], knots = [0, 0, 0, 0];
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const z = (p) => p.z || 0;
    if (i === 0) ctrl.push({ x: p1.x, y: p1.y, z: z(p1) });
    ctrl.push({ x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6, z: z(p1) + (z(p2) - z(p0)) / 6 }, { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6, z: z(p2) - (z(p3) - z(p1)) / 6 }, { x: p2.x, y: p2.y, z: z(p2) });
    if (i < segs - 1) knots.push(i + 1, i + 1, i + 1);
  }
  knots.push(segs, segs, segs, segs);
  return { deg: 3, ctrl, knots, w: ctrl.map(() => 1) };
}

/** SPLINE → {deg, ctrl, knots, w} (yoksa null) */
export function nurbsOf(e) {
  if (e.controlPoints?.length >= 2) {
    const deg = e.degree || 3, n = e.controlPoints.length;
    const knots = e.knots?.length === n + deg + 1 ? [...e.knots] : uniformKnots(n, deg);
    const w = e.weights?.length === n ? [...e.weights] : e.controlPoints.map((p) => p.weight ?? 1);
    return { deg, ctrl: e.controlPoints.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 })), knots, w };
  }
  if (e.fitPoints?.length >= 2) {
    if (e.fitPoints.length === 2) return { deg: 1, ctrl: e.fitPoints.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 })), knots: [0, 0, 1, 1], w: [1, 1] };
    return catmullToNurbs(e.fitPoints, (e.flag & 1) === 1);
  }
  return null;
}

function evalNurbs(N, t) {
  const { deg, ctrl, knots, w } = N, n = ctrl.length;
  t = Math.max(knots[deg], Math.min(knots[n], t));
  let k = deg, hi = n - 1; while (k < hi) { const m = (k + hi + 1) >> 1; if (t >= knots[m]) k = m; else hi = m - 1; } // düğüm aralığı (ikili arama: çok noktalı eğri)
  const d = [];
  for (let j = 0; j <= deg; j++) { const p = ctrl[k - deg + j], ww = w[k - deg + j]; d.push([p.x * ww, p.y * ww, ww]); }
  for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
    const i = k - deg + j, den = knots[i + deg + 1 - r] - knots[i], a = den === 0 ? 0 : (t - knots[i]) / den;
    d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
  }
  return [d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]];
}

/** Boehm düğüm ekleme (homojen koordinatlarda) */
export function insertKnot(H, U, deg, u) {
  const n = H.length;
  let k = deg; while (k < n - 1 && u >= U[k + 1]) k++;
  const Q = [];
  for (let i = 0; i <= n; i++) {
    if (i <= k - deg) Q.push(H[i]);
    else if (i > k) Q.push(H[i - 1]);
    else { const den = U[i + deg] - U[i], a = den === 0 ? 0 : (u - U[i]) / den; Q.push(H[i - 1].map((v, c) => (1 - a) * v + a * H[i][c])); }
  }
  const U2 = [...U.slice(0, k + 1), u, ...U.slice(k + 1)];
  return [Q, U2];
}

/** [ua, ub] aralığındaki alt NURBS */
export function subNurbs(N, ua, ub) {
  const { deg } = N;
  let H = N.ctrl.map((p, i) => [p.x * N.w[i], p.y * N.w[i], N.w[i], (p.z || 0) * N.w[i]]), U = [...N.knots];
  const mult = (u) => U.filter((x) => Math.abs(x - u) < 1e-12).length;
  const snap = (u) => { const m = U.find((x) => Math.abs(x - u) < 1e-12); return m ?? u; };
  ua = snap(ua); ub = snap(ub);
  for (let s = mult(ua); s < deg; s++) [H, U] = insertKnot(H, U, deg, ua);
  for (let s = mult(ub); s < deg; s++) [H, U] = insertKnot(H, U, deg, ub);
  let lastA = -1, firstB = -1;
  U.forEach((x, i) => { if (Math.abs(x - ua) < 1e-12) lastA = i; if (firstB < 0 && Math.abs(x - ub) < 1e-12) firstB = i; });
  const a = lastA - deg + 1, b = firstB;
  const P = H.slice(a - 1, b);
  const knots = [...Array(deg + 1).fill(ua), ...U.slice(a + deg, b), ...Array(deg + 1).fill(ub)];
  return { deg, ctrl: P.map((h) => ({ x: h[0] / h[2], y: h[1] / h[2], z: h[3] / h[2] })), w: P.map((h) => h[2]), knots };
}

/**
 * Eğri tanımı: { t0, t1, ev(t)→[x,y], make(ta,tb)→entity, closed, periodic }
 * ELLIPSE için t = parametrik açı; SPLINE için düğüm parametresi
 */
export function curveOf(e) {
  if (e.type === 'ELLIPSE') {
    const c = e.center, M = e.majorAxisEndPoint, r = e.axisRatio;
    const flip = e.extrusionDirection?.z < -0.5;
    const s = flip ? -1 : 1;
    const ev = (t) => [c.x + M.x * Math.cos(t) - s * r * M.y * Math.sin(t), c.y + M.y * Math.cos(t) + s * r * M.x * Math.sin(t)];
    let t0 = tameAngle(e.startAngle ?? 0), t1 = tameAngle(e.endAngle ?? TAU);
    while (t1 <= t0 + 1e-9) t1 += TAU; // çizimle aynı sınır (geometry.js ellipsePts)
    const full = t1 - t0 >= TAU - 1e-9;
    return { t0, t1, ev, closed: full, periodic: full, make: (ta, tb) => ({ ...e, startAngle: norm(ta), endAngle: norm(tb) === norm(ta) ? norm(ta) + TAU : norm(tb), handle: undefined }) };
  }
  if (e.type === 'SPLINE') {
    const N = nurbsOf(e);
    if (!N) return null;
    const t0 = N.knots[N.deg], t1 = N.knots[N.ctrl.length];
    const closed = (e.flag & 1) === 1;
    let spans = 0; for (let i = N.deg; i < N.ctrl.length; i++) if (N.knots[i + 1] > N.knots[i]) spans++;
    return {
      spans, t0, t1, ev: (t) => evalNurbs(N, t), closed, periodic: false,
      make: (ta, tb) => { const S = subNurbs(N, ta, tb); const out = { ...e, handle: undefined, flag: 8 | ((S.w.some((w) => Math.abs(w - 1) > 1e-12)) ? 4 : 0), degree: S.deg, knots: S.knots, controlPoints: S.ctrl, weights: S.w, fitPoints: [], numberOfFitPoints: 0 }; return out; },
    };
  }
  return null;
}

/** Eğriyi kaçırmadan taramak için örnek sayısı: çok parçalı spline'da parça başına en az 8 */
export const samplesOf = (C, min = 400) => Math.max(min, Math.min(8000, 8 * (C.spans || 0)));
/** Eğri üzerinde (x,y)'ye en yakın parametre */
export function nearestParam(C, x, y, n = samplesOf(C)) {
  const at = (i) => C.t0 + ((C.t1 - C.t0) * i) / n, f = (t) => { const p = C.ev(t); return Math.hypot(p[0] - x, p[1] - y); };
  const D = Array.from({ length: n + 1 }, (_, i) => f(at(i)));
  // en iyi üç yerel en küçük altın oranla iyileştirilir: eğrinin kendini kestiği yerde örnek uzaklığı yanlış kolu seçtirebilir
  const low = D.map((d, i) => i).filter((i) => !(D[i - 1] < D[i]) && !(D[i + 1] < D[i])).sort((i, j) => D[i] - D[j]).slice(0, 3);
  let best = { t: C.t0, d: Infinity };
  for (const i of low) {
    let a = at(Math.max(0, i - 1)), b = at(Math.min(n, i + 1));
    for (let k = 0; k < 60; k++) { const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618; if (f(m1) < f(m2)) b = m2; else a = m1; }
    const t = (a + b) / 2, d = f(t);
    if (d < best.d) best = { t, d };
  }
  return best;
}

/** Eğrinin doğru parçalarıyla kesişim parametreleri */
export function intersectCurveSegs(C, segs, n = 512) {
  const out = [];
  const ts = []; for (let i = 0; i <= n; i++) ts.push(C.t0 + ((C.t1 - C.t0) * i) / n);
  const pts = ts.map((t) => C.ev(t));
  for (const [x1, y1, x2, y2] of segs) {
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    if (L2 < 1e-20) continue;
    const side = (p) => dx * (p[1] - y1) - dy * (p[0] - x1);
    const bx0 = Math.min(x1, x2), bx1 = Math.max(x1, x2), by0 = Math.min(y1, y2), by1 = Math.max(y1, y2);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[i + 1];
      if (Math.max(p[0], q[0]) < bx0 - 1e-9 || Math.min(p[0], q[0]) > bx1 + 1e-9 || Math.max(p[1], q[1]) < by0 - 1e-9 || Math.min(p[1], q[1]) > by1 + 1e-9) continue;
      const s0 = side(p), s1 = side(q);
      if (s0 * s1 > 0 || (s0 === 0 && s1 === 0)) continue;
      let a = ts[i], b = ts[i + 1], fa = s0;
      for (let k = 0; k < 60; k++) { const m = (a + b) / 2, fm = side(C.ev(m)); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } }
      const t = (a + b) / 2, r = C.ev(t);
      const u = ((r[0] - x1) * dx + (r[1] - y1) * dy) / L2;
      if (u >= -1e-7 && u <= 1 + 1e-7) out.push(t);
    }
  }
  return out;
}

/** (x,y) eğrinin hangi yanında: 1 | -1 */
export function curveSide(C, x, y) {
  const h = (C.t1 - C.t0) * 1e-6, { t } = nearestParam(C, x, y), p = C.ev(t);
  const a = C.ev(C.periodic ? t - h : Math.max(C.t0, t - h)), b = C.ev(C.periodic ? t + h : Math.min(C.t1, t + h));
  return (y - p[1]) * (b[0] - a[0]) - (x - p[0]) * (b[1] - a[1]) >= 0 ? 1 : -1;
}

/** Öteleme: d mesafesinde (sx,sy) tarafına, fit noktalı SPLINE */
export function offsetCurve(e, C, d, sx, sy) {
  // spline'da parça başına 16 örnek: çok noktalı eğride öteleme uzaklığı bozulmaz
  let n = Math.max(48, Math.min(400, Math.round((C.t1 - C.t0) / TAU * 96) || 96), Math.min(4000, 16 * (C.spans || 0)));
  const h = (C.t1 - C.t0) * 1e-6;
  const nrm = (t) => { const a = C.ev(C.periodic ? t - h : Math.max(C.t0, t - h)), b = C.ev(C.periodic ? t + h : Math.min(C.t1, t + h)); const tx = b[0] - a[0], ty = b[1] - a[1], L = Math.hypot(tx, ty) || 1; return [-ty / L, tx / L]; };
  // keskin kıvrım: iki örnek arasında teğet çok dönüyorsa sıklaşır
  const turn = () => { let m = 1, a = nrm(C.t0); for (let i = 1; i <= n; i++) { const b = nrm(C.t0 + ((C.t1 - C.t0) * i) / n); m = Math.min(m, a[0] * b[0] + a[1] * b[1]); a = b; } return m; };
  for (let k = 0; k < 2 && n <= 4000 && turn() < Math.cos(0.2); k++) n *= 2;
  const side = curveSide(C, sx, sy);
  const fp = [];
  const cnt = C.closed ? n : n + 1;
  for (let i = 0; i < cnt; i++) { const t = C.t0 + ((C.t1 - C.t0) * i) / n, p = C.ev(t), q = nrm(t); fp.push({ x: p[0] + q[0] * d * side, y: p[1] + q[1] * d * side, z: 0 }); }
  const { handle, ...base } = e;
  return { ...base, type: 'SPLINE', flag: 8 | (C.closed ? 1 : 0), degree: 3, knots: [], controlPoints: [], weights: [], fitPoints: fp, numberOfFitPoints: fp.length,
    center: undefined, majorAxisEndPoint: undefined, axisRatio: undefined, startAngle: undefined, endAngle: undefined };
}
