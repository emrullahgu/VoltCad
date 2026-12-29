// GPT tam denetim 16 (2, 3, 4, 5, 9, 10, 11): ihracat yalnız seçilen bağlantı noktasından, Sr'si girilmemiş evirici, üst sınır akımlar,
// açma verisi olmayan seri cihaz, tamamlanmayan kalkış, boş flicker ölçümü. Beklenen değerler elle hesaplanmıştır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { assessDg, dgCsv } from '../src/net/dergen.js';
import { newPanel } from '../src/panel.js';
import { simulateFault, scanFaults, faultCsv } from '../src/net/faultsim.js';
import { scCsv } from '../src/net/shortcircuit.js';
import { runDynamicStart } from '../src/net/motordyn.js';
import { runFlicker } from '../src/net/flicker.js';
import { flickerRows } from '../src/ext/motordyn.js';
import { plantProject, plantNet } from './gridconn-fixtures.js';

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const P = (o) => Object.assign(newPanel(), { ks: 1, circuits: [] }, o);
const F0 = { L: 0, S: 240, mat: 'Cu' };
const MV = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 };
const load90 = { no: '1', desc: 'Yük', kind: 'priz', phase: '3F', P: 90, cos: 1, L: 0, S: 16, cable: 'NYY 5x16', curve: 'C', In: 32 };
const pv = (id, bus, Sr) => ({ id, kind: 'pv', name: id, bus, params: { Sr, Ur: 400 } });
const chk = (A, id) => A.checks.find((c) => c.id === id);
const codes = (A) => A.issues.map((i) => i.code);

// İki trafo, iki ayrı bara: A'da FV, B'de 90 kW yük. Kablolar 0 m, cos φ = 1 → A noktasından +60 kW, B noktasından −90 kW.
const two = (settings, { pvBus = 'A', couplings = [], pvs = [pv('PV', pvBus, 60)] } = {}) => {
  const list = [P({ name: 'A', feeder: F0 }), P({ name: 'B', feeder: F0, circuits: [load90] })];
  const net = { version: 1, system: 'TN-S', couplings, sources: [{ id: 'T2', kind: 'mvtrafo', name: 'T2', bus: 'B', params: { Sr: 1000, uk: 5, Pk: 10, Ur: 400, SkQmax: 500 } }, ...pvs] };
  return assessDg({ M: buildNetModel({ project: { list, source: { SkQ: 500, Sr: 100, uk: 4, Pk: 1.5, Ur: 400 } }, net }), settings: { minLoad: 100, exportLimit: 20, ...settings } });
};

test('2: ihracat yalnız seçilen bağlantı noktasının işaretli gücüdür, öteki trafonun yükü düşülmez', () => {
  const A = two({ pcc: 'A' }); near(A.export.P, 60); assert.equal(A.export.ok, false); assert.ok(codes(A).includes('GEN.EXPORT'));
  const B = two({ pcc: 'B' }); near(B.export.P, -90); assert.equal(B.export.ok, true); assert.ok(!codes(B).includes('GEN.EXPORT'));
  near(two({ pcc: null }).export.P, 60); // seçilmemişse proje kaynağı
});

test('2: bağlantı noktası seçilmemişken güç öteki trafodan veriliyorsa "uygun" denmez', () => {
  const A = two({ pcc: null }, { pvs: [pv('PV', 'B', 150)] }); // B: 150 − 90 = 60 kW dışarı, A: 0
  near(A.export.P, 0); assert.equal(A.export.ok, null); assert.match(A.export.why, /T2 \(60 kW\)/);
  assert.ok(A.issues.some((i) => i.code === 'GEN.INPUT' && /İhracat sınırı kontrol edilemedi/.test(i.text)));
  assert.equal(two({ pcc: null, exportLimit: 60.5 }, { pvs: [pv('PV', 'B', 150)] }).export.ok, true); // toplamı bile sınırın altında
});

