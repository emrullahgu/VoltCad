// Visual LISP (ActiveX) alt kümesi — saf mantık (DOM yok).
//  • vlax-curve-*  : LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D (yaylı parçalar dahil), ELLIPSE, SPLINE
//    AutoCAD parametre kuralları: LINE → başlangıçtan uzaklık; ARC/CIRCLE → açı (rad); LWPOLYLINE → parça indisi + kesir
//    (yaylı parçada kesir taranan açıyla orantılı); ELLIPSE → parametrik açı; SPLINE → NURBS düğüm parametresi.
//  • VLA nesneleri : vlax-ename->vla-object, vla-get-X / vla-put-X, vlax-get-property / vlax-put-property, vla-delete
//    (değişiklikler doc.modifyIds / doc.deleteIds → doc.commit ile geri alınabilir).
//  • VARIANT / SAFEARRAY basit sarmalayıcıları ve vlax-vb* tip sabitleri (COM VARTYPE değerleri).
import { isTiltedOcs, planeCopy, ocsAxes, ocsPoint } from './ocs.js';
import { sym, Sym, Ename, LispError, show, T, truthy, asList, toNum } from './lisp.js';
import { nurbsOf } from './curves.js';
import { normalizeOcs } from './document.js';
import { LW_TABLE } from './geometry.js';
import { nearestAci, rgbIntToHex } from './colors.js';
import { installVlaApp } from './vlaapp.js';
import { t } from './i18n.js';

const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fail = (m) => { throw new LispError(m); };

// 5 noktalı Gauss–Legendre (polinom derecesi ≤ 9 için tam)
const GX = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664];
const GW = [0.5688888888888889, 0.47862867049936647, 0.47862867049936647, 0.23692688505618908, 0.23692688505618908];
function gauss(f, a, b) { const h = (b - a) / 2, m = (a + b) / 2; let s = 0; for (let i = 0; i < 5; i++) s += GW[i] * f(m + h * GX[i]); return s * h; }

const P3 = (p, z = 0) => ({ x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? z });
const flipped = (e) => e.extrusionDirection?.z < -0.5;
/**
 * OCS z=−1 (aynalı) çoklu çizgiyi WCS karşılığına çevrilmiş kopya olarak verir (köşe sırası, dolayısıyla parametreler korunur).
 * Keyfi eksen algoritmasında N = (0,0,−1) için OCS X = (−1,0,0), Y = (0,1,0) → WCS (x, y, z) = (−x, y, −z).
 * normalizeOcs x'i, bulge işaretini ve yükseltiyi (elevation) çevirir.
 */
const wcsPoly = (e) => {
  if (!flipped(e)) return e;
  const c = structuredClone(e);
  normalizeOcs(c);
  return c;
};

// ---------------------------------------------------------------- Eğriler
// Ortak arayüz: { kind, t0, t1, length, closed, point(t)→[x,y,z], deriv(t)→[dx,dy,dz] (dP/dt),
//                 distAt(t), paramAt(s), closest(p, extend)→{t|null, pt}, area() }

function lineCurve(e) {
  const S = P3(e.startPoint), E = P3(e.endPoint);
  const d = [E.x - S.x, E.y - S.y, E.z - S.z], L = Math.hypot(d[0], d[1], d[2]);
  const u = L > 0 ? d.map((v) => v / L) : [0, 0, 0];
  const point = (t) => [S.x + u[0] * t, S.y + u[1] * t, S.z + u[2] * t];
  return {
    kind: 'LINE', t0: 0, t1: L, length: L, closed: false, planar: false,
    point, deriv: () => [...u], distAt: (t) => t, paramAt: (s) => s, area: () => 0,
    closest(p, ext) {
      let t = (p[0] - S.x) * u[0] + (p[1] - S.y) * u[1] + (p[2] - S.z) * u[2];
      if (!ext) t = clamp(t, 0, L);
      return { t: t >= 0 && t <= L ? t : null, pt: point(t) };
    },
  };
}

/** Eğik düzlemdeki eğri: düzlemdeki tanım C, noktaları WCS'de (dönüşüm uzunluğu korur) */
function tiltedCurve(e, C) {
  if (!C) return null;
  const A = ocsAxes(e.extrusionDirection), dot = (p, q) => p[0] * q.x + p[1] * q.y + (p[2] || 0) * q.z;
  const W = (p) => { const q = ocsPoint(A.n, p[0], p[1], p[2] || 0); return [q.x, q.y, q.z]; }, L = (p) => [dot(p, A.x), dot(p, A.y), dot(p, A.n)];
  return { ...C, planar: false, point: (t) => W(C.point(t)), deriv: (t) => W(C.deriv(t)), closest(p, ext) { const r = C.closest(L(p), ext); return r && { ...r, pt: W(r.pt) }; } };
}

function circleArcCurve(e, full) {
  // Parametre, yayın kendi düzleminde (OCS) normal etrafında saat yönü tersine ölçülen açıdır (DXF 50/51 OCS açılarıdır).
  // OCS z=−1 (aynalı) nesnede noktalar WCS = (−x, y, −z) ile çevrilir; böylece başlangıç noktası, ilerleme yönü ve
  // parametreler saklanan açılara karşılık gelir (WCS'e normalleştirip açıları değiştirmek yönü ters çevirirdi).
  const s = flipped(e) ? -1 : 1;
  const c = P3(e.center), r = e.radius || 0;
  let a0 = 0, a1 = TAU;
  if (!full) { a0 = norm(e.startAngle || 0); a1 = norm(e.endAngle || 0); if (a1 <= a0) a1 += TAU; }
  const point = (t) => [s * (c.x + r * Math.cos(t)), c.y + r * Math.sin(t), s * c.z];
  const sweep = a1 - a0;
  return {
    kind: full ? 'CIRCLE' : 'ARC', t0: a0, t1: a1, length: r * sweep, closed: full, planar: true,
    point, deriv: (t) => [-s * r * Math.sin(t), r * Math.cos(t), 0],
    distAt: (t) => r * (t - a0), paramAt: (d) => (r > 0 ? a0 + d / r : a0),
    // açık eğrinin alanı AutoCAD'deki gibi uçları birleştiren kirişle kapatılmış bölgedir: r²/2·(θ − sin θ)
    area: () => (full ? Math.PI * r * r : (r * r / 2) * (sweep - Math.sin(sweep))),
    closest(p, ext) {
      const ap = Math.atan2(p[1] - c.y, s * p[0] - c.x); // sorgu noktası OCS'ye çevrilir
      if (full) { const t = norm(ap); return { t, pt: point(t) }; }
      const t = a0 + norm(ap - a0);
      if (t <= a1) return { t, pt: point(t) };
      if (ext) return { t: null, pt: point(ap) }; // uzatma: tam daire
      const ps = point(a0), pe = point(a1);
      return Math.hypot(p[0] - ps[0], p[1] - ps[1]) <= Math.hypot(p[0] - pe[0], p[1] - pe[1]) ? { t: a0, pt: ps } : { t: a1, pt: pe };
    },
  };
}

