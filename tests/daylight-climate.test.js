// İklim verisinden gün ışığı (src/daylight/{efficacy,epwillum,schedule}.js, Dalga 4 dl-climate)
// Kabul (plan §3.3): aydınlık alanları dolu sentetik EPW'de modelin ve dosyanın yıllık toplamı ±%5 içinde; gece saatleri 0;
// saat etiketi yarım saat kaydırılır (weather.js kuralı); DST'de kayma yok; Ev,d,med kullanıcının EPW'sinden hesaplanır.
// Bu dosyadaki EPW'ler KURGUSALDIR (gerçek istasyon verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PEREZ_EFFICACY, validateEfficacyTable, dewPoint, precipitableWater, perezIlluminance,
} from '../src/daylight/efficacy.js';
import {
  EPW_ILLUM_FIELDS, SOURCE, parseEpwIllum, daylightSeries, illuminanceSums, compareFileModel, median,
  medianDiffuseIlluminance, evdMedFromEpw, resolveEvdMed, hourSky, EVD_BASES,
} from '../src/daylight/epwillum.js';
import { SCHEDULE_KINDS, SCHEDULE_PRESETS, occupancySchedule, localStandardTime, scheduleLabel } from '../src/daylight/schedule.js';
import { parseEpw } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { dayOfYearUtc } from '../src/pv/decomp.js';
import { horizontalIlluminance } from '../src/daylight/sky.js';

const rel = (a, b, r, msg = '') => assert.ok(Math.abs(a - b) <= r * Math.max(Math.abs(b), 1e-12), `${msg} ${a} ≉ ${b} (±%${r * 100})`);
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const HOUR = 3600000;

// ------------------------------------------------------------------ kurgusal EPW

const LAT = 39.93, LON = 32.86, TZ = 3, YEAR = 2023;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Kurgusal ışınım (W/m²): güneş yüksekliğine bağlı, gün türü (açık / parçalı / kapalı) yılın gününe göre döner */
function synthIrr(alt, doy) {
  if (!(alt > 0)) return { dni: 0, dhi: 0 };
  const s = Math.sin((alt * Math.PI) / 180);
  const kind = doy % 3; // 0 açık, 1 parçalı, 2 kapalı
  if (kind === 0) return { dni: 880 * Math.exp(-0.16 / Math.max(s, 0.05)), dhi: 40 + 70 * s };
  if (kind === 1) return { dni: 420 * Math.exp(-0.3 / Math.max(s, 0.05)), dhi: 60 + 180 * s };
  return { dni: 0, dhi: 15 + 260 * s };
}

/**
 * Kurgusal EPW. Etiket h = (h−1, h] aralığı, yerel standart saat. Işınım ve (illum: true ise) aydınlık alanları aralık
 * içindeki 4 alt adımın ortalamasıdır; aydınlık, alt adımın ışınımı ve Perez modeliyle (çiy noktası 8 °C) üretilir.
 * Böylece dosya, modelin saat ortasında tek noktadan hesabından bağımsız bir "saatlik ortalama" olur.
 * @param {{illum?:boolean|'zero'|'missing', dhIllum?:(mo,d,hr)=>number}} o
 */
