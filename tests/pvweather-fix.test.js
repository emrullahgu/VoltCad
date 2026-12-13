// pvweather inceleme düzeltmeleri: CSV saat sütunu (SS:DD), yinelenen zaman damgası, Perez 1990 katsayıları ve ε kutu
// sınırları (pvlib-python test_perez / test_perez_components fikstürü, BSD-3-Clause), iklim serisi saklama bütçesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWeatherCsv, parseClock } from '../src/pv/weather.js';
import { perez, perezBin, PEREZ_COEFFS } from '../src/pv/transpose.js';
import { addWeatherText, pvwStore, storeSize, storageWarning, PVW_STORE_BUDGET } from '../src/ext/pvweather.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const HOUR = 3600000;

test('CSV: ayrı "Saat" sütunu SS:DD biçiminde okunur (Tarih;Saat)', () => {
  const w = parseWeatherCsv('Tarih;Saat;GHI\n01.06.2023;10:00;500\n01.06.2023;11:00;600\n01.06.2023;12:00;700\n', { lat: 39, lon: 32, tz: 3 });
  // yerel 10:00 (UTC+3) = 07:00Z; aralık başı etiketi → +30 dk
  assert.equal(new Date(w.t[0]).toISOString(), '2023-06-01T07:30:00.000Z');
  assert.equal(new Date(w.t[2]).toISOString(), '2023-06-01T09:30:00.000Z');
  assert.equal(w.stepMin, 60);
  assert.ok(!w.warnings.some((x) => /zaman damgası/.test(x)));
  // tamsayı saat aynı sonucu verir
  const w2 = parseWeatherCsv('Tarih;Saat;GHI\n01.06.2023;10;500\n01.06.2023;11;600\n01.06.2023;12;700\n', { lat: 39, lon: 32, tz: 3 });
  assert.deepEqual(Array.from(w2.t), Array.from(w.t));
  // 10 dk adım, saniyeli
  const w3 = parseWeatherCsv('Tarih;Saat;GHI\n01.06.2023;10:00:00;500\n01.06.2023;10:10:00;510\n01.06.2023;10:20:00;520\n', { lat: 39, lon: 32, tz: 3 });
  assert.equal(w3.stepMin, 10);
  assert.equal(w3.t[1] - w3.t[0], 10 * 60000);
});

test('CSV: ayrı "Date" + "Time" (yalnız saat) sütunları birleştirilir', () => {
  const w = parseWeatherCsv('Date,Time,GHI\n2023-06-01,10:00,500\n2023-06-01,11:00,600\n2023-06-01,12:00,700\n', { lat: 39, lon: 32, tz: 3, stamp: 'instant' });
  assert.equal(new Date(w.t[0]).toISOString(), '2023-06-01T07:00:00.000Z');
  assert.equal(w.t[1] - w.t[0], HOUR);
  // tam damgalı Time sütunu eskisi gibi
  const w2 = parseWeatherCsv('Date,Time,GHI\n2023-06-01,2023-06-01 10:00,500\n2023-06-01,2023-06-01 11:00,600\n', { tz: 3, stamp: 'instant' });
  assert.equal(new Date(w2.t[0]).toISOString(), '2023-06-01T07:00:00.000Z');
});

test('CSV: okunamayan saat ve yinelenen zaman damgaları sessiz geçmez', () => {
  assert.throws(() => parseWeatherCsv('Tarih;Saat;GHI\n01.06.2023;10h;500\n01.06.2023;11h;600\n', { tz: 3 }), /saat okunamadı/);
  // tüm satırlar aynı an → hata
  assert.throws(() => parseWeatherCsv('time,ghi\n2023-06-01 10:00,500\n2023-06-01 10:00,600\n2023-06-01 10:00,700\n'), /zaman damgası/);
  // tek yinelenen satır → uyarı
  const w = parseWeatherCsv('time,ghi\n2023-06-01 10:00,500\n2023-06-01 11:00,600\n2023-06-01 11:00,600\n2023-06-01 12:00,700\n2023-06-01 13:00,700\n');
  assert.ok(w.warnings.some((x) => /zaman damgası öncekinden büyük değil/.test(x)));
});

