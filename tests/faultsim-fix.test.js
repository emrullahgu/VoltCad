// Arıza simülasyonu inceleme düzeltmeleri (S10): çok yönlü beslemede temizlenme denetimi, radyal hızlı enerjilendirme
// (ağ taraması O(N)), ARIZASIM kaplamasının kullanıcının ETKI şalter simülasyonunu koruması. Fikstürler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { buildNetGraph } from '../src/netgraph.js';
import { topology, NORMAL_MODE } from '../src/net/opmodes.js';
import { simulateFault, energize, withOpen, scanFaults, prepareFaultSim, simulateCase } from '../src/net/faultsim.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { newPanel } from '../src/panel.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';
import { registry, setHost } from '../src/ext-api.js';
import { FS } from '../src/ext/faultsim.js';
import { S } from '../src/ext/impact.js';
import { fixture } from './netgraph-fixtures.js';
import { budget } from './_env.js';

// ---------------------------------------------------------------- çok yönlü besleme
function building() {
  const project = buildingProject();
  for (const p of project.list) if (!p.parent) Object.assign(p, { mainKind: 'MCCB', mainIn: 1600, mainIix: 10 });
  const G = buildNetGraph(null, project);
  const M = buildNetModel({ project, graph: G, net: buildingNet() });
  return { project, M };
}
const PAR = { id: 'par', name: 'Kuplaj kapalı (paralel)', sw: { 'Q:K1': 'closed' }, allowParallel: true };

test('çok yönlü besleme: ilk yol açıldıktan sonra arıza hâlâ besleniyorsa diğer yolun cihazı da açar; seçicilik belirsiz', () => {
  const { project, M } = building();
  const K1 = newTccDevice('TM-60947', { In: 1600 });
  const R = simulateFault(M, 'P:ADP-A', { project, mode: PAR, settings: { devices: { 'Q:K1': K1 } } });
  for (const c of R.cases) {
    assert.ok(c.I > 0);
    assert.equal(c.first, 'M:ADP-A');
    assert.ok(c.trips.includes('Q:K1'), `K1 değerlendirilmedi: ${c.trips}`);
    assert.equal(c.feeds, 2);
    assert.equal(c.cleared, true);
    assert.equal(c.selective, null); // eskiden yanlışlıkla true
    assert.ok(c.devices.find((d) => d.id === 'Q:K1').feedTrip);
    assert.ok(c.notes.some((n) => /2 besleme yolundan/.test(n)));
    assert.ok(c.timeline.some((e) => e.kind === 'trip' && e.sw === 'Q:K1'));
    assert.equal(c.timeline.filter((e) => e.kind === 'clear').length, 1);
    // ADP-A artık enerjisiz: kendi devreleri listede
    assert.ok(c.deenergized.loads.includes('C:ADP-A/1'));
  }
});

test('çok yönlü besleme: ikinci yolda açan koruma yoksa arıza temizlenmez (ARIZA.ACMAYOK), "temizlendi" yazılmaz', () => {
  const { project, M } = building();
  const huge = newTccDevice('TM-60947', { In: 100000 }); // arıza akımında açmaz (kurgusal)
  const R = simulateFault(M, 'P:ADP-A', { project, mode: PAR, settings: { devices: { 'Q:K1': huge, 'M:ADP-B': huge } } });
  for (const c of R.cases) {
    assert.equal(c.first, 'M:ADP-A');
    assert.deepEqual(c.trips, ['M:ADP-A']);
    assert.equal(c.cleared, false);
    assert.equal(c.selective, null);
    assert.equal(c.clearTime, null);
    assert.ok(c.findings.some((f) => f.code === 'ARIZA.ACMAYOK' && /hâlâ besleniyor/.test(f.message)));
    assert.ok(!c.timeline.some((e) => e.kind === 'clear'));
    assert.ok(c.timeline.some((e) => e.kind === 'fed'));
  }
  const Sc = scanFaults(M, { project, mode: PAR, settings: { devices: { 'Q:K1': huge, 'M:ADP-B': huge } }, nodes: ['P:ADP-A'] });
  assert.ok(Sc.counts.noTrip >= 1);
});

test('tek yönlü besleme (kuplaj açık): davranış değişmez — tek yol, temizlendi', () => {
  const { project, M } = building();
  const R = simulateFault(M, 'C:TP-1/1', { project });
  for (const c of R.cases) {
    if (!c.first) continue;
    assert.equal(c.feeds, 1);
    assert.equal(c.cleared, true);
    assert.equal(typeof c.selective, 'boolean');
    assert.ok(c.timeline.some((e) => e.kind === 'clear'));
  }
});

// ---------------------------------------------------------------- radyal hızlı enerjilendirme
const pnl = (name, parent, feeder, circuits, extra = {}) => { const p = newPanel(); Object.assign(p, { name, feeder, circuits }, extra); if (parent) p.parent = parent; return p; };
const circ = (no) => ({ no: String(no), desc: 'D', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 20, S: 2.5, Spe: 2.5, cable: 'NYY', curve: 'B', In: 16 });
function bigNet(nDb = 20, nSp = 3, nC = 24) {
  const list = [pnl('ADP', null, { L: 5, S: 240, mat: 'Cu' }, [], { mainKind: 'MCCB', mainIn: 1600, mainIix: 10 })];
  for (let i = 1; i <= nDb; i++) {
    list.push(pnl(`DB${i}`, 'ADP', { L: 30, S: 95, Spe: 50, mat: 'Cu', In: 200, devKind: 'MCCB' }, [], { mainKind: 'MCCB', mainIn: 200, mainIix: 10 }));
    for (let j = 1; j <= nSp; j++) list.push(pnl(`SP${i}-${j}`, `DB${i}`, { L: 20, S: 16, Spe: 16, mat: 'Cu', In: 63, curve: 'C' }, Array.from({ length: nC }, (_, k) => circ(k + 1)), { mainKind: 'MCB', mainIn: 63, mainCurve: 'C' }));
  }
  const project = { list, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, Ur: 400 } };
  const G = buildNetGraph(null, project);
  return { project, M: buildNetModel({ project, graph: G, net: { system: 'TN-S' } }) };
}
/** Başvuru: topology() yeniden kurularak (eski yöntem) */
function fullEnergize(M, mode, ids) {
  const base = topology(M, mode), T = topology(M, withOpen(mode, ids));
  const loads = [], buses = [];
  for (const k of base.energized) { if (T.energized.has(k)) continue; const n = M.nodes.get(k); if (n.kind === 'load') loads.push(k); else if (n.kind === 'bus') buses.push(k); }
  return { loads, buses };
}

