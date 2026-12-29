// Eklenti mağazası güven zinciri (TUF-lite) — saf mantık (DOM ve ağ yok). Ayrıntı: docs/features/eklenti-magazasi.md
// "Güven zinciri" bölümü. Kök anahtarlar ve politika: src/store/root-keys.js.
//
// TUF 1.0.x istemci iş akışının (§5.3 kök güncelleme, §5.4 timestamp, §5.5–5.6 katalog) üç rollü sadeleştirmesi:
//   * root      ("voltcad.store-root/1"): rollerin anahtarlarını ve eşiklerini tanımlar. Yeni kök, ESKİ kökün root eşiğiyle
//               VE kendi root eşiğiyle imzalı olmalı; sürümler ardışıktır (N → N+1). Ara köklerin süresine bakılmaz, yalnız
//               zincirin sonundaki kökün süresi denetlenir (TUF §5.3.10).
//   * timestamp ("voltcad.store-timestamp/1"): kısa ömürlü; geçerli katalogun sürümünü ve özetini (catalogDigest) gösterir.
//               Dondurma (freeze) saldırısını süre, geri sarmayı sürüm denetimi önler.
//   * catalog   ("voltcad.store-catalog/1", src/store/catalog.js): TUF'taki snapshot + targets'ın yerini tutar. catalog
//               rolünün eşiğiyle imzalı olmalı; özeti ve sürümü timestamp ile tutmalı; catalogVersion geri saramaz.
// İptal: katalogdaki revocations.versions ("kimlik@sürüm") ve revocations.keys (yayımcı anahtar kimliği). Görülen iptaller
// birleştirilerek saklanır (mergeRevocations): sonradan iptal listesinden düşen sürüm yeniden güvenilir sayılmaz.
//
// İmza: Ed25519 (RFC 8032). Doğrulayıcılar sırayla denenir (plugin-host checkSignature ile aynı düzen): önce WebCrypto
// Ed25519, desteklenmiyorsa @noble/ed25519 (RFC 8032 katı kip, zip215:false). Masaüstü ana süreci Node crypto
// doğrulayıcısını nodeVerifier(crypto) ile verir. Hiçbir doğrulayıcı çalışmazsa imza SAYILMAZ (eşik tutmaz, E_UNVERIFIABLE).
import { canonicalJson, sha256Hex, base64ToBytes, bytesToBase64, utf8, webcryptoVerify } from '../plugin-host.js';
import { parseCatalogJson, checkIJson, parseRfc3339, catalogKeyId, catalogDigest, catalogSigningMessage, validateCatalog, versionKey } from './catalog.js';
import { t } from '../i18n.js';

export const ROOT_SCHEMA = 'voltcad.store-root/1';
export const TIMESTAMP_SCHEMA = 'voltcad.store-timestamp/1';
/** İmza iletisi alan ayırıcı önekleri (katalogunki catalog.js'te: "VOLTCAD-CATALOG-v1\n") */
export const ROOT_SIGNING_PREFIX = 'VOLTCAD-ROOT-v1\n';
export const TIMESTAMP_SIGNING_PREFIX = 'VOLTCAD-TIMESTAMP-v1\n';
/** Roller (hepsi zorunlu) */
export const ROLES = Object.freeze(['root', 'catalog', 'timestamp']);
export const TRUST_LIMITS = Object.freeze({ keys: 32, keyidsPerRole: 16, signatures: 16, rootChain: 64, nameLength: 64 });
export const TRUST_FIELDS = Object.freeze({
  root: Object.freeze(['schema', 'version', 'expires', 'keys', 'roles', 'signatures']),
  key: Object.freeze(['keyid', 'publicKey', 'name']),
  role: Object.freeze(['keyids', 'threshold']),
  timestamp: Object.freeze(['schema', 'version', 'expires', 'catalog', 'signatures']),
  timestampCatalog: Object.freeze(['catalogVersion', 'digest']),
  signature: Object.freeze(['keyid', 'sig']),
});

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const HEX64_RE = /^[0-9a-f]{64}$/;
const PUBKEY_B64_RE = /^[A-Za-z0-9+/]{43}=$/;
const SIG_B64_RE = /^[A-Za-z0-9+/]{86}==$/;
const BAD_TEXT_RE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;
const posInt = (v) => Number.isSafeInteger(v) && v >= 1;

