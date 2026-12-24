// Harfler görünen etiketlerden üretilir. Kısayol atamaları ve komut çözümlemesi değişmez.
import { t } from '../../i18n.js';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const fold = (s) => s.toUpperCase().normalize('NFD').replace(/[^A-Z]/g, '');

/** Önce baş harfleri ayır. Büyük listelerde son harfleri çok tuşlu, eşit uzunlukta dizilere ayır. */
export function keyLabels(labels) {
  const n = labels.length;
  let width = 1;
  while (26 ** width < n) width++;
  const block = 26 ** (width - 1);
  const singles = width === 1 ? 26 : Math.floor((26 * block - n) / (block - 1));
  const free = new Set(alphabet.slice(0, singles));
  const words = labels.map(fold);
  const keys = words.map((w) => free.delete(w[0]) ? w[0] : '');
  let next = singles * block;
  return keys.map((key, i) => {
    if (key) return key;
    const c = [...words[i]].find((ch) => free.has(ch)) || free.values().next().value;
    if (c) { free.delete(c); return c; }
    let v = next++, code = '';
    for (let k = 0; k < width; k++) { code = alphabet[v % 26] + code; v = Math.floor(v / 26); }
    return code;
  });
}

export function showHints(buttons) {
  const codes = keyLabels(buttons.map((b) => b.getAttribute('aria-label') || b.querySelector('.l')?.textContent || b.textContent));
  let prefix = '';
  const badges = buttons.map((b) => {
    const badge = document.createElement('span');
    badge.setAttribute('class', 'vc-keytip');
    badge.setAttribute('aria-hidden', 'true');
    b.append(badge);
    return badge;
  });
  function paint() {
    buttons.forEach((b, i) => {
      const code = codes[i], match = code.startsWith(prefix);
      badges[i].hidden = !match;
      badges[i].textContent = code.slice(prefix.length);
      b.setAttribute('data-keytip', code);
      b.setAttribute('aria-description', t('Tuş ipucu {key}', { key: code }));
    });
  }
  paint();
  return {
    pick(key) {
      const ch = fold(key);
      if (ch.length !== 1) return;
      const s = prefix + ch, i = codes.indexOf(s);
      if (i >= 0) return buttons[i];
      prefix = codes.some((code) => code.startsWith(s)) ? s : '';
      paint();
    },
    back() {
      if (!prefix) return false;
      prefix = prefix.slice(0, -1); paint(); return true;
    },
    clear() {
      buttons.forEach((b, i) => {
        badges[i].remove();
        b.removeAttribute('aria-description'); b.removeAttribute('data-keytip');
      });
    },
  };
}

const textField = (a) => a?.isContentEditable || a?.matches?.('input, textarea, select, [contenteditable]');
const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

/** Alt tek başına veya ilk harfle (masaüstü). Web'de düğme Tab ve Enter ile de açılır. */
export function installKeyTips({ chrome, bar, ribbon, launcher, desktop, narrow, menuOpen, closeMenus, toCanvas, search }) {
  let armed = false, hints = null, origin = null, level = '', held = '';
  const blocked = () => document.body.classList.contains('clean-screen') || document.querySelector('dialog[open], .vc-am, [aria-modal="true"]:not([hidden])');
  function clear() {
    hints?.clear(); hints = null; level = '';
    launcher.setAttribute('aria-pressed', 'false');
    chrome.classList.remove('vc-tips');
  }
  function dismiss() {
    clear();
    chrome.classList.remove('vc-access');
    ribbon.closePeek();
  }
  function leave() {
    dismiss();
    if (origin?.isConnected && origin !== document.body) origin.focus();
    else toCanvas();
    origin = null;
  }
  function display(where) {
    clear();
    const buttons = where === 'top'
      ? [...(!bar.root.hidden ? bar.root.querySelectorAll('.vc-mb, .vc-mb-search') : []),
        ...(!ribbon.root.hidden ? ribbon.root.querySelectorAll('.vc-rt, .vc-rmin') : [])]
      : ribbon.controls().filter((b) => b.tagName === 'BUTTON');
    if (!buttons.length) return false;
    level = where;
    chrome.classList.add('vc-tips');
    launcher.setAttribute('aria-pressed', 'true');
    hints = showHints(buttons);
    (buttons.find((b) => b.getAttribute('tabindex') === '0') || buttons[0]).focus();
    return true;
  }
  function start() {
    if (blocked()) return;
    closeMenus();
    origin = document.activeElement;
    if (narrow()) {
      chrome.style.top = launcher.closest('.topbar').getBoundingClientRect().bottom + 'px';
      chrome.classList.add('vc-access');
      ribbon.fit();
    }
    if (!display('top')) { dismiss(); search(); }
  }
  function choose(b) {
    if (!b?.isConnected) return;
    if (b.matches('.vc-rt')) {
      clear();
      b.focus(); b.click();
      display('commands');
    } else {
      // Menü, işaret kaldırılmadan önce tuş ipuçlarını devralır.
      b.focus(); b.click(); clear();
    }
  }
  launcher.addEventListener('click', () => hints ? leave() : start());
  launcher.addEventListener('keydown', (e) => {
    if (['Enter', ' ', 'Backspace', 'Delete'].includes(e.key)) e.stopPropagation();
  });
  window.addEventListener('keydown', (e) => {
    const alt = armed;
    armed = false;
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.getModifierState?.('AltGraph') || blocked()) {
      if (hints) clear();
      return;
    }
    if (desktop && e.key === 'Alt' && !e.shiftKey && !textField(e.target) && !menuOpen()) {
      armed = !e.repeat; return;
    }
    if (!hints && alt && e.altKey && !e.shiftKey && /^[a-zA-ZçğıöşüÇĞİÖŞÜ]$/.test(e.key) && !e.target?.closest?.('.dock-stack, #panel')) start();
    if (!hints || e.key === 'Shift') return;
    if (e.key === 'Escape' || e.key === 'Backspace') {
      stop(e);
      if (hints.back()) return;
      if (level === 'commands') { ribbon.closePeek(); display('top'); } else leave();
    } else if (e.key.length === 1 && e.key !== ' ') {
      stop(e);
      if (!e.repeat) { held = e.key; choose(hints.pick(e.key)); }
    } else clear(); // oklar ve Tab olağan odak sırasına geçer
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key === held) held = '';
    if (e.key !== 'Alt' || !armed) return;
    armed = false;
    if (blocked() || e.ctrlKey || e.metaKey || e.shiftKey) return;
    stop(e);
    if (hints) leave(); else start();
  }, true);
  const inside = (a) => chrome.contains(a) || a?.closest?.('.vc-cm') || launcher.contains(a);
  document.addEventListener('focusin', (e) => {
    if (!inside(e.target) && !menuOpen()) dismiss();
  });
  document.addEventListener('pointerdown', (e) => {
    armed = false;
    if (!inside(e.target)) dismiss();
    else if (!launcher.contains(e.target)) clear();
  }, true);
  window.addEventListener('blur', () => { armed = false; held = ''; dismiss(); });
  window.addEventListener('resize', () => {
    if (chrome.classList.contains('vc-access') || (narrow() && chrome.contains(document.activeElement))) toCanvas();
    dismiss(); ribbon.fit();
  });
  return { start, dismiss, get active() { return !!hints; } };
}
