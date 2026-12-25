// TIFF okuyucu (Ü2.4): tarayıcılar TIFF açmaz, taranmış mimari altlıkların çoğu ise TIFF'tir. TIFF 6.0 belgesi ve ITU-T T.6'dan yazıldı.
// Destek: şerit düzeni; sıkıştırmasız, PackBits, LZW, Deflate, CCITT Grup 4; 1/2/4/8/16 bit; siyah-beyaz, gri, palet, RGB(A).
// Kapsam dışı (null döner): karo (tile), ayrık düzlem, JPEG-içinde-TIFF, CMYK, YCbCr, Grup 3, BigTIFF.
// Güvenlik: bütün boyutlar dosya uzunluğuna ve MAX_SRC'ye karşı sınanır; büyük taramalar tamsayı oranla küçültülerek çözülür.
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';

const MAX_SRC = 4e8;       // kaynak piksel (A0 @ 400 dpi ≈ 248 MP)
const MAX_OUT = 24e6;      // çözülen piksel (RGBA ≈ 96 MB)
const MAX_STRIP = 256 << 20;

/** @returns {{w,h}|null} yalnız başlık */
export function tiffInfo(b) { const d = parse(b); return d ? { w: d.w, h: d.h } : null; }

function parse(b) {
  if (!(b?.length > 16)) return null;
  const le = b[0] === 0x49 && b[1] === 0x49;
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint16(2, le) !== 42) return null;
  const ifd = v.getUint32(4, le);
  if (ifd + 2 > b.length) return null;
  const n = v.getUint16(ifd, le), tags = new Map();
  for (let i = 0; i < n; i++) {
    const p = ifd + 2 + i * 12;
    if (p + 12 > b.length) break;
    const tag = v.getUint16(p, le), ty = v.getUint16(p + 2, le), cnt = v.getUint32(p + 4, le), sz = { 1: 1, 3: 2, 4: 4 }[ty];
    if (!sz) continue;
    const at = cnt * sz <= 4 ? p + 8 : v.getUint32(p + 8, le);
    if (at + cnt * sz > b.length) continue;
    const a = [], lim = Math.min(cnt, 1e6);
    for (let k = 0; k < lim; k++) a.push(sz === 1 ? b[at + k] : sz === 2 ? v.getUint16(at + 2 * k, le) : v.getUint32(at + 4 * k, le));
    tags.set(tag, a);
  }
  const g = (t, d) => tags.get(t)?.[0] ?? d;
  const w = g(256, 0), h = g(257, 0);
  if (!(w > 0 && h > 0) || w * h > MAX_SRC || w > 2e5 || h > 2e5) return null;
  return { w, h, le, tags, g };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const pause = () => new Promise((r) => { setTimeout(r, 0); });
