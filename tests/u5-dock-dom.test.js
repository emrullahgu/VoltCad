// Ü5.1 inceleme düzeltmeleri — dock yöneticisinin DOM davranışı (küçük sahte DOM ile; ölçü ve görünüm gerçek tarayıcıda denenir):
//  * temiz ekran durumu 900 px eşiği geçilince de tutarlı  * dar çekmeceye komut geçmişi sızmaz
//  * tüm paletler gizliyken yalnız istenen palet açılır     * kayan palette boyut tutamağı  * Modüller işaretleri güncel
import { test } from 'node:test';
import assert from 'node:assert/strict';

const one = (e, s) => {
  const m = /^([a-z]+)?((?:[.#][\w-]+)*)((?:\[[^\]]+\])*)$/.exec(s);
  if (!m) return false;
  if (m[1] && e.tagName !== m[1].toUpperCase()) return false;
  for (const p of m[2].match(/[.#][\w-]+/g) || []) if (p[0] === '#' ? e.id !== p.slice(1) : !e.classList.contains(p.slice(1))) return false;
  for (const a of m[3].match(/\[[^\]]+\]/g) || []) { const [, k, v] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(a); const x = e.getAttribute(k); if (x == null || (v != null && x !== v)) return false; }
  return true;
};
const camel = (k) => k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase());
const dash = (k) => 'data-' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.style = {}; this.ls = {}; this.set = new Set(); this.textContent = ''; this.value = '';
    this.offsetWidth = 100; this.offsetHeight = 100; this.clientWidth = 1200; this.clientHeight = 700;
    const s = this.set;
    this.classList = {
      add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)), contains: (c) => s.has(c),
      toggle: (c, f = !s.has(c)) => { if (f) s.add(c); else s.delete(c); return f; },
    };
    this.dataset = new Proxy({}, { get: (_, k) => this.attrs[dash(k)], set: (_, k, v) => { this.attrs[dash(k)] = String(v); return true; } });
  }
  get id() { return this.attrs.id || ''; }
  get title() { return this.attrs.title || ''; } set title(v) { this.attrs.title = v; }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  setAttribute(k, v) { if (k === 'class') { this.set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.set.add(c)); } else this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  get firstChild() { return this.children[0] ?? null; } get firstElementChild() { return this.firstChild; }
  get childElementCount() { return this.children.length; }
  get nextSibling() { const c = this.parentNode?.children; return c?.[c.indexOf(this) + 1] ?? null; }
  get isConnected() { return document.body.contains(this); }
  insertBefore(n, before) { if (typeof n === 'string') { this.textContent += n; return; } n.remove(); const i = before ? this.children.indexOf(before) : this.children.length; this.children.splice(i, 0, n); n.parentNode = this; }
  append(...k) { k.forEach((n) => this.insertBefore(n, null)); }
  prepend(...k) { k.reverse().forEach((n) => this.insertBefore(n, this.firstChild)); }
  replaceChildren(...k) { [...this.children].forEach((c) => c.remove()); this.append(...k); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  insertAdjacentHTML() {}
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); } removeEventListener() {}
  fire(type, o = {}) { const e = { type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...o }; (this.ls[type] || []).forEach((f) => f(e)); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; }
  setPointerCapture() {} focus() { document.activeElement = this; }
  matches(sel) { return sel.split(',').some((s) => one(this, s.trim())); }
  closest(sel) { for (let x = this; x; x = x.parentNode) if (x.matches(sel)) return x; return null; }
  *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) { return sel.startsWith(':scope > ') ? this.children.filter((c) => c.matches(sel.slice(9))) : [...this.walk()].filter((c) => c.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
const mk = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); e.append(...kids); return e; };
const IDS = ['layers', 'props', 'x-modules', 'calc', 'find'];
const mq = { matches: false, addEventListener: (_, f) => { mq.f = f; } };
const body = mk('body');
globalThis.document = {
  body, activeElement: body, documentElement: mk('html'), addEventListener() {}, removeEventListener() {}, createElement: (t) => new El(t),
  getElementById: (id) => [...body.walk()].find((e) => e.id === id) ?? null, querySelector: (s) => body.querySelector(s),
};
globalThis.innerWidth = 1400; globalThis.innerHeight = 800;
const wl = {};
globalThis.window = { matchMedia: () => mq, addEventListener: (t, f) => (wl[t] ||= []).push(f), removeEventListener: (t, f) => { wl[t] = (wl[t] || []).filter((x) => x !== f); } };

const { createDock } = await import('../src/ui/dock/manager.js');
const { renderModules } = await import('../src/ui/dock/views.js');
const { buildCatalog } = await import('../src/ui/dock/palettes.js');

