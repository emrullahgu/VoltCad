// rc.5 denetimi (çizim): FARK'ın iki kez sorması, kayıtsız paftanın kâğıdı, VoltCAD DWG'sinin çizgi kalınlığı, *U örneğinde GATTE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './_dom.js';
installDom();
const { CadDocument } = await import('../src/document.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { commitPick } = await import('../src/selection.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
await import('../src/ext/region.js');
await import('../src/ext/blockcmds.js');
await import('../src/ext/blockedit.js');
const PS = await import('../src/plot/pagesetup.js');
const { DWG_DXF_OPTS, writeDwgFromDxf } = await import('../src/dwg/pipeline.js');
const F = await import('./fixtures/u2-10a.mjs');

const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const R = (a, b, c, d) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const line = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const flush = () => new Promise((r) => setTimeout(r, 5));
function editor(doc) {
  const msgs = [], prompts = [];
  const renderer = { canvas: { addEventListener() {}, style: {} }, selection: new Set(), view: { s: 4, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-500, -500, 1500, 1500], toScreen: (x, y) => [x * 4, y * 4], toWorld: (x, y) => [x / 4, y / 4], request() {}, requestOverlay() {} };
  const app = { renderer, doc, aliases: {}, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {}, onSelection() {}, showText: () => true };
  const ed = new Editor(app);
  const at = (x, y) => { const id = ed.hitTest(x, y, 1); assert.ok(id != null); return id; };
  return { ed, app, msgs, prompts, pick: (x, y) => commitPick(ed, [at(x, y)]), enter: async () => { ed.enter(); await flush(); }, run: async (c) => { ed.run(c); await flush(); }, clear: () => { ed.sel.clear(); ed.selectionChanged(); } };
}
const regionsOf = (d) => [...d.items.values()].filter((i) => i.e.type === 'REGION');
/** İki dikdörtgen + daire → bölge; dikdörtgenler birleşik ve (UNION sonucu) seçili */
async function merged() {
  const doc = new CadDocument(); doc.addEntities('x', [R(0, 0, 100, 100), R(50, 0, 200, 100), C(100, 50, 20)]);
  const X = editor(doc);
  for (const id of doc.items.keys()) X.ed.sel.add(id);
  await X.run('REGION'); X.ed.cancel();
  X.pick(0, 50); X.pick(200, 50); await X.run('UNION');
  assert.equal(regionsOf(doc).length, 2); assert.equal(X.ed.sel.size, 1);
  return { doc, ...X };
}

test('FARK: önceki komutun sonucu elle seçildiyse yeniden sorulmaz (istemde, ön seçimle, üstüne tıklayınca)', async () => {
  const ways = {
    istem: async (X) => { X.ed.cancel(); await X.run('SUBTRACT'); X.pick(0, 50); await X.enter(); },
    'ön seçim': async (X) => { X.clear(); X.pick(0, 50); await X.run('SUBTRACT'); },
    'seçiliyken tık': async (X) => { X.pick(0, 50); await X.run('SUBTRACT'); },
  };
  for (const [name, way] of Object.entries(ways)) {
    const X = await merged(); await way(X);
    assert.match(X.prompts.at(-1), /1 bölgeden çıkarılacak/, name);
    X.pick(120, 50); await X.enter();
    assert.equal(regionsOf(X.doc).length, 1, name); assert.match(X.msgs.at(-1), /1 bölgeden 1 bölge çıkarıldı/, name);
  }
});
test('FARK: seçilmemiş sonuç için önce kalacak bölge sorulur; sonuçlardan yalnız birine tıklamak bütün sonuçları seçim yapmaz', async () => {
  const X = await merged(); X.ed.selectionChanged(); // panel yenilemesi seçimi değiştirmez
  await X.run('SUBTRACT'); assert.match(X.prompts.at(-1), /Önce çıkarılacağı/);
  const doc = new CadDocument(); doc.addEntities('x', [R(0, 0, 100, 100), C(100, 50, 20), C(0, 50, 10)]);
  const Y = editor(doc); for (const id of doc.items.keys()) Y.ed.sel.add(id);
  await Y.run('REGION'); assert.equal(Y.ed.sel.size, 3);
  Y.pick(50, 0); await Y.run('SUBTRACT');
  assert.match(Y.prompts.at(-1), /Önce çıkarılacağı/);
});
test('BİRLEŞİM: tek sonuç seçiliyken seçim sorulur, elle seçilen tek bölgede uyarı verilir', async () => {
  const X = await merged(); await X.run('UNION'); assert.match(X.prompts.at(-1), /BİRLEŞİM/);
  X.pick(0, 50); X.pick(120, 50); await X.enter(); assert.equal(regionsOf(X.doc).length, 1);
  const Y = await merged(); Y.clear(); Y.pick(0, 50); await Y.run('UNION'); assert.match(Y.msgs.at(-1), /En az 2 bölge/);
});
