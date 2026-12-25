// Kesin sınır geometrisi (HATCH / BOUNDARY / ALAN iç nokta seçimi) — DOM yok. Belge: docs/features/tarama-sinir.md
//
// Çizim ilkelleri yayları en çok 3,75°'lik kirişlere böler. Sınır yalnız kirişlerle aranırsa
//   • dışarıdan gelip gerçek yayın üstünde biten çizgi kirişe değmez (sagitta ≈ 5·10⁻⁴·r) → "kapalı sınır yok",
//   • çizgi–yay kesişimi kiriş üstünde bulunur → köşe ve alan 10⁻⁴ mertebesinde hatalı olur.
// Bu modül kiriş parçalarına kaynak eğriyi (daire/elips/spline) iliştirir, parçaları GERÇEK eğri üstündeki kesişim ve uç
// noktalarından böler (splitExact) ve bulunan çokgen halkayı bulge'lı köşelere geri çevirir (exactVertices): doğrular düz,
// daire yayları tam, elips/spline teğete yakın yay parçalarıyla (sapma ≤ 10⁻⁶ · eğri boyu).
import { curveOf } from './curves.js';
import { clipInfs, infRegion } from './infline.js'; // XLINE / RAY
import { gridFrame } from './segpairs.js';

const TAU = Math.PI * 2;
const hyp = Math.hypot;
const wrapPi = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a <= -Math.PI ? a + TAU : a; };

// ================================================================ eğriler
/** Elips/daire: p(t) = c + M·cos t + N·sin t */
export function ellCurve(cx, cy, mx, my, nx, ny) {
  const m2 = mx * mx + my * my, n2 = nx * nx + ny * ny;
  return {
    circle: Math.abs(m2 - n2) <= 1e-12 * m2 && Math.abs(mx * nx + my * ny) <= 1e-12 * m2,
    cx, cy, mx, my, nx, ny, r: Math.sqrt(Math.max(m2, n2)), size: Math.sqrt(Math.max(m2, n2)), dir: Math.sign(mx * ny - my * nx) || 1,
    ev: (t) => { const c = Math.cos(t), s = Math.sin(t); return [cx + mx * c + nx * s, cy + my * c + ny * s]; },
    d: (t) => { const c = Math.cos(t), s = Math.sin(t); return [nx * c - mx * s, ny * c - my * s]; },
    par: (x, y) => Math.atan2(((x - cx) * nx + (y - cy) * ny) / n2, ((x - cx) * mx + (y - cy) * my) / m2),
    periodic: true,
  };
}
const circleCurve = (cx, cy, r) => ellCurve(cx, cy, r, 0, 0, r);

function splineCurve(C, size) {
  const h = (C.t1 - C.t0) * 1e-7;
  return {
    circle: false, periodic: false, size, dir: 1, ev: C.ev,
    d: (t) => { const a = C.ev(Math.max(C.t0, t - h)), b = C.ev(Math.min(C.t1, t + h)), w = Math.min(C.t1, t + h) - Math.max(C.t0, t - h); return [(b[0] - a[0]) / w, (b[1] - a[1]) / w]; },
  };
}
/** Eğrinin [ta, tb] aralığında (x, y)'ye en yakın parametre (altın oran; aralık tek kirişlik ve kısadır) */
function nearestIn(C, ta, tb, x, y) {
  let a = ta, b = tb;
  const f = (t) => { const p = C.ev(t); return hyp(p[0] - x, p[1] - y); };
  for (let k = 0; k < 45; k++) { const m1 = a + (b - a) * 0.381966, m2 = a + (b - a) * 0.618034; if (f(m1) < f(m2)) b = m2; else a = m1; }
  return (a + b) / 2;
}
/** Noktanın kiriş parçası aralığındaki parametresi (periyodik eğride ta'ya göre açılmış) */
const parIn = (s, x, y) => (s.c.periodic ? s.ta + wrapPi(s.c.par(x, y) - (s.ta + s.tb) / 2) + (s.tb - s.ta) / 2 : nearestIn(s.c, Math.min(s.ta, s.tb), Math.max(s.ta, s.tb), x, y));

function circle3(ax, ay, bx, by, cx, cy) {
  bx -= ax; by -= ay; cx -= ax; cy -= ay;
  const d = 2 * (bx * cy - by * cx);
  if (!d) return null;
  const b2 = bx * bx + by * by, c2 = cx * cx + cy * cy, ux = (cy * b2 - by * c2) / d, uy = (bx * c2 - cx * b2) / d;
  return { x: ax + ux, y: ay + uy, r: hyp(ux, uy) };
}

/**
 * Nokta dizisindeki daire yayı koşuları: aynı çember üzerindeki, eşit dönüş yönlü ve kiriş açısı ≤ 4,5° ardışık noktalar
 * (blok içindeki ve bulge'lı polyline'lardaki yaylar). Köşe → eğri ataması kiriş sıra numarasıyla döner.
 * @returns {(object|undefined)[]} k. kirişin (k → k+1) eğrisi
 */
