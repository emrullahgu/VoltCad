// Ü1.7 (ürünleşme planı §8.1): OSNAP AutoCAD eşliği — blok içi CEN/QUA/TAN, kesin INT (yay/daire/elips, spline yaklaşığı,
// görünür kesişim), INS/NOD/GCEN, Tab döngüsü, APERTURE/APBOX/AUTOSNAP, TT ve nokta süzgeçleri (.X .Y .XY …).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  conicShape, transformShape, insertShapes, itemShapes, shapeBox, lineEllipse, ellipseCurve, extIntersectionsAll, onShape, shapeIntersections,
  intersectionCands, quadPts, shapePointCands, polygonCentroid, gcenOf, snapCycleList, cycledSnap, snapKey, snapKeyIndex, hoverD, parseFilter, filterTake, filterNeed, filterPoint,
  parseOverride, parseModeList, maskKinds, endpointsOf, entityShapes, closestOn, tangentPts, ellPoint, OSMODE_BITS, SNAP_KINDS, SNAP_NAMES, SNAP_ABBR, glyphPath,
} from '../src/snaps.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { SYSVARS } from '../src/sysvars.js';
import { registry } from '../src/ext-api.js';
import { __osnap } from '../src/ext/osnap.js';

const TAU = Math.PI * 2;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearP = (p, q, eps = 1e-9) => { near(p[0], q[0], eps); near(p[1], q[1], eps); };
const hasP = (pts, q, eps = 1e-9) => assert.ok(pts.some((p) => Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps), `${JSON.stringify(q)} yok: ${JSON.stringify(pts)}`);
const seg = (a, b, inf = 0) => ({ t: 'seg', a, b, inf });
const circ = (c, r) => ({ t: 'arc', c, r, a0: 0, a1: TAU, full: true });
const ell = (c, m, ratio, u0 = 0, u1 = TAU, full = true) => ({ t: 'ell', c, m, ratio, u0, u1, full });
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

function mkEditor(doc = new CadDocument()) {
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {},
  };
  const msgs = [], prompts = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt: (p) => prompts.push(p), onTool() {} };
  return { ed: new Editor(app), doc, msgs, prompts };
}
const pointTool = (got) => ({ name: 'test', prompt: 'Nokta:', pts: [], onPoint(p) { got.push([p[0], p[1]]); } });

// ---------------- afin dönüşüm ----------------
test('konik: daire eşit ölçek + dönmede daire, eşit olmayan ölçekte asal eksenli elips; aynada yay yönü korunur', () => {
  const c = circ([0, 0], 1);
  const a = transformShape(c, [0, 2, -2, 0, 5, 5]); // 90° döndür, 2× büyüt
  assert.equal(a.t, 'arc'); assert.equal(a.full, true); near(a.r, 2); nearP(a.c, [5, 5]);
  const e = transformShape(c, [3, 0, 0, 1, 0, 0]);
  assert.equal(e.t, 'ell'); nearP(e.m, [3, 0]); near(e.ratio, 1 / 3);
  // döndürülmüş + eğik ölçek: asal yarı eksenler korunur (eksen uçları elips üzerinde ve |m| en büyük)
  const sk = transformShape(c, [2, 1, 0.5, 1, 0, 0]);
  for (let i = 0; i < 16; i++) {
    const u = (i / 16) * TAU, p = [2 * Math.cos(u) + 0.5 * Math.sin(u), Math.cos(u) + Math.sin(u)];
    assert.ok(Math.hypot(p[0], p[1]) <= Math.hypot(sk.m[0], sk.m[1]) + 1e-9);
    near(closestOn(sk, p).d, 0, 1e-6);
  }
  // çeyrek yay (0..90°), x aynası → 90..180°
  const q = { t: 'arc', c: [0, 0], r: 1, a0: 0, a1: Math.PI / 2, full: false };
  const m = transformShape(q, [-1, 0, 0, 1, 0, 0]);
  const ends = endpointsOf(m); hasP(ends, [0, 1]); hasP(ends, [-1, 0]);
  // çeyrek yay, x 2× ve ayna: elips yayının uçları dönüşmüş uçlar
  const me = transformShape(q, [-2, 0, 0, 1, 0, 0]);
  assert.equal(me.t, 'ell'); const e2 = endpointsOf(me); hasP(e2, [-2, 0]); hasP(e2, [0, 1]);
  assert.equal(conicShape([0, 0], [1, 0], [2, 0], 0, 1, false), null, 'yassılmış');
});

test('elips dönüşümü: eksen uçları ve parametre aralığı dönüşmüş noktalara gider', () => {
  const e = ell([1, 2], [2, 0], 0.5, 0.3, 2.1, false);
  const M = [0.7, -0.4, 1.1, 0.9, 3, -1];
  const te = transformShape(e, M);
  const ap = (p) => [M[0] * p[0] + M[2] * p[1] + M[4], M[1] * p[0] + M[3] * p[1] + M[5]];
  const [a, b] = endpointsOf(e).map(ap), te2 = endpointsOf(te);
  hasP(te2, a, 1e-9); hasP(te2, b, 1e-9);
  const mid = ap(ellPoint(e, 1.2));
  near(closestOn(te, mid).d, 0, 1e-6);
});

