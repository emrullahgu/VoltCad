// Kısa devre genişletme (2c-6): sc60909.js temel bağıntıları + src/net/shortcircuit.js çok kaynaklı Z-bus çözümü.
// Beklenen değerler ELLE türetilmiştir (adımlar yorumlarda; modülden bağımsız aritmetik). Veriler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cFactor, tempFactor, gridZ, transformerZ, transformerZ0, generatorZ, motorZ, converterSource, cableSeqZ, kappaOf, kappaB, kappaC,
  thermalM, ithOf, muFactor, qFactor, faultCurrents, projectShortCircuit, sourceLoopZ, cableLoopZ, networkZ, CMIN, mag,
} from '../src/sc60909.js';
import { buildNetModel } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { scAnalyze, solveMode, normalizeSc, serializeSc, isDefaultSc, scCsv, sourceModel } from '../src/net/shortcircuit.js';
import { CMatrix, cInvert } from '../src/net/sczbus.js';
import { newPanel } from '../src/panel.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

const S3 = Math.sqrt(3);
const rel = (a, b, r = 5e-4) => Math.abs(a - b) <= r * Math.abs(b);
const ok = (a, b, r = 5e-4, msg = '') => assert.ok(a != null && rel(a, b, r), `${msg} beklenen ${b}, bulunan ${a}`);
// küçük bağımsız karmaşık yardımcılar (test içi)
const C = (R, X) => ({ R, X });
const add = (a, b) => C(a.R + b.R, a.X + b.X);
const mul = (a, b) => C(a.R * b.R - a.X * b.X, a.R * b.X + a.X * b.R);
const div = (a, b) => { const d = b.R ** 2 + b.X ** 2; return C((a.R * b.R + a.X * b.X) / d, (a.X * b.R - a.R * b.X) / d); };
const par = (a, b) => div(mul(a, b), add(a, b));
const abs = (a) => Math.hypot(a.R, a.X);

function pnl(name, parent, feeder, circuits = []) {
  const p = newPanel();
  p.name = name;
  if (parent) p.parent = parent;
  p.feeder = feeder;
  p.circuits = circuits;
  return p;
}
const circ = (no, P, phase, L, S, extra = {}) => ({ no, desc: `Devre ${no}`, kind: 'priz', phase, P, cos: 0.9, L, S, cable: `NYY ${S}`, curve: 'B', In: 16, ...extra });
// Trafo 1000 kVA, uk %6, Pk 10 kW, 400 V; OG sonsuz (S"kQ boş) · AGP = trafo AG uçları (kablo 0 m) · TP: 50 m 95/50 mm² Cu
const radialProject = (circuits = []) => ({
  list: [pnl('AGP', null, { L: 0, S: 240, mat: 'Cu' }, circuits), pnl('TP', 'AGP', { cable: 'NYY 4x95+50', L: 50, S: 95, Spe: 50, mat: 'Cu' }, [circ('1', 2, 'L1', 30, 2.5)])],
  source: { SkQ: '', Sr: 1000, uk: 6, Pk: 10, Ur: 400 },
});
const model = (project, net = { system: 'TN-S' }) => buildNetModel({ project, net });

// Elle: ZT = 0,06·400²/10⁶ = 0,0096 Ω; RT = 10⁴·400²/(10⁶)² = 0,0016 Ω; XT = √(0,0096² − 0,0016²) = 0,0094657 Ω
//       KT = 0,95·1,1/(1 + 0,6·0,0094657/0,16) = 1,045/1,0354965 = 1,0091777
const ZT = 0.0096, RT = 0.0016, XT = Math.sqrt(ZT ** 2 - RT ** 2), KT = 1.0091777437;

