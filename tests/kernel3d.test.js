// Katı çekirdeği (kernel3d): VSOLID varlığı, boolean / ekstrüzyon / döndürme, işçi istemcisi, 2B/3B çizim sağlayıcısı,
// .vcad ve DXF 2004 (POLYFACE MESH + XDATA işareti) gidiş-dönüşü, tek adımlı geri alma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { tess, translate, rotate, mul } from '../src/geometry.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass } from '../src/dxfpass.js';
import { encodeVcad, decodeVcad, isZip, VCAD_ZIP_JSON } from '../src/vcadfile.js';
import { collect3D } from '../src/view3d.js';
import { gather3D, export3D } from '../src/export3d.js';
import { registry, registerView3dProvider, registerView3DAddon } from '../src/ext-api.js';
import {
  box, cylinder, meshVolume, meshArea, meshBBox, meshCentroid, checkClosed, encodeMesh, decodeMesh, extrudeRings, revolveRing,
  triCount, vertCount, xfMesh, weld, orientOutward, featureEdges, polyfaceChunks, concatMeshes, makeMesh, MESH_PREFIX,
} from '../src/kernel3d/mesh.js';
import { csgBoolean, healMesh } from '../src/kernel3d/csg.js';
import { runOp, setManifoldModule, loadManifold } from '../src/kernel3d/manifold-backend.js';
import {
  createKernel, runInline, isSolid, makeSolidEntity, solidWorldMesh, solidInfo, extrudeSolid, revolveSolid, booleanSolids, VSOLID,
} from '../src/kernel3d/api.js';
import { solidProfileOf, isSolidProfile, groupRings, flattenBulgeLoop } from '../src/kernel3d/profile.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/region.js';
import {
  extrudeCommand, revolveCommand, solidBooleanCommand, solidMassProps, solidToFaces, restoreSolids, polyfaceFromRaw, solidTess,
  solidView3dProvider, wrapRegionActions, VSOLID_XKEY,
} from '../src/ext/solid3d.js';
import '../src/ext/vcad2.js'; // main.js ile aynı sıra: dxfcompat < dxfpass < region < solid3d < vcad2
import { ezdxfPython, tmpFile } from './_env.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const inline = createKernel({ worker: false });
const OPT = { kernel: inline };

/** DXF metni → CadDocument (parser.worker.js ile aynı veri: libredwg + geçiş taraması; yükleme kancaları çalışır) */
function reload(txt, into = new CadDocument()) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  into.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, 'geri.dxf');
  return into;
}
const toPairs = (txt) => { const L = txt.split(/\r?\n/); const o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1].trim()]); return o; };
/** ENTITIES bölümündeki kayıtlar */
function entityRecords(txt) {
  const P = toPairs(txt), out = [];
  let sec = null;
  for (let i = 0; i < P.length; i++) {
    if (P[i][0] !== 0) continue;
    let j = i + 1; while (j < P.length && P[j][0] !== 0) j++;
    const rec = P.slice(i, j);
    if (rec[0][1] === 'SECTION') sec = rec[1]?.[1];
    else if (sec === 'ENTITIES' && rec[0][1] !== 'ENDSEC') out.push(rec);
  }
  return out;
}
const rect = (x0, y0, x1, y1, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], ...extra });
const solids = (doc) => doc.order.map((id) => [id, doc.items.get(id).e]).filter(([, e]) => e.type === VSOLID);
const boxSolid = (x0, y0, z0, x1, y1, z1, props = {}) => makeSolidEntity(box(x0, y0, z0, x1, y1, z1), props, { op: 'import', operands: [] });

// ---------------------------------------------------------------- ağ yardımcıları
test('Ağ: kutu / silindir hacmi, alanı, kütle merkezi, su geçirmezlik', () => {
  const b = box(0, 0, 0, 2, 3, 4);
  near(meshVolume(b), 24, 1e-12); near(meshArea(b), 2 * (6 + 8 + 12), 1e-12);
  assert.deepEqual(meshBBox(b), [0, 0, 0, 2, 3, 4]);
  assert.deepEqual(meshCentroid(b).map((v) => +v.toFixed(12)), [1, 1.5, 2]);
  assert.equal(triCount(b), 12); assert.equal(vertCount(b), 8);
  const c = checkClosed(b);
  assert.deepEqual([c.closed, c.boundary, c.nonManifold, c.degenerate, c.edges], [true, 0, 0, 0, 18]);
  // n kenarlı düzgün çokgen tabanlı prizma: V = (n/2)·r²·sin(2π/n)·h
  const n = 64, cy = cylinder(5, 5, 1, 2, 3, n);
  near(meshVolume(cy), (n / 2) * 4 * Math.sin((2 * Math.PI) / n) * 3, 1e-9);
  assert.ok(checkClosed(cy).closed);
  // açık ağ (bir üçgen eksik) ve ters yön
  const open = makeMesh(b.pos, b.tri.slice(3));
  assert.equal(checkClosed(open).closed, false); assert.equal(checkClosed(open).boundary, 3);
  const flipped = makeMesh(b.pos, Uint32Array.from(b.tri).reverse());
  near(meshVolume(flipped), -24, 1e-12);
  near(meshVolume(orientOutward(flipped)), 24, 1e-12, 'orientOutward dışa çevirir');
  assert.equal(checkClosed(makeMesh([], [])).closed, false, 'boş ağ kapalı sayılmaz');
});

test('Ağ: sıkıştırılmış saklama (vcm1) kayıpsızdır; bozuk veri hata verir', () => {
  const m = revolveRing([[1, 0], [2, 0], [2, 1], [1, 1]], [0, 0], [0, 1], Math.PI * 2, 24);
  const s = encodeMesh(m);
  assert.ok(s.startsWith(MESH_PREFIX));
  assert.equal(encodeMesh(m), s, 'belirlenimci');
  // önbelleği atlayarak gerçek çözme: yeni dizgi nesnesi yetmez (anahtar değerdir) → başka ağla 65 kez doldur
  for (let i = 0; i < 70; i++) encodeMesh(box(0, 0, 0, 1 + i, 1, 1));
  const d = decodeMesh(s);
  assert.notEqual(d, m, 'önbellekten değil, çözülerek geldi');
  assert.deepEqual([...d.pos], [...m.pos]); assert.deepEqual([...d.tri], [...m.tri]);
  assert.equal(meshVolume(d), meshVolume(m));
  assert.ok(s.length < (m.pos.length * 8 + m.tri.length * 4) * 4 / 3, 'ham base64\'ten kısa');
  assert.throws(() => decodeMesh('abc'), /tanınmıyor/);
  assert.throws(() => decodeMesh(MESH_PREFIX + '!!!!'), /bozuk|kısa|tanınmıyor/);
  assert.throws(() => decodeMesh(MESH_PREFIX + s.slice(MESH_PREFIX.length, 40)), /bozuk|kısa|eksik|tanınmıyor/);
  assert.throws(() => decodeMesh(null), /yok/);
});

test('Ağ: _xf dönüşümü (öteleme, dönme, ölçek, ayna) hacmi ve yönü korur', () => {
  const b = box(0, 0, 0, 1, 2, 3);
  assert.equal(xfMesh(b, null), b);
  const moved = xfMesh(b, [1, 0, 0, 1, 10, 20]);
  assert.deepEqual(meshBBox(moved), [10, 20, 0, 11, 22, 3]);
  const rot = xfMesh(b, [0, 1, -1, 0, 0, 0]); // +90°
  near(meshVolume(rot), 6, 1e-12); assert.deepEqual(meshBBox(rot), [-2, 0, 0, 0, 1, 3]);
  const sc = xfMesh(b, [2, 0, 0, 2, 0, 0]); // düzgün ölçek: Z de 2 kat
  near(meshVolume(sc), 48, 1e-12); assert.equal(meshBBox(sc)[5], 6);
  const mir = xfMesh(b, [-1, 0, 0, 1, 0, 0]); // ayna: üçgen yönü çevrilir, hacim pozitif kalır
  near(meshVolume(mir), 6, 1e-12); assert.ok(checkClosed(mir).closed);
  near(meshVolume(xfMesh(b, null, 5)), 6, 1e-12); assert.equal(meshBBox(xfMesh(b, null, 5))[2], 5);
});

