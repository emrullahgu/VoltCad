// MLEADER ve LEADER çizimi: ok (DIMBLK adları ya da kullanıcı bloğu), düz / eğri kılavuz, renk ve kalınlık ezmeleri, yazı stili,
// biçimli MTEXT, çerçeve, zemin maskesi, alt çizgili bağlantılar, blok içerik. Saf modül; geometry.js tess çağırır.
// Belge: docs/features/annot.md
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Alan adları libredwg-web MULTILEADER ile aynıdır. e._mlr: tutamaçları çözülmüş adlar {arrow, tstyle, block, attrs, style}.
import { layoutMText } from './text/mtextlayout.js';
import { textProps } from './textltype.js';
import { ARROWS, arrowKey, arrowParts } from './dim/vars.js';

// ---------------------------------------------------------------- ham renk (int32: üst bayt tür)
export const RAW_BYLAYER = -1073741824, RAW_BYBLOCK = -1056964608, RAW_NONE = -939524096;
/** Ham renk → {colorIndex, color?}; tanımsız ByBlock sayılır */
export function fromRaw(v) {
  if (v == null || !Number.isFinite(+v)) return { colorIndex: 0 };
  const t = (+v >>> 24) & 255, n = +v & 0xffffff;
  if (t === 0xc0) return { colorIndex: 256 };
  if (t === 0xc2) return { colorIndex: 257, color: n };
  if (t === 0xc3) return { colorIndex: n & 511 };
  return { colorIndex: 0 };
}
/** Stil penceresinin renk değeri (0 ByBlock, 1–255 ACI, 256 ByLayer, 0x1000000 + RGB) ↔ ham renk */
export const RGB_BASE = 0x1000000;
export const toRaw = (c) => (c >= RGB_BASE ? (0xc2000000 | (c & 0xffffff)) | 0 : c >= 1 && c <= 255 ? (0xc3000000 | c) | 0 : c === 256 ? RAW_BYLAYER : RAW_BYBLOCK);
export function rawToVal(v) { const c = fromRaw(v); return c.colorIndex === 257 ? RGB_BASE + c.color : c.colorIndex; }

// ---------------------------------------------------------------- eğri kılavuz
/** Noktalardan geçen doğal kübik spline → Bezier kontrol noktaları [P0, C1, C2, P1, C3, …] */
export function splineControls(P) {
  const n = P.length - 1;
  if (n < 1) return P.slice();
  if (n === 1) { const [a, b] = P; return [a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3], b]; }
  const solve = (k) => { // birinci kontrol noktaları: üç köşegenli dizge
    const a = [], b = [], c = [], r = [];
    for (let i = 0; i < n; i++) {
      if (i === 0) { a.push(0); b.push(2); c.push(1); r.push(P[0][k] + 2 * P[1][k]); }
      else if (i === n - 1) { a.push(2); b.push(7); c.push(0); r.push(8 * P[i][k] + P[n][k]); }
      else { a.push(1); b.push(4); c.push(1); r.push(4 * P[i][k] + 2 * P[i + 1][k]); }
    }
    for (let i = 1; i < n; i++) { const m = a[i] / b[i - 1]; b[i] -= m * c[i - 1]; r[i] -= m * r[i - 1]; }
    const x = Array(n); x[n - 1] = r[n - 1] / b[n - 1];
    for (let i = n - 2; i >= 0; i--) x[i] = (r[i] - c[i] * x[i + 1]) / b[i];
    return x;
  };
  const X = solve(0), Y = solve(1), out = [P[0]];
  for (let i = 0; i < n; i++) {
    const q = i < n - 1 ? [2 * P[i + 1][0] - X[i + 1], 2 * P[i + 1][1] - Y[i + 1]] : [(P[n][0] + X[n - 1]) / 2, (P[n][1] + Y[n - 1]) / 2];
    out.push([X[i], Y[i]], q, P[i + 1]);
  }
  return out;
}
/** Eğrinin çizim noktaları (düz dizi) */
export function splinePath(P, seg = 16) {
  const C = splineControls(P), out = [...(C[0] || [])];
  for (let i = 0; i + 3 < C.length; i += 3) for (let k = 1; k <= seg; k++) {
    const t = k / seg, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push(w[0] * C[i][0] + w[1] * C[i + 1][0] + w[2] * C[i + 2][0] + w[3] * C[i + 3][0], w[0] * C[i][1] + w[1] * C[i + 1][1] + w[2] * C[i + 2][1] + w[3] * C[i + 3][1]);
  }
  return out;
}