test('temel: c katsayısı (Tablo 1), sıcaklık, κ, m, μ, q', () => {
  assert.deepEqual(cFactor(400), { cmax: 1.1, cmin: 0.95 });
  assert.deepEqual(cFactor(400, { tol: 6 }), { cmax: 1.05, cmin: 0.95 });
  assert.deepEqual(cFactor(10000), { cmax: 1.1, cmin: 1.0 });
  ok(tempFactor(80), 1.24, 1e-12);
  ok(tempFactor(20), 1, 1e-12);
  // κ(R/X = 0,1) = 1,02 + 0,98·e^(−0,3) = 1,7460
  ok(kappaOf(0.1), 1.02 + 0.98 * Math.exp(-0.3), 1e-12);
  // yöntem B: 1,15·1,746 = 2,008 → AG sınırı 1,8
  ok(kappaB(0.1, 400), 1.8, 1e-12);
  ok(kappaB(1, 400), 1.15 * (1.02 + 0.98 * Math.exp(-3)), 1e-12);
  // yöntem C: R/X = (Rc/Xc)·(20/50); Rc/Xc = 0,25 → 0,1
  ok(kappaC({ R: 0.25, X: 1 }), kappaOf(0.1), 1e-12);
  // m(κ = 1,8; Tk = 0,1 s; 50 Hz) = [e^(4·50·0,1·ln 0,8) − 1]/(2·50·0,1·ln 0,8) = (0,011536 − 1)/(−2,23144) = 0,44298
  ok(thermalM(1.8, 0.1), 0.442975, 1e-5);
  ok(ithOf(10000, 1.8, 0.1), 10000 * Math.sqrt(1.442975), 1e-5);
  assert.equal(thermalM(1.0, 1), 0);
  // μ(x = 5; tmin 0,02) = 0,84 + 0,26·e^(−1,3) = 0,91086; x ≤ 2 → 1
  ok(muFactor(5, 0.02), 0.9108583, 1e-6);
  assert.equal(muFactor(1.5, 0.02), 1);
  ok(muFactor(5, 0.07), 0.71 + 0.51 * Math.exp(-1.5), 1e-9); // 0,05 ≤ tmin < 0,1 → 0,05 bağıntısı (güvenli taraf)
  // q(m = 0,1 MW; tmin 0,1) = 0,57 + 0,12·ln 0,1 = 0,29369
  ok(qFactor(0.1, 0.1), 0.2936898, 1e-6);
  assert.equal(qFactor(1e-9, 0.25), 0);
});

test('temel: jeneratör KG, evirici sınırı, motor empedansı, kablo dizi empedansları', () => {
  // Jeneratör 250 kVA, 400 V, x"d %12, cos φ 0,8, RGf/X"d 0,15: X"d = 0,12·0,64 = 0,0768 Ω, RGf = 0,01152 Ω
  // KG = 1,1/(1 + 0,12·0,6) = 1,026119; I"k3 = 440/(√3·KG·|0,01152 + j0,0768|) = 3187,87 A (= 8,83·IrG)
  const G = generatorZ({ Sr: 250, Ur: 400, xd2: 12, cosr: 0.8, RGX: 0.15 }, { Un: 400, cmax: 1.1 });
  ok(G.KG, 1.0261194, 1e-6);
  ok(G.X, 1.0261194 * 0.0768, 1e-6);
  ok(faultCurrents({ Z1: G, Un: 400, c: 1.1 }).Ik3, 3187.875, 1e-5);
  assert.equal(G.x0Assumed, true);
  ok(G.X0, 1.0261194 * 0.0384, 1e-6, 'X(0) = 0,5·X"d varsayımı');
  // KGK 60 kVA, 1,5·Ir: Ir = 60000/(√3·400) = 86,60 A → 129,90 A
  const U = converterSource({ Sr: 60, Ur: 400, Ilimit: 1.5, Ilimit1: 3 });
  ok(U.Ilim, 129.904, 1e-5); ok(U.Ilim1, 259.808, 1e-5);
  // Motor 200 kW, η 0,95, cos 0,85, kst 7: SrM = 247,678 kVA; ZM = 160000/(7·247678) = 0,092285 Ω; RM/XM = 0,42
  const Mz = motorZ({ P: 200, eta: 0.95, cos: 0.85, kst: 7, Un: 400 });
  ok(Mz.Sr, 247.678, 1e-5); ok(Mz.Z, 0.0922854, 1e-5); ok(Mz.R / Mz.X, 0.42, 1e-12);
  // Kablo 50 m 95/50 Cu: R = 50/(56·95) = 9,3985 mΩ, R_PE = 17,857 mΩ, X = 4 mΩ, X0 = 16 mΩ
  const c20 = cableSeqZ({ L: 50, S: 95, Spe: 50, mat: 'Cu', x: 0.08 });
  ok(c20.Z1.R, 0.0093985, 1e-5); ok(c20.Z0.R, 0.0093985 + 3 * 0.0178571, 1e-5); ok(c20.Z0.X, 0.016, 1e-9);
  // (2·Z1 + Z0)/3 = R + R_PE + j2X → mevcut cableLoopZ (c = 1,2) ile θ = 70 °C aynı
  const c70 = cableSeqZ({ L: 50, S: 95, Spe: 50, mat: 'Cu', x: 0.08, theta: 70 });
  const loop = cableLoopZ({ L: 50, S: 95, Spe: 50, mat: 'Cu', x: 0.08 });
  ok((2 * c70.Z1.R + c70.Z0.R) / 3, loop.R, 1e-9); ok((2 * c70.Z1.X + c70.Z0.X) / 3, loop.X, 1e-9);
  // trafo sıfır bileşen: Dyn = 1·ZT, Yyn = 7·ZT (tipik), Dd → yok
  const T = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400 });
  ok(transformerZ0(T, { vg: 'Dyn' }).X, XT, 1e-9);
  ok(transformerZ0(T, { vg: 'Yyn' }).X, 7 * XT, 1e-9);
  assert.equal(transformerZ0(T, { vg: 'Dd' }), null);
  ok(gridZ({ SkQ: 500, Un: 400, c: 1.1, RX: 0.1 }).Z, networkZ({ SkQ: 500, Un: 400, c: 1.1 }).Z, 1e-12);
});

