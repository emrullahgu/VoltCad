// Ü5.4 — Zengin ipucu: ad, kısayol, kısa yardım, komut adı. Tek bir kutu; gecikme TOOLTIPDELAY, aç/kapa TOOLTIPS.
import { t } from '../../i18n.js';
import { localizeShortcuts } from '../../platform.js';
import { el } from './chrome.js';

const SEL = '[data-tip-cmd], .tool[data-cmd]';
/** @param {{tip: (el) => {name, cmd, help, key}|null, enabled: () => boolean, delay: () => number}} o  delay: saniye */
export function installTooltips(o) {
  let box = null, cur = null, timer = 0, warmUntil = 0;
  const place = (a) => {
    const r = a.getBoundingClientRect(), b = box.getBoundingClientRect(), side = !!a.closest('.toolbar');
    let x = side ? r.right + 8 : r.left, y = side ? r.top : r.bottom + 8;
    if (x + b.width > innerWidth - 6) x = Math.max(6, side ? r.left - b.width - 8 : innerWidth - b.width - 6);
    if (y + b.height > innerHeight - 6) y = Math.max(6, side ? innerHeight - b.height - 6 : r.top - b.height - 8);
    box.style.left = `${Math.round(x)}px`; box.style.top = `${Math.round(y)}px`;
  };
  function hide() { clearTimeout(timer); if (box) { box.remove(); box = null; warmUntil = Date.now() + 400; } cur?.removeAttribute?.('aria-describedby'); cur = null; }
  function show(a) {
    const c = o.tip(a);
    if (!c || !a.isConnected) return;
    box = el('div', { class: 'vc-tip', role: 'tooltip', id: 'vcTip' },
      el('div', { class: 'h' }, el('b', {}, c.name), c.key ? el('kbd', {}, localizeShortcuts(c.key)) : null),
      c.help ? el('p', {}, c.help) : null, c.cmd ? el('div', { class: 'c' }, t('Komut'), ' ', el('code', {}, c.cmd)) : null);
    document.body.append(box);
    a.setAttribute('aria-describedby', 'vcTip');
    place(a);
  }
  function enter(a) {
    if (a === cur) return;
    hide();
    // tarayıcının kendi ipucu kapatılır (çift ipucu görünmesin); ad aria-label'da kalır
    if (a.title) { if (!a.getAttribute('aria-label')) a.setAttribute('aria-label', a.title); a.setAttribute('data-title', a.title); a.removeAttribute('title'); }
    if (!o.enabled()) return;
    cur = a;
    timer = setTimeout(() => show(a), Date.now() < warmUntil ? 60 : Math.max(0, o.delay() * 1000));
  }
  const find = (e) => e.target?.closest?.(SEL);
  document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const a = find(e); if (a) enter(a); else if (cur) hide(); });
  document.addEventListener('focusin', (e) => { const a = find(e); if (a?.matches?.(':focus-visible')) enter(a); else if (cur) hide(); });
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, hide, true);
  window.addEventListener('blur', hide);
  return { hide, enter, get box() { return box; } };
}
