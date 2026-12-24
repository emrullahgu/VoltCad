// Dalga 3C sweeptray — 3B kablo tavası ağı: bağlantı grafiği (dirsek / T), Dijkstra güzergâhı (elle hesapla karşılaştırma),
// cetvele 3B boy (ΔU girdisi), doluluk + TAVA.* kural paketi, kalıcılık (.vcad, DXF XDATA), 3B görüntü sağlayıcısı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { examplePanel, computeProject } from '../src/panel.js';
import { collect3D } from '../src/view3d.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry } from '../src/ext-api.js';
import { evaluate } from '../src/rules.js';
import {
  buildTrayNetwork, networkSummary, routeBetween, attachCandidates, dropLength, trayEntities, analyzeTrays, applyLengths, replayLengths,
  lengthToMeters, parseCable, estimateCableOd, cableArea, trayFill, segmentFill, normTray, encodeTrayTag, decodeTrayTag, normSettings,
  cableRuns, feederKey, TRAY_SETTINGS,
} from '../src/tray3d.js';
import '../src/ext/dxfcompat.js';
import {
  trayState, saveTrayNative, loadTrayNative, trayDefine, applyTrayLengths, drawRoutes, computeFill, trayMesh, trayView3dProvider,
} from '../src/ext/sweeptray.js';
import { trayFindings, TRAY3D_PACK } from '../src/rules/tray3d.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b} (±${tol})`);
const PRIZ = 'VC_PRIZ_TOPRAKLI', LAMBA = 'VC_SPOT', PANO = 'VC_TALI_PANO';
const ins = (name, x, y, z, attrs, doc, extra = {}) => {
  const e = { type: 'INSERT', layer: 'E', colorIndex: 256, name, insertionPoint: { x, y, z }, xScale: 300, yScale: 300, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, ...extra };
  ensureAttdefs(doc, name);
  for (const [k, v] of Object.entries(attrs)) setAttr(doc, e, k, v);
  return e;
};

/**
 * Örnek (çizim birimi mm): pano TP-1 (0, −2000, 0); tava T1 z = 3000 (0,0)→(20000,0) 400×100, T2 (8000,0)→(8000,10000)
 * z = 3000 (T bağlantı) 100×30, T3 3B polyline (20000,0,3000)→(20000,0,6000)→(26000,0,6000) 100×30 (düşey dirsek).
 * Yükler: devre 1 priz (8000, 9000, 300), devre 2 priz (15000, 1500, 0), devre 3 armatür (26000, 500, 5000) + (21000, 0, 5800).
 * Tali pano TP-2 (25000, 2000, 0), üst pano TP-1.
 */
function sample() {
  const doc = new CadDocument();
  for (const n of [PRIZ, LAMBA, PANO]) ensureSymbolBlock(doc, n);
  const tray = (w, h, name, extra = {}) => ({ _tray: { w, h, kind: 'tava', name, ...extra } });
  const ids = doc.addEntities('örnek', [
    { type: 'LWPOLYLINE', layer: 'TAVA', elevation: 3000, flag: 0, vertices: [{ x: 0, y: 0 }, { x: 20000, y: 0 }], ...tray(400, 100, 'T1') },
    { type: 'LINE', layer: 'TAVA', startPoint: { x: 8000, y: 0, z: 3000 }, endPoint: { x: 8000, y: 10000, z: 3000 }, ...tray(100, 30, 'T2') },
    { type: 'POLYLINE3D', layer: 'TAVA', flag: 8, vertices: [{ x: 20000, y: 0, z: 3000 }, { x: 20000, y: 0, z: 6000 }, { x: 26000, y: 0, z: 6000 }], ...tray(100, 30, 'T3') },
    ins(PANO, 0, -2000, 0, { PANO: 'TP-1' }, doc),
    ins(PANO, 25000, 2000, 0, { PANO: 'TP-2' }, doc),
    ins(PRIZ, 8000, 9000, 300, { PANO: 'TP-1', DEVRE: '1', GUC: '300' }, doc),
    ins(PRIZ, 15000, 1500, 0, { PANO: 'TP-1', DEVRE: '2', GUC: '300' }, doc),
    ins(LAMBA, 26000, 500, 5000, { PANO: 'TP-1', DEVRE: '3', GUC: '40' }, doc),
    ins(LAMBA, 21000, 0, 5800, { PANO: 'TP-1', DEVRE: '3', GUC: '40' }, doc),
  ]);
  const tp1 = { ...examplePanel(), name: 'TP-1' };
  const tp2 = { ...examplePanel(), name: 'TP-2', parent: 'TP-1', circuits: [] };
  return { doc, ids, project: { list: [tp1, tp2], cur: 0 } };
}

