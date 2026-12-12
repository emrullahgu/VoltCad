// eplanrules inceleme düzeltmeleri: revizyon kendi nesnelerini değişiklik saymaz, geri alma revizyon katmanı / bloklarını
// kaldırır, SEMAURET şemalarında yanlış "besleme girişi beslenmiyor" yok, -CIHAZSEC ayrıştırması, parafudr kesme kapasitesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { frameEntities, REV_ROW_BLOCK, REV_HEAD_BLOCK } from '../src/titleblock.js';
import { memoryStore } from '../src/histstore.js';
import { saveVersion, loadVersion } from '../src/versions.js';
import { completeRevision, _setVersionStore } from '../src/ext/eplanrules.js';
import { REV_LAYER, planRevision, makeRevision } from '../src/revisions.js';
import { parseRequirementText } from '../src/devselect.js';
import { functionQuery } from '../src/catalog.js';
import { schemModel, ercFindings, ercMatrix } from '../src/schemrules.js';
import { generate } from '../src/schemgen.js';

function setup(doc) {
  const project = { list: [], ext: {}, meta: { project: 'Deneme' } };
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(), append(...x) { this.kids.push(...x); }, replaceChildren(...x) { this.kids = x; }, addEventListener() {} });
  const ed = { doc, sel: new Set(), tool: null, currentLayer: '0', setPrompt() {}, finishTool() { this.tool = null; }, selectionChanged() {},
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; registry.actions[n]?.(this, {}); } };
  const H = {
    app: { inLayout: false, message() {}, fileName: 'deneme.vcad' }, editor: ed, h,
    renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, toast() {},
    openDlg: () => Promise.resolve(null), confirm: async () => true, project: () => project, saveProject() {},
    saveFile: async () => {}, refreshPanels() {},
  };
  setHost(H);
  return { H, project };
}

function revProject() {
  const doc = new CadDocument();
  doc.addEntities('ilk', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: frameEntities(doc, 420, 297, { PROJE: 'Deneme', REV: '0' }) });
  doc.undoStack.length = 0;
  return doc;
}

test('REVIZYON: eski tabanla ikinci revizyon önceki bulutu / REVİZYON katmanını / VC_REV_* bloklarını değişiklik saymaz', async () => {
  const doc = revProject();
  const { project } = setup(doc);
  const store = memoryStore();
  _setVersionStore(store);
  const m = await saveVersion(store, doc.toNative({ panels: { list: project.list } }), { name: 'Rev 0', docKey: doc.uid || 'x' });
  doc.addEntities('ekle', [{ type: 'CIRCLE', layer: 'E-YENI', center: { x: 30, y: 30, z: 0 }, radius: 2 }]);
  const base = { id: m.id, name: m.name, t: m.t };
  const o1 = completeRevision({ rev: '', desc: 'Bir', base }, await loadVersion(store, m.id));
  assert.equal(o1.plan.clouds, 1);
  const o2 = completeRevision({ rev: '', desc: 'İki', base }, await loadVersion(store, m.id));
  const objs = o2.rev.changes.map((x) => `${x.object}|${x.layer}`);
  assert.equal(o2.rev.changes.length, 2, objs.join('; ')); // yine yalnız daire + E-YENI katmanı
  assert.ok(!objs.some((s) => s.includes(REV_LAYER) || s.includes(REV_ROW_BLOCK) || s.includes(REV_HEAD_BLOCK)), objs.join('; '));
  assert.equal(o2.plan.clouds, 1); // önceki bulutun çevresine yeni bulut yok
});

test('planRevision: revizyon nesnesi içeren öğeler bulut almaz (savunma süzgeci)', () => {
  const doc = new CadDocument();
  const r = makeRevision({ rev: '1' });
  let k = 0;
  const items = [
    { kind: 'added', type: 'LWPOLYLINE', layer: REV_LAYER, bbox: [0, 0, 5, 5], a: { e: { type: 'LWPOLYLINE', layer: REV_LAYER, _revId: 'x' } }, b: null },
    { kind: 'added', type: 'LWPOLYLINE', layer: '0', bbox: [10, 10, 15, 15], a: { e: { type: 'LWPOLYLINE', layer: '0', _revId: 'y' } }, b: null },
  ];
  const plan = planRevision(doc, r, { items, rows: false, newId: () => `n${++k}` });
  assert.equal(plan.clouds, 0);
});

