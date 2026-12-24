// r6-pafta: pafta listesi, pencere komutları, MSPACE / VPMAX, CHSPACE (gerçek Editor, DOM'suz)
import test from 'node:test';
import assert from 'node:assert/strict';
import { LN } from './fixtures/u2-10a.mjs';
import { registry, setHost } from '../src/ext-api.js';
import { Editor, resolveCommand } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { keywordConflicts } from '../src/prompt.js';
import { KEYS, ARR, SETUP, ALIGN, applyScale, changeSpace } from '../src/ext/paper.js';
import { ops, LAYOUT_KEYS } from '../src/ext/layouts.js';
import { gripOptions, entityGrips, stretchByGrips } from '../src/grips.js';
import { msPaperView, msZoomBox } from '../src/layout/vpdraw.js';
import { splitBox, vpMap, vpScaleN, setVpTwist, clipRing, vpLocked, stretchVp, vpBox } from '../src/layout/vp.js';
import { addLayout, renameLayout, deleteLayout, duplicateLayout, moveLayout } from '../src/layout/list.js';
import { layoutNameError } from '../src/layout/names.js';
import { captureState } from '../src/tabs/state.js';
import { defsFor } from '../src/props/registry.js';
import '../src/ext/vplayer.js';
import { allIds } from '../src/selectobj.js';
import { layoutFrame } from '../src/titleblock.js';
import { getAttr } from '../src/electrical.js';
import { updateAllFields } from '../src/fields.js';
import { listPages } from '../src/projstruct.js';
import { commitMspaceView } from '../src/layout/mspace.js';
import { editVps } from '../src/layout/vpitems.js';
import '../src/ext/fields.js';
import '../src/ext/refdes.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function world() {
  const doc = new CadDocument();
  doc.units = 4; // mm
  doc.addEntities('x', [line(0, 0, 5000, 0), line(5000, 0, 5000, 3000)]);
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [LN(5)], viewports: [] }, { name: 'P2', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  const msgs = [];
  const r = { canvas: { style: {}, addEventListener() {}, setPointerCapture() {}, focus() {} }, doc, selection: new Set(), layout: null, view: { s: 2, cx: 210, cy: 150 }, W: 800, H: 600, requestOverlay() {}, request() {}, zoomAt() {},
    paperView() { return this.layout?.active ? msPaperView(this) : this.view; },
    zoomBox([a, b, c, d]) { if (this.layout?.active) this.view = msZoomBox(this, a, b, c - a, d - b, 0); }, zoomExtents() { this.view = { s: 2, cx: 210, cy: 150 }; },
    toWorld(x, y) { const v = this.view; return [v.cx + (x - 400) / v.s, v.cy - (y - 300) / v.s]; }, toScreen(x, y) { const v = this.view; return [(x - v.cx) * v.s + 400, 300 - (y - v.cy) * v.s]; } };
  const app = { renderer: r, doc, onSelection() {}, message: (s, bad) => msgs.push((bad ? '!' : '') + s), prompt() {}, onTool() {}, inLayout: false, layoutIndex: -1, aliases: {} };
  app.setLayout = (i) => {
    app.leaveMspace?.(); ed.cancel(true); ed.sel.clear();
    if (i < 0) { app.inLayout = false; app.layoutIndex = -1; r.layout = null; return; }
    const L = doc.layouts[i], pd = doc.paperDoc(L);
    app.inLayout = true; app.layoutIndex = i;
    r.layout = { L, name: L.name, paperDoc: pd, get viewports() { return L.viewports; }, limits: [0, 0, 420, 297] };
  };
  app.renderLayoutTabs = () => { const L = r.layout?.L; if (L && !doc.layouts.includes(L)) app.setLayout(-1); };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer: r, get doc() { return ed.doc; }, modelDoc: doc, unitMm: () => 1, h: () => ({}), toast: () => {}, project: () => ({}), updateTitle() {} });
  return { doc, app, ed, r, msgs, L: doc.layouts[0], pd: doc.paperDoc(doc.layouts[0]) };
}
const pt = (ed, x, y) => ed.tool.onPoint([x, y]);
const type = (ed, s) => ed.submit ? ed.submit(s) : ed.input(s);

test('seçenek kısaltmaları çakışmaz; komut adları çözülür', () => {
  for (const S of [KEYS, SETUP, ALIGN, ARR, LAYOUT_KEYS]) assert.deepEqual(keywordConflicts(Object.values(S)), []);
  for (const [c, n] of [['MV', 'mview'], ['MS', 'mspace'], ['PS', 'pspace'], ['VPCLIP', 'vpclip'], ['LO', 'layout'], ['VPMAX', 'vpmax'], ['CHSPACE', 'chspace'], ['MVSETUP', 'mvsetup'], ['VPORTS', 'vports'], ['MODEL', 'gomodel']]) assert.equal(resolveCommand(c), n, c);
});

