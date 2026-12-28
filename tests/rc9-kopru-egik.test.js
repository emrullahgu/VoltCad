// GES köprü kablosu: şeritten şeride boy planda değil masa boyunca (düz ve arazili yerleşim). Beklenen boylar elle hesaplandı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutArray } from '../src/pv/layout.js';
import { assignStrings } from '../src/pv/cabling.js';
import { layoutTerrain, terrainRoute } from '../src/pv/terrainlayout.js';
import { makeTin } from '../src/pv/terrain.js';
import { slopeRun } from '../src/pv/tableplane.js';

const yakin = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a}, beklenen ${b}`);
const kutu = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
// 2 m × 1 m modül, boşluksuz, 10 × 2 masa, 25°: şeritler masada 2,00 m, planda 2·cos 25° = 1,8126 m aralıklı
const PRM = { module: { length: 2, width: 1, Pmax_W: 500 }, lat: 39, tilt: 25, gapX: 0, gapY: 0, tableGap: 0.2, setback: 0, pitchMode: 'manual', pitch: 5 };
const L25 = layoutArray({ ...PRM, boundary: kutu(10.2, 10) });
const PLAN = { ns: 20, stringsPerMppt: 1, mppts: 2, nInv: 1 };

test('düz yerleşim: aynı masada şerit değişimi 2,00 m, 1,81 m değil', () => {
  const m = L25.modules;
  assert.equal(L25.tables.length, 2);
  yakin(m[10].v - m[0].v, 1.8126155740733, 1e-12);
  yakin(slopeRun(L25, m[0], m[10]), 2); yakin(slopeRun(L25, m[10], m[0]), 2); yakin(slopeRun(L25, m[0], m[9]), 0);
  const kur = (leadReach) => assignStrings(L25, PLAN, { leadReach, slack: 0 }).totals;
  // plandaki 1,81 m'ye yeten 1,9 m erişim gerçekte yetmez: iki string, birer köprü, ikişer konnektör
  const kisa = kur(1.9), uzun = kur(2.05);
  assert.deepEqual([kisa.nJumpers, kisa.connectors, uzun.nJumpers, uzun.connectors], [2, 12, 0, 8]); yakin(kisa.jumper, 4);
});

test('düz yerleşim: sıradan sıraya köprünün yalnız masa üstündeki bölümü eğik ölçülür', () => {
  const m = L25.modules, c = Math.cos(25 * Math.PI / 180);
  // alt şeridin ortasından arka sıranın alt şeridine: plan 5 m; öndeki masada 1 + 2 = 3 m, arkadakinde 1 m eğik; arası 5 − 4·cos 25°
  yakin(slopeRun(L25, m[0], m[20]), 4 + 5 - 4 * c); yakin(slopeRun(L25, m[20], m[0]), 4 + 5 - 4 * c);
  // üst şeritten arka sıranın alt şeridine: 1 + 1 m eğik; plan 5 − 2·cos 25°, masalar arası 5 − 4·cos 25°
  yakin(slopeRun(L25, m[10], m[20]), 2 + 5 - 4 * c);
});

test('çatı düzleminde bütün yüzey eğiktir', () => {
  const L = layoutArray({ ...PRM, mount: 'inplane', tilt: 12, rowGap: 0.3, pitchMode: undefined, boundary: kutu(10.2, 12) }), m = L.modules, n = m.find((q) => q.row === 1 && q.lane === 0);
  assert.equal(L.pitch.mode, 'inplane');
  yakin(slopeRun(L, m[0], m[10]), 2); yakin(slopeRun(L, m[0], n), 4 + 0.3);
});

test('arazi: düz zeminde düz hesapla aynı; yana eğimde masa düzlemindeki boy; sıralar arası kot farkı', () => {
  const zemin = (gx, gy) => makeTin([-50, 80, 80, -50], [-50, -50, 80, 80], [[-50, -50], [80, -50], [80, 80], [-50, 80]].map(([x, y]) => 100 + gx * x + gy * y), [0, 1, 2, 0, 2, 3]);
  for (const [gx, gy] of [[0, 0], [0.1, 0], [-0.1, 0.05]]) {
    const T = zemin(gx, gy), L = layoutTerrain({ ...PRM, boundary: kutu(10.2, 10) }, T, { cont: false }, { zErr: 0, state: true }), rt = terrainRoute(T, L), m = L.modules;
    assert.equal(L.tables.length, 2, `${gx} ${gy}`);
    yakin(rt(m[0], m[10], 'jumper').len, 2); yakin(rt(m[0], m[11], 'jumper').len, 3); yakin(rt(m[1], m[10], 'jumper').len, 3);
    // masa düzlemindeki dik uzaklık, modül ortalarının üç boyutlu uzaklığıdır
    yakin(Math.hypot(...m[10].center3.map((v, i) => v - m[0].center3[i])), 2);
    if (!gx && !gy) yakin(rt(m[0], m[20], 'jumper').len, slopeRun(L25, L25.modules[0], L25.modules[20]));
  }
});

test('ölçülemeyen köprü de masa boyunca sayılır, tamamı bilinmeyen kalır', () => {
  const r = assignStrings(L25, PLAN, { leadReach: 1.9, slack: 0, route: (a, b, kind) => (kind === 'jumper' ? null : { len: 1, gap: 0 }) }).totals;
  assert.equal(r.nJumpers, 2); yakin(r.jumper, 4); assert.ok(r.gap >= 4);
});
