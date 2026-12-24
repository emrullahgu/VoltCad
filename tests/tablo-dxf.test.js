// r5/tablo — ACAD_TABLE / TABLESTYLE okuma, değişmeyen tablonun aynen kalması, taşınan tablonun kendi kaydıyla yazılması,
// düzenlenen ve yeni tablonun blok + XDATA olarak gidiş dönüşü; belge kancaları, tutamaç, çizgilerden tablo kurma.
// Fikstür elle kurulmuş R2004 kaydıdır; samples/example_2000.dxf'teki tablo gerçek AutoCAD çıktısıdır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import { saveReport } from '../src/lossreport.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import { toTable, applyTableStyles, dragTable } from '../src/table/hooks.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/vcad2.js';
import { newTable, setText, cellAt, cellPlain, mergeCells, setBorders, setFormat, edgeStyle, styleTable, defaultTableStyle } from '../src/table/model.js';
import { tableInsert, refreshTable, tableWidth, tableEntities, styleFor } from '../src/table/geom.js';
import { acExprFormula } from '../src/table/scan.js';
import { findInDoc, buildReplacePatch, applyTextPatch } from '../src/text/findreplace.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function open(txt, name = 't.dxf') {
  const b = Buffer.from(txt, 'latin1');
  const doc = new CadDocument();
  doc.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), name);
  return doc;
}
const tables = (doc) => [...doc.items.values()].filter((it) => it.e._tbl || it.e.type === 'ACAD_TABLE');
const txt = (T, r, c) => cellPlain(cellAt(T, r, c));
const G = (...a) => a.map(([c, v]) => `${c}\n${v}`).join('\n') + '\n';

