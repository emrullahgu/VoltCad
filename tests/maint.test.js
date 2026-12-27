import { test } from 'node:test';
import assert from 'node:assert';
import {
  defaultTables, validateTables, parseTablesJson, interp1, roomIndex, ledPoints, llmfAt, lsfAt, lmfOf, rsmfOf,
  maintenanceFactor, mfCurve, mfAt, fcLinear, constantIlluminanceFactor, explainLines, SAMPLE_LABEL, CATEGORIES, ENVS,
} from '../src/light/maintenance.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b} (±${tol})`);

/** Bileşenleri 1 yapan yalın tablo: yalnız lamba etkisi kalır */
function unitTables(lamps) {
  const t = defaultTables();
  for (const c of Object.values(t.lmf.categories)) for (const e of Object.keys(c.values)) c.values[e] = c.values[e].map(() => 1);
  for (const d of Object.values(t.rsmf.distributions)) for (const e of Object.keys(d.values)) d.values[e] = d.values[e].map((row) => row.map(() => 1));
  t.lamps = lamps; t.verified = true;
  return t;
}

test('örnek tablolar: geçerli, "kullanıcı doğrulamalı örnek" etiketli, doğrulanmamış', () => {
  const t = defaultTables();
  assert.equal(t.label, SAMPLE_LABEL);
  assert.equal(t.verified, false);
  const v = validateTables(t);
  assert.ok(v.ok, v.errors.join('; '));
  assert.ok(v.warnings.some((w) => /doğrulanmamış/.test(w)));
  // kurgusal model tutarlılığı: kirli ortam ve uzun aralık daha düşük; A ≥ F
  for (const c of CATEGORIES) for (const e of ENVS) {
    const row = t.lmf.categories[c].values[e];
    assert.ok(row.every((v, i) => !i || v <= row[i - 1]), `${c}/${e} azalan olmalı`);
  }
  assert.ok(t.lmf.categories.A.values.N[1] > t.lmf.categories.F.values.N[1]);
  assert.ok(t.lmf.categories.C.values.VC[1] > t.lmf.categories.C.values.D[1]);
  assert.ok(t.rsmf.distributions.direct.values.N[1][2] > t.rsmf.distributions.indirect.values.N[1][2]);
  // her çağrı yeni nesne
  t.lamps.length = 0;
  assert.ok(defaultTables().lamps.length >= 2);
});

test('doğrulama: hatalı tablolar ayrıntılı hata verir', () => {
  const t = defaultTables();
  t.lmf.categories.A.values.N = [1, 2];
  t.lamps.push({ id: 'led-l80b50', type: 'led', lx: [] });
  const v = validateTables(t);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /lmf A\/N/.test(e)));
  assert.ok(v.errors.some((e) => /yinelenen id/.test(e)));
  assert.ok(v.errors.some((e) => /lx: en az bir/.test(e)));
  assert.throws(() => parseTablesJson('{bozuk'), /JSON okunamadı/);
  assert.throws(() => parseTablesJson(JSON.stringify(t)), /Tablo hatalı/);
  const ok = parseTablesJson(JSON.stringify(defaultTables()));
  assert.equal(ok.lamps.length, 3);
});

test('ara değer ve oda indeksi', () => {
  near(interp1([0, 10], [1, 0], 2.5).v, 0.75);
  assert.equal(interp1([0, 10], [1, 0], 20).out, 1);
  assert.equal(interp1([0, 10], [1, 0], 20).v, 0);
  near(roomIndex(10, 6, 2.15), 60 / (2.15 * 16));
  assert.ok(Number.isNaN(roomIndex(0, 6, 2)));
});

test('LED LLMF: veri sayfası noktalarından geçer, arada üstel (log-doğrusal)', () => {
  const lp = { id: 'x', type: 'led', lx: [{ x: 90, y: 50, h: 25000 }, { x: 80, y: 50, h: 50000 }, { x: 70, y: 10, h: 50000 }] };
  near(llmfAt(lp, 0).v, 1);
  near(llmfAt(lp, 25000).v, 0.9);
  near(llmfAt(lp, 50000).v, 0.8);
  // 0–25000 arası: 0,9^(t/25000)
  near(llmfAt(lp, 12500).v, Math.sqrt(0.9), 1e-12);
  // 25000–50000 arası: 0,9·(0,8/0,9)^((t−25000)/25000)
  near(llmfAt(lp, 37500).v, 0.9 * Math.sqrt(0.8 / 0.9), 1e-12);
  // dışdeğer: son aralığın hızıyla, uyarılı
  const ex = llmfAt(lp, 75000);
  near(ex.v, 0.8 * (0.8 / 0.9), 1e-12);
  assert.ok(ex.warn.some((w) => /dış değerleme/.test(w)));
  // B10 seçimi: yalnız L70B10 noktası → 0,7^(t/50000)
  near(llmfAt(lp, 25000, { basis: 10 }).v, Math.sqrt(0.7), 1e-12);
  // olmayan By: uyarı + karışık kullanım; aynı saatte en kötü (en küçük) değer alınır
  const lp2 = ledPoints(lp, 30);
  assert.ok(/B30 verisi yok/.test(lp2.warn));
  near(lp2.pts.find((p) => p.h === 50000).f, 0.7);
});

