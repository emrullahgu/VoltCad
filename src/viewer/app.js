// Ü6.6 ücretsiz web görüntüleyici: uygulama kabuğunu (src/main.js) salt okunur görüntüleyiciye çevirir.
// Giriş: src/viewer/boot.js (viewer.html). Ayrıntı: docs/features/web-goruntuleyici.md.
//
// Ne yapar:
//   - inceleme modunu (src/ext/review.js) KALICI açar (lockReview): komut süzgeci + belge koruması; moddan çıkış,
//     kaydetme, düzenleme, geri al / yinele yoktur;
//   - yalnız DWG / DXF / PDF açılır: sürükle-bırak, dosya seçici ("Tüm dosyalar" seçilse bile), paylaşım hedefi ve
//     son dosyalar aynı süzgeçten geçer; PWA dosya ilişkilendirmesi derlemede daraltılır (manifest.js viewerWebManifest);
//   - PDF "açma" yeni çizim olarak yüklenir (mevcut çizime eklenmez, düzenleme seçeneği sorulmaz: pdfopen.js);
//   - düzenleme arayüzünü gizler (kaydet / dışa aktar / araçlar menüsü, geri al, çizim sekmeleri, boş çizim),
//     "VoltCAD Pro" bağlantısı, gizlilik bildirimi, Hakkında / Lisans ve görüntüleyici yardımı ekler (dialogs.js);
//   - çizimi cihazda saklamaz: belge hep "temiz"dir (lockReview → keepDocClean), eski kurtarma kaydı silinir (boot.js).
// Ağa hiçbir şey gönderilmez; analitik yoktur. Dosyalar yalnız tarayıcıda işlenir.
import { registerInit, registerCommand, registerAction, registry, getHost } from '../ext-api.js';
import { lockReview, refreshLayouts } from '../ext/review.js';
import { journal } from '../ext/journal.js';
import { t } from '../i18n.js';
import { platform } from '../platform.js';
import { warmGroup } from '../ext/pwa.js';
import { VIEWER_CONFIG } from './config.js';
import { canOpenInViewer, createViewerOpen } from './open.js';
import { printViewer } from './print.js';
import { installPdfOpen } from './pdfopen.js';
import { isPdfDoc, openPdfScale } from './pdfscale.js';
import { openPrivacy, openAbout, openHelp } from './dialogs.js';
import { installLateCommands } from './late.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

/** Görüntüleyici derlemesinde çalışıldığını diğer modüllere bildirir (yalnız bilgi; güvence değildir). */
globalThis.__VOLTCAD_VIEWER__ = true;

export { canOpenInViewer };

// ---- arayüz ----
const CSS = `
body.voltcad-viewer #editGroup, body.voltcad-viewer #downloadBtn, body.voltcad-viewer #emptyNew,
body.voltcad-viewer #toolbar .sep, body.voltcad-viewer #toolbar .tool[data-cmd^="@"],
body.voltcad-viewer #fileGroup > :not(:first-child),
body.voltcad-viewer [data-toggle="snap"], body.voltcad-viewer [data-toggle="polar"],
body.voltcad-viewer [data-toggle="otrack"], body.voltcad-viewer [data-toggle="dyn"],
body.voltcad-viewer [data-toggle="ortho"], body.voltcad-viewer [data-xtoggle="pick"], body.voltcad-viewer [data-xtoggle="qp"],
body.voltcad-viewer [data-xtoggle="ws"],
body.voltcad-viewer .vc-qp, body.voltcad-viewer #stAnno,
body.voltcad-viewer .tabs .tab:not([data-tab="layers"]):not([data-tab="props"]):not([data-tab="find"]),
body.voltcad-viewer :is(.dock-rail, .dock-tabs, .dock-strip) [data-pid]:not([data-pid="layers"]):not([data-pid="props"]):not([data-pid="find"]):not([data-pid="cmd"]) { display: none !important; }
body.voltcad-viewer #tab-props input, body.voltcad-viewer #tab-props select, body.voltcad-viewer #tab-props textarea,
body.voltcad-viewer #tab-props button { pointer-events: none; }
.vw-links { display: flex; gap: 8px; align-items: center; }
.vw-links a, .vw-links button { white-space: nowrap; }
.vw-pro { display: inline-flex; align-items: center; padding: 4px 12px; border-radius: 8px; border: 1px solid var(--accent); color: var(--fg, inherit); text-decoration: none; font-weight: 600; }
body.touch-ui .vw-pro { min-height: 44px; }
body.voltcad-viewer .rv-bar { overscroll-behavior-x: contain; }
body.voltcad-viewer .rv-bar select { max-width: min(160px, 40vw); }
body.voltcad-viewer:has(#empty:not(.hidden)) :is(.rv-bar, .vc-touchnav) { display: none; }
body.voltcad-viewer .empty-card { overflow-wrap: anywhere; min-width: 0; }
.vw-note { font-size: 12px; opacity: .8; }
.vw-dlg p, .vw-dlg li { max-width: 62ch; }
@media (max-width: 1280px) { .vw-note { display: none; } }
@media (max-width: 900px) { .vw-links .btn { display: none; } /* yardım penceresinden (?) ulaşılır */ .vw-pro { padding: 4px 6px; font-size: 12px; }
  /* 360 px: Aç, Pro bağlantısı, panel ve ? hep ekranda kalır; ızgara / yakalama / kalınlık / zemin düğmeleri tablet ve üstünde */
  body.voltcad-viewer .brand-word, body.voltcad-viewer #toggleGroup > :is([data-toggle], [data-xtoggle]) { display: none; } body.voltcad-viewer .brand { margin: 0; } body.voltcad-viewer .topbar { gap: 4px; padding: calc(6px + env(safe-area-inset-top, 0px)) calc(6px + env(safe-area-inset-right, 0px)) 6px calc(6px + env(safe-area-inset-left, 0px)); } body.voltcad-viewer .tb-group { padding: 0 2px; } }
@media (max-width: 400px) { body.voltcad-viewer .brand { display: none; } }
@media (max-height: 480px) {
  body.voltcad-viewer .empty-logo, body.voltcad-viewer .empty-card p { display: none; }
  body.voltcad-viewer .empty-card { padding: 6px 12px; }
}
`;

