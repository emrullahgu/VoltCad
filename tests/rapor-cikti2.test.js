// Belge çıktıları 2: sütun genişliği, belge dilinde tarih / şablon metni / metraj adları, XLSX yazdırma düzeni, metraj belgeleri,
// fiyat listesinin XLSX'ten alınması. Üretilen dosyalar yazıcıdan bağımsız okuyucularla (pdf.js, fflate + xmldom) açılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { DOMParser } from '@xmldom/xmldom';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import { fitColumns } from '../src/colfit.js';
import { textW } from '../src/pdfdoc.js';
import { dateOut, todayIso, itemOut } from '../src/i18nout.js';
import { FORM_TEXTS } from '../src/formtexts.js';
import { normalizeForm, buildReport, reportCsv, columnWidths, geometry } from '../src/reports.js';
import { projectBoq } from '../src/boq.js';
import { boqXlsx, boqDocument } from '../src/boqreport.js';
import { DocxDoc } from '../src/docx.js';
import { examplePanel } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { DYNAMIC_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { DYN_ITEMS } from '../src/boq.js';
import { WIRELIST_FORM } from '../src/cabinet/vwire.js';
import { writeXlsxF, dateCell } from '../src/progress/xlsxf.js';
import { readWorkbook } from '../src/xlsx.js';
import { readPriceSource, initialMapping, parseWithMapping } from '../src/ext/budget.js';
import { readPdf } from './_pdfread.js';

const root = path.resolve(import.meta.dirname, '..');
for (const f of fs.readdirSync(path.join(root, 'src/locales/en'))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en', f), 'utf8')));
const inEn = async (fn) => { setLang('tr', { persist: false }); setOutLang('en'); try { return await fn(); } finally { setOutLang('tr'); } };
const xml = (s) => new DOMParser({ onError: (l, m) => { throw new Error(l + ': ' + m); } }).parseFromString(s, 'text/xml');
const form = (p) => normalizeForm(JSON.parse(fs.readFileSync(path.join(root, 'forms', p), 'utf8'))).form;
const forms = () => fs.readdirSync(path.join(root, 'forms'), { recursive: true }).map(String).filter((f) => f.endsWith('.vform'));

test('fitColumns: taşma yoksa oranlar korunur; varsa tutar ve başlık sözcüğü bölünmez, toplam genişlik değişmez', () => {
  const measure = (s, b) => textW(s, 8, b), o = { width: 170, pad: 2, measure };
  const cols = [{ t: 'No', w: 10 }, { t: 'Ad', w: 100 }, { t: 'Tutar', w: 60, align: 'right' }];
  assert.deepEqual(fitColumns(cols, [['1', 'Kablo', '12,00']], o).map((w) => +w.toFixed(6)), [10, 100, 60]);
  const tight = [{ t: 'No', w: 6 }, { t: 'Açıklama', w: 140 }, { t: 'Одновременности', w: 8 }, { t: 'Tutar', w: 10, align: 'right' }];
  const w = fitColumns(tight, [['1', 'uzun açıklama '.repeat(20), '', '42 432 562,40 ₺']], o);
  assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 170) < 1e-6);
  assert.ok(w[2] - 2 >= measure('Одновременности', true) - 1e-6 && w[3] - 2 >= measure('42 432 562,40 ₺', false) - 1e-6);
});

test('tarih: belge dilinde yazılır; noktalı kayıt da tanınır, geçersiz tarih ve serbest metin değişmez; bugün yerel gündür', async () => {
  assert.equal(dateOut('2026-05-01'), '01.05.2026');
  await inEn(() => {
    assert.equal(dateOut('2026-05-01'), 'May 1, 2026');
    assert.equal(dateOut('1.5.2026'), 'May 1, 2026');
    for (const s of ['31.02.2026', '2026-13-40', 'Mayıs 2026', '']) assert.equal(dateOut(s), s);
  });
  setOutLang('ar'); assert.doesNotMatch(dateOut('2026-05-01'), /[\u200e\u200f\u061c]/); setOutLang('tr');
  assert.equal(todayIso(new Date(2026, 4, 1, 0, 30)), '2026-05-01');
  assert.equal(todayIso(new Date(2026, 4, 1, 23, 30)), '2026-05-01');
});