// ---------------------------------------------------------------- boolean (kabul ölçütü)
test('Boolean: 1 m küp − 0,5 m küp = 0,875 m³ (1e-9), sonuç su geçirmez', async () => {
  const A = box(0, 0, 0, 1, 1, 1);
  for (const [name, B] of [['köşe', box(0.5, 0.5, 0.5, 1, 1, 1)], ['taşan köşe', box(0.5, 0.5, 0.5, 1.5, 1.5, 1.5)], ['iç boşluk', box(0.25, 0.25, 0.25, 0.75, 0.75, 0.75)]]) {
    const r = await runOp('boolean', { kind: 'subtract', meshes: [A, B] });
    near(r.volume, 0.875, 1e-9, name);
    assert.equal(r.closed, true, name);
    assert.deepEqual([r.check.boundary, r.check.nonManifold, r.check.degenerate], [0, 0, 0], name);
    near(meshVolume(r.mesh), 0.875, 1e-9);
    assert.ok(['js', 'manifold'].includes(r.backend));
  }
  // mm ölçeğinde ve orijinden uzakta (ortak merkeze öteleme)
  const o = [4.5e6, 3.2e6, 0];
  const r = await runOp('boolean', { kind: 'subtract', meshes: [box(o[0], o[1], 0, o[0] + 1000, o[1] + 1000, 1000), box(o[0] + 500, o[1] + 500, 500, o[0] + 1000, o[1] + 1000, 1000)] });
  near(r.volume / 1e9, 0.875, 1e-9); assert.ok(r.closed);
});

test('Boolean: birleşim / kesişim hacimleri, yüz yüze ve ayrık katılar, çoklu işlenen', async () => {
  const A = box(0, 0, 0, 1, 1, 1), B = box(0.5, 0.5, 0.5, 1.5, 1.5, 1.5);
  const u = await runOp('boolean', { kind: 'union', meshes: [A, B] });
  near(u.volume, 1.875, 1e-9); assert.ok(u.closed);
  const i = await runOp('boolean', { kind: 'intersect', meshes: [A, B] });
  near(i.volume, 0.125, 1e-9); assert.ok(i.closed);
  // V(A∪B) + V(A∩B) = V(A) + V(B)
  near(u.volume + i.volume, 2, 1e-9);
  const face = await runOp('boolean', { kind: 'union', meshes: [A, box(1, 0, 0, 2, 1, 1)] });
  near(face.volume, 2, 1e-9); assert.ok(face.closed, 'ortak yüz kaldırılır');
  const apart = await runOp('boolean', { kind: 'union', meshes: [A, box(5, 0, 0, 6, 1, 1)] });
  near(apart.volume, 2, 1e-9); assert.ok(apart.closed);
  const none = await runOp('boolean', { kind: 'intersect', meshes: [A, box(5, 0, 0, 6, 1, 1)] });
  assert.equal(triCount(none.mesh), 0); assert.equal(none.closed, false);
  const three = await runOp('boolean', { kind: 'subtract', meshes: [A, box(0, 0, 0.5, 0.25, 0.25, 1), box(0.5, 0.5, 0.5, 1, 1, 1)] });
  near(three.volume, 1 - 0.03125 - 0.125, 1e-9); assert.ok(three.closed);
  // silindir delik: V = 1 − (n/2)·r²·sin(2π/n)·1
  const n = 48, hole = await runOp('boolean', { kind: 'subtract', meshes: [A, cylinder(0.5, 0.5, -1, 0.2, 3, n)] });
  near(hole.volume, 1 - (n / 2) * 0.04 * Math.sin((2 * Math.PI) / n), 1e-9); assert.ok(hole.closed);
  await assert.rejects(runOp('boolean', { kind: 'union', meshes: [A] }), /en az iki/);
  await assert.rejects(runOp('boolean', { kind: 'xor', meshes: [A, B], engine: 'js' }), /Bilinmeyen/);
  await assert.rejects(runOp('nope', {}), /Bilinmeyen katı işlemi/);
  // csgBoolean doğrudan + onarım
  near(meshVolume(csgBoolean('subtract', [A, B]).mesh), 0.875, 1e-9);
  const healed = healMesh(concatMeshes([A]));
  assert.ok(checkClosed(healed).closed); near(meshVolume(healed), 1, 1e-12);
});

test('Boolean: eğri yüzeyli katılar (silindir ∪ silindir) su geçirmez; hacim kapsama-dışlama ile tutarlı', async () => {
  const c1 = cylinder(0, 0, 0, 1, 2, 48), c2 = cylinder(0.5, 0.1, 0.5, 1, 2, 40);
  const u = await runOp('boolean', { kind: 'union', meshes: [c1, c2] });
  const i = await runOp('boolean', { kind: 'intersect', meshes: [c1, c2] });
  const d = await runOp('boolean', { kind: 'subtract', meshes: [c1, c2] });
  for (const r of [u, i, d]) assert.ok(r.closed, JSON.stringify(r.check));
  near(u.volume + i.volume, meshVolume(c1) + meshVolume(c2), 1e-7);
  near(d.volume + i.volume, meshVolume(c1), 1e-7);
});

test('Manifold arka ucu: kurulu değilse js çekirdeğine düşer; verilen modül kullanılır, hatalı sonuçta js yedeği', async () => {
  const info = await runOp('info');
  assert.ok(info.backends.includes('js'));
  if (!info.manifold) {
    await assert.rejects(runOp('boolean', { kind: 'union', meshes: [box(0, 0, 0, 1, 1, 1), box(0, 0, 0, 2, 2, 2)], engine: 'manifold' }), /Manifold yok/);
  }
  // sahte manifold-3d modülü (API biçimi: Mesh{numProp, vertProperties, triVerts}, Manifold{subtract, getMesh, status, delete})
  const calls = [];
  let deleted = 0;
  const fake = (result) => async () => {
    class Mesh { constructor(o) { Object.assign(this, o); } merge() { calls.push('merge'); } }
    class Manifold {
      constructor(mesh) { this.mesh = mesh; assert.ok(mesh.vertProperties instanceof Float32Array && mesh.triVerts instanceof Uint32Array); }
      status() { return 'NoError'; }
      subtract(o) { calls.push('subtract'); return new Manifold(o.mesh); }
      getMesh() { return result(this.mesh); }
      delete() { deleted++; }
    }
    return { Manifold, Mesh, setup() { calls.push('setup'); } };
  };
  try {
    // 1) manifold kapalı ağ döndürür → kullanılır; ortak merkeze öteleme geri alınır
    setManifoldModule(fake((m) => { const b = box(-0.5, -0.5, -0.5, 0, 0, 0); return { numProp: 3, vertProperties: Float32Array.from(b.pos), triVerts: b.tri }; }));
    assert.ok(await loadManifold());
    const r = await runOp('boolean', { kind: 'subtract', meshes: [box(10, 10, 10, 11, 11, 11), box(10.5, 10.5, 10.5, 11, 11, 11)] });
    assert.equal(r.backend, 'manifold'); assert.ok(r.closed);
    assert.deepEqual(meshBBox(r.mesh), [10, 10, 10, 10.5, 10.5, 10.5]);
    assert.deepEqual(calls.filter((c) => c !== 'merge'), ['setup', 'subtract']);
    assert.equal(deleted, 3, 'WASM nesneleri serbest bırakılır');
    assert.deepEqual((await runOp('info')).backends, ['manifold', 'js']);
    // 2) manifold açık ağ döndürür → auto: js yedeği (fallback); 'manifold': olduğu gibi
    setManifoldModule(fake(() => ({ numProp: 3, vertProperties: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), triVerts: new Uint32Array([0, 1, 2]) })));
    const f = await runOp('boolean', { kind: 'subtract', meshes: [box(0, 0, 0, 1, 1, 1), box(0.5, 0.5, 0.5, 1, 1, 1)] });
    assert.equal(f.backend, 'js'); assert.equal(f.fallback, true); near(f.volume, 0.875, 1e-9);
    const raw = await runOp('boolean', { kind: 'subtract', meshes: [box(0, 0, 0, 1, 1, 1), box(0.5, 0.5, 0.5, 1, 1, 1)], engine: 'manifold' });
    assert.equal(raw.backend, 'manifold'); assert.equal(raw.closed, false);
    // 3) API'siz modül → yok sayılır
    setManifoldModule({ default: async () => ({}) });
    assert.equal(await loadManifold(), null);
    assert.equal((await runOp('boolean', { kind: 'union', meshes: [box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1)] })).backend, 'js');
  } finally { setManifoldModule(null); }
});

