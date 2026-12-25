// Tur 5 üçüncü inceleme: komut satırından iş akışları — boşaltma / yükleme durumunun kaynak yamasında saklanması, bağlanan kullanılmayan
// bloklar, bağımlı katmanın geçerli yapılamaması, yanlış yeni yol, XCLIP açık polyline, -XBIND geçersiz tür
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import '../src/ext/dxfcompat.js'; import '../src/ext/dxfpass.js'; import '../src/ext/dxfpatch.js'; import '../src/ext/cmdwrap.js'; import '../src/ext/laytools.js'; import '../src/ext/propspalette.js';
import { setHost } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';
import { listOptions } from '../src/props/ui.js';
import { patchMessage } from '../src/ext/dxfpatch.js';
import { _xrefInternals as X } from '../src/ext/xref.js';
import '../src/ext/xrefdlg.js';
import * as R from '../src/xref.js';
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const enc = (s) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); };
const parse = (txt) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', enc(txt));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const L = (x1, y1, x2, y2, layer = 'DUVAR', o = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...o });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
function plan() {
  const d = new CadDocument(); d.units = 4;
  d.ltypes.set('EKSEN', { name: 'EKSEN', description: 'e', pattern: [10, -5], total: 15, elems: [{ len: 10 }, { len: -5 }] });
  d.addLayer('DUVAR', '#ff0000'); d.layers.get('DUVAR').lt = 'EKSEN'; d.addLayer('KAPI', '#00ff00');
  d.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 9, 0, 'KAPI')] });
  d.addEntities('p', [L(0, 0, 10, 0), INS('KAPI', { layer: 'KAPI' })]);
  return writeDxf2004(d);
}
const FILE = 'D:\\M\\plan.dxf', FILES = { [FILE]: plan() };
/** Gerçek düzenleyici + sahte masaüstü; go(...): komut satırına yazılan satırlar ya da [x, y] tıklama */
function rig(doc = new CadDocument(), files = FILES) {
  const disk = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v])), msgs = [];
  globalThis.window = { desktop: { openPath: async () => null, call: async (_n, m, a) => { if (m === 'folders') return []; const p = a.paths[0], v = disk.get(p.toLowerCase()); return v ? { path: p, bytes: new Uint8Array(enc(v)) } : null; } } };
  X.S.dirs = null; X.S.sel = null;
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e4, -1e4, 1e4, 1e4], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const app = { renderer, doc, savePath: 'D:\\P\\ana.dxf', message: (m) => msgs.push(m), prompt() {}, onTool() {}, focusCommand() {}, parseCad: async (_n, b) => ({ db: parse(new TextDecoder().decode(b)) }) };
  const ed = new Editor(app);
  setHost({ app, editor: ed, doc, modelDoc: doc, renderer, toast: (m) => msgs.push(m), confirm: async () => true, renderLayers() {} });
  return { ed, doc, msgs, async go(...s) { for (const x of s) { if (Array.isArray(x)) ed.tool.onPoint(x); else ed.input(x); await tick(); } await tick(20); } };
}
async function attached() {
  const q = rig(), p = await X.prepare(q.doc, 'PLAN', { name: 'plan.dxf', path: FILE, data: enc(FILES[FILE]) });
  p.items[0].meta = { ...p.items[0].meta, path: FILE, pathType: 'full' };
  R.xrefTransaction(q.doc, 'a', () => { X.applyPrepared(q.doc, p, { attach: true }); return {}; });
  [q.id] = q.doc.addEntities('i', [INS('PLAN')]);
  return q;
}
async function reopen(q, files) {
  const txt = writeDxf2004(q.doc), r = rig(new CadDocument(), files); r.note = patchMessage(); r.txt = txt;
  r.doc.load(parse(txt), 'ana.dxf');
  await tick(20);
  for (let i = 0; i < 100 && r.doc.blocks.get('PLAN')?._xref?.status === 'unresolved'; i++) await tick(20);
  return r;
}
const st = (q) => q.doc.blocks.get('PLAN')?._xref?.status;

test('açılmış çizimde boşaltma ve yeniden yükleme kaynak yamasıyla kaydedilir; katman ayarı ve ayırma da', async () => {
  let q = await reopen(await attached()); assert.equal(st(q), 'loaded');
  await q.go('XUNLOAD', 'PLAN'); q = await reopen(q);
  assert.equal(st(q), 'unloaded', 'boşaltılmış açılır'); assert.equal(q.note, null, 'gereksiz uyarı yok');
  await q.go('XRELOAD', 'PLAN'); q.doc.layers.get('PLAN|DUVAR').color = '#0000ff'; q = await reopen(q);
  assert.equal(st(q), 'loaded', 'yüklenmiş açılır'); assert.equal(q.doc.layers.get('PLAN|DUVAR').color, '#0000ff', 'VISRETAIN');
  await q.go('XUNLOAD', 'PLAN'); q = await reopen(q); assert.equal(st(q), 'unloaded');
  const before = JSON.stringify([...q.doc.items.values()].map((i) => i.e)); writeDxf2004(q.doc);
  assert.equal(JSON.stringify([...q.doc.items.values()].map((i) => i.e)), before, 'yazım belgeyi değiştirmez');
  let own = await reopen(q);
  await own.go('XDETACH', 'PLAN'); assert.ok(!/PLAN\|/.test(writeDxf2004(own.doc)), 'ayrılınca "|" kayıtları kalmaz');
  own = await reopen(q);
  await own.go('XRELOAD', 'PLAN'); await own.go('-XREF', 'B', 'PLAN', ''); assert.ok(own.doc.layers.has('PLAN$0$DUVAR')); assert.ok(!/PLAN\|/.test(writeDxf2004(own.doc)), 'bağlanınca "|" kayıtları kalmaz');
});

