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

// ---------------------------------------------------------------- nesne seçerek tarama
const { hatchTool } = await import('../src/ext/hatch3.js');
const { setSysvar } = await import('../src/ext-api.js');
const { regionCommand, subtractCommand } = await import('../src/ext/region.js');
async function hatchSelected(d, sel) {
  const ed = { doc: d, sel: new Set(sel), app: { message() {} }, r: { viewRect: () => V, view: { s: 1 } }, tol: () => 1, hitTest: () => null, setPrompt() {}, selectionChanged() {}, finishTool() {}, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) };
  setSysvar('HPISLANDDETECTION', 0); setSysvar('HPNAME', 'SOLID');
  const t = hatchTool(ed, { dialog: false });
  await t.finish();
  return ids(d, (e) => e.type === 'HATCH').at(-1);
}

test('nesne seçerek: dört çizgi + içteki daire + yazı; ada boş, seçilmeyen nesne yok sayılır, ilişki sürer', async () => {
  const d = mk([L(-20, 0, 120, 0), L(100, -20, 100, 120), L(120, 100, -20, 100), L(0, 120, 0, -20), C(50, 50, 10), C(20, 80, 5)]);
  const sel = ids(d, (e) => e.type === 'LINE' || e.radius === 10), h = await hatchSelected(d, sel);
  near(area(d, h), 1e4 - 100 * PI); assert.ok(linked(d, h));
  d.transformIds('m', ids(d, (e) => e.type === 'LINE' && e.startPoint.x === 100), mv(20, 0)); near(area(d, h), 12000 - 100 * PI);
  d.modifyIds('r', ids(d, (e) => e.radius === 10), (e) => { e.radius = 20; }); near(area(d, h), 12000 - 400 * PI);
});

test('nesne seçerek: bölmeli oda, delikli bölge ve blok; açık çizgiler tarama oluşturmaz', async () => {
  const d = mk([L(0, 0, 100, 0), L(100, 0, 100, 100), L(100, 100, 0, 100), L(0, 100, 0, 0), L(30, 0, 30, 100)]);
  near(area(d, await hatchSelected(d, ids(d, () => true))), 1e4);
  const g = mk([R(0, 0, 100, 100), C(50, 50, 10)]), r = regionCommand(g, ids(g, () => true)), s = subtractCommand(g, [r.ids[0]], [r.ids[1]]);
  const h = await hatchSelected(g, [s.id]); near(area(g, h), 1e4 - 100 * PI);
  g.transformIds('m', [s.id], mv(7, 0)); assert.equal(g.items.get(h).bbox[0], 7); assert.ok(linked(g, h));
  const o = mk([L(0, 0, 100, 0), L(100, 0, 100, 100)]);
  assert.equal(await hatchSelected(o, ids(o, () => true)), undefined);
});

// ---------------------------------------------------------------- çoklu HATCHEDIT ve toplam alan
const { applyHatchEdits, fieldsFor } = await import('../src/ext/hatch2.js');
const { boundaryPathOf } = await import('../src/hatchassoc.js');
const { hatchSettingsOf } = await import('../src/hatchpat.js');
const { propsModel } = await import('../src/props/model.js');
const { entArea } = await import('../src/qprops.js');
const EDH = (d) => ({ doc: d, sel: new Set(), app: { message() {} }, r: { viewRect: () => V }, selectionChanged() {} });

test('HATCHEDIT birden çok tarama: yalnız değiştirilen ayar geçer, farklı desen/ölçek/açı/gradyan korunur', () => {
  const base = { ...currentHatchSettings(), originMode: 'current', style: 0, assoc: false, separate: false };
  const mkH = (x, o) => { const p = [boundaryPathOf(R(x, 0, x + 10, 10))]; return { type: 'HATCH', layer: '0', colorIndex: 256, ...fieldsFor({ ...base, ...o }, p) }; };
  const d = new CadDocument();
  const hs = d.addEntities('h', [mkH(0, { kind: 'pattern', patternName: 'ANSI31', scale: 1, angle: 0 }), mkH(20, { kind: 'pattern', patternName: 'ANSI37', scale: 3, angle: 30 }), mkH(40, { kind: 'solid' }), mkH(60, { kind: 'gradient', gradient: { name: 'LINEAR', angle: 45, centered: true, one: false, tint: 1, color1: '#ff0000', color2: '#00ff00' } })]);
  const its = hs.map((id) => d.items.get(id));
  const cur = hatchSettingsOf(its[0].e), init = { ...base, ...cur, patternObj: cur.drawn, originMode: 'current' };
  const S1 = { ...structuredClone(init), scale: 2, gradient: base.gradient, pattern: 'ANSI31' };
  applyHatchEdits(EDH(d), its, S1, init);
  const s = hs.map((id) => hatchSettingsOf(d.items.get(id).e));
  assert.deepEqual(s.map((q) => q.kind), ['pattern', 'pattern', 'solid', 'gradient']);
  assert.deepEqual([s[0].patternName, s[0].scale, s[1].patternName, s[1].scale, s[1].angle], ['ANSI31', 2, 'ANSI37', 2, 30]);
  assert.equal(s[3].gradient.color1, '#ff0000');
  d.undo(); assert.equal(hatchSettingsOf(d.items.get(hs[1]).e).scale, 3);
  // desen değişikliği hepsine geçer; açı ve ölçekleri kendilerinde kalır
  applyHatchEdits(EDH(d), hs.map((id) => d.items.get(id)), { ...structuredClone(init), kind: 'solid', gradient: base.gradient, pattern: 'SOLID' }, init);
  assert.ok(hs.every((id) => d.items.get(id).e.solidFill === 1 && hatchSettingsOf(d.items.get(id).e).kind === 'solid'));
});

test('birden çok taramanın toplam alanı Özellikler ve Hızlı Özellikler\'de', () => {
  const h = (e) => ({ type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [boundaryPathOf(e)] });
  const es = [h(R(0, 0, 10, 10)), h(C(50, 50, 10))];
  const geo = propsModel(es, { doc: new CadDocument() }).cats.find((q) => q.key === 'geometry').fields;
  assert.equal(geo.find((f) => f.def.key === 'area').varies, true);
  near(geo.find((f) => f.def.key === 'areaSum').value, 100 + 100 * PI);
  near(entArea(es[1]), 100 * PI);
});

test('Özellikler: kütüphane deseni (BRICK, ANSI33) seçilebilir; ölçek ve açı korunur', async () => {
  const { setHatchPattern } = await import('../src/props/registry.js');
  const e = { type: 'HATCH', layer: '0', colorIndex: 256, ...fieldsFor({ ...currentHatchSettings(), kind: 'pattern', patternName: 'ANSI31', patternObj: null, scale: 2, angle: 30 }, [boundaryPathOf(R(0, 0, 100, 100))]) };
  for (const n of ['BRICK', 'ANSI33']) {
    setHatchPattern(e, n);
    const s = hatchSettingsOf(e);
    assert.deepEqual([e.patternName, s.kind, s.scale, s.angle], [n, 'pattern', 2, 30]);
    assert.ok(e.definitionLines.length > 0);
  }
  const def = propsModel([e], { doc: new CadDocument() }).cats.flatMap((c) => c.fields).find((f) => f.def.key === 'pname').def;
  assert.ok(def.valid('BRICK', e) && !def.valid('YOKBOYLE', e) && def.opts(null, e).some(([k]) => k === 'BRICK'));
});
