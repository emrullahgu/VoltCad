// Tur 5 ikinci inceleme: çoklu ayırma ve bağlama, taban noktası, KEEP döngüsü, hız, XCLIP parçaları ve ekstrüzyon, sahipsiz "|" adları, dosya aramada geri al
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import { normHandle } from '../src/dxfident.js';
import '../src/ext/dxfcompat.js'; import '../src/ext/dxfpass.js'; import '../src/ext/dxfpatch.js';
import { setHost, registry } from '../src/ext-api.js';
import { _xrefInternals as X } from '../src/ext/xref.js';
import { searchMissing } from '../src/ext/xrefdlg.js';
import { clipFromFilter, encodeClip, chunkString } from '../src/xclip.js';
import * as R from '../src/xref.js';
import { xbindSymbols } from '../src/xrefsym.js';
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const enc = (s) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); };
const parse = (txt) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', enc(txt));
const open = async (txt) => { const d = new CadDocument(); d.load(parse(txt), 'k.dxf'); await new Promise((r) => setTimeout(r, 10)); return d; };
const L = (x1, y1, x2, y2, layer = 'DUVAR', o = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...o });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const TX = (s, o = {}) => ({ type: 'TEXT', layer: 'DUVAR', colorIndex: 256, text: s, startPoint: { x: 1, y: 1, z: 0 }, textHeight: 2, rotation: 0, ...o });
function plan(n = 3, nested = null, lay = 'DUVAR') {
  const d = new CadDocument(); d.units = 4;
  d.ltypes.set('EKSEN', { name: 'EKSEN', description: 'e', pattern: [10, -5], total: 15, elems: [{ len: 10 }, { len: -5 }] });
  d.textStyles.set('MIMARI', { name: 'MIMARI', font: 'arial.ttf', widthFactor: 1 });
  d.addLayer(lay, '#ff0000'); d.layers.get(lay).lt = 'EKSEN'; d.addLayer('KAPI', '#00ff00');
  d.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 9, 0, 'KAPI', { lineType: 'EKSEN' })] });
  d.addEntities('p', [...Array(n)].map((_, i) => L(0, i, 10, i, lay))); d.addEntities('p', [TX('salon', { styleName: 'MIMARI' }), INS('KAPI', { layer: 'KAPI' })]);
  for (const [nm, p, ov] of nested || []) { d.blocks.set(nm, { name: nm, basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: p, file: R.baseName(p), overlay: !!ov, status: 'unresolved' } }); d.addEntities('n', [INS(nm)]); }
  return writeDxf2004(d);
}
function audit(txt) {
  const S = parseSource(txt), defs = new Set(), bad = []; let max = 0;
  for (const r of S.recs) if (r.h) { if (defs.has(r.h)) bad.push('yinelenen ' + r.type + r.h); defs.add(r.h); max = Math.max(max, parseInt(r.h, 16)); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) { const c = S.code[k]; if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = normHandle(S.vl[k]); if (h && !defs.has(h)) bad.push(`tanimsiz ${r.type}:${c}:${h}`); } }
  if (!(S.handseed > max)) bad.push('handseed');
  return bad;
}
/** sahte masaüstü */
function desk(files, hostPath, doc) {
  const key = (p) => p.toLowerCase();
  const m = new Map(Object.entries(files).map(([k, v]) => [key(k), v])), log = [];
  globalThis.window = { desktop: { openPath: async () => null, call: async (_n, me, a) => { if (me === 'folders') return []; const p = a.paths[0]; log.push(p); return m.has(key(p)) ? { path: p, bytes: new TextEncoder().encode(m.get(key(p))) } : null; } } };
  const msgs = [];
  X.S.dirs = null;
  setHost({ app: { parseCad: async (n, b) => ({ db: parse(new TextDecoder().decode(b)) }), message: (q) => msgs.push(q), savePath: hostPath }, editor: { sel: new Set(), doc, run() {} }, doc, modelDoc: doc, toast() {}, confirm: async () => true });
  return { m, log, msgs };
}
const refs = (d) => [...R.xrefBlocks(d)].map(([n, b]) => `${n}:${b._xref.status}:${b._xref.found}`);
async function attach(d, n, path, txt, stored = path) {
  const p = await X.prepare(d, n, { name: R.baseName(path), path, data: enc(txt) });
  p.items[0].meta = { ...p.items[0].meta, path: stored, pathType: R.pathTypeOf(stored) };
  R.xrefTransaction(d, 'a', () => { X.applyPrepared(d, p, { attach: true }); return {}; });
  d.addEntities('i', [INS(n)]);
  return p;
}
const names = (d) => [d.layers, d.blocks, d.ltypes, d.textStyles].map((m) => [...m.keys()].sort().join()).join(' / ');