// ---------------------------------------------------------------- yazı
/** İçerik yazısı MTEXT olarak (çizim, ölçü ve patlatma aynı nesneyi kullanır) */
export function mlText(e) {
  const rot = e.textDirection ? Math.atan2(e.textDirection.y, e.textDirection.x) : e.textRotation || 0, A = e.textAnchor || { x: 0, y: 0 };
  // zemin: 292 dolgu, 291 "zemin rengini kullan"; ikisi birden → çizim zemini
  const on = !!(e.textFillOn || e.textBackgroundColorOn), bg = fromRaw(e.textBackgroundColor), solid = on && !(e.textFillOn && e.textBackgroundColorOn) && bg.colorIndex > 0 && bg.colorIndex !== 256;
  return {
    type: 'MTEXT', insertionPoint: { x: A.x, y: A.y, z: 0 }, textHeight: +e.textHeight || 2.5, rectWidth: e.textWidth || 0,
    attachmentPoint: e.textAttachmentPoint >= 1 && e.textAttachmentPoint <= 3 ? e.textAttachmentPoint : 1, text: e.textContent || '', rotation: rot,
    lineSpacing: e.textLineSpacingFactor || 1, ...(e.textLineSpacingStyle === 2 ? { lineSpacingStyle: 2 } : {}), ...(e._mlr?.tstyle ? { styleName: e._mlr.tstyle } : {}),
    ...(on ? { backgroundFill: solid ? 1 : 2, ...(solid ? { backgroundFillColor: bg.colorIndex === 257 ? RGB_BASE + bg.color : bg.colorIndex } : {}), fillBoxScale: Math.max(1, e.textBackgroundScaleFactor || 1.5) } : {}),
  };
}
/** Yazı kutusu (yazı yerel çerçevesi; bağlantı noktası 0,0) ve ilk satır yüksekliği */
export function mlTextBox(e, measure, styles = null) {
  const x = mlText(e), sp = styles?.size ? textProps(x, styles, true) : { h: x.textHeight, wf: e._ml?.wf > 0 ? e._ml.wf : 1 };
  const L = layoutMText(x, { measure, baseH: x.textHeight, wf: sp.wf, width: x.rectWidth > 0 ? x.rectWidth : 0 });
  const W = L.width, H = L.height, x0 = -W * [0, 0.5, 1][x.attachmentPoint - 1];
  return { box: [x0, -H, x0 + W, 0], w: W, height: H, h: x.textHeight };
}
/** Kılavuzun bağlandığı kenar: +1 yazı sağda (sol bağlantı geçerli), −1 solda */
export const sideOf = (e, sec = e.leaderSections?.[0]) => { const d = sec?.doglegVector || { x: 1, y: 0 }, u = e.textDirection || { x: 1, y: 0 }; return d.x * u.x + d.y * u.y >= 0 ? 1 : -1; };
/** Bağlantı türü (0–8): iniş çizgisinin yazı kutusunun üstünden uzaklığı */
export function attachDrop(type, h, H) {
  switch (type) {
    case 0: return 0;
    case 2: return H / 2;
    case 3: return H - h / 2;
    case 4: return H;
    case 5: return H + UNDER * h;
    case 6: case 8: return h + UNDER * h;
    case 7: return h;
    default: return h / 2;
  }
}
const UNDER = 0.3;
export const isUnderline = (t) => t === 5 || t === 6 || t === 8;

