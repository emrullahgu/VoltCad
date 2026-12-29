// Ü5.9 — Çizim sekmeleri: çubuk, kısayollar, komutlar, kurtarma penceresi, son oturum. Mantık src/tabs/*.js (DOM'suz).
// Ayrıntı ve "yeni durum eklemek" kuralı: docs/features/dosya-sekmeleri.md
//
// Komutlar (AutoCAD adı / Türkçe):
//   FILETAB / FILETABCLOSE (SEKMECUBUGU / SEKMECUBUGUGIZLE)     CLOSEALL (TUMUNUKAPAT)   CLOSEALLOTHER (DIGERLERINIKAPAT)
//   SAVEALL (filecmds.js; registry.saveAllDrawings buradan)   NEXTDRAWING / PREVDRAWING (SONRAKICIZIM / ONCEKICIZIM)       RESTORESESSION (SONOTURUM)
// Değişkenler: FILETABSTATE (salt okunur, AutoCAD), FILETABPREVIEW (0/1 önizleme), TABRESTORE (0/1 son oturumu kendiliğinden aç)
import { registry, registerCommand, registerAction, registerMenuItem, registerInit, registerSysvar, getSysvar, getHost, tabsHeld, holdTabs } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t, tn, numLocale } from '../i18n.js';
import { isMac } from '../platform.js';
import { showMenu } from './ctxmenu.js';
import { recoveredName } from '../savesafe.js';
import { abortable } from '../ui/dialogs.js';
import { createTabs } from '../tabs/manager.js';
import { revertProjects } from '../tabs/projects.js';
import { recordBytes } from '../bigjson.js';
import { tabLabels, tabShortcut, shortcutLabels } from '../tabs/model.js';
import { idbReady, storageState } from '../storageready.js';
import { finishTextEditors } from '../text/editorui.js';
import { holdSession, orphanRecords, parseSession, PATHS_KEY, HANDLES } from '../tabs/session.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const SHOW_KEY = 'voltcad.filetab';
const desktop = () => (HAS_DOM && window.desktop) || null;
const toast = (m, err) => getHost()?.toast?.(m, err);
const store = (() => { try { return globalThis.localStorage || null; } catch { return null; } })();
let M = null, strip = null, host = null, shown = store?.getItem?.(SHOW_KEY) !== '0', sig = '', queued = false, drag = null, last = { files: [], active: null }, restored = false;

registerSysvar('FILETABSTATE', { type: 'int', readOnly: true, desc: t('Çizim sekmesi çubuğu (0 gizli, 1 görünür)'), get: () => (shown ? 1 : 0) });
registerSysvar('FILETABPREVIEW', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('Çizim sekmesinin üzerinde beklerken önizleme göster (1 açık)') });
registerSysvar('TABRESTORE', { type: 'int', init: 0, values: [0, 1], scope: 'registry', desc: t('Açılışta son oturumdaki çizimleri kendiliğinden aç (1 açık)') });

// Eylemler söz DÖNDÜRMEZ: editor.run dönen sözü "süren komut" sayar ve sekme geçişi kendi kendini beklerdi
const need = (fn) => () => { if (M) Promise.resolve(fn(M)).catch((err) => { console.error(err); toast(err.message, true); }); else toast(t('Bu ortamda çizim sekmeleri yok.')); };
const def = (names, id, fn) => { registerCommand(names, id); registerAction(id, need(fn)); };
def(['FILETAB', 'SEKMECUBUGU', 'SEKMEÇUBUĞU'], 'filetabshow', () => setShown(true));
def(['FILETABCLOSE', 'SEKMECUBUGUGIZLE', 'SEKMEÇUBUĞUGİZLE'], 'filetabhide', () => setShown(false));
def(['NEXTDRAWING', 'SONRAKICIZIM', 'SONRAKİÇİZİM'], 'filetabnext', (m) => m.step(1));
def(['PREVDRAWING', 'ONCEKICIZIM', 'ÖNCEKİÇİZİM'], 'filetabprev', (m) => m.step(-1));
def(['CLOSEALL', 'TUMUNUKAPAT', 'TÜMÜNÜKAPAT'], 'closeall', (m) => m.closeMany(m.visible()));
def(['CLOSEALLOTHER', 'DIGERLERINIKAPAT', 'DİĞERLERİNİKAPAT'], 'closeallother', (m) => m.closeMany(m.visible().filter((x) => x !== m.active)));
def(['RESTORESESSION', 'SONOTURUM'], 'restoresession', () => restoreSession(true));
registerMenuItem({ label: t('Tüm çizimleri kaydet — SAVEALL'), kbd: 'SAVEALL', run: () => getHost().editor.run('SAVEALL') });
registerMenuItem({ label: t('Diğer çizimleri kapat — CLOSEALLOTHER'), kbd: 'CLOSEALLOTHER', run: () => getHost().editor.run('CLOSEALLOTHER') });
registerMenuItem({ label: t('Son oturumdaki çizimleri aç — SONOTURUM'), kbd: 'SONOTURUM', run: () => getHost().editor.run('RESTORESESSION') });

