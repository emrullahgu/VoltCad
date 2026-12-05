// Rapor motoru inceleme düzeltmeleri (2c-12): pafta dizini kayması, malzeme listesi çift sayımı,
// "RAPOR …" adlı kullanıcı paftaları, büyük tablo içe aktarma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { emptyData } from '../src/projstruct.js';
import { setTag, DT_TAG } from '../src/devtag.js';
import { newPanel } from '../src/panel.js';
import { parseVform, normalizeForm, buildReport, tableReport, isGeneratedReportLayout, SOURCES, REPORT_LAYER } from '../src/reports.js';
import { setBuiltinForms, allForms, state, makeLayouts, makeBook } from '../src/ext/reports.js';

const RAW = Object.fromEntries(fs.readdirSync('forms').filter((f) => f.endsWith('.vform')).map((f) => [`../../forms/${f}`, fs.readFileSync(`forms/${f}`, 'utf8')]));
const FORM_TEXT = (id) => fs.readFileSync(`forms/${id}.vform`, 'utf8');

function host() {
  const doc = new CadDocument();
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 10, y: 10 }, endPoint: { x: 400, y: 280 } }], viewports: [] });
  const project = { list: [newPanel()], cur: 0 };
  const calls = [];
  const H = {
    app: { fileName: 'deneme.vcad', inLayout: false, layoutIndex: -1, renderLayoutTabs() {}, setLayout(i) { calls.push(i); if (i < 0) { this.inLayout = false; this.layoutIndex = -1; } else { this.inLayout = true; this.layoutIndex = i; } } },
    renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; },
    toast() {}, saveBlob: (...a) => a[0], project: () => project, saveProject() {}, unitMm: () => 1,
  };
  setHost(H);
  return { doc, H, calls };
}

test('makeLayouts: kullanıcı paftasındayken yeniden üretim etkin dizini aynı pafta nesnesine taşır', () => {
  setBuiltinForms(RAW);
  const { doc, H, calls } = host();
  const forms = [allForms().get('pano-cetveli'), allForms().get('revizyon-listesi')];
  makeLayouts(H, forms);
  assert.deepEqual(doc.layouts.map((L) => L.name), ['P1', 'RAPOR PANO-CETVELI', 'RAPOR REVIZYON-LISTESI']);
  const user = { name: 'USER2', tab: 4, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] };
  doc.layouts.push(user);
  H.app.inLayout = true; H.app.layoutIndex = 3;
  makeLayouts(H, forms);
  assert.deepEqual(doc.layouts.map((L) => L.name), ['P1', 'USER2', 'RAPOR PANO-CETVELI', 'RAPOR REVIZYON-LISTESI']);
  assert.equal(H.app.inLayout, true);
  assert.equal(doc.layouts[H.app.layoutIndex], user, 'sekme dizini kullanıcı paftasını gösterir');
  assert.deepEqual(calls, [], 'kullanıcı paftasından çıkılmaz');
  // etkin pafta bir rapor paftasıysa Model'e dönülür; dizin aralık dışına düşmez
  H.app.layoutIndex = 3;
  makeLayouts(H, forms);
  assert.deepEqual(calls, [-1]);
  assert.equal(H.app.inLayout, false);
});

test('isGeneratedReportLayout: işaret öncelikli; ad yedeği bilinen kimlik + rapor içeriği ister', () => {
  const ids = ['cihaz-listesi'];
  const repEnts = [{ type: 'LINE', layer: REPORT_LAYER }, { type: 'TEXT', layer: REPORT_LAYER }];
  assert.ok(isGeneratedReportLayout({ name: 'Herhangi', _vcReport: 'x', entities: [] }, ids));
  assert.ok(isGeneratedReportLayout({ name: 'RAPOR CIHAZ-LISTESI', entities: repEnts, viewports: [] }, ids), 'DXF yeniden açılışı');
  assert.ok(isGeneratedReportLayout({ name: 'RAPOR CIHAZ-LISTESI 2', entities: repEnts, viewports: [] }, ids));
  assert.ok(!isGeneratedReportLayout({ name: 'RAPOR 1', entities: repEnts, viewports: [] }, ids), 'bilinmeyen kimlik');
  assert.ok(!isGeneratedReportLayout({ name: 'RAPOR CIHAZ-LISTESI', entities: [{ type: 'LINE', layer: '0' }], viewports: [] }, ids), 'kullanıcı çizimi');
  assert.ok(!isGeneratedReportLayout({ name: 'RAPOR CIHAZ-LISTESI', entities: repEnts, viewports: [{}] }, ids), 'görünüm penceresi var');
  assert.ok(!isGeneratedReportLayout({ name: 'RAPOR CIHAZ-LISTESI', entities: repEnts, viewports: [] }), 'kimlik listesi yoksa yalnız işaret');
});

