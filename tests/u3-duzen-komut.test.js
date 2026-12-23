// Ü3.4 — Düzenleme komutlarının seçenekleri komut satırından (gerçek Editor, sahte çizici): YUVARLA/PAH önizleme ve Shift,
// UZUNLUK DEĞİŞTİR, PEDIT Çoklu, KIRP/UZAT Shift ile çit, ESNET, KOPYALA, BİRLEŞTİR, NOKTADAN KOPAR, GEÇİŞ EĞRİSİ, PARÇALA.
// Belge: docs/features/duzenleme-secenekleri.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { sv, trimSettings } from '../src/cmdvars.js';
import { SYSVARS } from '../src/sysvars.js';
import { curveOf } from '../src/curves.js';
import { curveLength } from '../src/editgeom.js';
import { explodePlan } from '../src/commands/explode.js';
import '../src/ext/trimmodes.js';
import '../src/ext/editcmds.js';

const B = { layer: '0', colorIndex: 256 }, D = Math.PI / 180;
const near = (a, b, m = '', e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const np = (p, x, y, m = '', e = 1e-6) => { near(p.x ?? p[0], x, m + ' x', e); near(p.y ?? p[1], y, m + ' y', e); };
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const arc = (x, y, r, a, b) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: a * D, endAngle: b * D });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
const poly = (pts, closed = false, x = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([a, b, bulge = 0]) => ({ x: a, y: b, bulge })), ...x });
const ell = (x, y, mx, my, ratio, a = 0, b = 360) => ({ type: 'ELLIPSE', ...B, center: { x, y, z: 0 }, majorAxisEndPoint: { x: mx, y: my, z: 0 }, axisRatio: ratio, startAngle: a * D, endAngle: b * D });
const spline = (pts) => ({ type: 'SPLINE', ...B, flag: 8, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: pts.map(([x, y]) => ({ x, y, z: 0 })), weights: [1, 1, 1, 1], fitPoints: [] });

function rig(ents = [], blocks = {}) {
  trimSettings.quick = true; trimSettings.edgeExtend = false;
  for (const [n, v] of [['TRIMMODE', 1], ['PEDITACCEPT', 0]]) SYSVARS.set(n, v);
  const doc = new CadDocument();
  for (const [name, entities] of Object.entries(blocks)) doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 }, entities });
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  let strokes = 0;
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => { if (k === 'stroke' || k === 'fill') strokes++; return k === 'measureText' ? { width: 1 } : void a; }), set: (o, k, v) => { o[k] = v; return true; } });
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [], prompts = [];
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {}, showText() { return true; } };
  const ed = new Editor(app);
  const R = {
    ed, doc, app, ids, msgs,
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else if (Array.isArray(s)) ed.tool.onPoint(s); else ed.tool.onPoint(s.p, { shiftKey: !!s.shift }); } return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    get prompt() { return prompts.at(-1); }, get msg() { return msgs.at(-1)[0]; },
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
    last: (type) => R.all(type).at(-1), e: (id) => doc.items.get(id)?.e,
    idle: () => { assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
    /** İmleç p'deyken önizlemede çizilen şekil sayısı; belge değişmez */
    hover(p) { const u = doc.undoStack.length; strokes = 0; ed.tool.preview(ctx, renderer, p); assert.equal(doc.undoStack.length, u); return strokes; },
  };
  return R;
}

test('FILLET: ikinci nesne üzerinde önizleme; polyline ile çizgi tek polyline olur; Geri al tek adım', () => {
  const r = rig([poly([[0, 0], [10, 0]]), line(12, 2, 12, 10), circle(0, 50, 5)]); sv(r.ed, 'FILLETRAD', 1);
  r.go('F'); assert.equal(r.hover([12, 5]), 0, 'ilk nesne seçilmeden önizleme yok');
  r.go([5, 0]); assert.ok(r.hover([12, 5]) > 0, 'sonuç önizlenir'); assert.equal(r.hover([500, 500]), 0);
  r.go([12, 5]).idle(); assert.equal(r.all('LINE').length, 0); const v = r.last('LWPOLYLINE').vertices; assert.equal(v.length, 4); np(v[1], 11, 0); np(v[2], 12, 1); np(v[3], 12, 10);
  r.doc.undo(); assert.equal(r.all('LINE').length, 1); assert.equal(r.e(r.ids[0]).vertices.length, 2);
});

