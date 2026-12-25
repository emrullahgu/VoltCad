// OVERKILL (src/overkill.js): tolerans, yok sayılan özellikler, eş doğrultulu / eş merkezli birleştirme, polyline sadeleştirme,
// yönü / başlangıcı farklı çift polyline, tüm türlerde toleranslı çift, modify.js overkillIds API uyumu, komut satırı ayrıştırma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { overkillIds } from '../src/modify.js';
import {
  overkillEntities, overkillPlan, applyOverkillPlan, simplifyPolylineVertices, simplifyPolyline, isDegenerate, propKey, deepEqualTol,
  normalizeOverkillOptions, parseOverkillOption, parseYesNo, parseIgnoreList, parseSelectWord, overkillSummary, IGNORE_PROPS,
} from '../src/overkill.js';
import { budget } from './_env.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const L = (x1, y1, x2, y2, o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...o });
const A = (cx, cy, r, s, e, o = {}) => ({ type: 'ARC', layer: '0', center: { x: cx, y: cy, z: 0 }, radius: r, startAngle: s, endAngle: e, ...o });
const C = (cx, cy, r, o = {}) => ({ type: 'CIRCLE', layer: '0', center: { x: cx, y: cy, z: 0 }, radius: r, ...o });
const PL = (pts, closed = false, o = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, vertices: pts.map((p) => ({ x: p[0], y: p[1], bulge: p[2] || 0 })), ...o });
const run = (ents, o) => overkillEntities(ents.map((e, i) => ({ key: i, e })), o);
const seg = (e) => [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y];

test('eş doğrultulu: kısmen örtüşen birleşir, içerilen silinir, uç uca yalnız seçenekle', () => {
  let r = run([L(0, 0, 10, 0), L(5, 0, 20, 0), L(20, 0, 30, 0), L(2, 0, 3, 0)]);
  assert.deepEqual(r.del.sort(), [1, 3]);
  assert.deepEqual(seg(r.mod.get(0)), [0, 0, 20, 0]);
  assert.equal(r.counts.contained, 1); assert.equal(r.counts.merged, 1);
  r = run([L(0, 0, 10, 0), L(5, 0, 20, 0), L(20, 0, 30, 0)], { endToEnd: true });
  assert.deepEqual(r.del.sort(), [1, 2]);
  assert.deepEqual(seg(r.mod.get(0)), [0, 0, 30, 0]);
  // yön korunur (ilk nesne sağdan sola çizilmiş)
  r = run([L(10, 0, 0, 0), L(5, 0, 20, 0)]);
  assert.deepEqual(seg(r.mod.get(0)), [20, 0, 0, 0]);
  // örtüşme kapalı: yalnız içerilen / çift silinir
  r = run([L(0, 0, 10, 0), L(5, 0, 20, 0), L(1, 0, 2, 0)], { overlap: false });
  assert.deepEqual(r.del, [2]); assert.equal(r.mod.size, 0);
  // eğik doğru ve paralel (eş doğrultulu olmayan) doğru birleşmez
  r = run([L(0, 0, 10, 10), L(5, 5, 20, 20), L(0, 1, 10, 11)]);
  assert.deepEqual(r.del, [1]); assert.deepEqual(seg(r.mod.get(0)), [0, 0, 20, 20]);
});

test('tolerans: kova sınırında da doğru karşılaştırır (eski yuvarlama hatası yok)', () => {
  // 1.4999999e-6 ve 1.5000001e-6 eski yöntemde farklı kovalara düşüyordu
  let r = run([L(1.4999999e-6, 0, 10, 0), L(1.5000001e-6, 0, 10, 0)]);
  assert.equal(r.del.length, 1);
  r = run([L(0, 0, 10, 0), L(0, 4e-7, 10, 4e-7)]);
  assert.equal(r.del.length, 1, 'tol içinde kaymış çift');
  r = run([L(0, 0, 10, 0), L(0, 5e-6, 10, 5e-6)]);
  assert.equal(r.del.length, 0, 'tol dışında');
  r = run([L(0, 0, 10, 0), L(0, 5e-6, 10, 5e-6)], { tol: 1e-5 });
  assert.equal(r.del.length, 1, 'büyük tolerans');
  assert.equal(normalizeOverkillOptions({ tol: -1 }).tol, 1e-6);
});

