// Çapraz inceleme: SARTNAME "Rapor kitabına ekle", seçim yapılmamış projede varsayılan raporları kitaptan düşürmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setHost } from '../src/ext-api.js';
import { setSpecForms, SPEC_FORMS, addToReports } from '../src/ext/budget.js';
import { state, selectedForms } from '../src/ext/reports.js';

test('rapor kitabına şartname eklemek varsayılan raporları kitapta bırakır; elle yapılmış seçim korunur', () => {
  const D = new URL('../forms/sartname/', import.meta.url);
  setSpecForms(Object.fromEntries(fs.readdirSync(D).filter((f) => f.endsWith('.vform')).map((f) => [f, fs.readFileSync(new URL(f, D), 'utf8')])));
  const form = SPEC_FORMS.get('teknik-sartname').form;
  const kur = (o) => { const project = { ext: { reports: { selected: [], revisions: [], forms: { diger: { ...JSON.parse(JSON.stringify(form)), id: 'diger' } }, ...o } } }; setHost({ project: () => project, saveProject() {} }); return () => selectedForms().map((f) => f.id); };
  let sec = kur({});
  assert.deepEqual(sec(), ['diger']);
  addToReports('teknik-sartname');
  assert.deepEqual(sec(), ['diger', 'teknik-sartname']);
  sec = kur({ picked: true });
  assert.deepEqual(sec(), []);
  addToReports('teknik-sartname');
  assert.deepEqual(sec(), ['teknik-sartname']); assert.equal(state().picked, true);
  setHost(null);
});
