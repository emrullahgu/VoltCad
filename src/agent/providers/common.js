// Ajan sağlayıcıları — ortak yardımcılar (saf mantık, DOM yok). Ayrıntı: docs/features/agent-providers.md
//
// İçerik: hata sınıfı ve HTTP / çıkış kapısı hata eşlemesi, SSE ve NDJSON artımlı ayrıştırıcıları, akış okuyucu,
// adres birleştirme. Sağlayıcı modülleri (anthropic, openai-compat, ollama) ağa DOĞRUDAN çıkmaz: kendilerine verilen
// send() işlevini çağırır. send() uygulamada çıkış kapısından (src/privacy/egress.js) geçer; anahtarı da taşıma katmanı
// ekler (sağlayıcı modülleri anahtarı hiç görmez). Bkz. transport.js.
import { t } from '../../i18n.js';

/** Hata kodları (err.code). agent-core döngüsü err.code === 'cancelled' ise 'cancelled' durumuyla biter. */
export const ERROR_CODES = Object.freeze([
  'auth', 'permission', 'not_found', 'bad_request', 'too_large', 'rate_limit', 'quota', 'overloaded', 'server', 'timeout',
  'http', 'network', 'protocol', 'no_key', 'no_model', 'no_consent', 'cancelled', 'csp', 'origin', 'no_gate', 'stream',
]);

export class ProviderError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    for (const [k, v] of Object.entries(extra)) if (v !== undefined) this[k] = v;
  }
}

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const clip = (s, n = 300) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n) + '…' : x; };

/** Retry-After başlığı → saniye (sayı ya da HTTP tarihi); yoksa undefined */
export function retryAfterSec(headers, now = Date.now()) {
  const v = headers?.get ? headers.get('retry-after') : null;
  if (v == null || v === '') return undefined;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n;
  const d = Date.parse(String(v));
  return Number.isFinite(d) ? Math.max(0, Math.round((d - now) / 1000)) : undefined;
}

/** Hata gövdesinden sağlayıcı iletisi ve türü (Anthropic {error:{type,message}}, OpenAI {error:{message,type,code}}, Ollama {error:"..."}) */
export function parseErrorBody(text) {
  let j = null;
  try { j = JSON.parse(String(text ?? '')); } catch { /* düz metin */ }
  if (isObj(j)) {
    const e = j.error;
    if (typeof e === 'string') return { message: e, type: '', code: '' };
    if (isObj(e)) return { message: String(e.message ?? ''), type: String(e.type ?? ''), code: String(e.code ?? '') };
    if (typeof j.message === 'string') return { message: j.message, type: String(j.type ?? ''), code: String(j.code ?? '') };
  }
  return { message: clip(text, 300), type: '', code: '' };
}

/** Anthropic akış içi hata türü / HTTP durumundan kod */
function codeFor(status, type, code) {
  const ty = String(type || '').toLowerCase(), cd = String(code || '').toLowerCase();
  if (cd === 'insufficient_quota' || ty === 'insufficient_quota' || ty === 'billing_error' || status === 402) return 'quota';
  if (status === 401 || ty === 'authentication_error' || cd === 'invalid_api_key') return 'auth';
  if (status === 403 || ty === 'permission_error') return 'permission';
  if (status === 404 || ty === 'not_found_error' || cd === 'model_not_found') return 'not_found';
  if (status === 413 || ty === 'request_too_large') return 'too_large';
  if (status === 429 || ty === 'rate_limit_error' || cd === 'rate_limit_exceeded') return 'rate_limit';
  if (status === 529 || status === 503 || ty === 'overloaded_error') return 'overloaded';
  if (status === 408 || status === 504 || ty === 'timeout_error') return 'timeout';
  if (status === 400 || status === 422 || ty === 'invalid_request_error') return 'bad_request';
  if (status >= 500 || ty === 'api_error') return 'server';
  return status ? 'http' : 'protocol';
}

