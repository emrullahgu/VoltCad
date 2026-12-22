// Hizmet belirteci doğrulama (Ü6.2 hesap servisiyle sözleşme; ayrıntı: server/storage/README.md).
//
// Depo servisi belirteci kendisi ÜRETMEZ; yalnız doğrular. İki yol:
//   1) createEd25519Verifier({keys, issuer, audience}) — hesap servisinin depoya özel, 10 dakikalık hizmet belirteci
//      (server/src/entitlements.js serviceToken()): kompakt JWS, alg SABİT "EdDSA", typ SABİT "vc-svc+jwt" (RFC 8725 §3.1,
//      §3.11), başlıkta kid; yük: iss, aud "voltcad-storage", sub, iat, nbf, exp, plan, features[], limits {cloudGb},
//      seat {team, role} | null, member {team, role} | null, dev.
//      typ ve aud denetimi zorunludur: aynı servis aynı anahtarla genel yetki belirtecini (vc-ent+jwt, 24 saat) ve OIDC
//      id_token'ı da imzalar; ikisi de depo yetkisi DEĞİLDİR.
//   2) Başka bir doğrulayıcı: {verify(token) → Promise<claims>} arayüzü createStorageApp({verifier}) seçeneğine verilir;
//      dönen nesne normalizeClaims() ile aynı biçimde olmalıdır.
//
// Normalleştirilmiş kimlik: {userId, plan, features, teamId|null, teamRole|null, memberOf|null, cloudGb|null, iat, exp (ms), kid, device|null}
//   teamId    ETKİN ekip koltuğu (seat): ekip klasöründe yazma / paylaşma / yönetme için gerekir
//   memberOf  kullanıcının hâlâ üyesi olduğu ekip: koltuk etkinken seat ile aynıdır; ekip aboneliği bittiyse member talebinden
//             gelir (okuma sürer). İkisi de yoksa kullanıcı ekipten çıkarılmış sayılır ve ekip klasörlerine hiç erişemez.
import { createPublicKey, verify as nodeVerify } from 'node:crypto';
import { StorageError, isSubject } from './util.js';

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
export const TOKEN_MAX = 8192;
export const SERVICE_TYP = 'vc-svc+jwt';
/** Kabul edilen aud: yalnız depoya özel ad (istemciye verilen genel yetki belirteci burada geçmez) */
export const DEFAULT_AUDIENCES = Object.freeze(['voltcad-storage']);
/** Hizmet belirtecinin en uzun ömrü (hesap servisi 600 sn verir). Uzun ömürlü belirteç, yanlış imzalanmış olsa da geçmez */
export const TOKEN_MAX_LIFETIME_S = 3600;
const FORBIDDEN_HEADER = ['jku', 'jwk', 'x5u', 'x5c', 'crit', 'b64'];
const CLOCK_SKEW_S = 60;

/** Ham 32 baytlık (base64url / base64) Ed25519 açık anahtarından KeyObject */
export function ed25519PublicKey(raw) {
  const b = Buffer.from(String(raw), /[-_]/.test(raw) ? 'base64url' : 'base64');
  if (b.length !== 32) throw new Error('Ed25519 açık anahtarı 32 bayt olmalı');
  return createPublicKey({ key: Buffer.concat([SPKI_ED25519, b]), format: 'der', type: 'spki' });
}

const unauthorized = (msg) => new StorageError(401, 'UNAUTHORIZED', msg);

