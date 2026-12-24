// r6-pafta ikinci bağımsız inceleme: bulunan kusurların gerileme sınamaları
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDxf, audit, LN, recsOf, typ, g } from './fixtures/u2-10a.mjs';
import { setHost, registerCommitHook, registry } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/annot.js';
import '../src/ext/paper.js';
import '../src/ext/vplayer.js';
import { rememberView, recallView } from '../src/layout/spaceview.js';
import { splitTiles, saveTiles, deleteSaved, singleTile, activateTile } from '../src/layout/tiles.js';
import { vpMap, setVpTwist } from '../src/layout/vp.js';
import { syncTransDims, rebindTransDims } from '../src/layout/transdim.js';
import { duplicateLayout } from '../src/layout/list.js';
import { layoutTemplateDoc } from '../src/layout/template.js';
import { importInto } from '../src/ext/contentsrc.js';
import { setCurrentPageSetup, currentPageSetup } from '../src/plot/pagesetup.js';
import { ovrOf, vpLayerMap, applyVpOp, editVpLayers } from '../src/vplayers.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { associateDim } from '../src/dimassoc.js';
import { dimValue } from '../src/smartdim.js';
import { dimString } from '../src/dim/format.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function world(doc = null) {
  if (!doc) {
    doc = new CadDocument(); doc.units = 4;
    doc.addEntities('x', [line(0, 0, 5000, 0), line(5000, 0, 5000, 3000)]);
    doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [LN(5)], viewports: [] }];
  }
  const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, setPointerCapture() {}, focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
  const r = Object.create(Renderer.prototype);
  Object.assign(r, { canvas, doc, dpr: 1, view: { cx: 0, cy: 0, s: 1 }, colors: {}, selection: new Set(), layout: null, hover: null, request() {}, requestOverlay() {}, requestSelection() {}, interact() {} });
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
const pt = (ed, x, y) => ed.tool.onPoint([x, y]);
const type = (ed, s) => (ed.submit ? ed.submit(s) : ed.input(s));
const dimItem = (d) => [...d.items.values()].find((it) => it.e.type === 'DIMENSION');
const shown = (e) => dimString(e, dimValue(e), { angular: !!e._kind });
const P = (x, y) => ({ x, y, z: 0 });
const dim = (a, b) => ({ type: 'DIMENSION', _native: true, layer: '0', _dimTxt: 2.5, _prec: 0, _lfac: 1, text: '', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(...a), subDefinitionPoint2: P(...b), definitionPoint: P(b[0], b[1] - 100) });
const boxes = (T) => T.list.map((q) => q.box.map((v) => +v.toFixed(6)).join()).sort();
const vports = (txt) => recsOf(txt).filter((r) => typ(r) === 'VPORT');
const save = (doc) => { const txt = writeDxf2004(doc); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport)); audit(txt); return txt; };
const count70 = (txt) => { const R = recsOf(txt), i = R.findIndex((r) => typ(r) === 'TABLE' && g(r, 2) === 'VPORT'); let n = 0; while (typ(R[i + 1 + n]) === 'VPORT') n++; assert.equal(Number(g(R[i], 70)), n); assert.equal(vports(txt).length, n); };

