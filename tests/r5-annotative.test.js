// Ek açıklama (annotative): ölçek başına konum, açıklayıcı blok / öznitelik / ATTDEF / tarama, pafta başına ANNOALLVISIBLE, ölçek listesi
// değişikliği, SELECTIONANNODISPLAY, CANNOSCALE'in dosyaya yazılması. Belge: docs/features/annoscale.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { loadExtensions } from './roundtrip/harness.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import { registry } from '../src/ext-api.js';
import * as A from '../src/annoscale.js';
import { noteRepMove, resetReps, addRep } from '../src/anno/reps.js';
import { buildMLeader, ensureBalloonBlock, BUILTIN_STYLES } from '../src/mleader.js';
import { applyScaleList } from '../src/anno/scales.js';
import { scaleListOf } from '../src/scalelist.js';
import { annoIns, flagRefs } from '../src/anno/insert.js';
import { otherReps, selAnnoDisplay } from '../src/anno/seldisplay.js';
import { planBlock, planInsert, syncChanges, makeAttdef, attText, commitBlocks } from '../src/block/core.js';
import * as Clip from '../src/clipboard/clip.js';
import { wblockNative, wblockDxf } from '../src/block/wblock.js';
import { planStart, planSave } from '../src/block/bedit.js';
import { installFrom } from '../src/content.js';
import { explodeEntity } from '../src/modify.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { applyGrip } from '../src/griptool.js';
import { serializeBlock, installBlock } from '../src/palettes.js';

