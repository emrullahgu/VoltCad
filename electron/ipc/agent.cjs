// Yapay zekâ ajanı sağlayıcılarının ana süreç yarısı (ad alanı 'agent'). Ayrıntı: docs/features/agent-providers.md
//
//  - Anahtar ANA SÜREÇTE, yalnız bellekte tutulur (setKey / clearKey / hasKey). Oluşturucuya hiçbir yanıt ya da olayla
//    geri gönderilmez; sağlayıcı yanıt metninde geçerse t('[gizli]') ile değiştirilir.
//  - Anahtar SAĞLAYICININ KÖKENİNE ve kimlik şemasına bağlıdır: setKey {provider, key, origin, auth}. request yalnız
//    bağlı kökene anahtar ekler; başka bir köken (izin listesinde olsa da) NOT_ALLOWED ile reddedilir ve ağ çağrılmaz.
//    Şema her zaman saklanan şemadır (oluşturucunun 'auth' alanı yalnız "anahtar bekliyorum" ipucudur). Oluşturucu
//    sağlayıcı adresini / şemasını değiştirirse anahtarı siler (src/agent/providers/index.js upsert); yeni bağ için
//    anahtarın yeniden girilmesi gerekir — var olan bir anahtarı başka kökene yeniden bağlayan çağrı YOKTUR.
//  - Kalıcı güvenli kasa (safeStorage) 4C biriminde (agent-keys-privacy) gelir: o birim
//    setKeyResolver(async (provider) => ({key, origin, auth}) | null) ile bağlanır (bağsız düz dize kabul edilmez).
//  - request: oluşturucudaki çıkış kapısı (rıza → önizleme → denetim kaydı) onayladıktan sonra çağrılır. Burada ikinci
//    savunma hattı olarak electron/ipc/egress.cjs izin listesi denetlenir (rızasız kökene istek atılmaz). İstek
//    net.fetch ile, çerezsiz ve YÖNLENDİRMESİZ yapılır (redirect:'error': anahtar başka kökene taşınmaz). Yanıt
//    parçaları 'chunk' olaylarıyla akar; önce 'head' (durum + seçili başlıklar) gelir.
//  - abort: süren isteği keser.
'use strict';
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
const { t } = require('../i18n.cjs');
const egress = require('./egress.cjs');

const MAX_BODY = 16 * 1048576;          // istek gövdesi (geçmiş + araç sonuçları)
const MAX_RESPONSE = 32 * 1048576;      // yanıt üst sınırı
const TIMEOUT_MS = 15 * 60 * 1000;      // uzun akışlı yanıtlar
const PASS_HEADERS = ['content-type', 'retry-after', 'request-id', 'x-request-id', 'anthropic-organization-id'];
const AUTH_HEADERS = ['authorization', 'x-api-key', 'api-key', 'cookie', 'proxy-authorization'];

const keys = new Map();        // sağlayıcı kimliği → {key, origin (normPattern), auth}
const inflight = new Map();    // istek kimliği → AbortController
let keyResolver = null;

/** 4C güvenli kasası için: anahtar bellekte yoksa sorulur. fn(provider) → Promise<string|null> */
function setKeyResolver(fn) { keyResolver = typeof fn === 'function' ? fn : null; }

const KEY_SCHEMES = ['x-api-key', 'bearer', 'api-key'];

/** {key, origin, auth} → doğrulanmış bağ ya da null. Köken tam köken olmalı (joker / '*' kapı yok). */
function makeBinding(b) {
  if (!b || typeof b !== 'object') return null;
  const key = typeof b.key === 'string' ? b.key.trim() : '';
  if (!key || !KEY_SCHEMES.includes(b.auth)) return null;
  const o = egress.normPattern(b.origin, { lan: true });
  if (!o || o.wildcard || o.port === '*') return null;
  return { key, auth: b.auth, origin: o };
}

async function bindingFor(provider) {
  if (keys.has(provider)) return keys.get(provider);
  if (!keyResolver) return null;
  try { return makeBinding(await keyResolver(provider)); } catch { return null; }
}

