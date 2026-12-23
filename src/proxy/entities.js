// Ü2.7: çözülen proxy grafiği (metafile.js işlemleri) → sıradan VoltCAD varlıkları. Hem çizim (geometry.js tess) hem PATLAT
// hem de DWG R2000 dönüşümü bu çıktıyı kullanır. Saf modül.
// Dünya XY düzlemine paralel yay/daire kesin nesnedir; eğik düzlemdekiler elips ya da 3B çoklu çizgiye örneklenir.
import { applyM, applyV } from './metafile.js';

const TAU = Math.PI * 2;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-300 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const mulS = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const P = (p) => ({ x: p[0], y: p[1], z: p[2] || 0 });

/** AutoCAD keyfi eksen algoritması: normal → [X, Y, N] */
export function ocsAxes(n) {
  const N = unit(n) || [0, 0, 1];
  const X = unit(Math.abs(N[0]) < 1 / 64 && Math.abs(N[1]) < 1 / 64 ? cross([0, 1, 0], N) : cross([0, 0, 1], N)) || [1, 0, 0];
  return [X, cross(N, X), N];
}

const LW = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const lwIdx = (v) => (v === -1 ? 29 : v === -2 ? 30 : v === -3 ? 31 : LW.indexOf(v) >= 0 ? LW.indexOf(v) : null);

/** Özellikler → varlık ortak alanları. base: proxy varlığı; names: {lay: {dizin: ad}, lt: {dizin: ad}} */
function props(t, base, names) {
  const o = { layer: base.layer || '0', colorIndex: base.colorIndex ?? 256, lineType: base.lineType || '', lineweight: base.lineweight ?? 29, lineTypeScale: base.lineTypeScale || 1, isVisible: true };
  if (base.color != null) o.color = base.color;
  const col = (aci, rgb) => { delete o.color; if (rgb != null) { o.color = rgb; o.colorIndex = 257; } else o.colorIndex = aci; };
  if (t.layer != null && names?.lay?.[t.layer]) o.layer = names.lay[t.layer];
  if (t.rgb != null) col(0, t.rgb); else if (t.aci != null && t.aci !== 0) col(t.aci, null); // ByBlock: proxy'nin kendi rengi
  if (t.lt === 'L') o.lineType = 'ByLayer';
  else if (t.lt != null && t.lt !== 'B' && names?.lt?.[t.lt]) o.lineType = names.lt[t.lt];
  if (t.lw != null && t.lw !== -2) { const i = lwIdx(t.lw); if (i != null) o.lineweight = i; }
  if (t.lts != null) o.lineTypeScale = t.lts;
  if (t.th) o.thickness = t.th;
  return o;
}
const aciProps = (pr, v) => { if (v == null || v < 0 || v > 256 || v === 0) return pr; const o = { ...pr, colorIndex: v }; delete o.color; return o; };
const layProps = (pr, i, names) => (i != null && names?.lay?.[i] ? { ...pr, layer: names.lay[i] } : pr);

