// Elips ve spline ötelemesinde kendini kesen "kırlangıç kuyruğu" ilmeklerinin atılması — saf geometri.
// SPDX-License-Identifier: GPL-3.0-or-later · Belge: docs/features/offset2d.md
//
// Öteleme uzaklığı eğrilik yarıçapını aşınca ham öteleme eğrisi geri döner ve kendini keser; geri dönen kısımda noktaların
// kaynağa uzaklığı d'den küçüktür. O kısımlar atılır, kalan parçalar kesişme noktalarında birleşir (köşeli tek spline).
import { nearestParam, nurbsOf, offsetCurve } from './curves.js';
import { beziersOf, splineOf } from './joincurves.js';
import { fitSpline } from './cmdgeom.js';

/** @returns {object[]} öteleme sonucu (boş: bu uzaklıkta öteleme yok); kaynağın düzleminde kalır (z yitmez) */
export function offsetFree(e, C, d, sx, sy) {
  const out = offsetFlat(e, C, d, sx, sy), src = e.type === 'ELLIPSE' ? [e.center] : e.controlPoints?.length ? e.controlPoints : e.fitPoints, z = src[0].z || 0;
  if (z && src.every((p) => Math.abs((p.z || 0) - z) <= 1e-9 * Math.max(1, Math.abs(z)))) for (const r of out) for (const p of [...(r.fitPoints || []), ...(r.controlPoints || [])]) p.z = z;
  return out;
}
function offsetFlat(e, C, d, sx, sy) {
  const raw = offsetCurve(e, C, d, sx, sy);
  if (!raw) return [];
  const K = cornersOf(e, C);
  if (K.length) return offsetCornered(raw, C, d, sx, sy, K);
  const Q = raw.fitPoints, n = C.closed ? Q.length : Q.length - 1, o = Q[0];
  // kaba eleme: kaynağın örnek kirişlerine uzaklık (o'ya göre yerel koordinat; büyük koordinatta duyarlık)
  const N = 400, P = Array.from({ length: N + 1 }, (_, i) => { const p = C.ev(C.t0 + ((C.t1 - C.t0) * i) / N); return [p[0] - o.x, p[1] - o.y]; });
  let sag = 0;
  for (let i = 1; i < N; i++) sag = Math.max(sag, Math.hypot(P[i - 1][0] - 2 * P[i][0] + P[i + 1][0], P[i - 1][1] - 2 * P[i][1] + P[i + 1][1]) / 4);
  const far = (q) => {
    const x = q.x - o.x, y = q.y - o.y; let m = Infinity;
    for (let i = 0; i < N; i++) { const [a, b] = P[i], dx = P[i + 1][0] - a, dy = P[i + 1][1] - b, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / L)) : 0; m = Math.min(m, (a + dx * t - x) ** 2 + (b + dy * t - y) ** 2); }
    return Math.sqrt(m);
  };
  const bad = Q.map((q) => far(q) < d - sag - 1e-7 * d);
  if (!bad.some(Boolean)) return [raw];
  // kesin denetim: işaretlenen aralıklar kenarlarından büyütülür
  const cnt = Q.length, ok = (q) => nearestParam(C, q.x, q.y).d >= d * (1 - 1e-6);
  const next = (i, s) => (C.closed ? (i + s + cnt) % cnt : i + s);
  for (const s of [1, -1]) for (let i = 0; i < cnt; i++) { if (!bad[i]) continue; for (let j = next(i, s); Q[j] && !bad[j] && !ok(Q[j]); j = next(j, s)) bad[j] = true; }
  // sınır noktası: ötelenmiş eğri üzerinde geçerliliğin bittiği yer
  const h = (C.t1 - C.t0) * 1e-6, step = (C.t1 - C.t0) / n;
  const p0 = C.ev(C.t0), g = [Q[0].x - p0[0], Q[0].y - p0[1]];
  const normal = (t) => { const a = C.ev(C.periodic ? t - h : Math.max(C.t0, t - h)), b = C.ev(C.periodic ? t + h : Math.min(C.t1, t + h)), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; };
  const n0 = normal(C.t0), side = g[0] * n0[0] + g[1] * n0[1] >= 0 ? 1 : -1;
  // düğümlü kapalı eğride parametre dikişte sarılır (ev() uçlarda sıkıştırır: dikişten önceki aralık hiç aranmazdı)
  const wrap = (t) => (C.closed && !C.periodic ? (t < C.t0 ? t + (C.t1 - C.t0) : t > C.t1 ? t - (C.t1 - C.t0) : t) : t);
  const at = (u) => { const t = wrap(u), p = C.ev(t), m = normal(t); return { x: p[0] + m[0] * d * side, y: p[1] + m[1] * d * side, z: 0 }; };
  const edge = (good, s) => { let a = C.t0 + step * good, b = a + step * s; for (let k = 0; k < 40; k++) { const m = (a + b) / 2; if (ok(at(m))) a = m; else b = m; } return at(a); };
  const runs = [], start = C.closed ? bad.indexOf(true) : 0;
  for (let k = 0; k < cnt; k++) {
    const i = (start + k) % cnt;
    if (bad[i]) continue;
    const pts = [];
    if (C.closed || i > 0) pts.push(edge(i, -1));
    let j = i; for (; k < cnt; k++) { j = (start + k) % cnt; if (bad[j]) break; pts.push(Q[j]); }
    const last = k < cnt ? next(j, -1) : j; // döngü sona erdiyse j zaten son geçerli noktadır
    if (k < cnt || C.closed) pts.push(edge(last, 1));
    const f = pts.filter((q, m) => !m || Math.hypot(q.x - pts[m - 1].x, q.y - pts[m - 1].y) > 1e-7 * d);
    if (f.length > 1) runs.push(f);
  }
  return linkRuns(runs, raw, d);
}
/** Kesişme noktasında buluşan parçalar birleşir. Parçanın uç teğetleri biliniyorsa (r.tan) uydurma onlarla yapılır */
function linkRuns(runs, raw, d) {
  const form = (r) => ({ type: 'SPLINE', flag: 8, degree: 3, ...(r.tan ? { fitPoints: [], numberOfFitPoints: 0, ...fitSpline(r.map((q) => [q.x, q.y]), { t0: r.tan[0], t1: r.tan[1] }) } : { fitPoints: r, numberOfFitPoints: r.length }) });
  const tol = 1e-3 * d, meet = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= tol, out = [];
  while (runs.length) {
    const chain = [runs.shift()];
    for (let go = true; go;) { const end = chain.at(-1).at(-1), i = runs.findIndex((r) => meet(end, r[0])); go = i >= 0; if (go) chain.push(runs.splice(i, 1)[0]); }
    for (let go = true; go;) { const st = chain[0][0], i = runs.findIndex((r) => meet(st, r.at(-1))); go = i >= 0; if (go) chain.unshift(runs.splice(i, 1)[0]); }
    const closed = meet(chain.at(-1).at(-1), chain[0][0]) && chain.flat().length > 3;
    chain.forEach((r, i) => { const b = chain[i + 1] || (closed ? chain[0] : null); if (b) r[r.length - 1] = b[0]; });
    if (chain.length === 1 && !closed) { out.push({ ...raw, ...form(chain[0]) }); continue; }
    const B = chain.flatMap((r) => beziersOf(form(r))), S = splineOf(B.map((b) => b.map((q) => [q[0], q[1], q[2], 0])), {}, closed);
    out.push({ ...raw, flag: S.flag, degree: S.degree, knots: S.knots, controlPoints: S.controlPoints, weights: S.weights, fitPoints: [], numberOfFitPoints: 0 });
  }
  return out;
}

