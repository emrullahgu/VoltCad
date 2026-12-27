// Yinelenen devre numarası: kopya silinince ya da yeniden numaralanınca kalan devrenin hesap ayarları yerinde kalır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circuitTracker, dropCircuitData } from '../src/panelkeys.js';

const kur = () => {
  const pn = { name: 'ADP', circuits: [{ no: '3', desc: 'KGK' }, { no: '3', desc: 'kopya' }, { no: '1', desc: 'Priz' }] };
  const P = { list: [pn], ext: { harmflow: { loads: { 'C:ADP/3': { spectrum: '6p' } } }, motorstart: { kst: { 'ADP/3': 6, 'ADP/1': 2 } } } };
  return { P, pn, tr: circuitTracker(() => P, pn), ilk: structuredClone(P.ext) };
};
/** pano penceresindeki sil düğmesinin sırası (src/ui/panel-ui.js) */
const sil = ({ P, pn, tr }, i) => { tr(); const [c] = pn.circuits.splice(i, 1); dropCircuitData(P, pn, c.no); tr(); };

test('kopya silinir: kalan devrenin ayarları durur; o da silinince ayarlar gider', () => {
  for (const i of [0, 1]) { const q = kur(); sil(q, i); assert.deepEqual(q.P.ext, q.ilk); sil(q, 0); assert.deepEqual(q.P.ext, { harmflow: { loads: {} }, motorstart: { kst: { 'ADP/1': 2 } } }); }
});

test('kopya yeniden numaralanır: ayarlar numarasını koruyan devrede kalır; sonra o devre değişince onunla gider', () => {
  const q = kur(); q.pn.circuits[1].no = '4'; q.tr(); assert.deepEqual(q.P.ext, q.ilk);
  q.pn.circuits[0].no = '7'; q.tr(); assert.deepEqual(q.P.ext, { harmflow: { loads: { 'C:ADP/7': { spectrum: '6p' } } }, motorstart: { kst: { 'ADP/7': 6, 'ADP/1': 2 } } });
});

test('tekil numaralarda karşılıklı değişim ve silme eskisi gibi', () => {
  const q = kur(); sil(q, 1); [q.pn.circuits[0].no, q.pn.circuits[1].no] = ['1', '3']; q.tr();
  assert.deepEqual(q.P.ext.motorstart.kst, { 'ADP/1': 6, 'ADP/3': 2 });
});
