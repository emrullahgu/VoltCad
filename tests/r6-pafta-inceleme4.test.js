// r6-pafta dördüncü bağımsız inceleme: bulunan kusurların gerileme sınamaları
import test from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/paper.js';
import { viewportDialog } from '../src/ext/paper.js';
import { parseLw } from '../src/ext/vplayer.js';
import { removeLayers } from '../src/laytools.js';
import { purgeApply } from '../src/block/purge.js';
import { setCurrentPageSetup } from '../src/plot/pagesetup.js';
import { layoutDefault } from '../src/plot/pagesetup.js';

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function world(extra = {}) {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('x', [line(0, 0, 5000, 0), line(5000, 0, 5000, 3000)]);
  for (const n of ['A', 'Duvar', 'BOS']) doc.addLayer(n, '#ff0000');
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [line(0, 0, 10, 10)], viewports: [] }];
  const canvas = { width: 800, height: 600, style: {}, addEventListener() {}, setPointerCapture() {}, focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
  const r = Object.create(Renderer.prototype);
  Object.assign(r, { canvas, doc, dpr: 1, view: { cx: 0, cy: 0, s: 1 }, colors: {}, selection: new Set(), layout: null, hover: null, request() {}, requestOverlay() {}, requestSelection() {}, interact() {} });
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
  setHost({ app, editor: ed, renderer: r, get doc() { return ed.doc; }, modelDoc: doc, unitMm: () => 1, h: () => ({}), toast: () => {}, project: () => ({}), updateTitle() {}, ...extra });
  const cmd = (...a) => { for (const s of a) if (Array.isArray(s)) ed.tool.onPoint([...s]); else ed.input(s); };
  app.setLayout(0); cmd('MV', [20, 20], [220, 170]);
  return { doc, app, ed, r, msgs, cmd, vp: doc.layouts[0].viewports[0], pd: ed.doc };
}
const frozen = (vp) => [...(vp.frozenLayers || [])].sort();

test('VPLAYER: kâğıtta geri alınan adım, etkin pencerede sonradan dondurulan öteki katmanı çözmez', () => {
  const { doc, vp, pd, cmd } = world();
  cmd('VPLAYER', 'F', 'A', 'A', ''); // kâğıt yığını
  cmd('MS', 'VPLAYER', 'F', 'Duvar', 'A', 'C', '3', 'Duvar', 'A', '', 'PS'); // model yığını
  assert.deepEqual(frozen(vp), ['A', 'Duvar']);
  pd.undo(); assert.deepEqual(frozen(vp), ['Duvar']); assert.equal(vp.layerOvr.DUVAR.aci, 3);
  pd.redo(); assert.deepEqual(frozen(vp), ['A', 'Duvar']); assert.equal(vp.layerOvr.DUVAR.aci, 3);
  doc.undo(); doc.undo(); assert.deepEqual(frozen(vp), ['A']); assert.equal(vp.layerOvr, undefined);
  pd.undo(); assert.equal(vp.frozenLayers, undefined);
  doc.redo(); doc.redo(); assert.deepEqual(frozen(vp), ['Duvar']); assert.equal(vp.layerOvr.DUVAR.aci, 3);
});

test('katman silme ve temizleme geri alınınca pencerede sonradan verilen ayar kalır', () => {
  for (const drop of [(w) => removeLayers({ model: w.doc, active: w.doc, ed: w.ed }, ['BOS'], null, 'LAYDEL'), (w) => purgeApply(w.doc, { layers: ['BOS'] })]) {
    const w = world(), { doc, vp, cmd } = w;
    cmd('VPLAYER', 'F', 'BOS', 'A', '');
    drop(w); assert.ok(!doc.layers.has('BOS')); assert.deepEqual(frozen(vp), []);
    cmd('VPLAYER', 'F', 'A', 'A', 'C', '3', 'Duvar', 'A', '');
    doc.undo();
    assert.ok(doc.layers.has('BOS')); assert.deepEqual(frozen(vp), ['A', 'BOS']); assert.equal(vp.layerOvr.DUVAR.aci, 3);
  }
});

