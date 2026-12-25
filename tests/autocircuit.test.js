import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock, ensureDynamicSymbol } from '../src/symbols.js';
import { ensureAttdefs, setAttr, getAttr, collectCircuits, routeLengths, syncPanel, LINYE_LAYER } from '../src/electrical.js';
import { examplePanel } from '../src/panel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ezdxfPython, tmpDir } from './_env.js';
import {
  routeDist, loadItems, planCircuits, circuitNumbers, parseCircuitNo, usedNumbers, suggestStartNo, routeIndex, routeEntities,
  autoCircuitChanges, balanceNewPhases, panelDiff, applyPanelDiff, auditInstallation, rowIssues, planCat, circuitDefaults, applyCircuitKinds,
} from '../src/autocircuit.js';

let nid = 5e8;
const newId = () => ++nid;
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, ...extra });
const PRIZ = 'VC_PRIZ_TOPRAKLI', LAMBA = 'VC_SPOT';
function mkDoc() {
  const doc = new CadDocument();
  for (const n of [PRIZ, LAMBA, 'VC_TALI_PANO']) ensureSymbolBlock(doc, n);
  return doc;
}
const item = (id, x, y, cat = 'priz', W = 300, n = 1) => ({ id, cat, key: cat, label: cat, pt: [x, y], n, unitW: W / n, W });

test('güzergâh uzaklığı: dik açılı |dx|+|dy|, doğrudan √(dx²+dy²)', () => {
  assert.equal(routeDist([0, 0], [3, 4], true), 7);
  assert.equal(routeDist([0, 0], [3, 4], false), 5);
});

test('gruplama: panodan en yakın komşu zinciri, sembol sınırı (elle doğrulanan örnek)', () => {
  // pano (0,0); prizler x = 1, 2, 3, 10, 11; en fazla 2 sembol
  // 1. devre: 1 → 2 (3 sığmaz)  2. devre panodan: 3 → 10  3. devre: 11
  const items = [item('a', 1, 0), item('b', 2, 0), item('c', 3, 0), item('d', 10, 0), item('e', 11, 0)];
  const plan = planCircuits(items, [0, 0], { limits: { priz: { maxCount: 2 } } });
  assert.deepEqual(plan.map((c) => c.ids), [['a', 'b'], ['c', 'd'], ['e']]);
  assert.deepEqual(plan.map((c) => c.W), [600, 600, 300]);
  assert.ok(plan.every((c) => c.over === null));
});

test('gruplama: güç sınırı ve tek başına sınırı aşan dizi ekleme', () => {
  // 300 W prizler, en fazla 700 W: 300+300 = 600 ≤ 700, 900 > 700 → devre başına 2
  const items = [item('a', 1, 0), item('b', 2, 0), item('c', 3, 0), item('d', 4, 0)];
  const plan = planCircuits(items, [0, 0], { limits: { priz: { maxW: 700 } } });
  assert.deepEqual(plan.map((c) => c.ids), [['a', 'b'], ['c', 'd']]);
  // 3'lü dizi ekleme (n = 3), en fazla 2 sembol → kendi devresinde, işaretli
  const arr = [item('x', 1, 0, 'priz', 900, 3), item('y', 2, 0)];
  const p2 = planCircuits(arr, [0, 0], { limits: { priz: { maxCount: 2 } } });
  assert.deepEqual(p2.map((c) => c.ids), [['x'], ['y']]);
  assert.deepEqual(p2[0].over, { count: true, W: false });
  assert.equal(p2[1].over, null);
});

test('gruplama: dik açılı ve doğrudan ölçü farklı sırayı seçer', () => {
  // A(3,3): |dx|+|dy| = 6, √ = 4,24 ; B(5,0): 5 ve 5
  const items = [item('A', 3, 3), item('B', 5, 0)];
  const lim = { limits: { priz: { maxCount: 1 } } };
  assert.deepEqual(planCircuits(items, [0, 0], { ...lim, ortho: true }).map((c) => c.ids[0]), ['B', 'A']);
  assert.deepEqual(planCircuits(items, [0, 0], { ...lim, ortho: false }).map((c) => c.ids[0]), ['A', 'B']);
});

