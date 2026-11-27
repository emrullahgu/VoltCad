import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkZ, transformerZ, shortCircuit, projectShortCircuit, add } from '../src/sc60909.js';

const near = (a, b, t) => Math.abs(a - b) <= t;

test('IEC 60909: şebeke + trafo (1000 kVA, uk %6, Pk 10 kW, S"kQ 500 MVA, c=1,1)', () => {
  const Q = networkZ({ SkQ: 500, Un: 400, c: 1.1 });
  assert.ok(near(Q.Z, 3.52e-4, 1e-9));
  const T = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400, cmax: 1.1 });
  assert.ok(near(T.ZT, 0.0096, 1e-12) && near(T.RT, 0.0016, 1e-12));
  assert.ok(near(T.KT, 0.95 * 1.1 / (1 + 0.6 * Math.sqrt(0.0096 ** 2 - 0.0016 ** 2) / 0.16), 1e-12));
  const sc = shortCircuit(add(Q, T), { Un: 400, c: 1.1 });
  assert.ok(near(sc.Ik3, 25305, 15), String(sc.Ik3)); // elle: ≈ 25,3 kA
  assert.ok(sc.kappa > 1.02 && sc.kappa < 2);
  assert.ok(near(sc.ip, sc.kappa * Math.SQRT2 * sc.Ik3, 1e-6));
});

test('proje zinciri: kablo empedansı akımı düşürür, tali pano < ana pano', () => {
  const list = [{ name: 'ADP', feeder: { L: 20, S: 240, mat: 'Cu' }, x: 0.08 }, { name: 'TP-1', parent: 'ADP', feeder: { L: 40, S: 16, mat: 'Cu' }, x: 0.08 }];
  const m = projectShortCircuit({ SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 }, list);
  const bus = m.source.bus.Ik3, a = m.get('ADP').sc.Ik3, t = m.get('TP-1').sc.Ik3;
  assert.ok(bus > a && a > t, `${bus} ${a} ${t}`);
  // TP-1 empedansı = ADP + 40/(56·16) + j0,08·0,04
  assert.ok(near(m.get('TP-1').Z.R - m.get('ADP').Z.R, 40 / (56 * 16), 1e-12));
  assert.equal(projectShortCircuit({ Sr: 0 }, list), null);
});