function setShown(on) { shown = on; try { store?.setItem(SHOW_KEY, on ? '1' : '0'); } catch { /* yok say */ } sig = ''; paint(); }

const CSS = `
.ft-host { display: grid; grid-template-rows: auto minmax(0, 1fr); grid-template-columns: minmax(0, 1fr); min-height: 0; min-width: 0; }
body.clean-screen > .ft-host { grid-row: 2; }
.ft-strip { display: flex; align-items: stretch; height: 28px; background: var(--bg2); border-bottom: 1px solid var(--line); min-width: 0; user-select: none; font-size: 12px; }
.ft-strip.hidden { display: none; }
.ft-list { display: flex; align-items: stretch; overflow-x: auto; min-width: 0; scrollbar-width: none; }
.ft-list::-webkit-scrollbar { display: none; }
.ft-tab { display: flex; align-items: center; gap: 4px; padding: 0 4px 0 10px; max-width: 240px; min-width: 60px; flex: 0 0 auto; border-inline-end: 1px solid var(--line); color: var(--muted); cursor: pointer; border-top: 2px solid transparent; }
.ft-tab:hover { background: var(--bg3); color: var(--fg); }
.ft-tab.on { background: var(--bg); color: var(--fg); border-top-color: var(--accent); }
.ft-tab.drag { opacity: .6; }
.ft-tab:focus-visible, .ft-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ft-tab .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ft-tab .d { color: var(--accent2); font-weight: 700; }
.ft-x, .ft-btn { background: none; border: 0; color: inherit; cursor: pointer; border-radius: 4px; font: inherit; }
.ft-x { width: 20px; height: 20px; line-height: 18px; opacity: .65; }
.ft-x:hover { opacity: 1; background: var(--line); }
.ft-btn { flex: 0 0 auto; min-width: 28px; color: var(--muted); font-size: 15px; }
.ft-btn:hover { color: var(--fg); background: var(--bg3); }
.ft-prev { position: fixed; z-index: 70; padding: 8px; background: var(--bg2); color: var(--fg); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.4); font-size: 12px; max-width: 260px; pointer-events: none; }
.ft-prev canvas { display: block; width: 240px; border-radius: 4px; margin-bottom: 6px; background: #1b1f24; }
.ft-prev .p { color: var(--muted); word-break: break-all; }
@media (pointer: coarse) { .ft-strip { height: 38px; } .ft-x { width: 32px; height: 32px; } .ft-btn { min-width: 40px; } }
@media print { .ft-strip, .ft-prev { display: none !important; } }
`;

// ---------------------------------------------------------------- çubuk
const labels = () => tabLabels(M.tabs, M.info);
function paint() { if (queued || !HAS_DOM) return; queued = true; setTimeout(() => { queued = false; render(); }, 0); }
function render() {
  if (!strip || drag?.on) return;
  const list = M.visible(), L = labels();
  const s = JSON.stringify([shown, list.map((x) => [x.id, L.get(x), !!x.doc.dirty, x === M.active, M.info(x).path, !!registry.changedOnDisk?.(M.info(x).path)])]);
  if (s === sig) return;
  sig = s;
  hidePreview();
  strip.classList.toggle('hidden', !shown || !list.length);
  const { h } = host, k = shortcutLabels(!desktop(), isMac()), box = strip.querySelector('.ft-list');
  const hadFocus = box.contains(document.activeElement);
  box.replaceChildren(...list.map((x) => {
    const on = x === M.active, dirty = !!x.doc.dirty, name = L.get(x);
    const el = h('div', { class: 'ft-tab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': on ? 'true' : 'false', tabindex: on ? '0' : '-1', 'data-tab-id': String(x.id),
      'aria-label': dirty ? t('{name} — kaydedilmemiş değişiklik var', { name }) : name, title: getSysvar('FILETABPREVIEW', 1) ? null : M.info(x).path || name },
    h('span', { class: 'n', dir: 'auto' }, name), dirty ? h('span', { class: 'd', 'aria-hidden': 'true' }, '*') : null,
    registry.changedOnDisk?.(M.info(x).path) ? h('span', { class: 'd', role: 'img', title: t('Dosya diskte değişti'), 'aria-label': t('Dosya diskte değişti') }, '⟳') : null,
    h('button', { class: 'ft-x', type: 'button', tabindex: '-1', title: t('Kapat') + (on ? ` (${k.close})` : ''), 'aria-label': t('{name} çizimini kapat', { name }) }, '×'));
    return el;
  }));
  const cur = box.querySelector('.ft-tab.on');
  cur?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  if (hadFocus) cur?.focus();
}
const tabOf = (e) => { const el = e.target.closest?.('.ft-tab'); return el ? M.tabs.find((x) => String(x.id) === el.dataset.tabId) : null; };
const go = (p) => Promise.resolve(p).catch((err) => { console.error(err); toast(err.message, true); });
const activate = (x) => go(M.switchTo(x).then((ok) => { if (ok) host.$('#cad')?.focus?.(); }));

