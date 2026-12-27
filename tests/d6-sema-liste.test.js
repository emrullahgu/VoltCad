// Tek hat şemasının sembolleri malzeme listesinde / maliyette; IFC'de 125 A üstü ana şalterin adı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { costQuantities, computeCost, costCsv, defaultState, normalizeState } from '../src/boqcost.js';
import { costSheets, costDocument } from '../src/costreport.js';
import { DocxDoc } from '../src/docx.js';
import { SOURCES, normalizeForm } from '../src/reports.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { exportIfc } from '../src/ifc/export.js';
import { collectExport } from '../src/ifc/collect.js';
import { newPanel, examplePanel, computeProject, panelEntities } from '../src/panel.js';

const row = (o) => ({ no: '1', desc: 'D', kind: 'priz', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'C', In: 16, ...o });
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 25, circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);

const FORM = JSON.parse(readFileSync(new URL('../forms/malzeme-listesi.vform', import.meta.url), 'utf8'));
const REC = { id: 'k-mcb', kind: 'MCB', description: 'Katalog MCB', commercial: {} };
const bom = (doc, list, options = {}) => SOURCES.bom.rows({ doc, project: { list }, data: {}, catalog: (id) => (id === REC.id ? REC : null) }, normalizeForm({ ...FORM, options: { ...FORM.options, ...options } }).form);

test('malzeme listesi: tek hat şeması sembolü katalogdaki pano cihazını yinelemez, kaydı olmayan cihaz kaybolmaz', () => {
  const p = examplePanel(); p.name = 'ADP'; p.mainCatalogId = REC.id;
  for (const c of p.circuits) { c.catalogId = REC.id; if (c.rcd) c.rcdCatalogId = REC.id; }
  const doc = new CadDocument(); doc.addEntities('şema', panelEntities(doc, p, [0, 0], 2.5, [p], null).entities);
  const yok = (l) => l.filter((r) => /katalog kaydı yok/.test(r.description));
  assert.deepEqual(yok(bom(doc, [p])), []);
  assert.equal(bom(doc, [p]).find((r) => r.catalogId === REC.id).qty, 1 + p.circuits.length);
  // 1. ve 2. devrenin kaydı silinir: iki MCB, adlarıyla
  delete p.circuits[0].catalogId; delete p.circuits[1].catalogId;
  const y = yok(bom(doc, [p])); assert.equal(y.length, 1); assert.equal(y[0].qty, 2); assert.deepEqual(y[0].tagList, [`ADP/${p.circuits[0].no}`, `ADP/${p.circuits[1].no}`]);
  // plandaki gerçek sembol eklenir
  ensureSymbolBlock(doc, 'VC_MCB');
  doc.addEntities('x', [{ type: 'INSERT', layer: 'E-SALT', colorIndex: 256, name: 'VC_MCB', insertionPoint: { x: -500, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.equal(yok(bom(doc, [p]))[0].qty, 3);
  // cetveli olmayan projede şema sembolleri tek kaynaktır
  assert.ok(yok(bom(doc, [])).reduce((a, r) => a + r.qty, 0) > 3);
});

test('MALIYET çıktıları: sayılmayan şema sembolleri notu CSV, XLSX, PDF ve Word\'de', async () => {
  const p = examplePanel(); p.name = 'ADP';
  const doc = new CadDocument(); doc.addEntities('şema', panelEntities(doc, p, [0, 0], 2.5, [p], null).entities);
  const q = costQuantities([p], doc), st = normalizeState(defaultState()), cost = computeCost(q.rows, st, q), re = /semboller malzeme sayılmadı: \d+ adet/;
  assert.match(costCsv(cost), re);
  assert.ok(costSheets(cost, st)[0].rows.flat().some((c) => re.test(c?.v ?? '')));
  assert.match(strFromU8(unzipSync(await costDocument(cost, st, { Doc: DocxDoc }))['word/document.xml']).replace(/<[^>]+>/g, ''), re);
  const paras = []; // PDF ve Word aynı çizim çağrılarını kullanır
  await costDocument(cost, st, { Doc: class { constructor() { return new Proxy(this, { get: (o, k) => (k === 'then' ? undefined : (...a) => { if (k === 'para') paras.push(a[0]); return new Uint8Array(1); }) }); } } });
  assert.ok(paras.some((x) => re.test(x)));
});

test('IFC: 125 A üstü ana şalter her yolda MCCB adıyla yazılır', () => {
  for (const o of [{ mainIn: 250 }, { mainIn: '', ks: 1 }]) {
    const p = pano({ mainKind: 'MCB', mainCurve: 'C', ...o }, row({ P: 120, In: 0, S: 95 }));
    const s = exportIfc(collectExport(new CadDocument(), { project: { list: [p] }, computeProject }));
    const x = s.text;
    assert.match(x, /MCCB \d+ A/); assert.doesNotMatch(x, /\bC ?(200|250) ?A/);
  }
});
