// Geometrik düzenleme işlemleri: kırp (TRIM), uzat (EXTEND), öteleme (OFFSET), parçala (EXPLODE), birleştir/yuvarlat (FILLET)
import { affineEntity } from './affine.js'; // Ü3.4
import { makeWipeout } from './wipeout.js';
import { blockRefName } from './blockref.js';
import { mlBlockRefs } from './mleaderrefs.js';
import { explodeProxy } from './proxy/explode.js'; // Ü2.7
import { tameAngle } from './angle.js'; // Ü7
import { bulgePts, mul, translate, rotate, scale, I, tess, newTessPass, TESS_LIMITS, cellOffsets } from './geometry.js';
import { transformEntity, normalizeOcs } from './document.js';
import { isTiltedOcs, ocsMatrix, ocsPoint, ocsHeight, planeCopy, normalOf } from './ocs.js';
import { curveOf, nearestParam, intersectCurveSegs, offsetCurve } from './curves.js';
import { offsetEntities } from './offset2d.js';
import { fillQuads } from './fillquads.js';
import { insertZ, explodeZ, explodeSolid } from './explodez.js';
import { plotHatchSegments } from './hatchplot.js';
import { overkillPlan } from './overkill.js';
import { isInf, infBase, infPrim, infPiece, infParam } from './infline.js';
import { registry as EXT, getHost } from './ext-api.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const norm = (a) => ((a % TAU) + TAU) % TAU;
const EPS = 1e-9;

// ---------- Parça (piece) gösterimi ----------
// L: {k:'L', a:[x,y], b:[x,y]}   A: {k:'A', c:[x,y], r, a0, sw}  (a0'dan sw kadar; sw>0 CCW, sw<0 CW)
/** Eğik düzlemdeki (normali ±Z olmayan) nesnede null: parçalar üstten görünüşte yay değildir; komut nesneyi değiştirmeden reddeder */
export function piecesOf(e) {
  if (isTiltedOcs(e)) return null;
  const ee = clone(e);
  normalizeOcs(ee);
  switch (ee.type) {
    case 'LINE': return { pieces: [{ k: 'L', a: [ee.startPoint.x, ee.startPoint.y], b: [ee.endPoint.x, ee.endPoint.y] }], closed: false };
    case 'ARC': { let sw = tameAngle(ee.endAngle - ee.startAngle); while (sw <= EPS) sw += TAU; return { pieces: [{ k: 'A', c: [ee.center.x, ee.center.y], r: ee.radius, a0: ee.startAngle, sw }], closed: false }; }
    case 'CIRCLE': return { pieces: [{ k: 'A', c: [ee.center.x, ee.center.y], r: ee.radius, a0: 0, sw: TAU }], closed: true, circle: true };
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (ee.vertices || []).filter((x) => !(x.flag & 16));
      const closed = (ee.flag & 1) === 1;
      const n = v.length, segs = closed ? n : n - 1, out = [];
      for (let i = 0; i < segs; i++) {
        const p = v[i], q = v[(i + 1) % n], b = p.bulge || 0;
        const w = p.startWidth || p.endWidth ? { w: [p.startWidth || 0, p.endWidth || 0] } : null; // parça genişliği (Ü1.10)
        if (Math.abs(b) < 1e-12 || (p.x === q.x && p.y === q.y)) { out.push({ k: 'L', a: [p.x, p.y], b: [q.x, q.y], ...w }); continue; }
        const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
        const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
        const cx = (p.x + q.x) / 2 - (h * dy) / ch, cy = (p.y + q.y) / 2 + (h * dx) / ch;
        out.push({ k: 'A', c: [cx, cy], r: Math.abs(r), a0: Math.atan2(p.y - cy, p.x - cx), sw: th, ...w });
      }
      return { pieces: out, closed, poly: true };
    }
    default: return null;
  }
}
/** Kopya; ters OCS (z = −1) ise WCS karşılığı (yükselti ve kalınlık işareti dahil) */
export const uprightClone = (e) => { const x = clone(e); normalizeOcs(x); return x; };
/** Nesnenin düzleminin WCS yükseltisi (çizgide başlangıç z'si); ters OCS'te işaret döner */
export function elevationOf(e) {
  const s = e.extrusionDirection?.z < -0.5 ? -1 : 1, z = (p) => p?.z || 0;
  if (e.type === 'LINE') return z(e.startPoint);
  if (isInf(e)) return z(infBase(e));
  if (e.type === 'SPLINE') return z(e.controlPoints?.length ? e.controlPoints[0] : e.fitPoints?.[0]);
  if (e.type === 'ELLIPSE') return z(e.center);
  return s * (e.type === 'ARC' || e.type === 'CIRCLE' ? z(e.center) : (typeof e.elevation === 'object' ? z(e.elevation) : e.elevation) || 0) || 0;
}
// birleşen nesnenin kaynaktan aldığı özellikler (şekil ve kimlik dışında)
const JOIN_PROPS = ['layer', 'colorIndex', 'color', '_hex', 'colorName', 'lineType', 'lineTypeScale', 'lineweight', 'thickness', 'transparency', 'transparencyType',
  'plotStyleName', 'plotStyle', 'plotStyleHandle', 'materialName', 'material', 'materialHandle', 'isVisible'];
// kaynağın taşıdığı VoltCAD verisi: etiketin izlediği alan kimliği, devre, tel, acil, aydınlatma grubu, oda açıklığı, hesap yüzeyi
const JOIN_DATA = ['_fid', '_circuit', '_wire', '_acil', '_lgrp', '_roomop', '_calcsurf', 'xdata'];
/** JOIN / PEDIT Birleştir sonucu kaynağın özelliklerini ve verisini taşır (AutoCAD) */
export function joinProps(e0, keys = [...JOIN_PROPS, ...JOIN_DATA]) {
  const o = {}, e = uprightClone(e0);
  for (const k of keys) if (e[k] !== undefined) o[k] = clone(e[k]);
  o.colorIndex ??= 256;
  return o;
}
/** Tüm polyline için geçerli sabit genişlik (yoksa 0) */
const uniformWidth = (e) => e.constantWidth || e.startWidth || 0;
/** Doğrusal değişen genişliğin [ua, ub] aralığındaki uçları; genişlik yoksa undefined */
const cutWidth = (w, ua, ub) => w && [w[0] + (w[1] - w[0]) * ua, w[0] + (w[1] - w[0]) * ub];
/**
 * Parça genişliklerini ([başlangıç, bitiş] | undefined) köşelere yazar. Hepsi eşitse constantWidth'e indirger
 * (DXF yazıcısı yalnız sabit genişliği aktarır).
 */
export function writeWidths(e, ws) {
  for (const v of e.vertices) { delete v.startWidth; delete v.endWidth; }
  const c = ws[0]?.[0] || 0;
  if (ws.every((w) => Math.abs((w?.[0] || 0) - c) < 1e-9 && Math.abs((w?.[1] || 0) - c) < 1e-9)) { e.constantWidth = c; return e; }
  e.constantWidth = 0;
  ws.forEach((w, i) => { e.vertices[i].startWidth = w?.[0] || 0; e.vertices[i].endWidth = w?.[1] || 0; });
  return e;
}
export const pieceAt = (pc, u) => pc.k === 'L' ? [pc.a[0] + (pc.b[0] - pc.a[0]) * u, pc.a[1] + (pc.b[1] - pc.a[1]) * u] : [pc.c[0] + pc.r * Math.cos(pc.a0 + pc.sw * u), pc.c[1] + pc.r * Math.sin(pc.a0 + pc.sw * u)];

