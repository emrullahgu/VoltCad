// Bulut depo (Ü6.9) — saf biçim yardımcıları (DOM yok): base64url, kimlik, çerçeve, paylaşım bağlantısı.
// Çerçeve biçimi sunucudaki server/storage/src/util.js ile aynıdır: 'VCF1' | u32 BE json uzunluğu | json | ikili gövde.

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64u(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('base64url bekleniyor');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const utf8 = (s) => enc.encode(String(s));
export const fromUtf8 = (b) => dec.decode(b);

export function concatBytes(...parts) {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function randomBytes(n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) globalThis.crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
  return out;
}
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
/** 16 bayt rastgele → 22 karakter base64url (sunucu biçimi denetler) */
export const newId = () => b64u(randomBytes(16));

const MAGIC = [0x56, 0x43, 0x46, 0x31];
export function encodeFrame(obj, blob = new Uint8Array(0)) {
  const json = utf8(JSON.stringify(obj ?? {}));
  const out = new Uint8Array(8 + json.length + blob.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.length, false);
  out.set(json, 8);
  out.set(blob, 8 + json.length);
  return out;
}
export function decodeFrame(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 8 || MAGIC.some((m, i) => b[i] !== m)) throw new Error('çerçeve başlığı yok');
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, false);
  if (8 + n > b.length) throw new Error('çerçeve uzunluğu geçersiz');
  return { head: JSON.parse(fromUtf8(b.subarray(8, 8 + n))), blob: b.subarray(8 + n) };
}

// ---- paylaşım bağlantısı: <taban>/s/<kimlik>#v1.<gizli>[.<tuz>]
// Parça (#…) tarayıcı ve sunucu arasında GÖNDERİLMEZ: proje anahtarına ulaşan gizli değer yalnız bağlantıyı alan kişidedir.
// Tuz varsa bağlantı parolalıdır.
export function buildShareLink(base, sid, secret, salt = null) {
  const root = String(base || '').replace(/\/+$/, '');
  return `${root}/s/${sid}#v1.${b64u(secret)}${salt ? '.' + b64u(salt) : ''}`;
}
export function parseShareLink(link) {
  const m = /\/s\/([A-Za-z0-9_-]{22})\/?#v1\.([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{22}))?\s*$/.exec(String(link || '').trim());
  if (!m) return null;
  let origin = null;
  try { origin = new URL(String(link).trim()).origin; } catch { /* göreli bağlantı */ }
  return { sid: m[1], secret: fromB64u(m[2]), salt: m[3] ? fromB64u(m[3]) : null, password: !!m[3], origin };
}

/** Bayt boyutu okunur biçim (KB / MB) — arayüz katmanı yerelleştirir */
export function sizeParts(n) {
  if (n < 1024) return { v: n, u: 'B' };
  if (n < 1024 * 1024) return { v: Math.round((n / 1024) * 10) / 10, u: 'KB' };
  if (n < 1024 ** 3) return { v: Math.round((n / 1024 / 1024) * 10) / 10, u: 'MB' };
  return { v: Math.round((n / 1024 ** 3) * 100) / 100, u: 'GB' };
}
