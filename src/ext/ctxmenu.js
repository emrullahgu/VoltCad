// Ü1.9 — Tuval bağlam menüleri (AutoCAD SHORTCUTMENU) ve Seçenekler › Sağ tık özelleştirme.
// Saf mantık: src/cmdline/ctxmenu.js. Ayrıntı: docs/features/context-menus.md.
//
// Editor.rightClick (Ü1.1) SHORTCUTMENU'ye göre Enter ya da app.canvasMenu(e, st) çağırır; bu dosya app.canvasMenu'yü
// kurar: boşta varsayılan menü, seçimde düzenleme menüsü, komut içinde istem seçenekleri + Enter/İptal.
// showMenu() alt menülü, klavyeyle gezilebilen genel menüdür; durum çubuğu (src/ext/statusbar.js) da kullanır.
import { registerCommand, registerAction, registerInit, getHost, registry } from '../ext-api.js';
import { runButton } from '../cmdundo.js';
import { resolveCommand, isKnownCommand, COMMANDS } from '../editor.js';
import { SYSVARS } from '../sysvars.js';
import { t } from '../i18n.js';
import { SHORTCUTMENU_DEFAULT, SHORTCUTMENUDURATION_DEFAULT } from '../cmdkeys.js';
import { menuMode, buildCanvasMenu, rmbFromBits, bitsFromRmb, commandDisplayName } from '../cmdline/ctxmenu.js';
import { parsePromptOptions } from '../touch/palette.js';
import { isAllowedInReview } from '../review/mode.js';
import { keyboardOpener, noCtrl } from '../ui/focus.js';
import { showHints } from '../ui/menu/keytips.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

// ---------------- Kayıtlar (DOM'suz) ----------------

// ---------------- Genel menü (DOM) ----------------
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
let stack = []; // açık menüler: [{el, items}] — 0 kök, sonrakiler alt menüler
let onAct = null;
let onClose = null; // menü kapanınca (menü çubuğu düğmesinin vurgusu; Ü5.4)
let passKeys = false; // tuval menüsü: odaksız menüde Enter/Boşluk menüyü kapatıp çizime geçer
let listeners = null;
let opener = null; // klavyeyle açan düğme: Esc ve Tab odağı ona verir
let tips = false, hints = null; // tuş ipuçlarıyla açıldı (src/ui/menu/keytips.js)

function injectStyle() {
  if (document.getElementById('vc-cm-css')) return;
  const css = `
.vc-cm { position: fixed; z-index: 80; min-width: 210px; max-width: 360px; max-height: calc(100vh - 8px); overflow-y: auto; background: var(--bg2, #1b1f26); color: var(--fg, #e6e6e6);
  border: 1px solid var(--line, #333); border-radius: var(--radius, 6px); padding: 4px; box-shadow: 0 10px 30px rgba(0,0,0,.45); font-size: 13px; user-select: none; }
.vc-cm button { display: flex; align-items: center; width: 100%; gap: 14px; padding: 4px 10px; background: none; border: 0; border-radius: 4px; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.vc-cm button .l { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vc-cm button kbd { color: var(--muted, #999); font: 11px var(--font-mono, monospace); }
.vc-cm button .ck { width: 14px; flex: none; text-align: center; }
.vc-cm button.sub::after { content: '▸'; color: var(--muted, #999); }
.vc-cm button:hover:not([disabled]), .vc-cm button:focus-visible, .vc-cm button.open { background: var(--bg3, #2a2f38); outline: none; }
.vc-cm button[disabled] { opacity: .42; cursor: default; }
.vc-cm button.b .l { font-weight: 700; }
.vc-cm .sep { height: 1px; background: var(--line, #333); margin: 4px 2px; }
.vc-cm .ttl { padding: 3px 10px 5px; color: var(--muted, #999); font-size: 11px; }
`;
  document.head.append(el('style', { id: 'vc-cm-css' }, css));
}

