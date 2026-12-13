// Bakım faktörü inceleme düzeltmeleri (src/light/maintenance.js): bölünmeyen temizlik aralığında muhafazakâr birleşimin
// bildirimi, örnek LMF sıralaması (E ≥ D), ortam kapsamı doğrulaması, girdi sınırları.
import { test } from 'node:test';
import assert from 'node:assert';
import {
  defaultTables, validateTables, lmfOf, maintenanceFactor, mfCurve, constantIlluminanceFactor, explainLines,
  CATEGORIES, ENVS, LIMITS,
} from '../src/light/maintenance.js';
import { budget } from './_env.js';

test('bölünmeyen temizlik aralığı: formül birleşimi muhafazakâr olarak bildirilir, zamana bağlı en düşük MF verilir', () => {
  const T = defaultTables();
  const inp = { years: 10, lumClean: 3, roomClean: 3, k: 2.5 };
  const r = maintenanceFactor(inp, T);
  // formül değeri değişmez (muhafazakâr): LMF tam 3 yıllık değer
  assert.ok(Math.abs(r.LMF - lmfOf(T, 'C', 'N', 3).v) < 1e-12);
  assert.equal(r.tau, 10);
  assert.equal(r.combined, true);
  // gerçek en düşük an eğrinin en küçüğüyle aynı ve formül değerinden büyük
  const curveMin = Math.min(...mfCurve(inp, T, 2000).map((p) => p.MF));
  assert.ok(Math.abs(r.MFmin - curveMin) < 1e-9, `${r.MFmin} ≠ ${curveMin}`);
  assert.equal(r.tauMin, 9);
  assert.ok(r.MFmin > r.MF);
  assert.ok(r.warnings.some((w) => /muhafazakâr birleşim/.test(w) && /τ = 9 yıl/.test(w)), r.warnings.join(' | '));
  assert.ok(explainLines(r).some((l) => /^Not: temizlik aralıkları çevrimi tam bölmüyor/.test(l)));
  // bölünen aralıkta not yok, en düşük an formül değerine eşit
  const r2 = maintenanceFactor({ ...inp, lumClean: 2, roomClean: 5 }, T);
  assert.equal(r2.combined, false);
  assert.ok(Math.abs(r2.MFmin - r2.MF) < 1e-9);
  assert.ok(!r2.warnings.some((w) => /muhafazakâr birleşim/.test(w)));
  assert.ok(!explainLines(r2).some((l) => /^Not:/.test(l)));
});

test('örnek LMF: toz korumalı (E) kategori kapalı gövdeden (D) düşük değil', () => {
  const T = defaultTables();
  for (const e of ENVS) for (let i = 0; i < T.lmf.intervals.length; i++) {
    assert.ok(T.lmf.categories.E.values[e][i] >= T.lmf.categories.D.values[e][i], `E < D: ${e}/${T.lmf.intervals[i]}`);
  }
  assert.ok(lmfOf(T, 'E', 'N', 1).v > lmfOf(T, 'D', 'N', 1).v);
  // F (dolaylı) en kötü kalır, tüm satırlar azalan
  for (const c of CATEGORIES) for (const e of ENVS) assert.ok(T.lmf.categories[c].values[e][1] >= T.lmf.categories.F.values[e][1]);
});

test('doğrulama: her kategori / dağılım her ortamı kapsamalı', () => {
  const T = defaultTables();
  delete T.lmf.categories.C.values.N;
  let v = validateTables(T);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /lmf C: "N" ortamı için değer yok/.test(e)), v.errors.join('; '));
  const T2 = defaultTables();
  delete T2.rsmf.distributions.mixed.values.D;
  v = validateTables(T2);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /rsmf mixed: "D"/.test(e)));
  // environments'ta olmayan ortam satırı uyarıdır
  const T3 = defaultTables();
  T3.lmf.categories.A.values.X = T3.lmf.categories.A.values.N.slice();
  v = validateTables(T3);
  assert.ok(v.ok);
  assert.ok(v.warnings.some((w) => /"X" ortamı environments içinde tanımlı değil/.test(w)));
  // environments yoksa satırlardaki ortamların birleşimi beklenir
  const T4 = defaultTables();
  delete T4.environments;
  assert.ok(validateTables(T4).ok);
  delete T4.rsmf.distributions.direct.values.VC;
  assert.equal(validateTables(T4).ok, false);
  // geçerli tabloda her birleşim hesaplanabilir
  const T5 = defaultTables();
  for (const c of Object.keys(T5.lmf.categories)) for (const e of Object.keys(T5.environments)) for (const d of Object.keys(T5.rsmf.distributions)) {
    assert.ok(maintenanceFactor({ category: c, env: e, dist: d, k: 2 }, T5).MF > 0);
  }
});

test('girdi sınırları: çevrim ve temizlik sıklığı sınırlı; sınırda FC sonlu ve hızlı', () => {
  const T = defaultTables();
  assert.throws(() => constantIlluminanceFactor({ cic: true, years: 1e6 }, T), /en çok 100 yıl/);
  assert.throws(() => maintenanceFactor({ lumClean: 1e-6 }, T), /Armatür temizlik aralığı çok kısa/);
  assert.throws(() => maintenanceFactor({ roomClean: 1e-6 }, T), /Oda yüzeyi temizlik aralığı çok kısa/);
  const y = 20, ci = y / LIMITS.maxCleaningsPerCycle;
  const t0 = Date.now();
  const fc = constantIlluminanceFactor({ cic: true, years: y, lumClean: ci, roomClean: ci, k: 2 }, T);
  const dt = Date.now() - t0;
  assert.ok(Number.isFinite(fc.FC) && fc.FC > 0 && fc.FC <= 1, String(fc.FC));
  assert.ok(dt < budget(1500), `${dt} ms`);
  const big = constantIlluminanceFactor({ cic: true, years: LIMITS.maxYears, k: 2 }, T);
  assert.ok(Number.isFinite(big.FC) && big.FC > 0 && big.FC <= 1, String(big.FC));
});
