// Rapor çıktıları uçtan uca: dosyalar bağımsız okuyucularla açılır (PDF: pdf.js, XLSX: @xmldom + zip), toplam ve biçimler,
// belge dili ≠ arayüz dili, uzun metin, sayfa sonu, boş proje, binlerce satır, Kiril / Arapça / CJK.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { addCatalog, setLang, setOutLang, _resetI18n, LANGS, fmtNumOut } from '../src/i18n.js';
import { normalizeForm, buildReport, reportPdf, reportsXlsx, reportCsv, drawPage, paginate } from '../src/reports.js';
import { setPdfFontProvider, setPdfMissingListener } from '../src/pdftext.js';
import { plotBookPages, bindDrawingFont } from '../src/plot/bookfont.js';
import { buildPdf } from '../src/pdf.js';
import { CadDocument } from '../src/document.js';
import { parseTTF } from '../src/ttf.js';
import { normalizeContract, manualItem, contractTotal } from '../src/progress/contract.js';
import { normalizePeriods } from '../src/progress/periods.js';
import { defaultProgress, computeAll, progressCsv } from '../src/progress/model.js';
import { buildProgressPdf } from '../src/progress/report.js';
import { progressXlsx } from '../src/progress/workbook.js';
import { computeCost, costCsv, defaultState } from '../src/boqcost.js';
import { buildIndexPdf, indexRows, placeFiles, buildProjectPackage } from '../src/projpack.js';
import { buildRevisionPdf, revisionChangeRows, makeRevision, normalizeRevState } from '../src/revisions.js';
import { writeXlsx, readWorkbook, LIMITS } from '../src/xlsx.js';
import { writeXlsxF } from '../src/progress/xlsxf.js';
import { csvSep } from '../src/csvout.js';
import { readPdf, allText, LIBERATION } from './_pdfread.js';

const lib = parseTTF(new Uint8Array(fs.readFileSync(LIBERATION)));
const loadAll = (c) => { const d = new URL(`../src/locales/${c}/`, import.meta.url); for (const f of fs.readdirSync(d)) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(fs.readFileSync(new URL(f, d), 'utf8'))); };
/** Arayüz ui, belge out dilinde çalıştırır */
async function langs(ui, out, fn) {
  _resetI18n(); for (const c of new Set([ui, out, ...(ui === 'tr' && out === 'tr' ? [] : ['en'])])) if (c !== 'tr') loadAll(c); // en: eksik çevirinin yedeği
  setLang(ui, { persist: false }); setOutLang(out); setPdfFontProvider(async () => [lib]);
  try { return await fn(); } finally { _resetI18n(); setPdfFontProvider(null); }
}
/** Bağımsız XLSX okuyucu: her XML parçası iyi biçimli mi, hücre değerleri */
function openXlsx(bytes) {
  const z = unzipSync(bytes), doc = {};
  const parse = (n) => { const errs = []; const d = new DOMParser({ onError: (l, m) => errs.push(m), errorHandler: (l, m) => errs.push(m) }).parseFromString(strFromU8(z[n]), 'text/xml'); assert.deepEqual(errs, [], n); return d; };
  for (const n of Object.keys(z)) doc[n] = parse(n);
  const L = (d, t) => Array.from(d.getElementsByTagName(t));
  const sst = L(doc['xl/sharedStrings.xml'], 'si').map((x) => x.textContent);
  const nX = L(doc['xl/styles.xml'], 'cellXfs')[0].getElementsByTagName('xf').length;
  return L(doc['xl/workbook.xml'], 'sheet').map((s, i) => {
    const d = doc[`xl/worksheets/sheet${i + 1}.xml`], cells = {};
    for (const c of L(d, 'c')) {
      assert.ok(+(c.getAttribute('s') || 0) < nX, 'biçim indeksi');
      const v = c.getElementsByTagName('v')[0]?.textContent;
      cells[c.getAttribute('r')] = c.getAttribute('t') === 's' ? sst[+v] : c.getAttribute('t') === 'str' ? v : v == null ? null : +v;
    }
    return { name: s.getAttribute('name'), cells, rtl: L(d, 'sheetView')[0].getAttribute('rightToLeft') === '1', text: Object.values(cells).join('|') };
  });
}
const columns = [{ field: 'poz', header: 'Poz', w: 20 }, { field: 'desc', header: 'Açıklama', w: 60 }, { field: 'qty', header: 'Miktar', w: 20, align: 'right', fmt: 'num:2' }];
const formOf = (o = {}) => normalizeForm({ id: 'x', name: 'X', title: 'Deneme', source: 'table', columns, totals: { label: 'TOPLAM', fields: ['qty'] }, ...o }).form;

