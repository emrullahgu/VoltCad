// Basit belge (rapor) PDF düzen motoru: A4 sayfalar, başlık, paragraf (satır kaydırma), sayfa bölünmeli tablo,
// üst/alt bilgi ve "Sayfa n / N". Ölçüler mm; yazı boyutu pt. Yazı tipleri: Helvetica / Helvetica-Bold / Symbol.
import { textOps, buildPdf, deflate } from './pdf.js';

const PT = 72 / 25.4;
const n = (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(3)).toString());

// Helvetica AFM genişlikleri (1/1000 em), ASCII 32..126
const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BASE = { 'ç': 'c', 'Ç': 'C', 'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I', 'ö': 'o', 'Ö': 'O', 'ş': 's', 'Ş': 'S', 'ü': 'u', 'Ü': 'U', 'â': 'a', 'î': 'i', 'û': 'u' };
/** Yazı genişliği (mm) */
export function textW(s, pt, bold = false) {
  let w = 0;
  for (const ch of String(s)) {
    const b = BASE[ch] || ch, c = b.charCodeAt(0);
    w += c >= 32 && c <= 126 ? HW[c - 32] : ch === 'ı' ? 278 : 600;
  }
  return (w / 1000) * pt / PT * (bold ? 1.07 : 1);
}
/** Satır kaydırma */
export function wrap(s, pt, maxW, bold = false) {
  const out = [];
  for (const para of String(s).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const t = line ? line + ' ' + word : word;
      if (textW(t, pt, bold) <= maxW || !line) line = t; else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export class PdfDoc {
  /** chrome: false → üst/alt bilgi çizgisi ve "Sayfa n / N" çizilmez (sayfa çerçevesini çağıran çizer: rapor formları) */
  constructor({ W = 210, H = 297, margin = [18, 15, 18, 20], header = '', footer = '', title = 'VoltCAD', chrome = true } = {}) {
    Object.assign(this, { W, H, header, footer, title, chrome });
    [this.mt, this.mr, this.mb, this.ml] = margin; // üst, sağ, alt, sol
    this.pages = [];
    this.marks = []; // yer imleri: {title, level, page, y}
    this.links = []; // sayfa başına bağlantılar: [{x, y, w, h, page?, y?, uri?}] (mm)
    this.newPage();
  }
  get cw() { return this.W - this.ml - this.mr; }
  newPage() { this.ops = []; this.pages.push(this.ops); this.links.push([]); this.y = this.H - this.mt - (this.header ? 6 : 0); }
  /** Geçerli sayfa indeksi (0'dan) */
  get pageIndex() { return this.pages.length - 1; }
  /** Yer imi (PDF ana hattı): level 0 kök; y: hedef yükseklik (mm, alttan; varsayılan geçerli akış konumu) */
  bookmark(title, level = 0, y = this.y) { this.marks.push({ title: String(title ?? ''), level: Math.max(0, level | 0), page: this.pageIndex, y }); }
  /** Tıklanabilir alan (mm, sol-alt köşe + boyut): target {page, y?} (sayfa indeksi, hedef yükseklik mm) ya da {uri} */
  link(x, y, w, h, target = {}) { if (w > 0 && h > 0 && (target.uri || Number.isInteger(target.page))) this.links[this.pageIndex].push({ x, y, w, h, page: target.page, ty: target.y, uri: target.uri || null }); }
  ensure(h) { if (this.y - h < this.mb + 6) this.newPage(); }
  // --- düşük seviye ---
  text(x, y, s, pt = 10, { bold = false, align = 'left', color = null } = {}) {
    const w = textW(s, pt, bold);
    const xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT ${color ? color + ' rg ' : ''}1 0 0 1 ${n(xx * PT)} ${n(y * PT)} Tm ${textOps(String(s), pt, bold)} ET${color ? ' 0 0 0 rg' : ''}`);
  }
  line(x1, y1, x2, y2, w = 0.2) { this.ops.push(`${n(w * PT)} w ${n(x1 * PT)} ${n(y1 * PT)} m ${n(x2 * PT)} ${n(y2 * PT)} l S`); }
  rect(x, y, w, h, fill = '0.92 0.94 0.97') { this.ops.push(`${fill} rg ${n(x * PT)} ${n(y * PT)} ${n(w * PT)} ${n(h * PT)} re f 0 0 0 rg`); }
  // --- akış ---
  space(mm) { this.y -= mm; }
  heading(s, level = 1) {
    const pt = [0, 15, 12.5, 11][level] || 11;
    const h = pt / PT * 1.25;
    this.ensure(h + (level === 1 ? 14 : 8));
    this.y -= level === 1 ? 4 : 2.5;
    this.text(this.ml, this.y - h * 0.8, s, pt, { bold: true });
    this.y -= h;
    if (level === 1) { this.line(this.ml, this.y - 0.8, this.W - this.mr, this.y - 0.8, 0.4); this.y -= 2.5; } else this.y -= 1;
  }
  para(s, pt = 9.5, { bold = false, indent = 0, gap = 1.6, color = null } = {}) {
    const lh = pt / PT * 1.32;
    for (const ln of wrap(s, pt, this.cw - indent, bold)) {
      this.ensure(lh);
      this.text(this.ml + indent, this.y - lh * 0.8, ln, pt, { bold, color });
      this.y -= lh;
    }
    this.y -= gap;
  }
  /** Anahtar–değer listesi (iki sütun) */
  kv(pairs, pt = 9.5, keyW = 62) {
    const lh = pt / PT * 1.35;
    for (const [k, v] of pairs) {
      const lines = wrap(v, pt, this.cw - keyW);
      this.ensure(lh * lines.length);
      this.text(this.ml, this.y - lh * 0.8, k, pt, { bold: true });
      lines.forEach((ln, i) => this.text(this.ml + keyW, this.y - lh * (0.8 + i), ln, pt));
      this.y -= lh * lines.length;
    }
    this.y -= 1.6;
  }
  /**
   * Tablo: cols = [{t: başlık, w: mm (oransal), align}], rows = [[...]] ; satır nesnesi {cells, bold, fill, color:[idx→'r g b']}
   * Sayfa sonunda bölünür, başlık yinelenir. Sütun genişlikleri içerik alanına ölçeklenir.
   */
  table(cols, rows, { pt = 8, head = true, zebra = true } = {}) {
    const tot = cols.reduce((s, c) => s + c.w, 0), k = this.cw / tot;
    const ws = cols.map((c) => c.w * k);
    const pad = 1.1, lh = pt / PT * 1.25;
    const rowH = (cells, bold) => Math.max(1, ...cells.map((c, i) => wrap(String(c ?? ''), pt, ws[i] - pad * 2, bold).length)) * lh + pad * 1.4;
    const drawRow = (cells, { bold = false, fill = null, colors = null } = {}) => {
      const h = rowH(cells, bold);
      if (this.y - h < this.mb + 6) { this.newPage(); if (head) drawHead(); }
      const top = this.y;
      if (fill) this.rect(this.ml, top - h, this.cw, h, fill);
      let x = this.ml;
      cells.forEach((c, i) => {
        const lines = wrap(String(c ?? ''), pt, ws[i] - pad * 2, bold);
        const al = cols[i].align || 'left';
        lines.forEach((ln, j) => {
          const ty = top - pad - lh * (j + 0.78);
          const tx = al === 'right' ? x + ws[i] - pad : al === 'center' ? x + ws[i] / 2 : x + pad;
          this.text(tx, ty, ln, pt, { bold, align: al, color: colors?.[i] || null });
        });
        x += ws[i];
      });
      this.line(this.ml, top - h, this.ml + this.cw, top - h, 0.15);
      x = this.ml;
      for (let i = 0; i <= ws.length; i++) { this.line(x, top, x, top - h, 0.15); if (i < ws.length) x += ws[i]; }
      this.y -= h;
    };
    const drawHead = () => { this.line(this.ml, this.y, this.ml + this.cw, this.y, 0.3); drawRow(cols.map((c) => c.t), { bold: true, fill: '0.86 0.9 0.96' }); };
    if (head) { this.ensure(rowH(cols.map((c) => c.t), true) + rowH(rows[0]?.cells || rows[0] || [], false)); drawHead(); }
    else this.line(this.ml, this.y, this.ml + this.cw, this.y, 0.3);
    rows.forEach((r, i) => {
      const o = Array.isArray(r) ? { cells: r } : r;
      drawRow(o.cells, { bold: o.bold, fill: o.fill || (zebra && i % 2 ? '0.97 0.975 0.98' : null), colors: o.colors });
    });
    this.y -= 2.5;
  }
  /**
   * Sayfa nesneleri (buildPdf girdisi) ve yer imi ağacı. pageOffset: bu belgenin sayfaları birleşik bir PDF'te bu indeksten
   * başlıyorsa (bağlantı ve yer imi hedefleri kaydırılır).
   * @returns {Promise<{pages: object[], outline: object[]}>}
   */
  async render(pageOffset = 0) {
    const N = this.pages.length, out = [];
    for (let i = 0; i < N; i++) {
      const ops = this.pages[i];
      const extra = [];
      const save = this.ops; this.ops = extra;
      if (this.chrome) {
        if (this.header) { this.text(this.ml, this.H - this.mt + 1, this.header, 8, { color: '0.35 0.35 0.4' }); this.line(this.ml, this.H - this.mt - 0.5, this.W - this.mr, this.H - this.mt - 0.5, 0.2); }
        this.line(this.ml, this.mb - 2, this.W - this.mr, this.mb - 2, 0.2);
        if (this.footer) this.text(this.ml, this.mb - 6, this.footer, 7.5, { color: '0.35 0.35 0.4' });
        this.text(this.W - this.mr, this.mb - 6, `Sayfa ${i + 1} / ${N}`, 7.5, { align: 'right', color: '0.35 0.35 0.4' });
      }
      this.ops = save;
      const content = [...ops, ...extra].join('\n');
      const stream = await deflate(new TextEncoder().encode(content.replace(/[^\x00-\x7f]/g, '?')));
      const links = (this.links[i] || []).map((l) => ({
        rect: [l.x * PT, l.y * PT, (l.x + l.w) * PT, (l.y + l.h) * PT],
        ...(l.uri ? { uri: l.uri } : { page: l.page + pageOffset, y: Number.isFinite(l.ty) ? l.ty * PT : undefined }),
      }));
      out.push({ W: this.W * PT, H: this.H * PT, stream, ...(links.length ? { links } : {}) });
    }
    return { pages: out, outline: outlineTree(this.marks, pageOffset) };
  }
  async build() {
    const { pages, outline } = await this.render();
    return buildPdf(pages, this.title, outline.length ? { outline } : {});
  }
}

/** Düz yer imi listesi ({title, level, page, y mm}) → iç içe ana hat ({title, page, y pt, children}) */
export function outlineTree(marks, pageOffset = 0) {
  const root = { children: [] }, stack = [{ level: -1, node: root }];
  for (const m of marks || []) {
    const node = { title: m.title, page: m.page + pageOffset, y: Number.isFinite(m.y) ? m.y * PT : undefined, open: m.open, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].level >= m.level) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ level: m.level, node });
  }
  return root.children;
}