test('özellikler: farklı renk/katman çift sayılmaz; yok sayılırsa sayılır', () => {
  const a = L(0, 0, 10, 0, { colorIndex: 1 }), b = L(0, 0, 10, 0, { colorIndex: 3 }), c = L(0, 0, 10, 0, { layer: 'X' });
  assert.equal(run([a, b, c]).del.length, 0);
  assert.deepEqual(run([a, b, c], { ignore: ['color'] }).del, [1]);
  assert.deepEqual(run([a, b, c], { ignore: ['color', 'layer'] }).del.sort(), [1, 2]);
  // BYLAYER çizgi tipi: tanımsız / '' / BYLAYER aynı
  assert.equal(propKey(L(0, 0, 1, 1)), propKey(L(0, 0, 1, 1, { lineType: 'ByLayer' })));
  assert.notEqual(propKey(L(0, 0, 1, 1)), propKey(L(0, 0, 1, 1, { lineweight: 5 })));
  assert.equal(propKey(L(0, 0, 1, 1), ['lineweight']), propKey(L(0, 0, 1, 1, { lineweight: 5 }), ['lineweight']));
  assert.equal(IGNORE_PROPS.length, 9);
});

test('yay / daire: çift, dairenin içindeki yay, örtüşen yaylar, sarmalayan birleşim → daire', () => {
  let r = run([C(0, 0, 5), C(0, 0, 5 + 1e-7), A(0, 0, 5, 0, 1)]);
  assert.deepEqual(r.del.sort(), [1, 2]);
  assert.equal(r.counts.duplicate, 1); assert.equal(r.counts.contained, 1);
  r = run([A(0, 0, 5, 0, 1), A(0, 0, 5, 0.5, 2), A(0, 0, 5, 0.2, 0.3)]);
  assert.deepEqual(r.del.sort(), [1, 2]);
  assert.ok(near(r.mod.get(0).startAngle, 0) && near(r.mod.get(0).endAngle, 2));
  r = run([A(0, 0, 5, 0, 2), A(0, 0, 5, 1, 4), A(0, 0, 5, 3.5, 6.5)]);
  assert.equal(r.mod.get(0).type, 'CIRCLE');
  assert.equal(r.mod.get(0).startAngle, undefined);
  // 2π sınırını geçen yay (5.5 → 0.5) ile 0.3 → 1 yayı
  r = run([A(0, 0, 5, 5.5, 0.5), A(0, 0, 5, 0.3, 1)]);
  assert.deepEqual(r.del, [1]);
  assert.ok(near(r.mod.get(0).startAngle, 5.5) && near(r.mod.get(0).endAngle, 1));
  // uç uca: yalnız seçenekle; farklı yarıçap birleşmez
  assert.equal(run([A(0, 0, 5, 0, 1), A(0, 0, 5, 1, 2)]).del.length, 0);
  assert.equal(run([A(0, 0, 5, 0, 1), A(0, 0, 5, 1, 2)], { endToEnd: true }).del.length, 1);
  assert.equal(run([A(0, 0, 5, 0, 1), A(0, 0, 6, 0, 1)]).del.length, 0);
});

test('OCS: z=-1 yayı aynı geometrideki +Z yayıyla çifttir', () => {
  const up = A(10, 0, 5, 0, Math.PI / 2);
  // OCS (−Z): WCS x = −x, açılar π − e … π − s → merkez (−10 OCS) = 10 WCS
  const down = A(-10, 0, 5, Math.PI / 2, Math.PI, { extrusionDirection: { x: 0, y: 0, z: -1 } });
  assert.deepEqual(run([up, down]).del, [1]);
});

