// Dokunmatik komut paleti ve seçenek çipleri. Ayrıntı: docs/features/touch-palette.md
// Saf mantık src/touch/palette.js'te (tests/touch-palette.test.js).
//
// Komut paleti: aranabilir komut listesi (WAI-ARIA APG combobox + listbox). Türkçe duyarlı arama (İ/ı, ç/ğ/ö/ş/ü, aksan),
// tutarlı sıralama, son kullanılanlar. İnceleme modunda (body.review-mode ya da VCREVIEW=1) yalnız salt okunur komutlar.
// Seçenek çipleri: etkin komutun istemindeki [K=Kapat / R=Referans] seçenekleri komut satırının üstünde dokunulabilir
// düğme olur; yanında Enter (bitir) ve Esc (iptal) çipleri. Yalnız dokunmatik arayüzde (body.touch-ui) ya da
// VCOPTCHIPS=1 iken görünür; masaüstünde fare ile düzen değişmez.
//
// Komutlar: KOMUTARA / KOMUTPALETI / CMDPALETTE (paleti açar). Değişken: VCOPTCHIPS (0 otomatik, 1 her zaman, 2 hiçbir zaman).
// Veri: son kullanılan komut kimlikleri yalnız tarayıcı deposunda (voltcad.touchpalette.recent) tutulur; ağa çıkmaz.
import { registerCommand, registerAction, registerSysvar, getSysvar, registerInit, registerLispInstaller, registry, getHost } from '../ext-api.js';
import { runButton } from '../cmdundo.js';
import { COMMANDS } from '../editor.js';
import { t, tn, N_ } from '../i18n.js';
import { hintFirst } from '../cmdline/wordhints.js';
import { resolveCommand } from '../editor.js';
import { buildEntries, searchEntries, createReviewFilter, parsePromptOptions, chipAction, pushRecent, parseRecent } from '../touch/palette.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const RECENT_KEY = 'voltcad.touchpalette.recent';
const MAX_RESULTS = 50;

// Çekirdek komut açıklamaları: main.js CMD_DESC ile aynı metinler (çevirileri ortak). main.js bu birimde değişmez.
// N_: Türkçe kaynak metin (her arayüz dilinde Türkçe adla da aranabilsin); ekranda t() ile çevrilmiş hâli gösterilir.
const CORE_SRC = Object.freeze({
  line: N_('Çizgi'), pline: N_('Polyline'), rect: N_('Dikdörtgen'), circle: N_('Daire'), arc: N_('Yay (3 nokta)'), text: N_('Yazı'), cloud: N_('Revizyon bulutu'), note: N_('Revizyon notu'),
  move: N_('Taşı'), copy: N_('Kopyala'), rotate: N_('Döndür'), scale: N_('Ölçekle'), mirror: N_('Aynala'), offset: N_('Ötele'), trim: N_('Kırp'), extend: N_('Uzat'), fillet: N_('Yuvarla / köşe'),
  explode: N_('Parçala'), array: N_('Dizi'), matchprop: N_('Özellik eşle'), erase: N_('Sil'), dist: N_('Mesafe'), area: N_('Alan'), areapick: N_('İç noktadan alan'), hatch: N_('Tarama'),
  block: N_('Blok oluştur'), insert: N_('Blok ekle'), plot: N_('Ölçekli PDF'), panel: N_('Pano cetveli / tek hat'), dimlin: N_('Doğrusal ölçü'), dimal: N_('Hizalı ölçü'),
  delcon: N_('Kısıtlama sil'), dynblock: N_('Dinamik blok'), mview: N_('Görünüm penceresi'), layoutnew: N_('Yeni pafta'),
  arraypolar: N_('Dairesel dizi'), dimarc: N_('Yay uzunluğu ölçüsü'), dimord: N_('Koordinat ölçüsü'),
  view3d: N_('3B görünüm'), ellipse: N_('Elips'), spline: N_('Spline'), polygon: N_('Çokgen'), chamfer: N_('Pah kır'), dimrad: N_('Yarıçap ölçüsü'), dimdia: N_('Çap ölçüsü'), dimang: N_('Açısal ölçü'), dimstyle: N_('Ölçü stili'), table: N_('Tablo'), xattach: N_('Dış referans (XREF)'), aliasedit: N_('Komut takma adları'),
  zoomext: N_('Tümünü göster'), stretch: N_('Esnet'), break: N_('Kopar'), join: N_('Birleştir'), overkill: N_('Çift nesneleri sil'), purge: N_('Kullanılmayanları temizle'), undo: N_('Geri al'), redo: N_('Yinele'), image: N_('Resim / taranmış PDF altlık'), light: N_('Aydınlatma hesabı'),
  'gc:HOR': N_('Yatay kısıtlama'), 'gc:VER': N_('Düşey kısıtlama'), 'gc:PAR': N_('Paralel kısıtlama'), 'gc:PERP': N_('Dik kısıtlama'), 'gc:EQ': N_('Eşit kısıtlama'), 'gc:COIN': N_('Çakışık kısıtlama'), 'gc:FIX': N_('Sabit kısıtlama'), 'gc:CONC': N_('Eşmerkezli kısıtlama'), 'gc:LEN': N_('Uzunluk kısıtlaması'), 'gc:RAD': N_('Yarıçap kısıtlaması'),
  touchpalette: N_('Komut paleti'), touchui: N_('Dokunmatik arayüz'), touchaudit: N_('Dokunma hedefi denetimi'),
});
const coreLabels = () => Object.fromEntries(Object.entries(CORE_SRC).map(([k, v]) => [k, t(v)]));
const extraLabels = () => ({ APPLOAD: t('LISP yükle'), SCRIPT: t('Betik çalıştır'), PDFIMPORT: t('PDF içe aktar'), LISP: t('LISP konsolu') });
const SOURCE_LABEL = () => ({ core: '', ext: '', menu: t('menü'), lisp: t('LISP komutu') });

