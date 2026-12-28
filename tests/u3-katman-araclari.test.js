// Ü3.6 — Katman araçları: LAYMCUR, LAYISO/LAYUNISO, LAYOFF, LAYFRZ, LAYLCK/LAYULK, LAYON, LAYTHW, LAYMCH, LAYCUR, LAYMRG, LAYDEL
// (src/laytools.js, src/ext/laytools.js, src/props/picker.js; docs/features/katman-araclari.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { setHost, setSysvar, getSysvar } from '../src/ext-api.js';
import { installCommitGuard } from '../src/review/mode.js';
import { isolateEdits, lockFade, walkEdits, walkView, setWalkView, countByLayer, layerRemovable } from '../src/laytools.js';
import { layerAt } from '../src/ext/laytools.js';

const line = (y, layer, extra = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: 0, y, z: 0 }, endPoint: { x: 100, y, z: 0 }, ...extra });
function mk() {
  const doc = new CadDocument();
  for (const n of ['A', 'B', 'C']) doc.addLayer(n);
  const ids = doc.addEntities('x', [line(0, 'A'), line(20, 'B'), line(40, 'C'), line(60, '0')]);
  const renderer = { canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const msgs = [];
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, aliases: {} };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer, get doc() { return ed.doc; }, modelDoc: doc, toast: (m) => msgs.push(m) });
  const L = (n) => doc.layers.get(n);
  const click = (y, x = 50) => ed.tool.onPoint([x, y]);
  const undo = () => doc.undo();
  return { ed, doc, ids, msgs, L, click, undo, app };
}

test('LAYMCUR: nesnenin katmanı geçerli olur, geri alınır; donmuş katman olmaz', () => {
  const { ed, click, undo, msgs } = mk();
  ed.run('LAYMCUR'); click(20);
  assert.equal(ed.currentLayer, 'B'); assert.equal(ed.tool, null); assert.match(msgs.at(-1), /"B" artık geçerli/);
  undo(); assert.equal(ed.currentLayer, '0');
});

test('LAYISO varsayılanı kilitle ve soldur; LAYUNISO yalnız yalıtımın değiştirdiklerini geri alır', () => {
  const { ed, L, click, doc, msgs, undo } = mk();
  L('C').locked = true;
  ed.run('LAYISO'); click(0); ed.enter();
  assert.deepEqual(['0', 'A', 'B', 'C'].map((n) => L(n).locked), [true, false, true, true]);
  assert.equal(ed.currentLayer, 'A'); assert.match(msgs.at(-1), /"A" katmanı yalıtıldı/);
  undo(); assert.equal(L('B').locked, false); assert.equal(ed.currentLayer, '0');
  doc.redo(); assert.equal(L('B').locked, true);
  L('B').locked = false; // yalıtımdan sonra elle açıldı: korunur
  L('B').off = true;
  ed.run('LAYUNISO');
  assert.deepEqual(['0', 'A', 'B', 'C'].map((n) => L(n).locked), [false, false, false, true]); // C zaten kilitliydi
  assert.equal(L('B').off, true);
  ed.run('LAYUNISO'); assert.match(msgs.at(-1), /yalıtımı yok/);
});

test('LAYISO Ayarlar: Kapat kipi ve soldurma değeri istemden', () => {
  const { ed, L, click } = mk();
  ed.run('LAYISO'); ed.input('S'); ed.input('O'); click(20); ed.enter();
  assert.deepEqual(['0', 'A', 'B'].map((n) => L(n).off), [true, true, false]);
  ed.run('LAYUNISO'); assert.equal(L('A').off, false);
  ed.run('LAYISO'); ed.input('Ayarlar'); ed.input('_Lock'); assert.match(ed.tool.prompt, /Soldurma değerini girin/);
  ed.input('70'); assert.equal(getSysvar('LAYLOCKFADECTL'), 70); assert.match(ed.tool.prompt, /Yalıtılacak/);
  ed.cancel(); setSysvar('LAYLOCKFADECTL', 50);
});

