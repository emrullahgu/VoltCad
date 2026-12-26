// Pano silme tek geri alma adımıdır: devreler, ayarlar, tali panoların üst panosu ve ağ modeli birlikte geri gelir, yinele yeniden siler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { renamePanel, removePanel } from '../src/panelkeys.js';

const pano = (name, parent, x = {}) => ({ ...newPanel(), name, parent, circuits: [{ no: '1', desc: 'Priz', P: 2 }], ...x });
function kur() {
  const P = { cur: 0, ext: { isi: { panels: { DP: { W: 600 }, TP: { W: 400 } } }, tcc: { devices: [] } }, list: [pano('ADP', '', { supply: 'trafo' }), pano('DP', 'ADP', { sys: 'TT' }), pano('TP', 'DP'), pano('TP2', 'DP')] };
  const doc = new CadDocument(); doc.net = { buses: [{ name: 'DP', sys: 'TT' }], sources: [{ id: 'G', bus: 'DP' }] };
  const cur = []; let saves = 0;
  const sil = (n) => removePanel({ project: () => P, doc, pn: P.list.find((p) => p.name === n), save: () => { saves++; }, current: (p) => cur.push(p.name) });
  return { P, doc, cur, sil, saves: () => saves };
}

test('pano sil → geri al → yinele → geri al: proje ve ağ modeli birebir', () => {
  const { P, doc, cur, sil, saves } = kur(), once = structuredClone(P), net = structuredClone(doc.net);
  sil('DP');
  assert.deepEqual(P.list.map((p) => [p.name, p.parent, p.sys || '']), [['ADP', '', ''], ['TP', 'ADP', 'TT'], ['TP2', 'ADP', 'TT']]);
  assert.equal(P.ext.isi.panels.DP, undefined); const sonra = structuredClone(P);
  assert.equal(doc.undoStack.length, 1);
  doc.undo(); assert.deepEqual(P, once); assert.deepEqual(doc.net, net); assert.equal(cur.at(-1), 'DP');
  doc.redo(); assert.deepEqual(P, sonra); assert.equal(cur.at(-1), 'ADP');
  doc.undo(); assert.deepEqual(P, once); assert.equal(saves(), 4);
});

test('silmeden sonraki Ctrl+Z önceki adımı (yeniden adlandırma) değil silmeyi geri alır', () => {
  const { P, doc, sil } = kur();
  renamePanel({ project: () => P, doc, pn: P.list[1], to: 'YENI' });
  sil('YENI'); doc.undo();
  assert.deepEqual(P.list.map((p) => p.name), ['ADP', 'YENI', 'TP', 'TP2']); assert.equal(P.list[2].parent, 'YENI');
  doc.undo(); assert.equal(P.list[1].name, 'DP'); assert.equal(P.list[2].parent, 'DP');
});

test('kök pano silinip geri alınır; silindikten sonra elle taşınan tali pano yerinde kalır', () => {
  const { P, doc, sil } = kur();
  sil('ADP'); assert.deepEqual([P.list[0].name, P.list[0].parent, P.list[0].supply], ['DP', '', 'trafo']);
  doc.undo(); assert.deepEqual([P.list[1].parent, P.list[1].supply], ['ADP', newPanel().supply]);
  sil('DP'); P.list.find((p) => p.name === 'TP2').parent = 'TP';
  doc.undo(); assert.equal(P.list.find((p) => p.name === 'TP').parent, 'DP'); assert.equal(P.list.find((p) => p.name === 'TP2').parent, 'TP');
});
