// r6: PDF altlığı (PDFUNDERLAY): DXF okuma/yazma, sayfa çizimi, katman, kırpma, yakınlaştırma parçaları, çıktı. DOM / Electron yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { makePdf, underlayDxf } from './pdf-fixture.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { contentHash } from '../src/dxfident.js';
import { makePdfUnderlay, freePdfKey, fitPage, hasClip, underKey, isPdfUnderlay } from '../src/raster/pdfunder.js';
import { clipPatch, cornerRing, adjustPixels, needsAdjust, adjustOf } from '../src/raster/image.js';
import { createImageLoader, imageList, resolveRasterPdf, rebuildImages } from '../src/raster/store.js';
import { rasterState } from '../src/raster/state.js';
import { setDefPath, detachDef } from '../src/raster/edit.js';
import * as R from '../src/raster/pdfrender.js';
import { saveReport, openReport } from '../src/lossreport.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const cv = await import('@napi-rs/canvas').catch(() => null), skip = cv ? false : '@napi-rs/canvas yok';
Object.assign(R.env, { lib: async () => pdfjs, canvas: (w, h) => cv.createCanvas(w, h), blob: async (c) => new Blob([await c.encode('png')], { type: 'image/png' }) });

const unders = (d) => [...d.items.values()].filter((i) => i.e.type === 'PDFUNDERLAY');
const near = (a, b, m, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${m ?? ''} ${a} ≠ ${b}`);
const U = (t) => X.recsOf(t).filter((r) => r.type === 'PDFUNDERLAY'), D = (t) => X.recsOf(t).filter((r) => r.type === 'PDFDEFINITION');
const PDF = makePdf({
  pages: [{ w: 200, h: 100, content: '/OC /oc1 BDC 1 0 0 rg 0 0 100 100 re f EMC /OC /oc2 BDC 0 0 1 rg 100 0 50 100 re f EMC' }, { w: 200, h: 100, rotate: 90, content: '0 g 0 0 20 20 re f' }],
  ocgs: [{ name: 'Duvar' }, { name: 'Tesisat' }],
});
const loaderFor = (d, bytes = PDF, seen = []) => createImageLoader({ io: { read: async (q) => { seen.push(q); return bytes ? { path: q.paths[0], bytes } : null; } }, docOf: (b) => (b === d.blocks ? d : null), hostOf: () => 'C:\\p\\a.dxf' });
const load = async (d, bytes) => { const L = loaderFor(d, bytes); L.reset(d); await L.idle(d.blocks); return L; };

test('DXF okuma: PDFUNDERLAY yerel nesne olur; ölçek, dönme, bayraklar, kırpma', () => {
  const d = X.open(underlayDxf({ xd: [[1001, 'BASKA'], [1000, 'veri']] })), [a, b] = unders(d).map((i) => i.e);
  assert.ok(isPdfUnderlay(a) && isPdfUnderlay(b)); assert.ok(!a._pass?.raw);
  assert.deepEqual({ ...a._idef }, { key: 'plan - 1', path: '.\\pdf\\plan.pdf', page: '1', h0: 'D10' });
  near(a.uPixel.x * 72, 25.4); near(a.position.y, 20); assert.equal(a.clipping, 0); assert.equal(a.contrast, 100);
  assert.equal(b._idef.page, '2'); near(b.uPixel.y * 72, 2540); near(b.vPixel.x * 72, -2540); assert.equal(b._und.mono, 1); assert.equal(b._und.bg, 1); assert.equal(b.clipping, 1); assert.equal(b.fade, 25);
  assert.equal(openReport(d).items.PDFUNDERLAY, undefined); assert.equal(saveReport(d).kept.PDFUNDERLAY, 2); assert.equal(saveReport(d, { dwg: true }).converted.PDFUNDERLAY, 2);
});
test('yorumlanamayan altlık (eğik düzlem, tanımsız) ham kalır ve aynen yazılır', () => {
  const g = [[10, 0], [20, 0], [30, 0], [41, 1], [42, 1], [43, 1], [50, 0], [210, 0], [220, 1], [230, 0], [280, 2], [281, 100], [282, 0]];
  const d = X.open(underlayDxf({ body: g })), e = unders(d)[0].e;
  assert.ok(e._pass?.raw); const o = writeDxf2004(d, { patch: false });
  assert.equal(U(o).length, 2); const w = U(o).find((r) => X.val(r, 220) === '1'); assert.ok(w); for (const u of U(o)) assert.ok(D(o).some((r) => r.h === X.val(u, 340)), 'tanım işaretçisi boşta değil'); assert.equal(D(o).length, 3);
  assert.equal(new Set(X.recsOf(o).map((r) => r.h).filter(Boolean)).size, X.recsOf(o).filter((r) => r.h).length);
});
test('DXF yazma: değişmeyen aynen, değişen yerinde; tanım, sözlük, sınıf ve tutamaçlar tutarlı; tekrar açılır', () => {
  for (const patch of [undefined, false]) {
    const d = X.open(underlayDxf()), [a, b] = unders(d);
    d.modifyIds('taşı', [a.e.handle ? a.id : a.id], (e) => { e.position = { ...e.position, x: 77 }; e.fade = 40; e._und = { ...e._und, mono: 1, off: ['Çizgi 1'] }; });
    const o = writeDxf2004(d, patch === false ? { patch } : {}), us = U(o), ds = D(o);
    assert.equal(us.length, 2, `patch ${patch}`); assert.equal(ds.length, 3);
    const w = us.find((r) => r.h === 'C10'); near(+X.val(w, 10), 77); assert.equal(X.val(w, 282), '40'); assert.equal(+X.val(w, 280) & 4, 4);
    for (const u of us) assert.ok(ds.some((r) => r.h === X.val(u, 340)));
    const hs = X.recsOf(o).filter((r) => r.type !== 'SECTION').map((r) => r.h).filter(Boolean); assert.equal(new Set(hs).size, hs.length);
    const seed = parseInt(X.pairsOf(o)[X.pairsOf(o).findIndex((p) => p[1] === '$HANDSEED') + 1][1], 16); assert.ok(hs.every((h) => parseInt(h, 16) < seed));
    assert.equal(X.recsOf(o).filter((r) => r.type === 'CLASS' && X.val(r, 1) === 'PDFUNDERLAY').length, 1);
    const q = X.open(o), r = unders(q).map((i) => i.e); assert.equal(r.length, 2); near(r[0].position.x, 77); assert.deepEqual(r[0]._und.off, ['Çizgi 1']);
    near(r[1].clippingBoundaryPath[0].x, b.e.clippingBoundaryPath[0].x); assert.equal(r[1]._und.mono, 1);
  }
});
test('yeni altlık: tam yazım ve AutoCAD kaynağına yama; çok sayfa ayrı tanım; aynı ad başka dosya çakışmaz', () => {
  const add = (d, path, page) => { const e = makePdfUnderlay({ path, page, key: freePdfKey(d, path, page), wpt: 200, hpt: 100, x: 5, y: 6, scale: 100, rotation: Math.PI / 6 }); d.addEntities('e', [e]); return e; };
  const d0 = X.open(X.rasterDxf()); add(d0, 'plan.pdf', 1); add(d0, 'plan.pdf', 2); add(d0, 'plan.pdf', 2); add(d0, 'C:\\x\\plan.pdf', 1);
  for (const o of [writeDxf2004(d0), writeDxf2004(d0, { patch: false })]) {
    assert.equal(U(o).length, 4); assert.equal(D(o).length, 3); near(+X.val(U(o)[0], 50), 30); near(+X.val(U(o)[0], 41), 100);
    const q = unders(X.open(o)).map((i) => i.e._idef.key); assert.deepEqual(q, ['plan - 1', 'plan - 2', 'plan - 2', 'plan - 1_2']);
  }
  const d1 = X.open(underlayDxf()); const n = add(d1, 'D:\\plan.pdf', 1); assert.equal(n._idef.key, 'plan - 1_2');
  for (const o of [writeDxf2004(d1), writeDxf2004(d1, { patch: false })]) { assert.equal(D(o).length, 4); const m = unders(X.open(o)).map((i) => i.e._idef.path); assert.deepEqual(m, ['.\\pdf\\plan.pdf', '.\\pdf\\plan.pdf', 'D:\\plan.pdf']); }
});
test('yol değiştirme ve ayırma dosyaya yansır; geri alınır', () => {
  const d = X.open(underlayDxf()), rec = { key: 'plan - 1', path: '.\\pdf\\plan.pdf', pdf: true };
  assert.equal(setDefPath(d, d, rec, 'yeni.pdf', 'yol'), 2, 'aynı dosyanın bütün sayfaları');
  for (const o of [writeDxf2004(d), writeDxf2004(d, { patch: false })]) assert.deepEqual(D(o).map((r) => X.val(r, 1)).sort(), ['eski.pdf', 'yeni.pdf', 'yeni.pdf']);
  d.undo(); assert.equal(unders(d)[0].e._idef.path, '.\\pdf\\plan.pdf');
  assert.equal(detachDef(d, d, rec, 'ayır'), 1);
  for (const o of [writeDxf2004(d), writeDxf2004(d, { patch: false })]) { assert.equal(U(o).length, 1); assert.deepEqual(D(o).map((r) => X.val(r, 2)), ['2', '1']); }
});
test('sayfa boyu: kırpma yerinde kalır, içerik özeti değişmez', () => {
  const d = X.open(underlayDxf()), [a, b] = unders(d).map((i) => i.e), h = [contentHash(a), contentHash(b)];
  const w = (e) => { const c = clipPatch(e, [[0, 0], [1, 1]]); return c && e.imageSize.y; };
  assert.ok(w(a)); fitPage(a, 200, 100); fitPage(b, 800, 900);
  assert.deepEqual([contentHash(a), contentHash(b)], h); assert.ok(!hasClip(a)); near(b.clippingBoundaryPath[0].y, 900 - 2 * 72 - 0.5);
  assert.deepEqual(cornerRing(a).map((v) => +v.toFixed(4)), [10, 20, +(10 + 200 / 72 * 25.4).toFixed(4), 20, +(10 + 200 / 72 * 25.4).toFixed(4), +(20 + 100 / 72 * 25.4).toFixed(4), 10, +(20 + 100 / 72 * 25.4).toFixed(4)]);
});
test('çizim: sayfa saydam zeminli görüntü olur; sayfa dönüşü, kapalı katman, bulunamayan ve bozuk dosya', { skip }, async () => {
  const d = X.open(underlayDxf()), hash = contentHash(unders(d)[0].e), L = await load(d), im = unders(d).map((i) => i.prims.find((p) => p.t === 'img'));
  assert.ok(im[0] && im[1]); assert.deepEqual([im[0].W, im[0].H, im[1].W, im[1].H], [200, 100, 100, 200], '/Rotate 90 uygulanır');
  assert.equal(contentHash(unders(d)[0].e), hash); assert.ok(!d.dirty);
  const list = imageList(d); assert.deepEqual(list.map((r) => [r.pdf, r.page, r.pages, r.st]), [[true, 1, 2, 'ok'], [true, 2, 2, 'ok']]);
  const px = async (p) => resolveRasterPdf(p.src, p), at = (g, x, y) => [...g.rgba.slice((Math.floor(y * g.h) * g.w + Math.floor(x * g.w)) * 4, (Math.floor(y * g.h) * g.w + Math.floor(x * g.w)) * 4 + 4)];
  const g = await px(im[0]); assert.deepEqual(at(g, 0.25, 0.5), [255, 0, 0, 255]); assert.deepEqual(at(g, 0.6, 0.5), [0, 0, 255, 255]); assert.equal(at(g, 0.9, 0.5)[3], 0, 'boş yer saydam');
  const g2 = await px(im[1]); assert.equal(at(g2, 0.05, 0.05)[3], 255, 'sol alt kare saat yönünde 90° dönünce sol üste gelir'); assert.equal(at(g2, 0.9, 0.9)[3], 0);
  const id = unders(d)[0].id; d.modifyIds('katman', [id], (e) => { e._und = { ...e._und, off: ['Duvar'] }; }); await L.idle(d.blocks);
  const g3 = await px(d.items.get(id).prims.find((p) => p.t === 'img')); assert.equal(at(g3, 0.25, 0.5)[3], 0); assert.equal(at(g3, 0.6, 0.5)[3], 255);
  await load(d, null); assert.equal(imageList(d)[0].st, 'missing'); assert.ok(unders(d)[0].prims.some((p) => p.ph));
  await load(d, new Uint8Array(2000)); assert.equal(imageList(d)[0].st, 'bad');
  L.dispose(); R.dropPdfs();
});
test('yakınlaştırma: yalnız görünen bölge, sınırlı pikselle keskin çizilir', { skip }, async () => {
  const d = X.open(underlayDxf()), L = await load(d), p = unders(d)[0].prims.find((q) => q.t === 'img');
  assert.equal(R.tileFor(p, [0, 0, 100, 100], 2, () => {}), null, 'taban yeterli');
  const vis = [10, 20, 14, 23], t = await new Promise((res) => { R.tileFor(p, vis, 200, () => res(R.tileFor(p, vis, 200, () => {}))); });
  assert.ok(t.k > R.underRec(p.src).k * 3); assert.ok(t.img.width * t.img.height <= R.TILE_MAX * 1.01); assert.ok(t.box[2] < 20 && t.box[0] === 0);
  assert.deepEqual([...t.img.getContext('2d').getImageData(5, 5, 1, 1).data], [255, 0, 0, 255]);
  assert.ok(R.fitK(2384, 3370, 200 / 72, R.BASE_MAX) ** 2 * 2384 * 3370 <= R.BASE_MAX * 1.001);
  L.forget(d); assert.equal(R.underRec(p.src), null, 'kapanan çizimin kopyaları bırakılır'); L.dispose(); R.dropPdfs();
});
test('renk: tek renk, koyu zemine uydurma, karşıtlık', () => {
  const e = { type: 'PDFUNDERLAY', contrast: 100, fade: 0, _und: { mono: 0, bg: 1 } };
  assert.ok(!needsAdjust(adjustOf(e), false)); assert.ok(needsAdjust(adjustOf(e), true));
  assert.deepEqual([...adjustPixels(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255]), adjustOf(e), true)], [255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
  const m = adjustPixels(new Uint8ClampedArray([255, 0, 0, 255]), adjustOf({ ...e, _und: { mono: 1 } })); assert.equal(m[0], m[1]); assert.equal(m[0], 76);
  assert.ok(needsAdjust(adjustOf({ ...e, contrast: 40 })));
});
test('PDFFRAME: çerçeve resimden ayrı ayarlanır', { skip }, async () => {
  const d = X.open(underlayDxf()), L = await load(d), n = () => unders(d)[0].prims.filter((p) => p.t === 'pl');
  assert.equal(n().length, 1); rasterState(d.blocks).pdfFrame = 0; rebuildImages(d); assert.equal(n().length, 0);
  rasterState(d.blocks).pdfFrame = 2; rebuildImages(d); assert.ok(n()[0].noplot); L.dispose(); R.dropPdfs();
  assert.ok(underKey(unders(d)[0].e) !== underKey(unders(d)[1].e));
});