// ---------------- blok içi şekiller ----------------
const blocks = () => new Map([
  ['S', { name: 'S', basePoint: { x: 0, y: 0 }, entities: [
    { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 },
    { type: 'LINE', layer: '0', startPoint: { x: -1, y: 0 }, endPoint: { x: 1, y: 0 } },
    { type: 'ARC', layer: '0', center: { x: 3, y: 0 }, radius: 1, startAngle: 0, endAngle: Math.PI },
    { type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, text: 'A', textHeight: 1 },
    { type: 'HATCH', layer: '0', boundaryPaths: [] },
  ] }],
  ['N', { name: 'N', basePoint: { x: 10, y: 0 }, entities: [{ type: 'INSERT', layer: '0', name: 'S', insertionPoint: { x: 10, y: 0 }, xScale: 2, yScale: 2 }] }],
  ['P', { name: 'P', basePoint: { x: 0, y: 0 }, entities: [{ type: 'SPLINE', layer: '0', degreeOfSplineCurve: 3, controlPoints: [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 0 }], knotValues: [0, 0, 0, 0, 1, 1, 1, 1] }] }],
]);

test('INSERT şekilleri: ölçek/dönme/taban noktası, iç içe blok, dizi, tarama/yazı atlanır, spline yaklaşık', () => {
  const B = blocks();
  const sh = insertShapes({ type: 'INSERT', name: 'S', insertionPoint: { x: 50, y: 50 }, xScale: 4, yScale: 2, rotation: 0 }, B);
  assert.equal(sh.length, 3, 'daire + çizgi + yay; yazı ve tarama yok');
  const [c, l, a] = sh.map((s) => s.sh);
  assert.equal(c.t, 'ell'); nearP(c.c, [50, 50]); nearP(c.m, [4, 0]); near(c.ratio, 0.5);
  nearP(l.a, [46, 50]); nearP(l.b, [54, 50]);
  assert.equal(a.t, 'ell'); hasP(endpointsOf(a), [66, 50]); hasP(endpointsOf(a), [58, 50]);
  assert.deepEqual(sh.map((s) => s.sid), ['0', '1', '2']);
  // döndürülmüş eşit ölçek: daire kalır
  const r = insertShapes({ type: 'INSERT', name: 'S', insertionPoint: { x: 0, y: 0 }, xScale: 3, yScale: 3, rotation: Math.PI / 2 }, B);
  assert.equal(r[0].sh.t, 'arc'); near(r[0].sh.r, 3); hasP(endpointsOf(r[2].sh), [0, 6]);
  // iç içe: N(taban 10,0) içinde S 2× (10,0)'da; N (0,0)'a → S merkezi (0,0), yarıçap 2
  const n = insertShapes({ type: 'INSERT', name: 'N', insertionPoint: { x: 0, y: 0 } }, B);
  nearP(n[0].sh.c, [0, 0]); near(n[0].sh.r, 2); assert.equal(n[0].sid, '0.0');
  // dizi: 2 sütun
  const d = insertShapes({ type: 'INSERT', name: 'S', insertionPoint: { x: 0, y: 0 }, columnCount: 2, columnSpacing: 10 }, B);
  assert.equal(d.length, 6); nearP(d[3].sh.c, [10, 0]); assert.ok(d[3].sid.endsWith('@0,1'));
  // OCS aynası (Z −1)
  const f = insertShapes({ type: 'INSERT', name: 'S', insertionPoint: { x: 5, y: 0 }, extrusionDirection: { x: 0, y: 0, z: -1 } }, B);
  nearP(f[0].sh.c, [-5, 0]);
  // spline yaklaşık parçalar
  const p = insertShapes({ type: 'INSERT', name: 'P', insertionPoint: { x: 0, y: 0 } }, B);
  assert.ok(p.length > 3 && p.every((s) => s.sh.t === 'seg' && s.sh.approx));
  // döngüsel blok ve bilinmeyen blok güvenli
  const C = new Map([['C', { name: 'C', entities: [{ type: 'INSERT', name: 'C', insertionPoint: { x: 1, y: 0 } }, L(0, 0, 1, 0)] }]]);
  assert.equal(insertShapes({ type: 'INSERT', name: 'C', insertionPoint: { x: 0, y: 0 } }, C).length, 1);
  assert.equal(itemShapes({ type: 'INSERT', name: 'YOK', insertionPoint: { x: 0, y: 0 } }, B), null);
  assert.equal(itemShapes({ type: 'INSERT', name: 'S', insertionPoint: { x: 0, y: 0 }, _xclip: {} }, B), null, 'XCLIP: kırpılmış ilkeller');
  assert.deepEqual(itemShapes(L(0, 0, 1, 0), B), [{ sh: seg([0, 0], [1, 0]) }]);
  assert.deepEqual(shapeBox(seg([3, 1], [0, 4])), [0, 1, 3, 4]);
});

