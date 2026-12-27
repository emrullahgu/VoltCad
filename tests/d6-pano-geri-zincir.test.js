// PANO geri alma zinciri: devre silme, alan düzenleme, pano silme ve ad değişimi karışık sırada; proje arada kopyalansa da adımlar aynı satırı bulur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { fieldEdits, removeCircuit, removePanel, renamePanel } from '../src/panelkeys.js';

const devre = (no, P = 1) => ({ no: String(no), desc: `Devre ${no}`, kind: 'priz', phase: 'L1', P, cos: 0.9, L: 10, S: 2.5, cable: 'NYM 3x2,5' });
function kur() {
  const doc = new CadDocument(), w = { P: { list: ['A', 'B', 'C'].map((name, i) => ({ ...newPanel(), name, parent: i ? 'A' : '', circuits: [devre(1), devre(2), devre(3)] })), cur: 0, source: null, ext: { harm: { circuits: { 'A/2': { x: 1 }, 'A/3': { x: 3 }, 'B/1': { x: 2 } } } } } };
  const o = (pn) => ({ project: () => w.P, doc, pn });
  // AGTASARIM gibi: geri al / yinele projeye pano dizisinin kopyasını koyar
  const kopya = () => { const a = structuredClone(w.P.list), put = () => { w.P.list = structuredClone(a); }; put(); doc.commit('kopya', [], { undo: put, redo: put }); };
  const geri = (n) => { while (n--) doc.undo(); }, yinele = (n) => { while (n--) doc.redo(); };
  return { w, doc, o, kopya, geri, yinele };
}

test('devre silinip pano yeniden adlandırılınca iki geri alma, devrenin hesap ayarını da getirir', () => {
  const { w, o, geri } = kur(), A = w.P.list[0], once = structuredClone(w.P);
  removeCircuit({ ...o(A), c: A.circuits[2] }); assert.equal(w.P.ext.harm.circuits['A/3'], undefined);
  renamePanel({ ...o(A), to: 'Zemin' }); geri(2);
  assert.deepEqual(w.P, once);
});

test('ad değişimi ve kopyalanan proje: silinen devre, silinen pano ve alan düzenlemesi geri gelir', () => {
  const { w, doc, o, kopya, geri, yinele } = kur(), [A, B] = w.P.list, once = structuredClone(w.P);
  removeCircuit({ ...o(B), c: B.circuits[1] });
  const F = fieldEdits({ project: () => w.P, doc }); B.circuits[0].P = 7; B.ks = 0.4; F.commit('alan');
  removePanel(o(A)); renamePanel({ ...o(B), to: 'Zemin' }); kopya();
  const son = structuredClone(w.P); geri(5); assert.deepEqual(w.P, once); yinele(5); assert.deepEqual(w.P, son); geri(5); assert.deepEqual(w.P, once);
});

test('kopyalanan projede yinelenen silme, silinen satırın son değerini geri getirir', () => {
  const { w, doc, o, kopya, geri, yinele } = kur(); kopya();
  const A = w.P.list[0], F = fieldEdits({ project: () => w.P, doc }); A.circuits[2].P = 42; F.commit('alan'); removeCircuit({ ...o(A), c: A.circuits[2] });
  geri(3); yinele(3); doc.undo(); assert.equal(w.P.list[0].circuits[2].P, 42);
});
