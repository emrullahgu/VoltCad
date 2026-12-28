// Üç boyut bulguları: kapalı boşluklu kesit, kendini kesen süpürme / yüz ağı, uzak koordinat, yükseklik, eğik elips,
// gizlenen nesne, düzgün yüzeyin tel görünümü, çizimler arası kesit, Z'li blok ekleme, görünmez katı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { CadDocument } from '../src/document.js';
import { collect3D, Viewer3D } from '../src/view3d.js';
import { registry } from '../src/ext-api.js';
import { box } from '../src/kernel3d/mesh.js';
import { makeSolidEntity, solidInfo } from '../src/kernel3d/api.js';
import { csgBoolean } from '../src/kernel3d/csg.js';
import { primitiveEntity } from '../src/ext/solid3dcmds.js';
import { extrudeCommand, revolveCommand, solidToFaces, polyfaceFromRaw, restoreSolids } from '../src/ext/solid3d.js';
import { sweepCommand } from '../src/ext/sweeptray.js';
import { convToSolidCommand } from '../src/ext/solidface.js';
import { section2dCommand, flatshotCommand, sectionState } from '../src/ext/section3d.js';
import { regionCommand, unionCommand, subtractCommand, intersectCommand, restoreRegions } from '../src/ext/region.js';
import { array3Command, arrayRect3, arrayPolar3 } from '../src/ext/solid3dmore.js';
import { zPlane, ringArea, triangulateRegion } from '../src/section3d.js';
import { NAMED_VIEWS } from '../src/hlr.js';
import { entityFromRaw } from '../src/dxfpass.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ringArea2D } from '../src/geom/bvh.js';
import { tess, I } from '../src/geometry.js';
import * as THREE from 'three';

