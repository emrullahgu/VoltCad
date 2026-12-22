// İmza anahtarları (Ed25519) ve JWS (RFC 7515 compact, RFC 8037 "EdDSA"). Anahtar ortam değişkeninden ya da bir KMS
// sarmalayıcısından gelir; kaynak kodda ya da depoda anahtar YOKTUR.
//
// Anahtar kümesi (rotation):
//   [{kid, status: 'active' | 'retiring' | 'retired', d?, x, sign?}]
//     active    yeni belirteçler bununla imzalanır (tam olarak bir tane)
//     retiring  artık imzalamaz ama JWKS'te yayımlanır: önceki belirteçler süresi dolana kadar doğrulanır
//     retired   yayımlanmaz
//   Döndürme adımları: yeni anahtarı 'retiring' (yayımla) → istemci sürümleri yeni kid'i sabitlesin → yeni 'active',
//   eski 'retiring' → çevrimdışı tolerans + belirteç ömrü geçince eski 'retired'. Ayrıntı: server/README.md.
//
// Ortam değişkeni VOLTCAD_ENT_KEYS: JSON dizi, ör. [{"kid":"ent-2027-01","status":"active","d":"<base64url tohum>","x":"<base64url>"}]
// KMS: createKmsKey({kid, x, status, sign: async (bytes) => Uint8Array(64)}) — özel anahtar süreçte hiç durmaz.
// RFC 8725 (JWT BCP): alg sabittir ("EdDSA"); başlıktaki jku / jwk / x5u / crit kabul edilmez; typ açıkça denetlenir.
import crypto from 'node:crypto';
import { b64u, fromB64u } from './util.js';

const KID_RE = /^[A-Za-z0-9._-]{1,64}$/;

function importPrivate({ d, x }) { return crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d, x }, format: 'jwk' }); }
function importPublic(x) { return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }); }

/** Ortam / yapılandırmadaki bir anahtar girdisi → anahtar nesnesi */
export function loadKey(spec) {
  if (!spec || !KID_RE.test(String(spec.kid || ''))) throw new Error('Anahtar: geçersiz kid');
  const status = ['active', 'retiring', 'retired'].includes(spec.status) ? spec.status : 'retiring';
  if (typeof spec.x !== 'string' || fromB64u(spec.x).length !== 32) throw new Error(`Anahtar ${spec.kid}: x (genel anahtar) 32 bayt olmalı`);
  const pub = importPublic(spec.x);
  let signFn = null;
  if (typeof spec.sign === 'function') signFn = spec.sign;
  else if (typeof spec.d === 'string') {
    const priv = importPrivate(spec);
    // eşleşme denetimi: d ile x aynı anahtar çiftine ait olmalı
    const check = crypto.sign(null, Buffer.from('vc-key-check'), priv);
    if (!crypto.verify(null, Buffer.from('vc-key-check'), pub, check)) throw new Error(`Anahtar ${spec.kid}: d ile x eşleşmiyor`);
    signFn = async (bytes) => new Uint8Array(crypto.sign(null, Buffer.from(bytes), priv));
  }
  if (status === 'active' && !signFn) throw new Error(`Anahtar ${spec.kid}: etkin anahtarın imzalayıcısı yok`);
  return Object.freeze({ kid: spec.kid, status, x: spec.x, pub, sign: signFn });
}
export const createKmsKey = (spec) => loadKey(spec);

/** Yeni anahtar çifti (geliştirme / araç: server/tools/genkey.mjs). Dönüş: {kid, status, d, x} */
export function generateKeySpec(kid, status = 'active') {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const j = privateKey.export({ format: 'jwk' });
  return { kid, status, d: j.d, x: j.x };
}

/** Anahtar kümesi */
export function createKeyset(specs) {
  const keys = (Array.isArray(specs) ? specs : []).map(loadKey);
  const active = keys.filter((k) => k.status === 'active');
  if (active.length !== 1) throw new Error(`Anahtar kümesinde tam bir etkin anahtar olmalı (${active.length} var)`);
  if (new Set(keys.map((k) => k.kid)).size !== keys.length) throw new Error('Anahtar kümesinde yinelenen kid');
  const byKid = new Map(keys.map((k) => [k.kid, k]));
  return {
    active: active[0],
    get: (kid) => byKid.get(kid) || null,
    /** Yayımlanan genel anahtarlar (RFC 7517 JWKS) */
    jwks() { return { keys: keys.filter((k) => k.status !== 'retired').map((k) => ({ kty: 'OKP', crv: 'Ed25519', x: k.x, kid: k.kid, use: 'sig', alg: 'EdDSA' })) }; },
    list: () => keys.map((k) => ({ kid: k.kid, status: k.status })),
  };
}

/** Ortam değişkeninden anahtar kümesi (yoksa null) */
export function keysetFromEnv(env = process.env) {
  const raw = env.VOLTCAD_ENT_KEYS;
  if (!raw) return null;
  let specs;
  try { specs = JSON.parse(raw); } catch { throw new Error('VOLTCAD_ENT_KEYS geçerli JSON değil'); }
  return createKeyset(specs);
}

// ---------------------------------------------------------------- JWS compact
/** İmzala: header'a alg/kid/typ eklenir. Dönüş: "b64(header).b64(payload).b64(sig)" */
export async function signJws(keyset, payload, { typ }) {
  const key = keyset.active;
  const header = { alg: 'EdDSA', typ, kid: key.kid };
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const sig = await key.sign(Buffer.from(input, 'ascii'));
  return `${input}.${b64u(sig)}`;
}

/** Doğrula (sunucu içi: id_token / iptal listesi testleri). Dönüş: {header, payload} ya da null */
export function verifyJws(keyset, token, { typ }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try { header = JSON.parse(fromB64u(parts[0]).toString('utf8')); payload = JSON.parse(fromB64u(parts[1]).toString('utf8')); } catch { return null; }
  if (!header || header.alg !== 'EdDSA' || header.typ !== typ || header.jku || header.jwk || header.x5u || header.crit) return null;
  const key = keyset.get(header.kid);
  if (!key || key.status === 'retired') return null;
  const sig = fromB64u(parts[2]);
  if (sig.length !== 64) return null;
  return crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`, 'ascii'), key.pub, sig) ? { header, payload } : null;
}