let lispRef = null;
registerLispInstaller((l) => { lispRef = l; });

let reviewPolicy = { allow: [], deny: [] };
/**
 * inceleme-modu birimi için: inceleme modunda paletin ek olarak izin vereceği / yasaklayacağı komutlar
 * (araç adı, takma ad ya da girdi kimliği). Varsayılan RET politikası değişmez.
 */
export function setPaletteReviewPolicy({ allow = [], deny = [] } = {}) { reviewPolicy = { allow: [...allow], deny: [...deny] }; }
/** İnceleme modu açık mı: body.review-mode sınıfı ya da VCREVIEW=1 (değişken inceleme-modu biriminde tanımlanır). */
export function isReviewMode() {
  if (HAS_DOM && document.body?.classList.contains('review-mode')) return true;
  return Number(getSysvar('VCREVIEW', 0)) === 1;
}

/** Güncel komut tablolarından palet girdileri (her açılışta yeniden: eklentiler sonradan komut kaydedebilir). */
export function currentEntries() {
  const host = getHost();
  let lisp = [];
  try { lisp = lispRef ? [...lispRef.globals.keys()].map((s) => s.name).filter((n) => n.startsWith('C:')) : []; } catch { lisp = []; }
  return buildEntries({
    core: COMMANDS, ext: registry.commands, labels: coreLabels(), labelsSrc: CORE_SRC, menu: registry.menu, lisp,
    userAliases: host?.app?.aliases || {}, extraLabels: extraLabels(),
  });
}

function storage() { try { return HAS_DOM ? window.localStorage : null; } catch { return null; } }
function loadRecent() { return parseRecent(storage()?.getItem(RECENT_KEY)); }
function saveRecent(list) { try { storage()?.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* kota: yok say */ } }

/** Girdiyi çalıştırır (inceleme modunda yasaksa reddeder). */
export function runEntry(entry) {
  const H = getHost();
  if (!entry || !H) return false;
  if (isReviewMode() && !createReviewFilter(reviewPolicy)(entry)) {
    H.toast?.(t('İnceleme modunda bu komut kullanılamaz: {cmd}', { cmd: entry.primary || entry.label }), true);
    return false;
  }
  saveRecent(pushRecent(loadRecent(), entry.id));
  if (entry.action) { try { entry.action(); } catch (err) { H.toast?.(t('Komut çalıştırılamadı: {msg}', { msg: err.message }), true); } return true; }
  if (H.editor) runButton(H.editor, entry.primary);
  return true;
}

