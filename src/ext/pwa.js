// PWA kabuğu (Dalga 4B pwa-kabuk): onaylı güncelleme bildirimi, kurulum (yükleme), katmanlı çevrimdışı önbellek yönetimi.
// Saf mantık ve SW şablonu: src/pwa/plan.js (tests/pwa-plan.test.js). Belge: docs/features/pwa.md
//
// - SW kaydı src/main.js'te (yalnız web, `!desktop`); burada aynı koşulla kayıt güvencesi (ensureRegistered). Electron'da bu modül hiçbir şey yapmaz.
// - Yeni sürüm sessizce etkinleşmez: SW "waiting" durumunda bekler; burada "Yeni sürüm hazır — yenile" şeridi gösterilir,
//   kullanıcı "Yenile" deyince SKIP_WAITING gönderilir ve denetleyici değişince sayfa bir kez yenilenir.
// - Etkin arayüz dilinin katalog parçaları SW hazır olunca önbelleğe istenir (ilk ziyarette SW onları yakalayamaz).
// - Ağ: yalnız kendi kökenimize (sw.js güncelleme denetimi ve uygulama dosyaları). Çizim/proje verisi gönderilmez;
//   dış hedef yoktur, bu yüzden çıkış kapısına (egress) kayıt gerekmez.
//
// Komutlar: PWADURUM / PWASTATUS (çevrimdışı önbellek ve depolama), UYGULAMAYUKLE / PWAINSTALL, GUNCELLEMEDENETLE / PWAUPDATE.
import { registerCommand, registerAction, registerMenuItem, registerInit, getHost, registry } from '../ext-api.js';
import { t, getLang, langInfo, onLangChange, tc } from '../i18n.js';
import { platform } from '../platform.js';
import { shouldNotifyUpdate, shouldCheckUpdate, shouldReloadOnControllerChange, installMode, warmGroups, statusRows, fmtMB, sortGroupIds } from '../pwa/plan.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined' && typeof navigator !== 'undefined';
const DESKTOP = HAS_DOM && !!window.desktop;
const SW_OK = HAS_DOM && !DESKTOP && 'serviceWorker' in navigator;
const H = () => getHost();

let deferredPrompt = null; // beforeinstallprompt olayı (Chromium)
let banner = null;
let reloading = false;
let updateRequested = false; // kullanıcı bu sekmede "Yenile" dedi (SKIP_WAITING gönderildi)
let hadController = false; // sayfa bir SW tarafından denetleniyor mu (ilk claim'de güncellenir)
let lastCheck = 0;

if (SW_OK) {
  // Olay erken gelebilir (registerInit'ten önce): modül değerlendirilirken dinlenir
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; H()?.toast?.(t('VoltCAD uygulama olarak yüklendi')); });
}

function standalone() {
  try { return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch { return false; }
}
function currentInstallMode() {
  return installMode({
    desktop: DESKTOP, standalone: standalone(), hasPrompt: !!deferredPrompt, secure: !!window.isSecureContext,
    ios: platform() === 'ios', // algılama tek yerde: src/platform.js (iPadOS masaüstü kimliği dahil)
  });
}

/** SW'ye istek; MessageChannel üzerinden yanıt. done(type) true dönünce biter. */
function swRequest(worker, msg, { done = () => true, onMessage = null, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!worker) { reject(new Error('no-sw')); return; }
    const ch = new MessageChannel();
    const timer = setTimeout(() => { ch.port1.close(); reject(new Error('timeout')); }, timeoutMs);
    ch.port1.onmessage = (ev) => {
      const d = ev.data || {};
      onMessage?.(d);
      if (done(d.type)) { clearTimeout(timer); ch.port1.close(); resolve(d); }
    };
    worker.postMessage(msg, [ch.port2]);
  });
}
const activeWorker = async () => (await navigator.serviceWorker.getRegistration())?.active || navigator.serviceWorker.controller || null;

// ------------------------------------------------------------------ güncelleme bildirimi

function hideBanner() { banner?.remove(); banner = null; }

