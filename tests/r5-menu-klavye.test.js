// R5 — Tuş ipuçları, klavye gezinmesi, dar pencere ve şeridin çalışma alanına kaydı (küçük sahte DOM: tests/_minidom.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, El } from './_minidom.js';

const { body, window: win } = installDom();
document.head = new El('head');
El.prototype.click = function click() { return this.fire('click', { detail: 0 }); }; // gerçek element.click() ayrıntısı 0'dır
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.assign(globalThis.window, { innerWidth: 1400, innerHeight: 800 });
const focus = await import('../src/ui/focus.js');
const { keyLabels, installKeyTips } = await import('../src/ui/menu/keytips.js');
const { createBar, createRibbon, el } = await import('../src/ui/menu/chrome.js');
const { createModel, normalizeState, ribbonPrefs, RIB_STATES } = await import('../src/ui/menu/model.js');
const { RIBBON } = await import('../src/ui/menu/spec.js');
const { showMenu, closeMenus, menuOpen } = await import('../src/ext/ctxmenu.js');
const W = await import('../src/workspace/store.js');
const { defaultLayout } = await import('../src/ui/dock/model.js');
const { createDialogs } = await import('../src/ui/dialogs.js');

const base = { win: { ...win.ls }, doc: { ...document.ls } }; // focus.js giriş türü dinleyicileri her testte kalır
const model = createModel({ menu: [], exports: [], resolve: (c) => c, known: () => true });

/** Pencere yakalama dinleyicileri → öğe → belge; gerçek olay sırası */
function press(key, o = {}, type = 'keydown') {
  const target = document.activeElement, e = { type, key, code: o.code ?? (/^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key), target, detail: 1, repeat: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, stopped: false, now: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = this.now = true; }, ...o };
  for (const f of [...(win.ls[type] || [])]) { f(e); if (e.now) break; }
  if (e.stopped) return e;
  const b = target.fire(type, { ...e, target });
  return Object.assign(e, { defaultPrevented: e.defaultPrevented || b.defaultPrevented, stopped: b.stopped });
}
const alt = () => { press('Alt', { altKey: true }); return press('Alt', {}, 'keyup'); };
const tipsOf = (root) => Object.fromEntries(root.querySelectorAll('button').filter((b) => b.getAttribute('data-keytip')).map((b) => [b.getAttribute('data-keytip'), b]));

function world({ desktop = true, rib = null, fields = () => [] } = {}) {
  closeMenus(); body.replaceChildren(); body.set.clear();
  win.ls.keydown = [...(base.win.keydown || [])]; win.ls.keyup = []; win.ls.resize = []; win.ls.blur = [];
  document.ls = Object.fromEntries(Object.entries(base.doc).map(([k, v]) => [k, [...v]]));
  const log = [], canvas = new El('canvas'), launcher = el('button', { type: 'button', class: 'vc-mb-tips' }, 'T'), state = normalizeState(rib);
  const toCanvas = () => canvas.focus();
  const run = (c) => { log.push(c); toCanvas(); };
  const bar = createBar({
    launcher, menus: [{ id: 'file', label: 'Dosya', spec: 'file' }, { id: 'edit', label: 'Düzen', spec: 'edit' }], menuOpen, closeMenus, showMenu, toCanvas, search: () => log.push('ara'),
    items: (s) => (s === 'file' ? [{ label: 'Aç', run: () => run('OPEN') }, { label: 'Kaydet', run: () => run('QSAVE') }, { label: 'Kapat', disabled: true }, { label: 'Son', items: [{ label: 'Bir', run: () => run('BIR') }, { label: 'İki', run: () => run('IKI') }] }] : [{ label: 'Kes', run: () => run('CUT') }]),
  });
  const ribbon = createRibbon({ model, state, save: () => {}, run, showMenu, fields, toCanvas });
  const chrome = el('div', { class: 'vc-chrome' }, bar.root, ribbon.root);
  body.append(chrome, canvas); canvas.focus();
  const tips = installKeyTips({ chrome, bar, ribbon, launcher, alt: desktop, menuOpen, closeMenus, toCanvas, search: () => log.push('ara') });
  return { log, canvas, bar, ribbon, chrome, launcher, tips, state };
}

test('harf ataması: önce baş harf, çakışınca adın sonraki harfi, 26 öğeyi aşınca iki harf; kodlar tek ve önek çakışmasız', () => {
  assert.deepEqual(keyLabels(['Dosya', 'Düzen', 'Çiz', 'Şerit', 'İnce']), ['D', 'U', 'C', 'S', 'I']);
  for (const n of [1, 26, 27, 40, 80, 300]) {
    for (const L of [Array.from({ length: n }, (_, i) => 'Aynı ' + i), Array.from({ length: n }, () => '图层')]) {
      const k = keyLabels(L);
      assert.equal(new Set(k).size, n); assert.ok(k.every((x) => /^[A-Z]+$/.test(x)));
      assert.ok(!k.some((a, i) => k.some((b, j) => i !== j && b.startsWith(a))), `önek çakışması: ${n}`);
    }
  }
});

