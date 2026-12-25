// r6-pafta: dönük pencerede MSPACE, model alanı bölmeleri (VPORTS), alan başına görünüm — gerçek Renderer ve Editor, DOM'suz
import test from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { CadDocument } from '../src/document.js';
import { keywordConflicts } from '../src/prompt.js';
import '../src/ext/paper.js';
import { TILE_KEYS, tileFilter } from '../src/ext/tiles.js';
import { setVpTwist, vpMap, vpModelCenter } from '../src/layout/vp.js';
import { regionOf, regionCenter, tilesOf } from '../src/layout/region.js';
import { activateTile, storeTile, syncTiles } from '../src/layout/tiles.js';
import { rememberView, recallView, packView, applyView } from '../src/layout/spaceview.js';
import { applyWindow } from '../src/selection.js';
import { lib, audit } from './fixtures/u2-10a.mjs';
import { Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { vportRecords, readVports } from '../src/layout/vportdxf.js';
import { openedView } from '../src/layout/spaceview.js';
import { paperPoint } from '../src/layout/mspace.js';
import { drawMaxView } from '../src/layout/vpdraw.js';
import { captureState } from '../src/tabs/state.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const nearP = (p, q, e = 1e-6) => { near(p[0], q[0], e); near(p[1], q[1], e); };
const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function world(W = 800, H = 600) {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('x', [line(0, 0, 5000, 0), line(5000, 0, 5000, 3000)]);
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  const canvas = { width: W, height: H, style: {}, addEventListener() {}, setPointerCapture() {}, focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height }) };
  const r = Object.create(Renderer.prototype);
  Object.assign(r, { canvas, doc, dpr: 1, view: { cx: 0, cy: 0, s: 1 }, colors: {}, selection: new Set(), layout: null, hover: null, request() {}, requestSelection() {}, requestOverlay() {}, interact() {} });
  const msgs = [];
  const app = { renderer: r, doc, onSelection() {}, message: (s, bad) => msgs.push((bad ? '!' : '') + s), prompt() {}, onTool() {}, renderLayoutTabs() {}, inLayout: false, layoutIndex: -1, aliases: {} };
  app.setLayout = (i) => {
    app.leaveMspace?.(); rememberView(r); ed.cancel(true); ed.sel.clear();
    if (i < 0) { app.inLayout = false; app.layoutIndex = -1; r.layout = null; } else {
      const L = doc.layouts[i], pd = doc.paperDoc(L);
      app.inLayout = true; app.layoutIndex = i;
      r.layout = { L, name: L.name, paperDoc: pd, get viewports() { return L.viewports; }, limits: [0, 0, 420, 297] };
    }
    if (!recallView(r)) r.zoomExtents();
  };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer: r, get doc() { return ed.doc; }, modelDoc: doc, unitMm: () => 1, h: () => ({}), toast: () => {}, project: () => ({}), updateTitle() {} });
  r.zoomExtents();
  return { doc, app, ed, r, msgs, L: doc.layouts[0] };
}
const type = (ed, s) => ed.input(s);