function messageFor(code, provider) {
  switch (code) {
    case 'auth': return t('{provider}: API anahtarı geçersiz ya da eksik (401)', { provider });
    case 'permission': return t('{provider}: bu anahtarın bu işleme izni yok (403)', { provider });
    case 'not_found': return t('{provider}: model ya da uç nokta bulunamadı (404)', { provider });
    case 'too_large': return t('{provider}: istek çok büyük (413)', { provider });
    case 'rate_limit': return t('{provider}: istek sınırı aşıldı (429); biraz bekleyip yeniden deneyin', { provider });
    case 'quota': return t('{provider}: kota ya da ödeme sınırı doldu', { provider });
    case 'overloaded': return t('{provider}: hizmet şu an aşırı yüklü; biraz sonra yeniden deneyin', { provider });
    case 'timeout': return t('{provider}: istek zaman aşımına uğradı', { provider });
    case 'bad_request': return t('{provider}: istek geçersiz (400)', { provider });
    case 'server': return t('{provider}: sunucu hatası', { provider });
    default: return t('{provider}: beklenmeyen yanıt', { provider });
  }
}

/** HTTP hata yanıtı → ProviderError (err.status, err.retryAfter, err.providerType, err.detail) */
export function mapHttpError({ status, text = '', headers = null, provider = '' }) {
  const b = parseErrorBody(text);
  const code = codeFor(Number(status) || 0, b.type, b.code);
  const detail = clip(b.message, 300);
  const msg = messageFor(code, provider) + (detail ? ` — ${detail}` : '');
  return new ProviderError(code, msg, { status: Number(status) || undefined, retryAfter: retryAfterSec(headers), providerType: b.type || b.code || undefined, detail: detail || undefined });
}

/** Akış içinde gelen hata nesnesi ({type:'error', error:{type, message}} ya da {error:{...}}) → ProviderError */
export function mapStreamError(obj, provider = '') {
  const e = isObj(obj?.error) ? obj.error : (typeof obj?.error === 'string' ? { message: obj.error } : obj);
  const code = codeFor(0, e?.type, e?.code);
  const detail = clip(e?.message, 300);
  return new ProviderError(code === 'protocol' ? 'stream' : code, (code === 'protocol' ? t('{provider}: akış hatası', { provider }) : messageFor(code, provider)) + (detail ? ` — ${detail}` : ''), { providerType: e?.type || e?.code || undefined, detail: detail || undefined });
}

/** Çıkış kapısı / taşıma hatası → ProviderError (EgressError kodları: NO_CONSENT, CANCELLED, CSP, ORIGIN, NET, NO_GATE …) */
export function mapTransportError(err, provider = '') {
  if (err instanceof ProviderError) return err;
  if (err?.name === 'AbortError') return new ProviderError('cancelled', t('İptal edildi'));
  const c = String(err?.code ?? '');
  const msg = String(err?.message ?? err ?? '');
  switch (c) {
    case 'NO_CONSENT': return new ProviderError('no_consent', msg || t('{provider}: veri gönderme rızası yok', { provider }));
    case 'CANCELLED': return new ProviderError('cancelled', msg || t('Gönderim iptal edildi'));
    case 'CSP': return new ProviderError('csp', msg);
    case 'ORIGIN': return new ProviderError('origin', msg);
    case 'NO_GATE': return new ProviderError('no_gate', t('Ağ izni denetimi kurulu değil; ağ isteği yapılmadı'));
    case 'NO_KEY': return new ProviderError('no_key', t('{provider}: API anahtarı girilmemiş', { provider }));
    case 'NOT_ALLOWED': return new ProviderError('origin', msg);
    default: return new ProviderError('network', t('{provider}: bağlantı kurulamadı', { provider }) + (msg ? ` — ${clip(msg, 200)}` : ''), { cause: err });
  }
}

// ---------------------------------------------------------------- akış ayrıştırıcıları
/**
 * Artımlı SSE ayrıştırıcı (WHATWG HTML "server-sent events" olay akışı biçimi). push(metin) parçaları satır sınırından
 * bağımsız kabul eder; boş satırda onEvent({event, data, id}) çağrılır. ':' ile başlayan satırlar yorumdur.
 */
