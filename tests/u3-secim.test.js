// Ü3.1 — AutoCAD seçim modeli: PICKADD, tık-tık ve sürükleme penceresi, yön, Shift, önizleme, döngü, PICKFIRST, Esc.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { SYSVARS } from '../src/sysvars.js';
import { SELECTION_SYSVARS, applyPick, cycleHover, toggleCycling, cyclingOn, drawSelectionOverlay, updateHover } from '../src/selection.js';
import '../src/ext/offset2d.js'; // OFFSET (Ü1.10: eklentide)
import { cycleItems } from '../src/ext/selection.js';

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
  const log = { prompts: [], msgs: [], sel: 0 };
  const app = { renderer: r, doc, message: (m) => log.msgs.push(m), prompt: (p) => log.prompts.push(p), onTool() {}, onSelection() { log.sel++; } };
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

test('applyPick: PICKADD 0/1/2 ve Shift', () => {
  const s = new Set([1]);
  assert.deepEqual(applyPick(s, [2], { pickadd: 2 }), [2]);
  assert.deepEqual([...s], [1, 2]);
  applyPick(s, [1], { pickadd: 2, shift: true });
  applyPick(s, [9], { pickadd: 1, shift: true });
  assert.deepEqual([...s], [2], 'Shift yalnız çıkarır, eklemez');
  applyPick(s, [3], { pickadd: 0 });
  assert.deepEqual([...s], [3]);
  applyPick(s, [4], { pickadd: 0, shift: true });
  assert.deepEqual([...s], [3, 4]);
  applyPick(s, [3], { pickadd: 0, shift: true });
  assert.deepEqual([...s], [4]);
});

test('PICKADD=2: tık ekler, Shift+tık çıkarır, boş yere tık seçimi silmez', () => {
  const T = three();
  T.click(120, 100); T.click(120, 200);
  assert.deepEqual(T.sel(), [0, 1]);
  T.click(130, 100);
  assert.deepEqual(T.sel(), [0, 1], 'seçili nesneye tık seçimi bozmaz');
  T.click(130, 100, SH);
  assert.deepEqual(T.sel(), [1]);
  T.click(130, 100, SH);
  assert.deepEqual(T.sel(), [1], 'Shift seçili olmayanı eklemez');
  T.click(500, 500);
  assert.deepEqual(T.sel(), [1]);
  assert.ok(T.ed.selWin, 'boş yer pencere başlatır');
});

test('PICKADD=0: tık yerine geçer; boş pencere temizler', () => {
  set('PICKADD', 0);
  const T = three();
  T.click(120, 100); T.click(120, 200);
  assert.deepEqual(T.sel(), [1]);
  T.click(120, 100, SH);
  assert.deepEqual(T.sel(), [0, 1]);
  T.click(500, 500); T.click(520, 520);
  assert.deepEqual(T.sel(), []);
});

test('tık-tık pencere: soldan sağa yalnız tümü içeridekiler, sağdan sola değenler', () => {
  const T = three();
  T.click(50, 50);
  assert.equal(T.log.prompts.at(-1), 'Karşı köşeyi belirtin veya [Çit/PÇokgen/KÇokgen]:');
  T.move(250, 350);
  T.click(250, 350);
  assert.deepEqual(T.sel(), [0, 1], 'uzun çizgi yalnız kısmen içeride');
  assert.equal(T.ed.selWin, null);
  assert.equal(T.log.prompts.at(-1), 'Komut:');
  T.ed.cancel();
  T.click(250, 350); T.click(50, 50);
  assert.deepEqual(T.sel(), [0, 1, 2]);
  T.click(50, 250, SH); T.click(250, 50, SH);
  assert.deepEqual(T.sel(), [2], 'Shift+pencere çıkarır');
});

test('sürükleme penceresi (kement kapalı): iki yön, Shift çıkarır, seçime ekler', () => {
  set('PICKAUTO', 1);
  const T = three();
  T.drag([50, 50], [250, 150]);
  assert.deepEqual(T.sel(), [0]);
  T.drag([400, 350], [300, 280]);
  assert.deepEqual(T.sel(), [0, 2], 'önceki seçim korunur');
  T.drag([210, 150], [150, 50], SH);
  assert.deepEqual(T.sel(), [2]);
  assert.equal(T.ed.selWin, null, 'sürükleme bittikten sonra pencere kalmaz');
});

