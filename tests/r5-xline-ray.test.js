// R5 — XLINE ve RAY: çizim, seçim, yakalama, kırpma/uzatma, köşe, öteleme, kopma, çıktı ve kayıt (docs/features/xline-ray.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { Editor, stretchEntity } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { cmdCtx, trimSettings, offsetSettings } from '../src/cmdvars.js';
import { SYSVARS } from '../src/sysvars.js';
import { polySelect } from '../src/selectgeom.js';
import { cornerEntities } from '../src/editgeom.js';
import { findBoundary } from '../src/boundary.js';
import { collectSnaps } from '../src/snaps.js';
import { plotPage } from '../src/pdf.js';
import { exportSvg } from '../src/exporters.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
import { clipPrims } from '../src/xclip.js';
import { clipInf, forView } from '../src/infline.js';
import '../src/ext/offset2d.js';
import '../src/ext/trimmodes.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
const inf = (type) => (x, y, deg) => { const a = (deg * Math.PI) / 180; return { type, ...B, firstPoint: { x, y, z: 0 }, unitDirection: { x: +Math.cos(a).toFixed(15), y: +Math.sin(a).toFixed(15), z: 0 } }; };
const xline = inf('XLINE'), ray = inf('RAY');
const nr = (a, b, m = '', eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≈ ${b}`);
const np = (p, x, y, m = '') => { nr(p.x ?? p[0], x, m + ' x'); nr(p.y ?? p[1], y, m + ' y'); };
const isRay = (e, x, y, dx, dy) => { assert.equal(e?.type, 'RAY'); np(e.firstPoint, x, y, 'baş'); np(e.unitDirection, dx, dy, 'yön'); assert.equal(e.startPoint, undefined); };
const isLine = (e, x0, y0, x1, y1) => { assert.equal(e?.type, 'LINE'); np(e.startPoint, x0, y0, 'baş'); np(e.endPoint, x1, y1, 'son'); assert.equal(e.unitDirection, undefined); assert.equal(e.firstPoint, undefined); };

function rig(ents = []) {
  Object.assign(offsetSettings, { through: false, erase: false, layer: 'source', gapType: 0 });
  trimSettings.quick = true; trimSettings.edgeExtend = false;
  SYSVARS.set('TRIMMODE', 1); SYSVARS.set('PROJMODE', 1);
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const ed = new Editor({ renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, showText: () => true });
  const R = {
    ed, doc, ids, msgs,
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else if (Array.isArray(s)) ed.tool.onPoint(s); else ed.tool.onPoint(s.p, { shiftKey: !!s.shift }); } return R; },
    all: () => doc.order.map((id) => doc.items.get(id).e),
    e: (id) => doc.items.get(id)?.e,
  };
  return R;
}
void cmdCtx;

// ---------------------------------------------------------------- belge ve çizim
test('belge: kutusu yok, kapsamı büyütmez; ızgara sorgusu ve blok içi kullanım bulur; silinince ızgaradan çıkar', () => {
  const { doc, ids } = rig([line(0, 0, 10, 10), xline(1e5, 5, 0), ray(500, 500, 0)]);
  assert.deepEqual(doc.extents(), [0, 0, 10, 10]);
  assert.equal(doc.items.get(ids[1]).bbox, null);
  doc.reindex();
  assert.ok(doc.query(0, 0, 1, 1).has(ids[1]));
  doc.commit('sil', [{ id: ids[1], before: doc.items.get(ids[1]).e, after: null }]);
  assert.ok(!doc.query(0, 0, 1, 1).has(ids[1]));
  doc.undo();
  assert.ok(doc.query(0, 0, 1, 1).has(ids[1]));
});

function drawn(doc, view, over = {}) {
  const segs = [], state = { dash: [] };
  const old = globalThis.Path2D;
  globalThis.Path2D = class { constructor() { this.p = []; } moveTo(x, y) { this.p.push([[x, y]]); } lineTo(x, y) { this.p.at(-1).push([x, y]); } closePath() {} rect() {} };
  const ctx = new Proxy({ stroke: (p) => { for (const s of p?.p || []) segs.push({ pts: s, dash: state.dash }); }, setLineDash: (d) => { state.dash = d; }, measureText: () => ({ width: 1 }) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
  const r = Object.assign(Object.create(Renderer.prototype), { doc, canvas: { width: 800, height: 600, clientWidth: 800, clientHeight: 600 }, dpr: 1, view, themeDark: true, colors: {}, selection: new Set(), showGrid: false, lwDefault: 25, lwScale: 1, ...over });
  try { if (r.layout) r.drawLayout(ctx, 800, 600, view); else r.drawTo(ctx, 800, 600, view); } finally { globalThis.Path2D = old; }
  return { segs, r };
}
const onScreen = (s) => s.pts.every(([x, y]) => x > -100 && x < 900 && y > -100 && y < 700);

test('çizim: her yakınlıkta ekranı boydan boya geçer; ışın başlangıcından öteye gitmez; görünmeyen çizilmez', () => {
  const { doc } = rig([xline(1e6, 0, 0)]);
  for (const s of [1e-6, 0.01, 1, 1e4]) {
    const { segs } = drawn(doc, { cx: 3, cy: 0, s });
    assert.equal(segs.length, 1, 's=' + s); assert.ok(onScreen(segs[0]), JSON.stringify(segs));
    assert.ok(Math.min(...segs[0].pts.map((p) => p[0])) <= 0 && Math.max(...segs[0].pts.map((p) => p[0])) >= 800);
  }
  assert.equal(drawn(doc, { cx: 0, cy: 1000, s: 1 }).segs.length, 0);
  const R = rig([ray(100, 0, 0)]);
  const { segs } = drawn(R.doc, { cx: 0, cy: 0, s: 1 });
  nr(segs[0].pts[0][0], 500); assert.ok(segs[0].pts[1][0] >= 800);
  assert.equal(drawn(R.doc, { cx: -1000, cy: 0, s: 1 }).segs.length, 0);
});

test('çizim: pafta penceresinde ve blok içinde görünür; kesikli desen kaydırmada yerinde kalır', () => {
  const { doc } = rig([xline(0, 0, 0)]);
  const paper = new CadDocument();
  const layout = { limits: [0, 0, 420, 297], paperDoc: paper, viewports: [{ width: 200, height: 100, viewHeight: 1000, viewportCenter: { x: 210, y: 150 }, displayCenter: { x: 5e5, y: 0 } }] };
  assert.equal(drawn(doc, { cx: 210, cy: 150, s: 1 }, { layout }).segs.length, 1);

  const b = rig(); b.doc.blocks.set('K', { name: 'K', basePoint: { x: 0, y: 0 }, entities: [xline(0, 0, 90), line(0, 0, 1, 0)] });
  b.doc.addEntities('x', [{ type: 'INSERT', ...B, name: 'K', insertionPoint: { x: 50, y: 0, z: 0 }, xScale: 2, yScale: 2, zScale: 1, rotation: 0 }]);
  assert.equal(drawn(b.doc, { cx: 50, cy: 1e4, s: 1 }).segs.length, 1, 'blok kutusu görünüm dışındayken yalnız sonsuz doğru');
  assert.equal(drawn(b.doc, { cx: 50, cy: 0, s: 1 }).segs.length, 2);

  const d = rig([{ ...xline(0, 0, 0), lineType: 'DASHED' }]);
  d.doc.ltypes.set('DASHED', { name: 'DASHED', pattern: [12, -8], total: 20 });
  for (const cx of [0, 3.3, 1234.5, -77]) {
    const { segs } = drawn(d.doc, { cx, cy: 0, s: 2 });
    assert.deepEqual(segs[0].dash, [24, 16]);
    const x = (segs[0].pts[0][0] - 400) / 2 + cx; // çizimin başladığı dünya x'i
    nr(x / 20, Math.round(x / 20), 'desen katı ' + cx);
  }
});

test('Yakınlaştır–Kapsam: yalnız sonsuz doğru varsa görünüm değişmez, boş çizimde sıfırlanır', () => {
  const view = { cx: 7, cy: 8, s: 3 };
  const a = drawn(rig([xline(0, 0, 0)]).doc, view).r; a.request = () => {}; a.zoomExtents();
  assert.deepEqual(a.view, view);
  const b = drawn(rig().doc, view).r; b.request = () => {}; b.zoomExtents();
  assert.deepEqual(b.view, { cx: 0, cy: 0, s: 1 });
});

test('önizleme: dönüşüm uygulanacak ilkel, dönüşüm sonrası görünüme kırpılır', () => {
  const { doc, ids } = rig([xline(0, 0, 0)]);
  const m = [1, 0, 0, 1, 0, 50], r = { viewRect: () => [-10, 40, 10, 60] }, [p] = forView(doc.items.get(ids[0]).prims, r, m);
  nr(p.pts[1], 0); nr(p.pts[0], -11); nr(p.pts[2], 11);
  assert.equal(forView(doc.items.get(ids[0]).prims, r, [1, 0, 0, 1, 0, 500]).length, 0);
  assert.equal(clipInf(doc.items.get(ids[0]).prims[0], [0, 1, 1, 2]), null);
});

test('XCLIP: içi sonlu parça; ters kırpmada dışarı giden ışınlar, sınıra değmeyen doğru aynen', () => {
  const { doc, ids } = rig([xline(1e6, 5, 0), ray(5, 5, 0), xline(0, 50, 0)]), P = ids.map((id) => doc.items.get(id).prims[0]), SQ = [0, 0, 10, 0, 10, 10, 0, 10];
  const [a, b, ...none] = clipPrims(P, SQ);
  assert.equal(none.length, 0); assert.ok(!a.infinite && !b.infinite);
  nr(a.pts[0], 0); nr(a.pts[2], 10); nr(b.pts[0], 5); nr(b.pts[2], 10);
  const q = clipPrims(P, SQ, true);
  assert.equal(q.length, 4); assert.ok(q.every((p) => p.infinite)); assert.equal(q[3], P[2]);
  nr(q[0].pts[0], 0); assert.ok(q[0].pts[2] < 0); nr(q[1].pts[0], 10); assert.ok(q[1].pts[2] > 10); nr(q[2].pts[0], 10);
});

// ---------------------------------------------------------------- seçim ve yakalama
test('seçim: tıklama bazdan çok uzakta da bulur; ışının gerisi boştur; pencere seçmez, kesişen ve çit seçer', () => {
  const { ed, doc, ids: [x, r] } = rig([xline(0, 0, 45), ray(0, 100, 0)]);
  assert.equal(ed.hitTest(5e6, 5e6 + 0.1, 0.5), x);
  assert.equal(ed.hitTest(5e8, 5e8, 0.5), x, 'ilkelin 1e7 boyunun ötesi');
  assert.equal(ed.hitTest(700, 100.2, 0.5), r);
  assert.equal(ed.hitTest(-5, 100, 0.5), null);
  assert.deepEqual(ed.boxSelect([-1e9, -1e9, 1e9, 1e9], false), []);
  assert.deepEqual(ed.boxSelect([-10, 90, 10, 110], true), [r]);
  assert.deepEqual(ed.boxSelect([200, 90, 210, 110], true), [r]);
  assert.deepEqual(ed.boxSelect([-50, 90, -10, 110], true), []);
  assert.deepEqual(polySelect(doc, [[1000, 1010], [1010, 1000], [1000, 990]], 'crossing'), [x]);
  assert.deepEqual(polySelect(doc, [[-1000, -1000], [1000, -1000], [0, 2000]], 'window'), []);
  assert.deepEqual(polySelect(doc, [[500, 90], [500, 110]], 'fence'), [r]);
  assert.deepEqual(polySelect(doc, [[-500, 90], [-500, 110]], 'fence'), []);
});

test('yakalama: XLINE baz noktası orta, ışın başı uç; kesişim, dik ve en yakın sonsuz doğru üzerinde', () => {
  const { ed, ids } = rig([xline(10, 0, 0), ray(0, 20, 0), line(5000, -5, 5000, 25)]);
  assert.deepEqual(ed.snapsOf(ed.doc.items.get(ids[0])), [{ x: 10, y: 0, k: 'mid' }]);
  assert.deepEqual(ed.snapsOf(ed.doc.items.get(ids[1])), [{ x: 0, y: 20, k: 'end' }]);
  const s = ed.findSnap(5000.1, 0.1, 1);
  assert.equal(s.k, 'int'); np(s, 5000, 0);
  const near = ed.snapShapes(300, 0.2, 1), c = collectSnaps({ x: 300, y: 0.2, tol: 1, kinds: new Set(['nea', 'per']), near, base: [300.3, 50] });
  np(c.find((k) => k.k === 'per'), 300.3, 0); np(c.find((k) => k.k === 'nea'), 300, 0);
});

test('ESNET: baz noktası penceredeyse taşınır, değilse yerinde kalır', () => {
  const a = xline(5, 5, 0); stretchEntity(a, [0, 0, 10, 10], 3, 4); np(a.firstPoint, 8, 9);
  const b = xline(50, 5, 0); stretchEntity(b, [0, 0, 10, 10], 3, 4); np(b.firstPoint, 50, 5);
});

// ---------------------------------------------------------------- düzenleme
test('KIRP: XLINE bir kesiciyle RAY, iki kesiciyle arası boş iki RAY; RAY → LINE; uç kısım silinir', () => {
  const a = rig([xline(0, 0, 0), line(30, -5, 30, 5)]).go('TR', [100, 0], '');
  isRay(a.all().find((e) => e.type === 'RAY'), 30, 0, -1, 0);
  const b = rig([xline(0, 0, 0), line(30, -5, 30, 5), line(70, -5, 70, 5)]).go('TR', [50, 0], ''), R = b.all().filter((e) => e.type === 'RAY');
  isRay(R[0], 30, 0, -1, 0); isRay(R[1], 70, 0, 1, 0);
  const c = rig([ray(0, 0, 0), line(30, -5, 30, 5)]).go('TR', [5000, 0], '');
  isLine(c.all().find((e) => e.type === 'LINE' && e.startPoint.y === 0), 0, 0, 30, 0);
  c.doc.undo(); isRay(c.all().find((e) => e.type === 'RAY'), 0, 0, 1, 0);
});

test('KIRP: sonsuz doğrular kesicidir (çizgi, daire, başka XLINE); kesişmeyen hızlı kipte silinir', () => {
  const a = rig([line(0, 0, 100, 0), xline(40, 1e4, 90)]).go('TR', [90, 0], '');
  isLine(a.all().find((e) => e.type === 'LINE'), 0, 0, 40, 0);
  const b = rig([circle(0, 0, 10), xline(0, 0, 0)]).go('TR', [0, 10], '');
  assert.equal(b.all().find((e) => e.type === 'ARC')?.radius, 10);
  const c = rig([xline(0, 0, 0), xline(0, 0, 90)]).go('TR', [50, 0], '');
  isRay(c.all().find((e) => e.type === 'RAY'), 0, 0, -1, 0);
  assert.equal(rig([xline(0, 0, 0)]).go('TR', [50, 0], '').all().length, 0);
});

test('UZAT: çizgi sonsuz doğruya uzar; ışının başı geriye doğru sınıra uzar, XLINE uzatılamaz', () => {
  const a = rig([line(0, 0, 10, 0), xline(60, 900, 90)]).go('EX', [9, 0], '');
  isLine(a.e(a.ids[0]), 0, 0, 60, 0);
  const b = rig([ray(0, 0, 0), line(-40, -5, -40, 5)]).go('EX', [3, 0], '');
  isRay(b.e(b.ids[0]), -40, 0, 1, 0);
  const c = rig([xline(0, 0, 0), line(-40, -5, -40, 5)]).go('EX', [3, 0], '');
  assert.match(c.msgs.join('|'), /Uzatılabilir nesne yok/);
});

test('YUVARLA: iki XLINE köşesi (R ve R=0), ışın + çizgi, daire + XLINE; tür değişince tutamaç yenilenir', () => {
  const X = { ...xline(0, 0, 0), handle: 'A1' }, Y = xline(0, 0, 90);
  const r = cornerEntities(X, [50, 0], Y, [0, 50], { r: 5 });
  isRay(r.a, 5, 0, 1, 0); isRay(r.b, 0, 5, 0, 1); nr(r.add.radius, 5); np(r.add.center, 5, 5);
  assert.equal(r.a.handle, undefined);
  const q = cornerEntities(X, [-50, 0], Y, [0, 50], { r: 0 });
  isRay(q.a, 0, 0, -1, 0); isRay(q.b, 0, 0, 0, 1); assert.equal(q.add, null);
  const w = cornerEntities(ray(0, 0, 0), [5, 0], line(20, 10, 20, 30), [20, 25], { r: 0 });
  isLine(w.a, 0, 0, 20, 0); isLine(w.b, 20, 0, 20, 30);
  const c = cornerEntities(circle(0, 0, 10), [0, 10], xline(500, 14, 0), [6, 14], { r: 3 });
  assert.equal(c.error, undefined); assert.equal(c.b.type, 'RAY'); nr(c.add.radius, 3);
  // elips / spline: sayısal çözüm de sonsuz doğruyla çalışır
  const el = { type: 'ELLIPSE', ...B, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 40, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI };
  const s = cornerEntities(el, [0, 20], xline(9e4, 10, 0), [80, 10], { r: 2 });
  assert.equal(s.error, undefined); assert.equal(s.b.type, 'RAY'); nr(s.add.radius, 2);
});

test('YUVARLA: paralel ışın / XLINE yarım daire; iki paralel XLINE uyarı; polyline ile birleşmez ama köşe olur', () => {
  const p = cornerEntities(ray(0, 0, 0), [5, 0], xline(300, 10, 0), [5, 10], { r: 1 });
  assert.equal(p.a, null); isRay(p.b, 0, 10, 1, 0); nr(p.add.radius, 5); np(p.add.center, 0, 5);
  const q = cornerEntities(xline(300, 10, 0), [5, 10], ray(0, 0, 0), [5, 0], { r: 1 });
  isRay(q.a, 0, 10, 1, 0); assert.equal(q.b, null); np(q.add.center, 0, 5);
  nr(q.add.startAngle, p.add.startAngle);
  assert.equal(cornerEntities(xline(0, 0, 0), [0, 0], xline(0, 9, 0), [0, 9], { r: 1 }).error, 'fit');
  const pl = { type: 'LWPOLYLINE', ...B, flag: 0, vertices: [{ x: 0, y: 30, bulge: 0 }, { x: 0, y: 10, bulge: 0 }] };
  const k = cornerEntities(pl, [0, 15], xline(0, 0, 0), [50, 0], { r: 0 });
  assert.equal(k.joined, undefined); assert.equal(k.a.type, 'LWPOLYLINE'); np(k.a.vertices.at(-1), 0, 0); isRay(k.b, 0, 0, 1, 0);
});

test('PAH: iki XLINE', () => {
  const r = cornerEntities(xline(0, 0, 0), [50, 0], xline(0, 0, 90), [0, 50], { chamfer: true, d1: 3, d2: 4 });
  isRay(r.a, 3, 0, 1, 0); isRay(r.b, 0, 4, 0, 1); isLine(r.add, 3, 0, 0, 4);
});

test('YUVARLA ve PAH komutu XLINE seçer', () => {
  const a = rig([xline(0, 0, 0), xline(0, 0, 90)]).go('F', 'R', '5', [50, 0], [0, 50]);
  assert.deepEqual(a.all().map((e) => e.type).sort(), ['ARC', 'RAY', 'RAY']);
  a.doc.undo(); assert.deepEqual(a.all().map((e) => e.type), ['XLINE', 'XLINE']);
});

test('YUVARLA: köşe olmayan paralel çiftte ileti paralel der; yalnız aynı doğru üzerindekilere "aynı doğru" denir', () => {
  const say = (a, p, b, q, r = '5') => { const k = rig([a, b]).go('F', 'R', r, p, q); assert.equal(k.doc.undoStack.length, 1); return k.msgs.at(-1); };
  for (const r of ['0', '5']) assert.equal(say(xline(0, 0, 0), [50, 0], xline(0, 90, 0), [50, 90], r), 'Çizgiler paralel');
  assert.equal(say(ray(0, 0, 0), [50, 0], ray(-50, 90, 180), [-90, 90]), 'Çizgiler paralel');
  assert.equal(say(ray(0, 0, 0), [50, 0], line(-200, 90, -100, 90), [-150, 90]), 'Çizgiler paralel');
  assert.deepEqual(cornerEntities(xline(0, 0, 0), [50, 0], xline(7, 0, 180), [90, 0], { r: 5 }), { error: 'parallel' });
  assert.equal(say(ray(0, 0, 0), [50, 0], ray(-50, 0, 180), [-90, 0]), 'Çizgiler aynı doğru üzerinde');
});

test('ÖTELE: tarafa göre aynı türde; Noktadan geçen uzaklık doğruya dik', () => {
  const a = rig([xline(0, 0, 0), ray(0, 100, 90)]).go('O', '5', [900, 0], [0, 3], '');
  const n = a.all().at(-1); assert.equal(n.type, 'XLINE'); np(n.firstPoint, 0, 5); np(n.unitDirection, 1, 0);
  const b = rig([ray(0, 100, 90)]).go('O', '5', [0, 500], [9, 0], ''); isRay(b.all().at(-1), 5, 100, 0, 1);
  const c = rig([xline(0, 0, 0)]).go('O', 'T', [900, 0], [40, -7], ''); np(c.all().at(-1).firstPoint, 0, -7);
});

test('KOPAR: XLINE → iki RAY, RAY → LINE + RAY; tek noktadan da kopar', () => {
  const a = rig([xline(0, 0, 0)]).go('BR', [10, 0], [30, 2]).all();
  isRay(a[0], 10, 0, -1, 0); isRay(a[1], 30, 0, 1, 0);
  const b = rig([ray(0, 0, 0)]).go('BR', [30, 0], [10, 0]).all();
  isLine(b[0], 0, 0, 10, 0); isRay(b[1], 30, 0, 1, 0);
  const c = rig([ray(0, 0, 0)]).go('BR', [10, 0], '@').all();
  isLine(c[0], 0, 0, 10, 0); isRay(c[1], 10, 0, 1, 0);
  const d = rig([ray(0, 0, 0)]).go('BR', [10, 0], [-50, 0]).all();
  assert.equal(d.length, 1); isRay(d[0], 10, 0, 1, 0);
});

test('XLINE seçenekleri var olan sonsuz doğruyu seçer: Ötele ve Açı–Başvuru', () => {
  const a = rig([xline(0, 0, 0)]).go('XL', 'O', '8', [700, 0], [0, 5], ''); np(a.all().at(-1).firstPoint, 0, 8);
  const b = rig([ray(0, 0, 0)]).go('XL', 'A', 'R', [700, 0], '90', [20, 0], ''); np(b.all().at(-1).unitDirection, 0, 1);
});

test('XLINE Açıortay: köşeyle aynı nokta yön vermez, istem sürer; geçerli noktalarla açıortay doğru', () => {
  const a = rig().go('XL', 'B', [0, 0], [0, 0], [10, 0], [0, 0]); assert.equal(a.all().length, 0);
  a.go([0, 10], ''); assert.equal(a.all().length, 1); np(a.all()[0].unitDirection, Math.SQRT1_2, Math.SQRT1_2);
});

test('SVG: çizimde yalnız uzaktaki sonsuz doğru varsa dosya boş çıkmaz; gizli katmandaki doğru kapsamı belirlemez', () => {
  const { doc } = rig([{ ...xline(9e5, 9e5, 0), layer: 'GIZLI' }, xline(5e5, 4.5e6, 0)]);
  doc.layers.get('GIZLI').frozen = true;
  const s = exportSvg(doc);
  assert.match(s, /viewBox="499950 -4500050 100 100"/); assert.match(s, /<path d="M499950 -4500000L500050 -4500000"/);
  assert.match(exportSvg(new CadDocument()), /viewBox="0 -100 100 100"/);
});

test('sınır bulma: iki XLINE ve iki çizginin çevrelediği bölge', () => {
  const { doc } = rig([xline(0, 0, 0), xline(0, 10, 0), xline(0, 0, 90), line(20, -5, 20, 15)]);
  const r = findBoundary(doc, 5, 5, [-100, -100, 100, 100]);
  const xs = r.filter((_, i) => !(i % 2)), ys = r.filter((_, i) => i % 2);
  nr(Math.min(...xs), 0); nr(Math.max(...xs), 20); nr(Math.min(...ys), 0); nr(Math.max(...ys), 10);
});

// ---------------------------------------------------------------- çıktı ve kayıt
test('baskı: PDF penceresine kırpılır, pencere dışındaki çizilmez; pafta penceresinde de çizilir; SVG kapsamına kırpılır', async () => {
  const { doc } = rig([line(0, 0, 100, 50), xline(1e6, 25, 0)]);
  const o = { paper: 'A4', window: [0, 0, 100, 50], margin: 10, lineMm: 0.25 };
  const nums = (c) => [...c.matchAll(/([\d.-]+) ([\d.-]+) m ([\d.-]+) ([\d.-]+) l S/g)].map((m) => m.slice(1).map(Number));
  const horiz = (c) => nums(c).filter((s) => s[1] === s[3] && s[0] !== s[2]);
  const pg = await plotPage(doc, { ...o, paperSize: [297, 210], noFrame: true });
  assert.equal(horiz(pg.content).length, 1, pg.content.slice(0, 900));
  const [x0, , x1] = horiz(pg.content)[0]; assert.ok(x0 >= 0 && x1 <= pg.W && x1 - x0 > pg.W * 0.7);
  const none = await plotPage(doc, { ...o, window: [0, 30, 100, 80], noFrame: true });
  assert.equal(horiz(none.content).length, 0);
  const vp = { width: 200, height: 100, viewHeight: 50, viewportCenter: { x: 148, y: 105 }, displayCenter: { x: 7e5, y: 25 } };
  const lay = await plotPage(new CadDocument(), { ...o, window: [0, 0, 297, 210], margin: 0, noFrame: true, layout: { viewports: [vp], modelDoc: doc } });
  assert.equal(horiz(lay.content).length, 1);
  const svg = exportSvg(doc);
  assert.match(svg, /M0 -25L100 -25/);
});

test('kayıt: kırpılmış XLINE (RAY) ve kırpılmış RAY (LINE) DXF 2004 gidiş dönüşünde aynı', async () => {
  const a = rig([xline(0, 0, 30), line(0, -50, 0, 50), xline(0, 700, 0)]).go('TR', [Math.cos(Math.PI / 6) * 40, 20], '');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(writeDxf2004(a.doc), 'utf8');
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const doc = new CadDocument(); doc.load(db, 'k.dxf');
  const E = [...doc.items.values()].map((i) => i.e), r = E.find((e) => e.type === 'RAY'), x = E.find((e) => e.type === 'XLINE');
  np(r.firstPoint, 0, 0); np(r.unitDirection, -Math.cos(Math.PI / 6), -0.5); np(x.firstPoint, 0, 700);
  assert.equal(doc.items.get([...doc.items.keys()].find((k) => doc.items.get(k).e === x)).inf, true);
});
