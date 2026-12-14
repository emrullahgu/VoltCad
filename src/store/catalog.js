// Eklenti mağazası katalog biçimi v1 ("voltcad.store-catalog/1") — saf mantık (DOM yok). Ayrıntı ve örnek:
// docs/features/eklenti-magazasi.md; JSON Şeması: docs/schemas/catalog-v1.schema.json.
//
// Bu modül yalnız BİÇİMİ tanımlar ve doğrular:
//   * katı JSON okuma (I-JSON, RFC 7493): yinelenen anahtar, kayan noktalı sayı, güvenli aralık dışı tam sayı, eşsiz vekil
//     (lone surrogate) ve aşırı derinlik reddedilir;
//   * şema denetimi: yayımcılar (kimlik önekleri, anahtarlar), eklentiler, sürümler (SemVer 2.0.0, RFC 3339 tarih, SHA-256,
//     HTTPS adresi, izinler, SPDX lisans ifadesi ve GPL-3 uyumu);
//   * kanonik imza iletisi (plugin-host.js canonicalJson; RFC 8785 JCS ile farkı belgede);
//   * uygulamaya uyumlu sürüm seçimi (minAppVersion / maxAppVersion / apiVersion);
//   * indirilen paketin manifesti ile katalog girdisinin karşılaştırılması (kimlik, sürüm, izinler, ağ kökenleri, imzalayan).
// İmza doğrulaması, eşik, süre ve geri sarma denetimi store-trust'ın (src/store/trust.js), indirme store-client'ın işidir.
// Bu modül ağ erişimi yapmaz.
import { canonicalJson, sha256Hex, base64ToBytes, bytesToBase64, validateManifest, packageHash, ID_RE, PERMISSIONS, PERMISSION_NAMES,
  SUPPORTED_API_VERSIONS, LIMITS as PLUGIN_LIMITS, normOrigin } from '../plugin-host.js';
import * as semver from './semver.js';
import { t } from '../i18n.js';

export const CATALOG_SCHEMA = 'voltcad.store-catalog/1';
/** İmza iletisinin alan ayırıcı öneki (başka bir JSON imzasıyla karışmasın) */
export const CATALOG_SIGNING_PREFIX = 'VOLTCAD-CATALOG-v1\n';
export const CATALOG_LIMITS = Object.freeze({
  textBytes: 4 * 1024 * 1024, depth: 12, publishers: 500, plugins: 5000, versionsPerPlugin: 100, keysPerPublisher: 8,
  prefixesPerPublisher: 8, signatures: 16, revokedVersions: 10000, revokedKeys: 1000, tags: 8, urlLength: 2048,
  packageBytes: PLUGIN_LIMITS.packageBytes,
});
/** Bilinen alanlar (bilinmeyen alan uyarıyla yok sayılır, ama imza iletisine dahildir) */
export const CATALOG_FIELDS = Object.freeze({
  root: Object.freeze(['schema', 'catalogVersion', 'generatedAt', 'expires', 'publishers', 'plugins', 'revocations', 'signatures']),
  rootRequired: Object.freeze(['schema', 'catalogVersion', 'generatedAt', 'expires', 'publishers', 'plugins']),
  publisher: Object.freeze(['id', 'name', 'prefixes', 'keys', 'homepage']),
  publisherRequired: Object.freeze(['id', 'name', 'prefixes', 'keys']),
  key: Object.freeze(['keyid', 'publicKey']),
  plugin: Object.freeze(['id', 'publisher', 'name', 'summary', 'description', 'license', 'source', 'homepage', 'tags', 'versions']),
  pluginRequired: Object.freeze(['id', 'publisher', 'name', 'license', 'source', 'versions']),
  version: Object.freeze(['version', 'apiVersion', 'minAppVersion', 'maxAppVersion', 'published', 'url', 'size', 'sha256', 'packageHash',
    'permissions', 'network', 'yanked', 'changelog']),
  versionRequired: Object.freeze(['version', 'apiVersion', 'minAppVersion', 'published', 'url', 'size', 'sha256', 'permissions']),
  revocations: Object.freeze(['versions', 'keys']),
  signature: Object.freeze(['keyid', 'sig']),
});

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const HEX64_RE = /^[0-9a-f]{64}$/;
const TAG_RE = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
const BAD_TEXT_RE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;
const LONE_SURROGATE_RE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/** Kanonik (dolgulu, standart alfabeli) base64: 32 baytlık Ed25519 genel anahtarı ve 64 baytlık imza — şemadaki desenlerle aynı */
const PUBKEY_B64_RE = /^[A-Za-z0-9+/]{43}=$/;
const SIG_B64_RE = /^[A-Za-z0-9+/]{86}==$/;
/** HTTPS adresinin metin biçimi (şemadaki "httpsUrl" deseniyle aynı; URL ayrıştırmasına EK olarak uygulanır) */
const HTTPS_URL_RE = /^https:\/\/[^\s@/]+(\/\S*)?$/;

/** Kimliklerin (eklenti, yayımcı, önek) en çok uzunluğu — plugin-host validateManifest "id" sınırı ve şemadaki maxLength */
export const ID_MAX_LENGTH = 64;
/** Ters alan adı kimliği: plugin-host ID_RE + uzunluk sınırı (katalogda geçip manifestte reddedilen kimlik olmasın) */
export const validCatalogId = (s) => typeof s === 'string' && s.length <= ID_MAX_LENGTH && ID_RE.test(s);

/** Eklenti sürümünün en çok uzunluğu — plugin-host validateManifest "version" sınırı */
export const PLUGIN_VERSION_MAX_LENGTH = 48;
/** plugin-host manifest sürüm deseni: çekirdek alan en çok 6 hane, ön sürüm en çok 32 karakter [0-9A-Za-z.-] */
const MANIFEST_SEMVER_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-[0-9A-Za-z.-]{1,32})?$/;
/**
 * Katalogdaki eklenti sürümü hem SemVer 2.0.0 (yapı üst verisi olmadan) hem de plugin-host manifest kuralına uymalı;
 * aksi hâlde girdi doğrulanır ama eşleşen manifest checkManifestAgainstEntry'de her seferinde E_MANIFEST ile reddedilirdi.
 */
export function validPluginVersion(v) {
  if (typeof v !== 'string' || v.length > PLUGIN_VERSION_MAX_LENGTH || !MANIFEST_SEMVER_RE.test(v)) return false;
  const sv = semver.parse(v);
  return !!sv && sv.build.length === 0;
}

/** Bir JS dizgisinin UTF-8 bayt uzunluğu; limit aşılınca erken durur (limit + 1 döner) */
function utf8Length(s, limit = Infinity) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3; // BMP ya da eşsiz vekil (TextEncoder U+FFFD = 3 bayt yazar)
    if (n > limit) return limit + 1;
  }
  return n;
}