/** URL bağın kökeninde mi (şema + ana makine + kapı birebir) */
function sameOrigin(origin, u) {
  return !!origin && !!u && origin.scheme === u.scheme && origin.host === u.host && origin.port === u.port;
}

/** Metinde anahtar geçiyorsa gizle (sunucu anahtarı hata iletisinde yankılarsa) */
function scrub(text, key) {
  let s = String(text);
  if (key && key.length >= 8) s = s.split(key).join(t('[gizli]'));
  return s;
}

function authHeaders(scheme, key) {
  if (!key || scheme === 'none') return {};
  if (scheme === 'x-api-key') return { 'x-api-key': key };
  if (scheme === 'api-key') return { 'api-key': key };
  if (scheme === 'bearer') return { authorization: `Bearer ${key}` };
  return {};
}

function pickHeaders(h) {
  const out = {};
  for (const k of PASS_HEADERS) { const v = h && typeof h.get === 'function' ? h.get(k) : null; if (v != null) out[k] = String(v); }
  return out;
}

const PROVIDER = { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,47}$', maxLength: 48 };
const SCHEMAS = {
  setKey: { type: 'object', required: ['provider', 'key', 'origin', 'auth'], props: {
    provider: PROVIDER, key: { type: 'string', minLength: 1, maxLength: 4096 },
    origin: { type: 'string', maxLength: 300 }, auth: { type: 'string', enum: KEY_SCHEMES },
  } },
  clearKey: { type: 'object', required: ['provider'], props: { provider: PROVIDER } },
  hasKey: { type: 'object', required: ['provider'], props: { provider: PROVIDER } },
  request: { type: 'object', required: ['id', 'provider', 'url'], maxBytes: MAX_BODY + 65536, props: {
    id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$', maxLength: 64 },
    provider: PROVIDER,
    url: { type: 'string', maxLength: 8192 },
    method: { type: 'string', enum: ['GET', 'POST'] },
    headers: { type: 'object', maxKeys: 32, additional: { type: 'string', maxLength: 4096 } },
    body: { type: ['string', 'null'], maxLength: MAX_BODY },
    auth: { type: 'string', enum: ['x-api-key', 'bearer', 'api-key', 'none'] },
    stream: { type: 'boolean' },
  } },
  abort: { type: 'object', required: ['id'], props: { id: { type: 'string', maxLength: 64 } } },
  status: { type: 'null' },
};

/**
 * İsteği yap. emit(olay, veri) oluşturucuya olay gönderir. Dönüş {ok, status, headers, chunks, body?}.
 * stream:false ise gövde sonuçta 'body' olarak döner (olay yok).
 */