function makeEpw(o = {}) {
  const { illum = true } = o;
  const head = [
    `LOCATION,Ornekkent,-,TUR,Kurgusal,000000,${LAT},${LON},${TZ.toFixed(1)},900.0`,
    'DESIGN CONDITIONS,0', 'TYPICAL/EXTREME PERIODS,0', 'GROUND TEMPERATURES,0', 'HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0',
    'COMMENTS 1,Kurgusal test verisi', 'COMMENTS 2,', 'DATA PERIODS,1,1,Data,Sunday, 1/ 1,12/31',
  ];
  const rows = [];
  for (let mo = 1; mo <= 12; mo++) for (let d = 1; d <= DAYS[mo - 1]; d++) for (let hr = 1; hr <= 24; hr++) {
    let G = 0, I = 0, D = 0, Lg = 0, Lb = 0, Ld = 0, Lz = 0;
    for (let k = 0; k < 4; k++) {
      const tm = Date.UTC(YEAR, mo - 1, d) + ((hr - 1) * 60 + 7.5 + 15 * k) * 60000 - TZ * HOUR;
      const sp = sunPosition(tm, LAT, LON);
      const doy = dayOfYearUtc(tm + TZ * HOUR);
      const { dni, dhi } = synthIrr(sp.elevation, doy);
      const ghi = dni * Math.max(0, Math.sin((sp.elevation * Math.PI) / 180)) + dhi;
      G += ghi / 4; I += dni / 4; D += dhi / 4;
      if (sp.elevation > 0 && dhi > 0) {
        const r = perezIlluminance({ ghi, dni, dhi, sunAlt: sp.elevation, doy, tDew: 8 });
        Lg += r.Evg / 4; Lb += r.Evb / 4; Ld += r.Evd / 4; Lz += r.Lvz / 4;
      }
    }
    let gh = Math.round(Lg), dn = Math.round(Lb), dh = Math.round(Ld), zl = Math.round(Lz);
    if (illum === 'zero') { gh = 0; dn = 0; dh = 0; zl = 0; }
    if (illum === 'missing' || illum === false) { gh = 999999; dn = 999999; dh = 999999; zl = 9999; }
    if (o.dhIllum) dh = o.dhIllum(mo, d, hr, dh);
    const f = [YEAR, mo, d, hr, 60, '?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9?9?9', 15, 8, 44, 91000, 9999, 9999, 300,
      G.toFixed(1), I.toFixed(1), D.toFixed(1), gh, dn, dh, zl, 180, 3.2, 5, 5, 20, 77777, 9, 999999999, 10, 0.1, 0, 88, 0.2, 0, 1];
    rows.push(f.join(','));
  }
  return [...head, ...rows].join('\r\n');
}

const EPW = makeEpw();
const W = parseEpwIllum(EPW);

// ------------------------------------------------------------------ Perez ışık etkinliği

test('Perez 1990 katsayı tablosu: 4 grup × 8 kutu, doğrulanmadı bayrağı, kullanıcı tablosu denetimi', () => {
  assert.equal(PEREZ_EFFICACY.kullanici_dogruladi, false);
  assert.match(PEREZ_EFFICACY.kaynak, /Perez/);
  assert.deepEqual(PEREZ_EFFICACY.kutular, [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2]);
  for (const g of ['kuresel', 'dolaysiz', 'yaygin', 'zenit']) assert.ok(PEREZ_EFFICACY[g], g);
  assert.throws(() => validateEfficacyTable(null), (e) => e.code === 'eff/table');
  assert.throws(() => validateEfficacyTable({ ...PEREZ_EFFICACY, zenit: undefined }), (e) => e.code === 'eff/table-group' && e.i18nParams.group === 'zenit');
  const bad = structuredClone(PEREZ_EFFICACY); bad.yaygin.c = [1, 2, 3];
  assert.throws(() => validateEfficacyTable(bad), (e) => e.code === 'eff/table-row');
  // kullanıcı tablosu sonuca yansır
  const half = structuredClone(PEREZ_EFFICACY);
  for (const g of ['kuresel', 'dolaysiz', 'yaygin', 'zenit']) for (const k of Object.keys(half[g])) half[g][k] = half[g][k].map((v) => v / 2);
  const p = { ghi: 300, dni: 0, dhi: 300, sunAlt: 30, doy: 100, tDew: 8 };
  rel(perezIlluminance({ ...p, table: half }).Evd, perezIlluminance(p).Evd / 2, 1e-12);
});

test('Çiy noktası (Magnus) ve yoğuşabilir su W = exp(0,07·Td − 0,075)', () => {
  near(dewPoint(20, 50), 9.26, 0.05);
  near(dewPoint(10, 100), 10, 1e-9);
  assert.ok(Number.isNaN(dewPoint(10, 0)));
  rel(precipitableWater(10), Math.exp(0.625), 1e-12);
  assert.equal(precipitableWater(NaN), PEREZ_EFFICACY.varsayilanlar.wVarsayilan);
  assert.equal(precipitableWater(80), PEREZ_EFFICACY.varsayilanlar.wMax);
});

