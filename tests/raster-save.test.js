// Ü2.4: IMAGE / IMAGEDEF okuma, dönüşüm, kaydetme ve yeniden açma — kaynak yaması, tam DXF yazımı, iki DWG yazıcısı, .vcad.
// Örnek çizim sentetiktir (tests/raster-fixture.js: AutoCAD R2010 DXF düzeni); gerçek AutoCAD'de açılarak denenmedi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { saveReport, openReport } from '../src/lossreport.js';
import { cornerRing, visibleRegion, makeImage, clipPatch, rasterDefs } from '../src/raster/image.js';
import { setDefPath, detachDef } from '../src/raster/edit.js';
import { rotate, scale, translate, mul } from '../src/geometry.js';
import '../src/ext/geomtools.js';

const forkFactory = (await import('../public/wasm/libredwg-write.mjs')).default;
const fork = await forkFactory({ locateFile: () => new URL('../public/wasm/libredwg-write.wasm', import.meta.url).href, print() {}, printErr() {} });
const byH = (d, h) => X.imagesOf(d).find((e) => e.handle === h);
const idOf = (d, h) => [...d.items].find(([, it]) => it.e.handle === h)[0];
const near = (a, b, tol = 1e-6) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${i}: ${v} ≠ ${b[i]}`)); };
const rings = (e) => visibleRegion(e).clip.map((r) => [...r]);
const dwgWriters = [['yerleşik R2000', {}], ['LibreDWG çatalı', { fork }]];
const toDwg = (d, o) => { const w = X.quiet(() => writeDwgFromDxf(X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS)), { lib: X.lib, ...o })); assert.ok(w.check.ok, JSON.stringify(w.check.errors)); return X.open(w.bytes, 'a.dwg'); };
const paths = [['yama', (d) => X.open(writeDxf2004(d))], ['tam yazım', (d) => X.open(writeDxf2004(d, { patch: false }))], ...dwgWriters.map(([n, o]) => [`DWG ${n}`, (d) => toDwg(d, o)])];

test('okuma: yol, piksel, U/V, kırpma (dikdörtgen, ters çokgen), ayarlar, çerçeve, kullanılmayan tanım', () => {
  const d = X.open(X.rasterDxf()), a = byH(d, 'C10'), b = byH(d, 'C11');
  assert.equal(a._idef.path, X.PATH1D); assert.deepEqual([a._idef.w, a._idef.h], [200, 100]);
  assert.deepEqual([a.brightness, a.contrast, a.fade, a.flags], [60, 45, 10, 7]);
  assert.deepEqual(a.clippingBoundaryPath, [{ x: 19.5, y: 9.5 }, { x: 119.5, y: 59.5 }]);
  near(rings(a)[0], [20, 65, 70, 65, 70, 40, 20, 40].map((v) => v)); // 20 + 0.5·(20, 100−10) …
  assert.equal(b.clipMode, 1); assert.equal(rings(b).length, 2);
  assert.equal(d.blocks.get('LOGO').entities.find((e) => e.type === 'IMAGE')._idef.path, X.PATH2);
  assert.equal(d._raster.vars.frame, 1); assert.deepEqual(d._raster.unused.map((u) => u.path), ['eski.tif']);
});
test('yama yolu: dokunulmamış çizim bayt bayt aynı', () => {
  const s = X.rasterDxf(), d = X.open(s);
  assert.equal(writeDxf2004(d), s); assert.equal(lastPatchReport.mode, 'patch');
});
for (const [name, save] of paths) {
  test(`${name}: taşı / döndür / ölçekle / aynala / kopyala — köşeler ve kırpma aynı yerde`, () => {
    const d = X.open(X.rasterDxf());
    const m = mul(translate(7, -3), mul(rotate(0.4), scale(1.5, 1.5)));
    d.transformIds('dönüşüm', [idOf(d, 'C10')], m);
    d.transformIds('ayna', [idOf(d, 'C11')], [-1, 0, 0, 1, 300, 0]);
    const [cp] = d.transformIds('kopya', [idOf(d, 'C10')], translate(1000, 0), true);
    const want = [byH(d, 'C10'), byH(d, 'C11'), d.items.get(cp).e].map((e) => ({ c: cornerRing(e), r: visibleRegion(e).frame.map((x) => [...x]) }));
    const q = X.imagesOf(save(d));
    assert.equal(q.length, 3);
    for (const w of want) {
      const e = q.find((x) => cornerRing(x).every((v, i) => Math.abs(v - w.c[i]) < 1e-6));
      assert.ok(e, 'köşeler'); assert.equal(e._idef.path, X.PATH1D); assert.deepEqual([e.brightness, e.contrast, e.fade], [60, 45, 10]);
      if (w.r.length === 1) near(visibleRegion(e).frame[0], w.r[0]);
    }
  });
  test(`${name}: yol değişikliği (geri alınabilir), silme, yeni resim, ayırma`, () => {
    const d = X.open(X.rasterDxf());
    const def = rasterDefs(d).find((x) => x.path === X.PATH1D);
    assert.equal(setDefPath(d, d, def, 'D:\\yeni\\plan ğ.tif', 'yol'), 2);
    d.undo(); assert.equal(byH(d, 'C10')._idef.path, X.PATH1D); d.redo();
    const logo = rasterDefs(d).find((x) => x.path === X.PATH2);
    assert.equal(setDefPath(d, d, logo, 'logo2.jpg', 'yol'), 1);
    d.undo(); assert.equal(d.blocks.get('LOGO').entities.find((e) => e.type === 'IMAGE')._idef.path, X.PATH2); d.redo();
    d.deleteIds('sil', [idOf(d, 'C11')]);
    const e = makeImage({ path: 'ek\\yeni.png', key: 'yeni', w: 640, h: 480, x: 5, y: 6, width: 64, rotation: 0.3, props: { layer: '0', colorIndex: 256 } });
    Object.assign(e, clipPatch(e, [[10, 12], [40, 14], [30, 40]]));
    d.addEntities('ekle', [e]);
    const q = save(d), im = X.imagesOf(q);
    assert.deepEqual(im.map((x) => x._idef.path).sort(), ['D:\\yeni\\plan ğ.tif', 'ek\\yeni.png']);
    const n = im.find((x) => x._idef.key.toLowerCase() === 'yeni');
    near(rings(n)[0], [10, 12, 40, 14, 30, 40]); assert.deepEqual([n._idef.w, n._idef.h], [640, 480]);
    assert.equal(q.blocks.get('LOGO').entities.find((x) => x.type === 'IMAGE')._idef.path, 'logo2.jpg');
    // ayır: örnekler ve tanım gider
    const def2 = rasterDefs(d).find((x) => /plan/.test(x.path));
    assert.equal(detachDef(d, d, def2, 'ayır'), 1);
    const q2 = save(d);
    assert.deepEqual(X.imagesOf(q2).map((x) => x._idef.path), ['ek\\yeni.png']);
    assert.ok(![...(q2._raster?.unused || [])].some((u) => /plan/.test(u.path)));
    d.undo(); assert.equal(X.imagesOf(save(d)).length, 2);
  });
}
test('yama yolu: ters kırpma (290) korunur; tek tanım, sözlük ve reaktör bağları tutarlı', () => {
  const d = X.open(X.rasterDxf());
  d.transformIds('taşı', [idOf(d, 'C11')], translate(1, 1));
  d.transformIds('kopya', [idOf(d, 'C10')], translate(5, 5), true);
  const out = writeDxf2004(d); assert.equal(lastPatchReport.mode, 'patch');
  const R = X.recsOf(out), H = new Map(R.filter((r) => r.h).map((r) => [r.h, r]));
  assert.equal(X.val(H.get('C11'), 290), '1');
  const hs = R.filter((r) => r.h).map((r) => r.h); assert.equal(new Set(hs).size, hs.length, 'yinelenen tutamaç');
  assert.equal(R.filter((r) => r.type === 'IMAGEDEF').length, 3);
  for (const r of R.filter((x) => x.type === 'IMAGE')) {
    const def = H.get(X.val(r, 340)), rc = H.get(X.val(r, 360));
    assert.equal(def?.type, 'IMAGEDEF'); assert.equal(rc?.type, 'IMAGEDEF_REACTOR');
    assert.equal(rc.P.filter((p) => p[0] === 330).at(-1)[1], r.h);
    assert.ok(def.P.some((p) => p[0] === 330 && p[1] === rc.h), 'IMAGEDEF reaktör listesi');
  }
});
test('tam yazım: tek ACAD_IMAGE_DICT, yinelenen tutamaç yok, bütün başvurular çözülür', () => {
  for (const o of [{ patch: false }, DWG_DXF_OPTS]) {
    const R = X.recsOf(X.quiet(() => writeDxf2004(X.open(X.rasterDxf()), o))), hs = R.filter((r) => r.h && r.type !== 'DIMSTYLE').map((r) => r.h), H = new Map(R.filter((r) => r.h).map((r) => [r.h, r]));
    assert.equal(new Set(hs).size, hs.length);
    for (const k of ['ACAD_IMAGE_DICT', 'ACAD_IMAGE_VARS']) assert.equal(R.flatMap((r) => r.P).filter((p) => p[0] === 3 && p[1] === k).length, 1, k);
    for (const r of R.filter((x) => /^(IMAGE|IMAGEDEF|IMAGEDEF_REACTOR|RASTERVARIABLES)$/.test(x.type))) for (const [c, v] of r.P) if ([330, 340, 360].includes(c)) assert.ok(H.has(v), `${r.type} ${c} ${v}`);
  }
});
test('çizim sırası: resmin altındaki ve üstündeki nesneler yerinde kalır', () => {
  for (const [, save] of paths) {
    const d = X.open(X.rasterDxf());
    d.addEntities('üst', [{ type: 'LINE', layer: '0', colorIndex: 1, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 9, z: 0 } }]);
    const kinds = (D) => D.order.map((id) => D.items.get(id)).map((i) => i.e.type);
    assert.deepEqual(kinds(save(d)), kinds(d));
  }
});
test('.vcad: tanım, kırpma, RASTERVARIABLES ve kullanılmayan tanımlar korunur', () => {
  const d = X.open(X.rasterDxf()), q = new CadDocument();
  X.quiet(() => q.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'a.vcad'));
  assert.deepEqual(X.imagesOf(q).map((e) => e._idef.path), [X.PATH1D, X.PATH1D]);
  assert.equal(q._raster.unused.length, 1);
  assert.deepEqual(X.imagesOf(X.open(writeDxf2004(q, { patch: false }))).length, 2);
});
test('kayıp raporu: resim korunur; ters kırpma R2004/R2000 için dönüşen, tanımsız resim çerçeve', () => {
  const d = X.open(X.rasterDxf());
  const n = (o) => (o instanceof Map ? o.get('IMAGE') : Array.isArray(o) ? o.find((x) => x.type === 'IMAGE')?.count : o?.IMAGE) || 0;
  const r = saveReport(d);
  assert.ok(n(r.kept) >= 1, JSON.stringify(r.kept)); assert.equal(n(r.converted), 1);
  assert.ok(!JSON.stringify(openReport(d)).includes('"IMAGE"'));
});
test('tanımı olmayan IMAGE: geometri kaybolmaz (çerçeve olarak yazılır)', () => {
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'IMAGE', layer: '0', position: { x: 0, y: 0, z: 0 }, uPixel: { x: 1, y: 0, z: 0 }, vPixel: { x: 0, y: 1, z: 0 }, imageSize: { x: 10, y: 5 } }]);
  const q = X.open(writeDxf2004(d, { patch: false }));
  assert.ok([...q.items.values()].some((i) => /POLYLINE/.test(i.e.type)));
});
test('bozuk değerler: dev boyut, NaN, 2 milyar köşe bildirimi — açılır, asılmaz', () => {
  const s = X.rasterDxf();
  for (const f of [(p) => p.replace(/(\r\n 13\r\n)200(\.0)?/, '$11e308'), (p) => p.replace(/(\r\n 91\r\n\s*)2/, '$12000000000'), (p) => p.replace(/(\r\n 11\r\n)0\.5/, '$1nan'), (p) => p.replace(/(\r\n340\r\n)D10/, '$1FFFFFF')]) {
    const t0 = Date.now(), d = X.open(f(s));
    assert.ok(Date.now() - t0 < 10000);
    const o = X.quiet(() => writeDxf2004(d)); assert.ok(o.length > 1000); X.open(o);
    X.quiet(() => writeDxf2004(d, { patch: false }));
  }
});
