// BÖLGE (REGION): yaylı alan, 2B boolean (birleşim/fark/kesişim/ayrık birleşim), MASSPROP, komutlar, DXF/.vcad gidiş-dönüşü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { rotate, translate, mul, I } from '../src/geometry.js';
import { explodeEntity } from '../src/modify.js';
import { entityAreaInfo } from '../src/measuregeom.js';
import {
  loopArea, loopLength, combineLoops, unionAll, intersectAll, subtractAll, massProps, massPropsReport, normalizeLoops, reverseLoop,
  regionLoops, regionWinding, loopSelfIntersects, buildRegions, makeRegion, regionAreaInfo, simplifyLoop,
} from '../src/region.js';
import '../src/ext/dxfcompat.js';
import { regionCommand, unionCommand, subtractCommand, intersectCommand, massPropsOf, restoreRegions } from '../src/ext/region.js';
import '../src/ext/vcad2.js';
import { registry, setSysvar, getSysvar, setHost } from '../src/ext-api.js';
import { budget } from './_env.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t * Math.max(1, Math.abs(b));
const circle = (cx, cy, r) => [{ x: cx + r, y: cy, b: 1 }, { x: cx - r, y: cy, b: 1 }];
const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0, b: 0 }, { x: x1, y: y0, b: 0 }, { x: x1, y: y1, b: 0 }, { x: x0, y: y1, b: 0 }];
const areaOf = (loops) => loops.reduce((s, l) => s + loopArea(l), 0);
const lensArea = (r, d) => 2 * r * r * Math.acos(d / (2 * r)) - (d / 2) * Math.sqrt(4 * r * r - d * d);
const LW = (pts, closed = true, layer = 'A') => ({ type: 'LWPOLYLINE', layer, colorIndex: 1, flag: closed ? 1 : 0, vertices: pts.map(([x, y, bulge = 0]) => ({ x, y, bulge })) });
const CIRC = (x, y, r, layer = 'A') => ({ type: 'CIRCLE', layer, colorIndex: 256, center: { x, y, z: 0 }, radius: r });
const regions = (d) => [...d.items.values()].filter((it) => it.e.type === 'REGION');

// ---------------------------------------------------------------- alan / çevre
test('yaylı halka alanı ve çevresi tam (yuvarlatılmış dikdörtgen, daire, yarım daire)', () => {
  const w = 40, h = 20, r = 5, k = Math.tan(Math.PI / 8); // 90° köşe yayı: b = tan(θ/4)
  const rr = [{ x: r, y: 0, b: 0 }, { x: w - r, y: 0, b: k }, { x: w, y: r, b: 0 }, { x: w, y: h - r, b: k }, { x: w - r, y: h, b: 0 }, { x: r, y: h, b: k }, { x: 0, y: h - r, b: 0 }, { x: 0, y: r, b: k }];
  assert.ok(near(loopArea(rr), w * h - (4 - Math.PI) * r * r, 1e-12));
  assert.ok(near(loopLength(rr), 2 * (w + h) - 8 * r + 2 * Math.PI * r, 1e-12));
  assert.ok(near(loopArea(circle(3, 4, 7)), Math.PI * 49, 1e-12));
  assert.ok(near(loopArea(reverseLoop(circle(3, 4, 7))), -Math.PI * 49, 1e-12));
  assert.ok(near(loopArea([{ x: -1, y: 0, b: 0 }, { x: 1, y: 0, b: 1 }]), Math.PI / 2, 1e-12));
});

test('sarım sayısı: kiriş üzerindeki nokta yay tarafına sayılır', () => {
  assert.equal(regionWinding([circle(0, 0, 1)], 0, 0), 1); // iki yayın kirişi merkezden geçer
  assert.equal(regionWinding([circle(0, 0, 1)], 0.5, 0), 1);
  assert.equal(regionWinding([circle(0, 0, 1)], 2, 0), 0);
  assert.equal(regionWinding([rect(0, 0, 10, 10), reverseLoop(circle(5, 5, 2))], 5, 5), 0);
  assert.equal(regionWinding([rect(0, 0, 10, 10), reverseLoop(circle(5, 5, 2))], 1, 1), 1);
});

// ---------------------------------------------------------------- boolean
test('iki dairenin kesişimi = mercek alanı (tam), birleşim / fark / ayrık birleşim', () => {
  const r = 10, d = 12, L = lensArea(r, d);
  const A = [circle(0, 0, r)], B = [circle(d, 0, r)];
  const I1 = combineLoops(A, B, 'intersect');
  assert.equal(I1.length, 1);
  assert.equal(I1[0].length, 2, 'mercek iki yaydan oluşur (bölünmüş yaylar birleştirildi)');
  assert.ok(near(areaOf(I1), L, 1e-12));
  assert.ok(near(areaOf(combineLoops(A, B, 'union')), 2 * Math.PI * r * r - L, 1e-12));
  assert.ok(near(areaOf(combineLoops(A, B, 'subtract')), Math.PI * r * r - L, 1e-12));
  const X = combineLoops(A, B, 'xor');
  assert.equal(X.length, 2);
  assert.ok(near(areaOf(X), 2 * Math.PI * r * r - 2 * L, 1e-12));
  // farklı yarıçaplar: r1 = 5, r2 = 3, d = 6
  const r1 = 5, r2 = 3, dd = 6;
  const a1 = r1 * r1 * Math.acos((dd * dd + r1 * r1 - r2 * r2) / (2 * dd * r1)), a2 = r2 * r2 * Math.acos((dd * dd + r2 * r2 - r1 * r1) / (2 * dd * r2));
  const lens2 = a1 + a2 - 0.5 * Math.sqrt((-dd + r1 + r2) * (dd + r1 - r2) * (dd - r1 + r2) * (dd + r1 + r2));
  assert.ok(near(areaOf(combineLoops([circle(0, 0, r1)], [circle(dd, 0, r2)], 'intersect')), lens2, 1e-12));
});