test('3B: z farklı doğrular birleşmez; eğimli 3B doğru yalnız birebir çiftse silinir', () => {
  const a = L(0, 0, 10, 0), b = { ...L(5, 0, 20, 0), startPoint: { x: 5, y: 0, z: 3 }, endPoint: { x: 20, y: 0, z: 3 } };
  assert.equal(run([a, b]).del.length, 0);
  const s = { ...L(0, 0, 10, 0), endPoint: { x: 10, y: 0, z: 5 } };
  assert.equal(run([s, structuredClone(s)]).del.length, 1);
});

test('polyline sadeleştirme: çakışan köşe, eş doğrultulu köşe, aynı daireli yaylar, kapalı başlangıç', () => {
  let r = simplifyPolylineVertices([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], false);
  assert.deepEqual(r.vertices.map((v) => [v.x, v.y]), [[0, 0], [10, 0], [10, 5]]);
  assert.equal(r.removed, 2);
  // geri dönüş (spike) kaldırılmaz
  r = simplifyPolylineVertices([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }], false);
  assert.equal(r.removed, 0);
  // iki çeyrek yay (aynı merkez, aynı yön) → yarım daire: bulge = tan(π/4) = 1
  const q = Math.tan(Math.PI / 8);
  r = simplifyPolylineVertices([{ x: 5, y: 0, bulge: q }, { x: 0, y: 5, bulge: q }, { x: -5, y: 0 }], false);
  assert.equal(r.vertices.length, 2); assert.ok(near(r.vertices[0].bulge, 1));
  // kapalı: başlangıç köşesi doğrunun ortasındaysa kaldırılır
  r = simplifyPolylineVertices([{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 0, y: 0 }], true);
  assert.deepEqual(r.vertices.map((v) => [v.x, v.y]).sort(), [[0, 0], [0, 2], [2, 0], [2, 2]]);
  // tolerans birikmesi: her köşe tek başına tol içinde ama toplam sapma tol dışında → hepsi silinmez
  // (parabol: ardışık üçlülerde sapma ~0,2e-6, uçtan uca kirişe göre 5e-6)
  const pts = []; for (let i = 0; i <= 10; i++) pts.push({ x: i, y: i * i * 0.2e-6 });
  r = simplifyPolylineVertices(pts, false, 1e-6);
  const out = r.vertices;
  assert.ok(out.length > 2, 'birikmiş sapma tek doğruya indirgenmemeli');
  for (let k = 0; k + 1 < out.length; k++) {
    const A0 = out[k], B0 = out[k + 1], dx = B0.x - A0.x, dy = B0.y - A0.y, Lk = Math.hypot(dx, dy);
    for (const v of pts) if (v.x > A0.x && v.x < B0.x) assert.ok(Math.abs((v.x - A0.x) * dy - (v.y - A0.y) * dx) / Lk <= 1e-6 + 1e-12, 'sapma tol içinde');
  }
  // genişlik farklı parçalar birleşmez (yok sayılmadıkça)
  const w = [{ x: 0, y: 0, startWidth: 1, endWidth: 1 }, { x: 5, y: 0, startWidth: 2, endWidth: 2 }, { x: 10, y: 0 }];
  assert.equal(simplifyPolylineVertices(w, false).removed, 0);
  assert.equal(simplifyPolylineVertices(w, false, 1e-6, { ignoreWidths: true }).removed, 1);
  assert.equal(simplifyPolyline(PL([[0, 0], [5, 0], [5, 5]])), null, 'değişiklik yoksa null');
  assert.equal(simplifyPolyline({ ...PL([[0, 0], [5, 0], [10, 0]]), vertices: [{ x: 0, y: 0, flag: 16 }, { x: 5, y: 0 }, { x: 10, y: 0 }] }), null, 'eğri uydurulmuş polyline');
});

