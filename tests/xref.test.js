// Gerçek dış referans (src/xref.js + src/ext/xref.js): yollar, yükleme / VISRETAIN, UNLOAD, DETACH, BIND (ConflictPolicy),
// geri al / yinele, DXF 2004 xref bloğu (BLOCK 70=4/8, yol kodu 1, bağımlı katman 48) yazma + libredwg ile geri okuma,
// iç içe referans, XCLIP XDATA / SPATIAL_FILTER gidiş-dönüşü.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { setHost, getSysvar, setSysvar, registry } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import { _xrefInternals } from '../src/ext/xref.js';
import {
  isAbsPath, pathTypeOf, relativePath, makeStoredPath, candidatePaths, normalizePath, dirName, baseName, samePath, joinPath,
  sanitizeName, uniqueBlockName, unitFactor, fnv1a, buildXrefContent, loadXref, attachXref, unloadXref, detachXref, bindXref,
  bindTargetName, CONFLICT, XREF_STATUS, xrefTransaction, listXrefs, listUnderlays, referencesOf, xrefInfoFromLibredwg, markXrefsFromDb,
  xrefBlockWriteInfo, isBindable,
} from '../src/xref.js';
import { makeClip, rectPts, encodeClip, clipFitsXdata } from '../src/xclip.js';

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
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const L = (x1, y1, x2, y2, layer = 'DUVAR') => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });

/** Referans verilecek mimari plan (DUVAR, KAPI katmanları; KAPI bloğu) */
function planDoc({ extra = 0 } = {}) {
  const d = new CadDocument();
  d.units = 4;
  d.addLayer('DUVAR', '#ff0000');
  d.addLayer('KAPI', '#00ff00');
  d.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 900, 0, 'KAPI'), { type: 'ARC', layer: 'KAPI', colorIndex: 256, center: { x: 0, y: 0, z: 0 }, radius: 900, startAngle: 0, endAngle: Math.PI / 2 }] });
  const ents = [L(0, 0, 10000, 0), L(10000, 0, 10000, 6000), L(10000, 6000, 0, 6000), L(0, 6000, 0, 0),
    { type: 'INSERT', layer: 'KAPI', colorIndex: 256, name: 'KAPI', insertionPoint: { x: 2000, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }];
  for (let i = 0; i < extra; i++) ents.push(L(0, 100 * (i + 1), 500, 100 * (i + 1)));
  d.addEntities('plan', ents);
  return d;
}

// ---------------------------------------------------------------- yollar

test('yol yardımcıları: tür, normalleştirme, göreli yol, aday sırası', () => {
  assert.equal(isAbsPath('C:\\proje\\plan.dwg'), true);
  assert.equal(isAbsPath('\\\\sunucu\\pay\\a.dxf'), true);
  assert.equal(isAbsPath('/home/u/a.dxf'), true);
  assert.equal(isAbsPath('..\\a.dxf'), false);
  assert.equal(pathTypeOf('C:\\a\\b.dwg'), 'full');
  assert.equal(pathTypeOf('.\\mimari\\b.dwg'), 'relative');
  assert.equal(pathTypeOf('b.dwg'), 'none');
  assert.equal(normalizePath('C:\\a\\b\\..\\c\\.\\d.dwg'), 'C:\\a\\c\\d.dwg');
  assert.equal(dirName('C:\\a\\b\\c.dwg'), 'C:\\a\\b');
  assert.equal(baseName('C:\\a\\b\\c.dwg'), 'c.dwg');
  assert.equal(relativePath('C:\\Proje\\Elektrik', 'c:\\proje\\Mimari\\plan.dwg'), '..\\Mimari\\plan.dwg');
  assert.equal(relativePath('C:\\Proje', 'C:\\Proje\\plan.dwg'), '.\\plan.dwg');
  assert.equal(relativePath('C:\\Proje', 'D:\\plan.dwg'), null, 'farklı sürücü');
  assert.equal(relativePath('/p/e', '/p/m/plan.dxf'), '../m/plan.dxf');
  assert.equal(makeStoredPath('C:\\Proje\\Mimari\\plan.dwg', 'C:\\Proje\\Elektrik\\tesisat.dxf', 'relative'), '..\\Mimari\\plan.dwg');
  assert.equal(makeStoredPath('D:\\plan.dwg', 'C:\\Proje\\x.dxf', 'relative'), 'D:\\plan.dwg', 'göreli yapılamıyorsa tam yol');
  assert.equal(makeStoredPath('C:\\Proje\\Mimari\\plan.dwg', null, 'none'), 'plan.dwg');
  assert.equal(joinPath('C:\\Proje\\Elektrik', '..\\Mimari\\plan.dwg'), 'C:\\Proje\\Mimari\\plan.dwg');
  assert.ok(samePath('C:\\PROJE\\a.dwg', 'c:/proje/a.dwg'));
  // aday sırası: göreli → ana klasörde ad → son bulunan
  assert.deepEqual(candidatePaths('..\\Mimari\\plan.dwg', 'C:\\Proje\\Elektrik\\t.dxf', 'E:\\yedek\\plan.dwg'),
    ['C:\\Proje\\Mimari\\plan.dwg', 'C:\\Proje\\Elektrik\\plan.dwg', 'E:\\yedek\\plan.dwg']);
  assert.deepEqual(candidatePaths('C:\\a\\plan.dwg', null, null), ['C:\\a\\plan.dwg']);
});

