// Pencere katman ayarı küçük harfli katmanda kopyayla taşınır; alansız sınırdan pencere açılmaz (gerçek Editor, DOM'suz)
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDxf } from './fixtures/u2-10a.mjs';
import { setHost } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/paper.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { duplicateLayout } from '../src/layout/list.js';
import { layoutTemplateDoc } from '../src/layout/template.js';
import { copyLayout } from '../src/content.js';
import { ovrOf, isVpFrozen, setVpOverride, setVpFrozen } from '../src/vplayers.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ringEncloses } from '../src/layout/vp.js';

function world() {
  const doc = new CadDocument(); doc.units = 4;
  for (const name of ['Duvar', 'kapı']) doc.layers.set(name, { name, color: '#ff0000', aci: 1, off: false, frozen: false, locked: false, lt: 'CONTINUOUS' });
  doc.addEntities('x', [{ type: 'LINE', layer: 'Duvar', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5000, y: 3000, z: 0 } }]);
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  const L = doc.layouts[0], pd = doc.paperDoc(L), msgs = [];
  const r = { canvas: { style: {}, addEventListener() {}, setPointerCapture() {}, focus() {} }, doc, selection: new Set(), view: { s: 2, cx: 210, cy: 150 }, W: 800, H: 600, requestOverlay() {}, request() {},
    layout: { L, name: 'P1', paperDoc: pd, get viewports() { return L.viewports; }, limits: [0, 0, 420, 297] }, paperView() { return this.view; }, toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y] };
  const app = { renderer: r, doc, onSelection() {}, message: (s, bad) => msgs.push((bad ? '!' : '') + s), prompt() {}, onTool() {}, inLayout: true, layoutIndex: 0, aliases: {} };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer: r, get doc() { return ed.doc; }, modelDoc: doc, unitMm: () => 1, h: () => ({}), toast() {}, project: () => ({}), updateTitle() {} });
  return { doc, app, ed, pd, L, msgs };
}
const pt = (ed, x, y) => ed.tool.onPoint([x, y]);
const type = (ed, s) => ed.input(s);
function withOverride() {
  const w = world();
  w.pd.addEntities('p', [w.app.makeViewport([20, 20, 220, 170])]);
  const vp = w.L.viewports[0];
  setVpOverride(vp, 'Duvar', { color: '#0000ff', aci: 5 }); setVpFrozen(vp, 'kapı', true);
  return w;
}
const check = (vp, what) => { assert.equal(ovrOf(vp, 'Duvar')?.aci, 5, what); assert.ok(isVpFrozen(vp, 'kapı'), what); };

test('pafta kopyası: küçük harfli katmanın pencere ayarı kopyada, .vcad ve DXF sonrasında durur', () => {
  const { doc, L } = withOverride();
  const N = duplicateLayout(doc, L);
  check(N.viewports[0], 'kopya');
  const v = new CadDocument(); v.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'x.vcad');
  check(v.layouts.find((l) => l.name === N.name).viewports[0], 'vcad');
  const d = openDxf(writeDxf2004(doc));
  check(d.layouts.find((l) => l.name === N.name).viewports.at(-1), 'dxf');
});

test('şablon ve başka çizime alma: küçük harfli katmanın pencere ayarı taşınır', () => {
  const { doc, L } = withOverride();
  const tpl = layoutTemplateDoc(doc, L);
  check(tpl.layouts[0].viewports[0], 'şablon');
  assert.deepEqual([...tpl.layers.keys()].filter((n) => n.toUpperCase() === 'DUVAR'), ['Duvar'], 'katman kendi adıyla, bir kez');
  const file = openDxf(writeDxf2004(tpl)), other = world().doc;
  copyLayout(other, file, file.layouts[0], 'X');
  check(other.layouts.at(-1).viewports[0], 'başka çizim');
});

test('pano: yapıştırılan pencerede küçük harfli katmanın ayarı durur', () => {
  const { pd } = withOverride();
  const clip = decodeClip(encodeClip(buildClip(pd, [...pd.items.keys()])).text), t = world();
  commitPaste(t.pd, planPaste(t.pd, clip), [0, 0], 'y');
  check(t.L.viewports[0], 'pano');
});

test('MVIEW Çokgen ve Nesne: alanı olmayan sınırdan pencere açılmaz', () => {
  for (const P of [[[10, 10], [60, 10], [110, 10]], [[10, 10], [10, 60], [10, 110]], [[10, 10], [10, 10], [10, 10]], [[10, 10], [60, 60], [110, 110]]]) {
    const { ed, pd, L, msgs, doc } = world();
    ed.run('mview'); type(ed, 'P'); for (const [x, y] of P) pt(ed, x, y); type(ed, 'C');
    assert.equal(L.viewports.length, 0, 'çokgen ' + JSON.stringify(P)); assert.equal(pd.order.length, 0); assert.ok(!ed.tool); assert.match(msgs.at(-1), /^!/);
    assert.ok(!doc.layers.has('PENCERE'), 'reddedilen işlem katman açmaz');
    const [id] = pd.addEntities('d', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: P.map(([x, y]) => ({ x, y, bulge: 0 })) }]);
    ed.run('mview'); type(ed, 'O'); ed.tool.spec.onSelection([id]);
    assert.equal(L.viewports.length, 0, 'nesne ' + JSON.stringify(P)); assert.equal(pd.order.length, 1); assert.match(msgs.at(-1), /^!/);
  }
});

