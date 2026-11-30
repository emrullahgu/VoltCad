// Bağlantı grafiği inceleme düzeltmeleri (src/netgraph.js, src/ext/impact.js) — gerileme testleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, routePoints, circuitOfRoute, LINYE_LAYER } from '../src/electrical.js';
import { buildNetGraph, nodeOfEntity } from '../src/netgraph.js';
import { registry, setHost } from '../src/ext-api.js';
import { S } from '../src/ext/impact.js';
import { fixture, panel } from './netgraph-fixtures.js';

function mkDoc(names = []) {
  const doc = new CadDocument();
  for (const n of names) { ensureSymbolBlock(doc, n); ensureAttdefs(doc, n); }
  if (!doc.layers.has(LINYE_LAYER)) doc.addLayer(LINYE_LAYER, '#ff5050');
  const ins = (name, x, y, attrs = null) => {
    const e = { type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 100, yScale: 100, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
    if (attrs) for (const [k, v] of Object.entries(attrs)) setAttr(doc, e, k, v);
    return e;
  };
  const route = (pts, circuit = null) => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 0, ...(circuit ? { _circuit: circuit } : {}), vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
  return { doc, ins, route };
}
const kinds = (G) => G.issues.map((i) => i.kind).sort();

// ---- 1: buat / sayaç / adsız pano sembolü bara ucu değil, ek noktasıdır
for (const [what, sym, attrs] of [['buat', 'VC_BUAT', null], ['sayaç', 'VC_SAYAC', null], ['adsız pano sembolü', 'VC_TALI_PANO', null], ['PANO öznitelikli buat', 'VC_BUAT', { PANO: 'TP' }]]) {
  test(`${what} üzerinde güzergâh eki: etiketli güzergâh ve devamı aynı net`, () => {
    const { doc, ins, route } = mkDoc(['VC_TALI_PANO', 'VC_SPOT', sym]);
    const ids = doc.addEntities('t', [
      ins('VC_TALI_PANO', 0, 0, { PANO: 'TP' }),
      route([[0, 0], [1000, 0]], 'TP/1'),
      route([[1000, 0], [2000, 0]]),
      ins('VC_SPOT', 2000, 0),
      ins(sym, 1000, 0, attrs),
    ]);
    const G = buildNetGraph(doc, { list: [panel('TP', null, [['1', 0.1]])] });
    assert.deepEqual(kinds(G), ['inferred']);
    const spot = G.nodes.get(nodeOfEntity(G, ids[3]));
    assert.equal(spot.pano, 'TP'); assert.equal(spot.devre, '1'); assert.ok(spot.supplied);
  });
}

test('adlı pano sembolü hâlâ bara ucu: iki etiketsiz güzergâh orada birleşmez', () => {
  const { doc, ins, route } = mkDoc(['VC_TALI_PANO', 'VC_SPOT']);
  doc.addEntities('t', [
    ins('VC_TALI_PANO', 0, 0, { PANO: 'TP' }),
    route([[0, 0], [1000, 0]]), ins('VC_SPOT', 1000, 0, { PANO: 'TP', DEVRE: '1', GUC: 10 }),
    route([[0, 0], [0, 1000]]), ins('VC_SPOT', 0, 1000, { PANO: 'TP', DEVRE: '2', GUC: 10 }),
  ]);
  const G = buildNetGraph(doc, { list: [panel('TP', null, [['1', 0], ['2', 0]])] });
  assert.ok(!G.issues.some((i) => i.kind === 'driverConflict'), kinds(G).join());
  assert.equal(G.nets.length, 2);
  assert.ok(G.nets.every((n) => n.panel === 'TP'));
});

// ---- 2: DEVRE güzergâhının L köşesi komşu devrenin sembolüne denk gelir
test('DEVRE (routePoints) aydınlatma ızgarası: komşu devre köşesi sürücü çakışması üretmez', () => {
  const { doc, ins, route } = mkDoc(['VC_TALI_PANO', 'VC_SPOT']);
  const row1 = [[1000, 0], [2000, 0], [3000, 0]], row2 = [[1000, 500], [2000, 500], [3000, 500]];
  const r1 = routePoints([0, 0], row1), r2 = routePoints([0, 0], row2);
  assert.ok(r2.some((p) => p[0] === 1000 && p[1] === 0), 'köşe TP/1 spotunun üzerinde olmalı: ' + JSON.stringify(r2));
  const ents = [ins('VC_TALI_PANO', 0, 0, { PANO: 'TP' }), route(r1, 'TP/1'), route(r2, 'TP/2')];
  for (const [x, y] of row1) ents.push(ins('VC_SPOT', x, y, { PANO: 'TP', DEVRE: '1', GUC: 50 }));
  for (const [x, y] of row2) ents.push(ins('VC_SPOT', x, y, { PANO: 'TP', DEVRE: '2', GUC: 50 }));
  doc.addEntities('ızgara', ents);
  const G = buildNetGraph(doc, { list: [panel('TP', null, [['1', 0.15], ['2', 0.15]])] });
  assert.ok(!G.issues.some((i) => i.severity === 'error'), JSON.stringify(G.issues.map((i) => i.text)));
  assert.deepEqual(G.nets.map((n) => n.circuit).sort(), ['TP/1', 'TP/2']);
  // özniteliksiz sembol de kendi devresinin netinden çıkarım yapabilir
  doc.addEntities('ek', [ins('VC_SPOT', 3000, 500)]);
  const G2 = buildNetGraph(doc, { list: [panel('TP', null, [['1', 0.15], ['2', 0.15]])] });
  const inf = G2.issues.find((i) => i.kind === 'inferred');
  assert.ok(inf && G2.nodes.get(inf.keys[0]).devre === '2');
});

// ---- 3: etiket eşlemesi circuitOfRoute ile birebir (LINE ve kapanış parçası)
test('LINE güzergâhı ve kapalı çoklu çizginin kapanış parçası yazıyla etiketlenmez (circuitOfRoute ile aynı)', () => {
  const { doc, ins } = mkDoc(['VC_PRIZ_TOPRAKLI']);
  const txt = (s, x, y) => ({ type: 'TEXT', layer: LINYE_LAYER, colorIndex: 256, text: s, startPoint: { x, y }, endPoint: { x, y }, textHeight: 20, rotation: 0 });
  const ids = doc.addEntities('t', [
    { type: 'LINE', layer: LINYE_LAYER, colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 1000 } },
    txt('A/2', 10, 500),
    ins('VC_PRIZ_TOPRAKLI', 0, 1000, { PANO: 'A', DEVRE: '3', GUC: 100 }),
    // kapalı: kapanış parçası (5000,1000)→(5000,0) yakınında yazı
    { type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 1, vertices: [{ x: 5000, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 1000 }, { x: 5000, y: 1000 }] },
    txt('B/1', 5010, 500),
    // açık çoklu çizgi: etiketlenir
    { type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 0, vertices: [{ x: 9000, y: 0 }, { x: 9000, y: 1000 }] },
    txt('C/1', 9010, 500),
  ]);
  const G = buildNetGraph(doc, { list: [panel('A', null, [['2', 0], ['3', 0.1]]), panel('B', null, [['1', 0]]), panel('C', null, [['1', 0]])] });
  for (const k of [0, 3, 5]) assert.equal(G.nodes.get(nodeOfEntity(G, ids[k])).tag, circuitOfRoute(doc, doc.items.get(ids[k]).e), `nesne ${k}`);
  assert.equal(G.nodes.get(nodeOfEntity(G, ids[0])).tag, null);
  assert.equal(G.nodes.get(nodeOfEntity(G, ids[3])).tag, null);
  assert.equal(G.nodes.get(nodeOfEntity(G, ids[5])).tag, 'C/1');
  assert.ok(!G.issues.some((i) => i.kind === 'driverConflict'));
});