test('ad, birim ve özet yardımcıları', () => {
  assert.equal(sanitizeName('Plan|Kat:1*'), 'Plan_Kat_1_');
  const d = new CadDocument();
  d.blocks.set('PLAN', { name: 'PLAN', entities: [] });
  assert.equal(uniqueBlockName(d, 'plan'), 'plan_2');
  near(unitFactor(4, 6), 0.001); // mm → m
  near(unitFactor(6, 4), 1000);
  near(unitFactor(1, 4), 25.4);
  assert.equal(unitFactor(0, 4), 1, 'birimsiz: dönüşüm yok');
  assert.notEqual(fnv1a(new Uint8Array([1, 2, 3])), fnv1a(new Uint8Array([1, 2, 4])));
});

// ---------------------------------------------------------------- yükleme / VISRETAIN / UNLOAD / DETACH

test('XATTACH içeriği: bağımlı katman/blok adları, 0 katmanı önek almaz; yükle → ilkeller oluşur', () => {
  const src = parseDxf(writeDxf2004(planDoc()));
  const host = new CadDocument();
  const c = buildXrefContent(src, 'PLAN', { doc: host });
  assert.ok(c.layers.some((l) => l.name === 'PLAN|DUVAR' && l.props.color === '#ff0000'));
  assert.ok(c.blocks.some((b) => b.name === 'PLAN|KAPI'));
  assert.ok(c.entities.every((e) => e.layer === '0' || e.layer.startsWith('PLAN|')));
  assert.equal(c.entities.find((e) => e.type === 'INSERT').name, 'PLAN|KAPI');
  attachXref(host, 'PLAN', c, { path: 'plan.dxf', pathType: 'none', file: 'plan.dxf' });
  const [id] = host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 100, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const bb = host.items.get(id).bbox;
  near(bb[0], 100); near(bb[2], 10100);
  assert.throws(() => attachXref(host, 'PLAN', c), /zaten/);
  assert.equal(listXrefs(host)[0].status, XREF_STATUS.LOADED);
  assert.equal(listXrefs(host)[0].count, 1);
});

test('yeniden yükleme: VISRETAIN=1 ana çizimdeki katman değişikliğini korur, 0 dosyadakine döner; yeni içerik görünür', () => {
  const host = new CadDocument();
  attachXref(host, 'PLAN', buildXrefContent(parseDxf(writeDxf2004(planDoc())), 'PLAN', { doc: host }), { file: 'plan.dxf' });
  const [id] = host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  host.layers.get('PLAN|DUVAR').color = '#123456';
  host.layers.get('PLAN|DUVAR').off = true;
  const v2 = parseDxf(writeDxf2004(planDoc({ extra: 3 })));
  const n0 = host.blocks.get('PLAN').entities.length;
  xrefTransaction(host, 'yeniden yükle', () => loadXref(host, 'PLAN', buildXrefContent(v2, 'PLAN', { doc: host }), { hash: 'h2' }, { visretain: true }));
  assert.equal(host.blocks.get('PLAN').entities.length, n0 + 3);
  assert.equal(host.layers.get('PLAN|DUVAR').color, '#123456');
  assert.equal(host.layers.get('PLAN|DUVAR').off, true);
  loadXref(host, 'PLAN', buildXrefContent(v2, 'PLAN', { doc: host }), {}, { visretain: false });
  assert.equal(host.layers.get('PLAN|DUVAR').color, '#ff0000');
  assert.equal(host.layers.get('PLAN|DUVAR').off, false);
  // geri al: içerik eski haline, eklemenin ilkelleri yeniden kurulur
  host.undo();
  assert.equal(host.blocks.get('PLAN').entities.length, n0);
  assert.equal(host.blocks.get('PLAN')._xref.hash, undefined);
  host.redo();
  assert.equal(host.blocks.get('PLAN').entities.length, n0 + 3);
  assert.ok(host.items.get(id).prims.length > 4);
});