test('delik: dikdörtgen − daire; ada: deliğin içine bölge eklenir', () => {
  const H = combineLoops([rect(0, 0, 100, 100)], [circle(50, 50, 20)], 'subtract');
  assert.equal(H.length, 2);
  const ar = H.map(loopArea).sort((a, b) => b - a);
  assert.ok(near(ar[0], 10000, 1e-12) && near(ar[1], -Math.PI * 400, 1e-12), 'dış CCW, delik CW');
  assert.ok(near(areaOf(H), 10000 - 400 * Math.PI, 1e-12));
  const isl = combineLoops(H, [rect(45, 45, 55, 55)], 'union');
  assert.equal(isl.length, 3);
  assert.ok(near(areaOf(isl), 10000 - 400 * Math.PI + 100, 1e-12));
  assert.equal(isl.filter((l) => loopArea(l) > 0).length, 2);
  // deliği tamamen kaplayan birleşim deliği kapatır
  const full = combineLoops(H, [circle(50, 50, 25)], 'union');
  assert.equal(full.length, 1);
  assert.ok(near(areaOf(full), 10000, 1e-12));
  // delikli bölgenin kesişimi: deliği kesen daire
  const cut = combineLoops(H, [rect(50, 0, 100, 100)], 'intersect');
  assert.ok(near(areaOf(cut), 5000 - 200 * Math.PI, 1e-12));
  assert.equal(cut.length, 1, 'yarım delik dış sınıra katılır');
});

test('çakışık kenarlar: yan yana birleşim tek dikdörtgen, ortak kenar farkı, özdeş bölgeler', () => {
  const U = combineLoops([rect(0, 0, 100, 100)], [rect(100, 0, 200, 100)], 'union');
  assert.equal(U.length, 1);
  assert.equal(U[0].length, 4, 'eş doğrultulu parçalar birleşti');
  assert.ok(near(areaOf(U), 20000));
  assert.ok(near(areaOf(combineLoops([rect(0, 0, 100, 100)], [rect(100, 0, 200, 100)], 'subtract')), 10000));
  assert.equal(combineLoops([rect(0, 0, 100, 100)], [rect(100, 0, 200, 100)], 'intersect').length, 0);
  assert.ok(near(areaOf(combineLoops([rect(0, 0, 100, 100)], [rect(0, 0, 100, 100)], 'union')), 10000));
  assert.equal(combineLoops([rect(0, 0, 100, 100)], [rect(0, 0, 100, 100)], 'subtract').length, 0);
  assert.ok(near(areaOf(combineLoops([rect(0, 0, 100, 100)], [rect(0, 0, 100, 100)], 'intersect')), 10000));
  assert.ok(near(areaOf(combineLoops([rect(0, 0, 100, 100)], [rect(-50, 0, 50, 100)], 'subtract')), 5000));
  // aynı daire (çakışık yaylar)
  assert.ok(near(areaOf(combineLoops([circle(0, 0, 3)], [circle(0, 0, 3)], 'union')), 9 * Math.PI, 1e-12));
  // köşede değen kareler: iki ayrı halka
  const T = combineLoops([rect(0, 0, 1, 1)], [rect(1, 1, 2, 2)], 'union');
  assert.equal(T.length, 2);
  assert.ok(near(areaOf(T), 2));
});

test('içerme, ayrıklık, teğet daireler', () => {
  const big = [circle(0, 0, 10)], small = [circle(1, 0, 2)];
  assert.ok(near(areaOf(combineLoops(big, small, 'union')), 100 * Math.PI, 1e-12));
  assert.ok(near(areaOf(combineLoops(big, small, 'intersect')), 4 * Math.PI, 1e-12));
  assert.ok(near(areaOf(combineLoops(small, big, 'subtract')), 0, 1e-12));
  assert.equal(combineLoops([circle(0, 0, 1)], [circle(5, 0, 1)], 'intersect').length, 0);
  assert.equal(combineLoops([circle(0, 0, 1)], [circle(5, 0, 1)], 'union').length, 2);
  const t = combineLoops([circle(0, 0, 1)], [circle(2, 0, 1)], 'union');
  assert.equal(t.length, 2, 'dıştan teğet daireler ayrı halka kalır');
  assert.ok(near(areaOf(t), 2 * Math.PI, 1e-12));
  // içten teğet
  assert.ok(near(areaOf(combineLoops([circle(0, 0, 2)], [circle(1, 0, 1)], 'subtract')), 3 * Math.PI, 1e-12));
});

test('büyük koordinatlar (UTM): mercek alanı göreli 1e-9 doğrulukta', () => {
  const X = 512345.678, Y = 4412345.123, r = 10, d = 12;
  const I1 = combineLoops([circle(X, Y, r)], [circle(X + d, Y, r)], 'intersect');
  assert.ok(near(areaOf(I1), lensArea(r, d), 1e-8));
});

