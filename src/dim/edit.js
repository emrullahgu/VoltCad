// Ölçü düzenleme işlemleri (saf): yazı konumu, DIMEDIT, DIMSPACE, DIMBREAK, DIMJOGLINE, DIMINSPECT, DIMCENTER çizgileri.
// Bütün işlevler verilen VoltCAD ölçüsünü yerinde değiştirir (çağıran kopya verir). Belge: docs/features/dimedit.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { linearGeometry, dimParts, dimTextBox, readable } from './draw.js';
import { dv } from './vars.js';
import { textWidth } from '../geometry.js';

const O = { measure: textWidth };
export const isLinear = (e) => !e._kind;
const hyp = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
export const textBoxOf = (e) => { try { return dimTextBox(e, O); } catch { return null; } };

/** Doğrusal ölçünün yönleri: okunur yazı yönü u, üst yön up, ölçü çizgisi başı q1 → q2 */
function frame(e) {
  const g = linearGeometry(e), r = readable(Math.atan2(g.uy, g.ux));
  return { g, u: { x: Math.cos(r), y: Math.sin(r) }, up: { x: -Math.sin(r), y: Math.cos(r) } };
}
/** Yazının varsayılan yerindeki, ölçü çizgisine dik uzaklığı (okunur üst yönde) */
function homeOffset(e) {
  const h = { ...e };
  delete h._textMoved; delete h.textPoint; delete h._dv; delete h._txtRot; // sığmama ve kılavuz etkilenmesin
  if (e._dv) h._dv = { ...e._dv, DIMTIX: 1, DIMJUST: 0 }; else h._dv = { DIMTIX: 1 };
  const b = textBoxOf(h), f = frame(e);
  return b ? (b.x - f.g.q1.x) * f.up.x + (b.y - f.g.q1.y) * f.up.y : 0;
}

/** Ölçü yazısını p'ye taşır (DIMTEDIT, yazı tutamacı). DIMTMOVE 0: ölçü çizgisi yazıyla birlikte gider */
export function moveDimText(e, p) {
  const tm = dv(e, 'DIMTMOVE'), q = { x: p.x, y: p.y, z: 0 };
  if (isLinear(e)) {
    if (tm === 0) {
      const f = frame(e), o = homeOffset(e), d = (q.x - f.g.q1.x) * f.up.x + (q.y - f.g.q1.y) * f.up.y - o;
      e.definitionPoint = { x: f.g.q2.x + f.up.x * d, y: f.g.q2.y + f.up.y * d, z: 0 };
    }
    e.textPoint = q; e._textMoved = true;
  } else if (e._kind === 'rad' || e._kind === 'dia') {
    if (tm === 0 && hyp(q, e.centerPoint) > 1e-9) e.arcPoint = { ...q }; // ayrı nesne: ortak nokta dönüşümde iki kez taşınırdı
    e._txtPt = q;
  } else if (e._kind === 'ang' || e._kind === 'arclen') {
    if (tm === 0) {
      const c = e.centerPoint, r = hyp(q, c) || 1, a = Math.atan2(q.y - c.y, q.x - c.x), tad = dv(e, 'DIMTAD');
      const off = tad === 0 ? 0 : (tad === 4 ? -1 : 1) * (Math.sin(a) >= -1e-9 || tad === 2 ? 1 : -1) * ((e._dimTxt || 2.5) / 2 + Math.abs(e._dimGap ?? (e._dimTxt || 2.5) / 4));
      const R = Math.max(r - off, r * 0.05);
      // Konumun doğrultusu iç / dış açı seçimini belirler. Yazıyı taşımak ölçülen açıyı değiştirmemeli.
      const loc = e.textPoint || e.arcPoint, oldR = hyp(loc, c);
      if (oldR > 1e-9) e.textPoint = { x: c.x + ((loc.x - c.x) / oldR) * R, y: c.y + ((loc.y - c.y) / oldR) * R, z: 0 };
    }
    e._txtPt = q;
  } else e._txtPt = q;
  return e;
}
/** Yazıyı varsayılan yerine ve açısına döndürür (DIMEDIT Home) */
export function homeDimText(e) {
  if (isLinear(e)) { delete e._textMoved; delete e.textPoint; }
  delete e._txtPt; delete e._txtRot;
  return e;
}
/** Ölçüde tek değişkeni geçersiz kılar (_dv + _dovr) */
export function setVar(e, k, v) {
  e._dv = { ...e._dv, [k]: v }; e._dovr = { ...e._dovr, [k]: v };
  return e;
}
/** Yazı yatay yeri: 'left' | 'right' | 'center' (yalnız doğrusal / hizalı) */
export function justifyDimText(e, side) {
  if (!isLinear(e)) return false;
  homeDimText(e);
  const { g, u } = frame(e), rev = (g.q2.x - g.q1.x) * u.x + (g.q2.y - g.q1.y) * u.y < 0; // sol: okunur yönde baştaki uç
  setVar(e, 'DIMJUST', side === 'center' ? 0 : (side === 'left') !== rev ? 1 : 2);
  return true;
}
/** Uzatma çizgilerinin eğikliği: a (rad, X ekseninden) ya da null (dik) */
export function obliqueDim(e, a) {
  if (!isLinear(e)) return false;
  if (a == null) { delete e._obl; return true; }
  const g = linearGeometry(e), o = a - Math.atan2(g.uy, g.ux);
  if (Math.abs(Math.sin(o)) < 0.02) return false; // ölçü çizgisine paralel
  e._obl = o;
  return true;
}