// Küçük mertebeli (small-order) Ed25519 noktaları: y ∈ {0, 1, p−1, ±y₈} (mod p). Mertebe 1/2/4/8 olan 8 noktanın hepsi bu
// y değerlerinden birini taşır (x işaret biti ayrı); y ≥ p kanonik olmayan kodlamalar da mod p ile yakalanır. Bu anahtarlar
// WebCrypto / OpenSSL'de "R = özdeş, S = 0" ile her iletiye geçerli imza verebilir, noble katı kipte reddeder: doğrulayıcılar
// arasında farklı karar olmaması için kökte hiç kabul edilmez (RFC 8032 §5.1.7 kodlaması; liste libsodium ile aynı küme).
const ED_P = (1n << 255n) - 19n;
const ED_Y8 = 0x05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826n; // mertebe-8 noktalarının y'si (diğeri p − y₈)
const SMALL_ORDER_Y = new Set([0n, 1n, ED_P - 1n, ED_Y8, ED_P - ED_Y8]);
/** 32 baytlık Ed25519 genel anahtarı küçük mertebeli bir noktayı mı kodluyor (kanonik olmayan y ≥ p dahil) */
export function isSmallOrderKey(raw) {
  if (!(raw instanceof Uint8Array) || raw.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? raw[i] & 0x7f : raw[i]);
  return SMALL_ORDER_Y.has(y % ED_P);
}
function issue(code, path, message) { return Object.freeze({ code, path, message }); }

// ---------------------------------------------------------------- doğrulayıcılar

/** @noble/ed25519 yedeği (WebCrypto Ed25519 yoksa). RFC 8032 katı kip: zip215:false. Modül gerektiğinde yüklenir. */
let noblePromise = null;
export async function nobleVerify(message, signature, publicKey) {
  noblePromise ||= import('@noble/ed25519');
  let ed;
  try { ed = await noblePromise; } catch (err) { noblePromise = null; throw Object.assign(new Error(t('Ed25519 imza doğrulama modülü yüklenemedi')), { unsupported: true, cause: err }); }
  try { return await ed.verifyAsync(signature, message, publicKey, { zip215: false }); }
  catch (err) {
    // SHA-512 için crypto.subtle gerekir; yoksa bu doğrulayıcı da kullanılamaz
    if (/crypto\.subtle/.test(err?.message || '')) throw Object.assign(new Error(t('Ed25519 imza doğrulaması için SHA-512 yok')), { unsupported: true });
    return false; // bozuk nokta / biçim: imza geçersiz
  }
}

/**
 * Node crypto doğrulayıcısı (Electron ana süreci, araçlar, testler). Modül dışarıdan verilir; bu dosya node:crypto'yu içe
 * aktarmaz (tarayıcı derlemesine girmesin). Kullanım: nodeVerifier(require('node:crypto')).
 */
export function nodeVerifier(nodeCrypto) {
  return async (message, signature, publicKey) => {
    const x = bytesToBase64(publicKey).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const key = nodeCrypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
    return nodeCrypto.verify(null, message, key, signature);
  };
}

/** Varsayılan sıra: WebCrypto, sonra noble yedeği */
export const DEFAULT_VERIFIERS = Object.freeze([webcryptoVerify, nobleVerify]);

/** Tek imza: true | false | null (hiçbir doğrulayıcı çalışmadı) */
export async function verifyEd25519(message, signature, publicKey, verifiers = DEFAULT_VERIFIERS) {
  for (const v of verifiers || []) {
    if (typeof v !== 'function') continue;
    try { return !!(await v(message, signature, publicKey)); } catch { /* sıradaki doğrulayıcı */ }
  }
  return null;
}

/**
 * Eşik denetimi (TUF §5.3.4 / §5.4.2): rolde listelenen FARKLI anahtarlardan geçerli imza sayısı ≥ eşik.
 * Rolde olmayan anahtarın imzası ve aynı anahtarın ikinci imzası sayılmaz.
 *   message: dizgi | Uint8Array; signatures: [{keyid, sig}]; role: {keyids, threshold}; keys: Map<keyid, Uint8Array(32)>
 * Dönüş: { ok, count, threshold, valid: [keyid], invalid: [keyid], unverifiable: [keyid] }
 */
export async function checkThreshold(message, signatures, role, keys, verifiers = DEFAULT_VERIFIERS) {
  const msg = typeof message === 'string' ? utf8(message) : message;
  const roleIds = new Set(role?.keyids || []);
  const threshold = posInt(role?.threshold) ? role.threshold : Infinity;
  const seen = new Set(), valid = [], invalid = [], unverifiable = [];
  for (const s of Array.isArray(signatures) ? signatures : []) {
    if (!isObj(s) || typeof s.keyid !== 'string' || !roleIds.has(s.keyid) || seen.has(s.keyid)) continue;
    seen.add(s.keyid);
    const key = keys.get(s.keyid);
    let sig = null;
    try { sig = typeof s.sig === 'string' && SIG_B64_RE.test(s.sig) ? base64ToBytes(s.sig) : null; } catch { sig = null; }
    if (!key || !sig || sig.length !== 64) { invalid.push(s.keyid); continue; }
    const r = await verifyEd25519(msg, sig, key, verifiers);
    if (r === true) valid.push(s.keyid);
    else if (r === null) unverifiable.push(s.keyid);
    else invalid.push(s.keyid);
  }
  return { ok: valid.length >= threshold, count: valid.length, threshold, valid, invalid, unverifiable };
}

// ---------------------------------------------------------------- imza iletileri

