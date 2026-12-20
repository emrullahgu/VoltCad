// EN 13201-3 parıltı (src/road/en13201-3.js) testleri: Lambert değişmezi, tek armatür, β'ya bağlı tablo,
// hesap ızgarası, Uo/Ul el ızgarası, sonuç nesnesi ve hata yolları. Fotometri ve r-tabloları sentetiktir
// (telifli CIE tablosu kullanılmaz). Kabul ölçütleri: docs/arastirma/2026-12-13-dalga-4-plani.md §3.2 road-luminance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  longitudinalCount, longitudinalPoints, transversePoints, fieldGrid, observerPositions, rAngles, luminanceAt,
  uniformities, longitudinalUniformity, computeLuminance, luminanceSummary, classValues, OBSERVER, GRID_RULE, LUMINANCE_SCHEMA,
} from '../src/road/en13201-3.js';
import { lambertTable, validateTable } from '../src/road/rtable.js';
import { defaultRoad, layoutRoad, prepareRoadScene } from '../src/road/model.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import { DEFAULT_CLASS_RULES, checkClass } from '../src/road/classes.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const rel = (a, b, r, msg = '') => assert.ok(Math.abs(a - b) <= r * Math.abs(b), `${msg} beklenen ${b}, bulunan ${a} (göreli ${r})`);

const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
// γ'ya bağlı, dönel simetrik sentetik dağılım (yol armatürüne benzer: 60–70°'de tepe)
const roadPh = () => ({
  format: 'test', sym: 'rot', pa: [0], gAngles: [0, 30, 60, 70, 80, 90, 180],
  planes: [{ a: 0, v: [300, 400, 700, 800, 300, 0, 0] }], absolute: true, info: {}, warnings: [],
});
const road = (o = {}) => ({ ...defaultRoad(), ...o, geometry: { ...defaultRoad().geometry, ...(o.geometry || {}) } });

/** Sabit r tablosu (gerçek birimde r) */
const constTable = (r) => validateTable({ ad: 'sabit', beta: [0, 180], tanGamma: [0, 12], r: [[r * 1e4, r * 1e4], [r * 1e4, r * 1e4]], dogrulandi: true }, { allowSubsetAxes: true });
/** β'ya bağlı yapay tablo: β = 0'da rHi, β = 180'de rLo (doğrusal), tanγ'dan bağımsız */
const betaTable = (rHi, rLo) => validateTable({ ad: 'beta', beta: [0, 180], tanGamma: [0, 12], r: [[rHi * 1e4, rLo * 1e4], [rHi * 1e4, rLo * 1e4]], dogrulandi: true }, { allowSubsetAxes: true });
/** İnce tanγ ızgaralı Lambert tablosu (doğrusal enterpolasyon hatası ≲ %0,1) */
const fineLambert = (rho) => {
  const tanGamma = Array.from({ length: 601 }, (_, i) => Math.round(i * 2) / 100);
  return lambertTable(rho, { tanGamma });
};

// ---------------------------------------------------------------- 1. Lambert değişmezi

test('Lambert değişmezi: her noktada L = ρ·Eh/π (%0,5)', () => {
  const rho = 0.3;
  const tb = fineLambert(rho);
  for (const r of [
    road({ geometry: { H: 10, overhang: 1, tilt: 0, spacing: 35 } }),
    road({ arrangement: { type: 'staggered' }, geometry: { H: 8, overhang: -0.5, tilt: 10, spacing: 30 } }),
  ]) {
    const types = [{ id: 'T', ph: roadPh() }];
    const layout = layoutRoad(r);
    const scene = prepareRoadScene(layout, types, { MF: 0.8 });
    const f = layout.fields[0];
    const g = fieldGrid(f, layout.cs.strips[f.index].lanes);
    const obs = { x: f.x0 - 60, y: 1.75 };
    let n = 0;
    for (const y of g.ys) for (const x of g.xs) {
      const L = luminanceAt(scene, tb, { x, y, z: 0 }, obs);
      const Eh = illuminanceAt(scene, { x, y, z: 0 }, 'Eh');
      assert.ok(Eh > 0);
      rel(L, (rho * Eh) / Math.PI, 0.005, `(${x}, ${y})`);
      n++;
    }
    assert.equal(n, g.xs.length * g.ys.length);
    // tam yol hesabında da aynı (Lambert'te β ve gözlemci etkisizdir)
    const res = computeLuminance(r, types, tb, { MF: 0.8 });
    const grid = res.fields[0].observers[0].L;
    rel(grid[0][0], rho * illuminanceAt(scene, { x: g.xs[0], y: g.ys[0], z: 0 }, 'Eh') / Math.PI, 0.005);
  }
});