// ---------------- kesin kesişim ----------------
test('kesin kesişim: doğru–elips (afin), elips–daire ve elips–elips (sayısal), sınırlı kapsam süzgeci', () => {
  const e = ell([0, 0], [2, 0], 0.5);
  const le = lineEllipse([-5, 0], [5, 0], e); hasP(le, [2, 0]); hasP(le, [-2, 0]);
  const d = lineEllipse([0, 0.5], [1, 0.5], e); // y = 0,5: x²/4 + 0,25 = 1 → x = ±√3
  hasP(d, [Math.sqrt(3), 0.5]); hasP(d, [-Math.sqrt(3), 0.5]);
  const ec = ellipseCurve(e, circ([0, 0], 1.5)); // x²/4 + y² = 1, x² + y² = 2,25 → x² = 5/3
  assert.equal(ec.length, 4);
  hasP(ec, [Math.sqrt(5 / 3), Math.sqrt(2.25 - 5 / 3)], 1e-9);
  const ee = extIntersectionsAll(e, ell([0, 0], [0, 2], 0.5)); // eşit, 90° dönük elipsler: |x| = |y| = 2/√5
  assert.equal(ee.length, 4); hasP(ee, [2 / Math.sqrt(5), 2 / Math.sqrt(5)], 1e-9);
  // sınırlı: yarım yay (üst) ile doğru parçası
  const top = { t: 'arc', c: [5, 0], r: 2, a0: 0, a1: Math.PI, full: false };
  const si = shapeIntersections(seg([0, 1], [10, 1]), top);
  assert.equal(si.length, 2); hasP(si, [5 + Math.sqrt(3), 1]);
  assert.equal(shapeIntersections(seg([0, -1], [10, -1]), top).length, 0, 'alt yarı kapsam dışı');
  assert.equal(shapeIntersections(seg([0, 1], [4, 1]), top).length, 1, 'parça kısa');
  // yarım elips yayı
  const he = ell([0, 0], [2, 0], 0.5, 0, Math.PI, false);
  assert.equal(shapeIntersections(seg([0, -3], [0, 3]), he).length, 1);
  assert.ok(onShape(seg([0, 0], [1, 0], 1), [5, 0]) && !onShape(seg([0, 0], [1, 0]), [5, 0]));
});

test('INT adayları: daire–doğru kesin (kiriş değil); aynı polyline köşesi atlanır, farklı nesnelerin köşesi kalır', () => {
  const c = circ([0, 0], 5), l = seg([-10, 3], [10, 3]);
  const got = intersectionCands([{ sh: c, id: 1 }, { sh: l, id: 2 }], [4.1, 3.1], 1);
  assert.equal(got.length, 1); nearP([got[0].x, got[0].y], [4, 3]); assert.equal(got[0].k, 'int');
  const a = seg([0, 0], [10, 0]), b = seg([10, 0], [10, 10]);
  assert.equal(intersectionCands([{ sh: a, sid: 7 }, { sh: b, sid: 7 }], [10, 0.2], 1).length, 0, 'aynı polyline köşesi');
  assert.equal(intersectionCands([{ sh: a, sid: '7:0' }, { sh: b, sid: '7:1' }], [10, 0.2], 1).length, 1, 'blok içi ayrı çizgiler');
  // spline yaklaşığı (kiriş parçaları) doğruyla kesişir
  const chords = [seg([0, 0], [1, 1], 0), seg([1, 1], [2, 1.5])].map((sh) => ({ sh, sid: 9 }));
  const x = intersectionCands([...chords, { sh: seg([0.5, -1], [0.5, 3]), sid: 10 }], [0.5, 0.5], 1);
  assert.equal(x.length, 1); nearP([x[0].x, x[0].y], [0.5, 0.5]);
});

