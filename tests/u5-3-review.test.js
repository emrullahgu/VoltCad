// Ü5.3 — bağımsız inceleme: paletlerde veri kaybı, iptal ve kip geçişi hataları için gerileme testleri
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { installDom, makeHost, dataTransfer, h } from './_dom.js';

const { body, store } = installDom();
const { CadDocument } = await import('../src/document.js');
const { setHost, registry } = await import('../src/ext-api.js');
const { Editor } = await import('../src/editor.js');
const C = await import('../src/ext/contentsrc.js');
const { installFrom } = await import('../src/content.js');
const PAL = await import('../src/ext/palettes.js');
await import('../src/ext/blocks.js');
await import('../src/ext/palhatch.js');
const LP = await import('../src/ext/layerpalette.js');
const { setActive } = await import('../src/ext/review.js');
const { createContentGrid } = await import('../src/ui/content-grid.js');
const { writeDxf } = await import('../src/dxfwriter.js');

const line = (layer, x = 0) => ({ type: 'LINE', layer, startPoint: { x, y: 0 }, endPoint: { x: x + 1, y: 1 } });
const ins = (name) => ({ type: 'INSERT', name, layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const wrap = h('div');
const canvas = { parentElement: wrap, style: {}, clientWidth: 800, clientHeight: 600, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }), setPointerCapture() {}, focus() {} };
const renderer = { canvas, selection: new Set(), W: 800, H: 600, view: { s: 1, cx: 0, cy: 0 }, scale: 1, ox: 0, oy: 0, snapMarker: null, request() {}, requestOverlay() {}, zoomExtents() {}, toWorld: (x, y) => [x, -y], toScreen: (x, y) => [x, -y], viewRect: () => [-50, -50, 600, 600] };
const newDoc = () => { const d = new CadDocument(); d.addLayer('0', '#ffffff'); return d; };
const addBlock = (d, name, entities = [line('0')]) => d.blocks.set(name, { name, position: { x: 0, y: 0 }, entities });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let doc, ed, H, box, source;
beforeEach(() => {
  store.clear(); doc = newDoc();
  ed = new Editor({ doc, renderer, snapOn: false, ortho: false, showGrid: false, message() {}, prompt() {}, onSelection() {}, onTool() {}, toggle() {}, askText: async () => '' });
  body.replaceChildren(); box = h('div', { id: 'tab-x' }); body.append(box);
  H = makeHost(doc, ed, { renderer, confirm: async () => true, openDlg: async () => null });
  setHost(H);
  source = { id: 'lib.dxf', name: 'lib.dxf', path: null, doc: newDoc(), current: false };
});

test('yerleştirme sürerken yapılan başka değişiklik Esc ile "kaydedilmiş" sayılmaz', () => {
  addBlock(source.doc, 'MASA'); doc.addLayer('A'); doc.dirty = false;
  C.placeBlock(source, 'MASA'); ed.cancel(); assert.equal(doc.dirty, false, 'yalnız vazgeçme çizimi kirletmez');
  C.placeBlock(source, 'MASA');
  LP.setProps(['A'], { locked: true }, 'kilit'); // palet, komut sürerken de çalışır
  ed.cancel();
  assert.ok(doc.layers.get('A').locked); assert.ok(!doc.blocks.has('MASA')); assert.equal(doc.dirty, true);
});

test('yeniden tanımlama döngülü blok oluşturmaz', () => {
  addBlock(doc, 'A'); addBlock(doc, 'B', [ins('A')]);
  addBlock(source.doc, 'B'); addBlock(source.doc, 'A', [ins('B'), line('0')]);
  const was = doc.blocks.get('A');
  assert.equal(C.importInto(source, 'blocks', ['A'], { redefine: true }), 0);
  assert.equal(doc.blocks.get('A'), was); assert.equal(doc.undoStack.length, 0); assert.ok(H.msgs.at(-1)[1]);
  addBlock(source.doc, 'A', [line('0'), line('0', 5)]);
  assert.equal(installFrom(doc, source.doc, 'A', { redefine: true }).kept, false); assert.equal(doc.blocks.get('A').entities.length, 2);
});

