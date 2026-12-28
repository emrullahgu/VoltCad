// r6-blok — INSERTFILE, BLOCKREPLACE, XPLODE, NCOPY, -ATTDEF, -ATTEDIT, GATTE, REFSET, jokerli RENAME, PURGE ölçü stili;
// ters yönlü (0,0,-1) eklemeler ve BEDIT'te kimlik koruma. Belge: docs/features/blocks.md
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
const { CadDocument, transformEntity } = await import('../src/document.js');
const { writeDxf2004 } = await import('../src/dxf2004.js');
const PW = await import('../src/dxf/patchwriter.js');
for (const m of ['dxfcompat', 'dxfpass', 'dxfpatch', 'dimstyle', 'actrec', 'xref', 'vcad2', 'blockcmds', 'attdefcli', 'xrefdlg']) await import(`../src/ext/${m}.js`);
const { BLOCKEDIT_KW_SETS, colorOf, placeWhole } = await import('../src/ext/blockedit.js');
const { renameMany, BLOCK_KW_SETS } = await import('../src/ext/blockcmds.js');
const { _startBedit, _bsave, _discardBedit, beditSession, refsetMembers } = await import('../src/ext/blocks.js');
const { planReplace, wholeAsBlock, fileBlockName, nestedAt } = await import('../src/block/refops.js');
const { wildcardPairs } = await import('../src/block/rename.js');
const { purgePreview, purgeApply } = await import('../src/block/purge.js');
const { makeAttdef, planInsert, commitBlocks } = await import('../src/block/core.js');
const { planStart, planSave } = await import('../src/block/bedit.js');
const { explodeEntity } = await import('../src/modify.js');
const { attribsFor } = await import('../src/palettes.js');
const { rotate, scale, translate, mul } = await import('../src/geometry.js');
const { keywordConflicts } = await import('../src/prompt.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { dsState, createStyle } = await import('../src/dimstyle.js');
const { makeImage } = await import('../src/raster/image.js');

const near = (a, b, m = '') => assert.ok(Math.abs(a - b) < 1e-6, `${m} ${a} ≈ ${b}`);
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const ins = (name, x = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...x });
const blk = (name, entities, x = {}) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities, ...x });
const kapi = () => blk('KAPI', [line(0, 0, 10, 0), makeAttdef({ tag: 'NO', value: '1', pt: [1, 1] }), makeAttdef({ tag: 'TIP', value: 'A', pt: [1, 4] })]);
const FLIP = { x: 0, y: 0, z: -1 };
const val = (e, tag) => { const a = e.attribs.find((x) => x.tag === tag); return a.text?.text ?? a.text; };

function rig(blocks = [], ents = []) {
  for (const [n, v] of [['ATTREQ', 0], ['ATTDIA', 0]]) SYSVARS.set(n, v);
  const doc = new CadDocument();
  doc.units = 4;
  for (const b of blocks) doc.blocks.set(b.name, b);
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const msgs = [];
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, onSelection() {}, showText: () => true };
  const ed = new Editor(app);
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: doc, app, toast: (m) => msgs.push(m), renderer });
  SYSVARS.ctx = { editor: ed, app, doc };
  return { ed, doc, ids, msgs, e: (i) => doc.items.get(ids[i])?.e, all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === ty),
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return this; },
    idle() { assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt + ' | ' + msgs.at(-1)); return this; } };
}
const bbox = (d, e) => { const [id] = d.addEntities('x', [structuredClone(e)]); const b = [...d.items.get(id).bbox]; d.undo(); return b; };
const uni = (l) => l.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

test('seçenek kümeleri belirsiz değil; renk girdisi', () => {
  for (const s of [...BLOCKEDIT_KW_SETS, ...BLOCK_KW_SETS]) assert.deepEqual(keywordConflicts(s), []);
  assert.deepEqual([colorOf('kırmızı')?.colorIndex, colorOf('ByLayer')?.colorIndex, colorOf('12')?.colorIndex, colorOf('300'), colorOf('255,0,16')?.color], [1, 256, 12, null, 0xff0010]);
});