const flat = (pts) => { const z = pts[0][2], s = 1e-9 * Math.max(1, Math.abs(z)); return pts.every((p) => Math.abs(p[2] - z) <= s); };
/** Nokta dizisi → LINE / LWPOLYLINE / POLYLINE3D */
function polyline(pts, closed, pr) {
  if (closed && pts.length > 2) { const a = pts[0], b = pts[pts.length - 1]; if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) pts = pts.slice(0, -1); }
  if (!pts.length) return null;
  if (pts.length === 1) return { type: 'POINT', ...pr, position: P(pts[0]) };
  if (pts.length === 2) return { type: 'LINE', ...pr, startPoint: P(pts[0]), endPoint: P(pts[1]) };
  if (flat(pts)) return { type: 'LWPOLYLINE', ...pr, flag: closed ? 1 : 0, ...(pts[0][2] ? { elevation: pts[0][2] } : {}), vertices: pts.map((p) => ({ x: p[0], y: p[1], bulge: 0 })) };
  return { type: 'POLYLINE3D', ...pr, flag: closed ? 9 : 8, vertices: pts.map(P) };
}
const convex = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length]; const k = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (k && s && Math.sign(k) !== s) return false; if (k) s = Math.sign(k); } return s !== 0; };
/** Dolu alan: 3–4 köşeli dışbükey → SOLID, diğer → düz dolgulu HATCH (3B alan XY'ye izdüşer) */
function filled(rings, pr) {
  const rs = rings.map((r) => { const a = r[0], b = r[r.length - 1]; return r.length > 3 && a[0] === b[0] && a[1] === b[1] ? r.slice(0, -1) : r; }).filter((r) => r.length >= 3);
  if (!rs.length) return null;
  const p = rs[0];
  if (rs.length === 1 && p.length <= 4 && convex(p)) return { type: 'SOLID', ...pr, corner1: P(p[0]), corner2: P(p[1]), corner3: P(p[3] || p[2]), corner4: P(p[2]) };
  return { type: 'HATCH', ...pr, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, elevationPoint: { x: 0, y: 0, z: p[0][2] || 0 },
    boundaryPaths: rs.map((r, i) => ({ boundaryPathTypeFlag: i ? 18 : 3, isClosed: true, vertices: r.map((q) => ({ x: q[0], y: q[1], bulge: 0 })) })) };
}

const STEP = Math.PI / 36;
function sampleArc(C, U, V, a0, a1) {
  const n = Math.max(2, Math.min(720, Math.ceil(Math.abs(a1 - a0) / STEP))), out = [];
  for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n, c = Math.cos(t), s = Math.sin(t); out.push([C[0] + U[0] * c + V[0] * s, C[1] + U[1] * c + V[1] * s, C[2] + U[2] * c + V[2] * s]); }
  return out;
}
/** C + U·cos t + V·sin t, t ∈ [a0, a1] (a1 > a0) → CIRCLE / ARC / ELLIPSE / örneklenmiş çizgi */
function conic(C, U, V, a0, a1, pr) {
  const lu = len(U), lv = len(V), s = Math.max(lu, lv);
  if (!(s > 0)) return null;
  const full = a1 - a0 >= TAU - 1e-9, eps = 1e-9 * s;
  if (Math.abs(U[2]) > eps || Math.abs(V[2]) > eps) return polyline(sampleArc(C, U, V, a0, full ? a0 + TAU : a1), full, pr);
  const ccw = U[0] * V[1] - U[1] * V[0] > 0;
  if (Math.abs(lu - lv) <= 1e-9 * s && Math.abs(dot(U, V)) <= 1e-9 * s * s) {
    if (full) return { type: 'CIRCLE', ...pr, center: P(C), radius: lu };
    const b = Math.atan2(U[1], U[0]);
    const n = (a) => ((a % TAU) + TAU) % TAU;
    return { type: 'ARC', ...pr, center: P(C), radius: lu, startAngle: n(ccw ? b + a0 : b - a1), endAngle: n(ccw ? b + a1 : b - a0) };
  }
  let phi = Math.atan2(2 * dot(U, V), lu * lu - lv * lv) / 2;
  const at = (f) => { const c = Math.cos(f), k = Math.sin(f); return [U[0] * c + V[0] * k, U[1] * c + V[1] * k, 0]; };
  let A = at(phi), B = at(phi + Math.PI / 2);
  if (len(B) > len(A)) { phi += Math.PI / 2; A = B; B = at(phi + Math.PI / 2); }
  const ratio = len(B) / len(A);
  if (!(ratio > 1e-6)) return polyline(sampleArc(C, U, V, a0, a1), false, pr);
  let t0 = a0 - phi, t1 = a1 - phi;
  if (!(A[0] * B[1] - A[1] * B[0] > 0)) [t0, t1] = [-t1, -t0];
  if (full) { t0 = 0; t1 = TAU; } else { const k = Math.floor(t0 / TAU) * TAU; t0 -= k; t1 -= k; }
  return { type: 'ELLIPSE', ...pr, center: P(C), majorAxisEndPoint: P(A), axisRatio: Math.min(1, ratio), startAngle: t0, endAngle: t1, extrusionDirection: { x: 0, y: 0, z: 1 } };
}

