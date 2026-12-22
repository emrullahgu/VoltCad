// Yetki belirteci doğrulama arayüzü (Ü6.2 hesap servisiyle sözleşme; ayrıntı: server/storage/README.md).
//
// Depo servisi belirteci kendisi ÜRETMEZ; yalnız doğrular. İki yol:
//   1) createEd25519Verifier({keys, issuer, audience}) — plan §2.2'deki biçim: kompakt JWS, alg SABİT "EdDSA" (RFC 8725),
//      başlıkta kid; yük: sub, plan, features[], team {id, role}, dev, iat, nbf?, exp, iss, aud.
//   2) Hesap servisinin kendi doğrulayıcısı: {verify(token) → Promise<claims>} arayüzüne uyan herhangi bir nesne
//      createStorageApp({verifier}) seçeneğine verilir. Dönen nesne normalizeClaims() ile aynı biçimde olmalıdır.
//
// Normalleştirilmiş kimlik: {userId, plan, features: string[], teamId|null, teamRole|null, exp (ms), kid, device|null}
import { createPublicKey, verify as nodeVerify } from 'node:crypto';
import { StorageError, isSubject } from './util.js';

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
export const TOKEN_MAX = 8192;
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

/** Hesap servisinin yük alanlarını depo kimliğine çevirir (eş anlamlı alanlar: feat/features, tid/team) */
export function normalizeClaims(p, kid = null) {
  const team = p.team && typeof p.team === 'object' ? p.team : (p.tid ? { id: p.tid, role: p.trole } : null);
  const features = Array.isArray(p.features) ? p.features : Array.isArray(p.feat) ? p.feat : [];
  const userId = String(p.sub ?? '');
  if (!isSubject(userId)) throw unauthorized('belirteçte geçerli sub yok');
  const teamId = team && isSubject(String(team.id ?? '')) ? String(team.id) : null;
  return Object.freeze({
    userId,
    plan: String(p.plan ?? 'free').toLowerCase().slice(0, 32),
    features: Object.freeze(features.filter((f) => typeof f === 'string').map((f) => f.slice(0, 64)).slice(0, 64)),
    teamId,
    teamRole: teamId ? String(team.role ?? 'member').toLowerCase().slice(0, 16) : null,
    exp: Number(p.exp) * 1000,
    kid,
    device: typeof p.dev === 'string' ? p.dev.slice(0, 128) : null,
  });
}

/**
 * Ed25519 (EdDSA) kompakt JWS doğrulayıcısı.
 *   keys: {kid: ham açık anahtar (base64url/base64) | KeyObject} — anahtar döndürme için birden çok kid
 *   issuer?: beklenen iss · audience?: beklenen aud (dizgi ya da dizi içinde) · now?: () => ms
 */
export function createEd25519Verifier({ keys, issuer = null, audience = 'voltcad-storage', now = () => Date.now() } = {}) {
  const map = new Map();
  for (const [kid, k] of Object.entries(keys || {})) map.set(kid, typeof k === 'string' ? ed25519PublicKey(k) : k);
  if (!map.size) throw new Error('createEd25519Verifier: en az bir açık anahtar gerekli');
  return {
    async verify(token) {
      if (typeof token !== 'string' || !token.length || token.length > TOKEN_MAX) throw unauthorized('belirteç yok');
      const parts = token.split('.');
      if (parts.length !== 3 || parts.some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) throw unauthorized('belirteç biçimi geçersiz');
      const head = parseJson(parts[0]);
      // alg SABİT: "none", HS256 vb. ya da başlıktaki jwk/jku/x5u kesinlikle dikkate alınmaz (RFC 8725 §3.1)
      if (!head || head.alg !== 'EdDSA') throw unauthorized('desteklenmeyen alg');
      if (head.crit !== undefined) throw unauthorized('crit desteklenmiyor');
      const key = map.get(String(head.kid ?? ''));
      if (!key) throw unauthorized('bilinmeyen kid');
      const ok = nodeVerify(null, Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii'), key, Buffer.from(parts[2], 'base64url'));
      if (!ok) throw unauthorized('imza geçersiz');
      const p = parseJson(parts[1]);
      if (!p) throw unauthorized('yük geçersiz');
      const t = Math.floor(now() / 1000);
      if (!Number.isFinite(p.exp) || p.exp + CLOCK_SKEW_S < t) throw unauthorized('belirtecin süresi dolmuş');
      if (p.nbf != null && (!Number.isFinite(p.nbf) || p.nbf - CLOCK_SKEW_S > t)) throw unauthorized('belirteç henüz geçerli değil');
      if (issuer && p.iss !== issuer) throw unauthorized('iss uyuşmuyor');
      if (audience) {
        const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
        if (!aud.includes(audience)) throw unauthorized('aud uyuşmuyor');
      }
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
 * Yetki kararları (plan §2.2): bulut depoya YAZMA ücretli/deneme planlarında ya da 'cloud' özelliğinde açıktır.
 * Abonelik bitse de kullanıcı kendi verisini okuyabilir, indirebilir ve silebilir (veri taşınabilirliği, KVKK md. 11).
 */
export const DEFAULT_WRITE_PLANS = Object.freeze(['trial', 'standard', 'pro', 'electrical', 'team', 'edu']);
export function canWrite(claims, writePlans = DEFAULT_WRITE_PLANS) {
  return writePlans.includes(claims.plan) || claims.features.includes('cloud') || claims.features.includes('cloud.storage');
}
