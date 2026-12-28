// GPT pano incelemesi (yardimci-ai/inceleme/gpt-rc7_pano.md): işletme modları, seçicilik, kopyadan pano alma, devre silme / numaralama, eski çizim işareti
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { commitNet } from '../src/ext/netmodel.js';
import { runDimension } from '../src/ext/dimension.js';
import '../src/ext/loadflow.js';
import '../src/ext/undo.js';
import { settleSide } from '../src/sidestate.js';
import { panelMark } from '../src/panelmark.js';
import { circuitTracker, removeCircuit, renumberCircuitData } from '../src/panelkeys.js';
import { panelChoices, commitTakenPanels } from '../src/panelmerge.js';
import { runStudy, DEFAULT_STUDY } from '../src/tcc/study.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { prepareFaultSim, simulateCase } from '../src/net/faultsim.js';
import { currentModel } from '../src/ext/netmodel.js';
import pack from '../src/rules/panel.js';

const SRC = { SkQ: 500, Sr: 100, uk: 4, Pk: 1.2, Ur: 400, c: 1.1 }, J = (o) => JSON.parse(JSON.stringify(o));
const pano = (name, x, circuits) => ({ ...newPanel(), name, supply: '', ks: 1, Icn: 6, Ze: 0.1, Ik3: 4, limitTotal: 1.5, U: 400, U1: 230, method: 'E', ...x, circuits });
const yuk = (no, P, L, S, x = {}) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase: '3F', P, cos: 1, L, S, cable: `NYY 5x${S}`, curve: 'B', In: 0, ...x });
const hat = (S, L, x = {}) => ({ cable: `NYY 4x${S}`, S, Spe: S, L, mat: 'Cu', ...x });
function proje(list, net, source = SRC, ext = {}) {
  const P = { cur: 0, ext, source, list }, c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, doc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  if (net) commitNet(normalizeNet(net), 'a');
  const pn = (n) => P.list.find((p) => p.name === n), res = (n) => computeProject(P.list, P.source).get(n);
  return { P, doc: c.doc, pn, res, st: (n) => panelStatus(pn(n), res(n)), mark: (n) => { const r = res(n); return panelMark(pn(n), r, panelStatus(pn(n), r)); } };
}
const MOD = (sw) => [{ id: 'm1', name: 'aktarma', kind: 'coupling', sw, active: true }];
const ikiKok = (x = {}, sw = { 'M:B': 'open', 'Q:K1': 'closed' }, xa = {}) => proje([pano('A', { feeder: hat(95, 1), mainIn: 160, ...xa }, [yuk('1', 30, 1, 50, { In: 50 })]), pano('B', { feeder: hat(95, 1) }, [yuk('1', 60, 1, 50, { In: 90 })])],
  { system: 'TN-S', couplings: [{ id: 'K1', name: 'K1', a: 'A', b: 'B', normal: 'open', ...x }], modes: MOD(sw) });

test('aktarma modunda besleme düşümü PANO, tali pano ve BOYUTLANDIR için aynı akımla', () => {
  const O = proje([pano('A', { feeder: hat(95, 1) }, []), pano('B', { feeder: hat(95, 1) }, [yuk('1', 60, 1, 50, { In: 90 })]), pano('C', { parent: 'A', feeder: hat(95, 144, { In: 160, devKind: 'MCCB', Ii: 800, sizeLock: true }) }, [yuk('1', 30, 1, 50, { In: 50 })])],
    { system: 'TN-S', couplings: [{ id: 'K1', name: 'K1', a: 'C', b: 'B', normal: 'open' }], modes: MOD({ 'M:B': 'open', 'Q:K1': 'closed' }) });
  assert.equal(O.st('A').status, 'bad'); assert.equal(O.st('C').status, 'bad'); assert.ok(O.res('C').cumFeed > 1.5);
  const d = runDimension({}).rows, up = d.find((x) => x.no === '→C'), dn = d.find((x) => x.pano === 'C');
  assert.equal(up.criteria.c4.status, 'bad'); assert.equal(dn.criteria.c4.status, 'bad');
});