// ---------------------------------------------------------------- ekstrüzyon / döndürme
test('Ekstrüzyon: delikli profil, negatif yükseklik, geçersiz profil', async () => {
  const outer = [[0, 0], [4, 0], [4, 4], [0, 4]], hole = [[1, 1], [3, 1], [3, 3], [1, 3]];
  const m = extrudeRings([outer, hole], 0, 2);
  near(meshVolume(m), (16 - 4) * 2, 1e-12); assert.ok(checkClosed(m).closed);
  const m2 = extrudeRings([outer.slice().reverse(), hole.slice().reverse()], 5, -2); // yön önemsiz; aşağı doğru
  near(meshVolume(m2), 24, 1e-12); assert.deepEqual([meshBBox(m2)[2], meshBBox(m2)[5]], [3, 5]);
  // kapanış tekrarı + doğrusal köşe temizlenir
  const m3 = extrudeRings([[[0, 0], [2, 0], [4, 0], [4, 4], [0, 4], [0, 0]]], 0, 1);
  near(meshVolume(m3), 16, 1e-12); assert.ok(checkClosed(m3).closed); assert.equal(vertCount(m3), 8);
  assert.throws(() => extrudeRings([outer], 0, 0), /sıfır/);
  assert.throws(() => extrudeRings([[[0, 0], [1, 0], [2, 0]]], 0, 1), /geçersiz/);
  const r = await runOp('extrude', { rings: [outer, hole], z0: 1, h: 2 });
  near(r.volume, 24, 1e-12); assert.ok(r.closed);
  // içbükey (L) profil
  const L = await runOp('extrude', { rings: [[[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]]], z0: 0, h: 10 });
  near(L.volume, 50, 1e-12); assert.ok(L.closed);
});

test('Döndürme: tam tur (halka), kısmi açı (kapaklı), eksene dayalı profil (koni), hatalar', async () => {
  const n = 48, k = (n / 2) * Math.sin((2 * Math.PI) / n) / Math.PI; // çokgen yaklaşımı / gerçek daire alan oranı
  const sq = [[1, 0], [2, 0], [2, 1], [1, 1]];
  const ring = revolveRing(sq, [0, 0], [0, 1], Math.PI * 2, n); // Pappus: V = 2π·r̄·A = π(2² − 1²)·1
  near(meshVolume(ring), Math.PI * 3 * k, 1e-9); assert.ok(checkClosed(ring).closed);
  near(meshBBox(ring)[5], 2, 1e-12); near(meshBBox(ring)[2], -2, 1e-9);
  const half = revolveRing(sq, [0, 0], [0, 1], Math.PI, n);
  near(meshVolume(half), (Math.PI * 3 * k) / 2, 1e-9); assert.ok(checkClosed(half).closed);
  // sağ el kuralı: +Y ekseni etrafında pozitif açı +X'teki profili −Z'ye taşır; ters açı ayna görüntüsüdür
  near(meshBBox(half)[2], -2, 1e-9); near(meshBBox(half)[5], 0, 1e-9); near(meshBBox(half)[0], -2, 1e-9);
  const q1 = revolveRing(sq, [0, 0], [0, 1], Math.PI / 2, n), q2 = revolveRing(sq, [0, 0], [0, 1], -Math.PI / 2, n);
  near(meshVolume(q1), meshVolume(q2), 1e-12);
  near(meshBBox(q1)[2], -2, 1e-9); near(meshBBox(q1)[5], 0, 1e-9); near(meshBBox(q2)[5], 2, 1e-9); near(meshBBox(q2)[2], 0, 1e-9);
  // üçgen, bir kenarı eksen üzerinde → koni: V = π r² h / 3
  const cone = revolveRing([[0, 0], [0, 3], [2, 0]], [0, 0], [0, 1], Math.PI * 2, n);
  near(meshVolume(cone), (Math.PI * 4 * 3 / 3) * k, 1e-9); assert.ok(checkClosed(cone).closed);
  // eğik eksen: hacim eksen yönünden bağımsız (aynı göreli konum)
  const c = Math.SQRT1_2, rotSq = sq.map(([x, y]) => [x * c - y * c + 7, x * c + y * c - 3]);
  near(meshVolume(revolveRing(rotSq, [7, -3], [-c, c], Math.PI * 2, n)), meshVolume(ring), 1e-9);
  assert.throws(() => revolveRing([[-1, 0], [1, 0], [1, 1], [-1, 1]], [0, 0], [0, 1]), /eksenini kesiyor/);
  assert.throws(() => revolveRing(sq, [0, 0], [0, 0]), /eksen/);
  const r = await runOp('revolve', { ring: sq, p0: [0, 0], d: [0, 1], angle: Math.PI * 2, seg: n });
  near(r.volume, Math.PI * 3 * k, 1e-9); assert.ok(r.closed);
});

test('Profil: polyline (yaylı), daire, elips, bölge (delikli / çok parçalı) → halkalar', () => {
  assert.ok(isSolidProfile(rect(0, 0, 1, 1)));
  assert.ok(!isSolidProfile({ type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }), 'açık polyline profil değil');
  assert.ok(!isSolidProfile({ type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }));
  const p = solidProfileOf(rect(0, 0, 2, 3, { elevation: 7 }));
  assert.equal(p.groups.length, 1); assert.equal(p.groups[0][0].length, 4);
  const circ = solidProfileOf({ type: 'CIRCLE', center: { x: 1, y: 2, z: 5 }, radius: 3 }, { segments: 32 });
  assert.equal(circ.groups[0][0].length, 32); assert.equal(circ.z, 5);
  const el = { type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 4, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 };
  assert.ok(isSolidProfile(el));
  const ep = solidProfileOf(el, { segments: 64 }).groups[0][0];
  let xs = ep.map((q) => q[0]), ys = ep.map((q) => q[1]);
  near(Math.max(...xs), 4, 1e-12); near(Math.max(...ys), 2, 1e-12);
  assert.ok(!isSolidProfile({ ...el, endAngle: Math.PI }), 'elips yayı profil değil');
  // yaylı halka: yarım daire kabartısı (bulge 1)
  const fl = flattenBulgeLoop([{ x: 0, y: 0, b: 1 }, { x: 2, y: 0, b: 0 }], 64);
  assert.ok(fl.length > 20); near(Math.min(...fl.map((q) => q[1])), -1, 1e-9);
  // iç içe halkalar: dış, delik, delik içinde ada
  const sqr = (a, b) => [[a, a], [b, a], [b, b], [a, b]];
  const g = groupRings([sqr(4, 6), sqr(0, 10), sqr(2, 8), [[20, 0], [21, 0], [21, 1]]]);
  assert.equal(g.length, 3); // dış(0–10) + delik(2–8); ada(4–6); ayrı üçgen
  assert.deepEqual(g.map((x) => x.length).sort(), [1, 1, 2]);
});

