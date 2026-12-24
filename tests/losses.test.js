// Kayıplar, yıllık enerji, trafo seçimi, PEI, TOC ve jeneratör boyutlandırması — beklenen değerler
// test içinde adım adım yazılan elle hesaplardır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/losses.js';
import * as T from '../src/thermal.js';
import {
  pei, peiLoading, pvFactor, capitalization, toc, compareAlternatives, selectTransformer, parseTierCsv, tierCheck,
  SAMPLE_TIER_CSV, sizeGenerator, loadKVA, startKVA, voltageDip, TRAFO_KVA,
} from '../src/net/sources.js';
import { examplePanel, computePanel, computeProject } from '../src/panel.js';
import { setHost, registerLossLoadSource, lossLoadSource } from '../src/ext-api.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('thermal.js kayıp işlevlerini losses.js\'ten yeniden dışa açar (aynı nesneler)', () => {
  for (const k of ['RHO20', 'ALPHA20', 'POLE_LOSS', 'poleLoss', 'poleLossSource', 'breakerLoss', 'conductorR', 'conductorLoss', 'neutralCurrent']) {
    assert.equal(T[k], L[k], k);
  }
});

test('R(θ) = R20·[1 + α(θ − 20)] ve iletken işletme sıcaklığı', () => {
  // Cu 1 mm², 1 m: R20 = 0,017241 Ω; 70 °C: × (1 + 0,00393·50) = × 1,1965
  near(L.conductorR(1, 70, 'Cu'), 0.017241 * 1.1965, 1e-12);
  near(L.resistanceAt(0.5, 90, 'Al'), 0.5 * (1 + 0.00403 * 70), 1e-12);
  near(L.resistanceAt(1, 20), 1, 1e-15);
  // θ = 30 + (70 − 30)·(20/40)² = 40 °C
  near(L.conductorTemp({ I: 20, Iz: 40, thetaAmb: 30, thetaMax: 70 }).theta, 40, 1e-12);
  // Iz bilinmiyor → θmax (güvenli taraf)
  const u = L.conductorTemp({ I: 20, Iz: null, thetaAmb: 30, thetaMax: 90 });
  assert.equal(u.theta, 90); assert.equal(u.assumed, true);
  // aşırı yük: θmax üstü, 250 °C ile sınırlı
  near(L.conductorTemp({ I: 60, Iz: 40, thetaAmb: 30, thetaMax: 70 }).theta, 30 + 40 * 2.25, 1e-12);
  assert.equal(L.conductorTemp({ I: 400, Iz: 40, thetaAmb: 30, thetaMax: 70 }).theta, 250);
  assert.equal(L.THETA_MAX.XLPE, 90);
});

test('kablo ve bara kayıpları', () => {
  // 3F dengeli, 20 A, 4 mm² Cu, 50 m, 40 °C: R = 0,017241·(1 + 0,00393·20)/4·50
  const R = (0.017241 * (1 + 0.00393 * 20) / 4) * 50;
  const c = L.cableLoss({ I: 20, S: 4, L: 50, theta: 40, nLoaded: 3 });
  near(c.Rph, R, 1e-12); near(c.P, 3 * 400 * R, 1e-9);
  // tek fazlı: faz + nötr = 2 iletken
  near(L.cableLoss({ I: 20, S: 4, L: 50, theta: 40, nLoaded: 2 }).P, 2 * 400 * R, 1e-9);
  // 2 paralel kablo: direnç yarıya, kayıp yarıya
  near(L.cableLoss({ I: 20, S: 4, L: 50, theta: 40, nLoaded: 3, nPar: 2 }).P, 1.5 * 400 * R, 1e-9);
  assert.equal(L.cableLoss({ I: 20, S: 0, L: 50 }).P, 0);
  // bara 40×10, 1 m, 100 A dengeli, 65 °C: IN = 0
  const Rb = 0.017241 * (1 + 0.00393 * 45) / 400;
  near(L.busbarLoss({ size: '40x10', L: 1, IL: [100, 100, 100], theta: 65 }).P, 3 * 1e4 * Rb, 1e-9);
  // dengesiz: nötr akımı eklenir (100, 0, 0 → IN = 100)
  near(L.busbarLoss({ size: '40x10', L: 1, IL: [100, 0, 0], theta: 65 }).P, 2 * 1e4 * Rb, 1e-9);
  // 2 paralel bara: S = 800 mm²
  assert.equal(L.busbarLoss({ size: '40x10', n: 2, L: 1, IL: [1, 1, 1] }).S, 800);
});