test('2: tali bara: besleyen daldan geçen güç; iki yoldan beslenen bara belirsizdir', () => {
  const project = plantProject({ loadG: 5 });
  const one = assessDg({ M: buildNetModel({ project, net: plantNet({ bess: 0 }) }), settings: { pcc: 'GES-P', minLoad: 100, exportLimit: 94 } });
  near(one.export.P, 95, 0.05); assert.equal(one.export.ok, false); // 100 kW FV − 5 kW yük
  const net = plantNet({ bess: 0, extra: { couplings: [{ id: 'K', name: 'KUP', a: 'ADP', b: 'GES-P', normal: 'closed' }] } });
  const A = assessDg({ M: buildNetModel({ project, net }), settings: { pcc: 'GES-P', minLoad: 100, exportLimit: 94 } });
  assert.equal(A.export.P, null); assert.equal(A.export.ok, null); assert.match(A.export.why, /birden çok yoldan/);
  assert.match(dgCsv(A), /P — kW/);
});

test('2: tek trafoda sayı değişmez; trafo payı eviricinin bağlı olduğu trafoya göredir', () => {
  const project = plantProject(), A = assessDg({ M: buildNetModel({ project, net: plantNet() }), settings: { exportLimit: 50 } });
  near(A.export.P, -A.reverse.sources.reduce((s, x) => s + x.P, 0), 1e-9);
  near(chk(two({ pcc: 'A' }), 'TR.TRAFO.PAY').actual, 60); // 60 / 100 kVA
  const c = chk(two({ pcc: 'A' }, { pvBus: 'B' }), 'TR.TRAFO.PAY'); near(c.actual, 6); assert.equal(c.ok, true); // 60 / 1000 kVA
  near(chk(two({ pcc: 'A' }, { couplings: [{ id: 'K', a: 'A', b: 'B', normal: 'closed' }] }), 'TR.TRAFO.PAY').actual, 100 * 60 / 1100, 1e-6);
});

const dg3 = (srcs, settings = {}) => {
  const M = buildNetModel({ project: { list: [P({ name: 'A', feeder: { L: 100, S: 95, mat: 'Cu' }, Icn: 10 })], source: MV }, net: { version: 1, system: 'TN-S', sources: srcs } });
  return assessDg({ M, settings: { minLoad: 0, exportLimit: 20, ...settings } });
};

test('3: Sr girilmemiş açık evirici: ona bağlı hiçbir denetim "uygun" değildir', () => {
  const A = dg3([pv('PV', 'A', '')], { sources: { PV: { conn: 'L1' } } });
  assert.deepEqual(A.checks.filter((c) => c.ok === true).map((c) => c.id), []);
  assert.equal(chk(dg3([pv('PV', 'A', '')]), 'TR.1F.MAX').ok, true); // üç fazlı evirici tek faz toplamını etkilemez
  assert.equal(A.export.ok, null); assert.match(A.export.why, /Sr girilmemiş: PV/);
  assert.equal(A.sc.buses[0].okBefore, true); assert.equal(A.sc.buses[0].okAfter, null);
});

test('3: kapalı evirici sayılmaz; kesin aşım eksik veriyle örtülmez', () => {
  const off = dg3([pv('PV', 'A', 10), pv('PV2', 'A', '')], { sources: { PV2: { on: false } } });
  assert.equal(off.export.ok, true); assert.equal(chk(off, 'TR.TRAFO.PAY').ok, true); assert.equal(off.sc.buses[0].okAfter, true);
  assert.ok(!off.issues.some((i) => /PV2: Sr/.test(i.text)));
  const bad = dg3([pv('PV', 'A', 60), pv('PV2', 'A', '')]); // 60 kW > 20 kW, eksik olan yalnız artırır
  assert.equal(bad.export.ok, false);
});