function parseJson(part) {
  try {
    const v = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

const teamRef = (o) => (o && typeof o === 'object' && isSubject(o.team) ? { id: o.team, role: String(o.role ?? 'member').toLowerCase().slice(0, 16) } : null);

/** Hesap servisinin yük alanlarını depo kimliğine çevirir */
export function normalizeClaims(p, kid = null) {
  const seat = teamRef(p.seat), member = teamRef(p.member);
  const features = Array.isArray(p.features) ? p.features : [];
  const userId = String(p.sub ?? '');
  if (!isSubject(userId)) throw unauthorized('belirteçte geçerli sub yok');
  const gb = p.limits && typeof p.limits === 'object' ? p.limits.cloudGb : null;
  return Object.freeze({
    userId,
    plan: String(p.plan ?? 'free').toLowerCase().slice(0, 32),
    features: Object.freeze(features.filter((f) => typeof f === 'string').map((f) => f.slice(0, 64)).slice(0, 64)),
    teamId: seat ? seat.id : null,
    teamRole: (seat || member)?.role ?? null,
    memberOf: (seat || member)?.id ?? null,
    cloudGb: typeof gb === 'number' && Number.isFinite(gb) && gb >= 0 && gb <= 1e6 ? gb : null,
    iat: Number.isFinite(p.iat) ? p.iat : 0,
    exp: Number(p.exp) * 1000,
    kid,
    device: typeof p.dev === 'string' ? p.dev.slice(0, 128) : null,
  });
}

/**
 * Ed25519 (EdDSA) kompakt JWS doğrulayıcısı.
 *   keys: {kid: ham açık anahtar (base64url/base64) | KeyObject} — anahtar döndürme için birden çok kid
 *   issuer: beklenen iss (zorunlu) · audience?: kabul edilen aud (dizgi ya da dizi; belirteçteki aud'dan biri yeter) · now?: () => ms
 */
export function createEd25519Verifier({ keys, issuer, audience = DEFAULT_AUDIENCES, now = () => Date.now() } = {}) {
  const map = new Map();
  for (const [kid, k] of Object.entries(keys || {})) map.set(kid, typeof k === 'string' ? ed25519PublicKey(k) : k);
  const accepted = (Array.isArray(audience) ? audience : [audience]).filter(Boolean);
  if (!issuer || typeof issuer !== 'string') throw new Error('createEd25519Verifier: issuer gerekli (hesap servisinin kökeni)');
  if (!accepted.length) throw new Error('createEd25519Verifier: audience gerekli');
  if (!map.size) throw new Error('createEd25519Verifier: en az bir açık anahtar gerekli');
  return {
    async verify(token) {
      if (typeof token !== 'string' || !token.length || token.length > TOKEN_MAX) throw unauthorized('belirteç yok');
      const parts = token.split('.');
      if (parts.length !== 3 || parts.some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) throw unauthorized('belirteç biçimi geçersiz');
      const head = parseJson(parts[0]);
      // alg SABİT: "none", HS256 vb. ya da başlıktaki jwk/jku/x5u kesinlikle dikkate alınmaz (RFC 8725 §3.1)
      if (!head || head.alg !== 'EdDSA') throw unauthorized('desteklenmeyen alg');
      if (head.typ !== SERVICE_TYP) throw unauthorized('typ hizmet belirteci değil');
      const banned = FORBIDDEN_HEADER.find((k) => Object.hasOwn(head, k));
      if (banned) throw unauthorized(`${banned} desteklenmiyor`);
      const key = map.get(String(head.kid ?? ''));
      if (!key) throw unauthorized('bilinmeyen kid');
      const ok = nodeVerify(null, Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii'), key, Buffer.from(parts[2], 'base64url'));
      if (!ok) throw unauthorized('imza geçersiz');
      const p = parseJson(parts[1]);
      if (!p) throw unauthorized('yük geçersiz');
      const t = Math.floor(now() / 1000);
      if (!Number.isFinite(p.exp) || p.exp + CLOCK_SKEW_S < t) throw unauthorized('belirtecin süresi dolmuş');
      if (!Number.isFinite(p.iat) || p.iat - CLOCK_SKEW_S > t || p.exp - p.iat > TOKEN_MAX_LIFETIME_S) throw unauthorized('belirtecin ömrü geçersiz');
      if (p.nbf != null && (!Number.isFinite(p.nbf) || p.nbf - CLOCK_SKEW_S > t)) throw unauthorized('belirteç henüz geçerli değil');
      if (p.iss !== issuer) throw unauthorized('iss uyuşmuyor');
      const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
      if (!aud.some((a) => accepted.includes(a))) throw unauthorized('aud uyuşmuyor');
      return normalizeClaims(p, String(head.kid));
    },
  };
}

/** Bearer başlığından belirteç */
export function bearer(headers) {
  const h = String(headers?.authorization ?? '');
  const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(h);
  return m ? m[1] : null;
}

/**
 * Yetki kararları (plan §2.2): bulut depoya YAZMA ücretli/deneme planlarında ya da 'cloud.storage' özelliğinde açıktır.
 * Abonelik bitse de kullanıcı kendi verisini okuyabilir, indirebilir ve silebilir (veri taşınabilirliği, KVKK md. 11).
 */
export const DEFAULT_WRITE_PLANS = Object.freeze(['trial', 'standard', 'pro', 'electrical', 'team', 'edu']);
export function canWrite(claims, writePlans = DEFAULT_WRITE_PLANS) {
  return writePlans.includes(claims.plan) || claims.features.includes('cloud.storage');
}
