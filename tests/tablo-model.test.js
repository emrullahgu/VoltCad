// r5/tablo — tablo modeli, formüller ve çizim (src/table/model.js, src/table/geom.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { newTable, setText, mergeCells, unmergeCells, insertRows, insertCols, deleteRows, deleteCols, recalc, cellAt, cellPlain, covered, merges, parseGrid, toCsv, toGrid, pasteGrid, shiftRefs, moveRefs, setBorders, edgeStyle, defaultTableStyle, expandRange, sanitizeTable, parseNumber, fillRange, setFormat, nRows, nCols, formatNumber } from '../src/table/model.js';
import { tableInsert, tableEntities, cellRect, cellAtPoint, tableWidth, tableHeight, refreshTable, healTable, pruneTableBlocks, fitCols, fitRows } from '../src/table/geom.js';
import { CadDocument } from '../src/document.js';

const S = defaultTableStyle();
const txt = (T, r, c) => cellPlain(cellAt(T, r, c));
const R = (r1, c1, r2 = r1, c2 = c1) => ({ r1, c1, r2, c2 });

test('yeni tablo: AutoCAD metrik varsayılanları (11 / 9 / 9 mm satır, birleşik başlık)', () => {
  const T = newTable({ rows: 4, cols: 3 });
  assert.deepEqual(T.rows.map((v) => +v.toFixed(6)), [11, 9, 9, 9]);
  assert.deepEqual(cellAt(T, 0, 0).ms, [1, 3]);
  assert.ok(covered(T, 0, 2));
  assert.equal(tableWidth(T), 63.5 * 3);
});

test('formüller: SUM / TOPLA, dört işlem, zincir, döngü ve hatalı hücre', () => {
  const T = newTable({ rows: 6, cols: 3, nt: 1, nh: 1 });
  [['A', '2', '3'], ['B', '4', '1,5'], ['C', '1.250,50', '2']].forEach((r, i) => r.forEach((s, j) => setText(T, i, j, s)));
  setText(T, 3, 1, '=SUM(B1:B3)'); setText(T, 3, 2, '=TOPLA(C1:C3)'); setText(T, 4, 1, '=B4*2+C4'); setText(T, 4, 0, '=A5'); setText(T, 4, 2, '=B1/0');
  setText(T, 5, 0, '=Average(B1:B2)'); setText(T, 5, 1, '=Count(B1:C3)'); setText(T, 5, 2, '=C5+1');
  recalc(T);
  assert.equal(txt(T, 3, 1), '1256,5'); assert.equal(txt(T, 3, 2), '6,5'); assert.equal(txt(T, 4, 1), '2519,5');
  assert.equal(txt(T, 4, 0), '####'); assert.equal(txt(T, 4, 2), '####'); assert.equal(txt(T, 5, 2), '####');
  assert.equal(txt(T, 5, 0), '3'); assert.equal(txt(T, 5, 1), '6');
  setText(T, 0, 1, '10'); recalc(T);
  assert.equal(txt(T, 3, 1), '1264,5');
  setFormat(T, R(3, 1), { dec: 2 }); recalc(T);
  assert.equal(txt(T, 3, 1), '1264,50');
});

