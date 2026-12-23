// Ü2.4: resim dosyası bulma (yol kuralları, IPC), eşzamansız yükleyici, çizim ilkelleri, PDF ve komutlar. DOM / Electron yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import * as X from './raster-fixture.js';
import { pathKind, imageCandidates, uncAllowed } from '../src/raster/paths.js';
import { createImageLoader, imageList, sniffImage, resolveRasterPdf, neutralJpeg, bmpOf, MAX_FILE } from '../src/raster/store.js';
import { rasterState, BLOBS } from '../src/raster/state.js';
import { makeImage, clipPatch, adjustLut, visibleRegion } from '../src/raster/image.js';
import { rewritePaths } from '../src/raster/edit.js';
import { clipPrims } from '../src/xclip.js';
import { plotPdf, plotPage } from '../src/pdf.js';
import { pageToSvg, isSafePlotSvg } from '../src/plot/svg.js';
import { svgImages } from '../src/raster/svgimage.js';
import { decodePng } from '../src/plot/publish.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { registry, setHost } from '../src/ext-api.js';

const req = createRequire(import.meta.url);
const ipc = req('../electron/ipc/images.cjs'), { createHub } = req('../electron/ipc/_hub.cjs');

function png(w, h, rgb = [255, 0, 0]) {
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(w).fill(Buffer.from(rgb)))]);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]));
}
const prims = (d) => [...d.items.values()].flatMap((i) => i.prims);
const setup = (io, { host = 'C:\\p\\a.dxf', data = X.rasterDxf(), dirs = [] } = {}) => {
  const d = X.open(data), calls = [], done = [];
  const L = createImageLoader({ io: { read: async (q) => { calls.push(q); return io(q); } }, docOf: (b) => (b === d.blocks ? d : null), hostOf: () => host, dirs: () => dirs, onSettled: (doc, s) => done.push(s) });
  return { d, L, calls, done };
};

