// Ü3.5: pano (COPYCLIP, CUTCLIP, COPYBASE, PASTECLIP, PASTEBLOCK, PASTEORIG), çizimler arası yapıştırma ve sürükle-bırak
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { registry, setHost, setSysvar } from '../src/ext-api.js';
import { buildClip, encodeClip, decodeClip, isClipText, planPaste, commitPaste, commitPasteBlock, plainToMText, pasteBlockName } from '../src/clipboard/clip.js';
import '../src/ext/clipboard.js';

const require = createRequire(import.meta.url);
const line = (x1, y1, x2, y2, o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 }, ...o });
const insert = (name, x, y, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
function mkEditor(doc = new CadDocument()) {
  const canvas = { style: {}, addEventListener() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const renderer = { canvas, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 800, 600],
    toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const msgs = [], menus = [];
  const app = { renderer, doc, message: (m, err) => msgs.push([m, !!err]), prompt() {}, onTool() {}, showMenu: (x, y, items) => { menus.push(items); return true; } };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer, get doc() { return ed.doc; }, modelDoc: doc });
  return { ed, doc, app, msgs, menus };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const ents = (doc) => doc.order.map((id) => doc.items.get(id).e);
const over = (clip) => decodeClip(encodeClip(clip).text); // başka pencere: yalnız metin geçer

// ------------------------------------------------------------------ biçim
test('pano metni: gidiş-dönüş, bozuk ve kötü niyetli girdi', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [line(10, 20, 30, 50)]);
  const clip = buildClip(doc, [a]);
  assert.deepEqual(clip.base, [10, 20], 'baz: seçim kutusunun sol altı');
  const { text, full } = encodeClip(clip);
  assert.ok(full && isClipText(text));
  assert.deepEqual(decodeClip(text).entities, clip.entities);
  assert.equal(decodeClip(text, clip), clip, 'aynı kimlik: bellekteki içerik');
  for (const bad of ['', 'merhaba', '{"format":"voltcad-clip"}', text.slice(0, 60), text.replace('"version":1', '"version":9')]) assert.equal(decodeClip(bad), null);
  const evil = structuredClone(clip);
  evil.entities.push({ type: 'IMAGE', _src: 'https://ornek.example/iz.png' }, 5, null, { layer: 'x' });
  evil.layers = [{ name: '__proto__', color: 'red' }, { name: 'K', color: 'url(x)' }];
  const j = encodeClip(evil).text.replace('"type":"IMAGE"', '"__proto__":{"kirli":1},"type":"IMAGE"');
  const d = decodeClip(j);
  assert.equal(d.entities.length, 2);
  assert.equal(d.entities[1]._src, undefined, 'uzak resim adresi atılır');
  assert.equal(d.entities[1].kirli, undefined);
  assert.deepEqual(d.layers, [{ name: 'K', color: '#ffffff' }]);
  const big = encodeClip(clip, 10);
  assert.equal(big.full, false);
  assert.equal(decodeClip(big.text), null, 'başka pencerede yok');
  assert.equal(decodeClip(big.text, clip), clip, 'aynı pencerede var');
  assert.equal(buildClip(doc, []), null);
});

