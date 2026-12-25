// VERITABLO kaynakları (src/datagrid.js) ve XLSX/TSV profilleri (src/xlsprofile.js): nesne / öznitelik / devre / katalog
// düzenlemelerinin tek geri alma adımı olarak uygulanması, ATTOUT/ATTIN benzeri gidiş-dönüş.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { applyOps, entityByUid } from '../src/ops.js';
import { GridModel } from '../src/ui/grid.js';
import {
  entitySource, entityTypes, attributeSource, attributeBlocks, entityOps, circuitSource, circuitPlan, applyCircuitPatches,
  catalogSource, catalogPlan, reportSource, tableSource, attribMap, MISSING,
} from '../src/datagrid.js';
import {
  BUILTIN_PROFILES, normalizeProfile, exportSheet, exportWorkbook, exportTsv, exportCsv, readTable, readMeta, pickSheet,
  mapHeaders, diffTable, diffSummary, profileColumns, META_SHEET,
} from '../src/xlsprofile.js';
import { examplePanel } from '../src/panel.js';
import { CatalogStore } from '../src/catalog.js';
import { parseVform, buildReport } from '../src/reports.js';

const attrib = (tag, text, x = 0, y = 0) => ({ type: 'ATTRIB', layer: '0', tag, text, startPoint: { x, y, z: 0 }, textHeight: 2.5, rotation: 0 });
const insert = (name, x, attrs) => ({ type: 'INSERT', layer: 'SEMBOL', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: attrs });
function mkDoc() {
  const doc = new CadDocument();
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'ATTDEF', tag: 'DEVRE', text: '' }, { type: 'ATTDEF', tag: 'GUC', text: '' }, { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 1 }] });
  doc.blocks.set('LAMBA', { name: 'LAMBA', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'ATTDEF', tag: 'DEVRE', text: '' }] });
  doc.addEntities('başlangıç', [
    insert('PRIZ', 0, [attrib('DEVRE', 'TP1-1'), attrib('GUC', '300')]),
    insert('PRIZ', 10, [attrib('DEVRE', 'TP1-2'), { ...attrib('GUC', ''), text: { text: '600' } }]),
    insert('LAMBA', 20, [attrib('DEVRE', 'TP1-3')]),
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 30, y: 40, z: 0 } },
    { type: 'TEXT', layer: 'YAZI', text: 'Salon', startPoint: { x: 1, y: 1, z: 0 }, textHeight: 2.5, rotation: 0 },
    { type: 'TEXT', layer: 'YAZI', text: 'Mutfak', startPoint: { x: 5, y: 1, z: 0 }, textHeight: 2.5, rotation: 0 },
  ]);
  doc.undoStack.length = 0;
  let h = 0x100;
  for (const id of doc.order) doc.items.get(id).e.handle = (h++).toString(16).toUpperCase();
  return doc;
}
const ents = (doc) => doc.order.map((id) => doc.items.get(id).e);