/** VoltCAD'in yazdığı R2004 dosyasına *T1 bloklu ACAD_TABLE ve TABLESTYLE ekler */
function fixture() {
  const d0 = new CadDocument();
  d0.blocks.set('*T1', { name: '*T1', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 40, y: 0, z: 0 } }, { type: 'MTEXT', layer: '0', text: 'Toplam', textHeight: 3, attachmentPoint: 5, insertionPoint: { x: 10, y: -5, z: 0 }, rectWidth: 18 }] });
  d0.addEntities('x', [{ type: 'INSERT', layer: '0', name: '*T1', insertionPoint: { x: 100, y: 200, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
  let s = writeDxf2004(d0, {});
  s = (typeof s === 'string' ? s : s.text).replace(/\r\n/g, '\n');
  const S = parseSource(s), ins = S.recs.find((r) => r.type === 'INSERT' && r.sec === 'ENTITIES'), br = S.recs.find((r) => r.type === 'BLOCK_RECORD' && S.vl.slice(r.s, r.e).includes('*T1'));
  const cell = (t, x = []) => [[171, 1], [172, 0], [173, 0], [174, 0], [175, 1], [176, 1], [177, 0], [178, 0], [145, '0.0'], [344, 0], [1, t], ...x];
  const rec = G([0, 'ACAD_TABLE'], [5, ins.h], [102, '{ACAD_XDICTIONARY'], [360, 'F01'], [102, '}'], [330, ins.own], [100, 'AcDbEntity'], [8, 0], [100, 'AcDbBlockReference'], [2, '*T1'], [10, '100.0'], [20, '200.0'], [30, '0.0'],
    [100, 'AcDbTable'], [342, 'F10'], [343, br.h], [11, '1.0'], [21, '0.0'], [31, '0.0'], [90, 22], [91, 3], [92, 2], [93, 0], [94, 0], [95, 0], [96, 0], [141, '10.0'], [141, '8.0'], [141, '8.0'], [142, '20.0'], [142, '20.0'],
    [171, 1], [172, 0], [173, 0], [174, 0], [175, 2], [176, 1], [177, 0], [178, 0], [145, '0.0'], [344, 0], [1, 'Pano listesi'], ...cell(''), ...cell('Ad'), ...cell('kW', [[170, 6], [64, 1]]), ...cell('Toplam'), ...cell('12,5', [[140, '3.5'], [283, 1], [63, 2], [279, 50], [69, 3], [289, 1]]));
  const L = s.split('\n');
  L.splice(ins.s * 2, (ins.e - ins.s) * 2, ...rec.trimEnd().split('\n'));
  s = L.join('\n');
  const grp = (h, al) => [[7, 'Standard'], [140, h], [170, al], [62, 0], [63, 7], [283, 0], ...[274, 275, 276, 277, 278, 279].map((c) => [c, -2]), ...[284, 285, 286, 287, 288, 289].map((c) => [c, 1]), ...[64, 65, 66, 67, 68, 69].map((c) => [c, 0])];
  const objs = G([0, 'TABLESTYLE'], [5, 'F10'], [330, '15'], [100, 'AcDbTableStyle'], [3, 'Deneme'], [70, 0], [71, 0], [40, '1.0'], [41, '1.0'], [280, 0], [281, 0], ...grp('3.0', 2), ...grp('5.0', 5), ...grp('3.0', 5),
    [0, 'DICTIONARY'], [5, 'F01'], [330, ins.h], [100, 'AcDbDictionary'], [280, 1], [281, 1], [3, 'ACAD_XREC_ROUNDTRIP'], [360, 'F02'], [0, 'XRECORD'], [5, 'F02'], [330, 'F01'], [100, 'AcDbXrecord'], [280, 1], [1, 'eski']);
  const i = s.lastIndexOf('0\nENDSEC'); // OBJECTS sonu
  s = s.slice(0, i).replace(/ $/, '') + objs + s.slice(i);
  const dic = /(\n\s*5\n15\n[\s\S]*?281\n\s*\d+\n)/.exec(s);
  s = s.slice(0, dic.index) + dic[1] + G([3, 'Pano stili'], [350, 'F10']) + s.slice(dic.index + dic[1].length);
  return s.replace(/\n/g, '\r\n');
}
const FX = fixture();
const rec = (s, type) => { const S = parseSource(s); return S.recs.filter((r) => r.type === type && r.sec !== 'CLASSES').map((r) => { const o = []; for (let k = r.s; k < r.e; k++) o.push(`${S.code[k]}=${S.vl[k].trim()}`); return o; }); };
const save = (doc) => { const r = writeDxf2004(doc, { patch: true }); return typeof r === 'string' ? r : r.text; };

test('ACAD_TABLE okunur: model, stil, birleşim, biçim; çizimde görünür', () => {
  const doc = open(FX), [it] = tables(doc);
  assert.equal(it.e.type, 'INSERT'); assert.equal(it.e.name, '*T1');
  const T = it.e._tbl;
  assert.deepEqual([T.rows, T.cols], [[10, 8, 8], [20, 20]]); assert.equal(T.style, 'Pano stili');
  assert.deepEqual(cellAt(T, 0, 0).ms, [1, 2]); assert.equal(txt(T, 2, 1), '12,5');
  assert.deepEqual([cellAt(T, 2, 1).h, cellAt(T, 2, 1).bg, cellAt(T, 2, 1).b.t], [3.5, 2, { v: 1, w: 50, c: 3 }]);
  assert.equal(cellAt(T, 1, 1).al, 6);
  const S = doc.tableStyles.tbl['Pano stili']; assert.equal(S.title.h, 5); assert.equal(S.hm, 1); assert.equal(S.desc, 'Deneme');
  assert.ok(it.bbox && it.bbox[0] >= 100, 'grafik bloğu çizilir');
});

test('dokunulmayan tablo kaynaktaki kaydıyla kalır', () => {
  const doc = open(FX), line = [...doc.items.values()].find((x) => x.e.type === 'LINE');
  doc.modifyIds('x', [line.id], (e) => { e.endPoint.x = 50; });
  const out = save(doc);
  assert.deepEqual(rec(out, 'ACAD_TABLE'), rec(FX, 'ACAD_TABLE')); assert.deepEqual(rec(out, 'TABLESTYLE'), rec(FX, 'TABLESTYLE'));
  assert.equal(saveReport(doc, { patch: true }).converted.ACAD_TABLE, undefined);
});

test('taşınan ve döndürülen tablo ACAD_TABLE kalır: yalnız konum ve yön değişir', () => {
  const doc = open(FX), [it] = tables(doc);
  doc.modifyIds('taşı', [it.id], (e) => { e.insertionPoint.x += 5; e.rotation = Math.PI / 2; });
  const out = save(doc), [a] = rec(out, 'ACAD_TABLE'), [b] = rec(FX, 'ACAD_TABLE');
  assert.ok(a, 'ACAD_TABLE yazıldı');
  const val = (r, c) => r.find((x) => x.startsWith(c + '='))?.split('=')[1];
  assert.equal(+val(a, 10), 105); assert.ok(Math.abs(+val(a, 21) - 1) < 1e-12);
  assert.equal(val(a, 5), val(b, 5)); assert.equal(val(a, 342), val(b, 342)); assert.equal(val(a, 343), val(b, 343));
  assert.ok(a.includes('360=F01'), 'uzantı sözlüğü korunur');
  const cut = (r) => r.slice(r.findIndex((x) => x.startsWith('90=')), r.findIndex((x) => x.startsWith('1001=')) < 0 ? undefined : r.findIndex((x) => x.startsWith('1001=')));
  assert.deepEqual(cut(a), cut(b));
  const d2 = open(out), [t2] = tables(d2); assert.equal(t2.e.insertionPoint.x, 105); assert.equal(txt(t2.e._tbl, 1, 0), 'Ad');
});

test('düzenlenen tablo: blok + XDATA, eski içerik sözlüğü kalmaz, rapora girer, yeniden açılınca tablodur', () => {
  const doc = open(FX), [it] = tables(doc);
  doc.modifyIds('düzenle', [it.id], (e) => { setText(e._tbl, 1, 0, 'Şalter'); setText(e._tbl, 2, 1, '=2*3'); });
  assert.match(doc.items.get(it.id).e.name, /^\*U\d+$/);
  assert.equal(saveReport(doc, { patch: true }).converted.ACAD_TABLE, 1);
  const out = save(doc);
  assert.equal(rec(out, 'ACAD_TABLE').length, 0); assert.ok(!/ACAD_XREC_ROUNDTRIP/.test(out)); assert.ok(!/^F0[12]\r?$/m.test(out), 'sözlük ve kaydı da silinir');
  const d2 = open(out), [t2] = tables(d2);
  assert.equal(txt(t2.e._tbl, 1, 0), 'Şalter'); assert.equal(cellAt(t2.e._tbl, 2, 1).f, '=2*3'); assert.equal(txt(t2.e._tbl, 2, 1), '6');
  assert.equal(t2.e._tbl.style, 'Pano stili');
});

test('yeni tablo DXF gidiş dönüşü: model, stil ve Türkçe metin; büyük tablo sıkıştırılır', () => {
  const doc = new CadDocument();
  const st = structuredClone(styleTable(doc)); st.tbl['Özel'] = { ...defaultTableStyle('Özel'), hm: 2 };
  applyTableStyles(doc, st, 's');
  const T = newTable({ rows: 60, cols: 6, style: 'Özel', st: st.tbl['Özel'] });
  for (let r = 2; r < 60; r++) for (let c = 0; c < 6; c++) setText(T, r, c, c === 5 ? `=SUM(A${r + 1}:E${r + 1})` : c === 0 ? 'Şöntör ' + r : String(r * c));
  mergeCells(T, { r1: 5, c1: 0, r2: 6, c2: 0 });
  const [id] = doc.addEntities('t', [tableInsert(doc, T, [3, 4])]);
  const w = writeDxf2004(doc, {}), out = typeof w === 'string' ? w : w.text;
  const S = parseSource(out); for (let k = 0; k < S.code.length; k++) if (S.code[k] >= 1000 && S.code[k] < 1010) assert.ok(S.vl[k].length <= 255);
  const d2 = open(out), [t2] = tables(d2);
  assert.ok(t2, 'tablo geri geldi');
  assert.deepEqual(t2.e._tbl, doc.items.get(id).e._tbl); assert.equal(d2.tableStyles.tbl['Özel'].hm, 2);
});

test('belge: düzenle, geri al, yinele, kopyala, .vcad', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 2 });
  const [id] = doc.addEntities('t', [tableInsert(doc, T, [0, 0])]), n0 = doc.items.get(id).e.name;
  doc.modifyIds('d', [id], (e) => setText(e._tbl, 1, 0, 'ABC'));
  const n1 = doc.items.get(id).e.name; assert.notEqual(n1, n0); assert.ok(!doc.blocks.has(n0), 'eski blok temizlendi');
  doc.undo(); assert.equal(doc.items.get(id).e.name, n0); assert.ok(doc.blocks.has(n0)); assert.ok(doc.items.get(id).prims.length > 3);
  doc.redo(); assert.ok(doc.blocks.has(n1));
  doc.addEntities('k', [{ ...structuredClone(doc.items.get(id).e), uid: undefined }]);
  doc.modifyIds('d', [id], (e) => setText(e._tbl, 1, 0, 'X')); assert.ok(doc.blocks.has(n1), 'kopyanın bloğu durur');
  const d2 = new CadDocument(); d2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'a'); assert.equal(tables(d2).length, 2);
});

