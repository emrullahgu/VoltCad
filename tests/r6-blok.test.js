// r6-blok — Blok komutları: BYBLOCK / katman 0 kalıtımı, sabit öznitelik, ATTDISP, -INSERT / MINSERT, ATTREQ / ATTDIA,
// -BLOCK, BASE, RENAME, -PURGE, BCOUNT; betikten INSERT. Belge: docs/features/blocks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';
import { makeAttdef, planInsert } from '../src/block/core.js';
import { INSERT_KW_SETS } from '../src/block/inserttool.js';
import { matchKeyword } from '../src/prompt.js';
import { explodeEntity } from '../src/modify.js';
import { attribsFor } from '../src/palettes.js';
import { keywordConflicts } from '../src/prompt.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { dsState } from '../src/dimstyle.js';
import '../src/ext/actrec.js';
import '../src/ext/dimstyle.js';
import { BLOCK_KW_SETS, renameAny, countBlocks } from '../src/ext/blockcmds.js';

const near = (a, b, m = '') => assert.ok(Math.abs(a - b) < 1e-9, `${m} ${a} ≈ ${b}`);
const at = (p, x, y, m = '') => { near(p.x, x, m + ' x'); near(p.y, y, m + ' y'); };
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const ins = (name, x = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...x });
const blk = (name, entities, x = {}) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities, ...x });
const layer = (doc, name, color, x = {}) => doc.layers.set(name, { name, color, off: false, frozen: false, locked: false, ...x });

function rig(blocks = [], ents = []) {
  for (const [n, v] of [['ATTREQ', 1], ['ATTDIA', 1]]) SYSVARS.set(n, v);
  const doc = new CadDocument();
  doc.units = 4;
  for (const b of blocks) doc.blocks.set(b.name, b);
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const msgs = [], prompts = [], texts = [];
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {}, showText: (a, b) => { texts.push(b); return true; } };
  const ed = new Editor(app);
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: doc, app, toast: (m) => msgs.push([m, false]), renderer });
  SYSVARS.ctx = { editor: ed, app, doc };
  const R = { ed, doc, ids, msgs, texts,
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return R; },
    get prompt() { return prompts.at(-1); }, get msg() { return msgs.at(-1)?.[0]; },
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type), last: (type) => R.all(type).at(-1),
    idle: () => { assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
    script: (s) => new CommandEngine({ doc, editor: ed, app, print() {}, alert() {}, getPoint: async () => [0, 0, 0], getString: async () => null, getSelection: async () => [], evalLisp() {} }).run(parseScript(s)),
  };
  return R;
}
const tagBlock = (extra = {}) => blk('KAPI', [line(0, 0, 10, 0), makeAttdef({ tag: 'NO', prompt: 'Kapı no', value: '1', pt: [1, 1] }), makeAttdef({ tag: 'TIP', value: 'A', pt: [1, 4] })], extra);

test('seçenek kümeleri: kısaltmalar iki dilde de belirsiz değil', () => { for (const s of [...INSERT_KW_SETS, ...BLOCK_KW_SETS]) assert.deepEqual(keywordConflicts(s), []); });
test('INSERT: eski "Taban noktası" kısaltması kayıtlı makrolarda çalışır', () => { for (const s of ['T', 'Taban', 'B', 'Baz noktası']) assert.equal(matchKeyword(s, INSERT_KW_SETS[0], { lang: 'tr' })?.id, 'base', s); });