test('Perez etkinliği: gece ve ışınımsız saat 0; tipik etkinlikler fiziksel aralıkta; kapalı gökte Lz/Evd ≈ CIE kapalı gök', () => {
  for (const r of [perezIlluminance({ dni: 500, dhi: 100, sunAlt: -2 }), perezIlluminance({ dni: 500, dhi: 100, sunAlt: 0 }), perezIlluminance({ dni: 0, dhi: 0, sunAlt: 40 })]) {
    assert.equal(r.Evg, 0); assert.equal(r.Evd, 0); assert.equal(r.Evb, 0); assert.equal(r.Lvz, 0); assert.equal(r.night, true);
  }
  assert.throws(() => perezIlluminance({ dni: 1, dhi: 1 }), (e) => e.code === 'eff/sun');
  // kapalı gök: ε ≈ 1 → kutu 0
  const ov = perezIlluminance({ dni: 0, dhi: 250, sunAlt: 40, doy: 100, tDew: 8 });
  assert.equal(ov.bin, 0); near(ov.epsilon, 1, 1e-12);
  assert.ok(ov.effD > 100 && ov.effD < 135, `kapalı gök yaygın etkinliği ${ov.effD}`);
  rel(ov.Evg, ov.Evd, 0.02, 'kapalı gökte küresel ≈ yaygın (ghi = dhi; iki bağıntının katsayıları kutu 1\'de yakın)');
  // CIE kapalı gökte Lz/Eh = 9/(7π) ≈ 0,409; Perez zenit modeli %20 içinde
  rel(ov.Lvz / ov.Evd, 9 / (7 * Math.PI), 0.2, 'Lz/Evd');
  // açık gök: yüksek ε kutusu, dolaysız etkinlik 80–110 lm/W
  const cl = perezIlluminance({ dni: 800, dhi: 90, sunAlt: 55, doy: 172, tDew: 8 });
  assert.ok(cl.bin >= 6, `açık gök kutusu ${cl.bin}`);
  assert.ok(cl.effB > 80 && cl.effB < 110, `dolaysız etkinlik ${cl.effB}`);
  assert.ok(cl.effG > 90 && cl.effG < 125, `küresel etkinlik ${cl.effG}`);
  rel(cl.Evbh, cl.Evb * Math.sin((55 * Math.PI) / 180), 1e-12);
  // ghi verilmezse dni·sin h + dhi
  const noG = perezIlluminance({ dni: 800, dhi: 90, sunAlt: 55, doy: 172, tDew: 8 });
  const g = perezIlluminance({ ghi: 800 * Math.sin((55 * Math.PI) / 180) + 90, dni: 800, dhi: 90, sunAlt: 55, doy: 172, tDew: 8 });
  rel(noG.Evg, g.Evg, 1e-12);
  // W'ye bağımlılık: verilen W tDew'den önce gelir
  assert.equal(perezIlluminance({ dni: 800, dhi: 90, sunAlt: 55, tDew: -30, W: 2 }).W, 2);
});

test('Perez etkinliği: tablo 4 hücreleri sabitlenir (yaygın aktarılan değerlerle)', () => {
  // Perez 1990 tablo 4 — EnergyPlus ve gendaylit'te aktarılan değerlerle karşılaştırıldı (özgün nüsha doğrulanmalı)
  assert.equal(PEREZ_EFFICACY.kuresel.a[0], 96.63); assert.equal(PEREZ_EFFICACY.kuresel.d[7], -3.15);
  assert.equal(PEREZ_EFFICACY.dolaysiz.a[0], 57.20); assert.equal(PEREZ_EFFICACY.dolaysiz.d[0], 117.12);
  assert.equal(PEREZ_EFFICACY.yaygin.a[7], 152.23); assert.equal(PEREZ_EFFICACY.yaygin.c[6], -53.24);
  assert.equal(PEREZ_EFFICACY.zenit.cp[7], 130.80); assert.equal(PEREZ_EFFICACY.zenit.d[7], -164.08);
  assert.equal(PEREZ_EFFICACY.zenit.a[0], 40.86);
});