test('VPMAX dönük görünümü, pencere katmanlarını ve model bölmelerini korur', () => {
  const { app, ed, r, L, doc } = world();
  ed.run('vports'); type(ed, '2'); type(ed, 'V');
  activateTile(r, 1);
  const model = packView(doc, r.view, r);
  app.setLayout(0);
  ed.doc.addEntities('p', [app.makeViewport([20, 20, 220, 170])]);
  const vp = L.viewports[0];
  setVpTwist(vp, 90);
  vp.frozenLayers = ['0'];
  const before = structuredClone(vp);
  ed.run('vpmax');
  assert.equal(tilesOf(r), null);
  nearP(r.toScreen(2500, 1500), [400, 300]);
  nearP(r.toScreen(2500 + 100, 1500), [400, 300 - 100 * r.view.s]);
  nearP(r.toWorld(400, 300 - 100 * r.view.s), [2600, 1500]);
  assert.equal(ed.hitTest(100, 0, 1), null);
  const ctx = { save() {}, restore() {}, translate() {}, rotate(a) { near(a, -Math.PI / 2); } };
  r.drawTo = (_, w, h, view) => {
    assert.equal(w, h); assert.ok(w >= 1000);
    assert.equal(view, r.view);
    assert.ok(doc.layers.get('0').frozen);
  };
  drawMaxView(r, ctx, 800, 600);
  assert.equal(doc.layers.get('0').frozen, false);
  r.panBy(100, 10);
  assert.deepEqual(packView(doc, r.view, r), model);
  ed.run('vpmin');
  assert.deepEqual(vp, before);
  app.setLayout(-1);
  assert.deepEqual(packView(doc, r.view, r), model);
  app.setLayout(0); ed.run('vpmax');
  const st = captureState({ app, editor: ed, renderer: r }, {});
  assert.equal(app.vpMaxed, null);
  assert.equal(r.maxView, null);
  assert.deepEqual(st.view, { cx: model.cx, cy: model.cy, s: model.s });
  assert.ok(tilesOf(r));
  assert.equal(ed.hitTest(100, 0, 1), doc.order[0]);
});

for (const locked of [false, true]) test(`dönük pencerede MSPACE${locked ? ' (kilitli)' : ''}: ekran = kâğıttaki görüntü, kaydırma ve yakınlaştırma imlece göre`, () => {
  const { app, ed, r, L } = world();
  app.setLayout(0);
  const v0 = app.makeViewport([20, 20, 220, 170]);
  ed.doc.addEntities('p', [v0]);
  const vp = L.viewports[0];
  setVpTwist(vp, 30); vp.locked = locked;
  assert.equal(app.enterMspace(vp), true);
  const check = () => { // model → ekran, pencere eşlemesi + kâğıt görünümüyle aynı olmalı
    r.paperView();
    const P = r.paperView(), m = vpMap(vp);
    for (const [x, y] of [[0, 0], [5000, 0], [5000, 3000], [1234, -567]]) {
      const [px, py] = m.toPaper(x, y), s = r.toScreen(x, y);
      nearP(s, [(px - P.cx) * P.s + 400, 300 - (py - P.cy) * P.s], 1e-4);
      nearP(r.toWorld(...s), [x, y], 1e-5);
      nearP(paperPoint(r, ...s), [px, py], 1e-5);
    }
  };
  check();
  const w = r.toWorld(310, 260), pan = r.toWorld(400, 300);
  r.zoomAt(310, 260, 2); check(); nearP(r.toWorld(310, 260), w, 1e-5);
  r.zoomAt(310, 260, 0.5); check();
  r.panBy(25, -40); check(); nearP(r.toWorld(425, 260), pan, 1e-5);
  r.zoomExtents(); check();
  for (const [x, y] of [[0, 0], [5000, 0], [5000, 3000]]) { const s = r.toScreen(x, y), g = regionOf(r); assert.ok(s[0] >= g[0] - 1 && s[0] <= g[0] + g[2] + 1 && s[1] >= g[1] - 1 && s[1] <= g[1] + g[3] + 1); }
  const tw = vp.twistAngle; app.leaveMspace(); near(tw, 30); near(vp.twistAngle, 30);
});

