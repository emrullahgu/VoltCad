// section3d: keyfi kesit düzlemi, kapaklı kesit yüzü, 2B kesit (KESIT2B), Z kesitinin değişmeyen davranışı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { collect3D } from '../src/view3d.js';
import { registry } from '../src/ext-api.js';
import { box, cylinder, extrudeRings, makeMesh } from '../src/kernel3d/mesh.js';
import { makeSolidEntity, solidWorldMesh, isSolid } from '../src/kernel3d/api.js';
import {
  makePlane, zPlane, flipPlane, offsetPlane, planeFrom3Points, planeFromView, planeFromFace, planeFromLine2D, clipPlaneParams,
  activePlane, keepsPoint, viewBasis, sectionBasis, planeRange, closedTriangleMask, ringArea, buildRegions, triangulateRegion,
  sectionMesh, sliceWithManifold, computeSection, capTriangles, sectionCaps, sectionEntities, simplifyCollinear, sanitizeState,
  SECTION_LAYER,
} from '../src/section3d.js';
import '../src/ext/solid3d.js';
import { section2dCommand, setSectionState, sectionState, activeSectionPlane } from '../src/ext/section3d.js';

const z0 = (a) => Array.from(a, (x) => x + 0); // −0 → +0
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const soup = (m) => { const o = new Float64Array(m.tri.length * 3); for (let i = 0; i < m.tri.length; i++) { const v = m.tri[i] * 3; o[3 * i] = m.pos[v]; o[3 * i + 1] = m.pos[v + 1]; o[3 * i + 2] = m.pos[v + 2]; } return o; };
const cat = (...a) => { const o = new Float64Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const DEPS = { collect3D, solidWorldMesh, isSolid, manifold: null };

// küp (a = 10) + silindir (r = 3, h = 10, 64 kenar) sahnesi
const A = 10, R = 3, H = 10, SEG = 64;
function sceneDoc() {
  const doc = new CadDocument();
  const ids = doc.addEntities('sahne', [
    makeSolidEntity(box(0, 0, 0, A, A, H), { layer: 'K' }),
    makeSolidEntity(cylinder(20, 5, 0, R, H, SEG), { layer: 'S' }),
  ]);
  return { doc, ids };
}

test('düzlem: tanımlar, yön, ters çevirme', () => {
  assert.deepEqual(makePlane({ normal: [0, 0, 2], constant: 4 }), { n: [0, 0, 1], c: 2 });
  assert.deepEqual(makePlane({ normal: [0, 0, 1], point: [1, 2, 3] }), { n: [0, 0, 1], c: 3 });
  assert.equal(makePlane({ n: [0, 0, 0], c: 1 }), null);
  assert.equal(makePlane(null), null);
  const p = planeFrom3Points([0, 0, 5], [1, 0, 5], [0, 1, 5]);
  assert.deepEqual(p.n, [0, 0, 1]); assert.equal(p.c, 5);
  // göze doğru yönlenir: kamera aşağıdaysa normal −Z
  const q = planeFrom3Points([0, 0, 5], [1, 0, 5], [0, 1, 5], [0, 0, -100]);
  assert.deepEqual(z0(q.n), [0, 0, -1]); near(q.c, -5, 0);
  assert.equal(planeFrom3Points([0, 0, 0], [1, 1, 1], [2, 2, 2]), null, 'doğrusal noktalar');
  const v = planeFromView([0, 1, 0], [0, 7, 0]); // bakış +Y → göze yakın (y < 7) yarı atılır
  assert.deepEqual(z0(v.n), [0, -1, 0]); near(v.c, -7, 0);
  assert.ok(keepsPoint(v, [0, 8, 0]) && !keepsPoint(v, [0, 6, 0]));
  const f = planeFromFace([0, 0, -1], [0, 0, 2], [0, 0, 50]);
  assert.deepEqual(z0(f.n), [0, 0, 1]); assert.equal(f.c, 2);
  const l = planeFromLine2D([0, 0], [10, 0]); // +X yönünde çizgi → sağ (−Y) taraf atılır
  assert.deepEqual(z0(l.n), [0, -1, 0]); assert.ok(keepsPoint(l, [5, 1, 0]) && !keepsPoint(l, [5, -1, 0]));
  assert.equal(planeFromLine2D([1, 1], [1, 1]), null);
  const fl = flipPlane(p); assert.deepEqual(z0(fl.n), [0, 0, -1]); assert.equal(fl.c, -5);
  assert.deepEqual(offsetPlane(p, 2), { n: [0, 0, 1], c: 7 });
  assert.deepEqual(planeRange([0, 0, 1], [0, 0, -1, 2, 3, 4]), [-1, 4]);
});

test('Z kesiti davranışı değişmez: three.js düzlemi (0,0,−1)·z ve z üstü gizlenir', () => {
  // eski görüntüleyici: clipPlane = Plane(normal (0, 0, −1), sabit z); setClip(on, z) bunu z ile kurardı
  for (const z of [0, 2.5, -7, 1e6]) {
    { const c = clipPlaneParams({ on: true, z }); assert.deepEqual(z0(c.normal), [0, 0, -1]); assert.equal(c.constant, z); }
    { const c = clipPlaneParams({ on: true, z, plane: null }); assert.deepEqual(z0(c.normal), [0, 0, -1]); assert.equal(c.constant, z); }
    assert.deepEqual(activePlane({ z }), zPlane(z));
  }
  // three.js kırpar: normal·p + sabit < 0 → z_p > z gizli
  const cp = clipPlaneParams({ z: 3 });
  const dist = (p) => cp.normal[0] * p[0] + cp.normal[1] * p[1] + cp.normal[2] * p[2] + cp.constant;
  assert.ok(dist([0, 0, 2.9]) > 0 && dist([0, 0, 3.1]) < 0);
  // keyfi düzlemde aynı kural: n·x > c gizli
  const pl = planeFromLine2D([0, 0], [0, 10]); // +Y yönü → sağ (+X) taraf atılır
  const c2 = clipPlaneParams({ z: 0, plane: pl });
  const d2 = (p) => c2.normal[0] * p[0] + c2.normal[1] * p[1] + c2.normal[2] * p[2] + c2.constant;
  assert.ok(d2([-1, 5, 0]) > 0 && d2([1, 5, 0]) < 0);
});

test('taban: yatay düzlemde u=X, v=Y; düşey düzlemde v=Z, sağ el', () => {
  const b = sectionBasis(zPlane(0));
  assert.deepEqual(z0(b.u), [1, 0, 0]); assert.deepEqual(z0(b.v), [0, 1, 0]);
  const f = sectionBasis({ n: [0, -1, 0], c: 0 }); // önden bakış
  assert.deepEqual(z0(f.u), [1, 0, 0]); assert.deepEqual(z0(f.v), [0, 0, 1]);
  const t = viewBasis([0, 0, 1], [0, 0, 1]); // yukarı vektörü w'ye paralel → +Y yedeği
  assert.deepEqual(z0(t.v), [0, 1, 0]);
});

test('kabul: küp + silindir, z = h/2 kesiti — silindir alanı π r² ± %0,5, küp a²', () => {
  const { doc } = sceneDoc();
  const res = computeSection(doc, zPlane(H / 2), DEPS);
  assert.equal(res.stats.solids, 2);
  assert.equal(res.regions.length, 2);
  const areas = res.regions.map((g) => g.area).sort((a, b) => a - b);
  const exact = Math.PI * R * R;
  assert.ok(Math.abs(areas[0] - exact) / exact <= 0.005, `silindir ${areas[0]} / ${exact}`);
  near(areas[1], A * A, 1e-9, 'küp');
  near(res.area, areas[0] + areas[1], 1e-9);
  // tüm halkalar kapalı ve dolu
  assert.ok(res.loops.every((L) => L.closed && L.fill));
  // kapak üçgenlerinin alanı bölge alanına eşit, hepsi düzlemde
  let capA = 0;
  for (const c of capTriangles(res)) for (const t of c.tris) {
    for (const p of t) near(p[2], H / 2, 1e-9);
    const u = [t[1][0] - t[0][0], t[1][1] - t[0][1]], w = [t[2][0] - t[0][0], t[2][1] - t[0][1]];
    capA += Math.abs(u[0] * w[1] - u[1] * w[0]) / 2;
  }
  near(capA, res.area, 1e-6);
});

test('eğik düzlem: silindir kesiti elips, alan π r² / cos θ (± %0,5); kapaklar ortak BVH ile', () => {
  const tris = soup(cylinder(0, 0, -50, R, 100, SEG));
  const th = Math.PI / 6;
  const pl = { n: [Math.sin(th), 0, Math.cos(th)], c: 0 };
  const r = sectionCaps(tris, pl);
  const exact = (Math.PI * R * R) / Math.cos(th);
  assert.ok(Math.abs(r.area - exact) / exact <= 0.005, `${r.area} / ${exact}`);
  assert.equal(r.caps.length, 1);
  assert.ok(r.segments.length > 0 && r.segments.length % 6 === 0);
  // kapak noktaları düzlemde
  for (let i = 0; i < r.caps[0].pos.length; i += 3) near(pl.n[0] * r.caps[0].pos[i] + pl.n[2] * r.caps[0].pos[i + 2], 0, 1e-9);
});

test('delikli kesit (iç halka) ve açık yüzey: delik düşülür, açık yüzey dolmaz', () => {
  // dış kare 10×10, iç kare 4×4 delikli ekstrüzyon
  const tube = extrudeRings([[[0, 0], [10, 0], [10, 10], [0, 10]], [[3, 3], [3, 7], [7, 7], [7, 3]]], 0, 5);
  const r = sectionMesh(soup(tube), zPlane(2.5));
  const fills = r.loops.filter((L) => L.fill);
  assert.equal(fills.length, 2);
  const R2 = buildRegions(fills.map((L) => L.pts2));
  assert.equal(R2.regions.length, 1); assert.equal(R2.regions[0].holes.length, 1);
  near(R2.area, 100 - 16, 1e-9);
  // kalınlıklı daire (collect3D: kapaksız duvar) → kapalı halka ama dolgu yok
  const doc = new CadDocument();
  doc.addEntities('d', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 2, thickness: 4 }]);
  const res = computeSection(doc, zPlane(1), DEPS);
  assert.equal(res.loops.length, 1);
  assert.ok(res.loops[0].closed && !res.loops[0].fill);
  assert.equal(res.regions.length, 0); assert.equal(res.area, 0);
  const ents = sectionEntities(res);
  assert.equal(ents.filter((e) => e.type === 'HATCH').length, 0);
  assert.equal(ents.filter((e) => e.type === 'LWPOLYLINE').length, 1);
});

