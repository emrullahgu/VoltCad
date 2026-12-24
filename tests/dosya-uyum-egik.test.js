// Dosya uyumu: eğik normalli (OCS) nesneler izdüşüm yerinde çizilir; yakalama, tutamaç, parçalama ve kırpma da aynı yeri kullanmalı
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { tess, I } from '../src/geometry.js';
import { entityShapes, insertShapes, shapeBox, itemSnapPts, endpointsOf } from '../src/snaps.js';
import { entityGrips, stretchByGrips, applyGripOption, gripCenter } from '../src/grips.js';
import { piecesOf, explodeEntity, breakEntity, trimEntity, extendEntity, offsetEntity, filletCurves } from '../src/modify.js';
import { offsetEntities, entityDistance } from '../src/offset2d.js';
import { extendAt, trimMulti, entityEdges } from '../src/trimmodes.js';
import { curveOf, offsetCurve } from '../src/curves.js';
import { boundaryPathOf } from '../src/hatchassoc.js';
import { curveLoopOf } from '../src/region.js';
import { toPolyline, lengthOf, pieceEntity, breakAt } from '../src/cmdgeom.js';
import { radiusInfo, polySegmentAt } from '../src/measuregeom.js';
import { analyzePick, qdimCollect } from '../src/smartdim.js';
import { refPoints, paramOf } from '../src/dimassoc.js';
import { explodePlan } from '../src/commands/explode.js';
import { defsFor } from '../src/props/registry.js';

const N = { x: 0.6, y: 0, z: 0.8 }, V = (x, y, bulge = 0) => ({ x, y, bulge });
const poly = (o = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [V(100, 0), V(110, 0), V(110, 10), V(100, 10)], extrusionDirection: { ...N }, ...o });
const circle = (o = {}) => ({ type: 'CIRCLE', layer: '0', center: { x: 100, y: 0, z: 0 }, radius: 10, extrusionDirection: { ...N }, ...o });
const arc = (o = {}) => circle({ type: 'ARC', startAngle: 0.3, endAngle: 2, ...o });
const box = (pts) => [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...pts.map((p) => p[k % 2])));
const near = (a, b, e = 1e-6, m = '') => { assert.equal(a.length, b.length, m); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= e, `${m} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`)); };
const drawn = (e, doc) => { const o = []; tess(e, { m: I, layer: null, color: null, depth: 0, blocks: doc?.blocks || new Map(), styles: new Map() }, o); return o; };
const ptsOf = (prims) => prims.flatMap((p) => { const r = p.t === 'text' ? [p.x, p.y] : p.t === 'fill' ? p.rings.flat() : p.pts, o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i], r[i + 1]]); return o; });
const dbox = (e, d) => box(ptsOf([e].flat().flatMap((x) => drawn(x, d))));
const shbox = (S) => { const b = S.map(shapeBox); return [Math.min(...b.map((x) => x[0])), Math.min(...b.map((x) => x[1])), Math.max(...b.map((x) => x[2])), Math.max(...b.map((x) => x[3]))]; };
const xy = (g) => [g.x, g.y];
const docOf = (...ents) => { const d = new CadDocument(); d.addEntities('x', ents); return [d, [...d.items.keys()]]; };

test('eğik düzlem: yakalama şekilleri ve noktaları çizilen yerde', () => {
  near(dbox(poly()), [-8, 100, 0, 110]);
  near(shbox(entityShapes(poly())), [-8, 100, 0, 110]);
  near(shbox(entityShapes(circle())), [-8, 90, 8, 110]);
  near(entityShapes(circle())[0].c, [0, 100]);
  const y = poly({ vertices: [V(100, 0, 0.5), V(110, 0), V(110, 10, -0.3), V(100, 10)] });
  near(shbox([...entityShapes(y)].filter((s) => s.t === 'seg')), [-8, 100, 0, 110]);
  const a = arc(), d = ptsOf(drawn(a)), e = endpointsOf(entityShapes(a)[0]).sort((p, q) => p[0] - q[0]);
  near(e.flat(), [d[0], d.at(-1)].sort((p, q) => p[0] - q[0]).flat());
  assert.equal(entityShapes(circle({ extrusionDirection: { x: 1, y: 0, z: 0 } })), null, 'kenardan görünen daire: çizim parçaları kullanılır');
  for (const ek of [{}, { elevation: 5 }]) near(shbox(entityShapes(poly(ek))), dbox(poly(ek)));
  const sn = itemSnapPts(circle(), drawn(circle()));
  near(xy(sn.find((s) => s.k === 'center')), [0, 100]);
  near(box(sn.filter((s) => s.k === 'quad').map(xy)), [-8, 90, 8, 110]);
  const ters = { type: 'TEXT', layer: '0', text: 'A', startPoint: { x: 5, y: 3, z: 0 }, textHeight: 2, extrusionDirection: { x: 0, y: 0, z: -1 } }, dt = drawn(ters)[0];
  near(xy(itemSnapPts(ters, [])[0]), [dt.x, dt.y]); near(xy(entityGrips(ters)[0]), [dt.x, dt.y]);
});