/** Bulge'lı tek parça: doğru ya da yay (θ = 4·atan(bulge), işaretli; pozitif = saat yönü tersi) */
function bulgeSeg(P, Q, b) {
  const dx = Q.x - P.x, dy = Q.y - P.y, c = Math.hypot(dx, dy);
  if (Math.abs(b) < 1e-12 || c < 1e-12) return { line: true, P, Q, len: c };
  const th = 4 * Math.atan(b);
  const r = c / (2 * Math.sin(th / 2));
  const h = r * Math.cos(th / 2);
  const cx = (P.x + Q.x) / 2 - (h * dy) / c, cy = (P.y + Q.y) / 2 + (h * dx) / c;
  const R = Math.abs(r);
  return { line: false, P, Q, cx, cy, R, th, a0: Math.atan2(P.y - cy, P.x - cx), len: R * Math.abs(th) };
}
function segPoint(s, f) {
  if (s.line) return [s.P.x + (s.Q.x - s.P.x) * f, s.P.y + (s.Q.y - s.P.y) * f];
  const a = s.a0 + s.th * f;
  return [s.cx + s.R * Math.cos(a), s.cy + s.R * Math.sin(a)];
}
function segDeriv(s, f) {
  if (s.line) return [s.Q.x - s.P.x, s.Q.y - s.P.y];
  const a = s.a0 + s.th * f, k = s.R * s.th;
  return [-k * Math.sin(a), k * Math.cos(a)];
}
/** Parçada en yakın nokta. lo/hi: başlangıç/bitiş ucundan uzatmaya izin */
function segClosest(s, p, lo, hi) {
  if (s.line) {
    const dx = s.Q.x - s.P.x, dy = s.Q.y - s.P.y, L2 = dx * dx + dy * dy;
    let f = L2 > 0 ? ((p[0] - s.P.x) * dx + (p[1] - s.P.y) * dy) / L2 : 0;
    f = clamp(f, lo ? -Infinity : 0, hi ? Infinity : 1);
    const q = segPoint(s, f);
    return { f, q, ext: f < 0 || f > 1, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
  }
  const ap = Math.atan2(p[1] - s.cy, p[0] - s.cx);
  const rel = s.th >= 0 ? norm(ap - s.a0) : norm(s.a0 - ap);
  const f = rel / Math.abs(s.th);
  if (f <= 1 || lo || hi) {
    const q = [s.cx + s.R * Math.cos(ap), s.cy + s.R * Math.sin(ap)];
    return { f: Math.min(f, 1), q, ext: f > 1, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
  }
  const q0 = segPoint(s, 0), q1 = segPoint(s, 1);
  const d0 = Math.hypot(p[0] - q0[0], p[1] - q0[1]), d1 = Math.hypot(p[0] - q1[0], p[1] - q1[1]);
  return d0 <= d1 ? { f: 0, q: q0, ext: false, d: d0 } : { f: 1, q: q1, ext: false, d: d1 };
}

function polyCurve(e0) {
  const e = wcsPoly(e0);
  const V = (e.vertices || []).filter((v) => !(v.flag & 16)); // 2B çoklu çizgide spline kontrol köşeleri eğriye ait değildir
  const n = V.length;
  if (!n) return null;
  const flagClosed = (e.flag & 1) === 1;
  const z = e.elevation || 0;
  const segs = n === 1 ? 0 : flagClosed ? n : n - 1;
  const S = [];
  for (let i = 0; i < segs; i++) S.push(bulgeSeg(V[i], V[(i + 1) % n], V[i].bulge || 0));
  const cum = [0];
  for (const s of S) cum.push(cum[cum.length - 1] + s.len);
  const L = cum[segs];
  const at = (t) => { let i = Math.floor(t); if (i >= segs) i = segs - 1; if (i < 0) i = 0; return [i, t - i]; };
  const scale = Math.max(1, ...V.map((v) => Math.max(Math.abs(v.x), Math.abs(v.y))));
  const geoClosed = n > 1 && Math.hypot(V[0].x - V[n - 1].x, V[0].y - V[n - 1].y) <= 1e-10 * scale;
  return {
    kind: 'LWPOLYLINE', t0: 0, t1: segs, length: L, closed: flagClosed || geoClosed, planar: true, segs: S,
    point(t) { if (!segs) return [V[0].x, V[0].y, z]; const [i, f] = at(t); const q = segPoint(S[i], f); return [q[0], q[1], z]; },
    deriv(t) { if (!segs) return [0, 0, 0]; const [i, f] = at(t); const q = segDeriv(S[i], f); return [q[0], q[1], 0]; },
    distAt(t) { if (!segs) return 0; const [i, f] = at(t); return cum[i] + f * S[i].len; },
    paramAt(s) {
      if (!segs) return 0;
      // s ≤ cum[i+1] koşulunu sağlayan ilk parça (ikili arama)
      let lo = 0, hi = segs - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (s <= cum[m + 1]) hi = m; else lo = m + 1; }
      const len = S[lo].len;
      return lo + (len > 0 ? clamp((s - cum[lo]) / len, 0, 1) : 0);
    },
    closest(p, ext) {
      if (!segs) return { t: 0, pt: [V[0].x, V[0].y, z] };
      const canExt = ext && !flagClosed;
      let best = null, bi = 0;
      for (let i = 0; i < segs; i++) {
        const r = segClosest(S[i], p, canExt && i === 0, canExt && i === segs - 1);
        if (!best || r.d < best.d) { best = r; bi = i; }
      }
      return { t: best.ext ? null : bi + best.f, pt: [best.q[0], best.q[1], z] };
    },
    // Green teoremi: köşe dizisinin alanı (açık eğride kapanış kirişi dahil) + her yaylı parçanın kiriş–yay arası alanı R²/2·(θ − sin θ)
    area() {
      // köşeler ilk köşeye göre ötelenir: büyük (ör. UTM) koordinatlarda çarpımların sayısal sadeleşmesi önlenir
      let A = 0;
      const ox = V[0].x, oy = V[0].y;
      for (let i = 0; i < n; i++) { const P = V[i], Q = V[(i + 1) % n]; A += (P.x - ox) * (Q.y - oy) - (Q.x - ox) * (P.y - oy); }
      A /= 2;
      for (const s of S) if (!s.line) A += (s.R * s.R / 2) * (s.th - Math.sin(s.th));
      return Math.abs(A);
    },
  };
}

/** Sayısal uzunluk tablosu (parça başına 5 noktalı Gauss) — ELLIPSE ve SPLINE için */
function numeric(base, nodes) {
  const speed = (t) => { const d = base.deriv(t); return Math.hypot(d[0], d[1], d[2]); };
  const cum = [0];
  for (let i = 1; i < nodes.length; i++) cum.push(cum[i - 1] + gauss(speed, nodes[i - 1], nodes[i]));
  const L = cum[cum.length - 1];
  const piece = (t) => {
    let lo = 0, hi = nodes.length - 1;
    if (t >= nodes[hi]) return hi - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (nodes[m] <= t) lo = m; else hi = m; }
    return lo;
  };
  const distAt = (t) => { const j = piece(t); return cum[j] + gauss(speed, nodes[j], t); };
  const paramAt = (s) => {
    if (s <= 0) return base.t0;
    if (s >= L) return base.t1;
    let lo = 0, hi = nodes.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const ta = nodes[lo], sa = cum[lo];
    let a = ta, b = nodes[hi];
    let t = a + ((b - a) * (s - sa)) / (cum[hi] - sa || 1);
    for (let k = 0; k < 60; k++) { // Newton (ds/dt = hız), aralık dışına çıkarsa ikiye bölme
      const f = sa + gauss(speed, ta, t) - s;
      if (Math.abs(f) <= 1e-13 * Math.max(1, L)) break;
      if (f > 0) b = t; else a = t;
      const v = speed(t);
      let tn = v > 0 ? t - f / v : (a + b) / 2;
      if (!(tn > a && tn < b)) tn = (a + b) / 2;
      t = tn;
      if (b - a <= 1e-15 * Math.max(1, Math.abs(t))) break;
    }
    return t;
  };
  return { ...base, length: L, distAt, paramAt, nodes };
}