test('sayı okuma ve yazma', () => {
  for (const [s, v] of [['12', 12], ['-3,5', -3.5], ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1.234.567', 1234567], ['3x2,5', null], ['', null], ['12 kW', null], ['1 250', 1250]]) assert.equal(parseNumber(s), v, s);
  assert.equal(formatNumber(-0.00001, 2), '0.00'); assert.equal(formatNumber(1 / 3, null, ','), '0,3333');
});

test('satır / sütun ekleme ve silme formülleri kaydırır, birleşimleri korur', () => {
  const T = newTable({ rows: 5, cols: 3, nt: 1, nh: 1 });
  for (let r = 0; r < 4; r++) setText(T, r, 0, String(r + 1));
  setText(T, 4, 0, '=SUM(A1:A4)'); setText(T, 4, 1, '=A2'); mergeCells(T, R(1, 1, 3, 2));
  insertRows(T, 2, 2); recalc(T);
  assert.equal(cellAt(T, 6, 0).f, '=SUM(A1:A6)'); assert.equal(txt(T, 6, 0), '10');
  assert.deepEqual(cellAt(T, 1, 1).ms, [5, 2]);
  deleteRows(T, 1, 1); recalc(T);
  assert.equal(cellAt(T, 5, 0).f, '=SUM(A1:A5)'); assert.equal(txt(T, 5, 0), '8');
  assert.equal(cellAt(T, 5, 1).f, '=#REF!'); assert.equal(txt(T, 5, 1), '####');
  assert.deepEqual(cellAt(T, 1, 1).ms, [4, 2], 'silinen kökün içeriği ve boyu sonraki satıra geçer');
  insertCols(T, 0); assert.equal(cellAt(T, 5, 1).f, '=SUM(B1:B5)');
  deleteCols(T, 3); assert.deepEqual(cellAt(T, 1, 2).ms, [4, 1]);
  assert.equal(shiftRefs('=SUM(A2:A4)', 'r', 1, -1), '=SUM(A2:A3)'); assert.equal(shiftRefs('=SUM(A2:A4)', 'r', 1, -3), '=SUM(#REF!)');
  assert.equal(shiftRefs('=LOG10(A1)&"A1"', 'r', 0, 1), '=LOG10(A2)&"A1"');
  assert.equal(moveRefs('=$A1+B$2', 1, 1), '=$A2+C$2');
  assert.equal(deleteRows(T, 0, 99), false, 'son satır silinmez');
});

test('başlık satırları: araya satır eklenmez, silinince sınıf değişir; başlık yeni sütunu kaplar', () => {
  const T = newTable({ rows: 4, cols: 2 });
  insertRows(T, 0); assert.equal(T.rows.length, 5); assert.deepEqual(cellAt(T, 0, 0).ms, [1, 2]);
  insertCols(T, 2); assert.deepEqual(cellAt(T, 0, 0).ms, [1, 3]); insertCols(T, 0); assert.deepEqual(cellAt(T, 0, 0).ms, [1, 4]);
  deleteRows(T, 0); assert.equal(T.nt, 1); assert.equal(T.nh, undefined);
});

test('birleştirme: ilk dolu hücre kalır, seçim birleşimi bölmez, çözme', () => {
  const T = newTable({ rows: 3, cols: 3, nt: 1, nh: 1 });
  setText(T, 0, 1, 'b'); setText(T, 1, 0, 'c');
  mergeCells(T, R(0, 0, 1, 1)); assert.equal(txt(T, 0, 0), 'b'); assert.ok(covered(T, 1, 0));
  assert.deepEqual(expandRange(T, R(1, 1, 2, 2)), { r1: 0, c1: 0, r2: 2, c2: 2 });
  assert.equal(unmergeCells(T, R(1, 1)), 1); assert.equal(merges(T).length, 0);
  mergeCells(T, R(0, 0, 2, 2), 'row'); assert.equal(merges(T).length, 3);
});

test('kenarlık: ortak kenar iki hücreden de aynı okunur', () => {
  const T = newTable({ rows: 3, cols: 3, nt: 1, nh: 1 });
  setBorders(T, R(1, 1), 'outside', { w: 50, c: 1 });
  assert.equal(edgeStyle(T, S, 1, 1, 't').w, 50); assert.equal(edgeStyle(T, S, 0, 1, 'b').w, 50); assert.equal(edgeStyle(T, S, 0, 0, 'b').w, -2);
  setBorders(T, R(1, 1), 'none'); assert.equal(edgeStyle(T, S, 1, 2, 'l').v, 0);
});

test('Excel yapıştırma: tırnak, satır sonu, inç işareti; CSV gidiş dönüşü; tablo büyür', () => {
  const g = parseGrid('Kod\tAçıklama\n"a\nb"\t6" boru\n1,5\t"x ""y"""\n');
  assert.deepEqual(g, [['Kod', 'Açıklama'], ['a\nb', '6" boru'], ['1,5', 'x "y"']]);
  const T = newTable({ rows: 2, cols: 1, nt: 1 });
  const o = pasteGrid(T, 1, 0, g); assert.equal(nRows(T), 4); assert.equal(nCols(T), 2); assert.equal(o.skipped, 0);
  assert.equal(txt(T, 2, 0), 'a\nb');
  assert.deepEqual(parseGrid(toCsv(T)), toGrid(T));
  setText(T, 1, 1, '=A1'); fillRange(T, R(1, 1, 3, 1)); assert.equal(cellAt(T, 3, 1).f, '=A3');
  setText(T, 1, 0, '{x}\\P'); assert.equal(txt(T, 1, 0), '{x}\\P', 'biçim kodu gibi görünen metin düz kalır');
});

test('geometri: çizgiler, birleşik hücrede iç çizgi yok, isabet, yukarı tablo', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 2, colW: 10 });
  const E = tableEntities(doc, T, S), L = E.filter((e) => e.type === 'LINE');
  assert.equal(L.length, 4 + 3);
  const mid = L.find((e) => e.startPoint.x === 10 && e.endPoint.x === 10);
  assert.equal(mid.startPoint.y, -11, 'dikey iç çizgi başlıkta çizilmez');
  assert.deepEqual(cellAtPoint(T, 15, -5), { r: 0, c: 0 }); assert.deepEqual(cellAtPoint(T, 15, -12), { r: 1, c: 1 }); assert.equal(cellAtPoint(T, 25, -5), null);
  T.up = 1; assert.equal(cellRect(T, 1, 0).y1, 11); assert.deepEqual(cellAtPoint(T, 1, 12), { r: 1, c: 0 });
});