/** Üç noktadan geçen çember: {c, n, r} ya da null (doğrusal) */
function circle3(p) {
  const a = sub(p[1], p[0]), b = sub(p[2], p[0]), n = cross(a, b), nn = dot(n, n);
  if (!(nn > 1e-24 * dot(a, a) * dot(b, b))) return null;
  const o = mulS(cross(sub(mulS(b, dot(a, a)), mulS(a, dot(b, b))), n), 1 / (2 * nn));
  const w = mulS(cross(n, sub(mulS(b, dot(a, a)), mulS(a, dot(b, b)))), 1 / (2 * nn));
  // |c−p0| = |c−p1| olan işaret seçilir (yuvarlama karşısında açık denetim)
  const err = (q) => Math.abs(len(q) - len(sub(q, a)));
  const c0 = err(o) <= err(w) ? o : w;
  return { c: [p[0][0] + c0[0], p[0][1] + c0[1], p[0][2] + c0[2]], n: unit(n), r: len(c0) };
}

/** Yay işlemi (dünya öncesi C,U,V) + sektör/kiriş tamamlayıcıları + dolgu */
function arcOp(op, C, U, V, a0, a1, pr, out) {
  const m = op.m, c = applyM(m, C), u = applyV(m, U), v = applyV(m, V);
  const full = a1 - a0 >= TAU - 1e-9;
  if (op.t.fill && (full || op.at === 1 || op.at === 2)) {
    const r = sampleArc(c, u, v, a0, a1); if (op.at === 1 && !full) r.push(c);
    const f = filled([r], pr); if (f) out.push(f);
    return;
  }
  const e = conic(c, u, v, a0, a1, pr);
  if (e) out.push(e);
  if (!full && (op.at === 1 || op.at === 2)) {
    const pt = (t) => [c[0] + u[0] * Math.cos(t) + v[0] * Math.sin(t), c[1] + u[1] * Math.cos(t) + v[1] * Math.sin(t), c[2] + u[2] * Math.cos(t) + v[2] * Math.sin(t)];
    const q = op.at === 1 ? [pt(a1), c, pt(a0)] : [pt(a1), pt(a0)];
    const x = polyline(q, false, pr); if (x) out.push(x);
  }
}

const visible = (vis, i) => vis == null || vis[i] == null || vis[i] !== 0; // AcGi: 0 görünmez, 1 görünür, 2 siluet

