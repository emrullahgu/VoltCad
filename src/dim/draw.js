// VoltCAD ölçülerinin çizimi: bütün türler, DIMSTYLE değişkenleriyle (sığdırma, yazı konumu, oklar, tolerans, gizlenen
// çizgiler, renkler). Saf modül: nesne → parça listesi; src/geometry.js ilkellere, yazıcılar *D bloğuna çevirir.
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Parça: { k: 'pl' | 'fill' | 'wipe' | 'text' | 'blk', part: 'D' ölçü çizgisi | 'E' uzatma | 'T' yazı, … }
//   pl {pts, curve, closed} · fill/wipe {rings} · text {x, y, h, rot, str, ha, va, wf, color, ff, fi, fb, obl} · blk {name, x, y, rot, s}
//   c: ACI rengi (0 / yok: ölçünün rengi) · lw: çizgi kalınlığı kodu (yok: ölçününki)
// Belge: docs/features/dimstyle.md
import { layoutMText } from '../text/mtextlayout.js';
import { hasFormatting } from '../text/mtext.js';
import { dv, tickSize, arrowKey, arrowParts, ARROWS } from './vars.js';
import { dimString } from './format.js';
import { xfScale } from './measure.js'; // bloksuz dosya ölçüsü ölçeklenince

const TAU = Math.PI * 2;
const XY = (x, y) => ({ x, y });
const add = (p, u, d) => ({ x: p.x + u.x * d, y: p.y + u.y * d });
const ang = (a) => ({ x: Math.cos(a), y: Math.sin(a) });
export const readable = (a) => { a = ((a % TAU) + TAU) % TAU; if (a > Math.PI) a -= TAU; if (a > Math.PI / 2 + 1e-9) a -= Math.PI; else if (a <= -Math.PI / 2 + 1e-9) a += Math.PI; return a; };
const lerp = (a, b, f) => XY(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
const hyp = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

/** Doğrusal / hizalı ölçünün geometrisi. _obl: uzatma çizgilerinin ölçü çizgisine göre açısı (rad; yok = dik) */
export function linearGeometry(e, scale = 1) {
  const p1 = e.subDefinitionPoint1, p2 = e.subDefinitionPoint2, dl = e.definitionPoint || p2;
  const aligned = ((e.dimensionType ?? 0) & 15) === 1;
  let ux, uy;
  if (aligned) { const L = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1; ux = (p2.x - p1.x) / L; uy = (p2.y - p1.y) / L; }
  else { const a = e.rotationAngle || 0; ux = Math.cos(a); uy = Math.sin(a); }
  const nx = -uy, ny = ux;
  const o = Number.isFinite(e._obl) && Math.abs(Math.sin(e._obl)) > 1e-3 ? e._obl : Math.PI / 2;
  const s = Math.sin(o), c = Math.cos(o), vx = (ux * c + nx * s) / s, vy = (uy * c + ny * s) / s; // birim dik ilerleme
  const off = (p) => (dl.x - p.x) * nx + (dl.y - p.y) * ny;
  const q1 = { x: p1.x + vx * off(p1), y: p1.y + vy * off(p1) }, q2 = { x: p2.x + vx * off(p2), y: p2.y + vy * off(p2) };
  const meas = Math.abs((p2.x - p1.x) * ux + (p2.y - p1.y) * uy);
  const txt = (e._dimTxt || 2.5) * scale, asz = (e._dimAsz || txt), exo = (e._dimExo ?? txt * 0.25), exe = (e._dimExe ?? txt * 0.5);
  return { p1, p2, q1, q2, ux, uy, nx, ny, vx, vy, meas, txt, asz, exo, exe, off1: off(p1), off2: off(p2) };
}

/** Ölçünün yazı boşluğu (DIMGAP); eksi değer yazıyı çerçeveler */
const gapOf = (e, h) => (e._dimGap != null ? Math.abs(e._dimGap) : h * 0.25);

/** Yazı bloğu: {w, h, glyphs, lines} — orijin kutunun ortası; yazı yoksa null */
function textBlock(e, str, o) {
  const h = e._dimTxt || 2.5, wf = o.font?.wf || 1;
  if (!str) return null;
  if (!hasFormatting(str) && !/\\|%%|\n/.test(str)) return { w: o.measure(str, h) * wf, h, glyphs: [{ x: 0, y: 0, h, str, wf, mid: true }], lines: [] };
  const L = layoutMText({ text: str, attachmentPoint: 1 }, { measure: o.measure, baseH: h, wf, width: 0, tol: { f: dv(e, 'DIMTFAC'), j: dv(e, 'DIMTOLJ') } });
  let y0 = Infinity, y1 = -Infinity;
  for (const g of L.glyphs) { y0 = Math.min(y0, g.y); y1 = Math.max(y1, g.y + g.h); }
  if (y0 > y1) return null;
  const cx = L.width / 2, cy = (y0 + y1) / 2;
  return {
    w: L.width, h: y1 - y0,
    glyphs: L.glyphs.map((g) => ({ ...g, x: g.x - cx, y: g.y - cy })),
    lines: L.lines.map((l) => ({ color: l.color, pts: l.pts.map((v, i) => v - (i % 2 ? cy : cx)) })),
  };
}

/** Çizim bağlamı: parçaları toplar */
class Pen {
  constructor(e, o) {
    this.e = e; this.o = o; this.out = [];
    this.h = e._dimTxt || 2.5; this.a = e._dimAsz || this.h; this.g = gapOf(e, this.h);
    this.exo = e._dimExo ?? this.h * 0.25; this.exe = e._dimExe ?? this.h * 0.5;
    this.box = (e._dimGap || 0) < 0;
    this.tick = tickSize(e);
    const sah = dv(e, 'DIMSAH'), b = dv(e, 'DIMBLK');
    this.blk = [sah ? dv(e, 'DIMBLK1') : b, sah ? dv(e, 'DIMBLK2') : b].map(arrowKey);
  }

  /** Ok dışarı dönmeyen türde mi (eğik çizgi, küçük nokta, yok) */
  still(i) { return this.tick > 0 || !!ARROWS[this.blk[i]]?.still; }
  /** i. okun yatayda kapladığı boy */
  len(i) { return this.still(i) ? 0 : this.a; }
  push(part, x) {
    const [ck, lk] = part === 'D' ? ['DIMCLRD', 'DIMLWD'] : part === 'E' ? ['DIMCLRE', 'DIMLWE'] : ['DIMCLRT', null];
    const c = dv(this.e, ck), lw = lk ? dv(this.e, lk) : -2;
    this.out.push({ ...x, part, ...(c > 0 && c < 256 ? { c } : {}), ...(lw >= 0 ? { lw } : {}) });
  }
  line(part, ...ps) { const pts = []; for (const p of ps) pts.push(p.x, p.y); if (ps.length > 2 || hyp(ps[0], ps[1]) > 1e-12) this.push(part, { k: 'pl', pts }); }
  arc(part, c, r, a0, a1) {
    if (!(Math.abs(a1 - a0) * r > 1e-12)) return;
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 48))), pts = [];
    for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n; pts.push(c.x + r * Math.cos(t), c.y + r * Math.sin(t)); }
    this.push(part, { k: 'pl', pts });
  }

  /** i. ok: uç p, yön a (gövdeden uca). base: ölçü çizgisinin yönü (eğik çizgi iki uçta aynı yöne yatar) */
  head(i, p, a, base = a) {
    if (this.tick > 0) { for (const x of arrowParts('_OBLIQUE', p.x, p.y, base, this.tick * 2)) this.push('D', { ...x, arrow: true }); return; }
    const k = this.blk[i];
    if (!(k in ARROWS)) { this.push('D', { k: 'blk', name: k, x: p.x, y: p.y, rot: a, s: this.a }); return; }
    for (const x of arrowParts(k, p.x, p.y, /TICK|OBLIQUE/.test(k) ? base : a, this.a)) this.push('D', { ...x, arrow: true });
  }
  /** Ölçü çizgisinin ok gövdesi yüzünden uçtan kısalacağı pay */
  cut(i) { return this.tick > 0 ? 0 : (ARROWS[this.blk[i]]?.cut || 0) * this.a; }
  /** DIMDLE: eğik çizgi / oksuz uçta ölçü çizgisinin taşması */
  dle(i) { return this.tick > 0 || /TICK|OBLIQUE|NONE|INTEGRAL|SMALL/.test(this.blk[i]) ? dv(this.e, 'DIMDLE') : 0; }

  /** Yazıyı c ortalı, rot açılı yazar */
  text(tb, c, rot) {
    if (!tb) return;
    const e = this.e;
    if (Number.isFinite(e._txtRot)) rot = e._txtRot; // DIMTEDIT Açı
    const u = ang(rot), n = XY(-u.y, u.x), P = (x, y) => XY(c.x + u.x * x + n.x * y, c.y + u.y * x + n.y * y);
    const ring = (dx, dy) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([i, j]) => { const q = P(i * dx, j * dy); return [q.x, q.y]; });
    const W = tb.w / 2 + this.g, H = tb.h / 2 + this.g, fillK = dv(e, 'DIMTFILL');
    if (fillK === 1) this.out.push({ k: 'wipe', part: 'T', rings: [ring(W, H)] });
    else if (fillK === 2) { const c2 = dv(e, 'DIMTFILLCLR'); this.out.push({ k: 'fill', part: 'T', rings: [ring(W, H)], ...(c2 > 0 ? { c: c2 } : {}) }); }
    for (const g of tb.glyphs) {
      const q = P(g.x, g.y);
      this.push('T', { k: 'text', x: q.x, y: q.y, h: g.h, rot, str: g.str, ha: g.mid ? 'center' : 'left', va: g.mid ? 'middle' : 'alphabetic', wf: g.wf, ...(g.color ? { color: g.color } : {}), ...(g.ff ? { ff: g.ff } : {}), ...(g.fi ? { fi: 1 } : {}), ...(g.fb ? { fb: 1 } : {}), ...(g.obl != null ? { obl: g.obl } : {}) });
    }
    for (const l of tb.lines) { const a = P(l.pts[0], l.pts[1]), b = P(l.pts[2], l.pts[3]); this.push('T', { k: 'pl', pts: [a.x, a.y, b.x, b.y], ...(l.color ? { color: l.color } : {}) }); }
    if (this.box) { const r = ring(W, H); this.push('D', { k: 'pl', pts: [...r, r[0], r[1]] }); }
    if (e._insp) this.inspection(e._insp, tb, P, H);
  }

  /** Denetim çerçevesinin yazının solunda / sağında kapladığı ek boy */
  inspExt(tb) {
    const s = this.e._insp;
    if (!s || !tb) return [0, 0];
    const cap = s.shape === 'none' ? 0 : tb.h / 2, w = (x) => (x ? this.o.measure(x, this.h) * (this.o.font?.wf || 1) + 2 * this.g : 0);
    return [w(s.label) + cap, w(s.rate) + cap];
  }
  /** Denetim ölçüsü (DIMINSPECT): etiket | değer | oran, yuvarlak uçlu / açılı çerçeve */
  inspection(s, tb, P, H) {
    const g = this.g, h = this.h, wOf = (x) => (x ? this.o.measure(x, h) * (this.o.font?.wf || 1) : 0);
    const l = wOf(s.label), r = wOf(s.rate), x0 = -tb.w / 2 - g, x1 = tb.w / 2 + g, xl = l ? x0 - l - 2 * g : x0, xr = r ? x1 + r + 2 * g : x1;
    if (s.shape !== 'none') {
      const top = [], bot = [];
      if (s.shape === 'angular') { bot.push([xl, -H], [xr, -H], [xr + H, 0]); top.push([xr, H], [xl, H], [xl - H, 0], [xl, -H]); }
      else { bot.push([xl, -H]); for (let i = 0; i <= 12; i++) { const t = -Math.PI / 2 + (Math.PI * i) / 12; bot.push([xr + H * Math.cos(t), H * Math.sin(t)]); } for (let i = 0; i <= 12; i++) { const t = Math.PI / 2 + (Math.PI * i) / 12; top.push([xl + H * Math.cos(t), H * Math.sin(t)]); } }
      this.line('D', ...[...bot, ...top].map(([x, y]) => P(x, y)));
      if (l) this.line('D', P(x0, -H), P(x0, H));
      if (r) this.line('D', P(x1, -H), P(x1, H));
    }
    const rot = Math.atan2(P(1, 0).y - P(0, 0).y, P(1, 0).x - P(0, 0).x);
    for (const [str, x] of [[s.label, x0 - g - l / 2], [s.rate, x1 + g + r / 2]]) if (str) { const q = P(x, 0); this.push('T', { k: 'text', x: q.x, y: q.y, h, rot, str, ha: 'center', va: 'middle', wf: this.o.font?.wf || 1 }); }
  }

  /** Uzatma çizgisi: p tanım noktası, q ölçü çizgisi üzerindeki nokta, end: q'dan taşma */
  ext(i, p, q, end = this.exe) {
    if (dv(this.e, i ? 'DIMSE2' : 'DIMSE1')) return;
    const d = hyp(p, q);
    if (!(d > this.exo)) return;
    const u = XY((q.x - p.x) / d, (q.y - p.y) / d);
    const from = dv(this.e, 'DIMFXLON') ? Math.max(this.exo, d - dv(this.e, 'DIMFXL')) : this.exo;
    this.line('E', add(p, u, from), add(q, u, end));
  }
}

