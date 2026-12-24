// Nesne yakalama geometrisi (src/snaps.js) ve tutamaç mod döngüsü (src/gripedit.js) — elle doğrulanabilir sayılarla
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  entityShapes, primSegsNear, closestOn, perpFeet, tangentPts, circleTangents, lineLine, lineCircle, circleCircle, extIntersections,
  extAcqOf, extensionSnap, extExtIntersection, parallelSnap, midBetween, resolveDeferred, pairSolution, collectSnaps, bestOf,
  parseOverride, parseModeList, maskKinds, kindsMask, inSweep, bulgeArc, endpointsOf, glyphPath, OSMODE_BITS, DEFAULT_OSMODE, SNAP_KINDS, SNAP_NAMES,
} from '../src/snaps.js';
import { GRIP_MODES, nextGripMode, gripModeOf, gripModeMatrix, stretchGripEntity } from '../src/gripedit.js';
import { apply } from '../src/geometry.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearP = (p, q, eps = 1e-9) => { near(p[0], q[0], eps); near(p[1], q[1], eps); };
const hasP = (pts, q, eps = 1e-9) => assert.ok(pts.some((p) => Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps), `${JSON.stringify(q)} yok: ${JSON.stringify(pts)}`);
const seg = (a, b, inf = 0) => ({ t: 'seg', a, b, inf });
const circ = (c, r) => ({ t: 'arc', c, r, a0: 0, a1: 2 * Math.PI, full: true });
const S3 = Math.sqrt(3);

// ---------------- şekil çıkarımı ----------------
test('varlık şekilleri: LINE, CIRCLE, ARC (aynalı dahil), ELLIPSE, XLINE/RAY, LWPOLYLINE bulge', () => {
  assert.deepEqual(entityShapes({ type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } }), [seg([0, 0], [10, 0])]);
  const [c] = entityShapes({ type: 'CIRCLE', center: { x: 5, y: 5 }, radius: 2 });
  assert.equal(c.full, true); assert.deepEqual(c.c, [5, 5]);
  // aynalı yay: OCS merkez (5,0), 0°→90° → WCS merkez (−5,0), 90°→180°
  const [a] = entityShapes({ type: 'ARC', center: { x: 5, y: 0 }, radius: 1, startAngle: 0, endAngle: Math.PI / 2, extrusionDirection: { x: 0, y: 0, z: -1 } });
  nearP(a.c, [-5, 0]);
  const ends = endpointsOf(a);
  hasP(ends, [-5, 1]); hasP(ends, [-6, 0]);
  const [e] = entityShapes({ type: 'ELLIPSE', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 4, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI });
  assert.equal(e.full, true);
  const [x] = entityShapes({ type: 'XLINE', firstPoint: { x: 1, y: 1 }, unitDirection: { x: 1, y: 0 } });
  assert.equal(x.inf, 2);
  const [r] = entityShapes({ type: 'RAY', firstPoint: { x: 1, y: 1 }, unitDirection: { x: 0, y: 1 } });
  assert.equal(r.inf, 1);
  // yarım daire bulge = 1: (0,0)→(2,0) saat yönü tersi, merkez (1,0), kirişin altından geçer
  const pl = entityShapes({ type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 2, y: 0 }, { x: 2, y: 5 }] });
  assert.equal(pl.length, 3);
  assert.equal(pl[0].t, 'arc'); nearP(pl[0].c, [1, 0]); near(pl[0].r, 1);
  assert.ok(inSweep(pl[0], -Math.PI / 2) && !inSweep(pl[0], Math.PI / 2));
  assert.equal(entityShapes({ type: 'INSERT' }), null); // desteklenmeyen: tessellate edilmiş parçalar
  assert.equal(entityShapes({ type: 'LINE', _xf: [1, 0, 0, 1, 0, 0], startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }), null);
});

