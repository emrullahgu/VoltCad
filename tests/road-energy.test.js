// EN 13201-5 enerji göstergeleri (src/road/en13201-5.js) testleri: D_P, W/km, düzen çarpanları, dimleme dilimleri, D_E,
// yıllık gece saatleri, TEDAŞ denetimi ve tesis kodu. Beklenen değerler elle türetilmiştir (bkz. docs/features/road-energy.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  arrangementFactor, powerDensity, wattsPerKm, luminairesPerKm, switchHourAngle, sunEvents, annualNightSlices,
  normalizeSlices, nightProfile, profileEnergy, energyDensity, tedasPowerCheck, groupCode, installationCode,
  roadPoleGroups, roadEnergy, sliceNames, ENERGY_SCHEMA, CLAUSE, DEFAULT_BREAKS, YEAR_HOURS,
} from '../src/road/en13201-5.js';
import { defaultRoad, layoutRoad } from '../src/road/model.js';
import { evaluateRoadIllum } from '../src/road/en13201-3-illum.js';
import { DEFAULT_TEDAS_PROFILE, normalizeTedasProfile, DEFAULT_TEDAS_PROFILE_JSON } from '../src/road/classes.js';
import { sunsetHourAngle } from '../src/pv/sun.js';

const rel = (a, b, tol = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1e-12, Math.abs(b)), `${msg} beklenen ${b}, bulunan ${a}`);
const road7 = (type = 'single', extra = {}) => ({
  ...defaultRoad(),
  profile: [{ kind: 'carriageway', width: 7, lanes: 2 }],
  arrangement: { type, side: 'A', ...extra },
  geometry: { H: 10, overhang: 1, tilt: 0, spacing: 40, x0: 0 },
});

// ------------------------------------------------------------------ kabul: D_P ve W/km

test('kabul: P = 60 W, S = 40 m, tek taraflı, 7 m, Ē = 15 lx → D_P = 0,01429 W/(lx·m²), 1500 W/km', () => {
  const r = roadEnergy(road7(), { P: 60, Eavg: 15 });
  assert.equal(r.schema, ENERGY_SCHEMA);
  assert.equal(r.n, 1);
  assert.equal(r.A, 280);
  rel(r.DP, 60 / (15 * 280));
  assert.equal(Math.round(r.DP * 1e5) / 1e5, 0.01429);
  rel(r.wPerKm, 1500);
  rel(r.luminairesPerKm, 25);
  assert.equal(r.annual, null);
  assert.ok(r.warnings.some((w) => w.includes('D_E')));
});

test('powerDensity: alt alanların Σ(Ē·A) toplamı', () => {
  rel(powerDensity(120, [{ E: 15, A: 280 }, { E: 5, A: 80 }]), 120 / (4200 + 400));
  assert.throws(() => powerDensity(60, []), /alt alan/);
  assert.throws(() => powerDensity(60, [{ E: 0, A: 10 }]), /D_P tanımsız/);
  assert.throws(() => powerDensity(60, [{ E: 10, A: 0 }]), /Alan pozitif/);
  assert.throws(() => powerDensity(-1, [{ E: 10, A: 1 }]), /Güç/);
});

test('kabul: kaydırılmış ve karşılıklı düzen çarpanları (S başına armatür)', () => {
  assert.equal(arrangementFactor('single'), 1);
  assert.equal(arrangementFactor('opposite'), 2);
  assert.equal(arrangementFactor('staggered'), 2);
  assert.equal(arrangementFactor('median-twin'), 2);
  assert.equal(arrangementFactor('median-twin-opposite'), 4);
  assert.equal(arrangementFactor({ type: 'custom', rows: [{}, {}, {}] }), 3);
  assert.throws(() => arrangementFactor({ type: 'custom', rows: [] }), /sıra yok/);
  assert.throws(() => arrangementFactor('zigzag'), /Bilinmeyen/);
  for (const type of ['staggered', 'opposite']) {
    const r = roadEnergy(road7(type), { P: 60, Eavg: 15 });
    assert.equal(r.n, 2, type);
    rel(r.Psec, 120);
    rel(r.DP, 120 / 4200, 1e-9, type);
    rel(r.wPerKm, 3000, 1e-9, type);
    rel(r.luminairesPerKm, 50, 1e-9, type);
  }
  // düzen çarpanı yerleşimdeki gerçek armatür yoğunluğuyla aynı: bir S aralığına [x0, x0+S) düşen armatür sayısı
  for (const type of ['single', 'opposite', 'staggered']) {
    const L = layoutRoad(road7(type));
    const inField = L.luminaires.filter((l) => l.x >= 0 - 1e-9 && l.x < 40 - 1e-9).length;
    assert.equal(inField, arrangementFactor(type), type);
  }
});

