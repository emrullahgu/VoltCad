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
export const MSG = Object.freeze({ HELLO: 0, STEP1: 1, STEP2: 2, UPDATE: 3, CHUNK: 4, AWARENESS: 5, BYE: 6, PING: 7 });
const TYPES = new Set(Object.values(MSG));
export const PEER_BYTES = 8;
export const MSG_HEADER = 1 + 2 * PEER_BYTES;
export const BROADCAST = '0000000000000000';
/** Parçalama eşiği: kodlanmış iletisi bunu AŞAN güncelleme parçalara bölünür (1 MiB) */
export const MAX_CHUNK = 1024 * 1024;
/**
 * Birleştirilen tek iletinin üst sınırı (128 MiB). Kendi mühendislik sınırımızdır, standart değeri değildir: tek bir CRDT
 * güncellemesinin (ilk eşitlemede bütün belge) bu boyu aşmayacağı varsayılır — gerçek büyük projelerle **doğrulanmalı**.
 */
export const MAX_MESSAGE = 128 * 1024 * 1024;
/** Bütün eşlerin yarım iletilerinde tamponlanan toplam bayt sınırı (2 × MAX_MESSAGE) */
export const MAX_BUFFERED = 2 * MAX_MESSAGE;
/** Yarım iletisi olan farklı eş sınırı (eş kimliğini gönderen kendisi yazar; sınırsız olamaz) */
export const MAX_CHUNK_PEERS = 16;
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
 * Genel sınırlar (eş kimliği gönderenin elindedir, eş başına sınır tek başına belleği korumaz): bütün eşlerde tamponlanan
 * bayt ≤ maxBuffered, yarım iletisi olan eş sayısı ≤ maxPeers. Aşılırsa en eski yarım ileti(ler) atılır ve
 * ProtocolError('CHUNK') fırlatılır (bu parça da atılır; gönderen eksik parçayı yeniden eşitlemeyle alır).
 */
export function createReassembler({ maxMessage = MAX_MESSAGE, maxPending = MAX_PENDING, maxBuffered = MAX_BUFFERED, maxPeers = MAX_CHUNK_PEERS, timeout = CHUNK_TIMEOUT, now = () => Date.now() } = {}) {
  const pending = new Map(); // from|id → {from, count, total, parts[], got, size, at} (ekleme sırası = yaş sırası)
  let buffered = 0;
  const fail = () => new ProtocolError('CHUNK', t('Ortak çalışma: tutarsız parça'));
  const drop = (k) => { const p = pending.get(k); if (p) { buffered -= p.size; pending.delete(k); } };
  const peersWithPending = () => new Set([...pending.values()].map((p) => p.from));
  function sweep() {
    const lim = now() - timeout;
    for (const [k, p] of pending) if (p.at < lim) drop(k);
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
        if (mine.length >= maxPending) drop(mine[0]);
        const others = peersWithPending();
        if (!others.has(from) && others.size >= maxPeers) {
          // yeni eş sınırı aşıyor: en eski yarım iletinin eşi bütünüyle atılır, bu parça da reddedilir
          const oldest = pending.values().next().value.from;
          for (const k of [...pending.keys()]) if (pending.get(k).from === oldest) drop(k);
          throw fail();
        }
        p = { from, count, total, parts: new Array(count), got: 0, size: 0, at: now() };
        pending.set(key, p);
      }
      if (p.count !== count || p.total !== total) { drop(key); throw fail(); }
      if (p.parts[idx]) return null; // yinelenen parça (yeniden oynatma crypto katmanında zaten reddedilir)
      if (p.size + part.length > total) { drop(key); throw fail(); }
      if (buffered + part.length > maxBuffered) {
        // genel bellek sınırı: en eski yarım ileti(ler) yer açılana dek atılır; bu parça da reddedilir
        for (const k of [...pending.keys()]) { if (buffered + part.length <= maxBuffered) break; drop(k); }
        throw fail();
      }
      p.parts[idx] = part.slice();
      p.got++; p.size += part.length; buffered += part.length; p.at = now();
      if (p.got < count) return null;
      drop(key);
      if (p.size !== total) throw fail();
      const out = new Uint8Array(total);
      let o = 0;
      for (const x of p.parts) { out.set(x, o); o += x.length; }
      return out;
    },
    /** Yarım ileti sayısı */
    pending: () => { sweep(); return pending.size; },
    /** Tamponlanan toplam bayt (tanılama) */
    buffered: () => { sweep(); return buffered; },
    /** Eşin yarım iletilerini at (eş ayrıldı) */
    dropPeer(from) { for (const k of [...pending.keys()]) if (k.startsWith(from + '|')) drop(k); },
    clear: () => { pending.clear(); buffered = 0; },
  };
}

// ------------------------------------------------------------------ davet bağlantısı