test('trafo kayıpları, verim ve en yüksek verim yük oranı', () => {
  // Sr = 1000 kVA, P0 = 1,1 kW, Pk = 10,5 kW, S = 600 kVA: β = 0,6; Pyük = 10,5·0,36 = 3,78; P = 4,88 kW
  const t = L.transformerLoss({ Sr: 1000, P0: 1.1, Pk: 10.5, S: 600 });
  near(t.beta, 0.6, 1e-12); near(t.Pload, 3.78, 1e-12); near(t.P, 4.88, 1e-12);
  // η = 0,6·1000·0,9 / (540 + 1,1 + 3,78)
  near(L.transformerEfficiency({ Sr: 1000, P0: 1.1, Pk: 10.5, beta: 0.6, cos: 0.9 }), 540 / 544.88, 1e-12);
  near(L.optimalLoading({ P0: 1.1, Pk: 10.5 }), Math.sqrt(1.1 / 10.5), 1e-12);
  // verim βopt'ta en yüksek
  const b0 = L.optimalLoading({ P0: 1.1, Pk: 10.5 });
  const e = (b) => L.transformerEfficiency({ Sr: 1000, P0: 1.1, Pk: 10.5, beta: b });
  assert.ok(e(b0) > e(b0 * 0.9) && e(b0) > e(b0 * 1.1));
  assert.equal(L.optimalLoading({ P0: 1, Pk: 0 }), null);
});

test('LLF = k·LF + (1 − k)·LF², yük profili ve yıllık enerji', () => {
  near(L.lossLoadFactor(0.5, 0.3), 0.15 + 0.7 * 0.25, 1e-12);
  near(L.lossLoadFactor(1, 0.2), 1, 1e-12);
  near(L.lossLoadFactor(0, 0.2), 0, 1e-12);
  near(L.lossLoadFactor(2, 5), 1, 1e-12, 'aralığa kenetlenir');
  // 4380 h tam yük + 4380 h yarım yük: LF = 0,75; LLF = (4380 + 4380·0,25)/8760 = 0,625
  const p = L.profileFactors([{ h: 4380, f: 1 }, { h: 4380, f: 0.5 }]);
  near(p.LF, 0.75, 1e-12); near(p.LLF, 0.625, 1e-12);
  // tepe f > 1 ile girilirse normalize edilir; eksik saatler yük 0
  const q = L.profileFactors([{ h: 4380, f: 200 }, { h: 2190, f: 100 }]);
  near(q.LF, (4380 + 1095) / 8760, 1e-12); near(q.LLF, (4380 + 547.5) / 8760, 1e-12); assert.ok(q.normalized);
  assert.equal(L.profileFactors([]).ok, false);
  assert.equal(L.loadFactors({ mode: 'profile', profile: [{ h: 4380, f: 1 }, { h: 4380, f: 0.5 }] }).LLF, 0.625);
  assert.equal(L.loadFactors({ mode: 'profile', profile: [] }).mode, 'k', 'boş profilde LF+k yedeği');
  // E = 1000 W·0,325·8760 h + 500 W·8760 h = 2847 + 4380 kWh
  near(L.annualEnergy({ Ppeak: 1000, P0: 500, LLF: 0.325 }), 2847 + 4380, 1e-9);
});

