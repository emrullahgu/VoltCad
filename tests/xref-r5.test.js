// Tur 5 dış referans: bağımlı çizgi tipi / yazı stili önekleri, XBIND, yeniden adlandırma, paftada bağlama, döngü, sekme başına
// dosya belleği, eksik dosya arama köprüsü, boşaltılmış referansın katman durumları, XCLIP OFF / ters / içbükey / iç içe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { setHost, registry } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js';
import { _xrefInternals as X } from '../src/ext/xref.js';
import { bestMatch, renameRef } from '../src/ext/xrefdlg.js';
import { buildXrefContent, attachXref, unloadXref, bindXref, loadXref, detachXref, xrefTransaction, dependentsOf, XREF_STATUS, xrefInfoFromLibredwg } from '../src/xref.js';
import { clipPrims, clipFromFilter, affine12, convexParts, keyhole, polygonArea, pointInPolygon } from '../src/xclip.js';
import { renameXref, xrefNameError, listDependents, xbindSymbols } from '../src/xrefsym.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
/** parser.worker.js ile aynı çıktı biçimi */
function parseDxf(txt) {
  const u8 = new TextEncoder().encode(txt);
  const ptr = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), Dwg_File_Type.DXF);
  assert.ok(ptr != null, 'DXF okunamadı');
  const db = lib.convert(ptr);
  const xref = xrefInfoFromLibredwg(lib, ptr, Dwg_Object_Type, db);
  lib.dwg_free(ptr);
  normalizeLibredwg(db);
  return {
    header: { INSUNITS: db.header?.INSUNITS }, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [],
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })),
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    entities: db.entities, xref,
  };
}

const enc = (s) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); };
const L = (x1, y1, x2, y2, layer = 'DUVAR', o = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...o });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const TX = (s, o = {}) => ({ type: 'TEXT', layer: 'DUVAR', colorIndex: 256, text: s, startPoint: { x: 100, y: 100, z: 0 }, textHeight: 100, rotation: 0, ...o });
/** Özel çizgi tipi ve yazı stili olan plan */
function plan() {
  const d = new CadDocument(); d.units = 4;
  d.ltypes.set('EKSEN', { name: 'EKSEN', description: 'eksen', pattern: [10, -5], total: 15, elems: [{ len: 10 }, { len: -5 }] });
  d.textStyles.set('MIMARI', { name: 'MIMARI', font: 'arial.ttf', widthFactor: 1 });
  d.addLayer('DUVAR', '#ff0000'); d.layers.get('DUVAR').lt = 'EKSEN'; d.addLayer('KAPI', '#00ff00');
  d.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 900, 0, 'KAPI', { lineType: 'EKSEN' })] });
  d.addEntities('p', [L(0, 0, 10000, 0), TX('salon', { styleName: 'MIMARI' }), INS('KAPI', { layer: 'KAPI' })]);
  return d;
}
const planTxt = writeDxf2004(plan());
const host = (doc, extra = {}) => {
  const msgs = [];
  const h = { app: { parseCad: async (n, b) => ({ db: parseDxf(new TextDecoder().decode(b)) }), message: (m) => msgs.push(m), ...extra.app }, editor: { sel: new Set(), doc, run() {} }, doc, modelDoc: doc, toast() {}, ...extra.host };
  setHost(h); h.msgs = msgs; return h;
};
function withPlan(name = 'PLAN') {
  const d = new CadDocument();
  attachXref(d, name, buildXrefContent(parseDxf(planTxt), name, { doc: d }), { path: '.\\plan.dxf', file: 'plan.dxf' });
  d.addEntities('i', [INS(name)]);
  return d;
}
const names = (d) => [d.layers, d.blocks, d.ltypes, d.textStyles].flatMap((m) => [...m.keys()]);

