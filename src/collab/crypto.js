// Ortak çalışma uçtan uca şifreleme — saf mantık, DOM yok (node --test ile doğrudan sınanır). Yalnız WebCrypto (yerleşik):
// tarayıcı, Electron ve Node 22+ globalThis.crypto.subtle. Ayrıntı: docs/features/collab-transport.md
//
// Model (plan §6 K-C6 "oda anahtarını bilen düzenleyicidir"): her odanın 256 bitlik bir sırrı vardır. Sır davet bağlantısının
// YALNIZ '#' parçasında taşınır (protocol.js buildInviteUrl); aktarıcı (BroadcastChannel, LAN aktarıcısı) sırrı hiç görmez,
// yalnız şifreli çerçeveleri iletir.
//
//   sır ──HKDF-SHA-256 (RFC 5869)──► kanal konusu (topic, 128 bit onaltılık)   info "voltcad-collab/v1/topic"
//                                 └► oturum anahtarı, AES-256-GCM (NIST SP 800-38D)   info "voltcad-collab/v1/enc|" + oturum tuzu
//   HKDF tuzu: "voltcad-collab/v1|" + oda kimliği (aynı sır farklı odada farklı anahtar verir).
//   Oturum tuzu: her şifreleyicinin (sekme / oturum) seçtiği 128 bit rastgele değer; her çerçevenin başlığında açık taşınır.
//   Böylece her şifreleyici KENDİ AES anahtarını kullanır (RFC 5869 §3.2: info bağlamı ayırır) ve IV o anahtarın tek
//   kullanıcısı içinde sayaçla benzersiz olur. Oda anahtarı döndürülmediği (Dalga 5) için bu önemlidir: aynı sırla açılan
//   bütün oturumlar ortak anahtar + 64 bit rastgele IV alanı paylaşsaydı, alan çakışması (doğum günü sınırı ≈ n²/2^65) IV
//   yinelenmesi demek olurdu. Şimdi iki oturumun aynı anahtarı paylaşması için 128 bit tuzların çakışması gerekir (≈ n²/2^129).
//   İsteğe bağlı parola kipi: sır = PBKDF2-HMAC-SHA-256 (RFC 8018 §5.2) (parola, tuz = "voltcad-collab/v1/pbkdf2|" + oda
//   kimliği, tur sayısı PBKDF2_ITERATIONS). Oda kimliği 128 bit rastgele olduğundan tuz NIST SP 800-132 §5.1'in "en az
//   128 bit rastgele tuz" şartını karşılar. Parola kipi yalnız parola kadar güçlüdür (çevrimdışı tahmin; belgeye bakın).
//
// Çerçeve (şifreli zarf):
//   0..1   'V' 'C'   sihirli bayt
//   2      sürüm (1)
//   3      ayrılmış (0)
//   4..19  oturum tuzu (128 bit rastgele; sayaç taşmadan yenilenir)
//   20..23 sayaç (32 bit, BE)
//   24..   şifreli metin + 128 bit etiket
//   IV    = 8 sıfır bayt + sayaç (96 bit; SP 800-38D §8.2.1 belirlenimci yapı: oturum anahtarının tek kullanıcısı tek
//           bağlamdır, sayaç 2^32 çağrıda yeni oturuma geçer — §8.3 çağrı sınırı)
//   AAD   = başlık (ilk 24 bayt) + konu baytları → çerçeve başka odaya / başka sürüme taşınamaz.
//
// Yeniden oynatma: alıcı her oturum için kayan pencere tutar (IPsec ESP'deki gibi, RFC 4303 §3.4.3). Aynı sayaç ikinci kez
// gelirse ya da pencerenin altında kalırsa çerçeve reddedilir. Pencere YALNIZ kimliği doğrulanmış (etiketi tutan) çerçeveyle
// ilerler: sahte çerçeve pencereyi kaydıramaz.
import { t } from '../i18n.js';