// ---------------------------------------------------------------- keskin köşeli spline
const hOf = (C) => (C.t1 - C.t0) * 1e-6;
/** t'de s yönündeki (−1: önceki, 1: sonraki) tek yanlı birim teğet, eğrinin gidiş yönünde */
const tangent = (C, t, s) => { const a = C.ev(t), b = C.ev(t + s * hOf(C)), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(s * (b[0] - a[0])) / L, (s * (b[1] - a[1])) / L]; };
/** Teğetin sıçradığı yerler [{t, u, turn}]: tam katlı iç düğümler (u = t) ve kapalı eğrinin dikişi (t: son, u: ilk parametre). turn: dönüş açısı (sola +) */
function cornersOf(e, C) {
  const N = e.type === 'SPLINE' && nurbsOf(e);
  if (!N) return [];
  const inner = [...new Set(N.knots)].filter((k) => k > C.t0 && k < C.t1 && N.knots.filter((x) => x === k).length >= N.deg).map((k) => [k, k]);
  if (C.closed && !C.periodic) { const a = C.ev(C.t0), b = C.ev(C.t1); if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 * (1 + Math.hypot(a[0], a[1]) * 1e-6)) inner.push([C.t1, C.t0]); }
  return inner.map(([t, u]) => { const a = tangent(C, t, -1), b = tangent(C, u, 1); return { t, u, a, turn: Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) }; }).filter((k) => Math.abs(k.turn) > 2e-3);
}
/**
 * Köşeler arasındaki düzgün parçalar ayrı ötelenir. Ötelemenin açıldığı köşeye (ör. içeri bakan köşenin içi) köşe merkezli, d yarıçaplı
 * yay girer; kapandığı köşede parçalar kesiştikleri yerde kırpılır. Köşenin üstünden geçen tek uydurma eğri köşeyi keserdi.
 */
