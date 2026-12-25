// Belge çıktıları 5 (üçüncü bağımsız inceleme): iş akışları komut katmanından uçtan uca (RAPORPAFTA → kaydet, RAPORXLSX,
// PROJEPAKET). Çok satırlı rapor paftası olan çizim DXF'e yazılır; cihaz sınıf adları belge dilinde, uyarılar ekran dilinde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { classInfo } from '../src/refdes.js';
import { SOURCES, revisionsFromTable, revisionTable, parseVform, buildReport, reportCsv } from '../src/reports.js';
import { writeXlsx, readWorkbook, parseCsv } from '../src/xlsx.js';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { ST, writeXlsxF, dateCell } from '../src/progress/xlsxf.js';
import { buildProjectPackage } from '../src/projpack.js';
import { manualItem } from '../src/progress/contract.js';
import { computeQuantities, normalizePeriods } from '../src/progress/periods.js';
import { defaultProgress, normalizeProgress } from '../src/progress/model.js';
import { toOut } from '../src/i18nout.js';
import { registry, setHost, registerPackPart } from '../src/ext-api.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
for (const c of ['en', 'de']) for (const f of fs.readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(read(`../src/locales/${c}/${f}`)));
const langs = async (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return await fn(); } finally { setLang('tr', { persist: false }); setOutLang(''); } };
const line = (i) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: i % 400, y: 0, z: 0 }, endPoint: { x: i % 400, y: 280, z: 0 } });
/** Bağımsız DXF okuma: BLOCK adı → içindeki LINE sayısı */
function linesPerBlock(dxf) {
  const L = dxf.split(/\r?\n/), out = {}; let cur = null, inBlock = false;
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = L[i].trim(), v = L[i + 1];
    if (c === '0') { if (v === 'BLOCK') { inBlock = true; cur = null; } else if (v === 'ENDBLK' || v === 'ENDSEC') { inBlock = false; cur = null; } else if (v === 'LINE' && cur) out[cur]++; } else if (c === '2' && inBlock && cur === null) { cur = v; out[cur] = 0; }
  }
  return out;
}

test('ikinci ve sonraki paftada on binlerce nesne (uzun rapor paftası): DXF yazılır, hiçbir nesne düşmez', () => {
  const doc = new CadDocument(), N = 25000;
  doc.addEntities('x', [line(1)]);
  const lay = (name, n) => ({ name, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: Array.from({ length: n }, (_, i) => line(i)), viewports: [] });
  doc.layouts = [lay('A', 3), lay('B', N), lay('C', 7), ...Array.from({ length: 1500 }, (_, i) => lay(`S${i}`, 1))];
  const n = linesPerBlock(writeDxf2004(doc));
  assert.equal(n['*Paper_Space0'], N);
  assert.equal(n['*Paper_Space1'], 7);
  assert.equal(n['*Paper_Space1501'], 1);
});