/** Sığdırma kararı (DIMATFIT, DIMTIX): yol uzunluğu D, yazı genişliği w, oklar a1+a2 → {textIn, arrIn} */
export function fitRule(e, D, w, g, a) {
  const tw = w > 0 ? w + 2 * g : 0;
  if (tw + a <= D * (1 + 1e-9)) return { textIn: true, arrIn: true };
  const tIn = tw <= D, aIn = a > 0 && a <= D, k = dv(e, 'DIMATFIT');
  let textIn = false, arrIn = false;
  if (k === 1) textIn = tIn;
  else if (k === 2) arrIn = aIn;
  else if (k === 3) { // en iyi sığdırma: yazı sığıyorsa içeride kalır (oklar dışarı), sığmıyorsa oklar içeride kalır
    textIn = tIn;
    arrIn = aIn && !textIn;
  }
  if (dv(e, 'DIMTIX')) { textIn = true; if (!(tw + a <= D)) arrIn = false; }
  if (!a) arrIn = true; // dönmeyen ok türleri hep yerindedir
  return { textIn, arrIn };
}

/** Sığmayan oklar gizli mi: DIMSOXD yalnız DIMTIX açıkken etkilidir */
const noOut = (e) => !!(dv(e, 'DIMTIX') && dv(e, 'DIMSOXD'));

