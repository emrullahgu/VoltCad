// Ü2.2 OLE önizleme — Windows Metafile (WMF, [MS-WMF]) yorumlayıcısı → çizim öğeleri (src/ole/gdi.js). Saf mantık, DOM yok.
// OLE "CF_METAFILEPICT" önizlemesi (Excel/Word eski sürümleri) bu biçimdedir. Desteklenen kayıtlar: pencere/görüntü alanı,
// kalem/fırça/yazı tipi nesneleri, MoveTo/LineTo, Polyline/Polygon/PolyPolygon, Rectangle/RoundRect/Ellipse, Arc/Chord/Pie,
// TextOut/ExtTextOut (ETO_OPAQUE arka planı), PatBlt, StretchDIB/DIBStretchBlt/DIBBitBlt (resim), SaveDC/RestoreDC.
// Kırpma bölgeleri ve tarama desenleri yok sayılır. Kayıt sayısı, nokta ve öğe sayısı sınırlıdır; bozuk kayıtta durur.
import { Sink, colorRef, ellipseRing, arcPoints, roundRectRing, textAlign, fontEm, faceName, decodeAnsi } from './gdi.js';
import { parseDib } from './dib.js';

export const WMF_PLACEABLE_KEY = 0x9ac6cdd7;

/** Yerleştirilebilir başlık ya da standart META_HEADER ile başlıyor mu */
export function looksLikeWmf(u8, off = 0) {
  if (!u8 || off + 18 > u8.length) return false;
  const dv = new DataView(u8.buffer, u8.byteOffset + off, u8.byteLength - off);
  if (dv.getUint32(0, true) === WMF_PLACEABLE_KEY) return off + 40 <= u8.length;
  const type = dv.getUint16(0, true), hs = dv.getUint16(2, true), ver = dv.getUint16(4, true);
  return (type === 1 || type === 2) && hs === 9 && (ver === 0x0300 || ver === 0x0100);
}

/**
 * @param {Uint8Array} u8 WMF baytları (yerleştirilebilir başlıklı ya da başlıksız)
 * @param {object} [limits] Sink sınırları
 * @returns {{items: object[], frame: number[], truncated: boolean}|null} frame: [x0,y0,x1,y1] aygıt (işaretli: y yukarı pencere ters)
 */
export function parseWmf(u8, limits = {}) {
  try { return run(u8, limits); } catch { return null; }
}

