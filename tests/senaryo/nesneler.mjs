// Düzenleme senaryoları için ortak yardımcılar: tohumlu rastgele sayı, her varlık türünden üretici, ilkel karşılaştırma.
import { textWidth } from '../../src/geometry.js';
import { makeWipeout } from '../../src/wipeout.js';

export const D = Math.PI / 180, TAU = Math.PI * 2;
/** mulberry32: aynı tohum aynı senaryo */
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  f.real = (lo, hi) => lo + (hi - lo) * f();
  f.int = (lo, hi) => Math.floor(f.real(lo, hi + 1));
  f.pick = (l) => l[Math.floor(f() * l.length)];
  f.chance = (p) => f() < p;
  return f;
}
const B = (x = {}) => ({ layer: '0', colorIndex: 256, ...x });
const P = (x, y, z = 0) => ({ x, y, z });
const poly = (pts, closed, x) => ({ type: 'LWPOLYLINE', ...B(), flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([a, b, bulge = 0, w0, w1]) => ({ x: a, y: b, bulge, ...(w0 != null ? { startWidth: w0, endWidth: w1 } : {}) })), ...x });
const nor = { extrusionDirection: P(0, 0, -1) };

/** Tür adı → (x, y) çevresinde ~20 birimlik örnek */
export const ENT = {
  line: (x, y) => ({ type: 'LINE', ...B(), startPoint: P(x, y), endPoint: P(x + 20, y + 7) }),
  lineZero: (x, y) => ({ type: 'LINE', ...B(), startPoint: P(x, y), endPoint: P(x, y) }),
  arc: (x, y) => ({ type: 'ARC', ...B(), center: P(x, y), radius: 9, startAngle: 20 * D, endAngle: 140 * D }),
  arcOver: (x, y) => ({ type: 'ARC', ...B(), center: P(x, y), radius: 9, startAngle: 300 * D, endAngle: 30 * D }),
  arcDown: (x, y) => ({ type: 'ARC', ...B(nor), center: P(-x, y), radius: 9, startAngle: 20 * D, endAngle: 140 * D }),
  circle: (x, y) => ({ type: 'CIRCLE', ...B(), center: P(x, y), radius: 8 }),
  circleDown: (x, y) => ({ type: 'CIRCLE', ...B(nor), center: P(-x, y), radius: 8 }),
  ellipse: (x, y) => ({ type: 'ELLIPSE', ...B(), center: P(x, y), majorAxisEndPoint: P(10, 4), axisRatio: 0.4, startAngle: 0, endAngle: TAU }),
  earc: (x, y) => ({ type: 'ELLIPSE', ...B(), center: P(x, y), majorAxisEndPoint: P(10, 4), axisRatio: 0.4, startAngle: 0.3, endAngle: 2.9 }),
  earcDown: (x, y) => ({ type: 'ELLIPSE', ...B(nor), center: P(x, y), majorAxisEndPoint: P(10, 4), axisRatio: 0.4, startAngle: 0.3, endAngle: 2.9 }),
  pline: (x, y) => poly([[x, y], [x + 20, y], [x + 20, y + 10], [x + 5, y + 14]], false),
  plineClosed: (x, y) => poly([[x, y], [x + 20, y], [x + 20, y + 10], [x, y + 10]], true),
  plineArc: (x, y) => poly([[x, y, 0.4], [x + 20, y, 0], [x + 20, y + 10, -0.7], [x + 5, y + 14]], false),
  plineArcClosed: (x, y) => poly([[x, y, 0.4], [x + 20, y, 0], [x + 20, y + 10, -0.3], [x + 5, y + 14]], true),
  plineWide: (x, y) => poly([[x, y], [x + 20, y], [x + 20, y + 10]], false, { constantWidth: 1.5 }),
  plineTaper: (x, y) => poly([[x, y, 0, 0, 2], [x + 20, y, 0.5, 2, 1], [x + 20, y + 10, 0, 1, 0], [x, y + 9, 0, 0, 0]], false),
  plineDown: (x, y) => poly([[-x, y, 0.4], [-x + 20, y, 0], [-x + 20, y + 10, 0]], false, nor),
  plineZero: (x, y) => poly([[x, y], [x, y], [x + 10, y], [x + 10, y], [x + 10, y + 8]], false),
  plineDot: (x, y) => poly([[x, y], [x, y]], false),
  poly2d: (x, y) => ({ ...poly([[x, y, 0.3], [x + 15, y], [x + 15, y + 9]], false), type: 'POLYLINE2D' }),
  poly3d: (x, y) => ({ type: 'POLYLINE3D', ...B(), flag: 8, vertices: [P(x, y, 0), P(x + 10, y, 5), P(x + 10, y + 10, 9)] }),
  spline: (x, y) => ({ type: 'SPLINE', ...B(), flag: 8, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: [P(x, y), P(x + 6, y + 14), P(x + 14, y + 14), P(x + 20, y)], weights: [1, 1, 1, 1], fitPoints: [] }),
  splineFit: (x, y) => ({ type: 'SPLINE', ...B(), flag: 8, degree: 3, knots: [], controlPoints: [], fitPoints: [P(x, y), P(x + 6, y + 8), P(x + 14, y - 3), P(x + 20, y)] }),
  point: (x, y) => ({ type: 'POINT', ...B(), position: P(x, y) }),
  text: (x, y) => ({ type: 'TEXT', ...B(), text: 'L1-7', startPoint: P(x, y), endPoint: P(0, 0), textHeight: 2.5, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' }),
  textRot: (x, y) => ({ type: 'TEXT', ...B(), text: 'PANO', startPoint: P(x, y), endPoint: P(0, 0), textHeight: 3, rotation: 50 * D, xScale: 0.8, halign: 0, valign: 0, styleName: 'Standard' }),
  textMC: (x, y) => ({ type: 'TEXT', ...B(), text: 'ORTA', startPoint: P(x - 4, y - 1), endPoint: P(x, y), textHeight: 2.5, rotation: 0.2, xScale: 1, halign: 1, valign: 2, styleName: 'Standard' }),
  textTR: (x, y) => ({ type: 'TEXT', ...B(), text: 'SAG', startPoint: P(x - 6, y - 2), endPoint: P(x, y), textHeight: 2.5, rotation: 0, xScale: 1, halign: 2, valign: 3, styleName: 'Standard' }),
  textFit: (x, y) => ({ type: 'TEXT', ...B(), text: 'SIGDIR', startPoint: P(x, y), endPoint: P(x + 18, y + 2), textHeight: 2.5, rotation: Math.atan2(2, 18), xScale: 1, halign: 5, valign: 0, styleName: 'Standard' }),
  textAligned: (x, y) => ({ type: 'TEXT', ...B(), text: 'HIZALI', startPoint: P(x, y), endPoint: P(x + 18, y), textHeight: 2.5, rotation: 0, xScale: 1, halign: 3, valign: 0, styleName: 'Standard' }),
  textBack: (x, y) => ({ type: 'TEXT', ...B(), text: 'TERS', startPoint: P(x, y), endPoint: P(0, 0), textHeight: 2.5, rotation: 0.3, xScale: 1, halign: 0, valign: 0, generationFlag: 2, styleName: 'Standard' }),
  textUp: (x, y) => ({ type: 'TEXT', ...B(), text: 'BAS', startPoint: P(x - 4, y), endPoint: P(x, y), textHeight: 2.5, rotation: 0.3, xScale: 1, halign: 2, valign: 0, generationFlag: 4, styleName: 'Standard' }),
  textDown: (x, y) => ({ type: 'TEXT', ...B(nor), text: 'ALT', startPoint: P(-x, y), endPoint: P(0, 0), textHeight: 2.5, rotation: 0.3, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' }),
  solidDown: (x, y) => ({ type: 'SOLID', ...B(nor), corner1: P(-x, y), corner2: P(-x + 8, y), corner3: P(-x, y + 6), corner4: P(-x + 8, y + 6) }),
  splineDown: (x, y) => ({ ...ENT.spline(x, y), ...nor }),
  hatchDown: (x, y) => ({ ...ENT.hatchEdges(-x, y), ...nor }),
  mtext: (x, y) => ({ type: 'MTEXT', ...B(), insertionPoint: P(x, y), textHeight: 2.5, rectWidth: 30, attachmentPoint: 1, text: 'Birinci\\Pikinci', rotation: 0, lineSpacing: 1, styleName: 'Standard' }),
  mtextMR: (x, y) => ({ type: 'MTEXT', ...B(), insertionPoint: P(x, y), textHeight: 2.5, rectWidth: 0, attachmentPoint: 6, text: 'Sağ\\Porta satır', rotation: 0.3, lineSpacing: 1, styleName: 'Standard' }),
  mtextDir: (x, y) => ({ type: 'MTEXT', ...B(), insertionPoint: P(x, y), textHeight: 2, rectWidth: 0, attachmentPoint: 7, text: 'yön', direction: P(Math.cos(1), Math.sin(1)), lineSpacing: 1, styleName: 'Standard' }),
  insert: (x, y) => ({ type: 'INSERT', ...B(), name: 'PRIZ', insertionPoint: P(x, y), xScale: 1, yScale: 1, zScale: 1, rotation: 0.4 }),
  insertNon: (x, y) => ({ type: 'INSERT', ...B(), name: 'PRIZ', insertionPoint: P(x, y), xScale: 2, yScale: 0.7, zScale: 1, rotation: 0.4 }),
  insertMir: (x, y) => ({ type: 'INSERT', ...B(), name: 'PRIZ', insertionPoint: P(x, y), xScale: -1, yScale: 1.5, zScale: 1, rotation: 1.1 }),
  insertDown: (x, y) => ({ type: 'INSERT', ...B(nor), name: 'PRIZ', insertionPoint: P(-x, y), xScale: 1, yScale: 1, zScale: 1, rotation: 0.4 }),
  minsert: (x, y) => ({ type: 'INSERT', ...B(), name: 'PRIZ', insertionPoint: P(x, y), xScale: 0.5, yScale: 0.5, zScale: 0.5, rotation: 0.3, columnCount: 3, rowCount: 2, columnSpacing: 12, rowSpacing: 9 }),
  insertAtt: (x, y) => ({ type: 'INSERT', ...B(), name: 'PRIZ', insertionPoint: P(x, y), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', ...B(), tag: 'NO', text: 'P12', flags: 0, startPoint: P(x + 5, y + 5), endPoint: P(0, 0), textHeight: 2, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' }] }),
  nested: (x, y) => ({ type: 'INSERT', ...B(), name: 'GRUP', insertionPoint: P(x, y), xScale: 1, yScale: 2, zScale: 1, rotation: 0.2 }),
  hatch: (x, y) => ({ type: 'HATCH', ...B(), patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [{ boundaryPathTypeFlag: 3, isClosed: true, hasBulge: true, vertices: [{ x, y, bulge: 0 }, { x: x + 12, y, bulge: 0.5 }, { x: x + 12, y: y + 9, bulge: 0 }] }] }),
  hatchEdges: (x, y) => ({ type: 'HATCH', ...B(), patternName: 'ANSI31', solidFill: 0, hatchStyle: 0, patternScale: 1, patternAngle: 0, definitionLines: [{ angle: Math.PI / 4, base: P(0, 0), offset: P(-2.2, 2.2), dashes: [], numberOfDashLengths: 0 }],
    boundaryPaths: [{ boundaryPathTypeFlag: 1, edges: [{ type: 1, start: P(x, y), end: P(x + 10, y) }, { type: 2, center: P(x + 10, y + 5), radius: 5, startAngle: -Math.PI / 2, endAngle: Math.PI / 2, isCCW: true }, { type: 1, start: P(x + 10, y + 10), end: P(x, y + 10) }, { type: 3, center: P(x, y + 5), end: P(0, 5), lengthOfMinorAxis: 2.5, startAngle: 0, endAngle: Math.PI, isCCW: true }] }] }),
  solid: (x, y) => ({ type: 'SOLID', ...B(), corner1: P(x, y), corner2: P(x + 8, y), corner3: P(x, y + 6), corner4: P(x + 8, y + 6) }),
  face3d: (x, y) => ({ type: '3DFACE', ...B(), flag: 0, corner1: P(x, y), corner2: P(x + 8, y), corner3: P(x + 8, y + 6), corner4: P(x, y + 6) }),
  leader: (x, y) => ({ type: 'LEADER', ...B(), isArrowheadEnabled: false, vertices: [P(x, y), P(x + 8, y + 8), P(x + 14, y + 8)] }),
  wipeout: (x, y) => makeWipeout([[x, y], [x + 10, y], [x + 12, y + 7], [x, y + 6]], B()),
  image: (x, y) => ({ type: 'IMAGE', ...B(), _src: 'data:,', position: P(x, y), uPixel: P(0.1, 0.02), vPixel: P(-0.02, 0.1), imageSize: { x: 100, y: 60 } }),
  dimLin: (x, y) => ({ type: 'DIMENSION', ...B(), _native: true, dimensionType: 0, subDefinitionPoint1: P(x, y), subDefinitionPoint2: P(x + 20, y + 3), definitionPoint: P(x + 20, y + 12), rotationAngle: 0, text: '', _dimTxt: 2.5 }),
  dimAl: (x, y) => ({ type: 'DIMENSION', ...B(), _native: true, dimensionType: 1, subDefinitionPoint1: P(x, y), subDefinitionPoint2: P(x + 20, y + 9), definitionPoint: P(x + 16, y + 17), text: '', _dimTxt: 2.5 }),
  dimRad: (x, y) => ({ type: 'DIMENSION', ...B(), _native: true, _kind: 'rad', dimensionType: 4, centerPoint: P(x, y), arcPoint: P(x + 6, y + 8), radius: 10, text: '', _dimTxt: 2.5 }),
  dimAng: (x, y) => ({ type: 'DIMENSION', ...B(), _native: true, _kind: 'ang', dimensionType: 5, centerPoint: P(x, y), firstPoint: P(x + 15, y), arcPoint: P(x + 5, y + 14), textPoint: P(x + 10, y + 8), text: '', _dimTxt: 2.5 }),
  dimArc: (x, y) => ({ type: 'DIMENSION', ...B(), _native: true, _kind: 'arclen', dimensionType: 5, centerPoint: P(x, y), firstPoint: P(x + 10, y), arcPoint: P(x, y + 10), textPoint: P(x + 10, y + 10), text: '', _dimTxt: 2.5 }),
  xline: (x, y) => ({ type: 'XLINE', ...B(), firstPoint: P(x, y), unitDirection: P(0.6, 0.8) }),
  ray: (x, y) => ({ type: 'RAY', ...B(), firstPoint: P(x, y), unitDirection: P(0.8, -0.6) }),
};
export const TYPES = Object.keys(ENT);

const inBlk = (e) => e;
/** Örnek bloklar: PRIZ (çizgi, yay, daire, polyline), GRUP (iç içe, döndürülmüş) */
export const BLOCKS = () => {
  const mk = (name, entities, bx = 0) => ({ name, basePoint: P(bx, 0), position: P(bx, 0), entities });
  return [
    mk('PRIZ', [ENT.line(0, 0), ENT.arc(4, 4), ENT.circle(2, 9), ENT.plineArc(-6, -5), ENT.earc(3, -3)].map(inBlk), 1),
    mk('GRUP', [ENT.insert(5, 5), ENT.line(-3, -3)]),
  ];
};
export function addBlocks(doc) { for (const b of BLOCKS()) doc.blocks.set(b.name, b); return doc; }

// ---------------------------------------------------------------- ilkel karşılaştırma
const mapPt = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const I = [1, 0, 0, 1, 0, 0];
/** Yazının kapladığı dikdörtgenin köşeleri (taban çizgisi 0, büyük harf boyu h) */
function textBox(p) {
  const w = textWidth(p.str, p.h) * (p.wf || 1), c = Math.cos(p.rot), s = Math.sin(p.rot);
  const u0 = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0, v0 = p.va === 'top' ? -p.h : p.va === 'middle' ? -p.h / 2 : 0;
  return [[u0, v0], [u0 + w, v0], [u0 + w, v0 + p.h], [u0, v0 + p.h]].map(([u, v]) => [p.x + u * c - v * s, p.y + u * s + v * c]);
}
/** İlkellerin m ile dönüştürülmüş noktaları (kabaca şekil imzası) */
export function shape(prims, m = I, { text = true } = {}) {
  const out = [];
  for (const p of prims) {
    if (p.infinite) continue;
    if (p.t === 'pl') for (let i = 0; i < p.pts.length; i += 2) out.push(mapPt(m, p.pts[i], p.pts[i + 1]));
    else if (p.rings) for (const r of p.rings) for (let i = 0; i < r.length; i += 2) out.push(mapPt(m, r[i], r[i + 1]));
    else if (p.t === 'text') { if (text) for (const q of textBox(p)) out.push(mapPt(m, ...q)); } else if (p.t === 'img') for (const [i, j] of [[0, 0], [p.W, 0], [p.W, p.H], [0, p.H]]) out.push(mapPt(m, p.o[0] + p.u[0] * i + p.v[0] * j, p.o[1] + p.u[1] * i + p.v[1] * j));
  }
  return out;
}
/** İki nokta kümesinin Hausdorff uzaklığı */
export function hausdorff(a, b) {
  if (!a.length && !b.length) return 0;
  if (!a.length || !b.length) return Infinity;
  const one = (p, q) => { let w = 0; for (const [x, y] of p) { let d = Infinity; for (const [u, v] of q) { const e = (x - u) ** 2 + (y - v) ** 2; if (e < d) d = e; } if (!(d <= w)) w = d; } return w; };
  return Math.sqrt(Math.max(one(a, b), one(b, a)));
}
/** Nesnede (iç içe) sonlu olmayan sayı arar; yolu döner ya da null */
export function badNumber(o, path = '', seen = new Set()) {
  if (typeof o === 'number') return Number.isFinite(o) ? null : path;
  if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o)) return null;
  seen.add(o);
  for (const k of Object.keys(o)) { const r = badNumber(o[k], path + '.' + k, seen); if (r) return r; }
  return null;
}

