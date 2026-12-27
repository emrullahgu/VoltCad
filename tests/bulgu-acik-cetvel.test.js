// BLOCKREPLACE: cetveldeki kendiliğinden yazılmış devre açıklaması eski armatürü göstermez (rapor ve PANO bu metni basar)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import '../src/ext/blockedit.js';
import { getHost, setHost } from '../src/ext-api.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, syncPanel } from '../src/electrical.js';
import { newPanel, computeProject } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';

const kur = () => {
  const S = cizim(), { doc } = S; doc.units = 4;
  const project = { list: [{ ...newPanel(), name: 'AP', circuits: [] }], cur: 0, ext: {}, source: null };
  setHost({ ...getHost(), editor: S.ed, app: S.app, renderer: S.app.renderer, doc, modelDoc: doc, project: () => project, saveProject() { S.kayit = (S.kayit || 0) + 1; } });
  for (const n of ['VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER']) { ensureSymbolBlock(doc, n); ensureAttdefs(doc, n); }
  const ids = doc.addEntities('armatür', [0, 1, 2, 3, 4].map((i) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x: i * 1000, y: 0, z: 0 }, xScale: 300, yScale: 300, zScale: 300, rotation: 0 })));
  doc.modifyIds('ata', ids, (e) => { const k = Math.round(e.insertionPoint.x / 1000); setAttr(doc, e, 'PANO', 'AP'); setAttr(doc, e, 'DEVRE', k < 3 ? '1' : '2'); setAttr(doc, e, 'GUC', '36'); });
  const pn = project.list[0]; syncPanel(pn, doc, 0.001);
  return { ...S, S, doc, project, pn };
};

test('armatür tipi değişince kendiliğinden yazılmış açıklama yenilenir, elle yazılan kalır; geri al / yinele birlikte', () => {
  const { S, doc, pn, project } = kur();
  assert.deepEqual(pn.circuits.map((c) => c.desc), ['3 LED panel armatür', '2 LED panel armatür']);
  pn.circuits[1].desc = 'Koridor';
  const P = pn.circuits.map((c) => c.P);
  S.go('BLOCKREPLACE', 'VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER', '');
  assert.ok([...doc.items.values()].every(({ e }) => e.name !== 'VC_ARMATUR_PANEL'));
  assert.ok(S.msgs.some(([m]) => /Eski armatürün gücü \(GUC\) korundu, devreler: AP\/1, AP\/2/.test(m)), 'eski güç sessiz kalmaz');
  assert.equal(pn.circuits[0].desc, '3 lineer / floresan'); assert.equal(pn.circuits[1].desc, 'Koridor'); assert.deepEqual(pn.circuits.map((c) => c.P), P);
  assert.ok(computeProject(project.list, null).get('AP').rows.every((r) => !/panel/.test(r.desc)));
  doc.undo(); assert.deepEqual(pn.circuits.map((c) => c.desc), ['3 LED panel armatür', 'Koridor']);
  doc.redo(); assert.deepEqual(pn.circuits.map((c) => c.desc), ['3 lineer / floresan', 'Koridor']);
  assert.deepEqual(syncPanel(pn, doc, 0.001).changes, []);
});

test('blok yapılmadan lejant katmanına dizilen, devresiz semboller metraj notunda adıyla söylenir; devresi olan söylenmez', () => {
  const { doc, project } = kur(); doc.addLayer('E-LEJANT', '#ffffff');
  const ekle = (x) => doc.addEntities('l', [{ type: 'INSERT', layer: 'E-LEJANT', colorIndex: 256, name: 'VC_ARMATUR_LINEER', insertionPoint: { x, y: 9000, z: 0 }, xScale: 300, yScale: 300, zScale: 300, rotation: 0 }])[0];
  const not = () => projectBoq(project.list, doc, null).notes.filter((n) => /lejant katman/.test(n));
  assert.deepEqual(not(), []); const id = ekle(0); assert.equal(not().length, 1); assert.match(not()[0], /1 × /);
  assert.ok(costQuantities(project.list, doc, null).notesOut.some((n) => /lejant katman/.test(n)));
  doc.modifyIds('ata', [id], (e) => { setAttr(doc, e, 'PANO', 'AP'); setAttr(doc, e, 'DEVRE', '1'); }); assert.deepEqual(not(), []);
});