test('wattsPerKm / luminairesPerKm sınırları', () => {
  rel(wattsPerKm({ P: 100, S: 25, n: 2 }), 8000);
  rel(luminairesPerKm({ S: 25, n: 2 }), 80);
  assert.throws(() => wattsPerKm({ P: 0, S: 40 }), /Armatür gücü/);
  assert.throws(() => wattsPerKm({ P: 60, S: 0 }), /Direk aralığı/);
  assert.throws(() => wattsPerKm({ P: 60, S: 40, n: 0 }), /Armatür sayısı/);
});

// ------------------------------------------------------------------ kabul: %50 dimleme, 4 dilim

test('kabul: %50 dimlemede 4 dilimin toplamı (elle)', () => {
  // 4000 h/yıl: akşam 1000 h tam, 22–24 700 h tam, 00–05 1800 h %50, sabah 500 h tam; P = 60 W
  const slices = [{ h: 1000, level: 1 }, { h: 700, level: 1 }, { h: 1800, level: 0.5 }, { h: 500, level: 1 }];
  const r = profileEnergy(60, slices);
  assert.equal(r.perSlice.length, 4);
  rel(r.perSlice[2].E, 60 * 0.5 * 1800);
  const sum = r.perSlice.reduce((a, s) => a + s.E, 0);
  rel(sum, 60 * (1000 + 700 + 500) + 60 * 0.5 * 1800); // 132 000 + 54 000 = 186 000 Wh
  rel(r.E, 186000);
  assert.equal(r.hours, 4000);
  rel(r.equivalentFullHours, 3100);
  // D_E = E / A: 7 m × 40 m bölüm
  rel(energyDensity(r.E, 280), 186000 / 280);
});

test('profileEnergy: p0 taban güç oranı, bekleme gücü, kesirli dilimler', () => {
  // p(k) = p0 + (1 − p0)·k: p0 = 0,1, k = 0,5 → 0,55
  const r = profileEnergy(100, [{ h: 1000, level: 0.5 }], { p0: 0.1 });
  rel(r.perSlice[0].p, 0.55);
  rel(r.E, 55000);
  // bekleme: 0,5 W × (8760 − 1000) h
  const s = profileEnergy(100, [{ h: 1000, level: 1 }], { standby: 0.5 });
  rel(s.standbyE, 0.5 * 7760);
  rel(s.E, 100000 + 3880);
  // kesirli dilimler
  const f = profileEnergy(10, [{ share: 0.5, level: 1 }, { share: 0.5, level: 0 }], { totalHours: 4000 });
  rel(f.E, 20000);
  assert.equal(f.perSlice[1].p, 0);
  assert.throws(() => profileEnergy(10, [{ share: 0.5 }]), /toplam çalışma saati/);
  assert.throws(() => normalizeSlices([{ h: 100, level: 1.2 }]), /Dimleme düzeyi/);
  assert.throws(() => normalizeSlices([{ h: 9000 }]), /Dilim süresi/);
  assert.throws(() => normalizeSlices([{ h: 5000 }, { h: 5000 }]), /aşıyor/);
  assert.throws(() => normalizeSlices([{ level: 1 }]), /eksik/);
  assert.throws(() => normalizeSlices([]), /En az bir/);
  assert.throws(() => profileEnergy(10, [{ h: 1 }], { p0: 1 }), /p0/);
});

// ------------------------------------------------------------------ yıllık gece saatleri (pv/sun.js)

test('switchHourAngle: h0 = 0 iken sunsetHourAngle ile aynı; kutup günü/gecesi', () => {
  for (const [lat, d] of [[41, 23.44], [41, -23.44], [0, 10], [-35, 5]]) rel(switchHourAngle(lat, d, 0), sunsetHourAngle(lat, d), 1e-9);
  assert.equal(switchHourAngle(80, 23, 0), 180);
  assert.equal(switchHourAngle(80, -23, 0), 0);
  // h0 < 0: gün uzar (alacakaranlık anahtarı daha geç açar)
  assert.ok(switchHourAngle(41, 0, -0.833) > switchHourAngle(41, 0, 0));
});

test('sunEvents: ekvatorda gün uzunluğu ≈ 12 h; İstanbul (41°K, 29°D, UTC+3) öğlesi ≈ 13:04 (12 + (45 − 29)/15 h) ± zaman denklemi', () => {
  const e = sunEvents({ year: 2026, month: 3, day: 20 }, { lat: 0, lon: 0, tz: 0, h0: 0 });
  rel(e.dayLength, 12, 0.005);
  const i = sunEvents({ year: 2026, month: 6, day: 21 }, { lat: 41, lon: 29, tz: 3 });
  // 21 Haziran'da zaman denklemi ≈ −1,5 dk → öğle ≈ 13:05
  assert.ok(Math.abs(i.noon - (12 + 16 / 15 + 1.5 / 60)) < 1 / 60, `öğle ${i.noon}`);
  assert.ok(i.dayLength > 15 && i.dayLength < 15.5, `gün ${i.dayLength}`);
});

