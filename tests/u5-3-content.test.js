// Ü5.3 — Bloklar paleti, Tasarım Merkezi, araç paletleri (tarama, gruplar, seçimden araç), Dış referans kaynakları
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, dataTransfer, h } from './_dom.js';

const { body, store } = installDom();
const { CadDocument } = await import('../src/document.js');
const { setHost, registry, registerXrefSource } = await import('../src/ext-api.js');
const { Editor } = await import('../src/editor.js');
const P = await import('../src/palettes.js');
const C = await import('../src/ext/contentsrc.js');
const PAL = await import('../src/ext/palettes.js');
await import('../src/ext/blocks.js');
const BP = await import('../src/ext/blockspalette.js');
const DC = await import('../src/ext/designcenter.js');
const PH = await import('../src/ext/palhatch.js');
const XR = await import('../src/ext/xref.js');

const line = (layer, x = 0) => ({ type: 'LINE', layer, startPoint: { x, y: 0 }, endPoint: { x: x + 1, y: 1 } });
const canvas = { parentElement: h('div'), style: {}, clientWidth: 800, clientHeight: 600, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }), setPointerCapture() {}, focus() {} };
const renderer = { canvas, selection: new Set(), W: 800, H: 600, view: { s: 1, cx: 0, cy: 0 }, scale: 1, ox: 0, oy: 0, snapMarker: null, request() {}, requestOverlay() {}, zoomExtents() {}, toWorld: (x, y) => [x, -y], toScreen: (x, y) => [x, -y], viewRect: () => [-50, -50, 600, 600] };
const tab = (key) => registry.tabs.find((x) => x.key === key);
let doc, ed, H, box;
function newDoc() { const d = new CadDocument(); d.addLayer('0', '#ffffff'); return d; }
function addBlock(d, name, ents = [line('0')], extra = {}) { d.blocks.set(name, { name, position: { x: 0, y: 0 }, entities: ents, ...extra }); }
function host(d) {
  doc = d;
  ed = new Editor({ doc, renderer, snapOn: false, ortho: false, showGrid: false, message() {}, prompt() {}, onSelection() {}, onTool() {}, toggle() {}, askText: async () => '' });
  body.replaceChildren(); box = h('div', { id: 'tab-x' }); body.append(box);
  H = makeHost(doc, ed, { renderer: { ...renderer }, confirm: async () => true, openDlg: async () => null });
  setHost(H);
}
/** Kaynak çizim: contentsrc'ye doğrudan açılmış gibi verilir (ayrıştırma başka testlerde) */
let source = null;
beforeEach(() => { store.clear(); renderer.selection.clear(); host(newDoc()); source = { id: 'lib.dxf', name: 'lib.dxf', path: null, doc: newDoc(), current: false }; });
const undoN = () => doc.undoStack.length;
const btn = (root, text) => root.querySelectorAll('button').find((b) => b.textContent.trim() === text);