export function createSSEParser(onEvent) {
  let buf = '', event = '', data = [], id = '', skipLF = false;
  const dispatch = () => {
    if (data.length || event) onEvent({ event: event || 'message', data: data.join('\n'), id });
    event = ''; data = [];
  };
  const line = (l) => {
    if (l === '') { dispatch(); return; }
    if (l[0] === ':') return;
    const i = l.indexOf(':');
    const field = i < 0 ? l : l.slice(0, i);
    let val = i < 0 ? '' : l.slice(i + 1);
    if (val[0] === ' ') val = val.slice(1);
    if (field === 'event') event = val;
    else if (field === 'data') data.push(val);
    else if (field === 'id') id = val;
  };
  return {
    push(chunk) {
      let s = String(chunk ?? '');
      if (skipLF && s[0] === '\n') s = s.slice(1);
      skipLF = false;
      buf += s;
      let start = 0;
      for (let i = 0; i < buf.length; i++) {
        const c = buf[i];
        if (c === '\n' || c === '\r') {
          line(buf.slice(start, i));
          if (c === '\r') { if (i + 1 < buf.length) { if (buf[i + 1] === '\n') i++; } else skipLF = true; }
          start = i + 1;
        }
      }
      buf = buf.slice(start);
    },
    end() { if (buf) { line(buf); buf = ''; } dispatch(); },
  };
}

/** Artımlı NDJSON ayrıştırıcı (Ollama): her tam satır JSON olarak onObj'a; çözülemeyen satır onError'a */
export function createNDJSONParser(onObj, onError = null) {
  let buf = '';
  const line = (l) => {
    const s = l.trim();
    if (!s) return;
    let o;
    try { o = JSON.parse(s); } catch { onError?.(s); return; }
    onObj(o);
  };
  return {
    push(chunk) {
      buf += String(chunk ?? '');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    },
    end() { if (buf) { line(buf); buf = ''; } },
  };
}

/**
 * Yanıt gövdesini metin parçaları olarak okur. res.body (ReadableStream) varsa artımlı; yoksa res.text() tek parça.
 * İptal (signal) okuyucuyu kapatır ve 'cancelled' kodlu hata fırlatır.
 */
export async function readStream(res, onText, signal = null) {
  const cancelled = () => new ProviderError('cancelled', t('İptal edildi'));
  if (signal?.aborted) { try { await res?.body?.cancel?.(); } catch { /* yok */ } throw cancelled(); }
  const body = res?.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const dec = new TextDecoder();
    let onAbort = null;
    const aborted = signal ? new Promise((_, rej) => { onAbort = () => { try { reader.cancel(); } catch { /* yok */ } rej(cancelled()); }; signal.addEventListener('abort', onAbort, { once: true }); }) : null;
    aborted?.catch(() => {});
    try {
      while (true) {
        const r = aborted ? await Promise.race([reader.read(), aborted]) : await reader.read();
        if (r.done) break;
        const s = typeof r.value === 'string' ? r.value : dec.decode(r.value, { stream: true });
        if (s) onText(s);
      }
      if (signal?.aborted) throw cancelled();
      const tail = dec.decode();
      if (tail) onText(tail);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      try { reader.releaseLock(); } catch { /* yok */ }
    }
    return;
  }
  const s = typeof res?.text === 'function' ? await res.text() : '';
  if (signal?.aborted) throw cancelled();
  if (s) onText(s);
}

/** Yanıtın tamamını metin olarak oku (hata gövdeleri, model listesi) */
export async function readAll(res, signal = null) {
  let s = '';
  await readStream(res, (x) => { s += x; }, signal);
  return s;
}

/** Taban adres + yol (çift / tek eğik çizgi güvenli); query: {ad: değer} (boş değerler atlanır) */
export function joinUrl(base, path, query = null) {
  const b = String(base ?? '').replace(/\/+$/, '');
  const p = String(path ?? '').replace(/^\/+/, '');
  let u = p ? `${b}/${p}` : b;
  if (query) {
    const q = Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
    if (q) u += (u.includes('?') ? '&' : '?') + q;
  }
  return u;
}