export function arcRunsOf(pts, closed) {
  // bulge'lı kapalı polyline'da son nokta ilkinin kopyasıdır (son kiriş sıfır boylu)
  let n = pts.length / 2;
  if (closed && n > 1 && hyp(pts[0] - pts[2 * n - 2], pts[1] - pts[2 * n - 1]) <= 1e-12 * (Math.abs(pts[0]) + Math.abs(pts[1]) + hyp(pts[2] - pts[0], pts[3] - pts[1]))) n--;
  const out = [];
  if (n < 5) return out;
  const m = closed ? n : n - 1;
  const at = (i) => { const k = ((i % n) + n) % n; return [pts[2 * k], pts[2 * k + 1]]; };
  let M = 0;
  for (const v of pts) if (Math.abs(v) > M) M = Math.abs(v);
  const maxTurn = 4.5 * Math.PI / 180;
  // köşe çemberi (i−1, i, i+1)
  const ci = [];
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const [ax, ay] = at(i - 1), [bx, by] = at(i), [cx, cy] = at(i + 1);
    const t = Math.atan2((bx - ax) * (cy - by) - (by - ay) * (cx - bx), (bx - ax) * (cx - bx) + (by - ay) * (cy - by));
    if (!(Math.abs(t) > 1e-6 && Math.abs(t) <= maxTurn)) continue;
    const c = circle3(ax, ay, bx, by, cx, cy);
    if (c) { c.s = Math.sign(t); c.t = Math.abs(t); c.tol = Math.max(1e-6 * c.r, 16 * M * Number.EPSILON / (t * t)); ci[i] = c; }
  }
  const same = (p, q) => !!p && !!q && p.s === q.s && Math.abs(p.r - q.r) <= p.tol + q.tol && hyp(p.x - q.x, p.y - q.y) <= p.tol + q.tol;
  // başlangıç: koşu sınırı (tamamı tek çemberse 0)
  let s0 = closed ? 0 : 1;
  if (closed) for (let i = 0; i < n; i++) if (!same(ci[(i - 1 + n) % n], ci[i])) { s0 = i; break; }
  const count = closed ? n : n - 2;
  for (let q = 0; q < count;) {
    const i = closed ? (s0 + q) % n : s0 + q;
    if (!ci[i]) { q++; continue; }
    let e = q;
    while (e + 1 < count && same(ci[closed ? (s0 + e + 1) % n : s0 + e + 1], ci[i])) e++;
    if (e - q + 1 >= 3) { // en az 4 kiriş
      // koşunun başı, ortası ve sonundan geniş tabanlı çember (yuvarlama hatası küçük)
      const full = closed && e - q + 1 === n, i0 = s0 + q - 1, i1 = s0 + e + 1;
      // yarım turdan uzun yayda uçlar birbirine yaklaşır (tam turda çakışır): üç nokta 1/3 aralıkla
      const wide = full || (e - q + 2) * ci[i].t > Math.PI, third = full ? n / 3 : (i1 - i0) / (wide ? 3 : 2);
      const A = at(i0), B = at(Math.round(i0 + third)), D = wide ? at(Math.round(i0 + 2 * third)) : at(i1);
      const c = circle3(...A, ...B, ...D) || ci[i];
      const curve = circleCurve(c.x, c.y, c.r);
      for (let k = i0; k < i1 && k - i0 < m; k++) { const kk = ((k % n) + n) % n; if (!out[kk]) out[kk] = curve; }
    }
    q = e + 1;
  }
  return out;
}

/** Boyut dizisi: açıklama nesneleri tarama/alan sınırı sayılmaz (AutoCAD: sınır nesneleri çizgi, yay, polyline, blok …) */
const NOT_BOUNDARY = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'MULTILEADER', 'MLEADER', 'TOLERANCE', 'POINT']);

/** Nesnenin ilkeli için kiriş → eğri işlevi: (k) → {c, ta, tb} ya da null */
function curvesOfPrim(it, p, pts, closed) {
  const e = it.e, n = pts.length / 2;
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  const single = it.prims.length === 1 && !e._xf;
  if (single && (e.type === 'CIRCLE' || e.type === 'ARC') && e.radius > 0) {
    const c = circleCurve(e.center.x * f, e.center.y, e.radius);
    return () => c;
  }
  if (single && e.type === 'ELLIPSE') {
    const a = e.majorAxisEndPoint, r = e.axisRatio;
    if (!(r > 0) || !(hyp(a.x, a.y) > 0)) return null;
    const c = ellCurve(e.center.x, e.center.y, a.x, a.y, -a.y * r, a.x * r);
    return () => c;
  }
  if (single && e.type === 'SPLINE') {
    let C = null;
    try { C = curveOf(e); } catch { C = null; }
    if (!C || n < 5) return null;
    let sz = 0;
    for (let i = 2; i < pts.length; i += 2) sz = Math.max(sz, hyp(pts[i] - pts[0], pts[i + 1] - pts[1]));
    const c = splineCurve(C, sz), T = (i) => C.t0 + ((C.t1 - C.t0) * i) / (n - 1);
    for (const i of [0, n >> 2, n >> 1, n - 2]) { const q = C.ev(T(i)); if (hyp(q[0] - pts[2 * i], q[1] - pts[2 * i + 1]) > 1e-7 * sz) return null; }
    return (k) => ({ c, ta: T(k), tb: T(k + 1) });
  }
  if (n < 5) return null;
  const runs = arcRunsOf(pts, closed);
  return runs.length ? (k) => runs[k] : null;
}