async function copyPath(x) {
  const i = M.info(x), text = i.path || i.name;
  try { await navigator.clipboard.writeText(text); toast(t('Kopyalandı: {text}', { text })); } catch { toast(t('Kopyalanamadı: {text}', { text }), true); }
}
function openMenu(tab, x, y, focus = false) {
  const core = host.tabCore, list = M.visible(), i = list.indexOf(tab), k = shortcutLabels(!desktop(), isMac());
  hidePreview();
  showMenu(x, y, [
    { label: t('Yeni çizim'), kbd: k.new, run: () => host.editor.run('QNEW') },
    { label: t('Aç…'), kbd: 'Ctrl+O', run: () => host.app.fileOps.open() },
    '-',
    { label: t('Kaydet'), disabled: !tab, run: () => go(M.saveTab(tab)) },
    { label: t('Tümünü kaydet'), disabled: !M.anyDirty(), run: () => host.editor.run('SAVEALL') },
    '-',
    { label: t('Kapat'), kbd: tab === M.active ? k.close : '', disabled: !tab, run: () => go(M.closeTab(tab)) },
    { label: t('Diğerlerini kapat'), disabled: !tab || list.length < 2, run: () => go(M.closeMany(list.filter((q) => q !== tab))) },
    { label: t('Tümünü kapat'), disabled: !list.length, run: () => go(M.closeMany(list)) },
    '-',
    { label: t('Tam dosya yolunu kopyala'), disabled: !tab || !M.info(tab).path, run: () => go(copyPath(tab)) },
    { label: t('Sola taşı'), disabled: !tab || i <= 0, run: () => M.move(tab, i - 1) },
    { label: t('Sağa taşı'), disabled: !tab || i >= list.length - 1, run: () => M.move(tab, i + 1) },
  ].map((it) => (it === '-' ? it : { ...it, id: it.label })), { focus, title: tab ? M.info(tab).name : t('Çizim sekmeleri') });
}
function openList(ev) {
  const r = ev.currentTarget.getBoundingClientRect(), L = labels();
  showMenu(r.left, r.bottom, M.visible().map((x) => ({ label: L.get(x) + (x.doc.dirty ? ' *' : ''), id: 'tab' + x.id, checked: x === M.active, run: () => activate(x) })), { focus: true, title: t('Açık çizimler') });
}

// sürükleyerek sıralama: öğe yerinde taşınır, bırakınca listeye işlenir
function startDrag(e, tab) {
  const el = e.target.closest('.ft-tab'), box = el.parentElement;
  drag = { x: e.clientX, on: false };
  const mv = (ev) => {
    if (!drag.on) { if (Math.abs(ev.clientX - drag.x) < 6) return; drag.on = true; el.classList.add('drag'); hidePreview(); }
    const others = [...box.children].filter((q) => q !== el), rtl = getComputedStyle(box).direction === 'rtl';
    const before = others.find((q) => { const r = q.getBoundingClientRect(), m = r.left + r.width / 2; return rtl ? ev.clientX > m : ev.clientX < m; }) || null;
    if (el.nextSibling !== before) box.insertBefore(el, before);
  };
  const up = (ev) => {
    for (const [k, f] of evs) window.removeEventListener(k, f, true);
    const moved = drag?.on; drag = null;
    el.classList.remove('drag');
    if (!moved) return;
    sig = '';
    if (ev.type === 'pointerup') M.move(tab, [...box.children].indexOf(el));
    paint();
    const eat = (c) => { c.preventDefault(); c.stopPropagation(); }; // bırakmanın ardından gelen tık sekmeyi etkinleştirmesin
    window.addEventListener('click', eat, true);
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
  };
  const evs = [['pointermove', mv], ['pointerup', up], ['pointercancel', up]];
  for (const [k, f] of evs) window.addEventListener(k, f, true);
}