test('"RAPOR …" adlı kullanıcı paftaları kitaba girer ve yeniden üretimde silinmez', async () => {
  setBuiltinForms(RAW);
  const { doc, H } = host();
  const userEnts = [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 100 } }];
  doc.layouts.push({ name: 'RAPOR 1', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: userEnts.map((e) => ({ ...e })), viewports: [] });
  doc.layouts.push({ name: 'RAPOR CIHAZ-LISTESI', tab: 3, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: userEnts.map((e) => ({ ...e })), viewports: [] });
  const r = makeLayouts(H, [allForms().get('cihaz-listesi')]);
  assert.deepEqual(r.removed, [], 'işaretsiz kullanıcı paftası silinmez');
  assert.ok(doc.layouts.some((L) => L.name === 'RAPOR CIHAZ-LISTESI' && !L._vcReport));
  assert.ok(doc.layouts.some((L) => L.name === 'RAPOR CIHAZ-LISTESI' && L._vcReport === 'cihaz-listesi'));
  // DXF'ten açılmış gibi işaretsiz üretilmiş rapor paftası: ad + içerikle tanınır ve değişir
  const gen = doc.layouts.find((L) => L._vcReport === 'cihaz-listesi');
  delete gen._vcReport;
  const r2 = makeLayouts(H, [allForms().get('cihaz-listesi')]);
  assert.deepEqual(r2.removed, ['RAPOR CIHAZ-LISTESI']);
  assert.equal(doc.layouts.filter((L) => L.name === 'RAPOR CIHAZ-LISTESI').length, 2, 'kullanıcı paftası + yeni rapor paftası');
  const st = state();
  st.selected = ['sayfa-listesi'];
  st.toc = false;
  st.drawings = true;
  const { book } = await makeBook(H);
  const drawings = book.parts.filter((p) => p.kind === 'drawing').map((p) => p.title);
  assert.deepEqual(drawings, ['P1', 'RAPOR 1', 'RAPOR CIHAZ-LISTESI'], 'kullanıcı paftaları kitapta, rapor paftası değil');
});

function bomCtx() {
  const doc = new CadDocument();
  doc.blocks.set('VC_MCB', { name: 'VC_MCB', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -1, y: -1 }, endPoint: { x: 1, y: 1 } }] });
  const e = { type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_MCB', insertionPoint: { x: 5, y: 5, z: 0 }, xScale: 1, yScale: 1, rotation: 0, catalogId: 'X' };
  setTag(e, DT_TAG, '-F1');
  doc.addEntities('x', [e]);
  const pn = newPanel();
  pn.circuits = [{ ...pn.circuits[0], catalogId: 'X' }];
  return { doc, data: emptyData(), project: { list: [pn] }, catalog: () => null, revisions: [] };
}

test('malzeme listesi: aynı cihaz sembolde ve pano devresinde → çift sayılmaz (panelMerge max), sum seçeneği', () => {
  const ctx = bomCtx();
  const f = parseVform(FORM_TEXT('malzeme-listesi'), { sources: SOURCES }).form;
  assert.equal(f.options.panelMerge, 'max');
  const x = buildReport(f, ctx).rows.find((r) => r.catalogId === 'X');
  assert.equal(x.qty, 1);
  assert.equal(x.tagList.length, 2, 'iki tarafın tanımlayıcıları korunur');
  const fs2 = normalizeForm({ ...JSON.parse(FORM_TEXT('malzeme-listesi')), options: { panels: true, panelMerge: 'sum' } }).form;
  assert.equal(buildReport(fs2, ctx).rows.find((r) => r.catalogId === 'X').qty, 2);
});

test('tableReport: çok büyük tablo RangeError atmaz', () => {
  const rows = [['A', 'B']];
  for (let i = 0; i < 200000; i++) rows.push([i, 'x']);
  rows.push([1, 2, 3]);
  const r = tableReport(rows);
  assert.equal(r.form.columns.length, 3);
  assert.equal(r.table.length, 200001);
});
