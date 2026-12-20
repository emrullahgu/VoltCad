// Ortak çalışma tel protokolü — saf mantık, DOM yok. İleti kodlama, büyük iletilerin parçalanması / birleştirilmesi, davet
// bağlantısı (anahtar yalnız '#' parçasında) ve günlük için sır karartma. Ayrıntı: docs/features/collab-transport.md
//
// İleti (şifrelemeden ÖNCEKİ düz metin; crypto.js her iletiyi ayrı çerçevede şifreler):
//   0     tür (MSG.*)
//   1..8  gönderen eş kimliği (oturum başına rastgele 64 bit)
//   9..16 alıcı eş kimliği (hepsi 0 → herkese)
//   17..  yük (türe göre)
// Türler y-protocols'teki eşitleme adımlarıyla aynı mantıktadır (STEP1 = durum vektörü, STEP2 = eksik fark, UPDATE = yeni
// değişiklik); kütüphane bağımlılığı olmasın diye kendi kodumuzdur. CHUNK yükü: varuint ileti no, varuint sıra, varuint
// adet, varuint toplam bayt, kalan baytlar = parça.
import { t } from '../i18n.js';
import { randomBytes, toHex, validRoomId, validRoomSecret, validIterations } from './crypto.js';

export const PROTOCOL_VERSION = 1;
export const MSG = Object.freeze({ HELLO: 0, STEP1: 1, STEP2: 2, UPDATE: 3, CHUNK: 4, AWARENESS: 5, BYE: 6 });
const TYPES = new Set(Object.values(MSG));
export const PEER_BYTES = 8;
export const MSG_HEADER = 1 + 2 * PEER_BYTES;
export const BROADCAST = '0000000000000000';
/** Parçalama eşiği: kodlanmış iletisi bunu AŞAN güncelleme parçalara bölünür (1 MiB) */
export const MAX_CHUNK = 1024 * 1024;
/** Birleştirilen tek iletinin üst sınırı (bellek tüketme saldırısına karşı) */
export const MAX_MESSAGE = 512 * 1024 * 1024;
/** Eş başına aynı anda yarım kalan ileti sınırı ve yarım iletinin zaman aşımı (ms) */
export const MAX_PENDING = 8;
export const CHUNK_TIMEOUT = 120000;
/** CHUNK iletisinin parça dışı en büyük boyu: ileti başlığı + 4 varuint (her biri en çok 8 bayt) */
export const CHUNK_HEADER_MAX = MSG_HEADER + 4 * 8;

/** Protokol hatası (kod: FORMAT | TOO_LARGE | CHUNK) */
export class ProtocolError extends Error {
  constructor(code, message) { super(message); this.name = 'ProtocolError'; this.code = code; }
}
const bad = (msg) => new ProtocolError('FORMAT', msg || t('Ortak çalışma: bozuk ileti'));

/** Yeni eş kimliği (16 onaltılık hane; sıfır olamaz) */
export function newPeerId() {
  for (;;) { const id = toHex(randomBytes(PEER_BYTES)); if (id !== BROADCAST) return id; }
}
const PEER_RE = /^[0-9a-f]{16}$/;
export const validPeerId = (s) => typeof s === 'string' && PEER_RE.test(s);
function peerBytes(id) {
  if (!validPeerId(id)) throw new TypeError(t('Ortak çalışma: geçersiz eş kimliği'));
  const b = new Uint8Array(PEER_BYTES);
  for (let i = 0; i < PEER_BYTES; i++) b[i] = parseInt(id.slice(2 * i, 2 * i + 2), 16);
  return b;
}

// ------------------------------------------------------------------ varuint (LEB128, en çok 2^53)

export function writeVarUint(out, n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('varuint');
  while (n >= 0x80) { out.push((n % 0x80) | 0x80); n = Math.floor(n / 0x80); }
  out.push(n);
}
/** @returns {[number, number]} [değer, yeni konum] */
export function readVarUint(buf, pos) {
  let n = 0, mul = 1;
  for (let i = 0; i < 8; i++) {
    if (pos >= buf.length) throw bad();
    const b = buf[pos++];
    n += (b & 0x7f) * mul;
    if (!(b & 0x80)) { if (!Number.isSafeInteger(n)) throw bad(); return [n, pos]; }
    mul *= 0x80;
  }
  throw bad();
}

