// Pano penceresinde silinen devre ve "Sıfırla" Ctrl+Z ile geri gelir (sahte DOM). Önce yalnız ağ verisi geri alınıyor, devre satırı kayboluyordu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { computeProject, newPanel } from '../src/panel.js';
import { renumberCircuitData } from '../src/panelkeys.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';

const devre = (no, x = {}) => ({ no, desc: `Priz ${no}`, kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 25, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', rcd: true, ...x });
function kur({ net = null, ext, ciz = true } = {}) {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const f = new El('form'), dlg = new El('div'), msgs = [], doc = ciz ? new CadDocument() : null; document.body.append(dlg); dlg.append(f); if (doc) doc.net = net;
  setHost({ h, $: () => dlg, fmt: (v) => String(v), toast: (m) => msgs.push(m), openDlg: (fn) => new Promise((res) => { f.replaceChildren(); fn(f, res, () => {}); }), modelDoc: doc, editor: {}, app: {} });
  const pn = { ...newPanel(), name: 'DP', circuits: [devre('1'), devre('2', { P: 3.5 }), devre('3')] };
  const C = { project: { list: [pn], cur: 0, source: { Sr: 400 }, ...(ext ? { ext } : {}) }, current: pn, saves: 0, save() { C.saves++; }, setProject(p) { C.project = p; C.current = p.list[0]; }, projectResult: (p) => computeProject(C.project.list, null).get(p.name), descendants: () => new Set(['DP']), confirm: async () => true, saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} };
  initPanelUI(C); panelDialog();
  return { f, C, pn, doc, msgs, sil: (i) => f.querySelectorAll('button').filter((b) => b.textContent === '×')[i].fire('click') };
}
const nos = (pn) => pn.circuits.map((c) => c.no);

test('devre silme tek geri alma adımıdır: satır, ayarları ve ağ verisi birlikte geri gelir; yinele yeniden siler', () => {
  const ext = { harmflow: { loads: { 'C:DP/2': { spec: '6p' }, 'C:DP/3': { spec: '6p' } } }, progress: { notes: ['DP/2'] } };
  const { C, pn, doc, msgs, sil } = kur({ net: { loadConn: { 'C:DP/2': { conn: 'a' } }, sources: [], couplings: [], buses: [], switches: {}, modes: [] }, ext });
  const once = structuredClone([pn.circuits, C.project.ext, doc.net]);
  sil(1); assert.deepEqual(nos(pn), ['1', '3']); assert.equal(C.project.ext.harmflow.loads['C:DP/2'], undefined); assert.equal(doc.net.loadConn['C:DP/2'], undefined);
  assert.match(msgs.at(-1), /Devre 2 silindi.*Ctrl\+Z/); assert.equal(doc.undoStack.length, 1);
  const sonra = structuredClone([pn.circuits, C.project.ext, doc.net]);
  doc.undo(); assert.deepEqual([pn.circuits, C.project.ext, doc.net], once);
  doc.redo(); assert.deepEqual([pn.circuits, C.project.ext, doc.net], sonra);
  doc.undo(); assert.deepEqual([pn.circuits, C.project.ext, doc.net], once);
});

test('ağ verisi yokken de geri alınır; iki silme ters sırayla döner', () => {
  const { pn, doc, sil } = kur(); const once = structuredClone(pn.circuits);
  sil(0); sil(1); assert.deepEqual(nos(pn), ['2']);
  doc.undo(); assert.deepEqual(nos(pn), ['2', '3']); doc.undo(); assert.deepEqual(pn.circuits, once);
});

test('numarayı o arada alan yeni devre ayarıyla boş numaraya geçer, silinen devre kendi numarasıyla döner; yinele eski hâle getirir', () => {
  const { C, pn, doc, sil } = kur({ ext: { harmflow: { loads: { 'C:DP/2': { spec: '6p' } } } } });
  sil(1); pn.circuits.push(devre('2', { desc: 'Yeni' })); C.project.ext.harmflow.loads['C:DP/2'] = { spec: '12p' };
  doc.undo(); assert.deepEqual(nos(pn), ['1', '2', '3', '4']); assert.equal(pn.circuits[1].P, 3.5); assert.equal(pn.circuits[3].desc, 'Yeni'); assert.deepEqual(C.project.ext.harmflow.loads, { 'C:DP/4': { spec: '12p' } });
  doc.redo(); assert.deepEqual(nos(pn), ['1', '3', '2']); assert.equal(pn.circuits[2].desc, 'Yeni'); assert.deepEqual(C.project.ext.harmflow.loads, { 'C:DP/2': { spec: '12p' } });
});

test('"Sıfırla" geri alınır: panolar, kaynak ve ayarlar aynen döner', async () => {
  const { f, C, doc } = kur({ ext: { tcc: { a: 1 } } }), eski = C.project, once = structuredClone(eski);
  f.querySelectorAll('button').find((b) => b.textContent === 'Sıfırla').fire('click'); await new Promise((r) => setTimeout(r, 5));
  assert.equal(C.project.list.length, 1); assert.equal(C.project.list[0].circuits.length, 0); assert.equal(C.project.source, undefined);
  doc.undo(); assert.equal(C.project, eski); assert.deepEqual(C.project, once); doc.redo(); assert.equal(C.project.list[0].circuits.length, 0);
});

test('çizim açık değilken de silinir (geri alma sözü verilmez)', () => {
  const { pn, msgs, sil } = kur({ ciz: false }); sil(1); assert.deepEqual(nos(pn), ['1', '3']); assert.ok(!msgs.some((m) => /Ctrl\+Z/.test(m)));
});

test('onaylı hak ediş kaydı, devre yeniden numaralanınca ya da silinince değişmez', () => {
  const pn = { ...newPanel(), name: 'DP', circuits: [] }, olc = () => ({ progress: { periods: [{ measures: [{ note: 'DP/2', qty: 4 }, { note: 'DP/3', qty: 5 }] }] } });
  const P = { list: [pn], ext: { ...olc(), harmflow: { loads: { 'C:DP/3': { spec: '6p' } } } } };
  renumberCircuitData(P, 'DP', new Map([['2', null], ['3', '7']]));
  assert.deepEqual(P.ext.progress, olc().progress); assert.deepEqual(P.ext.harmflow.loads, { 'C:DP/7': { spec: '6p' } });
});