test('nesne türleri ve tür kaynağı: Hızlı Özellikler alanları sütun olur; düzenleme tek ops adımı', () => {
  const doc = mkDoc();
  assert.deepEqual(entityTypes(doc).map((t) => [t.type, t.count]), [['INSERT', 3], ['TEXT', 2], ['LINE', 1]]);
  const src = entitySource(doc, { type: 'TEXT' });
  assert.equal(src.rows.length, 2);
  const keys = src.columns.map((c) => c.key);
  assert.ok(keys.includes('qp:text') && keys.includes('qp:h') && keys.includes('qp:rot'), keys.join(','));
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  const ci = (k) => m.colIndex(k);
  assert.equal(m.value(0, ci('qp:text')), 'Salon');
  assert.equal(m.setCell(0, ci('qp:h'), '0').ok, false, 'yükseklik > 0 (qprops valid)');
  assert.equal(m.setCell(0, ci('layer'), 'A/B').ok, false, 'geçersiz katman adı');
  m.setCell(0, ci('qp:text'), 'Salon 2');
  m.setCell(1, ci('qp:rot'), '90');
  m.setCell(1, ci('layer'), 'YENI-YAZI');
  m.setCell(0, ci('color'), '1');
  const { ops, errors } = entityOps(src, m.changes());
  assert.deepEqual(errors, []);
  assert.equal(ops.length, 2, 'nesne başına tek mod');
  const r = applyOps(doc, ops, { label: 'VERITABLO' });
  assert.equal(r.ok, true);
  assert.equal(doc.undoStack.length, 1, 'tek geri alma adımı');
  const [t1, t2] = ents(doc).filter((e) => e.type === 'TEXT');
  assert.equal(t1.text, 'Salon 2'); assert.equal(t1.colorIndex, 1);
  assert.ok(Math.abs(t2.rotation - Math.PI / 2) < 1e-12);
  assert.equal(t2.layer, 'YENI-YAZI');
  assert.ok(doc.layers.has('YENI-YAZI'), 'eksik katman aynı adımda oluşur');
  doc.undo();
  assert.equal(ents(doc).find((e) => e.type === 'TEXT').text, 'Salon');
  assert.equal(ents(doc).filter((e) => e.type === 'TEXT')[1].rotation, 0);
});

test('karma tür kaynağı: ortak sütunlar + uzunluk/alan (salt okunur); seçimle sınırlama', () => {
  const doc = mkDoc();
  const all = entitySource(doc, { type: '*' });
  assert.equal(all.rows.length, 6);
  const line = all.rows.find((r) => r.e.type === 'LINE');
  assert.equal(all.columns.find((c) => c.key === 'len').get(line), 50);
  const uid = line.uid;
  const one = entitySource(doc, { type: '*', uids: [uid] });
  assert.equal(one.rows.length, 1);
  const lines = entitySource(doc, { type: 'LINE' });
  const m = new GridModel({ columns: lines.columns, rows: lines.rows });
  m.setCell(0, m.colIndex('qp:len'), '100');
  const { ops } = entityOps(lines, m.changes());
  applyOps(doc, ops);
  const e = entityByUid(doc, uid);
  assert.ok(Math.abs(e.endPoint.x - 60) < 1e-9 && Math.abs(e.endPoint.y - 80) < 1e-9, 'doğrultu korunarak boy');
});

test('öznitelik kaynağı: ATTDEF sırası, eksik etiket "<>" ve salt okunur, nesne biçimli metin korunur', () => {
  const doc = mkDoc();
  assert.deepEqual(attributeBlocks(doc), [{ name: 'LAMBA', count: 1 }, { name: 'PRIZ', count: 2 }]);
  const src = attributeSource(doc);
  assert.deepEqual(src.tags, ['DEVRE', 'GUC']);
  assert.deepEqual(src.columns.slice(0, 4).map((c) => c.xh), ['HANDLE', 'BLOCKNAME', 'UID', 'LAYER']);
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  const G = m.colIndex('tag:GUC'), D = m.colIndex('tag:DEVRE');
  assert.equal(m.value(1, G), '600', 'nesne biçimli metin okunur');
  assert.equal(m.value(2, G), MISSING);
  assert.equal(m.isReadOnly(2, G), true);
  assert.equal(m.setCell(2, G, '100').ok, false);
  // sütun yapıştırma: GUC sütununa 3 satır (lamba atlanır)
  m.select(0, G); m.select(2, G, { extend: true });
  const r = m.paste('1000\r\n2000\r\n3000\r\n');
  assert.equal(r.applied, 2); assert.equal(r.skipped, 1);
  m.setCell(2, D, 'TP2-1');
  const { ops, errors } = entityOps(src, m.changes());
  assert.deepEqual(errors, []);
  applyOps(doc, ops, { label: 'VERITABLO' });
  const ins = ents(doc).filter((e) => e.type === 'INSERT');
  assert.equal(attribMap(ins[0]).get('GUC').text, '1000');
  assert.deepEqual(ins[1].attribs[1].text, { text: '2000' }, 'nesne biçimi korunur');
  assert.equal(attribMap(ins[2]).get('DEVRE').text, 'TP2-1');
  assert.equal(ins[2].attribs.length, 1, 'eksik öznitelik oluşturulmaz');
  assert.equal(doc.undoStack.length, 1);
  // blok süzgeci
  assert.equal(attributeSource(doc, { block: 'LAM*' }).rows.length, 1);
});