function issue(code, path, message) { return Object.freeze({ code, path, message }); }

// ---------------------------------------------------------------- katı JSON (I-JSON) okuyucu

class JsonError extends Error { constructor(code, message, offset) { super(message); this.code = code; this.offset = offset; } }

/**
 * Katı JSON okuma. Dönüş: {ok, value, errors: [{code, path, message, offset}]}
 * Reddedilenler (RFC 8259'a ek olarak I-JSON / katalog kuralları): yinelenen nesne anahtarı (E_DUPKEY), kesirli ya da üslü
 * sayı — "1.0" ve "1e3" dahil (E_FLOAT), -0 ve güvenli aralık dışı tam sayı (E_NUMBER), eşsiz UTF-16 vekili (E_SURROGATE),
 * derinlik sınırı (E_DEPTH), boyut sınırı (E_SIZE), geçersiz UTF-8 (E_JSON). Baştaki UTF-8 BOM yok sayılır.
 */
export function parseCatalogJson(input, { maxBytes = CATALOG_LIMITS.textBytes, maxDepth = CATALOG_LIMITS.depth } = {}) {
  let text;
  try {
    if (typeof input === 'string') text = input;
    else {
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      if (bytes.length > maxBytes) return fail(new JsonError('E_SIZE', t('Katalog çok büyük (en çok {max} bayt)', { max: maxBytes }), 0));
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
  } catch { return fail(new JsonError('E_JSON', t('Katalog geçerli UTF-8 değil'), 0)); }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // dizgi girdisinde de sınır UTF-8 BAYT olarak uygulanır (UTF-16 birimi değil: 4 M CJK karakteri ≈ 12 MB)
  if (typeof input === 'string' && utf8Length(text, maxBytes) > maxBytes) return fail(new JsonError('E_SIZE', t('Katalog çok büyük (en çok {max} bayt)', { max: maxBytes }), 0));
  try {
    const p = { s: text, i: 0, maxDepth };
    ws(p);
    const value = readValue(p, 0);
    ws(p);
    if (p.i !== text.length) throw new JsonError('E_JSON', t('JSON sonrasında fazladan içerik'), p.i);
    return { ok: true, value, errors: [] };
  } catch (err) {
    if (err instanceof JsonError) return fail(err);
    throw err;
  }
  function fail(e) { return { ok: false, value: undefined, errors: [Object.freeze({ code: e.code, path: '$', message: e.message, offset: e.offset })] }; }
}

function ws(p) { while (p.i < p.s.length) { const c = p.s.charCodeAt(p.i); if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) p.i++; else break; } }
function syntax(p, what) { return new JsonError('E_JSON', t('JSON söz dizimi hatası ({what}), konum {offset}', { what, offset: p.i }), p.i); }

function readValue(p, depth) {
  const c = p.s[p.i];
  if (c === '{' || c === '[') {
    if (depth >= p.maxDepth) throw new JsonError('E_DEPTH', t('JSON iç içe derinliği {max} sınırını aşıyor', { max: p.maxDepth }), p.i);
    return c === '{' ? readObject(p, depth + 1) : readArray(p, depth + 1);
  }
  if (c === '"') return readString(p);
  if (c === '-' || (c >= '0' && c <= '9')) return readNumber(p);
  for (const [lit, val] of [['true', true], ['false', false], ['null', null]]) {
    if (p.s.startsWith(lit, p.i)) { p.i += lit.length; return val; }
  }
  throw syntax(p, c === undefined ? 'EOF' : JSON.stringify(c));
}

function readObject(p, depth) {
  const o = {};
  const seen = new Set();
  p.i++; ws(p);
  if (p.s[p.i] === '}') { p.i++; return o; }
  for (;;) {
    if (p.s[p.i] !== '"') throw syntax(p, t('anahtar bekleniyor'));
    const at = p.i;
    const k = readString(p);
    if (seen.has(k)) throw new JsonError('E_DUPKEY', t('Yinelenen JSON anahtarı: {key}', { key: JSON.stringify(k) }), at);
    seen.add(k);
    ws(p);
    if (p.s[p.i] !== ':') throw syntax(p, '":"');
    p.i++; ws(p);
    // defineProperty: "__proto__" anahtarı nesnenin kendi alanı olsun, prototipi değiştirmesin (JSON.parse ile aynı sonuç)
    Object.defineProperty(o, k, { value: readValue(p, depth), enumerable: true, writable: true, configurable: true });
    ws(p);
    if (p.s[p.i] === ',') { p.i++; ws(p); continue; }
    if (p.s[p.i] === '}') { p.i++; return o; }
    throw syntax(p, '"," / "}"');
  }
}

function readArray(p, depth) {
  const a = [];
  p.i++; ws(p);
  if (p.s[p.i] === ']') { p.i++; return a; }
  for (;;) {
    a.push(readValue(p, depth));
    ws(p);
    if (p.s[p.i] === ',') { p.i++; ws(p); continue; }
    if (p.s[p.i] === ']') { p.i++; return a; }
    throw syntax(p, '"," / "]"');
  }
}

const ESC = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
function readString(p) {
  const start = p.i;
  p.i++;
  let out = '';
  for (;;) {
    if (p.i >= p.s.length) throw syntax(p, t('kapanmamış dizgi'));
    const c = p.s[p.i];
    if (c === '"') { p.i++; break; }
    if (c === '\\') {
      const e = p.s[p.i + 1];
      if (e === 'u') {
        const h = p.s.slice(p.i + 2, p.i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(h)) throw syntax(p, '\\u');
        out += String.fromCharCode(parseInt(h, 16)); p.i += 6;
      } else if (e in ESC) { out += ESC[e]; p.i += 2; } else throw syntax(p, t('geçersiz kaçış'));
      continue;
    }
    if (c.charCodeAt(0) < 0x20) throw syntax(p, t('dizgide denetim karakteri'));
    out += c; p.i++;
  }
  if (LONE_SURROGATE_RE.test(out)) throw new JsonError('E_SURROGATE', t('Dizgide eşsiz UTF-16 vekili var (I-JSON dışı)'), start);
  return out;
}

const NUM_RE = /-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y;
function readNumber(p) {
  NUM_RE.lastIndex = p.i;
  const m = NUM_RE.exec(p.s);
  if (!m) throw syntax(p, t('sayı'));
  const at = p.i;
  p.i += m[0].length;
  if (m[1] != null || m[2] != null) throw new JsonError('E_FLOAT', t('Katalogda kayan noktalı sayı kullanılamaz: {num}', { num: m[0] }), at);
  if (m[0] === '-0') throw new JsonError('E_NUMBER', t('Katalogda -0 kullanılamaz'), at);
  const n = Number(m[0]);
  if (!Number.isSafeInteger(n)) throw new JsonError('E_NUMBER', t('Tam sayı güvenli aralığın dışında: {num}', { num: m[0] }), at);
  return n;
}

