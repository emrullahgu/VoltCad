// Ağ çapında harmonik yük akışı (src/net/harmflow.js): tek baralı analitik durum (harmonics.analyze ile özdeşlik, paralel
// rezonans h_r = √(Xc/X1)), iki baralı el hesabı, toplama yasaları, deri etkisi, 3'ün katı (sıfır bileşen) yolu, frekans taraması,
// ağ modeli (kurgusal bina) üzerinde tam çalışma ve işçi işlemleri. Beklenen değerler kapalı biçimde (yorumlarda) hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  solveHarmonicFlow, frequencyScan, findResonances, skinYs, seriesZ, shuntY, normalizeHfSettings, resolveSpectrum, harmonicOrders,
  runHarmonicStudy, evaluateHarm, prepareHarm, flowProfiles, filterSearch, HF_DEFAULTS,
} from '../src/net/harmflow.js';
import { analyze, normalizeState, idealSpectrum } from '../src/harmonics.js';
import { designFilter } from '../src/net/filters.js';
import { buildNetModel } from '../src/net/model.js';
import { computeProject } from '../src/panel.js';
import { runOp } from '../src/net/solverops.js';
import '../src/net/harmops.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

const SQ3 = Math.sqrt(3);
const near = (a, b, rel = 1e-9, abs = 1e-12, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b))), `${msg} beklenen ${b}, bulunan ${a}`);

/** Tek bara: Sk [MVA], R/X, kondansatör Qc [kVAr] (p = 0), ideal 6 darbeli I1 [A] */
function oneBus({ Un = 400, Sk = 20, RX = 0.1, Qc = 0, I1 = 500, law = 'arith', spec = idealSpectrum(6) } = {}) {
  const X1 = (Un * Un) / (Sk * 1e6);
  const shunts = [{ id: 'S:Q', node: 'B', name: 'Şebeke', kind: 'source', srcKind: 'grid', R: RX * X1, X: X1, R0: RX * X1, X0: X1 }];
  if (Qc > 0) {
    const F = designFilter({ type: 'cap', U: Un, Qeff: Qc });
    shunts.push({ id: 'F:0:B', node: 'B', name: 'Kond.', kind: 'filter', type: 'cap', conn: 'delta', Xc: F.Xc, XL: 0, R: 0, F });
  }
  return {
    f1: 50, hmax: 50, opts: { law, skin: 'none', srcR: 'const', triplen: 'pos' },
    nodes: [{ id: 'B', name: 'B', Un, kind: 'bus', on: true }], series: [], shunts,
    injections: [{ id: 'L', node: 'B', name: 'Yük', I1, phi1: 0, pct: spec, ang: {} }], fund: [{ node: 'B', I1, ang: 0 }],
    I1br: null, I1src: null, pcc: 'S:Q', issues: [], X1,
  };
}

test('tek bara: THDv ve Vh, harmonics.analyze() ile özdeş (kondansatörlü ve kondansatörsüz)', () => {
  for (const Qc of [0, 200]) {
    const hn = oneBus({ Qc });
    const R = solveHarmonicFlow(hn);
    const E = evaluateHarm(hn, R, normalizeHfSettings({}));
    const ref = analyze(normalizeState({ Un: 400, src: 'sk', Sk: 20, RX: 0.1, Qc: Qc || '', p: '', loads: [{ name: 'Yük', n: 1, mode: 'I', I1: 500, cos: 1, spec: '6p', pct: {} }] }));
    assert.ok(ref.ok);
    near(E.buses[0].THDv, ref.THDv, 1e-9, 1e-12, `Qc=${Qc} THDv`);
    for (const r of ref.rows) if (r.I > 0) near(R.V.B[r.h], r.V, 1e-9, 1e-12, `h=${r.h}`);
    // PCC: kaynağa akan harmonik akımı = I·|Zp/Zs| (akım bölücü); kondansatörsüz Ih = enjeksiyon
    if (!Qc) for (const h of R.orders) near(R.Ish['S:Q'][h], (500 * idealSpectrum(6)[h]) / 100, 1e-9);
  }
});

