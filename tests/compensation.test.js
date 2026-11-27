import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requiredQc, stepPlan, resonance, detuned } from '../src/compensation.js';
const near = (a, b, t) => Math.abs(a - b) <= t;

test('kompanzasyon: Qc, kademe, rezonans, filtreli kademe', () => {
  assert.ok(near(requiredQc(100, 0.75, 0.95), 100 * (Math.tan(Math.acos(0.75)) - Math.tan(Math.acos(0.95))), 1e-12));
  const pl = stepPlan(150, '1:2:2', 5, 2.5); // Σ = 9 → 16,67 → 17,5
  assert.equal(pl.unit, 17.5); assert.deepEqual(pl.steps, [17.5, 35, 35, 35, 35]);
  // 1000 kVA, uk %6 → Sk ≈ 16,67 MVA; 300 kVAr → h_r = √(16667/300) ≈ 7,45 → 7. harmoniğe yakın
  const r = resonance(1000 / 0.06 / 1000, 300);
  assert.ok(near(r.hr, Math.sqrt(16666.67 / 300), 1e-3)); assert.deepEqual(r.near, [7]);
  const d = detuned({ p: 7, Un: 400, Qr: 50, Ur: 440 });
  assert.ok(near(d.fr, 50 / Math.sqrt(0.07), 1e-9)); // ≈ 189 Hz
  assert.ok(near(d.Uc, 400 / 0.93, 1e-9)); // ≈ 430 V ≤ 440 V
  assert.ok(d.ok);
  assert.ok(near(d.Q, 50 * (400 / 440) ** 2 / 0.93, 1e-9)); // ≈ 44,4 kVAr
});