// ---------------------------------------------------------------- blok içerik
/** Okunan (yerel olmayan) MLEADER'ın blok içeriği → INSERT; öznitelikler blok tanımındaki ATTDEF'lerden */
export function foreignInsert(e, blocks) {
  const name = e._mlr?.block, c = e.blockContent, def = name && blocks?.get?.(name), p = c?.position;
  if (!def || !p || !Number.isFinite(p.x)) return null;
  const S = c.scale || e.blockContentScale || { x: 1, y: 1, z: 1 }, sx = S.x || 1, sy = S.y || 1, rot = +c.rotation || 0, cs = Math.cos(rot), sn = Math.sin(rot), bp = def.basePoint || { x: 0, y: 0 };
  const q = (v) => { const x = (v.x - bp.x) * sx, y = (v.y - bp.y) * sy; return { x: p.x + x * cs - y * sn, y: p.y + x * sn + y * cs, z: 0 }; };
  const attribs = [];
  for (const a of def.entities || []) {
    if (a.type !== 'ATTDEF' || (a.flags & 1)) continue;
    const s = typeof a.text === 'object' && a.text ? a.text : a, sp = s.startPoint || a.startPoint;
    if (!sp) continue;
    const far = (s.halign || s.valign) && s.endPoint;
    attribs.push({ type: 'ATTRIB', layer: a.layer || '0', colorIndex: a.colorIndex ?? 256, ...(a.color != null ? { color: a.color } : {}), tag: a.tag, text: String(e._mlr.attrs?.[a.tag] ?? (typeof s.text === 'string' ? s.text : '')),
      startPoint: q(sp), endPoint: far ? q(s.endPoint) : { x: 0, y: 0, z: 0 }, textHeight: (s.textHeight || 1) * Math.abs(sy), rotation: (s.rotation || 0) + rot, xScale: s.xScale || 1, halign: s.halign || 0, valign: s.valign || 0, styleName: s.styleName || a.styleName, flags: a.flags || 0 });
  }
  return { insertionPoint: { x: p.x, y: p.y, z: 0 }, xScale: sx, yScale: sy, zScale: S.z || 1, rotation: rot, name, attribs };
}

// ---------------------------------------------------------------- çizim
/** Ok: uç p, gövde yönündeki nokta q. key kullanıcı bloğuysa INSERT çizilir. Dönen: çizginin uçtan kısalacağı pay */
function head(api, ctx, out, key, p, q, s, color) {
  const a = Math.atan2(p[1] - q[1], p[0] - q[0]);
  if (!(s > 0)) return 0;
  if (!(key in ARROWS)) {
    if (ctx.blocks?.has?.(key)) api.tess({ type: 'INSERT', name: key, layer: api.layer, colorIndex: 0, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: s, yScale: s, zScale: s, rotation: a }, { ...ctx, m: api.m, color, depth: (ctx.depth || 0) + 1 }, out);
    return 0;
  }
  for (const x of arrowParts(key, p[0], p[1], a, s)) { if (x.k === 'fill') api.fill(x.rings); else api.pl(x.pts, false, !!x.curve); }
  return (ARROWS[key].cut || 0) * s;
}
const shorten = (P, d) => { // ilk parçayı uçtan d kadar kısaltır
  const L = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]);
  return d > 0 && L > d ? [[P[0][0] + ((P[1][0] - P[0][0]) * d) / L, P[0][1] + ((P[1][1] - P[0][1]) * d) / L], ...P.slice(1)] : P;
};

