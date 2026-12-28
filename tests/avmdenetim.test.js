// Bağımsız denetimde bulunanlar: PANO ile BOYUTLANDIR'ın yük akışı akımında aynı sonucu vermesi, benzer adlar, güvenlik servisi algılama, jeneratör listesi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setHost, loadFlowResult } from '../src/ext-api.js';
import '../src/ext/sc2.js';
import '../src/ext/loadflow.js';
import { runDimension } from '../src/ext/dimension.js';
import { genLoadsFromPanels, genNewLoads } from '../src/ext/losses.js';
import { newPanel, computeProject, panelStatus, rowStatus } from '../src/panel.js';
import { evaluate } from '../src/rules.js';
import { renamePanelData, renumberCircuitData } from '../src/panelkeys.js';
import { safetyCategory, panelSafety, defaultFireRule } from '../src/rules/fire.js';
import { normalizeNet } from '../src/net/model.js';

const SRC = { Sr: 1000, uk: 6, Pk: 10, SkQ: 500, Ur: 400, c: 1.1 };
const c = (no, P, x = {}) => ({ no, desc: `Yük ${no}`, kind: 'diger', phase: '3F', P, cos: 0.8, L: 20, cable: 'NYY 4x16', S: 16, curve: 'B', In: 40, rcd: false, ...x });
const pano = (name, circuits, x = {}) => ({ ...newPanel(), name, parent: '', ks: 1, Icn: 50, supply: 'trafo', limit: 20, limitTotal: 30, feeder: { cable: 'NYY 4x150', S: 150, L: 10, mat: 'Cu' }, circuits, ...x });
function ev(list, net = null) {
  const P = { cur: 0, ext: {}, source: SRC, list }, doc = { items: new Map(), net };
  setHost({ project: () => P, doc, modelDoc: doc, saveProject() {}, toast() {} });
  return P;
}
const kodlar = (pn, r) => panelStatus(pn, r).level.map((x) => x.code);

// Elle: Ib = 22000 / (√3·400·0,8) = 39,69 A ≤ 40 A. Aynı güç hat sonunda U' geriliminde Ib·400/U' çeker; U' = 400 − √3·I·(R·cos φ + X·sin φ).
const elleI = (P, cos, R, X) => { let I = P / (Math.sqrt(3) * 400 * cos); for (let i = 0; i < 60; i++) I = P / (Math.sqrt(3) * (400 - Math.sqrt(3) * I * (R * cos + X * Math.sqrt(1 - cos * cos))) * cos); return I; };

test('yük akışı akımı 1,05·In\'i aşan devrede PANO da "uygun" demez: BOYUTLANDIR ile aynı sonuç, aynı akım', () => {
  for (const [L, asar] of [[20, false], [60, false], [300, true]]) {
    const P = ev([pano('A', [c('1', 22, { L })])]), pn = P.list[0], r = computeProject(P.list, P.source).get('A'), row = r.rows[0], I = loadFlowResult({ settings: { diversity: true } }).S.branches.get('B:A/1').mag[0];
    assert.ok(Math.abs(row.I - 22000 / (Math.sqrt(3) * 400 * 0.8)) < 1e-6 && !row.warnIn, 'Ib tasarım akımı değişmez');
    assert.ok(I >= row.I && Math.abs(I - elleI(22000, 0.8, (0.0175 * L) / 16 , 0.08e-3 * L)) < 0.04 * I, `${L} m: ${I}`);
    assert.equal(I > 42, asar, `${L} m: ${I}`);
    const b = runDimension({ checkOnly: true }).rows.find((x) => x.no === '1' || x.key === 'A/1');
    assert.equal(b.criteria.c1.status, asar ? 'unchecked' : 'ok', `BOYUTLANDIR ${L} m`);
    assert.equal(row.ILf ?? null, asar ? I : null, `PANO ${L} m`);
    assert.equal(rowStatus(pn, row), asar ? 'unchecked' : 'ok');
    assert.equal(evaluate({ project: P }).findings.some((x) => x.code === 'PNL.INLF'), asar);
  }
});
test('ana şalter ve tali pano beslemesi: yük akışı akımı aynı kuralla; ek kaynaklı ağda da; başka pano listesi çizimin ağına bağlanmaz', () => {
  const T = () => [pano('A', []), pano('T', [c('1', 11), c('2', 11)], { parent: 'A', mainIn: 40, feeder: { cable: 'NYY 4x16', S: 16, L: 300, mat: 'Cu', In: 40, curve: 'B' } })];
  const net = normalizeNet({ sources: [{ id: 'J', name: 'J', kind: 'gen', bus: 'A', role: 'backup', params: { Sr: 400, xd2: 12 } }], modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {} }] });
  for (const n of [null, net]) {
    const P = ev(T(), n), m = computeProject(P.list, P.source), t = m.get('T'), a = m.get('A').rows[0];
    assert.ok(!t.warnMain && !a.warnIn && t.mainILf > 42 && a.ILf === t.mainILf);
    assert.ok(kodlar(P.list[1], t).includes('PNL.MAINLF')); assert.equal(rowStatus(P.list[0], a), 'unchecked');
    assert.equal(computeProject([...T(), pano('X', [])], P.source).get('T').mainILf ?? null, null);
  }
  // yetersiz cihazda kesin sonuç öne geçer
  const P = ev([pano('A', [c('1', 22, { L: 200, In: 32 })])]), r = computeProject(P.list, P.source).get('A').rows[0]; assert.ok(r.warnIn && r.ILf == null); assert.equal(rowStatus(P.list[0], r), 'bad');
});