test('LAYOFF: döngü, komut içi Geri al, geçerli katman onayı', () => {
  const { ed, L, click } = mk();
  ed.run('LAYOFF'); click(0); click(20);
  assert.equal(L('A').off, true); assert.equal(L('B').off, true); assert.match(ed.tool.prompt, /Geri al/);
  ed.input('U'); assert.equal(L('B').off, false); assert.equal(L('A').off, true);
  click(60); assert.match(ed.tool.prompt, /geçerli katman, kapatılsın mı\? \[Evet\/Hayır\] <Hayır>/);
  ed.enter(); assert.equal(L('0').off, false);
  click(60); ed.input('E'); assert.equal(L('0').off, true);
  ed.enter(); assert.equal(ed.tool, null);
  ed.run('LAYON'); assert.ok([...ed.doc.layers.values()].every((x) => !x.off));
});

test('LAYFRZ geçerli katmanı dondurmaz; LAYTHW çözer; kilitli katmandaki nesne de tıklanır', () => {
  const { ed, L, click, msgs } = mk();
  L('A').locked = true;
  ed.run('LAYFRZ'); click(0); assert.equal(L('A').frozen, true);
  click(60); assert.equal(L('0').frozen, false); assert.match(msgs.at(-1), /dondurulamaz/);
  ed.enter(); ed.run('LAYTHW'); assert.equal(L('A').frozen, false);
  ed.run('LAYULK'); click(0); assert.equal(L('A').locked, false);
  ed.run('LAYLCK'); click(20); assert.equal(L('B').locked, true);
  assert.equal(ed.doc.isLocked({ e: { layer: 'B' } }), true); // geçici örtme kalkmış
});

test('LAYMCH ve LAYCUR: nesneler hedef / geçerli katmana; ad yazarak', () => {
  const { ed, doc, ids, click, undo } = mk();
  ed.run('LAYMCH'); click(0); click(20); ed.enter(); click(40);
  assert.deepEqual(ids.slice(0, 2).map((i) => doc.items.get(i).e.layer), ['C', 'C']);
  undo(); assert.equal(doc.items.get(ids[0]).e.layer, 'A');
  ed.sel.add(ids[0]); ed.run('LAYMCH'); ed.input('Ad'); ed.input('b'); // önceden seçim: doğrudan hedef istemi
  assert.equal(doc.items.get(ids[0]).e.layer, 'B');
  ed.run('LAYCUR'); click(40); ed.enter();
  assert.equal(doc.items.get(ids[2]).e.layer, '0');
});

/** Blok ve pafta içeren çizim */
function rich() {
  const m = mk(), { doc } = m;
  doc.blocks.set('BL', { name: 'BL', basePoint: { x: 0, y: 0 }, entities: [line(1, 'A'), line(2, 'B')], _vis: { states: [{ name: 'S1', idx: [0, 1] }, { name: 'S2', idx: [1] }] } });
  const [ins] = doc.addEntities('b', [{ type: 'INSERT', layer: 'B', name: 'BL', insertionPoint: { x: 0, y: 200, z: 0 }, attribs: [{ type: 'ATTRIB', layer: 'A', tag: 'T', text: { text: '1', startPoint: { x: 0, y: 0 }, textHeight: 1 } }] }]);
  doc.layouts = [{ name: 'P1', entities: [line(0, 'A'), line(1, 'C')], viewports: [{ layer: 'A' }] }, { name: 'P2', entities: [line(0, 'A')], viewports: [] }];
  doc.paperDoc(doc.layouts[1]);
  return { ...m, ins };
}
const p2 = (doc) => [...doc.layouts[1]._doc.items.values()].map((i) => i.e.layer);

test('LAYMRG: bloklar, öznitelikler, paftalar ve pencereler hedefe; katman silinir; tek adımda geri alınır', () => {
  const { ed, doc, ids, ins, click, undo } = rich();
  const order = [...doc.layers.keys()], ref = doc.layers.get('A');
  ed.run('LAYMRG'); click(0); ed.enter(); click(20);
  assert.match(ed.tool.prompt, /"A" katmanı "B" katmanıyla birleştirilip silinecek/);
  ed.input('Evet');
  const check = () => {
    assert.equal(doc.layers.has('A'), false); assert.equal(doc.items.get(ids[0]).e.layer, 'B');
    assert.equal(doc.items.get(ins).e.attribs[0].layer, 'B'); assert.equal(doc.blocks.get('BL').entities[0].layer, 'B');
    assert.equal(doc.layouts[0].entities[0].layer, 'B'); assert.equal(doc.layouts[0].viewports[0].layer, 'B'); assert.deepEqual(p2(doc), ['B']);
  };
  check();
  undo();
  assert.deepEqual([...doc.layers.keys()], order); assert.equal(doc.layers.get('A'), ref);
  assert.equal(doc.items.get(ids[0]).e.layer, 'A'); assert.equal(doc.blocks.get('BL').entities[0].layer, 'A');
  assert.equal(doc.layouts[0].viewports[0].layer, 'A'); assert.deepEqual(p2(doc), ['A']);
  doc.redo(); check();
});

