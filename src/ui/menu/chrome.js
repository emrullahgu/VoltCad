// Ü5.4 — Menü çubuğu ve şerit (DOM). Mantık model.js'te; komutlar ve sistem değişkenleri src/ext/menus.js.
// Erişilebilirlik: menü çubuğu WAI-ARIA APG "menubar" (ok tuşları, Home/End, Aşağı ok açar), şerit sekmeleri "tablist".
import { t } from '../../i18n.js';
import { cmdIcon } from './icons.js';
import { shownCommand } from '../../cmdnames.js';
import { nextState, ribbonPrefs } from './model.js';
import { arrowGroup } from '../focus.js';

export const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'svg') e.insertAdjacentHTML('afterbegin', v); // sabit SVG (icons.js)
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((c) => c != null));
  return e;
};

// ---------------------------------------------------------------- menü çubuğu
/**
 * @param {{menus: Array<{id,label,spec}>, items: (spec) => Array, showMenu: Function, closeMenus: Function, menuOpen: () => boolean,
 *          search: () => void, toCanvas: () => void, launcher?: HTMLElement}} o  launcher: tuş ipuçları düğmesi (keytips.js)
 */
export function createBar(o) {
  const btns = o.menus.map((m, i) => el('button', {
    type: 'button', class: 'vc-mb', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', tabindex: i ? '-1' : '0', 'data-menu': m.id,
  }, m.label));
  const strip = el('div', { class: 'vc-mbs', role: 'menubar', 'aria-label': t('Menü çubuğu') }, ...btns);
  strip.addEventListener('wheel', (e) => { if (!e.deltaX && e.deltaY && strip.scrollWidth > strip.clientWidth) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  // arama ve ipucu düğmesi menü öğesi değildir: "menubar" dışında durur
  const root = el('div', { class: 'vc-mbar' }, strip, o.launcher || null,
    el('button', { type: 'button', class: 'vc-mb-search', 'data-tip-cmd': 'CMDPALETTE', onclick: () => o.search() }, t('Komut ara…')));
  let openI = -1, wasOpen = -1;
  const mark = (i) => { btns.forEach((b, k) => { b.classList.toggle('open', k === i); b.setAttribute('aria-expanded', String(k === i)); }); openI = i; };
  const roving = (i) => btns.forEach((b, k) => b.setAttribute('tabindex', k === i ? '0' : '-1'));
  function open(i, focus = false) {
    const b = btns[i], r = b.getBoundingClientRect(), rtl = document.documentElement?.dir === 'rtl';
    roving(i);
    if (focus) b.focus(); // Esc bu düğmeye döner
    o.showMenu(rtl ? r.right : r.left, r.bottom + 1, o.items(o.menus[i].spec), { focus, onClose: () => { if (openI === i) mark(-1); } });
    mark(i);
  }
  // ctxmenu menüyü belgenin pointerdown yakalamasında kapatır: hangi menünün açık olduğu ondan önce, pencerede okunur (aynı düğmeye tık yeniden açmasın)
  window.addEventListener('pointerdown', (e) => { wasOpen = btns[openI]?.contains(e.target) ? openI : -1; }, true);
  btns.forEach((b, i) => {
    b.addEventListener('pointerdown', () => { if (openI >= 0) wasOpen = openI; });
    b.addEventListener('click', (e) => { e.stopPropagation(); if (wasOpen === i && e.detail) { wasOpen = -1; o.closeMenus(); return; } wasOpen = -1; open(i, !e.detail); });
    b.addEventListener('pointerenter', () => { if (openI >= 0 && openI !== i && o.menuOpen()) open(i); });
    b.addEventListener('keydown', (e) => {
      if (openI >= 0) return; // açık menüde tuşları aşağıdaki pencere dinleyicisi ve ctxmenu.js işler
      const go = (k) => { e.preventDefault(); e.stopPropagation(); roving(k); btns[k].focus(); };
      const n = btns.length, rtl = document.documentElement?.dir === 'rtl';
      if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) go((i + 1) % n);
      else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) go((i - 1 + n) % n);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(n - 1);
      else if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(i, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); o.toCanvas(); }
    });
  });
  // Açık menüde sol / sağ ok komşu menüye geçer (alt menü içindeyken ctxmenu.js alt menüyü kapatır / açar)
  const onKey = (e) => {
    if (openI < 0 || !o.menuOpen() || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const a = document.activeElement, first = document.querySelector('.vc-cm');
    const inSub = a?.closest?.('.vc-cm') && !first?.contains(a);
    if (inSub ? e.key === 'ArrowLeft' : e.key === 'ArrowRight' && first?.contains(a) && a.getAttribute('aria-haspopup')) return;
    if (inSub && a.getAttribute('aria-haspopup')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const rtl = document.documentElement?.dir === 'rtl'; // sağdan sola yazımda sonraki menü soldadır
    open((openI + ((e.key === 'ArrowRight') !== rtl ? 1 : -1) + btns.length) % btns.length, true);
  };
  window.addEventListener('keydown', onKey, true);
  return { root, open: (id, focus) => { const i = o.menus.findIndex((m) => m.id === id); if (i >= 0) open(i, focus); }, focus: () => { roving(0); btns[0].focus(); }, get openId() { return openI < 0 ? null : o.menus[openI].id; } };
}

// ---------------------------------------------------------------- şerit
/** Yazılmış ama uygulanmamış metin var mı */
const unsaved = (a) => a?.tagName === 'INPUT' && a.value !== a.defaultValue;
/**
 * Bağlamsal alanların yeniden çizimi bekletilsin mi: kullanıcı aynı seçimde bir kutuya yazıyor, bir listeyi açmış ya da şeritte
 * fareyi basılı tutuyorsa düğümler değiştirilmez (yoksa yazı, açık liste ya da tık kaybolur). Yeni yazılmış alan (applied) yenilenir.
 */
export function refreshHeld({ active, applied = null, pressed = false, sameSel = true }) {
  if (!sameSel) return false;
  if (pressed) return true;
  if (!active?.closest?.('.vc-rf') || (applied && active.getAttribute('data-key') === applied)) return false;
  return unsaved(active) || active.tagName === 'SELECT';
}
/**
 * @param {{model, state: object, save: () => void, run: (cmd) => void, showMenu: Function, fields: (tab) => Array<{label, rows: Array<{label, node}>}>,
 *          toCanvas: () => void, extraMenu?: () => Array}} o
 *   state: { rib, last, tab, hiddenTabs, hiddenPanels } (model.js normalizeState)
 */
export function createRibbon(o) {
  const S = o.state, tabs = o.model.ribbon();
  Object.assign(S, ribbonPrefs(S));
  let keys = null, ctx = [], active = tabs.some((x) => x.id === S.tab) ? S.tab : 'home', before = null, peek = false;
  let compact = false; // dar ya da basık pencere: tercih değişmeden yalnız sekmeler gösterilir
  const rib = () => (compact && S.rib !== 'closed' ? 'tabs' : S.rib);
  const tabRow = el('div', { class: 'vc-rtl', role: 'tablist', 'aria-label': t('Şerit sekmeleri') });
  const strip = el('div', { class: 'vc-rtabs' }, tabRow);
  const body = el('div', { class: 'vc-rbody', role: 'tabpanel', id: 'vcRibBody', 'aria-labelledby': 'vcRibTab' });
  const root = el('div', { class: 'vc-rib' }, strip, body);
  const all = () => [...tabs.filter((x) => !S.hiddenTabs.includes(x.id)), ...ctx.map((id) => o.model.contextTab(id)).filter(Boolean)];
  const shown = () => rib() === 'full' || rib() === 'panels' || (rib() === 'tabs' && peek);

  const cmdButton = (it, big) => el('button', { type: 'button', class: big ? 'vc-rb big' : 'vc-rb', 'data-tip-cmd': it.cmd, 'aria-label': it.label, svg: cmdIcon(it.cmd, it.label), onclick: () => { closePeek(); o.run(it.cmd); } }, el('span', { class: 'l' }, it.label));
  const flyout = (tab, p, anchor, focus) => {
    const r = anchor.getBoundingClientRect();
    o.showMenu(r.left, r.bottom + 1, p.items.map((it) => ({ id: 'm:' + it.cmd, label: o.model.label(it.cmd), kbd: shownCommand(it.cmd), run: () => { closePeek(); o.run(it.cmd); } })), { title: p.label, focus });
  };
  const MAX_SMALL = 9; // üç sütun; kalanı panel başlığındaki ▾ açılır listesinde
  function panel(tab, p) {
    const big = p.items.filter((i) => i.big), small = p.items.filter((i) => !i.big), more = small.length > MAX_SMALL;
    const title = more
      ? el('button', { type: 'button', class: 'vc-rp-t', 'aria-haspopup': 'menu', onclick: (e) => flyout(tab, p, title, !e.detail) }, `${p.label} ▾`)
      : el('div', { class: 'vc-rp-t' }, p.label);
    const col = el('button', { type: 'button', class: 'vc-rp-c', 'aria-haspopup': 'menu', 'aria-label': p.label, svg: cmdIcon(p.items[0].cmd, p.items[0].label), onclick: (e) => flyout(tab, p, col, !e.detail) }, el('span', { class: 'l' }, `${p.label} ▾`));
    return el('div', { class: 'vc-rp', role: 'group', 'aria-label': p.label, 'data-panel': `${tab.id}/${p.id}` },
      el('div', { class: 'vc-rp-b' }, ...big.map((i) => cmdButton(i, true)), small.length ? el('div', { class: 'vc-rp-g' }, ...small.slice(0, MAX_SMALL).map((i) => cmdButton(i, false))) : null), title, col);
  }
  const fieldPanel = (tab, f) => el('div', { class: 'vc-rp fields', role: 'group', 'aria-label': f.label, 'data-panel': `${tab.id}/f-${f.id}` },
    el('div', { class: 'vc-rp-b vc-rf' }, ...f.rows.map((r) => el('label', { class: 'vc-rf-r' }, el('span', { class: 'l', title: r.label }, r.label), r.node))), el('div', { class: 'vc-rp-t' }, f.label));

  function paintTabs() {
    const at = document.activeElement, back = tabRow.contains(at) ? '.on' : strip.contains(at) ? '.vc-rmin' : null;
    tabRow.replaceChildren(...all().map((x) => {
      const b = el('button', { type: 'button', role: 'tab', class: ['vc-rt', x.ctx ? 'ctx' : '', x.id === active ? 'on' : ''].filter(Boolean).join(' '), 'data-tab': x.id, id: x.id === active ? 'vcRibTab' : null, 'aria-controls': x.id === active ? 'vcRibBody' : null, 'aria-selected': String(x.id === active), tabindex: x.id === active ? '0' : '-1' }, x.label);
      b.addEventListener('click', (e) => {
        if (rib() === 'tabs') { peek = !(peek && active === x.id) || e.detail === 0; } // yalnız sekmeler: tık şeridi geçici açar
        activate(x.id, true);
      });
      b.addEventListener('dblclick', (e) => { e.preventDefault(); if (!compact) setState(nextState(S.rib)); });
      return b;
    }));
    strip.replaceChildren(tabRow, ...(compact ? [] : [el('button', { type: 'button', class: 'vc-rmin', 'data-tip-cmd': 'RIBBONMINIMIZE', 'aria-label': t('Şeridi küçült / büyüt'), onclick: () => setState(nextState(S.rib)) }, S.rib === 'full' ? '▴' : S.rib === 'panels' ? '▵' : '▾')]));
    if (back) strip.querySelector(back)?.focus();
  }
  function paintBody() {
    const tab = all().find((x) => x.id === active);
    const at = body.contains(document.activeElement) ? document.activeElement : null, key = at?.getAttribute('data-key');
    const nth = at && !key ? [...body.querySelectorAll('button')].indexOf(at) : -1, same = body.getAttribute('data-for') === active;
    body.setAttribute('data-for', active);
    body.replaceChildren(...(!tab ? [] : [
      ...(tab.fields.length ? o.fields(tab).map((f) => fieldPanel(tab, f)) : []),
      ...tab.panels.filter((p) => !S.hiddenPanels.includes(`${tab.id}/${p.id}`)).map((p) => panel(tab, p)),
    ]));
    if (key) { const f = body.querySelector(`[data-key="${key}"]`); f?.focus(); f?.select?.(); }
    fit(); keys?.refresh();
    // alandan Tab ile düğmeye geçilince alanlar yenilenir: odak yeni çizilen aynı düğmede kalır, sekme değiştiyse sekmededir
    if (nth >= 0) ((same && body.querySelectorAll('button')[nth]) || strip.querySelector('.on'))?.focus();
  }
  /** Sığmayan paneller sağdan başlayarak önce yalnız simgeye, sonra tek düğmeye iner; yine sığmazsa yatay kaydırma */
  function fit() {
    const ps = [...body.children].filter((p) => !p.classList.contains('fields'));
    for (const p of ps) { p.classList.toggle('col', rib() === 'panels'); p.classList.remove('sm'); }
    if (rib() === 'panels' || !shown() || !body.clientWidth) return; // sayfaya eklenmeden ölçülemez: mount sonrası yeniden çağrılır
    const over = () => body.scrollWidth > body.clientWidth;
    for (let i = ps.length - 1; i >= 0 && over(); i--) ps[i].classList.add('sm');
    for (let i = ps.length - 1; i > 0 && over(); i--) ps[i].classList.add('col');
  }
  function paint() {
    if (!all().some((x) => x.id === active)) active = all()[0]?.id || 'home';
    root.setAttribute('data-state', rib());
    root.classList.toggle('peek', rib() === 'tabs' && peek);
    root.hidden = S.rib === 'closed';
    paintTabs();
    body.hidden = !shown();
    if (shown()) paintBody(); else body.replaceChildren();
  }
  function activate(id, user = false) {
    if (!all().some((x) => x.id === id)) return false;
    active = id;
    if (user) before = null;
    if (user && !id.startsWith('ctx-')) { S.tab = id; o.save(); }
    paint();
    return true;
  }
  function setState(s) {
    peek = false;
    if (S.rib !== 'closed') S.last = S.rib;
    S.rib = s; if (s !== 'closed') S.last = s;
    o.save(); paint();
  }
  function restore(data) {
    Object.assign(S, ribbonPrefs(data));
    active = S.tab; before = null; peek = false;
    paint(); o.save();
  }
  /** Dar düzen: kayıtlı şerit durumu korunur, genişleyince geri gelir */
  function setCompact(v) { if (compact === !!v) return; commitField(); compact = !!v; peek = false; paint(); }
  /** Gövdede o an görünen düğmeler (daralmış panelde yalnız panel düğmesi); alanlar kendi Tab duraklarıdır */
  const controls = () => [...body.querySelectorAll('button')].filter((b) => {
    const p = b.closest('.vc-rp');
    return !!p && !b.closest('.vc-rf') && p.classList.contains('col') === b.classList.contains('vc-rp-c');
  });
  /** Bağlamsal sekmenin yazılabilir alanları (tuş ipuçları) */
  const fields = () => [...body.querySelectorAll('.vc-rf-r [data-key]')].filter((f) => f.getAttribute('disabled') == null);
  /** Gövde kaldırılmadan önce kutuya yazılan değer uygulanır; tam şeritte de odaktan çıkmak uygular */
  function commitField() { const a = document.activeElement; if (a?.closest?.('.vc-rf') && body.contains(a)) a.blur?.(); }
  function closePeek() { if (peek) { commitField(); peek = false; paint(); } }
  document.addEventListener('pointerdown', (e) => { if (peek && !root.contains(e.target) && !e.target?.closest?.('.vc-cm')) closePeek(); }, true);
  root.addEventListener('keydown', (e) => {
    const b = e.target?.closest?.('.vc-rt');
    if (e.key === 'Escape') { if (unsaved(e.target)) e.target.value = e.target.defaultValue; e.preventDefault(); e.stopPropagation(); closePeek(); o.toCanvas(); return; }
    if (b && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End')) {
      const L = all(), i = L.findIndex((x) => x.id === active), rtl = document.documentElement?.dir === 'rtl', d = (e.key === 'ArrowRight') !== rtl ? 1 : -1;
      e.preventDefault(); e.stopPropagation();
      activate(L[e.key === 'Home' ? 0 : e.key === 'End' ? L.length - 1 : (i + d + L.length) % L.length].id, true);
      strip.querySelector('[aria-selected="true"]')?.focus();
    } else if (b && e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (rib() === 'tabs') { peek = true; paint(); } (body.querySelector('input, select') || controls()[0])?.focus(); }
    else if (keys.key(e)) return;
    else if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); // düğmeyi çalıştıran tuş ayrıca son komutu yinelemesin; Ctrl+S gibi kısayollar geçer
  });
  keys = arrowGroup({ root: body, items: controls, up: () => strip.querySelector('.on')?.focus() });
  body.addEventListener('wheel', (e) => { if (!e.deltaX && e.deltaY && body.scrollWidth > body.clientWidth) { body.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

  /** Bağlamsal sekmeleri günceller. auto: kendiliğinden öne gelecekler */
  function setContext(ids, { auto = [], refresh = false } = {}) {
    const added = ids.filter((x) => !ctx.includes(x)), same = !added.length && ids.length === ctx.length;
    ctx = [...ids];
    if (same) { if (refresh && active.startsWith('ctx-') && shown()) paintBody(); return; }
    const show = added.find((x) => auto.includes(x));
    if (show) { if (!active.startsWith('ctx-')) before = active; active = show; }
    else if (active.startsWith('ctx-') && !ctx.includes(active)) { active = before || S.tab; before = null; }
    paint();
  }

  function menu() {
    const flip = (arr, id) => {
      const i = arr.indexOf(id);
      if (i >= 0) arr.splice(i, 1); else arr.push(id);
      if (S.hiddenTabs.includes(S.tab)) S.tab = all()[0].id;
      o.save(); paint();
    };
    const tab = tabs.find((x) => x.id === active);
    return [
      { label: t('Sekmeleri göster'), items: tabs.map((x) => ({ label: x.label, checked: !S.hiddenTabs.includes(x.id), keep: true, run: () => { if (S.hiddenTabs.includes(x.id) || tabs.length - S.hiddenTabs.length > 1) flip(S.hiddenTabs, x.id); return !S.hiddenTabs.includes(x.id); } })) },
      ...(tab ? [{ label: t('Panelleri göster'), items: tab.panels.map((p) => { const k = `${tab.id}/${p.id}`; return { label: p.label, checked: !S.hiddenPanels.includes(k), keep: true, run: () => { flip(S.hiddenPanels, k); return !S.hiddenPanels.includes(k); } }; }) }] : []),
      { label: t('Şeridi küçült'), items: [['full', t('Tam şerit')], ['panels', t('Panel düğmeleri')], ['tabs', t('Yalnız sekmeler')]].map(([s, l]) => ({ label: l, checked: S.rib === s, run: () => { peek = false; setState(s); } })) },
      '-', ...(o.extraMenu?.() || []), { label: t('Şeridi kapat'), kbd: 'RIBBONCLOSE', run: () => o.run('RIBBONCLOSE') },
    ];
  }
  root.addEventListener('contextmenu', (e) => { if (e.target?.closest?.('input, textarea, select')) return; e.preventDefault(); o.showMenu(e.clientX, e.clientY, menu()); });
  paint();
  return { root, paint, fit, controls, fields, setCompact, get compact() { return compact; }, activate, setState, setContext, menu, closePeek, snapshot: () => ribbonPrefs(S), restore, get active() { return active; }, get context() { return [...ctx]; }, get state() { return S.rib; }, get peek() { return peek; } };
}
