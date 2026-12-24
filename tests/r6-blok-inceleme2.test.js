// r6-blok ikinci bağımsız inceleme: dosyadan okunan ATTDEF varsayılan değeri, DWG ByBlock / Continuous çizgi tipi bayrağı,
// ByBlock kalınlık yazımı, eşit olmayan ölçekte parçalama, BEDIT açıkken BATTMAN. Belge: docs/features/blocks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installDom } from './_dom.js';
installDom();
const every = globalThis.setInterval;
globalThis.setInterval = (...x) => { const id = every(...x); id.unref?.(); return id; };
const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
const { parseDrawing } = await import('../src/parsecore.js');
const { CadDocument } = await import('../src/document.js');
const { writeDxf2004 } = await import('../src/dxf2004.js');
const { writeDwgFromDxf, DWG_DXF_OPTS } = await import('../src/dwg/pipeline.js');
const { makeAttdef, planInsert, userBlocks } = await import('../src/block/core.js');
const { renameInDrawing } = await import('../src/block/rename.js');
const { explodeEntity } = await import('../src/modify.js');
for (const m of ['dxfcompat', 'dxfpass', 'dxfpatch']) await import(`../src/ext/${m}.js`);
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { writeDxf } = await import('../src/dxfwriter.js');
const B = await import('../src/ext/blocks.js');
const C = await import('../src/ext/contentsrc.js');

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const open = (bytes, name) => { const u = typeof bytes === 'string' ? Buffer.from(bytes, 'latin1') : bytes, d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(u).slice().buffer), name); return d; };
const viaDxf = (d) => open(writeDxf2004(d), 'k.dxf');
const viaDwg = (d) => open(writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib }).bytes, 'k.dwg');
const sample = (f) => open(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url)), f);
const P = (x, y) => ({ x, y, z: 0 });
const line = (x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(10, 0), ...x });
const ins = (name, x = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...x });
const doc = (blocks, ents = []) => { const d = new CadDocument(); for (const [n, e] of Object.entries(blocks)) d.blocks.set(n, { name: n, basePoint: P(0, 0), entities: e }); if (ents.length) d.addEntities('x', ents); return d; };
const texts = (d) => [...d.items.values()].flatMap((it) => it.prims.filter((p) => p.t === 'text').map((p) => p.str));

test('ATTDEF varsayılan değeri DXF ve DWG dosyasından okunur: eklenen blok değeri alır, sabit öznitelik çizilir, yeniden kaydedilir', () => {
  for (const f of ['example_2000.dxf', 'example_2000.dwg', 'example_2018.dwg']) assert.equal(sample(f).blocks.get('bloko').entities.find((e) => e.type === 'ATTDEF').text.text, 'valoro', f);
  const d = doc({ A: [line(), makeAttdef({ tag: 'S', value: 'IP44', pt: [0, 2], modes: { constant: true } }), makeAttdef({ tag: 'GUC', prompt: 'Güç?', value: '2,5 kW ş', pt: [0, 5] }), makeAttdef({ tag: 'BOS', pt: [0, 8] })] }, [ins('A')]);
  for (const via of [viaDxf, viaDwg]) {
    let b = via(d);
    assert.deepEqual(texts(b), ['IP44']);
    assert.deepEqual(planInsert(b, 'A', { pt: [0, 0] }).insert.attribs.map((a) => a.text), ['2,5 kW ş', '']);
    b = via(b); assert.deepEqual(b.blocks.get('A').entities.filter((e) => e.type === 'ATTDEF').map((e) => e.text.text), ['IP44', '2,5 kW ş', '']);
  }
});

