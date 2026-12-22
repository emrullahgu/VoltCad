// Bulut depo (Ü6.9) — uçtan uca şifreleme (WebCrypto; tarayıcı, Electron ve Node 20+ aynı kod). DOM yok.
//
// Anahtar hiyerarşisi (sunucu hiçbir düz anahtar ya da içerik görmez):
//   parola ──PBKDF2-SHA512 (210 000 tur, 16 bayt tuz)──► KEK (AES-256-GCM)
//   KEK ──şifreler──► kullanıcının ECDH P-384 gizli anahtarı (encPriv); açık anahtar (pub) sunucuda düz durur
//   klasör anahtarı FK (32 bayt) ──her üyeye ECDH(geçici anahtar, üye pub) + HKDF ile sarılır──► wrappedKey (e1.…)
//   proje anahtarı DEK (32 bayt) ──FK ile sarılır (AAD dek:<proje>)──► wrappedDek (s1.…)
//   proje içeriği ──DEK, AES-256-GCM (AAD: zarf başlığı + p:<proje>), isteğe bağlı gzip──► zarf 'VCE1'
//   proje adı / notu ──DEK (AAD meta:<proje>)──► encMeta (m1.…) · klasör adı ──FK (AAD folder:<klasör>)──► encName
//   paylaşım: R (32 bayt, bağlantı parçasında) [+ PBKDF2(parola)] ──HKDF──► paylaşım anahtarı + yetki dizgisi;
//             DEK paylaşım anahtarıyla sarılır (AAD share:<paylaşım>); sunucu yalnız SHA-256(yetki) saklar.
// Parola unutulursa veri kurtarılamaz (sunucuda kurtarma anahtarı yoktur) — arayüz bunu açıkça söyler.
import { b64u, fromB64u, utf8, fromUtf8, concatBytes, randomBytes } from './format.js';

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto (crypto.subtle) yok: güvenli bağlam (https / masaüstü) gerekli');
  return s;
};
export const PBKDF2_ITER = 210000; // OWASP 2023+: PBKDF2-HMAC-SHA512 için 210 000 tur
export const CURVE = 'P-384';
const HKDF_SALT = utf8('voltcad-cloud-v1');

export class CryptoFail extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

