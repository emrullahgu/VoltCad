// Ü3.4 — Eşit olmayan ölçek ve eğimin kesin uygulanması (EXPLODE: xScale ≠ yScale blok). Doğrular doğru, daire ve yaylar elips
// (yayı), spline'lar spline kalır; yaylı polyline parçalarına ayrılır (AutoCAD gibi). Yazı, tarama ve ölçü burada yoktur → null:
// çağıran (modify.js explodeEntity) çizim ilkellerini kullanır. Belge: docs/features/duzenleme-secenekleri.md
import { apply, mul, rotate, scale, tess, newTessPass, flatInsert } from './geometry.js';
import { normalizeOcs, transformEntity } from './document.js';
import { isTilted, normalOf } from './ocs.js';
import { piecesOf, explodeEntity, primsToEntities, keepByBlock, KEEP_WHOLE } from './modify.js';
import { curveOf } from './curves.js';

const TAU = Math.PI * 2, UP = { x: 0, y: 0, z: 1 };
const norm = (a) => ((a % TAU) + TAU) % TAU;
const clone = (o) => structuredClone(o);

/**
 * c + P·cos t + Q·sin t (t ∈ [t0, t1]) eğrisi — P, Q eşlenik yarı çaplar — CIRCLE / ARC / ELLIPSE olarak. Yozlaşmışsa null
 */
export function conicEntity(c, P, Q, t0, t1, props) {
  const s = Math.atan2(2 * (P[0] * Q[0] + P[1] * Q[1]), P[0] ** 2 + P[1] ** 2 - Q[0] ** 2 - Q[1] ** 2) / 2, k = Math.cos(s), h = Math.sin(s);
  const U = [P[0] * k + Q[0] * h, P[1] * k + Q[1] * h], V = [Q[0] * k - P[0] * h, Q[1] * k - P[1] * h], a = Math.hypot(...U), b = Math.hypot(...V);
  if (!(b > 1e-12 * a)) return null;
  const full = t1 - t0 >= TAU - 1e-9, center = { x: c[0], y: c[1], z: 0 };
  // eksenler saat yönünde ise parametre ters döner
  const [s0, s1] = U[0] * V[1] - U[1] * V[0] > 0 ? [t0 - s, t1 - s] : [s - t1, s - t0];
  if (a - b <= 1e-9 * a) {
    if (full) return { ...props, type: 'CIRCLE', center, radius: a, extrusionDirection: UP };
    const r = Math.atan2(U[1], U[0]);
    return { ...props, type: 'ARC', center, radius: a, startAngle: norm(s0 + r), endAngle: norm(s1 + r), extrusionDirection: UP };
  }
  return { ...props, type: 'ELLIPSE', center, majorAxisEndPoint: { x: U[0], y: U[1], z: 0 }, axisRatio: b / a, startAngle: full ? 0 : norm(s0), endAngle: full ? TAU : norm(s1), extrusionDirection: UP };
}

const SHAPE = ['type', 'handle', 'center', 'radius', 'startAngle', 'endAngle', 'vertices', 'flag', 'constantWidth', 'startWidth', 'endWidth', 'majorAxisEndPoint', 'axisRatio', 'extrusionDirection', 'startPoint', 'endPoint'];
const propsOf = (e) => { const p = clone(e); for (const k of SHAPE) delete p[k]; return p; };

/** Yazı satırı (TEXT / ATTDEF / ATTRIB): yön, yükseklik ve genişlik çarpanı dönüşür; harflerin eğimi yaklaşıktır */
function affineText(e, m) {
  const x = clone(e), t = x.type !== 'TEXT' && typeof x.text === 'object' ? x.text : x, r = t.rotation || 0;
  const u = [m[0] * Math.cos(r) + m[2] * Math.sin(r), m[1] * Math.cos(r) + m[3] * Math.sin(r)], w = Math.hypot(...u) || 1, h = Math.abs(m[0] * m[3] - m[1] * m[2]) / w;
  const pt = (p) => { if (p && (p.x || p.y)) [p.x, p.y] = apply(m, p.x, p.y); };
  if (t.startPoint) [t.startPoint.x, t.startPoint.y] = apply(m, t.startPoint.x, t.startPoint.y);
  pt(t.endPoint); if (t !== x) pt(x.alignmentPoint);
  t.rotation = Math.atan2(u[1], u[0]); t.textHeight = (t.textHeight || 2.5) * h; t.xScale = ((t.xScale || 1) * w) / h;
  delete x.handle;
  return x;
}

/**
 * Nesnenin m afin dönüşümü altındaki kesin karşılığı.
 * @returns {object[]|null} null: bu tür için kesin karşılık yok
 */
