// Bulut depo (Ü6.9) — uçtan uca şifreleme (WebCrypto; tarayıcı, Electron ve Node 20+ aynı kod). DOM yok.
//
// Anahtar hiyerarşisi (sunucuya hiçbir düz anahtar ya da içerik gitmez):
//   parola ──PBKDF2-SHA512 (210 000 tur, 16 bayt tuz)──► KEK (AES-256-GCM)
//   KEK ──şifreler──► kullanıcının ECDH P-384 gizli anahtarı (encPriv); açık anahtar (pub) sunucuda düz durur
//   klasör anahtarı FK (32 bayt) ──her üyeye ECDH(geçici, üye) ‖ ECDH(saranın kalıcı anahtarı, üye) + HKDF──► wrappedKey (e2.…)
//   proje anahtarı DEK (32 bayt) ──FK ile sarılır (AAD dek:<proje>)──► wrappedDek (s1.…)
//   proje içeriği ──DEK, AES-256-GCM (AAD: zarf başlığı + p:<proje>), isteğe bağlı gzip──► zarf 'VCE1'
//   proje adı / notu ──DEK (AAD meta:<proje>)──► encMeta (m1.…) · klasör adı ──FK (AAD folder:<klasör>)──► encName
//   paylaşım: R (32 bayt, bağlantı parçasında) [+ PBKDF2(parola)] ──HKDF──► paylaşım anahtarı + yetki dizgisi;
//             DEK paylaşım anahtarıyla sarılır (AAD share:<paylaşım>); sunucu yalnız SHA-256(yetki) saklar.
// Sunucudan gelen açık anahtarlara KÖRÜ KÖRÜNE güvenilmez:
//   - kendi pub'ım: encPriv'in AAD'sinde bağlıdır ve açılışta gizli anahtardan yeniden hesaplanıp karşılaştırılır;
//   - klasör anahtarı: saranın kalıcı gizli anahtarı olmadan üretilemez (sunucu kendi bildiği bir anahtarı koyamaz);
//     saran ben değilsem parmak izi önceden doğrulanmış olmalıdır (src/cloud/session.js pins);
//   - ekip üyesinin pub'ı: klasöre eklenmeden önce parmak izi kullanıcıya doğrulatılır, değişirse uyarılır.
// Parola unutulursa veri kurtarılamaz (sunucuda kurtarma anahtarı yoktur) — arayüz bunu açıkça söyler.
import { b64u, fromB64u, utf8, fromUtf8, concatBytes, randomBytes } from './format.js';
import { decompressLimited } from '../streamlimit.js';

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
const privAad = (pub) => `priv:v2:${pub}`;
const importPriv = (pkcs8) => subtle().importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: CURVE }, false, ['deriveBits']);
/** Gizli anahtara ait açık anahtar (ham nokta, base64url): sunucunun verdiği pub ile karşılaştırılır */
async function pubOf(pkcs8) {
  const k = await subtle().importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: CURVE }, true, ['deriveBits']);
  const j = await subtle().exportKey('jwk', k);
  return b64u(concatBytes(new Uint8Array([4]), fromB64u(j.x), fromB64u(j.y)));
}
/** Açık anahtarın insan tarafından karşılaştırılabilir parmak izi: SHA-256'nın ilk 128 biti, "A1B2 C3D4 …" */
export async function fingerprint(pub) { return (await sha256Hex(fromB64u(pub))).slice(0, 32).toUpperCase().match(/.{4}/g).join(' '); }