test('tek bara: paralel rezonans h_r = √(Xc/X1) = √(Sk/Qc) — frekans taraması tepe noktası', () => {
  // Sk = 20 MVA, Qc = 200 kVAr → h_r = √(20000/200) = 10 (R/X = 0,01: çok az sönüm, tepe kayması ihmal edilebilir)
  const hn = oneBus({ Qc: 200, RX: 0.01 });
  const sc = frequencyScan(hn, { from: 2, to: 20, step: 0.01, nodes: ['B'] });
  const par = sc.resonances.filter((r) => r.type === 'parallel');
  assert.equal(par.length, 1);
  near(par[0].h, 10, 2e-3, 0, 'h_r');
  near(par[0].f, 500, 2e-3, 0, 'f_r');
  // tepe |Z| ≈ Q·X(h_r) = X1·h_r / (R/X) — R = 0,01·X1 sabit: |Zp| = (h·X1)² / R
  const X1 = hn.X1;
  near(par[0].Z, (10 * X1) ** 2 / (0.01 * X1), 0.02, 0, 'Zpeak');
  // rezonans bölgesinde 11. harmonik büyütülür: Vh(11) > Ih·h·X1
  const R = solveHarmonicFlow(hn);
  assert.ok(R.V.B[11] > (500 / 11) * 11 * X1);
  // kondansatörsüz: tepe yok (|Z| tekdüze artar)
  const sc0 = frequencyScan(oneBus({ Qc: 0 }), { from: 1, to: 50, step: 0.05, nodes: ['B'] });
  assert.equal(sc0.resonances.length, 0);
});

test('findResonances: tepe / çukur ve parabolik ara değer', () => {
  const hs = [], Z = [];
  for (let h = 1; h <= 10; h += 0.1) { hs.push(h); Z.push(1 + 1 / (0.01 + (h - 4.33) ** 2)); }
  const r = findResonances(hs, Z);
  assert.equal(r.length, 1);
  assert.equal(r[0].type, 'parallel');
  assert.ok(Math.abs(r[0].h - 4.33) < 0.02);
  const r2 = findResonances(hs, Z.map((z) => 1 / z));
  assert.equal(r2[0].type, 'series');
});

test('iki bara: V1 = I·Zs(h), V2 = I·(Zs + Zc)(h); dal akımı = enjeksiyon; toplama yasaları', () => {
  // Zs = 0,001 + j0,008 Ω, kablo Zc = 0,02 + j0,008 Ω (deri etkisi yok), B2'de 5. harmonik 20 A + 7. harmonik 14 A
  const hn = {
    f1: 50, hmax: 50, opts: { law: 'arith', skin: 'none', srcR: 'const', triplen: 'pos' },
    nodes: [{ id: 'B1', name: 'B1', Un: 400, kind: 'bus', on: true }, { id: 'B2', name: 'B2', Un: 400, kind: 'bus', on: true }],
    series: [{ id: 'K', a: 'B1', b: 'B2', name: 'Kablo', kind: 'feeder', R: 0.02, X: 0.008, Rn: 0.02, Xn: 0.008, three: true }],
    shunts: [{ id: 'S:Q', node: 'B1', kind: 'source', R: 0.001, X: 0.008, R0: 0.001, X0: 0.008 }],
    injections: [{ id: 'A', node: 'B2', I1: 100, phi1: 0, pct: { 5: 20, 7: 14 }, ang: {} }], fund: [{ node: 'B2', I1: 100, ang: 0 }], pcc: 'S:Q', issues: [],
  };
  const R = solveHarmonicFlow(hn);
  for (const [h, I] of [[5, 20], [7, 14]]) {
    near(R.V.B1[h], I * Math.hypot(0.001, h * 0.008), 1e-9);
    near(R.V.B2[h], I * Math.hypot(0.021, h * 0.016), 1e-9);
    near(R.I.K[h], I, 1e-9);
    near(R.Ish['S:Q'][h], I, 1e-9);
  }
  near(R.I1.K, 100, 1e-9); // temel bileşen dal akımı = aşağı akış yük akımı
  assert.deepEqual(R.orders, [5, 7]);
  // iki eşit kaynak (aynı bara): aritmetik = 2×; IEC (h = 5, α = 1,4) = 2^(1/1,4)×; fazör (açısız) = 2× (aynı faz)
  const two = (law) => solveHarmonicFlow({ ...hn, opts: { ...hn.opts, law }, injections: [hn.injections[0], { ...hn.injections[0], id: 'B' }] });
  const one = R.V.B2[5];
  near(two('arith').V.B2[5], 2 * one, 1e-9);
  near(two('iec').V.B2[5], 2 ** (1 / 1.4) * one, 1e-9);
  near(two('iec').V.B2[13] ?? 0, 0, 0, 1e-12);
  near(two('phasor').V.B2[5], 2 * one, 1e-9);
  // fazör: biri 180° kaydırılmış (spektrum açısı) → sönümlenir
  const opp = solveHarmonicFlow({ ...hn, opts: { ...hn.opts, law: 'phasor' }, injections: [hn.injections[0], { ...hn.injections[0], id: 'B', ang: { 5: 180, 7: 180 } }] });
  assert.ok(opp.V.B2[5] < 1e-9 * one);
});