test('LAYDEL: bütün alanlardaki nesneler ve blok içindekiler silinir; görünürlük dizinleri kayar; geri alınır', () => {
  const { ed, doc, ids, ins, click, undo, msgs } = rich();
  ed.run('LAYDEL'); click(60); assert.match(msgs.at(-1), /silinemez/); // 0 katmanı
  click(0); ed.enter(); assert.match(ed.tool.prompt, /UYARI/);
  ed.enter(); assert.equal(doc.layers.has('A'), true); // varsayılan Hayır
  ed.run('LAYDEL'); click(0); ed.enter(); ed.input('Y');
  assert.equal(doc.layers.has('A'), false); assert.equal(doc.items.has(ids[0]), false);
  assert.equal(doc.items.get(ins).e.attribs.length, 0);
  assert.deepEqual(doc.blocks.get('BL')._vis.states.map((s) => s.idx), [[0], [0]]);
  assert.equal(doc.layouts[0].entities.length, 1); assert.equal(doc.layouts[0].viewports.length, 0); assert.deepEqual(p2(doc), []);
  undo();
  assert.equal(doc.items.get(ids[0]).e.layer, 'A'); assert.equal(doc.order.indexOf(ids[0]), 0);
  assert.deepEqual(doc.blocks.get('BL')._vis.states.map((s) => s.idx), [[0, 1], [1]]);
  assert.equal(doc.layouts[0].entities.length, 2); assert.equal(doc.layouts[0].viewports.length, 1); assert.deepEqual(p2(doc), ['A']);
  assert.ok(layerRemovable(doc, 'DEFPOINTS', '0')); assert.ok(layerRemovable(doc, 'A', 'A')); assert.equal(layerRemovable(doc, 'A', '0'), null);
});

test('commit koruması (inceleme modu) katman işlemini bütünüyle geri alır', () => {
  const { ed, doc, L, click } = rich();
  const un = installCommitGuard(CadDocument.prototype, { isActive: () => true });
  try {
    ed.run('LAYMRG'); click(0); ed.enter(); click(20); ed.input('Evet');
    assert.equal(doc.layers.has('A'), true); assert.deepEqual(p2(doc), ['A']); assert.equal(doc.blocks.get('BL').entities[0].layer, 'A');
    ed.run('LAYOFF'); click(40); assert.equal(L('C').off, false);
  } finally { un(); }
});

test('blok iç içelik düzeyi: Blok → bloğun katmanı, Nesne → iç nesnenin katmanı, dış referans → iç katman', () => {
  const { doc, ins } = rich(), it = doc.items.get(ins);
  assert.equal(layerAt(it, [50, 201], 'block'), 'B'); assert.equal(layerAt(it, [50, 201], 'entity'), 'A'); assert.equal(layerAt(it, [50, 201], 'none'), 'B');
  const x = { e: { type: 'INSERT', layer: '0' }, prims: [{ t: 'pl', pts: [0, 0, 10, 0], layer: 'dis|DUVAR' }] };
  assert.equal(layerAt(x, [5, 0], 'block'), 'dis|DUVAR'); assert.equal(layerAt(x, [5, 0], 'none'), '0');
});