test('XLSX: iki yazıcıda sınırdaki metin, Unicode, Excel kaçışları ve sınır aşımı', () => {
  const value = 'İلوحةЩ电缆\r\n_x0041_\u0001';
  const long = 'A'.repeat(LIMITS.cellChars - 2) + '𠀀';
  for (const write of [writeXlsx, writeXlsxF]) {
    const bytes = write([{ name: 'X'.repeat(30) + '𠀀', rows: [[value, long], [{ f: '1+1', v: 2 }]] }]);
    const [sheet] = openXlsx(bytes);
    assert.equal(sheet.name, 'X'.repeat(30));
    assert.equal(sheet.cells.A1, 'İلوحةЩ电缆_x000D_\n_x005F_x0041__x0001_');
    assert.equal(sheet.cells.B1, long);
    assert.deepEqual(readWorkbook(bytes).sheets[0].rows[0], [value, long]);
    assert.throws(() => write([{ name: 'P', rows: [[], ['', { v: long + 'a' }]] }]), /P!B2/);
    assert.throws(() => write([{ name: 'P', rows: [[{ f: '1', v: long + 'a' }]] }]), /P!A1/);
    assert.throws(() => write([{ name: 'P', rows: [Array(LIMITS.cols + 1)] }]), RangeError);
    assert.throws(() => write([{ name: 'P', rows: Array(LIMITS.rows + 1) }]), RangeError);
  }
});