test('Alt: bırakınca harfler çıkar, menü harfi menüyü, öğe harfi komutu çalıştırır; alt menüde sürer', () => {
  const w = world();
  assert.ok(alt().defaultPrevented); assert.ok(w.tips.active);
  assert.equal(tipsOf(w.chrome).D.textContent.startsWith('Dosya'), true);
  assert.equal(document.activeElement.getAttribute('data-menu'), 'file');
  press('d'); assert.ok(menuOpen()); assert.ok(!w.tips.active, 'çubuktaki harfler kalkar');
  const menu = () => body.querySelectorAll('.vc-cm').at(-1);
  assert.deepEqual(Object.keys(tipsOf(menu())), ['A', 'K', 'S'], 'kapalı öğeye harf verilmez');
  press('s'); assert.equal(body.querySelectorAll('.vc-cm').length, 2);
  press('i'); assert.deepEqual(w.log, ['IKI']); assert.ok(!menuOpen()); assert.equal(document.activeElement, w.canvas);
  assert.equal(body.querySelectorAll('.vc-keytip').length, 0);
});

test('Alt+harf tek adımda açar; uzun basış ipucunu iptal etmez; Alt+tık ve Alt+rakam açmaz; komut satırından da çalışır', () => {
  const w = world(), inp = new El('input'); body.append(inp); inp.focus();
  press('Alt', { altKey: true }); press('d', { altKey: true }); assert.ok(menuOpen()); press('Alt', {}, 'keyup'); assert.ok(menuOpen());
  press('k', { ctrlKey: true }); assert.deepEqual(w.log, [], 'Ctrl+harf ipucu değildir'); press('k', { altKey: true }); assert.deepEqual(w.log, ['QSAVE'], 'Alt basılı tutulabilir');
  closeMenus(); inp.focus();
  press('Alt', { altKey: true }); press('Alt', { altKey: true, repeat: true }); press('Alt', {}, 'keyup'); assert.ok(w.tips.active);
  alt(); assert.ok(!w.tips.active); assert.equal(document.activeElement, inp, 'ikinci Alt odağı geri verir');
  press('Alt', { altKey: true }); w.canvas.fire('pointerdown'); press('Alt', {}, 'keyup'); assert.ok(!w.tips.active);
  press('Alt', { altKey: true }); press('1', { altKey: true }); press('Alt', {}, 'keyup'); assert.ok(!w.tips.active);
  press('Control', { ctrlKey: true }); press('Alt', { ctrlKey: true, altKey: true }); press('Alt', {}, 'keyup'); assert.ok(!w.tips.active, 'AltGr');
  const ta = new El('textarea'); body.append(ta); ta.focus(); alt(); assert.ok(!w.tips.active, 'yazı düzenleyicisi bölünmez');
});

test('şerit: sekme harfi düğme harflerini açar, düğme harfi komutu çalıştırır; Esc adım adım geri döner', () => {
  const w = world({ rib: { rib: 'tabs', last: 'tabs' } });
  alt(); press(tipsKey(w, (b) => b.getAttribute('data-tab') === 'elec'));
  assert.equal(w.ribbon.active, 'elec'); assert.ok(w.ribbon.peek && w.tips.active);
  press('Escape'); assert.ok(!w.ribbon.peek && w.tips.active, 'önce sekmelere döner');
  press('Escape'); assert.ok(!w.tips.active); assert.equal(document.activeElement, w.canvas);
  alt(); press(tipsKey(w, (b) => b.getAttribute('data-tab') === 'home'));
  for (const k of tipsKey(w, (b) => b.getAttribute('data-tip-cmd') === 'LINE')) press(k);
  assert.deepEqual(w.log, ['LINE']); assert.ok(!w.ribbon.peek && !w.tips.active);
});
function tipsKey(w, fn) { return Object.entries(tipsOf(w.chrome)).find(([, b]) => fn(b))[0]; }

test('tarayıcı: Alt tek başına dokunulmaz; Alt+M ve düğme açar; Latin olmayan klavyede fiziksel tuş; Shift+Alt+M geçer', () => {
  const w = world({ desktop: false });
  assert.ok(!alt().defaultPrevented); assert.ok(!w.tips.active);
  assert.ok(!press('f', { altKey: true }).defaultPrevented, 'tarayıcının Alt+F menüsü');
  assert.ok(!press('m', { altKey: true, shiftKey: true }).defaultPrevented);
  assert.ok(press('µ', { altKey: true, code: 'KeyM' }).defaultPrevented); assert.ok(w.tips.active);
  press('в', { code: 'KeyD' }); assert.ok(menuOpen()); closeMenus();
  w.canvas.focus(); w.launcher.click(); assert.ok(w.tips.active); w.launcher.click(); assert.ok(!w.tips.active); assert.equal(document.activeElement, w.canvas);
});

test('pencere açıkken, temiz ekranda ve menü çubuğu ile şerit kapalıyken Alt', () => {
  const w = world(), d = el('dialog', { open: true }); body.append(d); alt(); assert.ok(!w.tips.active); d.remove();
  body.classList.add('clean-screen'); alt(); assert.ok(!w.tips.active); body.classList.remove('clean-screen');
  w.bar.root.hidden = true; w.ribbon.setState('closed'); alt(); assert.deepEqual(w.log, ['ara']);
});

test('menü: Esc klavyeyle açan düğmeye döner, ikinci Esc çizime; harf o harfle başlayan öğeye gider; Tab kapatır', () => {
  const w = world(); w.bar.focus(); press('Enter'); assert.equal(document.activeElement.textContent, 'Aç');
  press('k'); assert.equal(document.activeElement.textContent, 'Kaydet'); press('End'); assert.match(document.activeElement.textContent, /^Son/);
  assert.equal(document.activeElement.getAttribute('aria-expanded'), 'false'); press('ArrowRight'); assert.equal(document.activeElement.textContent, 'Bir');
  press('Escape'); press('Escape'); assert.ok(!menuOpen()); assert.equal(document.activeElement.getAttribute('data-menu'), 'file');
  press('Escape'); assert.equal(document.activeElement, w.canvas);
  w.bar.focus(); press('Enter'); press('Tab'); assert.ok(!menuOpen());
});