test('su geçirmezlik maskesi: kapalı kutu 1, açık (bir yüzü eksik) kutu 0', () => {
  const b = soup(box(0, 0, 0, 1, 1, 1));
  assert.ok(closedTriangleMask(b).every((x) => x === 1));
  const open = b.slice(0, b.length - 18); // son iki üçgen (bir yüz) yok
  assert.ok(closedTriangleMask(open).every((x) => x === 0));
  const both = cat(b, soup(box(5, 5, 5, 6, 6, 6)).slice(0, 9 * 10));
  const m = closedTriangleMask(both);
  assert.equal(m.slice(0, 12).every((x) => x === 1), true); assert.equal(m.slice(12).every((x) => x === 0), true);
});

test('bölgeler ve üçgenleme: iç içe halkalar (ada içinde ada)', () => {
  const sq = (a, b, s) => [[a, b], [a + s, b], [a + s, b + s], [a, b + s]];
  const g = buildRegions([sq(0, 0, 10), sq(2, 2, 6), sq(4, 4, 2)]);
  assert.equal(g.regions.length, 2);
  near(g.area, 100 - 36 + 4, 1e-12);
  const t = triangulateRegion(sq(0, 0, 10), [sq(2, 2, 6)]);
  const area = t.reduce((s, q) => s + Math.abs(ringArea(q)), 0);
  near(area, 64, 1e-9);
  assert.equal(simplifyCollinear([[0, 0], [1, 0], [2, 0], [2, 2], [0, 2]], true).length, 4);
  assert.equal(simplifyCollinear([[0, 0], [1, 0], [2, 0]], false).length, 2);
});