test('tava ağı: kaynak, T bağlantı (bölme), dirsek / T / uç sınıflandırması, boyut değişimi, bağlantısız grup', () => {
  const { doc } = sample();
  const segs = trayEntities(doc);
  assert.equal(segs.length, 3);
  const net = buildTrayNetwork(segs, { tol: 1 });
  const S = networkSummary(net);
  assert.equal(S.edges, 5, 'T1 (8000 noktasında bölünür) 2 + T2 1 + T3 2');
  near(S.total, 20000 + 10000 + 3000 + 6000, 1e-9, 'toplam boy');
  assert.deepEqual(S.fittings, { uc: 3, T: 1, 'dirsek-dusey': 2 });
  assert.equal(S.components, 1);
  assert.equal(S.reducers, 2, '400×100 → 100×30 geçişleri');
  const tee = net.nodes.find((n) => n.kind === 'T');
  assert.deepEqual(tee.p, [8000, 0, 3000]);
  for (const n of net.nodes.filter((x) => x.kind === 'dirsek-dusey')) near(n.angle, 90, 1e-9, 'dirsek açısı');
  // yatay dirsek + düz ek + haç + kaynak toleransı
  const n2 = buildTrayNetwork([
    { id: 1, pts: [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0]], tray: { w: 100, h: 50 } },
    { id: 2, pts: [[1000.4, 1000, 0], [2000, 1000, 0], [3000, 1000, 0]], tray: { w: 100, h: 50 } },
    { id: 3, pts: [[2000, 0, 0], [2000, 2000, 0]], tray: { w: 100, h: 50 } },
    { id: 4, pts: [[9000, 0, 0], [9500, 0, 0]], tray: { w: 100, h: 50 } },
  ], { tol: 1 });
  const f = networkSummary(n2).fittings;
  assert.equal(f['dirsek-yatay'], 2); assert.equal(f.hac, 1); assert.equal(networkSummary(n2).components, 2);
  assert.ok(f.uc >= 4);
});