const unsigned = (o) => { const c = { ...o }; delete c.signatures; return c; };
export function rootSigningMessage(root) {
  if (!isObj(root)) throw new TypeError(t('Kök üst verisi bir JSON nesnesi olmalı'));
  return ROOT_SIGNING_PREFIX + canonicalJson(unsigned(root));
}
export function timestampSigningMessage(ts) {
  if (!isObj(ts)) throw new TypeError(t('Zaman damgası bir JSON nesnesi olmalı'));
  return TIMESTAMP_SIGNING_PREFIX + canonicalJson(unsigned(ts));
}
/** Kökün parmak izi (imza iletisinin SHA-256'sı; kullanıcıya gösterim ve sabitleme için) */
export const rootDigest = (root) => sha256Hex(rootSigningMessage(root));

// ---------------------------------------------------------------- yapı denetimi

function makeChecker() {
  const errors = [], warnings = [];
  const E = (code, path, message) => errors.push(issue(code, path, message));
  const W = (code, path, message) => warnings.push(issue(code, path, message));
  const unknown = (obj, allowed, path) => { for (const k of Object.keys(obj)) if (!allowed.includes(k)) W('W_UNKNOWN', `${path}.${k}`, t('Bilinmeyen alan yok sayıldı: {field}', { field: k })); };
  const date = (v, path) => { if (parseRfc3339(v) === null) { E('E_DATE', path, t('{path}: RFC 3339 tarih-saat olmalı (ör. 2026-12-14T10:00:00Z)', { path })); return false; } return true; };
  const signatures = (v, path) => {
    if (v === undefined) { E('E_REQUIRED', path, t('"{field}" zorunlu', { field: 'signatures' })); return; }
    if (!Array.isArray(v)) { E('E_TYPE', path, t('{path}: dizi olmalı', { path })); return; }
    if (v.length > TRUST_LIMITS.signatures) { E('E_LIMIT', path, t('{path}: en çok {max} öğe', { path, max: TRUST_LIMITS.signatures })); return; }
    const seen = new Set();
    v.forEach((s, i) => {
      const p = `${path}[${i}]`;
      if (!isObj(s)) { E('E_TYPE', p, t('{path}: nesne olmalı', { path: p })); return; }
      unknown(s, TRUST_FIELDS.signature, p);
      if (typeof s.keyid !== 'string' || !HEX64_RE.test(s.keyid)) E('E_KEY', `${p}.keyid`, t('Anahtar kimliği 64 haneli küçük harf onaltılık olmalı'));
      else if (seen.has(s.keyid)) E('E_DUP', `${p}.keyid`, t('Aynı anahtarla iki imza'));
      else seen.add(s.keyid);
      let ok = false;
      try { ok = typeof s.sig === 'string' && SIG_B64_RE.test(s.sig) && bytesToBase64(base64ToBytes(s.sig)) === s.sig; } catch { ok = false; }
      if (!ok) E('E_FORMAT', `${p}.sig`, t('İmza kanonik base64 (dolgulu) ve 64 bayt (Ed25519) olmalı'));
    });
  };
  return { errors, warnings, E, W, unknown, date, signatures };
}

/**
 * Kök üst verisi yapı denetimi (imza denetimi YOK). Dönüş: { ok, errors, warnings, keys: Map<keyid, Uint8Array> | null }
 * Kurallar: schema sabit; version ≥ 1 tam sayı; expires RFC 3339; keys 1–32, keyid = SHA-256(ham anahtar), tekil;
 * roles.root / catalog / timestamp zorunlu, her rolde 1–16 tekil ve tanımlı keyid, 1 ≤ threshold ≤ keyid sayısı.
 */