// ------------------------------------------------------------------ çizimler arası
test('başka çizime yapıştırma: katman, çizgi tipi, stil, iç içe blok gelir; kaynak belge değişmez', () => {
  const A = new CadDocument(), B = new CadDocument();
  A.addLayer('Duvar', '#ff0000', { lt: 'OZEL' });
  A.ltypes.set('OZEL', { name: 'OZEL', pattern: [1, -1], total: 2 });
  A.textStyles.set('BASLIK', { name: 'BASLIK' });
  A.blocks.set('IC', { name: 'IC', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 1, 1, { layer: 'Duvar' })] });
  A.blocks.set('DIS', { name: 'DIS', basePoint: { x: 0, y: 0, z: 0 }, entities: [insert('IC', 0, 0)] });
  const ids = A.addEntities('x', [insert('DIS', 5, 5), { type: 'TEXT', layer: '0', text: 'a', startPoint: { x: 5, y: 5 }, endPoint: { x: 0, y: 0 }, textHeight: 1, rotation: 0, styleName: 'BASLIK' }]);
  const before = JSON.stringify(A.toNative());
  const plan = planPaste(B, over(buildClip(A, ids)));
  assert.equal(B.blocks.size, 0, 'plan belgeye dokunmaz');
  commitPaste(B, plan, [100, 0], 'Yapıştır');
  assert.equal(JSON.stringify(A.toNative()), before);
  assert.deepEqual([...B.blocks.keys()].sort(), ['DIS', 'IC']);
  assert.equal(B.layers.get('Duvar').color, '#ff0000');
  assert.ok(B.ltypes.has('OZEL') && B.textStyles.has('BASLIK'));
  assert.deepEqual(ents(B)[0].insertionPoint, { x: 105, y: 5, z: 0 });
  assert.notEqual(ents(B)[0].uid, ents(A)[0].uid);
  assert.equal(ents(B)[0]._srcUid, undefined);
  assert.ok(B.items.get(B.order[0]).prims.length, 'blok çizilir');
  assert.equal(B.undoStack.length, 1);
  B.undo();
  assert.equal(B.items.size, 0);
});

test('ad çakışması: hedefteki katman ve blok korunur (harf duyarsız); anonim blok yeniden adlandırılır', () => {
  const A = new CadDocument(), B = new CadDocument();
  A.addLayer('duvar', '#ff0000'); B.addLayer('DUVAR', '#00ff00');
  const def = (name, k) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, k, k)] });
  A.blocks.set('Kapi', def('Kapi', 1)); B.blocks.set('KAPI', def('KAPI', 2));
  A.blocks.set('*U1', def('*U1', 3)); B.blocks.set('*U1', def('*U1', 4));
  A.blocks.set('*U2', def('*U2', 7)); B.blocks.set('*U2', def('*U2', 7));
  const ids = A.addEntities('x', [insert('Kapi', 0, 0, { layer: 'duvar' }), insert('*U1', 0, 0), insert('*U2', 0, 0)]);
  const plan = planPaste(B, over(buildClip(A, ids)));
  assert.deepEqual(plan.kept, ['KAPI']);
  commitPaste(B, plan, [0, 0], 'x');
  const [k, u1, u2] = ents(B);
  assert.equal(k.name, 'KAPI'); assert.equal(k.layer, 'DUVAR');
  assert.equal(B.blocks.get('KAPI').entities[0].endPoint.x, 2);
  assert.equal(u1.name, '*U3'); assert.equal(B.blocks.get('*U3').entities[0].endPoint.x, 3);
  assert.equal(u2.name, '*U2', 'aynı içerik: çizimdeki kullanılır');
  assert.equal(B.blocks.get('*U1').entities[0].endPoint.x, 4);
});

test('anonim blok: baz noktası farklıysa aynı sayılmaz; adlı blokta fark bildirilir', () => {
  const A = new CadDocument(), B = new CadDocument();
  const def = (name, x) => ({ name, basePoint: { x, y: 0, z: 0 }, entities: [line(0, 0, 3, 3)] });
  A.blocks.set('*U1', def('*U1', 3)); B.blocks.set('*U1', def('*U1', 0));
  A.blocks.set('K', def('K', 3)); B.blocks.set('K', def('K', 0));
  A.blocks.set('*U2', def('*U2', 0)); B.blocks.set('*U2', { ...def('*U2', 0), basePoint: undefined }); // eksik baz = 0,0
  const ids = A.addEntities('x', [insert('*U1', 0, 0), insert('K', 0, 0), insert('*U2', 0, 0)]);
  const plan = planPaste(B, over(buildClip(A, ids)));
  assert.deepEqual(plan.kept, ['K']);
  const [u] = commitPaste(B, plan, [0, 0], 'x');
  assert.deepEqual(B.items.get(u).bbox, A.items.get(ids[0]).bbox);
  assert.deepEqual(B.items.get(u).bbox, [-3, 0, 0, 3]);
  assert.equal(ents(B)[2].name, '*U2');
});

