import { test } from 'node:test';
import assert from 'node:assert/strict';
import { divideMeasure, lengthenEntity, alignMatrix, reverseEntity, donut, entityInfo, pathOf, pathLength } from '../src/modify2.js';
import { apply } from '../src/geometry.js';
const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

test('DIVIDE / MEASURE', () => {
  const r = divideMeasure(L(0, 0, 100, 0), { n: 4 });
  assert.deepEqual(r.points.map((p) => p.x), [25, 50, 75]);
  const c = divideMeasure({ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 10 }, { n: 4 });
  assert.equal(c.points.length, 4);
  const m = divideMeasure(L(0, 0, 100, 0), { d: 30 });
  assert.deepEqual(m.points.map((p) => Math.round(p.x)), [30, 60, 90]);
  const me = divideMeasure(L(0, 0, 100, 0), { d: 30, fromEnd: true });
  assert.deepEqual(me.points.map((p) => Math.round(p.x)), [70, 40, 10]);
});

test('LENGTHEN: çizgi DE/P/T, yay', () => {
  assert.equal(lengthenEntity(L(0, 0, 100, 0), 'DE', 20, 99, 0).endPoint.x, 120);
  assert.equal(lengthenEntity(L(0, 0, 100, 0), 'DE', 20, 1, 0).startPoint.x, -20);
  assert.equal(lengthenEntity(L(0, 0, 100, 0), 'P', 50, 99, 0).endPoint.x, 50);
  assert.equal(lengthenEntity(L(0, 0, 100, 0), 'T', 250, 99, 0).endPoint.x, 250);
  const a = lengthenEntity({ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 }, 'T', 10 * Math.PI, 0, 10);
  assert.ok(near(a.endAngle, Math.PI));
  const pl = lengthenEntity({ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }] }, 'T', 200, 100, 49);
  assert.ok(near(pl.vertices[2].y, 100));
});

test('ALIGN, REVERSE, DONUT, LIST', () => {
  const m = alignMatrix([0, 0], [10, 10], [1, 0], [10, 12], true);
  const q = apply(m, 1, 0); assert.ok(near(q[0], 10) && near(q[1], 12));
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10, bulge: 0 }, { x: 0, y: 10, bulge: 0 }] };
  const r = reverseEntity(pl);
  const a = pathOf(pl).pts, b = pathOf(r).pts.reverse();
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(near(a[i][0], b[i][0], 1e-6) && near(a[i][1], b[i][1], 1e-6));
  const pc = { ...pl, flag: 1 };
  const rc = reverseEntity(pc);
  assert.ok(near(pathLength(pathOf(pc).pts), pathLength(pathOf(rc).pts), 1e-6));
  const d = donut(0, 0, 10, 20);
  assert.equal(d.constantWidth, 5); assert.ok(near(d.vertices[1].x, 7.5));
  assert.ok(entityInfo(L(0, 0, 3, 4))[2].includes('uzunluk 5.000'));
});
