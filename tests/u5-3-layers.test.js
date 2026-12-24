// Ü5.3 — Katman Özellikleri Yöneticisi: sanal liste, sıralama/süzme, satır içi düzenleme, geri alma, yeniden adlandırma
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, dataTransfer, h } from './_dom.js';

const { body } = installDom();
const { CadDocument } = await import('../src/document.js');
const { setHost, registry } = await import('../src/ext-api.js');
const { range, pickKeys, moveIndex } = await import('../src/ui/virtlist.js');
const LT = await import('../src/layertable.js');
const { filtersOf, saveFilter } = await import('../src/layerstates.js');
const LP = await import('../src/ext/layerpalette.js');
const { layerPanelDecision } = await import('../src/review/mode.js');

const line = (layer, x = 0) => ({ type: 'LINE', layer, startPoint: { x, y: 0 }, endPoint: { x: x + 1, y: 1 } });
let doc, ed, H, box;
function setup(names = ['A', 'B10', 'B2', 'C']) {
  doc = new CadDocument();
  for (const n of names) doc.addLayer(n, '#ff0000');
  ed = { doc, sel: new Set(), currentLayer: '0', selectionChanged() {}, run() {} };
  body.replaceChildren();
  box = h('div', { id: 'tab-layers' }); body.append(box);
  H = makeHost(doc, ed, { renderLayers: () => registry.layersPalette.render(box) });
  setHost(H);
  LP._state().ui && (LP._state().ui.search.value = '');
  registry.layersPalette.render(box);
}
beforeEach(() => setup());
const row = (n) => box.querySelectorAll('.lp-row').find((r) => r.dataset.name === n);
const cell = (n, k) => row(n).querySelector(`[data-cell="${k}"]`);
const S = () => LP._state();

test('sanal liste aralığı ve seçim yardımcıları', () => {
  assert.deepEqual(range({ scrollTop: 0, height: 240, rowH: 24, count: 5000, overscan: 2 }), [0, 12]);
  assert.deepEqual(range({ scrollTop: 24000, height: 240, rowH: 24, count: 5000, overscan: 2 }), [998, 1012]);
  assert.deepEqual(range({ scrollTop: 1e9, height: 240, rowH: 24, count: 10 }), [10, 10]);
  assert.deepEqual(range({ scrollTop: 0, height: 100, rowH: 50, count: 7, cols: 3, overscan: 0 }), [0, 6]);
  const l = ['a', 'b', 'c', 'd'];
  let r = pickKeys(l, new Set(), null, 'b'); r = pickKeys(l, r.sel, r.anchor, 'd', { shift: true });
  assert.deepEqual([...r.sel], ['b', 'c', 'd']);
  r = pickKeys(l, r.sel, r.anchor, 'c', { ctrl: true }); assert.deepEqual([...r.sel], ['b', 'd']);
  assert.equal(moveIndex('ArrowDown', 3, { count: 4 }), 3); assert.equal(moveIndex('Home', 3, { count: 4 }), 0); assert.equal(moveIndex('x', 3, { count: 4 }), null);
});

test('doğal sıralama, sütuna göre sıralama, joker ve Türkçe arama', () => {
  assert.deepEqual(S().names, ['0', 'A', 'B2', 'B10', 'C']);
  const L = (o) => LT.listLayers(doc, o);
  assert.deepEqual(L({ search: 'b*' }), ['B2', 'B10']); assert.deepEqual(L({ search: '10' }), ['B10']);
  doc.layers.get('A').lw = 50;
  assert.equal(L({ sort: { key: 'lw', dir: -1 } })[0], 'A');
  doc.addLayer('IŞIK'); assert.deepEqual(L({ search: 'ışık' }), ['IŞIK']);
});

test('5.000 katman: DOM yalnız görünen satırları tutar', () => {
  setup(Array.from({ length: 5000 }, (_, i) => `K${i}`));
  assert.equal(S().names.length, 5001);
  assert.ok(box.querySelectorAll('.lp-row').length < 40);
  S().ui.list.scrollTop = 24 * 3000; S().ui.vl.draw();
  assert.ok(row('K2999')); assert.ok(!row('K1'));
  const t0 = performance.now();
  LP.setProps(S().names, { locked: true }, 'kilit');
  assert.ok(performance.now() - t0 < 1500);
  assert.ok(doc.layers.get('K4999').locked); doc.undo(); assert.ok(!doc.layers.get('K4999').locked);
});