test('aynı pano yeniden yapıştırılınca anonim blok çoğalmaz (katman adı, ad çakışması, iç içe)', () => {
  const A = new CadDocument(), B = new CadDocument();
  A.addLayer('duvar', '#ff0000'); B.addLayer('DUVAR', '#00ff00');
  A.blocks.set('*U1', { name: '*U1', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 3, 3, { layer: 'duvar' }), line(0, 0, 1, 1, { layer: undefined })] });
  A.blocks.set('*U2', { name: '*U2', basePoint: { x: 0, y: 0, z: 0 }, entities: [insert('*U1', 1, 1, { attribs: [{ type: 'ATTRIB', layer: 'duvar', tag: 'T', text: 'a' }] })] });
  const clip = over(buildClip(A, A.addEntities('x', [insert('*U2', 0, 0), insert('*U1', 9, 0)])));
  const paste = (D) => commitPaste(D, planPaste(D, clip), [0, 0], 'x').map((id) => D.items.get(id).e.name);
  assert.deepEqual([paste(B), paste(B), paste(B)], [['*U2', '*U1'], ['*U2', '*U1'], ['*U2', '*U1']]);
  assert.equal(B.blocks.size, 2);
  const C = new CadDocument(); // *U1 ve *U2 başka içerikle dolu
  for (const n of ['*U1', '*U2']) C.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 50, 50)] });
  const first = paste(C);
  assert.ok(first.every((n) => !['*U1', '*U2'].includes(n)));
  assert.deepEqual(paste(C), first); assert.deepEqual(paste(C), first);
  assert.equal(C.blocks.size, 4);
  assert.equal(C.blocks.get(first[0]).entities[0].name, first[1], 'iç içe başvuru yeni ada bağlı');
});

test('geri al yapıştırmanın eklediği tanımları siler, yinele geri koyar (arada PURGE olsa da)', () => {
  const A = new CadDocument(), B = new CadDocument();
  A.addLayer('Duvar', '#ff0000', { lt: 'OZEL' }); A.addLayer('Ortak', '#0000ff'); B.addLayer('Ortak', '#00ff00');
  A.ltypes.set('OZEL', { name: 'OZEL', pattern: [1, -1], total: 2 });
  A.textStyles.set('BASLIK', { name: 'BASLIK' });
  A.blocks.set('IC', { name: 'IC', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 1, 1, { layer: 'Duvar' })] });
  A.blocks.set('BB', { name: 'BB', basePoint: { x: 0, y: 0, z: 0 }, entities: [insert('IC', 0, 0, { layer: 'Ortak' })] });
  const clip = over(buildClip(A, A.addEntities('x', [insert('BB', 5, 5, { layer: 'Duvar' }), { type: 'TEXT', layer: 'Ortak', text: 'a', startPoint: { x: 5, y: 5 }, textHeight: 1, rotation: 0, styleName: 'BASLIK' }])));
  const tables = (d) => JSON.stringify([[...d.layers.keys()].sort(), [...d.blocks.keys()].sort(), [...d.ltypes.keys()].sort(), [...d.textStyles.keys()].sort()]);
  const t0 = tables(B);
  const [id] = commitPaste(B, planPaste(B, clip), [0, 0], 'x');
  const t1 = tables(B), box = B.items.get(id).bbox, n = B.items.get(id).prims.length;
  assert.notEqual(t1, t0); assert.ok(n);
  assert.ok(B.undoStack.at(-1).hooks.bytes > 0, 'tanımlar geri alma belleğine sayılır');
  for (let i = 0; i < 2; i++) {
    B.undo(); assert.equal(tables(B), t0);
    B.redo(); assert.equal(tables(B), t1);
    assert.equal(B.items.get(id).prims.length, n); assert.deepEqual(B.items.get(id).bbox, box);
    assert.equal(B.layers.get('Duvar').color, '#ff0000', 'yinelemede beyaz boş katman kalmaz'); assert.equal(B.layers.get('Duvar').lt, 'OZEL');
    assert.equal(B.layers.get('Ortak').color, '#00ff00');
  }
  // tanım eklemeyen yapıştırma tabloya dokunmaz
  commitPaste(B, planPaste(B, clip), [9, 9], 'x'); assert.equal(B.undoStack.at(-1).hooks, null);
  B.undo(); assert.equal(tables(B), t1);
});

