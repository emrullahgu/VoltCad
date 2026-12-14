// Yol modeli (src/road/model.js) testleri: en kesit, düzenler, çoğaltma, C/γ dönüşümü, doğrulama.
// Beklenen değerler elle türetilmiştir (bkz. docs/features/road-model.md); fotometri sentetiktir (izotrop).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultRoad, normalizeRoad, validateRoad, crossSection, stripAt, arrangementRows, layoutRoad, replicateIndices, toInstances,
  prepareRoadScene, anglesTo, aimPoint, poleGeometry, roadSummary, ROAD_SCHEMA, EDITIONS, ARRANGEMENTS, ARRANGEMENT_LABELS, DEFAULT_REPLICATE,
  LIMITS, autoReplicate,
} from '../src/road/model.js';
import { illuminanceAt } from '../src/light/illum.js';

const TOL = 1e-9;
const near = (a, b, tol = TOL, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const D2R = Math.PI / 180;
const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const TYPES = [{ id: 'T', ph: isoPh(1000) }];
const road = (o = {}) => ({ ...defaultRoad(), ...o, geometry: { ...defaultRoad().geometry, ...(o.geometry || {}) } });
const byRow = (L, id) => L.luminaires.filter((l) => l.row === id).sort((a, b) => a.x - b.x);
// C açısını 0/360 sınırında karşılaştırmak için
const nearC = (a, b, msg) => { const d = ((a - b) % 360 + 540) % 360 - 180; near(d, 0, 1e-9, msg); };

const DUAL = [
  { kind: 'footway', width: 2 },
  { kind: 'carriageway', width: 7, lanes: 2 },
  { kind: 'median', width: 2 },
  { kind: 'carriageway', width: 7.5, lanes: 3 },
  { kind: 'footway', width: 1.5 },
];

// ---------------------------------------------------------------- en kesit

test('en kesit: şerit aralıkları, trafik şeritleri ve bordürler', () => {
  const cs = crossSection(DUAL);
  near(cs.width, 20);
  assert.deepEqual(cs.carriageways, [1, 3]);
  assert.deepEqual(cs.medians, [2]);
  near(cs.kerbA, 2); near(cs.kerbB, 18.5);
  const cw2 = cs.strips[3];
  near(cw2.y0, 11); near(cw2.y1, 18.5);
  assert.equal(cw2.lanes.length, 3);
  near(cw2.lanes[0].yc, 11 + 1.25); near(cw2.lanes[2].yc, 11 + 6.25); near(cw2.lanes[1].width, 2.5);
  assert.equal(stripAt(cs, 10).kind, 'median');
  assert.equal(stripAt(cs, 25), null);
});

// ---------------------------------------------------------------- düzenler

test('tek taraflı (A ve B): konum, yükseklik, bakış ve aralık', () => {
  const L = layoutRoad(road({ geometry: { H: 10, overhang: 1, spacing: 35, x0: 0 }, replicate: { before: 1, after: 2 } }));
  const A = byRow(L, 'A');
  assert.deepEqual(A.map((l) => l.x), [-35, 0, 35, 70]);
  for (const l of A) { near(l.y, 1); near(l.z, 10); near(l.rotZ, 0); near(l.roll, 0); }
  near(L.field.x0, 0); near(L.field.x1, 35);

  const LB = layoutRoad(road({ arrangement: { type: 'single', side: 'B' }, geometry: { overhang: 1.5 } }));
  const B = byRow(LB, 'B');
  for (const l of B) { near(l.y, 7 - 1.5); near(l.rotZ, Math.PI); assert.equal(l.facing, -1); }
});

test('karşılıklı düzen: y simetrisi, aynı x', () => {
  const L = layoutRoad(road({ profile: DUAL.slice(0, 2).concat([{ kind: 'footway', width: 3 }]), arrangement: { type: 'opposite' }, geometry: { overhang: 0.8 } }));
  const A = byRow(L, 'A'), B = byRow(L, 'B');
  assert.equal(A.length, B.length);
  const yc = (L.cs.kerbA + L.cs.kerbB) / 2; // taşıt yolu ekseni = 5.5
  near(yc, 5.5);
  A.forEach((a, k) => {
    near(a.x, B[k].x);
    near(a.y - yc, -(B[k].y - yc), TOL, 'y simetrisi');
    near(a.y, 2.8); near(B[k].y, 8.2);
    near(a.rotZ + Math.PI, B[k].rotZ);
  });
});

test('kaydırılmış (zikzak) düzen: B sırası S/2 faz farkıyla', () => {
  const S = 36;
  const L = layoutRoad(road({ arrangement: { type: 'staggered' }, geometry: { spacing: S, x0: 4 }, replicate: { before: 2, after: 2 } }));
  const A = byRow(L, 'A'), B = byRow(L, 'B');
  assert.deepEqual(A.map((l) => l.x), [-68, -32, 4, 40, 76]);
  A.forEach((a, k) => near(B[k].x - a.x, S / 2, TOL, 'S/2 faz farkı'));
  near(L.field.x1 - L.field.x0, S);
});

test('refüjde çift konsol: aynı direkten iki yöne bakış', () => {
  const P = [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'median', width: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }];
  const L = layoutRoad(road({ profile: P, arrangement: { type: 'median-twin' }, geometry: { overhang: 1.5, tilt: 5 } }));
  const lo = byRow(L, 'M-'), hi = byRow(L, 'M+');
  assert.equal(lo.length, hi.length);
  lo.forEach((a, k) => {
    near(a.x, hi[k].x);
    near(a.y, 7 - 1.5); near(hi[k].y, 9 + 1.5);
    near(a.rotZ, Math.PI); near(hi[k].rotZ, 0);
    near(a.roll, 5 * D2R); near(hi[k].roll, 5 * D2R);
  });
  // C90 her armatürde kendi taşıt yoluna bakar
  const scene = prepareRoadScene(L, TYPES);
  const pLo = scene.find((p) => p.inst.roadId === 'M-:0'), pHi = scene.find((p) => p.inst.roadId === 'M+:0');
  nearC(anglesTo(pLo, { x: pLo.x, y: 3.5, z: 0 }).C, 90, 'alt taşıt yolu C90');
  nearC(anglesTo(pHi, { x: pHi.x, y: 12.5, z: 0 }).C, 90, 'üst taşıt yolu C90');
  // refüj ortasına (direk tarafı) C270
  nearC(anglesTo(pLo, { x: pLo.x, y: 8, z: 0 }).C, 270);
  nearC(anglesTo(pHi, { x: pHi.x, y: 8, z: 0 }).C, 270);
});

