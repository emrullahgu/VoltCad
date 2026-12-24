// r6 — Yakalama ile izleme yollarının birlikte çalışması (saf geometri, DOM yok). Ayrıntı: docs/features/osnap.md
//   farPoints   imleç nesnenin üzerindeyken nokta uzakta olsa da önerilir (AutoCAD: açıklık kutusu nesneye değmeli, noktaya değil)
//   pathHit     iz / polar yolunun ya da uzantının imleç yakınındaki nesneyle (INT açıkken) veya başka bir yolla kesişimi
import * as S from './snaps.js';
import { dir } from './tracking.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * İmlecin üzerinde durduğu şekillerin END / MID / QUA noktaları (açıklık dışındakiler): [{x, y, k, d, far}]
 * near: ed.snapShapes sonucu. Yaklaşık parçalar (spline, ölçü) atlanır: parça uçları nesnenin gerçek noktası değildir.
 */
export function farPoints(near, q, tol, on, ref = 0) {
  const out = [];
  const put = (p, k) => { const d = dist(p, q); if (d >= tol && Number.isFinite(d)) out.push({ x: p[0], y: p[1], k, d: S.farD(tol, d), far: true }); };
  for (const n of near) {
    const sh = n.sh, add = (p, k) => { if (p && (!n.vis || n.vis(p))) put(p, k); }; // vis: pencere dışında kalan model noktası önerilmez
    if (sh.approx) continue;
    if (on('end')) for (const p of S.endpointsOf(sh)) add(p, 'end');
    if (on('mid')) add(sh.t === 'seg' ? (sh.inf ? null : S.midBetween(sh.a, sh.b)) : S.arcMid(sh), 'mid');
    if (on('quad')) for (const p of S.quadPts(sh, ref)) add(p, 'quad');
  }
  return out;
}

/** İz / polar yolu → şekil (polar ışını yalnız ileri yönde) */
export const lineShape = (l) => { const u = dir(l.a); return { t: 'seg', a: l.o, b: [l.o[0] + u[0], l.o[1] + u[1]], inf: l.ray ? 1 : 2 }; };
/** EXT / PAR yakalamasının yolu → şekil; iki uzantının kesişiminde ve öteki türlerde null */
export function snapPath(s) {
  if (s?.k === 'ext' && s.acq && !s.from2) return s.arc ? { t: 'arc', c: s.arc.c, r: s.arc.r, a0: 0, a1: Math.PI * 2, full: true } : { t: 'seg', a: s.acq.p, b: [s.acq.p[0] + s.acq.d[0], s.acq.p[1] + s.acq.d[1]], inf: 1 };
  if (s?.k === 'par' && s.dir) return { t: 'seg', a: s.from, b: [s.from[0] + s.dir[0], s.from[1] + s.dir[1]], inf: 2 };
  return null;
}
/** Eksen doğrultulu yolda kesişimin o koordinatı yolun kökeninden tam alınır */
function exact(p, l) {
  const u = dir(l.a);
  return [u[0] === 0 ? l.o[0] : p[0], u[1] === 0 ? l.o[1] : p[1]];
}

/**
 * path (şekil) ya da lines (iz/polar yolları) ile shapes'in imlece en yakın gerçek kesişimi: {x, y, l?, d} | null.
 * İmlece yolu dik uzaklığı tol'dan büyük olan yollar elenir (kesişim zaten tol içinde olmalı).
 */
export function pathHit(q, tol, lines, shapes) {
  let best = null;
  for (const l of lines) {
    const ls = l.t ? l : lineShape(l);
    for (const sh of shapes) {
      for (const p of S.shapeIntersections(ls, sh)) {
        const e = l.t ? p : exact(p, l), d = dist(e, q);
        if (l.ray && dist(e, l.o) <= 1e-9 + 8 * S.coordEps(l.o)) continue; // tabanın kendisi
        if (d < tol && (!best || d < best.d)) best = { x: e[0], y: e[1], l: l.t ? null : l, d };
      }
    }
  }
  return best;
}