test('Dijkstra güzergâhı: 3 kablonun 3B boyu elle hesaplanan değerle aynı (kabul ölçütü)', () => {
  const { doc, project } = sample();
  const net = buildTrayNetwork(trayEntities(doc), { tol: 1 });
  const P = [0, -2000, 0];
  // iniş (|Δz| + yatay): pano → T1 (0,0,3000): 3000 + 2000 = 5000
  // devre 1: 5000 + 8000 (T1) + 9000 (T2) + (3000 − 300) = 24 700
  const r1 = routeBetween(net, P, [8000, 9000, 300]);
  assert.ok(r1.ok); near(r1.length, 24700, 1e-6, 'devre 1'); near(r1.dropA, 5000, 1e-9, 'pano inişi'); near(r1.dropB, 2700, 1e-9, 'yük inişi');
  near(r1.trayLength, 17000, 1e-6, 'tavada');
  assert.deepEqual(r1.points, [[0, -2000, 0], [0, 0, 3000], [8000, 0, 3000], [8000, 9000, 3000], [8000, 9000, 300]]);
  // devre 2: 5000 + 15000 + (3000 + 1500) = 24 500
  near(routeBetween(net, P, [15000, 1500, 0]).length, 24500, 1e-6, 'devre 2');
  // devre 3 (uzak yük): 5000 + 20000 + 3000 (düşey) + 6000 + (1000 + 500) = 35 500
  const r3 = routeBetween(net, P, [26000, 500, 5000]);
  near(r3.length, 35500, 1e-6, 'devre 3');
  assert.equal(r3.pieces.length, 4);
  // analyzeTrays: devre başına en uzak yük, metre, cetvel boyu
  const st = { settings: {}, sel: { 'TP-1/1': { on: true }, 'TP-1/2': { on: true }, 'TP-1/3': { on: true } } };
  const A = analyzeTrays(doc, project, { unitMm: 1, ...st });
  const L = Object.fromEntries(A.results.map((r) => [r.key, r.Lm]));
  assert.deepEqual(L, { 'TP-1/1': 24.7, 'TP-1/2': 24.5, 'TP-1/3': 35.5 });
  assert.equal(A.results.find((r) => r.key === 'TP-1/3').far, 0, 'devre 3: en uzak yük');
  // 3D boy, çizim biriminden bağımsız (cm çizimi: mm/birim = 10 → aynı metre)
  // rezerv %10 + 2 m ek: 24,7·1,1 + 2 = 29,17 → 29,2
  assert.equal(lengthToMeters(24700, 1, { reserve: 10, extra: 2 }), 29.2);
  assert.equal(lengthToMeters(2470, 10), 24.7);
  // doğrudan iniş ölçüsü
  near(dropLength([0, 0, 0], [3, 4, 12], 'direct'), 13, 1e-12, 'direct'); near(dropLength([0, 0, 0], [3, 4, 12]), 17, 1e-12, 'ortho');
});

test('güzergâh: en yakın tavaya iner (kestirme yok), iniş sınırı, bağlantısız ağ, besleme ve yüksüz devre', () => {
  const { doc, project } = sample();
  const net = buildTrayNetwork(trayEntities(doc), { tol: 1 });
  // T bağlantı noktasının tam altındaki nokta: üç kenar eşit uzak → hepsi aday
  assert.ok(attachCandidates(net, [8000, 0, 0]).length >= 3);
  assert.equal(routeBetween(net, [0, -2000, 0], [8000, 9000, 300], { maxDrop: 2000 }).ok, false);
  assert.match(routeBetween(net, [0, -2000, 0], [8000, 9000, 300], { maxDrop: 2000 }).reason, /iniş/);
  const far = buildTrayNetwork([...trayEntities(doc), { id: 99, pts: [[50000, 0, 3000], [60000, 0, 3000]], tray: { w: 100, h: 50 } }], { tol: 1 });
  const r = routeBetween(far, [0, -2000, 0], [55000, 0, 0]);
  assert.equal(r.ok, false); assert.match(r.reason, /bağlantısız/);
  // aynı kenarda iki uç: doğrudan
  const d = routeBetween(net, [1000, 0, 0], [5000, 0, 0]);
  near(d.length, 3000 + 4000 + 3000, 1e-9, 'aynı kenar');
  // besleme TP-1 → TP-2: 5000 + 20000 + 3000 + 5000 + (6000 + 2000) = 41 000
  const runs = cableRuns(doc, project, { unitMm: 1 });
  const fe = runs.find((x) => x.key === feederKey('TP-2'));
  assert.ok(fe && fe.kind === 'feeder');
  const A = analyzeTrays(doc, project, { unitMm: 1, sel: { [feederKey('TP-2')]: { on: true }, 'TP-1/4': { on: true } } });
  const rf = A.results.find((x) => x.kind === 'feeder');
  assert.equal(rf.Lm, 41);
  const r4 = A.results.find((x) => x.key === 'TP-1/4');
  assert.equal(r4.ok, false); assert.match(r4.reason, /yükü yok/);
  // pano kotu (m) eklenir: panelH 1 m → pano inişi 2000 + 2000
  const B = analyzeTrays(doc, project, { unitMm: 1, settings: { panelH: 1 }, sel: { 'TP-1/2': { on: true } } });
  assert.equal(B.results[0].Lm, 23.5);
});

