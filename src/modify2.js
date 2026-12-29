// Ek düzenleme işlemleri: LENGTHEN, DIVIDE/MEASURE (yol boyunca noktalar), ALIGN, REVERSE, PEDIT, DONUT, LIST
import { isTiltedOcs, ocsMatrix, ocsInverse, ocsApply, planeCopy } from './ocs.js';
import { tameAngle } from './angle.js'; // Ü7
import { tess, I, mul, translate, rotate, scale } from './geometry.js';
import { normalizeOcs } from './document.js';
import { t } from './i18n.js';
import { alongPath } from './editgeom.js';
import { slopeText } from './measuregeom.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const norm = (a) => ((a % TAU) + TAU) % TAU;

/** Nesnenin yolu (polyline noktaları, dünya koordinatı) — LINE, ARC, CIRCLE, LWPOLYLINE, ELLIPSE, SPLINE */
export function pathOf(e, blocks = new Map()) {
  const prims = [];
  tess(e, { m: I, layer: null, color: null, blocks, depth: 0 }, prims);
  const p = prims.find((x) => x.t === 'pl' && x.pts.length >= 4);
  if (!p) return null;
  const pts = [];
  for (let i = 0; i < p.pts.length; i += 2) pts.push([p.pts[i], p.pts[i + 1]]);
  if (p.closed && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) pts.push([...pts[0]]);
  const a = pts[0], b = pts[pts.length - 1];
  const joined = (e.type === 'ELLIPSE' || e.type === 'SPLINE') && pts.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-9 * Math.max(1, Math.abs(a[0]), Math.abs(a[1])); // tam elips, kapalı spline
  const closed = !!p.closed || joined || (e.type === 'CIRCLE') || ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && (e.flag & 1) === 1);
  return { pts, closed };
}
export function pathLength(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; }

/** Yol üzerinde s uzaklığındaki nokta ve teğet açısı */
export function pointAt(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + L >= s - 1e-9 || i === pts.length - 1) {
      const u = L ? Math.max(0, Math.min(1, (s - acc) / L)) : 0;
      return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    acc += L;
  }
  return null;
}

/** ÖLÇÜYLE BÖL'ün üretebileceği en çok nokta */
export const MEASURE_MAX = 32767;

/**
 * DIVIDE: n eşit parçaya böler (açık yolda n−1, kapalı yolda n nokta);
 * MEASURE: başlangıçtan (from: 'start'|'end') her d mesafede nokta.
 */
export function divideMeasure(e, { n = null, d = null, fromEnd = false, from = null, blocks } = {}) { // from: seçim noktası (açık nesnede yakın uçtan başlanır)
  let P = alongPath(e);
  if (!P) {
    const Q = pathOf(e, blocks); // eğik düzlem vb.: çizilen yol
    if (!Q) return null;
    P = { L: pathLength(Q.pts), closed: Q.closed, at: (s) => pointAt(Q.pts, s) };
  }
  const { L } = P, eps = 1e-9 * Math.max(1, L);
  if (from && !P.closed) { const a = P.at(0), b = P.at(L); fromEnd = Math.hypot(b.x - from[0], b.y - from[1]) < Math.hypot(a.x - from[0], a.y - from[1]); }
  const at = (s) => { if (!fromEnd) return P.at(s); const q = P.at(L - s); return q && { ...q, angle: Math.atan2(-Math.sin(q.angle), -Math.cos(q.angle)) }; };
  const out = [];
  if (n != null) {
    const k = Math.max(2, Math.round(n));
    for (let i = P.closed ? 0 : 1; i < k; i++) out.push(at((L * i) / k));
  } else if (d > 0) {
    if (L / d > MEASURE_MAX) return { points: [], length: L, tooMany: true }; // çok küçük aralık belleği tüketirdi
    for (let i = 1; P.closed ? i * d < L - eps : i * d <= L + eps; i++) out.push(at(Math.min(i * d, L)));
  }
  return { points: out.filter(Boolean), length: L };
}