// önizleme: sekmeden çıkarken alınan küçük görüntü (yeniden çizim yapılmaz)
function thumb() {
  const c = host?.renderer?.canvas;
  if (!HAS_DOM || !c?.width || !c.height || M?.isBlank()) return null;
  const o = document.createElement('canvas');
  o.width = 240; o.height = Math.max(60, Math.min(200, Math.round((240 * c.height) / c.width)));
  const g = o.getContext?.('2d');
  if (!g) return null;
  g.drawImage(c, 0, 0, o.width, o.height);
  return o;
}
let prev = null, prevTimer = 0;
function hidePreview() { clearTimeout(prevTimer); prev?.remove(); prev = null; }
function showPreview(tab, el) {
  hidePreview();
  if (!el.isConnected || !getSysvar('FILETABPREVIEW', 1)) return;
  const { h } = host, i = M.info(tab), r = el.getBoundingClientRect();
  prev = h('div', { class: 'ft-prev', role: 'tooltip' }, (tab === M.active ? thumb() : tab.thumb) || null, h('b', { dir: 'auto' }, i.name), h('div', { class: 'p', dir: 'ltr' }, i.path || (desktop() ? t('Henüz kaydedilmedi') : '')), h('div', { class: 'p' }, tn('{n} nesne', tab.doc.items.size)));
  document.body.append(prev);
  const w = prev.offsetWidth || 260;
  prev.style.left = `${Math.max(4, Math.min(r.left, innerWidth - w - 4))}px`;
  prev.style.top = `${r.bottom + 4}px`;
}

