// PRESSPULL ve CONVTOSOLID (src/ext/solidface.js, src/kernel3d/face.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { solidInfo, solidWorldMesh, createKernel } from '../src/kernel3d/api.js';
import { meshVolume, meshBBox } from '../src/kernel3d/mesh.js';
import { translate3, rotate3, mul3 } from '../src/kernel3d/solids.js';
import { primitiveEntity } from '../src/ext/solid3dcmds.js';
import { findFace, presspullCommand, convToSolidCommand } from '../src/ext/solidface.js';
import { transform3Command } from '../src/xform3d.js';
import { solidToFaces as explodeSolid } from '../src/ext/solid3d.js';

const kernel = createKernel({ worker: null }), O = { kernel, delobj: 3 };
const box = (at = [0, 0, 0], d = [10, 20, 5]) => primitiveEntity('box', { dx: d[0], dy: d[1], dz: d[2] }, at, { props: { layer: '0' } });
const nr = (a, b, m, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m}: ${a} ≈ ${b}`);
const vol = (doc, id) => { const i = solidInfo(doc.items.get(id).e); assert.ok(i.closed, 'kapalı'); return i.volume; };

test('PRESSPULL: dışa, içe, geri al, kimlik korunur', async () => {
  const doc = new CadDocument(), [id] = doc.addEntities('x', [box()]), uid = doc.items.get(id).e.uid;
  let f = findFace(doc, [5, 5]); nr(f.area, 200, 'planda üst yüz'); assert.equal(f.n[2], 1);
  let r = await presspullCommand(doc, f, 3, O); assert.ok(r.ok, r.msg); nr(vol(doc, id), 1600, 'üst +3');
  f = findFace(doc, [10, 7, 2]); nr(f.n[0], 1, 'yan yüz'); r = await presspullCommand(doc, f, -4, O); assert.ok(r.ok, r.msg); nr(vol(doc, id), 6 * 20 * 8, 'yan −4');
  assert.deepEqual(meshBBox(solidWorldMesh(doc.items.get(id).e)).map((v) => +v.toFixed(9)), [0, 0, 0, 6, 20, 8]);
  assert.equal(doc.items.get(id).e.uid, uid);
  doc.undo(); doc.undo(); nr(vol(doc, id), 1000, 'geri al'); doc.redo(); nr(vol(doc, id), 1600, 'yinele');
  assert.ok(findFace(doc, [0, 0, 0]).error, 'köşe belirsiz'); assert.ok(findFace(doc, [50, 5]).error); assert.ok(findFace(doc, [5, 5, 4]).error, 'katının içi');
  const n = doc.undoStack.length;
  assert.equal((await presspullCommand(doc, findFace(doc, [5, 5]), -20, O)).ok, false, 'tamamı silinmez');
  assert.equal((await presspullCommand(doc, findFace(doc, [5, 5]), 0, O)).ok, false);
  assert.equal(doc.undoStack.length, n);
});

test('PRESSPULL: delikli yüz, eğik katı, UTM, kilitli katman', async () => {
  const doc = new CadDocument(), at = [500000, 4400000, 100];
  const a = box(at), hole = primitiveEntity('cylinder', { r: 2, h: 9 }, [at[0] + 5, at[1] + 10, 98], { props: { layer: '0' } });
  const { mesh } = await kernel.run('boolean', { kind: 'subtract', meshes: [solidWorldMesh(a), solidWorldMesh(hole)] });
  const { makeSolidEntity } = await import('../src/kernel3d/api.js');
  const [id] = doc.addEntities('x', [makeSolidEntity(mesh, { layer: '0' })]), A = meshVolume(mesh) / 5;
  const f = findFace(doc, [at[0] + 1, at[1] + 1]); nr(f.area, A, 'delik alanı düşülür', 1e-7);
  assert.ok((await presspullCommand(doc, f, 2, O)).ok); nr(vol(doc, id), A * 7, 'delikli yüz +2', 1e-7);
  const [b] = doc.addEntities('x', [box([0, 0, 0])]);
  transform3Command(doc, 'R', [b], mul3(translate3(3, 4, 5), rotate3([0, 0, 0], [1, 2, 3], 0.7)));
  const m = solidWorldMesh(doc.items.get(b).e), T = [0, 1, 2].map((k) => m.tri[k] * 3), c = [0, 1, 2].map((q) => (m.pos[T[0] + q] + m.pos[T[1] + q] + m.pos[T[2] + q]) / 3);
  const g = findFace(doc, c, b); assert.ok(!g.error, g.error); const r = await presspullCommand(doc, g, 1.5, O); assert.ok(r.ok, r.msg); nr(vol(doc, b), 1000 + 1.5 * g.area, 'eğik yüz');
  doc.layers.get('0').locked = true; assert.match(findFace(doc, [at[0] + 1, at[1] + 1]).error, /kilitli/);
});

test('CONVTOSOLID: patlatılmış katı geri döner; kalınlıklı daire kesin değerli; açık ağ çevrilmez', async () => {
  const doc = new CadDocument(), faces = explodeSolid(box([1, 2, 3])), ids = doc.addEntities('x', faces);
  let r = await convToSolidCommand(doc, ids.slice(1), O); assert.equal(r.ok, false); assert.match(r.msg, /açık kenar/); assert.equal(doc.items.size, ids.length);
  r = await convToSolidCommand(doc, ids, O); assert.ok(r.ok, r.msg); nr(vol(doc, r.ids[0]), 1000, 'kutu'); assert.equal(doc.items.size, 1);
  doc.undo(); assert.equal(doc.items.size, ids.length);
  const [c] = doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 1 }, radius: 2, thickness: 3 }]);
  r = await convToSolidCommand(doc, [c], O); assert.ok(r.ok, r.msg); nr(vol(doc, r.ids[0]), 12 * Math.PI, 'silindir'); nr(solidInfo(doc.items.get(r.ids[0]).e).centroid[2], 2.5, 'merkez');
  assert.equal((await convToSolidCommand(doc, [], O)).ok, false);
});
