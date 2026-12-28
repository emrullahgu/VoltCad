// Dış referans, blok ve altlık bulguları: dinamik blok durumlarının kaydı, iç içe referans yolu, kırpma, öznitelik durumları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { makeVisibilityBlock } from '../src/symbols.js';
import { defsFor, ctxOf } from '../src/props/registry.js';
import { planInsert } from '../src/block/core.js';
import { blockAudit } from '../src/block/audit.js';
import { wblockNative, wblockDxf, docFromNative } from '../src/block/wblock.js';
import { makePdfUnderlay, underKey } from '../src/raster/pdfunder.js';
import { rasterState } from '../src/raster/state.js';
import { setHost, registry } from '../src/ext-api.js';
import '../src/ext/pdfattach.js';
import { itemShapes, insPts } from '../src/snaps.js';
import { makeImage, clipPatch, visibleRegion } from '../src/raster/image.js';
import { pointInPolygon } from '../src/xclip.js';
import '../src/ext/dxfcompat.js'; import '../src/ext/dxfpass.js'; import '../src/ext/dxfpatch.js'; import '../src/ext/geomtools.js'; import '../src/ext/xref.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const enc = (s) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); };
const parse = (txt) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', enc(txt));
const reopen = (txt) => { const d = new CadDocument(); d.load(parse(txt), 'k.dxf'); return d; };
const P = (x, y) => ({ x, y, z: 0 });
const LN = (x1, y1, x2, y2, o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(x1, y1), endPoint: P(x2, y2), ...o });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const def = (d, name, entities, o = {}) => d.blocks.set(name, { name, basePoint: P(0, 0), entities, ...o });
const box = (d, id) => d.items.get(id).bbox.map((v) => Math.round(v * 1e6) / 1e6);
const all = (d) => d.order.map((id) => d.items.get(id));

/** Door (A: 0–10, B: 0–20) ve ondan bağımsız Door_A (200–210) */
function doors(name = 'Door_A') {
  const d = new CadDocument();
  def(d, 'A', [LN(0, 0, 10, 0)]); def(d, 'B', [LN(0, 0, 20, 0)]); def(d, name, [LN(200, 0, 210, 0)]);
  makeVisibilityBlock(d, 'Door', [['A', 'A'], ['B', 'B']]);
  d.addEntities('k', [INS('Door', { _state: 'A' }), INS(name)]);
  return d;
}

test('dinamik bloğun durum bloğu, aynı adlı başka bloğun tanımını ezmez', () => {
  for (const name of ['Door_A', 'DOOR_A']) for (const version of ['AC1018', 'AC1032']) {
    const d = doors(name), was = structuredClone(d.blocks.get(name));
    const txt = writeDxf2004(d, { version });
    assert.deepEqual(d.blocks.get(name), was, 'açık çizim değişmez');
    const b = reopen(txt), [i1, i2] = all(b);
    assert.deepEqual([i1.e.name, i1.e._state], ['Door', 'A']); assert.equal(i2.e.name, name); assert.equal(i2.e._state, undefined);
    assert.deepEqual([box(b, i1.id)[0], box(b, i1.id)[2]], [0, 10]); assert.deepEqual([box(b, i2.id)[0], box(b, i2.id)[2]], [200, 210]);
    const c = reopen(writeDxf2004(b)); // ikinci kuşak
    assert.deepEqual(all(c).map((x) => [x.e.name, box(c, x.id)[2]]), [['Door', 10], [name, 210]]);
  }
  const d = doors(), r = reopen(writeDxf(d)); // R12
  assert.deepEqual(all(r).map((x) => box(r, x.id)[2]).sort((a, b) => a - b), [10, 210]);
});

test('adları aynı dosya adına inen iki durum ayrı bloklar olarak yazılır', () => {
  const d = new CadDocument();
  def(d, 'A', [LN(0, 0, 10, 0)]); def(d, 'B', [LN(0, 0, 20, 0)]);
  makeVisibilityBlock(d, 'K', [['a/b', 'A'], ['a_b', 'B']]);
  d.addEntities('k', [INS('K', { _state: 'a/b' }), INS('K', { _state: 'a_b' })]);
  const b = reopen(writeDxf2004(d));
  assert.deepEqual(all(b).map((x) => [x.e._state, box(b, x.id)[2]]), [['a/b', 10], ['a_b', 20]]);
});