// ------------------------------------------------------------------ CSS (yalnız bu birimin öğeleri)
const CSS = `
.tp-open, .tp-chips { display: none; }
body.touch-ui .tp-open, body.tp-chips-force .tp-open { display: inline-flex; align-items: center; justify-content: center; flex: none; min-width: 44px; min-height: 44px; padding: 0 8px; }
body.tp-chips-off .tp-open { display: none; }
body.touch-ui .tp-chips:not([hidden]), body.tp-chips-force .tp-chips:not([hidden]) { display: flex; }
body.tp-chips-off .tp-chips { display: none !important; }
.tp-chips { grid-column: 1 / -1; gap: 6px; overflow-x: auto; padding: 2px 0 4px; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
.tp-chips::-webkit-scrollbar { display: none; }
.tp-chip { flex: none; min-width: 44px; min-height: 44px; padding: 0 12px; border-radius: 22px; border: 1px solid var(--line); background: var(--bg); color: var(--fg, inherit); font: inherit; white-space: nowrap; }
.tp-chip b { font-family: var(--font-mono); margin-right: 6px; color: var(--accent2); }
.tp-chip.tp-default { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.tp-chip:focus-visible, .tp-open:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tp-dlg { width: min(560px, calc(100vw - 16px)); max-height: min(70vh, 640px); padding: 0; border: 1px solid var(--line); border-radius: 12px; background: var(--bg2); color: inherit; margin-top: max(8vh, env(safe-area-inset-top, 0px)); }
.tp-dlg::backdrop { background: rgba(0,0,0,.45); }
.tp-dlg .tp-head { display: flex; gap: 8px; align-items: center; padding: 8px; border-bottom: 1px solid var(--line); }
.tp-dlg .tp-head h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; margin: 0; }
.tp-dlg .tp-input { flex: 1; min-height: 44px; font-size: 16px; padding: 6px 10px; }
.tp-dlg .tp-close { min-width: 44px; min-height: 44px; }
.tp-dlg .tp-list { list-style: none; margin: 0; padding: 4px; overflow-y: auto; max-height: calc(min(70vh, 640px) - 110px); }
.tp-dlg .tp-opt { display: flex; gap: 10px; align-items: center; min-height: 44px; padding: 4px 10px; border-radius: 8px; cursor: pointer; }
.tp-dlg .tp-opt[aria-selected="true"] { background: var(--primary); color: var(--on-primary); }
.tp-dlg .tp-opt b { font-family: var(--font-mono); min-width: 5.5em; }
.tp-dlg .tp-opt .tp-desc { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tp-dlg .tp-opt .tp-src { font-size: 11px; opacity: .7; }
.tp-dlg .tp-opt[aria-selected="true"] .tp-src { opacity: 1; }
.tp-dlg .tp-foot { padding: 6px 10px; font-size: 12px; opacity: .8; border-top: 1px solid var(--line); min-height: 1.5em; }
.tp-dlg .tp-empty { padding: 14px 10px; opacity: .8; }
@media (max-width: 560px) { .tp-dlg { margin-top: env(safe-area-inset-top, 8px); max-height: calc(100dvh - var(--kb-inset, 0px) - 16px); } }
`;

function injectCss() {
  if (!HAS_DOM || document.getElementById('touch-palette-css')) return;
  const el = document.createElement('style');
  el.id = 'touch-palette-css';
  el.textContent = CSS;
  const after = document.getElementById('touch-css') || document.querySelector('link[rel="stylesheet"]');
  if (after) after.after(el); else document.head.append(el);
}

// ------------------------------------------------------------------ değişken ve komutlar
let applyChipPref = () => {};
registerSysvar('VCOPTCHIPS', {
  type: 'int', init: 0, values: [0, 1, 2], scope: 'registry',
  desc: t('Seçenek çipleri ve komut paleti düğmesi: 0 otomatik (dokunmatik arayüzde), 1 her zaman, 2 hiçbir zaman'),
  onChange: () => applyChipPref(),
});

registerCommand(['KOMUTARA', 'KOMUTPALETI', 'CMDPALETTE'], 'touchpalette');
registerAction('touchpalette', () => { if (HAS_DOM) openPalette(); });

// ------------------------------------------------------------------ komut paleti (APG combobox + listbox, <dialog> içinde)
let dlg = null, input = null, list = null, foot = null;
let results = [], active = -1, entries = [];
let seq = 0;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c != null && c !== false) e.append(c);
  return e;
}