test('LENGTHEN: elips yayı, spline ve yay uçlu polyline; önizleme; olanaksız uzunlukta neden söylenir', () => {
  const r = rig([ell(0, 0, 10, 0, 0.5, 0, 90), spline([[100, 0], [110, 20], [130, 20], [140, 0]]), poly([[200, 0], [210, 0], [220, 10, 0]]), poly([[0, 100], [10, 100], [10, 110]], true)]);
  r.e(r.ids[2]).vertices[1].bulge = Math.tan(Math.PI / 8); r.doc.touch?.();
  const L0 = curveLength(r.e(r.ids[0])), L1 = curveLength(r.e(r.ids[1]));
  r.go('LEN', 'DE', '2'); assert.ok(r.hover([0, 5]) > 0, 'fark önizlenir'); r.go([0, 5]); near(curveLength(r.e(r.ids[0])), L0 + 2, 'elips', 1e-7);
  const u = r.doc.undoStack.length; r.go(curveOf(r.e(r.ids[1])).ev(0.95)); assert.equal(r.doc.undoStack.length, u); assert.match(r.msg, /Spline yalnız kısaltılabilir/);
  r.go([5, 100]); assert.match(r.msg, /Kapalı nesne/); r.go('');
  r.go('LEN', 'P', '50', curveOf(r.e(r.ids[1])).ev(0.95), '').idle(); near(curveLength(r.e(r.ids[1])), L1 / 2, 'spline yarısı', 1e-6); np(r.e(r.ids[1]).controlPoints[0], 100, 0, 'öteki uç yerinde');
  r.go('LEN', 'DE', String(5 * Math.PI), [220, 10], '').idle(); const v = r.e(r.ids[2]).vertices; near(4 * Math.atan(v[1].bulge), Math.PI, 'yay 90° → 180°'); np(v[2], 210, 20);
});