test('faultCurrents: Ik2 = (√3/2)·Ik3, Z0 = Z1 iken Ik1 = Ik3; evirici katkısı sınırlı', () => {
  const Z1 = C(0.01, 0.02);
  const f = faultCurrents({ Z1, Z0: Z1, Un: 400, c: 1.1 });
  ok(f.Ik2, f.Ik3 * S3 / 2, 1e-12); ok(f.Ik1, f.Ik3, 1e-12);
  const g = faultCurrents({ Z1, Z0: Z1, Un: 400, c: 1.1, conv: [{ zr: abs(Z1), I: 100 }] });
  ok(g.Ik3 - f.Ik3, 100, 1e-9, 'kendi barasında tam sınır akımı');
  const h = faultCurrents({ Z1: null, Un: 400, c: 1.1, conv: [{ zr: 0, I: 100, I1: 150 }] });
  assert.equal(h.Ik3, 100); assert.equal(h.Ik1, 150); assert.ok(h.convOnly);
});

test('Z-bus: karmaşık matris tersi (2×2 elle) ve tekil matris', () => {
  const A = new CMatrix(2);
  A.add(0, 0, C(2, 1)); A.add(0, 1, C(1, 0)); A.add(1, 0, C(0, 1)); A.add(1, 1, C(3, 0));
  const B = cInvert(A);
  // det = (2+j)·3 − 1·j = 6 + 2j; A⁻¹ = [[3, −1], [−j, 2+j]]/det
  const det = C(6, 2);
  const e = [[C(3, 0), C(-1, 0)], [C(0, -1), C(2, 1)]];
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const w = div(e[i][j], det), g = B.get(i, j); assert.ok(Math.abs(w.R - g.R) < 1e-12 && Math.abs(w.X - g.X) < 1e-12); }
  const S = new CMatrix(2); S.add(0, 0, C(1, 0)); S.add(0, 1, C(1, 0)); S.add(1, 0, C(1, 0)); S.add(1, 1, C(1, 0));
  assert.equal(cInvert(S), null);
});