test('ters yönlü ekleme (AutoCAD 3B ayna): patlatma, öznitelik ve dönüşüm çizilenle aynı yerde', () => {
  const r = rig([blk('A', [line(0, 0, 10, 5), makeAttdef({ tag: 'T', value: 'v', pt: [2, 2] })], { basePoint: { x: 1, y: 1, z: 0 } })]);
  const M = mul(translate(3, 4), mul(rotate(0.7), scale(1, -1)));
  for (const x of [{}, { xScale: 2 }, { columnCount: 3, columnSpacing: 20 }]) {
    const e = ins('A', { insertionPoint: { x: 5, y: 6, z: 0 }, rotation: 0.5, extrusionDirection: FLIP, ...x });
    const parts = (q) => explodeEntity(r.doc, q).filter((p) => p.type === 'LINE').map((p) => bbox(r.doc, p));
    bbox(r.doc, e).forEach((v, i) => near(v, uni(parts(e))[i], 'patlat'));
    const m = structuredClone(e); transformEntity(m, M);
    const want = uni(explodeEntity(r.doc, e).filter((p) => p.type === 'LINE').map((p) => { transformEntity(p, M); return bbox(r.doc, p); }));
    bbox(r.doc, m).forEach((v, i) => near(v, want[i], 'ayna'));
  }
  const e = ins('A', { insertionPoint: { x: 5, y: 6, z: 0 }, extrusionDirection: FLIP }), a = attribsFor(r.doc.blocks.get('A'), e)[0];
  near(a.startPoint.x, -5 - 1); near(a.startPoint.y, 7); // dünya: x = -(5 + 1)
});

test('ters yönlü yazı ve elips sağa taşınınca sağa gider', () => {
  const r = rig();
  for (const e of [{ type: 'TEXT', layer: '0', text: 'a', startPoint: { x: 5, y: 0 }, textHeight: 1, rotation: 0, extrusionDirection: FLIP }, { type: 'ELLIPSE', layer: '0', center: { x: 5, y: 0, z: 0 }, majorAxisEndPoint: { x: 2, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2, extrusionDirection: FLIP }]) {
    const a = bbox(r.doc, e), m = structuredClone(e); transformEntity(m, translate(10, 0));
    near(bbox(r.doc, m)[0], a[0] + 10, e.type);
  }
});

test('dinamik bloğun görünmeyen durumları patlatmada çıkmaz', () => {
  const r = rig([blk('*U5', [line(0, 0, 1, 0), line(0, 0, 2, 0, { isVisible: false })])]);
  assert.equal(explodeEntity(r.doc, ins('*U5')).length, 1);
});

test('BEDIT: dokunulmayan nesne aynen, değişen nesne tutamacıyla kaydedilir; kaynak DXF yaması yalnız değişeni yazar', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const open = (txt) => { const b = Buffer.from(txt, 'latin1'), d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), 'k'); return d; };
  const d = open(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1')), hs = (x) => x.blocks.get('bloko').entities.map((e) => e.handle);
  const was = structuredClone(d.blocks.get('bloko').entities), it = [...d.items.values()].find((x) => x.e.name === 'bloko');
  const s = planStart(d, 'bloko', { ins: it.e }); d.commit('b', s.changes);
  const k = was.findIndex((e) => e.startPoint || e.vertices || e.radius);
  d.modifyIds('x', [s.session.ids[k]], (e) => { if (e.radius) e.radius *= 2; else if (e.startPoint) e.startPoint.x += 1; else e.vertices[0].x += 1; });
  const p = planSave(d, s.session); commitBlocks(d, 's', [{ name: 'bloko', before: p.before, after: p.def }], p.changes);
  p.def.entities.forEach((e, i) => { if (i !== k) assert.deepEqual(e, was[i]); });
  const h0 = was.map((e) => e.handle); assert.deepEqual(hs(d), h0);
  const out = writeDxf2004(d); assert.equal(PW.lastPatchReport.mode, 'patch');
  assert.deepEqual(hs(open(out)), h0);
});