export function validateRoot(root) {
  const c = makeChecker();
  const { E } = c;
  if (!isObj(root)) return { ok: false, errors: [issue('E_TYPE', '$', t('Kök üst verisi bir JSON nesnesi olmalı'))], warnings: [], keys: null };
  for (const x of checkIJson(root)) c.errors.push(x);
  if (c.errors.length) return { ok: false, errors: c.errors, warnings: c.warnings, keys: null };
  c.unknown(root, TRUST_FIELDS.root, '$');
  if (root.schema !== ROOT_SCHEMA) E('E_SCHEMA', '$.schema', t('Desteklenmeyen kök biçimi: {schema} (beklenen {want})', { schema: String(root.schema), want: ROOT_SCHEMA }));
  if (!posInt(root.version)) E('E_TYPE', '$.version', t('{path}: 1 ya da daha büyük tam sayı olmalı', { path: '$.version' }));
  c.date(root.expires, '$.expires');
  const keys = new Map();
  if (!Array.isArray(root.keys) || root.keys.length < 1 || root.keys.length > TRUST_LIMITS.keys) E('E_LIMIT', '$.keys', t('{path}: 1–{max} anahtar olmalı', { path: '$.keys', max: TRUST_LIMITS.keys }));
  else root.keys.forEach((k, i) => {
    const p = `$.keys[${i}]`;
    if (!isObj(k)) { E('E_TYPE', p, t('{path}: nesne olmalı', { path: p })); return; }
    c.unknown(k, TRUST_FIELDS.key, p);
    let raw = null;
    try { raw = typeof k.publicKey === 'string' && PUBKEY_B64_RE.test(k.publicKey) && bytesToBase64(base64ToBytes(k.publicKey)) === k.publicKey ? base64ToBytes(k.publicKey) : null; } catch { raw = null; }
    if (!raw || raw.length !== 32) { E('E_KEY', `${p}.publicKey`, t('Genel anahtar kanonik base64 (dolgulu) ve 32 bayt (Ed25519) olmalı')); return; }
    if (isSmallOrderKey(raw)) { E('E_KEY', `${p}.publicKey`, t('Genel anahtar küçük mertebeli (zayıf) bir Ed25519 noktası; kabul edilmez')); return; }
    if (typeof k.keyid !== 'string' || k.keyid !== catalogKeyId(k.publicKey)) { E('E_KEY', `${p}.keyid`, t('Anahtar kimliği, genel anahtarın SHA-256 özeti olmalı')); return; }
    if (keys.has(k.keyid)) { E('E_DUP', `${p}.keyid`, t('Aynı anahtar iki kez listelenmiş')); return; }
    if (k.name !== undefined && (typeof k.name !== 'string' || !k.name.trim() || k.name.length > TRUST_LIMITS.nameLength || BAD_TEXT_RE.test(k.name) || k.name !== k.name.trim())) E('E_TEXT', `${p}.name`, t('{path}: 1–{max} karakter olmalı', { path: `${p}.name`, max: TRUST_LIMITS.nameLength }));
    keys.set(k.keyid, raw);
  });
  if (!isObj(root.roles)) E('E_REQUIRED', '$.roles', t('"{field}" zorunlu', { field: 'roles' }));
  else {
    c.unknown(root.roles, ROLES, '$.roles');
    for (const name of ROLES) {
      const p = `$.roles.${name}`, r = root.roles[name];
      if (!isObj(r)) { E('E_REQUIRED', p, t('"{field}" rolü zorunlu', { field: name })); continue; }
      c.unknown(r, TRUST_FIELDS.role, p);
      const ids = r.keyids;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > TRUST_LIMITS.keyidsPerRole) { E('E_LIMIT', `${p}.keyids`, t('{path}: 1–{max} anahtar olmalı', { path: `${p}.keyids`, max: TRUST_LIMITS.keyidsPerRole })); continue; }
      if (new Set(ids).size !== ids.length) E('E_DUP', `${p}.keyids`, t('Rolde aynı anahtar iki kez listelenmiş'));
      ids.forEach((id, i) => { if (typeof id !== 'string' || !keys.has(id)) E('E_KEY', `${p}.keyids[${i}]`, t('Rol anahtarı "keys" listesinde tanımlı değil')); });
      if (!posInt(r.threshold) || r.threshold > ids.length) E('E_THRESHOLD', `${p}.threshold`, t('Eşik 1 ile rol anahtarı sayısı ({n}) arasında tam sayı olmalı', { n: ids.length }));
    }
  }
  c.signatures(root.signatures, '$.signatures');
  const ok = c.errors.length === 0;
  return { ok, errors: c.errors, warnings: c.warnings, keys: ok ? keys : null };
}

/** Timestamp yapı denetimi (imza denetimi YOK). Dönüş: { ok, errors, warnings } */
export function validateTimestamp(ts) {
  const c = makeChecker();
  const { E } = c;
  if (!isObj(ts)) return { ok: false, errors: [issue('E_TYPE', '$', t('Zaman damgası bir JSON nesnesi olmalı'))], warnings: [] };
  for (const x of checkIJson(ts)) c.errors.push(x);
  if (c.errors.length) return { ok: false, errors: c.errors, warnings: c.warnings };
  c.unknown(ts, TRUST_FIELDS.timestamp, '$');
  if (ts.schema !== TIMESTAMP_SCHEMA) E('E_SCHEMA', '$.schema', t('Desteklenmeyen zaman damgası biçimi: {schema} (beklenen {want})', { schema: String(ts.schema), want: TIMESTAMP_SCHEMA }));
  if (!posInt(ts.version)) E('E_TYPE', '$.version', t('{path}: 1 ya da daha büyük tam sayı olmalı', { path: '$.version' }));
  c.date(ts.expires, '$.expires');
  if (!isObj(ts.catalog)) E('E_REQUIRED', '$.catalog', t('"{field}" zorunlu', { field: 'catalog' }));
  else {
    c.unknown(ts.catalog, TRUST_FIELDS.timestampCatalog, '$.catalog');
    if (!posInt(ts.catalog.catalogVersion)) E('E_TYPE', '$.catalog.catalogVersion', t('{path}: 1 ya da daha büyük tam sayı olmalı', { path: '$.catalog.catalogVersion' }));
    if (typeof ts.catalog.digest !== 'string' || !HEX64_RE.test(ts.catalog.digest)) E('E_HASH', '$.catalog.digest', t('Katalog özeti 64 haneli küçük harf onaltılık olmalı'));
  }
  c.signatures(ts.signatures, '$.signatures');
  return { ok: c.errors.length === 0, errors: c.errors, warnings: c.warnings };
}

