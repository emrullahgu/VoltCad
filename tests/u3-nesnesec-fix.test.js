// Ü3.2 inceleme düzeltmeleri: komut satırından geçen PÇ/KÇ/çit, ESNET seçim istemi (ekran, betik, makro), Son = en yeni nesne,
// boşta çitte şeffaf komut, W/C/BOX penceresini sürükleyerek çizme, Shift'li pencerenin çite dönüşmesi.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// cmdline.js komut satırını DOM'dan okur: yalnız kullandığı kadar sahte DOM (modüller yüklenmeden önce kurulur)
class El {
  constructor(id = '') { this.id = id; this.value = ''; this.children = []; this.hidden = false; this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; }
  setAttribute() {} removeAttribute() {} addEventListener(k, f) { (this.ls ||= {})[k] = [...(this.ls[k] || []), f]; } querySelector() { return null; } querySelectorAll() { return []; }
  append(...k) { this.children.push(...k); } prepend(...k) { this.children.push(...k); } replaceChildren(...k) { this.children = k; } insertBefore(k) { this.children.push(k); } before() {} after() {} focus() {}
  get selectionStart() { return this.value.length; } get selectionEnd() { return this.value.length; } setSelectionRange() {}
}
const els = { cmdInput: new El('cmdInput'), cmdForm: new El('cmdForm') };
const listeners = {};
globalThis.document = {
  getElementById: (id) => els[id] || null, createElement: () => new El(), querySelector: () => null, querySelectorAll: () => [],
  addEventListener: (k, f) => (listeners[k] ||= []).push(f), removeEventListener() {}, head: new El(), body: new El(), documentElement: new El(), activeElement: null,
};
globalThis.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null, setItem() {} } };
globalThis.localStorage = window.localStorage;
// eklentilerin yoklayıcıları, 25 ms'lik başlatma denemeleri ve geç zamanlayıcıları test sürecini açık tutmasın
for (const k of ['setInterval', 'setTimeout']) {
  const real = globalThis[k];
  globalThis[k] = (f, ms, ...a) => { const h = real(f, ms, ...a); if (k === 'setInterval' || ms > 1000 || ms === 25) h.unref(); return h; };
}

const { Editor } = await import('../src/editor.js');
const { CadDocument } = await import('../src/document.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { SELECTION_SYSVARS, drawSelectionOverlay } = await import('../src/selection.js');
const { lastId } = await import('../src/selectobj.js');
const { CommandEngine, parseScript } = await import('../src/cmdengine.js');
const { Lisp } = await import('../src/lisp.js');
const { registry, setHost } = await import('../src/ext-api.js');
const { api } = await import('../src/ext/cmdline.js');
const { instrument, startRecording, stopRecording, setMacros } = await import('../src/ext/actrec.js');
await import('../src/ext/gripsqp.js'); // GRUPCOZ: 'PÇ' önerisi
const { sanitizeMacro, toScript } = await import('../src/actrec.js');

const set = (n, v) => SYSVARS.set(n, v);
beforeEach(() => { for (const [k, s] of Object.entries(SELECTION_SYSVARS)) set(k, s.init); });
const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, colorIndex: 256, isVisible: true, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });

/** Ekran = dünya, y ters (1 birim = 1 piksel) */
function mk(ents) {
  const doc = new CadDocument();
  doc.addEntities('kur', ents);
  const v = { s: 1, cx: 0, cy: 0 };
  const r = {
    canvas: { addEventListener() {}, focus() {}, parentElement: new El(), getBoundingClientRect: () => ({ left: 0, top: 0 }) }, selection: new Set(), hover: null, view: v, W: 1000, H: 1000,
    toScreen: (x, y) => [(x - v.cx) * v.s, (v.cy - y) * v.s], toWorld: (x, y) => [x / v.s + v.cx, v.cy - y / v.s],
    viewRect: () => [-1000, -1000, 1000, 1000], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const log = { prompts: [], msgs: [], found: [] };
  const app = { renderer: r, doc, message: (m) => log.msgs.push(m), prompt: (p) => log.prompts.push(p), onTool() {}, onSelection() {}, selectionMessage: (m) => log.found.push(m), onLayers() {} };
  const ed = new Editor(app);
  const ids = [...doc.order];
  const ev = (x, y, o = {}) => ({ clientX: x, clientY: -y, button: 0, pointerId: 1, pointerType: 'mouse', shiftKey: false, preventDefault() {}, ...o });
  const down = (x, y, o) => ed.onDown(ev(x, y, o)), move = (x, y, o) => ed.onMove(ev(x, y, o)), up = (x, y, o) => ed.onUp(ev(x, y, o));
  const click = (x, y, o) => { move(x, y, o); down(x, y, o); up(x, y, o); };
  const drag = (a, b, o) => { move(...a, o); down(...a, o); move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, o); move(...b, o); up(...b, o); };
  const sel = () => [...ed.sel].map((id) => ids.indexOf(id)).sort();
  const xs = (i) => { const e = doc.items.get(ids[i]).e; return [e.startPoint.x, e.endPoint.x]; };
  return { ed, doc, r, app, log, ids, click, drag, down, move, up, sel, xs };
}
// 0: yatay y=100; 1: yatay y=200; 2: uzun yatay y=300
const three = () => mk([line(100, 100, 200, 100), line(100, 200, 200, 200), line(100, 300, 900, 300)]);
const typed = (T, ...a) => a.forEach((s) => T.ed.input(s));
const SH = { shiftKey: true };