test('dosyanın tamamı blok olur: taban noktası, birim, iç bloklar; aynı ad sorulur; tek geri alma', async () => {
  assert.deepEqual([fileBlockName('C:\\x\\Kat 1.dwg'), fileBlockName('a*b.dxf'), fileBlockName('')], ['Kat 1', 'a_b', 'DOSYA']);
  const src = () => { const s = new CadDocument(); s.name = 'Kat 1.dxf'; s.units = 6; s.header = { ...(s.header || {}), INSBASE: { x: 1, y: 2, z: 0 } }; s.blocks.set('IC', blk('IC', [line(0, 0, 1, 0)])); s.addEntities('x', [line(1, 2, 3, 2), ins('IC', { insertionPoint: { x: 1, y: 2, z: 0 } })]); return { id: 'k', name: 'Kat 1.dxf', path: null, doc: s }; };
  const r = rig();
  assert.equal(await placeWhole(r.ed, src(), { opts: { pickPoint: false, x: 100, y: 50 } }), true);
  const b = r.doc.blocks.get('Kat 1'); assert.equal(b.entities.length, 2); assert.equal(b.basePoint.x, 1); assert.ok(r.doc.blocks.has('IC'));
  const e = r.all('INSERT')[0]; assert.equal(e.xScale, 1000, 'metre → mm');
  const bb = r.doc.items.get(r.doc.order.at(-1)).bbox; near(bb[0], 100); near(bb[1], 50); near(bb[2], 2100);
  let asked = 0;
  assert.equal(await placeWhole(r.ed, src(), { ask: () => { asked++; return null; }, opts: { pickPoint: false, x: 0, y: 0 } }), false); assert.equal(asked, 1); assert.equal(r.all('INSERT').length, 1);
  const s2 = src(); s2.doc.addEntities('y', [line(0, 0, 0, 9)]);
  assert.equal(await placeWhole(r.ed, s2, { ask: () => 'redefine', opts: { pickPoint: false, x: 0, y: 0 } }), true);
  assert.equal(r.doc.blocks.get('Kat 1').entities.length, 3); assert.equal(r.all('INSERT').length, 2);
  r.doc.undo(); assert.equal(r.doc.blocks.get('Kat 1').entities.length, 2, 'yeniden tanım ve ekleme birlikte geri alınır'); assert.equal(r.all('INSERT').length, 1);
  r.doc.undo(); assert.ok(!r.doc.blocks.has('Kat 1')); assert.ok(!r.doc.blocks.has('IC'));
  const clash = new CadDocument(); clash.blocks.set('X', blk('X', [line(0, 0, 1, 0)])); clash.addEntities('x', [ins('X')]);
  assert.equal(wholeAsBlock(clash, 'X').name, 'X_1', 'içteki aynı adlı blok ezilmez');
  assert.ok(wholeAsBlock(new CadDocument(), 'BOS').error);
});

test('BLOCKREPLACE: konum ve ortak öznitelik değerleri kalır, iç içe bloklar da değişir, döngü kurulmaz, tek geri alma', () => {
  const yeni = blk('YENI', [line(0, 0, 5, 5), makeAttdef({ tag: 'NO', value: '0', pt: [0, 1] }), makeAttdef({ tag: 'EK', value: 'e', pt: [0, 2] })]);
  const r = rig([kapi(), yeni, blk('DIS', [ins('KAPI')]), blk('SARAN', [ins('YENI')])]);
  r.doc.addEntities('i', [{ ...planInsert(r.doc, 'KAPI', { pt: [5, 5], values: { NO: '42' } }).insert, rotation: 0.3 }]);
  r.go('BLOCKREPLACE', 'kapi', 'yeni', '').idle();
  const e = r.all('INSERT')[0]; assert.equal(e.name, 'YENI'); assert.equal(e.rotation, 0.3); assert.equal(e.insertionPoint.x, 5); assert.equal(val(e, 'NO'), '42'); assert.equal(val(e, 'EK'), 'e'); assert.equal(e.attribs.length, 2);
  assert.equal(r.doc.blocks.get('DIS').entities[0].name, 'YENI');
  r.doc.undo(); assert.equal(r.all('INSERT')[0].name, 'KAPI'); assert.equal(r.doc.blocks.get('DIS').entities[0].name, 'KAPI');
  assert.equal(planReplace(r.doc, 'YENI', 'SARAN').n, 0, 'SARAN kendini içermez'); assert.equal(r.doc.blocks.get('SARAN').entities[0].name, 'YENI');
  assert.ok(planReplace(r.doc, 'KAPI', 'kapi').error);
});