test('PEDIT Çoklu: Kapat ve Aç birlikte; Birleştir tolerans ve türle; Geri al parçaları kümeye döndürür', () => {
  const mk = () => rig([line(0, 0, 9, 0), line(10, 1, 10, 10), line(50, 0, 60, 0)]);
  const start = (r) => r.go('PE', 'M', [5, 0], [10, 5], [55, 0], '');
  let r = start(mk()); assert.match(r.prompt, /dönüştürülsün mü\? \[Evet\/Hayır\] <Evet>:$/); r.go('');
  assert.match(r.prompt, /\[Kapat\/Aç\/Birleştir\//); assert.doesNotMatch(r.prompt, /KÖşe/);
  r.go('J'); assert.match(r.prompt, /Tolerans mesafesini girin veya \[birleştirme Türü\] <0>:$/);
  r.go('2'); assert.equal(r.all('LWPOLYLINE').length, 2); assert.deepEqual(r.e(r.ids[0]).vertices.map((v) => [v.x, v.y]), [[0, 0], [10, 0], [10, 10]], 'Uzat: kesişime');
  r.go('U'); assert.equal(r.all('LWPOLYLINE').length, 3); r.go('W', '3'); assert.deepEqual(r.all().map((e) => e.constantWidth), [3, 3, 3], 'üçü de kümede'); r.go('').idle();
  r = start(mk()).go('', 'J', 'J', 'A', '2', ''); assert.deepEqual(r.e(r.ids[0]).vertices.map((v) => [v.x, v.y]), [[0, 0], [9, 0], [10, 1], [10, 10]], 'Ekle: arada doğru');
  r = start(mk()).go('', 'J', '0'); assert.match(r.msg, /birleşen polyline yok/); r.ed.cancel();
});

test('PEDIT: spline duyarlıkla dönüşür; dönüştürme Geri al ile dönünce yeniden seçim sorulur', () => {
  const r = rig([spline([[0, 0], [10, 20], [30, 20], [40, 0]])]), p = curveOf(r.e(r.ids[0])).ev(0.5);
  r.go('PE', p, ''); assert.match(r.prompt, /Duyarlığı girin <10>:$/); r.go('120'); assert.match(r.msg, /0 ile 99/);
  r.go('4'); assert.equal(r.last().vertices.length, 6); np(r.last().vertices[5], 40, 0);
  r.go('U'); assert.equal(r.last().type, 'SPLINE'); assert.match(r.prompt, /Polyline seçin/); r.go('').idle();
});

test('TRIM/EXTEND: Shift ile çit öteki işlemi yapar; KIRP silinecek parçayı, UZAT sonucu önizler', () => {
  const r = rig([line(10, -5, 10, 5), line(0, 0, 8, 0), line(0, 2, 20, 2)]);
  r.go('TR'); assert.ok(r.hover([15, 2]) > 0); r.go('F', [7, -1], { p: [7, 1], shift: true }); r.ed.shiftHeld = true; r.go(''); r.ed.shiftHeld = false;
  np(r.e(r.ids[1]).endPoint, 10, 0, 'Shift: çitle uzatıldı'); r.go('').idle();
  r.go('EX', { p: [15, 2], shift: true }, '').idle(); np(r.last('LINE').endPoint, 10, 2, 'UZAT içinde Shift: kırpar');
});

test('COPY: Mod Tek iken [Yer değiştirme/mOd/Çoklu]; Çoklu bu komutta sürekli kopyalar', () => {
  const r = rig([line(0, 0, 1, 0)]); sv(r.ed, 'COPYMODE', 1);
  r.sel(r.ids[0]).go('CO'); assert.match(r.prompt, /\[Yer değiştirme\/mOd\/Çoklu\]/); r.go('0,0', '5,0').idle(); assert.equal(r.all().length, 2);
  r.sel(r.ids[0]).go('CO', 'M', '0,0', '0,5', '0,9', '').idle(); assert.equal(r.all().length, 4);
  r.sel(r.ids[0]).go('CO', '0,0', '0,20').idle(); assert.equal(r.all().length, 5, 'ayar Tek kaldı');
});

test('JOIN: spline + çizgi → SPLINE, elips yayları → ELLIPSE, Kapat → tam elips; karışık seçim gruplara ayrılır, tek adım', () => {
  const S = spline([[0, 0], [10, 20], [30, 20], [40, 0]]);
  let r = rig([S, line(40, 0, 50, 0)]); r.sel(r.ids[0]).go('J', [45, 0], '').idle(); assert.equal(r.all().length, 1); assert.equal(r.last().type, 'SPLINE'); near(curveLength(r.last()), curveLength(S) + 10, 'uzunluk', 1e-6);
  r = rig([ell(0, 0, 10, 0, 0.5, 0, 90)]); r.sel(r.ids[0]).go('J'); assert.match(r.prompt, /elips yaylarını seçin veya \[Kapat\]/); r.go('L').idle(); assert.ok(curveOf(r.last()).closed);
  r = rig([line(100, 0, 110, 0), ell(0, 0, 10, 0, 0.5, 0, 90), line(40, 200, 50, 200), ell(0, 0, 10, 0, 0.5, 90, 200), { ...S, controlPoints: S.controlPoints.map((p) => ({ ...p, y: p.y + 200 })) }, line(110, 0, 110, 9)]);
  r.sel(...r.ids).go('J').idle(); assert.deepEqual(r.all().map((e) => e.type).sort(), ['ELLIPSE', 'LWPOLYLINE', 'SPLINE']);
  r.doc.undo(); assert.equal(r.all().length, 6);
});

test('BREAKATPOINT: nesne, sonra nokta; parça silinmez; daire ve tam elips koparılamaz', () => {
  const r = rig([line(0, 0, 10, 0), circle(50, 0, 5), ell(100, 0, 10, 0, 0.5)]);
  r.go('BREAKATPOINT', [2, 0]); assert.match(r.prompt, /Kopma noktasını belirtin:$/); r.go([7, 1]).idle(); assert.equal(r.all('LINE').length, 2); np(r.last('LINE').startPoint, 7, 0);
  r.go('NOKTADANKOPAR', [55, 0], [50, 5]).idle(); assert.match(r.msgs.at(-1)[0], /Daire/); r.go('BREAKATPOINT', [110, 0], [100, 5]).idle(); assert.match(r.msg, /Tam elips/); assert.equal(r.all().length, 4);
});

test('BLEND: seçime yakın uçlar; Süreklilik Yumuşak hatırlanır; kapalı nesne reddedilir', () => {
  const r = rig([line(0, 0, 10, 0), line(20, 10, 20, 30), circle(50, 50, 5)]);
  r.go('BLEND', [55, 50]); assert.match(r.msg, /Çizgi, yay/); r.go([9, 0]); assert.ok(r.hover([20, 12]) > 0); r.go([20, 12]).idle();
  let s = r.last('SPLINE'); assert.equal(s.degree, 3); np(s.controlPoints[0], 10, 0); np(s.controlPoints.at(-1), 20, 10); near(s.controlPoints[1].y, 0, 'teğet'); near(s.controlPoints.at(-2).x, 20, 'teğet');
  r.go('GECISEGRISI', 'CON', 'S', [1, 0], [20, 29]).idle(); s = r.last('SPLINE'); assert.equal(s.degree, 5); np(s.controlPoints[0], 0, 0); assert.equal(r.app.blendCont, 'smooth');
});

test('STRETCH: iki kesişen pencere, Yer değiştirme', () => {
  const r = rig([poly([[0, 0], [10, 0], [20, 0], [30, 0]])]);
  r.go('S', 'C', '-1,-1', '1,1', 'C', '29,-1', '31,1', '', 'D', '0,5').idle(); assert.deepEqual(r.last().vertices.map((v) => v.y), [5, 0, 0, 5]);
});

test('EXPLODE: öznitelik etikete döner, BURST değeri korur; daire eşit olmayan ölçekte elips; büyük blok ve elips nedeniyle bildirilir', () => {
  const attdef = { type: 'ATTDEF', ...B, tag: 'NO', prompt: '', text: 'NO', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 1 };
  const ins = (name, x = {}) => ({ type: 'INSERT', ...B, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0, ...x });
  const A = { type: 'ATTRIB', ...B, tag: 'NO', text: '42', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 1 };
  let r = rig([ins('K', { attribs: [A] })], { K: [circle(0, 0, 1), attdef] }); r.sel(r.ids[0]).go('X').idle(); assert.deepEqual(r.all().map((e) => e.type), ['CIRCLE', 'ATTDEF']); assert.match(r.msg, /BURST/);
  r.doc.undo(); r.sel(...r.doc.order).go('BURST').idle(); assert.deepEqual(r.all().map((e) => e.type), ['CIRCLE', 'TEXT']); assert.equal(r.last('TEXT').text, '42');
  r = rig([ins('K', { xScale: 3 }), ell(50, 0, 5, 0, 0.5)], { K: [circle(0, 0, 1)] }); r.sel(...r.ids).go('X').idle(); assert.equal(r.all('ELLIPSE').length, 2); const e = r.last('ELLIPSE'); near(Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y), 3); near(e.axisRatio, 1 / 3); assert.match(r.msg, /parçalanabilir türde değil/);
  // iç içe çoğalan blok: sınır aşılır, nesne yerinde kalır, neden söylenir
  const blocks = { B0: Array.from({ length: 100 }, (_, i) => line(i, 0, i, 1)) };
  for (let k = 1; k < 5; k++) blocks['B' + k] = Array.from({ length: 40 }, (_, i) => ins('B' + (k - 1), { insertionPoint: { x: i * 10, y: 0, z: 0 } }));
  r = rig([ins('B1', { columnCount: 3000, rowCount: 3000, columnSpacing: 1, rowSpacing: 1 })], blocks);
  assert.deepEqual(explodePlan(r.doc, r.ids).fail, { large: 1 }); r.sel(r.ids[0]).go('X').idle(); assert.equal(r.all('INSERT').length, 1); assert.match(r.msg, /çok fazla nesne/); assert.equal(r.msgs.at(-1)[1], true);
});

test('Kilitli katmandaki nesne düzenlenmez: YUVARLA, UZUNLUK, GEÇİŞ, PARÇALA', () => {
  const r = rig([line(0, 0, 8, 0, { layer: 'K' }), line(10, 2, 10, 10), poly([[50, 0], [60, 0], [60, 9]], false, { layer: 'K' })]);
  r.doc.layers.set('K', { ...(r.doc.layers.get('K') || { name: 'K', visible: true }), locked: true }); const before = JSON.stringify(r.all());
  for (const seq of [['F', [5, 0]], ['LEN', 'DE', '1', [5, 0]], ['BLEND', [5, 0]], ['BREAKATPOINT', [5, 0]]]) { r.go(...seq); r.ed.cancel(); r.ed.cancel(); }
  assert.deepEqual(explodePlan(r.doc, [r.ids[2]]).fail, { layer: 1 }); r.sel(r.ids[2]).go('X'); assert.equal(JSON.stringify(r.all()), before);
});