/** Metin / bayt / nesne → nesne (katı I-JSON okuma). Dönüş: { ok, value, errors } */
export function readTrustJson(input) {
  if (isObj(input)) return { ok: true, value: input, errors: [] };
  if (typeof input === 'string' || input instanceof Uint8Array || input instanceof ArrayBuffer) return parseCatalogJson(input);
  return { ok: false, value: undefined, errors: [issue('E_TYPE', '$', t('Üst veri metin, bayt ya da JSON nesnesi olmalı'))] };
}

// ---------------------------------------------------------------- süre

/** RFC 3339 süresi geçti mi (now ≥ expires). Okunamayan tarih süresi geçmiş sayılır. */
export function isExpired(expires, now = Date.now()) {
  const ms = parseRfc3339(expires);
  return ms === null || now >= ms;
}

// ---------------------------------------------------------------- kök döndürme (TUF §5.3)

const thresholdError = (code, path, label, r) => issue(code, path, t('{label}: {count}/{threshold} geçerli imza (eşik tutmuyor)', { label, count: r.count, threshold: r.threshold }));
const unverifiableError = (path) => issue('E_UNVERIFIABLE', path, t('Bu ortamda Ed25519 imzası doğrulanamadı; güven zinciri kurulamıyor'));

/**
 * İlk (sabitlenmiş ya da kullanıcının içe aktardığı) kök kendi root eşiğiyle imzalı mı ve süresi geçmemiş mi.
 * Dönüş: { ok, errors, warnings, root }
 */
export async function verifyInitialRoot(rootInput, { now = Date.now(), verifiers = DEFAULT_VERIFIERS, checkExpiry = true } = {}) {
  const rd = readTrustJson(rootInput);
  if (!rd.ok) return { ok: false, errors: rd.errors, warnings: [], root: null };
  const v = validateRoot(rd.value);
  if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings, root: null };
  const errors = [];
  const r = await checkThreshold(rootSigningMessage(rd.value), rd.value.signatures, rd.value.roles.root, v.keys, verifiers);
  if (!r.ok) errors.push(r.unverifiable.length && !r.count ? unverifiableError('$.signatures') : thresholdError('E_THRESHOLD', '$.signatures', t('Kök kendi anahtarlarıyla'), r));
  if (checkExpiry && isExpired(rd.value.expires, now)) errors.push(issue('E_EXPIRED', '$.expires', t('Kök üst verisinin süresi geçmiş ({expires})', { expires: rd.value.expires })));
  return { ok: errors.length === 0, errors, warnings: v.warnings, root: errors.length ? null : rd.value };
}

/**
 * Tek adım kök güncellemesi: güvenilen N → aday N+1 (TUF §5.3.4–5.3.6).
 *   aday, ESKİ kökün root rolü eşiğiyle VE kendi root rolü eşiğiyle imzalı olmalı; sürüm tam olarak N+1 olmalı.
 * Süre burada denetlenmez (ara kökler; §5.3.10'a göre yalnız zincirin sonu). Dönüş: { ok, errors, root }
 */
export async function updateRoot(trustedRoot, nextInput, { verifiers = DEFAULT_VERIFIERS } = {}) {
  const tv = validateRoot(trustedRoot);
  if (!tv.ok) return { ok: false, errors: tv.errors, root: null };
  const rd = readTrustJson(nextInput);
  if (!rd.ok) return { ok: false, errors: rd.errors, root: null };
  const next = rd.value, nv = validateRoot(next);
  if (!nv.ok) return { ok: false, errors: nv.errors, root: null };
  const errors = [];
  if (next.version <= trustedRoot.version) errors.push(issue('E_ROLLBACK', '$.version', t('Kök sürümü daha eski ya da aynı olamaz (güvenilen {have}, gelen {got})', { have: trustedRoot.version, got: next.version })));
  else if (next.version !== trustedRoot.version + 1) errors.push(issue('E_ROOT_VERSION', '$.version', t('Kök sürümleri ardışık olmalı (güvenilen {have}, gelen {got}; beklenen {want})', { have: trustedRoot.version, got: next.version, want: trustedRoot.version + 1 })));
  if (errors.length) return { ok: false, errors, root: null };
  const msg = utf8(rootSigningMessage(next));
  const byOld = await checkThreshold(msg, next.signatures, trustedRoot.roles.root, tv.keys, verifiers);
  const byNew = await checkThreshold(msg, next.signatures, next.roles.root, nv.keys, verifiers);
  if (!byOld.ok) errors.push(byOld.unverifiable.length && !byOld.count ? unverifiableError('$.signatures') : thresholdError('E_THRESHOLD', '$.signatures', t('Yeni kök, önceki kökün anahtarlarıyla'), byOld));
  if (!byNew.ok) errors.push(byNew.unverifiable.length && !byNew.count ? unverifiableError('$.signatures') : thresholdError('E_THRESHOLD', '$.signatures', t('Yeni kök, kendi anahtarlarıyla'), byNew));
  return { ok: errors.length === 0, errors, root: errors.length ? null : next };
}