function showUpdateBanner(worker) {
  if (banner || !document.body) return;
  const btn = (label, onclick, primary) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (primary ? ' primary' : '');
    b.textContent = label;
    b.addEventListener('click', onclick);
    return b;
  };
  const el = document.createElement('div');
  el.id = 'pwaUpdate';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.style.cssText = 'position:fixed;z-index:60;left:50%;transform:translateX(-50%);bottom:calc(56px + env(safe-area-inset-bottom, 0px));'
    + 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:calc(100% - 24px);'
    + 'background:var(--bg2,#1b1f26);border:1px solid var(--accent,#1f6feb);border-radius:10px;padding:8px 12px;box-shadow:0 6px 24px rgba(0,0,0,.45)';
  const txt = document.createElement('span');
  txt.textContent = registry.viewerOpen && H()?.modelDoc?.name
    ? t('Yeni sürüm hazır. Yenileyince açık çizimi tekrar seçmeniz gerekecek.')
    : t('Yeni sürüm hazır — yenile');
  el.append(txt,
    btn(tc('erteleme', 'Sonra'), () => hideBanner(), false),
    btn(tc('sayfa', 'Yenile'), () => applyUpdate(worker), true));
  document.body.append(el);
  banner = el;
}

async function applyUpdate(worker) {
  const host = H();
  if (registry.fileTabs?.anyDirty() || host?.modelDoc?.dirty || host?.doc?.dirty) { // Ü5.9: arka plandaki sekmeler de
    const ok = await host.confirm?.(t('Yeni sürüm'), t('Kaydedilmemiş değişiklikler var. Yenilemeden önce çizimi kaydetmeniz önerilir; yenilerseniz kaydedilmemiş değişiklikler kaybolabilir.'), t('Yine de yenile'));
    if (!ok) return;
  }
  hideBanner();
  updateRequested = true;
  worker?.postMessage({ type: 'SKIP_WAITING' });
}

/**
 * Yeni SW etkin; sayfayı bir kez yenile. Kullanıcı tarayıcının "sayfadan ayrıl?" (beforeunload) sorusunda kalmayı seçerse
 * yenileme olmaz: sayfa eski kodla kalır. Bu durumda kısa süre sonra kalıcı bir şerit gösterilir (eski önbellek silindiği için
 * isteğe bağlı parçalar inmeyebilir) ve yeniden denenebilir.
 */
let leaving = false;
function reloadForUpdate() {
  reloading = true;
  location.reload();
  setTimeout(() => {
    if (leaving) return;
    reloading = false;
    showReloadBanner();
  }, 5000);
}

function showReloadBanner() {
  if (banner || !document.body) return;
  const el = document.createElement('div');
  el.id = 'pwaUpdate';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.style.cssText = 'position:fixed;z-index:60;left:50%;transform:translateX(-50%);bottom:calc(56px + env(safe-area-inset-bottom, 0px));'
    + 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:calc(100% - 24px);'
    + 'background:var(--bg2,#1b1f26);border:1px solid var(--accent,#1f6feb);border-radius:10px;padding:8px 12px;box-shadow:0 6px 24px rgba(0,0,0,.45)';
  const txt = document.createElement('span');
  txt.textContent = registry.viewerOpen ? t('Yeni sürüm etkinleşti. Yenileyince açık çizimi tekrar seçmeniz gerekecek.')
    : t('Yeni sürüm etkinleşti; sayfa henüz yenilenmedi. Çizimi kaydedip yenileyin.');
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn primary';
  b.textContent = tc('sayfa', 'Yenile');
  b.addEventListener('click', () => { hideBanner(); reloadForUpdate(); });
  el.append(txt, b);
  document.body.append(el);
  banner = el;
}

function watchRegistration(reg) {
  const check = () => {
    const w = reg.waiting;
    if (shouldNotifyUpdate({ controller: !!navigator.serviceWorker.controller, waiting: !!w })) showUpdateBanner(w);
  };
  check();
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (!w) return;
    w.addEventListener('statechange', () => {
      if (shouldNotifyUpdate({ controller: !!navigator.serviceWorker.controller, waiting: false, installingState: w.state })) showUpdateBanner(w);
    });
  });
  // Uzun açık kalan sekmeler: saatte bir ve sekmeye dönüldüğünde güncelleme denetimi (yalnız kendi kökenimizdeki sw.js)
  const maybeUpdate = () => {
    const now = Date.now();
    if (document.visibilityState === 'visible' && navigator.onLine !== false && shouldCheckUpdate(lastCheck, now)) { lastCheck = now; reg.update().catch(() => {}); }
  };
  lastCheck = Date.now();
  document.addEventListener('visibilitychange', maybeUpdate);
  setInterval(maybeUpdate, 15 * 60 * 1000);
}