test('polyline: yönü ters / başlangıcı kaymış çift; polyline parçasıyla çakışan LINE silinir; noBreak', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const a = PL(sq, true), b = PL([[10, 10], [10, 0], [0, 0], [0, 10]], true);
  let r = run([a, b]);
  assert.deepEqual(r.del, [1]);
  // yaylı açık polyline ve tersi
  const p = PL([[0, 0, 0.5], [10, 0, 0], [10, 5]]), rev = PL([[10, 5, 0], [10, 0, -0.5], [0, 0]]);
  assert.deepEqual(run([p, rev]).del, [1]);
  assert.deepEqual(run([p, PL([[10, 5, 0], [10, 0, 0.5], [0, 0]])]).del, [], 'bulge işareti farklı');
  // LINE polyline kenarının içinde
  r = run([a, L(2, 0, 8, 0), L(2, 0, 12, 0)]);
  assert.deepEqual(r.del, [1]);
  assert.equal(run([a, L(2, 0, 8, 0)], { plines: false }).del.length, 0);
  // noBreak: polyline sadeleşmez
  r = run([PL([[0, 0], [5, 0], [10, 0]])], { noBreak: true });
  assert.equal(r.mod.size, 0);
  r = run([PL([[0, 0], [5, 0], [10, 0]])]);
  assert.equal(r.mod.get(0).vertices.length, 2);
  assert.equal(r.counts.plineVerts, 1);
});

test('diğer türler: toleranslı birebir çift (handle/uid yok sayılır, öznitelik farkı sayılır)', () => {
  const T = (x, o = {}) => ({ type: 'TEXT', layer: '0', text: 'PRİZ', startPoint: { x, y: 1 }, textHeight: 2.5, handle: 'H' + x, uid: 'U' + x, ...o });
  assert.deepEqual(run([T(1), T(1 + 1e-7)]).del, [1]);
  assert.deepEqual(run([T(1), T(1, { text: 'X' })]).del, []);
  const I = (v) => ({ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0 }, rotation: 0, xScale: 1, yScale: 1, attribs: [{ tag: 'NO', text: v, handle: Math.random() }] });
  assert.deepEqual(run([I('1'), I('1')]).del, [1]);
  assert.deepEqual(run([I('1'), I('2')]).del, []);
  assert.ok(deepEqualTol({ a: 1, b: undefined }, { a: 1 + 1e-9 }, 1e-6));
  assert.ok(!deepEqualTol({ a: [1, 2] }, { a: [1] }, 1e-6));
  const pt = (x) => ({ type: 'POINT', layer: '0', position: { x, y: 0, z: 0 } });
  assert.deepEqual(run([pt(0), pt(1), pt(5e-7)]).del, [2]);
});

test('bozuk nesneler', () => {
  assert.ok(isDegenerate(L(1, 1, 1, 1)));
  assert.ok(isDegenerate(L(1, 1, 1 + 5e-7, 1)));
  assert.ok(!isDegenerate(L(0, 0, 1, 0)));
  assert.ok(isDegenerate(C(0, 0, 0)));
  assert.ok(isDegenerate(A(0, 0, 5, 1, 1 + 1e-8)));
  assert.ok(!isDegenerate(A(0, 0, 5, 1, 1)), 'başlangıç = bitiş: tam daire yayı');
  assert.ok(isDegenerate(PL([[2, 2], [2, 2]])));
  assert.ok(isDegenerate({ type: 'ELLIPSE', majorAxisEndPoint: { x: 0, y: 0 }, axisRatio: 1 }));
  assert.ok(isDegenerate({ type: 'SPLINE', controlPoints: [{ x: 1, y: 1 }] }));
  assert.ok(!isDegenerate({ type: 'TEXT', text: '' }), 'boş yazı OVERKILL değil, hijyen işi');
  const r = run([L(0, 0, 0, 0), L(0, 0, 1, 0)]);
  assert.deepEqual(r.del, [0]); assert.equal(r.counts.zero, 1);
});