test('UNLOAD: içerik ve bağımlı semboller kalkar, katman durumu saklanır; yeniden yüklemede geri gelir; geri al', () => {
  const host = new CadDocument();
  const src = parseDxf(writeDxf2004(planDoc()));
  attachXref(host, 'PLAN', buildXrefContent(src, 'PLAN', { doc: host }), {});
  const [id] = host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  host.layers.get('PLAN|KAPI').frozen = true;
  xrefTransaction(host, 'boşalt', () => unloadXref(host, 'PLAN'));
  assert.equal(host.blocks.get('PLAN')._xref.status, XREF_STATUS.UNLOADED);
  assert.equal(host.blocks.get('PLAN').entities.length, 0);
  assert.equal(host.layers.has('PLAN|KAPI'), false);
  assert.equal(host.blocks.has('PLAN|KAPI'), false);
  assert.equal(host.items.get(id).prims.length, 0, 'ekleme boş görünür');
  assert.equal(host.items.has(id), true, 'ekleme kalır');
  assert.equal(isBindable(host.blocks.get('PLAN')), false);
  assert.throws(() => bindXref(host, 'PLAN'), /yüklü değil/);
  loadXref(host, 'PLAN', buildXrefContent(src, 'PLAN', { doc: host }), {}, { visretain: true });
  assert.equal(host.layers.get('PLAN|KAPI').frozen, true, 'saklanan katman durumu geri gelir');
  assert.equal(host.blocks.get('PLAN')._xref.saved, undefined);
  // geri al zinciri
  const h2 = new CadDocument();
  attachXref(h2, 'PLAN', buildXrefContent(src, 'PLAN', { doc: h2 }), {});
  h2.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  xrefTransaction(h2, 'boşalt', () => unloadXref(h2, 'PLAN'));
  h2.undo();
  assert.equal(h2.blocks.get('PLAN')._xref.status, XREF_STATUS.LOADED);
  assert.ok(h2.layers.has('PLAN|DUVAR'));
  assert.ok(h2.items.get([...h2.items.keys()][0]).prims.length > 0);
});

