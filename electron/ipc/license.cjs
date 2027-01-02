// Hesap ve yetki — ana süreç (ad alanı 'license'). Ayrıntı: docs/features/hesap-yetki.md
//
//  1. Şifreli önbellek: yetki belirteci + yenileme belirteci tek JSON olarak işletim sistemi kasasıyla şifrelenir
//     (Electron safeStorage ASENKRON API; electron/ipc/secrets.cjs ile aynı ilke: senkron yöntemler kullanılmaz). Linux'ta
//     arka uç 'basic_text' / 'unknown' ise DİSKE YAZILMAZ (NO_KEYRING): oluşturucu oturum belleğinde tutar. Dosya:
//     <userData>/license-cache.json {v:1, at, blob (base64)}; yazım atomik, izin 0600. Linux'ta kayıt yokken 'status' ve
//     'load' anahtarlığı açmaz; sabit anahtarlı ('v10') çıktı yazılmaz (gerekçe: electron/ipc/secrets.cjs). Eski sürümün
//     böyle yazdığı önbellek okunur ve yeniden şifrelenir; olmazsa eskisi kalır, 'load' {weak: true} döndürür.
//  2. Cihaz kimliği: rastgele 32 bayt <userData>/license-device.json; oluşturucuya yalnız özeti gider
//     (base64url SHA-256("voltcad-device-v1:" + kimlik)). Donanım bilgisi OKUNMAZ (KVKK md. 4 veri en aza indirme).
//  3. RFC 8252 loopback yönlendirme: 127.0.0.1 üzerinde rastgele portta geçici dinleyici (yalnız GET /callback), sistem
//     tarayıcısı shell.openExternal ile açılır. Açılacak adres authStart'ta bildirilen hesap sunucusu kökeninin
//     /oauth/authorize yolu olmalı ve redirect_uri bu dinleyiciyi göstermeli; başka adres açılmaz.
//  Ağa ÇIKMAZ: belirteç değişimi ve yenileme oluşturucudan çıkış kapısıyla (egressSend) yapılır.
'use strict';
const path = require('node:path');
const nodeFs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
const { t } = require('../i18n.cjs');
const { isWeakBlob } = require('./secrets.cjs');

const CACHE_FILE = 'license-cache.json';
const DEVICE_FILE = 'license-device.json';
const UNSAFE_BACKENDS = ['basic_text', 'unknown'];
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_CACHE = 32 * 1024;

const err = (code, message) => Object.assign(new Error(message), { code });

function atomicWrite(fs, p, text) {
  try { fs.mkdirSync(path.dirname(p), { recursive: true }); } catch { /* var */ }
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, p);
}