test('MVIEW: iki köşe → standart ölçekli pencere, çizdirilmeyen katman, geri al / yinele', () => {
  const { app, ed, L, doc, pd } = world();
  ed.run('mview'); assert.ok(!ed.tool, 'modelde çalışmaz');
  app.setLayout(0); ed.run('mview');
  pt(ed, 20, 20); pt(ed, 220, 170);
  assert.equal(L.viewports.length, 1); assert.ok(!ed.tool);
  const vp = L.viewports[0];
  near(vpScaleN(vp, 1), 25); // 5000 mm / 200 mm = 25
  assert.equal(vp.layer, 'PENCERE'); assert.equal(doc.layers.get('PENCERE').plot, false);
  const c = vpMap(vp).toPaper(2500, 1500); near(c[0], 120); near(c[1], 95);
  pd.undo(); assert.equal(L.viewports.length, 0); pd.redo(); assert.equal(L.viewports.length, 1);
});

test('MVIEW 3 / 4, kapat, kilitle; çokgen ve nesneden pencere; VPCLIP çokgeni siler', () => {
  const { app, ed, L, pd } = world();
  app.setLayout(0); ed.run('mview'); type(ed, '4'); pt(ed, 0, 0); pt(ed, 405, 205);
  assert.equal(L.viewports.length, 4); near(L.viewports[0].width, 200);
  ed.sel.add([...pd.items.values()].find((it) => it.e === L.viewports[1]).id);
  ed.run('mview'); type(ed, 'OFF'); assert.deepEqual(L.viewports.map((v) => !!v.off), [false, true, false, false]);
  ed.run('mview'); type(ed, 'L'); type(ed, 'ON'); assert.ok(vpLocked(L.viewports[1]) && !vpLocked(L.viewports[0]));
  app.setLayout(1); const L2 = L && app.renderer.layout.L, p2 = app.renderer.layout.paperDoc;
  ed.run('mview'); type(ed, 'P'); pt(ed, 10, 10); pt(ed, 110, 10); pt(ed, 60, 90); type(ed, 'C');
  const vp = L2.viewports[0];
  assert.ok(vp.clipUid); assert.equal(clipRing(p2, vp).length >= 6, true); near(vp.width, 100); near(vp.height, 80);
  assert.equal(ed.viewportAt(12, 85), null); assert.equal(ed.viewportAt(60, 30), vp);
  p2.undo(); assert.equal(L2.viewports.length, 0); assert.equal(p2.order.length, 0); p2.redo(); assert.ok(clipRing(p2, L2.viewports[0]));
  ed.run('vpclip'); type(ed, 'D');
  assert.equal(L2.viewports[0].clipUid, null); assert.equal(p2.order.length, 0, 'çokgen sınır silindi');
  p2.undo(); assert.ok(clipRing(p2, L2.viewports[0]), 'geri al sınırı ve bağı getirir');
  const [cid] = p2.addEntities('d', [{ type: 'CIRCLE', layer: '0', center: { x: 200, y: 100, z: 0 }, radius: 40 }]);
  ed.run('mview'); type(ed, 'O'); assert.ok(ed.tool);
  ed.tool.spec.onSelection([cid]);
  assert.equal(L2.viewports.length, 2); near(L2.viewports[1].width, 80, 1e-6);
});

test('VPCLIP nesne: pencere sınıra uyar, modelin kâğıttaki yeri değişmez', () => {
  const { app, ed, L, pd } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0], a = vpMap(vp).toPaper(1000, 1000);
  pd.addEntities('c', [{ type: 'CIRCLE', layer: '0', center: { x: 100, y: 100, z: 0 }, radius: 30 }]);
  ed.run('vpclip'); pt(ed, 130, 100);
  near(vp.width, 60, 1e-6); const b = vpMap(vp).toPaper(1000, 1000); near(a[0], b[0], 1e-6); near(a[1], b[1], 1e-6);
  const circle = pd.order.at(-1);
  ed.run('vpclip'); type(ed, 'Delete');
  assert.equal(vp.clipUid, null);
  assert.equal(pd.items.get(circle).e.type, 'CIRCLE');
  pd.undo(); assert.ok(clipRing(pd, vp));
  pd.undo(); near(vp.width, 200); assert.ok(!vp.clipUid);
});

test('MSPACE ölçek ve kilit: geri alındığında önce kilit, sonra görünüm değişir', () => {
  const { app, ed, L, pd } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0];
  ed.run('mspace');
  assert.ok(applyScale(vp, 50));
  commitMspaceView(app.renderer);
  editVps(pd, 'kilit', [vp], (v) => { v.locked = true; });
  ed.run('pspace');
  assert.equal(applyScale(vp, 100), false);
  near(vpScaleN(vp, 1), 50);
  pd.undo(); assert.equal(vpLocked(vp), false); near(vpScaleN(vp, 1), 50);
  pd.undo(); near(vpScaleN(vp, 1), 25);
  pd.redo(); pd.redo(); near(vpScaleN(vp, 1), 50); assert.ok(vpLocked(vp));
});

