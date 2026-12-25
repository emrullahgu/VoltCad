// r6-blok üçüncü bağımsız inceleme (iş akışları): istemsiz biten komut, çok adlı RENAME hızı, UCS'de BASE, R12 başlığı,
// betikte -INSERT sonrası seçim, dinamik blok örnekleri ve kilitli katman bildirimi. Belge: docs/features/blocks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './_dom.js';
installDom();
const { CadDocument } = await import('../src/document.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { CommandEngine, parseScript } = await import('../src/cmdengine.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
const { renameBatch } = await import('../src/block/rename.js');
const { planReplace } = await import('../src/block/refops.js');
const { writeDxf } = await import('../src/dxfwriter.js');
await import('../src/ext/blockcmds.js');
const { beditSession, _discardBedit } = await import('../src/ext/blocks.js');

const line = (a, b, c, d, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const blk = (name, entities) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities });
const val = (e) => e.attribs[0].text?.text ?? e.attribs[0].text;
function rig(blocks = [], ents = []) {
  for (const n of ['ATTREQ', 'ATTDIA']) SYSVARS.set(n, 0);
  const doc = new CadDocument();
  for (const b of blocks) doc.blocks.set(b.name, b);
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const msgs = [], prompts = [], app = { renderer, doc, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {}, onSelection() {}, showText: () => true };
  const ed = new Editor(app);
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: doc, app, toast() {}, renderer });
  SYSVARS.ctx = { editor: ed, app, doc };
  return { ed, doc, ids, msgs, prompts, app, all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !ty || e.type === ty), go(...s) { for (const x of s) ed.input(x); return this; } };
}
const A = () => blk('A', [line(0, 0, 1, 0), makeAttdef({ tag: 'NO', value: 'v', pt: [0, 1] })]);

test('istem gerektirmeden biten blok komutları çökmez ve araç açık bırakmaz', () => {
  let r = rig();
  for (const c of ['REFCLOSE', 'REFSET', 'BLOCKREPLACE']) { r.go(c); assert.equal(r.ed.tool, null, c); assert.match(r.msgs.at(-1), /açık değil|blok tanımı yok/); }
  r = rig([A()]); r.doc.addLayer('KIL'); r.doc.layers.get('KIL').locked = true;
  const [id] = r.doc.addEntities('x', [{ ...planInsert(r.doc, 'A', { pt: [0, 0] }).insert, layer: 'KIL' }]);
  r.ed.sel.add(id); r.go('XPLODE'); assert.equal(r.ed.tool, null); assert.match(r.msgs.at(-1), /kilitli katmanda/); assert.equal(r.all('INSERT').length, 1);
  r.ed.sel.clear(); r.ed.sel.add(id); r.go('REFEDIT'); assert.equal(r.ed.tool, null); assert.equal(beditSession()?.name, 'A', 'önceden seçili blok düzenleyicide açılır');
  _discardBedit(r.ed);
});

test('jokerli RENAME: binlerce ad tek geçişte; boşalan ad kullanılabilir, çakışan ve olmayan bildirilir', () => {
  const r = rig(Array.from({ length: 4000 }, (_, i) => blk('B' + i, [line(0, 0, 1, i)]))), t0 = performance.now();
  const x = renameBatch({ model: r.doc }, 'blocks', Array.from({ length: 4000 }, (_, i) => ['B' + i, 'C' + i]));
  assert.equal(x.done, 4000); assert.equal(x.error, null); assert.deepEqual([...r.doc.blocks.keys()].slice(0, 2), ['C0', 'C1']);
  assert.ok(performance.now() - t0 < 15000, 'ad sayısının karesiyle büyümez (önceden 3000 ad ~2 dk)');
  r.doc.undo(); assert.ok(r.doc.blocks.has('B3999') && !r.doc.blocks.has('C0'));
  const y = renameBatch({ model: r.doc }, 'blocks', [['B0', 'YENI'], ['b1', 'B0'], ['B2', 'yeni'], ['YOK', 'Z'], ['B3', 'b3']]);
  assert.equal(y.done, 3); assert.match(y.error, /zaten var/);
  assert.deepEqual([...r.doc.blocks.keys()].slice(0, 4), ['YENI', 'B0', 'B2', 'b3']); assert.equal(r.doc.blocks.get('B0').entities[0].endPoint.y, 1);
});

test('BASE: döndürülmüş UCS’de varsayılan ve ileti UCS koordinatıdır; R12 DXF taban noktasını ve ATTMODE’u taşır', () => {
  const r = rig([], [line(0, 0, 1, 0)]); r.ed.setUcs({ o: [0, 0], a: Math.PI / 2 });
  r.go('BASE', '10,0'); assert.ok(Math.abs(r.doc.header.INSBASE.y - 10) < 1e-9); assert.match(r.msgs.at(-1), /10; 0/);
  r.go('BASE'); assert.match(r.prompts.at(-1), /<10,0,0>/); r.ed.cancel();
  r.ed.setUcs(null); r.go('BASE', '4,5'); r.go('ATTDISP', 'OFF');
  const L = writeDxf(r.doc).split(/\r?\n/).map((s) => s.trim()), at = (n, k) => +L[L.indexOf(n) + k];
  assert.deepEqual([at('$INSBASE', 2), at('$INSBASE', 4), at('$ATTMODE', 2)], [4, 5, 0]);
});