test('BYBLOCK ve katman 0: ByLayer eklemenin katmanındaki renk, çizgi tipi ve kalınlık alınır; iç içe blokta da', () => {
  const r = rig([blk('IC', [line(0, 0, 1, 0, { colorIndex: 0, lineType: 'BYBLOCK', lineweight: -2 }), line(0, 1, 1, 1), line(0, 2, 1, 2, { layer: 'DUVAR', colorIndex: 0 })]), blk('DIS', [ins('IC', { colorIndex: 0 })])]);
  layer(r.doc, 'DUVAR', '#00ff00'); layer(r.doc, 'KAPILAR', '#ff0000');
  for (const n of ['IC', 'DIS']) {
    const [id] = r.doc.addEntities('i', [ins(n, { layer: 'KAPILAR' })]);
    const p = r.doc.items.get(id).prims;
    assert.equal(p[0].cl ?? p[0].layer, 'KAPILAR', n + ' ByBlock → eklemenin katmanı'); assert.equal(p[1].layer, 'KAPILAR', n + ' katman 0');
    assert.equal(p[2].layer, 'DUVAR'); assert.equal(p[2].cl, 'KAPILAR', n + ': başka katmandaki ByBlock nesne renk olarak eklemenin katmanını alır');
  }
});

test('sabit öznitelik eklemede çizilir; görünmez ise ancak ATTDISP Açık ile; BURST onu yazıya çevirir', () => {
  const r = rig([blk('S', [line(0, 0, 1, 0), makeAttdef({ tag: 'MARKA', value: 'ACME', modes: { constant: true }, pt: [0, 1] }), makeAttdef({ tag: 'GIZLI', value: 'X1', modes: { invisible: true }, pt: [0, 2] })])]);
  const [id] = r.doc.addEntities('i', [planInsert(r.doc, 'S', { pt: [5, 5] }).insert]);
  const texts = () => r.doc.items.get(id).prims.filter((p) => p.t === 'text').length;
  assert.equal(texts(), 1);
  r.go('ATTDISP', 'ON').idle(); assert.equal(texts(), 2);
  r.go('ATTDISP', 'OFF').idle(); assert.equal(texts(), 0);
  r.doc.undo(); assert.equal(texts(), 2, 'tek adım geri alınır'); r.go('ATTDISP', 'N'); assert.equal(texts(), 1);
  const burst = explodeEntity(r.doc, r.doc.items.get(id).e);
  assert.deepEqual(burst.filter((e) => e.type === 'TEXT').map((e) => e.text?.text ?? e.text), ['ACME']);
});

test('öznitelik yeri: döndürülmüş, eşit olmayan ölçekli ve aynalı eklemede dönüşüm uygulanır', () => {
  const b = blk('T', [makeAttdef({ tag: 'A', value: 'v', pt: [2, 0], height: 1 })]);
  const [a] = attribsFor(b, ins('T', { xScale: 2, yScale: 3, rotation: Math.PI / 2, insertionPoint: { x: 10, y: 0, z: 0 } }));
  at(a.startPoint, 10, 4); near(a.textHeight, 3); near(a.rotation, Math.PI / 2);
});

test('-INSERT: ad, nokta, X / Y ölçeği, açı ve komut satırından öznitelikler; tek geri alma adımı', () => {
  const r = rig([tagBlock()]), u = r.doc.undoStack.length;
  r.go('-INSERT', 'kapi', [100, 50], '2', '3', '90'); assert.match(r.prompt, /Kapı no.*<1>/);
  r.go('12 B', '').idle();
  const e = r.last('INSERT');
  assert.equal(e.name, 'KAPI'); at(e.insertionPoint, 100, 50); near(e.xScale, 2); near(e.yScale, 3); near(e.rotation, Math.PI / 2);
  assert.deepEqual(e.attribs.map((a) => a.text), ['12 B', 'A']);
  assert.equal(r.doc.undoStack.length, u + 1);
  r.go('-INSERT', '', [0, 0], '', '', ''); r.ed.cancel(); assert.equal(r.all('INSERT').length, 1, 'öznitelik sorulurken Esc eklemeyi iptal eder');
});