function buildStrip() {
  const { h } = host, ws = document.querySelector('.workspace');
  if (!ws?.parentElement) return;
  document.head.append(h('style', { id: 'vc-ft-css' }, CSS));
  const k = shortcutLabels(!desktop(), isMac());
  strip = h('div', { class: 'ft-strip hidden' },
    h('div', { class: 'ft-list', role: 'tablist', 'aria-label': t('Açık çizimler') }),
    h('button', { class: 'ft-btn', type: 'button', title: `${t('Yeni çizim')} (${k.new})`, 'aria-label': t('Yeni çizim'), onclick: () => host.editor.run('QNEW') }, '+'),
    h('button', { class: 'ft-btn', type: 'button', style: 'margin-inline-start:auto', title: t('Açık çizimler'), 'aria-label': t('Açık çizimler'), 'aria-haspopup': 'menu', onclick: openList }, '▾'));
  // body ızgarasının satır sayısı değişmesin: çubuk + çalışma alanı tek satırdaki sarmalayıcıda
  const wrap = h('div', { class: 'ft-host' });
  ws.parentElement.insertBefore(wrap, ws);
  wrap.append(strip, ws);
  strip.addEventListener('pointerdown', (e) => {
    if (e.button === 1) { e.preventDefault(); return; } // otomatik kaydırma imleci çıkmasın
    const x = tabOf(e);
    if (x && e.button === 0 && !e.target.closest('.ft-x')) startDrag(e, x);
  });
  strip.addEventListener('click', (e) => { const x = tabOf(e); if (!x) return; if (e.target.closest('.ft-x')) go(M.closeTab(x)); else activate(x); });
  strip.addEventListener('auxclick', (e) => { if (e.button !== 1) return; const x = tabOf(e); if (x) { e.preventDefault(); go(M.closeTab(x)); } });
  strip.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  strip.addEventListener('dblclick', (e) => { if (!e.target.closest('.ft-tab, .ft-btn')) host.editor.run('QNEW'); });
  strip.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); openMenu(tabOf(e), e.clientX, e.clientY); });
  strip.addEventListener('wheel', (e) => { const b = strip.querySelector('.ft-list'); if (e.deltaY && b.scrollWidth > b.clientWidth) { b.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  strip.addEventListener('pointerover', (e) => { const el = e.target.closest?.('.ft-tab'); clearTimeout(prevTimer); if (!el || drag || e.pointerType === 'touch') { hidePreview(); return; } prevTimer = setTimeout(() => { const x = tabOf({ target: el }); if (x) showPreview(x, el); }, 500); });
  strip.addEventListener('pointerleave', hidePreview);
  strip.addEventListener('keydown', (e) => {
    const x = tabOf(e);
    if (!x) return;
    const els = [...strip.querySelectorAll('.ft-tab')], i = els.indexOf(e.target.closest('.ft-tab'));
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) els[(i + (getComputedStyle(strip).direction === 'rtl' ? -d : d) + els.length) % els.length]?.focus();
    else if (e.key === 'Home') els[0]?.focus();
    else if (e.key === 'End') els.at(-1)?.focus();
    else if (e.key === 'Enter' || e.key === ' ') activate(x);
    else if (e.key === 'Delete') go(M.closeTab(x));
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { const r = els[i].getBoundingClientRect(); openMenu(x, r.left, r.bottom, true); }
    else return;
    e.preventDefault(); e.stopPropagation();
  });
}

function onKey(e) {
  if (!M || modalOpen()) return;
  const a = tabShortcut(e, { web: !desktop(), mac: isMac() });
  if (!a) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (a === 'new') { if (commitEdits()) setTimeout(() => host.editor.run('NEW'), 0); else host.editor.run('NEW'); }
  else if (a === 'close') go(M.closeActive());
  else if (M.visible().length > 1) go(M.step(a === 'next' ? 1 : -1));
}

/** Palette / şeritte yazılmakta olan alan ve açık yazı düzenleyicisi sekme değişmeden bitirilir: değer yazıldığı çizime gider → açık yazı var mıydı */
function commitEdits() {
  const text = HAS_DOM && finishTextEditors() > 0;
  if (text) holdTabs(new Promise((r) => setTimeout(r, 0))); // yazı söz çözülünce eklenir: geçiş onu bekler
  const el = HAS_DOM ? document.activeElement : null;
  if (el && el.id !== 'cmdInput' && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !el.closest?.('dialog')) el.blur();
  return text;
}

// ---------------------------------------------------------------- pencereler
const modalOpen = () => HAS_DOM && !!document.querySelector('dialog[open]');
/** Sorulan çizim etkindir (closeTab / confirmQuit önce sekmesine geçer) → 'save' | 'discard' | null */
const askClose = async () => { dropNote(document.querySelector('#toast')); return (await host.app.fileOps.saver.askUnsaved()).k; };
let localNote = ''; // ekrandaki "yalnız bu bilgisayarda saklanır" bildirimi
/** Kapatma sorusu "kaydetmezseniz silinir" der: aynı veri için "saklanır" diyen bildirim onunla birlikte ekranda kalmaz; öbür uyarılar kalır */
export function dropNote(el, text = localNote) {
  const l = text && el?._lines?.find((x) => x.text === text);
  if (!l) return;
  l.node.remove(); el._lines = el._lines.filter((x) => x !== l);
  if (!el._lines.length) el.classList.remove('on');
}
const MEM = {
  heap: () => t('Açık çizimler belleğin büyük bölümünü kullanıyor. Kaydedip kullanmadığınız çizimleri kapatın.'),
  items: () => t('Açık çizimlerde çok sayıda nesne var; uygulama yavaşlayabilir. Kullanmadığınız çizimleri kapatın.'),
  tabs: () => t('Çok sayıda çizim açık. Kullanmadığınız çizimleri kapatmak belleği boşaltır.'),
};
const SAY = {
  saving: () => toast(t('Kayıt sürüyor; bitince devam edilecek.')),
  busy: () => toast(t('Süren işlem bitmeden başka çizime geçilemez.'), true),
  modal: () => toast(t('Dosya, açık pencere kapanınca açılacak.')),
  already: (name) => toast(t('{name} zaten açık; sekmesine geçildi.', { name })),
  project: () => toast(t('Pano projesi DXF dosyasına yazılmaz. Kaybolmaması için çizimi .vcad olarak kaydedin.'), true),
  projlocal: (list) => toast(localNote = t('DXF / DWG dosyasına yazılmaz: {list}. Yalnız bu bilgisayarda saklanır ve bu dosyayı yeniden açınca gelir. Antette görünen yazılar, çizim kaydedilince dosyaya da yazılır. Dosyayı taşıyacak ya da paylaşacaksanız çizimi .vcad olarak kaydedin.', { list: list.join(', ') }), true),
  projcarry: () => toast(t('Çizim açılmadan girilmiş pano verileri yeni çizime aktarıldı. Saklamak için çizimi .vcad olarak kaydedin.')),
  projfull: () => toast(t('Pano projesi bu cihazda saklanamadı (depolama dolu). Kaybolmaması için çizimi .vcad olarak kaydedin.'), true),
  recfail: () => toast(t('Kurtarma kaydı yazılamadı (depolama dolu olabilir). Çizimlerinizi kaydedin.'), true),
  memory: (why) => toast(MEM[why](), true),
};

/** Sahipsiz kurtarma kayıtları → {rows, del} seçim: 'open' | 'delete' | null (sonra sor) */
function askRecover(rows) {
  const { h, openDlg } = host, when = (r) => new Date(r.time).toLocaleString(numLocale());
  return openDlg((f, resolve, close) => {
    const cbs = rows.map(() => h('input', { type: 'checkbox', checked: true }));
    const done = (k) => () => { resolve({ k, list: rows.filter((_, i) => cbs[i].checked) }); close(); };
    f.append(h('h2', {}, t('Kurtarılabilir çizim bulundu')), h('p', {}, t('Uygulama kapanırken kaydedilmemiş değişiklikler vardı. İşaretli çizimler ayrı sekmelerde açılır.')),
      ...rows.map((r, i) => h('label', { class: 'chk', title: r.path || '' }, cbs[i], `${r.name || t('Adsız çizim')} — ${when(r)}`)),
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: done('delete') }, t('İşaretlileri sil')),
        h('button', { class: 'btn', type: 'button', onclick: done(null) }, t('Sonra sor')), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: done('open') }, t('Kurtar'))));
  });
}
/** Tarayıcı klasörü vermez: adıyla saklanmış pano verisi bu dosyanın mı → true | false (sonraki kayıt sorulur) | 'none' (hiçbiri) | null (yanıtsız). r: {t, p}; more: aynı adla kalan kayıt. Odak "Evet"te değildir: Enter başka çizimin panosunu yüklemesin */
function askProject(name, r, more = 0) {
  const { h, openDlg } = host, panels = r.p.list.map((p) => p?.name).filter(Boolean);
  return abortable(openDlg)((f, resolve, close) => {
    const b = (v, label, cls) => h('button', { class: cls, type: 'button', autofocus: v === (more ? 'none' : false), onclick: () => { resolve(v); close(); } }, label);
    f.append(h('h2', {}, t('Kayıtlı pano verisi')),
      h('p', {}, t('Bu tarayıcıda "{name}" adıyla saklanmış pano verisi var: {panels} ({when}). Başka klasördeki aynı adlı bir çizime ait olabilir. Açtığınız dosyanın verisi mi?', { name, panels: panels.slice(0, 6).join(', ') + (panels.length > 6 ? '…' : ''), when: new Date(r.t || 0).toLocaleString(numLocale()) })),
      h('div', { class: 'actions' }, b(more ? 'none' : false, t('Hayır, boş panoyla aç'), 'btn'), ...(more ? [b(false, t('Önceki kayda bak ({n} kayıt daha)', { n: more }), 'btn')] : []), b(true, t('Evet, bu dosyanın'), 'btn primary')));
  });
}
/** Dışa aktarılan kopyanın yolunda başka içerik var: saklanan proje bu dosyanın mı → true | false | null (dosya açılmaz). Odak "Hayır"dadır */
function askCopy(name, r) {
  const { h, openDlg } = host, panels = r.p.list.map((p) => p?.name).filter(Boolean);
  return abortable(openDlg)((f, resolve, close) => {
    const b = (v, label, cls) => h('button', { class: cls, type: 'button', autofocus: v === false, onclick: () => { resolve(v); close(); } }, label);
    f.append(h('h2', {}, t('Kayıtlı pano verisi')),
      h('p', {}, t('Bu bilgisayarda "{name}" adıyla dışa aktarılan kopyanın proje verisi saklı: {panels} ({when}). Dosyanın içeriği o zamandan beri değişmiş; başka bir çizim de olabilir. Açtığınız dosyanın verisi mi?', { name, panels: panels.slice(0, 6).join(', ') + (panels.length > 6 ? '…' : '') || t('öbür hesap ayarları ve sonuçları'), when: new Date(r.t || 0).toLocaleString(numLocale()) })),
      h('div', { class: 'actions' }, b(null, t('Vazgeç'), 'btn'), b(false, t('Hayır, boş panoyla aç'), 'btn'), b(true, t('Evet, bu dosyanın'), 'btn primary')));
  });
}
/** Depo durumu: 'wait' deneniyor · 'off' bu oturumda açılamadı (kalıcı uyarı; yalnız kullanıcı kapatır) · 'ready' uyarı kalkar */
function storageNotice(state) {
  if (!HAS_DOM) return;
  document.getElementById('recNotice')?.remove();
  if (state === 'ready') return;
  const { h } = host, off = state === 'off';
  document.body.append(h('div', { id: 'recNotice', class: 'rec-notice' + (off ? ' off' : ''), role: off ? 'alert' : 'status' },
    h('span', {}, off ? t('Kurtarma kayıtları açılamadı ve otomatik kurtarma bu oturumda kapalı. Önceki oturumdan kaydedilmemiş çiziminiz varsa silinmedi; programı kapatıp yeniden açınca kurtarılabilir. Bu oturumda çizimlerinizi sık sık kaydedin.')
      : t('Kurtarma kayıtlarına henüz ulaşılamıyor, yeniden deneniyor. Kaydedilmemiş çiziminiz varsa birazdan sorulacak.')),
    off ? h('button', { class: 'btn small', type: 'button', onclick: () => storageNotice('ready') }, t('Kapat')) : ''));
}
/** Depo açılana dek bekler; 1,5 sn'yi aşarsa kullanıcıya söylenir → açıldı mı */
async function storageOpen() {
  const slow = setTimeout(() => storageNotice('wait'), 1500);
  const ok = await idbReady();
  clearTimeout(slow);
  storageNotice(ok ? 'ready' : 'off');
  return ok;
}
/** Çöken süreç dosyaları birkaç saniye tutabilir: hemen yeniden açılışta depo ilk denemede açılmayabilir */
async function readOrphans(idb, tries = 5, pause = 1500) {
  for (let i = 1; ; i++) {
    try { return await orphanRecords(idb, { sid: M?.sid, locks: globalThis.navigator?.locks }); } catch (err) {
      if (i >= tries) { toast(t('Kurtarma kayıtları okunamadı ({msg}). Programı kapatıp yeniden açın.', { msg: err?.message || err }), true); throw err; }
      await new Promise((r) => setTimeout(r, pause));
    }
  }
}
async function recover() {
  if (storageState() === 'wait') offerSession(); // dosya yolları depoya bağlı değil
  if (await storageOpen()) await recoverAll(host.tabCore.idb()); // depo kapalıysa hiçbir kayda dokunulmaz
  if (!restored && getSysvar('TABRESTORE', 0) && M.isBlank()) await restoreSession(false);
  offerSession();
}
async function recoverAll(idb) {
  try {
    const rows = await readOrphans(idb);
    if (rows.length) {
      while (modalOpen()) await new Promise((r) => setTimeout(r, 300));
      const a = await askRecover(rows);
      for (const r of a?.k ? a.list : []) {
        if (a.k === 'delete') { if (store) revertProjects(store, r.base); await idb.del(r.key); continue; }
        const name = recoveredName(r.name || 'cizim', r.vcad ? 'vcad' : 'dxf');
        const before = M.active, had = M.info(before).name;
        await host.tabCore.openAny(name, recordBytes(r.vcad || r.dxf));
        const tab = M.active;
        if (M.info(tab).name !== name || (tab === before && had)) continue; // açılamadı: kayıt durur
        tab.doc.dirty = true; tab.rev++; tab.from = r.base || null;
        host.tabCore.titleChanged();
        // Hasarlı kaydın okunamayan bölümleri yeni kopyada yoktur. Eski kayıt yalnız eksiksiz aktarımda silinir.
        if (await M.writeRec(tab) && !tab.doc._damaged) await idb.del(r.key);
      }
    }
  } catch (err) { console.warn('Kurtarma', err); }
}

