// Harmonik analizi: IEEE 519-2022 tabloları, IEC 61000-3-6 toplama, Z(h) ve rezonans, THDi/TDD/THDv, K/FHL, C57.110,
// nötr akımı, IEC 60364-5-52 Ek E. Beklenen değerler el hesabıyla (yorumlarda adım adım) veya kaynaktaki örnekle verilmiştir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ieee519Voltage, ieee519Class, ieee519CurrentLimit, iecAlpha, idealSpectrum, loadFundamental, loadSpectrum, aggregate,
  sourceImpedance, capacitorBank, netZ, resonanceOrder, harmonicLossFactor, maxCurrentPu, neutralCurrent, annexE2024, annexE2009,
  analyze, parseSpectrumCsv, resultsCsv, niceCeil, normalizeState, DEFAULTS, ANNEX_E_2024, H_MAX,
} from '../src/harmonics.js';
import { resonance, detuned } from '../src/compensation.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('IEEE 519-2022 Tablo 1: gerilim sınırları (≤ 1 kV: %5 / %8; 1–69 kV: %3 / %5)', () => {
  assert.deepEqual([ieee519Voltage(400).ind, ieee519Voltage(400).thd], [5, 8]);
  assert.deepEqual([ieee519Voltage(1000).ind, ieee519Voltage(1000).thd], [5, 8]); // V ≤ 1,0 kV
  assert.deepEqual([ieee519Voltage(1001).ind, ieee519Voltage(1001).thd], [3, 5]);
  assert.deepEqual([ieee519Voltage(34500).ind, ieee519Voltage(34500).thd], [3, 5]);
  assert.equal(ieee519Voltage(69000).thd, 5);
  assert.equal(ieee519Voltage(154000), null); // > 69 kV kodlanmadı
  assert.equal(ieee519Voltage(''), null);
});

test('IEEE 519-2022 Tablo 2: Isc/IL sınıfları, harmonik aralıkları ve 2022 çift harmonik kuralı', () => {
  assert.equal(ieee519Class(19.9).index, 0);
  assert.equal(ieee519Class(20).index, 1);
  assert.equal(ieee519Class(49.9).index, 1);
  assert.equal(ieee519Class(50).index, 2);
  assert.equal(ieee519Class(100).index, 3);
  assert.equal(ieee519Class(1000).index, 3);
  assert.equal(ieee519Class(1000.1).index, 4);
  const c = ieee519Class(30); // 20 < 50: 7,0 / 3,5 / 2,5 / 1,0 / 0,5, TDD 8
  assert.equal(c.tdd, 8);
  assert.equal(ieee519CurrentLimit(c, 5), 7);
  assert.equal(ieee519CurrentLimit(c, 10), 7); // h = 10 < 11 → ilk aralık, çift ve h > 6 → %100
  assert.equal(ieee519CurrentLimit(c, 11), 3.5);
  assert.equal(ieee519CurrentLimit(c, 16), 3.5); // çift, h > 6 → tablo değeri (2014'te %25 idi)
  assert.equal(ieee519CurrentLimit(c, 17), 2.5);
  assert.equal(ieee519CurrentLimit(c, 23), 1.0);
  assert.equal(ieee519CurrentLimit(c, 35), 0.5);
  assert.equal(ieee519CurrentLimit(c, 50), 0.5);
  assert.equal(ieee519CurrentLimit(c, 2), 3.5); // h ≤ 6 çift → %50
  assert.equal(ieee519CurrentLimit(c, 4), 3.5);
  assert.equal(ieee519CurrentLimit(c, 6), 3.5);
  assert.equal(ieee519CurrentLimit(c, 8), 7);
  assert.equal(ieee519CurrentLimit(c, 51), null);
  const big = ieee519Class(2000);
  assert.deepEqual(big.lim, [15, 7, 6, 2.5, 1.4]); assert.equal(big.tdd, 20);
  assert.deepEqual(ieee519Class(5).lim, [4, 2, 1.5, 0.6, 0.3]);
  assert.deepEqual(ieee519Class(75).lim, [10, 4.5, 4, 1.5, 0.7]);
  assert.deepEqual(ieee519Class(500).lim, [12, 5.5, 5, 2, 1]);
});

