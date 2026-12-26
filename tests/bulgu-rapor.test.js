// Rapor / çıktı bulguları — her test düzeltmeden önce başarısızdı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manualItem, mergeContract, freezeContract } from '../src/progress/contract.js';
import { defaultProgress, normalizeProgress, computeAll, setLocked, progressCsv } from '../src/progress/model.js';
import { progressSheets } from '../src/progress/workbook.js';
import { writeProgressSection } from '../src/progress/report.js';
import { checkFormulas } from '../src/progress/xlsxf.js';

// ---------------------------------------------------------------- hak ediş
function twoPeriods() {
  const st = normalizeProgress(defaultProgress());
  st.contract.items.push(manualItem({ poz: 'P1', desc: 'Kablo', unit: 'm', qty: 10, price: 10 }));
  const id = st.contract.items[0].id;
  st.periods.push({ no: 1, date: '2026-01-31', cum: { [id]: 4 } }, { no: 2, date: '2026-02-28', cum: { [id]: 6 } });
  return { st: normalizeProgress(st), id };
}
const cell = (x) => (x && typeof x === 'object' ? x.v : x);
const fakeDoc = () => { const D = { kvs: [], tables: [], heading() {}, para() {}, kv: (r) => D.kvs.push(...r), table: (h, r) => D.tables.push(r) }; return D; };

test('XLSX Dönemler: onaydan sonra önceki dönem değişse de onaylı kümülatif Excel yeniden hesabında korunur', () => {
  const { st, id } = twoPeriods();
  computeAll(st); setLocked(st, st.periods[1], true);
  st.periods[0].cum[id] = 2;
  const sheets = progressSheets(st, computeAll(st), { upTo: 1 });
  const D = sheets.find((s) => s.name === 'Dönemler');
  assert.equal(D.rows[4][8].v, 60); // 6 × 10
  assert.ok(Math.abs(D.rows[4][9].v - 0.6) < 1e-12);
  const r = checkFormulas(sheets);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.mismatches, []);
});

/** 10 m × 10 TRY, 1. dönem 4 m onaylı; sonra aynı kalem 20 m × 20 TRY olarak yeniden dondurulur */
function refrozen(mut) {
  const cost = (p, q) => ({ currency: 'TRY', lines: [{ key: 'k|a', cat: 'k', item: 'a', status: 'ok', poz: 'P1', unit: 'm', priceUnit: 'm', factor: 1, qty: q, qtyGross: q, unitPrice: p, rate: 1 }] });
  const st = normalizeProgress(defaultProgress());
  st.contract = freezeContract(cost(10, 10), {}).contract;
  const id = st.contract.items[0].id;
  st.periods.push({ no: 1, date: '2026-01-31', cum: { [id]: 4 } });
  normalizeProgress(st);
  setLocked(st, st.periods[0], true);
  mut?.(st.periods[0].snap);
  st.contract = mergeContract(st.contract, freezeContract(cost(20, 20), {}).contract, new Set([id]));
  return JSON.parse(JSON.stringify(normalizeProgress(st))); // kaydet / aç
}

test('onaylı dönem satırı onay anındaki birim fiyat ve sözleşme miktarıyla yazılır (Word/PDF, CSV, XLSX)', () => {
  const st = normalizeProgress(refrozen()), res = computeAll(st);
  const csv = progressCsv(st, res, 0).split(/\r?\n/).find((l) => l.includes('P1')).split(';');
  assert.equal(csv[4], '10'); assert.equal(+csv[5].replace(',', '.'), 10); assert.equal(+csv[10].replace(',', '.'), 40); assert.equal(+csv[12].replace(',', '.'), 40);
  const D = fakeDoc();
  writeProgressSection(D, st, res, 0, {});
  assert.equal(D.tables[0][0][3], '10,00'); assert.equal(D.tables[0][0][2], '10 m');
  assert.match(D.kvs.find((r) => r[0] === 'Sözleşme bedeli')[1], /^100,00 TRY/);
  const sheets = progressSheets(st, res, { upTo: 0 });
  const row = sheets.find((s) => s.name === "Hak ediş 1").rows.find((r) => r[1] === 'P1');
  assert.equal(cell(row[4]), 10); assert.equal(cell(row[5]), 10); assert.equal(cell(row[10]), 40);
  assert.equal(sheets.find((s) => s.name === 'Dönemler').rows[3][9].v, 0.4);
  assert.deepEqual(checkFormulas(sheets).mismatches, []);
});