/** Açık menüleri kapatır */
export function closeMenus() {
  opener = null; tips = false; hints = null;
  for (const m of stack) m.el.remove();
  stack = [];
  if (listeners) {
    document.removeEventListener('pointerdown', listeners.down, true);
    window.removeEventListener('keydown', listeners.key, true);
    window.removeEventListener('resize', listeners.close);
    window.removeEventListener('blur', listeners.close);
    document.removeEventListener('wheel', listeners.wheel, true);
    listeners = null;
  }
  const fn = onClose; onClose = null; fn?.();
}
export const menuOpen = () => stack.length > 0;

function place(menu, x, y, anchor) {
  const r = menu.getBoundingClientRect(), W = innerWidth, Hh = innerHeight;
  let left = x, top = y;
  if (anchor) { // alt menü: öğenin sağına; sığmazsa soluna
    left = anchor.right - 2; top = anchor.top - 5;
    if (left + r.width > W - 4) left = Math.max(4, anchor.left - r.width + 2);
  } else if (left + r.width > W - 4) left = Math.max(4, x - r.width);
  if (top + r.height > Hh - 4) top = Math.max(4, Hh - r.height - 4);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function openLevel(level, items, x, y, anchor, title) {
  while (stack.length > level) stack.pop().el.remove();
  const menu = el('div', { class: 'vc-cm', role: 'menu', 'aria-label': title || null });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  if (title) menu.append(el('div', { class: 'ttl' }, title));
  for (const it of items) {
    if (it === '-') { menu.append(el('div', { class: 'sep', role: 'separator' })); continue; }
    const sub = !!it.items;
    const b = el('button', {
      type: 'button', role: it.checked != null ? 'menuitemcheckbox' : 'menuitem', class: [sub ? 'sub' : '', it.bold ? 'b' : ''].join(' ').trim() || null,
      disabled: !!it.disabled, 'aria-haspopup': sub ? 'menu' : null, 'aria-expanded': sub ? 'false' : null, 'aria-checked': it.checked != null ? String(!!it.checked) : null, 'data-id': it.id || null,
      title: it.title || null,
    }, it.checked != null ? el('span', { class: 'ck', 'aria-hidden': 'true' }, it.checked ? '✓' : '') : null, el('span', { class: 'l' }, it.label), it.kbd ? el('kbd', {}, it.kbd) : null);
    b._item = it;
    b.addEventListener('pointerenter', () => { if (sub && !it.disabled) openSub(level, b); else closeFrom(level + 1); });
    if (it.hover) for (const ev of ['pointerenter', 'focus']) b.addEventListener(ev, () => it.hover()); // seçim döngüsü listesi (Ü3.1)
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); activate(level, b); });
    menu.append(b);
  }
  document.body.append(menu);
  stack.push({ el: menu, items });
  retip(); // ölçüden önce: ipucu payı genişliği değiştirir
  place(menu, x, y, anchor);
  return menu;
}
/** İpuçları yalnız en üstteki (son açılan) menüde görünür */
function retip() {
  hints?.clear(); hints = null;
  if (tips && stack.length) hints = showHints([...stack.at(-1).el.querySelectorAll('button:not([disabled])')]);
}
/** Menüyü kapatıp odağı geri verir. toBar: menü çubuğu düğmesine de dönülür (Esc); yoksa çubuktan çizime geçilir */
function leaveMenu(toBar) {
  const b = opener;
  closeMenus();
  if (b?.isConnected && (toBar || !b.closest('.vc-chrome'))) b.focus(); else if (b || toBar) getHost()?.editor?.canvas?.focus?.();
}
/** İşletim sistemi dilinden bağımsız büyük harf; aksanlar sayılmaz (i, ı → I; ş → S) */
const foldKey = (s) => s.toUpperCase().normalize('NFD').replace(/\p{M}/gu, '');
const unmark = (m) => m?.el.querySelectorAll('button.open').forEach((b) => { b.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); });
function closeFrom(level) { const n = stack.length; while (stack.length > level) stack.pop().el.remove(); unmark(stack.at(-1)); if (tips && n !== stack.length) retip(); }
function openSub(level, b) {
  if (stack[level + 1]?.owner === b) return stack[level + 1].el;
  unmark(stack[level]);
  b.classList.add('open'); b.setAttribute('aria-expanded', 'true');
  const m = openLevel(level + 1, b._item.items, 0, 0, b.getBoundingClientRect());
  stack[level + 1].owner = b;
  return m;
}
function activate(level, b) {
  const it = b._item;
  if (!it || it.disabled) return;
  if (it.items) { const m = openSub(level, b); m.querySelector('button:not([disabled])')?.focus(); return; }
  if (it.keep) { // onay kutulu öğe menüyü kapatmaz (AutoCAD durum çubuğu özelleştirme listesi)
    const r = it.run?.();
    it.checked = typeof r === 'boolean' ? r : !it.checked;
    b.setAttribute('aria-checked', String(!!it.checked));
    const ck = b.querySelector('.ck'); if (ck) ck.textContent = it.checked ? '✓' : '';
    return;
  }
  const fn = onAct;
  leaveMenu(false); // odak işten önce döner: açılan pencere kapanınca da doğru yere gelir
  if (it.run) it.run(); else fn?.(it.act, it);
}