/** Sayısal en yakın nokta: örnekleme + altın oran + Newton (g(t) = (C(t)−p)·C'(t) = 0) */
function numClosest(C, p, ta, tb, periodic) {
  const M = Math.max(512, (C.nodes?.length || 0) * 2);
  const d2 = (t) => { const q = C.point(t); return (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (C.planar ? 0 : (q[2] - p[2]) ** 2); };
  const h = (tb - ta) / M;
  let bi = 0, bd = Infinity;
  for (let i = 0; i <= M; i++) { const v = d2(ta + h * i); if (v < bd) { bd = v; bi = i; } }
  let a = ta + h * (bi - 1), b = ta + h * (bi + 1);
  if (!periodic) { a = Math.max(ta, a); b = Math.min(tb, b); }
  const g = 0.6180339887498949;
  let x1 = b - g * (b - a), x2 = a + g * (b - a), f1 = d2(x1), f2 = d2(x2);
  for (let k = 0; k < 90 && b - a > 1e-15 * Math.max(1, Math.abs(a)); k++) {
    if (f1 <= f2) { b = x2; x2 = x1; f2 = f1; x1 = b - g * (b - a); f1 = d2(x1); }
    else { a = x1; x1 = x2; f1 = f2; x2 = a + g * (b - a); f2 = d2(x2); }
  }
  let t = (a + b) / 2;
  const gf = (u) => { const q = C.point(u), d = C.deriv(u); return (q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1] + (C.planar ? 0 : (q[2] - p[2]) * d[2]); };
  const hh = 1e-7 * Math.max(1e-9, tb - ta);
  for (let k = 0; k < 5; k++) {
    const g0 = gf(t), gp = (gf(t + hh) - gf(t - hh)) / (2 * hh);
    if (!(gp > 0)) break;
    const tn = t - g0 / gp;
    if (!periodic && (tn < ta || tn > tb)) break;
    if (d2(tn) <= d2(t)) t = tn; else break;
  }
  if (!periodic) for (const u of [ta, tb]) if (d2(u) < d2(t)) t = u;
  return t;
}

function ellipseCurve(e) {
  const c = P3(e.center), M = P3(e.majorAxisEndPoint), k = e.axisRatio ?? 1;
  const s = flipped(e) ? -1 : 1;
  const mx = -s * k * M.y, my = s * k * M.x; // küçük eksen vektörü = oran · (Z × büyük eksen)
  let t0 = norm(e.startAngle ?? 0), t1 = norm(e.endAngle ?? TAU);
  if (t1 <= t0 + 1e-12) t1 += TAU;
  const full = t1 - t0 >= TAU - 1e-8;
  const base = {
    kind: 'ELLIPSE', t0, t1, closed: full, planar: true,
    point: (t) => [c.x + M.x * Math.cos(t) + mx * Math.sin(t), c.y + M.y * Math.cos(t) + my * Math.sin(t), c.z],
    deriv: (t) => [-M.x * Math.sin(t) + mx * Math.cos(t), -M.y * Math.sin(t) + my * Math.cos(t), 0],
  };
  const N = Math.max(16, Math.ceil((512 * (t1 - t0)) / TAU));
  const nodes = []; for (let i = 0; i <= N; i++) nodes.push(t0 + ((t1 - t0) * i) / N);
  const C = numeric(base, nodes);
  const a = Math.hypot(M.x, M.y), b = k * a, D = t1 - t0;
  // yerel çerçevede ∮(x dy − y dx)/2: yay ab·Δ/2, kapanış kirişi −ab·sinΔ/2
  C.area = () => (full ? Math.PI * a * b : (a * b / 2) * (D - Math.sin(D)));
  C.closest = (p, ext) => {
    if (full || ext) {
      const u = numClosest(C, p, t0, t0 + TAU, true), tt = t0 + norm(u - t0);
      return { t: tt <= t1 ? tt : null, pt: C.point(u) };
    }
    const t = numClosest(C, p, t0, t1, false);
    return { t, pt: C.point(t) };
  };
  return C;
}

function splineCurve(e) {
  const N = nurbsOf(e);
  if (!N) return null;
  const n = N.ctrl.length, p = N.deg, U = N.knots;
  const zs = e.controlPoints?.length === n ? e.controlPoints.map((q) => q.z ?? 0) : null;
  // homojen kontrol noktaları [xw, yw, zw, w] ve türev eğrisinin kontrol noktaları Q_i = p·(H_{i+1} − H_i)/(u_{i+p+1} − u_{i+1})
  const H = N.ctrl.map((q, i) => [q.x * N.w[i], q.y * N.w[i], (zs ? zs[i] : 0) * N.w[i], N.w[i]]);
  const D = [];
  for (let i = 0; i < n - 1; i++) { const den = U[i + p + 1] - U[i + 1]; D.push(den > 0 ? H[i + 1].map((v, j) => (p * (v - H[i][j])) / den) : [0, 0, 0, 0]); }
  const DU = U.slice(1, -1);
  const t0 = U[p], t1 = U[n];
  const span = (t) => { let k = p; while (k < n - 1 && t >= U[k + 1]) k++; return k; };
  const deBoor = (deg, Cp, K, k, t) => {
    const d = []; for (let j = 0; j <= deg; j++) d.push([...Cp[k - deg + j]]);
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = k - deg + j, den = K[i + deg + 1 - r] - K[i], a = den === 0 ? 0 : (t - K[i]) / den;
      d[j] = d[j].map((v, c) => (1 - a) * d[j - 1][c] + a * v);
    }
    return d[deg];
  };
  const hom = (t) => { t = clamp(t, t0, t1); const k = span(t); return [deBoor(p, H, U, k, t), p > 0 ? deBoor(p - 1, D, DU, k - 1, t) : [0, 0, 0, 0]]; };
  const point = (t) => { const [A] = hom(t); return [A[0] / A[3], A[1] / A[3], A[2] / A[3]]; };
  const deriv = (t) => { const [A, dA] = hom(t); const w = A[3]; return [0, 1, 2].map((j) => (dA[j] - (dA[3] * A[j]) / w) / w); };
  const nodes = [t0];
  for (let i = p; i < n; i++) { const a = U[i], b = U[i + 1]; if (b > a) for (let m = 1; m <= 16; m++) nodes.push(a + ((b - a) * m) / 16); }
  if (nodes.length < 2) return null;
  const ps = point(t0), pe = point(t1);
  const scale = Math.max(1, ...N.ctrl.map((q) => Math.max(Math.abs(q.x), Math.abs(q.y))));
  const geoClosed = Math.hypot(ps[0] - pe[0], ps[1] - pe[1], ps[2] - pe[2]) <= 1e-10 * scale;
  const planar = !zs || zs.every((v) => Math.abs(v - zs[0]) < 1e-12);
  const C = numeric({ kind: 'SPLINE', t0, t1, closed: (e.flag & 1) === 1 || geoClosed, planar, point, deriv }, nodes);
  C.area = () => {
    // ½∮((x−x₀) dy − (y−y₀) dx), başlangıç noktasına göre: kapanış kirişinin (bitiş → başlangıç) katkısı bu durumda sıfırdır
    let A = 0;
    const f = (t) => { const q = point(t), d = deriv(t); return (q[0] - ps[0]) * d[1] - (q[1] - ps[1]) * d[0]; };
    for (let i = 1; i < nodes.length; i++) A += gauss(f, nodes[i - 1], nodes[i]);
    return Math.abs(A / 2);
  };
  C.closest = (q, ext) => { const t = numClosest(C, q, t0, t1, false); return { t, pt: point(t) }; }; // SPLINE için uzatma yapılmaz
  return C;
}

