// r6: ilişkili tarama yalnız kendi sınır nesnelerinden yeniden kurulur (src/hatchregen.js) — gerçek commit akışıyla
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { findRegionAt } from '../src/hatchassoc.js';
import { hatchNetArea } from '../src/hatchgeom.js';
import { buildHatches, currentHatchSettings } from '../src/ext/hatch2.js';

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b }, endPoint: { x: c, y: d } });
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const R = (a, b, c, d) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const mk = (es) => { const d = new CadDocument(); d.addEntities('x', es); return d; };
const PI = Math.PI, V = [-1000, -1000, 5000, 5000];
const mv = (dx, dy) => [1, 0, 0, 1, dx, dy];
const ids = (d, f) => [...d.items.values()].filter((q) => f(q.e)).map((q) => q.id);
const area = (d, h) => hatchNetArea(d.items.get(h).e);
const linked = (d, h) => !!d.items.get(h).e._hassoc;

function hatch(doc, pts) {
  const ed = { doc, r: { viewRect: () => V }, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) };
  const rings = pts.map(([x, y]) => { const r = findRegionAt(doc, x, y, { view: V, nested: true }); return Object.assign(Array.from(r.outer), { seed: [x, y], bv: r.outer.bv, sources: r.outer.sources, islands: r.islands, texts: r.texts }); });
  return doc.addEntities('h', buildHatches(ed, { rings, res: { ...currentHatchSettings(), kind: 'solid', style: 0, assoc: true }, keep: true }))[0];
}

test('sonradan çizilen çizgi ve odaya taşınan nesne ilişkili taramayı bölmez', () => {
  const d = mk([R(0, 0, 100, 100)]), h = hatch(d, [[20, 50]]);
  d.addEntities('l', [L(50, -10, 50, 110), C(80, 80, 5)]);
  d.modifyIds('s', ids(d, (e) => e.type === 'LWPOLYLINE'), (e) => { e.vertices[1].x = e.vertices[2].x = 120; });
  near(area(d, h), 12000); assert.ok(linked(d, h));
});

test('ada: seçim noktasının üstüne, duvarın üstüne, oda dışına ve geri taşınır', () => {
  const d = mk([R(0, 0, 100, 100), C(50, 50, 10)]), h = hatch(d, [[20, 50]]), c = ids(d, (e) => e.type === 'CIRCLE');
  d.transformIds('m', c, mv(-30, 0)); near(area(d, h), 1e4 - 100 * PI);
  d.transformIds('m', c, mv(80, 0)); near(area(d, h), 1e4 - 50 * PI);
  d.transformIds('m', c, mv(300, 0)); near(area(d, h), 1e4);
  d.transformIds('m', c, mv(-350, 0)); near(area(d, h), 1e4 - 100 * PI);
  assert.ok(linked(d, h));
  for (let i = 0; i < 4; i++) d.undo();
  near(area(d, h), 1e4 - 100 * PI);
});

test('duvar seçim noktasını geçince tarama kendi odasında kalır', () => {
  const d = mk([R(0, 0, 100, 100), L(50, 0, 50, 100)]), h = hatch(d, [[30, 50]]);
  d.transformIds('m', ids(d, (e) => e.type === 'LINE'), mv(-30, 0)); near(area(d, h), 2000);
  const d2 = mk([L(-500, 0, 500, 0), L(-500, 100, 500, 100), L(0, -50, 0, 150), L(100, -50, 100, 150)]), h2 = hatch(d2, [[80, 50]]);
  d2.transformIds('m', ids(d2, (e) => e.startPoint?.x === 100), mv(-50, 0)); near(area(d2, h2), 5000);
});

test('iki ayrı seçimin arasındaki duvar kaldırılınca bölge bir kez taranır', () => {
  const d = mk([R(0, 0, 100, 100), L(50, 0, 50, 100)]), h = hatch(d, [[20, 50], [80, 50]]);
  near(area(d, h), 1e4);
  d.transformIds('m', ids(d, (e) => e.type === 'LINE'), mv(500, 0));
  near(area(d, h), 1e4); assert.equal(d.items.get(h).e.boundaryPaths.length, 1);
});