// ------------------------------------------------------------------ ileti

/** İleti kodla: {type, from, to?, payload: Uint8Array} → Uint8Array */
export function encodeMessage({ type, from, to = BROADCAST, payload = new Uint8Array(0) }) {
  if (!TYPES.has(type)) throw new TypeError(t('Ortak çalışma: bilinmeyen ileti türü {type}', { type: String(type) }));
  if (!(payload instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: ileti yükü ikili olmalı'));
  const out = new Uint8Array(MSG_HEADER + payload.length);
  out[0] = type;
  out.set(peerBytes(from), 1);
  out.set(peerBytes(to || BROADCAST), 1 + PEER_BYTES);
  out.set(payload, MSG_HEADER);
  return out;
}
/** İleti çöz → {type, from, to, payload} (payload giriş tamponuna bakan görünümdür) */
export function decodeMessage(buf) {
  if (!(buf instanceof Uint8Array) || buf.length < MSG_HEADER) throw bad();
  const type = buf[0];
  if (!TYPES.has(type)) throw bad();
  const from = toHex(buf.subarray(1, 1 + PEER_BYTES)), to = toHex(buf.subarray(1 + PEER_BYTES, MSG_HEADER));
  if (from === BROADCAST) throw bad();
  return { type, from, to, payload: buf.subarray(MSG_HEADER) };
}

/**
 * Kodlanmış iletiyi gerekirse parçalara böler. Dönüş: gönderilecek kodlanmış ileti listesi (tek öğe = bölünmedi).
 * msg ≤ max ise olduğu gibi; değilse her biri (başlıkları dahil) en çok max bayt olan CHUNK iletileri.
 */
export function splitMessage(encoded, { from, to = BROADCAST, id, max = MAX_CHUNK }) {
  if (!(encoded instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: ileti yükü ikili olmalı'));
  if (!(max >= 1024)) throw new RangeError('max');
  if (encoded.length <= max) return [encoded];
  if (encoded.length > MAX_MESSAGE) throw new ProtocolError('TOO_LARGE', t('Ortak çalışma: güncelleme çok büyük ({mb} MB)', { mb: (encoded.length / 1048576).toFixed(1) }));
  // her CHUNK iletisi (başlık + parça başlığı + parça) en çok max bayt olur
  const step = max - CHUNK_HEADER_MAX;
  const count = Math.ceil(encoded.length / step), out = [];
  for (let i = 0; i < count; i++) {
    const head = [];
    writeVarUint(head, id); writeVarUint(head, i); writeVarUint(head, count); writeVarUint(head, encoded.length);
    const part = encoded.subarray(i * step, Math.min(encoded.length, (i + 1) * step));
    const payload = new Uint8Array(head.length + part.length);
    payload.set(head, 0); payload.set(part, head.length);
    out.push(encodeMessage({ type: MSG.CHUNK, from, to, payload }));
  }
  return out;
}

/**
 * Parça birleştirici. push(decodedChunkMessage) → birleşen kodlanmış ileti (Uint8Array) ya da null (eksik parça var).
 * Sınırlar: toplam ≤ maxMessage, eş başına ≤ maxPending yarım ileti (aşılınca en eskisi atılır), timeout ms sonra yarım
 * ileti atılır. Tutarsız parça (adet / toplam değişti, sıra aralık dışı, boy uyuşmuyor) → ProtocolError('CHUNK').
 */
export function createReassembler({ maxMessage = MAX_MESSAGE, maxPending = MAX_PENDING, timeout = CHUNK_TIMEOUT, now = () => Date.now() } = {}) {
  const pending = new Map(); // from|id → {count, total, parts[], got, size, at}
  const fail = () => new ProtocolError('CHUNK', t('Ortak çalışma: tutarsız parça'));
  function sweep() {
    const lim = now() - timeout;
    for (const [k, p] of pending) if (p.at < lim) pending.delete(k);
  }
  return {
    push({ from, payload }) {
      sweep();
      let pos = 0, id, idx, count, total;
      [id, pos] = readVarUint(payload, pos); [idx, pos] = readVarUint(payload, pos);
      [count, pos] = readVarUint(payload, pos); [total, pos] = readVarUint(payload, pos);
      const part = payload.subarray(pos);
      if (count < 2 || idx >= count || total > maxMessage || total < count || !part.length) throw fail();
      const key = from + '|' + id;
      let p = pending.get(key);
      if (!p) {
        const mine = [...pending.keys()].filter((k) => k.startsWith(from + '|'));
        if (mine.length >= maxPending) pending.delete(mine[0]);
        p = { count, total, parts: new Array(count), got: 0, size: 0, at: now() };
        pending.set(key, p);
      }
      if (p.count !== count || p.total !== total) { pending.delete(key); throw fail(); }
      if (p.parts[idx]) return null; // yinelenen parça (yeniden oynatma crypto katmanında zaten reddedilir)
      if (p.size + part.length > total) { pending.delete(key); throw fail(); }
      p.parts[idx] = part.slice();
      p.got++; p.size += part.length; p.at = now();
      if (p.got < count) return null;
      pending.delete(key);
      if (p.size !== total) throw fail();
      const out = new Uint8Array(total);
      let o = 0;
      for (const x of p.parts) { out.set(x, o); o += x.length; }
      return out;
    },
    /** Yarım ileti sayısı */
    pending: () => { sweep(); return pending.size; },
    /** Eşin yarım iletilerini at (eş ayrıldı) */
    dropPeer(from) { for (const k of [...pending.keys()]) if (k.startsWith(from + '|')) pending.delete(k); },
    clear: () => pending.clear(),
  };
}

// ------------------------------------------------------------------ davet bağlantısı

export const INVITE_PARAM = 'vcollab';
/** Sorgu dizesinde ASLA bulunmaması gereken parametreler (bulunursa okunmaz, bağlantıdan silinir) */
const SECRET_QUERY = new Set([INVITE_PARAM, 'key', 'secret', 'k', 'roomkey', 'room_key']);
const TRANSPORTS = new Set(['bc', 'lan']);

function splitHash(url) {
  const s = String(url ?? '');
  const i = s.indexOf('#');
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
}
/** Sorgu dizesinden sır taşıyabilecek parametreleri siler (kalan sorgu korunur) */
function scrubQuery(base) {
  const q = base.indexOf('?');
  if (q < 0) return base;
  const params = new URLSearchParams(base.slice(q + 1));
  for (const k of [...params.keys()]) if (SECRET_QUERY.has(k.toLowerCase())) params.delete(k);
  const rest = params.toString();
  return base.slice(0, q) + (rest ? '?' + rest : '');
}

/**
 * Davet bağlantısı. Oda kimliği ve sır YALNIZ '#' parçasına yazılır: tarayıcı '#' parçasını sunucuya göndermez
 * (RFC 3986 §3.5), HTTP günlüklerine ve Referer başlığına düşmez. base'deki mevcut '#' parçası atılır; sorgu dizesinde
 * sır benzeri parametre varsa silinir.
 * inv: {room, secret?, iter?, transport?: 'bc'|'lan', host?} — secret yoksa parola kipi (iter: PBKDF2 tur sayısı).
 */
export function buildInviteUrl(base, inv) {
  const { room, secret = null, iter = null, transport = 'bc', host = null } = inv || {};
  if (!validRoomId(room)) throw new TypeError(t('Ortak çalışma: geçersiz oda kimliği'));
  if (secret != null && !validRoomSecret(secret)) throw new TypeError(t('Ortak çalışma: geçersiz oda anahtarı'));
  if (secret == null && !validIterations(iter)) throw new TypeError(t('Ortak çalışma: parola kipinde PBKDF2 tur sayısı gerekli'));
  if (!TRANSPORTS.has(transport)) throw new TypeError(t('Ortak çalışma: bilinmeyen aktarım {kind}', { kind: String(transport) }));
  const p = new URLSearchParams();
  p.set('v', String(PROTOCOL_VERSION));
  p.set('r', room);
  if (secret != null) p.set('k', secret); else p.set('i', String(iter));
  p.set('t', transport);
  if (host) p.set('h', String(host));
  const [b] = splitHash(base);
  return scrubQuery(b) + '#' + INVITE_PARAM + '=' + encodeURIComponent(p.toString());
}

/**
 * Davet bağlantısını çözer. Sır YALNIZ '#' parçasından okunur; sorgu dizesinde sır bulunursa kullanılmaz ve keyInQuery
 * true döner (arayüz uyarır: bağlantı sunucu günlüğüne düşmüş olabilir, oda anahtarı yenilenmeli).
 * Dönüş {room, secret|null, iter|null, transport, host|null, keyInQuery} ya da null (davet yok / geçersiz).
 */
export function parseInvite(url) {
  const [base, hash] = splitHash(url);
  let keyInQuery = false;
  const q = base.indexOf('?');
  if (q >= 0) for (const k of new URLSearchParams(base.slice(q + 1)).keys()) if (SECRET_QUERY.has(k.toLowerCase())) keyInQuery = true;
  if (!hash) return keyInQuery ? { room: null, secret: null, iter: null, transport: null, host: null, keyInQuery, valid: false } : null;
  const outer = new URLSearchParams(hash);
  const raw = outer.get(INVITE_PARAM);
  if (raw == null) return keyInQuery ? { room: null, secret: null, iter: null, transport: null, host: null, keyInQuery, valid: false } : null;
  const p = new URLSearchParams(raw);
  const room = p.get('r'), secret = p.get('k'), iterS = p.get('i'), transport = p.get('t') || 'bc', host = p.get('h');
  const iter = iterS == null ? null : Number(iterS);
  const valid = p.get('v') === String(PROTOCOL_VERSION) && validRoomId(room) && TRANSPORTS.has(transport) &&
    (secret != null ? validRoomSecret(secret) : validIterations(iter));
  if (!valid) return { room: null, secret: null, iter: null, transport: null, host: null, keyInQuery, valid: false };
  return { room, secret: secret ?? null, iter: secret != null ? null : iter, transport, host: host || null, keyInQuery, valid: true };
}

/**
 * Daveti bağlantıdan siler: '#' içindeki davet parametresi ve sorgu dizesindeki sır benzeri parametreler gider (geri kalan
 * '#' içeriği korunur). Davet okunduktan sonra history.replaceState ile adres çubuğundan ve geçmişten silmek içindir.
 */
export function stripInvite(url) {
  const [base, hash] = splitHash(url);
  const b = scrubQuery(base);
  if (!hash) return b;
  const outer = new URLSearchParams(hash);
  if (!outer.has(INVITE_PARAM)) return b + '#' + hash;
  outer.delete(INVITE_PARAM);
  const rest = outer.toString();
  return b + (rest ? '#' + rest : '');
}

// ------------------------------------------------------------------ günlük karartma

const SECRET_LIKE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g; // 32 baytlık base64url (43 karakter)
/**
 * Günlüğe yazılacak değeri karartır: URL'lerin '#' parçası, bilinen sırlar ve 32 baytlık base64url benzeri dizgiler
 * '‹gizli›' olur. Nesneler JSON olarak işlenir (döngüsel → String).
 */
export function redact(value, secrets = []) {
  let s;
  if (typeof value === 'string') s = value;
  else if (value instanceof Error) s = `${value.name}: ${value.message}`;
  else { try { s = JSON.stringify(value); } catch { s = String(value); } }
  if (s === undefined) s = String(value);
  for (const sec of secrets) if (sec) s = s.split(String(sec)).join('‹gizli›');
  s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s#"']*)#[^\s"']*/gi, '$1#‹gizli›');
  s = s.replace(new RegExp(INVITE_PARAM + '=[^\\s&"\']*', 'g'), INVITE_PARAM + '=‹gizli›');
  return s.replace(SECRET_LIKE, '‹gizli›');
}

/**
 * Sır karartan günlükçü sarmalayıcısı. logger: {debug?, info?, warn?, error?} (yoksa sessiz). Her argüman redact'tan geçer.
 */
export function safeLogger(logger, secrets = []) {
  const wrap = (lvl) => (...args) => { const fn = logger?.[lvl] || (lvl === 'debug' ? null : logger?.log); if (typeof fn === 'function') { try { fn.apply(logger, args.map((a) => redact(a, secrets))); } catch { /* günlük hatası akışı bozmaz */ } } };
  return { debug: wrap('debug'), info: wrap('info'), warn: wrap('warn'), error: wrap('error') };
}