test('klavyeyle basılan düğmenin menüsü odağı alır, seçimden sonra odak düğmeye döner; fareyle açılan almaz', () => {
  world(); const b = new El('button'); body.append(b); const items = [{ label: 'X', run() {} }];
  b.focus(); press('Enter'); showMenu(0, 0, items); assert.equal(document.activeElement.textContent, 'X'); press('Enter'); assert.equal(document.activeElement, b);
  b.fire('pointerdown'); showMenu(0, 0, items); assert.equal(document.activeElement, b); closeMenus();
});

test('Enter / Boşluk: klavyeyle gelinen düğmenindir, fareyle tıklananda komutundur', () => {
  world(); const b = new El('button'); body.append(b);
  press('Tab'); b.fire('focusin'); assert.ok(focus.ownsActivation(b)); assert.ok(!focus.ownsActivation(body));
  b.fire('pointerdown'); assert.ok(!focus.ownsActivation(b)); b.fire('focusin'); assert.ok(!focus.ownsActivation(b));
  press('Alt', { altKey: true }); document.activeElement = b; win.ls.blur = [...(base.win.blur || [])]; win.ls.blur.forEach((f) => f({})); b.fire('focusin');
  assert.ok(!focus.ownsActivation(b), 'Alt+Tab dönüşü fareyle verilen odağı değiştirmez');
});

test('ok tuşları: yöne göre en yakın düğme', () => {
  const R = (l, tp, w = 20, h = 20) => ({ left: l, top: tp, right: l + w, bottom: tp + h });
  const g = [R(0, 0, 60, 66), R(70, 0), R(70, 22), R(70, 44), R(95, 0), R(95, 22)];
  assert.equal(focus.nearest(g, 0, 'ArrowRight'), 2); assert.equal(focus.nearest(g, 1, 'ArrowDown'), 2); assert.equal(focus.nearest(g, 2, 'ArrowRight'), 5);
  assert.equal(focus.nearest(g, 5, 'ArrowLeft'), 2); assert.equal(focus.nearest(g, 4, 'ArrowUp'), -1); assert.equal(focus.nearest(g, 0, 'ArrowLeft'), -1);
});

test('şerit gövdesi tek Tab durağı; yukarı ok sekmeye döner; tablist yalnız sekme içerir', () => {
  const w = world(), c = w.ribbon.controls();
  assert.equal(c.filter((b) => b.getAttribute('tabindex') === '0').length, 1);
  w.ribbon.root.querySelector('.on').focus(); press('ArrowDown'); assert.equal(document.activeElement, w.ribbon.controls()[0]);
  press('End'); assert.equal(document.activeElement, w.ribbon.controls().at(-1)); press('ArrowUp'); assert.equal(document.activeElement.getAttribute('data-tab'), 'home');
  assert.ok(w.chrome.querySelector('[role="tablist"]').children.every((x) => x.getAttribute('role') === 'tab'));
  assert.ok(w.chrome.querySelector('[role="menubar"]').children.every((x) => x.getAttribute('role') === 'menuitem'));
  const p = w.chrome.querySelector('[role="tabpanel"]'); assert.equal(document.getElementById(p.getAttribute('aria-labelledby')).getAttribute('data-tab'), 'home');
});

test('dar pencere: şerit yalnız sekmelere iner, kayıtlı durum değişmez; genişleyince döner', () => {
  const w = world({ rib: { rib: 'full' } });
  w.ribbon.setCompact(true); assert.ok(w.ribbon.root.querySelector('.vc-rbody').hidden); assert.equal(w.state.rib, 'full'); assert.equal(w.ribbon.root.querySelector('.vc-rmin'), null);
  w.ribbon.root.querySelector('[data-tab="home"]').click(); assert.ok(w.ribbon.peek); w.ribbon.root.querySelector('[data-tab="home"]').fire('dblclick'); assert.equal(w.state.rib, 'full');
  w.ribbon.setCompact(false); assert.ok(!w.ribbon.root.querySelector('.vc-rbody').hidden);
  w.ribbon.setState('closed'); w.ribbon.setCompact(true); assert.ok(w.ribbon.root.hidden);
});

test('F6 bölgeleri: çizim, araç çubuğu, komut satırı arasında döner', () => {
  const w = world(), bar = el('div', { id: 'toolbar' }, el('button', { tabindex: '-1' }), el('button', { tabindex: '0', id: 'ikinci' })), form = el('form', { id: 'cmdForm' }, el('input', { id: 'cmdInput' }));
  body.append(bar, form);
  assert.equal(focus.moveRegion(w.canvas, 1).id, 'cmdInput'); assert.ok(w.chrome.contains(focus.moveRegion(w.canvas, 1))); assert.equal(focus.moveRegion(w.canvas, 1).id, 'ikinci');
  assert.equal(focus.moveRegion(w.canvas, 1), w.canvas); assert.equal(focus.moveRegion(w.canvas, -1).id, 'ikinci');
});

