// SPLINEDIT geometrisi (saf, DOM yok). Komut: src/commands/splinedit.js · Belge: docs/features/duzenleme-secenekleri.md
// SPDX-License-Identifier: GPL-3.0-or-later
// Her işlev yeni bir SPLINE döndürür (kaynak değişmez) ya da null: yapılamadı.
import { nurbsOf, insertKnot, subNurbs, curveOf, nearestParam } from './curves.js';
import { fitDefined, fitTwin } from './splinefit.js';
import { fitParams, fitSpline } from './cmdgeom.js';
import { beziersOf, splineOf, elevate } from './joincurves.js';
import { applyGripOption, stretchByGrips } from './grips.js';

const clone = (o) => structuredClone(o);
export const isClosed = (e) => (e.flag & 1) === 1;
export const hasFit = (e) => fitDefined(e);
const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 1e-9 * Math.max(1, Math.abs(a.x), Math.abs(a.y));

/** N = {deg, ctrl, knots, w} → e'nin yeni tanımı; uydurma verisi düşer */
function withNurbs(e, N, flag = e.flag || 0) {
  const x = clone(e), rational = N.w.some((v) => Math.abs(v - N.w[0]) > 1e-12 * Math.abs(N.w[0]));
  Object.assign(x, { flag: (flag & ~(2 | 4)) | 8 | (rational ? 4 : 0), degree: N.deg, knots: [...N.knots], controlPoints: N.ctrl.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 })), weights: N.w.map((v) => v / N.w[0]), fitPoints: [], numberOfFitPoints: 0 });
  delete x.startTangent; delete x.endTangent;
  if ('numberOfControlPoints' in x) x.numberOfControlPoints = x.controlPoints.length;
  if ('numberOfKnots' in x) x.numberOfKnots = x.knots.length;
  return x;
}
/** Uçları sabit (katlı düğümlü) eşdeğer eğri: periyodik eğride de ilk ve son denetim noktası eğrinin ucundadır */
function clamped(e) { const N = nurbsOf(e); return N && subNurbs(N, N.knots[N.deg], N.knots[N.ctrl.length]); }
/** Denetim noktalı biçim (uydurma verisi atılır; biçim değişmez) */
export function purgeFit(e) { const N = clamped(e); return N && withNurbs(e, N); }
/** Denetim noktası düzenlemeye hazır eğri */
export const cvForm = (e) => (e.controlPoints?.length >= 2 && !(isClosed(e) && !same(e.controlPoints[0], e.controlPoints.at(-1))) ? e : purgeFit(e));

/** Uydurma noktalarından yeniden kurar; düğüm kuralı eldeki eğriden okunur. pts: [{x, y, z}] */
function refit(e, pts, { closed = isClosed(e), t0 = null, t1 = null } = {}) {
  const z = pts[0].z || 0;
  if (pts.some((p) => Math.abs((p.z || 0) - z) > 1e-9)) return null; // 3B uydurma eğrisi: z yitmesin
  const Q = through(e), U = e.knots || [];
  let knots = 0;
  if (U.length === Q.length + 6) {
    const u = U.slice(3, Q.length + 3), rel = (a) => a.map((v) => (v - a[0]) / (a.at(-1) - a[0]));
    knots = [0, 1, 2].find((k) => { const r = rel(fitParams(Q.map((p) => [p.x, p.y]), k)); return rel(u).every((v, i) => Math.abs(v - r[i]) < 1e-3); }) ?? 0;
  }
  const S = fitSpline(pts.map((p) => [p.x, p.y]), { knots, closed, t0, t1 });
  if (!S) return null;
  const x = withNurbs(e, { deg: S.degree, ctrl: S.controlPoints.map((p) => ({ ...p, z })), knots: S.knots, w: S.controlPoints.map(() => 1) }, closed ? (e.flag || 0) | 1 : (e.flag || 0) & ~1);
  x.fitPoints = pts.map((p) => ({ x: p.x, y: p.y, z })); x.numberOfFitPoints = pts.length;
  return x;
}
const through = (e) => { const f = e.fitPoints.map((p) => ({ ...p })); if (isClosed(e) && !fitTwin(e)) f.push({ ...f[0] }); return f; };
const openFit = (e) => e.fitPoints.slice(0, fitTwin(e) ? -1 : undefined);

