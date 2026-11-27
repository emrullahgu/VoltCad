import { test } from 'node:test';
import assert from 'node:assert';
import { CadDocument, transformEntity } from '../src/document.js';
import { trimEntity, extendEntity, offsetEntity, filletLines, explodeEntity } from '../src/modify.js';
import { mul, translate, rotate } from '../src/geometry.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

test('ayna: yay ve blok', () => {
  const arc = { type: 'ARC', layer: '0', center: { x: 10, y: 0 }, radius: 5, startAngle: 0, endAngle: Math.PI / 2 };
  // y eksenine göre ayna: x -> -x  => a=-1,b=0,c=0,d=1
  transformEntity(arc, [-1, 0, 0, 1, 0, 0]);
  assert.ok(near(arc.center.x, -10));
  // (15,0)->(-15,0) açısı π ; (10,5)->(-10,5) açısı π/2 ; ayna sonrası yön tersine: start=π/2, end=π
  assert.ok(near(arc.startAngle, Math.PI / 2) && near(arc.endAngle, Math.PI));
  const ins = { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 1, y: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  transformEntity(ins, [-1, 0, 0, 1, 0, 0]);
  assert.ok(near(ins.insertionPoint.x, -1) && near(Math.cos(ins.rotation), -1) && ins.yScale === -1);
});

test('ölçek: daire yarıçapı ve yazı', () => {
  const c = { type: 'CIRCLE', layer: '0', center: { x: 2, y: 2 }, radius: 1 };
  transformEntity(c, [3, 0, 0, 3, 0, 0]);
  assert.ok(near(c.radius, 3) && near(c.center.x, 6));
});

test('kırp: iki çizgi arasında orta kısım', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10)]);
  const r = trimEntity(doc, a, 50, 0);
  assert.equal(r.add.length, 2);
  const xs = r.add.map((e) => [e.startPoint.x, e.endPoint.x].sort((p, q) => p - q));
  assert.deepStrictEqual(xs.map((v) => v.map((n) => Math.round(n))), [[0, 30], [70, 100]]);
});

test('kırp: daire -> yay', () => {
  const doc = new CadDocument();
  const [c] = doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 10 }]);
  doc.addEntities('x', [L(-20, 0, 20, 0)]);
  const r = trimEntity(doc, c, 0, 10); // üst yarıyı sil
  assert.equal(r.add.length, 1);
  const arc = r.add[0];
  assert.equal(arc.type, 'ARC');
  assert.ok(near(arc.startAngle, Math.PI) && near(arc.endAngle, 0, 1e-6) || near(arc.endAngle, 2 * Math.PI));
});

test('uzat: çizgi sınıra kadar', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  doc.addEntities('x', [L(50, -10, 50, 10)]);
  const e = extendEntity(doc, a, 9, 0);
  assert.ok(near(e.endPoint.x, 50));
});

test('offset: dikdörtgen polyline dışa', () => {
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  const o = offsetEntity(pl, 1, 20, 5);
  const xs = o.vertices.map((v) => [Math.round(v.x), Math.round(v.y)]);
  assert.deepStrictEqual(xs, [[-1, -1], [11, -1], [11, 11], [-1, 11]]);
});

test('fillet r=0 köşe birleştirme ve r=5', () => {
  const r0 = filletLines(L(0, 0, 8, 0), [2, 0], L(10, 2, 10, 10), [10, 8], 0);
  assert.ok(near(r0.lines[0].startPoint.x, 10) && near(r0.lines[1].startPoint.y, 0));
  const r5 = filletLines(L(0, 0, 20, 0), [2, 0], L(20, 0, 20, 20), [20, 15], 5);
  assert.ok(near(r5.arc.center.x, 15) && near(r5.arc.center.y, 5) && near(r5.arc.radius, 5));
});

test('parçala: blok', () => {
  const doc = new CadDocument();
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [L(0, 0, 1, 0)] });
  const ents = explodeEntity(doc, { type: 'INSERT', layer: 'P', name: 'B', insertionPoint: { x: 5, y: 5 }, xScale: 2, yScale: 2, rotation: Math.PI / 2 });
  assert.equal(ents.length, 1);
  assert.ok(near(ents[0].endPoint.x, 5) && near(ents[0].endPoint.y, 7) && ents[0].layer === 'P');
});

