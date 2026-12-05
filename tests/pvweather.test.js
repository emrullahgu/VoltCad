// İklim verisi, ayrıştırma, transpozisyon, ufuk ve IAM (src/pv/{weather,decomp,transpose,horizon,iam}.js)
// Başvuru vektörleri: pvlib-python tests/test_irradiance.py ve tests/test_iam.py (BSD-3-Clause, © pvlib python Developers)
// fikstürleri — Tucson AZ (32,2° K, −111° D), 24.06.2014 00/06/12/18 h (US/Arizona), eğim 40°, yüzey azimutu 180°.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraRadiation, clearnessIndex, erbs, erbsDiffuseFraction, erbsSeries, closure, dayOfYearUtc } from '../src/pv/decomp.js';
import {
  isotropic, haydavies, perez, perezBin, poaComponents, groundDiffuse, aoi, aoiProjection, airmassRelative, totalIrradiance,
  makeIam, solarPositions, completeComponents, poaSeries, SURFACE_ALBEDO,
} from '../src/pv/transpose.js';
import { iamAshrae, iamMartinRuiz, iamPhysical, iamFunction, iamMartinRuizDiffuse, iamDiffuseIntegrated } from '../src/pv/iam.js';
import {
  normalizeHorizon, flatHorizon, horizonElevation, beamVisible, horizonMask, skyViewFactor, parseHorizon, manualHorizon, packHorizon, unpackHorizon,
} from '../src/pv/horizon.js';
import { parseEpw, parsePvgisTmyCsv, parsePvgisTmyJson, parseWeatherCsv, parseWeather, detectWeatherFormat, parseTimeStamp, weatherSummary, packWeather, unpackWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { registerWeatherSource, getWeather } from '../src/ext-api.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const rel = (a, b, r, msg = '') => assert.ok(Math.abs(a - b) <= r * Math.max(Math.abs(b), 1e-9), `${msg} ${a} ≉ ${b} (±%${r * 100})`);

// pvlib fikstürleri
const GHI = [0, 79.73860422, 1042.48031487, 257.20751138];
const DNI = [0, 316.1949056, 939.95469881, 646.22886049];
const DHI = [0, 40.46149818, 118.45831879, 62.03376265];
const APP_ZEN = [124.0390863, 82.85457044, 10.56413562, 72.41687122];
const ZEN = [124.0390863, 82.97705621, 10.56725766, 72.46903556];
const AZ = [352.69550699, 66.71410338, 144.76567754, 287.04104128];
const DNI_ET = 1321.1655834833093;
const AM = [NaN, 7.58831596, 1.01688136, 3.27930443];

test('Atmosfer dışı ışınım (Spencer) ve Kasten-Young hava kütlesi pvlib fikstürüyle aynı', () => {
  near(extraRadiation(175), DNI_ET, 1e-9, 'I0(24 Haziran)');
  near(extraRadiation(1), 1366.1 * 1.03505, 1e-6);
  assert.ok(Number.isNaN(airmassRelative(APP_ZEN[0])));
  for (let i = 1; i < 4; i++) near(airmassRelative(APP_ZEN[i]), AM[i], 1e-6, `AM[${i}]`);
  near(airmassRelative(0), 1 / (1 + 0.50572 * 96.07995 ** -1.6364), 1e-12);
  near(airmassRelative(60, 'simple'), 2, 1e-12);
  assert.ok(airmassRelative(60, 'kasten1966') > 1.99 && airmassRelative(60, 'kasten1966') < 2);
  assert.equal(dayOfYearUtc(Date.UTC(2014, 5, 24, 12)), 175);
  assert.equal(dayOfYearUtc(Date.UTC(2024, 11, 31, 23)), 366);
});

test('Güneş konumu (sun.js) pvlib ephem fikstürüyle uyumlu (zenit ±0,02°, azimut ±0,05°)', () => {
  [0, 6, 12, 18].forEach((hr, i) => {
    const s = sunPosition({ year: 2014, month: 6, day: 24, hour: hr, tz: -7 }, 32.2, -111, { refraction: false });
    near(s.zenith, ZEN[i], 0.02, `zenit ${hr} h`);
    near(s.azimuth, AZ[i], 0.05, `azimut ${hr} h`); // zenite yakın (θz ≈ 10,6°) azimut hassas
  });
});

test('İzotropik gök yaygını (pvlib test_isotropic_series)', () => {
  const exp = [0, 35.728402, 104.601328, 54.777191];
  DHI.forEach((d, i) => near(isotropic(40, d), exp[i], 1e-4));
});

test('Hay-Davies (pvlib test_haydavies, MATLAB 1.4 değerleri)', () => {
  const exp = [0, 27.1775, 102.9949, 33.1909];
  DHI.forEach((d, i) => near(haydavies(40, 180, d, DNI[i], DNI_ET, APP_ZEN[i], AZ[i]), exp[i], 1e-3, `adım ${i}`));
  const c = haydavies(40, 180, DHI[2], DNI[2], DNI_ET, APP_ZEN[2], AZ[2], { returnComponents: true });
  near(c.isotropic + c.circumsolar, c.sky_diffuse, 1e-9);
  const blocked = haydavies(40, 180, DHI[2], DNI[2], DNI_ET, APP_ZEN[2], AZ[2], { returnComponents: true, beamVisible: false });
  assert.equal(blocked.circumsolar, 0);
  near(blocked.isotropic, c.isotropic, 1e-12);
});

test('Perez 1990 (pvlib test_perez / test_perez_components) ±%0,5', () => {
  const exp = [0, 31.46046871, NaN, 45.45539877];
  const comps = { isotropic: [0, 26.84138589, NaN, 31.72696071], circumsolar: [0, 0, NaN, 4.47966439], horizon: [0, 4.62212181, NaN, 9.25316454] };
  const dni = [...DNI]; dni[2] = NaN;
  for (let i = 0; i < 4; i++) {
    const v = perez(40, 180, DHI[i], dni[i], DNI_ET, APP_ZEN[i], AZ[i], AM[i], { returnComponents: true });
    if (i === 2) { assert.ok(Number.isNaN(v.sky_diffuse), 'DNI NaN → NaN'); continue; }
    if (i === 0) { assert.equal(v.sky_diffuse, 0); continue; }
    rel(v.sky_diffuse, exp[i], 0.005, `sky ${i}`);
    rel(v.isotropic, comps.isotropic[i], 0.005, `iso ${i}`);
    near(v.circumsolar, comps.circumsolar[i], Math.max(0.005 * comps.circumsolar[i], 1e-9), `circ ${i}`);
    rel(v.horizon, comps.horizon[i], 0.005, `hor ${i}`);
    near(v.isotropic + v.circumsolar + v.horizon, v.sky_diffuse, 1e-9);
  }
  // ε kutuları (Perez 1990 tablo 1; alt sınır dahil, pvlib np.digitize ile aynı)
  assert.equal(perezBin(1.0), 0); assert.equal(perezBin(1.0649), 0); assert.equal(perezBin(1.065), 1); assert.equal(perezBin(1.07), 1);
  assert.equal(perezBin(2.8839), 5); assert.equal(perezBin(7), 7); assert.equal(perezBin(NaN), 0);
  // hava kütlesi tanımsız: pvlib 0 verir; burada DHI > 0 ise izotropik değer (belgelenmiş sapma), istenirse 0
  near(perez(30, 180, 50, 0, DNI_ET, 91, 90, NaN), isotropic(30, 50), 1e-12);
  assert.equal(perez(30, 180, 50, 0, DNI_ET, 91, 90, NaN, { perezNightIsotropic: false }), 0);
});

test('POA bileşenleri (pvlib test_poa_components, kum albedosu 0,4) ±%0,5', () => {
  const exp = [
    [0, 0, 0, 0, 0],
    [35.19456561, 0, 35.19456561, 31.4635077, 3.73105791],
    [956.18253696, 798.31939281, 157.86314414, 109.08433162, 48.77881252],
    [90.99624896, 33.50143401, 57.49481495, 45.45978964, 12.03502531],
  ];
  assert.equal(SURFACE_ALBEDO.sand, 0.4);
  for (let i = 0; i < 4; i++) {
    const a = aoi(40, 180, APP_ZEN[i], AZ[i]);
    const sky = perez(40, 180, DHI[i], DNI[i], DNI_ET, APP_ZEN[i], AZ[i], AM[i]);
    const r = poaComponents(a, DNI[i], sky, groundDiffuse(40, GHI[i], SURFACE_ALBEDO.sand));
    const [g, b, d, s, gr] = exp[i];
    const tol = (x) => Math.max(0.005 * Math.abs(x), 1e-6);
    near(r.poa_global, g, tol(g), `global ${i}`); near(r.poa_direct, b, tol(b), `direct ${i}`); near(r.poa_diffuse, d, tol(d), `diffuse ${i}`);
    near(r.poa_sky_diffuse, s, tol(s), `sky ${i}`); near(r.poa_ground_diffuse, gr, 1e-6, `ground ${i}`);
    // totalIrradiance aynı sonucu verir
    const t = totalIrradiance({ tilt: 40, surfAz: 180, zenith: APP_ZEN[i], azimuth: AZ[i], ghi: GHI[i], dni: DNI[i], dhi: DHI[i], dniExtra: DNI_ET, airmass: AM[i], albedo: 0.4, model: 'perez' });
    near(t.poa_global, r.poa_global, 1e-9);
  }
  near(aoiProjection(0, 180, 30, 77), Math.cos(30 * Math.PI / 180), 1e-12);
  near(aoi(90, 180, 90, 180), 0, 1e-6);
});

test('Erbs ayrıştırması (pvlib test_erbs)', () => {
  const r = [erbs(0, 120, 1), erbs(50, 85, 1), erbs(1000, 10, 1), erbs(1000, 10, 171)];
  near(r[0].dni, 0, 1e-12); near(r[0].dhi, 0, 1e-12); near(r[0].kt, 0, 1e-12);
  near(r[1].dni, 96.7192672, 1e-5); near(r[1].dhi, 41.5703604, 1e-5); near(r[1].kt, 0.405723511, 1e-7);
  near(r[2].dni, 794.205651, 1e-4); near(r[2].dhi, 217.860117, 1e-4);
  near(r[3].dni, 842.001477, 1e-3); near(r[3].dhi, 170.790728, 1e-3);
  // kapanış: GHI = DNI·cosθz + DHI
  for (const [g, z, d] of [[50, 85, 1], [1000, 10, 1], [1000, 10, 171]]) { const x = erbs(g, z, d); near(x.dni * Math.cos(z * Math.PI / 180) + x.dhi, g, 1e-9); }
  // geçersiz: θz > 87° → DNI 0, DHI = GHI
  const lo = erbs(20, 88, 100); assert.equal(lo.dni, 0); assert.equal(lo.dhi, 20);
  assert.equal(erbsDiffuseFraction(0.1), 1 - 0.009);
  assert.equal(erbsDiffuseFraction(0.9), 0.165);
  near(clearnessIndex(100, 89.9, 1367), 100 / (1367 * 0.065), 1e-12);
  assert.equal(clearnessIndex(5000, 0, 1367), 2);
  const s = erbsSeries([50, 1000], [85, 10], [Date.UTC(2019, 0, 1, 7), Date.UTC(2019, 0, 1, 12)]);
  near(s.dni[0], 96.7192672, 1e-5); near(s.dhi[1], 217.860117, 1e-4);
  const c = closure({ ghi: 500, dni: 600 }, 60); near(c.dhi, 200, 1e-9);
  const c2 = closure({ dni: 600, dhi: 200 }, 60); near(c2.ghi, 500, 1e-9);
  const c3 = closure({ ghi: 500, dhi: 200 }, 60); near(c3.dni, 600, 1e-9);
});

test('IAM: ASHRAE, Martin-Ruiz, fizik tabanlı (pvlib test_iam değerleri)', () => {
  near(iamAshrae(45), 1 - 0.05 * (Math.SQRT2 - 1), 1e-12);
  assert.equal(iamAshrae(0), 1); assert.equal(iamAshrae(90), 0); assert.equal(iamAshrae(-95), 0);
  assert.equal(iamAshrae(89.9, 0.05), 0, 'negatif değer 0’a kırpılır');
  assert.ok(Number.isNaN(iamAshrae(NaN)));
  // pvlib test_physical: aoi = 22,5 / 45 / 67,5 → 0,99926198 / 0,98797788 / 0,8893998
  near(iamPhysical(22.5), 0.99926198, 1e-7); near(iamPhysical(45), 0.98797788, 1e-7); near(iamPhysical(-67.5), 0.8893998, 1e-7);
  assert.equal(iamPhysical(0), 1); assert.equal(iamPhysical(90), 0);
  // Martin-Ruiz: normalize, simetrik, monoton
  assert.equal(iamMartinRuiz(0), 1); assert.equal(iamMartinRuiz(90), 0);
  near(iamMartinRuiz(60), (1 - Math.exp(-0.5 / 0.16)) / (1 - Math.exp(-1 / 0.16)), 1e-12);
  near(iamMartinRuiz(-45), iamMartinRuiz(45), 1e-15);
  let prev = 1.0001; for (let a = 0; a <= 90; a += 5) { const v = iamMartinRuiz(a); assert.ok(v <= prev); prev = v; }
  assert.throws(() => iamMartinRuiz(10, 0));
  assert.equal(iamFunction('none')(80), 1);
  assert.throws(() => iamFunction('bilinmez'));
});

test('IAM yaygın: Martin-Ruiz kapalı biçim ↔ sayısal yarıküre integrali; simetri', () => {
  for (const t of [0, 20, 40, 60, 90]) {
    const cf = iamMartinRuizDiffuse(t), num = iamDiffuseIntegrated((a) => iamMartinRuiz(a), t, 90);
    near(cf.sky, num.sky, 0.012, `gök ${t}°`);
    if (t >= 20) near(cf.ground, num.ground, 0.012, `zemin ${t}°`);
  }
  const v = iamDiffuseIntegrated((a) => iamAshrae(a), 90, 60); near(v.sky, v.ground, 1e-9, 'düşey düzlemde gök = zemin');
  assert.equal(iamMartinRuizDiffuse(0).ground, 0);
  assert.equal(iamDiffuseIntegrated(() => 1, 35, 30).sky, 1);
  const pack = makeIam('ashrae', {}, 30);
  assert.ok(pack.sky > 0.9 && pack.sky < 1 && pack.ground > 0.5 && pack.ground < pack.sky);
  assert.equal(makeIam('none'), null);
});

// -------------------------------------------------------------- ufuk
test('Ufuk: profil ara değeri, sabit ufuk, maske ve gök görüş faktörü', () => {
  const h = normalizeHorizon([[0, 5], [90, 15], [180, 3], [270, 9], [360, 7]]);
  assert.deepEqual(h.az, [0, 90, 180, 270]); assert.equal(h.el[0], 7, '0 ve 360 aynı nokta: en yüksek alınır');
  near(horizonElevation(h, 45), 11, 1e-12); near(horizonElevation(h, 315), 8, 1e-12); near(horizonElevation(h, -45), 8, 1e-12);
  near(horizonElevation(h, 135), 9, 1e-12);
  const f = flatHorizon(10);
  assert.equal(horizonElevation(f, 123), 10);
  assert.equal(beamVisible(f, 9.9, 100), false); assert.equal(beamVisible(f, 10.1, 100), true); assert.equal(beamVisible(null, 0.5, 10), true);
  assert.equal(beamVisible(null, -0.5, 10), false);
  assert.deepEqual([...horizonMask(f, [5, 15, -3], [90, 180, 0])], [0, 1, 0]);
  near(skyViewFactor(flatHorizon(0)), 1, 1e-12);
  near(skyViewFactor(f), Math.cos(10 * Math.PI / 180) ** 2, 1e-9);
  assert.deepEqual(unpackHorizon(packHorizon(h)).el, h.el);
  assert.equal(unpackHorizon(null), null);
});

test('Ufuk dosyaları: PVGIS printhorizon CSV/JSON, tek sütun, iki sütun, elle', () => {
  // Kurgusal örnek (PVGIS printhorizon CSV biçimi; değerler uydurmadır)
  const pvgis = [
    'Latitude (decimal degrees):\t39.900', 'Longitude (decimal degrees):\t32.800', '', '',
    'A\tH_hor\tA_sun(w)\tH_sun(w)\tA_sun(s)\tH_sun(s)',
    '-180.0\t2.0\t-121.2\t0.0\t-58.2\t0.0', '-90.0\t12.0\t-110.0\t5.0\t-50.0\t10.0', '0.0\t4.0\t0.0\t26.6\t0.0\t73.6',
    '90.0\t6.0\t110.0\t5.0\t50.0\t10.0', '180.0\t2.0\t121.2\t0.0\t58.2\t0.0', '',
    'A: Azimuth (0 = S, 90 = W, -90 = E) (degree)', 'PVGIS (c) European Union, 2001-2024',
  ].join('\n');
  const h = parseHorizon(pvgis);
  assert.equal(h.source, 'pvgis');
  near(horizonElevation(h, 90), 12, 1e-9, 'doğu (PVGIS −90)'); near(horizonElevation(h, 180), 4, 1e-9, 'güney (PVGIS 0)');
  near(horizonElevation(h, 270), 6, 1e-9, 'batı'); near(horizonElevation(h, 0), 2, 1e-9, 'kuzey');
  const j = parseHorizon(JSON.stringify({ outputs: { horizon_profile: [{ A: -180, H_hor: 1 }, { A: -90, H_hor: 8 }, { A: 0, H_hor: 3 }, { A: 90, H_hor: 5 }] } }));
  near(horizonElevation(j, 90), 8, 1e-9);
  const one = parseHorizon('5\n10\n15\n20\n');
  near(horizonElevation(one, 90), 10, 1e-9); near(horizonElevation(one, 270), 20, 1e-9); assert.equal(one.source, 'pvgis-user');
  const two = parseHorizon('azimut;yukseklik\n0;1\n90;9,5\n180;2\n270;3\n');
  near(horizonElevation(two, 90), 9.5, 1e-9);
  const sth = parseHorizon('az,el\n-90,11\n0,2\n90,4\n180,1\n', { convention: 'south' });
  near(horizonElevation(sth, 90), 11, 1e-9);
  const m = manualHorizon('0:5, 90:12, 180:3, 270:8');
  near(horizonElevation(m, 90), 12, 1e-9);
  assert.equal(horizonElevation(manualHorizon('10'), 33), 10);
  assert.equal(horizonElevation(manualHorizon(7.5), 33), 7.5);
  assert.equal(manualHorizon(''), null);
  assert.throws(() => manualHorizon('0-5'), /okunamadı/);
  assert.throws(() => parseHorizon(''), /boş/);
  assert.throws(() => parseHorizon('başlık\nyok'), /sayısal/);
});

test('Kabul: ufuk 10° iken güneş 10° altındayken direkt bileşen 0, üstündeyken > 0', () => {
  const f = flatHorizon(10);
  const lat = 39.93, lon = 32.86;
  let low = 0, high = 0;
  for (let m = 0; m < 24 * 60; m += 10) {
    const ms = Date.UTC(2023, 5, 21, 0, m) - 3 * 3600000;
    const s = sunPosition(ms, lat, lon);
    if (s.elevation <= 0) continue;
    const r = totalIrradiance({ tilt: 30, surfAz: 180, zenith: s.zenith, azimuth: s.azimuth, elevation: s.elevation, ghi: 600, dni: 700, dhi: 120, doy: 172, model: 'perez', horizon: f });
    if (s.elevation < 10) { low++; assert.equal(r.poa_direct, 0, `yükselti ${s.elevation.toFixed(2)}°`); assert.equal(r.poa_circumsolar, 0); assert.equal(r.beam_visible, false); } else if (s.elevation > 10 && r.aoi < 89) { high++; assert.ok(r.poa_direct > 0); }
  }
  assert.ok(low >= 8 && high > 50, `alçak ${low}, yüksek ${high}`);
});

// -------------------------------------------------------------- iklim dosyaları
/** Kurgusal EPW üretir (gerçek istasyon verisi değildir) */
function makeEpw({ year = 2005, leap = false, sub = 1 } = {}) {
  const head = [
    'LOCATION,Ornekkent,-,TUR,Kurgusal,000000,39.93,32.86,3.0,900.0',
    'DESIGN CONDITIONS,0', 'TYPICAL/EXTREME PERIODS,0', 'GROUND TEMPERATURES,0', 'HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0',
    'COMMENTS 1,Kurgusal test verisi', 'COMMENTS 2,', `DATA PERIODS,1,${sub},Data,Sunday, 1/ 1,12/31`,
  ];
  const rows = [];
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  for (let mo = 1; mo <= 12; mo++) for (let d = 1; d <= days[mo - 1]; d++) for (let hr = 1; hr <= 24; hr++) for (let k = 1; k <= sub; k++) {
    const minute = sub === 1 ? 60 : (60 / sub) * k;
    const ghi = hr >= 7 && hr <= 18 ? Math.round(500 * Math.sin(((hr - 6.5) / 12) * Math.PI)) : 0;
    const f = [year, mo, d, hr, minute, '?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9?9?9', 10.5, 2.0, 60, 91000, 9999, 9999, 300, ghi, 9999, 9999, 999999, 999999, 999999, 9999, 180, 3.2, 5, 5, 20, 77777, 9, 999999999, 10, 0.1, 0, 88, 0.2, 0, 1];
    if (mo === 1 && d === 1 && hr === 12) f[13] = 9999; // eksik GHI
    rows.push(f.join(','));
  }
  return [...head, ...rows].join('\r\n');
}

test('EPW okuyucu: konum, zaman (aralık ortası, yerel standart saat), eksik değer kodları, birim', () => {
  const w = parseEpw(makeEpw());
  assert.equal(w.source, 'epw'); assert.equal(w.n, 8760); assert.equal(w.stepMin, 60);
  assert.equal(w.meta.lat, 39.93); assert.equal(w.meta.lon, 32.86); assert.equal(w.meta.tz, 3); assert.equal(w.meta.elev, 900);
  assert.equal(w.meta.coercedYear, 2023); assert.deepEqual(w.meta.years, [2005]);
  // satır 1: 1 Ocak saat 1 → 00:00–01:00 yerel; güneş konumu 00:30 yerel = 31 Aralık 21:30 UTC
  assert.equal(w.t[0], Date.UTC(2023, 0, 1, 0, 30) - 3 * 3600000);
  assert.equal(w.t[11] - w.t[0], 11 * 3600000);
  assert.ok(Number.isNaN(w.ghi[11]), 'GHI 9999 eksik'); assert.ok(Number.isNaN(w.dni[0])); assert.ok(Number.isNaN(w.dhi[0]));
  assert.equal(w.ghi[12], Math.round(500 * Math.sin((6.5 / 12) * Math.PI)));
  assert.equal(w.pressure[0], 910, 'Pa → hPa'); assert.equal(w.tAir[0], 10.5); assert.equal(w.ws[0], 3.2); near(w.albedo[0], 0.2, 1e-12);
  assert.equal(w.missing.ghi, 1); assert.equal(w.missing.dni, 8760);
  assert.equal(detectWeatherFormat(makeEpw().slice(0, 200)), 'epw');
  const keep = parseEpw(makeEpw(), { coerceYear: false });
  assert.equal(new Date(keep.t[100] + 3 * 3600000).getUTCFullYear(), 2005);
  const leap = parseEpw(makeEpw({ year: 2004, leap: true }));
  assert.equal(leap.n, 8784); assert.equal(leap.meta.coercedYear, 2024);
  const sub = parseEpw(makeEpw({ sub: 4 }));
  assert.equal(sub.stepMin, 15); assert.equal(sub.t[0], Date.UTC(2023, 0, 1, 0, 7, 30) - 3 * 3600000);
  assert.throws(() => parseEpw('merhaba'), /LOCATION/);
});

/** Kurgusal PVGIS TMY CSV (biçim örneği; değerler uydurmadır) */
function makePvgisCsv() {
  const head = ['Latitude (decimal degrees): 39.930', 'Longitude (decimal degrees): 32.860', 'Elevation (m): 900', 'Irradiance Time Offset (h): 0.1667',
    'month,year', '1,2010', '2,2012', '3,2015', '4,2011', '5,2009', '6,2018', '7,2016', '8,2013', '9,2014', '10,2017', '11,2019', '12,2020',
    'time(UTC),T2m,RH,G(h),Gb(n),Gd(h),IR(h),WS10m,WD10m,SP'];
  const rows = [];
  for (let hr = 0; hr < 24; hr++) {
    const g = hr >= 5 && hr <= 14 ? 400 : 0;
    rows.push(`201001${String(15).padStart(2, '0')}:${String(hr).padStart(2, '0')}10,${(-2 + hr / 4).toFixed(2)},80.0,${g},${g ? 500 : 0},${g ? 120 : 0},250.0,2.5,180,${hr === 3 ? '' : 91200}`);
  }
  return [...head, ...rows, 'T2m: 2-m air temperature (degree Celsius)', 'PVGIS (c) European Union, 2001-2024'].join('\r\n');
}

test('PVGIS TMY CSV ve JSON okuyucu: UTC anlık zaman, ay-yıl tablosu, atıf', () => {
  const txt = makePvgisCsv();
  assert.equal(detectWeatherFormat(txt), 'pvgis-csv');
  const w = parsePvgisTmyCsv(txt);
  assert.equal(w.n, 24); assert.equal(w.stamp, 'instant'); assert.equal(w.meta.lat, 39.93); assert.equal(w.meta.elev, 900);
  assert.equal(w.meta.irradianceTimeOffsetH, 0.1667); assert.equal(w.meta.monthYears.length, 12);
  assert.match(w.meta.attribution, /European Union/);
  assert.equal(w.t[0], Date.UTC(2023, 0, 15, 0, 10)); assert.equal(w.ghi[6], 400); assert.equal(w.dni[6], 500); assert.equal(w.dhi[6], 120);
  assert.equal(w.pressure[0], 912); assert.ok(Number.isNaN(w.pressure[3]));
  assert.ok(w.warnings.some((x) => /Kayıt sayısı 24/.test(x)));
  const json = { inputs: { location: { latitude: 39.93, longitude: 32.86, elevation: 900 } }, outputs: { months_selected: [{ month: 1, year: 2010 }], tmy_hourly: [{ 'time(UTC)': '20100115:1210', T2m: 5, 'G(h)': 450, 'Gb(n)': 600, 'Gd(h)': 100, WS10m: 1, SP: 91000 }] } };
  const wj = parsePvgisTmyJson(JSON.stringify(json));
  assert.equal(wj.n, 1); assert.equal(wj.t[0], Date.UTC(2023, 0, 15, 12, 10)); assert.equal(wj.dni[0], 600);
  assert.equal(parseWeather(JSON.stringify(json), 'tmy.json').source, 'pvgis-tmy');
  assert.throws(() => parsePvgisTmyCsv('time,G(i),H_sun,T2m\n20200101:0010,0,0,1'), /eğik düzlem/);
});

test('Genel CSV: Türkçe başlık, noktalı virgül + ondalık virgül, zaman dilimi, etiket kaydırma', () => {
  const csv = ['# kurgusal örnek', 'Tarih Saat;Küresel ışınım (W/m2);Sıcaklık (°C);Rüzgar hızı', '01.06.2023 12:00;812,5;24,1;3,2', '01.06.2023 13:00;790;25;3', '01.06.2023 14:00;-3;25,5;2'].join('\n');
  const w = parseWeatherCsv(csv, { lat: 39.9, lon: 32.8, tz: 3, stamp: 'start' });
  assert.equal(w.n, 3); assert.equal(w.stepMin, 60);
  assert.equal(w.ghi[0], 812.5); assert.equal(w.tAir[0], 24.1); assert.equal(w.ws[1], 3);
  assert.equal(w.ghi[2], 0, 'negatif → 0'); assert.ok(w.warnings.some((x) => /negatif/.test(x)));
  assert.equal(w.t[0], Date.UTC(2023, 5, 1, 12, 30) - 3 * 3600000, 'aralık başı → orta');
  assert.equal(w.meta.columns.ghi, 'Küresel ışınım (W/m2)');
  // ISO + Z, virgül ayraçlı, DNI/DHI
  const c2 = 'time,ghi,dni,dhi,temp_air,albedo\n2023-06-01T09:00:00Z,500,600,100,20,22\n2023-06-01T10:00:00Z,600,700,110,21,22\n';
  const w2 = parseWeatherCsv(c2, { lat: 39.9, lon: 32.8, stamp: 'instant' });
  assert.equal(w2.t[0], Date.UTC(2023, 5, 1, 9)); near(w2.albedo[0], 0.22, 1e-12, 'yüzde → oran');
  // zaman sütunu yok: ardışık seri
  const c3 = 'ghi;dhi\n0;0\n100;50\n';
  const w3 = parseWeatherCsv(c3, { lat: 39.9, lon: 32.8, tz: 3, year: 2022, stamp: 'center' });
  assert.equal(w3.t[1], Date.UTC(2022, 0, 1, 1) - 3 * 3600000); assert.ok(w3.warnings.some((x) => /Zaman sütunu yok/.test(x)));
  // elle eşleme
  const w4 = parseWeatherCsv('t,A,B\n2023-01-01 10:00,300,5\n', { lat: 1, lon: 1, map: { time: 't', ghi: 'A', tAir: 'B' }, stamp: 'instant' });
  assert.equal(w4.ghi[0], 300); assert.equal(w4.tAir[0], 5);
  assert.throws(() => parseWeatherCsv('a,b\n1,2\n', { lat: 1, lon: 1 }), /Işınım sütunu/);
  assert.throws(() => parseWeatherCsv('1,2\n3,4\n'), /başlık/);
  const nolat = parseWeatherCsv('ghi\n100\n200\n');
  assert.ok(nolat.warnings.some((x) => /Enlem/.test(x)));
});

test('Zaman damgası çözümleyici', () => {
  assert.equal(parseTimeStamp('2023-03-05 06:30', 3), Date.UTC(2023, 2, 5, 3, 30));
  assert.equal(parseTimeStamp('2023-03-05T06:30:00+02:00', 3), Date.UTC(2023, 2, 5, 4, 30));
  assert.equal(parseTimeStamp('2023-03-05T06:30:00-0530'), Date.UTC(2023, 2, 5, 12, 0));
  assert.equal(parseTimeStamp('05.03.2023 06:30', 0), Date.UTC(2023, 2, 5, 6, 30));
  assert.equal(parseTimeStamp('3/5/2023 6:30', 0), Date.UTC(2023, 2, 5, 6, 30), 'A/G/Y');
  assert.equal(parseTimeStamp('25/12/2023 6:30', 0), Date.UTC(2023, 11, 25, 6, 30), 'ilk alan > 12 → G/A/Y');
  assert.equal(parseTimeStamp('20230305:0610'), Date.UTC(2023, 2, 5, 6, 10));
  assert.equal(parseTimeStamp('1700000000'), 1700000000000);
  assert.ok(Number.isNaN(parseTimeStamp('dün')));
});

// -------------------------------------------------------------- uçtan uca seri
test('Seri: EPW → Erbs tamamlama → POA (Perez/Hay-Davies/izotropik), ufuk kaybı, IAM, özet, paketleme', () => {
  const w = parseEpw(makeEpw());
  const sun = solarPositions(w);
  const wc = completeComponents(w, sun);
  assert.ok(wc.filled.dni > 3000 && wc.filled.dhi === wc.filled.dni);
  assert.ok(Number.isNaN(wc.dni[11]), 'GHI eksik adım tamamlanamaz');
  for (let i = 0; i < w.n; i += 97) if (Number.isFinite(wc.ghi[i]) && sun.zenith[i] < 87) near(wc.dni[i] * Math.cos(sun.zenithTrue[i] * Math.PI / 180) + wc.dhi[i], wc.ghi[i], 1e-6);
  const base = { tilt: 30, surfAz: 180, sun };
  const p = poaSeries(w, { ...base, model: 'perez' });
  const hd = poaSeries(w, { ...base, model: 'haydavies' });
  const iso = poaSeries(w, { ...base, model: 'isotropic' });
  assert.ok(p.sums.H_poa > p.sums.H_ghi, 'güneye 30° eğim: POA > GHI (39,9° K)');
  assert.ok(iso.sums.H_poa < hd.sums.H_poa && iso.sums.H_poa < p.sums.H_poa, 'izotropik en düşük');
  near(p.sums.H_poa, p.sums.H_poa_direct + p.sums.H_poa_diffuse, 1e-6);
  assert.ok(Number.isNaN(p.poa_global[11]));
  const sumG = weatherSummary(w).H_ghi; near(p.sums.H_ghi, sumG, 1e-6);
  // ufuk 10°: kayıp > 0, POA düşer; yaygın da azaltılırsa daha çok düşer
  const hz = flatHorizon(10);
  const ph = poaSeries(w, { ...base, model: 'perez', horizon: hz });
  assert.ok(ph.sums.H_poa < p.sums.H_poa && ph.sums.horizonLoss > 0);
  near(ph.sums.horizonLoss, p.sums.H_poa - ph.sums.H_poa, 1e-6);
  for (let i = 0; i < w.n; i++) if (sun.elevation[i] > 0 && sun.elevation[i] < 10) assert.equal(ph.poa_direct[i], 0);
  const phd = poaSeries(w, { ...base, model: 'perez', horizon: hz, horizonDiffuse: true });
  assert.ok(phd.sums.H_poa < ph.sums.H_poa); near(phd.svf, Math.cos(10 * Math.PI / 180) ** 2, 1e-6);
  near(phd.sums.horizonLoss, p.sums.H_poa - phd.sums.H_poa, 1e-6);
  // IAM
  const pi = poaSeries(w, { ...base, model: 'perez', iam: { model: 'ashrae' } });
  const loss = 1 - pi.sums.H_poa_effective / pi.sums.H_poa;
  assert.ok(loss > 0.01 && loss < 0.06, `IAM kaybı ${loss}`);
  near(pi.sums.H_poa, p.sums.H_poa, 1e-9);
  // albedo: dosyadaki 0,2 kullanılır; zorla 0,5
  const pa = poaSeries(w, { ...base, model: 'perez', albedo: 0.5, useWeatherAlbedo: false });
  assert.ok(pa.sums.H_poa > p.sums.H_poa);
  assert.throws(() => poaSeries(w, { tilt: 'x', surfAz: 180 }), /Eğim/);
  // paketleme gidiş-dönüş
  const u = unpackWeather(JSON.parse(JSON.stringify(packWeather(w))));
  assert.equal(u.n, w.n); assert.equal(u.t[500], w.t[500]); assert.equal(u.ghi[12], w.ghi[12]); assert.ok(Number.isNaN(u.ghi[11])); near(u.albedo[0], 0.2, 1e-12);
  near(weatherSummary(u).H_ghi, sumG, 0.5);
  const s = weatherSummary(w);
  assert.equal(s.monthly.H_ghi.length, 12); near(s.monthly.H_ghi.reduce((a, b) => a + b, 0), s.H_ghi, 1e-6);
  near(s.tMean, 10.5, 1e-9); assert.equal(s.coverage, 8759 / 8760);
  // düzensiz zaman paketleme
  const irr = parseWeatherCsv('time,ghi\n2023-01-01 10:00,1\n2023-01-01 11:00,2\n2023-01-01 13:00,3\n', { lat: 1, lon: 1, stamp: 'instant' });
  const ui = unpackWeather(packWeather(irr)); assert.equal(ui.t[2], irr.t[2]);
  assert.throws(() => unpackWeather({}), /okunamadı/);
});

test('ext-api: registerWeatherSource / getWeather', () => {
  assert.equal(getWeather({ id: 'yok' })?.id === 'yok', false);
  const w = parseWeatherCsv('time,ghi\n2023-01-01 10:00,100\n', { lat: 1, lon: 1 });
  const off = registerWeatherSource((ctx) => (ctx.id === 'test' ? { id: 'test', weather: w, horizon: null, site: { lat: 1, lon: 1 } } : null));
  const bad = registerWeatherSource(() => { throw new Error('bozuk'); });
  const r = getWeather({ id: 'test' });
  assert.equal(r.id, 'test'); assert.equal(r.weather.n, 1);
  off(); bad();
  assert.equal(getWeather({ id: 'test' }), null);
});