test('radyal trafo ağı: elle türetilmiş Ik3 / Ik2 / Ik1 max-min, κ, ip', () => {
  const M = model(radialProject());
  const R = scAnalyze(M);
  const agp = R.buses.find((b) => b.name === 'AGP'), tp = R.buses.find((b) => b.name === 'TP');
  // AGP (trafo uçları): |Z1| = KT·ZT = 0,0096881 Ω → I"k3max = 440/(√3·0,0096881) = 26 221,2 A; I"k2 = 22 708,3 A
  ok(agp.Ik3max, 26221.24); ok(agp.Ik2max, 22708.26);
  // Dyn, Z(0)T = KT·ZT = Z1 → Ik1max = Ik3max
  ok(agp.Ik1max, 26221.24);
  // en küçük: cmin 0,95, KT yok: 380/(√3·0,0096) = 22 853,4 A
  ok(agp.Ik3min, 22853.45);
  // TP: Z1 = KT·(RT + jXT) + (9,3985 + j4) mΩ = 11,0132 + j13,5526 mΩ → I"k3max = 14 546,8 A
  ok(tp.Ik3max, 14546.83);
  // tek beslemeli: κ = 1,02 + 0,98·e^(−3·0,81262) = 1,10560; ip = κ·√2·I"k3 = 22 744,7 A
  ok(tp.atMax.kappa, 1.1055994, 1e-6); ok(tp.ipmax, 22744.75);
  assert.equal(tp.atMax.method, 'tek beslemeli');
  // Ik1max: Z0 = KT·ZT + (R + 3·R_PE) + j(4·4 mΩ) = 64,5846 + j25,5526 mΩ; √3·440/|2Z1 + Z0| = 7 518,6 A
  ok(tp.Ik1max, 7518.60);
  // en küçük (θe = 80 °C → ×1,24; KT yok): Z1 = 13,2541 + j13,4657 mΩ, Z0 = 79,6827 + j25,4657 mΩ
  //   Ik3min = 380/(√3·|Z1|) = 11 611,5 A; Ik2min = 10 055,9 A; Ik1min = √3·380/|2Z1 + Z0| = 5 558,3 A
  ok(tp.Ik3min, 11611.55); ok(tp.Ik2min, 10055.90); ok(tp.Ik1min, 5558.27);
  // Ib = I"k (uzak-jeneratör), Ith = I"k·√(m + 1) (Tk = 1 s)
  ok(tp.Ibmax, tp.Ik3max, 1e-12);
  ok(tp.Ithmax, tp.Ik3max * Math.sqrt(thermalM(tp.atMax.kappa, 1) + 1), 1e-12);
  // devre (TP/1, 1F, 30 m 2,5 mm²): şalterde bara değerleri, uçta yalnız Ik1 (tek faz)
  const c = R.circuits.find((x) => x.name === 'TP/1');
  assert.equal(c.atBreaker.Ik3max, tp.Ik3max);
  assert.equal(c.Ik3min, null);
  // uç: Z1 = Z1(TP,min) + 30/(56·2,5)·1,24 + j0,0024; Z0 = Z0(TP,min) + 4·(R·1,24) + j0,0096 (PE = faz kesiti)
  const Rc = (30 / (56 * 2.5)) * 1.24;
  const Z1 = C(0.013254135 + Rc, 0.013465728 + 0.0024), Z0 = C(0.079682707 + 4 * Rc, 0.025465728 + 0.0096);
  ok(c.Ik1min, (S3 * 380) / abs(add(mul(C(2, 0), Z1), Z0)), 1e-6);
});

test('mevcut hesapla tutarlılık: projectShortCircuit Ik3 ve panel.js Ik1min (θe = 70 °C)', () => {
  const list = [pnl('ADP', null, { L: 20, S: 240, mat: 'Cu' }), pnl('TP-1', 'ADP', { L: 40, S: 16, mat: 'Cu' }), pnl('TP-2', 'TP-1', { L: 25, S: 6, Spe: 6, mat: 'Cu' })];
  const source = { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 };
  const legacy = projectShortCircuit(source, list);
  const R = scAnalyze(model({ list, source }));
  for (const n of ['ADP', 'TP-1', 'TP-2']) ok(R.buses.find((b) => b.name === n).Ik3max, legacy.get(n).sc.Ik3, 1e-4, n);
  // OG sonsuzken panel.js döngüsü (sourceLoopZ + cableLoopZ, c = 1,2) ile θe = 70 °C en küçük hesap birebir aynı
  const src2 = { ...source, SkQ: '' };
  const R2 = scAnalyze(model({ list, source: src2 }), { settings: { thetaE: 70 } });
  const T = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400 });
  let Z = sourceLoopZ({ R: 0, X: 0 }, T);
  for (const p of list) {
    const f = p.feeder;
    Z = { R: Z.R + cableLoopZ({ ...f, x: 0.08 }).R, X: Z.X + cableLoopZ({ ...f, x: 0.08 }).X };
    ok(R2.buses.find((b) => b.name === p.name).Ik1min, (CMIN * 400 / S3) / mag(Z), 1e-9, p.name);
  }
});