test('-INSERT seçenekleri: önceden verilen Ölçek ve Döndür yeniden sorulmaz; Taban noktası; *ad parçalar; ? listeler', () => {
  const r = rig([blk('B', [line(0, 0, 10, 0)])]);
  r.go('-INSERT', 'B', 'S', '2', 'R', '90', [5, 5]).idle();
  let e = r.last('INSERT'); near(e.xScale, 2); near(e.yScale, 2); near(e.rotation, Math.PI / 2);
  r.go('-INSERT', 'B', 'S', '2', 'B', [20, 0], [100, 100], '').idle(); // imleç (0,0)'da, ölçek 2: (20,0) → blokta (10,0)
  at(r.last('INSERT').insertionPoint, 80, 100, 'bloğun ucu gösterilen noktaya oturur');
  r.go('-INSERT', '*B', [0, 0], '3', '').idle(); assert.equal(r.last().type, 'LINE'); near(r.last().endPoint.x, 30);
  r.go('-INSERT', '?', ''); assert.match(r.texts.at(-1), /B/); r.ed.cancel();
  r.go('-INSERT', 'YOK'); assert.match(r.msg, /Blok yok/); r.ed.cancel();
  r.go('-INSERT', 'B', [0, 0], '0'); assert.match(r.msg, /sıfır olamaz/); r.ed.cancel();
});

test('-INSERT: karşı köşe ve XYZ ölçeği; "eşit ölçekle" tanımlı blok tek ölçek sorar', () => {
  const r = rig([blk('B', [line(0, 0, 1, 0)]), blk('E', [line(0, 0, 1, 0)], { scaleUniform: true })]);
  r.go('-INSERT', 'B', [0, 0], [4, 5], '').idle(); let e = r.last('INSERT'); near(e.xScale, 4); near(e.yScale, 5);
  r.go('-INSERT', 'B', [0, 0], 'XYZ', '2', '3', '4', '').idle(); e = r.last('INSERT'); assert.deepEqual([e.xScale, e.yScale, e.zScale], [2, 3, 4]);
  r.go('-INSERT', 'E', [0, 0], '7', '').idle(); e = r.last('INSERT'); assert.deepEqual([e.xScale, e.yScale, e.zScale], [7, 7, 7]);
});

test('MINSERT: satır, sütun ve aralık tek eklemede; birim hücre köşeyle; BCOUNT hücreleri sayar', () => {
  const r = rig([blk('B', [line(0, 0, 1, 0)])]);
  r.go('MINSERT', 'B', [0, 0], '', '', '', '3', '4', '10', '20').idle();
  const e = r.last('INSERT'); assert.deepEqual([e.rowCount, e.columnCount, e.rowSpacing, e.columnSpacing], [3, 4, 10, 20]);
  assert.equal(r.doc.items.get(r.doc.order.at(-1)).prims.length, 12);
  r.go('MINSERT', 'B', [0, 0], '', '', '', '2', '2', [0, 0], [7, 9]).idle(); assert.deepEqual([r.last().rowSpacing, r.last().columnSpacing], [9, 7]);
  r.go('MINSERT', '*B'); assert.match(r.msg, /parçalanamaz/); r.ed.cancel();
  assert.equal(countBlocks(r.doc, r.doc.order).get('B'), 16);
  r.go('BCOUNT', '').idle(); assert.match(r.texts.at(-1), /B\.+ 16/);
});

test('ATTREQ 0 varsayılanları kullanır; ön ayarlı sorulmaz; Doğrula ikinci kez sorar', () => {
  const r = rig([tagBlock(), blk('V', [makeAttdef({ tag: 'P', value: 'p', modes: { preset: true }, pt: [0, 0] }), makeAttdef({ tag: 'D', value: 'd', modes: { verify: true }, pt: [0, 0] })])]);
  SYSVARS.set('ATTREQ', 0); r.go('-INSERT', 'KAPI', [0, 0], '', '', '').idle(); assert.deepEqual(r.last().attribs.map((a) => a.text), ['1', 'A']);
  SYSVARS.set('ATTREQ', 1); r.go('-INSERT', 'V', [0, 0], '', '', '', 'yanlis', 'dogru').idle(); assert.deepEqual(r.last().attribs.map((a) => a.text), ['p', 'dogru']);
});