// ---- 4 ve 5: ETKI / SALTERIAC eklentisi
function setup() {
  const fx = fixture();
  const { doc } = fx;
  const msgs = [], dialogs = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() });
  const hooks = [];
  const ed = {
    doc, sel: new Set(), tool: null, selectionChanged() {}, setPrompt() {},
    finishTool() { this.tool = null; }, tol: (px) => px,
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
    hitCandidates(x, y) { const out = []; for (const [id, it] of doc.items) { const p = it.e.insertionPoint; if (p && Math.hypot(p.x - x, p.y - y) < 1) out.push({ id }); } return out; },
    parsePoint(s) { const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(s.replace(/\s+/g, '')); return m ? [+m[1], +m[2]] : null; },
    inputHook(s) { if (/^(MID|PER)$/i.test(s)) { hooks.push(s); return true; } return false; },
  };
  const H = {
    app: { inLayout: false, message: (m) => msgs.push(m) }, editor: ed, renderer: { request() {}, overlay: null, zoomBox() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x); } }; build(f, resolve, () => {}); dialogs.push(f); resolve(null); }),
    project: () => fx.project, saveProject() {}, saveBlob() {}, fmt: String,
  };
  ed.app = H.app;
  S.G = null; S.open.clear(); S.target = null; S.rep = null; S.sim = null; S.stale = true;
  setHost(H);
  return { ...fx, ed, H, msgs, dialogs, hooks };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test('pano düzenleyicisindeki değişiklik grafik önbelleğini geçersiz kılar', async () => {
  const { ed, msgs, list } = setup();
  ed.run('ETKILISTE');
  await flush(); await flush();
  const G0 = S.G;
  assert.ok(G0.nodes.has('C:ADP/2'));
  // çizime dokunmadan cetvelden ADP/2 satırı silinir
  const adp = list.find((p) => p.name === 'ADP');
  adp.circuits = adp.circuits.filter((c) => c.no !== '2');
  ed.run('SALTERIAC');
  assert.equal(ed.tool.onValue('ADP/2'), true);
  assert.match(msgs.at(-1), /bulunamadı/);
  assert.ok(!S.open.has('B:ADP/2'));
  assert.notEqual(S.G, G0);
  // pano adı değişikliği
  adp.name = 'ADP2';
  for (const p of list) if (p.parent === 'ADP') p.parent = 'ADP2';
  ed.tool.onValue('ADP2/1');
  assert.ok(S.open.has('B:ADP2/1'));
  // değişiklik yoksa önbellek korunur
  const G1 = S.G;
  ed.tool.onValue('ADP2/1');
  assert.equal(S.G, G1);
});