test('R2000 DWG aç–kaydet turlarında öznitelik (istem) sırası değişmez; araya giren çizgiler ve model alanındaki tanımlar dahil', () => {
  const at = (...l) => l.map((x, i) => (x ? makeAttdef({ tag: x, value: x, pt: [1, i] }) : line()));
  let d = doc({ A: at('T1', 'T2', 0, 'T3', 'T4', 0, 'T5'), B: at(0, 'C', 'A', 'B'), TEK: at('X', 0) }, [ins('A'), ...at('M1', 0, 'M2', 'M3')]);
  const tags = (l) => l.map((e) => e.tag || '-').join(' ');
  for (let i = 0; i < 2; i++) {
    d = viaDwg(d);
    assert.equal(tags(d.blocks.get('A').entities), 'T1 T2 - T3 T4 - T5'); assert.equal(tags(d.blocks.get('B').entities), '- C A B');
    assert.equal(tags([...d.order].map((id) => d.items.get(id).e)), '- M1 - M2 M3');
  }
});

test('DWG: ByBlock ve Continuous çizgi tipi (bayrakla yazılır) ByLayer’a dönmez; DXF eşiyle aynı', () => {
  const count = (d) => { const m = {}; for (const b of d.blocks.values()) for (const e of b.entities) { const k = String(e.lineType || '').toUpperCase(); if (k === 'BYBLOCK' || k === 'CONTINUOUS') m[k] = (m[k] || 0) + 1; } return m; };
  const want = count(sample('example_2000.dxf'));
  assert.ok(want.BYBLOCK > 0); assert.deepEqual(count(sample('example_2000.dwg')), want); assert.deepEqual(count(sample('example_2018.dwg')), want);
  const d = doc({ A: [line({ lineType: 'BYBLOCK' }), line({ lineType: 'CONTINUOUS' }), line()] }, [ins('A', { lineType: 'KESIK' })]);
  d.ltypes.set('KESIK', { name: 'KESIK', pattern: [2, -1] });
  assert.deepEqual([...viaDwg(d).items.values()][0].prims.map((p) => p.lt ?? null), [...d.items.values()][0].prims.map((p) => p.lt ?? null));
});

test('ByBlock çizgi kalınlığı (−2) dosyaya ByBlock yazılır', () => {
  for (const lineweight of [-2, 30]) assert.equal([...viaDxf(doc({ A: [line({ lineweight })] }, [ins('A', { lineweight: 50 })])).items.values()][0].prims[0].lw, 50);
});

test('eşit olmayan ölçekte parçalama: ByBlock tarama eklemenin rengini alır, ters yönlü iç blok öznitelikleriyle blok kalır', () => {
  const hatch = { type: 'HATCH', layer: '0', colorIndex: 0, lineweight: 30, solidFill: 1, patternName: 'SOLID', boundaryPaths: [{ boundaryPathTypeFlag: 2, isClosed: true, vertices: [P(0, 0), P(4, 0), P(4, 4), P(0, 4)] }], extrusionDirection: { x: 0, y: 0, z: 1 } };
  const d = doc({ A: [hatch], IC: [line()], DIS: [ins('IC', { insertionPoint: P(-5, 1), extrusionDirection: { x: 0, y: 0, z: -1 } })] });
  const [h] = explodeEntity(d, ins('A', { xScale: 2, colorIndex: 1, lineweight: 50 }));
  assert.equal(h.colorIndex, 1); assert.equal(h.lineweight, 50);
  const e = ins('DIS', { yScale: 3 }), [x, ...rest] = explodeEntity(d, e);
  assert.equal(x.type, 'INSERT'); assert.equal(rest.length, 0);
  const pts = (q) => { const [id] = d.addEntities('x', [q]); return d.items.get(id).prims[0].pts.map((v) => Math.round(v * 1e6) / 1e6 + 0); };
  assert.deepEqual(pts(x), pts(e)); assert.deepEqual(pts(e), [5, 3, -5, 3]);
});