test('CIE ızgaralı Lambert tablosu: düğümlerde birebir, düğümler arasında doğrusal enterpolasyon sapması sınırlı', () => {
  const rho = 0.3, tb = lambertTable(rho);
  const scene = prepareScene([{ x: 0, y: 0, z: 10, typeId: 'T' }], [{ id: 'T', ph: isoPh(1000) }]);
  // tanγ = 1 (düğüm): tam
  let p = { x: 10, y: 0, z: 0 };
  rel(luminanceAt(scene, tb, p, { x: -60, y: 0 }), rho * illuminanceAt(scene, p, 'Eh') / Math.PI, 1e-9);
  // tanγ = 0,125 (0–0,25 aralığı, adım 0,25): r doğrusal → ≈ %2,1
  p = { x: 1.25, y: 0, z: 0 };
  rel(luminanceAt(scene, tb, p, { x: -60, y: 0 }), rho * illuminanceAt(scene, p, 'Eh') / Math.PI, 0.03);
  // tanγ = 2,25 (2–2,5 aralığı, adım 0,5): en kötü aralık → ≈ %5
  p = { x: 22.5, y: 0, z: 0 };
  const L225 = luminanceAt(scene, tb, p, { x: -60, y: 0 }), ref225 = rho * illuminanceAt(scene, p, 'Eh') / Math.PI;
  rel(L225, ref225, 0.06);
  assert.ok(L225 / ref225 - 1 > 0.04, 'sapma ≈ %5 beklenir (belgelenen sınır)');
});

// ---------------------------------------------------------------- 2. tek armatür

test('I = 1000 cd, H = 10 m, sabit r = 0,1: nadirde L = 1,0 cd/m²', () => {
  const scene = prepareScene([{ x: 0, y: 0, z: 10, typeId: 'T' }], [{ id: 'T', ph: isoPh(1000) }]);
  const tb = constTable(0.1);
  near(luminanceAt(scene, tb, { x: 0, y: 0 }, { x: -60, y: 0 }), 1.0, 1e-12);
  // nadirden 10 m uzakta: L = r·I/H² (r sabit, I izotrop) → yine 1,0; ayrıntılı çıktı açıları verir
  const d = luminanceAt(scene, tb, { x: 10, y: 0 }, { x: -60, y: 0 }, { detail: true });
  near(d.L, 1.0, 1e-12);
  near(d.parts[0].tanG, 1, 1e-12); near(d.parts[0].gamma, 45, 1e-9); near(d.parts[0].H, 10, 1e-12);
  // bakım katsayısı doğrusal
  const s2 = prepareScene([{ x: 0, y: 0, z: 10, typeId: 'T' }], [{ id: 'T', ph: isoPh(1000) }], { MF: 0.8 });
  near(luminanceAt(s2, tb, { x: 0, y: 0 }, { x: -60, y: 0 }), 0.8, 1e-12);
  // yüzeyin altındaki armatür katkı vermez
  const s3 = prepareScene([{ x: 0, y: 0, z: -1, typeId: 'T' }], [{ id: 'T', ph: isoPh(1000) }]);
  near(luminanceAt(s3, tb, { x: 0, y: 0 }, { x: -60, y: 0 }), 0, 0);
});