test('form: görünen satırların toplamı, grup başlığı ve süzgeç alanı', async () => langs('tr', 'en', async () => {
  // 1,005 + 1,005 + 0,005 → 1,01 + 1,01 + 0,01 = 2,03
  const table = [1.005, 1.005, 0.005].map((qty) => ({ poz: 'A', desc: 'Cable', qty }));
  const rep = buildReport(formOf({ notes: ['Note'], header: { left: '%<TARIH>%', center: '%<PROJETARIHI>%', right: '%<TARIH|yyyy-MM-dd>%' } }), { table });
  const pg = drawPage(rep, 0, { base: { now: new Date(2026, 2, 31), project: { date: '01.05.2026' } } });
  const fields = pg.prims.filter((x) => x.t === 'text').map((x) => x.s);
  assert.deepEqual(fields.slice(0, 3), ['Mar 31, 2026', 'May 1, 2026', '2026-03-31']);
  const bytes = reportsXlsx([rep]);
  const { cells } = openXlsx(bytes)[0];
  assert.deepEqual([cells.C2, cells.C3, cells.C4, cells.C5], [1.01, 1.01, 0.01, 2.03]);
  assert.match(strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']), /<autoFilter ref="A1:C4"/);
  assert.match(strFromU8(unzipSync(bytes)['xl/styles.xml']), /wrapText="1"/);
  assert.match(reportCsv(rep), /TOTAL,2\.03/);
  const group = 'Cable '.repeat(75) + 'FinalGroup';
  const grouped = buildReport(formOf({ groupBy: { field: 'desc', subtotal: ['qty'] } }), { table: table.map((r) => ({ ...r, desc: group })) });
  const txt = allText(await readPdf(await reportPdf(grouped)));
  assert.match(txt, /FinalGroup/);
  assert.doesNotMatch(txt, /…/);
  assert.equal(txt.match(/2\.03/g)?.length, 2);
}));

test('revizyon: eski kayıt ve değişiklik etiketleri belge dilinde, açıklama kullanıcı metni', async () => langs('tr', 'en', async () => {
  const entry = { rev: 'B', date: '2026-03-31', desc: 'Eklendi', summary: 'eklendi 1', stats: { added: 1 }, changes: [{ n: 1, kind: 'added', kindLabel: 'Eklendi', object: 'LINE', layer: '0', xy: '', detail: '' }] };
  const rev = buildReport(formOf({ source: 'revisions', columns: [{ field: 'date' }, { field: 'desc' }] }), { revisions: [entry] });
  assert.deepEqual(openXlsx(reportsXlsx([rev]))[0].cells.A2, 'Mar 31, 2026');
  assert.match(reportCsv(rev), /"Mar 31, 2026",Eklendi/);
  const [row] = revisionChangeRows([entry]);
  assert.equal(row.date, 'Mar 31, 2026');
  assert.equal(row.kind, 'Added');
  const pdf = allText(await readPdf(await buildRevisionPdf(entry)));
  assert.match(pdf, /added 1/i);
  assert.equal(pdf.match(/Eklendi/g)?.length, 1);
}));

test('revizyon: uzun açıklama, imza ve değişiklik ayrıntısı kaydedilip açılınca korunur', async () => {
  const desc = 'Çizim '.repeat(100) + 'FinalDesc';
  const by = 'Mühendis '.repeat(10) + 'FinalBy';
  const entry = makeRevision({ rev: 'B', desc, by, now: new Date(2026, 2, 31).getTime() });
  entry.changes = [{ n: 1, kind: 'added', object: 'LINE', detail: 'Metin '.repeat(130) + 'FinalDetail' }];
  const [r] = normalizeRevState(JSON.parse(JSON.stringify({ list: [entry] }))).list;
  assert.equal(r.date, '2026-03-31');
  assert.equal(r.desc, desc);
  assert.equal(r.by, by);
  assert.equal(r.changes[0].detail, entry.changes[0].detail);
  const txt = allText(await readPdf(await buildRevisionPdf(r)));
  for (const s of ['FinalDesc', 'FinalBy', 'FinalDetail']) assert.ok(txt.includes(s));
});

test('proje paketi: uzun başlık her çıktıda tam, bölünen satırın tüm bağlantıları gerçek hedefe gider', async () => langs('tr', 'en', async () => {
  const title = 'Panel '.repeat(800) + 'FinalTitle';
  const report = await reportPdf(buildReport(formOf(), { table: [{ desc: 'TargetPage' }] }));
  const pack = await buildProjectPackage({ meta: { project: 'P', date: '2026-03-31' }, files: [{ section: 'reports', name: 'report.pdf', title, data: report }] });
  const zip = unzipSync(pack.zip);
  assert.equal(JSON.parse(strFromU8(zip['manifest.json'])).files[0].title, title);
  assert.ok(strFromU8(zip['00_DIZIN.csv']).includes(title));
  const index = await readPdf(zip['00_DIZIN.pdf']);
  assert.match(allText(index), /FinalTitle/);
  assert.equal(allText(index).match(/Panel /g)?.length, 800);
  const merged = await readPdf(zip[pack.pdfName]);
  assert.equal(merged.pages.length, index.pages.length + 1);
  assert.match(merged.pages.at(-1).text, /TargetPage/);
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = lib.getDocument({ data: new Uint8Array(pack.pdf), verbosity: 0 });
  const pdf = await task.promise;
  try {
    let links = 0;
    for (let n = 1; n <= index.pages.length; n++) {
      const page = await pdf.getPage(n);
      for (const link of await page.getAnnotations()) {
        assert.equal(await pdf.getPageIndex(link.dest[0]), index.pages.length);
        assert.ok(link.rect[1] > 0 && link.rect[3] <= page.view[3]);
        links++;
      }
    }
    assert.ok(links > 1);
  } finally { await task.destroy(); }
}));

test('form raporu: uzun hücre kesilmez, satır alta geçer; sayfadan uzun satır sonraki sayfada sürer', async () => langs('tr', 'tr', async () => {
  const long = Array.from({ length: 60 }, (_, i) => `sözcük${i}`).join(' '), huge = Array.from({ length: 2500 }, (_, i) => `k${i}`).join(' ');
  const rep = buildReport(formOf(), { table: [{ poz: 'A', desc: long, qty: 1 }, { poz: 'B', desc: huge, qty: 2 }, { poz: 'C', desc: 'son', qty: 3 }] });
  assert.ok(rep.pageCount >= 2, String(rep.pageCount));
  const r = await readPdf(await reportPdf(rep)), txt = allText(r).split(/\s+/);
  assert.equal(r.pages.length, rep.pageCount);
  for (let i = 0; i < 60; i++) assert.ok(txt.includes(`sözcük${i}`), `sözcük${i}`);
  assert.equal(new Set(txt.filter((x) => /^k\d+$/.test(x))).size, 2500);
  assert.ok(!allText(r).includes('…'));
  // hiçbir yazı tablo alanının altına ya da sayfa dışına taşmaz; satırlar üst üste binmez
  r.pages.forEach((p, i) => { const g = rep.geometry; for (const it of p.items) assert.ok(it.x >= 0 && it.x + it.w <= p.w && it.y > g.bottom * 72 / 25.4 - 1, `sayfa ${i + 1}: ${it.s}`); });
  for (let i = 0; i < rep.pageCount; i++) { const h = rep.pages[i].reduce((s, x) => s + (x.h || 1), 0); assert.ok(h <= rep.geometry.rows + 1e-6, `${i}: ${h}`); }
  assert.equal(reportCsv(rep).split('\r\n').length, 5, 'dışa aktarmada satır bölünmez');
}));

test('form raporu: notlar atılmaz (gerekirse ek sayfa), boş rapor bir sayfa, belge dili arayüzden bağımsız', async () => {
  await langs('tr', 'en', async () => {
    const notes = Array.from({ length: 120 }, (_, i) => `madde ${i} — ${'uzun açıklama '.repeat(12)}#${i}#`);
    const rep = buildReport(formOf({ notes }), { table: [{ poz: 'A', desc: 'x', qty: 1234567.5 }] });
    const t = allText(await readPdf(await reportPdf(rep)));
    for (let i = 0; i < 120; i++) assert.ok(t.replace(/\s/g, '').includes(`#${i}#`), `not ${i}`);
    assert.ok(t.includes('Note: madde 0')); assert.ok(!t.includes('Not: '));
    assert.ok(t.includes('1,234,567.50'));
    const X = openXlsx(reportsXlsx([rep]))[0];
    assert.equal(X.cells.C2, 1234567.5); assert.match(X.text, /Note: madde 119/); assert.equal(X.rtl, false);
    const e = buildReport(formOf(), { table: [] });
    assert.equal((await readPdf(await reportPdf(e))).pages.length, 1); assert.ok(openXlsx(reportsXlsx([e])).length === 1);
    assert.ok(openXlsx(reportsXlsx([])).length === 1, 'hiç rapor yok: yine geçerli dosya');
  });
});

test('form raporu Arapça: ilk sütun sağda, XLSX sağdan sola', async () => langs('tr', 'ar', async () => {
  const rep = buildReport(formOf(), { table: [{ poz: 'A1', desc: 'x', qty: 1 }] });
  const pg = drawPage(rep, 0), poz = pg.prims.find((p) => p.s === 'A1');
  assert.ok(poz.x > pg.W / 2 && poz.align === 'right');
  assert.equal(openXlsx(reportsXlsx([rep]))[0].rtl, true);
}));

test('20 000 satır, 400 grup: sayfalar tutarlı, toplam doğru, süre makul', async () => langs('tr', 'tr', async () => {
  const table = Array.from({ length: 20000 }, (_, i) => ({ poz: `P${i % 400}`, desc: `Kalem ${i}`, qty: 0.1 }));
  const t0 = Date.now(), rep = buildReport(formOf({ groupBy: { field: 'poz', count: true, subtotal: ['qty'] } }), { table });
  assert.equal(rep.items.at(-1).raw[2], 2000, '20 000 × 0,1 (kayan nokta birikimi yok)');
  assert.equal(rep.pages.flat().length, rep.items.length);
  const pdf = await reportPdf(rep), ms = Date.now() - t0;
  assert.ok(ms < 30000, `${ms} ms`); assert.equal(Buffer.from(pdf.subarray(0, 5)).toString(), '%PDF-');
  const X = openXlsx(reportsXlsx([rep]))[0]; assert.equal(Object.values(X.cells).filter((v) => v === 'TOPLAM').length, 1);
}));

test('paginate: birimsiz (eski) kullanım değişmez; yüksek satır yeni sayfaya geçer', () => {
  const it = (h) => ({ type: 'row', h });
  assert.deepEqual(paginate([it(2), it(2), it(2)], 5).map((p) => p.length), [2, 1]);
});

function progressState() {
  const st = defaultProgress();
  const c = normalizeContract({ currency: 'TRY', items: [] });
  c.items.push(manualItem({ poz: '-F2', desc: 'Кабель ВВГнг 3×2,5 — ' + 'длинное описание '.repeat(8), unit: 'm', qty: 1000, price: 1234.56 }), manualItem({ poz: 'P2', desc: 'Armatür', unit: 'adet', qty: 40, price: 333.33 }));
  st.contract = normalizeContract(c); st.contract.frozenAt = '2026-01-02';
  st.periods = normalizePeriods([{ no: 1, date: '2026-03-31', cum: { [c.items[0].id]: 500, [c.items[1].id]: 50 } }, { no: 2, date: '2026-02-28', cum: { [c.items[0].id]: 1000, [c.items[1].id]: 40 } }]);
  return st;
}
test('hak ediş: PDF / XLSX / CSV aynı toplam; başlık, tarih, yüzde ve UYARILAR belge dilinde', async () => {
  for (const [ui, out, num, pay, date] of [['tr', 'en', '617,280.00', 'Warnings', 'Mar 31, 2026'], ['en', 'tr', '617.280,00', 'Uyarılar', '31.03.2026'], ['tr', 'ru', '617\u00a0280,00', null, '2026']]) await langs(ui, out, async () => {
    const st = progressState(), res = computeAll(st);
    const total = Math.round((500 * 1234.56 + 50 * 333.33) * 100) / 100;
    assert.equal(res.q[0].work.cum, total); assert.ok(res.icmal[0].warnings.length, 'uyarı var');
    const p = allText(await readPdf(await buildProgressPdf(st, res, 0)));
    assert.ok(p.replace(/\s/g, ' ').includes(num.replace(/\s/g, ' ')), `${out}: ${num}`); if (pay) assert.ok(p.includes(pay), pay); assert.ok(p.includes(date), date);
    const x = openXlsx(progressXlsx(st, res)), all = x.map((s) => s.text).join('|'), csv = progressCsv(st, res, 0);
    assert.ok(all.includes(String(total)));
    assert.ok(csv.includes(String(total).replace('.', csvSep() === ';' ? ',' : '.')));
    assert.ok(csv.includes("'-F2")); assert.ok(x.some((s) => Object.values(s.cells).includes('-F2')), 'XLSX metin hücresi: korumasız');
    // arayüz dili çıktıya sızmaz
    const leak = ui === 'tr' ? (out === 'en' ? /sözleşme miktarı|girilmemiş|Dondurulma|\badet\b/ : /sözleşme miktarı|girilmemiş|\badet\b/) : /not entered|contract quantity|exceeded|Currency/i;
    for (const [n, s] of [['pdf', p], ['xlsx', all], ['csv', csv]]) assert.doesNotMatch(s, leak, `${ui}→${out} ${n}: ${(s.match(leak) || [])[0]}`);
  });
  await langs('en', 'tr', async () => { // boş proje
    const st = defaultProgress(), res = computeAll(st);
    assert.equal((await readPdf(await buildProgressPdf(st, res, -1))).pages.length >= 1, true); assert.ok(openXlsx(progressXlsx(st, res)).length); assert.ok(progressCsv(st, res, -1).length > 3);
  });
});

test('maliyet: satır yuvarlaması, KDV ve genel toplam CSV\'den yeniden toplanınca tutar', async () => {
  for (const out of ['tr', 'en', 'ar']) await langs('tr', out, () => {
    const items = Array.from({ length: 3000 }, (_, i) => ({ poz: `P${i}`, desc: `=Kalem ${i}`, unit: 'm', price: 0.335 + i / 100, currency: 'TRY', waste: 5, labor: 20 }));
    const st = { ...defaultState(), currency: 'TRY', vatOn: true, vatPct: 20, lists: [{ id: 'L', name: 'Liste', items }], map: Object.fromEntries(items.map((x, i) => [`k${i}`, { list: 'L', poz: x.poz }])) };
    const cost = computeCost(items.map((x, i) => ({ key: `k${i}`, cat: 'Kablolar', item: x.desc, unit: 'm', qty: 1.115 })), st);
    const sep = csvSep(), rows = costCsv(cost).replace(/^\ufeff/, '').split('\r\n').map((l) => l.match(sep === ';' ? /("([^"]|"")*"|[^;]*)(;|$)/g : /("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/[;,]$/, '').replace(/^"|"$/g, '')));
    const n = (s) => Number(String(s).replace(',', '.'));
    const lines = rows.filter((r) => /^P\d+$/.test(r[4]));
    assert.equal(lines.length, 3000); assert.ok(lines.every((r) => r[1].startsWith("'=")));
    const sum = Math.round(lines.reduce((s, r) => s + Math.round(n(r[13]) * 100), 0)) / 100;
    assert.equal(sum, cost.subtotal, 'görünen satırların toplamı = ara toplam'); assert.equal(cost.total, Math.round((cost.subtotal + cost.vat) * 100) / 100);
    assert.ok(rows.some((r) => n(r[13]) === cost.total));
  });
});