/**
 * Bellekteki bir değerin I-JSON / katalog sayı kurallarına uyup uymadığı (JSON metninden okunmamış nesneler için).
 * Dönüş: sorun listesi (boşsa uygun).
 */
export function checkIJson(v, path = '$', depth = 0, out = []) {
  if (out.length > 50) return out;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || !Number.isInteger(v)) out.push(issue('E_FLOAT', path, t('Katalogda kayan noktalı sayı kullanılamaz: {num}', { num: String(v) })));
    else if (!Number.isSafeInteger(v)) out.push(issue('E_NUMBER', path, t('Tam sayı güvenli aralığın dışında: {num}', { num: String(v) })));
    else if (Object.is(v, -0)) out.push(issue('E_NUMBER', path, t('Katalogda -0 kullanılamaz')));
  } else if (typeof v === 'string') {
    if (LONE_SURROGATE_RE.test(v)) out.push(issue('E_SURROGATE', path, t('Dizgide eşsiz UTF-16 vekili var (I-JSON dışı)')));
  } else if (v === null || typeof v === 'boolean') {
    /* uygun */
  } else if (typeof v === 'object') {
    if (depth >= CATALOG_LIMITS.depth) { out.push(issue('E_DEPTH', path, t('JSON iç içe derinliği {max} sınırını aşıyor', { max: CATALOG_LIMITS.depth }))); return out; }
    if (Array.isArray(v)) v.forEach((x, i) => checkIJson(x, `${path}[${i}]`, depth + 1, out));
    else for (const k of Object.keys(v)) {
      if (LONE_SURROGATE_RE.test(k)) out.push(issue('E_SURROGATE', path, t('Dizgide eşsiz UTF-16 vekili var (I-JSON dışı)')));
      checkIJson(v[k], `${path}.${k}`, depth + 1, out);
    }
  } else out.push(issue('E_TYPE', path, t('JSON dışı değer: {type}', { type: typeof v })));
  return out;
}

// ---------------------------------------------------------------- RFC 3339 tarih-saat

const RFC3339_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?([Zz]|[+-]\d{2}:\d{2})$/;
/**
 * RFC 3339 §5.6 "date-time" → epoch milisaniye | null. Saat dilimi zorunlu (Z ya da ±hh:mm). Ay/gün/artık yıl denetlenir.
 * Artık saniye (60) yalnız UTC 23:59:60'ta kabul edilir ve 59. saniyeye sabitlenir (JS Date artık saniye tanımaz).
 */
export function parseRfc3339(s) {
  if (typeof s !== 'string') return null;
  const m = RFC3339_RE.exec(s);
  if (!m) return null;
  const [Y, Mo, D, h, mi, se] = m.slice(1, 7).map(Number);
  const leap = (Y % 4 === 0 && Y % 100 !== 0) || Y % 400 === 0;
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (Mo < 1 || Mo > 12 || D < 1 || D > dim[Mo - 1] || h > 23 || mi > 59 || se > 60) return null;
  let off = 0;
  if (!/^[Zz]$/.test(m[8])) {
    const oh = Number(m[8].slice(1, 3)), om = Number(m[8].slice(4, 6));
    if (oh > 23 || om > 59) return null;
    off = (oh * 60 + om) * (m[8][0] === '-' ? -1 : 1);
  }
  if (se === 60 && (((h * 60 + mi - off) % 1440) + 1440) % 1440 !== 1439) return null; // artık saniye yalnız UTC 23:59'da
  const frac = m[7] ? Math.floor(Number('0' + m[7]) * 1000) : 0;
  // Date.UTC 0–99 yıllarını 1900–1999'a eşler; setUTCFullYear eşlemez
  const d = new Date(0);
  d.setUTCFullYear(Y, Mo - 1, D);
  d.setUTCHours(h, mi, Math.min(se, 59), frac);
  return d.getTime() - off * 60000;
}

// ---------------------------------------------------------------- SPDX lisans ifadesi

/**
 * GPL-3.0-or-later ile birlikte dağıtılabilir (uyumlu) SPDX lisans kimlikleri — FSF uyumluluk listesine göre.
 * AGPL proje kuralı gereği listede yok. Büyük/küçük harf duyarsız eşlenir (SPDX kuralı), kanonik yazımla döner.
 */
export const GPL_COMPATIBLE_LICENSES = Object.freeze([
  'GPL-3.0-only', 'GPL-3.0-or-later', 'GPL-2.0-or-later', 'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later',
  'MIT', 'MIT-0', 'X11', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'ISC', 'Apache-2.0', 'MPL-2.0', 'Zlib', 'BSL-1.0', 'Artistic-2.0',
  'Unlicense', 'CC0-1.0',
]);
export const SPDX_EXCEPTIONS = Object.freeze(['Classpath-exception-2.0', 'GCC-exception-3.1', 'LLVM-exception']);
/** SPDX 3'te kullanımdan kalkmış kimlikler → önerilen karşılık */
const DEPRECATED_SPDX = Object.freeze({
  'gpl-3.0': 'GPL-3.0-only', 'gpl-3.0+': 'GPL-3.0-or-later', 'gpl-2.0': 'GPL-2.0-only', 'gpl-2.0+': 'GPL-2.0-or-later',
  'lgpl-2.1': 'LGPL-2.1-only', 'lgpl-2.1+': 'LGPL-2.1-or-later', 'lgpl-3.0': 'LGPL-3.0-only', 'lgpl-3.0+': 'LGPL-3.0-or-later',
  'agpl-3.0': 'AGPL-3.0-only',
});
const LIC_CANON = new Map(GPL_COMPATIBLE_LICENSES.map((x) => [x.toLowerCase(), x]));
const EXC_CANON = new Map(SPDX_EXCEPTIONS.map((x) => [x.toLowerCase(), x]));
const SPDX_ID_RE = /^(?:(?:DocumentRef-[A-Za-z0-9.-]+:)?LicenseRef-[A-Za-z0-9.-]+|[A-Za-z0-9][A-Za-z0-9.-]*)$/;

/**
 * SPDX lisans ifadesi (SPDX 3.x / 2.3 Ek D) → { ok, compatible, licenses: string[], error? }.
 * Söz dizimi: kimlik, "kimlik WITH istisna", AND (daha sıkı bağlar), OR, parantez. İşleçler BÜYÜK harf.
 * Uyum: OR dalından biri uyumluysa uyumlu, AND için hepsi; WITH yalnız SPDX_EXCEPTIONS ile; LicenseRef-* uyumlu sayılmaz.
 * "+" son eki ve kullanımdan kalkmış kimlikler (GPL-3.0, GPL-3.0+ …) reddedilir (yerine -only / -or-later).
 */
