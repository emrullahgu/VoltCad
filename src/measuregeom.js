// MEASUREGEOM (MEA) hesapları — DOM yok.
// Bağıntılar (analitik geometri):
//   mesafe d = √(Δx² + Δy²), XY düzlemindeki açı α = atan2(Δy, Δx)
//   çokgen alanı (Gauss/ayakkabı bağı): A = ½ Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ)
//   bulge'lı parça: θ = 4·atan(b), r = c / (2·sin(θ/2)), yay uzunluğu = |r·θ|, kiriş ile yay arası işaretli alan = ½·r²·(θ − sin θ)
//   daire A = π·r², çevre 2·π·r; elips A = π·a·b (çevre sayısal: Simpson ile ∫√(a²sin²t + b²cos²t) dt)
//   yay/elips yayı alanı: yay + kapatan kiriş (Green teoremi): A = ½·a·b·Δt + ½·(x₁·y₀ − x₀·y₁) (merkeze göre)
// AutoCAD AREA/MEASUREGEOM kabulü: açık nesne, uçları birleştiren kirişle kapalıymış gibi alanlanır; kiriş uzunluğu çevreye katılmaz.
import { tess, I } from './geometry.js';
import { regionAreaInfo } from './region.js';
import { t } from './i18n.js';

const TAU = Math.PI * 2;
const toDeg = (r) => (r * 180) / Math.PI;
const norm360 = (d) => ((d % 360) + 360) % 360;

/**
 * İki nokta arası: {d, dx, dy, angle (XY düzleminde, 0–360°)}.
 * rot: etkin UCS'nin X ekseni açısı (rad) — ΔX, ΔY ve açı UCS eksenlerine göre verilir (AutoCAD MEASUREGEOM gibi).
 */
export function distanceInfo(a, b, rot = 0) {
  const wx = b[0] - a[0], wy = b[1] - a[1];
  const c = Math.cos(rot), s = Math.sin(rot);
  const dx = rot ? wx * c + wy * s : wx, dy = rot ? -wx * s + wy * c : wy;
  return { d: Math.hypot(wx, wy), dx, dy, angle: norm360(toDeg(Math.atan2(dy, dx))) };
}

/** Nokta dizisinin toplam uzunluğu (çoklu nokta) */
export function pathLength(pts, closed = false) {
  let s = 0;
  const n = pts.length;
  for (let i = 0; i < n - 1 + (closed && n > 2 ? 1 : 0); i++) { const p = pts[i], q = pts[(i + 1) % n]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return s;
}

/** Çokgen (nokta listesi) — {area (mutlak), signed, perimeter (kapalı)}.
 *  Ayakkabı bağı ilk köşeye göre (öteleme değişmez): büyük mutlak koordinatta (UTM) çarpım sadeleşme hatası olmaz. */
export function polygonInfo(pts) {
  let a = 0;
  const x0 = pts[0]?.[0] || 0, y0 = pts[0]?.[1] || 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += (p[0] - x0) * (q[1] - y0) - (q[0] - x0) * (p[1] - y0); }
  return { area: Math.abs(a / 2), signed: a / 2, perimeter: pathLength(pts, true) };
}

/** Tek bulge parçası: {length, segArea (kiriş–yay arası işaretli alan), radius, theta} */
export function bulgeSegment(p, q, b) {
  const c = Math.hypot(q.x - p.x, q.y - p.y);
  if (!b || Math.abs(b) < 1e-12 || c === 0) return { length: c, segArea: 0, radius: Infinity, theta: 0 };
  const th = 4 * Math.atan(b);
  const r = c / (2 * Math.sin(Math.abs(th) / 2));
  return { length: Math.abs(r * th), segArea: 0.5 * r * r * (th - Math.sin(th)), radius: r, theta: th };
}

/**
 * LWPOLYLINE / POLYLINE2D köşelerinden tam (yay dahil) alan ve uzunluk.
 * Açık polyline: alan kapatan kirişle hesaplanır, uzunluk (perimeter) kirişi içermez.
 */
export function bulgePolyInfo(vertices, closed) {
  const v = (vertices || []).filter((q) => !(q.flag & 16));
  const n = v.length;
  if (n < 2) return { area: 0, signed: 0, perimeter: 0 };
  let a2 = 0, seg = 0, len = 0;
  const x0 = v[0].x, y0 = v[0].y; // ilk köşeye göre (öteleme değişmez; büyük koordinatta hassas)
  for (let i = 0; i < n; i++) {
    const p = v[i], q = v[(i + 1) % n];
    a2 += (p.x - x0) * (q.y - y0) - (q.x - x0) * (p.y - y0);
    const last = i === n - 1;
    if (last && !closed) continue; // kapatan kiriş: alana düz, uzunluğa katılmaz
    const s = bulgeSegment(p, q, p.bulge || 0);
    seg += s.segArea; len += s.length;
  }
  const signed = a2 / 2 + seg;
  return { area: Math.abs(signed), signed, perimeter: len };
}