test('rastgele bölgeler: |A∪B| + |A∩B| = |A| + |B|, |A−B| = |A| − |A∩B| (ızgara çakışmaları ve zincirleme sonuçlar)', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const gi = (n) => Math.floor(rnd() * n);
  const lattice = () => { // tam sayı ızgarası: çakışık kenar/köşe/teğetler bol
    const k = gi(3), x = gi(10), y = gi(10);
    if (k === 0) return [rect(x, y, x + 1 + gi(8), y + 1 + gi(8))];
    if (k === 1) return [circle(x, y, 1 + gi(6))];
    return combineLoops([rect(x, y, x + 8, y + 8)], [circle(x + 4, y + 4, 1 + gi(3))], 'subtract');
  };
  const free = () => { // dönmüş, yaylı, rastgele
    for (;;) {
      const cx = rnd() * 20, cy = rnd() * 20, th = rnd() * 6.28, c = Math.cos(th), s = Math.sin(th);
      const w = 1 + rnd() * 8, h = 1 + rnd() * 8;
      const lp = [{ x: 0, y: 0, b: 0 }, { x: w, y: 0, b: rnd() - 0.5 }, { x: w, y: h, b: 0 }, { x: 0, y: h, b: rnd() - 0.5 }].map((p) => ({ x: cx + p.x * c - p.y * s, y: cy + p.x * s + p.y * c, b: p.b }));
      if (!loopSelfIntersects(lp)) return [lp];
    }
  };
  const check = (A, B) => {
    const aA = areaOf(A), aB = areaOf(B), tol = 1e-7 * (aA + aB);
    const u = areaOf(combineLoops(A, B, 'union')), i = areaOf(combineLoops(A, B, 'intersect')), s = areaOf(combineLoops(A, B, 'subtract'));
    assert.ok(Math.abs(u + i - aA - aB) < tol && Math.abs(s - (aA - i)) < tol && i > -tol, JSON.stringify({ aA, aB, u, i, s }));
  };
  for (let k = 0; k < 300; k++) check(normalizeLoops(lattice()), normalizeLoops(lattice()));
  for (let k = 0; k < 40; k++) {
    let A = free();
    for (let j = 0; j < 6; j++) { const B = free(); check(A, B); const U = combineLoops(A, B, j % 2 ? 'subtract' : 'union'); A = U.length ? U : free(); }
  }
});

test('çoklu işlenen: unionAll / intersectAll / subtractAll', () => {
  const u = unionAll([[rect(0, 0, 2, 1)], [rect(1, 0, 3, 1)], [rect(2, 0, 4, 1)]]);
  assert.equal(u.length, 1); assert.ok(near(areaOf(u), 4));
  const i = intersectAll([[rect(0, 0, 3, 3)], [rect(1, 1, 4, 4)], [rect(2, 0, 5, 5)]]);
  assert.ok(near(areaOf(i), 2)); // [2,3] × [1,3]
  const s = subtractAll([[rect(0, 0, 2, 2)], [rect(2, 0, 4, 2)]], [[rect(1, 0.5, 3, 1.5)]]);
  assert.ok(near(areaOf(s), 8 - 2));
});

test('normalizeLoops: iç içelik derinliğine göre yön; simplifyLoop', () => {
  const n = normalizeLoops([reverseLoop(rect(0, 0, 10, 10)), rect(2, 2, 8, 8), reverseLoop(circle(5, 5, 1))]);
  assert.deepEqual(n.map((l) => Math.sign(loopArea(l))), [1, -1, 1]);
  const s = simplifyLoop([{ x: 0, y: 0, b: 0 }, { x: 1, y: 0, b: 0 }, { x: 2, y: 0, b: 0 }, { x: 2, y: 2, b: 0 }, { x: 0, y: 2, b: 0 }]);
  assert.equal(s.length, 4);
  assert.ok(loopSelfIntersects([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 0 }, { x: 0, y: 2 }]));
  assert.ok(!loopSelfIntersects(rect(0, 0, 1, 1)));
  assert.ok(!loopSelfIntersects(circle(0, 0, 1)));
});