test('bağlanan referansın eklemesi olmayan bloğu ve kullanılmayan çizgi tipi DXF kaydında kaybolmaz', async () => {
  for (const patch of [true, false]) {
    const q = await attached(), b = q.doc.blocks.get('PLAN');
    q.doc.blocks.set('PLAN', { ...b, entities: b.entities.filter((e) => e.type !== 'INSERT') }); // dosyada tanımlı ama eklenmemiş blok
    q.doc.layers.get('PLAN|DUVAR').lt = '';
    await q.go('-XREF', 'B', 'PLAN', '');
    const back = parse(writeDxf2004(q.doc, patch ? {} : { patch: false }));
    assert.ok(back.blocks.some((x) => x.name === 'PLAN$0$KAPI' && x.entities.length === 1)); assert.ok(back.ltypes.some((x) => /^PLAN\$0\$EKSEN$/i.test(x.name)));
  }
});

test('dış referans katmanı ve çizgi tipi geçerli yapılamaz; geçerli katman ad değişimini izler, referans gidince 0 olur', async () => {
  const q = await attached();
  await q.go('CLAYER', 'PLAN|DUVAR'); assert.match(q.msgs.at(-1), /Dış referans katmanı geçerli yapılamaz/); assert.equal(q.ed.currentLayer, '0');
  await q.go('-LAYER', 'S', 'PLAN|DUVAR'); q.ed.cancel(); assert.equal(q.ed.currentLayer, '0');
  q.ed.sel.clear(); q.ed.r.view.s = 1; await q.go('LAYMCUR', [5, 0]); q.ed.cancel(); assert.ok(!q.ed.currentLayer.includes('|'));
  assert.throws(() => SYSVARS.set('CELTYPE', 'PLAN|EKSEN', { ctx: { doc: q.doc } }), /Dış referansın çizgi tipi/);
  assert.deepEqual(listOptions({ kind: 'layer' }, q.doc).map(([n]) => n).filter((n) => n.includes('|')), []);
  q.ed.currentLayer = 'PLAN|DUVAR'; // eski çizimden kalmış
  q.ed.sel.add(q.id); await q.go('XRENAME', 'KAT'); assert.equal(q.ed.currentLayer, 'KAT|DUVAR');
  q.doc.undo(); assert.equal(q.ed.currentLayer, 'PLAN|DUVAR');
  await q.go('XUNLOAD', 'PLAN'); assert.equal(q.ed.currentLayer, '0');
});

test('-XREF Yol: bulunamayan yeni yolda eski dosya sessizce yüklenmez; aynı dosyanın göreli yolu kabul edilir', async () => {
  const q = await attached();
  await q.go('-XREF', 'P', 'PLAN', '..\\M\\plan.dxf'); assert.deepEqual([st(q), q.doc.blocks.get('PLAN')._xref.path], ['loaded', '..\\M\\plan.dxf']);
  await q.go('-XREF', 'P', 'PLAN', 'D:\\M\\plan-rev2.dxf');
  assert.equal(st(q), 'notfound'); assert.ok(q.msgs.some((m) => /Bulunamadı: PLAN/.test(m))); assert.ok(!/Yeniden yüklendi/.test(q.msgs.at(-1)));
  assert.ok(q.doc.blocks.get('PLAN').entities.length > 0, 'çizimdeki içerik durur');
  q.doc.undo(); assert.equal(q.doc.blocks.get('PLAN')._xref.found, FILE);
});

test('XCLIP Polyline seç: açık polyline da sınır olur (uçları birleştirilir)', async () => {
  const q = await attached();
  q.doc.addEntities('p', [{ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 0, constantWidth: 0, vertices: [[0, -20], [5, -20], [5, 30], [0, 30]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  q.ed.sel.add(q.id); await q.go('XCLIP', '', 'S', [2.5, -20]);
  assert.deepEqual(q.doc.items.get(q.id).e._xclip?.pts, [0, -20, 5, -20, 5, 30, 0, 30], q.msgs.join());
});

test('-XBIND: geçersiz sembol türü blok sayılmaz', async () => {
  const q = await attached(), n = q.doc.blocks.size;
  await q.go('-XBIND', 'XYZ'); assert.match(q.msgs.at(-1), /Geçersiz seçenek: XYZ/); assert.equal(q.ed.tool, null); assert.equal(q.doc.blocks.size, n);
  await q.go('-XBIND', 'B', 'PLAN|KAPI'); assert.ok(q.doc.blocks.has('PLAN$0$KAPI'));
});

test('dış referans katmanını geçerli yapmanın öteki yolları da kapalı: katman durumu ve LAYISO', async () => {
  const { computeRestore } = await import('../src/layerstates.js'), { isolate } = await import('../src/ext/laytools.js');
  const q = await attached();
  const r = computeRestore(q.doc, { name: 'x', mask: 0, current: 'PLAN|DUVAR', layers: [] }, { currentLayer: '0' });
  assert.equal(r.current, '0');
  q.doc.addLayer('YEREL');
  const ids = [q.doc.addEntities('a', [L(0, 0, 1, 1, 'PLAN|DUVAR')])[0], q.doc.addEntities('b', [L(0, 0, 1, 1, 'YEREL')])[0]];
  isolate(q.ed, ids); assert.equal(q.ed.currentLayer, 'YEREL');
});