test('MSPACE: araçlar modelde çalışır, görünüm değişikliği tek geri alma adımıdır; kapalı pencereye girilmez', () => {
  const { app, ed, r, L, doc, pd, msgs } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0], P0 = { ...r.view }, dc = { ...vp.displayCenter }, vh = vp.viewHeight, n = pd.undoStack.length;
  ed.run('mspace');
  assert.equal(ed.doc, doc); assert.equal(app.mspace, vp);
  // aynı ekran noktası: kâğıttaki pencere merkezi = modelin görünen merkezi
  const s = [(120 - P0.cx) * P0.s + 400, 300 - (95 - P0.cy) * P0.s], w = r.toWorld(...s); near(w[0], 2500, 1e-6); near(w[1], 1500, 1e-6);
  ed.run('pspace'); assert.equal(ed.doc, pd); assert.equal(pd.undoStack.length, n, 'değişiklik yoksa adım yok');
  ed.run('mspace'); r.view = { ...r.view, s: r.view.s * 2 }; r.paperView();
  near(vp.viewHeight, vh / 2, 1e-6);
  ed.run('pspace');
  assert.deepEqual({ ...r.view }, P0); assert.equal(pd.undoStack.length, n + 1);
  pd.undo(); near(vp.viewHeight, vh, 1e-6); near(vp.displayCenter.x, dc.x, 1e-6);
  ed.run('mspace'); assert.ok(applyScale(vp, 50)); near(vpScaleN(vp, 1), 50); captureState({ app, editor: ed, renderer: r }, {}); assert.ok(app.inLayout && !r.layout.active, 'sekme değişirken kâğıt alanına dönülür');
  vp.off = true; assert.equal(app.enterMspace(vp), false); assert.match(msgs.at(-1), /kapalı/);
});

test('MSPACE kilitli: yakınlaştırma pencereyi değiştirmez, kâğıdı büyütür; ZOOM 1/50XP ölçek verir', () => {
  const { app, ed, r, L } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0], vh = vp.viewHeight;
  ed.run('mspace'); ed.run('zoom'); type(ed, '0.02XP'); r.paperView(); near(vpScaleN(vp, 1), 50, 1e-6);
  ed.run('pspace'); vp.viewHeight = vh; vp.locked = true;
  ed.run('mspace'); const s0 = r.paperView().s; r.view = { ...r.view, s: r.view.s * 3 }; near(r.paperView().s, s0 * 3, 1e-9); near(vp.viewHeight, vh, 1e-9);
});

test('MSPACE VPLAYER: etkin pencere, tümü, geri al ve donuk katmanda seçim/yakalama', () => {
  const { app, ed, doc, L } = world();
  app.setLayout(0); ed.run('mview'); type(ed, '2'); type(ed, 'V'); pt(ed, 0, 0); pt(ed, 405, 205);
  const [a, b] = L.viewports;
  app.enterMspace(a);
  const id = doc.order[0];
  assert.equal(ed.hitTest(50, 0, 1), id);
  ed.run('vplayer'); type(ed, 'F'); type(ed, '0'); type(ed, 'Current');
  assert.equal(app.mspace, a);
  assert.deepEqual(a.frozenLayers, ['0']); assert.equal(b.frozenLayers, undefined);
  assert.equal(ed.hitTest(50, 0, 1), null);
  assert.equal(ed.findSnap(0, 0, 1), null);
  assert.ok(!allIds(doc).includes(id));
  assert.ok(doc.primVisible(doc.items.get(id).prims[0]), 'model çıktısı için katman açık kalır');
  doc.undo(); assert.equal(ed.hitTest(50, 0, 1), id);
  doc.redo(); assert.equal(ed.hitTest(50, 0, 1), null);
  type(ed, 'Thaw'); type(ed, '*'); type(ed, 'All');
  assert.equal(ed.hitTest(50, 0, 1), id);
  type(ed, 'Freeze'); type(ed, '0'); pt(ed, ...vpMap(a).toModel(b.viewportCenter.x, b.viewportCenter.y));
  assert.deepEqual(b.frozenLayers, ['0']); assert.equal(a.frozenLayers, undefined);
  ed.cancel(true); app.enterMspace(b);
  assert.equal(ed.hitTest(50, 0, 1), null);
  ed.run('pspace'); app.setLayout(-1);
  assert.equal(ed.hitTest(50, 0, 1), id);
});