/** Yukarıdaki kuralın gizlediği durum çubuğu düğmeleri: özelleştirme menüsünde (src/ext/statusbar.js) de listelenmez. */
export const HIDDEN_STATUS_ITEMS = Object.freeze([...CSS.matchAll(/\[data-x?toggle="(\w+)"\]/g)].map((m) => m[1]));

function injectCss() {
  if (!HAS_DOM || document.getElementById('viewer-css')) return;
  const el = document.createElement('style');
  el.id = 'viewer-css';
  el.textContent = CSS;
  document.head.append(el);
}

function buildChrome() {
  if (!HAS_DOM) return;
  injectCss();
  document.body.classList.add('voltcad-viewer');
  const bar = document.querySelector('.topbar');
  if (bar && !document.getElementById('vwLinks')) {
    const links = document.createElement('div');
    links.id = 'vwLinks';
    links.className = 'vw-links';
    const note = document.createElement('span');
    note.className = 'vw-note';
    note.textContent = t('Ücretsiz görüntüleyici — dosyalar cihazınızdan çıkmaz');
    const priv = document.createElement('button');
    priv.type = 'button';
    priv.className = 'btn small';
    priv.textContent = t('Gizlilik');
    priv.addEventListener('click', openPrivacy);
    const pro = document.createElement('a');
    pro.className = 'vw-pro';
    pro.href = VIEWER_CONFIG.proUrl;
    pro.target = '_blank';
    pro.rel = 'noopener noreferrer';
    pro.textContent = t('VoltCAD Pro satın al');
    pro.title = t('Düzenleme, kaydetme ve elektrik hesapları için VoltCAD Pro');
    const about = document.createElement('button');
    about.type = 'button';
    about.className = 'btn small';
    about.textContent = t('Hakkında / Lisans');
    about.addEventListener('click', openAbout);
    links.append(note, priv, about, pro);
    const help = document.getElementById('helpBtn');
    bar.insertBefore(links, help || null);
  }
  const card = document.querySelector('#empty .empty-card');
  if (card && !card.dataset.viewer) {
    card.dataset.viewer = '1';
    const h1 = card.querySelector('h1');
    if (h1) h1.textContent = t('DWG / DXF / PDF çizimini görüntüleyin');
    const ps = card.querySelectorAll(':scope > p');
    if (ps[0]) {
      const btn = ps[0].querySelector('button');
      ps[0].replaceChildren(t('DWG, DXF veya PDF dosyasını buraya sürükleyin ya da') + ' ', ...(btn ? [btn] : []), '.');
    }
    if (ps[1]) ps[1].textContent = t('Ücretsiz görüntüleyici: katmanlar, ölçüm, paftalar ve PDF / yazdırma. Düzenleme ve kaydetme yoktur. Dosyalar bilgisayarınızda işlenir, sunucuya yüklenmez.');
  }
  // Android / iOS belge seçicisi .dwg ve .dxf türünü tanımayınca bu dosyaları seçilemez gösterir: süzgeç kaldırılır,
  // seçilen dosya yine onFileInput / filterFilePlatform ile denetlenir
  if (['android', 'ios'].includes(platform())) document.getElementById('fileInput')?.removeAttribute('accept');
  const input = document.getElementById('cmdInput');
  if (input) input.placeholder = 'Z, ZE, P, DI, AA, LIST, REVIEWPRINT…';
}