// ---------------------------------------------------------------- son oturum
let persistTimer = 0;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (!restored && M.isBlank()) return; // henüz çizim açılmadı: önceki liste dursun
    restored = true;
    const files = M.visible();
    if (desktop()) {
      const list = files.map((x) => ({ path: M.info(x).path, name: M.info(x).name })).filter((f) => f.path);
      try { store?.setItem(PATHS_KEY, JSON.stringify({ files: list, active: M.info(M.active).path })); } catch { /* yok say */ }
    } else {
      const list = files.map((x) => ({ name: M.info(x).name, handle: M.handleOf(x), on: x === M.active })).filter((f) => f.handle);
      host.tabCore.idb().put(HANDLES, list).catch(() => {});
    }
  }, 400);
}
async function restoreSession(manual) {
  const D = desktop(), core = host.tabCore, files = last.files;
  restored = true;
  document.getElementById('ftRestore')?.remove();
  if (!files.length) { if (manual) toast(t('Son oturumdan açılacak çizim yok.')); return; }
  const miss = [];
  for (const f of files) {
    try {
      if (D) { const r = await D.openPath(f.path); if (r?.data) await core.openAny(r.name, r.data, r.path); else miss.push(f.name || f.path); continue; }
      if ((await f.handle.queryPermission?.({ mode: 'read' })) !== 'granted' && (await f.handle.requestPermission?.({ mode: 'read' })) !== 'granted') { miss.push(f.name); continue; }
      await core.openFile(await f.handle.getFile(), f.handle);
    } catch { miss.push(f.name || f.path); }
  }
  const back = D ? M.byPath(last.active) : null;
  if (back) await M.switchTo(back);
  if (miss.length) toast(t('Bulunamayan ya da izin verilmeyen çizimler: {list}', { list: miss.join(', ') }), true);
}
/** Başlangıç ekranında "Son oturumu aç" bağlantısı (kendiliğinden açılmaz) */
function offerSession() {
  const box = document.querySelector('.empty-card');
  if (!box || !last.files.length || restored || document.getElementById('ftRestore')) return;
  box.append(host.h('button', { id: 'ftRestore', class: 'btn small', type: 'button', style: 'margin-top:10px', title: last.files.map((f) => f.name || f.path).join('\n'), onclick: () => go(restoreSession(true)) }, tn('Son oturumdaki {n} çizimi aç', last.files.length)));
}