const warmed = new Set();
/** İsteğe bağlı bir önbellek grubunu ('dwg', 'pdf') hizmet işçisi hazır olunca bir kez ister (web görüntüleyici: açılan dosya türü). */
export async function warmGroup(id) {
  if (!SW_OK || warmed.has(id)) return;
  warmed.add(id);
  try { await navigator.serviceWorker.ready; const r = await swRequest(await activeWorker(), { type: 'PWA_CACHE', groups: [id] }, { done: (ty) => ty === 'PWA_CACHED', timeoutMs: 10 * 60 * 1000 }); if (r.failed) warmed.delete(id); } catch { warmed.delete(id); }
}

async function warmLanguage(code) {
  const groups = warmGroups(null, code);
  if (!groups.length) return;
  try { await swRequest(await activeWorker(), { type: 'PWA_CACHE', groups }, { done: (ty) => ty === 'PWA_CACHED' }); } catch { /* çevrimdışı ya da SW yok: sonra */ }
}

/**
 * Kayıt güvencesi. src/main.js SW'yi `load` olayında kaydeder; fakat main.js boot.js'ten dinamik içe aktarıldığı için
 * (i18n kataloğu önce beklenir) `load` çoğu zaman main.js çalışmadan önce tetiklenmiş olur ve kayıt hiç yapılmaz
 * (2026-12-20, vite preview'da doğrulandı). Aynı koşulla (yalnız web, https/localhost, geliştirme sunucusu değil)
 * burada da kaydedilir; register() aynı betik için tekrar çağrılırsa mevcut kaydı döndürür.
 */
function ensureRegistered() {
  let dev = false;
  try { dev = !!import.meta.env?.DEV; } catch { dev = false; }
  if (dev || !(location.protocol === 'https:' || location.hostname === 'localhost')) return;
  const go = () => navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
}

if (SW_OK) {
  registerInit(() => {
    ensureRegistered();
    // Yeni SW denetimi alınca bir kez yenile. İlk kurulumda (denetleyici yoktu, "Yenile" denmedi) yenileme yok; ancak bundan
    // sonra sayfa denetlenir sayılır, böylece aynı sekmede sonraki bir güncelleme de yenilemeyi tetikler.
    hadController = !!navigator.serviceWorker.controller;
    window.addEventListener('pagehide', () => { leaving = true; });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const reload = shouldReloadOnControllerChange({ hadController, updateRequested, reloading, keepOpen: !!(registry.viewerOpen && H()?.app?.fileName) });
      const had = hadController;
      hadController = true;
      if (reload) reloadForUpdate();
      else if (had && !reloading) { hideBanner(); showReloadBanner(); } // başka sekme güncelledi: açık çizim korunur
    });
    navigator.serviceWorker.ready.then((reg) => {
      watchRegistration(reg);
      warmLanguage(getLang());
    }).catch(() => {});
    onLangChange?.((code) => { navigator.serviceWorker.controller && warmLanguage(code); });
  });
}

// ------------------------------------------------------------------ komutlar

function groupLabel(id) {
  if (id.startsWith('locale:')) {
    const code = id.slice(7);
    const info = langInfo(code);
    return t('Arayüz dili: {name}', { name: info?.name || code });
  }
  return ({
    dwg: registry.viewerOpen ? t('DWG ve DXF açma') : t('DWG açma ve DWG kaydetme (LibreDWG WebAssembly)'),
    pdf: registry.viewerOpen ? t('PDF açma') : t('PDF içe aktarma (pdf.js)'),
    '3b': t('3B görünüm'),
    ek: t('Ek araçlar'), // web görüntüleyici: karşılaştırma, LISP ifadesi, dosya raporu, katı hesabı
    wasm: t('Diğer WebAssembly modülleri'),
  })[id] || id;
}
function stateLabel(row) {
  return ({ full: t('çevrimdışı hazır'), partial: t('kısmen indirildi'), none: t('ilk kullanımda iner'), empty: '—' })[row.state];
}