/** Kapı bloğunun çizimi: daire yayları {c, r, p, q (uçlar), sweep} ve düz çizgiler [x1, y1, x2, y2] */
export function doorArcs(it) {
  const arcs = [], lines = [];
  for (const p of it?.prims || []) {
    if (p.t !== 'pl' || p.infinite || p.point) continue;
    const r = p.pts, n = r.length / 2, cv = curvesOfPrim(it, p, r, p.closed);
    let last = null;
    for (let k = 0; k < (p.closed ? n : n - 1); k++) {
      const a = [r[2 * k], r[2 * k + 1]], j = (k + 1) % n, b = [r[2 * j], r[2 * j + 1]], got = cv?.(k), c = got?.c || got;
      if (!c?.circle) { last = null; lines.push([...a, ...b]); continue; }
      const w = wrapPi(c.par(...b) - c.par(...a));
      if (last?.curve === c) { last.q = b; last.sweep += w; } else arcs.push(last = { curve: c, c: [c.cx, c.cy], r: c.r, p: a, q: b, sweep: w });
    }
  }
  return { arcs, lines };
}

/**
 * Görünür ilkellerden sınır parçaları: [x1, y1, x2, y2] + (yay/eğri kirişinde) .c eğri, .ta/.tb parametreler, .id nesne.
 * Yalnız dikdörtgene değen parçalar alınır (tek blok/xref içindeki binlerce uzak parça aramayı şişirmez).
 * @param {((it, p) => boolean)|null} skip oda aramasında (src/roomboundary.js) duvar sayılmayan ilkeller
 * @returns {number[][]|null} null: maxSegs aşıldı
 */
export function collectBoundary(doc, region, maxSegs = 40000, skip = null) {
  const segs = [];
  const [X0, Y0, X1, Y1] = region, wide = infRegion(region);
  let layer; // ilkelin katmanı (yalnız skip varken yazılır)
  const push = (a, b, c, d, id, cv, art) => {
    if ((a < c ? c : a) < X0 || (a < c ? a : c) > X1 || (b < d ? d : b) < Y0 || (b < d ? b : d) > Y1) return;
    if (!cv && a !== c && b !== d) { // uzun eğik çizgi: dikdörtgenin tümü bir yanındaysa değmez (kutusu değse de)
      const f = (x, y) => (c - a) * (y - b) - (d - b) * (x - a), p = f(X0, Y0), q = f(X1, Y0), r = f(X1, Y1), t = f(X0, Y1), e = 1e-9 * (Math.abs(c - a) + Math.abs(d - b)) * (X1 - X0 + Y1 - Y0);
      if ((p > e && q > e && r > e && t > e) || (p < -e && q < -e && r < -e && t < -e)) return;
    }
    const s = [a, b, c, d];
    s.id = id;
    if (skip) s.layer = layer;
    if (art) s.art = art; // XLINE / RAY'in kırpma uçları (gaptol.js serbest uç saymaz)
    if (cv) {
      if (cv.c) { s.c = cv.c; s.ta = cv.ta; s.tb = cv.tb; } else { s.c = cv; s.ta = cv.par(a, b); s.tb = s.ta + wrapPi(cv.par(c, d) - s.ta); }
    }
    segs.push(s);
  };
  for (const id of doc.query(X0, Y0, X1, Y1)) {
    const it = doc.items.get(id);
    const bb = it?.bbox;
    if (!it || (!it.inf && (!bb || bb[2] < X0 || bb[0] > X1 || bb[3] < Y0 || bb[1] > Y1)) || NOT_BOUNDARY.has(it.e?.type) || !doc.isVisible(it)) continue;
    for (const p of clipInfs(it.prims, wide)) {
      if (p.point || (p.ph && p.tc) || !doc.primVisible(p)) continue; // (ph & tc: OLE önizleme içeriği sınır değil)
      const isFill = p.t === 'fill' && !p.hatch;
      if (p.t !== 'pl' && !isFill) continue;
      if (skip) { if (skip(it, p)) continue; layer = p.layer; }
      for (const r of isFill ? p.rings : [p.pts]) {
        const closed = isFill || p.closed, n = r.length;
        const cv = curvesOfPrim(it, p, r, closed);
        for (let i = 0; i + 3 < n; i += 2) push(r[i], r[i + 1], r[i + 2], r[i + 3], id, cv?.(i / 2), p.art);
        if (closed && n >= 6) push(r[n - 2], r[n - 1], r[0], r[1], id, cv?.(n / 2 - 1));
      }
      if (segs.length > maxSegs) return null;
    }
  }
  return segs;
}