/** Yanıtın içerik türü JSON mu (akış istendiği hâlde akışsız yanıt veren vekil / sunucular için) */
export function isJsonResponse(res) {
  const ct = String(res?.headers?.get ? res.headers.get('content-type') || '' : '').toLowerCase();
  return ct.includes('application/json') && !ct.includes('ndjson');
}

/** Nötr ileti içeriği → blok dizisi (dizge içerik tek metin bloğu olur; boş metin blokları atılır) */
export function blocksOf(content) {
  if (Array.isArray(content)) return content.filter((b) => isObj(b) && !(b.type === 'text' && !b.text));
  const s = String(content ?? '');
  return s ? [{ type: 'text', text: s }] : [];
}

/** tool_result içeriği → metin (dizi biçimindeki içerik metin bloklarına indirgenir) */
export function toolResultText(b) {
  const c = b?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : x?.type === 'text' ? x.text : JSON.stringify(x))).join('\n');
  return c == null ? '' : JSON.stringify(c);
}

/** Araç girdisi → JSON dizgisi (OpenAI arguments alanı) */
export function inputJson(b) {
  if (typeof b?.raw === 'string') return b.raw;
  if (typeof b?.input === 'string') return b.input;
  try { return JSON.stringify(b?.input ?? {}); } catch { return '{}'; }
}

/** Araç girdisi → nesne (Ollama arguments alanı); çözülemezse {} */
export function inputObject(b) {
  if (isObj(b?.input)) return b.input;
  const s = typeof b?.raw === 'string' ? b.raw : typeof b?.input === 'string' ? b.input : '';
  try { const v = JSON.parse(s); return isObj(v) ? v : {}; } catch { return {}; }
}

export const isPlainObject = isObj;

let toolSeq = 0;
/**
 * Sağlayıcı araç çağrısına kimlik vermediğinde yedek kimlik. Yalnız tek yanıt içinde değil, oturum boyunca benzersizdir:
 * sohbet ortasında başka sağlayıcıya geçilince yeniden gönderilen geçmişte yinelenen tool_use kimliği olmaz (Anthropic
 * yinelenen kimliği reddeder). Biçim Anthropic kimlik desenine uyar: [A-Za-z0-9_-].
 */
export function fallbackToolId(prefix = 'toolu_vc') {
  const rnd = globalThis.crypto?.getRandomValues
    ? [...globalThis.crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(36).padStart(2, '0')).join('')
    : Math.random().toString(36).slice(2, 12);
  return `${prefix}${Date.now().toString(36)}${(++toolSeq).toString(36)}_${rnd}`;
}

/**
 * Ortak istek: send() → yanıt; ağ / kapı hatası ve HTTP hata durumları ProviderError'a eşlenir.
 * req: {url, method, headers, body (dizge), auth: {scheme}, summary, stream}
 */
export async function request(send, req, { provider = '', signal = null } = {}) {
  if (signal?.aborted) throw new ProviderError('cancelled', t('İptal edildi'));
  let res;
  try { res = await send({ ...req, signal }); } catch (err) { throw mapTransportError(err, provider); }
  if (!res || typeof res.status !== 'number') throw new ProviderError('protocol', t('{provider}: beklenmeyen yanıt', { provider }));
  if (!res.ok) {
    let text = '';
    try { text = await readAll(res, signal); } catch (err) { if (err?.code === 'cancelled') throw err; }
    throw mapHttpError({ status: res.status, text, headers: res.headers, provider });
  }
  return res;
}

/** JSON yanıtı oku (model listesi vb.) */
export async function readJson(res, { provider = '', signal = null } = {}) {
  const text = await readAll(res, signal);
  try { return JSON.parse(text); } catch { throw new ProviderError('protocol', t('{provider}: yanıt JSON değil', { provider })); }
}
