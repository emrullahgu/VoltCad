// Klavye ve ekran okuyucu ortak işleri: son girişin klavye mi fare mi olduğu, ok tuşlu düğme grupları, F6 ile bölge
// değiştirme, üst çubuktaki açılır menüler ve #dlg pencereleri. Ayrıntı: docs/features/menuler.md "Klavye".
import { t } from '../i18n.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

// ---------------------------------------------------------------- giriş türü
let keyLast = false, keyFocus = false, away = null, lastKey = '';
if (HAS_DOM && window.addEventListener && document.addEventListener) {
  window.addEventListener('keydown', (e) => { keyLast = true; lastKey = e?.key || ''; }, true);
  document.addEventListener('pointerdown', () => { keyLast = false; keyFocus = false; }, true);
  document.addEventListener('focusin', (e) => { keyFocus = away?.el === e.target ? away.was : keyLast; away = null; }, true);
  window.addEventListener('blur', () => { away = { el: document.activeElement, was: keyFocus }; }); // Alt+Tab dönüşünde aynı öğe eski türünü korur
}
const CONTROL = 'button, summary, a, [role="button"], [role="tab"], [role="menuitem"]';
/**
 * Pencere fareyle kapatılınca tarayıcı odağı önceki yazı alanına (komut satırı) geri verir ama imleci orada kurmaz:
 * alan odakta görünür, yazılan harfler kaybolur. Seçim aynı yere yeniden yazılınca imleç alana döner.
 */
export function restoreCaret(el) {
  if (!el?.matches?.('input, textarea') || el.selectionStart == null) return false; // number vb. alanlarda seçim yoktur
  el.setSelectionRange(el.selectionStart, el.selectionEnd, el.selectionDirection || 'none');
  return true;
}
if (HAS_DOM && document.addEventListener) document.addEventListener('close', () => restoreCaret(document.activeElement), true); // 'close' köpürmez: yakalama evresi
/** Ctrl ve ⌘ basılı değil (Alt olabilir: tuş ipuçlarında Alt basılı tutulabilir) */
export const noCtrl = (e) => !e.ctrlKey && !e.metaKey;
/** Ctrl, ⌘ ve Alt basılı değil: gezinme tuşları değiştiricili basışı uygulama kısayollarına bırakır */
const plainKey = (e) => noCtrl(e) && !e.altKey;
/**
 * Enter / Boşluk odaktaki düğmenin mi: yalnız düğmeye klavyeyle gelindiyse. Fareyle tıklanan araç düğmesi odakta kalsa da
 * Boşluk ve Enter komutundur (son komutu yineler).
 */
export const ownsActivation = (a) => keyFocus && !!a?.matches?.(CONTROL);
/** Son basılan tuş. Bu modül öteki dinleyicilerden önce yüklenir: olayı durduran kısayollar da görülür */
export const lastKeyDown = () => lastKey;
/** Gezinme tuşları (Tab, oklar) arayüzün mü: menü açık ya da klavyeyle gelinen bir düğme odakta (dinamik giriş, yakalama adayları) */
export const uiHasKeys = () => HAS_DOM && (!!document.querySelector?.('.vc-cm') || ownsActivation(document.activeElement));
/** Menü klavyeyle bir düğmeden mi açılıyor (odak menüye geçmeli) */
export const keyboardOpener = () => (HAS_DOM && keyLast && document.activeElement?.matches?.(CONTROL) ? document.activeElement : null);

// ---------------------------------------------------------------- ok tuşlu gruplar
const visible = (e) => !e.disabled && (typeof e.getClientRects !== 'function' || e.getClientRects().length > 0);
/** Ok yönündeki en yakın dikdörtgen; yoksa -1. Fiziksel yön kullanılır: sağdan sola yazımda da doğrudur */
export function nearest(rects, i, key) {
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight', sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  const [lo, hi, a0, a1] = horizontal ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
  const c = rects[i], mid = (r) => (r[lo] + r[hi]) / 2;
  let best = -1, cost = Infinity;
  rects.forEach((r, k) => {
    const d = (mid(r) - mid(c)) * sign;
    if (k === i || d <= 1) return;
    const gap = Math.max(0, r[a0] - c[a1], c[a0] - r[a1]); // çapraz yöndeki açıklık
    const side = Math.abs(r[a0] + r[a1] - c[a0] - c[a1]) / 2; // eşit uzaklıkta hizalı olan
    const v = d + gap * 4 + side * 0.1;
    if (v < cost) { cost = v; best = k; }
  });
  return best;
}
/**
 * Grup tek Tab durağı olur; içinde ok tuşları, Home ve End ile gezilir (WAI-ARIA toolbar).
 * @param {{root: HTMLElement, items: () => HTMLElement[], up?: () => boolean}} o  up: ilk satırdan yukarı çıkış
 */
