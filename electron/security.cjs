// Ü0 güvenlik acil düzeltmeleri (docs/arastirma/2026-12-21-urunlesme-plani.md §6, docs/features/security.md)
//   Y-1  gezinme / pencere kilidi: ana pencere ve her webContents yalnız app://local/ içinde kalır; window.open her zaman
//        reddedilir (http/https adresleri varsayılan tarayıcıda açılır), <webview> eklenemez.
//   Y-2  eski düz IPC kanallarında gönderen denetimi: yalnız ana pencerenin app://local/ üst çerçevesi çağırabilir;
//        'print-image' yalnız data:image/(png|jpeg|webp);base64 ve boyut sınırıyla, 'set-state' yalnız {dirty, title}.
//   O-3  Electron izin istekleri varsayılan RET: kamera / mikrofon / konum / bildirim / MIDI / HID / seri / USB …
//        Yalnız uygulamanın kendi sayfasına panoya yazma ve tam ekran verilir.
// Saf modül: electron'u kendisi yüklemez (main.cjs nesneleri verir), sınamada sahte nesnelerle çalışır (tests/security-electron.test.js).
'use strict';

const APP_ORIGIN = 'app://local';
/** app://local/… (uygulamanın kendi sayfası). 'app://localhost' ya da 'app://local.evil' eşleşmez. */
function isAppUrl(url) {
  if (typeof url !== 'string') return false;
  return url === APP_ORIGIN || url.startsWith(APP_ORIGIN + '/');
}
/** Dış tarayıcıda açılabilecek adres (yalnız http / https; file:, javascript:, data:, özel şemalar hayır) */
function isExternalUrl(url) {
  if (typeof url !== 'string' || url.length > 8192) return false;
  try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; }
}

// ---------------------------------------------------------------- Y-1: gezinme / pencere kilidi
const locked = new WeakSet();
/**
 * webContents'i kilitler (aynı nesneye ikinci çağrı etkisiz):
 *   will-navigate / will-redirect: app://local/ dışı → preventDefault (http/https ise dış tarayıcıda açılır)
 *   setWindowOpenHandler: her zaman deny (http/https dış tarayıcıya)
 *   will-attach-webview: her zaman preventDefault
 * opts.openExternal(url): dış tarayıcı (Electron shell.openExternal)
 */
function lockWebContents(wc, opts = {}) {
  if (!wc || typeof wc !== 'object' || locked.has(wc)) return false;
  locked.add(wc);
  const openExternal = typeof opts.openExternal === 'function' ? opts.openExternal : () => {};
  const ext = (url) => { if (isExternalUrl(url)) { try { Promise.resolve(openExternal(url)).catch(() => {}); } catch { /* yok say */ } } };
  const block = (e, url) => {
    if (isAppUrl(url)) return;
    try { e.preventDefault(); } catch { /* yok say */ }
    ext(url);
  };
  if (typeof wc.on === 'function') {
    // Electron: (event, url) — yeni sürümlerde url ayrıca event.url
    wc.on('will-navigate', (e, url) => block(e, typeof url === 'string' ? url : e && e.url));
    wc.on('will-redirect', (e, url) => block(e, typeof url === 'string' ? url : e && e.url));
    wc.on('will-attach-webview', (e) => { try { e.preventDefault(); } catch { /* yok say */ } });
  }
  // WebRTC CSP'den ve webRequest süzgecinden geçmez; uygulama kullanmaz: doğrudan UDP (STUN, yerel IP) kapalı
  if (typeof wc.setWebRTCIPHandlingPolicy === 'function') { try { wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); } catch { /* yok say */ } }
  if (typeof wc.setWindowOpenHandler === 'function') {
    wc.setWindowOpenHandler((d) => { ext(d && d.url); return { action: 'deny' }; });
  }
  return true;
}
/** Uygulama genelinde: sonradan oluşan her webContents (yazdırma penceresi, gelecekteki pencereler) da kilitlenir */
function installAppGuards(app, opts = {}) {
  if (!app || typeof app.on !== 'function') return false;
  app.on('web-contents-created', (_e, wc) => lockWebContents(wc, opts));
  return true;
}

// ---------------------------------------------------------------- Y-2: IPC gönderen denetimi
/**
 * Gönderen güvenilir mi: çerçeve uygulamanın kendi sayfası (app://local/) ve ÜST çerçeve (iframe değil); ana pencere
 * varsa gönderen onun webContents'i olmalı. getWin: () => BrowserWindow | null.
 */
function isTrustedSender(e, getWin) {
  try {
    if (!e || typeof e !== 'object') return false;
    const f = e.senderFrame;
    if (!f || !isAppUrl(f.url)) return false;
    if (f.parent) return false; // alt çerçeve (iframe): preload köprüsü olmamalı; olsa da kabul edilmez
    const w = typeof getWin === 'function' ? getWin() : null;
    if (w && !(typeof w.isDestroyed === 'function' && w.isDestroyed())) return e.sender === w.webContents;
    return true; // pencere yokken (kapanış / sınama) yalnız çerçeve denetimi
  } catch { return false; }
}
const SENDER_ERROR = 'IPC: güvenilmeyen gönderen';
/**
 * ipcMain sarmalayıcısı: handle() işleyicisi güvenilmeyen gönderende reddeder (Promise ret), on() dinleyicisi yok sayar.
 * Dönen nesnenin .raw alanı asıl ipcMain'dir (kendi gönderen denetimi olan 'vc:call' düzeni için).
 */