test('Perez etkinliği: elle hesaplanmış başvuru değerleri (dosya ile model aynı işlevden gelmez)', () => {
  // Kapalı gök: dni 0 → ε = 1, kutu 1 (dizin 0); Z = 50°, W = exp(0,07·8 − 0,075) = 1,6242; Δ = 0,2854
  // effD = 97,24 − 0,46·1,6242 + 12,00·cos 50° − 8,91·ln 0,2854 = 115,38 lm/W
  const oc = perezIlluminance({ dni: 0, dhi: 250, sunAlt: 40, doy: 100, tDew: 8 });
  assert.equal(oc.bin, 0); near(oc.W, 1.6242, 1e-4); near(oc.delta, 0.2854, 1e-4);
  near(oc.effD, 115.38, 0.01, 'kapalı gök effD');
  near(oc.Evd, 250 * oc.effD, 1e-9);
  // Açık gök, girdiler açıkça verilir (sky.js iç bağıntılarına bağlı kalmamak için):
  //   dni 800, dhi 100, h = 60° (Z = 30° = 0,523599 rad), m = 1,15, E0 = 1367, W = 2
  //   κZ³ = 1,041·0,523599³ = 0,149430; ε = (9 + 0,149430)/(1,149430) = 7,9600 → kutu 8 (dizin 7)
  //   Δ = 100·1,15/1367 = 0,084126; ln Δ = −2,47545
  //   effG = 99,65 + 1,86·2 − 4,46·0,866025 − 3,15·(−2,47545)          = 107,3052 lm/W
  //   effB = 101,18 + 1,58·2 − 1,10·exp(5,73·0,523599 − 5) − 8,29·Δ     = 103,4937 lm/W
  //   effD = 152,23 + 0,35·2 − 45,27·0,866025 − 7,98·(−2,47545)          = 133,4791 lm/W
  //   Lvz/D = 42,91 − 19,62·0,866025 + 130,80·exp(−3·0,523599) − 164,08·Δ = 39,3059 → Lvz = 3930,59 cd/m²
  const cl = perezIlluminance({ dni: 800, dhi: 100, sunAlt: 60, airmass: 1.15, dniExtra: 1367, W: 2 });
  assert.equal(cl.bin, 7); near(cl.epsilon, 7.9600, 1e-4); near(cl.delta, 0.084126, 1e-6);
  near(cl.effG, 107.3052, 0.01, 'effG'); near(cl.effB, 103.4937, 0.01, 'effB');
  near(cl.effD, 133.4791, 0.01, 'effD'); near(cl.Lvz, 3930.59, 1, 'Lvz');
});

test('Perez etkinliği: DHI = 0 iken en açık kutu, DHI → 0⁺ ile süreklilik', () => {
  for (const alt of [5, 30, 50, 80]) {
    const z = perezIlluminance({ dni: 800, dhi: 0, sunAlt: alt, doy: 172, tDew: 8 });
    const e = perezIlluminance({ dni: 800, dhi: 1e-3, sunAlt: alt, doy: 172, tDew: 8 });
    assert.equal(z.bin, 7); assert.equal(z.epsilon, Infinity); assert.equal(z.Evd, 0); assert.equal(z.Lvz, 0);
    rel(z.effG, e.effG, 0.02, `effG h ${alt}`); rel(z.effB, e.effB, 0.02, `effB h ${alt}`);
    rel(z.Evb, e.Evb, 0.02, `Evb h ${alt}`);
  }
});

test('Perez etkinliği: bütün ε kutularında ve uç güneş yüksekliklerinde sonlu ve negatif değil', () => {
  for (const alt of [0.5, 3, 10, 30, 60, 89.9]) for (const [dni, dhi] of [[0, 5], [0, 400], [50, 50], [300, 100], [700, 80], [950, 30], [1000, 10]]) {
    const r = perezIlluminance({ dni, dhi, sunAlt: alt, doy: 200 });
    for (const k of ['Evg', 'Evb', 'Evbh', 'Evd', 'Lvz']) assert.ok(Number.isFinite(r[k]) && r[k] >= 0, `${k} ${r[k]} (h ${alt}, ${dni}/${dhi})`);
  }
});

// ------------------------------------------------------------------ EPW okuyucu

test('EPW aydınlık alanları: dizinler veri sözlüğüyle, eksik kodlar NaN, weather.js değişmeden kullanılır', () => {
  assert.equal(EPW_ILLUM_FIELDS.ghIllum.index, 16); assert.equal(EPW_ILLUM_FIELDS.dnIllum.index, 17);
  assert.equal(EPW_ILLUM_FIELDS.dhIllum.index, 18); assert.equal(EPW_ILLUM_FIELDS.zenLum.index, 19); assert.equal(EPW_ILLUM_FIELDS.tDew.index, 7);
  assert.equal(W.n, 8760); assert.equal(W.illum.present, true); assert.equal(W.illum.zeroFilled, false);
  assert.equal(W.illum.counts.dh, 8760);
  assert.equal(W.tDew[0], 8);
  const base = parseEpw(EPW);
  assert.deepEqual(Array.from(W.t), Array.from(base.t), 'aynı zaman dizisi');
  assert.deepEqual(Array.from(W.ghi), Array.from(base.ghi));
  assert.equal(W.label.hour[0], 1); assert.equal(W.label.hour[23], 24); assert.equal(W.label.month[8759], 12);
  const miss = parseEpwIllum(makeEpw({ illum: 'missing' }));
  assert.equal(miss.illum.present, false); assert.equal(miss.illum.counts.dh, 0); assert.ok(Number.isNaN(miss.dhIllum[4000]));
  assert.ok(miss.warnings.some((x) => /Perez/.test(x)));
  // weather.js'e dokunulmadı (§6 K-G6): aydınlık alanı orada okunmaz
  assert.equal(base.dhIllum, undefined);
  assert.doesNotMatch(fs.readFileSync(new URL('../src/pv/weather.js', import.meta.url), 'utf8'), /Illum/);
});