/** Yazının ölçü çizgisine dik kayması (kutu ortası) — up: okunur yazının üst yönü boyunca; 0: çizgi üstünde (çizgi kesilir) */
function vOffset(pen, tb, outSign) {
  const tad = dv(pen.e, 'DIMTAD'), d = pen.g + tb.h / 2;
  if (tad === 0) return dv(pen.e, 'DIMTVP') * pen.h;
  if (tad === 2) return outSign * d;
  return tad === 4 ? -d : d;
}

/** Doğrusal / hizalı */
function drawLinear(pen) {
  const { e, o, a, g } = pen, G = linearGeometry(e);
  const flip = (G.q2.x - G.q1.x) * G.ux + (G.q2.y - G.q1.y) * G.uy < 0 ? -1 : 1;
  const u = XY(G.ux * flip, G.uy * flip), D = hyp(G.q1, G.q2), base = Math.atan2(G.uy, G.ux), dirA = Math.atan2(u.y, u.x);
  const at = (s, n = 0) => XY(G.q1.x + u.x * s + up.x * n, G.q1.y + u.y * s + up.y * n);
  const rot0 = readable(base), up = XY(-Math.sin(rot0), Math.cos(rot0));
  const [above, below] = splitX(dimString(e, e._native ? G.meas : G.meas * xfScale(e)));
  const tb = textBlock(e, above, o), tb2 = textBlock(e, below, o);
  const a1 = pen.len(0), a2 = pen.len(1), w = Math.max(tb?.w || 0, tb2?.w || 0);
  const outer = (G.off1 + G.off2) * (up.x * G.nx + up.y * G.ny) >= 0 ? 1 : -1; // ölçü çizgisinin tanım noktalarından uzak yanı
  const moved = (tb || tb2) && e.textPoint && e._textMoved ? e.textPoint : null;
  const horiz = Math.abs(Math.sin(rot0)) < 1e-6;
  const just = moved ? 0 : dv(e, 'DIMJUST'), overExt = just >= 3;
  let fit = fitRule(e, D, overExt ? 0 : w, g, a1 + a2);
  let s = D / 2, off = 0, rot = rot0, lead = null, s0 = 0, s1 = D, outS = null;
  if (moved && tb) {
    const dx = moved.x - G.q1.x, dy = moved.y - G.q1.y;
    s = dx * u.x + dy * u.y; off = dx * up.x + dy * up.y;
    const inside = s - w / 2 > 0 && s + w / 2 < D;
    fit = inside ? fit : { textIn: false, arrIn: a1 + a2 <= D };
    rot = dv(e, inside ? 'DIMTIH' : 'DIMTOH') ? 0 : rot0;
    const near = Math.abs(off) <= tb.h / 2 + g * 1.5 + 1e-9, tm = dv(e, 'DIMTMOVE');
    if (!inside && near && tm === 0) outS = s < D / 2 ? [s - w / 2, 0] : [D, s + w / 2];
    else if (!near && tm === 1) { const v = Math.sign(off); lead = [at(Math.min(Math.max(s < 0 || s > D ? D / 2 : s, 0), D)), add(moved, up, -v * (tb.h / 2 + g))]; }
  } else if (tb) {
    const th = dv(e, fit.textIn ? 'DIMTIH' : 'DIMTOH');
    rot = th ? 0 : rot0;
    if (overExt) { // yazı uzatma çizgisi boyunca (DIMJUST 3 / 4)
      const right = just === 4, q = at(right ? D : 0), n = outer, r2 = readable(rot0 + Math.PI / 2), up2 = XY(-Math.sin(r2), Math.cos(r2));
      const c = add(add(q, XY(up.x * n, up.y * n), g + tb.w / 2), up2, tb.h / 2 + g);
      pen.jext = [right ? 1 : 0, g * 2 + tb.w]; pen.text(tb, c, r2);
    } else if (fit.textIn) {
      off = th && !horiz ? 0 : vOffset(pen, tb, outer);
      if (just) { const k = (fit.arrIn ? (just === 1 ? a1 : a2) : 0) + g + w / 2; s = just === 1 ? Math.min(k, D / 2) : Math.max(D - k, D / 2); }
    } else {
      const tm = dv(e, 'DIMTMOVE');
      if (tm) { // yazı ölçü çizgisinin üstünde yükseltilir (1: kılavuzlu)
        off = (dv(e, 'DIMTAD') === 4 ? -1 : 1) * (tb.h / 2 + g + pen.h * 1.5);
        if (tm === 1) lead = [at(D / 2), at(D / 2, off - Math.sign(off) * (tb.h / 2 + g))];
      } else {
        const wr = Math.abs(Math.cos(rot - dirA)) * w + Math.abs(Math.sin(rot - dirA)) * tb.h;
        const st = D + (fit.arrIn ? a : 2 * a) + g, sd = dv(e, 'DIMJUST') === 1 ? -1 : 1;
        s = sd > 0 ? st + wr / 2 : D - st - wr / 2;
        off = th && !horiz ? 0 : vOffset(pen, tb, outer);
        const end = off ? wr : -g;
        outS = sd > 0 ? [D, st + end] : [D - st - end, 0];
      }
    }
  }
  // uzatma çizgileri
  for (const [i, p, q] of [[0, G.p1, G.q1], [1, G.p2, G.q2]]) pen.ext(i, p, q, pen.jext?.[0] === i ? Math.max(pen.exe, pen.jext[1]) : pen.exe);
  if (tb && !overExt && Number.isFinite(e._txtRot)) rot = e._txtRot;
  // ölçü çizgisi
  const sd = [dv(e, 'DIMSD1'), dv(e, 'DIMSD2')], showIn = fit.arrIn || !!dv(e, 'DIMTOFL');
  if (showIn) {
    s0 = fit.arrIn ? pen.cut(0) - pen.dle(0) : 0; s1 = D - (fit.arrIn ? pen.cut(1) - pen.dle(1) : 0);
    if (sd[0]) s0 = tb && fit.textIn ? s : D / 2;
    if (sd[1]) s1 = tb && fit.textIn ? s : D / 2;
    const half = tb && !overExt ? (Math.abs(Math.cos(rot - dirA)) * w + Math.abs(Math.sin(rot - dirA)) * tb.h) / 2 + g : 0;
    const hv = tb ? (Math.abs(Math.sin(rot - dirA)) * w + Math.abs(Math.cos(rot - dirA)) * tb.h) / 2 : 0;
    const [iL, iR] = pen.inspExt(tb);
    const crossing = tb && !overExt && !tb2 && Math.abs(off) < hv + g * 0.5 && s + half + iR > s0 && s - half - iL < s1;
    jogged(pen, at, s1 > s0 ? (crossing ? [[s0, Math.min(s1, s - half - iL)], [Math.max(s0, s + half + iR), s1]] : [[s0, s1]]).filter(([x, y]) => y > x) : [], D);
  }
  // oklar
  if (fit.arrIn) { if (!sd[0]) pen.head(0, G.q1, dirA + Math.PI, base); if (!sd[1]) pen.head(1, G.q2, dirA, base); }
  else if (!noOut(e)) {
    if (!sd[0]) { pen.head(0, G.q1, dirA, base); pen.line('D', at(-pen.cut(0)), at(Math.min(-2 * a, outS && outS[1] === 0 ? outS[0] : 0))); }
    if (!sd[1]) { pen.head(1, G.q2, dirA + Math.PI, base); pen.line('D', at(D + pen.cut(1)), at(Math.max(D + 2 * a, outS && outS[0] === D ? outS[1] : 0))); }
  }
  if (outS && (fit.arrIn || noOut(e)) && !sd[outS[1] === 0 ? 0 : 1]) pen.line('D', at(outS[0]), at(outS[1]));
  if (lead) pen.line('D', ...lead);
  if (tb && !overExt) pen.text(tb, tb2 && !moved ? at(s, g + tb.h / 2) : moved || at(s, off), rot);
  if (tb2) pen.text(tb2, moved ? add(moved, up, -((tb?.h || 0) + tb2.h) / 2 - 2 * g) : at(s, -g - tb2.h / 2), rot);
}

