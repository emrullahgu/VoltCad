// Eğri kenarlı profillerin kesin kütle özellikleri (src/kernel3d/profprops.js): bilinen formüller ve ince ağla karşılaştırma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrudeSolid, revolveSolid, createKernel } from '../src/kernel3d/api.js';
import { extrudeProps, revolveProps } from '../src/kernel3d/profprops.js';
import { meshMass, meshArea, meshBBox } from '../src/kernel3d/mesh.js';

const kernel = createKernel({ worker: null });
const pl = (v, z = 0, x = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, elevation: z, vertices: v.map(([a, b, c = 0]) => ({ x: a, y: b, bulge: c })), ...x });
const slot = (z = 0, x) => pl([[0, 0], [10, 0, 1], [10, 4], [0, 4, 1]], z, x); // yuvarlak uçlu kanal
const ell = { type: 'ELLIPSE', layer: '0', center: { x: 20, y: 3, z: 1 }, majorAxisEndPoint: { x: 3, y: 4, z: 0 }, axisRatio: 0.4, startAngle: 0, endAngle: 2 * Math.PI };
const region = { type: 'REGION', layer: '0', elevation: 2, loops: [[[0, 0], [10, 0, 1], [10, 4], [0, 4, 1]], [[4, 2, 1], [6, 2, 1]]].map((l) => l.map(([x, y, b = 0]) => ({ x, y, b }))) };
const nr = (a, b, m, e = 1e-12) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m}: ${a} ≈ ${b}`);

test('ekstrüzyon: kanal, elips, delikli bölge — kesin hacim, alan, ağırlık merkezi, kutu', () => {
  let p = extrudeProps(slot(5), 3); const A = 40 + 4 * Math.PI, P = 20 + 4 * Math.PI;
  nr(p.volume, 3 * A, 'kanal hacmi'); nr(p.area, 2 * A + 3 * P, 'kanal alanı');
  [5, 2, 6.5].forEach((v, i) => nr(p.centroid[i], v, 'merkez')); [-2, 0, 5, 12, 4, 8].forEach((v, i) => nr(p.bbox[i], v, 'kutu'));
  p = extrudeProps(ell, -2); nr(p.volume, 2 * Math.PI * 5 * 2, 'elips'); nr(p.centroid[2], 0, 'aşağı');
  nr(p.inertia[8], (p.volume * (25 + 4)) / 4, 'elips Izz');
  const hx = Math.hypot(3, 4 * 0.4); nr(p.bbox[3], 20 + hx, 'elips kutusu');
  p = extrudeProps(region, 1); nr(p.volume, A - Math.PI, 'bölge'); nr(p.area, 2 * (A - Math.PI) + P + 2 * Math.PI, 'bölge alanı');
  p = extrudeProps(slot(1, { extrusionDirection: { x: 0, y: 0, z: -1 } }), 2); nr(p.centroid[0], -5, 'OCS aynası'); nr(p.centroid[2], 0, 'OCS yüksekliği');
  assert.equal(extrudeProps(pl([[0, 0], [1, 0], [1, 1]]), 1), null);
});

test('döndürme: Pappus, kısmi açı, UTM', () => {
  const c = { type: 'CIRCLE', layer: '0', center: { x: 5, y: 0, z: 0 }, radius: 1 };
  let p = revolveProps(c, [0, 0], [0, 1], 2 * Math.PI);
  nr(p.volume, 10 * Math.PI ** 2, 'simit'); nr(p.area, 20 * Math.PI ** 2, 'simit alanı'); [0, 0, 0].forEach((v, i) => nr(p.centroid[i], v, 'merkez'));
  nr(p.inertia[4], p.volume * (25 + 3 / 4), 'simit eksen ataleti');
  p = revolveProps(pl([[0, 0], [2, 0], [2, 3], [0, 3]]), [0, 0], [0, 1], Math.PI); // yarım silindir, sağ el: +X → −Z
  nr(p.volume, 6 * Math.PI, 'yarım silindir'); nr(p.area, 6 * Math.PI + 4 * Math.PI + 12, 'alan'); nr(p.centroid[2], -(4 * 2) / (3 * Math.PI), 'yarım daire merkezi');
  assert.equal(revolveProps(c, [5, 0], [5, 1], 1), null, 'eksen profili kesiyor');
});

test('ince ağ kesin değerlere yakınsar (atalet dahil), değerler sonuçla döner', async () => {
  const cmp = (r, m, e = 2e-3) => {
    const x = r.exact, k = meshMass(r.mesh);
    assert.ok(x, m + ' kesin değer yok');
    nr(k.volume, x.volume, m + ' hacim', e); nr(meshArea(r.mesh), x.area, m + ' alan', e);
    x.centroid.forEach((v, i) => nr(k.centroid[i], v, m + ' merkez', e));
    const s = Math.max(...x.inertia.map(Math.abs)); x.inertia.forEach((v, i) => assert.ok(Math.abs(k.inertia[i] - v) <= e * 2 * s, `${m} atalet ${i}: ${k.inertia[i]} ≈ ${v}`));
    if (x.bbox) meshBBox(r.mesh).forEach((v, i) => nr(v, x.bbox[i], m + ' kutu', e));
  };
  const o = { segments: 256, kernel };
  for (const [n, e] of Object.entries({ kanal: slot(5), elips: ell, bölge: region })) {
    cmp(await extrudeSolid(e, 3, o), n);
    for (const a of [360, 100, -70]) cmp(await revolveSolid(e, [-20, -20], [40, -21], (a * Math.PI) / 180, o), `${n} döndürme ${a}`);
  }
});