test('geri al: başka belgede (pafta) ya da sonradan tanımlanan blokta kullanılan tanım silinmez', () => {
  const A = new CadDocument(), B = new CadDocument();
  A.addLayer('Duvar', '#ff0000'); A.addLayer('Tek', '#ff00ff');
  A.blocks.set('IC', { name: 'IC', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 1, 1, { layer: 'Duvar' })] });
  A.blocks.set('BB', { name: 'BB', basePoint: { x: 0, y: 0, z: 0 }, entities: [insert('IC', 0, 0)] });
  const clip = over(buildClip(A, A.addEntities('x', [insert('BB', 5, 5), line(0, 0, 1, 1, { layer: 'Tek' })])));
  const docs = () => [B, { entities: [insert('IC', 0, 0)] }];
  commitPaste(B, planPaste(B, clip), [0, 0], 'x', { docs });
  B.undo();
  assert.deepEqual([...B.blocks.keys()], ['IC']); assert.ok(B.layers.has('Duvar'), 'kalan bloğun katmanı'); assert.ok(!B.layers.has('Tek'));
  B.redo();
  assert.deepEqual([...B.blocks.keys()].sort(), ['BB', 'IC']); assert.ok(B.layers.has('Tek'));
});

test('birimler farklıysa nesneler INSUNITS oranında ölçeklenir; birimsizde ölçek yok', () => {
  const A = new CadDocument(), B = new CadDocument();
  A.units = 6; B.units = 4; // m → mm
  const ids = A.addEntities('x', [line(1, 1, 2, 1)]);
  const clip = over(buildClip(A, ids));
  let p = planPaste(B, clip);
  assert.equal(p.factor, 1000); assert.deepEqual(p.base, [1000, 1000]);
  commitPaste(B, p, [-1000, -1000], 'x');
  assert.deepEqual([ents(B)[0].startPoint.x, ents(B)[0].endPoint.x], [0, 1000]);
  B.units = 0; p = planPaste(B, clip); assert.equal(p.factor, 1);
});

test('ilişkili tarama ve ölçü: panodaki nesnelere bağlanır, dışarıdakine bağ kopar', () => {
  const A = new CadDocument(), B = new CadDocument();
  const [c, l] = A.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 5 }, line(0, 0, 9, 0)]);
  const cu = A.items.get(c).e.uid, lu = A.items.get(l).e.uid;
  const dim = (u) => ({ type: 'DIMENSION', _native: true, layer: '0', definitionPoint: { x: 0, y: 0 }, _dassoc: { r: [{ u, s: 'end' }] } });
  const clip = { ...buildClip(A, [c]), entities: [structuredClone(A.items.get(c).e), { ...dim(cu), uid: 'd1' }, { ...dim(lu), uid: 'd2' }, { type: 'HATCH', layer: '0', associativity: 1, _hassoc: { p: cu }, boundaryPaths: [] }, { type: 'HATCH', layer: '0', associativity: 1, _hassoc: { p: lu }, boundaryPaths: [] }] };
  const [nc, d1, d2, h1, h2] = planPaste(B, clip).ents;
  assert.notEqual(nc.uid, cu);
  assert.equal(d1._dassoc.r[0].u, nc.uid);
  assert.equal(d2._dassoc, undefined);
  assert.equal(h1._hassoc.p, nc.uid);
  assert.equal(h2._hassoc, undefined); assert.equal(h2.associativity, 0);
});

test('PASTEBLOCK: A$C… adlı blok, bazı ekleme noktasında', () => {
  const A = new CadDocument();
  const ids = A.addEntities('x', [line(10, 10, 20, 10)]);
  const r = commitPasteBlock(A, planPaste(A, buildClip(A, ids)), [50, 60], { layer: '0' }, 'x');
  assert.match(r.name, /^A\$C[0-9A-F]{8}$/);
  assert.deepEqual(A.blocks.get(r.name).entities[0].startPoint, { x: 0, y: 0 });
  assert.deepEqual(A.items.get(r.id).bbox, [50, 60, 60, 60]);
  let i = 0; // çakışan ad atlanır
  assert.notEqual(pasteBlockName(A, () => (i++ ? 1 : parseInt(r.name.slice(3), 16))), r.name);
});

