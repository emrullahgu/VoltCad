// Tarama: yol şeridi ölçeği, çift sınır, birden çok taramanın sınırı. Alanlar elden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { hatchNetArea } from '../src/hatchgeom.js';
import { stripPaths, findRegionAt } from '../src/hatchassoc.js';
import { boundaryPaths } from '../src/ext/hatch3.js';
import { fieldsFor, currentHatchSettings } from '../src/ext/hatch2.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const tick = () => new Promise((r) => setTimeout(r, 10));
const area = (e) => Math.abs(hatchNetArea(e));
const box = (e) => { const v = e.boundaryPaths.flatMap((p) => p.vertices); return [Math.min(...v.map((q) => q.x)), Math.min(...v.map((q) => q.y)), Math.max(...v.map((q) => q.x)), Math.max(...v.map((q) => q.y))].map((x) => +x.toFixed(6) + 0); };
function strip(just = 'C') {
  const c = cizim(); c.go('L', '0,0', '10,0', '');
  const src = c.last('LINE'), S = { ...currentHatchSettings(), kind: 'solid', assoc: true };
  c.doc.addEntities('h', [{ layer: '0', colorIndex: 256, ...fieldsFor(S, stripPaths(src, 2, just)), _hassoc: { v: 1, p: src.uid, w: 2, j: just } }]);
  return c;
}

test('yol taraması yolla birlikte ölçeklenince genişliği de ölçeklenir', () => {
  const c = strip(); near(area(c.last('HATCH')), 20);
  c.go('SCALE', 'ALL', '', '0,0', '2');
  assert.deepEqual(box(c.last('HATCH')), [0, -2, 20, 2]); near(area(c.last('HATCH')), 80);
  c.doc.undo(); near(area(c.last('HATCH')), 20); c.doc.redo(); near(area(c.last('HATCH')), 80);
  c.doc.undo(); // yalnız yol ölçeklenirse AutoCAD ilişkisi gibi genişlik kalır
  c.ed.sel.clear(); c.ed.sel.add(c.doc.order.find((id) => c.doc.items.get(id).e.type === 'LINE')); c.go('SCALE', '0,0', '2');
  assert.deepEqual(box(c.last('HATCH')), [0, -1, 20, 1]);
});

test('tek yana hizalı yol taraması aynalanınca yolun öbür yanına geçer', () => {
  const c = strip('L'); assert.deepEqual(box(c.last('HATCH')), [0, 0, 10, 2]);
  c.go('MIRROR', 'ALL', '', '0,0', '1,0', '_Yes');
  assert.deepEqual(box(c.last('HATCH')), [0, -2, 10, 0]);
  c.doc.undo(); c.ed.sel.clear();
  c.go('MIRROR', 'ALL', '', '0,0', '1,0', '_No');
  assert.deepEqual(c.all('HATCH').map(box).sort(), [[0, -2, 10, 0], [0, 0, 10, 2]].sort());
});

test('-HATCH: ön seçili sınırın içine tıklamak alanı iki kez almaz', () => {
  const run = (pts, ...seq) => { const c = cizim(); c.go('REC', '0,0', '10,10'); c.ed.sel.add(c.doc.order[0]); c.go('-HATCH', '_Properties', '_Solid', ...seq); return c; };
  let c = run(0, '5,5', ''); assert.equal(c.all('HATCH').length, 1); near(area(c.last('HATCH')), 100);
  // önce iç nokta, sonra aynı nesne
  c = cizim(); c.go('REC', '0,0', '10,10', '-HATCH', '_Properties', '_Solid', '5,5', '_Select', [10, 3], '', ''); near(area(c.last('HATCH')), 100);
});

test('HATCH aracı: seçili sınır + iç nokta alanı bir kez doldurur; adalı oda adasız kalmaz', async () => {
  const c = cizim(); c.app.askHatch = async (o) => ({ ...currentHatchSettings(o), kind: 'solid', pattern: 'SOLID' });
  c.go('REC', '0,0', '100,100'); c.ed.sel.add(c.doc.order[0]); c.go('H', [50, 50], ''); await tick();
  near(area(c.last('HATCH')), 1e4);
  const d = cizim(); d.go('REC', '0,0', '100,100', 'C', '50,50', '10'); d.ed.sel.add(d.doc.order[0]);
  d.go('-HATCH', '_Properties', '_Solid', '20,20', ''); near(area(d.last('HATCH')), 1e4 - 100 * Math.PI, 1);
});