test('gruplama: kategoriler karışmaz, sınırlar aşılmaz, sonuç girdi sırasından bağımsız', () => {
  const items = [];
  let k = 0;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) items.push(item(`s${k++}`, i * 3, j * 2, (i + j) % 2 ? 'priz' : 'aydinlatma', (i + j) % 2 ? 300 : 40));
  const opt = { limits: { priz: { maxCount: 7, maxW: 1800 }, aydinlatma: { maxCount: 9, maxW: 300 } } };
  const plan = planCircuits(items, [-5, 4], opt);
  assert.equal(plan.reduce((s, c) => s + c.ids.length, 0), items.length);
  assert.equal(new Set(plan.flatMap((c) => c.ids)).size, items.length);
  for (const c of plan) {
    assert.ok(c.items.every((i) => i.cat === c.cat), 'tek kategori');
    const L = opt.limits[c.cat];
    assert.ok(c.n <= L.maxCount && c.W <= L.maxW, `${c.cat} sınırı`);
  }
  // varsayılan sıra: önce aydınlatma devreleri
  const firstPriz = plan.findIndex((c) => c.cat === 'priz');
  assert.ok(plan.slice(0, firstPriz).every((c) => c.cat === 'aydinlatma') && plan.slice(firstPriz).every((c) => c.cat === 'priz'));
  // önce priz
  assert.equal(planCircuits(items, [-5, 4], { ...opt, catOrder: ['priz', 'aydinlatma'] })[0].cat, 'priz');
  // karıştırılmış girdi → aynı plan
  const shuffled = [...items].sort((a, b) => ((a.pt[0] * 7 + a.pt[1] * 13) % 11) - ((b.pt[0] * 7 + b.pt[1] * 13) % 11));
  assert.deepEqual(planCircuits(shuffled, [-5, 4], opt).map((c) => c.ids), plan.map((c) => c.ids));
});

test('trifaze priz: tek fazlı prizlerle karışmaz, cetvele 3F ve 5 damarlı kablo adıyla eklenir', () => {
  const doc = mkDoc();
  ensureSymbolBlock(doc, 'VC_PRIZ_TRIFAZE'); ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  const ids = doc.addEntities('x', [ins(PRIZ, 1000, 0), ins('VC_PRIZ_TRIFAZE', 1500, 0), ins(PRIZ, 2000, 0), ins('VC_DIN_PRIZ', 2500, 0, { _state: 'Trifaze' }), ins('VC_DIN_PRIZ', 3000, 0)]);
  assert.deepEqual(ids.map((id) => planCat(doc.items.get(id).e)), ['priz', 'priz3f', 'priz', 'priz3f', 'priz']);
  const { items } = loadItems(doc, ids, { [PRIZ]: 300, VC_PRIZ_TRIFAZE: 3000, 'VC_DIN_PRIZ|Trifaze': 3000, 'VC_DIN_PRIZ|Topraklı': 300 });
  const plan = planCircuits(items, [0, 0], { limits: { priz: { maxCount: 10 }, priz3f: { maxCount: 10 } } });
  assert.deepEqual(plan.map((c) => [c.cat, c.ids.length, c.W]), [['priz', 3, 900], ['priz3f', 2, 6000]]);
  assert.deepEqual(circuitDefaults('priz3f'), { kind: 'priz', cos: 0.9, cable: 'NYM 5x2,5', S: 2.5, rcd: true, rcdIdn: 30, rcdType: 'A', phase: '3F' });
  plan.forEach((c, i) => { c.no = String(i + 1); });
  const out = autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 });
  assert.deepEqual(out.routes.map((r) => r.cable), ['NYM 3x2,5', 'NYM 5x2,5']);
  doc.commit('a', out.changes);
  const pn = examplePanel(); pn.name = 'TP-1'; pn.circuits = [];
  const r = syncPanel(pn, doc, 0.001);
  applyCircuitKinds(pn, plan, r.added);
  assert.deepEqual(pn.circuits.map((c) => [c.no, c.phase, c.cable, c.P]), [['1', 'L1', 'NYM 3x2,5', 0.9], ['2', '3F', 'NYM 5x2,5', 6]]);
});