test('deri etkisi ys (IEC 60287-1-1 2.1.2) ve R(h)', () => {
  // 240 mm² Cu, 70 °C: R′ ≈ 0,0754e-3·(1 + 0,00393·50) Ω/m
  const Rp = 0.0754e-3 * (1 + 0.00393 * 50);
  const xs2 = (8 * Math.PI * 50 * 1e-7) / Rp;
  near(skinYs(50, Rp), xs2 ** 2 / (192 + 0.8 * xs2 ** 2), 1e-12);
  assert.ok(skinYs(50, Rp) < 0.02 && skinYs(50, Rp) > 0.005); // 50 Hz'de ~%1
  // xs > 3,8 bölgesi (h = 13): ys = 0,354·xs − 0,733
  const xs13 = Math.sqrt((8 * Math.PI * 650 * 1e-7) / Rp);
  assert.ok(xs13 > 3.8);
  near(skinYs(650, Rp), 0.354 * xs13 - 0.733, 1e-12);
  // ara bölge sürekliliği (xs = 2,8 ve 3,8 sınırlarında yaklaşık süreklilik)
  const RpAt = (xs) => (8 * Math.PI * 50 * 1e-7) / (xs * xs);
  assert.ok(Math.abs(skinYs(50, RpAt(2.8 - 1e-9)) - skinYs(50, RpAt(2.8 + 1e-9))) < 0.01);
  assert.ok(Math.abs(skinYs(50, RpAt(3.8 - 1e-9)) - skinYs(50, RpAt(3.8 + 1e-9))) < 0.01);
  const s = { R: 0.01, X: 0.008, Rn: 0.02, Xn: 0.008, rp: Rp, rpn: 2 * Rp };
  near(seriesZ(s, 5, { skin: 'none' }).re, 0.01);
  near(seriesZ(s, 5, { skin: 'sqrt' }).re, 0.01 * Math.sqrt(5));
  near(seriesZ(s, 5, { skin: 'iec60287', f1: 50 }).re, 0.01 * (1 + skinYs(250, Rp)));
  near(seriesZ(s, 5, { skin: 'none' }).im, 0.04);
  // sıfır bileşen eşdeğeri: Zf + 3·Zn
  const z0 = seriesZ(s, 3, { skin: 'none' }, true);
  near(z0.re, 0.01 + 3 * 0.02); near(z0.im, 3 * 0.008 + 9 * 0.008);
});

test('3\'ün katı harmonikler: üçgen kondansatör yol vermez, trafo yalnız ZT (Dyn), nötr akımı 3·I3', () => {
  const cap = { kind: 'filter', conn: 'delta', Xc: 3, XL: 0, R: 0 };
  assert.equal(shuntY(cap, 3, {}, true), null);
  assert.ok(shuntY(cap, 5, {}, false));
  assert.ok(shuntY({ ...cap, conn: 'star' }, 3, {}, true));
  const src = { kind: 'source', R: 0.002, X: 0.01, R0: 0.0015, X0: 0.009 };
  const y0 = shuntY(src, 3, {}, true), y1 = shuntY(src, 3, {}, false);
  near(1 / Math.hypot(y0.re, y0.im), Math.hypot(0.0015, 0.027));
  near(1 / Math.hypot(y1.re, y1.im), Math.hypot(0.002, 0.03));
  // dengeli 3F4T dal: IN = 3·√ΣI3k²
  const hn = oneBus({ spec: { 3: 30, 5: 10, 9: 10 } });
  hn.nodes.push({ id: 'B2', name: 'B2', Un: 400, kind: 'bus', on: true });
  hn.series = [{ id: 'K', a: 'B', b: 'B2', name: 'K', kind: 'feeder', R: 0.01, X: 0.005, Rn: 0.01, Xn: 0.005, three: true }];
  hn.injections[0].node = 'B2'; hn.fund[0].node = 'B2';
  hn.opts.triplen = 'zero';
  const R = solveHarmonicFlow(hn);
  const E = evaluateHarm(hn, R, normalizeHfSettings({}));
  const b = E.branches.find((x) => x.id === 'K');
  near(b.IN, 3 * Math.hypot(150, 50), 1e-9);
  near(b.I1, 500, 1e-9);
  near(b.THDi, Math.hypot(150, 50, 50) / 500 * 100, 1e-9);
  // K-faktörü = Σ(Ih/I1)²h² / Σ(Ih/I1)²
  const rel = [[1, 1], [3, 0.3], [5, 0.1], [9, 0.1]];
  near(b.K, rel.reduce((s, [h, r]) => s + r * r * h * h, 0) / rel.reduce((s, [, r]) => s + r * r, 0), 1e-9);
  // 3. harmonik gerilim düşümü sıfır bileşen eşdeğeriyle: |I3|·|Zf + 3Zn| (kablo) eklenir
  near(R.V.B2[3] - R.V.B[3] > 0 ? 1 : 0, 1);
});

