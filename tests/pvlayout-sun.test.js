// Güneş konumu (src/pv/sun.js): yayımlanmış başvuru değerleriyle karşılaştırma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sunPosition, julianDayFromParts, toJulianDay, equationOfTime, declinationOn, sunFromSolarTime, sunsetHourAngle, sunPositionSeries,
  declinationCooper, dayOfYear, winterSolstice, refraction, sunVector,
} from '../src/pv/sun.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b} (±${tol})`);

test('Julian günü: Meeus örnek 7.a (1957 Eki 4,81) ve J2000.0', () => {
  near(julianDayFromParts(1957, 10, 4, 0.81 * 24), 2436116.31, 1e-6);
  assert.equal(julianDayFromParts(2000, 1, 1, 12), 2451545);
  near(toJulianDay(Date.UTC(2000, 0, 1, 12)), 2451545, 1e-9);
  near(toJulianDay({ year: 2000, month: 1, day: 1, hour: 15, tz: 3 }), 2451545, 1e-9); // yerel saat + dilim
  assert.equal(toJulianDay({ jd: 2448908.5 }), 2448908.5);
  assert.throws(() => toJulianDay('dün'));
});

test('NREL SPA örnek noktası (Reda & Andreas 2004): Golden CO, 17.10.2003 12:30:30 UTC−7 → zenit 50,11162°, azimut 194,34024°', () => {
  const t = { year: 2003, month: 10, day: 17, hour: 12, minute: 30, second: 30, tz: -7 };
  for (const algorithm of ['meeus', 'psa']) {
    const p = sunPosition(t, 39.742476, -105.1786, { algorithm, pressure: 820, temperature: 11 });
    near(p.zenith, 50.11162, 0.005, `${algorithm} zenit`);
    near(p.azimuth, 194.34024, 0.005, `${algorithm} azimut`);
    near(p.declination, -9.31434, 0.005, `${algorithm} deklinasyon`);
    near(p.elevation + p.zenith, 90, 1e-9);
    assert.ok(p.zenithTrue > p.zenith); // kırılma güneşi yükseltir
  }
  const nr = sunPosition(t, 39.742476, -105.1786, { refraction: false });
  assert.equal(nr.zenith, nr.zenithTrue);
});

test('Meeus örnek 25.a (1992 Eki 13,0): görünür boylam 199,90895°, sağ açıklık 198,38083°, deklinasyon −7,78507°', () => {
  const p = sunPosition({ jd: 2448908.5 }, 0, 0);
  near(p.eclipticLongitude, 199.90895, 0.002, 'λ');
  near(p.rightAscension, 198.38083, 0.002, 'α');
  near(p.declination, -7.78507, 0.001, 'δ');
  // Meeus örnek 28.b: aynı an için zaman denklemi E = 13,70940 dk
  near(equationOfTime({ jd: 2448908.5 }), 13.7094, 0.005, 'E');
});

test('iki algoritma 2026 yılında birbirine 0,02° içinde (İstanbul, değişik saatler)', () => {
  for (const [m, d, h] of [[1, 15, 9], [3, 20, 12], [6, 21, 10], [9, 23, 16], [12, 21, 14]]) {
    const t = { year: 2026, month: m, day: d, hour: h, tz: 3 };
    const a = sunPosition(t, 41.01, 28.97), b = sunPosition(t, 41.01, 28.97, { algorithm: 'psa' });
    near(a.elevation, b.elevation, 0.02, `${d}.${m} yükselti`);
    near(a.azimuth, b.azimuth, 0.02, `${d}.${m} azimut`);
  }
});

test('gündönümü deklinasyonları ≈ ±23,44°; Cooper yaklaşığı 0,5° içinde', () => {
  near(declinationOn({ year: 2026, month: 12, day: 21 }), -23.44, 0.01);
  near(declinationOn({ year: 2026, month: 6, day: 21 }), 23.44, 0.01);
  near(declinationCooper(dayOfYear(2026, 12, 21)), declinationOn({ year: 2026, month: 12, day: 21 }), 0.5);
  assert.equal(dayOfYear(2024, 12, 31), 366);
  assert.deepEqual(winterSolstice(-30, 2027), { year: 2027, month: 6, day: 21 });
});

test('gerçek güneş saati: öğlede azimut 180° (kuzey yarıküre), yükselti = 90 − φ + δ; simetri', () => {
  const s = sunFromSolarTime(39.9, -23.44, 12);
  near(s.azimuth, 180, 1e-9); near(s.elevation, 90 - 39.9 - 23.44, 1e-9);
  const a = sunFromSolarTime(39.9, -23.44, 10), b = sunFromSolarTime(39.9, -23.44, 14);
  near(a.elevation, b.elevation, 1e-9); near(a.azimuth + b.azimuth, 360, 1e-9);
  // el hesabı: sin α = sinφ sinδ + cosφ cosδ cos30°
  const ref = Math.asin(Math.sin(39.9 * Math.PI / 180) * Math.sin(-23.44 * Math.PI / 180) + Math.cos(39.9 * Math.PI / 180) * Math.cos(23.44 * Math.PI / 180) * Math.cos(Math.PI / 6)) * 180 / Math.PI;
  near(a.elevation, ref, 1e-9);
  // güney yarıkürede öğle güneşi kuzeyde
  near(sunFromSolarTime(-33.9, 23.44, 12).azimuth % 360, 0, 1e-9);
});

test('gün batımı saat açısı, kutup günü/gecesi', () => {
  near(sunsetHourAngle(0, 10), 90, 1e-9);
  assert.equal(sunsetHourAngle(80, 23), 180);
  assert.equal(sunsetHourAngle(80, -23), 0);
});

test('vektör seri: 8760 saat, Ankara en yüksek yükselti ≈ 73,5°, gece negatif; kırılma ufukta ≈ 0,5°', () => {
  const s = sunPositionSeries(39.93, 32.86, 3, 2026);
  assert.equal(s.n, 8760);
  assert.ok(s.elevation instanceof Float64Array);
  const mx = Math.max(...s.elevation);
  assert.ok(mx <= 90 - 39.93 + 23.44 + 0.05 && mx > 90 - 39.93 + 23.44 - 0.7, String(mx)); // saatlik örnek (xx:30) tepe noktasını biraz kaçırır
  assert.ok(Math.min(...s.elevation) < -60);
  near(refraction(0), 0.48, 0.05);
  assert.equal(refraction(-5), 0);
  const v = sunVector(30, 180);
  near(v[0], 0, 1e-12); near(v[1], -Math.cos(Math.PI / 6), 1e-12); near(v[2], 0.5, 1e-12);
});