test('çoklu seçimde simge bütün seçimi değiştirir; tek geri alma adımı', () => {
  row('A').click(); row('B10').fire('click', { shiftKey: true });
  assert.deepEqual([...S().sel], ['A', 'B2', 'B10']);
  const n = doc.undoStack.length;
  cell('B2', 'on').click();
  assert.deepEqual(['A', 'B2', 'B10', 'C'].map((k) => !!doc.layers.get(k).off), [true, true, true, false]);
  assert.equal(doc.undoStack.length, n + 1);
  doc.undo(); assert.ok(!doc.layers.get('A').off); doc.redo(); assert.ok(doc.layers.get('A').off);
  cell('C', 'locked').click(); // seçim dışındaki satır yalnız kendisini değiştirir
  assert.ok(doc.layers.get('C').locked); assert.ok(!doc.layers.get('A').locked);
});

test('geçerli katman dondurulmaz; donuk katman geçerli yapılmaz', () => {
  cell('0', 'frozen').click(); assert.ok(!doc.layers.get('0').frozen);
  cell('A', 'frozen').click(); assert.ok(doc.layers.get('A').frozen);
  row('A').fire('dblclick'); assert.equal(ed.currentLayer, '0');
  row('C').fire('dblclick'); assert.equal(ed.currentLayer, 'C');
});

test('kapatılan katmandaki seçili nesne seçimden düşer', () => {
  const [id] = doc.addEntities('x', [line('A')]);
  ed.sel.add(id); cell('A', 'on').click(); assert.equal(ed.sel.size, 0);
});

test('yeni katman: seçili katmanın özelliklerini alır, Enter oluşturur, geri alınır', () => {
  doc.layers.get('A').lw = 35; row('A').click();
  LP.startNew();
  const inp = S().ui.draft.querySelector('input');
  assert.equal(inp.value, 'Katman1'); inp.value = 'YENİ'; inp.fire('keydown', { key: 'Enter' });
  const L = doc.layers.get('YENİ'); assert.equal(L.color, '#ff0000'); assert.equal(L.lw, 35);
  assert.deepEqual([...S().sel], ['YENİ']);
  doc.undo(); assert.ok(!doc.layers.has('YENİ')); doc.redo(); assert.ok(doc.layers.has('YENİ'));
  LP.startNew(); S().ui.draft.querySelector('input').fire('keydown', { key: 'Escape' }); assert.equal(doc.layers.size, 6);
  LP.startNew(); const q = S().ui.draft.querySelector('input'); q.value = 'P1,'; q.fire('input');
  assert.ok(doc.layers.has('P1')); assert.ok(S().ui.draft.querySelector('input'), 'virgül: sıradaki katman'); S().ui.draft.querySelector('input').fire('keydown', { key: 'Escape' });
  assert.equal(LP.createLayer('a'), false, 'harf duyarsız ad çakışması'); assert.equal(LP.createLayer('x|y'), false);
});

test('silme: 0, geçerli ve dolu katman (blok içi dahil) silinmez; boş katman geri alınabilir', () => {
  doc.addEntities('x', [line('A')]);
  doc.blocks.set('BLK', { name: 'BLK', basePoint: { x: 0, y: 0 }, entities: [line('C')] });
  assert.equal(LP.deleteLayers(['0', 'A', 'B2', 'C']), 1);
  assert.ok(!doc.layers.has('B2')); assert.ok(doc.layers.has('C')); assert.ok(H.msgs.some(([, e]) => e));
  doc.undo(); assert.deepEqual([...doc.layers.keys()], ['0', 'A', 'B10', 'B2', 'C']);
});

test('yeniden adlandırma: model, açılmamış pafta, blok, geçerli katman ve grup süzgeci; geri alma hepsini döndürür', () => {
  const [id] = doc.addEntities('x', [line('A')]);
  doc.blocks.set('BLK', { name: 'BLK', basePoint: { x: 0, y: 0 }, entities: [line('A')] });
  doc.layouts = [{ name: 'P1', entities: [line('A')], viewports: [{ layer: 'A' }] }];
  saveFilter(doc, { type: 'group', name: 'G', layers: ['A'] });
  ed.currentLayer = 'A';
  row('A').click(); S().ui.list.fire('keydown', { key: 'F2' });
  const inp = row('A').querySelector('input'); inp.value = 'Z'; inp.fire('keydown', { key: 'Enter' });
  const read = () => [doc.items.get(id).e.layer, doc.blocks.get('BLK').entities[0].layer, doc.layouts[0].entities[0].layer, doc.layouts[0].viewports[0].layer, ed.currentLayer, filtersOf(doc)[0].layers[0], [...doc.layers.keys()][1]];
  assert.deepEqual(read(), Array(7).fill('Z'));
  doc.undo(); assert.deepEqual(read(), Array(7).fill('A')); assert.ok(!doc.layers.has('Z'));
  doc.redo(); assert.deepEqual(read(), Array(7).fill('Z')); assert.ok(!doc.layers.has('A'));
  assert.equal(LP.rename('0', 'Q'), false); assert.equal(LP.rename('Z', 'c'), false, 'çakışma');
  assert.equal(LP.rename('B2', 'b2'), true, 'yalnız harf büyüklüğü'); assert.ok(doc.layers.has('b2'));
});