test('ATTOUT/ATTIN benzeri XLSX gidiş-dönüş: dışa aktar → Excel\'de düzenle → içe aktar → tek adım', () => {
  const doc = mkDoc();
  const prof = normalizeProfile(BUILTIN_PROFILES.find((p) => p.id === 'oznitelik'));
  const src = attributeSource(doc);
  const bytes = exportWorkbook(src, prof, { date: new Date('2026-12-01T00:00:00Z') });
  const wb = readTable('oznitelik.xlsx', bytes);
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Öznitelikler', META_SHEET]);
  const meta = readMeta(wb.sheets);
  assert.equal(meta.profile, 'oznitelik'); assert.equal(meta.source, 'attributes'); assert.deepEqual(meta.params, { block: '*', uids: null });
  const sheet = pickSheet(wb.sheets, prof);
  assert.deepEqual(sheet.rows[0], ['HANDLE', 'UID', 'BLOCKNAME', 'LAYER', 'DEVRE', 'GUC'], 'eşleme sütunları başta');
  assert.equal(sheet.rows[3][5], MISSING);
  // Excel'de düzenleme: satır sırası değişti, bir satır silindi, bilinmeyen satır ve sütun eklendi, "<>" yazıldı
  const rows = sheet.rows.map((r) => r.slice());
  rows[0].push('NOT');
  rows[1][5] = 450; // sayı olarak (Excel)
  rows[2][4] = 'TP1-9';
  rows[3][5] = MISSING;
  rows.push(['FFFF', 'yok-uid', 'PRIZ', '0', 'X', 'Y', '']);
  [rows[1], rows[2]] = [rows[2], rows[1]];
  rows[3][1] = ''; rows[3][0] = rows[3][0]; // UID boş: tutamaçla eşlenir
  const d = diffTable(attributeSource(doc), rows);
  assert.deepEqual(d.unknownColumns, ['NOT']);
  assert.equal(d.unknownKeys.length, 1);
  assert.equal(d.matched, 3);
  assert.deepEqual(d.edits.map((e) => [e.colKey, e.value]).sort(), [['tag:DEVRE', 'TP1-9'], ['tag:GUC', '450']]);
  assert.match(diffSummary(d), /2 hücre değişecek/);
  // ızgaraya bekleyen düzenleme olarak yüklenir, sonra uygulanır
  const s2 = attributeSource(doc);
  const m = new GridModel({ columns: s2.columns, rows: s2.rows });
  const res = m.applyBatch(d.edits.map((e) => ({ key: e.key, colKey: e.colKey, value: e.value })), 'İçe aktar');
  assert.equal(res.applied, 2);
  const { ops } = entityOps(s2, m.changes());
  applyOps(doc, ops, { label: 'VERITABLO: içe aktar' });
  const ins = ents(doc).filter((e) => e.type === 'INSERT');
  assert.equal(attribMap(ins[0]).get('GUC').text, '450');
  assert.equal(attribMap(ins[1]).get('DEVRE').text, 'TP1-9');
  assert.equal(doc.undoStack.length, 1);
  // ikinci içe aktarma: değişiklik yok
  assert.equal(diffTable(attributeSource(doc), rows).edits.length, 0);
});