test('kilitli şalteri çeviren işletme modu: akımı kanıt sayılmaz, pano "kontrol edilemedi"; kilit kalkınca gerçek sonuç', () => {
  const O = ikiKok({ locked: true });
  for (const n of ['A', 'B']) { const s = O.st(n), q = s.level.find((x) => x.code === 'PNL.LOADUNK'); assert.equal(s.status, 'unchecked', n); assert.match(q.text, /açık konumda kilitli.*"aktarma".*ISLETMEMODU/); }
  assert.equal(O.res('A').netLoad.I, 0);
  assert.equal(pack.rules.find((r) => r.code === 'PNL.LOADUNK').check({ pn: O.pn('A'), res: O.res('A') }).fixCmd, 'ISLETMEMODU');
  assert.equal(ikiKok({ locked: true }, undefined, { mainIn: 100 }).st('A').status, 'unchecked', 'olamayacak mod kesin uygunsuzluk da vermez');
  const acik = ikiKok(); assert.equal(acik.st('A').status, 'ok'); assert.ok(acik.res('A').netLoad.I > 131);
  assert.equal(ikiKok({ locked: true }, {}).st('A').status, 'ok', 'kilide uyan modda sonuç değişmez');
  assert.equal(ikiKok({ locked: true, normal: 'closed' }, { 'Q:K1': 'open' }).st('A').status, 'unchecked', 'kapalı konumda kilitli kuplaj modda açılamaz');
});

test('ek trafonun gücü girilmemişken BOYUTLANDIR "tam seçici" yazmaz, eksik kaynağı söyler; güç girilince sonuç kesin', () => {
  const sel = (Sr, x = {}) => { proje([pano('A', { feeder: hat(95, 1), Ze: 0.5, Ik3: 0.5, mainIn: 125, mainCurve: 'C', limitTotal: 5 }, [yuk('1', 2, 1, 2.5, { In: 10 })])],
    { system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'A', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr, uk: 4, Pk: 3, ...x } }], modes: [{ id: 'n', name: 'Par', kind: 'parallel', sw: {}, allowParallel: true, active: true }] }, { SkQ: 500, Sr: 25, uk: 8, Pk: 0.5, Ur: 400, c: 1.1 }); const M = currentModel(), P = getHost().project(); ariza = simulateCase(prepareFaultSim(M, { project: P, mode: M.net.modes[0] }), 'C:A/1', 'Ik3max'); return runDimension({}).selectivity[0]; }; let ariza;
  const a = sel(''); assert.notEqual(a.level, 'tam'); assert.match(a.text, /TR2 \(Sr/); assert.match(a.textOut, /TR2 \(Sr/); assert.equal(ariza.selective, null, 'ARIZASIM'); assert.match(ariza.findings.map((f) => f.message).join(), /TR2/);
  const b = sel(250); assert.equal(b.level, 'kısmi'); assert.doesNotMatch(b.text, /TR2/);
  const c = sel(5, { uk: 10, Pk: 0.1 }); assert.equal(c.level, 'tam', c.text); assert.equal(ariza.selective, true); assert.deepEqual(ariza.findings, []);
});

test('devre numaraları karşılıklı değişince (ara değer ayrı adımken) geri al / yinele numarayı ve mod şalterlerini doğru getirir', () => {
  const O = ikiKok(), A = O.pn('A'), doc = O.doc;
  A.circuits.push(yuk('2', 5, 1, 6)); const n = structuredClone(doc.net); n.modes[0].sw = { 'B:A/1': 'open', 'B:A/2': 'closed' }; doc.net = normalizeNet(n);
  settleSide(doc); const top = doc.undoStack.length, track = circuitTracker(() => O.P, A, () => doc);
  const hal = () => [O.pn('A').circuits.map((c) => [c.no, c.P]), Object.entries(doc.net.modes[0].sw).sort()], ilk = J(hal());
  A.circuits[0].no = '2'; track(); settleSide(doc); A.circuits[1].no = '1'; track(); settleSide(doc);
  const son = J(hal()), k = doc.undoStack.length - top; assert.equal(k, 2); assert.deepEqual(son[0], [['2', 30], ['1', 5]]); assert.deepEqual(son[1], [['B:A/1', 'closed'], ['B:A/2', 'open']]);
  for (let tur = 0; tur < 2; tur++) { for (let i = 0; i < k; i++) doc.undo(); assert.deepEqual(J(hal()), ilk); for (let i = 0; i < k; i++) doc.redo(); assert.deepEqual(J(hal()), son); }
});

