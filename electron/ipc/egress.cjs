// Çıkış kapısının ana süreç yarısı (ad alanı 'egress'). Ayrıntı: docs/features/privacy.md
//
//  - İzin listesi: oluşturucu (src/ext/privacy.js) rızası verilmiş hedeflerin köken desenlerini 'setAllow' ile bildirir.
//  - webRequest filtresi (main.cjs kurar): http/https/ws/wss isteği izin listesinde değilse KESİLİR ve oluşturucuya
//    'blocked' olayı gider (denetim kaydına düşer). app:, file:, data:, blob:, devtools: gibi yerel şemalar etkilenmez.
//  - 'fetch': masaüstünde çıkış isteği oluşturucunun CSP'sine takılmadan ana süreçten (Electron net.request) yapılır;
//    yalnız izin listesindeki kökene, çerezsiz, yönlendirmeler tek tek denetlenerek. Rıza / önizleme / denetim kaydı
//    oluşturucudaki kapıda (src/privacy/egress.js) yapılır; bu katman ikinci savunma hattıdır.
//  - CSP: index.html <meta> ve app:// başlığı CSP_POLICY ile aynıdır (tests/egress.test.js denetler).
// Köken eşleme kuralları src/privacy/egress.js normPattern / originMatches ile aynıdır (aynı test tablosuyla sınanır).
'use strict';
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
const { t } = require('../i18n.cjs');

const CSP_CONNECT = Object.freeze([
  "'self'", 'data:', 'blob:',
  'http://127.0.0.1:*', 'http://localhost:*',
  'ws:',
  'https://api.anthropic.com', 'https://api.openai.com', 'https://*.openai.azure.com',
  'https://*.github.io', 'https://raw.githubusercontent.com',
  // OCCT WASM (B-rep) ilk kullanımda onayla indirme kaynakları (src/brep/manifest.js)
  'https://registry.npmjs.org', 'https://cdn.jsdelivr.net', 'https://unpkg.com',
]);
const CSP_POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src " + CSP_CONNECT.join(' ') + "; object-src 'none'; base-uri 'self'; form-action 'self'";

const DEFAULT_PORT = { 'https:': '443', 'http:': '80', 'wss:': '443', 'ws:': '80' };
const NET_SCHEMES = new Set(['https:', 'http:', 'wss:', 'ws:']);
const MAX_BODY = 32 * 1048576;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 120000;

function isLoopbackHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && +m[1] === 127 && m.slice(1).every((x) => +x <= 255);
}
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (isLoopbackHost(h)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m || !m.slice(1).every((x) => +x <= 255)) return false;
  const a = +m[1], b = +m[2];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function parseUrl(u) {
  let x;
  try { x = new URL(String(u)); } catch { return null; }
  if (!NET_SCHEMES.has(x.protocol) || !x.hostname || x.username || x.password) return null;
  return { scheme: x.protocol, host: x.hostname.toLowerCase(), port: x.port || DEFAULT_PORT[x.protocol], origin: `${x.protocol}//${x.host.toLowerCase()}`, href: x.href };
}
function normPattern(p, opts = {}) {
  const s = String(p == null ? '' : p).trim();
  const m = /^(https|http|wss|ws):\/\/(\*\.)?(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}|\*))?\/?$/i.exec(s);
  if (!m) return null;
  const scheme = m[1].toLowerCase() + ':';
  const wildcard = !!m[2];
  const host = m[3].toLowerCase();
  const port = m[4] === '*' ? '*' : (m[4] ? String(+m[4]) : DEFAULT_PORT[scheme]);
  if (port !== '*' && (+port < 1 || +port > 65535)) return null;
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;
  const loop = isLoopbackHost(host);
  if (wildcard && (loop || /^[\d.]+$/.test(host) || host.startsWith('[') || host.split('.').length < 2)) return null;
  if (port === '*' && !loop) return null;
  if ((scheme === 'http:' || scheme === 'ws:') && !loop && !(opts.lan && isPrivateHost(host))) return null;
  const text = `${scheme}//${wildcard ? '*.' : ''}${host}${port === DEFAULT_PORT[scheme] ? '' : ':' + port}`;
  return { scheme, host, wildcard, port, loopback: loop, text };
}
function originMatches(pattern, url, opts = {}) {
  const p = typeof pattern === 'string' ? normPattern(pattern, opts) : pattern;
  const u = typeof url === 'string' ? parseUrl(url) : url;
  if (!p || !u || p.scheme !== u.scheme) return false;
  if (p.port !== '*' && p.port !== u.port) return false;
  if (p.wildcard) return u.host.endsWith('.' + p.host) && u.host.length > p.host.length + 1;
  return u.host === p.host;
}

// ---------------------------------------------------------------- izin listesi (süreç başına)
let allow = []; // normPattern sonuçları
let emit = () => {};
let blockedCount = 0;
const lastBlocked = new Map(); // köken → zaman (olay seli önlenir)

