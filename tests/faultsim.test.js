// Arıza simülasyonu ve seçicilik (src/net/faultsim.js, src/rules/faultsim.js). Örnek ağ KURGUSALDIR (gerçek proje /
// üretici verisi değildir): trafo 630 kVA → ADP (kompakt 630 A) → besleme kompakt 160 A → TP (kompakt 125 A) → devre B16.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { buildNetGraph, impact, simulateOpen } from '../src/netgraph.js';
import { topology } from '../src/net/opmodes.js';
import {
  simulateFault, simulateCase, prepareFaultSim, scanFaults, deviceResolver, normalizeFaultSettings, energize, faultCsv, scanCsv,
  pathSwitches, FAULT_CODES, withOpen,
} from '../src/net/faultsim.js';
import { registerFaultPack, faultRulePack, FAULTSIM_PACK_ID } from '../src/rules/faultsim.js';
import { evaluate, getPack, unregisterPack } from '../src/rules.js';
import { newPanel } from '../src/panel.js';
import { newTccDevice } from '../src/tcc/devices.js';

function pnl(name, parent, feeder, circuits, extra = {}) {
  const p = newPanel();
  Object.assign(p, { name, feeder, circuits }, extra);
  if (parent) p.parent = parent;
  return p;
}
const circ = (no, P, phase, L, S, x = {}) => ({ no, desc: `Devre ${no}`, kind: 'priz', phase, P, cos: 0.9, L, S, Spe: S, cable: 'NYY', curve: 'B', In: 16, ...x });
/** 3 kademeli örnek ağ; tpMain: TP ana şalteri alanları (bozuk ayar testleri için) */
function sample(tpMain = { mainKind: 'MCCB', mainIn: 125, mainIix: 10 }) {
  return {
    list: [
      pnl('ADP', null, { L: 5, S: 240, mat: 'Cu' }, [circ('1', 5, '3F', 20, 10, { In: 32, curve: 'C' })], { mainKind: 'MCCB', mainIn: 630, mainIix: 10 }),
      pnl('TP', 'ADP', { L: 40, S: 50, Spe: 25, mat: 'Cu', In: 160, devKind: 'MCCB', Ii: 1600 }, [circ('1', 2, 'L1', 25, 2.5), circ('2', 3, 'L2', 30, 2.5)], tpMain),
    ],
    source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 },
  };
}
function setup(project = sample(), settings = null, extra = {}) {
  const G = buildNetGraph(null, project);
  const M = buildNetModel({ project, graph: G, net: { system: 'TN-S' } });
  return { project, G, M, opts: { project, settings, ...extra } };
}
const keysOf = (summary) => summary.circuits.map((c) => c.key).sort();

test('yol: kaynaktan arızaya şalterler sıralı (giriş → besleme + tali ana → devre)', () => {
  const { M } = setup();
  const T = topology(M);
  const { switches } = pathSwitches(M, T, 'C:TP/1');
  assert.deepEqual(switches.map((s) => s.id), ['M:ADP', 'B:ADP/→TP', 'M:TP', 'B:TP/1']);
  assert.deepEqual(switches.map((s) => s.role), ['incomer', 'feeder', 'main', 'circuit']);
});

test('cihaz çözücüsü: ana şalter / besleme / devre satırlarından TCC modelleri', () => {
  const { project } = setup();
  const r = deviceResolver(project);
  const a = r('M:ADP');
  assert.equal(a.dev.parametric.model, 'TM-60947');
  assert.equal(a.dev.device.In, 630);
  const f = r('B:ADP/→TP');
  assert.equal(f.dev.parametric.model, 'TM-60947'); // devKind MCCB → kompakt
  assert.equal(f.dev.device.settings.Ii, 10); // Ii 1600 A / 160 A
  const c = r('B:TP/1');
  assert.equal(c.dev.parametric.model, 'MCB-60898');
  assert.equal(c.dev.device.curve, 'B');
  assert.equal(r('Q:YOK').dev, null);
  assert.equal(r('Q:YOK').source, 'yok');
});

