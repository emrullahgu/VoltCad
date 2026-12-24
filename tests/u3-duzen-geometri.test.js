// Ü3.4 — Düzenleme geometrisi: köşe (FILLET/CHAMFER), uzunluk, geçiş spline'ı, birleştirme. Sonuçlar bağımsız ölçütlerle
// (teğetlik, uzaklık, uzunluk) denetlenir. Belge: docs/features/duzenleme-secenekleri.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cornerEntities, sharpenArcs, lengthenBy, lengthenCurve, lengthenTo, curveLength, endInfo, blendSpline } from '../src/editgeom.js';
import { joinCurves, joinFuzz, beziersOf, endsOf } from '../src/joincurves.js';
import { curveOf, nearestParam } from '../src/curves.js';
import { piecesOf, nearestOnPiece } from '../src/modify.js';

const B = { layer: '0', colorIndex: 256 }, TAU = Math.PI * 2, D = Math.PI / 180;
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const arc = (x, y, r, a, b) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: a * D, endAngle: b * D });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
const poly = (pts, closed = false, x = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([a, b, bulge = 0]) => ({ x: a, y: b, bulge })), ...x });
const ell = (x, y, mx, my, ratio, a = 0, b = 360) => ({ type: 'ELLIPSE', ...B, center: { x, y, z: 0 }, majorAxisEndPoint: { x: mx, y: my, z: 0 }, axisRatio: ratio, startAngle: a * D, endAngle: b * D });
const spline = (pts, deg = 3) => { const n = pts.length; return { type: 'SPLINE', ...B, flag: 8, degree: deg, knots: [...Array(deg + 1).fill(0), ...Array.from({ length: n - deg - 1 }, (_, i) => i + 1), ...Array(deg + 1).fill(n - deg)], controlPoints: pts.map(([x, y]) => ({ x, y, z: 0 })), weights: pts.map(() => 1), fitPoints: [] }; };
const near = (a, b, m = '', e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const npt = (p, x, y, m = '', e = 1e-6) => { near(p.x ?? p[0], x, m + ' x', e); near(p.y ?? p[1], y, m + ' y', e); };
const arcEnds = (a) => [a.startAngle, a.endAngle].map((t) => [a.center.x + a.radius * Math.cos(t), a.center.y + a.radius * Math.sin(t)]);
/** Noktanın nesneye uzaklığı */
function distTo(e, p) {
  if (e.type === 'ELLIPSE' || e.type === 'SPLINE') { const C = curveOf(e), r = nearestParam(C, p[0], p[1], 2000), q = C.ev(r.t); return Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return Math.min(...piecesOf(e).pieces.map((pc) => nearestOnPiece(pc, p[0], p[1]).d));
}
/** Yayın iki ucu kırpılmış nesnelerin UCUNDA ve teğet: uçtaki yay teğeti ile nesne teğeti aynı doğrultuda, ters yönde */
function checkSmooth(add, ents, r, msg) {
  near(add.radius, r, msg + ' yarıçap', 1e-7 * Math.max(1, r));
  const sw = (add.endAngle - add.startAngle + TAU) % TAU;
  arcEnds(add).forEach((p, k) => {
    const hit = ents.map((e) => ({ e, d: distTo(e, p) })).sort((a, b) => a.d - b.d)[0];
    assert.ok(hit.d < 1e-5, `${msg} uç nesnede değil: ${hit.d}`);
    const i = endInfo(hit.e, p); // kapalı nesnede null
    if (!i) return;
    npt(i.P, p[0], p[1], msg + ' uç', 1e-5);
    const t = k ? add.endAngle : add.startAngle, s = k ? -1 : 1; // yaydan içe bakan yön
    const inward = [-Math.sin(t) * s, Math.cos(t) * s];
    near(i.T[0] * inward[0] + i.T[1] * inward[1], 1, msg + ' teğet süreklilik', 1e-5);
  });
  assert.ok(sw <= Math.PI + 1e-9, msg + ' kısa yay');
}

test('FILLET geometrisi: her eğri çiftinde yay iki nesnenin ucuna teğet, kırpılan taraf seçilen taraf', () => {
  const S = spline([[0, 0], [4, 6], [10, 5], [14, 0], [20, 3]]);
  const cases = [
    ['çizgi–çizgi', line(0, 0, 10, 0), [2, 0], line(10, 0, 10, 10), [10, 8], 2],
    ['çizgi–çizgi (uzamalı)', line(0, 0, 6, 0), [2, 0], line(12, 3, 12, 10), [12, 8], 1.5],
    ['çizgi–yay', line(-10, 0, 10, 0), [-8, 0], arc(0, 0, 5, 0, 180), [-3, 4], 1],
    ['yay–yay', arc(0, 0, 5, 0, 180), [-4, 3], arc(6, 0, 5, 0, 180), [10, 3], 1],
    ['çizgi–elips yayı', line(-20, 2, 20, 2), [-15, 2], ell(0, 0, 10, 0, 0.5, 0, 180), [0, 5], 0.8],
    ['çizgi–spline', line(-5, 4, 25, 4), [-3, 4], S, [0.5, 0.7], 0.5],
    ['yay–spline', arc(10, 0, 6, 0, 180), [10, 6], S, [19, 2.5], 0.3],
  ];
  for (const [name, a, pa, b, pb, r] of cases) for (const [e1, p1, e2, p2] of [[a, pa, b, pb], [b, pb, a, pa]]) {
    const k = cornerEntities(e1, p1, e2, p2, { r });
    assert.equal(k.error, undefined, name);
    checkSmooth(k.add, [k.a || e1, k.b || e2], r, name);
    for (const [e, p] of [[k.a || e1, p1], [k.b || e2, p2]]) assert.ok(distTo(e, p) < 0.8, `${name}: seçilen taraf kaldı (${distTo(e, p)})`);
  }
});

test('FILLET geometrisi: daire, tam elips ve kapalı eğri kırpılmaz; yarıçap 0 keskin köşe; olanaksız yarıçap ve eşdoğrusal çizgiler hata', () => {
  let k = cornerEntities(circle(0, 0, 5), [4, 3], circle(20, 0, 5), [16, 3], { r: 30 });
  assert.ok(!k.a && !k.b); near(Math.hypot(k.add.center.x, k.add.center.y), 35, 'dıştan teğet'); assert.ok(k.add.center.y > 0, 'seçilen (üst) taraf');
  k = cornerEntities(circle(0, 0, 5), [4, 3], line(-20, 8, 20, 8), [15, 8], { r: 2 });
  assert.ok(!k.a && k.b); checkSmooth(k.add, [circle(0, 0, 5), k.b], 2, 'daire–çizgi');
  k = cornerEntities(ell(0, 0, 10, 0, 0.5), [6, 4], line(-20, 7, 20, 7), [15, 7], { r: 1.5 });
  assert.ok(!k.a && k.b); checkSmooth(k.add, [ell(0, 0, 10, 0, 0.5), k.b], 1.5, 'elips–çizgi');
  k = cornerEntities(line(0, 0, 4, 0), [1, 0], arc(10, 0, 5, 45, 180), [10, 5], { r: 0 });
  npt(k.a.endPoint, 5, 0, 'çizgi yaya uzar'); assert.ok(!k.add);
  k = cornerEntities(ell(0, 0, 10, 0, 0.5, 0, 180), [-9.9, 0.8], line(2, -5, 2, 10), [2, 9], { r: 0 });
  npt(k.b.startPoint, 2, 5 * Math.sqrt(1 - 0.04), 'elips–çizgi kesişimi'); near(curveOf(k.a).ev(curveOf(k.a).t0)[0], 2);
  assert.equal(cornerEntities(line(0, 0, 10, 0), [2, 0], line(10, 0, 10, 10), [10, 8], { r: 50 }).error, 'fit');
  assert.equal(cornerEntities(line(0, 0, 10, 0), [2, 0], line(12, 0, 20, 0), [15, 0], { r: 1 }).error, 'parallel');
  assert.equal(cornerEntities(circle(0, 0, 5), [4, 3], circle(0, 0, 5), [4, -3], { r: 1 }).error, 'fit');
});

test('FILLET geometrisi: polyline ile çizgi / yay / polyline tek polyline olur; genişlik ve yön korunur', () => {
  const p = poly([[0, 0], [10, 0], [20, 5]], false, { constantWidth: 0.4 });
  let k = cornerEntities(line(20, 20, 30, 5), [22, 17], p, [16, 3], { r: 0 });
  assert.ok(k.joined); assert.equal(k.a.type, 'LWPOLYLINE'); npt(k.a.vertices[0], 0, 0, 'polyline yönü'); npt(k.a.vertices.at(-1), 20, 20, 'çizginin seçilen ucu');
  assert.ok(k.a.constantWidth === 0.4 || k.a.vertices.slice(0, -1).every((v) => v.startWidth === 0.4 && v.endWidth === 0.4), 'genişlik');
  k = cornerEntities(poly([[0, 0], [10, 0]]), [2, 0], poly([[10, 10], [10, 0]]), [10, 9], { r: 3 });
  assert.ok(k.joined); assert.equal(k.a.vertices.length, 4); npt(k.a.vertices[1], 7, 0); npt(k.a.vertices[2], 10, 3); near(k.a.vertices[1].bulge, Math.tan(Math.PI / 8), 'yay'); npt(k.a.vertices[3], 10, 10);
  k = cornerEntities(poly([[0, 0], [10, 0]]), [2, 0], arc(10, 5, 5, -90, 90), [15, 5], { r: 1 });
  assert.ok(k.error || k.joined);
  assert.equal(cornerEntities(poly([[0, 0], [5, 0], [5, 5]], true), [2, 0], line(20, 0, 20, 9), [20, 5], { r: 1 }).error, 'closed');
  k = cornerEntities(poly([[0, 0], [10, 0]]), [2, 0], line(10, 0, 10, 10), [10, 9], { r: 3, trim: false });
  assert.ok(!k.a && !k.b && !k.joined); npt(k.add.center, 7, 3);
  k = cornerEntities(poly([[0, 0], [10, 0]]), [2, 0], circle(14, 6, 4), [12, 2.6], { r: 1 });
  assert.ok(!k.joined && k.a && !k.b, 'daire katılmaz');
});

test('FILLET/CHAMFER geometrisi: aynı polyline — komşu, aradaki yay/kenar kalkar, kapalı sarma, açık uçlar kapanır, yaylı köşe', () => {
  const sq = poly([[0, 0], [10, 0], [10, 10], [0, 10]], true);
  let k = cornerEntities(sq, [0, 5], sq, [5, 0], { r: 2 }); // 3. kenar → 0. kenar: sarma
  assert.equal(k.a.vertices.length, 5); assert.equal(k.a.flag & 1, 1); assert.ok(k.a.vertices.every((v) => Math.hypot(v.x, v.y) > 1.9), 'köşe (0,0) yuvarlandı');
  const f = poly([[0, 0], [8, 0, Math.tan(Math.PI / 8)], [10, 2], [10, 10]]);
  k = cornerEntities(f, [2, 0], f, [10, 9], { r: 0 }); assert.deepEqual(k.a.vertices.map((v) => [v.x, v.y, v.bulge]), [[0, 0, 0], [10, 0, 0], [10, 10, 0]]);
  k = cornerEntities(f, [10, 9], f, [2, 0], { r: 4 }); npt(k.a.vertices[1], 6, 0); npt(k.a.vertices[2], 10, 4);
  const o = poly([[2, 0], [10, 0], [10, 10], [0, 10], [0, 2]]);
  k = cornerEntities(o, [5, 0], o, [0, 6], { r: 0 }); assert.equal(k.a.flag & 1, 1); assert.equal(k.a.vertices.length, 4); assert.ok(k.a.vertices.some((v) => Math.hypot(v.x, v.y) < 1e-9), 'uçlar köşede kapandı');
  const bump = poly([[0, 0], [10, 0, 1], [20, 0], [30, 0]]); // doğru – yarım daire – doğru
  k = cornerEntities(bump, [5, 0], bump, [15, -5], { r: 1 }); assert.equal(k.error, undefined);
  const pcs = piecesOf(k.a).pieces; for (let i = 0; i + 1 < pcs.length; i++) assert.ok(pcs[i], 'parça');
  near(pcs[1].r, 1, 'yaylı köşe'); near(pcs[2].r, 5, 'eski yay yarıçapı');
  assert.equal(cornerEntities(sq, [5, 0], sq, [5.5, 0], { r: 1 }).error, 'segments');
  const big = poly([[0, 0], [10, 0], [12, 4], [10, 8], [0, 8], [-2, 4]], true);
  assert.equal(cornerEntities(big, [5, 0], big, [5, 8], { r: 1 }).error, 'segments', 'araları iki parça');
  // PAH: mesafeler seçim sırasına uyar
  k = cornerEntities(sq, [10, 5], sq, [5, 0], { chamfer: true, d1: 3, d2: 1 }); assert.ok(k.a.vertices.some((v) => v.x === 10 && Math.abs(v.y - 3) < 1e-9) && k.a.vertices.some((v) => Math.abs(v.x - 9) < 1e-9 && v.y === 0));
});

test('Rastgele çizgi/yay/elips çiftleri: bulunan her köşe teğet ve sürekli', () => {
  let seed = 7; const rnd = (a, b) => { seed = (seed * 48271) % 2147483647; return a + ((b - a) * seed) / 2147483647; };
  const mk = () => { const k = rnd(0, 3) | 0; return k === 0 ? line(rnd(-10, 10), rnd(-10, 10), rnd(-10, 10), rnd(-10, 10)) : k === 1 ? (() => { const a = rnd(0, 360); return arc(rnd(-8, 8), rnd(-8, 8), rnd(2, 8), a, a + rnd(30, 300)); })() : (() => { const a = rnd(0, 360); return ell(rnd(-8, 8), rnd(-8, 8), rnd(3, 8), rnd(-3, 3), rnd(0.4, 0.95), a, a + rnd(40, 300)); })(); };
  const mid = (e) => { const E = piecesOf(e); if (E) { const pc = E.pieces[0]; return pc.k === 'L' ? [(pc.a[0] + pc.b[0]) / 2, (pc.a[1] + pc.b[1]) / 2] : [pc.c[0] + pc.r * Math.cos(pc.a0 + pc.sw / 2), pc.c[1] + pc.r * Math.sin(pc.a0 + pc.sw / 2)]; } const C = curveOf(e); return C.ev((C.t0 + C.t1) / 2); };
  let ok = 0;
  for (let i = 0; i < 400; i++) {
    const a = mk(), b = mk(), r = rnd(0.2, 3), k = cornerEntities(a, mid(a), b, mid(b), { r });
    if (k.error) continue;
    ok++; checkSmooth(k.add, [k.a || a, k.b || b], r, `#${i} ${a.type}-${b.type}`);
  }
  assert.ok(ok > 200, `çözülen: ${ok}`);
});

test('sharpenArcs: yalnız yaklaşan iki doğru arasındaki yay kalkar', () => {
  const f = poly([[0, 0], [8, 0, Math.tan(Math.PI / 8)], [10, 2], [10, 10]]);
  const s = sharpenArcs(f); assert.equal(s.n, 1); assert.equal(s.e.vertices.length, 3); npt(s.e.vertices[1], 10, 0);
  assert.equal(sharpenArcs(poly([[0, 0], [10, 0, 1], [10, 4], [0, 4]])).n, 0, 'paralel');
  assert.equal(f.vertices.length, 4, 'kaynak değişmez');
});

test('LENGTHEN geometrisi: çizgi, yay, polyline (yay ucu, parça aşan kısaltma), elips yayı, spline', () => {
  const len = (e) => curveLength(e) ?? piecesOf(e).pieces.reduce((s, p) => s + (p.k === 'L' ? Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) : Math.abs(p.r * p.sw)), 0);
  npt(lengthenBy(line(0, 0, 10, 0), 5, [9, 0]).endPoint, 15, 0); npt(lengthenBy(line(0, 0, 10, 0), -4, [1, 0]).startPoint, 4, 0);
  const p = poly([[0, 0], [10, 0, 1], [10, 4]]);
  let q = lengthenBy(p, 1, [10, 4]); near(len(q), len(p) + 1, 'yay ucu uzar'); near(piecesOf(q).pieces[1].r, 2, 'yarıçap');
  q = lengthenBy(p, -(2 * Math.PI + 3), [10, 4]); assert.equal(q.vertices.length, 2, 'yay tümüyle gitti'); npt(q.vertices[1], 7, 0);
  assert.equal(lengthenBy(p, -100, [10, 4]), null); assert.equal(lengthenBy(p, 100, [10, 4]), null, 'tam turu aşar');
  const e = ell(0, 0, 10, 0, 0.5, 0, 90), L = len(e);
  near(L, 12.11056 , 'çeyrek elips (Ramanujan)', 1e-3);
  for (const d of [2, -3]) for (const pk of [[10, 0], [0, 5]]) { const r = lengthenBy(e, d, pk); near(len(r), L + d, 'elips yayı', 1e-8); }
  const s = spline([[0, 0], [4, 6], [10, 5], [14, 0], [20, 3]]), Ls = len(s);
  for (const pk of [[0, 0], [20, 3]]) { const r = lengthenBy(s, -5, pk); near(len(r), Ls - 5, 'spline', 1e-7); assert.ok(distTo(s, endsOf(r)[0]) < 1e-7 && distTo(s, endsOf(r)[1]) < 1e-7); }
  assert.equal(lengthenBy(s, 5, [0, 0]), null, 'spline uzamaz'); near(len(lengthenCurve(s, 'percent', 50, [0, 0])), Ls / 2, '%50', 1e-7); near(len(lengthenCurve(e, 'total', 4, [0, 5])), 4, 'toplam', 1e-8);
  assert.equal(lengthenBy(circle(0, 0, 4), 1, [4, 0]), null);
  npt(lengthenTo(line(0, 0, 10, 0), [9, 0], [14, 3]).endPoint, 14, 0); assert.equal(lengthenTo(line(0, 0, 10, 0), [9, 0], [-2, 3]), null);
  const a = lengthenTo(arc(0, 0, 5, 0, 90), [0, 5], [-7, 0]); near(a.endAngle, Math.PI); near(a.startAngle, 0);
  const a2 = lengthenTo(arc(0, 0, 5, 0, 90), [5, 0.1], [0, -7]); near(a2.startAngle, 1.5 * Math.PI); near(a2.endAngle, Math.PI / 2);
  const a3 = lengthenTo(arc(0, 0, 5, 0, 90), [5, 0.1], [7, 7]); near(a3.startAngle, Math.PI / 4, 'başlangıç kısalır');
});

test('BLEND geometrisi: teğet ve yumuşak geçiş; yumuşakta eğrilik de sürekli', () => {
  const pairs = [[line(0, 0, 10, 0), [9, 0], line(20, 10, 20, 20), [20, 11]], [arc(0, 0, 5, 0, 90), [0, 5], ell(-15, 0, 6, 0, 0.5, 0, 120), [-9, 0]], [spline([[0, 0], [4, 6], [10, 5], [14, 0]]), [14, 0], line(20, 0, 30, 0), [21, 0]]];
  for (const [a, pa, b, pb] of pairs) for (const smooth of [false, true]) {
    const s = blendSpline(a, pa, b, pb, { smooth }), A = endInfo(a, pa), Z = endInfo(b, pb), C = curveOf(s);
    const s0 = endInfo(s, C.ev(C.t0)), s1 = endInfo(s, C.ev(C.t1));
    npt(s0.P, ...A.P); npt(s1.P, ...Z.P); near(s0.T[0] * A.T[0] + s0.T[1] * A.T[1], -1, 'teğet', 1e-8); near(s1.T[0] * Z.T[0] + s1.T[1] * Z.T[1], -1, 'teğet', 1e-8);
    if (smooth) { npt(s0.K, ...A.K, 'eğrilik', 1e-4); npt(s1.K, ...Z.K, 'eğrilik', 1e-4); }
  }
});

test('JOIN geometrisi: elips yayları, spline zinciri (kesin), 3B polyline', () => {
  let r = joinCurves([ell(0, 0, 10, 0, 0.5, 0, 90), ell(0, 0, -10, 0, 0.5, 270, 360)]); // ikincisi ters eksenle aynı elips: 90°–180°
  near(r.entity.startAngle, 0); near(r.entity.endAngle, Math.PI); assert.equal(r.entity.type, 'ELLIPSE');
  r = joinCurves([ell(0, 0, 10, 0, 0.5, 0, 200), ell(0, 0, 10, 0, 0.5, 190, 360)]); near(r.entity.endAngle, TAU, 'tam elips');
  const parts = [line(-5, 0, 0, 0), spline([[0, 0], [4, 6], [10, 5], [14, 0]]), arc(14, 5, 5, 270, 90), ell(14, 5, 0, 5, 2, 0, 90)];
  for (const order of [[0, 1, 2, 3], [2, 0, 3, 1]]) {
    r = joinCurves(order.map((i) => parts[i])); assert.equal(r.used.length, 4); assert.equal(r.entity.type, 'SPLINE');
    const C = curveOf(r.entity); let worst = 0; for (let i = 0; i <= 400; i++) { const p = C.ev(C.t0 + ((C.t1 - C.t0) * i) / 400); worst = Math.max(worst, Math.min(...parts.map((e) => distTo(e, p)))); }
    assert.ok(worst < 1e-7, `geometri kesin: ${worst}`);
    for (const e of parts) for (const p of endsOf(e)) assert.ok(distTo(r.entity, p) < 1e-6, 'bütün uçlar üzerinde');
  }
  assert.equal(joinCurves([parts[1], line(50, 0, 60, 0)]), null);
  const d3 = { type: 'POLYLINE3D', ...B, flag: 8, vertices: [{ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 3 }] };
  r = joinCurves([d3, { ...line(5, 0, 9, 9), startPoint: { x: 9, y: 9, z: 1 }, endPoint: { x: 5, y: 0, z: 3 } }]); assert.deepEqual(r.entity.vertices, [{ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 3 }, { x: 9, y: 9, z: 1 }]);
  assert.equal(joinCurves([d3, line(5, 0, 9, 9)]), null, 'z ayrı');
  assert.equal(beziersOf(circle(0, 0, 1)).length, 4);
});

test('PEDIT Birleştir geometrisi: tolerans; Uzat / Ekle / İkisi; kapanma; genişlik', () => {
  const L = [line(0, 0, 9, 0), line(10, 1, 10, 10)];
  assert.equal(joinFuzz(L, 0.5).groups.length, 0, 'tolerans dışında');
  let g = joinFuzz(L, 2, 'extend').groups; assert.equal(g.length, 1); assert.deepEqual(g[0].entity.vertices.map((v) => [v.x, v.y]), [[0, 0], [10, 0], [10, 10]]);
  g = joinFuzz(L, 2, 'add').groups; assert.deepEqual(g[0].entity.vertices.map((v) => [v.x, v.y]), [[0, 0], [9, 0], [10, 1], [10, 10]]);
  g = joinFuzz([line(0, 0, 9, 0), line(10, 0, 20, 0)], 2, 'both').groups; assert.equal(g[0].entity.vertices.length, 4, 'eşdoğrusal: araya eklenir');
  g = joinFuzz([line(0, 0, 9, 0), line(10, 0, 20, 0)], 2, 'extend').groups; assert.deepEqual(g[0].entity.vertices.map((v) => v.x), [0, 10, 20], 'uç kaydırılır');
  g = joinFuzz([line(0, 0, 10, 0.1), line(10, 0, 10, 10), line(10, 10.1, 0, 10), line(0, 9.9, 0, 0.1)], 0.5).groups; assert.equal(g.length, 1); assert.equal(g[0].entity.flag & 1, 1); assert.equal(g[0].entity.vertices.length, 4, 'kapandı');
  g = joinFuzz([poly([[0, 0], [5, 0]], false, { constantWidth: 1 }), line(5, 0, 9, 3)], 0).groups; const v = g[0].entity.vertices; assert.equal(v[0].startWidth, 1); assert.ok(!v[1].startWidth);
  g = joinFuzz([line(0, 0, 9, 0), line(10, 1, 10, 10), line(100, 0, 110, 0), line(110, 0, 110, 5)], 2).groups; assert.equal(g.length, 2, 'ayrı gruplar');
});
