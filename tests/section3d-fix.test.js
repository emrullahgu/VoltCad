// section3d inceleme düzeltmeleri: HLR düşey kenar / ortak köşegen, bitişik gövdelerde kapak, gövde başına iç içelik,
// alt yüzde kesit, görüntüleyicide kapak kurulumunun ertelenmesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CadDocument } from '../src/document.js';
import { collect3D, Viewer3D } from '../src/view3d.js';
import { box, cylinder } from '../src/kernel3d/mesh.js';
import { computeHLR, mergeSegments, NAMED_VIEWS } from '../src/hlr.js';
import {
  sectionCaps, sectionMesh, zPlane, flipPlane, closedTriangleMask, triangleComponents, buildRegionsByBody, computeSection,
} from '../src/section3d.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const soup = (m) => { const o = new Float64Array(m.tri.length * 3); for (let i = 0; i < m.tri.length; i++) { const v = m.tri[i] * 3; o[3 * i] = m.pos[v]; o[3 * i + 1] = m.pos[v + 1]; o[3 * i + 2] = m.pos[v + 2]; } return o; };
const cat = (...a) => { const o = new Float64Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const len = (S) => S.reduce((s, q) => s + Math.hypot(q[2] - q[0], q[3] - q[1]), 0);
const CUBE = () => soup(box(0, 0, 0, 10, 10, 10));
// küp [0,10]³ eğik görünüşte: 9 görünür + 3 gizli kenar (kaba ışın izleme ile doğrulanmış uzunluklar)
const D = Math.sqrt(200 / 3); // izometrik görünüşte kenar izdüşümü √(2/3)·10

test('HLR: dx ≈ −0 gürültülü düşey parça mergeSegments\'te kaybolmaz', () => {
  const r = mergeSegments([[0, 0, -5.5e-16, 10]], []);
  assert.equal(r.visible.length, 1);
  near(len(r.visible), 10, 1e-9);
  // tek düşey tel, eğik görünüş (u'nun küçük z bileşeni)
  const w = computeHLR({ tris: [], lines: [0, 0, 0, 0, 0, 10], dir: [1.3, 1, -1] });
  assert.equal(w.visible.length, 1);
  assert.ok(len(w.visible) > 0);
  // küpün 4 düşey kenarı da çıkar
  const c = computeHLR({ tris: CUBE(), dir: [1.3, 1, -1] });
  near(len(c.visible), 73.32, 0.01, 'görünür');
  near(len(c.hidden), 24.44, 0.01, 'gizli');
  assert.equal(c.visible.length, 9); assert.equal(c.hidden.length, 3);
});

test('HLR: öndeki eş düzlemli üçgenlerin ortak köşegenine düşen gizli kenar gizli kalır (İzo görünüşler)', () => {
  for (const k of ['iso', 'isoNE']) {
    const r = computeHLR({ tris: CUBE(), dir: NAMED_VIEWS[k].dir, up: NAMED_VIEWS[k].up });
    assert.equal(r.visible.length, 9, k); assert.equal(r.hidden.length, 3, k);
    near(len(r.visible), 9 * D, 1e-3, `${k} görünür`);
    near(len(r.hidden), 3 * D, 1e-3, `${k} gizli`);
  }
  // genel eğik görünüş değişmedi
  const g = computeHLR({ tris: CUBE(), dir: [0.7, 1.9, -0.4] });
  assert.equal(g.visible.length, 9); assert.equal(g.hidden.length, 3);
});

test('kapak: üst üste / yan yana bitişik kapalı gövdeler doldurulur', () => {
  const st = cat(CUBE(), soup(box(0, 0, 10, 10, 10, 20)));
  assert.ok(closedTriangleMask(st).every((x) => x === 1));
  near(sectionCaps(st, zPlane(5)).area, 100, 1e-9);
  near(sectionCaps(st, zPlane(15)).area, 100, 1e-9);
  near(sectionCaps(cat(CUBE(), soup(box(10, 0, 0, 20, 10, 10))), zPlane(5)).area, 200, 1e-9);
  // açık yüzey hâlâ dolmaz: üst yüzü olmayan kutu
  const open = CUBE();
  const tops = [];
  for (let t = 0; t < open.length / 9; t++) { let top = true; for (let k = 0; k < 3; k++) if (open[9 * t + 3 * k + 2] !== 10) top = false; if (!top) tops.push(...open.slice(9 * t, 9 * t + 9)); }
  assert.equal(sectionCaps(Float64Array.from(tops), zPlane(5)).area, 0);
});

test('KESIT2B: üst üste iki 3DFACE kutusu (tutarsız sarım) dolu bölge verir', () => {
  const f = (a, b, c, d) => ({ type: '3DFACE', layer: '0', corner1: a, corner2: b, corner3: c, corner4: d });
  const P = (x, y, z) => ({ x, y, z });
  const kutu = (z0, z1) => [
    f(P(0, 0, z0), P(4, 0, z0), P(4, 4, z0), P(0, 4, z0)), f(P(0, 0, z1), P(4, 0, z1), P(4, 4, z1), P(0, 4, z1)),
    f(P(0, 0, z0), P(4, 0, z0), P(4, 0, z1), P(0, 0, z1)), f(P(0, 4, z0), P(4, 4, z0), P(4, 4, z1), P(0, 4, z1)),
    f(P(0, 0, z0), P(0, 4, z0), P(0, 4, z1), P(0, 0, z1)), f(P(4, 0, z0), P(4, 4, z0), P(4, 4, z1), P(4, 0, z1)),
  ];
  const doc = new CadDocument();
  doc.addEntities('x', [...kutu(0, 4), ...kutu(4, 8)]);
  const r = computeSection(doc, zPlane(2), { collect3D });
  near(r.area, 16, 1e-9);
  assert.equal(r.regions.length, 1);
  near(computeSection(doc, zPlane(6), { collect3D }).area, 16, 1e-9);
});

test('iç içelik gövde başına: ayrı gövdenin içindeki gövde delik sayılmaz; tek gövdedeki delik düşülür', () => {
  const nest = sectionCaps(cat(CUBE(), soup(box(2, 2, 2, 8, 8, 8))), zPlane(5));
  near(nest.area, 100 + 36, 1e-9); // gövde alanları toplamı
  assert.equal(nest.caps.length, 2);
  const tc = triangleComponents(cat(CUBE(), soup(box(2, 2, 2, 8, 8, 8))));
  assert.equal(new Set(tc.comp).size, 2);
  // aynı gövdede iki halka (aynı anahtar) → delik
  const sq = (a, b) => [[a, a], [b, a], [b, b], [a, b]];
  near(buildRegionsByBody([sq(0, 10), sq(2, 8)], ['g', 'g']).area, 64, 1e-9);
  near(buildRegionsByBody([sq(0, 10), sq(2, 8)], ['g', 'h']).area, 136, 1e-9);
});

test('alt yüzle çakışan düzlem: üst yüzdeki gibi tam kesit (simetri)', () => {
  const C = soup(cylinder(0, 0, 0, 3, 10, 64));
  const top = sectionCaps(C, zPlane(10)).area;
  assert.ok(top > 28);
  near(sectionCaps(C, zPlane(0)).area, top, 1e-9);
  near(sectionCaps(C, zPlane(1e-12)).area, top, 1e-9);
  near(sectionCaps(C, flipPlane(zPlane(10))).area, top, 1e-9);
  // karışık: biri düzlemde oturan, biri düzlemi kesen gövde — ikisi de bir kez sayılır
  const mix = cat(CUBE(), soup(box(20, 0, -5, 30, 10, 5)));
  const r = sectionMesh(mix, zPlane(0));
  assert.equal(r.loops.filter((L) => L.fill).length, 2);
  near(sectionCaps(mix, zPlane(0)).area, 200, 1e-9);
});

test('görüntüleyici: büyük modelde kapak kaydırma durunca kurulur, küçükte hemen', async () => {
  const mk = (tris) => {
    const v = Object.create(Viewer3D.prototype);
    v.section = new THREE.Group();
    v.box = new THREE.Box3(new THREE.Vector3(-100, -100, 0), new THREE.Vector3(100, 100, 10));
    v.clip = { on: true, z: 5, plane: null };
    v.sectionCaps = true;
    v.renders = 0; v.render = () => { v.renders++; };
    v._secPrep(new Map([['#ff0000', tris]]));
    return v;
  };
  const small = mk(CUBE());
  small._buildSection();
  assert.ok(small.section.children.length > 2, 'küçük model: kapak eşzamanlı');
  near(small.sectionArea, 100, 1e-9);
  // ~33 bin üçgen: dikdörtgen hemen, kapak ertelenir
  const parts = [];
  for (let i = 0; i < 64; i++) parts.push(soup(cylinder((i % 8) * 10, Math.floor(i / 8) * 10, 0, 3, 10, 256)));
  const big = mk(cat(...parts));
  assert.ok(big._sec.soup.length / 9 > 2e4);
  big._buildSection();
  assert.equal(big.section.children.length, 2, 'yalnız düzlem dikdörtgeni');
  assert.equal(big.sectionArea, null);
  big.clip = { on: true, z: 6, plane: null }; big._buildSection(); // ikinci tik öncekini iptal eder
  await new Promise((res) => setTimeout(res, 300));
  assert.ok(big.section.children.length > 2, 'kapak kuruldu');
  assert.ok(big.sectionArea > 64 * 28);
  assert.equal(big.renders, 1, 'tek kurulum');
  // kapalı kesitte bekleyen iş kapak kurmaz
  big.clip = { on: false, z: 6, plane: null }; big._buildSection();
  await new Promise((res) => setTimeout(res, 200));
  assert.equal(big.section.children.length, 2);
});
