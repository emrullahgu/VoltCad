// Dış referans yolları: iç içe referansın değişen yolu, panoyla taşınan göreli yol, birim ölçeği, eksik dosya, taban noktası önizlemesi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import '../src/ext/dxfcompat.js'; import '../src/ext/dxfpass.js'; import '../src/ext/dxfpatch.js';
import { Editor } from '../src/editor.js';
import '../src/ext/clipboard.js';
import { setHost, getHost, registry } from '../src/ext-api.js';
import { _xrefInternals as X } from '../src/ext/xref.js';
import { createImageLoader, imageList } from '../src/raster/store.js';
import { makeImage } from '../src/raster/image.js';
import { relinkPaths } from '../src/ext/images.js';
import '../src/ext/geomtools.js';
import * as R from '../src/xref.js';
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const enc = (s) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); };
const parse = (txt) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', enc(txt));
const P = (x, y) => ({ x, y, z: 0 });
const LN = (w, x = 0) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(x, 0), endPoint: P(x + w, 0) });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
/** w boyunda tek çizgili çizim; nested: [[ad, yol]] dış referanslar */
function file(w, nested = [], o = {}) {
  const d = new CadDocument(); d.units = o.units ?? 4;
  d.addEntities('p', [LN(w, o.x || 0)]);
  for (const [n, path] of nested) { d.blocks.set(n, { name: n, basePoint: P(0, 0), entities: [], _xref: { path, file: R.baseName(path), overlay: false, status: 'unresolved' } }); d.addEntities('n', [INS(n)]); }
  const txt = writeDxf2004(d);
  return o.base ? txt.replace(/([$]INSBASE\r?\n *10\r?\n)[^\r\n]+/, (_, q) => q + o.base) : txt;
}
const slash = (p) => String(p).replace(/\\/g, '/');
/** sahte masaüstü: yollar "/" ile, harf duyarsız */
function desk(files, savePath, doc = new CadDocument()) {
  const m = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v])), msgs = [];
  globalThis.window = { desktop: { openPath: async () => null, call: async (_n, me, a) => { if (me === 'folders') return []; const p = a.paths[0], v = m.get(slash(p).toLowerCase()); return v ? { path: p, bytes: new Uint8Array(enc(v)) } : null; } } };
  X.S.dirs = null; X.S.pendingAttach = null;
  const app = { parseCad: async (n, b) => ({ db: parse(new TextDecoder().decode(b)) }), message: (q) => msgs.push(q), savePath };
  const ed = { sel: new Set(), doc, run() {}, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), finishTool() {} };
  setHost({ app, editor: ed, doc, modelDoc: doc, toast() {}, confirm: async () => true });
  return { doc, m, msgs, ed, put: (k, v) => m.set(k.toLowerCase(), v), del: (k) => m.delete(k.toLowerCase()) };
}
async function attach(q, name, path, stored = path) {
  const p = await X.prepare(q.doc, name, { name: R.baseName(path), path, data: enc(q.m.get(path.toLowerCase())) });
  p.items[0].meta = { ...p.items[0].meta, path: stored, pathType: R.pathTypeOf(stored) };
  R.xrefTransaction(q.doc, 'a', () => { X.applyPrepared(q.doc, p, { attach: true }); return {}; });
  return q.doc.addEntities('i', [INS(name)])[0];
}
const xr = (q, n) => q.doc.blocks.get(n)?._xref;
const len = (q, n) => { const e = q.doc.blocks.get(n)?.entities.find((x) => x.type === 'LINE'); return e && Math.round(e.endPoint.x - e.startPoint.x); };
const FILES = () => ({ 'D:/M/P.dxf': file(100, [['C', './east/C.dxf']]), 'D:/M/east/C.dxf': file(10), 'D:/M/west/C.dxf': file(50) });
const west = file(100, [['C', './west/C.dxf']]);

test('üst dosyada yolu değişen iç içe referans: sonraki yeniden yükleme eski dosyaya dönmez', async () => {
  const q = desk(FILES(), 'D:/H/ana.dxf');
  await attach(q, 'P', 'D:/M/P.dxf');
  assert.equal(len(q, 'C'), 10);
  q.put('D:/M/P.dxf', west);
  await X.reloadXrefs(['P']);
  assert.equal(len(q, 'C'), 50); assert.equal(xr(q, 'C').path, './west/C.dxf');
  await X.reloadXrefs(['C']);
  assert.equal(len(q, 'C'), 50, 'C tek başına yeniden yüklenince de batı dosyası'); assert.equal(slash(xr(q, 'C').found), 'D:/M/west/C.dxf');
});