test('tablo dışı tanγ: zero → 0, clamp → son satır, error → hata', () => {
  const scene = prepareScene([{ x: 0, y: 0, z: 1, typeId: 'T' }], [{ id: 'T', ph: isoPh(1000) }]);
  const tb = constTable(0.1);
  const p = { x: 13, y: 0 }; // tanγ = 13 > 12
  near(luminanceAt(scene, tb, p, { x: -60, y: 0 }), 0, 0);
  near(luminanceAt(scene, tb, p, { x: -60, y: 0 }, { outOfRange: 'clamp' }), 0.1 * 1000, 1e-9);
  assert.throws(() => luminanceAt(scene, tb, p, { x: -60, y: 0 }, { outOfRange: 'error' }));
});

// ---------------------------------------------------------------- 3. β'ya bağlı tablo, gözlemci

test('β açısı: armatür noktanın ötesinde β = 0, gözlemcinin tarafında β = 180, yanda β = 90', () => {
  const lum = { x: 10, y: 0, z: 10 };
  near(rAngles(lum, { x: 0, y: 0 }, { x: -60, y: 0 }).beta, 0, 1e-9);
  near(rAngles(lum, { x: 0, y: 0 }, { x: 60, y: 0 }).beta, 180, 1e-9);
  near(rAngles(lum, { x: 0, y: 0 }, { x: 0, y: -60 }).beta, 90, 1e-9);
  near(rAngles(lum, { x: 0, y: 0 }, { x: -60, y: 0 }).tanG, 1, 1e-12);
});

test('β\'ya bağlı yapay tabloda gözlemci yer değiştirince L beklenen yönde değişir', () => {
  const scene = prepareScene([{ x: 10, y: 0, z: 10, typeId: 'T' }], [{ id: 'T', ph: isoPh(1000) }]);
  const tb = betaTable(0.2, 0.02);
  const p = { x: 0, y: 0 };
  const Lfront = luminanceAt(scene, tb, p, { x: -60, y: 0 }); // β = 0 → r = 0,2
  const Lside = luminanceAt(scene, tb, p, { x: 0, y: -60 });  // β = 90 → r = 0,11
  const Lback = luminanceAt(scene, tb, p, { x: 60, y: 0 });   // β = 180 → r = 0,02
  near(Lfront, 0.2 * 1000 / 100, 1e-12);
  near(Lside, 0.11 * 1000 / 100, 1e-12);
  near(Lback, 0.02 * 1000 / 100, 1e-12);
  assert.ok(Lfront > Lside && Lside > Lback);

  // yol hesabında: gözlemci yönü değişince alan ortalaması değişir; Lambert tablosunda değişmez
  const r = road({ geometry: { H: 10, overhang: 0, spacing: 30 } });
  const types = [{ id: 'T', ph: roadPh() }];
  const fwd = computeLuminance(r, types, tb, { MF: 1, direction: 1 });
  const rev = computeLuminance(r, types, tb, { MF: 1, direction: -1 });
  assert.ok(Math.abs(fwd.Lavg - rev.Lavg) < 1e-9 * fwd.Lavg, 'simetrik düzende iki yön aynı ortalamayı verir');
  // yakın gözlemci β'yı değiştirir: 60 m yerine 5 m'de gözlemci, ortalama farklı
  const nearObs = computeLuminance(r, types, tb, { MF: 1, observer: { distance: 5 } });
  assert.notEqual(Math.round(nearObs.Lavg * 1e6), Math.round(fwd.Lavg * 1e6));
  const lam = lambertTable(0.2);
  const a = computeLuminance(r, types, lam, { MF: 1, observer: { distance: 5 } });
  const b = computeLuminance(r, types, lam, { MF: 1 });
  near(a.Lavg, b.Lavg, 1e-12);
});