// ================================================================ gerçek eğri üstünde bölme
/** Doğru parçası (o) ile kirişin eğrisi: kiriş aralığındaki kesişimler → [t, x, y] */
function lineHits(s, o) {
  const C = s.c, dx = o[2] - o[0], dy = o[3] - o[1], out = [];
  const L2 = dx * dx + dy * dy;
  if (!L2) return out;
  const add = (t) => { const [x, y] = C.ev(t); const u = ((x - o[0]) * dx + (y - o[1]) * dy) / L2; if (u >= -1e-9 && u <= 1 + 1e-9) out.push([t, x, y]); };
  if (C.periodic) { // n·(c + M cos t + N sin t − o0) = 0 → A cos t + B sin t = K
    const A = dx * C.my - dy * C.mx, B = dx * C.ny - dy * C.nx, K = dx * (o[1] - C.cy) - dy * (o[0] - C.cx), R = hyp(A, B);
    if (!R || Math.abs(K) > R) return out;
    const ph = Math.atan2(B, A), w = Math.acos(K / R), mid = (s.ta + s.tb) / 2, half = Math.abs(s.tb - s.ta) / 2 * (1 + 1e-9);
    for (const t of [ph + w, ph - w]) { const q = wrapPi(t - mid); if (Math.abs(q) <= half) add(mid + q); }
    return out;
  }
  const f = (t) => { const p = C.ev(t); return dx * (p[1] - o[1]) - dy * (p[0] - o[0]); };
  let a = s.ta, b = s.tb, fa = f(a);
  const fb = f(b);
  if (fa * fb > 0 || fa === 0 || fb === 0) return out;
  for (let k = 0; k < 60; k++) { const m = (a + b) / 2, fm = f(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } }
  add((a + b) / 2);
  return out;
}

/** İki eğri kirişi: gerçek kesişimler → [ts, to, x, y] */
function curveHits(s, o) {
  const A = s.c, B = o.c, out = [];
  if (A === B && A.periodic) return out;
  const inR = (q, t) => { const lo = Math.min(q.ta, q.tb), hi = Math.max(q.ta, q.tb), e = (hi - lo) * 1e-9; return t >= lo - e && t <= hi + e; };
  if (A.circle && B.circle) {
    const dx = B.cx - A.cx, dy = B.cy - A.cy, d = hyp(dx, dy);
    if (!(d > 1e-9 * (A.r + B.r)) || d > A.r + B.r || d < Math.abs(A.r - B.r)) return out;
    const a = (A.r * A.r - B.r * B.r + d * d) / (2 * d), h = Math.sqrt(Math.max(0, A.r * A.r - a * a));
    for (const k of h > 0 ? [1, -1] : [0]) {
      const x = A.cx + (a * dx - k * h * dy) / d, y = A.cy + (a * dy + k * h * dx) / d;
      const ts = parIn(s, x, y), to = parIn(o, x, y);
      if (inR(s, ts) && inR(o, to)) out.push([ts, to, x, y]);
    }
    return out;
  }
  let t = (s.ta + s.tb) / 2, u = (o.ta + o.tb) / 2;
  for (let k = 0; k < 25; k++) {
    const p = A.ev(t), q = B.ev(u), da = A.d(t), db = B.d(u), ex = q[0] - p[0], ey = q[1] - p[1];
    const den = da[0] * -db[1] + db[0] * da[1];
    if (!den) return out;
    const dt = (ex * -db[1] + db[0] * ey) / den, du = (da[0] * ey - da[1] * ex) / den;
    t += dt; u += du;
    if (Math.abs(t - s.ta) > 6 * Math.abs(s.tb - s.ta) || Math.abs(u - o.ta) > 6 * Math.abs(o.tb - o.ta) || !Number.isFinite(t + u)) return out;
    if (Math.abs(dt) < 1e-13 * (1 + Math.abs(t)) && Math.abs(du) < 1e-13 * (1 + Math.abs(u))) break;
  }
  const p = A.ev(t), q = B.ev(u);
  if (hyp(p[0] - q[0], p[1] - q[1]) <= 1e-9 * (A.size + B.size) && inR(s, t) && inR(o, u)) out.push([t, u, p[0], p[1]]);
  return out;
}