test('REVIZYON geri alma: yeni oluşturulan REVİZYON katmanı ve VC_REV_* blokları kaldırılır; yineleme geri koyar', async () => {
  const doc = revProject();
  const { project } = setup(doc);
  const store = memoryStore();
  _setVersionStore(store);
  const m = await saveVersion(store, doc.toNative({ panels: { list: project.list } }), { name: 'Rev 0', docKey: doc.uid || 'x' });
  doc.addEntities('ekle', [{ type: 'CIRCLE', layer: 'E-YENI', center: { x: 30, y: 30, z: 0 }, radius: 2 }]);
  assert.equal(doc.layers.has(REV_LAYER), false);
  assert.equal(doc.blocks.has(REV_ROW_BLOCK), false);
  completeRevision({ rev: '', desc: 'Bir', base: { id: m.id, name: m.name, t: m.t } }, await loadVersion(store, m.id));
  assert.equal(doc.layers.has(REV_LAYER), true);
  assert.equal(doc.blocks.has(REV_ROW_BLOCK), true);
  doc.undo();
  assert.equal(doc.layers.has(REV_LAYER), false);
  assert.equal(doc.blocks.has(REV_ROW_BLOCK), false);
  assert.equal(doc.blocks.has(REV_HEAD_BLOCK), false);
  doc.redo();
  assert.equal(doc.layers.has(REV_LAYER), true);
  assert.equal(doc.blocks.has(REV_ROW_BLOCK), true);
  assert.equal(doc.blocks.has(REV_HEAD_BLOCK), true);
});

test('SEMADENETIM: SEMAURET motor şemasında ERC.BESLEMESIZ yanlış bulgusu yok', () => {
  const md = new CadDocument();
  generate(md, { circuits: [
    { panel: 'MCC-1', no: '1', name: 'Pompa', load: 'motor', pKw: 5.5 },
    { panel: 'MCC-1', no: '2', name: 'Fan', load: 'motor', pKw: 15 },
    { panel: 'MCC-1', no: '3', name: 'Besleme pompası', load: 'motor', pKw: 30, vfd: true },
  ] });
  const f = ercFindings(schemModel(md).sn, ercMatrix(md));
  assert.deepEqual(f.filter((x) => x.code === 'ERC.BESLEMESIZ').map((x) => x.message), []);
});

test('-CIHAZSEC ayrıştırma: ekli olmayan gerilim, şalter, boşluklu birim', () => {
  const a = parseRequirementText('400v 3p 16a');
  assert.equal(a.Uc, undefined);
  assert.equal(a.Ue, 400);
  assert.equal(a.In, 16);
  assert.equal(a.poles, 3);
  const k = parseRequirementText('kontaktör 230v 3p ib=12');
  assert.equal(k.Uc, 230);
  assert.equal(k.Ue, undefined);
  const k2 = parseRequirementText('400v kontaktor 24vdc');
  assert.equal(k2.Uc, 24);
  assert.equal(k2.UcType, 'DC');
  assert.equal(k2.Ue, 400);
  assert.equal(parseRequirementText('şalter 3p 100a 25ka').role, 'protect');
  const s = parseRequirementText('16 A 3P 6 kA');
  assert.equal(s.In, 16);
  assert.equal(s.poles, 3);
  assert.equal(s.Ik_kA, 6);
  const v = parseRequirementText('kontaktör 24 V DC');
  assert.equal(v.Uc, 24);
  assert.equal(v.UcType, 'DC');
});

test('functionQuery: parafudr (SPD) kesme kapasitesi denetimine girmez', () => {
  const r = functionQuery([{ id: 'a', kind: 'SPD', electrical: { poles: 4 } }], { kind: 'SPD', Ik_kA: 10 }, { strict: false });
  assert.deepEqual(r[0].fails, []);
});
