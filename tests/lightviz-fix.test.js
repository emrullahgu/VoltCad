// Aydınlatma görselleştirme (2d-L6) inceleme düzeltmeleri: düzensiz düzeylerde lejant bantları, "C45-C225" gösterimli
// düzlem çiftleri ve ters girilmiş ölçek sınırları için gerileme testleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeScale, legendTicks, legendEntities, legendSvg, legendBands } from '../src/light/falsecolor.js';
import { parsePairs } from '../src/light/photometry-plot.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test('lejant: düzensiz düzey listesinde bant sınırları işaretlerle çakışır (SOLID ve SVG)', () => {
  const S = makeScale({ min: 0, max: 1000, levels: [100, 200, 500] });
  const bands = legendBands(S);
  assert.equal(bands.length, 4);
  assert.deepEqual(bands.map((b) => [b.t0, b.t1]), [[0, 0.1], [0.1, 0.2], [0.2, 0.5], [0.5, 1]]);
  // DXF lejantı: çubuk 0…10, bant sınırları y = 1, 2, 5 (işaretlerle aynı)
  const ents = legendEntities(S, { height: 10 });
  const solids = ents.filter((e) => e.type === 'SOLID');
  assert.deepEqual(solids.map((e) => [e.corner1.y, e.corner3.y]), [[0, 1], [1, 2], [2, 5], [5, 10]]);
  const tickYs = ents.filter((e) => e.type === 'LINE').map((e) => e.startPoint.y);
  for (const y of [1, 2, 5]) assert.ok(tickYs.some((t) => Math.abs(t - y) < 1e-9), `işaret y=${y}`);
  for (const L of [100, 200, 500]) assert.ok(legendTicks(S).some((t) => Math.abs(t.t - L / 1000) < 1e-9));
  // 100 lx altı bant çubuğun %10'u
  near((solids[0].corner3.y - solids[0].corner1.y) / 10, 0.1);
  // SVG: dört bant, yükseklikleri 0,1 / 0,1 / 0,3 / 0,5 oranında
  const svg = legendSvg(S, { height: 220, font: 11 });
  const hs = [...svg.matchAll(/<rect x="2" y="[\d.]+" width="18" height="([\d.]+)" fill="#/g)].map((m) => +m[1] - 0.4);
  assert.equal(hs.length, 4);
  const bh = 220 - (11 + 8) - 11;
  [0.1, 0.1, 0.3, 0.5].forEach((f, i) => near(hs[i], f * bh, 0.02));
});

test('lejant: aralık dışındaki düzeyler sıfır yükseklikli bant üretmez; eşit kademeler değişmez', () => {
  const S = makeScale({ min: 150, max: 1000, levels: [100, 200, 500, 2000] });
  const bands = legendBands(S);
  assert.ok(bands.every((b) => b.t1 > b.t0));
  near(bands[0].t0, 0); near(bands[bands.length - 1].t1, 1);
  const E = makeScale({ min: 0, max: 100, steps: 4 });
  assert.deepEqual(legendBands(E).map((b) => [b.t0, b.t1]), [[0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1]]);
  assert.equal(legendBands(makeScale({ min: 0, max: 1 }), 48).length, 48);
});

test('parsePairs: "C" önekli gösterim kabul edilir, okunamayan girdi bildirilir', () => {
  assert.deepEqual(parsePairs('C45-C225'), [[45, 225]]);
  assert.deepEqual(parsePairs('c0 – c180; C90/C270'), [[0, 180], [90, 270]]);
  assert.deepEqual(parsePairs('C 45 - C 225'), [[45, 225]]);
  assert.deepEqual(parsePairs('45-225'), [[45, 225]]);
  assert.deepEqual(parsePairs('45-225').ignored, []);
  assert.equal(parsePairs('45-225').fallback, false);
  const bad = parsePairs('abc');
  assert.deepEqual(bad, [[0, 180], [90, 270]]);
  assert.deepEqual(bad.ignored, ['abc']);
  assert.equal(bad.fallback, true);
  const partial = parsePairs('0-180; x-y');
  assert.deepEqual(partial, [[0, 180]]);
  assert.deepEqual(partial.ignored, ['x-y']);
  assert.equal(parsePairs('').fallback, true);
  assert.deepEqual(parsePairs('').ignored, []);
});

test('makeScale: ters girilmiş sınırlar yer değiştirir ve uyarı notu taşır', () => {
  const S = makeScale({ min: 500, max: 100 });
  assert.equal(S.min, 100); assert.equal(S.max, 500);
  assert.match(S.note, /yer değiştirildi/);
  near(S.t(300), 0.5);
  const L = makeScale({ min: 500, max: 100, mode: 'log' });
  assert.equal(L.min, 100); assert.equal(L.max, 500); assert.ok(L.note);
  const Q = makeScale({ min: 200, max: 200 });
  assert.equal(Q.min, 200); assert.equal(Q.max, 201); assert.match(Q.note, /eşit/);
  assert.equal(makeScale({ min: 0, max: 100 }).note, '');
});
