// r5/tablo incelemesi — bulunan hataların gerileme testleri: uzun formül zinciri, ters aralık, kilitli hücre, '=' ile başlayan metin,
// pano / WBLOCK'ta tablo stili ve birim, aynalama, büyük ve blok içi tablonun DXF gidiş dönüşü, AutoCAD alanının hane sayısı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/vcad2.js';
import '../src/table/hooks.js';
import { newTable, setText, editText, recalc, shiftRefs, parseNumber, fillRange, mergeCells, cellAt, cellPlain, styleTable, defaultTableStyle } from '../src/table/model.js';
import { tableInsert, tableWidth } from '../src/table/geom.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { wblockNative, docFromNative } from '../src/block/wblock.js';
import { purgePreview } from '../src/block/purge.js';
import { acExprPrec, tableObjects } from '../src/table/scan.js';
import { styleFor } from '../src/table/geom.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function open(data, name = 't.dxf') {
  const b = typeof data === 'string' ? Buffer.from(data, 'latin1') : Buffer.from(data), doc = new CadDocument();
  doc.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), name);
  return doc;
}
const save = (doc, o = {}) => { const r = writeDxf2004(doc, o); return r.text ?? r; };
const tables = (doc) => [...doc.items.values()].filter((it) => it.e._tbl);
const txt = (T, r, c) => cellPlain(cellAt(T, r, c));
const data = (rows, cols = 2) => newTable({ rows, cols, nt: 1, nh: 1 });

test('uzun formül zinciri hesaplanır (yığın taşmaz), uzun döngü hata verir', () => {
  const T = data(4000, 1); for (let r = 0; r < 3999; r++) setText(T, r, 0, `=A${r + 2}+1`); setText(T, 3999, 0, '1'); recalc(T);
  assert.equal(txt(T, 0, 0), '4000'); assert.equal(txt(T, 3000, 0), '1000');
  const D = data(350, 1); for (let r = 0; r < 350; r++) setText(D, r, 0, `=A${((r + 1) % 350) + 1}`); recalc(D);
  assert.ok(D.cells.every((q) => q[0].t === '####'));
});

test('ters yazılmış aralık (A5:A1) satır / sütun değişince bozulmaz', () => {
  assert.equal(shiftRefs('=SUM(A5:A1)', 'r', 10, 1), '=SUM(A5:A1)'); assert.equal(shiftRefs('=SUM(A5:A1)', 'r', 2, 2), '=SUM(A7:A1)');
  assert.equal(shiftRefs('=SUM(A5:A1)', 'r', 4, -1), '=SUM(A4:A1)'); assert.equal(shiftRefs('=SUM(A5:A1)', 'r', 0, -5), '=SUM(#REF!)');
  assert.equal(shiftRefs('=SUM(B1:A5)', 'c', 0, 1), '=SUM(C1:B5)'); assert.equal(shiftRefs('=SUM(A1:A5)', 'r', 0, -2), '=SUM(A1:A3)');
});

test('boşluk yalnız binlik ayırıcıdır: "3 4" toplanmaz', () => {
  assert.equal(parseNumber('3 4'), null); assert.equal(parseNumber('1 250,5'), 1250.5); assert.equal(parseNumber(' - 7 '), -7); assert.equal(parseNumber('12\u00a0000'), 12000);
});

test('"=" ile başlayan düz metin formüle dönmez; doldurma metin biçimini taşır; kilitli hücre birleştirmeyle silinmez', () => {
  const T = data(3); setText(T, 0, 0, "'=abc"); assert.equal(editText(cellAt(T, 0, 0)), "'=abc"); assert.equal(txt(T, 0, 0), '=abc');
  assert.equal(setText(T, 0, 0, editText(cellAt(T, 0, 0))), false, 'yeniden onaylamak değiştirmez');
  T.cells[0][1] = { t: '{\\C1;Kırmızı} yazı' }; fillRange(T, { r1: 0, r2: 1, c1: 0, c2: 1 });
  assert.deepEqual(T.cells[1], [{ t: '=abc' }, { t: '{\\C1;Kırmızı} yazı' }]);
  T.cells[1][1].lk = 1; assert.equal(mergeCells(T, { r1: 0, r2: 1, c1: 0, c2: 1 }), false); assert.equal(txt(T, 1, 1), 'Kırmızı yazı');
});