test('çizgi tipi ve yazı stili AD|X önekiyle gelir; DXF gidiş-dönüşünde bağımlı kalır; boşaltınca / ayırınca gider', () => {
  const d = withPlan(), D = dependentsOf(d, 'PLAN');
  assert.deepEqual([D.ltypes, D.styles], [['PLAN|EKSEN'], ['PLAN|STANDARD', 'PLAN|MIMARI']]);
  assert.equal(d.layers.get('PLAN|DUVAR').lt, 'PLAN|EKSEN');
  assert.ok(d.blocks.get('PLAN').entities.some((e) => e.type === 'TEXT' && e.styleName.toUpperCase() === 'PLAN|MIMARI'));
  const txt = writeDxf2004(d);
  for (const n of ['LTYPE', 'STYLE', 'LAYER']) assert.match(txt, new RegExp(`\\r\\n ?0?\\s*0\\r\\n${n}\\r\\n(?:(?!\\r\\n\\s*0\\r\\n)[\\s\\S])*PLAN\\|(?:(?!\\r\\n\\s*0\\r\\n)[\\s\\S])*70\\r\\n48\\r`), n);
  const b = new CadDocument(); b.load(parseDxf(txt), 'x.dxf');
  assert.ok(b.layers.has('PLAN|DUVAR'));
  unloadXref(d, 'PLAN');
  assert.ok(!d.ltypes.has('PLAN|EKSEN') && !d.textStyles.has('PLAN|MIMARI'));
  loadXref(d, 'PLAN', buildXrefContent(parseDxf(planTxt), 'PLAN', { doc: d }));
  assert.ok(d.ltypes.has('PLAN|EKSEN'));
  detachXref(d, 'PLAN');
  assert.deepEqual(names(d).filter((n) => n.includes('|')), []);
});

test('bağla: ana çizimdeki nesnelerin katman / stil başvurusu yeni ada geçer; geri al tam döner', () => {
  const d = withPlan();
  const [id] = d.addEntities('x', [TX('not', { layer: 'PLAN|DUVAR', styleName: 'PLAN|MIMARI', lineType: 'PLAN|EKSEN' })]);
  const before = names(d);
  xrefTransaction(d, 'b', () => bindXref(d, 'PLAN', { type: 'bind' }));
  const e = d.items.get(id).e;
  assert.deepEqual([e.layer, e.styleName, e.lineType], ['PLAN$0$DUVAR', 'PLAN$0$MIMARI', 'PLAN$0$EKSEN']);
  assert.deepEqual(names(d).filter((n) => n.includes('|')), []);
  assert.ok(d.ltypes.has('PLAN$0$EKSEN') && d.textStyles.has('PLAN$0$MIMARI'));
  d.undo();
  assert.deepEqual(names(d), before); assert.equal(d.items.get(id).e.layer, 'PLAN|DUVAR');
});

test('yeniden adlandırma: bağımlı semboller, eklemeler ve nesneler birlikte; geri al / yinele; geçersiz adlar', () => {
  const d = withPlan();
  d.addEntities('x', [L(0, 0, 1, 1, 'PLAN|DUVAR')]);
  const before = names(d);
  xrefTransaction(d, 'r', () => renameXref(d, 'PLAN', 'Kat1'));
  assert.equal(names(d).filter((n) => /^PLAN/i.test(n)).length, 0);
  assert.equal(d.blocks.get('Kat1')._xref.path, '.\\plan.dxf');
  assert.equal(d.layers.get('Kat1|DUVAR')._xdep, 'Kat1'); assert.equal(d.layers.get('Kat1|DUVAR').lt, 'KAT1|EKSEN');
  assert.deepEqual([...d.items.values()].map((i) => i.e.name || i.e.layer), ['Kat1', 'Kat1|DUVAR']);
  assert.ok([...d.items.values()][0].prims.length > 0);
  const b = new CadDocument(); b.load(parseDxf(writeDxf2004(d)), 'x.dxf');
  assert.equal(b.blocks.get('Kat1')._xref.path, '.\\plan.dxf');
  d.undo(); assert.deepEqual(names(d), before);
  d.redo(); assert.ok(d.blocks.has('Kat1'));
  d.blocks.set('DOLU', { name: 'DOLU', entities: [] });
  assert.match(xrefNameError(d, 'Kat1', 'dolu'), /zaten var/); assert.match(xrefNameError(d, 'Kat1', 'a|b'), /Geçersiz/); assert.match(xrefNameError(d, 'DOLU', 'x'), /yok/);
  assert.equal(xrefNameError(d, 'Kat1', 'KAT1'), null, 'yalnız harf büyüklüğü');
});