test('PEI = 1 − 2·(P0 + Pc0)/(Sr·√((P0 + Pc0)/Pk))', () => {
  // Sr 1000 kVA, P0 1 kW, Pk 10 kW: 1 − 2·√10/1000
  near(pei({ Sr: 1000, P0: 1, Pk: 10 }), 1 - (2 * Math.sqrt(10)) / 1000, 1e-12);
  // iki biçim eşdeğer: 1 − 2·√((P0+Pc0)·Pk)/Sr
  near(pei({ Sr: 630, P0: 0.6, Pk: 6.5, Pc0: 0.05 }), 1 - (2 * Math.sqrt(0.65 * 6.5)) / 630, 1e-12);
  near(peiLoading({ P0: 1, Pk: 10 }), Math.sqrt(0.1), 1e-12);
  assert.equal(pei({ Sr: 1000, P0: 0, Pk: 10 }), null);
  // PEI, βPEI'deki verime eşittir (cosφ = 1, Pc0 = 0)
  const b = peiLoading({ P0: 1, Pk: 10 });
  near(pei({ Sr: 1000, P0: 1, Pk: 10 }), L.transformerEfficiency({ Sr: 1000, P0: 1, Pk: 10, beta: b }), 1e-4);
});

test('kapitalizasyon ve TOC = fiyat + A·P0 + B·Pk', () => {
  // PVF(8 %, 20 yıl) = (1,08^20 − 1)/(0,08·1,08^20)
  const q = Math.pow(1.08, 20);
  near(pvFactor(8, 20), (q - 1) / (0.08 * q), 1e-12);
  near(pvFactor(8, 20), 9.8181, 1e-4);
  assert.equal(pvFactor(0, 20), 20);
  assert.equal(pvFactor(5, 0), 0);
  // ce = 2 /kWh, 20 yıl, %0: A = 2·8760·20 = 350400; B = 2·8760·0,325·0,36·20 = 40996,8
  const c = capitalization({ price: 2, years: 20, rate: 0, LLF: 0.325, beta: 0.6 });
  near(c.A, 350400, 1e-6); near(c.B, 40996.8, 1e-6);
  // LLF verilmezse LF/k'den
  near(capitalization({ price: 1, years: 1, rate: 0, LF: 0.5, k: 0.3, beta: 1 }).B, 8760 * 0.325, 1e-9);
  near(toc({ price: 100000, P0: 1.1, Pk: 10.5 }, c), 100000 + 350400 * 1.1 + 40996.8 * 10.5, 1e-6);
});

test('alternatif karşılaştırma: düşük kayıplı pahalı trafo uzun vadede kazanır', () => {
  const alts = [
    { name: 'Ucuz', Sr: 1000, P0: 1.7, Pk: 13, price: 100000 },
    { name: 'Verimli', Sr: 1000, P0: 0.9, Pk: 9, price: 130000 },
    { name: 'Küçük', Sr: 400, P0: 0.5, Pk: 4, price: 50000 },
    { name: 'Eksik' },
  ];
  const cap = { price: 3, years: 20, rate: 6, LLF: 0.4 };
  const r = compareAlternatives(alts, { ...cap, Sload: 600 });
  assert.equal(r.best.name, 'Verimli');
  const ucuz = r.rows.find((x) => x.name === 'Ucuz');
  const pvf = pvFactor(6, 20);
  near(ucuz.A, 3 * 8760 * pvf, 1e-6);
  near(ucuz.B, 3 * 8760 * 0.4 * 0.36 * pvf, 1e-6);
  near(ucuz.TOC, 100000 + ucuz.A * 1.7 + ucuz.B * 13, 1e-6);
  near(ucuz.delta, ucuz.TOC - r.best.TOC, 1e-9);
  assert.equal(r.rows.find((x) => x.name === 'Küçük').overload, true, '600 kVA yükte 400 kVA aşırı yüklü — sıralamaya girmez');
  assert.equal(r.rows.find((x) => x.name === 'Küçük').rank, undefined);
  assert.equal(r.rows.find((x) => x.name === 'Eksik').ok, false);
  // enerji fiyatı sıfırsa yalnız satın alma fiyatı belirler
  assert.equal(compareAlternatives(alts.slice(0, 2), { price: 0, years: 20, rate: 6, Sload: 600 }).best.name, 'Ucuz');
});