test('üst çubuk açılır menüsü: Aşağı ok açar, oklarla gezilir, Esc düğmeye döner', () => {
  world(); const btn = el('button', {}, 'Dışa aktar'), rows = [el('button', {}, 'PNG'), el('button', {}, 'SVG')], w = el('div', { class: 'menu' }, btn, el('div', { class: 'menu-list' }, ...rows)), top = el('div', { class: 'topbar' }, w);
  body.append(top); focus.installTopMenus(top); btn.focus();
  press('ArrowDown'); assert.ok(w.classList.contains('open')); assert.equal(document.activeElement, rows[0]); assert.equal(btn.getAttribute('aria-expanded'), 'true');
  press('ArrowUp'); assert.equal(document.activeElement, rows[1]); press('Escape'); assert.ok(!w.classList.contains('open')); assert.equal(document.activeElement, btn);
});

test('yan panel sekmeleri: rol, seçili durumu ve ok tuşları', () => {
  world(); const tabs = ['a', 'b', 'c'].map((x, i) => el('button', { class: i ? 'tab' : 'tab active', id: x })), row = el('div', {}, ...tabs);
  tabs.forEach((b) => b.addEventListener('click', () => tabs.forEach((x) => x.classList.toggle('active', x === b)))); body.append(row); focus.installTabs(row, '.tab');
  tabs[0].focus(); press('ArrowLeft'); assert.equal(document.activeElement, tabs[2]); assert.equal(tabs[2].getAttribute('aria-selected'), 'true'); assert.equal(tabs[0].getAttribute('tabindex'), '-1');
});

test('pencere: kutuda Enter birincil düğmeye basar (yazılan kaybolmaz); tabloda ve arama kutusunda pencereyi kapatmaz', async () => {
  world(); const dlg = el('dialog', {}); dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; dlg.onclose?.(); }; body.append(dlg); focus.installDialogKeys(dlg);
  const order = [];
  const D = createDialogs(el, () => dlg);
  const p = D.openDlg((f, resolve, close) => {
    const inp = el('input', { type: 'text' }); inp.blur = () => order.push('change');
    f.append(inp, el('input', { type: 'search' }), el('table', {}, el('input', { type: 'text' })), el('div', { class: 'actions' }, el('button', { class: 'btn' }, 'Vazgeç'), el('button', { class: 'btn primary', onclick: () => { order.push('ok'); resolve(inp.value); close(); } }, 'Tamam')));
  });
  const [a, s, c] = dlg.querySelectorAll('input'); a.value = '42';
  assert.ok(s.key('Enter').defaultPrevented && c.key('Enter').defaultPrevented); assert.ok(dlg.open);
  a.key('Enter'); assert.equal(await p, '42'); assert.deepEqual(order, ['change', 'ok']);
});

test('Alt açık menüyü kapatır, harfleri açmaz', () => {
  const w = world(); w.bar.focus(); press('Enter'); assert.ok(menuOpen());
  assert.ok(alt().defaultPrevented); assert.ok(!menuOpen() && !w.tips.active); assert.equal(document.activeElement, w.canvas);
  w.bar.focus(); press('Enter'); press('Alt', { altKey: true }); press('a', { altKey: true }); press('Alt', {}, 'keyup'); assert.ok(!w.tips.active, 'Alt+harf dokunuş değildir');
});

test('bağlamsal alanlar da harf alır: harf kutuya gider, sonraki tuşlar kutuya yazılır', () => {
  const inp = el('input', { 'data-key': 'h', 'aria-label': 'Yükseklik' }), ro = el('input', { 'data-key': 'x', disabled: true });
  const w = world({ fields: () => [{ id: 'g', label: 'Yazı', rows: [{ label: 'Yükseklik', node: inp }, { label: 'X', node: ro }] }] });
  w.ribbon.setContext(['ctx-text'], { auto: ['ctx-text'] }); assert.equal(w.ribbon.active, 'ctx-text');
  assert.deepEqual(w.ribbon.fields(), [inp], 'salt okunur alan atlanır');
  alt(); press(tipsKey(w, (b) => b.getAttribute('data-tab') === 'ctx-text'));
  assert.ok(inp.getAttribute('data-keytip')); assert.ok(inp.parentNode.querySelector('.vc-keytip'));
  for (const k of inp.getAttribute('data-keytip')) press(k);
  assert.equal(document.activeElement, inp); assert.ok(!w.tips.active); assert.equal(inp.parentNode.querySelector('.vc-keytip'), null);
  assert.ok(!press('5').defaultPrevented);
});

test('harfler görünürken şerit yeniden çizilirse tuş yeni düğmelerde çalışır', () => {
  const w = world(); alt(); press(tipsKey(w, (b) => b.getAttribute('data-tab') === 'home')); w.ribbon.paint();
  const k = [...w.ribbon.controls()].length; assert.ok(k); press('Shift');
  press('9'); // eşleşmeyen tuş: harfler yeniden kurulur
  for (const c of tipsKey(w, (b) => b.getAttribute('data-tip-cmd') === 'LINE')) press(c);
  assert.deepEqual(w.log, ['LINE']);
});

test('palette Esc: odak çizime; yarım yazılmış alana, süren komuta ve fareyle tıklanan düğmeye dokunmaz', () => {
  const w = world(), inp = el('input', {}), b = el('button', {}); let busy = false;
  body.append(el('section', { class: 'dock-stack' }, inp, b));
  focus.installPaletteEscape({ busy: () => busy, leave: () => w.canvas.focus() });
  const go = (x) => { x.focus(); x.fire('focusin'); };
  go(inp); assert.ok(press('Escape').defaultPrevented); assert.equal(document.activeElement, w.canvas);
  go(inp); inp.value = '5'; press('Escape'); assert.equal(document.activeElement, inp, 'yazılan uygulanmaz');
  go(inp); busy = true; press('Escape'); assert.equal(document.activeElement, inp); busy = false;
  press('Tab'); go(b); press('Escape'); assert.equal(document.activeElement, w.canvas);
  b.fire('pointerdown'); go(b); press('Escape'); assert.equal(document.activeElement, b);
});