test('yazılan ad, liste yenilense de korunur', () => {
  LP.startRename('A');
  const inp = box.querySelector('.lp-row input'); inp.value = 'yarım';
  H.renderLayers(); assert.equal(box.querySelector('.lp-row input').value, 'yarım');
  inp.fire('keydown', { key: 'Escape' }); assert.ok(doc.layers.has('A'));
});

test('hücre denetimleri: çizgi tipi, kalınlık, saydamlık', () => {
  doc.ltypes.set('DASHED', { name: 'DASHED', pattern: [1, -1] });
  cell('A', 'lt').click(); let c = cell('A', 'lt').querySelector('select'); c.value = 'DASHED'; c.fire('change'); assert.equal(doc.layers.get('A').lt, 'DASHED');
  cell('A', 'lw').click(); c = cell('A', 'lw').querySelector('select'); c.value = '50'; c.fire('change'); assert.equal(doc.layers.get('A').lw, 50);
  cell('A', 'tr').click(); c = cell('A', 'tr').querySelector('input'); c.value = '120'; c.fire('keydown', { key: 'Enter' }); assert.equal(doc.layers.get('A').transparency, 90);
  doc.undo(); doc.undo(); doc.undo(); const L = doc.layers.get('A'); assert.deepEqual([L.lt, L.lw, L.transparency], [undefined, undefined, undefined]);
});

test('klavye: oklar, Ctrl+A, Alt+C; başlık sıralaması kaydedilir', () => {
  const k = (key, o = {}) => S().ui.list.fire('keydown', { key, ...o });
  k('ArrowDown'); k('ArrowDown'); assert.equal(S().focusName, 'A'); k('ArrowDown', { shiftKey: true }); assert.deepEqual([...S().sel], ['A', 'B2']);
  k('c', { altKey: true, code: 'KeyC' }); assert.equal(ed.currentLayer, 'B2');
  k('a', { ctrlKey: true }); assert.equal(S().sel.size, 5);
  box.querySelector('[data-col="name"]').click(); assert.deepEqual(S().names, ['C', 'B10', 'B2', 'A', '0']);
  assert.equal(JSON.parse(localStorage.getItem('voltcad.layerpalette')).sort.dir, -1);
  box.querySelector('[data-col="name"]').click();
});

test('süzgeç ağacı: katman gruba sürüklenir, tek adımda geri alınır', () => {
  saveFilter(doc, { type: 'group', name: 'G', layers: ['A'] });
  S().ui.treeBtn.click();
  const g = S().ui.tree.querySelectorAll('button').find((b) => b.textContent.includes('G') && b.textContent.includes('▣'));
  const dt = dataTransfer(); row('C').fire('dragstart', { dataTransfer: dt }); g.fire('drop', { dataTransfer: dt });
  assert.deepEqual(filtersOf(doc)[0].layers, ['A', 'C']); doc.undo(); assert.deepEqual(filtersOf(doc)[0].layers, ['A']);
  S().ui.treeBtn.click();
});

test('gizli palet çizilmez; ayar doğrulaması; inceleme rolleri işaretli', () => {
  box.classList.add('hidden'); doc.addLayer('X1'); H.renderLayers(); assert.ok(!S().names.includes('X1'));
  box.classList.remove('hidden'); H.renderLayers(); assert.ok(S().names.includes('X1'));
  assert.deepEqual(LT.normalizePrefs({ w: { name: 5, on: 90, lt: 'x' }, hidden: ['name', 'lt', 'yok'], sort: { key: 'yok' } }), { w: { name: 70 }, hidden: ['lt'], sort: { key: 'name', dir: 1 }, tree: null });
  for (const b of box.querySelectorAll('.lp-list button, .lp-bar button, .lp-bar input')) assert.ok(b.getAttribute('data-lprole'), b.title);
  assert.equal(layerPanelDecision({ role: 'edit', type: 'click' }), false); assert.equal(layerPanelDecision({ role: 'select', type: 'dblclick' }), true);
});