function onKey(e) {
  if (!stack.length) return;
  const level = Math.max(0, stack.findIndex((m) => m.el.contains(document.activeElement)));
  const top = stack[level].el;
  const btns = [...top.querySelectorAll('button:not([disabled])')];
  const i = btns.indexOf(document.activeElement);
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  switch (e.key) {
    case 'Escape': stop(); if (level > 0) { const owner = stack[level].owner; closeFrom(level); owner?.focus(); } else leaveMenu(true); return;
    case 'ArrowDown': stop(); (btns[(i + 1) % btns.length] || btns[0])?.focus(); return;
    case 'ArrowUp': stop(); (btns[(i - 1 + btns.length) % btns.length] || btns.at(-1))?.focus(); return;
    case 'ArrowRight': stop(); if (i >= 0 && btns[i]._item.items) activate(level, btns[i]); return;
    case 'ArrowLeft': stop(); if (level > 0) { const owner = stack[level].owner; closeFrom(level); owner?.focus(); } return;
    case 'Enter': case ' ':
      // öğe odakta değilken (menü odaksız açılır) tuş yutulmaz: menü kapanır, tuş çizime gider (AutoCAD: sağ tık sonrası
      // Boşluk/Enter komutu sürdürür ya da son komutu tekrarlar). Diğer menülerde yalnız kapanır.
      if (i < 0) { const pass = passKeys && level === 0; closeMenus(); if (!pass) stop(); return; }
      stop(); if (!e.repeat) activate(level, btns[i]); return; // menüyü açan Enter basılı kalınca ilk öğe çalışmasın
    case 'Home': case 'End': if (i < 0) return; stop(); (e.key === 'Home' ? btns[0] : btns.at(-1)).focus(); return;
    case 'Tab': stop(); if (i >= 0) leaveMenu(true); return;
    case 'Backspace': case 'Delete': // menü açıkken seçili nesneler silinmez (main.js); kutuda yazarken menü kapanır, tuş kutunundur
      if (i < 0 && /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) { closeMenus(); return; }
      stop(); if (e.key === 'Backspace') hints?.back(); return;
    default:
      if (e.key.length !== 1 || !noCtrl(e)) return;
      if (hints) { stop(); if (e.repeat) return; const b = hints.pick(e.key, e.code); if (b) { b.focus(); activate(level, b); } return; }
      if (e.altKey) return;
      if (i < 0) { closeMenus(); return; } // yazmaya başlamak odaksız menüyü kapatır
      stop(); // odak menüdeyse harf, o harfle başlayan sonraki öğeye gider
      { const k = foldKey(e.key), n = btns.length; for (let d = 1; d <= n; d++) { const b = btns[(i + d) % n]; if (foldKey(String(b._item.label).trim()).startsWith(k)) { b.focus(); return; } } }
  }
}

