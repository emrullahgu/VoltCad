// rc.8 arazi yüzeyi: verinin kenarı. Ölçü saçılmasından ve ızgara yuvarlamasından doğan ince kenar üçgenleri ne eğim, ne aykırı nokta, ne de
// "arazi verisi dışında" sonucu doğurur. Belge: docs/features/pvterrain.md. Araziler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTin, tinStats, outliers, drape, zAt, groundUnder, volumeBetween, tinToFrame } from '../src/pv/terrain.js';
import { makeCtx, seatTable } from '../src/pv/terrainlayout.js';
import { arrayFrame } from '../src/pv/layout.js';
import { slopeClasses } from '../src/ext/pvterrain.js';
import { terrainTexts } from '../src/pv/yieldreport.js';

const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const rasgele = (s) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const A = (37 * Math.PI) / 180, C = Math.cos(A), S = Math.sin(A), don = (x, y) => [482000 + x * C - y * S, 4420000 + x * S + y * C];
/** 37° dönük, w × w m, 10 m aralıklı nokta ızgarası */
const izgara = (w, f) => { const P = []; for (let y = 0; y <= w; y += 10) for (let x = 0; x <= w; x += 10) P.push(...don(x, y), f(x, y)); return buildTin({ pts: Float64Array.from(P) }, { maxEdge: 50 }); };

test('kenar noktaları birkaç santimetre saçılmış alım: eğim özeti arazinin eğimidir, aykırı nokta yoktur', () => {
  const r = rasgele(5), f = (x, y) => 100 + 0.05 * x + 1.2 * Math.sin(x / 21) + 0.8 * Math.cos(y / 23); // en dik yer %11,3
  for (let k = 0; k < 40; k++) {
    const P = [];
    for (let y = 0; y <= 200; y += 10) for (let x = 0; x <= 200; x += 10) { const X = x + 0.03 * (r() - 0.5), Y = y + 0.03 * (r() - 0.5); P.push(X, Y, f(x, y) + 0.05 * (r() - 0.5)); }
    const T = buildTin({ pts: Float64Array.from(P) }, { maxEdge: 50 }).tin, s = tinStats(T);
    assert.ok(s.max < 13, `en dik %${s.max}`); assert.deepEqual(outliers(T, 8), []); assert.equal(slopeClasses(T).classes.at(-1).n, 0);
    // gerçek aykırı nokta kenara bir sıra içeride yine bulunur
    if (k === 0) { P[3 * (21 + 5) + 2] += 6; assert.ok(outliers(buildTin({ pts: Float64Array.from(P) }, { maxEdge: 50 }).tin, 8).some((o) => o.i === 26)); }
  }
});

test('kırık hatla çizilmiş kenar duvarının eğimi gizlenmez', () => {
  // verinin kenarında 5 cm arayla iki kırık hat, 2 m kot farkı: ölçülmüş duvardır
  const P = [[0, 0, 98], [40, 0, 98], [0, 0.05, 100], [40, 0.05, 100], [0, 30, 100], [40, 30, 100]], T = buildTin({ pts: Float64Array.from(P.flat()), kind: Uint8Array.from([3, 3, 3, 3, 1, 1]), segs: Int32Array.from([0, 1, 2, 3]) }, { maxEdge: 100 }).tin;
  yakin(tinStats(T).max, 4000, 1);
});

test('verinin kenarındaki noktalara çizilmiş hat, sınır ve masa arazinin içindedir', () => {
  const R = izgara(50, (x, y) => 100 + 0.1 * x + 0.4 * Math.sin(y / 7)), T = R.tin, uc = [[0, 0], [50, 0], [50, 50], [0, 50]];
  for (let i = 0; i < 4; i++) {
    const a = uc[i], b = uc[(i + 1) % 4], d = drape(T, [don(...a), don(...b)]);
    let boy = 0; for (let q = 0; q < 5; q++) { const z = [q, q + 1].map((t) => { const [x, y] = [0, 1].map((j) => a[j] + ((b[j] - a[j]) * t) / 5); return 100 + 0.1 * x + 0.4 * Math.sin(y / 7); }); boy += Math.hypot(10, z[1] - z[0]); }
    assert.equal(d.gap, 0, `kenar ${i}`); yakin(d.len, boy, 2e-3, `kenar ${i}`);
    for (const t of [0, 0.13, 0.5, 1]) assert.ok(Number.isFinite(zAt(T, ...don(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))));
  }
  yakin(drape(T, [don(-3, 0), don(50, 0)]).gap, 3, 2e-3); assert.ok(Number.isNaN(zAt(T, ...don(20, -0.01)))); // gerçekten dışarıda olan dışarıdadır
  const v = volumeBetween(T, izgara(50, (x, y) => 101 + 0.1 * x + 0.4 * Math.sin(y / 7)).tin, uc.map((p) => don(...p))); assert.equal(v.uncovered, 0); yakin(v.fill, 2500, 0.05);
  // alt kenarı tam veri kenarında olan masa
  const F = arrayFrame(180, 90 + 37), C2 = makeCtx({ module: { length: 1.7, width: 1.1 }, nCols: 5, nRows: 2, tilt: 25 }, { cMin: 0.5, footF: 0.5, footR: 2.5, legMin: 0.3, legMax: 4 }, { zErr: 0.02, state: true }), gt = tinToFrame(T, F), [u, w] = F.toLocal(don(0, 0));
  for (const x of [3, 14, 25, 36]) assert.ok(seatTable(gt, { u0: u + x, v0: w, cols: 5 }, C2), `${x}`);
  assert.equal(seatTable(gt, { u0: u + 14, v0: w - 0.05, cols: 5 }, C2), null); assert.ok(groundUnder(T, [don(10, -1), don(20, -1), don(20, 2), don(10, 2)], 0, 0).cover < 0.67);
});

test('verim metnindeki eğim ve azimut aralığı masaların gerçek aralığıdır, grup ortalaması değildir', () => {
  const g = (tilt, az, range) => ({ tilt, az, w: 0.5, tables: [0], range }), res = { annual: { Yf: 1400 }, meta: { plane: { tilt: 25, surfAz: 180 } }, terrain: { groups: [g(25.1, 173.3, [[25, 172.9], [25.2, 173.7]]), g(25.7, 193.7, [[25.8, 194.1], [25.6, 193.3]])], own: true, modules: 10, flat: null, carrier: null } };
  assert.equal(terrainTexts(res).plane, 'eğim 25,0–25,8°, azimut 172,9–194,1°, 2 masa');
  for (const q of res.terrain.groups) delete q.range; assert.equal(terrainTexts(res).plane, 'eğim 25,1–25,7°, azimut 173,3–193,7°, 2 masa');
});