test('radyal hızlı yol: enerjisiz liste topology() ile yeniden kurulanla aynı (sıra dahil); paralel adada tam yol', () => {
  const { M } = bigNet(3, 2, 4);
  const T = topology(M);
  const sets = [['B:SP1-1/1'], ['M:SP2-1'], ['B:ADP/→DB3'], ['M:ADP'], ['M:SP1-2', 'B:SP1-1/3'], ['B:DB1/→SP1-1', 'M:SP1-1']];
  for (const ids of sets) {
    const E = energize(M, NORMAL_MODE, ids, T);
    assert.equal(E.T, null, `${ids}: radyal adada hızlı yol beklenir`);
    const F = fullEnergize(M, NORMAL_MODE, ids);
    assert.deepEqual(E.loads, F.loads, String(ids));
    assert.deepEqual(E.buses, F.buses, String(ids));
    for (const k of F.loads) assert.equal(E.fed(k), false);
  }
  // modda zaten açık şalter: etkisiz
  const m2 = { id: 'A', name: 'A', sw: { 'M:SP1-1': 'open' } };
  assert.deepEqual(energize(M, m2, ['M:SP1-1']).loads, []);
  // önbellek: aynı küme (sırasız) bir kez hesaplanır
  const cache = new Map();
  const a = energize(M, NORMAL_MODE, ['M:SP1-2', 'B:SP1-1/3'], T, { cache });
  assert.equal(energize(M, NORMAL_MODE, ['B:SP1-1/3', 'M:SP1-2'], T, { cache }), a);
  // paralel ada: topology() yeniden kurulur (T dolu)
  const { M: MB } = building();
  const EP = energize(MB, PAR, ['M:ADP-A']);
  assert.ok(EP.T);
  assert.equal(EP.fed('P:ADP-A'), true);
});

test('ağ taraması: 1.500 düğümlü ağ makul sürede (eskiden ~9 s; topology() her durumda yeniden kuruluyordu)', () => {
  const { project, M } = bigNet();
  assert.ok(M.nodes.size > 1500);
  const t0 = Date.now();
  const ctx = prepareFaultSim(M, { project });
  const S1 = scanFaults(M, { ctx });
  const ms = Date.now() - t0;
  assert.equal(S1.counts.nodes, M.nodes.size - 1);
  assert.ok(ms < budget(4000), `tarama ${ms} ms`);
  // örnek bir düğümde sonuç tam yöntemle aynı
  const c = simulateCase(ctx, 'C:SP5-2/7', 'Ik3max');
  assert.deepEqual(c.deenergized.loads, fullEnergize(M, NORMAL_MODE, c.trips).loads);
});

// ---------------------------------------------------------------- ETKI durumunun korunması
function extSetup() {
  const fx = fixture();
  const { doc } = fx;
  const msgs = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() });
  const ed = {
    doc, sel: new Set(), tool: null, selectionChanged() {}, setPrompt() {}, finishTool() { this.tool = null; }, tol: (px) => px,
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
    hitCandidates() { return []; },
  };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, renderer: { request() {}, overlay: null, zoomBox() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x); } }; build(f, resolve, () => {}); resolve(null); }),
    project: () => fx.project, saveProject() {}, saveBlob() {}, fmt: String,
  };
  ed.app = H.app;
  S.G = buildNetGraph(doc, fx.project); S.open.clear(); S.target = null; S.rep = null; S.sim = null; S.stale = true;
  Object.assign(FS, { last: null, node: null, scan: null, scanSig: null, I: null, modeId: null, caseIdx: 0, saved: null, overlayKeys: null });
  delete fx.project.ext;
  setHost(H);
  return { ed, msgs };
}
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

test('ARIZASIM kaplaması kullanıcının ETKI şalter simülasyonunu saklar; ARIZAKAPAT geri yükler', async () => {
  const { ed } = extSetup();
  S.open.add('B:TP-1/1'); // kullanıcı ETKI ile bu şalteri açmış
  ed.run('ARIZASIM');
  assert.equal(ed.tool.onValue('TP-2/1'), true);
  await flush();
  const c = FS.last.R.cases.find((x) => x.first);
  assert.ok(c);
  assert.ok(!S.open.has('B:TP-1/1') || c.trips.includes('B:TP-1/1'));
  for (const k of c.trips) assert.ok(S.open.has(k));
  ed.run('ARIZAKAPAT');
  await flush();
  assert.deepEqual([...S.open], ['B:TP-1/1']);
  assert.ok(S.sim, 'geri yüklenen simülasyon');
  assert.equal(FS.saved, null);
  // saklı durum yokken ARIZAKAPAT eski davranışı korur: kaplamayı temizler
  ed.run('ARIZAKAPAT');
  await flush();
  assert.equal(S.open.size, 0);
});