test('refüjde çift konsol + karşılıklı: dört sıra', () => {
  const L = layoutRoad(road({ profile: DUAL, arrangement: { type: 'median-twin-opposite' }, replicate: { count: 3 } }));
  assert.deepEqual(L.rows.map((r) => r.id), ['M-', 'M+', 'A', 'B']);
  assert.equal(L.luminaires.length, 12);
});

test('serbest sıralar: mutlak y ve kenara bağlı sıra, sıra başına geometri', () => {
  const L = layoutRoad(road({
    arrangement: { type: 'custom', rows: [{ y: -0.5, facing: 1, H: 8, tilt: 10 }, { ref: 'B', facing: -1, overhang: 2, phase: 0.25 }] },
    geometry: { spacing: 40 }, replicate: { count: 2 },
  }));
  const [r1, r2] = L.rows;
  near(r1.overhang, -0.5); near(r1.H, 8);
  near(r2.y, 5); near(r2.phase, 0.25);
  const x2 = byRow(L, 'R2').map((l) => l.x);
  assert.deepEqual(x2, [10, 50]);
  near(byRow(L, 'R1')[0].roll, 10 * D2R);
});

// ---------------------------------------------------------------- çoğaltma

test('çoğaltılan armatür sayısı parametreye uyar', () => {
  assert.deepEqual(replicateIndices({ count: 4 }), [0, 1, 2, 3]);
  assert.deepEqual(replicateIndices({ before: 2, after: 1 }), [-2, -1, 0, 1]);
  assert.equal(replicateIndices().length, DEFAULT_REPLICATE.before + DEFAULT_REPLICATE.after + 1);
  for (const [type, rows] of [['single', 1], ['opposite', 2], ['staggered', 2]]) {
    for (const rep of [{ count: 1 }, { count: 7 }, { before: 0, after: 0 }, { before: 5, after: 2 }]) {
      const L = layoutRoad(road({ arrangement: { type }, replicate: rep }));
      const per = rep.count ?? rep.before + rep.after + 1;
      assert.equal(L.luminaires.length, rows * per, `${type} ${JSON.stringify(rep)}`);
      assert.equal(toInstances(L).length, rows * per);
    }
  }
});