/** Parçanın bir noktaya en yakın parametresi (0..1) ve mesafesi */
export function nearestOnPiece(pc, x, y) {
  if (pc.k === 'L') {
    const dx = pc.b[0] - pc.a[0], dy = pc.b[1] - pc.a[1], L = dx * dx + dy * dy;
    let u = L ? ((x - pc.a[0]) * dx + (y - pc.a[1]) * dy) / L : 0; u = Math.max(0, Math.min(1, u));
    const p = pieceAt(pc, u); return { u, d: Math.hypot(p[0] - x, p[1] - y) };
  }
  const ang = Math.atan2(y - pc.c[1], x - pc.c[0]);
  let rel = pc.sw >= 0 ? norm(ang - pc.a0) : norm(pc.a0 - ang);
  const swa = Math.abs(pc.sw);
  let u;
  if (rel <= swa) u = rel / swa;
  else u = (rel - swa) < (TAU - rel) ? 1 : 0;
  const p = pieceAt(pc, u); return { u, d: Math.hypot(p[0] - x, p[1] - y) };
}

/** Parça ile doğru parçası (segment) kesişim parametreleri; infinite: segment sonsuz doğru kabul edilir */
function intersectPieceSeg(pc, x1, y1, x2, y2, infinite = false) {
  const out = [];
  if (pc.k === 'L') {
    const [ax, ay] = pc.a, [bx, by] = pc.b;
    const d1x = bx - ax, d1y = by - ay, d2x = x2 - x1, d2y = y2 - y1;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-14) return out;
    const u = ((x1 - ax) * d2y - (y1 - ay) * d2x) / den;
    const v = ((x1 - ax) * d1y - (y1 - ay) * d1x) / den;
    if (u >= -1e-9 && u <= 1 + 1e-9 && (infinite || (v >= -1e-9 && v <= 1 + 1e-9))) out.push(Math.max(0, Math.min(1, u)));
    return out;
  }
  const [cx, cy] = pc.c, r = pc.r;
  const dx = x2 - x1, dy = y2 - y1, fx = x1 - cx, fy = y1 - cy;
  const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (a < 1e-20 || disc < 0) return out;
  const sq = Math.sqrt(disc);
  for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
    if (!infinite && (t < -1e-9 || t > 1 + 1e-9)) continue;
    const px = x1 + dx * t, py = y1 + dy * t;
    const ang = Math.atan2(py - cy, px - cx);
    const rel = pc.sw >= 0 ? norm(ang - pc.a0) : norm(pc.a0 - ang);
    const swa = Math.abs(pc.sw);
    if (rel <= swa + 1e-9) out.push(Math.min(1, rel / swa));
    else if (swa >= TAU - 1e-9) out.push(0);
  }
  return out;
}

/** Hedef varlık dışındaki görünür tüm çizgi parçaları (kesici kenarlar) */
function cuttingSegments(doc, excludeId, bbox) {
  const segs = [];
  const pad = bbox ? Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) * 0.001 : 0;
  const ids = bbox ? doc.query(bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad) : doc.items.keys();
  for (const id of ids) {
    if (id === excludeId) continue;
    const it = doc.items.get(id);
    if (!it?.bbox || !doc.isVisible(it)) continue;
    for (const p of it.prims) {
      if (p.ph && p.tc) continue; // u2-2-ole-onizleme-fix: OLE önizleme içeriği (hücre çizgileri, dolgular, beyaz zemin) kesici kenar değil; çerçeve kalır
      if (p.t === 'pl') {
        const r = p.pts;
        for (let i = 0; i + 3 < r.length; i += 2) segs.push([r[i], r[i + 1], r[i + 2], r[i + 3]]);
        if (p.closed && r.length >= 4) segs.push([r[r.length - 2], r[r.length - 1], r[0], r[1]]);
      } else if (p.t === 'fill' && !p.hatch) {
        for (const r of p.rings) for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; segs.push([r[i], r[i + 1], r[j], r[j + 1]]); }
      }
    }
  }
  return segs;
}

/** Parametre aralığından [t0,t1] (toplam parametre: parça indeksi + u) yeni varlık üretir */
export function subEntity(e, P, t0, t1) {
  const base = uprightClone(e);
  delete base.handle;
  const pcs = [];
  const i0 = Math.floor(t0), i1 = Math.min(P.pieces.length - 1, Math.ceil(t1) - 1);
  for (let i = Math.max(0, i0); i <= i1; i++) {
    const pc = P.pieces[i];
    const ua = Math.max(0, t0 - i), ub = Math.min(1, t1 - i);
    if (ub - ua < 1e-12) continue;
    if (pc.k === 'L') pcs.push({ k: 'L', a: pieceAt(pc, ua), b: pieceAt(pc, ub), w: cutWidth(pc.w, ua, ub) });
    else pcs.push({ k: 'A', c: pc.c, r: pc.r, a0: pc.a0 + pc.sw * ua, sw: pc.sw * (ub - ua), w: cutWidth(pc.w, ua, ub) });
  }
  if (!pcs.length) return null;
  if (!P.poly) {
    const pc = pcs[0];
    const el = elevationOf(e);
    if (pc.k === 'L') { // z: çizgide uçlar arasında doğrusal, polyline parçasında yükselti
      const { startPoint: a, endPoint: b } = e, sl = a && b && (a.z || 0) !== (b.z || 0) ? ((b.z || 0) - (a.z || 0)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1) : 0;
      const Z = (q) => el + (sl ? ((q[0] - a.x) * (b.x - a.x) + (q[1] - a.y) * (b.y - a.y)) * sl : 0);
      return { ...base, type: 'LINE', startPoint: { x: pc.a[0], y: pc.a[1], z: Z(pc.a) }, endPoint: { x: pc.b[0], y: pc.b[1], z: Z(pc.b) } };
    }
    const s = pc.sw >= 0 ? pc.a0 : pc.a0 + pc.sw, en = pc.sw >= 0 ? pc.a0 + pc.sw : pc.a0;
    const out = { ...base, type: 'ARC', center: { x: pc.c[0], y: pc.c[1], z: el }, radius: pc.r, startAngle: norm(s), endAngle: norm(en), extrusionDirection: { x: 0, y: 0, z: 1 } };
    return out;
  }
  const verts = pcs.map((pc) => { const p = pieceAt(pc, 0); return { x: p[0], y: p[1], bulge: pc.k === 'A' ? Math.tan(pc.sw / 4) : 0 }; });
  const last = pieceAt(pcs[pcs.length - 1], 1);
  verts.push({ x: last[0], y: last[1], bulge: 0 });
  const out = { ...base, type: 'LWPOLYLINE', flag: (base.flag || 0) & ~1, vertices: verts, extrusionDirection: { x: 0, y: 0, z: 1 } };
  return uniformWidth(base) ? out : writeWidths(out, pcs.map((pc) => pc.w));
}

/**
 * Hızlı kırp: tıklanan noktanın bulunduğu, iki kesişim arasındaki kısmı siler.
 * @returns {{remove:boolean, add:object[]}|null}
 */
function trimCurve(doc, id, it, x, y) {
  const C = curveOf(it.e);
  if (!C) return null;
  const segs = cuttingSegments(doc, id, it.bbox);
  const span = C.t1 - C.t0, eps = span * 1e-7;
  let ts = [...new Set(intersectCurveSegs(C, segs).map((t) => +t.toFixed(12)))].sort((a, b) => a - b);
  if (!C.closed) ts = ts.filter((t) => t > C.t0 + eps && t < C.t1 - eps);
  if (!ts.length) return { remove: true, add: [] };
  const tc = nearestParam(C, x, y).t;
  if (C.closed) {
    if (ts.length < 2 && C.periodic) return null;
    let lo = ts.filter((t) => t < tc).pop(), hi = ts.find((t) => t > tc);
    if (C.periodic) {
      if (lo === undefined) lo = ts[ts.length - 1] - span;
      if (hi === undefined) hi = ts[0] + span;
      return { remove: true, add: [C.make(hi, lo + span)] };
    }
    // kapalı (periyodik olmayan) spline: kalan iki uçlu parça ayrı eğriler olarak
    const add = [];
    if (lo === undefined || hi === undefined) {
      const a = hi ?? ts[0], b = lo ?? ts[ts.length - 1];
      if (b - a > eps) add.push(C.make(a, b));
      return { remove: true, add };
    }
    if (lo - C.t0 > eps) add.push(C.make(C.t0, lo));
    if (C.t1 - hi > eps) add.push(C.make(hi, C.t1));
    return { remove: true, add };
  }
  const lo = ts.filter((t) => t < tc - eps).pop() ?? C.t0;
  const hi = ts.find((t) => t > tc + eps) ?? C.t1;
  const add = [];
  if (lo - C.t0 > eps) add.push(C.make(C.t0, lo));
  if (C.t1 - hi > eps) add.push(C.make(hi, C.t1));
  return { remove: true, add };
}