// ---------------- merkez / çeyrek / GCEN ----------------
test('CEN imleç eğri üzerindeyken önerilir; QUA yay kapsamında; blok yayının ortası; GCEN çokgen ağırlık merkezi', () => {
  const c = circ([0, 0], 10), q = [0.2, 10.1];
  const cands = shapePointCands([{ sh: c, d: 0.1 }], q, 1);
  const cen = cands.find((v) => v.k === 'center'); assert.ok(cen); assert.ok(cen.d < 1 && cen.d > 0.999); nearP([cen.x, cen.y], [0, 0]);
  const qua = cands.find((v) => v.k === 'quad'); nearP([qua.x, qua.y], [0, 10]); assert.ok(qua.d < cen.d, 'çeyrek merkezden önce');
  const arc = { t: 'arc', c: [0, 0], r: 1, a0: Math.PI / 4, a1: (3 * Math.PI) / 4, full: false };
  assert.deepEqual(quadPts(arc).map((p) => p.map((v) => +v.toFixed(12))), [[0, 1]]);
  assert.equal(quadPts(ell([0, 0], [2, 0], 0.5)).length, 4);
  const m = shapePointCands([{ sh: arc, d: 0, blk: true }], [0, 1], 0.5, (k) => k === 'mid');
  assert.equal(m.length, 1); nearP([m[0].x, m[0].y], [0, 1]);
  assert.equal(shapePointCands([{ sh: arc, d: 0, blk: false }], [0, 1], 0.5, (k) => k === 'mid').length, 0);
  assert.equal(shapePointCands([{ sh: c, d: 0.1 }], q, 1, (k) => k !== 'center').some((v) => v.k === 'center'), false);
  nearP(polygonCentroid([0, 0, 4, 0, 4, 2, 0, 2]), [2, 1]);
  nearP(polygonCentroid([0, 0, 4, 0, 4, 2, 0, 2, 0, 0]), [2, 1]);
  nearP(polygonCentroid([0, 0, 6, 0, 0, 6]), [2, 2]); // üçgen
  assert.equal(polygonCentroid([0, 0, 1, 1, 2, 2]), null);
  const pl = { type: 'LWPOLYLINE', flag: 1, vertices: [] };
  nearP(gcenOf(pl, [{ t: 'pl', pts: [0, 0, 4, 0, 4, 2, 0, 2], closed: true }]), [2, 1]);
  assert.equal(gcenOf({ ...pl, flag: 0 }, [{ t: 'pl', pts: [0, 0, 4, 0, 4, 2, 0, 2] }]), null, 'açık polyline');
});

// ---------------- sözcükler ----------------
test('nokta süzgeçleri ve TT/GCEN sözcükleri; OSMODE 1024 = GCEN', () => {
  assert.equal(parseFilter('.x'), 'x'); assert.equal(parseFilter('_.XY'), 'xy'); assert.equal(parseFilter('.YZ'), 'yz');
  assert.equal(parseFilter('.Q'), null); assert.equal(parseFilter('.5'), null); assert.equal(parseFilter('X'), null);
  assert.deepEqual(parseOverride('.X'), { filter: 'x' });
  assert.deepEqual(parseOverride('tt'), { chain: 'tt' });
  assert.deepEqual(parseOverride('_GCEN'), { kind: 'gcen' });
  assert.equal(parseOverride('.5'), null, 'ondalık sayı süzgeç değil');
  assert.equal(OSMODE_BITS.gcen, 1024);
  assert.equal(parseModeList('END,GCEN'), 1025);
  assert.ok(maskKinds(1024).has('gcen'));
  assert.ok(SNAP_KINDS.includes('gcen') && SNAP_NAMES.gcen && SNAP_ABBR.gcen === 'GCEN');
  let n = 0; glyphPath(new Proxy({}, { get: () => () => { n++; } }), 'gcen', 0, 0); assert.ok(n > 3);
  // .X → (need YZ) → nokta; .XY → (need Z); .Z → (need XY)
  let acc = filterTake({}, 'x', [5, 7]);
  assert.equal(filterNeed(acc), 'YZ'); assert.equal(filterPoint(acc), null);
  acc = filterTake(acc, filterNeed(acc).toLowerCase(), [1, 9]);
  assert.deepEqual(filterPoint(acc), [5, 9]); assert.equal(filterNeed(acc), '');
  assert.equal(filterNeed(filterTake({}, 'xy', [1, 2])), 'Z');
  assert.equal(filterNeed(filterTake({}, 'z', [1, 2])), 'XY');
});

// ---------------- Tab döngüsü listesi ----------------
test('Tab listesi: uzaklık sırası, aynı yerde tek aday; döngü sarar', () => {
  const list = snapCycleList([{ x: 1, y: 0, k: 'end', d: 0.5 }, { x: 0, y: 0, k: 'int', d: 0.2 }, { x: 1, y: 0, k: 'int', d: 0.4 }, { x: 2, y: 0, k: 'center', d: 0.9 }, { x: NaN, y: 0, k: 'end', d: 0.1 }]);
  assert.deepEqual(list.map((c) => c.k), ['int', 'int', 'center']);
  assert.equal(cycledSnap(list, 4).k, 'int'); assert.equal(cycledSnap(list, -1).k, 'center'); assert.equal(cycledSnap([], 1), null);
});

// ---------------- düzenleyici bütünleşik ----------------
function blockDoc() {
  const doc = new CadDocument();
  for (const [k, v] of blocks()) doc.blocks.set(k, v);
  doc.addEntities('x', [
    { type: 'INSERT', layer: '0', name: 'S', insertionPoint: { x: 50, y: 50 }, xScale: 4, yScale: 2 },
    L(0, 0, 100, 0),
    { type: 'CIRCLE', layer: '0', center: { x: 20, y: 0 }, radius: 5 },
    { type: 'POINT', layer: '0', position: { x: 80, y: 30 } },
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 20 }, { x: 10, y: 20 }, { x: 10, y: 30 }, { x: 0, y: 30 }] },
  ]);
  return doc;
}