test('devre numaraları: dolu numaralar atlanır, önek ve sıfır dolgusu korunur', () => {
  assert.deepEqual(circuitNumbers('5', 3, (n) => n === '6'), ['5', '7', '8']);
  assert.deepEqual(circuitNumbers('L08', 3), ['L08', 'L09', 'L10']);
  assert.deepEqual(parseCircuitNo('A-3'), { prefix: 'A-', n: 3, width: 1 });
  assert.equal(parseCircuitNo('abc'), null);
  assert.throws(() => circuitNumbers('abc', 1), /sayıyla bitmelidir/);
});

test('loadItems: dizi eklemede adet × güç; gücü girilmeyen tür eksik listelenir', () => {
  const doc = mkDoc();
  const [a, b, c] = doc.addEntities('x', [ins(PRIZ, 0, 0, { columnCount: 2, rowCount: 2 }), ins(LAMBA, 100, 0), { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }]);
  const r = loadItems(doc, [a, b, c], { [PRIZ]: 250 });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].n, 4); assert.equal(r.items[0].W, 1000); assert.equal(r.items[0].unitW, 250);
  assert.deepEqual(r.missing.map((m) => m.key), [LAMBA]);
  // blok tanımı olmayan sembole öznitelik yazılamaz: açık hata
  const [x] = doc.addEntities('y', [ins('VC_DIN_PRIZ', 0, 0)]);
  const it = loadItems(doc, [x], { 'VC_DIN_PRIZ|Topraklı': 300 }).items;
  assert.throws(() => autoCircuitChanges(doc, [{ cat: 'priz', items: it, ids: [x], n: 1, W: 300, no: '1' }], { pano: 'TP-1', start: [0, 0], newId }), /blok tanımı bulunamadı/);
});

function sampleDoc() {
  const doc = mkDoc();
  // pano (0,0) PANO=TP-1; 4 priz y=0 hattında, 3 spot y=3000 hattında
  const pano = ins('VC_TALI_PANO', 0, 0, { layer: 'E-PANO' });
  ensureAttdefs(doc, 'VC_TALI_PANO'); setAttr(doc, pano, 'PANO', 'TP-1');
  const ids = doc.addEntities('semboller', [pano,
    ins(PRIZ, 1000, 0), ins(PRIZ, 2000, 0), ins(PRIZ, 3000, 0), ins(PRIZ, 4000, 0),
    ins(LAMBA, 1000, 3000, { layer: 'E-AYDINLATMA' }), ins(LAMBA, 2000, 3000, { layer: 'E-AYDINLATMA' }), ins(LAMBA, 3000, 3000, { layer: 'E-AYDINLATMA' })]);
  return { doc, panoId: ids[0], prizIds: ids.slice(1, 5), lambaIds: ids.slice(5) };
}
const POWER = { [PRIZ]: 300, [LAMBA]: 40 };
const LIMITS = { priz: { maxCount: 2 }, aydinlatma: { maxW: 200 } };

