// TRIM / EXTEND seçenekleri için saf geometri (DOM yok)
//  - Kesici / sınır kenarları: tüm görünür nesneler ya da seçili kümesi; "Uzat" kenar modunda (AutoCAD EDGEMODE=1)
//    çizgiler sonsuz doğruya, yaylar tam çembere, açık polyline'ların uç parçaları kendi doğrultusunda / çemberinde uzatılır
//  - Kenar kümesine göre kırpma (tek ya da çok seçim noktası) ve uzatma (açık LWPOLYLINE'ın yay uç parçası dahil)
//  - Çit (fence): çite kesen her nesnenin kesilen parçası kırpılır / çite değen ucu uzatılır
// Çizgi–çizgi, çizgi–çember ve çember–çember kesişimleri analitik çözülür; ELLIPSE/SPLINE gerçek eğri denklemi üzerinde
// (örnekleme + ikiye bölme, eğri–eğri için Newton) çözülür; bloklar, yazılar gibi diğer nesneler çizim ilkelleriyle temsil edilir.
import { isTiltedOcs } from './ocs.js';
import { tameAngle } from './angle.js'; // Ü7
import { normalizeOcs } from './document.js';
import { textWidth } from './geometry.js';
import { piecesOf, pieceAt, nearestOnPiece, subEntity } from './modify.js';
import { curveOf, nearestParam, intersectCurveSegs } from './curves.js';
import { isInf, infBase, infEntity, infPrim, infPiece, infParam, infSpan, itemMiss } from './infline.js';

const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;
const clone = (o) => structuredClone(o);
const cross = (ax, ay, bx, by) => ax * by - ay * bx;
const A_TOL = 1e-9; // açı toleransı (rad)

export const TRIM_TYPES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE', 'XLINE', 'RAY'];
export const EXTEND_TYPES = ['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'RAY'];

// ---------------- Kenarlar ----------------
// {k:'L', a, b, lo, hi}: a + v·(b−a), v ∈ [lo, hi]  (lo/hi = ±Infinity → sanal uzantı)
// {k:'A', c, r, a0, sw}: yay; sw işaretli (CCW > 0), |sw| ≥ 2π tam çember
// {k:'C', C, ts, pts, bb}: ELLIPSE / SPLINE eğrisi (curves.js curveOf); örnekler yalnız işaret değişimini bulmak
//   içindir, kesişim gerçek eğri üzerinde ikiye bölmeyle (bisection) çözülür
const segEdge = (x1, y1, x2, y2) => ({ k: 'L', a: [x1, y1], b: [x2, y2], lo: 0, hi: 1 });
/** Sonsuz doğru kenarı (g: infline.js): v bazdan uzaklık. Işın başının payı koordinat büyüklüğüne bağlıdır (UTM'de yuvarlama ~1e-9) */
const infEdge = (g, extend = false) => ({ k: 'L', a: [g.x, g.y], b: [g.x + g.dx, g.y + g.dy], lo: g.ray && !extend ? -1e-14 * (Math.abs(g.x) + Math.abs(g.y)) : -Infinity, hi: Infinity });
const FULL = (c, r) => ({ k: 'A', c, r, a0: 0, sw: TAU });

/** Eğri kenarı: [t0, t1] aralığında n+1 örnek, örneklerin sınır kutusu ve en uzun örnek kirişi (step) */
function curveEdge(C, t0 = C.t0, t1 = C.t1, n = 256) {
  const ts = [], pts = [], bb = [Infinity, Infinity, -Infinity, -Infinity];
  let step = 0;
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n, p = C.ev(t);
    if (i) step = Math.max(step, Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]));
    ts.push(t); pts.push(p);
    if (p[0] < bb[0]) bb[0] = p[0]; if (p[1] < bb[1]) bb[1] = p[1]; if (p[0] > bb[2]) bb[2] = p[0]; if (p[1] > bb[3]) bb[3] = p[1];
  }
  return { k: 'C', C, ts, pts, bb, step };
}

/** f(ev(t)) = 0 kökleri: örnekler arasındaki işaret değişimlerinde ikiye bölme (60 adım ≈ makine duyarlığı) */
function curveRoots(ev, ts, pts, f) {
  const out = [];
  let fa = f(pts[0]);
  if (fa === 0) out.push(ts[0]);
  for (let i = 0; i + 1 < ts.length; i++) {
    const fb = f(pts[i + 1]);
    if (fb === 0) out.push(ts[i + 1]);
    else if (fa !== 0 && fa * fb < 0) {
      let a = ts[i], b = ts[i + 1], f0 = fa;
      for (let k = 0; k < 60; k++) { const m = (a + b) / 2, fm = f(ev(m)); if (fm === 0) { a = b = m; break; } if (f0 * fm < 0) b = m; else { a = m; f0 = fm; } }
      out.push((a + b) / 2);
    }
    fa = fb;
  }
  return out;
}