test('annualNightSlices: dilim toplamı = yıllık gece; günlük (24 − gün uzunluğu) toplamıyla eşleşir', () => {
  const o = { lat: 41, lon: 29, tz: 3, year: 2026 };
  const s = annualNightSlices(o);
  assert.equal(s.hours.length, DEFAULT_BREAKS.length + 1);
  rel(s.hours.reduce((a, b) => a + b, 0), s.total, 1e-12);
  // bağımsız hesap: her günün gece süresi 24 − gün uzunluğu (gün uzunluğu yavaş değiştiğinden ±birkaç saat/yıl)
  let ref = 0;
  for (let d = 0; d < 365; d++) {
    const dt = new Date(Date.UTC(2026, 0, 1 + d));
    ref += 24 - sunEvents({ year: 2026, month: dt.getUTCMonth() + 1, day: dt.getUTCDate() }, o).dayLength;
  }
  assert.ok(Math.abs(s.total - ref) < 3, `${s.total} ~ ${ref}`);
  assert.ok(s.total > 4100 && s.total < 4450, `yıllık ${s.total}`);
  // 22–24 ve 00–05 dilimleri her gece tamamen gecededir (41°K'de en kısa gece ≈ 8,8 h, 20:40–04:35)
  rel(s.hours[1], 2 * 365, 1e-9);
  rel(s.hours[2], 5 * 365, 1e-9);
  // ekvatorda yıllık gece ≈ 12 h × 365 (h0 = 0, kırılmasız)
  const eq = annualNightSlices({ lat: 0, lon: 0, tz: 0, h0: 0, breaks: [] });
  assert.equal(eq.hours.length, 1);
  rel(eq.total, 12 * 365, 0.01);
  // artık yıl
  assert.equal(annualNightSlices({ lat: 41, year: 2028, breaks: [] }).days, 366);
});

test('annualNightSlices: girdi denetimi', () => {
  assert.throws(() => annualNightSlices({ lat: 95 }), /Enlem/);
  assert.throws(() => annualNightSlices({ lat: 41, lon: 200 }), /Boylam/);
  assert.throws(() => annualNightSlices({ lat: 41, tz: 20 }), /Saat dilimi/);
  assert.throws(() => annualNightSlices({ lat: 41, h0: -30 }), /eşiği/);
  assert.throws(() => annualNightSlices({ lat: 41, breaks: [2, 23] }), /artan sırada/);
  assert.throws(() => annualNightSlices({ lat: 41, breaks: [25] }), /0 ile 24/);
  assert.throws(() => annualNightSlices({ lat: 41, year: 1500 }), /Yıl/);
});

test('nightProfile: varsayılan 4 dilim, 00–05 dilimi %50; adlar saat sınırlarından', () => {
  const p = nightProfile({ lat: 41, lon: 29, tz: 3, dim: 0.5 });
  assert.equal(p.length, 4);
  assert.deepEqual(p.map((s) => s.level), [1, 1, 0.5, 1]);
  assert.deepEqual(sliceNames([22, 24, 5]), ['akşam–22:00', '22:00–00:00', '00:00–05:00', '05:00–sabah']);
  assert.equal(p[2].name, '00:00–05:00');
  const lv = nightProfile({ lat: 41, levels: [1, 0.8, 0.5, 0.8] });
  assert.deepEqual(lv.map((s) => s.level), [1, 0.8, 0.5, 0.8]);
  assert.throws(() => nightProfile({ lat: 41, levels: [1, 1] }), /dilim sayısına/);
});

test('roadEnergy: profil ile D_E ve kWh/km; dilim toplamı enerjiye eşit', () => {
  const r = roadEnergy(road7(), { P: 60, Eavg: 15, profile: { lat: 41, lon: 29, tz: 3, dim: 0.5 } });
  const a = r.annual;
  assert.ok(a);
  const sum = a.perSlice.reduce((x, s) => x + s.E, 0);
  rel(a.E, sum, 1e-12);
  rel(a.DE, a.E / 280, 1e-12);
  rel(a.kWhPerKm, (a.E * 25) / 1000, 1e-12); // km'de 25 armatür
  // dimleme enerjiyi azaltır
  const full = roadEnergy(road7(), { P: 60, Eavg: 15, profile: { lat: 41, lon: 29, tz: 3, dim: 1 } });
  assert.ok(full.annual.E > a.E);
  rel(full.annual.E - a.E, 60 * 0.5 * a.perSlice[2].h, 1e-9);
});