test('aç / kapa düğmeleri: aria-pressed sınıfı izler; menü açan düğme atlanır', () => {
  world(); const a = el('button', { class: 'toggle on' }), m = el('button', { class: 'toggle', 'aria-haspopup': 'menu' }), r = el('div', {}, a, m); body.append(r);
  const paint = focus.installPressed(r, '.toggle', 'on'); assert.equal(a.getAttribute('aria-pressed'), 'true'); a.classList.remove('on'); paint();
  assert.equal(a.getAttribute('aria-pressed'), 'false'); assert.equal(m.getAttribute('aria-pressed'), null);
});

test('pencere: kutunun kendi Enter işleyicisi pencereyi kapattıysa birincil düğmeye ikinci kez basılmaz', () => {
  world(); let n = 0; const dlg = el('dialog', {}); dlg.open = true; focus.installDialogKeys(dlg); body.append(dlg);
  const ok = () => { n++; dlg.open = false; }, inp = el('input', { onkeydown: ok }); dlg.append(inp, el('div', { class: 'actions' }, el('button', { class: 'btn primary', onclick: ok })));
  inp.key('Enter'); assert.equal(n, 1);
});

test('çalışma alanı menü çubuğu ve sol araç çubuğunun görünürlüğünü saklar; eski kayıt dokunmaz', () => {
  const S = W.normalizeStore(null, { defaultName: 'Varsayılan' }), w = W.saveAs(S, 'Sade', W.makeData(defaultLayout(), {}, null, { menubar: false, toolbar: 0 }));
  const back = W.normalizeStore(JSON.parse(JSON.stringify(S)), { defaultName: 'Varsayılan' });
  assert.deepEqual(W.switchTo(back, w.id, () => null, {}).bars, { menubar: false, toolbar: true });
  assert.equal(W.makeData(defaultLayout(), {}).bars, undefined); assert.deepEqual(W.factoryData().bars, { menubar: true, toolbar: true });
  const P = W.parseProfile(W.exportProfile(S, w.data)); assert.equal(P.live.bars.menubar, false);
});

test('çalışma alanı şeridi saklar: durum, sekme, gizli sekme ve paneller; eski kayıt şeride dokunmaz; bozuk değer elenir', () => {
  const pan = `home/${RIBBON[0].panels[0].id}`, S = W.normalizeStore(null, { defaultName: 'Varsayılan' });
  const mine = { rib: 'panels', last: 'panels', tab: 'elec', hiddenTabs: ['insert', 'yok'], hiddenPanels: [pan, 'yok/yok'], toolbar: false };
  const w = W.saveAs(S, 'Elektrik', W.makeData(defaultLayout(), { hidden: [] }, mine));
  const back = W.normalizeStore(JSON.parse(JSON.stringify(S)), { defaultName: 'Varsayılan' });
  assert.deepEqual(W.switchTo(back, w.id, () => null, {}).ribbon, { rib: 'panels', last: 'panels', tab: 'elec', hiddenTabs: ['insert'], hiddenPanels: [pan] });
  assert.equal(W.makeData(defaultLayout(), { hidden: [] }).ribbon, undefined);
  assert.deepEqual(W.factoryData({ height: 900 }).ribbon.hiddenTabs, []); assert.equal(W.factoryData({ height: 500 }).ribbon.rib, 'tabs');
  assert.deepEqual(ribbonPrefs({ hiddenTabs: RIBBON.map((x) => x.id) }).hiddenTabs, [], 'bütün sekmeler gizlenemez');
  assert.equal(ribbonPrefs({ tab: 'insert', hiddenTabs: ['insert'] }).tab, 'home'); assert.ok(RIB_STATES.includes(ribbonPrefs({ rib: 7 }).rib));
  const r = world(); r.ribbon.restore({ rib: 'panels', tab: 'elec', hiddenTabs: ['insert'], hiddenPanels: [] });
  assert.equal(r.ribbon.active, 'elec'); assert.equal(r.ribbon.state, 'panels'); assert.equal(r.ribbon.root.querySelector('[data-tab="insert"]'), null);
  assert.equal(r.ribbon.snapshot().tab, 'elec'); assert.equal(r.state.toolbar, true, 'araç çubuğu tercihi değişmez');
});

test('kullanıcının Alt+harf kısayolu olayı durdursa da Alt bırakılınca harfler açılmaz', () => {
  const w = world(); let ran = 0;
  win.ls.keydown.splice((base.win.keydown || []).length, 0, (e) => { if (e.altKey && e.key === 'd') { ran++; e.preventDefault(); e.stopImmediatePropagation(); } }); // src/ext/palettes.js, menüden önce kurulur
  press('Alt', { altKey: true }); press('d', { altKey: true }); press('Alt', {}, 'keyup');
  assert.equal(ran, 1); assert.ok(!w.tips.active && !menuOpen()); alt(); assert.ok(w.tips.active, 'sonraki dokunuş çalışır');
});