test('üst dosyada yeni yol bulunamıyorsa eski dosya sessizce yüklenmez', async () => {
  const q = desk(FILES(), 'D:/H/ana.dxf');
  await attach(q, 'P', 'D:/M/P.dxf');
  q.put('D:/M/P.dxf', west); q.del('D:/M/west/C.dxf');
  await X.reloadXrefs(['P']);
  assert.equal(xr(q, 'C').status, 'notfound'); assert.equal(len(q, 'C'), 10, 'eldeki içerik kalır');
  await X.reloadXrefs(['C']);
  assert.equal(xr(q, 'C').status, 'notfound');
});

test('iç içe dosyayı başkası da kullanıyorsa yolu değişen üst referans kendi kopyasını alır', async () => {
  for (const other of ['üst', 'ana']) {
    const q = desk({ ...FILES(), 'D:/M/alt/P2.dxf': file(70, [['C', '../east/C.dxf']]) }, 'D:/H/ana.dxf');
    await attach(q, 'P', 'D:/M/P.dxf');
    if (other === 'üst') await attach(q, 'P2', 'D:/M/alt/P2.dxf'); else { R.setXrefMeta(q.doc, 'C', { path: 'D:/M/east/C.dxf', pathType: 'full' }); q.doc.addEntities('i', [INS('C')]); }
    q.put('D:/M/P.dxf', west);
    await X.reloadXrefs(['P']);
    const own = xr(q, 'P').nested[0];
    assert.notEqual(own, 'C', other); assert.equal(len(q, own), 50); assert.equal(len(q, 'C'), 10);
    for (let i = 0; i < 2; i++) await X.reloadXrefs(['C', own]);
    assert.equal(len(q, own), 50); assert.equal(len(q, 'C'), 10);
    if (other === 'üst') { assert.equal(xr(q, 'C').path, '../east/C.dxf', 'yol kalan üst dosyaya göre'); assert.equal(slash(xr(q, 'C').found), 'D:/M/east/C.dxf'); }
    await X.reloadXrefs(['P']); assert.deepEqual(xr(q, 'P').nested, [own], 'yeniden yükleme yeni kopya üretmez');
  }
});

// ---------------------------------------------------------------- pano
test('göreli yollu dış referans ve resim başka klasördeki çizime yapıştırılınca kaynağını korur', async () => {
  const F = { 'D:/A/wall.dxf': file(10), 'D:/B/wall.dxf': file(50) };
  for (const stored of ['./wall.dxf', 'wall.dxf']) for (const to of ['D:/B/b.dxf', null, 'D:/A/c.dxf']) {
    const mk = (doc, path) => {
      const q = desk(F, path, doc), h = getHost();
      const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 800, 600], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
      Object.assign(h.app, { renderer, doc, prompt() {}, onTool() {} });
      q.ed = new Editor(h.app); setHost({ ...h, editor: q.ed, doc, modelDoc: doc, renderer });
      return q;
    };
    const a = mk(new CadDocument(), 'D:/A/a.dxf');
    await attach(a, 'Wall', 'D:/A/wall.dxf', stored);
    a.doc.addEntities('r', [{ type: 'IMAGE', layer: '0', _idef: { key: 'plan', path: stored.replace('wall.dxf', 'plan.png'), w: 10, h: 10 }, insertionPoint: P(0, 0), uPixel: P(1, 0), vPixel: P(0, 1), imageSize: { x: 10, y: 10 } }]);
    for (const id of a.doc.order) a.ed.sel.add(id); a.ed.run('copyclip');
    assert.equal(a.doc.blocks.get('Wall')._xref.path, stored, 'kaynak çizim değişmez');
    const b = mk(new CadDocument(), to);
    b.ed.run('pasteorig'); await new Promise((r) => setTimeout(r, 5));
    assert.equal(len(b, 'Wall'), 10);
    await X.reloadXrefs(['Wall']);
    assert.equal(len(b, 'Wall'), 10, `${stored} → ${to}: ${xr(b, 'Wall').path}`); assert.equal(slash(xr(b, 'Wall').found), 'D:/A/wall.dxf');
    const im = b.doc.order.map((id) => b.doc.items.get(id).e).find((e) => e.type === 'IMAGE')._idef.path;
    assert.equal(slash(im), to === null ? 'D:/A/plan.png' : to === 'D:/B/b.dxf' ? '../A/plan.png' : stored.replace('wall.dxf', 'plan.png'));
  }
});