test('Manifold yolu: slice(0) çokgenleri taban koordinatlarına geri taşınır (sahte modül, BVH ile aynı alan)', () => {
  // sahte manifold-3d: verilen (dönüştürülmüş) ağı z = h'de kendi BVH kesitimizle keser; toPolygons [[x,y]…][]
  let seenZ = null;
  const W = {
    Mesh: class { constructor(o) { this.o = o; } },
    Manifold: class {
      constructor(m) { this.m = m.o; }
      slice(h) {
        seenZ = h;
        const vp = this.m.vertProperties, tv = this.m.triVerts, s = new Float64Array(tv.length * 3);
        for (let i = 0; i < tv.length; i++) for (let k = 0; k < 3; k++) s[3 * i + k] = vp[3 * tv[i] + k];
        const r = sectionMesh(s, zPlane(h));
        return { toPolygons: () => r.loops.map((L) => L.pts2), delete() {} };
      }
      delete() {}
    },
  };
  const cyl = cylinder(1000, 2000, 0, R, H, SEG); // merkezden uzak: Float32 ötelemesi sınanır
  const pl = { n: [0, -1, 0], c: -2000 }; // y = 2000 düşey düzlem (silindir ekseninden)
  const viaM = sliceWithManifold(cyl, pl, W);
  assert.equal(seenZ, 0);
  assert.equal(viaM.length, 1);
  const viaB = sectionMesh(soup(cyl), pl).loops;
  near(Math.abs(ringArea(viaM[0].pts2)), Math.abs(ringArea(viaB[0].pts2)), 1e-3);
  near(Math.abs(ringArea(viaM[0].pts2)), 2 * R * H, 1e-3); // dikdörtgen 2r × h
  for (const p of viaM[0].pts3) near(p[1], 2000, 1e-3);
  // belge yolu: Manifold varsa katılar onunla kesilir
  const { doc } = sceneDoc();
  const res = computeSection(doc, zPlane(H / 2), { ...DEPS, manifold: W });
  assert.equal(res.stats.manifold, 2);
  near(res.area, computeSection(doc, zPlane(H / 2), DEPS).area, 1e-3);
  // slice desteklemeyen modül → null (BVH'ye düşülür)
  assert.equal(sliceWithManifold(cyl, pl, { Mesh: W.Mesh, Manifold: class { delete() {} } }), null);
});