test('gözlemci konumları: şerit ortası, 60 m önce, 1,5 m; ters yönde alanın sonundan; şerit başına yön', () => {
  assert.deepEqual(OBSERVER, { height: 1.5, distance: 60 });
  const field = { x0: 0, x1: 35, y0: 0, y1: 7 };
  const lanes = [{ y0: 0, y1: 3.5 }, { y0: 3.5, y1: 7 }];
  const o = observerPositions(field, lanes);
  assert.deepEqual(o.map((p) => [p.x, p.y, p.z, p.direction]), [[-60, 1.75, 1.5, 1], [-60, 5.25, 1.5, 1]]);
  const r = observerPositions(field, lanes, { direction: -1 });
  assert.deepEqual(r.map((p) => p.x), [95, 95]);
  const two = observerPositions(field, lanes, { direction: [1, -1] });
  assert.deepEqual(two.map((p) => [p.x, p.direction]), [[-60, 1], [95, -1]]);
  // computeLuminance: çift yönlü taşıt yolu
  const res = computeLuminance(road(), [{ id: 'T', ph: roadPh() }], betaTable(0.2, 0.02), { MF: 1, direction: [[1, -1]] });
  assert.deepEqual(res.fields[0].direction, [1, -1]);
  assert.deepEqual(res.fields[0].observers.map((p) => p.x), [-60, 95]);
  // tek taşıt yolunda düz dizi observerPositions gibi şerit başına okunur
  const flat = computeLuminance(road(), [{ id: 'T', ph: roadPh() }], betaTable(0.2, 0.02), { MF: 1, direction: [1, -1] });
  assert.deepEqual(flat.fields[0].direction, [1, -1]);
  assert.deepEqual(flat.fields[0].observers.map((p) => p.x), [-60, 95]);
  assert.deepEqual(flat.fields[0].observers.map((p) => p.Lavg), res.fields[0].observers.map((p) => p.Lavg));
});

test('yön dizisi uzunluğu taşıt yolu / şerit sayısıyla denetlenir (sessiz kırpma yok)', () => {
  const types = [{ id: 'T', ph: roadPh() }], tb = lambertTable(0.1);
  const code = (fn) => { try { fn(); } catch (e) { return e.msgId; } return null; };
  const dual = road({ profile: [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'median', width: 2 }, { kind: 'carriageway', width: 10.5, lanes: 3 }],
    arrangement: { type: 'median-twin' } });
  assert.equal(code(() => computeLuminance(dual, types, tb, { MF: 1, direction: [1, -1, 1] })),
    'Gözlemci yönü dizisinin öğe sayısı ({n}) taşıt yolu sayısına ({m}) eşit olmalı');
  assert.equal(code(() => computeLuminance(dual, types, tb, { MF: 1, direction: [1] })),
    'Gözlemci yönü dizisinin öğe sayısı ({n}) taşıt yolu sayısına ({m}) eşit olmalı');
  assert.equal(code(() => computeLuminance(dual, types, tb, { MF: 1, direction: [[1, -1], [1, -1]] })),
    '{c}. taşıt yolunun yön dizisi {n} öğeli, şerit sayısı {m}');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, direction: [[1]] })),
    '{c}. taşıt yolunun yön dizisi {n} öğeli, şerit sayısı {m}');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, direction: [1, -1, 1] })),
    '{c}. taşıt yolunun yön dizisi {n} öğeli, şerit sayısı {m}');
  // geçerli: taşıt yolu başına karışık (sayı / şerit dizisi)
  const ok = computeLuminance(dual, types, tb, { MF: 1, direction: [-1, [1, 1, -1]] });
  assert.deepEqual(ok.fields.map((f) => f.direction), [[-1, -1], [1, 1, -1]]);
});

// ---------------------------------------------------------------- 4. ızgara

test('ızgara: S = 25 → N = 10; S = 36 → N = 12; S = 40 → N = 14; D/2 başlangıç', () => {
  assert.equal(longitudinalCount(25), 10);
  assert.equal(longitudinalCount(30), 10);
  assert.equal(longitudinalCount(36), 12);
  assert.equal(longitudinalCount(40), 14);
  assert.equal(longitudinalCount(30.5), 11);
  assert.throws(() => longitudinalCount(0));
  const lp = longitudinalPoints(0, 40);
  assert.equal(lp.N, 14); near(lp.D, 40 / 14);
  near(lp.xs[0], 20 / 14); near(lp.xs[13], 40 - 20 / 14);
  assert.equal(GRID_RULE.perLane, 3);
  // yol hesabında da aynı
  for (const [S, N] of [[25, 10], [36, 12], [40, 14]]) {
    const res = computeLuminance(road({ geometry: { spacing: S } }), [{ id: 'T', ph: roadPh() }], lambertTable(0.1), { MF: 1 });
    assert.equal(res.fields[0].N, N, `S = ${S}`);
    assert.equal(res.fields[0].xs.length, N);
  }
});

