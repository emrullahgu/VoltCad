// Ortak yardımcılar: base64url, base32 (RFC 4648), rastgele kimlik, sabit zamanlı karşılaştırma, özet.
import crypto from 'node:crypto';

export const b64u = (buf) => Buffer.from(buf).toString('base64url');
export const fromB64u = (s) => Buffer.from(String(s), 'base64url');
export const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
export const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
/** Rastgele belirteç (varsayılan 32 bayt, base64url) */
export const randomToken = (bytes = 32) => b64u(crypto.randomBytes(bytes));
/** Kısa kimlik (16 bayt) */
export const newId = (prefix = '') => prefix + b64u(crypto.randomBytes(16));

/** Sabit zamanlı dizgi karşılaştırma (uzunluk farkı da sızdırmaz: özetler karşılaştırılır) */
export function safeEqual(a, b) {
  const x = sha256(String(a ?? '')), y = sha256(String(b ?? ''));
  return crypto.timingSafeEqual(x, y) && String(a ?? '') === String(b ?? '');
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of Buffer.from(buf)) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('base32: geçersiz karakter');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** E-posta normalleştirme (küçük harf, boşluk kırpma) ve kaba biçim denetimi */
export function normEmail(e) {
  const s = String(e ?? '').trim().toLowerCase();
  if (s.length > 254 || !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(s)) return null;
  return s;
}

/** Tek satırlık görünen ad (kişi, ekip, cihaz): denetim karakterleri ve yön değiştiriciler atılır (e-posta başlığına satır eklenemesin) */
export const cleanLine = (v, max) => String(v ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, max).trim();

/** IP adresinin takma adlı hâli (denetim kaydı için; KVKK md. 4 veri en aza indirme): IPv4 /24, IPv6 /48 */
export function truncateIp(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(s);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0`;
  if (s.includes(':')) return s.split(':').slice(0, 3).join(':') + '::';
  return '';
}

/** Hız sınırı anahtarı: IPv4 tam adres; IPv6 /64 (bir aboneye verilen blok — adres değiştirerek sınır aşılmasın) */
export function rateIp(ip) {
  const s = String(ip || '').replace(/^::ffff:(?=\d+\.)/, '').replace(/%.*$/, '').toLowerCase();
  if (!s.includes(':')) return s;
  const [head, tail] = s.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const full = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

export const DAY = 86400000;
export const HOUR = 3600000;
export const MINUTE = 60000;