/** Elips yayı uzunluğu (Simpson, parametre t0→t1) */
export function ellipseArcLength(a, b, t0, t1, steps = 2048) {
  let sw = t1 - t0;
  const n = Math.max(16, Math.ceil((Math.abs(sw) / TAU) * steps) * 2);
  const f = (t) => Math.sqrt((a * Math.sin(t)) ** 2 + (b * Math.cos(t)) ** 2);
  const h = sw / n;
  let s = f(t0) + f(t1);
  for (let i = 1; i < n; i++) s += f(t0 + i * h) * (i % 2 ? 4 : 2);
  return Math.abs((s * h) / 3);
}

/**
 * Polyline'ın p noktasına en yakın parçası (OCS z=−1 aynalı polyline'larda x işareti düzeltilir):
 * düz parça → {kind:'line', i, a:[x,y], b:[x,y]} ; yay parçası → {kind:'arc', i, a, b, center:[x,y], r, theta}
 */
export function polySegmentAt(e, p) {
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  const v = (e.vertices || []).filter((q) => !(q.flag & 16)).map((q) => ({ x: q.x * f, y: q.y, bulge: (q.bulge || 0) * f }));
  const closed = (e.flag & 1) === 1;
  let best = null, bd = Infinity;
  for (let i = 0; i < v.length - (closed ? 0 : 1); i++) {
    const a = v[i], b = v[(i + 1) % v.length];
    const s = bulgeSegment(a, b, a.bulge);
    let d, seg;
    if (!Number.isFinite(s.radius)) {
      const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
      if (!L) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / L));
      d = Math.hypot(p[0] - (a.x + t * dx), p[1] - (a.y + t * dy));
      seg = { kind: 'line', i, a: [a.x, a.y], b: [b.x, b.y] };
    } else {
      const c = arcCenter(a, b, a.bulge);
      // yay kapsamı içindeyse çembere uzaklık, değilse en yakın uca uzaklık
      const a0 = Math.atan2(a.y - c.y, a.x - c.x);
      let rel = Math.atan2(p[1] - c.y, p[0] - c.x) - a0;
      rel = s.theta > 0 ? ((rel % TAU) + TAU) % TAU : -((((-rel) % TAU) + TAU) % TAU);
      d = Math.abs(rel) <= Math.abs(s.theta) ? Math.abs(Math.hypot(p[0] - c.x, p[1] - c.y) - Math.abs(s.radius))
        : Math.min(Math.hypot(p[0] - a.x, p[1] - a.y), Math.hypot(p[0] - b.x, p[1] - b.y));
      seg = { kind: 'arc', i, a: [a.x, a.y], b: [b.x, b.y], center: [c.x, c.y], r: Math.abs(s.radius), theta: s.theta };
    }
    if (d < bd) { bd = d; best = seg; }
  }
  return best;
}

/** Bulge parçasının merkezi */
export function arcCenter(p, q, b) {
  const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, c = Math.hypot(dx, dy);
  const r = c / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
  return { x: (p.x + q.x) / 2 - (h * dy) / c, y: (p.y + q.y) / 2 + (h * dx) / c };
}

const ocs = (e) => (e.extrusionDirection?.z < -0.5 ? -1 : 1);

/** YARIÇAP: daire, yay veya polyline yay parçası → {r, d, center} ; düz parça/desteklenmeyen → null */
export function radiusInfo(e, p = [0, 0]) {
  if (!e) return null;
  if (e.type === 'CIRCLE' || e.type === 'ARC') return { r: e.radius, d: 2 * e.radius, center: [e.center.x * ocs(e), e.center.y], kind: e.type };
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    const s = polySegmentAt(e, p);
    if (s?.kind !== 'arc') return null;
    return { r: s.r, d: 2 * s.r, center: s.center, kind: 'POLYLINE', segment: s.i };
  }
  return null;
}

/** Yayın kapsadığı açı (derece, 0–360) */
export function arcAngle(e) {
  let sw = (e.endAngle - e.startAngle) % TAU;
  if (sw <= 1e-12) sw += TAU;
  return toDeg(sw);
}

/** Köşe v'de p1 ve p2 ışınları arasındaki açı (0–180°) */
export function angleAtVertex(v, p1, p2) {
  const ax = p1[0] - v[0], ay = p1[1] - v[1], bx = p2[0] - v[0], by = p2[1] - v[1];
  if (!(Math.hypot(ax, ay) > 0 && Math.hypot(bx, by) > 0)) return null;
  return Math.abs(toDeg(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)));
}

