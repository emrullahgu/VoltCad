// 3B katı çekirdeği eklentileri (src/kernel3d/solids.js, mesh.js meshMass / revolveRings): hazır katılar, dilimleme, loft,
// konik ekstrüzyon, 3B dönüşüm — hacim, alan, kütle merkezi ve atalet analitik değerlerle; sonuçlar su geçirmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, cylinder, meshVolume, meshArea, meshCentroid, meshMass, meshBBox, checkClosed, translateMesh, revolveRings, extrudeRings, concatMeshes } from '../src/kernel3d/mesh.js';
import { csgBoolean } from '../src/kernel3d/csg.js';
import {
  primitive, primitiveProps, sliceMesh, loftRings, taperRings, xf3Mesh, xf3Props, rotate3, mirror3, scale3, align3, apply3, mul3, det3,
  isPlanar3, similarity3, translate3,
} from '../src/kernel3d/solids.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const rel = (a, b, tol, msg = '') => near(a, b, Math.abs(b) * tol + 1e-12, msg);
const closed = (m, msg = '') => { const c = checkClosed(m); assert.ok(c.closed, `${msg} ${JSON.stringify(c)}`); assert.ok(meshVolume(m) > 0, `${msg} hacim`); };
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

test('hazır katılar kapalı ve dışa dönük; düz yüzlüler kesin, eğriler bölümle analitik değere yakınsar', () => {
  const b = primitive('box', { dx: 4, dy: -3, dz: 2 });
  closed(b); near(meshVolume(b), 24, 1e-12); near(meshArea(b), 52, 1e-12); assert.deepEqual(meshBBox(b), [0, -3, 0, 4, 0, 2]);
  for (const [dx, dy, dz] of [[6, 4, 3], [-6, 4, 3], [6, -4, -3]]) {
    const w = primitive('wedge', { dx, dy, dz });
    closed(w, 'kama'); near(meshVolume(w), 36, 1e-12); near(meshArea(w), 24 + 12 + 18 + 4 * Math.hypot(6, 3), 1e-12);
    const c = meshCentroid(w); near(c[0], dx / 3, 1e-12); near(c[1], dy / 2, 1e-12); near(c[2], dz / 3, 1e-12);
  }
  const p = primitive('pyramid', { n: 4, r: Math.SQRT2, h: 3, a: Math.PI / 4 });
  closed(p, 'piramit'); near(meshVolume(p), 4, 1e-12); near(meshCentroid(p)[2], 0.75, 1e-12);
  for (const [k, q] of [['cylinder', { r: 2, h: 5 }], ['cone', { r: 2, r2: 0, h: 6 }], ['cone', { r: 3, r2: 1, h: 4 }], ['cone', { r: 0, r2: 2, h: 4 }], ['cone', { r: 3, r2: 1, h: -4 }], ['cylinder', { r: 2, h: -5 }], ['sphere', { r: 3 }], ['torus', { R: 5, r: 1.5 }]]) {
    const x = primitiveProps(k, q);
    let prev = Infinity;
    for (const seg of [32, 64, 256]) {
      const m = primitive(k, q, seg), M = meshMass(m), tag = `${k} ${JSON.stringify(q)} ${seg}`;
      closed(m, tag);
      const err = Math.abs(M.volume - x.volume) / x.volume;
      assert.ok(M.volume < x.volume && err < prev / 3, tag); prev = err; // içten yaklaşım, ikinci derece yakınsama
      if (seg === 256) {
        assert.ok(err < 1.1e-3, tag); rel(meshArea(m), x.area, 1e-3, tag);
        for (let i = 0; i < 3; i++) near(M.centroid[i], x.centroid[i], 1e-3, tag);
        for (const i of [0, 4, 8]) rel(M.inertia[i], x.inertia[i], 3e-3, tag);
        meshBBox(m).forEach((v, i) => near(v, x.bbox[i], 1e-9, tag));
      }
    }
  }
  assert.throws(() => primitive('torus', { R: 1, r: 2 }));
  assert.throws(() => primitive('cylinder', { r: 0, h: 2 }));
  assert.throws(() => primitive('box', { dx: 1, dy: 0, dz: 1 }));
});

test('kütle: kutunun ataleti kesin; UTM ölçeğinde hacim ve merkez duyarlığı', () => {
  const [a, b, c] = [2, 3, 5], M = meshMass(box(0, 0, 0, a, b, c));
  const V = a * b * c; near(M.volume, V, 1e-12);
  near(M.inertia[0], (V * (b * b + c * c)) / 12, 1e-9); near(M.inertia[4], (V * (a * a + c * c)) / 12, 1e-9); near(M.inertia[8], (V * (a * a + b * b)) / 12, 1e-9);
  for (const i of [1, 2, 3, 5, 6, 7]) near(M.inertia[i], 0, 1e-9);
  const U = meshMass(translateMesh(box(0, 0, 0, 0.1, 0.2, 0.3), 500000, 4400000, 900));
  rel(U.volume, 0.006, 1e-8); near(U.centroid[0], 500000.05, 1e-7); near(U.centroid[1], 4400000.1, 1e-7); near(U.centroid[2], 900.15, 1e-7);
  // eğik kutuda çarpımlar: 90° Z dönmesi Ixx ↔ Iyy
  const R = meshMass(xf3Mesh(box(0, 0, 0, a, b, c), rotate3([1, 1, 1], [0, 0, 1], Math.PI / 2)));
  near(R.inertia[0], M.inertia[4], 1e-9); near(R.inertia[4], M.inertia[0], 1e-9);
});