export function trimEntity(doc, id, x, y) {
  const it = doc.items.get(id);
  if (it && (it.e.type === 'ELLIPSE' || it.e.type === 'SPLINE')) return trimCurve(doc, id, it, x, y);
  const P = it && piecesOf(it.e);
  if (!P) return null;
  const N = P.pieces.length;
  let best = { t: 0, d: Infinity };
  P.pieces.forEach((pc, i) => { const r = nearestOnPiece(pc, x, y); if (r.d < best.d) best = { t: i + r.u, d: r.d }; });
  const ts = [];
  const segs = cuttingSegments(doc, id, it.bbox);
  P.pieces.forEach((pc, i) => { for (const s of segs) for (const u of intersectPieceSeg(pc, s[0], s[1], s[2], s[3])) ts.push(i + u); });
  // kapalı olmayan polyline'ın kendi parçalarıyla kesişimi de kesici sayılır
  const uniq = [...new Set(ts.map((t) => +t.toFixed(9)))].filter((t) => !P.closed ? t > 1e-7 && t < N - 1e-7 : true).sort((a, b) => a - b);
  if (!uniq.length) return { remove: true, add: [] };
  const tc = best.t;
  if (P.closed) {
    if (uniq.length < 2) return null;
    let lo = uniq.filter((t) => t < tc).pop(), hi = uniq.find((t) => t > tc);
    const add = [];
    if (P.circle) {
      if (lo === undefined) lo = uniq[uniq.length - 1] - N;
      if (hi === undefined) hi = uniq[0] + N;
      // kalan yay: hi -> lo + N
      const pc = P.pieces[0];
      const a0 = pc.a0 + TAU * hi, a1 = pc.a0 + TAU * (lo + 1);
      add.push({ ...uprightClone(it.e), type: 'ARC', startAngle: norm(a0), endAngle: norm(a1), handle: undefined });
      return { remove: true, add };
    }
    // kapalı polyline: kalan kısım hi..(lo+N) — tek açık polyline
    if (lo === undefined) lo = uniq[uniq.length - 1] - N;
    if (hi === undefined) hi = uniq[0] + N;
    let t0 = hi, t1 = lo + N;
    if (t0 >= N) { t0 -= N; t1 -= N; }
    const r = subEntity(it.e, { ...P, pieces: [...P.pieces, ...P.pieces] }, t0, t1);
    if (r) add.push(r);
    return { remove: true, add };
  }
  const lo = uniq.filter((t) => t < tc - 1e-9).pop() ?? 0;
  const hi = uniq.find((t) => t > tc + 1e-9) ?? N;
  const add = [];
  if (lo > 1e-9) { const r = subEntity(it.e, P, 0, lo); if (r) add.push(r); }
  if (hi < N - 1e-9) { const r = subEntity(it.e, P, hi, N); if (r) add.push(r); }
  return { remove: true, add };
}

/** Uzat: tıklanan uca en yakın sınıra kadar (LINE, ARC, açık LWPOLYLINE uç parçası) */
export function extendEntity(doc, id, x, y) {
  const it = doc.items.get(id);
  if (!it || isTiltedOcs(it.e)) return null;
  const e = clone(it.e);
  normalizeOcs(e);
  const segs = cuttingSegments(doc, id, null);
  const far = 1e12;
  if (e.type === 'LINE' || ((e.type === 'LWPOLYLINE') && !(e.flag & 1) && e.vertices?.length >= 2)) {
    let A, B, setB;
    if (e.type === 'LINE') {
      const s = e.startPoint, en = e.endPoint;
      const atEnd = Math.hypot(x - en.x, y - en.y) <= Math.hypot(x - s.x, y - s.y);
      A = atEnd ? s : en; B = atEnd ? en : s;
      setB = (p) => { B.x = p[0]; B.y = p[1]; };
    } else {
      const v = e.vertices, n = v.length;
      const atEnd = Math.hypot(x - v[n - 1].x, y - v[n - 1].y) <= Math.hypot(x - v[0].x, y - v[0].y);
      if (atEnd && Math.abs(v[n - 2].bulge || 0) > 1e-12) return null;
      if (!atEnd && Math.abs(v[0].bulge || 0) > 1e-12) return null;
      A = atEnd ? v[n - 2] : v[1]; B = atEnd ? v[n - 1] : v[0];
      setB = (p) => { B.x = p[0]; B.y = p[1]; };
    }
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
    if (L < 1e-12) return null;
    const ray = { k: 'L', a: [B.x, B.y], b: [B.x + (dx / L) * far, B.y + (dy / L) * far] };
    let bestU = Infinity;
    for (const s of segs) for (const u of intersectPieceSeg(ray, s[0], s[1], s[2], s[3])) if (u * far > 1e-7 * L && u < bestU) bestU = u;
    if (!isFinite(bestU)) return null;
    setB(pieceAt(ray, bestU));
    return e;
  }
  if (e.type === 'ELLIPSE') {
    const C = curveOf(e);
    if (!C || C.closed) return null;
    const pe = C.ev(C.t1), ps = C.ev(C.t0);
    const atEnd = Math.hypot(x - pe[0], y - pe[1]) <= Math.hypot(x - ps[0], y - ps[1]);
    const rest = TAU - (C.t1 - C.t0);
    // uzatma aralığı: uçtan boşluk boyunca
    const R = { ...C, t0: atEnd ? C.t1 : C.t0 - rest, t1: atEnd ? C.t1 + rest : C.t0 };
    const ts = intersectCurveSegs(R, segs).filter((t) => (atEnd ? t > C.t1 + 1e-9 : t < C.t0 - 1e-9));
    if (!ts.length) return null;
    if (atEnd) e.endAngle = norm(Math.min(...ts)); else e.startAngle = norm(Math.max(...ts));
    return e;
  }
  if (e.type === 'ARC') {
    const c = [e.center.x, e.center.y];
    const ps = [c[0] + e.radius * Math.cos(e.startAngle), c[1] + e.radius * Math.sin(e.startAngle)];
    const pe = [c[0] + e.radius * Math.cos(e.endAngle), c[1] + e.radius * Math.sin(e.endAngle)];
    const atEnd = Math.hypot(x - pe[0], y - pe[1]) <= Math.hypot(x - ps[0], y - ps[1]);
    let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= EPS) sw += TAU;
    const rest = TAU - sw;
    const pc = atEnd ? { k: 'A', c, r: e.radius, a0: e.endAngle, sw: rest } : { k: 'A', c, r: e.radius, a0: e.startAngle, sw: -rest };
    let bestU = Infinity;
    for (const s of segs) for (const u of intersectPieceSeg(pc, s[0], s[1], s[2], s[3])) if (u > 1e-9 && u < bestU) bestU = u;
    if (!isFinite(bestU)) return null;
    if (atEnd) e.endAngle = norm(e.endAngle + rest * bestU); else e.startAngle = norm(e.startAngle - rest * bestU);
    return e;
  }
  return null;
}