test('bulge yayı: negatif bulge saat yönünde, çeyrek daire tan(22,5°)', () => {
  const a = bulgeArc([0, 0], [1, 1], -(Math.SQRT2 - 1)); // saat yönünde çeyrek: merkez (1,0)
  nearP(a.c, [1, 0]); near(a.r, 1);
  const b = bulgeArc([0, 0], [1, 1], Math.SQRT2 - 1); // saat yönü tersi çeyrek: merkez (0,1)
  nearP(b.c, [0, 1]);
});

test('tessellate parçalardan imleç yakınındaki doğru parçaları', () => {
  const prims = [{ t: 'pl', pts: [0, 0, 10, 0, 10, 10], closed: true }, { t: 'pl', pts: [0, 0, 1e7, 0], infinite: true }];
  const s = primSegsNear(prims, 5, 0.2, 1);
  assert.equal(s.length, 3); // alt kenar + sınır kutusu imleç kutusuyla kesişen kapanış köşegeni + sonsuz doğru (şekil olarak); sağ kenar elenir
  assert.deepEqual(s.map((q) => q.inf), [0, 0, 2]);
  assert.ok(s.some((q) => q.a[0] === 0 && q.b[0] === 10 && q.a[1] === 0 && q.b[1] === 0));
});

// ---------------- en yakın ----------------
test('NEA: doğru parçası (uçta kırpılır), ışın, yay dışı açıda en yakın uç, elips', () => {
  const s = seg([0, 0], [10, 0]);
  assert.deepEqual(closestOn(s, [4, 3]), { p: [4, 0], d: 3 });
  assert.deepEqual(closestOn(s, [12, 0]).p, [10, 0]);
  nearP(closestOn(seg([0, 0], [1, 0], 2), [-5, 2]).p, [-5, 0]);
  const arc = { t: 'arc', c: [0, 0], r: 5, a0: 0, a1: Math.PI / 2, full: false };
  nearP(closestOn(arc, [6, 8]).p, [3, 4]);
  nearP(closestOn(arc, [2, -5]).p, [5, 0]); // kapsam dışı: en yakın uç (5,0)
  nearP(closestOn(arc, [-3, -1]).p, [0, 5]); // kapsam dışı: en yakın uç (0,5)
  const ell = { t: 'ell', c: [0, 0], m: [4, 0], ratio: 0.5, u0: 0, u1: 2 * Math.PI, full: true };
  const c = closestOn(ell, [0, 5]);
  nearP(c.p, [0, 2], 1e-7); near(c.d, 3, 1e-7);
});

// ---------------- dik ----------------
test('PER: doğruya dik ayak (uzantıda da), daireye iki ayak, yayda yalnız kapsam içi', () => {
  assert.deepEqual(perpFeet(seg([0, 0], [10, 0]), [3, 7]), [[3, 0]]);
  assert.deepEqual(perpFeet(seg([0, 0], [10, 0]), [15, 7]), [[15, 0]]); // uzatılmış dik
  nearP(perpFeet(seg([0, 0], [10, 10]), [10, 0])[0], [5, 5]);
  const f = perpFeet(circ([0, 0], 5), [10, 0]);
  hasP(f, [5, 0]); hasP(f, [-5, 0]);
  const arc = { t: 'arc', c: [0, 0], r: 5, a0: 0, a1: Math.PI / 2, full: false };
  assert.deepEqual(perpFeet(arc, [-10, 0]), [[5, 0]]); // (−5,0) kapsam dışı; 0°'deki uzak ayak (5,0) kapsamda
});

test('PER: yay kapsamı ve merkezden belirsizlik', () => {
  const arc = { t: 'arc', c: [0, 0], r: 5, a0: 0, a1: Math.PI / 2, full: false };
  const f = perpFeet(arc, [3, 4].map((v) => v * 3));
  assert.equal(f.length, 1); nearP(f[0], [3, 4]);
  assert.deepEqual(perpFeet(circ([0, 0], 5), [0, 0]), []);
});