test('dönük pencerede seçim penceresi ekrandaki dikdörtgendir', () => {
  const { app, ed, r, L, doc } = world();
  app.setLayout(0); ed.doc.addEntities('p', [app.makeViewport([20, 20, 220, 170])]);
  setVpTwist(L.viewports[0], 45); app.enterMspace(L.viewports[0]);
  const id = doc.order[0], [a, b] = [r.toScreen(0, 0), r.toScreen(5000, 0)]; // ekranda 45° eğik çizgi
  const x0 = Math.min(a[0], b[0]) - 3, x1 = Math.max(a[0], b[0]) + 3, y0 = Math.min(a[1], b[1]) - 3, y1 = Math.max(a[1], b[1]) + 3;
  applyWindow(ed, r.toWorld(x0, y1), r.toWorld(x1, y0));
  assert.deepEqual([...ed.sel], [id], 'soldan sağa: yalnız içeride kalan');
  ed.sel.clear();
  applyWindow(ed, r.toWorld(x0, y1), r.toWorld((x0 + x1) / 2, y0));
  assert.equal(ed.sel.size, 0);
  applyWindow(ed, r.toWorld((x0 + x1) / 2, y1), r.toWorld(x0, y0));
  assert.ok(ed.sel.has(id), 'sağdan sola: değen');
});

test('ZOOM nX pencerenin ortasına göre (MSPACE)', () => {
  const { app, ed, r, L } = world();
  app.setLayout(0); ed.doc.addEntities('p', [app.makeViewport([20, 20, 120, 90])]);
  const vp = L.viewports[0]; app.enterMspace(vp);
  const c = vpModelCenter(vp), h = vp.viewHeight;
  ed.run('zoom'); type(ed, '2X'); r.paperView();
  nearP(vpModelCenter(vp), c, 1e-6); near(vp.viewHeight, h / 2, 1e-6);
});

test('VPORTS modelde: böl, etkinleştir, birleştir, tek görünüm, geçiş', () => {
  assert.deepEqual(keywordConflicts(Object.values(TILE_KEYS)), []);
  const { ed, r, doc } = world(), step = () => doc.undoStack.length, n0 = step();
  const c0 = regionCenter(r), s0 = r.view.s;
  ed.run('vports'); type(ed, '2'); type(ed, 'V');
  assert.ok(!ed.tool); assert.equal(tilesOf(r).list.length, 2); assert.equal(tilesOf(r).act, 0);
  assert.deepEqual(regionOf(r), [0, 0, 400, 600]);
  nearP(regionCenter(r), c0); near(r.view.s, s0 / 2); // görüntünün tamamı bölmeye sığar
  r.zoomBox([0, 0, 100, 100]); nearP(regionCenter(r), [50, 50]);
  // sağdaki bölme kendi görünümünü korur
  assert.ok(activateTile(r, 1)); nearP(regionCenter(r), c0); nearP(r.toWorld(600, 300), c0);
  assert.ok(activateTile(r, 0)); nearP(r.toWorld(200, 300), [50, 50]);
  // viewRect yalnız bölmeyi verir
  const v = r.viewRect(); near((v[0] + v[2]) / 2, 50); near((v[2] - v[0]) * r.view.s, 400);
  // etkin (sol) bölme alt alta ikiye ayrılır; sağdaki ile birleşemez, alttaki ile birleşir
  ed.run('vports'); type(ed, '2'); type(ed, 'H');
  const T = tilesOf(r); assert.equal(T.list.length, 3);
  ed.run('vports'); type(ed, 'J'); ed.tool.onTile(2); assert.ok(ed.tool, 'dikdörtgen olmayan birleşim reddedilir');
  ed.tool.onTile(1); assert.ok(!ed.tool); assert.equal(tilesOf(r).list.length, 2); assert.deepEqual(regionOf(r), [0, 0, 400, 600]);
  ed.run('vports'); type(ed, 'SI'); assert.equal(tilesOf(r), null); nearP([r.view.cx, r.view.cy], [50, 50]);
  ed.run('vports'); type(ed, 'T'); assert.equal(tilesOf(r).list.length, 2); nearP(regionCenter(r), [50, 50]);
  assert.equal(step(), n0, 'görünüm işlemi geri alma adımı oluşturmaz');
});

