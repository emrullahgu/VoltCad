// Ü6.6 ücretsiz web görüntüleyici: uygulama kabuğunu (src/main.js) salt okunur görüntüleyiciye çevirir.
// Giriş: src/viewer/boot.js (viewer.html). Ayrıntı: docs/features/web-goruntuleyici.md.
//
// Ne yapar:
//   - inceleme modunu (src/ext/review.js) KALICI açar (lockReview): komut süzgeci + belge koruması; moddan çıkış,
//     kaydetme, düzenleme, geri al / yinele yoktur;
//   - yalnız DWG / DXF / PDF açılır: sürükle-bırak, dosya seçici ("Tüm dosyalar" seçilse bile), paylaşım hedefi ve
//     son dosyalar aynı süzgeçten geçer; PWA dosya ilişkilendirmesi derlemede daraltılır (manifest.js viewerWebManifest);
//   - PDF "açma" yeni boş çizime yüklenir (mevcut çizime eklenmez; runAsOpen ile belge korumasından bir kez geçer);
//   - düzenleme arayüzünü gizler (kaydet / dışa aktar / araçlar menüsü, geri al, çizim sekmeleri, boş çizim),
//     "VoltCAD Pro" bağlantısı ve gizlilik bildirimi ekler.
// Ağa hiçbir şey gönderilmez; analitik yoktur. Dosyalar yalnız tarayıcıda işlenir.
import { registerInit, registry, getHost } from '../ext-api.js';
import { lockReview, runAsOpen } from '../ext/review.js';
import { t } from '../i18n.js';
import { VIEWER_CONFIG } from './config.js';
import { VIEWER_OPEN_EXT } from './manifest.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

/** Görüntüleyici derlemesinde çalışıldığını diğer modüllere bildirir (yalnız bilgi; güvence değildir). */
globalThis.__VOLTCAD_VIEWER__ = true;

/** Dosya adı görüntüleyicide açılabilir mi. */
export function canOpenInViewer(name) {
  const m = String(name ?? '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return !!m && VIEWER_OPEN_EXT.includes(m[1]);
}

const EMPTY_DB = Object.freeze({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } });

/**
 * PDF içe aktarıcısını (src/ext/pdfimport2.js) "açma"ya çevirir: içerik boş bir çizime yüklenir ve tek seferlik
 * addEntities belge korumasından geçirilir. Dönen işlev özgün içe aktarıcıyı geri koyar (test için).
 */
export function installPdfOpen(reg = registry, hostFn = getHost) {
  const orig = reg.fileImporters?.pdf;
  if (typeof orig !== 'function' || orig.__viewerOpen) return () => {};
  const wrapped = async function viewerPdfOpen(name, buffer, ctx = {}) {
    const H = hostFn();
    const doc = H?.modelDoc || H?.doc;
    if (!doc) return orig(name, buffer, ctx);
    let fresh = false;
    const ensureDrawing = () => {
      if (fresh) return;
      fresh = true;
      doc.load(structuredClone(EMPTY_DB), name);
      if (H.app) { H.app.fileName = name; H.app.filePath = null; H.app.savePath = null; }
      if (HAS_DOM) document.getElementById('empty')?.classList.add('hidden');
    };
    // tek seferlik: yalnız bu açma işleminin eklemesi uygulanır; sonra prototip yöntemi geri gelir
    const own = Object.prototype.hasOwnProperty.call(doc, 'addEntities');
    const proto = doc.addEntities;
    doc.addEntities = function viewerOpenAdd(label, ents) {
      restore();
      if (!fresh) ensureDrawing();
      const ids = runAsOpen(() => proto.call(this, label, ents));
      // açma işlemi: kaydedilmemiş değişiklik ve geri alma adımı sayılmaz
      doc.dirty = false; doc.undoStack = []; doc.redoStack = [];
      try { doc.emit?.('change'); } catch { /* yok say */ }
      return ids;
    };
    function restore() { if (own) doc.addEntities = proto; else delete doc.addEntities; }
    try { return await orig(name, buffer, { ...ctx, ensureDrawing }); } finally { if (doc.addEntities !== proto && Object.prototype.hasOwnProperty.call(doc, 'addEntities')) restore(); }
  };
  wrapped.__viewerOpen = true;
  reg.fileImporters.pdf = wrapped;
  return () => { if (reg.fileImporters.pdf === wrapped) reg.fileImporters.pdf = orig; };
}