// ---------------------------------------------------------------- yerleştirme
test('XREF paletindeki "Yeni ekleme" XATTACH ile aynı birim ölçeğini kullanır', async () => {
  const q = desk({ 'D:/A/m.dxf': file(1, [], { units: 6 }) }, 'D:/A/ana.dxf'); q.doc.units = 4;
  await attach(q, 'M', 'D:/A/m.dxf');
  X.attachExisting('M'); X.S.pendingAttach.commit([0, 0]);
  const it = q.doc.items.get(q.doc.order.at(-1));
  assert.deepEqual([it.e.xScale, it.e.yScale, it.e.zScale], [1000, 1000, 1000]);
  assert.equal(Math.round(it.bbox[2] - it.bbox[0]), 1000); // 1 m = 1000 mm
  assert.equal(X.S.pendingAttach.opts.sx, 1000, 'önizleme de');
});

test('yerleştirme önizlemesi kaynağın taban noktasını (BASE) uygular', async () => {
  const q = desk({ 'D:/A/b.dxf': file(100, [], { base: 1000, x: 1000 }) }, 'D:/A/ana.dxf');
  const id = await attach(q, 'B', 'D:/A/b.dxf');
  assert.deepEqual([q.doc.items.get(id).bbox[0], q.doc.items.get(id).bbox[2]], [0, 100]);
  const drawn = () => {
    const xs = [], g = { save() {}, restore() {}, setLineDash() {}, beginPath() {}, closePath() {}, stroke() {}, moveTo: (x) => xs.push(x), lineTo: (x) => xs.push(x) };
    registry.tools.xrefplace(q.ed).preview(g, { toScreen: (x, y) => [x, y] }, [0, 0]);
    return [Math.min(...xs), Math.max(...xs)];
  };
  X.attachExisting('B');
  assert.deepEqual(drawn(), [0, 100]);
  // XATTACH'ın kendisi: ilk ekleme
  const r = desk({ 'D:/A/b.dxf': file(100, [], { base: 1000, x: 1000 }) }, 'D:/A/ana.dxf'), h = getHost();
  h.app.fileName = 'ana.dxf';
  h.openDlg = async () => ({ name: 'B', reuse: false, pathType: 'full', path: 'D:/A/b.dxf', overlay: false, onScreen: true, x: 0, y: 0, sx: 1, sy: 1, rot: 0 });
  await X.attachFlow({ name: 'b.dxf', path: 'D:/A/b.dxf', data: enc(r.m.get('d:/a/b.dxf')) });
  q.ed = r.ed;
  assert.deepEqual(drawn(), [0, 100]);
});

// ---------------------------------------------------------------- durum denetimi
test('durum denetimi: kaynağı silinmiş referans "güncel" sayılmaz; içerik kalır, dosya dönünce düzelir', async () => {
  const q = desk({ 'D:/A/w.dxf': file(10), 'D:/A/z.dxf': file(20) }, 'D:/A/ana.dxf');
  await attach(q, 'W', 'D:/A/w.dxf'); await attach(q, 'Z', 'D:/A/z.dxf');
  await X.checkStatus(q.doc); assert.match(q.msgs.at(-1), /güncel/);
  const was = q.m.get('d:/a/w.dxf'); q.del('D:/A/w.dxf');
  await X.checkStatus(q.doc);
  assert.equal(xr(q, 'W').status, 'notfound'); assert.equal(len(q, 'W'), 10); assert.equal(xr(q, 'Z').status, 'loaded');
  assert.doesNotMatch(q.msgs.at(-1), /güncel/); assert.match(q.msgs.at(-1), /bulunamadı.*W/);
  q.put('D:/A/w.dxf', was); await X.checkStatus(q.doc); assert.equal(xr(q, 'W').status, 'loaded'); assert.equal(xr(q, 'W').note, undefined);
  q.put('D:/A/w.dxf', file(11)); await X.checkStatus(q.doc); assert.equal(xr(q, 'W').status, 'reload');
});