test('LAYWALK düzenlemeleri, sayımlar; yalıtım donmuş katmanı çözer', () => {
  const { doc, L } = rich();
  L('A').frozen = true;
  assert.deepEqual(isolateEdits(doc, new Set(['A']), 'off').map((e) => e.name), ['0', 'A', 'B', 'C']);
  assert.deepEqual(walkEdits(doc, new Set(['B']), new Set(['0'])).map((e) => [e.name, e.after.off]), [['A', true], ['C', true]]);
  assert.deepEqual([...countByLayer(doc)].sort(), [['0', 1], ['A', 4], ['B', 2], ['C', 2]]); // A: açılmamış P1'in penceresi de sayılır (açılınca zaten sayılıyordu)
});

test('LAYLOCKFADECTL: kilitli katman rengi soldurulur; nesne saydamlığı katmanınkini ezer', () => {
  assert.equal(lockFade(50), 0.5); assert.equal(lockFade(0), 1); assert.equal(lockFade(-50), 1);
  const { doc, L } = mk();
  const col = (over, layer = 'A') => Renderer.prototype.colorOf.call({ doc, darkBg: true, layerColor: () => '#ff0000', ...over }, { layer });
  assert.equal(col({}), '#ff0000');
  L('A').locked = true;
  assert.equal(col({ _lockAlpha: 0.5 }), 'rgba(255,0,0,0.50)'); assert.equal(col({ _lockAlpha: 1 }), '#ff0000');
  L('B').transparency = 40;
  assert.equal(col({}, 'B'), 'rgba(255,0,0,0.60)'); assert.equal(col({ _entAlpha: 1 }, 'B'), '#ff0000');
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('LAYISO durumu başka çizim açılınca silinir: LAYUNISO yeni çizimin katmanlarına dokunmaz', () => {
  const { ed, doc, L, click, msgs } = mk();
  const other = JSON.parse(JSON.stringify(doc.toNative()));
  for (const x of other.layers) if (x.name === '0' || x.name === 'B') x.locked = true;
  for (let i = 0; i < 2; i++) { // ikinci yalıtım da (dinleyici bir kez kurulur)
    ed.run('LAYISO'); click(0); ed.enter();
    assert.equal(L('B').locked, true);
    doc.loadNative(structuredClone(other), 'iki');
    ed.run('LAYUNISO');
    assert.match(msgs.at(-1), /yalıtımı yok/);
    assert.deepEqual(['0', 'A', 'B', 'C'].map((n) => L(n).locked), [true, false, true, false]);
  }
});

test('LAYMRG: geçerli katman donmuş katmana birleştirilemez (tıkla ve adla); geçerli değilse birleştirilir', () => {
  const { ed, doc, L, click, msgs } = mk();
  ed.currentLayer = 'A'; L('B').frozen = true;
  ed.run('-LAYMRG'); click(0); ed.enter();
  ed.input('Ad'); ed.input('B');
  assert.match(msgs.at(-1), /Dondurulmuş katman geçerli yapılamaz/); assert.match(ed.tool.prompt, /Hedef katmandaki nesneyi/);
  L('B').frozen = false; L('C').frozen = true; ed.input('Ad'); ed.input('C');
  assert.match(msgs.at(-1), /Dondurulmuş/); assert.ok(doc.layers.has('A'));
  ed.input('Ad'); ed.input('B'); ed.input('E');
  assert.equal(ed.currentLayer, 'B'); assert.equal(doc.layers.has('A'), false);
  ed.currentLayer = '0'; // kaynak geçerli katman değil: donmuş hedef olur
  ed.run('-LAYMRG'); click(20); ed.enter(); ed.input('Ad'); ed.input('C'); ed.input('E');
  assert.equal(doc.layers.has('B'), false); assert.equal(ed.currentLayer, '0');
});

test('LAYISO ve LAYCUR önceden seçimle istemsiz çalışır; seçimsizken istem açılır ve Enter asıl komutu yineler', () => {
  const { ed, doc, ids, L } = mk();
  ed.sel.add(ids[1]); ed.run('LAYISO');
  assert.equal(ed.tool, null); assert.equal(ed.sel.size, 0); assert.equal(ed.currentLayer, 'B');
  assert.deepEqual(['0', 'A', 'B', 'C'].map((n) => L(n).locked), [true, true, false, true]);
  ed.run('LAYUNISO');
  ed.sel.add(ids[0]); ed.run('LAYCUR');
  assert.equal(ed.tool, null); assert.equal(doc.items.get(ids[0]).e.layer, 'B');
  ed.run('LAYISO'); assert.match(ed.tool.prompt, /Yalıtılacak/); ed.cancel();
  assert.equal(ed.lastCommand, 'layiso');
});

test('LAYWALK görünümü katman kayıtlarına yazmaz: kayıt özgün durumu saklar, aradaki katman değişikliği korunur', () => {
  const { ed, doc, ids, L } = rich();
  L('C').frozen = true;
  const before = JSON.stringify(doc.toNative().layers), known = new Set(doc.layers.keys());
  const vis = () => ids.map((i) => doc.isVisible(doc.items.get(i)));
  setWalkView(doc, walkView(known, new Set(['C'])));
  assert.deepEqual(vis(), [false, false, true, false]); // donmuş C gösterilir, ötekiler gizli
  assert.equal(doc.primVisible({ layer: 'A' }), false);
  assert.equal(doc.layouts[1]._doc.primVisible({ layer: 'A' }), false); // paftalar da
  assert.equal(JSON.stringify(doc.toNative().layers), before);
  doc.addLayer('YENI'); assert.equal(doc.primVisible({ layer: 'YENI' }), true); // sonradan eklenen katman gizlenmez
  assert.deepEqual(walkEdits(doc, new Set(['C']), new Set(), known).map((x) => x.name), ['0', 'A', 'B', 'C']);
  ed.run('LAYTHW'); assert.deepEqual(vis(), [false, false, true, false]);
  setWalkView(doc, null);
  assert.equal(L('C').frozen, false); assert.deepEqual(vis(), [true, true, true, true]);
});

/** LAYWALK paneli için en küçük DOM taklidi */
function fakeDom() {
  const el = (tag, attrs, ...kids) => {
    const n = { tag, kids: [], on: {}, ...attrs, value: attrs?.value ?? '', style: {}, append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; }, remove() {}, focus() {}, querySelector() { return null; },
      addEventListener(k, f) { this.on[k] = f; }, get selectedOptions() { return this.kids.filter((k) => k.selected); } };
    n.kids = kids.flat().filter((k) => k != null);
    return n;
  };
  const wrap = el('div'), find = (n, f) => (f(n) ? n : (n.kids || []).map((k) => (k?.kids ? find(k, f) : null)).find(Boolean));
  return { h: el, wrap, find: (f) => find(wrap, f) };
}
test('LAYWALK paneli: açıkken katman tablosu değişmez; kapanışta LAYOFF korunur; kutu kapalıysa görünüm tek adımda kalıcı', () => {
  const m = mk(), { ed, doc, L } = m, D = fakeDom(), old = globalThis.document;
  globalThis.document = { getElementById: () => D.wrap };
  setHost({ app: m.app, editor: ed, renderer: ed.r, doc, modelDoc: doc, h: D.h, toast() {} });
  try {
    const open = () => { D.wrap.kids = []; ed.run('LAYWALK'); return { list: D.find((n) => n.tag === 'select'), keep: D.find((n) => n.type === 'checkbox'), close: D.find((n) => n.class === 'btn small primary') }; };
    const only = (p, name) => { for (const o of p.list.kids) o.selected = o.value === name; p.list.on.change(); };
    let p = open(); only(p, 'B');
    assert.equal(doc.primVisible({ layer: 'A' }), false); assert.equal(L('A').off, false);
    L('C').off = true; // başka komut
    p.close.onclick();
    assert.equal(L('C').off, true); assert.equal(doc.primVisible({ layer: 'A' }), true); assert.equal(doc.layers.walk, undefined);
    L('C').off = false;
    p = open(); only(p, 'B'); p.keep.checked = false;
    const n = doc.undoStack.length;
    p.close.onclick();
    assert.equal(doc.undoStack.length, n + 1); assert.deepEqual(['0', 'A', 'B', 'C'].map((x) => L(x).off), [true, true, false, true]);
    doc.undo(); assert.ok([...doc.layers.values()].every((x) => !x.off));
    p = open(); only(p, 'B'); doc.loadNative(doc.toNative(), 'y'); // yükleme görünümü bırakır
    assert.equal(doc.layers.walk, undefined);
  } finally { if (old === undefined) delete globalThis.document; else globalThis.document = old; }
});