const genNet = (extra = {}) => ({
  system: 'TN-S',
  sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'TP', params: { Sr: 250, Ur: 400, xd2: 12, cosr: 0.8, RGX: 0.15 } }],
  modes: [
    { id: 'N', name: 'Normal', kind: 'normal', sw: {} },
    { id: 'G', name: 'Jeneratör', kind: 'emergency', sw: { 'M:AGP': 'open', 'Q:G1': 'closed' } },
    { id: 'P', name: 'Paralel', kind: 'parallel', sw: { 'Q:G1': 'closed' }, allowParallel: true },
  ],
  ...extra,
});

test('jeneratör adası: I"k3 = c·Un/(√3·KG·|ZG|) + kablo, kesme akımı μ ile', () => {
  const M = model(radialProject(), genNet());
  const r = solveMode(M, M.net.modes[1]);
  const tp = r.max.buses.get('P:TP');
  // G1 doğrudan TP barasında: I"k3 = 3 187,87 A (elle, bkz. temel testi)
  ok(tp.Ik3, 3187.875, 1e-5);
  // μ(x = 3187,87/360,844 = 8,8345; tmin 0,02) = 0,84 + 0,26·e^(−2,2970) = 0,86615 → Ib = 2 761,2 A
  const mu = 0.84 + 0.26 * Math.exp(-0.26 * (3187.875 / 360.8439));
  ok(tp.Ib, mu * 3187.875, 1e-5);
  // AGP: G1 + 50 m kablo (TP → AGP besleme kablosu, ters yönde)
  const zg = C(1.0261194 * 0.01152, 1.0261194 * 0.0768), zc = C(50 / (56 * 95), 0.004);
  ok(r.max.buses.get('P:AGP').Ik3, 440 / (S3 * abs(add(zg, zc))), 1e-5);
  // jeneratör modunda Ik1min daha küçük → zarfta belirleyici mod G
  const R = scAnalyze(M);
  const agp = R.buses.find((b) => b.name === 'AGP');
  assert.equal(agp.Ik1minMode, 'G'); assert.equal(agp.Ik3minMode, 'G');
  assert.equal(agp.Ik3maxMode, 'P', 'paralel modda en büyük');
});

test('paralel (gözlü) besleme: Z-bus Thevenin = elle paralel empedans, kaynak katkıları, κ yöntem B / C', () => {
  const M = model(radialProject(), genNet());
  const mode = M.net.modes[2];
  const zt = C(KT * RT, KT * XT), zg = C(1.0261194 * 0.01152, 1.0261194 * 0.0768), zc = C(50 / (56 * 95), 0.004);
  const rC = solveMode(M, mode, { method: 'C' }), rB = solveMode(M, mode, { method: 'B' });
  // AGP: Zth = ZT ∥ (Zc + ZG); TP: Zth = ZG ∥ (Zc + ZT)
  const za = par(zt, add(zc, zg)), zb = par(zg, add(zc, zt));
  const a = rC.max.buses.get('P:AGP'), b = rC.max.buses.get('P:TP');
  ok(a.Ik3, 440 / (S3 * abs(za)), 1e-6); ok(b.Ik3, 440 / (S3 * abs(zb)), 1e-6);
  ok(a.Z1.R, za.R, 1e-6); ok(a.Z1.X, za.X, 1e-6);
  // katkılar: AGP'de arıza → trafo E/ZT, jeneratör E/(Zc + ZG)
  const E = 440 / S3;
  ok(a.contrib.find((x) => x.id === 'TR').I, E / abs(zt), 1e-6);
  ok(a.contrib.find((x) => x.id === 'SRC:G1').I, E / abs(add(zc, zg)), 1e-6);
  // yöntem C: tüm reaktanslar ×20/50 ile Zc; κ = κ((Rc/Xc)·0,4)
  const s = (z) => C(z.R, z.X * 0.4);
  const zac = par(s(zt), add(s(zc), s(zg)));
  ok(a.kappa, kappaOf((zac.R / zac.X) * 0.4), 1e-6);
  assert.equal(a.method, 'C');
  // yöntem B: 1,15·κ(R/X), AG'de en çok 1,8
  ok(rB.max.buses.get('P:AGP').kappa, Math.max(kappaOf(za.R / za.X), Math.min(1.15 * kappaOf(za.R / za.X), 1.8)), 1e-6);
  // paralel modda akım, tek kaynaklı modların ikisinden de büyük
  const rn = solveMode(M, M.net.modes[0]);
  assert.ok(a.Ik3 > rn.max.buses.get('P:AGP').Ik3);
});