test('KESIT2B varlıkları: LWPOLYLINE + ANSI31 HATCH, VC-KESIT, yerleştirme', () => {
  const { doc } = sceneDoc();
  const res = computeSection(doc, zPlane(H / 2), DEPS);
  const ents = sectionEntities(res, { insert: [100, 50] });
  const pls = ents.filter((e) => e.type === 'LWPOLYLINE'), hs = ents.filter((e) => e.type === 'HATCH');
  assert.equal(pls.length, 2); assert.equal(hs.length, 2);
  assert.ok(ents.every((e) => e.layer === SECTION_LAYER));
  assert.ok(hs.every((h) => h.patternName === 'ANSI31' && h.solidFill === 0 && h.boundaryPaths.length === 1));
  const box4 = pls.find((p) => p.vertices.length === 4);
  assert.ok(box4, 'küp kesiti doğrudaş ara köşeler atılınca 4 köşe');
  let x0 = Infinity, y0 = Infinity;
  for (const p of pls) for (const v of p.vertices) { x0 = Math.min(x0, v.x); y0 = Math.min(y0, v.y); }
  near(x0, 100, 1e-9); near(y0, 50, 1e-9);
  assert.equal(sectionEntities(res, { hatch: false }).filter((e) => e.type === 'HATCH').length, 0);
});

test('KESIT2B komutu: tek geri alma adımı, katman oluşur; düzlem kesmezse çizim değişmez', async () => {
  const { doc } = sceneDoc();
  const n0 = doc.items.size;
  const r = await section2dCommand(doc, planeFromLine2D([-5, 5], [40, 5]), { insert: [0, -40], manifold: null });
  assert.ok(r.ok, r.msg);
  assert.ok(doc.layers.has(SECTION_LAYER));
  assert.equal(doc.items.size, n0 + r.ids.length);
  // düşey kesit: küp 10×10 dikdörtgen + silindir (eksenden) 6×10 dikdörtgen
  near(r.res.area, A * H + 2 * R * H, 1e-6);
  doc.undo();
  assert.equal(doc.items.size, n0);
  const miss = await section2dCommand(doc, zPlane(1000), { manifold: null });
  assert.equal(miss.ok, false);
  assert.equal(doc.items.size, n0);
});

test('kesit durumu .vcad: registerNativeHook gidiş-dönüş; etkin düzlem', () => {
  const doc = new CadDocument();
  const hook = registry.nativeHooks.find((h) => h.key === 'section3d');
  assert.ok(hook);
  assert.equal(hook.save(doc), undefined);
  const pl = planeFromLine2D([0, 0], [1, 1]);
  setSectionState(doc, { on: true, plane: pl, z: 3 });
  const saved = JSON.parse(JSON.stringify(hook.save(doc)));
  const doc2 = new CadDocument();
  hook.load(doc2, saved);
  assert.deepEqual(sectionState(doc2), sectionState(doc));
  near(activeSectionPlane(doc2).c, pl.c, 1e-15);
  setSectionState(doc2, { on: false, plane: pl, z: 3 });
  assert.equal(activeSectionPlane(doc2), null);
  setSectionState(doc2, { on: true, plane: null, z: 4 });
  assert.deepEqual(activeSectionPlane(doc2), zPlane(4));
  assert.equal(sanitizeState({ plane: { n: [0, 0, 0], c: 1 } }).plane, null);
  hook.load(doc2, undefined);
  assert.equal(sectionState(doc2), null);
});