test('Gündüz hep 0 yazılmış aydınlık alanları eksik sayılır ve model devreye girer', () => {
  const z = parseEpwIllum(makeEpw({ illum: 'zero' }));
  assert.equal(z.illum.zeroFilled, true); assert.equal(z.illum.present, false);
  assert.ok(z.warnings.some((x) => /0/.test(x)));
  const s = daylightSeries(z);
  assert.equal(s.counts.file, 0); assert.ok(s.counts.model > 4000);
});

// ------------------------------------------------------------------ saatlik seri

test('Kabul: aydınlık alanları dolu sentetik EPW\'de modelin ve dosyanın yıllık toplamı ±%5 içinde', () => {
  const sFile = daylightSeries(W, { source: 'file' });
  const sModel = daylightSeries(W, { source: 'model' });
  assert.equal(sFile.counts.missing, 0); assert.equal(sModel.counts.missing, 0);
  const f = illuminanceSums(sFile), m = illuminanceSums(sModel);
  assert.ok(f.Hvg > 1e5, `yıllık küresel ${f.Hvg} klx·h`);
  rel(m.Hvg, f.Hvg, 0.05, 'küresel');
  rel(m.Hvd, f.Hvd, 0.05, 'yaygın');
  const c = compareFileModel(W);
  assert.ok(c.hours > 4000);
  near(c.ratio.global, 1, 0.05); near(c.ratio.diffuse, 1, 0.05);
  // 'auto' dosyayı seçer
  const a = daylightSeries(W);
  assert.equal(a.counts.model, 0); assert.equal(a.counts.file, sFile.counts.file);
});

test('Kabul: gece saatleri 0 (dosyada değer olsa bile güneş ufkun altındaysa)', () => {
  // gece saatine bilerek değer yaz: etiket 1 (00–01 yerel)
  const w = parseEpwIllum(makeEpw({ dhIllum: (mo, d, hr, v) => (hr === 1 ? 5000 : v) }));
  for (const mode of ['auto', 'file', 'model']) {
    const s = daylightSeries(w, { source: mode });
    let nightCount = 0;
    for (let i = 0; i < s.n; i++) {
      if (s.sunAlt[i] > 0) continue;
      nightCount++;
      assert.equal(s.source[i], SOURCE.NIGHT);
      for (const k of ['Evg', 'Evd', 'Evb', 'Evbh', 'Lvz']) assert.equal(s[k][i], 0, `${mode} ${k} @${i}`);
    }
    assert.equal(nightCount, s.counts.night);
    assert.ok(nightCount > 4000 && nightCount < 4800, `gece saati ${nightCount}`);
  }
  assert.equal(daylightSeries(w).Evd[0], 0, '1 Ocak 00:30 yerel');
});

test('Kabul: saat etiketi yarım saat kaydırılır (weather.js kuralı: güneş konumu aralık ortasında)', () => {
  const s = daylightSeries(W);
  // 21 Haziran etiket 13 → 12:00–13:00 yerel standart; güneş 12:30'da
  const i = W.label.month.findIndex((m, k) => m === 6 && W.label.day[k] === 21 && W.label.hour[k] === 13);
  assert.ok(i > 0);
  assert.equal(s.t[i], Date.UTC(YEAR, 5, 21, 12, 30) - TZ * HOUR);
  const mid = sunPosition(Date.UTC(YEAR, 5, 21, 12, 30) - TZ * HOUR, LAT, LON);
  near(s.sunAlt[i], mid.elevation, 0.05);
  // sabah saatinde (etiket 9 → 08:00–09:00, orta 08:30) etiket anıyla aralık ortası arasında belirgin fark var
  const k = i - 4;
  assert.equal(W.label.hour[k], 9);
  const kMid = sunPosition(Date.UTC(YEAR, 5, 21, 8, 30) - TZ * HOUR, LAT, LON).elevation;
  const kEnd = sunPosition(Date.UTC(YEAR, 5, 21, 9, 0) - TZ * HOUR, LAT, LON).elevation;
  near(s.sunAlt[k], kMid, 0.05);
  assert.ok(Math.abs(s.sunAlt[k] - kEnd) > 3, 'etiket anı (aralık sonu) kullanılmadı');
  // sabah: etiket 6 (05–06) yaz ortası: aralık ortası 05:30
  const j = i - 7;
  assert.equal(W.label.hour[j], 6);
  near(s.sunAlt[j], sunPosition(Date.UTC(YEAR, 5, 21, 5, 30) - TZ * HOUR, LAT, LON).elevation, 0.05);
});

