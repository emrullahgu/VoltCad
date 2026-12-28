// Word (.docx, ECMA-376 WordprocessingML) belge yazıcı — saf mantık, DOM yok. Belge: docs/features/reports.md § Word
//
// DocxDoc, PdfDoc ile AYNI akış arayüzünü sunar (heading, para, kv, table, space, newPage, bookmark …): PDF raporunu üreten
// kod, sınıf değiştirilerek aynı içerikle DÜZENLENEBİLİR Word belgesi üretir:  electricalReport(list, meta, src, { Doc: DocxDoc }).
//   - Başlıklar gerçek "Başlık 1–3" biçimidir (gezinme bölmesi ve içindekiler tablosu çalışır); tablolar gerçek Word tablosudur
//     (başlık satırı her sayfada yinelenir, satır sayfa ortasından bölünmez), sayfa numarası alandır.
//   - Doğrudan çizilen grafikler (text / line / rect / path / circle / image) Word'e vektörel EMF ya da PNG resim olarak girer.
//   - Belge dili (lang) yazım denetimini, Arapça belge paragraf / tablo yönünü (bidi) belirler.
import { zipSync, strToU8, zlibSync } from 'three/examples/jsm/libs/fflate.module.js';
import { PdfDoc, textW } from './pdfdoc.js';
import { fitColumns } from './colfit.js';
import { xmlEscape } from './xlsx.js';
import { numLocale, tOut, getOutLang } from './i18n.js';
import { unitPairs, unitTable } from './birimru.js';
import { emf } from './emf.js';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const tw = (mm) => Math.round((mm / 25.4) * 1440);
const hex = (c) => { const a = String(c || '').trim().split(/\s+/).map(Number); return a.length === 3 && a.every(Number.isFinite) ? a.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase() : null; };
const EA = { 'zh-CN': 'Microsoft YaHei', ja: 'Yu Gothic', ko: 'Malgun Gothic' };