test('çizime uygulama: öznitelikler, güzergâh + etiket (DEVRE biçimi), cetvel, tek adımda geri alma', () => {
  const { doc, prizIds, lambaIds } = sampleDoc();
  const ids = [...prizIds, ...lambaIds];
  const { items } = loadItems(doc, ids, POWER);
  const plan = planCircuits(items, [0, 0], { limits: LIMITS });
  // aydınlatma: 3 × 40 = 120 W ≤ 200 → tek devre; priz: 2'şerli iki devre
  assert.deepEqual(plan.map((c) => [c.cat, c.n, c.W]), [['aydinlatma', 3, 120], ['priz', 2, 600], ['priz', 2, 600]]);
  const pn = examplePanel(); pn.name = 'TP-1'; // örnek panoda 1–4 numaralı devreler var
  const u = usedNumbers(doc, pn, 'TP-1', new Set(ids));
  assert.deepEqual([...u.soft], ['1', '2', '3', '4']); assert.equal(u.hard.size, 0);
  assert.equal(suggestStartNo(doc, pn, 'TP-1'), '5');
  const nos = circuitNumbers('5', plan.length, (n) => u.hard.has(n) || u.soft.has(n));
  plan.forEach((c, i) => { c.no = nos[i]; });
  const undo0 = doc.undoStack.length;
  const out = autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 });
  doc.commit('AUTODEVRE', out.changes);
  assert.equal(doc.undoStack.length, undo0 + 1, 'tek geri alma adımı');
  // öznitelikler
  const e = (id) => doc.items.get(id).e;
  assert.deepEqual(prizIds.map((id) => getAttr(e(id), 'DEVRE')), ['6', '6', '7', '7']);
  assert.deepEqual(lambaIds.map((id) => getAttr(e(id), 'DEVRE')), ['5', '5', '5']);
  assert.equal(getAttr(e(prizIds[0]), 'PANO'), 'TP-1'); assert.equal(getAttr(e(lambaIds[0]), 'GUC'), '40');
  // güzergâhlar: TP-1/6 (0,0)→(2000,0) = 2000; TP-1/7 (0,0)→(4000,0) = 4000 (3000 ara noktası korunur)
  // TP-1/5: (0,0)→(1000,0)→(1000,3000)→(3000,3000) = 1000 + 3000 + 2000 = 6000
  const R = routeLengths(doc);
  assert.equal(R.get('TP-1/6'), 2000); assert.equal(R.get('TP-1/7'), 4000); assert.equal(R.get('TP-1/5'), 6000);
  assert.deepEqual(out.routes.map((r) => [r.key, r.length, r.cable]), [['TP-1/5', 6000, 'NYM 3x1,5'], ['TP-1/6', 2000, 'NYM 3x2,5'], ['TP-1/7', 4000, 'NYM 3x2,5']]);
  const labels = [...doc.items.values()].filter((it) => it.e.type === 'TEXT' && it.e.layer === LINYE_LAYER).map((it) => it.e);
  assert.deepEqual(labels.map((t) => t.text).sort(), ['TP-1/5  NYM 3x1,5', 'TP-1/6  NYM 3x2,5', 'TP-1/7  NYM 3x2,5']);
  const l6 = labels.find((t) => t._circuitLabel === 'TP-1/6');
  assert.deepEqual([l6.startPoint.x, l6.startPoint.y, l6.rotation, l6.halign], [500, 40, 0, 1]); // eşit parçalarda ilk en uzun parçanın ortası, 0,4·h yukarı
  // TP-1/7'nin en uzun parçası (0→3000) ortası TP-1/6 etiketine biner (17 karakter × 0,8 × 100 = 1360 genişlik, 0,5·h boşluk):
  // ¼ konumu (750) da biner, ¾ konumu (2250) boştur
  const l7 = labels.find((t) => t._circuitLabel === 'TP-1/7');
  assert.deepEqual([l7.startPoint.x, l7.startPoint.y], [2250, 40]);
  // cetvele aktarım (mm çizim: 0,001 m/birim)
  const r = syncPanel(pn, doc, 0.001);
  assert.deepEqual([...r.added].sort(), ['5', '6', '7']);
  const row = (no) => pn.circuits.find((c) => c.no === no);
  assert.equal(row('5').P, 0.12); assert.equal(row('5').L, 6); assert.equal(row('5').S, 1.5);
  assert.equal(row('6').P, 0.6); assert.equal(row('6').L, 2); assert.equal(row('6').rcd, true);
  // geri al: semboller atanmamış, güzergâhlar silinmiş
  doc.undo();
  assert.ok(prizIds.every((id) => !getAttr(e(id), 'DEVRE')));
  assert.equal(routeLengths(doc).size, 0);
  assert.equal(collectCircuits(doc).circuits.size, 0);
  doc.redo();
  assert.equal(collectCircuits(doc).circuits.size, 3);
});