test('Kabul: DST\'de kayma yok (EPW standart saattir; mart/ekim geçişlerinde takvim ve güneş kaymaz)', () => {
  const s = daylightSeries(W);
  const occ = occupancySchedule(W, { kind: 'lm83' });
  // her gün tam 10 kullanım saati, ilk kullanım etiketi 9 — yaz saati geçiş günleri dahil (AB: 26 Mart, 29 Ekim 2023)
  const perDay = new Map();
  for (let i = 0; i < W.n; i++) {
    if (!occ.mask[i]) continue;
    const key = `${W.label.month[i]}-${W.label.day[i]}`;
    const e = perDay.get(key) || { n: 0, first: 99 };
    e.n++; e.first = Math.min(e.first, W.label.hour[i]); perDay.set(key, e);
  }
  assert.equal(perDay.size, 365);
  for (const [k, e] of perDay) { assert.equal(e.n, 10, k); assert.equal(e.first, 9, k); }
  for (const k of ['3-25', '3-26', '3-27', '10-28', '10-29', '10-30']) assert.deepEqual(perDay.get(k), { n: 10, first: 9 }, k);
  // ardışık saatler arası tam 1 saat (geçişte 0 ya da 2 saat atlama yok)
  for (let i = 1; i < s.n; i++) assert.equal(s.t[i] - s.t[i - 1], HOUR);
  // güneş öğlesi geçiş öncesi/sonrası aynı etikette (en yüksek güneş: etiket 13 civarı her iki günde)
  const noonLabel = (mo, d) => {
    let best = -1, bh = -90;
    for (let i = 0; i < W.n; i++) if (W.label.month[i] === mo && W.label.day[i] === d && s.sunAlt[i] > bh) { bh = s.sunAlt[i]; best = W.label.hour[i]; }
    return best;
  };
  assert.equal(noonLabel(3, 25), noonLabel(3, 27)); assert.equal(noonLabel(10, 28), noonLabel(10, 30));
});

test('Dosya kipinde eksik saat MISSING ve NaN; auto kipinde o saat modelden', () => {
  const w = parseEpwIllum(makeEpw({ dhIllum: (mo, d, hr, v) => (mo === 6 && d === 21 && hr === 13 ? 999999 : v) }));
  const i = w.label.month.findIndex((m, k) => m === 6 && w.label.day[k] === 21 && w.label.hour[k] === 13);
  const f = daylightSeries(w, { source: 'file' });
  assert.equal(f.source[i], SOURCE.MISSING); assert.ok(Number.isNaN(f.Evd[i])); assert.equal(f.counts.missing, 1);
  const a = daylightSeries(w);
  assert.equal(a.source[i], SOURCE.MODEL); assert.ok(a.Evd[i] > 0); assert.equal(a.counts.model, 1);
  assert.throws(() => daylightSeries(w, { source: 'xyz' }), (e) => e.code === 'epw/source');
});

test('Aydınlık alanı olmayan EPW: seri Perez modelinden, yıllık toplam aydınlık dolu dosyayla ±%5', () => {
  const w = parseEpwIllum(makeEpw({ illum: 'missing' }));
  const s = daylightSeries(w);
  assert.equal(s.counts.file, 0); assert.equal(s.counts.missing, 0);
  rel(illuminanceSums(s).Hvg, illuminanceSums(daylightSeries(W, { source: 'file' })).Hvg, 0.05);
});

// ------------------------------------------------------------------ Ev,d,med

test('Medyan: tek/çift öğe, boş dizi', () => {
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 3, 2]), 2.5); assert.ok(Number.isNaN(median([])));
  assert.equal(median([10, 2, 33]), 10, 'sayısal sıralama (sözlük sırası değil)');
});