test('HATCHSETBOUNDARY: birden çok tarama seçiliyse sınır sorulmadan uyarır, hiçbiri değişmez', () => {
  const c = cizim(); c.go('C', '0,0', '3', 'C', '20,0', '3', 'C', '40,0', '3');
  c.go('-HATCH', '_Properties', '_Solid', '0,0', '', '-HATCH', '_Properties', '_Solid', '20,0', '');
  const X = () => c.all('HATCH').map((e) => (box(e)[0] + box(e)[2]) / 2);
  X().forEach((x, i) => near(x, [0, 20][i], 1e-3));
  for (const id of c.doc.order) if (c.doc.items.get(id).e.type === 'HATCH') c.ed.sel.add(id);
  c.go('HATCHSETBOUNDARY'); assert.match(c.msg, /tek taramanın/i);
  const hid = c.doc.order.filter((id) => c.doc.items.get(id).e.type === 'HATCH')[1];
  c.ed.hitTest = ((f) => (x, y, tol, ok) => (Math.hypot(x - 20, y) < 1 ? hid : f.call(c.ed, x, y, tol, ok)))(c.ed.hitTest);
  c.go([20, 0], [43, 0], ''); // değişecek tarama tıklanır, sonra yeni sınır
  X().forEach((x, i) => near(x, [0, 40][i], 1e-3));
});

test('HATCHSETBOUNDARY: aynı sınır hem nesne hem iç nokta olarak verilirse alan bir kez alınır', () => {
  const c = cizim(); c.go('C', '0,0', '3', 'REC', '100,0', '200,100', '-HATCH', '_Properties', '_Solid', '0,0', '');
  c.ed.sel.clear(); c.ed.sel.add(c.doc.order.find((id) => c.doc.items.get(id).e.type === 'HATCH'));
  c.go('HATCHSETBOUNDARY', [200, 40], [150, 50], ''); near(area(c.last('HATCH')), 1e4);
});

test('yay yolunda tek yana hizalı şerit aynadan sonra yine yayın iç yanındadır', () => {
  const c = cizim(); c.doc.addEntities('a', [{ type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 }]);
  const src = c.last('ARC'), S = { ...currentHatchSettings(), kind: 'solid', assoc: true };
  c.doc.addEntities('h', [{ layer: '0', ...fieldsFor(S, stripPaths(src, 2, 'L')), _hassoc: { v: 1, p: src.uid, w: 2, j: 'L' } }]);
  const A = Math.PI * (100 - 64) / 4; near(area(c.last('HATCH')), A, 0.05);
  c.go('MIRROR', 'ALL', '', '0,0', '0,1', '_Yes');
  near(area(c.last('HATCH')), A, 0.05); assert.ok(box(c.last('HATCH'))[0] >= -10.001);
});

test('kutusu ve alanı aynı ama kendisi başka sınır ayıklanmaz: seçili üçgen + karşı üçgenin iç noktası', () => {
  const c = cizim(); c.go('PL', '0,0', '10,0', '0,10', 'C', 'PL', '10,10', '10,0', '0,10', 'C'); c.ed.sel.add(c.doc.order[0]);
  c.go('-HATCH', '_Properties', '_Solid', '8,8', '');
  assert.equal(c.last('HATCH').boundaryPaths.length, 2); near(area(c.last('HATCH')), 100); // 50 + 50
  const s = cizim(); s.go('PL', '0,0', '10,0', '0,10', 'C', 'PL', '10,10', '10,0', '0,10', 'C', 'C', '50,0', '3'); // HATCHSETBOUNDARY aynı ayıklamayı kullanır
  s.go('-HATCH', '_Properties', '_Solid', '50,0', ''); s.ed.sel.clear(); s.ed.sel.add(s.doc.order.find((id) => s.doc.items.get(id).e.type === 'HATCH'));
  s.go('HATCHSETBOUNDARY', [0, 4], [8, 8], ''); near(area(s.last('HATCH')), 100);
});

test('önizleme sonuçla aynıdır: seçili sınır + aynı sınırın iç noktası tek halka gösterir', () => {
  const c = cizim(); c.go('REC', '0,0', '10,10'); const g = findRegionAt(c.doc, 5, 5, { nested: true });
  assert.equal(boundaryPaths(c.doc, [c.doc.order[0]], [g]).length, 1);
});