test('pencere açıkken kaydırma/yakınlaştırma ilk köşeyi (dünya) korur; ikinci köşe yazılabilir', () => {
  const T = three();
  T.click(50, 50);
  T.v.s = 2; T.v.cx = 10; T.v.cy = 20;
  const [sx, sy] = T.r.toScreen(250, 150);
  T.click(sx, -sy);
  assert.deepEqual(T.sel(), [0]);
  T.v.s = 1; T.v.cx = 0; T.v.cy = 0;
  T.click(50, 150);
  T.ed.input('@200,100');
  assert.deepEqual(T.sel(), [0, 1]);
});

test('PICKDRAG 0: sürüklemek pencereyi bitirmez; 1: tık-tık yok', () => {
  set('PICKDRAG', 0);
  let T = three();
  T.drag([50, 50], [250, 150]);
  assert.deepEqual(T.sel(), []);
  T.click(250, 150);
  assert.deepEqual(T.sel(), [0]);
  set('PICKDRAG', 1);
  T = three();
  T.click(50, 50);
  assert.equal(T.ed.selWin ?? null, null);
  T.drag([50, 50], [250, 150]);
  assert.deepEqual(T.sel(), [0]);
});

test('PICKAUTO: 0 pencere yok; nesne üzerinden sürükleme bit 2 ile pencere, yoksa nesne seçilir', () => {
  let T = three();
  T.drag([150, 100], [90, 210]);
  assert.deepEqual(T.sel(), [0], 'varsayılan 5: basılan nesne');
  set('PICKAUTO', 3);
  T = three();
  T.drag([150, 100], [90, 210]);
  assert.deepEqual(T.sel(), [0, 1]);
  set('PICKAUTO', 0);
  T = three();
  T.click(50, 50); T.drag([50, 50], [250, 150]);
  assert.ok(!T.ed.selWin);
  assert.deepEqual(T.sel(), []);
});

test('Esc: önce pencere, sonra seçim; Enter ve sağ tık pencereyi bırakır; yeni komut pencereyi kapatır', () => {
  const T = three();
  T.click(120, 100); T.click(500, 500);
  T.ed.cancel();
  assert.equal(T.ed.selWin, null);
  assert.deepEqual(T.sel(), [0]);
  T.ed.cancel();
  assert.deepEqual(T.sel(), []);
  T.ed.lastCommand = 'line';
  T.click(500, 500); T.ed.enter();
  assert.equal(T.ed.selWin, null);
  assert.equal(T.ed.tool, null, 'Enter son komutu tekrarlamaz');
  T.click(500, 500); T.ed.run('line');
  assert.equal(T.ed.selWin, null);
  assert.equal(T.ed.tool.name, 'line');
});

test('fiil-isim: TAŞI seçim ister, tıklar birikir, tutamaç araya girmez, Enter sürdürür', () => {
  const T = three();
  T.ed.run('M');
  assert.equal(T.ed.pendingCommand, 'move');
  T.click(120, 100); T.click(120, 200);
  assert.deepEqual(T.sel(), [0, 1]);
  assert.deepEqual(T.ed.allGrips(), []);
  T.click(150, 100, SH); // çizginin orta tutamacı burada olurdu
  assert.deepEqual(T.sel(), [1]);
  T.click(50, 50);
  assert.equal(T.log.prompts.at(-1), 'Karşı köşeyi belirtin veya [Çit/PÇokgen/KÇokgen]:');
  T.click(250, 150);
  assert.match(T.log.prompts.at(-1), /Nesneleri seçin/);
  T.ed.enter();
  assert.equal(T.ed.tool.name, 'move');
  assert.deepEqual(T.sel(), [0, 1]);
  T.ed.cancel();
  T.ed.run('M'); T.click(500, 500); T.ed.cancel();
  assert.equal(T.ed.pendingCommand, null, 'pencere sırasında Esc komutu da iptal eder');
});

