// Yetki belirteci doğrulaması (istemci) — saf mantık, DOM ve ağ yok. Ayrıntı: docs/features/hesap-yetki.md
// Biçim: JWS compact (RFC 7515), alg "EdDSA" (RFC 8037, Ed25519), typ "vc-ent+jwt"; sunucu: server/src/entitlements.js.
// İmza doğrulaması eklenti mağazası güven zincirinin doğrulayıcılarıyla yapılır (src/store/trust.js verifyEd25519:
// WebCrypto Ed25519 → @noble/ed25519 katı kip; masaüstü ana süreci / testler nodeVerifier). Hiçbir doğrulayıcı çalışmazsa
// belirteç GEÇERSİZ sayılır (kapalı başarısız).
// RFC 8725 (JWT BCP): alg sabit; başlıkta jku / jwk / x5u / x5c / crit varsa ret; typ açıkça denetlenir; kid yalnız
// sabitlenmiş anahtar kümesinden çözülür (anahtar belirteçten ALINMAZ).
import { verifyEd25519, DEFAULT_VERIFIERS, isSmallOrderKey } from '../store/trust.js';
import { base64ToBytes, utf8 } from '../plugin-host.js';
import { isPlan, isFeature, CLOCK_ROLLBACK_TOLERANCE_MS } from './plans.js';

export const ENT_TYP = 'vc-ent+jwt';
export const REVOC_TYP = 'vc-revoc+jwt';
export const SERVICE_TYP = 'vc-svc+jwt';
const B64U_RE = /^[A-Za-z0-9_-]*$/;
const KID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const FORBIDDEN_HEADER = ['jku', 'jwk', 'x5u', 'x5c', 'crit', 'b64'];
const MAX_TOKEN = 16384;
const MAX_REVOCATION_LIST = 4 * 1024 * 1024; // bütün kullanıcıların iptalleri tek listede: yetki belirteci sınırı yetmez
const SKEW_S = 300;

export function b64uToBytes(s) {
  if (typeof s !== 'string' || !B64U_RE.test(s)) throw new Error('base64url');
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return base64ToBytes(b + '='.repeat((4 - (b.length % 4)) % 4));
}
export function bytesToB64u(bytes) {
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const dec = (s) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b64uToBytes(s)));

/** Anahtar listesi [{kid, x (base64url 32 bayt)}] → Map(kid → Uint8Array). Geçersiz ya da küçük mertebeli anahtar atlanır. */
export function keyMap(keys) {
  const m = new Map();
  for (const k of Array.isArray(keys) ? keys : []) {
    if (!k || !KID_RE.test(String(k.kid || '')) || m.has(k.kid)) continue;
    let raw;
    try { raw = b64uToBytes(String(k.x || '')); } catch { continue; }
    if (raw.length !== 32 || isSmallOrderKey(raw)) continue;
    m.set(k.kid, raw);
  }
  return m;
}

/** JWS ayrıştır ve imzayı doğrula. Dönüş: {ok, header, payload, reason} */
export async function verifyJws(token, { typ, keys, verifiers = DEFAULT_VERIFIERS, max = MAX_TOKEN }) {
  if (typeof token !== 'string' || token.length > max) return { ok: false, reason: 'format' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'format' };
  let header, payload, sig;
  try { header = dec(parts[0]); payload = dec(parts[1]); sig = b64uToBytes(parts[2]); } catch { return { ok: false, reason: 'format' }; }
  if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, reason: 'format' };
  if (header.alg !== 'EdDSA') return { ok: false, reason: 'alg' };
  if (header.typ !== typ) return { ok: false, reason: 'typ' };
  if (FORBIDDEN_HEADER.some((k) => k in header)) return { ok: false, reason: 'header' };
  const km = keys instanceof Map ? keys : keyMap(keys);
  const key = km.get(header.kid);
  if (!key) return { ok: false, reason: 'kid' };
  if (sig.length !== 64) return { ok: false, reason: 'signature' };
  const r = await verifyEd25519(utf8(`${parts[0]}.${parts[1]}`), sig, key, verifiers);
  if (r === null) return { ok: false, reason: 'unverifiable' };
  if (r !== true) return { ok: false, reason: 'signature' };
  return { ok: true, header, payload };
}

/** Taleplerin biçim denetimi (imza doğru olsa da beklenmeyen alan / tür reddedilir) */
function claimsShapeOk(c) {
  const int = (v) => Number.isSafeInteger(v);
  return c.v === 1 && typeof c.iss === 'string' && typeof c.sub === 'string' && typeof c.jti === 'string' && c.jti.length <= 64
    && int(c.iat) && int(c.exp) && int(c.grace) && (c.nbf == null || int(c.nbf)) && c.exp > c.iat && c.grace >= c.exp
    && isPlan(c.plan) && Array.isArray(c.features) && c.features.every((f) => typeof f === 'string')
    && (c.dev == null || (typeof c.dev === 'string' && /^[A-Za-z0-9_-]{43}$/.test(c.dev)));
}

