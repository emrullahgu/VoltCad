// Ölçü: gösterilen değer başka özellik değişince değişmez; DIMCONTINUE geri al; DIMCENTER yüksekliği. Beklenenler elden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dimString } from '../src/dim/format.js';
import { rawMeasure } from '../src/dim/measure.js';
import { matchEntity } from '../src/matchprop.js';
import { overrideDimsChanges } from '../src/dimstyle.js';

const val = (e) => dimString(e, rawMeasure(e));
const dims = (c) => c.all('DIMENSION');
const only = (c, k) => { c.ed.sel.clear(); c.ed.sel.add(c.doc.order.filter((id) => c.doc.items.get(id).e.type === 'DIMENSION').at(k)); };
void matchEntity; void overrideDimsChanges;

test('sürekli ve taban ölçü, taban ölçüsünün geçersiz kılmalarını taşır: yazı yüksekliği değişince değer değişmez', () => {
  for (const [cmd, want] of [['DCO', '10'], ['DBA', '20']]) {
    const c = cizim();
    c.go('DLI', '0,0', '100,0', '0,10'); only(c, 0);
    c.go('DOV', 'DIMLFAC', '0.1', ''); assert.equal(val(dims(c)[0]), '10');
    c.go(cmd, '200,0', '', ''); assert.deepEqual(dims(c).map(val), ['10', want]);
    only(c, 1); c.go('DOV', 'DIMTXT', '4', '');
    assert.deepEqual(dims(c).map(val), ['10', want], cmd); assert.equal(dims(c)[1]._dimTxt, 4);
  }
});

test('DIMCONTINUE Geri al, taban değiştirildikten sonra da önceki zincirin ucuna döner', () => {
  const c = cizim();
  c.go('DLI', '0,0', '100,0', '0,10', 'DCO', '200,0', 'S', [0, 5], 'U', '300,0', '', '');
  const X = dims(c).map((e) => [e.subDefinitionPoint1 || e.firstPoint, e.subDefinitionPoint2 || e.secondPoint].map((p) => Math.round(p.x)).sort((a, b) => a - b));
  assert.deepEqual(X, [[0, 100], [100, 300]]);
});

test('DIMCENTER işareti dairenin yüksekliğindedir', () => {
  const c = cizim();
  c.go('C', '0,0', '10'); c.ed.sel.add(c.doc.order[0]); c.go('3DMOVE', '0,0,0', '0,0,100');
  assert.equal(c.last('CIRCLE').center.z, 100);
  c.ed.sel.clear(); c.go('DIMCENTER', [10, 0], '');
  const L = c.all('LINE'); assert.ok(L.length >= 2);
  for (const e of L) assert.deepEqual([e.startPoint.z, e.endPoint.z], [100, 100]);
});
