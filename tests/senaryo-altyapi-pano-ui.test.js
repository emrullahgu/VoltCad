// Pano penceresi (sahte DOM): kablo değişince elle girilen Iz′ boşalır (altyapı senaryosu, bakır → alüminyum)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { computeProject, newPanel } from '../src/panel.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';

test('pano penceresi: besleme ya da devre kablosu değişince Iz alanı boşalır ve silindiği söylenir', () => {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const f = new El('form'), dlg = new El('div'), msgs = []; document.body.append(dlg); dlg.append(f);
  setHost({ h, $: () => dlg, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), toast: (m) => msgs.push(m), openDlg: (fn) => new Promise((res) => fn(f, res, () => {})), modelDoc: new CadDocument(), editor: {}, app: {} });
  const pn = { ...newPanel(), name: 'SDK1', circuits: [{ no: '1', desc: 'Villa 1', kind: 'diger', phase: '3F', P: 9, cos: 0.95, L: 40 }] }, P = { list: [pn], cur: 0, source: null }; Object.assign(pn.feeder, { L: 180, cable: 'NAYY 4x150', S: 150, Spe: '', mat: 'Al', Iz: 251 }); Object.assign(pn.circuits[0], { cable: 'NAYY 4x16', S: 16, mat: 'Al', Iz: 61 });
  initPanelUI({ project: P, current: pn, save() {}, setProject() {}, projectResult: (p) => computeProject(P.list, P.source).get(p.name), descendants: () => new Set([pn.name]), confirm: async () => true, saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} });
  panelDialog();
  const alan = (v) => f.querySelectorAll('input').find((i) => i.value === v);
  const S = alan('150'), iz = alan('251'); S.value = '95'; S.fire('change');
  assert.deepEqual([pn.feeder.S, pn.feeder.cable, pn.feeder.Iz, iz.value], [95, 'NAYY 4x95', undefined, '']); assert.match(msgs.at(-1), /251/);
  iz.value = '190'; iz.fire('input'); assert.equal(pn.feeder.Iz, 190);
  const n = f.querySelectorAll('label').find((x) => x.title === 'Paralel kablo sayısı' || x.getAttribute?.('title') === 'Paralel kablo sayısı').querySelector('input');
  n.value = '2'; n.fire('input'); n.fire('change'); assert.deepEqual([pn.feeder.n, pn.feeder.Iz], [2, undefined]);
  // devrenin fazı değişince yüklü damar sayısı da değişir
  const ph = f.querySelectorAll('select').find((s) => s.querySelectorAll('option').some((o) => o.value === '3F')); ph.value = 'L1'; ph.fire('change');
  assert.deepEqual([pn.circuits[0].phase, pn.circuits[0].Iz], ['L1', undefined]); assert.match(msgs.at(-1), /61/);
});

test('pano silinince çizimde o panoya atanmış kalan semboller söylenir', async () => {
  installDom();
  const f = new El('form'), dlg = new El('div'), msgs = [], doc = new CadDocument(); document.body.append(dlg); dlg.append(f);
  doc.addEntities('x', [0, 1].map((i) => ({ type: 'INSERT', layer: '0', name: 'VC_PROJEKTOR', insertionPoint: { x: i, y: 0 }, attribs: [{ type: 'ATTRIB', tag: 'PANO', text: 'K2' }, { type: 'ATTRIB', tag: 'DEVRE', text: '1' }] })));
  setHost({ h, $: () => dlg, fmt: (v) => String(v), toast: (m) => msgs.push(m), openDlg: (fn) => new Promise((res) => { f.replaceChildren(); fn(f, res, () => {}); }), modelDoc: doc, editor: {}, app: {} });
  const k1 = { ...newPanel(), name: 'K1' }, k2 = { ...newPanel(), name: 'K2' }, sdk = { ...newPanel(), name: 'SDK', parent: 'K2' }, P = { list: [k1, k2, sdk], cur: 1, source: null };
  const C = { project: P, current: k2, save() {}, setProject() {}, projectResult: (p) => computeProject(P.list).get(p.name), descendants: () => new Set([k2.name]), confirm: async () => true, saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} };
  initPanelUI(C); panelDialog();
  f.querySelectorAll('button').find((b) => b.textContent === 'Panoyu sil').fire('click'); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([P.list.map((p) => p.name), sdk.parent], [['K1', 'SDK'], '']); assert.match(msgs.at(-1) || '', /"K2" panosuna bağlı 2 sembol kaldı/);
});