test('3B dönüşümler: dönme, ayna, ölçek, hizalama; ağ ve analitik özellikler birlikte taşınır', () => {
  assert.deepEqual(apply3(rotate3([0, 0, 0], [0, 0, 2], Math.PI / 2), 1, 0, 5).map((v) => +v.toFixed(12) + 0), [0, 1, 5]);
  const M = mul3(translate3(10, -4, 3), mul3(rotate3([1, 2, 3], [1, 1, 0.3], 0.7), scale3([5, 5, 5], 1.7)));
  near(similarity3(M), 1.7, 1e-12); assert.ok(!isPlanar3(M)); assert.ok(isPlanar3(translate3(1, 2, 3))); near(det3(M), 1.7 ** 3, 1e-9);
  const m0 = primitive('cone', { r: 3, r2: 1, h: 4 }, 512), x = xf3Props(primitiveProps('cone', { r: 3, r2: 1, h: 4 }), M), m = xf3Mesh(m0, M), K = meshMass(m);
  closed(m); rel(K.volume, x.volume, 1e-3); rel(meshArea(m), x.area, 1e-3);
  for (let i = 0; i < 3; i++) near(K.centroid[i], x.centroid[i], 2e-3);
  for (let i = 0; i < 9; i++) near(K.inertia[i], x.inertia[i], 3e-3 * x.inertia[0]);
  const mir = xf3Mesh(m0, mirror3([1, 0, 0], [1, 0.2, 0.5])); closed(mir); rel(meshVolume(mir), meshVolume(m0), 1e-12);
  const src = [[1, 1, 1], [3, 1, 1], [1, 4, 1]], dst = [[7, 0, 2], [7, 5, 2], [7, 0, 9]], A = align3(src, dst);
  apply3(A, ...src[0]).forEach((v, i) => near(v, dst[0][i], 1e-12));
  apply3(A, ...src[1]).forEach((v, i) => near(v, [7, 2, 2][i], 1e-12));
  apply3(A, ...src[2]).forEach((v, i) => near(v, [7, 0, 5][i], 1e-12));
  near(det3(A), 1, 1e-12);
  near(det3(align3([[0, 0, 0], [1, 0, 0]], [[0, 0, 0], [-1, 0, 0]])), 1, 1e-12);
  assert.equal(align3([[0, 0, 0], [1, 0, 0], [2, 0, 0]], dst), null);
});

test('dilimleme: iki parça da kapalı, V₁ + V₂ = V; kesit yüzü analitik', () => {
  const b = box(0, 0, 0, 4, 3, 2);
  let r = sliceMesh(b, [0, 0, 2], 1); // birim olmayan normal: 2z = 1
  closed(r.pos); closed(r.neg); near(meshVolume(r.neg), 6, 1e-12); near(meshVolume(r.pos), 18, 1e-12); near(meshArea(r.neg), 24 + 7, 1e-12);
  // yüze yapışık ve kenardan geçen düzlem
  r = sliceMesh(b, [0, 0, 1], 2); assert.equal(r.pos, null); near(meshVolume(r.neg), 24, 1e-12); closed(r.neg);
  r = sliceMesh(b, [0, 0, 1], 5); assert.equal(r.pos, null);
  r = sliceMesh(b, [3, -4, 0], 0); closed(r.pos); closed(r.neg); near(meshVolume(r.pos), 12, 1e-12); near(meshVolume(r.neg), 12, 1e-12);
  // delikli, içbükey, boşluklu ve çok parçalı gövdeler, rastgele düzlemler
  const plate = extrudeRings([[[0, 0], [10, 0], [10, 6], [6, 6], [6, 3], [0, 3]], [[1, 1], [2, 1], [2, 2], [1, 2]], [[7, 1], [9, 1], [9, 5], [7, 5]]], 0, 2);
  const hollow = csgBoolean('subtract', [box(0, 0, 0, 6, 6, 6), box(1, 1, 1, 5, 5, 5)]).mesh;
  const bodies = [plate, hollow, primitive('sphere', { r: 3 }, 32), primitive('torus', { R: 5, r: 1.5 }, 32), cylinder(0, 0, 0, 2, 5, 48), concatMeshes([box(0, 0, 0, 1, 1, 1), box(3, 0, 0, 4, 1, 1)])];
  for (const [k, m] of bodies.entries()) {
    const c = meshCentroid(m), V = meshVolume(m);
    const planes = [[1, 0, 0], [0, 1, 0], [0, 0, 1], ...Array.from({ length: 12 }, () => [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5])];
    for (const n of planes) for (const off of [0, 0.37, -0.81]) {
      const d = n[0] * (c[0] + off) + n[1] * (c[1] + off) + n[2] * (c[2] + off), s = sliceMesh(m, n, d);
      let sum = 0;
      for (const q of [s.pos, s.neg]) if (q) { closed(q, `gövde ${k} düzlem ${n}`); sum += meshVolume(q); }
      rel(sum, V, 1e-9, `gövde ${k} düzlem ${n}`);
    }
  }
  // UTM ölçeği
  r = sliceMesh(translateMesh(box(0, 0, 0, 4, 3, 2), 500000, 4400000, 0), [1, 0, 0], 500001);
  closed(r.neg); near(meshVolume(r.neg), 6, 1e-8); near(meshVolume(r.pos), 18, 1e-8);
});

