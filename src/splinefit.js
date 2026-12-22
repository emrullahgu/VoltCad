// Ü3.3 — Uydurma noktalı (fit) spline: uydurma noktası değişince denetim noktaları ve düğümler yeniden hesaplanır.
// Saf mantık, DOM yok. Ayrıntı: docs/features/tutamac.md. Testler: tests/u3-tutamac.test.js.
//
// DXF/DWG'den gelen fit yöntemli spline iki tanımı birlikte taşır: uydurma noktaları + onlardan geçen kübik eğrinin denetim
// noktaları. Çizim ve hesap denetim noktalarını kullanır; bu yüzden uydurma noktası düzenlenince ikisi birlikte değişmelidir.
//   fitDefined(e)       eğriyi uydurma noktaları mı belirliyor (AutoCAD: Yöntem = Uydurma)
//   refitSpline(e, fn)  fn(e) uydurma noktalarını değiştirir; ardından eğri yeniden kurulur. false: kurulamadı
import { nurbsOf, subNurbs } from './curves.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
const same = (a, b) => dist(a, b) <= 1e-9 * Math.max(1, Math.abs(a.x), Math.abs(a.y));
const closedFlag = (e) => !!(e.flag & 1);
/** Kapalı eğride son uydurma noktası ilkin eşiyse true: ikisi tek nokta gibi davranır */
export const fitTwin = (e) => closedFlag(e) && e.fitPoints?.length > 2 && same(e.fitPoints[0], e.fitPoints.at(-1));

/** n uydurma noktası en çok n + 2 (son noktası yinelenmeyen kapalı eğride n + 3) denetim noktası belirler; fazlası varsa eğri uydurma noktalarından kurulamaz */
export function fitDefined(e) {
  const n = e.fitPoints?.length || 0, c = e.controlPoints?.length || 0;
  if (n < 2) return false;
  return c < 2 || ((e.degree || 3) === 3 && c <= n + (closedFlag(e) && !fitTwin(e) ? 3 : 2));
}

/** Eğrinin geçmesi gereken noktalar (kapalıda ilk nokta sona eklenir) */
const through = (e) => { const f = e.fitPoints.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 })); if (closedFlag(e) && !fitTwin(e)) f.push({ ...f[0] }); return f; };

/** Uç türevleri: d1 birinci türev, natural: ikinci türev sıfır mı */
function endInfo(e) {
  const N = nurbsOf(e), n = N.ctrl.length, lo = N.knots[N.deg], hi = N.knots[n], p = N.deg;
  if (!(hi > lo)) return null;
  const clamped = N.knots[0] === lo && N.knots[n + p] === hi;
  const S = subNurbs(N, lo, hi), C = S.ctrl, U = S.knots, w = S.w, L = C.length - 1;
  if (L < 1) return null;
  const z = (i) => (clamped && C.length === n ? e.controlPoints[i].z ?? 0 : 0);
  const der = (i, r) => { const k = (p * r) / (U[i + p + 1] - U[i + 1]); return [k * (C[i + 1].x - C[i].x), k * (C[i + 1].y - C[i].y), k * (z(i + 1) - z(i))]; };
  const flat = (a, b) => { const m = Math.max(Math.hypot(...a), Math.hypot(...b)); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 1e-4 * m; };
  const poly = w.every((v) => Math.abs(v - w[0]) < 1e-12);
  return {
    lo, hi,
    d0: der(0, w[1] / w[0]), d1: der(L - 1, w[L - 1] / w[L]),
    nat0: poly && L >= 2 && flat(der(0, 1), der(1, 1)), nat1: poly && L >= 2 && flat(der(L - 1, 1), der(L - 2, 1)),
  };
}

/** Düğüm parametrelemesi: aralıklar uzaklığın hangi kuvvetiyle orantılı (1 kiriş, 0.5 kök kiriş, 0 eşit) */
function paramRule(e, Q, info) {
  const m = Q.length, U = e.knots || [], c = e.controlPoints.length;
  const total = (a) => Q.slice(1).reduce((s, q, i) => s + dist(q, Q[i]) ** a, 0);
  if (c === m + 2 && U.length === m + 6) {
    const ts = U.slice(3, m + 3), dt = ts.slice(1).map((v, i) => v - ts[i]);
    if (dt.every((v) => v > 0)) {
      for (const a of [1, 0.5, 0]) {
        const k = dt.map((v, i) => v / dist(Q[i + 1], Q[i]) ** a);
        if (k.every((v) => Math.abs(v - k[0]) <= 1e-3 * k[0])) return { a, k: k[0] };
      }
      return { a: 1, k: (info.hi - info.lo) / total(1), ts }; // özel düğümler: nokta sayısı değişmedikçe korunur
    }
  }
  return { a: 1, k: (info.hi - info.lo) / total(1) };
}

/** Kübik B-spline tabanının u'daki 4 değeri (N[k-3] … N[k]) */
function basis(U, k, u) {
  const N = [1], l = [], r = [];
  for (let j = 1; j <= 3; j++) {
    l[j] = u - U[k + 1 - j]; r[j] = U[k + j] - u;
    let s = 0;
    for (let i = 0; i < j; i++) { const q = N[i] / (r[i + 1] + l[j - i]); N[i] = s + r[i + 1] * q; s = l[j - i] * q; }
    N[j] = s;
  }
  return N;
}

