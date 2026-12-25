// Ü5.1 — Dock yöneticisi kaydı: Modüller ve Hızlı hesap paletleri, palet komutları, Ctrl+0/1/2/3/8/9, sistem değişkenleri.
// Yerleşim mantığı src/ui/dock/model.js, DOM src/ui/dock/manager.js. Ayrıntı: docs/features/dock.md
//
// Komutlar (AutoCAD adı / Türkçe):
//   CLEANSCREENON / CLEANSCREENOFF (TEMIZEKRAN: aç-kapat)   COMMANDLINE / COMMANDLINEHIDE (KOMUTSATIRI / KOMUTSATIRIGIZLE)
//   HIDEPALETTES / SHOWPALETTES (PALETGIZLE / PALETGOSTER)  PROPERTIESCLOSE · LAYERCLOSE · TOOLPALETTESCLOSE · ADCCLOSE · QCCLOSE
//   MODULLER (MODULES)   PALETDUZENI (DOCKRESET: varsayılan düzen)   PALETSAYDAMLIK (PALETTETRANSPARENCY)
// main.js: app.dock.mount({render}) uygulama hazır olunca çağrılır; showTab dock açıkken app.dock.open'a gider.
import { registerCommand, registerAction, registerTab, registerInit, registerSysvar, registerMenuItem, getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import { isMac } from '../platform.js';
import { showMenu } from './ctxmenu.js';
import { createDock } from '../ui/dock/manager.js';
import { buildCatalog } from '../ui/dock/palettes.js';
import { renderModules, renderQuickCalc } from '../ui/dock/views.js';
import { shortcutAction, HOME_ID } from '../ui/dock/model.js';
import { alphaDialog } from '../ui/dock/alpha.js';
import { onThemeChange } from '../ui/theme.js';
import { api as cmdline } from './cmdline.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
export const DOCK_KEY = 'voltcad.dock';
const app = () => getHost()?.app;
const toast = (m, err) => getHost()?.toast?.(m, err);
let D = null, catalog = null;

// touch.css gibi: Vite ?inline; Node testlerinde boş
let CSS = '';
try { CSS = Object.values(import.meta.glob('../ui/dock/dock.css', { query: '?inline', import: 'default', eager: true }))[0] || ''; } catch { CSS = ''; }

function getCatalog() {
  return (catalog ||= buildCatalog([
    ...[...document.querySelectorAll('#panel .tab[data-tab]')].map((b) => ({ id: b.dataset.tab, label: b.textContent.trim() })),
    { id: HOME_ID, label: t('Komut') },
  ]));
}

registerTab({
  key: 'modules', label: t('Modüller'),
  render: (el) => renderModules(el, {
    catalog: getCatalog(), modules: app()?.menus?.modules?.() || null, canPin: !!D?.on, closedGroups: () => D?.layout.closedGroups || [],
    open: (id) => { if (D?.on) D.open(id); else if (id === HOME_ID) document.getElementById('cmdInput')?.focus(); else app()?.showTab?.(id); },
    isOpen: (id) => !!D?.on && D.isOpen(id), isPinned: (id) => !!D?.layout.pins.includes(id),
    togglePin: (id) => D?.togglePin(id), setGroup: (id, on) => D?.setGroup(id, on),
  }),
});
registerTab({
  key: 'quickcalc', label: t('Hızlı hesap'),
  render: (el) => renderQuickCalc(el, {
    apply: (v) => { // yalnız yazılır, gönderilmez: süren komuta da kullanıcı Enter'la verir (AutoCAD "Paste value to command line")
      const i = document.getElementById('cmdInput');
      if (!i) return;
      i.focus();
      i.setRangeText(v, i.selectionStart, i.selectionEnd, 'end'); // imlecin yerine ("@" yazılmışsa korunur)
      i.dispatchEvent(new Event('input', { bubbles: true }));
    },
  }),
});

// ---------------------------------------------------------------- komutlar
const need = (fn) => () => { if (D?.on) fn(D); else toast(t('Paletler dar ekranda taşınamaz; Panel düğmesini kullanın.')); };
const def = (names, id, fn) => { registerCommand(names, id); registerAction(id, fn); };
const isClean = () => HAS_DOM && document.body.classList.contains('clean-screen');
const setClean = (v) => {
  if (D) D.setClean(v); else if (HAS_DOM) document.body.classList.toggle('clean-screen', v);
  if (v) toast(t('Temiz ekran açık. Çıkmak için Ctrl+0 ya da CLEANSCREENOFF.'));
};
def(['CLEANSCREENON'], 'cleanscreenon', () => setClean(true));
def(['CLEANSCREENOFF'], 'cleanscreenoff', () => setClean(false));
def(['TEMIZEKRAN', 'TEMİZEKRAN'], 'cleanscreen', () => setClean(!isClean()));
def(['COMMANDLINE', 'KOMUTSATIRI'], 'commandline', need((d) => d.open(HOME_ID)));
def(['COMMANDLINEHIDE', 'KOMUTSATIRIGIZLE', 'KOMUTSATIRIGİZLE'], 'commandlinehide', need((d) => d.close(HOME_ID)));
def(['HIDEPALETTES', 'PALETGIZLE', 'PALETGİZLE'], 'hidepalettes', need((d) => d.setHideAll(true)));
def(['SHOWPALETTES', 'PALETGOSTER', 'PALETGÖSTER'], 'showpalettes', need((d) => d.setHideAll(false)));
def(['PROPERTIESCLOSE', 'OZELLIKLERKAPAT', 'ÖZELLİKLERKAPAT'], 'propertiesclose', need((d) => d.close('props')));
def(['LAYERCLOSE', 'KATMANPALETIKAPAT', 'KATMANPALETİKAPAT'], 'layerclose', need((d) => d.close('layers')));
def(['TOOLPALETTESCLOSE', 'PALETKAPAT'], 'toolpalettesclose', need((d) => d.close('x-palettes')));
def(['ADCCLOSE', 'TASARIMMERKEZIKAPAT', 'TASARIMMERKEZİKAPAT'], 'adcclose', need((d) => d.close('x-dc')));
def(['BLOCKSPALETTECLOSE', 'BLOKPALETIKAPAT', 'BLOKPALETİKAPAT'], 'blockspaletteclose', need((d) => d.close('x-blocks')));
def(['QCCLOSE', 'HIZLIHESAPKAPAT'], 'qcclose', need((d) => d.close('x-quickcalc')));
def(['MODULLER', 'MODÜLLER', 'MODULES'], 'modules', () => app()?.showTab?.('x-modules'));
def(['PALETDUZENI', 'PALETDÜZENİ', 'DOCKRESET'], 'dockreset', need((d) => { d.reset(); toast(t('Varsayılan palet düzeni yüklendi')); }));
def(['PALETSAYDAMLIK', 'PALETTETRANSPARENCY'], 'palettetransparency', need((d) => d.transparency()));
registerMenuItem({ label: t('Modüller (aramalı liste)'), kbd: 'MODULLER', run: () => getHost()?.editor?.run('MODULLER') });
registerMenuItem({ label: t('Varsayılan palet düzeni'), kbd: 'PALETDUZENI', run: () => getHost()?.editor?.run('PALETDUZENI') });
registerMenuItem({ label: t('Palet saydamlığı…'), kbd: 'PALETSAYDAMLIK', run: () => getHost()?.editor?.run('PALETSAYDAMLIK') });

// ---------------------------------------------------------------- sistem değişkenleri (salt okunur, AutoCAD adları)
const st = (pid) => (D?.on && D.isOpen(pid) ? 1 : 0);
const ro = (name, desc, get) => registerSysvar(name, { type: 'int', readOnly: true, desc, get });
ro('CLEANSCREENSTATE', t('Temiz ekran açık mı (0/1)'), () => (isClean() ? 1 : 0));
ro('CLISTATE', t('Komut satırı görünür mü (0/1)'), () => (D?.on ? st(HOME_ID) : 1));
ro('OPMSTATE', t('Özellikler paleti görünür mü (0/1)'), () => st('props'));
ro('LAYERMANAGERSTATE', t('Katmanlar paleti görünür mü (0/1)'), () => st('layers'));
ro('TPSTATE', t('Araç paletleri görünür mü (0/1)'), () => st('x-palettes'));
ro('ADCSTATE', t('Tasarım Merkezi paleti görünür mü (0/1)'), () => st('x-dc'));
ro('BLOCKSTATE', t('Bloklar paleti görünür mü (0/1)'), () => st('x-blocks'));
ro('QCSTATE', t('Hızlı hesap paleti görünür mü (0/1)'), () => st('x-quickcalc'));

// AutoCAD PALETTEOPAQUE: 1 bütün palet saydamlıklarını kapatır; palet başına değerler korunur. Palet düzeniyle saklanır
registerSysvar('PALETTEOPAQUE', { type: 'int', scope: 'registry', values: [0, 1], default: 0, desc: t('Palet saydamlığı (0 kullanılır, 1 kapalı)'), get: () => (D ? (D.layout.alphaOff ? 1 : 0) : undefined), set: (v) => D?.setOpaque(!!v) });

// ---------------------------------------------------------------- bağlantı
/** Kısayol eylemi. Etkin komutu iptal etmez (AutoCAD'de de şeffaftır) */
function runShortcut(a) {
  if (a === 'clean') { setClean(!isClean()); return; }
  if (!D?.on) { if (a !== 'hideall' && a !== HOME_ID) app()?.showTab?.(a); return; }
  if (a === 'hideall') D.setHideAll(!D.hidden);
  else D.toggle(a, { focus: a === 'x-quickcalc' });
}

function mount({ render }) {
  if (!HAS_DOM || D) return;
  const A = app(), ed = getHost().editor, web = !window.desktop, mac = isMac();
  if (CSS && !document.getElementById('dock-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'dock-css', textContent: CSS }));
  // durum çubuğu düğmesi (statusbar.js data-xtoggle düğmelerini alta taşır)
  const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'tbtn toggle', title: t('Temiz ekran (Ctrl+0)'), textContent: t('TEMİZ') });
  btn.dataset.xtoggle = 'clean';
  btn.addEventListener('click', () => setClean(!isClean()));
  document.getElementById('toggleGroup')?.append(btn);
  new MutationObserver(() => btn.classList.toggle('on', isClean())).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  // dar düzende (≤ 900 px) Modüller, uzun sekme şeridinin başında bulunsun
  document.querySelector('#panel .tab[data-tab="props"]')?.after(document.querySelector('#panel .tab[data-tab="x-modules"]'));
  D = createDock({
    catalog: getCatalog(), render, showMenu, toast, web,
    load: () => { try { return JSON.parse(localStorage.getItem(DOCK_KEY) || 'null'); } catch { return null; } },
    save: (L) => { try { localStorage.setItem(DOCK_KEY, JSON.stringify(L)); } catch { /* yok say */ } },
    askAlpha: (x) => alphaDialog({ h: getHost().h, openDlg: getHost().openDlg, ...x }),
    cmdLines: () => cmdline.state().lines, openHistory: () => cmdline.openHistory(),
    narrow: (pid) => { A.showTab(pid); document.getElementById('panel').classList.remove('open'); }, // sekme seçilir, çekmece kendiliğinden açılmaz
  });
  D.fit();
  onThemeChange(() => D.repaint());
  cmdline.onLine = (l) => D.onCmdLine(l);
  const prev = A.onSelection;
  let had = false;
  A.onSelection = (...a) => { prev?.apply(A, a); const n = !!ed.sel.size; if (n && !had) D.onSelect(); had = n; };
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || document.getElementById('dlg')?.open) return;
    const a = shortcutAction(e, { web, mac });
    if (!a) return;
    e.preventDefault();
    runShortcut(a);
  });
}
registerInit((H) => {
  if (!H?.app) return;
  H.app.dock = {
    mount, get on() { return !!D?.on; }, get manager() { return D; },
    open: (pid, o) => D.open(pid, o), toggleSide: () => D.toggleSide(),
  };
});
