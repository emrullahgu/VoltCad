// Çok ölçülü DXF: LibreDWG her ölçünün bloğunu adla baştan arıyordu (20.000 ölçü: 21 sn). Ad kopyadan çıkarılıp geri konur; sonuç aynı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { takeDimBlocks, putDimBlocks, MIN_DIMS } from '../src/dxf/dimblocks.js';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const enc = (s) => new TextEncoder().encode(s), dec = (u) => new TextDecoder().decode(u);
const props = { _native: true, layer: '0', _dimTxt: 50, _dimAsz: 40, _prec: 0, _dsep: ',', styleName: 'VOLTCAD', text: '' };
function cizim(n) {
  const doc = new CadDocument(), list = [];
  for (let i = 0; i < n; i++) {
    const x = i * 5000;
    list.push(i % 3 === 0 ? { type: 'DIMENSION', ...props, dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x, y: 0 }, subDefinitionPoint2: { x: x + 3000, y: 500 }, definitionPoint: { x: x + 3000, y: -400 } }
      : i % 3 === 1 ? { type: 'DIMENSION', ...props, dimensionType: 1, subDefinitionPoint1: { x, y: 0 }, subDefinitionPoint2: { x: x + 3000, y: 4000 }, definitionPoint: { x: x + 2800, y: 4200 } }
        : { type: 'DIMENSION', ...props, _kind: 'rad', centerPoint: { x, y: 0 }, arcPoint: { x: x + 1000, y: 0 }, radius: 1000 });
  }
  doc.addEntities('d', list);
  return enc(writeDxf2004(doc));
}

test('okunan ölçüler ad çıkarılsa da aynıdır: her ölçünün bloğu, konumu ve metni', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
  const u = cizim(MIN_DIMS + 10), t = takeDimBlocks(u);
  assert.equal(t.names.size, MIN_DIMS + 10);
  assert.ok(!/AcDbDimension\s+2\s+\*D/.test(dec(t.bytes)), 'okuyucu ölçü bloğu aramaz');
  const oku = (minDims) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'x.dxf', u.slice().buffer, { minDims });
  // xdata uygulama adı LibreDWG'de sonlandırılmamış okunur, aynı dosyada bile okumadan okumaya değişir
  const temiz = (l) => l.map((e) => ({ ...e, xdata: undefined }));
  const a = oku(Infinity), b = oku(undefined);
  assert.equal(b.entities.length, MIN_DIMS + 10); assert.ok(b.entities.every((e) => /^\*D\d+$/.test(e.name)));
  assert.equal(new Set(b.entities.map((e) => e.name)).size, MIN_DIMS + 10);
  assert.deepEqual(temiz(b.entities), temiz(a.entities));
  assert.deepEqual(b.blocks.map((x) => [x.name, x.handle, x.entities.length]), a.blocks.map((x) => [x.name, x.handle, x.entities.length]));
  assert.deepEqual(b.damage, a.damage);
});

const rec = (...p) => p.map(([c, v]) => `${c}\r\n${v}\r\n`).join('');
const dxf = (dims, blocks) => enc(rec([0, 'SECTION'], [2, 'TABLES'], ...blocks.flatMap((n) => [[0, 'BLOCK_RECORD'], [5, 'A'], [2, n]]), [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES'],
  ...dims.flatMap(([h, n]) => [[0, 'DIMENSION'], [5, h], [2, n], [1, 'yazı']]), [0, 'LINE'], [5, 'FF'], [0, 'ENDSEC'], [0, 'EOF']));

test('belirsiz ad ve tutamaç okuyucuya bırakılır; az ölçülü dosya hiç değişmez', () => {
  const u = dxf([['1', '*D1'], ['2', '*D2'], ['2', '*D3'], ['3', '*D9'], ['4', '*d4'], ['5', 'OZEL'], ['06', '*D6'], ['7', '*D7']], ['*D1', '*D2', '*D3', '*D4', 'OZEL', '*D6', '*D7', '*d7']);
  const t = takeDimBlocks(u, 1);
  assert.deepEqual([...t.names], [['1', '*D1'], ['6', '*D6']]); // yinelenen tutamaç, tanımsız ad, farklı yazım, özel ad, iki kez tanımlı ad kalır
  assert.equal(dec(t.bytes), dec(u).replace('2\r\n*D1\r\n1\r\nyazı', '1\r\nyazı').replace('2\r\n*D6\r\n1\r\nyazı', '1\r\nyazı'));
  assert.equal(takeDimBlocks(u).bytes, u); assert.equal(takeDimBlocks(u).names, null);
  const db = { entities: [{ type: 'DIMENSION', handle: '1', name: '' }, { type: 'LINE', handle: '6' }], tables: { BLOCK_RECORD: { entries: [{ entities: [{ type: 'DIMENSION', handle: '6' }] }] } } };
  putDimBlocks(db, t.names);
  assert.equal(db.entities[0].name, '*D1'); assert.equal(db.entities[1].name, undefined); assert.equal(db.tables.BLOCK_RECORD.entries[0].entities[0].name, '*D6');
});
