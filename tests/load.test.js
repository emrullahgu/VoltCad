import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { translate, rotate, mul } from '../src/geometry.js';
import { tmpFile } from './_env.js';

const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function parse(file) {
  const buf = fs.readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, /dxf$/i.test(file) ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  return { header: db.header, layers: db.tables.LAYER.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities };
}

for (const f of ['samples/example_2018.dwg', 'samples/example_2000.dwg', 'samples/example_2000.dxf']) {
  test('yükle ' + f, () => {
    const doc = new CadDocument();
    doc.load(parse(f), f);
    assert.ok(doc.items.size > 30);
    const ext = doc.extents();
    assert.ok(ext && ext[2] > ext[0]);
    const empty = [...doc.items.values()].filter((it) => !it.prims.length).map((it) => it.e.type);
    console.log(f, 'varlık', doc.items.size, 'ext', ext.map((v) => v.toFixed(0)).join(','), 'boş:', [...new Set(empty)].join(','));
  });
}

test('taşı / geri al / yinele', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('ekle', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } }]);
  doc.transformIds('döndür', [id], mul(translate(5, 5), rotate(Math.PI / 2)));
  const e = doc.items.get(id).e;
  assert.ok(Math.abs(e.endPoint.x - 5) < 1e-9 && Math.abs(e.endPoint.y - 15) < 1e-9);
  doc.undo();
  assert.equal(doc.items.get(id).e.endPoint.x, 10);
  doc.undo();
  assert.equal(doc.items.size, 0);
  doc.redo(); doc.redo();
  assert.ok(Math.abs(doc.items.get(id).e.endPoint.y - 15) < 1e-9);
});

test('DXF dışa aktar ve geri oku (round-trip)', async () => {
  const { writeDxf } = await import('../src/dxfwriter.js');
  const doc = new CadDocument();
  doc.load(parse('samples/example_2018.dwg'), 'x');
  doc.addEntities('ekle', [{ type: 'TEXT', layer: 'REVİZYON', colorIndex: 1, text: 'Ş ğ ı İ ç ö ü — kablo NYY 4x16', startPoint: { x: 1, y: 2 }, textHeight: 50, rotation: 0 }]);
  const txt = writeDxf(doc);
  fs.writeFileSync(tmpFile('rt.dxf'), txt);
  const ptr = lib.dwg_read_data(new TextEncoder().encode(txt).buffer, Dwg_File_Type.DXF);
  assert.ok(ptr, 'libredwg geri okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc2 = new CadDocument();
  doc2.load({ header: db.header, layers: db.tables.LAYER.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'rt');
  const types = {}; for (const it of doc2.items.values()) types[it.e.type] = (types[it.e.type] || 0) + 1;
  console.log('round-trip', doc2.items.size, JSON.stringify(types));
  const t = [...doc2.items.values()].find((it) => it.e.type === 'TEXT' && /kablo/.test(it.e.text));
  console.log('türkçe:', t?.e.text, 'katman:', t?.e.layer);
  assert.ok(t && /Ş ğ ı İ ç ö ü/.test(t.e.text), 'Türkçe karakterler korunmalı');
  assert.ok(doc2.items.size > 50);
});