test('IEC 61000-3-6 toplama üssü α ve ideal konvertör spektrumu (teori)', () => {
  assert.deepEqual([2, 3, 4, 5, 7, 10, 11, 13, 50].map(iecAlpha), [1, 1, 1, 1.4, 1.4, 1.4, 2, 2, 2]);
  const s6 = idealSpectrum(6);
  assert.deepEqual(Object.keys(s6).map(Number), [5, 7, 11, 13, 17, 19, 23, 25, 29, 31, 35, 37, 41, 43, 47, 49]);
  near(s6[5], 20); near(s6[7], 100 / 7); near(s6[49], 100 / 49);
  assert.deepEqual(Object.keys(idealSpectrum(12)).map(Number), [11, 13, 23, 25, 35, 37, 47, 49]);
  // tablo spektrumu: yalnız 2…50 ve > 0 değerler
  assert.deepEqual(loadSpectrum({ spec: 'table', pct: { 1: 100, 3: '12,5', 5: 0, 7: '', 51: 3, 11: 4 } }), { 3: 12.5, 11: 4 });
});

test('Yük temel akımı: I1 = P/(√3·Un·cosφ1)', () => {
  // 100 kW, 400 V, cosφ 0,8 → 100000 / (1,7320508·400·0,8) = 180,422 A
  near(loadFundamental({ mode: 'P', P: 100, cos: 0.8 }, 400), 180.4219, 1e-4);
  near(loadFundamental({ mode: 'I', I1: '250,5' }, 400), 250.5);
  assert.ok(Number.isNaN(loadFundamental({ mode: 'I', I1: '' }, 400)));
});

test('Toplama: aritmetik ve IEC 61000-3-6 (özdeş iki yük)', () => {
  // Her biri I1 = 100 A; 3. %30, 5. %20, 11. %10
  const L = { mode: 'I', I1: 100, cos: 1, spec: 'table', pct: { 3: 30, 5: 20, 11: 10 } };
  const ar = aggregate([L, L], 400, 'arith');
  near(ar.I1, 200); near(ar.Ih[3], 60); near(ar.Ih[5], 40); near(ar.Ih[11], 20);
  const ie = aggregate([L, L], 400, 'iec');
  near(ie.Ih[3], 60, 1e-9); // α = 1 → 30 + 30
  near(ie.Ih[5], 20 * 2 ** (1 / 1.4), 1e-9); // (2·20^1,4)^(1/1,4) = 20·2^0,714 = 32,81 A
  near(ie.Ih[5], 32.8134, 1e-4);
  near(ie.Ih[11], 10 * Math.SQRT2, 1e-9); // α = 2 → √(10² + 10²) = 14,142 A
  // adet n = 2 aynı sonucu verir
  const n2 = aggregate([{ ...L, n: 2 }], 400, 'iec');
  near(n2.Ih[5], ie.Ih[5], 1e-12); near(n2.I1, 200);
  // temel bileşen fazör toplamı: 100 A cosφ 1 + 100 A cosφ 0,6 → |100 + 60 − j80| = √(160² + 80²) = 178,885 A
  const v = aggregate([{ ...L }, { ...L, cos: 0.6 }], 400, 'arith');
  near(v.I1, Math.hypot(160, 80), 1e-9);
  assert.deepEqual(aggregate([{ mode: 'I', I1: '', name: 'X' }], 400).errors, ['X: I1 [A] > 0 girilmeli']);
});

test('Şebeke empedansı: Sk doğrudan ve trafo + şebeke', () => {
  // Un = 400 V, Sk = 20 MVA → X1 = 400²/20e6 = 0,008 Ω; Isc = 20e6/(√3·400) = 28 867,5 A
  const a = sourceImpedance({ Un: 400, src: 'sk', Sk: 20, RX: 0.2 });
  near(a.X1, 0.008); near(a.R1, 0.0016); near(a.Isc, 28867.513, 1e-3);
  // Trafo 1000 kVA, uk %6 → XT = 0,06·400²/1e6 = 0,0096 Ω; şebeke 500 MVA → XQ = 400²/500e6 = 0,00032 Ω
  const b = sourceImpedance({ Un: 400, src: 'trafo', Sn: 1000, uk: 6, SkQ: 500 });
  near(b.XT, 0.0096); near(b.XQ, 0.00032); near(b.X1, 0.00992); near(b.Sk, 0.16 / 0.00992, 1e-9); // 16,129 MVA
  near(b.IR, 1443.376, 1e-3);
  const c = sourceImpedance({ Un: 400, src: 'trafo', Sn: 1000, uk: 6, SkQ: '' }); // sonsuz şebeke
  near(c.Sk, 1000 / 1000 * 100 / 6, 1e-9); // Sr·100/uk = 16,667 MVA
  assert.ok(sourceImpedance({ Un: 400, src: 'sk', Sk: '' }).error);
  assert.ok(sourceImpedance({ Un: 0 }).error);
});