async function storageInfo() {
  const s = navigator.storage;
  const out = { usage: null, quota: null, persisted: null };
  try { if (s?.estimate) { const e = await s.estimate(); out.usage = e.usage ?? null; out.quota = e.quota ?? null; } } catch { /* yok */ }
  try { if (s?.persisted) out.persisted = await s.persisted(); } catch { /* yok */ }
  return out;
}

async function showStatus() {
  const host = H();
  if (!host) return;
  if (DESKTOP) { host.toast(t('Masaüstü sürümü kurulu uygulamadır; çevrimdışı önbellek yalnız web sürümünde kullanılır.')); return; }
  if (!SW_OK) { host.toast(t('Bu tarayıcı çevrimdışı kullanımı desteklemiyor (service worker yok).'), true); return; }
  const worker = await activeWorker();
  if (!worker) { host.toast(t('Çevrimdışı önbellek henüz etkin değil (güvenli bağlantı gerekir; sayfayı bir kez yenileyin).'), true); return; }
  let st;
  try { st = await swRequest(worker, { type: 'PWA_PLAN' }, { done: (ty) => ty === 'PWA_PLAN', timeoutMs: 15000 }); } catch { host.toast(t('Önbellek durumu alınamadı'), true); return; }
  const store = await storageInfo();
  const rows = statusRows(st);
  const order = sortGroupIds(rows.map((r) => r.id));
  rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const h = host.h;
  const checks = new Map();
  const infos = new Map();
  await host.openDlg((f, resolve, close) => {
    const list = h('div', { class: 'pwa-groups' }, ...rows.map((r) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = r.state === 'full';
      cb.disabled = r.state === 'full';
      checks.set(r.id, cb);
      return h('label', { style: 'display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;margin:3px 0;font-weight:normal' }, cb,
        h('span', {}, groupLabel(r.id)), infos.set(r.id, h('small', { class: 'muted' }, `${fmtMB(r.bytes, getLang())} · ${stateLabel(r)}`)).get(r.id));
    }));
    const msg = h('div', { class: 'muted' });
    const bar = h('progress', { max: '1', value: '0', style: 'width:100%;display:none' });
    const mode = currentInstallMode();
    const installBtn = mode === 'prompt' ? h('button', { class: 'btn', type: 'button', onclick: () => { close(); resolve(null); promptInstall(); } }, t('Uygulamayı yükle')) : null;
    const persistBtn = store.persisted === false && navigator.storage?.persist
      ? h('button', { class: 'btn', type: 'button', onclick: async () => {
        const ok = await navigator.storage.persist().catch(() => false);
        msg.textContent = ok ? t('Kalıcı depolama verildi: tarayıcı yer darlığında önbelleği kendiliğinden silmez.') : t('Tarayıcı kalıcı depolamayı vermedi (uygulamayı yüklemek ya da yer imine eklemek yardımcı olabilir).');
      } }, t('Kalıcı depolama iste')) : null;
    const dl = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      const groups = [...checks].filter(([, cb]) => cb.checked && !cb.disabled).map(([id]) => id);
      if (!groups.length) { msg.textContent = t('İndirilecek grup seçilmedi'); return; }
      dl.disabled = true;
      bar.style.display = '';
      try {
        const r = await swRequest(worker, { type: 'PWA_CACHE', groups }, {
          done: (ty) => ty === 'PWA_CACHED', timeoutMs: 10 * 60 * 1000,
          onMessage: (d) => { if (d.type === 'PWA_PROGRESS' && d.total) { bar.value = d.done / d.total; msg.textContent = t('{done} / {total} dosya', { done: d.done, total: d.total }); } },
        });
        msg.textContent = r.failed ? t('{n} dosya indirilemedi; bağlantıyı denetleyip yeniden deneyin.', { n: r.failed }) : t('Seçilen modüller çevrimdışı kullanıma hazır.');
        if (!r.failed) for (const id of groups) { const cb = checks.get(id); if (cb) cb.disabled = true; const row = rows.find((x) => x.id === id); const el = infos.get(id); if (row && el) el.textContent = `${fmtMB(row.bytes, getLang())} · ${stateLabel({ state: 'full' })}`; }
      } catch { msg.textContent = t('İndirme tamamlanamadı'); }
      dl.disabled = false;
    } }, t('Çevrimdışı için indir'));
    f.append(
      h('h2', {}, t('Çevrimdışı kullanım')),
      h('p', { class: 'muted' }, t('Sürüm {version}. Uygulama çekirdeği ({core}) ilk açılışta önbelleğe alınır ve internetsiz açılır. Aşağıdaki modüller ilk kullanımda iner; isterseniz şimdi indirebilirsiniz.', { version: st.version, core: fmtMB(st.coreBytes, getLang()) })),
      list,
      h('p', { class: 'muted' }, store.usage != null
        ? t('Bu site için kullanılan depolama: {usage} / {quota}', { usage: fmtMB(store.usage, getLang()), quota: store.quota != null ? fmtMB(store.quota, getLang()) : '?' })
        : t('Depolama bilgisi yok')),
      h('p', { class: 'muted' }, store.persisted ? t('Depolama kalıcı: tarayıcı önbelleği kendiliğinden silmez.') : t('Depolama kalıcı değil: tarayıcı yer darlığında önbelleği silebilir.')),
      h('p', { class: 'muted' }, t('Dosyalar yalnız VoltCAD sitesinden indirilir; çizimleriniz gönderilmez.')),
      bar, msg,
      h('div', { class: 'actions' }, persistBtn, installBtn,
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')), dl));
  });
}

