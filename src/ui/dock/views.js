// Ü5.1 — Dock ile gelen iki palet: Modüller başlatıcısı (aramalı, gruplu) ve Hızlı hesap (Ctrl+8).
import { t } from '../../i18n.js';
import { evalCal, calText } from '../../cmdline/cal.js';
import { filterCatalog, groupCatalog } from './palettes.js';
import { icon } from './icons.js';

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'icon') e.insertAdjacentHTML('afterbegin', icon(v)); // sabit SVG
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.filter((c) => c != null));
  return e;
};
export { el };

/**
 * @param {HTMLElement} box
 * @param {{catalog: Map, open: (id) => void, isOpen: (id) => boolean, isPinned: (id) => boolean, togglePin: (id) => void,
 *          modules?: {groups, items, icon, run} komut modülleri (Ü5.4: src/ext/menus.js),
 *          canPin: boolean, closedGroups: () => string[], setGroup: (id, open) => void}} o
 */
export function renderModules(box, o) {
  let q = box.querySelector('.dk-mod-q');
  if (!q) {
    q = el('input', { class: 'dk-mod-q', type: 'search', placeholder: t('Modül ara…'), 'aria-label': t('Modül ara') });
    const list = el('div', { class: 'dk-mod-list' });
    box.replaceChildren(q, list);
    q.addEventListener('input', () => box._fill());
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (q.value.trim()) list.querySelector('.dk-mod')?.click(); }
      if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ''; box._fill(); }
    });
    box._fill = () => {
      const o2 = box._o;
      const row = (p) => el('div', { class: 'dk-mod-row' },
        el('button', { type: 'button', class: 'dk-mod', 'data-pid': p.id, icon: p.id, title: p.label, onclick: () => o2.open(p.id) }, el('span', { class: 'l' }, p.label), p.cmd ? el('kbd', {}, p.cmd) : null),
        o2.canPin ? el('button', { type: 'button', class: 'dk-star', icon: 'star', onclick: () => { o2.togglePin(p.id); box._mark(); } }) : null);
      // paleti olmayan modüller (pencere ya da araçla çalışanlar): tık komutu çalıştırır
      const mod = o2.modules, cmds = mod ? filterCatalog(new Map(mod.items.map((p) => [p.id, p])), q.value) : [];
      const cmdRow = (p) => { const b = el('button', { type: 'button', class: 'dk-mod', 'data-cmd-mod': p.cmd, title: p.label, onclick: () => mod.run(p.cmd) }, el('span', { class: 'l' }, p.label), el('kbd', {}, p.cmd)); b.insertAdjacentHTML('afterbegin', mod.icon(p.cmd, p.short)); return el('div', { class: 'dk-mod-row cmd' }, b); };
      const found = filterCatalog(o2.catalog, q.value);
      const searching = !!q.value.trim();
      const list = box.querySelector('.dk-mod-list');
      if (searching) { list.replaceChildren(...(found.length || cmds.length ? [...found.map(row), ...cmds.map(cmdRow)] : [el('p', { class: 'muted' }, t('Eşleşen modül yok'))])); box._mark(); return; }
      const group = (g, make) => {
        const det = el('details', { class: 'dk-mod-group', open: !o2.closedGroups().includes(g.id) }, el('summary', {}, g.label, el('span', { class: 'n' }, String(g.items.length))), ...g.items.map(make));
        det.addEventListener('toggle', () => o2.setGroup(g.id, det.open));
        return det;
      };
      list.replaceChildren(...groupCatalog(found).map((g) => group(g, row)), ...(mod?.groups || []).map((g) => ({ ...g, items: cmds.filter((p) => p.group === g.id) })).filter((g) => g.items.length).map((g) => group(g, cmdRow)));
      box._mark();
    };
    // açık / raya sabitli işaretleri yerinde güncellenir (liste yeniden kurulmaz: odak ve kaydırma korunur); dock her eşitlemede çağırır
    box._mark = () => {
      for (const r of box.querySelectorAll('.dk-mod-row')) {
        if (r.classList.contains('cmd')) continue;
        const [b, star] = r.children, id = b.dataset.pid, pin = box._o.isPinned(id), lb = pin ? t('Kenar çubuğundan kaldır') : t('Kenar çubuğuna sabitle');
        r.classList.toggle('on', box._o.isOpen(id));
        if (!star) continue;
        star.classList.toggle('on', pin); star.title = lb;
        star.setAttribute('aria-pressed', String(pin)); star.setAttribute('aria-label', `${lb}: ${b.title}`);
      }
    };
  }
  box._o = o;
  box._fill();
}

const calc = { hist: [] };
/** Hızlı hesap paleti: ifade, sonuç geçmişi, sonucu komut satırına yapıştırma. apply(metin) → void */
export function renderQuickCalc(box, { apply }) {
  if (box.querySelector('.dk-qc')) return;
  const inp = el('input', { class: 'dk-qc', dir: 'ltr', spellcheck: 'false', autocomplete: 'off', 'aria-label': t('İfade'), placeholder: '2*(3+4)  ·  sqrt(2)  ·  [10,20]+[5,0]' });
  const out = el('output', { class: 'dk-qc-out', 'aria-live': 'polite' });
  const hist = el('div', { class: 'dk-qc-hist' });
  const run = () => {
    if (!inp.value.trim()) { out.textContent = ''; return null; }
    try { const v = calText(evalCal(inp.value)); out.classList.remove('bad'); out.textContent = '= ' + v; return v; } catch (err) { out.classList.add('bad'); out.textContent = t('Geçersiz ifade: {msg}', { msg: err.message }); return null; }
  };
  const fill = () => hist.replaceChildren(...calc.hist.map((r) => el('button', { type: 'button', class: 'dk-qc-row', title: t('İfadeyi geri getir'), onclick: () => { inp.value = r.x; run(); inp.focus(); } }, el('span', {}, r.x), el('b', {}, r.v))));
  const enter = () => { const v = run(); if (v == null) return null; calc.hist = [{ x: inp.value.trim(), v }, ...calc.hist.filter((r) => r.x !== inp.value.trim())].slice(0, 50); fill(); return v; };
  inp.addEventListener('input', run);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); enter(); inp.select(); } });
  box.replaceChildren(inp, out,
    el('div', { class: 'row dk-qc-btns' },
      el('button', { type: 'button', class: 'btn small primary', onclick: () => { const v = enter(); if (v != null) apply(v); } }, t('Komut satırına yapıştır')),
      el('button', { type: 'button', class: 'btn small', onclick: () => { inp.value = ''; run(); inp.focus(); } }, t('Temizle')),
      el('button', { type: 'button', class: 'btn small', onclick: () => { calc.hist = []; fill(); } }, t('Geçmişi sil'))),
    hist,
    el('p', { class: 'note' }, t('İşlevler: sqrt, abs, round, sin, cos, tan (derece), ln, log, exp, dist(p1,p2), ang(p1,p2), mid(p1,p2), pi. Nokta: [x,y].')));
  fill();
}