test('trafo seçimi: eşzamanlılık, yedek, βmax, paralel ve n−1', () => {
  // 500 kVA × 0,8 × 1,2 = 480 kVA → 500 kVA
  let s = selectTransformer({ loadKVA: 500, diversity: 0.8, reserve: 20 });
  near(s.Sreq, 480, 1e-9); assert.equal(s.Sr, 500); near(s.beta, 400 / 500, 1e-12);
  // βmax %80 → 600 kVA → 630 kVA
  assert.equal(selectTransformer({ loadKVA: 500, diversity: 0.8, reserve: 20, maxLoading: 80 }).Sr, 630);
  // 2 paralel → 240 → 250 kVA; n−1 yedekli → 480 → 500 kVA
  assert.equal(selectTransformer({ loadKVA: 500, diversity: 0.8, reserve: 20, n: 2 }).Sr, 250);
  s = selectTransformer({ loadKVA: 500, diversity: 0.8, reserve: 20, n: 2, redundant: true });
  assert.equal(s.Sr, 500); near(s.beta, 400 / 1000, 1e-12, 'normal işletmede iki trafo paylaşır');
  // tek trafoda yedekli istenirse uyarı
  assert.ok(selectTransformer({ loadKVA: 100, redundant: true }).warnings.length);
  // listeyi aşan yük
  const big = selectTransformer({ loadKVA: 5000 });
  assert.equal(big.Sr, null); assert.ok(big.warnings.some((w) => /trafo sayısını/.test(w)));
  assert.equal(selectTransformer({ loadKVA: 0 }).ok, false);
  assert.deepEqual(TRAFO_KVA.slice(0, 3), [50, 63, 100]);
  // TOC ölçütü: yeterli alternatifler arasından en düşük TOC
  const t = selectTransformer({ loadKVA: 500, diversity: 0.8, reserve: 20, criterion: 'toc',
    alternatives: [{ name: 'A', Sr: 500, P0: 1.2, Pk: 7, price: 50000 }, { name: 'B', Sr: 630, P0: 0.8, Pk: 6, price: 60000 }, { name: 'C', Sr: 400, P0: 0.5, Pk: 4, price: 10 }],
    cap: { price: 3, years: 20, rate: 5, LLF: 0.4 } });
  assert.equal(t.criterion, 'toc');
  assert.ok(['A', 'B'].includes(t.best.name), 'C yetersiz güçte, dışarıda');
  assert.equal(t.compare.rows.length, 2);
});

test('kademe tablosu (kullanıcı verisi): ayrıştırma, ara değer, denetim', () => {
  const p = parseTierCsv(SAMPLE_TIER_CSV);
  assert.equal(p.errors.length, 0);
  assert.equal(p.rows.length, 7);
  assert.match(SAMPLE_TIER_CSV, /KURGUSAL/);
  // 630 kVA: P0 700 W ≤ 750 ✓, Pk 6500 W > 6000 ✗
  const c = tierCheck({ Sr: 630, P0: 0.7, Pk: 6.5 }, p.rows);
  assert.equal(c.okP0, true); assert.equal(c.okPk, false); assert.equal(c.ok, false); assert.equal(c.interp, false);
  // 500 kVA: 400 ile 630 arasında doğrusal: P0max = 550 + (100/230)·200
  const d = tierCheck({ Sr: 500, P0: 0.5, Pk: 4 }, p.rows);
  assert.equal(d.interp, true); near(d.lim.P0max, 550 + (100 / 230) * 200, 1e-9); assert.equal(d.ok, true);
  assert.equal(tierCheck({ Sr: 50, P0: 0.1, Pk: 1 }, p.rows).outside, true);
  // PEImin sütunu, ondalık virgül, sekme ayraç, hatalı satır
  const q = parseTierCsv('Sr\tP0\tPk\tPEI\n1000\t\t\t99,3\nabc\t1\t1\n2000\tx\t1');
  assert.equal(q.rows.length, 1); assert.equal(q.rows[0].PEImin, 99.3); assert.equal(q.errors.length, 2);
  const e = tierCheck({ Sr: 1000, P0: 1, Pk: 10 }, q.rows);
  assert.equal(e.okPei, true, 'PEI %99,37 ≥ %99,3'); assert.equal(e.okP0, null);
});