test('fiyatı saklanmamış eski onay: tutarla uyuşmayan güncel fiyat yazılmaz, sonraki dönem güncel fiyatla sürer', () => {
  const st = normalizeProgress(refrozen((s) => { delete s.contract; for (const x of Object.values(s.items)) delete x.at; }));
  const id = st.contract.items[0].id;
  st.periods.push({ no: 2, date: '2026-02-28', cum: { [id]: 6 } });
  normalizeProgress(st);
  const res = computeAll(st);
  assert.equal(progressCsv(st, res, 0).split(/\r?\n/).find((l) => l.includes('P1')).split(';')[5], '—');
  assert.equal(+progressCsv(st, res, 1).split(/\r?\n/).find((l) => l.includes('P1')).split(';')[5].replace(',', '.'), 20);
  const D = fakeDoc();
  writeProgressSection(D, st, res, 0, {});
  assert.equal(D.tables[0][0][3], '—');
  assert.doesNotMatch(D.kvs.find((r) => r[0] === 'Sözleşme bedeli')[1], /400/);
  const sheets = progressSheets(st, res, { upTo: 1 });
  assert.equal(cell(sheets.find((s) => s.name === 'Hak ediş 1').rows.find((r) => r[1] === 'P1')[5]), '—');
  assert.deepEqual(checkFormulas(sheets).mismatches, []);
});

test('onaylı dönemden sonra sözleşme para birimi değişirse onaylı belge kendi para biriminde kalır ve uyarı verilir', () => {
  const st = normalizeProgress(refrozen());
  st.contract.currency = 'USD';
  st.periods.push({ no: 2, date: '2026-02-28', cum: { [st.contract.items[0].id]: 6 } });
  normalizeProgress(st);
  const res = computeAll(st);
  assert.match(progressCsv(st, res, 0), /TRY/); assert.doesNotMatch(progressCsv(st, res, 0), /USD/);
  assert.ok(res.icmal[1].warnings.some((w) => /TRY → USD/.test(w)));
});

test('rapor kaynağı ve ekran onaylı dönemde onay anındaki fiyatı verir', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/progress.js');
  const rows = registry.reportSources.progress.rows({ project: { ext: { progress: refrozen() } } });
  assert.equal(rows[0].price, 10); assert.equal(rows[0].contractQty, 10); assert.equal(rows[0].amountCum, 40);
});

// ---------------------------------------------------------------- içe / dışa aktarma
const { CadDocument } = await import('../src/document.js');
const { registry, setHost } = await import('../src/ext-api.js');
const { readFileSync, readdirSync } = await import('node:fs');
const R = await import('../src/ext/reports.js');
const FORMS = Object.fromEntries(readdirSync('forms').filter((f) => f.endsWith('.vform')).map((f) => [`../../forms/${f}`, readFileSync(`forms/${f}`, 'utf8')]));

/** Bellekte konak: h() düğümü {tag, props, kids}; openDlg formu kurar ve düğmeleri verir */
function host(project = { list: [], ext: {} }) {
  const doc = new CadDocument(); doc.layouts = [];
  const mk = (tag, props, ...kids) => ({ tag, props: props || {}, kids: kids.flat(), append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } });
  const H = { doc, modelDoc: doc, project: () => project, app: { fileName: 'proje.dxf' }, toasts: [], saved: [], h: mk, saveProject() {}, editor: { sel: new Set(), doc, run() {} } };
  H.toast = (m, err) => H.toasts.push([m, !!err]);
  H.saveBlob = async (name, data) => { H.saved.push([name, data]); };
  H.openDlg = (fn) => new Promise((resolve) => { const f = mk('form'); H.form = f; fn(f, resolve, () => {}); });
  setHost(H);
  R.setBuiltinForms(FORMS);
  return H;
}
const all = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) all(k, pred, out); } return out; };
const button = (H, label) => all(H.form, (n) => n.tag === 'button' && n.kids.includes(label)).at(-1);
const settle = () => new Promise((r) => setTimeout(r, 20));

const { writeXlsx, readWorkbook, parseCsv, toCsv: xlsxCsv } = await import('../src/xlsx.js');
async function importSheet(H, name, data, index) {
  const done = R.importTableFlow({ name, data });
  all(H.form, (n) => n.tag === 'select')[0].props.onchange({ target: { value: String(index) } });
  button(H, 'Rapor paftası olarak ekle').props.onclick();
  await done;
}
const layoutHas = (H, txt) => H.doc.layouts.some((L) => L.entities.some((e) => e.type === 'TEXT' && e.text === txt));