async function promptInstall() {
  const host = H();
  const mode = currentInstallMode();
  if (mode === 'desktop') { host?.toast(t('Masaüstü sürümü zaten kurulu bir uygulamadır.')); return; }
  if (mode === 'installed') { host?.toast(t('VoltCAD zaten uygulama olarak açık.')); return; }
  if (mode === 'insecure') { host?.toast(t('Yükleme için sayfa güvenli bağlantıyla (https) açılmalı.'), true); return; }
  if (mode === 'ios-manual') { host?.toast(t('iPhone/iPad: Safari\'de Paylaş düğmesine dokunun, sonra "Ana Ekrana Ekle"yi seçin.')); return; }
  if (mode !== 'prompt') { host?.toast(t('Tarayıcı yükleme önermiyor. Adres çubuğundaki "Yükle" simgesini ya da tarayıcı menüsünü kullanın.')); return; }
  const ev = deferredPrompt;
  deferredPrompt = null; // olay bir kez kullanılabilir
  try {
    await ev.prompt();
    const choice = await ev.userChoice;
    if (choice?.outcome !== 'accepted') host?.toast(t('Yükleme iptal edildi'));
  } catch { host?.toast(t('Yükleme penceresi açılamadı'), true); }
}

async function checkUpdate() {
  const host = H();
  if (!SW_OK) { host?.toast(DESKTOP ? t('Masaüstü güncellemeleri kurulum paketiyle gelir.') : t('Bu tarayıcı çevrimdışı kullanımı desteklemiyor (service worker yok).')); return; }
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) { host?.toast(t('Çevrimdışı önbellek henüz etkin değil (güvenli bağlantı gerekir; sayfayı bir kez yenileyin).'), true); return; }
  try { await reg.update(); lastCheck = Date.now(); } catch { host?.toast(t('Güncelleme kontrol edilemedi (çevrimdışı olabilirsiniz)'), true); return; }
  if (reg.waiting || reg.installing) { if (reg.waiting) showUpdateBanner(reg.waiting); else host?.toast(t('Yeni sürüm indiriliyor…')); } else host?.toast(t('En son sürümü kullanıyorsunuz'));
}

registerCommand(['PWADURUM', 'PWASTATUS'], 'pwastatus');
registerAction('pwastatus', () => { showStatus(); });
registerCommand(['UYGULAMAYUKLE', 'PWAINSTALL'], 'pwainstall');
registerAction('pwainstall', () => { promptInstall(); });
registerCommand(['GUNCELLEMEDENETLE', 'PWAUPDATE'], 'pwaupdate');
registerAction('pwaupdate', () => { checkUpdate(); });

if (SW_OK) {
  registerMenuItem({ label: t('Çevrimdışı kullanım…'), kbd: 'PWADURUM', run: () => showStatus() });
  registerMenuItem({ label: t('Uygulamayı yükle…'), kbd: 'UYGULAMAYUKLE', run: () => promptInstall() });
}