function meshOp(op, pr, names, out) {
  const { rows, cols, edges: E, faces: F } = op, p = op.p.map((q) => applyM(op.m, q));
  if (rows < 1 || cols < 1) return;
  if (op.t.fill) for (let i = 0; i + 1 < rows; i++) for (let j = 0; j + 1 < cols; j++) {
    const k = i * (cols - 1) + j; if (!visible(F.vis, k)) continue;
    const f = filled([[p[i * cols + j], p[i * cols + j + 1], p[(i + 1) * cols + j + 1], p[(i + 1) * cols + j]]], layProps(aciProps(pr, F.colors?.[k]), F.layers?.[k], names)); if (f) out.push(f);
  }
  const plain = !E.colors && !E.layers && !E.ltypes && !E.vis;
  if (plain) {
    for (let i = 0; i < rows; i++) { const e = polyline(p.slice(i * cols, (i + 1) * cols), false, pr); if (e && cols > 1) out.push(e); }
    for (let j = 0; j < cols; j++) { const c = []; for (let i = 0; i < rows; i++) c.push(p[i * cols + j]); const e = polyline(c, false, pr); if (e && rows > 1) out.push(e); }
    return;
  }
  let k = 0; // kenar sırası: önce satır boyunca, sonra sütun boyunca
  const seg = (a, b) => { if (visible(E.vis, k)) out.push(polyline([p[a], p[b]], false, edgeProps(E, k, pr, names))); k++; };
  for (let i = 0; i < rows; i++) for (let j = 0; j + 1 < cols; j++) seg(i * cols + j, i * cols + j + 1);
  for (let j = 0; j < cols; j++) for (let i = 0; i + 1 < rows; i++) seg(i * cols + j, (i + 1) * cols + j);
}
function edgeProps(E, k, pr, names) {
  let o = layProps(aciProps(pr, E.colors?.[k]), E.layers?.[k], names);
  const lt = E.ltypes?.[k]; if (lt != null && names?.lt?.[lt]) o = { ...o, lineType: names.lt[lt] };
  return o;
}
function shellOp(op, pr, names, out) {
  const p = op.p.map((q) => applyM(op.m, q)), E = op.edges, F = op.faces;
  if (op.t.fill) for (let i = 0; i < op.f.length; i++) {
    const f = op.f[i]; if (f.hole || !visible(F.vis, f.i)) continue;
    const rings = [f.v.map((v) => p[v])];
    while (op.f[i + 1]?.hole) rings.push(op.f[++i].v.map((v) => p[v]));
    const e = filled(rings, layProps(aciProps(pr, F.colors?.[f.i]), F.layers?.[f.i], names)); if (e) out.push(e);
  }
  const styled = E.colors || E.layers || E.ltypes;
  for (const f of op.f) {
    if (!visible(F.vis, f.i)) continue;
    const n = f.v.length, vis = f.v.map((_, i) => visible(E.vis, f.e + i));
    if (!styled && !op.t.fill && !f.hole && (n === 3 || n === 4)) {
      let flag = 0; for (let i = 0; i < n; i++) if (!vis[i]) flag |= 1 << i;
      if (n === 3 && !vis[2]) flag |= 8;
      if (vis.some(Boolean)) out.push({ type: '3DFACE', ...pr, corner1: P(p[f.v[0]]), corner2: P(p[f.v[1]]), corner3: P(p[f.v[2]]), corner4: P(p[f.v[3] ?? f.v[2]]), ...(flag ? { flag } : {}) });
      continue;
    }
    if (!styled && vis.every(Boolean)) { const e = polyline(f.v.map((v) => p[v]), true, pr); if (e) out.push(e); continue; }
    for (let i = 0; i < n; i++) if (vis[i]) out.push(polyline([p[f.v[i]], p[f.v[(i + 1) % n]]], false, edgeProps(E, f.e + i, pr, names)));
  }
}