test('Kabul: Ev,d,med kullanıcının EPW\'sinden hesaplanır (yılın yarısı, güneş üstte, takvim maskesi)', () => {
  assert.deepEqual([...EVD_BASES], ['half-year', 'sun-up', 'mask']);
  // dosyada yaygın aydınlık sabit 12345 lx (gündüz) → her tanımda medyan 12345
  const flat = makeEpw({ dhIllum: (mo, d, hr, v) => (v > 0 ? 12345 : 0) });
  const r = evdMedFromEpw(flat, { basis: 'sun-up' });
  assert.equal(r.Evdmed, 12345); assert.equal(r.modelHours, 0); assert.ok(r.fileHours > 4000);
  assert.equal(r.site.lat, LAT); assert.equal(r.site.tz, TZ);
  // yaz (nisan–eylül) 15000, kış 5000: gün ışığı saatlerinin çoğu yazda → medyan 15000
  const season = makeEpw({ dhIllum: (mo, d, hr, v) => (v > 0 ? (mo >= 4 && mo <= 9 ? 15000 : 5000) : 0) });
  assert.equal(evdMedFromEpw(season).Evdmed, 15000);
  // yılın yarısı: tam 4380 saat seçilir (gece saatleri 0 lx olarak sayılır, güneş yüksekliğine göre en üstteki yarı)
  const s = daylightSeries(W);
  const h = medianDiffuseIlluminance(s);
  assert.equal(h.basis, 'half-year'); assert.equal(h.hours, 4380);
  // bağımsız hesap
  const idx = Array.from({ length: s.n }, (_, i) => i).sort((a, b) => s.sunAlt[b] - s.sunAlt[a]).slice(0, 4380);
  const v = idx.map((i) => s.Evd[i]).sort((a, b) => a - b);
  near(h.Evdmed, (v[2189] + v[2190]) / 2, 1e-9);
  assert.ok(h.Evdmed > 5000 && h.Evdmed < 40000, `Ev,d,med ${h.Evdmed} lx`);
  // takvim maskesi
  const occ = occupancySchedule(W, { kind: 'lm83' });
  const mk = medianDiffuseIlluminance(s, { basis: 'mask', mask: occ.mask });
  assert.equal(mk.hours, 3650);
  assert.throws(() => medianDiffuseIlluminance(s, { basis: 'mask', mask: new Uint8Array(3) }), (e) => e.code === 'epw/mask');
  assert.throws(() => medianDiffuseIlluminance(s, { basis: 'nope' }), (e) => e.code === 'epw/basis');
  // dosyasız EPW: model saatleriyle
  const mm = evdMedFromEpw(makeEpw({ illum: 'missing' }));
  assert.equal(mm.fileHours, 0); assert.ok(mm.modelHours > 0); rel(mm.Evdmed, h.Evdmed, 0.05);
});

test('Ev,d,med çözümü (§6 K-G2): EPW ya da elle girilen değer', () => {
  const m = resolveEvdMed({ manual: 14800 });
  assert.equal(m.Evdmed, 14800); assert.equal(m.source, 'manual');
  assert.throws(() => resolveEvdMed({ manual: -5 }), (e) => e.code === 'epw/manual');
  assert.throws(() => resolveEvdMed({ manual: 'abc' }), (e) => e.code === 'epw/manual');
  assert.throws(() => resolveEvdMed({}), (e) => e.code === 'epw/evd-input');
  const e = resolveEvdMed({ epwText: EPW });
  assert.equal(e.source, 'epw'); assert.equal(e.site.lat, LAT); assert.ok(e.Evdmed > 0);
  const s = resolveEvdMed({ series: daylightSeries(W) });
  assert.equal(s.Evdmed, e.Evdmed);
});

test('Ev,d,med çözümü: source Ev,d,med kaynağıdır, saatlik seri kaynağı seriesSource ile verilir', () => {
  // source: 'epw' artık seri kaynağı sanılıp hata vermez
  const e = resolveEvdMed({ epwText: EPW, source: 'epw' });
  assert.equal(e.source, 'epw'); assert.equal(e.Evdmed, resolveEvdMed({ epwText: EPW }).Evdmed);
  // 'epw' seçiliyken elle girilen değer yok sayılır
  assert.equal(resolveEvdMed({ epwText: EPW, source: 'epw', manual: 14800 }).source, 'epw');
  // 'manual' değer ister; sessizce EPW medyanına düşmez
  assert.throws(() => resolveEvdMed({ series: daylightSeries(W), source: 'manual' }), (x) => x.code === 'epw/manual-missing');
  assert.equal(resolveEvdMed({ series: daylightSeries(W), source: 'manual', manual: 12000 }).Evdmed, 12000);
  assert.throws(() => resolveEvdMed({ epwText: EPW, source: 'file' }), (x) => x.code === 'epw/evd-source');
  // seriesSource saatlik serinin kaynağına gider
  const mdl = resolveEvdMed({ epwText: EPW, seriesSource: 'model' });
  assert.equal(mdl.fileHours, 0); assert.ok(mdl.modelHours > 0);
  const fil = resolveEvdMed({ epwText: EPW, seriesSource: 'file' });
  assert.equal(fil.modelHours, 0); assert.ok(fil.fileHours > 0);
  assert.throws(() => resolveEvdMed({ epwText: EPW, seriesSource: 'nope' }), (x) => x.code === 'epw/source');
});

