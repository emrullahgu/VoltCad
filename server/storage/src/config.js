// Ortam değişkenlerinden yapılandırma. Gizli değerler (S3 gizli anahtarı) YALNIZ ortamdan okunur; varsayılanı yoktur
// ve günlüğe yazılmaz. Ayrıntılı liste: server/storage/README.md
//
//   STORAGE_PORT               (8788)          dinlenecek kapı
//   STORAGE_HOST               (127.0.0.1)     dinlenecek adres (üretimde ters vekil arkasında)
//   STORAGE_DATA_DIR           (./data)        geliştirme: üst veri (meta.json) ve yerel nesne deposu
//   STORAGE_BACKEND            (fs)            fs | s3
//   STORAGE_S3_ENDPOINT, STORAGE_S3_REGION, STORAGE_S3_BUCKET, STORAGE_S3_PREFIX
//   STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY, STORAGE_S3_SESSION_TOKEN
//   STORAGE_TOKEN_KEYS         hesap servisinin imza anahtarları, JSON: {"kid": "<Ed25519 açık anahtar, base64url>"} ya da hesap
//                              servisinin /.well-known/jwks.json çıktısı / istemciye sabitlenen [{kid, x}] listesi
//   STORAGE_TOKEN_ISSUER       beklenen iss = hesap servisinin VOLTCAD_ISSUER değeri (zorunlu)
//   STORAGE_TOKEN_AUDIENCE     (voltcad-storage) kabul edilen aud listesi, virgülle
//   STORAGE_SERVICE_TOKEN      gizli, en az 32 karakter: hesap servisinin silme / ekipten çıkarma çağrıları (boşsa uçlar kapalı)
//   STORAGE_CORS_ORIGINS       virgülle ayrılmış web kökenleri (ör. https://app.voltcad.com.tr)
//   STORAGE_HSTS               1: Strict-Transport-Security gönder (TLS sonlandırıcı arkasında)
//   STORAGE_TRUST_PROXY        (0) güvenilen ters vekil sayısı: istemci adresi X-Forwarded-For'un SAĞDAN bu sıradaki girdisidir
//   STORAGE_MAX_BLOB_MB, STORAGE_MAX_VERSIONS, STORAGE_MAX_SHARE_DAYS
//   STORAGE_MAX_INFLIGHT_MB    (512) aynı anda bellekte tutulan yükleme toplamı (en az bir en büyük dosya)
//   STORAGE_TOMBSTONE_DAYS     (90) silinen projenin kimlik kaydının saklanma süresi
import path from 'node:path';
import { DEFAULT_AUDIENCES } from './auth.js';

const int = (v, d) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

/** Anahtar listesi → {kid: x}. JWKS, [{kid, x}] ve {kid: x} biçimleri; özel anahtar (d) içeren girdi reddedilir. */
export function parseTokenKeys(text) {
  let v;
  try { v = JSON.parse(text); } catch { throw new Error('STORAGE_TOKEN_KEYS JSON değil'); }
  const list = Array.isArray(v) ? v : Array.isArray(v?.keys) ? v.keys : null;
  if (!list) { if (!v || typeof v !== 'object') throw new Error('STORAGE_TOKEN_KEYS biçimi tanınmadı'); return v; }
  const out = {};
  for (const k of list) {
    if (!k || typeof k.kid !== 'string' || typeof k.x !== 'string') throw new Error('STORAGE_TOKEN_KEYS: her girdide kid ve x olmalı');
    if (k.d !== undefined) throw new Error('STORAGE_TOKEN_KEYS: özel anahtar (d) depo servisine verilmez');
    if (Object.hasOwn(out, k.kid)) throw new Error(`STORAGE_TOKEN_KEYS: yinelenen kid ${k.kid}`);
    out[k.kid] = k.x;
  }
  return out;
}

export function readConfig(env = process.env) {
  let tokenKeys = {};
  if (env.STORAGE_TOKEN_KEYS) {
    tokenKeys = parseTokenKeys(env.STORAGE_TOKEN_KEYS);
    if (!env.STORAGE_TOKEN_ISSUER) throw new Error('STORAGE_TOKEN_ISSUER gerekli (hesap servisinin VOLTCAD_ISSUER değeri)');
  }
  const backend = (env.STORAGE_BACKEND || 'fs').toLowerCase();
  if (!['fs', 's3'].includes(backend)) throw new Error('STORAGE_BACKEND fs ya da s3 olmalı');
  const serviceToken = env.STORAGE_SERVICE_TOKEN || null;
  if (serviceToken && serviceToken.length < 32) throw new Error('STORAGE_SERVICE_TOKEN en az 32 karakter olmalı');
  const audiences = String(env.STORAGE_TOKEN_AUDIENCE || '').split(',').map((s) => s.trim()).filter(Boolean);
  const dataDir = path.resolve(env.STORAGE_DATA_DIR || './data');
  return {
    port: int(env.STORAGE_PORT, 8788),
    host: env.STORAGE_HOST || '127.0.0.1',
    dataDir,
    backend,
    s3: backend === 's3' ? {
      endpoint: env.STORAGE_S3_ENDPOINT, region: env.STORAGE_S3_REGION || 'us-east-1', bucket: env.STORAGE_S3_BUCKET, prefix: env.STORAGE_S3_PREFIX || '',
      accessKeyId: env.STORAGE_S3_ACCESS_KEY_ID, secretAccessKey: env.STORAGE_S3_SECRET_ACCESS_KEY, sessionToken: env.STORAGE_S3_SESSION_TOKEN || null,
    } : null,
    tokenKeys,
    tokenIssuer: env.STORAGE_TOKEN_ISSUER || null,
    tokenAudience: audiences.length ? audiences : [...DEFAULT_AUDIENCES],
    serviceToken,
    corsOrigins: String(env.STORAGE_CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    hsts: env.STORAGE_HSTS === '1',
    trustProxy: Math.max(0, Math.floor(int(env.STORAGE_TRUST_PROXY, 0))),
    maxInflightBytes: int(env.STORAGE_MAX_INFLIGHT_MB, 512) * 1024 * 1024,
    limits: {
      maxBlobBytes: int(env.STORAGE_MAX_BLOB_MB, 200) * 1024 * 1024,
      maxVersions: int(env.STORAGE_MAX_VERSIONS, 50),
      maxShareDays: int(env.STORAGE_MAX_SHARE_DAYS, 90),
      tombstoneDays: int(env.STORAGE_TOMBSTONE_DAYS, 90),
    },
  };
}

/** Günlüğe yazılabilir özet (gizli değerler maskeli) */
export function describeConfig(c) {
  return { port: c.port, host: c.host, backend: c.backend, dataDir: c.backend === 'fs' ? c.dataDir : undefined,
    s3: c.s3 ? { endpoint: c.s3.endpoint, bucket: c.s3.bucket, region: c.s3.region, accessKeyId: c.s3.accessKeyId ? '***' : null } : undefined,
    tokenKids: Object.keys(c.tokenKeys), tokenIssuer: c.tokenIssuer, tokenAudience: c.tokenAudience, serviceApi: !!c.serviceToken, corsOrigins: c.corsOrigins, limits: c.limits };
}