test('DETACH: eklemeler, bağımlı katman/bloklar silinir (ana çizimin katmanı kalır); geri al hepsini döndürür', () => {
  const host = new CadDocument();
  host.addLayer('E-PRIZ', '#ff00ff');
  attachXref(host, 'PLAN', buildXrefContent(parseDxf(writeDxf2004(planDoc())), 'PLAN', { doc: host }), {});
  const ids = host.addEntities('ekle', [
    { type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 20000, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    L(0, 0, 1, 1, 'E-PRIZ'),
  ]);
  assert.equal(referencesOf(host, 'PLAN').count, 2);
  xrefTransaction(host, 'ayır', () => ({ changes: detachXref(host, 'PLAN').changes }));
  assert.equal(host.blocks.has('PLAN'), false);
  assert.equal(host.blocks.has('PLAN|KAPI'), false);
  assert.equal([...host.layers.keys()].some((k) => k.startsWith('PLAN|')), false);
  assert.equal(host.items.size, 1);
  assert.ok(host.layers.has('E-PRIZ'));
  host.undo();
  assert.equal(host.items.size, 3);
  assert.ok(host.blocks.get('PLAN')._xref);
  assert.ok(host.layers.has('PLAN|DUVAR'));
  assert.ok(host.items.get(ids[0]).prims.length > 0, 'geri alınan eklemenin içeriği çizilir');
  host.redo();
  assert.equal(host.items.size, 1);
});

// ---------------------------------------------------------------- BIND

test('BIND ad politikası (ezdxf ConflictPolicy): KEEP / XREF_PREFIX / NUM_PREFIX', () => {
  const ex = new Set(['DUVAR', 'PLAN$0$DUVAR', '$0$DUVAR']);
  const exists = (n) => ex.has(n);
  assert.deepEqual(bindTargetName('DUVAR', 'PLAN', { exists, type: 'insert' }), { name: 'DUVAR', reuse: true });
  assert.deepEqual(bindTargetName('KAPI', 'PLAN', { exists, type: 'insert' }), { name: 'KAPI', reuse: false });
  assert.equal(bindTargetName('DUVAR', 'PLAN', { exists, type: 'bind' }).name, 'PLAN$1$DUVAR');
  assert.equal(bindTargetName('KAPI', 'PLAN', { exists, type: 'bind' }).name, 'PLAN$0$KAPI');
  assert.equal(bindTargetName('DUVAR', 'PLAN', { exists, policy: CONFLICT.NUM_PREFIX }).name, '$1$DUVAR');
  assert.equal(bindTargetName('KAPI', 'PLAN', { exists, policy: CONFLICT.NUM_PREFIX }).name, 'KAPI');
  assert.equal(bindTargetName('*D3', 'PLAN', { exists: (n) => n === '*D1' }).name, '*D2', 'anonim blok yeni anonim ad alır');
});

test('BIND (Bağla): PLAN|X → PLAN$0$X, blok sıradan olur; Ekle (Insert/KEEP): mevcut katman ve blok tanımı kullanılır', () => {
  const src = parseDxf(writeDxf2004(planDoc()));
  const mk = () => {
    const host = new CadDocument();
    host.addLayer('DUVAR', '#0000ff');
    host.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 1, 1, '0')] });
    attachXref(host, 'PLAN', buildXrefContent(src, 'PLAN', { doc: host }), {});
    host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
    return host;
  };
  const a = mk();
  xrefTransaction(a, 'bağla', () => bindXref(a, 'PLAN', { type: 'bind' }));
  assert.equal(a.blocks.get('PLAN')._xref, undefined);
  assert.ok(a.layers.has('PLAN$0$DUVAR') && a.layers.has('PLAN$0$KAPI'));
  assert.equal(a.layers.get('PLAN$0$DUVAR').color, '#ff0000');
  assert.ok(a.blocks.has('PLAN$0$KAPI'));
  assert.equal([...a.layers.keys()].some((k) => k.includes('|')), false);
  assert.ok(a.blocks.get('PLAN').entities.some((e) => e.layer === 'PLAN$0$DUVAR'));
  assert.equal(a.blocks.get('PLAN').entities.find((e) => e.type === 'INSERT').name, 'PLAN$0$KAPI');
  a.undo();
  assert.ok(a.blocks.get('PLAN')._xref && a.layers.has('PLAN|DUVAR') && !a.layers.has('PLAN$0$DUVAR'));

  const b = mk();
  bindXref(b, 'PLAN', { type: 'insert' });
  assert.equal(b.layers.get('DUVAR').color, '#0000ff', 'KEEP: ana çizimin katmanı kalır');
  assert.ok(b.layers.has('KAPI'));
  assert.equal(b.blocks.get('KAPI').entities.length, 1, 'KEEP: ana çizimin KAPI tanımı kullanılır');
  assert.equal(b.blocks.get('PLAN').entities.find((e) => e.type === 'INSERT').name, 'KAPI');
  assert.ok(b.blocks.get('PLAN').entities.some((e) => e.layer === 'DUVAR'));

  const c = mk();
  bindXref(c, 'PLAN', { type: 'insert', policy: CONFLICT.NUM_PREFIX });
  assert.ok(c.layers.has('$0$DUVAR') && c.layers.has('KAPI') && c.blocks.has('$0$KAPI'));
});

// ---------------------------------------------------------------- DXF gidiş-dönüş

