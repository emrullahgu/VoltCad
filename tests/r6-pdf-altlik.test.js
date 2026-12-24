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
    d.modifyIds('taşı', [a.e.handle ? a.id : a.id], (e) => { e.position = { ...e.position, x: 77 }; e.fade = 40; e._und = { ...e._und, mono: 1, lay: ['-Çizgi 1'] }; });
    const o = writeDxf2004(d, patch === false ? { patch } : {}), us = U(o), ds = D(o);
    assert.equal(us.length, 2, `patch ${patch}`); assert.equal(ds.length, 3);
    const w = us.find((r) => r.h === 'C10'); near(+X.val(w, 10), 77); assert.equal(X.val(w, 282), '40'); assert.equal(+X.val(w, 280) & 4, 4);
    for (const u of us) assert.ok(ds.some((r) => r.h === X.val(u, 340)));
    const hs = X.recsOf(o).filter((r) => r.type !== 'SECTION').map((r) => r.h).filter(Boolean); assert.equal(new Set(hs).size, hs.length);
    const seed = parseInt(X.pairsOf(o)[X.pairsOf(o).findIndex((p) => p[1] === '$HANDSEED') + 1][1], 16); assert.ok(hs.every((h) => parseInt(h, 16) < seed));
    assert.equal(X.recsOf(o).filter((r) => r.type === 'CLASS' && X.val(r, 1) === 'PDFUNDERLAY').length, 1);
    const q = X.open(o), r = unders(q).map((i) => i.e); assert.equal(r.length, 2); near(r[0].position.x, 77); assert.deepEqual(r[0]._und.lay, ['-Çizgi 1']);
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
  const id = unders(d)[0].id; d.modifyIds('katman', [id], (e) => { e._und = { ...e._und, lay: ['-Duvar'] }; }); await L.idle(d.blocks);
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

// ---------------------------------------------------------------- komutlar (src/ext/pdfattach.js)