/** main.js'in Enter yolu: accept → submit dinleyicisi → editor.input */
function enterLine(T, text) {
  els.cmdInput.value = text;
  for (const f of els.cmdInput.ls?.input || []) f({ target: els.cmdInput });
  if (text === 'zoo') assert.ok(api.state().items.length); // öneri motoru gerçekten çalışıyor
  if (api.accept() === false) return;
  const v = els.cmdInput.value;
  for (const f of listeners.submit || []) f({ target: els.cmdForm });
  els.cmdInput.value = '';
  T.ed.input(v);
}
const hosted = () => { const T = three(); setHost({ app: T.app, editor: T.ed, doc: T.doc, renderer: T.r, toast() {} }); return T; };

test('komut satırı: boşta açık pencerede PÇ / KÇ / çit öneriye çevrilmeden isteme gider', () => {
  for (const [kw, k] of [['PÇ', 'wpoly'], ['KÇ', 'cpoly'], ['çit', 'fence'], ['F', 'fence']]) {
    const T = hosted();
    T.click(150, 50);
    enterLine(T, kw);
    assert.equal(T.ed.ss?.method?.k, k, kw);
    assert.equal(T.ed.tool, null);
    assert.equal(api.state().inHist[0], kw, 'istem girdisi geçmişine yazılır');
    assert.ok(!api.state().cmdHist.includes(kw));
    els.cmdInput.value = 'g'; api.accept();
    assert.equal(els.cmdInput.value, 'g', 'süren çit/çokgende Geri al (g) olduğu gibi kalır');
  }
  const Z = hosted();
  enterLine(Z, 'zoo');
  assert.equal(Z.ed.tool?.name, 'zoom', 'boşta öneri uygulanır');
  els.cmdInput.value = 'PÇ';
  Z.ed.cancel();
  for (const f of els.cmdInput.ls.input) f({});
  assert.equal(api.state().items[0]?.text, 'GRUPCOZ', 'komut yokken PÇ bir komut önerisidir (inceleme senaryosu)');
  api.hide();
  // açık pencerede yazılan komut yine çalışır ve komut geçmişine girer
  const T = hosted();
  T.click(150, 50);
  enterLine(T, 'LINE');
  assert.equal(T.ed.tool?.name, 'line');
  assert.equal(api.state().cmdHist[0], 'LINE');
});

test('ESNET: "Nesneleri seçin" ile başlar; C, CP, tek tık, Geri al ve "n bulundu" çalışır', () => {
  let T = three();
  T.ed.run('S');
  assert.equal(T.log.prompts.at(-1), 'ESNET — Nesneleri seçin:');
  assert.match(T.log.msgs.at(-1), /kesişen pencere/);
  typed(T, 'C', '150,50', '250,150');
  assert.equal(T.log.found.at(-1), '1 bulundu');
  typed(T, 'CP', '150,180', '250,180', '250,220', '150,220', '');
  T.click(500, 300);
  typed(T, '', '0,0', '10,0');
  assert.deepEqual([T.xs(0), T.xs(1), T.xs(2)], [[100, 210], [100, 210], [110, 910]], 'pencere/çokgen esnetir, tek seçim bütün taşır');
  assert.equal(T.ed.tool, null);
  assert.deepEqual(T.sel(), []);
  T = three();
  T.ed.run('S'); T.click(250, 150); T.click(150, 50); // örtük kesişen pencere
  typed(T, 'U', '', '');
  assert.equal(T.ed.tool, null, 'boş seçim: komut biter');
  set('PICKFIRST', 0);
  T.click(250, 150); T.click(150, 50);
  T.ed.run('S');
  assert.equal(T.ed.pendingCommand, 'stretch', 'PICKFIRST 0: yeniden sorar');
  T.click(250, 150); T.click(150, 50);
  typed(T, '', '0,0', '10,0');
  assert.deepEqual(T.xs(0), [100, 210]);
  // Ü3.4: iki kesişen pencere aynı nesneyi alırsa iki penceredeki uçlar da esner (AutoCAD)
  set('PICKFIRST', 1);
  T = three();
  T.ed.run('S'); typed(T, 'C', '150,50', '250,150', 'C', '50,50', '150,150', '', '0,0', '10,0');
  assert.deepEqual(T.xs(0), [110, 210]);
});