/** Seyrek (bantlı) doğrusal sistem, kısmi eksen seçimi; tekilse null. rows: [Map sütun → katsayı, [x, y, z]] */
function solve(rows, n) {
  const big = Math.max(...rows.map(([m]) => Math.max(...[...m.values()].map(Math.abs))));
  for (let c = 0; c < n; c++) {
    let b = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(rows[i][0].get(c) || 0) > Math.abs(rows[b][0].get(c) || 0)) b = i;
    [rows[c], rows[b]] = [rows[b], rows[c]];
    const [P, pr] = rows[c], pv = P.get(c) || 0;
    if (!(Math.abs(pv) > 1e-14 * big)) return null;
    for (let i = c + 1; i < n; i++) {
      const [R, rr] = rows[i], f = (R.get(c) || 0) / pv;
      if (!f) continue;
      for (const [j, v] of P) R.set(j, (R.get(j) || 0) - f * v);
      R.delete(c);
      for (let d = 0; d < 3; d++) rr[d] -= f * pr[d];
    }
  }
  const X = [];
  for (let c = n - 1; c >= 0; c--) {
    const [R, rr] = rows[c], x = [...rr];
    for (const [j, v] of R) if (j > c) for (let d = 0; d < 3; d++) x[d] -= v * X[j][d];
    X[c] = x.map((v) => v / R.get(c));
  }
  return X.every((q) => q.every(Number.isFinite)) ? X : null;
}

/** Q noktalarından ts parametrelerinde geçen C2 kübik; end: {d0, d1, nat0, nat1} ya da 'periodic' */
function interpolate(Q, ts, end) {
  const m = Q.length, n = m + 2, U = [ts[0], ts[0], ts[0], ...ts, ts[m - 1], ts[m - 1], ts[m - 1]];
  const xyz = (q) => [q.x, q.y, q.z];
  const row = (o, rhs = [0, 0, 0]) => { const M = new Map(); for (const [j, v] of o) M.set(j, (M.get(j) || 0) + v); return [M, [...rhs]]; };
  const D1 = (i, s = 1) => { const k = (3 * s) / (U[i + 4] - U[i + 1]); return [[i + 1, k], [i, -k]]; };
  const D2 = (i, s = 1) => { const k = (2 * s) / (U[i + 4] - U[i + 2]); return [...D1(i + 1, k), ...D1(i, -k)]; };
  const mid = [];
  for (let i = 1; i < m - 1; i++) mid.push(row(basis(U, i + 3, ts[i]).map((v, j) => [i + j, v]), xyz(Q[i])));
  const first = row([[0, 1]], xyz(Q[0])), last = row([[n - 1, 1]], xyz(Q[m - 1]));
  const rows = end === 'periodic'
    ? [first, ...mid, last, row([...D1(0), ...D1(n - 2, -1)]), row([...D2(0), ...D2(n - 3, -1)])]
    : [first, end.nat0 ? row(D2(0)) : row(D1(0), end.d0), ...mid, end.nat1 ? row(D2(n - 3)) : row(D1(n - 2), end.d1), last];
  const X = solve(rows, n);
  return X && { ctrl: X.map(([x, y, z]) => ({ x, y, z })), knots: U };
}

/**
 * Uydurma noktalarını değiştirir (fn) ve eğriyi yeniden kurar. Uç koşulu (doğal ya da teğet), kapalılık ve düğüm parametrelemesi
 * eldeki eğriden okunur; böylece değişmeyen eğri aynı kalır, düzenleme eğriyi sıçratmaz. Denetim noktası yoksa eğri zaten
 * uydurma noktalarından çizilir, yalnız fn uygulanır.
 */
export function refitSpline(e, fn) {
  const cvs = e.controlPoints?.length >= 2;
  let info = null, rule = null, Q = null;
  if (cvs) {
    info = endInfo(e); Q = through(e);
    if (info) rule = paramRule(e, Q, info);
  }
  if (fn(e) === false) return false;
  if ('numberOfFitPoints' in e) e.numberOfFitPoints = e.fitPoints.length;
  if (!cvs) return true;
  if (!rule || !(rule.k > 0) || !Number.isFinite(rule.k)) return false;
  const P = through(e), ts = [info.lo];
  if (rule.ts?.length === P.length) ts.splice(0, 1, ...rule.ts);
  else for (let i = 1; i < P.length; i++) { const d = dist(P[i], P[i - 1]); if (!(d > 1e-12)) return false; ts.push(ts[i - 1] + rule.k * d ** rule.a); }
  const len = Math.hypot(...info.d0) * Math.hypot(...info.d1), dot = info.d0.reduce((s, v, i) => s + v * info.d1[i], 0);
  const smooth = closedFlag(e) && P.length > 3 && len > 0 && dot >= (1 - 1e-6) * len; // köşeli kapanan eğri köşeli kalır
  const S = interpolate(P, ts, smooth ? 'periodic' : info);
  if (!S) return false;
  e.controlPoints = S.ctrl; e.knots = S.knots; e.degree = 3; e.weights = [];
  if (e.flag != null) e.flag &= ~(2 | 4); // düğümler uçlarda katlı, eğri ağırlıksız
  if ('numberOfControlPoints' in e) e.numberOfControlPoints = S.ctrl.length;
  if ('numberOfKnots' in e) e.numberOfKnots = S.knots.length;
  return true;
}