/** Bir nesnenin kesici/sınır kenarları (out dizisine eklenir) */
export function entityEdges(it, extend = false, out = []) {
  const e = it.e, t = e.type;
  if (isInf(e)) { const g = infEntity(e); if (g) out.push(infEdge(g, extend)); return out; }
  if (t === 'LINE' || t === 'ARC' || t === 'CIRCLE' || t === 'LWPOLYLINE' || t === 'POLYLINE2D') {
    const P = piecesOf(e);
    if (P && P.pieces.length) {
      const n = P.pieces.length, open = extend && !P.closed;
      P.pieces.forEach((pc, i) => {
        if (pc.k === 'L') {
          if (Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) < 1e-12) return;
          out.push({ k: 'L', a: pc.a, b: pc.b, lo: open && i === 0 ? -Infinity : 0, hi: open && i === n - 1 ? Infinity : 1 });
        } else if (pc.r > 1e-12) out.push(open && (i === 0 || i === n - 1) ? FULL(pc.c, pc.r) : { k: 'A', c: pc.c, r: pc.r, a0: pc.a0, sw: pc.sw });
      });
      return out;
    }
  }
  if (t === 'ELLIPSE' || t === 'SPLINE') {
    const C = curveOf(e);
    if (C) {
      // kenar modu "Uzat": elips yayı tam elips sayılır (SPLINE uzatılmaz)
      const full = t === 'ELLIPSE' && extend && !C.closed;
      const t1 = full ? C.t0 + TAU : C.t1;
      const n = t === 'SPLINE' ? Math.min(4096, Math.max(256, 32 * ((e.controlPoints?.length || e.fitPoints?.length || 8)))) : 256;
      out.push(curveEdge(C, C.t0, t1, n));
      return out;
    }
  }
  // diğerleri (blok, yazı, ölçü, katı dolgu…): çizim ilkelleri — modify.js cuttingSegments ile aynı kural
  for (const p of it.prims || []) {
    if (p.ph && p.tc) continue; // u2-2-ole-onizleme-fix: OLE önizleme içeriği kenar değil (yalnız çerçeve)
    if (p.infinite) { const g = infPrim(p); if (g) out.push(infEdge(g)); } else if (p.t === 'pl') {
      const r = p.pts;
      for (let i = 0; i + 3 < r.length; i += 2) out.push(segEdge(r[i], r[i + 1], r[i + 2], r[i + 3]));
      if (p.closed && r.length >= 4) out.push(segEdge(r[r.length - 2], r[r.length - 1], r[0], r[1]));
    } else if (p.t === 'fill' && !p.hatch) {
      for (const r of p.rings) for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; out.push(segEdge(r[i], r[i + 1], r[j], r[j + 1])); }
    }
  }
  if (t === 'TEXT' || t === 'MTEXT') textEdges(it.prims, out);
  return out;
}
/** Yazı kenarı: satırların tümünü saran, yazıyla dönen dikdörtgen (AutoCAD). Blok içindeki yazı kenar değildir */
function textEdges(prims, out) {
  const T = (prims || []).filter((p) => p.t === 'text' && p.str); if (!T.length) return;
  const { x: ox, y: oy, rot = 0 } = T[0], c = Math.cos(rot), s = Math.sin(rot);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const p of T) {
    const w = textWidth(p.str, p.h) * Math.abs(p.wf || 1), a = (p.x - ox) * c + (p.y - oy) * s, b = (p.y - oy) * c - (p.x - ox) * s;
    const x = a - (p.ha === 'center' ? w / 2 : (p.ha === 'right') !== (p.wf < 0) ? w : 0), y = b - (p.va === 'top' ? p.h : p.va === 'middle' ? p.h / 2 : 0);
    u0 = Math.min(u0, x); u1 = Math.max(u1, x + w); v0 = Math.min(v0, y); v1 = Math.max(v1, y + p.h);
  }
  if (!(u1 > u0 && v1 > v0)) return;
  const q = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [ox + u * c - v * s, oy + u * s + v * c]);
  q.forEach((a, i) => { const b = q[(i + 1) % 4]; out.push(segEdge(a[0], a[1], b[0], b[1])); });
}

export const alongOf = (e) => (isInf(e) ? infEntity(e) : null);
/**
 * Kenar kümesi.
 * @param {object} o ids: kenar nesneleri (null → tüm görünür nesneler), exclude: hariç tutulacak id(ler),
 *   bbox: hedef nesnenin sınır kutusu (yalnız uzatmasız kırpmada aday süzmek için), extend: kenar modu "Uzat",
 *   along: hedef XLINE / RAY (alongOf) — kutusu olmadığından aday, kutusu doğruya değen nesnedir
 */
export function collectEdges(doc, { ids = null, exclude = null, bbox = null, extend = false, along = null } = {}) {
  const ex = exclude == null ? null : exclude instanceof Set ? exclude : new Set([].concat(exclude));
  let cand;
  if (ids) cand = ids;
  else if (bbox && !extend) {
    const pad = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) * 0.001 + 1e-9;
    cand = doc.query(bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad);
  } else cand = doc.items.keys();
  const out = [];
  for (const id of cand) {
    if (ex?.has(id)) continue;
    const it = doc.items.get(id);
    if (!(it?.bbox || it?.inf) || !doc.isVisible(it)) continue;
    if (along && !extend && !it.inf) {
      const b = it.bbox, pad = 1e-9 * (1 + Math.max(...b.map(Math.abs))) + (b[2] - b[0] + b[3] - b[1]) * 0.01; // pay: yayın çizim kutusu gerçek eğriden biraz küçüktür
      if (!infSpan(along, b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad)) continue;
    }
    entityEdges(it, extend, out);
  }
  return out;
}

// ---------------- Kesişimler ----------------
/** Kenarın ucundaki pay, kenar boyunun oranı: 1e-9; harita koordinatındaki kısa kenarda koordinatın yuvarlama payının altına inmez (köşeye gelen kesişim kaçmasın) */
const endPad = (p, len) => Math.max(1e-9, (32 * Number.EPSILON * Math.max(Math.abs(p[0]), Math.abs(p[1]))) / len);
function onArc(E, p) {
  if (Math.abs(E.sw) >= TAU - 1e-12) return true;
  const th = Math.atan2(p[1] - E.c[1], p[0] - E.c[0]);
  const rel = E.sw >= 0 ? norm(th - E.a0) : norm(E.a0 - th);
  const tol = Math.max(A_TOL, endPad(E.c, E.r));
  return rel <= Math.abs(E.sw) + tol || rel >= TAU - tol;
}

/** P + s·D doğrusu ile (c, r) çemberi → s listesi */
function lineCircle(P, D, c, r) {
  const L = Math.hypot(D[0], D[1]);
  if (!(L > 1e-300)) return [];
  const ux = D[0] / L, uy = D[1] / L;
  const t0 = (c[0] - P[0]) * ux + (c[1] - P[1]) * uy;
  const d = Math.hypot(P[0] + t0 * ux - c[0], P[1] + t0 * uy - c[1]);
  const tol = 1e-9 * Math.max(1, r);
  if (d > r + tol) return [];
  const h = d >= r ? 0 : Math.sqrt(r * r - d * d);
  return h < tol ? [t0 / L] : [(t0 - h) / L, (t0 + h) / L];
}