test('eğik düzlem: blok ekleme ve blok içi eğik nesne', () => {
  const [d] = docOf(); d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 5 } }, circle({ center: { x: 3, y: 0, z: 2 } })] });
  const ins = { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 100, y: 0, z: 0 }, extrusionDirection: { ...N } };
  near(shbox(insertShapes(ins, d.blocks).map((s) => s.sh)), dbox(ins, d), 0.02);
  near(xy(entityGrips(ins)[0]), [0, 100]);
  near(xy(itemSnapPts(ins, [])[0]), [0, 100]);
  assert.equal(explodeEntity(d, ins), null, 'eğik blok yerinden oynatılmaz: parçalanmaz');
  d.addEntities('x', [ins]);
  assert.deepEqual(explodePlan(d, [...d.items.keys()]).fail, { tilted: 1 });
  const ters = { ...ins, extrusionDirection: { x: 0, y: 0, z: -1 } };
  near(dbox(explodeEntity(d, ters), d), dbox(ters, d), 0.02);
});

test('eğik düzlem: tutamaç çizilen yerde, esnetme imleci izler', () => {
  near(box(entityGrips(poly()).map(xy)), [-8, 100, 0, 110]);
  near(xy(entityGrips(circle())[0]), [0, 100]);
  const e = poly(), g = entityGrips(e).find((x) => x.k === 'v1');
  assert.ok(stretchByGrips(e, [g], 3, 4));
  near(xy(entityGrips(e).find((x) => x.k === 'v1')), [g.x + 3, g.y + 4]);
  near(e.vertices.filter((_, i) => i !== 1).flatMap((v) => [v.x, v.y]), [100, 0, 110, 10, 100, 10]);
  assert.deepEqual(e.extrusionDirection, N);
  const c = circle(), q = entityGrips(c).find((x) => x.k === 'q1');
  assert.ok(stretchByGrips(c, [q], q.x * 0.5, (q.y - 100) * 0.5)); near([c.radius], [15]);
  assert.equal(gripCenter(circle(), 'q1'), null);
  const a = arc(), s = entityGrips(a).find((x) => x.k === 'end');
  assert.ok(stretchByGrips(a, [s], 1, 1)); near(xy(entityGrips(a).find((x) => x.k === 'end')), [s.x + 1, s.y + 1], 1e-6);
  const v = poly(); assert.ok(applyGripOption(v, 'v0', 'addv', [-4, 95])); near(xy(entityGrips(v).find((x) => x.k === 'v1')), [-4, 95]);
  const yan = circle({ extrusionDirection: { x: 1, y: 0, z: 0 } }), yg = entityGrips(yan);
  assert.equal(stretchByGrips(yan, [yg.find((x) => x.k === 'q1')], 1, 1), false); assert.equal(yan.radius, 10);
  const el = { type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 0, y: 10, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI, extrusionDirection: { ...N } };
  const D = ptsOf(drawn(el)), G = Object.fromEntries(entityGrips(el).map((x) => [x.k, xy(x)]));
  near(G.start, D[0]); near(G.end, D.at(-1)); near(G.q1, D[D.length >> 1]);
});

test('eğik düzlem: parçalama yeri ve 3B konumu korur', () => {
  const [d] = docOf();
  for (const e of [poly(), poly({ elevation: 5 }), poly({ vertices: [V(100, 0, 0.5), V(110, 0), V(110, 10, -0.7), V(100, 10)], flag: 0, elevation: -3 })]) {
    const p = explodeEntity(d, structuredClone(e));
    near(dbox(p), dbox(e), 0.02);
    assert.ok(p.every((x) => x.type === 'LINE' || (x.type === 'ARC' && x.extrusionDirection.x === 0.6 && x.center.z === e.elevation)));
  }
  const L = explodeEntity(d, poly({ elevation: 5 }))[1]; // OCS (110,0,5)→(110,10,5): x = −0,8y + 3, z = 0,6y + 4
  near([L.startPoint.x, L.startPoint.y, L.startPoint.z, L.endPoint.x, L.endPoint.y, L.endPoint.z], [3, 110, 4, -5, 110, 10]);
  assert.equal(L.vertices, undefined);
});