test('PER: elipse dik ayak (sayısal kök) — eksen üzerindeki noktadan', () => {
  const ell = { t: 'ell', c: [0, 0], m: [4, 0], ratio: 0.5, u0: 0, u1: 2 * Math.PI, full: true };
  const f = perpFeet(ell, [10, 0]);
  hasP(f, [4, 0], 1e-7); hasP(f, [-4, 0], 1e-7);
  // genel nokta: ayakta (P−Q) normal doğrultusunda → (P−Q)·P'(t) = 0
  const q = [3, 3];
  for (const p of perpFeet(ell, q)) {
    const t = Math.atan2(p[1] / 2, p[0] / 4);
    const d = [-4 * Math.sin(t), 2 * Math.cos(t)];
    near((p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1], 0, 1e-6);
  }
});

// ---------------- teğet ----------------
test('TAN: (10,0)\'dan r=5 daireye teğet → (2,5; ±4,33), dik açı koşulu', () => {
  const t = tangentPts(circ([0, 0], 5), [10, 0]);
  assert.equal(t.length, 2);
  hasP(t, [2.5, 2.5 * S3]); hasP(t, [2.5, -2.5 * S3]);
  for (const p of t) near(p[0] * (p[0] - 10) + p[1] * p[1], 0, 1e-9); // CP ⟂ PQ
  assert.deepEqual(tangentPts(circ([0, 0], 5), [1, 1]), []); // içeriden teğet yok
  const arc = { t: 'arc', c: [0, 0], r: 5, a0: 0, a1: Math.PI / 2, full: false };
  assert.equal(tangentPts(arc, [10, 0]).length, 1); // yalnız üst temas yay üzerinde
});

test('TAN: elips — afin indirgeme, temas noktasında teğetlik', () => {
  const ell = { t: 'ell', c: [0, 0], m: [4, 0], ratio: 0.5, u0: 0, u1: 2 * Math.PI, full: true };
  const q = [0, 4]; // y ekseninde: temaslar x²/16 + y²/4 = 1 ve teğet koşulu → y = 1, x = ±2√3
  const t = tangentPts(ell, q);
  hasP(t, [2 * S3, 1], 1e-9); hasP(t, [-2 * S3, 1], 1e-9);
  // döndürülmüş elips: teğet doğrusu elipsi tek noktada keser (ayrımcı ≈ 0)
  const r = { t: 'ell', c: [1, 2], m: [3, 3], ratio: 0.4, u0: 0, u1: 2 * Math.PI, full: true };
  const tr = tangentPts(r, [10, -4]);
  assert.equal(tr.length, 2);
  for (const p of tr) {
    // teğet koşulu: (P − Q) ∥ P'(t) → çapraz çarpım 0
    const w = [(p[0] - 1), (p[1] - 2)], m = [3, 3], n = [-3 * 0.4, 3 * 0.4];
    const u = (w[0] * m[0] + w[1] * m[1]) / 18, v = (w[0] * n[0] + w[1] * n[1]) / (n[0] * n[0] + n[1] * n[1]);
    const d = [-m[0] * v + n[0] * u, -m[1] * v + n[1] * u]; // P'(t) = −m·sin t + n·cos t, (cos t, sin t) = (u, v)
    near((p[0] - 10) * d[1] - (p[1] + 4) * d[0], 0, 1e-7);
  }
});

test('ortak teğetler (QCAD getTangents yöntemi): eşit daireler 4 teğet, iç içe 0, dıştan değen 3', () => {
  const t = circleTangents([0, 0], 1, [10, 0], 1);
  assert.equal(t.length, 4);
  const outer = t.filter((s) => !s.inner);
  hasP(outer.map((s) => s.a), [0, 1]); hasP(outer.map((s) => s.b), [10, 1]); hasP(outer.map((s) => s.a), [0, -1]);
  for (const s of t) { // her çözüm iki daireye de teğet: temas yarıçapları teğet doğrultusuna dik
    const d = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
    near(s.a[0] * d[0] + s.a[1] * d[1], 0, 1e-9);
    near((s.b[0] - 10) * d[0] + s.b[1] * d[1], 0, 1e-9);
  }
  // iç teğet: (0,0) r=1 ve (10,0) r=1 → temas x = 1/5·1 = 0,2 ... cos = 2/10
  const inner = t.filter((s) => s.inner);
  for (const s of inner) near(s.a[0], 0.2, 1e-12);
  assert.equal(circleTangents([0, 0], 5, [1, 0], 1).length, 0);
  assert.equal(circleTangents([0, 0], 1, [2, 0], 1).length, 3); // dıştan değen: 2 dış + 1 ortak iç
});