test('blok içi katı ve 3DFACE: collect3D yolundan kesilir', () => {
  const doc = new CadDocument();
  doc.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [makeSolidEntity(box(0, 0, 0, 2, 2, 2))] });
  const f = (a, b, c, d) => ({ type: '3DFACE', layer: '0', corner1: a, corner2: b, corner3: c, corner4: d });
  const P = (x, y, z) => ({ x, y, z });
  doc.addEntities('x', [
    { type: 'INSERT', layer: '0', name: 'KUTU', insertionPoint: { x: 10, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    // 3DFACE'lerden kapalı kutu (4×4×4)
    f(P(0, 0, 0), P(4, 0, 0), P(4, 4, 0), P(0, 4, 0)), f(P(0, 0, 4), P(4, 0, 4), P(4, 4, 4), P(0, 4, 4)),
    f(P(0, 0, 0), P(4, 0, 0), P(4, 0, 4), P(0, 0, 4)), f(P(0, 4, 0), P(4, 4, 0), P(4, 4, 4), P(0, 4, 4)),
    f(P(0, 0, 0), P(0, 4, 0), P(0, 4, 4), P(0, 0, 4)), f(P(4, 0, 0), P(4, 4, 0), P(4, 4, 4), P(4, 0, 4)),
  ]);
  const res = computeSection(doc, zPlane(1), DEPS);
  near(res.area, 16 + 4, 1e-9);
  assert.equal(res.regions.length, 2);
});

test('görüntüleyici eklentisi: belge durumu uygulanır, yeni belge kurulurken eski durum yazılmaz', () => {
  // sahte görüntüleyici: Viewer3D'nin kesit API'si (setClip / setSectionPlane → onSection)
  const fake = { doc: null, clip: { on: false, z: 0, plane: null }, addon: null };
  fake.setClip = (on, z) => { fake.clip = { on: !!on, z: +z, plane: null }; fake.addon?.onSection(); };
  fake.setSectionPlane = (pl, on = true) => { fake.clip = { on: !!on, z: fake.clip.z, plane: pl ? makePlane(pl) : null }; fake.addon?.onSection(); };
  Object.defineProperty(fake, 'sectionPlane', { get: () => activePlane(fake.clip) });
  const factory = registry.view3dAddons.at(-1);
  fake.addon = factory(fake);
  const pl = planeFromLine2D([0, 0], [1, 0]);
  const d1 = new CadDocument(); d1._section3d = { on: true, plane: pl, z: 0 };
  const d2 = new CadDocument(); d2._section3d = { on: true, plane: null, z: 7 };
  // d1 kuruluyor: build içindeki _applyClip (onSection) belgeyi ezmemeli
  fake.doc = d1; fake.addon.onSection(); fake.addon.onBuild();
  assert.ok(fake.clip.on); near(fake.clip.plane.c, pl.c, 1e-15);
  assert.deepEqual(activeSectionPlane(d1).n, fake.clip.plane.n);
  // kullanıcı ters çevirir → belgeye yazılır
  fake.setSectionPlane(flipPlane(fake.clip.plane), true);
  near(sectionState(d1).plane.n[1], 1, 1e-15);
  // d2'ye geçiş: önceki keyfi düzlem kaldırılır, kayıtlı Z kesiti uygulanır; d1 durumu korunur
  fake.doc = d2; fake.addon.onSection(); fake.addon.onBuild();
  assert.equal(fake.clip.plane, null); assert.equal(fake.clip.on, true); assert.equal(fake.clip.z, 7);
  near(sectionState(d1).plane.n[1], 1, 1e-15);
  // komutla durum yazımı görüntüleyiciye uygulanır
  setSectionState(d2, { on: true, plane: pl, z: 7 });
  near(fake.clip.plane.c, pl.c, 1e-15);
  setSectionState(d2, null);
  assert.equal(fake.clip.on, false);
  fake.addon.dispose();
});