// ---------------------------------------------------------------- çekirdek istemcisi / işçi
test('Çekirdek istemcisi: Node\'da satır içi; sahte işçiyle protokol, hata iletimi, çökme → satır içi yedek, kapatma', async () => {
  assert.equal(inline.mode, 'inline');
  near((await inline.run('boolean', { kind: 'subtract', meshes: [box(0, 0, 0, 1, 1, 1), box(0.5, 0.5, 0.5, 1, 1, 1)] })).volume, 0.875, 1e-9);
  near((await runInline('extrude', { rings: [[[0, 0], [1, 0], [1, 1], [0, 1]]], z0: 0, h: 2 })).volume, 2, 1e-12);
  // gerçek worker.js: self.onmessage / postMessage
  const sent = [];
  const prevSelf = globalThis.self;
  globalThis.self = { postMessage: (msg, transfer) => sent.push({ msg, transfer }) };
  try {
    await import('../src/kernel3d/worker.js');
    await globalThis.self.onmessage({ data: { id: 7, op: 'boolean', payload: { kind: 'intersect', meshes: [box(0, 0, 0, 1, 1, 1), box(0.5, 0.5, 0.5, 2, 2, 2)] } } });
    await globalThis.self.onmessage({ data: { id: 8, op: 'yok', payload: {} } });
    assert.equal(sent[0].msg.id, 7); assert.equal(sent[0].msg.ok, true); near(sent[0].msg.result.volume, 0.125, 1e-9);
    assert.equal(sent[0].transfer.length, 2, 'ağ tamponları aktarılır');
    assert.ok(sent[0].transfer[0] instanceof ArrayBuffer);
    assert.deepEqual([sent[1].msg.id, sent[1].msg.ok], [8, false]); assert.match(sent[1].msg.error.message, /Bilinmeyen/);
  } finally { if (prevSelf === undefined) delete globalThis.self; else globalThis.self = prevSelf; }
  // sahte Worker: mesajı runOp ile yanıtlar (zaman uyumsuz)
  class EchoWorker {
    constructor(url, opt) { this.url = url; this.opt = opt; EchoWorker.last = this; this.posted = []; }
    postMessage(d) {
      this.posted.push(d);
      if (this.crash) { queueMicrotask(() => this.onerror({ preventDefault() {} })); return; }
      runOp(d.op, d.payload).then((result) => this.onmessage({ data: { id: d.id, ok: true, result } }), (err) => this.onmessage({ data: { id: d.id, ok: false, error: { name: err.name, message: err.message } } }));
    }
    terminate() { this.dead = true; }
  }
  const K = createKernel({ WorkerImpl: EchoWorker });
  assert.equal(K.mode, 'worker'); assert.equal(EchoWorker.last.opt.type, 'module');
  const [a, b] = await Promise.all([
    K.run('boolean', { kind: 'union', meshes: [box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1)] }),
    K.run('extrude', { rings: [[[0, 0], [1, 0], [1, 1], [0, 1]]], z0: 0, h: 3 }),
  ]);
  near(a.volume, 2, 1e-9); near(b.volume, 3, 1e-12);
  assert.equal(K.pending, 0);
  await assert.rejects(K.run('yok'), /Bilinmeyen katı işlemi/);
  // işçi çökerse bekleyen istek satır içinde yeniden çalışır ve istemci satır içine geçer
  EchoWorker.last.crash = true;
  const c = await K.run('extrude', { rings: [[[0, 0], [2, 0], [2, 2], [0, 2]]], z0: 0, h: 1 });
  near(c.volume, 4, 1e-12);
  assert.equal(K.mode, 'inline'); assert.ok(EchoWorker.last.dead);
  K.terminate();
  await assert.rejects(K.run('info'), /durduruldu/);
  // kurulamayan işçi → satır içi; zaman aşımı
  const K2 = createKernel({ WorkerImpl: class { constructor() { throw new Error('yok'); } } });
  assert.equal(K2.mode, 'inline');
  const K3 = createKernel({ WorkerImpl: class { postMessage() {} terminate() {} }, timeout: 20 });
  await assert.rejects(K3.run('info'), /içinde bitmedi/);
  K3.terminate();
});

// ---------------------------------------------------------------- VSOLID varlığı (belge)
test('VSOLID varlığı: UID, sınır kutusu, plan çizimi (registerEntityTess), TAŞI/DÖNDÜR/AYNALA/ÖLÇEKLE, kopya', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('katı', [boxSolid(0, 0, 0, 2, 1, 3, { layer: 'K', colorIndex: 3 })]);
  const e0 = doc.items.get(id).e;
  assert.ok(isSolid(e0)); assert.match(e0.uid, /^[0-9a-z]{25}$/);
  assert.deepEqual(e0.history, { op: 'import', operands: [] });
  const bb = doc.items.get(id).bbox;
  assert.deepEqual([bb[0], bb[1], bb[2], bb[3]].map((v) => +v.toFixed(9)), [0, 0, 2, 1], '2B sınır kutusu plan izdüşümünden');
  // plan çizimi: yalnız dış çerçeve (düşey kenarlar noktaya iner, üst/alt çakışır)
  const prims = [];
  tess(e0, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, prims);
  const segs = prims.reduce((s, p) => s + (p.pts ? p.pts.length / 2 - 1 : 0), 0);
  assert.equal(segs, 4, 'kutunun planı 4 kenar');
  const got = [];
  solidTess(e0, { pl: (pts) => got.push(pts) });
  assert.equal(got.reduce((s, p) => s + p.length / 2 - 1, 0), 4);
  // TAŞI + DÖNDÜR (90°) + ÖLÇEKLE (2) → dünya ağı
  doc.transformIds('taşı', [id], translate(10, 0));
  doc.transformIds('döndür', [id], rotate(Math.PI / 2, 0, 0));
  let w = solidWorldMesh(doc.items.get(id).e);
  near(meshVolume(w), 6, 1e-9);
  assert.deepEqual(meshBBox(w).map((v) => +v.toFixed(9)), [-1, 10, 0, 0, 12, 3]);
  const b2 = doc.items.get(id).bbox;
  assert.deepEqual([b2[0], b2[1], b2[2], b2[3]].map((v) => +v.toFixed(9)), [-1, 10, 0, 12]);
  doc.transformIds('ölçek', [id], [2, 0, 0, 2, 0, 0]);
  w = solidWorldMesh(doc.items.get(id).e);
  near(meshVolume(w), 48, 1e-9); near(meshBBox(w)[5], 6, 1e-12);
  doc.transformIds('ayna', [id], [-1, 0, 0, 1, 0, 0]);
  w = solidWorldMesh(doc.items.get(id).e);
  near(meshVolume(w), 48, 1e-9, 'ayna hacmi pozitif bırakır'); assert.ok(checkClosed(w).closed);
  assert.equal(doc.items.get(id).e.mesh, e0.mesh, 'ağ verisi değişmez; dönüşüm _xf\'te birikir');
  assert.equal(doc.items.get(id).e.uid, e0.uid);
  // kopya: yeni UID, aynı ağ
  const before = new Set(doc.order);
  doc.transformIds('kopya', [id], translate(100, 0), true);
  const cid = doc.order.find((x) => !before.has(x));
  const ce = doc.items.get(cid).e;
  assert.ok(isSolid(ce)); assert.notEqual(ce.uid, e0.uid); assert.equal(ce.mesh, e0.mesh);
  // geri al zinciri özgün duruma döner
  for (let i = 0; i < 5; i++) doc.undo();
  assert.equal(doc.items.get(id).e._xf, undefined);
  const info = solidInfo(doc.items.get(id).e);
  near(info.volume, 6, 1e-12); assert.equal(info.tris, 12); assert.ok(info.closed);
  assert.match(solidMassProps(doc, [id]), /Hacim: 6\b[\s\S]*kapalı hacim: evet/);
  assert.equal(solidMassProps(doc, []), null);
});