function setup(layout = null, askAlpha = null) {
  body.replaceChildren(); body.set.clear(); mq.matches = false;
  body.append(
    mk('div', { class: 'workspace' }, mk('div', { id: 'toolbar' }), mk('div', { id: 'canvasWrap' }),
      mk('aside', { id: 'panel' }, ...IDS.map((id) => mk('button', { class: 'tab', 'data-tab': id })), ...IDS.map((id) => mk('div', { id: 'tab-' + id, class: 'tab-body hidden' })))),
    mk('footer', { class: 'bottom' }, mk('form', { id: 'cmdForm' })));
  const catalog = buildCatalog([...IDS, 'cmd'].map((id) => ({ id, label: id })));
  const narrow = [], drawn = [], fail = new Set();
  const D = createDock({
    catalog, askAlpha, showMenu() {}, toast() {}, load: () => layout, save() {}, cmdLines: () => [], openHistory() {}, narrow: (p) => narrow.push(p), web: false,
    render: (p) => { drawn.push(p); if (fail.has(p)) throw new Error(p); if (p === 'x-modules') renderModules(body.querySelector('#tab-x-modules'), { catalog, canPin: true, closedGroups: () => [], open: (id) => D.open(id), isOpen: (id) => D.isOpen(id), isPinned: (id) => D.layout.pins.includes(id), togglePin: (id) => D.togglePin(id), setGroup() {} }); },
  });
  D.fit();
  return { D, narrow, drawn, fail, width: (n) => { mq.matches = n; mq.f(); } };
}
const seen = (id) => { const b = document.getElementById('tab-' + id); return !b.classList.contains('hidden') && !!b.closest('.dock-stack'); };
const cmdHome = () => !body.classList.contains('cmd-closed') && document.getElementById('cmdForm').parentNode.classList.contains('bottom');

test('temiz ekran: 900 px eşiği geçilip değiştirilince durum tutarlı kalır (iki yön)', () => {
  const { D, width } = setup();
  assert.ok(seen('layers'));
  D.setClean(true); assert.ok(!seen('layers'));
  width(true); assert.ok(body.classList.contains('clean-screen'));
  D.setClean(false); assert.ok(!body.classList.contains('clean-screen'));
  width(false); assert.ok(seen('layers'), 'kapatıldı: paletler geri gelir');
  width(true); D.setClean(true); width(false);
  assert.ok(!seen('layers'), 'dar düzende açıldı: genişleyince de temiz');
});

test('dar düzene geçince yüzen komut geçmişi çekmecede görünmez; geri dönünce görünür', () => {
  const { width, narrow } = setup();
  body.querySelector('.cmd-grip').fire('dblclick');
  const cmd = body.querySelector('.dock-cmd');
  assert.ok(!cmd.classList.contains('hidden'));
  width(true);
  assert.ok(cmd.classList.contains('hidden')); assert.deepEqual(narrow, ['layers']);
  assert.ok(document.getElementById('cmdForm').parentNode.classList.contains('bottom'));
  width(false); assert.ok(!cmd.classList.contains('hidden'));
});

test('HIDEPALETTES sonrası yalnız istenen palet açılır; SHOWPALETTES hepsini getirir', () => {
  const { D } = setup();
  D.layout.last.calc = { zone: 'left', index: 0 };
  D.setHideAll(true); assert.ok(!seen('layers') && !cmdHome());
  D.open('calc');
  assert.ok(seen('calc') && !seen('layers') && !cmdHome()); assert.equal(D.hidden, true); assert.equal(D.isOpen('cmd'), false);
  D.toggle('cmd'); assert.ok(cmdHome() && !seen('layers'), 'Ctrl+9 yalnız komut satırını gösterir'); assert.equal(D.isOpen('cmd'), true);
  // açılan yığın yüzdürülünce (yeni yığın kimliği) kaybolmaz
  body.querySelectorAll('.dock-title').find((x) => x.closest('.dock-stack').contains(document.getElementById('tab-calc'))).fire('dblclick');
  assert.ok(D.layout.floats.length === 1 && seen('calc'));
  D.setHideAll(false); assert.ok(seen('layers') && seen('calc') && cmdHome());
  D.setHideAll(true); assert.ok(!seen('calc'), 'yeniden gizlemek hepsini gizler');
  D.reset(); assert.ok(seen('layers') && cmdHome());
});

