// r6-pafta denetimi: ilk incelemeden kaçan kusurların gerileme sınamaları
import test from 'node:test';
import assert from 'node:assert/strict';
import { full, openDxf, audit, LN } from './fixtures/u2-10a.mjs';
import { setHost } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { ops } from '../src/ext/layouts.js';
import '../src/ext/annot.js';
import '../src/ext/paper.js';
import { msPaperView, msZoomBox } from '../src/layout/vpdraw.js';
import { vpMap, vpScaleN, setVpTwist, vpLocked } from '../src/layout/vp.js';
import { renameLayout, deleteLayout, addLayout, moveLayout } from '../src/layout/list.js';
import { dimGeometry, dimText } from '../src/geometry.js';
import { importDefs } from '../src/content.js';
import { layoutTemplateDoc } from '../src/layout/template.js';
import { __osnap } from '../src/ext/osnap.js';
import { leaveSpace, peekModelView } from '../src/layout/spaceview.js';
import * as PW from '../src/dxf/patchwriter.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { editVps, expandClip } from '../src/layout/vpitems.js';
import { rotate, translate, scale } from '../src/geometry.js';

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
const dimOf = (pd) => [...pd.items.values()].find((it) => it.e.type === 'DIMENSION')?.e;
const shown = (e) => dimText(e, dimGeometry(e).meas);
const dim = (a, b) => ({ type: 'DIMENSION', _native: true, layer: '0', _dimTxt: 2.5, _prec: 0, _lfac: 1, text: '', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: a[0], y: a[1], z: 0 }, subDefinitionPoint2: { x: b[0], y: b[1], z: 0 }, definitionPoint: { x: b[0], y: b[1] - 10, z: 0 } });

const vpAt = (ed, x0, y0, x1, y1) => { ed.run('mview'); pt(ed, x0, y0); pt(ed, x1, y1); };
const pick = (ed, doc) => ed.sel.add([...doc.items.values()].find((it) => it.e.type === 'DIMENSION').id);
const names = (doc) => doc.layouts.map((l) => l.name);
function rng(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('CHSPACE: modele bağlı ölçü iki yönde de aynı değeri gösterir', () => {
  const { app, ed, L, doc, pd } = world();
  app.setLayout(0); vpAt(ed, 20, 20, 220, 170);
  const M = vpMap(L.viewports[0]);
  pd.addEntities('ölçü', [dim(M.toPaper(0, 0), M.toPaper(5000, 0))]);
  assert.equal(shown(dimOf(pd)), '5000'); assert.ok(dimOf(pd)._dassoc);
  pick(ed, pd); ed.run('chspace');
  assert.equal(shown(dimOf(doc)), '5000'); assert.ok(Math.abs(dimOf(doc)._lfac - 1) < 1e-9); assert.ok(!dimOf(pd));
  ed.run('mspace'); pick(ed, doc); ed.run('chspace');
  assert.equal(shown(dimOf(pd)), '5000'); assert.ok(!dimOf(doc));
});

for (const lf of [1, 2]) test(`CHSPACE: bağsız ölçünün gösterdiği değer korunur (DIMLFAC ${lf})`, () => {
  const { app, ed, doc, pd } = world();
  app.setLayout(0); vpAt(ed, 20, 20, 220, 170);
  pd.addEntities('ölçü', [{ ...dim([300, 10], [340, 10]), _lfac: lf }]);
  const v = shown(dimOf(pd)); assert.equal(v, String(40 * lf));
  pick(ed, pd); ed.run('chspace'); assert.equal(shown(dimOf(doc)), v);
  ed.run('mspace'); pick(ed, doc); ed.run('chspace'); assert.equal(shown(dimOf(pd)), v);
});

for (const lf of [1, 2]) test(`CHSPACE: modelde çizilen ölçü paftada aynı değeri gösterir (DIMLFAC ${lf})`, () => {
  const { app, ed, doc, pd } = world();
  app.setLayout(0); vpAt(ed, 20, 20, 220, 170);
  doc.addEntities('m', [{ ...dim([0, 0], [5000, 0]), _lfac: lf }]);
  const v = shown(dimOf(doc)); assert.equal(v, String(5000 * lf));
  ed.run('mspace'); pick(ed, doc); ed.run('chspace'); assert.equal(shown(dimOf(pd)), v);
  ed.run('pspace'); pick(ed, pd); ed.run('chspace'); assert.equal(shown(dimOf(doc)), v);
});

test('pafta adı başka alanın geri almasıyla yinelenmez', () => {
  const { doc, pd } = world(), [A, B] = doc.layouts, pb = doc.paperDoc(B);
  renameLayout(doc, A, 'X', { lead: pd }); renameLayout(doc, B, 'P1', { lead: pb }); pd.undo();
  assert.deepEqual(names(doc), ['P1 (2)', 'P1']);
  const d = world().doc;
  deleteLayout(d, d.layouts[0]); addLayout(d, { name: 'P1' }, { lead: d.paperDoc(d.layouts[0]) }); d.undo();
  assert.equal(new Set(names(d)).size, 3);
});

test('pafta işlemleri ve geri alma karışık sırada adları ve sekme sırasını bozmaz', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const R = rng(seed), { doc } = world(), of = (a) => a[Math.floor(R() * a.length)];
    for (let i = 0; i < 50; i++) {
      const lead = of([doc, ...doc.layouts.map((l) => doc.paperDoc(l))]), L = of(doc.layouts), k = Math.floor(R() * 6);
      try {
        if (k === 0) addLayout(doc, { name: of(['A', 'B', 'P1']), entities: [], viewports: [] }, { lead });
        else if (k === 1 && L) renameLayout(doc, L, of(['A', 'B', 'P1']), { lead });
        else if (k === 2 && L) deleteLayout(doc, L, { lead: doc });
        else if (k === 3 && L) moveLayout(doc, L, Math.floor(R() * 4), { lead });
        else if (k === 4) lead.undo(); else lead.redo();
      } catch (e) { assert.match(e.message, /zaten var/); }
      const n = names(doc).map((s) => s.toUpperCase());
      assert.equal(new Set(n).size, n.length, `${seed}/${i}: ${n}`);
      assert.deepEqual(doc.layouts.map((l) => l.tab), n.map((_, j) => j + 1));
    }
  }
});