test('ızgara: şerit başına 3 nokta, d/2 konumunda; orta çizgi noktası', () => {
  const t = transversePoints([{ y0: 0, y1: 3.5 }, { y0: 3.5, y1: 7.5 }]);
  assert.equal(t.ys.length, 6);
  const d1 = 3.5 / 3, d2 = 4 / 3;
  [d1 / 2, d1 * 1.5, d1 * 2.5, 3.5 + d2 / 2, 3.5 + d2 * 1.5, 3.5 + d2 * 2.5].forEach((v, i) => near(t.ys[i], v, 1e-12));
  assert.deepEqual(t.lane, [0, 0, 0, 1, 1, 1]);
  assert.deepEqual(t.centre, [1, 4]);
  near(t.ys[t.centre[0]], 1.75, 1e-12); near(t.ys[t.centre[1]], 5.5, 1e-12);
  assert.throws(() => transversePoints([{ y0: 1, y1: 1 }]));
  // çift taşıt yolu: her taşıt yolu ayrı alan, kendi şeritleriyle
  const dual = road({ profile: [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'median', width: 2 }, { kind: 'carriageway', width: 10.5, lanes: 3 }],
    arrangement: { type: 'median-twin' } });
  const res = computeLuminance(dual, [{ id: 'T', ph: roadPh() }], lambertTable(0.1), { MF: 1 });
  assert.equal(res.fields.length, 2);
  assert.equal(res.fields[0].ys.length, 6); assert.equal(res.fields[1].ys.length, 9);
  assert.equal(res.fields[1].observers.length, 3);
  near(res.fields[1].ys[0], 9 + 3.5 / 6, 1e-12);
  const only = computeLuminance(dual, [{ id: 'T', ph: roadPh() }], lambertTable(0.1), { MF: 1, carriageways: [1] });
  assert.deepEqual(only.fields.map((f) => f.carriageway), [1]);
});

// ---------------------------------------------------------------- 5. Uo, Ul el ızgarası

test('Uo ve Ul küçük el ızgarasıyla', () => {
  const grid = [
    [1.0, 2.0, 3.0],
    [2.0, 4.0, 6.0],
    [1.5, 1.5, 1.5],
  ];
  const u = uniformities(grid, 1);
  near(u.Lavg, 22.5 / 9, 1e-12);
  near(u.Lmin, 1); near(u.Lmax, 6);
  near(u.Uo, 1 / (22.5 / 9), 1e-12);
  near(u.Ul, 2 / 6, 1e-12);
  near(longitudinalUniformity([1.5, 1.5, 1.5]), 1);
  assert.equal(uniformities([[0, 0]]).Uo, 0);
  assert.equal(longitudinalUniformity([0, 0]), 0);
  assert.throws(() => uniformities([]));
});

test('yol hesabında L̄/Uo/Ul gözlemci ızgarasından türetilir ve en kötü gözlemci alınır', () => {
  const r = road({ geometry: { H: 10, overhang: 1, spacing: 35 } });
  const res = computeLuminance(r, [{ id: 'T', ph: roadPh() }], betaTable(0.12, 0.03), { MF: 0.85 });
  const f = res.fields[0];
  assert.equal(f.observers.length, 2);
  for (const o of f.observers) {
    const flat = o.L.flat();
    near(o.Lavg, flat.reduce((a, b) => a + b, 0) / flat.length, 1e-12);
    near(o.Uo, Math.min(...flat) / o.Lavg, 1e-12);
    const line = o.L[f.lanes[o.lane].first + 1];
    near(o.Ul, Math.min(...line) / Math.max(...line), 1e-12);
  }
  near(f.Lavg, Math.min(...f.observers.map((o) => o.Lavg)), 0);
  near(f.Uo, Math.min(...f.observers.map((o) => o.Uo)), 0);
  near(f.Ul, Math.min(...f.observers.map((o) => o.Ul)), 0);
  near(res.Lavg, f.Lavg, 0);
});

