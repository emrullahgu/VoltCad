// Ü2.2 OLE önizleme — Enhanced Metafile (EMF, [MS-EMF]) yorumlayıcısı → çizim öğeleri (src/ole/gdi.js). Saf mantık, DOM yok.
// Office'in (Excel tablosu, Word belgesi) OLE önizlemesi çoğunlukla EMF'tir. Desteklenen: eşleme kipleri (MM_TEXT, sabit ölçekli
// kipler, ISOTROPIC/ANISOTROPIC), dünya dönüşümü, kalem/fırça/yazı tipi (hazır nesneler dahil), çoklu çizgi/çokgen (16/32 bit),
// Bezier, dikdörtgen/elips/yay, yollar (BeginPath…FillPath/StrokePath), ExtTextOutW/A ve SmallTextOut (ETO_OPAQUE arka planı),
// StretchDIBits/BitBlt/StretchBlt (resim; bit eşlemsiz BitBlt PATCOPY dolgu). EMF+ açıklama kayıtları yok sayılır (çift kipte
// GDI kayıtları zaten vardır). Kırpma yok sayılır. Kayıt/nokta/öğe sayısı sınırlı; bozuk kayıtta durur.
import { Sink, colorRef, ellipseRing, arcPoints, bezierTo, roundRectRing, textAlign, fontEm, faceName, decodeAnsi } from './gdi.js';
import { parseDib } from './dib.js';

/** EMR_HEADER + " EMF" imzası */
export function looksLikeEmf(u8, off = 0) {
  if (!u8 || off + 88 > u8.length) return false;
  const dv = new DataView(u8.buffer, u8.byteOffset + off, u8.byteLength - off);
  return dv.getUint32(0, true) === 1 && dv.getUint32(40, true) === 0x464d4520 && dv.getUint32(4, true) >= 88;
}

const STOCK = {
  0: { t: 'brush', style: 0, c: '#ffffff' }, 1: { t: 'brush', style: 0, c: '#c0c0c0' }, 2: { t: 'brush', style: 0, c: '#808080' },
  3: { t: 'brush', style: 0, c: '#404040' }, 4: { t: 'brush', style: 0, c: '#000000' }, 5: { t: 'brush', style: 1, c: '#000000' },
  6: { t: 'pen', style: 0, w: 0, c: '#ffffff' }, 7: { t: 'pen', style: 0, w: 0, c: '#000000' }, 8: { t: 'pen', style: 5, w: 0, c: '#000000' },
  18: { t: 'brush', style: 0, c: '#ffffff' }, 19: { t: 'pen', style: 0, w: 0, c: '#000000' },
};
const MM_UNIT = { 2: 0.1, 3: 0.01, 4: 0.254, 5: 0.0254, 6: 25.4 / 1440 }; // mm / mantıksal birim
const ID = { m11: 1, m12: 0, m21: 0, m22: 1, dx: 0, dy: 0 };
const xmul = (A, B) => ({
  m11: A.m11 * B.m11 + A.m12 * B.m21, m12: A.m11 * B.m12 + A.m12 * B.m22,
  m21: A.m21 * B.m11 + A.m22 * B.m21, m22: A.m21 * B.m12 + A.m22 * B.m22,
  dx: A.dx * B.m11 + A.dy * B.m21 + B.dx, dy: A.dx * B.m12 + A.dy * B.m22 + B.dy,
});

/**
 * @param {Uint8Array} u8 EMF baytları
 * @param {object} [limits] Sink sınırları
 * @returns {{items: object[], frame: number[], truncated: boolean}|null}
 */
export function parseEmf(u8, limits = {}) {
  try { return run(u8, limits); } catch { return null; }
}