test('katmanlı komut araçları art arda: geçerli katman ilk hâline döner, etkin araç kendi katmanıyla çizer', async () => {
  registry.tabs.find((x) => x.key === 'palettes').render(box);
  const add = (label, layer) => PAL._test.run({ id: label, kind: 'macro', label, macro: 'LINE', layer });
  const a = add('a', 'DUVAR'); await sleep(20);
  assert.equal(ed.currentLayer, 'DUVAR');
  const b = add('b', 'PENCERE'); await sleep(200);
  assert.equal(ed.currentLayer, 'PENCERE');
  const c = add('c', 'PENCERE'); await sleep(200);
  assert.equal(ed.currentLayer, 'PENCERE', 'aynı araç yeniden: katman korunur');
  ed.cancel(); await Promise.all([a, b, c]);
  assert.equal(ed.currentLayer, '0');
});

test('inceleme modunda araç öğesi katman eklemez, geçerli katmanı değiştirmez', async () => {
  setActive(true, { quiet: true });
  try {
    await PAL._test.run({ id: 'a', kind: 'macro', label: 'a', macro: 'LINE', layer: 'YENI' });
    PAL._test.run({ id: 'p', kind: 'preset', label: 'p', layer: 'YENI2', color: 1 });
    addBlock(source.doc, 'X'); const b = PAL.blockTool(source.doc, 'X'); PAL._test.run(b);
    assert.deepEqual([...doc.layers.keys()], ['0']); assert.equal(doc.blocks.size, 0); assert.equal(ed.currentLayer, '0'); assert.equal(doc.dirty, false);
  } finally { setActive(false, { quiet: true }); }
});

test('sürükleme başlatılamazsa ileti her fare hareketinde yinelenmez', () => {
  registry.tabs.find((x) => x.key === 'palettes').render(box);
  let n = 0; const dt = dataTransfer(), el = h('div');
  PAL.beginCanvasDrag({ dataTransfer: dt, target: el }, { id: 'x', label: 'x', begin: () => { n++; return false; } });
  for (let i = 0; i < 20; i++) wrap.fire('dragover', { dataTransfer: dt, clientX: i, clientY: 5 });
  assert.equal(n, 1);
  PAL.endCanvasDrag();
});

test('ad yazılırken liste kaydırılırsa yazılan ad kaybolmaz ve palet kilitlenmez', () => {
  for (let i = 0; i < 500; i++) doc.addLayer('K' + i);
  H.renderLayers = () => registry.layersPalette.render(box);
  H.renderLayers();
  LP.startRename('K1');
  const inp = box.querySelector('.lp-row input'); inp.focus(); inp.value = 'YENIAD';
  const { ui } = LP._state();
  ui.list.scrollTop = 24 * 400; ui.vl.draw();
  assert.ok(inp.isConnected, 'düzenlenen satır listede kalır');
  inp.fire('keydown', { key: 'Enter' });
  assert.ok(doc.layers.has('YENIAD')); assert.equal(LP._state().edit, null);
  assert.ok(box.querySelectorAll('.lp-row').length < 60);
});

test('içerik ızgarasında Delete çizimdeki seçimi silmeye gitmez', () => {
  const g = createContentGrid(h, { label: 'x', onActivate() {} }); body.append(g.el);
  g.set([{ key: 'a', name: 'a' }]);
  let out = 0; body.addEventListener('keydown', () => { out++; });
  g.el.fire('keydown', { key: 'Delete' }); g.el.fire('keydown', { key: 'Backspace' }); assert.equal(out, 0);
  g.el.fire('keydown', { key: 'Escape' }); assert.equal(out, 1, 'Esc komutu iptal edebilsin');
});