// ---------------------------------------------------------------- doğru parçalarıyla karşılaştırma (örnekleme adımından bağımsız)
/** İlkellerin m ile dönüştürülmüş doğru parçaları [x1,y1,x2,y2]; yazı kutusu dört kenarıyla */
export function segments(prims, m = I, { text = true } = {}) {
  const out = [], add = (pts, closed) => { const q = pts.map(([x, y]) => mapPt(m, x, y)); if (q.length === 1) out.push([...q[0], ...q[0]]); for (let i = 0; i + 1 < q.length; i++) out.push([...q[i], ...q[i + 1]]); if (closed && q.length > 2) out.push([...q.at(-1), ...q[0]]); };
  const pairs = (a) => { const r = []; for (let i = 0; i + 1 < a.length; i += 2) r.push([a[i], a[i + 1]]); return r; };
  for (const p of prims) {
    if (p.infinite) continue;
    if (p.t === 'pl') add(pairs(p.pts), p.closed);
    else if (p.rings) for (const r of p.rings) add(pairs(r), true);
    else if (p.t === 'text') { if (text) add(textBox(p), true); } else if (p.t === 'img') add([[0, 0], [p.W, 0], [p.W, p.H], [0, p.H]].map(([i, j]) => [p.o[0] + p.u[0] * i + p.v[0] * j, p.o[1] + p.u[1] * i + p.v[1] * j]), true);
  }
  return out;
}
const segDist = (x, y, [a, b, c, d]) => { const L = (c - a) ** 2 + (d - b) ** 2, t = L ? Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / L)) : 0; return Math.hypot(a + (c - a) * t - x, b + (d - b) * t - y); };
/** A'nın noktalarının (uçlar ve orta noktalar) B'ye en büyük uzaklığı */
export function oneWay(A, B, near = 1e-3) {
  if (!A.length) return 0; if (!B.length) return Infinity;
  let w = 0, at = 0;
  for (const s of A) for (const [x, y] of [[s[0], s[1]], [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2], [s[2], s[3]]]) { let d = Infinity; for (let k = 0; k < B.length; k++) { const j = (at + k) % B.length, e = segDist(x, y, B[j]); if (e < d) d = e; if (d < near) { at = j; break; } } if (!(d <= w)) w = d; }
  return w;
}
export const shapeDiff = (A, B) => Math.max(oneWay(A, B), oneWay(B, A));