// ---------------------------------------------------------------- MASSPROP
test('MASSPROP: daire (orijin dışı), yarım daire ağırlık merkezi, halka, dönmüş dikdörtgenin asal eksenleri', () => {
  const r = 2, A = Math.PI * r * r, Ic = Math.PI * r ** 4 / 4;
  const m = massProps([circle(3, 4, r)]);
  assert.ok(near(m.area, A, 1e-12) && near(m.perimeter, 2 * Math.PI * r, 1e-12));
  assert.ok(near(m.centroid[0], 3, 1e-12) && near(m.centroid[1], 4, 1e-12));
  assert.ok(near(m.Ix, Ic + A * 16, 1e-12) && near(m.Iy, Ic + A * 9, 1e-12) && near(m.Ixy, A * 12, 1e-12));
  assert.ok(near(m.kx, Math.sqrt(m.Ix / A), 1e-12));
  assert.ok(near(m.principal[0].I, Ic, 1e-12) && near(m.principal[1].I, Ic, 1e-12));
  // yarım daire: ȳ = 4r/(3π), Ix (taban ekseni) = πr⁴/8
  const h = massProps([[{ x: -r, y: 0, b: 0 }, { x: r, y: 0, b: 1 }]]);
  assert.ok(near(h.area, A / 2, 1e-12));
  assert.ok(near(h.centroid[1], 4 * r / (3 * Math.PI), 1e-12) && Math.abs(h.centroid[0]) < 1e-12);
  assert.ok(near(h.Ix, Math.PI * r ** 4 / 8, 1e-12) && near(h.Iy, Math.PI * r ** 4 / 8, 1e-12));
  // halka (daire − daire)
  const ann = combineLoops([circle(0, 0, 5)], [circle(0, 0, 3)], 'subtract');
  const ma = massProps(ann);
  assert.ok(near(ma.area, Math.PI * 16, 1e-12) && near(ma.Ixc, Math.PI / 4 * (625 - 81), 1e-12) && near(ma.perimeter, 16 * Math.PI, 1e-12));
  // 30° dönmüş 4×2 dikdörtgen: asal momentler bh³/12, asal yön 30°
  const th = Math.PI / 6, c = Math.cos(th), s = Math.sin(th);
  const R = rect(-2, -1, 2, 1).map((p) => ({ x: 10 + p.x * c - p.y * s, y: 5 + p.x * s + p.y * c, b: 0 }));
  const mr = massProps([R]);
  assert.ok(near(mr.area, 8) && near(mr.centroid[0], 10) && near(mr.centroid[1], 5));
  assert.ok(near(mr.principal[0].I, 4 * 8 / 12 * 4, 1e-9), `I1=${mr.principal[0].I}`); // eksene dik yön: b=2 (yük.), h=4 → 2·4³/12
  assert.ok(near(mr.principal[1].I, 4 * 8 / 12, 1e-9));
  const d1 = mr.principal[1].dir; // küçük moment: uzun kenar (30°) doğrultusundaki eksen
  assert.ok(Math.abs(Math.abs(d1[0] * c + d1[1] * s) - 1) < 1e-9);
  const txt = massPropsReport(mr);
  assert.match(txt, /Alan:\s+8/);
  assert.match(txt, /Ağırlık merkezi:\s+X: 10/);
});

// ---------------------------------------------------------------- varlık: _xf, alan bilgisi, çizim, parçalama
test('REGION varlığı: taşı/döndür/aynala (_xf) sonrası halkalar, alan, çizim, parçala', () => {
  const doc = new CadDocument();
  const e = makeRegion({ layer: 'R', colorIndex: 3 }, combineLoops([rect(0, 0, 10, 10)], [circle(5, 5, 2)], 'subtract'));
  const [id] = doc.addEntities('bölge', [e]);
  const it = doc.items.get(id);
  assert.ok(it.prims.length === 2 && it.prims.every((p) => p.t === 'pl' && p.closed));
  assert.deepEqual(it.bbox.map((v) => +v.toFixed(9)), [0, 0, 10, 10]);
  doc.transformIds('aynala', [id], [-1, 0, 0, 1, 0, 0]); // x = 0 eksenine göre ayna
  doc.transformIds('taşı', [id], translate(100, 0));
  doc.transformIds('döndür', [id], rotate(Math.PI / 2));
  const lp = regionLoops(doc.items.get(id).e);
  assert.equal(lp.length, 2);
  assert.ok(lp.map(loopArea).some((a) => near(a, 100, 1e-9)) && lp.map(loopArea).some((a) => near(a, -4 * Math.PI, 1e-9)), 'aynada yön korunur');
  assert.ok(near(entityAreaInfo(doc.items.get(id).e).area, 100 - 4 * Math.PI, 1e-9));
  const b = doc.items.get(id).bbox; // döndürülmüş: x ∈ [−10, 0], y ∈ [90, 100]
  assert.ok(near(b[0], -10, 1e-6) && near(b[2], 0, 1e-6) && near(b[1], 90, 1e-6) && near(b[3], 100, 1e-6));
  const parts = explodeEntity(doc, doc.items.get(id).e);
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => p.type === 'LWPOLYLINE' && p.flag === 1 && p.layer === 'R' && p.colorIndex === 3));
  assert.ok(near(Math.abs(entityAreaInfo(parts[0]).area) + Math.abs(entityAreaInfo(parts[1]).area), 100 + 4 * Math.PI, 1e-9));
  assert.equal(regionAreaInfo({ type: 'REGION' }), null, 'ACIS bölgesi (halkasız) alan taşımaz');
  assert.equal(explodeEntity(doc, { type: 'REGION', layer: '0' }), null);
});