test('palet olarak yerleşik komut satırı: Alt+harf menüyü açar; F6 bütün bölgeleri dolaşır', () => {
  const w = world(), inp = el('input', { id: 'cmdInput' }), pal = el('input', {});
  body.append(el('section', { class: 'dock-stack' }, el('div', { class: 'dock-body' }, el('form', { id: 'cmdForm' }, inp))), el('section', { class: 'dock-stack' }, el('div', { class: 'dock-body' }, pal)),
    el('footer', { class: 'bottom' }, el('div', { class: 'status' }, el('button', { id: 'durum', tabindex: '0' }))));
  const seen = []; w.canvas.focus();
  for (let i = 0; i < 5; i++) seen.push(focus.moveRegion(w.canvas, 1));
  assert.deepEqual(seen.slice(0, 3).map((x) => x.id || x), ['cmdInput', pal, 'durum']); assert.ok(w.chrome.contains(seen[3])); assert.equal(seen[4], w.canvas);
  pal.focus(); press('Alt', { altKey: true }); press('d', { altKey: true }); assert.ok(!menuOpen(), 'paletin kendi Alt+harf tuşu'); press('Alt', {}, 'keyup');
  inp.focus(); press('Alt', { altKey: true }); press('d', { altKey: true }); assert.ok(menuOpen());
});

test('gezinme tuşları: menü açıkken ya da klavyeyle gelinen düğmede arayüzündür (dinamik giriş araya girmez)', () => {
  const w = world(), b = new El('button'); body.append(b);
  const go = (x) => { x.focus(); x.fire('focusin'); };
  go(w.canvas); assert.ok(!focus.uiHasKeys());
  showMenu(0, 0, [{ label: 'X', run() {} }]); assert.ok(focus.uiHasKeys()); closeMenus();
  press('Tab'); go(b); assert.ok(focus.uiHasKeys()); b.fire('pointerdown'); go(b); assert.ok(!focus.uiHasKeys());
});

test('menüde harfle arama işletim sistemi dilinden ve aksandan bağımsızdır', () => {
  world(); showMenu(0, 0, [{ label: 'Aç', run() {} }, { label: 'İçe aktar', run() {} }, { label: 'Işık', run() {} }, { label: 'Şerit', run() {} }], { focus: true });
  press('i'); assert.equal(document.activeElement.textContent, 'İçe aktar'); press('ı'); assert.equal(document.activeElement.textContent, 'Işık'); press('s'); assert.equal(document.activeElement.textContent, 'Şerit'); closeMenus();
});

test('pencere: yalnız "Kapat" olan hesap penceresinde ve tabloda Enter değeri uygular, pencere açık kalır', () => {
  world(); const log = [], dlg = el('dialog', {}); dlg.open = true; body.append(dlg); focus.installDialogKeys(dlg);
  const field = (n) => { const x = el('input', { 'aria-label': n }); x.blur = () => { log.push(n); document.activeElement = body; }; return x; };
  const a = field('a'), b = field('b'), cell = field('hücre'), pick = el('input', { type: 'file' });
  const inner = el('div', { class: 'actions' }, el('button', { class: 'btn primary', onclick: () => log.push('iç düğme') }, 'Ekle')), last = el('div', { class: 'actions' }, el('button', { class: 'btn primary', onclick: () => log.push('kapandı') }, 'Kapat'));
  dlg.append(a, b, pick, el('table', {}, cell), inner, last);
  for (const x of [a, cell]) { x.focus(); assert.ok(x.key('Enter').defaultPrevented); assert.equal(document.activeElement, x); }
  assert.deepEqual(log, ['a', 'hücre']);
  assert.ok(!pick.key('Enter').defaultPrevented, 'dosya seçme düğmesi Enter ile açılır');
  a.blur = () => { log.push('yeni'); a.replaceWith?.(b); a.remove(); }; const c = field('c'); dlg.children.unshift(c); c.parentNode = dlg; a.focus(); a.key('Enter');
  assert.equal(document.activeElement, b, 'yeniden çizilince aynı sıradaki kutu');
  last.replaceChildren(el('button', { class: 'btn' }, 'Kapat')); log.length = 0; b.key('Enter'); assert.deepEqual(log, ['b'], 'içteki birincil düğmeye basılmaz');
});

test('palette Esc: Enter ile uygulanan değerden ve listeden seçimden sonra da odak çizime döner', () => {
  const w = world(), inp = el('input', {}), sel = el('select', {}); body.append(el('section', { class: 'dock-stack' }, inp, sel));
  focus.installPaletteEscape({ busy: () => false, leave: () => w.canvas.focus() });
  for (const x of [inp, sel]) {
    x.focus(); x.fire('focusin'); x.value = '7'; press('Escape'); assert.equal(document.activeElement, x, 'uygulanmamış değer');
    x.fire('change'); press('Escape'); assert.equal(document.activeElement, w.canvas);
  }
});

test('Alt+PrtSc (yalnız keyup gelir) harfleri açmaz, açık menüyü kapatmaz', () => {
  const w = world(); press('Alt', { altKey: true }); press('PrintScreen', { altKey: true }, 'keyup'); press('Alt', {}, 'keyup'); assert.ok(!w.tips.active);
  w.bar.focus(); press('Enter'); press('Alt', { altKey: true }); press('PrintScreen', { altKey: true }, 'keyup'); press('Alt', {}, 'keyup'); assert.ok(menuOpen()); closeMenus();
});

test('pencere: birincil düğme değeri reddederse odak yazılan kutuda kalır', () => {
  world(); const dlg = el('dialog', {}); dlg.open = true; body.append(dlg); focus.installDialogKeys(dlg);
  const inp = el('input', {}); let n = 0; inp.blur = () => { document.activeElement = body; };
  dlg.append(inp, el('div', { class: 'actions' }, el('button', { class: 'btn primary', onclick: () => n++ }, 'Tamam')));
  inp.focus(); inp.key('Enter'); assert.equal(n, 1); assert.equal(document.activeElement, inp);
});