test('betikte -INSERT: eklenen blok seçili kalmaz, sonraki komut kendi seçimini alır', async () => {
  const r = rig([blk('B', [line(0, 0, 1, 0)])]);
  await new CommandEngine({ doc: r.doc, editor: r.ed, app: r.app, print() {}, alert() {}, getPoint: async () => [0, 0, 0], getString: async () => null, getSelection: async () => [], evalLisp() {} }).run(parseScript('-INSERT B 0,0 1 1 0\n'));
  assert.equal(r.all('INSERT').length, 1); assert.equal(r.ed.sel.size, 0);
});

test('GATTE / -ATTEDIT dinamik blok örneğini kaynak adıyla bulur; BLOCKREPLACE atladığını, hepsi kilitli ekleme sayısını bildirir', () => {
  const r = rig([A(), { ...A(), name: '*U5' }, blk('E', [line(0, 0, 3, 3)])]);
  r.doc._x2 = { eff: { '*U5': 'A' }, dyn: ['A'], bh: {} }; r.doc.addLayer('KIL'); r.doc.layers.get('KIL').locked = true;
  const mk = (x) => ({ ...planInsert(r.doc, 'A', { pt: [0, 0] }).insert, ...x });
  r.doc.addEntities('x', [mk({}), mk({ name: '*U5' }), mk({ layer: 'KIL' })]);
  r.go('GATTE', 'B', 'A', 'k1', ''); assert.deepEqual(r.all('INSERT').map(val), ['k1', 'k1', 'v']); assert.ok(r.msgs.some((m) => /1 ekleme kilitli/.test(m)));
  r.msgs.length = 0; r.go('-ATTEDIT', 'N', 'N', 'A', '', '', 'k', 'm'); assert.deepEqual(r.all('INSERT').map(val), ['m1', 'm1', 'v']); assert.ok(r.msgs.some((m) => /1 ekleme kilitli/.test(m)));
  r.msgs.length = 0; r.go('BLOCKREPLACE', 'A', 'E', ''); assert.deepEqual(r.all('INSERT').map((e) => e.name), ['E', '*U5', 'A']);
  assert.ok(r.msgs.some((m) => /1 dinamik blok örneği/.test(m)) && r.msgs.some((m) => /1 ekleme kilitli/.test(m)));
});

test('RENAME toplu: yalnız ı / I ile ayrılan iki blok adı ("KAPI", "kapı") aynı işlemde ayrı ayrı adlandırılır', () => {
  const r = rig([blk('KAPI', [line(0, 0, 1, 0)]), blk('kapı', [line(0, 0, 2, 0)]), blk('X', [line(0, 0, 3, 0)])]);
  const x = renameBatch({ model: r.doc }, 'blocks', [['KAPI', 'DOOR'], ['kapı', 'GATE'], ['X', 'kapı']]);
  assert.equal(x.error, null); assert.equal(x.done, 3); assert.deepEqual([...r.doc.blocks.keys()], ['DOOR', 'GATE', 'kapı']);
});

test('ilk adımında biten komut istemi boş bir araç bırakmaz (XPLODE kilitli, GATTE özniteliksiz tanım) ve sonraki komut çalışır', () => {
  const E = blk('E', [line(0, 0, 1, 0)]), r = rig([A(), E]);
  const [id] = r.doc.addEntities('x', [planInsert(r.doc, 'A', { pt: [0, 0] }).insert]);
  r.doc.blocks.set('A', { ...A(), entities: [line(0, 0, 1, 0)] }); // tanımdaki öznitelik silinmiş, eklemede kalmış
  r.ed.sel.add(id); r.go('GATTE'); assert.equal(r.ed.tool, null); assert.match(r.msgs.at(-1), /öznitelik tanımı yok/);
  r.go('BASE', '1,2'); assert.equal(r.doc.header.INSBASE.x, 1);
});

test('BLOCKREPLACE: açılmamış paftadaki ve blok içindeki dinamik örnekler de atlanan sayısına girer', () => {
  const r = rig([A(), { ...A(), name: '*U5' }, blk('E', [line(0, 0, 3, 3)])]);
  r.doc._x2 = { eff: { '*U5': 'A' }, dyn: ['A'], bh: {} };
  const u5 = { type: 'INSERT', layer: '0', name: '*U5', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  r.doc.blocks.set('DIS', blk('DIS', [u5]));
  r.doc.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [structuredClone(u5)], viewports: [] }];
  const p = planReplace(r.doc, 'A', 'E'); assert.deepEqual([p.n, p.dyn], [0, 2]);
});