test('düz metin → MTEXT kaçışları', () => { assert.equal(plainToMText('a{b}\\c\r\nd\n\n'), 'a\\{b\\}\\\\c\\Pd'); });

// ------------------------------------------------------------------ komutlar
test('COPYCLIP + PASTECLIP: seçim kalır, sol alt köşe ekleme noktasına gelir, tek geri alma adımı', async () => {
  const { ed, doc, msgs } = mkEditor();
  const ids = doc.addEntities('x', [line(10, 10, 30, 40), line(12, 12, 15, 15)]);
  ids.forEach((id) => ed.sel.add(id));
  ed.run('COPYCLIP');
  assert.match(msgs.at(-1)[0], /^2 nesne/); assert.equal(ed.sel.size, 2);
  ed.run('PASTECLIP'); await tick();
  assert.match(ed.tool.prompt, /YAPIŞTIR — Ekleme noktasını belirtin/);
  ed.input('100,200');
  assert.equal(ed.tool, null); assert.equal(doc.items.size, 4);
  assert.deepEqual(ents(doc)[2].startPoint, { x: 100, y: 200 });
  assert.deepEqual(ents(doc)[3].startPoint, { x: 102, y: 202 });
  assert.equal(new Set(ents(doc).map((e) => e.handle)).size, 4);
  ed.run('U'); assert.equal(doc.items.size, 2);
  // Enter: nokta verilmezse yapıştırılmaz; pano okunurken yazılan nokta (betik) kaybolmaz
  ed.run('PASTECLIP'); await tick(); ed.enter(); assert.equal(doc.items.size, 2);
  ed.run('PASTECLIP'); ed.input('0,0'); await tick(); assert.equal(doc.items.size, 4);
  // Esc okuma sırasında iptal eder
  ed.run('PASTECLIP'); ed.cancel(); await tick(); assert.equal(ed.tool, null); assert.equal(doc.items.size, 4);
});

test('seçimsiz COPYCLIP "Nesneleri seçin" ister; CUTCLIP siler ve PASTEORIG yerine koyar', async () => {
  const { ed, doc } = mkEditor();
  const [a] = doc.addEntities('x', [line(7, 8, 30, 40)]);
  ed.run('CUTCLIP'); assert.equal(ed.pendingCommand, 'cutclip');
  ed.sel.add(a); ed.enter();
  assert.equal(doc.items.size, 0); assert.equal(ed.sel.size, 0);
  ed.run('PASTEORIG'); await tick();
  assert.equal(ed.tool, null);
  assert.deepEqual(ents(doc)[0].startPoint, { x: 7, y: 8 });
});

test('COPYBASE: seçim varken baz noktası; seçim yokken önce baz, sonra seçim (AutoCAD sırası)', async () => {
  const { ed, doc } = mkEditor();
  const [a] = doc.addEntities('x', [line(0, 0, 10, 0)]);
  ed.run('COPYBASE'); ed.input('10,0');
  assert.ok(ed.lispSelect); ed.sel.add(a); ed.enter(); await tick();
  ed.run('PASTEBLOCK'); await tick(); ed.input('50,50');
  const ins = ents(doc)[1];
  assert.equal(ins.type, 'INSERT'); assert.deepEqual(ins.insertionPoint, { x: 50, y: 50, z: 0 });
  assert.deepEqual(doc.blocks.get(ins.name).entities[0].startPoint, { x: -10, y: 0 });
  assert.equal(ed.sel.size, 0, 'istemde seçilenler komutla birlikte bırakılır (Ü3.1)');
  ed.sel.add(a); ed.run('COPYBASE'); ed.input('5,0'); ed.run('PASTECLIP'); await tick(); ed.input('5,5');
  assert.deepEqual(ents(doc)[2].startPoint, { x: 0, y: 5 });
});