export class DocxDoc extends PdfDoc {
  constructor(o = {}) { super(o); this.isDocx = true; }
  newPage() {
    if (!this.body) { this.body = []; this.media = []; this.draw = []; this.marksN = 0; this.pending = []; this.pages = [[]]; this.links = [[]]; this.imgs = [[]]; } else { this._flush(); if (this.body.length) this.body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>'); }
    this.y = this.H - this.mt - (this.header ? 6 : 0);
  }
  ensure(h) { this._flush(); if (this.y - h < this.mb + 6) this.y = this.H - this.mt - (this.header ? 6 : 0); } // sayfayı Word böler
  bookmark(title) { this.pending.push(String(title ?? '')); } // başlıklar zaten gezinme bölmesinde
  link() { /* PDF'e özgü */ }
  // --- metin parçaları ---
  _run(s, { pt, bold, color } = {}) {
    const c = hex(color), size = pt ? Math.max(2, Math.round(pt * 2)) : 0;
    const pr = `${bold ? '<w:b/><w:bCs/>' : ''}${c && c !== '000000' ? `<w:color w:val="${c}"/>` : ''}${size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ''}${this.rtl ? '<w:rtl/>' : ''}`;
    const parts = String(s ?? '').split(/\r\n|\r|\n/).map((l) => l.split('\t').map((x) => (x ? `<w:t xml:space="preserve">${xmlEscape(x)}</w:t>` : '')).join('<w:tab/>')).join('<w:br/>');
    return parts ? `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${parts}</w:r>` : '';
  }
  _p(runs, { style = '', after = 0, before = 0, indent = 0, align = '', keep = false } = {}) {
    // CT_PPr öğe sırası: pStyle, keepNext, bidi, spacing, ind, jc
    const jc = align && align !== 'left' ? `<w:jc w:val="${align}"/>` : ''; // bidi paragrafta Word left/right'ı baş/son sayar
    return `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${keep ? '<w:keepNext/>' : ''}${this.rtl ? '<w:bidi/>' : ''}<w:spacing w:before="${tw(before)}" w:after="${tw(after)}"/>${indent ? `<w:ind w:left="${tw(indent)}"/>` : ''}${jc}</w:pPr>${runs}</w:p>`;
  }
  // --- akış ---
  space(mm) { this._flush(); this.gapNext = (this.gapNext || 0) + mm; }
  _gap() { const g = this.gapNext || 0; this.gapNext = 0; return g; }
  /** Son yazılan koyu paragraf başlık sayılmasın (ardından yine koyu satır ya da yeni bölüm geldi) */
  _unkeep(pt) { const k = this._sub, i = this.body.length - 1; if (k?.i === i && k.pt <= pt) this.body[i] = this.body[i].replace('<w:keepNext/>', ''); }
  heading(s, level = 1) { this._flush(); this._unkeep([0, 15, 12.5, 11][level] || 11); const g = this._gap(); if (g) this.body.push(this._p('', { after: g })); this.body.push(`<w:p><w:pPr><w:pStyle w:val="Heading${Math.min(3, Math.max(1, level))}"/>${this.rtl ? '<w:bidi/>' : ''}</w:pPr>${this._run(s)}</w:p>`); }
  para(s, pt = 9.5, { bold = false, indent = 0, gap = 1.6, color = null } = {}) {
    this._flush();
    const sub = bold && !indent; // koyu, girintisiz paragraf alt başlıktır: ardından gelenle aynı sayfada kalır
    if (sub) this._unkeep(pt);
    this.body.push(this._p(this._run(s, { pt, bold, color }), { after: Math.max(0, gap), before: this._gap(), indent, keep: sub }));
    if (sub) this._sub = { i: this.body.length - 1, pt };
  }
  flow(s, y, pt, o = {}) { this.para(s, pt, o); }
  _cell(w, inner, { fill = null, borders = '' } = {}) { const f = hex(fill); return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${borders}${f ? `<w:shd w:val="clear" w:color="auto" w:fill="${f}"/>` : ''}</w:tcPr>${inner}</w:tc>`; }
  _table(ws, rows, border) {
    const b = border ? `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="8A8F98"/>`).join('')}</w:tblBorders>` : '';
    this.body.push(`<w:tbl><w:tblPr>${this.rtl ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${ws.reduce((a, x) => a + x, 0)}" w:type="dxa"/>${b}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${ws.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`, this._p('', { after: 1 }).replace('<w:spacing ', '<w:spacing w:line="120" w:lineRule="exact" ')); // tablolar arasında ayırıcı paragraf
  }
  kv(pairs, pt = 9.5, keyW = 62) {
    this._flush(); if (!pairs.length) return;
    const g = this._gap(); if (g) this.body.push(this._p('', { after: g, keep: true }));
    const ws = [tw(keyW), tw(this.cw - keyW)];
    this._table(ws, unitPairs(pairs, getOutLang()).map(([k, v]) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${this._cell(ws[0], this._p(this._run(k ?? '', { pt, bold: true }), { after: 0.5 }))}${this._cell(ws[1], this._p(this._run(v ?? '', { pt }), { after: 0.5 }))}</w:tr>`), false);
  }
  table(cols, rows, { pt = 8, head = true, zebra = true } = {}) {
    this._flush();
    const g = this._gap(); if (g) this.body.push(this._p('', { after: g, keep: true }));
    [cols, rows] = unitTable(cols, rows, getOutLang());
    const ws = fitColumns(cols, rows, { width: this.cw, pad: 2.7, head, measure: (s, b) => textW(s, pt, b) * 1.02 }).map((w) => Math.max(200, tw(w)));
    const row = (cells, { bold, fill, colors, hd } = {}) => `<w:tr><w:trPr><w:cantSplit/>${hd ? '<w:tblHeader/>' : ''}</w:trPr>${cols.map((c, i) => this._cell(ws[i], this._p(this._run(cells[i] ?? '', { pt, bold, color: colors?.[i] }), { align: c.align }), { fill })).join('')}</w:tr>`;
    const out = head ? [row(cols.map((c) => c.t), { bold: true, fill: '0.86 0.9 0.96', hd: true })] : [];
    rows.forEach((r, i) => { const o = Array.isArray(r) ? { cells: r } : r; out.push(row(o.cells || [], { bold: o.bold, colors: o.colors, fill: o.fill || (zebra && i % 2 ? '0.97 0.975 0.98' : null) })); });
    if (out.length) this._table(ws, out, true);
  }
  // --- serbest çizim: ardışık çizim işleçleri tek resimde toplanır ---
  text(x, y, s, pt = 10, { bold = false, align = 'left', color = null } = {}) { this.draw.push({ k: 'text', x, y, s: String(s ?? ''), pt, bold, align, color }); }
  line(x1, y1, x2, y2, w = 0.2) { this.draw.push({ k: 'path', pts: [[x1, y1], [x2, y2]], w, stroke: '0 0 0' }); }
  rect(x, y, w, h, fill = '0.92 0.94 0.97') { this.draw.push({ k: 'path', pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], fill, stroke: null, close: true }); }
  path(pts, { w = 0.2, stroke = '0 0 0', fill = null, close = false, dash = null } = {}) {
    const P = (pts || []).filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
    if (P.length >= 2 && (stroke || fill)) this.draw.push({ k: 'path', pts: P, w, stroke, fill, close, dash });
  }
  image(x, y, w, h, img) {
    if (!img || !(img.w > 0 && img.h > 0) || !(w > 0 && h > 0)) return false;
    this._flush();
    const data = img.jpeg?.length ? img.jpeg : png(img); if (!data) return false;
    this._pic(data, img.jpeg?.length ? 'jpeg' : 'png', w, h);
    return true;
  }
  _pic(data, ext, w, h) {
    const k = Math.min(1, this.cw / w), i = this.media.push({ data, ext }), cx = Math.round(w * k * 36000), cy = Math.round(h * k * 36000);
    this.body.push(this._p(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${i}" name="VoltCAD ${i}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${i}" name="image${i}.${ext}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdM${i}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, { after: 1.5 }));
  }
  _flush() {
    const D = this.draw; if (!D?.length) return;
    this.draw = [];
    let y0 = Infinity, y1 = -Infinity;
    for (const p of D) if (p.k === 'text') { y0 = Math.min(y0, p.y - p.pt * 0.1); y1 = Math.max(y1, p.y + p.pt * 0.36); } else for (const q of p.pts) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    y0 -= 0.5; y1 += 0.5;
    const x0 = this.ml - 0.5, w = this.cw + 1;
    const mv = D.map((p) => (p.k === 'text' ? { ...p, x: p.x - x0, y: p.y - y0 } : { ...p, pts: p.pts.map((q) => [q[0] - x0, q[1] - y0]) }));
    this._pic(emf(w, y1 - y0, mv), 'emf', w, y1 - y0);
  }
  async render() { throw new Error(tOut('Word belgesi PDF kitabına eklenemez')); }
  /** @returns {Promise<Uint8Array>} .docx baytları */
  async build() {
    this._flush();
    const lang = numLocale(this.lang).replace(/-u-.*/, ''), tag = lang === 'ar' ? 'ar-SA' : lang;
    const ns = `xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
    const grey = { pt: 7.5, color: '0.35 0.35 0.4' }, bidi = this.rtl ? '<w:bidi/>' : '';
    const fld = (code) => `<w:r><w:rPr><w:color w:val="595966"/><w:sz w:val="15"/><w:szCs w:val="15"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="595966"/><w:sz w:val="15"/><w:szCs w:val="15"/></w:rPr><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:rPr><w:color w:val="595966"/><w:sz w:val="15"/><w:szCs w:val="15"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>${this._run('1', grey)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const pageNo = tOut('Sayfa {i} / {n}').split(/(\{[in]\})/).map((s) => (s === '{i}' ? fld('PAGE') : s === '{n}' ? fld('NUMPAGES') : this._run(s, grey))).join('');
    const bar = (side, inner) => `<w:p><w:pPr><w:pBdr><w:${side} w:val="single" w:sz="4" w:space="3" w:color="8A8F98"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${tw(this.cw)}"/></w:tabs>${bidi}</w:pPr>${inner}</w:p>`;
    const land = this.W > this.H;
    const sect = `<w:sectPr>${this.header ? '<w:headerReference w:type="default" r:id="rIdH"/>' : ''}<w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="${tw(this.W)}" w:h="${tw(this.H)}"${land ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(this.mt + (this.header ? 4 : 0))}" w:right="${tw(this.mr)}" w:bottom="${tw(this.mb + 2)}" w:left="${tw(this.ml)}" w:header="${tw(9)}" w:footer="${tw(8)}" w:gutter="0"/>${bidi}</w:sectPr>`;
    const body = this.body.length ? this.body : [this._p('')];
    const F = {};
    const ea = EA[this.lang] || 'Arial';
    const hs = (n, sz, before, line) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/>${line ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="404040"/></w:pBdr>' : ''}<w:spacing w:before="${before}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`;
    const ext = [...new Set(this.media.map((m) => m.ext))];
    F['[Content_Types].xml'] = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${ext.map((e) => `<Default Extension="${e}" ContentType="image/${e === 'emf' ? 'x-emf' : e}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>${this.header ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
    F['_rels/.rels'] = `${XML}<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    F['docProps/core.xml'] = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(this.title)}</dc:title><dc:creator>VoltCAD</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
    F['word/_rels/document.xml.rels'] = `${XML}<Relationships xmlns="${REL}"><Relationship Id="rIdS" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rIdT" Type="${R}/settings" Target="settings.xml"/>${this.header ? `<Relationship Id="rIdH" Type="${R}/header" Target="header1.xml"/>` : ''}<Relationship Id="rIdF" Type="${R}/footer" Target="footer1.xml"/>${this.media.map((m, i) => `<Relationship Id="rIdM${i + 1}" Type="${R}/image" Target="media/image${i + 1}.${m.ext}"/>`).join('')}</Relationships>`;
    F['word/settings.xml'] = `${XML}<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="708"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
    F['word/styles.xml'] = `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="${ea}" w:cs="Arial"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:lang w:val="${tag}" w:eastAsia="${EA[this.lang] ? tag : 'zh-CN'}" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>${hs(1, 30, 240, true)}${hs(2, 25, 180)}${hs(3, 22, 140)}</w:styles>`;
    if (this.header) F['word/header1.xml'] = `${XML}<w:hdr ${ns}>${bar('bottom', this._run(this.header, { ...grey, pt: 8 }))}</w:hdr>`;
    F['word/footer1.xml'] = `${XML}<w:ftr ${ns}>${bar('top', `${this._run(this.footer, grey)}<w:r><w:tab/></w:r>${pageNo}`)}</w:ftr>`;
    F['word/document.xml'] = `${XML}<w:document ${ns}><w:body>${body.join('')}${sect}</w:body></w:document>`;
    const u8 = {};
    for (const [k, v] of Object.entries(F)) u8[k] = strToU8(v);
    this.media.forEach((m, i) => { u8[`word/media/image${i + 1}.${m.ext}`] = m.ext === 'emf' ? m.data : [m.data, { level: 0 }]; });
    return zipSync(u8, { level: 6 });
  }
}

/** PNG (RGB / RGBA, 8 bit) */
export function png({ w, h, rgb, rgba }) {
  const src = rgba?.length === w * h * 4 ? rgba : rgb?.length === w * h * 3 ? rgb : null; if (!src) return null;
  const bpp = src === rgba ? 4 : 3, raw = new Uint8Array(h * (w * bpp + 1));
  for (let y = 0; y < h; y++) raw.set(src.subarray(y * w * bpp, (y + 1) * w * bpp), y * (w * bpp + 1) + 1);
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer); v.setUint32(0, w); v.setUint32(4, h); ihdr[8] = 8; ihdr[9] = bpp === 4 ? 6 : 2;
  const chunk = (t, d) => { const b = new Uint8Array(d.length + 12), q = new DataView(b.buffer); q.setUint32(0, d.length); for (let i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i); b.set(d, 8); q.setUint32(d.length + 8, crc(b.subarray(4, d.length + 8))); return b; };
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
let T = null;
function crc(b) { if (!T) { T = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[i] = c; } } let c = ~0; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