export const KEY_BYTES = 32;
export const ROOM_ID_BYTES = 16;
export const IV_BYTES = 12;
/** Oturum tuzu (çerçeve başlığında; oturum anahtarını seçer) ve sayaç boyu */
export const SESSION_BYTES = 16;
export const COUNTER_BYTES = 4;
export const TAG_BITS = 128;
export const HEADER_BYTES = 4 + SESSION_BYTES + COUNTER_BYTES;
/** Şifreli çerçevenin düz metne eklediği bayt: başlık + etiket */
export const FRAME_OVERHEAD = HEADER_BYTES + TAG_BITS / 8;
export const FRAME_VERSION = 1;
export const MAX_COUNTER = 0xffffffff;
/**
 * PBKDF2-HMAC-SHA-256 tur sayısı. OWASP Password Storage Cheat Sheet'in PBKDF2-HMAC-SHA256 için önerdiği değer
 * (600 000) — **doğrulanmalı**: OWASP önerisi zamanla artar, yayın öncesi güncel sayfayla karşılaştırılmalıdır.
 */
export const PBKDF2_ITERATIONS = 600000;
/** Davet bağlantısından gelen tur sayısının alt / üst sınırı (düşürme saldırısına ve aşırı yüke karşı) */
export const PBKDF2_MIN_ITERATIONS = 100000;
export const PBKDF2_MAX_ITERATIONS = 10000000;
/** Yeniden oynatma penceresi (çerçeve) ve izlenen en çok oturum sayısı (oturum anahtarı önbelleği de bu sınırdadır) */
export const REPLAY_WINDOW = 4096;
export const MAX_SENDERS = 4096;

const enc = new TextEncoder();
const MAGIC0 = 0x56, MAGIC1 = 0x43; // 'V' 'C'

/** Hata (kod: NO_CRYPTO | BAD_KEY | BAD_PASSWORD | FORMAT | AUTH | REPLAY) */
export class CollabCryptoError extends Error {
  constructor(code, message) { super(message); this.name = 'CollabCryptoError'; this.code = code; }
}

function subtle() {
  const s = globalThis.crypto?.subtle;
  // tarayıcı WebCrypto'yu yalnız güvenli bağlamda (HTTPS, localhost, app://) verir
  if (!s) throw new CollabCryptoError('NO_CRYPTO', t('Ortak çalışma: bu ortamda WebCrypto yok (güvenli bağlam gerekir); şifreli oturum açılamaz'));
  return s;
}

// ------------------------------------------------------------------ bayt yardımcıları