test('XLSXAL: benzer adlı sayfalar ve başka kitabın aynı adlı sayfası önceki paftayı silmez; aynı kaynak yeniler', async () => {
  const H = host();
  const wb = (a, b) => writeXlsx([{ name: 'Zone A', rows: [['Yer'], [a]] }, { name: 'Zone-A', rows: [['Yer'], [b]] }]);
  await importSheet(H, 'bir.xlsx', wb('Field', 'Office'), 0);
  await importSheet(H, 'bir.xlsx', wb('Field', 'Office'), 1);
  await importSheet(H, 'iki.xlsx', wb('Depo', 'x'), 0);
  assert.equal(H.doc.layouts.length, 3);
  for (const s of ['Field', 'Office', 'Depo']) assert.ok(layoutHas(H, s), s);
  assert.equal(new Set(H.doc.layouts.map((L) => L.name)).size, 3);
  await importSheet(H, 'bir.xlsx', wb('Field2', 'Office'), 0);
  assert.equal(H.doc.layouts.length, 3);
  assert.ok(layoutHas(H, 'Field2') && !layoutHas(H, 'Field') && layoutHas(H, 'Depo'));
  assert.match(H.toasts.at(-1)[0], /1 eski pafta değişti/);
  // a-z içermeyen adlar da ayrılır
  assert.notEqual(R.tableFormId('a.xlsx', '配电'), R.tableFormId('a.xlsx', '照明'));
});

test('CSV ayırıcısı: kendi TABLEEXPORT dosyamız aynı hücrelerle okunur (virgüllü başlık, ondalık virgül)', async () => {
  const M = await import('../src/table/model.js');
  const { detectDelimiter } = await import('../src/prices.js');
  const src = 'Name, type, size;Qty\r\nPump, A;1,25\r\n';
  const want = [['Name, type, size', 'Qty'], ['Pump, A', '1,25']];
  assert.deepEqual(M.parseGrid(src, ';'), want);
  assert.deepEqual(parseCsv(src), want);
  assert.equal(detectDelimiter(src), ';');
  // virgüllü dosyalar virgüllü kalır; tırnaklı hücredeki ; ve satır sonu sayılmaz
  assert.deepEqual(parseCsv('a,b,c\n"x;y",2,3\n"p\nq;r;s",5,6\n'), [['a', 'b', 'c'], ['x;y', '2', '3'], ['p\nq;r;s', '5', '6']]);
  assert.deepEqual(parseCsv('a,b\nx;y,2\nz,3\n'), [['a', 'b'], ['x;y', '2'], ['z', '3']]);
  assert.deepEqual(parseCsv('a\tb, c\n1,5\t2,5\n'), [['a', 'b, c'], ['1,5', '2,5']]);
  assert.deepEqual(parseCsv('a,	b,c'), [['a', '	b', 'c']]);
  assert.deepEqual(parseCsv('6" boru;3\n8" boru;4\n'), [['6" boru', '3'], ['8" boru', '4']]);
  assert.deepEqual(parseCsv(xlsxCsv([['A, b', 'C'], ['d, e', 1.5]])), [['A, b', 'C'], ['d, e', '1,5']]);
});

test('XLSX hata hücresi: metni ve yalnız hatadan oluşan satır korunur', () => {
  const err = { f: '1/0', v: { error: '#DIV/0!' } };
  const rows = R.readTableFile('a.xlsx', writeXlsx([{ name: 'S', rows: [['Item', 'Result'], ['Part', err], [err]] }])).sheets[0].rows;
  assert.deepEqual(rows, [['Item', 'Result'], ['Part', '#DIV/0!'], ['#DIV/0!']]);
});

test('hatalı fiyat hücresi 0 ya da sayı olarak okunmaz', async () => {
  const { parsePriceList } = await import('../src/prices.js');
  const { list } = parsePriceList([['Poz No', 'Tanım', 'Birim', 'Birim Fiyat'], ['1', 'A', 'm', '#DIV/0!'], ['2', 'B', 'm', 5]]);
  assert.ok(!list.items.some((x) => x.poz === '1' && x.price != null), JSON.stringify(list.items));
  assert.equal(list.items.find((x) => x.poz === '2').price, 5);
});

