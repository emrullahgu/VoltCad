// road-ti-rei testleri: eşik artışı fTI (src/road/ti.js) ve kenar aydınlık düzeyi oranı REI (src/road/rei.js).
// Fotometri ve r-tabloları sentetiktir (telifli CIE tablosu kullanılmaz).
// Kabul ölçütleri: docs/arastirma/2026-12-13-dalga-4-plani.md §3 road-ti-rei.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ageFactor, sightDirection, eyeIlluminance, veilingLuminance, fTIFromLv, adaptationLuminance, tiObserverPositions,
  tiReplicate, computeTI, tiClassValues, TI_DEFAULTS, TI_SCHEMA, L_SPLIT,
} from '../src/road/ti.js';
import {
  reiStripWidth, stripTransverse, outsideWidth, edgeStrips, reiFromEdges, computeREI, reiClassValues, REI_SCHEMA,
} from '../src/road/rei.js';
import { defaultRoad, layoutRoad, crossSection } from '../src/road/model.js';
import { prepareScene } from '../src/light/illum.js';
import { validateTable, lambertTable } from '../src/road/rtable.js';
import { computeLuminance, longitudinalPoints } from '../src/road/en13201-3.js';
import { DEFAULT_CLASS_RULES, checkClass, normalizeClassRules, DEFAULT_CLASS_RULES_JSON } from '../src/road/classes.js';

