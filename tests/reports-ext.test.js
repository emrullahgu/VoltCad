// Rapor yöneticisi eklentisi (src/ext/reports.js): komutlar, durum, paftalar, kitap, XLSX, tablo içe aktarma, kaynak kancası
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { registry, setHost, registerReportSource } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { setTag, DT_TAG } from '../src/devtag.js';
import { writeXlsx, readWorkbook } from '../src/xlsx.js';
import {
  BUILTIN, setBuiltinForms, state, allForms, selectedForms, reportContext, makeBook, makeXlsx, makeLayouts, importRevisions, readTableFile,
  importTableFlow, openManager,
} from '../src/ext/reports.js';

const RAW = Object.fromEntries(fs.readdirSync('forms').filter((f) => f.endsWith('.vform')).map((f) => [`../../forms/${f}`, fs.readFileSync(`forms/${f}`, 'utf8')]));
const latin = (b) => Buffer.from(b).toString('latin1');

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function setup() {
  const doc = new CadDocument();
  doc.blocks.set('VC_MCB', { name: 'VC_MCB', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -1, y: -1 }, endPoint: { x: 1, y: 1 } }] });
  const e = { type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_MCB', insertionPoint: { x: 5, y: 5, z: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  setTag(e, DT_TAG, '-F1');
  doc.addEntities('x', [e]);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 10, y: 10 }, endPoint: { x: 400, y: 280 } }], viewports: [] });
  const project = { list: [examplePanel()], cur: 0 };
  const toasts = [], saved = [];
  let tabs = 0, layoutSet = null, saves = 0;
  const ed = { doc, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: { fileName: 'deneme.vcad', inLayout: false, layoutIndex: -1, renderLayoutTabs: () => { tabs++; }, setLayout: (i) => { layoutSet = i; } },
    editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: String, saveBlob: (...a) => { saved.push(a); return a[0]; },
    project: () => project, saveProject: () => { saves++; }, unitMm: () => 1,
    autoClick: null,
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      build(f, resolve, () => {});
      H.lastDlg = f;
      if (H.autoClick) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === H.autoClick); if (b) { b.attrs.onclick(); return; } }
      resolve(null);
    }),
  };
  setHost(H);
  return { doc, project, H, toasts, saved, tabs: () => tabs, layoutSet: () => layoutSet, saves: () => saves };
}

test('komutlar, menü ve dışa aktarma öğeleri kayıtlı', () => {
  for (const [c, a] of [['REPORTS', 'reportsManager'], ['RAPORLAR', 'reportsManager'], ['RAPORYONETICI', 'reportsManager'], ['REPORTBOOK', 'reportsBook'], ['RAPORKITABI', 'reportsBook'], ['RAPORPDF', 'reportsBook'],
    ['REPORTXLSX', 'reportsXlsx'], ['RAPORXLSX', 'reportsXlsx'], ['REPORTLAYOUT', 'reportsLayout'], ['RAPORPAFTA', 'reportsLayout'], ['XLSXIMPORT', 'reportsTableImport'], ['XLSXAL', 'reportsTableImport'], ['TABLOAL', 'reportsTableImport']]) {
    assert.equal(registry.commands[c], a, c);
    assert.ok(registry.actions[a], a);
  }
  assert.notEqual(registry.commands.RAPOR, 'reportsManager', 'RAPOR (elektrik hesap raporu) değişmez');
  assert.ok(registry.menu.some((m) => m.kbd === 'RAPORLAR'));
  assert.ok(registry.exportItems.some((m) => m.kbd === 'RAPORPDF'));
  assert.equal(typeof registerReportSource, 'function');
});

