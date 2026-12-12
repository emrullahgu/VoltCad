// IFC4 dışa aktarma inceleme düzeltmeleri: yinelenen devre numarası / pano adı GlobalId çakışması üretmemeli;
// GUC özniteliğinde Türkçe ondalık virgül kabul edilmeli.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixtureDoc, fixtureProject, ins } from './ifcout-fixture.js';
import { collectExport } from '../src/ifc/collect.js';
import { exportIfc } from '../src/ifc/export.js';
import { computeProject } from '../src/panel.js';
import { CadDocument } from '../src/document.js';

const run = (p) => {
  const model = collectExport(fixtureDoc(), { project: p, computeProject, unitMm: 1 });
  const res = exportIfc(model, { seed: 'x', time: 1 });
  return { model, res };
};
const keysUnique = (items) => new Set(items.map((i) => i.key)).size === items.length;

test('aynı numaralı iki devre: dışa aktarma çakışmasız tamamlanır, iki kesici de yazılır, uyarı verilir', () => {
  const p = fixtureProject();
  p.list[0].circuits[1].no = '1';
  const { model, res } = run(p);
  assert.ok(res, 'dışa aktarma sonucu');
  assert.ok(keysUnique(model.items));
  const cb = model.items.filter((i) => i.cls === 'IfcProtectiveDevice' && i.pre === 'CIRCUITBREAKER' && i.p.circuit === 'TP-1/1');
  assert.equal(cb.length, 2);
  assert.ok(model.warnings.some((w) => /1 numaralı birden çok devre/.test(w)));
});

test('aynı adlı iki pano cetveli: ana şalter anahtarları ayrışır, uyarı verilir', () => {
  const p = fixtureProject();
  p.list[1].name = 'TP-1';
  p.list[1].parent = null;
  const { model, res } = run(p);
  assert.ok(res);
  assert.ok(keysUnique(model.items));
  assert.equal(model.items.filter((i) => i.name === 'TP-1 ana şalter').length, 2);
  assert.ok(model.warnings.some((w) => /birden çok pano cetveli/.test(w)));
});

test('aynı adlı iki yerleşimsiz pano: gövdesiz pano anahtarı da ayrışır', () => {
  const p = fixtureProject();
  p.list[0].name = 'TP-X';
  p.list[1].name = 'TP-X';
  p.list[1].parent = null;
  const { model, res } = run(p);
  assert.ok(res);
  assert.ok(keysUnique(model.items));
});

test('GUC ondalık virgül: "1,5" → 1.5 W', () => {
  for (const [g, w] of [['1,5', 1.5], ['1.5', 1.5], [' 36 ', 36], ['', null], ['abc', null]]) {
    const doc = new CadDocument();
    doc.units = 4;
    doc.addEntities('t', [ins('VC_ARMATUR_PANEL', 0, 0, { PANO: 'A', DEVRE: '1', GUC: g })]);
    const m = collectExport(doc, { unitMm: 1 });
    const it = m.items.find((i) => i.cls === 'IfcLightFixture');
    assert.equal(it.p.powerW, w, `GUC="${g}"`);
  }
});