test('KATIEXTRUDE: profil → katı, tek geri alma adımı, DELOBJ, geçmiş kaydı', async () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('profil', [rect(0, 0, 1, 1, { layer: 'Duvar', colorIndex: 1 }), { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 1 }, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
  const profUid = doc.items.get(ids[0]).e.uid;
  const undo0 = doc.undoStack.length;
  const r = await extrudeCommand(doc, ids, 1, { ...OPT, delobj: 3, segments: 32 });
  assert.ok(r.ok, r.msg); assert.equal(r.ids.length, 2);
  assert.equal(doc.undoStack.length, undo0 + 1, 'tek geri alma adımı');
  const S = solids(doc);
  assert.equal(S.length, 2);
  const cube = S.find(([, e]) => e.layer === 'Duvar')[1];
  assert.equal(cube.colorIndex, 1, 'katman / renk profilden');
  near(solidInfo(cube).volume, 1, 1e-12); assert.ok(solidInfo(cube).closed);
  assert.deepEqual(cube.history, { op: 'extrude', operands: [profUid], params: { h: 1 } });
  assert.equal(doc.items.has(ids[0]), false, 'DELOBJ: profil silinir');
  assert.equal(doc.items.has(ids[2]), true, 'profil olmayan nesneye dokunulmaz');
  doc.undo();
  assert.equal(solids(doc).length, 0); assert.equal(doc.items.get(ids[0]).e.uid, profUid, 'geri al: profil aynı UID ile döner');
  doc.redo();
  assert.equal(solids(doc).length, 2);
  doc.undo();
  // DELOBJ = 0: profil korunur
  const r2 = await extrudeCommand(doc, [ids[0]], -2.5, { ...OPT, delobj: 0 });
  assert.ok(r2.ok); assert.ok(doc.items.has(ids[0]));
  const s2 = doc.items.get(r2.ids[0]).e;
  near(solidInfo(s2).volume, 2.5, 1e-12); assert.deepEqual([solidInfo(s2).bbox[2], solidInfo(s2).bbox[5]], [-2.5, 0]);
  // hatalar: çizim değişmez
  const n = doc.undoStack.length;
  assert.equal((await extrudeCommand(doc, ids, 0, OPT)).ok, false);
  assert.equal((await extrudeCommand(doc, [ids[2]], 1, OPT)).ok, false);
  assert.equal(doc.undoStack.length, n);
});

test('DONDUR3B / REVOLVE: profil → döndürme katısı (tek adım); hatalı eksen', async () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('profil', [rect(1, 0, 2, 1)]);
  const n0 = doc.undoStack.length;
  const r = await revolveCommand(doc, [id], [0, 0], [0, 1], 360, { ...OPT, segments: 48 });
  assert.ok(r.ok, r.msg);
  assert.equal(doc.undoStack.length, n0 + 1);
  const e = doc.items.get(r.ids[0]).e;
  const k = 24 * Math.sin((2 * Math.PI) / 48) / Math.PI;
  near(meshVolume(solidWorldMesh(e)), Math.PI * 3 * k, 1e-9); // 48 kenarlı ağ
  near(solidInfo(e).volume, Math.PI * 3, 1e-9); assert.ok(solidInfo(e).closed); // kesin değer (src/kernel3d/profprops.js)
  const { exact, ...prm } = e.history.params;
  assert.equal(e.history.op, 'revolve'); assert.ok(exact); assert.deepEqual(prm, { p0: [0, 0], p1: [0, 1], angle: 360 });
  doc.undo();
  assert.equal(solids(doc).length, 0); assert.ok(doc.items.has(id));
  assert.equal((await revolveCommand(doc, [id], [0, 0], [0, 0], 360, OPT)).ok, false);
  assert.equal((await revolveCommand(doc, [id], [0, 0], [0, 1], 0, OPT)).ok, false);
  const cut = await revolveCommand(doc, [id], [1.5, 0], [1.5, 1], 180, OPT);
  assert.equal(cut.ok, false); assert.match(cut.msg, /eksenini kesiyor/);
  assert.equal(doc.undoStack.length, n0);
  // API: z ofsetli profil
  const z = await revolveSolid(rect(1, 0, 2, 1, { elevation: 10 }), [0, 0], [0, 1], Math.PI, { segments: 24, kernel: inline });
  assert.ok(z.closed); assert.ok(meshBBox(z.mesh)[2] >= 10 - 1e-9 || meshBBox(z.mesh)[5] <= 10 + 1e-9);
});

test('BIRLESIM / CIKAR / KESISIM: tek geri alma adımı, işlenenler silinir, geçmişte UID\'ler, dönüşümlü işlenen', async () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('katılar', [boxSolid(0, 0, 0, 1, 1, 1, { layer: 'A', colorIndex: 2 }), boxSolid(0, 0, 0, 0.5, 0.5, 0.5, { layer: 'B' })]);
  doc.transformIds('taşı', [b], translate(0.5, 0.5)); // b: (0,5…1; 0,5…1; 0…0,5)
  const ua = doc.items.get(a).e.uid, ub = doc.items.get(b).e.uid;
  const n0 = doc.undoStack.length;
  const r = await solidBooleanCommand(doc, 'subtract', [a], [b], { ...OPT, engine: 'js' });
  assert.ok(r.ok, r.msg);
  assert.equal(doc.undoStack.length, n0 + 1, 'tek geri alma adımı');
  assert.deepEqual(solids(doc).map(([id]) => id), [r.id]);
  const e = doc.items.get(r.id).e;
  near(solidInfo(e).volume, 0.875, 1e-9); assert.ok(solidInfo(e).closed);
  assert.deepEqual(e.history, { op: 'subtract', operands: [ua, ub] });
  assert.equal(e.layer, 'A'); assert.equal(e.colorIndex, 2);
  assert.match(r.msg, /hacim 0,875/);
  doc.undo();
  assert.deepEqual(solids(doc).map(([id]) => id).sort(), [a, b].sort());
  assert.equal(doc.items.get(a).e.uid, ua);
  doc.redo();
  near(solidInfo(doc.items.get(r.id).e).volume, 0.875, 1e-9);
  doc.undo();
  // birleşim / kesişim
  const u = await solidBooleanCommand(doc, 'union', [a, b], [], OPT);
  near(solidInfo(doc.items.get(u.id).e).volume, 1, 1e-9, 'b tümüyle a içinde');
  doc.undo();
  const i = await solidBooleanCommand(doc, 'intersect', [a, b], [], OPT);
  near(solidInfo(doc.items.get(i.id).e).volume, 0.125, 1e-9);
  doc.undo();
  // hatalar: çizim değişmez
  const n1 = doc.undoStack.length;
  assert.equal((await solidBooleanCommand(doc, 'union', [a], [], OPT)).ok, false);
  assert.equal((await solidBooleanCommand(doc, 'subtract', [a], [], OPT)).ok, false);
  assert.equal((await solidBooleanCommand(doc, 'subtract', [], [b], OPT)).ok, false);
  const [far] = doc.addEntities('uzak', [boxSolid(10, 10, 10, 11, 11, 11)]);
  const empty = await solidBooleanCommand(doc, 'intersect', [a, far], [], OPT);
  assert.equal(empty.ok, false); assert.match(empty.msg, /sonuç boş/);
  assert.equal(doc.undoStack.length, n1 + 1);
  // işlem sürerken çizim değişirse sonuç uygulanmaz
  const slow = { run: async (op, p) => { doc.deleteIds('araya giren', [far]); return inline.run(op, p); } };
  const st = await solidBooleanCommand(doc, 'union', [a, far], [], { kernel: slow });
  assert.equal(st.ok, false); assert.match(st.msg, /çizim değişti/);
  // API düzeyi
  const viaApi = await booleanSolids('subtract', [doc.items.get(a).e, doc.items.get(b).e], OPT);
  near(viaApi.volume, 0.875, 1e-9);
  near((await extrudeSolid(rect(0, 0, 2, 2), 3, OPT)).volume, 12, 1e-12);
});