test('XBIND: seçilen sembol çizime eklenir, referans bağlı kalır; bloğun bağımlılıkları da gelir', () => {
  const d = withPlan();
  assert.deepEqual(listDependents(d).map((x) => x.name).sort(), ['PLAN|DUVAR', 'PLAN|EKSEN', 'PLAN|KAPI', 'PLAN|KAPI', 'PLAN|MIMARI', 'PLAN|Standard']);
  let r;
  xrefTransaction(d, 'x', () => { r = xbindSymbols(d, [{ kind: 'blocks', key: 'PLAN|KAPI' }]); return {}; });
  assert.deepEqual(r.made.map((m) => [m.kind, m.name]).sort(), [['blocks', 'PLAN$0$KAPI'], ['layers', 'PLAN$0$KAPI'], ['ltypes', 'PLAN$0$EKSEN']]);
  const b = d.blocks.get('PLAN$0$KAPI');
  assert.equal(b.entities[0].layer, 'PLAN$0$KAPI'); assert.equal(b._xdep, undefined);
  assert.equal(d.blocks.get('PLAN')._xref.status, XREF_STATUS.LOADED); assert.ok(d.blocks.has('PLAN|KAPI'));
  assert.equal(xbindSymbols(d, [{ kind: 'layers', key: 'PLAN|KAPI' }]).made[0].name, 'PLAN$1$KAPI');
  d.undo(); assert.ok(!d.blocks.has('PLAN$0$KAPI'));
});

test('döngüsel başvuru kırılır, dosya yine yüklenir; aynı ada sahip iki dosya sekmeler arasında karışmaz', async () => {
  const mk = (self, other) => { const d = new CadDocument(); d.addEntities('a', [L(0, 0, 5, 5, self)]); d.blocks.set(other, { name: other, basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: other.toLowerCase() + '.dxf', file: other.toLowerCase() + '.dxf', status: XREF_STATUS.UNRESOLVED } }); d.addEntities('b', [INS(other)]); return writeDxf2004(d); };
  const d = new CadDocument(); d.name = 'ana1.dxf'; host(d);
  await X.prepare(d, 'B', { name: 'b.dxf', path: null, data: enc(mk('KB', 'A')) });
  const p = await X.prepare(d, 'A', { name: 'a.dxf', path: null, data: enc(mk('KA', 'B')) });
  assert.ok(p.missing.some((m) => m.cyclic), 'döngü bildirilir');
  X.applyPrepared(d, p, { attach: true });
  assert.equal(d.blocks.get('A')._xref.status, XREF_STATUS.LOADED); assert.ok(d.layers.has('A|KA'));
  assert.ok(!(d.blocks.get('B').entities || []).some((e) => e.type === 'INSERT' && e.name === 'A'));
  // iki sekme, aynı adlı farklı dosya
  const d1 = new CadDocument(), d2 = new CadDocument(), d3 = new CadDocument(); d1.name = 'p1.dxf'; d2.name = 'p2.dxf'; d3.name = 'p3.dxf';
  X.cachePut(d1, { name: 'plan.dxf', data: enc('bir') }, 'h1'); X.cachePut(d2, { name: 'plan.dxf', data: enc('iki') }, 'h2');
  assert.equal(X.cacheGet(d1, 'PLAN.dxf').hash, 'h1'); assert.equal(X.cacheGet(d2, 'plan.dxf').hash, 'h2');
  assert.equal(X.cacheGet(d3, 'plan.dxf'), null, 'belirsiz: sorulur'); assert.equal(X.cacheGet(d3, 'plan.dxf', 'h2').hash, 'h2');
  const again = new CadDocument(); again.name = 'p1.dxf'; assert.equal(X.cacheGet(again, 'plan.dxf').hash, 'h1', 'yeniden açılan çizim');
});