test('cetvele yazma: devre L ve besleme L değişir, ΔU 3B boyla hesaplanır; geri alma yalnız değişmemiş alanlara dokunur', () => {
  const { doc, project } = sample();
  const sel = { 'TP-1/1': { on: true }, 'TP-1/3': { on: true }, [feederKey('TP-2')]: { on: true } };
  const A = analyzeTrays(doc, project, { unitMm: 1, sel });
  const before = computeProject(project.list).get('TP-1').rows.find((r) => r.no === '3').pct;
  const ch = applyLengths(project, A.results);
  assert.equal(ch.length, 3);
  const tp1 = project.list[0];
  assert.equal(tp1.circuits.find((r) => r.no === '3').L, 35.5);
  assert.equal(tp1.circuits.find((r) => r.no === '1').L, 24.7);
  assert.equal(project.list[1].feeder.L, 41);
  const after = computeProject(project.list).get('TP-1').rows.find((r) => r.no === '3').pct;
  near(after / before, 35.5 / 20, 1e-9, 'ΔU boyla orantılı (aynı akım, kesit)');
  // elle düzenleme korunur
  tp1.circuits.find((r) => r.no === '1').L = 99;
  replayLengths(project, ch, 'undo');
  assert.equal(tp1.circuits.find((r) => r.no === '3').L, 20);
  assert.equal(tp1.circuits.find((r) => r.no === '1').L, 99, 'elle değişen alan geri alınmaz');
  assert.equal(project.list[1].feeder.L, 30);
  replayLengths(project, ch, 'redo');
  assert.equal(tp1.circuits.find((r) => r.no === '3').L, 35.5);
  // ext: tek geri alma adımı (doc.undo / redo)
  const P2 = sample();
  let saved = 0;
  const H = { project: () => P2.project, saveProject: () => { saved++; } };
  const A2 = analyzeTrays(P2.doc, P2.project, { unitMm: 1, sel });
  const u0 = P2.doc.undoStack.length;
  const r = applyTrayLengths(P2.doc, H, A2.results);
  assert.ok(r.ok && r.changes.length === 3);
  assert.equal(P2.doc.undoStack.length, u0 + 1);
  P2.doc.undo();
  assert.equal(P2.project.list[0].circuits.find((x) => x.no === '3').L, 20);
  P2.doc.redo();
  assert.equal(P2.project.list[0].circuits.find((x) => x.no === '3').L, 35.5);
  assert.ok(saved >= 2);
  assert.equal(applyTrayLengths(P2.doc, H, A2.results).changes.length, 0, 'ikinci kez: değişiklik yok');
  // güzergâh çizimi: 3B polyline, VC-KABLO3B, tek adım
  const n = drawRoutes(P2.doc, A2.results);
  assert.equal(n, 3);
  const pl = P2.doc.order.map((id) => P2.doc.items.get(id).e).filter((e) => e._tray3dRoute);
  assert.ok(pl.every((e) => e.type === 'POLYLINE3D' && e.layer === 'VC-KABLO3B'));
});