/** Kriptografik rastgele bayt */
export function randomBytes(n) {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INV = (() => { const m = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) m[B64.charCodeAt(i)] = i; return m; })();
/** base64url (RFC 4648 §5, dolgusuz) */
export function toB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    s += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) s += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) s += B64[c & 63];
  }
  return s;
}
/** base64url çözümü; geçersizse null */
export function fromB64url(str) {
  const s = String(str ?? '');
  if (s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let bits = 0, acc = 0, j = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), v = c < 128 ? B64_INV[c] : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255; }
  }
  if (bits && (acc & ((1 << bits) - 1))) return null; // kanonik olmayan kuyruk
  return out.subarray(0, j);
}
export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const concat = (...parts) => { const n = parts.reduce((s, p) => s + p.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };

// ------------------------------------------------------------------ oda sırrı ve kimliği

/** Yeni oda sırrı (256 bit, base64url) */
export function generateRoomSecret() { return toB64url(randomBytes(KEY_BYTES)); }
/** Yeni oda kimliği (128 bit, base64url) */
export function generateRoomId() { return toB64url(randomBytes(ROOM_ID_BYTES)); }
/** Geçerli oda sırrı mı (base64url, tam 32 bayt) */
export function validRoomSecret(s) { const b = typeof s === 'string' ? fromB64url(s) : null; return !!b && b.length === KEY_BYTES; }
/** Geçerli oda kimliği mi (base64url, 16 bayt) */
export function validRoomId(s) { const b = typeof s === 'string' ? fromB64url(s) : null; return !!b && b.length === ROOM_ID_BYTES; }

function secretBytes(secret) {
  const b = secret instanceof Uint8Array ? secret : typeof secret === 'string' ? fromB64url(secret) : null;
  if (!b || b.length !== KEY_BYTES) throw new CollabCryptoError('BAD_KEY', t('Ortak çalışma: geçersiz oda anahtarı'));
  return b;
}
function roomBytes(roomId) {
  if (!validRoomId(roomId)) throw new CollabCryptoError('BAD_KEY', t('Ortak çalışma: geçersiz oda kimliği'));
  return enc.encode(String(roomId));
}
/** PBKDF2 tur sayısı geçerli mi */
export function validIterations(n) { return Number.isInteger(n) && n >= PBKDF2_MIN_ITERATIONS && n <= PBKDF2_MAX_ITERATIONS; }

/**
 * Paroladan oda sırrı (PBKDF2-HMAC-SHA-256, RFC 8018 §5.2; dkLen 32). Dönüş: base64url sır.
 * Parola Unicode NFC'ye normalleştirilir (aynı parola farklı klavyelerde aynı sırrı versin).
 */
export async function secretFromPassword(password, roomId, iterations = PBKDF2_ITERATIONS) {
  const pw = String(password ?? '').normalize('NFC');
  if (!pw) throw new CollabCryptoError('BAD_PASSWORD', t('Ortak çalışma: parola boş olamaz'));
  if (!validIterations(iterations)) throw new CollabCryptoError('BAD_PASSWORD', t('Ortak çalışma: geçersiz PBKDF2 tur sayısı {n}', { n: String(iterations) }));
  const s = subtle();
  const base = await s.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: concat(enc.encode('voltcad-collab/v1/pbkdf2|'), roomBytes(roomId)), iterations }, base, KEY_BYTES * 8);
  return toB64url(new Uint8Array(bits));
}

/**
 * Oda anahtarları. secret: base64url dize ya da 32 baytlık Uint8Array; roomId: generateRoomId() çıktısı.
 * Dönüş {roomId, topic, base, salt, topicBytes} — base dışa aktarılamaz (extractable: false) HKDF CryptoKey'idir; oturum
 * anahtarları ondan türetilir (sessionKey). topic kanal adında kullanılan, sırdan türetilen ama sırrı açığa vurmayan
 * onaltılık dize. Nesne sırrın kendisini TUTMAZ; JSON yalnız oda kimliği ve konuyu yazar.
 */
export async function deriveRoomKeys(secret, roomId) {
  const sb = secretBytes(secret);
  const salt = concat(enc.encode('voltcad-collab/v1|'), roomBytes(roomId));
  const s = subtle();
  const base = await s.importKey('raw', sb, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const tb = await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('voltcad-collab/v1/topic') }, base, 128);
  const topic = toHex(new Uint8Array(tb));
  return Object.freeze({ roomId: String(roomId), topic, base, salt, topicBytes: enc.encode(topic), toJSON: () => ({ roomId: String(roomId), topic }) });
}

const ENC_INFO = enc.encode('voltcad-collab/v1/enc|');
const validKeys = (keys) => !!keys?.base && keys.salt instanceof Uint8Array && keys.topicBytes instanceof Uint8Array;

/**
 * Oturum anahtarı: HKDF-SHA-256(sır, tuz = oda tuzu, info = "voltcad-collab/v1/enc|" + oturum tuzu) → AES-256-GCM
 * (dışa aktarılamaz). session: SESSION_BYTES baytlık Uint8Array.
 */
