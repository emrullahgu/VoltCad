// Yerel kesimli boolean (src/kernel3d/localcsg.js): kapalılık, kapsama–dışlama bağıntıları, eş yüzey ve değen gövdeler, büyük
// koordinat, süre; manifold olmayan kenarların ayrılması ve ayrılan katının dilimlenmesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csgBoolean } from '../src/kernel3d/csg.js';
import { separateSheets } from '../src/kernel3d/localcsg.js';
import { primitive, sliceMesh, xf3Mesh, mul3, translate3, rotate3 } from '../src/kernel3d/solids.js';
import { meshVolume as V, checkClosed, meshBBox, concatMeshes } from '../src/kernel3d/mesh.js';

const P = (k, p, at = [0, 0, 0], ax = [0, 0, 1], a = 0, s = 64) => xf3Mesh(primitive(k, p, s), mul3(translate3(...at), rotate3([0, 0, 0], ax, a)));
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e * Math.max(1e-12, Math.abs(b)), `${m}: ${a} ≈ ${b}`);
/** Üç işlem: hepsi kapalı, V(A∪B)+V(A∩B)=V(A)+V(B), V(A−B)+V(A∩B)=V(A) */
function three(name, a, b, method = 'local', e = 1e-9) {
  const r = {};
  for (const k of ['union', 'intersect', 'subtract']) {
    r[k] = csgBoolean(k, [a, b], { method });
    assert.ok(r[k].closed || !r[k].mesh.tri.length, `${name} ${k}: ${JSON.stringify(r[k].check)}`);
  }
  near(V(r.union.mesh) + V(r.intersect.mesh), V(a) + V(b), e, name + ' birleşim + kesişim');
  near(V(r.subtract.mesh) + V(r.intersect.mesh), V(a), e, name + ' fark + kesişim');
  return r;
}

test('eğri yüzeyli katılar: kapalı sonuç, bağıntılar, makul süre', () => {
  const t0 = performance.now();
  const s = three('küre – küre', P('sphere', { r: 5 }), P('sphere', { r: 5 }, [4, 1, 2]));
  const d = Math.sqrt(21), lens = (Math.PI * (10 - d) ** 2 * (d * d + 20 * d)) / (12 * d);
  near(V(s.intersect.mesh), lens, 0.01, 'küre merceği');
  three('simit – silindir', P('torus', { R: 8, r: 2 }), P('cylinder', { r: 3, h: 20 }, [8, 0, -10]));
  const c = three('silindir – silindir', P('cylinder', { r: 3, h: 20 }, [0, 0, -10]), P('cylinder', { r: 3, h: 20 }, [-10, 0, 0], [0, 1, 0], Math.PI / 2));
  near(V(c.intersect.mesh), (16 / 3) * 27, 0.005, 'Steinmetz katısı 16r³/3');
  assert.ok(performance.now() - t0 < 30000, 'BSP ile dakika süren işlemler');
});

test('eş yüzey, iç içe, değen ve ayrık gövdeler', () => {
  const b = P('box', { dx: 10, dy: 10, dz: 10 });
  const same = three('aynı kutu', b, b);
  assert.equal(same.subtract.mesh.tri.length, 0); near(V(same.union.mesh), 1000, 1e-12, 'aynı');
  assert.equal(three('yüz yüze', b, P('box', { dx: 10, dy: 10, dz: 10 }, [10, 0, 0])).union.mesh.tri.length / 3, 12, 'ortak yüz kalkar, yüzler birleşir');
  three('taban eş düzlemli', b, P('box', { dx: 5, dy: 5, dz: 10 }, [2, 2, 0]));
  near(V(three('iç boşluk', b, P('sphere', { r: 3 }, [5, 5, 5])).subtract.mesh), 1000 - V(P('sphere', { r: 3 })), 1e-12, 'boşluk');
  const far = three('ayrık', b, P('box', { dx: 1, dy: 1, dz: 1 }, [30, 0, 0]));
  assert.equal(far.intersect.mesh.tri.length, 0); near(V(far.union.mesh), 1001, 1e-12, 'ayrık birleşim');
});

test('teğet silindir: kalan dört köşe parçası ayrı ve kapalıdır, dilimlenebilir', () => {
  const r = three('teğet', P('box', { dx: 10, dy: 10, dz: 10 }), P('cylinder', { r: 5, h: 10 }, [5, 5, 0])).subtract;
  assert.ok(r.closed);
  const s = sliceMesh(r.mesh, [0, 0, 1], 4);
  assert.ok(checkClosed(s.pos).closed && checkClosed(s.neg).closed);
  near(V(s.neg), V(r.mesh) * 0.4, 1e-9, 'dilim');
});

test('metre birimli UTM koordinatında küçük katı', () => {
  const at = [500000, 4400000, 900], a = P('sphere', { r: 0.05 }, at), b = P('box', { dx: 0.1, dy: 0.1, dz: 0.1 }, at);
  // koordinat yuvarlaması 5e-10 m: hacim bağıntısı bu ölçüde sağlanır
  const r = three('UTM', a, b, 'local', 1e-7);
  const s = sliceMesh(r.union.mesh, [1, 2, 0.5], 500000 + 2 * 4400000 + 450 + 0.01);
  assert.ok(checkClosed(s.pos).closed && checkClosed(s.neg).closed);
});

test('rastgele çiftler: ızgaraya oturan (eş yüzey / kenar) ve serbest konumlar', () => {
  let s = 11;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  for (let i = 0; i < 60; i++) {
    const g = i % 2, r = (a, b) => (g ? a + Math.round(rnd() * (b - a)) : a + rnd() * (b - a));
    const mk = () => {
      const k = ['box', 'wedge', 'cylinder', 'cone', 'sphere', 'pyramid'][(rnd() * 6) | 0];
      const p = { dx: r(2, 8), dy: r(2, 8), dz: r(2, 8), r: r(1, 4), r2: k === 'cone' ? r(0, 2) : 0, h: r(2, 8), n: 3 + ((rnd() * 4) | 0) };
      const ax = g ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]][(rnd() * 3) | 0] : [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5];
      return P(k, p, [r(-3, 3), r(-3, 3), r(-3, 3)], ax, g ? (((rnd() * 4) | 0) * Math.PI) / 2 : rnd() * 6, 16);
    };
    three('çift ' + i, mk(), mk(), 'local', 1e-7);
  }
});

test('BSP yedeği yerel kesimle aynı hacmi verir; separateSheets açık ağa dokunmaz', () => {
  const a = P('box', { dx: 10, dy: 10, dz: 10 }), b = P('cylinder', { r: 2, h: 12 }, [5, 5, -1], [0, 0, 1], 0, 24);
  const l = three('yerel', a, b), t = three('bsp', a, b, 'bsp');
  for (const k of Object.keys(l)) near(V(l[k].mesh), V(t[k].mesh), 1e-9, k);
  const open = { pos: a.pos, tri: a.tri.slice(3) };
  assert.equal(separateSheets(open), open);
  const two = concatMeshes([a, xf3Mesh(a, translate3(20, 0, 0))]);
  assert.equal(separateSheets(two), two);
  assert.deepEqual(meshBBox(l.union.mesh), [0, 0, -1, 10, 10, 11]);
});