test('DXF yaması: VPORTS bölmeleri ve adlı düzenler yazılır, değişmeyen dosya aynen kalır', () => {
  const src = writeDxf2004(world().doc);
  const { doc, r } = world(openDxf(src));
  r.zoomAt(100, 100, 3);
  assert.deepEqual(vports(save(doc)), vports(src)); // yakınlaştırma çizim değişikliği değildir
  splitTiles(r, 3, 'l'); activateTile(r, 1); r.panBy(40, 10); saveTiles(r, 'Işık Planı');
  const want = boxes(doc.vtiles), act = doc.vtiles.list[1].box, a = save(doc); count70(a);
  const w = world(openDxf(a));
  assert.deepEqual(boxes(w.doc.vtiles), want);
  assert.deepEqual(w.doc.vtiles.list[0].box.map((v) => +v.toFixed(6)), act.map((v) => +v.toFixed(6))); // etkin bölme ilk kayıttır
  assert.deepEqual(Object.keys(w.doc.vtileSaved), ['Işık Planı']);
  assert.deepEqual(w.doc.vtileSaved['Işık Planı'].list[0].box.map((v) => +v.toFixed(6)), act.map((v) => +v.toFixed(6)));
  assert.deepEqual(vports(save(w.doc)), vports(a));
  // tek görünüm, düzen silinir
  w.r.view = { cx: 0, cy: 0, s: 1 }; singleTile(w.r); deleteSaved(w.doc, 'Işık Planı');
  const b = save(w.doc); count70(b); assert.equal(vports(b).length, 1);
  const o = openDxf(b); assert.ok(!o.vtiles); assert.deepEqual(Object.keys(o.vtileSaved), []);
});

test('DXF yaması: VoltCAD\'in almadığı (3B bakışlı) adlı bölme düzeni bölme değişince silinmez', () => {
  const w0 = world(); saveTiles(w0.r, 'ISO');
  const lines = writeDxf2004(w0.doc).split('\r\n');
  const at = lines.indexOf('ISO'); let k = at; while (lines[k].trim() !== '16' || k % 2) k++;
  lines[k + 1] = '1.0';
  const { doc, r } = world(openDxf(lines.join('\r\n')));
  assert.deepEqual(Object.keys(doc.vtileSaved), []);
  splitTiles(r, 2, 'v');
  const txt = save(doc); count70(txt);
  assert.equal(vports(txt).filter((x) => g(x, 2) === 'ISO').length, 1);
  assert.equal(vports(txt).filter((x) => /^\*active$/i.test(g(x, 2))).length, 2);
});

const RED = { color: '#ff0000', aci: 1, lt: 'KESIK' };
function layered() {
  const w = world();
  w.doc.addLayer('Duvar', '#00ff00');
  w.doc.ltypes.set('KESIK', { name: 'KESIK', description: '', pattern: [5, -2], total: 7 });
  w.app.setLayout(0); w.ed.doc.addEntities('p', [w.app.makeViewport([20, 20, 220, 170])]);
  applyVpOp(w.doc, w.L.viewports, ['Duvar'], 'props', RED);
  assert.deepEqual(ovrOf(w.L.viewports[0], 'Duvar'), RED);
  return w;
}
const check = (doc, vp) => { assert.deepEqual(ovrOf(vp, 'Duvar'), RED); assert.equal(vpLayerMap(doc.layers, vp).get('Duvar').color, '#ff0000'); assert.ok(doc.ltypes.has('KESIK')); };

test('küçük harfli katmanın pencere geçersiz kılması: pano, pafta kopyası, şablon ve başka çizim', () => {
  const { doc, L, ed } = layered(), pd = ed.doc;
  const clip = decodeClip(encodeClip(buildClip(pd, [...pd.items.keys()], { base: [0, 0] })).text);
  commitPaste(pd, planPaste(pd, clip), [10, 10], 'y'); check(doc, L.viewports[1]);
  check(doc, duplicateLayout(doc, L).viewports[0]);
  const t = layoutTemplateDoc(doc, L); check(t, t.layouts[0].viewports[0]);
  const back = openDxf(writeDxf2004(t)); assert.equal(ovrOf(back.layouts[0].viewports[0], 'Duvar')?.color, '#ff0000');
  const o = new CadDocument(); o.units = 4; o.addLayer('DUVAR', '#0000ff');
  o.layouts = [{ name: 'X', tab: 1, min: P(0, 0), max: P(420, 297), entities: [], viewports: [] }];
  const od = o.paperDoc(o.layouts[0]); commitPaste(od, planPaste(od, clip), [0, 0], 'y');
  assert.deepEqual(ovrOf(o.layouts[0].viewports[0], 'DUVAR'), RED); assert.ok(o.ltypes.has('KESIK'));
});