export async function sessionKey(keys, session) {
  if (!validKeys(keys)) throw new CollabCryptoError('BAD_KEY', t('Ortak çalışma: geçersiz oda anahtarı'));
  if (!(session instanceof Uint8Array) || session.length !== SESSION_BYTES) throw new CollabCryptoError('FORMAT', t('Ortak çalışma: bozuk çerçeve'));
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: keys.salt, info: concat(ENC_INFO, session) }, keys.base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// ------------------------------------------------------------------ çerçeve

function header(session, counter) {
  const h = new Uint8Array(HEADER_BYTES);
  h[0] = MAGIC0; h[1] = MAGIC1; h[2] = FRAME_VERSION; h[3] = 0;
  h.set(session, 4);
  const o = 4 + SESSION_BYTES;
  h[o] = counter >>> 24; h[o + 1] = (counter >>> 16) & 255; h[o + 2] = (counter >>> 8) & 255; h[o + 3] = counter & 255;
  return h;
}
/** IV = 8 sıfır bayt + başlıktaki 4 bayt sayaç */
function ivFrom(hdr) {
  const iv = new Uint8Array(IV_BYTES);
  iv.set(hdr.subarray(4 + SESSION_BYTES, HEADER_BYTES), IV_BYTES - COUNTER_BYTES);
  return iv;
}
/** Çerçeve başlığını çözer (şifre çözmeden): {version, sender (oturum tuzu, onaltılık), counter} ya da null */
export function parseFrameHeader(frame) {
  if (!(frame instanceof Uint8Array) || frame.length < HEADER_BYTES + TAG_BITS / 8) return null;
  if (frame[0] !== MAGIC0 || frame[1] !== MAGIC1 || frame[2] !== FRAME_VERSION || frame[3] !== 0) return null;
  const sender = toHex(frame.subarray(4, 4 + SESSION_BYTES));
  const c = frame.subarray(4 + SESSION_BYTES, HEADER_BYTES);
  const counter = ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
  return { version: frame[2], sender, counter };
}

/**
 * Şifreleyici. Her şifreleyici 128 bit rastgele oturum tuzu seçer ve ondan KENDİ AES anahtarını türetir (sessionKey);
 * IV = sıfır alan + artan sayaç. Sayaç taşmadan (2^32 çağrı, SP 800-38D §8.3) yeni oturum tuzuna ve yeni anahtara geçilir.
 * Bir oturum anahtarıyla aynı IV iki kez kullanılmaz; iki oturumun aynı anahtarı paylaşması için 128 bitlik tuzların
 * çakışması gerekir (doğum günü sınırı ≈ n²/2^129, n = aynı sırla açılan oturum sayısı).
 * opts.session: oturum tuzu (yalnız sınama); opts.counter: başlangıç sayacı (yalnız sınama).
 */
export function createSealer(keys, { session = null, counter = 0 } = {}) {
  if (!validKeys(keys)) throw new CollabCryptoError('BAD_KEY', t('Ortak çalışma: geçersiz oda anahtarı'));
  let sess = null, keyP = null, ctr = 0;
  const begin = (s, c) => {
    sess = s; ctr = c >>> 0;
    keyP = sessionKey(keys, sess);
    keyP.catch(() => { /* hata seal() içinde yüzeye çıkar */ });
  };
  begin(session instanceof Uint8Array && session.length === SESSION_BYTES ? session.slice() : randomBytes(SESSION_BYTES), counter);
  return {
    get sender() { return toHex(sess); },
    get counter() { return ctr; },
    /** Düz metin → çerçeve (Uint8Array). Oturum ve sayaç çağrı anında eşzamanlı alınır: eşzamanlı çağrılar da farklı IV kullanır. */
    async seal(plaintext) {
      if (!(plaintext instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: şifrelenecek veri ikili olmalı'));
      if (ctr > MAX_COUNTER) begin(randomBytes(SESSION_BYTES), 0);
      const h = header(sess, ctr++);
      const key = await keyP;
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv: ivFrom(h), additionalData: concat(h, keys.topicBytes), tagLength: TAG_BITS }, key, plaintext);
      return concat(h, new Uint8Array(ct));
    },
  };
}

