// TOTP (RFC 6238, HMAC-SHA1, 30 sn, 6 hane) ve kurtarma kodları. Kimlik doğrulayıcı uygulamalarla (Google Authenticator,
// Aegis, 1Password …) uyumlu otpauth:// adresi üretir. Tekrar koruması: kullanılan son zaman adımı saklanır.
import crypto from 'node:crypto';
import { base32Encode, base32Decode, sha256Hex } from './util.js';

export const STEP = 30;
export const DIGITS = 6;

export function newSecret() { return base32Encode(crypto.randomBytes(20)); }

/** RFC 4226 HOTP */
export function hotp(secretB32, counter, digits = DIGITS) {
  const key = base32Decode(secretB32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const stepAt = (now = Date.now()) => Math.floor(now / 1000 / STEP);
export const totp = (secret, now = Date.now()) => hotp(secret, stepAt(now));

/**
 * Kod doğrulama: ±window adım (saat kayması). lastStep: daha önce kabul edilen son adım (tekrar oynatma koruması).
 * Dönüş: kabul edilen adım ya da null.
 */
export function verifyTotp(secret, code, { now = Date.now(), window = 1, lastStep = -1 } = {}) {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const cur = stepAt(now);
  for (let d = -window; d <= window; d++) {
    const s = cur + d;
    if (s <= lastStep) continue;
    const want = hotp(secret, s);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return s;
  }
  return null;
}

/** otpauth:// adresi (Key Uri Format) */
export function otpauthUri({ secret, account, issuer = 'VoltCAD' }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
}

/** Kurtarma kodları: 10 adet "xxxxx-xxxxx"; sunucuda yalnız SHA-256 özetleri saklanır */
export function newRecoveryCodes(n = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const codes = [];
  for (let i = 0; i < n; i++) {
    const b = crypto.randomBytes(10);
    let s = '';
    for (let j = 0; j < 10; j++) s += alphabet[b[j] % alphabet.length];
    codes.push(`${s.slice(0, 5)}-${s.slice(5)}`);
  }
  return codes;
}
export const hashRecovery = (code) => sha256Hex('vc-recovery:' + String(code).trim().toLowerCase());