test('kendi üstünden geri dönen sınır (A-B-C-B) alan kapatmaz: MVIEW ve VPCLIP reddeder, sekiz biçimli sınır geçerlidir', () => {
  const back = [
    [[10, 10], [60, 10], [60, 80], [60, 10]], // A-B-C-B
    [[10, 10], [60, 10], [60, 80], [60, 40], [60, 10], [30, 10]], // aynı yol, başka köşelerle geri dönüş
    [[10, 10], [60, 60], [110, 10], [60, 60]], // eğik
    [[50, 50], [90, 50], [50, 50], [50, 90], [50, 50], [10, 20]], // yıldız
  ];
  for (const P of back) {
    assert.ok(!ringEncloses(P.flat()), JSON.stringify(P));
    const { ed, pd, L, msgs } = world();
    ed.run('mview'); type(ed, 'P'); for (const [x, y] of P) pt(ed, x, y); type(ed, 'C');
    assert.equal(L.viewports.length, 0); assert.match(msgs.at(-1), /^!/);
    const [id] = pd.addEntities('d', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: P.map(([x, y]) => ({ x, y, bulge: 0 })) }]);
    ed.run('mview'); type(ed, 'O'); ed.tool.spec.onSelection([id]);
    assert.equal(L.viewports.length, 0); assert.match(msgs.at(-1), /^!/);
    const w = withOverride(), vp = w.L.viewports[0], was = [vp.width, vp.height], n = w.pd.order.length;
    w.ed.run('vpclip'); type(w.ed, 'P'); for (const [x, y] of P) pt(w.ed, x, y); type(w.ed, 'C');
    assert.ok(!vp.clipUid && !w.ed.tool); assert.deepEqual([vp.width, vp.height], was); assert.equal(w.pd.order.length, n); assert.match(w.msgs.at(-1), /^!/);
  }
  assert.ok(ringEncloses([0, 0, 10, 10, 10, 0, 0, 10]), 'sekiz: işaretli alan 0, alan var');
  assert.ok(ringEncloses([0, 0, 10, 0, 10, 10, 10, 0, 10, -5, 0, -5]), 'çıkıntısı geri dönen gerçek alan');
  assert.ok(ringEncloses([0, 0, 10, 0, 10, 0.001, 0, 0.001]), 'ince ama gerçek');
});

test('MVIEW: kendini kesen ya da yaylı sınır geçerlidir', () => {
  const { ed, pd, L } = world();
  ed.run('mview'); type(ed, 'P'); for (const [x, y] of [[10, 10], [110, 110], [110, 10], [10, 110]]) pt(ed, x, y); type(ed, 'C');
  assert.equal(L.viewports.length, 1);
  const [id] = pd.addEntities('d', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 200, y: 50, bulge: 1 }, { x: 260, y: 50, bulge: 1 }] }]);
  ed.run('mview'); type(ed, 'O'); ed.tool.spec.onSelection([id]);
  assert.equal(L.viewports.length, 2); assert.ok(L.viewports[1].viewHeight > 0);
});

test('VPCLIP: alanı olmayan sınır pencereyi değiştirmez, geçerli sınır kırpar', () => {
  const { ed, pd, L, msgs } = withOverride(), vp = () => L.viewports[0], was = [vp().width, vp().height];
  ed.hitTest = () => flat;
  const [flat] = pd.addEntities('d', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [30, 60, 90].map((x) => ({ x, y: x, bulge: 0 })) }]);
  ed.run('vpclip'); pt(ed, 60, 60);
  assert.ok(!vp().clipUid); assert.match(msgs.at(-1), /^!/); if (ed.tool) ed.finishTool();
  const clip = (P) => { ed.run('vpclip'); type(ed, 'P'); for (const [x, y] of P) pt(ed, x, y); type(ed, 'C'); };
  const n = pd.order.length;
  clip([[30, 30], [60, 60], [90, 90]]);
  assert.ok(!vp().clipUid && !ed.tool); assert.equal(pd.order.length, n); assert.deepEqual([vp().width, vp().height], was); assert.match(msgs.at(-1), /^!/);
  clip([[30, 30], [130, 30], [80, 90]]);
  assert.ok(vp().clipUid); assert.equal(vp().width, 100); assert.ok(vp().viewHeight > 0);
});

test('MVIEW Nesne: yarıçapı sıfır daire ve düz kalın çoklu çizgi reddedilir; daire ve elips kabul edilir', () => {
  const P = (x, y) => ({ x, y, z: 0 }), run = (e) => { const w = world(), [id] = w.pd.addEntities('d', [e]); w.ed.run('mview'); type(w.ed, 'O'); w.ed.tool?.spec.onSelection([id]); return w.L.viewports.length; };
  assert.equal(run({ type: 'CIRCLE', layer: '0', center: P(50, 50), radius: 0 }), 0);
  assert.equal(run({ type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 4, vertices: [10, 60, 110].map((x) => ({ x, y: 20, bulge: 0 })) }), 0);
  assert.equal(run({ type: 'CIRCLE', layer: '0', center: P(50, 50), radius: 20 }), 1);
  assert.equal(run({ type: 'ELLIPSE', layer: '0', center: P(90, 90), majorAxisEndPoint: P(40, 0), axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI }), 1);
});
