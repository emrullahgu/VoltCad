// Tarama sınırlarının kesin geometrisi — DOM yok. Belge: docs/features/tarama-sinir.md
//   pathVertices  sınır yolu (polyline ya da doğru/yay/elips/spline kenarlı) → bulge'lı köşeler; DXF yazımı, alan ve budama
//   hatchLoops    taramanın gerçekten dolu alanı (ada biçimi uygulanmış, dış CCW / delik CW halkalar)
//   textIslands   bölgedeki yazıların kutuları (AutoCAD: yazı ada sayılır, desen yazının üstünden geçmez)
//   subtractAt    tıklanan parçayı taramadan çıkarma (TRIM)
import { textWidth } from './geometry.js';
import { ringDepths } from './hatchpat.js';
import { ellCurve, curveArcs, vertsArea } from './exactbound.js';
import { curveOf } from './curves.js';
import { combineLoops, loopArea, reverseLoop, OPS } from './region.js';
import { tameAngle } from './angle.js';

const TAU = Math.PI * 2;
const hyp = Math.hypot;

/** Yön ve sınırlarıyla süpürme (geometry.js arcPts/ellipsePts ile aynı kural) */
function sweepOf(a0, a1, ccw) {
  let s = tameAngle(ccw ? a1 - a0 : a0 - a1);
  while (s <= 1e-9) s += TAU;
  if (s > TAU) s = TAU;
  return ccw ? s : -s;
}

/** Tek kenar → bulge'lı köşeler (son nokta dahil) */
function edgeVertices(ed) {
  if (ed.type === 1) return [{ x: ed.start.x, y: ed.start.y, bulge: 0 }, { x: ed.end.x, y: ed.end.y, bulge: 0 }];
  if (ed.type === 2 || ed.type === 3) {
    const ccw = ed.isCCW !== false, a0 = ccw ? ed.startAngle : -ed.startAngle, a1 = ccw ? ed.endAngle : -ed.endAngle, sw = sweepOf(a0, a1, ccw), c = ed.center;
    const out = [];
    let ev;
    if (ed.type === 2) {
      ev = ellCurve(c.x, c.y, ed.radius, 0, 0, ed.radius).ev;
      const m = Math.max(1, Math.ceil(Math.abs(sw) / Math.PI - 1e-6)), b = Math.tan(sw / m / 4);
      for (let k = 0; k < m; k++) { const [x, y] = ev(a0 + (sw * k) / m); out.push({ x, y, bulge: b }); }
    } else {
      const M = ed.end, L = hyp(M.x, M.y) || 1, r = ed.lengthOfMinorAxis / L;
      ev = ellCurve(c.x, c.y, M.x, M.y, -M.y * r, M.x * r).ev;
      curveArcs(ev, a0, a0 + sw, 1e-6 * L, out);
    }
    const [x, y] = ev(a0 + sw);
    out.push({ x, y, bulge: 0 });
    return out;
  }
  if (ed.type === 4) {
    const C = curveOf({ type: 'SPLINE', flag: 0, degree: ed.degree || 3, controlPoints: ed.controlPoints || [], knots: ed.knots, weights: ed.weights, fitPoints: ed.fitDatum || [] });
    if (!C) return [];
    let S = 0;
    const p0 = C.ev(C.t0);
    for (let k = 1; k <= 16; k++) { const p = C.ev(C.t0 + ((C.t1 - C.t0) * k) / 16); S = Math.max(S, hyp(p[0] - p0[0], p[1] - p0[1])); }
    const out = curveArcs(C.ev, C.t0, C.t1, 1e-6 * S), p1 = C.ev(C.t1);
    out.push({ x: p1[0], y: p1[1], bulge: 0 });
    return out;
  }
  return [];
}

/** Sınır yolu → kapalı, bulge'lı köşeler (OCS). Kenarlı yolda ardışık kenarların ortak uçları tek köşe olur. */
export function pathVertices(bp) {
  if (bp?.vertices) return bp.vertices.map((v) => ({ x: v.x, y: v.y, bulge: v.bulge || 0 }));
  const out = [];
  let S = 0;
  for (const ed of bp?.edges || []) {
    const v = edgeVertices(ed);
    if (!v.length) continue;
    for (const p of v) S = Math.max(S, hyp(p.x - v[0].x, p.y - v[0].y));
    const last = out[out.length - 1];
    if (last && hyp(last.x - v[0].x, last.y - v[0].y) <= 1e-6 * S) out.pop();
    out.push(...v);
  }
  if (out.length > 1) { const a = out[0], b = out[out.length - 1]; if (hyp(a.x - b.x, a.y - b.y) <= 1e-6 * S) out.pop(); }
  return out;
}