test('-BLOCK: tanımlar ve nesneleri kaldırır; var olan ad Evet ile yeniden tanımlanır, eklemeler güncellenir', () => {
  const r = rig([], [line(10, 10, 20, 10), line(10, 10, 10, 30)]);
  r.go('-BLOCK', 'M', [10, 10]); r.ed.sel.clear(); r.go('ALL', '').idle();
  assert.equal(r.all().length, 0); at(r.doc.blocks.get('M').entities[0].endPoint, 10, 0);
  r.go('-INSERT', 'M', [0, 0], '', '', '').idle(); r.doc.addEntities('c', [line(0, 0, 5, 5)]);
  r.go('-BLOCK', 'm', '', '').idle(); assert.equal(r.doc.blocks.get('M').entities.length, 2, 'varsayılan Hayır');
  r.go('-BLOCK', 'm', 'Y', [0, 0], [5, 5], '').idle();
  assert.equal(r.doc.blocks.size, 1); assert.equal(r.doc.blocks.get('M').entities.length, 1); assert.equal(r.doc.items.get(r.doc.order[0]).prims.length, 1);
});

test('BASE ve ATTMODE: DXF başlığına yazılır, geri okunur; geri alınır', async () => {
  const r = rig([], [line(0, 0, 1, 0)]);
  r.go('BASE', '12,5').idle(); r.go('ATTDISP', 'OFF').idle();
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', new TextEncoder().encode(writeDxf2004(r.doc)).buffer);
  assert.deepEqual([db.header.INSBASE.x, db.header.INSBASE.y], [12, 5]); assert.equal(db.header.ATTMODE, 0);
  r.doc.undo(); r.doc.undo(); assert.equal(r.doc.header.INSBASE.x, 0);
});

test('RENAME blok: model, pafta, iç blok ve ölçü stili oku; tablo sırası ve tutamaç korunur; geri / yinele', () => {
  const r = rig([blk('A', [line(0, 0, 1, 0)], { handle: 'AB' }), blk('C', [ins('A')])], [ins('A'), ins('C')]);
  r.doc.layouts = [{ name: 'P1', entities: [ins('A')], viewports: [] }];
  dsState(r.doc).tbl.OK = { name: 'OK', DIMBLK: 'A' };
  r.go('-RENAME', 'B', 'a', 'Yeni Kapı').idle();
  const chk = (n) => {
    assert.deepEqual([...r.doc.blocks.keys()], [n, 'C']); assert.equal(r.doc.blocks.get(n).handle, 'AB'); assert.equal(r.doc.blocks.get(n).name, n);
    assert.equal(r.all()[0].name, n); assert.equal(r.doc.blocks.get('C').entities[0].name, n); assert.equal(r.doc.layouts[0].entities[0].name, n); assert.equal(r.doc._dimStyles.tbl.OK.DIMBLK, n);
    for (const id of r.ids) assert.equal(r.doc.items.get(id).prims.length, 1);
  };
  chk('Yeni Kapı'); r.doc.undo(); chk('A'); r.doc.redo(); chk('Yeni Kapı');
  assert.match(renameAny(r.ed, 'blocks', 'Yeni Kapı', 'c'), /zaten var/); assert.equal(renameAny(r.ed, 'blocks', 'Yeni Kapı', 'YENİ KAPI x'), null);
  assert.match(renameAny(r.ed, 'blocks', 'YOK', 'z'), /bulunamadı/);
});

