// İki dalın aynı veriye dokunan kuralları birlikte: trafo yüklenmesi ↔ mod akımlı ana şalter, KORUMA kaynağı ("pano:ad") ↔ devre numarası ve geri alma,
// eskiyen tek hat paftası ↔ numara değişimi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { circuitTracker, removeCircuit, removePanel, renamePanel } from '../src/panelkeys.js';
import { generateViews, stalePages } from '../src/ext/agtasarim.js';

const devre = (no, P) => ({ no, desc: `Güç ${no}`, kind: 'diger', phase: '3F', P, cos: 0.8, L: 0.01, S: 50, cable: 'NYY 4x50', curve: 'C' });
const pano = (name, P, x = {}) => ({ ...newPanel(), name, supply: 'trafo', ks: 1, feeder: { cable: 'NYY 4x95', L: 0, S: 95, mat: 'Cu' }, Ze: 0.05, Ik3: 5, Icn: 25, circuits: [devre('1', P)], ...x });
function kur(list, { Sr = 63, net = null, ext = {} } = {}) {
  const { doc } = cizim(); let P = { list, cur: 0, source: { SkQ: 500, Sr, uk: 4, Pk: 1, Ur: 400, c: 1.1 }, ext };
  setHost({ ...getHost(), modelDoc: doc, doc, project: () => P, setProject: (p) => { P = p; }, saveProject() {} }); doc.net = net && normalizeNet(net);
  return { doc, P, project: () => P };
}
const T2 = { id: 'T2', kind: 'mvtrafo', name: 'T2', bus: 'B', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 40, uk: 4, Pk: 0.8 } };
const NET = (normal) => ({ sources: [T2], couplings: [{ id: 'K1', name: 'K1', a: 'A', b: 'B', normal }], modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {}, allowParallel: true, active: true }, { id: 'M2', name: 'T2 arızalı', kind: 'coupling', sw: { 'M:B': 'open', 'Q:K1': 'closed' }, active: true }] });

// Elle: A 40 kW / 0,8 = 50 kVA, B 30 kW / 0,8 = 37,5 kVA. T2 arızalıyken A girişi (40 + 30)·1000 / (√3·400·0,8) = 126,3 A;
// 63 kVA trafoda düşüm (87,5/63)·(ur 1,59·0,8 + ux 3,67·0,6) = %4,8 olduğundan aynı güç 126,3 / 0,952 = 132,7 A çeker
test('trafo yüklenmesi ve ana şalter en elverişsiz moda bakar: biri öbürünü gizlemez, aynı olgu iki kez söylenmez', () => {
  const kod = (Sr, normal) => {
    const { P } = kur([pano('A', 40, { mainIn: 100 }), pano('B', 30)], { Sr, net: NET(normal) }), m = computeProject(P.list, P.source), a = m.get('A'), q = panelStatus(P.list[0], a);
    return { a, q, k: q.level.map((x) => x.code).filter((c) => /TRAFO|MAIN$/.test(c)) };
  };
  const metin = (q) => q.level.find((x) => /TRAFO/.test(x.code))?.text || '';
  let r = kod(63, 'open'); assert.deepEqual(r.k.sort(), ['PNL.MAIN', 'PNL.TRAFO'], 'normalde 50 ≤ 63 kVA, T2 arızalıyken 70 kW > 63'); assert.match(metin(r.q), /T2 arızalı/); assert.equal(r.a.warnMainBy, 'mode'); assert.ok(Math.abs(r.a.netLoad.I - 132.7) < 1, String(r.a.netLoad.I)); assert.deepEqual([r.a.trafo.Sr, r.a.trafo.names], [63, ['A']]);
  r = kod(80, 'open'); assert.deepEqual(r.k.sort(), ['PNL.MAIN', 'PNL.TRAFOQ'], '87,5 > 80 kVA, 70 kW ≤ 80: kompanzasyona bağlı');
  r = kod(35, 'open'); assert.deepEqual(r.k.sort(), ['PNL.MAIN', 'PNL.TRAFO'], '40 kW > 35 kVA, modda 70 kW: tek ileti');
  r = kod(100, 'open'); assert.deepEqual(r.k, ['PNL.MAIN']);
  r = kod(63, 'closed'); assert.match(metin(r.q), /T2 arızalı/, 'normalde 87,5 ≤ 103 kVA, T2 arızalıyken T1 tek başına'); assert.equal(r.a.trafo.Sr, 103); assert.ok(Math.abs(r.a.trafo.S - 87.5) < 1e-6); assert.ok(r.k.includes('PNL.MAIN'));
  r = kod(100, 'closed'); assert.ok(!r.k.some((c) => /TRAFO/.test(c)));
  r = kod(25, 'closed'); assert.ok(r.k.includes('PNL.TRAFO'), '70 kW > 65 kVA'); assert.equal(r.q.status, 'bad');
});

test('KORUMA akım kaynağı "pano:ad": devre numarası, devre silme, pano adı ve silme geri alınınca doğru panoda kalır', () => {
  const D1 = pano('D1', 5, { circuits: [devre('1', 5), devre('2', 3)] }), alt = pano('D1/2', 2);
  const pairs = { a: { Imax: 900, src: 'pano:D1/2' }, b: { Imax: 900, src: 'pano:D1' } }, K = kur([D1, alt], { ext: { mvprot: { devices: [], pairs } } }), src = () => Object.values(K.P.ext.mvprot.pairs).map((p) => p.src), o = { project: K.project, doc: K.doc };
  const ilk = ['pano:D1/2', 'pano:D1'], track = circuitTracker(K.project, D1, () => K.doc);
  D1.circuits[1].no = '7'; track(); assert.deepEqual(src(), ilk, 'D1/2 burada panodur, D1 panosunun 2. devresi değil');
  D1.circuits[1].no = '2'; track(); removeCircuit({ ...o, pn: D1, c: D1.circuits[1], track }); assert.deepEqual(src(), ilk); K.doc.undo(); assert.deepEqual(src(), ilk); assert.equal(D1.circuits.length, 2);
  K.doc.commit('önceki adım', [], { undo() {}, redo() {} });
  renamePanel({ ...o, pn: D1, to: 'ANA' }); assert.deepEqual(src(), ['pano:D1/2', 'pano:ANA']); K.doc.undo(); assert.deepEqual(src(), ilk);
  removePanel({ ...o, pn: alt }); K.doc.undo(); assert.deepEqual(src(), ilk); assert.deepEqual(K.P.list.map((p) => p.name), ['D1', 'D1/2']);
});

test('çizilmiş AGGORUNUM paftası devre numarası değişince eskir, geri alınca yeniden günceldir', () => {
  const A = pano('A', 40, { circuits: [devre('1', 40), devre('2', 3)] }), K = kur([A, pano('B', 30)], { net: NET('open') }), track = circuitTracker(K.project, A, () => K.doc);
  assert.equal(generateViews({ views: ['device', 'load'], all: true }, { apply: true }).ok, true); assert.deepEqual(stalePages(), []);
  A.circuits[1].no = '15'; track(); assert.ok(stalePages().length > 0);
  K.doc.net = { ...K.doc.net, lines: { 'B:A/15': { L: 0.02 } } }; A.circuits[1].no = '16'; track(); assert.ok(K.doc.net.lines['B:A/16']);
  K.doc.undo(); assert.equal(A.circuits[1].no, '15'); A.circuits[1].no = '2'; track(); K.doc.net = { ...K.doc.net, lines: {} }; assert.deepEqual(stalePages(), []);
});
