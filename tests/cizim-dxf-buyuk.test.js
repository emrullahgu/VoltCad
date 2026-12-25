// DXF 2004 yazımı (DXF ve DWG kaydının ortak yolu): büyük çizimde dizi yayma (...) yığını taşırıp kaydı düşürüyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/gripsqp.js';
import { openDxf, audit } from './fixtures/u2-10a.mjs';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });

test('ikinci paftada çok sayıda kâğıt nesnesi kaydı düşürmez', () => {
  const doc = new CadDocument(); doc.units = 4; doc.addEntities('x', [line(0, 0, 50, 0)]);
  const lay = (name, tab, n) => ({ name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: Array.from({ length: n }, (_, i) => line(i % 400, 0, i % 400, 5)), viewports: [] });
  doc.layouts = [lay('P1', 1, 1), lay('P2', 2, 25000)];
  const txt = writeDxf2004(doc); audit(txt);
  assert.deepEqual(openDxf(txt).layouts.map((L) => L.entities.length), [1, 25000]);
});

test('20 bin blok ve 20 bin katman kaydı düşürmez', () => {
  const doc = new CadDocument();
  for (let i = 0; i < 20000; i++) { doc.blocks.set('B' + i, { name: 'B' + i, basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 1, 1)] }); doc.addLayer('K' + i); }
  const txt = writeDxf2004(doc); audit(txt);
  const count = (re) => (txt.match(re) || []).length;
  assert.equal(count(/\r?\nAcDbLayerTableRecord\r?\n\s*2\r?\nK\d+(?=\r?\n)/g), 20000);
  assert.equal(count(/\r?\nAcDbBlockTableRecord\r?\n\s*2\r?\nB\d+(?=\r?\n)/g), 20000);
});

test('130 bin üyeli grup kaydı düşürmez', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', Array.from({ length: 130000 }, (_, i) => line(i, 0, i, 5)));
  doc.groups = new Map([['G', { name: 'G', desc: '', selectable: true, unnamed: false, ids }]]);
  const L = writeDxf2004(doc).split(/\r?\n/).map((x) => x.trim()), at = L.indexOf('AcDbGroup'); assert.ok(at > 0);
  let n = 0; for (let i = at + 1; L[i] !== '0'; i += 2) if (L[i] === '340') n++;
  assert.equal(n, 130000);
});