test('3 kademeli ağ: devre ucunda arıza — yalnız en yakın koruma açar (seçici), enerjisiz liste ETKI ile aynı', () => {
  const { M, G, opts } = setup();
  const R = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik1max', 'Ik1min'] });
  assert.equal(R.cases.length, 2);
  for (const c of R.cases) {
    assert.ok(c.I > 100 && c.I < 1000, `${c.kase}: ${c.I}`);
    assert.equal(c.first, 'B:TP/1');
    assert.deepEqual(c.trips, ['B:TP/1']);
    assert.equal(c.selective, true);
    assert.equal(c.nearest, 'B:TP/1');
    assert.deepEqual(c.deenergized.loads, ['C:TP/1']);
    // ETKI: devre şalterini açmanın etkisi
    assert.deepEqual(c.deenergized.loads, keysOf(impact(G, 'B:TP/1').affected));
    assert.deepEqual(c.deenergized.loads, keysOf(simulateOpen(G, c.trips).deenergized));
    const up = c.devices.filter((d) => d.id !== 'B:TP/1');
    assert.ok(up.every((d) => !d.trips && /açmaz/.test(d.status)), up.map((d) => d.status).join(','));
  }
  assert.equal(R.findings.length, 0);
  // en küçük akımda temizleme süresi MCB ani açma üst sınırı
  assert.equal(R.cases[1].clearTime, 0.01);
});

test('zaman çizelgesi: arıza → bant → açma → temizleme → üst cihazlar kapalı kalır', () => {
  const { M, opts } = setup();
  const c = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik1min'] }).cases[0];
  const kinds = c.timeline.map((e) => e.kind);
  assert.equal(kinds[0], 'fault');
  assert.equal(c.timeline[0].t, 0);
  assert.ok(kinds.indexOf('trip') < kinds.indexOf('clear'));
  assert.equal(kinds.filter((k) => k === 'reset').length, 3);
  for (let i = 1; i < c.timeline.length; i++) assert.ok(c.timeline[i].t >= c.timeline[i - 1].t);
  const trip = c.timeline.find((e) => e.kind === 'trip');
  assert.equal(trip.sw, 'B:TP/1');
  assert.equal(trip.first, true);
});

test('bilinçli bozulmuş ayar (TP ana şalteri B20 MCB): üst kademe de açar, ARIZA.SECICILIK, liste ETKI ile aynı', () => {
  const { M, G, opts } = setup(sample({ mainKind: 'MCB', mainIn: 20, mainCurve: 'B' }));
  const R = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik1min'] });
  const c = R.cases[0];
  assert.equal(c.first, 'B:TP/1');
  assert.deepEqual(c.trips.sort(), ['B:TP/1', 'M:TP']);
  assert.equal(c.selective, false);
  const f = R.findings.find((x) => x.code === 'ARIZA.SECICILIK');
  assert.ok(f, 'ARIZA.SECICILIK bulgusu yok');
  assert.equal(f.severity, 'warning');
  assert.equal(f.refs.panel, 'TP');
  assert.equal(f.refs.circuit, '1');
  assert.match(f.message, /TP ana şalteri/);
  assert.deepEqual(c.deenergized.loads, ['C:TP/1', 'C:TP/2']);
  assert.deepEqual(c.deenergized.loads, keysOf(simulateOpen(G, c.trips).deenergized));
  assert.deepEqual(c.deenergized.loads, keysOf(impact(G, 'M:TP').affected));
  assert.deepEqual(c.selectiveLoss.loads, ['C:TP/2']);
  assert.ok(c.timeline.some((e) => e.kind === 'trip' && e.sw === 'M:TP' && e.nonSelective));
});

test('kullanıcı ataması: açık eğri kaydı ve TCC çalışmasına bağlantı (ani açma çok düşük)', () => {
  const bad = newTccDevice('TM-60947', { id: 'tbad', name: 'TP ana TM düşük Ii', In: 125, settings: { Ir: 1, Ii: 2 } });
  const { M, opts } = setup(sample(), { devices: { 'M:TP': bad } });
  const c = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik1min'] }).cases[0];
  assert.ok(c.trips.includes('M:TP'));
  assert.equal(c.devices.find((d) => d.id === 'M:TP').source, 'kullanıcı ataması');
  const s2 = setup(sample(), { devices: { 'M:TP': { tccId: 'tbad' } } }, { tcc: [bad] });
  const c2 = simulateFault(s2.M, 'C:TP/1', { ...s2.opts, cases: ['Ik1min'] }).cases[0];
  assert.ok(c2.trips.includes('M:TP'));
  assert.equal(c2.devices.find((d) => d.id === 'M:TP').source, 'TCC çalışması');
  // çalışmada olmayan bağlantı: cihaz yok (atlanır)
  const s3 = setup(sample(), { devices: { 'M:TP': { tccId: 'yok' } } });
  const c3 = simulateFault(s3.M, 'C:TP/1', { ...s3.opts, cases: ['Ik1min'] }).cases[0];
  assert.equal(c3.devices.find((d) => d.id === 'M:TP').model, null);
  assert.equal(c3.selective, null, 'verisi olmayan seri cihazın açıp açmayacağı bilinmez');
});