async function aesKey(raw, usages = ['encrypt', 'decrypt']) { return subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, usages); }
async function gcmEnc(key, data, aad) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, data));
  return { iv, ct };
}
async function gcmDec(key, iv, ct, aad) {
  try { return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, ct)); } catch { throw new CryptoFail('DECRYPT', 'şifre çözülemedi (yanlış anahtar ya da bozulmuş veri)'); }
}
async function hkdf(ikm, info, len = 32) {
  const k = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: HKDF_SALT, info: utf8(info) }, k, len * 8));
}
export async function pbkdf2(passphrase, salt, iter = PBKDF2_ITER, len = 32) {
  const k = await subtle().importKey('raw', utf8(String(passphrase).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations: iter }, k, len * 8));
}
export async function sha256Hex(bytes) {
  const d = new Uint8Array(await subtle().digest('SHA-256', bytes));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export const newKey = () => randomBytes(32);

// ------------------------------------------------------------ simetrik sarma (s1 / m1 / k1)
function splitParts(s, tag, n) {
  const p = String(s ?? '').split('.');
  if (p[0] !== tag || p.length !== n) throw new CryptoFail('FORMAT', 'şifreli alan biçimi geçersiz');
  return p.slice(1).map(fromB64u);
}
/** raw (32 bayt anahtar) ile bayt dizisini sar → 'tag.iv.ct' */
export async function sealBytes(tag, keyRaw, data, aad) {
  const { iv, ct } = await gcmEnc(await aesKey(keyRaw), data, utf8(aad));
  return `${tag}.${b64u(iv)}.${b64u(ct)}`;
}
export async function openBytes(tag, keyRaw, sealed, aad) {
  const [iv, ct] = splitParts(sealed, tag, 3);
  return gcmDec(await aesKey(keyRaw), iv, ct, utf8(aad));
}
export const wrapKey = (kekRaw, keyRaw, aad) => sealBytes('s1', kekRaw, keyRaw, aad);
export const unwrapKey = (kekRaw, wrapped, aad) => openBytes('s1', kekRaw, wrapped, aad);
export const sealJson = (keyRaw, obj, aad) => sealBytes('m1', keyRaw, utf8(JSON.stringify(obj)), aad);
export async function openJson(keyRaw, sealed, aad) { return JSON.parse(fromUtf8(await openBytes('m1', keyRaw, sealed, aad))); }

// ------------------------------------------------------------ kullanıcı anahtar demeti
/** Yeni demet: ECDH P-384 anahtar çifti, gizli anahtar paroladan türetilen KEK ile şifreli */
export async function createKeyBundle(passphrase, { iter = PBKDF2_ITER } = {}) {
  if (String(passphrase).length < 10) throw new CryptoFail('WEAK', 'parola en az 10 karakter olmalı');
  const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: CURVE }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  const salt = randomBytes(16);
  const kek = await pbkdf2(passphrase, salt, iter);
  const bundle = { v: 1, kdf: { alg: 'PBKDF2-SHA512', iter, salt: b64u(salt) }, pub: b64u(pub), encPriv: await sealBytes('k1', kek, pkcs8, 'priv:v1') };
  const priv = await subtle().importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: CURVE }, false, ['deriveBits']);
  pkcs8.fill(0); kek.fill(0);
  return { bundle, keys: { pub: bundle.pub, priv } };
}
/** Demeti parolayla aç → {pub, priv (çıkarılamaz CryptoKey)}; yanlış parola → CryptoFail('BAD_PASSPHRASE') */
export async function unlockKeyBundle(bundle, passphrase) {
  if (!bundle || bundle.v !== 1 || bundle.kdf?.alg !== 'PBKDF2-SHA512') throw new CryptoFail('FORMAT', 'anahtar demeti tanınmıyor');
  const kek = await pbkdf2(passphrase, fromB64u(bundle.kdf.salt), bundle.kdf.iter);
  let pkcs8;
  try { pkcs8 = await openBytes('k1', kek, bundle.encPriv, 'priv:v1'); } catch { throw new CryptoFail('BAD_PASSPHRASE', 'parola yanlış'); } finally { kek.fill(0); }
  const priv = await subtle().importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: CURVE }, false, ['deriveBits']);
  pkcs8.fill(0);
  return { pub: bundle.pub, priv };
}
/** Parola değişimi: aynı anahtar çifti yeni parolayla yeniden şifrelenir (sunucu açık anahtarın aynı kaldığını denetler) */
export async function rewrapKeyBundle(bundle, oldPass, newPass, { iter = PBKDF2_ITER } = {}) {
  if (String(newPass).length < 10) throw new CryptoFail('WEAK', 'parola en az 10 karakter olmalı');
  const kek = await pbkdf2(oldPass, fromB64u(bundle.kdf.salt), bundle.kdf.iter);
  let pkcs8;
  try { pkcs8 = await openBytes('k1', kek, bundle.encPriv, 'priv:v1'); } catch { throw new CryptoFail('BAD_PASSPHRASE', 'parola yanlış'); }
  const salt = randomBytes(16);
  const kek2 = await pbkdf2(newPass, salt, iter);
  const out = { v: 1, kdf: { alg: 'PBKDF2-SHA512', iter, salt: b64u(salt) }, pub: bundle.pub, encPriv: await sealBytes('k1', kek2, pkcs8, 'priv:v1') };
  pkcs8.fill(0); kek.fill(0); kek2.fill(0);
  return out;
}