/** Gerçek Editor'la betik (src/ext/actrec.js driveCommand) */
function scripted() {
  const T = three();
  const host = { doc: T.doc, editor: T.ed, app: T.app, prevSelection: [], print() {}, alert() {}, getPoint: async () => null, getString: async () => null, getSelection: (p) => T.ed.askSelection(p) };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ ...host, evalLisp: (s) => lisp.evalString(s), runLispCommand: async () => false });
  host.command = (a) => eng.run(a);
  for (const fn of registry.lispInstallers) fn(lisp, host);
  return { T, lisp, run: (s) => eng.run(parseScript(s)) };
}

test('ESNET betikte: _C, _CP ve R/U uçları esnetir; PAUSE seçimi penceresini korur', async () => {
  let S = scripted();
  await S.run('_STRETCH\n_C\n150,50\n250,150\n\n0,0\n10,0\n');
  assert.deepEqual([S.T.xs(0), S.T.xs(1)], [[100, 210], [100, 200]]);
  S = scripted();
  await S.run('_STRETCH\n_CP\n150,50\n250,50\n250,250\n150,250\n\nU\n_C\n150,50\n250,250\nR\n120,200\n\n0,0\n10,0\n');
  assert.deepEqual([S.T.xs(0), S.T.xs(1)], [[100, 210], [100, 200]]);
  S = scripted();
  const p = S.run('_STRETCH\n\\\n\n0,0\n10,0\n');
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(S.T.ed.lispSelect);
  S.T.click(250, 150); S.T.click(150, 50); S.T.ed.enter();
  await p;
  assert.deepEqual(S.T.xs(0), [100, 210]);
});

test('ESNET makrosu: kesişen pencere köşeleriyle kaydedilir ve aynı sonucu verir', async () => {
  const rec = async (T, relative, f) => {
    instrument(T.ed);
    assert.equal(await startRecording(T.ed, { relative }), true);
    f(T);
    const m = await stopRecording(T.ed, { name: 'esnet', ask: false });
    setMacros([]);
    return sanitizeMacro(JSON.parse(JSON.stringify(m)));
  };
  const act = (T) => { T.ed.run('S'); T.click(250, 250); T.click(150, 50); typed(T, 'R', '120,200', 'A', '500,300', '', '0,0', '10,0'); };
  const A = three(), m = await rec(A, false, act);
  const want = [[100, 210], [100, 200], [110, 910]];
  assert.deepEqual([0, 1, 2].map(A.xs), want);
  const sel = m.events.find((e) => e.k === 'sel');
  assert.equal(sel.crit.mode, 'cross');
  const S = scripted();
  // UID'ler çizime özeldir: aynı UID'li eşdeğer çizim
  S.T.doc.order.forEach((id, i) => { S.T.doc.items.get(id).e.uid = A.doc.items.get(A.ids[i]).e.uid; });
  await S.run(toScript(m.events));
  assert.deepEqual([0, 1, 2].map(S.T.xs), want);
  // ön seçimle başlayan ESNET de penceresiyle kaydedilir
  const B = three(), m2 = await rec(B, false, (T) => { T.click(250, 150); T.click(150, 50); T.ed.run('S'); typed(T, '0,0', '10,0'); });
  const S2 = scripted();
  await S2.run(m2.script);
  assert.deepEqual([S2.T.xs(0), S2.T.xs(1)], [[100, 210], [100, 200]]);
});

test('Son: çizim sırası değişse de en yeni görünür nesne (istem, betik, ssget "L", vc-sonn)', async () => {
  const { T, lisp } = scripted();
  T.doc.reorder([T.ids[2]], 'back');
  assert.equal(lastId(T.doc), T.ids[2]);
  T.ed.run('M'); T.ed.input('L');
  assert.deepEqual(T.sel(), [2]);
  T.ed.cancel();
  const L = async (src) => (await lisp.evalString(src))?.ids.map((id) => T.ids.indexOf(id));
  assert.deepEqual(await L('(ssget "L")'), [2]);
  assert.deepEqual(await L('(vc-sonn 2)'), [1, 2]);
  T.doc.addLayer('X'); T.doc.items.get(T.ids[2]).e.layer = 'X';
  T.doc.layers.get('X').locked = true;
  assert.deepEqual(await L('(ssget "L")'), [2], 'ssget kilitli katmandakini de verir');
  assert.equal(lastId(T.doc), T.ids[1]);
  T.doc.layers.get('X').off = true;
  assert.deepEqual(await L('(ssget "L")'), [1], 'kapalı katman sayılmaz');
  // silip geri almak nesneyi "en yeni" yapmaz
  T.doc.deleteIds('sil', [T.ids[0]]); T.doc.undo();
  assert.equal(lastId(T.doc), T.ids[1]);
});