/** Kendini kesen spline: aynı eğrinin komşu olmayan iki kirişi (parametre aralıkları ayrık) */
function selfPair(s, o) {
  if (s.c.periodic) return false;
  const gap = Math.max(Math.min(s.ta, s.tb), Math.min(o.ta, o.tb)) - Math.min(Math.max(s.ta, s.tb), Math.max(o.ta, o.tb));
  return gap > 1e-6 * Math.abs(s.tb - s.ta);
}
/** İki eğri kirişinin ortak aralığında eğriler tol'dan yakın mı (aynı eğrinin iki gösterimi: kesişim noktası aranmaz) */
function coincident(s, o, tol) {
  const w = s.tb - s.ta, u = (x, y) => Math.max(0, Math.min(1, (parIn(s, x, y) - s.ta) / w));
  const a = u(o[0], o[1]), b = u(o[2], o[3]);
  if (Math.abs(b - a) < 0.05) return false;
  for (const k of [a, (a + b) / 2, b]) { const p = s.c.ev(s.ta + w * k), q = o.c.ev(parIn(o, p[0], p[1])); if (hyp(p[0] - q[0], p[1] - q[1]) > tol) return false; }
  return true;
}

/** İki doğru parçası kesişiyor mu */
function crosses(p, q) {
  const o = (a, b, c, d, x, y) => (c - a) * (y - b) - (d - b) * (x - a);
  return o(p[0], p[1], p[2], p[3], q[0], q[1]) * o(p[0], p[1], p[2], p[3], q[2], q[3]) <= 0 && o(q[0], q[1], q[2], q[3], p[0], p[1]) * o(q[0], q[1], q[2], q[3], p[2], p[3]) <= 0;
}
/** Kiriş aralığında eğrinin doğruya en yakın parametresi (doğru eğriyi kesmiyor ama kirişi kesiyor) */
function nearTangent(s, o) {
  const dx = o[2] - o[0], dy = o[3] - o[1], f = (t) => { const p = s.c.ev(t); return Math.abs(dx * (p[1] - o[1]) - dy * (p[0] - o[0])); };
  let a = s.ta, b = s.tb;
  for (let k = 0; k < 40; k++) { const m = a + (b - a) * 0.381966, n = a + (b - a) * 0.618034; if (f(m) < f(n)) b = n; else a = m; }
  return (a + b) / 2;
}

/**
 * Eğri kirişlerini gerçek eğri üstündeki kesişimlerden ve eğriye değen parça uçlarından böler; kesen parçalar da aynı
 * noktadan bölünür (düzlemsel grafta ortak köşe). Eğri yoksa girdi aynen döner.
 */