export function arrowGroup(o) {
  let last = null;
  const list = () => o.items().filter(visible);
  /** Tab durağı her zaman görünen bir düğmedir */
  function refresh() {
    const L = list();
    if (!L.length) return;
    const stop = L.includes(document.activeElement) ? document.activeElement : L.includes(last) ? last : L[0];
    for (const b of o.items()) b.setAttribute('tabindex', b === stop ? '0' : '-1');
  }
  /** @returns {boolean} tuş kullanıldı mı */
  function key(e) {
    if (!plainKey(e) || e.shiftKey) return false;
    const L = list(), i = L.indexOf(e.target);
    if (i < 0) return false;
    let k;
    if (e.key === 'Home') k = 0;
    else if (e.key === 'End') k = L.length - 1;
    else if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) k = nearest(L.map((b) => b.getBoundingClientRect()), i, e.key);
    else return false;
    e.preventDefault(); e.stopPropagation();
    if (k >= 0) { last = L[k]; refresh(); last.focus(); last.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } else if (e.key === 'ArrowUp') o.up?.();
    return true;
  }
  o.root.addEventListener('focusin', (e) => { if (o.items().includes(e.target)) { last = e.target; refresh(); } });
  window.addEventListener('keydown', (e) => { if (e.key === 'Tab') refresh(); }, true); // gizlenen düğme durak kalmasın
  refresh();
  return { refresh, key };
}

// ---------------------------------------------------------------- bölgeler (F6)
const TABBABLE = 'button, input, select, textarea, summary, a, [tabindex]';
/** Ekrandaki bölgeler, okuma sırasıyla: { root, target } */
export function regions(canvas) {
  const out = [];
  const add = (root, target = null) => {
    if (!root || !visible(root)) return;
    const f = target || [...root.querySelectorAll(TABBABLE)].find((e) => e.getAttribute('tabindex') !== '-1' && visible(e));
    if (f) out.push({ root, target: f });
  };
  const q = (s) => document.querySelector(s);
  add(q('.topbar')); add(q('.vc-chrome')); add(q('#toolbar'));
  if (canvas) out.push({ root: canvas, target: canvas });
  for (const s of document.querySelectorAll('.dock-stack')) {
    const inner = s.querySelector('.dock-body');
    add(s, inner && [...inner.querySelectorAll(TABBABLE)].find((e) => e.getAttribute('tabindex') !== '-1' && visible(e)));
  }
  for (const s of document.querySelectorAll('.dock-strip')) add(s);
  add(q('.dock-rail'));
  if (q('#panel')?.classList.contains('open')) add(q('#panel'));
  if (!q('#cmdForm')?.closest('.dock-stack')) add(q('#cmdForm'), q('#cmdInput')); // palet olarak yerleşikse yukarıda sayıldı
  add(q('.bottom .status'));
  return out;
}
export function moveRegion(canvas, dir) {
  const L = regions(canvas), a = document.activeElement;
  if (!L.length) return null;
  let i = L.findIndex((r) => r.root.contains(a));
  if (i < 0) i = L.findIndex((r) => r.target === canvas); // odak boştaysa çizimden başlanır
  const next = L[(i + dir + L.length) % L.length].target;
  next.focus();
  return next;
}
/** Masaüstü: F6 / Shift+F6. Tarayıcıda F6 tarayıcının kendi bölge tuşudur, dokunulmaz */
export function installRegionKeys({ canvas, blocked }) {
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F6' || !plainKey(e) || e.defaultPrevented || blocked()) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) moveRegion(canvas, e.shiftKey ? -1 : 1);
  }, true);
}