/**
 * LENGTHEN: LINE, ARC, açık LWPOLYLINE (uç parça doğru ise). Seçim noktasına yakın uç değişir.
 * mode: 'DE' (fark, ± uzunluk ya da ARC için açı 'A' değil), 'P' (yüzde), 'T' (toplam)
 */
export function lengthenEntity(e0, mode, value, px, py) {
  if (isTiltedOcs(e0)) { // eğik düzlem: uzunluk ve seçim ucu nesnenin düzleminde
    const V = ocsInverse(ocsMatrix(e0)), r = V && lengthenEntity(planeCopy(e0), mode, value, ...ocsApply(V, [px, py]));
    return r && { ...r, extrusionDirection: { ...e0.extrusionDirection } };
  }
  const e = clone(e0); normalizeOcs(e);
  const target = (L) => (mode === 'DE' ? L + value : mode === 'P' ? (L * value) / 100 : value);
  if (e.type === 'LINE') {
    const s = e.startPoint, t = e.endPoint, L = Math.hypot(t.x - s.x, t.y - s.y);
    const nl = target(L); if (!(nl > 1e-9) || !L) return null;
    const atEnd = Math.hypot(px - t.x, py - t.y) <= Math.hypot(px - s.x, py - s.y);
    const [A, B] = atEnd ? [s, t] : [t, s];
    const ux = (B.x - A.x) / L, uy = (B.y - A.y) / L;
    B.x = A.x + ux * nl; B.y = A.y + uy * nl;
    return e;
  }
  if (e.type === 'ARC') {
    let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= 1e-12) sw += TAU;
    const L = sw * e.radius, nl = target(L);
    if (!(nl > 1e-9) || nl / e.radius >= TAU) return null;
    const c = e.center;
    const pe = [c.x + e.radius * Math.cos(e.endAngle), c.y + e.radius * Math.sin(e.endAngle)], ps = [c.x + e.radius * Math.cos(e.startAngle), c.y + e.radius * Math.sin(e.startAngle)];
    const nsw = nl / e.radius;
    if (Math.hypot(px - pe[0], py - pe[1]) <= Math.hypot(px - ps[0], py - ps[1])) e.endAngle = norm(e.startAngle + nsw); else e.startAngle = norm(e.endAngle - nsw);
    return e;
  }
  if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && !(e.flag & 1) && e.vertices?.length >= 2) {
    const v = e.vertices, n = v.length;
    const atEnd = Math.hypot(px - v[n - 1].x, py - v[n - 1].y) <= Math.hypot(px - v[0].x, py - v[0].y);
    const [A, B] = atEnd ? [v[n - 2], v[n - 1]] : [v[1], v[0]];
    if (Math.abs((atEnd ? v[n - 2] : v[0]).bulge || 0) > 1e-12) return null; // uç parça yay
    const P = pathOf(e); const Ltot = pathLength(P.pts);
    const seg = Math.hypot(B.x - A.x, B.y - A.y); if (!seg) return null;
    const nl = target(Ltot); const nseg = seg + (nl - Ltot);
    if (!(nseg > 1e-9)) return null;
    B.x = A.x + ((B.x - A.x) / seg) * nseg; B.y = A.y + ((B.y - A.y) / seg) * nseg;
    return e;
  }
  return null;
}

/** ALIGN: kaynak s1→hedef d1, s1-s2 doğrultusu d1-d2 doğrultusuna; doScale ise |d1d2|/|s1s2| ölçek */
export function alignMatrix(s1, d1, s2 = null, d2 = null, doScale = false) {
  if (!s2 || !d2) return translate(d1[0] - s1[0], d1[1] - s1[1]);
  const a = Math.atan2(d2[1] - d1[1], d2[0] - d1[0]) - Math.atan2(s2[1] - s1[1], s2[0] - s1[0]);
  const k = doScale ? Math.hypot(d2[0] - d1[0], d2[1] - d1[1]) / (Math.hypot(s2[0] - s1[0], s2[1] - s1[1]) || 1) : 1;
  return mul(translate(d1[0], d1[1]), mul(rotate(a), mul(scale(k, k), translate(-s1[0], -s1[1]))));
}

