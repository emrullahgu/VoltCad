// Motor kalkışı inceleme düzeltmeleri (Dalga 2e-5): sekme motor kuralı, yakınsamayan durum, SS momenti, cos φ kabulü.
// Tüm veriler KURGUSALDIR (gerçek motor / üretici verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMotorStart } from '../src/net/motorstart.js';
import { buildNetModel } from '../src/net/model.js';
import { newPanel } from '../src/panel.js';
import { motorRows } from '../src/ext/motorstart.js';

const near = (a, b, rel = 1e-6) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-12);
function model(circuits, source = { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 }) {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = circuits;
  const project = { list: [p], source };
  return buildNetModel({ project });
}
const pump = { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.3, L: 60, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50 };

test('sekme motor satırları hesapla aynı kuralı kullanır (kindOf): asansör dahil, aydınlatma hariç', () => {
  const M = model([
    pump,
    { no: '200', desc: 'Asansör', phase: '3F', P: 11, L: 40, cable: 'NYY 4x4', S: 4, curve: 'D', In: 25 },
    { no: '201', desc: 'Aspiratör', phase: '3F', P: 4, L: 30, cable: 'NYY 4x2,5', S: 2.5, curve: 'D', In: 16 },
    { no: '202', desc: 'Fan coil aydınlatma', phase: 'L1', P: 1, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ]);
  const R = runMotorStart({ M });
  const calc = R.motors.map((m) => m.key).sort();
  const tab = motorRows(M).map((r) => r.key).sort();
  assert.ok(calc.includes('ADP/200') && calc.includes('ADP/201'));
  assert.ok(!tab.includes('ADP/202'));
  assert.deepEqual(tab, calc);
});

test('yakınsamayan durum: çökme / gerilim null, en kötü bara seçilmez, yalnız MS.YAKINSAMA', () => {
  const M = model([
    { no: '1', desc: 'Büyük motor', kind: 'motor', phase: '3F', P: 2000, eta: 0.95, cos: 0.88, kst: 7, cosst: 0.3, L: 500, cable: 'NYY 4x1,5', S: 1.5, curve: 'D', In: 4000 },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ]);
  const R = runMotorStart({ M });
  const c = R.cases.find((x) => x.key === 'ADP/1');
  assert.equal(c.converged, false);
  assert.equal(c.ok, false);
  for (const m of c.motorsAt) { assert.equal(m.dip, null); assert.equal(m.Ust, null); assert.equal(m.I, null); assert.equal(m.torque, null); }
  for (const b of c.buses) { assert.equal(b.dip, null); assert.equal(b.Ust, null); }
  assert.equal(c.worstBus, null);
  assert.deepEqual(c.others, []);
  assert.ok(R.issues.some((i) => i.code === 'msNotConverged'));
  assert.ok(!R.issues.some((i) => /Dip$/.test(i.code)));
});

test('SS kalkış momenti: Tst/Tn = tLR·(k·In/I_LR)² — (U/Un)² ile ikinci kez çarpılmaz; DOL değişmez', () => {
  const M = model([
    { ...pump, start: 'SS', startLim: 3, tlr: 2.2, L: 150 },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 11, eta: 0.9, cos: 0.85, kst: 7, cosst: 0.35, L: 150, cable: 'NYY 4x4', S: 4, curve: 'D', In: 25, tlr: 2.2 },
  ]);
  const R = runMotorStart({ M });
  const ss = R.cases.find((c) => c.key === 'ADP/1').motorsAt[0];
  assert.ok(ss.Ust < 100);
  assert.ok(near(ss.torque, 2.2 * (3 / 7) ** 2), `${ss.torque}`);
  const dol = R.cases.find((c) => c.key === 'ADP/2').motorsAt[0];
  assert.ok(near(dol.torque, 2.2 * (dol.Ust / 100) ** 2));
});

test('cos φ girilmemiş motor: 0,85 kabul edilir ve kabul bulgusunda belirtilir (yük akışının 0,9 varsayılanı taşınmaz)', () => {
  const M = model([{ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, L: 60, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50 }]);
  const R = runMotorStart({ M });
  const m = R.motors[0];
  assert.equal(m.md.cos, 0.85);
  assert.ok(m.md.assumed.includes('cos φ = 0,85'));
  assert.ok(R.issues.some((i) => i.code === 'msAssumed' && /cos φ = 0,85/.test(i.text)));
  // girilmiş cos korunur
  const R2 = runMotorStart({ M: model([{ ...pump, cos: 0.8 }]) });
  assert.equal(R2.motors[0].md.cos, 0.8);
  assert.ok(!R2.motors[0].md.assumed.some((x) => /^cos φ =/.test(x)));
});