test('VPLAYER: bir paftada geri alma başka paftanın katmanlarını değiştirmez', () => {
  const { doc, app, ed, pd } = world();
  for (const i of [0, 1]) {
    app.setLayout(i); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
    ed.run('vplayer'); type(ed, 'Freeze'); type(ed, '0'); type(ed, 'All'); ed.cancel(true);
  }
  const [a, b] = doc.layouts.map((L) => L.viewports[0]);
  pd.undo();
  assert.equal(a.frozenLayers, undefined);
  assert.deepEqual(b.frozenLayers, ['0']);
  doc.paperDoc(doc.layouts[1]).undo();
  pd.redo();
  assert.deepEqual(a.frozenLayers, ['0']);
  assert.equal(b.frozenLayers, undefined);
});

test('VPMAX / VPMIN paftaya aynı görünümle döner', () => {
  const { app, ed, r, L } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170); r.view = { cx: 1, cy: 2, s: 3 };
  const before = JSON.stringify(L.viewports[0]);
  ed.run('vpmax'); assert.equal(r.layout, null); near(r.view.cx, 2500, 1e-6);
  ed.run('vpmin'); assert.equal(r.layout.L, L); assert.deepEqual(r.view, { cx: 1, cy: 2, s: 3 }); assert.equal(JSON.stringify(L.viewports[0]), before);
});

test('CHSPACE: kâğıttan modele ve geri; yer ve boy ekranda değişmez, tek Ctrl+Z iki alanı da geri alır', () => {
  const { app, ed, L, doc, pd } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const [id] = pd.addEntities('ç', [line(120, 95, 130, 95)]), uid = pd.items.get(id).e.uid, n = doc.order.length, m = pd.order.length;
  ed.sel.add(id); ed.run('chspace');
  assert.equal(doc.order.length, n + 1); assert.equal(pd.order.length, m - 1);
  const e = doc.items.get(doc.order.at(-1)).e; near(e.startPoint.x, 2500, 1e-6); near(e.endPoint.x - e.startPoint.x, 250, 1e-6); assert.equal(e.uid, uid);
  pd.undo(); assert.equal(doc.order.length, n); assert.equal(pd.order.length, m); pd.redo();
  ed.run('mspace'); ed.sel.add(doc.order.at(-1)); ed.run('chspace');
  assert.equal(doc.order.length, n); near(pd.items.get(pd.order.at(-1)).e.startPoint.x, 120, 1e-6);
  assert.equal(changeSpace(pd, doc, [...pd.items.values()].filter((it) => it.e === L.viewports[0]).map((it) => it.id), [1, 0, 0, 1, 0, 0]), 0, 'pencere taşınmaz');
});

test('MVSETUP: yatay hizalama ve ölçek', () => {
  const { app, ed, L } = world();
  app.setLayout(0); ed.run('mview'); type(ed, '2'); type(ed, 'V'); pt(ed, 0, 0); pt(ed, 405, 200);
  const [a, b] = L.viewports; b.displayCenter.y += 400;
  const pa = vpMap(a).toPaper(2500, 0), pb = vpMap(b).toPaper(2500, 0); assert.ok(Math.abs(pa[1] - pb[1]) > 1);
  ed.run('mvsetup'); type(ed, 'A'); type(ed, 'H'); pt(ed, ...pa); pt(ed, ...pb);
  near(vpMap(b).toPaper(2500, 0)[1], pa[1], 1e-9); near(vpMap(b).toPaper(2500, 0)[0], pb[0], 1e-9);
});

test('tutamaç, ESNET ve özellikler', () => {
  const { app, ed, L, pd } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0], g = entityGrips(vp, { doc: pd }); assert.deepEqual(g.map((x) => x.k), ['c0', 'c1', 'c2', 'c3', 'move']);
  const e = structuredClone(vp), p = vpMap(e).toPaper(0, 0);
  assert.ok(stretchByGrips(e, [g[2]], 30, 10)); near(e.width, 230); near(e.height, 160); near(vpMap(e).toPaper(0, 0)[0], p[0]); near(vpScaleN(e, 1), 25);
  assert.ok(stretchByGrips(e, [g[4]], 5, 0)); near(vpMap(e).toPaper(0, 0)[0], p[0] + 5);
  assert.equal(gripOptions(vp, 'c0').length, 1);
  const f = structuredClone(vp); stretchVp(f, (q) => q.x > 200, 15, 0); assert.deepEqual(vpBox(f), [20, 20, 235, 170]);
  const defs = defsFor('VIEWPORT', vp);
  const sc = defs.find((d) => d.key === 'vpscale'); assert.ok(sc); sc.set(f, '1:50'); near(vpScaleN(f, 1), 50);
});