const ND = (alt = plan(1)) => ({ 'D:\\M\\alt.dxf': alt }), UST = plan(1, [['ALT', '.\\alt.dxf']]);
const insbase = (txt, x) => { const r = txt.replace(/(\$INSBASE\r?\n\s*10\r?\n)[^\r\n]+/, `$1${x}`); assert.notEqual(r, txt); return r; };
const pipes = (d) => [...d.layers.keys(), ...d.ltypes.keys(), ...d.textStyles.keys()].filter((n) => n.includes('|'));

test('"*" ile ayırma ve bağlama: iki referansın ortak iç içe dosyası sıraya bakmadan işlenir', async () => {
  for (const order of [['A', 'ALT', 'C'], ['ALT', 'C', 'A']]) for (const op of ['detachXrefs', 'bindXrefs']) {
    const d = new CadDocument(); desk(ND(), 'D:\\P\\a.dxf', d);
    await attach(d, 'A', 'D:\\M\\a.dxf', UST); await attach(d, 'C', 'D:\\M\\c.dxf', UST);
    assert.equal(d.blocks.get('ALT')._xref.status, 'loaded');
    const was = names(d);
    await X[op](order);
    assert.deepEqual([R.xrefBlocks(d).size, pipes(d)], [0, []], op + order);
    assert.equal(d.items.size, op === 'bindXrefs' ? 2 : 0);
    d.undo(); assert.equal(names(d), was); assert.equal(R.xrefBlocks(d).size, 3);
    d.redo(); assert.equal(R.xrefBlocks(d).size, 0);
  }
});

test('taban noktası dosyanın $INSBASE değeridir: iç içe referansta ve yeniden yüklemede de', async () => {
  const d = new CadDocument(), k = desk(ND(insbase(plan(1), '100.0')), 'D:\\P\\a.dxf', d);
  await attach(d, 'A', 'D:\\M\\a.dxf', UST);
  assert.equal(d.blocks.get('ALT').basePoint.x, 100);
  k.m.set('d:\\m\\a.dxf', insbase(UST, '7.0')); await X.reloadXrefs(['A']);
  assert.equal(d.blocks.get('A').basePoint.x, 7);
});

test('Ekle (KEEP) ile bağlama: referansla aynı adlı iç blok ya da referansı içeren çizim bloğu yerine geçmez (kendini içeren blok)', async () => {
  const d = new CadDocument(); desk({}, null, d);
  await attach(d, 'KAPI', 'D:\\M\\kapi.dxf', plan(1));
  X.bindXrefs(['KAPI'], { type: 'insert' });
  assert.equal(d.blocks.get('KAPI').entities.find((e) => e.type === 'INSERT').name, 'KAPI$0$KAPI');
  assert.equal(d.blocks.get('KAPI$0$KAPI').entities.length, 1);
  const q = new CadDocument(); desk({}, null, q);
  await attach(q, 'PLAN', 'D:\\M\\plan.dxf', plan(1));
  q.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [INS('PLAN')] });
  X.bindXrefs(['PLAN'], { type: 'insert' });
  assert.equal(q.blocks.get('PLAN').entities.find((e) => e.type === 'INSERT').name, 'PLAN$0$KAPI');
  const z = new CadDocument(); desk({}, null, z); // engel yoksa mevcut blok kullanılır
  await attach(z, 'PLAN', 'D:\\M\\plan.dxf', plan(1)); z.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 1, 1, '0')] });
  X.bindXrefs(['PLAN'], { type: 'insert' });
  assert.equal(z.blocks.get('PLAN').entities.find((e) => e.type === 'INSERT').name, 'KAPI');
});

