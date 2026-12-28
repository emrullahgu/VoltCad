// Formül koruyan XLSX yazıcı (hak ediş tabloları) + formül denetleyicisi — saf mantık, DOM yok.
// src/xlsx.js yazıcısı yalnız değer yazar; bu yazıcı aynı paket yapısını (ECMA-376 SpreadsheetML) kullanır ve hücreye
// formül (<f>) ile değer önbelleğini (<v>) BİRLİKTE yazar: dosya Excel / LibreOffice Calc'ta açılınca formüller canlıdır,
// formülü yorumlamayan okuyucular (ör. src/catalog-import.js readXlsx) da hesaplanmış değeri görür. Çalışma kitabı
// "açılışta yeniden hesapla" (calcPr fullCalcOnLoad) işaretlidir.
// Formül dili: dosya içi biçim (İngilizce işlev adları, ',' ayırıcı, '.' ondalık) — Excel Türkçe arayüzde TOPLA/YUVARLA gösterir.
// checkFormulas(): yazılan formüllerin küçük bir alt kümesini (+ − × ÷, hücre/aralık başvurusu, başka sayfa, SUM, ROUND,
// SUMPRODUCT, ABS, INT, RANK, MIN, MAX) değerlendirip önbellek değerleriyle karşılaştırır (testlerde ve dışa aktarım öncesi öz denetim).
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { xmlEscape, colName, cellRef, sheetName, checkSheetLimits, xlsxText, PAGE_FOOT, printTitle, definedNames } from '../xlsx.js';
import { t, tOut, isRtl, getOutLang, numLocale } from '../i18n.js';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PNS = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** Biçim indeksleri (styles.xml cellXfs sırası) */
export const ST = Object.freeze({ normal: 0, bold: 1, head: 2, money: 3, qty: 4, moneyB: 5, pct: 6, qtyB: 7, idx: 8, title: 9, note: 10, wrap: 11, totalMoney: 12, date: 13, price: 14 });

/** ISO tarih → gerçek Excel tarihi (sıralanır, hesaba girer). Tarih değilse metin */
export function dateCell(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim()), ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  return Number.isFinite(ms) && +m[1] >= 1901 && new Date(ms).toISOString().slice(0, 10) === m[0] ? { v: ms / 86400000 + 25569, s: ST.date } : String(iso ?? '');
}