const circ = (no, kW, phase, L, S, x = {}) => ({ no, desc: `Devre ${no}`, kind: 'priz', phase, P: kW, cos: 0.9, L, S, Spe: S, cable: 'NYY', curve: 'B', In: 16, ...x });
const sample = () => ({
  list: [P({ name: 'ADP', feeder: { L: 5, S: 240, mat: 'Cu' }, circuits: [circ('1', 5, '3F', 20, 10, { In: 32, curve: 'C' })], mainKind: 'MCCB', mainIn: 630, mainIix: 10 }),
    P({ name: 'TP', parent: 'ADP', feeder: { L: 40, S: 50, Spe: 25, mat: 'Cu', In: 160, devKind: 'MCCB', Ii: 1600 }, circuits: [circ('1', 2, 'L1', 25, 2.5), circ('2', 3, 'L2', 30, 2.5)], mainKind: 'MCCB', mainIn: 125, mainIix: 10 })],
  source: { ...MV },
});
const model = (project) => buildNetModel({ project, net: { system: 'TN-S' } });

test('4: trafo verisi eksikken (yalnız OG) akım üst sınırdır, açma ve seçicilik kanıtı değildir', () => {
  const p = sample(); p.source.Sr = '';
  const M = model(p), R = simulateFault(M, 'C:TP/1', { project: p, cases: ['Ik1min'] }), c = R.cases[0];
  assert.deepEqual(c.cableMissing, ['kaynak verisi yok']); assert.equal(c.selective, null); assert.equal(c.cleared, null);
  assert.match(faultCsv(M, R), /≤ 0,418/);
  const ok = sample(), full = simulateFault(model(ok), 'C:TP/1', { project: ok, cases: ['Ik1min'] }).cases[0];
  assert.deepEqual(full.cableMissing, []); assert.equal(full.selective, true); assert.equal(full.cleared, true);
});

test('5: açma verisi olmayan her seri cihaz adıyla yazılır; "seçici" denmez', () => {
  const p = sample(), M = model(p), settings = { devices: { 'M:TP': { tccId: 'yok' }, 'M:ADP': { tccId: 'yok' } } };
  const R = simulateFault(M, 'C:TP/1', { project: p, settings, I: 100 }), c = R.cases[0];
  assert.equal(c.selective, null); assert.equal(c.cleared, true); // devre şalteri açıyor
  const f = c.findings.filter((x) => /Açma verisi olmayan/.test(x.message));
  assert.equal(f.length, 1); assert.match(f[0].message, /ADP ana şalteri.*TP ana şalteri/);
  assert.match(faultCsv(M, R), /kontrol edilemedi/);
  const S = scanFaults(M, { project: p, settings }).findings.filter((x) => /Açma verisi olmayan/.test(x.message)).map((x) => x.message);
  assert.equal(new Set(S).size, S.length); // aynı cihazlar bir kez
});

test('9: tamamlanmayan kalkış flicker\'da "uygun" değildir; aşım kesin kalır', () => {
  const p = P({ name: 'ADP', feeder: F0, circuits: [{ no: '1', desc: 'M', kind: 'motor', phase: '3F', P: 5.5, eta: 0.9, cos: 0.85, kst: 7, L: 10, S: 6, cable: 'NYY 4x6', curve: 'D', In: 16 }] });
  const run = (J, tMax, limits) => {
    const D = runDynamicStart({ M: buildNetModel({ project: { list: [p], source: MV }, net: null }), settings: { tMax, motors: { 'ADP/1': { J } } } });
    return { D, F: runFlicker({ rows: flickerRows(D, { useDyn: true, sources: [], F: 1, perHour: 1 }, { motors: {} }), settings: limits ? { limits } : {} }) };
  };
  const a = run(300, 1); assert.equal(a.D.results[0].sim.status, 'timeout'); assert.equal(a.D.results[0].ok, false);
  assert.equal(a.F.ok, null); assert.match(a.F.issues[0].text, /kalkış tamamlanmadı/); assert.equal(a.F.rows[0].dc, null);
  assert.equal(run(300, 1, { dmax: 0.1 }).F.ok, false);
  const b = run(0.02, 60); assert.equal(b.D.results[0].sim.ok, true); assert.equal(b.F.ok, true);
});