test('pano / devre adı değişince jeneratör listesinde yalnız kendi adını taşıyan yük adı değişir (TP-1 ↔ TP-10, 1 ↔ 12)', () => {
  const P = { list: [{ name: 'TP-1', circuits: [{ no: '1' }, { no: '12' }] }, { name: 'TP-10', circuits: [{ no: '1' }] }], ext: { losses: { gen: { loads: [['TP-1', 'TP-1 diğer yükler'], ['TP-1', 'TP-10 ile ortak'], ['TP-1/1', 'TP-1/1 Pompa'], ['TP-1/1', 'TP-1/12 yedeği'], ['TP-10', 'TP-10 diğer']].map(([ref, name]) => ({ ref, name })) } } } };
  const ad = () => P.ext.losses.gen.loads.map((l) => l.name), ilk = ad();
  renamePanelData(P, 'TP-1', 'MCC'); assert.deepEqual(ad(), ['MCC diğer yükler', 'TP-10 ile ortak', 'MCC/1 Pompa', 'TP-1/12 yedeği', 'TP-10 diğer']);
  renamePanelData(P, 'MCC', 'TP-1'); assert.deepEqual(ad(), ilk, 'geri al');
  renumberCircuitData(P, 'TP-1', new Map([['1', '12'], ['12', '1']])); assert.deepEqual(ad().slice(2, 4), ['TP-1/12 Pompa', 'TP-1/12 yedeği']);
});

test('güvenlik servisi: programın kendi kategori adları 12 dilde tanınır; sulama, su hidroforu, soğutma kulesi güvenlik servisi değildir', () => {
  const K = { 'Acil / güvenlik aydınlatması': 'acil-aydinlatma', 'Yangın pompası / sprinkler': 'yangin-pompasi', 'Duman tahliye / basınçlandırma': 'duman-kontrol', 'Yangın algılama / alarm': 'yangin-alarm', 'İtfaiye / acil durum asansörü': 'itfaiye-asansoru' };
  const D = new URL('../src/locales/', import.meta.url); let n = 0;
  for (const l of fs.readdirSync(D).filter((x) => !x.endsWith('.js'))) for (const f of fs.readdirSync(new URL(`${l}/`, D))) {
    const j = JSON.parse(fs.readFileSync(new URL(`${l}/${f}`, D), 'utf8'));
    for (const k in K) if (j[k]) { n++; assert.equal(safetyCategory({ desc: j[k] })?.id, K[k], `${l}: ${j[k]}`); }
  }
  assert.ok(n >= 60, String(n));
  for (const s of ['Rociadores de riego', 'Riego jardín rociadores', 'Gruppo di pressurizzazione acqua', 'Pressurizzazione idrica', 'Druckbelüftung Klärbecken', '喷淋塔水泵', '冷却塔喷淋泵', 'مرشات الحديقة', 'Exterior lighting', '办公室照明']) assert.equal(safetyCategory({ desc: s }), null, s);
  for (const [s, id] of [['Rociadores', 'yangin-pompasi'], ['Gruppo di pressurizzazione antincendio', 'yangin-pompasi'], ['Pressurizzazione vano scala', 'duman-kontrol'], ['Druckbelüftung Treppenhaus', 'duman-kontrol'], ['喷淋泵', 'yangin-pompasi']]) assert.equal(safetyCategory({ desc: s })?.id, id, s);
});

test('birden çok güvenlik servisini besleyen pano en ağır süre kuralına uyar', () => {
  const T = { name: 'G', parent: 'A', circuits: [{ no: '1', desc: 'Acil aydınlatma' }, { no: '2', desc: 'Yangın alarm santrali' }] }, L = [{ name: 'A', circuits: [] }, T], R = defaultFireRule();
  assert.equal(panelSafety(T, R, L).id, 'diger');
  R.cats['acil-aydinlatma'].minMinutes = 60; R.cats['yangin-alarm'].minMinutes = 120; assert.equal(panelSafety(T, R, L).id, 'yangin-alarm');
  R.cats['yangin-alarm'].required = false; assert.equal(panelSafety(T, R, L).id, 'acil-aydinlatma');
  T.circuits[1].safety = 'yok'; assert.equal(panelSafety(T, R, L), null, 'elle "güvenlik değil" denen devre panoyu karışık yapar');
});

test('jeneratör listesinde olmayan pano yükleri adıyla bilinir', () => {
  const P = ev([pano('A', [c('1', 10)])]), G = genLoadsFromPanels(P.list); assert.deepEqual(genNewLoads(G, P.list), []);
  P.list[0].circuits.push(c('2', 7.5, { kind: 'motor', desc: 'Pompa' }), c('3', 0, { desc: 'Yedek' })); P.list.push(pano('B', [c('1', 5)]));
  const Y = genNewLoads(G, P.list); assert.equal(Y.length, 2); assert.equal(Y[0], 'A/2 Pompa'); assert.match(Y[1], /^B diğer/);
  assert.deepEqual(genNewLoads(G.map(({ ref, ...l }) => l), P.list), [], 'başvurusuz eski liste');
});