/** Arayüzü dondurmamak için ~30 ms'de bir ara verir. lost: okunamayan / eksik şerit sayısı (beyaz kalır). @returns {Promise<{w,h,rgba,srcW,srcH,lost}|null>} */
export async function decodeTiff(b, { maxOut = MAX_OUT } = {}) {
  const d = parse(b);
  if (!d) return null;
  const { w, h, le, tags, g } = d;
  const comp = g(259, 1), photo = g(262, 1), spp = g(277, 1), rps = Math.min(h, g(278, h) || h), pred = g(317, 1), fill = g(266, 1);
  const bits = tags.get(258) || [1], bps = bits[0], offs = tags.get(273), cnts = tags.get(279), cmap = tags.get(320);
  if (!offs || tags.has(322) || (spp > 1 && g(284, 1) !== 1) || spp < 1 || spp > 8 || bits.some((x) => x !== bps)) return null;
  if (![1, 2, 4, 8, 16].includes(bps) || ![0, 1, 2, 3].includes(photo) || (photo === 2 && spp < 3) || (photo === 3 && !cmap) || ![1, 4, 5, 8, 32773, 32946].includes(comp)) return null;
  if (comp === 4 && (bps !== 1 || spp !== 1)) return null;
  if (pred !== 1 && !(pred === 2 && bps === 8)) return null;
  if (fill === 2 && comp !== 4) return null;
  const row = Math.ceil((w * spp * bps) / 8), k = Math.max(1, Math.ceil(Math.sqrt((w * h) / maxOut)));
  const W = Math.floor(w / k) || 1, H = Math.floor(h / k) || 1;
  if (row * rps > MAX_STRIP) return null;
  const rgba = new Uint8Array(W * H * 4).fill(255), acc = k > 1 ? new Float64Array(W * 4) : null;
  const alpha = photo === 2 ? spp > 3 : spp > 1 && photo !== 3, ac = photo === 2 ? 3 : 1, max = (1 << Math.min(bps, 8)) - 1;
  const px = new Uint8Array(w * 4);
  const flushRow = (y, r, at) => {
    const s = (i) => { // örnek (8 bite ölçeksiz)
      if (bps === 8) return r[at + i];
      if (bps === 16) return r[at + 2 * i + (le ? 1 : 0)];
      return (r[at + ((i * bps) >> 3)] >> (8 - bps - ((i * bps) & 7))) & max;
    };
    for (let x = 0; x < w; x++) {
      const i = x * spp, o = x * 4;
      if (photo === 2) { px[o] = s(i) * 255 / max; px[o + 1] = s(i + 1) * 255 / max; px[o + 2] = s(i + 2) * 255 / max; }
      else if (photo === 3) { const c = s(i), n = cmap.length / 3 | 0; px[o] = cmap[c] >> 8; px[o + 1] = cmap[n + c] >> 8; px[o + 2] = cmap[2 * n + c] >> 8; }
      else { const c = photo === 0 ? max - s(i) : s(i); px[o] = px[o + 1] = px[o + 2] = c * 255 / max; }
      px[o + 3] = alpha ? s(i + ac) * 255 / max : 255;
    }
    if (k === 1) { rgba.set(px, y * W * 4); return; }
    const Y = (y / k) | 0;
    if (Y >= H) return;
    for (let x = 0; x < W * k; x++) { const o = ((x / k) | 0) * 4, q = x * 4; acc[o] += px[q]; acc[o + 1] += px[q + 1]; acc[o + 2] += px[q + 2]; acc[o + 3] += px[q + 3]; }
    if (y % k === k - 1) { for (let i = 0; i < W * 4; i++) rgba[Y * W * 4 + i] = acc[i] / (k * k); acc.fill(0); }
  };
  const strips = Math.min(offs.length, Math.ceil(h / rps));
  let got = 0, lost = Math.ceil(h / rps) - strips, tick = now();
  for (let q = 0; q < strips; q++) {
    const rows = Math.min(rps, h - q * rps), need = row * rows, a = offs[q], n = Math.min(cnts?.[q] ?? b.length - a, b.length - a);
    if (!(a > 0) || !(n > 0)) { lost++; continue; }
    const z = b.subarray(a, a + n);
    let r = null;
    try { r = comp === 1 ? (pred === 2 ? z.slice() : z) : comp === 32773 ? packBits(z, need) : comp === 5 ? lzw(z, need) : comp === 4 ? decodeG4(z, w, rows, fill === 2) : unzlibSync(z, { out: new Uint8Array(need) }); } catch { r = null; }
    if (!r) { lost++; continue; }
    if (a + (cnts?.[q] ?? 0) > b.length || r.length < need) lost++;
    if (r.length < need) { const f = new Uint8Array(need); f.set(r); r = f; }
    for (let y = 0; y < rows; y++) {
      if (!(y & 31) && now() - tick > 30) { await pause(); tick = now(); }
      if (pred === 2) for (let i = y * row + spp; i < (y + 1) * row; i++) r[i] = (r[i] + r[i - spp]) & 255;
      flushRow(q * rps + y, r, y * row);
    }
    got++;
  }
  return got ? { w: W, h: H, rgba, srcW: w, srcH: h, lost } : null;
}

function packBits(z, need) {
  const out = new Uint8Array(need);
  let p = 0, q = 0;
  while (p < z.length && q < need) {
    const n = z[p++];
    if (n < 128) { for (let i = 0; i <= n && p < z.length && q < need; i++) out[q++] = z[p++]; } else if (n > 128) { const c = z[p++]; for (let i = 0; i < 257 - n && q < need; i++) out[q++] = c; }
  }
  return out;
}
function lzw(z, need) {
  const out = new Uint8Array(need), pre = new Uint16Array(4097), suf = new Uint8Array(4097), len = new Uint16Array(4097);
  for (let i = 0; i < 256; i++) { suf[i] = i; len[i] = 1; }
  let bit = 0, wd = 9, next = 258, prev = -1, q = 0;
  const first = (c) => { while (c >= 258) c = pre[c]; return suf[c]; };
  const total = z.length * 8;
  while (bit + wd <= total && q < need) {
    const p = bit >> 3, c = (((z[p] << 16) | ((z[p + 1] ?? 0) << 8) | (z[p + 2] ?? 0)) >> (24 - wd - (bit & 7))) & ((1 << wd) - 1);
    bit += wd;
    if (c === 257) break;
    if (c === 256) { wd = 9; next = 258; prev = -1; continue; }
    if (prev < 0) { if (c > 255) return null; out[q++] = c; prev = c; continue; }
    if (c > next || next > 4096) return null;
    if (next < 4096) { pre[next] = prev; suf[next] = first(c === next ? prev : c); len[next] = len[prev] + 1; }
    const L = len[c]; let e = q + L - 1, k = c;
    while (true) { if (e < need) out[e] = suf[k]; e--; if (k < 258) break; k = pre[k]; }
    q += L; prev = c; next++;
    if (next === 511) wd = 10; else if (next === 1023) wd = 11; else if (next === 2047) wd = 12;
  }
  return out;
}

