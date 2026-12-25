// r6-blok bağımsız inceleme: MINSERT öznitelikleri, dosyadan -INSERT / MINSERT, jokerli RENAME hızı ve zinciri, kilitli katman,
// yeniden açılan BEDIT oturumu, -WBLOCK, REFEDIT / REFCLOSE, tek tek XPLODE ve -ATTEDIT. Belge: docs/features/blocks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './_dom.js';
installDom();
const every = globalThis.setInterval;
globalThis.setInterval = (...x) => { const id = every(...x); id.unref?.(); return id; };
const { CadDocument } = await import('../src/document.js');
for (const m of ['dimstyle', 'actrec', 'xref', 'vcad2', 'blockcmds', 'attdefcli', 'xrefdlg', 'editcmds']) await import(`../src/ext/${m}.js`);
const { renameMany } = await import('../src/ext/blockcmds.js');
const { _startBedit, _bsave, _discardBedit, beditSession, refsetMembers } = await import('../src/ext/blocks.js');
const { purgePreview } = await import('../src/block/purge.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
const { insertMatrix, applyM } = await import('../src/devices.js');
const { setAttr } = await import('../src/electrical.js');
const { explodeEntity } = await import('../src/modify.js');
const { attribsFor } = await import('../src/palettes.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { dsState } = await import('../src/dimstyle.js');

const near = (a, b, m = '') => assert.ok(Math.abs(a - b) < 1e-6, `${m} ${a} ≈ ${b}`);
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const ins = (name, x = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...x });
const blk = (name, entities) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities });
const kapi = () => blk('KAPI', [line(0, 0, 10, 0), makeAttdef({ tag: 'NO', value: '1', pt: [1, 1] })]);
const tick = () => new Promise((r) => setTimeout(r, 15));
function rig(blocks = [], ents = []) {
  for (const n of ['ATTREQ', 'ATTDIA']) SYSVARS.set(n, 0);
  const doc = new CadDocument(), files = [], msgs = [];
  doc.units = 4;
  for (const b of blocks) doc.blocks.set(b.name, b);
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, onSelection() {}, showText: () => true };
  const ed = new Editor(app);
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: doc, app, toast() {}, renderer, saveBlob: async (n, d) => { files.push([n, d]); return n; } });
  SYSVARS.ctx = { editor: ed, app, doc };
  return { ed, doc, ids, msgs, files, all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === ty),
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return this; },
    idle() { assert.equal(ed.tool, null, `komut bitti: ${ed.tool?.prompt} | ${msgs.at(-1)}`); return this; } };
}

test('MINSERT öznitelikleri her hücrede çizilir ve parçalanınca kaybolmaz', () => {
  const r = rig([kapi()]), want = [[-1, 1], [-1, 21], [-1, 41], [-6, 1], [-6, 21], [-6, 41]]; // 90° dönük dizi
  const e = planInsert(r.doc, 'KAPI', { pt: [0, 0], rotation: Math.PI / 2, cols: 3, rows: 2, colSp: 20, rowSp: 5 }).insert;
  const [id] = r.doc.addEntities('x', [e]), rnd = (l) => l.map((p) => p.map((v) => Math.round(v)));
  assert.deepEqual(rnd(r.doc.items.get(id).prims.filter((p) => p.t === 'text').map((p) => [p.x, p.y])), want);
  assert.deepEqual(rnd(explodeEntity(r.doc, e).filter((x) => x.type === 'TEXT').map((x) => [x.startPoint.x, x.startPoint.y])), want);
});

test('dosyadan -INSERT ve MINSERT: ad=dosya; dizi soruları sorulur; .vcad dosyasının BASE noktası uygulanır', async () => {
  const s = rig([], [line(3, 4, 5, 4)]); s.go('BASE', [3, 4]);
  const data = new TextEncoder().encode(JSON.stringify(s.doc.toNative()));
  const old = globalThis.window.desktop;
  globalThis.window.desktop = { isDesktop: true, openPath: async (p) => (p === 'C:/a/plan.vcad' ? { name: 'plan.vcad', data, path: p } : null), openFile: async () => null };
  try {
    const r = rig();
    r.go('MINSERT', 'KAT=C:/a/plan.vcad'); await tick();
    r.go([100, 50], '1', '', '0', '1', '2', '30').idle();
    const [e] = r.all('INSERT'); assert.equal(e.name, 'KAT'); assert.equal(e.columnCount, 2); assert.equal(e.columnSpacing, 30);
    const b = r.doc.items.get(r.doc.order[0]).bbox; near(b[0], 100, 'taban noktası'); near(b[1], 50); near(b[2], 132);
    r.doc.undo(); assert.ok(!r.doc.blocks.has('KAT'));
    r.go('-INSERT', 'C:/a/plan.vcad'); await tick(); r.go([0, 0], '2', '', '0').idle();
    assert.equal(r.all('INSERT')[0].name, 'plan'); assert.equal(r.all('INSERT')[0].columnCount ?? 1, 1);
  } finally { globalThis.window.desktop = old; }
});