test('yerleşik şablonlar, durum (proje eklenti verisi) ve varsayılan seçim', () => {
  setBuiltinForms(RAW);
  assert.ok(BUILTIN.size >= 8);
  assert.equal([...BUILTIN.keys()][0], 'icindekiler');
  const { project } = setup();
  const st = state();
  assert.equal(project.ext.reports, st);
  assert.deepEqual(st.selected, []);
  const ids = selectedForms().map((f) => f.id);
  assert.deepEqual(ids, ['cihaz-listesi', 'malzeme-listesi', 'sayfa-listesi', 'pano-cetveli', 'revizyon-listesi'], 'yer tutucular ve içindekiler varsayılan seçimde yok');
  st.selected = ['pano-cetveli', 'yok', 'icindekiler'];
  assert.deepEqual(selectedForms().map((f) => f.id), ['pano-cetveli']);
  // projeye özel şablon aynı kimlikle yerleşiği gölgeler
  st.forms['pano-cetveli'] = { ...JSON.parse(RAW['../../forms/pano-cetveli.vform']), title: 'ÖZEL CETVEL' };
  assert.equal(allForms().get('pano-cetveli').title, 'ÖZEL CETVEL');
  assert.ok(allForms().get('pano-cetveli').project);
  const ctx = reportContext();
  assert.equal(ctx.project, project);
  assert.equal(typeof ctx.catalog, 'function');
});

test('rapor paftaları: üretim, yeniden üretimde eskiler değişir, katman, sekmeler yenilenir', () => {
  setBuiltinForms(RAW);
  const { doc, tabs } = setup();
  const forms = [allForms().get('pano-cetveli'), allForms().get('cihaz-listesi')];
  const r1 = makeLayouts(undefined, forms);
  assert.deepEqual(r1.added, ['RAPOR PANO-CETVELI', 'RAPOR CIHAZ-LISTESI']);
  assert.equal(doc.layouts.length, 3);
  assert.ok(doc.layers.has('VC-RAPOR'));
  const L = doc.layouts[1];
  assert.equal(L._vcReport, 'pano-cetveli');
  assert.deepEqual([L.max.x, L.max.y], [297, 210]);
  assert.ok(L.entities.some((e) => e.type === 'TEXT' && e.text === 'PANO CETVELLERİ'));
  assert.ok(tabs() >= 1);
  const r2 = makeLayouts(undefined, forms);
  assert.deepEqual(r2.removed.sort(), ['RAPOR CIHAZ-LISTESI', 'RAPOR PANO-CETVELI']);
  assert.equal(doc.layouts.length, 3, 'yinelenmez');
  assert.deepEqual(doc.layouts.map((x) => x.tab), [1, 2, 3]);
  // .vcad gidiş-dönüşünde pafta ve varlıklar korunur
  const nat = doc.toNative({});
  assert.ok(nat.layouts.some((x) => x.name === 'RAPOR PANO-CETVELI' && x.entities.length > 50 && x._vcReport === 'pano-cetveli'));
});

test('rapor kitabı: içindekiler + raporlar + paftalar (rapor paftaları hariç), yer imleri ve bağlantılar', async () => {
  setBuiltinForms(RAW);
  const { H } = setup();
  makeLayouts(H, [allForms().get('sayfa-listesi')]);
  const st = state();
  st.selected = ['sayfa-listesi', 'pano-cetveli'];
  st.drawings = true;
  const { bytes, book } = await makeBook(H);
  assert.deepEqual(book.parts.map((p) => [p.kind, p.title]), [['toc', 'İÇİNDEKİLER'], ['report', 'SAYFA LİSTESİ'], ['report', 'PANO CETVELLERİ'], ['drawing', 'P1']]);
  const s = latin(bytes);
  assert.match(s, /\/Outlines \d+ 0 R \/PageMode \/UseOutlines/);
  assert.equal((s.match(/\/Type \/Page /g) || []).length, 4);
  assert.ok((s.match(/\/Subtype \/Link/g) || []).length >= 3 + 1, 'içindekiler (3) + sayfa listesi pafta bağlantısı');
  // komut: kitap kaydedilir
  await H.editor.run('RAPORPDF');
  await new Promise((r) => setTimeout(r, 50));
});