/** DIMJOGLINE: ölçü çizgisindeki kırık işareti (_jog: ölçü çizgisi boyunca 0–1 konum) */
function jogged(pen, at, runs, D) {
  const j = pen.e._jog, h = pen.h * 1.5;
  if (!Number.isFinite(j)) { for (const [x, y] of runs) pen.line('D', at(x), at(y)); return; }
  const s = j * D;
  for (const [x, y] of runs) {
    if (s - h / 4 > x && s + h / 4 < y) pen.line('D', at(x), at(s - h / 4), at(s - h / 8, h / 2), at(s + h / 8, -h / 2), at(s + h / 4), at(y));
    else pen.line('D', at(x), at(y));
  }
}

/** DIMPOST / DIMAPOST içindeki \X: öncesi çizginin üstüne, sonrası altına */
function splitX(s) { const i = s.indexOf('\\X'); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 2)]; }

/** Açısal ve yay uzunluğu */
function drawArc(pen) {
  const { e, o, a, g } = pen, len = e._kind === 'arclen';
  const c = e.centerPoint, q = e.firstPoint, p = e.arcPoint, loc = e.textPoint || p;
  const a1 = Math.atan2(q.y - c.y, q.x - c.x), a2 = Math.atan2(p.y - c.y, p.x - c.x);
  const R = Math.max(hyp(loc, c), 1e-9) || pen.h * 4;
  let sw = a2 - a1; while (sw <= (len ? 0 : -1e-15)) sw += TAU;
  let s0 = a1, sweep = sw, pts = [q, p], i0 = 0, i1 = 1; // i0 / i1: yayın başı ve sonu ölçünün kaçıncı ucu (DIMSE1, DIMSD1, DIMBLK1: firstPoint)
  if (!len) { // konum hangi açı aralığındaysa onu ölç (iç / dış açı)
    let rel = Math.atan2(loc.y - c.y, loc.x - c.x) - a1; while (rel < 0) rel += TAU;
    if (rel > sw) { s0 = a2; sweep = TAU - sw; pts = [p, q]; i0 = 1; i1 = 0; }
  }
  const r0 = hyp(q, c), sym = len ? dv(e, 'DIMARCSYM') : 2;
  const str = dimString(e, len ? r0 * sw : sweep, { angular: !len, symbol: len && sym === 0 ? '⌒' : '' });
  const tb = textBlock(e, str.replace('\\X', ' '), o), w = tb?.w || 0;
  const A = R * sweep, l1 = pen.len(0), l2 = pen.len(1);
  let fit = fitRule(e, A, w, g, l1 + l2);
  const P = (t, r = R) => XY(c.x + r * Math.cos(t), c.y + r * Math.sin(t));
  let tm = s0 + sweep / 2, tc = null, rot = 0, off = 0, outT = null;
  const side = (t, off2) => { const r = readable(t - Math.PI / 2), upx = XY(-Math.sin(r), Math.cos(r)); return add(P(t), upx, off2); };
  if (tb && e._txtPt) {
    tc = e._txtPt; tm = Math.atan2(tc.y - c.y, tc.x - c.x);
    let rel = tm - s0; while (rel < 0) rel += TAU; while (rel > TAU) rel -= TAU;
    const inside = rel < sweep; fit = inside ? fit : { textIn: false, arrIn: l1 + l2 <= A };
    off = Math.abs(hyp(tc, c) - R) < tb.h / 2 + g * 0.5 ? 0 : 1; tm = s0 + rel;
    rot = dv(e, inside ? 'DIMTIH' : 'DIMTOH') ? 0 : readable(tm - Math.PI / 2);
    if (!inside && dv(e, 'DIMTMOVE') === 0 && Math.abs(hyp(tc, c) - R) < tb.h / 2 + 1.5 * g) outT = tm - (s0 + sweep) < s0 + TAU - tm ? [s0 + sweep, tm + (off ? w / 2 : -w / 2 - g) / R] : [tm - TAU - (off ? w / 2 : -w / 2 - g) / R, s0];
    else if (dv(e, 'DIMTMOVE') === 1 && Math.abs(hyp(tc, c) - R) > tb.h / 2 + 2 * g) pen.line('D', P(inside ? tm : s0 + sweep / 2), lerp(tc, P(inside ? tm : s0 + sweep / 2), Math.min(1, (tb.h / 2 + g) / hyp(tc, P(tm)))));
  } else if (tb) {
    if (!fit.textIn) {
      if (dv(e, 'DIMTMOVE')) off = tb.h / 2 + g + pen.h * 1.5;
      else { const st = (fit.arrIn ? a : 2 * a) + g; tm = s0 + sweep + (st + w / 2) / R; }
    }
    const th = dv(e, fit.textIn ? 'DIMTIH' : 'DIMTOH');
    rot = th ? 0 : readable(tm - Math.PI / 2);
    if (!off) off = th ? 0 : vOffset(pen, tb, Math.sin(tm) >= -1e-9 ? 1 : -1);
    tc = side(tm, off);
    if (!fit.textIn && !dv(e, 'DIMTMOVE')) outT = [s0 + sweep, tm + (off ? w / 2 : -w / 2 - g) / R];
  }
  // uzatma çizgileri
  pts.forEach((pp, i) => {
    const L = len ? r0 : hyp(pp, c), t = i ? s0 + sweep : s0, b = P(t, L);
    if (len ? Math.abs(R - L) > 1e-9 : L < R) pen.ext(i ? i1 : i0, b, P(t));
  });
  const sd = i0 ? [dv(e, 'DIMSD2'), dv(e, 'DIMSD1')] : [dv(e, 'DIMSD1'), dv(e, 'DIMSD2')];
  if (fit.arrIn || dv(e, 'DIMTOFL')) {
    let t0 = s0 + (fit.arrIn ? pen.cut(i0) / R : 0), t1 = s0 + sweep - (fit.arrIn ? pen.cut(i1) / R : 0);
    if (sd[0]) t0 = tb && fit.textIn ? tm : s0 + sweep / 2;
    if (sd[1]) t1 = tb && fit.textIn ? tm : s0 + sweep / 2;
    const half = (rot === 0 && tb ? (Math.abs(Math.sin(tm)) * w + Math.abs(Math.cos(tm)) * tb.h) / 2 : w / 2) + g;
    if (t1 > t0) {
      if (tb && !off && tm + half / R > t0 && tm - half / R < t1) {
        if (tm - half / R > t0) pen.arc('D', c, R, t0, tm - half / R);
        if (tm + half / R < t1) pen.arc('D', c, R, tm + half / R, t1);
      } else pen.arc('D', c, R, t0, t1);
    }
  }
  const bend = Math.min(a / (2 * R), 0.5); // okun iki ucu da yayın üstünde kalsın
  const T0 = s0 - Math.PI / 2, T1 = s0 + sweep + Math.PI / 2;
  if (fit.arrIn) { if (!sd[0]) pen.head(i0, P(s0), T0 + bend, T0); if (!sd[1]) pen.head(i1, P(s0 + sweep), T1 - bend, T1); }
  else if (!noOut(e)) {
    if (!sd[0]) { pen.head(i0, P(s0), T0 + Math.PI - bend, T0); pen.arc('D', c, R, Math.min(s0 - (2 * a) / R, outT && outT[1] === s0 ? outT[0] : s0), s0 - pen.cut(i0) / R); }
    if (!sd[1]) { pen.head(i1, P(s0 + sweep), T1 + Math.PI + bend, T1); pen.arc('D', c, R, s0 + sweep + pen.cut(i1) / R, Math.max(s0 + sweep + (2 * a) / R, outT && outT[1] !== s0 ? outT[1] : 0)); }
  }
  if (outT && (fit.arrIn || noOut(e)) && !sd[outT[1] === s0 ? 0 : 1]) pen.arc('D', c, R, outT[0], outT[1]);
  if (!tb) return;
  pen.text(tb, tc, rot);
  if (len && sym === 1) { // yay simgesi yazının üstünde
    const n = XY(-Math.sin(rot), Math.cos(rot)), u = ang(rot), b = add(tc, n, tb.h / 2 + pen.h * 0.15), k = pen.h * 0.5, z = [];
    for (let i = 0; i <= 8; i++) { const t = Math.PI - (Math.PI * i) / 8; z.push(add(add(b, u, k * Math.cos(t)), n, k * 0.7 * Math.sin(t))); }
    pen.line('T', ...z);
  }
}