test('DXF çizimden pafta alma: iki kez alınıp yazılan DXF tutamaç çakışması içermez; geri alınır', async () => {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  H.app.parseCad = async (name, buf) => ({ db: parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf) });
  const src = await C.openData('layout_test.dxf', readFileSync(new URL('../samples/layout_test.dxf', import.meta.url)));
  const name = src.doc.layouts[0].name;
  C.importInto(src, 'layouts', [name]); C.importInto(src, 'layouts', [name]);
  assert.equal(doc.layouts.length, 2); assert.notEqual(doc.layouts[0].name, doc.layouts[1].name);
  const L = writeDxf(doc).split(/\r?\n/), seen = new Map(), dup = [];
  let ty = '';
  for (let i = 0; i + 1 < L.length; i += 2) { const c = L[i].trim(); if (c === '0') ty = L[i + 1]; if (c === '5' && ty !== 'DIMSTYLE') { if (seen.has(L[i + 1])) dup.push([L[i + 1], ty, seen.get(L[i + 1])]); seen.set(L[i + 1], ty); } }
  assert.deepEqual(dup, []);
  doc.undo(); doc.undo(); assert.equal(doc.layouts.length, 0);
  C.closeSource(src.id);
});

test('geri alma, içe almadan sonra kayıtsız yapılan süzgeç ve ölçü stili değişikliğini silmez', async () => {
  const { saveFilter, filtersOf } = await import('../src/layerstates.js');
  const { dsState } = await import('../src/dimstyle.js');
  doc.addLayer('A'); saveFilter(doc, { type: 'group', name: 'G', layers: [] });
  H.renderLayers = () => {};
  LP.addToGroup('G', ['A']); saveFilter(doc, { type: 'group', name: 'SONRA', layers: ['A'] });
  doc.undo(); assert.deepEqual(filtersOf(doc).map((f) => [f.name, f.layers.length]), [['G', 0], ['SONRA', 1]]);
  doc.redo(); assert.deepEqual(filtersOf(doc).map((f) => [f.name, f.layers.length]), [['G', 1], ['SONRA', 1]]);
  const s = dsState(source.doc); s.tbl.ISO = { ...s.tbl.Standard, DIMTXT: 7 };
  C.importInto(source, 'dimStyles', ['ISO']); assert.equal(dsState(doc).tbl.ISO.DIMTXT, 7);
  dsState(doc).tbl.BENIM = { ...s.tbl.ISO }; dsState(doc).cur = 'ISO';
  doc.undo(); assert.deepEqual(Object.keys(dsState(doc).tbl).sort(), ['BENIM', 'Standard']); assert.equal(dsState(doc).cur, 'Standard');
  doc.redo(); assert.ok(dsState(doc).tbl.ISO && dsState(doc).tbl.BENIM);
});

test('paftada başka çizimin bloğu: tek adım, paftada geri al / yinele; model yığını değişmez', () => {
  addBlock(source.doc, 'MASA');
  const paper = newDoc(); paper.layers = doc.layers; paper.blocks = doc.blocks; paper.ltypes = doc.ltypes; paper.textStyles = doc.textStyles;
  doc.layouts = [{ name: 'P1', entities: [], viewports: [], _doc: paper }];
  ed.app.doc = paper;
  C.placeBlock(source, 'MASA'); ed.tool.onPoint([1, 1]);
  assert.equal(paper.items.size, 1); assert.equal(paper.undoStack.length, 1); assert.equal(doc.undoStack.length, 0); assert.equal(doc.dirty, true);
  paper.undo(); assert.equal(paper.items.size, 0); assert.ok(!doc.blocks.has('MASA'));
  paper.redo(); assert.ok(doc.blocks.has('MASA'));
});

test('araç başlatmak (ÇİZGİ), Esc ve Ctrl+Z yerleştirmeyi iz bırakmadan bitirir', () => {
  addBlock(source.doc, 'MASA'); doc.addEntities('x', [line('0')]);
  C.placeBlock(source, 'MASA'); ed.run('LINE'); assert.ok(!doc.blocks.has('MASA')); ed.cancel();
  C.placeBlock(source, 'MASA', { askScale: true, askRot: true }); ed.tool.onPoint([0, 0]); ed.run('U');
  assert.ok(!doc.blocks.has('MASA')); assert.equal(doc.items.size, 0); assert.equal(doc.undoStack.length, 0);
  C.placeBlock(source, 'MASA', { askScale: true, askRot: true }); ed.tool.onPoint([0, 0]); ed.enter(); ed.enter();
  assert.equal(doc.items.size, 1); assert.equal([...doc.items.values()][0].e.xScale, 1); assert.equal(doc.undoStack.length, 1);
});
