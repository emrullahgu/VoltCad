// Çizim verisi çıkış kapısı (egress-gate) — saf mantık, DOM'suz (node --test ile doğrudan sınanır).
// Ayrıntı: docs/features/privacy.md · Arayüz: src/ext/privacy.js · Masaüstü: electron/ipc/egress.cjs
//
// İlke (KVKK 6698 md. 4/5/10/12, GDPR md. 5(1)(c), 25): çizim ve proje verisi makineden YALNIZ açık rızayla çıkar.
//   - Her ağ hedefi bir "hedef" olarak kaydedilir (registerEgressTarget): kimlik, ad, amaç, izinli kökenler.
//   - Rıza hedef başına (isteğe bağlı proje başına) verilir; varsayılan KAPALI.
//   - Her gönderimde önizleme gösterilir (hedef, adres, boyut, SHA-256); kullanıcı vazgeçebilir.
//   - Her deneme yerel denetim kaydına düşer (src/privacy/auditlog.js): zaman, hedef, köken, boyut, özet — içerik YOK.
//   - Yalnız loopback (127.0.0.1 / localhost / ::1) hedefler rızasız olabilir: veri makineden çıkmaz (ör. yerel Ollama).
//   - Azaltma dönüşümleri (redactDrawing / redactGltf): katman adı ve metin silme, orijine taşıma, üst veri / yazar adı
//     çıkarma, yalnız seçim.
//
// Köken eşleme RFC 6454 köken üçlüsüne (şema, ana makine, port) dayanır. Desen biçimleri:
//   https://ornek.com            tam köken (varsayılan port 443)
//   https://*.ornek.com          yalnız alt alan adları (ornek.com'un kendisi DEĞİL)
//   http://127.0.0.1:11434       düz http yalnız loopback için; port '*' yalnız loopback'te
//   ws://192.168.1.5:8787        ws/http özel ağ (RFC 1918) yalnız hedef {lan:true} ise
// Düz http / ws genel internete hiçbir zaman izinli değildir.

import { t } from '../i18n.js';

// ---------------------------------------------------------------- CSP (index.html ve Electron başlığı ile aynı olmalı)
/**
 * connect-src kaynakları. index.html <meta> CSP'si ve electron/ipc/egress.cjs CSP_CONNECT bununla AYNI olmalı
 * (tests/egress.test.js denetler). Dalga 4'ün öngörülen bütün kökenleri burada; sonraki birimler CSP'ye dokunmaz,
 * hedeflerini çalışma anında registerEgressTarget ile bildirir. Listede olmayan kökene web sürümünden çıkılamaz;
 * masaüstünde istek ana süreçten (electron/ipc/egress.cjs → net.fetch) ve yalnız rızalı kökene gider.
 */
export const CSP_CONNECT = Object.freeze([
  "'self'", 'data:', 'blob:',
  // yerel sunucular (Ollama 11434, OpenAI uyumlu yerel sunucular): veri makineden çıkmaz. IPv6 [::1] CSP kaynak sözdiziminde
  // yazılamaz (CSP3 host-source); masaüstünde ana süreç yoluyla kullanılabilir.
  'http://127.0.0.1:*', 'http://localhost:*',
  // Electron LAN ortak çalışma (collab-lan-host); web'de HTTPS sayfasından karışık içerik kuralıyla zaten engellenir
  'ws:',
  // bulut LLM kökenleri (K-A1: varsayılan kapalı, sağlayıcı + proje başına rıza)
  'https://api.anthropic.com', 'https://api.openai.com', 'https://*.openai.azure.com',
  // eklenti mağazası kataloğu (K-S1 kararı bekleniyor: GitHub Pages / ham depo içeriği)
  'https://*.github.io', 'https://raw.githubusercontent.com',
  // OCCT WASM (B-rep) ilk kullanımda onayla indirme kaynakları (src/brep/manifest.js)
  'https://registry.npmjs.org', 'https://cdn.jsdelivr.net', 'https://unpkg.com',
]);
/** Tam CSP ilkesi (index.html <meta> içeriği ve Electron app:// başlığı) */
export const CSP_POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src " + CSP_CONNECT.join(' ') + "; object-src 'none'; base-uri 'self'; form-action 'self'";

// ---------------------------------------------------------------- köken / desen
const DEFAULT_PORT = { 'https:': '443', 'http:': '80', 'wss:': '443', 'ws:': '80' };
const SCHEMES = new Set(['https:', 'http:', 'wss:', 'ws:']);

/** Ana makine loopback mı (127.0.0.0/8, localhost, ::1) */
export function isLoopbackHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && +m[1] === 127 && m.slice(1).every((x) => +x <= 255);
}
/** RFC 1918 özel IPv4 ağı (10/8, 172.16/12, 192.168/16) ya da loopback */
export function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (isLoopbackHost(h)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m || !m.slice(1).every((x) => +x <= 255)) return false;
  const a = +m[1], b = +m[2];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** URL → {scheme, host, port, origin} (yalnız http/https/ws/wss; kullanıcı bilgisi içeren adres reddedilir); geçersizse null */
