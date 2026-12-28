// Basit belge (rapor) PDF düzen motoru: A4 sayfalar, başlık, paragraf (satır kaydırma), sayfa bölünmeli tablo,
// üst/alt bilgi ve "Sayfa n / N". Ölçüler mm; yazı boyutu pt. Yazı tipleri: Helvetica / Helvetica-Bold / Symbol;
// bunların basamadığı karakterler (Kiril, Lehçe, Arapça, Çince …) için gömülü yazı tipi.
import { textOps, buildPdf, deflate, pdfImageRecord, basePdfFonts } from './pdf.js';
import { scanBase } from './plot/basefont.js';
import { tOut, getOutLang, isRtl } from './i18n.js';
import { textUnits, wrapUnits, needsFont, PdfFonts } from './pdftext.js';
import { fitColumns } from './colfit.js';
import { unitPairs, unitTable } from './birimru.js';

const PT = 72 / 25.4;
const n = (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(3)).toString());

// Genişlikler (Helvetica AFM; Latin dışı kestirim), satır kırma ve Unicode yazı tipleri: src/pdftext.js
/** Yazı genişliği (mm) */
export function textW(s, pt, bold = false) { return (textUnits(s) / 1000) * pt / PT * (bold ? 1.07 : 1); }
/** Satır kaydırma: satıra sığmayan sözcük bölünür, CJK metni karakterler arasından kırılır */
export function wrap(s, pt, maxW, bold = false) { return wrapUnits(s, (maxW * PT / pt) * 1000 + 1e-6, bold ? 1.07 : 1); }

// Tek satırlık üst/alt bilgi. Tam proje bilgisi belge gövdesinde yer alır.
function runningText(text, pt, width) {
  const s = String(text).replace(/\s+/g, ' ');
  if (textW(s, pt) <= width) return s;
  return wrap(s, pt, width - textW('…', pt))[0] + '…';
}

/** Yazı tipi belge kapatılırken belli olan metin (PdfDoc.render yerine koyar) */
class LateText {
  constructor(t) { Object.assign(this, t); }
  /** Yazı tipi sağlanmadan kullanılırsa (ör. işleçleri doğrudan birleştiren kod) basılamayan karakterler "?" olur */
  toString() {
    const xx = this.align === 'right' ? this.x - this.w : this.align === 'center' ? this.x - this.w / 2 : this.x;
    return `BT ${this.color ? this.color + ' rg ' : ''}1 0 0 1 ${n(xx * PT)} ${n(this.y * PT)} Tm ${textOps(this.s, this.pt, this.bold)} ET${this.color ? ' 0 0 0 rg' : ''}`;
  }
}