/**
 * İki doğru arasındaki açı (0–180°): doğruların kesişiminden, seçim noktalarının bulunduğu yöne giden ışınlar arası.
 * l = [[x1,y1],[x2,y2]], pick = seçim noktası. Paralel doğrular → {parallel:true, angle:0}
 */
export function angleBetweenLines(l1, pick1, l2, pick2) {
  const [a, b] = l1, [c, d] = l2;
  const d1 = [b[0] - a[0], b[1] - a[1]], d2 = [d[0] - c[0], d[1] - c[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  const L1 = Math.hypot(...d1), L2 = Math.hypot(...d2);
  if (!(L1 > 0 && L2 > 0)) return null;
  if (Math.abs(den) <= 1e-12 * L1 * L2) return { angle: 0, parallel: true, vertex: null };
  const t = ((c[0] - a[0]) * d2[1] - (c[1] - a[1]) * d2[0]) / den;
  const X = [a[0] + d1[0] * t, a[1] + d1[1] * t];
  const dir = (d, pk) => { const s = (pk[0] - X[0]) * d[0] + (pk[1] - X[1]) * d[1]; return s >= 0 ? d : [-d[0], -d[1]]; };
  const r1 = dir(d1, pick1), r2 = dir(d2, pick2);
  return { angle: angleAtVertex(X, [X[0] + r1[0], X[1] + r1[1]], [X[0] + r2[0], X[1] + r2[1]]), parallel: false, vertex: X, rays: [r1, r2] };
}

/** Nesnenin seçim noktasına en yakın doğru parçası (LINE veya polyline düz parçası) → [[x,y],[x,y]] | null */
export function lineSegmentAt(e, p) {
  if (e.type === 'LINE') return [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]];
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') { const s = polySegmentAt(e, p); return s?.kind === 'line' ? [s.a, s.b] : null; }
  return null;
}

/**
 * Nesne alanı ve çevresi: {area, perimeter, kind, exact, closed}
 * CIRCLE, ARC (kirişle kapalı), ELLIPSE (tam/yay), LWPOLYLINE/POLYLINE2D (bulge tam), HATCH (iç adalar düşülür),
 * SPLINE çizim çokgeninden (exact:false). Diğer türler (INSERT, yazı, ölçü, SOLID…) alan taşımaz → null
 * (AutoCAD AREA/MEASUREGEOM "Nesne" seçeneği de blok, yazı ve ölçü için alan vermez).
 * closed=false: açık nesne — alan uçları birleştiren kirişle, perimeter yalnız nesne boyu (kiriş hariç).
 */
export function entityAreaInfo(e, blocks = new Map()) {
  if (!e) return null;
  switch (e.type) {
    case 'CIRCLE': return { area: Math.PI * e.radius ** 2, perimeter: TAU * e.radius, kind: t('Daire'), exact: true, closed: true };
    case 'ARC': {
      const sw = (arcAngle(e) * Math.PI) / 180, r = e.radius;
      // yay + kiriş: daire kesmesi alanı ½r²(θ − sin θ)
      return { area: 0.5 * r * r * (sw - Math.sin(sw)), perimeter: r * sw, kind: t('Yay (kirişle kapalı)'), exact: true, closed: false };
    }
    case 'ELLIPSE': {
      const a = Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y), b = a * e.axisRatio;
      let t0 = e.startAngle || 0, t1 = e.endAngle ?? TAU;
      let sw = (t1 - t0) % TAU; if (sw <= 1e-12) sw += TAU;
      const full = Math.abs(sw - TAU) < 1e-9;
      if (full) return { area: Math.PI * a * b, perimeter: ellipseArcLength(a, b, 0, TAU), kind: t('Elips'), exact: true, closed: true };
      // yerel (eksen hizalı) koordinatta kiriş katkısı
      const x0 = a * Math.cos(t0), y0 = b * Math.sin(t0), x1 = a * Math.cos(t0 + sw), y1 = b * Math.sin(t0 + sw);
      return { area: Math.abs(0.5 * a * b * sw + 0.5 * (x1 * y0 - x0 * y1)), perimeter: ellipseArcLength(a, b, t0, t0 + sw), kind: t('Elips yayı (kirişle kapalı)'), exact: true, closed: false };
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const closed = (e.flag & 1) === 1;
      const r = bulgePolyInfo(e.vertices, closed);
      return { area: r.area, perimeter: r.perimeter, kind: closed ? t('Kapalı polyline') : t('Açık polyline (kirişle kapalı)'), exact: true, closed };
    }
    case 'HATCH': return hatchArea(e, blocks);
    case 'REGION': return regionAreaInfo(e); // yerel bölge (src/region.js): yaylar tam, delikler düşülmüş; ACIS bölgesi → null
    case 'SPLINE': {
      const prims = [];
      try { tess(e, { m: I, layer: null, color: null, blocks, depth: 0 }, prims); } catch { return null; }
      const pl = prims.find((p) => p.t === 'pl' && !p.point && p.pts.length >= 6);
      if (!pl) return null;
      const r = pl.pts;
      const pts = []; for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1]]);
      const n = pts.length, ends = n > 2 && Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) <= 1e-9 * (pathLength(pts) || 1);
      const closed = !!(pl.closed || (e.flag & 1) || ends);
      if (ends) pts.pop(); // tekrarlanan kapanış noktası
      return { area: polygonInfo(pts).area, perimeter: pathLength(pts, closed), kind: closed ? t('Kapalı spline') : t('Açık spline (kirişle kapalı)'), exact: false, closed };
    }
    default: return null;
  }
}