// ---------------------------------------------------------------- REGION oluşturma
test('buildRegions: kapalı polyline, daire, uç uca çizgi+yay zinciri, kendini kesen ret, elips yaklaşımı', () => {
  const items = [
    { id: 1, e: LW([[0, 0], [10, 0, 1], [10, 10], [0, 10]]) },          // yaylı kapalı polyline
    { id: 2, e: CIRC(50, 50, 5) },
    { id: 3, e: { type: 'LINE', startPoint: { x: 100, y: 0 }, endPoint: { x: 110, y: 0 } } },
    { id: 4, e: { type: 'ARC', center: { x: 110, y: 5 }, radius: 5, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 } },
    { id: 5, e: { type: 'LINE', startPoint: { x: 100, y: 10 }, endPoint: { x: 110, y: 10 } } }, // ters yönde
    { id: 6, e: { type: 'LINE', startPoint: { x: 100, y: 10 }, endPoint: { x: 100, y: 0 } } },
    { id: 7, e: LW([[200, 0], [210, 10], [210, 0], [200, 4]]) },         // papyon: kendini keser
    { id: 8, e: { type: 'TEXT', text: 'x' } },
    { id: 9, e: { type: 'LINE', startPoint: { x: 300, y: 0 }, endPoint: { x: 310, y: 0 } } }, // açık kalır
    { id: 10, e: { type: 'ELLIPSE', center: { x: 0, y: 100, z: 0 }, majorAxisEndPoint: { x: 20, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 } },
  ];
  const r = buildRegions(items, { tol: 1e-4 });
  assert.equal(r.regions.length, 4);
  const byId = (id) => r.regions.find((g) => g.ids.includes(id));
  assert.ok(near(loopArea(byId(1).loop), 100 + Math.PI * 25 / 2, 1e-12));
  assert.ok(near(loopArea(byId(2).loop), 25 * Math.PI, 1e-12));
  const D = byId(3);
  assert.deepEqual(D.ids.slice().sort((a, b) => a - b), [3, 4, 5, 6]);
  assert.ok(near(loopArea(D.loop), 100 + Math.PI * 25 / 2, 1e-12), 'D şekli (yay yönü zincirde korunur)');
  assert.ok(r.rejected.some((x) => x.id === 7 && /kendini/.test(x.why)));
  assert.ok(r.unused.includes(8) && r.unused.includes(9));
  const el = byId(10);
  assert.ok(el.approx);
  assert.ok(Math.abs(loopArea(el.loop) - Math.PI * 20 * 10) < Math.PI * 20 * 10 * 1e-4, 'elips: kiriş yaklaşımı');
  assert.ok(r.regions.every((g) => loopArea(g.loop) > 0), 'bölge halkaları CCW');
});

// ---------------------------------------------------------------- komutlar (belge, geri al)
test('REGION / UNION / SUBTRACT / INTERSECT komutları: tek geri alma adımı, ilk bölgenin UID\'si korunur', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('kaynak', [LW([[0, 0], [100, 0], [100, 100], [0, 100]]), CIRC(50, 50, 20), CIRC(100, 50, 30), { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }]);
  const prev = getSysvar('DELOBJ');
  setSysvar('DELOBJ', 3);
  const r = regionCommand(doc, ids);
  assert.ok(r.ok, r.msg);
  assert.match(r.msg, /3 döngü çıkarıldı\. 3 bölge oluşturuldu/);
  assert.equal(regions(doc).length, 3);
  assert.equal(doc.items.size, 4, 'kaynaklar silindi (DELOBJ=3), çizgi kaldı');
  const [sq, c1, c2] = r.ids;
  const uid = doc.items.get(sq).e.uid;
  assert.ok(uid);
  const s = subtractCommand(doc, [sq], [c1, sq]);
  assert.ok(s.ok, s.msg);
  assert.equal(s.id, sq);
  assert.equal(doc.items.get(sq).e.uid, uid, 'sonuç ilk bölgenin kimliğini taşır');
  assert.ok(!doc.items.has(c1));
  assert.ok(near(entityAreaInfo(doc.items.get(sq).e).area, 10000 - 400 * Math.PI, 1e-12));
  const u = unionCommand(doc, [sq, c2]);
  assert.ok(u.ok);
  const seg = 2 * 900 * Math.acos(0) / 2; // c2'nin kareye taşan yarısı: x ≥ 100 yarım daire
  assert.ok(near(entityAreaInfo(doc.items.get(sq).e).area, 10000 - 400 * Math.PI + 900 * Math.PI / 2, 1e-12), String(seg));
  doc.undo();
  assert.equal(regions(doc).length, 2, 'UNION geri alındı');
  doc.undo(); doc.undo();
  assert.equal(regions(doc).length, 0);
  assert.equal(doc.items.size, 4);
  setSysvar('DELOBJ', 0);
  const r2 = regionCommand(doc, [...doc.items.keys()]);
  assert.equal(doc.items.size, 4 + 3, 'DELOBJ=0: kaynaklar korunur');
  const areaId = (id) => entityAreaInfo(doc.items.get(id).e).area;
  const sqId = r2.ids.find((id) => near(areaId(id), 10000)), c2Id = r2.ids.find((id) => near(areaId(id), 900 * Math.PI)), c1Id = r2.ids.find((id) => near(areaId(id), 400 * Math.PI));
  assert.ok(sqId && c1Id && c2Id);
  assert.equal(unionCommand(doc, [sqId]).ok, false);
  const mp = massPropsOf(doc, [sqId, c1Id]);
  assert.equal(mp.each.length, 2);
  assert.ok(near(mp.each[0].mp.area, 10000));
  assert.ok(near(mp.each[0].mp.centroid[0], 50) && near(mp.each[0].mp.centroid[1], 50));
  assert.ok(near(mp.total.area, 10000 + 400 * Math.PI), 'toplam: integraller toplanır');
  const i2 = intersectCommand(doc, [sqId, c2Id]);
  assert.ok(i2.ok && i2.id === sqId);
  assert.ok(near(areaId(sqId), 450 * Math.PI, 1e-12), 'kare ∩ daire = yarım daire');
  assert.ok(!doc.items.has(c2Id));
  const i3 = intersectCommand(doc, [c1Id, ...doc.addEntities('uzak', [makeRegion({ layer: '0' }, [circle(1000, 0, 1)])])]);
  assert.ok(i3.ok && i3.id === null && /silindi/.test(i3.msg), 'ortak alan yoksa AutoCAD gibi silinir');
  assert.ok(!doc.items.has(c1Id));
  setSysvar('DELOBJ', prev);
});

