// VERITABLO eklentisi (src/ext/datagrid.js): komut kayıtları, kaynak kurma, uygulama (işlem API'si / proje verisi)
// tek geri alma adımı, içe aktarma farkı, proje durumu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { GridModel } from '../src/ui/grid.js';
import { exportWorkbook, readTable, pickSheet } from '../src/xlsprofile.js';
import { writeXlsx } from '../src/xlsx.js';
import { buildSource, applyChanges, importDiff, state, allProfiles } from '../src/ext/datagrid.js';
import { S as CAT } from '../src/ext/catalog.js';

function setup() {
  const doc = new CadDocument();
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'ATTDEF', tag: 'DEVRE', text: '' }] });
  doc.addEntities('x', [
    { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: '0', tag: 'DEVRE', text: 'TP1-1', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 2 }] },
    { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 2 },
  ]);
  doc.undoStack.length = 0;
  const project = { list: [examplePanel()], cur: 0 };
  let saves = 0;
  const toasts = [];
  const H = {
    doc, modelDoc: doc, editor: { doc, sel: new Set(), currentLayer: '0' }, project: () => project, saveProject: () => { saves++; },
    toast: (t) => toasts.push(t), h: () => ({}),
  };
  setHost(H);
  return { doc, project, H, saves: () => saves, toasts };
}

test('komutlar ve menü kayıtları', () => {
  for (const c of ['DATAGRID', 'VERITABLO', 'VTABLO']) assert.equal(registry.commands[c], 'dataGrid');
  assert.equal(registry.commands.ATTOUT, 'dataAttOut');
  assert.equal(registry.commands.OZNDISA, 'dataAttOut');
  assert.equal(registry.commands.ATTIN, 'dataAttIn');
  assert.equal(registry.commands.OZNICE, 'dataAttIn');
  for (const a of ['dataGrid', 'dataAttOut', 'dataAttIn']) assert.equal(typeof registry.actions[a], 'function');
  assert.ok(registry.menu.some((m) => m.kbd === 'VERITABLO'));
  assert.ok(registry.exportItems.some((m) => m.kbd === 'OZNDISA'));
});

test('nesne düzenlemesi getApi().applyOps ile tek geri alma adımı', () => {
  const { doc } = setup();
  const src = buildSource('entities', { type: 'CIRCLE' });
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  m.setCell(0, m.colIndex('qp:d'), '10');
  const r = applyChanges(src, m);
  assert.equal(r.ok, true, r.message);
  assert.equal(doc.undoStack.length, 1);
  assert.equal(doc.undoStack[0].label, 'VERITABLO: Nesneler — Daire');
  const c = [...doc.items.values()].find((it) => it.e.type === 'CIRCLE').e;
  assert.equal(c.radius, 5);
  doc.undo();
  assert.equal([...doc.items.values()].find((it) => it.e.type === 'CIRCLE').e.radius, 2);
  assert.deepEqual(applyChanges(src, new GridModel({ columns: src.columns, rows: src.rows })).message, 'Uygulanacak değişiklik yok');
});

test('pano devreleri: proje verisi değişir, geri al / yinele kancasıyla döner, proje kaydedilir', () => {
  const { doc, project, saves } = setup();
  const src = buildSource('circuits', {});
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  m.setCell(0, m.colIndex('P'), '2');
  m.setCell(1, m.colIndex('desc'), 'Priz salon');
  const r = applyChanges(src, m);
  assert.equal(r.ok, true, r.message);
  assert.equal(project.list[0].circuits[0].P, 2);
  assert.equal(doc.undoStack.length, 1);
  assert.ok(saves() >= 1);
  doc.undo();
  assert.equal(project.list[0].circuits[0].P, 0.8);
  assert.equal(project.list[0].circuits[1].desc, 'Priz');
  doc.redo();
  assert.equal(project.list[0].circuits[1].desc, 'Priz salon');
  // yinelenen devre no reddedilir, proje değişmez
  const m2 = new GridModel({ columns: src.columns, rows: buildSource('circuits', {}).rows });
  m2.setCell(0, m2.colIndex('no'), '2');
  const bad = applyChanges(buildSource('circuits', {}), m2);
  assert.equal(bad.ok, false);
  assert.match(bad.message, /yineleniyor/);
  assert.equal(project.list[0].circuits[0].no, '1');
});

test('katalog: kullanıcı kaydı düzenlenir, geri alınır', () => {
  const { doc } = setup();
  CAT.store.put('user', { id: 'user-test-dg', kind: 'CABLE', description: 'Deneme kablo', electrical: { S_mm2: 1.5, mat: 'Cu' }, source: { type: 'user' } });
  const src = buildSource('catalog', { kind: 'CABLE' });
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  const vr = m.view.findIndex((i) => m.rows[i].key === 'user-test-dg');
  m.setCell(vr, m.colIndex('description'), 'Deneme kablo 2');
  const r = applyChanges(src, m);
  assert.equal(r.ok, true, r.message);
  assert.equal(CAT.store.get('user-test-dg').description, 'Deneme kablo 2');
  doc.undo();
  assert.equal(CAT.store.get('user-test-dg').description, 'Deneme kablo');
  CAT.store.remove('user', 'user-test-dg');
});

test('içe aktarma farkı: üst veri sayfasından kaynak ve parametreler; profil ve proje durumu', () => {
  setup();
  const src = buildSource('attributes', { block: '*' });
  const prof = allProfiles().get('oznitelik');
  const bytes = exportWorkbook(src, prof);
  const wb = readTable('x.xlsx', bytes);
  const rows = pickSheet(wb.sheets, prof).rows;
  rows[1][rows[0].indexOf('DEVRE')] = 'TP5-5';
  // değiştirilmiş kitabı yeniden yaz (sayfa + üst veri) ve dosya olarak içe aktar
  const meta = wb.sheets.find((s) => s.name === '_VoltCAD');
  const file = { name: 'x.xlsx', data: exportWorkbookRows([{ name: 'Öznitelikler', rows }, meta]) };
  const res = importDiff(file, { kind: 'circuits' });
  assert.equal(res.source.kind, 'attributes', 'üst veri kaynağı kazanır');
  assert.deepEqual(res.diff.edits.map((e) => e.value), ['TP5-5']);
  const st = state();
  assert.equal(typeof st.layout, 'object');
  assert.equal(st.last.kind, 'attributes');
});

function exportWorkbookRows(sheets) { return writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows }))); }