test('paftada bağlama ve ad değiştirme pafta geri alına yazılır; açık pafta nesneleri de izler', () => {
  const d = withPlan();
  d.layouts = [{ name: 'Pafta1', entities: [] }];
  const pd = d.paperDoc(d.layouts[0]); d.layouts[0]._doc ||= pd;
  const h = host(d, { host: { doc: pd } }); h.editor.doc = pd;
  const [id] = pd.addEntities('p', [L(0, 0, 10, 0, 'PLAN|DUVAR')]);
  assert.equal(renameRef('PLAN', 'ZEMIN'), true, h.msgs.join());
  assert.equal(pd.items.get(id).e.layer, 'ZEMIN|DUVAR'); assert.ok(d.blocks.has('ZEMIN'));
  pd.undo(); assert.ok(d.blocks.has('PLAN') && pd.items.get(id).e.layer === 'PLAN|DUVAR');
  X.bindXrefs(['PLAN'], { type: 'bind' });
  assert.equal(pd.items.get(id).e.layer, 'PLAN$0$DUVAR');
  pd.undo(); assert.ok(d.layers.has('PLAN|DUVAR'));
});

test('boşaltılmış referansın katman durumu DXF ile saklanır ve yeniden yüklemede geri gelir', async () => {
  const d = withPlan(); host(d);
  d.layers.get('PLAN|DUVAR').color = '#123456'; d.layers.get('PLAN|KAPI').frozen = true;
  unloadXref(d, 'PLAN');
  const n = d.layers.size, txt = writeDxf2004(d);
  assert.equal(d.layers.size, n, 'yazım belgeyi değiştirmez');
  const b = new CadDocument(); host(b); b.load(parseDxf(txt), 'x.dxf');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(b.blocks.get('PLAN')._xref.status, XREF_STATUS.UNLOADED);
  assert.ok(!b.layers.has('PLAN|DUVAR'), 'boşken listede görünmez');
  loadXref(b, 'PLAN', buildXrefContent(parseDxf(planTxt), 'PLAN', { doc: b }));
  assert.equal(b.layers.get('PLAN|KAPI').frozen, true); assert.equal(b.layers.get('PLAN|DUVAR').color, '#123456');
});