test('pencere görünümü geri alınınca, modelde geri alınmış VPLAYER ayarı dönmez', () => {
  const { doc, app, ed, r, L } = layered(), vp = L.viewports[0], h0 = vp.viewHeight;
  ed.sel.clear(); app.enterMspace(vp); r.zoomAt(400, 300, 2);
  editVpLayers(doc, ed.doc, 'VPLAYER', () => applyVpOp(doc, [vp], ['Duvar'], 'freeze'));
  app.leaveMspace(); assert.deepEqual(vp.frozenLayers, ['Duvar']);
  const h1 = vp.viewHeight; assert.notEqual(h1, h0);
  doc.undo(); assert.equal(vp.frozenLayers, undefined);
  ed.doc.undo(); assert.equal(vp.viewHeight, h0); assert.equal(vp.frozenLayers, undefined);
  ed.doc.redo(); assert.equal(vp.viewHeight, h1); assert.equal(vp.frozenLayers, undefined);
  doc.redo(); assert.deepEqual(vp.frozenLayers, ['Duvar']);
});

function vpWorld() { const w = world(); w.app.setLayout(0); w.ed.doc.addEntities('p', [w.app.makeViewport([20, 20, 220, 170])]); return { ...w, pd: w.ed.doc, vp: w.L.viewports[0] }; }
test('CHSPACE: bir ucu bağlı ölçünün o ucu iki yönde de bağlı kalır, modeli izler', () => {
  const { doc, app, ed, pd, vp, L } = vpWorld();
  doc.addEntities('ö', [dim([0, 0], [2000, 700])]);
  const u = doc.items.get(doc.order[0]).e.uid, it = dimItem(doc), full = associateDim(doc, { ...it.e, subDefinitionPoint2: P(5000, 0) });
  doc.modifyIds('bağ', [it.id], (e) => { e._dassoc = { v: 1, r: [full.r[0], null] }; });
  assert.equal(dimItem(doc).e._dassoc.r[0].u, u);
  app.enterMspace(vp); ed.sel.add(it.id); ed.run('chspace');
  let e = dimItem(pd).e; assert.equal(shown(e), '2000');
  assert.equal(e._dassoc?.r[0]?.v, vp.uid); assert.equal(e._dassoc.r[1], null);
  app.leaveMspace();
  doc.modifyIds('uç', [doc.order[0]], (x) => { x.startPoint.x = -1000; });
  e = dimItem(pd).e; assert.equal(shown(e), '3000');
  const q = vpMap(vp).toPaper(-1000, 0); assert.ok(Math.abs(e.subDefinitionPoint1.x - q[0]) < 1e-9);
  // pafta kopyası ve yeniden açılış kendi penceresine bağlanır
  const N = duplicateLayout(doc, L); assert.equal(N.entities.find((x) => x.type === 'DIMENSION')._dassoc?.r[0]?.v, N.viewports[0].uid);
  const c = { layouts: [structuredClone({ entities: [e], viewports: [{ ...vp, uid: 'yeni' }] })], items: doc.items };
  assert.equal(rebindTransDims(c), 1); assert.equal(c.layouts[0].entities[0]._dassoc.r[0].v, 'yeni');
  ed.sel.clear(); ed.sel.add(dimItem(pd).id); ed.run('chspace');
  e = dimItem(doc).e; assert.equal(shown(e), '3000');
  assert.equal(e._dassoc?.r[0]?.u, u); assert.equal(e._dassoc.r[0].v, undefined); assert.equal(e._dassoc.r[1], null);
  assert.equal(syncTransDims(doc), 0);
});

