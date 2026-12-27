// REVOLVE: aynı hacim iki kez sayılmaz; ekseni kesen profil bölüm sayısından bağımsız reddedilir. Beklenen değerler Pappus ile elden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { revolveCommand } from '../src/ext/solid3d.js';
import { solidInfo } from '../src/kernel3d/api.js';

const PI = Math.PI;
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y, z: 0 }, radius: r });
const P = (...v) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: v.map(([x, y, bulge = 0]) => ({ x, y, bulge })) });
async function region(...es) {
  const c = cizim(); c.doc.addEntities('x', es);
  c.go('REGION', 'ALL', ''); await tick();
  if (es.length > 1) { c.ed.sel.clear(); c.go('UNION', 'ALL', ''); await tick(); }
  assert.equal(c.all('REGION').length, 1);
  return [c, c.doc.order[0]];
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const vol = (c, r) => solidInfo(c.doc.items.get(r.ids[0]).e).volume;

test('eksenin iki yanındaki eş daireler aynı simidi süpürür: reddedilir, bölge silinmez', async () => {
  const [c, id] = await region(C(0, -5, 1), C(0, 5, 1));
  const r = await revolveCommand(c.doc, [id], [0, 0], [1, 0], 360);
  assert.equal(r.ok, false); assert.match(r.msg, /iki kez/);
  assert.equal(c.all('REGION').length, 1); assert.equal(c.all('VSOLID').length, 0);
  // yarım turda alt ve üst parçalar ayrı yarıları süpürür: çakışma yok, tek tam simit hacmi
  const h = await revolveCommand(c.doc, [id], [0, 0], [1, 0], 180);
  assert.equal(h.ok, true, h.msg); near(vol(c, h), 2 * PI * 5 * PI, 0.5);
});

test('yarım turu aşan kısmi açıda da çakışma aranır; çakışmayan parçalar dönmeye devam eder', async () => {
  let [c, id] = await region(C(0, -5, 1), C(0, 5, 1));
  assert.equal((await revolveCommand(c.doc, [id], [0, 0], [1, 0], 200)).ok, false);
  assert.equal((await revolveCommand(c.doc, [id], [0, 0], [1, 0], -200)).ok, false);
  [c, id] = await region(C(0, -5, 1), C(0, 9, 1)); // farklı yarıçaplar: iki ayrı simit
  const r = await revolveCommand(c.doc, [id], [0, 0], [1, 0], 360);
  assert.equal(r.ok, true, r.msg); near(vol(c, r), 2 * PI * PI * (5 + 9), 1);
  [c, id] = await region(C(0, -5, 1), C(20, 5, 1)); // eksen boyunca ayrık
  assert.equal((await revolveCommand(c.doc, [id], [0, 0], [1, 0], 360)).ok, true);
  [c, id] = await region(P([0, 1], [10, 1], [10, 5], [0, 5]), P([2, -2], [4, -2], [4, -3], [2, -3])); // biri ötekinin içinde: köşeleri kesişmez
  assert.equal((await revolveCommand(c.doc, [id], [0, 0], [1, 0], 360)).ok, false);
  [c, id] = await region(P([0, 1], [10, 1], [10, 5], [0, 5]), P([0, -5], [10, -5], [10, -7], [0, -7])); // yüzeyde değer: hacim çakışmaz
  assert.equal((await revolveCommand(c.doc, [id], [0, 0], [1, 0], 360)).ok, true);
});

for (const segments of [16, 64]) test(`ekseni kesen eğri kenarlı profil ${segments} bölümde de reddedilir`, async () => {
  const run = async (e, p0, p1) => { const c = cizim(), [id] = c.doc.addEntities('x', [e]); const r = await revolveCommand(c.doc, [id], p0, p1, 360, { segments }); assert.equal(c.doc.order.length, 1); return { ...r, c }; };
  const no = async (...a) => { const r = await run(...a); assert.equal(r.ok, false); assert.match(r.msg, /eksen/); };
  await no(C(0, 1.01, 1), [0, 0], [5, 1]); // eksene uzaklık 1,01·cos(atan 0,2) = 0,990386 < 1
  await no(P([-1, 0.99, 1], [1, 0.99], [1, 2], [-1, 2]), [0, 0], [5, 0.01]); // iki yarım yay: alt nokta −0,01
  const s = 1 / Math.hypot(5, 1), dir = [5 * s, s];
  await no({ type: 'ELLIPSE', layer: '0', center: { x: 0, y: 1.01, z: 0 }, majorAxisEndPoint: { x: 1, y: 0, z: 0 }, axisRatio: 1, startAngle: 0, endAngle: 2 * PI }, [0, 0], [5, 1]);
  // eksene tam teğet daire geçerlidir (Pappus: 2π·1·π)
  const ok = await run(C(-dir[1], dir[0], 1), [0, 0], [5, 1]);
  assert.equal(ok.ok, true, ok.msg); near(vol(ok.c, ok), 2 * PI * PI, 0.01);
});