/** İki çemberin kesişim noktaları (eş merkezli: yok) */
function circleCircle(c1, r1, c2, r2) {
  const dx = c2[0] - c1[0], dy = c2[1] - c1[1], d = Math.hypot(dx, dy);
  const tol = 1e-9 * Math.max(1, r1, r2);
  if (d < tol || d > r1 + r2 + tol || d < Math.abs(r1 - r2) - tol) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h2 = r1 * r1 - a * a;
  const mx = c1[0] + (a * dx) / d, my = c1[1] + (a * dy) / d;
  const h = h2 > 0 ? Math.sqrt(h2) : 0;
  if (h < tol) return [[mx, my]];
  return [[mx - (h * dy) / d, my + (h * dx) / d], [mx + (h * dy) / d, my - (h * dx) / d]];
}

/** P + s·D doğrusu ile kenar kesişimleri → s listesi (s sınırsız; süzme çağırana ait) */
export function lineEdgeHits(P, D, E) {
  if (E.k === 'L') {
    const ex = E.b[0] - E.a[0], ey = E.b[1] - E.a[1];
    const den = cross(D[0], D[1], ex, ey);
    if (Math.abs(den) <= 1e-12 * Math.hypot(D[0], D[1]) * Math.hypot(ex, ey)) return []; // paralel / çakışık
    const wx = E.a[0] - P[0], wy = E.a[1] - P[1];
    const v = cross(wx, wy, D[0], D[1]) / den;
    const pad = endPad(E.a, Math.hypot(ex, ey));
    if (v < E.lo - pad || v > E.hi + pad) return [];
    return [cross(wx, wy, ex, ey) / den];
  }
  if (E.k === 'C') {
    const L2 = D[0] * D[0] + D[1] * D[1];
    if (!(L2 > 0)) return [];
    const f = (q) => D[0] * (q[1] - P[1]) - D[1] * (q[0] - P[0]); // doğrunun hangi yanında (işaretli)
    const [x0, y0, x1, y1] = E.bb, s0 = Math.sign(f([x0, y0]));
    if (s0 !== 0 && s0 === Math.sign(f([x1, y0])) && s0 === Math.sign(f([x1, y1])) && s0 === Math.sign(f([x0, y1]))) return [];
    return curveRoots(E.C.ev, E.ts, E.pts, f).map((t) => { const q = E.C.ev(t); return ((q[0] - P[0]) * D[0] + (q[1] - P[1]) * D[1]) / L2; });
  }
  return lineCircle(P, D, E.c, E.r).filter((s) => onArc(E, [P[0] + s * D[0], P[1] + s * D[1]]));
}

/** (c, r) çemberi ile kenar kesişimlerinin çember üzerindeki açıları */
export function circleEdgeAngles(c, r, E) {
  let pts;
  if (E.k === 'C') {
    const [x0, y0, x1, y1] = E.bb;
    const dx = Math.max(x0 - c[0], 0, c[0] - x1), dy = Math.max(y0 - c[1], 0, c[1] - y1);
    if (Math.hypot(dx, dy) > r) return []; // kutu çemberin dışında
    const far = Math.hypot(Math.max(Math.abs(x0 - c[0]), Math.abs(x1 - c[0])), Math.max(Math.abs(y0 - c[1]), Math.abs(y1 - c[1])));
    if (far < r) return []; // kutu çemberin içinde
    const g = (q) => (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 - r * r;
    pts = curveRoots(E.C.ev, E.ts, E.pts, g).map((t) => E.C.ev(t));
  } else if (E.k === 'L') {
    const D = [E.b[0] - E.a[0], E.b[1] - E.a[1]], pad = endPad(E.a, Math.hypot(D[0], D[1]));
    pts = lineCircle(E.a, D, c, r).filter((v) => v >= E.lo - pad && v <= E.hi + pad).map((v) => [E.a[0] + v * D[0], E.a[1] + v * D[1]]);
  } else pts = circleCircle(c, r, E.c, E.r).filter((p) => onArc(E, p));
  return pts.map((p) => Math.atan2(p[1] - c[1], p[0] - c[0]));
}

/** Parça (L/A) ile kenar kesişimlerinin parça parametreleri (0..1) */
function pieceHits(pc, E) {
  if (pc.k === 'L') {
    const D = [pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]];
    return lineEdgeHits(pc.a, D, E).filter((s) => s >= -1e-9 && s <= 1 + 1e-9).map((s) => Math.min(1, Math.max(0, s)));
  }
  const swa = Math.abs(pc.sw), out = [];
  for (const th of circleEdgeAngles(pc.c, pc.r, E)) {
    const rel = pc.sw >= 0 ? norm(th - pc.a0) : norm(pc.a0 - th);
    if (rel <= swa + A_TOL) out.push(Math.min(1, rel / swa));
    else if (rel >= TAU - A_TOL) out.push(0);
  }
  return out;
}

function dedupe(ts, eps) {
  ts.sort((a, b) => a - b);
  const out = [];
  for (const t of ts) if (!out.length || t - out[out.length - 1] > eps) out.push(t);
  return out;
}

/** Kutu örtüşmesi (pay ile) */
const boxHit = (a, b, pad = 0) => !(a[2] < b[0] - pad || a[0] > b[2] + pad || a[3] < b[1] - pad || a[1] > b[3] + pad);

/**
 * Eğri–eğri kesişimini Newton (2×2, sayısal türev) ile iyileştirir: A(t) − B(u) = 0.
 * @returns {{t, u, ok}} ok: yakınsadı (|A(t) − B(u)| ≤ tol)
 */