/** Desen listesini ayarla (geçersizler atlanır; özel ağ ws/http yalnız {lan:true} desenle). Geçerli desen metinleri döner. */
function setAllow(patterns) {
  const out = [], seen = new Set();
  for (const raw of Array.isArray(patterns) ? patterns : []) {
    const lan = typeof raw === 'object' && raw !== null ? !!raw.lan : false;
    const p = normPattern(typeof raw === 'object' && raw !== null ? raw.pattern : raw, { lan });
    if (p && !seen.has(p.text)) { seen.add(p.text); out.push(p); }
  }
  allow = out;
  return out.map((p) => p.text);
}
const allowedUrl = (url) => { const u = parseUrl(url); return !!u && allow.some((p) => originMatches(p, u)); };

/**
 * webRequest kararı: true → isteğe izin. Ağ dışı şemalar (app:, file:, data:, blob:, devtools:, chrome-extension:) serbest;
 * http/https/ws/wss yalnız izin listesindeyse.
 */
function allowRequest(url) {
  let proto = '';
  try { proto = new URL(String(url)).protocol; } catch { return false; }
  if (!NET_SCHEMES.has(proto)) return true;
  return allowedUrl(url);
}

/** session.defaultSession'a filtreyi kur (main.cjs 'ready' sonrası çağırır) */
function installFilter(session, now = () => Date.now()) {
  // süzgeçsiz dinleyici: bütün istekler (yerel şemalar allowRequest'te serbest bırakılır)
  session.webRequest.onBeforeRequest((details, cb) => {
    const ok = allowRequest(details.url);
    if (!ok) noteBlocked(details.url, now());
    cb({ cancel: !ok });
  });
}
function noteBlocked(url, at) {
  blockedCount++;
  const u = parseUrl(url);
  const origin = u ? u.origin : '';
  if (lastBlocked.has(origin) && at - lastBlocked.get(origin) < 5000) return; // aynı kökene 5 sn içinde tek olay
  lastBlocked.set(origin, at);
  try { emit('blocked', { origin, at }); } catch { /* pencere yok */ }
}

// ---------------------------------------------------------------- ana süreçten istek
const isRedirect = (s) => s === 301 || s === 302 || s === 303 || s === 307 || s === 308;
async function doFetch(net, req) {
  let url = req.url;
  let method = req.method || 'GET';
  let reqHeaders = req.headers || {};
  let body = req.body == null ? undefined : Buffer.from(req.body instanceof ArrayBuffer ? new Uint8Array(req.body) : req.body);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!allowedUrl(url)) throw Object.assign(new Error(t('Bu adres çıkış izin listesinde değil: {origin}', { origin: (parseUrl(url) || {}).origin || String(url).slice(0, 80) })), { code: 'NOT_ALLOWED' });
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    const res = await net.fetch(url, { method, headers: reqHeaders, body, redirect: 'manual', credentials: 'omit', signal });
    const loc = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;
    if (isRedirect(res.status) && loc) {
      if (req.redirect === 'error') throw Object.assign(new Error(t('Yönlendirmeye izin verilmiyor')), { code: 'REDIRECT' });
      if (req.redirect === 'manual') return { ok: false, status: res.status, url, headers: { location: String(loc) }, body: new Uint8Array(0) };
      const next = new URL(loc, url);
      // kimlik başlıkları başka kökene taşınmaz
      if (next.origin !== new URL(url).origin) reqHeaders = Object.fromEntries(Object.entries(reqHeaders).filter(([k]) => !/^(authorization|proxy-authorization|cookie|x-api-key|api-key)$/i.test(k)));
      url = next.href;
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; }
      continue;
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BODY) throw Object.assign(new Error(t('Yanıt çok büyük')), { code: 'TOO_BIG' });
    const headers = {};
    for (const k of ['content-type', 'content-length', 'etag', 'last-modified', 'cache-control']) { const v = res.headers && res.headers.get ? res.headers.get(k) : null; if (v != null) headers[k] = String(v); }
    return { ok: res.status >= 200 && res.status < 300, status: res.status, url, headers, body: buf };
  }
  throw Object.assign(new Error(t('Çok fazla yönlendirme')), { code: 'REDIRECTS' });
}

/**
 * Electron net.request ile istek (masaüstünde asıl yol). Electron 45'te net.fetch redirect:'manual' yönlendirmede
 * yanıt döndürmek yerine "Redirect was cancelled" ile reddeder; bu yüzden her yönlendirme 'redirect' olayında tek tek
 * denetlenir (followRedirect yalnız izin listesindeki hedefe). Çerez gönderilmez (useSessionCookies: false, credentials: 'omit').
 */