test('özel dinamik bloğun çizimde kullanılmayan durumları DXF kaydında kaybolmaz', () => {
  for (const version of ['AC1018', 'AC1032']) for (const used of [true, false]) {
    const d = new CadDocument();
    def(d, 'A', [LN(0, 0, 10, 0)]); def(d, 'B', [LN(0, 0, 20, 0)]);
    makeVisibilityBlock(d, 'Switch', [['Kapalı', 'A'], ['Açık', 'B']]);
    Object.assign(d.blocks.get('Switch'), { units: 4, explodable: false, description: 'şalter', annotative: true });
    if (used) d.addEntities('k', [INS('Switch', { _state: 'Kapalı' })]);
    let b = reopen(writeDxf2004(d, { version }));
    for (let i = 0; i < 2; i++) {
      const s = b.blocks.get('Switch');
      assert.deepEqual(s?._vis?.states.map((q) => q.name), ['Kapalı', 'Açık']);
      assert.deepEqual([s.units, s.explodable, s.description, s.annotative], [4, false, 'şalter', true]);
      const [id] = b.addEntities('y', [INS('Switch', { _state: 'Açık', insertionPoint: P(0, 50) })]);
      assert.equal(box(b, id)[2], 20);
      b.deleteIds('s', [id]);
      b = reopen(writeDxf2004(b)); // kaynak yamasıyla ikinci kuşak
    }
  }
});

// ---------------------------------------------------------------- kırpma
test('iç içe kırpılmış eklemenin gizli özniteliği yeniden görünmez; yakalama da gizli geometriyi bulmaz', () => {
  const d = new CadDocument();
  def(d, 'A', [LN(0, 0, 10, 0), LN(15, 0, 30, 0)]);
  const ins = (invert, on = true) => INS('A', { attribs: [{ type: 'ATTRIB', tag: 'ID', layer: '0', text: '12', startPoint: P(20, 0), endPoint: P(20, 0), textHeight: 1, rotation: 0, flags: 0 }], _xclip: { pts: [-1, -5, 11, -5, 11, 5, -1, 5], invert, on } });
  const seen = (e) => { const [id] = d.addEntities('k', [e]), it = d.items.get(id); return [it.prims.filter((p) => p.t === 'text').length, it.prims.filter((p) => p.t === 'pl' && !p._xclipFrame).map((p) => Math.max(p.pts[0], p.pts[2])).sort((a, b) => a - b).join()]; };
  for (const [inv, on, want] of [[false, true, [0, '10']], [true, true, [1, '30']], [false, false, [1, '10,30']]]) {
    def(d, 'B', [ins(inv, on)]);
    assert.deepEqual(seen(INS('B')), want);
    assert.deepEqual(seen(ins(inv, on)), want, 'üst düzeyle aynı');
  }
  def(d, 'B', [ins(false)]);
  const sh = itemShapes(INS('B'), d.blocks);
  assert.ok(sh === null || sh.every((s) => Math.max(s.sh.a[0], s.sh.b[0]) <= 10), 'gizli çizginin ucu yakalanmaz');
  assert.ok(!insPts(INS('B'), d.blocks).some((p) => p.x === 20), 'gizli özniteliğin noktası yakalanmaz');
});

test('kapalıyken kaydedilen ters resim kırpması yeniden açılınca ters kalır', () => {
  for (const version of ['AC1018', 'AC1024', 'AC1032']) for (const gen of [1, 2]) {
    const d = new CadDocument(), e = makeImage({ path: 'a.png', key: 'a', w: 100, h: 100, x: 0, y: 0, width: 100, props: { layer: '0', colorIndex: 256 } });
    Object.assign(e, clipPatch(e, [[20, 20], [40, 40]], { invert: true })); e.clipping = 0;
    d.addEntities('r', [e]);
    let b = reopen(writeDxf2004(d, { version })); if (gen === 2) b = reopen(writeDxf2004(b));
    const q = all(b)[0].e; assert.equal(q.clipping, 0, 'kapalı kalır');
    q.clipping = 1;
    const at = (x, y) => visibleRegion(q).clip.reduce((s, r) => s !== pointInPolygon(x, y, r), false);
    assert.equal(at(30, 30), false, `${version}: dikdörtgenin içi gizli`); assert.equal(at(70, 70), true, `${version}: dışı görünür`);
  }
});