export function parseSpdxExpression(expr) {
  if (typeof expr !== 'string' || !expr.trim() || expr.length > 256) return { ok: false, compatible: false, licenses: [], error: t('Lisans boş ya da çok uzun') };
  const toks = expr.match(/\(|\)|[^\s()]+/g) || [];
  let i = 0;
  const licenses = [];
  const err = (msg) => { throw new Error(msg); };
  const primary = () => {
    const tok = toks[i];
    if (tok === undefined) err(t('Lisans ifadesi eksik bitti'));
    if (tok === '(') { i++; const v = orExpr(); if (toks[i] !== ')') err(t('Lisans ifadesinde ")" eksik')); i++; return v; }
    if (tok === ')' || /^(AND|OR|WITH)$/i.test(tok)) err(t('Lisans ifadesinde beklenmeyen "{tok}"', { tok }));
    i++;
    const low = tok.toLowerCase();
    if (DEPRECATED_SPDX[low]) err(t('"{id}" SPDX kimliği kullanımdan kalktı; "{repl}" yazın', { id: tok, repl: DEPRECATED_SPDX[low] }));
    if (tok.endsWith('+')) err(t('"+" son eki kullanılmaz; "-or-later" kimliğini yazın ({id})', { id: tok }));
    if (!SPDX_ID_RE.test(tok)) err(t('Geçersiz SPDX lisans kimliği: {id}', { id: tok }));
    const canon = LIC_CANON.get(low);
    licenses.push(canon || tok);
    let ok = !!canon;
    if (toks[i] === 'WITH') {
      i++;
      const ex = toks[i];
      if (ex === undefined || ex === '(' || ex === ')') err(t('"WITH" sonrasında istisna kimliği bekleniyor'));
      i++;
      if (!EXC_CANON.has(ex.toLowerCase())) ok = false;
    } else if (/^with$/i.test(toks[i] || '')) err(t('SPDX işleçleri BÜYÜK harfle yazılır (AND, OR, WITH)'));
    return ok;
  };
  const andExpr = () => {
    let v = primary();
    while (toks[i] === 'AND') { i++; const w = primary(); v = v && w; }
    if (/^and$/i.test(toks[i] || '') && toks[i] !== 'AND') err(t('SPDX işleçleri BÜYÜK harfle yazılır (AND, OR, WITH)'));
    return v;
  };
  const orExpr = () => {
    let v = andExpr();
    while (toks[i] === 'OR') { i++; const w = andExpr(); v = v || w; }
    if (/^or$/i.test(toks[i] || '') && toks[i] !== 'OR') err(t('SPDX işleçleri BÜYÜK harfle yazılır (AND, OR, WITH)'));
    return v;
  };
  try {
    const compatible = orExpr();
    if (i !== toks.length) err(t('Lisans ifadesinde beklenmeyen "{tok}"', { tok: toks[i] }));
    return { ok: true, compatible, licenses };
  } catch (e) {
    return { ok: false, compatible: false, licenses, error: e.message };
  }
}

// ---------------------------------------------------------------- yardımcılar

/** Kimlik, yayımcı önekinin altında mı (bölüt sınırıyla: "tr.ornek" öneki "tr.ornekler.x"i KAPSAMAZ) */
export function idMatchesPrefix(id, prefix) {
  return typeof id === 'string' && typeof prefix === 'string' && (id === prefix || id.startsWith(prefix + '.'));
}

/** Ed25519 ham genel anahtarı (base64, 32 bayt) → anahtar kimliği (SHA-256, küçük harf onaltılık; TUF keyid gibi) */
export function catalogKeyId(publicKeyB64) {
  const k = base64ToBytes(String(publicKeyB64));
  if (k.length !== 32) throw new Error(t('Ed25519 genel anahtarı 32 bayt olmalı'));
  return sha256Hex(k);
}