test('proje arada kopyalanmışken de numara değişimini yinelemek iki devreye aynı numarayı vermez', () => {
  const O = ikiKok(), A = O.pn('A'), doc = O.doc; A.circuits.push(yuk('2', 5, 1, 6), yuk('3', 6, 1, 6), yuk('4', 7, 1, 6)); let P = O.P;
  setHost({ ...getHost(), project: () => P }); settleSide(doc);
  const top = doc.undoStack.length, track = circuitTracker(() => P, A, () => doc), no = () => P.list[0].circuits.map((c) => c.no).join();
  for (const [i, v] of [[2, '4'], [1, '3'], [2, '6']]) { A.circuits[i].no = v; track(); settleSide(doc); } // 3 → 4 (yinelenen ara değer), 2 → 3, 4 → 6
  const k = doc.undoStack.length - top; assert.equal(no(), '1,3,6,4');
  for (let tur = 0; tur < 2; tur++) { for (let i = 0; i < k; i++) { P = structuredClone(P); doc.undo(); } assert.equal(no(), '1,2,3,4'); for (let i = 0; i < k; i++) { P = structuredClone(P); doc.redo(); } assert.equal(no(), '1,3,6,4'); }
});

test('devre numarasıyla aynı etiketi taşıyan şema cihazının kilitli yeri devre silinince ve numarası değişince yerinde kalır', () => {
  const pins = { 'c:K1': { rail: 1, x: 5 }, 'x:K1:1': { rail: 3, x: 5 }, 's:K1': { rail: 2, x: 7 }, 'xs:K1': { rail: 3, x: 8 }, 'e:0:0': { rail: 2, x: 9 } }, kur = () => proje([pano('A', {}, [yuk('K1', 3, 5, 6), yuk('2', 3, 5, 6)])], null, SRC, { cabinet: { panels: { A: { pins: J(pins) } } } });
  const O = kur(), A = O.pn('A'); removeCircuit({ project: () => O.P, doc: O.doc, pn: A, c: A.circuits[0], track: circuitTracker(() => O.P, A, () => O.doc) });
  assert.deepEqual(Object.keys(O.P.ext.cabinet.panels.A.pins).sort(), ['e:0:0', 's:K1', 'xs:K1']);
  const Q = kur(); renumberCircuitData(Q.P, 'A', new Map([['K1', '7']])); assert.deepEqual(Object.keys(Q.P.ext.cabinet.panels.A.pins).sort(), ['c:7', 'e:0:0', 's:K1', 'x:7:1', 'xs:K1']);
});