const roleSig = (root, name) => { const r = root.roles[name]; return JSON.stringify([[...r.keyids].sort(), r.threshold]); };

/**
 * Kök zinciri: güvenilen kökten başlayıp adayları SIRAYLA uygular, sonra son kökün süresini denetler (TUF §5.3).
 *   chain: [kök N+1, kök N+2, …] (metin, bayt ya da nesne). Boş zincir: yalnız güvenilen kökün süresi denetlenir.
 * Dönüş: { ok, errors, root (son güvenilen kök; hata olsa da o ana dek geçenler), steps, rotated: {catalog, timestamp} }
 *   rotated.X: X rolünün anahtarları/eşiği değişti → istemci o rolün geri sarma durumunu sıfırlamalı (TUF §5.3.11,
 *   hızlı ileri sarma saldırısından kurtulma).
 */
export async function updateRootChain(trustedRoot, chain = [], { now = Date.now(), verifiers = DEFAULT_VERIFIERS } = {}) {
  const errors = [];
  if (!isObj(trustedRoot) || !validateRoot(trustedRoot).ok) return { ok: false, errors: [issue('E_NO_ROOT', '$', t('Güvenilen kök yok ya da geçersiz'))], root: null, steps: 0, rotated: { catalog: false, timestamp: false } };
  const list = Array.isArray(chain) ? chain : [];
  if (list.length > TRUST_LIMITS.rootChain) return { ok: false, errors: [issue('E_LIMIT', '$', t('Kök zinciri çok uzun (en çok {max})', { max: TRUST_LIMITS.rootChain }))], root: trustedRoot, steps: 0, rotated: { catalog: false, timestamp: false } };
  let root = trustedRoot, steps = 0;
  for (let i = 0; i < list.length; i++) {
    const r = await updateRoot(root, list[i], { verifiers });
    if (!r.ok) { for (const e of r.errors) errors.push(issue(e.code, `chain[${i}]${e.path.slice(1)}`, e.message)); break; }
    root = r.root;
    steps++;
  }
  if (!errors.length && isExpired(root.expires, now)) errors.push(issue('E_EXPIRED', '$.expires', t('Kök üst verisinin süresi geçmiş ({expires})', { expires: root.expires })));
  const rotated = { catalog: roleSig(root, 'catalog') !== roleSig(trustedRoot, 'catalog'), timestamp: roleSig(root, 'timestamp') !== roleSig(trustedRoot, 'timestamp') };
  return { ok: errors.length === 0, errors, root, steps, rotated };
}

// ---------------------------------------------------------------- timestamp (TUF §5.4)

/**
 * Timestamp doğrulaması. state: { timestampVersion?, catalogVersion? } (önceki güvenilen değerler).
 * Sıra TUF ile aynı: imza eşiği (§5.4.2), geri sarma (§5.4.3), süre (§5.4.4). Dönüş: { ok, errors, warnings, timestamp }
 */
export async function verifyTimestamp(tsInput, { root, state = {}, now = Date.now(), verifiers = DEFAULT_VERIFIERS } = {}) {
  const rd = readTrustJson(tsInput);
  if (!rd.ok) return { ok: false, errors: rd.errors, warnings: [], timestamp: null };
  const ts = rd.value, v = validateTimestamp(ts);
  if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings, timestamp: null };
  const rv = validateRoot(root);
  if (!rv.ok) return { ok: false, errors: [issue('E_NO_ROOT', '$', t('Güvenilen kök yok ya da geçersiz'))], warnings: v.warnings, timestamp: null };
  const errors = [];
  const r = await checkThreshold(timestampSigningMessage(ts), ts.signatures, root.roles.timestamp, rv.keys, verifiers);
  if (!r.ok) {
    errors.push(r.unverifiable.length && !r.count ? unverifiableError('$.signatures') : thresholdError('E_THRESHOLD', '$.signatures', t('Zaman damgası'), r));
    return { ok: false, errors, warnings: v.warnings, timestamp: null };
  }
  if (posInt(state.timestampVersion) && ts.version < state.timestampVersion) errors.push(issue('E_ROLLBACK', '$.version', t('Zaman damgası sürümü geri sarıyor (güvenilen {have}, gelen {got})', { have: state.timestampVersion, got: ts.version })));
  if (posInt(state.catalogVersion) && ts.catalog.catalogVersion < state.catalogVersion) errors.push(issue('E_ROLLBACK', '$.catalog.catalogVersion', t('Katalog sürümü geri sarıyor (güvenilen {have}, gelen {got})', { have: state.catalogVersion, got: ts.catalog.catalogVersion })));
  if (isExpired(ts.expires, now)) errors.push(issue('E_EXPIRED', '$.expires', t('Zaman damgası süresi geçmiş ({expires})', { expires: ts.expires })));
  return { ok: errors.length === 0, errors, warnings: v.warnings, timestamp: errors.length ? null : ts };
}

// ---------------------------------------------------------------- katalog (TUF §5.5–5.6)