/** Şifreli önbellek + cihaz kimliği. Bağımlılıklar enjekte edilir (sınanabilir). */
function createLicenseVault({ safeStorage, dir, fs = nodeFs, platform = process.platform, now = () => Date.now() } = {}) {
  const base = () => (typeof dir === 'function' ? dir() : dir) || '';
  const file = (n) => (base() ? path.join(base(), n) : '');

  let denied = false; // Linux: anahtarlık bu oturumda açılamadı
  const noKeyring = () => err('NO_KEYRING', t('İşletim sistemi kasası kullanılamıyor; lisans bilgisi diske yazılmadı (yalnız bu oturumda geçerli).'));

  /** open: kasayı gerçekten aç (yalnız kaydederken) */
  async function status({ open = false } = {}) {
    let hasCache = false;
    try { hasCache = !!file(CACHE_FILE) && fs.existsSync(file(CACHE_FILE)); } catch { hasCache = false; }
    const lazy = platform === 'linux' && !open && !hasCache;
    let available = lazy ? null : false; // null: sorulmadı
    if (!lazy) try { available = !!(safeStorage && typeof safeStorage.isAsyncEncryptionAvailable === 'function' && await safeStorage.isAsyncEncryptionAvailable()); } catch { available = false; }
    let backend = '';
    if (platform === 'linux') { try { backend = String(safeStorage?.getSelectedStorageBackend?.() ?? 'unknown'); } catch { backend = 'unknown'; } }
    let reason = '';
    if (available === false || (denied && !open)) reason = 'NO_ENCRYPTION';
    else if (platform === 'linux' && UNSAFE_BACKENDS.includes(backend)) reason = 'BASIC_TEXT';
    return { persistent: !reason, reason, backend, hasCache };
  }

  async function save(data) {
    const s = String(data ?? '');
    if (!s || s.length > MAX_CACHE) throw err('SCHEMA', t('Lisans önbelleği geçersiz'));
    if (denied) throw noKeyring(); // vazgeçilen parola penceresi her kayıtta yeniden açılmasın
    const st = await status({ open: true });
    if (!st.persistent) { denied = st.reason === 'NO_ENCRYPTION' && platform === 'linux'; throw noKeyring(); }
    const p = file(CACHE_FILE);
    if (!p) throw err('NO_PATH', t('Lisans önbelleği yolu yok'));
    let buf = null;
    try { buf = await safeStorage.encryptStringAsync(s); } catch (x) { if (platform !== 'linux') throw x; }
    denied = platform === 'linux' && (!buf || isWeakBlob(buf, platform));
    if (denied) throw noKeyring();
    const blob = Buffer.from(buf).toString('base64');
    atomicWrite(fs, p, JSON.stringify({ v: 1, at: now(), blob }));
    return { saved: true };
  }

  async function load() {
    const p = file(CACHE_FILE);
    if (!p) return { data: null };
    let j;
    try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return { data: null }; }
    if (!j || j.v !== 1 || typeof j.blob !== 'string') return { data: null };
    try {
      const r = await safeStorage.decryptStringAsync(Buffer.from(j.blob, 'base64'));
      const text = r && typeof r === 'object' ? r.result : r;
      let weak = isWeakBlob(Buffer.from(j.blob, 'base64'), platform);
      if (weak || (r && typeof r === 'object' && r.shouldReEncrypt)) { try { await save(String(text)); weak = false; } catch { /* eski kayıt kalır */ } }
      return { data: String(text), ...(weak ? { weak: true } : {}) };
    } catch { return { data: null }; }
  }

  function clear() { const p = file(CACHE_FILE); try { if (p) fs.unlinkSync(p); } catch { /* yok */ } return { cleared: true }; }

  let sessionId = null; // dosya okunamıyor / yazılamıyorsa oturum boyunca aynı kimlik (her çağrı yeni cihaz sayılmasın)
  function deviceId() {
    const p = file(DEVICE_FILE);
    let raw = sessionId, writable = true;
    try { const j = JSON.parse(fs.readFileSync(p, 'utf8')); if (typeof j.id === 'string' && /^[A-Za-z0-9_-]{43}$/.test(j.id)) raw = sessionId = j.id; } catch (e) { writable = !e.code || e.code === 'ENOENT'; /* kilitli dosyadaki kimliğin üzerine yazılmaz */ }
    if (!raw) {
      raw = sessionId = crypto.randomBytes(32).toString('base64url');
      if (p && writable) { try { atomicWrite(fs, p, JSON.stringify({ v: 1, id: raw })); } catch { /* yazılamadı: oturum boyunca aynı */ } }
    }
    return { device: crypto.createHash('sha256').update('voltcad-device-v1:' + raw).digest('base64url') };
  }

  return { status, save, load, clear, deviceId };
}

/** Kabul edilen hesap sunucusu kökeni: https ya da (geliştirme) loopback http */
function normIssuer(s) {
  let u;
  try { u = new URL(String(s)); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === 'localhost')) return u.origin;
  return null;
}

