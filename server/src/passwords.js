// Parola özetleme: Argon2id (Node ≥ 24.7 crypto.argon2) varsayılan, yoksa scrypt. PHC dizgi biçimi.
// Parametreler OWASP Password Storage Cheat Sheet (2025) asgari önerileri: Argon2id m=19 MiB, t=2, p=1; scrypt N=2^17, r=8, p=1.
// Testler daha düşük maliyetli parametre verebilir (createHasher({ cost: 'test' })).
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const argon2Async = typeof crypto.argon2 === 'function' ? promisify(crypto.argon2) : null;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 256;

const PROFILES = {
  default: { argon2: { m: 19456, t: 2, p: 1 }, scrypt: { ln: 17, r: 8, p: 1 } },
  test: { argon2: { m: 1024, t: 1, p: 1 }, scrypt: { ln: 10, r: 8, p: 1 } },
};

/** Parola kuralı (NIST SP 800-63B §5.1.1.2: uzunluk, karakter sınıfı zorunluluğu yok). Hata kodu ya da null. */
export function passwordProblem(pw, email = '') {
  const s = String(pw ?? '');
  if ([...s].length < PASSWORD_MIN) return 'too_short';
  if (s.length > PASSWORD_MAX) return 'too_long';
  if (email && s.toLowerCase() === String(email).toLowerCase()) return 'equals_email';
  if (/^(.)\1+$/.test(s)) return 'repeated';
  return null;
}

const b64 = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '');
const unb64 = (s) => Buffer.from(s, 'base64');

/**
 * Özetleyici. algorithm: 'argon2id' | 'scrypt' | 'auto' (argon2 varsa onu seç). cost: 'default' | 'test'.
 * hash(pw) → PHC dizgisi; verify(pw, phc) → bool; needsRehash(phc) → bool (algoritma ya da maliyet eskiyse).
 */
export function createHasher({ algorithm = 'auto', cost = 'default' } = {}) {
  const prof = PROFILES[cost] || PROFILES.default;
  const algo = algorithm === 'auto' ? (argon2Async ? 'argon2id' : 'scrypt') : algorithm;
  if (algo === 'argon2id' && !argon2Async) throw new Error('Bu Node sürümünde argon2 yok');

  async function argon(pw, salt, { m, t, p }) {
    return argon2Async('argon2id', { message: Buffer.from(String(pw).normalize('NFKC'), 'utf8'), nonce: salt, parallelism: p, tagLength: 32, memory: m, passes: t });
  }
  async function scr(pw, salt, { ln, r, p }) {
    const N = 2 ** ln;
    return scryptAsync(Buffer.from(String(pw).normalize('NFKC'), 'utf8'), salt, 32, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
  }

  async function hash(pw) {
    const salt = crypto.randomBytes(16);
    if (algo === 'argon2id') {
      const a = prof.argon2;
      return `$argon2id$v=19$m=${a.m},t=${a.t},p=${a.p}$${b64(salt)}$${b64(await argon(pw, salt, a))}`;
    }
    const s = prof.scrypt;
    return `$scrypt$ln=${s.ln},r=${s.r},p=${s.p}$${b64(salt)}$${b64(await scr(pw, salt, s))}`;
  }

  function parse(phc) {
    const parts = String(phc || '').split('$');
    // ['', alg, (v=19), params, salt, hash]
    if (parts[1] === 'argon2id' && parts.length === 6) {
      const m = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(parts[3]);
      if (!m) return null;
      return { alg: 'argon2id', params: { m: +m[1], t: +m[2], p: +m[3] }, salt: unb64(parts[4]), hash: unb64(parts[5]) };
    }
    if (parts[1] === 'scrypt' && parts.length === 5) {
      const m = /^ln=(\d+),r=(\d+),p=(\d+)$/.exec(parts[2]);
      if (!m || +m[1] > 20) return null;
      return { alg: 'scrypt', params: { ln: +m[1], r: +m[2], p: +m[3] }, salt: unb64(parts[3]), hash: unb64(parts[4]) };
    }
    return null;
  }

  async function verify(pw, phc) {
    const x = parse(phc);
    if (!x || x.hash.length !== 32) return false;
    let got;
    try {
      if (x.alg === 'argon2id') { if (!argon2Async) return false; got = await argon(pw, x.salt, x.params); }
      else got = await scr(pw, x.salt, x.params);
    } catch { return false; }
    return crypto.timingSafeEqual(Buffer.from(got), x.hash);
  }

  function needsRehash(phc) {
    const x = parse(phc);
    if (!x || x.alg !== algo) return true;
    const want = algo === 'argon2id' ? prof.argon2 : prof.scrypt;
    return Object.keys(want).some((k) => x.params[k] < want[k]);
  }

  /** Kullanıcı yokken de aynı süreyi harcamak için (hesap var/yok sızıntısını azaltır) */
  let dummy = null;
  async function burn(pw) { dummy ||= await hash('voltcad-dummy-password'); await verify(pw, dummy); return false; }

  return { algorithm: algo, hash, verify, needsRehash, burn, parse };
}
