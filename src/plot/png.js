// PNG çözücü: saf mantık, DOM yok (PDF çıktısı, OLE önizlemesi, raster depo). 1–16 bit; gri, RGB, palet, gri + alfa, RGBA; tRNS; Adam7.
import { unzlibLimited } from '../inflatesafe.js';

const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/** → {w, h, rgba} (8 bit) | null */
export function decodePng(b) {
  if (!(b?.length > 33) || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 8, w = 0, h = 0, depth = 0, ct = 0, inter = 0, pal = null, trns = null;
  const idat = [];
  while (p + 8 <= b.length) {
    const len = v.getUint32(p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const d = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { if (d.length < 13) return null; w = v.getUint32(p + 8); h = v.getUint32(p + 12); depth = d[8]; ct = d[9]; inter = d[12]; }
    else if (type === 'PLTE') pal = d;
    else if (type === 'tRNS') trns = d;
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !h || inter > 1 || w * h > 40e6 || !DEPTHS[ct]?.includes(depth) || (ct === 3 && !pal)) return null;
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], bpp = Math.max(1, (ch * depth) >> 3), wide = depth === 16;
  const passes = (inter ? ADAM7 : [[0, 0, 1, 1]]).map(([x0, y0, dx, dy]) => ({ x0, y0, dx, dy, pw: Math.ceil((w - x0) / dx), ph: Math.ceil((h - y0) / dy) }))
    .filter((q) => q.pw > 0 && q.ph > 0).map((q) => ({ ...q, stride: Math.ceil((q.pw * ch * depth) / 8) }));
  const need = passes.reduce((n, q) => n + (q.stride + 1) * q.ph, 0);
  let tot = 0; for (const d of idat) tot += d.length;
  const z = new Uint8Array(tot); let zp = 0; for (const d of idat) { z.set(d, zp); zp += d.length; }
  let raw;
  try { raw = unzlibLimited(z, need + 65536); } catch { return null; }
  if (raw.length < need) return null;
  const rgba = new Uint8Array(w * h * 4), mask = depth < 8 ? (1 << depth) - 1 : 255;
  // tRNS (gri / RGB): saydam sayılan tek renk, örneğin kendi derinliğinde 16 bitlik değerlerle
  const key = trns && (ct === 0 || ct === 2) && trns.length >= ch * 2 ? Array.from({ length: ch }, (_, i) => (trns[i * 2] << 8) | trns[i * 2 + 1]) : null;
  let at = 0, row, prev;
  const smp = (i) => (depth === 8 ? row[i] : wide ? (row[i * 2] << 8) | row[i * 2 + 1] : (row[(i * depth) >> 3] >> (8 - depth - ((i * depth) & 7))) & mask);
  const out = (s) => (wide ? s >> 8 : s);
  for (const { x0, y0, dx, dy, pw, ph, stride } of passes) {
    prev = new Uint8Array(stride); row = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const f = raw[at++];
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0, up = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
        let r = raw[at + x];
        if (f === 1) r += a; else if (f === 2) r += up; else if (f === 3) r += (a + up) >> 1;
        else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); r += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
        row[x] = r;
      }
      at += stride;
      for (let x = 0; x < pw; x++) {
        const i = x * ch, o = ((y0 + y * dy) * w + x0 + x * dx) * 4, s0 = smp(i);
        let r, g, bb, al = 255;
        if (ct === 3) { r = pal[s0 * 3] ?? 0; g = pal[s0 * 3 + 1] ?? 0; bb = pal[s0 * 3 + 2] ?? 0; if (trns && s0 < trns.length) al = trns[s0]; }
        else if (ct === 0 || ct === 4) { r = g = bb = depth < 8 ? (s0 * 255) / mask : out(s0); if (ct === 4) al = out(smp(i + 1)); else if (key && s0 === key[0]) al = 0; }
        else { const s1 = smp(i + 1), s2 = smp(i + 2); r = out(s0); g = out(s1); bb = out(s2); if (ct === 6) al = out(smp(i + 3)); else if (key && s0 === key[0] && s1 === key[1] && s2 === key[2]) al = 0; }
        rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = bb; rgba[o + 3] = al;
      }
      [prev, row] = [row, prev];
    }
  }
  return { w, h, rgba };
}