test("boşta başlatılan çitte 'Z çalışır; çit noktaları korunur", () => {
  const T = three();
  T.click(150, 50); typed(T, 'F', '150,150');
  T.ed.input("'Z");
  assert.equal(T.ed.tool?.name, 'zoom');
  T.ed.input('0.5x');
  assert.equal(T.log.prompts.at(-1), 'Sonraki çit noktasını belirtin veya [Geri al]:');
  assert.deepEqual(T.ed.ss.method.pts, [[150, 50], [150, 150]]);
  typed(T, "'Z"); T.ed.cancel(); // Esc yalnız ZOOM'u bırakır
  assert.equal(T.ed.ss.method.pts.length, 2);
  typed(T, '150,250', '');
  assert.deepEqual(T.sel(), [0, 1]);
  assert.equal(T.log.prompts.at(-1), 'Komut:');
});

test('W / C / BOX: basılı sürükleme pencereyi çizer (PICKDRAG 1 ve 2); PICKDRAG 0 iki tık', () => {
  for (const pd of [1, 2]) {
    set('PICKDRAG', pd);
    const T = three();
    T.ed.run('M'); T.ed.input('W');
    T.drag([250, 250], [50, 50]);
    assert.deepEqual(T.sel(), [0, 1], 'W: yön önemsiz, tümü içeride');
    assert.equal(T.ed.selWin, null);
    assert.equal(T.log.prompts.at(-1), 'TAŞI — Nesneleri seçin:');
    typed(T, 'U', 'C'); T.drag([150, 100], [180, 250]); // nesnenin üzerinden, soldan sağa
    assert.deepEqual(T.sel(), [0, 1]);
    typed(T, 'U', 'BOX'); T.drag([150, 50], [250, 250]);
    assert.deepEqual(T.sel(), [], 'BOX soldan sağa: pencere');
    typed(T, 'BOX'); T.drag([250, 250], [150, 50]);
    assert.deepEqual(T.sel(), [0, 1]);
    T.ed.input('R'); T.ed.input('W'); T.drag([50, 50], [250, 150]);
    assert.deepEqual(T.sel(), [1]);
  }
  set('PICKDRAG', 1);
  let T = three();
  T.ed.run('M'); T.ed.input('W'); T.click(50, 50);
  assert.equal(T.ed.selWin ?? null, null, 'PICKDRAG 1: tık pencere başlatmaz');
  assert.equal(T.log.prompts.at(-1), 'İlk köşeyi belirtin:');
  set('PICKDRAG', 0);
  T = three();
  T.ed.run('M'); T.ed.input('W'); T.drag([50, 50], [250, 150]);
  assert.ok(T.ed.selWin, 'bırakmak pencereyi bitirmez');
  T.click(250, 250);
  assert.deepEqual(T.sel(), [0, 1]);
});

test('W sürüklemesi: kaplama kipin rengiyle çizilir; Enter ile bırakılan istem seçim yapmaz', () => {
  const T = three();
  T.ed.run('M'); T.ed.input('W');
  T.down(250, 250); T.move(50, 50);
  const log = [];
  const ctx = new Proxy({}, { get: (_, k) => (...a) => { log.push([k, ...a]); }, set: () => true });
  drawSelectionOverlay(ctx, T.r, T.ed);
  assert.ok(log.some(([k]) => k === 'strokeRect') && !log.some(([k]) => k === 'setLineDash'), 'sağdan sola da düz çizgili pencere');
  T.ed.enter();
  T.up(50, 50);
  assert.deepEqual(T.sel(), []);
  assert.equal(T.ed.pendingCommand, 'move');
});

test('Shift ile açılan pencere çite / çokgene dönünce de seçimden çıkarır', () => {
  const T = three();
  T.ed.run('M'); T.ed.input('ALL');
  T.click(150, 50, SH); typed(T, 'F', '150,250', '');
  assert.deepEqual(T.sel(), [2]);
  assert.equal(T.log.found.at(-1), '2 bulundu, 2 çıkarıldı, toplam 1');
  T.ed.cancel();
  T.click(120, 100); T.click(120, 200);
  T.click(50, 50, SH); typed(T, 'WP', '250,50', '250,150', '50,150', '');
  assert.deepEqual(T.sel(), [1], 'komut yokken de');
});