test('eksik dosya: en uygun yol; masaüstü köprüsü yalnız DWG / DXF okur, seçilen klasörde arar', async () => {
  assert.equal(bestMatch('..\\Mimari\\plan.dwg', ['D:\\x\\eski\\plan.dwg', 'D:\\x\\mimari\\plan.dwg']), 'D:\\x\\mimari\\plan.dwg');
  assert.equal(bestMatch('plan.dwg', ['D:\\a\\plan.dwg', 'D:\\b\\plan.dwg']), null, 'belirsiz'); assert.equal(bestMatch('x', []), null);
  const M = createRequire(import.meta.url)('../electron/ipc/xrefs.cjs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-xref-'));
  try {
    const sub = path.join(dir, 'proje', 'Mimari'); fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, 'Plan.dxf'), planTxt); fs.writeFileSync(path.join(sub, 'gizli.dxf'), 'parola=1'); fs.writeFileSync(path.join(sub, 'a.dwg'), 'AC1032xxxxxx'); fs.writeFileSync(path.join(sub, 'plan.txt'), planTxt);
    const s = M.createXrefStore({ userData: dir, isTrusted: () => false }), rd = async (f) => s.read({ paths: [path.join(sub, f)], host: null });
    assert.ok((await rd('Plan.dxf')).bytes.length > 100); assert.ok((await rd('a.dwg')).bytes);
    assert.equal((await rd('gizli.dxf')).why, 'bad'); assert.equal((await rd('plan.txt')).why, 'blocked'); assert.equal(await rd('yok.dxf'), null);
    assert.deepEqual((await s.find({ names: ['plan.dxf'] })).files, {}, 'klasör seçilmeden arama yok');
    s.addFolder(dir);
    const r = await s.find({ names: ['PLAN.DXF', 'plan.txt'] });
    assert.deepEqual(r, { files: { 'plan.dxf': [path.join(sub, 'Plan.dxf')] }, full: false });
    for (const t of ['0\r\nSECTION\r\n', '999\nx\n0\nSECTION', '  0\nSECTION\n']) assert.ok(M.isDrawingBytes(Buffer.from(t)), t);
    assert.ok(!M.isDrawingBytes(Buffer.from('<html>aaaaa')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('masaüstü arama sırası: kayıtlı yol, ana çizim klasöründeki aynı adlı güvenilir dosyadan önce gelir; neden bildirilir', async () => {
  const stored = 'D:\\Mimari\\plan.dxf', near = 'D:\\Proje\\plan.dxf', disk = new Map([[stored, 'dogru'], [near, 'yanlis']]);
  const had = globalThis.window;
  globalThis.window = { desktop: {
    openPath: async (p) => (p === near && disk.has(p) ? { name: 'plan.dxf', path: p, data: enc(disk.get(p)) } : null), // yalnız ana çizim klasörü güvenilir
    call: async (_n, m, { paths } = {}) => (m === 'folders' ? [] : paths[0].startsWith('\\\\') ? { path: paths[0], why: 'blocked' } : disk.has(paths[0]) ? { path: paths[0], bytes: new TextEncoder().encode(disk.get(paths[0])) } : null),
  } };
  try {
    X.S.dirs = null;
    const rd = async (...a) => { const f = await X.readCandidates(...a); return f && [f.path, new TextDecoder().decode(f.data)]; };
    assert.deepEqual(await rd([stored, near], 'D:\\Proje\\ana.dxf', stored), [stored, 'dogru']);
    disk.delete(stored);
    assert.deepEqual(await rd([stored, near], 'D:\\Proje\\ana.dxf', stored), [near, 'yanlis']);
    const why = [];
    assert.equal(await rd(['\\\\srv\\p\\plan.dxf'], 'D:\\Proje\\ana.dxf', 'plan.dxf', why), null);
    assert.match(why[0], /ağ klasörüne/);
  } finally { X.S.dirs = null; if (had === undefined) delete globalThis.window; else globalThis.window = had; }
  const d = withPlan(); d.blocks.get('PLAN')._xref.note = 'bulunamadı';
  loadXref(d, 'PLAN', buildXrefContent(parseDxf(planTxt), 'PLAN', { doc: d }));
  assert.equal(d.blocks.get('PLAN')._xref.note, undefined, 'yüklenince eski açıklama kalkar');
});

test('komutlar kayıtlı: XBIND ayrı, XKAT tümünü bağlar', async () => {
  await import('../src/ext/blockedit.js'); // REFCLOSE ve blokta REFEDIT
  for (const c of ['XBIND', '-XBIND', 'XRENAME', 'XOPEN', 'REFEDIT', 'REFCLOSE']) assert.ok(registry.commands[c] && (registry.actions[registry.commands[c]] || registry.tools[registry.commands[c]]), c);
  assert.equal(registry.commands.XKAT, 'xrefbind');
});

// ---------------------------------------------------------------- XCLIP
const len = (it) => it.prims.filter((p) => p.t === 'pl' && !p._xclipFrame).reduce((a, p) => { for (let i = 2; i < p.pts.length; i += 2) a += Math.hypot(p.pts[i] - p.pts[i - 2], p.pts[i + 1] - p.pts[i - 1]); return a; }, 0);
const ringArea = (p) => p.rings.reduce((a, r) => a + Math.abs(polygonArea(r)), 0);
const boxDoc = () => { const d = new CadDocument(); d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 100, 0, '0'), L(0, 50, 100, 50, '0')] }); return d; };
const tick = () => new Promise((r) => setTimeout(r, 10));

test('içbükey sınır ve dolgu: L biçimli kırpma alanı kesin; ters kırpma tamamlayanı bırakır; anahtar deliği', () => {
  const Lp = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10], sq = [0, 0, 10, 0, 10, 10, 0, 10];
  assert.equal(Math.round(convexParts(Lp).reduce((a, q) => a + Math.abs(polygonArea(q)), 0) * 1e9) / 1e9, 64);
  const f = clipPrims([{ t: 'fill', rings: [sq] }], Lp);
  assert.ok(Math.abs(ringArea(f[0]) - 64) < 1e-9);
  assert.ok(!f[0].rings.some((r) => pointInPolygon(8, 8, r)));
  const k = keyhole(Lp, [-20, -20, 30, 30]);
  assert.ok(pointInPolygon(8, 8, k) && pointInPolygon(-19, 25, k) && !pointInPolygon(1.5, 2, k));
  assert.ok(Math.abs(convexParts(k).reduce((a, q) => a + Math.abs(polygonArea(q)), 0) - (Math.abs(polygonArea(k)))) < 1e-6);
});