// ------------------------------------------------------------ üyeye sarma (ECDH P-384 + HKDF + AES-GCM)
async function ecdhKey(priv, pubRaw, info) {
  const pub = await subtle().importKey('raw', pubRaw, { name: 'ECDH', namedCurve: CURVE }, false, []);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 384));
  const k = await hkdf(shared, info);
  shared.fill(0);
  return k;
}
/** keyRaw'ı açık anahtarı memberPub (base64url ham nokta) olan üyeye sar → 'e1.epk.iv.ct'. aad: bağlam (ör. folder:<id>) */
export async function wrapForMember(keyRaw, memberPub, aad) {
  const eph = await subtle().generateKey({ name: 'ECDH', namedCurve: CURVE }, true, ['deriveBits']);
  const epk = new Uint8Array(await subtle().exportKey('raw', eph.publicKey));
  const pubRaw = fromB64u(memberPub);
  const kek = await ecdhKey(eph.privateKey, pubRaw, `wrap:${aad}`);
  const { iv, ct } = await gcmEnc(await aesKey(kek), keyRaw, concatBytes(epk, pubRaw, utf8(aad)));
  kek.fill(0);
  return `e1.${b64u(epk)}.${b64u(iv)}.${b64u(ct)}`;
}
export async function unwrapForMe(wrapped, keys, aad) {
  const [epk, iv, ct] = splitParts(wrapped, 'e1', 4);
  const pubRaw = fromB64u(keys.pub);
  const kek = await ecdhKey(keys.priv, epk, `wrap:${aad}`);
  try { return await gcmDec(await aesKey(kek), iv, ct, concatBytes(epk, pubRaw, utf8(aad))); } finally { kek.fill(0); }
}

// ------------------------------------------------------------ içerik zarfı
const ENV_MAGIC = [0x56, 0x43, 0x45, 0x31]; // 'VCE1'
const FLAG_GZIP = 1;
async function streamBytes(bytes, Transform, fmt) {
  const s = new Blob([bytes]).stream().pipeThrough(new Transform(fmt));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const canGzip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' && typeof Response === 'function' && typeof Blob === 'function';
/** İçeriği şifrele. aad: 'p:<proje>' — zarf başka projeye taşınırsa açılmaz */
export async function encryptEnvelope(keyRaw, plain, aad, { compress = true } = {}) {
  let data = plain instanceof Uint8Array ? plain : utf8(plain);
  let flags = 0;
  if (compress && canGzip() && data.length > 256) { data = await streamBytes(data, CompressionStream, 'gzip'); flags |= FLAG_GZIP; }
  const head = new Uint8Array([...ENV_MAGIC, flags]);
  const { iv, ct } = await gcmEnc(await aesKey(keyRaw), data, concatBytes(head, utf8(aad)));
  return concatBytes(head, iv, ct);
}
export async function decryptEnvelope(keyRaw, env, aad) {
  const b = env instanceof Uint8Array ? env : new Uint8Array(env);
  if (b.length < 5 + 12 + 16 || ENV_MAGIC.some((m, i) => b[i] !== m)) throw new CryptoFail('FORMAT', 'şifreli zarf tanınmıyor');
  const head = b.subarray(0, 5), flags = b[4];
  let data = await gcmDec(await aesKey(keyRaw), b.subarray(5, 17), b.subarray(17), concatBytes(head, utf8(aad)));
  if (flags & FLAG_GZIP) {
    if (!canGzip()) throw new CryptoFail('GZIP', 'bu ortam sıkıştırılmış zarfı açamıyor');
    data = await streamBytes(data, DecompressionStream, 'gzip');
  }
  return data;
}

// ------------------------------------------------------------ paylaşım anahtarları
/** R (32 bayt) [+ parola, tuz] → {key (32 bayt sarma anahtarı), auth (32 bayt yetki dizgisi), authHash (sunucuya)} */
export async function deriveShareKeys(secret, { password = null, salt = null, iter = PBKDF2_ITER } = {}) {
  let ikm = secret;
  if (password != null && password !== '') {
    if (!salt) throw new CryptoFail('FORMAT', 'parolalı bağlantıda tuz gerekli');
    ikm = concatBytes(secret, await pbkdf2(password, salt, iter));
  } else if (salt) throw new CryptoFail('PASSWORD', 'bu bağlantı parola istiyor');
  const key = await hkdf(ikm, 'share:key');
  const auth = await hkdf(ikm, 'share:auth');
  return { key, auth, authHash: await sha256Hex(auth) };
}