test('çok ölçülü referans (3000 anonim blok) bağlama ve XBIND takılmaz, adlar benzersiz', () => {
  const mk = () => {
    const d = new CadDocument(), blocks = [], entities = [];
    for (let i = 0; i < 3000; i++) { blocks.push({ name: 'P|*D' + i, basePoint: { x: 0, y: 0, z: 0 }, entities: [L(i, 0, 1, 1, '0')] }); entities.push(INS('P|*D' + i)); }
    blocks.push({ name: 'P|HEPSI', basePoint: { x: 0, y: 0, z: 0 }, entities });
    d.blocks.set('*D2', { name: '*D2', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
    R.attachXref(d, 'P', { entities, layers: [], blocks, nested: [], units: 4, basePoint: null }, { path: 'p.dxf' });
    return d;
  };
  for (const run of [(d) => R.bindXref(d, 'P'), (d) => xbindSymbols(d, [{ kind: 'blocks', key: 'P|HEPSI' }])]) {
    const d = mk(), t0 = Date.now(); run(d);
    assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
    const e = d.blocks.get('P$0$HEPSI').entities;
    assert.equal(new Set(e.map((q) => q.name)).size, 3000); assert.ok(!e.some((q) => q.name === '*D2'));
    e.forEach((q, i) => assert.equal(d.blocks.get(q.name).entities[0].startPoint.x, i));
  }
});

test('XCLIP XDATA parçaları son sayının ortasından bölünse de sınır tam okunur', () => {
  const flds = registry.xdataFields.filter((q) => /^xclip/.test(q.key));
  let cut = 0;
  for (let n = 3; n < 60; n++) for (let k = 1; k < 8; k++) {
    const pts = Array.from({ length: 2 * n }, (_, i) => (i === 2 * n - 1 ? 1234567 : (i * 37) % (10 ** k) + 1)), c = { pts, invert: true, on: true };
    const s = encodeClip(c), e = { type: 'INSERT' };
    if (s.length % 240 > 0 && s.length % 240 < 7) cut++;
    chunkString(s).forEach((v, i) => flds[i].set(e, v, null));
    assert.deepEqual(e, { type: 'INSERT', _xclip: c });
  }
  assert.ok(cut > 0);
});

test('ters ekstrüzyonlu (0,0,-1) eklemede kırpma içerikle aynı yerdedir; iç içe ve DXF gidiş-dönüşü', async () => {
  const d = new CadDocument(); desk({}, null, d);
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 10, 0, '0')] });
  const e = INS('B', { insertionPoint: { x: -20, y: 0, z: 0 }, extrusionDirection: { x: 0, y: 0, z: -1 }, _xclip: { pts: [0, -1, 5, -1, 5, 1, 0, 1], invert: false, on: true } });
  d.blocks.set('UST', { name: 'UST', basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(e)] });
  d.addEntities('i', [e, INS('UST', { insertionPoint: { x: 0, y: 50, z: 0 } })]);
  const lines = (q) => [...q.items.values()].map((i) => i.prims.filter((p) => !p._xclipFrame).map((p) => p.pts.map((v) => Math.round(v * 1e6) / 1e6)));
  // OCS x = -dünya x: blok 0..10 → dünya 20..10; sınır 0..5 → 20..15
  const want = [[[20, 0, 15, 0]], [[20, 50, 15, 50]]];
  assert.deepEqual(lines(d), want);
  assert.deepEqual(lines(await open(writeDxf2004(d))), want);
});