test('stil değişince tablolar yenilenir; geri alınır; ad değişikliği izlenir', () => {
  const doc = new CadDocument(), [id] = doc.addEntities('t', [tableInsert(doc, newTable({ rows: 3, cols: 2 }), [0, 0])]);
  const h0 = doc.items.get(id).e._tbl.rows[2], s = structuredClone(styleTable(doc)); s.tbl.Standard.data.h = 20;
  applyTableStyles(doc, s, 's'); assert.ok(doc.items.get(id).e._tbl.rows[2] > h0);
  doc.undo(); assert.equal(styleTable(doc).tbl.Standard.data.h, 4.5); assert.equal(doc.items.get(id).e._tbl.rows[2], h0);
  const q = structuredClone(styleTable(doc)); q.tbl.Yeni = { ...q.tbl.Standard, name: 'Yeni' }; delete q.tbl.Standard; q.cur = 'Yeni';
  applyTableStyles(doc, q, 's', new Map([['Standard', 'Yeni']])); assert.equal(doc.items.get(id).e._tbl.style, 'Yeni');
});

test('tutamaç: sütun, tablo genişliği ve satır; en küçük değerler', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 3, colW: 30 });
  assert.ok(dragTable(doc, T, 'tc1', 5)); assert.deepEqual(T.cols, [35, 25, 30]);
  assert.ok(dragTable(doc, T, 'tc1', 5, true)); assert.equal(tableWidth(T), 95);
  assert.equal(dragTable(doc, T, 'tc1', -39), false);
  dragTable(doc, T, 'tr2', -50); assert.ok(T.rows[1] >= 9 - 1e-9); dragTable(doc, T, 'tr2', 6); assert.ok(Math.abs(T.rows[1] - 15) < 1e-9);
});

