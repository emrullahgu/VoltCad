// Katı çekirdeği (kernel3d) inceleme düzeltmeleri: eş düzlemli bölge birleştirme (zincirleme boolean'da üçgen sayısı
// patlaması) ve KATIEXTRUDE iki nokta yüksekliğinin işareti.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, cylinder, meshVolume, meshArea, checkClosed, triCount, concatMeshes } from '../src/kernel3d/mesh.js';
import { csgBoolean, mergeCoplanar } from '../src/kernel3d/csg.js';
import { runOp } from '../src/kernel3d/manifold-backend.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/region.js';
import { extrudeHeightFromPoints } from '../src/ext/solid3d.js';
import { budget } from './_env.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≠ ${b} (±${tol})`);
// 32 kenarlı silindirin kesit alanı (düzgün çokgen): n/2 · r² · sin(2π/n)
const polyArea = (r, n) => n / 2 * r * r * Math.sin(2 * Math.PI / n);

test('zincirleme delme: plakaya tek tek delik açmada üçgen sayısı delik başına sabit artar, hacim doğru, su geçirmez', async () => {
  let acc = box(0, 0, 0, 10, 10, 1);
  const counts = [];
  const t0 = Date.now();
  for (let i = 0; i < 8; i++) {
    const r = await runOp('boolean', { kind: 'subtract', engine: 'js', meshes: [acc, cylinder(0.5 + i * 1.1, 5, -1, 0.2, 3, 32)] });
    acc = r.mesh;
    assert.ok(r.closed, `delik ${i + 1}: su geçirmez`);
    near(r.volume, 100 - (i + 1) * polyArea(0.2, 32), 1e-9, `delik ${i + 1} hacmi`);
    counts.push(triCount(acc));
  }
  // birleştirme öncesi: 444, 2406, 5970, … 54432 (katlanarak). Şimdi doğrusal: her delik aynı sayıda üçgen ekler.
  const steps = counts.slice(1).map((c, k) => c - counts[k]);
  assert.ok(steps.every((s) => s === steps[0]), 'adım başına artış sabit: ' + counts.join(','));
  assert.ok(counts[7] < 1500, 'sekiz delikte üçgen sayısı makul: ' + counts[7]);
  assert.ok(Date.now() - t0 < budget(20000), 'süre makul');
});

test('zincirleme delme: sık aralıklı 20 delik makul sürede biter', async () => {
  let acc = box(0, 0, 0, 10, 10, 1);
  for (let i = 0; i < 20; i++) acc = (await runOp('boolean', { kind: 'subtract', engine: 'js', meshes: [acc, cylinder(0.5 + i * 0.45, 5, -1, 0.2, 3, 32)] })).mesh;
  assert.ok(checkClosed(acc).closed);
  near(meshVolume(acc), 100 - 20 * polyArea(0.2, 32), 1e-8);
  assert.ok(triCount(acc) < 3500, 'üçgen: ' + triCount(acc));
});

test('çok işlenenli boolean ve birleştirmesiz kip: aynı hacim, birleştirmeli sonuç daha az üçgen', () => {
  const plate = box(0, 0, 0, 10, 10, 1);
  const cut = [0, 1, 2, 3].map((i) => cylinder(1.5 + i * 2, 5, -1, 0.3, 3, 24));
  const a = csgBoolean('subtract', [plate, ...cut]);
  const b = csgBoolean('subtract', [plate, ...cut], { merge: false });
  assert.ok(a.closed && b.closed);
  near(meshVolume(a.mesh), meshVolume(b.mesh), 1e-9);
  near(meshVolume(a.mesh), 100 - 4 * polyArea(0.3, 24), 1e-9);
  near(meshArea(a.mesh), meshArea(b.mesh), 1e-9);
  assert.ok(triCount(a.mesh) < triCount(b.mesh), `${triCount(a.mesh)} < ${triCount(b.mesh)}`);
  // birleşim + kesişim: kapsama-dışlama korunur
  const A = box(0, 0, 0, 2, 2, 2), B = box(1, 1, 1, 3, 3, 3);
  const u = csgBoolean('union', [A, B]), x = csgBoolean('intersect', [A, B]);
  near(meshVolume(u.mesh) + meshVolume(x.mesh), 16, 1e-9);
  assert.ok(u.closed && x.closed);
  assert.ok(triCount(u.mesh) <= 3 * 12, 'L birleşim az üçgen: ' + triCount(u.mesh));
});

test('mergeCoplanar: kapalı olmayan ağ olduğu gibi döner; parçalı kutu yüzleri 12 üçgene iner', () => {
  const open = box(0, 0, 0, 1, 1, 1);
  const half = { pos: open.pos, tri: open.tri.slice(0, open.tri.length - 3) };
  assert.equal(mergeCoplanar(half, 1e-9), half);
  // yüzleri BSP'nin böldüğü bir kutu: iki yarı kutunun birleşimi
  const u = csgBoolean('union', [box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1)], { merge: false });
  const m = mergeCoplanar(u.mesh, 1e-9);
  assert.ok(checkClosed(m).closed);
  near(meshVolume(m), 2, 1e-12);
  assert.equal(triCount(m), 12);
  // iki ayrık katı: her biri ayrı ele alınır
  const two = concatMeshes([box(0, 0, 0, 1, 1, 1), box(5, 0, 0, 6, 1, 1)]);
  const t = mergeCoplanar(two, 1e-9);
  assert.ok(checkClosed(t).closed);
  near(meshVolume(t), 2, 1e-12);
});

test('512 kenarlı silindir birleşimi + çıkarma: üçgen sayısı ölçülü', async () => {
  const a = cylinder(0, 0, 0, 1, 2, 512), b = cylinder(0.5, 0, 0, 1, 2, 512), c = cylinder(0, 0.5, -1, 0.5, 4, 512);
  const u = await runOp('boolean', { kind: 'union', engine: 'js', meshes: [a, b] });
  const s = await runOp('boolean', { kind: 'subtract', engine: 'js', meshes: [u.mesh, c] });
  assert.ok(s.closed);
  assert.ok(triCount(s.mesh) < 8000, 'üçgen: ' + triCount(s.mesh)); // birleştirme öncesi 38 000+
});

test('KATIEXTRUDE iki nokta yüksekliği: Z farkının işareti; plan görünüşünde aşağıdaki nokta negatif', () => {
  assert.equal(extrudeHeightFromPoints([0, 0, 0], [0, 0, -5]), -5);
  assert.equal(extrudeHeightFromPoints([0, 0, 0], [0, 0, 5]), 5);
  assert.equal(extrudeHeightFromPoints([1, 1], [1, 4]), 3);
  assert.equal(extrudeHeightFromPoints([1, 1], [1, -2]), -3);
  assert.equal(extrudeHeightFromPoints([0, 0], [3, 4]), 5);
  assert.equal(extrudeHeightFromPoints([0, 0], [-3, 0]), 3, 'yatay: yukarı');
  // Z farkı varsa Y'den önce gelir
  assert.equal(extrudeHeightFromPoints([0, 0, 2], [0, -3, 6]), 5);
});