test('findSnap: daire–doğru INT tam kesişimde (kiriş yaklaşığı değil), blok içi elipsin merkezi/çeyreği, NOD, GCEN', () => {
  const { ed } = mkEditor(blockDoc());
  ed.tool = pointTool([]);
  const i = ed.findSnap(15.2, 0.3, 2);
  assert.equal(i.k, 'int'); assert.equal(i.x, 15); near(i.y, 0, 1e-12);
  ed.snapFilter = (k) => k === 'center';
  const c = ed.findSnap(54.1, 50.3, 1); // blok içi daire (elips) eğrisinin üzerinde
  assert.equal(c.k, 'center'); nearP([c.x, c.y], [50, 50]);
  ed.snapFilter = (k) => k === 'quad';
  const q = ed.findSnap(50.3, 51.8, 1);
  assert.equal(q.k, 'quad'); nearP([q.x, q.y], [50, 52]);
  ed.snapFilter = (k) => k === 'node';
  const n = ed.findSnap(80.2, 30.1, 1); assert.equal(n.k, 'node');
  ed.snapFilter = (k) => k === 'end';
  assert.equal(ed.findSnap(80.2, 30.1, 1), null, 'nokta nesnesi END vermez');
  ed.snapFilter = (k) => k === 'gcen';
  const g = ed.findSnap(10.2, 26, 1); // kapalı polyline kenarının üzerinde → ağırlık merkezi
  assert.equal(g.k, 'gcen'); nearP([g.x, g.y], [5, 25]);
});

test('Tab döngüsü: imleç yerinde kaldıkça sıradaki aday; uzaklaşınca sıfırlanır', () => {
  const { ed } = mkEditor(blockDoc());
  ed.tool = pointTool([]);
  ed.updateCursor(15.2, 0.3);
  assert.equal(ed.snap.k, 'int');
  assert.ok(ed.snapCands.length >= 3, `aday sayısı ${ed.snapCands.length}`);
  const first = ed.snap;
  assert.equal(ed.cycleSnap(), true);
  assert.notDeepEqual([ed.snap.x, ed.snap.y], [first.x, first.y]);
  assert.deepEqual(ed.cursor, [ed.snap.x, ed.snap.y]);
  for (let k = 1; k < ed.snapCands.length; k++) ed.cycleSnap();
  assert.deepEqual([ed.snap.x, ed.snap.y], [first.x, first.y], 'tam tur başa döner');
  ed.cycleSnap(-1); assert.notDeepEqual([ed.snap.x, ed.snap.y], [first.x, first.y]);
  ed.updateCursor(15.2 + 40, 0.3); // açıklıktan (10 px) uzak
  assert.equal(ed.snapCycle, null);
  ed.tool = null; ed.updateCursor(15.2, 0.3);
  assert.equal(ed.cycleSnap(), false, 'araç yokken yakalama adayı yok');
});

test('APERTURE / APBOX / AUTOSNAP: açıklık yakalama toleransıdır; mıknatıs kapalıyken imleç kalır, tıklama yakalanan noktayı verir', () => {
  const { ed } = mkEditor(blockDoc()), app = ed.app;
  SYSVARS.bindContext({ editor: ed, app, doc: ed.doc });
  try {
    ed.tool = pointTool([]);
    assert.equal(SYSVARS.get('APERTURE'), 10);
    SYSVARS.set('APERTURE', 3);
    assert.equal(ed.aperture, 3);
    ed.updateCursor(15, 5); // kesişim 5 px uzakta: açıklık 3 → yok
    assert.ok(!ed.snap || ed.snap.k !== 'int');
    SYSVARS.set('APERTURE', 10);
    assert.throws(() => SYSVARS.set('APERTURE', 0));
    assert.equal(SYSVARS.get('APBOX'), 0); SYSVARS.set('APBOX', 1); assert.equal(ed.apbox, true);
    ed.polar = false; ed.otrack = false;
    assert.equal(SYSVARS.get('AUTOSNAP'), 39);
    SYSVARS.set('AUTOSNAP', 39 & ~4); // mıknatıs kapalı
    assert.equal(ed.magnet(), false);
    ed.updateCursor(15.2, 0.3);
    assert.equal(ed.snap.k, 'int');
    assert.deepEqual(ed.cursor, [15.2, 0.3], 'imleç yakalama noktasına sıçramaz');
    assert.deepEqual(ed.point(), [15, ed.snap.y], 'tıklama yakalanan noktayı verir');
    SYSVARS.set('AUTOSNAP', 63);
    assert.equal(ed.autosnapBits, 39); assert.equal(ed.polar, true); assert.equal(ed.otrack, true);
  } finally { SYSVARS.bindContext(null); }
});