export function parseUrl(u) {
  let x;
  try { x = new URL(String(u)); } catch { return null; }
  if (!SCHEMES.has(x.protocol) || !x.hostname || x.username || x.password) return null;
  const port = x.port || DEFAULT_PORT[x.protocol];
  const host = x.hostname.toLowerCase();
  return { scheme: x.protocol, host, port, origin: `${x.protocol}//${x.host.toLowerCase()}`, href: x.href };
}

/**
 * Köken deseni normalleştirme. Dönüş {scheme, host, wildcard, port, text} ya da null (geçersiz / izin verilmeyen).
 * opts.lan: ws/http için özel ağ (RFC 1918) adresine izin ver.
 */
export function normPattern(p, opts = {}) {
  const s = String(p ?? '').trim();
  const m = /^(https|http|wss|ws):\/\/(\*\.)?(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}|\*))?\/?$/i.exec(s);
  if (!m) return null;
  const scheme = m[1].toLowerCase() + ':';
  const wildcard = !!m[2];
  const host = m[3].toLowerCase();
  const port = m[4] === '*' ? '*' : (m[4] ? String(+m[4]) : DEFAULT_PORT[scheme]);
  if (port !== '*' && (+port < 1 || +port > 65535)) return null;
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;
  const loop = isLoopbackHost(host);
  if (wildcard) {
    // joker yalnız alan adında ve en az iki etiketle (*.com reddedilir); IP / loopback jokeri yok
    if (loop || /^[\d.]+$/.test(host) || host.startsWith('[') || host.split('.').length < 2) return null;
  }
  if (port === '*' && !loop) return null;
  if (scheme === 'http:' || scheme === 'ws:') {
    if (!loop && !(opts.lan && isPrivateHost(host))) return null;
  }
  const text = `${scheme}//${wildcard ? '*.' : ''}${host}${port === DEFAULT_PORT[scheme] ? '' : ':' + port}`;
  return { scheme, host, wildcard, port, loopback: loop, text };
}

/** URL bu desene uyuyor mu (şema + ana makine + port; joker yalnız alt alan adları) */
export function originMatches(pattern, url, opts = {}) {
  const p = typeof pattern === 'string' ? normPattern(pattern, opts) : pattern;
  const u = typeof url === 'string' ? parseUrl(url) : url;
  if (!p || !u) return false;
  if (p.scheme !== u.scheme) return false;
  if (p.port !== '*' && p.port !== u.port) return false;
  if (p.wildcard) return u.host.endsWith('.' + p.host) && u.host.length > p.host.length + 1;
  return u.host === p.host;
}

/** URL yalnız loopback'e mi gidiyor */
export function isLoopbackUrl(url) { const u = parseUrl(url); return !!u && isLoopbackHost(u.host); }

/**
 * CSP connect-src kaynaklarına göre izin (web sürümünde fetch'in CSP'ye takılıp takılmayacağı).
 * 'self' sayfa kökeniyle (selfOrigin) eşleşir; 'ws:' şema kaynağı her ws:// adresine uyar.
 */
export function cspAllows(url, { list = CSP_CONNECT, selfOrigin = null } = {}) {
  const u = parseUrl(url);
  if (!u) return false;
  for (const src of list) {
    if (src === "'self'") { if (selfOrigin && u.origin === String(selfOrigin).toLowerCase()) return true; continue; }
    if (/^[a-z]+:$/.test(src)) { if (u.scheme === src) return true; continue; }
    const m = /^(https?|wss?):\/\/(\*\.)?([^:/]+|\[[^\]]+\])(?::(\d+|\*))?$/.exec(src);
    if (!m) continue;
    const scheme = m[1] + ':';
    if (scheme !== u.scheme) continue;
    const port = m[4] === '*' ? '*' : (m[4] || DEFAULT_PORT[scheme]);
    if (port !== '*' && port !== u.port) continue;
    const host = m[3].toLowerCase();
    if (m[2] ? u.host.endsWith('.' + host) : u.host === host) return true;
  }
  return false;
}

// ---------------------------------------------------------------- hedef kaydı
const ID_RE = /^[a-z0-9][a-z0-9:._@-]{0,119}$/i;

/** Hata (kod: ORIGIN | NO_TARGET | NO_CONSENT | CANCELLED | CSP | BAD_TARGET | NO_UI | NET) */
export class EgressError extends Error {
  constructor(code, message) { super(message); this.name = 'EgressError'; this.code = code; }
}

/**
 * Hedef tanımını normalleştir. spec: {id, label, origins[], purpose?, kind?, scope?: 'global'|'project', lan?: bool, consent?: 'required'|'none'}
 * consent:'none' YALNIZ bütün kökenler loopback ise kabul edilir (veri makineden çıkmaz).
 */