/** Oda sınırı ters çevrilince duvar başına ρ aynı duvarda kalır. Numara kiriş sırasıdır: yaylı kenar flattenLoop gibi en çok 10°'lik kirişlere bölünür */
function reverseWalls(wr, verts) {
  const n = verts.map((v) => Math.max(1, Math.ceil(Math.abs(4 * Math.atan(v.bulge || 0)) / (10 * (Math.PI / 180)))));
  const N = n.reduce((a, b) => a + b, 0), last = N - n.at(-1);
  return Object.fromEntries(Object.entries(wr).map(([k, v]) => [+k < N ? (last - 1 - k + N) % N : k, v]));
}

/** REVERSE: LINE, LWPOLYLINE (yay işaretleri dahil), SPLINE, POLYLINE3D */
export function reverseEntity(e0) {
  const e = clone(e0);
  if (e.type === 'LINE') { [e.startPoint, e.endPoint] = [e.endPoint, e.startPoint]; return e; }
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    const closed = (e.flag & 1) === 1;
    // i. köşenin parçası (yay, genişlikler) ters sırada özgün (n−2−i) parçadır; kapalıda kayma
    const rev = (v) => {
      const n = v.length;
      return v.map((_, i) => {
        const q = { ...v[n - 1 - i], bulge: 0 };
        delete q.startWidth; delete q.endWidth;
        if (q._tan != null) q._tan += Math.PI; // köşe teğeti (PEDIT) yönle birlikte döner
        if (q.flag & 2 && q.tangentDirection != null) q.tangentDirection += Math.PI; // dosyadaki uydurma teğeti de
        if (!closed && i === n - 1) return q;
        const o = v[(n - 2 - i + n) % n];
        q.bulge = -(o.bulge || 0);
        if (o.startWidth || o.endWidth) { q.startWidth = o.endWidth || 0; q.endWidth = o.startWidth || 0; }
        return q;
      });
    };
    const all = e.vertices || []; // spline çerçevesi (16) eğri köşelerinden ayrı bir dizidir
    if (closed && e._room?.wr) e._room.wr = reverseWalls(e._room.wr, all);
    e.vertices = [...rev(all.filter((q) => !(q.flag & 16))), ...rev(all.filter((q) => q.flag & 16))];
    return e;
  }
  if (e.type === 'SPLINE') {
    if (e.controlPoints?.length) {
      e.controlPoints = [...e.controlPoints].reverse();
      if (e.weights?.length) e.weights = [...e.weights].reverse();
      if (e.knots?.length) { const k = e.knots, a = k[0], b = k[k.length - 1]; e.knots = [...k].reverse().map((x) => a + b - x); }
    }
    if (e.fitPoints?.length) e.fitPoints = [...e.fitPoints].reverse();
    const neg = (v) => v && { x: -v.x, y: -v.y, z: -(v.z || 0) }, a = neg(e.endTangent), b = neg(e.startTangent); // Ü3.4: uç teğetleri yer ve yön değiştirir
    if (a || b) { delete e.startTangent; delete e.endTangent; if (a) e.startTangent = a; if (b) e.endTangent = b; }
    return e;
  }
  if (e.type === 'POLYLINE3D') { e.vertices = [...(e.vertices || [])].reverse(); return e; }
  return null;
}

/** DONUT: iç/dış çap, merkez → kalın kapalı LWPOLYLINE (iki yarım daire) */
export function donut(cx, cy, din, dout, props = {}) {
  const r = (din + dout) / 4, w = (dout - din) / 2;
  return { type: 'LWPOLYLINE', ...props, flag: 1, constantWidth: w, vertices: [{ x: cx - r, y: cy, bulge: 1 }, { x: cx + r, y: cy, bulge: 1 }] };
}