const fakeEd = (d) => {
  const ed = { doc: d, sel: new Set(), app: { message: () => {} }, prompt: '', done: null, tol: (n) => n, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), setPrompt(s) { ed.prompt = s; if (ed.tool) ed.tool.prompt = s; }, finishTool(m) { ed.done = m ?? true; }, selectionChanged() {} };
  return ed;
};
test('komutlar: çok sayfa yan yana, iki noktayla ölçekleme, katman farkı, içe aktarma ön değerleri, IMAGEATTACH eşlemesi', async () => {
  const { registry, setHost } = await import('../src/ext-api.js'), C = await import('../src/ext/pdfattach.js'), { resolveCommand } = await import('../src/editor.js');
  const d = X.open(X.rasterDxf()), ed = fakeEd(d); setHost({ doc: d, modelDoc: d, editor: ed, app: ed.app });
  for (const [a, b] of [['IMAGEATTACH', 'imageattachref'], ['IMAGE', 'imageattachref'], ['ALTLIK', 'image'], ['PDFATTACH', 'pdfattach'], ['PDFCLIP', 'imageclip'], ['UNDERLAYSCALE', 'underscale']]) assert.equal(resolveCommand(a), b);
  near(C.unitsPerInch(4, 1), 25.4); near(C.unitsPerInch(6, 100), 2.54);
  const n0 = d.items.size, ids = C.insertUnderlays(ed, { path: 'p.pdf', scale: 25.4, rotation: 0, bg: true, pages: [{ page: 1, wpt: 720, hpt: 360 }, { page: 3, wpt: 720, hpt: 360 }] }, [10, 0]);
  assert.equal(d.items.size, n0 + 2); near(d.items.get(ids[1]).e.position.x, 10 + 254 * 1.05); assert.equal(d.items.get(ids[1]).e._idef.key, 'p - 3');
  d.undo(); assert.equal(d.items.size, n0); d.redo();
  const c = C.calibration([10, 0], [10, 100], 250, false); near(c.f, 2.5); near(c.m[4], 10 - 25); assert.equal(C.calibration([0, 0], [0, 0], 5), null);
  const h = C.calibration([0, 0], [100, 1], 200, true); near(h.m[0] * 100 + h.m[2] * 1 + h.m[4], 200); near(h.m[1] * 100 + h.m[3] * 1 + h.m[5], 0);
  ed.sel = new Set([ids[0]]);
  const mk = registry.tools.underscale, tl = ed.tool = (mk.make || mk)(ed); tl.onPoint([10, 0]); tl.onPoint([264, 0]); tl.onValue('25400');
  assert.ok(ed.done, 'araç bitti'); near(Math.hypot(d.items.get(ids[0]).e.uPixel.x, 0) * 720, 25400, '', 1e-6); near(d.items.get(ids[0]).e.position.x, 10);
  assert.deepEqual(C.layerDiff([{ name: 'A', visible: true }, { name: 'B', visible: false }, { name: 'C', visible: true }], [false, true, true]), ['-A', '+B']);
  const e = makePdfUnderlay({ path: 'p.pdf', key: 'k', page: 2, wpt: 200, hpt: 100, x: 5, y: 6, scale: 2540, rotation: Math.PI / 6 }), p = C.importPreset(e, 4);
  assert.deepEqual([p.pages, p.scale, p.rotation, p.clipBox], ['2', 100, 30, undefined]);
  const q = makePdfUnderlay({ path: 'p.pdf', key: 'k', page: 1, wpt: 200, hpt: 100, x: 0, y: 0, scale: 72 }); Object.assign(q, clipPatch(q, [[20, 10], [60, 40]]));
  C.importPreset(q, 4).clipBox.forEach((v, i) => near(v, [20, 10, 60, 40][i])); q.vPixel = { x: 0, y: -1, z: 0 }; assert.equal(C.importPreset(q, 4), null);
});
test('altlıktan içe aktarılan geometri altlığın tam üstüne düşer (dönük sayfa + dönük altlık)', { skip }, async () => {
  const C = await import('../src/ext/pdfattach.js'), { importPdf2 } = await import('../src/pdfimport2.js'), { pixelToWorld } = await import('../src/raster/image.js');
  const bytes = makePdf({ pages: [{ w: 200, h: 100, rotate: 90, content: '10 20 m 150 20 l S' }] });
  const e = makePdfUnderlay({ path: 'p.pdf', key: 'k', wpt: 100, hpt: 200, x: 500, y: -30, scale: 1270, rotation: 0.4 });
  const r = await importPdf2(bytes, { ...C.importPreset(e, 4), units: 4 }, pdfjs), l = r.entities[0];
  // /Rotate 90: kullanıcı (x, y) → sayfa (y, 200 − x), sol alttan
  const w = [[20, 190], [20, 50]].map(([x, y]) => pixelToWorld(e, x - 0.5, 200 - y - 0.5)), g = [[l.startPoint.x, l.startPoint.y], [l.endPoint.x, l.endPoint.y]];
  if (Math.hypot(g[0][0] - w[0][0], g[0][1] - w[0][1]) > 1) g.reverse();
  g.forEach((p, i) => { near(p[0], w[i][0], '', 1e-3); near(p[1], w[i][1], '', 1e-3); });
});
test('IPC: PDF yalnız %PDF- imzasıyla okunur; resim uzantılı PDF reddedilir', async () => {
  const { createRequire } = await import('node:module'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const ipc = createRequire(import.meta.url)('../electron/ipc/images.cjs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-pdf-')), s = ipc.createImageStore({ userData: dir });
  const put = (n, b) => { const p = path.join(dir, n); fs.writeFileSync(p, b); return p; };
  assert.equal((await s.read({ paths: [put('a.pdf', PDF)] })).bytes.length, PDF.length);
  assert.equal((await s.read({ paths: [put('b.pdf', 'gizli metin dosyasi 123')] })).why, 'bad'); assert.equal((await s.read({ paths: [put('c.png', PDF)] })).why, 'bad');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('DWG hattı çerçeve yazar; .vcad ve blok içi altlık korunur; kırpılmış altlıktan çizgi çıkarma dünya koordinatında', async () => {
  const V = await import('../src/ext/imagevector.js'), { vectorize } = await import('../src/raster/vectorize.js');
  const d = X.open(underlayDxf()), o = writeDxf2004(d, { dwg: true, patch: false }); assert.equal(U(o).length, 0); assert.ok(X.recsOf(o).filter((r) => /LINE$/.test(r.type)).length >= 3);
  const frames = (q) => [...q.items.values()].filter((i) => isPdfUnderlay(i.e)).map((i) => i.prims.filter((p) => p.t !== 'img').length);
  assert.ok(frames(d).some((n) => n > 0)); d._pdfFrame = 0;
  const q = new d.constructor(); q.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'a.vcad'); assert.equal(q._pdfFrame, 0); assert.equal(rasterState(q.blocks).pdfFrame, 0);
  assert.deepEqual([...q.items.values()].map((i) => i.e).filter(isPdfUnderlay), JSON.parse(JSON.stringify([...d.items.values()].map((i) => i.e).filter(isPdfUnderlay)))); assert.ok(frames(q).every((n) => n > 0), 'dosya bulunamadıkça çerçeve hep görünür'); d._pdfFrame = undefined;
  d.blocks.set('ALT', { name: 'ALT', basePoint: { x: 0, y: 0, z: 0 }, entities: [makePdfUnderlay({ path: 'b.pdf', key: 'b - 1', wpt: 10, hpt: 10, x: 0, y: 0, scale: 1 })] });
  d.addEntities('e', [{ type: 'INSERT', layer: '0', name: 'ALT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  for (const w of [writeDxf2004(d), writeDxf2004(d, { patch: false })]) { assert.equal(U(w).length, 3); assert.equal(X.open(w).blocks.get('ALT').entities[0]._idef.path, 'b.pdf'); }
  const e = makePdfUnderlay({ path: 'p.pdf', key: 'k', wpt: 100, hpt: 50, x: 10, y: 20, scale: 144 }), k = 2, img = { w: 200, h: 100, rgba: new Uint8Array(80000).fill(255) }; // 1 punto = 2 birim
  for (let y = 48; y < 52; y++) for (let x = 0; x < 200; x++) img.rgba.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
  Object.assign(e, clipPatch(e, [[10, 20], [110, 120]]));
  const l = V.linesToEntities(e, vectorize(img, { mask: V.clipMask(e, k) }).lines, k); assert.equal(l.length, 1);
  const x = [l[0].startPoint.x, l[0].endPoint.x].sort((a, b) => a - b); near(l[0].startPoint.y, 70, '', 1.1); near(x[0], 10, '', 3); near(x[1], 110, '', 3);
});