test('büyük koordinatlı (UTM) sınır başka programda 2 m değiştirilince dosyadaki geçerlidir', () => {
  const c = { pts: [550000, 4500000, 550100, 4500000, 550100, 4500080, 550000, 4500080], invert: false, on: true }, f = (pts) => ({ pts, on: true, inverse: [], transform: [] });
  assert.equal(clipFromFilter(f([550000, 4500000, 550100, 4500080]), c), c);
  assert.deepEqual(clipFromFilter(f([550002, 4500002, 550098, 4500078]), c).pts, [550002, 4500002, 550098, 4500002, 550098, 4500078, 550002, 4500078]);
});

test('ayrılan referansın çizimde kullanılan katmanı ve çizgi tipi AD$0$X olur ("|" sahipsiz kalmaz); geri al / yinele', async () => {
  const d = await open(plan(1)), pd = new CadDocument(); desk({}, 'D:\\P\\a.dxf', d);
  await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(1));
  const [ln] = d.addEntities('c', [L(0, 0, 1, 1, 'PLAN|DUVAR', { lineType: 'PLAN|EKSEN' })]) || [];
  pd.addEntities('p', [TX('x', { layer: 'PLAN|KAPI', styleName: 'PLAN|MIMARI' }), INS('PLAN')]);
  const vp = { layerOvr: { 'PLAN|DUVAR': { lt: 'PLAN|EKSEN' } } }; d.layouts = [{ name: 'P1', entities: [], viewports: [vp], _doc: pd }];
  const st = () => [[...d.items.values()].filter((i) => i.e.lineType).map((i) => [i.e.layer, i.e.lineType]), [...pd.items.values()].map((i) => [i.e.type, i.e.layer]), pipes(d).length];
  const s0 = st();
  await X.detachXrefs(['PLAN']);
  const s1 = [[['PLAN$0$DUVAR', 'PLAN$0$EKSEN']], [['TEXT', 'PLAN$0$KAPI']], 0];
  assert.deepEqual(st(), s1); assert.equal(d.layers.get('PLAN$0$DUVAR').color, '#ff0000'); assert.ok(d.textStyles.has('PLAN$0$MIMARI'));
  d.undo(); assert.deepEqual(st(), s0); d.redo(); assert.deepEqual(st(), s1);
  delete d.layouts[0]._doc; d.layouts = [];
  for (const patch of [true, false]) { const t = writeDxf2004(d, patch ? {} : { patch: false }); assert.ok(!t.includes('PLAN|'), `yama ${patch}`); assert.deepEqual(audit(t), []); }
  assert.ok(ln !== null);
});

test('eksik dosya arama: yol ve içerik tek geri al adımıdır; yinele içeriği geri getirir', async () => {
  const f = {}, d = new CadDocument(), k = desk(f, 'D:\\P\\a.dxf', d);
  R.attachXref(d, 'PLAN', { entities: [], layers: [], blocks: [], nested: [], units: 4, basePoint: null }, { path: 'Z:\\yok\\plan.dxf', pathType: 'full', file: 'plan.dxf' });
  R.setXrefMeta(d, 'PLAN', { status: 'notfound' }); d.addEntities('i', [INS('PLAN')]);
  const was = names(d), call = window.desktop.call;
  k.m.set('d:\\yeni\\plan.dxf', plan(2));
  window.desktop.call = async (n, me, a) => (me === 'addFolder' ? ['D:\\Yeni'] : me === 'find' ? { files: { 'plan.dxf': ['D:\\Yeni\\plan.dxf'] } } : call(n, me, a));
  await searchMissing();
  const st = () => { const b = d.blocks.get('PLAN'); return [b._xref.status, b._xref.path, b.entities.length > 0]; }, now = names(d);
  assert.deepEqual(st(), ['loaded', 'D:\\Yeni\\plan.dxf', true]); assert.equal(d.dirty, true);
  d.undo(); assert.deepEqual([st(), names(d)], [['notfound', 'Z:\\yok\\plan.dxf', false], was]);
  d.redo(); assert.deepEqual([st(), names(d)], [['loaded', 'D:\\Yeni\\plan.dxf', true], now]);
});