const toLoop = (v) => v.map((p) => ({ x: p.x, y: p.y, b: p.bulge || 0 }));
const ccwLoop = (lp) => (loopArea(lp) < 0 ? reverseLoop(lp) : lp);
const flat = (v) => { const r = []; for (const p of v) r.push(p.x, p.y); return r; };
const sampled = (v) => { // iç içelik sınaması için yay ortaları eklenmiş halka
  const r = [];
  v.forEach((p, i) => { r.push(p.x, p.y); const q = v[(i + 1) % v.length], b = p.bulge || 0; if (b) for (const k of [0.25, 0.5, 0.75]) { const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, c = hyp(dx, dy); if (!c) continue; const R = c / (2 * Math.sin(th / 2)), h = R * Math.cos(th / 2), ox = (p.x + q.x) / 2 - (h * dy) / c, oy = (p.y + q.y) / 2 + (h * dx) / c, a = Math.atan2(p.y - oy, p.x - ox) + th * k; r.push(ox + Math.abs(R) * Math.cos(a), oy + Math.abs(R) * Math.sin(a)); } });
  return r;
};
const boxOf = (r) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < r.length; i += 2) { a = Math.min(a, r[i]); c = Math.max(c, r[i]); b = Math.min(b, r[i + 1]); d = Math.max(d, r[i + 1]); } return [a, b, c, d]; };

/** Yollar kesişiyor mu (iç içe ya da ayrık değil): kenar kesişimi, kutu ön elemesiyle */
function anyCross(rings, boxes) {
  const n = rings.length;
  const orient = (a, b, c, d, x, y) => (c - a) * (y - b) - (d - b) * (x - a);
  let budget = 4e6;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = boxes[i], q = boxes[j];
    if (p[0] >= q[2] || q[0] >= p[2] || p[1] >= q[3] || q[1] >= p[3]) continue;
    const A = rings[i], B = rings[j];
    for (let a = 0; a < A.length; a += 2) {
      const a2 = (a + 2) % A.length, x0 = A[a], y0 = A[a + 1], x1 = A[a2], y1 = A[a2 + 1];
      if (Math.max(x0, x1) < q[0] || Math.min(x0, x1) > q[2] || Math.max(y0, y1) < q[1] || Math.min(y0, y1) > q[3]) continue;
      if ((budget -= B.length) < 0) return false;
      for (let b = 0; b < B.length; b += 2) {
        const b2 = (b + 2) % B.length;
        if (orient(x0, y0, x1, y1, B[b], B[b + 1]) * orient(x0, y0, x1, y1, B[b2], B[b2 + 1]) < 0 && orient(B[b], B[b + 1], B[b2], B[b2 + 1], x0, y0) * orient(B[b], B[b + 1], B[b2], B[b2 + 1], x1, y1) < 0) return true;
      }
    }
  }
  return false;
}

/**
 * Taramanın dolu alanı: ada biçimi (DXF 75) uygulanır, çift-tek kural; kesişen yollarda da doğru (XOR).
 * @returns {{x,y,b}[][]} dış halkalar CCW, delikler CW
 */
export function hatchLoops(e) {
  const V = (e.boundaryPaths || []).map(pathVertices).filter((v) => v.length >= 2);
  const rings = V.map(sampled), d = ringDepths(rings), st = +e.hatchStyle || 0;
  const idx = V.map((_, i) => i).filter((i) => (st === 2 ? d[i] === 0 : st === 1 ? d[i] <= 1 : true));
  const R = idx.map((i) => rings[i]);
  if (anyCross(R, R.map(boxOf))) {
    let acc = [];
    for (const i of idx) acc = acc.length ? combineLoops(acc, [ccwLoop(toLoop(V[i]))], OPS.XOR) : [ccwLoop(toLoop(V[i]))];
    return acc;
  }
  return idx.map((i) => { const lp = ccwLoop(toLoop(V[i])); return d[i] % 2 ? reverseLoop(lp) : lp; });
}

/** Taramanın net alanı (yaylar tam; elips/spline ≤ 10⁻⁶ bağıl) */
export const hatchNetArea = (e) => Math.abs(hatchLoops(e).reduce((s, lp) => s + loopArea(lp), 0));

/** Halkalar → polyline sınır yolları */
export const loopsToPaths = (loops) => loops.map((lp) => ({ boundaryPathTypeFlag: 3, hasBulge: lp.some((p) => p.b), isClosed: true, numberOfVertices: lp.length, vertices: lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })) }));

// ================================================================ yazı adaları
const inRing = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
const segsCross = (A, B) => anyCross([A, B], [boxOf(A), boxOf(B)]);

