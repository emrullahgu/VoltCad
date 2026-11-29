// Elektrik bağlantı grafiği (src/netgraph.js): çok panolu proje fikstürü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { computeProject, riserEntities } from '../src/panel.js';
import { fixture, panel } from './netgraph-fixtures.js';
import {
  panelTopology, buildNetGraph, energized, downstream, upstreamPath, breakerOf, impact, simulateOpen, connectedLoad,
  resolveTarget, nodeOfEntity, breakerList, impactCsv, splitCircuitKey, issueCounts, loadTotals, SRC, TR,
} from '../src/netgraph.js';

const PRIZ = 'VC_PRIZ_TOPRAKLI';
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('pano topolojisi: computeProject / riserEntities kurallarıyla aynı', () => {
  const { list } = fixture();
  const T = panelTopology(list);
  for (const p of list) assert.deepEqual(T.kids(p), list.filter((c) => c !== p && c.parent === p.name));
  assert.deepEqual(T.roots.map((p) => p.name), ['ADP', 'TP-X']);
  assert.deepEqual(T.missingParent.map((p) => p.name), ['TP-X']);
  assert.deepEqual(T.cycles.map((c) => [...c].sort()), [['LA', 'LB']]);
  assert.deepEqual(T.order.map((p) => p.name), ['ADP', 'TP-X', 'TP-1', 'TP-2']);
  assert.ok(!T.reachable.has('LA'));
  // kendi kendini besleyen pano döngüdür
  const self = panel('S', 'S', []);
  assert.deepEqual(panelTopology([self]).cycles, [['S']]);
  // yinelenen ad: sonraki geçerli (computeProject Map davranışı)
  const a = panel('D', null, []), b = panel('D', null, []);
  const T2 = panelTopology([a, b]);
  assert.equal(T2.byName.get('D'), b);
  assert.deepEqual(T2.duplicates, ['D']);
});

test('computeProject çıktısı netgraph topolojisiyle değişmedi (döngü hatası korunur)', () => {
  const { list } = fixture();
  const ok = list.filter((p) => !['LA', 'LB'].includes(p.name));
  const r = computeProject(ok);
  const vADP = r.get('ADP').rows.filter((x) => x.virtual).map((x) => x.no);
  assert.deepEqual(vADP, ['→TP-1']);
  assert.deepEqual(r.get('TP-1').rows.filter((x) => x.virtual).map((x) => x.no), ['→TP-2']);
  assert.ok(near(r.get('ADP').rows.find((x) => x.virtual).P, +r.get('TP-1').Pt.toFixed(3)));
  assert.throws(() => computeProject(list), /döngü/);
  const doc = new CadDocument();
  const { entities } = riserEntities(doc, ok, [0, 0], 1);
  assert.ok(entities.some((e) => e.text === 'TP-X') && entities.some((e) => e.text === 'TP-2'));
});