test('kablo çapı: ad ayrıştırma ve tahmin (kabul), alan', () => {
  assert.deepEqual(parseCable('NYY 4x16'), { cores: 4, S: 16, parallel: 1 });
  assert.deepEqual(parseCable('NYM 3x2,5'), { cores: 3, S: 2.5, parallel: 1 });
  assert.deepEqual(parseCable('NYY 3x95+50'), { cores: 3, S: 95, parallel: 1, extra: 50 });
  assert.deepEqual(parseCable('N2XH 4x(1x240)'), { cores: 1, S: 240, parallel: 4 });
  assert.equal(parseCable('kablo'), null);
  // tahmin: monoton, makul aralık (üretici verisi değildir)
  const d = (c, S) => estimateCableOd({ cores: c, S }).od;
  assert.ok(d(3, 1.5) < d(3, 2.5) && d(3, 2.5) < d(4, 16) && d(4, 16) < d(4, 95));
  assert.ok(d(4, 16) > 15 && d(4, 16) < 30, `NYY 4x16 ≈ ${d(4, 16)}`);
  assert.ok(d(1, 240) > 20 && d(1, 240) < 35);
  assert.equal(estimateCableOd({ cores: 3, S: 0 }), null);
  const a = cableArea({ od: 20 });
  near(a.area, Math.PI * 100, 1e-9, 'alan'); assert.equal(a.estimated, false);
  const b = cableArea({ cable: 'N2XH 4x(1x240)' });
  assert.equal(b.count, 4); assert.ok(b.estimated);
  near(b.area, 4 * Math.PI * b.od * b.od / 4, 1e-9, 'paralel tek damar');
  assert.equal(cableArea({ cable: 'NYY 4x16', n: 2 }).count, 2);
});

test('doluluk: kenar başına Σ alan / faydalı alan, proje sınırı ve tava sınırı, uyarı eşiği; TAVA.* kural bulguları', () => {
  const { doc, project, ids } = sample();
  // T2: 100×30 = 3000 mm²; devre 1 çapı 45 mm → 1590 mm² → %53 > %50 (sınır)
  // T3: 100×30; devre 3 (30 mm, 707) + besleme (20 mm, 314) = 1021 → %34 → uyarı eşiği %30 ile uyarı
  const sel = { 'TP-1/1': { on: true, od: 45 }, 'TP-1/2': { on: true }, 'TP-1/3': { on: true, od: 30 }, [feederKey('TP-2')]: { on: true, od: 20 } };
  const A = analyzeTrays(doc, project, { unitMm: 1, sel, settings: { fillWarn: 0.3, fillMax: 0.5 } });
  const bySeg = A.segFill;
  const t2 = bySeg.get(ids[1]), t3 = bySeg.get(ids[2]), t1 = bySeg.get(ids[0]);
  near(t2.fill, Math.PI * 45 * 45 / 4 / 3000, 1e-12, 'T2 doluluk');
  assert.equal(t2.status, 'over');
  near(t3.fill, (Math.PI * 900 / 4 + Math.PI * 400 / 4) / 3000, 1e-12, 'T3 doluluk');
  assert.equal(t3.status, 'warn');
  assert.equal(t1.status, 'ok');
  // T1'in ilk kenarından 4 kablo geçer
  const e0 = A.fills.find((f) => f.segId === ids[0] && f.keys.length === 4);
  assert.ok(e0, 'T1 0–8000 kenarı: 4 kablo');
  // faydalı oran 0,5 → doluluk iki katı
  const B = analyzeTrays(doc, project, { unitMm: 1, sel, settings: { usable: 0.5 } });
  near(B.segFill.get(ids[1]).fill, 2 * t2.fill, 1e-12, 'faydalı oran');
  // tavaya özel sınır (%60) proje sınırını geçersiz kılar
  const net = buildTrayNetwork([{ id: 'a', pts: [[0, 0, 0], [1000, 0, 0]], tray: normTray({ w: 100, h: 30, fill: 0.6 }) }], { tol: 1 });
  const rt = routeBetween(net, [0, 0, -100], [1000, 0, -100]);
  const F = trayFill(net, [{ key: 'k', ok: true, route: rt, cable: { area: 1590 } }], { fillWarn: 0.4, fillMax: 0.5 });
  assert.equal(F[0].limit, 0.6); assert.equal(F[0].status, 'warn');
  assert.equal(segmentFill(F).get('a').status, 'warn');
  // kural paketi: durum belgeye yazılır (TAVA3B penceresi gibi)
  doc._tray3d = { settings: normSettings({ fillWarn: 0.3, fillMax: 0.5 }), sel, unitMm: 1 };
  const raw = trayFindings(doc, project);
  const codes = raw.map((f) => f.code);
  assert.ok(codes.includes('TAVA.DOLULUK') && codes.includes('TAVA.DOLULUK.ESIK'));
  assert.ok(codes.includes('TAVA.CAP'), 'devre 2: çap tahmini');
  assert.ok(raw.some((f) => f.code === 'TAVA.BOY' && f.refs.circuit === '3'), 'devre 3: cetvel 20 m ≠ 35,5 m');
  assert.ok(!raw.some((f) => f.code === 'TAVA.BOY' && f.refs.circuit === '1'), 'devre 1: 25 m ≈ 24,7 m (tolerans içinde)');
  const over = raw.find((f) => f.code === 'TAVA.DOLULUK');
  assert.equal(over.refs.ents[0].id, ids[1]);
  assert.ok(over.refs.uids[0] && over.refs.uids[0] === doc.items.get(ids[1]).e.uid);
  const R = evaluate({ doc, project }, { packs: [TRAY3D_PACK.id] });
  const fc = R.findings.filter((f) => f.code === 'TAVA.DOLULUK');
  assert.equal(fc.length, 1); assert.equal(fc[0].severity, 'error'); assert.match(fc[0].clause, /doğrulanmalı/);
  assert.match(fc[0].message, /%53/);
  assert.equal(R.findings.find((f) => f.code === 'TAVA.DOLULUK.ESIK').severity, 'warning');
  // seçim yoksa bulgu yok; sınır yükseltilince TAVA.DOLULUK kalkar
  doc._tray3d = { settings: normSettings({ fillMax: 0.6 }), sel, unitMm: 1 };
  assert.ok(!trayFindings(doc, project).some((f) => f.code === 'TAVA.DOLULUK'));
  doc._tray3d = { settings: {}, sel: {}, unitMm: 1 };
  assert.deepEqual(trayFindings(doc, project), []);
  // güzergâh bulunamayan devre
  doc._tray3d = { settings: {}, sel: { 'TP-1/4': { on: true } }, unitMm: 1 };
  assert.ok(trayFindings(doc, project).some((f) => f.code === 'TAVA.GUZERGAH'));
  // computeFill (3B renklendirme durumu)
  doc._tray3d = { settings: normSettings({ fillWarn: 0.3 }), sel, unitMm: 1 };
  const C = computeFill(doc, project, { unitMm: 1 });
  assert.equal(C.segFill.get(ids[1]).status, 'over');
});

