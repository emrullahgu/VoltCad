// Ortak BVH inceleme düzeltmeleri (bvhcommon-fix): satır içi istemcide girdi yalıtımı; closestPoint maxDist sınırı dahil.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBVH, closestPoint } from '../src/geom/bvh.js';
import { createBvhClient } from '../src/geom/bvhservice.js';

/** Birim küp [0,1]³: 12 üçgenlik çorba */
function unitCube() {
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return Float64Array.from(f.flatMap((t) => t.flatMap((i) => v[i])));
}

test('satır içi istemci: build sonrası çağıranın tamponu değişse de önbellekteki BVH bozulmaz', async () => {
  const C = createBvhClient({ worker: false });
  assert.equal(C.mode, 'inline');
  const pos = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  await C.build('a', pos);
  pos.fill(100); // çağıran tamponu yeniden kullanır
  const r = await C.raycast('a', Float64Array.from([0.2, 0.2, 1, 0, 0, -1]));
  assert.equal(r.tri[0], 0);
  assert.equal(r.t[0], 1);
  // ışın tamponu da kopyalanır: yanıt gelmeden değiştirilse de sonuç gönderim anındaki ışına göredir
  const rays = Float64Array.from([0.2, 0.2, 1, 0, 0, -1]);
  const p = C.raycast('a', rays);
  rays.fill(0);
  assert.equal((await p).tri[0], 0);
  // load: ana iş parçacığında kurulan BVH'nin dizileri de paylaşılmaz
  const B = buildBVH(Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  await C.load('b', B, { transfer: false });
  B.tris.fill(100);
  assert.equal((await C.raycast('b', Float64Array.from([0.2, 0.2, 1, 0, 0, -1]))).tri[0], 0);
  C.terminate();
});

test('closestPoint: maxDist sınırı dahil (uzaklık = maxDist bulunur, biraz fazlası null)', () => {
  const B = buildBVH(unitCube());
  const free = closestPoint(B, [2, 0.5, 0.5]);
  assert.equal(free.dist, 1);
  const lim = closestPoint(B, [2, 0.5, 0.5], { maxDist: 1 });
  assert.ok(lim, 'uzaklık tam maxDist iken sonuç null olmamalı');
  assert.equal(lim.dist, 1);
  assert.equal(lim.tri, free.tri);
  assert.deepEqual(lim.point, free.point);
  assert.equal(closestPoint(B, [2, 0.5, 0.5], { maxDist: 0.999 }), null);
});
