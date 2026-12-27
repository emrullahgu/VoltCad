// İnceleme bulgularının komşuları: aynı nedenin başka komutlardaki örnekleri. Beklenen değerler elden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { extrudeCommand } from '../src/ext/solid3d.js';
import { solidInfo } from '../src/kernel3d/api.js';
import { hatchNetArea } from '../src/hatchgeom.js';

const tick = () => new Promise((r) => setTimeout(r, 20));
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const selAll = (c) => { c.ed.sel.clear(); for (const id of c.doc.order) c.ed.sel.add(id); };
const xs = (c, type = 'CIRCLE') => [...new Set(c.all(type).map((e) => +e.center.x.toFixed(6) + 0))].sort((a, b) => a - b);
/** Aralarında gap boşluk olan iki 10×10 kare, tek bölge */
async function squares(gap) {
  const c = cizim(); c.go('REC', '0,0', '10,10', 'REC', `${10 + gap},0`, `${20 + gap},10`, 'REGION', 'ALL', ''); await tick();
  c.ed.sel.clear(); c.go('UNION', 'ALL', ''); await tick();
  assert.equal(c.all('REGION').length, 1); return c;
}
const extrude = async (gap, taper) => { const c = await squares(gap), r = await extrudeCommand(c.doc, [...c.doc.order], 5, { taper }); assert.equal(r.ok, true, r.msg); return solidInfo(c.doc.items.get(r.ids[0]).e); };

test('EXTRUDE: dışa açılan konikte çakışan bölge parçalarının ortak hacmi bir kez sayılır', async () => {
  // −45°, h = 5: her kesik piramit 5/3·(10² + 20² + 10·20) = 3500/3. Boşluk 2: z > 1'de ortak kesit (2z − 2)·(10 + 2z);
  // ∫₁⁵ (4z² + 16z − 20) dz = 832/3 → birleşim 7000/3 − 832/3 = 6168/3 = 2056
  const s = await extrude(2, -45); near(s.volume, 2056, 1e-3); assert.equal(s.closed, true);
  near((await extrude(30, -45)).volume, 7000 / 3, 1e-6); // değmiyor
  near((await extrude(10, -45)).volume, 7000 / 3, 1e-6); // yalnız üst kenarlar değiyor
});

test('-HATCH: üst üste duran iki eş sınır alanı götürmez', () => {
  for (const draw of [['REC', '0,0', '10,10', 'REC', '10,10', '0,0'], ['C', '5,5', '5', 'C', '5,5', '5']]) {
    const c = cizim(); c.go(...draw); selAll(c); c.go('-HATCH', '_Properties', '_Solid', '');
    near(Math.abs(hatchNetArea(c.last('HATCH'))), draw[0] === 'C' ? 25 * Math.PI : 100, 0.05);
  }
  const c = cizim(); c.go('REC', '0,0', '10,10', 'REC', '2,2', '4,4'); selAll(c); c.go('-HATCH', '_Properties', '_Solid', ''); // ada ayıklanmaz
  near(Math.abs(hatchNetArea(c.last('HATCH'))), 96, 1e-6);
});

test('ARRAYRECT Birim hücre: genişliği ya da yüksekliği sıfır hücre eski aralığa sessizce dönmez', () => {
  const c = cizim(); c.go('C', '0,0', '1'); selAll(c);
  c.go('ARRAYRECT', '_Associative', '_No', '_Spacing', '_Unit', '0,0', '0,10');
  assert.match(c.msg, /sıfır olamaz/); assert.match(c.prompt, /[Kk]arşı köşe/);
  c.go('7,0'); assert.match(c.msg, /sıfır olamaz/);
  c.go('7,10', ''); assert.deepEqual(xs(c), [0, 7, 14, 21]); assert.equal(c.all('CIRCLE').length, 12);
  const d = cizim(); d.go('C', '0,0', '1'); selAll(d); // tek satırda yüksekliğin anlamı yok: sıfır olabilir
  d.go('ARRAYRECT', '_Associative', '_No', '_COUnt', '4', '1', '_Spacing', '_Unit', '0,0', '7,0', ''); assert.deepEqual(xs(d), [0, 7, 14, 21]);
});

test('3DARRAY: ortası eksende olan nesne döndürülmeden dizilince üst üste kopya oluşmaz', () => {
  const run = (rot, ax) => { const c = cizim(); c.go('L', '-1,0', '1,0', ''); selAll(c); c.go('3DARRAY', '_P', '6', '360', rot, ax, ''); return c; };
  const c = run('_No', '0,0,0'); assert.equal(c.all('LINE').length, 1); assert.match(c.msg, /üst üste/);
  assert.equal(run('_No', '5,0,0').all('LINE').length, 6); assert.equal(run('_Yes', '0,0,0').all('LINE').length, 6);
});

test('DIVIDE / MEASURE noktaları ve blokları nesnenin yüksekliğindedir', () => {
  const up = (...draw) => { const c = cizim(); c.go(...draw); selAll(c); c.go('3DMOVE', '0,0,0', '0,0,100'); c.ed.sel.clear(); return c; };
  const z = (c) => c.all('POINT').map((e) => e.position.z);
  let c = up('L', '0,0', '100,0', ''); c.go('DIV', [50, 0], '4'); assert.deepEqual(z(c), [100, 100, 100]);
  c = up('C', '0,0', '10'); c.go('ME', [10, 0], '20'); assert.deepEqual(z(c), [100, 100, 100]); // çevre 62,8
  // geçerli ELEVATION nesnenin kotuna eklenmez; eğimli çizgide kot çizgi üzerindedir
  c = up('L', '0,0', '100,0', ''); c.go('ELEV', '7', '0'); c.go('DIV', [50, 0], '4'); assert.deepEqual(z(c), [100, 100, 100]); c.go('ELEV', '0', '0');
  c = cizim(); c.doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 40 } }]);
  c.go('DIV', [50, 0], '4'); assert.deepEqual(z(c), [10, 20, 30]);
  c = up('L', '0,0', '100,0', ''); c.doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [{ type: 'POINT', layer: '0', position: { x: 0, y: 0, z: 0 } }] });
  c.go('DIV', [50, 0], '_Block', 'B', '_Yes', '2'); assert.deepEqual(c.all('INSERT').map((e) => e.insertionPoint.z), [100]);
});
