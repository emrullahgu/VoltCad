// Ü2.2 OLE önizleme — aygıttan bağımsız bit eşlem (DIB / BMP) çözücü. Saf mantık, DOM yok.
// Desteklenen: BITMAPCOREHEADER (12) ve BITMAPINFOHEADER ve türevleri (40/52/56/108/124); 1/4/8/16/24/32 bit;
// BI_RGB, BI_BITFIELDS, BI_RLE8, BI_RLE4. Çıktı: {w, h, rgb} (üstten alta, 8 bit RGB). Çok büyük resim seyreltilir (maxPixels).
// Bozuk veri: null (atma yok). Kaynak baytlar değiştirilmez.

const HDR_SIZES = new Set([12, 40, 52, 56, 64, 108, 124]);

/** DIB başlığı makul mü (önizleme türü sezgisi için) */
export function looksLikeDib(u8, off = 0) {
  if (!u8 || off + 16 > u8.length) return false;
  const dv = new DataView(u8.buffer, u8.byteOffset + off, u8.byteLength - off);
  const hs = dv.getUint32(0, true);
  if (!HDR_SIZES.has(hs)) return false;
  if (hs === 12) { const bpp = dv.getUint16(10, true); return dv.getUint16(8, true) === 1 && [1, 4, 8, 24].includes(bpp); }
  if (off + 40 > u8.length) return false;
  const w = dv.getInt32(4, true), h = dv.getInt32(8, true), bpp = dv.getUint16(14, true), comp = dv.getUint32(16, true);
  return w > 0 && w <= 65535 && h !== 0 && Math.abs(h) <= 65535 && dv.getUint16(12, true) === 1 && [1, 4, 8, 16, 24, 32].includes(bpp) && comp <= 3;
}

/**
 * DIB çözer.
 * @param {Uint8Array} u8 paketli DIB (başlık + palet + bitler) ya da başlık + palet
 * @param {object} [o]
 * @param {Uint8Array} [o.bits] bitler ayrı verildiyse (EMF offBits)
 * @param {number} [o.maxPixels] çıktı piksel üst sınırı (aşılırsa seyreltilir; varsayılan 4 M)
 * @returns {{w:number, h:number, rgb:Uint8Array}|null}
 */
export function parseDib(u8, { bits = null, maxPixels = 4 << 20 } = {}) {
  try { return decode(u8, bits, maxPixels); } catch { return null; }
}