/** LIST: nesne bilgisi satırları */
export function entityInfo(e, f = (v) => (+v).toFixed(3), { ang = f, dir = f, area = f, num = f, txt = (s) => s } = {}) {
  const L = [t('{type}  katman: {layer}', { type: e.type, layer: e.layer || '0' }) + (e.colorIndex != null && e.colorIndex !== 256 ? '  ' + t('renk: {c}', { c: e.colorIndex }) : '') + (e.lineType ? '  ' + t('çizgi tipi: {lt}', { lt: e.lineType }) : '')];
  const P = (p) => `${f(p.x)}, ${f(p.y)}`;
  switch (e.type) {
    case 'LINE': { const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y; L.push(t('başlangıç {a}   bitiş {b}', { a: P(e.startPoint), b: P(e.endPoint) }), t('uzunluk {len}   açı {ang}°   ΔX {dx}   ΔY {dy}', { len: f(Math.hypot(dx, dy)), ang: dir((norm(Math.atan2(dy, dx)) * 180) / Math.PI), dx: f(dx), dy: f(dy) })); const dz = (e.endPoint.z || 0) - (e.startPoint.z || 0); if (dz) L.push(slopeText(dz, Math.hypot(dx, dy, dz), f)); break; }
    case 'CIRCLE': L.push(t('merkez {c}   yarıçap {r}   çevre {per}   alan {area}', { c: P(e.center), r: f(e.radius), per: f(TAU * e.radius), area: area(Math.PI * e.radius ** 2) })); break;
    case 'ARC': { let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= 0) sw += TAU; L.push(t('merkez {c}   yarıçap {r}   başlangıç açısı {a0}°   bitiş {a1}°', { c: P(e.center), r: f(e.radius), a0: dir((e.startAngle * 180) / Math.PI), a1: dir((e.endAngle * 180) / Math.PI) }), t('yay uzunluğu {len}   merkez açı {ang}°', { len: f(sw * e.radius), ang: ang((sw * 180) / Math.PI) })); break; }
    case 'LWPOLYLINE': case 'POLYLINE2D': case 'SPLINE': case 'ELLIPSE': {
      const p = pathOf(e);
      if (p) {
        let A = 0; if (p.closed) for (let i = 0; i + 1 < p.pts.length; i++) A += (p.pts[i][0] - p.pts[0][0]) * (p.pts[i + 1][1] - p.pts[0][1]) - (p.pts[i + 1][0] - p.pts[0][0]) * (p.pts[i][1] - p.pts[0][1]);
        L.push((p.closed ? t('kapalı   uzunluk/çevre {len}', { len: f(pathLength(p.pts)) }) + '   ' + t('alan {area}', { area: area(Math.abs(A) / 2) }) : t('açık   uzunluk/çevre {len}', { len: f(pathLength(p.pts)) })) + (e.vertices ? '   ' + t('{n} köşe', { n: e.vertices.length }) : ''));
      }
      break;
    }
    case 'TEXT': case 'MTEXT': L.push(t('yazı "{text}"   yükseklik {h}   konum {p}', { text: (e.text || '').slice(0, 80), h: f(e.textHeight || 0), p: P(e.startPoint || e.insertionPoint) })); break;
    case 'INSERT': L.push(t('blok {name}   ekleme {p}   ölçek {sx} × {sy}   dönüş {rot}°', { name: e.name, p: P(e.insertionPoint), sx: num(e.xScale ?? 1), sy: num(e.yScale ?? 1), rot: dir(((e.rotation || 0) * 180) / Math.PI) })); for (const a of e.attribs || []) L.push(`  ${a.tag} = ${typeof a.text === 'object' ? a.text.text : a.text}`); break;
    default: break;
  }
  return L.map(txt);
}