test('iç noktadan sınır: kesişen ayrı çizgilerle iki oda', async () => {
  const { findBoundary } = await import('../src/boundary.js');
  const doc = new CadDocument();
  // uçları taşan duvarlar + ortada bölme + içerde serbest çizgi (sarkan)
  doc.addEntities('x', [L(-5, 0, 105, 0), L(-5, 50, 105, 50), L(0, -5, 0, 55), L(100, -5, 100, 55), L(40, -5, 40, 55), L(10, 10, 20, 20)]);
  doc.reindex();
  const ring = findBoundary(doc, 70, 25, [-10, -10, 110, 60]);
  assert.ok(ring, 'sınır bulunamadı');
  let A = 0; for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; A += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; }
  assert.ok(Math.abs(A / 2 - 60 * 50) < 1e-6, 'alan ' + A / 2);
  const ring2 = findBoundary(doc, 5, 40, [-10, -10, 110, 60]);
  let A2 = 0; for (let i = 0; i < ring2.length; i += 2) { const j = (i + 2) % ring2.length; A2 += ring2[i] * ring2[j + 1] - ring2[j] * ring2[i + 1]; }
  assert.ok(Math.abs(A2 / 2 - 40 * 50) < 1e-6, 'sol oda alanı ' + A2 / 2);
  assert.equal(findBoundary(doc, 200, 25, [-10, -10, 300, 60]), null);
});

test('BREAK, JOIN, OVERKILL, PURGE', async () => {
  const { breakEntity, joinEntities, overkillIds, purgeInfo } = await import('../src/modify.js');
  const br = breakEntity(L(0, 0, 100, 0), [30, 0], [60, 0]);
  assert.deepStrictEqual(br.map((e) => [Math.round(e.startPoint.x), Math.round(e.endPoint.x)]), [[0, 30], [60, 100]]);
  const j = joinEntities([L(0, 0, 10, 0), L(10, 10, 10, 0), L(0, 10, 10, 10), L(0, 0, 0, 10)]);
  assert.equal(j.entity.flag, 1); assert.equal(j.entity.vertices.length, 4); assert.equal(j.leftover, 0);
  const doc = new CadDocument();
  const ids = doc.addEntities('x', [L(0, 0, 5, 5), L(5, 5, 0, 0), L(1, 1, 1, 1), L(2, 2, 3, 3)]);
  assert.equal(overkillIds(doc, ids).length, 2);
  doc.addLayer('BOS'); doc.blocks.set('KULLANILMAYAN', { name: 'KULLANILMAYAN', entities: [] });
  const pi = purgeInfo(doc);
  assert.deepStrictEqual([pi.layers, pi.blocks], [['BOS'], ['KULLANILMAYAN']]);
});

test('JOIN: bağlanmayan nesne zincire dahil edilmez', async () => {
  const { joinEntities } = await import('../src/modify.js');
  const r = joinEntities([L(0, 0, 10, 0), L(50, 50, 60, 60), L(10, 0, 20, 5)]);
  assert.deepStrictEqual(r.used.sort(), [0, 2]);
  assert.equal(r.leftover, 1);
});

test('ölçü: yarıçap, çap, açısal metinleri', async () => {
  const { tess, I } = await import('../src/geometry.js');
  const mk = (e) => { const out = []; tess({ type: 'DIMENSION', _native: true, layer: '0', _dimTxt: 2.5, _prec: 0, _dsep: ',', text: '', ...e }, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, out); return out.filter((p) => p.t === 'text').map((p) => p.str); };
  assert.deepStrictEqual(mk({ _kind: 'rad', centerPoint: { x: 0, y: 0 }, arcPoint: { x: 30, y: 40 }, radius: 50 }), ['R50']);
  assert.deepStrictEqual(mk({ _kind: 'dia', centerPoint: { x: 0, y: 0 }, arcPoint: { x: 50, y: 0 }, radius: 50 }), ['Ø100']);
  assert.deepStrictEqual(mk({ _kind: 'ang', centerPoint: { x: 0, y: 0 }, firstPoint: { x: 10, y: 0 }, arcPoint: { x: 0, y: 10 }, textPoint: { x: 7, y: 7 } }), ['90°']);
  assert.deepStrictEqual(mk({ _kind: 'ang', centerPoint: { x: 0, y: 0 }, firstPoint: { x: 10, y: 0 }, arcPoint: { x: 0, y: 10 }, textPoint: { x: -7, y: -7 } }), ['270°']);
  assert.deepStrictEqual(mk({ dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 1234.5, y: 0 }, definitionPoint: { x: 0, y: -10 }, _lfac: 0.001, _prec: 2, _suffix: ' m' }), ['1,23 m']);
});