// ---------------------------------------------------------------- kurulum
export function init(H) {
  if (!H?.tabCore || !H.modelDoc?.on) return null; // görüntüleyici / testler: tek belge
  host = H;
  M = createTabs({
    H, sysvars: SYSVARS, docStates: () => registry.docStates, held: tabsHeld, modalOpen, ask: askClose, telling: () => HAS_DOM && !!document.querySelector('#toast.on'), say: (k, d) => SAY[k]?.(d), store, idb: HAS_DOM && globalThis.indexedDB ? () => H.tabCore.idb() : null, storageOk: () => storageState() === 'ready',
    newDrawingName: t('Yeni çizim.dxf'), fileReady: () => registry.fileReady?.(), handleOf: (st) => registry.filePlatform?.openHandle?.(st), fileIdOf: (st) => registry.filePlatform?.fileId?.(st), openingId: () => registry.filePlatform?.openingId?.(), askProject, askCopy, thumb, commitEdits,
    changed: (why) => { paint(); if (why !== 'mark') persist(); },
  });
  registry.saveAllDrawings = async () => { const n = await M.saveAll(); if (n || !M.anyDirty()) toast(n ? tn('{n} çizim kaydedildi', n) : t('Kaydedilmemiş çizim yok')); return n; }; // SAVEALL: src/ext/filecmds.js
  registry.fileTabs = { ...M, recover, get active() { return M.active; } };
  H.onActiveDoc((k, info) => M.onDoc(k, info));
  return M;
}
if (HAS_DOM) {
  registerInit((H) => {
    if (!init(H)) return;
    last = desktop() ? parseSession(store?.getItem(PATHS_KEY)) : last;
    if (!desktop() && globalThis.indexedDB) setTimeout(() => H.tabCore.idb().get(HANDLES).then((l) => { if (!restored && Array.isArray(l)) { last = { files: l.filter((f) => f?.handle), active: null }; } }).catch(() => {}), 0); // main.js henüz çalışıyor: IDB sonra tanımlanır
    idbReady().then((ok) => { if (ok) holdSession(navigator.locks, M.sid); }); // Web Locks da kota veritabanını açar: depo serbest kalmadan dokunulmaz (src/storageready.js)
    buildStrip();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pagehide', () => M.keepProject());
    desktop()?.onExternalChange?.((ev) => { // ana süreç: oturum kapanıyor / yavaş ağdan dosya okunuyor
      if (ev?.kind === 'flush') M.flush().catch((err) => console.warn('Kurtarma kaydı', err));
      else if (ev?.kind === 'opening') toast(t('{name} okunuyor…', { name: String(ev.path).split(/[\\/]/).pop() }));
    });
    const every = (ms, fn) => setInterval(() => { try { fn(); } catch (err) { console.warn('Kurtarma kaydı', err); } }, ms);
    every(1000, () => M.recTick()); // kurtarma kaydı: ne zaman yazılacağına src/tabs/manager.js karar verir
    every(15000, () => M.keepProject());
    paint();
  });
}
export const _test = { get M() { return M; }, get strip() { return strip; }, render, onKey, commitEdits, recover, storageNotice, readOrphans, restoreSession };