export function normTarget(spec) {
  if (!spec || typeof spec !== 'object') throw new EgressError('BAD_TARGET', t('Geçersiz çıkış hedefi'));
  const id = String(spec.id ?? '');
  if (!ID_RE.test(id)) throw new EgressError('BAD_TARGET', t('Geçersiz çıkış hedefi kimliği: {id}', { id: id.slice(0, 60) }));
  const lan = !!spec.lan;
  const origins = [];
  for (const o of Array.isArray(spec.origins) ? spec.origins : []) {
    const p = normPattern(o, { lan });
    if (!p) throw new EgressError('BAD_TARGET', t('Geçersiz ya da izin verilmeyen köken: {origin}', { origin: String(o).slice(0, 120) }));
    if (!origins.includes(p.text)) origins.push(p.text);
  }
  if (!origins.length) throw new EgressError('BAD_TARGET', t('Çıkış hedefinin en az bir kökeni olmalı'));
  const allLoop = origins.every((o) => normPattern(o, { lan }).loopback);
  const consent = spec.consent === 'none' && allLoop ? 'none' : 'required';
  return Object.freeze({
    id, lan, consent, origins: Object.freeze(origins),
    label: String(spec.label ?? id).slice(0, 120),
    purpose: String(spec.purpose ?? '').slice(0, 500),
    kind: String(spec.kind ?? 'other').slice(0, 40),
    scope: spec.scope === 'project' ? 'project' : 'global',
  });
}

