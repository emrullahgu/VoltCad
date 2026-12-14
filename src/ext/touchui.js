// Dokunmatik kabuk: alt sayfa (telefon), yan çekmece örtüsü (tablet), güvenli alan, yazılım klavyesi payı,
// ≥ 44 px dokunma hedefleri. Ayrıntı: docs/features/touch-shell.md
// Saf mantık src/touch/sheet.js'te (tests/touch-sheet.test.js). Temel 900/560 px düzeni style.css'te (statik);
// dokunmatik eklemeler src/touch/touch.css'te, bu modül onu style.css bağlantısının hemen ardına ekler.
//
// Komutlar: DOKUNMATIK / TOUCHUI (otomatik → açık → kapalı döngüsü), DOKUNHEDEF / TOUCHAUDIT (≥ 44 px denetimi).
// Değişken: VCTOUCHUI (0 otomatik: birincil işaretçi kaba ise, 1 her zaman, 2 hiçbir zaman; kullanıcı tercihi).
import { registerCommand, registerAction, registerSysvar, getSysvar, setSysvar, registerInit, getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import {
  createSheet, sheetReducer, sheetHeight, detentHeights, createVelocityTracker, keyboardInset, isKeyboardOpen,
  layoutMode, resolveTouchUi, auditTargets, sheetSpace, revealEvent, createActivationGuard, MIN_TARGET_PX,
} from '../touch/sheet.js';

// touch.css metni (Vite: ?inline). Node testlerinde import.meta.glob yoktur → boş.
let CSS = '';
try { CSS = Object.values(import.meta.glob('../touch/touch.css', { query: '?inline', import: 'default', eager: true }))[0] || ''; } catch { CSS = ''; }

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

/** touch.css'i style.css bağlantısının hemen ardına ekler (yoksa head sonuna). Modül değerlendirilirken çalışır. */
function injectCss() {
  if (!HAS_DOM || !CSS || document.getElementById('touch-css')) return;
  const el = document.createElement('style');
  el.id = 'touch-css';
  el.textContent = CSS;
  const anchor = document.querySelector('link[rel="stylesheet"]');
  if (anchor) anchor.after(el); else document.head.append(el);
}
injectCss();

const PREF_LABEL = () => [t('Dokunmatik arayüz: otomatik'), t('Dokunmatik arayüz: açık'), t('Dokunmatik arayüz: kapalı')];

let apply = () => {};
registerSysvar('VCTOUCHUI', {
  type: 'int', init: 0, values: [0, 1, 2], scope: 'registry',
  desc: t('Dokunmatik arayüz: 0 otomatik (birincil işaretçi dokunmatikse), 1 her zaman, 2 hiçbir zaman'),
  onChange: () => apply(),
});

registerCommand(['DOKUNMATIK', 'TOUCHUI'], 'touchui');
registerAction('touchui', () => {
  const next = (Number(getSysvar('VCTOUCHUI', 0)) + 1) % 3;
  setSysvar('VCTOUCHUI', next);
  getHost()?.toast?.(PREF_LABEL()[next]);
});

registerCommand(['DOKUNHEDEF', 'TOUCHAUDIT'], 'touchaudit');
registerAction('touchaudit', () => {
  if (!HAS_DOM) return;
  const r = runAudit();
  const H = getHost();
  if (r.ok) H?.toast?.(t('Dokunma hedefi denetimi: {checked} hedefin tümü ≥ {min} px', { checked: r.checked, min: MIN_TARGET_PX }));
  else {
    H?.toast?.(t('Dokunma hedefi denetimi: {checked} hedeften {n} tanesi {min} px altında', { checked: r.checked, n: r.fails.length, min: MIN_TARGET_PX }), true);
    console.table?.(r.fails.slice(0, 50));
  }
});

/** Görünür etkileşimli öğelerin boyutlarını denetler (üst çubuk, araç çubuğu, panel, alt çubuk). */
function runAudit() {
  const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role="button"], [role="tab"]';
  const roots = ['.topbar', '#toolbar', '#panel .tabs', '#panel .tab-body:not(.hidden)', '.bottom', '.layout-tabs'];
  const items = [];
  const seen = new Set();
  for (const r of roots) for (const el of document.querySelectorAll(sel.split(',').map((x) => `${r} ${x.trim()}`).join(', '))) {
    if (seen.has(el) || !el.isConnected) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const b = el.getBoundingClientRect();
    const id = el.id ? '#' + el.id : (el.getAttribute('aria-label') || el.title || el.className || el.tagName).toString().slice(0, 40);
    items.push({ id, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 });
  }
  return auditTargets(items, MIN_TARGET_PX);
}