test('PASTECLIP / PASTEBLOCK → U → REDO: katman listesi yenilenir, geçerli katman düşerse 0 olur', async () => {
  const { ed, doc, app } = mkEditor();
  let n = 0; app.onLayers = () => { n++; };
  const A = new CadDocument(); A.addLayer('Duvar', '#ff0000');
  const src = mkEditor(A); src.ed.sel.add(A.addEntities('x', [line(0, 0, 1, 1, { layer: 'Duvar' })])[0]); src.ed.run('COPYCLIP');
  setHost({ app, editor: ed, renderer: app.renderer, doc, modelDoc: doc });
  ed.run('PASTECLIP'); await tick(); ed.input('5,5');
  assert.equal(n, 1); ed.currentLayer = 'Duvar';
  ed.run('U'); assert.equal(ed.currentLayer, '0'); assert.ok(doc.layers.has('Duvar'), 'geçerli katman değişikliği kendi adımıdır, yapıştırma durur');
  ed.currentLayer = 'Duvar'; registry.sideState.accept(doc); n = 1; // adımsız değişen geçerli katman (sekme değişimi, ortak çalışma)
  ed.run('U'); assert.ok(!doc.layers.has('Duvar')); assert.equal(ed.currentLayer, '0'); assert.equal(n, 2);
  ed.run('REDO'); assert.equal(doc.layers.get('Duvar').color, '#ff0000'); assert.equal(n, 3);
  ed.run('U'); ed.run('PASTEBLOCK'); await tick(); ed.input('5,5');
  const [name] = doc.blocks.keys(); assert.match(name, /^A\$C/);
  ed.run('U'); assert.equal(doc.blocks.size, 0);
  ed.run('REDO'); assert.ok(doc.blocks.has(name)); assert.deepEqual(doc.items.get(doc.order[0]).bbox, [5, 5, 6, 6]);
});

// ------------------------------------------------------------------ sürükle-bırak
const ev = (type, x, y, o = {}) => ({ type, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, preventDefault() {}, ...o });
const { pointerFiltered } = await import('../src/ext-api.js');
const P = {
  down: (ed, e) => pointerFiltered('down', e, ed) || ed.onDown(e), move: (ed, e) => pointerFiltered('move', e, ed) || ed.onMove(e), up: (ed, e) => pointerFiltered('up', e, ed) || ed.onUp(e),
};
const drag = (ed, a, b, o = {}, up = o) => { P.down(ed, ev('down', ...a, o)); P.move(ed, ev('move', a[0] + 10, a[1], o)); P.move(ed, ev('move', ...b, o)); P.up(ed, ev('up', ...b, up)); };

test('seçili nesneyi sürüklemek taşır, Ctrl ile kopyalar; tıklama ve boş alan eski davranışta', () => {
  const { ed, doc } = mkEditor();
  const [a] = doc.addEntities('x', [line(100, 100, 200, 100)]);
  // seçili değilken sürükleme: seçim penceresi
  drag(ed, [130, 100], [140, 150]); assert.equal(doc.undoStack.length, 1);
  ed.sel.clear(); ed.sel.add(a);
  drag(ed, [130, 100], [140, 150]);
  assert.deepEqual(doc.items.get(a).e.startPoint, { x: 110, y: 150 }); assert.ok(ed.sel.has(a)); assert.equal(ed.drag, null); assert.equal(ed.pointers.size, 0);
  drag(ed, [140, 150], [140, 250], { ctrlKey: true });
  assert.equal(doc.items.size, 2); assert.deepEqual(ents(doc)[1].startPoint, { x: 110, y: 250 }); assert.deepEqual(doc.items.get(a).e.startPoint, { x: 110, y: 150 });
  // tutamaç: grip düzenlemesi (nesne taşınmaz)
  ed.sel.clear(); ed.sel.add(a);
  drag(ed, [110, 150], [50, 50]);
  assert.deepEqual(doc.items.get(a).e.endPoint, { x: 210, y: 150 }); assert.deepEqual(doc.items.get(a).e.startPoint, { x: 50, y: 50 });
  // tuval dışına bırakmak iptal; komut sürerken sürükleme yok
  const n = doc.undoStack.length;
  drag(ed, [90, 75], [-20, 75]); assert.equal(doc.undoStack.length, n);
  // sürüklemeden tıklama: seçim
  P.down(ed, ev('down', 90, 75)); P.up(ed, ev('up', 90, 75)); assert.deepEqual([...ed.sel], [a]); assert.equal(doc.undoStack.length, n);
});