// Yerleşik 14 numaralı biçim Excel'in diline bağlıdır. Belge dilinin gün/ay sırasını ve ayracını açıkça yaz.
function dateFormat() {
  const fmt = new Intl.DateTimeFormat(numLocale(getOutLang()), { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' });
  const parts = { year: 'yyyy', month: 'mm', day: 'dd' };
  return fmt.formatToParts(new Date(0)).map(({ type, value }) => parts[type] || value.replace(/[\u200e\u200f\u061c]/g, '')).join('');
}

/** Sayfa adının formül içindeki başvurusu: 'Hak ediş 1'!  (kesme işareti ikilenir) */
export const sheetRef = (name) => `'${String(name).replace(/'/g, "''")}'!`;
/** Mutlak olmayan hücre adresi (0 tabanlı) */
export const A1 = (r, c) => cellRef(r, c);
export { colName };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function cellOf(v) {
  if (v == null || v === '') return null;
  if (isNum(v)) return { t: 'n', v };
  if (typeof v === 'boolean') return { t: 'b', v: v ? 1 : 0 };
  if (typeof v === 'object') {
    if (v.f) return { t: 'f', f: String(v.f).replace(/^=/, ''), v: v.v, s: v.s };
    if ('v' in v) { const c = cellOf(v.v); return c ? { ...c, s: v.s } : (v.s != null ? { t: 'e', s: v.s } : null); }
    return null;
  }
  const s = String(v);
  return s ? { t: 's', v: s } : null;
}

const styles = () => `<numFmts count="6"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.000######"/><numFmt numFmtId="166" formatCode="0.00%"/><numFmt numFmtId="167" formatCode="0.000000"/><numFmt numFmtId="168" formatCode="${xmlEscape(dateFormat())}"/><numFmt numFmtId="169" formatCode="#,##0.00##"/></numFmts>`
  + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="13"/><name val="Calibri"/><family val="2"/></font><font><i/><sz val="9"/><color rgb="FF555555"/><name val="Calibri"/><family val="2"/></font></fonts>'
  + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6EAF0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF4D6"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color auto="1"/></top><bottom style="double"><color auto="1"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="15">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' // 0 normal
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' // 1 kalın
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>' // 2 başlık
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' // 3 para
  + '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' // 4 miktar
  + '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' // 5 kalın para
  + '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' // 6 yüzde
  + '<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' // 7 kalın miktar
  + '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' // 8 endeks/katsayı
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' // 9 sayfa başlığı
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1"/></xf>' // 10 not
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' // 11 kaydırmalı metin
  + '<xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' // 12 toplam
  + '<xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>' // 13 tarih
  + '<xf numFmtId="169" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' // 14 birim fiyat
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>';

/**
 * Çalışma kitabı yazar (formüllü).
 * @param {{name: string, rows: any[][], widths?: number[], freeze?: number, landscape?: boolean}[]} sheets
 *   hücre: sayı | metin | mantıksal | {v, s} | {f: 'SUM(D2:D9)', v: önbellek değeri, s: biçim}
 *   freeze: dondurulacak üst satır sayısı (0: yok)
 * @param {{title?: string, creator?: string, date?: Date}} meta
 * @returns {Uint8Array}
 */
export function writeXlsxF(sheets, meta = {}) {
  const list = (Array.isArray(sheets) ? sheets : [sheets]).filter(Boolean);
  if (!list.length) list.push({ name: tOut('Sayfa'), rows: [] });
  const taken = new Set();
  const names = list.map((s) => sheetName(s.name, taken));
  const sst = [], sstIndex = new Map();
  let sstCount = 0;
  const si = (s) => { sstCount++; let i = sstIndex.get(s); if (i == null) { i = sst.length; sst.push(s); sstIndex.set(s, i); } return i; };
  const files = {}, rtl = isRtl(getOutLang()) ? ' rightToLeft="1"' : '';
  const titles = []; // yazdırırken her sayfada yinelenen başlık satırı
  list.forEach((sh, k) => {
    const rows = sh.rows || [];
    checkSheetLimits(names[k], rows);
    let maxC = 0;
    const rowXml = [];
    rows.forEach((row, r) => {
      const cells = [];
      (Array.isArray(row) ? row : []).forEach((v, c) => {
        const cell = cellOf(v);
        if (!cell) return;
        maxC = Math.max(maxC, c + 1);
        const sa = cell.s ? ` s="${cell.s}"` : '';
        const ref = cellRef(r, c);
        if (cell.t === 'f') {
          const fx = `<f>${xmlEscape(cell.f)}</f>`;
          if (isNum(cell.v)) cells.push(`<c r="${ref}"${sa}>${fx}<v>${cell.v}</v></c>`);
          else if (typeof cell.v === 'string' && cell.v) cells.push(`<c r="${ref}"${sa} t="str">${fx}<v>${xlsxText(cell.v)}</v></c>`);
          else cells.push(`<c r="${ref}"${sa}>${fx}</c>`);
        } else if (cell.t === 'n') cells.push(`<c r="${ref}"${sa}><v>${cell.v}</v></c>`);
        else if (cell.t === 'b') cells.push(`<c r="${ref}"${sa} t="b"><v>${cell.v}</v></c>`);
        else if (cell.t === 'e') cells.push(`<c r="${ref}"${sa}/>`);
        else cells.push(`<c r="${ref}"${sa} t="s"><v>${si(cell.v)}</v></c>`);
      });
      if (cells.length) rowXml.push(`<row r="${r + 1}">${cells.join('')}</row>`);
    });
    const dim = maxC && rows.length ? `A1:${cellRef(rows.length - 1, maxC - 1)}` : 'A1';
    const fr = Number.isInteger(sh.freeze) && sh.freeze > 0 && rows.length > sh.freeze ? sh.freeze : 0;
    const view = fr
      ? `<sheetViews><sheetView${rtl} workbookViewId="0"${k === 0 ? ' tabSelected="1"' : ''}><pane ySplit="${fr}" topLeftCell="A${fr + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView${rtl} workbookViewId="0"${k === 0 ? ' tabSelected="1"' : ''}/></sheetViews>`;
    const widths = Array.isArray(sh.widths) ? sh.widths : [];
    const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(2, Math.min(120, +w || 10)).toFixed(2)}" customWidth="1"/>`).join('')}</cols>` : '';
    const setup = `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${sh.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>${PAGE_FOOT}`;
    if (fr) titles.push(printTitle(names[k], k, fr));
    files[`xl/worksheets/sheet${k + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="${RNS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${dim}"/>${view}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowXml.join('')}</sheetData>${setup}</worksheet>`;
  });
  const now = (meta.date instanceof Date ? meta.date : new Date()).toISOString().replace(/\.\d+Z$/, 'Z');
  files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${list.map((_, k) => `<Override PartName="/xl/worksheets/sheet${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  files['_rels/.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PNS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  files['docProps/core.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(meta.title || '')}</dc:title><dc:creator>${xmlEscape(meta.creator || 'VoltCAD')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  files['docProps/app.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>VoltCAD</Application></Properties>`;
  files['xl/workbook.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="${RNS}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, k) => `<sheet name="${xmlEscape(n)}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets>${definedNames(titles)}<calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`;
  files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PNS}">${list.map((_, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${k + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${list.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  files['xl/styles.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${NS}">${styles()}</styleSheet>`;
  files['xl/sharedStrings.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${NS}" count="${sstCount}" uniqueCount="${sst.length}">${sst.map((s) => `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ''}>${xlsxText(s)}</t></si>`).join('')}</sst>`;
  const u8 = {};
  for (const [k, v] of Object.entries(files)) u8[k] = strToU8(v);
  return zipSync(u8, { level: 6 });
}

// ---------------------------------------------------------------- formül denetimi

const colIdx = (s) => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
/** Excel ROUND: yarım değer sıfırdan uzağa */
export function xround(v, d = 0) {
  const f = 10 ** d;
  return Math.sign(v) * Math.round(Math.abs(v) * f * (1 + Number.EPSILON) + 1e-9) / f;
}

/**
 * Formülleri yeniden hesaplar ve önbellek değerleriyle karşılaştırır.
 * @param {{name, rows}[]} sheets writeXlsxF girdisi (sayfa adları writeXlsxF ile aynı biçimde düzeltilmiş olmalı)
 * @param {{tol?: number}} o
 * @returns {{checked: number, mismatches: {sheet, ref, f, cached, computed}[], errors: {sheet, ref, f, error}[]}}
 */
export function checkFormulas(sheets, o = {}) {
  const tol = o.tol ?? 0.005;
  const taken = new Set();
  const book = new Map();
  for (const sh of sheets) book.set(sheetName(sh.name, taken), sh.rows || []);
  const memo = new Map(), busy = new Set();
  const raw = (sheet, r, c) => book.get(sheet)?.[r]?.[c];
  function value(sheet, r, c) {
    const k = `${sheet}!${r}:${c}`;
    if (memo.has(k)) return memo.get(k);
    const v = raw(sheet, r, c);
    let out;
    if (v && typeof v === 'object' && v.f) {
      if (busy.has(k)) throw new Error(t('Döngüsel başvuru: {sheet}!{r}', { sheet, r: cellRef(r, c) }));
      busy.add(k);
      try { out = evalF(String(v.f).replace(/^=/, ''), sheet); } finally { busy.delete(k); }
    } else if (v && typeof v === 'object') out = isNum(v.v) ? v.v : 0;
    else out = isNum(v) ? v : 0;
    memo.set(k, out);
    return out;
  }
  function evalF(src, sheet) {
    let i = 0;
    const ws = () => { while (src[i] === ' ') i++; };
    const peek = () => { ws(); return src[i]; };
    const ref = () => {
      ws();
      let sh = sheet;
      const m0 = /^'((?:[^']|'')+)'!/.exec(src.slice(i)) || /^([A-Za-z_][\w.]*)!/.exec(src.slice(i));
      if (m0) { sh = m0[1].replace(/''/g, "'"); i += m0[0].length; }
      const m = /^\$?([A-Za-z]{1,3})\$?(\d+)/.exec(src.slice(i));
      if (!m) return null;
      i += m[0].length;
      const a = { sh, r: +m[2] - 1, c: colIdx(m[1]) };
      if (src[i] === ':') {
        const m2 = /^:\$?([A-Za-z]{1,3})\$?(\d+)/.exec(src.slice(i));
        if (!m2) throw new Error(t('Bozuk aralık'));
        i += m2[0].length;
        return { range: true, sh, r1: Math.min(a.r, +m2[2] - 1), r2: Math.max(a.r, +m2[2] - 1), c1: Math.min(a.c, colIdx(m2[1])), c2: Math.max(a.c, colIdx(m2[1])) };
      }
      if (!book.has(sh)) throw new Error(t('Sayfa yok: {sh}', { sh }));
      return a;
    };
    const vals = (x) => {
      if (x && x.range) { const out = []; for (let r = x.r1; r <= x.r2; r++) for (let c = x.c1; c <= x.c2; c++) out.push(value(x.sh, r, c)); return out; }
      return [x];
    };
    const args = () => {
      const out = [];
      if (peek() === ')') { i++; return out; }
      for (;;) {
        out.push(argument());
        const ch = peek();
        if (ch === ',') { i++; continue; }
        if (ch === ')') { i++; return out; }
        throw new Error(`Beklenmeyen karakter: ${ch}`);
      }
    };
    const argument = () => { const save = i; const r = ref(); if (r?.range && (peek() === ',' || peek() === ')')) return r; i = save; return expr(); };
    const primary = () => {
      const ch = peek();
      if (ch === '(') { i++; const v = expr(); if (peek() !== ')') throw new Error(') bekleniyor'); i++; return v; }
      const mn = /^\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/.exec(src.slice(i));
      if (mn) { i += mn[0].length; return +mn[0]; }
      const mf = /^([A-Z][A-Z0-9.]*)\(/.exec(src.slice(i));
      if (mf && !/^[A-Z]{1,3}\d/.test(mf[1])) {
        i += mf[0].length;
        const a = args();
        const flat = () => a.flatMap(vals);
        switch (mf[1]) {
          case 'SUM': return flat().reduce((s, v) => s + v, 0);
          case 'ROUND': return xround(vals(a[0])[0], a[1] == null ? 0 : vals(a[1])[0]);
          case 'INT': return Math.floor(vals(a[0])[0]);
          case 'RANK': { const x = vals(a[0])[0]; return 1 + vals(a[1]).filter((v) => v > x).length; } // azalan sıra
          case 'ABS': return Math.abs(vals(a[0])[0]);
          case 'MIN': return Math.min(...flat());
          case 'MAX': return Math.max(...flat());
          case 'SUMPRODUCT': { const xs = a.map(vals); return xs[0].reduce((s, _, k) => s + xs.reduce((p, x) => p * (x[k] ?? 0), 1), 0); }
          default: throw new Error(t('Desteklenmeyen işlev: {mf}', { mf: mf[1] }));
        }
      }
      const r = ref();
      if (!r) throw new Error(t('Çözülemeyen: {src}', { src: src.slice(i, i + 12) }));
      if (r.range) throw new Error(t('Aralık yalnız işlev bağımsız değişkeni olabilir'));
      return value(r.sh, r.r, r.c);
    };
    const unary = () => { const ch = peek(); if (ch === '-') { i++; return -unary(); } if (ch === '+') { i++; return unary(); } return primary(); };
    const term = () => { let a = unary(); for (;;) { const ch = peek(); if (ch === '*') { i++; a *= unary(); } else if (ch === '/') { i++; const b = unary(); if (b === 0) throw new Error('#SAYI/0!'); a /= b; } else return a; } };
    const expr = () => { let a = term(); for (;;) { const ch = peek(); if (ch === '+') { i++; a += term(); } else if (ch === '-') { i++; a -= term(); } else return a; } };
    const v = expr();
    ws();
    if (i < src.length) throw new Error(`Fazla karakter: ${src.slice(i)}`);
    return v;
  }
  let checked = 0;
  const mismatches = [], errors = [];
  for (const [sheet, rows] of book) rows.forEach((row, r) => (row || []).forEach((v, c) => {
    if (!v || typeof v !== 'object' || !v.f) return;
    checked++;
    try {
      const x = value(sheet, r, c);
      if (isNum(v.v) && Math.abs(x - v.v) > tol) mismatches.push({ sheet, ref: cellRef(r, c), f: v.f, cached: v.v, computed: x });
    } catch (err) { errors.push({ sheet, ref: cellRef(r, c), f: v.f, error: err.message }); }
  }));
  return { checked, mismatches, errors };
}