function buildDialog() {
  const id = 'tp' + ++seq;
  const titleId = id + '-title', listId = id + '-list', footId = id + '-foot';
  input = el('input', {
    class: 'tp-input', type: 'text', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': listId,
    'aria-labelledby': titleId, 'aria-describedby': footId, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go',
    placeholder: t('Komut ya da açıklama yazın (ör. daire, ÇİZGİ, olcu)'),
  });
  list = el('ul', { class: 'tp-list', id: listId, role: 'listbox', 'aria-labelledby': titleId });
  foot = el('div', { class: 'tp-foot', id: footId, 'aria-live': 'polite' });
  const close = el('button', { type: 'button', class: 'tp-close', 'aria-label': t('Kapat'), title: t('Kapat (Esc)'), onclick: () => closePalette() }, '×');
  dlg = el('dialog', { class: 'tp-dlg', 'aria-labelledby': titleId },
    el('div', { class: 'tp-head' }, el('h2', { id: titleId }, t('Komut paleti')), input, close), list, foot);
  input.addEventListener('input', () => refresh());
  input.addEventListener('keydown', onKey);
  // seçenek etkinleştirme: dokunma / tıklama (işaretçi listeden çıkarsa iptal edilmiş sayılır: click olayı gelmez)
  list.addEventListener('click', (e) => {
    const li = e.target.closest?.('[role="option"]');
    if (!li) return;
    choose(Number(li.dataset.i));
  });
  list.addEventListener('pointerdown', (e) => { if (e.target.closest?.('[role="option"]')) e.preventDefault(); }); // odak girdide kalsın
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); closePalette(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closePalette(); }); // arka plana dokunma
  document.body.append(dlg);
}