/** Merkez işareti / eksen çizgileri (DIMCEN): c merkez, r yarıçap, cen > 0 işaret, < 0 işaret + eksen */
export function centerLines(c, r, cen) {
  const s = Math.abs(cen), out = [];
  if (!(s > 0) || !(r > 0)) return out;
  for (const [x, y] of [[1, 0], [0, 1]]) {
    out.push([XY(c.x - x * s, c.y - y * s), XY(c.x + x * s, c.y + y * s)]);
    if (cen < 0 && r > 2 * s) for (const k of [-1, 1]) out.push([XY(c.x + k * x * 2 * s, c.y + k * y * 2 * s), XY(c.x + k * x * (r + s), c.y + k * y * (r + s))]);
  }
  return out;
}

/** Yarıçap / çap */
function drawRadial(pen) {
  const { e, o, a, g } = pen, dia = e._kind === 'dia', c = e.centerPoint, p = e.arcPoint;
  const r = e.radius ?? hyp(p, c), t = Math.atan2(p.y - c.y, p.x - c.x), u = ang(t);
  const tip = add(c, u, r), opp = add(c, u, -r), L = hyp(p, c);
  const tb = textBlock(e, dimString(e, dia ? 2 * r : r, { symbol: dia ? 'Ø' : 'R' }).replace('\\X', ' '), o), w = tb?.w || 0;
  const A = dia ? 2 * r : r, al = pen.len(1);
  const cen = dv(e, 'DIMCEN');
  let inside = L <= r * (1 + 1e-9);
  if (inside && tb && !e._txtPt && !dv(e, 'DIMTIX') && w + 2 * g + al * (dia ? 2 : 1) > A) inside = false; // yazı daireye sığmaz
  const ra = readable(t), up = XY(-Math.sin(ra), Math.cos(ra));
  const vo = (th) => (tb ? (th && Math.abs(Math.sin(ra)) > 1e-6 ? 0 : vOffset(pen, tb, 1)) : 0);
  if (inside) {
    const th = dv(e, 'DIMTIH'), rot = th ? 0 : ra, off = vo(th), mid = dia ? c : lerp(c, tip, 0.5);
    const tc = e._txtPt || add(mid, up, off);
    const s = (tc.x - c.x) * u.x + (tc.y - c.y) * u.y, d = Math.abs((tc.x - c.x) * -u.y + (tc.y - c.y) * u.x);
    const half = (Math.abs(Math.cos(rot - t)) * w + Math.abs(Math.sin(rot - t)) * (tb?.h || 0)) / 2 + g, hv = tb ? (Math.abs(Math.sin(rot - t)) * w + Math.abs(Math.cos(rot - t)) * tb.h) / 2 : 0;
    const s0 = dia ? -r + pen.cut(0) : 0, s1 = r - pen.cut(1);
    if (tb && d < hv + g * 0.5) { if (s - half > s0) pen.line('D', add(c, u, s0), add(c, u, Math.min(s1, s - half))); if (s + half < s1) pen.line('D', add(c, u, Math.max(s0, s + half)), add(c, u, s1)); } else pen.line('D', add(c, u, s0), add(c, u, s1));
    if (e._txtPt && dv(e, 'DIMTMOVE') === 1 && d > hv + g) {
      const start = add(c, u, Math.min(s1, Math.max(s0, s)));
      pen.line('D', start, lerp(tc, start, Math.min(1, (hv + g) / hyp(start, tc))));
    }
    pen.head(1, tip, t); if (dia) pen.head(0, opp, t + Math.PI, t);
    pen.text(tb, tc, rot);
    return;
  }
  const far = Math.max(L, r + 2 * a), thru = !!dv(e, 'DIMTOFL'), th = dv(e, 'DIMTOH'), sx = Math.cos(t) >= -1e-9 ? 1 : -1;
  if (thru) { // çizgi dairenin içinden geçer, oklar içeriden
    pen.line('D', dia ? add(opp, u, pen.cut(0)) : c, add(tip, u, -pen.cut(1)));
    pen.head(1, tip, t); if (dia) pen.head(0, opp, t + Math.PI, t);
  } else {
    pen.head(1, tip, t + Math.PI, t);
    for (const [x, y] of centerLines(c, r, cen)) pen.line('D', x, y);
  }
  const from = thru ? tip : add(tip, u, pen.cut(1));
  if (!tb) { pen.line('D', from, add(c, u, far)); return; }
  if (e._txtPt) {
    const q = e._txtPt, rot = th ? 0 : ra, tm = dv(e, 'DIMTMOVE');
    const end = add(c, u, far);
    if (tm === 0) pen.line('D', from, add(q, u, -Math.min(w / 2 + g, Math.max(0, L - hyp(from, c)))));
    else {
      pen.line('D', from, end);
      if (tm === 1 && hyp(end, q) > 1e-9) pen.line('D', end, lerp(q, end, Math.min(1, (tb.h / 2 + g) / hyp(end, q))));
    }
    pen.text(tb, q, rot); return;
  }
  const F = add(c, u, far);
  if (th && Math.abs(Math.sin(t)) > Math.sin(Math.PI / 12)) { // yatay yazı: kısa yatay kılavuz ayağı
    const off = vOffset(pen, tb, 1), k = add(F, XY(sx, 0), a), at = XY(k.x + sx * (g + w / 2), k.y + off);
    pen.line('D', from, F, off ? XY(at.x + (sx * w) / 2, F.y) : k); pen.text(tb, at, 0);
  } else {
    const rot = th ? 0 : ra, off = vo(th), at = add(add(F, u, g + w / 2), up, off);
    pen.line('D', from, off ? add(F, u, g + w) : F); pen.text(tb, at, rot);
  }
}

