// Ü5.4 — Uygulama menüsü (sol üstteki logo): komut araması, dosya işleri ve son açılan dosyalar.
// Arama bütün komutlarda çalışır (takma adlar, Türkçe / İngilizce adlar) ve komutun menüdeki yerini de gösterir.
import { t } from '../../i18n.js';
import { el } from './chrome.js';
import { cmdIcon } from './icons.js';

const FILE = ['NEW', 'OPEN', 'QSAVE', 'SAVEAS', 'VCADOUT', 'DRAWINGRECOVERY', 'PLOT', 'PUBLISH', 'DWGPROPS', 'CLOSE', 'OPTIONS'];
/**
 * @param {{anchor: HTMLElement, model, run: (cmd) => void, search: (q: string) => Array<{label, cmd, path, run}>,
 *          recent: () => string[], openRecent: (p) => void, toCanvas: () => void}} o
 */
export function createAppMenu(o) {
  let box = null, rows = [], sel = 0;
  const isOpen = () => !!box;
  function close(back = true) {
    if (!box) return;
    box.remove(); box = null; rows = [];
    o.anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onDown, true);
    if (back) o.toCanvas();
  }
  const onDown = (e) => { if (!box?.contains(e.target) && !o.anchor.contains(e.target)) close(false); };
  const pick = (fn) => { close(); fn(); };
  function mark(i) {
    if (!rows.length) return;
    sel = (i + rows.length) % rows.length;
    rows.forEach((r, k) => { r.classList.toggle('on', k === sel); r.setAttribute('aria-selected', String(k === sel)); });
    box.querySelector('input').setAttribute('aria-activedescendant', rows[sel].id);
    rows[sel].scrollIntoView?.({ block: 'nearest' });
  }
  function fill() {
    const q = box.querySelector('input').value.trim(), list = box.querySelector('.vc-am-list');
    const row = (label, sub, svg, run, title = null) => el('button', { type: 'button', role: 'option', tabindex: '-1', class: 'vc-am-row', title, svg, onclick: () => pick(run) }, el('span', { class: 'l' }, label), el('span', { class: 's' }, sub || ''));
    const head = (x) => el('div', { class: 'vc-am-h' }, x);
    const nodes = [];
    if (q) {
      const hits = o.search(q);
      if (!hits.length) nodes.push(el('p', { class: 'muted' }, t('Eşleşen komut yok')));
      for (const h of hits) nodes.push(row(h.label, [h.path, h.cmd].filter(Boolean).join(' · '), cmdIcon(h.cmd || '', h.label), h.run));
    } else {
      nodes.push(head(t('Dosya')));
      for (const c of FILE) if (o.model.exists(c)) nodes.push(row(o.model.label(c), o.model.shortcut(c) || c, cmdIcon(c, o.model.label(c)), () => o.run(c)));
      const rec = o.recent();
      if (rec.length) nodes.push(head(t('Son açılanlar')), ...rec.map((p) => row(p.split(/[\\/]/).pop(), '', cmdIcon('NEW'), () => o.openRecent(p), p)));
    }
    list.replaceChildren(...nodes);
    rows = nodes.filter((n) => n.getAttribute('role') === 'option');
    rows.forEach((r, i) => { r.id = 'vcAm' + i; });
    if (q) mark(0); else { sel = -1; box.querySelector('input').removeAttribute('aria-activedescendant'); }
  }
  function open() {
    if (box) return;
    const inp = el('input', { type: 'search', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'vcAmList', 'aria-label': t('Komut ara'), placeholder: t('Komut ara: ad, takma ad ya da konu'), autocomplete: 'off', spellcheck: 'false' });
    box = el('div', { class: 'vc-am', role: 'dialog', 'aria-label': t('Uygulama menüsü') }, inp, el('div', { class: 'vc-am-list', id: 'vcAmList', role: 'listbox', 'aria-label': t('Komutlar') }));
    inp.addEventListener('input', fill);
    box.addEventListener('mousedown', (e) => { if (e.target !== inp) e.preventDefault(); }); // başlığa ya da boşluğa tık odağı kutudan almasın: Delete çizimi silerdi, Esc menüyü kapatmazdı
    box.addEventListener('keydown', (e) => {
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === 'ArrowDown') { stop(); mark(sel + 1); } else if (e.key === 'ArrowUp') { stop(); mark(sel < 0 ? -1 : sel - 1); } else if (e.key === 'Enter') { stop(); rows[sel]?.click(); }
      else if (e.key === 'Escape') { stop(); if (inp.value) { inp.value = ''; fill(); } else close(); } else if (e.key === 'Tab') { stop(); close(); } else if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); // Ctrl+S / ⌘S uygulamada kalır (tarayıcının kaydı açılmasın)
    });
    document.body.append(box);
    const r = o.anchor.getBoundingClientRect();
    box.style.top = `${Math.round(r.bottom + 4)}px`; box.style.insetInlineStart = '8px';
    o.anchor.setAttribute('aria-expanded', 'true');
    fill();
    inp.focus();
    document.addEventListener('pointerdown', onDown, true);
  }
  const toggle = () => (box ? close() : open());
  Object.entries({ role: 'button', tabindex: '0', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': t('Uygulama menüsü'), title: t('Uygulama menüsü: dosya işleri ve komut arama') }).forEach(([k, v]) => o.anchor.setAttribute(k, v));
  o.anchor.classList.add('vc-app');
  o.anchor.addEventListener('click', toggle);
  o.anchor.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); toggle(); } });
  return { open, close, isOpen, get rows() { return rows; }, get box() { return box; } };
}