// ---------------------------------------------------------------- C/γ dönüşümü

test('C/γ: eğimsiz armatürün nadirinde γ = 0; C0 yol boyunca, C90 yolun içine', () => {
  for (const side of ['A', 'B']) {
    const L = layoutRoad(road({ arrangement: { type: 'single', side }, replicate: { count: 1 } }));
    const [p] = prepareRoadScene(L, TYPES);
    near(anglesTo(p, { x: p.x, y: p.y, z: 0 }).gamma, 0, TOL, `${side} nadir`);
    near(anglesTo(p, { x: p.x, y: p.y, z: 0 }).d, 10);
    const along = anglesTo(p, { x: p.x + 20, y: p.y, z: 0 });
    nearC(along.C, side === 'A' ? 0 : 180, `${side} C0 yol boyunca`);
    near(along.gamma, Math.atan2(20, 10) / D2R);
    const into = anglesTo(p, { x: p.x, y: side === 'A' ? p.y + 3 : p.y - 3, z: 0 });
    nearC(into.C, 90, `${side} C90 yolun içine`);
  }
});

test('C/γ: 10° konsol eğiminde bilinen noktaların γ değeri elle türetilene eşit', () => {
  const H = 10, ov = 1, tilt = 10;
  const L = layoutRoad(road({ geometry: { H, overhang: ov, tilt }, replicate: { count: 1 } }));
  const [p] = prepareRoadScene(L, TYPES);
  // 1) Armatürün tam altı: ışık ekseni yola doğru 10° kalktığından γ = 10°, C = 270 (yolun dışına doğru)
  let a = anglesTo(p, { x: p.x, y: ov, z: 0 });
  near(a.gamma, tilt); nearC(a.C, 270);
  // 2) Eksenin yüzeyi kestiği nokta y = ov + H·tan10°: γ = 0
  const ap = aimPoint(L.luminaires[0]);
  near(ap.y, ov + H * Math.tan(tilt * D2R));
  near(anglesTo(p, ap).gamma, 0);
  // 3) Yatayda H kadar içeride (y = ov + H): eğimsiz 45°, eğimle 45° − 10° = 35°, C = 90
  a = anglesTo(p, { x: p.x, y: ov + H, z: 0 });
  near(a.gamma, 35); nearC(a.C, 90);
  // 4) Yol boyunca x = H uzaklıkta, armatür hizasında: v = (H, 0, −H) → yerel (H, −H sin10°, −H cos10°)
  a = anglesTo(p, { x: p.x + H, y: ov, z: 0 });
  near(a.gamma, Math.atan2(Math.hypot(1, Math.sin(tilt * D2R)), Math.cos(tilt * D2R)) / D2R);
  nearC(a.C, 360 - Math.atan2(Math.sin(tilt * D2R), 1) / D2R);
  // B tarafında aynı eğim yine yolun içine doğrudur (ayna)
  const LB = layoutRoad(road({ arrangement: { type: 'single', side: 'B' }, geometry: { H, overhang: ov, tilt }, replicate: { count: 1 } }));
  const [pB] = prepareRoadScene(LB, TYPES);
  near(anglesTo(pB, { x: pB.x, y: 7 - ov - H * Math.tan(tilt * D2R), z: 0 }).gamma, 0);
  near(anglesTo(pB, { x: pB.x, y: 7 - ov - H, z: 0 }).gamma, 35);
});

test('illum.js ile bütünleşme: izotrop armatür altında Eh = I/H², MF uygulanır', () => {
  const L = layoutRoad(road({ replicate: { count: 1 } }));
  const sc = prepareRoadScene(L, TYPES);
  near(illuminanceAt(sc, { x: 0, y: 1, z: 0 }), 1000 / 100, 1e-9);
  const sc2 = prepareRoadScene(L, TYPES, { MF: 0.8 });
  near(illuminanceAt(sc2, { x: 0, y: 1, z: 0 }), 8, 1e-9);
});

// ---------------------------------------------------------------- direk geometrisi