test('antet ve dizin: elle verilen sayfa no, otomatik sıra, büyütme, kopya ve geri alma', () => {
  const { doc, L, pd, ed, msgs, app } = world();
  doc.vcRefdes = { sheets: { P1: { pageNo: 'E-07' } } };
  app.setLayout(0);
  ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  applyScale(L.viewports[0], 0.5);
  const ents = layoutFrame(doc, 420, 297, { PAFTA_ADI: L.name }, { meta: {}, fileBase: '' });
  const [id] = pd.addEntities('antet', [ents[1]]);
  const tb = pd.items.get(id).e;
  assert.equal(getAttr(tb, 'PAFTA_NO'), 'E-07');
  const copy = duplicateLayout(doc, L, 'Kopya');
  const ct = copy.entities.find((e) => e.name === 'VC_ANTET');
  const sync = () => updateAllFields(doc, { event: 'regen' });
  sync();
  assert.equal(getAttr(ct, 'PAFTA_NO'), '02');
  assert.equal(getAttr(tb, 'OLCEK'), '2/1');
  assert.equal(getAttr(ct, 'OLCEK'), '2/1');
  moveLayout(doc, copy, 0);
  renameLayout(doc, L, 'Zemin');
  sync();
  assert.deepEqual(listPages(doc, doc.vcRefdes).map((p) => p.pageNo), ['1', 'E-07', '3']);
  assert.equal(getAttr(tb, 'PAFTA_ADI'), 'Zemin');
  assert.equal(getAttr(tb, 'PAFTA_NO'), 'E-07');
  assert.equal(getAttr(ct, 'PAFTA_NO'), '01');
  ed.run('layout'); type(ed, '?');
  assert.ok(msgs.some((s) => s.includes('Zemin') && s.includes('E-07')));
  doc.undo(); doc.undo(); sync();
  assert.equal(getAttr(tb, 'PAFTA_ADI'), 'P1');
  assert.equal(getAttr(ct, 'PAFTA_NO'), '02');
  const reopened = openDxf(writeDxf2004(doc));
  updateAllFields(reopened, { event: 'open' });
  const first = reopened.layouts[0].entities.find((e) => e.name === 'VC_ANTET');
  assert.equal(getAttr(first, 'PAFTA_NO'), 'E-07');
  assert.equal(getAttr(first, 'OLCEK'), '2/1');
});

test('pafta listesi: ad kuralları, kopya, sıra, silme; ada bağlı veriler izlenir; hepsi geri alınır', () => {
  const { doc } = world();
  doc._pageSetups = { current: { P1: { paper: 'A3' } } }; doc.vcRefdes = { sheets: { P1: { pageNo: '7', plant: 'A' } } };
  assert.ok(layoutNameError('model')); assert.ok(layoutNameError('a/b')); assert.ok(layoutNameError('p1', doc.layouts)); assert.equal(layoutNameError('Kat 1', doc.layouts), null);
  const L = doc.layouts[0]; L.viewports.push({ type: 'VIEWPORT', viewportCenter: { x: 10, y: 10 }, width: 5, height: 5, viewHeight: 5, clipUid: null, frozenLayers: ['0'], locked: true });
  doc.paperDoc(L);
  renameLayout(doc, L, 'Zemin'); assert.equal(doc._pageSetups.current.Zemin.paper, 'A3'); assert.ok(!doc.vcRefdes.sheets.P1);
  const N = duplicateLayout(doc, L); assert.deepEqual(doc.layouts.map((x) => x.name), ['Zemin', 'Zemin (2)', 'P2']);
  assert.equal(N.viewports[0].locked, true); assert.deepEqual(N.viewports[0].frozenLayers, ['0']); assert.equal(doc._pageSetups.current['Zemin (2)'].paper, 'A3'); assert.equal(doc.vcRefdes.sheets['Zemin (2)'].pageNo, undefined);
  moveLayout(doc, N, 2); deleteLayout(doc, L); assert.deepEqual(doc.layouts.map((x) => [x.name, x.tab]), [['P2', 1], ['Zemin (2)', 2]]); assert.ok(!doc._pageSetups.current.Zemin);
  for (let i = 0; i < 4; i++) doc.undo();
  assert.deepEqual(doc.layouts.map((x) => x.name), ['P1', 'P2']); assert.equal(doc._pageSetups.current.P1.paper, 'A3'); assert.equal(doc.vcRefdes.sheets.P1.pageNo, '7');
  for (let i = 0; i < 4; i++) doc.redo();
  assert.deepEqual(doc.layouts.map((x) => x.name), ['P2', 'Zemin (2)']);
  assert.throws(() => addLayout(doc, { name: 'P2' }));
});

test('pafta geri alma: yenilenen sayfa tabloları ve uzun kopya adı', () => {
  const { doc, L } = world();
  doc.vcRefdes = { sheets: { P1: { pageNo: 'A-2' } } };
  setCurrentPageSetup(doc, 'P1', { ...currentPageSetup(doc, 'P1'), offset: [12, 5] });
  deleteLayout(doc, L);
  delete doc._pageSetups;
  doc.vcRefdes = { sheets: { P2: { pageNo: 'B-1' } } };
  doc.undo();
  assert.equal(doc.vcRefdes.sheets.P1.pageNo, 'A-2');
  assert.equal(doc.vcRefdes.sheets.P2.pageNo, 'B-1');
  assert.deepEqual(currentPageSetup(doc, 'P1').offset, [12, 5]);
  renameLayout(doc, L, 'A'.repeat(255));
  const copy = duplicateLayout(doc, L);
  assert.equal(copy.name.length, 255);
  assert.match(copy.name, / \(2\)$/);
  assert.equal(doc.vcRefdes.sheets[copy.name].pageNo, undefined);
  doc.vcRefdes = structuredClone(doc.vcRefdes);
  doc.undo();
  assert.ok(!doc.vcRefdes.sheets[copy.name]);
  doc.redo();
  assert.deepEqual(currentPageSetup(doc, copy.name).offset, [12, 5]);
});