test('üretici seçicilik tablosu tam seçici diyorsa üst cihaz açmaz', () => {
  const table = [{ up: 'B20', down: 'B16', total: true, source: 'KURGUSAL ÖRNEK — üretici tablosu değildir' }];
  const { M, opts } = setup(sample({ mainKind: 'MCB', mainIn: 20, mainCurve: 'B' }), null, { table });
  const c = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik1min'] }).cases[0];
  assert.deepEqual(c.trips, ['B:TP/1']);
  assert.equal(c.selective, true);
  assert.match(c.devices.find((d) => d.id === 'M:TP').status, /tablo/);
});

test('Δt payı: tmin(üst) < tc + Δt ise üst kademe açabilir sayılır; seri cihaz bulgusu bilgi düzeyinde', () => {
  const { M, opts } = setup();
  const c0 = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik1min'] }).cases[0];
  assert.equal(c0.selective, true);
  const tpMain = c0.devices.find((d) => d.id === 'M:TP');
  // Δt, TP ana şalterinin en erken açma süresini aşacak kadar büyük: bantlar "örtüşür"
  const ctx = prepareFaultSim(M, { ...opts, dt: tpMain.tmin - c0.clearTime + 1 });
  const c1 = simulateCase(ctx, 'C:TP/1', 'Ik1min');
  assert.ok(c1.trips.includes('M:TP'));
  assert.equal(c1.selective, false);
  assert.equal(c1.findings.find((x) => x.code === 'ARIZA.SECICILIK').severity, 'warning');
  // elle akım: TP barasında 600 A — TP ana şalteri (125 A) ilk açar; besleme şalterinin (160 A) ısıl bandı örtüşür.
  // İkisi aynı dalda seri olduğundan ek enerjisiz yük yoktur → bulgu bilgi düzeyinde.
  const c2 = simulateFault(M, 'P:TP', { ...opts, I: 600 }).cases[0];
  assert.equal(c2.kase, 'elle');
  assert.equal(c2.first, 'M:TP');
  assert.ok(c2.trips.includes('B:ADP/→TP'));
  assert.ok(!c2.trips.includes('M:ADP'));
  assert.deepEqual(c2.selectiveLoss.loads, []);
  assert.equal(c2.findings.find((x) => x.code === 'ARIZA.SECICILIK').severity, 'info');
});

test('ARIZA.ACMAYOK: akım tüm alma akımlarının altında; ARIZA.VERI: akım yok / tek faz Ik3 atlanır', () => {
  const { M, opts } = setup();
  const R = simulateFault(M, 'C:TP/1', { ...opts, I: 10 });
  assert.equal(R.cases[0].first, null);
  assert.ok(R.findings.some((f) => f.code === 'ARIZA.ACMAYOK' && f.severity === 'error'));
  const R2 = simulateFault(M, 'C:TP/1', { ...opts, cases: ['Ik3max'] });
  assert.equal(R2.cases[0].skip, true);
  assert.equal(R2.findings.length, 0);
  // TT sistemde faz-toprak akımı kısa devre çözümünde hesaplanmaz → ARIZA.VERI (denetlenemedi)
  const p = sample();
  const MT = buildNetModel({ project: p, net: { system: 'TT' } });
  const R3 = simulateFault(MT, 'C:TP/1', { project: p, cases: ['Ik1min'] });
  assert.equal(R3.cases[0].I, null);
  assert.match(R3.cases[0].reason, /TT/);
  assert.ok(R3.findings.some((f) => f.code === 'ARIZA.VERI' && f.severity === 'unchecked'));
});