/**
 * Yetki belirtecini doğrula ve durumunu belirle.
 *   keys       [{kid, x}] sabitlenmiş genel anahtarlar (src/license/keys.js)
 *   issuers    kabul edilen iss değerleri (boşsa her iss REDDEDİLİR)
 *   audience   'voltcad-desktop' | 'voltcad-web'
 *   device     bu cihazın özeti (verilirse belirteçteki dev ile eşleşmeli)
 *   revoked    Set(jti) (doğrulanmış iptal listesi)
 *   lastSeen   bu cihazda görülen en geç zaman (ms) — saat geri alınmışsa 'clock'
 * Dönüş: {ok, status, claims, reason, expiresAt, graceUntil, offline}
 *   status: 'valid' (çevrimiçi süre içinde) | 'offline' (exp geçti, çevrimdışı tolerans sürüyor) | 'expired' | 'revoked'
 *           | 'device' (başka cihazın belirteci) | 'clock' (saat geri alınmış) | 'invalid' (imza / biçim / iss / aud)
 *   ok: status 'valid' ya da 'offline' ise true
 */
export async function verifyEntitlement(token, { keys = [], issuers = [], audience = 'voltcad-desktop', device = null, revoked = null, lastSeen = 0, now = Date.now(), verifiers = DEFAULT_VERIFIERS } = {}) {
  const bad = (reason, status = 'invalid', claims = null) => ({ ok: false, status, reason, claims, expiresAt: null, graceUntil: null, offline: false });
  const j = await verifyJws(token, { typ: ENT_TYP, keys, verifiers });
  if (!j.ok) return bad(j.reason);
  const c = j.payload;
  if (!claimsShapeOk(c)) return bad('claims');
  if (!issuers.includes(c.iss)) return bad('iss');
  if (c.aud !== audience) return bad('aud');
  const nowS = Math.floor(now / 1000);
  if (c.nbf != null && nowS + SKEW_S < c.nbf) return bad('nbf', 'clock', c);
  if (lastSeen && now + CLOCK_ROLLBACK_TOLERANCE_MS < lastSeen) return bad('rollback', 'clock', c);
  if (device && c.dev && c.dev !== device) return bad('device', 'device', c);
  if (revoked && revoked.has(c.jti)) return bad('revoked', 'revoked', c);
  const features = c.features.filter(isFeature);
  const claims = { ...c, features };
  const base = { claims, expiresAt: c.exp * 1000, graceUntil: c.grace * 1000, reason: '' };
  if (nowS < c.exp) return { ok: true, status: 'valid', offline: false, ...base };
  if (nowS < c.grace) return { ok: true, status: 'offline', offline: true, ...base };
  return { ok: false, status: 'expired', offline: false, ...base, reason: 'expired' };
}

/**
 * Başka VoltCAD hizmetine gönderilecek kısa ömürlü belirteç (typ vc-svc+jwt). Gönderilmeden ÖNCE denetlenir: yanlış türde ya da
 * başka hedefe verilmiş (ör. genel yetki) belirteç dışarı çıkmaz. Süre denetimi alıcı sunucudadır. Dönüş: {ok, claims, reason}
 */
export async function verifyServiceToken(token, { keys = [], issuers = [], audience, device = null, verifiers = DEFAULT_VERIFIERS } = {}) {
  const j = await verifyJws(token, { typ: SERVICE_TYP, keys, verifiers });
  if (!j.ok) return { ok: false, claims: null, reason: j.reason };
  const c = j.payload;
  const bad = c.v !== 1 || typeof c.sub !== 'string' || !Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) || c.exp <= c.iat || c.exp - c.iat > 3600 ? 'claims'
    : !issuers.includes(c.iss) ? 'iss' : !audience || c.aud !== audience ? 'aud' : device && c.dev !== device ? 'device' : '';
  return bad ? { ok: false, claims: null, reason: bad } : { ok: true, claims: c, reason: '' };
}

/** İmzalı iptal listesi (typ vc-revoc+jwt). Dönüş: {ok, jti: Set, iat, exp, reason} */
export async function verifyRevocationList(token, { keys = [], issuers = [], now = Date.now(), verifiers = DEFAULT_VERIFIERS } = {}) {
  const j = await verifyJws(token, { typ: REVOC_TYP, keys, verifiers, max: MAX_REVOCATION_LIST });
  if (!j.ok) return { ok: false, jti: new Set(), reason: j.reason };
  const c = j.payload;
  if (c.v !== 1 || !issuers.includes(c.iss) || !Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) || !Array.isArray(c.jti)) return { ok: false, jti: new Set(), reason: 'claims' };
  if (Math.floor(now / 1000) >= c.exp) return { ok: false, jti: new Set(), reason: 'expired' };
  return { ok: true, jti: new Set(c.jti.filter((x) => typeof x === 'string')), iat: c.iat, exp: c.exp, reason: '' };
}

/** Belirtecin imzasız taleplerini oku (yalnız arayüzde gösterim; KARAR İÇİN KULLANILMAZ) */
export function peekClaims(token) {
  try { return dec(String(token).split('.')[1]); } catch { return null; }
}