test('LAYOUT komutu ve sekme işlemleri: etkin pafta silinince modele geçilir, adım orada geri alınır', () => {
  const { app, ed, r, doc, msgs } = world();
  ed.run('layout'); type(ed, 'N'); type(ed, 'Kat planı'); assert.equal(r.layout.name, 'Kat planı'); assert.equal(doc.layouts.length, 3);
  ed.run('layout'); type(ed, 'R'); type(ed, ''); type(ed, 'P1'); assert.match(msgs.at(-1), /^!/); type(ed, 'Kat 2'); assert.equal(doc.layouts[2].name, 'Kat 2');
  ops.remove(doc.layouts[2]); assert.equal(r.layout, null); assert.equal(doc.layouts.length, 2); assert.equal(ed.doc, doc);
  doc.undo(); assert.equal(doc.layouts[2].name, 'Kat 2');
  app.setLayout(0); ops.copy(doc.layouts[0]); assert.equal(r.layout.name, 'P1 (2)');
  doc.paperDoc(doc.layouts[0]).undo(); assert.equal(r.layout, null, 'geri alınan paftada kalınmaz');
});

test('pencere düzeni kutuları alanı boşluklu böler', () => {
  for (const m of ['v', 'h', 'l', 'r', 't', 'b']) { const b = splitBox([0, 0, 105, 105], 3, m, 5); assert.equal(b.length, 3); for (const x of b) assert.ok(x[2] > x[0] && x[3] > x[1] && x[0] >= 0 && x[3] <= 105.0001); }
  assert.equal(splitBox([0, 0, 105, 105], 4, 'v', 5).length, 4);
  assert.ok(registry.tools.mview);
});

test('çokgen pencereli paftanın kopyası kendi sınırına bağlanır', () => {
  const { app, ed, L, doc, r } = world();
  app.setLayout(0); ed.run('mview'); type(ed, 'P'); pt(ed, 10, 10); pt(ed, 110, 10); pt(ed, 60, 90); type(ed, 'C');
  const N = duplicateLayout(doc, L), pn = doc.paperDoc(N), v = N.viewports[0];
  assert.ok(v.clipUid && v.clipUid !== L.viewports[0].clipUid); assert.ok(clipRing(pn, v));
  assert.ok(r.layout.L === L);
});

// ---------------------------------------------------------------- kâğıttan model noktalarına yakalama ve alanlar arası ölçü
import '../src/ext/annot.js';
import '../src/ext/dxfcompat.js';
import { full, openDxf } from './fixtures/u2-10a.mjs';
// pencerenin çerçevesi dışında kalan (modelden gelen) adaylar
const vpSnapCands = (ed, x, y, tol) => { const c = [...(ed.findSnap(x, y, tol), ed.snapCands)]; return c.filter((q) => vpMap(ed.r.layout.viewports[0]).toModel(q.x, q.y).every((v) => Math.abs(v - Math.round(v / 1000) * 1000) < 1e-6)); };
import { dimValueText as shown } from '../src/smartdim.js';
import { dimGeometry } from '../src/geometry.js';
const dimOf = (pd) => [...pd.items.values()].find((it) => it.e.type === 'DIMENSION')?.e;

test('kâğıttan penceredeki model noktasına yakalama; donuk katman ve pencere dışı yakalanmaz', () => {
  const { app, ed, L, r } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0]; r.view = { s: 4, cx: 120, cy: 95 };
  for (const tw of [0, 30]) {
    setVpTwist(vp, tw);
    const [x, y] = vpMap(vp).toPaper(2500, 0), s = ed.findSnap(x + 0.5, y - 0.4, 2.5);
    near(s.x, x, 1e-9); near(s.y, y, 1e-9); assert.equal(s.k, 'mid');
  }
  setVpTwist(vp, 0);
  const [x, y] = vpMap(vp).toPaper(5000, 0);
  vp.frozenLayers = ['0']; assert.equal(vpSnapCands(ed, x, y, 2).length, 0); delete vp.frozenLayers;
  vp.off = true; assert.equal(vpSnapCands(ed, x, y, 2).length, 0); vp.off = false;
  assert.ok(vpSnapCands(ed, x, y, 2).length); ed.run('mspace'); assert.equal(ed.doc, app.doc); // etkin pencerede yakalama modelde çalışır
});

