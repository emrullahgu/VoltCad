// AutoLISP (osnap nokta "END,MID") ve (command … "_mid" nokta): açıklığa değen nesnelerin yakalama noktaları.
// AutoCAD gibi: nesne açıklıktaysa ucu/ortası/merkezi noktadan uzakta olsa da yakalanır; en yakın aday döner.
import { SNAP_KINDS, OSMODE_BITS, parseModeList, itemShapes, closestOn, endpointsOf, perpFeet, tangentPts, quadPts, shapeIntersections, primSegsNear, gcenOf, isRound } from './snaps.js';
export { parseModeList };

const arcMid = (sh) => { const a = (sh.a0 + sh.a1) / 2; return [sh.c[0] + sh.r * Math.cos(a), sh.c[1] + sh.r * Math.sin(a)]; };
/** p yakınındaki nesnelerde istenen türlerin (OSMODE maskesi) en yakın noktası [x, y, z] ya da null. base: PER / TAN için önceki nokta */
export function closestSnap(host, p, mask, base = null) {
  const ed = host.editor, doc = host.doc, tol = ed.tol(10), q = [p[0], p[1]], on = {}; for (const k of SNAP_KINDS) on[k] = !!(mask & OSMODE_BITS[k]);
  const ids = doc.query(q[0] - tol, q[1] - tol, q[0] + tol, q[1] + tol), near = [], out = [];
  const add = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) out.push([x, y]); };
  for (const id of ids) {
    const it = doc.items.get(id), b = it?.bbox;
    if (!b || q[0] < b[0] - tol || q[0] > b[2] + tol || q[1] < b[1] - tol || q[1] > b[3] + tol || !doc.isVisible(it)) continue;
    const all = itemShapes(it.e, doc.blocks), hit = [];
    for (const n of all || primSegsNear(it.prims || [], q[0], q[1], tol).map((sh) => ({ sh }))) { if (closestOn(n.sh, q)?.d <= tol) hit.push(n.sh); }
    const pts = ed.snapsOf(it).filter((s) => on[s.k]);
    for (const s of pts) if (Math.hypot(s.x - q[0], s.y - q[1]) <= tol || (hit.length && s.k === 'ins')) add(s.x, s.y);
    for (const sh of hit) {
      near.push(sh);
      if (on.end) for (const e of endpointsOf(sh)) add(e[0], e[1]);
      if (on.mid) { if (sh.t === 'seg' && !sh.inf) add((sh.a[0] + sh.b[0]) / 2, (sh.a[1] + sh.b[1]) / 2); else if (isRound(sh) && !sh.full) add(...arcMid(sh)); }
      if (on.center && sh.c) add(sh.c[0], sh.c[1]);
      if (on.quad) for (const e of quadPts(sh)) add(e[0], e[1]);
      if (on.nea) { const c = closestOn(sh, q).p; add(c[0], c[1]); }
      if (base && on.per) for (const e of perpFeet(sh, base)) add(e[0], e[1]);
      if (base && on.tan && sh.t !== 'seg') for (const e of tangentPts(sh, base)) add(e[0], e[1]);
    }
    if (on.gcen && hit.length) { const g = gcenOf(it.e, it.prims); if (g) add(g[0], g[1]); }
  }
  if (on.int || on.app) for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) for (const e of shapeIntersections(near[i], near[j])) if (Math.hypot(e[0] - q[0], e[1] - q[1]) <= tol) add(e[0], e[1]);
  let best = null, bd = Infinity; for (const c of out) { const d = Math.hypot(c[0] - q[0], c[1] - q[1]); if (d < bd) { bd = d; best = c; } }
  return best ? [best[0], best[1], 0] : null;
}