// ---------------------------------------------------------------- öznitelikli dinamik blok
const AD = (tag, x, text = '', o = {}) => ({ type: 'ATTDEF', layer: '0', colorIndex: 256, tag, prompt: tag, text, startPoint: P(x, 0), endPoint: P(x, 0), textHeight: 1, rotation: 0, flags: 0, ...o });
const texts = (d, id) => d.items.get(id).prims.filter((p) => p.t === 'text').map((p) => [p.str, Math.round(p.x)]);
const pick = (d, id, st) => { const f = defsFor('INSERT', d.items.get(id).e, ctxOf({ doc: d })).find((x) => x.key === 'vis'); d.modifyIds('g', [id], (e) => f.set(e, st)); };
function attDoor() {
  const d = new CadDocument();
  def(d, 'A', [LN(0, 0, 10, 0), AD('ID', 0), AD('GUC', 5, '100')]); def(d, 'B', [LN(0, 0, 20, 0), AD('ID', 100)]);
  makeVisibilityBlock(d, 'Door', [['A', 'A'], ['B', 'B']]);
  return d;
}

test('dinamik blokta yalnız etkin durumun öznitelikleri görünür; durum değişince değer etiketle taşınır', () => {
  const d = attDoor(), r = planInsert(d, 'Door', { pt: [0, 0], values: { ID: '12' } });
  let [id] = d.addEntities('k', [r.insert]);
  assert.deepEqual(texts(d, id), [['12', 0], ['100', 5]]);
  d.modifyIds('v', [id], (e) => { e.attribs[1].text = '250'; });
  pick(d, id, 'B'); assert.deepEqual(texts(d, id), [['12', 100]]);
  d.modifyIds('v', [id], (e) => { e.attribs[0].text = '13'; });
  let b = d;
  for (const version of [null, 'AC1018', 'AC1032']) { // B durumundayken kaydedilince gizli GUC değeri de saklanır
    if (version) { b = reopen(writeDxf2004(b, { version })); id = b.order[0]; }
    assert.deepEqual(texts(b, id), [['13', 100]]);
    pick(b, id, 'A'); assert.deepEqual(texts(b, id), [['13', 0], ['250', 5]]); assert.equal(b.items.get(id).e._attv, undefined);
    pick(b, id, 'B');
  }
  d.undo(); assert.deepEqual(texts(d, d.order[0]), [['13', 0], ['250', 5]], 'geri al');
  assert.deepEqual(blockAudit(d).issues.filter((x) => x.code === 'missingAttrib'), [], 'öteki durumun etiketi eksik sayılmaz');
});

test('durumlara ait olmayan ve tanımı bulunmayan öznitelikler durum değişince aynen kalır', () => {
  const d = attDoor();
  d.blocks.get('Door').entities.push(AD('ORTAK', 50, 'x')); // sonradan eklenmiş: bütün durumlarda
  const { insert } = planInsert(d, 'Door', { pt: [0, 0], values: { ORTAK: 'y' } });
  insert.attribs.push({ ...AD('PANO', 60, 'TP-1'), type: 'ATTRIB' });
  const [id] = d.addEntities('k', [insert]);
  d.modifyIds('taşı', [id], (e) => { e.attribs.find((a) => a.tag === 'ORTAK').startPoint.x = 55; e.attribs.find((a) => a.tag === 'ORTAK').endPoint.x = 55; });
  pick(d, id, 'B');
  assert.deepEqual(texts(d, id).filter(([s]) => s).sort(), [['TP-1', 60], ['y', 55]]);
});