test('boşaltılmış üst referans: yeniden açılışta iç içe referans ana çizim klasöründeki aynı adlı dosyayla karışmaz; farklı kayıtta yol izlenir', async () => {
  const f = { 'D:\\M\\a.dxf': UST, 'D:\\M\\alt.dxf': plan(1, null, 'DOGRU'), 'D:\\P\\alt.dxf': plan(1, null, 'YANLIS') };
  const d = new CadDocument(); desk(f, 'D:\\P\\ana.dxf', d);
  await attach(d, 'A', 'D:\\M\\a.dxf', UST, '..\\M\\a.dxf'); d.layers.get('ALT|DOGRU').color = '#123456';
  X.unloadXrefs(['A']);
  const b = new CadDocument(), k = desk(f, 'D:\\P\\ana.dxf', b); b.load(parse(writeDxf2004(d)), 'ana.dxf'); await new Promise((r) => setTimeout(r, 200));
  assert.equal(b.blocks.get('A')._xref.status, 'unloaded'); assert.ok(!b.layers.has('ALT|YANLIS')); assert.deepEqual(k.msgs, []);
  const { getHost } = await import('../src/ext-api.js'); getHost().app.filePath = 'D:\\P\\ana.dxf'; getHost().app.savePath = 'D:\\X\\Y\\ana.dxf';
  for (const fn of registry.savePathHooks) fn('D:\\X\\Y\\ana.dxf');
  assert.equal(b.blocks.get('A')._xref.path, '..\\..\\M\\a.dxf');
  await X.reloadXrefs(['A']);
  assert.deepEqual(refs(b), ['A:loaded:D:\\M\\a.dxf', 'ALT:loaded:D:\\M\\alt.dxf']); assert.ok(!b.layers.has('ALT|YANLIS'));
  assert.equal(b.layers.get('ALT|DOGRU').color.toLowerCase(), '#123456', 'VISRETAIN');
});

test('dosyada yalnız harf büyüklüğü değişen katmanın çizimdeki durumu korunur, eski ad kalmaz', async () => {
  const d = new CadDocument(), k = desk({}, 'D:\\P\\a.dxf', d); await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(1));
  d.layers.get('PLAN|DUVAR').frozen = true;
  k.m.set('d:\\m\\plan.dxf', plan(1, null, 'Duvar')); await X.reloadXrefs(['PLAN']);
  assert.deepEqual([...d.layers.keys()].filter((n) => /duvar/i.test(n)), ['PLAN|Duvar']); assert.equal(d.layers.get('PLAN|Duvar').frozen, true); assert.equal(d.layers.get('PLAN|Duvar').name, 'PLAN|Duvar');
});

test('üst dosyadan kalkan iç içe referansın katmanı çizimde kullanılıyorsa referans kalır', async () => {
  const d = new CadDocument(), k = desk(ND(), 'D:\\P\\a.dxf', d); await attach(d, 'A', 'D:\\M\\a.dxf', UST);
  d.addEntities('c', [L(0, 0, 1, 1, 'ALT|DUVAR')]);
  k.m.set('d:\\m\\a.dxf', plan(1)); await X.reloadXrefs(['A']);
  assert.ok(d.blocks.has('ALT')); await X.detachXrefs(['ALT']); assert.deepEqual([d.blocks.has('ALT'), d.layers.has('ALT$0$DUVAR')], [false, true]);
});