// ---------------- kesişimler / görünür kesişim ----------------
test('APP: uzatılmış doğru–doğru, doğru–daire, daire–daire', () => {
  assert.deepEqual(lineLine([0, 0], [1, 0], [5, 3], [5, 4]), [[5, 0]]);
  assert.deepEqual(lineLine([0, 0], [1, 0], [0, 1], [1, 1]), []); // paralel
  const lc = lineCircle([-10, 0], [-9, 0], [0, 0], 5);
  hasP(lc, [5, 0]); hasP(lc, [-5, 0]);
  assert.equal(lineCircle([0, 5], [1, 5], [0, 0], 5).length, 1); // teğet
  const cc = circleCircle([0, 0], 5, [8, 0], 5);
  hasP(cc, [4, 3]); hasP(cc, [4, -3]);
  // yay tam daire sayılır: (0,0) r=5 0–90° yayı ile x=−3 doğrusu
  const arc = { t: 'arc', c: [0, 0], r: 5, a0: 0, a1: Math.PI / 2, full: false };
  hasP(extIntersections(seg([-3, -10], [-3, -9]), arc), [-3, 4]);
});

// ---------------- uzantı ----------------
test('EXT: doğru ucundan dış yönde ışın, geri yönde yok; yay uzantısı çember üzerinde', () => {
  const a = extAcqOf(seg([0, 0], [10, 0]), 1);
  assert.deepEqual(a.p, [10, 0]); assert.deepEqual(a.d, [1, 0]);
  const s = extensionSnap(a, [15, 0.3], 1);
  assert.deepEqual(s.p, [15, 0]); near(s.perp, 0.3);
  assert.equal(extensionSnap(a, [5, 0.1], 1), null); // parçanın kendisi
  assert.equal(extensionSnap(a, [15, 2], 1), null); // tolerans dışı
  const arc = { t: 'arc', c: [0, 0], r: 5, a0: 0, a1: Math.PI / 2, full: false };
  const aa = extAcqOf(arc, 1); nearP(aa.p, [0, 5]);
  const e = extensionSnap(aa, [-3.1, 4.1], 0.5);
  nearP(e.p, [-3, 4], 0.02);
  near(Math.hypot(e.p[0], e.p[1]), 5);
  assert.equal(extensionSnap(aa, [3, 4], 0.5), null); // yay üzerinde
  assert.equal(extAcqOf(circ([0, 0], 1), 0), null);
});

test('EXT: iki uzantının kesişimi (yalnız dış yönler)', () => {
  const a1 = extAcqOf(seg([0, 0], [10, 0]), 1); // (10,0)'dan +x
  const a2 = extAcqOf(seg([20, -10], [20, -5]), 1); // (20,−5)'ten +y
  assert.deepEqual(extExtIntersection(a1, a2), [20, 0]);
  const a3 = extAcqOf(seg([20, -10], [20, -5]), 0); // (20,−10)'dan −y: kesişim geride
  assert.equal(extExtIntersection(a1, a3), null);
});

// ---------------- paralel / M2P ----------------
test('PAR: son noktadan edinilen doğrultuya paralel izdüşüm; M2P orta nokta', () => {
  const d = [Math.SQRT1_2, Math.SQRT1_2];
  const p = parallelSnap([0, 0], d, [5, 5.4], 1);
  nearP(p.p, [5.2, 5.2]);
  assert.equal(parallelSnap([0, 0], d, [5, 8], 1), null);
  assert.equal(parallelSnap([0, 0], d, [0.2, 0.2], 1), null); // tabana çok yakın
  assert.deepEqual(midBetween([0, 0], [10, 4]), [5, 2]);
});