test('VPORTS: çizgi bir bölmede başlar, ötekinde biter; imleç etkin olmayan bölmede kalmaz', () => {
  const { ed, r, doc } = world();
  ed.run('vports'); type(ed, '2'); type(ed, 'V');
  r.zoomBox([0, 0, 100, 100]); activateTile(r, 1); r.zoomBox([4000, 2000, 4100, 2100]); activateTile(r, 0);
  ed.run('line'); ed.tool.onPoint([10, 10]);
  const ev = (x, y, button = 0) => ({ clientX: x, clientY: y, button });
  assert.equal(tileFilter('move', ev(600, 300), ed), true); assert.equal(ed.canvas.style.cursor, 'default');
  assert.equal(tileFilter('down', ev(600, 300), ed), true); assert.equal(tilesOf(r).act, 1); assert.ok(ed.tool, 'komut sürer');
  assert.equal(tileFilter('down', ev(600, 300), ed), false, 'etkin bölmede olay editöre geçer');
  nearP(r.toWorld(600, 300), [4050, 2050]);
  ed.tool.onPoint(r.toWorld(600, 300)); ed.enter();
  const e = doc.items.get(doc.order.at(-1)).e; nearP([e.endPoint.x, e.endPoint.y], [4050, 2050]);
  // seçim penceresi açıkken bölme değişmez
  ed.selWin = { a: [0, 0], cur: [0, 0], doc: ed.doc }; assert.equal(tileFilter('down', ev(100, 300), ed), false); ed.selWin = null;
});

test('VPORTS: tuval boyutu değişince etkin bölmenin ortası korunur; adlı düzen ve .vcad gidiş-dönüşü', () => {
  const { ed, r, doc } = world();
  ed.run('vports'); type(ed, '3'); type(ed, 'R'); // büyük bölme sağda ve etkin
  assert.deepEqual(regionOf(r), [400, 0, 400, 600]);
  r.zoomBox([0, 0, 100, 100]);
  r.canvas.width = 500; r.canvas.height = 400; syncTiles(r); nearP(regionCenter(r), [50, 50]);
  ed.run('vports'); type(ed, 'Kaydet'); type(ed, 'Kat planı');
  ed.run('vports'); type(ed, 'SI');
  ed.run('vports'); type(ed, 'Restore'); type(ed, 'kat PLANI'); assert.equal(tilesOf(r).list.length, 3); nearP(regionCenter(r), [50, 50]);
  const file = JSON.parse(JSON.stringify(doc.toNative({ view: packView(doc, null, r) })));
  const b = world(1000, 700); b.doc.loadNative(file, 'x'); applyView(b.r, file.view);
  assert.equal(tilesOf(b.r).list.length, 3); assert.equal(tilesOf(b.r).act, tilesOf(r).act); nearP(regionCenter(b.r), [50, 50]);
  assert.deepEqual(Object.keys(b.doc.vtileSaved), ['Kat planı']);
  applyView(b.r, { cx: 1, cy: 2, s: 3, tiles: { cur: { list: [{ box: [0, 0, 1, 1], cx: 0, cy: 0, s: -1 }, {}] } } }); // bozuk düzen
  assert.equal(tilesOf(b.r), null); assert.deepEqual(b.r.view, { cx: 1, cy: 2, s: 3 });
  assert.equal(packView(new CadDocument(), null), null);
});

test('sekme değişince her alan görünümünü korur; paftadayken kayıt model görünümünü yazar', () => {
  const { app, r, doc, ed } = world();
  r.zoomBox([100, 100, 200, 200]); const m = { ...r.view };
  app.setLayout(0); r.zoomBox([0, 0, 50, 50]); const p = { ...r.view };
  assert.deepEqual(packView(doc, null, r), m);
  app.setLayout(-1); assert.deepEqual(r.view, m);
  app.setLayout(0); assert.deepEqual(r.view, p);
  // bölünmüş modelden paftaya gidip dönmek
  app.setLayout(-1); ed.run('vports'); type(ed, '4'); activateTile(r, 3); r.zoomBox([0, 0, 10, 10]);
  app.setLayout(0); assert.deepEqual(regionOf(r), [0, 0, 800, 600]); assert.equal(storeTile(r), null);
  app.setLayout(-1); nearP(regionCenter(r), [5, 5]); assert.equal(tilesOf(r).act, 3);
});