/** Kırıklı yarıçap (DIMJOGGED): _ovr sahte merkez, _jogPt kırığın yeri */
function drawJogged(pen) {
  const { e, o } = pen, c = e.centerPoint, p = e.arcPoint, r = e.radius ?? hyp(p, c), t = Math.atan2(p.y - c.y, p.x - c.x), u = ang(t), n = XY(-u.y, u.x);
  const tip = add(c, u, r), O = e._ovr || c, d = (O.x - tip.x) * n.x + (O.y - tip.y) * n.y; // sahte merkezin dik kaçıklığı
  const L = (tip.x - O.x) * u.x + (tip.y - O.y) * u.y, jp = e._jogPt || lerp(O, tip, 0.5);
  const k = Math.sign(L) * Math.min(Math.abs(d) / Math.tan((dv(e, 'DIMJOGANG') * Math.PI) / 180) / 2, Math.abs(L) / 4);
  const s = Math.min(Math.max((jp.x - O.x) * u.x + (jp.y - O.y) * u.y, Math.min(k, L - k)), Math.max(k, L - k));
  const j2 = add(O, u, s - k), j1 = add(tip, u, s + k - L); // j2: sahte merkez çizgisinde, j1: uç çizgisinde
  pen.line('D', O, j2, j1, add(tip, u, -pen.cut(1)));
  pen.head(1, tip, t);
  const tb = textBlock(e, dimString(e, r, { symbol: 'R' }).replace('\\X', ' '), o);
  if (!tb) return;
  const ra = readable(t), up = XY(-Math.sin(ra), Math.cos(ra)), rot = dv(e, 'DIMTIH') ? 0 : ra;
  pen.text(tb, e._txtPt || add(lerp(j1, tip, 0.45), up, pen.g + tb.h / 2), rot);
}