export function splitExact(segs, eps = 0) {
  const curves = [];
  for (let i = 0; i < segs.length; i++) if (segs[i].c) curves.push(i);
  if (!curves.length) return segs;
  const { x0, y0, diag } = gridFrame(segs), N = segs.length, cell = diag / Math.max(8, Math.min(2000, Math.sqrt(N) * 1.5));
  const cx = (x) => Math.floor((x - x0) / cell), cy = (y) => Math.floor((y - y0) / cell);
  const grid = new Map(), big = [];
  segs.forEach((s, i) => {
    if (s.art) { big.push(i); return; } // kırpılmış XLINE / RAY
    const i0 = cx(Math.min(s[0], s[2])), i1 = cx(Math.max(s[0], s[2])), j0 = cy(Math.min(s[1], s[3])), j1 = cy(Math.max(s[1], s[3]));
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { big.push(i); return; }
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const k = a * 1e6 + b, l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); }
  });
  const cuts = new Map(); // parça → [[parametre 0–1 (sıralama), x, y, eğri parametresi]]
  const cut = (i, u, x, y, t) => { const l = cuts.get(i); if (l) l.push([u, x, y, t]); else cuts.set(i, [[u, x, y, t]]); };
  const stamp = new Int32Array(N).fill(-1);
  const onLine = (o, x, y) => { const dx = o[2] - o[0], dy = o[3] - o[1]; return ((x - o[0]) * dx + (y - o[1]) * dy) / (dx * dx + dy * dy); };
  for (const i of curves) {
    const s = segs[i], ch = hyp(s[2] - s[0], s[3] - s[1]);
    if (!ch) continue;
    const pad = ch * 0.3 + eps * 8, tolP = Math.max(8 * eps, 1e-6 * s.c.size), near = eps * 4 + 1e-12 * s.c.size;
    const bx0 = Math.min(s[0], s[2]) - pad, by0 = Math.min(s[1], s[3]) - pad, bx1 = Math.max(s[0], s[2]) + pad, by1 = Math.max(s[1], s[3]) + pad;
    const pm = s.c.ev((s.ta + s.tb) / 2), sag = hyp(pm[0] - (s[0] + s[2]) / 2, pm[1] - (s[1] + s[3]) / 2) * 1.01; // kiriş–yay arası en büyük açıklık
    const atEnd = (x, y) => hyp(x - s[0], y - s[1]) <= near || hyp(x - s[2], y - s[3]) <= near;
    const visit = (j) => {
      if (j === i || stamp[j] === i) return;
      stamp[j] = i;
      const o = segs[j];
      if (Math.max(o[0], o[2]) < bx0 || Math.min(o[0], o[2]) > bx1 || Math.max(o[1], o[3]) < by0 || Math.min(o[1], o[3]) > by1) return;
      if (o.c === s.c && !selfPair(s, o)) return;
      // elips/spline ile onun yay parçalı kopyası (BO polyline'ı, taramanın kendi sınırı) 10⁻⁶ mertebesinde ayrıdır: aynı eğri sayılır
      const tolQ = o.c ? Math.max(tolP, 4e-6 * Math.max(s.c.size, o.c.size)) : tolP;
      let touched = false; // ucu eğri üstünde: kesişim zaten bu uçtur
      for (const [x, y] of [[o[0], o[1]], [o[2], o[3]]]) {
        if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
        if (atEnd(x, y)) { touched = true; continue; }
        const t = parIn(s, x, y), u = (t - s.ta) / (s.tb - s.ta);
        if (!(u > 0 && u < 1)) continue;
        const p = s.c.ev(t);
        const dc = hyp(p[0] - x, p[1] - y);
        if (dc > tolQ) { if (dc <= sag) cut(i, u, p[0], p[1], t); continue; } // uç kirişle yay arasında: kiriş ucun öbür yanından geçmesin
        cut(i, u, x, y, t); touched = true;
      }
      if (touched && !o.c) { // uçtan geçen doğru aynı kirişte ikinci bir noktada da kesebilir (küçük kesme): uzak kökler
        for (const [t, x, y] of lineHits(s, o)) if (hyp(x - o[0], y - o[1]) > tolP * 4 && hyp(x - o[2], y - o[3]) > tolP * 4 && !atEnd(x, y)) { cut(i, (t - s.ta) / (s.tb - s.ta), x, y, t); cut(j, onLine(o, x, y), x, y); }
        return;
      }
      if (o.c) {
        if (j < i || touched) return; // çift bir kez
        if (coincident(s, o, tolQ)) return;
        const hits = curveHits(s, o);
        if (!hits.length && crosses(s, o)) { // kirişler kesişiyor, eğriler değmiyor (aralık < sagitta): kirişler eğriye yaklaştırılır
          for (const [q, k] of [[s, i], [o, j]]) for (const u of [0.25, 0.5, 0.75]) { const t = q.ta + (q.tb - q.ta) * u, p = q.c.ev(t); cut(k, u, p[0], p[1], t); }
        }
        for (const [t, u, x, y] of hits) {
          if (!atEnd(x, y)) cut(i, (t - s.ta) / (s.tb - s.ta), x, y, t);
          cut(j, (u - o.ta) / (o.tb - o.ta), x, y, u);
        }
      } else {
        const hits = lineHits(s, o);
        if (!hits.length && crosses(s, o)) { const t = nearTangent(s, o), p = s.c.ev(t); cut(i, (t - s.ta) / (s.tb - s.ta), p[0], p[1], t); }
        for (const [t, x, y] of hits) { if (!atEnd(x, y)) cut(i, (t - s.ta) / (s.tb - s.ta), x, y, t); cut(j, onLine(o, x, y), x, y); }
      }
    };
    const i0 = cx(bx0), i1 = cx(bx1), j0 = cy(by0), j1 = cy(by1);
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const l = grid.get(a * 1e6 + b); if (l) for (const j of l) visit(j); }
    for (const j of big) visit(j);
  }
  if (!cuts.size) return segs;
  const out = [];
  segs.forEach((s, i) => {
    const l = cuts.get(i);
    if (!l) { out.push(s); return; }
    l.sort((p, q) => p[0] - q[0]);
    let px = s[0], py = s[1], pt = s.ta;
    const emit = (x, y, t, last = 0) => {
      if (hyp(x - px, y - py) <= eps) return;
      const q = [px, py, x, y]; q.id = s.id;
      if (s.art) { const a = s.art & ((px === s[0] && py === s[1] ? 1 : 0) | last); if (a) q.art = a; } // kırpma ucu yalnız uçtaki parçada kalır
      if (s.c) { q.c = s.c; q.ta = pt; q.tb = t; }
      out.push(q); px = x; py = y; pt = t;
    };
    for (const [u, x, y, t] of l) if (u > 0 && u < 1) emit(x, y, t);
    emit(s[2], s[3], s.tb, 2);
  });
  return out;
}

// ================================================================ eğri → yay parçaları
/**
 * Serbest eğrinin [t0, t1] parçası → bulge'lı köşeler (son nokta hariç). Her yay uçlardan ve ara noktadan geçer; çeyrek
 * noktalardaki sapma tol'u aşarsa bölünür.
 */