/**
 * Menü gösterir. items: src/cmdline/ctxmenu.js öğe biçimi; öğede run() varsa o, yoksa opts.onAct(act, item) çağrılır.
 * @param {number} x @param {number} y istemci koordinatları
 * @param {Array} items
 * @param {{onAct?: Function, title?: string, focus?: boolean, above?: boolean, onClose?: Function}} [opts]  above: menü (x, y)'nin üstüne açılır
 */
export function showMenu(x, y, items, opts = {}) {
  if (!HAS_DOM || !items?.length) return false;
  injectStyle();
  const by = opts.focus === false ? null : keyboardOpener(), focus = opts.focus ?? !!by;
  const tipped = focus && !!document.querySelector('.vc-tips');
  closeMenus();
  opener = focus ? by : null; tips = tipped;
  onAct = opts.onAct || null;
  onClose = opts.onClose || null;
  passKeys = !!opts.passKeys;
  const m = openLevel(0, items, x, y, null, opts.title);
  if (opts.above) m.style.top = `${Math.max(4, Math.round(y - m.getBoundingClientRect().height))}px`; // durum çubuğu: düğmenin üstüne
  if (focus) m.querySelector('button:not([disabled])')?.focus();
  listeners = {
    down: (e) => {
      if (stack.some((s) => s.el.contains(e.target))) return;
      closeMenus();
      // AutoCAD: menüyü kapatan tık çizime ulaşmaz (yoksa komutta nokta alınır / boşta seçim başlar). Belge yakalama
      // dinleyicisi tuvalin pointerdown'undan önce çalışır.
      if (e.target?.closest?.('#canvasWrap')) { e.preventDefault(); e.stopPropagation(); }
    },
    key: onKey,
    close: () => closeMenus(),
    wheel: (e) => { if (!stack.some((s) => s.el.contains(e.target))) closeMenus(); }, // uzun menünün kendi içinde kaydırma kapatmaz
  };
  setTimeout(() => { if (!listeners) return; document.addEventListener('pointerdown', listeners.down, true); document.addEventListener('wheel', listeners.wheel, true); }, 0);
  window.addEventListener('keydown', listeners.key, true);
  window.addEventListener('resize', listeners.close);
  window.addEventListener('blur', listeners.close);
  return true;
}