function lwpolyOp(op, pr, out) {
  const [X, Y, N] = ocsAxes(op.extrusion), m = op.m;
  const wcs = (x, y) => applyM(m, [X[0] * x + Y[0] * y + N[0] * op.elevation, X[1] * x + Y[1] * y + N[1] * op.elevation, X[2] * x + Y[2] * y + N[2] * op.elevation]);
  const u = applyV(m, X), v = applyV(m, Y), s = len(u);
  if (op.pts.length < 2 || !(s > 0)) return;
  const planar = Math.abs(u[2]) <= 1e-9 * s && Math.abs(v[2]) <= 1e-9 * s;
  const similar = planar && Math.abs(len(v) - s) <= 1e-9 * s && Math.abs(dot(u, v)) <= 1e-9 * s * s;
  const mir = u[0] * v[1] - u[1] * v[0] < 0;
  if (similar) {
    const z = wcs(0, 0)[2];
    out.push({ type: 'LWPOLYLINE', ...pr, flag: op.closed ? 1 : 0, ...(z ? { elevation: z } : {}), ...(op.thickness ? { thickness: op.thickness } : {}), ...(op.width ? { constantWidth: op.width * s } : {}),
      vertices: op.pts.map(([x, y], i) => { const q = wcs(x, y), b = op.bulges?.[i] || 0, w = op.widths?.[i]; return { x: q[0], y: q[1], bulge: mir ? -b : b, ...(w && (w[0] || w[1]) ? { startWidth: w[0] * s, endWidth: w[1] * s } : {}) }; }) });
    return;
  }
  const pts = [], n = op.pts.length;
  for (let i = 0; i < n; i++) {
    const a = op.pts[i], b = op.pts[(i + 1) % n], k = op.bulges?.[i] || 0;
    pts.push(wcs(a[0], a[1]));
    if (!k || (i === n - 1 && !op.closed)) continue;
    const dx = b[0] - a[0], dy = b[1] - a[1], th = 4 * Math.atan(k), f = (1 - k * k) / (4 * k);
    const cx = (a[0] + b[0]) / 2 - dy * f, cy = (a[1] + b[1]) / 2 + dx * f, r = Math.hypot(a[0] - cx, a[1] - cy), a0 = Math.atan2(a[1] - cy, a[0] - cx);
    const q = Math.min(180, Math.ceil(Math.abs(th) / STEP)); for (let j = 1; j < q; j++) { const t = a0 + (th * j) / q; pts.push(wcs(cx + r * Math.cos(t), cy + r * Math.sin(t))); }
  }
  const e = polyline(pts, op.closed, pr); if (e) out.push(e);
}

function textOp(op, pr, names, out) {
  if (!op.s || !(op.h > 0)) return;
  const n = unit(op.n) || [0, 0, 1], d = unit(op.d) || ocsAxes(n)[0], up = unit(cross(n, d)) || [0, 1, 0];
  const c = applyM(op.m, op.c), D = applyV(op.m, d), U = applyV(op.m, up);
  let mir = D[0] * U[1] - D[1] * U[0] < 0;
  const ld = Math.hypot(D[0], D[1]); if (!(ld > 1e-9 * Math.max(1e-300, len(D)))) return; // izdüşümde görünmez
  const perp = Math.abs(D[0] * U[1] - D[1] * U[0]) / ld; if (!(perp > 0)) return;
  // aynalı metin: OKS normali −Z (X ekseni ters)
  const dx = mir ? -D[0] : D[0], x = mir ? -c[0] : c[0];
  const pre = (op.under ? '%%u' : '') + (op.over ? '%%o' : '');
  const h = op.h * perp, wf = (op.wf > 0 ? op.wf : 1) * (ld / perp);
  const obl = Math.abs(op.obl) < 1.4835 ? op.obl : 0;
  const styleName = op.font || op.face ? names?.style?.(op.font || '', op.big || '', op.face || '') : null;
  out.push({ type: 'TEXT', ...pr, text: pre + (op.raw && op.s.includes('%%') ? op.s.replace(/%%/g, '%%%%%%') : op.s).replace(/[\r\n]+/g, ' '),
    startPoint: { x, y: c[1], z: c[2] }, endPoint: { x: 0, y: 0, z: 0 }, textHeight: h, rotation: Math.atan2(D[1], dx), xScale: wf, obliqueAngle: obl, halign: 0, valign: 0,
    ...(styleName ? { styleName } : {}), generationFlag: (op.back ? 2 : 0) | (op.upside ? 4 : 0), extrusionDirection: { x: 0, y: 0, z: mir ? -1 : 1 } });
}

/** Kırpma sınırı → dünya XY çokgeni [x,y,…] ya da null (kırpma yok / çevrilemedi) */
function clipPoly(c) {
  let p = c.pts;
  if (p.length === 2) p = [[p[0][0], p[0][1]], [p[1][0], p[0][1]], [p[1][0], p[1][1]], [p[0][0], p[1][1]]];
  if (p.length < 3) return null;
  const m = c.toClip, det = m[0] * m[5] - m[1] * m[4];
  if (!(Math.abs(det) > 1e-300)) return null;
  const out = [];
  for (const [x, y] of p) { const X = x - m[3], Y = y - m[7]; out.push((m[5] * X - m[1] * Y) / det, (m[0] * Y - m[4] * X) / det); }
  return out.every(Number.isFinite) ? out : null;
}

