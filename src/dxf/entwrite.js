// DXF 2004 yazıcısının (src/dxf2004.js) seyrek kullanılan varlık alanları: eğik normal, eğri uydurmalı POLYLINE, SPLINE teğetleri,
// MTEXT dolgusu, taramanın kenar tipli sınırları ve sınır nesnesi bağı. Saf modül; w: {out (Pairs), common, HP, H, dwg}.
import { isTilted } from '../ocs.js';
import { normHandle } from '../dxfident.js';
import { tess, I, primsBBox } from '../geometry.js';
import { nearestAci } from '../colors.js';

const R2D = 180 / Math.PI;

/** Normal (210/220/230): yalnız +Z'den farklıysa */
export function writeNormal(out, z) {
  if (!z) return;
  if (isTilted(z)) { out.f(210, z.x); out.f(220, z.y); out.f(230, z.z); } else if (z.z < -0.5) { out.f(210, 0); out.f(220, 0); out.f(230, -1); }
}

/** POLYLINE + VERTEX… + SEQEND (3B polyline ve eski türde / uydurmalı 2B polyline: LWPOLYLINE köşe tutamacı, verisi ve uydurma çerçevesi taşıyamaz). Köşeler özgün tutamaç ve verileriyle. attrib: writePassAttrib */
export function writePolyline(e, owner, w, attrib) {
  const { out, common } = w, d3 = e.type === 'POLYLINE3D', V = e.vertices || [];
  const sub = (o) => Object.assign(Object.create(e), { handle: undefined }, o);
  const ph = common('POLYLINE', e, owner, d3 ? 'AcDb3dPolyline' : 'AcDb2dPolyline');
  out.i(66, 1); out.f(10, 0); out.f(20, 0); out.f(30, d3 ? 0 : e.elevation || 0);
  if (!d3 && e.thickness) out.f(39, e.thickness);
  const fr = V.some((q) => q.flag & 16); // çerçeve köşesi kalmadıysa (düzenlendi) spline uydurması da kalmaz
  out.i(70, (d3 ? 8 : 0) | (e.flag & 1) | (e.flag & (d3 ? 4 : 6) && (fr || e.flag & 2) ? e.flag & (d3 ? 4 : 6) : 0) | (e.flag & 128));
  if (!d3 && e.startWidth) out.f(40, e.startWidth);
  if (!d3 && e.endWidth) out.f(41, e.endWidth);
  if (e.smoothType && fr) out.i(75, e.smoothType);
  if (!d3) writeNormal(out, e.extrusionDirection);
  for (const q of V) {
    const a0 = out.a.length, o = sub({ handle: q.handle });
    common('VERTEX', o, ph, 'AcDbVertex');
    out.raw(100, d3 ? 'AcDb3dPolylineVertex' : 'AcDb2dVertex');
    out.pt(10, d3 ? q : { x: q.x, y: q.y, z: e.elevation || 0 });
    if (!d3) { if (q.startWidth) out.f(40, q.startWidth); if (q.endWidth) out.f(41, q.endWidth); if (q.bulge) out.f(42, q.bulge); }
    out.i(70, (d3 ? 32 : 0) | ((q.flag || 0) & (d3 ? 24 : 27)));
    if (!d3 && q.flag & 2 && q.tangentDirection) out.f(50, q.tangentDirection * R2D);
    if (q._pass) attrib(q, a0);
  }
  const a0 = out.a.length;
  common('SEQEND', sub({ handle: e._seq?.handle }), ph);
  if (e._seq?._pass) attrib(e._seq, a0);
}

const flatZ = (list) => list.every((p) => Math.abs((p.z || 0) - (list[0].z || 0)) < 1e-9);
const hasDir = (v) => v && (v.x || v.y || v.z);

/** SPLINE gövdesi (AcDbSpline'dan sonra). uniform: düğüm dizisi yoksa üretici */
export function writeSpline(e, out, uniform) {
  const cps = e.controlPoints || [], fps = e.fitPoints || [], deg = e.degree || 3;
  const planar = flatZ([...cps, ...fps]); // 3B eğri: düzlemsel bayrağı ve normal yazılmaz (yanlış normal AutoCAD'de uyarı verir)
  if (planar) { out.f(210, 0); out.f(220, 0); out.f(230, 1); }
  const rational = e.weights?.length === cps.length && e.weights.some((w) => w !== 1);
  out.i(70, (planar ? 8 : 0) | (e.flag & 3) | (rational ? 4 : 0));
  out.i(71, deg);
  const knots = cps.length >= 2 ? (e.knots?.length === cps.length + deg + 1 ? e.knots : uniform(cps.length, deg)) : [];
  out.i(72, knots.length); out.i(73, cps.length); out.i(74, fps.length);
  out.f(42, e.knotTolerance || 1e-10); out.f(43, e.controlTolerance || 1e-10); out.f(44, e.fitTolerance || 1e-10);
  if (fps.length && hasDir(e.startTangent)) out.pt(12, e.startTangent);
  if (fps.length && hasDir(e.endTangent)) out.pt(13, e.endTangent);
  for (const k of knots) out.f(40, k);
  if (rational) for (const w of e.weights) out.f(41, w);
  for (const p of cps) out.pt(10, p);
  for (const p of fps) out.pt(11, p);
}

/** MTEXT arka plan dolgusu (90/63/421/45/441; 90 & 2: çizim penceresi rengi): R2004 (2005) ve sonrası */
export function writeMTextFill(e, out) {
  const f = e.backgroundFill | 0;
  if (!(f & 19)) return; // 16: yalnız çerçeve
  out.i(90, f);
  const c = e.backgroundFillColor; // ACI 1–255 ya da RGB (0–255 arası RGB 0x1000000 işaretli: entextra.js); gerçek renk 421 (420 varlığın kendi rengi)
  if (c > 255) { out.i(63, nearestAci('#' + (c & 0xffffff).toString(16).padStart(6, '0'))); out.i(421, c & 0xffffff); } else out.i(63, c >= 0 ? c : 256);
  out.f(45, e.fillBoxScale > 0 ? e.fillBoxScale : 1.5);
  out.i(441, e.backgroundFillTransparency || 0);
}