/** Öteleme (OFFSET): d mesafesinde, (sx,sy) tarafına */
export function offsetEntity(e0, d, sx, sy) {
  if (e0.type === 'ELLIPSE' || e0.type === 'SPLINE') { const C = curveOf(e0); return C ? offsetCurve(clone(e0), C, d, sx, sy) : null; }
  if (isTiltedOcs(e0)) return null;
  const e = clone(e0);
  delete e.handle;
  normalizeOcs(e);
  if (e.type === 'LINE') {
    const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y, L = Math.hypot(dx, dy) || 1;
    let nx = -dy / L, ny = dx / L;
    if ((sx - e.startPoint.x) * nx + (sy - e.startPoint.y) * ny < 0) { nx = -nx; ny = -ny; }
    e.startPoint = { x: e.startPoint.x + nx * d, y: e.startPoint.y + ny * d, z: 0 };
    e.endPoint = { x: e.endPoint.x + nx * d, y: e.endPoint.y + ny * d, z: 0 };
    return e;
  }
  if (e.type === 'CIRCLE' || e.type === 'ARC') {
    const out = Math.hypot(sx - e.center.x, sy - e.center.y) > e.radius;
    const r = e.radius + (out ? d : -d);
    if (r <= 1e-9) return null;
    e.radius = r;
    return e;
  }
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    // yayları koruyan, kendini kesmeyen öteleme (src/offset2d.js, CavalierContours yöntemi); birden çok parça
    // çıkabilir — tümü için offsetEntities kullanılır, burada (geriye uyum) ilk parça döner
    return offsetEntities(e0, d, sx, sy)[0] || null;
  }
  return null;
}

/** İki çizgiyi yarıçapla yuvarlat (r=0: köşe birleştir). click noktaları korunacak tarafları belirler. */
export function filletLines(e1, c1, e2, c2, r) {
  const L = (e) => [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]];
  const [a1, b1] = L(e1), [a2, b2] = L(e2);
  const d1 = [b1[0] - a1[0], b1[1] - a1[1]], d2 = [b2[0] - a2[0], b2[1] - a2[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12) return null; // paralel
  const u = ((a2[0] - a1[0]) * d2[1] - (a2[1] - a1[1]) * d2[0]) / den;
  const X = [a1[0] + d1[0] * u, a1[1] + d1[1] * u];
  const par = (a, d, p) => ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]);
  // her çizgide tıklanan tarafa doğru birim yön (X'ten)
  const side = (a, b, d, c) => {
    const tx = par(a, d, X), tc = par(a, d, c);
    const sgn = tc >= tx ? 1 : -1;
    const keep = sgn > 0 ? (par(a, d, b) >= par(a, d, a) ? b : a) : (par(a, d, a) <= par(a, d, b) ? a : b);
    const len = Math.hypot(d[0], d[1]);
    return { dir: [(d[0] / len) * sgn, (d[1] / len) * sgn], keep };
  };
  const s1 = side(a1, b1, d1, c1), s2 = side(a2, b2, d2, c2);
  const n1 = clone(e1), n2 = clone(e2);
  delete n1.handle; delete n2.handle;
  if (r <= 1e-12) {
    n1.startPoint = { x: X[0], y: X[1], z: 0 }; n1.endPoint = { x: s1.keep[0], y: s1.keep[1], z: 0 };
    n2.startPoint = { x: X[0], y: X[1], z: 0 }; n2.endPoint = { x: s2.keep[0], y: s2.keep[1], z: 0 };
    return { lines: [n1, n2], arc: null };
  }
  const cosT = s1.dir[0] * s2.dir[0] + s1.dir[1] * s2.dir[1];
  const theta = Math.acos(Math.max(-1, Math.min(1, cosT)));
  if (theta < 1e-6 || Math.PI - theta < 1e-6) return null;
  const t = r / Math.tan(theta / 2);
  const T1 = [X[0] + s1.dir[0] * t, X[1] + s1.dir[1] * t], T2 = [X[0] + s2.dir[0] * t, X[1] + s2.dir[1] * t];
  const bis = [s1.dir[0] + s2.dir[0], s1.dir[1] + s2.dir[1]], bl = Math.hypot(bis[0], bis[1]);
  const dc = r / Math.sin(theta / 2);
  const C = [X[0] + (bis[0] / bl) * dc, X[1] + (bis[1] / bl) * dc];
  n1.startPoint = { x: T1[0], y: T1[1], z: 0 }; n1.endPoint = { x: s1.keep[0], y: s1.keep[1], z: 0 };
  n2.startPoint = { x: T2[0], y: T2[1], z: 0 }; n2.endPoint = { x: s2.keep[0], y: s2.keep[1], z: 0 };
  let g0 = Math.atan2(T1[1] - C[1], T1[0] - C[0]), g1 = Math.atan2(T2[1] - C[1], T2[0] - C[0]);
  if (norm(g1 - g0) > Math.PI) { const tmp = g0; g0 = g1; g1 = tmp; }
  const arc = { type: 'ARC', layer: e1.layer, colorIndex: e1.colorIndex ?? 256, center: { x: C[0], y: C[1], z: 0 }, radius: r, startAngle: norm(g0), endAngle: norm(g1), extrusionDirection: { x: 0, y: 0, z: 1 } };
  return { lines: [n1, n2], arc };
}

/** İlkellerden basit varlıklar (parçalama için yedek yol) */
export function primsToEntities(prims, base) {
  const out = [];
  for (const p of prims) {
    if (p.ph) continue; // u2-1-ole: yer tutucu (OLE çerçevesi/etiketi) gerçek geometri değil — DXF'e ve EXPLODE'a girmez
    const props = { layer: p.layer, colorIndex: p.color ? undefined : 256, ...(p.aci ? { colorIndex: p.aci } : p.color ? { color: parseInt(p.color.slice(1), 16), colorIndex: 257 } : {}), ...(p.dlw != null ? { lineweight: p.dlw } : {}) }; // aci / dlw: ölçü parçasının kendi rengi ve kalınlığı
    if (p.t === 'pl') {
      if (p.point) { out.push({ type: 'POINT', ...props, position: { x: p.pts[0], y: p.pts[1], z: 0 } }); continue; }
      if (p.lt) props.lineType = p.lt; // çizgi tipi ve nesne çizgi tipi ölçeği (48) korunur
      if (p.lts && p.lts !== 1) props.lineTypeScale = p.lts;
      if (p.infinite) { const g = infPrim(p); if (g) out.push({ type: g.ray ? 'RAY' : 'XLINE', ...props, firstPoint: { x: g.x, y: g.y, z: 0 }, unitDirection: { x: g.dx, y: g.dy, z: 0 } }); continue; }
      if (p.pts.length === 4) out.push({ type: 'LINE', ...props, startPoint: { x: p.pts[0], y: p.pts[1], z: 0 }, endPoint: { x: p.pts[2], y: p.pts[3], z: 0 } });
      else { const v = []; for (let i = 0; i < p.pts.length; i += 2) v.push({ x: p.pts[i], y: p.pts[i + 1], bulge: 0 }); out.push({ type: 'LWPOLYLINE', ...props, flag: p.closed ? 1 : 0, vertices: v }); }
    } else if (p.t === 'wipe') {
      for (const ring of p.rings) {
        const points = [];
        for (let i = 0; i < ring.length; i += 2) points.push([ring[i], ring[i + 1]]);
        const mask = makeWipeout(points, props, { frame: false });
        if (mask) out.push(mask);
      }
    } else if (p.t === 'fill') {
      const many = !p.hatch && p.rings.length > 1, C = ([x, y]) => ({ x, y }); // delikli dolgu: parçalar + sınırlar (delik dolmaz)
      if (many) for (const q of fillQuads(p.rings)) out.push({ type: 'SOLID', ...props, corner1: C(q[0]), corner2: C(q[1]), corner3: C(q[2]), corner4: C(q[3]) });
      for (const r of p.rings) {
        if (!many && !p.hatch && r.length === 8) { out.push({ type: 'SOLID', ...props, corner1: { x: r[0], y: r[1] }, corner2: { x: r[2], y: r[3] }, corner3: { x: r[6], y: r[7] }, corner4: { x: r[4], y: r[5] } }); continue; }
        if (!many && !p.hatch && r.length === 6) { out.push({ type: 'SOLID', ...props, corner1: { x: r[0], y: r[1] }, corner2: { x: r[2], y: r[3] }, corner3: { x: r[4], y: r[5] }, corner4: { x: r[4], y: r[5] } }); continue; }
        const v = []; for (let i = 0; i < r.length; i += 2) v.push({ x: r[i], y: r[i + 1], bulge: 0 });
        out.push({ type: 'LWPOLYLINE', ...props, flag: 1, vertices: v });
      }
    } else if (p.t === 'text') {
      const ha = { left: 0, center: 1, right: 2 }[p.ha] ?? 0, va = { alphabetic: 0, bottom: 1, middle: 2, top: 3 }[p.va] ?? 0;
      out.push({ type: 'TEXT', ...props, text: p.str, startPoint: { x: p.x, y: p.y }, endPoint: { x: p.x, y: p.y }, textHeight: p.h, rotation: p.rot, xScale: Math.abs(p.wf || 1), ...(p.wf < 0 ? { generationFlag: 2 } : {}), ...(p.obl ? { obliqueAngle: p.wf < 0 ? -p.obl : p.obl } : {}), ...(p.sn ? { styleName: p.sn } : {}), halign: ha, valign: va });
    }
  }
  return out;
}