test('şeritten kayarak açılan yığının boyut tutamağı bölge ölçüsünü değiştirir; sabitlenince kalkar', () => {
  const { D } = setup();
  const s = D.layout.zones.right.stacks[0]; s.mode = 'auto';
  D.open('props');
  const e = body.querySelector('.fly'), g = e.querySelector(':scope > .dock-split');
  assert.ok(g); assert.equal(g.dataset.zone, 'right');
  e.offsetWidth = 310;
  g.fire('pointerdown', { button: 0, clientX: 500, clientY: 0, pointerId: 1 });
  wl.pointermove.forEach((f) => f({ pointerId: 1, clientX: 420, clientY: 0 })); // sağ bölge: sola çekince büyür
  wl.pointerup.forEach((f) => f({ pointerId: 1 }));
  assert.equal(D.layout.zones.right.size, 390); assert.equal(e.style.width, '390px');
  s.mode = 'pin'; D.open('props');
  assert.equal(e.querySelector(':scope > .dock-split'), null);
});

test('Modüller: açık ve raya sabitli işaretleri liste yeniden kurulmadan güncellenir', () => {
  const { D } = setup();
  D.layout.last.calc = { zone: 'left', index: 0 };
  D.open('x-modules');
  const row = () => body.querySelectorAll('.dk-mod-row').find((r) => r.children[0].dataset.pid === 'calc');
  const r0 = row(); assert.ok(!r0.classList.contains('on') && r0.children[1].classList.contains('on'));
  D.open('calc'); assert.ok(r0.classList.contains('on'));
  D.togglePin('calc'); assert.ok(!r0.children[1].classList.contains('on')); assert.equal(r0.children[1].getAttribute('aria-pressed'), 'false');
  D.close('calc'); assert.ok(!r0.classList.contains('on')); assert.equal(row(), r0);
});

test('Ü5.2 apply: çalışma alanı düzeni bütünüyle uygulanır; temiz ekran / gizli paletler kapanır, bilinmeyen palet atılır', () => {
  const { D } = setup();
  const first = JSON.parse(JSON.stringify(D.layout));
  body.querySelector('.cmd-grip').fire('dblclick'); D.open('calc'); D.close('layers');
  const other = JSON.parse(JSON.stringify(D.layout));
  D.setClean(true); D.apply(first);
  assert.ok(!body.classList.contains('clean-screen')); assert.ok(seen('layers') && !seen('calc') && cmdHome());
  assert.equal(D.layout.floats.length, 0);
  other.zones.right.stacks[0].tabs.push('x-yok');
  D.setHideAll(true); D.apply(other);
  assert.equal(D.hidden, false); assert.ok(seen('calc') && !seen('layers')); assert.equal(D.isOpen('cmd'), true);
  assert.ok(!JSON.stringify(D.layout).includes('x-yok'));
  assert.equal(document.getElementById('cmdForm').parentNode.classList.contains('dock-cmd'), true);
  // gövdeler belgede kalır (eklenti sözleşmesi)
  for (const id of IDS) assert.ok(document.getElementById('tab-' + id), id);
});

test('klavye odağı: ray, sekme ve başlık yeniden çizilince aynı düğmede kalır; son palet kapanınca çizime geçer; Esc kayan paleti kapatır', () => {
  const { D } = setup(), cv = mk('canvas'); document.getElementById('canvasWrap').append(cv);
  const rail = body.querySelector('.dock-rail'), pal = () => rail.querySelectorAll('button').find((b) => b.getAttribute('data-pid') === 'props');
  const was = pal(); was.focus(); D.toggle('props');
  assert.notEqual(document.activeElement, was); assert.equal(document.activeElement, pal());
  const s = D.layout.zones.right.stacks.find((x) => x.tabs.includes('props')), box = () => body.querySelectorAll('.dock-stack').find((e) => e.dataset.sid === s.id);
  assert.ok(s.tabs.length > 1);
  const pin = box().querySelector('.dock-title').querySelectorAll('.dock-ctl').at(-1); pin.focus(); D.close(s.active);
  assert.ok(document.activeElement !== pin && document.activeElement.isConnected && document.activeElement.classList.contains('dock-ctl'), 'yığında palet kaldı');
  while (s.tabs.length > 1) D.close(s.active);
  box().querySelector('.dock-ctl').focus(); D.close(s.active); assert.equal(document.activeElement, cv);
  D.open('props'); const st = D.layout.zones.right.stacks.at(-1); st.mode = 'auto'; D.open('props'); assert.ok(body.querySelector('.fly')); D.dismiss(); assert.equal(body.querySelector('.fly'), null);
});

