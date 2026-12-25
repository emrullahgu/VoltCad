// Tur 5 inceleme: iç içe referans yolları, döngü, ortak yeniden yükleme, XBIND / eklemesiz referans kaydı, pencere çizgi tipi, XCLIPFRAME 2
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
import { renameRef, searchMissing, openedChanged } from '../src/ext/xrefdlg.js';
import { applyXclip, clipFromFilter, spatialFilterPairs, keyhole, convexParts, polygonArea } from '../src/xclip.js';
import { standardFromDoc } from '../src/standards.js';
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
const has = (d, n) => d.layers.has(n);
async function attach(d, n, path, txt, stored = path) {
  const p = await X.prepare(d, n, { name: R.baseName(path), path, data: enc(txt) });
  p.items[0].meta = { ...p.items[0].meta, path: stored, pathType: R.pathTypeOf(stored) };
  R.xrefTransaction(d, 'a', () => { X.applyPrepared(d, p, { attach: true }); return {}; });
  d.addEntities('i', [INS(n)]);
  return p;
}
const names = (d) => [d.layers, d.blocks, d.ltypes, d.textStyles].map((m) => [...m.keys()].sort().join()).join(' / ');

test('bağla / ekle / XBIND sonrası kayıt: tutamaçlar tutarlı; kullanılmayan XBIND bloğu ve çizgi tipi kaybolmaz', async () => {
  for (const mode of ['bind', 'insert', 'xbind']) for (const patch of [true, false]) {
    const d = await open(plan(4)); desk({}, 'D:\\P\\a.dxf', d);
    await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(5));
    if (mode === 'xbind') xbindSymbols(d, [{ kind: 'blocks', key: 'PLAN|KAPI' }, { kind: 'ltypes', key: 'PLAN|EKSEN' }]); else R.xrefTransaction(d, 'b', () => R.bindXref(d, 'PLAN', { type: mode }));
    const t = writeDxf2004(d, patch ? {} : { patch: false });
    assert.deepEqual(audit(t), [], `${mode} ${patch}`);
    const b = await open(t);
    if (mode === 'xbind') { assert.equal(b.blocks.get('PLAN$0$KAPI')?.entities.length, 1, `yama ${patch}`); assert.ok(b.ltypes.has('PLAN$0$EKSEN')); assert.equal(b.blocks.get('PLAN')._xref.path, 'D:\\M\\plan.dxf'); }
  }
});

test('eklemeleri silinmiş referans kayıtta kalır (yalnız ayırma kaldırır)', async () => {
  for (const patch of [true, false]) {
    const d = await open(plan(1)); desk({}, 'D:\\P\\a.dxf', d);
    await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(2));
    d.deleteIds('sil', [...d.items].filter(([, i]) => i.e.name === 'PLAN').map(([id]) => id));
    const t = writeDxf2004(d, patch ? {} : { patch: false }), b = await open(t);
    assert.deepEqual(audit(t), []); assert.equal(b.blocks.get('PLAN')?._xref?.path, 'D:\\M\\plan.dxf');
  }
});

test('iç içe referans: üstle aynı adlı başka klasördeki dosya döngü değildir; gerçek döngü kırılır', async () => {
  const d = new CadDocument(), f = { 'D:\\Ortak\\plan.dxf': plan(2, null, 'ALTK') }; desk(f, 'D:\\Proje\\ana.dxf', d);
  const p = await X.prepare(d, 'P', { name: 'plan.dxf', path: 'D:\\Mimari\\plan.dxf', data: enc(plan(1, [['ALT', '..\\Ortak\\plan.dxf']])) });
  assert.deepEqual([p.missing, p.items.map((i) => i.name)], [[], ['P', 'ALT']]);
  const q = await X.prepare(d, 'Q', { name: 'a.dxf', path: 'D:\\M\\a.dxf', data: enc(plan(1, [['KENDI', '.\\a.dxf'], ['ESKI', 'Z:\\yok\\a.dxf']])) });
  assert.deepEqual(q.missing.map((m) => !!m.cyclic), [true, true]);
  assert.equal(q.items[0].content.nested.length, 0);
});

test('iki yönlü başvuru: ikisi de bağlıyken yeniden yükleme blok döngüsü kurmaz', async () => {
  const A = plan(1, [['B', '.\\b.dxf']]), B = plan(1, [['A', '.\\a.dxf']]);
  const d = new CadDocument(); desk({ 'D:\\M\\a.dxf': A, 'D:\\M\\b.dxf': B }, 'D:\\P\\ana.dxf', d);
  await attach(d, 'A', 'D:\\M\\a.dxf', A); d.addEntities('i', [INS('B')]);
  const cyc = () => { const go = (n, path) => path.includes(n) || (d.blocks.get(n)?.entities || []).some((e) => e.type === 'INSERT' && go(e.name, [...path, n])); return go('A', []) || go('B', []); };
  assert.equal(cyc(), false);
  for (const l of [['B'], ['A', 'B'], ['B', 'A']]) { await X.reloadXrefs(l); assert.equal(cyc(), false, l.join()); assert.ok(has(d, 'A|DUVAR') && has(d, 'B|DUVAR')); }
});