test('PICKFIRST 1: ön seçimle komut hemen başlar; 0: ön seçim bırakılır ve yeniden sorulur', () => {
  let T = three();
  T.click(120, 100); T.ed.run('M');
  assert.equal(T.ed.tool.name, 'move');
  set('PICKFIRST', 0);
  T = three();
  T.click(120, 100); T.ed.run('E');
  assert.equal(T.ed.pendingCommand, 'erase');
  assert.deepEqual(T.sel(), []);
  T.click(120, 200); T.ed.enter();
  assert.ok(T.doc.items.has(T.ids[0]));
  assert.ok(!T.doc.items.has(T.ids[1]), 'istemde seçilen silindi');
});

test('çizim komutu ön seçimi bırakır', () => {
  const T = three();
  T.click(120, 100); T.ed.run('L');
  assert.deepEqual(T.sel(), []);
});

test('ESNET ön seçimle: kesişen pencere uçları esnetir; tek tek seçilen bütün taşınır; geometri değişince yeniden sorar', () => {
  let T = three();
  T.click(250, 120); T.click(150, 80); // sağdan sola: 0'ın sağ ucu
  T.ed.run('S');
  T.ed.tool.onPoint([0, 0]); T.ed.tool.onPoint([10, 0]);
  let e = T.doc.items.get(T.ids[0]).e;
  assert.deepEqual([e.startPoint.x, e.endPoint.x], [100, 210]);
  T = three();
  T.click(120, 100);
  T.ed.run('S');
  T.ed.tool.onPoint([0, 0]); T.ed.tool.onPoint([10, 5]);
  e = T.doc.items.get(T.ids[0]).e;
  assert.deepEqual([e.startPoint.x, e.endPoint.x, e.startPoint.y], [110, 210, 105]);
  T = three();
  T.click(250, 120); T.click(150, 80);
  T.doc.addEntities('x', [line(0, 0, 1, 1)]);
  T.ed.run('S');
  assert.equal(T.ed.tool, null);
  assert.equal(T.ed.pendingCommand, 'stretch');
  assert.deepEqual(T.sel(), []);
});

test('SELECTIONPREVIEW: bit 1 boşta, bit 2 seçim isteminde', () => {
  const T = three();
  T.move(120, 100);
  assert.equal(T.r.hover, T.ids[0]);
  set('SELECTIONPREVIEW', 2);
  T.move(121, 100);
  assert.equal(T.r.hover, null);
  T.ed.run('M'); T.move(122, 100);
  assert.equal(T.r.hover, T.ids[0]);
  set('SELECTIONPREVIEW', 1); T.move(123, 100);
  assert.equal(T.r.hover, null);
});

const stacked = () => mk([line(100, 100, 200, 100, 'A'), line(100, 100, 200, 100, 'B'), line(100, 100, 200, 100, 'C')]);
test('SELECTIONCYCLING: kapalıyken üstteki; 1 yeniden tık; 2 liste kutusu; Ctrl+W çevirir', () => {
  let T = stacked();
  T.click(120, 100); T.click(120, 100);
  assert.equal(T.sel().length, 1, 'varsayılan kapalı (-2)');
  set('SELECTIONCYCLING', 1);
  T = stacked();
  const seen = [];
  for (let i = 0; i < 3; i++) { T.click(120, 100); assert.equal(T.sel().length, 1); seen.push(T.sel()[0]); }
  assert.equal(new Set(seen).size, 3, 'her tık sıradaki nesneye geçer');
  set('SELECTIONCYCLING', -2);
  assert.equal(toggleCycling(), true);
  assert.equal(SYSVARS.get('SELECTIONCYCLING'), 2);
  T = stacked();
  let list = null;
  T.app.selectionCycleList = (ids, at, pick) => { list = { ids, pick }; return true; };
  T.click(120, 100);
  assert.equal(list.ids.length, 3);
  assert.deepEqual(T.sel(), [], 'listeden seçilene dek seçim yok');
  const items = cycleItems(T.ed, list.ids, list.pick);
  assert.match(items[1].label, /^Çizgi — [ABC]$/);
  items[1].hover();
  assert.equal(T.r.hover, list.ids[1]);
  items[1].run();
  assert.deepEqual([...T.ed.sel], [list.ids[1]]);
  // Shift: listede yalnız seçili nesneler; tek ise doğrudan çıkar
  list = null;
  T.click(120, 100, SH);
  assert.equal(list, null);
  assert.deepEqual(T.sel(), []);
  assert.equal(toggleCycling(), false);
  assert.equal(cyclingOn(), false);
});

