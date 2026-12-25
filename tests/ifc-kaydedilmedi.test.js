// IFC modeli çizimle saklanır: yüklenince çizim kaydedilmemiş sayılır (kapatırken sorulur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur } from './_bosdeger.js';
import { CadDocument } from '../src/document.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { loadIfc } from '../src/ext/ifc.js';

test('IFC modeli yüklenince (kesit alınmasa da) çizim kaydedilmemiş sayılır; yeniden bağlamada da', async () => {
  const doc = new CadDocument(), H = kur({ doc });
  doc.dirty = false;
  const bayt = () => new TextEncoder().encode(sampleIfc({ schema: 'IFC4', unit: 'm' }).text);
  const m = await loadIfc('a.ifc', bayt(), { H });
  assert.equal(doc.dirty, true); assert.equal(doc.toNative({}).docExt.ifc.models.length, 1);
  doc.dirty = false; await loadIfc('a.ifc', bayt(), { H, reuse: m }); assert.equal(doc.dirty, true);
});