test('jokerli RENAME: tek geçiş, zincir adlar, iç bloklar ve kılavuz stili; tek geri alma', () => {
  const r = rig([blk('A1', [line(0, 0, 1, 1)]), blk('A2', [ins('A1')]), blk('A', [line(0, 0, 1, 1)])], [ins('A2'), ins('A1'), ins('A')]);
  r.doc._mlStyles = { X: { name: 'X', kind: 'block', block: 'A1' } };
  assert.deepEqual(renameMany(r.ed, 'blocks', 'A?', '?'), { n: 2, error: null });
  assert.deepEqual([...r.doc.blocks.keys()], ['1', '2', 'A']); assert.deepEqual(r.all('INSERT').map((e) => e.name), ['2', '1', 'A']);
  assert.equal(r.doc.blocks.get('2').entities[0].name, '1'); assert.equal(r.doc._mlStyles.X.block, '1');
  r.doc.undo(); assert.deepEqual([...r.doc.blocks.keys()], ['A1', 'A2', 'A']); assert.deepEqual(r.all('INSERT').map((e) => e.name), ['A2', 'A1', 'A']); assert.equal(r.doc._mlStyles.X.block, 'A1');
  r.doc.redo(); assert.deepEqual([...r.doc.blocks.keys()], ['1', '2', 'A']);
  // çizim ad başına değil bir kez yeniden kurulur (60 000 nesne × 60 ad 16 sn sürüyordu)
  const b = rig(Array.from({ length: 40 }, (_, i) => blk(`XR$0$B${i}`, [line(0, 0, 1, 1)])), Array.from({ length: 40 }, (_, i) => ins(`XR$0$B${i}`)));
  let n = 0; const all = b.doc.rebuildAll; b.doc.rebuildAll = function f() { n++; return all.call(this); };
  assert.equal(renameMany(b.ed, 'blocks', 'XR$0$*', '*').n, 40); assert.equal(n, 1); assert.ok(b.doc.blocks.has('B39'));
  b.doc.undo(); assert.equal(n, 2); assert.equal(b.all('INSERT')[39].name, 'XR$0$B39');
});

test('BLOCKREPLACE kilitli katmandaki eklemeye dokunmaz ve bildirir', () => {
  const r = rig([kapi(), blk('Y', [line(0, 0, 1, 1)])]);
  r.doc.addLayer('KL'); r.doc.layers.get('KL').locked = true;
  r.doc.addEntities('x', [ins('KAPI', { layer: 'KL' }), ins('KAPI')]);
  r.go('BLOCKREPLACE', 'kapi', 'y', '').idle();
  assert.deepEqual(r.all('INSERT').map((e) => e.name), ['KAPI', 'Y']); assert.ok(r.msgs.some((m) => /kilitli/.test(m)));
});

test('BEDIT sürerken .vcad kaydedilip açılır: REFSET Çıkar + Vazgeç kopya bırakmaz; dokunulmayan nesne aynen kaydedilir', async () => {
  const reopen = async (r) => { r.doc.loadNative(JSON.parse(JSON.stringify(r.doc.toNative()))); await tick(); };
  const start = () => { const r = rig([kapi()], [ins('KAPI', { rotation: 0.3, insertionPoint: { x: 7, y: 3, z: 0 } })]); _startBedit(r.ed, 'KAPI', r.all('INSERT')[0], r.ids[0]); return r; };
  let r = start(); await reopen(r);
  assert.equal(refsetMembers(r.ed, [beditSession().ids[0]], false), 1);
  await reopen(r); _discardBedit(r.ed);
  assert.equal(r.doc.items.size, 1); assert.equal(r.doc.blocks.get('KAPI').entities.length, 2);
  r = start(); await reopen(r);
  const was = structuredClone(r.doc.blocks.get('KAPI').entities); _bsave(r.ed);
  assert.deepEqual(r.doc.blocks.get('KAPI').entities, was); assert.equal(r.doc.items.size, 1);
});

test('REFEDIT / REFCLOSE: kaydet ve vazgeç', async () => {
  for (const [ans, x] of [['', 20], ['D', 10]]) {
    const r = rig([kapi()], [ins('KAPI')]);
    r.go('REFEDIT', [5, 0]); await tick(); assert.equal(beditSession()?.name, 'KAPI');
    r.doc.modifyIds('m', [beditSession().ids[0]], (e) => { e.endPoint.x = 20; });
    r.go('REFCLOSE', ans).idle();
    assert.equal(beditSession(), null); assert.equal(r.doc.blocks.get('KAPI').entities[0].endPoint.x, x); assert.equal(r.doc.items.size, 1);
  }
});

