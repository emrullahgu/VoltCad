// Ortak küçük yardımcılar: base64url, çerçeve (frame) biçimi, kimlik doğrulama, hata türü.
// Çerçeve biçimi istemcide src/cloud/format.js ile aynıdır (uçtan uca test: tests/cloud-e2e.test.js).
import { createHash, timingSafeEqual } from 'node:crypto';

export class StorageError extends Error {
  /** extra: yanıt gövdesine eklenen alanlar (ör. {head}); retryAfter (sn) ayrıca Retry-After başlığı olur */
  constructor(status, code, message, extra = null) { super(message || code); this.status = status; this.code = code; if (extra) this.extra = extra; }
}
export const fail = (status, code, message) => { throw new StorageError(status, code, message); };

export const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
export function fromB64u(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new StorageError(400, 'BAD_B64', 'base64url bekleniyor');
  return new Uint8Array(Buffer.from(s, 'base64url'));
}
export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Sabit zamanlı eşitlik (onaltılık özetler için) */
export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !/^[0-9a-f]*$/.test(a + b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** Sabit zamanlı gizli değer karşılaştırması (uzunluk da sızmaz) */
export const safeEqualSecret = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

// İstemcinin ürettiği kimlikler: 16 bayt rastgele → 22 karakter base64url. Sunucu biçimi ve benzersizliği denetler.
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const isId = (s) => typeof s === 'string' && ID_RE.test(s);
// Kullanıcı / ekip kimliği hesap servisinden gelir (belirteçteki sub / team.id): sınırlı karakter kümesi
export const SUBJECT_RE = /^[A-Za-z0-9._:@-]{1,128}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
export const isSubject = (s) => typeof s === 'string' && SUBJECT_RE.test(s) && !RESERVED.has(s);

/** Opak şifreli alan (istemci üretir; sunucu içeriği göremez): base64url / nokta ayraçlı, boyut sınırlı */
export function opaque(v, max = 4096, { optional = false } = {}) {
  if (v == null && optional) return null;
  if (typeof v !== 'string' || !v.length || v.length > max || !/^[A-Za-z0-9_.-]+$/.test(v)) fail(400, 'BAD_FIELD', 'geçersiz şifreli alan');
  return v;
}

// ---- çerçeve: 'VCF1' | u32 BE json uzunluğu | json (utf8) | ikili gövde
const MAGIC = [0x56, 0x43, 0x46, 0x31];
export const FRAME_JSON_MAX = 64 * 1024;
export function encodeFrame(obj, blob = new Uint8Array(0)) {
  const json = Buffer.from(JSON.stringify(obj ?? {}), 'utf8');
  const out = new Uint8Array(8 + json.length + blob.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.length, false);
  out.set(json, 8);
  out.set(blob, 8 + json.length);
  return out;
}
export function decodeFrame(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 8 || MAGIC.some((m, i) => b[i] !== m)) fail(400, 'BAD_FRAME', 'çerçeve başlığı yok');
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, false);
  if (n > FRAME_JSON_MAX || 8 + n > b.length) fail(400, 'BAD_FRAME', 'çerçeve uzunluğu geçersiz');
  let head;
  try { head = JSON.parse(Buffer.from(b.subarray(8, 8 + n)).toString('utf8')); } catch { fail(400, 'BAD_FRAME', 'çerçeve JSON değil'); }
  if (!head || typeof head !== 'object' || Array.isArray(head)) fail(400, 'BAD_FRAME', 'çerçeve başlığı nesne değil');
  return { head, blob: b.subarray(8 + n) };
}

/** Prototip kirliliğine kapalı sözlük */
export const dict = () => Object.create(null);