test('UNION / SUBTRACT / INTERSECT / MASSPROP komutları: seçimde katı yoksa bölge (REGION) işlemi çalışmaya devam eder', async () => {
  for (const c of ['KATIEXTRUDE', 'DONDUR3B', 'REVOLVE', 'KATIBIRLESIM', 'KATICIKAR', 'KATIKESISIM']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.KATIEXTRUDE, 'solidExtrude'); assert.equal(registry.commands.REVOLVE, 'solidRevolve');
  for (const c of ['UNION', 'BIRLESIM', 'SUBTRACT', 'CIKAR', 'INTERSECT', 'KESISIM', 'MASSPROP']) assert.ok(registry.commands[c], c);
  const called = [];
  const saved = { ...registry.actions };
  try {
    for (const k of ['regunion', 'regsubtract', 'regintersect', 'massprop']) { registry.actions[k] = () => called.push(k); }
    wrapRegionActions();
    wrapRegionActions(); // ikinci sarma etkisiz
    const doc = new CadDocument();
    const [p] = doc.addEntities('p', [rect(0, 0, 1, 1)]);
    const [s1, s2] = doc.addEntities('s', [boxSolid(0, 0, 0, 1, 1, 1), boxSolid(0.5, 0, 0, 1.5, 1, 1)]);
    const msgs = [];
    const ed = { doc, sel: new Set([p]), selectionChanged() {}, app: { message: (m, err) => msgs.push([m, !!err]) } };
    registry.actions[registry.commands.UNION](ed);
    registry.actions.massprop(ed);
    assert.deepEqual(called, ['regunion', 'massprop'], 'katı yok → bölge eylemi');
    ed.sel = new Set([s1, s2]);
    await registry.actions[registry.commands.BIRLESIM](ed);
    assert.deepEqual(called, ['regunion', 'massprop']);
    assert.equal(solids(doc).length, 1);
    near(solidInfo(solids(doc)[0][1]).volume, 1.5, 1e-9);
    assert.deepEqual([...ed.sel], [solids(doc)[0][0]], 'sonuç seçilir');
    assert.ok(msgs.some(([m, err]) => /BİRLEŞİM: 2 katı → 1 katı/.test(m) && !err));
    registry.actions.massprop(ed);
    assert.ok(msgs.some(([m]) => /Hacim: 1,5/.test(m)));
  } finally { for (const k of Object.keys(saved)) registry.actions[k] = saved[k]; }
});

// ---------------------------------------------------------------- 3B görüntüleyici sağlayıcısı
test('registerView3dProvider: collect3D sağlayıcı üçgenlerini görür (model, blok içi, katman kapalı), kayıt kaldırılabilir', () => {
  const doc = new CadDocument();
  doc.addLayer('K', '#ff0000'); doc.addLayer('Gizli', '#00ff00');
  doc.addEntities('katı', [boxSolid(0, 0, 0, 1, 1, 1, { layer: 'K' }), boxSolid(0, 0, 0, 1, 1, 1, { layer: 'Gizli' }), { type: 'LINE', layer: 'K', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 0, z: 0 } }]);
  doc.layers.get('Gizli').off = true;
  doc.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [boxSolid(0, 0, 0, 2, 2, 2, { layer: 'K' })] });
  doc.addEntities('ekleme', [{ type: 'INSERT', layer: 'K', name: 'KUTU', insertionPoint: { x: 100, y: 0, z: 50 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const colorOf = (p) => doc.layers.get(p.layer)?.color || '#ffffff';
  const { faces, edges, lines, stats } = collect3D(doc, colorOf);
  assert.equal(stats.vsolids, 2, 'kapalı katmandaki katı atlanır; blok içindeki çizilir');
  assert.equal(stats.faces, 24);
  const f = faces.get('#ff0000');
  assert.equal(f.length, 24 * 9);
  let zmax = -Infinity, xmax = -Infinity;
  for (let i = 0; i < f.length; i += 3) { xmax = Math.max(xmax, f[i]); zmax = Math.max(zmax, f[i + 2]); }
  assert.equal(xmax, 102); assert.equal(zmax, 52, 'blok ekleme noktası ve Z\'si uygulanır');
  assert.equal(edges.get('#ff0000').length, 2 * 12 * 6, 'kutu başına 12 özellik kenarı');
  assert.equal(lines.get('#ff0000').length, 6, 'yerleşik çizim (LINE) etkilenmez');
  // 3B dışa aktarma aynı collect3D'yi kullanır
  const g = gather3D(doc);
  assert.equal(g.groups.reduce((s, x) => s + x.faces.length / 9, 0), 24);
  const stl = export3D(doc, 'stl', { name: 'k' });
  assert.ok(!stl.error, stl.error);
  assert.equal(new DataView(stl.files[0].data.buffer, stl.files[0].data.byteOffset).getUint32(80, true), 24);
  // ek sağlayıcılar: entity (nesneyi devralır), scene (nesnesiz geometri), hatalı sağlayıcı yok sayılır
  const n0 = registry.view3dProviders.length;
  const seen = [];
  const off1 = registerView3dProvider({ entity: (e, api) => { if (e.type !== 'LINE') return false; seen.push([api.layer, api.col, api.depth, typeof api.m[0], api.zOff]); api.seg(api.col, [0, 0, 9], [1, 0, 9]); return true; } });
  const off2 = registerView3dProvider((api) => { api.tri('#123456', [0, 0, 0], [1, 0, 0], [0, 1, 0]); api.triArray('#123456', [0, 0, 1, 1, 0, 1, 0, 1, 1]); api.edge('#123456', [0, 0, 0], [1, 0, 0]); });
  const off3 = registerView3dProvider({ entity: () => { throw new Error('bozuk'); }, scene: () => { throw new Error('bozuk'); } });
  const warn = console.warn; console.warn = () => {};
  let r2;
  try { r2 = collect3D(doc, colorOf); } finally { console.warn = warn; }
  assert.deepEqual(seen, [['K', '#ff0000', 0, 'number', 0]]);
  assert.equal(r2.faces.get('#123456').length, 18); assert.equal(r2.stats.faces, 26);
  assert.equal(r2.lines.get('#ff0000')[2], 9, 'sağlayıcı LINE\'ı kendi çizdi');
  assert.equal(r2.stats.vsolids, 2, 'hatalı sağlayıcı diğerlerini engellemez');
  off1(); off2(); off3(); off3();
  assert.equal(registry.view3dProviders.length, n0);
  assert.ok(registry.view3dProviders.includes(solidView3dProvider));
  assert.throws(() => registerView3dProvider({}), /entity ya da scene/);
  // sahne eklentisi kaydı (registerView3DAddon) ayrı bir kayıttır, çoğaltılmadı
  assert.equal(typeof registerView3DAddon, 'function');
  assert.notEqual(registry.view3dProviders, registry.view3dAddons);
});

test('Parçalama: VSOLID → 3DFACE (eş düzlemli iç kenar görünmez)', () => {
  const e = boxSolid(0, 0, 0, 1, 1, 1, { layer: 'K', colorIndex: 5 });
  const faces = solidToFaces(e);
  assert.equal(faces.length, 12);
  assert.ok(faces.every((f) => f.type === '3DFACE' && f.layer === 'K' && f.colorIndex === 5 && f.corner4.x === f.corner3.x));
  assert.ok(faces.every((f) => [1, 2, 4].includes(f.flag)), 'her üçgende bir köşegen kenarı görünmez');
  assert.equal(solidToFaces({ type: 'LINE' }), null);
  assert.equal(registry.exploders?.VSOLID?.(null, e)?.length ?? solidToFaces(e).length, 12);
});

// ---------------------------------------------------------------- .vcad
test('.vcad gidiş-dönüş: üçgen sayısı, hacim, UID, geçmiş ve _xf korunur (JSON ve zip / ikili ağ girdisi)', async () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('katılar', [boxSolid(0, 0, 0, 1, 1, 1), boxSolid(0.5, 0.5, 0.5, 1, 1, 1)]);
  const r = await solidBooleanCommand(doc, 'subtract', [a], [b], OPT);
  doc.transformIds('taşı', [r.id], mul(translate(100, 50), rotate(0.3, 0, 0)));
  doc.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0, z: 0 }, entities: [boxSolid(0, 0, 0, 2, 2, 2)] });
  const src = doc.items.get(r.id).e, i0 = solidInfo(src);
  for (const opt of [{}, { zip: true }, { meshZipMin: 0 }]) {
    const enc = encodeVcad(doc.toNative({ app: 'VoltCAD' }), opt);
    assert.equal(enc.zip, opt.zip === true || opt.meshZipMin === 0);
    if (enc.zip) {
      assert.ok(isZip(enc.data)); assert.equal(enc.meshes, 2);
      const files = unzipSync(enc.data);
      assert.deepEqual(Object.keys(files).sort(), ['mesh/1.vcm', 'mesh/2.vcm', VCAD_ZIP_JSON]);
      const json = strFromU8(files[VCAD_ZIP_JSON]);
      assert.ok(!json.includes(MESH_PREFIX) && json.includes('vcad-mesh:mesh/1.vcm'), 'JSON\'da base64 ağ kalmaz');
    } else assert.equal(typeof enc.data, 'string');
    const dec = decodeVcad(enc.zip ? enc.data.buffer.slice(enc.data.byteOffset, enc.data.byteOffset + enc.data.byteLength) : enc.data);
    assert.deepEqual(dec.warnings || [], []);
    const back = new CadDocument();
    back.loadNative(dec.obj, 'geri.vcad');
    const S = solids(back);
    assert.equal(S.length, 1);
    const e = S[0][1], i1 = solidInfo(e);
    assert.equal(e.mesh, src.mesh, 'ağ dizgisi bayt bayt aynı');
    assert.equal(i1.tris, i0.tris); assert.equal(i1.verts, i0.verts);
    assert.equal(i1.volume, i0.volume, 'hacim bit düzeyinde aynı');
    near(i1.volume, 0.875, 1e-9);
    assert.equal(e.uid, src.uid); assert.deepEqual(e.history, src.history); assert.deepEqual(e._xf, src._xf);
    assert.ok(isSolid(back.blocks.get('B1').entities[0]), 'blok içindeki katı');
    near(solidInfo(back.blocks.get('B1').entities[0]).volume, 8, 1e-12);
  }
  // zip'te ağ girdisi eksikse uyarı verilir, çökme olmaz
  const enc = encodeVcad(doc.toNative(), { meshZipMin: 0 });
  const files = unzipSync(enc.data);
  delete files['mesh/1.vcm'];
  const { zipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  const dec = decodeVcad(zipSync(files));
  assert.ok(dec.warnings.some((w) => /Katı ağı bulunamadı/.test(w)));
  // katısız proje: çıktı eskisiyle aynı (düz JSON)
  const plain = new CadDocument(); plain.addEntities('x', [rect(0, 0, 1, 1)]);
  assert.equal(encodeVcad(plain.toNative()).zip, false);
});