test('silinen devrenin kilitli pano yeri, klemensi ve elle kaybı yeni devreye geçmez; numara değişince klemens de taşınır', () => {
  const pins = { 'c:1': { rail: 1, x: 5 }, 'r:1': { rail: 1, x: 1 }, 'x:1:2': { rail: 3, x: 9 }, 'c:2': { rail: 1, x: 40 }, 'c:12': { rail: 2, x: 0 }, 'x:12:1': { rail: 3, x: 1 }, main: { rail: 0, x: 0 } };
  const ext = { cabinet: { panels: { A: { pins: J(pins) }, B: { pins: { 'c:1': { rail: 7, x: 7 } } } } }, losses: { over: { 'c:A:1': { Pman: 4 }, 'c:B:1': { Pman: 5 } } } }, O = proje([pano('A', {}, [yuk('1', 3, 5, 6), yuk('2', 3, 5, 6)]), pano('B', {}, [yuk('1', 3, 5, 6)])], null, SRC, ext), A = O.pn('A'), once = J(O.P.ext);
  removeCircuit({ project: () => O.P, doc: O.doc, pn: A, c: A.circuits[0], track: circuitTracker(() => O.P, A, () => O.doc) });
  assert.deepEqual(Object.keys(ext.cabinet.panels.A.pins).sort(), ['c:12', 'c:2', 'main', 'x:12:1']); assert.deepEqual(ext.cabinet.panels.B, once.cabinet.panels.B); assert.deepEqual(Object.keys(ext.losses.over), ['c:B:1']);
  O.doc.undo(); assert.deepEqual(J(O.P.ext), once); O.doc.redo(); assert.equal('c:1' in O.P.ext.cabinet.panels.A.pins, false); O.doc.undo();
  renumberCircuitData(O.P, 'A', new Map([['1', '5']])); const p = O.P.ext.cabinet.panels.A.pins; assert.deepEqual([p['c:5'], p['x:5:2'], p['x:12:1'], p['x:1:2']], [pins['c:1'], pins['x:1:2'], pins['x:12:1'], undefined]);
});

test('çizimdeki "en büyük giriş akımı" değişince tek hat eski sayılır; mod etkisizken işaret eskisiyle aynı', () => {
  const O = ikiKok(); O.pn('B').circuits[0].P = 40; const a = O.mark('A'); assert.equal(O.mark('A'), a); O.pn('B').circuits[0].P = 60; assert.notEqual(O.mark('A'), a);
  const b = O.mark('A'), n = structuredClone(O.doc.net); n.modes[0].name = 'yaz'; commitNet(n, 'x'); assert.notEqual(O.mark('A'), b, 'modun adı da yazılıdır');
  const r = O.res('B'); assert.equal(panelMark(O.pn('B'), r, O.st('B')), panelMark(O.pn('B'), { ...r, netLoad: null }, O.st('B')));
});

// ---------------------------------------------------------------- kopyadan pano alma
const al = (O, other, otherNet, names) => commitTakenPanels({ project: () => O.P, doc: O.doc, other, otherNet, names });
test('alınan panonun TCC cihazı zincirdeki yerine girer: ana şalter → devre sırası, yabancı cihazlar yerinde; geri al / yinele', () => {
  const dev = (id, In, curve, ref, x = {}) => ({ ...newTccDevice('MCB-60898', { In, curve }), id, name: id, ...(ref ? { panelRef: ref } : {}), ...x });
  const st = (devs) => ({ ...DEFAULT_STUDY(), devices: devs, Ik: { max: 500, min: '' } }), b10 = dev('b', 10, 'B', 'C:A/1'), kurul = () => proje([pano('A', {}, [yuk('1', 2, 5, 6)]), pano('B', {}, [yuk('1', 2, 5, 6)])], null, SRC, { tcc: st([dev('elle1', 63, 'C'), dev('eski', 125, 'C', 'M:A'), J(b10), dev('elle2', 6, 'B')]) });
  const O = kurul(), other = J(O.P); other.ext.tcc.devices = [dev('yeni', 125, 'C', 'M:A'), J(b10)];
  const ids = () => O.P.ext.tcc.devices.map((d) => d.id), once = ids();
  al(O, other, null, ['A']); assert.deepEqual(ids(), ['elle1', 'yeni', 'b', 'elle2']);
  assert.equal(runStudy(O.P.ext.tcc).pairs.find((p) => p.up.id === 'yeni' && p.down.id === 'b').res.level, 'tam');
  O.doc.undo(); assert.deepEqual(ids(), once); O.doc.redo(); assert.deepEqual(ids(), ['elle1', 'yeni', 'b', 'elle2']);
});