/** İnceleme çubuğuna "Ölçek" düğmesi (yalnız PDF açıkken): kâğıt mm'si yerine gerçek uzunluk ölçülür. */
function scaleButton(H) {
  const bar = HAS_DOM && document.querySelector('.rv-bar');
  if (!bar) return;
  let b = document.getElementById('vwScale');
  if (!b) {
    b = document.createElement('button');
    b.id = 'vwScale';
    b.type = 'button';
    b.className = 'btn small';
    b.textContent = t('Ölçek');
    b.title = t('PDF ölçeği');
    b.addEventListener('click', () => openPdfScale(H));
    bar.insertBefore(b, bar.querySelector('select'));
  }
  b.hidden = !isPdfDoc(H.modelDoc);
}

function rejectNames(names) {
  getHost()?.toast?.(t('Görüntüleyici yalnız DWG, DXF ve PDF açar: {name}', { name: names.join(', ') }), true);
}

/**
 * Dosya platformunu (src/ext/pwafiles.js) süzer: File System Access seçicisinden, paylaşım hedefinden ve son
 * dosyalardan gelen DWG / DXF / PDF dışı dosya açılmaz. main.js attach çağrısından önce kurulmalıdır (registerInit).
 */
export function filterFilePlatform(fp, onReject = rejectNames) {
  if (!fp || fp.__viewerFilter) return fp;
  fp.__viewerFilter = true;
  const { pickOpen, attach } = fp;
  if (typeof pickOpen === 'function') fp.pickOpen = async (o) => {
    const r = await pickOpen.call(fp, o);
    if (r?.file && !canOpenInViewer(r.file.name)) { onReject([r.file.name]); return null; }
    return r;
  };
  if (typeof attach === 'function') fp.attach = (fns) => attach.call(fp, fns?.openAny ? {
    ...fns, openAny: (name, buffer) => (canOpenInViewer(name) ? fns.openAny(name, buffer) : onReject([name])),
  } : fns);
  return fp;
}

/** <input type=file> yolu (Firefox / Safari / iOS): accept yalnız öneridir, seçilen dosya burada denetlenir. */
function onFileInput(e) {
  if (e.target?.id !== 'fileInput') return;
  const bad = [...(e.target.files || [])].filter((f) => !canOpenInViewer(f.name));
  if (!bad.length) return;
  e.stopImmediatePropagation();
  e.target.value = '';
  rejectNames(bad.map((f) => f.name));
}

function onDrop(e) {
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  const bad = files.filter((f) => !canOpenInViewer(f.name));
  if (!bad.length) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  document.getElementById('canvasWrap')?.classList.remove('dragover');
  rejectNames(bad.map((f) => f.name));
}