await loadExtensions();
const X = await import('../src/ext/annoscale.js');
const near = (a, b, m) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${m || ''} ${a} ≠ ${b}`);
const P = (x, y) => ({ x, y, z: 0 });
const text = (x, y, h = 250) => ({ type: 'TEXT', layer: '0', text: 'YAZI', startPoint: P(x, y), textHeight: h, rotation: 0, styleName: 'Standard' });
const line = () => ({ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(10, 0) });
const first = (d, ty) => [...d.items.values()].find((x) => x.e.type === ty);
function docWith(ents, scale = '1:100') {
  const d = new CadDocument(); A.setCannoscale(d, scale); d.addEntities('x', ents);
  return d;
}
const ed = (d) => ({ doc: d, app: { message() {} }, selectionChanged() {} });

test('Tutamaç yalnız geçerli ölçeğin temsilini taşır; TAŞI hepsini; ANNORESET birleştirir; geri alınır', () => {
  const d = docWith([text(10, 20)]), it = first(d, 'TEXT');
  X.setAnnotative(d, [it.id], true); X.editObjectScales(d, [it.id], { add: ['1:50'] });
  assert.ok(applyGrip(ed(d), { id: it.id, k: 'move', x: 10, y: 20 }, [110, 20]));
  const e = () => first(d, 'TEXT').e;
  near(e().startPoint.x, 110); near(A.displayEntity(d, e(), 50).startPoint.x, 10); near(A.displayEntity(d, e(), 50).textHeight, 125);
  A.setCannoscale(d, '1:50'); near(e().startPoint.x, 10); near(e().textHeight, 125);
  A.setCannoscale(d, '1:100'); near(e().startPoint.x, 110);
  d.transformIds('taşı', [it.id], [1, 0, 0, 1, 5, 5]);
  near(e().startPoint.x, 115); near(A.displayEntity(d, e(), 50).startPoint.x, 15);
  d.transformIds('döndür', [it.id], [0, 1, -1, 0, 0, 0]); // 90°: fark da döner
  near(A.displayEntity(d, e(), 50).startPoint.y - e().startPoint.y, -100);
  assert.equal(X.resetPositions(d, [it.id]), 1); near(A.displayEntity(d, e(), 50).startPoint.y, e().startPoint.y);
  d.undo(); assert.ok(e()._anno.off); d.undo(); d.undo(); d.undo(); d.undo(); d.undo(); // CANNOSCALE ×2 de adımdır
  assert.equal(e()._anno.off, undefined); near(e().startPoint.x, 10);
});

test('Ölçek başına konum: eklenen ölçek geçerli yerinde başlar; tek ölçekli ve geçerli ölçeği desteklemeyen nesne birlikte taşınır', () => {
  const a = { k: 100, scales: ['1:100', '1:50'], off: [[100, 0, 0], [50, 7, 0]] };
  addRep(a, 20); assert.deepEqual(a.off[2], [20, 0, 0]);
  const kOf = (n) => +n.split(':')[1];
  const e0 = { ...text(0, 0), _anno: { paper: { h: 2.5 }, scales: ['1:100'], k: 100 } }, e1 = structuredClone(e0); e1.startPoint.x = 5;
  assert.equal(noteRepMove(e0, e1, kOf), false);
  e0._anno.scales = e1._anno.scales = ['1:50', '1:20']; assert.equal(noteRepMove(e0, e1, kOf), false);
  assert.equal(resetReps(e1), false);
});

test('Açıklayıcı blok: tanım kâğıt boyutunda, ekleme geçerli ölçekte; ölçek değişince öznitelikle birlikte boyutlanır', () => {
  const d = docWith([line(), makeAttdef({ tag: 'NO', pt: [0, 5], height: 250, value: 'A1' })]);
  d.units = 4;
  const p = planBlock(d, { name: 'SEMBOL', base: [0, 0], ids: [...d.items.keys()], annotative: true, units: 4 });
  near(p.def.entities[0].endPoint.x, 0.1); near(p.def.entities[1].textHeight, 2.5);
  near(p.insert.xScale, 100); near(p.insert.attribs[0].textHeight, 250); near(p.insert.attribs[0].startPoint.y, 5);
  d.blocks.set('SEMBOL', p.def); d.commit('blok', p.changes);
  A.setCannoscale(d, '1:50');
  const i = first(d, 'INSERT').e; near(i.xScale, 50); near(i.attribs[0].textHeight, 125); near(i.attribs[0].startPoint.y, 2.5);
  const q = planInsert(d, 'SEMBOL', { pt: [1000, 0], sx: 2 }).insert;
  near(q.xScale, 100); assert.deepEqual(q._anno.scales, ['1:50']); near(q._anno.paper.s, 2); near(q.attribs[0].startPoint.y, 5);
  d.units = 6; near(planInsert(d, 'SEMBOL', { pt: [0, 0] }).insert.xScale, 0.05, 'metre çizimi'); d.units = 4;
  near(planInsert(Object.assign(Object.create(d), { isPaper: true }), 'SEMBOL', { pt: [0, 0] }).insert.xScale, 1, 'pafta');
  // aynalanan blok: işaret korunur
  const id = first(d, 'INSERT').id; d.transformIds('ayna', [id], [-1, 0, 0, 1, 0, 0]); const s = Math.sign(first(d, 'INSERT').e.xScale * first(d, 'INSERT').e.yScale);
  A.setCannoscale(d, '1:200'); const m = first(d, 'INSERT').e; near(Math.abs(m.xScale), 200); assert.equal(Math.sign(m.xScale * m.yScale), s);
  // hızlı ekleme yolları (betik, DIVIDE, ad ile yerleştirme); sıradan bloğa dokunmaz
  const raw = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  near(annoIns(d, raw('SEMBOL')).xScale, 200); assert.deepEqual(annoIns(d, raw('YOK')), raw('YOK'));
  // palet yükü işareti taşır
  const d2 = new CadDocument(); installBlock(d2, serializeBlock(d, 'SEMBOL')); assert.equal(d2.blocks.get('SEMBOL').annotative, true);
});

test('Ek açıklamalı öznitelik: yalnız yazı yüksekliği ölçeklenir; ATTSYNC ölçeği korur', () => {
  const def = makeAttdef({ tag: 'NO', pt: [0, 5], height: 250 }), sabit = makeAttdef({ tag: 'SABIT', pt: [0, 9], height: 300 });
  const d = docWith([def, sabit]); const id = first(d, 'ATTDEF').id;
  assert.equal(X.setAnnotative(d, [id], true), 1); near(first(d, 'ATTDEF').e._anno.paper.h, 2.5);
  const ents = [...d.items.values()].map((x) => structuredClone(x.e));
  d.deleteIds('sil', [...d.items.keys()]); d.blocks.set('K', { name: 'K', basePoint: P(0, 0), entities: [...ents, line()] });
  A.setCannoscale(d, '1:50');
  d.addEntities('ins', planInsert(d, 'K', { pt: [100, 0] }).entities);
  let i = first(d, 'INSERT').e; assert.equal(i.xScale, 1); near(i.attribs[0].textHeight, 125); near(i.attribs[1].textHeight, 300); near(i.attribs[0].startPoint.y, 5);
  A.setCannoscale(d, '1:20'); i = first(d, 'INSERT').e; near(i.attribs[0].textHeight, 50); near(i.attribs[1].textHeight, 300); assert.equal(i.xScale, 1);
  assert.equal(syncChanges(d, 'K').length, 0, 'eşit durumda ATTSYNC değişiklik üretmez');
  const blk = structuredClone(d.blocks.get('K')); blk.entities[0].textHeight = 500;
  const ch = syncChanges(d, 'K', { blk }); near(ch[0].after.attribs[0].textHeight, 100);
  // özniteliği olan sıradan blok ANNOTATIVE ile: öznitelikler; özniteliksiz blok yapılamaz
  d.blocks.set('B', { name: 'B', basePoint: P(0, 0), entities: [line()] });
  const [nid] = d.addEntities('b', planInsert(d, 'B', { pt: [0, 0] }).entities); assert.equal(X.setAnnotative(d, [nid], true), 0);
});

test('Tarama: desen ölçeği kâğıtta sabit, sınır değişmez; dolu tarama uygun değil', () => {
  const h = { type: 'HATCH', layer: '0', patternName: 'ANSI31', solidFill: 0, patternScale: 100, patternAngle: 0, _hatchOrigin: { x: 10, y: 0 }, elevationPoint: P(0, 0),
    definitionLines: [{ angle: Math.PI / 4, base: { x: 20, y: 0 }, offset: { x: -200, y: 200 }, dashLengths: [30, -10] }],
    boundaryPaths: [{ boundaryPathTypeFlag: 2, vertices: [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)], isClosed: true }] };
  const d = docWith([h, { ...structuredClone(h), solidFill: 1, patternName: 'SOLID' }]), ids = [...d.items.keys()];
  assert.equal(X.setAnnotative(d, ids, true), 1);
  A.setCannoscale(d, '1:50'); const e = d.items.get(ids[0]).e, L = e.definitionLines[0];
  near(e.patternScale, 50); assert.deepEqual([L.base.x, L.offset.y, L.dashLengths[0]], [15, 100, 15]); assert.equal(e.boundaryPaths[0].vertices[1].x, 1000);
  d.undo(); near(d.items.get(ids[0]).e.definitionLines[0].offset.y, 200);
});

test('ANNOALLVISIBLE pafta başınadır; pencerede ölçek boyutu ve ayrı konum; ızgara payı ayrı konumu kapsar', () => {
  const d = docWith([text(0, 0)]), it = first(d, 'TEXT'); X.setAnnotative(d, [it.id], true); X.editObjectScales(d, [it.id], { add: ['1:50'] });
  applyGrip(ed(d), { id: it.id, k: 'move', x: 0, y: 0 }, [900, 0]);
  const vp = () => ({ height: 100, viewHeight: 2000, width: 100, viewportCenter: P(0, 0), displayCenter: P(0, 0) }); // 1:20 (desteklenmiyor)
  const L1 = { name: 'P1', entities: [], viewports: [vp()] }, L2 = { name: 'P2', entities: [], viewports: [vp()] }; d.layouts = [L1, L2];
  const cur = () => first(d, 'TEXT'), see = (L) => !!A.annoViewOf(d, { vpN: 20, vp: L.viewports[0] })(cur());
  assert.deepEqual([see(L1), see(L2)], [true, true]);
  A.setAllVis(d, L1, 0); assert.deepEqual([see(L1), see(L2), A.cfgOf(d).allVis], [false, true, 1]);
  A.setAllVis(d, null, 0); assert.deepEqual([see(L1), see(L2)], [false, true], 'model değişince pafta görünümü korunur');
  A.setAllVis(d, null, 1);
  const v = A.annoViewOf(d, { vpN: 50, vp: L1.viewports[0] }), r = v(cur());
  assert.ok(r.bbox[0] < 100 && cur().bbox[0] > 800); assert.ok(v.pad() >= 900);
});

test('Ölçek listesi: ad değişikliği ve silme nesnelere yansır, tek adımda geri alınır', () => {
  const d = new CadDocument(); d._scaleList = [{ name: '1:100', paper: 1, drawing: 100 }, { name: 'Detay', paper: 1, drawing: 30 }, { name: 'Plan', paper: 1, drawing: 75 }];
  A.setCannoscale(d, '1:100'); d.addEntities('x', [text(0, 0)]); const id = first(d, 'TEXT').id;
  X.setAnnotative(d, [id], true); X.editObjectScales(d, [id], { add: ['Detay', 'Plan'] });
  const n = applyScaleList(d, [{ name: '1:100', paper: 1, drawing: 100 }, { name: 'Büyük', paper: 1, drawing: 30 }], [['1:100', '1:100'], ['Detay', 'Büyük']]);
  assert.equal(n, 1); const s = () => first(d, 'TEXT').e._anno.scales;
  assert.deepEqual(s(), ['1:100', 'Büyük', '1:75']); assert.ok(A.supportsN(d, first(d, 'TEXT').e, 30)); assert.ok(A.supportsN(d, first(d, 'TEXT').e, 75));
  d.undo(); assert.deepEqual(s(), ['1:100', 'Detay', 'Plan']); assert.equal(d._scaleList.length, 3); d.redo(); assert.equal(d._scaleList.length, 2);
  // değeri değişen ölçek
  applyScaleList(d, [{ name: '1:100', paper: 1, drawing: 100 }, { name: 'Büyük', paper: 1, drawing: 40 }], [['1:100', '1:100'], ['Büyük', 'Büyük']]);
  assert.ok(A.supportsN(d, first(d, 'TEXT').e, 40)); near(first(d, 'TEXT').e.textHeight, 250);
});

test('SELECTIONANNODISPLAY: seçili nesnenin yalnız öteki temsilleri', () => {
  const d = docWith([text(0, 0), text(0, 900)]), ids = [...d.items.keys()]; X.setAnnotative(d, ids, true); X.editObjectScales(d, [ids[0]], { add: ['1:50', '1:20'] });
  const r = otherReps(d, new Set(ids)); assert.equal(r.order.length, 2); assert.equal(r.layers, d.layers);
  selAnnoDisplay.on = 0; assert.equal(otherReps(d, new Set(ids)), null); selAnnoDisplay.on = 1; assert.equal(otherReps(d, new Set()), null);
});

// ---------------------------------------------------------------- dosya
registry.loadHooks.push((db, doc) => { X.afterDxfLoad(doc); });
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function open(data, name = 'a.dxf') {
  const b = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), name);
  return d;
}
/** Yinelenen tutamaç / boşta işaretçi yok */
function audit(txt) {
  const S = parseSource(txt), h = new Set(), bad = [];
  for (const r of S.recs) if (r.h) { if (h.has(r.h)) bad.push('yinelenen ' + r.h); h.add(r.h); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) if ((S.code[k] >= 320 && S.code[k] <= 369) || S.code[k] === 1005) { const x = S.vl[k].trim().toUpperCase().replace(/^0+(?=.)/, ''); if (x !== '0' && !h.has(x)) bad.push(`${r.type} ${S.code[k]} → ${x}`); }
  assert.deepEqual(bad, []);
}
const recs = (txt, type) => { const S = parseSource(txt); return S.recs.filter((r) => r.type === type).map((r) => { const o = []; for (let k = r.s; k < r.e; k++) o.push([S.code[k], S.vl[k].trim()]); return o; }); };
const val = (r, c) => r.find((p) => p[0] === c)?.[1];
/** Dosyadaki CANNOSCALE; ACAD_SCALELIST'te kaydı ve tutamaç tohumu da denetlenir */
function cannoIn(txt) {
  audit(txt);
  const D = recs(txt, 'DICTIONARY'), ent = (r, k) => { const i = r.findIndex((p) => p[0] === 3 && p[1].toUpperCase() === k); return i < 0 ? null : r[i + 1][1]; };
  const byH = (l, h) => l.find((r) => val(r, 5) === h), vd = byH(D, ent(D[0], 'ACDBVARIABLEDICTIONARY')), v = vd && byH(recs(txt, 'DICTIONARYVAR'), ent(vd, 'CANNOSCALE'));
  if (!v) return null;
  const sl = byH(D, ent(D[0], 'ACAD_SCALELIST')), sc = recs(txt, 'SCALE').find((r) => val(r, 300) === val(v, 1));
  assert.ok(sc && sl.some((p) => p[1] === val(sc, 5)), 'SCALE kaydı listede'); assert.equal(val(v, 330), val(vd, 5));
  const seed = parseInt(/\$HANDSEED\r?\n *5\r?\n *([0-9A-F]+)/.exec(txt)[1], 16);
  assert.ok(parseSource(txt).recs.every((r) => !r.h || parseInt(r.h, 16) < seed), 'HANDSEED');
  assert.equal(D[0].filter((p) => p[0] === 3 && p[1].toUpperCase() === 'ACDBVARIABLEDICTIONARY').length, 1);
  return val(v, 1);
}

test('CANNOSCALE dosyaya yazılır: tam yazım, kaynak yaması (sözlüksüz ve sözlüklü kaynak); ek açıklama ayarı yoksa dosya değişmez', () => {
  const plain = new CadDocument(); plain.addEntities('x', [line()]); const bare = writeDxf2004(plain); assert.equal(cannoIn(bare), null);
  const d = docWith([line()], '1:50'), full = writeDxf2004(d); assert.equal(cannoIn(full), '1:50');
  const r = open(full); assert.equal(A.cfgOf(r).cur, '1:50', 'nesne olmadan da okunur');
  A.setCannoscale(r, '1:20');
  for (const o of [{}, { patch: false }]) assert.equal(cannoIn(writeDxf2004(r, o)), '1:20', JSON.stringify(o));
  const b = open(bare); A.setCannoscale(b, '1:25'); b.addEntities('y', [line()]);
  for (const o of [{}, { patch: false }]) assert.equal(cannoIn(writeDxf2004(b, o)), '1:25', 'sözlüksüz ' + JSON.stringify(o));
  // listede olmayan özel oran
  const c = docWith([line()], '1:33'); assert.equal(cannoIn(writeDxf2004(c)), A.cfgOf(c).cur);
});

test('AutoCAD örnek dosyası: CANNOSCALE değişikliği yamada yalnız ilgili kaydı değiştirir, öteki değişkenler kalır', () => {
  const src = fs.readFileSync(fileURLToPath(new URL('../samples/example_2000.dxf', import.meta.url))), txt = src.toString('utf8');
  const was = cannoIn(txt); assert.ok(was);
  const d = open(src), vars = (t) => recs(t, 'DICTIONARYVAR').map((r) => [val(r, 330), val(r, 5), val(r, 1)]).filter((x) => x[0] !== '2D' && x[2] !== '1:50' && x[2] !== was).sort().join(';'); // 2D: şablonun kendi sözlüğü
  assert.ok(A.curN(d) > 0);
  A.setCannoscale(d, '1:50');
  for (const o of [{}, { patch: false }]) { const t = writeDxf2004(d, o); assert.equal(cannoIn(t), '1:50'); assert.equal(vars(t), vars(txt)); }
});

test('DXF gidiş-dönüş: açıklayıcı blok, ek açıklamalı öznitelik, tarama ve ölçek başına konum', () => {
  const d = docWith([text(0, 0), text(0, 500)]), ids = [...d.items.keys()]; X.setAnnotative(d, ids, true); X.editObjectScales(d, [ids[0]], { add: ['1:50'] });
  applyGrip(ed(d), { id: ids[0], k: 'move', x: 0, y: 0 }, [77, 0]);
  d.blocks.set('S', { name: 'S', basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(3, 0) }], annotative: true, explodable: false });
  d.addEntities('i', planInsert(d, 'S', { pt: [5, 5] }).entities);
  for (const o of [{}, { patch: false }]) {
    const r = open(writeDxf2004(d, o)), e = [...r.items.values()].map((x) => x.e).find((x) => x._anno?.off);
    near(e.startPoint.x, 77); near(A.displayEntity(r, e, 50).startPoint.x, 0);
    assert.equal(r.blocks.get('S').annotative, true); assert.equal(r.blocks.get('S').explodable, false);
    A.setCannoscale(r, '1:50'); near(first(r, 'INSERT').e.xScale, 50);
    r.blocks.set('S', { ...r.blocks.get('S'), annotative: undefined }); // işaret kaldırılır (yama ve tam yazım)
    for (const q of [{}, { patch: false }]) { const z = open(writeDxf2004(r, q)); assert.ok(!z.blocks.get('S').annotative); assert.equal(z.blocks.get('S').explodable, false); }
  }
});

test('DWG: dosyanın geçerli ölçeği okunur', () => {
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
    const d = open(fs.readFileSync(fileURLToPath(new URL(`../samples/${f}`, import.meta.url))), f);
    assert.ok(d.items.size > 0); assert.equal(d._nat?.canno, '1:1'); assert.equal(A.cfgOf(d).cur, '1:1');
  }
});

test('DXF gidiş-dönüş: ek açıklamalı ATTDEF tanımda kâğıt oranını korur; yeni ekleme doğru boyda', () => {
  const d = docWith([makeAttdef({ tag: 'NO', pt: [0, 5], height: 250 })]), id = [...d.items.keys()][0]; X.setAnnotative(d, [id], true);
  d.blocks.set('K', { name: 'K', basePoint: P(0, 0), entities: [structuredClone(d.items.get(id).e), line()] }); d.deleteIds('sil', [id]);
  d.addEntities('i', planInsert(d, 'K', { pt: [5, 5] }).entities); A.setCannoscale(d, '1:50');
  for (const o of [{}, { patch: false }]) {
    const r = open(writeDxf2004(d, o)), i = first(r, 'INSERT').e; assert.equal(i._anno?.att, 1); near(attText(i.attribs[0]).textHeight, 125);
    near(r.blocks.get('K').entities.find((e) => e.type === 'ATTDEF')._anno.k, 100);
    near(planInsert(r, 'K', { pt: [0, 0] }).insert.attribs[0].textHeight, 125);
    A.setCannoscale(r, '1:20'); near(attText(first(r, 'INSERT').e.attribs[0]).textHeight, 50); near(first(r, 'INSERT').e.xScale, 1);
  }
});

// ---------------------------------------------------------------- bağımsız inceleme (regresyon)
test('Ölçek listesi: iki ölçeğin değeri yer değiştirince ayrı konumlar karışmaz; nesne değişmese de adım geri alınır', () => {
  const L = (a, b) => [{ name: 'A', paper: 1, drawing: a }, { name: 'B', paper: 1, drawing: b }, { name: '1:100', paper: 1, drawing: 100 }];
  const d = new CadDocument(); d._scaleList = L(30, 40); A.setCannoscale(d, '1:100');
  d.addEntities('x', [{ ...text(0, 0), _anno: { paper: { h: 2.5 }, scales: ['1:100', 'A', 'B'], k: 100, off: [[100, 0, 0], [30, 3, 0], [40, 4, 0]] } }]);
  applyScaleList(d, L(40, 30), ['A', 'B', '1:100'].map((x) => [x, x]));
  near(A.displayEntity(d, first(d, 'TEXT').e, 40).startPoint.x, 3); near(A.displayEntity(d, first(d, 'TEXT').e, 30).startPoint.x, 4);
  const q = new CadDocument(); applyScaleList(q, L(30, 40)); assert.equal(q._scaleList.length, 3); q.undo(); assert.equal(q._scaleList, undefined);
});

test('Açıklayıcı blok: dünya sıfırına denk gelen öznitelik de taşınır; tanımdaki kesik çizgili tarama kâğıda iner', () => {
  const d = new CadDocument(); A.setCannoscale(d, '1:100');
  d.blocks.set('S', { name: 'S', basePoint: P(0, 0), entities: [line(), makeAttdef({ tag: 'NO', pt: [0, 5], height: 2.5, value: 'A' })], annotative: true });
  d.addEntities('i', planInsert(d, 'S', { pt: [0, -500] }).entities); near(first(d, 'INSERT').e.attribs[0].startPoint.y, 0);
  A.setCannoscale(d, '1:50'); near(first(d, 'INSERT').e.attribs[0].startPoint.y, -250);
  const h = { type: 'HATCH', layer: '0', patternName: 'DASH', solidFill: 0, patternScale: 50, patternAngle: 0, definitionLines: [{ angle: 0, base: P(0, 0), offset: { x: 0, y: 100 }, dashLengths: [50, -25] }], boundaryPaths: [{ boundaryPathTypeFlag: 2, vertices: [P(0, 0), P(500, 0), P(500, 500)], isClosed: true }] };
  const [id] = d.addEntities('h', [h]), D = planBlock(d, { name: 'T', base: [0, 0], ids: [id], annotative: true }).def.entities[0];
  near(D.definitionLines[0].offset.y, 2); assert.deepEqual(D.definitionLines[0].dashLengths, [1, -0.5]);
});

test('Blok açıklayıcı olarak (ve geri) yeniden tanımlanınca model, pafta ve iç içe eklemeler boyutunu korur; tek adımda geri alınır', () => {
  const d = new CadDocument(); A.setCannoscale(d, '1:100');
  const L = () => ({ ...line(), endPoint: P(300, 0) }), ins = (name) => planInsert(d, name, { pt: [1000, 0] }).insert;
  d.blocks.set('S', { name: 'S', basePoint: P(0, 0), entities: [L()] }); d.blocks.set('DIS', { name: 'DIS', basePoint: P(0, 0), entities: [ins('S')] });
  const [a, b] = d.addEntities('i', [ins('S'), ins('DIS')]); d.layouts = [{ name: 'P', entities: [ins('S')], viewports: [] }];
  const w = () => [d.items.get(a), d.items.get(b), [...d.paperDoc(d.layouts[0]).items.values()][0]].map((x) => Math.round((x.bbox[2] - x.bbox[0]) * 1e6) / 1e6);
  const redef = (annotative) => {
    const [id] = d.addEntities('l', [L()]), p = planBlock(d, { name: 'S', base: [0, 0], ids: [id], annotative, redefine: true, objects: 'delete' });
    const f = flagRefs(d, 'S', p.before.annotative, p.def.annotative);
    commitBlocks(d, 'Blok', [{ name: 'S', before: p.before, after: p.def }, ...f.blocks], [...p.changes, ...(f.linked.get(d) || [])], { linked: f.linked });
  };
  assert.deepEqual(w(), [300, 300, 300]);
  redef(true); assert.deepEqual(w(), [300, 300, 300]); assert.ok(d.items.get(a).e._anno);
  A.setCannoscale(d, '1:50'); assert.deepEqual(w(), [150, 300, 300]); d.undo();
  redef(false); assert.deepEqual(w(), [300, 300, 300]); assert.equal(d.items.get(a).e._anno, undefined); near(d.items.get(a).e.xScale, 1);
  d.undo(); d.undo(); assert.ok(d.blocks.get('S').annotative); assert.deepEqual(w(), [300, 300, 300]);
  d.undo(); d.undo(); assert.ok(!d.blocks.get('S').annotative); assert.deepEqual(w(), [300, 300, 300]);
});

test('DXF: çok öznitelikli ve çok ölçekli, ayrı konumlu nesnenin ek açıklama verisi kaybolmaz; sığmayan kayıtta önce konumlar düşer', () => {
  const d = new CadDocument(); A.setCannoscale(d, '1:100');
  const ents = [line()]; for (let i = 0; i < 40; i++) { const a = makeAttdef({ tag: 'ETIKET_' + i, pt: [0, i], height: 250, value: 'A' }); A.makeAnno(d, a); ents.push(a); }
  d.blocks.set('S', { name: 'S', basePoint: P(0, 0), entities: ents }); d.addEntities('i', planInsert(d, 'S', { pt: [0, 0] }).entities);
  const [id] = d.addEntities('t', [text(0, 0)]); X.setAnnotative(d, [id], true);
  const many = (n) => { const o = { paper: { h: 2.5 }, k: 100, scales: ['1:100', ...Array.from({ length: n - 1 }, (_, i) => `1:${1001 + i}`)] }; o.off = o.scales.map((s, i) => [+s.slice(2), 1234.56789 * i, 987.654321 * i]); return o; };
  d.modifyIds('o', [id], (e) => { e._anno = many(40); });
  const r = open(writeDxf2004(d)); assert.equal(Object.keys(first(r, 'INSERT').e._anno.paper).length, 40);
  assert.equal(first(r, 'TEXT').e._anno.scales.length, 40); assert.equal(first(r, 'TEXT').e._anno.off.length, 40);
  const back = (e) => { const o = text(0, 0); A.ANNO_XKEYS.forEach((_, k) => { const p = A.annoXdataPart(e, k, d); if (p) { assert.ok(p.length <= 255); A.annoXdataSet(o, p, k); } }); return o._anno; };
  const x = back({ ...text(0, 0), _anno: many(100) }); assert.equal(x.scales.length, 100); assert.equal(x._o, undefined);
  const y = many(199); y.scales = [...y.scales.slice(1).map((s) => s + '0000'), '1:100']; y.scales.push(...Array.from({ length: 200 }, (_, i) => `1:${200001 + i}`)); assert.deepEqual(back({ ...text(0, 0), _anno: y }).scales, ['1:100'], 'yazıldığı ölçek kalır');
});

test('DXF: "1:N" biçiminde olmayan CANNOSCALE okunur ve ölçek değişmedikçe dosyada kalır', () => {
  const d = new CadDocument(); d._scaleList = [{ name: 'Büyük', paper: 1, drawing: 30 }, { name: '1:50', paper: 1, drawing: 50 }]; A.setCannoscale(d, 'Büyük'); d.addEntities('x', [line()]);
  const r = open(writeDxf2004(d)); assert.equal(A.cfgOf(r).cur, 'Büyük'); near(A.curN(r), 30);
  r.addEntities('z', [line()]); for (const o of [{}, { patch: false }]) assert.equal(open(writeDxf2004(r, o))._nat.scales.length, 2, 'varsayılan ölçekler dosyaya eklenmez');
  A.cfgRef(r).auto = 0; r.addEntities('y', [line()]);
  for (const o of [{}, { patch: false }]) { const z = open(writeDxf2004(r, o)); assert.equal(z._nat.canno, 'Büyük'); assert.equal(z._nat.scales.find((s) => s.name === 'Büyük').drawing, 30); }
  A.setCannoscale(r, '1:50'); const z = open(writeDxf2004(r)); assert.equal(z._nat.canno, '1:50'); z._scaleList = structuredClone(d._scaleList); A.setCannoscale(z, 'Büyük'); assert.equal(open(writeDxf2004(z))._nat.canno, 'Büyük');
});

// ---------------------------------------------------------------- ikinci bağımsız inceleme (regresyon)
const twoReps = () => ({ ...text(0, 0), _anno: { paper: { h: 2.5 }, scales: ['1:100', '1:50'], k: 100, off: [[100, 0, 0], [50, -500, 0]] } });
const paste = (from, to, ids) => { Clip.commitPaste(to, Clip.planPaste(to, Clip.decodeClip(Clip.encodeClip(Clip.buildClip(from, ids)).text)), [0, 0], 'yapıştır'); return [...to.items.values()].at(-1).e; };

test('Yapıştırma: mm → m çiziminde ölçek başına konum çevrilir; hedefte olmayan ya da başka orana ait ölçek adı 1:N olur', () => {
  const d = docWith([twoReps()]), m = new CadDocument(); m.units = 6; A.setCannoscale(m, '1:100');
  const e = paste(d, m, [...d.items.keys()]); near(e.textHeight, 0.25); near(A.displayEntity(m, e, 50).startPoint.x, -0.5); near(A.displayEntity(m, e, 50).textHeight, 0.125);
  const s = new CadDocument(); s._scaleList = [{ name: 'Detay', paper: 1, drawing: 30 }, { name: '1:100', paper: 1, drawing: 100 }]; A.setCannoscale(s, 'Detay');
  const [id] = s.addEntities('x', [text(0, 0, 75)]); X.setAnnotative(s, [id], true);
  const t1 = docWith([]), a = paste(s, t1, [id]); assert.deepEqual(a._anno.scales, ['1:30']); near(a._anno.paper.h, 2.5);
  const t2 = new CadDocument(); t2._scaleList = [{ name: 'Detay', paper: 1, drawing: 40 }, { name: 'Otuz', paper: 1, drawing: 30 }]; A.setCannoscale(t2, 'Otuz');
  const b = paste(s, t2, [id]); assert.deepEqual(b._anno.scales, ['Otuz']); near(b.textHeight, 75);
});

test('WBLOCK: özel ölçek .vcad ve DXF çıktısında kalır; açıklayıcı blok metre çiziminden kâğıt mm olarak çıkar; tasarım merkezi aynı boyda ekler', () => {
  const d = new CadDocument(); d._scaleList = [{ name: 'Detay', paper: 1, drawing: 30 }, { name: '1:100', paper: 1, drawing: 100 }]; A.setCannoscale(d, 'Detay');
  const [id] = d.addEntities('x', [text(0, 0, 75)]); X.setAnnotative(d, [id], true);
  const w = wblockNative(d, { source: 'objects', ids: [id] }).native, v = new CadDocument(); v.loadNative(structuredClone(w), 'w.vcad');
  for (const r of [v, open(wblockDxf(w))]) { const e = first(r, 'TEXT').e; near(A.curN(r), 30); assert.ok(A.supportsN(r, e, 30)); near(e.textHeight, 75); near(e._anno.paper.h, 2.5); }
  const m = new CadDocument(); m.units = 6; A.setCannoscale(m, '1:100'); m.addEntities('l', [{ ...line(), endPoint: P(0.3, 0) }]);
  m.blocks.set('S', planBlock(m, { name: 'S', base: [0, 0], ids: [...m.items.keys()], annotative: true }).def);
  assert.equal(wblockNative(m, { source: 'block', name: 'S' }).native.units, 4);
  const q = new CadDocument(); q.units = 6; A.setCannoscale(q, '1:100'); installFrom(q, m, 'S'); near(planInsert(q, 'S', { pt: [0, 0] }).insert.xScale, 0.1);
  const mm = docWith([]); installFrom(mm, m, 'S'); near(planInsert(mm, 'S', { pt: [0, 0] }).insert.xScale, 100);
});

test('Ek açıklamalı öznitelik: mm biriminde tanımlı blok metre çiziminde doğru kâğıt boyunda; ATTSYNC bozmaz', () => {
  const s = new CadDocument(); A.setCannoscale(s, '1:100'); const a = makeAttdef({ tag: 'NO', pt: [0, 5], height: 250 }); A.makeAnno(s, a);
  const d = new CadDocument(); d.units = 6; A.setCannoscale(d, '1:50'); d.blocks.set('K', { name: 'K', units: 4, basePoint: P(0, 0), entities: [a, line()] });
  d.addEntities('i', [planInsert(d, 'K', { pt: [0, 0] }).insert]); const i = first(d, 'INSERT').e;
  near(i.xScale, 0.001); near(i._anno.paper['t:NO'], 2.5); near(attText(i.attribs[0]).textHeight, 0.125); assert.equal(syncChanges(d, 'K').length, 0);
});

test('BEDIT: başka ölçekte açılan (ve oturumda ölçeği değişen) blok düzenlenmeden kaydedilince değişmez', () => {
  const d = docWith([]); d.blocks.set('S', { name: 'S', basePoint: P(0, 0), entities: [line()], annotative: true });
  const tx = text(0, 50), at = makeAttdef({ tag: 'NO', pt: [0, 5], height: 250 }); A.makeAnno(d, tx); A.makeAnno(d, at);
  d.blocks.set('K', { name: 'K', basePoint: P(0, 0), entities: [planInsert(d, 'S', { pt: [0, 0] }).insert, tx, at] });
  const [id] = d.addEntities('i', [planInsert(d, 'K', { pt: [7, 7], sx: 2 }).insert]); A.setCannoscale(d, '1:50');
  const st = planStart(d, 'K', { ins: d.items.get(id).e }); d.commit('bedit', st.changes); A.setCannoscale(d, '1:20');
  d.transformIds('taşı', st.session.ids, [1, 0, 0, 1, 3, 0]);
  const [i, x, a] = planSave(d, st.session).def.entities;
  near(i.xScale, 100); near(x.textHeight, 250); near(x._anno.paper.h, 2.5); near(a.textHeight, 250); near(a._anno.paper.h, 2.5); near(a._anno.k, 100);
});

test('Geçerli ölçeği desteklemeyen nesnenin kopyası boyunu korur; EXPLODE sonrası eski ölçek konumu kaymaya yol açmaz', () => {
  const d = new CadDocument(), n = d.toNative(); n.entities = [{ ...text(0, 0, 125), _anno: { paper: { h: 2.5 }, scales: ['1:50'], k: 50 } }]; d.loadNative(n, 'a.vcad'); A.setCurRaw(d, '1:1', 1);
  const [id] = d.items.keys(), [c] = d.transformIds('kopya', [id], [2, 0, 0, 2, 10, 0], true); near(d.items.get(c).e.textHeight, 250); near(d.items.get(c).e._anno.paper.h, 5);
  const q = docWith([], '1:50'); q.blocks.set('K', { name: 'K', basePoint: P(0, 0), entities: [twoReps()] });
  q.addEntities('p', explodeEntity(q, planInsert(q, 'K', { pt: [0, 0] }).insert)); near(first(q, 'TEXT').e.textHeight, 250);
  A.setCannoscale(q, '1:100'); near(first(q, 'TEXT').e.startPoint.x, 0);
});

test('DWG kaydı: açıklayıcı blok işareti eklemeden geri kurulur, yeni ekleme geçerli ölçekte gelir', () => {
  const d = docWith([]); d.blocks.set('S', { name: 'S', basePoint: P(0, 0), entities: [line()], annotative: true }); d.addEntities('i', [planInsert(d, 'S', { pt: [5, 5] }).insert]);
  const b = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib, backend: 'js', dwgType: Dwg_File_Type.DWG }).bytes, r = open(b, 'a.dwg');
  assert.equal(r.blocks.get('S').annotative, true); near(planInsert(r, 'S', { pt: [0, 0] }).insert.xScale, 100);
});

test('Ölçek listesi: geçerli ölçek yeniden adlandırılınca CANNOSCALE yeni adı alır, dosyaya o ad yazılır; geri alınır', () => {
  const d = docWith([text(0, 0)]), id = first(d, 'TEXT').id;
  X.setAnnotative(d, [id], true); A.setCannoscale(d, '1:50');
  applyScaleList(d, scaleListOf(d).map((s) => (s.name === '1:50' ? { ...s, name: 'Detay' } : s)), [['1:50', 'Detay']]);
  assert.equal(A.cfgOf(d).cur, 'Detay'); near(A.curN(d), 50); near(first(d, 'TEXT').e.textHeight, 125);
  assert.equal(cannoIn(writeDxf2004(d)), 'Detay'); assert.equal(A.cfgOf(open(writeDxf2004(d))).cur, 'Detay');
  d.undo(); assert.equal(A.cfgOf(d).cur, '1:50'); d.redo(); assert.equal(A.cfgOf(d).cur, 'Detay');
  // değeri de değişirse geçerli ölçek eski oranında kalır
  applyScaleList(d, scaleListOf(d).map((s) => (s.name === 'Detay' ? { ...s, name: 'Ayrıntı', drawing: 60 } : s)), [['Detay', 'Ayrıntı']]);
  assert.equal(A.cfgOf(d).cur, '1:50'); near(A.curN(d), 50);
});

test('XDATA: ^ ve \\U+ içeren ölçek adı DXF kaçışı sayılıp ek açıklama verisini bozmaz', () => {
  for (const nm of ['^Jx', 'x\\U+0130b', 'c\\P "q"']) {
    const d = docWith([text(0, 0)]); d._scaleList = [...scaleListOf(d), { name: nm, paper: 1, drawing: 75 }];
    X.setAnnotative(d, [first(d, 'TEXT').id], true); A.setCannoscale(d, nm);
    const x = A.ANNO_XKEYS.map((_, k) => A.annoXdataPart(first(d, 'TEXT').e, k, d)).filter(Boolean).join('');
    assert.ok(!/\^|\\U\+/.test(x), x);
    const d2 = open(writeDxf2004(d));
    assert.deepEqual(first(d2, 'TEXT').e._anno?.scales, ['1:100', nm]); near(first(d2, 'TEXT').e._anno.paper.h, 2.5);
  }
});

test('AIOBJECTSCALEADD / AIOBJECTSCALEREMOVE diyalogsuz geçerli ölçeği ekler / çıkarır; -OBJECTSCALE istemleri; CANNOSCALEVALUE', () => {
  const d = docWith([text(0, 0)]), id = first(d, 'TEXT').id, sc = () => first(d, 'TEXT').e._anno.scales;
  X.setAnnotative(d, [id], true); A.setCannoscale(d, '1:50', { auto: 0 });
  const prompts = [], E = { doc: d, sel: new Set([id]), app: { message() {} }, setPrompt: (p) => prompts.push(p), finishTool() { E.done = true; } };
  const run = (c) => { const n = registry.commands[c]; return registry.actions[n] ? registry.actions[n](E) : registry.tools[n](E); };
  run('AIOBJECTSCALEADD'); assert.deepEqual(sc(), ['1:100', '1:50']);
  run('AIOBJECTSCALEREMOVE'); assert.deepEqual(sc(), ['1:100']);
  let T = run('-OBJECTSCALE'); assert.match(prompts.at(-1), /\[Ekle\/Sil\/\?\] <Ekle>:$/);
  T.finish(); assert.match(prompts.at(-1), /eklenecek/); assert.equal(T.onValue('abc'), true); assert.ok(!E.done);
  T.onValue('1/20'); assert.ok(E.done); assert.deepEqual(sc(), ['1:100', '1:20']);
  T = run('-OBJECTSCALE'); T.onValue('Sil'); T.onValue('1:100'); assert.deepEqual(sc(), ['1:20']);
  T = run('-OBJECTSCALE'); T.onValue('D'); T.onValue('1:20'); assert.deepEqual(sc(), ['1:20'], 'son ölçek kalır');
  d.undo(); assert.deepEqual(sc(), ['1:100', '1:20']);
  assert.equal(registry.sysvars.CANNOSCALEVALUE.readOnly, true);
});

test('DWG (R2000) kaydında blok eklemesine dönüşen ölçü ek açıklamalı ekleme sayılmaz: ölçek değişince büyümez', () => {
  const dim = { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 0), definitionPoint: P(5000, 800), text: '', _dimTxt: 250, _dimAsz: 250, _prec: 0 };
  const d = docWith([dim]); X.setAnnotative(d, [first(d, 'DIMENSION').id], true);
  const b = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib, backend: 'js', dwgType: Dwg_File_Type.DWG }).bytes, r = open(b, 'a.dwg');
  const e = () => [...r.items.values()][0].e;
  assert.equal(e()._anno, undefined);
  A.setCannoscale(r, '1:50'); A.setCannoscale(r, '1:100');
  if (e().type === 'INSERT') assert.equal(e().xScale, 1);
});

test('Ölçek listesi: kaynağı DXF olan çizimde yeniden adlandırılan geçerli ölçek dosyaya yeni adıyla yazılır', () => {
  const src = open(fs.readFileSync(fileURLToPath(new URL('../samples/example_2000.dxf', import.meta.url))));
  const cur = A.cfgOf(src).cur, l = scaleListOf(src);
  assert.ok(l.some((s) => s.name === cur), cur);
  applyScaleList(src, l.map((s) => (s.name === cur ? { ...s, name: 'Detay' } : s)), l.map((s) => [s.name, s.name === cur ? 'Detay' : s.name]));
  const txt = writeDxf2004(src);
  assert.equal(cannoIn(txt), 'Detay'); near(A.curN(open(txt)), A.curN(src));
});

test('Ölçek listesi: ayarında 1:N kaydı olmayan çizimde geçerli ölçeğin değeri değişince ölçek nesnelerle birlikte eski değerinde kalır', () => {
  const d = new CadDocument(); const [id] = d.addEntities('x', [text(0, 0)]); X.setAnnotative(d, [id], true);
  assert.equal(d.annoscale.n, undefined);
  const l = scaleListOf(d).map((s) => (s.name === '1:100' ? { ...s, drawing: 120 } : s));
  applyScaleList(d, l, l.map((s) => [s.name, s.name]));
  near(A.curN(d), 100);
  d.modifyIds('taşı', [id], (e) => { e.startPoint.x += 1; }); near(first(d, 'TEXT').e.textHeight, 250);
});

test('XDATA: ^ içeren ölçü soneki ve balon özniteliği DXF kaçışı sayılıp ölçünün / MLEADER\'ın ek açıklama verisini düşürmez', () => {
  const d = docWith([{ ...line(), endPoint: P(5000, 0) }]), u = first(d, 'LINE').e.uid; ensureBalloonBlock(d);
  const st = Object.values(BUILTIN_STYLES).find((s) => s.kind === 'block');
  const dim = { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 0), definitionPoint: P(5000, 800), text: '', _dimTxt: 250, _dimAsz: 250, _prec: 0, _suffix: 'x^J', _dassoc: { v: 1, r: [{ u, s: 'e', i: 0 }, { u, s: 'e', i: 1 }] } };
  const ml = buildMLeader({ landing: [1000, 1000], leaders: [[[0, 0]]], style: st, attrs: { NO: 'A^J\\U+0041' }, h0: 250, props: { layer: '0' }, blocks: d.blocks });
  X.setAnnotative(d, d.addEntities('x', [dim, ml]), true);
  const r = open(writeDxf2004(d)), D = first(r, 'DIMENSION').e, M = first(r, 'MULTILEADER').e;
  assert.equal(D._suffix, 'x^J'); near(D._anno.paper.txt, 2.5);
  assert.equal(M._ml.attrs.NO, 'A^J\\U+0041'); near(M._anno.paper.h, 2.5);
});
