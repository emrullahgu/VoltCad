// Ajan sağlayıcıları — taşıma katmanı ve anahtar deposu arayüzü (saf mantık, DOM yok). Ayrıntı: docs/features/agent-providers.md
//
// Sağlayıcı modülleri send(req) çağırır; req: {url, method, headers, body, auth: {scheme}, summary, stream, signal}.
// Bu katman (1) anahtarı ekler, (2) isteği çıkış kapısından (egress-gate) geçirir. İki yol:
//
//  WEB      createGateTransport: anahtar bellekteki depodan başlığa yazılır, istek egressSend ile gider (rıza → önizleme →
//           CSP → fetch → denetim kaydı). Yanıt gövdesi ReadableStream olduğundan akış çalışır.
//  MASAÜSTÜ createDesktopTransport: anahtar ANA SÜREÇTE tutulur (electron/ipc/agent.cjs); oluşturucu anahtarı hiç tutmaz.
//           Kapı mantığı (rıza → önizleme → denetim kaydı) aynı createEgressGate ile ve AYNI rıza deposu / denetim kaydı /
//           diyaloglarla, taşıma başına BİR KEZ kurulan bir kapı örneğinde çalışır (istek başına kapı kurulmaz: kapı paylaşılan
//           rıza deposuna kalıcı abone olur). Tel farklıdır: istek ana süreçte net.fetch ile yapılır, anahtar orada eklenir
//           (yalnız anahtarın bağlı olduğu kökene), yanıt parçaları 'agent' ad alanındaki olaylarla akar. Ana süreç ayrıca
//           electron/ipc/egress.cjs izin listesini denetler (ikinci savunma hattı).
//
// Anahtar deposu arayüzü (4C agent-keys-privacy güvenli kasası aynı arayüzü uygular):
//   {get(id) → dize | null | Promise, set(id, key, {origin, auth}), has(id) → bool | Promise, clear(id), clearAll?(), inMain?: bool}
//   set'in üçüncü bağımsız değişkeni anahtarın bağlı olduğu köken ve şemadır (masaüstünde zorunlu; ana süreç anahtarı
//   yalnız bu kökene gönderir). Yönetici bunu yapılandırmadan üretir: manager.setKey(id, key).
//   Bu birimde anahtarlar YALNIZ bellekte tutulur (localStorage'a / diske yazılmaz). inMain:true ise get() hep null döner
//   ve anahtar ana süreçte eklenir.
import { t } from '../../i18n.js';
import { ProviderError, mapTransportError } from './common.js';

export const AUTH_SCHEMES = Object.freeze(['x-api-key', 'bearer', 'api-key', 'none']);
const AUTH_HEADERS = ['authorization', 'x-api-key', 'api-key'];

/** Başlıklara anahtarı yaz (var olan kimlik başlıkları silinir). Yeni nesne döner. */
export function applyAuth(headers, scheme, key) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) if (!AUTH_HEADERS.includes(k.toLowerCase())) h[k] = String(v);
  if (!key || scheme === 'none' || !scheme) return h;
  if (scheme === 'x-api-key') h['x-api-key'] = key;
  else if (scheme === 'api-key') h['api-key'] = key;
  else if (scheme === 'bearer') h.authorization = `Bearer ${key}`;
  return h;
}

/** Bellek içi anahtar deposu (oturumluk; kalıcı değildir) */
export function createMemoryKeyStore() {
  const m = new Map();
  const ls = new Set();
  const fire = (id) => { for (const fn of ls) { try { fn(id); } catch { /* yok */ } } };
  return {
    inMain: false,
    get: (id) => m.get(String(id)) ?? null,
    set(id, key) { const k = String(key ?? '').trim(); if (k) m.set(String(id), k); else m.delete(String(id)); fire(id); },
    has: (id) => m.has(String(id)),
    clear(id) { m.delete(String(id)); fire(id); },
    clearAll() { m.clear(); fire(null); },
    onChange(fn) { ls.add(fn); return () => ls.delete(fn); },
  };
}