test('DXF 2004: xref bloğu 70=4 (bindirme 12), yol kodu 1, içeriksiz; bağımlı katman 70|=48; libredwg ile geri okunur', () => {
  const host = new CadDocument();
  host.units = 4;
  attachXref(host, 'PLAN', buildXrefContent(parseDxf(writeDxf2004(planDoc())), 'PLAN', { doc: host }), { path: '..\\Mimari\\plan.dxf', pathType: 'relative', file: 'plan.dxf' });
  attachXref(host, 'ZEMIN', buildXrefContent(parseDxf(writeDxf2004(planDoc())), 'ZEMIN', { doc: host }), { path: 'C:\\Proje\\zemin.dwg', pathType: 'full', file: 'zemin.dwg', overlay: true });
  host.addEntities('ekle', [
    { type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 5, y: 6, z: 0 }, xScale: 2, yScale: 2, zScale: 2, rotation: 0.5 },
    { type: 'INSERT', layer: '0', name: 'ZEMIN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    L(0, 0, 100, 0, '0'),
  ]);
  assert.deepEqual(xrefBlockWriteInfo(host.blocks.get('PLAN'), 'PLAN', host), { flags: 4, path: '..\\Mimari\\plan.dxf', noEntities: true });
  const txt = writeDxf2004(host);
  const lines = txt.split('\r\n').map((s) => s.trim());
  const blk = (name) => { const i = lines.findIndex((s, k) => s === 'AcDbBlockBegin' && lines[k + 2] === name); return lines.slice(i, lines.indexOf('ENDBLK', i)); };
  const pb = blk('PLAN');
  assert.equal(pb[pb.indexOf('70') + 1], '4');
  assert.equal(pb[pb.indexOf('1') + 1], '..\\Mimari\\plan.dxf');
  assert.equal(pb.includes('LINE'), false, 'xref bloğu içeriksiz yazılır');
  const zb = blk('ZEMIN');
  assert.equal(zb[zb.indexOf('70') + 1], '12');
  assert.equal(lines.some((s, k) => s === 'AcDbBlockBegin' && lines[k + 2] === 'PLAN|KAPI'), false, 'bağımlı blok yazılmaz');
  assert.equal(lines.some((s, k) => s === 'AcDbBlockTableRecord' && lines[k + 2] === 'PLAN|KAPI'), false);
  const li = lines.indexOf('PLAN|DUVAR');
  assert.ok(li > 0);
  assert.equal(+lines[lines.indexOf('70', li) + 1] & 48, 48);
  assert.equal(lines[lines.indexOf('$VISRETAIN') + 2], String(getSysvar('VISRETAIN', 1)));

  const db = parseDxf(txt);
  assert.deepEqual(db.xref.table.map((x) => [x.name, x.path, x.overlay]).sort(), [['PLAN', '..\\Mimari\\plan.dxf', false], ['ZEMIN', 'C:\\Proje\\zemin.dwg', true]]);
  const back = new CadDocument();
  back.load(db, 'tesisat.dxf'); // yükleme kancası (src/ext/xref.js) dış referansları işaretler
  const x = back.blocks.get('PLAN')._xref;
  assert.equal(x.path, '..\\Mimari\\plan.dxf');
  assert.equal(x.pathType, 'relative');
  assert.equal(x.status, XREF_STATUS.UNRESOLVED);
  assert.equal(back.blocks.get('ZEMIN')._xref.overlay, true);
  const ins = [...back.items.values()].map((i) => i.e).find((e) => e.type === 'INSERT' && e.name === 'PLAN');
  near(ins.xScale, 2); near(ins.rotation, 0.5);
  assert.ok(back.layers.has('PLAN|DUVAR'), 'bağımlı katmanlar (VISRETAIN) okunur');
  // çözülmemiş referans yeniden yazılınca yine xref bloğu olur
  const again = writeDxf2004(back).split('\r\n').map((s) => s.trim());
  const i2 = again.findIndex((s, k) => s === 'AcDbBlockBegin' && again[k + 2] === 'PLAN');
  assert.equal(again[again.indexOf('70', i2) + 1], '4');
});