// ---------------------------------------------------------------- üst çubuk açılır menüleri (.menu > düğme + .menu-list)
/** Açılan listenin ekran yeri: düğmenin altı, pencere içinde. Üst çubuk yatay kayar (overflow) ve taşan öğeyi keser; liste bu yüzden position: fixed */
export function topMenuPlace({ btn, width, vw, vh, rtl = false, gap = 4, pad = 8 }) {
  const left = Math.max(pad, Math.min(rtl ? btn.right - width : btn.left, vw - width - pad)), top = btn.bottom + gap;
  return { left: Math.round(left), top: Math.round(top), maxHeight: Math.max(80, Math.floor(vh - top - pad)) };
}
export function installTopMenus(root) {
  const btnOf = (w) => w.querySelector('button'), rows = (w) => [...w.querySelectorAll('.menu-list button')].filter(visible);
  const wraps = [...root.querySelectorAll('.menu')];
  const place = (w) => {
    const L = w.querySelector('.menu-list'), b = btnOf(w); if (!w.classList.contains('open') || !b.getBoundingClientRect) return;
    const p = topMenuPlace({ btn: b.getBoundingClientRect(), width: L.offsetWidth || 220, vw: window.innerWidth, vh: window.innerHeight, rtl: document.documentElement?.dir === 'rtl' });
    Object.assign(L.style, { left: p.left + 'px', right: 'auto', top: p.top + 'px', maxHeight: p.maxHeight + 'px' });
  };
  const paint = (w) => { btnOf(w).setAttribute('aria-expanded', String(w.classList.contains('open'))); place(w); };
  const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver((l) => l.forEach((m) => paint(m.target)));
  const again = () => wraps.forEach(place);
  root.addEventListener('scroll', again); window.addEventListener?.('resize', again);
  for (const w of wraps) {
    btnOf(w).setAttribute('aria-haspopup', 'menu'); paint(w);
    w.querySelector('.menu-list').setAttribute('role', 'menu');
    for (const b of w.querySelectorAll('.menu-list button')) { b.setAttribute('role', 'menuitem'); b.setAttribute('tabindex', '-1'); }
    watch?.observe(w, { attributes: true, attributeFilter: ['class'] });
    const show = (on) => { w.classList.toggle('open', on); paint(w); };
    // klavyeyle seçilen öğe: odak işten önce düğmeye döner. Yoksa açılan pencere kapanınca gizlenmiş öğeye dönemez, odak kaybolur
    w.addEventListener('click', (e) => { if (!e.detail && e.target?.closest?.('.menu-list button')) btnOf(w).focus(); }, true);
    btnOf(w).addEventListener('click', (e) => { if (!e.detail && w.classList.contains('open')) rows(w)[0]?.focus(); }); // Enter / Boşluk ile açıldı
    w.addEventListener('keydown', (e) => {
      const L = rows(w), i = L.indexOf(e.target), onBtn = btnOf(w) === e.target, done = () => { e.preventDefault(); e.stopPropagation(); };
      if (onBtn && e.key === 'ArrowDown') { done(); show(true); rows(w)[0]?.focus(); } else if (e.key === 'Escape' && w.classList.contains('open')) { done(); show(false); btnOf(w).focus(); }
      else if (i < 0) return;
      else if (e.key === 'ArrowDown') { done(); L[(i + 1) % L.length].focus(); } else if (e.key === 'ArrowUp') { done(); L[(i - 1 + L.length) % L.length].focus(); }
      else if (e.key === 'Home') { done(); L[0].focus(); } else if (e.key === 'End') { done(); L.at(-1).focus(); }
      else if (e.key === 'Tab') { btnOf(w).focus(); show(false); } // Tab düğmeden sonraki öğeye geçer
    });
  }
}

// ---------------------------------------------------------------- sekmeler (dar düzendeki yan panel)
/** Etkinliği .active sınıfıyla tutulan sekme satırı: rol, seçili durumu, tek Tab durağı ve ok tuşları */
export function installTabs(root, sel) {
  if (!root) return;
  const all = () => [...root.querySelectorAll(sel)];
  const paint = () => {
    const L = all(), on = L.find((b) => b.classList.contains('active')) || L[0];
    const set = (b, k, v) => { if (b.getAttribute(k) !== v) b.setAttribute(k, v); };
    for (const b of L) { set(b, 'role', 'tab'); set(b, 'aria-selected', String(b === on)); set(b, 'tabindex', b === on ? '0' : '-1'); }
  };
  root.setAttribute('role', 'tablist');
  if (typeof MutationObserver !== 'undefined') new MutationObserver(paint).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  root.addEventListener('keydown', (e) => {
    const L = all(), i = L.indexOf(e.target), rtl = document.documentElement?.dir === 'rtl', n = L.length;
    const k = { ArrowRight: i + (rtl ? -1 : 1), ArrowLeft: i + (rtl ? 1 : -1), Home: 0, End: n - 1 }[e.key];
    if (i < 0 || k == null || !plainKey(e)) return;
    e.preventDefault(); e.stopPropagation();
    const b = L[(k + n) % n];
    b.click(); paint(); b.focus();
  });
  paint();
}

// ---------------------------------------------------------------- aç / kapa düğmeleri
/** Durumu yalnız renkle (sınıf) gösterilen düğmelerde aria-pressed'i sınıfa eşler. Menü açan düğmeler atlanır */
export function installPressed(root, sel, cls) {
  if (!root) return;
  const paint = () => {
    for (const b of root.querySelectorAll(sel)) {
      if (b.getAttribute('aria-haspopup')) continue;
      const v = String(b.classList.contains(cls));
      if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v);
    }
  };
  if (typeof MutationObserver !== 'undefined') new MutationObserver((l) => { if (l.some((m) => m.type === 'attributes' || [...m.addedNodes].some((n) => n.nodeType === 1))) paint(); }) // koordinat yazısı her fare hareketinde değişir: atlanır
    .observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  paint();
  return paint;
}