const TAU = Math.PI * 2;
/** Yay kenarının açıları (derece): başlangıç [0, 360), bitiş > başlangıç; tam tur 360 */
function sweep(a0, a1) {
  let s = a0 % TAU; if (s < -1e-12) s += TAU; if (s < 0) s = 0;
  let d = (a1 - a0) % TAU; if (d <= 1e-9) d += TAU;
  return [s * R2D, (s + d) * R2D];
}

/** Kenar tipli sınır yolu birebir yazılabiliyorsa yazar (92 … kenarlar) → true; değilse hiçbir şey yazmaz → false */
export function writeEdges(bp, out) {
  const E = bp.edges || [], ok = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  if (!E.length) return false;
  for (const d of E) {
    if (d.type === 1) { if (!ok(d.start) || !ok(d.end)) return false; } else if (d.type === 2) { if (!ok(d.center) || !(d.radius > 0)) return false; } else if (d.type === 3) { if (!ok(d.center) || !ok(d.end) || !Math.hypot(d.end.x, d.end.y)) return false; } else if (d.type === 4) {
      const n = d.controlPoints?.length;
      if (!(n >= 2) || d.knots?.length !== n + (d.degree || 3) + 1 || !d.controlPoints.every(ok)) return false;
      if (d.isRational && !d.controlPoints.every((p) => Number.isFinite(p.w ?? p.weight ?? p.z))) return false;
    } else return false;
  }
  out.i(92, (bp.boundaryPathTypeFlag || 1) & ~2); out.i(93, E.length);
  const P = (c, p) => { out.f(c, p.x); out.f(c + 10, p.y); };
  for (const d of E) {
    out.i(72, d.type);
    if (d.type === 1) { P(10, d.start); P(11, d.end); } else if (d.type === 2 || d.type === 3) {
      P(10, d.center);
      if (d.type === 2) out.f(40, d.radius); else { P(11, d.end); out.f(40, d.lengthOfMinorAxis / Math.hypot(d.end.x, d.end.y)); }
      const [a, b] = sweep(d.startAngle, d.endAngle);
      out.f(50, a); out.f(51, b); out.i(73, d.isCCW !== false ? 1 : 0);
    } else {
      out.i(94, d.degree || 3); out.i(73, d.isRational ? 1 : 0); out.i(74, d.isPeriodic ? 1 : 0); out.i(95, d.knots.length); out.i(96, d.controlPoints.length);
      for (const k of d.knots) out.f(40, k);
      for (const p of d.controlPoints) { P(10, p); if (d.isRational) out.f(42, p.w ?? p.weight ?? p.z); }
    }
  }
  return true;
}

/**
 * Taramanın kaynaktaki sınır nesnesi bağı (71 = 1, yol başına 330). Sınır nesnesi silindiyse ya da tarama ondan ayrı taşındıysa bağ
 * yazılmaz (AutoCAD de ayrı taşınan taramanın bağını kaldırır): her yol, bağlı nesnelerinin kapsadığı alanda olmalı.
 * ring(k): k. yolun halkası (WCS düz dizi)
 * @returns {string[][]|null} yol başına yazılan tutamaçlar
 */
export function hatchLinks(e, ring, w) {
  if (!Array.isArray(e._bh) || e._bh.length !== e.boundaryPaths.length) return null;
  const box = (pts) => { let b = null; for (const p of pts) for (let i = 0; i + 1 < p.length; i += 2) b = b ? [Math.min(b[0], p[i]), Math.min(b[1], p[i + 1]), Math.max(b[2], p[i]), Math.max(b[3], p[i + 1])] : [p[i], p[i + 1], p[i], p[i + 1]]; return b; };
  const out = [];
  for (let k = 0; k < e._bh.length; k++) {
    const list = [];
    let bb = null;
    for (const h of e._bh[k]) {
      const src = w.byHandle(h), n = src && w.HP.written(h);
      if (!n) return null;
      const prims = []; tess(src, { m: I, layer: null, color: null, blocks: w.blocks, depth: 0 }, prims);
      const b = primsBBox(prims);
      if (!b) return null;
      bb = bb ? [Math.min(bb[0], b[0]), Math.min(bb[1], b[1]), Math.max(bb[2], b[2]), Math.max(bb[3], b[3])] : [...b];
      list.push(normHandle(n));
    }
    if (bb) { const r = box([ring(k)]), tol = 1e-3 * (1 + bb[2] - bb[0] + bb[3] - bb[1]); if (!r || r[0] < bb[0] - tol || r[1] < bb[1] - tol || r[2] > bb[2] + tol || r[3] > bb[3] + tol) return null; }
    out.push(list);
  }
  return out;
}

/** Sınır nesnelerinin kayıtlarına tarama reaktörü (102 {ACAD_REACTORS): AutoCAD ilişkili taramayı bununla günceller */
export function addReactors(a, map) {
  if (!map.size) return a;
  const o = [];
  for (let i = 0; i < a.length; i++) {
    o.push(a[i]);
    if (a[i][0] !== 0 || a[i + 1]?.[0] !== 5) continue;
    const l = map.get(a[i + 1][1]);
    if (l) { o.push(a[++i], [102, '{ACAD_REACTORS'], ...l.map((h) => [330, h]), [102, '}']); }
  }
  return o;
}
