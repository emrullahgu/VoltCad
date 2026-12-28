// rc.8 eğimli arazide GES düzeltmelerinin bağımsız denetimi. Araziler KURGUSALDIR. Belge: docs/features/pvterrain.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTin } from '../src/pv/terrain.js';
import { buildShade } from '../src/pv/terrainshade.js';
import { tablePlane } from '../src/pv/tableplane.js';

test('gölge ızgarası: sık adımlı seride ufuk geçişleri süreyi büyütmez; ardından saatlik seri yine doğrudan hesaplanır', () => {
  const kot = (y) => 100 - 0.2 * y, k = [[-10, -5], [20, -5], [20, 125], [-10, 125]];
  const T = buildTin({ pts: Float64Array.from(k.flatMap(([x, y]) => [x, y, kot(y)])), faces: Int32Array.from([0, 1, 2, 0, 2, 3]), kind: new Uint8Array(4).fill(5) }).tin;
  const tables = Array.from({ length: 10 }, (_, i) => ({ id: i, cols: 4, modules: [0, 1], plane: tablePlane({ u0: 0, v0: 12 * i, z0: kot(12 * i) + 0.6, W: 4, L: 4, beta: 5 }) }));
  const S = buildShade({ tables }, T, { azimuth: 180, beta: 5 }), seri = (n) => { const elevation = Array.from({ length: n }, (_, i) => 10.01 + (2.4 * i) / n); return { elevation, zenith: elevation.map((e) => 90 - e), azimuth: elevation.map(() => 181) }; };
  const sik = seri(41000), kaba = seri(12);
  for (const _ of S.prepare(sik));
  assert.ok(S.nodes <= 4, `${S.nodes} düğüm`); sik.elevation.forEach((e, i) => { if (i % 100 === 0) S.at(e, 181); }); assert.ok(S.nodes <= 4);
  for (const _ of S.prepare(kaba));
  assert.equal(S.nodes, 4 + 12);
  for (const e of kaba.elevation) { const a = S.at(e, 181), b = S.direct(e, 181); assert.deepEqual([a.hill[0], a.fs[0]], [b.hill[0], b.fs[0]]); }
  assert.equal(S.nodes, 4 + 12);
});