function doRequest(net, req) {
  return new Promise((resolve, reject) => {
    let url = req.url, hops = 0, done = false, timer = null;
    const method = req.method || 'GET';
    const fail = (code, msg) => { if (done) return; done = true; clearTimeout(timer); try { r.abort(); } catch { /* yok */ } reject(Object.assign(new Error(msg), { code })); };
    const ok = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
    if (!allowedUrl(url)) { reject(Object.assign(new Error(t('Bu adres çıkış izin listesinde değil: {origin}', { origin: (parseUrl(url) || {}).origin || String(url).slice(0, 80) })), { code: 'NOT_ALLOWED' })); return; }
    const r = net.request({ url, method, redirect: 'manual', credentials: 'omit', useSessionCookies: false, cache: 'no-store' });
    for (const [k, v] of Object.entries(req.headers || {})) { try { r.setHeader(k, v); } catch (err) { fail('HEADER', String(err && err.message || err)); return; } }
    r.on('redirect', (status, _m, redirectUrl) => {
      if (req.redirect === 'error') return fail('REDIRECT', t('Yönlendirmeye izin verilmiyor'));
      if (req.redirect === 'manual') { ok({ ok: false, status, url, headers: { location: String(redirectUrl) }, body: new Uint8Array(0) }); try { r.abort(); } catch { /* yok */ } return; }
      if (++hops > MAX_REDIRECTS) return fail('REDIRECTS', t('Çok fazla yönlendirme'));
      if (!allowedUrl(redirectUrl)) return fail('NOT_ALLOWED', t('Bu adres çıkış izin listesinde değil: {origin}', { origin: (parseUrl(redirectUrl) || {}).origin || String(redirectUrl).slice(0, 80) }));
      url = redirectUrl;
      r.followRedirect();
    });
    r.on('response', (res) => {
      const chunks = []; let n = 0;
      res.on('data', (c) => { n += c.length; if (n > MAX_BODY) fail('TOO_BIG', t('Yanıt çok büyük')); else chunks.push(c); });
      res.on('end', () => {
        // Buffer.concat küçük sonuçları Node'un paylaşılan 8 KB havuzundan alır; havuz ArrayBuffer'ına görünüm döndürmek
        // yapılandırılmış klonda BÜTÜN havuzu (ilgisiz ana süreç belleğini) işleyiciye kopyalar. Sıkı bir kopya döndürülür.
        const buf = Buffer.concat(chunks);
        const headers = {};
        for (const k of ['content-type', 'content-length', 'etag', 'last-modified', 'cache-control']) { const v = res.headers && res.headers[k]; if (v != null) headers[k] = Array.isArray(v) ? v.join(', ') : String(v); }
        ok({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, url, headers, body: new Uint8Array(buf) });
      });
      res.on('error', (err) => fail('NET', String(err && err.message || err)));
    });
    r.on('error', (err) => fail('NET', String(err && err.message || err)));
    timer = setTimeout(() => fail('TIMEOUT', t('Ağ isteği zaman aşımına uğradı')), TIMEOUT_MS);
    if (timer.unref) timer.unref();
    if (req.body != null) r.write(Buffer.from(req.body instanceof ArrayBuffer ? new Uint8Array(req.body) : req.body));
    r.end();
  });
}

const PATTERN = { type: 'string', maxLength: 300 };
const SCHEMAS = {
  setAllow: { type: 'object', required: ['patterns'], props: {
    patterns: { type: 'array', maxItems: 500, items: { type: ['string', 'object'], maxLength: 300, props: { pattern: PATTERN, lan: { type: 'boolean' } }, required: ['pattern'] } },
  } },
  fetch: { type: 'object', required: ['url'], maxBytes: MAX_BODY + 65536, props: {
    url: { type: 'string', maxLength: 8192 },
    method: { type: 'string', enum: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] },
    headers: { type: 'object', maxKeys: 64, additional: { type: 'string', maxLength: 8192 } },
    body: { type: ['bytes', 'string', 'null'], maxLength: MAX_BODY },
    target: { type: 'string', maxLength: 120 },
    redirect: { type: 'string', enum: ['follow', 'error', 'manual'] },
  } },
  status: { type: 'null' },
};

module.exports = {
  ns: 'egress',
  register(ipc, ctx) {
    emit = (ev, data) => ipc.emit(ev, data);
    ipc.handle('setAllow', SCHEMAS.setAllow, async (p) => ({ patterns: setAllow(p.patterns) }));
    ipc.handle('fetch', SCHEMAS.fetch, async (p) => {
      const net = ctx && ctx.net;
      if (!net || (typeof net.request !== 'function' && typeof net.fetch !== 'function')) throw new Error(t('Ağ modülü yok'));
      const req = { ...p, body: typeof p.body === 'string' ? Buffer.from(p.body, 'utf8') : p.body };
      return typeof net.request === 'function' ? doRequest(net, req) : doFetch(net, req);
    });
    ipc.handle('status', SCHEMAS.status, async () => ({ patterns: allow.map((p) => p.text), blocked: blockedCount }));
  },
  // ana süreç ve testler için
  CSP_CONNECT, CSP_POLICY, SCHEMAS,
  isLoopbackHost, isPrivateHost, parseUrl, normPattern, originMatches,
  setAllow, allowRequest, allowedUrl, installFilter, doFetch, doRequest,
  _reset() { allow = []; blockedCount = 0; lastBlocked.clear(); emit = () => {}; },
};