test('eğik düzlem: nesneyi kaydıracak düzenlemeler reddedilir', () => {
  for (const e of [poly(), circle(), arc()]) {
    assert.equal(piecesOf(e), null); assert.equal(breakEntity(e, [-4, 100], [-8, 105]), null); assert.equal(breakAt(e, [-4, 100]), null);
    assert.equal(offsetEntity(e, 1, 50, 50), null); assert.deepEqual(offsetEntities(e, 1, 50, 50), []); assert.ok(Number.isNaN(entityDistance(e, 0, 0)));
    assert.equal(curveLoopOf(e, 0.01), null); assert.equal(trimMulti(e, [[0, 100]], []), null);
  }
  const acik = poly({ flag: 0 }), hat = { type: 'LINE', layer: '0', startPoint: { x: -50, y: 0 }, endPoint: { x: 200, y: 0 } };
  const [d, [id]] = docOf(acik, hat, arc());
  assert.equal(trimEntity(d, id, -4, 100), null); assert.equal(extendEntity(d, id, -8, 100), null); assert.equal(extendAt(acik, -8, 100, []), null);
  assert.equal(extendEntity(d, [...d.items.keys()][2], 0, 100), null);
  assert.equal(filletCurves(circle(), [0, 90], hat, [0, 0], 5), null); assert.equal(pieceEntity(circle(), [0, 90]), null);
  near(shbox2(entityEdges(d.items.get(id))), [-8, 100, 0, 110]);
  const L = lengthOf(poly()); near([L.length], [40]);
});
const shbox2 = (E) => box(E.flatMap((e) => [e.a, e.b]));

test('eğik elips: eğri işlemleri izdüşümde, ötelenmez', () => {
  const el = { type: 'ELLIPSE', layer: '0', center: { x: 5, y: 6, z: 0 }, majorAxisEndPoint: { x: 4, y: 7, z: -3 }, axisRatio: 0.4, startAngle: 0.2, endAngle: 4, extrusionDirection: { ...N } };
  const C = curveOf(el), D = ptsOf(drawn(el));
  near(C.ev(C.t0), D[0]); near(C.ev(C.t1), D.at(-1)); near(C.ev((C.t0 + C.t1) / 2), D[(D.length - 1) / 2]);
  near(ptsOf(drawn(C.make(1, 2)))[0], C.ev(1));
  near(shbox(entityShapes({ ...el, startAngle: 0, endAngle: 2 * Math.PI })), dbox({ ...el, startAngle: 0, endAngle: 2 * Math.PI }), 0.02);
  assert.equal(offsetCurve(el, C, 1, 50, 50), null);
});

test('eğik düzlem: tarama sınırı, polyline dönüşümü, ölçme ve ölçülendirme çizilen yerde', () => {
  for (const e of [poly(), circle()]) near(box(boundaryPathOf(e).vertices.map(xy)), dbox(e), 0.02);
  near(dbox(toPolyline(arc())), dbox(arc()), 0.02);
  near(radiusInfo(circle()).center, [0, 100]); assert.equal(radiusInfo(circle()).r, 10);
  const s = polySegmentAt(poly(), [-4, 110.2]); near([...s.a, ...s.b], [0, 110, -8, 110]);
  near(analyzePick(circle(), [0, 90]).center, [0, 100]); assert.equal(analyzePick(arc(), [0, 90]), null);
  near(box(qdimCollect([poly()]).points), [-8, 100, 0, 110]);
  near(box(refPoints(poly()).map(xy)), [-8, 100, 0, 110]); near(xy(refPoints(circle())[0]), [0, 100]); assert.equal(refPoints(circle())[0].r, 10);
  near([paramOf(poly(), [-4, 110]).t, paramOf(poly(), [-4, 110]).d], [1.5, 0]);
});

test('eğik düzlem: Özellikler merkezi çizilen yerde gösterir ve oraya yazar', () => {
  const c = { toU: (p) => p, toW: (p) => p, ua: 0 }, F = defsFor('CIRCLE'), f = (k) => F.find((x) => x.key === k), e = circle();
  near([f('centerX').get(e, c), f('centerY').get(e, c)], [0, 100]);
  f('centerX').set(e, 4, c); near([f('centerX').get(e, c), f('centerY').get(e, c)], [4, 100]);
});

test('eğik düzlem: hesap modülleri polyline sınırını çizilen yerde okur', async () => {
  const { flatToWorld, worldVerts } = await import('../src/geometry.js');
  const { entityRectFrame } = await import('../src/earthgrid.js');
  const { entityPts } = await import('../src/ext/emergency.js');
  near(box(worldVerts(poly()).map(xy)), [-8, 100, 0, 110]);
  const e = poly({ vertices: [V(100, 0, 0.5), V(110, 0), V(110, 10), V(100, 10)] }); near(box(worldVerts(e).map(xy)), dbox(e), 0.02);
  assert.deepEqual(worldVerts({ ...e, extrusionDirection: { x: 0, y: 0, z: -1 } })[0], { x: -100, y: 0, b: -0.5 });
  const r = entityPts(poly(), true); near([Math.min(...r.filter((_, i) => !(i % 2))), Math.max(...r.filter((_, i) => i % 2))], [-8, 110]);
  assert.deepEqual(flatToWorld({ type: 'LINE', extrusionDirection: N }, [1, 2]), [1, 2]);
  const f = entityRectFrame(poly()); near([Math.min(f.o[0] ?? f.o.x), Math.min(f.o[1] ?? f.o.y)].map((v) => Math.abs(v) > 200 ? NaN : 0), [0, 0]);
});