test('pafta belgesindeki düzenleme grafik önbelleğini eskitir', () => {
  const { ed, H, doc } = setup();
  const listeners = [];
  const paper = { order: [], items: new Map(), on(fn) { listeners.push(fn); return () => {}; } };
  doc.layouts = [{ name: 'Pafta-1', _doc: paper }];
  ed.run('SALTERIAC');
  ed.tool.onValue('TP-1/1');
  assert.equal(listeners.length, 1);
  const G0 = S.G;
  listeners[0]('change');
  assert.equal(S.stale, true);
  ed.tool.onValue('TP-1/1');
  assert.notEqual(S.G, G0);
  doc.layouts = [];
  void H;
});

test('seçim istemi: yazılan koordinat noktayı seçer, OSNAP geçersiz kılma editöre iletilir', async () => {
  const { ed, msgs, hooks, id } = setup();
  ed.run('SALTERIAC');
  const t = ed.tool;
  assert.equal(t.onValue('2000,0'), true);
  assert.ok(S.open.has('B:TP-1/1'), msgs.at(-1));
  assert.ok(!msgs.some((m) => /bulunamadı/.test(m)));
  assert.equal(t.onValue('MID'), true);
  assert.deepEqual(hooks, ['MID']);
  assert.ok(!msgs.some((m) => /bulunamadı/.test(m)));
  // ETKI: koordinatla nesne seçimi etki diyaloğunu açar
  ed.run('ETKI');
  assert.equal(ed.tool.onValue('1000,5000'), true);
  await flush(); await flush();
  assert.equal(S.target, nodeOfEntity(S.G, id.t1));
  // ad hâlâ önceliklidir; bilinmeyen ad yine "bulunamadı"
  ed.run('SALTERIAC');
  ed.tool.onValue('YOK/99');
  assert.match(msgs.at(-1), /bulunamadı/);
});