/** Metin ilkellerinin (aynı dönüşte) ortak kutusu — pay: yazı yüksekliğinin %30'u */
function textBox(list) {
  const rot = list[0].rot || 0, c = Math.cos(rot), s = Math.sin(rot);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity, h = 0;
  for (const p of list) {
    const w = textWidth(p.str, p.h) * (p.wf || 1), u = p.x * c + p.y * s, v = -p.x * s + p.y * c;
    const a = p.ha === 'center' ? u - w / 2 : p.ha === 'right' || p.ha === 'end' ? u - w : u;
    const b = p.va === 'middle' ? v - p.h / 2 : p.va === 'top' || p.va === 'hanging' ? v - p.h : v;
    u0 = Math.min(u0, a); u1 = Math.max(u1, a + w); v0 = Math.min(v0, b - (p.va === 'bottom' ? 0 : p.h * 0.1)); v1 = Math.max(v1, b + p.h); h = Math.max(h, p.h);
  }
  const m = h * 0.3;
  u0 -= m; v0 -= m; u1 += m; v1 += m;
  const at = (u, v) => [u * c - v * s, u * s + v * c];
  return [...at(u0, v0), ...at(u1, v0), ...at(u1, v1), ...at(u0, v1)];
}

/**
 * Bölgede taranacak yere düşen yazıların kutuları → ada halkaları. Yalnız tümü taranan alanın içinde kalan yazı ada olur
 * (sınıra taşan yazı atlanır); üst üste binen kutular birleşir.
 * @returns {{rings:number[][], uids:string[]}} rings[k].depth: ada derinliği
 */
export function textIslands(doc, outer, islands = [], { exclude = null, limit = 2000 } = {}) {
  const B = boxOf(outer), items = [], uids = new Set();
  const isl = islands.map((r) => [r, boxOf(r)]);
  for (const id of doc.query(B[0], B[1], B[2], B[3])) {
    if (exclude?.has?.(id) || items.length >= limit) continue;
    const it = doc.items.get(id);
    if (!it?.prims || !doc.isVisible(it)) continue;
    const groups = new Map();
    let k = 0;
    for (const p of it.prims) {
      if (p.t !== 'text' || !(p.h > 0) || !String(p.str ?? '').trim() || !doc.primVisible(p)) continue;
      const key = it.e.type === 'INSERT' ? k++ : Math.round((p.rot || 0) * 1e6);
      const g = groups.get(key); if (g) g.push(p); else groups.set(key, [p]);
    }
    for (const g of groups.values()) {
      const r = textBox(g), b = boxOf(r);
      if (b[0] < B[0] || b[1] < B[1] || b[2] > B[2] || b[3] > B[3] || !inRing(r[0], r[1], outer) || segsCross(r, outer)) continue;
      let depth = 1, bad = false;
      for (const [q, qb] of isl) {
        if (qb[0] > b[2] || qb[2] < b[0] || qb[1] > b[3] || qb[3] < b[1]) continue;
        if (inRing(r[0], r[1], q)) depth++;
        if (segsCross(r, q) || inRing(q[0], q[1], r)) { bad = true; break; }
      }
      if (bad || depth % 2 === 0) continue; // zaten boş bırakılan adanın içinde
      items.push({ r, b, depth });
      if (it.e.uid) uids.add(it.e.uid);
    }
  }
  // üst üste binenler birleşir (çift-tek kuralda kesişen kutuların ortak alanı yeniden taranmasın)
  const out = [];
  for (const t of items) {
    let loop = [ccwLoop(toLoop([0, 2, 4, 6].map((i) => ({ x: t.r[i], y: t.r[i + 1] }))))], b = t.b;
    for (let i = out.length - 1; i >= 0; i--) {
      const o = out[i];
      if (o.depth !== t.depth || o.b[0] > b[2] || o.b[2] < b[0] || o.b[1] > b[3] || o.b[3] < b[1]) continue;
      const u = combineLoops(o.loop, loop, OPS.UNION).filter((lp) => loopArea(lp) > 0);
      if (u.length !== 1) continue; // ayrık
      loop = u; b = boxOf(flat(u[0])); out.splice(i, 1);
      i = out.length;
    }
    out.push({ loop, b, depth: t.depth });
  }
  return { rings: out.map((o) => Object.assign(flat(o.loop[0]), { depth: o.depth })), uids: [...uids] };
}

// ================================================================ budama
/**
 * Bölgeyi (dış + adalar, .bv kesin köşeli halkalar) taramanın dolu alanından çıkarır.
 * @returns {{paths:object[]|null, removed:number}} paths null: taramadan bir şey kalmadı
 */
export function subtractRegion(e, region) {
  const L = hatchLoops(e), A0 = L.reduce((s, lp) => s + loopArea(lp), 0);
  const vOf = (r) => { if (r.bv) return toLoop(r.bv); const v = []; for (let i = 0; i < r.length; i += 2) v.push({ x: r[i], y: r[i + 1], b: 0 }); return v; };
  const cut = [ccwLoop(vOf(region.outer)), ...(region.islands || []).filter((r) => (r.depth || 1) === 1).map((r) => reverseLoop(ccwLoop(vOf(r))))];
  const res = combineLoops(L, cut, OPS.SUBTRACT).filter((lp) => Math.abs(loopArea(lp)) > 1e-9 * Math.abs(A0));
  const A1 = res.reduce((s, lp) => s + loopArea(lp), 0);
  return { paths: res.length && A1 > 1e-9 * A0 ? loopsToPaths(res) : null, removed: A0 - A1 };
}
export { vertsArea };