test('TT geçici iz noktası OTRACK kapalıyken de hizalar; araç bitince silinir', () => {
  const { ed } = mkEditor(new CadDocument());
  const got = [];
  ed.tool = pointTool(got);
  ed.otrack = false; ed.polar = false;
  assert.equal(__osnap.inputHook(ed, 'TT'), true);
  ed.tool.onPoint([10, 20]);
  assert.deepEqual(got, [], 'TT noktası araca verilmez');
  assert.ok(ed.tracks.some((q) => q.tmp && q.x === 10 && q.y === 20));
  ed.updateCursor(13, 50);
  assert.equal(ed.cursor[0], 10, 'düşey hizaya kenetlenir'); assert.ok(ed.trackHit?.bx);
  ed.tool.onPoint(ed.point());
  assert.deepEqual(got, [[10, 50]]);
  ed.finishTool();
  assert.deepEqual(ed.tracks, []);
});

test('nokta süzgeci: .X sonra (YZ gerekli) noktası → X birinciden, Y ikinciden; .XY sonra (Z gerekli)', () => {
  const { ed, prompts } = mkEditor(new CadDocument());
  const got = [];
  ed.tool = pointTool(got);
  assert.equal(__osnap.inputHook(ed, '.X'), true);
  assert.match(prompts.at(-1), /^\.X/);
  ed.tool.onPoint([5, 7]);
  assert.deepEqual(got, []);
  assert.match(prompts.at(-1), /YZ/);
  ed.tool.onPoint([1, 9]);
  assert.deepEqual(got, [[5, 9]]);
  // .XY → Z istenir, sonraki giriş tamamlar
  __osnap.inputHook(ed, '.XY');
  ed.tool.onPoint([3, 4]);
  assert.match(prompts.at(-1), /\(Z/);
  ed.tool.onPoint([100, 100]);
  assert.deepEqual(got.at(-1), [3, 4]);
  // .Y + (XZ gerekli) sırasında .X yazılabilir: X ikinci noktadan, sonra Z
  __osnap.inputHook(ed, '.Y'); ed.tool.onPoint([0, 2]);
  __osnap.inputHook(ed, '.X'); ed.tool.onPoint([8, 0]);
  assert.match(prompts.at(-1), /\(Z/);
  ed.tool.onPoint([0, 0]);
  assert.deepEqual(got.at(-1), [8, 2]);
  // r6: FROM sürerken süzgeç iç içe çalışır (AutoCAD), FROM düşmez
  __osnap.inputHook(ed, 'FROM');
  assert.equal(__osnap.inputHook(ed, '.X'), true);
  assert.equal(__osnap.st.chain.type, 'filter'); assert.equal(__osnap.st.chain.up.type, 'from');
  __osnap.reset(ed);
});

test('M2P ve FROM akışı (Shift+sağ tık menüsündekiyle aynı yol)', () => {
  const { ed } = mkEditor(new CadDocument());
  const got = [];
  ed.tool = pointTool(got);
  ed.tool.base = () => null;
  __osnap.inputHook(ed, 'M2P'); ed.tool.onPoint([0, 0]); ed.tool.onPoint([10, 4]);
  assert.deepEqual(got, [[5, 2]]);
  __osnap.inputHook(ed, 'FROM'); ed.tool.onPoint([100, 100]);
  assert.deepEqual(ed.tool.base(), [100, 100], 'öteleme FROM tabanından');
  ed.tool.onPoint([103, 104]);
  assert.deepEqual(got.at(-1), [103, 104]);
  __osnap.reset(ed);
});

test('komutlar: DSETTINGS/DS/SE ayrı (son sekme), OSNAP/OS/DDOSNAP nesne yakalama sekmesi', () => {
  for (const a of ['DSETTINGS', 'DS', 'SE', 'DDRMODES']) assert.equal(registry.commands[a], 'dsettingsdlg', a);
  for (const a of ['OSNAP', 'OS', 'DDOSNAP']) assert.equal(registry.commands[a], 'osnapdlg', a);
  assert.equal(registry.commands['-OSNAP'], 'osnapcmd');
  assert.equal(typeof registry.actions.dsettingsdlg, 'function');
});

test('blok içi TAN: son noktadan bloktaki daireye teğet (şekiller çekirdekten)', () => {
  const doc = new CadDocument();
  doc.blocks.set('K', { name: 'K', basePoint: { x: 0, y: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 }] });
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'K', insertionPoint: { x: 10, y: 0 }, xScale: 5, yScale: 5 }]);
  const { ed } = mkEditor(doc);
  ed.tool = { ...pointTool([]), base: () => [0, 0] };
  const shp = ed.snapShapes(13, 4, 1);
  assert.equal(shp.length, 1); assert.equal(shp[0].blk, true); assert.equal(shp[0].sh.t, 'arc');
  const tp = tangentPts(shp[0].sh, [0, 0]);
  hasP(tp, [7.5, 10 * Math.sqrt(3) / 4], 1e-9);
  // eklentinin aday toplayıcısı (TAN etkin, son nokta (0,0))
  __osnap.st.mask = OSMODE_BITS.tan; __osnap.st.tool = ed.tool;
  const all = [];
  const best = __osnap.snapExtra(ed, 7.6, 4.4, 1, null, 1, all);
  assert.equal(best?.k, 'tan'); nearP([best.x, best.y], [7.5, 10 * Math.sqrt(3) / 4], 1e-9);
  assert.ok(all.some((c) => c.k === 'tan'));
  __osnap.reset(ed);
});