test('şablon: pencere ölçeği çizim birimine çevrilir, pencerede dondurulan katmanlar taşınır', () => {
  const { app, ed, L, doc } = world();
  app.setLayout(0); vpAt(ed, 20, 20, 220, 170);
  doc.layers.set('K1', { name: 'K1', color: '#ff0000' }); L.viewports[0].frozenLayers = ['K1'];
  const tpl = layoutTemplateDoc(doc, L), n = vpScaleN(L.viewports[0], 1);
  assert.deepEqual(tpl.layouts[0].viewports[0].frozenLayers, ['K1']); assert.ok(tpl.layers.has('K1'));
  const d = new CadDocument(); d.units = 6; // m
  d.layers.set('k1', { name: 'k1', color: '#ff0000' });
  importDefs(d, tpl, 'layouts', ['P1']);
  const v = d.layouts[0].viewports[0];
  assert.ok(Math.abs(vpScaleN(v, 1000) - n) < 1e-6 * n); assert.equal(v.frozenLayers.length, 1);
});

test('ZOOM Önceki: pencereler ve paftalar birbirinin görünümünü getirmez', () => {
  const { app, ed, L, doc } = world();
  app.setLayout(0); vpAt(ed, 20, 20, 120, 120); vpAt(ed, 200, 20, 300, 120);
  ed.pushView(); const n = ed.viewStack.length; assert.ok(n > 0);
  app.enterMspace(L.viewports[0]); ed.pushView(); assert.ok(ed.viewStack.length > 0); app.leaveMspace();
  app.enterMspace(L.viewports[1]); assert.equal(ed.viewStack.length, 0); app.leaveMspace();
  assert.equal(ed.viewStack.length, n);
  moveLayout(doc, L, 1); app.setLayout(0); assert.equal(ed.viewStack.length, 0, 'sıra değişince başka paftanın listesi gelmez');
  app.setLayout(1); assert.equal(ed.viewStack.length, n);
});

test('açılan DXF: pafta ekleme, adlandırma ve sıralama tam yazımda korunur', () => {
  const { app, ed, doc } = world(); app.setLayout(0); vpAt(ed, 20, 20, 220, 170);
  let d = openDxf(full(doc));
  renameLayout(d, d.layouts[0], 'Zemin Kat İĞŞ'); addLayout(d, { name: 'Layout1', entities: [LN(4)] }); moveLayout(d, d.layouts.at(-1), 0);
  const t = full(d); audit(t); d = openDxf(t);
  assert.deepEqual(d.layouts.map((l) => [l.name, l.viewports.length, l.entities.length]), [['Layout1', 0, 1], ['Zemin Kat İĞŞ', 1, 1], ['P2', 0, 0]]);
});