test('enerjilendirme: açılan şalterler moda eklenir; mod değişmez', () => {
  const { M } = setup();
  const mode = { id: 'N', name: 'Normal', sw: {} };
  const E = energize(M, mode, ['M:TP']);
  assert.deepEqual(E.loads.sort(), ['C:TP/1', 'C:TP/2']);
  assert.deepEqual(E.buses, ['P:TP']);
  assert.ok(E.kW > 0);
  assert.deepEqual(mode.sw, {});
  assert.equal(withOpen(mode, ['X']).sw.X, 'open');
  // modda zaten açık şalterin altındaki yükler "enerjisiz kalan" sayılmaz
  const m2 = { id: 'A', name: 'TP kapalı', sw: { 'M:TP': 'open' } };
  assert.deepEqual(energize(M, m2, ['B:ADP/1']).loads, ['C:ADP/1']);
  const ctx = prepareFaultSim(M, { mode: m2 });
  assert.match(simulateCase(ctx, 'C:TP/1', 'Ik1min').reason, /enerjisiz/);
});

test('ağ taraması: seçici yapılandırmada devre uçları temiz, bozuk ayarda bulgu; kural paketi', () => {
  const s = setup();
  const S = scanFaults(s.M, { ...s.opts, buses: false, cases: ['Ik1max', 'Ik1min'] });
  assert.equal(S.counts.nodes, 3);
  assert.equal(S.counts.nonSelective, 0);
  const b = setup(sample({ mainKind: 'MCB', mainIn: 20, mainCurve: 'B' }));
  const SB = scanFaults(b.M, { ...b.opts, buses: false, cases: ['Ik1min'] });
  assert.equal(SB.counts.nonSelective, 2); // TP/1 ve TP/2
  assert.equal(SB.findings.filter((f) => f.code === 'ARIZA.SECICILIK').length, 2);
  assert.ok(scanCsv(b.M, SB).includes('SEÇİCİ') || scanCsv(b.M, SB).includes('HAYIR'));
  // kural paketi
  const prev = getPack(FAULTSIM_PACK_ID);
  try {
    registerFaultPack(() => SB);
    const E = evaluate({ project: b.project }, { packs: [FAULTSIM_PACK_ID] });
    const codes = E.findings.map((f) => f.code);
    assert.equal(codes.filter((c) => c === 'ARIZA.SECICILIK').length, 2);
    const f = E.findings.find((x) => x.code === 'ARIZA.SECICILIK');
    assert.equal(f.pack, FAULTSIM_PACK_ID);
    assert.equal(f.fixCmd, 'ARIZASIM');
    assert.ok(f.clause.includes('IEC 60364-5-53'));
    // aynı sorun → aynı kimlik
    const E2 = evaluate({ project: b.project }, { packs: [FAULTSIM_PACK_ID] });
    assert.deepEqual(E2.findings.map((x) => x.id).sort(), E.findings.map((x) => x.id).sort());
    registerFaultPack(() => null);
    assert.equal(evaluate({ project: b.project }, { packs: [FAULTSIM_PACK_ID] }).findings.length, 0);
  } finally {
    unregisterPack(FAULTSIM_PACK_ID);
    if (prev) registerFaultPack(prev._get);
  }
  assert.equal(faultRulePack(() => null).rules.length, Object.keys(FAULT_CODES).length);
});

test('ayar normalleştirme ve CSV', () => {
  const n = normalizeFaultSettings({ cases: ['Ik1min', 'YOK', 'Ik1min'], dt: 5, x: 1, devices: { a: { tccId: 't1' }, b: 7, c: { parametric: { model: 'MCB-60898' }, device: { In: 10 } } } });
  assert.deepEqual(n.cases, ['Ik1min']);
  assert.equal(n.dt, 0);
  assert.equal(n.x, undefined);
  assert.deepEqual(n.devices.a, { tccId: 't1' });
  assert.equal(n.devices.b, undefined);
  assert.equal(n.devices.c.device.In, 10);
  assert.deepEqual(normalizeFaultSettings(null).cases, ['Ik3max', 'Ik1min']);
  assert.equal(normalizeFaultSettings({ rule: false }).rule, false);
  const { M, opts } = setup();
  const csv = faultCsv(M, simulateFault(M, 'C:TP/1', opts));
  assert.ok(csv.startsWith('﻿'));
  assert.match(csv, /Zaman \(s\)/);
  assert.match(csv, /TP\/1 devre şalteri/);
});

test('cihaz modeli notu: ondalık Türkçede virgülle yazılır', async () => {
  const { PRESET_NOTE } = await import('../src/net/faultsim.js');
  assert.match(PRESET_NOTE, /0,003…0,01 s/); assert.doesNotMatch(PRESET_NOTE, /\d\.\d/);
});