test('yeniden dağıtma: eski devrenin güzergâhı kalanlarla yeniden çizilir, boşalan devrenin güzergâhı silinir', () => {
  const { doc, prizIds } = sampleDoc();
  // önce 4 priz TP-1/1, güzergâhı (0,0)→(4000,0)
  const { items } = loadItems(doc, prizIds, POWER);
  const p0 = [{ cat: 'priz', items, ids: items.map((i) => i.id), n: 4, W: 1200, no: '1' }];
  doc.commit('ilk', autoCircuitChanges(doc, p0, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 }).changes);
  assert.equal(routeLengths(doc).get('TP-1/1'), 4000);
  // son iki prizi yeniden dağıt → TP-1/8; TP-1/1 kalan iki prizle (0,0)→(2000,0)
  const sub = loadItems(doc, prizIds.slice(2), POWER).items;
  const u = usedNumbers(doc, null, 'TP-1', new Set(sub.map((i) => i.id)));
  assert.deepEqual([...u.hard], ['1'], 'çizimde kalan sembolü olan devre numarası kullanılamaz');
  const p1 = planCircuits(sub, [0, 0], { limits: LIMITS }); p1[0].no = '8';
  const o1 = autoCircuitChanges(doc, p1, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 });
  assert.deepEqual(o1.redrawn, ['TP-1/1']); assert.deepEqual(o1.emptied, []);
  doc.commit('yeniden', o1.changes);
  let R = routeLengths(doc);
  assert.equal(R.get('TP-1/1'), 2000); assert.equal(R.get('TP-1/8'), 4000);
  // aynı devre numarası çizimde seçim dışı sembolle kullanılamaz
  const bad = planCircuits(sub, [0, 0], { limits: LIMITS }); bad[0].no = '1';
  assert.throws(() => autoCircuitChanges(doc, bad, { pano: 'TP-1', start: [0, 0], newId }), /dağıtılmayan semboller/);
  // TP-1/1'in tüm sembolleri taşınır → güzergâh ve etiketi silinir, boşalan devre bildirilir
  const rest = loadItems(doc, prizIds.slice(0, 2), POWER).items;
  const p2 = planCircuits(rest, [0, 0], { limits: LIMITS }); p2[0].no = '9';
  const o2 = autoCircuitChanges(doc, p2, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 });
  assert.deepEqual(o2.emptied, ['TP-1/1']);
  doc.commit('taşı', o2.changes);
  R = routeLengths(doc);
  assert.equal(R.has('TP-1/1'), false);
  assert.equal(routeIndex(doc).has('TP-1/1'), false, 'etiket de silindi');
});

test('etiket: DEVRE komutu biçimi (düşey parçada açı ve konum)', () => {
  const [poly, txt] = routeEntities('TP-2/4', [[0, 0], [0, 1000], [200, 1000]], { cable: 'NYM 3x2,5', textHeight: 50 });
  assert.equal(poly.layer, LINYE_LAYER); assert.equal(poly._circuit, 'TP-2/4'); assert.equal(poly.vertices.length, 3);
  assert.equal(txt.text, 'TP-2/4  NYM 3x2,5');
  assert.ok(Math.abs(txt.rotation - Math.PI / 2) < 1e-12);
  assert.ok(Math.abs(txt.startPoint.x + 20) < 1e-9 && Math.abs(txt.startPoint.y - 500) < 1e-9); // yazının üst yönü (−x) tarafında 0,4·h
  const [, down] = routeEntities('TP-2/5', [[0, 1000], [0, 0]], { textHeight: 50 });
  assert.ok(Math.abs(down.rotation - Math.PI / 2) < 1e-12, 'aşağı inen parçada da aşağıdan yukarı okunur');
  assert.deepEqual(routeEntities('X/1', [[5, 5]]), [], 'tek noktalı güzergâh çizilmez');
});

test('faz dağıtımı: yalnız yeni devreler, mevcut fazlar sabit', () => {
  const pn = examplePanel();
  pn.circuits = [
    { no: '1', phase: 'L1', P: 2 }, { no: '2', phase: '3F', P: 3 },
    { no: '5', phase: 'L1', P: 1 }, { no: '6', phase: 'L1', P: 0.8 }, { no: '7', phase: 'L1', P: 0.5 },
  ];
  balanceNewPhases(pn, ['5', '6', '7']);
  // yükler: L1 = 2 + 1, L2 = 1, L3 = 1 → 1 kW L2 (eşitlikte L2), 0,8 L3, 0,5 → L3 (1,8 < 2 < 3)
  assert.deepEqual(pn.circuits.map((c) => c.phase), ['L1', '3F', 'L2', 'L3', 'L3']);
});