test('açılan DXF yaması: düzenlenen pencereler aynen geri okunur', () => {
  const { app, ed, doc } = world(); app.setLayout(0); vpAt(ed, 20, 20, 220, 170); vpAt(ed, 230, 20, 400, 170);
  const src = full(doc);
  for (let seed = 1; seed <= 8; seed++) {
    const R = rng(seed), d = openDxf(src), L = d.layouts[0], pd = d.paperDoc(L);
    for (let i = 0; i < 6; i++) {
      const vps = L.viewports, v = vps[Math.floor(R() * vps.length)], k = Math.floor(R() * 4);
      const ids = [...pd.items.values()].filter((it) => it.e === v).map((it) => it.id);
      if (k === 0) editVps(pd, 'e', [v], (x) => { setVpTwist(x, R() * 360); x.off = R() < 0.5; x.locked = R() < 0.5; x.viewHeight *= 2; });
      else if (k === 1) pd.transformIds('t', expandClip(pd, ids) || ids, [translate(10, 5), rotate(R(), 50, 50), scale(1.5, 0, 0)][Math.floor(R() * 3)], R() < 0.3);
      else if (k === 2 && vps.length > 1) pd.deleteIds('d', ids);
      else pd.undo();
    }
    const t = writeDxf2004(d); assert.equal(PW.lastPatchReport.mode, 'patch'); audit(t);
    const q = openDxf(t).layouts[0].viewports;
    assert.equal(q.length, L.viewports.length, `tohum ${seed}`);
    // eşleşme sıradan bağımsız: her pencerenin karşılığı bulunur
    for (const v of L.viewports) assert.ok(q.some((w) => !!w.off === !!v.off && vpLocked(w) === vpLocked(v) && [[0, 0], [5000, 3000]].every((p) => { const a = vpMap(v).toPaper(...p), b = vpMap(w).toPaper(...p); return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3; })), `tohum ${seed}`);
  }
});

test('pafta komutları penceresiz ve pencereli paftada iptal edilince açık araç bırakmaz', () => {
  const { app, ed, L } = world(); app.setLayout(0); vpAt(ed, 20, 20, 120, 120);
  for (const i of [0, 1]) { app.setLayout(i); for (const c of ['mspace', 'vpmax', 'vpmin', 'vpclip', 'vprotate', 'chspace', 'mvsetup', 'vports', 'layout', 'mview']) { ed.run(c); ed.cancel(true); assert.ok(!ed.tool, c); app.leaveMspace(); } }
  app.setLayout(0); app.enterMspace(L.viewports[0]); L.viewports.splice(0, 1); app.leaveMspace(); // ortak çalışmada karşı taraf sildi
  assert.ok(app.inLayout); assert.ok(!app.mspace);
});

test('kâğıttan penceredeki nesneye dik, en yakın, teğet: dönük pencerede de, donuk katmanda değil', () => {
  const { app, ed, L, doc } = world(); doc.addEntities('d', [{ type: 'CIRCLE', layer: '0', center: { x: 2500, y: 1500, z: 0 }, radius: 500 }]);
  app.setLayout(0); vpAt(ed, 20, 20, 220, 170);
  const vp = L.viewports[0]; ed.viewportAt ||= () => vp;
  const snap = (k, p, base) => { ed.tool = { onPoint() {}, base: () => base }; __osnap.sync(ed); __osnap.st.ov = k; const s = __osnap.snapExtra(ed, p[0], p[1], 3, null, 3, []); __osnap.reset(ed); ed.tool = null; return s; };
  for (const tw of [0, 20]) {
    setVpTwist(vp, tw);
    const M = vpMap(vp), on = M.toPaper(2000, 0), foot = M.toPaper(2030, 0), base = M.toPaper(2030, 900);
    const near = (s, p, k) => { assert.equal(s?.k, k); assert.ok(Math.hypot(s.x - p[0], s.y - p[1]) < 1e-6, k); };
    near(snap('per', on, base), foot, 'per');
    near(snap('nea', on, null), on, 'nea');
    const t = snap('tan', M.toPaper(2500, 1000), M.toPaper(0, 1000)); near(t, M.toPaper(2500, 1000), 'tan');
  }
  vp.frozenLayers = ['0']; assert.equal(snap('nea', vpMap(vp).toPaper(2000, 0), null), null);
});

test('VPMAX açıkken pafta sekmesine geçilince modelin önceki görünümü kalır', () => {
  const { doc } = world(), M0 = { cx: 1, cy: 2, s: 3 }, r = { doc, layout: null, view: { cx: 9, cy: 9, s: 9 } }, app = { vpMaxed: { model: M0 } };
  leaveSpace(app, r); assert.equal(app.vpMaxed, null); r.layout = { L: doc.layouts[0] }; assert.deepEqual(peekModelView(r), M0);
  r.layout = null; r.view = { cx: 5, cy: 5, s: 5 }; leaveSpace(app, r); r.layout = { L: doc.layouts[0] }; assert.deepEqual(peekModelView(r), { cx: 5, cy: 5, s: 5 });
});