const CURVE_CACHE = new WeakMap();
// Hızlı geometri imzası: eğriyi belirleyen alanların IEEE-754 bitlerinden iki 32 bitlik FNV-1a benzeri karma.
// (JSON.stringify 20 000 köşeli çoklu çizgide çağrı başına ~3 ms tutuyordu; bu imza ~0,05 ms.)
const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer);
function geomSig(e) {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  const mix = (v) => {
    F64[0] = typeof v === 'number' ? v : v == null ? NaN : Number(v);
    h1 = Math.imul(h1 ^ U32[0], 16777619); h1 = Math.imul(h1 ^ U32[1], 16777619);
    h2 = Math.imul(h2 ^ U32[1], 2246822519); h2 = Math.imul(h2 ^ U32[0], 3266489917);
  };
  const pt = (p) => { if (p) { mix(p.x); mix(p.y); mix(p.z); } else mix(null); };
  for (const k of ['radius', 'startAngle', 'endAngle', 'axisRatio', 'flag', 'degree', 'elevation']) mix(e[k]);
  for (const k of ['startPoint', 'endPoint', 'center', 'majorAxisEndPoint', 'extrusionDirection']) pt(e[k]);
  const arr = (a, f) => { mix(a ? a.length : -1); if (a) for (let i = 0; i < a.length; i++) f(a[i]); };
  arr(e.vertices, (v) => { mix(v.x); mix(v.y); mix(v.bulge); mix(v.flag); });
  arr(e.controlPoints, (v) => { pt(v); mix(v.weight); });
  arr(e.fitPoints, pt);
  arr(e.knots, mix);
  arr(e.weights, mix);
  return `${e.type}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}
/** Varlığın eğri tanımı (desteklenmeyen tür → null). Varlık nesnesi + geometri imzasıyla önbelleklenir. */
export function curveFor(e) {
  if (!e) return null;
  const sig = geomSig(e);
  const hit = CURVE_CACHE.get(e);
  if (hit && hit.sig === sig) return hit.c;
  let c = null;
  if (isTiltedOcs(e)) { const o = curveFor(planeCopy(e)); c = tiltedCurve(e, o); } else switch (e.type) {
    case 'LINE': c = lineCurve(e); break;
    case 'CIRCLE': c = circleArcCurve(e, true); break;
    case 'ARC': c = circleArcCurve(e, false); break;
    case 'LWPOLYLINE': case 'POLYLINE2D': c = polyCurve(e); break;
    case 'ELLIPSE': c = ellipseCurve(e); break;
    case 'SPLINE': c = splineCurve(e); break;
    default: c = null;
  }
  if (c) {
    const pts = [c.point(c.t0), c.point(c.t1)];
    c.scale = Math.max(1, c.length || 0, ...pts.flat().map(Math.abs));
    c.tol = 1e-8 * c.scale; // "eğri üzerinde" sayılma toleransı (bağıl)
  }
  CURVE_CACHE.set(e, { sig, c });
  return c;
}

/** Parametre aralıkta mı (çok küçük taşma kırpılır); değilse null */
export function inRange(C, t) {
  const eps = 1e-10 * Math.max(1, Math.abs(C.t0), Math.abs(C.t1));
  if (!(t >= C.t0 - eps && t <= C.t1 + eps)) return null;
  return clamp(t, C.t0, C.t1);
}
/** Eğri üzerindeki noktanın parametresi (eğri üzerinde değilse null) */
export function paramAtPoint(C, p) {
  const r = C.closest(p, false);
  if (r.t == null) return null;
  const d = Math.hypot(r.pt[0] - p[0], r.pt[1] - p[1], C.planar ? 0 : r.pt[2] - p[2]);
  return d <= C.tol ? r.t : null;
}

// ---------------------------------------------------------------- VARIANT / SAFEARRAY / VLA-OBJECT
export const VT = { EMPTY: 0, NULL: 1, INTEGER: 2, LONG: 3, SINGLE: 4, DOUBLE: 5, CURRENCY: 6, DATE: 7, STRING: 8, OBJECT: 9, ERROR: 10, BOOLEAN: 11, VARIANT: 12, DATAOBJECT: 13, DECIMAL: 14, BYTE: 17, ARRAY: 8192 };
const VLAX_TRUE = sym(':VLAX-TRUE'), VLAX_FALSE = sym(':VLAX-FALSE'), VLAX_NULL = sym(':VLAX-NULL');
/** AutoCAD ActiveX sayılamaları: AcColor (ACI) ve AcLineWeight (1/100 mm; −1/−2/−3 özel değerler) */
export const AC_CONST = {
  acByBlock: 0, acRed: 1, acYellow: 2, acGreen: 3, acCyan: 4, acBlue: 5, acMagenta: 6, acWhite: 7, acByLayer: 256,
  acLnWtByLayer: -1, acLnWtByBlock: -2, acLnWtByLwDefault: -3,
  ...Object.fromEntries(LW_TABLE.map((w) => ['acLnWt' + String(w).padStart(3, '0'), w])),
};

export class VlaObject {
  constructor(id, iface) { this.id = id; this.iface = iface; }
  toString() { return `#<VLA-OBJECT ${this.iface} ${this.id.toString(16).padStart(8, '0')}>`; }
}
export class SafeArray {
  /** dims: [[alt, üst], ...] (en çok 2 boyut), data: satır öncelikli düz dizi */
  constructor(type, dims, data) { this.type = type; this.dims = dims; this.data = data; }
  size(i) { return this.dims[i][1] - this.dims[i][0] + 1; }
  toString() { return '#<safearray...>'; }
}
export class Variant {
  constructor(type, value) { this.type = type; this.value = value; }
  toString() { return `#<variant ${this.type} ${this.value instanceof SafeArray ? '...' : show(this.value, true)}>`; }
}

const isInt = (v) => typeof v === 'bigint';
/** Değeri COM tipine uydurur (yalnız kayıpsız dönüşümler; aksi hata) */
function coerce(v, type) {
  switch (type) {
    case VT.EMPTY: case VT.NULL: return null;
    case VT.INTEGER: case VT.LONG: case VT.BYTE: {
      if (isInt(v)) return v;
      if (typeof v === 'number' && Number.isInteger(v)) return BigInt(v);
      return fail(t('tam sayı bekleniyordu: {value}', { value: show(v) }));
    }
    case VT.SINGLE: case VT.DOUBLE: case VT.CURRENCY: case VT.DATE: case VT.DECIMAL: return toNum(v);
    case VT.STRING: if (typeof v === 'string') return v; return fail(t('dize bekleniyordu: {x}', { x: show(v) }));
    case VT.BOOLEAN: return toBool(v) ? VLAX_TRUE : VLAX_FALSE;
    case VT.OBJECT: if (v == null || v instanceof VlaObject) return v; return fail(t('VLA-OBJECT bekleniyordu: {x}', { x: show(v) }));
    case VT.VARIANT: return v instanceof Variant ? v : makeVariant(v);
    default: return v;
  }
}
function toBool(v) {
  if (v instanceof Variant) v = v.value;
  if (v === VLAX_TRUE) return true;
  if (v === VLAX_FALSE || v == null) return false;
  if (typeof v === 'bigint') return v !== 0n;
  if (typeof v === 'number') return v !== 0;
  return truthy(v);
}
function inferType(v) {
  if (v == null) return VT.EMPTY;
  if (isInt(v)) return VT.LONG;
  if (typeof v === 'number') return VT.DOUBLE;
  if (typeof v === 'string') return VT.STRING;
  if (v instanceof VlaObject) return VT.OBJECT;
  if (v === VLAX_TRUE || v === VLAX_FALSE || v === T) return VT.BOOLEAN;
  if (v instanceof SafeArray) return VT.ARRAY | v.type;
  return fail(t('LISP değeri VARIANT\'a dönüştürülemez: {value}', { value: show(v) }));
}
export function makeVariant(v, type) {
  if (v instanceof Variant && type == null) return new Variant(v.type, v.value);
  if (v instanceof Variant) v = v.value;
  const vt = type == null ? inferType(v) : Number(type);
  if (vt & VT.ARRAY) { if (!(v instanceof SafeArray)) fail(t('dizi VARIANT için SAFEARRAY bekleniyordu')); return new Variant(vt, v); }
  return new Variant(vt, coerce(v, vt));
}
/** Tarayıcı belleğini korumak için eleman sınırı (VoltCAD kabulü; AutoCAD'de belge edilmiş bir sınır değildir) */
export const SAFEARRAY_MAX = 1e7;
const elemInit = (type) => (type === VT.INTEGER || type === VT.LONG || type === VT.BYTE ? 0n : type === VT.STRING ? '' : type === VT.BOOLEAN ? VLAX_FALSE : [VT.SINGLE, VT.DOUBLE, VT.CURRENCY, VT.DATE, VT.DECIMAL].includes(type) ? 0 : null);
export function makeSafeArray(type, dims) {
  if (!dims.length || dims.length > 2) fail(t('vlax-make-safearray: 1 ya da 2 boyut destekleniyor'));
  for (const [l, u] of dims) {
    if (!Number.isInteger(l) || !Number.isInteger(u)) fail(t('vlax-make-safearray: sınırlar tam sayı olmalı'));
    if (!(u >= l)) fail(t('vlax-make-safearray: üst sınır alt sınırdan küçük'));
  }
  const sa = new SafeArray(type, dims, []);
  const cnt = dims.reduce((s, _, i) => s * sa.size(i), 1);
  if (cnt > SAFEARRAY_MAX) fail(t('vlax-make-safearray: dizi çok büyük ({cnt} eleman; sınır {max})', { cnt, max: SAFEARRAY_MAX }));
  sa.data = Array.from({ length: cnt }, () => elemInit(type));
  return sa;
}
/** SAFEARRAY → LISP listesi (2 boyutta liste listesi) */
export function safeArrayToList(sa) {
  if (sa.dims.length === 1) return sa.data.length ? [...sa.data] : null;
  const cols = sa.size(1), out = [];
  for (let i = 0; i < sa.size(0); i++) out.push(sa.data.slice(i * cols, (i + 1) * cols));
  return out.length ? out : null;
}
const doubles = (vals) => new Variant(VT.ARRAY | VT.DOUBLE, new SafeArray(VT.DOUBLE, [[0, vals.length - 1]], vals.map(Number)));
export const point3Variant = (p) => doubles([p[0], p[1], p[2] ?? 0]);