test('loft: kesik piramit, dörtgen → daire geçişi, noktaya kapanma, çok kesit, azalan kot', () => {
  const sq = (a) => [[[-a, -a], [a, -a], [a, a], [-a, a]]], ci = (r, n = 64) => [Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)])];
  let m = loftRings([{ rings: sq(2), z: 0 }, { rings: sq(1), z: 3 }]);
  closed(m); near(meshVolume(m), 28, 1e-12); // h/3·(A1 + A2 + √(A1·A2)) = 16 + 4 + 8
  m = loftRings([{ rings: sq(1), z: 3 }, { rings: sq(2), z: 0 }]); closed(m); near(meshVolume(m), 28, 1e-12);
  m = loftRings([{ rings: sq(2), z: 1 }, { point: [0.5, 0], z: 4 }]); closed(m); near(meshVolume(m), 16, 1e-12);
  m = loftRings([{ rings: sq(2), z: 0 }, { rings: sq(2), z: 5 }, { rings: sq(1), z: 8 }]); closed(m); near(meshVolume(m), 108, 1e-12);
  m = loftRings([{ rings: sq(2), z: 0 }, { rings: ci(1.5), z: 3 }]); closed(m);
  // dört köşe simetrisi: geçiş burulmaz → merkez eksende
  const c = meshCentroid(m); near(c[0], 0, 1e-9); near(c[1], 0, 1e-9);
  const V = meshVolume(m); assert.ok(V > 3 * Math.PI * 2.25 * 0.99 && V < 48, String(V));
  m = loftRings([{ rings: ci(3), z: 0 }, { rings: ci(1), z: 4 }]); closed(m); rel(meshVolume(m), primitiveProps('cone', { r: 3, r2: 1, h: 4 }).volume, 2e-3);
  assert.throws(() => loftRings([{ rings: sq(1), z: 0 }, { rings: sq(1), z: 0 }]));
  assert.throws(() => loftRings([{ rings: sq(1), z: 0 }]));
});

test('konik ekstrüzyon: kare → kesik piramit, delik genişler, fazla açı reddedilir', () => {
  const sq = [[0, 0], [4, 0], [4, 4], [0, 4]], a = Math.atan(1 / 3);
  let m = taperRings([sq], 1, 3, a); closed(m); near(meshVolume(m), 28, 1e-9); assert.deepEqual(meshBBox(m), [0, 0, 1, 4, 4, 4]);
  m = taperRings([sq], 1, -3, a); closed(m); near(meshVolume(m), 28, 1e-9); near(meshBBox(m)[2], -2, 1e-12);
  m = taperRings([sq], 0, 3, -a); closed(m); near(meshVolume(m), 16 + 36 + 24, 1e-9);
  m = taperRings([[[0, 0], [10, 0], [10, 10], [0, 10]], [[4, 4], [6, 4], [6, 6], [4, 6]]], 0, 3, a); closed(m);
  near(meshVolume(m), (100 + 64 + 80) - (4 + 16 + 8), 1e-9);
  assert.throws(() => taperRings([sq], 0, 10, a));
  assert.throws(() => taperRings([[[0, 0], [10, 0], [10, 10], [0, 10]], [[1, 4], [6, 4], [6, 6], [1, 6]]], 0, 3, a), 'delik dış sınırı geçer');
});

test('döndürme: delikli profil tam turda iç boşluk, kısmi açıda delikli kapak (Pappus)', () => {
  const out = [[2, 0], [6, 0], [6, 4], [2, 4]], hole = [[3, 1], [4, 1], [4, 2], [3, 2]];
  const k = (seg) => (Math.sin((2 * Math.PI) / seg) * seg) / (2 * Math.PI); // çokgen / daire alan oranı
  const V = 2 * Math.PI * (4 * 16 - 3.5 * 1);
  let m = revolveRings([out, hole], [0, 0], [0, 1], 2 * Math.PI, 64); closed(m); near(meshVolume(m), V * k(64), 1e-9);
  m = revolveRings([out, hole], [0, 0], [0, 1], Math.PI / 2, 64); closed(m); near(meshVolume(m), (V * k(64)) / 4, 1e-9);
  m = revolveRings([out, hole], [0, 0], [0, -1], -Math.PI, 64); closed(m); near(meshVolume(m), (V * k(64)) / 2, 1e-9);
});
