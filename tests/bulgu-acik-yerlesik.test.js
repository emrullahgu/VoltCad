// Çizime yerleştirilmiş tek hat / cetvel / kolon şeması: cetvel ya da pano adı sonradan değişince KURALDENETIM eski olduğunu söyler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import '../src/ext/cabinet.js';
import { getHost, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { newPanel, panelEntities, riserEntities } from '../src/panel.js';
import { renamePanel } from '../src/panelkeys.js';
import { evaluate, createContext } from '../src/rules.js';
import { setOutLang, getOutLang } from '../src/i18n.js';
import { panelSample } from '../src/samples/panel.js';
import { houseSample } from '../src/samples/house.js';

const devre = (no, P) => ({ no, desc: `Yük ${no}`, kind: 'diger', phase: '3F', P, cos: 0.95, L: 20, S: 10, cable: 'NYY 5x10', In: 0, curve: 'C' });
const kur = () => {
  const { doc } = cizim(), project = { cur: 0, ext: {}, source: { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 250, Ur: 400, c: 1.1 }, list: [
    { ...newPanel(), name: 'ADP', supply: 'trafo', Icn: 25, feeder: { cable: 'NYY 4x95+50', S: 95, L: 10, mat: 'Cu' }, circuits: [devre('1', 10)] },
    { ...newPanel(), name: 'TP-1', parent: 'ADP', Icn: 25, feeder: { cable: 'NYY 5x16', S: 16, L: 20, mat: 'Cu' }, circuits: [devre('1', 12), devre('2', 8)] }] };
  setHost({ ...getHost(), modelDoc: doc, doc, project: () => project, saveProject() {} });
  doc.addEntities('tek', panelEntities(doc, project.list[1], [0, 0], 2.5, project.list, project.source).entities);
  doc.addEntities('kolon', riserEntities(doc, project.list, [2000, 0], 2.5, project.source).entities);
  return { doc, project };
};
const eski = (doc, project) => evaluate(createContext({ doc, project }), {}).findings.filter((f) => f.code === 'PANO.CIZIMESKI').map((f) => f.message);

test('cetvel değişince yerleştirilmiş tek hat ve kolon şeması bildirilir; geri dönünce susar; belge dili değişikliği eski yapmaz', () => {
  const { doc, project } = kur(), c = project.list[1].circuits[0], L = getOutLang();
  assert.deepEqual(eski(doc, project), []);
  try { setOutLang('en'); assert.deepEqual(eski(doc, project), []); } finally { setOutLang(L); }
  c.P = 60; let f = eski(doc, project); assert.equal(f.length, 2, f.join()); assert.ok(f.some((x) => /^TP-1/.test(x)) && f.some((x) => /kolon/.test(x)));
  c.P = 12; assert.deepEqual(eski(doc, project), []);
  c.desc = 'Kompresör'; f = eski(doc, project); assert.equal(f.length, 1, 'kolon şemasında devre açıklaması yazmaz');
});

test('pano adı değişince bildirilir; geri alınca susar; .vcad ve DXF gidiş-dönüşünde işaret kalır', async () => {
  const { doc, project } = kur();
  renamePanel({ project: () => project, doc, pn: project.list[1], to: 'TP-9' });
  assert.equal(eski(doc, project).length, 2);
  const d = new CadDocument(); d.loadNative(decodeVcad(encodeVcad(doc.toNative({ panels: project })).data).obj, 'x');
  assert.equal(eski(d, project).length, 2); assert.equal(eski(await dxfRoundtrip(doc), project).length, 2);
  renamePanel({ project: () => project, doc, pn: project.list[1], to: 'TP-1' }); assert.deepEqual(eski(doc, project), []);
});

test('örnek çizimlerin yerleştirilmiş cetvelleri günceldir', () => {
  for (const s of [panelSample(), houseSample()]) {
    setHost({ ...getHost(), modelDoc: s.doc, doc: s.doc, project: () => s.panels });
    assert.ok([...s.doc.items.values()].some(({ e }) => e._panoCiz)); assert.deepEqual(eski(s.doc, s.panels), []);
  }
});