test('saydamlık penceresi: canlı önizleme, vazgeçince geri alınır, Tamam saklar; Modüller komutu bütün paletlere uygular', async () => {
  const { D } = setup(null, (x) => ask(x));
  let ask = (x) => { x.preview({ a: 50, h: 100, all: false, off: false }); return null; };
  body.querySelector('.dock-title').fire('dblclick'); // yüzdür
  const fl = () => body.querySelector('.float');
  const live = [];
  ask = (x) => { x.preview({ a: 50, h: 100, all: false, off: false }); live.push(fl().classList.contains('see')); return null; };
  await D.transparency(['layers'], 'layers');
  assert.deepEqual(live, [true]); assert.ok(!fl().classList.contains('see')); assert.deepEqual(D.layout.alpha, {});
  ask = () => ({ a: 60, h: 80, all: false, off: false });
  await D.transparency(['layers'], 'layers');
  assert.ok(fl().classList.contains('see')); assert.deepEqual(D.layout.alpha, { layers: { a: 60, h: 80 } });
  await D.transparency();
  assert.ok(['layers', 'props', 'calc', 'cmd'].every((p) => D.layout.alpha[p].a === 60));
  ask = () => ({ a: 60, h: 80, all: false, off: true });
  await D.transparency(); assert.ok(!fl().classList.contains('see')); assert.equal(D.layout.alphaOff, true);
});

test('saydamlık komutu: sürgüye dokunmadan "tümünü kapat" palet başına ayarları ezmez; başlangıç değeri en saydam palettir', async () => {
  let ask, seen;
  const { D } = setup(null, (x) => { seen = x; return ask(x); });
  ask = () => ({ a: 40, h: 70, all: false, off: false, touched: true });
  await D.transparency(['layers'], 'layers');
  ask = (x) => ({ ...x.value, all: true, off: true, touched: false });
  await D.transparency();
  assert.deepEqual(seen.value, { a: 40, h: 70 });
  assert.deepEqual(D.layout.alpha, { layers: { a: 40, h: 70 } }); assert.equal(D.layout.alphaOff, true);
  ask = (x) => ({ ...x.value, all: false, off: false, touched: false }); // yığın menüsü: öteki sekmeler değişmez
  await D.transparency(['props', 'layers'], 'layers');
  assert.deepEqual(D.layout.alpha, { layers: { a: 40, h: 70 } });
  ask = () => ({ a: 100, h: 100, all: true, off: false, touched: true });
  await D.transparency(); assert.deepEqual(D.layout.alpha, {});
});

test('tema değişince: bir palet çizilemezse ötekiler yine çizilir; içine yazılan palete dokunulmaz; dar çekmecede de çizilir', async () => {
  const M = await import('../src/ui/dock/model.js'), L = M.defaultLayout();
  M.openPalette(L, 'layers'); M.place(L, ['calc'], { type: 'float', rect: { x: 10, y: 10, w: 300, h: 300 } });
  const { D, drawn, fail } = setup(L);
  const input = mk('input');
  body.querySelector('#tab-layers').append(input);
  D.open('layers'); D.open('calc');
  const vis = () => IDS.filter((id) => !body.querySelector('#tab-' + id).classList.contains('hidden'));
  assert.ok(vis().length >= 2 && vis().includes('layers'), vis().join());
  const warn = console.warn; console.warn = () => {};
  try {
    drawn.length = 0; for (const id of vis()) fail.add(id);
    assert.doesNotThrow(() => D.repaint());
    assert.deepEqual([...drawn].sort(), vis().sort());
  } finally { console.warn = warn; fail.clear(); }
  input.focus(); drawn.length = 0; D.repaint();
  assert.deepEqual([...drawn].sort(), vis().filter((x) => x !== 'layers').sort());
  body.focus(); mq.matches = true; mq.f(); assert.equal(D.on, false);
  for (const id of IDS) body.querySelector('#tab-' + id).classList.toggle('hidden', id !== 'props');
  drawn.length = 0; D.repaint(); assert.deepEqual(drawn, ['props']);
});

test('PALETTEOPAQUE: 1 bütün saydamlıkları kapatır, 0 palet başına değerlerle geri getirir', async () => {
  const { D } = setup(null, () => ({ a: 60, h: 80, all: false, off: false }));
  body.querySelector('.dock-title').fire('dblclick'); // yüzdür
  await D.transparency(['layers'], 'layers');
  const see = () => body.querySelector('.float').classList.contains('see');
  assert.ok(see());
  D.setOpaque(true); assert.ok(!see()); assert.equal(D.layout.alphaOff, true); assert.deepEqual(D.layout.alpha, { layers: { a: 60, h: 80 } });
  D.setOpaque(false); assert.ok(see());
  mq.matches = true; mq.f(); D.setOpaque(true); assert.equal(D.layout.alphaOff, true, 'dar düzende de saklanır');
  mq.matches = false; mq.f(); assert.ok(!see());
  const { SYSVARS } = await import('../src/sysvars.js');
  await import('../src/ext/dock.js');
  assert.equal(SYSVARS.get('PALETTEOPAQUE'), 0); assert.equal(SYSVARS.entry('PALETTEOPAQUE').scope, 'registry');
  for (const v of [2, '', null, 'x']) assert.throws(() => SYSVARS.set('PALETTEOPAQUE', v), String(v));
});