test('-WBLOCK: blok, nesneler (çizimden kalkar, geri alınır); kayıttan vazgeçilirse nesneler kalır', async () => {
  let r = rig([kapi()]);
  r.go('-WBLOCK', 'çıktı.dxf', 'kapi'); await tick(); assert.equal(r.files[0][0], 'çıktı.dxf'); assert.match(r.files[0][1], /ATTDEF/);
  r = rig([], [line(5, 5, 6, 6), line(0, 0, 1, 1)]);
  r.go('-WBLOCK', 'x', '', [5, 5], 'ALL', ''); await tick(); assert.equal(r.files.length, 1); assert.equal(r.doc.items.size, 0);
  r.doc.undo(); assert.equal(r.doc.items.size, 2);
  r.doc.redo(); r.go('OOPS'); assert.deepEqual(r.doc.order, r.ids, 'OOPS nesneleri eski sırasıyla geri getirir');
  r = rig([], [line(5, 5, 6, 6)]); (await import('../src/ext-api.js')).getHost().saveBlob = async () => null;
  r.go('-WBLOCK', 'x', '', [5, 5], 'ALL', ''); await tick(); assert.equal(r.doc.items.size, 1);
});

test('XPLODE tek tek, -ATTEDIT tek öznitelik, NCOPY aynı nesneyi bir kez alır, -PURGE ölçü stilini bildirir', () => {
  let r = rig([blk('B', [line(0, 0, 1, 0)])], [ins('B'), ins('B', { insertionPoint: { x: 9, y: 0, z: 0 } })]);
  for (const i of r.ids) r.ed.sel.add(i);
  r.go('XPLODE', 'I', 'C', '1', 'C', 'yeşil').idle(); assert.deepEqual(r.all('LINE').map((e) => e.colorIndex), [1, 3]);
  r = rig([kapi()]); r.doc.addEntities('x', [planInsert(r.doc, 'KAPI', { pt: [0, 0] }).insert]);
  r.go('-ATTEDIT', '', '', 'NO', '', 'ALL', '', 'V', 'R', 'YENI', 'H', '7', 'A', '45', 'C', 'kırmızı', 'P', [50, 60], 'N').idle();
  const a = r.all('INSERT')[0].attribs[0]; assert.deepEqual([a.text, a.textHeight, a.colorIndex, a.startPoint.x, a.startPoint.y], ['YENI', 7, 1, 50, 60]); near(a.rotation, Math.PI / 4);
  r = rig([blk('B', [line(0, 0, 10, 0)])], [ins('B')]); r.go('NCOPY', [5, 0], [6, 0], '', '').idle(); assert.equal(r.all('LINE').length, 1);
  r = rig(); const st = dsState(r.doc); st.tbl.X = structuredClone(st.tbl.Standard);
  r.go('-PURGE', 'D', '*', 'N').idle(); assert.deepEqual(Object.keys(r.doc._dimStyles.tbl), ['Standard']); assert.match(r.msgs.at(-1), /1 ölçü stili/);
});

test('PURGE: ölçü stilinin yazı stili ve ok bloğu kullanılmış sayılır', () => {
  const r = rig([blk('OK', [line(0, 0, 1, 1)]), blk('BOS', [line(0, 0, 1, 1)])]), st = dsState(r.doc);
  Object.assign(st.tbl.Standard, { DIMTXSTY: 'NOT', DIMBLK: 'OK' }); r.doc.textStyles.set('NOT', { name: 'NOT' });
  const p = purgePreview(r.doc).purgeable; assert.deepEqual(p.blocks, ['BOS']); assert.deepEqual(p.textStyles, []);
});

test('ters yönlü (−Z) ekleme: elektrik uçları ve öznitelik ekleme çizilenle aynı yerde', () => {
  const r = rig([kapi()]), e = ins('KAPI', { insertionPoint: { x: 5, y: 6, z: 0 }, rotation: 0.4, xScale: 2, yScale: 2, extrusionDirection: { x: 0, y: 0, z: -1 } });
  const want = attribsFor(r.doc.blocks.get('KAPI'), e)[0], [x, y] = applyM(insertMatrix(e), 1, 1);
  near(x, want.startPoint.x); near(y, want.startPoint.y);
  setAttr(r.doc, e, 'NO', '9'); near(e.attribs[0].startPoint.x, want.startPoint.x); near(e.attribs[0].startPoint.y, want.startPoint.y);
});
