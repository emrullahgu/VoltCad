// Yazı tipi dosyasına erişilemeyen ortamda (web) Arapça, İbranice, Çince… karakterler: her biri tuvalde bir kez çizilir ve PDF'e Type 3
// yazı tipi olarak gömülür (ISO 32000-1 §9.6.5). Görünüm tarayıcınınki gibidir, ToUnicode sayesinde yazı aranır ve kopyalanır.
// Arayüzü ttf.js EmbeddedFont ile aynıdır (has / widthEm / encode / capRatio / pdfParts), pdf.js ayrım yapmaz.
const PX = 160, W = PX * 2, H = Math.ceil(PX * 1.7), BASE = Math.round(PX * 1.2), X0 = Math.round(PX / 2); // 3,5 mm yazıda ≈ 800 dpi
const FAMILY = 'Arial, "Segoe UI", "Noto Sans", "Microsoft YaHei", "Yu Gothic", "Malgun Gothic", "Noto Sans CJK SC", "Noto Sans Arabic", sans-serif';
export const canvasEnv = {
  make(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    if (typeof document === 'undefined' || !document.createElement) return null;
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  },
};
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const utf16 = (s) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('');

/** Karakterleri çizen ortak kalem: ch → {adv (em), x, y, w, h, bits} ya da null (hiçbir yazı tipinde yok) */
class Pen {
  constructor(ctx) { this.ctx = ctx; this.memo = new Map(); this.none = this._draw('\u{10fffe}'); }
  _draw(ch) {
    const c = this.ctx;
    c.clearRect(0, 0, W, H); c.fillText(ch, X0, BASE);
    const d = c.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, row = (w + 7) >> 3, bits = new Uint8Array(row * h).fill(255); // resim maskesinde 0 = boyanır
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[((y + y0) * W + x + x0) * 4 + 3] > 127) bits[y * row + (x >> 3)] &= ~(128 >> (x & 7));
    return { adv: c.measureText(ch).width / PX, x: x0 - X0, y: BASE - y1 - 1, w, h, bits };
  }
  get(ch) {
    if (!this.memo.has(ch)) {
      const g = this._draw(ch), n = this.none;
      this.memo.set(ch, g && !(n && g.w === n.w && g.h === n.h && g.bits.every((v, i) => v === n.bits[i])) ? g : null); // "yazı tipinde yok" kutusu
    }
    return this.memo.get(ch);
  }
}

export class CanvasFont {
  constructor(pen, res) { this.pen = pen; this.res = res; this.type3 = true; this.codes = new Map(); this.used = new Map(); }
  get capRatio() { return 0.716; }
  /** Bir yazı tipinde en çok 255 karakter: dolunca sıradaki yazı tipi alır */
  has(ch) {
    if (this.codes.has(ch)) return true;
    if (/\s/.test(ch) || this.codes.size >= 255 || !this.pen.get(ch)) return false;
    this.codes.set(ch, this.codes.size + 1);
    return true;
  }
  covers(str) { return [...String(str)].every((ch) => /\s/.test(ch) || this.has(ch)); }
  widthEm(str) { let w = 0; for (const ch of String(str)) w += this.pen.get(ch)?.adv ?? 0.28; return w; }
  encode(str, uni = null) {
    let out = '', i = 0;
    for (const ch of String(str)) { const u = uni?.[i++], c = this.has(ch) ? this.codes.get(ch) : 0; if (!c) continue; if (!this.used.has(c)) this.used.set(c, { ch, u: u || ch }); out += hex2(c); }
    return `<${out}>`;
  }
  async pdfParts(deflate) {
    const k = 1000 / PX, r = (v) => +(v * k).toFixed(2), list = [...this.used].sort((a, b) => a[0] - b[0]), first = list[0][0], last = list.at(-1)[0], enc = new TextEncoder();
    const widths = Array(last - first + 1).fill(0), procs = [], bb = [0, 0, 0, 0];
    for (const [c, { ch }] of list) {
      const g = this.pen.get(ch), adv = Math.round(g.adv * 1000), box = [r(g.x), r(g.y), r(g.x + g.w), r(g.y + g.h)];
      widths[c - first] = adv;
      for (const i of [0, 1]) { bb[i] = Math.min(bb[i], box[i]); bb[i + 2] = Math.max(bb[i + 2], box[i + 2]); }
      const z = await deflate(enc.encode(`${adv} 0 ${box.join(' ')} d1\nq ${r(g.w)} 0 0 ${r(g.h)} ${box[0]} ${box[1]} cm\nBI /W ${g.w} /H ${g.h} /IM true /F /AHx ID\n${Array.from(g.bits, hex2).join('')}>\nEI Q`));
      procs.push({ code: c, data: z.data, filter: z.filter });
    }
    const map = list.map(([c, { u }]) => `<${hex2(c)}> <${utf16(u)}>`), blocks = [];
    for (let i = 0; i < map.length; i += 100) blocks.push(`${Math.min(100, map.length - i)} beginbfchar\n${map.slice(i, i + 100).join('\n')}\nendbfchar`);
    const tu = await deflate(enc.encode(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`));
    return { res: this.res, type3: { first, last, widths, bbox: bb.map((v) => Math.round(v)), procs }, toUnicode: { data: tu.data, filter: tu.filter } };
  }
}

/** chars için tuval yazı tipleri. Dönüş: {fonts, missing (tuvalde de çizilemeyenler)} */
export function canvasFonts(chars, res) {
  let ctx = null;
  try { ctx = canvasEnv.make(W, H)?.getContext('2d', { willReadFrequently: true }); } catch { /* tuval yok */ }
  if (!ctx?.getImageData) return { fonts: [], missing: [...chars] };
  ctx.font = `${PX}px ${FAMILY}`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = '#000';
  const pen = new Pen(ctx), missing = [...chars].filter((ch) => !pen.get(ch)), n = [...chars].length - missing.length;
  // Arapça harfin dört bağlam biçimi ayrı karakterdir
  return { fonts: n ? Array.from({ length: Math.min(40, Math.ceil((n * 4) / 255)) }, (_, i) => new CanvasFont(pen, i ? `${res}${i}` : res)) : [], missing };
}