test('cetvel farkı: geri al eklenenleri kaldırır, değişeni geri yükler, aradaki elle düzenlemeyi korur', () => {
  const before = { name: 'TP-1', circuits: [{ no: '1', P: 1, desc: 'A', cable: 'NYM 3x1,5' }] };
  const pn = structuredClone(before);
  pn.circuits[0].P = 1.5; pn.circuits.push({ no: '2', P: 0.6, desc: '2 priz' });
  const d = panelDiff(before, pn);
  assert.deepEqual(d.added.map((r) => r.no), ['2']);
  assert.deepEqual(d.changed, [{ no: '1', field: 'P', from: 1, to: 1.5 }]);
  pn.circuits[0].cable = 'NYM 3x2,5'; // kullanıcı düzenlemesi
  applyPanelDiff(pn, d, 'undo');
  assert.deepEqual(pn.circuits, [{ no: '1', P: 1, desc: 'A', cable: 'NYM 3x2,5' }]);
  applyPanelDiff(pn, d, 'redo');
  assert.deepEqual(pn.circuits.map((r) => [r.no, r.P]), [['1', 1.5], ['2', 0.6]]);
  pn.circuits[0].P = 9; // sonradan elle değişen alan geri almada ezilmez
  applyPanelDiff(pn, d, 'undo');
  assert.equal(pn.circuits[0].P, 9);
});

test('tesisat denetimi: atanmamış, projede olmayan pano, güzergâhsız devre, sahipsiz güzergâh, cetvel', () => {
  const { doc, prizIds, lambaIds } = sampleDoc();
  const e = (id) => doc.items.get(id).e;
  const assign = (id, pano, devre) => { const b = e(id), a = structuredClone(b); ensureAttdefs(doc, a.name); setAttr(doc, a, 'PANO', pano); setAttr(doc, a, 'DEVRE', devre); setAttr(doc, a, 'GUC', 300); doc.commit('a', [{ id, before: b, after: a }]); };
  assign(prizIds[0], 'TP-1', '1'); assign(prizIds[1], 'TP-1', '1');
  assign(prizIds[2], 'TP-9', '2');
  doc.addEntities('r', [
    { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: 'TP-1/1', vertices: [{ x: 0, y: 0 }, { x: 2000, y: 0 }] },
    { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: 'TP-1/3', vertices: [{ x: 0, y: 0 }, { x: 0, y: 500 }] },
    { type: 'TEXT', layer: LINYE_LAYER, _circuitLabel: 'TP-1/3', text: 'TP-1/3  NYM 3x2,5', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 50, rotation: 0 },
  ]);
  const pn = examplePanel(); pn.name = 'TP-1';
  pn.circuits = [
    { no: '1', desc: '2 priz', phase: 'L1', P: 0.6, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true, _autoDesc: '2 priz' },
    { no: '4', desc: 'Fırın', phase: 'L2', P: 5, cos: 0.95, L: 50, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 0, rcd: true },
    { no: '6', desc: '3 spot', phase: 'L3', P: 0.12, cos: 0.95, L: 5, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 0, rcd: false, _autoDesc: '3 spot' },
  ];
  const A = auditInstallation(doc, { list: [pn] });
  assert.deepEqual(A.unassigned.ids, [prizIds[3], ...lambaIds]);
  assert.deepEqual(A.unknownPanels.map((u) => [u.pano, u.loads, u.devre]), [['TP-9', 1, ['2']]]);
  assert.deepEqual(A.noRoute.map((c) => c.key), ['TP-9/2']);
  assert.deepEqual(A.orphanRoutes.map((o) => [o.key, o.routes, o.labels]), [['TP-1/3', 1, 1]]);
  assert.deepEqual(A.staleRows.map((s) => s.no), ['6']);
  // devre 4: 5 kW, 1,5 mm², 50 m → Ib = 5000/(230·0,95) = 22,9 A, In = 25 A > Iz′(1,5 mm²), %e > 3 ve
  // trafodan beslenen tesiste (examplePanel: supply 'trafo') kaynaktan Σ%e > 8
  const b4 = A.badRows.find((b) => b.no === '4');
  assert.ok(b4, 'uygunsuz devre bulundu');
  assert.deepEqual(b4.issues.map((i) => i.kind), ['Iz', 'e', 'cum']);
  assert.equal(A.badRows.some((b) => b.no === '1'), false);
  // besleme döngüsü hata olarak raporlanır
  const p2 = examplePanel(); p2.name = 'TP-2'; p2.parent = 'TP-1'; const p1 = structuredClone(pn); p1.parent = 'TP-2';
  assert.match(auditInstallation(doc, { list: [p1, p2] }).error, /döngüsü/);
});