test('XLSX: seçili raporlar ayrı sayfalar; revizyonlar XLSX/CSV\'den', () => {
  setBuiltinForms(RAW);
  setup();
  state().selected = ['pano-cetveli', 'revizyon-listesi'];
  const n = importRevisions([['Rev.', 'Tarih', 'Açıklama'], ['A', '01.10.2026', 'İlk'], ['B', '01.11.2026', 'İkinci']]);
  assert.equal(n, 2);
  importRevisions([['Rev', 'Açıklama'], ['A', 'İlk (düzeltildi)']]);
  assert.deepEqual(state().revisions.map((r) => [r.rev, r.desc]), [['A', 'İlk (düzeltildi)'], ['B', 'İkinci']], 'aynı rev. güncellenir');
  const wb = readWorkbook(makeXlsx());
  assert.deepEqual(wb.sheets.map((s) => s.name), ['PANO CETVELLERİ', 'REVİZYON LİSTESİ']);
  assert.deepEqual(wb.sheets[1].rows.slice(1).map((r) => r[0]), ['B', 'A']);
  const x = readTableFile('t.xlsx', writeXlsx([{ name: 'S', rows: [['a', 1]] }]).buffer);
  assert.deepEqual(x.sheets[0].rows, [['a', 1]]);
  const c = readTableFile('t.csv', new TextEncoder().encode('﻿a;b\r\n1;2').buffer);
  assert.deepEqual(c.sheets[0].rows, [['a', 'b'], ['1', '2']]);
  assert.ok(Object.keys(unzipSync(makeXlsx())).includes('xl/worksheets/sheet2.xml'));
});

test('tablo içe aktarma: XLSX → rapor paftası; kayıtlı kaynak (registerReportSource) yer tutucuyu doldurur', async () => {
  setBuiltinForms(RAW);
  const { doc, H } = setup();
  H.autoClick = 'Rapor paftası olarak ekle';
  await importTableFlow({ name: 'liste.xlsx', data: writeXlsx([{ name: 'Malzeme', rows: [['Kalem', 'Adet'], ['Buat', 4], ['Priz', 12]] }]).buffer });
  await new Promise((r) => setTimeout(r, 10));
  const L = doc.layouts.find((x) => /^RAPOR TABLO-MALZEME/.test(x.name));
  assert.ok(L, doc.layouts.map((x) => x.name).join(','));
  assert.ok(L.entities.some((e) => e.type === 'TEXT' && e.text === 'Priz'));
  const off = registerReportSource('terminals', { label: 'Deneme klemensleri', rows: () => [{ strip: '-X1', no: 1, inner: '-F1:2' }] });
  try {
    const ctx = reportContext(H);
    const { buildReport } = await import('../src/reports.js');
    const rep = buildReport(allForms().get('klemens-plani'), ctx, { sources: registry.reportSources });
    assert.equal(rep.rows.length, 1);
    assert.equal(rep.notes.length, 0);
  } finally { off(); }
  assert.ok(!registry.reportSources.terminals);
});

test('RAPORLAR penceresi kurulur (önizleme, revizyon düzenleyici, düğmeler)', async () => {
  setBuiltinForms(RAW);
  const { H } = setup();
  await openManager();
  const f = H.lastDlg;
  assert.ok(find({ kids: f.items }, (n) => n.tag === 'h2' && textOf(n) === 'Raporlar'));
  for (const b of ['PDF kitabı', 'XLSX', 'Paftaları üret', 'Şablon ekle (.vform)', '+ Revizyon']) assert.ok(find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === b), b);
  assert.ok(find({ kids: f.items }, (n) => n.tag === 'table'), 'önizleme tablosu');
  // + Revizyon: yeni kayıt eklenir
  find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === '+ Revizyon').attrs.onclick();
  assert.equal(state().revisions.length, 1);
  assert.equal(state().revisions[0].rev, '0');
});