const D2R = Math.PI / 180;
const near = (a, b, tol = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} beklenen ${b}, bulunan ${a}`);
const rel = (a, b, r, m = '') => assert.ok(Math.abs(a - b) <= r * Math.abs(b), `${m} beklenen ${b}, bulunan ${a} (göreli ${r})`);

const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const roadPh = () => ({
  format: 'test', sym: 'rot', pa: [0], gAngles: [0, 30, 60, 70, 80, 90, 180],
  planes: [{ a: 0, v: [300, 400, 700, 800, 300, 0, 0] }], absolute: true, info: {}, warnings: [],
});
const road = (o = {}) => ({ ...defaultRoad(), ...o, geometry: { ...defaultRoad().geometry, ...(o.geometry || {}) } });
const one = (x, y, z, I = 500) => prepareScene([{ x, y, z, typeId: 'T' }], [{ id: 'T', ph: isoPh(I) }]);
const constTable = (r) => validateTable({ ad: 'sabit', beta: [0, 180], tanGamma: [0, 12], r: [[r * 1e4, r * 1e4], [r * 1e4, r * 1e4]], dogrulandi: true }, { allowSubsetAxes: true });
const hasMsg = (warnings, part) => warnings.some((w) => w.msgId.includes(part));

// ---------------------------------------------------------------- fTI: tek armatür, elle hesap

test('tek armatür (I = 500 cd, H = 10 m, x = 40 m): Lv ve fTI elle hesapla %0,5 içinde', () => {
  const scene = one(40, 0, 10, 500);
  const eye = { x: 0, y: 0, z: 1.5 };
  const dir = sightDirection(0, 1);
  // elle: göz → armatür (40, 0, 8,5); bakış (cos1°, 0, −sin1°)
  const dx = 40, dz = 8.5, d = Math.hypot(dx, dz);
  const cosT = (dx * Math.cos(1 * D2R) - dz * Math.sin(1 * D2R)) / d; // θ = yükselim (≈ 12,0°) + 1°
  const theta = Math.acos(cosT) / D2R;
  const E = (500 * cosT) / (d * d);
  const K = 9.86 * (1 + (23 / 66.4) ** 4);
  const LvHand = (K * E) / (theta * theta);
  near(theta, 13.0, 0.05, 'θ');
  const v = veilingLuminance(scene, eye, dir, { detail: true });
  rel(v.Lv, LvHand, 0.005, 'Lv');
  assert.equal(v.n, 1);
  near(v.parts[0].theta, theta, 1e-9);
  // fTI: L̄ = 1 → 65·Lv; L̄ = 2 → 65·Lv / 2^0,8; L̄ = 8 → 95·Lv / 8^1,05
  rel(fTIFromLv(v.Lv, 1).fTI, 65 * LvHand, 0.005, 'fTI(L̄=1)');
  rel(fTIFromLv(v.Lv, 2).fTI, (65 * LvHand) / 2 ** 0.8, 0.005, 'fTI(L̄=2)');
  rel(fTIFromLv(v.Lv, 8).fTI, (95 * LvHand) / 8 ** 1.05, 0.005, 'fTI(L̄=8)');
  // sayısal denetim: K ≈ 10,0 (A = 23)
  near(ageFactor(23), K, 1e-12);
  near(ageFactor(), 10.0, 0.01);
  // göz aydınlık düzeyi yardımcısı
  const g = eyeIlluminance(scene[0], eye, dir);
  rel(g.E, E, 1e-9, 'E_göz');
  near(g.elev, Math.atan2(8.5, 40) / D2R, 1e-9, 'yükselim');
  near(g.ahead, 40, 1e-9, 'ileri uzaklık');
});

test('K sabiti verilirse yaş çarpanı yerine o kullanılır', () => {
  const scene = one(40, 0, 10, 500);
  const a = veilingLuminance(scene, { x: 0, y: 0, z: 1.5 }, sightDirection(0, 1), { K: 10 });
  const b = veilingLuminance(scene, { x: 0, y: 0, z: 1.5 }, sightDirection(0, 1), { age: 23 });
  rel(a.Lv / b.Lv, 10 / ageFactor(23), 1e-12);
  // yaşlı gözlemcide Lv artar
  assert.ok(veilingLuminance(scene, { x: 0, y: 0, z: 1.5 }, sightDirection(0, 1), { age: 60 }).Lv > b.Lv);
  assert.throws(() => ageFactor(-1), /yaşı/);
});

// ---------------------------------------------------------------- açı sınırları

test('θ < 1,5° kırpılır', () => {
  const eye = { x: 0, y: 0, z: 1.5 };
  const dir = sightDirection(0, 1);
  // bakış çizgisinin 0,5° üstünde, 100 m ileride
  const z = 1.5 + 100 * Math.tan(-0.5 * D2R);
  const scene = one(100, 0, z, 1000);
  const v = veilingLuminance(scene, eye, dir, { detail: true });
  assert.equal(v.clamped, 1);
  assert.ok(v.parts[0].theta < 1.5);
  near(v.parts[0].thetaUsed, 1.5, 1e-12);
  const K = ageFactor();
  rel(v.Lv, (K * v.parts[0].E) / (1.5 * 1.5), 1e-12, 'Lv = K·E/1,5²');
});

test('θ > 60° dışlanır, arkadaki armatür girmez', () => {
  const eye = { x: 0, y: 0, z: 1.5 };
  const dir = sightDirection(0, 1);
  // x = 3, z = 10 → θ ≈ 71,6° + 1° (perdeleme kapalıyken de dışlanır)
  const v = veilingLuminance(one(3, 0, 10), eye, dir, { screen: null });
  assert.equal(v.n, 0);
  assert.equal(v.excluded, 1);
  assert.equal(v.Lv, 0);
  // arkada
  const back = veilingLuminance(one(-40, 0, 10), eye, dir);
  assert.equal(back.n, 0);
  assert.equal(back.excluded, 1);
  // θmax = 80° seçilirse girer
  assert.equal(veilingLuminance(one(3, 0, 10), eye, dir, { screen: null, thetaMax: 80 }).n, 1);
});

test('20° perdeleme sınırı uygulanır', () => {
  const eye = { x: 0, y: 0, z: 1.5 };
  const dir = sightDirection(0, 1);
  const at = (deg) => one(20, 0, 1.5 + 20 * Math.tan(deg * D2R));
  // 25° yükselim: θ ≈ 26° < 60° ama perdelenir
  const v = veilingLuminance(at(25), eye, dir);
  assert.equal(v.n, 0);
  assert.equal(v.screened, 1);
  assert.equal(v.Lv, 0);
  // 19° yükselim girer
  assert.equal(veilingLuminance(at(19), eye, dir).n, 1);
  // perdeleme 30° seçilirse 25° girer
  assert.equal(veilingLuminance(at(25), eye, dir, { screen: 30 }).n, 1);
  assert.equal(TI_DEFAULTS.screen, 20);
});

test('erim (reach) dışındaki armatür girmez', () => {
  const eye = { x: 0, y: 0, z: 1.5 };
  const dir = sightDirection(0, 1);
  const scene = prepareScene([{ x: 40, y: 0, z: 10, typeId: 'T' }, { x: 600, y: 0, z: 10, typeId: 'T' }], [{ id: 'T', ph: isoPh(500) }]);
  assert.equal(veilingLuminance(scene, eye, dir).n, 1);
  assert.equal(veilingLuminance(scene, eye, dir, { reach: 700 }).n, 2);
});

// ---------------------------------------------------------------- fTI bağıntısı ve süreklilik

test('L̄ = 5 sınırında bağıntı değişir ve süreklilik uyarısı çıkar', () => {
  const a = fTIFromLv(0.1, 5), b = fTIFromLv(0.1, 5.0001);
  assert.equal(a.formula, 'low');
  assert.equal(b.formula, 'high');
  assert.ok(a.nearSplit && b.nearSplit);
  // iki bağıntı arasındaki süreksizlik ≈ %2,3
  rel(a.fTIlow / a.fTIhigh, (65 / 5 ** 0.8) / (95 / 5 ** 1.05), 1e-12);
  assert.ok(Math.abs(a.fTIlow / a.fTIhigh - 1) > 0.02);
  assert.equal(fTIFromLv(0.1, 3).nearSplit, false);
  assert.equal(fTIFromLv(0.1, 6).nearSplit, false);
  assert.equal(L_SPLIT, 5);
  assert.throws(() => fTIFromLv(0.1, 0), /pozitif/);
  // yol hesabında uyarı
  const res = computeTI(road(), [{ id: 'T', ph: roadPh() }], { Lavg: 5, LavgMF: 1 });
  assert.ok(hasMsg(res.warnings, '5 cd/m² sınırına yakın'));
  const res2 = computeTI(road(), [{ id: 'T', ph: roadPh() }], { Lavg: 1.5, LavgMF: 1 });
  assert.ok(!hasMsg(res2.warnings, '5 cd/m² sınırına yakın'));
});

// ---------------------------------------------------------------- gözlemci ve yol hesabı

test('gözlemci konumları: perdeleme sınırından başlar, D adımıyla N konum', () => {
  const f = { x0: 0, x1: 40 };
  const obs = tiObserverPositions(f, [{ y0: 0, y1: 3.5 }, { y0: 3.5, y1: 7 }], { H: 10 });
  const { N, D } = longitudinalPoints(0, 40);
  assert.equal(obs.length, 2 * N);
  const back = 8.5 / Math.tan(20 * D2R);
  near(obs[0].x, -back, 1e-9);
  near(obs[1].x - obs[0].x, D, 1e-9);
  near(obs[0].y, 1.75, 1e-12);
  near(obs[N].y, 5.25, 1e-12);
  const rev = tiObserverPositions(f, [{ y0: 0, y1: 3.5 }], { H: 10, direction: -1 });
  near(rev[0].x, 40 + back, 1e-9);
  assert.equal(rev[0].az, 180);
  assert.throws(() => tiObserverPositions(f, [{ y0: 0, y1: 3.5 }], { H: 1 }), /göz yüksekliği/);
});

test('tiReplicate erimi kapsar', () => {
  const rows = [{ H: 10, phase: 0 }];
  const back = 8.5 / Math.tan(20 * D2R);
  const r = tiReplicate(rows, 35, { back, reach: 500, directions: [1] });
  // en uzak gerekli armatür: x0 − back + S + 500
  assert.ok(r.after * 35 >= 35 + 500 - back);
  assert.ok(r.before * 35 >= back);
  const r2 = tiReplicate(rows, 35, { back, reach: 500, directions: [-1] });
  assert.ok(r2.before * 35 >= 500 - back);
});

test('yol hesabı: sonuç nesnesi, iki yön simetrisi, sınıf değeri', () => {
  const types = [{ id: 'T', ph: isoPh(800) }];
  const r = road({ geometry: { H: 10, overhang: 0, tilt: 0, spacing: 35 } });
  const a = computeTI(r, types, { Lavg: 1, LavgMF: 1 });
  assert.equal(a.schema, TI_SCHEMA);
  assert.equal(a.family, 'M');
  assert.equal(a.edition, '2015');
  assert.equal(a.standard, 'EN 13201-3:2015');
  assert.equal(a.fields.length, 1);
  assert.equal(a.fields[0].observers.length, 2 * longitudinalPoints(0, 35).N);
  assert.ok(a.fTI > 0);
  assert.equal(a.fTI, Math.max(...a.fields[0].observers.map((o) => o.fTI)));
  // armatür dizisi x'e göre simetrik, izotrop dağılım → iki yön aynı sonucu verir
  const b = computeTI(r, types, { Lavg: 1, LavgMF: 1, direction: -1 });
  rel(b.fTI, a.fTI, 1e-9, 'ters yön');
  // 500 m erimi için armatür çoğaltılmış olmalı
  assert.ok(a.luminaires >= Math.ceil(500 / 35));
  assert.deepEqual(tiClassValues(a), { fTI: a.fTI });
  assert.ok(hasMsg(a.warnings, 'ilk akıyla'));
  assert.ok(hasMsg(a.warnings, 'gözlemci kuralları'));
});

test('akı kuralı: maintained / initial oranı MF^0,2 (L̄ ≤ 5)', () => {
  const types = [{ id: 'T', ph: roadPh() }];
  const MF = 0.8;
  const i = computeTI(road(), types, { Lavg: 1, MF, fluxRule: 'initial' });
  const m = computeTI(road(), types, { Lavg: 1, MF, fluxRule: 'maintained' });
  rel(m.fTI / i.fTI, MF ** 0.2, 1e-9);
  assert.ok(hasMsg(m.warnings, 'bakımlı akıyla'));
  assert.throws(() => computeTI(road(), types, { Lavg: 1, fluxRule: 'x' }), /akı kuralı/);
});

test('L̄ parıltı sonucundan ya da r-tablosundan alınır', () => {
  const types = [{ id: 'T', ph: roadPh() }];
  const tb = constTable(0.02);
  const lum = computeLuminance(road(), types, tb, { MF: 1 });
  const a = computeTI(road(), types, { luminance: lum });
  const b = computeTI(road(), types, { table: tb });
  const c = computeTI(road(), types, { Lavg: lum.fields[0].Lavg, LavgMF: 1 });
  rel(a.fTI, c.fTI, 1e-12);
  rel(b.fTI, c.fTI, 1e-12);
  near(a.fields[0].Lavg, lum.fields[0].Lavg, 1e-12);
  // bakımlı parıltı sonucu verilirse 'initial' kuralı L̄'yi ilk akıya çevirir
  const lum8 = computeLuminance(road(), types, tb, { MF: 0.8 });
  const d = computeTI(road(), types, { luminance: lum8, MF: 0.8 });
  rel(d.fields[0].Lavg, lum.fields[0].Lavg, 1e-9);
  assert.throws(() => computeTI(road(), types, {}), /r-tablosu gerekli/);
});

test('C / P sınıfı fTI uyum parıltısıyla hesaplanır', () => {
  const types = [{ id: 'T', ph: roadPh() }];
  const m = computeTI(road(), types, { Lavg: 0.7, LavgMF: 1 });
  const c = computeTI(road(), types, { family: 'C', Eavg: 10, q0: 0.07 });
  rel(c.fields[0].Lavg, 0.7, 1e-12);
  rel(c.fTI, m.fTI, 1e-12);
  const p = computeTI(road(), types, { family: 'P', La: 0.7 });
  rel(p.fTI, m.fTI, 1e-12);
  assert.ok(hasMsg(c.warnings, 'uyum parıltısıyla'));
  // q0 r-tablosundan
  const q = computeTI(road(), types, { family: 'C', Eavg: 10, table: lambertTable(0.3) });
  assert.ok(hasMsg(q.warnings, 'q0 r-tablosundan'));
  assert.throws(() => computeTI(road(), types, { family: 'C' }), /uyum parıltısı/);
  assert.throws(() => computeTI(road(), types, { family: 'HS', La: 1 }), /sınıf ailesi/);
  assert.deepEqual(adaptationLuminance({ Eavg: 20, q0: 0.05 }), { La: 1, source: 'q0' });
});

test('sınıf denetimi: fTI ve REI road-rules ölçütleriyle karşılaştırılır', () => {
  const json = structuredClone(DEFAULT_CLASS_RULES_JSON);
  Object.assign(json.baskilar['2015'].aileler.M.siniflar.M3, { fTI: 15, REI: 0.3, L_ort: 1, Uo: 0.4, Ul: 0.6 });
  const rules = normalizeClassRules(json);
  const res = checkClass(rules, 'M3', { L_ort: 1.2, Uo: 0.5, Ul: 0.7, fTI: 10, REI: 0.5 }, { edition: '2015' });
  const row = res.rows.find((r) => r.key === 'fTI');
  assert.ok(row);
  assert.equal(row.limit, 15);
  assert.equal(row.ok, true);
  assert.equal(res.ok, true);
  const bad = checkClass(rules, 'M3', { L_ort: 1.2, Uo: 0.5, Ul: 0.7, fTI: 20, REI: 0.2 }, { edition: '2015' });
  assert.equal(bad.rows.find((r) => r.key === 'fTI').ok, false);
  assert.equal(bad.rows.find((r) => r.key === 'REI').ok, false);
  // şablonda sınırlar boş: '–'
  assert.equal(checkClass(DEFAULT_CLASS_RULES, 'M3', { fTI: 10, REI: 0.5 }, { edition: '2015' }).rows.find((r) => r.key === 'fTI').limit, null);
});

test('hata yolları', () => {
  const types = [{ id: 'T', ph: roadPh() }];
  assert.throws(() => computeTI(road(), types, { Lavg: 1, MF: 0 }), /Bakım katsayısı/);
  assert.throws(() => computeTI(road(), types, { Lavg: -1 }), /pozitif/);
  assert.throws(() => computeTI(road(), types, { Lavg: [1, 2] }), /taşıt yolu sayısına/);
  assert.throws(() => computeTI(road(), types, { Lavg: 1, edition: 'x' }), /baskısı/);
  assert.throws(() => computeTI(road(), types, { Lavg: 1, screen: 0 }), /Perdeleme/);
  assert.throws(() => veilingLuminance(one(40, 0, 10), { x: 0, y: 0, z: 1.5 }, sightDirection(), { thetaMin: 70 }), /Açı sınırları/);
  const pr = computeTI(road({ edition: 'prEN2026' }), types, { Lavg: 1 });
  assert.equal(pr.standard, 'prEN 13201-3:2026');
  assert.ok(hasMsg(pr.warnings, 'taslaktır'));
});

// ---------------------------------------------------------------- REI

test('şerit genişliği kuralı üç farklı yol genişliğinde', () => {
  // W = 6 m, geniş dış alan → W/2 = 3 m
  assert.equal(reiStripWidth(6, 10), 3);
  // W = 12 m, geniş dış alan → 5 m sınırı
  assert.equal(reiStripWidth(12, 10), 5);
  // W = 7 m, 2 m kaldırım → dış genişlik 2 m
  assert.equal(reiStripWidth(7, 2), 2);
  assert.equal(reiStripWidth(7, null), 3.5);
  assert.throws(() => reiStripWidth(0, 1), /pozitif/);
  // aynı kural en kesitten
  const cases = [
    [[{ kind: 'verge', width: 10 }, { kind: 'carriageway', width: 6, lanes: 2 }, { kind: 'verge', width: 10 }], 3],
    [[{ kind: 'verge', width: 10 }, { kind: 'carriageway', width: 12, lanes: 3 }, { kind: 'verge', width: 10 }], 5],
    [[{ kind: 'footway', width: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'footway', width: 2 }], 2],
  ];
  for (const [profile, w] of cases) {
    const L = layoutRoad(road({ profile }));
    const e = edgeStrips(L);
    assert.equal(e.length, 2);
    for (const x of e) { assert.equal(x.w, w); assert.equal(x.assumed, false); near(x.inner.y1 - x.inner.y0, w, 1e-12); near(x.outer.y1 - x.outer.y0, w, 1e-12); }
    // iç şerit taşıt yolunun içinde, dış şerit dışında
    const cw = L.cs.strips[L.cs.carriageways[0]];
    const lo = e.find((x) => x.side === 'lo'), hi = e.find((x) => x.side === 'hi');
    near(lo.inner.y0, cw.y0, 1e-12); near(lo.outer.y1, cw.y0, 1e-12);
    near(hi.inner.y1, cw.y1, 1e-12); near(hi.outer.y0, cw.y1, 1e-12);
  }
});

test('kenar şeritleri: tanımsız dış alan, bitişik taşıt yolları, refüj, açık genişlik', () => {
  // varsayılan yol: yalnız taşıt yolu → iki kenar da varsayılan (engelsiz)
  const e0 = edgeStrips(layoutRoad(road()));
  assert.equal(e0.length, 2);
  assert.ok(e0.every((e) => e.assumed && e.w === 3.5));
  // bitişik iki taşıt yolu: ortak kenar yok
  const adj = edgeStrips(layoutRoad(road({ profile: [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }] })));
  assert.equal(adj.length, 2);
  // refüjlü çift taşıt yolu: 4 kenar; refüj kenarları ayrıca dışlanabilir
  const P = [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'median', width: 3 }, { kind: 'carriageway', width: 7, lanes: 2 }];
  const L = layoutRoad(road({ profile: P }));
  const e4 = edgeStrips(L);
  assert.equal(e4.length, 4);
  assert.equal(e4.filter((e) => e.median).length, 2);
  assert.ok(e4.filter((e) => e.median).every((e) => e.w === 3));
  assert.equal(edgeStrips(L, { medianEdges: false }).length, 2);
  // açık dış genişlik
  const eA = edgeStrips(layoutRoad(road()), { outside: { A: 1, B: 4 } });
  assert.equal(eA.find((e) => e.roadSide === 'A').w, 1);
  assert.equal(eA.find((e) => e.roadSide === 'B').w, 3.5);
  // outside = 0: kenar değerlendirilmez
  assert.equal(edgeStrips(layoutRoad(road()), { outside: 0 }).length, 0);
  const cs = crossSection([{ kind: 'footway', width: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }]);
  assert.deepEqual(outsideWidth(cs, 1, 'lo'), { width: 2, open: true, median: false, adjacent: false });
  // enine noktalar
  const st = stripTransverse(0, 5);
  assert.equal(st.n, 4);
  near(st.ys[0], 0.625, 1e-12);
  assert.equal(stripTransverse(0, 2).n, 2);
});

test('REI düzgün alanda 1, karanlık dış şeritte 0', () => {
  const P = [{ kind: 'verge', width: 10 }, { kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'verge', width: 10 }];
  const types = [{ id: 'T', ph: isoPh(1000) }];
  const r = road({ profile: P });
  // düzgün alan (sabit aydınlık düzeyi)
  const u = computeREI(r, types, { evalPoint: () => 12 });
  assert.equal(u.schema, REI_SCHEMA);
  assert.equal(u.REI, 1);
  assert.ok(u.edges.every((e) => e.REI === 1));
  // gerçek sahne, çok yüksek izotrop armatür → neredeyse düzgün
  const hi = computeREI(road({ profile: P, geometry: { H: 100, overhang: 3.5, spacing: 20 } }), types);
  near(hi.REI, 1, 0.02, 'yüksek armatür');
  // dış şerit karanlık (ışık yalnız taşıt yoluna düşer)
  const L = layoutRoad(r);
  const cw = L.cs.strips[L.cs.carriageways[0]];
  const dark = computeREI(L, types, { visible: (prep, x, y) => y >= cw.y0 - 1e-9 && y <= cw.y1 + 1e-9 });
  assert.equal(dark.REI, 0);
  assert.ok(dark.edges.every((e) => e.Eout === 0 && e.Ein > 0));
  // gerçek yol: 0 < REI, sınıf değeri
  const real = computeREI(r, [{ id: 'T', ph: roadPh() }]);
  assert.ok(real.REI > 0);
  assert.deepEqual(reiClassValues(real), { REI: real.REI });
  assert.equal(reiClassValues(real, 0).REI, real.carriageways[0].REI);
  assert.ok(hasMsg(real.warnings, 'şerit genişliği ve nokta kuralı'));
});

test('REI bakım katsayısından bağımsız, iç şerit sıfırsa null', () => {
  const P = [{ kind: 'footway', width: 3 }, { kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'footway', width: 3 }];
  const types = [{ id: 'T', ph: roadPh() }];
  const a = computeREI(road({ profile: P }), types, { MF: 1 });
  const b = computeREI(road({ profile: P }), types, { MF: 0.7 });
  rel(b.REI, a.REI, 1e-12);
  const z = computeREI(road({ profile: P }), types, { evalPoint: () => 0 });
  assert.equal(z.REI, null);
  assert.ok(hasMsg(z.warnings, 'REI hesaplanamadı'));
  assert.throws(() => computeREI(road(), types, { outside: 0 }), /kenar yok/);
  assert.throws(() => computeREI(road(), types, { MF: 2 }), /Bakım katsayısı/);
  // reiFromEdges el hesabı: dış = 3, iç = 6 → 0,5
  const L = layoutRoad(road({ profile: P }));
  const e = edgeStrips(L);
  const cw = L.cs.strips[L.cs.carriageways[0]];
  const r = reiFromEdges(e, L.field, (p) => (p.y >= cw.y0 && p.y <= cw.y1 ? 6 : 3));
  assert.equal(r.REI, 0.5);
});
