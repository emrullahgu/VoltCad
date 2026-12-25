// En küçük XLSX (Office Open XML SpreadsheetML, ECMA-376 / ISO/IEC 29500-1) yazıcı ve okuyucu + CSV — saf mantık, DOM yok.
// Ek bağımlılık yoktur: zip için three.js ile gelen fflate (MIT) kullanılır (three/examples/jsm/libs/fflate.module.js).
//
// Yazılan paket (Excel, LibreOffice Calc ve Google E-Tablolar açar):
//   [Content_Types].xml, _rels/.rels, docProps/core.xml, docProps/app.xml,
//   xl/workbook.xml, xl/_rels/workbook.xml.rels, xl/styles.xml, xl/sharedStrings.xml, xl/worksheets/sheetN.xml
// Hücre türleri: sayı (t="n"), mantıksal (t="b"), metin (paylaşılan dizgi, t="s"); formül hücresi {f, v} (ECMA-376
// §18.3.1.40 <f>, önbellek değeriyle: t="str" metin, t="b", t="e" hata; çalışma kitabına fullCalcOnLoad yazılır — formül
// dili: src/formula/parser.js toText({xlsx: true})). Biçimler: 0 normal, 1 kalın (başlık), 2 kalın + gri dolgu (grup satırı), 3 iki ondalıklı sayı.
// Okuma: src/catalog-import.js readXlsx (paylaşılan dizgiler + sayfa XML'i; biçim/formül yorumlanmaz) — burada tüm sayfalar.
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { readXlsx, unzipXlsx } from './catalog-import.js';
import { t, tOut, isRtl, getOutLang } from './i18n.js';
import { csvCell, csvSep, csvUnguard, csvGuard, csvGuardData } from './csvout.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PNS = 'http://schemas.openxmlformats.org/package/2006/relationships';
/** Excel sınırları (ECMA-376 / Excel belirtimi): satır 1 048 576, sütun 16 384 (XFD), hücre metni 32 767 karakter */
export const LIMITS = { rows: 1048576, cols: 16384, cellChars: 32767, sheetName: 31 };

/** XML 1.0'da geçersiz denetim karakterlerini atar ve özel karakterleri kaçışlar */
export function xmlEscape(s) {
  return String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/** 0 → A, 25 → Z, 26 → AA */
export function colName(i) {
  let n = Math.floor(i) + 1, s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
/** (0, 0) → A1 */
export const cellRef = (r, c) => `${colName(c)}${r + 1}`;

/** Dosya oluşmadan önce sınırı aşan sayfa / hücreyi bildir. Her iki XLSX yazıcısı aynı kuralları kullanır. */
export function checkSheetLimits(name, rows) {
  if (rows.length > LIMITS.rows || rows.some((row) => row?.length > LIMITS.cols)) {
    throw new RangeError(t('Excel sayfa sınırı aşıldı: {sheet} (en çok {rows} satır, {cols} sütun).', { sheet: name, rows: LIMITS.rows, cols: LIMITS.cols }));
  }
  rows.forEach((row, r) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, c) => {
      const value = cell?.v ?? cell;
      if (typeof value === 'string' && value.length > LIMITS.cellChars) {
        throw new RangeError(t('Excel hücre sınırı aşıldı: {sheet}!{ref} (en çok {n} karakter).', { sheet: name, ref: cellRef(r, c), n: LIMITS.cellChars }));
      }
    });
  });
}

/** SpreadsheetML'in _xHHHH_ dizilerini ve XML'de geçersiz denetim karakterlerini kayıpsız yaz. */
export function xlsxText(s) {
  return xmlEscape(s.replace(/_x[\da-fA-F]{4}_/g, (m) => '_x005F_' + m.slice(1))
    .replace(/[\u0000-\u0008\u000b-\u000d\u000e-\u001f\ufffe\uffff]/g, (c) => '_x' + c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase() + '_'));
}

