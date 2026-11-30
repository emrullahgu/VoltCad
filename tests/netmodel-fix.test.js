// Ağ modeli inceleme düzeltmeleri (2c-4): kök pano devralma kuralı, şalter kaydı önceliği, kâğıt sekmesinde geri alma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel } from '../src/net/model.js';
import { topology, earthingCheck, analyze, suggestModes, NORMAL_MODE } from '../src/net/opmodes.js';
import { setHost } from '../src/ext-api.js';
import { commitNet } from '../src/ext/netmodel.js';
import { CadDocument } from '../src/document.js';
import { buildingProject, buildingNet, panel } from './netmodel-fixtures.js';

// tek ADP'li kurgusal bina: ADP (10 kW) → TP (3 kW)
const oneRoot = () => ({ list: [panel('ADP', null, [['1', 10, '3F']]), panel('TP', 'ADP', [['1', 3]])], source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 } });

test('tek kök pano + jeneratör: proje trafosu girişini korur, bina normal modda enerjili', () => {
  const M = buildNetModel({ project: oneRoot(), net: { system: 'TN-S', sources: [{ id: 'G1', kind: 'gen', bus: 'ADP', params: { Sr: 250 }, sw: {} }] } });
  assert.deepEqual(M.adj.get('TR'), ['I:TR/ADP']);
  assert.deepEqual(M.branches.get('I:TR/ADP').switches, ['M:ADP']);
  assert.deepEqual(M.branches.get('I:G1').switches, ['Q:G1']);
  assert.equal(M.switches.get('Q:G1').normal, 'open');
  const T = topology(M, NORMAL_MODE);
  assert.equal(T.kWOff, 0);
  assert.equal(T.kWOn, 13);
  const normal = suggestModes(M).find((m) => m.kind === 'normal');
  assert.notEqual(normal?.sw?.['M:ADP'], 'open');
  const E = earthingCheck(M);
  assert.equal(E.groups.length, 1, 'TR ve G1 aynı grupta');
  assert.ok(E.issues.some((i) => i.code === 'cepMissing'));
  assert.deepEqual(M.issues, []);
});

test('tek kök pano + ikinci asıl trafo: paralel giriş, CEP / 4P denetimi çalışır', () => {
  const M = buildNetModel({ project: oneRoot(), net: { system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', bus: 'ADP' }] } });
  assert.ok(M.branches.has('I:TR/ADP'));
  assert.deepEqual(M.branches.get('I:TR2').switches, ['Q:TR2']);
  const codes = analyze(M).issues.map((i) => i.code);
  assert.ok(codes.includes('cepMissing'), codes.join(','));
  assert.ok(codes.includes('polesUnknown'), codes.join(','));
});

test('açık devralma: sw.id = M:<kök> proje kaynağının girişini alır, bilgi bulgusu verilir', () => {
  const M = buildNetModel({ project: oneRoot(), net: { sources: [{ id: 'TR2', kind: 'mvtrafo', bus: 'ADP', sw: { id: 'M:ADP' } }] } });
  assert.deepEqual(M.branches.get('I:TR2').switches, ['M:ADP']);
  assert.deepEqual(M.adj.get('TR'), []);
  assert.deepEqual(M.issues.map((i) => i.code), ['projectSourceIdle']);
});

test('iki kök panolu bina: asıl kaynak devralır, yedek kaynak devralmaz (önceki davranış korunur)', () => {
  const M = buildNetModel({ project: buildingProject(), net: buildingNet() });
  assert.deepEqual(M.branches.get('I:TR2').switches, ['M:ADP-B']);
  assert.ok(M.branches.has('I:TR/ADP-A') && !M.branches.has('I:TR/ADP-B'));
  // ikinci asıl kaynak aynı kalan kök panoyu devralamaz (proje kaynağına pano kalmazdı)
  const net = buildingNet();
  net.sources.push({ id: 'TR3', kind: 'mvtrafo', bus: 'ADP-A', sw: { poles: 4 } });
  const M2 = buildNetModel({ project: buildingProject(), net });
  assert.deepEqual(M2.branches.get('I:TR3').switches, ['Q:TR3']);
  assert.ok(M2.branches.has('I:TR/ADP-A'));
  // yedek rollü kaynak tek başına kök panoyu devralmaz
  const n3 = buildingNet();
  n3.sources = [{ id: 'G1', kind: 'gen', bus: 'ADP-B', sw: { poles: 4 } }];
  const M3 = buildNetModel({ project: buildingProject(), net: n3 });
  assert.deepEqual(M3.branches.get('I:G1').switches, ['Q:G1']);
  assert.ok(M3.branches.has('I:TR/ADP-B'));
});

test('kaynağın kendi şalter kaydı N.switches eski ayarından önce gelir', () => {
  const net = buildingNet();
  net.switches['M:ADP-B'] = { poles: 3, normal: 'open' };
  net.sources[0].sw.poles = 4;
  const M = buildNetModel({ project: buildingProject(), net });
  const sw = M.switches.get('M:ADP-B');
  assert.equal(sw.poles, 4);
  assert.equal(sw.normal, 'closed');
  assert.ok(!earthingCheck(M).issues.some((i) => i.code === 'poles3' && i.ids.includes('M:ADP-B')));
  assert.ok(M.issues.some((i) => i.code === 'switchShadowed' && i.ids[0] === 'M:ADP-B'));
  // kayıtta boş kalan alan N.switches ile tamamlanır
  const n2 = buildingNet();
  n2.switches['M:ADP-B'] = { poles: 3 };
  n2.sources[0].sw.poles = null;
  assert.equal(buildNetModel({ project: buildingProject(), net: n2 }).switches.get('M:ADP-B').poles, 3);
});

test('commitNet: yerleşim sekmesinde geri alma adımı etkin (kâğıt) belgeye yazılır, veri model belgesinde kalır', () => {
  const model = new CadDocument(), paper = new CadDocument();
  setHost({ get doc() { return paper; }, get modelDoc() { return model; }, renderer: { request() {} }, toast() {}, project: () => buildingProject() });
  commitNet(buildingNet(), 'test');
  assert.equal(model.net.sources.length, 2);
  assert.equal(paper.undoStack.length, 1);
  assert.equal(model.undoStack.length, 0);
  paper.undo();
  assert.equal(model.net, null);
  paper.redo();
  assert.equal(model.net.sources.length, 2);
});
