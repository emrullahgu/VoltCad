// Tuş ipuçları (AutoCAD KeyTips): Alt sonrası menü, şerit sekmesi ve düğmelerde görünen harfler.
// Harfler görünen etiketlerden üretilir. Kısayol atamaları ve komut çözümlemesi değişmez.
import { t } from '../../i18n.js';
import { noCtrl, lastKeyDown } from '../focus.js';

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
  const codes = keyLabels(buttons.map((b) => b.getAttribute('aria-label') || b.querySelector('.l')?.textContent || b.textContent || ''));
  let prefix = '';
  const badges = buttons.map((b) => {
    const badge = document.createElement('span');
    badge.setAttribute('class', 'vc-keytip');
    badge.setAttribute('aria-hidden', 'true');
    (b.closest('.vc-rf-r') || b).append(badge); // kutu ve listeye öğe eklenemez: harf etiketinde durur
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
    /** Düğme ya da null (ara harf / eşleşme yok). code: Latin dışı klavyede fiziksel tuş */
    pick(key, code = '') {
      const ch = fold(key) || /^Key([A-Z])$/.exec(code)?.[1] || '';
      if (ch.length !== 1) return null;
      const s = prefix + ch, i = codes.indexOf(s);
      if (i >= 0) return buttons[i];
      if (codes.some((c) => c.startsWith(s))) { prefix = s; paint(); } // eşleşmeyen harf yok sayılır
      return null;
    },
    /** Şerit yeniden çizildi: harflerin düğmeleri artık belgede değil */
    stale: () => buttons.some((b) => !b.isConnected),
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

const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
const editing = (a) => !!(a?.isContentEditable || a?.tagName === 'TEXTAREA'); // çizimdeki yazı düzenleyicisi yarıda kesilmez
const LETTER = /^[a-zA-ZçğıöşüÇĞİÖŞÜ]$/;

/**
 * Masaüstü (Windows / Linux): Alt'a basıp bırakmak ya da Alt+harf. Tarayıcıda Alt tarayıcının menüsünündür; orada Alt+M,
 * menü çubuğundaki düğme ve KEYTIPS komutu kullanılır. Alt+M macOS masaüstünde de geçerlidir.
 * @param {{chrome, bar, ribbon, launcher, alt: boolean, menuOpen: () => boolean, closeMenus: () => void, toCanvas: () => void, search: () => void}} o
 */
export function installKeyTips({ chrome, bar, ribbon, launcher, alt, menuOpen, closeMenus, toCanvas, search }) {
  let armed = false, menuTap = false, hints = null, origin = null, level = '';
  const blocked = () => document.body.classList.contains('clean-screen') || !!document.querySelector('dialog[open], .vc-am') || [...document.querySelectorAll('[aria-modal="true"]')].some((e) => typeof e.getClientRects !== 'function' || e.getClientRects().length > 0);
  function clear() {
    if (!hints) return;
    hints.clear(); hints = null; level = '';
    launcher.setAttribute('aria-pressed', 'false');
    chrome.classList.remove('vc-tips');
  }
  function leave() {
    clear(); ribbon.closePeek();
    if (origin?.isConnected && origin !== document.body && !chrome.contains(origin)) origin.focus(); else toCanvas();
    origin = null;
  }
  const seen = (r) => !r.hidden && (typeof chrome.getClientRects !== 'function' || chrome.getClientRects().length > 0);
  function display(where) {
    clear();
    const buttons = where === 'commands' ? [...ribbon.fields(), ...ribbon.controls()] : [
      ...(seen(bar.root) ? bar.root.querySelectorAll('.vc-mb, .vc-mb-search') : []), ...(seen(ribbon.root) ? ribbon.root.querySelectorAll('.vc-rt, .vc-rmin') : [])];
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
    if (!display('top')) search(); // menü çubuğu ve şerit kapalı ya da dokunmatik kabuk
  }
  function choose(b) {
    if (!b?.isConnected) return;
    if (b.closest('.vc-rf-r')) { clear(); b.focus(); b.select?.(); return; } // bağlamsal alan: yazmaya hazır
    b.focus(); b.click(); // açılan menü .vc-tips sınıfından ipuçlarını devralır (src/ext/ctxmenu.js)
    if (b.matches('.vc-rt')) display('commands'); else clear();
  }
  launcher.addEventListener('click', () => (hints ? leave() : start()));
  launcher.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  window.addEventListener('keydown', (e) => {
    const was = armed, tap = menuTap;
    armed = false; menuTap = false;
    if (e.defaultPrevented || e.isComposing || !noCtrl(e) || e.getModifierState?.('AltGraph') || blocked()) { clear(); return; }
    if (e.key === 'Alt') { menuTap = alt && !e.shiftKey && menuOpen() && (!e.repeat || tap); armed = alt && !e.shiftKey && !editing(e.target) && !menuOpen() && (!e.repeat || was); return; }
    if (!hints && e.altKey && !e.shiftKey && !e.repeat && !menuOpen() && !editing(e.target)) {
      // macOS: ⌥M metin kutusunda µ yazar (µF)
      if (!alt && e.code === 'KeyM' && !(e.key === 'µ' && e.target?.tagName === 'INPUT')) { stop(e); start(); return; }
      if (was && (LETTER.test(e.key) || /^Key[A-Z]$/.test(e.code)) && (e.target?.closest?.('#cmdForm') || !e.target?.closest?.('.dock-stack, #panel'))) start(); // paletlerin kendi Alt+harf tuşları vardır
    }
    if (!hints || e.key === 'Shift') return;
    if (hints.stale() && !display(level)) return;
    if (e.key === 'Escape' || e.key === 'Backspace') {
      stop(e);
      if (hints.back()) return;
      if (level === 'commands') { ribbon.closePeek(); display('top'); } else leave();
    } else if (e.key.length === 1 && e.key !== ' ') {
      stop(e);
      if (!e.repeat) choose(hints.pick(e.key, e.code));
    } else clear(); // oklar, Tab ve Enter olağan odak sırasında çalışır
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key === 'PrintScreen') { armed = menuTap = false; return; } // Alt+PrtSc: Windows bu tuşta yalnız keyup gönderir
    if (e.key === 'Alt' && menuTap) { menuTap = false; if (menuOpen()) { e.preventDefault(); const own = !!document.activeElement?.closest?.('.vc-cm, .vc-chrome'); closeMenus(); ribbon.closePeek(); if (own) toCanvas(); } return; } // Alt açık menüyü kapatır
    if (e.key !== 'Alt' || !armed) return;
    armed = false;
    if (lastKeyDown() !== 'Alt' || blocked()) return; // arada basılan tuşu kullanıcının Alt'lı kısayolu aldı
    e.preventDefault(); // pencerenin sistem menüsü açılmasın
    if (hints) leave(); else start();
  }, true);
  const inside = (a) => chrome.contains(a) || !!a?.closest?.('.vc-cm');
  document.addEventListener('focusin', (e) => {
    if (inside(e.target) || menuOpen()) return;
    clear(); ribbon.closePeek();
  });
  document.addEventListener('pointerdown', (e) => { armed = menuTap = false; if (!launcher.contains(e.target)) clear(); }, true);
  window.addEventListener('wheel', () => { armed = menuTap = false; }, { capture: true, passive: true });
  for (const ev of ['blur', 'resize']) window.addEventListener(ev, () => { armed = menuTap = false; clear(); });
  return { start, clear, get active() { return !!hints; } };
}