// ---------------------------------------------------------------- DXF / .vcad
const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'geri.dxf');
  return d;
}

test('DXF 2004: bölge LWPOLYLINE halkaları + VOLTCAD XDATA olarak yazılır ve tek REGION olarak geri kurulur', () => {
  const doc = new CadDocument();
  const holed = combineLoops([rect(0, 0, 100, 100)], [circle(50, 50, 20)], 'subtract');
  const [id1] = doc.addEntities('b1', [makeRegion({ layer: 'BOLGE', colorIndex: 5 }, holed)]);
  doc.addEntities('b2', [makeRegion({ layer: 'BOLGE' }, [circle(300, 0, 10)]), LW([[500, 0], [510, 0], [510, 10]], true, 'DIGER')]);
  doc.transformIds('taşı', [id1], translate(1000, 0));
  const uid = doc.items.get(id1).e.uid;
  const txt = writeDxf2004(doc);
  assert.ok(!/\n\s*REGION\s*\n/.test(txt.replace(/AcDb\w+/g, '')), 'ACIS REGION yazılmaz');
  assert.equal((txt.match(/_region/g) || []).length, 3);
  assert.match(txt, /R1\|0\|2/);
  const d = reload(txt);
  const rs = regions(d);
  assert.equal(rs.length, 2);
  const big = rs.find((it) => it.e.loops.length === 2);
  assert.ok(big, 'delikli bölge');
  assert.equal(big.e.layer, 'BOLGE');
  assert.equal(big.e.colorIndex, 5);
  assert.equal(big.e.uid, uid, 'UID korunur');
  assert.ok(near(entityAreaInfo(big.e).area, 10000 - 400 * Math.PI, 1e-9));
  assert.ok(near(regionLoops(big.e).reduce((m, l) => Math.min(m, ...l.map((p) => p.x)), Infinity), 1000, 1e-9));
  assert.equal([...d.items.values()].filter((it) => it.e.type === 'LWPOLYLINE').length, 1, 'sıradan polyline olduğu gibi');
  assert.ok(rs.every((it) => it.prims.length && it.bbox));
  assert.ok(!rs.some((it) => it.e._region));
});

test('DXF: başka CAD\'de aynalanmış halkalar yeniden yönlendirilir; pafta/blok içi işaretler', () => {
  const tagLW = (pts, tag) => ({ ...LW(pts), _region: tag });
  const doc = new CadDocument();
  // ters yönlü dış halka + aynı yönlü (yanlış) delik
  doc._insert(tagLW([[0, 10], [10, 10], [10, 0], [0, 0]], 'R9|0|2'));
  doc._insert(tagLW([[2, 2], [8, 2], [8, 8], [2, 8]], 'R9|1|2'));
  doc.layouts = [{ name: 'P1', entities: [tagLW([[0, 0], [1, 0], [1, 1]], 'R3|0|1')], viewports: [] }];
  doc.blocks.set('B', { name: 'B', entities: [tagLW([[0, 0], [2, 0], [2, 2]], 'R4|0|1'), { type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }] });
  const n = restoreRegions({}, doc);
  assert.equal(n, 3);
  const r = regions(doc)[0].e;
  assert.deepEqual(regionLoops(r).map((l) => Math.sign(loopArea(l))), [1, -1]);
  assert.ok(near(regionAreaInfo(r).area, 64));
  assert.equal(doc.layouts[0].entities[0].type, 'REGION');
  assert.deepEqual(doc.blocks.get('B').entities.map((e) => e.type), ['REGION', 'LINE']);
});

test('.vcad yerel biçim ve DXF R12 (sınır çizgileri)', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('b', [makeRegion({ layer: 'R' }, combineLoops([rect(0, 0, 10, 10)], [circle(5, 5, 2)], 'subtract'))]);
  doc.transformIds('ölçekle', [id], [2, 0, 0, 2, 0, 0]);
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  const e = [...d2.items.values()][0].e;
  assert.equal(e.type, 'REGION');
  assert.ok(near(regionAreaInfo(e).area, 4 * (100 - 4 * Math.PI), 1e-12));
  const r12 = writeDxf(doc);
  assert.ok(/\nPOLYLINE\r?\n|\nLINE\r?\n/.test(r12), 'R12: bölge sınırı çizgi olarak');
});