// ---- CCITT Grup 4 (T.6). Kod tabloları T.4 Tablo 2 ve 3: 'bitler' dizisi, sıra = uzunluk
const WT = '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100'.split(' ');
const WM = '11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011'.split(' ');
const BT = '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111'.split(' ');
const BM = '0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101'.split(' ');
const XM = '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111'.split(' ');
let TAB = null;
function tables() {
  const mk = (t, mk2) => { const a = new Int32Array(8192).fill(-1); const put = (s, v) => { const k = 13 - s.length, b = parseInt(s, 2) << k; for (let i = 0; i < 1 << k; i++) a[b + i] = (v << 4) | s.length; }; t.forEach((s, i) => put(s, i)); mk2.forEach((s, i) => put(s, 64 * (i + 1))); XM.forEach((s, i) => put(s, 1792 + 64 * i)); return a; };
  return (TAB ??= [mk(WT, WM), mk(BT, BM)]);
}
/** @returns {Uint8Array} satırlar bayta hizalı; bit 1 = siyah (T.6). Bozuk veride o ana kadar çözülen satırlar */
export function decodeG4(z, w, h, lsb = false) {
  const T = tables(), row = (w + 7) >> 3, out = new Uint8Array(row * h), total = z.length * 8;
  const rev = lsb ? Uint8Array.from({ length: 256 }, (_, i) => { let r = 0; for (let k = 0; k < 8; k++) if (i & (1 << k)) r |= 128 >> k; return r; }) : null;
  const at = (p) => (p < z.length ? (rev ? rev[z[p]] : z[p]) : 0);
  let bit = 0;
  const peek = (n) => { const p = bit >> 3; return (((at(p) << 16) | (at(p + 1) << 8) | at(p + 2)) >> (24 - n - (bit & 7))) & ((1 << n) - 1); };
  const run = (c) => { let s = 0; for (;;) { const v = T[c][peek(13)]; if (v < 0 || bit >= total) return -1; bit += v & 15; s += v >> 4; if (v >> 4 < 64) return s; if (s > w) return -1; } };
  let ref = [w, w, w], cur;
  for (let y = 0; y < h; y++) {
    cur = [];
    let a0 = 0, c = 0, start = true, bi = 0;
    while (a0 < w) {
      if (bit >= total) return out;
      // b1: a0'ın sağında, a0 renginin karşıtına geçen ilk değişim
      while (bi > 0 && ref[bi - 1] > a0) bi--;
      while (ref[bi] < w && (start ? ref[bi] < a0 : ref[bi] <= a0)) bi++;
      if ((bi & 1) !== c && ref[bi] < w) bi++;
      const b1 = ref[bi] ?? w, b2 = ref[bi + 1] ?? w;
      let d = null;
      if (peek(1) === 1) { bit += 1; d = 0; }
      else {
        const p3 = peek(3);
        if (p3 === 3) { bit += 3; d = 1; } else if (p3 === 2) { bit += 3; d = -1; }
        else if (p3 === 1) { // yatay
          bit += 3;
          const r1 = run(c), r2 = r1 < 0 ? -1 : run(c ^ 1);
          if (r2 < 0) return out;
          const a1 = Math.min(w, a0 + r1), a2 = Math.min(w, a1 + r2);
          cur.push(a1, a2); if (c) paint(out, y * row, a0, a1); else paint(out, y * row, a1, a2);
          if (r1 + r2 === 0) return out;
          a0 = a2; start = false; continue;
        } else if (peek(4) === 1) { bit += 4; if (c) paint(out, y * row, a0, b2); a0 = b2; start = false; continue; } // geçiş
        else {
          const p6 = peek(6), p7 = peek(7);
          if (p6 === 3) { bit += 6; d = 2; } else if (p6 === 2) { bit += 6; d = -2; } else if (p7 === 3) { bit += 7; d = 3; } else if (p7 === 2) { bit += 7; d = -3; } else return out; // EOFB / uzantı / bozuk
        }
      }
      const a1 = Math.min(w, Math.max(a0, b1 + d));
      if (a1 === a0 && !start && d <= 0) return out;
      if (c) paint(out, y * row, a0, a1);
      cur.push(a1); a0 = a1; c ^= 1; start = false;
    }
    cur.push(w, w, w); ref = cur;
  }
  return out;
}
function paint(o, base, a, b) { for (let x = a; x < b;) { if (!(x & 7) && b - x >= 8) { o[base + (x >> 3)] = 255; x += 8; } else { o[base + (x >> 3)] |= 128 >> (x & 7); x++; } } }