const panoDoc = () => {
  const d = new CadDocument(); d.units = 4; d.textStyles.set('KALIN', { name: 'Kalin', font: 'arial.ttf', widthFactor: 1 });
  const s = structuredClone(styleTable(d)); s.tbl.Pano = { ...defaultTableStyle('Pano'), hm: 2, title: { ...defaultTableStyle().title, st: 'Kalin' } }; d.tableStyles = s;
  const T = newTable({ rows: 4, cols: 2, style: 'Pano', st: s.tbl.Pano }), S = newTable({ rows: 3, cols: 2 }); setText(T, 1, 0, 'Q'); setText(T, 2, 0, '=2*3'); setText(S, 1, 0, 'std');
  return { d, ids: d.addEntities('t', [tableInsert(d, T, [0, 0]), tableInsert(d, S, [300, 0])]) };
};
test('pano: tablo stili hedefe gelir, geri alınınca gider; metre çiziminde yazı da ölçeklenir', () => {
  const { d, ids } = panoDoc(), clip = decodeClip(encodeClip(buildClip(d, ids)).text);
  for (const [units, f] of [[4, 1], [6, 0.001]]) {
    const q = new CadDocument(); q.units = units; commitPaste(q, planPaste(q, clip), [0, 0], 'y');
    assert.ok(Math.abs(q.tableStyles.tbl.Pano.hm - 2 * f) < 1e-12);
    for (const it of tables(q)) {
      assert.equal(it.e.xScale, 1); assert.ok(Math.abs(tableWidth(it.e._tbl) - 127 * f) < 1e-9);
      assert.ok(Math.abs(q.blocks.get(it.e.name).entities.find((x) => x.type === 'MTEXT').textHeight - 4.5 * f) < 1e-9);
      assert.ok(it.bbox[2] - it.bbox[0] < 128 * f);
    }
    q.undo(); assert.equal(q.tableStyles.tbl.Pano, undefined); q.redo(); assert.ok(q.tableStyles.tbl.Pano); assert.ok(tables(q).every((it) => q.blocks.has(it.e.name)));
  }
  // hedefte aynı adlı başka stil: hedefinki geçerlidir ve hemen görünür
  const h = new CadDocument(), s = structuredClone(styleTable(h)); s.tbl.Pano = { ...defaultTableStyle('Pano'), data: { ...defaultTableStyle().data, h: 9 } }; h.tableStyles = s;
  commitPaste(h, planPaste(h, clip), [0, 0], 'y'); const e = tables(h).find((it) => it.e._tbl.style === 'Pano').e;
  assert.ok(h.blocks.get(e.name).entities.some((x) => x.type === 'MTEXT' && x.textHeight === 9));
});
test('pano: bozuk tablo modeli atılır, blok kalır', () => {
  const { d, ids } = panoDoc(), c = buildClip(d, ids); c.entities[0]._tbl = { rows: [1], cols: [1] }; c.tableStyles = { X: 5, Y: { data: { h: -1 } } };
  const o = decodeClip(encodeClip(c).text); assert.equal(o.entities[0]._tbl, undefined); assert.deepEqual(Object.keys(o.tableStyles), ['Y']); assert.equal(o.tableStyles.Y.data.h, 4.5);
});
test('WBLOCK dosyasında tablo stili vardır; tablo stilinin yazı stili PURGE ile silinmez', () => {
  const { d, ids } = panoDoc(), w = wblockNative(d, { source: 'objects', ids: [ids[0]], base: [0, 0] });
  assert.equal(w.native.docExt.tablestyles.tbl.Pano.hm, 2);
  assert.equal(open(save(docFromNative(w.native))).tableStyles.tbl.Pano.hm, 2);
  assert.ok(!purgePreview(d).purgeable.textStyles.includes('KALIN')); d.tableStyles.tbl.Pano.title.st = 'Standard'; d.deleteIds('s', ids); assert.ok(purgePreview(d).purgeable.textStyles.includes('KALIN'));
});