test('sekmeli metin (ATTOUT .txt) ve CSV dışa / içe aktarma; elle hazırlanmış tablo başlık eşlemesi', () => {
  const doc = mkDoc();
  const prof = normalizeProfile({ id: 'ozel', source: 'attributes', columns: ['tag:DEVRE'], sheet: 'X' });
  const src = attributeSource(doc);
  assert.deepEqual(profileColumns(src, prof).map((c) => c.key), ['handle', 'uid', 'tag:DEVRE']);
  const tsv = exportTsv(src, prof);
  assert.equal(tsv.split('\r\n')[0], 'HANDLE\tUID\tDEVRE');
  const edited = tsv.replace('TP1-1', 'TP9-9');
  const t = readTable('attout.txt', edited);
  const d = diffTable(attributeSource(doc), t.sheets[0].rows);
  assert.deepEqual(d.edits.map((e) => e.value), ['TP9-9']);
  const csv = exportCsv(src, prof);
  assert.ok(csv.startsWith('﻿HANDLE;UID;DEVRE'),'UTF-8 BOM + ; ayraç');
  assert.equal(readTable('a.csv', csv.replace('TP1-2', 'TP8-8')).sheets[0].rows[2][2], 'TP8-8');
  // başlıklar küçük harf ve etiketle; yalnız tutamaç eşleme sütunu
  const hm = mapHeaders(src, ['handle', 'Katman', 'devre', '???']);
  assert.deepEqual(hm.map.map((c) => c?.key ?? null), ['handle', 'layer', 'tag:DEVRE', null]);
  assert.deepEqual(hm.unknown, ['???']);
  const d2 = diffTable(attributeSource(doc), [['handle', 'devre'], [ents(doc)[2].handle, 'L-1']]);
  assert.deepEqual(d2.edits.map((e) => e.value), ['L-1']);
  // eşleme sütunu yoksa hata
  const d3 = diffTable(attributeSource(doc), [['DEVRE'], ['x']]);
  assert.equal(d3.missingMatch, true);
  assert.match(d3.errors[0].message, /Eşleme sütunu yok/);
  // salt okunur kaynak
  assert.equal(diffTable({ editable: false }, [['a']]).errors.length, 1);
  assert.throws(() => normalizeProfile({ id: 'a b', source: 'attributes' }), /kimliği/);
  assert.throws(() => normalizeProfile({ id: 'x', source: 'yok' }), /kaynağı/);
});

test('pano devreleri: hesap sütunları salt okunur, doğrulama, yinelenen no, yamalar ve geri alma', () => {
  const pn = examplePanel();
  const project = { list: [pn, { ...examplePanel(), name: 'TP-2' }] };
  const src = circuitSource(project);
  assert.equal(src.rows.length, 8);
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  const c = (k) => m.colIndex(k);
  assert.ok(m.value(0, c('calc:I')) > 0, 'Ib hesaplandı');
  assert.equal(m.isReadOnly(0, c('calc:I')), true);
  assert.equal(m.setCell(0, c('cos'), '1,2').ok, false, 'cos ≤ 1');
  assert.equal(m.setCell(0, c('phase'), 'L5').ok, false);
  m.setCell(0, c('P'), '1,25');
  m.setCell(0, c('phase'), '3F');
  m.setCell(0, c('rcd'), 'hayır');
  m.setCell(1, c('desc'), 'Priz (salon)');
  m.setCell(4, c('no'), '9');
  const plan = circuitPlan(project, m.changes());
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.patches.length, 3);
  const ref = pn.circuits[0];
  applyCircuitPatches(project, plan.patches, 'after');
  assert.equal(pn.circuits[0], ref, 'devre nesnesi yerinde değişir');
  assert.deepEqual([ref.P, ref.phase, ref.rcd], [1.25, '3F', false]);
  assert.equal(project.list[1].circuits[0].no, '9');
  applyCircuitPatches(project, plan.patches, 'before');
  assert.deepEqual([ref.P, ref.phase, ref.rcd, pn.circuits[1].desc], [0.8, 'L1', true, 'Priz']);
  // yinelenen no
  const m2 = new GridModel({ columns: src.columns, rows: circuitSource(project).rows });
  m2.setCell(0, c('no'), '2');
  const bad = circuitPlan(project, m2.changes());
  assert.match(bad.errors[0].message, /yineleniyor/);
  // devre XLSX gidiş-dönüşü: pano + devre no ile eşleme
  const prof = normalizeProfile(BUILTIN_PROFILES.find((p) => p.id === 'devreler'));
  const sh = exportSheet(circuitSource(project), prof);
  assert.deepEqual(sh.rows[0].slice(0, 3), ['PANO', 'Devre', 'Açıklama']);
  const wb = readTable('d.xlsx', exportWorkbook(circuitSource(project), prof));
  const rows = pickSheet(wb.sheets, prof).rows.map((r) => r.slice());
  const pi = rows[0].indexOf('P [kW]'), ri = rows[0].indexOf('KAK'), ki = rows[0].indexOf('Tür');
  rows[2][pi] = 3.3; rows[3][ri] = 'FALSE'; rows[1][ki] = 'Priz';
  rows[1][rows[0].indexOf('Ib [A]')] = 999; // salt okunur hesap sütunu: yok sayılır
  const d = diffTable(circuitSource(project), rows);
  assert.equal(d.readOnlyChanged, 1);
  assert.deepEqual(d.edits.map((e) => [e.colKey, e.value]), [['kind', 'priz'], ['P', 3.3], ['rcd', false]]);
});

