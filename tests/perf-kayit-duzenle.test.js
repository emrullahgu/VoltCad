// Büyük çizimde kayıt ve toplu düzenleme: çıktı aynı kalır, gereksiz iş yapılmaz (süre değil iş sayılır).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dxfNum } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { assocAfterCommit, assocStats, makeAssoc } from '../src/hatchassoc.js';

test('DXF sayısı: hızlı yol kesin tanımla aynı metni verir', () => {
  const ref = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };
  let a = 5; const R = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
  const f = new Float64Array(1), u = new Uint32Array(f.buffer), list = [0, -0, 1, -1, 1e20, 1e21, -1e21, 1e300, 0.1 + 0.2, 1 / 3, -2 / 3, 1e-7, 1.5e-300, 5e-324, 123456789.123456, 999999999999999.9, NaN, Infinity, -Infinity, undefined, '2.5', 'x', null];
  for (let i = 0; i < 60000; i++) { u[0] = R() * 2 ** 32; u[1] = R() * 2 ** 32; list.push(f[0], (R() - 0.5) * 10 ** (i % 18), +((R() - 0.5) * 1e6).toFixed(i % 12), Math.round(R() * 1e12)); }
  for (const v of list) if (dxfNum(v) !== ref(v)) assert.fail(`${v}: ${dxfNum(v)} ≠ ${ref(v)}`);
});

test('toplu taşıma: yalnız taramalara bağlı nesnelerin kayması hesaplanır; tarama sınırıyla birlikte ötelenir', () => {
  const d = new CadDocument(), line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 5, y: 5, z: 0 } });
  const sq = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y })) };
  const ids = d.addEntities('ç', [sq, ...Array.from({ length: 300 }, (_, i) => line(100 + i * 10))]);
  const [hid] = d.addEntities('t', [{ type: 'HATCH', layer: '0', solidFill: 1, patternName: 'SOLID', _hassoc: makeAssoc(d, { ids: [ids[0]] }), boundaryPaths: [{ boundaryPathTypeFlag: 3, isClosed: true, vertices: sq.vertices.map((v) => ({ ...v })) }] }]);
  const move = (list) => {
    d.transformIds('taşı', list, [1, 0, 0, 1, 7, 3]);
    assocStats.boxes = 0;
    return assocAfterCommit(d, structuredClone(d.undoStack.at(-1).changes));
  };
  assert.deepEqual(move(ids.slice(1)), []); assert.equal(assocStats.boxes, 0, 'ilişkisiz nesnelerin kutusu hesaplanmaz');
  const out = move(ids);
  assert.equal(assocStats.boxes, 1);
  assert.equal(out.length, 1); assert.equal(out[0].id, hid);
  assert.ok(Array.isArray(out[0].after.boundaryPaths) && out[0].after._hassoc, 'ilişki sürer');
});