test('jeneratör: sürekli yük, kalkış basamağı, gerilim çökmesi', () => {
  const loads = [
    { name: 'Aydınlatma+priz', kW: 50, cos: 0.9 },
    { name: 'Pompa', kW: 30, cos: 0.85, eta: 0.9, motor: true, kst: 7, start: 'DOL' },
  ];
  // Spompa = 30/0,9/0,85 = 39,216 kVA; Skalkış = 7·39,216 = 274,51 kVA
  near(loadKVA(loads[1]), 30 / 0.9 / 0.85, 1e-9);
  near(startKVA(loads[1]), 7 * 30 / 0.9 / 0.85, 1e-9);
  near(startKVA({ ...loads[1], start: 'YD' }), (7 * 30 / 0.9 / 0.85) / 3, 1e-9);
  assert.equal(startKVA(loads[0]), 0);
  const g = sizeGenerator({ loads, diversity: 1, maxLoading: 80, xd: 0.25, dip: 15, startCap: 2.5 });
  const Srun = 50 / 0.9 + 30 / 0.9 / 0.85, Sst = 7 * 30 / 0.9 / 0.85;
  near(g.Srun, Srun, 1e-9); near(g.Scont, Srun / 0.8, 1e-9);
  // Sgen ≥ Skalkış·x′d·(1 − d)/d = 274,51·0,25·0,85/0,15
  near(g.Sdip, Sst * 0.25 * 0.85 / 0.15, 1e-9);
  near(g.Scap, (Srun - 30 / 0.9 / 0.85 + Sst) / 2.5, 1e-9);
  assert.equal(g.governing, 'kalkışta gerilim çökmesi');
  assert.equal(g.Sgen, 400);
  near(g.dipAt, voltageDip(Sst, 400, 0.25), 1e-12);
  near(voltageDip(Sst, 400, 0.25), (0.25 * Sst / 400) / (1 + 0.25 * Sst / 400), 1e-12);
  assert.ok(g.dipAt <= 0.15);
  // frekans çevirici ile kalkış: sürekli yük belirler
  const v = sizeGenerator({ loads: [loads[0], { ...loads[1], start: 'VFD' }], maxLoading: 80 });
  assert.equal(v.governing, 'sürekli yük');
  assert.equal(sizeGenerator({ loads: [] }).ok, false);
});