test('iç içe referansın göreli yolu üst dosyanın klasörüne göredir (denetim, yeniden yükleme, farklı yere kayıt, yeniden açılış)', async () => {
  const f = { 'D:\\Mimari\\plan.dxf': plan(1, [['ALT', '.\\alt.dxf']]), 'D:\\Mimari\\alt.dxf': plan(2, null, 'DOGRU'), 'D:\\Proje\\alt.dxf': plan(9, null, 'YANLIS') };
  const d = new CadDocument(), k = desk(f, 'D:\\Proje\\ana.dxf', d), want = ['P:loaded:D:\\Mimari\\plan.dxf', 'ALT:loaded:D:\\Mimari\\alt.dxf'];
  await attach(d, 'P', 'D:\\Mimari\\plan.dxf', f['D:\\Mimari\\plan.dxf'], '..\\Mimari\\plan.dxf');
  assert.deepEqual(refs(d), want); assert.ok(R.isNestedOnly(d, 'ALT') && !R.isNestedOnly(d, 'P'));
  assert.equal(await X.checkStatus(d, { quiet: true }), 0);
  await X.reloadXrefs(['ALT']); assert.deepEqual(refs(d), want); assert.ok(has(d, 'ALT|DOGRU') && !has(d, 'ALT|YANLIS'));
  const b = new CadDocument(); desk(f, 'D:\\Proje\\ana.dxf', b); b.load(parse(writeDxf2004(d)), 'ana.dxf');
  for (let i = 0; i < 200 && refs(b).join() !== want.join(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(refs(b), want);
  // farklı klasöre kayıt: yalnız doğrudan bağlı referansın yolu yeniden hesaplanır
  desk(f, 'D:\\X\\Y\\ana.dxf', d);
  for (const fn of registry.savePathHooks) fn('D:\\X\\Y\\ana.dxf');
  assert.deepEqual([d.blocks.get('P')._xref.path, d.blocks.get('ALT')._xref.path], ['..\\..\\Mimari\\plan.dxf', '.\\alt.dxf']);
  assert.ok(k);
});

test('üst referansı yeniden yüklemek değişen iç içe dosyayı da okur; okunamayan iç içe dosyanın içeriği kalır', async () => {
  const P = plan(1, [['ALT', '.\\alt.dxf']]), d = new CadDocument(), k = desk({ 'D:\\M\\p.dxf': P, 'D:\\M\\alt.dxf': plan(2, null, 'BIR') }, 'D:\\P\\ana.dxf', d);
  await attach(d, 'P', 'D:\\M\\p.dxf', P); assert.ok(has(d, 'ALT|BIR'));
  d.layers.get('ALT|KAPI').frozen = true;
  k.m.set('d:\\m\\alt.dxf', plan(2, null, 'IKI')); await X.reloadXrefs(['P']);
  assert.ok(has(d, 'ALT|IKI') && !has(d, 'ALT|BIR')); assert.equal(d.layers.get('ALT|KAPI').frozen, true, 'VISRETAIN');
  k.m.delete('d:\\m\\alt.dxf'); await X.reloadXrefs(['P']); assert.ok(d.blocks.get('ALT').entities.length > 0);
});

test('birlikte yeniden yükleme: aynı adlı farklı iç içe dosyalar karışmaz; dosyadan kalkan iç içe referans silinir; geri al / yinele tam', async () => {
  const f = { 'D:\\A\\a.dxf': plan(1), 'D:\\B\\b.dxf': plan(1) }, d = new CadDocument(), k = desk(f, 'D:\\P\\ana.dxf', d);
  await attach(d, 'A', 'D:\\A\\a.dxf', f['D:\\A\\a.dxf']); await attach(d, 'B', 'D:\\B\\b.dxf', f['D:\\B\\b.dxf']);
  const s0 = names(d), nest = plan(1, [['ALT', '.\\alt.dxf']]);
  k.m.set('d:\\a\\a.dxf', nest); k.m.set('d:\\b\\b.dxf', nest); k.m.set('d:\\a\\alt.dxf', plan(1, null, 'AA')); k.m.set('d:\\b\\alt.dxf', plan(1, null, 'BB'));
  await X.reloadXrefs(['A', 'B']);
  assert.ok(has(d, 'ALT|AA') && has(d, 'ALT_2|BB'), [...d.layers.keys()].join());
  assert.ok(d.blocks.get('B').entities.some((e) => e.name === 'ALT_2'));
  await X.reloadXrefs(['A', 'B']); assert.deepEqual([...R.xrefBlocks(d).keys()].sort(), ['A', 'ALT', 'ALT_2', 'B'], 'yinelenen ad üretmez');
  const s1 = names(d);
  k.m.set('d:\\a\\a.dxf', plan(1)); await X.reloadXrefs(['A']);
  assert.ok(!d.blocks.has('ALT') && !has(d, 'ALT|AA') && has(d, 'ALT_2|BB'));
  const s2 = names(d);
  d.undo(); assert.equal(names(d), s1); d.redo(); assert.equal(names(d), s2);
  d.undo(); d.undo(); d.undo(); assert.equal(names(d), s0);
});

test('pencereye özgü çizgi tipi ad değişimini ve bağlamayı izler; geri al / yinele', async () => {
  const d = new CadDocument(); desk({}, 'D:\\P\\a.dxf', d); await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(1));
  const vp = { layerOvr: { 0: { lt: 'PLAN|EKSEN', color: '#ff0000' }, 'PLAN|KAPI': { lt: 'PLAN|EKSEN' } } }; d.layouts = [{ name: 'P1', entities: [], viewports: [vp] }];
  renameRef('PLAN', 'KAT'); assert.equal(vp.layerOvr[0].lt, 'KAT|EKSEN');
  d.undo(); assert.equal(vp.layerOvr[0].lt, 'PLAN|EKSEN');
  X.bindXrefs(['PLAN'], { type: 'bind' }); assert.deepEqual(vp.layerOvr[0], { lt: 'PLAN$0$EKSEN', color: '#ff0000' });
  d.undo(); assert.equal(vp.layerOvr[0].lt, 'PLAN|EKSEN'); d.redo(); assert.equal(vp.layerOvr[0].lt, 'PLAN$0$EKSEN');
});

test('XCLIPFRAME 2 çerçevesi çıktıya girmez; kapatılan ters kırpma ters kalır; standart bağımlı stilleri almaz', async () => {
  const blocks = new Map([['B', { basePoint: { x: 0, y: 0 } }]]), prims = [{ t: 'pl', pts: [0, 0, 10, 0] }], c = { pts: [2, -1, 5, -1, 5, 1, 2, 1], invert: true, on: true }, e = INS('B', { _xclip: c });
  const fr = (n) => applyXclip(e, prims, blocks, { frame: n }).filter((p) => p._xclipFrame);
  assert.deepEqual([fr(0).length, fr(1)[0].noplot, fr(2)[0].noplot], [0, undefined, true]);
  const g = spatialFilterPairs({ ...c, on: false }, { handle: 'A', owner: 'B', num: String, bounds: [0, 0, 10, 0] }), pts = g.flatMap((p, i) => (p[0] === 10 ? [+p[1], +g[i + 1][1]] : []));
  assert.deepEqual(clipFromFilter({ pts, on: false, inverse: [], transform: [] }, c), { ...c, on: false });
  const d = new CadDocument(); desk({}, null, d); await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(1));
  const s = standardFromDoc(d); assert.ok(![...s.textStyles, ...s.linetypes, ...s.layers].some((q) => q.name.includes('|')));
});