test('çizgilerden tablo: eski TABLO bloğu ve kendi çizimi geri tanınır; ızgara dışı çizim tanınmaz', () => {
  const doc = new CadDocument(), T = newTable({ rows: 5, cols: 3 });
  setText(T, 0, 0, 'Başlık'); setText(T, 1, 1, 'kW'); setText(T, 2, 0, 'a'); setText(T, 3, 0, 'b'); mergeCells(T, { r1: 3, c1: 1, r2: 4, c2: 2 }); setBorders(T, { r1: 2, c1: 0, r2: 2, c2: 0 }, 'bottom', { w: 50, c: 1 }); setFormat(T, { r1: 2, c1: 0, r2: 2, c2: 0 }, { bg: 3 });
  const e = tableInsert(doc, T, [7, 9]); delete e._tbl; e.rotation = 0.3;
  const x = toTable(doc, e);
  assert.ok(x); assert.deepEqual(x._tbl.rows.map((v) => +v.toFixed(6)), T.rows.map((v) => +v.toFixed(6)));
  assert.deepEqual(cellAt(x._tbl, 0, 0).ms, [1, 3]); assert.deepEqual(cellAt(x._tbl, 3, 1).ms, [2, 2]); assert.equal(txt(x._tbl, 2, 0), 'a'); assert.equal(cellAt(x._tbl, 2, 0).bg, 3); assert.deepEqual(edgeStyle(x._tbl, defaultTableStyle(), 2, 0, 'b'), { v: 1, w: 50, c: 1 });
  assert.ok(Math.abs(x.insertionPoint.x - 7) < 1e-9);
  const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
  const t = (s, a, b) => ({ type: 'TEXT', layer: '0', text: s, textHeight: 2.5, startPoint: { x: a, y: b }, endPoint: { x: a, y: b }, halign: 0, valign: 2 });
  doc.blocks.set('TABLO_1', { name: 'TABLO_1', basePoint: { x: 0, y: 0 }, entities: [L(0, 0, 40, 0), L(0, -5, 40, -5), L(0, -10, 40, -10), L(0, 0, 0, -10), L(20, 0, 20, -10), L(40, 0, 40, -10), L(0, -4.7, 40, -4.7), t('A', 1.25, -2.5), t('B', 21.25, -7.5)] });
  const o = toTable(doc, { type: 'INSERT', name: 'TABLO_1', insertionPoint: { x: 1, y: 1, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  assert.equal(o._tbl.rows.length, 2); assert.equal(txt(o._tbl, 1, 1), 'B'); assert.equal(txt(o._tbl, 0, 0), 'A');
  doc.blocks.get('TABLO_1').entities.push(L(0, 0, 40, -10));
  assert.equal(toTable(doc, { type: 'INSERT', name: 'TABLO_1', insertionPoint: { x: 1, y: 1, z: 0 } }), null);
});

test('bul / değiştir hücre metnini değiştirir, bloğu yeniler, formül sonucuna dokunmaz', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 2, nt: 1, nh: 1 });
  setText(T, 0, 0, 'Motor 5'); setText(T, 1, 0, '=5'); refreshTable(doc, { _tbl: T });
  const [id] = doc.addEntities('t', [tableInsert(doc, T, [0, 0])]), m = findInDoc(doc, '5');
  assert.equal(m.length, 1); assert.equal(m[0].entry.label, 'A1');
  applyTextPatch(doc, buildReplacePatch(doc, m, '7', { query: '5' }), 'r');
  const e = doc.items.get(id).e; assert.equal(txt(e._tbl, 0, 0), 'Motor 7'); assert.ok(doc.blocks.get(e.name).entities.some((x) => x.text === 'Motor 7'));
});