test('LSF: tekil değişim 1, Cz doğrusal, tablo ara değer', () => {
  const lp = { id: 'x', type: 'led', lx: [{ x: 80, h: 50000 }], cz: { z: 10, h: 50000 } };
  assert.equal(lsfAt(lp, 30000, { spot: true }).v, 1);
  near(lsfAt(lp, 25000).v, 0.95);
  near(lsfAt(lp, 50000).v, 0.9);
  assert.ok(lsfAt({ ...lp, cz: null }, 1000).warn.length);
  const tb = { id: 't', type: 'table', llmf: [[0, 1], [10000, 0.8]], lsf: [[0, 1], [10000, 0.9]] };
  near(lsfAt(tb, 5000).v, 0.95);
  near(llmfAt(tb, 5000).v, 0.9);
});

test('LMF ve RSMF: tablo noktalarında aynen, arada doğrusal, (0 yıl → 1)', () => {
  const t = defaultTables();
  near(lmfOf(t, 'C', 'N', 1).v, t.lmf.categories.C.values.N[1]);
  near(lmfOf(t, 'C', 'N', 0.25).v, (1 + t.lmf.categories.C.values.N[0]) / 2);
  near(lmfOf(t, 'C', 'N', 1.25).v, (t.lmf.categories.C.values.N[1] + t.lmf.categories.C.values.N[2]) / 2);
  assert.ok(lmfOf(t, 'C', 'N', 5).warn.length);
  assert.throws(() => lmfOf(t, 'Z', 'N', 1), /kategori yok/);
  const R = t.rsmf.distributions.direct.values.N;
  near(rsmfOf(t, 'direct', 'N', 1, 2.5).v, R[1][1]);
  near(rsmfOf(t, 'direct', 'N', 1, 1.6).v, (R[0][1] + R[1][1]) / 2);
  const clamp = rsmfOf(t, 'direct', 'N', 1, 10);
  near(clamp.v, R[2][1]);
  assert.ok(clamp.warn.some((w) => /dışında/.test(w)));
  assert.ok(rsmfOf(t, 'direct', 'N', 1, null).warn.some((w) => /bilinmiyor/.test(w)));
});

test('MF = LLMF·LSF·LMF·RSMF (örnek tablo, temizlik aralıkları çevrimi tam bölüyor)', () => {
  const t = defaultTables();
  const inp = { lamp: 'led-l80b50', hoursPerYear: 4000, years: 10, spot: false, category: 'D', env: 'C', lumClean: 2, roomClean: 2, dist: 'mixed', k: 2.5 };
  const r = maintenanceFactor(inp, t);
  const lp = t.lamps[0];
  near(r.t, 40000);
  near(r.LLMF, llmfAt(lp, 40000).v);
  near(r.LSF, 1 - 0.1 * 40000 / 50000);
  near(r.LMF, t.lmf.categories.D.values.C[3]);
  near(r.RSMF, t.rsmf.distributions.mixed.values.C[1][3]);
  near(r.MF, r.LLMF * r.LSF * r.LMF * r.RSMF, 1e-12);
  assert.equal(r.tau, 10);
  assert.ok(r.MFdesign <= r.MF && r.MF - r.MFdesign < 0.01);
  assert.ok(r.warnings.some((w) => /doğrulanmadan/.test(w)));
  const lines = explainLines(r);
  assert.ok(lines.some((l) => /MF = LLMF · LSF · LMF · RSMF/.test(l)));
  // tekil değişim: LSF = 1, MF büyür
  const r2 = maintenanceFactor({ ...inp, spot: true }, t);
  assert.equal(r2.LSF, 1);
  assert.ok(r2.MF > r.MF);
});

test('MF: temizlik aralığı çevrimi bölmüyorsa en düşük an seçilir', () => {
  // lamba yok sayılır (LLMF = 1): yalnız LMF testere dişi; çevrim 3 yıl, temizlik 2 yıl
  const t = unitTables([{ id: 'flat', type: 'table', llmf: [[0, 1], [100000, 1]] }]);
  t.lmf.categories.C.values.N = [0.95, 0.9, 0.85, 0.8, 0.75, 0.7];
  const r = maintenanceFactor({ lamp: 'flat', hoursPerYear: 1000, years: 3, category: 'C', env: 'N', lumClean: 2, roomClean: 3, dist: 'direct', k: 2.5 }, t);
  near(r.LMF, 0.8);
  near(r.MF, 0.8);
  // 3 yılda LMF aralık başından 1 yıl = 0,9 ama formül 2 yıllık değeri alır (0,8) — muhafazakâr
  near(mfAt({ lamp: 'flat', hoursPerYear: 1000, years: 3, category: 'C', env: 'N', lumClean: 2, roomClean: 3, dist: 'direct', k: 2.5 }, t, 3), 0.9);
});