test('AutoCAD SPATIAL_FILTER: OFF, ters ve çokgen sınır yazılır; XDATA olmadan da geri okunur; başka programın değişikliği geçerlidir', async () => {
  const d = boxDoc(), at = { insertionPoint: { x: 1000, y: 500, z: 0 }, rotation: Math.PI / 2, xScale: 2 };
  const clips = [{ pts: [10, -5, 30, -5, 30, 60, 10, 60], invert: false, on: true }, { pts: [10, -5, 30, -5, 30, 60, 10, 60], invert: true, on: true }, { pts: [0, -5, 40, -5, 20, 60], invert: false, on: false }];
  const ids = d.addEntities('i', clips.map((c) => INS('B', { ...at, _xclip: c })));
  const want = ids.map((i) => len(d.items.get(i)));
  assert.ok(want[0] > 0 && want[1] > want[0] && want[2] > want[1]);
  const txt = writeDxf2004(d);
  const read = async (s) => { const b = new CadDocument(); b.load(parseDxf(s), 'x.dxf'); await tick(); return b; };
  const eq = (b) => [...b.items.values()].forEach((it, i) => assert.ok(Math.abs(len(it) - want[i]) < 1e-3, `${i}: ${len(it)} / ${want[i]}`));
  const b1 = await read(txt); eq(b1);
  assert.deepEqual([...b1.items.values()].map((i) => i.e._xclip.invert), [false, true, false], 'VoltCAD ters bilgisini korur');
  // VoltCAD XDATA'sı silinmiş (başka program kaydetmiş) dosya
  const bare = txt.replace(/1000\r\nxclip/g, '1000\r\nyok');
  assert.notEqual(bare, txt);
  const b2 = await read(bare); eq(b2);
  assert.deepEqual([...b2.items.values()].map((i) => i.e._xclip.on), [true, true, false]);
  // sınır silinince eski süzgeç geri yazılmaz
  const id = [...b2.items.keys()][0]; b2.modifyIds('sil', [...b2.items.keys()], (e) => { delete e._xclip; });
  assert.ok(id != null && !writeDxf2004(b2).includes('AcDbSpatialFilter\r\n 70'), 'süzgeç yok');
  // değiştirilmiş sınır XDATA'dan önce gelir
  const cur = { pts: [0, 0, 1, 0, 1, 1, 0, 1], invert: false, on: true };
  assert.equal(clipFromFilter({ pts: [0, 0, 1, 1], on: true, inverse: [], transform: [] }, cur), cur);
  assert.deepEqual(clipFromFilter({ pts: [0, 0, 5, 1], on: true, inverse: [], transform: [] }, cur).pts, [0, 0, 5, 0, 5, 1, 0, 1]);
  assert.deepEqual(affine12([1, 2, 0, 9, 3, 4, 0, 8, 0, 0, 1, 0]), [1, 3, 2, 4, 9, 8]); assert.deepEqual(affine12([1, 3, 0, 2, 4, 0, 0, 0, 1, 9, 8, 0]), [1, 3, 2, 4, 9, 8]);
});

test('iç içe eklemenin kırpması çizilir; kırpılan dosya referans verilince de korunur', async () => {
  const d = boxDoc();
  d.blocks.set('DIS', { name: 'DIS', basePoint: { x: 0, y: 0, z: 0 }, entities: [INS('B', { insertionPoint: { x: 7, y: 0, z: 0 }, _xclip: { pts: [0, -1, 25, -1, 25, 60, 0, 60], invert: false, on: true } })] });
  const [id] = d.addEntities('i', [INS('DIS')]);
  assert.ok(Math.abs(len(d.items.get(id)) - 50) < 1e-9);
  const txt = writeDxf2004(d), b = new CadDocument(); b.load(parseDxf(txt), 'x.dxf'); await tick();
  assert.ok(Math.abs(len([...b.items.values()][0]) - 50) < 1e-6);
  const h = new CadDocument(); host(h);
  const p = await X.prepare(h, 'R', { name: 'r.dxf', path: null, data: enc(txt) });
  X.applyPrepared(h, p, { attach: true });
  const [ri] = h.addEntities('i', [INS('R')]);
  assert.ok(Math.abs(len(h.items.get(ri)) - 50) < 1e-6);
});