/** Sayfa adı: en çok 31 karakter, \ / ? * [ ] : yok, baş/son kesme işareti yok; boşsa "Sayfa" */
export function sheetName(name, taken = new Set()) {
  let s = String(name ?? '').replace(/[\\/?*[\]:\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').trim() || tOut('Sayfa');
  const cut = (n) => s.slice(0, n).replace(/[\ud800-\udbff]$/, '').replace(/'+$/, '').trimEnd();
  s = cut(LIMITS.sheetName) || tOut('Sayfa');
  let out = s, i = 2;
  const low = new Set([...taken].map((x) => x.toLowerCase()));
  while (low.has(out.toLowerCase())) { const suf = ` (${i++})`; out = cut(LIMITS.sheetName - suf.length) + suf; }
  taken.add(out);
  return out;
}

/** Yazdırma: alt bilgide sayfa adı ve "1 / 5" (alan kodları; dilden bağımsız) */
export const PAGE_FOOT = '<headerFooter><oddFooter>&amp;L&amp;A&amp;R&amp;P / &amp;N</oddFooter></headerFooter>';
/** Her yazdırma sayfasında yinelenen başlık satırı (_xlnm.Print_Titles; row: 1 tabanlı) */
export const printTitle = (name, sheet, row) => `<definedName name="_xlnm.Print_Titles" localSheetId="${sheet}">${xmlEscape(`'${String(name).replace(/'/g, "''")}'!$${row}:$${row}`)}</definedName>`;
export const definedNames = (list) => (list.length ? `<definedNames>${list.join('')}</definedNames>` : '');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** Hücre değeri → {t: 'n'|'b'|'s', v} ya da null (boş hücre) */
function cellOf(v) {
  if (v == null || v === '') return null;
  if (isNum(v)) return { t: 'n', v };
  if (typeof v === 'boolean') return { t: 'b', v: v ? 1 : 0 };
  if (v instanceof Date && !isNaN(v)) return { t: 's', v: v.toISOString().slice(0, 10) };
  if (typeof v === 'object' && typeof v.f === 'string' && v.f) return { t: 'f', f: v.f.replace(/^=/, ''), v: v.v, s: v.s }; // formül + önbellek değeri
  if (typeof v === 'object' && 'v' in v) { const c = cellOf(v.v); return c ? { ...c, s: v.s } : null; } // {v, s: biçim}
  const s = String(v);
  return s ? { t: 's', v: s } : null;
}

/**
 * Çalışma kitabı yazar.
 * @param {{name: string, rows: any[][], header?: number, widths?: number[], freeze?: boolean, autoFilter?: boolean,
 *          styles?: Record<number, number>}[]} sheets
 *   rows: satırlar (hücre: sayı, metin, mantıksal, Date ya da {v, s} biçimli değer); header: kalın yazılacak baştaki satır
 *   sayısı (varsayılan 1); widths: sütun genişlikleri (karakter); wrap: metin hücrelerinde satır kaydır; freeze: başlık satırlarını dondur; autoFilter: başlığa
 *   süzgeç (filterRows: kapsadığı veri satırı sayısı, notlar dışarıda kalsın); landscape: yatay yazdırma (verilmezse genişlikten); styles: satır indeksi → biçim (2: grup satırı)
 * @param {{title?: string, creator?: string, date?: Date}} meta
 * @returns {Uint8Array} .xlsx baytları
 */
export function writeXlsx(sheets, meta = {}) {
  const list = (Array.isArray(sheets) ? sheets : [sheets]).filter(Boolean);
  if (!list.length) list.push({ name: tOut('Sayfa'), rows: [] });
  const taken = new Set();
  const names = list.map((s) => sheetName(s.name, taken));
  const sst = [], sstIndex = new Map();
  let sstCount = 0;
  const si = (s) => { sstCount++; let i = sstIndex.get(s); if (i == null) { i = sst.length; sst.push(s); sstIndex.set(s, i); } return i; };
  const files = {}, rtl = isRtl(getOutLang()) ? ' rightToLeft="1"' : '';
  let formulas = 0, wrapped = false;
  const titles = [];
  list.forEach((sh, k) => {
    const rows = sh.rows || [];
    checkSheetLimits(names[k], rows);
    const header = Number.isInteger(sh.header) ? Math.max(0, sh.header) : 1;
    let maxC = 0;
    const rowXml = [];
    rows.forEach((row, r) => {
      const cells = [];
      const rs = sh.styles?.[r] ?? (r < header ? 1 : 0);
      (Array.isArray(row) ? row : []).forEach((v, c) => {
        const cell = cellOf(v);
        if (!cell) return;
        maxC = Math.max(maxC, c + 1);
        let s = cell.s ?? rs;
        if (!s && cell.t === 's' && sh.wrap) { wrapped = true; s = 4; }
        const sa = s ? ` s="${s}"` : '';
        if (cell.t === 'f') { formulas++; cells.push(formulaCell(cellRef(r, c), sa, cell)); }
        else if (cell.t === 'n') cells.push(`<c r="${cellRef(r, c)}"${sa}><v>${cell.v}</v></c>`);
        else if (cell.t === 'b') cells.push(`<c r="${cellRef(r, c)}"${sa} t="b"><v>${cell.v}</v></c>`);
        else cells.push(`<c r="${cellRef(r, c)}"${sa} t="s"><v>${si(cell.v)}</v></c>`);
      });
      if (cells.length) rowXml.push(`<row r="${r + 1}">${cells.join('')}</row>`);
    });
    const dim = maxC && rows.length ? `A1:${cellRef(rows.length - 1, maxC - 1)}` : 'A1';
    const freeze = sh.freeze !== false && header > 0 && rows.length > header
      ? `<sheetViews><sheetView${rtl} workbookViewId="0"${k === 0 ? ' tabSelected="1"' : ''}><pane ySplit="${header}" topLeftCell="A${header + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView${rtl} workbookViewId="0"${k === 0 ? ' tabSelected="1"' : ''}/></sheetViews>`;
    const widths = Array.isArray(sh.widths) ? sh.widths : autoWidths(rows);
    const landscape = sh.landscape ?? widths.reduce((s, w) => s + Math.min(120, +w || 10), 0) > 95; // dikey A4'e okunur ölçekte sığmayan tablo yatay
    if (header > 0 && rows.length > header) titles.push(printTitle(names[k], k, header));
    const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(2, Math.min(120, +w || 10)).toFixed(2)}" customWidth="1"/>`).join('')}</cols>` : '';
    const af = sh.autoFilter && header > 0 && maxC ? `<autoFilter ref="A${header}:${cellRef(Math.max(header - 1, sh.filterRows != null ? header - 1 + sh.filterRows : rows.length - 1), maxC - 1)}"/>` : '';
    files[`xl/worksheets/sheet${k + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="${RNS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${dim}"/>${freeze}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowXml.join('')}</sheetData>${af}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>${PAGE_FOOT}</worksheet>`;
  });
  const now = (meta.date instanceof Date ? meta.date : new Date()).toISOString().replace(/\.\d+Z$/, 'Z');
  files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${list.map((_, k) => `<Override PartName="/xl/worksheets/sheet${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  files['_rels/.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PNS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  files['docProps/core.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(meta.title || '')}</dc:title><dc:creator>${xmlEscape(meta.creator || 'VoltCAD')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  files['docProps/app.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>VoltCAD</Application></Properties>`;
  files['xl/workbook.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="${RNS}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, k) => `<sheet name="${xmlEscape(n)}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets>${definedNames(titles)}${formulas ? '<calcPr calcId="191029" fullCalcOnLoad="1"/>' : ''}</workbook>`;
  files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PNS}">${list.map((_, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${k + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${list.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  files['xl/styles.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6EAF0"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${wrapped ? 5 : 4}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>${wrapped ? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' : ''}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  files['xl/sharedStrings.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${NS}" count="${sstCount}" uniqueCount="${sst.length}">${sst.map((s) => `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ''}>${xlsxText(s)}</t></si>`).join('')}</sst>`;
  const u8 = {};
  for (const [k, v] of Object.entries(files)) u8[k] = strToU8(v);
  return zipSync(u8, { level: 6 });
}

/** Formül hücresi XML'i: <f> + önbellek değeri (sayı / metin t="str" / mantıksal t="b" / hata t="e") */
function formulaCell(ref, sa, cell) {
  const f = `<f>${xmlEscape(cell.f)}</f>`;
  const v = cell.v;
  if (isNum(v)) return `<c r="${ref}"${sa}>${f}<v>${v}</v></c>`;
  if (typeof v === 'boolean') return `<c r="${ref}"${sa} t="b">${f}<v>${v ? 1 : 0}</v></c>`;
  if (v && typeof v === 'object' && typeof v.error === 'string') return `<c r="${ref}"${sa} t="e">${f}<v>${xmlEscape(v.error)}</v></c>`;
  if (typeof v === 'string') return `<c r="${ref}"${sa} t="str">${f}<v>${xlsxText(v)}</v></c>`;
  return `<c r="${ref}"${sa}>${f}</c>`;
}

/** İçerikten sütun genişliği (karakter; en çok 60) */
export function autoWidths(rows, max = 60) {
  const w = [];
  for (const row of rows || []) (row || []).forEach((v, i) => {
    const c = cellOf(v);
    if (c && c.t === 'f') { w[i] = Math.max(w[i] || 6, Math.min(max, String(c.v ?? '').length + 2)); return; }
    const len = c ? (c.t === 'n' ? String(+c.v.toFixed(4)).length : String(c.v).split('\n').reduce((m, l) => Math.max(m, l.length), 0)) : 0;
    w[i] = Math.max(w[i] || 6, Math.min(max, len + 2));
  });
  return Array.from(w, (x) => x || 6);
}

/**
 * Çalışma kitabının tüm sayfaları (basit tablolar: paylaşılan dizgiler + sayfa XML'i). Biçim ve formül yorumlanmaz;
 * formüllü hücrede önbellek değeri okunur. o.percentScale: yüzde biçimli sayısal hücreler gösterilen değere (×100) çevrilir;
 * o.isoDates: tarih biçimli hücreler ISO metne çevrilir.
 * @returns {{sheets: {name: string, rows: (string|number)[][]}[]}}
 */
export function readWorkbook(bytes, o = {}) {
  const files = unzipXlsx(bytes); // arşiv bir kez (sınırlı) açılır, tüm sayfalarda yeniden kullanılır
  const opt = { percentScale: !!o.percentScale, isoDates: !!o.isoDates, files };
  const first = readXlsx(null, { sheet: 0, ...opt });
  const out = [{ name: first.sheet, rows: first.rows }];
  for (let i = 1; i < first.sheets.length; i++) { const s = readXlsx(null, { sheet: i, ...opt }); out.push({ name: s.sheet, rows: s.rows }); }
  return { sheets: out };
}

// ---------------------------------------------------------------- CSV (RFC 4180 benzeri; Excel Türkçe yerel ayarı için ';')

const cellOut = (v, sep, dec, guard) => {
  if (v != null && typeof v === 'object' && 'v' in v) v = v.v;
  return csvCell(v, sep, dec, guard);
};
/**
 * Satırlar → CSV metni. Ayırıcı ve ondalık çıktı dilinden (csvout.js); sep verilirse ';' ile virgül, ötekilerle nokta.
 * guard: formül koruması; 'data' — başka programın okuyacağı değişim dosyasında (SCADA) dar kural (csvGuardData). bom: UTF-8 BOM (Excel Türkçe karakterleri tanısın).
 */
export function toCsv(rows, { sep = csvSep(), dec = sep === ';' ? ',' : '.', bom = true, eol = '\r\n', guard = true } = {}) {
  return (bom ? '﻿' : '') + (rows || []).map((r) => (r || []).map((v) => cellOut(v, sep, dec, guard === 'data' ? csvGuardData : csvGuard)).join(sep)).join(eol);
}

/** CSV metni → satırlar (tırnaklı alanlar, kaçışlı tırnak, CRLF). sep verilmezse ilk satırdan ; , ya da sekme seçilir */
export function parseCsv(text, sep = null) {
  let s = String(text ?? '').replace(/^﻿/, '');
  if (!sep) {
    const line = s.split(/\r\n|\r|\n/, 1)[0] || '';
    const cnt = (ch) => line.split(ch).length - 1;
    sep = [';', '\t', ','].reduce((best, ch) => (cnt(ch) > cnt(best) ? ch : best), ';');
  }
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(csvUnguard(cell)); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(csvUnguard(cell)); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(csvUnguard(cell)); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}