function decode(u8, bitsIn, maxPixels) {
  if (!looksLikeDib(u8, 0)) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const hs = dv.getUint32(0, true);
  let w, h, bpp, comp = 0, nPal, palEntry = 4, masks = null, topDown = false;
  if (hs === 12) { w = dv.getUint16(4, true); h = dv.getUint16(6, true); bpp = dv.getUint16(10, true); palEntry = 3; nPal = bpp <= 8 ? 1 << bpp : 0; }
  else {
    w = dv.getInt32(4, true); h = dv.getInt32(8, true); bpp = dv.getUint16(14, true); comp = dv.getUint32(16, true);
    if (h < 0) { h = -h; topDown = true; }
    const used = dv.getUint32(32, true);
    nPal = bpp <= 8 ? (used > 0 && used <= 256 ? used : 1 << bpp) : (used > 0 && used <= 256 ? used : 0);
    if (comp === 3) {
      const mo = hs >= 52 ? 40 : hs;
      if (mo + 12 > u8.length) return null;
      masks = [dv.getUint32(mo, true), dv.getUint32(mo + 4, true), dv.getUint32(mo + 8, true)];
    }
  }
  if (!(w > 0 && h > 0) || w > 65535 || h > 65535) return null;
  if ((comp === 1 && bpp !== 8) || (comp === 2 && bpp !== 4) || (comp === 3 && bpp !== 16 && bpp !== 32)) return null;
  const maskBytes = comp === 3 && hs === 40 ? 12 : 0;
  const palOff = hs + maskBytes;
  const pal = [];
  for (let i = 0; i < nPal; i++) {
    const o = palOff + i * palEntry;
    if (o + 3 > u8.length) { pal.push([0, 0, 0]); continue; }
    pal.push([u8[o + 2], u8[o + 1], u8[o]]);
  }
  const bitsOff = palOff + nPal * palEntry;
  const bits = bitsIn || u8.subarray(Math.min(bitsOff, u8.length));
  const stride = ((w * bpp + 31) >> 5) * 4;
  // u2-2-ole-onizleme-fix: çıktı boyu başlıktaki w×h'ye değil eldeki bitlere göre sınırlanır (bitsiz ya da kısa kayıtta 4096×4096
  // başlık 12 MB ayırmasın). Sıkıştırmasız: hiç tam satır yoksa null; kısa veride seyreltme eldeki piksel sayısına göre artar
  // (resim yine başlıktaki en-boy oranıyla çizilir, eksik satırlar siyah). RLE: en çok 255 piksel / 2 bayt.
  if (comp !== 1 && comp !== 2) {
    if (!bits.length) return null;
    maxPixels = Math.min(maxPixels, Math.max(1 << 16, Math.ceil(bits.length / stride) * w));
  } else {
    if (bits.length < 2) return null;
    maxPixels = Math.min(maxPixels, Math.max(1 << 16, bits.length * 128));
  }
  // seyreltme adımı (kare piksel)
  const step = Math.max(1, Math.ceil(Math.sqrt((w * h) / maxPixels)));
  const ow = Math.max(1, Math.floor(w / step)), oh = Math.max(1, Math.floor(h / step));
  const rgb = new Uint8Array(ow * oh * 3);

  if (comp === 1 || comp === 2) { // RLE: doğrudan seyreltilmiş indeks tamponuna (u2-2-ole-onizleme-fix: tam boy w×h tampon yok)
    const idx = rle(bits, w, h, comp === 1 ? 8 : 4, step, ow, oh, topDown);
    for (let i = 0, d = 0; i < idx.length; i++, d += 3) { const c = pal[idx[i]] || [0, 0, 0]; rgb[d] = c[0]; rgb[d + 1] = c[1]; rgb[d + 2] = c[2]; }
    return { w: ow, h: oh, rgb };
  }
  // u2-2-ole-onizleme-fix: döngüler 32 bitle sınırlı (JS kaydırma sayısı mod 32: 0xFFFFFFFF maskesinde sonsuz döngüydü)
  const shiftOf = (m) => { if (!m) return [0, 0]; let s = 0; while (s < 32 && !((m >>> s) & 1)) s++; let n = 0; while (s + n < 32 && ((m >>> (s + n)) & 1)) n++; return [s, n]; };
  const ms = masks ? masks.map(shiftOf) : bpp === 16 ? [[10, 5], [5, 5], [0, 5]] : null;
  const mk = masks || (bpp === 16 ? [0x7c00, 0x03e0, 0x001f] : null);
  const ch = (v, i) => { const [s, n] = ms[i]; if (!n) return 0; const x = (v & mk[i]) >>> s; return n >= 8 ? x >>> (n - 8) : Math.round((x * 255) / ((1 << n) - 1)); };
  for (let oy = 0; oy < oh; oy++) {
    const sy = oy * step, row = topDown ? sy : h - 1 - sy;
    const ro = row * stride;
    if (ro >= bits.length) break; // kısa veri: kalan satırlar siyah
    for (let ox = 0; ox < ow; ox++) {
      const sx = ox * step, d = (oy * ow + ox) * 3;
      let r = 0, g = 0, b = 0;
      if (bpp <= 8) {
        const bit = sx * bpp, byte = bits[ro + (bit >> 3)] ?? 0;
        const v = (byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const c = pal[v] || [0, 0, 0]; r = c[0]; g = c[1]; b = c[2];
      } else if (bpp === 24) { const o = ro + sx * 3; b = bits[o] ?? 0; g = bits[o + 1] ?? 0; r = bits[o + 2] ?? 0; }
      else if (bpp === 16) { const o = ro + sx * 2; const v = (bits[o] ?? 0) | ((bits[o + 1] ?? 0) << 8); r = ch(v, 0); g = ch(v, 1); b = ch(v, 2); }
      else { const o = ro + sx * 4; if (mk) { const v = ((bits[o] ?? 0) | ((bits[o + 1] ?? 0) << 8) | ((bits[o + 2] ?? 0) << 16) | ((bits[o + 3] ?? 0) << 24)) >>> 0; r = ch(v, 0); g = ch(v, 1); b = ch(v, 2); } else { b = bits[o] ?? 0; g = bits[o + 1] ?? 0; r = bits[o + 2] ?? 0; } }
      rgb[d] = r; rgb[d + 1] = g; rgb[d + 2] = b;
    }
  }
  return { w: ow, h: oh, rgb };
}

/**
 * BI_RLE8 / BI_RLE4 → seyreltilmiş 8 bit indeks tamponu (ow×oh, üstten alta). Dosya satırı y (alttan üste; topDown'da üstten)
 * görüntü satırına çevrilir; yalnız step katı satır/sütunlar saklanır.
 */
function rle(src, w, h, bpp, step, ow, oh, topDown) {
  const out = new Uint8Array(ow * oh);
  let x = 0, y = 0, i = 0;
  const put = (v) => {
    if (x < w && y < h && x % step === 0) {
      const dr = topDown ? y : h - 1 - y;
      if (dr % step === 0) { const oy = dr / step, ox = x / step; if (oy < oh && ox < ow) out[oy * ow + ox] = v; }
    }
    x++;
  };
  let guard = src.length + 8;
  while (i + 1 < src.length && y < h && guard-- > 0) {
    const n = src[i++], c = src[i++];
    if (n > 0) { for (let k = 0; k < n; k++) put(bpp === 8 ? c : k & 1 ? c & 15 : c >> 4); continue; }
    if (c === 0) { x = 0; y++; } else if (c === 1) break;
    else if (c === 2) { x += src[i++] ?? 0; y += src[i++] ?? 0; }
    else { // mutlak kip: c piksel, 16 bit hizalı
      const nb = bpp === 8 ? c : (c + 1) >> 1;
      for (let k = 0; k < c; k++) put(bpp === 8 ? src[i + k] ?? 0 : k & 1 ? (src[i + (k >> 1)] ?? 0) & 15 : (src[i + (k >> 1)] ?? 0) >> 4);
      i += nb + (nb & 1);
    }
  }
  return out;
}

/** {w,h,rgb} → 24 bit BMP dosyası (tarayıcı <img> doğrudan çözer) */
export function rgbToBmp(img) {
  const { w, h, rgb } = img;
  const stride = (w * 3 + 3) & ~3;
  const size = 54 + stride * h;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d; dv.setUint32(2, size, true); dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true);
  dv.setUint32(34, stride * h, true); dv.setInt32(38, 2835, true); dv.setInt32(42, 2835, true);
  for (let y = 0; y < h; y++) {
    const ro = 54 + (h - 1 - y) * stride;
    for (let x = 0; x < w; x++) { const s = (y * w + x) * 3, d = ro + x * 3; out[d] = rgb[s + 2]; out[d + 1] = rgb[s + 1]; out[d + 2] = rgb[s]; }
  }
  return out;
}

/** Bayt dizisi → base64 (btoa; parça parça, büyük dizide yığın taşmaz) */
export function toBase64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