// ---------------- ertelenmiş dik / teğet ----------------
test('ertelenmiş TAN: ikinci noktaya göre teğet noktası; TAN–TAN ortak teğet; TAN–PER ve PER–TAN', () => {
  const c1 = circ([0, 0], 1), c2 = circ([10, 0], 1);
  const def = { k: 'tan', sh: c1, pick: [0, 1.1] };
  const r =resolveDeferred({ k: 'tan', sh: c1, pick: [0.9, 0.5] }, [10, 0]);
  near(r[0], 0.1); near(r[1], Math.sqrt(0.99));
  const s = pairSolution(def, c2, 'tan', [10, 1.2]);
  nearP(s.a, [0, 1]); nearP(s.b, [10, 1]);
  const s2 = pairSolution({ k: 'tan', sh: c1, pick: [0, -1] }, c2, 'tan', [10, 1]); // iç teğet
  near(s2.a[0], 0.2); assert.ok(s2.a[1] < 0 && s2.b[1] > 0);
  // TAN–PER: daireye teğet, y=5 doğrusuna dik → temas (±1, 0), ayak (±1, 5)
  const tp = pairSolution({ k: 'tan', sh: c1, pick: [1, 0] }, seg([-10, 5], [10, 5]), 'per', [2, 5]);
  nearP(tp.a, [1, 0]); nearP(tp.b, [1, 5]);
  // PER–TAN: y=5 doğrusuna dik, (10,0) r=1 daireye teğet
  const pt = pairSolution({ k: 'per', sh: seg([-10, 5], [20, 5]), pick: [9, 5] }, c2, 'tan', [9, 0]);
  nearP(pt.b, [9, 0]); nearP(pt.a, [9, 5]);
  // ertelenmiş PER: (3,7) için y=0 doğrusuna ayak
  nearP(resolveDeferred({ k: 'per', sh: seg([0, 0], [10, 0]), pick: [1, 0] }, [3, 7]), [3, 0]);
});

// ---------------- aday toplama / öncelik ----------------
test('collectSnaps: PER/TAN son noktaya göre, NEA en düşük öncelik, kapalı tür aday üretmez', () => {
  const L = seg([0, 0], [100, 0]);
  const kinds = new Set(['per', 'nea']);
  const c = collectSnaps({ x: 40, y: 0.5, tol: 2, kinds, near: [{ sh: L, d: 0.5 }], base: [10, 30] });
  const per = c.find((k) => k.k === 'per'), nea = c.find((k) => k.k === 'nea');
  assert.deepEqual([per.x, per.y], [10, 0]);
  assert.deepEqual([nea.x, nea.y], [40, 0]);
  assert.equal(bestOf(c).k, 'per'); // dik, en yakından önce
  near(nea.d, 0.92 * 2);
  assert.equal(collectSnaps({ x: 40, y: 0.5, tol: 2, kinds: new Set(['nea']), near: [{ sh: L, d: 0.5 }], base: [10, 30] }).some((k) => k.k === 'per'), false);
  // dik ayağı imlece yakınsa nokta uzaklığı kullanılır
  const c2 = collectSnaps({ x: 10.1, y: 0.2, tol: 2, kinds: new Set(['per']), near: [{ sh: L, d: 0.2 }], base: [10, 30] });
  near(c2[0].d, Math.hypot(0.1, 0.2));
  const t = collectSnaps({ x: 2.6, y: 4.2, tol: 1, kinds: new Set(['tan']), near: [{ sh: circ([0, 0], 5), d: 0.1 }], base: [10, 0] });
  assert.equal(t.length, 1); nearP([t[0].x, t[0].y], [2.5, 2.5 * S3]);
});