function refineCurveCurve(A, t, B, u, scale) {
  const hA = 1e-7 * (A.t1 - A.t0 || 1), hB = 1e-7 * (B.t1 - B.t0 || 1), tol = 1e-9 * Math.max(1, scale);
  const stop = Math.min(tol * 1e-3, Math.max(1e-9, 8 * Number.EPSILON * scale)); // harita koordinatında mikrometrede durmaz, yuvarlama payına iner
  for (let k = 0; k < 12; k++) {
    const p = A.ev(t), q = B.ev(u), Fx = p[0] - q[0], Fy = p[1] - q[1];
    if (Math.hypot(Fx, Fy) <= stop) break;
    const a1 = A.ev(t + hA), a0 = A.ev(t - hA), b1 = B.ev(u + hB), b0 = B.ev(u - hB);
    const Ax = (a1[0] - a0[0]) / (2 * hA), Ay = (a1[1] - a0[1]) / (2 * hA), Bx = (b1[0] - b0[0]) / (2 * hB), By = (b1[1] - b0[1]) / (2 * hB);
    const det = -Ax * By + Ay * Bx; // [A' , −B'] matrisinin determinantı
    if (!(Math.abs(det) > 1e-300)) break;
    t += (Fx * By - Fy * Bx) / det; u += (Ay * Fx - Ax * Fy) / det;
  }
  const p = A.ev(t), q = B.ev(u);
  return { t, u, ok: Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol };
}

/**
 * Eğri hedefin (ELLIPSE/SPLINE, C) [t0, t1] aralığında kenarlarla kesişim parametreleri.
 * Doğru ve yay/çember kenarlarında kök gerçek eğri üzerinde ikiye bölmeyle bulunur (analitik kenar, örneklenmiş hedef
 * yalnız işaret değişimi için); eğri–eğri kesişimi örnek çokgenlerinden başlatılıp Newton ile iyileştirilir.
 */
function curveTargetHits(C, edges, t0 = C.t0, t1 = C.t1, n = 512) {
  const T = curveEdge(C, t0, t1, n), out = [];
  const scale = Math.max(Math.abs(T.bb[0]), Math.abs(T.bb[1]), Math.abs(T.bb[2]), Math.abs(T.bb[3]), T.bb[2] - T.bb[0], T.bb[3] - T.bb[1]);
  // örnek kutusu eğriyi örnekler arasında tam kapsamayabilir: kutu testlerinde en uzun kiriş kadar pay bırakılır
  const pad = 1e-9 * Math.max(1, scale) + T.step;
  for (const E of edges) {
    if (E.k === 'L') {
      const ex = E.b[0] - E.a[0], ey = E.b[1] - E.a[1], L2 = ex * ex + ey * ey;
      if (!L2) continue;
      if (isFinite(E.lo) && isFinite(E.hi)) {
        const p = [E.a[0] + E.lo * ex, E.a[1] + E.lo * ey], q = [E.a[0] + E.hi * ex, E.a[1] + E.hi * ey];
        if (!boxHit([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], T.bb, pad)) continue;
      }
      const f = (q) => ex * (q[1] - E.a[1]) - ey * (q[0] - E.a[0]), end = endPad(E.a, Math.sqrt(L2));
      for (const t of curveRoots(C.ev, T.ts, T.pts, f)) {
        const q = C.ev(t), v = ((q[0] - E.a[0]) * ex + (q[1] - E.a[1]) * ey) / L2;
        if (v >= E.lo - end && v <= E.hi + end) out.push(t);
      }
    } else if (E.k === 'A') {
      if (!boxHit([E.c[0] - E.r, E.c[1] - E.r, E.c[0] + E.r, E.c[1] + E.r], T.bb, pad)) continue;
      const g = (q) => (q[0] - E.c[0]) ** 2 + (q[1] - E.c[1]) ** 2 - E.r * E.r;
      for (const t of curveRoots(C.ev, T.ts, T.pts, g)) if (onArc(E, C.ev(t))) out.push(t);
    } else if (E.k === 'C') {
      if (!boxHit(E.bb, T.bb, pad + E.step)) continue;
      const B = { ev: E.C.ev, t0: E.ts[0], t1: E.ts[E.ts.length - 1] };
      for (let i = 0; i + 1 < T.pts.length; i++) {
        const p0 = T.pts[i], p1 = T.pts[i + 1];
        const sb = [Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1])];
        if (!boxHit(sb, E.bb, pad)) continue;
        const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
        for (let j = 0; j + 1 < E.pts.length; j++) {
          const q0 = E.pts[j], q1 = E.pts[j + 1];
          if (!boxHit(sb, [Math.min(q0[0], q1[0]), Math.min(q0[1], q1[1]), Math.max(q0[0], q1[0]), Math.max(q0[1], q1[1])], pad)) continue;
          const ex = q1[0] - q0[0], ey = q1[1] - q0[1], den = cross(dx, dy, ex, ey);
          if (Math.abs(den) < 1e-300) continue;
          const wx = q0[0] - p0[0], wy = q0[1] - p0[1];
          const a = cross(wx, wy, ex, ey) / den, b = cross(wx, wy, dx, dy) / den;
          if (a < -1e-9 || a > 1 + 1e-9 || b < -1e-9 || b > 1 + 1e-9) continue;
          const ta = T.ts[i] + a * (T.ts[i + 1] - T.ts[i]), ub = E.ts[j] + b * (E.ts[j + 1] - E.ts[j]);
          const R = refineCurveCurve({ ev: C.ev, t0, t1 }, ta, B, ub, scale);
          const dT = (T.ts[i + 1] - T.ts[i]) * 2, dU = Math.abs(E.ts[j + 1] - E.ts[j]) * 2;
          if (!R.ok || !(Math.abs(R.t - ta) <= dT && Math.abs(R.u - ub) <= dU)) out.push(ta); // yakınsamadı: yaklaşık değer
          else if (R.u >= B.t0 - 1e-12 * Math.abs(B.t1 - B.t0) && R.u <= B.t1 + 1e-12 * Math.abs(B.t1 - B.t0)) out.push(R.t); // kenar yayının dışına taştıysa alınmaz
        }
      }
    }
  }
  return out;
}

// ---------------- Kırpma ----------------
/**
 * Parametre alanı tanımı: {T0, T1, closed, eps, cut(ta, tb) → varlık[], ts: kesişimler, pick(x,y) → t}
 * Kesişimlerle ayrılan aralıklardan seçim noktası içerenler silinir; kalanlar ardışık birleştirilerek üretilir.
 */