/** Eğik düzlemdeki polyline → 3B konumunu koruyan LINE ve (aynı normalli) ARC parçaları */
function explodeTilted(e) {
  const n = e.extrusionDirection, h = ocsHeight(e), base = clone(e);
  for (const k of ['handle', 'vertices', 'flag', 'constantWidth', 'startWidth', 'endWidth', 'elevation']) delete base[k];
  return piecesOf(planeCopy(e)).pieces.map((pc) => {
    const x = clone(base);
    if (pc.k === 'L') return { ...x, type: 'LINE', startPoint: ocsPoint(n, ...pc.a, h), endPoint: ocsPoint(n, ...pc.b, h) };
    const s = Math.min(pc.a0, pc.a0 + pc.sw);
    return { ...x, type: 'ARC', center: { x: pc.c[0], y: pc.c[1], z: h }, radius: pc.r, startAngle: norm(s), endAngle: norm(s + Math.abs(pc.sw)) };
  });
}

/** ByBlock renk / çizgi tipi / kalınlık parçalanınca eklemeninkine döner (gerçek renk dahil) */
function byBlockFrom(x, e) {
  if (x.colorIndex === 0) { x.colorIndex = e.colorIndex ?? 256; if (e.color != null && !(x.colorIndex >= 1 && x.colorIndex <= 255)) x.color = e.color; else delete x.color; for (const k of ['colorName', '_hex']) if (x.color != null && e[k] != null) x[k] = e[k]; else delete x[k]; }
  if (x.lineType && String(x.lineType).toUpperCase() === 'BYBLOCK') x.lineType = e.lineType || '';
  if (x.lineweight === 30 || x.lineweight === -2) { if (e.lineweight != null) x.lineweight = e.lineweight; else delete x.lineweight; }
  return x;
}
/** İlkellere indirgenen ByBlock nesnenin parçaları ByBlock kalır (ilkelde bu bilgi yoktur): sonra eklemeninkini alırlar */
export function keepByBlock(parts, e) {
  if (/INSERT|DIMENSION|TABLE/.test(e.type)) return parts; // blok tabanlı: içindekilerin kendi özellikleri
  for (const x of parts) {
    if (e.colorIndex === 0 && x.colorIndex === 256) x.colorIndex = 0;
    if (!x.lineType && String(e.lineType || '').toUpperCase() === 'BYBLOCK') x.lineType = 'BYBLOCK';
    if (e.lineweight != null) x.lineweight = e.lineweight;
  }
  return parts;
}
/** Öznitelik (ATTRIB / sabit ATTDEF) → aynı görünen yazı */
function attText2(a, e) {
  const t = a.text && typeof a.text === 'object' ? a.text : a;
  return { type: 'TEXT', layer: a.layer || e.layer, colorIndex: a.colorIndex ?? 256, ...(a.color != null && a.colorIndex !== 256 ? { color: a.color } : {}), text: t.text || '', startPoint: { ...t.startPoint }, endPoint: { ...(t.endPoint || t.startPoint) }, textHeight: t.textHeight, rotation: t.rotation || 0, xScale: t.xScale || 1,
    ...(t.obliqueAngle ? { obliqueAngle: t.obliqueAngle } : {}), ...(t.styleName ? { styleName: t.styleName } : {}), halign: t.halign || 0, valign: t.valign || 0,
    ...(t.generationFlag ? { generationFlag: t.generationFlag } : {}), ...(ocsMatrix(a) ? { extrusionDirection: { ...normalOf(a) } } : {}) };
}

