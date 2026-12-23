// Ü5.4 — Menü çubuğu, şerit, uygulama menüsü ve ipucunun DOM davranışı (küçük sahte DOM: tests/_minidom.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, El } from './_minidom.js';

const { body, window: win } = installDom();
const { createBar, createRibbon } = await import('../src/ui/menu/chrome.js');
const { createAppMenu } = await import('../src/ui/menu/appmenu.js');
const { installTooltips } = await import('../src/ui/menu/tooltip.js');
const { createModel, normalizeState } = await import('../src/ui/menu/model.js');

const model = createModel({ menu: [], exports: [], resolve: (c) => c, known: () => true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function bar() {
  body.replaceChildren(); win.ls.keydown = [];
  const log = []; let open = null;
  const b = createBar({
    menus: [{ id: 'a', label: 'A', spec: ['LINE'] }, { id: 'b', label: 'B', spec: ['ARC'] }, { id: 'c', label: 'C', spec: [] }], items: (s) => s,
    showMenu: (x, y, items, o) => { open?.onClose?.(); open = o; log.push([items[0], o.focus]); }, closeMenus: () => { const o = open; open = null; o?.onClose?.(); }, menuOpen: () => !!open, search: () => log.push('ara'), toCanvas: () => log.push('tuval'),
  });
  body.append(b.root);
  return { b, log, btn: b.root.querySelectorAll('.vc-mb') };
}

test('menü çubuğu: ok tuşları, Home/End, Aşağı ok ve Enter açar, Esc çizime döner', () => {
  const { b, log, btn } = bar();
  b.focus(); assert.equal(document.activeElement, btn[0]);
  btn[0].key('ArrowRight'); assert.equal(document.activeElement, btn[1]); assert.equal(btn[1].getAttribute('tabindex'), '0'); assert.equal(btn[0].getAttribute('tabindex'), '-1');
  btn[1].key('End'); assert.equal(document.activeElement, btn[2]); btn[2].key('ArrowRight'); assert.equal(document.activeElement, btn[0]);
  btn[0].key('ArrowDown'); assert.deepEqual(log.pop(), ['LINE', true]); assert.equal(btn[0].getAttribute('aria-expanded'), 'true'); assert.equal(b.openId, 'a');
  // açık menüde sağ ok komşu menüye geçer
  const e = { key: 'ArrowRight', preventDefault() {}, stopImmediatePropagation() {} };
  win.ls.keydown.forEach((f) => f(e)); assert.equal(b.openId, 'b'); assert.equal(btn[0].getAttribute('aria-expanded'), 'false');
});

test('menü çubuğu: fareyle açıkken komşuya geçince o açılır; aynı düğmeye tık kapatır', () => {
  const { b, log, btn } = bar();
  btn[1].fire('pointerenter'); assert.equal(log.length, 0, 'menü kapalıyken üzerine gelmek açmaz');
  btn[0].fire('pointerdown'); btn[0].click(); assert.equal(b.openId, 'a');
  btn[1].fire('pointerenter'); assert.equal(b.openId, 'b');
  btn[1].fire('pointerdown'); btn[1].click(); assert.equal(b.openId, null);
  btn[0].key('Escape'); assert.equal(log.at(-1), 'tuval');
});

function ribbon(raw = null, width = null) {
  body.replaceChildren(); document.ls = {};
  const log = [], menus = [], state = normalizeState(raw); let saved = 0;
  const r = createRibbon({ model, state, save: () => { saved++; }, run: (c) => log.push(c), showMenu: (x, y, items) => menus.push(items), toCanvas: () => log.push('tuval'), fields: (tab) => (tab.id === 'ctx-hatch' ? [{ id: 'p', label: 'Desen', rows: [{ label: 'Ölçek', node: Object.assign(new El('input'), {}) }] }] : []) });
  body.append(r.root);
  if (width) { const B = r.root.querySelector('.vc-rbody'); Object.defineProperty(B, 'scrollWidth', { get: () => B.children.reduce((s, p) => s + (p.classList.contains('col') ? 70 : p.classList.contains('sm') ? 150 : 300), 0) }); B.clientWidth = width; r.fit(); }
  return { r, state, log, menus, tab: (id) => r.root.querySelector(`[data-tab="${id}"]`), rb: () => r.root.querySelector('.vc-rbody'), saves: () => saved };
}

test('şerit: düğme komutu çalıştırır; sekme değişimi kaydedilir; oklarla gezilir', () => {
  const w = ribbon();
  w.rb().querySelector('[data-tip-cmd="LINE"]').click(); assert.deepEqual(w.log, ['LINE']);
  w.tab('elec').click(); assert.equal(w.state.tab, 'elec'); assert.ok(w.saves()); assert.equal(w.tab('elec').getAttribute('aria-selected'), 'true');
  w.tab('elec').key('Home'); assert.equal(w.r.active, 'home'); w.tab('home').key('ArrowRight'); assert.equal(w.r.active, 'insert');
  w.tab('insert').key('Escape'); assert.equal(w.log.at(-1), 'tuval');
  const e = w.rb().querySelector('.vc-rb').key('Enter'); assert.ok(e.stopped && !e.defaultPrevented, 'Enter düğmeyi çalıştırır, son komutu yinelemez');
  assert.ok(!w.rb().querySelector('.vc-rb').key('s', { ctrlKey: true }).stopped, 'Ctrl+S geçer');
});

test('şerit durumları: yalnız sekmelerde tık geçici açar, komut sonrası kapanır; kapalı durum son hâli hatırlar', () => {
  const w = ribbon({ rib: 'tabs', last: 'tabs' });
  assert.ok(w.rb().hidden);
  w.tab('home').click(); assert.ok(w.r.peek && !w.rb().hidden);
  w.rb().querySelector('[data-tip-cmd="LINE"]').click(); assert.ok(!w.r.peek && w.rb().hidden); assert.deepEqual(w.log, ['LINE']);
  w.tab('home').click(); document.ls.pointerdown.forEach((f) => f({ target: body })); assert.ok(!w.r.peek, 'dışarı tık kapatır');
  w.r.setState('closed'); assert.ok(w.r.root.hidden); assert.equal(w.state.last, 'tabs');
  w.r.setState('panels'); assert.ok(w.rb().children.every((p) => p.classList.contains('col')));
  w.tab('home').fire('dblclick'); assert.equal(w.r.state, 'tabs');
});

test('şerit sığmazsa sağdan başlayarak önce simgeye, sonra tek düğmeye iner', () => {
  const n = ribbon().rb().children.length, kind = (w) => w.rb().children.map((p) => (p.classList.contains('col') ? 'c' : p.classList.contains('sm') ? 's' : '-')).join('');
  assert.equal(kind(ribbon(null, n * 300)), '-'.repeat(n));
  assert.equal(kind(ribbon(null, n * 300 - 200)), '-'.repeat(n - 2) + 'ss');
  assert.equal(kind(ribbon(null, n * 150 - 100)), 's'.repeat(n - 2) + 'cc');
});

test('bağlamsal sekme: öne gelir, seçim kalkınca önceki sekmeye döner; kullanıcı seçtiyse orada kalır', () => {
  const w = ribbon({ tab: 'annotate' });
  w.r.setContext(['ctx-hatch'], { auto: ['ctx-hatch'] }); assert.equal(w.r.active, 'ctx-hatch'); assert.equal(w.rb().querySelectorAll('input').length, 1);
  w.r.setContext([]); assert.equal(w.r.active, 'annotate'); assert.equal(w.tab('ctx-hatch'), null); assert.equal(w.state.tab, 'annotate', 'bağlamsal sekme kaydedilmez');
  w.r.setContext(['ctx-pline'], { auto: ['ctx-hatch'] }); assert.equal(w.r.active, 'annotate', 'sık seçilen türler öne atlamaz'); assert.ok(w.tab('ctx-pline'));
  w.r.setContext(['ctx-hatch'], { auto: ['ctx-hatch'] }); w.tab('home').click(); w.r.setContext([]); assert.equal(w.r.active, 'home');
});

test('şerit sağ tık menüsü: sekme gizle / göster, en az bir sekme kalır', () => {
  const w = ribbon();
  w.r.root.fire('contextmenu', { clientX: 1, clientY: 1 });
  const tabs = w.menus[0][0].items;
  assert.equal(tabs[1].run(), false); assert.equal(w.tab('insert'), null); assert.equal(tabs[1].run(), true); assert.ok(w.tab('insert'));
  tabs.forEach((x) => x.run()); assert.equal(w.r.root.querySelectorAll('.vc-rt').length, 1);
});

test('uygulama menüsü: arama, ok tuşları, Enter çalıştırır; Esc önce aramayı temizler', () => {
  body.replaceChildren(); document.ls = {};
  const log = [], a = new El('div'); body.append(a);
  const m = createAppMenu({ anchor: a, model, run: (c) => log.push(c), search: (q) => (q === 'yok' ? [] : ['X', 'Y'].map((c) => ({ label: c, cmd: c, path: 'Menü', run: () => log.push(c) }))), recent: () => ['C:/a/b.dwg'], openRecent: (p) => log.push(p), toCanvas: () => log.push('tuval') });
  a.click(); assert.ok(m.isOpen()); assert.equal(a.getAttribute('aria-expanded'), 'true');
  m.rows.at(-1).click(); assert.deepEqual(log, ['tuval', 'C:/a/b.dwg']); assert.ok(!m.isOpen());
  a.key('Enter'); const q = () => m.box.querySelector('input');
  q().value = 'k'; q().fire('input'); q().key('ArrowDown'); assert.equal(q().getAttribute('aria-activedescendant'), 'vcAm1'); q().key('Enter'); assert.equal(log.at(-1), 'Y');
  m.open(); q().value = 'yok'; q().fire('input'); assert.equal(m.rows.length, 0); q().key('Escape'); assert.ok(m.isOpen() && !q().value); q().key('Escape'); assert.ok(!m.isOpen());
});

test('ipucu: gecikmeyle açılır, TOOLTIPS=0 iken açılmaz, basınca kapanır, tarayıcı ipucu kaldırılır', async () => {
  body.replaceChildren(); document.ls = {};
  let on = true;
  const b = new El('button'); b.setAttribute('data-tip-cmd', 'LINE'); b.setAttribute('title', 'Çizgi'); body.append(b);
  const T = installTooltips({ tip: () => ({ name: 'Çizgi', cmd: 'LINE', help: 'Yardım', key: 'Ctrl+S' }), enabled: () => on, delay: () => 0.02 });
  b.fire('pointerover'); assert.equal(T.box, null); await wait(60);
  assert.match(T.box.textContent, /Çizgi.*Yardım.*LINE/); assert.equal(b.getAttribute('title'), null); assert.equal(b.getAttribute('aria-label'), 'Çizgi');
  b.fire('pointerdown'); assert.equal(T.box, null); assert.equal(document.querySelector('.vc-tip'), null);
  on = false; b.fire('pointerover'); await wait(60); assert.equal(T.box, null);
  on = true; T.hide(); b.fire('pointerover', { pointerType: 'touch' }); await wait(90); assert.equal(T.box, null, 'dokunmada ipucu yok');
});

test('bağlamsal alan: Esc yazılanı bırakır (uygulamaz); eski sürümden kalan gizli sekme kaydı şeridi boşaltmaz', () => {
  const w = ribbon(); w.r.setContext(['ctx-hatch'], { auto: ['ctx-hatch'] });
  const i = w.rb().querySelector('input'); i.defaultValue = '1'; i.value = '3'; i.key('Escape');
  assert.equal(i.value, '1'); assert.equal(w.log.at(-1), 'tuval');
  const all = model.ribbon().map((x) => x.id), h = ribbon({ hiddenTabs: all });
  assert.equal(h.r.root.querySelectorAll('.vc-rt').length, all.length);
  assert.deepEqual(ribbon({ hiddenTabs: ['eski', 'pv'] }).state.hiddenTabs, ['pv']);
});

test('bağlamsal alan yenilemesi: yazarken, liste açıkken ve fare basılıyken bekler; seçim değişince beklemez', async () => {
  const { refreshHeld } = await import('../src/ui/menu/chrome.js');
  const box = new El('div'); box.setAttribute('class', 'vc-rf'); body.append(box);
  const f = (tag, key, value, def) => { const e = Object.assign(new El(tag), { value, defaultValue: def }); e.setAttribute('data-key', key); box.append(e); return e; };
  const inp = f('input', 'pscale', '3', '1'), clean = f('input', 'pangle', '0', '0'), sel = f('select', 'pname', 'A');
  assert.equal(refreshHeld({ active: inp }), true); assert.equal(refreshHeld({ active: clean }), false); assert.equal(refreshHeld({ active: sel }), true);
  assert.equal(refreshHeld({ active: inp, sameSel: false }), false, 'eski nesnenin alanı kalmaz');
  assert.equal(refreshHeld({ active: inp, applied: 'pscale' }), false, 'Enter ile yazılan değer yenilenir');
  assert.equal(refreshHeld({ active: sel, applied: 'pscale' }), true, 'öbür alana yazıp listeyi açınca liste kapanmaz');
  assert.equal(refreshHeld({ active: body, applied: 'pscale', pressed: true }), true, 'basılı düğmenin tıkı kaybolmaz'); assert.equal(refreshHeld({ active: body }), false);
});

test('uygulama menüsü: Ctrl+S uygulamanın kısayoluna ulaşır, düz tuşlar ulaşmaz', () => {
  body.replaceChildren(); document.ls = {};
  const a = new El('div'); body.append(a);
  const m = createAppMenu({ anchor: a, model, run() {}, search: () => [], recent: () => [], openRecent() {}, toCanvas() {} });
  m.open(); const q = m.box.querySelector('input');
  assert.ok(!q.key('s', { ctrlKey: true }).stopped); assert.ok(!q.key('s', { metaKey: true }).stopped); assert.ok(q.key('s').stopped); m.close();
});