test('üst çubuk menüsünde klavyeyle seçilen öğeden sonra odak düğmededir; fareyle seçimde değişmez', () => {
  const w = world(), btn = el('button', {}, 'Dışa aktar'), row = el('button', {}, 'PNG'), top = el('div', { class: 'topbar' }, el('div', { class: 'menu' }, btn, el('div', { class: 'menu-list' }, row)));
  body.append(top); focus.installTopMenus(top); btn.focus(); press('ArrowDown'); assert.equal(document.activeElement, row);
  row.fire('click', { detail: 0 }); assert.equal(document.activeElement, btn);
  w.canvas.focus(); row.fire('click', { detail: 1 }); assert.equal(document.activeElement, w.canvas);
});

test('fareyle kapatılan pencereden sonra imleç odaktaki yazı alanına döner (komut satırına yazılan kaybolmaz)', () => {
  const calls = [], alan = (type, start) => ({ matches: (q) => /input/.test(q) && type !== 'button', selectionStart: start, selectionEnd: start, setSelectionRange: (...a) => calls.push(a) });
  const old = document.activeElement;
  try {
    document.activeElement = alan('text', 2);
    assert.ok(base.doc.close?.length, 'belge "close" olayını dinler');
    for (const f of base.doc.close) f({ type: 'close' });
    assert.deepEqual(calls, [[2, 2, 'none']]);
  } finally { document.activeElement = old; }
  assert.equal(focus.restoreCaret(alan('number', null)), false); // seçimi olmayan alan hata vermez
  assert.equal(focus.restoreCaret(alan('button', 0)), false);
  assert.equal(focus.restoreCaret(null), false);
  assert.equal(calls.length, 1);
});

test('bağlamsal şerit yenilenince odak: aynı düğmede kalır; sekme kalkınca etkin sekmeye geçer', () => {
  const w = world({ fields: () => [{ id: 'g', label: 'Yazı', rows: [{ label: 'Yükseklik', node: el('input', { 'data-key': 'h' }) }] }] });
  w.ribbon.setContext(['ctx-text'], { auto: ['ctx-text'] });
  const b = w.ribbon.controls()[2], cmd = b.getAttribute('data-tip-cmd'); b.focus();
  w.ribbon.setContext(['ctx-text'], { refresh: true });
  assert.notEqual(document.activeElement, b); assert.ok(document.activeElement.isConnected); assert.equal(document.activeElement.getAttribute('data-tip-cmd'), cmd);
  w.ribbon.setContext([]); assert.equal(document.activeElement.getAttribute('data-tab'), 'home');
});

test('geçici açılan şeritte kutuya yazılan değer çizime tıklayınca ve pencere daralınca uygulanır', () => {
  for (const [rib, leave] of [['tabs', (w) => w.canvas.fire('pointerdown')], ['full', (w) => w.ribbon.setCompact(true)]]) {
    const got = [], inp = el('input', { 'data-key': 'h' }); inp.blur = () => { assert.ok(inp.isConnected); got.push(inp.value); document.activeElement = body; };
    const w = world({ rib: { rib, last: rib }, fields: () => [{ id: 'g', label: 'Yazı', rows: [{ label: 'Yükseklik', node: inp }] }] });
    w.ribbon.setContext(['ctx-text']); w.ribbon.root.querySelector('[data-tab="ctx-text"]').click();
    inp.focus(); inp.value = '3,5'; leave(w); assert.deepEqual(got, ['3,5'], rib); assert.ok(!inp.isConnected);
  }
});

test('basılı kalan Enter: menünün ilk öğesini ve pencerenin Tamam düğmesini çalıştırmaz', () => {
  const w = world(); w.bar.focus(); press('Enter'); press('Enter', { repeat: true }); assert.ok(menuOpen()); assert.deepEqual(w.log, []); press('Enter'); assert.deepEqual(w.log, ['OPEN']);
  let n = 0; const dlg = el('dialog', {}), inp = el('input', {}); dlg.open = true; focus.installDialogKeys(dlg); body.append(dlg);
  dlg.append(inp, el('div', { class: 'actions' }, el('button', { class: 'btn primary', onclick: () => n++ }, 'Tamam')));
  assert.ok(inp.key('Enter', { repeat: true }).defaultPrevented); assert.equal(n, 0); inp.key('Enter'); assert.equal(n, 1);
});

test('macOS: metin kutusunda ⌥M µ yazar, çizimde harfleri açar', () => {
  const w = world({ desktop: false }), inp = el('input', {}); body.append(inp); inp.focus();
  assert.ok(!press('µ', { altKey: true, code: 'KeyM' }).defaultPrevented); assert.ok(!w.tips.active);
  assert.ok(press('m', { altKey: true }).defaultPrevented); assert.ok(w.tips.active);
});

test('Enter komuta gidince odaktaki (fareyle tıklanmış) düğme ayrıca basılmaz', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const own = src.indexOf('ownsActivation(document.activeElement)) return;'), at = src.indexOf("if (e.key === 'Enter') { e.preventDefault(); editor.enter(); return; }");
  assert.ok(own > 0 && at > own, 'klavyeyle gelinen düğme önce ayrılır, sonra tuşun olağan tıklaması engellenir');
});