test('Shift+Boşluk: vurgulanan aday döner, tık onu seçer; imleç uzaklaşınca biter', () => {
  const T = stacked();
  T.move(120, 100);
  const top = T.r.hover;
  assert.equal(cycleHover(T.ed), true);
  const second = T.r.hover;
  assert.notEqual(second, top);
  T.click(120, 100);
  assert.deepEqual([...T.ed.sel], [second]);
  T.move(120, 100); cycleHover(T.ed); T.move(160, 100);
  assert.equal(T.ed.hoverCycle, null);
  T.move(500, 500);
  assert.equal(cycleHover(T.ed), false);
});

test('grup: tık ve pencere tüm grubu ekler/çıkarır', () => {
  const T = three();
  T.ed.pickExpand = (ids) => (ids.some((id) => id === T.ids[0] || id === T.ids[1]) ? [...new Set([...ids, T.ids[0], T.ids[1]])] : ids);
  T.click(120, 100);
  assert.deepEqual(T.sel(), [0, 1]);
  T.click(400, 300);
  T.click(120, 200, SH);
  assert.deepEqual(T.sel(), [2]);
});

test('Ctrl+A: boşta hepsini seçer (kilitli katman hariç), nokta isteminde çalışmaz', () => {
  const T = mk([line(0, 0, 1, 0), line(0, 5, 1, 5, 'K')]);
  T.doc.addLayer?.('K', '#ff0000');
  const L = T.doc.layers.get('K'); if (L) L.locked = true;
  T.ed.selectAll();
  assert.deepEqual(T.sel(), T.doc.isLocked(T.doc.items.get(T.ids[1])) ? [0] : [0, 1]);
  T.ed.cancel();
  T.ed.run('line'); T.ed.selectAll();
  assert.deepEqual(T.sel(), []);
  T.ed.cancel(); T.ed.run('M'); T.ed.selectAll();
  assert.ok(T.sel().length);
});

test('resim yalnız çerçevesinden seçilir; içinde pencere başlar', () => {
  const T = three();
  const id = T.ids[0], it = T.doc.items.get(id);
  it.prims = [{ t: 'img', o: [100, 0], u: [1, 0], v: [0, 1], W: 100, H: 150, layer: '0' }];
  it.bbox = [100, 0, 200, 150];
  T.ed.hitCandidates = (x, y, tol) => (x >= 100 - tol && x <= 200 + tol && y >= -tol && y <= 150 + tol ? [{ id, d: 1 }] : []);
  T.click(150, 70);
  assert.ok(T.ed.selWin); assert.deepEqual(T.sel(), []);
  T.ed.cancel();
  T.click(100, 70);
  assert.deepEqual(T.sel(), [0]);
  assert.deepEqual(T.ed.boxSelect([190, 60, 260, 80], true), [id], 'kesişen pencere çerçeveye değince seçer');
});

test('dokunmatik: dokunuş seçimi değiştirir, boş yer temizler; seçim isteminde birikir', () => {
  const T = three(), TO = { pointerType: 'touch' };
  T.click(120, 100, TO); T.click(120, 200, TO);
  assert.deepEqual(T.sel(), [1]);
  T.click(500, 500, TO);
  assert.deepEqual(T.sel(), []);
  assert.ok(!T.ed.selWin);
  T.ed.run('M');
  T.click(120, 100, TO); T.click(120, 200, TO); T.click(500, 500, TO);
  assert.deepEqual(T.sel(), [0, 1]);
});