test('UNLOAD durumu ve XCLIP: VOLTCAD XDATA + AutoCAD SPATIAL_FILTER yazılır, geri okunur', async () => {
  const host = new CadDocument();
  const src = parseDxf(writeDxf2004(planDoc()));
  attachXref(host, 'PLAN', buildXrefContent(src, 'PLAN', { doc: host }), { path: 'plan.dxf', file: 'plan.dxf' });
  attachXref(host, 'ESKI', buildXrefContent(src, 'ESKI', { doc: host }), { path: 'eski.dxf', file: 'eski.dxf' });
  const [a] = host.addEntities('ekle', [
    { type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: '0', name: 'ESKI', insertionPoint: { x: 50000, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  unloadXref(host, 'ESKI');
  const clip = makeClip(host.items.get(a).e, host.blocks.get('PLAN'), rectPts([-10, -10], [5000, 7000]), { invert: false });
  host.modifyIds('XCLIP', [a], (e) => { e._xclip = clip; });
  assert.ok(host.items.get(a).bbox[2] <= 5000 + 1e-6, 'kırpılmış sınır');
  const txt = writeDxf2004(host);
  assert.ok(txt.includes('SPATIAL_FILTER') && txt.includes('{ACAD_XDICTIONARY') && txt.includes('ACAD_FILTER'));
  assert.ok(/CLASS\r\n {2}1\r\nSPATIAL_FILTER/.test(txt), 'CLASSES kaydı');
  const back = new CadDocument();
  back.load(parseDxf(txt), 'x.dxf');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(back.blocks.get('ESKI')._xref.status, XREF_STATUS.UNLOADED, 'boşaltılmış durum korunur (otomatik yüklenmez)');
  const e = [...back.items.values()].map((i) => i.e).find((q) => q.type === 'INSERT' && q.name === 'PLAN');
  assert.ok(e._xclip, 'XCLIP XDATA\'dan geri gelir');
  assert.equal(e._xclip.pts.length, 8);
  near(e._xclip.pts[2], 5000);
});

// ---------------------------------------------------------------- iç içe referans + arayüz akışı (sahte ana makine)

test('iç içe dış referans: ALT içeren ÜST yüklenince ALT ayrı xref olur; ÜST ayrılınca ALT da gider; liste sırası', async () => {
  // ALT dosyası
  const alt = planDoc();
  const altTxt = writeDxf2004(alt);
  // ÜST dosyası: ALT'ı xref olarak içerir (VoltCAD ile yazılmış)
  const ust = new CadDocument();
  attachXref(ust, 'ALT', buildXrefContent(parseDxf(altTxt), 'ALT', { doc: ust }), { path: 'alt.dxf', file: 'alt.dxf' });
  ust.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'ALT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }, L(0, 0, 50, 50, 'UST-KATMAN')]);
  const ustTxt = writeDxf2004(ust);
  // ana çizim + sahte ana makine (web: dosyalar oturum önbelleğinden okunur)
  const host = new CadDocument();
  const enc = (s) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); };
  setHost({ app: { parseCad: async (name, buf) => ({ db: parseDxf(new TextDecoder().decode(buf)) }), message: () => {} }, editor: { sel: new Set(), doc: host }, get doc() { return host; }, get modelDoc() { return host; }, toast: () => {} });
  const { prepare, applyPrepared } = _xrefInternals;
  await prepare(host, 'ALT', { name: 'alt.dxf', path: null, data: enc(altTxt) }); // önbelleğe al
  const prep = await prepare(host, 'UST', { name: 'ust.dxf', path: null, data: enc(ustTxt) });
  assert.deepEqual(prep.items.map((i) => i.name), ['UST', 'ALT']);
  assert.deepEqual(prep.missing, []);
  xrefTransaction(host, 'ekle', () => { applyPrepared(host, prep, { attach: true }); return { changes: [] }; });
  host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'UST', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.equal(host.blocks.get('ALT')._xref.status, XREF_STATUS.LOADED);
  assert.deepEqual(host.blocks.get('ALT')._xref.parents, ['UST']);
  assert.ok(host.layers.has('ALT|DUVAR') && host.layers.has('UST|UST-KATMAN'));
  assert.ok(host.blocks.get('UST').entities.some((e) => e.type === 'INSERT' && e.name === 'ALT'));
  const rows = listXrefs(host);
  assert.deepEqual(rows.map((r) => [r.name, r.depth]), [['UST', 0], ['ALT', 1]]);
  assert.throws(() => detachXref(host, 'ALT'), /iç içe/);
  // ÜST bağlanınca ALT da bağlanır
  const h2 = new CadDocument();
  const prep2 = await prepare(h2, 'UST', { name: 'ust.dxf', path: null, data: enc(ustTxt) });
  applyPrepared(h2, prep2, { attach: true });
  const r = bindXref(h2, 'UST', { type: 'bind' });
  assert.deepEqual(r.bound.sort(), ['ALT', 'UST']);
  assert.ok(h2.layers.has('ALT$0$DUVAR') && h2.layers.has('UST$0$UST-KATMAN'));
  assert.equal([...h2.blocks.values()].some((b) => b._xref), false);
  // ÜST ayrılınca ALT da ayrılır
  xrefTransaction(host, 'ayır', () => ({ changes: detachXref(host, 'UST').changes }));
  assert.equal(host.blocks.has('ALT'), false);
  assert.equal([...host.layers.keys()].some((k) => k.includes('|')), false);
  host.undo();
  assert.ok(host.blocks.get('ALT')?._xref && host.blocks.get('UST')?._xref);
});

test('.vcad: dış referans içeriği, yolu, durumu, bağımlı katmanlar ve XCLIP saklanır', () => {
  const host = new CadDocument();
  attachXref(host, 'PLAN', buildXrefContent(parseDxf(writeDxf2004(planDoc())), 'PLAN', { doc: host }), { path: '..\\m\\plan.dxf', pathType: 'relative', found: 'C:\\p\\m\\plan.dxf', hash: 'abc:1', overlay: true });
  const [id] = host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  host.modifyIds('XCLIP', [id], (e) => { e._xclip = makeClip(e, host.blocks.get('PLAN'), rectPts([0, 0], [3000, 3000])); });
  host.layers.get('PLAN|DUVAR').color = '#abcdef';
  const o = JSON.parse(JSON.stringify(host.toNative()));
  const back = new CadDocument();
  back.loadNative(o, 'p.vcad');
  const x = back.blocks.get('PLAN')._xref;
  assert.equal(x.path, '..\\m\\plan.dxf'); assert.equal(x.found, 'C:\\p\\m\\plan.dxf'); assert.equal(x.overlay, true); assert.equal(x.status, XREF_STATUS.LOADED);
  assert.equal(back.layers.get('PLAN|DUVAR').color, '#abcdef');
  assert.ok(back.blocks.get('PLAN|KAPI')._xdep === 'PLAN');
  const it = [...back.items.values()].find((i) => i.e.type === 'INSERT');
  assert.ok(it.e._xclip);
  assert.ok(it.bbox[2] <= 3000 + 1e-6 && it.bbox[3] <= 3000 + 1e-6, 'kırpılmış çizilir');
});

test('altlık listesi: gömülü resim / PDF aynı palette', () => {
  const d = new CadDocument();
  d.addEntities('r', [
    { type: 'IMAGE', layer: '0', _src: 'data:image/png;base64,AAAA', _name: 'kat.png', position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 10, y: 10 } },
    { type: 'IMAGE', layer: '0', _src: 'data:image/png;base64,AAAA', _name: 'kat.png', position: { x: 50, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 10, y: 10 }, isVisible: false },
    { type: 'IMAGE', layer: '0', _src: 'data:image/jpeg;base64,BBBB', _name: 'tarama.pdf', position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 10, y: 10 } },
  ]);
  const u = listUnderlays(d);
  assert.equal(u.length, 2);
  const png = u.find((x) => x.name === 'kat.png');
  assert.equal(png.count, 2); assert.equal(png.hidden, 1); assert.equal(png.type, 'Resim');
  assert.equal(u.find((x) => x.name === 'tarama.pdf').type, 'PDF');
});