export function curveArcs(ev, t0, t1, tol, out = []) {
  const rec = (ta, a, tb, b, depth) => {
    const tm = (ta + tb) / 2, m = ev(tm);
    const dx = b[0] - a[0], dy = b[1] - a[1], ch = hyp(dx, dy);
    const s = ch ? (dy * (m[0] - a[0]) - dx * (m[1] - a[1])) / ch : 0; // işaretli yükseklik (sağ +: CCW yay)
    const cr = circle3(a[0], a[1], m[0], m[1], b[0], b[1]);
    const dev = (t) => { const p = ev(t); return cr && cr.r < 1e8 * ch ? Math.abs(hyp(p[0] - cr.x, p[1] - cr.y) - cr.r) : ch ? Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / ch : Infinity; };
    if (depth < 14 && (!ch || Math.abs(s) > ch * 0.25 || dev(ta + (tb - ta) / 4) > tol || dev(ta + (3 * (tb - ta)) / 4) > tol)) { rec(ta, a, tm, m, depth + 1); rec(tm, m, tb, b, depth + 1); return; }
    // bulge = tan(θ/4): a–m–b çevre açısı θ/2 = π − ∠amb
    let th = 0;
    if (cr && Math.abs(s) > 1e-14 * ch) { const ux = m[0] - a[0], uy = m[1] - a[1], vx = b[0] - m[0], vy = b[1] - m[1]; th = 2 * Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); }
    out.push({ x: a[0], y: a[1], bulge: Math.tan(th / 4) });
  };
  const n = 4;
  let ta = t0, a = ev(t0);
  for (let k = 1; k <= n; k++) { const tb = t0 + ((t1 - t0) * k) / n, b = ev(tb); rec(ta, a, tb, b, 0); ta = tb; a = b; }
  return out;
}

/** Bulge'lı kapalı köşelerin tam alanı (işaretli, CCW > 0) */
export function vertsArea(v) {
  const n = v.length, x0 = v[0]?.x || 0, y0 = v[0]?.y || 0;
  let A = 0;
  for (let i = 0; i < n; i++) {
    const p = v[i], q = v[(i + 1) % n];
    A += ((p.x - x0) * (q.y - y0) - (q.x - x0) * (p.y - y0)) / 2;
    const b = p.bulge || 0;
    if (b) { const c = hyp(q.x - p.x, q.y - p.y), th = 4 * Math.atan(b), r = c / (2 * Math.sin(th / 2)); A += 0.5 * r * r * (th - Math.sin(th)); }
  }
  return A;
}

/**
 * Bulunan çokgen halka → bulge'lı kesin köşeler. Halka kenarı bir eğri kirişinin üstündeyse o eğriye atanır; aynı eğride
 * aynı yönde süren kenarlar tek yay koşusu olur.
 * @param {number[]} ring düz halka  @param {number[][]} segs splitExact çıktısı  @param {number} eps köşe birleştirme toleransı
 * @returns {{x:number, y:number, bulge:number}[]}
 */
