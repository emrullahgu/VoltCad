// Ü3.2 — "Nesneleri seçin:" motoru: seçenekler (W L C BOX ALL F WP CP G A R M P U AU SI SU O), kement, "n bulundu", istem API'si.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { SYSVARS } from '../src/sysvars.js';
import { SELECTION_SYSVARS, cycleLasso, drawSelectionOverlay } from '../src/selection.js';
import { SELECT_KW, foundText } from '../src/selectobj.js';
import { polySelect, selfCrosses, simplifyPath } from '../src/selectgeom.js';
import { keywordConflicts, matchKeyword, prompt } from '../src/prompt.js';
import { createGroup, expandPicks } from '../src/groups.js';
import { CommandEngine } from '../src/cmdengine.js';
import { Lisp, PickSet } from '../src/lisp.js';

const set = (n, v) => SYSVARS.set(n, v);
beforeEach(() => { for (const [k, s] of Object.entries(SELECTION_SYSVARS)) SYSVARS.set(k, s.init); });

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, colorIndex: 256, isVisible: true, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });

/** Ekran = dünya, y ters (1 birim = 1 piksel) */
function mk(ents) {
  const doc = new CadDocument();
  doc.addEntities('kur', ents);
  const canvas = { addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const v = { s: 1, cx: 0, cy: 0 };
  const r = {
    canvas, selection: new Set(), hover: null, view: v, W: 1000, H: 1000,
    toScreen: (x, y) => [(x - v.cx) * v.s, (v.cy - y) * v.s], toWorld: (x, y) => [x / v.s + v.cx, v.cy - y / v.s],
    viewRect: () => [-1000, -1000, 1000, 1000], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const log = { prompts: [], msgs: [], found: [], sel: 0 };
  const app = { renderer: r, doc, message: (m) => log.msgs.push(m), prompt: (p) => log.prompts.push(p), onTool() {}, onSelection() { log.sel++; }, selectionMessage: (m) => log.found.push(m), onLayers() {} };
  const ed = new Editor(app);
  const ids = [...doc.order];
  const ev = (x, y, o = {}) => ({ clientX: x, clientY: -y, button: 0, pointerId: 1, pointerType: 'mouse', shiftKey: false, preventDefault() {}, ...o });
  const down = (x, y, o) => ed.onDown(ev(x, y, o));
  const move = (x, y, o) => ed.onMove(ev(x, y, o));
  const up = (x, y, o) => ed.onUp(ev(x, y, o));
  const click = (x, y, o) => { move(x, y, o); down(x, y, o); up(x, y, o); };
  const drag = (a, b, o) => { move(...a, o); down(...a, o); move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, o); move(...b, o); up(...b, o); };
  const sel = () => [...ed.sel].map((id) => ids.indexOf(id)).sort();
  return { ed, doc, r, v, app, log, ids, click, drag, down, move, up, sel };
}
// 0: yatay y=100; 1: yatay y=200; 2: uzun yatay y=300
const three = () => mk([line(100, 100, 200, 100), line(100, 200, 200, 200), line(100, 300, 900, 300)]);
const SH = { shiftKey: true };
/** TAŞI ↵ seçim isteminde */
const moving = () => { const T = three(); T.ed.run('M'); return T; };
const typed = (T, ...a) => a.forEach((s) => T.ed.input(s));

test('seçenekler: kısaltmalar çakışmaz; AutoCAD harfleri iki dilde aynı', () => {
  assert.deepEqual(keywordConflicts(SELECT_KW), []);
  const id = (s, lang) => matchKeyword(s, SELECT_KW, { lang })?.id;
  for (const lang of ['tr', 'en']) {
    const want = { W: 'window', L: 'last', C: 'crossing', BOX: 'box', ALL: 'all', F: 'fence', WP: 'wpolygon', CP: 'cpolygon', G: 'group', A: 'add', R: 'remove', M: 'multiple', P: 'previous', U: 'undo', AU: 'auto', SI: 'single', SU: 'subobject', O: 'object',
      PE: 'window', S: 'last', K: 'crossing', KU: 'box', T: 'all', 'Ç': 'fence', 'PÇ': 'wpolygon', 'KÇ': 'cpolygon', E: 'add', 'çıkar': 'remove', 'ÇO': 'multiple', 'ö': 'previous', GE: 'undo', TE: 'single', N: 'object', 'tümü': 'all', 'önceki': 'previous' };
    for (const [k, v] of Object.entries(want)) assert.equal(id(k, lang), v, `${lang} ${k}`);
  }
});

test('istem: "TAŞI — Nesneleri seçin:"; ? seçenekleri listeler; çipler seçenekleri verir', () => {
  const T = moving();
  assert.equal(T.log.prompts.at(-1), 'TAŞI — Nesneleri seçin:');
  T.ed.input('?');
  assert.match(T.log.msgs.at(-1), /Geçersiz seçim.*PEncere\/Son\/Kesişen/);
  assert.equal(T.ed.pendingCommand, 'move');
  assert.equal(T.ed.promptOptions().length, SELECT_KW.length);
  T.ed.chooseKeyword('_ALL');
  assert.deepEqual(T.sel(), [0, 1, 2]);
});

test('W: yön önemsiz, tümü içeride; C: değen; BOX: yöne bakar; ilk köşe nesnenin üzerinde olabilir', () => {
  const T = moving();
  T.ed.input('W');
  assert.equal(T.log.prompts.at(-1), 'İlk köşeyi belirtin:');
  T.click(250, 350);
  assert.equal(T.log.prompts.at(-1), 'Karşı köşeyi belirtin:');
  T.click(50, 50);
  assert.deepEqual(T.sel(), [0, 1], 'sağdan sola da pencere');
  assert.equal(T.log.prompts.at(-1), 'TAŞI — Nesneleri seçin:');
  T.ed.input('U');
  T.ed.input('C'); T.click(150, 100); T.click(210, 310);
  assert.deepEqual(T.sel(), [0, 1, 2], 'soldan sağa da kesişen; nesneden başlar');
  typed(T, 'U', 'BOX', '250,350', '@-200,-300');
  assert.deepEqual(T.sel(), [0, 1, 2]);
  typed(T, 'U', '_box', '50,50', '250,350');
  assert.deepEqual(T.sel(), [0, 1]);
});

test('Son, Önceki, Tümü, Ekle/Çıkar, Geri al ve "n bulundu" iletileri', () => {
  const T = moving();
  T.ed.input('L');
  assert.deepEqual(T.sel(), [2]);
  assert.equal(T.log.found.at(-1), '1 bulundu');
  T.click(120, 100);
  assert.equal(T.log.found.at(-1), '1 bulundu, toplam 2');
  T.click(120, 100);
  assert.equal(T.log.found.at(-1), '1 bulundu (1 yinelenen), toplam 2');
  T.ed.input('R');
  assert.equal(T.log.prompts.at(-1), 'TAŞI — Seçimden çıkarılacak nesneleri seçin:');
  T.click(120, 100);
  assert.equal(T.log.found.at(-1), '1 bulundu, 1 çıkarıldı, toplam 1');
  T.ed.input('U');
  assert.deepEqual(T.sel(), [0, 2], 'Geri al çıkarılanı geri koyar');
  typed(T, 'A', 'all');
  assert.deepEqual(T.sel(), [0, 1, 2]);
  typed(T, 'U', 'U', 'U');
  assert.deepEqual(T.sel(), []);
  T.ed.input('U');
  assert.match(T.log.msgs.at(-1), /Geri alınacak seçim yok/);
  T.ed.input('P');
  assert.match(T.log.msgs.at(-1), /Önceki seçim kümesi yok/);
  typed(T, '120,100', '');
  assert.equal(T.ed.tool.name, 'move');
  typed(T, '0,0', '10,0');
  T.ed.run('E'); typed(T, 'P');
  assert.deepEqual(T.sel(), [0], 'önceki komutun seçimi');
  typed(T, '');
  assert.equal(T.doc.items.has(T.ids[0]), false);
  T.ed.run('M'); T.ed.input('P');
  assert.deepEqual(T.sel(), [], 'silinen nesne önceki kümeden düşer');
});

test('ALL: kapalı katman girer, donuk ve kilitli girmez; Son görünür nesnedir', () => {
  const T = mk([line(0, 0, 9, 0), line(0, 10, 9, 10, 'K'), line(0, 20, 9, 20, 'D'), line(0, 30, 9, 30, 'L')]);
  T.doc.addLayer('K'); T.doc.addLayer('D'); T.doc.addLayer('L');
  T.doc.layers.get('K').off = true; T.doc.layers.get('D').frozen = true; T.doc.layers.get('L').locked = true;
  T.ed.run('M'); T.ed.input('ALL');
  assert.deepEqual(T.sel(), [0, 1]);
  typed(T, 'U', 'L');
  assert.deepEqual(T.sel(), [0]);
});

test('Çit: açık çizgiyi kesenler; Geri al nokta siler; Enter çiti bitirir, ikinci Enter seçimi', () => {
  const T = moving();
  T.ed.input('F');
  assert.equal(T.log.prompts.at(-1), 'İlk çit noktasını belirtin:');
  T.click(150, 50); T.click(150, 250);
  assert.equal(T.log.prompts.at(-1), 'Sonraki çit noktasını belirtin veya [Geri al]:');
  T.click(150, 350); T.ed.input('U');
  T.ed.enter();
  assert.deepEqual(T.sel(), [0, 1]);
  assert.equal(T.ed.pendingCommand, 'move');
  T.ed.enter();
  assert.equal(T.ed.tool.name, 'move');
});

test('PÇokgen / KÇokgen: içeridekiler / değenler; kendini kesen çokgen reddedilir', () => {
  const T = moving();
  typed(T, 'WP', '50,50', '250,50', '250,250', '50,250', '');
  assert.deepEqual(T.sel(), [0, 1]);
  typed(T, 'U', 'KÇ', '180,150', '400,150', '400,350', '180,350', '');
  assert.deepEqual(T.sel(), [1, 2]);
  typed(T, 'U', 'CP', '0,0', '100,0', '0,50');
  const n = T.log.msgs.length;
  T.ed.input('100,-50');
  assert.equal(T.log.msgs.length, n + 1);
  assert.match(T.log.msgs.at(-1), /kesişemez/);
  T.ed.cancel();
  assert.equal(T.ed.pendingCommand, null);
  assert.equal(T.log.prompts.at(-1), 'Komut:');
});

test('Grup, Çoklu, Tek, Alt nesne', () => {
  const T = three();
  createGroup(T.doc, { name: 'G1', ids: [T.ids[0], T.ids[2]] });
  T.ed.run('M');
  typed(T, 'G', 'yok');
  assert.match(T.log.msgs.at(-1), /Grup bulunamadı: yok/);
  T.ed.input('g1');
  assert.deepEqual(T.sel(), [0, 2]);
  T.ed.input('U');
  T.ed.pickExpand = (ids) => expandPicks(T.doc, ids);
  T.click(120, 100);
  assert.equal(T.log.found.at(-1), '2 bulundu, 1 grup, toplam 2');
  T.ed.pickExpand = null;
  T.ed.input('U');
  T.ed.input('M'); T.click(120, 100); T.click(120, 200); T.click(500, 500);
  assert.deepEqual(T.sel(), [], 'Çoklu: Enter öncesi vurgulanmaz');
  T.ed.enter();
  assert.deepEqual(T.sel(), [0, 1]);
  T.ed.input('SU');
  assert.match(T.log.msgs.at(-1), /Alt nesne/);
  T.ed.cancel();
  T.ed.run('M'); T.ed.input('SI');
  T.click(500, 500); T.click(510, 510);
  assert.equal(T.ed.pendingCommand, 'move', 'boş pencere Tek kipini bitirmez');
  T.click(120, 200);
  assert.equal(T.ed.tool?.name, 'move', 'ilk seçimde istem biter');
  assert.deepEqual(T.sel(), [1]);
});

test('sağ tık ve boş girdi seçimi bitirir; komut adı seçim isteminde komut başlatmaz', () => {
  const T = moving();
  T.click(120, 100);
  T.ed.input('LINE');
  assert.equal(T.ed.pendingCommand, 'move');
  T.down(300, 400, { button: 2 });
  assert.equal(T.ed.tool.name, 'move');
});

test('örtük pencerede F / WP / CP: ilk köşe ilk nokta olur; komut yokken de', () => {
  const T = three();
  T.click(150, 50);
  T.ed.input('F');
  assert.equal(T.log.prompts.at(-1), 'Sonraki çit noktasını belirtin veya [Geri al]:');
  T.click(150, 250); T.ed.enter();
  assert.deepEqual(T.sel(), [0, 1]);
  assert.equal(T.log.prompts.at(-1), 'Komut:');
  assert.equal(T.ed.ss, null);
  T.click(500, 500); T.ed.input('CP'); T.ed.cancel();
  assert.deepEqual(T.sel(), [0, 1], 'ilk Esc yalnız çokgeni bırakır');
  T.click(500, 500); T.ed.input('L');
  assert.equal(T.ed.tool?.name, 'line', 'komut yokken öteki girdiler komuttur');
});

const lasso = (T, pts, { space = 0, ...o } = {}) => { T.move(...pts[0], o); T.down(...pts[0], o); for (const p of pts.slice(1)) T.move(...p, o); for (let i = 0; i < space; i++) assert.ok(cycleLasso(T.ed)); T.up(...pts.at(-1), o); };
test('kement: sağa pencere, sola kesişen, Boşluk türü değiştirir, Shift çıkarır, Esc bırakır', () => {
  const T = three();
  const right = [[50, 50], [250, 60], [260, 250], [60, 250]];
  lasso(T, right);
  assert.deepEqual(T.sel(), [0, 1]);
  assert.match(T.log.prompts.find((p) => /kement/i.test(p)), /Pencere kementi/);
  assert.equal(T.log.prompts.at(-1), 'Komut:');
  T.ed.cancel();
  lasso(T, [[250, 50], [150, 60], [150, 310], [250, 310]]);
  assert.deepEqual(T.sel(), [0, 1, 2]);
  lasso(T, right, SH);
  assert.deepEqual(T.sel(), [2]);
  T.ed.cancel();
  lasso(T, [[50, 150], [250, 150], [250, 310]], { space: 1 });
  assert.deepEqual(T.sel(), [1, 2], 'Boşluk: pencere → kesişen');
  T.ed.cancel();
  lasso(T, [[50, 150], [250, 150], [250, 310]], { space: 2 });
  assert.deepEqual(T.sel(), [2], 'çit: kapanan kenar sayılmaz');
  T.down(50, 50); T.move(250, 60); T.ed.cancel();
  assert.equal(T.ed.drag, null);
  T.up(260, 250);
  assert.deepEqual(T.sel(), [2]);
  assert.equal(cycleLasso(T.ed), false);
});

test('kesişen kement + ESNET: yalnız kementin içindeki uçlar esner (kutusu değil)', () => {
  const T = mk([line(100, 100, 200, 100), line(100, 190, 200, 190)]);
  // üçgen: ilk çizginin sağ ucu içeride; ikincinin sağ ucu kutuda ama üçgenin dışında, çizgi kenarı keser
  lasso(T, [[260, 60], [150, 60], [180, 210]]);
  assert.deepEqual(T.sel(), [0, 1]);
  T.ed.run('S');
  T.ed.tool.onPoint([0, 0]); T.ed.tool.onPoint([10, 0]);
  const xs = (i) => { const e = T.doc.items.get(T.ids[i]).e; return [e.startPoint.x, e.endPoint.x]; };
  assert.deepEqual([xs(0), xs(1)], [[100, 210], [100, 200]]);
});

test('hover: Çıkar kipinde yalnız seçili nesne; alt istemde vurgu yok', () => {
  const T = moving();
  T.move(120, 100);
  assert.equal(T.r.hover, T.ids[0]);
  T.click(120, 100); T.ed.input('R');
  T.move(120, 200);
  assert.equal(T.r.hover, null);
  T.move(120, 100);
  assert.equal(T.r.hover, T.ids[0]);
  T.ed.input('F'); T.move(121, 100);
  assert.equal(T.r.hover, null);
});

test("şeffaf 'Z seçim oturumunu korur: Çıkar kipi, süren çit, Geri al; 'Z Nesne kendi seçimini yapar", () => {
  const T = moving();
  typed(T, 'ALL', 'R', 'F', '150,50');
  T.ed.input("'Z"); T.ed.input('0.5x');
  assert.equal(T.log.prompts.at(-1), 'Sonraki çit noktasını belirtin veya [Geri al]:');
  typed(T, '150,250', '');
  assert.deepEqual(T.sel(), [2]);
  let box = null; T.r.zoomBox = (b) => { box = b; };
  T.ed.cancel();
  T.ed.run('Z'); T.ed.input('O');
  assert.match(T.log.prompts.at(-1), /Nesneleri seçin:$/);
  typed(T, 'W', '50,50', '250,250');
  assert.deepEqual(T.sel(), [0, 1]);
  T.ed.enter();
  assert.deepEqual(box, [100, 100, 200, 200]);
  assert.equal(T.ed.tool, null);
  assert.deepEqual(T.sel(), [], 'aracın seçimi önceki seçimin yerini almaz');
});

test("istem API'si: inputKind 'selection' — tık ve seçenekler motora gider, onSelection kimlikleri alır, dış seçim geri gelir", () => {
  const T = three();
  T.click(120, 200);
  let got = null, own = 0;
  const tool = { name: 'x', pts: [] };
  prompt(T.ed, tool, 'Kesen kenarları seçin', { title: 'X', inputKind: 'selection', keywords: [{ key: 'mOde', tr: 'Mod' }], onKeyword: () => { own++; }, onSelection: (ids) => { got = ids; T.ed.finishTool(); } });
  T.ed.tool = tool;
  assert.deepEqual(T.sel(), []);
  T.ed.osnap = true;
  T.click(120, 100); T.ed.input('Mod'); T.ed.input('L');
  assert.equal(own, 1, 'aracın kendi seçeneği önceliklidir (O / Mod)');
  T.ed.enter();
  assert.deepEqual(got.map((id) => T.ids.indexOf(id)), [0, 2]);
  assert.deepEqual(T.sel(), [1]);
  T.ed.tool = tool; prompt(T.ed, tool, 'Kesen kenarları seçin', { inputKind: 'selection', onSelection() {} });
  T.click(120, 100); T.ed.cancel(true);
  assert.deepEqual(T.sel(), [1], 'sessiz iptal dış seçimi geri getirir');
});

test('askSelection: seçenekler çalışır; ? seçimi bitirmez', async () => {
  const T = three();
  const p = T.ed.askSelection('Sembolleri seçin');
  assert.equal(T.log.prompts.at(-1), 'Sembolleri seçin');
  typed(T, 'F', '150,50', '150,250', '');
  assert.equal(T.log.prompts.at(-1), 'Sembolleri seçin');
  T.ed.enter();
  assert.deepEqual((await p).map((id) => T.ids.indexOf(id)), [0, 1]);
});

test('betik ve ssget aynı seçenekleri kullanır', async () => {
  const T = three();
  const host = { doc: T.doc, editor: T.ed, app: T.app, prevSelection: [T.ids[1]] };
  const eng = new CommandEngine(host);
  const run = async (...q) => { eng.q = q; const r = (await eng.selection()).map((id) => T.ids.indexOf(id)); assert.deepEqual(eng.q, []); return r; };
  assert.deepEqual(await run('_F', '150,50', '150,250', '', ''), [0, 1]);
  assert.deepEqual(await run('ALL', 'R', 'L', 'U', '_W', '50,50', '250,150', ''), [1, 2]);
  assert.deepEqual(await run('CP', '150,50', '160,50', '160,150', '150,150', '', 'A', '120,200', ''), [0, 1]);
  assert.deepEqual(await run('SI', '120,200'), [1]);
  const lisp = new Lisp({ ...host, print() {} });
  const ss = await lisp.evalString("(ssget \"_F\" '((150.0 50.0) (150.0 250.0)))");
  assert.ok(ss instanceof PickSet);
  assert.deepEqual(ss.ids.map((id) => T.ids.indexOf(id)), [0, 1]);
});

test('geometri: blok/yazı/içbükey çokgen, kendini kesme, yol sadeleştirme', () => {
  const T = mk([line(10, 90, 90, 90), { type: 'TEXT', layer: '0', colorIndex: 256, isVisible: true, text: 'ABCD', textHeight: 10, startPoint: { x: 200, y: 0, z: 0 } }]);
  const at = (pts, m) => polySelect(T.doc, pts, m).map((id) => T.ids.indexOf(id));
  const U = [[0, 0], [100, 0], [100, 100], [60, 100], [60, 50], [40, 50], [40, 100], [0, 100]]; // U: iki uç içeride, orta dışarıda
  assert.deepEqual(at(U, 'window'), []);
  assert.deepEqual(at(U, 'crossing'), [0]);
  assert.deepEqual(at([[205, 2], [207, 2], [207, 4]], 'crossing'), [1], 'yazının içindeki çokgen');
  assert.equal(selfCrosses([[0, 0], [10, 0], [10, 10]], [5, -5]), true);
  assert.equal(selfCrosses([[0, 0], [10, 0], [10, 10]], [0, 10]), false);
  assert.deepEqual(simplifyPath([[0, 0], [1, 0.1], [2, 0], [2, 5]], 0.5), [[0, 0], [2, 0], [2, 5]]);
  assert.equal(foundText({ n: 3, total: 3 }), '3 bulundu');
});

test('kaplama: kement/çokgen kapalı ve dolgulu, çit açık çizilir', () => {
  const T = moving();
  const log = [];
  const ctx = new Proxy({}, { get: (_, k) => (...a) => { log.push([k, ...a]); }, set: () => true });
  typed(T, 'F', '150,50', '150,250');
  drawSelectionOverlay(ctx, T.r, T.ed);
  assert.ok(!log.some(([k]) => k === 'fill' || k === 'closePath'));
  T.ed.enter(); log.length = 0;
  T.down(500, 500); T.move(600, 500); T.move(600, 600);
  drawSelectionOverlay(ctx, T.r, T.ed);
  assert.ok(log.some(([k]) => k === 'fill') && log.some(([k]) => k === 'closePath'));
});