test('AYNALA: tablo aynalanmış yere geçer, yazı okunur kalır', () => {
  for (const up of [0, 1]) for (const rot of [0, 0.4, Math.PI / 2]) for (const al of [0, 1.1, Math.PI / 2]) {
    const d = new CadDocument(), T = newTable({ rows: 4, cols: 2 }); if (up) T.up = 1;
    const e0 = tableInsert(d, T, [50, 20]); e0.rotation = rot; const [id] = d.addEntities('t', [e0]), c = Math.cos(2 * al), s = Math.sin(2 * al), m = [c, s, s, -c, 3, 4];
    const raw = { id: -1, e: structuredClone(d.items.get(id).e) }; transformEntity(raw.e, m); d._build(raw);
    d.modifyIds('ayna', [id], (e) => transformEntity(e, m));
    const it = d.items.get(id); assert.ok(it.e.xScale > 0 && it.e.yScale > 0 && Math.cos(it.e.rotation) > -1e-9);
    raw.bbox.forEach((v, i) => assert.ok(Math.abs(v - it.bbox[i]) < 1e-6, `${up} ${rot} ${al}`));
  }
});

const big = (n) => { const T = newTable({ rows: n, cols: 8 }); let k = 1; for (let r = 2; r < n; r++) for (let c = 0; c < 8; c++) setText(T, r, c, c === 7 ? `=A${r + 1}*2` : c ? 'K' + (k = (k * 48271) % 2147483647).toString(36) : String(r)); return T; };
test('büyük tablo (400 × 8) DXF ve DWG\'de formülleriyle kalır; aynı bloğu paylaşan kopyalardan biri taşınınca da', () => {
  let d = new CadDocument(); d.addEntities('t', [tableInsert(d, big(400), [0, 0])]);
  const c = structuredClone(tables(d)[0].e); delete c.uid; delete c.handle; c.insertionPoint.y = 9000; d.addEntities('k', [c]);
  const ok = (x, l) => assert.deepEqual(tables(x).map((it) => cellAt(it.e._tbl, 399, 7).f), ['=A400*2', '=A400*2'], l);
  const s = save(d); ok(d = open(s), 'yeni dosya');
  d.modifyIds('m', [tables(d)[0].id], (e) => { e.insertionPoint.x += 1; }); ok(d = open(save(d, { patch: true })), 'yama');
  d.modifyIds('m', [tables(d)[0].id], (e) => setText(e._tbl, 5, 1, 'YENİ')); ok(d = open(save(d, { patch: true })), 'düzenlenmiş'); assert.ok(tables(d).some((it) => txt(it.e._tbl, 5, 1) === 'YENİ'));
  ok(open(writeDwgFromDxf(save(d, DWG_DXF_OPTS), { lib, backend: 'js', dwgType: Dwg_File_Type.DWG }).bytes, 't.dwg'), 'DWG');
  let cur = 0, max = 0; const L = s.split(/\r?\n/); for (let i = 0; i + 1 < L.length; i += 2) if (+L[i] >= 1000) max = Math.max(max, cur += 3 + L[i + 1].length); else cur = 0;
  assert.ok(max < 16000, `nesne başına XDATA ${max}`);
});
test('blok içindeki tablo ve "^" içeren metin DXF\'te modelini korur', () => {
  const d = new CadDocument(), T = newTable({ rows: 3, cols: 2 }); setText(T, 1, 0, 'x^2 ^J'); setText(T, 2, 0, '=2*3');
  const [id] = d.addEntities('t', [tableInsert(d, T, [0, 0])]), e = structuredClone(d.items.get(id).e); d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [e] });
  d.addEntities('b', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 500, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const q = open(save(d)); assert.equal(tables(q).length, 1); assert.equal(q.blocks.get('B').entities[0]._tbl?.cells[2][0].f, '=2*3');
});

test('AutoCAD hücre alanının ondalık hanesi okunur', () => {
  assert.equal(acExprPrec('\\AcExpr (Sum(A1:A3)) \\f "%lu2%pr2"'), 2); assert.equal(acExprPrec('\\AcExpr (A1)'), null);
  const objs = new Map([['A1', [[0, 'FIELD'], [5, 'A1'], [2, '\\AcExpr (Sum(A1:A3)) \\f "%lu2%pr2"']]]]);
  assert.deepEqual(tableObjects(objs, { X: [[344, 'A1']] }), { styles: [], fx: { A1: '=Sum(A1:A3)' }, pr: { A1: 2 } });
});
test('birim farkı tablo ölçüsünü bozmaz: stil boşlukları tek kez ölçeklenir', () => {
  const { d, ids } = panoDoc(), q = new CadDocument(); q.units = 6; commitPaste(q, planPaste(q, buildClip(d, ids)), [0, 0], 'y');
  for (const it of tables(q)) assert.ok(styleFor(q, it.e._tbl).data.h < 0.005);
});