/**
 * Katalog doğrulaması. timestamp: doğrulanmış timestamp nesnesi (verifyTimestamp sonucu) — verilmezse yalnız
 * requireTimestamp:false iken kabul edilir (ör. çevrimdışı paket; varsayılan true).
 * state: { catalogVersion?, catalogDigest? }. Denetimler: yapı (validateCatalog, imza zorunlu), timestamp özeti ve sürümü
 * (§5.5.2, §5.5.5), catalog rolü eşiği (§5.5.3), geri sarma ve aynı sürümde farklı içerik (çatal), süre (§5.5.6).
 * Dönüş: { ok, errors, warnings, catalog, index, digest }
 */
export async function verifyCatalog(catalogInput, { root, timestamp = null, requireTimestamp = true, state = {}, now = Date.now(), verifiers = DEFAULT_VERIFIERS } = {}) {
  const fail = (errors, warnings = []) => ({ ok: false, errors, warnings, catalog: null, index: null, digest: null });
  const rd = readTrustJson(catalogInput);
  if (!rd.ok) return fail(rd.errors);
  const cat = rd.value;
  const vc = validateCatalog(cat, { requireSignatures: true });
  if (!vc.ok) return fail(vc.errors, vc.warnings);
  const rv = validateRoot(root);
  if (!rv.ok) return fail([issue('E_NO_ROOT', '$', t('Güvenilen kök yok ya da geçersiz'))], vc.warnings);
  const errors = [];
  const digest = catalogDigest(cat);
  if (timestamp) {
    if (digest !== timestamp.catalog?.digest) errors.push(issue('E_DIGEST', '$', t('Katalog özeti zaman damgası ile eşleşmiyor (eski ya da değiştirilmiş katalog)')));
    if (cat.catalogVersion !== timestamp.catalog?.catalogVersion) errors.push(issue('E_VERSION_MISMATCH', '$.catalogVersion', t('Katalog sürümü ({got}) zaman damgasındaki sürümden ({want}) farklı', { got: cat.catalogVersion, want: timestamp.catalog?.catalogVersion })));
  } else if (requireTimestamp) errors.push(issue('E_REQUIRED', 'timestamp', t('Katalog, imzalı zaman damgası olmadan kabul edilmez')));
  if (errors.length) return fail(errors, vc.warnings);
  const r = await checkThreshold(catalogSigningMessage(cat), cat.signatures, root.roles.catalog, rv.keys, verifiers);
  if (!r.ok) return fail([r.unverifiable.length && !r.count ? unverifiableError('$.signatures') : thresholdError('E_THRESHOLD', '$.signatures', t('Katalog'), r)], vc.warnings);
  if (posInt(state.catalogVersion)) {
    if (cat.catalogVersion < state.catalogVersion) errors.push(issue('E_ROLLBACK', '$.catalogVersion', t('Katalog sürümü geri sarıyor (güvenilen {have}, gelen {got})', { have: state.catalogVersion, got: cat.catalogVersion })));
    else if (cat.catalogVersion === state.catalogVersion && state.catalogDigest && state.catalogDigest !== digest) errors.push(issue('E_FORK', '$.catalogVersion', t('Aynı katalog sürümü ({version}) farklı içerikle yayımlanmış', { version: cat.catalogVersion })));
  }
  if (isExpired(cat.expires, now)) errors.push(issue('E_EXPIRED', '$.expires', t('Kataloğun süresi geçmiş ({expires})', { expires: cat.expires })));
  if (errors.length) return fail(errors, vc.warnings);
  return { ok: true, errors, warnings: vc.warnings, catalog: cat, index: vc.index, digest };
}

// ---------------------------------------------------------------- uçtan uca

/** catalog ve timestamp rollerinin anahtar/eşik parmak izi (state.roleKeys; döndürme tespiti için) */
export const roleFingerprint = (root) => ({ catalog: roleSig(root, 'catalog'), timestamp: roleSig(root, 'timestamp') });

/**
 * İstemci iş akışı (TUF §5 sırası): kök zinciri → timestamp → katalog. Ağ YOK: baytları çağıran getirir (store-client,
 * egress-gate üzerinden).
 *   trustedRoot: kalıcı güvenilen kök (ilk kurulumda root-keys.js'teki sabitlenmiş kök)
 *   state: { rootVersion?, roleKeys?, timestampVersion?, catalogVersion?, catalogDigest?, revocations? }
 * Dönüş: { ok, errors, warnings, root, catalog, index, state, rotated }
 * Kalıcılık: dönen root ve state BİRLİKTE, tek atomik yazımla saklanmalı (biri olmadan öteki saklanmaz). Hata olsa da
 * (root boş değilse) dönen state, kök zincirinde geçen adımları ve anahtar döndürme sıfırlamasını (TUF §5.3.11) içerir;
 * timestamp/katalog ilerlemesi ve yeni iptaller yalnız ok iken yazılır. root null ise state girdiyle aynıdır.
 * Döndürme, state.roleKeys'teki parmak iziyle (yoksa trustedRoot ile) karşılaştırılır: kök kaydedilip durum eski kalsa
 * bile sonraki çalıştırma döndürmeyi yine görür.
 */
