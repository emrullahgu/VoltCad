// Dosya uyumu, beşinci inceleme: DWG'de dönüştürücünün vermediği nesneler (yay uzunluğu ölçüsü, ağ, ışık, PDF altlığı…) açılışta
// çizim sırasının sonuna eklenip her şeyin üstüne çıkıyordu; dosyadaki yerlerine alınır (src/dwg/nativeread.js ownerOrder)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument, SAVERS } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { recsOf, textOf, typ, g } from './fixtures/uyum3.mjs';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const ac = (ad, b) => quiet(() => openDocument(env, ad, b)).doc;
const metin = (t) => ac('k.dxf', new TextEncoder().encode(t));
const sample = (f) => new Uint8Array(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url)));

test('DWG: yay uzunluğu ölçüsü ve ışık çizim sırasında dosyadaki yerinde açılır (aynı çizimin DXF\'iyle aynı sıra)', () => {
  const sira = (d) => d.order.map((id) => { const e = d.items.get(id).e; return `${String(e.handle).toUpperCase()} ${e.type}`; });
  const dxf = sira(ac('k.dxf', sample('example_2000.dxf')));
  assert.ok(dxf.findIndex((x) => x.endsWith('ARC_DIMENSION')) < dxf.length - 1);
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) assert.deepEqual(sira(ac(f, sample(f))), dxf, f);
});

test('DWG: ağ (POLYLINE 70 = 16) modelde, paftada ve blokta iki çizginin arasında kalır', async () => {
  const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 5, y: 5, z: 0 } });
  const d0 = new CadDocument(); d0.addEntities('x', [line(1), line(2)]);
  d0.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(1), line(2)] });
  d0.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 50, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  d0.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [line(1), line(2)], viewports: [] });
  const R = recsOf(quiet(() => writeDxf2004(d0)));
  let n = 0xF000; const h = () => (n++).toString(16).toUpperCase();
  for (const r of R.filter((q) => typ(q) === 'LINE' && Number(g(q, 10)) === 1)) { // her uzayda ilk çizginin ardına 2 × 2 ağ
    const own = g(r, 330), bas = r.filter((p) => p[0] === 67), ph = h();
    const ent = (tip, sahip, ...b) => [[0, tip], [5, tip === 'POLYLINE' ? ph : h()], [330, sahip], [100, 'AcDbEntity'], ...bas, [8, '0'], ...b];
    const ag = [ent('POLYLINE', own, [100, 'AcDbPolygonMesh'], [66, '1'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [70, '16'], [71, '2'], [72, '2']),
      ...[[0, 0], [0, 9], [9, 0], [9, 9]].map(([x, y]) => ent('VERTEX', ph, [100, 'AcDbVertex'], [100, 'AcDbPolygonMeshVertex'], [10, `${x}.0`], [20, `${y}.0`], [30, '3.0'], [70, '64'])), ent('SEQEND', ph)];
    R.splice(R.indexOf(r) + 1, 0, ...ag);
  }
  const si = R[0].findIndex((p) => p[1].trim() === '$HANDSEED'); R[0][si + 1][1] = 'FFFF';
  const oz = (l) => l.map((e) => (e.type === 'LINE' ? e.startPoint.x : e.type)), hepsi = (d) => [oz(d.order.map((id) => d.items.get(id).e)), oz(d.layouts[0].entities), oz(d.blocks.get('B').entities)];
  const beklenen = [[1, 'POLYLINE', 2, 'INSERT'], [1, 'POLYLINE', 2], [1, 'POLYLINE', 2]], d = metin(textOf(R.flat()));
  assert.deepEqual(hepsi(d), beklenen);
  // çatal WASM çokgen ağını yazamaz (INVALIDDWG); uygulama o zaman yerleşik yazıcıya geçer
  const l = console.log, w = console.warn; console.log = console.warn = () => {};
  let b; try { b = await SAVERS.find((q) => q.id === 'dwg2000-js').save({ env, doc: d }); } finally { console.log = l; console.warn = w; }
  assert.deepEqual(hepsi(ac('k.dwg', b)), beklenen);
});