test('menü açıkken Backspace ve Delete çizime geçmez (seçili nesneler silinmez); kutuda yazarken menü kapanır', () => {
  const w = world(), items = [{ label: 'A', run() {} }];
  for (const focused of [true, false]) for (const k of ['Backspace', 'Delete']) {
    w.canvas.focus(); showMenu(0, 0, items, { focus: focused }); assert.ok(press(k).stopped, k); assert.ok(menuOpen()); closeMenus();
  }
  const inp = el('input', {}); body.append(inp); inp.focus(); showMenu(0, 0, items, { focus: false });
  const e = press('Backspace'); assert.ok(!e.stopped && !e.defaultPrevented); assert.ok(!menuOpen());
});

test('sağdan sola yazım: açık menüde sol ok sonraki, sağ ok önceki menüye geçer (kapalı çubuktaki gibi)', () => {
  const w = world(); document.documentElement.dir = 'rtl';
  try {
    w.bar.focus(); press('ArrowLeft'); assert.equal(document.activeElement.getAttribute('data-menu'), 'edit');
    press('ArrowRight'); assert.equal(document.activeElement.getAttribute('data-menu'), 'file');
    press('Enter'); press('ArrowLeft'); assert.equal(w.bar.openId, 'edit'); press('ArrowRight'); assert.equal(w.bar.openId, 'file');
  } finally { delete document.documentElement.dir; closeMenus(); }
});

test('#dlg dışındaki pencerede (güncelleme, bakım faktörü) Enter ve Delete çizime gitmez', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const guard = src.indexOf("if (document.querySelector('dialog[open]')) return;"), del = src.indexOf("if (e.key === 'Delete' || e.key === 'Backspace')"), enter = src.indexOf("if (e.key === 'Enter') { e.preventDefault(); editor.enter(); return; }");
  assert.ok(guard > 0 && del > guard && enter > guard);
});

test('açık menünün başlığına ikinci tık menüyü kapatır, üçüncüsü açar (gerçek olay sırası: menü önce belge yakalamasında kapanır)', async () => {
  win.ls.pointerdown = [];
  const w = world(), [file, edit] = w.bar.root.querySelectorAll('.vc-mb');
  const click = async (b) => {
    const e = { type: 'pointerdown', target: b, preventDefault() {}, stopPropagation() {} };
    for (const f of [...win.ls.pointerdown, ...(document.ls.pointerdown || []), ...(b.ls.pointerdown || [])]) f(e);
    b.fire('click', { detail: 1 }); await new Promise((r) => setTimeout(r, 2)); // menü dinleyicileri sonraki görevde bağlanır
  };
  await click(file); assert.equal(w.bar.openId, 'file');
  await click(file); assert.equal(w.bar.openId, null); assert.ok(!menuOpen());
  await click(file); assert.equal(w.bar.openId, 'file');
  await click(edit); assert.equal(w.bar.openId, 'edit', 'başka başlık kendi menüsünü açar');
  closeMenus();
});

test('uygulama menüsünde başlığa ya da boşluğa basmak odağı arama kutusundan almaz (Delete çizime gitmez, Esc kapatır)', async () => {
  const { createAppMenu } = await import('../src/ui/menu/appmenu.js');
  world(); const a = new El('div'); body.append(a);
  const m = createAppMenu({ anchor: a, model, run() {}, search: () => [], recent: () => [], openRecent() {}, toCanvas() {} });
  m.open(); const q = m.box.querySelector('input');
  assert.ok(m.box.querySelector('.vc-am-h').fire('mousedown').defaultPrevented); assert.ok(m.box.fire('mousedown').defaultPrevented);
  assert.ok(!q.fire('mousedown').defaultPrevented, 'kutuda imleç konur'); m.close();
});

test('güncelleme penceresi açıkken Ctrl+X / Ctrl+C / Ctrl+V çizime gitmez (seçili nesneler kesilmez)', async () => {
  const { setHost } = await import('../src/ext-api.js'), clip = await import('../src/ext/clipboard.js');
  world(); const ran = [], old = win.getSelection; win.getSelection = () => null;
  setHost({ editor: { run: (c) => ran.push(c), app: {} }, app: {}, renderer: {} });
  const ev = () => ({ defaultPrevented: false, preventDefault() {}, clipboardData: { getData: () => 'VOLTCAD', setData() {} } });
  const dlg = el('dialog', { id: 'appUpdate', open: true }), b = el('button', {}, 'Denetle'); dlg.append(b); body.append(dlg); b.focus();
  clip.onCopyEvent(ev(), 'cutclip'); clip.onCopyEvent(ev(), 'copyclip'); clip.onPasteEvent(ev()); assert.deepEqual(ran, []);
  dlg.remove(); document.activeElement = body; clip.onCopyEvent(ev(), 'cutclip'); assert.deepEqual(ran, ['cutclip'], 'pencere kapanınca çalışır');
  win.getSelection = old;
});

test('çalışma alanı deposu doluyken sona taşınmış yerleşik alanın düzeni, sırası ve gizliliği korunur', () => {
  const S = W.normalizeStore(null), d = W.makeData(defaultLayout(), { hidden: ['osnap'] });
  for (let i = 0; S.items.length < W.MAX_ITEMS; i++) W.saveAs(S, 'n' + i, d);
  Object.assign(W.byId(S, W.DEFAULT_ID), { data: d, hidden: true }); S.items.push(S.items.shift());
  const N = W.normalizeStore(JSON.parse(JSON.stringify(S)));
  assert.deepEqual(N, S); assert.deepEqual(W.byId(W.parseProfile(W.exportProfile(S, d)).store, W.DEFAULT_ID).data, d);
});