test('direk/konsol geometrisi: H, sarkma ve eğim', () => {
  const g = poleGeometry({ poleH: 9, arm: 2, armAngle: 10, setback: 0.5 });
  near(g.H, 9 + 2 * Math.sin(10 * D2R));
  near(g.overhang, 2 * Math.cos(10 * D2R) - 0.5);
  near(g.tilt, 10);
  near(poleGeometry({ poleH: 8, arm: 1.5, armAngle: 0, setback: 0, extraTilt: 5 }).tilt, 5);
});

// ---------------------------------------------------------------- doğrulama ve gidiş-dönüş

test('doğrulama: geçersiz girdiler ileti kimliğiyle reddedilir', () => {
  const bad = (o) => validateRoad(road(o));
  assert.ok(validateRoad(defaultRoad()).ok);
  assert.ok(!bad({ profile: [{ kind: 'footway', width: 2 }] }).ok);
  assert.ok(!bad({ profile: [{ kind: 'carriageway', width: -1 }] }).ok);
  assert.ok(!bad({ profile: [{ kind: 'xx', width: 3 }, { kind: 'carriageway', width: 7 }] }).ok);
  assert.ok(!bad({ profile: [{ kind: 'carriageway', width: 7, lanes: 1.5 }] }).ok);
  assert.ok(!bad({ arrangement: { type: 'median-twin' } }).ok, 'refüjsüz refüj düzeni');
  assert.ok(!bad({ profile: [{ kind: 'median', width: 2 }, { kind: 'carriageway', width: 7 }], arrangement: { type: 'median-twin' } }).ok, 'tek yanda yol');
  assert.ok(!bad({ arrangement: { type: 'yok' } }).ok);
  assert.ok(!bad({ arrangement: { type: 'custom', rows: [] } }).ok);
  assert.ok(!bad({ arrangement: { type: 'custom', rows: [{ facing: 0, ref: 'A' }] } }).ok);
  assert.ok(!bad({ geometry: { H: 0 } }).ok);
  assert.ok(!bad({ geometry: { tilt: 95 } }).ok);
  assert.ok(!bad({ geometry: { spacing: 0 } }).ok);
  assert.ok(!bad({ edition: '2003' }).ok);
  assert.ok(!bad({ replicate: { count: 0 } }).ok);
  const v = bad({ schema: 'vcroad/9' });
  assert.equal(v.errors[0].msgId, 'Desteklenmeyen yol modeli sürümü: {v}');
  assert.deepEqual(v.errors[0].params, { v: 'vcroad/9' });
  assert.throws(() => normalizeRoad(road({ geometry: { H: -3 } })), (e) => e.msgId === 'Montaj yüksekliği H pozitif olmalı');
  assert.throws(() => layoutRoad({ ...defaultRoad(), profile: [] }));
});

test('doğrulama: sarkma taşıt yolunu aşarsa uyarı', () => {
  const v = validateRoad(road({ geometry: { overhang: 9 } }));
  assert.ok(v.ok);
  assert.ok(v.warnings.length >= 1);
});

test('normalleştirme: varsayılanlar, virgüllü sayı, gidiş-dönüş ve baskı alanı', () => {
  const n = normalizeRoad({ profile: [{ kind: 'carriageway', width: '7,5' }], geometry: { H: '12', spacing: 40 }, edition: 'prEN2026' });
  assert.equal(n.schema, ROAD_SCHEMA);
  assert.equal(n.edition, 'prEN2026');
  near(n.profile[0].width, 7.5); assert.equal(n.profile[0].lanes, 1);
  near(n.geometry.H, 12); near(n.geometry.overhang, 1);
  const again = normalizeRoad(JSON.parse(JSON.stringify(n)));
  assert.deepEqual(again, n);
  assert.deepEqual(normalizeRoad(defaultRoad()), defaultRoad());
  assert.deepEqual([...EDITIONS], ['2015', 'prEN2026']);
  for (const a of ARRANGEMENTS) assert.equal(typeof ARRANGEMENT_LABELS[a], 'string');
  // gereksiz alanlar ayıklanır
  const m = normalizeRoad({ ...defaultRoad(), arrangement: { type: 'opposite', side: 'B', rows: [] } });
  assert.deepEqual(m.arrangement, { type: 'opposite' });
});