test('TAVATANIM: etiket + taban kotu, kaldırma, tek geri alma adımı; etiket doğrulama ve XDATA dizgisi', () => {
  const doc = new CadDocument();
  const [l, c] = doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } }, { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 5 }]);
  const r = trayDefine(doc, [l, c], { w: 300, h: 60, kind: 'merdiven', name: 'A1', fill: 0.45 }, { elev: 2500 });
  assert.ok(r.ok); assert.equal(r.n, 1, 'daire tava olamaz');
  const e = doc.items.get(l).e;
  assert.deepEqual(e._tray, { w: 300, h: 60, kind: 'merdiven', name: 'A1', fill: 0.45 });
  assert.equal(e.startPoint.z, 2500); assert.equal(e.endPoint.z, 2500);
  doc.undo();
  assert.equal(doc.items.get(l).e._tray, undefined);
  doc.redo();
  assert.equal(trayDefine(doc, [l], null).ok, true);
  assert.equal(doc.items.get(l).e._tray, undefined);
  assert.equal(trayDefine(doc, [l], { w: 0, h: 60 }).ok, false);
  assert.equal(normTray({ w: 300, h: 60, kind: 'x' }).kind, 'tava');
  assert.equal(normTray({ w: 'a', h: 60 }), null);
  const s = encodeTrayTag({ w: 300, h: 60, kind: 'tel', name: 'B;2', fill: 0.4 });
  assert.equal(s, 'w=300;h=60;k=tel;n=B 2;f=0.4');
  assert.deepEqual(decodeTrayTag(s), { w: 300, h: 60, kind: 'tel', name: 'B 2', fill: 0.4 });
  assert.equal(decodeTrayTag('bozuk'), null);
  const fld = registry.xdataFields.find((f) => f.key === '_tray');
  assert.ok(fld);
  const x = {};
  fld.set(x, fld.get({ type: 'LINE', _tray: { w: 200, h: 50 } }));
  assert.deepEqual(x._tray, { w: 200, h: 50, kind: 'tava', name: '', fill: null });
  assert.equal(fld.get({ type: 'CIRCLE', _tray: { w: 200, h: 50 } }), undefined);
});