test('ortak kuplaj yalnız iki panosu birlikte alınınca değişir; tek pano alınınca söylenir', () => {
  const O = ikiKok(), other = J(O.P), net = structuredClone(O.doc.net); net.couplings[0].normal = 'closed'; net.modes[0].sw['Q:K1'] = 'open'; other.list[0].circuits[0].P = 31;
  assert.deepEqual(panelChoices(O.P, O.doc.net, other, net).map((d) => d.name).sort(), ['A', 'B']);
  const once = J(O.doc.net), r = al(O, other, net, ['A']); assert.equal(O.pn('A').circuits[0].P, 31); assert.deepEqual(J(O.doc.net), once); assert.match(r.notes.join(), /K1 \(B\)/);
  O.doc.undo(); const q = al(O, other, net, ['A', 'B']); assert.deepEqual(q.notes, []); assert.equal(O.doc.net.couplings[0].normal, 'closed'); assert.equal(O.doc.net.modes[0].sw['Q:K1'], 'open');
  O.doc.undo(); assert.deepEqual(J(O.doc.net), once);
  // karşıda silinmiş pano alınınca kuplajı da gider, geri alınca döner
  const sil = J(other), sn = structuredClone(net); sil.list = sil.list.filter((p) => p.name !== 'B'); sn.couplings = []; al(O, sil, sn, ['B']); assert.equal(O.doc.net?.couplings?.length || 0, 0); O.doc.undo(); assert.deepEqual(J(O.doc.net), once);
});

test('kuplajın bir ucu başka panoya geçmişse üç pano birlikte alınmadan ne kuplaj ne moddaki şalteri değişir; hepsi adıyla söylenir', () => {
  const N = (b, sw) => normalizeNet({ system: 'TN-S', couplings: [{ id: 'K1', name: 'K1', a: 'A', b, normal: 'open' }], modes: MOD({ 'Q:K1': sw }) });
  const O = proje(['A', 'B', 'C'].map((n) => pano(n, {}, [yuk('1', 2, 5, 6)])), N('B', 'open')), other = J(O.P), net = N('C', 'closed'), once = J(O.doc.net);
  assert.deepEqual(panelChoices(O.P, O.doc.net, other, net).map((d) => d.name).sort(), ['A', 'B', 'C']);
  for (const L of [['A'], ['B'], ['C'], ['A', 'B'], ['A', 'C']]) { const r = al(O, other, net, L); assert.deepEqual(J(O.doc.net), once, L.join()); for (const n of ['A', 'B', 'C'].filter((x) => !L.includes(x))) assert.match(r.notes.join(), new RegExp(`K1 \\([^)]*${n}`), `${L} → ${n}`); O.doc.undo(); }
  assert.deepEqual(al(O, other, net, ['A', 'B', 'C']).notes, []); assert.equal(O.doc.net.couplings[0].b, 'C'); assert.equal(O.doc.net.modes[0].sw['Q:K1'], 'closed'); O.doc.undo(); assert.deepEqual(J(O.doc.net), once);
});

test('panolar arasında taşınan trafo iki panoda da listelenir, birlikte alınınca taşınır; tek pano alınınca ne yapılacağı yazılır', () => {
  const T = (bus) => ({ sources: [{ id: 'TR1', kind: 'mvtrafo', name: 'TR1', bus, params: { Sr: 100 } }], modes: [{ id: 'm', name: 'm', sw: { 'Q:TR1': bus === 'A' ? 'open' : 'closed' } }] });
  const O = proje([pano('A', {}, [yuk('1', 2, 5, 6)]), pano('B', {}, [yuk('1', 2, 5, 6)])], T('B')), other = J(O.P), net = normalizeNet(T('A'));
  assert.deepEqual(panelChoices(O.P, O.doc.net, other, net).map((d) => d.name).sort(), ['A', 'B']);
  for (const [n, o] of [['A', 'B'], ['B', 'A']]) { const r = al(O, other, net, [n]); assert.equal(O.doc.net.sources[0].bus, 'B'); assert.match(r.notes.join(), new RegExp(`TR1 \\(${o}\\)`)); O.doc.undo(); }
  assert.deepEqual(al(O, other, net, ['A', 'B']).notes, []); assert.equal(O.doc.net.sources[0].bus, 'A'); assert.equal(O.doc.net.modes[0].sw['Q:TR1'], 'open'); O.doc.undo(); assert.equal(O.doc.net.sources[0].bus, 'B');
});
