// r5/tablo ikinci inceleme — gerileme testleri: tablo stili geri alma / yinele, pafta yığını, sıfır tutamaç sürüklemesi, tüm sütun başvurusu,
// AutoCAD formül alanının sayı biçimi (ön / son ek, çarpan, ayırıcı).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import '../src/ext/vcad2.js';
import { applyTableStyles } from '../src/table/hooks.js';
import { registry, setHost } from '../src/ext-api.js';
import { newTable, setText, recalc, shiftRefs, moveRefs, insertCols, cellAt, cellPlain, styleTable, defaultTableStyle, sanitizeTable } from '../src/table/model.js';
import { tableInsert } from '../src/table/geom.js';
import { parseAcadTable } from '../src/table/dxf.js';
import { acExprFormat, tableObjects } from '../src/table/scan.js';
import { buildClip, planPaste, commitPaste } from '../src/clipboard/clip.js';

const txt = (T, r, c) => cellPlain(cellAt(T, r, c));
const tbl = (d) => [...d.items.values()].filter((it) => it.e._tbl);
const heights = (d) => tbl(d).map((it) => d.blocks.get(it.e.name).entities.filter((x) => x.type === 'MTEXT').map((x) => x.textHeight));
const one = (s = 'a', o = {}) => { const T = newTable({ rows: 3, cols: 2, ...o }); setText(T, 1, 0, s); return T; };
const styled = (d, h) => { const s = structuredClone(styleTable(d)); s.tbl.Standard.header.h = h; return s; };

test('tablo stili geri alınınca tablo da eski görünümüne döner; yinele yeniden uygular', () => {
  const d = new CadDocument(); d.addEntities('t', [tableInsert(d, one(), [0, 0])]); const n0 = tbl(d)[0].e.name;
  applyTableStyles(d, styled(d, 9), 's'); assert.deepEqual(heights(d), [[9]]);
  for (let i = 0; i < 2; i++) { d.undo(); assert.deepEqual(heights(d), [[4.5]]); assert.equal(tbl(d)[0].e.name, n0); assert.equal([...d.blocks.keys()].filter((k) => k.startsWith('*U')).length, 1); d.redo(); assert.deepEqual(heights(d), [[9]]); }
});

test('paftadan geri alınan stil, modelde bu arada düzenlenen tablonun içeriğini silmez', () => {
  const d = new CadDocument(), L = { name: 'P1', entities: [], viewports: [] }; d.layouts.push(L); const p = d.paperDoc(L);
  const [id] = d.addEntities('t', [tableInsert(d, one(), [0, 0])]); p.addEntities('t', [tableInsert(p, one('p'), [0, 0])]);
  applyTableStyles(p, styled(d, 9), 's'); d.modifyIds('e', [id], (e) => setText(e._tbl, 1, 0, 'SONRA'));
  p.undo(); assert.equal(txt(d.items.get(id).e._tbl, 1, 0), 'SONRA'); assert.deepEqual([heights(d), heights(p)], [[[4.5]], [[4.5]]]);
  p.redo(); assert.equal(txt(d.items.get(id).e._tbl, 1, 0), 'SONRA'); assert.deepEqual([heights(d), heights(p)], [[[9]], [[9]]]);
});

test('yapıştırma yinelenince tablo kendi stiliyle çizilir', () => {
  const a = new CadDocument(), s = structuredClone(styleTable(a)); s.tbl.Pano = { ...defaultTableStyle('Pano'), header: { ...defaultTableStyle().header, h: 9 } }; a.tableStyles = s;
  const ids = a.addEntities('t', [tableInsert(a, one('a', { style: 'Pano', st: s.tbl.Pano }), [0, 0])]), b = new CadDocument();
  commitPaste(b, planPaste(b, buildClip(a, ids)), [0, 0], 'y'); assert.deepEqual(heights(b), [[9]]);
  b.undo(); b.redo(); assert.deepEqual(heights(b), [[9]]);
});

test('yerinden oynamayan tutamaç geçici önizleme bloğunu çizimde bırakmaz', () => {
  const d = new CadDocument(), [id] = d.addEntities('t', [tableInsert(d, one(), [0, 0])]), n0 = d.items.get(id).e.name; setHost({ editor: { doc: d } });
  const G = [registry.gripProviders.INSERT].flat().find((g) => g.stretch);
  d.modifyIds('g', [id], (e) => { G.stretch(e, [{ k: 'tc1' }], 0, 0); });
  assert.equal(d.items.get(id).e.name, n0); assert.ok(d.blocks.has(n0) && !d.blocks.has('*U99999999'));
});