test('kalıcılık: .vcad (nesne etiketi + belge verisi tray3d) gidiş-dönüş; DXF 2004 XDATA', () => {
  const { doc } = sample();
  const st = trayState(doc);
  st.settings = normSettings({ fillMax: 0.45, reserve: 5 });
  st.sel['TP-1/1'] = { on: true, od: 18 };
  st.sel['TP-1/2'] = { on: false };
  const o = doc.toNative();
  assert.ok(o.docExt.tray3d);
  assert.deepEqual(o.docExt.tray3d.sel, { 'TP-1/1': { on: true, od: 18 } }, 'boş seçim yazılmaz');
  const d2 = new CadDocument();
  d2.loadNative(JSON.parse(JSON.stringify(o)), 'x.vcad');
  assert.equal(d2._tray3d.settings.fillMax, 0.45); assert.equal(d2._tray3d.settings.reserve, 5);
  assert.deepEqual(d2._tray3d.sel['TP-1/1'], { on: true, od: 18 });
  assert.equal(trayEntities(d2).length, 3);
  // varsayılan durum yazılmaz
  const d3 = new CadDocument();
  trayState(d3);
  assert.equal(saveTrayNative(d3), undefined);
  loadTrayNative(d3, { settings: { fillMax: 7 }, sel: { a: { on: 1, od: -3 } } });
  assert.equal(d3._tray3d.settings.fillMax, TRAY_SETTINGS.fillMax); assert.deepEqual(d3._tray3d.sel.a, { on: true });
  // DXF: tava etiketi VOLTCAD XDATA'sında
  const dxf = writeDxf2004(doc);
  assert.ok(dxf.includes('w=400;h=100;k=tava;n=T1'), 'T1 etiketi');
  assert.ok(dxf.includes('w=100;h=30;k=tava;n=T3'), '3B polyline etiketi');
});

test('3B görüntü: tava parçaları U kesitli SWEEP ağı (view3d.js değişmeden), doluluk rengi', () => {
  const { doc, project, ids } = sample();
  const M = trayMesh(doc.items.get(ids[2]).e, 1);
  assert.ok(M.tris.length > 0 && M.edges.length > 0);
  // U kesit taban ekseni yolda: en düşük z = taban kotu (3000), en yüksek = 6000 + 30
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 2; i < M.tris.length; i += 3) { zmin = Math.min(zmin, M.tris[i]); zmax = Math.max(zmax, M.tris[i]); }
  near(zmax, 6030, 1e-9, 'yatay kısımda tava dik (yan duvarlar yukarı)'); near(zmin, 3000, 1e-9, 'düşey çıkış tabanı');
  const colorOf = (p) => doc.layers.get(p.layer)?.color || '#ffffff';
  const R = collect3D(doc, colorOf);
  assert.equal(R.stats.trays, 3);
  assert.ok(R.stats.faces > 0);
  // doluluk sonrası: sınırı aşan tava kırmızı
  doc._tray3d = { settings: normSettings({}), sel: { 'TP-1/1': { on: true, od: 45 } }, unitMm: 1 };
  computeFill(doc, project, { unitMm: 1 });
  const cols = [];
  trayView3dProvider.entity(doc.items.get(ids[1]).e, { doc, col: '#fff', triArray: (c) => cols.push(c), edge: () => {}, m: null, zOff: 0 });
  assert.equal(cols[0], 0xd63031);
  // etiketsiz nesne: sağlayıcı çizmez
  assert.equal(trayView3dProvider.entity({ type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }, { doc }), false);
});
