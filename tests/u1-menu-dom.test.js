// Ü1.9 inceleme düzeltmeleri — bağlam menüsünün DOM davranışı (küçük sahte DOM ile):
//  * menüyü kapatan tık çizime ulaşmaz (AutoCAD: dışarı tık yalnız menüyü kapatır; komutta nokta alınmaz)
//  * odaksız açılan tuval menüsünde Enter/Boşluk menüyü kapatır ve tuşu çizime bırakır; odakta öğe varsa onu çalıştırır
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------- sahte DOM (yalnız ctxmenu.js'in kullandıkları)
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase(); this.children = []; this.parent = null; this.attrs = {}; this.style = {}; this.ls = {};
    this.className = ''; this.textContent = ''; this.dataset = {}; this.id = '';
    const self = this;
    this.classList = {
      add: (c) => { const s = new Set(self.className.split(/\s+/).filter(Boolean)); s.add(c); self.className = [...s].join(' '); },
      remove: (c) => { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      contains: (c) => self.className.split(/\s+/).includes(c),
    };
  }
  append(...kids) { for (const k of kids) { if (k == null) continue; if (typeof k === 'string') { this.textContent += k; continue; } k.parent = this; this.children.push(k); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn) { (this.ls[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.ls[type] = (this.ls[type] || []).filter((f) => f !== fn); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }; }
  focus() { globalThis.document.activeElement = this; }
  matches(sel) {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    const m = /^(\w+)?(\.[\w-]+)?(:not\(\[disabled\]\))?$/.exec(sel);
    if (!m) return false;
    if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
    if (m[2] && !this.classList.contains(m[2].slice(1))) return false;
    if (m[3] && 'disabled' in this.attrs) return false;
    return true;
  }
  *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) { return [...this.walk()].filter((e) => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let x = this; x; x = x.parent) if (x.matches?.(sel)) return x; return null; }
}
const target = () => { const ls = {}; return { ls, addEventListener: (t, fn) => (ls[t] ||= []).push(fn), removeEventListener: (t, fn) => { ls[t] = (ls[t] || []).filter((f) => f !== fn); } }; };
const docT = target(), winT = target();
const body = new El('body'), head = new El('head');
globalThis.document = {
  ...docT, body, head, activeElement: body,
  createElement: (tag) => new El(tag),
  getElementById: (id) => [...head.walk(), ...body.walk()].find((e) => e.id === id) || null,
  querySelector: (sel) => body.querySelector(sel),
};
globalThis.window = { ...winT };
globalThis.innerWidth = 1000; globalThis.innerHeight = 800;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const tick = () => new Promise((r) => setTimeout(r, 5));
const ev = (type, tgt, extra = {}) => {
  const e = { type, target: tgt, button: 0, pointerId: 1, clientX: 50, clientY: 50, pointerType: 'mouse', defaultPrevented: false, stopped: false, ...extra };
  e.preventDefault = () => { e.defaultPrevented = true; };
  e.stopPropagation = () => { e.stopped = true; };
  return e;
};
/** Yakalama aşaması: önce belge dinleyicileri; yayılım durdurulmadıysa hedefin kendi dinleyicileri */
function dispatchPointer(type, tgt, extra) {
  const e = ev(type, tgt, extra);
  for (const fn of [...(docT.ls[type] || [])]) fn(e);
  if (!e.stopped) for (const fn of [...(tgt.ls[type] || [])]) fn(e);
  return e;
}
function dispatchKey(key) {
  const e = ev('keydown', document.activeElement, { key });
  for (const fn of [...(winT.ls.keydown || [])]) fn(e);
  return e;
}

const { showMenu, closeMenus, menuOpen } = await import('../src/ext/ctxmenu.js');
const { Editor } = await import('../src/editor.js');
const { CadDocument } = await import('../src/document.js');

// tuval: #canvasWrap içinde; Editor dinleyicilerini gerçek kurar
const wrap = new El('section'); wrap.setAttribute('id', 'canvasWrap');
const canvas = new El('canvas'); canvas.setPointerCapture = () => {};
wrap.append(canvas); body.append(wrap);
const other = new El('button'); body.append(other); // tuval dışı (ör. araç çubuğu)
function mkEditor() {
  const renderer = {
    canvas, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const app = { renderer, doc: new CadDocument(), message() {}, prompt() {}, onTool() {} };
  return new Editor(app);
}
const ed = mkEditor();
const items = () => [{ id: 'enter', label: 'Enter', act: { type: 'enter' }, bold: true }, { id: 'cancel', label: 'İptal', act: { type: 'cancel' } }];

test('menüyü kapatan sol tık çizime ulaşmaz: komutta nokta alınmaz', async () => {
  const pts = [];
  ed.tool = { name: 'line', prompt: 'Sonraki nokta [Geri al]:', onPoint: (p) => pts.push(p) };
  // menüsüz tık noktayı alır (sahte DOM ve Editor bağlantısı doğru)
  dispatchPointer('pointerdown', canvas);
  assert.equal(pts.length, 1);
  assert.ok(showMenu(10, 10, items(), { onAct() {}, passKeys: true }));
  await tick(); // pointerdown dinleyicisi bir tur sonra eklenir (menüyü açan tık onu kapatmasın)
  assert.ok(menuOpen());
  const e = dispatchPointer('pointerdown', canvas);
  assert.equal(menuOpen(), false, 'menü kapandı');
  assert.ok(e.stopped && e.defaultPrevented, 'tık yutuldu');
  assert.equal(pts.length, 1, 'tool.onPoint çağrılmadı: çizgi parçası eklenmedi');
  // menü kapandıktan sonraki tık yine normal
  dispatchPointer('pointerdown', canvas);
  assert.equal(pts.length, 2);
  ed.tool = null;
});

test('boşta menüyü kapatan tık seçim başlatmaz; tuval dışındaki tık yutulmaz', async () => {
  ed.tool = null; ed.drag = null; ed.pointers.clear();
  dispatchPointer('pointerdown', canvas);
  assert.equal(ed.drag?.kind, 'select', 'menüsüz tık seçim başlatır');
  ed.drag = null; ed.pointers.clear();
  showMenu(10, 10, items(), { onAct() {}, passKeys: true });
  await tick();
  dispatchPointer('pointerdown', canvas);
  assert.equal(ed.drag, null, 'seçim penceresi başlamadı');
  showMenu(10, 10, items(), { onAct() {} });
  await tick();
  const e = dispatchPointer('pointerdown', other);
  assert.equal(menuOpen(), false);
  assert.equal(e.stopped, false, 'araç çubuğu düğmesi tıklamasını alır');
  // menünün içindeki tık menüyü kapatmaz (öğe kendi click'iyle çalışır)
  showMenu(10, 10, items(), { onAct() {} });
  await tick();
  const btn = document.body.querySelector('button.b') || [...document.body.walk()].find((x) => x.tagName === 'BUTTON' && x !== other);
  const e2 = dispatchPointer('pointerdown', btn);
  assert.ok(menuOpen());
  assert.equal(e2.stopped, false);
  closeMenus();
});

test('odaksız tuval menüsünde Enter/Boşluk menüyü kapatır ve tuşu çizime bırakır', async () => {
  for (const key of ['Enter', ' ']) {
    const acts = [];
    document.activeElement = body;
    showMenu(10, 10, items(), { onAct: (a) => acts.push(a), passKeys: true });
    await tick();
    const e = dispatchKey(key);
    assert.equal(menuOpen(), false, `${JSON.stringify(key)}: menü kapandı`);
    assert.equal(e.stopped || e.defaultPrevented, false, `${JSON.stringify(key)}: tuş yutulmadı (main.js Enter/Boşluk işler)`);
    assert.deepEqual(acts, [], 'öğe çalışmadı');
  }
});

test('odakta öğe varken Enter onu çalıştırır; diğer menülerde odaksız Enter yalnız kapatır', async () => {
  const acts = [];
  showMenu(10, 10, items(), { onAct: (a) => acts.push(a), passKeys: true, focus: true });
  await tick();
  const e = dispatchKey('Enter');
  assert.ok(e.stopped, 'tuş öğeye harcandı');
  assert.deepEqual(acts, [{ type: 'enter' }]);
  assert.equal(menuOpen(), false);
  document.activeElement = body;
  showMenu(10, 10, items(), { onAct: (a) => acts.push(a) }); // durum çubuğu menüsü gibi
  await tick();
  const e2 = dispatchKey('Enter');
  assert.equal(menuOpen(), false, 'kapandı (eskiden açık kalıyordu)');
  assert.ok(e2.stopped, 'tuş arkadaki düğmeye gitmez');
  assert.equal(acts.length, 1);
});