// ---------------------------------------------------------------- rıza deposu
/** Rıza kaydı (ya da list() öğesi) verilen kökenlerin hepsini kapsıyor mu */
export function recCovers(rec, origins = []) {
  if (!rec || !Array.isArray(rec.origins)) return false;
  return [...origins].every((o) => rec.origins.includes(String(o)));
}
/** storage: {get(): object|null, set(object)} (ör. localStorage JSON sarmalayıcı); yoksa bellekte */
export function createConsentStore(storage = null) {
  let mem = {};
  const read = () => { if (!storage) return mem; try { const v = storage.get(); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const write = (v) => { if (!storage) { mem = v; return; } try { storage.set(v); } catch { /* depolama kapalı */ } };
  const key = (id, scope) => (scope ? `${id}|${scope}` : id);
  const listeners = new Set();
  const fire = () => { for (const fn of listeners) { try { fn(); } catch { /* yok say */ } } };
  return {
    key,
    has(id, scope = '') { return Object.prototype.hasOwnProperty.call(read(), key(id, scope)); },
    /** Kayıt {at, origins?} ya da null */
    get(id, scope = '') { const v = read()[key(id, scope)]; return v && typeof v === 'object' ? v : null; },
    /**
     * Rıza ver. origins: rızanın verildiği köken desenleri — rıza YALNIZ bu kökenleri kapsar; hedefin kökenleri sonradan
     * genişlerse (ör. eklenti güncellemesi manifest.network'e yeni köken ekler) rıza yeniden sorulur.
     */
    grant(id, scope = '', now = Date.now(), origins = null) {
      const s = { ...read() };
      s[key(id, scope)] = Array.isArray(origins) ? { at: now, origins: [...new Set(origins.map(String))].sort() } : { at: now };
      write(s); fire();
    },
    /** Rıza var mı ve verilen bütün kökenleri kapsıyor mu (kökensiz eski kayıt hiçbir kökeni kapsamaz) */
    covers(id, scope = '', origins = []) { return recCovers(this.get(id, scope), origins); },
    revoke(id, scope = null) {
      const s = { ...read() };
      for (const k of Object.keys(s)) if (k === id || (scope == null ? k.startsWith(id + '|') : k === key(id, scope))) delete s[k];
      write(s); fire();
    },
    revokeAll() { write({}); fire(); },
    list() { return Object.entries(read()).map(([k, v]) => { const i = k.indexOf('|'); return { id: i < 0 ? k : k.slice(0, i), scope: i < 0 ? '' : k.slice(i + 1), at: v?.at ?? null, origins: Array.isArray(v?.origins) ? v.origins.slice() : null }; }); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// ---------------------------------------------------------------- bayt yardımcıları
const enc = new TextEncoder();
/** Gövde → Uint8Array (dize UTF-8; ArrayBuffer / görünüm; düz nesne JSON) */
export function toBytes(body) {
  if (body == null) return new Uint8Array(0);
  if (typeof body === 'string') return enc.encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return enc.encode(JSON.stringify(body));
}
/** SHA-256 onaltılık (WebCrypto; tarayıcı, Electron ve Node 22'de globalThis.crypto.subtle) */
export async function sha256Hex(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', toBytes(bytes));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Önizleme metni: UTF-8 çözülebiliyorsa ilk max karakter, değilse onaltılık döküm */
export function previewText(bytes, max = 4000) {
  const b = toBytes(bytes);
  if (!b.length) return '';
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, Math.min(b.length, max * 4)));
    return s.length > max ? s.slice(0, max) + '…' : s;
  } catch {
    const n = Math.min(b.length, 512);
    let out = '';
    for (let i = 0; i < n; i++) out += b[i].toString(16).padStart(2, '0') + ((i + 1) % 16 ? ' ' : '\n');
    return out.trimEnd() + (b.length > n ? '\n…' : '');
  }
}

const SECRET_HEADERS = new Set(['authorization', 'x-api-key', 'api-key', 'cookie', 'proxy-authorization']);
/**
 * Önizlemede gösterilecek istek başlıkları [{name, value}]. Uygulamanın kendi anahtarı / belirteci ekrana yazılmaz (value: null);
 * eklentinin başlıkları olduğu gibi gösterilir: eklenti çizim verisini "authorization" başlığına koyabilir.
 */
export function previewHeaders(info) {
  const plugin = info?.target?.kind === 'plugin';
  // x-voltcad-agent-call: masaüstü telinin iç eşleme başlığı, ağa gitmeden silinir (src/agent/providers/transport.js)
  return Object.entries(info?.headers || {}).filter(([k]) => plugin || k !== 'x-voltcad-agent-call').map(([k, v]) => ({ name: k.toLowerCase(), value: SECRET_HEADERS.has(k.toLowerCase()) && !plugin ? null : String(v) }));
}

// ---------------------------------------------------------------- kapı
/**
 * Çıkış kapısı. Bağımlılıklar enjekte edilir (sınanabilir):
 *   consent    createConsentStore(...)
 *   audit      createAuditLog(...) (src/privacy/auditlog.js) — {append(entry)}
 *   transport  async ({url, method, headers, body: Uint8Array|null, target, redirect}) → yanıt (fetch Response benzeri)
 *   ui         {askConsent(target, info) → Promise<bool>, preview(info) → Promise<bool>}  (yoksa rıza / önizleme gereken
 *              gönderim reddedilir: kapı "kapalı başarısız" olur)
 *   env        'web' | 'desktop' — web'de CSP dışı köken önceden reddedilir (açık hata iletisi)
 *   selfOrigin sayfa kökeni ('self' eşlemesi)
 */
export function createEgressGate({ consent = createConsentStore(), audit = null, transport, ui = null, env = 'web', selfOrigin = null, now = () => Date.now() } = {}) {
  const targets = new Map();
  const listeners = new Set();
  const fire = () => { for (const fn of listeners) { try { fn(); } catch { /* yok say */ } } };
  const log = (entry) => { try { audit?.append?.({ at: now(), ...entry }); } catch { /* kayıt hatası gönderimi değiştirmez */ } };
  consent.onChange?.(fire);

  function register(spec) {
    const tg = normTarget(spec);
    targets.set(tg.id, tg);
    fire();
    return () => { if (targets.get(tg.id) === tg) { targets.delete(tg.id); fire(); } };
  }
  function resolve(target) {
    if (target && typeof target === 'object') {
      const tg = normTarget(target);
      const cur = targets.get(tg.id);
      if (!cur || JSON.stringify(cur) !== JSON.stringify(tg)) { targets.set(tg.id, tg); fire(); }
      return tg;
    }
    const tg = targets.get(String(target ?? ''));
    if (!tg) throw new EgressError('NO_TARGET', t('Kayıtlı olmayan çıkış hedefi: {id}', { id: String(target ?? '').slice(0, 80) }));
    return tg;
  }
  const scopeOf = (tg, req) => (tg.scope === 'project' ? String(req.scope ?? '') : '');
  // rıza hedef kimliği + kapsam + KÖKEN KÜMESİ ile bağlıdır: kökenler genişlerse eski rıza yeni kökenleri kapsamaz
  const hasConsent = (tg, scope = '') => tg.consent === 'none' || consent.covers(tg.id, scope, tg.origins);

  /**
   * Gönderim. req: {target: id | spec, url, method?, headers?, body?, scope?, summary?, redirect?: 'follow'|'error'|'manual'}
   * Sıra: hedef → köken → (web) CSP → rıza → önizleme → ağ → denetim kaydı. Rıza / önizleme yoksa ağ ÇAĞRILMAZ.
   */
  async function send(req = {}) {
    const tg = resolve(req.target);
    const url = String(req.url ?? '');
    const u = parseUrl(url);
    const method = String(req.method || 'GET').toUpperCase();
    const base = { target: tg.id, origin: u ? u.origin : '', method };
    if (!u || !tg.origins.some((o) => originMatches(o, u, { lan: tg.lan }))) {
      log({ ...base, size: 0, sha256: '', result: 'blocked', reason: 'origin' });
      throw new EgressError('ORIGIN', t('{url} adresi "{target}" hedefinin izinli kökenlerinde değil', { url: u ? u.origin : url.slice(0, 120), target: tg.label }));
    }
    if (env === 'web' && !cspAllows(url, { selfOrigin })) {
      log({ ...base, size: 0, sha256: '', result: 'blocked', reason: 'csp' });
      throw new EgressError('CSP', t('{origin} kökeni web sürümünün güvenlik ilkesinde (CSP) yok; bu bağlantı yalnız masaüstü sürümünde kullanılabilir', { origin: u.origin }));
    }
    const bytes = toBytes(req.body);
    const sha256 = await sha256Hex(bytes);
    const headers = req.headers && typeof req.headers === 'object' ? { ...req.headers } : {};
    // Yönlendirme yalnız gövdesiz ve kimliksiz indirmede izlenir: istem, dosya ya da anahtar onaylanan kökenin dışına taşınmaz
    const plain = !bytes.length && (method === 'GET' || method === 'HEAD') && !Object.keys(headers).some((k) => SECRET_HEADERS.has(k.toLowerCase()));
    const redirect = req.redirect === 'manual' || req.redirect === 'error' ? req.redirect : plain ? 'follow' : 'error';
    const info = { target: tg, url: u.href, origin: u.origin, method, headers, size: bytes.length, sha256, bytes, summary: String(req.summary ?? ''), scope: scopeOf(tg, req) };
    const entry = { ...base, size: bytes.length, sha256 };
    if (!hasConsent(tg, info.scope)) {
      const ok = ui?.askConsent ? await ui.askConsent(tg, info) : false;
      if (!ok) { log({ ...entry, result: 'denied', reason: 'consent' }); throw new EgressError('NO_CONSENT', t('"{target}" için veri gönderme rızası yok; gönderilmedi', { target: tg.label })); }
      consent.grant(tg.id, info.scope, now(), tg.origins);
    }
    if (tg.consent !== 'none') {
      const ok = ui?.preview ? await ui.preview(info) : false;
      if (!ok) { log({ ...entry, result: 'cancelled' }); throw new EgressError('CANCELLED', t('Gönderim iptal edildi')); }
    }
    let res;
    try {
      res = await transport({ url: u.href, method, headers: { ...headers }, body: bytes.length || req.body != null ? bytes : null, target: tg.id, redirect });
    } catch (err) {
      log({ ...entry, result: 'error', reason: String(err?.message || err).slice(0, 200) });
      throw new EgressError('NET', t('Ağ isteği başarısız: {message}', { message: String(err?.message || err) }));
    }
    log({ ...entry, result: 'sent', status: res?.status ?? null });
    return res;
  }

  /**
   * Rızayı gönderimden önce iste (ör. süreli bir akış başlamadan). Rıza varsa sorulmaz; hiçbir şey gönderilmez ve sonraki
   * her gönderimde önizleme yine gösterilir. Dönüş: bool
   */
  async function requestConsent(target, { scope = '' } = {}) {
    const tg = resolve(target);
    const sc = scopeOf(tg, { scope });
    if (hasConsent(tg, sc)) return true;
    const ok = ui?.askConsent ? await ui.askConsent(tg, { target: tg, scope: sc, size: null }) : false;
    if (!ok) { log({ target: tg.id, origin: tg.origins[0] || '', method: '', size: 0, sha256: '', result: 'denied', reason: 'consent' }); return false; }
    consent.grant(tg.id, sc, now(), tg.origins);
    return true;
  }

  /**
   * Rızası olan (ya da rıza gerektirmeyen) hedeflerin kökenleri — Electron webRequest izin listesi.
   * Öğe: desen metni ya da özel ağ hedefleri için {pattern, lan: true}.
   */
  function allowPatterns() {
    const out = new Map();
    const granted = consent.list();
    for (const tg of targets.values()) {
      if (tg.consent !== 'none' && !granted.some((c) => c.id === tg.id && recCovers(c, tg.origins))) continue;
      for (const o of tg.origins) if (!out.has(o) || tg.lan) out.set(o, tg.lan ? { pattern: o, lan: true } : o);
    }
    return [...out.keys()].sort().map((k) => out.get(k));
  }

  return {
    register, send, requestConsent, allowPatterns,
    unregister(id) { if (targets.delete(id)) fire(); },
    target: (id) => targets.get(id) || null,
    targets: () => [...targets.values()],
    hasConsent: (id, scope = '') => { const tg = targets.get(id); return tg ? hasConsent(tg, scope) : consent.has(id, scope); },
    consent,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// ---------------------------------------------------------------- masaüstü izin listesi eşitlemesi
/**
 * Ana süreç izin listesini (electron/ipc/egress.cjs setAllow) eşitleyen geciktirilmiş itici.
 *   call(patterns) → Promise   (ör. p => desktop.call('egress', 'setAllow', {patterns: p}))
 *   patterns()     → güncel desen listesi (gate.allowPatterns)
 * schedule(): değişiklikte çağrılır (delay ms sonra tek itme). flush(): bekleyen itmeyi hemen yapar ve bitmesini bekler
 * (bekleyen yoksa süren itmeyi bekler). Taşıma katmanı ağ çağrısından ÖNCE flush() bekler; böylece kayıt / rıza ile
 * gönderim arasındaki süre ne kadar kısa olursa olsun ana süreç güncel listeyle karar verir.
 */
export function createAllowSync({ call, patterns, delay = 50, onError = null } = {}) {
  let timer = null;
  let last = Promise.resolve();
  const push = () => {
    timer = null;
    last = Promise.resolve().then(() => call(patterns())).then(() => undefined, (err) => { try { onError?.(err); } catch { /* yok say */ } });
    return last;
  };
  return {
    schedule() { if (timer) clearTimeout(timer); timer = setTimeout(push, delay); },
    flush() { if (timer) { clearTimeout(timer); return push(); } return last; },
    pending: () => timer != null,
  };
}

/**
 * Masaüstü taşıma katmanı: önce izin listesini eşitle (flush), sonra ana süreçten iste.
 * call(ns, method, payload) → Promise (window.desktop.call). Dönüş: ham {ok, status, url, headers, body}.
 */
export function createDesktopTransport({ call, flush = null }) {
  return async ({ url, method, headers, body, target, redirect }) => {
    if (flush) await flush();
    return call('egress', 'fetch', { url, method, headers: headers || {}, body: body && body.length ? body : null, target, redirect });
  };
}

// ---------------------------------------------------------------- ?file= uzaktan çizim açma kararı (K-P2)
/**
 * ?file= parametresi için karar (src/main.js uzaktan açma). K-P2: yalnız aynı köken ya da kullanıcı onayıyla.
 * Dönüş {action: 'none'} (parametre yok / https değil / geçersiz / aynı köken → main.js olağan yolu) ya da
 * {action: 'ask', url, origin} (başka köken: parametre main.js okumadan kaldırılır, kullanıcıya sorulur).
 */
export function fileParamDecision(search, selfOrigin) {
  let q = null;
  try { q = new URLSearchParams(String(search ?? '')).get('file'); } catch { return { action: 'none' }; }
  if (!q || !/^https:\/\//i.test(q)) return { action: 'none' };
  const u = parseUrl(q);
  if (!u) return { action: 'none' };
  if (selfOrigin && u.origin === String(selfOrigin).toLowerCase()) return { action: 'none' };
  return { action: 'ask', url: u.href, origin: u.origin };
}

// ---------------------------------------------------------------- azaltma: çizim JSON'u (.vcad toNative biçimi)
const TEXT_TYPES = new Set(['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF', 'TABLE', 'MLEADER', 'MULTILEADER', 'TOLERANCE', 'RTEXT', 'ARCALIGNEDTEXT']);
const TEXT_KEYS = ['text', 'textOverride', 'attribs', 'attributes', 'contents', 'value', 'prompt', 'tag', 'label', 'title', 'description', 'note', 'notes'];
// Göreli vektörler (nokta DEĞİL): orijine taşımada kaydırılmaz
const VECTOR_KEYS = new Set(['normal', 'extrusionDirection', 'extrusion', 'direction', 'majorAxisEndPoint', 'majorAxis', 'xAxisDirection', 'xAxis', 'yAxis', 'uDirection', 'vDirection', 'scale', 'scales', 'startTangent', 'endTangent', 'tangent', 'offset', 'textDirection', 'unitDirection', 'horizontalDirection', 'uPixel', 'vPixel', 'patternBase', 'patternOffset', 'size', 'delta']);
const META_KEY_RE = /^(author|authors|creator|createdBy|modifiedBy|lastSavedBy|lastModifiedBy|user|userName|username|owner|company|organization|email|phone|comment|comments|hyperlink|hyperlinks|keywords|subject|title|revisionBy|checkedBy|approvedBy|drawnBy|designer)$/i;
const HEADER_KEEP_RE = /^\$?(INSUNITS|MEASUREMENT|LUNITS|LUPREC|AUNITS|AUPREC|ANGBASE|ANGDIR|LTSCALE|PSLTSCALE|TEXTSIZE|ACADVER|DIM[A-Z0-9]+)$/;
const HEADER_GEO_RE = /^\$?(EXTMIN|EXTMAX|LIMMIN|LIMMAX|INSBASE|PEXTMIN|PEXTMAX|PINSBASE|PLIMMIN|PLIMMAX|UCSORG|UCSORIGIN|UCSORG\w*|PUCSORG\w*|UCSBASE|PUCSBASE|VIEWCTR|TARGET|LATITUDE|LONGITUDE|NORTHDIRECTION|GEODATA)$/i;
const DOC_KEEP = ['format', 'version', 'units', 'ltscale', 'psltscale', 'header', 'layers', 'ltypes', 'textStyles', 'blocks', 'entities'];

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const isPoint = (o) => isObj(o) && typeof o.x === 'number' && typeof o.y === 'number' && Number.isFinite(o.x) && Number.isFinite(o.y);
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/** Nesne ağacındaki mutlak noktaları gez (göreli vektör anahtarları atlanır) */
function walkPoints(node, fn, key = '') {
  if (Array.isArray(node)) { for (const x of node) walkPoints(x, fn, key); return; }
  if (!isObj(node)) return;
  if (VECTOR_KEYS.has(key)) return;
  if (isPoint(node)) { fn(node); }
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') walkPoints(v, fn, k);
}
function stripMetaKeys(node) {
  if (Array.isArray(node)) { for (const x of node) stripMetaKeys(x); return; }
  if (!isObj(node)) return;
  for (const k of Object.keys(node)) { if (META_KEY_RE.test(k)) delete node[k]; else if (node[k] && typeof node[k] === 'object') stripMetaKeys(node[k]); }
}
function stripTextIn(list) {
  const out = [];
  for (const e of list || []) {
    if (!isObj(e) || TEXT_TYPES.has(String(e.type || '').toUpperCase())) continue;
    for (const k of TEXT_KEYS) delete e[k];
    out.push(e);
  }
  return out;
}

/**
 * Çizim verisini azalt (girdi DEĞİŞMEZ; kopya döner). data: .vcad toNative biçimi ya da {layers, blocks, entities, header}.
 * opts:
 *   selection        nesne kimlikleri (uid / id / handle) — yalnız bunlar kalır ("yalnız seçim")
 *   stripLayerNames  katman adları L1, L2 … olur ('0' kalır); blok adları B1, B2 … olur (* ile başlayan sistem blokları kalır)
 *   stripText        metin nesneleri (TEXT, MTEXT, ATTRIB, ATTDEF, TABLE, MLEADER …) ve metin alanları silinir; paftalar düşer
 *   stripMeta        yalnız geometri anahtarları kalır (docExt, gruplar, kısıtlar, paftalar, uid düşer); başlıkta yalnız birim /
 *                    ölçü değişkenleri kalır; yazar / kullanıcı / şirket / yorum / köprü alanları her yerde silinir
 *   toOrigin         model uzayı noktaları sınır kutusunun sol alt köşesi (0,0[,0]) olacak biçimde kaydırılır; coğrafi /
 *                    kapsam başlık değişkenleri ve nokta değerli başlık değişkenleri silinir. Blok içerikleri bloğa görelidir,
 *                    kaydırılmaz.
 *   toOrigin, stripText ve stripMeta üçü de belge düzeyinde yalnız DOC_KEEP anahtarlarını bırakır: ucs, view, panels,
 *   docExt, constraints, layouts gibi alanlar mutlak koordinat ve serbest metin taşır.
 * Dönüş: {data, report: {entities, removedText, layerMap, blockMap, shift}}
 */
export function redactDrawing(data, opts = {}) {
  const src = isObj(data) ? data : {};
  let d = clone(src);
  const report = { entities: 0, removedText: 0, layerMap: null, blockMap: null, shift: null };
  const idOf = (e) => e?.uid ?? e?.id ?? e?.handle;
  if (opts.selection != null) {
    const sel = new Set([...(opts.selection instanceof Set ? opts.selection : opts.selection || [])].map(String));
    d.entities = (d.entities || []).filter((e) => sel.has(String(idOf(e))));
    // yalnız seçimin kullandığı bloklar (iç içe dahil)
    if (Array.isArray(d.blocks)) {
      const byName = new Map(d.blocks.map((b) => [b?.name, b]));
      const need = new Set();
      const visit = (list) => { for (const e of list || []) if (e?.name && byName.has(e.name) && !need.has(e.name)) { need.add(e.name); visit(byName.get(e.name).entities); } };
      visit(d.entities);
      d.blocks = d.blocks.filter((b) => need.has(b?.name));
    }
    delete d.layouts; delete d.idMap; delete d.groups; delete d.constraints;
  }
  if (opts.stripText) {
    const before = (d.entities || []).length;
    d.entities = stripTextIn(d.entities);
    report.removedText += before - d.entities.length;
    for (const b of d.blocks || []) { const n = (b.entities || []).length; b.entities = stripTextIn(b.entities); report.removedText += n - b.entities.length; }
    delete d.layouts; delete d.textStyles;
  }
  // Belge düzeyinde DOC_KEEP dışındaki her şey (ucs, view, panels, panel, docExt, constraints, layouts, saved, app …)
  // mutlak koordinat (UCS orijini, görünüm merkezi, kısıt noktaları) ve serbest metin (eklenti verisi, pano / devre adları)
  // taşır. toOrigin ya da stripText bunlar kalırken anlamsız olur; bu yüzden üçünde de atılır.
  if (opts.stripMeta || opts.toOrigin || opts.stripText) {
    const keep = {};
    for (const k of DOC_KEEP) if (d[k] !== undefined) keep[k] = d[k];
    d = keep;
  }
  if (opts.stripText) {
    // başlıktaki serbest metin (proje adı, köprü tabanı …): yalnız birim / ölçü değişkenleri metin olarak kalır
    if (isObj(d.header)) for (const [k, v] of Object.entries(d.header)) if (typeof v === 'string' && !HEADER_KEEP_RE.test(k)) delete d.header[k];
    for (const l of d.layers || []) if (isObj(l)) delete l.description;
  }
  if (opts.stripMeta) {
    if (isObj(d.header)) d.header = Object.fromEntries(Object.entries(d.header).filter(([k]) => HEADER_KEEP_RE.test(k)));
    stripMetaKeys(d);
  }
  if (opts.stripLayerNames) {
    const layerMap = new Map([['0', '0']]);
    const L = (n) => { const s = String(n ?? '0'); if (!layerMap.has(s)) layerMap.set(s, `L${layerMap.size}`); return layerMap.get(s); };
    for (const l of d.layers || []) if (isObj(l)) { l.name = L(l.name); delete l.description; }
    const blockMap = new Map();
    for (const b of d.blocks || []) if (isObj(b) && b.name != null && !String(b.name).startsWith('*')) blockMap.set(String(b.name), `B${blockMap.size + 1}`);
    const fix = (list) => {
      for (const e of list || []) {
        if (!isObj(e)) continue;
        if (e.layer != null) e.layer = L(e.layer);
        if (e.name != null && blockMap.has(String(e.name))) e.name = blockMap.get(String(e.name));
        if (e.blockName != null && blockMap.has(String(e.blockName))) e.blockName = blockMap.get(String(e.blockName));
      }
    };
    fix(d.entities);
    for (const b of d.blocks || []) { if (isObj(b)) { if (blockMap.has(String(b.name))) b.name = blockMap.get(String(b.name)); if (b.layer != null) b.layer = L(b.layer); fix(b.entities); } }
    for (const lo of d.layouts || []) fix(lo?.entities);
    if (isObj(d.header)) for (const k of Object.keys(d.header)) if (/^\$?CLAYER$/i.test(k)) delete d.header[k];
    report.layerMap = Object.fromEntries(layerMap); report.blockMap = Object.fromEntries(blockMap);
  }
  if (opts.toOrigin) {
    let minx = Infinity, miny = Infinity, minz = Infinity;
    walkPoints(d.entities, (p) => { minx = Math.min(minx, p.x); miny = Math.min(miny, p.y); if (typeof p.z === 'number' && Number.isFinite(p.z)) minz = Math.min(minz, p.z); });
    if (Number.isFinite(minx)) {
      const dz = Number.isFinite(minz) ? minz : 0;
      walkPoints(d.entities, (p) => { p.x -= minx; p.y -= miny; if (typeof p.z === 'number') p.z -= dz; });
      report.shift = { x: 0 - minx, y: 0 - miny, z: 0 - dz };
    }
    // başlıkta mutlak konum: bilinen coğrafi / kapsam değişkenleri ve nokta / sayı dizisi değerli her değişken
    if (isObj(d.header)) for (const [k, v] of Object.entries(d.header)) if (HEADER_GEO_RE.test(k) || isPoint(v) || (Array.isArray(v) && v.length >= 2 && v.every((x) => typeof x === 'number'))) delete d.header[k];
  }
  report.entities = (d.entities || []).length;
  return { data: d, report };
}

// ---------------------------------------------------------------- azaltma: glTF 2.0 JSON
const GLTF_NAMED = ['scenes', 'nodes', 'meshes', 'materials', 'textures', 'images', 'samplers', 'accessors', 'bufferViews', 'buffers', 'cameras', 'skins', 'animations'];

function mat4Mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
/** Düğümün yerel matrisi (sütun öncelikli; matrix ya da TRS) */
function nodeMatrix(n) {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix.slice();
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  return [
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Sahnenin dünya sınır kutusu (POSITION erişimcilerinin min/max değerleri düğüm matrisleriyle dönüştürülür); yoksa null */
export function gltfBounds(g, sceneIndex = g?.scene ?? 0) {
  const sc = g?.scenes?.[sceneIndex];
  if (!sc) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const seen = new Set();
  const visit = (ni, parent) => {
    if (seen.has(ni)) return; // döngü koruması
    seen.add(ni);
    const n = g.nodes?.[ni];
    if (!n) return;
    const m = mat4Mul(parent, nodeMatrix(n));
    const mesh = n.mesh != null ? g.meshes?.[n.mesh] : null;
    for (const pr of mesh?.primitives || []) {
      const acc = g.accessors?.[pr?.attributes?.POSITION];
      if (!acc || !Array.isArray(acc.min) || !Array.isArray(acc.max)) continue;
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? acc.max[0] : acc.min[0], y = i & 2 ? acc.max[1] : acc.min[1], z = i & 4 ? acc.max[2] : acc.min[2];
        const w = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], w[k]); max[k] = Math.max(max[k], w[k]); }
      }
    }
    for (const c of n.children || []) visit(c, m);
  };
  for (const r of sc.nodes || []) visit(r, I4);
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/**
 * glTF 2.0 JSON'unu azalt (girdi DEĞİŞMEZ). opts:
 *   stripLayerNames / stripText  bütün 'name' alanları silinir (düğüm / ağ / malzeme adları katman ve metin taşır)
 *   stripMeta                    bütün 'extras' alanları, asset.copyright / asset.extras silinir; asset.generator 'VoltCAD' olur
 *   toOrigin                     her sahneye kökleri saran yeni bir kök düğüm eklenir; öteleme sahne sınır kutusunun min
 *                                köşesini orijine taşır
 * Dönüş: {gltf, report: {shift}}
 */
export function redactGltf(gltf, opts = {}) {
  const g = clone(isObj(gltf) ? gltf : {});
  const report = { shift: null };
  if (opts.stripLayerNames || opts.stripText) {
    for (const k of GLTF_NAMED) for (const o of g[k] || []) if (isObj(o)) delete o.name;
    for (const a of g.animations || []) for (const ch of a?.channels || []) if (isObj(ch)) delete ch.name;
    for (const m of g.meshes || []) for (const p of m?.primitives || []) if (isObj(p)) delete p.name;
  }
  if (opts.stripMeta) {
    const strip = (n) => { if (Array.isArray(n)) { n.forEach(strip); return; } if (!isObj(n)) return; delete n.extras; for (const v of Object.values(n)) if (v && typeof v === 'object') strip(v); };
    strip(g);
    if (isObj(g.asset)) { delete g.asset.copyright; g.asset.generator = 'VoltCAD'; }
    stripMetaKeys(g);
  }
  if (opts.toOrigin && Array.isArray(g.scenes)) {
    g.nodes = g.nodes || [];
    const shifts = [];
    g.scenes.forEach((sc, si) => {
      const b = gltfBounds(g, si);
      if (!b || !sc) return;
      const tr = [0 - b.min[0], 0 - b.min[1], 0 - b.min[2]];
      g.nodes.push({ children: [...(sc.nodes || [])], translation: tr });
      sc.nodes = [g.nodes.length - 1];
      shifts.push(tr);
    });
    report.shift = shifts.length ? shifts[0] : null;
  }
  return { gltf: g, report };
}