test('grafik: besleme zinciri, sürücü öncelikleri, devre üyelikleri', () => {
  const { doc, id, ent, project } = fixture();
  const G = buildNetGraph(doc, project);
  assert.ok(G.nodes.has(SRC) && G.nodes.has(TR));
  assert.equal(G.nodes.get(TR).parent, SRC);
  assert.equal(G.nodes.get('M:ADP').parent, TR);
  assert.equal(G.nodes.get('B:ADP/→TP-1').parent, 'P:ADP');
  assert.equal(G.nodes.get('M:TP-1').parent, 'B:ADP/→TP-1');
  // UID anahtarlı yük düğümü
  const k = nodeOfEntity(G, id.s1);
  assert.equal(k, `L:${ent('s1').uid}`);
  assert.equal(G.byUid.get(ent('s1').uid), k);
  // kaynaktan yük: elements_on_path
  const path = upstreamPath(G, nodeOfEntity(G, id.t1));
  assert.deepEqual([...path], [SRC, TR, 'M:ADP', 'P:ADP', 'B:ADP/→TP-1', 'M:TP-1', 'P:TP-1', 'B:TP-1/→TP-2', 'M:TP-2', 'P:TP-2', 'B:TP-2/1', 'C:TP-2/1', nodeOfEntity(G, id.t1)]);
  assert.equal(path.connected, true);
  // dizi ekleme: 2 adet × 200 W
  const t1 = G.nodes.get(nodeOfEntity(G, id.t1));
  assert.equal(t1.n, 2); assert.equal(t1.W, 400);
  // etiket yazısıyla ilişkilenen güzergâh TP-2/1'e bağlı
  assert.equal(G.nodes.get(nodeOfEntity(G, id.r21)).parent, 'C:TP-2/1');
  // özniteliksiz priz güzergâhtan TP-1/2'ye çıkarıldı (QElectroTech potansiyel yayılımı)
  const q3 = G.nodes.get(nodeOfEntity(G, id.q3));
  assert.equal(q3.parent, 'C:TP-1/2'); assert.ok(q3.inferred);
  // pano ucu bara: TP-1/1 ve TP-1/2 güzergâhları aynı noktadan çıksa da ayrı netler
  const n11 = G.nets.find((n) => n.circuit === 'TP-1/2');
  assert.ok(n11 && !n11.conflict && n11.panel === 'TP-1');
  assert.equal(n11.driver.kind, 'panel'); // pano barası (2) > devre (1)
  // devre güçleri: çizim ΣGUC, yoksa cetvel
  assert.ok(near(G.nodes.get('C:TP-1/1').kW, 0.3));
  assert.ok(near(G.nodes.get('C:TP-1/2').kWDrawing, 0.6));
  assert.ok(near(G.nodes.get('C:ADP/1').kW, 2));
  assert.equal(G.nodes.get('C:ADP/1').kWDrawing, null);
});

test('bulgular: döngü, eksik üst pano, eksik pano, sahipsiz, çakışma, cetvelde olmayan, yüksüz devre', () => {
  const { doc, id, project } = fixture();
  const G = buildNetGraph(doc, project);
  const kinds = new Set(G.issues.map((i) => i.kind));
  for (const k of ['loop', 'missingParent', 'missingPanel', 'orphan', 'inferred', 'notInPanel', 'driverConflict', 'panelOnly', 'emptyCircuit', 'unknownPanelSymbol', 'untaggedRoute', 'unsupplied']) assert.ok(kinds.has(k), k);
  const conf = G.issues.find((i) => i.kind === 'driverConflict');
  assert.deepEqual(conf.keys, ['C:TP-1/1', 'C:TP-2/1']);
  assert.ok(conf.refs.some((r) => r.id === id.conflictSym) && conf.refs.some((r) => r.id === id.conflictRoute));
  // enerjisiz yükler: TP-X (üst pano yok), YOKPANO, sahipsiz
  const un = G.issues.find((i) => i.kind === 'unsupplied');
  const ids = new Set(un.refs.map((r) => r.id));
  assert.deepEqual([id.tx, id.ghost, id.orphan].map((x) => ids.has(x)), [true, true, true]);
  assert.equal(ids.size, 3);
  assert.equal(G.nodes.get(nodeOfEntity(G, id.tx)).supplied, false);
  assert.equal(G.nodes.get(nodeOfEntity(G, id.s1)).supplied, true);
  // döngüdeki pano kaynaktan erişilemez
  assert.equal(G.nodes.get('P:LA').supplied, false);
  assert.equal(upstreamPath(G, 'C:LA/1').connected, false);
  // hatalar önce sıralanır
  assert.equal(G.issues[0].severity, 'error');
  const c = issueCounts(G);
  assert.ok(c.error >= 4 && c.warning >= 4 && c.info >= 1);
  // eksik üst pano kök sayılırsa enerjili olur
  const G2 = buildNetGraph(doc, project, { missingParentAsRoot: true });
  assert.equal(G2.nodes.get(nodeOfEntity(G2, id.tx)).supplied, true);
});

