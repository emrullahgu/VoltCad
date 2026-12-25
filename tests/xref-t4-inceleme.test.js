// Tur 5 dördüncü inceleme: boş / silinmiş pencere alanları, "sorun yok" diyen eksik denetim, vazgeçilen dosya seçimi, göreli yolun
// başka klasöre taşınması (pano, WBLOCK, .vcad farklı kaydet, kopya), hiçbir şey yapmayan XCLIP Aç / Kapat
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
import { _xrefInternals as X } from '../src/ext/xref.js';
import '../src/ext/xrefdlg.js'; import '../src/ext/clipboard.js';
import { wblockNative, wblockDxf, wblockAllDxf } from '../src/block/wblock.js';
import { createSaver } from '../src/savedrawing.js';
import { registry, savePathNeedsRewrite } from '../src/ext-api.js';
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
  globalThis.window = { desktop: { openPath: async () => null, call: async (_n, m, a) => { if (m === 'folders') return []; if (rig.slow) await tick(rig.slow); const p = a.paths[0], v = disk.get(p.toLowerCase()); return v ? { path: p, bytes: new Uint8Array(enc(v)) } : null; } } };
  X.S.dirs = null; X.S.sel = null;
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e4, -1e4, 1e4, 1e4], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const app = { renderer, doc, savePath: 'D:\\P\\ana.dxf', message: (m) => msgs.push(m), prompt() {}, onTool() {}, focusCommand() {}, parseCad: async (_n, b) => ({ db: parse(new TextDecoder().decode(b)) }) };
  const ed = new Editor(app);
  const base = { app, editor: ed, doc, modelDoc: doc, renderer, toast: (m) => msgs.push(m), confirm: async () => true, renderLayers() {} }, host = (o) => setHost({ ...base, ...o }); host();
  return { ed, doc, msgs, app, disk, host, async go(...s) { for (const x of s) { if (Array.isArray(x)) ed.tool.onPoint(x); else ed.input(x); await tick(); } await tick(20); } };
}
async function attached() {
  const q = rig(), p = await X.prepare(q.doc, 'PLAN', { name: 'plan.dxf', path: FILE, data: enc(FILES[FILE]) });
  p.items[0].meta = { ...p.items[0].meta, path: FILE, pathType: 'full' };
  R.xrefTransaction(q.doc, 'a', () => { X.applyPrepared(q.doc, p, { attach: true }); return {}; });
  [q.id] = q.doc.addEntities('i', [INS('PLAN')]);
  return q;
}
async function reopen(q, files) {
  const txt = writeDxf2004(q.doc), r = rig(new CadDocument(), files); r.txt = txt;
  r.doc.load(parse(txt), 'ana.dxf');
  await tick(20);
  for (let i = 0; i < 100 && r.doc.blocks.get('PLAN')?._xref?.status === 'unresolved'; i++) await tick(20);
  return r;
}
const st = (q) => q.doc.blocks.get('PLAN')?._xref?.status;

/** Sahte pencere: fill(alan, form) alanları doldurur; düğmeye basılır. Kapanmazsa ikinci kez {vazgeç} */
function dialog(q, fill, button) {
  const el = (tag, at = {}, ...kids) => { const o = { tag, value: '', kids: [], append(...k) { o.kids.push(...k.flat()); }, replaceChildren(...k) { o.kids = k.flat(); }, ...at }; o.append(...kids); if (tag === 'select' && !('value' in at)) o.value = o.kids.find((k) => k?.tag === 'option')?.value ?? ''; return o; };
  const all = (o) => (o && typeof o === 'object' ? [o, ...o.kids.flatMap(all)] : []), text = (o) => (o && typeof o === 'object' ? o.kids.map(text).join('') : String(o ?? ''));
  const field = (form, label) => { for (const o of all(form)) { const i = o.kids.findIndex((k) => k?.tag === 'label' && text(k) === label); if (i >= 0) return all(o.kids[i]).find((x) => x.tag === 'input') || o.kids[i + 1]; } throw new Error('alan yok: ' + label); };
  q.host({ h: el, openDlg: (build) => new Promise((res) => {
    const form = el('form'); let done = false;
    build(form, res, () => { done = true; });
    fill((l) => field(form, l));
    all(form).find((o) => o.tag === 'button' && text(o) === button).onclick();
    if (!done) res(null); // pencere açık kaldı: kullanıcı vazgeçti
  }) });
}
const PLAN = { name: 'plan.dxf', path: FILE, data: enc(FILES[FILE]) };