// ---- arayüz ----
const CSS = `
body.voltcad-viewer #editGroup, body.voltcad-viewer #downloadBtn, body.voltcad-viewer #emptyNew,
body.voltcad-viewer #fileGroup > :not(:first-child),
body.voltcad-viewer #toggleGroup [data-toggle="snap"], body.voltcad-viewer #toggleGroup [data-toggle="polar"],
body.voltcad-viewer #toggleGroup [data-toggle="otrack"], body.voltcad-viewer #toggleGroup [data-toggle="dyn"],
body.voltcad-viewer #toggleGroup [data-toggle="ortho"],
body.voltcad-viewer .tabs .tab:not([data-tab="layers"]):not([data-tab="props"]):not([data-tab="find"]) { display: none !important; }
body.voltcad-viewer #tab-props input, body.voltcad-viewer #tab-props select, body.voltcad-viewer #tab-props textarea,
body.voltcad-viewer #tab-props button { pointer-events: none; }
.vw-links { display: flex; gap: 8px; align-items: center; }
.vw-links a, .vw-links button { white-space: nowrap; }
.vw-pro { padding: 4px 12px; border-radius: 8px; border: 1px solid var(--accent); color: var(--fg, inherit); text-decoration: none; font-weight: 600; }
.vw-note { font-size: 12px; opacity: .8; }
.vw-privacy p { max-width: 62ch; }
@media (max-width: 1280px) { .vw-note { display: none; } }
@media (max-width: 560px) { .vw-links .btn { display: none; } .vw-pro { padding: 4px 8px; } }
`;

function injectCss() {
  if (!HAS_DOM || document.getElementById('viewer-css')) return;
  const el = document.createElement('style');
  el.id = 'viewer-css';
  el.textContent = CSS;
  document.head.append(el);
}

/** Gizlilik bildirimi metni (paragraflar; KVKK aydınlatma özeti). */
export function privacyParagraphs(cfg = VIEWER_CONFIG) {
  return [
    t('VoltCAD ücretsiz görüntüleyici dosyalarınızı yalnız bu tarayıcıda açar. Çizimleriniz hiçbir sunucuya yüklenmez, saklanmaz ya da paylaşılmaz.'),
    t('Analitik, reklam, izleme çerezi ya da üçüncü taraf betik kullanılmaz. Sayfa yalnız kendi alan adından ({domain}) dosya yükler; tarayıcının içerik güvenliği politikası başka adreslere bağlantıyı engeller.', { domain: cfg.domain }),
    t('Tarayıcınız son açılan dosyaların adlarını ve görünüm tercihlerinizi yalnız bu cihazda saklayabilir. Tarayıcı verilerini silerek bunları kaldırabilirsiniz.'),
    t('Barındırma sunucusu, her web sunucusu gibi teknik bağlantı kayıtları (IP adresi, zaman, istenen dosya) tutabilir; bu kayıtlar yalnız güvenlik ve işletim amacıyla, yasal süre boyunca saklanır.'),
    t('6698 sayılı KVKK kapsamındaki başvurularınız için: {contact}', { contact: cfg.contact }),
  ];
}

function openPrivacy() {
  const H = getHost();
  if (!H?.openDlg || !H?.h) return;
  const { h } = H;
  H.openDlg((f, resolve, close) => {
    f.classList.add('vw-privacy');
    f.append(h('h2', {}, t('Gizlilik bildirimi')),
      ...privacyParagraphs().map((p) => h('p', {}, p)),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Tamam'))));
  });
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
    links.append(note, priv, pro);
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
  const input = document.getElementById('cmdInput');
  if (input) input.placeholder = 'Z, ZE, P, DI, AA, LIST, REVIEWPDF…';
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

if (HAS_DOM) {
  window.addEventListener('drop', onDrop, true);
  window.addEventListener('change', onFileInput, true);
}

registerInit((H) => {
  lockReview(true);
  installPdfOpen();
  filterFilePlatform(registry.filePlatform);
  buildChrome();
  // main.js üst çubuğu ve boş kartı setHost'tan sonra kurar: bir sonraki görevde yeniden uygula
  if (HAS_DOM) setTimeout(() => { buildChrome(); lockReview(true); }, 0);
  void H;
});