/** VARIANT / SAFEARRAY / liste → düz sayı listesi */
function numbersOf(v) {
  if (v instanceof Variant) v = v.value;
  if (v instanceof SafeArray) return v.data.map(toNum);
  const a = asList(v);
  return a.flatMap((x) => (Array.isArray(x) ? x.map(toNum) : [toNum(x)]));
}
function pointArg(v, prop) {
  const a = numbersOf(v);
  if (a.length !== 2 && a.length !== 3) fail(t('{prop}: 2 ya da 3 bileşenli nokta bekleniyordu', { prop }));
  return { x: a[0], y: a[1], z: a[2] ?? 0 };
}
const numArg = (v) => toNum(v instanceof Variant ? v.value : v);
const intArg = (v) => { const x = v instanceof Variant ? v.value : v; if (isInt(x)) return Number(x); if (typeof x === 'number' && Number.isInteger(x)) return x; return fail(t('tam sayı bekleniyordu: {value}', { value: show(x) })); };
const strArg = (v) => { const x = v instanceof Variant ? v.value : v; if (typeof x !== 'string') fail(t('dize bekleniyordu: {x}', { x: show(x) })); return x; };

/** VLA değerini "vlax-get" gibi doğal LISP değerine çevirir */
export function toLisp(v) {
  if (v instanceof Variant) v = v.value;
  if (v instanceof SafeArray) return safeArrayToList(v);
  if (v === VLAX_TRUE) return -1n;
  if (v === VLAX_FALSE) return 0n;
  return v;
}

// ---------------------------------------------------------------- Nesne adları ve özellikler
const OBJECT_NAME = {
  LINE: 'AcDbLine', ARC: 'AcDbArc', CIRCLE: 'AcDbCircle', LWPOLYLINE: 'AcDbPolyline', POLYLINE2D: 'AcDb2dPolyline', POLYLINE3D: 'AcDb3dPolyline',
  ELLIPSE: 'AcDbEllipse', SPLINE: 'AcDbSpline', TEXT: 'AcDbText', MTEXT: 'AcDbMText', INSERT: 'AcDbBlockReference', POINT: 'AcDbPoint',
  HATCH: 'AcDbHatch', LEADER: 'AcDbLeader', MULTILEADER: 'AcDbMLeader', MLEADER: 'AcDbMLeader', XLINE: 'AcDbXline', RAY: 'AcDbRay',
  '3DFACE': 'AcDbFace', ATTDEF: 'AcDbAttributeDefinition', IMAGE: 'AcDbRasterImage', ACAD_TABLE: 'AcDbTable', MLINE: 'AcDbMline',
  WIPEOUT: 'AcDbWipeout', VIEWPORT: 'AcDbViewport', ARC_DIMENSION: 'AcDbArcDimension', LARGE_RADIAL_DIMENSION: 'AcDbRadialDimensionLarge',
};
// DXF DIMENSION grup 70 alt tipi (0..6)
const DIM_NAME = ['AcDbRotatedDimension', 'AcDbAlignedDimension', 'AcDb2LineAngularDimension', 'AcDbDiametricDimension', 'AcDbRadialDimension', 'AcDb3PointAngularDimension', 'AcDbOrdinateDimension'];
const IFACE = {
  LINE: 'IAcadLine', ARC: 'IAcadArc', CIRCLE: 'IAcadCircle', LWPOLYLINE: 'IAcadLWPolyline', POLYLINE2D: 'IAcadPolyline', POLYLINE3D: 'IAcad3DPolyline',
  ELLIPSE: 'IAcadEllipse', SPLINE: 'IAcadSpline', TEXT: 'IAcadText', MTEXT: 'IAcadMText', INSERT: 'IAcadBlockReference', POINT: 'IAcadPoint',
  HATCH: 'IAcadHatch', LEADER: 'IAcadLeader', MULTILEADER: 'IAcadMLeader', MLEADER: 'IAcadMLeader', XLINE: 'IAcadXline', RAY: 'IAcadRay',
  DIMENSION: 'IAcadDimension',
};
export function objectName(e) {
  if (e.type === 'DIMENSION') return DIM_NAME[(e.dimensionType ?? 0) & 15] || 'AcDbDimension';
  return OBJECT_NAME[e.type] || 'AcDbEntity';
}
const ifaceOf = (e) => IFACE[e?.type] || 'IAcadEntity';

const LT_SPECIAL = { BYLAYER: 'ByLayer', BYBLOCK: 'ByBlock', CONTINUOUS: 'Continuous' };
function lineweightGet(e) {
  const i = e.lineweight;
  if (i == null || i === 29 || i === -1) return -1; // acLnWtByLayer
  if (i === 30 || i === -2) return -2;              // acLnWtByBlock
  if (i === 31 || i === -3) return -3;              // acLnWtByLwDefault
  if (i >= 0 && i < LW_TABLE.length) return LW_TABLE[i];
  return i > 31 ? i : -1;
}
function colorGet(e) {
  const ci = e.colorIndex;
  if (ci == null) return 256;
  if (ci >= 0 && ci <= 256) return ci;
  if (e.color != null && e.color >= 0) return nearestAci(rgbIntToHex(e.color)); // gerçek renk → en yakın ACI
  if (e._hex) return nearestAci(e._hex);
  return 256;
}

const LINEAR = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE'];
const curveOf = (e) => curveFor(e) || fail(t('eğri tanımı oluşturulamadı: {type}', { type: e.type }));
const mirrorX = (e) => flipped(e) && (e.type === 'CIRCLE' || e.type === 'ARC'); // OCS z=−1: merkez x'i ters işaretli saklanır
const hasDir = (e) => !!(e.direction && (e.direction.x || e.direction.y));

/**
 * Özellik tablosu: types (null = tüm nesneler), get(e, ctx), set(e, değer, ctx) (yoksa salt okunur),
 * setTypes (set'in geçerli olduğu türler; yoksa types).
 */
