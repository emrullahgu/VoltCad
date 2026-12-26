// İki trafolu OG tesisi: trafo aşırı yükü, S"kQ sınırları, metraj. Beklenen değerler buradaki el bağıntılarıyla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, setPanelNet } from '../src/panel.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';

const pano = (name, P, x = {}) => ({ ...newPanel(), name, ks: 1, Icn: 100, supply: 'trafo', feeder: { cable: '6x(4x240)', n: 6, L: 10, S: 240, Spe: 240, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'Üretim', kind: 'diger', phase: '3F', P, cos: 0.9, L: 20, cable: 'NYY 4x240', S: 240, curve: 'C', In: 0, rcd: false }], ...x });
const SRC = { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, Ur: 400, c: 1.1 };
const tr = (bus, Sr, x = {}) => ({ id: 'TR2', kind: 'mvtrafo', role: 'normal', bus, params: { Sr }, ...x });
function kod(list, net) {
  const off = setPanelNet(() => net);
  try { const r = computeProject(list, SRC); return Object.fromEntries(list.map((p) => [p.name, panelStatus(p, r.get(p.name)).level.filter((x) => /TRAFO/.test(x.code)).map((x) => `${x.code} ${x.bad}`).join()])); } finally { off(); }
}

test('ikinci trafo eklenince kesin aşırı yük kaybolmaz: toplam talep toplam Sr ile karşılaştırılır', () => {
  const K = (P, sources, x = {}) => kod([pano('ADP', P)], { sources, ...x }).ADP;
  assert.equal(K(1700, []), 'PNL.TRAFO true');
  assert.equal(K(1700, [tr('ADP', 1600)]), '', '1700 kW ≤ 2 × 1600');
  assert.equal(K(3400, [tr('ADP', 1600)]), 'PNL.TRAFO true', '3400 kW > 3200 kVA');
  assert.equal(K(3000, [tr('ADP', 1600)]), 'PNL.TRAFOQ false', '3333 kVA > 3200 kVA, 3000 kW: kompanzasyona bağlı');
  assert.equal(K(3400, [tr('ADP', 2000)]), 'PNL.TRAFOQ false', '3778 kVA > 3600'); assert.equal(K(3000, [tr('ADP', 2000)]), '');
  // gücü bilinmeyen kaynak, AG şebeke bağlantısı ya da yedek: kesin söz yok / sayılmaz
  assert.equal(K(3400, [tr('ADP', null)]), ''); assert.equal(K(3400, [tr('ADP', 1600), { id: 'S', kind: 'grid', role: 'normal', bus: 'ADP', params: {} }]), '');
  assert.equal(K(1700, [tr('ADP', 1600, { role: 'backup' })]), 'PNL.TRAFO true');
});

test('her trafo kendi panosunu besliyorsa ikinci trafonun aşırı yükü de söylenir', () => {
  const K = (P2, x = {}, net = {}) => kod([pano('ADP1', 900), pano('ADP2', P2)], { sources: [tr('ADP2', 1600, x)], ...net });
  assert.deepEqual(K(1500), { ADP1: '', ADP2: 'PNL.TRAFOQ false' }); // 1667 kVA > 1600
  assert.deepEqual(K(1700), { ADP1: '', ADP2: 'PNL.TRAFO true' });
  // kapalı kuplaj: iki trafo iki panoyu birlikte besler → 2600 kW ≤ 3200 kVA
  assert.deepEqual(K(1700, {}, { couplings: [{ id: 'K', a: 'ADP1', b: 'ADP2', normal: 'closed' }] }), { ADP1: '', ADP2: '' });
});

test('S"kQ yarılanınca en küçük değer en büyüğü aşmaz: Ik min trafonun gerçek şebekesinden bulunur', () => {
  const run = (SkQ, SkQmin) => { const net = normalizeNet({ system: 'TN-S', grid: { params: { SkQmin } } }), M = buildNetModel({ project: { list: [pano('ADP', 500)], source: { ...SRC, SkQ } }, net }), R = scAnalyze(M, { settings: { motors: 'off' } }); return { b: R.buses[0], M }; };
  const eski = run(50, 400), dogru = run(50, 50);
  assert.ok(Math.abs(eski.b.Ik1min - dogru.b.Ik1min) < 1e-6, `${eski.b.Ik1min} ≠ ${dogru.b.Ik1min}`);
  assert.ok(eski.b.Ik1min <= eski.b.Ik3max);
  assert.ok(eski.M.issues.some((i) => i.code === 'skqOrder' && i.severity === 'warn')); assert.ok(!dogru.M.issues.some((i) => i.code === 'skqOrder'));
  assert.ok(run(500, 40).b.Ik1min < run(500, 500).b.Ik1min, 'geçerli küçük değer kullanılmayı sürdürür');
});

test('metraj ve maliyet: trafolar ve jeneratör listede yoksa sessiz kalınmaz', () => {
  const list = [pano('ADP', 500)], net = { sources: [{ ...tr('ADP', 2000), name: 'TR2' }, { id: 'G1', name: 'G1', kind: 'gen', role: 'backup', bus: 'ADP', params: { Sr: 1000 } }, { id: 'F', name: 'Şebeke 2', kind: 'grid', bus: 'ADP', params: {} }] };
  const off = setPanelNet(() => net), not = (n) => n.find((s) => /Kaynak cihazları/.test(s)) || '';
  try {
    for (const n of [projectBoq(list, null, SRC).notes, costQuantities(list, null, SRC).notes, costQuantities(list, null, SRC).notesOut]) { const s = not(n); for (const x of ['Trafo 1.600 kVA', 'TR2 2.000 kVA', 'G1 1.000 kVA']) assert.ok(s.includes(x), `${x}: ${s}`); assert.doesNotMatch(s, /Şebeke 2/); }
  } finally { off(); }
  assert.equal(not(projectBoq(list, null, null).notes), '', 'kaynak tanımı yoksa not da yok');
});