function trimDomain(D, picks, deleteIsolated) {
  const { T0, T1, closed, eps } = D, span = T1 - T0;
  let ts = closed ? D.ts.map((t) => (t >= T1 - eps * 1e-2 ? t - span : t)) : D.ts.filter((t) => t > T0 + eps && t < T1 - eps);
  ts = dedupe(ts, eps * 1e-2);
  const tcs = picks.map((p) => D.pick(p[0], p[1]));
  if (!ts.length) return deleteIsolated ? { add: [], cut: D.cut(T0, T1, true) } : null;
  if (!closed) {
    const B = [T0, ...ts, T1], n = B.length - 1, rem = new Array(n).fill(false);
    for (const tc of tcs) { let k = 0; while (k < n - 1 && tc > B[k + 1]) k++; rem[k] = true; }
    const add = [], cut = [];
    for (let k = 0; k < n;) {
      let j = k; while (j + 1 < n && rem[j + 1] === rem[k]) j++;
      (rem[k] ? cut : add).push(...D.cut(B[k], B[j + 1]));
      k = j + 1;
    }
    return { add, cut };
  }
  // kapalı: aralıklar [ts_k, ts_k+1], son aralık başa sarar
  if (ts.length < 2) return null;
  const m = ts.length, rem = new Array(m).fill(false);
  for (const tc0 of tcs) {
    const tc = tc0 >= T1 ? tc0 - span : tc0;
    let k = m - 1;
    for (let i = 0; i < m - 1; i++) if (tc >= ts[i] && tc < ts[i + 1]) { k = i; break; }
    rem[k] = true;
  }
  if (rem.every(Boolean)) return { add: [], cut: D.cut(T0, T1, true) };
  const end = (k) => (k === m - 1 ? ts[0] + span : ts[k + 1]);
  const add = [], cut = [];
  let s = rem.findIndex((r, i) => r !== rem[(i + m - 1) % m]); // bir koşunun başı
  for (let c = 0; c < m;) {
    const k0 = s, st = rem[k0];
    let len = 1; while (len < m && rem[(k0 + len) % m] === st) len++;
    const a = ts[k0], k1 = (k0 + len - 1) % m;
    let b = end(k1); if (b < a) b += span;
    (st ? cut : add).push(...D.cut(a, b));
    c += len; s = (k0 + len) % m;
  }
  return { add, cut };
}

/** LINE / ARC / CIRCLE / (LW)POLYLINE için parametre alanı */
function piecesDomain(e, edges, self = false) {
  const P = piecesOf(e);
  if (!P || !P.pieces.length) return null;
  const N = P.pieces.length;
  const ts = [], len = P.pieces.map((pc) => (pc.k === 'L' ? Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) : Math.abs(pc.sw) * pc.r));
  // kesişimin yuvarlama payından kısa parça bırakılmaz: büyük koordinatta uca değen kenar görünmez kırıntı üretirdi
  const tiny = 1e-14 * P.pieces.reduce((m, { k, a, b, c, r }) => Math.max(m, ...(k === 'L' ? [...a, ...b] : [Math.abs(c[0]) + r, Math.abs(c[1]) + r]).map(Math.abs)), 1);
  /** [a, b] aralığının boyu; tiny aşılınca durur (uzun polyline'da her kesişim için baştan sona toplanmaz) */
  const lengthOf = (a, b) => { let L = 0; for (let i = Math.floor(a); i < b && L <= tiny; i++) L += len[((i % N) + N) % N] * (Math.min(b, i + 1) - Math.max(a, i)); return L; };
  P.pieces.forEach((pc, i) => { for (const E of edges) for (const u of pieceHits(pc, E)) if (P.closed || (lengthOf(0, i + u) > tiny && lengthOf(i + u, N) > tiny)) ts.push(i + u); });
  if (self && P.poly && N < 2000) { // polyline kendini kestiği yerden de kırpılır (AutoCAD); ortak köşe kesişim değildir
    const box = P.pieces.map((q) => (q.k === 'L' ? [Math.min(q.a[0], q.b[0]), Math.min(q.a[1], q.b[1]), Math.max(q.a[0], q.b[0]), Math.max(q.a[1], q.b[1])] : [q.c[0] - q.r, q.c[1] - q.r, q.c[0] + q.r, q.c[1] + q.r]));
    const at = [0]; for (const L of len) at.push(at.at(-1) + L);
    const total = at[N], pos = (i, u) => at[i] + u * len[i];
    P.pieces.forEach((q, i) => P.pieces.forEach((o, j) => {
      if (i === j || !boxHit(box[i], box[j], tiny)) return;
      for (const u of pieceHits(q, o.k === 'L' ? { ...o, lo: 0, hi: 1 } : o)) {
        const v = nearestOnPiece(o, ...pieceAt(q, u)).u, d = Math.abs(pos(i, u) - pos(j, v)), near = Math.max(tiny, 1e-9 * (len[i] + len[j]));
        const a = pos(i, u);
        if (d > near && !(P.closed && total - d <= near) && (P.closed || (a > near && total - a > near))) ts.push(i + u);
      }
    }));
  }
  const base = clone(e); delete base.handle; normalizeOcs(base);
  const twice = { ...P, pieces: [...P.pieces, ...P.pieces] };
  const cut = (a, b, whole = false) => {
    if (whole) return [base];
    if (b - a < (P.circle ? 1e-9 : 1e-12) || lengthOf(a, b) <= tiny || (e.type === 'ARC' && (b - a) * Math.abs(P.pieces[0].sw) < 1e-8)) return []; // açıklığı ~0 olan yay tam daire sayılırdı
    if (P.circle) {
      const pc = P.pieces[0];
      const out = { ...base, type: 'ARC', startAngle: norm(pc.a0 + TAU * a), endAngle: norm(pc.a0 + TAU * b), extrusionDirection: { x: 0, y: 0, z: 1 } };
      return [out];
    }
    if (P.closed) { if (a < 0) { a += N; b += N; } if (a >= N) { a -= N; b -= N; } const r = subEntity(e, twice, a, b); return r ? [r] : []; }
    const r = subEntity(e, P, a, b); return r ? [r] : [];
  };
  const pick = (x, y) => {
    let best = { t: 0, d: Infinity };
    P.pieces.forEach((pc, i) => { const r = nearestOnPiece(pc, x, y); if (r.d < best.d) best = { t: i + r.u, d: r.d }; });
    return best.t;
  };
  return { T0: 0, T1: N, closed: P.closed, eps: 1e-7, ts, cut, pick };
}