test('sistem değişkenleri ve komut kayıtları', () => {
  assert.equal(getSysvar('VISRETAIN'), 1);
  assert.equal(setSysvar('VISRETAIN', 0), 0);
  setSysvar('VISRETAIN', 1);
  assert.throws(() => setSysvar('XCLIPFRAME', 5), /0, 1 ya da 2/);
  for (const c of ['XREF', 'XR', 'EXTERNALREFERENCES', 'ER', '-XREF', 'XCLIP', 'XC', 'XRELOAD', 'XUNLOAD', 'XDETACH', 'XBIND', 'DISBAGLA']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.DISBAGLA, 'xattach');
  assert.ok(registry.tools.xclip && registry.tools.xrefplace);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (gerileme testleri)

test('geri al / yinele yalnız XREF işleminin dokunduğu blok ve katmanları geri yazar (BLOCK, sembol, katman rengi korunur)', () => {
  const src = parseDxf(writeDxf2004(planDoc()));
  const host = new CadDocument();
  xrefTransaction(host, 'XATTACH', () => { attachXref(host, 'PLAN', buildXrefContent(src, 'PLAN', { doc: host }), {}); return { changes: [] }; });
  const [l1] = host.addEntities('line', [L(0, 0, 100, 100, '0')]);
  // BLOCK komutu (editor.js) gibi: blok tablosu geri al kaydı olmadan değişir, kaynak nesne silinir
  const line = structuredClone(host.items.get(l1).e);
  host.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0, z: 0 }, entities: [line] });
  host.commit('Blok', [{ id: l1, before: structuredClone(line), after: null },
    { id: 'ins1', before: null, after: { type: 'INSERT', layer: '0', name: 'B1', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 } }]);
  host.undo(); host.undo(); host.undo();
  assert.equal(host.blocks.has('PLAN'), false);
  assert.ok(host.blocks.has('B1'), 'sonradan eklenen blok geri almada silinmez');
  host.redo(); host.redo(); host.redo();
  assert.ok(host.blocks.has('PLAN') && host.blocks.has('B1'));
  assert.ok(host.items.get('ins1').prims.length > 0, 'yinelenen ekleme çizilir');
  assert.ok(writeDxf2004(host).includes('\r\nB1\r\n'), 'B1 DXF\'e yazılır');

  // katman: işlemden sonra yapılan renk değişikliği geri almada korunur
  const d = new CadDocument();
  d.addLayer('E', '#ff00ff');
  xrefTransaction(d, 'XATTACH', () => { attachXref(d, 'PLAN', buildXrefContent(src, 'PLAN', { doc: d }), {}); return { changes: [] }; });
  d.layers.get('E').color = '#123456';
  d.undo();
  assert.equal(d.blocks.has('PLAN'), false);
  assert.equal(d.layers.has('PLAN|DUVAR'), false);
  assert.equal(d.layers.get('E').color, '#123456');
  d.redo();
  assert.ok(d.layers.has('PLAN|DUVAR') && d.blocks.has('PLAN'));
  assert.equal(d.layers.get('E').color, '#123456');
  assert.deepEqual([...d.layers.keys()].slice(0, 2), ['0', 'E'], 'katman sırası korunur');
});