test('Z(h): reaktörsüz kondansatörle el hesabı', () => {
  // X1 = 0,008 Ω (Sk 20 MVA), Qc = 400 kVAr → Xc = 400²/400e3 = 0,4 Ω.
  // h = 5: Zs = j0,04; Zb = −j0,08 → Z = (j0,04)(−j0,08)/(j0,04 − j0,08) = 0,0032/(−j0,04) = j0,08 → |Z| = 0,08 Ω
  const net = sourceImpedance({ Un: 400, src: 'sk', Sk: 20 });
  net.cap = capacitorBank({ Qc: 400 }, 400);
  near(net.cap.Xc, 0.4);
  near(netZ(5, net).Z, 0.08, 1e-12);
  near(netZ(5, net).Zs, 0.04, 1e-12);
  // h = 3: Zs = j0,024, Zb = −j0,13333 → Z = 0,0032/(−j0,109333) → |Z| = 0,029268 Ω
  near(netZ(3, net).Z, 0.0032 / (0.4 / 3 - 0.024), 1e-12);
  // h_r = √(Xc/X1) = √50 = 7,0711; tam rezonans değil, |Z| büyük
  near(resonanceOrder(net), Math.sqrt(50), 1e-12);
  // tam rezonans (R = 0): Sk = 20 MVA, Qc = 800 kVAr → h_r = √25 = 5 → |Z(5)| = ∞
  const net2 = sourceImpedance({ Un: 400, src: 'sk', Sk: 20 });
  net2.cap = capacitorBank({ Qc: 800 }, 400);
  near(resonanceOrder(net2), 5, 1e-12);
  assert.equal(netZ(5, net2).Z, Infinity);
  // R/X = 0,1 ile sönümlü tepe: R1 = 0,1·0,008 = 0,0008 Ω; |Z(5)| = |Zs|·|Zb|/|Zs+Zb|,
  // Zs = 0,0008 + j0,04, Zb = −j0,04 → Zs + Zb = 0,0008 → |Z| = 0,040008·0,04/0,0008 = 2,0004 Ω
  const net3 = sourceImpedance({ Un: 400, src: 'sk', Sk: 20, RX: 0.1 });
  net3.cap = capacitorBank({ Qc: 800 }, 400);
  near(netZ(5, net3).Z, Math.hypot(0.0008, 0.04) * 0.04 / 0.0008, 1e-9); near(netZ(5, net3).Z, 2.0004, 1e-4);
});

