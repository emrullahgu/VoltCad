// Sonu eksik resim / PDF (r6 bozuk-dosya). Tarayıcı yarım JPEG / PNG'yi hatasız açar ve eksik kısmı boş ya da gri gösterir; altlıkta
// eksik kat planı fark edilmeyebilir. Burada yalnız dosya yapısına bakılır (çözme yok). Emin olunamıyorsa false.
const be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const le = (b, o) => ((b[o + 3] << 24) | (b[o + 2] << 16) | (b[o + 1] << 8) | b[o]) >>> 0;
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** @param {Uint8Array} b @returns {boolean} dosyanın sonu kesin olarak eksik mi (PNG, JPEG, GIF, BMP, WebP) */
export function imageCut(b) {
  const n = b.length;
  if (n < 12) return false;
  if (be(b, 0) === 0x89504E47) { // PNG: IEND parçasına kadar
    for (let p = 8; p + 12 <= n; p += 12 + be(b, p)) if (tag(b, p + 4) === 'IEND') return false;
    return true;
  }
  if (b[0] === 0xFF && b[1] === 0xD8) { // JPEG: ilk taramadan sonra EOI (küçük önizlemenin EOI'si başlıkta kalır)
    let p = 2;
    while (p + 4 <= n && b[p] === 0xFF && b[p + 1] !== 0xDA) p += b[p + 1] === 0xFF ? 1 : 2 + (b[p + 2] << 8 | b[p + 3]);
    if (p + 4 <= n && b[p] !== 0xFF) return false; // beklenmedik düzen
    for (p = b.indexOf(0xFF, p); p >= 0; p = b.indexOf(0xFF, p + 1)) if (b[p + 1] === 0xD9) return false;
    return true;
  }
  if (tag(b, 0) === 'GIF8') {
    let p = 13 + (b[10] & 128 ? 3 << ((b[10] & 7) + 1) : 0);
    while (p < n) {
      const c = b[p];
      if (c === 0x3B) return false;
      if (c === 0x21) p += 2; else if (c === 0x2C) p += 11 + (b[p + 9] & 128 ? 3 << ((b[p + 9] & 7) + 1) : 0); else return false;
      while (p < n && b[p]) p += b[p] + 1;
      p++;
    }
    return true;
  }
  if (b[0] === 0x42 && b[1] === 0x4D && n > 54) { // BMP: sıkıştırmasız satırlar ya da bildirilen resim boyu
    const w = le(b, 18), h = Math.abs(le(b, 22) | 0), z = le(b, 30), body = z === 0 || z === 3 ? Math.ceil(w * (b[28] | b[29] << 8) / 32) * 4 * h : le(b, 34);
    return le(b, 14) >= 40 && body > 0 && le(b, 10) + body > n;
  }
  if (tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP') return le(b, 4) + 8 > n;
  return false;
}

/** PDF "%%EOF" ile biter; son 4 KB'de yoksa dosya yarımdır (pdf.js okunabilen sayfaları yine de açar) */
export function pdfCut(b) {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  return u.length > 8 && tag(u, 0) === '%PDF' && !new TextDecoder('latin1').decode(u.subarray(-4096)).includes('%%EOF');
}
