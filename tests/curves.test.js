import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { trimEntity, offsetEntity } from '../src/modify.js';
import { curveOf, nurbsOf, subNurbs } from '../src/curves.js';
import { splinePts } from '../src/geometry.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const distToPolyline = (pts, x, y) => { let d = Infinity; for (let i = 0; i + 3 < pts.length; i += 2) { const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; const u = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0; d = Math.min(d, Math.hypot(ax + dx * u - x, ay + dy * u - y)); } return d; };

test('TRIM: tam elips → elips yayı (kesin parametre)', () => {
  const doc = new CadDocument();
  const [el] = doc.addEntities('x', [{ type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 100, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 }, L(50, -100, 50, 100), L(0, -100, 0, 100)]);
  const r = trimEntity(doc, el, 100, 0);
  assert.equal(r.add.length, 1);
  const e = r.add[0];
  assert.equal(e.type, 'ELLIPSE');
  assert.ok(near(e.startAngle, Math.PI / 3, 1e-9), String(e.startAngle));
  assert.ok(near(e.endAngle, 5 * Math.PI / 3, 1e-9), String(e.endAngle));
});

test('TRIM: elips yayı iki kesici arasında bölünür', () => {
  const doc = new CadDocument();
  const [el] = doc.addEntities('x', [{ type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 100, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI }, L(50, -100, 50, 100), L(-50, -100, -50, 100)]);
  const r = trimEntity(doc, el, 0, 50);
  assert.equal(r.add.length, 2);
  assert.ok(near(r.add[0].startAngle, 0) && near(r.add[0].endAngle, Math.PI / 3, 1e-9));
  assert.ok(near(r.add[1].startAngle, 2 * Math.PI / 3, 1e-9) && near(r.add[1].endAngle, Math.PI, 1e-9));
});

test('TRIM: uydurma noktalı spline → kesin alt NURBS, şekil korunur', () => {
  const doc = new CadDocument();
  const sp = { type: 'SPLINE', layer: '0', flag: 8, degree: 3, knots: [], controlPoints: [], fitPoints: [{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 200, y: 0 }, { x: 300, y: 50 }] };
  const [id] = doc.addEntities('x', [sp, L(150, -100, 150, 100)]);
  const orig = splinePts(sp);
  const r = trimEntity(doc, id, 280, 40);
  assert.equal(r.add.length, 1);
  const s = r.add[0];
  assert.equal(s.type, 'SPLINE');
  assert.ok(s.controlPoints.length >= 4);
  const pts = splinePts(s);
  assert.ok(near(pts[0], 0) && near(pts[1], 0));
  assert.ok(near(pts[pts.length - 2], 150, 1e-6), `uç x=${pts[pts.length - 2]}`);
  // özgün Catmull-Rom eğrisinin (x ≤ 150) tam noktaları kırpılmış NURBS'ün üzerinde
  const C = curveOf(s), dense = [];
  for (let i = 0; i <= 4000; i++) dense.push(...C.ev(C.t0 + (C.t1 - C.t0) * i / 4000));
  let n = 0;
  for (let i = 0; i < orig.length; i += 2) if (orig[i] < 149.9) { n++; assert.ok(distToPolyline(dense, orig[i], orig[i + 1]) < 1e-3, `${orig[i]},${orig[i + 1]}`); }
  assert.ok(n > 10);
});

test('subNurbs: rasyonel çeyrek daire alt eğrisi daire üzerinde kalır', () => {
  const w = Math.SQRT1_2;
  const N = { deg: 2, ctrl: [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], knots: [0, 0, 0, 1, 1, 1], w: [1, w, 1] };
  const S = subNurbs(N, 0.3, 0.8);
  const C = curveOf({ type: 'SPLINE', degree: 2, controlPoints: S.ctrl, knots: S.knots, weights: S.w });
  for (let i = 0; i <= 10; i++) { const p = C.ev(C.t0 + (C.t1 - C.t0) * i / 10); assert.ok(near(Math.hypot(p[0], p[1]), 1, 1e-12)); }
  assert.ok(nurbsOf({ type: 'SPLINE', fitPoints: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }));
});

test('OFFSET: elips ve spline', () => {
  const el = { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 100, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 };
  const o = offsetEntity(el, 10, 200, 0);
  assert.equal(o.type, 'SPLINE');
  assert.equal(o.flag & 1, 1);
  const p = o.fitPoints[0];
  assert.ok(near(p.x, 110, 1e-6) && near(p.y, 0, 1e-6));
  const top = o.fitPoints.reduce((a, b) => (b.y > a.y ? b : a));
  assert.ok(near(top.y, 60, 0.05), String(top.y));
  const oi = offsetEntity(el, 10, 0, 0);
  assert.ok(near(oi.fitPoints[0].x, 90, 1e-6));
});

test('EXTEND: elips yayı kesiciye kadar uzar', async () => {
  const { extendEntity } = await import('../src/modify.js');
  const doc = new CadDocument();
  const [el] = doc.addEntities('x', [{ type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 100, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI / 4 }, L(-50, -100, -50, 100)]);
  const p = curveOf(doc.items.get(el).e).ev(Math.PI / 4);
  const e = extendEntity(doc, el, p[0], p[1]);
  assert.ok(near(e.endAngle, 2 * Math.PI / 3, 1e-9), String(e.endAngle));
  assert.ok(near(e.startAngle, 0));
});