test('girdi denetimi', () => {
  const t = defaultTables();
  assert.throws(() => maintenanceFactor({ hoursPerYear: 9000 }, t), /8760/);
  assert.throws(() => maintenanceFactor({ years: 0 }, t), /çevrimi/);
  assert.throws(() => maintenanceFactor({ lamp: 'yok' }, t), /bulunamadı/);
});

test('FC: kontrol yoksa 1; doğrusal MF düşüşünde kapalı biçime eşit', () => {
  near(fcLinear(1), 1);
  near(fcLinear(0.8), 0.8 * Math.log(1.25) / 0.2, 1e-12);
  // (1+MF)/2 yaklaşımına yakın ama ondan küçük
  assert.ok(fcLinear(0.8) < 0.9 && fcLinear(0.8) > 0.885);
  // tablo lamba LLMF: 0 → 1, 20000 h → 0,8 doğrusal; diğer bileşenler 1
  const t = unitTables([{ id: 'lin', type: 'table', llmf: [[0, 1], [20000, 0.8]], lsf: [[0, 1], [20000, 1]] }]);
  const inp = { lamp: 'lin', hoursPerYear: 4000, years: 5, category: 'A', env: 'N', lumClean: 5, roomClean: 5, dist: 'direct', k: 2.5 };
  t.lmf.intervals = [0.5, 1, 1.5, 2, 2.5, 5];
  t.rsmf.intervals = [0.5, 1, 1.5, 2, 2.5, 5];
  assert.equal(constantIlluminanceFactor(inp, t).FC, 1);
  const fc = constantIlluminanceFactor({ ...inp, cic: true }, t);
  near(fc.MF, 0.8, 1e-12);
  near(fc.FC, fcLinear(0.8), 1e-6);
  near(fc.FCapprox, 0.9);
  // p0 = 1: güç akıdan bağımsız → FC = 1
  near(constantIlluminanceFactor({ ...inp, cic: true, p0: 0.999999 }, t).FC, 1, 1e-6);
  // p0 = 0,2: FC = 0,2 + 0,8·FC0
  near(constantIlluminanceFactor({ ...inp, cic: true, p0: 0.2 }, t).FC, 0.2 + 0.8 * fcLinear(0.8), 1e-6);
});

test('FC: testere dişi MF (temizlikli) — sayısal integral elle türetilene eşit', () => {
  // LLMF = 1; LMF 1 yılda 1 → 0,9 doğrusal (tablo ilk aralığı 1 yıl), temizlik her yıl; çevrim 3 yıl
  const t = unitTables([{ id: 'flat', type: 'table', llmf: [[0, 1], [100000, 1]] }]);
  t.lmf.intervals = [1, 2, 3, 4, 5, 6];
  t.lmf.categories.B.values.C = [0.9, 0.85, 0.8, 0.75, 0.7, 0.65];
  const inp = { lamp: 'flat', hoursPerYear: 2000, years: 3, category: 'B', env: 'C', lumClean: 1, roomClean: 6, dist: 'direct', k: 2.5, cic: true };
  const fc = constantIlluminanceFactor(inp, t);
  near(fc.MF, 0.9, 1e-12);
  // her yıl aynı doğrusal düşüş → FC = fcLinear(0,9)
  near(fc.FC, fcLinear(0.9), 1e-6);
  const curve = mfCurve(inp, t, 30);
  assert.ok(curve.length > 30);
  near(Math.min(...curve.map((p) => p.MF)), 0.9, 1e-9);
  assert.ok(curve.some((p) => p.MF > 0.999 && p.tau > 0.5)); // temizlik sonrası geri kazanım
});

test('örnek tablo ile uçtan uca: FC (1+MF)/2 yaklaşımıyla aynı mertebede', () => {
  const t = defaultTables();
  const fc = constantIlluminanceFactor({ hoursPerYear: 3000, years: 15, category: 'C', env: 'N', lumClean: 1, roomClean: 3, dist: 'direct', k: 2, cic: true }, t);
  assert.ok(fc.MF > 0.5 && fc.MF < 0.9, String(fc.MF));
  assert.ok(fc.FC > fc.MF && fc.FC < 1);
  assert.ok(Math.abs(fc.FC - fc.FCapprox) < 0.08);
  const lines = explainLines(maintenanceFactor({ k: 2 }, t), fc);
  assert.ok(lines.at(-1).startsWith('FC (sabit'));
});