export async function verifyRepository({ trustedRoot, rootChain = [], timestamp, catalog, state = {}, now = Date.now(), verifiers = DEFAULT_VERIFIERS } = {}) {
  const noRot = { catalog: false, timestamp: false };
  const rc = await updateRootChain(trustedRoot, rootChain, { now, verifiers });
  if (!rc.root) return { ok: false, errors: rc.errors, warnings: [], root: null, catalog: null, index: null, state, rotated: noRot };
  // timestamp ya da katalog anahtarları döndürüldüyse ikisinin de geri sarma durumu silinir (TUF §5.3.11: "timestamp
  // and/or snapshot keys rotated → delete trusted timestamp and snapshot"). Görülen iptaller SİLİNMEZ (yalnız büyür).
  const prev = isObj(state.roleKeys) && typeof state.roleKeys.catalog === 'string' && typeof state.roleKeys.timestamp === 'string' ? state.roleKeys : roleFingerprint(trustedRoot);
  const cur = roleFingerprint(rc.root);
  const rotated = { catalog: cur.catalog !== prev.catalog, timestamp: cur.timestamp !== prev.timestamp };
  const base = { ...state, rootVersion: rc.root.version, roleKeys: cur };
  if (rotated.timestamp || rotated.catalog) { delete base.timestampVersion; delete base.catalogVersion; delete base.catalogDigest; }
  const out = (o) => ({ ok: false, errors: [], warnings: [], root: rc.root, catalog: null, index: null, state: base, rotated, ...o });
  if (!rc.ok) return out({ errors: rc.errors });
  const ts = await verifyTimestamp(timestamp, { root: rc.root, state: base, now, verifiers });
  if (!ts.ok) return out({ errors: ts.errors.map((e) => issue(e.code, `timestamp${e.path.slice(1)}`, e.message)), warnings: ts.warnings });
  const cv = await verifyCatalog(catalog, { root: rc.root, timestamp: ts.timestamp, state: base, now, verifiers });
  if (!cv.ok) return out({ errors: cv.errors.map((e) => issue(e.code, e.path === 'timestamp' ? e.path : `catalog${e.path.slice(1)}`, e.message)), warnings: [...ts.warnings, ...cv.warnings] });
  const newState = {
    ...base,
    timestampVersion: ts.timestamp.version,
    catalogVersion: cv.catalog.catalogVersion,
    catalogDigest: cv.digest,
    revocations: mergeRevocations(state.revocations, cv.index),
  };
  return { ok: true, errors: [], warnings: [...ts.warnings, ...cv.warnings], root: rc.root, catalog: cv.catalog, index: cv.index, state: newState, rotated };
}

// ---------------------------------------------------------------- iptal

/**
 * Önceden görülen iptallerle yeni katalogun iptallerini birleştirir (yalnız büyür). Dönüş: { versions: [], keys: [] } (sıralı)
 *   prev: { versions?, keys? } | undefined; index: validateCatalog index'i (revokedVersions, revokedKeys) | null
 */
export function mergeRevocations(prev, index) {
  const v = new Set(Array.isArray(prev?.versions) ? prev.versions.filter((x) => typeof x === 'string') : []);
  const k = new Set(Array.isArray(prev?.keys) ? prev.keys.filter((x) => typeof x === 'string' && HEX64_RE.test(x)) : []);
  for (const x of index?.revokedVersions || []) v.add(x);
  for (const x of index?.revokedKeys || []) k.add(x);
  return { versions: [...v].sort(), keys: [...k].sort() };
}

/**
 * Kurulu ya da kurulacak bir eklenti sürümü iptal edilmiş mi.
 *   revocations: { versions, keys } (mergeRevocations) ya da katalog index'i (revokedVersions/revokedKeys kümeleri)
 *   id, version: eklenti kimliği ve sürümü; signerKeyId | signerPublicKey: paketi imzalayan anahtar
 * Dönüş: null (iptal yok) | { kind: 'version' | 'key', key, reason } — decideLoad'un "revoked" girdisi
 */
export function revocationStatus(revocations, { id, version, signerKeyId = null, signerPublicKey = null } = {}) {
  const versions = revocations?.revokedVersions || new Set(revocations?.versions || []);
  const keys = revocations?.revokedKeys || new Set(revocations?.keys || []);
  if (id && version && versions.has(versionKey(id, version))) return Object.freeze({ kind: 'version', key: versionKey(id, version), reason: t('Bu eklenti sürümü ({key}) mağaza tarafından iptal edildi', { key: versionKey(id, version) }) });
  let kid = signerKeyId;
  if (!kid && signerPublicKey) { try { kid = catalogKeyId(signerPublicKey); } catch { kid = null; } }
  if (kid && keys.has(kid)) return Object.freeze({ kind: 'key', key: kid, reason: t('Paketi imzalayan anahtar ({keyid}) iptal edildi', { keyid: kid.slice(0, 16) }) });
  return null;
}