/** Koordinat. _ordA: ölçülen X ekseninin dünyadaki açısı (DXF 51'in eksisi; yok = 0) — döndürülmüş KKS'de çizilen ve sonradan döndürülen / aynalanan ölçü */
export const ordLocal = (e, p) => { const A = e._ordA || 0, b = e.basePoint || XY(0, 0), x = p.x - b.x, y = p.y - b.y; return A ? XY(x * Math.cos(A) + y * Math.sin(A), -x * Math.sin(A) + y * Math.cos(A)) : XY(x, y); };
function drawOrdinate(pen) {
  const { e, o, h } = pen, A = e._ordA || 0, b = e.basePoint || XY(0, 0), isY = e._axis === 'Y';
  const loc = (p) => (A ? ordLocal(e, p) : p), W = (x, y) => (A ? XY(b.x + x * Math.cos(A) - y * Math.sin(A), b.y + x * Math.sin(A) + y * Math.cos(A)) : XY(x, y));
  const f = loc(e.firstPoint), t = loc(e.textPoint), v = ordLocal(e, e.firstPoint);
  const tb = textBlock(e, dimString(e, isY ? v.y : v.x).replace('\\X', ' '), o), ex = pen.exo, g = pen.g;
  const eps = 1e-9 * (A ? Math.max(1, Math.abs(f.x), Math.abs(f.y)) : 1);
  if (isY) {
    const s = Math.sign(t.x - f.x) || 1, k = t.x - s * h * 1.2, straight = Math.abs(t.y - f.y) < eps;
    if (!dv(e, 'DIMSE1')) pen.line('E', ...(straight ? [W(f.x + s * ex, f.y), W(t.x, t.y)] : [W(f.x + s * ex, f.y), W(k - s * h * 0.6, f.y), W(k, t.y), W(t.x, t.y)]));
    if (tb) pen.text(tb, e._txtPt || W(t.x + s * (g + tb.w / 2), t.y), A ? readable(A) : 0);
  } else {
    const s = Math.sign(t.y - f.y) || 1, k = t.y - s * h * 1.2, straight = Math.abs(t.x - f.x) < eps;
    if (!dv(e, 'DIMSE1')) pen.line('E', ...(straight ? [W(f.x, f.y + s * ex), W(t.x, t.y)] : [W(f.x, f.y + s * ex), W(f.x, k - s * h * 0.6), W(t.x, k), W(t.x, t.y)]));
    if (tb) pen.text(tb, e._txtPt || W(t.x, t.y + s * (g + tb.w / 2)), A ? readable(A + Math.PI / 2) : Math.PI / 2);
  }
}