function run(u8, limits) {
  if (!looksLikeEmf(u8)) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const I32 = (o) => (o + 4 <= u8.length ? dv.getInt32(o, true) : 0);
  const U32 = (o) => (o + 4 <= u8.length ? dv.getUint32(o, true) : 0);
  const F32 = (o) => (o + 4 <= u8.length ? dv.getFloat32(o, true) : 0);
  const devCx = I32(72), devCy = I32(76), mmCx = I32(80), mmCy = I32(84);
  const pxmX = devCx > 0 && mmCx > 0 ? devCx / mmCx : 96 / 25.4, pxmY = devCy > 0 && mmCy > 0 ? devCy / mmCy : 96 / 25.4;
  const bounds = [I32(8), I32(12), I32(16) + 1, I32(20) + 1];
  const rf = [I32(24), I32(28), I32(32), I32(36)];
  let frame = rf[2] > rf[0] && rf[3] > rf[1] ? [rf[0] * pxmX / 100, rf[1] * pxmY / 100, rf[2] * pxmX / 100, rf[3] * pxmY / 100] : null;
  if (!frame && bounds[2] > bounds[0] && bounds[3] > bounds[1]) frame = bounds;

  const sink = new Sink(limits);
  const objs = new Map();
  let st = { pen: STOCK[7], brush: STOCK[0], font: null, tc: '#000000', bk: '#ffffff', bkMode: 2, align: 0, pos: [0, 0], mode: 1,
    wo: [0, 0], we: [1, 1], vo: [0, 0], ve: [1, 1], xf: { ...ID } };
  const stack = [];
  let path = null; // {figs: [{pts, closed}], cur}

  // mantıksal → aygıt
  const dev = (x, y) => {
    const f = st.xf;
    const wx = x * f.m11 + y * f.m21 + f.dx, wy = x * f.m12 + y * f.m22 + f.dy;
    if (st.mode === 1) return [wx - st.wo[0] + st.vo[0], wy - st.wo[1] + st.vo[1]];
    const u = MM_UNIT[st.mode];
    if (u) return [(wx - st.wo[0]) * u * pxmX + st.vo[0], -(wy - st.wo[1]) * u * pxmY + st.vo[1]];
    const sx = st.we[0] ? st.ve[0] / st.we[0] : 1, sy = st.we[1] ? st.ve[1] / st.we[1] : 1;
    return [(wx - st.wo[0]) * sx + st.vo[0], (wy - st.wo[1]) * sy + st.vo[1]];
  };
  const P = (flat) => { const o = new Array(flat.length); for (let i = 0; i < flat.length; i += 2) { const d = dev(flat[i], flat[i + 1]); o[i] = d[0]; o[i + 1] = d[1]; } return o; };
  const vecLen = (x, y) => { const a = dev(0, 0), b = dev(x, y); return Math.hypot(b[0] - a[0], b[1] - a[1]); };
  const penW = () => vecLen(st.pen.w || 0, 0);
  const stroke = (pts, closed) => { if (st.pen.style !== 5) sink.line(P(pts), closed, st.pen.c, penW()); };
  const fillR = (rings) => { if (st.brush.style === 0) sink.fill(rings.map(P), st.brush.c); };
  const shape = (ring) => {
    if (path) { path.figs.push({ pts: ring, closed: true }); path.cur = null; return; }
    fillR([ring]); stroke(ring, true);
  };
  const rect = (l, t, r, b) => [l, t, r, t, r, b, l, b];
  const lineTo = (pts) => { // geçerli konumdan devam eden çizgi (yol içinde figüre eklenir)
    if (path) {
      if (!path.cur) { path.cur = { pts: [st.pos[0], st.pos[1]], closed: false }; path.figs.push(path.cur); }
      for (const v of pts) path.cur.pts.push(v);
    } else stroke([st.pos[0], st.pos[1], ...pts], false);
    if (pts.length >= 2) st.pos = [pts[pts.length - 2], pts[pts.length - 1]];
  };
  // u2-2-ole-onizleme-fix: noktalar kaydın kendi sonunu (end) aşmaz — küçük kayıtta büyük sayı iddiası dosyanın geri kalanını okumasın
  const readPts = (o, n, small, end) => { const sz = small ? 4 : 8; n = Math.min(n, Math.max(0, Math.floor((end - o) / sz))); const out = []; for (let k = 0; k < n; k++) out.push(small ? dv.getInt16(o + k * sz, true) : I32(o + k * sz), small ? dv.getInt16(o + k * sz + 2, true) : I32(o + k * sz + 4)); return out; };
  const bez = (x0, y0, pts) => { const out = []; for (let k = 0; k + 5 < pts.length; k += 6) { bezierTo(out, x0, y0, pts[k], pts[k + 1], pts[k + 2], pts[k + 3], pts[k + 4], pts[k + 5]); x0 = pts[k + 4]; y0 = pts[k + 5]; } return out; };
  const maxPts = sink.lim.maxPoints;

  let off = 0, recs = 0;
  while (off + 8 <= u8.length && recs++ < sink.lim.maxRecords && !sink.full) { // sınır dolunca dur (u2-2-ole-onizleme-fix)
    const type = U32(off), size = U32(off + 4);
    if (size < 8 || size % 4 || off + size > u8.length) break;
    const r = off, end = off + size;
    switch (type) {
      case 14: off = u8.length; continue; // EOF
      case 9: st.we = [I32(r + 8), I32(r + 12)]; break; // SETWINDOWEXTEX
      case 10: st.wo = [I32(r + 8), I32(r + 12)]; break; // SETWINDOWORGEX
      case 11: st.ve = [I32(r + 8), I32(r + 12)]; break; // SETVIEWPORTEXTEX
      case 12: st.vo = [I32(r + 8), I32(r + 12)]; break; // SETVIEWPORTORGEX
      case 17: st.mode = U32(r + 8) || 1; break; // SETMAPMODE
      case 18: st.bkMode = U32(r + 8); break;
      case 22: st.align = U32(r + 8); break;
      case 24: st.tc = colorRef(U32(r + 8)); break;
      case 25: st.bk = colorRef(U32(r + 8)); break;
      case 27: st.pos = [I32(r + 8), I32(r + 12)]; if (path) path.cur = null; break; // MOVETOEX
      case 33: if (stack.length < 256) stack.push({ ...st, pos: [...st.pos], xf: { ...st.xf } }); break; // SAVEDC
      case 34: { const n = I32(r + 8); if (n < 0) { for (let k = n; k < 0 && stack.length; k++) st = stack.pop(); } break; } // RESTOREDC
      case 35: st.xf = { m11: F32(r + 8), m12: F32(r + 12), m21: F32(r + 16), m22: F32(r + 20), dx: F32(r + 24), dy: F32(r + 28) }; break;
      case 36: { // MODIFYWORLDTRANSFORM
        const x = { m11: F32(r + 8), m12: F32(r + 12), m21: F32(r + 16), m22: F32(r + 20), dx: F32(r + 24), dy: F32(r + 28) }, m = U32(r + 32);
        st.xf = m === 1 ? { ...ID } : m === 2 ? xmul(x, st.xf) : m === 3 ? xmul(st.xf, x) : m === 4 ? x : st.xf;
        if (![st.xf.m11, st.xf.m12, st.xf.m21, st.xf.m22, st.xf.dx, st.xf.dy].every(Number.isFinite)) st.xf = { ...ID };
        break;
      }
      case 37: { // SELECTOBJECT
        const ih = U32(r + 8);
        const o = ih & 0x80000000 ? STOCK[ih & 0x7fffffff] || (ih & 0x7fffffff) >= 10 && (ih & 0x7fffffff) <= 17 && { t: 'font', h: -12 } : objs.get(ih);
        if (o?.t === 'pen') st.pen = o; else if (o?.t === 'brush') st.brush = o; else if (o?.t === 'font') st.font = o.h === -12 && !o.ff ? null : o;
        break;
      }
      case 38: objs.set(U32(r + 8), { t: 'pen', style: U32(r + 12) & 15, w: Math.abs(I32(r + 16)), c: colorRef(U32(r + 24)) }); break; // CREATEPEN
      case 95: { // EXTCREATEPEN
        const style = U32(r + 28), bs = U32(r + 36);
        objs.set(U32(r + 8), { t: 'pen', style: bs === 1 ? 5 : style & 15, w: style & 0x10000 ? U32(r + 32) : 0, c: colorRef(U32(r + 40)) });
        break;
      }
      case 39: objs.set(U32(r + 8), { t: 'brush', style: U32(r + 12) === 0 ? 0 : 1, c: colorRef(U32(r + 16)) }); break; // CREATEBRUSHINDIRECT
      case 93: case 94: objs.set(U32(r + 8), { t: 'brush', style: 1, c: '#000000' }); break; // desenli fırçalar: dolgusuz
      case 82: { // EXTCREATEFONTINDIRECTW
        let face = '';
        for (let k = 0; k < 32 && r + 40 + k * 2 + 2 <= end; k++) { const ch = dv.getUint16(r + 40 + k * 2, true); if (!ch) break; face += String.fromCharCode(ch); }
        objs.set(U32(r + 8), { t: 'font', h: I32(r + 12), esc: I32(r + 20), weight: I32(r + 28), it: !!u8[r + 32], cs: u8[r + 35], ff: faceName(face) });
        break;
      }
      case 40: objs.delete(U32(r + 8)); break; // DELETEOBJECT
      case 54: lineTo([I32(r + 8), I32(r + 12)]); break; // LINETO
      case 2: case 3: case 4: case 5: case 6: case 85: case 86: case 87: case 88: case 89: { // POLYBEZIER/POLYGON/POLYLINE/…TO (32/16 bit)
        const small = type >= 85, n = Math.min(U32(r + 24), maxPts);
        const pts = readPts(r + 28, n, small, end);
        const k = small ? type - 83 : type; // 2 bezier, 3 polygon, 4 polyline, 5 bezierto, 6 polylineto
        if (k === 3) shape(pts);
        else if (k === 4) { if (path) { path.cur = { pts, closed: false }; path.figs.push(path.cur); st.pos = pts.slice(-2); } else stroke(pts, false); }
        else if (k === 6) lineTo(pts);
        else if (k === 2) { if (pts.length >= 8) { const b = [pts[0], pts[1], ...bez(pts[0], pts[1], pts.slice(2))]; if (path) { path.cur = { pts: b, closed: false }; path.figs.push(path.cur); st.pos = b.slice(-2); } else stroke(b, false); } }
        else if (k === 5) lineTo(bez(st.pos[0], st.pos[1], pts));
        break;
      }
      case 7: case 8: case 90: case 91: { // POLYPOLYLINE / POLYPOLYGON (32/16 bit)
        const small = type >= 90, np = Math.min(U32(r + 24), 10000, Math.max(0, (end - r - 32) >> 2)), tot = Math.min(U32(r + 28), maxPts);
        const counts = []; for (let k = 0; k < np; k++) counts.push(U32(r + 32 + k * 4));
        const all = readPts(r + 32 + np * 4, tot, small, end);
        const rings = []; let q = 0;
        for (const c of counts) { rings.push(all.slice(q, q + c * 2)); q += c * 2; if (q >= all.length) break; }
        const closed = type === 8 || type === 91;
        if (path) for (const g of rings) path.figs.push({ pts: g, closed });
        else { if (closed) fillR(rings); for (const g of rings) stroke(g, closed); }
        break;
      }
      case 43: shape(rect(I32(r + 8), I32(r + 12), I32(r + 16), I32(r + 20))); break; // RECTANGLE
      case 44: shape(roundRectRing(I32(r + 8), I32(r + 12), I32(r + 16), I32(r + 20), I32(r + 24), I32(r + 28))); break; // ROUNDRECT
      case 42: shape(ellipseRing(I32(r + 8), I32(r + 12), I32(r + 16), I32(r + 20))); break; // ELLIPSE
      case 45: case 46: case 47: { // ARC / CHORD / PIE
        const l = I32(r + 8), t = I32(r + 12), rr = I32(r + 16), b = I32(r + 20);
        const a = arcPoints(l, t, rr, b, I32(r + 24), I32(r + 28), I32(r + 32), I32(r + 36));
        if (a.length < 4) break;
        if (type === 45) { if (path) { path.figs.push({ pts: a, closed: false }); path.cur = null; } else stroke(a, false); }
        else shape(type === 47 ? [...a, (l + rr) / 2, (t + b) / 2] : a);
        break;
      }
      case 59: path = { figs: [], cur: null }; break; // BEGINPATH
      case 60: break; // ENDPATH (yol FillPath/StrokePath ile tüketilir)
      case 61: if (path?.cur) { path.cur.closed = true; path.cur = null; } break; // CLOSEFIGURE
      case 68: path = null; break; // ABORTPATH
      case 62: case 63: case 64: { // FILLPATH / STROKEANDFILLPATH / STROKEPATH
        if (!path) break;
        const figs = path.figs; path = null;
        if (type !== 64) fillR(figs.map((f) => f.pts));
        if (type !== 62) for (const f of figs) stroke(f.pts, f.closed || type === 63);
        break;
      }
      case 83: case 84: { // EXTTEXTOUTA / EXTTEXTOUTW
        const e = r + 36, n = Math.min(U32(e + 8), 8192), offStr = U32(e + 12), opts = U32(e + 16), offDx = U32(e + 36);
        if ((opts & 2) && st.bk) { const l = I32(e + 20), t = I32(e + 24), rr = I32(e + 28), b = I32(e + 32); if (rr > l && b > t) sink.fill([P(rect(l, t, rr, b))], st.bk); }
        const so = r + offStr;
        if (!offStr || so >= end) break;
        let s;
        if (type === 84) { s = ''; for (let k = 0; k < n && so + k * 2 + 2 <= end; k++) s += String.fromCharCode(dv.getUint16(so + k * 2, true)); }
        else s = decodeAnsi(u8.subarray(so, Math.min(end, so + n)), st.font?.cs);
        let adv = 0;
        const step = opts & 0x2000 ? 8 : 4;
        if (offDx && r + offDx + n * step <= end) for (let k = 0; k < n; k++) adv += I32(r + offDx + k * step);
        text(s, I32(e), I32(e + 4), adv);
        break;
      }
      case 108: { // SMALLTEXTOUT
        const n = Math.min(U32(r + 16), 8192), opts = U32(r + 20);
        let q = r + 36;
        if (!(opts & 0x100)) { const l = I32(q), t = I32(q + 4), rr = I32(q + 8), b = I32(q + 12); if ((opts & 2) && rr > l && b > t) sink.fill([P(rect(l, t, rr, b))], st.bk); q += 16; }
        let s = '';
        if (opts & 0x200) s = decodeAnsi(u8.subarray(q, Math.min(end, q + n)), st.font?.cs);
        else for (let k = 0; k < n && q + k * 2 + 2 <= end; k++) s += String.fromCharCode(dv.getUint16(q + k * 2, true));
        text(s, I32(r + 8), I32(r + 12), 0);
        break;
      }
      case 81: { // STRETCHDIBITS
        const offBmi = U32(r + 48), cbBmi = U32(r + 52), offBits = U32(r + 56), cbBits = U32(r + 60);
        image(I32(r + 24), I32(r + 28), I32(r + 72), I32(r + 76), r, end, offBmi, cbBmi, offBits, cbBits);
        break;
      }
      case 76: case 77: { // BITBLT / STRETCHBLT
        const x = I32(r + 24), y = I32(r + 28), cx = I32(r + 32), cy = I32(r + 36), rop = U32(r + 40);
        const offBmi = U32(r + 84), cbBmi = U32(r + 88), offBits = U32(r + 92), cbBits = U32(r + 96);
        if (!cbBmi) {
          const c = rop === 0x00ff0062 ? '#ffffff' : rop === 0x00000042 ? '#000000' : rop === 0x00f00021 && st.brush.style === 0 ? st.brush.c : null;
          if (c && cx && cy) sink.fill([P(rect(x, y, x + cx, y + cy))], c);
        } else image(x, y, cx, cy, r, end, offBmi, cbBmi, offBits, cbBits);
        break;
      }
      default: break; // kırpma, EMF+ açıklamaları, palet ve diğerleri: yok sayılır
    }
    off = end;
  }
  if (sink.full && off + 8 <= u8.length && U32(off) !== 14) sink.truncated = true; // sınırda durdu, kayıt kaldı

  function text(s, x, y, adv) {
    if (!s || !s.replace(/[\s\0]/g, '')) return;
    const f = st.font;
    if (st.align & 1) { x = st.pos[0]; y = st.pos[1]; } // TA_UPDATECP
    const o = dev(x, y), ux = dev(x + 1, y);
    const base = Math.atan2(-(ux[1] - o[1]), ux[0] - o[0]); // dönüşümün görsel açısı
    const em = vecLen(0, fontEm(f?.h ?? -12));
    const { ha, vOff } = textAlign(st.align);
    sink.text({ x: o[0], y: o[1], a: base + ((f?.esc || 0) / 10) * (Math.PI / 180), em, vOff, s: s.replace(/\0+$/, ''), ha, c: st.tc, ff: f?.ff || null, it: !!f?.it,
      adv: vecLen(Math.abs(adv), 0) });
  }
  function image(x, y, cx, cy, r, end, offBmi, cbBmi, offBits, cbBits) {
    if (!cbBmi || !cx || !cy || r + offBmi + cbBmi > end || r + offBits + cbBits > end) return;
    const maxPixels = sink.imageBudget(); // u2-2-ole-onizleme-fix: yer/piksel bütçesi çözmeden önce denetlenir
    if (!maxPixels) return;
    const img = parseDib(u8.subarray(r + offBmi, r + offBmi + cbBmi), { bits: u8.subarray(r + offBits, r + offBits + cbBits), maxPixels });
    if (!img) return;
    const o = dev(x, y), a = dev(x + cx, y), b = dev(x, y + cy);
    sink.image(o, [a[0] - o[0], a[1] - o[1]], [b[0] - o[0], b[1] - o[1]], img);
  }

  if (!frame) frame = sink.extents();
  if (!frame) return null;
  return { items: sink.items, frame, truncated: sink.truncated };
}