export const INVITE_PARAM = 'vcollab';
/** Sorgu dizesinde ASLA bulunmaması gereken parametreler (bulunursa okunmaz, bağlantıdan silinir) */
const SECRET_QUERY = new Set([INVITE_PARAM, 'key', 'secret', 'k', 'roomkey', 'room_key']);
const TRANSPORTS = new Set(['bc', 'lan']);

/**
 * LAN aktarıcısı adresi geçerli mi: host[:port]. Davet güvenilmeyen bir bağlantıdan gelir; adres yalnız yerel ağı
 * gösterebilir (collab-lan-host plan satırı: RFC 1918). Kabul edilenler:
 *   IPv4: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 (RFC 1918 §3) ve bağlantı-yerel 169.254.0.0/16 (RFC 3927)
 *   IPv6 (köşeli ayraçla): benzersiz yerel fc00::/7 (RFC 4193) ve bağlantı-yerel fe80::/10 (RFC 4291 §2.5.6)
 *   mDNS adı: *.local (RFC 6762) — harf, rakam, '-'; etiket 1–63 karakter
 * Port isteğe bağlı, 1–65535. Döngü adresi, genel IP, başka alan adı, şema, yol, kullanıcı bilgisi reddedilir.
 */
export function validLanHost(host) {
  if (typeof host !== 'string' || host.length > 255) return false;
  let h = host, port = null;
  const v6 = /^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/.exec(h);
  if (v6) { h = v6[1]; port = v6[2] ?? null; }
  else {
    const m = /^([^:[\]]+)(?::(\d{1,5}))?$/.exec(h);
    if (!m) return false;
    h = m[1]; port = m[2] ?? null;
  }
  if (port != null) { const n = Number(port); if (!(n >= 1 && n <= 65535) || String(n) !== port) return false; }
  if (v6) return privateV6(h);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.some((x, i) => x > 255 || String(x) !== v4[i + 1])) return false;
    return o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168) || (o[0] === 169 && o[1] === 254);
  }
  const labels = h.toLowerCase().split('.');
  return labels.length >= 2 && labels[labels.length - 1] === 'local' && labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
}
function privateV6(h) {
  // en çok bir '::'; gruplar 1–4 onaltılık hane; ilk grup fc00::/7 ya da fe80::/10 aralığında
  if ((h.match(/::/g) || []).length > 1) return false;
  const groups = h.split(':');
  if (groups.length < 3 || groups.length > 8) return false;
  if (!groups.every((g, i) => g === '' ? (i === 0 || i === groups.length - 1 || h.includes('::')) : /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
  if (!groups[0]) return false;
  const first = parseInt(groups[0], 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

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
  if (host != null && !validLanHost(host)) throw new TypeError(t('Ortak çalışma: LAN adresi yalnız yerel ağ olabilir (RFC 1918, bağlantı-yerel, .local)'));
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
 * Dönüş {room, secret|null, iter|null, transport, host|null, keyInQuery, valid} ya da null (davet yok). Geçersiz davet
 * (sürüm, oda, sır, tur sayısı ya da yerel ağ dışı 'h' adresi) valid: false ile döner.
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
  // h güvenilmeyen bağlantıdan gelir: yalnız yerel ağ adresi kabul edilir (validLanHost)
  const valid = p.get('v') === String(PROTOCOL_VERSION) && validRoomId(room) && TRANSPORTS.has(transport) &&
    (secret != null ? validRoomSecret(secret) : validIterations(iter)) && (host == null || validLanHost(host));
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
const SECRET_AFTER_ESCAPE = /(%(?:25)*[0-9A-Fa-f]{2})[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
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
  // yüzde kodlu davet değeri ('k%3D<sır>', iki kez kodlanmışsa 'k%253D<sır>'): sırdan önceki karakter kaçış dizisinin
  // son onaltılık hanesidir, SECRET_LIKE'ın sol sınırı tutmaz — kaçış dizisinden sonra gelen 43 karakter ayrıca karartılır
  s = s.replace(SECRET_AFTER_ESCAPE, '$1‹gizli›');
  return s.replace(SECRET_LIKE, '‹gizli›');
}

/**
 * Sır karartan günlükçü sarmalayıcısı. logger: {debug?, info?, warn?, error?} (yoksa sessiz). Her argüman redact'tan geçer.
 */
export function safeLogger(logger, secrets = []) {
  const wrap = (lvl) => (...args) => { const fn = logger?.[lvl] || (lvl === 'debug' ? null : logger?.log); if (typeof fn === 'function') { try { fn.apply(logger, args.map((a) => redact(a, secrets))); } catch { /* günlük hatası akışı bozmaz */ } } };
  return { debug: wrap('debug'), info: wrap('info'), warn: wrap('warn'), error: wrap('error') };
}