test('XPLODE: parçalar verilen renk ve katmana geçer', () => {
  const r = rig([blk('B', [line(0, 0, 1, 0), line(0, 1, 1, 1)])], [ins('B')]);
  r.doc.addLayer('YENIK');
  r.ed.sel.add(r.ids[0]);
  r.go('XPLODE', 'A', '1', 'ByLayer', 'yenik').idle();
  const L = r.all('LINE'); assert.equal(L.length, 2); assert.ok(L.every((e) => e.colorIndex === 1 && e.layer === 'YENIK'));
  r.doc.undo(); assert.equal(r.all('INSERT').length, 1); assert.equal(r.all('LINE').length, 0);
});

test('NCOPY: iç içe bloktaki tek nesne dünya koordinatında kopyalanır; dış referans katmanı bağlanır', () => {
  const r = rig([blk('IC', [line(0, 0, 10, 0, { layer: 'XR|DUVAR' }), line(0, 5, 10, 5)]), blk('DIS', [ins('IC', { insertionPoint: { x: 100, y: 0, z: 0 } })])], [ins('DIS', { insertionPoint: { x: 0, y: 50, z: 0 } })]);
  r.doc.layers.set('XR|DUVAR', { name: 'XR|DUVAR', color: '#ff0000', off: false, frozen: false, locked: false }); r.doc.rebuildAll();
  assert.equal(nestedAt(r.doc, r.e(0), 105, 52.4, 0.5), null);
  r.go('NCOPY', [105, 50], '', [0, 0], [0, 7]).idle();
  const L = r.all('LINE'); assert.equal(L.length, 1); near(L[0].startPoint.x, 100); near(L[0].startPoint.y, 57); assert.equal(L[0].layer, 'DUVAR'); assert.equal(r.doc.layers.get('DUVAR').color, '#ff0000');
  r.doc.undo(); assert.equal(r.all('LINE').length, 0); assert.ok(!r.doc.layers.has('DUVAR'));
});

test('NCOPY ile dış referanstan alınan resim kendi dosyasını göstermeyi sürdürür', () => {
  const im = { ...makeImage({ path: './plan.png', key: 'plan', w: 10, h: 10, x: 0, y: 0, width: 10, props: { layer: '0', colorIndex: 256 } }) };
  im._idef.own = 'D:/E'; // src/ext/xref.js ownImages
  const r = rig([blk('E', [im])], [ins('E')]); r.doc.rebuildAll();
  r.go('NCOPY', [5, 0], '', [0, 0], [0, 7]).idle();
  const L = r.all('IMAGE'); assert.equal(L.length, 1);
  assert.equal(L[0]._idef.path.replace(/\\/g, '/'), 'D:/E/plan.png'); assert.equal(L[0]._idef.own, undefined);
});

test('-ATTDEF, GATTE ve -ATTEDIT', () => {
  const r = rig([kapi()]);
  r.go('-ATTDEF', 'I', '', 'MARKA', 'Marka?', 'ACME', [1, 2], '3', '0').idle();
  const a = r.all('ATTDEF')[0]; assert.equal(a.tag, 'MARKA'); assert.ok(a.flags & 1); assert.equal(a.text?.textHeight ?? a.textHeight, 3);
  const mk = (no) => planInsert(r.doc, 'KAPI', { pt: [0, 0], values: { NO: no } }).insert;
  r.doc.addEntities('i', [mk('K-1'), mk('K-2')]);
  r.go('GATTE', 'B', 'kapi', 'tip', 'Z', '').idle();
  assert.deepEqual(r.all('INSERT').map((e) => val(e, 'TIP')), ['Z', 'Z']);
  r.go('-ATTEDIT', 'N', 'N', '', 'NO', '', 'K-', 'D').idle();
  assert.deepEqual(r.all('INSERT').map((e) => val(e, 'NO')), ['D1', 'D2']);
  r.doc.undo(); assert.deepEqual(r.all('INSERT').map((e) => val(e, 'NO')), ['K-1', 'K-2']);
});