// ---------------- inceleme düzeltmeleri ----------------
test('eğri üzerindeki CEN açıklıktaki uç/çeyrek/kesişimin gerisinde kalır (AutoCAD); merkez açıklıktaysa gerçek uzaklık', () => {
  const tol = 1, arc = { t: 'arc', c: [0, 0], r: 10, a0: 0, a1: Math.PI / 2, full: false };
  const a = Math.asin(0.7 / 10), q = [10 * Math.cos(a), 10 * Math.sin(a)]; // yay üzerinde, uca ~0,70
  const cands = shapePointCands([{ sh: arc, d: 0 }], q, tol);
  const cen = cands.find((v) => v.k === 'center'), qua = cands.find((v) => v.k === 'quad');
  assert.ok(cen.far && cen.d < tol && cen.d >= hoverD(tol)); assert.ok(qua.d < cen.d, 'QUA önce'); // r6: uzak noktalar kendi aralarında yakından uzağa
  const close = shapePointCands([{ sh: circ([0, 0], 0.5), d: 0 }], [0.5, 0], tol).find((v) => v.k === 'center');
  near(close.d, 0.5);
  // düzenleyici: yay ucu (END) 0,7·tol uzakta → END; doğru/daire kesişimi 0,6·tol uzakta → INT
  const doc = new CadDocument();
  doc.addEntities('x', [
    { type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: 90 },
    { type: 'CIRCLE', layer: '0', center: { x: 100, y: 0 }, radius: 10 },
    L(80, 0, 120, 0),
  ]);
  const { ed } = mkEditor(doc);
  ed.tool = pointTool([]);
  ed.snapFilter = (k) => ['end', 'center', 'int', 'ext'].includes(k); // OSMODE 4133
  const e = ed.findSnap(q[0], q[1], tol);
  assert.equal(e.k, 'end'); nearP([e.x, e.y], [10, 0], 1e-9);
  const ia = Math.asin(0.6 / 10), iq = [100 + 10 * Math.cos(ia), 10 * Math.sin(ia)]; // dairede, (110,0) kesişimine ~0,6
  const i = ed.findSnap(iq[0], iq[1], tol);
  assert.equal(i.k, 'int'); nearP([i.x, i.y], [110, 0], 1e-9);
  assert.ok(ed.snapCands.some((c) => c.k === 'center'), 'merkez Tab listesinde kalır');
  const c = ed.findSnap(100 + 10 * Math.cos(1), 10 * Math.sin(1), tol); // eğride, açıklıkta başka nokta yok
  assert.equal(c.k, 'center');
  // GCEN de kenardayken köşe (END) gerisinde
  const d2 = new CadDocument();
  d2.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }]);
  const { ed: e2 } = mkEditor(d2);
  e2.tool = pointTool([]);
  e2.snapFilter = (k) => k === 'end' || k === 'gcen';
  assert.equal(e2.findSnap(10, 0.7, 1).k, 'end');
  assert.equal(e2.findSnap(10, 5, 1).k, 'gcen');
});

test('5000 şekli aşan blok: şekiller kesilmez, yakalama tüm ilkellere döner (son çizgilerde de INT)', () => {
  const ents = [];
  for (let k = 0; k < 6000; k++) ents.push(L(k, 0, k, 10));
  const B = new Map([['BIG', { name: 'BIG', basePoint: { x: 0, y: 0 }, entities: ents }]]);
  const ins = { type: 'INSERT', layer: '0', name: 'BIG', insertionPoint: { x: 0, y: 0 } };
  const sh = insertShapes(ins, B);
  assert.equal(sh.length, 5000); assert.equal(sh.truncated, true);
  assert.equal(itemShapes(ins, B), null, 'kesilmiş: tessellate edilmiş ilkeller kullanılır');
  assert.equal(insertShapes(ins, B, { max: 7000 }).truncated, undefined);
  const doc = new CadDocument();
  doc.blocks.set('BIG', B.get('BIG'));
  doc.addEntities('x', [ins, L(5000, 5, 6000, 5)]);
  const { ed } = mkEditor(doc);
  ed.tool = pointTool([]);
  ed.snapFilter = (k) => k === 'int';
  const i = ed.findSnap(5900.2, 5.1, 0.5);
  assert.ok(i && i.k === 'int', JSON.stringify(i)); nearP([i.x, i.y], [5900, 5], 1e-9);
});