test('cetvel uygunsuzlukları: Σ%e ve otomatik kesme metinleri', () => {
  const pn = { limit: 3, limitTotal: 4, U1: 230 };
  const row = { pct: 1, cum: 4.5, okIz: true, loop: { ok: false, Zs: 2.5, Ia: 100, Lmax: 40 } };
  const is = rowIssues(pn, row);
  assert.deepEqual(is.map((i) => i.kind), ['cum', 'loop']);
  assert.match(is[1].text, /2,5 Ω × 100 A = 250 V > U0 = 230 V/); // Zs·Ia = 2,5 · 100 = 250 V
});

test('DXF 2004: AUTODEVRE sonrası çizim ezdxf recover ile hatasız', () => {
  const { doc, prizIds, lambaIds } = sampleDoc();
  const { items } = loadItems(doc, [...prizIds, ...lambaIds], POWER);
  const plan = planCircuits(items, [0, 0], { limits: LIMITS });
  plan.forEach((c, i) => { c.no = String(i + 1); });
  doc.commit('AUTODEVRE', autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 }).changes);
  const dxf = writeDxf2004(doc);
  const EZPY = ezdxfPython(); const ez = !!EZPY;
  if (!ez) return;
  const dir = tmpDir('vc-autocircuit-');
  const f = path.join(dir, 'a.dxf');
  fs.writeFileSync(f, dxf);
  const py = `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
msp=d.modelspace()
print(json.dumps({"err":[x.message for x in a.errors],"att":sorted([{t.dxf.tag:t.dxf.text for t in e.attribs}.get("DEVRE","") for e in msp.query('INSERT')]),"pl":len(msp.query('LWPOLYLINE[layer=="E-LINYE"]')),"tx":sorted(t.dxf.text for t in msp.query('TEXT[layer=="E-LINYE"]'))}))`;
  const r = JSON.parse(execFileSync(EZPY, ['-c', py, f]).toString());
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(r.err, []);
  assert.deepEqual(r.att, ['', '1', '1', '1', '2', '2', '3', '3']); // pano sembolünde DEVRE yok
  assert.equal(r.pl, 3);
  assert.deepEqual(r.tx, ['TP-1/1  NYM 3x1,5', 'TP-1/2  NYM 3x2,5', 'TP-1/3  NYM 3x2,5']);
});

test('AUTODEVRE: yenilenen linye etiketi eski yazı boyunda kalır (keepHeight); yeni devre ve TEXTSIZE verilen durum verilen boyda', () => {
  const run = (keepHeight) => {
    const doc = mkDoc(), ids = [1000, 2000, 3000].map((x) => { doc.addEntities('p', [ins(PRIZ, x, 500)]); return doc.order.at(-1); });
    const mk = (l, no) => { const p = planCircuits(loadItems(doc, l, new Map([[PRIZ, 300]])).items, [0, 0], {}); p.forEach((c, i) => { c.no = String(no + i); }); return p; };
    doc.commit('ilk', autoCircuitChanges(doc, mk(ids, 1), { pano: 'TP-1', start: [0, 0], newId, textHeight: 60 }).changes);
    doc.commit('son', autoCircuitChanges(doc, mk([ids[2]], 2), { pano: 'TP-1', start: [0, 0], newId, textHeight: 125, keepHeight }).changes);
    return Object.fromEntries([...doc.items.values()].filter((i) => i.e._circuitLabel).map((i) => [i.e._circuitLabel, i.e.textHeight]));
  };
  assert.deepEqual(run(true), { 'TP-1/1': 60, 'TP-1/2': 125 });
  assert.deepEqual(run(false), { 'TP-1/1': 125, 'TP-1/2': 125 });
});
