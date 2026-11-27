import { test } from 'node:test';
import assert from 'node:assert';
import { lumenCalc } from '../src/lighting.js';

test('lümen yöntemi: 10x6 m ofis, 500 lx', () => {
  // 60 m², Φ=4000 lm, UF=0.6, MF=0.8 -> N = 500*60/(4000*0.48) = 15.625 -> 16
  const r = lumenCalc({ ring: [0, 0, 10000, 0, 10000, 6000, 0, 6000], toM: 0.001, H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8 });
  assert.ok(Math.abs(r.A - 60) < 1e-9);
  assert.ok(Math.abs(r.Nreq - 15.625) < 1e-9);
  assert.equal(r.N, 16);
  assert.ok(r.n >= 16 && r.Eavg >= 500);
  assert.ok(Math.abs(r.k - (10 * 6) / (2.15 * 16)) < 1e-9);
  assert.ok(r.points.every(([x, y]) => x > 0 && x < 10000 && y > 0 && y < 6000));
});

test('L biçimli oda: noktalar oda içinde', () => {
  const ring = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
  const r = lumenCalc({ ring, toM: 1, H: 3, wp: 0.85, E: 300, phi: 3000, P: 30, UF: 0.6, MF: 0.8 });
  assert.ok(Math.abs(r.A - 64) < 1e-9);
  assert.ok(r.n >= r.N);
  assert.ok(r.points.every(([x, y]) => !(x > 4 && y > 4)));
});

test('ızgara: gereğinden fazla armatür koymaz', async () => {
  const { lumenCalc } = await import('../src/lighting.js');
  const r = lumenCalc({ ring: [0, 0, 10000, 0, 10000, 6000, 0, 6000], toM: 0.001, H: 3, wp: 0.85, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8 });
  assert.equal(r.n, 16); // 4x4, aralık 2,5 x 1,5 m (oran 1,667)
  assert.ok(Math.max(r.sxm / r.sym, r.sym / r.sxm) <= 1.67 + 1e-9);
});
