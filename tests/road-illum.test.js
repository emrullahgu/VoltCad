// EN 13201-3 aydınlık düzeyi (src/road/en13201-3-illum.js) testleri: Eh / Esc / Ehs bağıntıları, ızgara kuralı,
// sınıf değerleri, aşırı aydınlatma bayrağı, yol modeli üzerinden değerlendirme. Fotometri sentetiktir (izotrop);
// beklenen değerler elle türetilmiştir (bkz. docs/features/road-illum.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  longitudinalCount, transverseCount, stripGrid, areaGrid, measureValues, valueStats, classValues, overLighting,
  evaluateIllum, evaluateRoadIllum, familyMeasures, ILLUM_SCHEMA, OBSERVER_HEIGHT, RULES_EDITION,
} from '../src/road/en13201-3-illum.js';
import { prepareScene } from '../src/light/illum.js';
import { defaultRoad, layoutRoad } from '../src/road/model.js';
import { normalizeClassRules, DEFAULT_CLASS_RULES_JSON, DEFAULT_CLASS_RULES } from '../src/road/classes.js';

const rel = (a, b, tol = 0.005, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg} beklenen ${b}, bulunan ${a}`);
const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const TYPES = [{ id: 'T', ph: isoPh(1000) }];
const one = (x, y, z, I = 1000) => prepareScene([{ x, y, z, typeId: 'T' }], [{ id: 'T', ph: isoPh(I) }]);

/** Sınırları dolu kural tablosu (test için uydurma sayılar; standart değeri DEĞİLDİR) */
function testRules() {
  const j = JSON.parse(JSON.stringify(DEFAULT_CLASS_RULES_JSON));
  const fam = j.baskilar['2015'].aileler;
  fam.C.siniflar.C3 = { E_ort: 10, Uo: 0.4 };
  fam.P.siniflar.P2 = { E_ort: 10, E_min: 2, Ev_min: 3, Esc_min: 2 };
  fam.HS.siniflar.HS2 = { Ehs_ort: 5, Uo: 0.15 };
  fam.SC.siniflar.SC3 = { Esc_min: 2 };
  fam.EV.siniflar.EV4 = { Ev_min: 5 };
  j.dogrulandi = true;
  return normalizeClassRules(j);
}

// ---------------------------------------------------------------- bağıntılar

test('izotrop armatür altında Eh = I/H²', () => {
  for (const H of [6, 8, 10, 12.5]) {
    const m = measureValues(one(0, 0, H), [{ x: 0, y: 0 }], 'Eh');
    rel(m.byDir[0].values[0], 1000 / (H * H), 1e-9, `H=${H}`);
  }
});

test('Esc = I·sinε·(1+cosα)/(πd²) ve Ehs = I·(1+cosε)/(4d²), %0,5 içinde', () => {
  const L = { x: 3, y: 4, z: 10 };
  const scene = one(L.x, L.y, L.z);
  const P = { x: 15, y: -2 };
  // Esc 1,5 m yükseklikte
  const vx = L.x - P.x, vy = L.y - P.y, vz = L.z - OBSERVER_HEIGHT;
  const d = Math.hypot(vx, vy, vz), sinE = Math.hypot(vx, vy) / d;
  for (const az of [0, 180, 90]) {
    const f = [Math.cos(az * Math.PI / 180), Math.sin(az * Math.PI / 180)];
    const cosA = (vx * f[0] + vy * f[1]) / Math.hypot(vx, vy);
    const exp = (1000 * sinE * (1 + cosA)) / (Math.PI * d * d);
    const m = measureValues(scene, [P], 'Esc', { directions: [az] });
    assert.equal(m.z, OBSERVER_HEIGHT);
    rel(m.byDir[0].values[0], exp, 0.005, `Esc az=${az}`);
  }
  // Ehs yol yüzeyinde
  const ux = L.x - P.x, uy = L.y - P.y, uz = L.z;
  const e = Math.hypot(ux, uy, uz);
  const expHs = (1000 * (1 + uz / e)) / (4 * e * e);
  const mh = measureValues(scene, [P], 'Ehs');
  assert.equal(mh.z, 0);
  rel(mh.byDir[0].values[0], expHs, 0.005, 'Ehs');
});

test('Ev düşey düzlem: ışığa bakan yüz I·cosθ/d², arkası 0', () => {
  const scene = one(0, 0, 10);
  const P = { x: 10, y: 0 };
  const vx = -10, vz = 10 - OBSERVER_HEIGHT, d = Math.hypot(vx, vz);
  const m = measureValues(scene, [P], 'Ev', { directions: [180, 0] });
  rel(m.byDir[0].values[0], (1000 * (10 / d)) / (d * d), 1e-9, 'Ev 180°');
  assert.equal(m.byDir[1].values[0], 0);
});

// ---------------------------------------------------------------- ızgara

test('enine nokta sayısı: 3,5 m → 3, 7 m → 5; en az 3', () => {
  assert.equal(transverseCount(3.5), 3);
  assert.equal(transverseCount(7), 5);
  assert.equal(transverseCount(1), 3);
  assert.equal(transverseCount(4.5), 3);
  assert.equal(transverseCount(4.6), 4);
  assert.throws(() => transverseCount(0));
});

test('boyuna nokta sayısı: S ≤ 30 → 10; S > 30 → D ≤ 3 m', () => {
  assert.equal(longitudinalCount(25), 10);
  assert.equal(longitudinalCount(30), 10);
  assert.equal(longitudinalCount(36), 12);
  assert.equal(longitudinalCount(40), 14);
  assert.throws(() => longitudinalCount(-1));
});

test('şerit ızgarası: ilk nokta D/2 ve d/2, aralıklar düzgün', () => {
  const g = stripGrid({ x0: 5, x1: 40, y0: 2, y1: 9 });
  assert.equal(g.N, 12); assert.equal(g.n, 5);
  assert.equal(g.points.length, 60);
  rel(g.points[0].x, 5 + 35 / 24, 1e-12); rel(g.points[0].y, 2 + 0.7, 1e-12);
  const last = g.points[g.points.length - 1];
  rel(last.x, 40 - 35 / 24, 1e-12); rel(last.y, 9 - 0.7, 1e-12);
});

test('düzensiz alan ızgarası: çokgen dışı noktalar atılır, aralık ≤ maxSpacing', () => {
  // 10×10 kare, içinde 4×4 delik
  const outer = [0, 0, 10, 0, 10, 10, 0, 10];
  const hole = [3, 3, 7, 3, 7, 7, 3, 7];
  const g = areaGrid([outer, hole], { maxSpacing: 1 });
  assert.equal(g.nx, 10); assert.equal(g.ny, 10);
  assert.equal(g.points.length, 100 - 16);
  assert.ok(g.points.every((p) => !(p.x > 3 && p.x < 7 && p.y > 3 && p.y < 7)));
  assert.throws(() => areaGrid([[0, 0, 1, 1]]));
});

// ---------------------------------------------------------------- değerler ve denetim

test('valueStats ve classValues: Uo = min/ort, Esc_min yönler arası en küçük', () => {
  const s = valueStats([2, 4, 6]);
  assert.equal(s.min, 2); assert.equal(s.avg, 4); assert.equal(s.Uo, 0.5);
  const m = {
    Eh: { byDir: [{ az: null, stats: valueStats([5, 10, 15]) }] },
    Esc: { byDir: [{ az: 0, stats: valueStats([3, 4]) }, { az: 180, stats: valueStats([1, 9]) }] },
  };
  const v = classValues('P', m);
  assert.equal(v.E_ort, 10); assert.equal(v.E_min, 5); assert.equal(v.Uo, 0.5); assert.equal(v.Esc_min, 1);
  assert.deepEqual(familyMeasures('P', { yuzTanima: true }), ['Eh', 'Ev', 'Esc']);
  assert.deepEqual(familyMeasures('HS'), ['Ehs']);
  assert.equal(familyMeasures('M'), null);
});

test('Ē > 1,5× sınıf değeri ise aşırı aydınlatma bayrağı kalkar', () => {
  const R = testRules();
  assert.equal(overLighting(R, 'C3', { E_ort: 15 }).flag, false);
  assert.equal(overLighting(R, 'C3', { E_ort: 15.01 }).flag, true);
  assert.equal(overLighting(R, 'P2', { E_ort: 20 }).flag, true);
  assert.equal(overLighting(R, 'HS2', { Ehs_ort: 7 }).flag, false);
  assert.equal(overLighting(R, 'SC3', { Esc_min: 100 }).flag, null);
  // sınır girilmemiş şablon: karar yok
  assert.equal(overLighting(DEFAULT_CLASS_RULES, 'C3', { E_ort: 100 }).flag, null);
  // çarpan değiştirilebilir
  assert.equal(overLighting(R, 'C3', { E_ort: 13 }, { factor: 1.2 }).flag, true);
});

test('evaluateIllum: tek armatür, C sınıfı, bayrak ve denetim', () => {
  const R = testRules();
  const scene = one(5, 1.75, 4, 1000); // alçak, parlak → Ē yüksek
  const r = evaluateIllum(scene, { x0: 0, x1: 10, y0: 0, y1: 3.5 }, { cls: 'C3', rules: R });
  assert.equal(r.schema, ILLUM_SCHEMA);
  assert.equal(r.edition, '2015'); assert.equal(r.rulesEdition, '2015');
  assert.equal(r.grid.count, 30); assert.equal(r.grid.N, 10); assert.equal(r.grid.n, 3);
  assert.ok(r.values.E_ort > 15, `Ē=${r.values.E_ort}`);
  assert.equal(r.overLighting.flag, true);
  assert.ok(r.warnings.some((w) => w.includes('Aşırı aydınlatma')));
  assert.equal(r.check.ok, r.values.Uo >= 0.4);
  assert.equal(r.measures.Eh.byDir[0].values, undefined); // keepValues yoksa ham değerler taşınmaz
});

test('evaluateIllum: geçersiz sınıf / aile / baskı reddedilir, prEN2026 uyarısı', () => {
  const scene = one(0, 0, 10);
  const F = { x0: 0, x1: 10, y0: 0, y1: 3.5 };
  assert.throws(() => evaluateIllum(scene, F, { cls: 'X9' }));
  assert.throws(() => evaluateIllum(scene, F, { cls: 'M3' }));
  assert.throws(() => evaluateIllum(scene, F, { cls: 'C3', edition: '2099' }));
  assert.throws(() => evaluateIllum(scene, {}, { cls: 'C3' }));
  const r = evaluateIllum(scene, F, { cls: 'C3', edition: 'prEN2026' });
  assert.equal(r.rulesEdition, RULES_EDITION.prEN2026);
  assert.equal(r.ok, null); // sınırlar boş şablon
  assert.ok(r.warnings.some((w) => w.includes('prEN 13201-3:2026')));
});

test('evaluateIllum: SC, EV, HS, P (yüz tanıma) aileleri ve nokta listesi', () => {
  const R = testRules();
  const scene = one(0, 0, 6, 2000);
  const pts = [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: -3, y: 2 }];
  const sc = evaluateIllum(scene, { points: pts }, { cls: 'SC3', rules: R });
  assert.deepEqual(Object.keys(sc.measures), ['Esc']);
  assert.equal(sc.measures.Esc.byDir.length, 2);
  assert.equal(sc.values.Esc_min, Math.min(...sc.measures.Esc.byDir.map((d) => d.stats.min)));
  const ev = evaluateIllum(scene, { points: pts }, { cls: 'EV4', rules: R, directions: [0, 90, 180, 270] });
  assert.equal(ev.measures.Ev.byDir.length, 4);
  const hs = evaluateIllum(scene, { points: pts }, { cls: 'HS2', rules: R });
  rel(hs.values.Uo, hs.values.Ehs_min / hs.values.Ehs_ort, 1e-12);
  const p = evaluateIllum(scene, { points: pts }, { cls: 'P2', rules: R, yuzTanima: true });
  assert.deepEqual(Object.keys(p.measures), ['Eh', 'Ev', 'Esc']);
  assert.ok(p.check.rows.some((row) => row.key === 'Ev_min'));
  const p0 = evaluateIllum(scene, { points: pts }, { cls: 'P2', rules: R });
  assert.ok(!p0.check.rows.some((row) => row.key === 'Ev_min'));
});

// ---------------------------------------------------------------- yol modeli

test('evaluateRoadIllum: 7 m taşıt yolu, S = 35 m → 12 × 5 nokta; simetrik düzende Eh simetrisi', () => {
  const road = { ...defaultRoad(), arrangement: { type: 'opposite' }, geometry: { H: 10, overhang: 0, tilt: 0, spacing: 35, x0: 0 } };
  const r = evaluateRoadIllum(road, TYPES, { cls: 'C3', keepValues: true });
  assert.equal(r.fields.length, 1);
  const f = r.fields[0];
  assert.equal(f.grid.N, 12); assert.equal(f.grid.n, 5);
  const v = f.measures.Eh.byDir[0].values;
  // nokta (i, j) ile (i, n−1−j) karşılıklı düzende eşit
  for (let i = 0; i < 12; i++) for (let j = 0; j < 5; j++) rel(v[i * 5 + j], v[i * 5 + (4 - j)], 1e-9);
  assert.equal(r.ok, null); // şablon sınırları boş
});

test('evaluateRoadIllum: bakım faktörü değerleri ölçekler; şerit seçimi', () => {
  const road = { ...defaultRoad(), profile: [{ kind: 'footway', width: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'footway', width: 3 }] };
  const a = evaluateRoadIllum(road, TYPES, { cls: 'P2', MF: 1 });
  const b = evaluateRoadIllum(road, TYPES, { cls: 'P2', MF: 0.8 });
  rel(b.fields[0].values.E_ort, 0.8 * a.fields[0].values.E_ort, 1e-9);
  const fw = evaluateRoadIllum(road, TYPES, { cls: 'P2', strips: 'footway' });
  assert.deepEqual(fw.fields.map((f) => f.strip), [0, 2]);
  assert.equal(fw.fields[0].grid.n, 3); assert.equal(fw.fields[1].grid.n, 3);
  const all = evaluateRoadIllum(layoutRoad(road), TYPES, { cls: 'P2', strips: 'all' });
  assert.equal(all.fields.length, 3);
  assert.throws(() => evaluateRoadIllum(road, TYPES, { cls: 'P2', strips: 'median' }));
  assert.throws(() => evaluateRoadIllum(road, TYPES, { cls: 'P2', MF: 1.5 }));
});

test('evaluateRoadIllum: sınırlar doluyken genel sonuç alanların birleşimi', () => {
  const R = testRules();
  const road = { ...defaultRoad(), geometry: { H: 8, overhang: 1, tilt: 0, spacing: 30, x0: 0 } };
  const r = evaluateRoadIllum(road, [{ id: 'T', ph: isoPh(3000) }], { cls: 'C3', rules: R });
  const f = r.fields[0];
  const expect = f.values.E_ort >= 10 && f.values.Uo >= 0.4;
  assert.equal(r.ok, expect);
  assert.ok(!r.warnings.some((w) => w.includes('doğrulanmamış (src/rules/en13201-2.json “dogrulandi”')));
});