test('eski XATTACH blokları (_xref: {file, time}) sıradan blok sayılır: içerik DXF\'e yazılır, palette listelenmez', () => {
  const d = new CadDocument();
  d.blocks.set('XREF_plan', { name: 'XREF_plan', basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 10, 0, '0')], _xref: { file: 'plan.dwg', time: 1 } });
  d.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'XREF_plan', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.equal(xrefBlockWriteInfo(d.blocks.get('XREF_plan'), 'XREF_plan', d), null);
  assert.deepEqual(listXrefs(d), []);
  const db = parseDxf(writeDxf2004(d));
  assert.deepEqual(db.xref.table, []);
  const b = db.blocks.find((x) => x.name === 'XREF_plan');
  assert.equal(b.entities.length, 1, 'gömülü içerik korunur');
  assert.throws(() => unloadXref(d, 'XREF_plan'), /dış referansı yok/);
});

test('XCLIP: çok köşeli sınır (97 köşe, > 1920 karakter) DXF gidiş-dönüşünde korunur', async () => {
  const host = new CadDocument();
  attachXref(host, 'PLAN', buildXrefContent(parseDxf(writeDxf2004(planDoc())), 'PLAN', { doc: host }), { path: 'plan.dxf', file: 'plan.dxf' });
  const [a] = host.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'PLAN', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const ring = [];
  for (let i = 0; i < 97; i++) { const t = (2 * Math.PI * i) / 97; ring.push(5000.123 + 2777.123 * Math.cos(t), 3000.456 + 2777.123 * Math.sin(t)); }
  const clip = makeClip(host.items.get(a).e, host.blocks.get('PLAN'), ring);
  assert.equal(clip.pts.length, 194);
  assert.ok(encodeClip(clip).length > 1920);
  assert.ok(clipFitsXdata(clip));
  host.modifyIds('XCLIP', [a], (e) => { e._xclip = clip; });
  const back = new CadDocument();
  back.load(parseDxf(writeDxf2004(host)), 'x.dxf');
  await new Promise((r) => setTimeout(r, 5));
  const e = [...back.items.values()].map((i) => i.e).find((q) => q.type === 'INSERT' && q.name === 'PLAN');
  assert.ok(e._xclip, 'uzun XCLIP sınırı geri okunur');
  assert.equal(e._xclip.pts.length, 194);
  assert.equal(clipFitsXdata({ pts: Array.from({ length: 600 }, (_, i) => 1234.56789 + i), invert: false, on: true }), false, 'sığmayan sınır algılanır');
});