test('AcExpr alan ifadesi', () => {
  assert.equal(acExprFormula('\\AcExpr (Sum(A1:A3)) \\f "%lu2%pr2"'), '=Sum(A1:A3)'); assert.equal(acExprFormula('\\AcVar Date'), null);
});

const audit = (s) => {
  const S = parseSource(s), defs = new Set(), dup = [], dangling = []; let max = 0;
  for (const r of S.recs) if (r.h) { if (defs.has(r.h)) dup.push(r.h); defs.add(r.h); max = Math.max(max, parseInt(r.h, 16)); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) { const c = S.code[k]; if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = S.vl[k].trim().replace(/^0+/, '').toUpperCase(); if (h && !defs.has(h)) dangling.push(r.type + ':' + c + ':' + h); } }
  return { dup, dangling, seed: S.handseed > max, tables: S.recs.filter((r) => r.type === 'ACAD_TABLE').length };
};
test('gerçek AutoCAD tablosu: model, çizim *T bloğuyla aynı; taşı, kopyala, düzenle denetimi', () => {
  const doc = open(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1')), [it] = tables(doc), T = it.e._tbl, ok = (n) => ({ dup: [], dangling: [], seed: true, tables: n });
  assert.deepEqual([T.rows.length, T.cols.length, T.rows[0], T.rows[1]], [20, 9, 11, 9]); assert.deepEqual(cellAt(T, 0, 0).ms, [1, 9]);
  const A = doc.blocks.get(it.e.name).entities, B = tableEntities(doc, T, styleFor(doc, T)), len = (L) => L.filter((e) => e.type === 'LINE').reduce((s, e) => s + Math.hypot(e.startPoint.x - e.endPoint.x, e.startPoint.y - e.endPoint.y), 0);
  const mt = (L) => L.filter((e) => e.type === 'MTEXT').map((e) => [e.text, e.textHeight, e.attachmentPoint, +e.insertionPoint.x.toFixed(6), +e.insertionPoint.y.toFixed(6), +e.rectWidth.toFixed(6)]);
  assert.ok(Math.abs(len(A) - len(B)) < 1e-6); assert.deepEqual(mt(B), mt(A));
  doc.modifyIds('m', [it.id], (e) => { e.insertionPoint.x += 10; }); assert.deepEqual(audit(save(doc)), ok(1));
  const c = structuredClone(doc.items.get(it.id).e); delete c.uid; c.insertionPoint.y -= 500; doc.addEntities('c', [c]);
  let out = save(doc); assert.deepEqual(audit(out), ok(1)); assert.equal(tables(open(out)).length, 2);
  doc.modifyIds('e', [it.id], (e) => setText(e._tbl, 3, 1, '=1+1')); out = save(doc); assert.deepEqual(audit(out), ok(0));
  const L = tables(open(out)); assert.equal(L.length, 2); assert.ok(L.some((x) => txt(x.e._tbl, 3, 1) === '2'));
  assert.deepEqual(audit((() => { const r = writeDxf2004(doc, { patch: false }); return r.text ?? r; })()), ok(0));
});

test('başka program blok yazısını değiştirdiyse XDATA modeli kullanılmaz', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 2 }); setText(T, 1, 0, 'ESKI'); doc.addEntities('t', [tableInsert(doc, T, [0, 0])]);
  const w = writeDxf2004(doc, {}), d2 = open((w.text ?? w).replace(/\nESKI(\r?\n)/, '\nYENI$1')), e = [...d2.items.values()][0].e;
  assert.ok(!e._tbl); assert.equal(txt(toTable(d2, e)._tbl, 1, 0), 'YENI', 'çizimden yeniden kurulur');
});