test('tüm sütun başvurusu (B:B) sütun eklenince, silinince ve kopyalanınca kayar', () => {
  assert.equal(shiftRefs('=SUM(B:$C)+A1', 'c', 0, 1), '=SUM(C:$D)+B1'); assert.equal(shiftRefs('=SUM(B:B)', 'r', 0, 1), '=SUM(B:B)');
  assert.equal(shiftRefs('=SUM(B:D)', 'c', 1, -1), '=SUM(B:C)'); assert.equal(shiftRefs('=SUM(B:B)', 'c', 1, -1), '=SUM(#REF!)');
  assert.equal(moveRefs('=SUM(B:$C)', 3, 1), '=SUM(C:$C)'); assert.equal(moveRefs('=SUM(A:A)', 0, -1), '=SUM(#REF!)');
  const T = newTable({ rows: 3, cols: 3, nt: 1, nh: 1 }); ['1', '2', '3'].forEach((v, r) => setText(T, r, 1, v)); setText(T, 0, 2, '=SUM(B:B)');
  insertCols(T, 0, 1); recalc(T); assert.equal(txt(T, 0, 3), '6');
});

test('AutoCAD formül alanının ön / son eki, çarpanı ve ayırıcıları yeniden hesapta korunur', () => {
  const code = '\\AcExpr (Sum(A1:A2)) \\f "%lu2%pr2%ps[≈ , kW]%ds44%th46"', obj = tableObjects(new Map([['A1', [[0, 'FIELD'], [5, 'A1'], [2, code]]]]), { X: [[344, 'A1']] });
  assert.deepEqual(obj.nf, { A1: { p: '≈ ', s: ' kW', th: '.', ds: ',' } }); assert.equal(acExprFormat('\\AcExpr (A1) \\f "%lu2%pr2"'), null);
  const cell = (t, x = []) => [[171, 1], [175, 1], [176, 1], ...x, [1, t]];
  const rec = [[0, 'ACAD_TABLE'], [100, 'AcDbBlockReference'], [2, '*T1'], [100, 'AcDbTable'], [342, 'F'], [91, 4], [92, 1], [280, 1], [281, 1], ...[1, 2, 3, 4].map(() => [141, 8]), [142, 30],
    ...cell('1000,5'), ...cell('234,25'), ...cell('≈ 1.234,75 kW', [[344, 'A1']]), ...cell('')];
  const T = parseAcadTable(rec, { formula: (h) => obj.fx[h], prec: (h) => obj.pr[h], numFmt: (h) => obj.nf[h] }).T;
  setText(T, 3, 0, '=A3*2'); recalc(T); // başvuran formül biçimsiz değeri okur
  assert.equal(txt(T, 2, 0), '≈ 1.234,75 kW'); assert.equal(txt(T, 3, 0), '2469,5');
  setText(T, 0, 0, '2000,5'); recalc(T); assert.equal(txt(T, 2, 0), '≈ 2.234,75 kW'); assert.deepEqual(sanitizeTable(T).cells, T.cells);
  T.cells[2][0].nf = { k: 0.001, z: 1, s: ' MW' }; T.cells[2][0].dec = 4; recalc(T); assert.equal(txt(T, 2, 0), '2,2348 MW');
  T.cells[2][0].dec = 1; T.cells[2][0].nf = { z: 1 }; setText(T, 0, 0, '0'); setText(T, 1, 0, '100'); recalc(T); assert.equal(txt(T, 2, 0), '100');
});

test('R2007+ hücre değerinin uzun metni (303 parçaları) kesilmez', () => {
  const rec = [[0, 'ACAD_TABLE'], [100, 'AcDbTable'], [342, 'F'], [91, 1], [92, 1], [141, 8], [142, 30], [171, 1], [301, 'CELL_VALUE'], [303, 'x'.repeat(250)], [302, 'son'], [304, 'ACVALUE_END']];
  assert.equal(txt(parseAcadTable(rec).T, 0, 0), 'x'.repeat(250) + 'son');
});

test('stil nesnelerden sonra gelirse (ortak çalışma) tablo yeni stille yeniden çizilir', () => {
  const d = new CadDocument(); d.addEntities('t', [tableInsert(d, one(), [0, 0])]);
  registry.nativeHooks.find((k) => k.key === 'tablestyles').load(d, structuredClone(styled(d, 9)));
  assert.deepEqual(heights(d), [[9]]);
});