test('başka çizimin bloğu tek adımda yerleşir: tanım + katman + ekleme birlikte geri alınır; iptal iz bırakmaz', () => {
  source.doc.addLayer('MOBILYA', '#00ff00');
  addBlock(source.doc, 'ALT', [line('MOBILYA')]);
  addBlock(source.doc, 'MASA', [line('MOBILYA'), { type: 'INSERT', name: 'ALT', layer: '0', insertionPoint: { x: 1, y: 1 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.equal(C.placeBlock(source, 'MASA'), true);
  assert.ok(ed.tool);
  ed.cancel();
  assert.ok(!doc.blocks.has('MASA') && !doc.blocks.has('ALT') && !doc.layers.has('MOBILYA')); assert.equal(undoN(), 0);
  C.placeBlock(source, 'MASA'); ed.tool.onPoint([10, 20]);
  assert.equal(doc.items.size, 1); assert.equal(undoN(), 1); assert.ok(doc.blocks.has('ALT') && doc.layers.has('MOBILYA'));
  doc.undo();
  assert.equal(doc.items.size, 0); assert.ok(!doc.blocks.has('MASA') && !doc.layers.has('MOBILYA'));
  doc.redo();
  assert.equal(doc.items.size, 1); assert.ok(doc.blocks.has('MASA'));
});

test('ekranda ölçek ve açı; yinele; ilk ekleme tanımla aynı adımda, sonrakiler ayrı', () => {
  addBlock(source.doc, 'K');
  C.placeBlock(source, 'K', { askScale: true, askRot: true });
  ed.tool.onPoint([0, 0]); assert.equal(ed.tool.onValue('2'), true); assert.equal(ed.tool.onValue('90'), true);
  const e = [...doc.items.values()][0].e;
  assert.equal(e.xScale, 2); assert.ok(Math.abs(e.rotation - 90) < 1e-9 || Math.abs(e.rotation - Math.PI / 2) < 1e-9, String(e.rotation));
  C.placeBlock(C.currentSource(), 'K', { repeat: true });
  ed.tool.onPoint([1, 1]); ed.tool.onPoint([2, 2]); ed.tool.finish();
  assert.equal(doc.items.size, 3); assert.equal(undoN(), 3); assert.equal(ed.tool, null);
});

test('Bloklar paleti: ara, tıkla yerleştir, sık kullanılan, son kullanılan', async () => {
  for (const n of ['KAPI', 'PENCERE', '*U1']) addBlock(doc, n);
  tab('blocks').render(box);
  const items = () => box.querySelectorAll('.cg-i').map((x) => x.dataset.key.split('\n')[1]);
  assert.deepEqual(items(), ['KAPI', 'PENCERE']);
  C.toggleFav('KAPI', C.currentSource()); BP._bp.refresh();
  btn(box, 'Sık kullanılan').click(); assert.deepEqual(items(), ['KAPI']);
  btn(box, 'Geçerli çizim').click();
  box.querySelectorAll('.cg-i')[1].click(); await null;
  assert.ok(ed.tool); ed.tool.onPoint([5, 5]); assert.equal([...doc.items.values()][0].e.name, 'PENCERE');
  btn(box, 'Son kullanılan').click(); assert.equal(items()[0], 'PENCERE');
});

test('Bloklar paleti: 2.000 blokta DOM ve önizleme yalnız görünenler', () => {
  for (let i = 0; i < 2000; i++) addBlock(doc, 'B' + i);
  const t0 = performance.now();
  tab('blocks').render(box);
  btn(box, 'Geçerli çizim').click();
  assert.ok(box.querySelectorAll('.cg-i').length < 200, String(box.querySelectorAll('.cg-i').length));
  assert.equal(BP._bp.ui.grid.items.length, 2000);
  assert.ok(performance.now() - t0 < 1500);
});

test('ayarlar doğrulanır: bozuk kayıt varsayılana döner', () => {
  assert.equal(BP.normalizeState({ tab: 'x', view: 'q', opts: { sx: 0, x: 'a', repeat: 1 } }).tab, 'current');
  const s = BP.normalizeState({ opts: { sx: 0, x: 5, repeat: true, rotDeg: 0 } }).opts;
  assert.equal(s.sx, 1); assert.equal(s.x, 5); assert.equal(s.repeat, true); assert.equal(BP.normalizeState(null).view, 'large');
});

test('Tasarım Merkezi: kaynak seçilir, katmanlar çoklu seçimle tek adımda alınır, var olan korunur', async () => {
  source.doc.addLayer('ELK', '#ff0000'); source.doc.addLayer('MEK', '#00ff00'); source.doc.addLayer('ORTAK', '#0000ff'); doc.addLayer('ORTAK', '#ffffff');
  tab('dc').render(box);
  await DC.openSource(async () => source);
  // kaynak açık listede değil: palet geçerli çizime düşer; gerçek açılış için listeye girmeli
  assert.equal(DC._dc.src.current, true);
  const v = await C.openData('lib.vcad', Buffer.from(JSON.stringify(vcad(source.doc))));
  await DC.openSource(async () => v);
  assert.ok(!DC._dc.src.current); assert.equal(DC._dc.src, v);
  DC._dc.setKind('layers');
  const rows = () => box.querySelectorAll('.cg-i');
  const by = (n) => rows().find((r) => r.dataset.key === n);
  by('ELK').click(); by('MEK').fire('click', { ctrlKey: true }); by('ORTAK').fire('click', { ctrlKey: true });
  btn(box, 'Çizime ekle').click();
  assert.equal(undoN(), 1); assert.equal(doc.layers.get('ELK').color, '#ff0000'); assert.equal(doc.layers.get('ORTAK').color, '#ffffff');
  doc.undo(); assert.ok(!doc.layers.has('ELK') && !doc.layers.has('MEK'));
  C.closeSource(v.id);
});
const vcad = (d) => ({ format: 'voltcad', version: 1, name: 'lib', units: 4, layers: [...d.layers.values()], blocks: [...d.blocks.values()], entities: [], order: [] });

test('Tasarım Merkezi: çizime sürükle bırak (katman) ve araç paletine sürükle (blok)', async () => {
  source.doc.addLayer('ELK', '#ff0000'); addBlock(source.doc, 'PRIZ', [line('ELK')]);
  const v = await C.openData('lib2.vcad', Buffer.from(JSON.stringify(vcad(source.doc))));
  tab('dc').render(box); await DC.openSource(async () => v);
  DC._dc.setKind('blocks');
  const pbox = h('div', { id: 'tab-x-palettes' }); body.append(pbox); tab('palettes').render(pbox);
  const before = pbox.querySelectorAll('.pal-item').length;
  const dt = dataTransfer(), el = box.querySelectorAll('.cg-i').find((r) => r.dataset.key === 'PRIZ');
  el.fire('dragstart', { dataTransfer: dt });
  const grid = pbox.querySelector('.sym-grid');
  grid.fire('dragover', { dataTransfer: dt }); grid.fire('drop', { dataTransfer: dt }); el.fire('dragend', { dataTransfer: dt });
  assert.equal(pbox.querySelectorAll('.pal-item').length, before + 1);
  assert.equal(undoN(), 0); assert.ok(!doc.blocks.has('PRIZ'), 'araç oluşturmak çizimi değiştirmez');
  C.closeSource(v.id);
});

test('araç öğesi: tarama, komut özellikleri, seçimden araç, yeniden sıralama, gruplar', () => {
  const it = P.sanitizeItem({ kind: 'hatch', label: 'Beton', pattern: 'ansi31', scale: 2, angle: 45, layer: 'TARAMA', color: 3 });
  assert.equal(it.pattern, 'ANSI31'); assert.equal(it.scale, 2); assert.equal(it.layer, 'TARAMA');
  assert.equal(P.toolFromEntity(doc, { ...line('DUVAR') }).macro.includes('LINE'), true);
  assert.equal(P.toolFromEntity(doc, { type: 'HATCH', layer: 'T', patternName: 'ANSI31', patternScale: 3, patternAngle: 0, boundaryPaths: [] }).kind, 'hatch');
  addBlock(doc, 'KAPI');
  const b = P.toolFromEntity(doc, { type: 'INSERT', name: 'KAPI', layer: '0', position: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 });
  assert.equal(b.kind, 'block'); assert.equal(b.label, 'KAPI');
  const L = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(P.reorderItem(L, 'c', 'a').map((x) => x.id), ['c', 'a', 'b']); assert.deepEqual(P.reorderItem(L, 'a', null).map((x) => x.id), ['b', 'c', 'a']);
  const g = P.groupPalettes([{ name: 'x' }, { name: 'y', group: 'Proje' }, { name: 'z', group: 'Proje' }]);
  assert.deepEqual(g.map((x) => [x.group || '', x.palettes.length]), [['', 1], ['Proje', 2]]);
});

test('araç paletinden tarama: tıklanan alan taranır, HP* varsayılanları ve geçerli katman değişmez, tek geri alma', () => {
  doc.commit('kare', [{ id: 900, before: null, after: { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] } }]);
  const it = P.sanitizeItem({ kind: 'hatch', label: 'T', pattern: 'ANSI31', scale: 2, angle: 30, layer: 'TARAMA', color: 3 });
  const hp = registry.sysvars && JSON.stringify([...Object.keys(registry.sysvars)].filter((k) => /^HP(NAME|SCALE|ANG)$/.test(k)).map((k) => registry.sysvars[k].get?.()));
  assert.equal(PH.hatchAt(ed, it, [500, 500]), null);
  const ids = PH.hatchAt(ed, it, [50, 50]);
  assert.equal(ids.length, 1);
  const e = doc.items.get(ids[0]).e;
  assert.equal(e.type, 'HATCH'); assert.equal(e.patternName, 'ANSI31'); assert.equal(e.layer, 'TARAMA'); assert.equal(e.patternScale, 2);
  assert.equal(ed.currentLayer, '0'); assert.equal(undoN(), 2);
  assert.equal(JSON.stringify([...Object.keys(registry.sysvars)].filter((k) => /^HP(NAME|SCALE|ANG)$/.test(k)).map((k) => registry.sysvars[k].get?.())), hp);
  doc.undo(); assert.equal(doc.items.size, 1);
});

test('Dış referanslar paleti başka türlerle genişler; hatalı kaynak listeyi kırmaz', () => {
  let picked = 0;
  const off1 = registerXrefSource({ key: 'image', rows: () => [{ id: '1', name: 'plan.png', status: 'Yüklü', type: 'Görüntü', count: 2, details: [['Boyut', '10 × 10']], actions: [{ label: 'Yeniden yükle', run: () => { picked++; } }] }] });
  const off2 = registerXrefSource({ key: 'bad', rows: () => { throw new Error('x'); } });
  const warn = console.warn; console.warn = () => {};
  try {
    tab('xref').render(box);
    const row = box.querySelectorAll('tr').find((r) => r.dataset.key === 'image:1');
    assert.ok(row); row.click();
    assert.match(box.textContent, /10 × 10/); btn(box, 'Yeniden yükle').click(); assert.equal(picked, 1);
  } finally { console.warn = warn; off1(); off2(); }
  void XR;
});