const DONE_HTML = (title, msg) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:15px system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 16px;color:#1d2430}</style></head><body><h1>${title}</h1><p>${msg}</p></body></html>`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** RFC 8252 loopback giriş akışları */
function createLoopbackAuth({ openExternal, timeoutMs = AUTH_TIMEOUT_MS, httpMod = http } = {}) {
  const flows = new Map(); // id → {server, issuer, redirectUri, result, waiters, timer}

  function finish(f, result) {
    if (f.result) return;
    f.result = result;
    clearTimeout(f.timer);
    for (const w of f.waiters) w(result);
    f.waiters = [];
    try { f.server.close(); } catch { /* kapalı */ }
    setTimeout(() => flows.delete(f.id), 60000).unref?.();
  }

  async function start({ issuer }) {
    const iss = normIssuer(issuer);
    if (!iss) throw err('SCHEMA', t('Hesap sunucusu adresi geçersiz'));
    const id = crypto.randomBytes(16).toString('hex');
    const f = { id, issuer: iss, result: null, waiters: [], server: null, redirectUri: '', state: '', timer: null };
    f.server = httpMod.createServer((req, res) => {
      let u = null;
      try { u = new URL(req.url, 'http://127.0.0.1'); } catch { /* bozuk istek satırı ana süreci düşürmesin */ }
      const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' };
      if (req.method !== 'GET' || u?.pathname !== '/callback') { res.writeHead(404, headers); res.end(); return; }
      const q = u.searchParams;
      // başka bir sayfanın / programın bu kapıya gönderdiği istek girişi bozmasın: yalnız beklenen state kabul edilir (giriş
      // sayfası henüz açılmadıysa hiçbiri)
      if (!f.opened || (f.state && q.get('state') !== f.state)) { res.writeHead(400, headers); res.end(); return; }
      const result = { code: q.get('code') || '', state: q.get('state') || '', iss: q.get('iss') || '', error: q.get('error') || '', error_description: (q.get('error_description') || '').slice(0, 300) };
      const ok = !!result.code && !result.error;
      res.writeHead(200, headers);
      res.end(ok ? DONE_HTML(esc(t('Giriş tamamlandı')), esc(t('VoltCAD uygulamasına dönebilirsiniz; bu sekmeyi kapatabilirsiniz.')))
        : DONE_HTML(esc(t('Giriş tamamlanamadı')), esc(result.error_description || result.error || t('Bilinmeyen hata'))));
      finish(f, result);
    });
    await new Promise((resolve, reject) => { f.server.once('error', reject); f.server.listen(0, '127.0.0.1', resolve); });
    f.redirectUri = `http://127.0.0.1:${f.server.address().port}/callback`;
    f.timer = setTimeout(() => finish(f, { error: 'timeout' }), timeoutMs);
    f.timer.unref?.();
    flows.set(id, f);
    return { id, redirectUri: f.redirectUri };
  }

  async function open({ id, url }) {
    const f = flows.get(id);
    if (!f || f.result) throw err('NO_FLOW', t('Giriş akışı bulunamadı'));
    let u;
    try { u = new URL(String(url)); } catch { throw err('SCHEMA', t('Giriş adresi geçersiz')); }
    if (u.origin !== f.issuer || u.pathname !== '/oauth/authorize' || u.searchParams.get('redirect_uri') !== f.redirectUri
      || u.searchParams.get('code_challenge_method') !== 'S256' || !u.searchParams.get('code_challenge')) {
      throw err('SCHEMA', t('Giriş adresi hesap sunucusuyla eşleşmiyor'));
    }
    f.state = u.searchParams.get('state') || '';
    f.opened = true;
    await openExternal(u.toString());
    return { opened: true };
  }

  function wait({ id }) {
    const f = flows.get(id);
    if (!f) return Promise.resolve({ error: 'no_flow' });
    if (f.result) return Promise.resolve(f.result);
    return new Promise((resolve) => f.waiters.push(resolve));
  }

  function cancel({ id }) { const f = flows.get(id); if (f) finish(f, { error: 'cancelled' }); return { cancelled: !!f }; }

  return { start, open, wait, cancel, _flows: flows };
}

const ID = { type: 'string', pattern: '^[0-9a-f]{32}$' };
const SCHEMAS = {
  status: { type: 'null' },
  load: { type: 'null' },
  save: { type: 'object', required: ['data'], props: { data: { type: 'string', minLength: 2, maxLength: MAX_CACHE } } },
  clear: { type: 'null' },
  deviceId: { type: 'null' },
  authStart: { type: 'object', required: ['issuer'], props: { issuer: { type: 'string', maxLength: 300 } } },
  authOpen: { type: 'object', required: ['id', 'url'], props: { id: ID, url: { type: 'string', maxLength: 4096 } } },
  authWait: { type: 'object', required: ['id'], props: { id: ID } },
  authCancel: { type: 'object', required: ['id'], props: { id: ID } },
};

let vault = null, auth = null;

module.exports = {
  ns: 'license',
  register(ipc, ctx = {}) {
    let safeStorage = ctx.safeStorage || null;
    if (!safeStorage) { try { safeStorage = require('electron').safeStorage; } catch { safeStorage = null; } }
    vault = createLicenseVault({ safeStorage, dir: () => (typeof ctx.userData === 'function' ? ctx.userData() : ''), fs: ctx.fs || nodeFs, platform: ctx.platform || process.platform });
    const shell = ctx.shell || (() => { try { return require('electron').shell; } catch { return null; } })();
    auth = createLoopbackAuth({ openExternal: (u) => (shell ? shell.openExternal(u) : Promise.reject(err('NO_SHELL', 'shell yok'))) });
    ipc.handle('status', SCHEMAS.status, async () => vault.status());
    ipc.handle('load', SCHEMAS.load, async () => vault.load());
    ipc.handle('save', SCHEMAS.save, async (p) => vault.save(p.data));
    ipc.handle('clear', SCHEMAS.clear, async () => vault.clear());
    ipc.handle('deviceId', SCHEMAS.deviceId, async () => vault.deviceId());
    ipc.handle('authStart', SCHEMAS.authStart, async (p) => auth.start(p));
    ipc.handle('authOpen', SCHEMAS.authOpen, async (p) => auth.open(p));
    ipc.handle('authWait', SCHEMAS.authWait, async (p) => auth.wait(p));
    ipc.handle('authCancel', SCHEMAS.authCancel, async (p) => auth.cancel(p));
  },
  createLicenseVault, createLoopbackAuth, normIssuer, SCHEMAS, CACHE_FILE, DEVICE_FILE,
  get vault() { return vault; },
  _reset() { vault = null; auth = null; },
};