test('hazırlık: sıfır empedanslı dal ve ideal kaynak sayısal tabanla (akım hesaplanır), dönüşsüz ada hesap dışı', () => {
  const hn = {
    f1: 50, hmax: 50, opts: { law: 'arith', skin: 'none', srcR: 'const', triplen: 'pos' },
    nodes: ['A', 'B', 'C', 'D'].map((id) => ({ id, name: id, Un: 400, kind: 'bus', on: true })),
    series: [{ id: 'k1', a: 'A', b: 'B', R: 0, X: 0 }, { id: 'k2', a: 'B', b: 'C', R: 0.01, X: 0.01 }],
    shunts: [{ id: 'S', node: 'A', kind: 'source', ground: true }],
    injections: [{ id: 'x', node: 'C', I1: 10, phi1: 0, pct: { 5: 10 }, ang: {} }, { id: 'y', node: 'D', I1: 10, phi1: 0, pct: { 5: 10 }, ang: {} }], fund: [{ node: 'C', I1: 10, ang: 0 }], pcc: null, issues: [],
  };
  const P = prepareHarm(hn);
  assert.equal(P.m, 3);
  assert.equal(P.idx[3], -2); // D yüzer
  assert.deepEqual(P.floating, ['D']);
  const R = solveHarmonicFlow(hn);
  near(R.V.C[5], 1 * Math.hypot(0.01, 0.05), 1e-5);
  assert.ok(R.V.A[5] < 1e-6 && R.V.B[5] < 1e-6);
  near(R.I.k1[5], 1, 1e-6); // sıfır empedanslı dal akımı da hesaplanır
  near(R.Ish.S[5], 1, 1e-6);
  near(R.I1.k1, 10, 1e-6);
  assert.ok(R.issues.some((i) => i.code === 'floating'));
});

test('ayarlar ve spektrum çözümleme', () => {
  const st = normalizeHfSettings({ law: 'x', hmax: 99, spectra: [{ id: 'vfd', name: 'VFD', pct: { 5: 35, 7: '20', 1: 100, 60: 3 } }, { id: '6p' }], loads: { 'C:A/1': { spec: 'vfd' }, 'C:A/2': { spec: 'yok' } }, byKind: { motor: 'vfd' }, filters: [{ bus: 'ADP', type: 'tuned', hn: 4.7, Qeff: 100 }, { bus: '' }] });
  assert.equal(st.law, HF_DEFAULTS.law);
  assert.equal(st.hmax, 50);
  assert.equal(st.spectra.length, 1); // '6p' yerleşik adla çakışır
  assert.deepEqual(st.spectra[0].pct, { 5: 35, 7: 20 });
  assert.deepEqual(Object.keys(st.loads), ['C:A/1']);
  assert.equal(st.byKind.motor, 'vfd');
  assert.equal(st.filters.length, 1);
  assert.deepEqual(resolveSpectrum('vfd', st).pct, { 5: 35, 7: 20 });
  assert.equal(resolveSpectrum('none', st), null);
  assert.ok(resolveSpectrum('6p', st).pct[5] > 19.9);
  assert.deepEqual(resolveSpectrum('ext', st, { spectrum: { 3: 80, 5: 60 } }).pct, { 3: 80, 5: 60 });
  assert.deepEqual(harmonicOrders({ hmax: 13, injections: [{ pct: { 5: 1, 7: 1, 17: 1 } }, { pct: { 11: 2, 5: 3 } }] }), [5, 7, 11]);
});

