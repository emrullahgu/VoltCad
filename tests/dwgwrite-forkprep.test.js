// Çatal LibreDWG yolu için DXF ön-işlemesi (src/dwg/forkprep.js): sabit tutamaç çakışmaları (1F, B), R2000'de olmayan nesneler,
// ARC_DIMENSION → INSERT, eksik katman, MINSERT işareti, kontrol+uydurma noktalı SPLINE, MTEXT 73/44, $DIMSTYLE; ön-işleme raporu notları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareDxfForDwg, parseDxfPairs, serializeDxfPairs, dxfRecords, isHandleCode, dwgErrorNames } from '../src/dwg/forkprep.js';
import { prepNotes } from '../src/dwg/pipeline.js';

const L = (a) => a.join('\n') + '\n';
const DXF = L([
  '0', 'SECTION', '2', 'HEADER', '9', '$HANDSEED', '5', '40', '9', '$DIMSTYLE', '2', 'ISO-25', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'CLASSES', '0', 'CLASS', '1', 'MATERIAL', '2', 'AcDbMaterial', '3', 'ObjectDBX Classes', '90', '1153', '280', '0', '281', '0',
  '0', 'CLASS', '1', 'ARC_DIMENSION', '2', 'AcDbArcDimension', '3', 'ObjectDBX Classes', '90', '1025', '280', '0', '281', '1', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'TABLES',
  '0', 'TABLE', '2', 'LAYER', '5', '2', '70', '1', '0', 'LAYER', '5', '10', '330', '2', '100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord', '2', '0', '70', '0', '62', '7', '6', 'Continuous', '0', 'ENDTAB',
  '0', 'TABLE', '2', 'DIMSTYLE', '5', 'A', '70', '1', '0', 'DIMSTYLE', '105', '27', '2', 'Standard', '70', '0', '0', 'ENDTAB',
  '0', 'TABLE', '2', 'BLOCK_RECORD', '5', '1', '70', '2',
  '0', 'BLOCK_RECORD', '5', '17', '330', '1', '2', '*Model_Space', '0', 'BLOCK_RECORD', '5', '20', '330', '1', '2', '*D1', '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '5', '21', '330', '20', '8', '0', '2', '*D1', '70', '1', '10', '0', '20', '0', '30', '0', '3', '*D1', '0', 'ENDBLK', '5', '22', '330', '20', '8', '0', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '5', '30', '330', '17', '100', 'AcDbEntity', '8', 'YOK-KATMAN', '100', 'AcDbLine', '10', '0', '20', '0', '30', '0', '11', '1', '21', '1', '31', '0',
  '0', 'ARC_DIMENSION', '5', '31', '330', '17', '100', 'AcDbEntity', '8', '0', '100', 'AcDbDimension', '2', '*D1', '10', '0', '20', '0', '30', '0', '100', 'AcDbArcDimension',
  '0', 'INSERT', '5', '32', '330', '17', '100', 'AcDbEntity', '8', '0', '100', 'AcDbBlockReference', '2', '*D1', '10', '0', '20', '0', '30', '0', '70', '3', '71', '2', '44', '5', '45', '5',
  '0', 'SPLINE', '5', '33', '330', '17', '100', 'AcDbEntity', '8', '0', '100', 'AcDbSpline', '70', '8', '71', '3', '72', '8', '73', '4', '74', '2',
  '40', '0', '40', '0', '40', '0', '40', '0', '40', '1', '40', '1', '40', '1', '40', '1',
  '10', '0', '20', '0', '30', '0', '10', '1', '20', '1', '30', '0', '10', '2', '20', '0', '30', '0', '10', '3', '20', '1', '30', '0',
  '11', '0', '21', '0', '31', '0', '11', '3', '21', '1', '31', '0',
  '0', 'MTEXT', '5', 'B', '330', '17', '100', 'AcDbEntity', '8', '0', '100', 'AcDbMText', '10', '0', '20', '0', '30', '0', '40', '2.5', '1', 'ŞALT',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'OBJECTS',
  '0', 'DICTIONARY', '5', 'C', '330', '0', '100', 'AcDbDictionary', '3', 'ACAD_MATERIAL', '350', '1E',
  '0', 'DICTIONARY', '5', '1E', '330', 'C', '100', 'AcDbDictionary', '3', 'Global', '350', '1F',
  '0', 'MATERIAL', '5', '1F', '330', '1E', '100', 'AcDbMaterial', '1', 'Global',
  '0', 'ENDSEC', '0', 'EOF',
]);

test('DXF çift ayrıştırma / yazma gidiş-dönüş ve tutamaç grup kodları', () => {
  const P = parseDxfPairs(DXF);
  assert.deepEqual(parseDxfPairs(serializeDxfPairs(P)), P);
  for (const c of [5, 105, 330, 340, 350, 360, 390, 480, 1005]) assert.ok(isHandleCode(c), String(c));
  for (const c of [2, 8, 10, 70, 1000]) assert.ok(!isHandleCode(c), String(c));
  const recs = dxfRecords(P);
  assert.equal(recs.find((r) => r.type === 'DIMSTYLE').handle, '27', 'DIMSTYLE tutamacı 105');
  assert.throws(() => parseDxfPairs('x\n0\n'), /grup kodu/);
  assert.deepEqual(dwgErrorNames(4 | 128), ['UNHANDLEDCLASS', 'CLASSESNOTFOUND']);
});