test('blok düzenleyici açıkken BATTMAN ve kitaplıktan yeniden tanımlama reddedilir (BSAVE değişikliği ezerdi)', async () => {
  const d = doc({ A: [line(), makeAttdef({ tag: 'NO', pt: [0, 0] })] }), msgs = []; let shown = 0;
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, request() {}, requestOverlay() {}, toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y], viewRect: () => [0, 0, 1, 1] };
  const app = { renderer, doc: d, message: (m) => msgs.push(m), prompt() {}, onTool() {}, onSelection() {} }, ed = new Editor(app);
  setHost({ editor: ed, doc: d, modelDoc: d, app, renderer, toast: (m) => msgs.push(m), openDlg: async () => { shown++; return null; } });
  B._startBedit(ed, 'A');
  await B._battmanDialog(ed); assert.equal(shown, 0); assert.match(msgs.at(-1), /Blok düzenleyici açık/);
  const was = d.blocks.get('A');
  assert.equal(C.importInto({ doc: doc({ A: [line()] }) }, 'blocks', ['A'], { redefine: true }), 0); assert.equal(d.blocks.get('A'), was);
  B._discardBedit(ed);
  assert.equal(C.importInto({ doc: doc({ A: [line()] }) }, 'blocks', ['A'], { redefine: true }), 1); assert.equal(d.blocks.get('A').entities.length, 1);
});

test('blok düzenleyici açıkken DXF / DWG kaydı: çalışma kopyaları çizime karışmaz, tanım son hâliyle yazılır, oturum sürer', () => {
  const d = doc({ A: [line(), makeAttdef({ tag: 'NO', pt: [0, 0] })] }, [ins('A'), line({ layer: '0', endPoint: P(99, 0) })]);
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, request() {}, requestOverlay() {}, zoomBox() {}, toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y], viewRect: () => [0, 0, 1, 1] };
  const app = { renderer, doc: d, message() {}, prompt() {}, onTool() {}, onSelection() {} }, ed = new Editor(app);
  setHost({ editor: ed, doc: d, modelDoc: d, app, renderer, toast() {} });
  const plain = writeDxf2004(d), was = d.blocks.get('A');
  B._startBedit(ed, 'A', d.items.get(d.order[0]).e, d.order[0]);
  assert.equal(viaDxf(d).order.length, viaDxf({ __proto__: d }).order.length - 2); // sarılmamış görünüm kopyaları da sayar
  d.modifyIds('m', [B.beditSession().ids[0]], (e) => { e.endPoint.x = 42; });
  const live = [d.items, d.order, d.items.size];
  for (const b of [viaDxf(d), viaDwg(d), open(writeDxf(d), 'r12.dxf')]) {
    assert.deepEqual(b.order.map((id) => b.items.get(id).e.type).sort(), ['INSERT', 'LINE']);
    assert.equal(b.blocks.get('A').entities[0].endPoint.x, 42); assert.equal(b.blocks.get('A').entities.length, 2);
  }
  assert.ok(d.items === live[0] && d.order === live[1] && d.items.size === live[2] && d.blocks.get('A') === was); assert.equal(B.beditSession().name, 'A');
  B._discardBedit(ed); assert.equal(d.blocks.get('A').entities[0].endPoint.x, 10); assert.equal(viaDxf(d).order.length, open(plain, 'k.dxf').order.length);
});

test('görünürlük durumlu blok RENAME: eski adlı türetilmiş durum blokları dosyada ve listede kalmaz; geri alınır', () => {
  const d0 = doc({ DYN: [line({ endPoint: P(1, 0) }), line({ endPoint: P(2, 0) })] }, [ins('DYN', { _state: 'S2' }), ins('DYN')]);
  d0.blocks.get('DYN')._vis = { states: [{ name: 'S1', idx: [0] }, { name: 'S2', idx: [1] }] };
  for (const d of [d0, viaDxf(d0)]) {
    writeDxf2004(d); const had = [...d.blocks.keys()].sort(); assert.ok(had.includes('DYN_S1')); assert.deepEqual(userBlocks(d), ['DYN']);
    assert.equal(renameInDrawing({ model: d }, 'blocks', 'DYN', 'YENI').error, undefined);
    const b = viaDxf(d);
    assert.deepEqual([...b.blocks.keys()].filter((n) => /DYN/.test(n)), []); assert.deepEqual(userBlocks(b), ['YENI']);
    assert.deepEqual(b.order.map((id) => b.items.get(id).prims[0].pts[2]), [2, 1]);
    d.undo(); assert.deepEqual([...d.blocks.keys()].filter((n) => !/^YENI_/.test(n)).sort(), had);
  }
});