test('etki: tali pano besleme şalteri açılırsa TP-1 ve TP-2 yükleri', () => {
  const { doc, id, project } = fixture();
  const G = buildNetGraph(doc, project);
  const r = impact(G, 'B:ADP/→TP-1');
  assert.equal(r.breaker, 'B:ADP/→TP-1');
  // TP-1/1 0,3 + TP-1/2 0,6 (+ özniteliksiz priz 0 W) + TP-2/1 (2×200 + 100) 0,5 + TP-2/9 0,5 = 1,9 kW
  assert.ok(near(r.affected.kW, 1.9), String(r.affected.kW));
  assert.deepEqual(r.affected.circuits.map((c) => c.ck), ['TP-1/1', 'TP-1/2', 'TP-2/1', 'TP-2/9']);
  assert.deepEqual(r.affected.panels, ['TP-1', 'TP-2']);
  assert.equal(r.affected.n, 3 + 3 + 3 + 1);
  assert.deepEqual(r.affected.sheets, ['Model']);
  assert.ok(r.affected.refs.some((x) => x.id === id.r12) && r.affected.refs.some((x) => x.id === id.pTP2));
  // pano seçilirse ana şalteri; yük seçilirse devre şalteri
  assert.equal(breakerOf(G, 'P:TP-2'), 'M:TP-2');
  assert.equal(breakerOf(G, nodeOfEntity(G, id.s2)), 'B:TP-1/1');
  const rl = impact(G, nodeOfEntity(G, id.s2));
  assert.ok(near(rl.affected.kW, 0.3)); assert.equal(rl.affected.n, 3);
  // trafo: tüm bağlı yükler (ADP/1 cetvel 2 kW dahil)
  const rt = impact(G, TR);
  assert.ok(near(rt.affected.kW, 2 + 1.9), String(rt.affected.kW));
  // zaten enerjisiz olan hedef
  const rx = impact(G, 'C:TP-X/1');
  assert.ok(rx.alreadyOff); assert.equal(rx.affected.n, 0);
  // üstte açık şalter varken etkisi yok
  const ro = impact(G, 'B:TP-2/1', { open: ['M:TP-1'] });
  assert.ok(ro.alreadyOff); assert.equal(ro.affected.loads.length, 0);
});

test('şalteri aç simülasyonu ve bağlı yük', () => {
  const { doc, id, project } = fixture();
  const G = buildNetGraph(doc, project);
  const s = simulateOpen(G, ['B:TP-1/1']);
  assert.equal(s.deenergized.n, 3); assert.ok(near(s.deenergized.kW, 0.3));
  assert.ok(!s.live.has(nodeOfEntity(G, id.s1)));
  assert.ok(s.live.has('B:TP-1/1')); // şalterin girişi enerjili
  // iki şalter: TP-2 ana + TP-1/2
  const s2 = simulateOpen(G, ['M:TP-2', 'B:TP-1/2']);
  assert.ok(near(s2.deenergized.kW, 0.6 + 0.5 + 0.5));
  // temel durumda zaten enerjisiz olanlar ayrı
  assert.ok(s2.baseline.loads.some((l) => l.key === nodeOfEntity(G, id.orphan)));
  const live = energized(G, ['M:TP-2']);
  assert.ok(!live.has('P:TP-2') && live.has('M:TP-2') && live.has('P:TP-1'));
  // bağlı yük: TP-1 barasından aşağısı; TP-2 açıkken hariç
  assert.ok(near(connectedLoad(G, 'P:TP-1').kW, 1.9));
  assert.ok(near(connectedLoad(G, 'P:TP-1', { open: ['M:TP-2'] }).kW, 0.9));
  assert.ok(downstream(G, 'P:TP-2').includes('C:TP-2/9'));
});

test('hedef çözümleme, şalter listesi, CSV', () => {
  const { doc, project } = fixture();
  const G = buildNetGraph(doc, project);
  assert.equal(resolveTarget(G, 'TP-1'), 'P:TP-1');
  assert.equal(resolveTarget(G, 'tp-1/1'), 'C:TP-1/1');
  assert.equal(resolveTarget(G, 'ADP/>TP-1'), 'B:ADP/→TP-1');
  assert.equal(resolveTarget(G, 'ADP/→TP-1'), 'B:ADP/→TP-1');
  assert.equal(resolveTarget(G, 'trafo'), TR);
  assert.equal(resolveTarget(G, 'kaynak'), SRC);
  assert.equal(resolveTarget(G, 'YOK/1'), null);
  const bl = breakerList(G).map((b) => b.key);
  assert.equal(bl[0], TR);
  assert.ok(bl.indexOf('M:ADP') < bl.indexOf('B:ADP/1') && bl.indexOf('B:ADP/1') < bl.indexOf('B:ADP/→TP-1') && bl.indexOf('B:ADP/→TP-1') < bl.indexOf('M:TP-1'));
  for (const k of ['M:TP-X', 'M:LA', 'M:LB', 'B:YOKPANO/1']) assert.ok(bl.includes(k), k);
  assert.equal(new Set(bl).size, bl.length);
  // tek geçişli toplam connectedLoad ile aynı
  const T = loadTotals(G);
  for (const k of bl) { const c = connectedLoad(G, k); assert.ok(near(T.get(k).kW, c.kW) && T.get(k).n === c.n, k); }
  const r = impact(G, 'P:TP-2');
  const csv = impactCsv(G, { title: 'Etki: TP-2', summary: r.affected, path: r.path });
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('"DEVRELER"') && csv.includes('"TP-2";"9"') && csv.includes('"YÜKLER"'));
  assert.ok(csv.includes('Kaynak (şebeke) → Trafo 630 kVA'));
});