export const PROPS = {
  Layer: { types: null, get: (e) => e.layer || '0', set: (e, v, ctx) => { const n = strArg(v); const L = [...ctx.doc.layers.values()].find((x) => x.name.toUpperCase() === n.toUpperCase()); if (!L) fail(t('katman yok: {n}', { n })); e.layer = L.name; } },
  Color: { types: null, get: (e) => BigInt(colorGet(e)), set: (e, v) => { const c = intArg(v); if (c < 0 || c > 256) fail(t('Color: 0..256 arası ACI bekleniyordu')); e.colorIndex = c; delete e.color; delete e._hex; } },
  Linetype: {
    types: null,
    get: (e, ctx) => { const u = (e.lineType || 'BYLAYER').toUpperCase(); return LT_SPECIAL[u] || ctx.doc.ltypes.get(u)?.name || e.lineType; },
    set: (e, v, ctx) => { const u = strArg(v).toUpperCase(); if (!LT_SPECIAL[u] && !ctx.doc.ltypes.has(u)) fail(t('çizgi tipi yüklü değil: {name}', { name: v })); e.lineType = u; },
  },
  Lineweight: {
    types: null, get: (e) => BigInt(lineweightGet(e)),
    set: (e, v) => { const w = intArg(v); const map = { '-1': 29, '-2': 30, '-3': 31 }; if (map[w] != null) { e.lineweight = map[w]; return; } const i = LW_TABLE.indexOf(w); if (i < 0) fail(t('Lineweight: geçersiz değer {w} (AcLineWeight: -3, -2, -1, {values})', { w, values: LW_TABLE.join(', ') })); e.lineweight = i; },
  },
  ObjectName: { types: null, get: (e) => objectName(e) },
  Handle: { types: null, get: (e, ctx) => ctx.handleOf() },
  StartPoint: {
    types: ['LINE', 'ARC', 'ELLIPSE'], setTypes: ['LINE'],
    get: (e) => point3Variant(e.type === 'LINE' ? [e.startPoint.x, e.startPoint.y, e.startPoint.z ?? 0] : (() => { const C = curveOf(e); return C.point(C.t0); })()),
    set: (e, v) => { e.startPoint = pointArg(v, 'StartPoint'); },
  },
  EndPoint: {
    types: ['LINE', 'ARC', 'ELLIPSE'], setTypes: ['LINE'],
    get: (e) => point3Variant(e.type === 'LINE' ? [e.endPoint.x, e.endPoint.y, e.endPoint.z ?? 0] : (() => { const C = curveOf(e); return C.point(C.t1); })()),
    set: (e, v) => { e.endPoint = pointArg(v, 'EndPoint'); },
  },
  Center: {
    types: ['CIRCLE', 'ARC', 'ELLIPSE'],
    // OCS z=−1 daire/yayda merkez OCS'de saklanır: WCS = (−x, y, −z)
    get: (e) => { const s = mirrorX(e) ? -1 : 1; return point3Variant([s * e.center.x, e.center.y, s * (e.center.z ?? 0)]); },
    set: (e, v) => { const p = pointArg(v, 'Center'); if (mirrorX(e)) { p.x = -p.x; p.z = -p.z; } e.center = p; },
  },
  Radius: { types: ['CIRCLE', 'ARC'], get: (e) => e.radius, set: (e, v) => { const r = numArg(v); if (!(r > 0)) fail(t('Radius: pozitif olmalı')); e.radius = r; } },
  Length: { types: ['LINE', 'LWPOLYLINE', 'POLYLINE2D'], get: (e) => curveOf(e).length },
  ArcLength: { types: ['ARC'], get: (e) => curveOf(e).length },
  Circumference: { types: ['CIRCLE'], get: (e) => TAU * e.radius, set: (e, v) => { const c = numArg(v); if (!(c > 0)) fail(t('Circumference: pozitif olmalı')); e.radius = c / TAU; } },
  Area: {
    types: ['CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'POLYLINE2D', 'SPLINE'], setTypes: ['CIRCLE'],
    get: (e) => curveOf(e).area(),
    set: (e, v) => { const a = numArg(v); if (!(a > 0)) fail(t('Area: pozitif olmalı')); e.radius = Math.sqrt(a / Math.PI); },
  },
  TextString: { types: ['TEXT', 'MTEXT'], get: (e) => e.text ?? '', set: (e, v) => { e.text = strArg(v); } },
  Height: { types: ['TEXT', 'MTEXT'], get: (e) => e.textHeight, set: (e, v) => { const h = numArg(v); if (!(h > 0)) fail(t('Height: pozitif olmalı')); e.textHeight = h; } },
  InsertionPoint: {
    types: ['TEXT', 'MTEXT', 'INSERT'],
    get: (e) => { const p = e.type === 'TEXT' ? e.startPoint : e.insertionPoint; return point3Variant([p?.x ?? 0, p?.y ?? 0, p?.z ?? 0]); },
    set: (e, v) => {
      const p = pointArg(v, 'InsertionPoint');
      if (e.type !== 'TEXT') { e.insertionPoint = p; return; }
      // TEXT: hizalama noktası (11) da aynı ötelemeyle taşınır; yazının geometrisi korunur
      const o = P3(e.startPoint), dx = p.x - o.x, dy = p.y - o.y, dz = p.z - o.z;
      e.startPoint = p;
      if (e.endPoint) e.endPoint = { x: e.endPoint.x + dx, y: e.endPoint.y + dy, z: (e.endPoint.z ?? 0) + dz };
    },
  },
  // MTEXT'te yön, varsa x ekseni yön vektöründen (DXF 11) okunur (geometry.js çizimiyle aynı); yazarken ikisi birlikte güncellenir
  Rotation: {
    types: ['TEXT', 'MTEXT', 'INSERT'],
    get: (e) => (e.type === 'MTEXT' && hasDir(e) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0),
    set: (e, v) => { const r = numArg(v); e.rotation = r; if (e.type === 'MTEXT' && hasDir(e)) e.direction = { x: Math.cos(r), y: Math.sin(r), z: e.direction.z ?? 0 }; },
  },
  Closed: {
    types: ['LWPOLYLINE', 'POLYLINE2D', 'SPLINE'], setTypes: ['LWPOLYLINE', 'POLYLINE2D'],
    get: (e) => (e.type === 'SPLINE' ? curveOf(e).closed : (e.flag & 1) === 1) ? VLAX_TRUE : VLAX_FALSE,
    set: (e, v) => { e.flag = toBool(v) ? (e.flag || 0) | 1 : (e.flag || 0) & ~1; },
  },
  Coordinates: {
    types: ['LWPOLYLINE', 'POINT'],
    get: (e) => (e.type === 'POINT' ? doubles([e.position?.x ?? 0, e.position?.y ?? 0, e.position?.z ?? 0]) : doubles((e.vertices || []).flatMap((q) => [q.x, q.y]))),
    set: (e, v) => {
      const a = numbersOf(v);
      if (e.type === 'POINT') { if (a.length !== 3 && a.length !== 2) fail(t('Coordinates: POINT için 3 değer bekleniyordu')); e.position = { x: a[0], y: a[1], z: a[2] ?? 0 }; return; }
      if (a.length < 4 || a.length % 2) fail(t('Coordinates: LWPOLYLINE için çift sayıda (en az 4) değer bekleniyordu'));
      const old = e.vertices || [];
      e.vertices = [];
      for (let i = 0; i < a.length / 2; i++) e.vertices.push({ ...(old[i] || { bulge: 0 }), x: a[2 * i], y: a[2 * i + 1] }); // var olan köşelerin bulge/genişliği korunur
    },
  },
};
let PROP_BY_UPPER = null; // ilk kullanımda (src/vlaapp.js tabloyu genişletir)
const propName = (p) => { const n = p instanceof Sym ? p.name : typeof p === 'string' ? p : fail(t('özellik adı bekleniyordu: {value}', { value: show(p) })); PROP_BY_UPPER ||= new Map(Object.keys(PROPS).map((k) => [k.toUpperCase(), k])); return PROP_BY_UPPER.get(n.toUpperCase()) || n; };
const hasProp = (P, e) => P && (!P.types || P.types.includes(e.type)) && (!P.when || P.when(e));
const canSet = (P, e) => hasProp(P, e) && P.set && (P.setTypes || P.types || [e.type]).includes(e.type);

// ---------------------------------------------------------------- LISP kurulumu
/**
 * Yorumlayıcıya Visual LISP işlevlerini ekler.
 * host: { doc } — doc.items/order/layers/ltypes ve commit tabanlı modifyIds/deleteIds kullanılır.
 */
export function installVlisp(lisp, host) {
  const d = (n, f) => lisp.def(n, f);
  const doc = () => host.doc;
  const objs = new Map(); // id → VlaObject (aynı nesne için aynı sarmalayıcı: eq çalışır)
  const vla = (id) => { let o = objs.get(id); if (!o) { o = new VlaObject(id, typeof id === 'string' ? app.ifaceOf(id) : ifaceOf(doc().items.get(id)?.e)); objs.set(id, o); } return o; };
  const itemOf = (x, fn) => {
    const id = x instanceof Ename || x instanceof VlaObject ? x.id : fail(t('{fn}: hatalı bağımsız değişken tipi: nesne adı ya da VLA-OBJECT bekleniyordu: {value}', { fn, value: show(x) }));
    if (typeof id === 'string') return app.ref({ id }); // öznitelik ya da blok içeriği
    return doc().items.get(id) || fail(t('{fn}: nesne silinmiş ya da bulunamadı', { fn }));
  };
  const vlaItem = (x, fn) => { if (!(x instanceof VlaObject)) fail(t('{fn}: hatalı bağımsız değişken tipi: VLA-OBJECT bekleniyordu: {value}', { fn, value: show(x) })); return itemOf(x, fn); };
  const curveArg = (x, fn) => {
    const it = itemOf(x, fn);
    if (!LINEAR.includes(it.e.type)) fail(t('{fn}: eğri nesnesi bekleniyordu ({object})', { fn, object: objectName(it.e) }));
    return curveFor(it.e) || fail(t('{fn}: eğri tanımı geçersiz ({type})', { fn, type: it.e.type }));
  };
  const ptOut = (p) => [p[0], p[1], p[2] ?? 0];
  const ptIn = (v) => { const a = asList(v); if (a.length < 2) fail(t('hatalı nokta: {value}', { value: show(v) })); return [toNum(a[0]), toNum(a[1]), a.length > 2 ? toNum(a[2]) : 0]; };

  // Tutamacı olmayan (VoltCAD'de yeni çizilmiş) nesneye ilk sorguda benzersiz onaltılık tutamaç atanır
  const handleOf = (it) => {
    if (it.e.handle) return String(it.e.handle);
    let max = 0n;
    const take = (h) => { if (typeof h === 'string' && /^[0-9A-F]+$/i.test(h)) { const v = BigInt('0x' + h); if (v > max) max = v; } };
    for (const x of doc().items.values()) take(x.e.handle);
    for (const b of doc().blocks.values()) take(b.handle);
    it.e.handle = (max + 1n).toString(16).toUpperCase();
    return it.e.handle;
  };
  const ctxOf = (it) => ({ doc: doc(), id: it.id, handleOf: () => handleOf(it) });

  const getProp = (x, prop, fn) => {
    if (app.isRef(x) && !app.isEnt(x)) return app.getX(x, propName(prop));
    const it = vlaItem(x, fn), name = propName(prop), P = PROPS[name];
    if (!hasProp(P, it.e)) fail(t('ActiveX sunucusu hata döndürdü: bilinmeyen ad: {name} ({object})', { name, object: objectName(it.e) }));
    return P.get(it.e, ctxOf(it));
  };
  const putProp = (x, prop, v, fn) => {
    if (app.isRef(x) && !app.isEnt(x)) return app.putX(x, propName(prop), v);
    const it = vlaItem(x, fn), name = propName(prop), P = PROPS[name];
    if (!hasProp(P, it.e)) fail(t('ActiveX sunucusu hata döndürdü: bilinmeyen ad: {name} ({object})', { name, object: objectName(it.e) }));
    if (!canSet(P, it.e)) fail(t('ActiveX sunucusu hata döndürdü: {name} salt okunur ({object})', { name, object: objectName(it.e) }));
    if (doc().isLocked?.(it)) fail(t('nesne kilitli katmanda: {layer}', { layer: it.e.layer }));
    const ctx = ctxOf(it);
    if (it.write) it.write(`VLA ${name}`, (e) => P.set(e, v, ctx)); else doc().modifyIds(`VLA ${name}`, [it.id], (e) => P.set(e, v, ctx));
    return null;
  };

  const app = installVlaApp(lisp, host, { vla, curveFor });
  lisp.vlaGet = (o, n) => getProp(o, n, 'vla-get-' + n); lisp.vlaPut = (o, n, v) => putProp(o, n, v, 'vla-put-' + n);

  // --- genel
  d('VL-LOAD-COM', () => null);
  for (const [k, v] of Object.entries(VT)) lisp.globals.set(sym('VLAX-VB' + k), BigInt(v));
  for (const s of [VLAX_TRUE, VLAX_FALSE, VLAX_NULL]) lisp.globals.set(s, s); // kendini değerlendiren anahtar semboller
  for (const [k, v] of Object.entries(AC_CONST)) lisp.globals.set(sym(k), BigInt(v)); // ActiveX tip kitaplığı sayılamaları (acRed, acLnWt025 …)
  const prevType = lisp.globals.get(sym('TYPE'));
  d('TYPE', (a, ip) => (a[0] instanceof VlaObject ? sym('VLA-OBJECT') : a[0] instanceof Variant ? sym('VARIANT') : a[0] instanceof SafeArray ? sym('SAFEARRAY') : prevType(a, ip)));

  // --- nesne dönüşümleri
  d('VLAX-ENAME->VLA-OBJECT', ([en]) => { if (en instanceof Ename && typeof en.id === 'string') { if (!lisp.resolveEname(en)) fail(t('{fn}: nesne silinmiş ya da bulunamadı', { fn: 'vlax-ename->vla-object' })); return vla(en.id); } const it = itemOf(en instanceof Ename ? en : fail(t('vlax-ename->vla-object: nesne adı bekleniyordu: {value}', { value: show(en) })), 'vlax-ename->vla-object'); return vla(it.id); });
  d('VLAX-VLA-OBJECT->ENAME', ([o]) => { if (!(o instanceof VlaObject)) fail(t('{fn}: hatalı bağımsız değişken tipi: VLA-OBJECT bekleniyordu: {value}', { fn: 'vlax-vla-object->ename', value: show(o) })); return new Ename(o.id); });
  d('VLAX-ERASED-P', ([o]) => (o instanceof VlaObject || o instanceof Ename ? (typeof o.id === 'string' ? (o.id.startsWith('X|') || lisp.resolveEname(new Ename(o.id)) ? null : T) : doc().items.has(o.id) ? null : T) : fail('vlax-erased-p: VLA-OBJECT bekleniyordu')));
  d('VLAX-RELEASE-OBJECT', () => null);

  // --- eğri işlevleri
  d('VLAX-CURVE-GETSTARTPARAM', ([c]) => curveArg(c, 'vlax-curve-getStartParam').t0);
  d('VLAX-CURVE-GETENDPARAM', ([c]) => curveArg(c, 'vlax-curve-getEndParam').t1);
  d('VLAX-CURVE-GETSTARTPOINT', ([c]) => { const C = curveArg(c, 'vlax-curve-getStartPoint'); return ptOut(C.point(C.t0)); });
  d('VLAX-CURVE-GETENDPOINT', ([c]) => { const C = curveArg(c, 'vlax-curve-getEndPoint'); return ptOut(C.point(C.t1)); });
  d('VLAX-CURVE-ISCLOSED', ([c]) => (curveArg(c, 'vlax-curve-isClosed').closed ? T : null));
  d('VLAX-CURVE-GETAREA', ([c]) => curveArg(c, 'vlax-curve-getArea').area());
  d('VLAX-CURVE-GETDISTATPARAM', ([c, t]) => { const C = curveArg(c, 'vlax-curve-getDistAtParam'); const u = inRange(C, toNum(t)); return u == null ? null : C.distAt(u); });
  d('VLAX-CURVE-GETPOINTATPARAM', ([c, t]) => { const C = curveArg(c, 'vlax-curve-getPointAtParam'); const u = inRange(C, toNum(t)); return u == null ? null : ptOut(C.point(u)); });
  d('VLAX-CURVE-GETFIRSTDERIV', ([c, t]) => { const C = curveArg(c, 'vlax-curve-getFirstDeriv'); const u = inRange(C, toNum(t)); return u == null ? null : ptOut(C.deriv(u)); });
  const sIn = (C, s) => { const eps = 1e-10 * Math.max(1, C.length); s = toNum(s); return s < -eps || s > C.length + eps ? null : clamp(s, 0, C.length); };
  d('VLAX-CURVE-GETPARAMATDIST', ([c, s]) => { const C = curveArg(c, 'vlax-curve-getParamAtDist'); const v = sIn(C, s); return v == null ? null : C.paramAt(v); });
  d('VLAX-CURVE-GETPOINTATDIST', ([c, s]) => { const C = curveArg(c, 'vlax-curve-getPointAtDist'); const v = sIn(C, s); return v == null ? null : ptOut(C.point(C.paramAt(v))); });
  d('VLAX-CURVE-GETPARAMATPOINT', ([c, p]) => paramAtPoint(curveArg(c, 'vlax-curve-getParamAtPoint'), ptIn(p)));
  d('VLAX-CURVE-GETDISTATPOINT', ([c, p]) => { const C = curveArg(c, 'vlax-curve-getDistAtPoint'); const t = paramAtPoint(C, ptIn(p)); return t == null ? null : C.distAt(t); });
  /** Yalnız dünya Z yönündeki izdüşüm: düzlemsel eğride en yakın noktayla aynıdır */
  d('VLAX-CURVE-GETCLOSESTPOINTTOPROJECTION', ([c, p, n, ext]) => { const N = ptIn(n); if (Math.abs(N[0]) > 1e-9 || Math.abs(N[1]) > 1e-9 || !N[2]) fail(t('vlax-curve-getClosestPointToProjection: yalnız Z ekseni yönü desteklenir')); return ptOut(curveArg(c, 'vlax-curve-getClosestPointToProjection').closest(ptIn(p), truthy(ext)).pt); });
  d('VLAX-CURVE-GETSECONDDERIV', ([c, t]) => {
    const C = curveArg(c, 'vlax-curve-getSecondDeriv'), u = inRange(C, toNum(t)); if (u == null) return null;
    const h = Math.max(1e-6, (C.t1 - C.t0) * 1e-6), a = Math.max(C.t0, u - h), b = Math.min(C.t1, u + h), A = C.deriv(a), B = C.deriv(b); return ptOut(A.map((v, i) => (B[i] - v) / (b - a)));
  });
  d('VLAX-CURVE-ISPERIODIC', ([c]) => { const C = curveArg(c, 'vlax-curve-isPeriodic'); return C.closed && /CIRCLE|ELLIPSE/.test(C.kind) ? T : null; });
  d('VLAX-CURVE-ISPLANAR', ([c]) => { curveArg(c, 'vlax-curve-isPlanar'); return T; });
  d('VLAX-VARIANT-CHANGE-TYPE', ([v, ty]) => { if (!(v instanceof Variant)) fail(t('{fn}: VARIANT bekleniyordu: {x}', { fn: 'vlax-variant-change-type', x: show(v) })); const k = Number(ty); return makeVariant(k === VT.STRING && typeof v.value !== 'string' ? show(v.value) : v.value, k); });
  d('VLAX-CURVE-GETCLOSESTPOINTTO', ([c, p, ext]) => ptOut(curveArg(c, 'vlax-curve-getClosestPointTo').closest(ptIn(p), truthy(ext)).pt));

  // --- özellikler
  d('VLAX-GET-PROPERTY', ([o, p]) => getProp(o, p, 'vlax-get-property'));
  d('VLAX-PUT-PROPERTY', ([o, p, v]) => putProp(o, p, v, 'vlax-put-property'));
  d('VLAX-GET', ([o, p]) => toLisp(getProp(o, p, 'vlax-get')));
  d('VLAX-PUT', ([o, p, v]) => putProp(o, p, v, 'vlax-put'));
  d('VLAX-PROPERTY-AVAILABLE-P', ([o, p, chk]) => { if (app.isRef(o) && !app.isEnt(o)) { if (truthy(chk)) return app.canPut(o, propName(p)) ? T : null; try { app.getX(o, propName(p)); return T; } catch { return null; } } const it = vlaItem(o, 'vlax-property-available-p'); const P = PROPS[propName(p)]; return (truthy(chk) ? canSet(P, it.e) : hasProp(P, it.e)) ? T : null; });
  for (const name of Object.keys(PROPS)) { // ek özellikler: src/vlaapp.js
    const up = name.toUpperCase();
    d('VLA-GET-' + up, ([o]) => getProp(o, name, 'vla-get-' + name));
    if (PROPS[name].set) d('VLA-PUT-' + up, ([o, v]) => putProp(o, name, v, 'vla-put-' + name));
  }

  // --- VARIANT / SAFEARRAY
  d('VLAX-3D-POINT', (a) => { const v = a.length === 1 ? asList(a[0]).map(toNum) : a.map(toNum); if (v.length < 2) fail(t('vlax-3D-point: en az 2 koordinat bekleniyordu')); return point3Variant([v[0], v[1], v[2] ?? 0]); });
  d('VLAX-MAKE-VARIANT', ([v, t]) => makeVariant(v ?? null, t == null ? null : Number(t)));
  d('VLAX-VARIANT-VALUE', ([v]) => (v instanceof Variant ? v.value : fail(t('{fn}: VARIANT bekleniyordu: {x}', { fn: 'vlax-variant-value', x: show(v) }))));
  d('VLAX-VARIANT-TYPE', ([v]) => (v instanceof Variant ? BigInt(v.type) : fail(t('{fn}: VARIANT bekleniyordu: {x}', { fn: 'vlax-variant-type', x: show(v) }))));
  d('VLAX-MAKE-SAFEARRAY', ([type, ...bounds]) => {
    const dims = bounds.map((b) => { const l = b?.car ?? asList(b)[0], u = b?.cdr ?? asList(b)[1]; return [Number(l), Number(u)]; });
    return makeSafeArray(Number(type), dims);
  });
  const sa = (x, fn) => (x instanceof Variant && x.value instanceof SafeArray ? x.value : x instanceof SafeArray ? x : fail(t('{fn}: SAFEARRAY bekleniyordu: {x}', { fn, x: show(x) })));
  const offset = (A, idx, fn) => {
    if (idx.length !== A.dims.length) fail(t('{fn}: {n} indis bekleniyordu', { fn, n: A.dims.length }));
    let o = 0;
    idx.forEach((v, k) => { const i = Number(v); const [l, u] = A.dims[k]; if (!(i >= l && i <= u)) fail(t('{fn}: indis sınır dışında: {i}', { fn, i })); o = o * A.size(k) + (i - l); });
    return o;
  };
  d('VLAX-SAFEARRAY-FILL', ([x, l]) => {
    const A = sa(x, 'vlax-safearray-fill');
    const vals = A.dims.length === 1 ? asList(l) : asList(l).flatMap((row) => { const r = asList(row); if (r.length !== A.size(1)) fail(t('vlax-safearray-fill: satır uzunluğu hatalı')); return r; });
    if (vals.length > A.data.length) fail(t('vlax-safearray-fill: çok fazla eleman'));
    vals.forEach((v, i) => { A.data[i] = coerce(v, A.type); });
    return x;
  });
  d('VLAX-SAFEARRAY->LIST', ([x]) => safeArrayToList(sa(x, 'vlax-safearray->list')));
  d('VLAX-SAFEARRAY-GET-ELEMENT', ([x, ...idx]) => { const A = sa(x, 'vlax-safearray-get-element'); return A.data[offset(A, idx, 'vlax-safearray-get-element')]; });
  d('VLAX-SAFEARRAY-PUT-ELEMENT', ([x, ...rest]) => { const A = sa(x, 'vlax-safearray-put-element'); const v = rest.pop(); A.data[offset(A, rest, 'vlax-safearray-put-element')] = coerce(v, A.type); return v; });
  d('VLAX-SAFEARRAY-GET-DIM', ([x]) => BigInt(sa(x, 'vlax-safearray-get-dim').dims.length));
  const bound = (k, fn) => ([x, dim]) => { const A = sa(x, fn); const i = Number(dim) - 1; if (!A.dims[i]) fail(t('{fn}: boyut yok: {dim}', { fn, dim })); return BigInt(A.dims[i][k]); };
  d('VLAX-SAFEARRAY-GET-L-BOUND', bound(0, 'vlax-safearray-get-l-bound'));
  d('VLAX-SAFEARRAY-GET-U-BOUND', bound(1, 'vlax-safearray-get-u-bound'));
  d('VLAX-SAFEARRAY-TYPE', ([x]) => BigInt(sa(x, 'vlax-safearray-type').type));
  return { vla, curveFor };
}