test('özet: S/H, sıra ve armatür sayısı', () => {
  const s = roadSummary(road({ profile: DUAL, arrangement: { type: 'opposite' }, geometry: { H: 10, spacing: 35 }, replicate: { count: 4 } }));
  near(s.SperH, 3.5);
  assert.equal(s.rows, 2); assert.equal(s.perRow, 4); assert.equal(s.luminaires, 8);
  assert.deepEqual(s.carriageways, [{ width: 7, lanes: 2 }, { width: 7.5, lanes: 3 }]);
  assert.equal(arrangementRows(normalizeRoad(road({ arrangement: { type: 'staggered' } }))).length, 2);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri

test('serbest sıra (mutlak y): sarkma bakış yönündeki taşıt yolundan ölçülür', () => {
  const P = [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'median', width: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }];
  const r = road({ profile: P, arrangement: { type: 'custom', rows: [{ y: 7.5, facing: 1 }, { y: 7.5, facing: -1 }] }, geometry: { H: 10, overhang: 1, spacing: 35 } });
  const [up, down] = arrangementRows(normalizeRoad(r));
  near(up.overhang, -1.5, TOL, '+y: bordür y=9'); near(up.cwWidth, 7);
  near(down.overhang, -0.5, TOL, '−y: bordür y=7'); near(down.cwWidth, 7);
  const v = validateRoad(r);
  assert.ok(v.ok);
  assert.ok(!v.warnings.some((w) => w.msgId === '{row} sırasında sarkma taşıt yolu genişliğini aşıyor'), 'yanlış uyarı yok');
  // tek taşıt yolunun dışında, ters yöne bakan sıra en yakın taşıt yoluna düşer
  const [r3] = arrangementRows(normalizeRoad(road({ arrangement: { type: 'custom', rows: [{ y: 8, facing: 1 }] } })));
  near(r3.overhang, 8);
});

test('refüjde çift konsol: sarkma taşıt yolu bordüründen (refüj yanında yeşil alan varken)', () => {
  const P = [{ kind: 'carriageway', width: 7 }, { kind: 'verge', width: 1 }, { kind: 'median', width: 2 }, { kind: 'carriageway', width: 7 }];
  const L = layoutRoad(road({ profile: P, arrangement: { type: 'median-twin' }, geometry: { overhang: 0.5 }, replicate: { count: 1 } }));
  const [lo, hi] = L.rows;
  near(lo.y, 7 - 0.5); near(lo.overhang, 0.5); assert.equal(lo.facing, -1);
  near(hi.y, 10 + 0.5); near(hi.overhang, 0.5); assert.equal(hi.facing, 1);
});

test('doğrulama: üst ve alt sınırlar (güvenilmeyen .vcad girdisi)', () => {
  const bad = (o) => validateRoad(road(o));
  const cw = (o) => ({ profile: [{ kind: 'carriageway', width: 7, lanes: 2, ...o }] });
  assert.ok(!bad(cw({ lanes: 1e7 })).ok, 'şerit sayısı');
  assert.ok(!bad(cw({ lanes: LIMITS.lanes + 1 })).ok);
  assert.ok(bad(cw({ lanes: LIMITS.lanes })).ok);
  assert.ok(!bad(cw({ width: 1e300 })).ok, 'genişlik');
  assert.ok(!bad(cw({ width: LIMITS.stripWidth + 1 })).ok);
  assert.ok(!bad({ geometry: { spacing: 1e-300 } }).ok, 'S alt');
  assert.ok(!bad({ geometry: { spacing: LIMITS.spacingMin / 2 } }).ok);
  assert.ok(!bad({ geometry: { spacing: LIMITS.spacingMax + 1 } }).ok, 'S üst');
  assert.ok(!bad({ geometry: { H: LIMITS.H + 1 } }).ok, 'H');
  assert.ok(!bad({ geometry: { overhang: -(LIMITS.overhang + 1) } }).ok, 'sarkma');
  assert.ok(!bad({ geometry: { x0: 1e300 } }).ok, 'x0');
  assert.ok(!bad({ profile: Array.from({ length: LIMITS.strips + 1 }, () => ({ kind: 'carriageway', width: 3 })) }).ok, 'şerit adedi');
  const rows = Array.from({ length: LIMITS.rows + 1 }, () => ({ ref: 'A', facing: 1 }));
  assert.ok(!bad({ arrangement: { type: 'custom', rows } }).ok, 'sıra adedi');
  assert.ok(!bad({ arrangement: { type: 'custom', rows: [{ ref: 'A', facing: 1, H: 500 }] } }).ok, 'sıra H');
  assert.ok(!bad({ arrangement: { type: 'custom', rows: [{ ref: 'A', facing: 1, phase: 1e9 }] } }).ok, 'faz');
  assert.ok(!bad({ typeId: { x: 1 } }).ok, 'typeId nesne');
  assert.ok(bad({ typeId: 'T' }).ok);
  assert.throws(() => normalizeRoad(road(cw({ lanes: 1e7 }))), (e) => e.msgId === '{n}. şeridin trafik şeridi sayısı 1–{max} arasında tam sayı olmalı');
});

test('çoğaltma: varsayılan sayılar 5H bölgesini kapsar (H = 12, S = 24)', () => {
  const H = 12, S = 24;
  for (const type of ['single', 'staggered']) {
    const r = road({ arrangement: { type }, geometry: { H, spacing: S, x0: 0 } });
    delete r.replicate;
    const L = layoutRoad(r);
    for (const row of L.rows) {
      const xs = byRow(L, row.id).map((l) => l.x);
      assert.ok(Math.min(...xs) <= 0 - 5 * H, `${type} ${row.id} önce: ${Math.min(...xs)}`);
      assert.ok(Math.max(...xs) >= S + 5 * H, `${type} ${row.id} sonra: ${Math.max(...xs)}`);
    }
  }
  assert.deepEqual(autoReplicate([{ H, phase: 0 }], S), { before: 4, after: 5 });
  assert.deepEqual(autoReplicate([{ H, phase: 0 }, { H, phase: 0.5 }], S), { before: 4, after: 5 });
  assert.deepEqual(autoReplicate([{ H, phase: -0.75 }], S), { before: 4, after: 6 });
  // açık sayılar korunur; yetersizse uyarı
  const L = layoutRoad(road({ geometry: { H, spacing: S }, replicate: { before: 3, after: 3 } }));
  assert.equal(L.luminaires.length, 7);
  assert.ok(L.warnings.some((w) => w.path === 'replicate'));
  assert.ok(!layoutRoad(road({ geometry: { H, spacing: S }, replicate: { count: 2 } })).warnings.some((w) => w.path === 'replicate'));
  // yalnız biri verilirse diğeri türetilir
  assert.deepEqual(layoutRoad(road({ geometry: { H, spacing: S }, replicate: { before: 6 } })).replicate, { before: 6, after: 5 });
  assert.deepEqual(defaultRoad().replicate, {});
});

test('normalleştirme: bilinmeyen anahtarlar ayıklanır; y ile sarkma birlikteyse uyarı', () => {
  const n = normalizeRoad({
    ...defaultRoad(), junk: 1,
    arrangement: { type: 'custom', junk: 2, rows: [{ y: 1, facing: 1, overhang: 3, foo: 4 }] },
    geometry: { ...defaultRoad().geometry, foo: 5 }, replicate: { before: 2, bar: 6 },
  });
  assert.deepEqual(Object.keys(n.arrangement).sort(), ['rows', 'type']);
  assert.deepEqual(n.arrangement.rows[0], { y: 1, facing: 1, overhang: 3 });
  assert.deepEqual(Object.keys(n.geometry).sort(), ['H', 'overhang', 'spacing', 'tilt', 'x0']);
  assert.deepEqual(n.replicate, { before: 2 });
  assert.ok(!('junk' in n));
  assert.ok(validateRoad(n).warnings.some((w) => w.msgId === '{n}. sırada y konumu verildiği için sarkma yok sayıldı'));
  assert.throws(() => normalizeRoad({ ...defaultRoad(), typeId: { a: 1 } }), (e) => e.msgId === 'Armatür tipi kimliği metin olmalı');
});

test('hesap alanı: taşıt yolu başına ayrı alan, zarf refüjü de içerir', () => {
  const L = layoutRoad(road({ profile: DUAL, arrangement: { type: 'opposite' }, geometry: { spacing: 30, x0: 5 }, replicate: { count: 1 } }));
  assert.deepEqual(L.fields, [{ x0: 5, x1: 35, y0: 2, y1: 9, index: 1 }, { x0: 5, x1: 35, y0: 11, y1: 18.5, index: 3 }]);
  near(L.field.y0, 2); near(L.field.y1, 18.5);
});