/** api: {pl, fill, tess, entColor, m, color, lw, layer, measure} — geometry.js */
export function drawMLeader(e, ctx, out, api) {
  const { pl } = api, xy = (p) => [p.x, p.y], fin = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  const partColor = (c) => (c.colorIndex === 0 ? api.color : api.entColor(c, api.color));
  const lc = partColor(fromRaw(e.leaderLineColor)), n0 = out.length, type = e.leaderLineType ?? 1, key = arrowKey(e._mlr?.arrow), as = e.arrowheadSize ?? 2.5;
  const secs = (e.leaderSections || []).filter((s) => s);
  if (type !== 0) for (const sec of secs) {
    const L = fin(sec.lastLeaderLinePoint) ? xy(sec.lastLeaderLinePoint) : null;
    for (const ln of sec.leaderLines || []) {
      const P = (ln.vertices || []).filter(fin).map(xy);
      if (L) P.push(L);
      if (P.length < 2) continue;
      if (type === 2 && P.length > 2) {
        const c = splineControls(P); head(api, ctx, out, key, P[0], Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) > 1e-12 ? c[1] : P[1], as, lc);
        pl(splinePath(P), false, true);
      } else { const d = head(api, ctx, out, key, P[0], P[1], as, lc); pl(shorten(P, d).flat()); }
    }
    if (L && fin(sec.doglegVector) && e.doglegEnabled !== false) {
      const d = sec.doglegVector, l = sec.doglegLength || e.doglegLength || 0;
      if (l > 0) pl([L[0], L[1], L[0] + d.x * l, L[1] + d.y * l]);
    }
  }
  const lw = e.leaderLineWeight, text = e.textContent && e.textAnchor && !(e._ml?.kind === 'block');
  let box = null, tm = null;
  if (text) {
    box = mlTextBox(e, api.measure, ctx.styles).box;
    const x = mlText(e), c = Math.cos(x.rotation), s = Math.sin(x.rotation);
    tm = (px, py) => [x.insertionPoint.x + px * c - py * s, x.insertionPoint.y + px * s + py * c];
    // alt çizgili bağlantı: iniş çizgisi yazının altından öte kenara uzar
    if (type !== 0) for (const sec of secs) {
      const side = sideOf(e, sec), at = side > 0 ? e.textLeftAttachmentType : e.textRightAttachmentType;
      if (!isUnderline(at) || !fin(sec.lastLeaderLinePoint)) continue;
      const H = -box[1], y = -attachDrop(at, x.textHeight, H);
      const gap = e.landingGap || 0, a = side > 0 ? box[0] - gap : box[0], b = side > 0 ? box[2] : box[2] + gap;
      pl([...tm(a, y), ...tm(b, y)]);
      if (at === 8) for (let k = 1; y - k * x.textHeight * 1.667 * x.lineSpacing >= box[1] - x.textHeight * 0.31; k++) pl([...tm(box[0], y - k * x.textHeight * 1.667 * x.lineSpacing), ...tm(box[2], y - k * x.textHeight * 1.667 * x.lineSpacing)]);
    }
  }
  for (let i = n0; i < out.length; i++) { out[i].color = out[i].color === api.color || out[i].color == null ? lc : out[i].color; if (lw != null && lw !== -2 && out[i].t === 'pl') out[i].lw = lw >= 0 ? lw : null; }
  if (text) {
    const x = { ...mlText(e), layer: api.layer, ...fromRaw(e.textColor) };
    api.tess(x, { ...ctx, m: api.m, color: api.color, lw: api.lw, layer: null }, out);
    if (e.textFrameEnabled) {
      const g = e.landingGap ?? x.textHeight / 2, k = out.length;
      pl([...tm(box[0] - g, box[1] - g), ...tm(box[2] + g, box[1] - g), ...tm(box[2] + g, box[3] + g), ...tm(box[0] - g, box[3] + g)], true);
      if (out[k]) out[k].color = lc;
    }
  }
  const ins = e._ml ? e._ml.ins : e._mlr?.ins || foreignInsert(e, ctx.blocks);
  if (ins?.name && ctx.blocks?.has?.(ins.name)) {
    const c = e._ml ? { colorIndex: e.colorIndex ?? 256, ...(e.color != null ? { color: e.color } : {}) } : null, bc = c ? api.color : partColor(fromRaw(e.blockContentColor));
    api.tess({ ...ins, type: 'INSERT', layer: api.layer, ...(c || { colorIndex: 0 }) }, { ...ctx, m: api.m, color: bc, depth: (ctx.depth || 0) + 1 }, out);
  }
}

/** Eski LEADER: ok boyu ve bloğu ölçü stilinden (e._lar), eğri yol (72 = 1) */
export function drawLeader(e, ctx, out, api) {
  const P = (e.vertices || []).filter((p) => Number.isFinite(p?.x)).map((v) => [v.x, v.y]);
  if (P.length < 2) return;
  const spl = (e.isSpline === true || e.pathType === 1) && P.length > 2, s = e._lar?.s ?? ctx.arrowSize ?? 2.5;
  const on = e.isArrowheadEnabled && s > 0, d = on ? head(api, ctx, out, arrowKey(e._lar?.b), P[0], spl ? splineControls(P)[1] : P[1], s, api.color) : 0;
  if (spl) api.pl(splinePath(P), false, true); else api.pl(shorten(P, d).flat());
}