test('Kompanzasyon modülüyle tutarlılık: aynı Sk ve Qc ile aynı h_r', () => {
  for (const [Sk, Qc] of [[20, 400], [16.6667, 300], [50, 1200], [8, 75]]) {
    const net = sourceImpedance({ Un: 400, src: 'sk', Sk });
    net.cap = capacitorBank({ Qc }, 400);
    near(resonanceOrder(net), resonance(Sk, Qc).hr, 1e-9, `Sk ${Sk}, Qc ${Qc}`);
  }
  // trafo yolu: compensation Sk = Sr·100/uk (şebeke ihmal) ile aynı
  const st = { ...structuredClone(DEFAULTS), Un: 400, src: 'trafo', Sn: 1000, uk: 6, SkQ: '', Qc: 300 };
  const r = analyze(st);
  near(r.res.hr, resonance((1000 / 1000) * 100 / 6, 300).hr, 1e-9);
  near(r.res.hrSimple, r.res.hr, 1e-12);
  near(r.res.fr, r.res.hr * 50, 1e-9);
  // filtreli kademe: seri rezonans h_s = 1/√p, compensation.detuned ile aynı (p = %7 → 3,7796)
  const n2 = sourceImpedance({ Un: 400, src: 'sk', Sk: 20 });
  n2.cap = capacitorBank({ Qc: 400, p: 7 }, 400);
  near(n2.cap.hs, detuned({ p: 7 }).hr, 1e-12);
  // kolun temel frekanstaki gücü Qc: X1c = Xc − XL = 0,4 Ω; Xc = 0,4/0,93 = 0,430108 Ω; XL = 0,030108 Ω
  near(n2.cap.Xc, 0.4 / 0.93, 1e-12); near(n2.cap.XL, 0.07 * 0.4 / 0.93, 1e-12); near(n2.cap.Xc - n2.cap.XL, 0.4, 1e-12);
  // paralel rezonans h_par = √(Xc/(X1 + XL)) = √(0,430108/0,038108) = 3,3596 < h_s
  near(resonanceOrder(n2), Math.sqrt((0.4 / 0.93) / (0.008 + 0.07 * 0.4 / 0.93)), 1e-12);
  assert.ok(resonanceOrder(n2) < n2.cap.hs);
  // filtreli kolda h = 5 > h_s → kol endüktif: |Z(5)| > |Zs(5)| değil, Z < Zs·… (kontrol: Zb = j(5·0,030108 − 0,430108/5) = j0,064516)
  const z5 = netZ(5, n2);
  near(z5.Z, (0.04 * 0.064516129) / (0.04 + 0.064516129), 1e-9);
  assert.ok(z5.Z < z5.Zs);
});

test('analyze: THDi, TDD, Isc/IL, Vh ve THDv el hesabı', () => {
  // Bara: Sk = 20 MVA, 400 V, kondansatör yok, R/X = 0. Yük: I1 = 400 A, 5. %20, 7. %10. IL = 500 A.
  // I5 = 80 A, I7 = 40 A → √ΣIh² = √(6400 + 1600) = 89,4427 A
  // THDi = 89,4427/400 = %22,3607; TDD = 89,4427/500 = %17,8885
  // Isc = 28 867,5 A → Isc/IL = 57,735 → "50 – 100": TDD sınırı %12, h < 11 sınırı %10
  // I5/IL = %16 > 10 → aşım; I7/IL = %8 ≤ 10 → uygun
  // Vh: Uf = 400/√3 = 230,94 V; V5 = 80·5·0,008 = 3,2 V → %1,3856; V7 = 40·7·0,008 = 2,24 V → %0,96995
  // THDv = √(3,2² + 2,24²)/230,94 = 3,90610/230,94 = %1,69139 ≤ 8
  const st = { Un: 400, f: 50, src: 'sk', Sk: 20, RX: '', Qc: '', IL: 500, sum: 'arith', loads: [{ name: 'S', mode: 'I', I1: 400, cos: 1, spec: 'table', pct: { 5: 20, 7: 10 } }] };
  const r = analyze(st);
  assert.ok(r.ok, r.errors.join());
  near(r.I1, 400); near(r.Ihrms, Math.sqrt(8000), 1e-9);
  near(r.THDi, 22.36068, 1e-5); near(r.TDD, 17.88854, 1e-5);
  near(r.Irms, Math.sqrt(400 * 400 + 8000), 1e-9);
  near(r.ieee.ratio, 57.735, 1e-3); assert.equal(r.ieee.cls.label, '50 – 100');
  assert.equal(r.ieee.tddOk, false); assert.deepEqual(r.ieee.badI, [5]);
  const v5 = r.rows.find((x) => x.h === 5), v7 = r.rows.find((x) => x.h === 7);
  near(v5.V, 3.2, 1e-12); near(v5.pctV, 3.2 / (400 / Math.sqrt(3)) * 100, 1e-12); near(v5.pctV, 1.38564, 1e-5);
  near(v7.V, 2.24, 1e-12);
  near(r.THDv, Math.hypot(3.2, 2.24) / (400 / Math.sqrt(3)) * 100, 1e-12); near(r.THDv, 1.69139, 1e-5);
  assert.equal(r.ieee.thdvOk, true); assert.equal(r.ieee.vlim.thd, 8);
  assert.equal(r.res, null);
  // IL girilmezse IL = I1 (kabul) ve uyarı
  const r2 = analyze({ ...st, IL: '' });
  assert.equal(r2.ILassumed, true); near(r2.TDD, r2.THDi, 1e-12);
  assert.ok(r2.warnings.some((w) => w.includes('IL = I1')));
  // CSV çıktısı
  const csv = resultsCsv(r);
  assert.ok(csv.startsWith('h;f [Hz];Ih [A]'));
  assert.ok(csv.includes('\r\n5;250;80,000;20,000;16,000;10,00;0,040000;1,000;3,200;1,386;5,0\r\n'), csv.split('\r\n')[4]);
  assert.ok(csv.includes('THDi [%];22,361'));
});

