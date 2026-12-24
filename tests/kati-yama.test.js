// VoltCAD 3B katısı (VSOLID → POLYFACE MESH) kaynak yamasında: aç → düzenle → kaydet döngüsünde çoğalmaz; çok parçalı katının parçaları birlikte silinir / yenilenir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, recsOf } from './raster-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { makeSolidEntity, solidInfo } from '../src/kernel3d/api.js';
import '../src/ext/solid3d.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';

/** n × n hücreli kapalı kutu yüzeyi (üst yüz bölünmüş): 2n² + 4n + 2 üçgen */
function slab(n, x0 = 0) {
  const pos = [], tri = [], at = (i, j) => j * (n + 1) + i;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(x0 + i, j, 5);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) tri.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  const rim = [];
  for (let i = 0; i < n; i++) rim.push(at(i, 0)); for (let j = 0; j < n; j++) rim.push(at(n, j)); for (let i = n; i > 0; i--) rim.push(at(i, n)); for (let j = n; j > 0; j--) rim.push(at(0, j));
  const c = pos.length / 3; pos.push(x0 + n / 2, n / 2, 0);
  rim.forEach((a, k) => tri.push(a, c, rim[(k + 1) % rim.length]));
  return { pos, tri };
}
const solids = (d) => [...d.items.values()].filter((i) => i.e.type === 'VSOLID');
const polys = (t) => recsOf(t).filter((r) => r.type === 'POLYLINE').length;
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x, y: 9, z: 0 } });
const make = (n, k = 1) => { const d = new CadDocument(); d.addEntities('k', [line(0), ...Array.from({ length: k }, (_, i) => makeSolidEntity(slab(n, i * 1000), { layer: '0' }))]); return d; };

for (const version of ['AC1018', 'AC1032']) test(`katı üç düzenle / kaydet / aç turunda tek kalır (${version})`, () => {
  let d = open(writeDxf2004(make(4, 2), { version }));
  const vol = solids(d).map((s) => solidInfo(s.e).volume), uids = solids(d).map((s) => s.e.uid);
  for (let k = 1; k <= 3; k++) {
    d.addEntities('x', [line(k)]);
    const t = writeDxf2004(d, { version });
    assert.equal(lastPatchReport.mode, 'patch'); assert.equal(polys(t), 2);
    d = open(t);
    assert.equal(solids(d).length, 2); assert.deepEqual(solids(d).map((s) => s.e.uid), uids); assert.deepEqual(solids(d).map((s) => solidInfo(s.e).volume), vol);
  }
  const [a, b] = solids(d); d.commit('sil', [{ id: a.id, before: structuredClone(a.e), after: null }]);
  const moved = structuredClone(b.e); moved._xf = [1, 0, 0, 1, 50, 0]; d.commit('taşı', [{ id: b.id, before: structuredClone(b.e), after: moved }]);
  const t = writeDxf2004(d, { version }); assert.equal(polys(t), 1); assert.equal(solids(open(t)).length, 1);
});

test('çok parçalı büyük katı: değişmeyince aynı parçalar kalır; taşınınca ve silinince eski parça artmaz', () => {
  const t0 = writeDxf2004(make(130)); assert.equal(polys(t0), 2, '32 000 yüz sınırını aşan katı iki parçadır');
  const load = () => { const d = open(t0); assert.equal(solids(d).length, 1); return d; };
  const d = load(); d.addEntities('x', [line(3)]); const t1 = writeDxf2004(d); assert.equal(polys(t1), 2); assert.equal(solids(open(t1)).length, 1);
  const m = load(), s = solids(m)[0], e = structuredClone(s.e); e._xf = [1, 0, 0, 1, 500, 0]; m.commit('taşı', [{ id: s.id, before: structuredClone(s.e), after: e }]);
  const t2 = writeDxf2004(m); assert.equal(polys(t2), 2); const back = open(t2); assert.equal(solids(back).length, 1); assert.equal(back.items.size, 2);
  const del = load(), x = solids(del)[0]; del.commit('sil', [{ id: x.id, before: structuredClone(x.e), after: null }]);
  const t3 = writeDxf2004(del); assert.equal(polys(t3), 0); assert.equal(open(t3).items.size, 1);
});