/** Yeni demet: ECDH P-384 anahtar çifti, gizli anahtar paroladan türetilen KEK ile şifreli */
export async function createKeyBundle(passphrase, { iter = PBKDF2_ITER } = {}) {
  if (String(passphrase).length < 10) throw new CryptoFail('WEAK', 'parola en az 10 karakter olmalı');
  const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: CURVE }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  const salt = randomBytes(16);
  const kek = await pbkdf2(passphrase, salt, iter);
  const bundle = { v: 2, kdf: { alg: 'PBKDF2-SHA512', iter, salt: b64u(salt) }, pub: b64u(pub), encPriv: await sealBytes('k1', kek, pkcs8, privAad(b64u(pub))) };
  const priv = await importPriv(pkcs8);
  pkcs8.fill(0); kek.fill(0);
  return { bundle, keys: { pub: bundle.pub, priv } };
}
/** encPriv'i aç → pkcs8 baytları. pub AAD'de bağlı olduğu için değiştirilmiş pub da burada ya da pubOf denetiminde yakalanır. */
async function openPriv(bundle, passphrase) {
  const it = bundle?.kdf?.iter;
  if (!bundle || bundle.v !== 2 || bundle.kdf?.alg !== 'PBKDF2-SHA512' || !Number.isInteger(it) || it < 100000 || it > 10000000) throw new CryptoFail('FORMAT', 'anahtar demeti tanınmıyor');
  const kek = await pbkdf2(passphrase, fromB64u(bundle.kdf.salt), it);
  let pkcs8;
  try { pkcs8 = await openBytes('k1', kek, bundle.encPriv, privAad(bundle.pub)); } catch { throw new CryptoFail('BAD_PASSPHRASE', 'parola yanlış ya da anahtar demeti değiştirilmiş'); } finally { kek.fill(0); }
  if ((await pubOf(pkcs8)) !== bundle.pub) { pkcs8.fill(0); throw new CryptoFail('PUB_MISMATCH', 'sunucudaki açık anahtar gizli anahtarla eşleşmiyor'); }
  return pkcs8;
}
/** Demeti parolayla aç → {pub, priv (çıkarılamaz CryptoKey)}; yanlış parola ya da değiştirilmiş pub → CryptoFail('BAD_PASSPHRASE') */
export async function unlockKeyBundle(bundle, passphrase) {
  const pkcs8 = await openPriv(bundle, passphrase);
  const priv = await importPriv(pkcs8);
  pkcs8.fill(0);
  return { pub: bundle.pub, priv };
}
/** Parola değişimi: aynı anahtar çifti yeni parolayla yeniden şifrelenir (sunucu açık anahtarın aynı kaldığını denetler) */
export async function rewrapKeyBundle(bundle, oldPass, newPass, { iter = PBKDF2_ITER } = {}) {
  if (String(newPass).length < 10) throw new CryptoFail('WEAK', 'parola en az 10 karakter olmalı');
  const pkcs8 = await openPriv(bundle, oldPass);
  const salt = randomBytes(16);
  const kek = await pbkdf2(newPass, salt, iter);
  const out = { v: 2, kdf: { alg: 'PBKDF2-SHA512', iter, salt: b64u(salt) }, pub: bundle.pub, encPriv: await sealBytes('k1', kek, pkcs8, privAad(bundle.pub)) };
  pkcs8.fill(0); kek.fill(0);
  return out;
}

// ------------------------------------------------------------ üyeye sarma (kimliği doğrulanmış ECDH P-384 + HKDF + AES-GCM)
async function dh(priv, pubRaw) {
  const pub = await subtle().importKey('raw', pubRaw, { name: 'ECDH', namedCurve: CURVE }, false, []);
  return new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 384));
}
/** İki paylaşılan gizden sarma anahtarı: geçici (ileri gizlilik) ‖ kalıcı (saranın kimliği) */
async function grantKey(ss1, ss2, aad) {
  const both = concatBytes(ss1, ss2);
  const k = await hkdf(both, `wrap2:${aad}`);
  ss1.fill(0); ss2.fill(0); both.fill(0);
  return k;
}
const grantAad = (spk, epk, pubRaw, aad) => concatBytes(spk, epk, pubRaw, utf8(aad));
/**
 * keyRaw'ı açık anahtarı memberPub (base64url ham nokta) olan üyeye sar → 'e2.spk.epk.iv.ct'.
 * me: saranın anahtarları {pub, priv}. aad: bağlam (ör. folder:<id>).
 */
export async function wrapForMember(keyRaw, memberPub, aad, me) {
  const eph = await subtle().generateKey({ name: 'ECDH', namedCurve: CURVE }, true, ['deriveBits']);
  const epk = new Uint8Array(await subtle().exportKey('raw', eph.publicKey));
  const pubRaw = fromB64u(memberPub), spk = fromB64u(me.pub);
  const kek = await grantKey(await dh(eph.privateKey, pubRaw), await dh(me.priv, pubRaw), aad);
  const { iv, ct } = await gcmEnc(await aesKey(kek), keyRaw, grantAad(spk, epk, pubRaw, aad));
  kek.fill(0);
  return `e2.${me.pub}.${b64u(epk)}.${b64u(iv)}.${b64u(ct)}`;
}
/** Sarılı anahtarı kim sardı → açık anahtarı (base64url). Güvenilip güvenilmeyeceğine çağıran karar verir (session.js). */
export function grantSender(wrapped) { return b64u(splitParts(wrapped, 'e2', 5)[0]); }
export async function unwrapForMe(wrapped, keys, aad) {
  const [spk, epk, iv, ct] = splitParts(wrapped, 'e2', 5);
  const kek = await grantKey(await dh(keys.priv, epk), await dh(keys.priv, spk), aad);
  try { return await gcmDec(await aesKey(kek), iv, ct, grantAad(spk, epk, fromB64u(keys.pub), aad)); } finally { kek.fill(0); }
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
    try { data = await decompressLimited(data, 'gzip'); } catch (err) { throw new CryptoFail('GZIP', err?.message === 'inflate-limit' ? 'zarf açılınca çok büyük' : 'zarfın sıkıştırması bozuk'); }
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