/** Kapat: uydurma eğrisi periyodik olur; denetim noktalı eğriye iki uca teğet bir parça eklenir (eldeki biçim değişmez) */
export function closeSpline(e) {
  if (isClosed(e)) return null;
  if (hasFit(e)) {
    const f = e.fitPoints, ends = same(f[0], f.at(-1)), pts = ends ? f.slice(0, -1) : f;
    if (pts.length >= 3) return refit(e, pts, { closed: true });
  }
  const B = beziersOf(e);
  if (!B?.length) return null;
  const pt = (h) => ({ x: h[0] / h[2], y: h[1] / h[2], z: (h[3] || 0) / h[2] }), a = B.at(-1), b = B[0], P = pt(a.at(-1)), Q = pt(b[0]);
  if (same(P, Q)) return { ...clone(e), flag: (e.flag || 0) | 1 };
  const dir = (p, q) => { const L = Math.hypot(q.x - p.x, q.y - p.y); return L > 0 ? [(q.x - p.x) / L, (q.y - p.y) / L] : null; };
  const T = dir(pt(a.at(-2)), P), S = dir(Q, pt(b[1])), d = Math.hypot(Q.x - P.x, Q.y - P.y);
  if (!T || !S) return null;
  const u = [(Q.x - P.x) / d, (Q.y - P.y) / d], cs = Math.max(-0.5, (T[0] * u[0] + T[1] * u[1] + S[0] * u[0] + S[1] * u[1]) / 2), h = (2 * d) / (3 * (1 + cs));
  const piece = [[P.x, P.y, 1, P.z], [P.x + T[0] * h, P.y + T[1] * h, 1, P.z], [Q.x - S[0] * h, Q.y - S[1] * h, 1, Q.z], [Q.x, Q.y, 1, Q.z]];
  return fromBeziers(e, [...B, piece], true);
}
function fromBeziers(e, B, closed) {
  const S = splineOf(B.map((b) => b.map((h) => [h[0], h[1], h[2], h[3] || 0])), {}, closed);
  return withNurbs(e, { deg: S.degree, ctrl: S.controlPoints, knots: S.knots, w: S.weights }, closed ? (e.flag || 0) | 1 : (e.flag || 0) & ~1);
}

/** Aç: kapanış parçası kalkar */
export function openSpline(e) {
  if (!isClosed(e)) return null;
  if (hasFit(e) && openFit(e).length >= 2) return refit(e, openFit(e), { closed: false });
  const N = clamped(e); if (!N) return null;
  const u = N.knots.findLast((v) => v < N.knots.at(-1));
  return withNurbs(e, u > N.knots[0] ? subNurbs(N, N.knots[0], u) : N, (e.flag || 0) & ~1);
}

/** Uç teğetleri: birim yön [x, y] ya da null (doğal uç) */
export const setTangents = (e, t0, t1) => (hasFit(e) && !isClosed(e) ? refit(e, e.fitPoints, { t0, t1 }) : null);

/** Eğri üzerindeki noktaya denetim noktası ekler (düğüm ekleme): biçim değişmez */
export function addCv(e0, x, y) {
  const e = cvForm(e0), C = e && curveOf(e), N = e && nurbsOf(e);
  if (!C) return null;
  const { deg } = N, u = nearestParam(C, x, y).t, eps = 1e-9 * (C.t1 - C.t0);
  if (u - C.t0 <= eps || C.t1 - u <= eps || N.knots.filter((v) => Math.abs(v - u) <= eps).length >= deg) return null;
  const [H, U] = insertKnot(N.ctrl.map((p, i) => [p.x * N.w[i], p.y * N.w[i], N.w[i], (p.z || 0) * N.w[i]]), N.knots, deg, u);
  return withNurbs(e, { deg, knots: U, w: H.map((h) => h[2]), ctrl: H.map((h) => ({ x: h[0] / h[2], y: h[1] / h[2], z: h[3] / h[2] })) });
}

/** Dereceyi yükseltir (biçim değişmez) */
export function elevateSpline(e, deg) {
  const B = beziersOf(e);
  if (!B?.length || deg <= Math.max(...B.map((b) => b.length - 1))) return null;
  return fromBeziers(e, B.map((b) => elevate(b, deg)), isClosed(e));
}

/** i. denetim noktasının ağırlığı (kapalı eğride uçlar birlikte) */
export function setWeight(e0, i, w) {
  const e = cvForm(e0);
  if (!e || !(w > 0) || !e.controlPoints[i]) return null;
  const x = clone(e), n = x.controlPoints.length;
  x.weights = x.weights?.length === n ? x.weights : Array(n).fill(1);
  x.weights[i] = w;
  if (isClosed(x) && (i === 0 || i === n - 1)) x.weights[0] = x.weights[n - 1] = w;
  x.flag = (x.flag || 0) | 4; x.fitPoints = []; if ('numberOfFitPoints' in x) x.numberOfFitPoints = 0;
  return x;
}

/** Düzenlenen noktalar: uydurma ya da denetim (kapalı eğride yinelenen son nokta gösterilmez) */
export function editPoints(e, fit) {
  const p = fit ? openFit(e) : e.controlPoints || [];
  return !fit && isClosed(e) && p.length > 2 && same(p[0], p.at(-1)) ? p.slice(0, -1) : p;
}
const grip = (e, fit, i) => { const p = editPoints(e, fit)[i]; return p && { k: (fit ? 'f' : 'c') + i, x: p.x, y: p.y }; };
/** Denetim noktası düzenlemesi cvForm üzerinde yapılır: uydurma verisi ancak düzenleme başarılıysa düşer */
const source = (e, fit) => clone(fit ? e : cvForm(e));
export function movePoint(e, fit, i, x, y) { const c = source(e, fit), g = grip(c, fit, i); return g && stretchByGrips(c, [g], x - g.x, y - g.y) ? c : null; }
export function deletePoint(e, fit, i) { const c = source(e, fit), g = grip(c, fit, i); return g && applyGripOption(c, g.k, fit ? 'remfit' : 'remcv', [g.x, g.y]) ? c : null; }
export function addFit(e, i, x, y) { const c = clone(e), g = grip(c, true, i); return g && applyGripOption(c, g.k, 'addfit', [x, y]) ? c : null; }
