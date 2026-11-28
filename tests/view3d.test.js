import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { collect3D } from '../src/view3d.js';

test('3B: kalınlık, 3DFACE ve 3B polyline toplanır', async () => {
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = fs.readFileSync('samples/test3d.dxf');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr));
  const doc = new CadDocument();
  doc.load({ header: db.header, layers: db.tables.LAYER.entries, blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities, handle: b.handle })), entities: db.entities }, 't');
  const { lines, faces, stats } = collect3D(doc, (p) => doc.layers.get(p.layer)?.color || '#ffffff');
  let zmax = -Infinity, zmin = Infinity;
  for (const arr of [...lines.values(), ...faces.values()]) for (let i = 2; i < arr.length; i += 3) { zmax = Math.max(zmax, arr[i]); zmin = Math.min(zmin, arr[i]); }
  console.log('3B:', JSON.stringify(stats), 'z', zmin, zmax);
  assert.equal(zmin, 0); assert.equal(zmax, 3000); // duvar yüksekliği
  // kutu 6×2 üçgen + kapalı duvar polyline'ı 4 kenar × 2 üçgen. (libredwg DXF'ten LINE/CIRCLE kalınlığını aktarmıyor.)
  assert.equal(stats.faces, 12 + 8);
  assert.ok(stats.segs > 50);
});