test('RENAME katman, çizgi tipi, yazı stili, ölçü stili; Standard ve 0 adlandırılamaz', () => {
  const r = rig([], [line(0, 0, 1, 0, { layer: 'K', lineType: 'KESIK' }), { type: 'TEXT', layer: 'K', text: 'x', styleName: 'Not', startPoint: { x: 0, y: 0 }, textHeight: 1 }, { type: 'DIMENSION', layer: '0', name: '', styleName: 'Not', dimensionType: 0 }]);
  layer(r.doc, 'K', '#ffffff', { lt: 'KESIK' });
  r.doc.ltypes.set('KESIK', { name: 'KESIK', pattern: [1, -1], total: 2, elems: [{ flag: 2, text: 'g', style: 'NOT' }, {}] });
  r.doc.textStyles.set('NOT', { name: 'Not', font: 'txt' }); r.doc.header.CELTYPE = 'KESIK';
  Object.assign(dsState(r.doc).tbl, { Not: { ...dsState(r.doc).tbl.Standard, name: 'Not', DIMTXSTY: 'Not' } });
  const u = r.doc.undoStack.length;
  r.go('-RENAME', 'LT', 'kesik', 'Hat 2').idle(); assert.equal(r.all()[0].lineType, 'HAT 2'); assert.equal(r.doc.layers.get('K').lt, 'HAT 2'); assert.ok(r.doc.ltypes.has('HAT 2')); assert.equal(r.doc.header.CELTYPE, 'HAT 2');
  r.go('-RENAME', 'S', 'not', 'Yazı').idle(); assert.equal(r.all()[1].styleName, 'Yazı'); assert.equal(r.all()[2].styleName, 'Not', 'ölçü stili adı yazı stiliyle karışmaz');
  assert.equal(r.doc.ltypes.get('HAT 2').elems[0].style, 'Yazı'); assert.equal(r.doc._dimStyles.tbl.Not.DIMTXSTY, 'Yazı');
  assert.equal(renameAny(r.ed, 'dimStyles', 'Not', 'Ölçüm'), null); assert.equal(r.all()[2].styleName, 'Ölçüm'); assert.equal(r.doc._dimStyles.tbl['Ölçüm'].DIMTXSTY, 'Yazı');
  assert.equal(renameAny(r.ed, 'layers', 'K', 'Kiriş'), null); assert.equal(r.all()[0].layer, 'Kiriş');
  assert.equal(r.doc.undoStack.length, u + 4); for (let i = 0; i < 4; i++) r.doc.undo();
  assert.equal(r.all()[0].lineType, 'KESIK'); assert.equal(r.all()[0].layer, 'K'); assert.equal(r.all()[1].styleName, 'Not'); assert.equal(r.all()[2].styleName, 'Not'); assert.equal(r.doc.layers.get('K').lt, 'KESIK');
  for (const [k, n] of [['layers', '0'], ['textStyles', 'Standard'], ['dimStyles', 'Standard'], ['ltypes', 'Continuous']]) assert.ok(renameAny(r.ed, k, n, 'q'), k);
});

test('-PURGE: betik biçimi A * N; ad kalıbı; her ad doğrulanır', () => {
  const r = rig([blk('A1', []), blk('A2', []), blk('B1', []), blk('KUL', [line(0, 0, 1, 0)])], [ins('KUL')]);
  r.go('-PURGE', 'B', 'a*', 'N').idle(); assert.deepEqual([...r.doc.blocks.keys()], ['B1', 'KUL']);
  r.go('-PURGE', 'B', '*', '', ''); r.idle(); assert.ok(r.doc.blocks.has('B1'), 'doğrulamada varsayılan Hayır');
  layer(r.doc, 'BOS', '#fff'); r.go('-PURGE', 'A', '*', 'N').idle(); assert.deepEqual([...r.doc.blocks.keys()], ['KUL']); assert.ok(!r.doc.layers.has('BOS')); r.doc.undo(); assert.ok(r.doc.blocks.has('B1'));
});

test('betikten INSERT: harf duyarsız ad, öznitelik değerleri sıradaki satırlardan, sonra gelen komut çalışır; bilinmeyen ad hata', async () => {
  const r = rig([tagBlock()]);
  await r.script('INSERT\nkapi\n10,20\n1\n1\n0\n42\n\nLINE\n0,0\n5,5\n\n');
  const e = r.last('INSERT'); at(e.insertionPoint, 10, 20); assert.deepEqual(e.attribs.map((a) => a.text), ['42', 'A']); assert.equal(r.all('LINE').length, 1);
  await assert.rejects(r.script('INSERT\nYOK\n0,0\n\n\n\n'), /bulunamadı/);
});