// ---------------------------------------------------------------- DIMSPACE
/**
 * Paralel doğrusal / aynı merkezli açısal ölçüleri tabana göre aralar.
 * @param {object} base @param {object[]} list VoltCAD ölçüleri (yerinde değişir) @param {number|null} gap null: otomatik (2 × yazı), 0: hizala
 * @returns {number} aralanan ölçü sayısı
 */
export function spaceDims(base, list, gap = null) {
  const v = gap == null ? 2 * (base._dimTxt || 2.5) : Math.abs(gap);
  if (base._kind === 'ang') {
    const c = base.centerPoint, R = (e) => hyp(e.textPoint || e.arcPoint, c), r0 = R(base);
    const ok = list.filter((e) => e._kind === 'ang' && hyp(e.centerPoint, c) < 1e-6 * Math.max(1, r0)).map((e) => ({ e, r: R(e) }));
    arrange(ok.map((x) => ({ ...x, d: x.r - r0 })), v, (x, d) => {
      const f = Math.max(r0 + d, r0 * 0.05) / x.r, m = (p) => ({ x: c.x + (p.x - c.x) * f, y: c.y + (p.y - c.y) * f, z: 0 });
      x.e.textPoint = m(x.e.textPoint || x.e.arcPoint); if (x.e._txtPt) x.e._txtPt = m(x.e._txtPt);
    });
    return ok.length;
  }
  if (!isLinear(base)) return 0;
  const B = linearGeometry(base), n = { x: B.nx, y: B.ny }, pos = (g) => (g.q1.x - B.q1.x) * n.x + (g.q1.y - B.q1.y) * n.y;
  const ok = [];
  for (const e of list) {
    if (!isLinear(e)) continue;
    const g = linearGeometry(e);
    if (Math.abs(g.ux * B.uy - g.uy * B.ux) > 1e-6) continue; // paralel değil
    ok.push({ e, g, d: pos(g) });
  }
  arrange(ok, v, (x, d) => {
    const k = d - x.d, mv = (p) => ({ x: p.x + n.x * k, y: p.y + n.y * k, z: 0 });
    x.e.definitionPoint = mv(x.g.q2);
    if (x.e._textMoved && x.e.textPoint) x.e.textPoint = mv(x.e.textPoint);
  });
  return ok.length;
}
function arrange(list, v, put) {
  for (const s of [1, -1]) list.filter((x) => (s > 0 ? x.d >= 0 : x.d < 0)).sort((a, b) => s * (a.d - b.d)).forEach((x, i) => put(x, v ? s * v * (i + 1) : 0));
}

// ---------------------------------------------------------------- DIMBREAK
/** Ölçünün kırılmamış çizgi parçaları [[x0, y0, x1, y1], …] (ölçü ve uzatma çizgileri) */
function dimSegs(e) {
  const x = { ...e }; delete x._brk;
  const out = [];
  for (const p of dimParts(x, O)) if (p.k === 'pl' && p.part !== 'T' && !p.arrow) for (let i = 0; i + 3 < p.pts.length; i += 2) out.push(p.pts.slice(i, i + 4));
  return out;
}
/** Çizgi parçaları kümesiyle kesişmeler */
function hits(segs, prims) {
  const out = [];
  for (const q of prims) {
    if (q.t !== 'pl') continue;
    const P = q.pts, n = P.length;
    for (let i = 0; i + 3 < n || (q.closed && i + 1 < n); i += 2) {
      const cx = P[i], cy = P[i + 1], dx = P[(i + 2) % n], dy = P[(i + 3) % n];
      for (const [ax, ay, bx, by] of segs) {
        const ux = bx - ax, uy = by - ay, wx = dx - cx, wy = dy - cy, den = ux * wy - uy * wx;
        if (Math.abs(den) < 1e-12 * Math.hypot(ux, uy) * Math.hypot(wx, wy)) continue;
        const s = ((cx - ax) * wy - (cy - ay) * wx) / den, t = ((cx - ax) * uy - (cy - ay) * ux) / den;
        if (s > 1e-9 && s < 1 - 1e-9 && t >= -1e-9 && t <= 1 + 1e-9) out.push({ x: ax + ux * s, y: ay + uy * s });
      }
    }
  }
  return out;
}
/** Kırılma boşluğu (çap): yazı yüksekliğinin 1,5 katı (AutoCAD 2,5 yazıda 3,75) */
export const breakSize = (e) => 1.5 * (e._dimTxt || 2.5);
/**
 * Ölçü çizgilerini nesnelerle kesiştiği yerlerde keser.
 * @param {object[][]} prims nesnelerin ilkelleri @returns {number} eklenen kırılma sayısı
 */
export function breakDim(e, prims, size = breakSize(e)) {
  const segs = dimSegs(e), list = [...(e._brk || [])], r = size / 2;
  let n = 0;
  for (const p of prims) for (const h of hits(segs, p)) if (!list.some((b) => hyp(b, h) < r * 0.1)) { list.push({ x: h.x, y: h.y, r }); n++; }
  if (n) e._brk = list;
  return n;
}

// ---------------------------------------------------------------- DIMJOGLINE
/** Ölçü çizgisinde p'ye en yakın yere kırık işareti koyar (yalnız doğrusal / hizalı); p yoksa yazı ile ilk uç arası */
export function jogDim(e, p = null) {
  if (!isLinear(e)) return false;
  const g = linearGeometry(e), D = hyp(g.q1, g.q2);
  if (!(D > 0)) return false;
  let s = 0.25;
  if (p) s = ((p.x - g.q1.x) * (g.q2.x - g.q1.x) + (p.y - g.q1.y) * (g.q2.y - g.q1.y)) / (D * D);
  e._jog = Math.min(Math.max(s, 0.05), 0.95);
  return true;
}