test('fmtNumOut: büyük tutar üslü yazılmaz', () => { _resetI18n(); assert.equal(fmtNumOut(1234567.891, 2, { group: true }), '1.234.567,89'); assert.equal(fmtNumOut(-2e6), '-2000000'); });

test('proje dizini ve revizyon raporu: 300 dosya, uzun adlar, her dilde açılır', async () => {
  for (const { code } of LANGS.filter((l) => l.complete)) await langs('tr', code, async () => {
    const files = Array.from({ length: code === 'en' ? 300 : 3 }, (_, i) => ({ name: `dosya_${i}.csv`, bytes: new Uint8Array(10), title: `Başlık ${i} ${'uzun '.repeat(20)}`, section: 'calc', data: new Uint8Array(10) }));
    const rows = indexRows(placeFiles(files)), b = await buildIndexPdf({ project: 'Проект Ł', date: '2026' }, rows, [{ rev: 'A', desc: 'açıklama' }]);
    const r = await readPdf(b.bytes); assert.equal(r.pages.length, b.pageCount); if (code === 'en') assert.ok(r.pages.length > 5);
    const rv = await readPdf(await buildRevisionPdf({ rev: 'B', date: '2026-01-01', desc: 'd '.repeat(3000), stats: { added: 1 }, changes: [{ n: 1, kind: 'added', object: 'LINE', layer: '0', xy: '', detail: '' }] }, { project: 'P' }));
    assert.ok(rv.pages.length >= 2);
    if (code !== 'tr') assert.doesNotMatch(allText(rv), /Eklendi|eklendi|Değişiklik/, code);
  });
});