export function affineEntity(doc, e0, m, depth = 0) {
  if (e0.type === 'INSERT' && !e0.attribs?.some((q) => (q.extrusionDirection || q.text?.extrusionDirection)?.z < -0.5)) e0 = flatInsert(e0); // ters OCS'li iç blok da blok kalır
  const e = clone(e0), P2 = (p) => { const [x, y] = apply(m, p.x, p.y); return { ...p, x, y }; }, V = (x, y) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
  if (!(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-300) || isTilted(normalOf(e)) || normalOf(e)?.z < -0.5 && !['CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'POLYLINE2D'].includes(e.type)) return null;
  normalizeOcs(e); delete e.handle;
  switch (e.type) {
    case 'LINE': return [{ ...e, startPoint: P2(e.startPoint), endPoint: P2(e.endPoint) }];
    case '3DFACE': for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) if (e[k]) e[k] = P2(e[k]); return [e];
    case 'POINT': return e.position ? [{ ...e, position: P2(e.position) }] : null;
    case 'ATTDEF': return [affineText(e, m)];
    case 'CIRCLE': case 'ARC': {
      if (!(e.radius > 0)) return null;
      let sw = e.type === 'CIRCLE' ? TAU : norm(e.endAngle - e.startAngle); if (sw < 1e-12) sw = TAU;
      const a = e.type === 'CIRCLE' ? 0 : e.startAngle, x = conicEntity(apply(m, e.center.x, e.center.y), V(e.radius, 0), V(0, e.radius), a, a + sw, propsOf(e));
      return x && [x];
    }
    case 'ELLIPSE': {
      const C = curveOf(e), c = e.center, M = C.ev(0), N = C.ev(Math.PI / 2), x = conicEntity(apply(m, c.x, c.y), V(M[0] - c.x, M[1] - c.y), V(N[0] - c.x, N[1] - c.y), C.t0, C.t1, propsOf(e));
      return x && [x];
    }
    case 'SPLINE': {
      if (!e.controlPoints?.length && !e.fitPoints?.length) return null;
      if (e.controlPoints?.length) { e.controlPoints = e.controlPoints.map(P2); e.fitPoints = []; e.numberOfFitPoints = 0; } else e.fitPoints = e.fitPoints.map(P2);
      for (const k of ['startTangent', 'endTangent']) if (e[k]) { const [x, y] = V(e[k].x, e[k].y); e[k] = { ...e[k], x, y }; }
      return [e];
    }
    case 'POLYLINE3D': return [{ ...e, vertices: (e.vertices || []).map(P2) }];
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((q) => !(q.flag & 16));
      if (v.length < 2) return null;
      if (!v.some((q) => Math.abs(q.bulge || 0) > 1e-12)) { // genişlik: ortalama ölçek
        const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), W = (o) => { for (const n of ['constantWidth', 'startWidth', 'endWidth']) if (o[n]) o[n] *= k; return o; };
        return [W({ ...e, vertices: v.map((q) => W(P2(q))) })];
      }
      const props = propsOf(e), out = [];
      for (const pc of piecesOf(e).pieces) {
        if (pc.k === 'L') { const [a, b] = [pc.a, pc.b].map((p) => apply(m, p[0], p[1])); if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0) out.push({ ...clone(props), type: 'LINE', startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } }); continue; }
        const x = conicEntity(apply(m, ...pc.c), V(pc.r, 0), V(0, pc.r), Math.min(pc.a0, pc.a0 + pc.sw), Math.max(pc.a0, pc.a0 + pc.sw), clone(props));
        if (!x) return null;
        out.push(x);
      }
      return out;
    }
    case 'INSERT': return affineInsert(doc, e, m, depth);
    default: return null;
  }
}

function affinePrims(doc, e, m) {
  if (KEEP_WHOLE.has(e.type)) { const x = clone(e); delete x.handle; transformEntity(x, m, { mirrText: true }); return [x]; }
  const prims = [], pass = newTessPass();
  tess(e, { m, layer: null, color: null, blocks: doc.blocks, depth: 1, styles: doc.textStyles, pass }, prims);
  return pass.truncated ? null : keepByBlock(primsToEntities(prims), e);
}
/** İç içe blok: eksenleri dik kalıyorsa blok kalır (yeni ölçek ve açı), eğiliyorsa parçalanıp dönüştürülür */
function affineInsert(doc, e, m, depth) {
  const p = e.insertionPoint, r = e.rotation || 0;
  const L = mul([m[0], m[1], m[2], m[3], 0, 0], mul(rotate(r), scale(e.xScale ?? 1, e.yScale ?? 1))), a = Math.hypot(L[0], L[1]), b = Math.hypot(L[2], L[3]);
  if (!(a > 0 && b > 0)) return null;
  if (Math.abs(L[0] * L[2] + L[1] * L[3]) <= 1e-9 * a * b) {
    const x = { ...e, insertionPoint: { ...p } };
    [x.insertionPoint.x, x.insertionPoint.y] = apply(m, p.x, p.y);
    const sx = Math.sign(e.xScale ?? 1) || 1; // xScale işareti korunur
    x.xScale = a * sx; x.rotation = Math.atan2(L[1] * sx, L[0] * sx); x.yScale = b * (L[0] * L[3] - L[1] * L[2] < 0 ? -sx : sx);
    // dizi aralıkları (MINSERT) dönmüş eksenlerde
    const R = mul([m[0], m[1], m[2], m[3], 0, 0], rotate(r)), c = Math.cos(x.rotation), s = Math.sin(x.rotation);
    if (e.columnSpacing) x.columnSpacing = e.columnSpacing * (R[0] * c + R[1] * s);
    if (e.rowSpacing) x.rowSpacing = e.rowSpacing * (R[3] * c - R[2] * s);
    if (e.attribs) x.attribs = e.attribs.map((q) => { const y = affineText(q, m); if (q.handle != null) y.handle = q.handle; return y; });
    return [x];
  }
  const parts = depth < 8 ? explodeEntity(doc, e) : null;
  if (!parts) return null;
  const out = [];
  for (const q of parts) { // yazı, tarama, ölçü: yalnız o nesne çizim ilkellerine döner, ötekiler kesin kalır
    const y = affineEntity(doc, q, m, depth + 1) || affinePrims(doc, q, m);
    if (!y) return null;
    out.push(...y);
  }
  return out;
}
