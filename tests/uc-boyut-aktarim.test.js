// Katıların STL / OBJ / glTF / 3MF çıktısı geri okunur: hacim, kapalılık ve konum (mm ve UTM metre çizim).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/solid3d.js';
import { export3D } from '../src/export3d.js';
import { assignObjects, assignBlock, setLayerRule } from '../src/render/materials.js';
import { commitMaterials, materialsStateOf } from '../src/ext/materials.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';
import { primitive, xf3Mesh, translate3 } from '../src/kernel3d/solids.js';
import { csgBoolean } from '../src/kernel3d/csg.js';
import { makeMesh, meshVolume, meshBBox, checkClosed, weld } from '../src/kernel3d/mesh.js';

const read = {
  stl(d) { const u = d instanceof Uint8Array ? d : new Uint8Array(d), v = new DataView(u.buffer, u.byteOffset), n = v.getUint32(80, true), pos = []; for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos.push(v.getFloat32(84 + i * 50 + 12 + k * 4, true)); return weld(makeMesh(pos, pos.slice(0, n * 3).map((_, i) => i)), 0); },
  obj(d) { const pos = [], tri = []; for (const l of String(d).split('\n')) { const w = l.trim().split(/\s+/); if (w[0] === 'v') pos.push(+w[1], +w[2], +w[3]); if (w[0] === 'f') tri.push(...w.slice(1).map((s) => parseInt(s, 10) - 1)); } return makeMesh(pos, tri); },
  '3mf'(d) { const x = strFromU8(unzipSync(d)['3D/3dmodel.model']); const pos = [...x.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].flatMap((m) => m.slice(1).map(Number)), tri = [...x.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap((m) => m.slice(1).map(Number)); return makeMesh(pos, tri); },
  glb(d) {
    const u = d instanceof Uint8Array ? d : new Uint8Array(d), v = new DataView(u.buffer, u.byteOffset), jl = v.getUint32(12, true), J = JSON.parse(strFromU8(u.subarray(20, 20 + jl))), b0 = 28 + jl;
    const get = (i) => { const a = J.accessors[i], bv = J.bufferViews[a.bufferView], o = b0 + (bv.byteOffset || 0) + (a.byteOffset || 0), n = a.count * (a.type === 'VEC3' ? 3 : 1), out = []; for (let k = 0; k < n; k++) out.push(a.componentType === 5126 ? v.getFloat32(o + k * 4, true) : a.componentType === 5125 ? v.getUint32(o + k * 4, true) : v.getUint16(o + k * 2, true)); return out; };
    const p = J.meshes.flatMap((m) => m.primitives).find((q) => (q.mode ?? 4) === 4), T = J.nodes.find((n) => n.translation)?.translation || [0, 0, 0];
    return makeMesh(get(p.attributes.POSITION).map((q, i) => q + T[i % 3]), get(p.indices));
  },
};

test('GLB ve glTF: aynı renkte ayrı malzemeler, blok ataması, seçim, geri al ve yeniden aç', () => {
  const doc = new CadDocument();
  const box = () => makeSolidEntity(primitive('box', { dx: 2, dy: 3, dz: 4 }), { layer: '0' });
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [box()] });
  const [a, b] = doc.addEntities('x', [box(), { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 10, y: 0 } }]);
  const render = (d, format, ids) => {
    const r = export3D(d, format, { ids, materials: materialsStateOf(d) });
    assert.ok(!r.error, r.error);
    const data = r.files[0].data;
    return JSON.parse(format === 'glb' ? strFromU8(data.slice(20, 20 + new DataView(data.buffer).getUint32(12, true))) : data);
  };
  const uid = doc.items.get(a).e.uid;
  commitMaterials(doc, 'M', (s) => {
    setLayerRule(s, '0', 'pano-boya-acik-gri');
    assignBlock(s, 'B', 'cam-seffaf');
    assignObjects(s, [uid], 'bakir-bara');
  });
  for (const format of ['gltf', 'glb']) {
    const data = render(doc, format);
    const surfaces = data.meshes[0].primitives.map((p) => data.materials[p.material]);
    assert.deepEqual(surfaces.map((m) => m.extras.voltcad.id), ['bakir-bara', 'cam-seffaf']);
    assert.equal(surfaces[0].pbrMetallicRoughness.metallicFactor, 1);
    assert.equal(surfaces[1].extensions.KHR_materials_transmission.transmissionFactor, 0.9);
    assert.deepEqual(data.extensionsUsed, ['KHR_materials_transmission']);
    assert.equal(render(doc, format, [b]).materials.length, 1);
  }
  const restored = new CadDocument();
  restored.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'kopya.vcad');
  assert.deepEqual(render(restored, 'gltf').materials, render(doc, 'gltf').materials);
  doc.undo();
  assert.match(render(doc, 'gltf').materials[0].name, /^renk_/);
  doc.redo();
  assert.equal(render(doc, 'gltf').materials[0].extras.voltcad.id, 'bakir-bara');
});

test('delikli plaka ve küre: dört biçimde hacim, kapalılık, konum', () => {
  for (const { units, at, s, un } of [{ units: 4, at: [100, 200, 0], s: 100, un: 'mm' }, { units: 6, at: [500000, 4400000, 900], s: 1, un: 'm' }]) {
    const M = (k, p, o) => xf3Mesh(primitive(k, p, 32), translate3(at[0] + o[0], at[1] + o[1], at[2] + o[2]));
    let m = M('box', { dx: 4 * s, dy: 3 * s, dz: 0.5 * s }, [0, 0, 0]);
    m = csgBoolean('subtract', [m, M('cylinder', { r: 0.6 * s, h: s }, [s, s, -0.2 * s]), M('sphere', { r: 0.7 * s }, [3 * s, 1.5 * s, 0.5 * s])]).mesh;
    const doc = new CadDocument(); doc.units = units; doc.addEntities('x', [makeSolidEntity(m, { layer: '0' })]);
    const k = { mm: 1, m: 1 }[un], V = meshVolume(m) * k ** 3, b = meshBBox(m);
    for (const f of ['stl', 'obj', '3mf', 'glb']) {
      const r = export3D(doc, f, { unit: un, origin: f === 'stl' ? 'center' : 'wcs', yUp: false, name: 'a' });
      assert.ok(!r.error, r.error);
      const q = read[f](r.files[0].data), g = f === 'glb' ? (units === 4 ? 0.001 : 1) : 1;
      assert.ok(checkClosed(q).closed, `${un} ${f} kapalı: ${JSON.stringify(checkClosed(q))}`);
      assert.ok(Math.abs(meshVolume(q) / g ** 3 - V) < 2e-5 * V, `${un} ${f} hacim ${meshVolume(q) / g ** 3} ≈ ${V}`);
      const c = meshBBox(q).map((v) => v / g);
      if (f === 'obj' || f === '3mf') b.forEach((v, i) => assert.ok(Math.abs(c[i] - v) < 1e-5 * s + 1e-6, `${un} ${f} kutu ${i}`));
      if (f === 'glb') { assert.ok(Math.abs(c[0] - b[0]) < 1e-4 * s, 'glb x'); assert.ok(Math.abs(c[1] - b[2]) < 1e-4 * s, 'glb yukarı ekseni'); assert.ok(Math.abs(c[5] + b[1]) < 1e-4 * s, 'glb z = −y'); }
    }
  }
});