test('10: boş dc / Tmax bilinmiyor, girilen 0 değerdir', () => {
  const one = (o) => runFlicker({ rows: [{ name: 'K', d: 3.5, F: 1, perHour: 1, dc: null, tmax: null, ...o }] });
  const a = one({}); assert.equal(a.ok, null); assert.match(a.issues[0].text, /K \(dc, Tmax\)/);
  assert.equal(one({ dc: '', tmax: '' }).ok, null); assert.equal(one({ dc: 0 }).ok, null);
  assert.equal(one({ dc: 0, tmax: 0 }).ok, true);
  assert.equal(one({ dc: 3.4 }).ok, false); // dc > %3,3 kesin aşım
  assert.equal(one({ d: 2 }).ok, true); // dmax %2: dc ≤ %2 ve d(t) %3,3'ü hiç aşmaz
});

test('11: kablo boyu ya da kaynak verisi yoksa CSV\'de akım "≤", döngü "≥"', () => {
  const p = sample(); p.list[1].circuits[0].L = '';
  const rows = scCsv(model(p)).split('\r\n'), r = rows.find((x) => x.startsWith('"TP/1"') && x.includes('"NYY"'));
  // boy yok → uç = bara: Ik1 = 0,9·230,94 V / 60,979 mΩ = 3,408 kA
  assert.match(r, /"≤ 3,408";"≥ 60,979"/); assert.match(r, /üst sınır \(kablo uzunluğu \/ kesiti yok: TP\/1\)/);
  assert.doesNotMatch(rows.find((x) => x.startsWith('"TP/2"')), /[≤≥]/);
  assert.doesNotMatch(scCsv(model(sample())), /[≤≥]/);
  const q = sample(); q.source.Sr = '';
  assert.match(scCsv(model(q)).split('\r\n').find((x) => x.startsWith('"TP/2"')), /≤ .*≥ /);
});

test('2 + tam19b 13: her sınır kendi yargısını alır; küçük sınırdaki belirsizlik büyük sınırı etkilemez, ortak yargıda aşım kesindir', () => {
  const regs = (a, b) => ({ checks: [{ id: 'A', kind: 'exportLimit', value: a }, { id: 'B', kind: 'exportLimit', value: b }] });
  const run = (settings, pvBus, pvW, a, b) => {
    const list = [P({ name: 'A', feeder: F0 }), P({ name: 'B', feeder: F0, circuits: [load90] })];
    const net = { version: 1, system: 'TN-S', couplings: [], sources: [{ id: 'T2', kind: 'mvtrafo', name: 'T2', bus: 'B', params: { Sr: 1000, uk: 5, Pk: 10, Ur: 400, SkQmax: 500 } }, pv('PV', pvBus, pvW)] };
    return assessDg({ M: buildNetModel({ project: { list, source: { SkQ: 500, Sr: 100, uk: 4, Pk: 1.5, Ur: 400 } }, net }), settings: { minLoad: 100, customRegs: regs(a, b), ...settings } });
  };
  let A = run({ pcc: null }, 'B', 150, 20, 100); // T2'den 60 kW: 20 kW belirsiz, 100 kW her hâlde sağlanır
  assert.equal(chk(A, 'A').ok, null); assert.equal(chk(A, 'B').ok, true); assert.equal(A.export.ok, null);
  A = run({ pcc: 'A' }, 'A', 60, 150, 20); // A'dan +60 kW
  assert.equal(chk(A, 'A').ok, true); assert.equal(chk(A, 'B').ok, false); assert.equal(A.export.ok, false);
  A = run({ pcc: 'A', exportLimit: 50 }, 'A', 60, 150, 100); // yalnız anlaşma sınırı aşılıyor
  assert.equal(chk(A, 'A').ok, true); assert.equal(chk(A, 'B').ok, true); assert.equal(A.export.ok, false); assert.ok(codes(A).includes('GEN.EXPORT'));
});
