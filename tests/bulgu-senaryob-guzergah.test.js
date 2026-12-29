// Silinen güzergâhın boyu cetvelde, raporda ve metrajda güncel sayılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { newPanel, panelCsv } from '../src/panel.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { syncPanel, markHand, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { scheduleDrift, driftHead, driftLines, driftNote, auditInstallation } from '../src/autocircuit.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { t } from '../src/i18n.js';

const SRC = { Sr: 1000, uk: 6, Pk: 10, SkQ: 500, Ur: 400, c: 1.1 };
const sembol = (doc, x, no = '1') => {
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', name, layer: 'E-PRIZ', insertionPoint: { x, y: 0, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0 };
  for (const [k, v] of [['PANO', 'P1'], ['DEVRE', no], ['GUC', '300']]) setAttr(doc, e, k, v);
  return e;
};
const yol = (x, no = '1') => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: `P1/${no}`, vertices: [{ x: 0, y: 0 }, { x, y: 0 }] });
/** İki devre: 13 m ve 20 m, boylar çizimden */
function proje() {
  const doc = new CadDocument(), ids = doc.addEntities('x', [sembol(doc, 13000), yol(13000), sembol(doc, 20000, '2'), yol(20000, '2')]);
  const pn = { ...newPanel(), name: 'P1', Icn: 50, supply: 'trafo', feeder: { cable: 'NYY 4x16', S: 16, L: 10, mat: 'Cu' }, circuits: [] };
  syncPanel(pn, doc, 0.001);
  return { doc, pn, ids, fark: () => scheduleDrift(doc, [pn], { unitM: 0.001 }) };
}
const sil = (doc, id) => doc.deleteIds('sil', [id]);

test('güzergâhı silinen devre: çizimden ölçülmüş L güncel sayılmaz, ne yapılacağı söylenir; geri al ve yinele izler', async () => {
  const { doc, pn, ids, fark } = proje();
  assert.equal(pn.circuits[0].L, 13); assert.deepEqual(fark(), []);
  sil(doc, ids[1]);
  const d = fark(); assert.deepEqual(d.map((x) => [x.pano, x.no, x.lost]), [['P1', '1', 13]]); assert.equal(pn.circuits[0].L, 13);
  assert.match(driftLines(d, t).join(), /13(,0)? m .*DEVRE.*L değerini elle girin/);
  assert.match(driftNote(d), /1.*DEVRE.*L değerini elle girin/); assert.doesNotMatch(driftNote(d) + driftHead(t, d), /Çizimden güncelle/); // güncelleme bunu gidermez
  syncPanel(pn, doc, 0.001); assert.equal(fark().length, 1, 'çizimden güncelleme eski boyu onaylamaz');
  assert.deepEqual(auditInstallation(doc, { list: [pn] }, { unitM: 0.001 }).drift.map((x) => x.lost), [13]);
  // metraj, maliyet, CSV ve PANO aynı şeyi söyler
  assert.match(projectBoq([pn], doc, SRC).notes.join(), /DİKKAT: P1: 1 \(çizimde güzergâhı yok/); assert.match(costQuantities([pn], doc, SRC).notes.join(), /DİKKAT: P1: 1 \(çizimde güzergâhı yok/);
  assert.doesNotMatch(panelCsv(pn, [pn], SRC, { drift: driftNote(d) }), /"?Uygun"?[;\r]/);
  const H = setup([pn], doc), f = await openDialog(H, () => panelDialog()); assert.match(f.textContent, /güzergâhı yok/);
  doc.undo(); assert.deepEqual(fark(), []); doc.redo(); assert.equal(fark().length, 1);
});

test('güzergâhı silinen devre: elle yazılan boy kalır ve geçerlidir, ölçülenle aynı sayı da olsa; güzergâh yeniden çizilince uyarı kalkar', () => {
  for (const L of [18, 13]) {
    const { doc, pn, ids, fark } = proje(); pn.circuits[0].L = L; markHand(pn.circuits[0], 'L'); sil(doc, ids[1]);
    assert.deepEqual(fark(), [], `elle ${L} m`); syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].L, L);
  }
  const { doc, pn, ids, fark } = proje(); sil(doc, ids[1]); assert.equal(fark().length, 1);
  doc.addEntities('y', [yol(15000)]); syncPanel(pn, doc, 0.001); assert.deepEqual(fark(), []); assert.equal(pn.circuits[0].L, 15);
  // güzergâhı hiç olmamış devre ve izi olmayan eski dosya: bilinen bir eskime yoktur
  const e = proje(); delete e.pn.circuits[0]._ciz; sil(e.doc, e.ids[1]); assert.deepEqual(e.fark(), []);
});