export class PdfDoc {
  /** chrome: false → üst/alt bilgi çizgisi ve "Sayfa n / N" çizilmez (sayfa çerçevesini çağıran çizer: rapor formları) */
  constructor({ W = 210, H = 297, margin = [18, 15, 18, 20], header = '', footer = '', title = 'VoltCAD', chrome = true, lang = getOutLang() } = {}) {
    Object.assign(this, { W, H, header, footer, title, chrome, lang });
    this.rtl = isRtl(lang); // Arapça belge: akış (başlık, paragraf, tablo) sağdan sola dizilir
    [this.mt, this.mr, this.mb, this.ml] = margin; // üst, sağ, alt, sol
    this.pages = [];
    this.marks = []; // yer imleri: {title, level, page, y}
    this.links = []; // sayfa başına bağlantılar: [{x, y, w, h, page?, y?, uri?}] (mm)
    this.imgs = []; // d2z/lightreport: sayfa başına görüntüler [{name, img}]; this.ding: ZapfDingbats kullanan sayfa indeksleri
    this.ding = new Set();
    this.newPage();
  }
  get cw() { return this.W - this.ml - this.mr; }
  newPage() { this.ops = []; this.pages.push(this.ops); this.links.push([]); (this.imgs ||= []).push([]); this.y = this.H - this.mt - (this.header ? 6 : 0); }
  /** Geçerli sayfa indeksi (0'dan) */
  get pageIndex() { return this.pages.length - 1; }
  /** Yer imi (PDF ana hattı): level 0 kök; y: hedef yükseklik (mm, alttan; varsayılan geçerli akış konumu) */
  bookmark(title, level = 0, y = this.y) { this.marks.push({ title: String(title ?? ''), level: Math.max(0, level | 0), page: this.pageIndex, y }); }
  /** Tıklanabilir alan (mm, sol-alt köşe + boyut): target {page, y?} (sayfa indeksi, hedef yükseklik mm) ya da {uri} */
  link(x, y, w, h, target = {}) { if (w > 0 && h > 0 && (target.uri || Number.isInteger(target.page))) this.links[this.pageIndex].push({ x, y, w, h, page: target.page, ty: target.y, uri: target.uri || null }); }
  ensure(h) {
    if (this.y - h >= this.mb + 6) return;
    // sayfanın sonunda yalnız kalan başlık(lar) içeriğiyle birlikte yeni sayfaya taşınır (sayfa başından beri başka içerik yoksa ya da ikisi birden sığmıyorsa taşınmaz)
    const k = this._keep, from = this.pageIndex;
    this._keep = null;
    const move = k?.ops === this.ops && k.end === this.ops.length && k.start > 0 && k.top - this.y + h <= this.H - this.mt - (this.header ? 6 : 0) - this.mb - 6;
    const y = move ? k.top : this.y;
    if (move) this.ops.length = k.start;
    this.newPage();
    for (const m of this.marks) if (m.page === from && m.y <= y + 1e-6) { m.page = this.pageIndex; m.y = this.y; } // ardındaki başlık / içerik bu sayfaya geçti
    if (move) for (const f of k.redo) f();
  }
  /** Çizilen başlığı izler. pt: yazı boyu; küçük başlık, hemen önündeki büyük başlıkla birlikte taşınır */
  _heading(start, top, pt, redo) {
    const k = this._keep, sub = k?.ops === this.ops && k.end === start && k.pt > pt;
    this._keep = sub ? { ...k, end: this.ops.length, pt, redo: [...k.redo, redo] } : { ops: this.ops, start, end: this.ops.length, top, pt, redo: [redo] };
  }
  // --- düşük seviye ---
  text(x, y, s, pt = 10, { bold = false, align = 'left', color = null } = {}) {
    const w = textW(s, pt, bold);
    if (needsFont(s)) { this.ops.push(new LateText({ x, y, s: String(s), pt, bold, align, color, w })); return; }
    const xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    const ding = /[✓✔✗✘]/.test(String(s));
    if (ding) (this.ding ||= new Set()).add(this._chromePage ?? this.pageIndex); // render(): üst/alt bilgi i. sayfaya çizilir
    this.ops.push(`BT ${color ? color + ' rg ' : ''}1 0 0 1 ${n(xx * PT)} ${n(y * PT)} Tm ${textOps(String(s), pt, bold, { ding })} ET${color ? ' 0 0 0 rg' : ''}`);
  }
  line(x1, y1, x2, y2, w = 0.2) { this.ops.push(`${n(w * PT)} w ${n(x1 * PT)} ${n(y1 * PT)} m ${n(x2 * PT)} ${n(y2 * PT)} l S`); }
  rect(x, y, w, h, fill = '0.92 0.94 0.97') { this.ops.push(`${fill} rg ${n(x * PT)} ${n(y * PT)} ${n(w * PT)} ${n(h * PT)} re f 0 0 0 rg`); }
  // ---- d2z/lightreport: vektörel yol ve raster görüntü ----
  /**
   * Çoklu çizgi / çokgen (mm). o: {w: çizgi kalınlığı mm, stroke: 'r g b' | null, fill: 'r g b' | null, close, dash: [mm, mm], join: 1 → yuvarlak köşe}
   */
  path(pts, { w = 0.2, stroke = '0 0 0', fill = null, close = false, dash = null, join = 0 } = {}) {
    const P = (pts || []).filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
    if (P.length < 2 || (!stroke && !fill)) return;
    const d = P.map((p, i) => `${n(p[0] * PT)} ${n(p[1] * PT)} ${i ? 'l' : 'm'}`).join(' ') + (close || fill ? ' h' : '');
    const op = fill && stroke ? 'B' : fill ? 'f' : 'S';
    this.ops.push(`q ${n(w * PT)} w${join ? ` ${join} j` : ''}${stroke ? ` ${stroke} RG` : ''}${fill ? ` ${fill} rg` : ''}${dash?.length ? ` [${dash.map((v) => n(v * PT)).join(' ')}] 0 d` : ''} ${d} ${op} Q`);
  }
  /** Daire (mm; 32 kenarlı çokgen) */
  circle(cx, cy, r, o = {}) {
    if (!(r > 0)) return;
    const pts = [];
    for (let i = 0; i < 32; i++) { const a = (i / 32) * 2 * Math.PI; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    this.path(pts, { ...o, close: true });
  }
  /**
   * Raster görüntü (sol-alt köşe x, y; boyut w × h mm). img: {w, h, rgb: Uint8Array (w·h·3)} | {w, h, rgba} | {w, h, jpeg: Uint8Array}.
   * RGBA'da saydamlık yumuşak maske (SMask) olur. Satırlar yukarıdan aşağıya.
   */
  image(x, y, w, h, img) {
    if (!img || !(img.w > 0 && img.h > 0) || !(w > 0 && h > 0)) return false;
    const n0 = img.w * img.h;
    if (!(img.jpeg?.length || img.rgb?.length === n0 * 3 || img.rgba?.length === n0 * 4)) return false;
    const list = this.imgs[this.pageIndex];
    const name = `Im${list.length + 1}`;
    list.push({ name, img });
    this.ops.push(`q ${n(w * PT)} 0 0 ${n(h * PT)} ${n(x * PT)} ${n(y * PT)} cm /${name} Do Q`);
    return true;
  }
  // --- akış ---
  /** Akış satırı: soldan (Arapça belgede sağdan) indent kadar içeride */
  flow(s, y, pt, { indent = 0, ...o } = {}) { if (this.rtl) this.text(this.W - this.mr - indent, y, s, pt, { ...o, align: 'right' }); else this.text(this.ml + indent, y, s, pt, o); }
  space(mm) { this.y -= mm; }
  heading(s, level = 1) {
    const pt = [0, 15, 12.5, 11][level] || 11;
    const lh = pt / PT * 1.25, lines = wrap(s, pt, this.cw, true), h = lh * lines.length;
    if (!(this._keep?.pt > pt)) this._keep = null; // önceki bölümün son koyu satırı bu başlıkla taşınmaz
    this.ensure(h + (level === 1 ? 37 : 18)); // başlık altındaki tablodan ayrı sayfada kalmaz; ana başlıkta (1) ardından gelen alt başlığa da (en çok 2 satır + 18) yer aranır
    const start = this.ops.length, top = this.y;
    this.y -= level === 1 ? 4 : 2.5;
    lines.forEach((ln, i) => this.flow(ln, this.y - lh * (i + 0.8), pt, { bold: true }));
    this.y -= h;
    if (level === 1) { this.line(this.ml, this.y - 0.8, this.W - this.mr, this.y - 0.8, 0.4); this.y -= 2.5; } else this.y -= 1;
    this._heading(start, top, pt, () => PdfDoc.prototype.heading.call(this, s, level));
  }
  /** Paragraf. Koyu ve girintisiz paragraf alt başlıktır: sayfa sonunda tek başına kalmaz (ensure) */
  para(s, pt = 9.5, { bold = false, indent = 0, gap = 1.6, color = null } = {}) {
    const lh = pt / PT * 1.32, lines = wrap(s, pt, this.cw - indent, bold), sub = bold && !indent && lines.length <= 3;
    if (sub) { if (!(this._keep?.pt > pt)) this._keep = null; this.ensure(lh * lines.length); }
    const start = this.ops.length, top = this.y;
    for (const ln of lines) {
      this.ensure(lh);
      this.flow(ln, this.y - lh * 0.8, pt, { bold, color, indent });
      this.y -= lh;
    }
    this.y -= gap;
    if (sub) this._heading(start, top, pt, () => PdfDoc.prototype.para.call(this, s, pt, { bold, indent, gap, color }));
  }
  /** Anahtar–değer listesi (iki sütun) */
  kv(pairs, pt = 9.5, keyW = 62) {
    const lh = pt / PT * 1.35;
    for (const [k, v] of unitPairs(pairs, getOutLang())) {
      const lines = wrap(v ?? '', pt, this.cw - keyW), keys = wrap(k ?? '', pt, keyW - 2, true);
      const rowsN = Math.max(lines.length, keys.length), pageRows = Math.max(1, Math.floor((this.H - this.mt - (this.header ? 6 : 0) - this.mb - 6) / lh));
      if (rowsN <= pageRows) this.ensure(lh * rowsN);
      for (let i = 0; i < rowsN; i++) { // sayfaya sığmayan uzun değer satır satır bölünür
        this.ensure(lh);
        if (keys[i] != null) this.flow(keys[i], this.y - lh * 0.8, pt, { bold: true });
        if (lines[i] != null) this.flow(lines[i], this.y - lh * 0.8, pt, { indent: keyW });
        this.y -= lh;
      }
    }
    this.y -= 1.6;
  }
  /**
   * Tablo: cols = [{t: başlık, w: mm (oransal), align}], rows = [[...]] ; satır nesnesi {cells, bold, fill, color:[idx→'r g b']}
   * Sayfa sonunda bölünür, başlık yinelenir. Sütun genişlikleri içerik alanına ölçeklenir; sığmayan sözcük / tutar varsa dar sütun genişler (colfit.js).
   */
  table(cols, rows, { pt = 8, head = true, zebra = true, fixed = false, onPart } = {}) {
    [cols, rows] = unitTable(cols, rows, getOutLang());
    const pad = 1.1, lh = pt / PT * 1.25;
    let ws = fixed ? cols.map((c) => c.w * this.cw / cols.reduce((s, col) => s + col.w, 0))
      : fitColumns(cols, rows, { width: this.cw, pad: pad * 2 + 0.05, head, measure: (s, b) => textW(s, pt, b) });
    if (this.rtl) { // Arapça belge: ilk sütun sağda, metin sağa yaslı
      ws = ws.slice().reverse();
      const rev = (a) => (a ? Array.from({ length: cols.length }, (_, i) => a[cols.length - 1 - i]) : a);
      rows = rows.map((r) => (Array.isArray(r) ? rev(r) : { ...r, cells: rev(r.cells), colors: rev(r.colors) }));
      cols = cols.map((c) => ({ ...c, align: { right: 'left', center: 'center' }[c.align] || 'right' })).reverse();
    }
    const cellLines = (cells, bold) => cols.map((_, i) => wrap(String(cells[i] ?? ''), pt, ws[i] - pad * 2, bold));
    const heightOf = (L) => Math.max(1, ...L.map((x) => x.length)) * lh + pad * 1.4;
    const pageH = () => this.H - this.mt - (this.header ? 6 : 0) - (this.mb + 6);
    const headL = head ? cellLines(cols.map((c) => c.t), true) : null, headH = headL ? heightOf(headL) : 0;
    const drawPart = (L, { bold = false, fill = null, colors = null, index } = {}) => {
      const h = heightOf(L), top = this.y;
      if (fill) this.rect(this.ml, top - h, this.cw, h, fill);
      let x = this.ml;
      L.forEach((lines, i) => {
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
      if (onPart && index != null) onPart(index, this.pageIndex, [this.ml, this.y, this.ml + this.cw, top]);
    };
    const topLine = () => this.line(this.ml, this.y, this.ml + this.cw, this.y, 0.3);
    const drawHead = () => { topLine(); if (headL) drawPart(headL, { bold: true, fill: '0.86 0.9 0.96' }); };
    const room = () => this.y - (this.mb + 6);
    const drawRow = (cells, o) => {
      let L = cellLines(cells, o.bold);
      if (heightOf(L) > room()) {
        // boş sayfaya sığan satır bölünmez; sığmayan (çok uzun metin) satır sayfalara bölünür
        const fits = heightOf(L) <= pageH() - headH;
        if (fits || room() < pad * 1.4 + lh * 3) { this.newPage(); drawHead(); }
        while (heightOf(L) > room()) {
          const m = Math.max(1, Math.floor((room() - pad * 1.4) / lh));
          drawPart(L.map((x) => x.slice(0, m)), o);
          L = L.map((x) => x.slice(m));
          this.newPage(); drawHead();
        }
      }
      drawPart(L, o);
    };
    const first = rows.length ? heightOf(cellLines(rows[0]?.cells || rows[0] || [], !!rows[0]?.bold)) : 0;
    this.ensure(headH + Math.min(first, pageH() - headH));
    drawHead();
    rows.forEach((r, i) => {
      const o = Array.isArray(r) ? { cells: r } : r;
      drawRow(o.cells, { index: i, bold: o.bold, fill: o.fill || (zebra && i % 2 ? '0.97 0.975 0.98' : null), colors: o.colors });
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
    const num = (i) => tOut('Sayfa {i} / {n}', { i: i + 1, n: N });
    const late = (p) => p.filter((o) => o instanceof LateText).map((o) => o.s);
    const header = this.chrome && this.header ? runningText(this.header, 8, this.cw) : '';
    const footer = this.chrome && this.footer ? runningText(this.footer, 7.5, this.cw - textW(num(N - 1), 7.5) - 4) : '';
    const texts = [...new Set([...this.pages.flatMap(late), header, footer, ...(this.chrome ? [num(0)] : [])].filter(needsFont))];
    const fonts = texts.length ? await PdfFonts.load(texts, { lang: this.lang }) : null;
    const rec = [];
    for (let i = 0; i < N; i++) {
      const ops = this.pages[i];
      const extra = [];
      const save = this.ops; this.ops = extra; this._chromePage = i;
      if (this.chrome) {
        if (header) { this.text(this.ml, this.H - this.mt + 1, header, 8, { color: '0.35 0.35 0.4' }); this.line(this.ml, this.H - this.mt - 0.5, this.W - this.mr, this.H - this.mt - 0.5, 0.2); }
        this.line(this.ml, this.mb - 2, this.W - this.mr, this.mb - 2, 0.2);
        if (footer) this.text(this.ml, this.mb - 6, footer, 7.5, { color: '0.35 0.35 0.4' });
        this.text(this.W - this.mr, this.mb - 6, num(i), 7.5, { align: 'right', color: '0.35 0.35 0.4' });
      }
      this.ops = save; this._chromePage = undefined;
      const imgs = [...(this.imgs?.[i] || [])];
      this._latePage = i;
      const content = [...ops, ...extra].map((o) => (o instanceof LateText ? this._late(o, fonts, imgs) : o)).join('\n');
      const stream = await deflate(new TextEncoder().encode(content.replace(/[^\x00-\x7f]/g, '?')));
      const links = (this.links[i] || []).map((l) => ({
        rect: [l.x * PT, l.y * PT, (l.x + l.w) * PT, (l.y + l.h) * PT],
        ...(l.uri ? { uri: l.uri } : { page: l.page + pageOffset, y: Number.isFinite(l.ty) ? l.ty * PT : undefined }),
      }));
      const images = [];
      for (const { name, img } of imgs) images.push(await pdfImage(name, img));
      const baseUse = scanBase(content);
      out.push({ W: this.W * PT, H: this.H * PT, stream, ...(baseUse ? { baseUse } : {}), ...(links.length ? { links } : {}), ...(images.length ? { images } : {}), ...(this.ding?.has(i) ? { dingbats: true } : {}) });
      rec.push(new Set([...content.matchAll(/\/(FR\d+) /g)].map((m) => m[1])));
    }
    // yazı tipi alt kümeleri bütün sayfalar yazıldıktan sonra kapanır; her sayfa yalnız kullandığını listeler
    const parts = fonts ? await fonts.parts(deflate) : [];
    if (parts.length) out.forEach((pg, i) => { const p = parts.filter((f) => rec[i].has(f.res)); if (p.length) pg.fontParts = p; });
    return { pages: out, outline: outlineTree(this.marks, pageOffset) };
  }
  /** Yer tutucu metnin işleçleri; yazı tipi yoksa görüntü olarak basılır (imgs'e eklenir) */
  _late(t, fonts, imgs) {
    const L = fonts.layout({ ...t, rtl: this.rtl ? true : null });
    const est = t.w * PT, real = (L.units / 1000) * t.pt;
    const k = real > est * 1.002 && est > 0 ? est / real : 1; // kestirimden geniş metin ayrılan yere sıkıştırılır
    const w = real * k;
    const x = t.align === 'right' ? t.x * PT - w : t.align === 'center' ? t.x * PT - w / 2 : t.x * PT;
    if (L.raster) {
      const r = L.raster, u = t.pt / 64, name = `Im${imgs.length + 1}`;
      imgs.push({ name, img: r });
      return `q ${n(r.w * u * k)} 0 0 ${n(r.h * u)} ${n(x)} ${n(t.y * PT - (r.base || 0) * u)} cm /${name} Do Q`;
    }
    if (L.runs.some((r) => !r.f && /[✓✔✗✘]/.test(r.s))) this.ding.add(this._latePage);
    return `q BT ${t.color ? t.color + ' rg ' : ''}${t.color && t.bold ? t.color + ' RG ' : ''}${k < 1 ? `${n(k * 100)} Tz ` : ''}1 0 0 1 ${n(x)} ${n(t.y * PT)} Tm ${PdfFonts.ops(L.runs, t.pt, t.bold, n)} ET Q`;
  }
  async build() {
    const { pages, outline } = await this.render();
    return buildPdf(pages, this.title, { ...(outline.length ? { outline } : {}), base: await basePdfFonts(pages) });
  }
}

/** PdfDoc.image girdisi → buildPdf görüntü kaydı (RGB / RGBA → Flate; JPEG olduğu gibi) — ortak kod: pdf.js pdfImageRecord */
const pdfImage = (name, img) => pdfImageRecord(name, img);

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