test('REFSET: nesne bloğa katılır / çıkarılır; kaydet ve vazgeç hiçbir nesneyi kaybetmez, çoğaltmaz', () => {
  const start = () => { const r = rig([blk('B', [line(0, 0, 10, 0), line(0, 2, 10, 2)])]); r.ids = r.doc.addEntities('x', [ins('B', { insertionPoint: { x: 100, y: 0, z: 0 } }), line(100, 5, 110, 5)]); _startBedit(r.ed, 'B', r.doc.items.get(r.ids[0]).e, r.ids[0]); assert.ok(beditSession()); return r; };
  let r = start();
  assert.equal(refsetMembers(r.ed, [r.ids[1]], true), 1);
  r.doc.undo(); assert.equal(beditSession().members.has(r.ids[1]), false); r.doc.redo();
  _bsave(r.ed); r.ed.run?.('BCLOSE');
  const b = r.doc.blocks.get('B').entities; assert.equal(b.length, 3); near(b[2].startPoint.x, 0); assert.equal(r.all('LINE').length, 0);
  r = start(); refsetMembers(r.ed, [r.ids[1]], true); _discardBedit(r.ed);
  assert.equal(r.doc.blocks.get('B').entities.length, 2); assert.equal(r.all('LINE').length, 1, 'katılan çizim nesnesi vazgeçince silinmez');
  r = start(); const copy = beditSession().ids[0]; assert.equal(refsetMembers(r.ed, [copy], false), 1); _discardBedit(r.ed);
  assert.equal(r.doc.blocks.get('B').entities.length, 2); assert.equal(r.all('LINE').length, 1, 'çıkarılan kopya vazgeçince artık kalmaz');
  r = start(); refsetMembers(r.ed, [beditSession().ids[0]], false); _bsave(r.ed);
  assert.equal(r.doc.blocks.get('B').entities.length, 1); assert.equal(r.all('LINE').length, 2, 'çıkarılan nesne çizimde kalır');
  assert.ok(r.all('LINE').every((e) => !e._bout && !e._bedit)); if (beditSession()) _discardBedit(r.ed);
});

test('jokerli RENAME tek adımda geri alınır; PURGE kullanılmayan ölçü stilini siler', () => {
  assert.deepEqual(wildcardPairs(['XR$0$A', 'XR$0$B', 'C'], 'xr$0$*', '*'), [['XR$0$A', 'A'], ['XR$0$B', 'B']]);
  const r = rig([blk('XR$0$KAPI', [line(0, 0, 1, 0)]), blk('XR$0$CAM', [line(0, 0, 1, 0)]), blk('CAM', [line(0, 0, 1, 0)])], [ins('XR$0$KAPI')]);
  const res = renameMany(r.ed, 'blocks', 'XR$0$*', '*'); assert.equal(res.n, 1); assert.ok(res.error, 'CAM çakışır');
  assert.equal(r.e(0).name, 'KAPI'); r.doc.undo(); assert.equal(r.e(0).name, 'XR$0$KAPI');
  renameMany(r.ed, 'blocks', 'XR$0$*', 'Y-*'); assert.ok(r.doc.blocks.has('Y-KAPI') && r.doc.blocks.has('Y-CAM')); r.doc.undo(); assert.ok(r.doc.blocks.has('XR$0$KAPI') && r.doc.blocks.has('XR$0$CAM'));
  const st = dsState(r.doc); createStyle(st.tbl, 'KULLANILAN'); createStyle(st.tbl, 'BOSTA');
  r.doc.blocks.get('CAM').entities.push({ type: 'LEADER', layer: '0', styleName: 'kullanilan', vertices: [] });
  assert.deepEqual(purgePreview(r.doc).purgeable.dimStyles, ['BOSTA']);
  assert.equal(purgeApply(r.doc, { dimStyles: ['BOSTA'] }).counts.dimStyles, 1); assert.ok(!r.doc._dimStyles.tbl.BOSTA);
  r.doc.undo(); assert.ok(r.doc._dimStyles.tbl.BOSTA);
});