test('VPLAYER Newfrz geri alınınca modelde üstüne çizilmiş katman silinmez; boş katman kaydıyla geri gelir', () => {
  const { doc, vp, pd, ed, cmd } = world();
  cmd('VPLAYER', 'N', 'NOT', ''); assert.deepEqual(frozen(vp), ['NOT']);
  doc.layers.get('NOT').color = '#123456';
  ed.currentLayer = 'NOT';
  pd.undo(); assert.ok(!doc.layers.has('NOT')); assert.equal(ed.currentLayer, '0'); // olmayan katmana çizilmez
  pd.redo(); assert.equal(doc.layers.get('NOT').color, '#123456'); assert.deepEqual(frozen(vp), ['NOT']);
  doc.addEntities('ç', [line(0, 0, 1, 1, 'NOT')]);
  pd.undo(); assert.ok(doc.layers.has('NOT')); assert.equal(doc.layers.get('NOT').color, '#123456'); assert.deepEqual(frozen(vp), []);
  pd.redo(); assert.deepEqual(frozen(vp), ['NOT']); assert.equal(doc.layers.get('NOT').color, '#123456');
});

test('VPLAYER kalınlığı: baştaki sayıdan sonrası atılmaz ("1/2" 1,00 mm olmaz)', () => {
  for (const s of ['1/2', '0,25abc', '', ' ', '-1', '0.25.5']) assert.equal(parseLw(s), null, s);
  for (const [s, v] of [['0,25', 25], ['0.5', 50], ['.35', 35], ['0', 0], ['0,25 mm', 25]]) assert.equal(parseLw(s), v, s);
});

test('pencere iletişim kutusu: inç kâğıtlı paftada boyut mm diye yazılmaz', () => {
  const h = (tag, a, ...kids) => ({ tag, ...a, kids, value: a?.value ?? '', style: {}, addEventListener() {}, append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } });
  const text = (n) => (typeof n === 'string' ? n : (n?.kids || []).flat().map(text).join(' '));
  const open = (units) => {
    let f = null;
    const { doc, vp } = world({ h, fmt: (v, d) => (+v).toFixed(d), openDlg: (fn) => { f = h('form', {}); fn(f, () => {}, () => {}); } });
    if (units === 'in') { Object.assign(doc.layouts[0], { max: { x: 11, y: 8.5 } }); setCurrentPageSetup(doc, 'P1', layoutDefault({ units: 'in' })); }
    Object.assign(vp, { width: 8.125, height: 6.25 });
    viewportDialog(vp);
    return text(f);
  };
  assert.match(open('mm'), /8\.1 × 6\.3 \(kâğıt birimi, mm\)/);
  const s = open('in'); assert.match(s, /8\.125 × 6\.250 \(kâğıt birimi, inç\)/); assert.ok(!/NaN|undefined|null/.test(s), s);
});

test('CHSPACE: kapalı pencereye taşınmaz (nesne gözden kaybolurdu); kilitli katman nedeni söylenir', () => {
  const { doc, vp, pd, ed, msgs, cmd } = world();
  pd.addEntities('q', [line(30, 30, 60, 60), line(30, 40, 60, 70, 'A')]);
  const at = (layer) => [...pd.items.values()].filter((it) => it.e.type === 'LINE' && it.e.layer === layer).at(-1).id;
  const n = doc.items.size, go = (id) => { ed.sel.clear(); ed.sel.add(id); cmd('CHSPACE'); assert.equal(ed.tool, null); return msgs.at(-1); };
  vp.off = true;
  assert.match(go(at('0')), /^!Pencere kapalı/); assert.equal(doc.items.size, n);
  delete vp.off; doc.layers.get('A').locked = true;
  assert.match(go(at('A')), /^!1 nesne kilitli katmanda/); assert.equal(doc.items.size, n);
  assert.match(go(at('0')), /^1 nesne model alanına taşındı/); assert.equal(doc.items.size, n + 1);
});