/**
 * Çözülmüş metadosya → varlıklar. Kırpılan varlık `_pclip` (sayılmaz özellik: iç içe çokgen listesi) taşır.
 * names: {lay, lt: dizin → ad; style?(font, bigFont, aile) → stil adı}
 */
export function metafileEntities(meta, base = {}, names = null, max = 200_000) {
  const out = [], polys = new Map();
  for (const op of meta?.ops || []) {
    if (out.length >= max) break;
    const pr = props(op.t, base, names), n0 = out.length;
    switch (op.k) {
      case 'circle': case 'arc': {
        const n = unit(op.n) || [0, 0, 1];
        let u = op.k === 'arc' ? unit(op.s) : ocsAxes(n)[0]; if (!u) u = ocsAxes(n)[0];
        const r = Math.abs(op.r); if (!(r > 0)) break;
        let v = cross(n, u), sw = op.k === 'arc' ? op.sweep : TAU;
        if (sw < 0) { v = mulS(v, -1); sw = -sw; }
        if (sw > 0) arcOp(op, op.c, mulS(u, r), mulS(v, r), 0, Math.min(sw, TAU), pr, out);
        break;
      }
      case 'circle3': case 'arc3': {
        const q = circle3(op.p);
        if (!q) { const e = polyline(op.p.map((p) => applyM(op.m, p)), false, pr); if (e) out.push(e); break; }
        const u = sub(op.p[0], q.c), v = cross(q.n, u);
        let sw = TAU;
        if (op.k === 'arc3') { const w = sub(op.p[2], q.c); sw = Math.atan2(dot(w, v), dot(w, u)); if (sw <= 0) sw += TAU; }
        arcOp(op, q.c, u, v, 0, sw, pr, out);
        break;
      }
      case 'ell': {
        const n = unit(op.n) || [0, 0, 1], [X, Y] = ocsAxes(n), c = Math.cos(op.rot), s = Math.sin(op.rot);
        const u = [X[0] * c + Y[0] * s, X[1] * c + Y[1] * s, X[2] * c + Y[2] * s], v = cross(n, u);
        let sw = op.t1 - op.t0; if (sw <= 0) sw = ((sw % TAU) + TAU) % TAU || TAU;
        arcOp(op, op.c, mulS(u, op.a), mulS(v, op.b), op.t0, op.t0 + Math.min(sw, TAU), pr, out);
        break;
      }
      case 'pline': { const e = polyline(op.p.map((p) => applyM(op.m, p)), false, pr); if (e) out.push(e); break; }
      case 'pgon': { const p = op.p.map((q) => applyM(op.m, q)); const e = op.t.fill ? filled([p], pr) || polyline(p, true, pr) : polyline(p, true, pr); if (e) out.push(e); break; }
      case 'mesh': meshOp(op, pr, names, out); break;
      case 'shell': shellOp(op, pr, names, out); break;
      case 'lwpoly': lwpolyOp(op, pr, out); break;
      case 'text': textOp(op, pr, names, out); break;
      case 'xline': case 'ray': {
        const a = applyM(op.m, op.p[0]), d = unit(sub(applyM(op.m, op.p[1]), a));
        if (d) out.push({ type: op.k === 'ray' ? 'RAY' : 'XLINE', ...pr, firstPoint: P(a), unitDirection: P(d) });
        break;
      }
      default: break;
    }
    if (op.clip && out.length > n0) {
      const list = []; for (let c = op.clip; c; c = c.up) { if (!polys.has(c)) polys.set(c, clipPoly(c)); if (polys.get(c)) list.push(polys.get(c)); }
      if (list.length) for (let i = n0; i < out.length; i++) Object.defineProperty(out[i], '_pclip', { value: list, enumerable: false });
    }
  }
  return out.filter(Boolean);
}