test('iki özdeş trafo kuplajla paralel: bara akımı iki katı, katkılar yarı yarıya', () => {
  const list = [pnl('A', null, { L: 0, S: 240, mat: 'Cu' }), pnl('B', null, { L: 0, S: 240, mat: 'Cu' })];
  const project = { list, source: { SkQ: '', Sr: 1000, uk: 6, Pk: 10, Ur: 400 } };
  const net = {
    system: 'TN-S', sources: [{ id: 'T2', kind: 'trafo', name: 'T2', bus: 'B', params: { Sr: 1000, uk: 6, Pk: 10, Ur: 400 } }],
    couplings: [{ id: 'K1', a: 'A', b: 'B', normal: 'open' }],
    modes: [{ id: 'N', name: 'Ayrık', kind: 'normal', sw: {} }, { id: 'P', name: 'Paralel', kind: 'parallel', sw: { 'Q:K1': 'closed' }, allowParallel: true }],
  };
  const M = model(project, net);
  const R = scAnalyze(M);
  const a = R.buses.find((x) => x.name === 'A');
  ok(a.Ik3max, 2 * 26221.24); assert.equal(a.Ik3maxMode, 'P');
  ok(a.Ik3min, 22853.45); assert.equal(a.Ik3minMode, 'N');
  const ct = a.atMax.contrib;
  ok(ct[0].I, 26221.24); ok(ct[1].I, 26221.24);
});

test('KGK (evirici): yalnız evirici adada I"k = k·Ir; şebekeyle birlikte sınır akımı eklenir, en küçükte alınmaz', () => {
  const net = {
    system: 'TN-S',
    sources: [{ id: 'U1', kind: 'ups', name: 'KGK', bus: 'TP', params: { Sr: 60, Ur: 400, Ilimit: 1.5 } }],
    modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: { 'Q:U1': 'closed' }, allowParallel: true }, { id: 'U', name: 'KGK', kind: 'emergency', sw: { 'M:AGP': 'open', 'Q:U1': 'closed' } }],
  };
  const M = model(radialProject(), net);
  const rU = solveMode(M, M.net.modes[1]);
  ok(rU.max.buses.get('P:TP').Ik3, 129.904, 1e-5); ok(rU.min.buses.get('P:TP').Ik1, 129.904, 1e-5);
  assert.equal(rU.max.buses.get('P:AGP').Ik3, rU.max.buses.get('P:TP').Ik3);
  const rN = solveMode(M, M.net.modes[0]);
  // TP: E/|Z_TP| + min(Ilim, |Z_TP,TP|/|Z_TP|·Ilim) = 14 546,8 + 129,9
  ok(rN.max.buses.get('P:TP').Ik3, 14546.83 + 129.904);
  ok(rN.min.buses.get('P:TP').Ik3, 11611.55, 5e-4, 'en küçükte KGK katkısı yok');
  assert.ok(rN.issues.some((i) => i.code === 'convIgnoredMin'));
  // ayar: Ilimit1 (faz-toprak sınırı) kaynak başına
  const r1 = solveMode(M, M.net.modes[1], { sources: { 'SRC:U1': { Ilimit1: 3 } } });
  ok(r1.max.buses.get('P:TP').Ik1, 259.808, 1e-5);
});