test('analyze: hatalı girdiler', () => {
  assert.equal(analyze({ Un: 400, src: 'sk', Sk: 20, loads: [] }).ok, false);
  const r = analyze({ Un: 400, src: 'sk', Sk: '', loads: [{ mode: 'I', I1: 10 }] });
  assert.equal(r.ok, false); assert.ok(r.errors[0].includes('Sk'));
  assert.ok(analyze({ Un: 400, src: 'sk', Sk: 10, Qc: 100, p: 100, loads: [{ mode: 'I', I1: 10 }] }).errors[0].includes('p'));
});

test('Rezonans yakınlık uyarısı ve filtreli kademe uyarısı', () => {
  // Sk 16,667 MVA, Qc = 300 kVAr → h_r = 7,4536 → 7. harmoniğin ±%10 bandında (6,3…7,7)
  const st = { ...structuredClone(DEFAULTS), Qc: 300 };
  const r = analyze(st);
  assert.deepEqual(r.res.near, [7]);
  assert.ok(r.warnings.some((w) => w.includes('rezonans riski')));
  // %7 reaktörlü kademe: h_s = 3,78; 6 darbeli yükte (5, 7, …) uyarı yok, 3. harmonik varsa uyarı
  const r2 = analyze({ ...st, p: 7, loads: [{ mode: 'I', I1: 100, spec: 'table', pct: { 3: 5, 5: 20 } }] });
  assert.ok(r2.warnings.some((w) => w.includes('h_s') && w.includes('3.')));
  assert.ok(r2.res.hr < r2.res.hs);
});

test('FHL / K: IEEE C57.110-1998 düzeltme sayfasındaki (errata) örnek', () => {
  // Ih/I1: 1; 0,175; 0,110; 0,045; 0,029; 0,015; 0,010 → errata: Σ(Ih/I1)² = 1,0460, Σ(Ih/I1)²h² = 2,8508 → FHL = 2,725.
  // Tablodaki oranlar 3 haneye yuvarlanmış olduğundan bu girdilerle: Σ = 1,045916, Σh² = 2,846804 → FHL = 2,72183 (fark < 0,005)
  const rel = { 1: 1, 5: 0.175, 7: 0.110, 11: 0.045, 13: 0.029, 17: 0.015, 19: 0.010 };
  const k = harmonicLossFactor(rel);
  near(k.sumSq, 1.045916, 1e-9); near(k.sumH2, 2.846804, 1e-9);
  near(k.sumSq, 1.0460, 5e-4); near(k.sumH2, 2.8508, 5e-3); near(k.FHL, 2.725, 5e-3);
  // REXPOWER örneği: 0,20 / 0,14 / 0,09 / 0,07 (5, 7, 11, 13) → 4,7686/1,0726 = 4,4459; PEC-R 0,10, PLL-R 1,10 → Imax = √(1,1/1,44459) = 0,8726
  const k2 = harmonicLossFactor({ 5: 0.2, 7: 0.14, 11: 0.09, 13: 0.07 });
  near(k2.sumSq, 1.0726, 1e-9); near(k2.sumH2, 4.7686, 1e-9); near(k2.FHL, 4.7686 / 1.0726, 1e-12);
  near(maxCurrentPu(k2.FHL, 0.1, 1.1), Math.sqrt(1.1 / (1 + 0.1 * 4.7686 / 1.0726)), 1e-12);
  near(maxCurrentPu(k2.FHL, 0.1, 1.1), 0.8726, 1e-4);
  near(maxCurrentPu(1, 0.1, 1.1), 1, 1e-12); // sinüs akımda Imax = 1 pu
  assert.ok(Number.isNaN(maxCurrentPu(2, -1, 1)));
});