test('XATTACH penceresi: boş ölçek / açı / koordinat sessizce 1 ya da 0 olmaz; boş ad ve harf büyüklüğü farklı var olan ad kabul edilmez', async () => {
  const run = async (set) => { const q = rig(); q.doc.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 1, 0, '0')] }); dialog(q, (f) => { f('Ekleme noktasını ekranda belirt').checked = false; set(f); }, 'Tamam'); await X.attachFlow(PLAN); return q; };
  for (const [label, v, re] of [['Ölçek X', '', /Ölçek X: geçerli bir sayı girin/], ['Ölçek X', '0', /Ölçek sıfır olamaz/], ['Döndürme (°)', '', /Döndürme \(°\): geçerli/], ['X', '', /X: geçerli/], ['Y', '', /Y: geçerli/], ['Ad', ' ', /Ad boş olamaz/], ['Ad', 'kapi', /adında blok var/]]) {
    const q = await run((f) => { f(label).value = v; });
    assert.equal(q.doc.items.size, 0, label + ' "' + v + '"'); assert.match(q.msgs.at(-1), re);
  }
  let q = await run((f) => { f('Tekdüze ölçek (X = Y = Z)').checked = false; f('Ölçek Y').value = ''; }); assert.equal(q.doc.items.size, 0); assert.match(q.msgs.at(-1), /Ölçek Y: geçerli/);
  q = await run((f) => { f('Ekleme noktasını ekranda belirt').checked = false; f('X').value = '5'; f('Ölçek X').value = '2'; f('Ölçek Y').value = ''; }); // tekdüze: Y alanı kullanılmaz
  const e = [...q.doc.items.values()][0].e; assert.deepEqual([e.insertionPoint.x, e.xScale, e.yScale, e.rotation], [5, 2, 2, 0]);
});

test('boşaltılmış referansa yeni ekleme: içeriğin yüklü olmadığı söylenir', async () => {
  const q = await attached(); await q.go('XUNLOAD', 'PLAN');
  dialog(q, (f) => { f('Ekleme noktasını ekranda belirt').checked = false; }, 'Tamam');
  await X.attachFlow(PLAN); assert.equal(q.doc.items.size, 2); assert.match(q.msgs.at(-1), /eklendi — Yüklenmedi \(boşaltıldı\)/);
  X.attachExisting('PLAN'); await q.go([3, 3]); assert.equal(q.doc.items.size, 3); assert.match(q.msgs.at(-1), /yeni ekleme — Yüklenmedi/);
});

test('Durumu denetle: okunamayan, boşaltılmış ve bulunamayan referans "güncel" sayılmaz; referanssız çizim', async () => {
  const q = await attached();
  await X.checkStatus(q.doc); assert.equal(q.msgs.at(-1), 'Tüm dış referanslar güncel');
  q.disk.clear(); await X.checkStatus(q.doc); assert.match(q.msgs.at(-1), /^Kontrol edilemedi: PLAN \(Bulunamadı\)/); assert.equal(st(q), 'loaded', 'içerik ve durum değişmez');
  await q.go('XUNLOAD', 'PLAN'); await X.checkStatus(q.doc); assert.match(q.msgs.at(-1), /^Kontrol edilemedi: PLAN \(Yüklenmedi/);
  const b = rig(); await X.checkStatus(b.doc); assert.equal(b.msgs.at(-1), 'Çizimde dış referans yok');
});

test('Durumu denetle sürerken ayrılan referans hata vermez', async () => {
  const q = await attached(); q.disk.set(FILE.toLowerCase(), FILES[FILE].replace('DUVAR', 'DUVAX'));
  rig.slow = 60; const p = X.checkStatus(q.doc); await q.go('XDETACH', 'PLAN'); await p; rig.slow = 0;
  assert.ok(!q.doc.blocks.has('PLAN'));
});

const nestedFile = (p) => { const d = new CadDocument(); d.units = 4; d.addEntities('a', [L(0, 0, 5, 5, '0')]); d.blocks.set('ALT', { name: 'ALT', basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: p, file: 'alt.dxf', status: 'unresolved' } }); d.addEntities('b', [INS('ALT')]); return writeDxf2004(d); };
test('Yeniden yükle: yüklenemeyen iç içe referans iletide söylenir; başarısız uygulama "yüklendi" demez', async () => {
  const q = await attached(); q.disk.set(FILE.toLowerCase(), nestedFile('.\\alt.dxf'));
  await q.go('XRELOAD', 'PLAN'); assert.equal(q.doc.blocks.get('ALT')._xref.status, 'notfound'); assert.match(q.msgs.at(-1), /Yeniden yüklendi: PLAN — 1 iç içe referans yüklenemedi \(ALT: bulunamadı\)/);
  const set = q.doc.blocks.set; q.doc.blocks.set = function (k, v) { if (k === 'PLAN') throw new Error('deneme'); return set.call(this, k, v); };
  try { await q.go('XRELOAD', 'PLAN'); } finally { delete q.doc.blocks.set; }
  assert.match(q.msgs.at(-1), /Yeniden yükleme başarısız: deneme/);
});