test('sağ düğmeyle sürükleme menü açar: taşı, kopyala, blok; sürüklemeden sağ tık bağlam menüsü', () => {
  const { ed, doc, app, menus } = mkEditor();
  const [a] = doc.addEntities('x', [line(100, 100, 200, 100)]);
  let ctx = 0; app.canvasMenu = () => { ctx++; return true; };
  const R = { button: 2 };
  const pick = (id) => { ed.sel.clear(); ed.sel.add(a); drag(ed, [130, 100], [130, 160], R); const it = menus.at(-1).find((x) => x.id === id); assert.ok(it, id); it.run(); };
  ed.sel.add(a);
  P.down(ed, ev('down', 130, 100, R)); assert.equal(ctx, 0); P.up(ed, ev('up', 130, 100, R)); assert.equal(ctx, 1);
  pick('drop:cancel'); assert.equal(doc.undoStack.length, 1);
  pick('drop:copy'); assert.equal(doc.items.size, 2);
  pick('drop:block'); assert.equal(ents(doc)[2].type, 'INSERT'); assert.deepEqual(doc.items.get(doc.order[2]).bbox, [100, 160, 200, 160]);
  pick('drop:move'); assert.equal(doc.items.get(a).e.startPoint.y, 160);
  assert.equal(menus.at(-1).find((x) => x.id === 'drop:orig').disabled, true);
  assert.equal(ctx, 1);
});

test('süreye bağlı sağ tık (SHORTCUTMENU 16): seçili nesne üstünde menü düğme basılıyken açılır', async () => {
  const { ed, doc, app, menus } = mkEditor();
  const [a] = doc.addEntities('x', [line(100, 100, 200, 100)]);
  let ctx = 0, enters = 0; app.canvasMenu = () => { ctx++; return true; }; ed.enter = () => { enters++; };
  const R = { button: 2 }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  setSysvar('SHORTCUTMENU', 27); setSysvar('SHORTCUTMENUDURATION', 100);
  try {
    ed.sel.add(a);
    P.down(ed, ev('down', 130, 100, R)); assert.equal(ctx, 0);
    await wait(160); assert.equal(ctx, 1, 'basılıyken');
    P.up(ed, ev('up', 130, 100, R)); assert.deepEqual([ctx, enters], [1, 0], 'bırakınca ikinci eylem yok');
    // kısa basış: Enter; zamanlayıcı kalmaz
    P.down(ed, ev('down', 130, 100, R)); P.up(ed, ev('up', 130, 100, R)); assert.deepEqual([ctx, enters], [1, 1]);
    // sürükleme zamanlayıcıyı iptal eder
    P.down(ed, ev('down', 130, 100, R)); P.move(ed, ev('move', 150, 100, R)); await wait(160); assert.equal(ctx, 1);
    P.up(ed, ev('up', 150, 120, R)); assert.equal(menus.length, 1); assert.ok(menus[0].some((x) => x.id === 'drop:move'));
    // işaretçi iptali
    P.down(ed, ev('down', 130, 100, R)); pointerFiltered('cancel', ev('cancel', 130, 100, R), ed); await wait(160);
    assert.deepEqual([ctx, enters], [1, 1]);
  } finally { setSysvar('SHORTCUTMENU', 11); setSysvar('SHORTCUTMENUDURATION', 250); }
});

// ------------------------------------------------------------------ Electron
test('electron/ipc/clipboard.cjs: yalnız VoltCAD pano biçimini döndürür (Electron 45: readText Promise)', async () => {
  const M = require('../electron/ipc/clipboard.cjs');
  const doc = new CadDocument(), ids = doc.addEntities('x', [line(0, 0, 1, 1)]);
  const { text } = encodeClip(buildClip(doc, ids));
  const read = async (s) => (await M.readClip({ readText: async () => s })).text;
  assert.equal(await read(text), text);
  for (const s of ['parola123', '', 'x' + text, 'VOLTCAD-CLIP/1 kisa 1\nx']) assert.equal(await read(s), null);
  let h; M.register({ handle: (m, schema, fn) => { h = [m, schema, fn]; } }, { clipboard: { readText: async () => text } });
  assert.equal(h[0], 'read'); assert.equal((await h[2]()).text, text);
});