test('analyze: trafo K (anma akımına göre) ve C57.110 yük azaltma', () => {
  // Trafo 1000 kVA (IR = 1443,38 A), yük I1 = 1000 A, 5. %20 → I5 = 200 A
  // FHL = (1 + 0,04·25)/(1 + 0,04) = 2/1,04 = 1,923077
  // K_IR = (1000/1443,38)² + (200/1443,38)²·25 = 0,48 + 0,48 = 0,96
  // PEC-R = 0,15 (PLL-R boş → 1,15): Imax = √(1,15/(1 + 1,923077·0,15)) = √(1,15/1,288462) = √0,892537 = 0,944742
  // Irms/IR = √(1000² + 200²)/1443,38 = 1019,80/1443,38 = 0,706540 ≤ Imax → uygun
  const r = analyze({ Un: 400, src: 'trafo', Sn: 1000, uk: 6, PECR: 0.15, PLLR: '', loads: [{ mode: 'I', I1: 1000, spec: 'table', pct: { 5: 20 } }] });
  near(r.tr.FHL, 2 / 1.04, 1e-12); near(r.tr.K, r.tr.FHL, 0);
  near(r.tr.KIR, 0.96, 1e-9);
  assert.equal(r.tr.PLLRassumed, true); near(r.tr.PLLR, 1.15, 1e-12);
  near(r.tr.Imax, Math.sqrt(1.15 / (1 + (2 / 1.04) * 0.15)), 1e-12); near(r.tr.Imax, 0.944742, 1e-6);
  near(r.tr.loadPu, Math.hypot(1000, 200) / (1e6 / (Math.sqrt(3) * 400)), 1e-12);
  assert.equal(r.tr.ok, true);
  near(r.tr.Smax, r.tr.Imax * 1000, 1e-9);
});

test('Nötr akımı: dengeli 3F4T, 3\'ün katları 3·Ih', () => {
  // I3 = 30 A, I9 = 10 A, I5 = 50 A → IN = √(90² + 30²) = 94,868 A; I3n = √(30² + 10²) = 31,623 A
  const Ih = new Array(H_MAX + 1).fill(0);
  Ih[3] = 30; Ih[9] = 10; Ih[5] = 50;
  const n = neutralCurrent(Ih);
  near(n.IN, Math.hypot(90, 30), 1e-12); near(n.I3n, Math.hypot(30, 10), 1e-12);
  // analyze: I1 = 100 A, 3. %30 → IN = 90 A, Ifaz = √(100² + 30²) = 104,403 A → IN/Ifaz = 0,862
  const r = analyze({ Un: 400, src: 'sk', Sk: 20, loads: [{ mode: 'I', I1: 100, spec: 'table', pct: { 3: 30 } }] });
  near(r.neutral.IN, 90, 1e-9); near(r.neutral.ratio, 90 / Math.hypot(100, 30), 1e-12);
});

test('IEC 60364-5-52:2009/AMD1:2024 Tablo E.52.1 ve kayıp dengesinden türetilen kontrol', () => {
  assert.equal(ANNEX_E_2024.length, 10);
  // THDi3n %30 → k = 0,86 → IzB ≥ 100/0,86 = 116,28 A; yarı kesit nötr: NA
  const a = annexE2024(100, 30);
  near(a.x, 30); assert.equal(a.row, 30); assert.equal(a.kEq, 0.86); near(a.IzEq, 116.27907, 1e-5); assert.equal(a.kHalf, null);
  // %22 → bir üst satır (%25) → 0,89 (güvenli taraf)
  assert.equal(annexE2024(100, 22).kEq, 0.89);
  // %12 → %15 satırı: 0,96 / yarı kesit 0,93
  const c = annexE2024(100, 12); assert.equal(c.kEq, 0.96); assert.equal(c.kHalf, 0.93); near(c.IzHalf, 100 / 0.93, 1e-12);
  assert.equal(annexE2024(100, 0).kEq, 1);
  assert.equal(annexE2024(100, 55).outOfTable, true);
  // Bağımsız kontrol: aynı kesitli nötrde kayıp dengesi 3·k²·(1 + x²) + 9·k²·x² = 3 → k = 1/√(1 + 4x²)
  // yarı kesitli nötrde (rN = 2·rl) k = 1/√(1 + 7x²). Tablo değerleri bu bağıntıyla ±0,006 içinde.
  for (const [t, kEq, kHalf] of ANNEX_E_2024) {
    const x = t / 100;
    near(kEq, 1 / Math.sqrt(1 + 4 * x * x), 0.006, `eşit kesit %${t}`);
    if (kHalf) near(kHalf, 1 / Math.sqrt(1 + 7 * x * x), 0.006, `yarı kesit %${t}`);
  }
});