async function doRequest(net, p, emit) {
  const u = egress.parseUrl(p.url);
  if (!egress.allowedUrl(p.url)) {
    throw Object.assign(new Error(t('Bu adres çıkış izin listesinde değil: {origin}', { origin: (u && u.origin) || String(p.url).slice(0, 80) })), { code: 'NOT_ALLOWED' });
  }
  // anahtar yalnız bağlı olduğu kökene gider; şema saklanan şemadır (p.auth seçemez)
  const bind = await bindingFor(p.provider);
  if (bind && !sameOrigin(bind.origin, u)) {
    throw Object.assign(new Error(t('Bu sağlayıcının anahtarı {bound} adresine bağlı; {origin} adresine gönderilmez', { bound: bind.origin.text, origin: u.origin })), { code: 'NOT_ALLOWED' });
  }
  if (!bind && p.auth && p.auth !== 'none') throw Object.assign(new Error(t('API anahtarı girilmemiş')), { code: 'NO_KEY' });
  const scheme = bind ? bind.auth : 'none';
  const key = bind ? bind.key : null;
  const headers = {};
  for (const [k, v] of Object.entries(p.headers || {})) if (!AUTH_HEADERS.includes(k.toLowerCase())) headers[k] = v;
  Object.assign(headers, authHeaders(scheme, key));
  if (inflight.has(p.id)) throw Object.assign(new Error('IPC: id in use'), { code: 'BUSY' });
  const ctrl = new AbortController();
  inflight.set(p.id, ctrl);
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  if (timer.unref) timer.unref();
  try {
    let res;
    try {
      res = await net.fetch(p.url, { method: p.method || 'GET', headers, body: p.body == null ? undefined : p.body, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
    } catch (err) {
      if (ctrl.signal.aborted) throw Object.assign(new Error(t('İptal edildi')), { code: 'CANCELLED' });
      throw Object.assign(new Error(scrub((err && err.message) || err, key)), { code: 'NET' });
    }
    const head = { id: p.id, status: res.status, headers: pickHeaders(res.headers) };
    const stream = p.stream !== false;
    if (stream) emit('head', head);
    let n = 0, size = 0, text = '', carry = '';
    const dec = new TextDecoder();
    const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
    // anahtar iki parçaya bölünmüş gelebilir: her parçanın son (anahtar uzunluğu - 1) karakteri bir sonrakine bekletilir
    const hold = key && key.length >= 8 ? key.length - 1 : 0;
    const push = (s, final = false) => {
      size += s.length;
      if (size > MAX_RESPONSE) throw Object.assign(new Error(t('Yanıt çok büyük')), { code: 'TOO_BIG' });
      const x = scrub(carry + s, key);
      let cut = final ? x.length : Math.max(0, x.length - hold);
      if (cut > 0 && cut < x.length && /[\udc00-\udfff]/.test(x[cut])) cut--; // vekil çifti bölünmesin
      carry = x.slice(cut);
      const out = x.slice(0, cut);
      if (!out) return;
      if (stream) emit('chunk', { id: p.id, seq: n++, text: out }); else text += out;
    };
    try {
      if (reader) {
        while (true) {
          const r = await reader.read();
          if (r.done) break;
          push(dec.decode(r.value, { stream: true }));
        }
        push(dec.decode(), true);
      } else push(await res.text(), true);
    } catch (err) {
      if (ctrl.signal.aborted) throw Object.assign(new Error(t('İptal edildi')), { code: 'CANCELLED' });
      throw err.code ? err : Object.assign(new Error(scrub((err && err.message) || err, key)), { code: 'NET' });
    }
    const out = { ok: res.status >= 200 && res.status < 300, status: res.status, headers: head.headers, chunks: n };
    if (!stream) out.body = text;
    return out;
  } finally {
    clearTimeout(timer);
    inflight.delete(p.id);
  }
}

module.exports = {
  ns: 'agent',
  register(ipc, ctx) {
    const emit = (ev, data) => ipc.emit(ev, data);
    ipc.handle('setKey', SCHEMAS.setKey, async (p) => {
      const b = makeBinding(p);
      if (!b) throw Object.assign(new Error(t('Geçersiz sağlayıcı adresi: {url}', { url: String(p.origin).slice(0, 120) })), { code: 'SCHEMA' });
      keys.set(p.provider, b);
      return { set: true };
    });
    ipc.handle('clearKey', SCHEMAS.clearKey, async (p) => { keys.delete(p.provider); return { set: false }; });
    ipc.handle('hasKey', SCHEMAS.hasKey, async (p) => ({ set: !!(await bindingFor(p.provider)) }));
    ipc.handle('request', SCHEMAS.request, async (p) => {
      const net = ctx && ctx.net;
      if (!net || typeof net.fetch !== 'function') throw new Error(t('Ağ modülü yok'));
      return doRequest(net, p, emit);
    });
    ipc.handle('abort', SCHEMAS.abort, async (p) => { const c = inflight.get(p.id); if (c) c.abort(); return { aborted: !!c }; });
    ipc.handle('status', SCHEMAS.status, async () => ({ providers: [...keys.keys()].length, inflight: inflight.size }));
  },
  // 4C güvenli kasası ve testler için
  SCHEMAS, setKeyResolver, doRequest, scrub,
  _reset() { keys.clear(); for (const c of inflight.values()) c.abort(); inflight.clear(); keyResolver = null; },
};