test('networkLosses: yeni pano, elle hesapla aynı devre kaybı; RDF² ölçeklenmesi; trafo', () => {
  const pn = examplePanel();
  const res = new Map([[pn.name, computePanel(pn)]]);
  const st = L.fillDefaults({ price: 2 });
  const r = L.networkLosses([pn], res, st, { source: { Sr: 400, Pk: 4.6 } });
  // devre 1 (aydınlatma, L1, NYM 3x1,5, 25 m, B6?): 2 iletken, θ = 30 + 40·(I/Iz′)²
  const row = res.get(pn.name).rows[0];
  const th = 30 + 40 * (row.I / row.IzC) ** 2;
  const R = (0.017241 * (1 + 0.00393 * (th - 20)) / 1.5) * 25;
  const c1 = r.circuits.find((c) => c.no === '1');
  near(c1.Pcable, 2 * row.I * row.I * R, 1e-9, 'kablo');
  near(c1.Pdev, 2 * T.poleLoss(row.InUsed) * (row.I / row.InUsed) ** 2, 1e-9, 'KAK\'lı devre 2 kutup');
  near(c1.pct, (c1.P / (row.Pel * 1000)) * 100, 1e-9);
  // sıralama büyükten küçüğe
  for (let i = 1; i < r.circuits.length; i++) assert.ok(r.circuits[i - 1].P >= r.circuits[i].P);
  // trafo: P0 yok → uyarı, yalnız yük kaybı; S = Pt/cos
  const res0 = res.get(pn.name);
  near(r.trafo.S, res0.Pt / res0.cos, 1e-9);
  near(r.trafo.P, 4.6 * (r.trafo.S / 400) ** 2, 1e-12);
  assert.ok(r.warnings.some((w) => /P0/.test(w)));
  // enerji ve maliyet
  near(r.E, r.Eline + r.trafo.E, 1e-9);
  near(r.cost, r.E * 2, 1e-9);
  near(r.lineW, r.items.reduce((s, i) => s + i.P, 0), 1e-9);
  // P0 eklenince boşta kayıp enerjisi tam yıl
  const r2 = L.networkLosses([pn], res, L.fillDefaults({ P0: 0.93 }), { source: { Sr: 400, Pk: 4.6 } });
  near(r2.trafo.E0, 0.93 * 8760, 1e-9);
  // sabit θ ve RDF = 0,5: kablo kayıpları 1/4 (sıcaklık sabit)
  const a = L.networkLosses([pn], res, L.fillDefaults({ thetaMode: 'fixed', theta: 70 }), {});
  const b = L.networkLosses([pn], res, L.fillDefaults({ thetaMode: 'fixed', theta: 70, rdf: 0.5 }), {});
  near(b.byKind.cable, a.byKind.cable / 4, 1e-9);
  assert.equal(a.trafo, null, 'kaynak yoksa trafo yok');
  // trafo kapalı
  assert.equal(L.networkLosses([pn], res, L.fillDefaults({ includeTrafo: false }), { source: { Sr: 400, Pk: 4.6 } }).trafo, null);
});

test('networkLosses: tali pano beslemesi, kök besleme, yük akışı kancası, bara', () => {
  const a = examplePanel(); a.name = 'ADP';
  const b = examplePanel(); b.name = 'TP-2'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 40, S: 10, mat: 'Cu', n: 1 };
  const list = [a, b];
  const res = computeProject(list, null);
  const r = L.networkLosses(list, res, L.fillDefaults({}), {});
  assert.ok(r.items.some((i) => i.kind === 'feeder' && i.panel === 'ADP'), 'kök panonun kaynak beslemesi');
  assert.ok(!r.items.some((i) => i.kind === 'feeder' && i.panel === 'TP-2'), 'tali besleme üst panoda (sanal satır) sayılır');
  assert.ok(r.circuits.some((c) => c.virtual && c.no === '→TP-2'));
  assert.ok(r.panels.find((p) => p.name === 'ADP').main > 0);
  // yük akışı: tüm devrelerde 10 A, pano girişinde [5, 5, 5]
  const lf = L.networkLosses(list, res, L.fillDefaults({ thetaMode: 'fixed', theta: 70 }), {
    currentOf: (kind) => (kind === 'circuit' ? 10 : [5, 5, 5]), transformerKVA: 123,
  });
  assert.equal(lf.currentSrc, 'loadflow');
  const c1 = lf.circuits.find((c) => c.panel === 'ADP' && c.no === '1');
  near(c1.Pcable, 2 * 100 * (0.017241 * (1 + 0.00393 * 50) / 1.5) * 25, 1e-9);
  // bara: ADP 30x5, 0,6 m
  const wb = L.networkLosses(list, res, L.fillDefaults({}), { busbars: { ADP: { size: '30x5', L: 0.6 } } });
  assert.ok(wb.byKind.bus > 0);
  const csv = L.lossCsv(wb);
  assert.ok(csv.startsWith('﻿')); assert.match(csv, /Toplam/); assert.match(csv, /bara/);
});