// ---------------- Tuval menüsü ----------------
function hasCommand(cmd) {
  const n = resolveCommand(cmd);
  if (!isKnownCommand(n)) return false;
  if (HAS_DOM && document.body?.classList.contains('review-mode')) return isAllowedInReview(n); // salt okunur inceleme (src/ext/review.js)
  return true;
}
const cmdName = (id) => commandDisplayName(id, [COMMANDS, registry.commands]);
function readHistory() {
  try { const a = JSON.parse(localStorage.getItem('voltcad.history') || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
/** Menü bağlamı (saf menü kurucusunun girdisi) */
export function menuContext(H) {
  const ed = H.editor, doc = ed.doc;
  const ctx = {
    last: ed.lastCommand || null, history: readHistory(), has: hasCommand, cmdName, selCount: ed.sel?.size || 0,
    canUndo: !!doc?.undoStack?.length, undoLabel: doc?.undoStack?.at?.(-1)?.label || '', canRedo: !!doc?.redoStack?.length,
    options: [], pointPrompt: false,
  };
  if (ed.tool) {
    const structured = typeof ed.promptOptions === 'function' ? ed.promptOptions() : [];
    ctx.options = structured.length ? structured
      : parsePromptOptions(ed.tool.prompt || '', { defaultWords: [t('varsayılan')] }).options.map((o) => ({ label: o.label || o.key, short: o.key, key: o.key, kind: o.kind, isDefault: o.isDefault }));
    ctx.toolItems = ed.tool.menuItems?.() || [];
    ctx.pointPrompt = typeof ed.tool.onPoint === 'function' && !['keyword', 'int', 'string', 'selection'].includes(ed.tool.spec?.inputKind);
  }
  return ctx;
}

function submitText(text) {
  if (!HAS_DOM) { getHost()?.editor.input(text); return; }
  const inp = document.getElementById('cmdInput'), form = document.getElementById('cmdForm');
  if (inp && form?.requestSubmit) { inp.value = text; form.requestSubmit(); return; }
  getHost()?.editor.input(text);
}
function showTab(name) {
  const tab = document.querySelector(`.tab[data-tab="${name}"]`);
  tab?.click();
  document.getElementById('panel')?.classList.add('open');
}
/** Menü eylemini çalıştırır */
export function runAct(act, H = getHost()) {
  if (!act || !H) return;
  if (!HAS_DOM && (act.type === 'fill' || act.name === 'find' || act.name === 'properties')) return; // panel / komut satırı yok
  const ed = H.editor;
  switch (act.type) {
    case 'run': runButton(ed, act.cmd); break;
    case 'input': submitText(act.text); break;
    case 'keyword': ed.chooseKeyword?.(act.submit); break;
    case 'fill': { const inp = document.getElementById('cmdInput'); if (inp) { inp.value = act.text; inp.focus(); } return; }
    case 'macro': H.app.runCuiMacro?.(act.macro, act.label); break; // Ü5.5: CUI
    case 'enter': ed.enter(); break;
    case 'cancel': ed.cancel(); break;
    case 'tool': act.fn(); break;
    case 'ui':
      if (act.name === 'find') { showTab('find'); setTimeout(() => document.getElementById('findInput')?.focus(), 0); return; }
      if (act.name === 'properties') { showTab('props'); return; }
      if (act.name === 'deselect') { ed.sel.clear(); ed.selectionChanged(); break; }
      if (act.name.startsWith('draworder:')) { H.app.drawOrder?.(act.name.slice(10)); break; }
      break;
    default:
  }
  ed.r?.request?.();
  if (HAS_DOM && (document.activeElement === document.body || !document.activeElement)) ed.canvas?.focus?.();
}

/** app.canvasMenu: Editor.rightClick menü kararı verince çağırır. false: menü yok (Enter yapılır) */
function canvasMenu(e, st) {
  const H = getHost();
  if (!H || !HAS_DOM) return false;
  const mode = menuMode(st);
  const base = buildCanvasMenu(mode, menuContext(H)), items = H.app.customizeMenu?.(base, mode) ?? base; // Ü5.5: CUI
  if (!items.length) return false;
  const x = e?.clientX ?? innerWidth / 2, y = e?.clientY ?? innerHeight / 2;
  return showMenu(x + 2, y + 2, items, { onAct: (act) => runAct(act, H), passKeys: true });
}

// ---------------- Seçenekler › Kullanıcı tercihleri › Sağ tık özelleştirme ----------------
const RMB_KEY = 'voltcad.rmb'; // kısayol menüleri kapatılınca (SHORTCUTMENU=0) son bitler; yeniden açılınca geri gelir
const svCtx = (H) => ({ editor: H.editor, app: H.app, doc: H.editor.doc });
const getBits = () => SYSVARS.get('SHORTCUTMENU') ?? SHORTCUTMENU_DEFAULT;
export function rememberBits(b) { try { if (b) localStorage.setItem(RMB_KEY, String(b)); } catch { /* yok say */ } }
export function rememberedBits() { try { const n = parseInt(localStorage.getItem(RMB_KEY), 10); return n > 0 && n < 32 ? n : SHORTCUTMENU_DEFAULT || 11; } catch { return 11; } }

/** AutoCAD "Sağ Tık Özelleştirme" penceresi. back: kapanınca Seçenekler'e dön */
function openRmb(bits, back = false) {
  const H = getHost();
  if (!H) return;
  const { h } = H;
  const o = rmbFromBits(bits || rememberedBits());
  const dur = SYSVARS.get('SHORTCUTMENUDURATION') ?? SHORTCUTMENUDURATION_DEFAULT;
  H.openDlg((f, resolve, close) => {
    const radio = (name, on, label) => { const i = h('input', { type: 'radio', name, checked: !!on }); return [i, h('label', { style: 'display:block' }, i, ' ', label)]; };
    const timed = h('input', { type: 'checkbox', checked: o.timed });
    const ms = h('input', { type: 'number', min: '100', max: '10000', step: '50', value: String(dur), style: 'width:7em', title: 'SHORTCUTMENUDURATION' });
    const [dRep, dRepL] = radio('vc-rmb-d', !o.defaultMenu, t('Son komutu tekrarla'));
    const [dMenu, dMenuL] = radio('vc-rmb-d', o.defaultMenu, t('Kısayol menüsü'));
    const [eRep, eRepL] = radio('vc-rmb-e', !o.editMenu, t('Son komutu tekrarla'));
    const [eMenu, eMenuL] = radio('vc-rmb-e', o.editMenu, t('Kısayol menüsü'));
    const [cEnt, cEntL] = radio('vc-rmb-c', o.command === 'enter', t('Enter'));
    const [cAll, cAllL] = radio('vc-rmb-c', o.command === 'always', t('Kısayol menüsü: her zaman açık'));
    const [cOpt, cOptL] = radio('vc-rmb-c', o.command === 'options', t('Kısayol menüsü: komut seçenekleri varken açık'));
    const syncMs = () => { ms.disabled = !timed.checked; };
    timed.addEventListener('change', syncMs); syncMs();
    const done = () => { resolve(null); close(); if (back) setTimeout(() => H.app.openOptions?.('user'), 0); };
    f.append(
      h('h2', {}, t('Sağ tık özelleştirme')),
      h('label', { style: 'display:block' }, timed, ' ', t('Süreye bağlı sağ tıkı aç: hızlı tık Enter, uzun tık kısayol menüsü')),
      h('label', { style: 'display:block;margin:4px 0 8px 22px' }, t('Uzun tık süresi:'), ' ', ms, ' ', t('ms')),
      h('fieldset', {}, h('legend', {}, t('Varsayılan kip')), h('p', { class: 'muted' }, t('Hiçbir nesne seçili değilken sağ tık:')), dRepL, dMenuL),
      h('fieldset', {}, h('legend', {}, t('Düzenleme kipi')), h('p', { class: 'muted' }, t('Bir ya da daha çok nesne seçiliyken sağ tık:')), eRepL, eMenuL),
      h('fieldset', {}, h('legend', {}, t('Komut kipi')), h('p', { class: 'muted' }, t('Bir komut sürerken sağ tık:')), cEntL, cAllL, cOptL),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: done }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => {
          const next = bitsFromRmb({ enabled: true, timed: timed.checked, defaultMenu: dMenu.checked, editMenu: eMenu.checked, command: cAll.checked ? 'always' : cOpt.checked ? 'options' : 'enter' });
          try {
            if (timed.checked) SYSVARS.set('SHORTCUTMENUDURATION', ms.value, { ctx: svCtx(H), source: 'options' });
            SYSVARS.set('SHORTCUTMENU', next, { ctx: svCtx(H), source: 'options' });
          } catch (err) { H.toast(err.message, true); return; }
          rememberBits(next);
          resolve(next); close(); if (back) setTimeout(() => H.app.openOptions?.('user'), 0);
        } }, t('Uygula ve kapat'))),
    );
    void dRep; void eRep; void cEnt;
  });
}

registerInit((H) => {
  if (!HAS_DOM || !H?.app) return;
  H.app.canvasMenu = canvasMenu;
  H.app.showMenu = showMenu; // eklentiler için (ör. durum çubuğu)
  H.app.openRmbOptions = (back = false) => openRmb(getBits(), back === true); // back: OPTIONS'a dön (src/ext/options.js)
  // Ü1.9 öncesi SHORTCUTMENU yalnız 0 olabiliyordu (menü yoktu) ve tercih deposuna öyle yazıldı: bir kez AutoCAD
  // varsayılanına (11) taşınır. Kullanıcının sonradan seçtiği 0 korunur.
  try {
    if (!localStorage.getItem('voltcad.rmb.v1')) {
      localStorage.setItem('voltcad.rmb.v1', '1');
      if ((SYSVARS.get('SHORTCUTMENU') | 0) === 0) SYSVARS.set('SHORTCUTMENU', SHORTCUTMENU_DEFAULT, { ctx: svCtx(H), source: 'migrate' });
    }
  } catch { /* yok say */ }
});