// ------------------------------------------------------------------ saatlik gök

test('Saatlik gök: Perez biçimi Evd\'ye ölçeklenir; DHI yoksa CIE kapalı gök biçimi; gece karanlık', () => {
  const s = daylightSeries(W);
  const i = W.label.month.findIndex((m, k) => m === 6 && W.label.day[k] === 21 && W.label.hour[k] === 13);
  const hs = hourSky(W, s, i);
  assert.equal(hs.dark, false); assert.equal(hs.shape, 'perez');
  rel(horizontalIlluminance(hs.L, { nV: 128, nAz: 256 }), s.Evd[i], 0.01);
  const night = hourSky(W, s, 0);
  assert.equal(night.dark, true); assert.equal(night.L(45, 90), 0);
  const w2 = { ...W, dhi: new Float64Array(W.n).fill(NaN) };
  const ov = hourSky(w2, s, i);
  assert.equal(ov.shape, 'cie-overcast');
  rel(horizontalIlluminance(ov.L, { nV: 128, nAz: 256 }), s.Evd[i], 0.01);
});

// ------------------------------------------------------------------ kullanım takvimi

test('Kullanım takvimi: LM-83 3650 saat, ofis hafta içi, tatiller, güneş üstte, özel aralık, hatalar', () => {
  assert.deepEqual([...SCHEDULE_KINDS], ['lm83', 'office', 'sun-up', 'always', 'custom']);
  assert.equal(SCHEDULE_PRESETS.lm83.start, 8); assert.equal(SCHEDULE_PRESETS.lm83.end, 18);
  assert.equal(occupancySchedule(W).hours, 3650);
  // 2023: 260 hafta içi gün
  assert.equal(occupancySchedule(W, { kind: 'office' }).hours, 2600);
  assert.equal(occupancySchedule(W, { kind: 'office', holidays: ['01-02', '04-23', '01-01'] }).hours, 2600 - 10, '1 Ocak ve 23 Nisan 2023 pazar; yalnız 2 Ocak pazartesi düşer');
  assert.equal(occupancySchedule(W, { kind: 'always' }).hours, 8760);
  const s = daylightSeries(W);
  const su = occupancySchedule(s, { kind: 'sun-up' });
  assert.equal(su.hours, s.n - s.counts.night);
  assert.equal(occupancySchedule(W, { kind: 'custom', start: 7.5, end: 9.5, days: [6, 7] }).hours, 105 * 2);
  assert.throws(() => occupancySchedule(W, { kind: 'x' }), (e) => e.code === 'sched/kind');
  assert.throws(() => occupancySchedule(W, { kind: 'custom', start: 18, end: 8 }), (e) => e.code === 'sched/range');
  assert.throws(() => occupancySchedule(W, { kind: 'custom', days: [0] }), (e) => e.code === 'sched/day');
  assert.throws(() => occupancySchedule(W, { kind: 'sun-up' }), (e) => e.code === 'sched/sun');
  for (const k of SCHEDULE_KINDS) assert.ok(scheduleLabel(k).length > 3, k);
  // yerel standart saat: 2023-01-02 pazartesi
  const lt = localStandardTime(Date.UTC(2023, 0, 2, 9, 30) - 3 * HOUR, 3);
  assert.deepEqual(lt, { hour: 9.5, dow: 1, md: '01-02' });
});

test('Türkçe metinler i18n anahtarı; İngilizce çeviri dosyası bütün yeni anahtarları içerir', () => {
  const en = JSON.parse(fs.readFileSync(new URL('../src/locales/en/w4b-dl-climate.json', import.meta.url), 'utf8'));
  const keys = new Set();
  for (const f of ['efficacy.js', 'epwillum.js', 'schedule.js']) {
    const src = fs.readFileSync(new URL(`../src/daylight/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\b(?:t|N_)\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]);
  }
  assert.ok(keys.size >= 15, `anahtar ${keys.size}`);
  for (const k of keys) assert.ok(typeof en[k] === 'string' && en[k].length > 0, `İngilizce eksik: ${k}`);
});