function offsetCornered(raw, C, d, sx, sy, K) {
  const { t: tn } = nearestParam(C, sx, sy), h = hOf(C), k0 = K.find((k) => Math.abs(k.t - tn) < h || Math.abs(k.u - tn) < h), pn = C.ev(tn);
  // köşede yan, iki teğetin açıortayına göre belirlenir
  const dirAt = (t, lo, hi) => { const a = C.ev(Math.max(lo, t - h)), b = C.ev(Math.min(hi, t + h)), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const turned = (v, w) => [v[0] * Math.cos(w) - v[1] * Math.sin(w), v[0] * Math.sin(w) + v[1] * Math.cos(w)], m = k0 ? turned(k0.a, k0.turn / 2) : dirAt(tn, C.t0, C.t1);
  const side = (sy - pn[1]) * m[0] - (sx - pn[0]) * m[1] >= 0 ? 1 : -1;
  const cuts = [C.t0, ...K.map((k) => k.t).filter((t) => t > C.t0 && t < C.t1).sort((a, b) => a - b), C.t1], segs = [], src = [], spans = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const lo = cuts[i], hi = cuts[i + 1], n = Math.max(48, Math.round((2 * raw.fitPoints.length * (hi - lo)) / (C.t1 - C.t0)));
    segs.push({ n, at: (u) => { const t = u >= 1 ? hi : lo + (hi - lo) * u, p = C.ev(t), v = dirAt(t, lo, hi); return { x: p[0] - v[1] * d * side, y: p[1] + v[0] * d * side, z: 0 }; } });
    spans.push({ ev: C.ev, t0: lo, t1: hi });
    src.push(Array.from({ length: 2 * n + 1 }, (_, j) => C.ev(j === 2 * n ? hi : lo + ((hi - lo) * j) / (2 * n))));
    const k = K.find((q) => q.t === hi);
    if (k && k.turn * side < 0) { const c = C.ev(hi); segs.push({ n: Math.max(4, Math.ceil(Math.abs(k.turn) / (Math.PI / 24))), at: (u) => { const v = turned(k.a, k.turn * u); return { x: c[0] - v[1] * d * side, y: c[1] + v[0] * d * side, z: 0 }; } }); }
  }
  // kaba eleme kaynağın kirişleriyle, kesin denetim nearestParam ile (offsetFree ile aynı sıra); parça uçları hep kesin denetlenir
  let sag = 0;
  for (const P of src) for (let i = 1; i + 1 < P.length; i++) sag = Math.max(sag, Math.hypot(P[i - 1][0] - 2 * P[i][0] + P[i + 1][0], P[i - 1][1] - 2 * P[i][1] + P[i + 1][1]) / 4);
  const far = (q) => { let r = Infinity; for (const P of src) for (let i = 1; i < P.length; i++) { const [a, b] = P[i - 1], dx = P[i][0] - a, dy = P[i][1] - b, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((q.x - a) * dx + (q.y - b) * dy) / L)) : 0; r = Math.min(r, (a + dx * t - q.x) ** 2 + (b + dy * t - q.y) ** 2); } return Math.sqrt(r); };
  const ok = (q) => spans.every((s) => nearestParam(s, q.x, q.y, Math.max(100, Math.round(400 / spans.length))).d >= d * (1 - 1e-6)), runs = []; // düzgün parça başına: köşenin iki yanındaki yakın noktalar karışmaz
  for (const { n, at } of segs) {
    const Q = Array.from({ length: n + 1 }, (_, i) => at(i / n)), bad = Q.map((q, i) => (i && i < n ? far(q) < d - sag - 1e-7 * d : !ok(q)));
    for (const s of [1, -1]) for (let i = 0; i <= n; i++) if (bad[i]) for (let j = i + s; Q[j] && !bad[j] && !ok(Q[j]); j += s) bad[j] = true;
    const edge = (good, s) => { let a = good / n, b = (good + s) / n; for (let k = 0; k < 40; k++) { const c = (a + b) / 2; if (ok(at(c))) a = c; else b = c; } return a; };
    const tan = (u) => { const a = at(Math.max(0, u - 1e-5)), b = at(Math.min(1, u + 1e-5)), L = Math.hypot(b.x - a.x, b.y - a.y); return L ? [(b.x - a.x) / L, (b.y - a.y) / L] : null; };
    for (let i = 0; i <= n; i++) {
      if (bad[i]) continue;
      let j = i; while (j < n && !bad[j + 1]) j++;
      const u0 = i ? edge(i, -1) : 0, u1 = j < n ? edge(j, 1) : 1;
      const f = [at(u0), ...Q.slice(i, j + 1), at(u1)].filter((q, k, L) => !k || Math.hypot(q.x - L[k - 1].x, q.y - L[k - 1].y) > 1e-7 * d);
      // uca çok yakın örnek atılır: komşu parçayla birleşirken ucun binde birlik kayması bile eğriyi orada savururdu
      const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      if (f.length > 3 && D(f[0], f[1]) < 0.1 * D(f[1], f[2])) f.splice(1, 1);
      if (f.length > 3 && D(f.at(-1), f.at(-2)) < 0.1 * D(f.at(-2), f.at(-3))) f.splice(-2, 1);
      if (f.length > 1) runs.push(Object.assign(f, { tan: [tan(u0), tan(u1)] }));
      i = j;
    }
  }
  return linkRuns(runs, raw, d);
}
