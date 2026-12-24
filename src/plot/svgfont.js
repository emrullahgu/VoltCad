// r5-plot: önizleme / SVG çıktısı / sistem yazıcısı için "yazı tipi" — pdf.js içerik akışına glif numarası yerine Unicode metin yazar;
// src/plot/svg.js bunu <text> olarak basar, biçimlendirmeyi (Arapça, Hint yazıları, yedek yazı tipi) tarayıcı yapar.
// fonts: seçilmiş gerçek yazı tipleri (src/ttf.js) — genişlik (ortalı / sağa dayalı yazı) ve büyük harf yüksekliği onlardan alınır.
const hex4 = (u) => u.toString(16).toUpperCase().padStart(4, '0');
const WIDE = /[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\ud840-\ud87f][\udc00-\udfff]/;

export class SvgFont {
  constructor(fonts = [], res = 'FU') { this.fonts = fonts; this.res = res; this.svg = true; this.used = new Map(); }
  get family() { return this.fonts.map((f) => f.family).filter(Boolean); }
  has() { return true; }
  get capRatio() { const f = this.fonts[0]; return f ? Math.max(0.3, Math.min(1, (f.capHeight || f.ascent * 0.7) / f.unitsPerEm)) : 0.716; }
  widthEm(str) {
    let w = 0;
    for (const ch of String(str)) { const f = this.fonts.find((x) => x.gid(ch)); w += f ? f.advance(f.gid(ch)) / f.unitsPerEm : /\p{Mn}/u.test(ch) ? 0 : WIDE.test(ch) ? 1 : 0.56; }
    return w;
  }
  encode(str) { let h = ''; for (let i = 0; i < str.length; i++) h += hex4(str.charCodeAt(i)); return `<${h}>`; }
}