test('şablon metinleri: her yerleşik şablon metni listede ve İngilizce karşılığı var; kullanıcı metni çevrilmez', async () => {
  const strip = (s) => s.replace(/%<[^>]*>%|\{\w+\}/g, '');
  const all = [...forms().map((p) => JSON.parse(fs.readFileSync(path.join(root, 'forms', p), 'utf8'))), WIRELIST_FORM].filter((f) => f.columns);
  for (const f of all) {
    const s = [f.title, f.name, f.groupBy?.label, f.totals?.label, ...(f.notes || []), ...Object.values(f.header || {}), ...Object.values(f.footer || {}), ...f.columns.map((c) => c.header), ...(f.frame?.titleBlock || []).map((c) => c.label)];
    for (const x of s) if (typeof x === 'string' && /\p{L}{3}/u.test(strip(x)) && !/^(EN|IEC) [\d /IEC-]+$/.test(strip(x)) && !/^(cos φ|Pel|String|MPPT|Test V|R min MΩ)$/.test(strip(x).trim())) assert.ok(FORM_TEXTS.has(x), `${f.id}: "${x}" src/formtexts.js'te yok`);
  }
  await inEn(() => {
    const f = form('pano-cetveli.vform'); f.columns[1].header = 'Benim başlığım';
    const rep = buildReport(f, { data: { list: [examplePanel()] }, project: { list: [examplePanel()] } }), csv = reportCsv(rep);
    assert.equal(rep.form.title, 'PANEL SCHEDULES');
    assert.match(csv, /Benim başlığım/); assert.match(csv, /Protection/); assert.doesNotMatch(csv, /Koruma|Kablo|Açıklama/);
    assert.match(rep.items.find((x) => x.type === 'group').text, /^Panel /);
    assert.equal(f.title, 'PANO CETVELLERİ', 'kaynak form değişmez');
  });
});

test('rapor formu: dar sütundaki tutar ve sözcük bölünmez, sütunlar tabloyu tam doldurur', () => {
  const f = normalizeForm({ schema: 'voltcad.vform/1', id: 'x', name: 'x', title: 'X', source: 's', columns: [{ field: 'a', header: 'Açıklama', w: 90 }, { field: 'b', header: 'Tutar', w: 5, align: 'right' }] }).form;
  const rep = buildReport(f, {}, { sources: { s: { rows: () => [{ a: 'kablo', b: '123.456.789,00' }] } } });
  const row = rep.items.find((x) => x.type === 'row'), g = geometry(rep.form);
  assert.deepEqual(row.lines[1], ['123.456.789,00']);
  assert.ok(Math.abs(columnWidths(rep.form).reduce((a, b) => a + b, 0) - (g.x1 - g.x0)) < 1e-6);
});