// ---------------------------------------------------------------- sonuç nesnesi

test('sonuç nesnesi standart baskısını taşır; uyarılar ve özet', () => {
  const types = [{ id: 'T', ph: roadPh() }];
  const res = computeLuminance(road(), types, lambertTable(0.1), { MF: 0.8 });
  assert.equal(res.schema, LUMINANCE_SCHEMA);
  assert.equal(res.edition, '2015');
  assert.equal(res.standard, 'EN 13201-3:2015');
  assert.equal(res.table.dogrulandi, true);
  near(res.table.q0, 0.1 / Math.PI, 0.005 * 0.1 / Math.PI);
  assert.ok(res.warnings.some((w) => w.msgId.startsWith('Kuru yol')));
  assert.ok(!res.warnings.some((w) => w.msgId.startsWith('r-tablosu değerleri')));

  const pr = computeLuminance({ ...road(), edition: 'prEN2026' }, types, { ...lambertTable(0.1), dogrulandi: false });
  assert.equal(pr.edition, 'prEN2026');
  assert.equal(pr.standard, 'prEN 13201-3:2026');
  assert.ok(pr.warnings.some((w) => w.msgId.startsWith('prEN 13201-3:2026')));
  assert.ok(pr.warnings.some((w) => w.msgId.startsWith('r-tablosu değerleri')));
  assert.ok(pr.warnings.some((w) => w.msgId.startsWith('Bakım katsayısı verilmedi')));
  // seçenekle baskı ezilir
  assert.equal(computeLuminance(road(), types, lambertTable(0.1), { MF: 1, edition: 'prEN2026' }).edition, 'prEN2026');

  const s = luminanceSummary(res);
  assert.equal(s.edition, '2015');
  assert.equal(s.fields[0].points, res.fields[0].xs.length * res.fields[0].ys.length);
  assert.equal(s.tableVerified, true);
  // sonuç JSON'a yazılabilir (.vcad / rapor)
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test('road-rules bağı: classValues checkClass anahtarlarını verir', () => {
  const res = computeLuminance(road(), [{ id: 'T', ph: roadPh() }], lambertTable(0.1), { MF: 0.8 });
  const v = classValues(res);
  assert.deepEqual(Object.keys(v), ['L_ort', 'Uo', 'Ul']);
  near(v.L_ort, res.Lavg, 0);
  assert.deepEqual(classValues(res, 0), v);
  assert.throws(() => classValues(res, 5));
  const chk = checkClass(DEFAULT_CLASS_RULES, 'M3', v);
  // şablon sınırları null (telifli tablo dağıtılmaz): karar '–'
  assert.equal(chk.ok, null);
  assert.equal(chk.rows.find((r) => r.key === 'L_ort').value, v.L_ort);
});

// ---------------------------------------------------------------- hata yolları

test('geçersiz girdiler ileti kimliğiyle reddedilir', () => {
  const types = [{ id: 'T', ph: roadPh() }];
  const tb = lambertTable(0.1);
  const code = (fn) => { try { fn(); } catch (e) { return e.msgId ?? e.code; } return null; };
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 0 })), 'Bakım katsayısı 0 ile 1 arasında olmalı');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1.2 })), 'Bakım katsayısı 0 ile 1 arasında olmalı');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, edition: '2003' })), 'Bilinmeyen standart baskısı: {v}');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, outOfRange: 'x' })), 'Geçersiz tablo dışı kuralı: {v}');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, direction: 0 })), 'Gözlemci yönü +1 ya da −1 olmalı');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, observer: { height: 0 } })), 'Gözlemci yüksekliği ve uzaklığı pozitif olmalı');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, observer: { distance: 0 } })), 'Gözlemci yüksekliği ve uzaklığı pozitif olmalı');
  assert.equal(code(() => computeLuminance(road(), types, tb, { MF: 1, carriageways: [3] })), 'Hesaplanacak taşıt yolu yok');
  assert.equal(code(() => computeLuminance(road(), types, { beta: [0], tanGamma: [0], r: [[1]] }, { MF: 1 })), 'E_AXIS_LEN');
});