test('ön-işleme: 1F / B çakışmaları, R2000 dışı nesneler, ARC_DIMENSION, katman, MINSERT, SPLINE, MTEXT, $DIMSTYLE', () => {
  const { text, report } = prepareDxfForDwg(DXF);
  const P = parseDxfPairs(text); const recs = dxfRecords(P);
  const rec = (t) => recs.filter((r) => r.type === t);
  const pairs = (r) => P.slice(r.s, r.e);
  // 1) *Model_Space → 1F ve başvurular (330) güncellendi; 2) B boşaltıldı
  assert.equal(report.handleMap['17'], '1F');
  const ms = rec('BLOCK_RECORD').find((r) => r.name === '*Model_Space');
  assert.equal(ms.handle, '1F');
  assert.ok(rec('LINE')[0] && pairs(rec('LINE')[0]).some(([c, v]) => c === 330 && v === '1F'));
  assert.ok(report.handleMap.B && report.handleMap.B !== 'B');
  assert.equal(rec('MTEXT')[0].handle, report.handleMap.B);
  assert.ok(!recs.some((r) => r.handle === 'B'));
  // 3) MATERIAL + yalnız onu tutan sözlük + kök sözlük girdisi + CLASS
  assert.deepEqual(report.droppedObjects, { MATERIAL: 1 });
  assert.equal(rec('MATERIAL').length, 0);
  assert.ok(!/ACAD_MATERIAL/.test(text)); assert.ok(!/AcDbMaterial/.test(text));
  // 4) ARC_DIMENSION → INSERT, blok *U adını aldı
  assert.equal(report.arcDims, 1); assert.equal(rec('ARC_DIMENSION').length, 0); assert.ok(!/AcDbArcDimension/.test(text));
  const ins = rec('INSERT').find((r) => r.handle === '31');
  assert.ok(pairs(ins).some(([c, v]) => c === 2 && /^\*U\d+$/.test(v)));
  assert.ok(rec('BLOCK_RECORD').some((r) => /^\*U\d+$/.test(r.name)));
  // 5) eksik katman eklendi, tablo sayısı güncellendi, yeni tutamaç atandı
  assert.deepEqual(report.addedLayers, ['YOK-KATMAN']);
  const nl = rec('LAYER').find((r) => r.name === 'YOK-KATMAN');
  assert.ok(nl.handle && nl.handle !== '?' && nl.handle !== '1F' && nl.handle !== 'B');
  // 6) $DIMSTYLE
  assert.equal(report.dimstyle, 'ISO-25 → Standard');
  // 7) MINSERT işareti
  assert.equal(report.minserts, 1);
  assert.ok(pairs(rec('INSERT').find((r) => r.handle === '32')).some(([c, v]) => c === 100 && v === 'AcDbMInsertBlock'));
  // 8) SPLINE uydurma noktaları atıldı, kontrol noktaları kaldı
  assert.equal(report.splines, 1);
  const sp = pairs(rec('SPLINE')[0]);
  assert.equal(sp.filter(([c]) => c === 11).length, 0); assert.equal(sp.filter(([c]) => c === 10).length, 4);
  assert.ok(sp.some(([c, v]) => c === 74 && v === '0'));
  // 9) MTEXT 73/44
  assert.equal(report.mtexts, 1);
  const mt = pairs(rec('MTEXT')[0]);
  assert.ok(mt.some(([c, v]) => c === 73 && v === '1')); assert.ok(mt.some(([c, v]) => c === 44 && v === '1.0'));
  // HANDSEED tüm tutamaçların üstünde
  const hs = P.findIndex(([c, v]) => c === 9 && v === '$HANDSEED');
  const maxH = Math.max(...recs.filter((r) => r.handle).map((r) => parseInt(r.handle, 16)));
  assert.ok(parseInt(P[hs + 1][1], 16) > maxH);
  // rapor notları
  const notes = prepNotes(report);
  for (const re of [/17→1F/, /MATERIAL ×1/, /yay uzunluğu/, /MINSERT/, /uydurma/, /MTEXT/, /YOK-KATMAN/, /ISO-25/]) assert.ok(notes.some((n) => re.test(n)), String(re));
});

test('ön-işleme: zaten uyumlu DXF değişmeden kalır (tutamaç eşlemesi yok)', () => {
  const ok = L(['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'BLOCK_RECORD', '5', '1', '70', '1',
    '0', 'BLOCK_RECORD', '5', '1F', '330', '1', '2', '*Model_Space', '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '5', '30', '330', '1F', '8', '0', '10', '0', '20', '0', '11', '1', '21', '1', '0', 'ENDSEC', '0', 'EOF']);
  const { text, report } = prepareDxfForDwg(ok);
  assert.deepEqual(report.handleMap, {});
  assert.deepEqual(parseDxfPairs(text), parseDxfPairs(ok));
  assert.deepEqual(prepNotes(report), []);
});