test('rapor kitabı / proje paketi paftalarında Latin dışı yazı "?" olmaz; Latin belgede yazı tipi gömülmez', async () => {
  setPdfFontProvider(async () => [lib]);
  try {
    const mk = (s) => { const d = new CadDocument(); d.addEntities('ekle', [{ type: 'TEXT', layer: '0', startPoint: { x: 10, y: 10 }, endPoint: { x: 10, y: 10 }, textHeight: 5, rotation: 0, xScale: 1, halign: 0, valign: 0, text: s }]); return { doc: d, opts: { paper: 'A4', landscape: true, title: null, window: [0, 0, 100, 50] } }; };
    const pages = await plotBookPages([mk('Щит ЩР-1'), mk('Главный ввод')]);
    const r = await readPdf(await buildPdf(pages, 'x'));
    assert.equal(r.pages.length, 2);
    assert.ok(allText(r).includes('Щит ЩР-1') && allText(r).includes('Главный ввод'), allText(r));
    const p = mk('Pano ĞŞİ'); assert.equal((await bindDrawingFont([p])).font, null); assert.ok(!p.opts.font);
    let miss = null; setPdfMissingListener((m) => { miss = m; });
    const c = mk('电 Щ'); assert.deepEqual((await bindDrawingFont([c])).missing, ['电']); assert.deepEqual(miss, ['电']);
  } finally { setPdfFontProvider(null); setPdfMissingListener(null); }
});