test('web: ikinci dosya seçiminden vazgeçilince seçilmiş ilk referans yine yüklenir', async () => {
  const q = rig(); delete globalThis.window.desktop;
  for (const n of ['A', 'B']) q.doc.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: n + '.dxf', file: n + '.dxf', status: 'notfound' } });
  const had = globalThis.document; let n = 0;
  globalThis.document = { querySelector: () => null, createElement: () => { const ev = {}; return { addEventListener(k, f) { ev[k] = f; }, click() { if (n++) ev.cancel?.(); else { this.files = [{ name: 'a.dxf', arrayBuffer: async () => enc(FILES[FILE]) }]; this.onchange(); } } }; } };
  try { await Promise.race([X.reloadXrefs(['A', 'B']), tick(3000)]); } finally { if (had) globalThis.document = had; else delete globalThis.document; }
  assert.equal(q.doc.blocks.get('A')._xref.status, 'loaded'); assert.equal(q.doc.blocks.get('B')._xref.status, 'notfound');
});

test('XCLIP Aç / Kapat: sınırı olmayan eklemede "kırpma açık" demez, geri al adımı yazmaz (Sil ile aynı)', async () => {
  const q = await attached(), n = q.doc.undoStack?.length;
  for (const k of ['ON', 'OFF', 'D']) { q.ed.sel.clear(); q.ed.sel.add(q.id); await q.go('XCLIP', k); assert.match(q.msgs.at(-1), /Kırpma sınırı yok/, k); }
  assert.equal(q.doc.undoStack?.length, n);
});

/** Göreli yolla bağlı PLAN (D:\P\ana.dxf → ..\M\plan.dxf) */
async function relative() { const q = await attached(); await q.go('-XREF', 'P', 'PLAN', '..\\M\\plan.dxf'); assert.equal(q.doc.blocks.get('PLAN')._xref.path, '..\\M\\plan.dxf'); return q; }
const pathIn = (txt) => parse(txt).blocks.find((b) => b.name === 'PLAN')?.xrefPath ?? parse(txt).xref.table.find((x) => x.name === 'PLAN').path;

test('göreli yol başka klasördeki çizime taşınınca kopmaz: pano, WBLOCK (nesne, tüm çizim)', async () => {
  let q = await relative(); q.ed.sel.add(q.id); await q.go('COPYCLIP');
  const r = rig(new CadDocument()); r.app.savePath = 'E:\\Baska\\b.dxf';
  await r.go('PASTECLIP', [0, 0]);
  const x = r.doc.blocks.get('PLAN')._xref; assert.deepEqual([x.path, x.pathType], [FILE, 'full']); assert.ok(r.doc.layers.has('PLAN|DUVAR'));
  assert.equal(q.doc.blocks.get('PLAN')._xref.path, '..\\M\\plan.dxf', 'kaynak değişmez');
  q = await relative();
  const w = wblockNative(q.doc, { source: 'objects', ids: [q.id] }); assert.equal(pathIn(wblockDxf(w.native)), FILE);
  assert.equal(wblockNative(q.doc, { source: 'all' }).native.blocks.find((b) => b.name === 'PLAN')._xref.path, FILE); assert.equal(pathIn(wblockAllDxf(q.doc)), FILE);
  assert.equal(q.doc.blocks.get('PLAN')._xref.path, '..\\M\\plan.dxf');
  await q.go('XUNLOAD', 'PLAN'); q.doc.blocks.get('PLAN')._xref.found = null; // boşaltılmış açılan: yeri çizimin klasöründen bilinir
  assert.equal(pathIn(wblockDxf(wblockNative(q.doc, { source: 'objects', ids: [q.id] }).native)), FILE);
});