test('ağ modeli (kurgusal bina): tam çalışma, aşağı akışta THDv artar, temel bileşen I1, PCC (IL yük akışından) ve profiller', () => {
  const proj = buildingProject();
  const M = buildNetModel({ project: proj, net: buildingNet() });
  const panelRes = computeProject(proj.list, proj.source);
  const S = runHarmonicStudy({ M, panelRes, settings: { byKind: { priz: '6p' }, filters: [{ bus: 'ADP-A', type: 'cap', Qeff: 50 }], scan: { auto: true, step: 0.05 } } });
  assert.ok(S.orders.includes(5) && S.orders.includes(7));
  const bus = (n) => S.buses.find((b) => b.id === `P:${n}`);
  assert.ok(bus('ADP-A') && bus('TP-1'));
  assert.ok(bus('TP-1').THDv > bus('ADP-A').THDv, 'tali pano THDv > ana pano THDv');
  assert.ok(bus('ADP-A').THDv > 0);
  // temel bileşen çözümü: devre dalı I1 > 0, THDi ≈ ideal 6 darbeli THDi (tek kaynaklı devre dalı)
  const c = S.branches.find((b) => b.id === 'B:TP-1/1');
  assert.ok(c && c.I1 > 0);
  assert.ok(Math.abs(c.THDi - 100 * Math.hypot(...Object.values(idealSpectrum(6)).map((v) => v / 100))) < 2, `THDi ${c.THDi}`);
  assert.equal(c.mult, 3); // 1F devre dalı: gerçek faz akımı = 3·Ieq
  assert.ok(S.pcc && S.pcc.Isc > 0 && S.pcc.TDD >= 0);
  assert.ok(S.caps.length === 1 && S.caps[0].duty.pct.Vrms > 99);
  assert.ok(S.scan && S.scan.series.length === 1);
  const pr = flowProfiles(S);
  assert.ok(pr.length && pr.every((p) => p.key.startsWith('hf:') && Number.isFinite(p.THDi)));
  // atama yok → enjeksiyon yok, bilgi bulgusu
  const S0 = runHarmonicStudy({ M, panelRes, settings: {}, lf: false });
  assert.ok(S0.issues.some((i) => i.code === 'noInjection'));
  assert.equal(S0.orders.length, 0);
  // devre bazında atama türü geçersiz kılar
  const S1 = runHarmonicStudy({ M, panelRes, lf: false, scan: false, settings: { byKind: { priz: '6p' }, loads: { 'C:TP-1/1': { spec: 'none' } } } });
  assert.ok(!S1.hnet.injections.some((j) => j.id === 'C:TP-1/1'));
  assert.ok(S1.hnet.injections.some((j) => j.id === 'C:TP-1/2'));
});

test('işçi işlemleri: harm / harmscan / harmfilter satır içi ile aynı sonuç', async () => {
  const hn = oneBus({ Qc: 200, RX: 0.05 });
  const a = await runOp('harm', { hnet: hn });
  const b = solveHarmonicFlow(hn);
  near(a.V.B[5], b.V.B[5]);
  const sc = await runOp('harmscan', { hnet: hn, from: 5, to: 15, step: 0.05, nodes: ['B'] });
  assert.equal(sc.resonances.filter((r) => r.type === 'parallel').length, 1);
  const fs = await runOp('harmfilter', { hnet: hn, node: 'B', hnList: [4.7], Qlist: [100, 200] });
  assert.equal(fs.rows.length, 2);
  await assert.rejects(() => runOp('harm', {}), /hnet/);
  // filtre araması: 4,7'ye ayarlı filtre 5. harmonik gerilimini düşürür
  const base = solveHarmonicFlow(oneBus({ Qc: 0 }));
  const fsr = filterSearch(oneBus({ Qc: 0 }), { node: 'B', hnList: [4.7], Qlist: [200] });
  const withF = fsr.rows[0];
  assert.ok(withF.THDv < evaluateHarm(oneBus({ Qc: 0 }), base, normalizeHfSettings({})).buses[0].THDv);
});