test('anahtar ayırma ve tolerans: pano adında "/" olabilir, köşe yakınlığı', () => {
  assert.deepEqual(splitCircuitKey('A/B/3', new Set(['A/B'])), { pano: 'A/B', devre: '3' });
  assert.deepEqual(splitCircuitKey('TP-1/3'), { pano: 'TP-1', devre: '3' });
  assert.equal(splitCircuitKey('TP-1'), null);
  // boş çizim + yalnız proje: tüm cetvel devreleri, çizim olmadan
  const doc = new CadDocument();
  const G = buildNetGraph(doc, { list: [panel('ANA', null, [['1', 1.5]])] });
  assert.ok(!G.nodes.has(TR));
  assert.equal(G.nodes.get('M:ANA').parent, SRC);
  assert.ok(near(impact(G, 'P:ANA').affected.kW, 1.5));
  assert.deepEqual(buildNetGraph(doc, null).issues, []);
});

test('pafta nesneleri: pafta adı ve kimliği ile', () => {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, PRIZ); ensureAttdefs(doc, PRIZ);
  const e = { type: 'INSERT', layer: '0', name: PRIZ, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0, uid: 'pafta1sembol' };
  setAttr(doc, e, 'PANO', 'ANA'); setAttr(doc, e, 'DEVRE', '1'); setAttr(doc, e, 'GUC', '250');
  doc.layouts = [{ name: 'Pafta-1', tab: 1, entities: [e], viewports: [] }];
  const G = buildNetGraph(doc, { list: [panel('ANA', null, [['1', 0.25]])] });
  const k = G.byUid.get('pafta1sembol');
  assert.ok(k && G.nodes.get(k).sheet === 'Pafta-1');
  const r = impact(G, 'P:ANA');
  assert.deepEqual(r.affected.sheets, ['Pafta-1']);
  assert.ok(near(r.affected.kW, 0.25));
});

test('güzergâh etiketi eşlemesi electrical.js circuitOfRoute ile aynı (ızgaralı arama)', async () => {
  const { circuitOfRoute, LINYE_LAYER } = await import('../src/electrical.js');
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const doc = new CadDocument();
  doc.addLayer(LINYE_LAYER, '#ff5050');
  const ents = [];
  for (let i = 0; i < 60; i++) {
    const x = rnd() * 5000, y = rnd() * 5000;
    ents.push({ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, vertices: [{ x, y }, { x: x + rnd() * 800, y }, { x: x + 800, y: y + rnd() * 600 }] });
  }
  for (let i = 0; i < 80; i++) {
    const x = rnd() * 5800, y = rnd() * 5600, h = 20 + rnd() * 120;
    ents.push({ type: 'TEXT', layer: LINYE_LAYER, text: `P${i % 4}/${i}  NYM`, startPoint: { x, y }, endPoint: { x, y }, textHeight: h, halign: i % 2, valign: 0 });
  }
  const ids = doc.addEntities('rastgele', ents);
  const G = buildNetGraph(doc, { list: [] });
  let tagged = 0;
  for (const id of ids.slice(0, 60)) {
    const exp = circuitOfRoute(doc, doc.items.get(id).e);
    assert.equal(G.nodes.get(nodeOfEntity(G, id)).tag, exp, `güzergâh ${id}`);
    if (exp) tagged++;
  }
  assert.ok(tagged > 5 && tagged < 60, String(tagged));
});