function setActive(i) {
  const n = results.length;
  active = n ? ((i % n) + n) % n : -1;
  for (const li of list.children) li.setAttribute('aria-selected', String(Number(li.dataset.i) === active));
  const cur = active >= 0 ? list.querySelector(`[data-i="${active}"]`) : null;
  if (cur) { input.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView?.({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
}

function refresh() {
  const review = isReviewMode();
  const filter = review ? createReviewFilter(reviewPolicy) : null;
  const q = input.value;
  results = hintFirst(entries, searchEntries(entries, q, { limit: MAX_RESULTS, recent: loadRecent(), filter }), q, resolveCommand, filter);
  const srcName = SOURCE_LABEL();
  list.replaceChildren(...results.map(({ entry }, i) => el('li', {
    id: list.id + '-o' + i, role: 'option', class: 'tp-opt', 'data-i': i, 'aria-selected': 'false',
  }, el('b', {}, entry.primary || '·'), el('span', { class: 'tp-desc' }, entry.label || entry.aliases.slice(1, 4).join(', ')),
  srcName[entry.source] ? el('span', { class: 'tp-src' }, srcName[entry.source]) : null)));
  if (!results.length) list.append(el('li', { class: 'tp-empty', role: 'presentation' }, t('Eşleşen komut yok')));
  input.setAttribute('aria-expanded', String(results.length > 0));
  const hidden = review ? entries.length - (filter ? entries.filter(filter).length : entries.length) : 0;
  const parts = [tn('{n} komut', '{n} komut', results.length, { n: results.length })];
  if (review && hidden) parts.push(tn('İnceleme modu: {n} komut gizlendi', 'İnceleme modu: {n} komut gizlendi', hidden, { n: hidden }));
  foot.textContent = parts.join(' · ');
  setActive(results.length ? 0 : -1);
}

function onKey(e) {
  if (e.isComposing) return;
  switch (e.key) {
    case 'ArrowDown': e.preventDefault(); setActive(active + 1); break;
    case 'ArrowUp': e.preventDefault(); setActive(active - 1); break;
    case 'PageDown': e.preventDefault(); setActive(Math.min(results.length - 1, active + 8)); break;
    case 'PageUp': e.preventDefault(); setActive(Math.max(0, active - 8)); break;
    case 'Enter': e.preventDefault(); if (active >= 0) choose(active); break;
    case 'Escape': // APG: önce temizle, boşsa kapat
      e.preventDefault(); e.stopPropagation();
      if (input.value) { input.value = ''; refresh(); } else closePalette();
      break;
    default: break;
  }
}

function choose(i) {
  const r = results[i];
  if (!r) return;
  closePalette(false);
  runEntry(r.entry);
}

let returnFocus = null;
export function openPalette(initial = '') {
  if (!HAS_DOM) return;
  injectCss();
  if (!dlg) buildDialog();
  entries = currentEntries();
  returnFocus = document.activeElement;
  input.value = initial;
  refresh();
  if (!dlg.open) { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } }
  input.focus();
}

export function closePalette(restore = true) {
  if (!dlg) return;
  if (dlg.open) { try { dlg.close(); } catch { dlg.removeAttribute('open'); } }
  if (restore) { try { (returnFocus && returnFocus.isConnected ? returnFocus : getHost()?.renderer?.canvas)?.focus?.(); } catch { /* yok say */ } }
  else { try { getHost()?.renderer?.canvas?.focus?.(); } catch { /* yok say */ } }
  returnFocus = null;
}

// ------------------------------------------------------------------ seçenek çipleri
let chipsBar = null;

function renderChips() {
  if (!chipsBar) return;
  const H = getHost();
  const ed = H?.editor;
  const busy = !!(ed && (ed.tool || ed.pendingCommand || ed.lispSelect));
  if (!busy) { chipsBar.hidden = true; chipsBar.replaceChildren(); return; }
  const prompt = document.getElementById('cmdPrompt')?.textContent || '';
  const btn = (label, key, onclick, cls = '') => el('button', { type: 'button', class: 'tp-chip' + cls, onclick, 'aria-label': key ? `${label} (${key})` : label }, key ? el('b', {}, key) : null, label);
  // Ü1.2: yapılandırılmış istemde seçenekler istemin kendisinden (metin ayrıştırmadan); evrensel anahtar sözcük gönderilir
  const structured = typeof ed.promptOptions === 'function' ? ed.promptOptions() : [];
  const options = structured.length ? structured : parsePromptOptions(prompt, { defaultWords: [t('varsayılan')] }).options;
  const kids = structured.length
    ? structured.map((o) => btn(o.label, o.short, () => ed.chooseKeyword(o.submit), o.isDefault ? ' tp-default' : ''))
    : options.map((o) => btn(o.label, o.key, () => onChip(o), o.isDefault ? ' tp-default' : ''));
  if (kids.length) kids[options.findIndex((o) => o.isDefault)]?.setAttribute('aria-describedby', chipsBar.id + '-def');
  kids.push(btn(t('Bitir'), '↵', () => { ed.enter(); }));
  kids.push(btn(t('İptal'), 'Esc', () => { ed.cancel(); }));
  chipsBar.replaceChildren(...kids, el('span', { id: chipsBar.id + '-def', hidden: true }, t('varsayılan seçenek')));
  chipsBar.hidden = false;
}

function onChip(opt) {
  const H = getHost();
  const a = chipAction(opt);
  if (!a || !H) return;
  const ci = document.getElementById('cmdInput');
  if (a.type === 'fill') { if (ci) { ci.value = a.text; ci.focus(); try { ci.setSelectionRange(a.text.length, a.text.length); } catch { /* yok say */ } } return; }
  H.editor?.input(a.text);
}

registerInit(() => {
  if (!HAS_DOM) return;
  const bottom = document.querySelector('.bottom');
  const form = document.getElementById('cmdForm');
  const promptEl = document.getElementById('cmdPrompt');
  if (!bottom || !form || !promptEl || bottom.dataset.touchPalette) return;
  bottom.dataset.touchPalette = '1';
  injectCss();

  chipsBar = el('div', { class: 'tp-chips', id: 'tpChips', role: 'toolbar', 'aria-label': t('Komut seçenekleri'), hidden: true });
  bottom.prepend(chipsBar);
  const openBtn = el('button', { type: 'button', class: 'tp-open', 'aria-label': t('Komut paleti'), title: t('Komut paleti (KOMUTARA)'), 'aria-haspopup': 'dialog', onclick: () => openPalette() }, '⌕');
  form.prepend(openBtn);

  applyChipPref = () => {
    const v = Number(getSysvar('VCOPTCHIPS', 0));
    document.body.classList.toggle('tp-chips-force', v === 1);
    document.body.classList.toggle('tp-chips-off', v === 2);
  };
  applyChipPref();

  // İstem her değiştiğinde (araç başlangıcı, seçenek, adım) çipleri yeniden kur
  // İstem bir adımda birkaç kez değişebilir: tek görevde toplanır. (rAF değil: gizli sekmede rAF durur, çipler bayat kalırdı.)
  let pending = 0;
  const schedule = () => { if (pending) return; pending = setTimeout(() => { pending = 0; renderChips(); }, 0); };
  new MutationObserver(schedule).observe(promptEl, { childList: true, characterData: true, subtree: true });
  renderChips();
});
