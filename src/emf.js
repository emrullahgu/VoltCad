// En küçük EMF (Enhanced Metafile, [MS-EMF]) yazıcı — saf mantık, DOM yok. Word belgesine (src/docx.js) grafiklerin vektörel
// girmesi için: çizgi, çokgen, dolgu, Unicode yazı. Birim: 0,01 mm (MM_ANISOTROPIC; y aşağı).
//
//   emf(w, h, prims) → Uint8Array      w, h mm; prims (mm, sol-alt köşe başlangıçlı, y yukarı — PdfDoc düzeni):
//     {k: 'path', pts, w, stroke: 'r g b' | null, fill: 'r g b' | null, close, dash}
//     {k: 'text', x, y, s, pt, bold, align, color}
import { textUnits } from './pdftext.js';

const U = 100; // 1 mm = 100 mantıksal birim
const rgb = (c) => { const [r, g, b] = String(c || '0 0 0').trim().split(/\s+/).map((v) => Math.round(Math.max(0, Math.min(1, +v || 0)) * 255)); return (r | (g << 8) | (b << 16)) >>> 0; };

export function emf(w, h, prims) {
  const recs = [], W = Math.max(1, Math.ceil(w * U)), H = Math.max(1, Math.ceil(h * U));
  const rec = (type, bytes) => { const n = Math.ceil(bytes / 4) * 4 + 8, b = new Uint8Array(n), v = new DataView(b.buffer); v.setUint32(0, type, true); v.setUint32(4, n, true); recs.push(b); return v; };
  const ints = (type, ...a) => { const v = rec(type, a.length * 4); a.forEach((x, i) => (x < 0 ? v.setInt32(8 + i * 4, x, true) : v.setUint32(8 + i * 4, x, true))); return v; };
  const X = (x) => Math.round(x * U), Y = (y) => Math.round((h - y) * U);
  // nesneler: 1 kalem, 2 fırça, 3 yazı tipi (kullanımdan sonra silinir)
  const STOCK = 0x80000000, NULL_BRUSH = STOCK + 5, NULL_PEN = STOCK + 8;
  const use = (i, make, draw, back) => { make(i); ints(37, i); draw(); ints(37, back >>> 0); ints(40, i); };
  ints(17, 8); ints(9, W, H); ints(11, W, H); // SETMAPMODE anisotropic, WINDOWEXT, VIEWPORTEXT (aygıt birimi = mantıksal birim)
  ints(18, 1); // SETBKMODE saydam
  for (const p of prims) {
    if (p.k === 'path') {
      const pts = p.pts, poly = p.close || p.fill;
      const shape = () => {
        const xs = pts.map((q) => X(q[0])), ys = pts.map((q) => Y(q[1]));
        const v = rec(poly ? 3 : 4, 20 + pts.length * 8); // POLYGON / POLYLINE
        [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((x, i) => v.setInt32(8 + i * 4, x, true));
        v.setUint32(24, pts.length, true);
        pts.forEach((_, i) => { v.setInt32(28 + i * 8, xs[i], true); v.setInt32(32 + i * 8, ys[i], true); });
      };
      const line = (q) => { const v = rec(4, 20 + q.length * 8), xs = q.map((k) => X(k[0])), ys = q.map((k) => Y(k[1])); [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((x, i) => v.setInt32(8 + i * 4, x, true)); v.setUint32(24, q.length, true); q.forEach((_, i) => { v.setInt32(28 + i * 8, xs[i], true); v.setInt32(32 + i * 8, ys[i], true); }); };
      // kesikli kalem EMF'te yalnız saç teli kalınlığında olur (Word çıktısında kaybolurdu): kesikler ayrı düz çizgi olarak yazılır
      const dash = p.stroke && !p.fill && p.dash?.length ? dashes(p.close ? [...pts, pts[0]] : pts, p.dash) : null;
      const pen = (d) => (p.stroke ? use(1, (i) => ints(38, i, 0, Math.max(1, Math.round((p.w || 0.1) * U)), 0, rgb(p.stroke)), dash ? () => dash.forEach(line) : d, NULL_PEN) : (ints(37, NULL_PEN), d()));
      if (p.fill) use(2, (i) => ints(39, i, 0, rgb(p.fill), 0), () => pen(shape), NULL_BRUSH); else { ints(37, NULL_BRUSH); pen(shape); }
    } else if (p.k === 'text' && p.s) {
      const s = String(p.s), em = Math.max(1, Math.round((p.pt / 72) * 25.4 * U)), x = X(p.x), y = Y(p.y);
      use(3, (i) => { // EXTCREATEFONTINDIRECTW (LOGFONTW, 320 baytlık LogFontPanose)
        const v = rec(82, 4 + 320); v.setUint32(8, i, true); v.setInt32(12, -em, true); v.setInt32(28, p.bold ? 700 : 400, true); v.setUint8(35, 1); // DEFAULT_CHARSET
        [...'Arial'].forEach((c, j) => v.setUint16(40 + j * 2, c.charCodeAt(0), true));
      }, () => {
        ints(24, rgb(p.color)); ints(22, 24 | (p.align === 'right' ? 2 : p.align === 'center' ? 6 : 0)); // TA_BASELINE + hiza
        const nb = s.length * 2, off = 76, dx = off + Math.ceil(nb / 4) * 4;
        const v = rec(84, dx + s.length * 4 - 8); // EXTTEXTOUTW
        v.setInt32(16, -1, true); v.setInt32(20, -1, true); // sınır kutusu bilinmiyor
        v.setUint32(24, 1, true); v.setFloat32(28, 1, true); v.setFloat32(32, 1, true);
        v.setInt32(36, x, true); v.setInt32(40, y, true); v.setUint32(44, s.length, true); v.setUint32(48, off, true); v.setUint32(72, dx, true);
        for (let i = 0; i < s.length; i++) { v.setUint16(off + i * 2, s.charCodeAt(i), true); v.setUint32(dx + i * 4, Math.round(adv(s[i], p.bold) * em), true); }
      }, STOCK + 13);
    }
  }
  ints(14, 0, 16, 20); // EOF
  const head = new Uint8Array(100), v = new DataView(head.buffer), size = 100 + recs.reduce((a, r) => a + r.length, 0);
  v.setUint32(0, 1, true); v.setUint32(4, 100, true);
  v.setInt32(16, W, true); v.setInt32(20, H, true); v.setInt32(32, W, true); v.setInt32(36, H, true); // Bounds (aygıt), Frame (0,01 mm)
  v.setUint32(40, 0x464d4520, true); v.setUint32(44, 0x10000, true); v.setUint32(48, size, true); v.setUint32(52, recs.length + 1, true); v.setUint16(56, 4, true);
  v.setUint32(72, 32000, true); v.setUint32(76, 32000, true); v.setUint32(80, 320, true); v.setUint32(84, 320, true); // aygıt: 100 nokta / mm
  const out = new Uint8Array(size); out.set(head); let o = 100; for (const r of recs) { out.set(r, o); o += r.length; }
  return out;
}
/** Çoklu çizgiyi kesik düzenine (mm: dolu, boş, …) göre parçalara böler */
export function dashes(pts, pat) {
  const P = pat.map(Number), out = [], total = P.reduce((a, b) => a + b, 0);
  if (!(total > 0) || P.some((v) => !(v >= 0))) return [pts];
  let k = 0, left = P[0], cur = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], L = Math.hypot(x1 - x0, y1 - y0);
    let at = 0;
    while (L - at > left + 1e-9) {
      at += left; const q = [x0 + ((x1 - x0) * at) / L, y0 + ((y1 - y0) * at) / L];
      if (k % 2 === 0) { if (left > 1e-9) cur.push(q); out.push(cur); }
      k++; left = P[k % P.length]; cur = [q];
      if (out.length > 20000) return [pts];
    }
    left -= L - at; if (k % 2 === 0) cur.push(pts[i]);
  }
  if (k % 2 === 0 && cur.length > 1) out.push(cur);
  return out;
}
const adv = (c, bold) => (textUnits(c) / 1000) * (bold ? 1.07 : 1);