test('collectSnaps: geçersiz kılma ile son nokta yoksa ertelenmiş TAN; ertelenmişte TAN–TAN çifti', () => {
  const c1 = circ([0, 0], 1), c2 = circ([10, 0], 1);
  const d = collectSnaps({ x: 0, y: 1.2, tol: 1, kinds: new Set(['tan']), near: [{ sh: c1, d: 0.2 }], override: true });
  assert.equal(d.length, 1); assert.equal(d[0].deferred, true); assert.equal(d[0].def, c1); nearP([d[0].x, d[0].y], [0, 1]);
  assert.equal(collectSnaps({ x: 0, y: 1.2, tol: 1, kinds: new Set(['tan']), near: [{ sh: c1, d: 0.2 }] }).length, 0); // sürekli modda ertelenmiş yok
  const p = collectSnaps({ x: 10, y: 1.3, tol: 1, kinds: new Set(['tan']), near: [{ sh: c2, d: 0.3 }], deferred: { k: 'tan', sh: c1, pick: [0, 1] } });
  assert.equal(p.length, 1); nearP([p[0].x, p[0].y], [10, 1]); nearP(p[0].pair, [0, 1]);
});

test('collectSnaps: APP imleç yakınında; geçersiz kılmada edinilmiş nesneyle uzak kesişim; EXT ve PAR', () => {
  const h = seg([0, 0], [10, 0]), v = seg([20, -10], [20, -5]);
  const app = collectSnaps({ x: 20.3, y: 0.2, tol: 1, kinds: new Set(['app']), near: [], hov: [h, v] });
  assert.equal(app.length, 1); assert.deepEqual([app[0].x, app[0].y], [20, 0]);
  const far = collectSnaps({ x: 20, y: -7, tol: 1, kinds: new Set(['app']), near: [{ sh: v, d: 0 }], hov: [h], override: true });
  assert.equal(far.length, 1); assert.deepEqual([far[0].x, far[0].y], [20, 0]);
  assert.equal(collectSnaps({ x: 20, y: -7, tol: 1, kinds: new Set(['app']), near: [{ sh: v, d: 0 }], hov: [h] }).length, 0);
  const ext = collectSnaps({ x: 14, y: 0.4, tol: 1, kinds: new Set(['ext']), extAcq: [extAcqOf(h, 1)] });
  assert.deepEqual([ext[0].x, ext[0].y], [14, 0]); assert.deepEqual(ext[0].from, [10, 0]);
  const par = collectSnaps({ x: 5, y: 3.3, tol: 1, kinds: new Set(['par']), base: [0, 3], parAcq: [{ d: [1, 0] }] });
  assert.deepEqual([par[0].x, par[0].y], [5, 3]);
  assert.equal(collectSnaps({ x: 5, y: 3.3, tol: 1, kinds: new Set(['par']), parAcq: [{ d: [1, 0] }] }).length, 0); // son nokta yok
});

// ---------------- komut sözcükleri / maske ----------------
test('geçersiz kılma sözcükleri (AutoCAD + Türkçe) ve OSMODE maskesi', () => {
  assert.deepEqual(parseOverride('per'), { kind: 'per' });
  assert.deepEqual(parseOverride('_TAN'), { kind: 'tan' });
  assert.deepEqual(parseOverride('Teğet'), { kind: 'tan' });
  assert.deepEqual(parseOverride('DİK'), { kind: 'per' });
  assert.deepEqual(parseOverride('appint'), { kind: 'app' });
  assert.deepEqual(parseOverride('M2P'), { chain: 'm2p' });
  assert.deepEqual(parseOverride('mtp'), { chain: 'm2p' });
  assert.deepEqual(parseOverride('FROM'), { chain: 'from' });
  assert.deepEqual(parseOverride('none'), { none: true });
  assert.equal(parseOverride('10,20'), null);
  assert.equal(parseOverride('K'), null);
  assert.equal(parseModeList('END,MID,PER'), 1 | 2 | 128);
  assert.equal(parseModeList('none'), 0);
  assert.equal(parseModeList('END,XYZ'), null);
  assert.equal(DEFAULT_OSMODE, 4133); // Ü1.1: AutoCAD varsayılanı (uç, merkez, kesişim, uzantı)
  assert.deepEqual([...maskKinds(4133)].sort(), ['center', 'end', 'ext', 'int']);
  assert.equal(kindsMask(maskKinds(0x3fff & ~1024)), 0x3fff & ~1024);
  assert.equal(OSMODE_BITS.app, 2048);
  for (const k of SNAP_KINDS) assert.ok(SNAP_NAMES[k]);
});