test('katalog kaynağı: jenerik salt okunur, alan yolları, doğrulama, etiketler', () => {
  const st = new CatalogStore();
  st.put('user', { id: 'user-kablo', kind: 'CABLE', description: 'Kablo 3x2,5', electrical: { S_mm2: 2.5, mat: 'Cu' }, source: { type: 'user' } });
  st.put('generic', { id: 'gen-kablo', kind: 'CABLE', description: 'Jenerik kablo', electrical: { S_mm2: 4, mat: 'Cu' }, source: { type: 'generic', ref: 'kurgusal örnek' } });
  const src = catalogSource(st.entries());
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  const c = (k) => m.colIndex(k);
  const ug = m.view.findIndex((i) => m.rows[i].layer === 'user'), gg = m.view.findIndex((i) => m.rows[i].layer === 'generic');
  assert.equal(m.isReadOnly(gg, c('description')), true);
  assert.equal(m.setCell(ug, c('description'), ' ').ok, false);
  m.setCell(ug, c('price'), '12,5');
  m.setCell(ug, c('maker'), 'Örnek Tedarik (kurgusal)');
  m.setCell(ug, c('tags'), 'kablo, nym ,');
  const plan = catalogPlan(src, m.changes());
  assert.deepEqual(plan.errors, []);
  const after = plan.records[0].after;
  assert.deepEqual(after.commercial, { price: 12.5, maker: 'Örnek Tedarik (kurgusal)' });
  assert.deepEqual(after.tags, ['kablo', 'nym']);
  assert.equal(plan.records[0].before.commercial?.price, undefined);
  m.setCell(ug, c('price'), '');
  assert.equal(catalogPlan(src, m.changes()).records[0].after.commercial.price, undefined, 'boş: alan silinir');
});

test('rapor sorgusu ve düz tablo kaynakları salt okunur', () => {
  const form = parseVform(JSON.stringify({ schema: 'voltcad.vform/1', id: 't', name: 'Tablo', source: 'table', columns: [{ field: 'a', title: 'A' }, { field: 'b', title: 'B' }] })).form;
  const rep = buildReport(form, { table: [{ a: 'x', b: 1 }, { a: 'y', b: 2.5 }] });
  const src = reportSource(rep);
  assert.equal(src.editable, false);
  assert.deepEqual(src.columns.map((c) => c.type), ['text', 'num']);
  const m = new GridModel({ columns: src.columns, rows: src.rows });
  assert.equal(m.value(1, 1), 2.5);
  assert.equal(m.setCell(0, 0, 'z').ok, false);
  const ts = tableSource([['Ad', 'Değer'], ['a', 1]]);
  assert.equal(new GridModel({ columns: ts.columns, rows: ts.rows }).value(0, 1), '1');
});
