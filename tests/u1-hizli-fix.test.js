// Ü1.1 gözden geçirme düzeltmeleri: PLINE Esc'i başladığı alana yazar; U tekrarı U kalır (UNDO istemi açılmaz);
// Boşluk = Enter tırnak içinde ve ad/yol adımlarında metindir; ZOOM Merkez yüksekliğinde virgüllü ondalık;
// ZOOM Önceki listesi Model ve her pafta için ayrıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { spaceSubmits } from '../src/cmdkeys.js';
import { registry as EXT, setHost } from '../src/ext-api.js';
import '../src/ext/compare.js';
import '../src/ext/journal.js';
import '../src/ext/layerstates.js';

const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

function mkEditor(doc = new CadDocument()) {
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {},
    zoomExtents() { this.view = { cx: 50, cy: 30, s: 2 }; },
    zoomBox(b) { this.view = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, s: 3 }; },
  };
  const msgs = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt() {}, onTool() {} };
  return { ed: new Editor(app), doc, renderer, msgs, app };
}

test('PLINE: alan (pafta sekmesi) değiştikten sonra gelen Esc, polylinei başladığı Model alanına yazar', () => {
  const { ed, doc, renderer, app } = mkEditor();
  ed.run('PL'); ed.input('0,0'); ed.input('10,0');
  const paper = new CadDocument();
  app.inLayout = true; app.layoutIndex = 0; renderer.layout = { paperDoc: paper, viewports: [] };
  assert.equal(ed.doc, paper, 'editör artık paftayı gösteriyor');
  ed.cancel(true);
  assert.equal(doc.items.size, 1, 'Model alanında');
  assert.equal(paper.items.size, 0, 'paftaya yazılmadı');
  // Enter ile bitirme de aynı alana yazar
  app.inLayout = false; renderer.layout = null;
  ed.run('PL'); ed.input('0,5'); ed.input('10,5');
  app.inLayout = true; renderer.layout = { paperDoc: paper, viewports: [] };
  ed.tool.finish();
  assert.equal(doc.items.size, 2);
  assert.equal(paper.items.size, 0);
});

test('U sonrası boşta Enter yine U\'dur: tek adım geri alır, UNDO seçenek istemini açmaz; UNDO tekrarı UNDO kalır', () => {
  const doc = new CadDocument();
  doc.addEntities('a', [line(0, 0, 1, 0)]);
  doc.addEntities('b', [line(0, 1, 1, 1)]);
  doc.addEntities('c', [line(0, 2, 1, 2)]);
  const { ed } = mkEditor(doc);
  const prev = EXT.actions.undoopts;
  let opts = 0;
  EXT.actions.undoopts = () => { opts++; };
  try {
    ed.run('U');
    assert.equal(doc.items.size, 2);
    ed.enter();
    assert.equal(doc.items.size, 1, 'Enter: ikinci U');
    assert.equal(opts, 0, 'UNDO istemi açılmadı');
    ed.run('undo'); // menü/araç çubuğu iç adı: tek adım değil, UNDO komutu
    assert.equal(opts, 1);
    ed.enter();
    assert.equal(opts, 2, 'UNDO tekrarı UNDO');
    ed.run('u'); ed.enter();
    assert.equal(doc.items.size, 0);
    assert.equal(opts, 2);
  } finally {
    if (prev) EXT.actions.undoopts = prev; else delete EXT.actions.undoopts;
  }
});

test('Boşluk = Enter: kapanmamış çift tırnak içinde boşluk metindir; tırnak kapanınca gönderir', () => {
  assert.equal(spaceSubmits('"C:\\Program'), false);
  assert.equal(spaceSubmits('"C:\\Program Files\\x.dxf"'), true);
  assert.equal(spaceSubmits('a "b'), false);
  assert.equal(spaceSubmits('L'), true);
});

test('ad/yol adımları boşluk kabul eder: -KARSILASTIR yol/sürüm, -SURUM adı, -LAYERSTATE adı (seçenek adımı etmez)', () => {
  const doc = new CadDocument();
  const ed = { doc, sel: new Set(), selectionChanged() {}, setPrompt() {}, finishTool() { this.tool = null; }, app: { message() {} } };
  setHost({ editor: ed, modelDoc: doc, get doc() { return doc; }, app: ed.app, toast() {}, renderLayers() {}, renderer: { request() {} } });

  const cmp = EXT.tools.comparecl(ed);
  assert.equal(cmp.spaces, false, 'ana seçenek adımı');
  assert.equal(spaceSubmits('F', cmp), true);
  cmp.onValue('F');
  assert.equal(cmp.spaces, true);
  assert.equal(spaceSubmits('C:\\Program Files\\x.dxf', cmp), false, 'yol adımı');
  const cmp2 = EXT.tools.comparecl(ed);
  cmp2.onValue('V');
  assert.equal(spaceSubmits('Revizyon', cmp2), false, 'sürüm adı adımı');

  const ver = EXT.tools.surumcl(ed);
  assert.equal(spaceSubmits('S', ver), true);
  ver.onValue('S');
  assert.equal(spaceSubmits('Revizyon', ver), false, '"Revizyon A" yazılabilir');

  const ls = EXT.tools.layerstatecl(ed);
  assert.equal(spaceSubmits('K', ls), true);
  ls.onValue('K');
  assert.equal(spaceSubmits('Plan', ls), false, 'durum adı');
  const ls2 = EXT.tools.layerstatecl(ed);
  ls2.onValue('H');
  assert.equal(spaceSubmits('K', ls2), true, 'hazır durum anahtarı: seçenek sözcüğü');
});

test('ZOOM Merkez: yükseklikte "2,5" ondalık sayılır; geçersiz girdi ileti verir', () => {
  const { ed, renderer, msgs } = mkEditor();
  ed.run('Z'); ed.input('C'); ed.tool.onPoint([5, 5]);
  ed.input('2,5');
  assert.deepEqual(renderer.view, { cx: 5, cy: 5, s: 600 / 2.5 });
  assert.equal(ed.tool, null);
  ed.run('Z'); ed.input('C'); ed.tool.onPoint([1, 1]);
  ed.input('abc');
  assert.equal(ed.tool?.name, 'zoom', 'istem sürer');
  assert.ok(msgs.some(([m, err]) => err && /Geçersiz/.test(m)));
});

test('ZOOM Önceki: Model ve her pafta kendi görünüm listesini tutar', () => {
  const { ed, renderer, app, msgs } = mkEditor();
  renderer.view = { cx: 1, cy: 1, s: 1 };
  ed.run('Z'); ed.input('E'); // Model: {1,1,1} listede
  app.inLayout = true; app.layoutIndex = 0;
  renderer.view = { cx: 200, cy: 150, s: 0.5 };
  ed.run('Z'); ed.input('P');
  assert.deepEqual(renderer.view, { cx: 200, cy: 150, s: 0.5 }, 'pafta Model görünümüne atlamaz');
  assert.ok(msgs.some(([m]) => /Önceki görünüm yok/.test(m)));
  app.inLayout = false; app.layoutIndex = -1;
  ed.run('Z'); ed.input('P');
  assert.deepEqual(renderer.view, { cx: 1, cy: 1, s: 1 }, 'Model kendi önceki görünümüne döner');
});