// ------------------------------------------------------------------ kabuk kurulumu (yalnız tarayıcıda)

registerInit(() => {
  if (!HAS_DOM) return;
  const body = document.body, root = document.documentElement;
  const panel = document.getElementById('panel');
  const topbar = document.querySelector('.topbar');
  const bottom = document.querySelector('.bottom');
  if (!panel || !topbar || !bottom || panel.dataset.touchShell) return;
  panel.dataset.touchShell = '1';

  const coarseMq = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
  let st = createSheet(0);
  let mode = 'desktop';
  let kb = 0;
  let syncing = false;

  // Tutamak: dokun = döngü (peek → yarım → tam), sürükle = boyutlandır, ↑/↓ = adım, Esc = kapat.
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'sheet-handle';
  panel.prepend(handle);
  // Çekmece örtüsü (tablet)
  const scrim = document.createElement('div');
  scrim.className = 'touch-scrim';
  scrim.setAttribute('aria-hidden', 'true');
  body.append(scrim);
  scrim.addEventListener('click', () => panel.classList.remove('open'));

  const DETENT_LABEL = () => ({ peek: t('Panel: küçük'), half: t('Panel: yarım'), full: t('Panel: tam') });
  const handleLabel = t('Paneli boyutlandır (dokunun ya da sürükleyin; ↑/↓ tuşları)');

  function measure() {
    root.style.setProperty('--tb-h', topbar.offsetHeight + 'px');
    root.style.setProperty('--bt-h', bottom.offsetHeight + 'px');
  }

  function space() {
    const vh = window.innerHeight;
    return sheetSpace({ viewportHeight: vh, topbar: topbar.offsetHeight, bottom: bottom.offsetHeight, keyboard: kb });
  }

  function render() {
    const sheet = mode === 'phone';
    if (sheet) {
      syncing = true;
      panel.classList.toggle('open', st.open);
      syncing = false;
      // kapalıyken son nokta yüksekliği korunur: açılış/kapanış yalnız kayma (transform) olur
      const hh = st.open || st.drag ? sheetHeight(st) : detentHeights(st.space, st.cfg)[st.detent];
      panel.style.setProperty('--sheet-h', Math.max(0, Math.round(hh || 0)) + 'px');
      panel.dataset.detent = st.detent;
      body.classList.toggle('sheet-dragging', !!st.drag);
      handle.setAttribute('aria-expanded', String(st.open && st.detent !== 'peek'));
      handle.setAttribute('aria-label', handleLabel + ' — ' + DETENT_LABEL()[st.detent]);
      handle.title = handleLabel;
    } else {
      delete panel.dataset.detent;
      body.classList.remove('sheet-dragging');
    }
    body.classList.toggle('panel-open', panel.classList.contains('open'));
  }

  const dispatch = (ev) => { st = sheetReducer(st, ev); render(); };

  function updateKeyboard() {
    const vv = window.visualViewport;
    const inset = keyboardInset(window.innerHeight, vv);
    const on = mode !== 'desktop' || body.classList.contains('touch-ui') ? isKeyboardOpen(inset) : false;
    kb = on ? inset : 0;
    root.style.setProperty('--kb-inset', kb + 'px');
    body.classList.toggle('kb-open', on);
  }

  apply = function applyShell() {
    const coarse = !!coarseMq?.matches;
    mode = layoutMode({ width: window.innerWidth });
    body.classList.toggle('lay-phone', mode === 'phone');
    body.classList.toggle('lay-tablet', mode === 'tablet');
    body.classList.toggle('sheet-mode', mode === 'phone');
    body.classList.toggle('touch-ui', resolveTouchUi(getSysvar('VCTOUCHUI', 0), coarse));
    measure();
    updateKeyboard();
    if (mode === 'phone') {
      // Panel dışarıdan (Panel düğmesi, sekme kısayolu) açık bırakılmışsa durumu ona eşitle.
      st = sheetReducer(st, { type: 'resize', space: space() });
      const isOpen = panel.classList.contains('open');
      if (isOpen !== st.open) st = sheetReducer(st, isOpen ? { type: 'open', detent: st.detent === 'peek' ? 'half' : undefined } : { type: 'close' });
    }
    render();
  };

  // Dışarıdan .open değişimi (main.js: Panel düğmesi, showTab) → durum makinesine.
  new MutationObserver(() => {
    if (syncing) return;
    const isOpen = panel.classList.contains('open');
    if (mode === 'phone' && isOpen !== st.open) {
      dispatch(isOpen ? { type: 'open', detent: st.detent === 'peek' ? 'half' : undefined } : { type: 'close' });
    } else body.classList.toggle('panel-open', isOpen);
  }).observe(panel, { attributes: true, attributeFilter: ['class'] });

  // Küçük durumda sekme gövdesi gizlidir. Sekme değişimi (showTab: sekmeye dokunma, araç çubuğu '@' düğmeleri,
  // çift tıklamayla Özellik, Ctrl+F, APPLOAD/LISP) ya da sekme gövdesinde odak → sayfa yarıma açılır.
  const reveal = () => { const ev = revealEvent({ mode, open: st.open, detent: st.detent }); if (ev) dispatch(ev); };
  new MutationObserver((recs) => {
    if (recs.some((r) => r.target.classList?.contains('tab-body') && !r.target.classList.contains('hidden'))) reveal();
  }).observe(panel, { attributes: true, attributeFilter: ['class'], subtree: true });
  panel.addEventListener('focusin', (e) => { if (e.target?.closest?.('.tab-body')) reveal(); });
  // Etkin sekmeye yeniden dokunma sınıf değiştirmez (gözlemci tetiklenmez): doğrudan aç.
  panel.querySelector('.tabs')?.addEventListener('click', reveal);

  // Sürükleme (Pointer Events; fare, kalem, parmak)
  const vt = createVelocityTracker(100);
  const guard = createActivationGuard();
  let pid = null;
  handle.addEventListener('pointerdown', (e) => {
    if (mode !== 'phone' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    pid = e.pointerId;
    try { handle.setPointerCapture(pid); } catch { /* yok say */ }
    vt.reset(); vt.push(e.timeStamp, e.clientY);
    st = sheetReducer(st, { type: 'resize', space: space() });
    dispatch({ type: 'dragStart', y: e.clientY });
    e.preventDefault();
  });
  handle.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid || !st.drag) return;
    vt.push(e.timeStamp, e.clientY);
    dispatch({ type: 'dragMove', y: e.clientY });
  });
  const endDrag = (e, cancel) => {
    if (e.pointerId !== pid) return;
    pid = null;
    try { handle.releasePointerCapture(e.pointerId); } catch { /* yok say */ }
    if (cancel) dispatch({ type: 'dragCancel' });
    else { vt.push(e.timeStamp, e.clientY); guard.pointerHandled(e.timeStamp); dispatch({ type: 'dragEnd', y: e.clientY, vy: vt.velocity() }); }
  };
  handle.addEventListener('pointerup', (e) => endDrag(e, false));
  handle.addEventListener('pointercancel', (e) => endDrag(e, true));
  // İşaretçi dokunması dragEnd'de işlendi; ardından gelen click yutulur. İşaretçi olayı olmadan gelen click
  // (Enter/Boşluk, VoiceOver/TalkBack çift dokunma, Switch Control, sesle denetim) döngüyü çalıştırır.
  handle.addEventListener('click', (e) => { if (guard.shouldActivate(e.timeStamp) && mode === 'phone') dispatch({ type: 'cycle' }); });
  handle.addEventListener('keydown', (e) => {
    if (mode !== 'phone') return;
    if (e.key === 'ArrowUp') { e.preventDefault(); dispatch({ type: 'step', dir: 1 }); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); dispatch({ type: 'step', dir: -1 }); }
    else if (e.key === 'Home') { e.preventDefault(); dispatch({ type: 'snap', detent: 'full' }); }
    else if (e.key === 'End') { e.preventDefault(); dispatch({ type: 'snap', detent: 'peek' }); }
  });

  // Esc: dar düzende panel içindeyken (yazı alanı dışında) paneli kapatır.
  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || mode === 'desktop') return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    panel.classList.remove('open');
  });

  // Yeniden boyutlanma, yön değişimi, klavye (VisualViewport), çubuk yükseklikleri
  let raf = 0;
  const schedule = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; apply(); }); };
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  coarseMq?.addEventListener?.('change', schedule);
  if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(schedule); ro.observe(topbar); ro.observe(bottom); }
  // Komut satırına odaklanınca klavye açılır: yerleşim tamamlanınca yeniden ölç
  document.getElementById('cmdInput')?.addEventListener('focus', () => setTimeout(schedule, 300));

  apply();
});