test('içbükey ters kırpma: köprü deliğin kenarını kesmez, dışbükey parçaların alanı tam', () => {
  const cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
  for (const pts of [[0, 10, 10, 0, 10, 10, 6, 6], [0, 10, 10, 0, 10, 10], [2, 2, 8, 2, 8, 8, 2, 8], [5, 0, 10, 10, 5, 5, 0, 10]]) for (const p of [pts, pts.flatMap((_, i) => (i % 2 ? [] : [[pts[i], pts[i + 1]]])).reverse().flat()]) {
    const k = keyhole(p, [0, 0, 10, 10]), v = k.flatMap((_, i) => (i % 2 ? [] : [[k[i], k[i + 1]]]));
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) assert.ok(!cross(v[i], v[(i + 1) % v.length], v[j], v[(j + 1) % v.length]), `${p}: ${v[i]} / ${v[j]}`);
    const a = convexParts(k).reduce((q, r) => q + Math.abs(polygonArea(r)), 0), want = 11 * 11 - Math.abs(polygonArea(p));
    assert.ok(Math.abs(a - want) < 1e-6, `${p}: ${a} ${want}`);
  }
});

test('açık paftadaki eklemesiyle ayrılan referansın sembolleri kalmaz; geri al / yinele', async () => {
  const d = new CadDocument(), pd = new CadDocument(); desk({}, 'D:\\P\\a.dxf', d);
  await attach(d, 'PLAN', 'D:\\M\\plan.dxf', plan(1)); d.deleteIds('s', [...d.order]);
  pd.addEntities('p', [INS('PLAN', { layer: 'PLAN|DUVAR', lineType: 'PLAN|EKSEN' })]);
  d.layouts = [{ name: 'P1', entities: [], viewports: [], _doc: pd }];
  await X.detachXrefs(['PLAN']);
  assert.deepEqual([pd.items.size, [...d.layers.keys(), ...d.ltypes.keys(), ...d.textStyles.keys()].filter((n) => n.includes('|'))], [0, []]);
  d.undo(); assert.ok(has(d, 'PLAN|DUVAR') && pd.items.size === 1); d.redo(); assert.ok(!has(d, 'PLAN|DUVAR') && pd.items.size === 0);
});