/** DIMBREAK: _brk = [{x, y, r}] daireleri içinde kalan çizgi parçaları çıkarılır (yazı ve ok etkilenmez) */
function applyBreaks(parts, brk) {
  const out = [];
  for (const p of parts) {
    if (p.k !== 'pl' || p.part === 'T' || p.arrow) { out.push(p); continue; }
    let run = [];
    const flush = () => { if (run.length >= 4) out.push({ ...p, pts: run }); run = []; };
    for (let i = 0; i + 3 < p.pts.length; i += 2) {
      const [x0, y0, x1, y1] = p.pts.slice(i, i + 4), dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy, cuts = [];
      if (!L2) continue;
      for (const b of brk) {
        const m = ((b.x - x0) * dx + (b.y - y0) * dy) / L2, d2 = (x0 + dx * m - b.x) ** 2 + (y0 + dy * m - b.y) ** 2;
        if (d2 < b.r * b.r) { const k = Math.sqrt((b.r * b.r - d2) / L2); if (m + k > 0 && m - k < 1) cuts.push([Math.max(0, m - k), Math.min(1, m + k)]); }
      }
      cuts.sort((q, w) => q[0] - w[0]);
      let t = 0;
      const seg = (u, v) => { if (v - u < 1e-9) return; if (u > 0 || !run.length) { flush(); run = [x0 + dx * u, y0 + dy * u]; } run.push(x0 + dx * v, y0 + dy * v); };
      for (const [u, v] of cuts) { seg(t, u); if (v > t) { flush(); t = v; } }
      seg(t, 1);
    }
    flush();
  }
  return out;
}

/**
 * Ölçünün çizim parçaları.
 * @param {object} e yerel ölçü
 * @param {{measure:(s:string, h:number)=>number, font?:{wf?:number}}} o
 */
export function dimParts(e, o) {
  const pen = new Pen(e, o), k = e._kind;
  if (k === 'rad' || k === 'dia') drawRadial(pen);
  else if (k === 'ang' || k === 'arclen') drawArc(pen);
  else if (k === 'ord') drawOrdinate(pen);
  else if (k === 'jog') drawJogged(pen);
  else drawLinear(pen);
  return e._brk?.length ? applyBreaks(pen.out, e._brk) : pen.out;
}

/** Yazının ortası ve kutusu (DIMTEDIT, tutamaç, kılıf hesapları) ya da null */
export function dimTextBox(e, o) {
  const tx = dimParts(e._insp ? { ...e, _insp: undefined } : e, o).filter((p) => p.k === 'text'); // denetim etiketi / oranı yazının ortasını kaydırmaz
  if (!tx.length) return null;
  if (tx.length === 1 && tx[0].va === 'middle') return { x: tx[0].x, y: tx[0].y, rot: tx[0].rot, w: o.measure(tx[0].str, tx[0].h) * (tx[0].wf || 1), h: tx[0].h };
  const c = Math.cos(tx[0].rot), s = Math.sin(tx[0].rot);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const g of tx) { const u = g.x * c + g.y * s, v = -g.x * s + g.y * c, w = o.measure(g.str, g.h) * (g.wf || 1), mid = g.va === 'middle'; u0 = Math.min(u0, mid ? u - w / 2 : u); u1 = Math.max(u1, mid ? u + w / 2 : u + w); v0 = Math.min(v0, mid ? v - g.h / 2 : v); v1 = Math.max(v1, mid ? v + g.h / 2 : v + g.h); }
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { x: u * c - v * s, y: u * s + v * c, rot: tx[0].rot, w: u1 - u0, h: v1 - v0 };
}