test('WBLOCK dinamik bloğu durumlarıyla yazar, durumları üst üste bindirmez', () => {
  const d = new CadDocument();
  def(d, 'A', [LN(0, 0, 10, 0)]); def(d, 'B', [LN(0, 0, 20, 0), AD('ID', 5, 'q')]);
  makeVisibilityBlock(d, 'Door', [['A', 'A'], ['B', 'B']]);
  const w = wblockNative(d, { source: 'block', name: 'Door' });
  for (const f of [docFromNative(w.native), reopen(wblockDxf(w.native))]) {
    assert.equal(f.order.length, 1); const id = f.order[0];
    assert.equal(f.items.get(id).e.name, 'Door'); assert.equal(box(f, id)[2], 10);
    assert.deepEqual(f.blocks.get('Door')._vis.states.map((s) => s.name), ['A', 'B']);
    pick(f, id, 'B'); assert.equal(box(f, id)[2], 20); assert.deepEqual(texts(f, id), [['q', 5]]);
  }
});

test('dinamik blok kurulurken kaynağın taban noktası bütün nesne türlerine uygulanır', () => {
  const d = new CadDocument(), hatch = { type: 'HATCH', layer: '0', colorIndex: 256, solidFill: 1, patternName: 'SOLID', boundaryPaths: [{ boundaryPathTypeFlag: 2, isClosed: true, vertices: [P(100, 0), P(104, 0), P(104, 4), P(100, 4)] }] };
  const nested = { ...AD('ID', 0), text: { text: 'z', startPoint: P(102, 1), endPoint: P(102, 1), textHeight: 1, rotation: 0 } };
  delete nested.startPoint; delete nested.endPoint;
  def(d, 'A', [LN(100, 0, 110, 0), hatch, nested], { basePoint: P(100, 0) });
  makeVisibilityBlock(d, 'Door', [['A', 'A']]);
  const [id] = d.addEntities('k', [planInsert(d, 'Door', { pt: [0, 0] }).insert]);
  assert.deepEqual(box(d, id).slice(0, 3), [0, 0, 10]); assert.deepEqual(texts(d, id), [['z', 2]]);
});

// ---------------------------------------------------------------- PDF altlığı
test('PDFIMPORTUNDERLAY: ters ya da çokgen kırpmanın gizlediği bölüm sorulmadan alınmaz', async () => {
  const d = new CadDocument(), e = makePdfUnderlay({ path: 'p.pdf', key: 'k', page: 1, wpt: 200, hpt: 100, x: 0, y: 0, scale: 1 });
  const [id] = d.addEntities('p', [e]);
  let read = 0; const asked = [];
  rasterState(d.blocks).files.set(underKey(d.items.get(id).e), { path: 'p.pdf', st: 'ok', w: 200, h: 100, with: async () => { read++; throw new Error('dur'); } });
  const ed = { doc: d, sel: new Set([id]) };
  setHost({ app: { message() {} }, editor: ed, doc: d, modelDoc: d, toast() {}, confirm: async (...a) => { asked.push(a[1]); return false; } });
  const run = async (o) => { d.modifyIds('k', [id], (x) => { Object.assign(x, { clipping: 0, clipMode: 0, flags: 7 }, o); }); read = 0; asked.length = 0; try { await registry.actions.pdfunderimport(ed); } catch (err) { assert.equal(err.message, 'dur'); } return [asked.length, read]; };
  const rect = { clipping: 1, clippingBoundaryType: 1, clippingBoundaryPath: [{ x: 10, y: 10 }, { x: 50, y: 50 }] };
  const tri = { clipping: 1, clippingBoundaryType: 2, clippingBoundaryPath: [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 10, y: 50 }] };
  assert.deepEqual(await run({}), [0, 1]);
  assert.deepEqual(await run(rect), [0, 1], 'dikdörtgen kırpma kesin uygulanır');
  assert.deepEqual(await run({ ...rect, clipMode: 1 }), [1, 0], 'ters kırpma'); assert.match(asked[0], /PDFCLIP/);
  assert.deepEqual(await run(tri), [1, 0], 'çokgen');
  assert.deepEqual(await run({ ...rect, clipMode: 1, clipping: 0 }), [0, 1], 'kapalı kırpma');
});