test('köşe yuvarlatma: aynı adımda eklenen yay sınıra girer; geri al', () => {
  const d = mk([L(0, 0, 100, 0), L(100, 0, 100, 100), L(100, 100, 0, 100), L(0, 100, 0, 0)]), h = hatch(d, [[50, 50]]);
  const [a, b] = ids(d, (e) => e.type === 'LINE'), ea = structuredClone(d.items.get(a).e), eb = structuredClone(d.items.get(b).e);
  const arc = { type: 'ARC', layer: '0', colorIndex: 256, center: { x: 80, y: 20 }, radius: 20, startAngle: -PI / 2, endAngle: 0 };
  d.commit('f', [{ id: a, before: ea, after: { ...structuredClone(ea), endPoint: { x: 80, y: 0 } } }, { id: b, before: eb, after: { ...structuredClone(eb), startPoint: { x: 100, y: 20 } } }, { id: 987654, before: null, after: arc }]);
  near(area(d, h), 1e4 - 400 + 100 * PI); assert.ok(linked(d, h));
  assert.equal(d.items.get(h).e._hassoc.b.length, 5);
  d.undo(); near(area(d, h), 1e4);
});

test('sınırın katmanı kapalıyken taşınınca ilişki kopmaz', () => {
  const e = R(0, 0, 100, 100); e.layer = 'DUVAR';
  const d = mk([e]), h = hatch(d, [[50, 50]]);
  Object.assign(d.layers.get('DUVAR'), { visible: false, off: true });
  d.transformIds('m', ids(d, (x) => x.type === 'LWPOLYLINE'), mv(10, 0));
  assert.ok(linked(d, h)); assert.equal(d.items.get(h).bbox[0], 10);
});

test('blok (xref) içindeki duvarlar: ölçeklenince ve taşınınca tarama izler', () => {
  const d = mk([]);
  d.blocks.set('OFIS', { name: 'OFIS', basePoint: { x: 0, y: 0 }, entities: [L(0, 0, 100, 0), L(100, 0, 100, 100), L(100, 100, 0, 100), L(0, 100, 0, 0)] });
  d.addEntities('i', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'OFIS', insertionPoint: { x: 10, y: 10 }, xScale: 1, yScale: 1, rotation: 0 }]);
  const h = hatch(d, [[50, 50]]), i = ids(d, (e) => e.type === 'INSERT');
  d.transformIds('m', i, mv(10, 0)); near(area(d, h), 1e4);
  d.modifyIds('s', i, (e) => { e.xScale = 2; }); near(area(d, h), 2e4);
  assert.ok(linked(d, h));
});

test('400 taramalı kat planı tümüyle taşınınca bölgeler yeniden aranmaz', () => {
  const es = [];
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) es.push(R(i * 100, j * 100, i * 100 + 90, j * 100 + 90), C(i * 100 + 45, j * 100 + 45, 10));
  const d = mk(es), hs = [];
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) hs.push(hatchFast(d, i * 100, j * 100));
  const t0 = performance.now();
  d.transformIds('m', [...d.items.keys()], mv(10, 20));
  assert.ok(performance.now() - t0 < 8000, `${performance.now() - t0} ms`); // eskiden ~20 sn
  for (const h of [hs[0], hs[399]]) { near(area(d, h), 8100 - 100 * PI); assert.ok(linked(d, h)); }
  assert.deepEqual(d.items.get(hs[399]).e._hassoc.s[0], [1913, 1923]);
  // sonra düzenlenince tohum yeni yerindedir
  const c = ids(d, (e) => e.type === 'CIRCLE' && e.center.x === 1955 && e.center.y === 1965);
  d.modifyIds('r', c, (e) => { e.radius = 20; }); near(area(d, hs[399]), 8100 - 400 * PI);
});
function hatchFast(d, x, y) { // görünüm yalnız bu oda
  const ed = { doc: d, r: { viewRect: () => [x, y, x + 90, y + 90] }, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) };
  const r = findRegionAt(d, x + 3, y + 3, { view: [x, y, x + 90, y + 90], nested: true });
  return d.addEntities('h', buildHatches(ed, { rings: [Object.assign(Array.from(r.outer), { seed: [x + 3, y + 3], bv: r.outer.bv, sources: r.outer.sources, islands: r.islands })], res: { ...currentHatchSettings(), kind: 'solid', style: 0, assoc: true }, keep: true }))[0];
}