test('blok içi nesnenin katmanı kapalı/donuksa şekli yakalanmaz; 0 katmanı INSERT katmanını devralır', () => {
  const B = new Map([
    ['H', { name: 'H', basePoint: { x: 0, y: 0 }, entities: [
      { type: 'CIRCLE', layer: 'HID', center: { x: 0, y: 0 }, radius: 1 },
      { type: 'CIRCLE', layer: '0', center: { x: 10, y: 0 }, radius: 1 },
      { type: 'INSERT', layer: 'HID', name: 'K', insertionPoint: { x: 20, y: 0 } },
    ] }],
    ['K', { name: 'K', basePoint: { x: 0, y: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 }] }],
  ]);
  const sh = insertShapes({ type: 'INSERT', layer: 'A', name: 'H', insertionPoint: { x: 0, y: 0 } }, B);
  assert.deepEqual(sh.map((s) => s.layer), ['HID', 'A', 'HID'], 'iç içe INSERT katmanı 0 katmanına geçer');
  const doc = new CadDocument();
  for (const [k, v] of B) doc.blocks.set(k, v);
  doc.layers.set('HID', { name: 'HID', off: true });
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'H', insertionPoint: { x: 0, y: 0 } }]);
  const { ed } = mkEditor(doc);
  ed.tool = pointTool([]);
  ed.snapFilter = (k) => k === 'center' || k === 'quad';
  assert.equal(ed.findSnap(1, 0.1, 0.5), null, 'kapalı katmandaki daire');
  assert.equal(ed.findSnap(21, 0.1, 0.5), null, 'kapalı katmandaki iç içe bloğun 0 katmanlı dairesi');
  assert.equal(ed.findSnap(11, 0.1, 0.5)?.k, 'quad');
  doc.layers.get('HID').off = false; doc.layers.get('HID').frozen = true;
  ed._shq = null;
  assert.equal(ed.findSnap(1, 0.1, 0.5), null, 'donuk katman');
  doc.layers.get('HID').frozen = false;
  assert.equal(ed.findSnap(1, 0.1, 0.5)?.k, 'quad', 'katman açılınca (önbellek yeniden kurulmadan) yakalanır');
});

test('TT yalnız sonraki nokta için geçerlidir; OTRACK edinimi TT noktasını düşürmez', () => {
  const { ed } = mkEditor(new CadDocument());
  const got = [];
  ed.tool = pointTool(got);
  ed.otrack = false; ed.polar = false;
  __osnap.inputHook(ed, 'TT');
  ed.tool.onPoint([10, 20]);
  ed.updateCursor(13, 50);
  ed.tool.onPoint(ed.point());
  assert.deepEqual(got, [[10, 50]]);
  assert.equal(ed.tracks.some((q) => q.tmp), false, 'TT kullanıldıktan sonra silinir');
  ed.updateCursor(13, 70);
  assert.equal(ed.cursor[0], 13, 'sonraki noktada eski TT hizası yok'); assert.equal(ed.trackHit, null);
  // OTRACK açıkken 7'den fazla edinim (Ü1.8: AutoCAD sınırı yedi) TT'yi düşürmez
  ed.tracks = [{ k: 'tt', x: 1, y: 1, tmp: true }, ...[0, 1, 2, 3, 4, 5, 6].map((i) => ({ k: `p${i}`, x: i, y: i }))];
  const doc = new CadDocument(); doc.addEntities('x', [{ type: 'POINT', layer: '0', position: { x: 50, y: 50 } }]);
  const { ed: e2 } = mkEditor(doc);
  e2.tool = pointTool([]); e2.otrack = true; e2.snapFilter = (k) => k === 'node';
  e2.tracks = ed.tracks;
  e2._hoverSnap = { k: '50,50', t: -1e9 };
  e2.updateCursor(50.2, 50.1);
  assert.ok(e2.tracks.some((q) => q.tmp), 'TT korunur');
  assert.ok(e2.tracks.some((q) => q.x === 50 && q.y === 50), 'yeni edinim eklendi');
  assert.equal(e2.tracks.filter((q) => !q.tmp).length, 7);
  assert.equal(e2.tracks.some((q) => q.k === 'p0'), false, 'en eski edinim düşer');
});

test('Tab ile seçilen aday fare açıklık içinde oynayınca değişmez', () => {
  const list = [{ x: 0, y: 0, k: 'int', d: 0.1 }, { x: 5, y: 5, k: 'center', d: 0.5 }];
  assert.equal(snapKeyIndex(list, snapKey(list[1])), 1);
  assert.equal(snapKeyIndex(list, { k: 'end', x: 5, y: 5 }), 1, 'aynı yer, farklı tür');
  assert.equal(snapKeyIndex(list, { k: 'end', x: 9, y: 9 }), -1);
  const { ed } = mkEditor(blockDoc());
  ed.tool = pointTool([]);
  ed.updateCursor(15.2, 0.3);
  ed.cycleSnap();
  const chosen = { k: ed.snap.k, x: ed.snap.x, y: ed.snap.y };
  for (const [dx, dy] of [[0.4, 0], [-0.6, 0.5], [0.2, -0.4], [1, 1]]) {
    ed.updateCursor(15.2 + dx, 0.3 + dy);
    assert.deepEqual({ k: ed.snap.k, x: ed.snap.x, y: ed.snap.y }, chosen);
  }
  ed.cycleSnap();
  assert.notDeepEqual({ k: ed.snap.k, x: ed.snap.x, y: ed.snap.y }, chosen, 'Tab yine ilerler');
});