export const KEEP_WHOLE = new Set(['OLE2FRAME', 'OLEFRAME', 'IMAGE', 'PDFUNDERLAY', 'WIPEOUT']);
/** Parçala (EXPLODE). attdefs: öznitelikler etiketleriyle ATTDEF olur (AutoCAD; EXPLODE komutu), yoksa görünür değerler TEXT */
export function explodeEntity(doc, e, { attdefs = false } = {}) {
  const xp = EXT.exploders?.[e?.type]; // eklenti türleri (ext-api registerExploder, ör. yerel REGION)
  if (xp) { const r = xp(doc, e); if (r) return r; }
  if (e?._pass?.raw && !xp) return explodeProxy(doc, e); // Ü2.7: özel sınıflı ham varlık — kendi grafiğinden (izin bayraklarıyla)
  const props = (x) => ({ ...x });
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    if (isTiltedOcs(e)) return explodeTilted(e);
    const P = piecesOf(e);
    return P.pieces.map((pc) => subEntity(e, { pieces: [pc], poly: false }, 0, 1)).filter(Boolean).map((x) => { delete x.vertices; delete x.flag; delete x.constantWidth; return x; });
  }
  if (e.type === 'POLYLINE3D') { // Ü3.4
    const v = e.vertices || [], base = clone(e); for (const k of ['handle', 'vertices', 'flag']) delete base[k];
    return v.slice((e.flag & 1) ? 0 : 1).map((q, i) => ({ ...clone(base), type: 'LINE', startPoint: { x: ((e.flag & 1) ? q : v[i]).x, y: ((e.flag & 1) ? q : v[i]).y, z: ((e.flag & 1) ? q : v[i]).z || 0 }, endPoint: (({ x, y, z = 0 }) => ({ x, y, z }))((e.flag & 1) ? v[(i + 1) % v.length] : q) }));
  }
  if (e.type === 'INSERT') {
    const blk = doc.blocks.get(e.name);
    if (!blk || isTiltedOcs(e)) return null; // eğik blok: içeriğin 3B dönüşümü yok, yerinden oynatmak yerine parçalanmaz
    const flip = ocsMatrix(e); // −Z normal: içerik aynalı
    // görünürlük durumlu (dinamik) blok: yalnız etkin durumun nesneleri (geometry.js çizimiyle aynı; önceden tüm durumlar üst üste)
    const vis = blk._vis?.states?.length ? blk._vis.states.find((s) => s.name === e._state) || blk._vis.states[0] : null;
    const keep = vis ? new Set(vis.idx) : null;
    // r6-blok: AutoCAD dinamik blok örneği (*U…) etkin olmayan görünürlük durumlarını gizli nesne olarak taşır: parçalanınca çizimde görünmez kalıntı bırakmaz
    const dyn = /^\*U/i.test(e.name);
    const bents = (blk.entities || []).filter((x, i) => (!keep || keep.has(i)) && !(dyn && x.isVisible === false));
    const xs = e.xScale ?? 1, ys = e.yScale ?? 1;
    const uniform = Math.abs(Math.abs(xs) - Math.abs(ys)) < 1e-9 * Math.max(1, Math.abs(xs));
    const out = [];
    const bp = blk.basePoint || { x: 0, y: 0 };
    const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
    if (cols * rows * bents.length > TESS_LIMITS.explode) return null; // Ü7: 32767 × 32767 MINSERT belleği tüketirdi; nesne olduğu gibi kalır
    const pass = newTessPass(), Z = insertZ(e, bp);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const m0 = mul(translate(e.insertionPoint.x, e.insertionPoint.y), mul(rotate(e.rotation || 0), mul(translate(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0)), mul(scale(xs, ys), translate(-bp.x, -bp.y))))), m = flip ? mul(flip, m0) : m0;

      for (const be of bents) {
        if (be.type === 'ATTDEF' && !attdefs && (be.flags & 3) !== 2) continue; // sabit öznitelik (ATTRIB'i yok) görünen değeriyle yazıya döner
        let parts = explodeSolid(be, m, Z); // 3B katı / ağ (yoksa undefined)
        if (parts === null) return null;    // Z'si uygulanamayan ham katı: blok olduğu gibi kalır
        const solid = !!parts;
        // OLE, resim ve maske çizim ilkellerine indirgenemez (OLE yer tutucusu ve resim ilkelleri düşer): eşit olmayan ölçekte de nesne kendisi dönüştürülür
        if (solid) { if (out.length + parts.length > TESS_LIMITS.explode * 2) return null; }
        else if (uniform || KEEP_WHOLE.has(be.type)) {
          const x = clone(be); delete x.handle; transformEntity(x, m, { mirrText: true }); parts = [x]; // aynalı bloktaki ters yazı ters kalır (görünüş değişmez)
          // anno/annoscale: blok içindeki ek açıklamalı nesne görüntülendiği boyutta kalır — kâğıt boyutu commit'te modelden türetilir
          if (x._anno && typeof x._anno === 'object') { delete x._anno.paper; delete x._anno.k; delete x._anno.off; } // off eski k'ye bağlıydı
        }
        else if ((parts = affineEntity(doc, be, m))) { if (out.length + parts.length > TESS_LIMITS.explode * 2) return null; } // Ü3.4: kesin geometri (elips, spline, iç içe blok)
        else { const prims = []; tess(be, { m, layer: null, color: null, blocks: doc.blocks, depth: 1, styles: doc.textStyles, pass }, prims); if (pass.truncated || out.length + prims.length > TESS_LIMITS.explode * 2) return null; parts = keepByBlock(primsToEntities(prims), be); } // kesik açılımla değiştirme: veri kaybı
        if (!solid) explodeZ(be, parts, Z);
        for (const x of parts) {
          if (!x.layer || x.layer === '0') x.layer = e.layer;
          byBlockFrom(x, e);
          out.push(props(x.type === 'ATTDEF' && !attdefs ? attText2(x, e) : x));
        }
      }
    }
    if (!attdefs && e.attribs?.length) for (const [dx, dy] of cellOffsets(e, true)) for (const a of e.attribs) {
      if (a.flags & 1) continue;
      const x = attText2(byBlockFrom(clone(a), e), e);
      if (dx || dy) transformEntity(x, translate(dx, dy));
      out.push(x);
    }
    return out;
  }
  if (e.type === 'HATCH') { // desen → çizgiler (AutoCAD gibi); dolu ve gradyan tarama → sınır polyline'ları
    const prims = [];
    tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, prims);
    const p = prims.find((q) => q.t === 'fill' && q.hatch && q.lines?.length);
    if (p) {
      const { segs, thinned } = plotHatchSegments(p, { minStep: 0, minPeriod: 0, maxSegs: 200000 });
      if (thinned) return null; // çok yoğun: desenin bir bölümü sessizce atılmaz, tarama olduğu gibi kalır
      const props = joinProps(e, JOIN_PROPS); delete props.thickness;
      if (segs.length) return segs.map(([x0, y0, x1, y1]) => (x0 === x1 && y0 === y1 ? { type: 'POINT', ...clone(props), position: { x: x0, y: y0, z: 0 } } : { type: 'LINE', ...clone(props), startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } }));
    }
  }
  if (['DIMENSION', 'MTEXT', 'HATCH', 'MULTILEADER', 'MLEADER', 'LEADER', 'ACAD_TABLE', 'SPLINE', 'ELLIPSE', 'MLINE', 'ARC_DIMENSION'].includes(e.type)) {
    const prims = [], pass = newTessPass();
    tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass }, prims); // MTEXT genişlik/eğiklik stilden
    if (pass.truncated) return null; // Ü7: kesik açılımla değiştirilmez
    return primsToEntities(prims);
  }
  return null;
}

// ---------- BREAK: iki nokta arasını kopar ----------
export function breakEntity(e0, p1, p2) {
  if (isInf(e0)) { // XLINE → iki RAY, RAY → LINE + RAY
    const [a, b] = [infParam(e0, ...p1), infParam(e0, ...p2)].sort((x, y) => x - y);
    return b - a > 1e-9 ? [infPiece(e0, e0.type === 'RAY' ? 0 : -Infinity, a), infPiece(e0, b, Infinity)].filter(Boolean) : null;
  }
  const P = piecesOf(e0);
  if (!P) return null;
  const N = P.pieces.length;
  const param = (x, y) => { let best = { t: 0, d: Infinity }; P.pieces.forEach((pc, i) => { const r = nearestOnPiece(pc, x, y); if (r.d < best.d) best = { t: i + r.u, d: r.d }; }); return best.t; };
  let a = param(p1[0], p1[1]), b = param(p2[0], p2[1]);
  if (Math.abs(a - b) < 1e-9) return null;
  if (P.circle) {
    // daire: a'dan b'ye (CCW) kısım silinir, kalan yay b -> a
    const pc = P.pieces[0];
    const s = pc.a0 + TAU * b, en = pc.a0 + TAU * a;
    return [{ ...uprightClone(e0), type: 'ARC', startAngle: norm(s), endAngle: norm(en), handle: undefined }];
  }
  if (a > b) [a, b] = [b, a];
  if (P.closed) {
    const r = subEntity(e0, { ...P, pieces: [...P.pieces, ...P.pieces] }, b, a + N);
    return r ? [r] : null;
  }
  const out = [];
  if (a > 1e-9) { const r = subEntity(e0, P, 0, a); if (r) out.push(r); }
  if (b < N - 1e-9) { const r = subEntity(e0, P, b, N); if (r) out.push(r); }
  return out;
}

// ---------- JOIN: uç uca gelen çizgi/yay/polyline'ları tek polyline yap ----------
export function joinEntities(ents, tol = 1e-6) {
  const segs = [];
  // çizgi ve yayın genişliği yoktur: birleşen polyline'ların hepsi aynı sabit genişlikteyse onu alırlar, değilse 0
  const pw = ents.filter((e) => e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D').map((e) => ((e.vertices || []).some((v) => v.startWidth || v.endWidth) && !uniformWidth(e) ? NaN : uniformWidth(e)));
  const common = pw.length && pw.every((w) => w === pw[0]) ? pw[0] : 0;
  ents.forEach((e, idx) => { const P = piecesOf(e); if (!P || P.closed) return; segs.push(Object.assign(P.pieces.map((pc) => { const c = P.poly ? uniformWidth(e) : common; return c ? { ...pc, w: [c, c] } : pc; }), { idx })); });
  if (segs.length < 2) return null;
  const used = [segs[0].idx];
  const startOf = (ps) => pieceAt(ps[0], 0), endOf = (ps) => pieceAt(ps[ps.length - 1], 1);
  const rev = (ps) => ps.slice().reverse().map((pc) => ({ ...(pc.k === 'L' ? { k: 'L', a: pc.b, b: pc.a } : { k: 'A', c: pc.c, r: pc.r, a0: pc.a0 + pc.sw, sw: -pc.sw }), ...(pc.w ? { w: [pc.w[1], pc.w[0]] } : {}) }));
  const eqp = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
  let chain = segs.shift();
  let progress = true;
  while (segs.length && progress) {
    progress = false;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (eqp(endOf(chain), startOf(s))) chain = [...chain, ...s];
      else if (eqp(endOf(chain), endOf(s))) chain = [...chain, ...rev(s)];
      else if (eqp(startOf(chain), endOf(s))) chain = [...s, ...chain];
      else if (eqp(startOf(chain), startOf(s))) chain = [...rev(s), ...chain];
      else continue;
      used.push(s.idx); segs.splice(i, 1); progress = true; break;
    }
  }
  const closed = eqp(startOf(chain), endOf(chain));
  const verts = chain.map((pc) => { const p = pieceAt(pc, 0); return { x: p[0], y: p[1], bulge: pc.k === 'A' ? Math.tan(pc.sw / 4) : 0 }; });
  if (!closed) { const l = endOf(chain); verts.push({ x: l[0], y: l[1], bulge: 0 }); }
  const base = ents[0];
  const entity = writeWidths({ type: 'LWPOLYLINE', ...joinProps(base), ...(elevationOf(base) ? { elevation: elevationOf(base) } : {}), flag: (/POLYLINE/.test(base.type) ? base.flag & 128 : 0) | (closed ? 1 : 0), constantWidth: 0, vertices: verts, extrusionDirection: { x: 0, y: 0, z: 1 } }, chain.map((pc) => pc.w));
  return { entity, joined: used.length, used, leftover: ents.length - used.length };
}