// ---------------------------------------------------------------- referansın kendi resimleri
test('iki dış referansın aynı göreli yollu resimleri karışmaz: her biri kendi klasöründen, ana çizimin klasöründen önce okunur', async () => {
  const png = (w) => { const b = new Uint8Array(64), v = new DataView(b.buffer); b.set([0x89, 80, 78, 71, 13, 10, 26, 10]); v.setUint32(16, w); v.setUint32(20, 10); return b; };
  const pics = { 'D:/E/plan.png': png(11), 'D:/W/plan.png': png(22), 'D:/H/plan.png': png(33) };
  const withImg = () => { const d = new CadDocument(); d.addEntities('r', [makeImage({ path: './plan.png', key: 'plan', w: 10, h: 10, x: 0, y: 0, width: 10, props: { layer: '0', colorIndex: 256 } })]); return writeDxf2004(d); };
  const q = desk({ 'D:/E/e.dxf': withImg(), 'D:/W/w.dxf': withImg() }, 'D:/H/ana.dxf'), reads = [];
  const L = createImageLoader({ io: { read: async ({ paths, host }) => { reads.push(slash(host)); const p = paths.find((x) => pics[slash(x)]); return p ? { path: p, bytes: pics[slash(p)] } : null; } }, docOf: () => q.doc, hostOf: () => 'D:/H/ana.dxf' });
  try {
    await attach(q, 'E', 'D:/E/e.dxf'); await L.idle(q.doc.blocks);
    await attach(q, 'W', 'D:/W/w.dxf'); await L.idle(q.doc.blocks);
    q.doc.addEntities('r', [makeImage({ path: './plan.png', key: 'plan', w: 10, h: 10, x: 0, y: 0, width: 10, props: { layer: '0', colorIndex: 256 } })]); await L.idle(q.doc.blocks);
    const rows = imageList(q.doc);
    assert.deepEqual(rows.map((r) => [slash(r.found), r.fw, r.count, !!r.xref]).sort(), [['D:/E/plan.png', 11, 1, true], ['D:/H/plan.png', 33, 1, false], ['D:/W/plan.png', 22, 1, true]]);
    const src = q.doc.order.map((id) => q.doc.items.get(id).prims.find((p) => p.t === 'img')?.src);
    assert.equal(new Set(src).size, 3); assert.ok(src.every(Boolean));
    assert.deepEqual([...new Set(reads)], ['D:/H/ana.dxf'], 'ağ izni hâlâ ana çizime göre denetlenir');
    // farklı klasöre kayıt yalnız ana çizimin resmini etkiler
    relinkPaths(q.doc, 'D:/Z/ana.dxf');
    assert.deepEqual(imageList(q.doc).map((r) => [!!r.xref, slash(r.path)]).sort(), [[false, '../H/plan.png'], [true, './plan.png'], [true, './plan.png']]);
    // bağlanan referansın resmi kendi dosyasını göstermeyi sürdürür (DXF'e yazılan yolla)
    R.xrefTransaction(q.doc, 'b', () => R.bindXref(q.doc, 'E'));
    const im = parse(writeDxf2004(q.doc)).blocks.find((b) => b.name === 'E').entities.find((e) => e.type === 'IMAGE');
    assert.equal(slash(im._idef.path), 'D:/E/plan.png');
  } finally { L.dispose(); }
});

const resimli = () => { const d = new CadDocument(); d.addEntities('r', [makeImage({ path: './plan.png', key: 'plan', w: 10, h: 10, x: 0, y: 0, width: 10, props: { layer: '0', colorIndex: 256 } })]); return writeDxf2004(d); };

test('klasörüyle kopyalanan .vcad: dış referans ve içindeki resim yeni klasörden okunur, eskisinden değil', async () => {
  const e = resimli(), q = desk({ 'D:/A/ek/e.dxf': e }, 'D:/A/ana.vcad');
  await attach(q, 'E', 'D:/A/ek/e.dxf', './ek/e.dxf');
  const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(q.doc.toNative())), 'ana.vcad');
  const r = desk({ 'D:/A/ek/e.dxf': e, 'D:/B/ek/e.dxf': e }, 'D:/B/ana.vcad', d);
  await X.checkStatus(d, { quiet: true });
  assert.equal(xr(r, 'E').status, 'loaded'); assert.equal(slash(xr(r, 'E').found), 'D:/B/ek/e.dxf');
  const im = d.blocks.get('E').entities.find((x) => x.type === 'IMAGE');
  assert.equal(slash(im._idef.own), 'D:/B/ek');
});