test('belge: overkillPlan kilitli katmanı atlar, applyOverkillPlan tek geri alma adımı', () => {
  const doc = new CadDocument();
  doc.addLayer('KILITLI', '#fff', { locked: true });
  const ids = doc.addEntities('x', [L(0, 0, 10, 0), L(5, 0, 20, 0), L(0, 0, 10, 0, { layer: 'KILITLI' }), L(0, 0, 10, 0, { layer: 'KILITLI' })]);
  const plan = overkillPlan(doc, ids, {});
  assert.equal(plan.locked, 2);
  assert.deepEqual(plan.del, [ids[1]]);
  const u = doc.undoStack.length;
  assert.equal(applyOverkillPlan(doc, plan), 2);
  assert.equal(doc.undoStack.length, u + 1);
  assert.deepEqual(seg(doc.items.get(ids[0]).e), [0, 0, 20, 0]);
  assert.ok(!doc.items.has(ids[1]));
  doc.undo();
  assert.deepEqual(seg(doc.items.get(ids[0]).e), [0, 0, 10, 0]);
  assert.ok(doc.items.has(ids[1]));
  assert.match(overkillSummary(plan.counts), /birleştirilen/);
});

test('modify.js overkillIds: API ve eski varsayılan (yalnız çift + sıfır, renk yok sayılır)', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', [L(0, 0, 5, 5), L(5, 5, 0, 0, { colorIndex: 1 }), L(1, 1, 1, 1), L(2, 2, 3, 3), L(0, 0, 5, 5, { layer: 'B' })]);
  assert.deepEqual(overkillIds(doc, ids).sort(), [ids[1], ids[2]].sort());
  // yeni seçenekler de verilebilir
  assert.deepEqual(overkillIds(doc, ids, 1e-6, { contained: true }).sort(), [ids[1], ids[2], ids[3]].sort());
  assert.deepEqual(overkillIds(doc, ids, 1e-6, { ignore: ['color', 'layer'] }).sort(), [ids[1], ids[2], ids[4]].sort());
});

test('-OVERKILL ayrıştırma: seçenek harfleri, evet/hayır, özellik listesi', () => {
  assert.equal(parseOverkillOption(''), 'done');
  assert.equal(parseOverkillOption('d'), 'done');
  assert.equal(parseOverkillOption('I'), 'ignore');
  assert.equal(parseOverkillOption('o'), 'tol');
  assert.equal(parseOverkillOption('Polyline'), 'plines');
  assert.equal(parseOverkillOption('L'), 'overlap');
  assert.equal(parseOverkillOption('e'), 'endToEnd');
  assert.equal(parseOverkillOption('bloklar'), 'blocks');
  assert.equal(parseOverkillOption('X'), null);
  assert.equal(parseYesNo('evet'), true); assert.equal(parseYesNo('H'), false); assert.equal(parseYesNo('y'), true); assert.equal(parseYesNo('?'), null);
  assert.deepEqual(parseIgnoreList('renk, Katman'), ['color', 'layer']);
  assert.deepEqual(parseIgnoreList('LT,LW,çizgitipiölçeği'), ['linetype', 'lineweight', 'ltscale']);
  assert.equal(parseIgnoreList('*').length, 9);
  assert.deepEqual(parseIgnoreList('-'), []);
  assert.equal(parseIgnoreList('renk,foo'), null);
});

test('başarım: 20 000 doğruda tarama makul sürede', () => {
  const ents = [];
  for (let i = 0; i < 10000; i++) { const x = (i % 100) * 3, y = Math.floor(i / 100) * 3; ents.push(L(x, y, x + 2, y)); ents.push(L(x + 1, y, x + 2.5, y)); }
  const t0 = Date.now();
  const r = run(ents);
  assert.equal(r.del.length, 10000);
  assert.ok(Date.now() - t0 < budget(5000), `süre ${Date.now() - t0} ms`);
});