test('komut eylemleri (sahte düzenleyici): REGION → SUBTRACT (ikinci seçim) → MASSPROP penceresi', async () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('k', [LW([[0, 0], [10, 0], [10, 10], [0, 10]]), CIRC(5, 5, 2)]);
  const msgs = [], dlg = [];
  const ed = {
    doc, sel: new Set([a, b]), app: { message: (m, err) => msgs.push([m, !!err]) }, selectionChanged() {},
    askSelection: async () => [...ed.doc.items.keys()].filter((id) => regionAreaInfo(ed.doc.items.get(id).e)?.area < 20),
  };
  const h = (tag, attrs, ...kids) => ({ tag, attrs, kids });
  setHost({ h, openDlg: (build) => { build({ append: (...x) => dlg.push(...x) }, () => {}, () => {}); }, saveBlob() {}, fmt: String });
  try {
    registry.actions.region(ed, ed.app);
    assert.equal(regions(doc).length, 2);
    assert.equal(ed.sel.size, 2);
    const outer = [...ed.sel].find((id) => regionAreaInfo(doc.items.get(id).e).area > 50);
    ed.sel = new Set([outer]);
    await registry.actions.regsubtract(ed, ed.app);
    assert.equal(regions(doc).length, 1);
    assert.ok(near(regionAreaInfo(doc.items.get(outer).e).area, 100 - 4 * Math.PI, 1e-12));
    assert.deepEqual([...ed.sel], [outer]);
    registry.actions.massprop(ed, ed.app);
    const pre = dlg.find((x) => x.tag === 'pre');
    assert.match(pre.kids[0], /Alan:\s+87[,.]43/);
    assert.ok(msgs.every(([, err]) => !err), JSON.stringify(msgs));
  } finally { setHost(null); }
});

test('eklenti kayıtları: komutlar, tess/parçalama kancaları, DXF yazıcı sırası', () => {
  for (const k of ['REGION', 'REG', 'UNION', 'UNI', 'SUBTRACT', 'SU', 'INTERSECT', 'IN', 'MASSPROP', 'BOLGE', 'FARK', 'KESISIM', 'BIRLESIM']) assert.ok(registry.commands[k], k);
  assert.ok(registry.entityTess.REGION && registry.exploders.REGION);
  const names = registry.dxfWriters.map((f) => f.name);
  assert.ok(names.indexOf('regionDxfWriter') >= 0 && names.indexOf('regionDxfWriter') < names.indexOf('writeWithXdata'), names.join());
  assert.ok(registry.needsSel.has('region') && registry.needsSel.has('massprop'));
  // ACIS (halkasız) REGION çizilmez, eskisi gibi
  const doc = new CadDocument();
  const [id] = doc.addEntities('acis', [{ type: 'REGION', layer: '0' }]);
  assert.equal(doc.items.get(id).prims.length, 0);
  assert.ok(I);
  assert.ok(mul);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (regresyon)
const LN = (id, x0, y0, x1, y1) => ({ id, e: { type: 'LINE', startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 } } });

test('REGION zincirleme seçim sırasından bağımsız: sarkan çizgi / köşeye değen duvar çizgisi döngüyü bozmaz', () => {
  const sq = [LN(1, 0, 0, 10, 0), LN(2, 10, 0, 10, 10), LN(3, 10, 10, 0, 10), LN(4, 0, 10, 0, 0)];
  for (const items of [
    [LN(5, 0, 0, -5, 0), ...sq],                      // sarkan çizgi başta
    [sq[0], LN(5, 10, 0, 15, 0), ...sq.slice(1)],     // ortada
    [...sq, LN(5, 10, 10, 20, 20)],                   // sonda
    [sq[2], LN(5, 10, 10, 20, 20), LN(6, 20, 20, 30, 20), sq[0], sq[3], sq[1]], // iki parçalı sarkan kol
  ]) {
    const r = buildRegions(items);
    assert.equal(r.regions.length, 1, JSON.stringify(r.unused));
    assert.deepEqual(r.regions[0].ids.slice().sort(), [1, 2, 3, 4]);
    assert.ok(near(loopArea(r.regions[0].loop), 100, 1e-12));
    assert.ok(r.unused.includes(5) && !r.unused.some((id) => id <= 4));
  }
  // ortak köşeli iki kare (8 şekli): iki bölge
  const eight = buildRegions([...sq, LN(11, 10, 10, 20, 10), LN(12, 20, 10, 20, 20), LN(13, 20, 20, 10, 20), LN(14, 10, 20, 10, 10)]);
  assert.equal(eight.regions.length, 2);
  assert.equal(eight.unused.length, 0);
  // ortak kenarlı iki kare: en az bir döngü çıkar, artan yol kullanılmaz
  const shared = buildRegions([...sq, LN(21, 10, 0, 20, 0), LN(22, 20, 0, 20, 10), LN(23, 20, 10, 10, 10)]);
  assert.ok(shared.regions.length >= 1);
  assert.ok(shared.regions.every((g) => [100, 200].some((a) => near(Math.abs(loopArea(g.loop)), a, 1e-12))));
});

test('loopSelfIntersects: kısa parça + teğete yakın yay komşuluğu yanlış "kendini kesiyor" vermez', () => {
  const lp = [{ x: 0, y: 0, b: 0 }, { x: 0.9733303560166504, y: 0, b: 0.00008258381525277945 }, { x: 1.9466607120333008, y: 0, b: 0 },
    { x: 1.9467421335854485, y: 3.3419932858152916e-9, b: 0 }, { x: 3.5617678551424405, y: 0, b: 0 },
    { x: 3.5617678551424405, y: 3.5617678551424405, b: 0 }, { x: 0, y: 3.5617678551424405, b: 0 }];
  assert.ok(!loopSelfIntersects(lp));
  const r = buildRegions([{ id: 1, e: LW(lp.map((p) => [p.x, p.y, p.b])) }]);
  assert.equal(r.regions.length, 1, JSON.stringify(r.rejected));
  // gerçek kesişim hâlâ bulunur: komşu parçaların geri dönüşü (diken) ve papyon
  assert.ok(loopSelfIntersects([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]));
  assert.ok(loopSelfIntersects([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 0 }, { x: 0, y: 2 }]));
});