test('kaplama: pencere düz, kesişen kesikli çizilir; SELECTIONAREA 0 dolguyu kapatır', () => {
  const T = three();
  const calls = [];
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => calls.push([k, ...a])), set: (o, k, v) => { o[k] = v; calls.push([k, v]); return true; } });
  T.click(50, 50); T.move(250, 150);
  drawSelectionOverlay(ctx, T.r, T.ed);
  assert.ok(calls.some((c) => c[0] === 'fillRect'));
  assert.ok(!calls.some((c) => c[0] === 'setLineDash'));
  const blue = calls.find((c) => c[0] === 'strokeStyle')[1];
  calls.length = 0; set('SELECTIONAREA', 0);
  T.move(10, 10); drawSelectionOverlay(ctx, T.r, T.ed);
  assert.ok(calls.some((c) => c[0] === 'setLineDash') && !calls.some((c) => c[0] === 'fillRect'));
  const m = (s) => s.match(/\d+/g).map(Number);
  const green = m(calls.find((c) => c[0] === 'strokeStyle')[1]);
  assert.ok(m(blue)[2] > m(blue)[1] && green[1] > green[2]);
  updateHover(T.ed, [120, -100]);
  assert.equal(T.r.hover, null, 'pencere çizilirken önizleme yok');
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
const xs = (T, k) => { const e = T.doc.items.get(T.ids[k]).e; return [e.startPoint.x, e.endPoint.x]; };
const step = (T, dx, dy = 0) => { T.ed.tool.onPoint([0, 0]); T.ed.tool.onPoint([dx, dy]); };

test('komut bitince seçim bırakılır: TAŞI A, B tık, TAŞI yalnız B; TAŞI sonrası Enter yeniden sorar', () => {
  const T = three();
  T.click(120, 100); T.ed.run('M'); step(T, 10);
  assert.deepEqual(T.sel(), []);
  T.click(120, 200);
  assert.deepEqual(T.sel(), [1]);
  T.ed.run('M'); step(T, 10);
  assert.deepEqual([xs(T, 0), xs(T, 1)], [[110, 210], [110, 210]], 'A ikinci kez taşınmadı');
  T.ed.enter();
  assert.equal(T.ed.pendingCommand, 'move');
  assert.equal(T.ed.tool, null);
  assert.match(T.log.prompts.at(-1), /Nesneleri seçin/);
});

test('KOPYALA Enter ve Esc ile, DÖNDÜR, ÖLÇEKLE, AYNALA, HİZALA, LIST, JOIN, REVERSE bitince seçim boş', () => {
  const run = (cmd, f) => { const T = three(); T.click(120, 100); T.ed.run(cmd); f?.(T); assert.equal(T.ed.tool, null, cmd); assert.deepEqual([...T.ed.sel], [], cmd); return T; };
  run('CO', (T) => { step(T, 10); T.ed.enter(); });
  run('CO', (T) => { step(T, 10); T.ed.cancel(); });
  run('RO', (T) => { T.ed.tool.onPoint([0, 0]); T.ed.input('90'); });
  run('SC', (T) => { T.ed.tool.onPoint([0, 0]); T.ed.input('2'); });
  run('MI', (T) => { step(T, 0, 10); T.ed.enter(); });
  run('AL', (T) => { step(T, 5); T.ed.enter(); });
  run('LIST'); run('REVERSE');
  const T = mk([line(0, 100, 100, 100), line(100, 100, 200, 100)]);
  T.ed.selectAll(); T.ed.run('J');
  assert.equal(T.doc.items.size, 1);
  assert.equal(T.ed.sel.size, 0);
});

test('KOPYALA sürerken başka komut başlatılırsa eski seçim ona geçmez', () => {
  const T = three();
  T.click(120, 100); T.ed.run('CO'); step(T, 10);
  T.ed.run('M');
  assert.equal(T.ed.pendingCommand, 'move');
  assert.deepEqual(T.sel(), []);
});

test("şeffaf 'Z ve 'ORTHO TAŞI'nın seçimini bırakmaz; TAŞI bitince bırakılır", () => {
  const T = three();
  T.click(120, 100); T.ed.run('M');
  T.ed.input("'Z"); T.ed.cancel();
  T.ed.input("'DIST"); step(T, 5);
  assert.equal(T.ed.tool.name, 'move');
  assert.deepEqual(T.sel(), [0]);
  step(T, 10);
  assert.deepEqual(T.sel(), []);
});

test('askSelection: her istem yeni küme; boş Enter boş küme; ön seçim yalnız ilk isteme girer', async () => {
  const T = three(), ix = (a) => a.map((id) => T.ids.indexOf(id));
  const ask = (f) => { const p = T.ed.askSelection('Seç:'); f?.(); T.ed.enter(); return p; };
  assert.deepEqual(ix(await ask(() => T.click(120, 100))), [0]);
  assert.deepEqual(T.sel(), []);
  assert.deepEqual(ix(await ask(() => T.click(120, 200))), [1]);
  assert.deepEqual(await ask(), []);
  T.click(120, 300);
  assert.deepEqual(ix(await ask()), [2], 'PICKFIRST 1: ön seçim');
  assert.deepEqual(await ask(), []);
  set('PICKFIRST', 0);
  T.click(120, 300);
  assert.deepEqual(await ask(), []);
});

