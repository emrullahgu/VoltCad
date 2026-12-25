import { test } from 'node:test';
import assert from 'node:assert/strict';
import { izTable, tempFactor, groupFactor, minSectionForIn, loopCheck, insulationOf } from '../src/ampacity.js';
import { examplePanel, computePanel, sizeCircuits } from '../src/panel.js';

test('IEC 60364-5-52 tablo değerleri', () => {
  assert.equal(izTable(2.5, { ins: 'PVC', method: 'C', loaded: 2 }), 27);
  assert.equal(izTable(1.5, { ins: 'PVC', method: 'C', loaded: 3 }), 17.5);
  assert.equal(izTable(16, { ins: 'XLPE', method: 'C', loaded: 3 }), 96);
  assert.equal(izTable(7, {}), null);
  assert.equal(insulationOf('N2XH 5x16'), 'XLPE');
  assert.equal(insulationOf('NYM 3x2,5'), 'PVC');
});
test('düzeltme katsayıları', () => {
  assert.equal(tempFactor('PVC', 40), 0.87);
  assert.equal(tempFactor('PVC', 33), 0.94); // bir üst sıcaklık (güvenli taraf)
  assert.equal(groupFactor(3), 0.7);
  assert.equal(groupFactor(10), 0.45);
  assert.equal(groupFactor(12, 'layer'), 0.7);
});
test('In ≤ Iz\' için en küçük kesit', () => {
  assert.equal(minSectionForIn(32, { ins: 'PVC', method: 'C', loaded: 3 }), 4);
  assert.equal(minSectionForIn(32, { ins: 'PVC', method: 'C', loaded: 3, group: 3 }), 10); // 6: 41·0,7=28,7 < 32
});
test('TN otomatik kesme', () => {
  const r = loopCheck({ Ze: 0.3, L: 30, S: 2.5, curve: 'B', In: 16 });
  assert.ok(Math.abs(r.Zs - 0.8143) < 1e-3);
  assert.equal(r.Ia, 80);
  assert.ok(r.ok);
  assert.ok(Math.abs(r.Lmax - 150.2) < 0.1);
});
test('pano: Iz kontrolü ve kesit boyutlandırma', () => {
  const pn = examplePanel();
  let res = computePanel(pn);
  assert.ok(res.rows.every((r) => r.okIz));
  pn.circuits[1].In = 32; // 2,5 mm² NYM (C, 2 yüklü: 27 A) yetersiz
  res = computePanel(pn);
  assert.equal(res.rows[1].okIz, false);
  assert.equal(res.rows[1].Sin, 4);
  const ch = sizeCircuits(pn);
  assert.deepEqual(ch.find((c) => c.no === '2'), { no: '2', from: 2.5, to: 4 });
  assert.equal(pn.circuits[1].cable, 'NYM 3x4');
  assert.ok(computePanel(pn).rows[1].okIz);
});