test('fillDefaults: eksik anahtarlar ve alt nesneler tamamlanır, varsayılanlar paylaşılmaz', () => {
  const s = L.fillDefaults({ sel: { n: 2 }, gen: null });
  assert.equal(s.sel.n, 2); assert.equal(s.sel.reserve, L.DEFAULTS.sel.reserve);
  assert.ok(Array.isArray(s.gen.loads)); assert.equal(s.k, 0.3);
  s.alternatives.push({}); s.profile.push({});
  assert.equal(L.DEFAULTS.alternatives.length, 0); assert.equal(L.DEFAULTS.profile.length, 3);
});

test('ext: hesap, yük akışı kancası ve rapor bölümü (Proxy + gerçek PdfDoc)', async () => {
  const pn = examplePanel();
  const proj = { list: [pn], cur: 0, source: { Sr: 250, uk: 4, Pk: 3.25, Ur: 400 }, ext: {
    losses: { report: true, price: 3, P0: 0.6, tiers: SAMPLE_TIER_CSV, alternatives: [{ name: 'X', Sr: 250, P0: 0.4, Pk: 3, price: 40000 }, { name: 'Y', Sr: 250, P0: 0.6, Pk: 3.25, price: 30000 }],
      gen: { loads: [{ name: 'M', kW: 11, motor: true, cos: 0.85, eta: 0.9, kst: 7, start: 'DOL' }] } },
    thermal: { panels: { [pn.name]: { W: 800, bus: { on: true, size: '30x5', n: 1 } } } },
  } };
  setHost({ project: () => proj, saveProject() {}, h: () => null, fmt: (v) => String(v) });
  const ext = await import('../src/ext/losses.js');
  const A = ext.computeAll();
  assert.ok(A.net.byKind.bus > 0, 'ısıl hesaptaki bara kayba eklenir');
  assert.ok(A.net.trafo && A.net.trafo.P0 === 0.6);
  assert.ok(A.sel.ok && A.sel.Sr > 0);
  assert.equal(A.cmp.rows.length, 2);
  assert.ok(A.cur.pei > 0.98 && A.cur.pei < 1);
  assert.ok(A.gen.ok && A.gen.Sgen > 0);
  // yük akışı kaynağı kaydolunca akımlar ondan gelir
  const off = registerLossLoadSource(() => ({ label: 'test yük akışı', currentOf: () => 1, transformerKVA: 50 }));
  assert.ok(lossLoadSource({}));
  const B = ext.computeAll();
  assert.equal(B.net.currentSrc, 'loadflow'); assert.equal(B.net.currentLabel, 'test yük akışı'); near(B.net.trafo.S, 50, 1e-12);
  off();
  assert.equal(lossLoadSource({}), null);
  // hatalı kaynak yok sayılır
  const off2 = registerLossLoadSource(() => { throw new Error('x'); });
  assert.equal(ext.computeAll().net.currentSrc, 'Ib');
  off2();
  // panolardan jeneratör yükleri
  const gl = ext.genLoadsFromPanels([pn]);
  assert.ok(gl.some((l) => l.motor) && gl.some((l) => !l.motor));
  // rapor bölümü
  const calls = [];
  const D = new Proxy({}, { get: (_t, k) => (...a) => { calls.push([k, a]); } });
  const issues = [];
  ext.reportSection(D, { list: [pn], res: new Map([[pn.name, computePanel(pn)]]), src: proj.source, issues });
  assert.ok(calls.some(([k, a]) => k === 'heading' && /Kayıplar/.test(a[0])));
  assert.ok(calls.filter(([k]) => k === 'table').length >= 2);
  // rapor işareti yoksa yazılmaz
  proj.ext.losses.report = false;
  const c2 = [];
  ext.reportSection(new Proxy({}, { get: (_t, k) => (...a) => { c2.push(k); } }), { list: [pn] });
  assert.equal(c2.length, 0);
  proj.ext.losses.report = true;
  const { PdfDoc } = await import('../src/pdfdoc.js');
  const P = new PdfDoc({ title: 'test' });
  ext.reportSection(P, { list: [pn], issues: [] });
  const bytes = await P.build();
  assert.equal(new TextDecoder('latin1').decode(bytes.slice(0, 5)), '%PDF-');
});