/** Masaüstü anahtar deposu: anahtar ana sürece gider, oluşturucuda tutulmaz. call = window.desktop.call */
export function createDesktopKeyStore({ call }) {
  const known = new Set();
  const ls = new Set();
  const fire = (id) => { for (const fn of ls) { try { fn(id); } catch { /* yok */ } } };
  return {
    inMain: true,
    get: () => null,
    async set(id, key, { origin = '', auth = '' } = {}) {
      const k = String(key ?? '').trim();
      if (!k) { await this.clear(id); return; }
      if (!origin || !auth || auth === 'none') throw new ProviderError('no_key', t('Anahtar bir sağlayıcı adresine bağlanmadan saklanamaz'));
      await call('agent', 'setKey', { provider: String(id), key: k, origin: String(origin), auth: String(auth) });
      known.add(String(id)); fire(id);
    },
    async has(id) {
      try { const r = await call('agent', 'hasKey', { provider: String(id) }); if (r?.set) known.add(String(id)); else known.delete(String(id)); return !!r?.set; } catch { return known.has(String(id)); }
    },
    hasCached: (id) => known.has(String(id)),
    async clear(id) { known.delete(String(id)); try { await call('agent', 'clearKey', { provider: String(id) }); } catch { /* yok */ } fire(id); },
    async clearAll() { for (const id of [...known]) await this.clear(id); },
    onChange(fn) { ls.add(fn); return () => ls.delete(fn); },
  };
}

const textBody = (b) => (b == null ? null : typeof b === 'string' ? b : new TextDecoder().decode(b));

/**
 * Web / genel taşıma: istek egressSend (kapı) ile gider.
 *   egressSend(req) → Promise<Response>   (src/ext-api.js egressSend)
 *   keys: anahtar deposu
 * bind(cfg, {target (egress hedef tanımı), getScope (proje kapsamı), label}) → send(req)
 * Not: kapı fetch'e iptal sinyali geçirmez; iptalde yanıt okuyucusu kapatılır (bağlantı kapanır).
 */
export function createGateTransport({ egressSend, keys }) {
  return function bind(cfg, { target, getScope = () => '', label = '' } = {}) {
    return async (req) => {
      const scheme = req.auth?.scheme || 'none';
      let key = null;
      if (scheme !== 'none') {
        key = await keys?.get?.(cfg.id);
        if (!key && !cfg.optionalKey) throw new ProviderError('no_key', t('{provider}: API anahtarı girilmemiş', { provider: label || cfg.label || cfg.id }));
      }
      try {
        return await egressSend({ target, url: req.url, method: req.method || 'GET', headers: applyAuth(req.headers, scheme, key), body: textBody(req.body), scope: getScope(), summary: req.summary || '' });
      } catch (err) { throw mapTransportError(err, label || cfg.label || cfg.id); }
    };
  };
}