test('satır metne göre büyür, sütun ve satır içeriğe sığdırılır', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 2, colW: 20 });
  setText(T, 2, 0, 'uzun bir açıklama metni burada durur');
  const e = tableInsert(doc, T, [5, 6]);
  assert.ok(e._tbl.rows[2] > 20, String(e._tbl.rows[2]));
  fitCols(doc, e._tbl, S); fitRows(doc, e._tbl, S);
  assert.ok(Math.abs(e._tbl.rows[2] - 9) < 1e-6, String(e._tbl.rows[2]));
});

test('blok: aynı içerik paylaşılır, geri alınca / blok silinince yeniden kurulur, eski blok temizlenir', () => {
  const doc = new CadDocument(), T = newTable({ rows: 3, cols: 2 });
  const e = tableInsert(doc, T, [0, 0]);
  const n = e.name; assert.ok(doc.blocks.has(n)); assert.equal(tableInsert(doc, structuredClone(T), [9, 9]).name, n);
  setText(e._tbl, 1, 0, 'x'); refreshTable(doc, e); assert.notEqual(e.name, n);
  assert.equal(pruneTableBlocks(doc, [n]), 1); assert.ok(!doc.blocks.has(n));
  e.name = 'yok'; assert.ok(healTable(doc, e)); assert.ok(doc.blocks.has(e.name));
  assert.ok(tableHeight(e._tbl) > 0);
});

test('bozuk veri doğrulaması', () => {
  assert.equal(sanitizeTable({ rows: [1], cols: [NaN], cells: [] }), null);
  assert.equal(sanitizeTable({ rows: new Array(6000).fill(1), cols: [1], cells: [] }), null);
  const T = sanitizeTable({ rows: [1, 1], cols: [1, 1], cells: [[{ ms: [1, 2], t: 'a' }, { ms: [2, 1] }], [{ ms: [5, 5] }, { c: 999, al: 3 }]] });
  assert.equal(merges(T).length, 1); assert.deepEqual(T.cells[1], [null, { al: 3 }]);
});

test('sayı yazımı: tek ayırıcılı üç hane tablonun ondalık ayırıcısına göre okunur', async () => {
  const M = await import('../src/table/model.js');
  const sum = (...g) => { const T = M.newTable({ rows: g.length + 1, cols: 1, nt: 1, nh: 1, grid: [...g, `=SUM(A1:A${g.length})`].map((x) => [x]) }); M.recalc(T); return M.cellPlain(M.cellAt(T, g.length, 0)); };
  assert.equal(sum('1.250', '2,50'), '1252,5'); assert.equal(sum('1.250,00', '3.400'), '4650');
  assert.equal(sum('1,234', '12.50'), '1246.5'); assert.equal(sum('1,234.50', '1,234'), '2468.5');
  assert.equal(sum('0.125', '2,5'), '2,625', 'sıfırla başlayan binlik olamaz'); assert.equal(sum('1.250', '3'), '4.25', 'belirsizse ondalık'); assert.equal(sum('1,250', '3'), '4,25');
});

test('kopyalanan hücreler: formül kayar, kesilen kaymaz, biçim taşınır, kilitli hücre korunur', async () => {
  const M = await import('../src/table/model.js');
  const T = M.newTable({ rows: 4, cols: 3, nt: 1, nh: 1 });
  M.setText(T, 0, 0, '1'); M.setText(T, 1, 0, '2'); M.setText(T, 0, 1, '=A1*10+$A$1'); M.setFormat(T, { r1: 0, c1: 1, r2: 0, c2: 1 }, { bg: 3, dec: 1 });
  M.setText(T, 3, 1, 'kilit'); M.setFormat(T, { r1: 3, c1: 1, r2: 3, c2: 1 }, { lk: 1 });
  M.pasteCells(T, { r1: 1, c1: 1, r2: 3, c2: 1 }, M.copyCells(T, { r1: 0, c1: 1, r2: 0, c2: 1 })); M.recalc(T);
  assert.equal(M.cellAt(T, 1, 1).f, '=A2*10+$A$1'); assert.equal(M.cellPlain(M.cellAt(T, 1, 1)), '21.0'); assert.equal(M.cellAt(T, 1, 1).bg, 3); assert.equal(M.cellPlain(M.cellAt(T, 3, 1)), 'kilit');
  M.pasteCells(T, { r1: 0, c1: 2, r2: 0, c2: 2 }, M.copyCells(T, { r1: 1, c1: 1, r2: 1, c2: 1 }, true));
  assert.equal(M.cellAt(T, 0, 2).f, '=A2*10+$A$1');
});