test('cihaz ve malzeme listesi: IEC 81346-2 sınıf adı belge dilinde; projenin kendi sınıf adı çevrilmez', async () => {
  const T = JSON.parse(read('../data/iec81346-2.json')), en = JSON.parse(read('../src/locales/en/u-veri-metin.json'));
  for (const x of [...T.siniflar, ...T.altSiniflar]) assert.ok(en[x.ad], x.ad);
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('x', [{ type: 'INSERT', name: 'VC_PRIZ_TOPRAKLI', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  for (const ui of ['tr', 'en', 'de']) await langs(ui, 'en', () => {
    assert.equal(SOURCES.devices.rows({ doc, data: {} })[0].clsName, en[classInfo('XD').ad], ui);
    assert.equal(SOURCES.bom.rows({ doc, data: {} }, {})[0].kindLabel, en[classInfo('XD').ad], ui);
  });
  await langs('en', 'tr', () => assert.equal(SOURCES.devices.rows({ doc, data: {} })[0].clsName, classInfo('XD').ad));
});

test('proje paketi: ekranda gösterilen uyarı arayüz dilinde, belge dilinde değil', async () => {
  const bad = [{ name: 'a.pdf', data: new TextEncoder().encode('%PDF-1.4 bozuk'), section: 'calc', mime: 'application/pdf' }];
  await langs('tr', 'en', async () => assert.match((await buildProjectPackage({ meta: { project: 'P' }, files: bad })).warnings[0], /birleşik PDF'e eklenemedi/));
  await langs('en', 'tr', async () => assert.doesNotMatch((await buildProjectPackage({ meta: { project: 'P' }, files: bad })).warnings[0], /eklenemedi/));
  const { makePackage } = await import('../src/ext/projpack.js');
  const doc = new CadDocument(), quiet = console.error;
  registerPackPart({ key: 'bozuk', label: 'Bozuk', section: 'other', order: 1, build: async () => { throw new Error('x'); } });
  setHost({ modelDoc: doc, project: () => ({ list: [], meta: {} }), app: { fileName: 'a.dwg' } });
  console.error = () => {};
  try { await langs('tr', 'en', async () => assert.deepEqual((await makePackage({ keys: ['bozuk'] })).warnings, ['Bozuk: üretilemedi (x)'])); } finally {
    console.error = quiet; setHost(null); registry.packParts.splice(registry.packParts.findIndex((p) => p.key === 'bozuk'), 1);
  }
});

test('hak ediş uyarısındaki yüzde: ekranda arayüz, belgede belge dilinin ondalığı ve binlik ayırıcısıyla', async () => {
  const it = manualItem({ poz: 'P1', desc: 'x', unit: 'm', qty: 8, price: 1 });
  const warn = (value) => computeQuantities({ currency: 'TRY', items: [it] }, normalizePeriods([{ no: 1, date: '2026-01-31', lines: [{ itemId: it.id, value }] }])).periods[0].warnings.join();
  await langs('tr', 'en', () => { // 16,5 / 8 = %206,25; 100 / 8 = %1250
    assert.match(warn(16.5), /\(%206,3\)/); assert.match(warn(100), /\(%1\.250,0\)/);
    assert.match(toOut(warn(16.5)), /\(206\.3%\)/); assert.match(toOut(warn(100)), /\(1,250\.0%\)/);
  });
  await langs('en', 'de', () => { assert.match(warn(100), /\(1,250\.0%\)/); assert.match(toOut(warn(100)), /\(1\.250,0\s%\)/); });
});

test('XLSXAL: Excel tarih hücresi revizyon listesine tarih olarak girer ("46027" değil)', () => {
  // Excel 1900 düzeni: 1 = 1900-01-01, 25569 = 1970-01-01, 46027 = 2026-01-05 (46027 − 25569 = 20458 gün)
  const wb = readWorkbook(writeXlsx([{ name: 'R', rows: [['Rev', 'Tarih', 'Açıklama'], ['A', 46027, 'x'], [2, 46027.75, 5], ['C', 2026, ''], ['D', '05.01.2026', '']] }]));
  assert.deepEqual(revisionsFromTable(wb.sheets[0].rows).map((r) => [r.rev, r.date, r.desc]), [['A', '2026-01-05', 'x'], ['2', '2026-01-05', '5'], ['C', '2026', ''], ['D', '05.01.2026', '']]);
});

// ---------------- dördüncü bağımsız inceleme ----------------
/** Sahte arayüz: h() ağacı, düğme metniyle tıklama; saveBlob sonucu ve iletiler denetlenir */
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, value: attrs?.value ?? (tag === 'select' ? (kids.flat().find((k) => k?.attrs.selected) || kids.flat()[0])?.attrs.value : ''), kids: kids.flat().filter((k) => k != null), classList: { contains: () => false }, isConnected: true,
  append(...k) { this.kids.push(...k.flat()); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); } });
const textOf = (n) => (n == null ? '' : typeof n === 'object' ? (n.kids || []).map(textOf).join('') : String(n));
const all = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) all(k, pred, out); } return out; };
const button = (root, label) => all(root, (n) => n.tag === 'button' && textOf(n) === label)[0];
function host(over = {}) {
  const doc = over.doc || new CadDocument(), project = { list: [], ext: {}, meta: {} }, toasts = [], msgs = [];
  const H = { doc, modelDoc: doc, h: node, $: () => null, fmt: String, project: () => project, saveProject() {}, busy() {}, unitMm: () => 1, renderer: { request() {} }, editor: { doc, sel: new Set() },
    app: { fileName: 'a.vcad', message: (m, bad) => msgs.push([m, !!bad]) }, toast: (m, bad) => toasts.push([m, !!bad]), saveBlob: async () => null, confirm: async () => true, ...over };
  H.openDlg = (build) => new Promise((resolve) => { const f = node('form'); build(f, resolve, () => {}); Promise.resolve().then(() => H.click?.(f)); });
  setHost(H);
  return { H, doc, project, toasts, msgs };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('XLSXAL: tarih biçimli hücre tabloda ve revizyon listesinde aynı tarihtir; 1904 düzeni, saat ve tarih olmayan sayı', async () => {
  const { readTableFile } = await import('../src/ext/reports.js');
  const x = writeXlsxF([{ name: 'R', rows: [['Rev', 'Tarih', 'Tutar'], ['A', dateCell('2026-01-05'), { v: 46027, s: ST.money }], ['B', { v: 46027.75, s: ST.date }, 1]] }]);
  assert.deepEqual(readTableFile('r.xlsx', x).sheets[0].rows.slice(1), [['A', '2026-01-05', 46027], ['B', '2026-01-05 18:00', 1]]);
  assert.deepEqual(revisionsFromTable(readTableFile('r.xlsx', x).sheets[0].rows).map((r) => r.date), ['2026-01-05', '2026-01-05']);
  // Mac Excel 1904 düzeni: aynı gün 1462 gün küçük sayıyla saklanır (46027 − 1462 = 44565)
  const z = unzipSync(writeXlsxF([{ name: 'R', rows: [['Rev', 'Tarih'], ['A', { v: 44565, s: ST.date }]] }]));
  z['xl/workbook.xml'] = strToU8(strFromU8(z['xl/workbook.xml']).replace('<bookViews>', '<workbookPr date1904="1"/><bookViews>'));
  assert.equal(readTableFile('r.xlsx', zipSync(z)).sheets[0].rows[1][1], '2026-01-05');
  assert.equal(readWorkbook(x).sheets[0].rows[1][1], 46027, 'öteki okuyucular (fiyat, katalog) sayı alır');
});

test('programın kendi revizyon listesi CSV\'si her belge dilinde kayıpsız geri okunur', async () => {
  const form = parseVform(read('../forms/revizyon-listesi.vform'), { sources: SOURCES }).form;
  const rev = { rev: 'A', date: '2026-03-05', desc: 'tanım', by: 'H', checked: 'K', approved: 'O' };
  const codes = fs.readdirSync(new URL('../src/locales/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const c of codes) for (const f of fs.readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(read(`../src/locales/${c}/${f}`)));
  for (const c of codes) await langs('tr', c, () => {
    const list = revisionsFromTable(parseCsv(reportCsv(buildReport(form, { revisions: [rev] }))));
    assert.equal(list.length, 1, c); assert.ok(list[0].date, c);
    assert.deepEqual({ ...list[0], date: '' }, { ...rev, date: '' }, c);
  });
  assert.deepEqual(revisionsFromTable([['Revizyon tarihi', 'Revizyon no', 'Checked by', 'Prepared by'], ['01.02.2026', 'B', 'K', 'H']])[0], { rev: 'B', date: '01.02.2026', desc: '', by: 'H', checked: 'K', approved: '' });
});

test('revizyon aktarımı: tabloda olmayan sütun kayıtlı bilgiyi silmez; atlanan satır iletide söylenir', async () => {
  const { importRevisions, importTableFlow, state } = await import('../src/ext/reports.js');
  const { H, toasts } = host();
  try {
    importRevisions([['Rev', 'Tarih', 'Açıklama', 'Onay'], ['A', '01.02.2026', 'ilk', 'EG']]);
    importRevisions([['Rev', 'Açıklama', 'Onay'], ['A', 'yeni', '']]);
    assert.deepEqual(state().revisions.map((r) => [r.date, r.desc, r.approved]), [['01.02.2026', 'yeni', '']], 'sütun varsa boş hücre alanı boşaltır');
    assert.equal(revisionTable([['Rev', 'Tarih'], ['', '01.01.2026'], ['C', '']]).skipped, 1);
    H.click = (f) => button(f, 'Revizyon listesine ekle').attrs.onclick();
    await importTableFlow({ name: 'r.csv', data: 'Rev;Tarih;Açıklama\r\nC;;x\r\n;03.02.2026;kodsuz' });
    assert.deepEqual(toasts.at(-1), ['1 revizyon kaydı alındı · 1 satır atlandı (rev. kodu boş)', true]);
  } finally { setHost(null); }
});

test('XLSXAL: başka dosyanın aynı adlı sayfası önceki tablo paftasını silmez; aynı dosya kendi paftasını yeniler', async () => {
  const { importTableFlow, tableFormId } = await import('../src/ext/reports.js');
  const { H, doc, toasts } = host();
  try {
    doc.layouts = []; H.click = (f) => button(f, 'Rapor paftası olarak ekle').attrs.onclick();
    const put = async (name, v) => { await importTableFlow({ name, data: writeXlsx([{ name: 'Sayfa1', rows: [['Kalem', 'Adet'], [v, 1]] }]) }); };
    await put('kablo.xlsx', 'NYY'); await put('priz.xlsx', 'Priz');
    const texts = () => doc.layouts.map((L) => L.entities.filter((e) => e.type === 'TEXT').map((e) => e.text).join(' '));
    assert.equal(doc.layouts.length, 2); assert.match(texts()[0], /NYY/); assert.match(texts()[1], /Priz/);
    await put('kablo.xlsx', 'N2XH');
    assert.equal(doc.layouts.length, 2); assert.ok(texts().some((x) => /N2XH/.test(x)) && !texts().some((x) => /NYY/.test(x)));
    assert.match(toasts.at(-1)[0], /1 eski pafta değişti/);
    assert.notEqual(tableFormId('a.xlsx', 'Лист'), tableFormId('a.xlsx', '表'));
  } finally { setHost(null); }
});

test('kaydetme penceresi iptal edilince rapor kitabı / XLSX "hazır" demez', async () => {
  const { exportBook, exportXlsx, setBuiltinForms } = await import('../src/ext/reports.js');
  setBuiltinForms({ r: read('../forms/revizyon-listesi.vform') });
  const { H, toasts } = host();
  try {
    await exportBook(H); await exportXlsx(H); assert.deepEqual(toasts, []);
    H.saveBlob = async (n) => n;
    await exportBook(H); await exportXlsx(H); assert.equal(toasts.length, 2);
  } finally { setHost(null); }
  const src = read('../src/main.js'); // tarayıcı kabuğu burada çalışmaz: çağrı sonucu denetleniyor mu
  assert.match(src, /if \(saved\) toast\(t\('Hesap raporu oluşturuldu'\)\)/);
  for (const m of ['sayfalık PDF hazır', 'PDF hazır: {paper}']) assert.match(src.split(m)[0].split('\n').at(-2), /if \(!\(await saveBlob\(/, m);
});

test('PROJEPAKET, yalnız birleşik PDF: içinde olmayan dosyalar hazır sayılmaz, adıyla söylenir', async () => {
  await import('../src/ext/projpack.js');
  const keep = registry.packParts, { H, msgs } = host();
  const { PdfDoc } = await import('../src/pdfdoc.js');
  const D = new PdfDoc({ title: 'x' }); D.para('x'); const pdf = await D.build();
  registry.packParts = [{ key: 'p', label: 'P', section: 'calc', build: async () => [{ name: 'a.pdf', data: pdf }] }, { key: 'd', label: 'D', section: 'drawing', build: async () => [{ name: 'a.dxf', data: '0\nEOF\n' }] }];
  H.saveBlob = async (n) => n;
  H.click = (f) => { all(f, (n) => n.tag === 'select')[0].value = 'pdf'; button(f, 'Paketi oluştur').attrs.onclick(); };
  try {
    registry.actions.projpack(); for (let i = 0; i < 60 && msgs.length < 3; i++) await settle();
    assert.match(msgs[1][0], /^Proje dosyası hazır: 1 dosya, birleşik PDF/);
    assert.match(msgs[2][0], /1 dosya birleşik PDF'te yok .*a\.dxf/); assert.equal(msgs[2][1], true);
  } finally { registry.packParts = keep; setHost(null); }
});

test('hak ediş: boş miktar 0 sayılmaz; ölçülemeyen seçimden 0 miktarlı satır yazılmaz, atlanan nesne söylenir', async () => {
  await import('../src/ext/progress.js');
  const doc = new CadDocument(), txt = { type: 'TEXT', layer: '0', text: 'x', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 1 };
  doc.addEntities('x', [txt, line(1)]);
  const { H, project, toasts } = host({ doc });
  try {
    const st = normalizeProgress(project.ext.progress = defaultProgress());
    st.contract.items.push(manualItem({ poz: 'K', desc: 'kablo', unit: 'm', qty: 10, price: 1 }));
    registry.actions.progressperiod();
    H.click = (f) => button(f, 'Ekle').attrs.onclick();
    const ids = [...doc.items.keys()];
    H.editor.sel = new Set([ids[0]]); registry.actions.progressmeasure(H.editor); await settle();
    assert.equal(project.ext.progress.periods[0].lines.length, 0); assert.deepEqual(toasts.at(-1), ['Seçimde ölçülebilir nesne yok', true]);
    H.editor.sel = new Set(ids); registry.actions.progressmeasure(H.editor); await settle();
    assert.equal(project.ext.progress.periods[0].lines.length, 1); assert.match(toasts.at(-1)[0], /\(1 nesne ölçülemedi\)/);
    // "Sözleşme" görünümü: miktar boş
    const el = node('div'); registry.tabs.find((x) => x.key === 'progress').render(el);
    button(el, 'Sözleşme').attrs.onclick();
    const by = (ph) => all(el, (n) => n.tag === 'input' && n.attrs.placeholder === ph)[0];
    by('tanım').value = 'priz'; by('birim fiyat').value = '5';
    all(el, (n) => n.tag === 'button' && textOf(n) === 'Ekle').at(-1).attrs.onclick();
    assert.equal(project.ext.progress.contract.items.length, 1); assert.deepEqual(toasts.at(-1), ['Miktar ve birim fiyat girin', true]);
    by('miktar').value = '0'; all(el, (n) => n.tag === 'button' && textOf(n) === 'Ekle').at(-1).attrs.onclick();
    assert.equal(project.ext.progress.contract.items.length, 2, 'açıkça yazılan 0 geçerlidir');
  } finally { setHost(null); }
});