test('ölçü: yay uzunluğu ve koordinat (ordinat)', async () => {
  const { tess, I } = await import('../src/geometry.js');
  const mk = (e) => { const out = []; tess({ type: 'DIMENSION', _native: true, layer: '0', _dimTxt: 2.5, _prec: 1, _dsep: ',', text: '', ...e }, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, out); return out.filter((p) => p.t === 'text').map((p) => p.str); };
  // R=10, 90° yay -> 15,7
  assert.deepStrictEqual(mk({ _kind: 'arclen', centerPoint: { x: 0, y: 0 }, firstPoint: { x: 10, y: 0 }, arcPoint: { x: 0, y: 10 }, textPoint: { x: 9, y: 9 } }), ['⌒15,7']);
  assert.deepStrictEqual(mk({ _kind: 'ord', _axis: 'X', basePoint: { x: 100, y: 0 }, firstPoint: { x: 350.25, y: 40 }, textPoint: { x: 350, y: 90 } }), ['250,3']);
  assert.deepStrictEqual(mk({ _kind: 'ord', _axis: 'Y', basePoint: { x: 0, y: 0 }, firstPoint: { x: 10, y: -12.5 }, textPoint: { x: 60, y: -12 } }), ['-12,5']);
});

test('FILLET/CHAMFER Polyline: tüm köşeler', async () => {
  const { cornerPolyline } = await import('../src/modify.js');
  const rect = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] };
  const f = cornerPolyline(rect, 'fillet', 10);
  assert.equal(f.done, 4);
  assert.equal(f.e.vertices.length, 8);
  // ilk köşe (0,0): (0,10) → (10,0), CCW dikdörtgende sol dönüş: bulge = tan(π/8)
  assert.ok(Math.abs(f.e.vertices[0].x - 0) < 1e-9 && Math.abs(f.e.vertices[0].y - 10) < 1e-9);
  assert.ok(Math.abs(f.e.vertices[0].bulge - Math.tan(Math.PI / 8)) < 1e-12);
  assert.ok(Math.abs(f.e.vertices[1].x - 10) < 1e-9 && f.e.vertices[1].bulge === 0);
  // R=30: kısa kenar (50) iki köşeye yetmez → bir kısmı atlanır
  const g = cornerPolyline(rect, 'fillet', 30);
  assert.ok(g.skipped > 0 && g.done + g.skipped === 4);
  const c = cornerPolyline({ ...rect, flag: 0 }, 'chamfer', 5, 10);
  assert.equal(c.done, 2); // açık polyline: uç köşeler hariç
  assert.deepEqual([c.e.vertices[1].x, c.e.vertices[1].y], [95, 0]);
  assert.deepEqual([c.e.vertices[2].x, c.e.vertices[2].y], [100, 10]);
});

test('FILLET: doğru–daire ve doğru–yay', async () => {
  const { filletCurves } = await import('../src/modify.js');
  const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
  const line = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 200, y: 0 } };
  const circ = { type: 'CIRCLE', layer: '0', center: { x: 100, y: 35 }, radius: 20 };
  const r = filletCurves(line, [50, 0], circ, [80, 35], 10);
  const dx = Math.sqrt(30 ** 2 - 25 ** 2);
  assert.ok(near(r.center[0], 100 - dx) && near(r.center[1], 10));
  assert.ok(near(r.a.endPoint.x, 100 - dx) && r.a.startPoint.x === 0);
  assert.equal(r.b, null); // daire değişmez
  assert.ok(near(Math.hypot(r.t2[0] - 100, r.t2[1] - 35), 20) && near(Math.hypot(r.t2[0] - r.center[0], r.t2[1] - r.center[1]), 10));
  // yay: üst yarım daire (0..π), sol tarafından seçilir → yay sağ uçtan teğet noktasına kırpılır
  const arc = { type: 'ARC', layer: '0', center: { x: 100, y: 35 }, radius: 20, startAngle: Math.PI, endAngle: 2 * Math.PI * 0.999 };
  const r2 = filletCurves(line, [50, 0], arc, [81, 30], 10);
  assert.ok(r2 && r2.b && r2.arc.radius === 10);
  let sw = r2.arc.endAngle - r2.arc.startAngle; while (sw < 0) sw += 2 * Math.PI;
  assert.ok(sw < Math.PI);
});