const near = (a, b, tol = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (±${tol})`);
const B = { layer: '0', colorIndex: 256 };
const P3 = (x, y, z = 0) => ({ x, y, z });
const rect = (x0, y0, x1, y1, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: 1, elevation: 0, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 })), ...o });
const path = (...p) => ({ type: 'LWPOLYLINE', ...B, flag: 0, elevation: 0, vertices: p.map(([x, y]) => ({ x, y, bulge: 0 })) });
const cube = (x, y, z, s = 10) => makeSolidEntity(box(x, y, z, x + s, y + s, z + s), B);
const docOf = (...e) => { const doc = new CadDocument(); return { doc, ids: doc.addEntities('x', e) }; };
const all = (doc, type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === type);
const sec = (doc, z, o) => section2dCommand(doc, zPlane(z), { manifold: null, ...o });
const hollow = () => makeSolidEntity(csgBoolean('subtract', [box(0, 0, 0, 10, 10, 10), box(2, 2, 2, 8, 8, 8)]).mesh, B);
const kirpma = (doc, z) => { // görüntüleyicinin kesit kapağı (WebGL'siz)
  const v = Object.create(Viewer3D.prototype);
  v.section = new THREE.Group(); v.box = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(50, 50, 50));
  v.clip = { on: true, z, plane: null }; v.sectionCaps = true; v.render = () => {};
  v._secPrep(collect3D(doc, () => '#ff0000').faces); v._buildSection();
  return v.sectionArea;
};

test('kapalı boşluklu katının kesiti boşluğu doldurmaz: 100 − 36 = 64 (KESIT2B, blok içi, 3B kapak)', async () => {
  const e = hollow();
  near(solidInfo(e).volume, 784);
  const a = docOf(e), r = await sec(a.doc, 5);
  near(r.res.area, 64); assert.equal(all(a.doc, 'HATCH').length, 1); assert.equal(all(a.doc, 'HATCH')[0].numberOfBoundaryPaths, 2);
  const b = docOf(e); near(kirpma(b.doc, 5), 64);
  // blok içinde, boşluğu tam dolduran ayrı katıyla: 64 + 36 = 100
  const c = new CadDocument();
  c.blocks.set('K', { name: 'K', basePoint: P3(0, 0), entities: [hollow()] });
  c.blocks.set('D', { name: 'D', basePoint: P3(0, 0), entities: [hollow(), makeSolidEntity(box(2, 2, 2, 8, 8, 8), B)] });
  c.addEntities('i', [{ type: 'INSERT', ...B, name: 'K', insertionPoint: P3(0, 0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  near(kirpma(c, 5), 64); near((await sec(c, 5)).res.area, 64);
  const d = new CadDocument(); d.blocks.set('D', c.blocks.get('D'));
  d.addEntities('i', [{ type: 'INSERT', ...B, name: 'D', insertionPoint: P3(0, 0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  near(kirpma(d, 5), 100); near((await sec(d, 5)).res.area, 100);
  // iç içe ayrı katılar (yalıtım içinde iletken) birbirini delmez
  const f = docOf(cube(0, 0, 0), makeSolidEntity(box(2, 2, 2, 8, 8, 8), B));
  near(kirpma(f.doc, 5), 136); near((await sec(f.doc, 5)).res.area, 136);
});

test('SUPUR: kendini kesen yol reddedilir, profil silinmez; kesmeyen yollar geçer', async () => {
  const s = docOf(rect(30, 10, 34, 14), path([0, 0], [20, 0], [20, 20], [10, 20], [10, -10]));
  const r = await sweepCommand(s.doc, [s.ids[0]], s.ids[1]);
  assert.equal(r.ok, false); assert.match(r.msg, /kes/); assert.ok(s.doc.items.has(s.ids[0])); assert.equal(all(s.doc, 'VSOLID').length, 0);
  // uçta 1 birim boşluk: geçerli (yol boyu 20+20+10+15 = 65 → 16 × 65)
  const g = docOf(rect(30, 10, 34, 14), path([0, 0], [20, 0], [20, 20], [10, 20], [10, 5]));
  const q = await sweepCommand(g.doc, [g.ids[0]], g.ids[1]);
  assert.equal(q.ok, true, q.msg); near(solidInfo(g.doc.items.get(q.ids[0]).e).volume, 1040, 1e-6);
  // kapalı kare yol ve daire yolu: komşu parçalar kesişme sayılmaz
  const k = docOf(rect(30, 10, 34, 14), rect(0, 0, 40, 40)), k1 = await sweepCommand(k.doc, [k.ids[0]], k.ids[1]);
  assert.equal(k1.ok, true, k1.msg); near(solidInfo(k.doc.items.get(k1.ids[0]).e).volume, 16 * 160, 1e-6);
  const c = docOf(rect(30, 10, 34, 14), { type: 'CIRCLE', ...B, center: P3(0, 0), radius: 5 }), c1 = await sweepCommand(c.doc, [c.ids[0]], c.ids[1]);
  assert.equal(c1.ok, true, c1.msg);
  // başa dönen açık kare yol kapalı yol sayılır
  const u = docOf(rect(30, 10, 34, 14), path([0, 0], [40, 0], [40, 40], [0, 40], [0, 0])), u1 = await sweepCommand(u.doc, [u.ids[0]], u.ids[1]);
  assert.equal(u1.ok, true, u1.msg); near(solidInfo(u.doc.items.get(u1.ids[0]).e).volume, 16 * 160, 1e-6);
});

test('CONVTOSOLID: kesişen kabuklar reddedilir, yüzler kalır; ayrık, üstüne oturan ve iç içe kabuklar çevrilir', async () => {
  const conv = async (...m) => { const s = docOf(...m.flatMap((x) => solidToFaces(makeSolidEntity(x, B)))); return { ...s, n: s.ids.length, r: await convToSolidCommand(s.doc, s.ids) }; };
  const a = await conv(box(0, 0, 0, 10, 10, 10), box(5, 0, 0, 15, 10, 10));
  assert.equal(a.r.ok, false, a.r.msg); assert.equal(all(a.doc, '3DFACE').length, a.n);
  const b = await conv(box(0, 0, 0, 10, 10, 10), box(5, 3, 3, 15, 6, 6)); assert.equal(b.r.ok, false, b.r.msg);
  for (const [x, v] of [[[box(0, 0, 0, 10, 10, 10), box(20, 0, 0, 30, 10, 10)], 2000], [[box(0, 0, 0, 10, 10, 10), box(2, 2, 2, 8, 8, 8)], 784], [[box(0, 0, 0, 10, 10, 10), box(2, 2, 10, 5, 5, 12)], 1018]]) {
    const c = await conv(...x); assert.equal(c.r.ok, true, c.r.msg); near(solidInfo(c.doc.items.get(c.r.ids[0]).e).volume, v, 1e-6);
  }
});

test('uzak koordinatta kesit alanı ve tarama kaybolmaz', async () => {
  const X = 500000000, Y = 4500000000, s = docOf(cube(X, Y, 0)), r = await sec(s.doc, 5);
  near(r.res.area, 100, 1e-6); assert.equal(all(s.doc, 'HATCH').length, 1);
  near(ringArea([[X, Y], [X + 10, Y], [X + 10, Y + 10], [X, Y + 10]]), 100);
  near(triangulateRegion([[X, Y], [X + 10, Y], [X + 10, Y + 10], [X, Y + 10]], [[[X + 2, Y + 2], [X + 8, Y + 2], [X + 8, Y + 8], [X + 2, Y + 8]]]).reduce((a, q) => a + Math.abs(ringArea(q)), 0), 64, 1e-6);
});

test('REGION yüksekliği korunur: EXTRUDE, parçalama, DXF; farklı yükseklikler birleşmez', async () => {
  const s = docOf(rect(0, 0, 10, 10, { elevation: 100 })), r = regionCommand(s.doc, s.ids);
  const e = s.doc.items.get(r.ids[0]).e;
  assert.equal(e.elevation, 100);
  for (const p of registry.exploders.REGION(s.doc, e)) assert.equal(p.elevation, 100);
  const x = await extrudeCommand(s.doc, r.ids, 10);
  assert.deepEqual(solidInfo(s.doc.items.get(x.ids[0]).e).bbox, [0, 0, 100, 10, 10, 110]);
  // uç uca çizgiler: hepsi aynı yükseklikte olmalı
  const L = (a, b) => ({ type: 'LINE', ...B, startPoint: P3(...a), endPoint: P3(...b) });
  const sq = (z) => [L([0, 0, z], [10, 0, z]), L([10, 0, z], [10, 10, z]), L([10, 10, z], [0, 10, z]), L([0, 10, z], [0, 0, z])];
  const l = docOf(...sq(7)); assert.equal(l.doc.items.get(regionCommand(l.doc, l.ids).ids[0]).e.elevation, 7);
  const two = docOf(...sq(0), ...sq(5)), t2 = regionCommand(two.doc, two.ids);
  assert.deepEqual(t2.ids.map((i) => two.doc.items.get(i).e.elevation || 0).sort(), [0, 5]);
  const mix = docOf(...sq(0).slice(0, 2), ...sq(5).slice(2)); assert.equal(regionCommand(mix.doc, mix.ids).ok, false); assert.equal(mix.doc.order.length, 4);
  const slope = docOf(L([0, 0, 0], [10, 0, 0]), L([10, 0, 0], [10, 10, 5]), L([10, 10, 5], [0, 0, 0])); assert.equal(regionCommand(slope.doc, slope.ids).ok, false);
  // ters OCS (0,0,−1): WCS yüksekliği −3
  const back = docOf({ type: 'CIRCLE', ...B, center: P3(-5, 0, 3), radius: 2, extrusionDirection: P3(0, 0, -1) }); assert.equal(back.doc.items.get(regionCommand(back.doc, back.ids).ids[0]).e.elevation, -3);
  // boolean yalnız aynı düzlemde
  const m = docOf(rect(0, 0, 10, 10), rect(5, 0, 15, 10, { elevation: 100 })), ids = regionCommand(m.doc, m.ids).ids;
  for (const q of [unionCommand(m.doc, ids), intersectCommand(m.doc, ids), subtractCommand(m.doc, [ids[0]], [ids[1]])]) assert.equal(q.ok, false, q.msg);
  assert.equal(all(m.doc, 'REGION').length, 2);
  // DXF: halkalar yüksekliğiyle yazılır, geri kurulan bölge aynı yükseklikte
  const w = docOf(rect(0, 0, 10, 10, { elevation: 100 })); regionCommand(w.doc, w.ids);
  assert.match(writeDxf2004(w.doc), /\r?\n\s*38\r?\n100(\.0*)?\r?\n/);
  const back2 = docOf(rect(0, 0, 10, 10, { elevation: 100, _region: 'R1|0|1' })); assert.equal(restoreRegions(null, back2.doc), 1); assert.equal(all(back2.doc, 'REGION')[0].elevation, 100);
});

test('eğik elips düzleştirilmez: EXTRUDE, REVOLVE, SWEEP ve REGION kaynağı silmeden reddeder', async () => {
  const el = (n) => ({ type: 'ELLIPSE', ...B, center: P3(0, 0), majorAxisEndPoint: P3(10, 0), axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2, extrusionDirection: n });
  const n = P3(0, 0.866025403784439, 0.5);
  for (const f of [(d, i) => extrudeCommand(d, i, 10), (d, i) => revolveCommand(d, i, [0, 20], [1, 20]), (d, i) => sweepCommand(d, i, i[1]), (d, i) => regionCommand(d, [i[0]])]) {
    const s = docOf(el(n), { type: 'LINE', ...B, startPoint: P3(0, 0), endPoint: P3(0, 50) }), r = await f(s.doc, f.length && s.ids);
    assert.equal(r.ok, false, r.msg); assert.equal(all(s.doc, 'ELLIPSE').length, 1);
  }
  const f = docOf(el(P3(0, 0, 1))); near(solidInfo(f.doc.items.get((await extrudeCommand(f.doc, f.ids, 10)).ids[0]).e).volume, 500 * Math.PI, 1e-6);
});

test('HIDEOBJECTS: gizlenen katı 3B görünümde, kesitte ve FLATSHOT\'ta yoktur', async () => {
  const c = cizim(), [, b] = c.doc.addEntities('x', [cube(0, 0, 0), cube(20, 0, 0)]);
  c.ed.sel.add(b); c.go('HIDEOBJECTS');
  assert.ok(c.doc._isoHidden.has(b));
  assert.equal(collect3D(c.doc, () => 'k').stats.vsolids, 1);
  const f = await flatshotCommand(c.doc, NAMED_VIEWS.top); assert.equal(f.res.visible.length, 4);
  near((await sec(c.doc, 5)).res.area, 100);
  c.go('UNISOLATEOBJECTS'); assert.equal(collect3D(c.doc, () => 'k').stats.vsolids, 2);
});

test('küre ve simit tel kafeste görünür; kutuda fazladan kenar çıkmaz', () => {
  const edges = (e) => [...collect3D(docOf(e).doc, () => 'k').edges.values()].flat();
  const kure = edges(primitiveEntity('sphere', { r: 10 }, [0, 0, 0], { segments: 64, props: B }));
  assert.ok(kure.length > 0);
  for (let i = 0; i < kure.length; i += 3) near(Math.hypot(kure[i], kure[i + 1], kure[i + 2]), 10, 1e-6);
  const ext = [0, 1, 2].map((k) => Math.max(...kure.filter((_, i) => i % 3 === k))); for (const v of ext) near(v, 10, 0.05);
  assert.ok(edges(primitiveEntity('torus', { R: 10, r: 2 }, [0, 0, 0], { segments: 64, props: B })).length > 0);
  assert.equal(edges(cube(0, 0, 0)).length, 12 * 6);
});

test('kesit düzlemi başka çizime geçmez', () => {
  const v = { doc: null, clip: { on: false, z: 0, plane: null } }, add = registry.view3dAddons.find((f) => String(f).includes('synced')), ad = add(v);
  v.setClip = (on, z) => { v.clip = { on: !!on, z: +z, plane: null }; ad.onSection(); };
  v.setSectionPlane = (p, on = true) => { v.clip = { on: !!on, z: v.clip.z, plane: p }; ad.onSection(); };
  const build = (d) => { v.doc = d; ad.onSection(); ad.onBuild(); };
  const A = new CadDocument(), Bd = new CadDocument(), C = new CadDocument(); C._section3d = { on: false, plane: null, z: 3 };
  build(A); v.setClip(true, 5); assert.equal(sectionState(A).z, 5);
  build(Bd); assert.equal(v.clip.on, false); ad.onSection(); assert.equal(sectionState(Bd), null);
  build(A); assert.equal(v.clip.on, true); assert.equal(v.clip.z, 5); build(A); assert.equal(v.clip.on, true, 'aynı çizim yenilenince kesit kalır');
  build(C); assert.equal(v.clip.on, false);
  ad.dispose();
});

test('-INSERT ekleme noktasının Z\'si, -BLOCK taban noktasının Z\'si uygulanır', () => {
  const zs = (c) => { const f = [...collect3D(c.doc, () => 'k').faces.values()].flat().filter((_, i) => i % 3 === 2); return [Math.min(...f), Math.max(...f)]; };
  const c = cizim(), [a] = c.doc.addEntities('x', [cube(0, 0, 0)]);
  c.ed.sel.add(a); c.go('-BLOCK', 'P', '0,0', '-INSERT', 'P', '0,0,100', '', '', '');
  assert.deepEqual(zs(c), [100, 110]);
  c.go('U', '-INSERT', '*P', '0,0,100', '1', '0'); assert.deepEqual(zs(c), [100, 110], 'parçalanarak');
  const d = cizim(), [b] = d.doc.addEntities('x', [cube(0, 0, 50)]);
  d.ed.sel.add(b); d.go('-BLOCK', 'Q', '0,0,50', '-INSERT', 'Q', '0,0,100', '', '', '');
  assert.deepEqual(zs(d), [100, 110], 'tabanın Z\'si düşülür');
  d.go('U', '-INSERT', 'Q', '0,0', '', '', ''); assert.deepEqual(zs(d), [0, 10]);
});

test('görünmez katı DXF\'ten görünür dönmez; renk kitabı adı da kalır', () => {
  const s = docOf({ ...cube(0, 0, 0), isVisible: false, colorIndex: 257, color: 0x112233, colorName: 'KİTAP$R1' }), L = writeDxf2004(s.doc).split(/\r?\n/), T = [];
  for (let i = 0; i + 1 < L.length; i += 2) T.push([parseInt(L[i], 10), L[i + 1].trim()]);
  const recs = []; for (const q of T) { if (q[0] === 0) recs.push([]); recs.at(-1)?.push(q); }
  const k = recs.findIndex((r) => r[0][1] === 'POLYLINE'), sub = []; for (let i = k + 1; recs[i][0][1] === 'VERTEX'; i++) sub.push(recs[i]);
  const e = entityFromRaw('POLYLINE', 'AB', recs[k]);
  assert.equal(e.isVisible, false);
  e._pass = { raw: recs[k], sub }; e._vsolid = 'S1|0|1'; assert.ok(polyfaceFromRaw(recs[k], sub));
  const d = docOf(e).doc; assert.equal(restoreSolids(null, d), 1);
  const o = all(d, 'VSOLID')[0]; assert.equal(o.isVisible, false); assert.equal(o.colorName, 'KİTAP$R1'); const g = docOf(rect(0, 0, 1, 1, { colorName: 'KİTAP$R1', transparencyType: 1 })), q = g.doc.items.get(regionCommand(g.doc, g.ids).ids[0]).e; assert.deepEqual([q.colorName, q.transparencyType], ['KİTAP$R1', 1]); assert.equal(collect3D(d, () => 'k').stats.faces, 0);
});

test('FLATSHOT: özellik açısı büyük olsa da dış çizgi kaybolmaz', async () => {
  const s = docOf(cube(0, 0, 0)), r = await flatshotCommand(s.doc, NAMED_VIEWS.top, { featureAngle: 100 });
  assert.equal(r.ok, true, r.msg); assert.equal(r.res.visible.length, 4);
  near(r.res.visible.reduce((a, q) => a + Math.hypot(q[2] - q[0], q[3] - q[1]), 0), 40);
  assert.equal((await flatshotCommand(docOf(cube(0, 0, 0)).doc, NAMED_VIEWS.front, { featureAngle: 100 })).res.visible.length, 4);
});

test('3DARRAY: uzak koordinatta küçük aralık kabul edilir, üst üste binen dizi yine reddedilir', () => {
  const X = 500000000, Y = 4500000000, s = docOf(cube(X, Y, 0));
  const r = array3Command(s.doc, s.ids, arrayRect3(1, 1, 2, 0, 0, 3)); assert.equal(r.ok, true, r.msg);
  assert.equal(solidInfo(s.doc.items.get(r.ids[0]).e).bbox[2], 3);
  const mid = [X + 5, Y + 5, 5];
  assert.equal(array3Command(s.doc, s.ids, arrayPolar3(4, Math.PI * 2, mid, [0, 0, 1], { rotate: false, mid })).ok, false);
  const y = docOf(cube(0, 0, 0)); assert.equal(array3Command(y.doc, y.ids, arrayPolar3(4, Math.PI * 2, [5, 5, 0], [0, 0, 1], { rotate: false, mid: [5, 5, 5] })).ok, false);
});

test('uzak koordinatta küçük katı planda, kısa yol süpürmede ve 2B halka alanında kaybolmaz', async () => {
  const X = 500000000, Y = 4500000000, c = docOf(cube(X, Y, 0, 3)), pr = [];
  tess(c.doc.items.get(c.ids[0]).e, { m: I, layer: null, color: null, blocks: c.doc.blocks, depth: 0 }, pr);
  const xs = pr.flatMap((p) => [...p.pts].filter((_, i) => i % 2 === 0)); assert.equal(Math.max(...xs) - Math.min(...xs), 3);
  const s = docOf(rect(0, 0, 0.1, 0.1), path([X, Y], [X + 0.25, Y])), r = await sweepCommand(s.doc, [s.ids[0]], s.ids[1]);
  assert.equal(r.ok, true, r.msg); near(solidInfo(s.doc.items.get(r.ids[0]).e).volume, 0.0025, 1e-6);
  near(ringArea2D([X, Y, X + 10, Y, X + 10, Y + 10, X, Y + 10]), 100);
});