/** "?" düğmesi: kabuğun düzenleyici kısayolları yerine görüntüleyici yardımı (main.js onclick'inden önce yakalanır). */
function onHelpClick(e) {
  if (!e.target?.closest?.('#helpBtn')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  openHelp();
}

/** Pafta seçilince kabuğun yazdığı komut satırı iletisinden düzenleme ipucunu (MV, çift tık) çıkarır. */
export function viewerPrompt(msg, app, doc) {
  const L = app?.inLayout ? doc?.layouts?.[app.layoutIndex] : null;
  if (!L) return msg;
  const v = { name: L.name, n: L.viewports.length };
  return msg === t('Pafta: {name} — {n} pencere (MV: yeni pencere; pencerenin içine çift tık: modeli düzenle, kenarına çift tık: ölçek)', v) ? t('Pafta: {name} — {n} pencere', v) : msg;
}
function wrapPrompt(H) {
  const app = H?.app;
  if (typeof app?.prompt !== 'function' || app.prompt.__viewer) return;
  const prev = app.prompt;
  app.prompt = function viewerAppPrompt(msg, ...a) { return prev.call(this, viewerPrompt(msg, app, H.modelDoc || H.doc), ...a); };
  app.prompt.__viewer = true;
}

if (HAS_DOM) {
  window.addEventListener('click', onHelpClick, true);
  window.addEventListener('drop', onDrop, true);
  window.addEventListener('change', onFileInput, true);
}

// Gizlilik / yasal metin / Hakkında komutları: tam düzenleyicideki modüller (privacy.js, legal.js, license.js) bu pakette
// yoktur; aynı komut adları görüntüleyicinin kendi pencerelerini açar. İç adlar inceleme modunda izinlidir (mode.js).
registerCommand(['GIZLILIK', 'GİZLİLİK', 'PRIVACY', 'EGRESS'], 'privacy');
registerCommand(['YASAL', 'LEGAL', 'KUNYE', 'KÜNYE', 'KVKK'], 'legal');
registerCommand(['CEREZ', 'ÇEREZ', 'COOKIES'], 'cookies');
registerCommand(['HAKKINDA', 'ABOUT'], 'about');
for (const k of ['privacy', 'legal', 'cookies']) registerAction(k, () => openPrivacy());
registerAction('about', () => openAbout());

/**
 * Çift tık / dokunmatik "düzenle": nesne düzenleme penceresi yerine nesneyi seçer ve özelliklerini gösterir.
 * Tutamaçlar yalnız seçimi gösterir: gripAt boş döner; tıklama (ESNET kipi, src/ext/osnap.js), sürükleme ve üzerine
 * gelme menüsü (src/ext/gripsqp.js) başlamaz. Yoksa çift tığın ikinci tıklaması tutamaca denk gelip araç başlatırdı.
 */
export function installViewerEdit(H) {
  const app = H?.app, ed = H?.editor;
  if (!app || !ed || app.editEntity?.__viewer) return;
  app.editEntity = (id) => {
    if (!ed.doc?.items?.has?.(id)) return false;
    ed.sel.clear(); ed.sel.add(id); ed.selectionChanged?.();
    app.showTab?.('props');
    return true;
  };
  app.editEntity.__viewer = true;
  ed.gripAt = () => null;
  app.hiddenStatusItems = HIDDEN_STATUS_ITEMS;
}

/** Açılan dosya türünün okuyucusu (önbellek grubu): ilk ziyarette hizmet işçisi sayfayı denetlemeden iner, sonra istenir. */
export function readerGroup(name) {
  return /\.(dwg|dxf)$/i.test(name || '') ? 'dwg' : /\.pdf$/i.test(name || '') ? 'pdf' : null;
}

registerInit((H) => {
  registry.viewerOpen = createViewerOpen(H);
  registry.actions.reviewprint = registry.actions.reviewpdf = () => printViewer(H);
  registry.actions.reviewpublish = () => printViewer(H, true);
  installLateCommands(H, registry);
  const disabled = new Set(['fileplatform', 'recentfiles', 'sharefile']);
  for (const id of disabled) delete registry.actions[id];
  for (const [alias, id] of Object.entries(registry.commands)) if (disabled.has(id)) delete registry.commands[alias];
  lockReview(true);
  journal.enabled = false; // işlem günlüğü (IndexedDB) görüntüleyicide gereksiz: açılan dosya adları da yazılmaz
  installPdfOpen();
  filterFilePlatform(registry.filePlatform);
  if (registry.filePlatform) registry.filePlatform.save = async () => null;
  // Önceki çizimin çözülmüş resimlerini bırak. Çevrimdışı kullanım için yalnız okuyucuyu iste.
  const model = H?.modelDoc || H?.doc;
  model?.on?.((kind) => {
    if (kind !== 'load') return;
    H.renderer?.imgCache?.clear();
    H.renderer?.adjCache?.clear();
    const g = readerGroup(model.name);
    if (g) warmGroup(g).then(() => warmGroup('ek')); // komutla yüklenen parçalar da çevrimdışı hazır olsun
    if (H.app) H.app.lastDistance = undefined; // önceki çizimin ölçümü PDF ölçeğinde kullanılmasın
    scaleButton(H);
    wrapPrompt(H);
    H.app?.prompt?.(t('Komut:'));
  });
  buildChrome();
  // main.js üst çubuğu ve boş kartı setHost'tan sonra kurar: bir sonraki görevde yeniden uygula
  // (çift tık işleyicisi: açıklama / tarama eklentileri kendi düzenleme penceresini sarar, en dışa görüntüleyici gelir)
  if (HAS_DOM) setTimeout(() => {
    buildChrome();
    lockReview(true);
    installViewerEdit(H);
    document.getElementById('layoutTabs')?.addEventListener('click', refreshLayouts);
  }, 0);
});