// ---------------------------------------------------------------- veri ızgarası, metraj, seçim, yuvarlama, dil
test('VERITABLO: rapor sorgusu XLSX / CSV / TXT yazılır, başlıklar şablonun sütun başlıklarıdır', async () => {
  const { examplePanel } = await import('../src/panel.js');
  const H = host({ list: [examplePanel()], ext: {} });
  const G = await import('../src/ext/datagrid.js'), X = await import('../src/xlsprofile.js');
  const src = G.buildSource('report', { form: 'pano-cetveli' }, H);
  const p = G.profileFor(src);
  assert.equal(p.source, 'report'); assert.equal(p.sheet, 'Rapor sorgusu');
  const csv = parseCsv(X.exportCsv(src, p)), txt = X.exportTsv(src, p), sheets = readWorkbook(X.exportWorkbook(src, p)).sheets;
  assert.equal(csv.length, src.rows.length + 1);
  assert.ok(csv[0].includes('Açıklama') && !csv[0].includes('desc') && !csv[0].includes('okIz'), csv[0].join('|'));
  assert.equal(sheets[0].rows.length, csv.length); assert.ok(txt.includes('Açıklama'));
  // rapor sorgusu salt okunur: dışa aktarılan dosya geri alınamaz, çizim değişmez
  assert.throws(() => G.importDiff({ name: 'a.xlsx', data: X.exportWorkbook(src, p) }, {}, H), /salt okunur/);
});

test('METRAJ: kısa kablo boyu 0 olmaz, MALIYET ile aynı miktar', async () => {
  const { projectBoq, boqCsv } = await import('../src/boq.js');
  const { costQuantities } = await import('../src/boqcost.js');
  const { examplePanel } = await import('../src/panel.js');
  const pn = examplePanel();
  Object.assign(pn.circuits[0], { L: 0.04, cable: 'ÖZEL 3x2,5', n: 1 });
  const list = [pn];
  const b = projectBoq(list);
  const q = b.rows.find((r) => r.item.includes('ÖZEL')).qty;
  assert.equal(q, 0.04);
  assert.equal(q, costQuantities(list).rows.find((r) => r.item.includes('ÖZEL')).qty);
  assert.match(boqCsv(b), /ÖZEL 3x2,5";"0,04"/);
});

test('RAPORLAR: son işaret kaldırılınca varsayılan raporlara dönülmez, toplu çıktı seçim ister', async () => {
  const H = host();
  assert.equal(R.selectedForms().length, 5); // dokunulmamış seçim: varsayılan
  R.state().selected = ['kablo-listesi'];
  R.openManager();
  const box = all(H.form, (n) => n.tag === 'input' && n.props.type === 'checkbox' && n.props.checked)[0];
  box.props.onchange({ target: { checked: false } });
  assert.deepEqual(R.selectedForms(), []);
  button(H, 'XLSX').props.onclick(); await settle();
  assert.equal(H.saved.length, 0);
  assert.match(H.toasts.at(-1)[0], /Rapor seçilmedi/); assert.equal(H.toasts.at(-1)[1], true);
  box.props.onchange({ target: { checked: true } });
  assert.deepEqual(R.selectedForms().map((f) => f.id), ['kablo-listesi']);
  // seçili tek (proje) şablonu silinmişse de başka raporlar basılmaz
  host(); R.state().selected = ['silinmis'];
  assert.deepEqual(R.selectedForms(), []);
});

test('TABLO: yarım kuruş yukarı yuvarlanır (2,675 → 2,68), büyük ve eksi değerler bozulmaz', async () => {
  const M = await import('../src/table/model.js');
  assert.equal(M.formatNumber(2.675, 2), '2.68');
  assert.equal(M.formatNumber(-2.675, 2, ','), '-2,68');
  assert.equal(M.formatNumber(1.005, 2), '1.01');
  assert.equal(M.formatNumber(2.674, 2), '2.67');
  assert.equal(M.formatNumber(-0.001, 2), '0.00');
  assert.equal(M.formatNumber(0.1 + 0.2, null), '0.3');
  assert.equal(M.formatNumber(123456789012345680, 2), '123456789012345680.00');
});

test('İngilizce çıktı: damar sayısı ve kaynak adları çevrilir', async () => {
  const I = await import('../src/i18n.js');
  const { cableRows } = await import('../src/cables.js');
  const { SOURCES } = await import('../src/reports.js');
  const cat = Object.assign({}, ...readdirSync('src/locales/en').filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => JSON.parse(readFileSync(`src/locales/en/${f}`, 'utf8'))));
  for (const k of [SOURCES.devices.label, SOURCES.bom.label, 'Rapor sorgusu']) assert.ok(cat[k], k);
  const c = { type: '', spec: null, cores: [{ id: '1' }, { id: '2' }, { id: '3' }], from: 'a', to: 'b', length: 1, loc: null };
  const row = () => cableRows({}, [c], new Map([[c, { cores: new Map(), wires: [] }]]))[0].cores;
  assert.equal(row(), '3 damar (0/3)');
  I.addCatalog?.('en', cat);
  const was = I.getOutLang();
  I.setOutLang('en');
  try { assert.equal(row(), '3 cores (0/3)'); } finally { I.setOutLang(was); }
});