// ---------------------------------------------------------------- paletlerden çizime dönüş
const FIELD = /^(INPUT|SELECT|TEXTAREA)$/;
/**
 * Palette Esc odağı çizime verir. Yarım yazılmış alanda dokunmaz: odak çıkınca 'change' istenmeyen değeri uygulardı.
 * Komut sürerken Esc komutundur (main.js). Kendi Esc'i olan bileşenler olayı durdurur.
 * @param {{busy: () => boolean, leave: () => void}} o
 */
export function installPaletteEscape({ busy, leave }) {
  let at = null, was = '';
  document.addEventListener('focusin', (e) => { at = e.target; was = at?.value; }, true);
  document.addEventListener('change', (e) => { if (e.target === at) was = at.value; }, true); // uygulanmış değer yarım sayılmaz (Enter, listeden seçim)
  document.addEventListener('keydown', (e) => {
    const a = e.target;
    if (e.key !== 'Escape' || e.defaultPrevented || !plainKey(e) || busy() || !a?.closest?.('.dock-stack, #panel') || a.closest('#cmdForm') || a.isContentEditable) return;
    if (FIELD.test(a.tagName) ? a !== at || a.value !== was : !keyFocus) return; // fareyle tıklanan düğmede Esc eskisi gibi seçimi bırakır
    e.preventDefault(); e.stopPropagation(); // main.js seçimi bırakmasın
    leave();
  });
}

// ---------------------------------------------------------------- pencereler (#dlg)
/**
 * Pencere adını ekran okuyucuya başlığından verir; kutuda Enter birincil düğmeye basar. Gönder düğmesi olmayan tek kutulu
 * formda tarayıcı Enter'da pencereyi yanıtsız kapatıyordu: yazılan değer kayboluyordu. Birincil düğmesi yalnız "Kapat" olan
 * pencerede (hesap, rapor) ve tabloda Enter değeri uygular, pencere açık kalır.
 */
export function installDialogKeys(dlg) {
  const name = () => {
    const x = dlg.querySelector('h2, h3');
    if (!x) { dlg.removeAttribute('aria-labelledby'); return; }
    if (!x.id) x.id = 'dlgTitle';
    dlg.setAttribute('aria-labelledby', x.id);
  };
  if (typeof MutationObserver !== 'undefined') new MutationObserver(name).observe(dlg, { childList: true, subtree: true });
  /** Yazılanı uygular ('change'); içerik yeniden çizildiyse odak aynı sıradaki kutuya döner */
  const commit = (f) => {
    const list = () => [...dlg.querySelectorAll('input, select, textarea')], i = list().indexOf(f);
    f.blur?.();
    if (dlg.open) (f.isConnected ? f : list()[i])?.focus?.();
  };
  dlg.addEventListener('keydown', (e) => {
    const f = e.target;
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || !plainKey(e) || e.shiftKey || f.tagName !== 'INPUT' || f.closest('.dcl') || !dlg.open) return; // kutunun kendi Enter'ı pencereyi yanıtladıysa ikinci kez basılmaz
    if (!dlg.querySelector('.actions .btn.primary')) return;
    const type = f.getAttribute('type');
    if (['file', 'button', 'submit', 'reset', 'color', 'image'].includes(type)) return; // Enter bu öğelerin kendi işini yapar
    e.preventDefault();
    if (e.repeat || f.getAttribute('aria-expanded') === 'true') return; // pencereyi açan Enter basılı kalınca pencere yanıtlanmasın
    // pencerenin düğme satırı sonuncudur; içerideki bölümlerin birincil düğmelerine basılmaz
    const main = () => [...([...dlg.querySelectorAll('.actions')].at(-1)?.querySelectorAll('.btn.primary') || [])].at(-1), first = main();
    // tabloda satır doldururken, arama kutusunda ve yalnız "Kapat" olan pencerede Enter pencereyi kapatmaz
    if (!first || first.textContent.trim() === t('Kapat') || type === 'search' || f.closest('table') || f.closest('[role="grid"]')) { commit(f); return; }
    f.blur?.(); // 'change' işleyicileri düğmeden önce çalışsın
    const b = main();
    if (b && !b.disabled) b.click();
    const a = document.activeElement;
    if (dlg.open && f.isConnected && (!a || a === document.body || a === dlg)) f.focus?.(); // değer reddedildi, pencere açık: odak kutuda kalır
  });
}