/** XLINE / RAY için parametre alanı (t: bazdan uzaklık): XLINE → RAY + RAY / LINE, RAY → LINE / RAY */
function infDomain(e, edges) {
  const g = infEntity(e);
  if (!g) return null;
  const ts = edges.flatMap((E) => lineEdgeHits([g.x, g.y], [g.dx, g.dy], E));
  const cut = (a, b) => { const r = infPiece(e, a, b); if (r) delete r.handle; return r ? [r] : []; };
  return { T0: g.ray ? 0 : -Infinity, T1: Infinity, closed: false, eps: 1e-7, ts, cut, pick: (x, y) => infParam(e, x, y) };
}

/** ELLIPSE / SPLINE için parametre alanı */
function curveDomain(e, edges) {
  const C = curveOf(e);
  if (!C) return null;
  const span = C.t1 - C.t0;
  // büyük koordinatta kesişimin yuvarlama payından kısa artık parça bırakılmaz (açıklığı 0 sayılan elips yayı tam elips çizilirdi)
  let len = 0, mag = 1;
  for (let i = 0, p = C.ev(C.t0); i < 32; i++) { const q = C.ev(C.t0 + (span * (i + 1)) / 32); len += Math.hypot(q[0] - p[0], q[1] - p[1]); mag = Math.max(mag, Math.abs(q[0]), Math.abs(q[1])); p = q; }
  const eps = Math.max(span * 1e-7, (span * 1e-14 * mag) / (len || 1));
  const cut = (a, b, whole = false) => {
    if (whole) { const o = clone(e); delete o.handle; return [o]; }
    if (b - a < Math.max(span * 1e-9, eps * 1e-2, e.type === 'ELLIPSE' ? 1e-8 : 0)) return [];
    if (!C.closed || C.periodic || b <= C.t1 + span * 1e-12) return [C.make(a, Math.min(b, C.periodic ? b : C.t1))];
    // kapalı (periyodik olmayan) spline: dikiş noktasını aşan aralık iki eğriye bölünür
    const out = [];
    if (C.t1 - a > span * 1e-9) out.push(C.make(a, C.t1));
    if (b - C.t1 > span * 1e-9) out.push(C.make(C.t0, C.t0 + (b - C.t1)));
    return out;
  };
  return { T0: C.t0, T1: C.t1, closed: C.closed, eps, ts: curveTargetHits(C, edges), cut, pick: (x, y) => nearestParam(C, x, y).t };
}

/**
 * Kırp: seçim noktalarını içeren (kesişimler arası) parçaları siler.
 * @param {object} e varlık; @param {number[][]} picks seçim noktaları; @param {object[]} edges collectEdges çıktısı
 * @param {object} [o] self: polyline'ın kendisi de kesici kenar; deleteIsolated: kesici kenarla (iç noktada) kesişmeyen nesne tümden silinir (hızlı mod)
 * @returns {{add: object[], cut: object[]}|null} add: kalan parçalar, cut: silinen parçalar; null: kırpılamaz
 */
export function trimMulti(e, picks, edges, { deleteIsolated = true, self = deleteIsolated } = {}) {
  const D = isInf(e) ? infDomain(e, edges) : e.type === 'ELLIPSE' || e.type === 'SPLINE' ? curveDomain(e, edges) : piecesDomain(e, edges, self);
  if (!D || !picks.length) return null;
  return trimDomain(D, picks, deleteIsolated);
}

export const trimAt = (e, x, y, edges, o) => trimMulti(e, [[x, y]], edges, o);

// ---------------- Uzatma ----------------
/** B, kenarın taşıyıcısı (doğru, çember, eğri) üzerinde mi (koordinatın yuvarlama payı ile) */
function onEdge(E, B, eps) {
  if (E.k === 'C') return nearestParam(E.C, B[0], B[1]).d <= eps;
  if (E.k === 'A') return Math.abs(Math.hypot(B[0] - E.c[0], B[1] - E.c[1]) - E.r) <= eps;
  const ex = E.b[0] - E.a[0], ey = E.b[1] - E.a[1];
  return Math.abs(cross(ex, ey, B[0] - E.a[0], B[1] - E.a[1])) <= eps * Math.hypot(ex, ey);
}
/** Büyük koordinatın payı: ikili yuvarlama + DXF'in 15 anlamlı haneli yazımı (1,2 milyonda son hane 1e-8). far: bu uzaklıktan ötedeki sınır her durumda sayılır */
function coordTol(B, tol) {
  const mag = Math.max(Math.abs(B[0]), Math.abs(B[1])), eps = 16 * Number.EPSILON * mag + (mag > 1 ? 2 * 10 ** (Math.floor(Math.log10(mag)) - 14) : 0);
  return { eps, min: Math.max(tol, 4 * eps), far: Math.max(tol, 1e-9 * mag) };
}
/** A→B doğrultusunda B'den itibaren ilk sınır noktası. B'nin zaten üzerinde olduğu sınır sayılmaz; harita koordinatında birkaç mm ötedeki sınır sayılır */
function rayExtend(A, B, edges) {
  const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
  if (L < 1e-12) return null;
  const D = [dx / L, dy / L], { eps, min, far } = coordTol(B, 1e-9 * Math.max(1, L));
  let best = Infinity;
  for (const E of edges) for (const s of lineEdgeHits(B, D, E)) if (s > min && s < best && (s > far || !onEdge(E, B, eps))) best = s;
  return isFinite(best) ? [B[0] + D[0] * best, B[1] + D[1] * best] : null;
}