test('her yakalama türünün işareti çizilir (sahte bağlam)', () => {
  for (const k of [...SNAP_KINDS, 'bilinmeyen']) {
    let n = 0;
    const ctx = new Proxy({}, { get: () => () => { n++; } });
    glyphPath(ctx, k, 10, 10);
    assert.ok(n > 0, k);
  }
});

// ---------------- tutamaç modları ----------------
test('tutamaç mod döngüsü: ESNET → TAŞI → DÖNDÜR → ÖLÇEKLE → AYNALA → ESNET; yazılı mod adları', () => {
  let m = 'stretch';
  const seen = [m];
  for (let i = 0; i < 5; i++) { m = nextGripMode(m); seen.push(m); }
  assert.deepEqual(seen, [...GRIP_MODES, 'stretch']);
  assert.equal(gripModeOf('mo'), 'move');
  assert.equal(gripModeOf('döndür'), 'rotate');
  assert.equal(gripModeOf('SC'), 'scale');
  assert.equal(gripModeOf('mi'), 'mirror');
  assert.equal(gripModeOf('x'), null);
});

test('tutamaç mod matrisleri: taşı, döndür (90°), ölçekle (|p−b|), aynala; geçersiz durumlar', () => {
  const b = [2, 3];
  assert.deepEqual(apply(gripModeMatrix('move', b, [5, 7]), 1, 1), [4, 5]);
  const R = gripModeMatrix('rotate', b, [2, 10]); // 90°
  nearP(apply(R, 3, 3), [2, 4]); nearP(apply(R, 2, 3), [2, 3]);
  const R2 = gripModeMatrix('rotate', b, [0, 0], { angle: Math.PI }); // yazılmış açı
  nearP(apply(R2, 3, 3), [1, 3]);
  const Sc = gripModeMatrix('scale', b, [2, 5]); // çarpan 2
  nearP(apply(Sc, 3, 3), [4, 3]);
  nearP(apply(gripModeMatrix('scale', b, b, { factor: 0.5 }), 4, 3), [3, 3]);
  assert.equal(gripModeMatrix('scale', b, b), null);
  const M = gripModeMatrix('mirror', [0, 0], [1, 1]); // y = x ekseni
  nearP(apply(M, 3, 1), [1, 3]);
  const M2 = gripModeMatrix('mirror', [0, 2], [5, 2]); // y = 2
  nearP(apply(M2, 1, 5), [1, -1]);
  assert.equal(gripModeMatrix('mirror', b, b), null);
  assert.equal(gripModeMatrix('nope', b, b), null);
});

test('tek tutamaçla esnetme kopyası: çizgi ucu, daire yarıçapı, polyline köşesi, aynalı köşe', () => {
  const L = { type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } };
  assert.ok(stretchGripEntity(L, 'end', [5, 5])); assert.deepEqual(L.endPoint, { x: 5, y: 5 });
  const C = { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 1 };
  assert.ok(stretchGripEntity(C, 'radius', [3, 4])); assert.equal(C.radius, 5);
  assert.equal(stretchGripEntity(C, 'radius', [0, 0]), false);
  const P = { type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }], extrusionDirection: { x: 0, y: 0, z: -1 } };
  assert.ok(stretchGripEntity(P, 'v1', [-4, 2])); assert.deepEqual([P.vertices[1].x, P.vertices[1].y], [4, 2]);
  assert.equal(stretchGripEntity(L, 'move', [0, 0]), false);
});
