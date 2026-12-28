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
  // gücü bilinmeyen kaynak ya da AG şebeke bağlantısı: bilinen güç yetmiyorsa kesin söz yok ama susulmaz; yetiyorsa bulgu yok. Yedek sayılmaz
  const S = { id: 'S', kind: 'grid', role: 'normal', bus: 'ADP', params: {} };
  assert.equal(K(3400, [tr('ADP', null)]), 'PNL.TRAFOQ false'); assert.equal(K(3400, [tr('ADP', 1600), S]), 'PNL.TRAFOQ false');
  assert.equal(K(1000, [tr('ADP', null)]), ''); assert.equal(K(2500, [tr('ADP', 1600), S]), '', '2778 kVA ≤ 3200');
  assert.equal(K(1700, [tr('ADP', 1600, { role: 'backup' })]), 'PNL.TRAFO true');
});

test('her trafo kendi panosunu besliyorsa ikinci trafonun aşırı yükü de söylenir', () => {
  const K = (P2, x = {}, net = {}) => kod([pano('ADP1', 900), pano('ADP2', P2)], { sources: [tr('ADP2', 1600, x)], ...net });
  assert.deepEqual(K(1500), { ADP1: '', ADP2: 'PNL.TRAFOQ false' }); // 1667 kVA > 1600
  assert.deepEqual(K(1700), { ADP1: '', ADP2: 'PNL.TRAFO true' });
  // kapalı kuplaj: iki trafo iki panoyu birlikte besler → 2600 kW ≤ 3200 kVA
  assert.deepEqual(K(1700, {}, { couplings: [{ id: 'K', a: 'ADP1', b: 'ADP2', normal: 'closed' }] }), { ADP1: '', ADP2: '' });
});

test('kapalı kuplajla gelen ikinci kaynak da sayılır: doğru tesis "aşırı yüklü" görünmez', () => {
  const X = { buses: [{ name: 'X', extra: true }], couplings: [{ id: 'K', a: 'ADP', b: 'N:X', normal: 'closed' }] };
  // TR2 ek barada, kuplaj kapalı: 2500 kW / 0,9 = 2778 kVA ≤ 2 × 1600; bara adı önekli de öneksiz de yazılabilir
  for (const bus of ['N:X', 'X']) assert.equal(kod([pano('ADP', 2500)], { sources: [tr(bus, 1600)], ...X }).ADP, '', bus);
  assert.equal(kod([pano('ADP', 3400)], { sources: [tr('N:X', 1600)], ...X }).ADP, 'PNL.TRAFO true');
  assert.equal(kod([pano('ADP', 2500)], { sources: [tr('N:X', 1600)], ...X, couplings: [{ ...X.couplings[0], normal: 'open' }] }).ADP, 'PNL.TRAFO true', 'kuplaj açık');
  // ADP2'nin kaynağı AG şebekesi ya da gücü girilmemiş trafo: ADP1'in 1700 kW'ının ne kadarı TR'den bilinmez
  for (const s of [{ id: 'S', kind: 'grid', role: 'normal', bus: 'ADP2', params: {} }, tr('ADP2', null)]) {
    const L = [pano('ADP1', 1700), pano('ADP2', 100)];
    assert.deepEqual(kod(L, { sources: [s], couplings: [{ id: 'K', a: 'ADP1', b: 'ADP2', normal: 'closed' }] }), { ADP1: 'PNL.TRAFOQ false', ADP2: 'PNL.TRAFOQ false' });
    assert.deepEqual(kod(L, { sources: [s] }), { ADP1: 'PNL.TRAFO true', ADP2: '' }, 'kuplaj yokken ADP1 yalnız TR beslemesinde');
  }
});

test('S"kQ yarılanınca en küçük değer en büyüğü aşmaz: Ik min trafonun gerçek şebekesinden bulunur', () => {
  const run = (SkQ, SkQmin) => { const net = normalizeNet({ system: 'TN-S', grid: { params: { SkQmin } } }), M = buildNetModel({ project: { list: [pano('ADP', 500)], source: { ...SRC, SkQ } }, net }), R = scAnalyze(M, { settings: { motors: 'off' } }); return { b: R.buses[0], M }; };
  const eski = run(50, 400), dogru = run(50, 50);
  assert.ok(Math.abs(eski.b.Ik1min - dogru.b.Ik1min) < 1e-6, `${eski.b.Ik1min} ≠ ${dogru.b.Ik1min}`);
  assert.ok(eski.b.Ik1min <= eski.b.Ik3max);
  assert.ok(eski.M.issues.some((i) => i.code === 'skqOrder' && i.severity === 'warn')); assert.ok(!dogru.M.issues.some((i) => i.code === 'skqOrder'));
  assert.ok(run(500, 40).b.Ik1min < run(500, 500).b.Ik1min, 'geçerli küçük değer kullanılmayı sürdürür');
});

test('metraj ve maliyet: trafolar ve jeneratör modelden sayılır, sayılamayan OG donanımı notta söylenir', () => {
  const list = [pano('ADP', 500)], net = { sources: [{ ...tr('ADP', 2000), name: 'TR2' }, { id: 'G1', name: 'G1', kind: 'gen', role: 'backup', bus: 'ADP', params: { Sr: 1000 } }, { id: 'F', name: 'Şebeke 2', kind: 'grid', bus: 'ADP', params: {} }] };
  const off = setPanelNet(() => net), not = (n) => n.find((s) => /Kaynak cihazları/.test(s)) || '';
  try {
    for (const n of [projectBoq(list, null, SRC).notes, costQuantities(list, null, SRC).notes, costQuantities(list, null, SRC).notesOut]) { const s = not(n); assert.ok(n.some((x) => /OG hücresi.*sayılmadı/.test(x))); for (const x of ['Trafo 1.600 kVA', 'TR2 2.000 kVA', 'G1 1.000 kVA']) assert.ok(s.includes(x), `${x}: ${s}`); assert.doesNotMatch(s, /Şebeke 2/); }
    const say = (R) => R.filter((r) => (r.cat || r.grp) === 'Kaynak cihazları').map((r) => [r.item, r.qty]).sort();
    for (const b of [projectBoq(list, null, SRC), costQuantities(list, null, SRC)]) assert.deepEqual(say(b.rows), [['Jeneratör 1000 kVA', 1], ['Transformatör 1600 kVA', 1], ['Transformatör 2000 kVA', 1]]);
  } finally { off(); }
  assert.equal(not(projectBoq(list, null, null).notes), '', 'kaynak tanımı yoksa not da yok');
});