let seq = 0;
const newId = () => `r${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * Masaüstü teli: isteği ana sürece (agent.request) gönderir, yanıtı akış olaylarıyla toplar.
 *   call(ns, yöntem, yük) → Promise, on(ns, olay, cb) → abonelik bırakma işlevi  (window.desktop)
 * wire(req, {signal, provider, auth}) → Response benzeri {ok, status, headers.get, body: ReadableStream, text(), json()}
 * Olaylar: 'head' {id, status, headers}, 'chunk' {id, seq, text}. agent.request sonucu {status, ok, headers, chunks}:
 * chunks parça sayısıdır; olay ile çağrı yanıtının sırası garanti olmasa da akış ancak bütün parçalar gelince kapanır.
 */
export function createDesktopWire({ call, on, idGen = newId, tailWaitMs = 2000 }) {
  return async function wire(req, { signal = null, provider = '', auth = 'none', stream = true } = {}) {
    const id = idGen();
    const enc = new TextEncoder();
    let ctrl = null, closed = false, got = 0, want = -1, tailTimer = null;
    const body = new ReadableStream({ start(c) { ctrl = c; }, cancel() { stop(); } });
    const offs = [];
    let headResolve;
    const head = new Promise((r) => { headResolve = r; });
    const cleanup = () => { for (const f of offs.splice(0)) { try { f(); } catch { /* yok */ } } clearTimeout(tailTimer); signal?.removeEventListener?.('abort', onAbort); };
    const finish = (err) => {
      if (closed) return;
      closed = true; cleanup();
      try { err ? ctrl.error(err) : ctrl.close(); } catch { /* yok */ }
    };
    const stop = () => { if (!closed) { call('agent', 'abort', { id }).catch(() => {}); finish(); } };
    const onAbort = () => { call('agent', 'abort', { id }).catch(() => {}); const e = new ProviderError('cancelled', t('İptal edildi')); headResolve({ error: e }); finish(e); };
    offs.push(on('agent', 'head', (d) => { if (d?.id === id) headResolve({ status: d.status, headers: d.headers || {} }); }));
    offs.push(on('agent', 'chunk', (d) => {
      if (d?.id !== id || closed) return;
      try { ctrl.enqueue(enc.encode(String(d.text ?? ''))); } catch { /* kapalı */ }
      got++;
      if (want >= 0 && got >= want) finish();
    }));
    if (signal) { if (signal.aborted) { cleanup(); throw new ProviderError('cancelled', t('İptal edildi')); } else signal.addEventListener('abort', onAbort, { once: true }); }
    call('agent', 'request', { id, provider: String(provider), url: req.url, method: req.method || 'GET', headers: applyAuth(req.headers, 'none', null), body: textBody(req.body), auth, stream: !!stream })
      .then((v) => {
        headResolve({ status: v?.status, headers: v?.headers || {} });
        want = Number(v?.chunks) || 0;
        if (typeof v?.body === 'string' && v.body) { try { ctrl.enqueue(enc.encode(v.body)); } catch { /* yok */ } }
        if (got >= want) finish();
        else tailTimer = setTimeout(() => finish(), tailWaitMs); // kayıp olay koruması
      }, (err) => { headResolve({ error: err }); finish(err); });
    const h = await head;
    if (h.error) { cleanup(); throw h.error; }
    const hdr = Object.fromEntries(Object.entries(h.headers || {}).map(([k, v]) => [String(k).toLowerCase(), String(v)]));
    const status = Number(h.status) || 0;
    const all = async () => { const r = body.getReader(); const d = new TextDecoder(); let s = ''; while (true) { const x = await r.read(); if (x.done) break; s += d.decode(x.value, { stream: true }); } return s + d.decode(); };
    return { ok: status >= 200 && status < 300, status, url: req.url, headers: { get: (k) => hdr[String(k).toLowerCase()] ?? null }, body, text: all, json: async () => JSON.parse(await all()) };
  };
}

/** İç başlık: kapıdan geçen isteği o çağrının teline eşler; tele (ağa) GİTMEZ. */
export const CALL_HEADER = 'x-voltcad-agent-call';

/**
 * Masaüstü taşıma: taşıma başına TEK kapı örneği (aynı rıza deposu / denetim kaydı / diyaloglar) + ana süreç teli.
 *   makeGate(transport) → kapı ({send})   ör. (tr) => createEgressGate({consent, audit, ui, env:'desktop', transport: tr})
 *                                          İlk istekte bir kez çağrılır (kapı rıza deposuna abone olur; istek başına
 *                                          kurulursa her istek bir dinleyici ve onunla isteğin gövdesini sızdırırdı).
 *   wire: createDesktopWire(...)
 *   syncAllow(): ana süreç izin listesini güncelle (rıza verildikten hemen sonra, istekten önce çağrılır)
 *   keys: createDesktopKeyStore(...)
 * Kapının tek taşıma işlevi, çağrıyı iç başlıktaki (CALL_HEADER) kimlikle bekleyen çağrılar tablosundan bulur; başlık
 * tele geçmeden silinir, kayıt istek bitince (başarı ya da hata) tablodan düşer.
 */
export function createDesktopTransport({ makeGate, wire, syncAllow = null, keys = null }) {
  const pending = new Map();   // çağrı kimliği → {req, provider, scheme, fail(err)}
  let gate = null;
  let n = 0;
  const tel = async (wreq) => {
    const headers = { ...(wreq.headers || {}) };
    const id = headers[CALL_HEADER];
    delete headers[CALL_HEADER];
    const c = id ? pending.get(id) : null;
    if (!c) throw new ProviderError('protocol', t('Bilinmeyen ajan isteği'));
    if (syncAllow) await syncAllow();
    try {
      return await wire({ url: wreq.url, method: wreq.method, headers, body: wreq.body }, { signal: c.req.signal, provider: c.provider, auth: c.scheme, stream: c.req.stream !== false });
    } catch (err) { c.telErr = err; throw err; }
  };
  const bind = function bind(cfg, { target, getScope = () => '', label = '' } = {}) {
    const name = label || cfg.label || cfg.id;
    return async (req) => {
      const scheme = req.auth?.scheme || 'none';
      if (scheme !== 'none' && keys && !cfg.optionalKey && !(await keys.has(cfg.id))) throw new ProviderError('no_key', t('{provider}: API anahtarı girilmemiş', { provider: name }));
      if (!gate) gate = makeGate(tel);
      const id = `c${(++n).toString(36)}`;
      const c = { req, provider: cfg.id, scheme, telErr: null };
      pending.set(id, c);
      try {
        return await gate.send({ target, url: req.url, method: req.method || 'GET', headers: { ...applyAuth(req.headers, 'none', null), [CALL_HEADER]: id }, body: textBody(req.body), scope: getScope(), summary: req.summary || '' });
      } catch (err) {
        // kapı tel hatasını EgressError('NET') ile sarar; asıl kod iletide kalır
        throw mapTransportError(c.telErr || err, name);
      } finally {
        pending.delete(id);
      }
    };
  };
  bind.pendingCount = () => pending.size;
  return bind;
}