function run(u8, limits) {
  if (!looksLikeWmf(u8)) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = 0, bbox = null;
  if (dv.getUint32(0, true) === WMF_PLACEABLE_KEY) {
    const l = dv.getInt16(6, true), t = dv.getInt16(8, true), r = dv.getInt16(10, true), b = dv.getInt16(12, true);
    if (l !== r && t !== b) bbox = [l, t, r, b];
    off = 22;
  }
  const hdrWords = dv.getUint16(off + 2, true);
  off += hdrWords * 2;
  const sink = new Sink(limits);
  // Nesne tablosu: GDI gibi en küçük boş yuva. u2-2-ole-onizleme-fix: doğrusal indexOf yerine boşaltılan yuvalar için en küçük
  // yığın + hiç kullanılmamış yuva sayacı (her CREATE*/DELETEOBJECT O(log n); dolu tabloda 500k kayıt karesel yavaşlamaz).
  const objs = [], free = [];
  let fresh = 0;
  const heapPush = (v) => { let i = free.push(v) - 1; while (i > 0) { const q = (i - 1) >> 1; if (free[q] <= v) break; free[i] = free[q]; i = q; } free[i] = v; };
  const heapPop = () => {
    const top = free[0], last = free.pop();
    if (free.length) { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i, mv = last; if (l < free.length && free[l] < mv) { m = l; mv = free[l]; } if (r < free.length && free[r] < mv) m = r; if (m === i) break; free[i] = free[m]; i = m; } free[i] = last; }
    return top;
  };
  const addObj = (o) => { let i; if (free.length) i = heapPop(); else if (fresh < 65535) i = fresh++; else return; objs[i] = o; };
  let st = { pen: { style: 0, w: 0, c: '#000000' }, brush: { style: 0, c: '#ffffff' }, font: null, tc: '#000000', bk: '#ffffff', bkMode: 2,
    align: 0, pos: [0, 0], win: { ox: 0, oy: 0, ex: 0, ey: 0 }, poly: 1 };
  const stack = [];
  let ref = null; // ilk pencere (çerçeve)
  const X = (x) => (ref && st.win.ex ? (x - st.win.ox) * (ref.ex / st.win.ex) + ref.ox : x - st.win.ox + (ref ? ref.ox : st.win.ox));
  const Y = (y) => (ref && st.win.ey ? (y - st.win.oy) * (ref.ey / st.win.ey) + ref.oy : y - st.win.oy + (ref ? ref.oy : st.win.oy));
  const SX = () => (ref && st.win.ex ? Math.abs(ref.ex / st.win.ex) : 1), SY = () => (ref && st.win.ey ? Math.abs(ref.ey / st.win.ey) : 1);
  const P = (flat) => { const o = new Array(flat.length); for (let i = 0; i < flat.length; i += 2) { o[i] = X(flat[i]); o[i + 1] = Y(flat[i + 1]); } return o; };
  const stroke = (pts, closed) => { if (st.pen.style !== 5) sink.line(P(pts), closed, st.pen.c, st.pen.w * SX()); };
  const fillR = (rings) => { if (st.brush.style === 0) sink.fill(rings.map(P), st.brush.c); };
  const shape = (ring) => { fillR([ring]); stroke(ring, true); };
  const rect = (l, t, r, b) => [l, t, r, t, r, b, l, b];

  let recs = 0;
  const maxRec = sink.lim.maxRecords;
  while (off + 6 <= u8.length && recs++ < maxRec && !sink.full) {
    const size = dv.getUint32(off, true) * 2, fn = dv.getUint16(off + 4, true);
    if (fn === 0 || size < 6 || off + size > u8.length) break; // META_EOF ya da bozuk kayıt
    const p = off + 6, end = off + size;
    const i16 = (k) => (p + k * 2 + 2 <= end ? dv.getInt16(p + k * 2, true) : 0);
    const u16 = (k) => (p + k * 2 + 2 <= end ? dv.getUint16(p + k * 2, true) : 0);
    const u32 = (k) => (p + k * 2 + 4 <= end ? dv.getUint32(p + k * 2, true) : 0);
    switch (fn) {
      case 0x020b: st.win = { ...st.win, oy: i16(0), ox: i16(1) }; break; // SETWINDOWORG
      case 0x020c: { // SETWINDOWEXT
        st.win = { ...st.win, ey: i16(0), ex: i16(1) };
        if (!ref && st.win.ex && st.win.ey) ref = { ...st.win };
        break;
      }
      case 0x0209: st.tc = colorRef(u32(0)); break; // SETTEXTCOLOR
      case 0x0201: st.bk = colorRef(u32(0)); break; // SETBKCOLOR
      case 0x0102: st.bkMode = u16(0); break; // SETBKMODE
      case 0x012e: st.align = u16(0); break; // SETTEXTALIGN
      case 0x0106: st.poly = u16(0); break; // SETPOLYFILLMODE
      case 0x001e: if (stack.length < 256) stack.push({ ...st, win: { ...st.win }, pos: [...st.pos] }); break; // SAVEDC
      case 0x0127: { // RESTOREDC (göreli, negatif)
        let n = i16(0);
        if (n < 0) { while (n++ < 0 && stack.length) st = stack.pop(); } else if (n > 0 && n <= stack.length) { stack.length = n; st = stack.pop(); }
        break;
      }
      case 0x02fa: addObj({ t: 'pen', style: u16(0) & 15, w: Math.abs(i16(1)), c: colorRef(u32(3)) }); break; // CREATEPENINDIRECT
      case 0x02fc: { const style = u16(0); addObj({ t: 'brush', style: style === 0 ? 0 : 1, c: colorRef(u32(1)) }); break; } // CREATEBRUSHINDIRECT (taramalı/desenli: dolgusuz)
      case 0x02fb: { // CREATEFONTINDIRECT
        const nameBytes = u8.subarray(Math.min(p + 18, end), Math.min(p + 50, end));
        addObj({ t: 'font', h: i16(0), esc: i16(2), weight: i16(4), it: !!(u8[p + 10] ?? 0), cs: u8[p + 13] ?? 0, ff: faceName(decodeAnsi(nameBytes)) });
        break;
      }
      case 0x00f7: case 0x01f9: case 0x0142: case 0x06ff: addObj({ t: 'other' }); break; // palet, desen fırçası, bölge: yuva tutar
      case 0x012d: { // SELECTOBJECT
        const o = objs[u16(0)];
        if (o?.t === 'pen') st.pen = o; else if (o?.t === 'brush') st.brush = o; else if (o?.t === 'font') st.font = o;
        break;
      }
      case 0x01f0: { const k = u16(0); if (k < fresh && objs[k]) { objs[k] = null; heapPush(k); } break; } // DELETEOBJECT
      case 0x0214: st.pos = [i16(1), i16(0)]; break; // MOVETO
      case 0x0213: { const x = i16(1), y = i16(0); stroke([st.pos[0], st.pos[1], x, y], false); st.pos = [x, y]; break; } // LINETO
      case 0x0325: case 0x0324: { // POLYLINE / POLYGON
        const n = Math.max(0, Math.min(i16(0), (end - p - 2) >> 2));
        const pts = []; for (let k = 0; k < n; k++) pts.push(i16(1 + k * 2), i16(2 + k * 2));
        if (fn === 0x0325) stroke(pts, false); else shape(pts);
        break;
      }
      case 0x0538: { // POLYPOLYGON
        const np = u16(0);
        if (np * 2 + 2 > end - p) break;
        const counts = []; for (let k = 0; k < np; k++) counts.push(u16(1 + k));
        let q = 1 + np; const rings = [];
        for (const c of counts) { const r = []; for (let k = 0; k < c && p + (q + 2) * 2 <= end; k++, q += 2) r.push(i16(q), i16(q + 1)); rings.push(r); }
        fillR(rings); for (const r of rings) stroke(r, true);
        break;
      }
      case 0x041b: shape(rect(i16(3), i16(2), i16(1), i16(0))); break; // RECTANGLE (b, r, t, l)
      case 0x061c: shape(roundRectRing(i16(5), i16(4), i16(3), i16(2), i16(1), i16(0))); break; // ROUNDRECT (h, w, b, r, t, l)
      case 0x0418: shape(ellipseRing(i16(3), i16(2), i16(1), i16(0))); break; // ELLIPSE
      case 0x0817: case 0x0830: case 0x081a: { // ARC / CHORD / PIE: ye, xe, ys, xs, b, r, t, l
        const l = i16(7), t = i16(6), r = i16(5), b = i16(4);
        const a = arcPoints(l, t, r, b, i16(3), i16(2), i16(1), i16(0));
        if (a.length < 4) break;
        if (fn === 0x0817) { stroke(a, false); break; }
        const ring = fn === 0x081a ? [...a, (l + r) / 2, (t + b) / 2] : a;
        shape(ring);
        break;
      }
      case 0x061d: { // PATBLT: rop, h, w, y, x
        const rop = u32(0), h = i16(2), w = i16(3), y = i16(4), x = i16(5);
        const c = rop === 0x00ff0062 ? '#ffffff' : rop === 0x00000042 ? '#000000' : rop === 0x00f00021 && st.brush.style === 0 ? st.brush.c : null;
        if (c) sink.fill([P(rect(x, y, x + w, y + h))], c);
        break;
      }
      case 0x0521: { // TEXTOUT: len, str…, y, x
        const n = Math.max(0, i16(0));
        const sw = (n + 1) >> 1;
        if (p + 2 + sw * 2 + 4 > end) break;
        const s = decodeAnsi(u8.subarray(p + 2, p + 2 + n), st.font?.cs);
        text(s, i16(2 + sw), i16(1 + sw), 0);
        break;
      }
      case 0x0a32: { // EXTTEXTOUT: y, x, len, opts, [rect], str, [dx]
        const y = i16(0), x = i16(1), n = Math.max(0, i16(2)), opts = u16(3);
        let q = p + 8;
        if (opts & 6) {
          if (q + 8 > end) break;
          const l = dv.getInt16(q, true), t = dv.getInt16(q + 2, true), r = dv.getInt16(q + 4, true), b = dv.getInt16(q + 6, true);
          if (opts & 2) sink.fill([P(rect(l, t, r, b))], st.bk); // ETO_OPAQUE: arka plan
          q += 8;
        }
        if (q + n > end) break;
        const s = decodeAnsi(u8.subarray(q, q + n), st.font?.cs);
        q += n + (n & 1);
        let adv = 0;
        if (q + n * 2 <= end) for (let k = 0; k < n; k++) adv += dv.getInt16(q + k * 2, true);
        text(s, x, y, adv);
        break;
      }
      case 0x0f43: { // STRETCHDIB: rop, usage, sh, sw, sy, sx, dh, dw, dy, dx, DIB
        const dh = i16(7), dw = i16(8), dy = i16(9), dx = i16(10);
        image(dx, dy, dw, dh, u8.subarray(p + 22, end));
        break;
      }
      case 0x0b41: { // DIBSTRETCHBLT ([MS-WMF] 2.3.1.3): rop (32 bit, sözcük 0-1), sh 2, sw 3, sy 4, sx 5, dh 6, dw 7, dy 8, dx 9, DIB sözcük 10
        if (size / 2 <= 3 + 11) break; // bit eşlemsiz sürüm (fazladan ayrılmış alan): resim yok
        image(i16(9), i16(8), i16(7), i16(6), u8.subarray(p + 20, end));
        break;
      }
      case 0x0940: { // DIBBITBLT: rop, sy, sx, h, w, dy, dx, DIB
        if (size / 2 <= 3 + 9) break;
        image(i16(7), i16(6), i16(5), i16(4), u8.subarray(p + 16, end));
        break;
      }
      default: break; // kırpma, ESCAPE, palet ve diğerleri: yok sayılır
    }
    off = end;
  }
  if (sink.full && off + 6 <= u8.length && dv.getUint16(off + 4, true) !== 0) sink.truncated = true; // sınırda durdu, kayıt kaldı

  function text(s, x, y, adv) {
    if (!s || !s.replace(/[\s\0]/g, '')) return;
    const f = st.font;
    const em = fontEm(f?.h ?? -12) * SY();
    const { ha, vOff } = textAlign(st.align);
    if (st.align & 1) { x = st.pos[0]; y = st.pos[1]; } // TA_UPDATECP
    sink.text({ x: X(x), y: Y(y), a: ((f?.esc || 0) / 10) * (Math.PI / 180), em, vOff, s: s.replace(/\0+$/, ''), ha, c: st.tc, ff: f?.ff || null, it: !!f?.it,
      adv: Math.abs(adv) * SX() });
  }
  function image(dx, dy, dw, dh, dib) {
    const maxPixels = sink.imageBudget(); // u2-2-ole-onizleme-fix: yer/piksel bütçesi çözmeden önce denetlenir
    if (!maxPixels) return;
    const img = parseDib(dib, { maxPixels });
    if (!img) return;
    sink.image([X(dx), Y(dy)], [X(dx + dw) - X(dx), 0], [0, Y(dy + dh) - Y(dy)], img);
  }

  const frame = ref ? [ref.ox, ref.oy, ref.ox + ref.ex, ref.oy + ref.ey] : bbox || sink.extents();
  if (!frame) return null;
  return { items: sink.items, frame, truncated: sink.truncated };
}