test('-OVERKILL AutoCAD harfleri: T kısmi örtüşme, A ilişkisellik; Ignore anahtar sözcükleri L/PL/M/T; seçim sözcükleri', () => {
  assert.equal(parseOverkillOption('T'), 'overlap');
  assert.equal(parseOverkillOption('L'), 'overlap', 'eski VoltCAD harfi geriye uyum');
  assert.equal(parseOverkillOption('A'), 'assoc');
  assert.equal(parseOverkillOption('P'), 'plines');
  assert.equal(parseOverkillOption('E'), 'endToEnd');
  assert.deepEqual(parseIgnoreList('L'), ['linetype']);
  assert.deepEqual(parseIgnoreList('PL'), ['plotstyle']);
  assert.deepEqual(parseIgnoreList('M'), ['material']);
  assert.deepEqual(parseIgnoreList('T,TR,LA,C,LTS,LW'), ['thickness', 'transparency', 'layer', 'color', 'ltscale', 'lineweight']);
  assert.deepEqual(parseIgnoreList('Ltype,PLotstyle,Material'), ['linetype', 'plotstyle', 'material']);
  assert.equal(parseIgnoreList('A').length, 9);
  assert.deepEqual(parseIgnoreList('N'), []);
  assert.equal(parseSelectWord('ALL'), 'all');
  assert.equal(parseSelectWord('tümü'), 'all');
  assert.equal(parseSelectWord(''), 'end');
  assert.equal(parseSelectWord('P'), 'previous');
  assert.equal(parseSelectWord('L'), 'last');
  assert.equal(parseSelectWord('zzz'), null);
});

test('başarım: uzun, örtüşen paralel doğrular (patlatılmış tarama) yaklaşık doğrusal sürede; eş doğrultulular yine bulunur', () => {
  const ents = [];
  for (let i = 0; i < 20000; i++) ents.push(L(i * 0.5, 0, i * 0.5 + 1000, 1000));
  let t0 = Date.now();
  let r = run(ents);
  assert.equal(r.del.length, 0);
  assert.ok(Date.now() - t0 < budget(1500), `süre ${Date.now() - t0} ms`);
  // aynı taşıyıcıda çok sayıda parça + her açıda içerilen doğru (kova sınırlarında da) hâlâ yakalanır
  const e2 = [];
  for (let i = 0; i < 5000; i++) e2.push(L(i * 2, i * 2, i * 2 + 3, i * 2 + 3)); // 45°, ardışıklar örtüşür
  for (let i = 0; i < 200; i++) { const a = (i / 200) * Math.PI, c = Math.cos(a), s = Math.sin(a); e2.push(L(-50, 100, -50 + 10 * c, 100 + 10 * s), L(-50 + 5 * c, 100 + 5 * s, -50 + 8 * c, 100 + 8 * s)); }
  t0 = Date.now();
  r = run(e2);
  assert.ok(Date.now() - t0 < budget(1500), `süre ${Date.now() - t0} ms`);
  assert.equal(r.counts.contained, 200, 'her açıdaki içerilen doğru silindi');
  assert.equal(r.counts.merged, 4999, '45° zincir tek doğruda birleşti');
});

test('geniş tolerans yön, açı, ölçek ve orana uygulanmaz: aynı noktadan geçen farklı XLINE, blok ve elips silinmez', () => {
  const X = (type, deg, x = 0) => ({ type, layer: '0', firstPoint: { x, y: 0, z: 0 }, unitDirection: { x: Math.cos(deg * Math.PI / 180), y: Math.sin(deg * Math.PI / 180), z: 0 } });
  const I = (o) => ({ type: 'INSERT', layer: '0', name: 'K', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
  const T = (o) => ({ type: 'TEXT', layer: '0', text: 'a', textHeight: 2, widthFactor: 1, startPoint: { x: 0, y: 0, z: 0 }, ...o });
  const E = (axisRatio) => ({ type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 50, y: 0, z: 0 }, axisRatio, startAngle: 0, endAngle: 2 * Math.PI });
  for (const [a, b] of [[X('XLINE', 0), X('XLINE', 90)], [X('RAY', 0), X('RAY', 2)], [I({}), I({ rotation: 0.9 })], [I({}), I({ xScale: 1.5 })], [T({}), T({ widthFactor: 0.8 })], [E(0.2), E(0.9)]]) {
    assert.deepEqual(run([a, b], { tol: 1 }).del, [], a.type);
    assert.deepEqual(run([a, structuredClone(a)], { tol: 1 }).del, [1], a.type);
  }
  assert.deepEqual(run([X('XLINE', 30), X('XLINE', 30, 0.5)], { tol: 1 }).del, [1]); // uzunluk toleransı baz noktasında sürer
});