test('kâğıttaki ölçü model uzunluğunu gösterir; ölçek, taşıma, model değişikliği ve geri al izlenir; DXF gidiş-dönüşü', () => {
  const { app, ed, L, doc, pd, r } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170);
  const vp = L.viewports[0], M = () => vpMap(vp), a = M().toPaper(0, 0), b = M().toPaper(5000, 0);
  const D = { type: 'DIMENSION', _native: true, layer: '0', _dimTxt: 2.5, _prec: 0, _lfac: 1, text: '', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: a[0], y: a[1], z: 0 }, subDefinitionPoint2: { x: b[0], y: b[1], z: 0 }, definitionPoint: { x: b[0], y: b[1] - 10, z: 0 } };
  pd.addEntities('ölçü', [D]);
  assert.equal(shown(dimOf(pd)), '5000'); assert.equal(dimOf(pd)._dassoc.r[0].v, vp.uid);
  applyScale(vp, 50); assert.equal(shown(dimOf(pd)), '5000'); near(dimGeometry(dimOf(pd)).meas, 100, 1e-6);
  pd.undo(); assert.equal(shown(dimOf(pd)), '5000'); near(dimGeometry(dimOf(pd)).meas, 200, 1e-6);
  const l = [...doc.items.values()][0], before = structuredClone(l.e), after = structuredClone(l.e); after.endPoint.x = 4000;
  doc.commit('m', [{ id: l.id, before, after }]); assert.equal(shown(dimOf(pd)), '4000');
  doc.undo(); assert.equal(shown(dimOf(pd)), '5000');
  const e0 = structuredClone([...doc.items.values()][0].e); doc.commit('sil', [{ id: l.id, before: e0, after: null }]);
  assert.ok(dimOf(pd)._dassoc.r.every((q) => q.k), 'nesne silindi: kopuk'); assert.equal(shown(dimOf(pd)), '5000');
  doc.undo(); assert.ok(dimOf(pd)._dassoc.r.every((q) => !q.k), 'geri al bağı getirir');
  const di = [...pd.items.values()].find((it) => it.e.type === 'DIMENSION'), sb = structuredClone(di.e), sa = { ...structuredClone(di.e), _lfac: 2 };
  pd.commit('stil', [{ id: di.id, before: sb, after: sa }]); assert.equal(shown(dimOf(pd)), '10000', 'stil katsayısı oranla çarpılır'); pd.undo(); assert.equal(shown(dimOf(pd)), '5000');
  // kopya pafta kendi penceresine bağlıdır
  const N = duplicateLayout(doc, L), pn = doc.paperDoc(N); assert.equal(dimOf(pn)._dassoc.r[0].v, N.viewports[0].uid);
  // DXF: pencere kimliği saklanmaz, yeniden tanınır
  const d2 = openDxf(full(doc)), L2 = d2.layouts[0], p2 = d2.paperDoc(L2), q = dimOf(p2);
  assert.equal(shown(q), '5000'); assert.equal(q._dassoc.r[0].v, L2.viewports[0].uid);
  const v2 = [...p2.items.values()].find((it) => it.e === L2.viewports[0]), vb = structuredClone(v2.e), va = structuredClone(v2.e); va.viewHeight *= 2;
  p2.commit('ölçek', [{ id: v2.id, before: vb, after: va }]); assert.equal(shown(dimOf(p2)), '5000'); near(dimGeometry(dimOf(p2)).meas, 100, 1e-6);
  void r; void app;
});

// ---------------------------------------------------------------- pano
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste, commitPasteBlock } from '../src/clipboard/clip.js';
test('pencere panoyla paftadan paftaya geçer (sınırı ve ölçeğiyle); modele ve bloğa girmez', () => {
  const { app, ed, L, doc, pd } = world();
  app.setLayout(0); ed.run('mview'); type(ed, 'P'); pt(ed, 10, 10); pt(ed, 110, 10); pt(ed, 60, 90); type(ed, 'C');
  ed.run('mview'); pt(ed, 200, 20); pt(ed, 300, 95);
  const ids = [...pd.items.values()].map((it) => it.id), c = decodeClip(encodeClip(buildClip(pd, ids)).text);
  assert.equal(c.viewports.length, 2); assert.equal(c.entities.length, pd.order.length);
  const L2 = doc.layouts[1], p2 = doc.paperDoc(L2);
  commitPaste(p2, planPaste(p2, c), [5, 0], 'y');
  assert.equal(L2.viewports.length, 2); const [a, b] = L2.viewports;
  assert.ok(clipRing(p2, a) && a.clipUid !== L.viewports[0].clipUid); assert.ok(!b.clipUid); near(vpScaleN(b, 1), vpScaleN(L.viewports[1], 1)); near(b.viewportCenter.x, 255);
  p2.undo(); assert.equal(L2.viewports.length, 0); p2.redo(); assert.equal(L2.viewports.length, 2); assert.ok(clipRing(p2, L2.viewports[0]));
  const only = buildClip(pd, ids.filter((id) => pd.items.get(id).e === L.viewports[1])), m = planPaste(doc, only); assert.equal(m.ents.length, 0); assert.equal(m.vpSkipped, 1);
  assert.equal(commitPasteBlock(p2, planPaste(p2, only), [0, 0], {}, 'b'), null);
  assert.equal(decodeClip(encodeClip(only).text).viewports.length, 1);
});
test('izometrik pencerenin bakış yönü tam DXF yazımında kalır', () => {
  const { app, ed, L, doc } = world();
  app.setLayout(0); ed.run('mview'); pt(ed, 20, 20); pt(ed, 220, 170); L.viewports[0].viewDirection = { x: 1, y: -1, z: 1 };
  const v = openDxf(full(doc)).layouts[0].viewports[0].viewDirection; assert.deepEqual([v.x, v.y, v.z], [1, -1, 1]);
});