test('.vcad başka klasöre kaydedilince dosyadaki göreli yol yeni klasöre göredir; kopya (EXPORT) da', async () => {
  const q = await relative(), wrote = [];
  const d = { doc: q.doc, app: q.app, desktop: { saveFile: async (o) => { wrote.push(o.data); return 'D:\\P\\alt\\yeni.' + ext; } }, EXT: registry, h() {}, toast: (m) => q.msgs.push(m), getSysvar: (k, x) => x, setSysvar() {}, updateTitle() {}, writeDxf2004, savePathNeedsRewrite, runSaveHandlers: async () => false,
    vcadPack: () => ({ data: JSON.stringify(q.doc.toNative()), mime: 'x', zip: false, media: 0 }) };
  let ext = 'dxf'; const sv = createSaver(d); q.app.fileName = 'ana.dxf';
  await sv.exportCopy('dxf2004'); assert.equal(pathIn(wrote.at(-1)), '..\\..\\M\\plan.dxf'); assert.equal(q.doc.blocks.get('PLAN')._xref.path, '..\\M\\plan.dxf', 'açık çizim değişmez');
  ext = 'vcad'; await sv.exportCopy('vcad');
  assert.equal(JSON.parse(wrote.at(-1)).blocks.find((b) => b.name === 'PLAN')._xref.path, '..\\..\\M\\plan.dxf', '.vcad kopyası'); assert.equal(q.doc.blocks.get('PLAN')._xref.path, '..\\M\\plan.dxf', 'açık çizim değişmez'); assert.equal(await sv.save({ saveAs: true, format: 'vcad', quiet: true }), true, q.msgs.at(-1));
  assert.equal(JSON.parse(wrote.at(-1)).blocks.find((b) => b.name === 'PLAN')._xref.path, '..\\..\\M\\plan.dxf');
});

test('-XREF Yol: ikinci adda Esc, değiştirilmiş ilk yolu yarım bırakmaz', async () => {
  const q = await attached(); q.disk.set('d:\\m\\iki.dxf', FILES[FILE].replaceAll('DUVAR', 'YENI')); const b = q.doc.blocks.get('PLAN'); q.doc.blocks.set('Q', { ...b, name: 'Q' });
  await q.go('-XREF', 'P', '*', 'D:\\M\\iki.dxf'); q.ed.cancel(); await tick(200);
  assert.equal(q.doc.blocks.get('PLAN')._xref.found, 'D:\\M\\iki.dxf'); assert.ok(q.doc.layers.has('PLAN|YENI'));
});

test('-XREF Yol: boş bırakılan yol değişmez ve boşaltılmış referansı yüklemez', async () => {
  const q = await attached(); await q.go('XUNLOAD', 'PLAN'); await q.go('-XREF', 'P', 'PLAN', ''); await tick(200); assert.equal(st(q), 'unloaded');
});

test('boş çizimde ve boş seçimde dış referans komutları: hata yok, iletide boş değer yok', async () => {
  for (const c of [['XRELOAD'], ['XUNLOAD'], ['XDETACH'], ['XKAT'], ['XBIND'], ['-XBIND'], ['XRENAME'], ['XOPEN'], ['-XREF', '?'], ['-XREF', 'B'], ['-XREF', 'P'], ['XCLIP', ''], ['REFEDIT']]) {
    const q = rig(), bad = [], on = (e) => bad.push(e); process.on('unhandledRejection', on);
    try { await q.go(...c); } finally { process.off('unhandledRejection', on); }
    assert.deepEqual(bad, [], c.join(' ')); assert.ok(!q.msgs.some((m) => /null|undefined|NaN/.test(String(m))), c.join(' ') + ': ' + q.msgs.join(' | '));
  }
});

test('Ayır onayı: sıradan blokların içinden silinecek eklemeler de söylenir', async () => {
  const q = await attached(), asked = []; q.host({ confirm: async (_t, text) => { asked.push(text); return true; } });
  q.doc.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [INS('PLAN'), L(0, 0, 1, 1, '0')] });
  await q.go('XDETACH', 'PLAN'); assert.match(asked[0], /1 \(\+1 blok içinde\) ekleme/); assert.equal(q.doc.blocks.get('KUTU').entities.length, 1);
  q.doc.undo(); assert.equal(q.doc.blocks.get('KUTU').entities.length, 2); q.doc.blocks.delete('KUTU');
  await q.go('XDETACH', 'PLAN'); assert.match(asked[1], /: 1 ekleme/);
});