test('iki referans birlikte bağlanınca aynı eklemenin ayrı öznitelikleri de yeni katmanlara geçer', async () => {
  const d = new CadDocument(); desk({}, 'D:\\P\\a.dxf', d);
  await attach(d, 'A', 'D:\\M\\a.dxf', plan(1)); await attach(d, 'B', 'D:\\M\\b.dxf', plan(1));
  const at = (l) => ({ type: 'ATTRIB', tag: l, layer: l + '|DUVAR', text: { text: l, styleName: l + '|MIMARI', startPoint: { x: 0, y: 0 } } });
  d.blocks.set('Z', { name: 'Z', basePoint: { x: 0, y: 0 }, entities: [] }); d.addEntities('i', [INS('Z', { attribs: [at('A'), at('B')] })]);
  X.bindXrefs(['A', 'B'], { type: 'bind' });
  const e = [...d.items.values()].find((i) => i.e.name === 'Z').e;
  assert.deepEqual(e.attribs.map((q) => [q.layer, q.text.styleName]), [['A$0$DUVAR', 'A$0$MIMARI'], ['B$0$DUVAR', 'B$0$MIMARI']]);
});

test('bağlama, çizgi tiplerinin gömülü yazı stili adlarını (iç içe referans ve ana çizim) günceller', async () => {
  const d = new CadDocument(); desk({ 'D:\\M\\alt.dxf': plan(1) }, 'D:\\P\\a.dxf', d);
  await attach(d, 'P', 'D:\\M\\p.dxf', plan(1, [['ALT', '.\\alt.dxf']]));
  const lt = (n, s) => d.ltypes.set(n, { name: n, pattern: [5, -5], total: 10, elems: [{ len: 5 }, { len: -5, text: 'X', style: s }] });
  lt('P|KAR', 'ALT|MIMARI'); lt('ANA', 'P|MIMARI');
  X.bindXrefs(['P'], { type: 'bind' });
  assert.deepEqual([d.ltypes.get('P$0$KAR').elems[1].style, d.ltypes.get('ANA').elems[1].style], ['ALT$0$MIMARI', 'P$0$MIMARI']);
  d.undo(); assert.equal(d.ltypes.get('ANA').elems[1].style, 'P|MIMARI');
});

test('web: eksik iç içe dosya aranıp seçilince üst referans oturum belleğinden yeniden yüklenir', async () => {
  const d = new CadDocument(), P = plan(1, [['ALT', '.\\alt.dxf']]), data = plan(2, null, 'GELDI'); desk({}, null, d); globalThis.window = {};
  await attach(d, 'P', 'p.dxf', P); assert.equal(d.blocks.get('ALT')._xref.status, 'notfound');
  let picks = 0; const had = globalThis.document;
  globalThis.document = { querySelector: () => null, createElement: () => { const i = { addEventListener() {}, click() { picks++; i.files = [{ name: 'alt.dxf', arrayBuffer: async () => enc(data) }]; i.onchange(); } }; return i; } };
  try { await searchMissing(); } finally { if (had) globalThis.document = had; else delete globalThis.document; }
  assert.equal(picks, 1, 'üst referans yeniden sorulmaz'); assert.equal(d.blocks.get('ALT')._xref.status, 'loaded'); assert.ok(has(d, 'ALT|GELDI'));
});

test('XOPEN ile açılan dosyanın değiştiği, başka referans zaten "değişmiş" olsa da bildirilir', async () => {
  const f = { 'D:\\M\\a.dxf': plan(1), 'D:\\M\\b.dxf': plan(1) }, d = new CadDocument(), k = desk(f, 'D:\\P\\ana.dxf', d);
  await attach(d, 'A', 'D:\\M\\a.dxf', f['D:\\M\\a.dxf']); await attach(d, 'B', 'D:\\M\\b.dxf', f['D:\\M\\b.dxf']);
  k.m.set('d:\\m\\a.dxf', plan(3)); assert.equal(await X.checkStatus(d, { quiet: true }), 1);
  X.S.opened.add('D:\\M\\b.dxf');
  assert.equal(await openedChanged(d), false);
  k.m.set('d:\\m\\b.dxf', plan(4)); assert.equal(await openedChanged(d), true); assert.equal(await openedChanged(d), false, 'bir kez');
  X.S.opened.clear();
});