test('ESNET: bırakılmış kesişen pencere yeniden kullanılmaz', () => {
  const redo = [(T) => T.click(120, 100), (T) => { T.click(50, 50); T.click(250, 150); }];
  for (const again of redo) {
    const T = three();
    T.click(250, 120); T.click(150, 80);
    T.ed.cancel();
    assert.equal(T.ed.pickWindow, null);
    again(T);
    T.ed.run('S'); step(T, 10);
    assert.deepEqual(xs(T, 0), [110, 210]);
  }
  // Shift ile çıkarıp yeniden tıklamak ve PICKADD 0'da yerine seçmek de pencereyi düşürür
  let T = three();
  T.click(250, 120); T.click(150, 80);
  T.click(120, 100, SH); T.click(120, 100);
  T.ed.run('S'); step(T, 10);
  assert.deepEqual(xs(T, 0), [110, 210]);
  set('PICKADD', 0);
  T = three();
  T.click(250, 120); T.click(150, 80); T.click(120, 100);
  T.ed.run('S'); step(T, 10);
  assert.deepEqual(xs(T, 0), [110, 210]);
});

test('ESNET karışık seçim: kesişen esner, tek tek seçilen bütün taşınır; iki pencerenin her biri kendi nesnesini esnetir', () => {
  let T = three();
  T.click(250, 120); T.click(150, 80); T.click(120, 200);
  T.ed.run('S'); step(T, 10);
  assert.deepEqual([xs(T, 0), xs(T, 1)], [[100, 210], [110, 210]]);
  T = three();
  T.click(250, 120); T.click(150, 80); T.click(150, 220); T.click(50, 180);
  T.ed.run('S'); step(T, 10);
  assert.deepEqual([xs(T, 0), xs(T, 1)], [[100, 210], [110, 200]]);
});

test('ön seçimi kullanmayan düzenleme, yazı, ölçü ve sorgu komutları seçimi bırakır', () => {
  for (const c of ['TEXT', 'OFFSET', 'FILLET', 'CHAMFER', 'BREAK', 'LENGTHEN', 'PEDIT', 'DIVIDE', 'DIMLINEAR', 'DIMALIGNED', 'DIMRADIUS', 'DIMANGULAR', 'DIST', 'ID', 'XLINE', 'REVCLOUD', 'GCHORIZONTAL']) {
    const T = three();
    T.click(120, 100); T.ed.run(c);
    assert.ok(T.ed.tool, c);
    assert.deepEqual(T.sel(), [], c);
  }
  const T = three();
  T.click(120, 100); T.ed.run('ZE');
  assert.deepEqual(T.sel(), [0], 'görünüm komutu seçime dokunmaz');
});

test("şeffaf 'Z açık seçim penceresinin ilk köşesini korur (TAŞI isteminde ve boşta)", () => {
  for (const cmd of ['M', null]) {
    const T = three();
    if (cmd) T.ed.run(cmd);
    T.click(50, 50);
    T.ed.input("'Z");
    assert.equal(T.ed.selWin, null, 'şeffaf komut sırasında askıda');
    assert.equal(T.ed.tool.name, 'zoom');
    T.ed.cancel();
    assert.deepEqual(T.ed.selWin?.a, [50, 50]);
    assert.equal(T.log.prompts.at(-1), 'Karşı köşeyi belirtin veya [Çit/PÇokgen/KÇokgen]:');
    T.click(250, 150);
    assert.deepEqual(T.sel(), [0]);
    assert.equal(T.ed.pendingCommand, cmd ? 'move' : null);
  }
  const T = three();
  T.ed.run('M'); T.click(50, 50); T.ed.input("'Z"); T.ed.run('L');
  assert.equal(T.ed.selWin, null, 'yeni komut askıdaki pencereyi de bırakır');
  assert.equal(T.ed.tool.name, 'line');
});