/**
 * Şifre çözücü + yeniden oynatma koruması. open(frame) → {sender, counter, plaintext}; ret: CollabCryptoError
 * (FORMAT: bozuk çerçeve, AUTH: yanlış anahtar / değiştirilmiş metin / başka oda, REPLAY: yinelenen ya da çok eski IV).
 * opts.window: kayan pencere boyu; opts.maxSenders: izlenen oturum sınırı (aşılırsa en eski unutulur; anahtar önbelleği de).
 * Oturum anahtarı önbelleğe YALNIZ kimliği doğrulanmış çerçeveden sonra girer: anahtarı bilmeyen biri rastgele oturum
 * tuzlarıyla önbelleği şişiremez ya da geçerli oturumları önbellekten itemez.
 */
export function createOpener(keys, { window = REPLAY_WINDOW, maxSenders = MAX_SENDERS } = {}) {
  if (!validKeys(keys)) throw new CollabCryptoError('BAD_KEY', t('Ortak çalışma: geçersiz oda anahtarı'));
  const senders = new Map(); // oturum → {max, seen: Set(sayaç)}
  const keyCache = new Map(); // oturum → CryptoKey (yalnız doğrulanmış oturumlar)
  const replayed = (st, c) => !!st && (c + window <= st.max || st.seen.has(c));
  function mark(sender, c) {
    let st = senders.get(sender);
    if (!st) {
      if (senders.size >= maxSenders) senders.delete(senders.keys().next().value);
      st = { max: -1, seen: new Set() };
      senders.set(sender, st);
    }
    if (replayed(st, c)) return false;
    st.seen.add(c);
    if (c > st.max) {
      st.max = c;
      // budama toplu yapılır (her çerçevede bütün kümeyi dolaşmamak için): küme pencerenin iki katını aşınca
      if (st.seen.size > 2 * window) for (const x of st.seen) if (x + window <= st.max) st.seen.delete(x);
    }
    return true;
  }
  function remember(sender, key) {
    if (keyCache.has(sender)) return;
    if (keyCache.size >= maxSenders) keyCache.delete(keyCache.keys().next().value);
    keyCache.set(sender, key);
  }
  return {
    async open(frame) {
      const h = parseFrameHeader(frame);
      if (!h) throw new CollabCryptoError('FORMAT', t('Ortak çalışma: bozuk çerçeve'));
      if (replayed(senders.get(h.sender), h.counter)) throw new CollabCryptoError('REPLAY', t('Ortak çalışma: yinelenen çerçeve reddedildi'));
      const hb = frame.subarray(0, HEADER_BYTES);
      const key = keyCache.get(h.sender) || await sessionKey(keys, frame.slice(4, 4 + SESSION_BYTES));
      let pt;
      try {
        pt = await subtle().decrypt({ name: 'AES-GCM', iv: ivFrom(hb), additionalData: concat(hb, keys.topicBytes), tagLength: TAG_BITS }, key, frame.subarray(HEADER_BYTES));
      } catch {
        throw new CollabCryptoError('AUTH', t('Ortak çalışma: çerçeve doğrulanamadı (yanlış anahtar ya da değiştirilmiş veri)'));
      }
      remember(h.sender, key);
      // eşzamanlı iki kopya da ön denetimden geçmiş olabilir: işaretleme atomik karar verir
      if (!mark(h.sender, h.counter)) throw new CollabCryptoError('REPLAY', t('Ortak çalışma: yinelenen çerçeve reddedildi'));
      return { sender: h.sender, counter: h.counter, plaintext: new Uint8Array(pt) };
    },
    /** İzlenen oturum sayısı (sınama / tanılama) */
    senders: () => senders.size,
    /** Önbellekteki oturum anahtarı sayısı (sınama / tanılama) */
    cachedKeys: () => keyCache.size,
  };
}