test('asenkron motor katkısı: Zth = ZS ∥ (Zkablo + ZM); %1 ihmal ölçütü; kapalı', () => {
  const big = [circ('1', 200, '3F', 20, 95, { kind: 'motor', eta: 0.95, cos: 0.85, kst: 7 })];
  const M = model(radialProject(big));
  const zt = C(KT * RT, KT * XT);
  const Mz = motorZ({ P: 200, eta: 0.95, cos: 0.85, kst: 7, Un: 400 });
  const zm = add(C(20 / (56 * 95), 0.0016), C(Mz.R, Mz.X));
  const R = scAnalyze(M);
  const agp = R.buses.find((b) => b.name === 'AGP');
  ok(agp.Ik3max, 440 / (S3 * abs(par(zt, zm))), 1e-9);
  assert.ok(agp.atMax.contrib.some((c) => c.id === 'motors' && c.I > 0));
  assert.ok(!R.issues.some((i) => i.code === 'motorsNeglected'));
  // en küçük akımda motor yok
  ok(agp.Ik3min, 22853.45);
  // kapalı: motorsuz değer
  ok(scAnalyze(M, { settings: { motors: 'off' } }).buses.find((b) => b.name === 'AGP').Ik3max, 26221.24);
  // küçük motor (5,5 kW): ΣIrM ≤ %1·I"k → ihmal, bulgu
  const small = model(radialProject([circ('1', 5.5, '3F', 20, 4, { kind: 'motor' })]));
  const Rs = scAnalyze(small);
  ok(Rs.buses.find((b) => b.name === 'AGP').Ik3max, 26221.24);
  assert.ok(Rs.issues.some((i) => i.code === 'motorsNeglected'));
  // açık: küçük motor da eklenir (akım artar)
  assert.ok(scAnalyze(small, { settings: { motors: 'on' } }).buses.find((b) => b.name === 'AGP').Ik3max > 26221.3);
  // kesme akımı motor katkısı kadar azalır (μ·q < 1)
  assert.ok(agp.Ibmax < agp.Ik3max);
});

test('bağlantı grubu ve sistem tipi: Yyn < Dyn, Dd ve IT sistemde Ik1 yok', () => {
  const ik1 = (settings, net) => scAnalyze(model(radialProject(), net), { settings }).buses.find((b) => b.name === 'TP');
  const dyn = ik1({});
  const yyn = ik1({ sources: { TR: { vg: 'Yyn' } } });
  assert.ok(yyn.Ik1max < dyn.Ik1max && yyn.Ik1min < dyn.Ik1min);
  const yz = ik1({ sources: { TR: { vg: 'Dyn', z0: 0.8 } } });
  assert.ok(yz.Ik1max > dyn.Ik1max, 'kullanıcı Z0/Z1 oranı');
  const dd = scAnalyze(model(radialProject()), { settings: { sources: { TR: { vg: 'Dd' } } } });
  assert.equal(dd.buses.find((b) => b.name === 'TP').Ik1min, null);
  assert.ok(dd.issues.some((i) => i.code === 'noIk1'));
  const it = ik1({}, { system: 'IT' });
  assert.equal(it.Ik1max, null); assert.equal(it.Ik1min, null);
  ok(it.Ik3max, 14546.83);
  assert.match(it.atMin.ik1Reason, /IT/);
});

test('sonsuz şebeke (S"kQ yok, trafosuz): baraya sonuç verilmez, uçta kablo sınırlar', () => {
  const project = { list: [pnl('ADP', null, { L: 0, S: 16, mat: 'Cu' }, [circ('1', 3, '3F', 25, 4)])], source: {} };
  const M = model(project);
  const R = scAnalyze(M);
  const b = R.buses.find((x) => x.name === 'ADP');
  assert.equal(b.Ik3max, null); assert.ok(b.infinite);
  assert.ok(R.issues.some((i) => i.code === 'infiniteSource'));
  // uç: Z = 25/(56·4) + j0,002 (kaynak ≈ 0) → I"k3 = 440/(√3·|Z|)
  const c = R.circuits[0];
  ok(c.Ik3max, 440 / (S3 * Math.hypot(25 / 224, 0.002)), 1e-6);
});