test('roadEnergy: evaluateRoadIllum alanlarıyla (MF = 1 uyarısı)', () => {
  const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
  const road = road7();
  const illum = evaluateRoadIllum(road, [{ id: 'T', ph: isoPh(1000) }], { cls: 'C3' });
  const r = roadEnergy(road, { P: 60, illum });
  rel(r.DP, 60 / (illum.fields[0].values.E_ort * 280), 1e-12);
  assert.ok(r.warnings.some((w) => w.includes('MF = 1')));
  assert.throws(() => roadEnergy(road, { P: 60 }), /Ē/);
});

// ------------------------------------------------------------------ TEDAŞ

test('tedasPowerCheck: sınır boşken null + uyarı; dolu profilde karşılaştırma', () => {
  const n = tedasPowerCheck(1500, DEFAULT_TEDAS_PROFILE);
  assert.equal(n.ok, null);
  assert.equal(n.limit, null);
  assert.ok(n.warnings.some((w) => w.includes('w_km_ust_sinir')));
  const j = JSON.parse(JSON.stringify(DEFAULT_TEDAS_PROFILE_JSON));
  j.enerji.w_km_ust_sinir = 2000; // test için uydurma sayı; TEDAŞ değeri DEĞİLDİR
  j.dogrulandi = true;
  const prof = normalizeTedasProfile(j);
  assert.equal(tedasPowerCheck(1500, prof).ok, true);
  assert.equal(tedasPowerCheck(2500, prof).ok, false);
  assert.equal(tedasPowerCheck(1500, prof).warnings.length, 0);
  assert.equal(roadEnergy(road7('opposite'), { P: 60, Eavg: 15, tedas: prof }).tedas.ok, false);
});

// ------------------------------------------------------------------ kabul: tesis kodu

test('kabul: tesis kodu biçimi "S3-12-1 / S2-10-0"', () => {
  assert.equal(installationCode([{ tip: 'S3', H: 12, kol: 1 }, { tip: 'S2', H: 10, kol: 0 }]), 'S3-12-1 / S2-10-0');
  // aynı gruplar bir kez yazılır, sıra korunur
  assert.equal(installationCode([{ tip: 'S3', H: 12, kol: 1 }, { tip: 'S2', H: 10, kol: 0 }, { tip: 'S3', H: 12, kol: 1 }]), 'S3-12-1 / S2-10-0');
  assert.equal(groupCode({ tip: 'A1', H: 7.5, kol: 2 }), 'A1-7.5-2');
  assert.equal(groupCode({ tip: 'S3', H: 12, kol: 1 }, '{H}m/{tip}x{kol}'), '12m/S3x1');
  assert.throws(() => groupCode({ tip: 'S 3', H: 12, kol: 1 }), /Armatür kodu/);
  assert.throws(() => groupCode({ tip: 'S3', H: 0, kol: 1 }), /Direk yüksekliği/);
  assert.throws(() => groupCode({ tip: 'S3', H: 10, kol: 1.5 }), /kol/);
  assert.throws(() => installationCode([]), /en az bir/);
});

test('roadPoleGroups: refüjde çift konsol tek direk (kol 2); yan sıralar ayrı', () => {
  const med = {
    ...defaultRoad(),
    profile: [{ kind: 'carriageway', width: 7, lanes: 2 }, { kind: 'median', width: 2 }, { kind: 'carriageway', width: 7, lanes: 2 }],
    arrangement: { type: 'median-twin-opposite' },
    geometry: { H: 12, overhang: 1, tilt: 0, spacing: 40, x0: 0 },
  };
  const g = roadPoleGroups(med, { tip: 'S3' });
  assert.deepEqual(g[0], { tip: 'S3', H: 12, kol: 2 });
  assert.equal(g.length, 3);
  assert.equal(installationCode(g), 'S3-12-2 / S3-12-1');
  assert.equal(installationCode(roadPoleGroups(med, { tip: { median: 'S3', A: 'S2', B: 'S2' }, kol: 0 })), 'S3-12-2 / S2-12-0');
  assert.equal(roadEnergy(road7(), { P: 60, Eavg: 15, tip: 'S3' }).code, 'S3-10-1');
});

test('kaynak maddeleri işaretli ve "doğrulanmalı" taşıyor', () => {
  for (const k of ['dp', 'de', 'tedas', 'code', 'hours']) assert.ok(typeof CLAUSE[k] === 'string' && CLAUSE[k].length > 10, k);
  assert.ok(CLAUSE.dp.includes('13201-5'));
  assert.ok(CLAUSE.tedas.includes('13–15'));
  assert.equal(YEAR_HOURS, 8760);
});
