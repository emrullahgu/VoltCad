// Ü5.3 — İçerik ızgarası (Bloklar ve Tasarım Merkezi paletleri): sanal liste + tembel önizleme + klavye + seçim + sürükleme.
// Öğe: {key, name, sub?, title?, star?, preview?: () => svg metni}. DOM üretir, veriyi bilmez.
import { isMod, isModClick } from '../platform.js';
import { createVirtList, createLazyQueue, moveIndex, pickKeys } from './virtlist.js';

export const VIEWS = Object.freeze({ large: { tileW: 108, rowH: 112, size: 72 }, small: { tileW: 74, rowH: 78, size: 44 }, list: { rowH: 28, size: 22 } });

const CSS = `
.cg { flex: 1; min-height: 140px; overflow: auto; border: 1px solid var(--line); border-radius: 5px; outline: none; position: relative; }
.cg:focus-visible { border-color: var(--accent); }
.cg-i { box-sizing: border-box; padding: 3px; cursor: pointer; display: flex; flex-direction: column; align-items: center; overflow: hidden; border: 1px solid transparent; border-radius: 5px; font-size: 11px; text-align: center; user-select: none; }
.cg-i:hover { background: var(--bg3); }
.cg-i.sel { background: color-mix(in srgb, var(--accent) 24%, transparent); }
.cg:focus-visible .cg-i.focus, .cg-i.focus.sel { border-color: var(--accent); }
.cg-p { flex: 1; min-height: 0; display: grid; place-items: center; color: var(--fg); position: relative; }
.cg-p svg { max-width: 100%; max-height: 100%; }
.cg-n { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: none; line-height: 1.35; }
.cg-s { color: var(--muted); font-size: 10px; }
.cg-star { color: var(--accent2); }
.cg.list .cg-i { flex-direction: row; gap: 7px; text-align: start; padding: 2px 6px; font-size: 12px; }
.cg.list .cg-p { flex: 0 0 24px; }
.cg.list .cg-n { flex: 1; }
.cg-empty { color: var(--muted); font-size: 12px; padding: 14px 10px; text-align: center; }
.cp { display: flex; flex-direction: column; min-height: 0; overflow: hidden; gap: 6px; }
.cp.hidden { display: none; }
.cp [hidden] { display: none !important; }
.cp-bar { display: flex; gap: 4px; align-items: center; flex: none; flex-wrap: wrap; }
.cp-bar > input[type=search], .cp-bar > select { flex: 1; min-width: 70px; }
.cp-tabs { display: flex; flex: none; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.cp-tabs button { border: 0; background: none; color: var(--muted); font: inherit; font-size: 12px; padding: 5px 8px; cursor: pointer; white-space: nowrap; border-bottom: 2px solid transparent; }
.cp input[type=search] { background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 5px; height: 26px; padding: 0 7px; font: inherit; font-size: 12px; }
.cp-opt input:disabled { opacity: .45; }
.cp .btn:disabled { opacity: .45; cursor: default; }
.cp-tabs button[aria-selected=true] { color: var(--fg); border-bottom-color: var(--accent); }
.cp-st { font-size: 11px; color: var(--muted); flex: none; min-height: 14px; }
.cp-opt { flex: none; font-size: 12px; }
.cp-opt summary { cursor: pointer; color: var(--muted); }
.cp-opt .cp-g { display: grid; grid-template-columns: auto 1fr 1fr; gap: 4px 8px; align-items: center; margin-top: 4px; }
.cp-opt input:not([type=checkbox]) { min-width: 0; width: 100%; height: 24px; }
.cp-opt label { display: flex; gap: 5px; align-items: center; margin: 0; }
.cp-edit { border: 1px solid var(--accent); border-radius: 5px; padding: 5px 7px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; flex: none; font-size: 12px; }
.cp.drop { outline: 2px dashed var(--accent); outline-offset: -2px; }
@media (pointer: coarse) { .cp-tabs button { padding: 10px 12px; } }
`;
export function injectContentCss() { if (!document.getElementById('cg-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'cg-css', textContent: CSS })); }

/**
 * @param {Function} h hyperscript
 * @param {{label: string, multi?: boolean, clickActivates?: boolean, view?: string, empty?: () => string,
 *   onActivate: (item) => void, onMenu?: (items, x, y, focus: boolean) => void, onDrag?: (e, items) => void, onDragEnd?: () => void,
 *   onSelect?: (items) => void, onKey?: (e, items) => boolean}} o
 */
export function createContentGrid(h, o) {
  let items = [], view = VIEWS[o.view] ? o.view : 'large', sel = new Set(), anchor = null, focus = null, vl = null;
  const lazy = createLazyQueue(), done = new Map(); // önizleme metni: öğe → svg (yenilemede titremesin)
  const el = h('div', { class: 'cg', tabindex: '0', role: 'listbox', 'aria-label': o.label, 'aria-multiselectable': o.multi ? 'true' : null });
  const keys = () => items.map((x) => x.key);
  const selected = () => items.filter((x) => sel.has(x.key));
  const targets = (it) => (o.multi && sel.has(it.key) ? selected() : [it]);
  function paint() { vl.each((n, i) => { const k = items[i]?.key; n.classList.toggle('sel', sel.has(k)); n.classList.toggle('focus', k === focus); n.setAttribute('aria-selected', String(sel.has(k))); }); }
  function pick(it, e = {}) { ({ sel, anchor } = pickKeys(keys(), sel, anchor, it.key, o.multi ? { ctrl: isModClick(e), shift: e.shiftKey } : {})); focus = it.key; paint(); o.onSelect?.(selected()); }
  function tile(i) {
    const it = items[i], p = h('div', { class: 'cg-p' });
    if (it.preview) { const c = done.get(it.key); if (c != null) p.innerHTML = c; else lazy.push(p, (box) => { const s = it.preview() || ''; done.set(it.key, s); box.innerHTML = s; }); }
    return h('div', { class: 'cg-i' + (sel.has(it.key) ? ' sel' : '') + (it.key === focus ? ' focus' : ''), role: 'option', 'aria-selected': String(sel.has(it.key)), 'aria-label': it.name, title: it.title || it.name, draggable: o.onDrag ? 'true' : null, 'data-key': it.key,
      onclick: (e) => { pick(it, e); if (o.clickActivates && !e.shiftKey && !e.ctrlKey && !e.metaKey) o.onActivate(it); },
      ondblclick: () => { if (!o.clickActivates) o.onActivate(it); },
      oncontextmenu: (e) => { if (!o.onMenu) return; e.preventDefault(); if (!sel.has(it.key)) pick(it); o.onMenu(targets(it), e.clientX, e.clientY, false); },
      ondragstart: (e) => { const l = targets(it); if (!sel.has(it.key)) pick(it); o.onDrag(e, l); }, ondragend: () => o.onDragEnd?.(),
    }, p, h('div', { class: 'cg-n' }, it.star ? h('span', { class: 'cg-star', 'aria-hidden': 'true' }, '★ ') : null, it.name, it.sub ? h('span', { class: 'cg-s' }, ` ${it.sub}`) : null));
  }
  function mount() {
    vl?.destroy();
    const v = VIEWS[view];
    el.classList.toggle('list', view === 'list');
    vl = createVirtList(el, { rowH: v.rowH, tileW: v.tileW, render: tile });
  }
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    const i = items.findIndex((x) => x.key === focus), it = items[i];
    if (o.multi && isMod(e) && e.key.toLowerCase() === 'a') { stop(); sel = new Set(keys()); paint(); o.onSelect?.(selected()); return; }
    const to = isMod(e) || e.altKey ? null : moveIndex(e.key, i, { count: items.length, cols: vl.cols, page: vl.page() });
    if (to != null) { stop(); vl.scrollTo(to); pick(items[to], { shiftKey: e.shiftKey }); return; }
    if (it && e.key === 'Enter') { stop(); o.onActivate(it); return; }
    if (it && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) { stop(); const r = (vl.row(i) || el).getBoundingClientRect(); o.onMenu?.(targets(it), r.left + 20, r.bottom - 10, true); return; }
    if (it && o.onKey?.(e, targets(it))) { stop(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') stop(); // odak paletteyken çizimdeki seçim silinmesin
  });
  mount();
  return {
    el, selected, get view() { return view; }, get items() { return items; }, get list() { return vl; },
    /** Yeni öğeler. fresh: önizleme önbelleği de boşaltılır (tanımlar değişmiş olabilir) */
    set(list, { fresh = true, keepScroll = true } = {}) {
      items = list; if (fresh) done.clear(); lazy.clear();
      const have = new Set(keys()); sel = new Set([...sel].filter((k) => have.has(k))); if (!have.has(focus)) focus = anchor = null;
      if (!keepScroll) el.scrollTop = 0;
      el.querySelector('.cg-empty')?.remove();
      if (!items.length) el.append(h('div', { class: 'cg-empty' }, o.empty?.() || ''));
      vl.refresh(items.length); o.onSelect?.(selected());
    },
    setView(v) { if (!VIEWS[v] || v === view) return; view = v; done.clear(); mount(); vl.refresh(items.length); },
    size: () => VIEWS[view].size,
    destroy() { vl.destroy(); lazy.clear(); },
  };
}