test('kilitli pencere VPROTATE ile dönmez', () => {
  const { app, ed, L, msgs } = world();
  app.setLayout(0); ed.doc.addEntities('p', [app.makeViewport([20, 20, 220, 170])]); L.viewports[0].locked = true;
  for (const c of ['vpclip', 'mvsetup']) { ed.run(c); assert.ok(ed.tool); ed.cancel(true); }
  ed.run('vprotate'); assert.ok(!ed.tool); assert.match(msgs.at(-1), /^!.*kilitli/);
  L.viewports.length = 0; app.setLayout(-1); L._doc = null; app.setLayout(0);
  for (const c of ['vpclip', 'vprotate', 'vports']) { ed.run(c); if (c !== 'vports') { assert.ok(!ed.tool, c); assert.match(msgs.at(-1), /pencere yok/); } else assert.ok(ed.tool); }
});

test('VPORT tablosu: görünüm, bölmeler ve adlı düzenler DXF gidiş-dönüşünde korunur', () => {
  const { ed, r, doc } = world();
  r.zoomBox([1000, 1000, 2000, 1500]);
  const open = (d) => { const txt = writeDxf2004(d), b = Buffer.from(txt, 'latin1'); audit(txt); return parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
  const tek = open(doc).vports.filter((v) => /active/i.test(v.name));
  assert.equal(tek.length, 1); near(tek[0].center.x, 1500); near(tek[0].center.y, 1250); near(tek[0].viewHeight, 600 / r.view.s, 1e-4); near(tek[0].aspectRatio, 800 / 600, 1e-6);
  ed.run('vports'); type(ed, '3'); type(ed, 'L'); r.zoomBox([0, 0, 100, 100]);
  ed.run('vports'); type(ed, 'Kaydet'); type(ed, 'Şalt odası');
  const want = vportRecords(doc, r), db = open(doc), b = new CadDocument();
  readVports(db, b);
  assert.equal(b.vtiles.list.length, 3); assert.deepEqual(Object.keys(b.vtileSaved), ['Şalt odası']);
  b.vtiles.list.forEach((q, i) => { const w = want.get('*Active')[i]; q.box.forEach((v, k) => near(v, w.box[k])); near(q.cx, w.cx, 1e-4); near(q.vh, w.h, 1e-4); });
  assert.equal(vportRecords(b).get('Şalt odası').length, 3, 'açılıp hiç kullanılmayan düzen yeniden yazılır');
  r.doc = b; openedView(r); assert.equal(tilesOf(r).act, 0); nearP(regionCenter(r), [50, 50], 1e-4);
  assert.ok(tilesOf(r).list.every((q) => !q.vh));
});

test('VPORT tablosu: ekranı olmayan belge çizim sınırlarını yazar; 3B görünümlü düzen alınmaz', () => {
  const d = new CadDocument(); d.addEntities('x', [line(500000, 4000000, 500100, 4000050)]);
  const [q] = vportRecords(d).get('*Active'); near(q.cx, 500050); near(q.cy, 4000025); assert.ok(q.h >= 50 && q.h * q.a >= 100);
  assert.equal(vportRecords(new CadDocument()).size, 0);
  const e = (x0, x1, dir) => ({ name: '*ACTIVE', lowerLeftCorner: { x: x0, y: 0 }, upperRightCorner: { x: x1, y: 1 }, center: { x: 0, y: 0 }, viewHeight: 10, aspectRatio: 1, viewDirectionFromTarget: dir });
  readVports({ vports: [e(0, 0.5, { x: 0, y: 0, z: 1 }), e(0.5, 1, { x: 1, y: 1, z: 1 })] }, d); assert.ok(!d.vtiles);
});