test('AMD1 öncesi Ek E (2009) — Leonardo Energy / Fluke örneği (IL = 39 A)', () => {
  // %20 → faz akımına göre, 39/0,86 = 45,35 A
  const a = annexE2009(39, 0.2 * 39);
  assert.equal(a.basis, 'phase'); assert.equal(a.k, 0.86); near(a.Isize, 45.3488, 1e-4);
  // %40 → IN = 39·0,4·3 = 46,8 A → 46,8/0,86 = 54,42 A
  const b = annexE2009(39, 0.4 * 39);
  assert.equal(b.basis, 'neutral'); near(b.IN, 46.8, 1e-9); near(b.Isize, 54.4186, 1e-4);
  // %50 → IN = 58,5 A, k = 1
  const c = annexE2009(39, 0.5 * 39);
  assert.equal(c.k, 1); near(c.Isize, 58.5, 1e-9);
  // ≤ %15 → k = 1, faz akımı
  const d = annexE2009(39, 0.1 * 39); assert.equal(d.k, 1); near(d.Isize, 39, 1e-12);
});

test('analyze: kablo devresi seçimi (yük) ve Ek E sonuçları', () => {
  const st = { Un: 400, src: 'sk', Sk: 20, cableOf: 1, loads: [
    { name: 'A', mode: 'I', I1: 200, spec: '6p' },
    { name: 'LED', mode: 'I', I1: 100, spec: 'table', pct: { 3: 30 } },
  ] };
  const r = analyze(st);
  assert.equal(r.cab.name, 'LED');
  near(r.cab.I1, 100); near(r.cab.IN, 90, 1e-9);
  assert.equal(r.cab.e2024.kEq, 0.86);
  near(r.cab.e2009.h3, 30 / Math.hypot(100, 30) * 100, 1e-9); // 28,7 % → faz, 0,86
  assert.equal(r.cab.e2009.k, 0.86);
  const t = analyze({ ...st, cableOf: 'total' });
  assert.equal(t.cab.name, 'Toplam (bara)'); near(t.cab.I1, 300);
});

test('CSV içe aktarma: ayırıcılar, ondalık virgül, başlık ve I1 satırı', () => {
  const a = parseSpectrumCsv('h;Sürücü 1;UPS\nI1;120;45,5\n1;100;100\n3;0;25,5\n5;35,2;12\n7;20;\n55;1;1\n');
  assert.equal(a.loads.length, 2);
  assert.equal(a.loads[0].name, 'Sürücü 1'); assert.equal(a.loads[0].I1, 120);
  assert.deepEqual(a.loads[0].pct, { 5: 35.2, 7: 20 });
  assert.deepEqual(a.loads[1].pct, { 3: 25.5, 5: 12 }); assert.equal(a.loads[1].I1, 45.5);
  assert.ok(a.warnings.some((w) => w.includes('55')));
  const b = parseSpectrumCsv('5,30.5\n7,12\n11,4.25');
  assert.equal(b.loads[0].name, 'CSV 1'); assert.deepEqual(b.loads[0].pct, { 5: 30.5, 7: 12, 11: 4.25 });
  const c = parseSpectrumCsv('﻿h\tA\n5\t"20%"\n');
  assert.deepEqual(c.loads[0].pct, { 5: 20 });
  assert.throws(() => parseSpectrumCsv(''), /boş/);
  assert.throws(() => parseSpectrumCsv('h;A\nx;y'), /bulunamadı/);
});

test('niceCeil ve normalizeState', () => {
  assert.deepEqual([0.7, 1, 1.3, 2.2, 3, 7, 12, 0.031].map(niceCeil), [1, 1, 2, 2.5, 5, 10, 20, 0.05]);
  const st = normalizeState({ loads: [{ name: 'x' }] });
  assert.equal(st.Un, 400); assert.equal(st.loads[0].spec, 'table'); assert.deepEqual(st.loads[0].pct, {});
  assert.notEqual(normalizeState({}).loads, DEFAULTS.loads); // derin kopya
});