function httpsUrl(s) {
  if (typeof s !== 'string' || !s || s.length > CATALOG_LIMITS.urlLength || !HTTPS_URL_RE.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return null;
  return u;
}

/** "kimlik@sürüm" anahtarı (iptal listesi ve geçmiş kayıtları için) */
export const versionKey = (id, version) => `${id}@${version}`;

/** Katalogun imzalanan iletisi: önek + kanonik JSON ("signatures" alanı hariç; bilinmeyen alanlar dahil) */
export function catalogSigningMessage(catalog) {
  if (!isObj(catalog)) throw new TypeError(t('Katalog bir JSON nesnesi olmalı'));
  const o = { ...catalog };
  delete o.signatures;
  return CATALOG_SIGNING_PREFIX + canonicalJson(o);
}
/** İmza iletisinin SHA-256 özeti (küçük harf onaltılık) — sürüm kaydı ve önbellek anahtarı için */
export const catalogDigest = (catalog) => sha256Hex(catalogSigningMessage(catalog));

// ---------------------------------------------------------------- doğrulama

/**
 * Katalog nesnesini doğrular. Dönüş: { ok, errors, warnings, index }
 *   errors / warnings: [{code, path, message}] (message çevrilmiş metin; code ve path sabit, testler bunlara bakar)
 *   index (yalnız ok ise): { publishers: Map<id, yayımcı>, plugins: Map<id, eklenti>, keyOwner: Map<keyid, yayımcıId>,
 *     revokedVersions: Set<"id@sürüm">, revokedKeys: Set<keyid> } — nesneler girdinin kendisidir (kopyalanmaz, değiştirilmez).
 * Seçenekler: requireSignatures (varsayılan false: imzasız taslak katalog da biçimce geçerlidir; imza eşiğini store-trust uygular).
 */
export function validateCatalog(cat, { requireSignatures = false } = {}) {
  const errors = [], warnings = [];
  const E = (code, path, message) => errors.push(issue(code, path, message));
  const W = (code, path, message) => warnings.push(issue(code, path, message));
  if (!isObj(cat)) return { ok: false, errors: [issue('E_TYPE', '$', t('Katalog bir JSON nesnesi olmalı'))], warnings, index: null };
  for (const x of checkIJson(cat)) errors.push(x);
  if (errors.length) return { ok: false, errors, warnings, index: null };

  const unknown = (obj, allowed, path) => { for (const k of Object.keys(obj)) if (!allowed.includes(k)) W('W_UNKNOWN', `${path}.${k}`, t('Bilinmeyen alan yok sayıldı: {field}', { field: k })); };
  const required = (obj, req, path) => { let ok = true; for (const k of req) if (obj[k] === undefined) { E('E_REQUIRED', `${path}.${k}`, t('"{field}" zorunlu', { field: k })); ok = false; } return ok; };
  const text = (v, path, max, req = true) => {
    if (v === undefined) { if (req) E('E_REQUIRED', path, t('"{field}" zorunlu', { field: path })); return false; }
    if (typeof v !== 'string') { E('E_TYPE', path, t('{path}: metin olmalı', { path })); return false; }
    if (!v.trim() || v.length > max) { E('E_TEXT', path, t('{path}: 1–{max} karakter olmalı', { path, max })); return false; }
    if (BAD_TEXT_RE.test(v)) { E('E_TEXT', path, t('{path}: denetim / yön karakteri içeremez', { path })); return false; }
    if (v !== v.trim()) { E('E_TEXT', path, t('{path}: başta / sonda boşluk olamaz', { path })); return false; }
    return true;
  };
  const arr = (v, path, max, minLen = 0) => {
    if (!Array.isArray(v)) { E('E_TYPE', path, t('{path}: dizi olmalı', { path })); return false; }
    if (v.length > max) { E('E_LIMIT', path, t('{path}: en çok {max} öğe', { path, max })); return false; }
    if (v.length < minLen) { E('E_REQUIRED', path, t('{path}: en az {min} öğe', { path, min: minLen })); return false; }
    return true;
  };
  const date = (v, path) => {
    const ms = parseRfc3339(v);
    if (ms === null) E('E_DATE', path, t('{path}: RFC 3339 tarih-saat olmalı (ör. 2026-12-14T10:00:00Z)', { path }));
    return ms;
  };
  const url = (v, path) => { if (!httpsUrl(v)) { E('E_URL', path, t('{path}: kimlik bilgisi içermeyen HTTPS adresi olmalı', { path })); return false; } return true; };

  // kök
  unknown(cat, CATALOG_FIELDS.root, '$');
  required(cat, CATALOG_FIELDS.rootRequired, '$');
  if (cat.schema !== undefined && cat.schema !== CATALOG_SCHEMA) E('E_SCHEMA', '$.schema', t('Desteklenmeyen katalog biçimi: {schema} (beklenen {expected})', { schema: JSON.stringify(cat.schema), expected: CATALOG_SCHEMA }));
  if (cat.catalogVersion !== undefined && !(Number.isSafeInteger(cat.catalogVersion) && cat.catalogVersion >= 1)) E('E_TYPE', '$.catalogVersion', t('"catalogVersion" 1 ya da daha büyük tam sayı olmalı'));
  const gen = cat.generatedAt !== undefined ? date(cat.generatedAt, '$.generatedAt') : null;
  const exp = cat.expires !== undefined ? date(cat.expires, '$.expires') : null;
  if (gen !== null && exp !== null && exp <= gen) E('E_DATE', '$.expires', t('"expires", "generatedAt" tarihinden sonra olmalı'));

  // yayımcılar
  const publishers = new Map(), keyOwner = new Map(), prefixOwner = [];
  if (cat.publishers !== undefined && arr(cat.publishers, '$.publishers', CATALOG_LIMITS.publishers)) {
    cat.publishers.forEach((pb, i) => {
      const path = `$.publishers[${i}]`;
      if (!isObj(pb)) { E('E_TYPE', path, t('{path}: nesne olmalı', { path })); return; }
      unknown(pb, CATALOG_FIELDS.publisher, path);
      if (!required(pb, CATALOG_FIELDS.publisherRequired, path)) return;
      let good = true;
      if (!validCatalogId(pb.id)) { E('E_ID', `${path}.id`, t('Yayımcı kimliği ters alan adı biçiminde olmalı (ör. tr.ornek)')); good = false; }
      else if (publishers.has(pb.id)) { E('E_DUP', `${path}.id`, t('Yinelenen yayımcı: {id}', { id: pb.id })); good = false; }
      good = text(pb.name, `${path}.name`, 64) && good;
      if (pb.homepage !== undefined) good = url(pb.homepage, `${path}.homepage`) && good;
      if (arr(pb.prefixes, `${path}.prefixes`, CATALOG_LIMITS.prefixesPerPublisher, 1)) {
        pb.prefixes.forEach((pf, j) => {
          const pp = `${path}.prefixes[${j}]`;
          if (!validCatalogId(pf)) { E('E_PREFIX', pp, t('Önek en az iki bölütlü ters alan adı olmalı (ör. tr.ornek)')); good = false; return; }
          const clash = prefixOwner.find((o) => idMatchesPrefix(pf, o.prefix) || idMatchesPrefix(o.prefix, pf));
          if (clash && clash.publisher !== pb.id) { E('E_PREFIX', pp, t('Önek {prefix} başka bir yayımcının ({publisher}) önekiyle çakışıyor', { prefix: pf, publisher: clash.publisher })); good = false; return; }
          prefixOwner.push({ prefix: pf, publisher: pb.id });
        });
      } else good = false;
      if (arr(pb.keys, `${path}.keys`, CATALOG_LIMITS.keysPerPublisher, 1)) {
        pb.keys.forEach((k, j) => {
          const kp = `${path}.keys[${j}]`;
          if (!isObj(k)) { E('E_TYPE', kp, t('{path}: nesne olmalı', { path: kp })); good = false; return; }
          unknown(k, CATALOG_FIELDS.key, kp);
          let kid = null;
          try { if (typeof k.publicKey !== 'string' || !PUBKEY_B64_RE.test(k.publicKey) || bytesToBase64(base64ToBytes(k.publicKey)) !== k.publicKey) throw 0; kid = catalogKeyId(k.publicKey); } catch { E('E_KEY', `${kp}.publicKey`, t('Ed25519 genel anahtarı kanonik base64 (dolgulu) ve 32 bayt olmalı')); good = false; return; }
          if (k.keyid !== kid) { E('E_KEY', `${kp}.keyid`, t('Anahtar kimliği genel anahtarın SHA-256 özetiyle eşleşmiyor')); good = false; return; }
          if (keyOwner.has(kid)) { E('E_KEY', kp, t('Aynı anahtar birden çok kez ya da iki yayımcıda listelenmiş')); good = false; return; }
          keyOwner.set(kid, pb.id);
        });
      } else good = false;
      if (good) publishers.set(pb.id, pb);
    });
  }

  // iptaller (biçim; anlamını store-trust uygular)
  const revokedVersions = new Set(), revokedKeys = new Set();
  if (cat.revocations !== undefined) {
    const rv = cat.revocations;
    if (!isObj(rv)) E('E_TYPE', '$.revocations', t('{path}: nesne olmalı', { path: '$.revocations' }));
    else {
      unknown(rv, CATALOG_FIELDS.revocations, '$.revocations');
      if (rv.versions !== undefined && arr(rv.versions, '$.revocations.versions', CATALOG_LIMITS.revokedVersions)) {
        rv.versions.forEach((s, j) => {
          const m = typeof s === 'string' ? /^([^@]+)@(.+)$/.exec(s) : null;
          // yapı üst verisi (+…) yasak: katalog sürümleri onu taşımaz, "x@1.0.0+b" iptali hiçbir sürümle eşleşmez, sessizce etkisiz kalırdı
          const sv = m && validCatalogId(m[1]) ? semver.parse(m[2]) : null;
          if (!sv || sv.build.length) E('E_FORMAT', `$.revocations.versions[${j}]`, t('İptal kaydı "kimlik@sürüm" biçiminde olmalı (yapı üst verisi "+…" olmadan)'));
          else revokedVersions.add(versionKey(m[1], sv.version));
        });
      }
      if (rv.keys !== undefined && arr(rv.keys, '$.revocations.keys', CATALOG_LIMITS.revokedKeys)) {
        rv.keys.forEach((s, j) => { if (typeof s !== 'string' || !HEX64_RE.test(s)) E('E_KEY', `$.revocations.keys[${j}]`, t('Anahtar kimliği 64 haneli küçük harf onaltılık olmalı')); else revokedKeys.add(s); });
      }
    }
  }

  // eklentiler
  const plugins = new Map();
  if (cat.plugins !== undefined && arr(cat.plugins, '$.plugins', CATALOG_LIMITS.plugins)) {
    cat.plugins.forEach((pl, i) => {
      const path = `$.plugins[${i}]`;
      if (!isObj(pl)) { E('E_TYPE', path, t('{path}: nesne olmalı', { path })); return; }
      unknown(pl, CATALOG_FIELDS.plugin, path);
      if (!required(pl, CATALOG_FIELDS.pluginRequired, path)) return;
      const before = errors.length;
      if (!validCatalogId(pl.id)) E('E_ID', `${path}.id`, t('"id" ters alan adı biçiminde olmalı (ör. tr.ornek.sayac; küçük harf, rakam, tire)'));
      else if (plugins.has(pl.id)) E('E_DUP', `${path}.id`, t('Yinelenen eklenti: {id}', { id: pl.id }));
      const pub = typeof pl.publisher === 'string' ? publishers.get(pl.publisher) : undefined;
      if (!pub) E('E_PUBLISHER', `${path}.publisher`, t('Yayımcı katalogda yok ya da geçersiz: {publisher}', { publisher: JSON.stringify(pl.publisher) }));
      else if (typeof pl.id === 'string' && !pub.prefixes.some((pf) => idMatchesPrefix(pl.id, pf))) {
        E('E_PREFIX', `${path}.id`, t('Eklenti kimliği {id}, yayımcının ({publisher}) öneklerinin ({prefixes}) altında değil', { id: pl.id, publisher: pub.id, prefixes: pub.prefixes.join(', ') }));
      }
      text(pl.name, `${path}.name`, 64);
      if (pl.summary !== undefined) text(pl.summary, `${path}.summary`, 140);
      if (pl.description !== undefined) text(pl.description, `${path}.description`, 2000);
      if (typeof pl.license !== 'string') E('E_LICENSE', `${path}.license`, t('{path}: metin olmalı', { path: `${path}.license` }));
      else {
        const lic = parseSpdxExpression(pl.license);
        if (!lic.ok) E('E_LICENSE', `${path}.license`, lic.error);
        else if (!lic.compatible) E('E_LICENSE', `${path}.license`, t('Lisans GPL-3.0 ile uyumlu değil ya da izin verilen listede yok: {license}', { license: pl.license }));
      }
      url(pl.source, `${path}.source`);
      if (pl.homepage !== undefined) url(pl.homepage, `${path}.homepage`);
      if (pl.tags !== undefined && arr(pl.tags, `${path}.tags`, CATALOG_LIMITS.tags)) {
        const seen = new Set();
        pl.tags.forEach((tg, j) => { if (typeof tg !== 'string' || !TAG_RE.test(tg) || seen.has(tg)) E('E_FORMAT', `${path}.tags[${j}]`, t('Etiket küçük harf / rakam / tire, en çok 24 karakter ve tekil olmalı')); seen.add(tg); });
      }
      if (arr(pl.versions, `${path}.versions`, CATALOG_LIMITS.versionsPerPlugin, 1)) {
        const seen = [];
        pl.versions.forEach((ve, j) => validateVersion(ve, `${path}.versions[${j}]`, seen));
      }
      if (errors.length === before && typeof pl.id === 'string' && !plugins.has(pl.id)) plugins.set(pl.id, pl);
    });
  }

  function validateVersion(ve, path, seen) {
    if (!isObj(ve)) { E('E_TYPE', path, t('{path}: nesne olmalı', { path })); return; }
    unknown(ve, CATALOG_FIELDS.version, path);
    if (!required(ve, CATALOG_FIELDS.versionRequired, path)) return;
    const sv = semver.parse(ve.version);
    if (!sv) E('E_SEMVER', `${path}.version`, t('{path}: SemVer 2.0.0 sürümü olmalı (ör. 1.2.0)', { path: `${path}.version` }));
    else if (sv.build.length) E('E_SEMVER', `${path}.version`, t('Katalog sürümlerinde yapı üst verisi (+…) kullanılmaz: {version}', { version: ve.version }));
    else if (!validPluginVersion(ve.version)) E('E_SEMVER', `${path}.version`, t('Eklenti sürümü manifest kuralına uymuyor (çekirdek alan en çok 6 hane, ön sürüm en çok 32 karakter, toplam en çok {max}): {version}', { max: PLUGIN_VERSION_MAX_LENGTH, version: ve.version }));
    else if (seen.some((v) => semver.eq(v, sv))) E('E_DUP', `${path}.version`, t('Yinelenen sürüm: {version}', { version: ve.version }));
    else seen.push(sv);
    if (!Number.isSafeInteger(ve.apiVersion) || ve.apiVersion < 1) E('E_API', `${path}.apiVersion`, t('"apiVersion" 1 ya da daha büyük tam sayı olmalı'));
    const minA = semver.parse(ve.minAppVersion);
    if (!minA) E('E_SEMVER', `${path}.minAppVersion`, t('{path}: SemVer 2.0.0 sürümü olmalı (ör. 1.2.0)', { path: `${path}.minAppVersion` }));
    if (ve.maxAppVersion !== undefined) {
      const maxA = semver.parse(ve.maxAppVersion);
      if (!maxA) E('E_SEMVER', `${path}.maxAppVersion`, t('{path}: SemVer 2.0.0 sürümü olmalı (ör. 1.2.0)', { path: `${path}.maxAppVersion` }));
      else if (minA && semver.lte(maxA, minA)) E('E_SEMVER', `${path}.maxAppVersion`, t('"maxAppVersion" (hariç), "minAppVersion" değerinden büyük olmalı'));
    }
    date(ve.published, `${path}.published`);
    url(ve.url, `${path}.url`);
    if (!Number.isSafeInteger(ve.size) || ve.size < 1 || ve.size > CATALOG_LIMITS.packageBytes) E('E_LIMIT', `${path}.size`, t('"size" 1 ile {max} bayt arasında tam sayı olmalı', { max: CATALOG_LIMITS.packageBytes }));
    if (typeof ve.sha256 !== 'string' || !HEX64_RE.test(ve.sha256)) E('E_HASH', `${path}.sha256`, t('{path}: 64 haneli küçük harf onaltılık SHA-256 olmalı', { path: `${path}.sha256` }));
    if (ve.packageHash !== undefined && (typeof ve.packageHash !== 'string' || !HEX64_RE.test(ve.packageHash))) E('E_HASH', `${path}.packageHash`, t('{path}: 64 haneli küçük harf onaltılık SHA-256 olmalı', { path: `${path}.packageHash` }));
    // izinler: plugin-host'un bildiği adlar, tekil; ağ kökenleri yalnız "network" izniyle ve normalleştirilmiş biçimde
    let perms = [];
    if (arr(ve.permissions, `${path}.permissions`, PERMISSION_NAMES.length)) {
      ve.permissions.forEach((p, k) => {
        if (typeof p !== 'string' || !PERMISSIONS[p]) E('E_PERM', `${path}.permissions[${k}]`, t('Bilinmeyen izin: {permission}', { permission: JSON.stringify(p) }));
        else if (perms.includes(p)) E('E_PERM', `${path}.permissions[${k}]`, t('Yinelenen izin: {permission}', { permission: p }));
        else perms.push(p);
      });
    }
    const net = [];
    if (ve.network !== undefined && arr(ve.network, `${path}.network`, 16)) {
      ve.network.forEach((o, k) => {
        const n = normOrigin(o);
        if (!n || n !== o) E('E_NETWORK', `${path}.network[${k}]`, t('Geçersiz ağ kökeni: {origin} (yalnız https://alan[:port], yol ve joker olmadan)', { origin: JSON.stringify(o) }));
        else if (net.includes(n)) E('E_NETWORK', `${path}.network[${k}]`, t('Yinelenen ağ kökeni: {origin}', { origin: n }));
        else net.push(n);
      });
    }
    if (perms.includes('network') && !net.length) E('E_NETWORK', `${path}.network`, t('"network" izni için "network" alanında en az bir HTTPS kökeni bildirilmeli'));
    if (!perms.includes('network') && net.length) E('E_NETWORK', `${path}.network`, t('"network" kökenleri bildirilmiş ama "network" izni istenmemiş'));
    if (ve.yanked !== undefined) {
      if (!isObj(ve.yanked)) E('E_TYPE', `${path}.yanked`, t('{path}: nesne olmalı', { path: `${path}.yanked` }));
      else if (ve.yanked.reason !== undefined) text(ve.yanked.reason, `${path}.yanked.reason`, 500);
    }
    if (ve.changelog !== undefined) text(ve.changelog, `${path}.changelog`, 2000);
  }

  // imzalar (biçim; doğrulama store-trust'ta)
  if (cat.signatures !== undefined) {
    if (arr(cat.signatures, '$.signatures', CATALOG_LIMITS.signatures)) {
      const seen = new Set();
      cat.signatures.forEach((s, i) => {
        const path = `$.signatures[${i}]`;
        if (!isObj(s)) { E('E_TYPE', path, t('{path}: nesne olmalı', { path })); return; }
        unknown(s, CATALOG_FIELDS.signature, path);
        if (typeof s.keyid !== 'string' || !HEX64_RE.test(s.keyid)) E('E_KEY', `${path}.keyid`, t('Anahtar kimliği 64 haneli küçük harf onaltılık olmalı'));
        else if (seen.has(s.keyid)) E('E_DUP', `${path}.keyid`, t('Aynı anahtarla iki imza'));
        else seen.add(s.keyid);
        let sig = null;
        try { sig = typeof s.sig === 'string' && SIG_B64_RE.test(s.sig) && bytesToBase64(base64ToBytes(s.sig)) === s.sig ? base64ToBytes(s.sig) : null; } catch { sig = null; }
        if (!sig || sig.length !== 64) E('E_FORMAT', `${path}.sig`, t('İmza kanonik base64 (dolgulu) ve 64 bayt (Ed25519) olmalı'));
      });
    }
  } else if (requireSignatures) E('E_REQUIRED', '$.signatures', t('"{field}" zorunlu', { field: 'signatures' }));

  if (errors.length) return { ok: false, errors, warnings, index: null };
  return { ok: true, errors, warnings, index: Object.freeze({ publishers, plugins, keyOwner, revokedVersions, revokedKeys }) };
}

/** Metin/bayt → katı okuma + doğrulama. Dönüş: validateCatalog sonucu + { catalog } (ok ise okunan nesne). */
export function readCatalog(input, opts = {}) {
  const p = parseCatalogJson(input);
  if (!p.ok) return { ok: false, errors: p.errors, warnings: [], index: null, catalog: null };
  const r = validateCatalog(p.value, opts);
  return { ...r, catalog: r.ok ? p.value : null };
}

// ---------------------------------------------------------------- uyumlu sürüm seçimi

/**
 * Tek bir sürüm girdisi bu uygulamada kurulabilir mi. Dönüş: { ok, reasons: [{code, message}] }
 *   code: 'api' | 'min-app' | 'max-app' | 'yanked' | 'prerelease' | 'revoked'
 * appVersion SemVer olmalı (aksi hâlde TypeError). maxAppVersion HARİÇTİR (appVersion < maxAppVersion).
 */
export function checkVersionCompat(ve, { appVersion, apiVersions = SUPPORTED_API_VERSIONS, includePrerelease = false, includeYanked = false, revoked = null, pluginId = '' } = {}) {
  const app = semver.parse(appVersion);
  if (!app) throw new TypeError(t('Uygulama sürümü SemVer değil: {version}', { version: JSON.stringify(appVersion) }));
  const reasons = [];
  const R = (code, message) => reasons.push(Object.freeze({ code, message }));
  if (!apiVersions.includes(ve.apiVersion)) R('api', t('Eklenti API sürümü {api} bu uygulamada desteklenmiyor (desteklenen: {supported})', { api: ve.apiVersion, supported: apiVersions.join(', ') }));
  if (!semver.valid(ve.minAppVersion) || semver.lt(app, ve.minAppVersion)) R('min-app', t('En az VoltCAD {min} gerekiyor (bu sürüm {app})', { min: ve.minAppVersion, app: app.version }));
  if (ve.maxAppVersion !== undefined && (!semver.valid(ve.maxAppVersion) || semver.gte(app, ve.maxAppVersion))) R('max-app', t('VoltCAD {max} ve sonrasıyla uyumlu değil (bu sürüm {app})', { max: ve.maxAppVersion, app: app.version }));
  if (ve.yanked && !includeYanked) R('yanked', t('Yayımcı bu sürümü geri çekti'));
  if (semver.valid(ve.version) && semver.isPrerelease(ve.version) && !includePrerelease) R('prerelease', t('Ön sürüm (yalnız açıkça istenirse)'));
  if (revoked && revoked.has(versionKey(pluginId, ve.version))) R('revoked', t('Bu sürüm iptal edildi'));
  return { ok: reasons.length === 0, reasons };
}

/**
 * Bir eklentinin bu uygulamaya uyumlu EN YÜKSEK sürümü (SemVer §11 önceliğiyle).
 * Dönüş: { version: sürüm girdisi | null, rejected: [{version, reasons}] } — rejected, kullanıcıya "neden kurulamıyor" göstermek için.
 * Seçenekler checkVersionCompat ile aynı; ek olarak range (ör. "^1.2.0": yalnız bu aralıktaki güncellemeler; geçersizse TypeError).
 */
export function selectCompatibleVersion(plugin, opts = {}) {
  const { range = null } = opts;
  // hatalı aralık çağıranın hatasıdır: "uyumlu güncelleme yok" gibi görünmesin (geçersiz appVersion gibi TypeError)
  let rangeObj = null;
  if (range != null) {
    rangeObj = semver.parseRange(range, { includePrerelease: !!opts.includePrerelease });
    if (!rangeObj) throw new TypeError(t('Geçersiz sürüm aralığı: {range}', { range: JSON.stringify(range) }));
  }
  let best = null;
  const rejected = [];
  for (const ve of plugin?.versions || []) {
    if (!semver.valid(ve?.version)) continue;
    const r = checkVersionCompat(ve, { ...opts, pluginId: plugin.id, revoked: opts.revoked ?? null });
    if (rangeObj && !semver.satisfies(ve.version, rangeObj, { includePrerelease: !!opts.includePrerelease })) r.reasons.push(Object.freeze({ code: 'range', message: t('İstenen aralığın ({range}) dışında', { range }) }));
    if (r.reasons.length) { rejected.push({ version: ve.version, reasons: r.reasons }); continue; }
    if (!best || semver.gt(ve.version, best.version)) best = ve;
  }
  return { version: best, rejected };
}

// ---------------------------------------------------------------- manifest ↔ katalog girdisi

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * İndirilen paketin manifesti katalog girdisiyle tutarlı mı. Yükleme kararından ÖNCE çağrılır.
 *   manifest: ham manifest nesnesi (plugin-host validateManifest ile doğrulanır)
 *   entry: { plugin, version, publisher } (katalogdaki nesneler)
 *   code: (isteğe bağlı) eklenti kodu — verilirse ve girdide packageHash varsa özet karşılaştırılır
 *   requireSignature: (varsayılan true) mağaza paketi yayımcının katalogdaki anahtarlarından biriyle imzalı olmalı
 * Dönüş: { ok, errors: [{code, path, message}], manifest (normalleştirilmiş) | null }
 * Not: imzanın KRİPTOGRAFİK doğrulaması plugin-host checkSignature ile ayrıca yapılır; burada yalnız imzalayan anahtarın
 * yayımcıya ait olduğu denetlenir.
 */
export function checkManifestAgainstEntry(manifest, { plugin, version, publisher } = {}, { code = undefined, requireSignature = true } = {}) {
  const errors = [];
  const E = (c, path, message) => errors.push(issue(c, path, message));
  const vm = validateManifest(manifest);
  if (!vm.ok) { for (const m of vm.errors) E('E_MANIFEST', 'manifest', m); return { ok: false, errors, manifest: null }; }
  const m = vm.manifest;
  if (!plugin || !version || !publisher) { E('E_MISMATCH', 'entry', t('Katalog girdisi eksik')); return { ok: false, errors, manifest: m }; }
  if (m.id !== plugin.id) E('E_MISMATCH', 'manifest.id', t('Manifest kimliği ({got}) katalogdakinden ({want}) farklı', { got: m.id, want: plugin.id }));
  if (!publisher.prefixes.some((pf) => idMatchesPrefix(m.id, pf))) E('E_PREFIX', 'manifest.id', t('Eklenti kimliği {id}, yayımcının ({publisher}) öneklerinin ({prefixes}) altında değil', { id: m.id, publisher: publisher.id, prefixes: publisher.prefixes.join(', ') }));
  if (m.version !== version.version) E('E_MISMATCH', 'manifest.version', t('Manifest sürümü ({got}) katalogdakinden ({want}) farklı', { got: m.version, want: version.version }));
  if (m.apiVersion !== version.apiVersion) E('E_MISMATCH', 'manifest.apiVersion', t('Manifest API sürümü ({got}) katalogdakinden ({want}) farklı', { got: m.apiVersion, want: version.apiVersion }));
  const catPerms = version.permissions || [];
  if (!sameSet([...m.permissions], catPerms)) {
    const extra = m.permissions.filter((p) => !catPerms.includes(p)), missing = catPerms.filter((p) => !m.permissions.includes(p));
    E('E_PERM', 'manifest.permissions', t('Manifest izinleri katalogla uyuşmuyor (katalogda olmayan: {extra}; manifestte olmayan: {missing})', { extra: extra.join(', ') || '—', missing: missing.join(', ') || '—' }));
  }
  const catNet = version.network || [];
  if (!sameSet([...m.network], catNet)) E('E_NETWORK', 'manifest.network', t('Manifest ağ kökenleri katalogla uyuşmuyor'));
  if (code !== undefined && version.packageHash !== undefined && packageHash(manifest, code) !== version.packageHash) E('E_HASH', 'packageHash', t('Paket özeti katalogdaki "packageHash" ile eşleşmiyor'));
  if (m.signature) {
    let kid = null;
    try { kid = catalogKeyId(m.signature.publicKey); } catch { /* biçim hatası aşağıda */ }
    if (!kid || !publisher.keys.some((k) => k.keyid === kid)) E('E_SIGNER', 'manifest.signature', t('Paketi imzalayan anahtar yayımcının ({publisher}) katalogdaki anahtarlarından biri değil', { publisher: publisher.id }));
  } else if (requireSignature) E('E_SIGNER', 'manifest.signature', t('Mağaza paketi yayımcı anahtarıyla imzalı olmalı'));
  return { ok: errors.length === 0, errors, manifest: m };
}

/** İndirilen paket baytlarının katalogdaki boyut ve SHA-256 ile eşleşmesi. Dönüş: { ok, errors } */
export function checkPackageBytes(bytes, version) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const errors = [];
  if (b.length !== version.size) errors.push(issue('E_SIZE', 'size', t('Paket boyutu ({got}) katalogdakinden ({want}) farklı', { got: b.length, want: version.size })));
  else if (sha256Hex(b) !== version.sha256) errors.push(issue('E_HASH', 'sha256', t('Paketin SHA-256 özeti katalogla eşleşmiyor')));
  return { ok: errors.length === 0, errors };
}