/** Çember üzerinde aEnd açısından dir (+1 CCW / −1 CW) yönünde, en çok rest kadar ilerleyen ilk sınır → açı farkı */
function arcExtend(c, r, aEnd, dir, rest, edges) {
  if (rest <= 1e-9) return null;
  const B = [c[0] + r * Math.cos(aEnd), c[1] + r * Math.sin(aEnd)], { eps, min, far } = coordTol(B, 1e-9 * r);
  let best = Infinity;
  for (const E of edges) for (const th of circleEdgeAngles(c, r, E)) {
    const d = dir > 0 ? norm(th - aEnd) : norm(aEnd - th);
    if (d > 1e-9 && d * r > min && d < rest - 1e-9 && d < best && (d * r > far || !onEdge(E, B, eps))) best = d; // uç zaten bu sınırdaysa sonrakine geçer
  }
  return isFinite(best) ? best : null;
}

/**
 * Uzat: (x, y)'ye yakın uç (ya da force ile verilen uç) en yakın sınıra kadar uzar.
 * RAY'in yalnız başlangıcı uzar (geriye doğru); LINE, ARC, açık LWPOLYLINE (doğru ya da yay uç parçası — yay kendi çemberi üzerinde), ELLIPSE yayı.
 * @param {'start'|'end'|null} [force] uzatılacak uç (verilmezse seçim noktasına yakın olan)
 * @returns {{e: object, end: 'start'|'end'}|null}
 */
export function extendAt(e0, x, y, edges, force = null) {
  if (isTiltedOcs(e0)) return null;
  const e = clone(e0);
  normalizeOcs(e);
  const d2 = (p) => Math.hypot(x - p.x, y - p.y);
  const pickEnd = (dEnd, dStart) => (force ? force === 'end' : dEnd <= dStart);
  if (e.type === 'RAY') {
    const g = infEntity(e), B = infBase(e);
    const q = g && force !== 'end' && rayExtend([g.x + g.dx, g.y + g.dy], [g.x, g.y], edges);
    if (!q) return null;
    B.x = q[0]; B.y = q[1];
    return { e, end: 'start' };
  }
  if (e.type === 'LINE') {
    const s = e.startPoint, en = e.endPoint, atEnd = pickEnd(d2(en), d2(s));
    const A = atEnd ? s : en, B = atEnd ? en : s;
    const q = rayExtend([A.x, A.y], [B.x, B.y], edges);
    if (!q) return null;
    if (A.z !== B.z) B.z = (A.z || 0) + ((B.z || 0) - (A.z || 0)) * Math.hypot(q[0] - A.x, q[1] - A.y) / Math.hypot(B.x - A.x, B.y - A.y); // eğik çizgi kendi doğrultusunda uzar
    B.x = q[0]; B.y = q[1];
    return { e, end: atEnd ? 'end' : 'start' };
  }
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    if (e.type === 'POLYLINE2D' && e.flag & 6) { // Ü3.4: yay/spline uydurulmuş: çizilen eğri uzar, uydurma çerçevesi düşer
      e.vertices = (e.vertices || []).filter((q) => !(q.flag & 16)); e.vertices.forEach((q) => { if (q.flag) q.flag &= ~9; }); e.flag &= ~6;
    }
    const v = e.vertices || [];
    if ((e.flag & 1) || v.length < 2) return null;
    const atEnd = pickEnd(d2(v[v.length - 1]), d2(v[0]));
    // uçtaki sıfır uzunluklu parçalar (tekrarlı köşe) atlanır: sonda v[n−2], başta v[0] silinir (gerçek parçanın bulge'ı kalır)
    const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 1e-12 * Math.max(1, Math.abs(a.x), Math.abs(a.y));
    if (atEnd) while (v.length > 2 && same(v[v.length - 1], v[v.length - 2])) v.splice(v.length - 2, 1);
    else while (v.length > 2 && same(v[0], v[1])) v.splice(0, 1);
    const n = v.length;
    const p = atEnd ? v[n - 2] : v[0], q = atEnd ? v[n - 1] : v[1]; // uç parçası p→q (bulge p'de)
    const b = p.bulge || 0;
    if (Math.abs(b) < 1e-12) {
      const A = atEnd ? p : q, B = atEnd ? q : p;
      const np = rayExtend([A.x, A.y], [B.x, B.y], edges);
      if (!np) return null;
      B.x = np[0]; B.y = np[1];
    } else {
      // yay parçası: θ = 4·atan(bulge) (işaretli açıklık), merkez kirişin orta dikmesi üzerinde
      const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
      if (ch < 1e-12) return null;
      const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
      const c = [(p.x + q.x) / 2 - (h * dy) / ch, (p.y + q.y) / 2 + (h * dx) / ch], R = Math.abs(r), sg = Math.sign(th);
      const E = atEnd ? q : p, aE = Math.atan2(E.y - c[1], E.x - c[0]);
      const dir = atEnd ? sg : -sg;
      const delta = arcExtend(c, R, aE, dir, TAU - Math.abs(th), edges);
      if (delta == null) return null;
      const na = aE + dir * delta;
      E.x = c[0] + R * Math.cos(na); E.y = c[1] + R * Math.sin(na);
      p.bulge = Math.tan((th + sg * delta) / 4);
    }
    return { e, end: atEnd ? 'end' : 'start' };
  }
  if (e.type === 'ARC') {
    const c = [e.center.x, e.center.y], r = e.radius;
    const ps = { x: c[0] + r * Math.cos(e.startAngle), y: c[1] + r * Math.sin(e.startAngle) };
    const pe = { x: c[0] + r * Math.cos(e.endAngle), y: c[1] + r * Math.sin(e.endAngle) };
    const atEnd = pickEnd(d2(pe), d2(ps));
    let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= 1e-9) sw += TAU;
    const delta = arcExtend(c, r, atEnd ? e.endAngle : e.startAngle, atEnd ? 1 : -1, TAU - sw, edges);
    if (delta == null) return null;
    if (atEnd) e.endAngle = norm(e.endAngle + delta); else e.startAngle = norm(e.startAngle - delta);
    return { e, end: atEnd ? 'end' : 'start' };
  }
  if (e.type === 'ELLIPSE') {
    const C = curveOf(e);
    if (!C || C.closed) return null;
    const pe = C.ev(C.t1), ps = C.ev(C.t0);
    const atEnd = pickEnd(Math.hypot(x - pe[0], y - pe[1]), Math.hypot(x - ps[0], y - ps[1]));
    const rest = TAU - (C.t1 - C.t0), B = atEnd ? pe : ps, { min } = coordTol(B, 0), away = (t) => { const q = C.ev(t); return Math.hypot(q[0] - B[0], q[1] - B[1]) > min; };
    const ts = curveTargetHits(C, edges, atEnd ? C.t1 : C.t0 - rest, atEnd ? C.t1 + rest : C.t0).filter((t) => (atEnd ? t > C.t1 + 1e-9 && t < C.t1 + rest - 1e-9 : t < C.t0 - 1e-9 && t > C.t0 - rest + 1e-9) && away(t));
    if (!ts.length) return null;
    if (atEnd) e.endAngle = norm(Math.min(...ts)); else e.startAngle = norm(Math.max(...ts));
    return { e, end: atEnd ? 'end' : 'start' };
  }
  return null;
}