test('fikstür bina: tüm önerilen modlar, zarf ve belirleyici mod; CSV', () => {
  const proj = buildingProject();
  const net = buildingNet();
  net.modes = suggestModes(buildNetModel({ project: proj, net }));
  const M = buildNetModel({ project: proj, net });
  const R = scAnalyze(M);
  assert.deepEqual(R.modes.map((m) => m.id), ['NORMAL', 'OUT-TR', 'OUT-TR2', 'EM-G1']);
  const legacy = projectShortCircuit(proj.source, proj.list);
  // normal modda ADP-A / TP-1 mevcut zincir hesabıyla aynı
  const rn = R.perMode.get('NORMAL');
  ok(rn.max.buses.get('P:ADP-A').Ik3, legacy.get('ADP-A').sc.Ik3, 1e-4);
  ok(rn.max.buses.get('P:TP-1').Ik3, legacy.get('TP-1').sc.Ik3, 1e-4);
  // ADP-A en büyük akım: TR devre dışı modunda TR2 doğrudan + kuplaj (kablosuz) → trafo bara akımı
  const a = R.buses.find((b) => b.name === 'ADP-A');
  ok(a.Ik3max, legacy.source.bus.Ik3, 1e-4);
  assert.equal(a.Ik3maxMode, 'OUT-TR');
  // zarf: en küçük, modların en küçüğü ve belirleyici mod
  for (const q of ['Ik3', 'Ik1']) {
    const vals = [...R.perMode.entries()].map(([k, r]) => [k, r.min.buses.get('P:ADP-A')?.[q]]).filter(([, v]) => v != null);
    const best = vals.reduce((m, v) => (v[1] < m[1] ? v : m));
    assert.equal(a[q + 'min'], best[1]); assert.equal(a[q + 'minMode'], best[0]);
  }
  // jeneratörlü acil modda jeneratör kaynak katkısı listelenir
  assert.ok(R.perMode.get('EM-G1').max.buses.get('P:ADP-B').contrib.some((x) => x.id === 'SRC:G1'));
  const csv = scCsv(M, R);
  assert.ok(csv.startsWith('﻿'));
  for (const h of ['KAYNAKLAR', 'BARALAR', 'DEVRELER', 'MOD BAZINDA BARALAR', 'BULGULAR', 'I""k1 min kA']) assert.ok(csv.includes(h), h);
  assert.ok(csv.includes('"ADP-A"'));
});

test('ayarlar: normalizeSc, varsayılan, serileştirme; sourceModel en küçük/en büyük', () => {
  const S = normalizeSc({ tol: 6, thetaE: 500, method: 'X', tmin: 0.07, motors: 'on', sources: { TR: { vg: 'Yyn', z0: -1, x0: 'a' }, X: { vg: 'Q' } }, junk: 1 });
  assert.equal(S.tol, 6); assert.equal(S.thetaE, 250); assert.equal(S.method, 'C'); assert.equal(S.tmin, 0.02); assert.equal(S.motors, 'on');
  assert.deepEqual(S.sources, { TR: { vg: 'Yyn' } });
  assert.ok(!('junk' in S));
  assert.ok(isDefaultSc(null)); assert.ok(isDefaultSc({})); assert.equal(serializeSc({}), undefined);
  assert.deepEqual(serializeSc(S), JSON.parse(JSON.stringify(S)));
  const M = model({ ...radialProject(), source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400 } }, { system: 'TN-S', grid: { params: { SkQmin: 250 } } });
  const n = M.nodes.get('TR');
  const mx = sourceModel(n, normalizeSc({}), 'max'), mn = sourceModel(n, normalizeSc({}), 'min');
  // max: ZQ (500 MVA, cQmax 1,1) + KT·ZT; min: ZQ (250 MVA, cQmin 1,0 — OG şebekesinin c'si, 6.2 / Tablo 1) + ZT
  const q1 = gridZ({ SkQ: 500, Un: 400, c: 1.1 }), q2 = gridZ({ SkQ: 250, Un: 400, c: 1.0 });
  ok(mx.Z1.X, q1.X + KT * XT, 1e-9); ok(mn.Z1.X, q2.X + XT, 1e-9);
  assert.ok(!mn.minFromMax);
});
