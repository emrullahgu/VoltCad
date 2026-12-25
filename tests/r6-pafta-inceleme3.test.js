// r6-pafta üçüncü bağımsız inceleme: AutoCAD iş akışlarında bulunan kusurların gerileme sınamaları (komut katmanından)
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDxf, audit } from './fixtures/u2-10a.mjs';
import { setHost } from '../src/ext-api.js';
import { Editor, parseZoomInput } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/paper.js';
import '../src/ext/layouts.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { vpLocked, vpOff, vpModelCenter } from '../src/layout/vp.js';

const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function world() {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('x', [line(0, 0, 5000, 0), line(5000, 0, 5000, 3000)]);
  const lay = (name, tab) => ({ name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [line(0, 0, 10, 10)], viewports: [] });
  doc.layouts = [lay('P1', 1), lay('P2', 2)];
  const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, setPointerCapture() {}, focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
  const r = Object.create(Renderer.prototype);
  Object.assign(r, { canvas, doc, dpr: 1, view: { cx: 0, cy: 0, s: 1 }, colors: {}, selection: new Set(), layout: null, hover: null, request() {}, requestOverlay() {}, interact() {} });
  const msgs = [];
  const app = { renderer: r, doc, onSelection() {}, message: (s, bad) => msgs.push((bad ? '!' : '') + s), prompt() {}, onTool() {}, renderLayoutTabs() {}, inLayout: false, layoutIndex: -1, aliases: {} };
  app.setLayout = (i) => {
    app.leaveMspace?.(); ed.cancel(true); ed.sel.clear();
    if (i < 0) { app.inLayout = false; app.layoutIndex = -1; r.layout = null; } else {
      const L = doc.layouts[i], pd = doc.paperDoc(L);
      app.inLayout = true; app.layoutIndex = i;
      r.layout = { L, name: L.name, paperDoc: pd, get viewports() { return L.viewports; }, limits: [0, 0, 420, 297] };
    }
    r.zoomExtents();
  };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer: r, get doc() { return ed.doc; }, modelDoc: doc, unitMm: () => 1, h: () => ({}), toast: () => {}, project: () => ({}), updateTitle() {} });
  const cmd = (...a) => { for (const s of a) if (Array.isArray(s)) ed.tool.onPoint([...s]); else ed.input(s); };
  return { doc, app, ed, r, msgs, cmd };
}

test('ZOOM 1/50XP: etkin pencereye 1:50 ölçek verir; Merkez seçeneğinde de', () => {
  assert.deepEqual(parseZoomInput('1/50xp'), { scale: 0.02, rel: true });
  assert.deepEqual(parseZoomInput('1/2'), { scale: 0.5, rel: false });
  for (const s of ['1/0xp', '1/', '/5', '1/2/3', '1,5/2']) assert.equal(parseZoomInput(s), null, s);
  const { app, r, doc, cmd } = world();
  app.setLayout(0); cmd('MV', [20, 20], [220, 170]);
  const vp = doc.layouts[0].viewports[0], N = () => { r.paperView(); return vp.viewHeight / vp.height; };
  cmd('MS', 'Z', '1/50xp'); assert.ok(Math.abs(N() - 50) < 1e-9, String(N()));
  cmd('Z', 'C', [1000, 500], '1/20XP'); assert.ok(Math.abs(N() - 20) < 1e-9, String(N()));
  const [x, y] = vpModelCenter(vp); assert.ok(Math.hypot(x - 1000, y - 500) < 1e-6);
  cmd('PS'); assert.ok(Math.abs(N() - 20) < 1e-9);
});

test('LAYOUT S: AutoCAD\'deki gibi Set seçeneğidir (pafta silmez); "Model" model alanına geçer', () => {
  const { app, doc, r, msgs, cmd } = world();
  app.setLayout(0); cmd('LAYOUT', 'S', 'P2');
  assert.deepEqual(doc.layouts.map((l) => l.name), ['P1', 'P2']); assert.equal(r.layout.L, doc.layouts[1]);
  cmd('LAYOUT', 'S', 'model'); assert.equal(r.layout, null); assert.ok(!msgs.some((m) => m[0] === '!'), msgs.join());
  cmd('LAYOUT', 'Sil', 'P1'); assert.deepEqual(doc.layouts.map((l) => l.name), ['P2']);
});

test('MVIEW aç / kapat / kilitle: zaten öyle olan pencere değişti sayılmaz, geri alma adımı açılmaz', () => {
  const { app, doc, ed, msgs, cmd } = world();
  app.setLayout(0); cmd('MV', [20, 20], [100, 100]); cmd('MV', [120, 20], [200, 100]);
  const V = doc.layouts[0].viewports, n = ed.doc.undoStack.length;
  cmd('MV', 'ON', 'ALL', ''); assert.equal(msgs.at(-1), 'Değişiklik yok');
  cmd('MV', 'L', 'OFF', 'ALL', ''); assert.equal(msgs.at(-1), 'Değişiklik yok'); assert.equal(ed.doc.undoStack.length, n);
  cmd('MV', 'L', 'ON', 'ALL', ''); assert.equal(msgs.at(-1), '2 pencere değişti'); assert.ok(V.every(vpLocked));
  cmd('MV', 'OFF', 'ALL', ''); assert.ok(V.every(vpOff)); assert.equal(ed.doc.undoStack.length, n + 2);
});

test('tam DXF yazımı: ikinci paftada çok sayıda kâğıt nesnesi kaydı düşürmez', () => {
  const { doc } = world();
  doc.layouts[1].entities = Array.from({ length: 25000 }, (_, i) => line(i % 400, 0, i % 400, 5));
  const txt = writeDxf2004(doc); audit(txt);
  assert.deepEqual(openDxf(txt).layouts.map((L) => L.entities.length), [1, 25000]);
});