test('parseClock', () => {
  near(parseClock('10:30'), 10.5, 1e-12); near(parseClock('7'), 7, 0); near(parseClock('10,5'), 10.5, 1e-12);
  near(parseClock('23:59:30'), 23 + 59 / 60 + 0.5 / 60, 1e-12); near(parseClock('24:00'), 24, 0);
  assert.ok(Number.isNaN(parseClock(''))); assert.ok(Number.isNaN(parseClock('10:75'))); assert.ok(Number.isNaN(parseClock('abc'))); assert.ok(Number.isNaN(parseClock('25')));
});

test('Perez 1990: yayımlanan katsayılarla pvlib test_perez_components değerleri 1e-6 içinde', () => {
  const C = PEREZ_COEFFS.allsitescomposite1990;
  assert.deepEqual(C.F1[0], [-0.008, 0.588, -0.062]); assert.deepEqual(C.F2[7], [0.156, -1.377, 0.251]);
  const v = perez(40, 180, 62.03376265, 646.22886049, 1321.1655834833093, 72.41687122, 287.04104128, 3.27930443, { returnComponents: true });
  near(v.isotropic, 31.72696071, 1e-6, 'iso'); near(v.circumsolar, 4.47966439, 1e-6, 'circ'); near(v.horizon, 9.25316454, 1e-6, 'hor');
  near(v.sky_diffuse, 45.45978964, 1e-6, 'sky');
  const v1 = perez(40, 180, 40.46149818, 316.1949056, 1321.1655834833093, 82.85457044, 66.71410338, 7.58831596, { returnComponents: true });
  near(v1.isotropic, 26.84138589, 1e-6, 'iso1'); near(v1.horizon, 4.62212181, 1e-6, 'hor1'); near(v1.circumsolar, 0, 1e-12);
});

test('Perez ε kutuları: alt sınır dahil, üst sınır hariç (Perez 1990 tablo 1)', () => {
  const B = [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2];
  B.forEach((b, k) => { assert.equal(perezBin(b), k + 1, `ε=${b}`); assert.equal(perezBin(b - 1e-9), k, `ε=${b}−`); });
  assert.equal(perezBin(1), 0); assert.equal(perezBin(100), 7);
});

test('İklim serisi saklama: aynı dosya yeniden yüklenince yeni kayıt eklenmez; bütçe aşımı uyarısı', () => {
  const s = pvwStore();
  s.sets.length = 0;
  const csv = (g) => 'time,ghi\n' + Array.from({ length: 48 }, (_, i) => `2023-06-${String(1 + Math.floor(i / 24)).padStart(2, '0')} ${String(i % 24).padStart(2, '0')}:00,${g + i}`).join('\n');
  const a = addWeatherText(csv(100), 'a.csv', { lat: 39, lon: 32, tz: 3 });
  a.horizon = { keep: 1 };
  const b = addWeatherText(csv(200), 'a.csv', { lat: 39, lon: 32, tz: 3 });
  assert.equal(s.sets.length, 1, 'aynı dosya → tek kayıt');
  assert.equal(b.id, a.id); assert.deepEqual(b.horizon, { keep: 1 }, 'ufuk korunur');
  assert.equal(b.data.cols.ghi[0], 2000);
  addWeatherText(csv(100), 'b.csv', { lat: 39, lon: 32, tz: 3 });
  assert.equal(s.sets.length, 2, 'farklı dosya → yeni kayıt');
  assert.ok(storeSize(s) > 0);
  assert.equal(storageWarning(s), null);
  s.sets.push({ id: 'büyük', name: 'büyük', data: { v: 1, pad: 'x'.repeat(PVW_STORE_BUDGET) } });
  assert.match(storageWarning(s), /kullanılmayan verileri silin/);
  s.sets.length = 0;
});