// ---------------------------------------------------------------- LAYOUT SAveas → şablondan pafta
import { layoutTemplateDoc, templateFileName } from '../src/layout/template.js';
import { importInto, openData } from '../src/ext/contentsrc.js';
import { setCurrentPageSetup, currentPageSetup } from '../src/plot/pagesetup.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { getHost } from '../src/ext-api.js';
import { lib } from './fixtures/u2-10a.mjs';
import { Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';

test('LAYOUT Farklı kaydet: şablon dosyası yalnız paftayı taşır, başka çizime sayfa ayarı ve pencereleriyle alınır', async () => {
  const { app, ed, doc, msgs } = world();
  doc.layers.set('ANTET', { name: 'ANTET', color: '#00ff00', off: false, frozen: false, locked: false });
  doc.blocks.set('KUTU', { name: 'KUTU', base: { x: 0, y: 0 }, entities: [line(0, 0, 9, 9)] });
  app.setLayout(0);
  const pd = doc.paperDoc(doc.layouts[0]);
  pd.addEntities('x', [{ type: 'INSERT', name: 'KUTU', layer: 'ANTET', insertionPoint: { x: 5, y: 5, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  pd.addEntities('antet', layoutFrame(doc, 420, 297, { PAFTA_ADI: 'P1' }, { meta: {}, fileBase: '' }));
  ed.run('mview'); type(ed, 'P'); pt(ed, 10, 10); pt(ed, 110, 10); pt(ed, 60, 90); type(ed, 'C');
  setCurrentPageSetup(doc, 'P1', { ...currentPageSetup(doc, 'P1'), area: 'extents', offsetX: 7 });
  const before = JSON.stringify([doc.layouts.length, doc.items.size]);
  let out = null;
  Object.assign(getHost(), { saveBlob: async (name, data) => { out = { name, data }; return name; } });
  ed.run('layout'); type(ed, 'SA'); type(ed, 'P1');
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(out, msgs.join('\n')); assert.match(out.name, /_P1\.dxf$/); assert.equal(ed.tool, null);
  assert.equal(JSON.stringify([doc.layouts.length, doc.items.size]), before, 'açık çizim değişmez');

  const w = world(), n0 = w.doc.layouts.length;
  w.app.parseCad = async (name, buf) => ({ db: parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf) });
  const b = Buffer.from(out.data, 'latin1');
  const src = await openData('sablon.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  assert.deepEqual(src.doc.layouts.map((L) => L.name), ['P1']); assert.equal(src.doc.items.size, 0, 'model boş');
  assert.equal(importInto(src, 'layouts', ['P1']), 1);
  const N = w.doc.layouts[n0], pn = w.doc.paperDoc(N);
  assert.equal(N.name, 'P1 (2)'); assert.equal(N.viewports.length, 1); assert.ok(clipRing(pn, N.viewports[0]));
  assert.ok(w.doc.blocks.has('KUTU') && w.doc.layers.has('ANTET'));
  updateAllFields(w.doc, { event: 'open' });
  const tb = N.entities.find((e) => e.name === 'VC_ANTET');
  assert.equal(getAttr(tb, 'PAFTA_ADI'), 'P1 (2)');
  assert.equal(getAttr(tb, 'PAFTA_NO'), '03');
  const pg = currentPageSetup(w.doc, 'P1 (2)'); assert.equal(pg.area, 'extents');
  w.doc.undo(); assert.equal(w.doc.layouts.length, n0); assert.ok(!w.doc._pageSetups?.current?.['P1 (2)']);
  w.doc.redo(); assert.equal(w.doc.layouts.length, n0 + 1); assert.equal(currentPageSetup(w.doc, 'P1 (2)').area, 'extents');
  assert.equal(templateFileName({ name: 'A/B' }, 'x.dwg'), 'x_A_B.dxf'); assert.ok(layoutTemplateDoc && writeDxf2004);
});
