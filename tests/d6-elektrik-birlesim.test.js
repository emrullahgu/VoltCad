// d6 birleştirmesi: ayrı dallarda çözülen kuralların birlikte çalıştığı yerler (cihaz kaydındaki Icn + ağdaki ikinci kaynak, silinen devre + hak ediş)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, setPanelNet, setPanelSc } from '../src/panel.js';
import { setDeviceCatalog } from '../src/selectivity.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { normalizeNet, buildNetModel } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { panelNetSc } from '../src/net/shortcircuit.js';
import { panelTotals } from '../src/agent/tools/elec-panel.js';
import { shortCircuitCalc } from '../src/agent/tools/elec-sc.js';
import { dropCircuitData } from '../src/panelkeys.js';

const row = (o) => ({ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'B', In: 16, ...o });
const SRC = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 50, mainIn: 63, mainKind: 'MCCB', circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);
const agla = (P, net, fn, rec = null) => {
  const off = [setPanelNet(() => net), setPanelSc((list, src) => panelNetSc(list, src, net)), setDeviceCatalog((id) => rec?.[id] || null)];
  try { return fn(() => computeProject(P.list, P.source).get('ADP')); } finally { off.reverse().forEach((f) => f()); }
};
const kayit = { b6: { id: 'b6', kind: 'MCB', electrical: { In: [16], Icn_kA: 6 }, trip: { kind: 'MCB', params: { curve: 'B' } } } };

test('ikinci trafo: kesme kapasitesi cihazın kendi kaydıyla ve ağdaki büyük akımla birlikte denetlenir', () => {
  const p = pano({}, row({ catalogId: 'b6' })), P = { list: [p], source: SRC }, tr2 = (params) => normalizeNet({ system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP', role: 'normal', params }] });
  const tek = agla(P, null, (h) => h().Ik3, kayit);
  // kayıt 20 kA: tek trafonun ~11 kA'sına yeter, iki trafonunkine yetmez (pano alanı 50 kA olsa da)
  kayit.b6.electrical.Icn_kA = Math.ceil(tek) + 1;
  try {
    assert.equal(agla(P, null, (h) => icnStatus(p, h()).ok, kayit), true);
    agla(P, tr2({ Ur: 400, SkQmax: 500, Sr: 400, uk: 4, Pk: 4.6 }), (h) => {
      const r = h(); assert.ok(r.Ik3 > 1.6 * tek && r.Ik3 < 50, `${r.Ik3} / ${tek}`);
      assert.deepEqual([icnStatus(p, r).ok, icnStatus(p, r).icn], [false, kayit.b6.electrical.Icn_kA]); assert.equal(panelTotals(p, r).icn_ok, false);
      assert.equal(shortCircuitCalc(P, { mode: 'project', panel: 'ADP' }).nodes.find((x) => x.node === 'ADP').icn_ok, false);
    }, kayit);
  } finally { kayit.b6.electrical.Icn_kA = 6; }
});

test('ikinci kaynağın verisi eksik: kaydı yetmeyen cihaz yine kesin uygunsuzdur, yeten cihaz "uygun" olmaz', () => {
  const p = pano({}, row({ catalogId: 'b6' })), P = { list: [p], source: SRC }, net = normalizeNet({ system: 'TN-S', sources: [{ id: 'G2', kind: 'grid', name: 'Şebeke 2', bus: 'ADP', role: 'normal', params: { Un: 400, SkQmax: null } }] });
  agla(P, net, (h) => { const r = h(); assert.equal(icnStatus(p, r).ok, false, 'kayıt 6 kA < zincirdeki Ik3'); assert.ok(r.Ik3 > 6); }, kayit);
  agla(P, net, (h) => { const r = h(); assert.equal(r.IkUnk, true); assert.equal(icnStatus(p, r).ok, null); assert.equal(panelTotals(p, r).icn_ok, null); assert.equal(r.rows[0].loopMiss, 'SRC', 'otomatik kesme de kanıtlı değil'); });
});

test('jeneratör modu şebekeyle paralelse jeneratörün tek başına beslemesi kanıtlanmış sayılmaz', () => {
  const p = pano({}, row({})), P = { list: [p], source: SRC }, net = normalizeNet({ system: 'TN-S', sources: [{ id: 'J', kind: 'gen', name: 'J', bus: 'ADP', role: 'backup', params: { Sr: 250, xd2: 12 } }] });
  const modlar = suggestModes(buildNetModel({ project: P, net })), ada = modlar.find((m) => m.kind === 'emergency');
  const miss = (modes) => agla(P, { ...net, modes }, (h) => h().rows[0].loopMiss);
  assert.equal(miss([]), 'SRC');
  assert.equal(miss([{ ...ada, id: 'PAR', allowParallel: true, sw: Object.fromEntries(Object.keys(ada.sw).map((k) => [k, 'closed'])) }]), 'SRC');
  assert.equal(miss(modlar), null);
  assert.equal(miss(modlar.map((m) => (m === ada ? { ...m, active: false } : m))), 'SRC', 'kapatılmış mod kanıt değildir');
});

test('silinen devrenin ayarları gider, hak ediş geçmişi kalır; 3B tava seçimi yeni devreye geçmez', () => {
  const p = pano({}, row({ no: '2' })), P = { list: [p], ext: { faultsim: { devices: { 'B:ADP/1': 1, 'B:ADP/2': 2 } }, progress: { notes: ['ADP/1'] } } }, doc = { _tray3d: { sel: { 'ADP/1': { od: 20 }, 'ADP/2': { on: true } } } };
  dropCircuitData(P, p, '1', null, doc);
  assert.deepEqual(P.ext, { faultsim: { devices: { 'B:ADP/2': 2 } }, progress: { notes: ['ADP/1'] } }); assert.deepEqual(doc._tray3d.sel, { 'ADP/2': { on: true } });
});