test('yol kuralları: URL, UNC, aygıt, ek akış ve bozuk yollar aday üretmez', () => {
  const k = { 'http://x/a.png': 'url', 'https://x/a.png': 'url', 'file:///c:/a.png': 'url', '\\\\srv\\pay\\a.png': 'unc', '//srv/pay/a.png': 'unc', '\\/srv/pay/a.png': 'unc', '\\\\?\\UNC\\srv\\p\\a.png': 'device', '\\\\.\\pipe\\a.png': 'device',
    'C:\\a\\NUL.png': 'device', 'C:\\a.png:gizli.png': 'bad', 'a\0.png': 'bad', '': 'bad', 'C:\\a\\b.png': 'abs', '..\\b.png': 'rel' };
  for (const [p, v] of Object.entries(k)) assert.equal(pathKind(p), v, p);
  for (const p of ['http://x/a.png', '\\\\.\\pipe\\a.png', 'C:\\a.png:g.png']) assert.deepEqual(imageCandidates(p, { host: 'C:\\p\\a.dxf' }).paths, []);
  const c = imageCandidates('\\\\kotu\\pay\\a.png', { host: 'C:\\p\\a.dxf', dirs: ['D:\\r'] });
  assert.equal(c.blocked, 'unc'); assert.ok(c.paths.length >= 1); assert.ok(c.paths.every((p) => pathKind(p) === 'abs'));
  assert.ok(uncAllowed('\\\\SRV\\pay\\r\\a.png', '\\\\srv\\Pay\\x.dwg')); assert.ok(!uncAllowed('\\\\srv\\baska\\a.png', '\\\\srv\\pay\\x.dwg'));
  // göreli yolla çıkıp ağ köküne kaçış
  assert.ok(imageCandidates('..\\..\\..\\..\\kotu\\a.png', { host: 'C:\\p\\a.dxf' }).paths.every((p) => pathKind(p) === 'abs'));
});
test('arama sırası: çizimin yanı, kayıtlı yol, destek klasörü', () => {
  const low = (a) => a.map((s) => s.toLowerCase().replace(/\//g, '\\'));
  assert.deepEqual(low(imageCandidates('.\\r\\a.png', { host: 'C:\\p\\c.dwg', dirs: ['D:\\d'] }).paths), ['c:\\p\\r\\a.png', 'c:\\p\\a.png', 'd:\\d\\r\\a.png', 'd:\\d\\a.png']);
  assert.deepEqual(low(imageCandidates('E:\\x\\a.png', { host: 'C:\\p\\c.dwg', dirs: ['D:\\d'] }).paths), ['c:\\p\\a.png', 'e:\\x\\a.png', 'd:\\d\\a.png']);
});

test('IPC: yalnız resim içeriği okunur; ağ yolu açılmadan reddedilir; seçilen ağ klasörüne izin verilir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-img-'));
  try {
    const touched = [];
    const spy = { ...fs, promises: { ...fs.promises, open: (p, ...a) => { touched.push(p); return fs.promises.open(p, ...a); }, lstat: (p) => { touched.push(p); return fs.promises.lstat(p); } } };
    const st = ipc.createImageStore({ fs: spy, userData: dir, isTrusted: (p) => p === '\\\\srv\\pay\\a.dwg' });
    fs.writeFileSync(path.join(dir, 'a.png'), png(3, 2)); fs.writeFileSync(path.join(dir, 'gizli.png'), 'parola = 1234567890'); fs.writeFileSync(path.join(dir, 'gizli.txt'), png(3, 2));
    const rd = (p, host) => st.read({ paths: [p], host });
    assert.equal((await rd(path.join(dir, 'a.png'))).bytes.length, png(3, 2).length);
    assert.deepEqual((await rd(path.join(dir, 'gizli.png'))).why, 'bad'); assert.equal((await rd(path.join(dir, 'gizli.txt'))).why, 'blocked');
    assert.equal(await rd(path.join(dir, 'yok.png')), null);
    if (process.platform === 'win32') {
      touched.length = 0;
      for (const p of ['\\\\kotu\\pay\\a.png', '//kotu/pay/a.png', '\\\\?\\UNC\\kotu\\pay\\a.png', 'http://kotu/a.png', 'a.png', 'C:\\x\\con.png', '\\\\srv\\pay\\a.png']) assert.equal((await rd(p, 'C:\\p\\a.dwg')).why, 'blocked', p);
      assert.deepEqual(touched, [], 'dosya sistemine dokunulmadı');
    }
    // hub şeması
    const hub = createHub({ handle() {} }, {}, { isTrustedSender: () => true, log() {} });
    hub.use({ ns: 'images', register: (r) => ipc.register(r, { userData: () => dir, isTrusted: () => false }) }, 'images.cjs');
    assert.equal((await hub.call({}, 'images', 'read', { paths: [path.join(dir, 'a.png')], host: null })).ok, true);
    assert.equal((await hub.call({}, 'images', 'read', { paths: Array(50).fill('C:\\a.png') })).ok, false);
    assert.equal((await hub.call({}, 'images', 'read', { paths: [1] })).ok, false);
    st.addFolder(dir); assert.deepEqual(st.folders(), [dir]); assert.deepEqual(st.dropFolder({ dir }), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('IPC: ağ paylaşımına giden bağ (junction / symlink) izlenmez', async () => {
  const st = (p) => ({ isSymbolicLink: () => /bag$/.test(p), isFile: () => true, size: 100 });
  let opened = 0;
  const f = { ...fs, promises: { lstat: async (p) => st(p), readlink: async () => '\\\\?\\UNC\\kotu\\pay', open: async () => { opened++; throw new Error('x'); } } };
  const s = ipc.createImageStore({ fs: f, path: path.win32, platform: 'win32', userData: os.tmpdir() });
  assert.equal((await s.read({ paths: ['C:\\p\\bag\\a.png'], host: null })).why, 'blocked'); assert.equal(opened, 0);
});

test('yükleyici: bulunan resim çizilir, bulunmayan çerçeve + ad gösterir; liste, yeniden yükleme, çizim kirlenmez', async () => {
  let have = false;
  const { d, L, calls, done } = setup(async ({ name }) => (name === X.PATH1D && have ? { path: 'C:\\p\\resimler\\kat planı.png', bytes: png(20, 10) } : null));
  try {
    L.reset(d); await L.idle(d.blocks);
    assert.equal(calls.length, 2, 'aynı dosya bir kez istenir'); assert.equal(done.length, 1);
    assert.deepEqual(imageList(d).map((r) => [r.key, r.st, r.count]), [['Kat', 'missing', 2], ['logo', 'missing', 1]].sort((a, b) => imageList(d).findIndex((r) => r.key === a[0]) - imageList(d).findIndex((r) => r.key === b[0])));
    assert.ok(!prims(d).some((p) => p.t === 'img')); assert.ok(prims(d).some((p) => p.t === 'text' && p.ph && p.str === X.PATH1D));
    // bulunamayan resmin yer tutucu yazısı dosyaya yazılmaz
    assert.ok(!X.recsOf(writeDxf2004(d, { patch: false })).some((r) => r.type === 'TEXT'));
    have = true; await L.reload(d.blocks);
    const im = prims(d).filter((p) => p.t === 'img');
    assert.equal(im.length, 2); assert.deepEqual([im[0].W, im[0].H], [200, 100]); assert.ok(im[0].clips.length); assert.deepEqual(im[0].adj, { b: 60, c: 45, f: 10 });
    assert.equal(im.find((p) => p.clips[0].length === 2)?.clips[0].length, 2, 'ters kırpma iki halka');
    const r = imageList(d).find((x) => x.key === 'Kat'); assert.equal(r.st, 'ok'); assert.match(r.found, /kat planı/); assert.equal(r.fw, 20);
    assert.ok(!d.dirty);
    const n = BLOBS.size; L.reset(d); assert.ok(BLOBS.size < n, 'bırakılan resim belleği geri verilir'); await L.idle(d.blocks);
  } finally { L.dispose(); }
});
test('yükleyici: engellenen yol okuyucuya aday olarak verilmez; büyük / bozuk dosya reddedilir; hata açılışı düşürmez', async () => {
  const { d, L, calls } = setup(async () => null, { host: null, data: X.rasterDxf({ path1: 'http://izle.example/a.png' }) });
  L.reset(d); await L.idle(d.blocks); L.dispose();
  assert.equal(imageList(d).find((r) => r.key === 'Kat').st, 'blocked');
  assert.ok(calls.every((c) => c.paths.every((p) => !/izle/.test(p))));
  for (const [ret, st] of [[{ path: 'x', bytes: new Uint8Array(100) }, 'bad'], [{ path: 'x', bytes: { length: 0 } }, 'bad'], [{ path: 'x', why: 'big' }, 'big']]) {
    const s = setup(async () => ret); s.L.reset(s.d); await s.L.idle(s.d.blocks); s.L.dispose();
    assert.equal(imageList(s.d)[0].st, st);
  }
  const bomb = png(2, 2); new DataView(bomb.buffer).setUint32(16, 60000); new DataView(bomb.buffer).setUint32(20, 60000);
  const b = setup(async () => ({ path: 'x', bytes: bomb })); b.L.reset(b.d); await b.L.idle(b.d.blocks); b.L.dispose();
  assert.equal(imageList(b.d)[0].st, 'big'); assert.ok(MAX_FILE <= 64 << 20);
  const e = setup(async () => { throw new Error('disk'); }); await X.quiet(async () => { e.L.reset(e.d); await e.L.idle(e.d.blocks); }); e.L.dispose();
  assert.equal(imageList(e.d)[0].st, 'bad');
});
test('yükleyici: bu arada başka çizim açılırsa eski sonuç işlenmez', async () => {
  let go; const gate = new Promise((r) => { go = r; });
  let first = true;
  const { d, L } = setup(async () => { if (first) { first = false; await gate; return { path: 'eski.png', bytes: png(2, 2) }; } return null; });
  L.reset(d); await new Promise((r) => setTimeout(r, 20)); L.reset(d); go(); await L.idle(d.blocks); await L.idle(d.blocks); L.dispose();
  assert.ok([...rasterState(d.blocks).files.values()].every((r) => r.found !== 'eski.png'));
});
test('IMAGEFRAME 0 / 2: çerçeve gizlenir / çıktıya girmez', async () => {
  const { d, L } = setup(async () => ({ path: 'C:\\p\\a.png', bytes: png(20, 10) }));
  L.reset(d); await L.idle(d.blocks);
  const fr = () => { for (const it of d.items.values()) d._build(it); return [...d.items.values()].filter((i) => i.e.type === 'IMAGE').flatMap((i) => i.prims).filter((p) => p.t === 'pl'); };
  assert.ok(fr().length && fr().every((p) => !p.noplot));
  rasterState(d.blocks).frame = 2; assert.ok(fr().length && fr().every((p) => p.noplot));
  rasterState(d.blocks).frame = 0; assert.equal(fr().length, 0);
  L.dispose();
});
test('PDF: resim gömülür, kırpma yolu yazılır, parlaklık uygulanır', async () => {
  const { d, L } = setup(async () => ({ path: 'C:\\p\\a.png', bytes: png(20, 10, [100, 100, 100]) }));
  L.reset(d); await L.idle(d.blocks);
  const p = prims(d).find((q) => q.t === 'img'), px = await resolveRasterPdf(p.src, p);
  const lut = adjustLut(60, 45), v = Math.round(lut[100] + (255 - lut[100]) * 0.1);
  assert.deepEqual([px.w, px.h, px.rgba[0], px.rgba[3]], [20, 10, v, 255]);
  assert.equal(await resolveRasterPdf('https://x/a.png', { raster: true }), null);
  const page = await plotPdf(d, { window: [0, 0, 250, 150], paper: 'A3', landscape: true, resolveImage: resolveRasterPdf }).catch((e) => e);
  assert.ok(!(page instanceof Error), page?.stack);
  const txt = Buffer.from(page.bytes instanceof Blob ? await page.bytes.arrayBuffer() : page.bytes).toString('latin1');
  assert.ok(/\/Subtype\s*\/Image/.test(txt));
  // SVG (önizleme, SVG dosyası, sistem yazıcısı): resim gömülür; ana süreç kendi biçimimizi kabul eder, dış adresliyi reddeder
  const pg = await plotPage(d, { window: [0, 0, 250, 150], paper: 'A3', landscape: true, resolveImage: resolveRasterPdf }), svg = pageToSvg(pg);
  assert.equal((svg.match(/<image /g) || []).length, 3); assert.ok(isSafePlotSvg(svg));
  const back = decodePng(new Uint8Array(Buffer.from(/base64,([^"]+)/.exec(svg)[1], 'base64'))); assert.deepEqual([back.w, back.h, back.rgba[0]], [20, 10, v]);
  const plotIpc = req('../electron/ipc/plot.cjs'), ok = { widthMm: 420, heightMm: 297 };
  assert.ok(plotIpc.validatePrint({ svg, ...ok }));
  for (const bad of [svg.replace('data:image/png;base64,', 'http://x/'), svg.replace('data:image/png', 'data:image/svg+xml'), svg.replace('"/>', '" onload="x()"/>')]) { assert.ok(!isSafePlotSvg(bad)); assert.throws(() => plotIpc.validatePrint({ svg: bad, ...ok })); }
  assert.deepEqual(svgImages(pg, 10).skipped, pg.images.length);
  const c = (await plotPage(d, { window: [0, 0, 250, 150], paper: 'A3', landscape: true, resolveImage: resolveRasterPdf })).content;
  assert.equal((c.match(/ Do Q/g) || []).length, 3); assert.ok(/W\* n .*Do Q/.test(c));
  L.dispose();
});
test('XCLIP resmi gerçekten kırpar (kısmi örtüşme), dıştaki düşer', () => {
  const im = { t: 'img', o: [0, 0], u: [1, 0], v: [0, 1], W: 10, H: 10, raster: true };
  const [a] = clipPrims([im], [-5, -5, 5, -5, 5, 5, -5, 5]); assert.equal(a.clips.length, 1);
  assert.equal(clipPrims([im], [50, 50, 60, 50, 60, 60, 50, 60]).length, 0);
  assert.equal(clipPrims([im], [2, 2, 4, 2, 4, 4, 2, 4], true)[0].clips[0].length, 2);
});
test('içerik tanıma ve EXIF yönü; BMP dönüşümü', () => {
  assert.deepEqual(sniffImage(png(7, 5)), { type: 'png', mime: 'image/png', w: 7, h: 5 });
  assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  const exif = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
  const o = neutralJpeg(exif); assert.equal(o[31], 1); assert.equal(exif[31], 6);
  const b = sniffImage(bmpOf({ w: 2, h: 1, rgba: new Uint8Array(8) })); assert.deepEqual([b.type, b.w, b.h], ['bmp', 2, 1]);
});
test('kırpma: dönük resimde dikdörtgen dünya eksenlerine paraleldir; sıfır alan reddedilir', () => {
  const e = makeImage({ path: 'a.png', key: 'a', w: 100, h: 50, x: 0, y: 0, width: 100, rotation: 0.5 });
  Object.assign(e, clipPatch(e, [[10, 20], [30, 40]]));
  const r = visibleRegion(e).clip[0], xs = r.filter((_, i) => i % 2 === 0), ys = r.filter((_, i) => i % 2);
  for (const [a, b] of [[Math.min(...xs), 10], [Math.max(...xs), 30], [Math.min(...ys), 20], [Math.max(...ys), 40]]) assert.ok(Math.abs(a - b) < 1e-9);
  assert.equal(clipPatch(e, [[1, 1], [1, 1]]), null); assert.equal(clipPatch(e, [[0, 0], [1, 1], [2, 2]]), null);
});
test('DWG yerinde kayıt: resim, resim yolu ya da çerçeve ayarı değişirse yerinde yazılmaz (sessiz kayıp yok)', () => {
  const d = X.open(X.rasterDxf()), snap = snapshotDoc(d, { version: 'AC1032', layers: [{ name: '0', handle: '10' }] });
  assert.deepEqual(planInplace(d, snap).reasons, []);
  const why = (f) => { const q = X.open(X.rasterDxf()), s = snapshotDoc(q, { version: 'AC1032', layers: [{ name: '0', handle: '10' }] }); f(q); return planInplace(q, s); };
  const id = (q) => [...q.items].find(([, i]) => i.e.type === 'IMAGE')[0];
  assert.equal(why((q) => q.modifyIds('x', [id(q)], (e) => { e.fade = 50; })).ok, false);
  assert.equal(why((q) => rewritePaths(q, new Map([[X.PATH1D, 'b.png']]))).ok, false);
  assert.equal(why((q) => { q._raster.vars = { ...q._raster.vars, frame: 0 }; }).ok, false);
  assert.equal(why((q) => q.deleteIds('x', [id(q)])).ok, false);
});
test('komutlar: IMAGECLIP dikdörtgen / kapat / sil, -IMAGEATTACH yerleştirme', async () => {
  const M = await import('../src/ext/images.js');
  const d = X.open(X.rasterDxf()), id = [...d.items].find(([, i]) => i.e.handle === 'C10')[0];
  const ed = { doc: d, sel: new Set([id]), app: { message() {} }, setPrompt() {}, tol: () => 1, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), finishTool(m) { this.msg = m; } };
  setHost({ doc: d, modelDoc: d, editor: ed, app: ed.app });
  const make = registry.tools.imageclip?.make || registry.tools.imageclip;
  let T = make(ed); T.finish(); T.finish(); T.onPoint([30, 30]); T.onPoint([50, 60]);
  assert.deepEqual(visibleRegion(d.items.get(id).e).clip[0].map((v) => Math.round(v * 1e6) / 1e6).sort((a, b) => a - b), [30, 30, 30, 30, 50, 50, 60, 60]);
  T = make(ed); T.onValue('OFF'); assert.equal(visibleRegion(d.items.get(id).e).clip, null);
  T = make(ed); T.onValue('ON'); assert.ok(visibleRegion(d.items.get(id).e).clip);
  T = make(ed); T.onValue('D'); assert.equal(d.items.get(id).e.clippingBoundaryPath.length, 2);
  d.undo(); d.undo(); d.undo(); d.undo(); assert.deepEqual(d.items.get(id).e.clippingBoundaryPath[0], { x: 19.5, y: 9.5 });
  const nid = M.insertImage(ed, { path: 'kat.png', w: 10, h: 5, x: 1, y: 2, width: 20 }), e = d.items.get(nid).e;
  assert.equal(e._idef.key, 'kat_2', 'aynı ad başka dosya: yeni tanım adı');
  const q = X.open(writeDxf2004(d)); assert.ok(X.imagesOf(q).some((x) => x._idef.path === 'kat.png' && x.imageSize.x === 10));
});