test('DXF geri kurma: başka CAD\'de kopyalanan (aynı XDATA anahtarlı) halkalar ayrı bölgeler olur', () => {
  const tagLW = (pts, tag) => ({ ...LW(pts), _region: tag });
  const doc = new CadDocument();
  doc._insert(tagLW([[0, 0], [10, 0], [10, 10], [0, 10]], 'R1|0|1'));
  doc._insert(tagLW([[5, 0], [15, 0], [15, 10], [5, 10]], 'R1|0|1'));   // kopya (yarım genişlik kaydırılmış)
  doc._insert(tagLW([[100, 0], [110, 0], [110, 10], [100, 10]], 'R2|0|2'));
  doc._insert(tagLW([[102, 2], [108, 2], [108, 8], [102, 8]], 'R2|1|2'));
  doc._insert(tagLW([[200, 0], [210, 0], [210, 10], [200, 10]], 'R2|0|2')); // iki halkalı bölgenin kopyası
  doc._insert(tagLW([[202, 2], [208, 2], [208, 8], [202, 8]], 'R2|1|2'));
  assert.equal(restoreRegions({}, doc), 4);
  const rs = doc.order.map((id) => doc.items.get(id).e);
  assert.ok(rs.every((e) => e.type === 'REGION'));
  assert.deepEqual(rs.map((e) => e.loops.length), [1, 1, 2, 2]);
  assert.deepEqual(rs.map((e) => regionAreaInfo(e).area), [100, 100, 64, 64]);
  assert.equal(new Set(rs.map((e) => e.uid)).size, 4, 'kopyalar ayrı UID alır');
});

test('DXF geri kurma doğrusal zamanlı: çok sayıda bölge + çizgi, sıra korunur', () => {
  const doc = new CadDocument();
  const N = 40000, R = 2000;
  for (let i = 0; i < N; i++) {
    doc._insert({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0 }, endPoint: { x: i, y: 1 } });
    if (i % (N / R) === 0) doc._insert({ ...LW([[i, 5], [i + 1, 5], [i + 1, 6]]), _region: `R${i}|0|1` });
  }
  const t0 = performance.now();
  assert.equal(restoreRegions({}, doc), R);
  const dt = performance.now() - t0;
  assert.ok(dt < budget(1500), `restoreRegions ${dt.toFixed(0)} ms`);
  assert.equal(doc.order.length, N + R);
  assert.equal(new Set(doc.order).size, doc.order.length);
  assert.deepEqual(doc.order.slice(0, 4).map((id) => doc.items.get(id).e.type), ['LINE', 'REGION', 'LINE', 'LINE'], 'bölge ilk halkanın yerinde');
});

test('büyük bölgedeki küçük delik/adacık kaybolmaz; sınıra yapışık küçük halka için uyarı', () => {
  const big = [rect(0, 0, 1e6, 1e6)], tiny = [circle(10, 10, 0.001)];
  const s = combineLoops(big, tiny, 'subtract');
  assert.equal(s.length, 2);
  assert.ok(near(areaOf(s), 1e12 - Math.PI * 1e-6, 1e-15));
  assert.ok(near(loopArea(s[1]), -Math.PI * 1e-6, 1e-9), 'delik CW');
  assert.equal(combineLoops(big, tiny, 'intersect').length, 1);
  assert.ok(near(areaOf(combineLoops(big, tiny, 'intersect')), Math.PI * 1e-6, 1e-9));
  assert.equal(combineLoops(big, [circle(2e6, 10, 0.001)], 'union').length, 2);
  // delikli sonuç sonraki işlemlerde de korunur (normalizeLoops kendi boyutuna göre süzer)
  assert.equal(normalizeLoops(s).length, 2);
  assert.equal(subtractAll([s], [[rect(5e5, 5e5, 6e5, 6e5)]]).length, 3);
  // REGION: büyük dikdörtgenle birlikte seçilen küçük daire reddedilmez
  const br = buildRegions([{ id: 1, e: LW([[0, 0], [1e6, 0], [1e6, 1e6], [0, 1e6]]) }, { id: 2, e: CIRC(10, 10, 0.001) }]);
  assert.equal(br.regions.length, 2, JSON.stringify(br.rejected));
  // sınıra yapışık küçük halka: bozulabilir → bilgi sayacı ve komut uyarısı
  const info = {};
  combineLoops(big, [circle(0, 5e5, 0.001)], 'subtract', info);
  assert.equal(info.tiny, 1);
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('t', [makeRegion({ layer: '0' }, big), makeRegion({ layer: '0' }, [circle(0, 5e5, 0.001)])]);
  assert.match(subtractCommand(doc, [a], [b]).msg, /Uyarı: 1 halka/);
  const doc2 = new CadDocument();
  const [c, d] = doc2.addEntities('t', [makeRegion({ layer: '0' }, big), makeRegion({ layer: '0' }, tiny)]);
  assert.doesNotMatch(subtractCommand(doc2, [c], [d]).msg, /Uyarı/);
  assert.equal(doc2.items.get(c).e.loops.length, 2);
});