function guardIpc(ipcMain, opts = {}) {
  const getWin = opts.getWin;
  const log = typeof opts.log === 'function' ? opts.log : (...a) => console.warn(...a);
  const deny = (ch, e) => { try { log('[güvenlik] reddedildi:', ch, (e && e.senderFrame && String(e.senderFrame.url).slice(0, 120)) || '?'); } catch { /* yok say */ } };
  return {
    raw: ipcMain,
    handle(ch, fn) {
      ipcMain.handle(ch, (e, ...args) => {
        if (!isTrustedSender(e, getWin)) { deny(ch, e); return Promise.reject(new Error(SENDER_ERROR)); }
        return fn(e, ...args);
      });
    },
    on(ch, fn) {
      ipcMain.on(ch, (e, ...args) => {
        if (!isTrustedSender(e, getWin)) { deny(ch, e); return; }
        return fn(e, ...args);
      });
    },
  };
}

// ---------------------------------------------------------------- Y-2: yük sınırları
const PRINT_MAX_BYTES = 64 * 1024 * 1024; // A3 300 dpi PNG rahat sığar
const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** 'print-image' yükü: {dataUrl, title, landscape?} → güvenli kopya ya da null (yön verilmemişse yatay) */
function printPayload(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const { dataUrl, title } = p;
  if (typeof dataUrl !== 'string' || dataUrl.length > PRINT_MAX_BYTES || !DATA_IMAGE_RE.test(dataUrl)) return null;
  const tt = (typeof title === 'string' || typeof title === 'number' ? String(title) : '').replace(/[<>&"'\u0000-\u001f]/g, '').slice(0, 200);
  return { dataUrl, title: tt || 'VoltCAD', ...(p.landscape === false && { landscape: false }) };
}
/** Yazdırma sayfası (betiksiz pencerede yüklenir): resim adresi printPayload'dan geçmiş olmalı */
function printHtml(pl) {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${pl.title}</title><style>@page{size:A3 ${pl.landscape === false ? 'portrait' : 'landscape'};margin:8mm}html,body{margin:0;height:100%}body{display:grid;place-items:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style><img src="${pl.dataUrl}">`;
}
/** 'set-state' yükü: yalnız bilinen alanlar ve türler */
function statePatch(s) {
  const out = {};
  if (!s || typeof s !== 'object' || Array.isArray(s)) return out;
  if (typeof s.dirty === 'boolean') out.dirty = s.dirty;
  if (typeof s.ask === 'boolean') out.ask = s.ask;
  if (typeof s.title === 'string') out.title = s.title.replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
  return out;
}

// ---------------------------------------------------------------- O-3: izin işleyicisi
// Uygulamanın kendi sayfasına verilenler (navigator.clipboard.writeText, tam ekran). Diğer her şey reddedilir.
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);
function permissionAllowed(permission, url) {
  return ALLOWED_PERMISSIONS.has(String(permission)) && isAppUrl(url);
}
function originOf(wc, details, fallback) {
  if (details && typeof details.requestingUrl === 'string' && details.requestingUrl) return details.requestingUrl;
  if (typeof fallback === 'string' && fallback) return fallback;
  try { return wc && typeof wc.getURL === 'function' ? wc.getURL() : ''; } catch { return ''; }
}
/** session.defaultSession'a varsayılan-RET izin işleyicilerini kurar */
function installPermissionHandlers(ses) {
  if (!ses) return false;
  let n = 0;
  if (typeof ses.setPermissionRequestHandler === 'function') {
    ses.setPermissionRequestHandler((wc, permission, cb, details) => { try { cb(permissionAllowed(permission, originOf(wc, details))); } catch { try { cb(false); } catch { /* yok */ } } });
    n++;
  }
  if (typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => permissionAllowed(permission, originOf(wc, details, requestingOrigin)));
    n++;
  }
  if (typeof ses.setDevicePermissionHandler === 'function') { ses.setDevicePermissionHandler(() => false); n++; }
  return n > 0;
}

/**
 * Yazım denetimi kapalı: Chromium, Windows / Linux'ta Hunspell sözlüğünü Google CDN'inden kendiliğinden indirir (çıkış
 * kapısından ve rızadan geçmeyen istek). Pencerelerde webPreferences.spellcheck:false ile birlikte.
 */
function disableSpellcheck(ses) {
  if (!ses || typeof ses.setSpellCheckerEnabled !== 'function') return false;
  ses.setSpellCheckerEnabled(false);
  return true;
}

module.exports = {
  disableSpellcheck,
  APP_ORIGIN, isAppUrl, isExternalUrl, lockWebContents, installAppGuards, isTrustedSender, guardIpc, SENDER_ERROR,
  PRINT_MAX_BYTES, printPayload, printHtml, statePatch, ALLOWED_PERMISSIONS, permissionAllowed, installPermissionHandlers,
};