// ---------- OVERKILL: çift ve sıfır uzunluklu nesneler ----------
/**
 * Silinecek nesne kimlikleri (API korunur). Ayrıntılı algoritma: src/overkill.js (toleranslı karşılaştırma, tüm türler,
 * yönü/başlangıcı farklı polyline'lar). Varsayılan: yalnız birebir çiftler + sıfır uzunluklular, katman dışındaki
 * özellikler yok sayılır (eski davranış). opts ile overkill.js seçenekleri verilebilir; birleştirme (mod) gerektiren
 * sonuçlar bu işlevden dönmez — tam plan için overkillPlan + applyOverkillPlan kullanılır.
 */
export function overkillIds(doc, ids, tol = 1e-6, opts = {}) {
  return overkillPlan(doc, ids, { tol, ignore: LEGACY_IGNORE, plines: false, overlap: false, endToEnd: false, contained: false, skipLocked: false, ...opts }).del;
}
const LEGACY_IGNORE = ['color', 'linetype', 'ltscale', 'lineweight', 'thickness', 'transparency', 'plotstyle', 'material'];

// ---------- PURGE: kullanılmayan katman ve bloklar ----------
export function purgeInfo(doc, keepLayers = []) {
  const usedLayers = new Set(['0', ...keepLayers]);
  const usedBlocks = new Set();
  const use = (n) => { if (n && !usedBlocks.has(n)) { usedBlocks.add(n); visit(doc.blocks.get(n)?.entities || []); } };
  const visit = (list) => { for (const e of list) { usedLayers.add(e.layer); use(blockRefName(e)); mlBlockRefs(e).forEach(use); } }; // d3b/annot: yerel MLEADER içerik bloğu
  visit(doc.order.map((id) => doc.items.get(id).e));
  // pafta belgesi blok / katman tablolarını modelle paylaşır: model ve bütün paftalar da taranır (yoksa kullanılan tanım silinirdi)
  const md = getHost()?.modelDoc;
  const root = md && md !== doc && md.blocks === doc.blocks ? md : doc;
  if (root !== doc) visit([...root.items.values()].map((it) => it.e));
  for (const L of root.layouts || []) if (L._doc !== doc) visit(L._doc ? [...L._doc.items.values()].map((it) => it.e) : L.entities || []);
  const layers = [...doc.layers.keys()].filter((n) => !usedLayers.has(n) && n.toUpperCase() !== 'DEFPOINTS');
  const blocks = [...doc.blocks.keys()].filter((n) => !usedBlocks.has(n) && !/^\*(model|paper)_space/i.test(n));
  return { layers, blocks };
}

/** Pah kır (CHAMFER): iki çizgiyi kesişimden d1 / d2 mesafede kırp, araya çizgi ekle */
export function chamferLines(e1, c1, e2, c2, d1, d2) {
  const base = filletLines(e1, c1, e2, c2, 0);
  if (!base) return null;
  const [n1, n2] = base.lines; // start = kesişim, end = korunan uç
  const cut = (ln, d) => {
    const sx = ln.startPoint.x, sy = ln.startPoint.y, ex = ln.endPoint.x, ey = ln.endPoint.y;
    const L = Math.hypot(ex - sx, ey - sy);
    if (d >= L) return null;
    const p = { x: sx + ((ex - sx) / L) * d, y: sy + ((ey - sy) / L) * d, z: 0 };
    return { ...ln, startPoint: p };
  };
  const a = cut(n1, d1), b = cut(n2, d2);
  if (!a || !b) return null;
  if (d1 <= 1e-12 && d2 <= 1e-12) return { lines: [n1, n2], bevel: null };
  return { lines: [a, b], bevel: { type: 'LINE', layer: e1.layer, colorIndex: e1.colorIndex ?? 256, startPoint: { ...a.startPoint }, endPoint: { ...b.startPoint } } };
}

/**
 * Polyline'ın tüm (doğru–doğru) köşelerine yuvarlatma (mode 'fillet', a=r) veya pah (mode 'chamfer', a=d1, b=d2) uygular.
 * Kısa kenarlar nedeniyle sığmayan köşeler atlanır. only: yalnız bu köşe (dizin). b işlev olabilir: iç açı → ikinci mesafe
 * (PAH uzunluk + açı yöntemi; NaN dönerse köşe atlanır). @returns {{e, done, skipped}|null}
 */
export function cornerPolyline(e0, mode, a, b = a, only = null) {
  if (!(e0.type === 'LWPOLYLINE' || e0.type === 'POLYLINE2D')) return null;
  const e = clone(e0); delete e.handle;
  const v = (e.vertices || []).filter((q) => !(q.flag & 16)).map((q) => ({ x: q.x, y: q.y, bulge: q.bulge || 0, w: q.startWidth || q.endWidth ? [q.startWidth || 0, q.endWidth || 0] : undefined }));
  // kapalıysa yinelenen son noktayı at
  const closed = (e.flag & 1) === 1;
  if (closed && v.length > 2 && Math.hypot(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) < 1e-9) v.pop();
  const n = v.length;
  if (n < 3 || !(a > 0)) return null;
  const segLen = (i) => { const p = v[i], q = v[(i + 1) % n]; return Math.hypot(q.x - p.x, q.y - p.y); };
  const plan = new Array(n).fill(null);
  let skipped = 0;
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue;
    if (only != null && i !== only) continue;
    const ip = (i - 1 + n) % n;
    if (Math.abs(v[ip].bulge) > 1e-12 || Math.abs(v[i].bulge) > 1e-12) continue;
    const P = v[i], A = v[ip], B = v[(i + 1) % n];
    const ux = A.x - P.x, uy = A.y - P.y, uL = Math.hypot(ux, uy), vx = B.x - P.x, vy = B.y - P.y, vL = Math.hypot(vx, vy);
    if (uL < 1e-12 || vL < 1e-12) continue;
    const cosp = (ux * vx + uy * vy) / (uL * vL), phi = Math.acos(Math.max(-1, Math.min(1, cosp)));
    if (phi < 1e-6 || Math.PI - phi < 1e-6) continue; // doğrusal köşe
    const tin = mode === 'fillet' ? a / Math.tan(phi / 2) : a, tout = mode === 'fillet' ? tin : typeof b === 'function' ? b(phi) : b;
    if (!Number.isFinite(tout)) { skipped++; continue; }
    const turn = Math.sign((-ux) * vy - (-uy) * vx); // gelen yön × giden yön
    plan[i] = { tin, tout, u: [ux / uL, uy / uL], w: [vx / vL, vy / vL], bulge: mode === 'fillet' ? turn * Math.tan((Math.PI - phi) / 4) : 0 };
  }
  // kenar uzunluğu kontrolü
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!closed && i === n - 1) break;
    const need = (plan[i]?.tout || 0) + (plan[j]?.tin || 0);
    if (need > segLen(i) + 1e-9) { if (plan[j]) { plan[j] = null; skipped++; } else if (plan[i]) { plan[i] = null; skipped++; } }
  }
  // parça genişliği köşeden kesilen payla kısalır; araya giren yay/pah komşu genişlikleri birleştirir
  const wAt = (i) => { const L = segLen(i) || 1; return cutWidth(v[i].w, (plan[i]?.tout || 0) / L, 1 - (plan[(i + 1) % n]?.tin || 0) / L); };
  const out = [], ws = [];
  let done = 0;
  for (let i = 0; i < n; i++) {
    const p = plan[i], P = v[i];
    if (!p) { out.push({ x: P.x, y: P.y, bulge: P.bulge }); ws.push(wAt(i)); continue; }
    done++;
    const wi = wAt((i - 1 + n) % n), wo = wAt(i);
    ws.push(wi || wo ? [wi?.[1] || 0, wo?.[0] || 0] : undefined, wo);
    out.push({ x: P.x + p.u[0] * p.tin, y: P.y + p.u[1] * p.tin, bulge: p.bulge });
    out.push({ x: P.x + p.w[0] * p.tout, y: P.y + p.w[1] * p.tout, bulge: 0 });
  }
  e.type = 'LWPOLYLINE';
  e.vertices = out;
  e.flag = (closed ? 1 : 0) | ((e.flag || 0) & 128); // 128: çizgi tipi üretimi korunur
  if (!uniformWidth(e)) writeWidths(e, closed ? ws : ws.slice(0, -1));
  return { e, done, skipped };
}