function hatchArea(e, blocks) {
  const prims = [];
  try { tess(e, { m: I, layer: null, color: null, blocks, depth: 0 }, prims); } catch { return null; }
  const fill = prims.find((p) => p.t === 'fill');
  if (!fill) return null;
  const rings = fill.rings;
  const paths = e.boundaryPaths || [];
  const exact = paths.length === rings.length && paths.every((bp) => bp.vertices);
  let area = 0, per = 0;
  rings.forEach((r, k) => {
    // iç içelik derinliği (çift-tek): çift → eklenir, tek → ada olarak düşülür
    let depth = 0;
    rings.forEach((o, j) => { if (j !== k && inRing(r[0], r[1], o)) depth++; });
    let A, Pm;
    if (exact) { const b = bulgePolyInfo(paths[k].vertices, true); A = b.area; Pm = b.perimeter; }
    else { const pts = []; for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1]]); const g = polygonInfo(pts); A = g.area; Pm = g.perimeter; }
    area += depth % 2 ? -A : A; per += Pm;
  });
  return { area: Math.abs(area), perimeter: per, kind: t('Tarama'), exact, closed: true };
}

function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Çizim birimi (INSUNITS) → m çarpanı (tanım gereği kesin değerler: 1 in = 25,4 mm, 1 ft = 0,3048 m) */
export const UNIT_TO_M = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000 };

/** Alanı m²'ye çevirir; birim bilinmiyorsa null */
export const toSquareMeters = (A, units) => (UNIT_TO_M[units] ? A * UNIT_TO_M[units] ** 2 : null);

/**
 * ALAN toplayıcı (AutoCAD AREA "Ekle/Çıkar"): her ölçüm toplam alana eklenir veya çıkarılır.
 * items: [{area, perimeter, sign: +1|-1, label}]
 */
export class AreaTotal {
  constructor() { this.items = []; this.total = 0; }
  add(area, perimeter, sign = 1, label = '') { const it = { area, perimeter, sign: sign < 0 ? -1 : 1, label }; this.items.push(it); this.total += it.sign * area; return it; }
  undo() { const it = this.items.pop(); if (it) this.total -= it.sign * it.area; return it; }
}

/**
 * Etkin alanın birimi (INSUNITS kodu): modelde çizim birimi; paftada kâğıt birimi mm'dir, çizim biriminden bağımsızdır
 * (inç / fit çizimde 100'den küçük kâğıt, ör. 17×11, inçtir: src/ext/reviewprint.js viewPdfJob ile aynı kural).
 */
export function spaceUnits(ed) {
  const d = ed.doc;
  if (!d?.isPaper) return d?.units;
  const l = ed.r?.layout?.limits, w = l ? Math.max(l[2] - l[0], l[3] - l[1]) : 0;
  return (d.units === 1 || d.units === 2) && w > 0 && w < 100 ? 1 : 4;
}

/**
 * Paftada noktaların tümü aynı pencerenin içindeyse modeldeki karşılığı: {k: model birimi / kâğıt birimi, units}; değilse null.
 * AutoCAD DIST, pencere içinde model nesnesine yakalanan noktalarda model uzunluğunu verir.
 */
export function viewportSpan(ed, pts) {
  if (!ed.doc?.isPaper || !pts?.length) return null;
  const vps = ed.r?.layout?.viewports || [];
  for (let i = vps.length - 1; i >= 0; i--) {
    const v = vps[i], c = v.viewportCenter, d = v.viewDirection, w = v.width / 2 * (1 + 1e-9), h = v.height / 2 * (1 + 1e-9);
    if (!c || !(v.height > 0) || !(v.viewHeight > 0) || !pts.every((p) => Math.abs(p[0] - c.x) <= w && Math.abs(p[1] - c.y) <= h)) continue;
    if (d && Math.hypot(d.x, d.y) > 1e-9 * Math.abs(d.z)) return null; // plan olmayan görünüş: kâğıttaki uzunluk ölçekli değildir
    return { k: v.viewHeight / v.height, units: ed.app?.doc?.units ?? ed.doc.units };
  }
  return null;
}