// ---------------------------------------------------------------- DXF 2004
test('DXF 2004: VSOLID → POLYFACE MESH + XDATA işareti; LibreDWG ile yeniden açılışta tek VSOLID (üçgen, hacim, UID, geçmiş)', async () => {
  const doc = new CadDocument();
  doc.addLayer('Kati', '#00ffff');
  const [a, b] = doc.addEntities('katılar', [boxSolid(0, 0, 0, 1, 1, 1, { layer: 'Kati', colorIndex: 4 }), boxSolid(0.5, 0.5, 0.5, 1, 1, 1)]);
  const r = await solidBooleanCommand(doc, 'subtract', [a], [b], OPT);
  doc.transformIds('taşı', [r.id], mul(translate(1000, 2000), rotate(Math.PI / 6, 0, 0)));
  doc.addEntities('çizgi', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }]);
  const src = doc.items.get(r.id).e, i0 = solidInfo(src);
  const txt = writeDxf2004(doc);
  // yapı: POLYLINE (70 = 64, 71 = köşe, 72 = yüz) + köşe VERTEX (70 = 192) + yüz VERTEX (70 = 128) + SEQEND
  const recs = entityRecords(txt);
  const pi = recs.findIndex((x) => x[0][1] === 'POLYLINE');
  const pl = recs[pi], g = (rec, c) => rec.find((p) => p[0] === c)?.[1];
  assert.ok(pl.some((p) => p[0] === 100 && p[1] === 'AcDbPolyFaceMesh'));
  assert.equal(+g(pl, 70), 64); assert.equal(+g(pl, 66), 1); assert.equal(g(pl, 8), 'Kati'); assert.equal(+g(pl, 62), 4);
  const nV = +g(pl, 71), nF = +g(pl, 72);
  assert.equal(nV, i0.verts); assert.equal(nF, i0.tris);
  const sub = [];
  for (let k = pi + 1; recs[k][0][1] === 'VERTEX'; k++) sub.push(recs[k]);
  assert.equal(recs[pi + 1 + sub.length][0][1], 'SEQEND');
  const vs = sub.filter((x) => +g(x, 70) === 192), fs_ = sub.filter((x) => +g(x, 70) === 128);
  assert.equal(vs.length, nV); assert.equal(fs_.length, nF);
  assert.ok(sub.slice(0, nV).every((x) => +g(x, 70) === 192), 'önce köşeler, sonra yüz kayıtları');
  assert.ok(vs.every((x) => x.some((p) => p[1] === 'AcDbPolyFaceMeshVertex')) && fs_.every((x) => x.some((p) => p[1] === 'AcDbFaceRecord')));
  assert.ok(fs_.every((x) => [71, 72, 73].every((c) => { const v = Math.abs(+g(x, c)); return v >= 1 && v <= nV; }) && g(x, 74) === undefined), 'yüz köşe numaraları 1…n');
  assert.ok(fs_.some((x) => [71, 72, 73].some((c) => +g(x, c) < 0)), 'eş düzlemli iç kenarlar görünmez (negatif)');
  const handles = [pl, ...sub, recs[pi + 1 + sub.length]].map((x) => g(x, 5));
  assert.equal(new Set(handles).size, handles.length, 'tutamaçlar benzersiz');
  assert.ok(sub.every((x) => g(x, 330) === g(pl, 5)), 'alt kayıtların sahibi POLYLINE');
  const xd = pl.slice(pl.findIndex((p) => p[0] === 1001 && p[1] === 'VOLTCAD'));
  assert.ok(xd.some((p) => p[0] === 1000 && p[1] === VSOLID_XKEY)); assert.ok(xd.some((p) => p[0] === 1000 && /^S\d+\|0\|1$/.test(p[1])));
  assert.ok(!txt.includes('vcm1:'), 'DXF\'te sıkıştırılmış ağ yok — yalnız POLYFACE');
  // köşeler dünya koordinatında (_xf uygulanmış)
  let xmin = Infinity; for (const v of vs) xmin = Math.min(xmin, +g(v, 10));
  near(xmin, meshBBox(solidWorldMesh(src))[0], 1e-9);

  // yeniden aç
  const back = reload(txt);
  const S = solids(back);
  assert.equal(S.length, 1, 'tek VSOLID');
  assert.equal(back.order.filter((id) => back.items.get(id).e.type === 'POLYLINE').length, 0, 'ham POLYFACE kalmaz');
  assert.equal(back.order.filter((id) => back.items.get(id).e.type === 'LINE').length, 1);
  const e = S[0][1], i1 = solidInfo(e);
  assert.equal(i1.tris, i0.tris); assert.equal(i1.verts, i0.verts);
  near(i1.volume, 0.875, 1e-9); near(i1.volume, i0.volume, 1e-9); assert.ok(i1.closed);
  assert.equal(e.uid, src.uid, 'UID korunur'); assert.deepEqual(e.history, { op: 'subtract', operands: src.history.operands });
  assert.equal(e.layer, 'Kati'); assert.equal(e.colorIndex, 4); assert.equal(e._xf, undefined, 'dönüşüm ağa işlenmiş');
  for (let k = 0; k < 3; k++) near(i1.bbox[k], i0.bbox[k], 1e-9);
  // ikinci kayıt: aynı içerik (kararlı)
  const txt2 = writeDxf2004(back);
  const back2 = reload(txt2);
  assert.equal(solids(back2).length, 1);
  assert.equal(solidInfo(solids(back2)[0][1]).tris, i0.tris); near(solidInfo(solids(back2)[0][1]).volume, i0.volume, 1e-9);
  assert.equal(solids(back2)[0][1].uid, src.uid);
});