/**
 * Genel yuvarlatma: LINE / ARC / CIRCLE çiftleri (en az biri yay/daire), yarıçap r > 0.
 * Merkez adayları: ofset doğrular (±r) ve ofset daireler (R+r, |R−r|) kesişimleri; seçim noktalarına en yakın teğet noktalarını veren aday seçilir.
 * Doğru teğet noktasından seçilen tarafta kırpılır; yay teğet noktasından seçilen tarafta kırpılır; daire değişmez.
 * @returns {{a:object|null, b:object|null, arc:object}|null}  a/b: güncellenmiş nesneler (null: değişmez)
 */
export function filletCurves(e1, p1, e2, p2, r) {
  if (!(r > 0) || isTiltedOcs(e1) || isTiltedOcs(e2)) return null;
  const C = (e) => { const x = clone(e); normalizeOcs(x); return x; };
  const A = C(e1), B = C(e2);
  const geo = (e) => e.type === 'LINE'
    ? { k: 'L', a: [e.startPoint.x, e.startPoint.y], b: [e.endPoint.x, e.endPoint.y] }
    : { k: 'C', c: [e.center.x, e.center.y], R: e.radius };
  const g1 = geo(A), g2 = geo(B);
  const offs = (g) => g.k === 'L'
    ? [1, -1].map((s) => { const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * r * s, ny = dx / L * r * s; return { k: 'L', a: [g.a[0] + nx, g.a[1] + ny], b: [g.b[0] + nx, g.b[1] + ny] }; })
    : [g.R + r, Math.abs(g.R - r)].filter((x) => x > 1e-12).map((R) => ({ k: 'C', c: g.c, R }));
  const xLL = (u, v) => { const d1 = [u.b[0] - u.a[0], u.b[1] - u.a[1]], d2 = [v.b[0] - v.a[0], v.b[1] - v.a[1]], den = d1[0] * d2[1] - d1[1] * d2[0]; if (Math.abs(den) < 1e-14) return []; const t = ((v.a[0] - u.a[0]) * d2[1] - (v.a[1] - u.a[1]) * d2[0]) / den; return [[u.a[0] + d1[0] * t, u.a[1] + d1[1] * t]]; };
  const xLC = (u, c) => { const dx = u.b[0] - u.a[0], dy = u.b[1] - u.a[1], fx = u.a[0] - c.c[0], fy = u.a[1] - c.c[1], a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), cc = fx * fx + fy * fy - c.R * c.R, D = b * b - 4 * a * cc; if (D < -1e-12 || a < 1e-20) return []; const q = Math.sqrt(Math.max(0, D)); return [(-b - q) / (2 * a), (-b + q) / (2 * a)].map((t) => [u.a[0] + dx * t, u.a[1] + dy * t]); };
  const xCC = (m, n) => { const dx = n.c[0] - m.c[0], dy = n.c[1] - m.c[1], d = Math.hypot(dx, dy); if (d < 1e-12 || d > m.R + n.R + 1e-9 || d < Math.abs(m.R - n.R) - 1e-9) return []; const a = (m.R * m.R - n.R * n.R + d * d) / (2 * d), h = Math.sqrt(Math.max(0, m.R * m.R - a * a)), x = m.c[0] + a * dx / d, y = m.c[1] + a * dy / d; return [[x + h * dy / d, y - h * dx / d], [x - h * dy / d, y + h * dx / d]]; };
  const cands = [];
  for (const o1 of offs(g1)) for (const o2 of offs(g2)) {
    const pts = o1.k === 'L' && o2.k === 'L' ? xLL(o1, o2) : o1.k === 'L' ? xLC(o1, o2) : o2.k === 'L' ? xLC(o2, o1) : xCC(o1, o2);
    cands.push(...pts);
  }
  const tangent = (g, c) => {
    if (g.k === 'L') { const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1], L2 = dx * dx + dy * dy, t = ((c[0] - g.a[0]) * dx + (c[1] - g.a[1]) * dy) / L2; return [g.a[0] + dx * t, g.a[1] + dy * t]; }
    const vx = c[0] - g.c[0], vy = c[1] - g.c[1], L = Math.hypot(vx, vy) || 1; return [g.c[0] + g.R * vx / L, g.c[1] + g.R * vy / L];
  };
  let best = null;
  for (const c of cands) {
    const t1 = tangent(g1, c), t2 = tangent(g2, c);
    if (Math.abs(Math.hypot(t1[0] - c[0], t1[1] - c[1]) - r) > 1e-6 * Math.max(1, r) || Math.abs(Math.hypot(t2[0] - c[0], t2[1] - c[1]) - r) > 1e-6 * Math.max(1, r)) continue;
    const score = Math.hypot(t1[0] - p1[0], t1[1] - p1[1]) + Math.hypot(t2[0] - p2[0], t2[1] - p2[1]);
    if (!best || score < best.score) best = { c, t1, t2, score };
  }
  if (!best) return null;
  const trim = (e, g, t, p) => {
    if (e.type === 'LINE') {
      const s = [e.startPoint.x, e.startPoint.y], en = [e.endPoint.x, e.endPoint.y];
      const keep = (s[0] - t[0]) * (p[0] - t[0]) + (s[1] - t[1]) * (p[1] - t[1]) > 0 ? s : en;
      return { ...e, startPoint: { x: keep[0], y: keep[1], z: 0 }, endPoint: { x: t[0], y: t[1], z: 0 } };
    }
    if (e.type === 'ARC') {
      const aT = Math.atan2(t[1] - g.c[1], t[0] - g.c[0]), ap = Math.atan2(p[1] - g.c[1], p[0] - g.c[0]);
      const within = (a, s0, e0) => { const sw = norm(e0 - s0), d = norm(a - s0); return d <= sw + 1e-12; };
      // pick, aT→bitiş aralığındaysa [aT, bitiş], değilse [başlangıç, aT]
      return within(ap, aT, e.endAngle) ? { ...e, startAngle: norm(aT) } : { ...e, endAngle: norm(aT) };
    }
    return null; // daire kırpılmaz
  };
  const { c, t1, t2 } = best;
  let a0 = Math.atan2(t1[1] - c[1], t1[0] - c[0]), a1 = Math.atan2(t2[1] - c[1], t2[0] - c[0]);
  if (norm(a1 - a0) > Math.PI) [a0, a1] = [a1, a0];
  const base = { ...clone(e1) }; delete base.handle;
  const arc = { type: 'ARC', layer: base.layer, colorIndex: base.colorIndex ?? 256, lineType: base.lineType, center: { x: c[0], y: c[1], z: 0 }, radius: r, startAngle: norm(a0), endAngle: norm(a1), extrusionDirection: { x: 0, y: 0, z: 1 } };
  return { a: trim(A, g1, t1, p1), b: trim(B, g2, t2, p2), arc, center: c, t1, t2 };
}