export function exactVertices(ring, segs, eps = 0) {
  const n = ring.length / 2;
  const plain = () => { const v = []; for (let i = 0; i < n; i++) v.push({ x: ring[2 * i], y: ring[2 * i + 1], bulge: 0 }); return v; };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, ring[2 * i]); x1 = Math.max(x1, ring[2 * i]); y0 = Math.min(y0, ring[2 * i + 1]); y1 = Math.max(y1, ring[2 * i + 1]); }
  const size = hyp(x1 - x0, y1 - y0) || 1, T = Math.max(eps * 8, size * 1e-9);
  const cell = size / Math.max(4, Math.min(1000, Math.sqrt(n) * 2));
  const gx = (x) => Math.floor((x - x0) / cell), gy = (y) => Math.floor((y - y0) / cell);
  const grid = new Map();
  let any = false;
  for (const s of segs) {
    if (!s.c) continue;
    const a0 = Math.min(s[0], s[2]), a1 = Math.max(s[0], s[2]), b0 = Math.min(s[1], s[3]), b1 = Math.max(s[1], s[3]);
    if (a1 < x0 - T || a0 > x1 + T || b1 < y0 - T || b0 > y1 + T) continue;
    any = true;
    for (let i = gx(Math.max(a0 - T, x0 - T)); i <= gx(Math.min(a1 + T, x1 + T)); i++) for (let j = gy(Math.max(b0 - T, y0 - T)); j <= gy(Math.min(b1 + T, y1 + T)); j++) { const k = i * 1e6 + j, l = grid.get(k); if (l) l.push(s); else grid.set(k, [s]); }
  }
  if (!any) return plain();
  // kenar → {c, t0, sw}
  const lab = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[2 * j], by = ring[2 * j + 1], mx = (ax + bx) / 2, my = (ay + by) / 2;
    let best = null, bd = T;
    for (const s of grid.get(gx(mx) * 1e6 + gy(my)) || []) {
      const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy;
      if (!L2) continue;
      const t = Math.max(0, Math.min(1, ((mx - s[0]) * dx + (my - s[1]) * dy) / L2)), d = hyp(s[0] + dx * t - mx, s[1] + dy * t - my);
      if (d > bd || (best && d >= bd)) continue;
      const tolC = Math.max(T, 2.5e-6 * s.c.size);
      const ta = parIn(s, ax, ay), tb = parIn(s, bx, by), pa = s.c.ev(ta), pb = s.c.ev(tb);
      if (hyp(pa[0] - ax, pa[1] - ay) > tolC || hyp(pb[0] - bx, pb[1] - by) > tolC || ta === tb) continue;
      best = { c: s.c, ta, tb }; bd = d;
    }
    lab.push(best);
  }
  const joins = (p, q) => !!p && !!q && p.c === q.c && Math.sign(p.tb - p.ta) === Math.sign(q.tb - q.ta)
    && Math.abs(p.c.periodic ? wrapPi(p.tb - q.ta) : p.tb - q.ta) <= Math.max(1e-5, 1e-3 * Math.abs(p.tb - p.ta));
  let s0 = 0;
  while (s0 < n && joins(lab[(s0 - 1 + n) % n], lab[s0])) s0++;
  if (s0 === n) s0 = 0;
  const out = [];
  for (let q = 0; q < n;) {
    const i = (s0 + q) % n, L = lab[i];
    if (!L) { out.push({ x: ring[2 * i], y: ring[2 * i + 1], bulge: 0 }); q++; continue; }
    let e = q, sw = L.tb - L.ta;
    while (e + 1 < n && joins(lab[(s0 + e) % n], lab[(s0 + e + 1) % n])) { e++; const w = lab[(s0 + e) % n]; sw += w.tb - w.ta; }
    const at = out.length;
    if (L.c.circle) {
      const m = Math.max(1, Math.ceil(Math.abs(sw) / Math.PI - 1e-6)), b = Math.tan((sw * L.c.dir) / m / 4);
      for (let k = 0; k < m; k++) { const p = L.c.ev(L.ta + (sw * k) / m); out.push({ x: p[0], y: p[1], bulge: b }); }
    } else curveArcs(L.c.ev, L.ta, L.ta + sw, 1e-6 * L.c.size, out);
    out[at].x = ring[2 * i]; out[at].y = ring[2 * i + 1]; // ortak köşe komşu parçayla birebir aynı kalır
    q = e + 1;
  }
  return out.length >= 2 ? out : plain();
}

/**
 * Sınır yolunun her kenarının ortasına en yakın kaynak parçanın nesneleri (elips/spline'da kiriş değil gerçek eğri ölçülür).
 * @param {{x:number,y:number,bulge:number}[]} v bulge'lı köşeler  @param {number[][]} segs collectBoundary çıktısı (.id)
 * @returns {Set<number>|null} null: bir kenarın kaynağı bulunamadı
 */
export function pathSourceIds(v, segs) {
  const n = v.length, ids = new Set();
  let S = 0;
  for (const p of v) S = Math.max(S, hyp(p.x - v[0].x, p.y - v[0].y));
  const M = Math.max(Math.abs(v[0]?.x || 0), Math.abs(v[0]?.y || 0));
  const box = segs.boxes ||= segs.map((s) => { // aynı parça listesi yol başına yeniden kullanılır
    const pad = 0.3 * hyp(s[2] - s[0], s[3] - s[1]) * (s.c ? 1 : 0); return [Math.min(s[0], s[2]) - pad, Math.min(s[1], s[3]) - pad, Math.max(s[0], s[2]) + pad, Math.max(s[1], s[3]) + pad];
  });
  for (let i = 0; i < n; i++) {
    const p = v[i], q = v[(i + 1) % n], b = p.bulge || 0, ex = q.x - p.x, ey = q.y - p.y;
    if (hyp(ex, ey) <= 1e-9 * S) continue;
    const x = (p.x + q.x) / 2 + (ey * b) / 2, y = (p.y + q.y) / 2 - (ex * b) / 2;
    let best = null, bd = Infinity;
    for (let k = 0; k < segs.length; k++) {
      const s = segs[k], B = box[k], T = Math.max(1e-6 * S, 4e-6 * (s.c?.size || 0), 64 * Number.EPSILON * M);
      if (x < B[0] - T || y < B[1] - T || x > B[2] + T || y > B[3] + T) continue;
      let d;
      if (s.c) { const lo = Math.min(s.ta, s.tb), hi = Math.max(s.ta, s.tb), t = Math.max(lo, Math.min(hi, parIn(s, x, y))), e = s.c.ev(t); d = hyp(e[0] - x, e[1] - y); } else {
        const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / L2)) : 0;
        d = hyp(s[0] + dx * t - x, s[1] + dy * t - y);
      }
      if (d <= T && d < bd) { bd = d; best = s.id; }
    }
    if (best == null) return null;
    ids.add(best);
  }
  return ids.size ? ids : null;
}