test('dosyanın kendi TABLESTYLE\'ı değiştirilince DXF gidiş dönüşünde eski hale dönmez; rapora girer', () => {
  const doc = open(FX);
  assert.equal(saveReport(doc, { patch: true }).converted.TABLESTYLE, undefined, 'dokunulmayan stil rapora girmez');
  const s = structuredClone(styleTable(doc)); s.tbl['Pano stili'].data.h = 7; s.tbl.Bos = { ...defaultTableStyle('Bos'), hm: 9 };
  applyTableStyles(doc, s, 's');
  const r = saveReport(doc, { patch: true }); assert.equal(r.converted.TABLESTYLE, 1); assert.equal(r.lost.TABLESTYLE, 1, 'kullanılmayan yeni stil DXF\'e yazılmaz');
  const d2 = open(save(doc)); assert.equal(d2.tableStyles.tbl['Pano stili'].data.h, 7);
  assert.equal(open(save(d2)).tableStyles.tbl['Pano stili'].data.h, 7, 'ikinci kayıtta da kalır');
  // değiştirilmeyen stil: başka programın TABLESTYLE'da yaptığı değişiklik geçerlidir
  const d3 = open(FX), [it] = tables(d3); d3.modifyIds('d', [it.id], (e) => setText(e._tbl, 1, 0, 'Q'));
  const out = save(d3).replace(/(AcDbTableStyle[\s\S]*?\r?\n140\r?\n)3\.0/, '$18.0'); assert.equal(open(out).tableStyles.tbl['Pano stili'].data.h, 8);
  const d4 = new CadDocument(); d4.addEntities('t', [tableInsert(d4, newTable({ rows: 3, cols: 2 }), [0, 0])]); assert.equal(saveReport(d4).converted.TABLESTYLE, undefined);
});