// ---------------- Çit (fence) ----------------
/** Nesnenin P + s·D (s ∈ [0,1]) çit parçasıyla kesişim s değerleri */
function entityFenceHits(e, P, D) {
  if (e.type === 'ELLIPSE' || e.type === 'SPLINE') {
    const C = curveOf(e);
    if (!C) return [];
    const L2 = D[0] * D[0] + D[1] * D[1];
    return intersectCurveSegs(C, [[P[0], P[1], P[0] + D[0], P[1] + D[1]]]).map((t) => { const q = C.ev(t); return ((q[0] - P[0]) * D[0] + (q[1] - P[1]) * D[1]) / L2; });
  }
  if (isInf(e)) { const g = infEntity(e); return g ? lineEdgeHits(P, D, infEdge(g)).filter((s) => s >= -1e-9 && s <= 1 + 1e-9) : []; }
  const Pc = piecesOf(e);
  if (!Pc) return [];
  const out = [];
  for (const pc of Pc.pieces) {
    const E = pc.k === 'L' ? { k: 'L', a: pc.a, b: pc.b, lo: 0, hi: 1 } : pc;
    for (const s of lineEdgeHits(P, D, E)) if (s >= -1e-9 && s <= 1 + 1e-9) out.push(s);
  }
  return out;
}

/**
 * Çitin kestiği nesneler ve çit boyunca sıralı kesişim noktaları.
 * Görünmeyen ve kilitli katmandaki nesneler atlanır.
 * @returns {{id, pts: number[][]}[]}
 */
export function fenceCrossings(doc, fence, types = TRIM_TYPES) {
  if (!fence || fence.length < 2) return [];
  const xs = fence.map((p) => p[0]), ys = fence.map((p) => p[1]);
  const out = [], box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  for (const id of doc.query(...box)) {
    const it = doc.items.get(id);
    if (!(it?.bbox || it?.inf) || (it.inf && itemMiss(it, ...box)) || !types.includes(it.e.type) || !doc.isVisible(it) || doc.isLocked?.(it)) continue;
    const hits = [];
    for (let i = 0; i + 1 < fence.length; i++) {
      const P = fence[i], D = [fence[i + 1][0] - P[0], fence[i + 1][1] - P[1]];
      if (Math.hypot(D[0], D[1]) < 1e-12) continue;
      for (const s of entityFenceHits(it.e, P, D)) hits.push({ f: i + Math.min(1, Math.max(0, s)), p: [P[0] + s * D[0], P[1] + s * D[1]] });
    }
    if (!hits.length) continue;
    hits.sort((a, b) => a.f - b.f);
    const pts = [];
    for (const h of hits) if (!pts.length || Math.hypot(h.p[0] - pts[pts.length - 1][0], h.p[1] - pts[pts.length - 1][1]) > 1e-9) pts.push(h.p);
    out.push({ id, pts });
  }
  return out;
}

/**
 * Çit ile kırp: her nesnenin çitin kestiği parçaları silinir. Kenarlar işlem öncesi çizimden alınır
 * (aynı çitle kırpılan nesneler birbirine göre ilk hâlleriyle kesici sayılır).
 * @returns {{id, add: object[], cut: object[]}[]}
 */
export function fenceTrim(doc, fence, { edgeIds = null, extendEdges = false, deleteIsolated = true } = {}) {
  const out = [];
  for (const { id, pts } of fenceCrossings(doc, fence, TRIM_TYPES)) {
    const it = doc.items.get(id);
    const edges = collectEdges(doc, { ids: edgeIds, exclude: id, bbox: it.bbox, along: alongOf(it.e), extend: extendEdges });
    const r = trimMulti(it.e, pts, edges, { deleteIsolated, self: !edgeIds || [...edgeIds].includes(id) });
    if (r) out.push({ id, ...r });
  }
  return out;
}

/**
 * Çit ile uzat: çitin kestiği her nesnenin, kesişim noktasına yakın ucu en yakın sınıra uzar (her uç bir kez).
 * @returns {{id, after: object}[]}
 */
export function fenceExtend(doc, fence, { edgeIds = null, extendEdges = false } = {}) {
  const out = [];
  for (const { id, pts } of fenceCrossings(doc, fence, EXTEND_TYPES)) {
    const it = doc.items.get(id);
    const edges = collectEdges(doc, { ids: edgeIds, exclude: id, extend: extendEdges });
    let cur = it.e;
    const done = new Set();
    for (const p of pts) {
      // uç, nesnenin ilk hâline göre belirlenir (uzamış uç sonraki kesişimi çalmasın)
      const r0 = extendAt(it.e, p[0], p[1], edges);
      if (!r0 || done.has(r0.end)) continue;
      const r = extendAt(cur, p[0], p[1], edges, r0.end);
      if (!r) continue;
      done.add(r.end); cur = r.e;
    }
    if (done.size) out.push({ id, after: cur });
  }
  return out;
}