test('CHSPACE: DIMASSOC 1 iken bağlı açısal ölçü kâğıtta pencereye bağlı kalır', () => {
  const { doc, app, ed, pd, vp } = vpWorld();
  const ang = { type: 'DIMENSION', _native: true, _kind: 'ang', layer: '0', _dimTxt: 2.5, _prec: 0, _lfac: 1, text: '', dimensionType: 5, centerPoint: P(5000, 0), firstPoint: P(0, 0), arcPoint: P(5000, 3000), subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 3000), definitionPoint: P(4500, 500), textPoint: P(4500, 500) };
  doc.addEntities('ö', [ang]);
  const it = dimItem(doc); assert.ok(it.e._dassoc?.r.every(Boolean));
  const old = registry.txHooks; registry.txHooks = []; // DIMASSOC 0 / 1: yeni ölçü kendiliğinden bağlanmaz; kayıt CHSPACE'ten gelmeli
  try { app.enterMspace(vp); ed.sel.add(it.id); ed.run('chspace'); } finally { registry.txHooks = old; }
  const e = dimItem(pd).e;
  assert.ok(e._dassoc.r.every((r) => r.v === vp.uid && r.z > 0)); assert.equal(e._lfac, 1);
});

test('MVIEW / VPCLIP: alanı olmayan sınır reddedilir', () => {
  const { ed, L, msgs, pd } = vpWorld(), n = pd.items.size;
  for (const [a, b, c] of [[[0, 0], [50, 0], [100, 0]], [[0, 0], [10, 10], [40, 40]]]) {
    ed.run('mview'); type(ed, 'P'); pt(ed, ...a); pt(ed, ...b); pt(ed, ...c); type(ed, 'C');
    assert.match(msgs.at(-1), /^!/); assert.equal(pd.items.size, n); ed.cancel(true);
  }
  pd.addEntities('pl', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[250, 50], [300, 50], [350, 50]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  ed.run('mview'); type(ed, 'O'); ed.tool.spec.onSelection([pd.order.at(-1)]);
  ed.cancel(true); ed.sel.clear();
  ed.sel.add(pd.order.at(-1)); ed.run('mview'); type(ed, 'O');
  assert.equal(L.viewports.length, 1); assert.ok(L.viewports.every((v) => v.viewHeight > 0));
  ed.cancel(true); ed.sel.clear();
  ed.run('vpclip'); pt(ed, 275, 50); assert.ok(!L.viewports[0].clipUid); ed.cancel(true);
});

test('şablondan pafta: kayıt kancaları sayfa ayarını görür; geri al / yinele', () => {
  const { doc } = world(), src = new CadDocument(); src.units = 4;
  src.layouts = [{ name: 'A1', tab: 1, min: P(0, 0), max: P(841, 594), entities: [LN(1)], viewports: [] }];
  setCurrentPageSetup(src, 'A1', { ...currentPageSetup(src, 'A1'), paper: 'A1' });
  let seen = null; registerCommitHook(({ doc: d }) => { if (d === doc) seen = doc._pageSetups?.current?.A1?.paper; });
  assert.equal(importInto({ doc: src }, 'layouts', ['A1']), 1);
  assert.equal(seen, 'A1');
  doc.undo(); assert.equal(doc._pageSetups?.current?.A1, undefined); doc.redo(); assert.equal(doc._pageSetups.current.A1.paper, 'A1');
});

test('VPMAX: UCS simgesi dönük görünümü izler', () => {
  const { app, ed, r, vp } = vpWorld();
  setVpTwist(vp, 90); ed.sel.clear(); ed.run('vpmax'); assert.ok(r.maxView && !app.inLayout);
  const seg = []; let from;
  const ctx = new Proxy({}, { get: (_, k) => (k === 'moveTo' ? (...p) => { from = p; } : k === 'lineTo' ? (...p) => seg.push([p[0] - from[0], p[1] - from[1]]) : () => {}), set: () => true });
  ed.drawUcsIcon(ctx, r);
  assert.ok(Math.abs(seg[0][0]) < 1e-9 && seg[0][1] < -30, String(seg[0])); // X ekseni yukarı
});
