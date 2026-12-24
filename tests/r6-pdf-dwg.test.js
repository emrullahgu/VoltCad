// r6: DWG'deki PDF altlığı: PDFUNDERLAY okuma (LibreDWG belleğinden), R2000 kaydında çerçeve + XDATA ve geri kurma.
// Okuma örneği LibreDWG çatalıyla üretilen DWG'dir; AutoCAD'in yazdığı gerçek bir dosyayla denenmedi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { underlayDxf } from './pdf-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { forkWrite, writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { snapshotDoc } from '../src/dwg/inplace/plan.js';
import { makePdfUnderlay, fitPage, isPdfUnderlay, sourceDefs } from '../src/raster/pdfunder.js';
import { restoreFrame } from '../src/raster/pdfdwg.js';
import { clipPatch, cornerRing, visibleRegion } from '../src/raster/image.js';
import { transformEntity } from '../src/document.js';

const factory = (await import('../public/wasm/libredwg-write.mjs')).default;
const newFork = () => factory({ locateFile: () => new URL('../public/wasm/libredwg-write.wasm', import.meta.url).href, print() {}, printErr() {} });
const unders = (d) => [...d.items.values()].map((i) => i.e).filter(isPdfUnderlay);
const near = (a, b, tol = 1e-6) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${i}: ${v} ≠ ${b[i]}`)); };

test('DWG okuma: yol, sayfa, tanım adı, yer, ölçek, dönme, kırpma, ayarlar', async () => {
  const f = await newFork(), d = X.open(X.quiet(() => forkWrite(f, underlayDxf({ ver: 'AC1015' }), { keep: ['PDFUNDERLAY'] })).bytes, 'a.dwg'), us = unders(d);
  assert.equal(us.length, 2);
  const [a, b] = us;
  assert.deepEqual([a._idef.key, a._idef.path, a._idef.page], ['plan - 1', '.\\pdf\\plan.pdf', '1']);
  assert.deepEqual([b._idef.key, b._idef.page, b.contrast, b.fade, b._und.mono, b._und.bg, b.clipping], ['plan - 2', '2', 80, 25, 1, 1, 1]);
  near([a.position.x, a.position.y, a.uPixel.x * 72], [10, 20, 25.4]);
  near([b.uPixel.x, b.uPixel.y * 72], [0, 2540]);
  assert.deepEqual(sourceDefs(d).map((q) => q.key).sort(), ['eski - 1', 'plan - 1', 'plan - 2'], 'kullanılmayan tanım da bilinir');
  // sayfa boyu sonradan öğrenilince yerinde kayıt imzası değişmez; gerçek değişiklikte değişir
  const sig = () => { const s = snapshotDoc(d, {}); return JSON.stringify([...s.ents]) + s.rest; }, s0 = sig();
  assert.ok(fitPage(a, 595, 842)); assert.ok(fitPage(b, 841.89, 1190.55)); assert.equal(sig(), s0);
  b.fade = 10; assert.notEqual(sig(), s0);
  // DXF'e çevrilince gerçek PDFUNDERLAY olur
  const e = X.open(writeDxf2004(d)), u = unders(e);
  assert.equal(u.length, 2); assert.equal(u[1]._idef.path, '.\\pdf\\plan.pdf'); assert.equal(u[1]._idef.page, '2');
});

const sample = () => {
  const d = new CadDocument();
  const a = makePdfUnderlay({ path: 'C:\\İş\\PROJE~1\\kat planı %50.pdf', key: 'kat - 3', page: 3, wpt: 842, hpt: 595, x: 1000, y: -50, scale: 2540, rotation: 0.3, props: { layer: '0', colorIndex: 1 }, mono: 1, bg: 0, lay: ['-Mobilya Şeması'] });
  a.fade = 40;
  const b = { ...structuredClone(a), position: { x: 0, y: 0, z: 7 } };
  Object.assign(b, clipPatch(b, [[100, 100], [9000, 200], [5000, 7000], [300, 4000]]));
  d.addEntities('x', [a, b]);
  d.blocks.set('ANTET', { name: 'ANTET', basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(b)] });
  d.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'ANTET', insertionPoint: { x: 5, y: 5, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  return { d, a, b };
};
for (const [name, opt] of [['yerleşik R2000', async () => ({})], ['LibreDWG çatalı', async () => ({ fork: await newFork() })]]) {
  test(`R2000 DWG gidiş-dönüş (${name}): altlık bütün ayarlarıyla geri kurulur`, async () => {
    const { d, a, b } = sample(), o = await opt();
    const w = X.quiet(() => writeDwgFromDxf(X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS)), { lib: X.lib, ...o }));
    assert.ok(w.check.ok, JSON.stringify(w.check.errors));
    const r = X.open(w.bytes, 'a.dwg'), us = unders(r);
    assert.equal(us.length, 2);
    for (const [i, q] of [a, b].entries()) {
      const g = us[i];
      assert.deepEqual(g._idef.path, q._idef.path); assert.deepEqual([g._idef.key, g._idef.page], ['kat - 3', '3']);
      assert.deepEqual([g.position, g.uPixel, g.vPixel, g.imageSize, g._und, g.fade, g.contrast, g.clipping, g.clippingBoundaryPath], [q.position, q.uPixel, q.vPixel, q.imageSize, q._und, q.fade, q.contrast, q.clipping, q.clippingBoundaryPath]);
      assert.equal(g.colorIndex, 1); assert.equal(g._pass?.xd, undefined); assert.equal(g.vertices, undefined);
    }
    assert.ok(isPdfUnderlay(r.blocks.get('ANTET').entities[0]));
  });
}
test('çerçevesi başka programda taşınan / döndürülen altlık yeni yerine oturur; bozulan çerçeve çizgi kalır', () => {
  const { d, b } = sample(), txt = X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS));
  const pl = () => { const q = new CadDocument(); q.addEntities('x', []); const m = X.parse(txt); const e = m.entities.filter((x) => x.type === 'LWPOLYLINE')[1]; e._pass = { xd: m.pass.ents[e.handle].xd }; return e; };
  const e = pl(), M = [0, 2, -2, 0, 500, 600]; // 90° + 2 kat + öteleme
  transformEntity(e, M);
  assert.ok(restoreFrame(e));
  const want = structuredClone(b); transformEntity(want, M);
  near(cornerRing(e), cornerRing(want), 1e-3); near(visibleRegion(e).clip[0], visibleRegion(want).clip[0], 1e-3);
  const cut = pl(); cut.vertices.pop(); assert.equal(restoreFrame(cut), false); assert.equal(cut.type, 'LWPOLYLINE');
  const bent = pl(); bent.vertices[3].x += 50; assert.equal(restoreFrame(bent), false);
});