test('DXF 2004: büyük ağ parçalara bölünür (71/72 16 bit) ve tek katı olarak geri kurulur; blok içi katı; yabancı POLYFACE ham kalır', async () => {
  const cyl = cylinder(0, 0, 0, 10, 5, 96);
  // parçalama birimi: her parça sınırlar içinde, toplam yüz sayısı korunur
  const ch = polyfaceChunks(cyl, 60, 50);
  assert.ok(ch.length > 1);
  assert.ok(ch.every((c) => c.verts.length <= 60 && c.faces.length <= 50 && c.faces.every((f) => f.every((i) => Math.abs(i) >= 1 && Math.abs(i) <= c.verts.length))));
  assert.equal(ch.reduce((s, c) => s + c.faces.length, 0), triCount(cyl));
  assert.equal(polyfaceChunks(cyl).length, 1);
  // 32 000'den çok köşeli gerçek ağ → ≥ 2 POLYFACE
  const big = revolveRing(Array.from({ length: 130 }, (_, i) => [5 + Math.cos((i * Math.PI) / 65), Math.sin((i * Math.PI) / 65)]), [0, 0], [0, 1], Math.PI * 2, 256); // tor
  assert.ok(vertCount(big) > 32000 && checkClosed(big).closed, `${vertCount(big)} köşe`);
  const doc = new CadDocument();
  doc.addEntities('büyük', [makeSolidEntity(big, { layer: '0' }, { op: 'revolve', operands: [] })]);
  doc.blocks.set('KB', { name: 'KB', basePoint: { x: 0, y: 0, z: 0 }, entities: [boxSolid(0, 0, 0, 1, 2, 3)] });
  doc.addEntities('ekleme', [{ type: 'INSERT', layer: '0', name: 'KB', insertionPoint: { x: 50, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const txt = writeDxf2004(doc);
  const pls = entityRecords(txt).filter((x) => x[0][1] === 'POLYLINE');
  assert.ok(pls.length >= 2);
  assert.ok(pls.every((x) => +x.find((p) => p[0] === 71)[1] <= 32767 && +x.find((p) => p[0] === 72)[1] <= 32767));
  const tags = pls.map((x) => x.find((p) => p[0] === 1000 && /^S\d+\|\d+\|\d+$/.test(p[1]))[1]);
  assert.deepEqual(tags.map((t) => +t.split('|')[1]), tags.map((_, i) => i)); assert.ok(tags.every((t) => +t.split('|')[2] === tags.length));
  const back = reload(txt);
  const S = solids(back);
  assert.equal(S.length, 1);
  const info = solidInfo(S[0][1]);
  assert.equal(info.tris, triCount(big)); assert.equal(info.verts, vertCount(big)); assert.ok(info.closed, 'parça sınırındaki köşeler kaynaklanır');
  near(info.volume, meshVolume(big), 1e-9 * Math.abs(meshVolume(big)));
  assert.equal(S[0][1].history.op, 'revolve');
  const blk = back.blocks.get('KB').entities.filter((x) => x.type === VSOLID);
  assert.equal(blk.length, 1, 'blok tanımındaki katı geri kurulur'); near(solidInfo(blk[0]).volume, 6, 1e-12);

  // yabancı (işaretsiz) POLYFACE: VSOLID yapılmaz, ham saklanır ve yeniden yazılır
  const stripped = txt.split(/\r?\n/);
  for (let i = 0; i + 1 < stripped.length; i += 2) if (stripped[i].trim() === '1000' && /^S\d+\|\d+\|\d+$/.test(stripped[i + 1].trim())) stripped[i + 1] = 'X';
  const foreign = reload(stripped.join('\r\n'));
  assert.equal(solids(foreign).length, 0);
  const rawPl = foreign.order.map((id) => foreign.items.get(id).e).filter((x) => x._pass?.raw);
  assert.ok(rawPl.length >= 2);
  assert.ok(polyfaceFromRaw(rawPl[0]._pass.raw, rawPl[0]._pass.sub).tri.length > 0);
  assert.equal(polyfaceFromRaw([[70, '8']], []), null, 'POLYFACE olmayan POLYLINE');
  assert.ok(entityRecords(writeDxf2004(foreign)).filter((x) => x[0][1] === 'POLYLINE').length >= 2, 'yabancı POLYFACE kayıpsız geçer');
  // parçası eksik işaretli grup: veri kaybı olmasın diye ham kalır
  const lines = txt.split(/\r?\n/);
  let n = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) if (lines[i].trim() === '1000' && /^S\d+\|1\|\d+$/.test(lines[i + 1].trim()) && n++ === 0) lines[i + 1] = 'X';
  const partial = new CadDocument();
  reload(lines.join('\r\n'), partial);
  assert.equal(solids(partial).length, 0);
  assert.equal(restoreSolids({}, partial), 0);
});

// ezdxf denetimi: ezdxf içeren ilk Python yorumlayıcısı (Windows'ta python3 çoğu zaman yalnız mağaza kısayoludur)
const PY = ezdxfPython();
const hasEzdxf = !!PY;
test('DXF 2004: VSOLID çıktısı ezdxf recover + audit 0 hata; POLYFACE köşe/yüz sayıları', { skip: !hasEzdxf && 'ezdxf yok' }, async () => {
  const doc = new CadDocument();
  doc.addLayer('Kati', '#00ffff');
  const [a, b] = doc.addEntities('katılar', [boxSolid(0, 0, 0, 1, 1, 1, { layer: 'Kati' }), boxSolid(0.5, 0.5, 0.5, 1, 1, 1)]);
  const r = await solidBooleanCommand(doc, 'subtract', [a], [b], OPT);
  doc.addEntities('silindir', [makeSolidEntity(cylinder(5, 5, 0, 1, 2, 24), { layer: '0' })]);
  const info = solidInfo(doc.items.get(r.id).e);
  const file = tmpFile(`voltcad-vsolid-${process.pid}.dxf`);
  fs.writeFileSync(file, writeDxf2004(doc), 'latin1');
  const py = `import sys,json
from ezdxf import recover
doc,auditor=recover.readfile(sys.argv[1])
a2=doc.audit()
msp=doc.modelspace()
pf=[e for e in msp if e.dxftype()=='POLYLINE' and e.is_poly_face_mesh]
out=[]
for e in pf:
    vs=[v for v in e.vertices if v.is_poly_face_mesh_vertex]
    fs=[v for v in e.vertices if v.is_face_record]
    out.append([len(vs),len(fs),e.dxf.m_count,e.dxf.n_count,e.dxf.layer])
print(json.dumps({'errors':len(auditor.errors)+len(a2.errors),'fixes':len(auditor.fixes)+len(a2.fixes),'pf':out,'msgs':[str(x.message) for x in list(auditor.errors)+list(a2.errors)]}))`;
  try {
    const res = JSON.parse(execFileSync(PY, ['-c', py, file], { encoding: 'utf8' }));
    assert.equal(res.errors, 0, res.msgs.join('; '));
    assert.equal(res.pf.length, 2);
    assert.deepEqual(res.pf[0], [info.verts, info.tris, info.verts, info.tris, 'Kati']);
    assert.deepEqual(res.pf[1].slice(0, 2), [48, 92]);
  } finally { fs.rmSync(file, { force: true }); }
});
