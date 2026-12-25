// İnceleme düzeltmeleri (Deneysel DWG yazma, r2000): Türkçe katman/blok adlarında yanlış "eksik" raporu; menü etiketi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { expectedFromDxf, decodeDxfText, checkText } from '../src/dwg/selfcheck.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const P = (x, y) => ({ x, y, z: 0 });

function turkishDoc() {
  const d = new CadDocument();
  d.addLayer('Ğ-ŞALT', '#ff0000');
  d.addLayer('AYDINLATMA-ÇIKIŞ', '#00ff00');
  d.blocks.set('Ş-Blok', { name: 'Ş-Blok', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 1 }] });
  d.addEntities('x', [
    { type: 'LINE', layer: 'Ğ-ŞALT', startPoint: P(0, 0), endPoint: P(1, 1) },
    { type: 'LINE', layer: 'AYDINLATMA-ÇIKIŞ', startPoint: P(2, 0), endPoint: P(3, 1) },
    { type: 'INSERT', layer: '0', name: 'Ş-Blok', insertionPoint: P(5, 5), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  return d;
}

test('decodeDxfText: \\U+XXXX çözülür, düz metin ve tanınmayan kaçış korunur', () => {
  assert.equal(decodeDxfText('\\U+011E-\\U+015EALT'), 'Ğ-ŞALT');
  assert.equal(decodeDxfText('\\U+0130\\u+00e7'), 'İ\\u+00e7'); // küçük harfli "\u+" kaçış sayılmaz
  assert.equal(decodeDxfText('E-PRIZ'), 'E-PRIZ');
  assert.equal(decodeDxfText(undefined), '');
  assert.equal(decodeDxfText('\\M+4ABCD'), '\\M+4ABCD'); // johab: desteklenmez, olduğu gibi kalır
});

test('beklenen envanter: Türkçe katman/blok adları çözülmüş biçimde', () => {
  const exp = expectedFromDxf(writeDxf2004(turkishDoc()));
  assert.ok(exp.layers.has('Ğ-ŞALT'), [...exp.layers].join(','));
  assert.ok(exp.layers.has('AYDINLATMA-ÇIKIŞ'));
  assert.ok(exp.blocks.has('Ş-BLOK'), [...exp.blocks].join(','));
  for (const n of [...exp.layers, ...exp.blocks]) assert.ok(!n.includes('\\U+'), n);
});

test('öz denetim: Türkçe katman/blok adlı çizim yanlış "eksik" raporu vermez (JS yazıcı)', () => {
  const r = writeDwgFromDxf(writeDxf2004(turkishDoc()), { lib, backend: 'js', dwgType: Dwg_File_Type.DWG });
  assert.ok(r.check.ok, checkText(r));
  assert.deepEqual(r.check.layers.missing, []);
  assert.deepEqual(r.check.blocks.missing, []);
  // DWG gerçekten doğru adları taşıyor
  const u8 = r.bytes;
  const ptr = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), Dwg_File_Type.DWG);
  const db = lib.convert(ptr); lib.dwg_free(ptr);
  const layers = db.tables.LAYER.entries.map((l) => l.name);
  assert.ok(layers.includes('Ğ-ŞALT') && layers.includes('AYDINLATMA-ÇIKIŞ'), layers.join(','));
  assert.ok(db.tables.BLOCK_RECORD.entries.some((b) => b.name === 'Ş-Blok'));
});

test('menü: DWG seçeneği "… olarak kaydet" diliyle Dışa aktar menüsünde', () => {
  const src = fs.readFileSync(new URL('../src/ext/dwgout.js', import.meta.url), 'utf8');
  assert.match(src, /registerExportItem\(\{ label: t\('DWG \(deneysel\) olarak kaydet/);
});
