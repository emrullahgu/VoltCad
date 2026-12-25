// Elips ve spline ötelemesinde kendini kesen "kırlangıç kuyruğu" ilmeklerinin atılması — saf geometri.
// SPDX-License-Identifier: GPL-3.0-or-later · Belge: docs/features/offset2d.md
//
// Öteleme uzaklığı eğrilik yarıçapını aşınca ham öteleme eğrisi geri döner ve kendini keser; geri dönen kısımda noktaların
// kaynağa uzaklığı d'den küçüktür. O kısımlar atılır, kalan parçalar kesişme noktalarında birleşir (köşeli tek spline).
import { samplesOf, offsetCurve } from './curves.js';
import { beziersOf, splineOf } from './joincurves.js';

/** @returns {object[]} öteleme sonucu (boş: bu uzaklıkta öteleme yok); kaynağın düzleminde kalır (z yitmez) */
export function offsetFree(e, C, d, sx, sy) {
  const out = offsetFlat(e, C, d, sx, sy), src = e.type === 'ELLIPSE' ? [e.center] : e.controlPoints?.length ? e.controlPoints : e.fitPoints, z = src[0].z || 0;
  if (z && src.every((p) => Math.abs((p.z || 0) - z) <= 1e-9 * Math.max(1, Math.abs(z)))) for (const r of out) for (const p of [...(r.fitPoints || []), ...(r.controlPoints || [])]) p.z = z;
  return out;
}
function offsetFlat(e, C, d, sx, sy) {
  const raw = offsetCurve(e, C, d, sx, sy);
  if (!raw) return [];
  const Q = raw.fitPoints, n = C.closed ? Q.length : Q.length - 1, o = Q[0];
  // kaba eleme: kaynağın örnek kirişlerine uzaklık (o'ya göre yerel koordinat; büyük koordinatta duyarlık)
  const N = samplesOf(C), P = Array.from({ length: N + 1 }, (_, i) => { const p = C.ev(C.t0 + ((C.t1 - C.t0) * i) / N); return [p[0] - o.x, p[1] - o.y]; });
  const bow = P.map((p, i) => (i && i < N ? Math.hypot(P[i - 1][0] - 2 * p[0] + P[i + 1][0], P[i - 1][1] - 2 * p[1] + P[i + 1][1]) / 4 : 0)), sag = bow.reduce((a, b) => Math.max(a, b), 0);
  const chord2 = (x, y, i) => { const [a, b] = P[i], dx = P[i + 1][0] - a, dy = P[i + 1][1] - b, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / L)) : 0; return (a + dx * t - x) ** 2 + (b + dy * t - y) ** 2; };
  const far = (q) => {
    const x = q.x - o.x, y = q.y - o.y; let m = Infinity;
    for (let i = 0; i < N; i++) m = Math.min(m, chord2(x, y, i));
    return Math.sqrt(m);
  };
  const bad = Q.map((q) => far(q) < d - sag - 1e-7 * d);
  if (!bad.some(Boolean)) return [raw];
  // kesin denetim: işaretlenen aralıklar kenarlarından büyütülür
  const cnt = Q.length, lim = d * (1 - 1e-6), dt = (C.t1 - C.t0) / N;
  /** q kaynağa d'den yakın değil mi: kirişten kesin karar verilemeyen parçalarda eğrinin kendisine bakılır (önizleme her fare hareketinde çalışır) */
  const ok = (q) => {
    const x = q.x - o.x, y = q.y - o.y, near = [];
    for (let i = 0; i < N; i++) { const s = Math.max(bow[i], bow[i + 1]) + 1e-9 * d, m = chord2(x, y, i); if (s < lim && m < (lim - s) ** 2) return false; if (m < (lim + s) ** 2) near.push(i); }
    const f = (t) => { const p = C.ev(t); return Math.hypot(p[0] - q.x, p[1] - q.y); };
    for (const i of near) {
      let a = C.t0 + dt * i, b = a + dt;
      for (let k = 0; k < 30; k++) { const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618; if (f(m1) < f(m2)) b = m2; else a = m1; }
      if (f((a + b) / 2) < lim) return false;
    }
    return true;
  };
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
  const edge = (good, s) => { let a = C.t0 + step * good, b = a + step * s; for (let k = 0; k < 26; k++) { const m = (a + b) / 2; if (ok(at(m))) a = m; else b = m; } return at(a); };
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
  // kesişme noktasında buluşan parçalar birleşir
  const tol = 1e-3 * d, meet = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= tol, out = [];
  while (runs.length) {
    const chain = [runs.shift()];
    for (let go = true; go;) { const end = chain.at(-1).at(-1), i = runs.findIndex((r) => meet(end, r[0])); go = i >= 0; if (go) chain.push(runs.splice(i, 1)[0]); }
    for (let go = true; go;) { const st = chain[0][0], i = runs.findIndex((r) => meet(st, r.at(-1))); go = i >= 0; if (go) chain.unshift(runs.splice(i, 1)[0]); }
    const closed = meet(chain.at(-1).at(-1), chain[0][0]) && chain.flat().length > 3;
    chain.forEach((r, i) => { const b = chain[i + 1] || (closed ? chain[0] : null); if (b) r[r.length - 1] = b[0]; });
    if (chain.length === 1 && !closed) { out.push({ ...raw, flag: 8, fitPoints: chain[0], numberOfFitPoints: chain[0].length }); continue; }
    const B = chain.flatMap((r) => beziersOf({ type: 'SPLINE', flag: 8, degree: 3, fitPoints: r })), S = splineOf(B.map((b) => b.map((q) => [q[0], q[1], q[2], 0])), {}, closed);
    out.push({ ...raw, flag: S.flag, degree: S.degree, knots: S.knots, controlPoints: S.controlPoints, weights: S.weights, fitPoints: [], numberOfFitPoints: 0 });
  }
  return out;
}