test('metraj belgeleri: XLSX sayı hücreli, PDF ve Word belge dilinde; dinamik sembol ve kanal adları çevrilir', async () => {
  for (const d of DYNAMIC_SYMBOLS) for (const [s] of d.states) assert.ok(DYN_ITEMS.includes(`${d.label.replace(' (dinamik)', '')} — ${s}`), `${d.name} ${s}`);
  await inEn(async () => {
    const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_DIN_ANAHTAR');
    doc.addEntities('e', [0, 5].map((x) => ({ type: 'INSERT', layer: '0', name: 'VC_DIN_ANAHTAR', position: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [], _state: 'Vavien' })));
    const b = projectBoq([examplePanel()], doc);
    assert.ok(b.rows.some((r) => r.item === 'Switch — two-way' && r.qty === 2), JSON.stringify(b.rows.at(-1)));
    assert.equal(itemOut({ cat: 'Kanal / boru', item: 'Boru — E-BORU' }), 'Conduit — E-BORU');
    const x = boqXlsx(b), z = unzipSync(x), sheet = strFromU8(z['xl/worksheets/sheet1.xml']);
    xml(sheet); xml(strFromU8(z['xl/workbook.xml']));
    assert.match(strFromU8(z['xl/workbook.xml']), /_xlnm\.Print_Titles/);
    assert.match(sheet, /<autoFilter ref="A1:E(\d+)"/); assert.equal(+/<autoFilter ref="A1:E(\d+)"/.exec(sheet)[1], b.rows.length + 1);
    assert.match(sheet, /orientation="landscape"/);
    const rows = readWorkbook(x).sheets[0].rows;
    assert.equal(rows.length >= b.rows.length + 1, true); assert.ok(rows.some((r) => r[1] === 'Switch — two-way' && Number(r[2]) === 2));
    const o = { project: 'Proje', date: '2026-05-01' };
    const pdf = JSON.stringify(await readPdf(await boqDocument(b, o)));
    assert.match(pdf, /May 1, 2026/); assert.match(pdf, /Switch/); assert.doesNotMatch(pdf, /Kalem|Miktar|adet/);
    const w = strFromU8(unzipSync(await boqDocument(b, { ...o, Doc: DocxDoc }))['word/document.xml']);
    xml(w); assert.match(w, /May 1, 2026/); assert.match(w, /two-way/);
    assert.match(JSON.stringify(await readPdf(await boqDocument({ rows: [], notes: [] }, {}))), /No bill of quantities items/);
  });
});

test('metraj PDF: binlerce satır sayfalara bölünür, hiçbir satır kaybolmaz', async () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({ grp: 'Kablolar', item: `KALEM${i + 1}X`, qty: 1234.5, unit: 'm' }));
  const s = JSON.stringify(await readPdf(await boqDocument({ rows, notes: [] })));
  for (let i = 1; i <= 3000; i++) if (!s.includes(`KALEM${i}X`)) assert.fail(`satır ${i} yok`);
  assert.match(s, /1\.234,5/);
});

test('formüllü XLSX: tarih hücresi gerçek Excel tarihidir', () => {
  const z = unzipSync(writeXlsxF([{ name: 'T', rows: [['Tarih'], [dateCell('2026-03-31')], [dateCell('yakında')]], freeze: true }]));
  const s = strFromU8(z['xl/worksheets/sheet1.xml']); xml(s);
  assert.match(s, /<v>46112<\/v>/); assert.match(strFromU8(z['xl/sharedStrings.xml']), /yakında/); // tarih değilse metin
  assert.equal(new Date(Date.UTC(1899, 11, 30) + 46112 * 864e5).toISOString().slice(0, 10), '2026-03-31');
});

test('fiyat listesi: XLSX doğrudan okunur (MALİYET sekmesi aynı sihirbazı kullanır)', async () => {
  const { writeXlsx } = await import('../src/xlsx.js');
  const s = (await readPriceSource('liste.xlsx', writeXlsx([{ name: 'Fiyat', rows: [['Poz No', 'Tanım', 'Birim', 'Birim Fiyat'], ['P-1', 'NYM 3x2,5 kablo', 'm', 45.5], ['P-2', 'Priz', 'adet', 1250.75]] }]))).sheets[0];
  const r = parseWithMapping(s, initialMapping(s), { name: 'liste', currency: 'TRY' });
  assert.deepEqual(r.errors, []); assert.equal(r.list.items.length, 2); assert.equal(r.list.items[1].price, 1250.75);
  const src = fs.readFileSync(path.join(root, 'src/ext/boqcost.js'), 'utf8');
  assert.match(src, /accept = '[^']*\.xlsx/); assert.match(src, /priceImportFlow\(/);
});
