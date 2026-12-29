// Ü7 imzalı güncelleme kanalı: saf çekirdek (Electron'suz; testler ve tools/release-sign.mjs de kullanır).
// Ayrıntı: docs/features/guncelleme.md
//
// Biçim — tek dosyalık imzalı zarf (kanal başına, ör. https://<besleme>/stable.json):
//   { "schema": "voltcad-update-envelope/1", "alg": "Ed25519", "kid": "<anahtar kimliği>",
//     "payload": "<manifest JSON'unun base64'ü>", "sig": "<payload BAYTLARI üzerinde Ed25519 imzası, base64>" }
// Manifest (payload):
//   { "schema": "voltcad-update/1", "product": "voltcad-viewer", "channel": "stable" | "beta", "version": "0.9.0",
//     "origins"?: ["https://…"],   dosya adreslerinin kökenleri dışında YÖNLENDİRİLEBİLECEK indirme kökenleri (ör. GitHub Releases
//                                  → release-assets.githubusercontent.com); imzalıdır ve rıza penceresinde gösterilir
//     "released": ISO, "expires": ISO, "minVersion"?: "0.8.0", "notes"?: metin | {tr, en, …},
//     "files": [{ "platform": "win32"|"darwin"|"linux", "arch": "x64"|"arm64", "kind": "nsis"|"portable"|"zip"|"dmg"|"AppImage"|"deb",
//                 "name": "VoltCAD-Viewer-Setup-0.9.0-x64.exe", "url": "https://…", "size": bayt, "sha256": "hex" }] }
//
// Güvenlik kuralları:
//   - Algoritma SABİT Ed25519'dur; zarftaki "alg" yalnız doğrulanır, seçim yapmaz (RFC 8725 §3.1 "alg" karışıklığı).
//   - İmza yalnız gömülü güvenilir açık anahtarlarla (electron/update-keys.cjs) ve kid eşleşmesiyle doğrulanır.
//   - Süresi geçmiş manifest reddedilir (dondurma saldırısı); "expires" en çok MAX_VALID_DAYS ileride olabilir.
//   - Geri alma koruması: daha önce kabul edilmiş manifestten ESKİ tarihli (released) manifest reddedilir; yalnız
//     kurulu sürümden YENİ sürüm önerilir.
//   - İndirilen dosya boyut + SHA-256 ile denetlenir; adres yalnız https:// olabilir ve ana süreçte çıkış kapısının
//     izin listesinden geçmelidir (electron/ipc/update.cjs).
//   - Kendiliğinden indirme ya da kurulum YOK: her adım kullanıcının düğmesiyle başlar.
'use strict';

const ENVELOPE_SCHEMA = 'voltcad-update-envelope/1';
const MANIFEST_SCHEMA = 'voltcad-update/1';
const PRODUCT = 'voltcad-viewer';
const CHANNELS = Object.freeze(['stable', 'beta']);
const KINDS = Object.freeze(['nsis', 'portable', 'zip', 'dmg', 'AppImage', 'deb']);
const PLATFORMS = Object.freeze(['win32', 'darwin', 'linux']);
const ARCHS = Object.freeze(['x64', 'arm64']);
const MAX_ENVELOPE_BYTES = 256 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const MAX_VALID_DAYS = 90;
const MAX_ORIGINS = 8;
const DAY = 86400000;
/** Ed25519 SubjectPublicKeyInfo DER öneki (RFC 8410): ham 32 bayt açık anahtarın önüne eklenir */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

class UpdateError extends Error {
  constructor(code, message) { super(message); this.name = 'UpdateError'; this.code = code; }
}
const fail = (code, msg) => { throw new UpdateError(code, msg); };

// ---------------------------------------------------------------- sürüm karşılaştırma (SemVer 2.0 alt kümesi)
const SEMVER_RE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z.-]{1,64}))?$/;
function parseVersion(v) {
  const m = SEMVER_RE.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] };
}
/** a < b → -1, eşit → 0, a > b → 1; geçersiz sürüm → NaN */
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return NaN;
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  if (!x.pre.length && !y.pre.length) return 0;
  if (!x.pre.length) return 1; // 1.0.0 > 1.0.0-beta
  if (!y.pre.length) return -1;
  const n = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < n; i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (+p !== +q) return +p < +q ? -1 : 1; continue; }
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------- anahtarlar
/** Ham 32 bayt (base64) Ed25519 açık anahtarı → KeyObject */
function publicKeyFromRaw(crypto, b64) {
  const raw = Buffer.from(String(b64 || ''), 'base64');
  if (raw.length !== 32) fail('BAD_KEY', 'Ed25519 açık anahtarı 32 bayt olmalı');
  return crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}
/** KeyObject (açık ya da gizli) → ham 32 bayt açık anahtar (base64) */
function rawPublicKey(crypto, key) {
  const pub = key.type === 'private' ? crypto.createPublicKey(key) : key;
  const der = pub.export({ format: 'der', type: 'spki' });
  return Buffer.from(der.subarray(der.length - 32)).toString('base64');
}
/** Anahtar kimliği önerisi: açık anahtarın SHA-256 özetinin ilk 16 hex hanesi */
function keyIdOf(crypto, rawB64) {
  return crypto.createHash('sha256').update(Buffer.from(rawB64, 'base64')).digest('hex').slice(0, 16);
}
/** Güvenilir anahtar listesi: [{kid, publicKey (ham base64), notAfter?: ISO}] → Map(kid → {key, notAfter}) */
function loadTrustedKeys(crypto, list) {
  const out = new Map();
  for (const k of Array.isArray(list) ? list : []) {
    if (!k || typeof k.kid !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(k.kid)) continue;
    try { out.set(k.kid, { key: publicKeyFromRaw(crypto, k.publicKey), notAfter: k.notAfter ? Date.parse(k.notAfter) : null }); } catch { /* bozuk anahtar atlanır */ }
  }
  return out;
}

// ---------------------------------------------------------------- zarf: imzala / doğrula
/** payload (nesne ya da JSON metni) → imzalı zarf nesnesi. privateKey: KeyObject (Ed25519) */
function signEnvelope(crypto, payload, privateKey, kid) {
  if (!privateKey || privateKey.asymmetricKeyType !== 'ed25519') fail('BAD_KEY', 'Ed25519 gizli anahtarı gerekli');
  const bytes = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  const sig = crypto.sign(null, bytes, privateKey);
  return { schema: ENVELOPE_SCHEMA, alg: 'Ed25519', kid: String(kid), payload: bytes.toString('base64'), sig: sig.toString('base64') };
}

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/**
 * Zarfı doğrula ve manifesti döndür. envelope: metin | Uint8Array | nesne. keys: loadTrustedKeys sonucu.
 * @returns {{manifest: object, kid: string, payloadSha256: string}}
 */
function verifyEnvelope(crypto, envelope, keys, { now = Date.now() } = {}) {
  let env = envelope;
  if (env instanceof Uint8Array) env = Buffer.from(env).toString('utf8');
  if (typeof env === 'string') {
    if (env.length > MAX_ENVELOPE_BYTES) fail('TOO_BIG', 'Güncelleme bildirimi çok büyük');
    try { env = JSON.parse(env); } catch { fail('BAD_ENVELOPE', 'Güncelleme bildirimi JSON değil'); }
  }
  if (!env || typeof env !== 'object' || Array.isArray(env)) fail('BAD_ENVELOPE', 'Güncelleme bildirimi geçersiz');
  if (env.schema !== ENVELOPE_SCHEMA) fail('BAD_ENVELOPE', 'Güncelleme bildirimi biçimi tanınmıyor');
  if (env.alg !== 'Ed25519') fail('BAD_ALG', 'İmza algoritması Ed25519 değil');
  if (typeof env.payload !== 'string' || typeof env.sig !== 'string' || !B64_RE.test(env.payload) || !B64_RE.test(env.sig)) fail('BAD_ENVELOPE', 'İmza ya da içerik eksik');
  if (!(keys instanceof Map) || !keys.size) fail('NO_KEYS', 'Güvenilir güncelleme anahtarı yapılandırılmamış');
  const entry = keys.get(String(env.kid));
  if (!entry) fail('UNKNOWN_KEY', 'Bildirim tanınmayan bir anahtarla imzalanmış');
  if (entry.notAfter && now > entry.notAfter) fail('KEY_EXPIRED', 'İmza anahtarının süresi dolmuş');
  const bytes = Buffer.from(env.payload, 'base64');
  const sig = Buffer.from(env.sig, 'base64');
  let ok = false;
  try { ok = sig.length === 64 && crypto.verify(null, bytes, entry.key, sig); } catch { ok = false; }
  if (!ok) fail('BAD_SIGNATURE', 'Güncelleme bildiriminin imzası geçersiz');
  let manifest;
  try { manifest = JSON.parse(bytes.toString('utf8')); } catch { fail('BAD_MANIFEST', 'İmzalı içerik JSON değil'); }
  return { manifest: validateManifest(manifest, { now }), kid: String(env.kid), payloadSha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

const HEX64 = /^[0-9a-f]{64}$/;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,199}$/;
/** Manifest alanlarını denetler; temizlenmiş kopya döndürür (fazla alanlar atılır). */
function validateManifest(m, { now = Date.now() } = {}) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) fail('BAD_MANIFEST', 'Manifest nesne değil');
  if (m.schema !== MANIFEST_SCHEMA) fail('BAD_MANIFEST', 'Manifest biçimi tanınmıyor');
  if (m.product !== PRODUCT) fail('BAD_MANIFEST', 'Manifest başka bir ürüne ait');
  if (!CHANNELS.includes(m.channel)) fail('BAD_MANIFEST', 'Bilinmeyen kanal');
  if (!parseVersion(m.version)) fail('BAD_MANIFEST', 'Sürüm numarası geçersiz');
  if (m.minVersion != null && !parseVersion(m.minVersion)) fail('BAD_MANIFEST', 'En düşük sürüm geçersiz');
  const released = Date.parse(m.released), expires = Date.parse(m.expires);
  if (!Number.isFinite(released) || !Number.isFinite(expires)) fail('BAD_MANIFEST', 'Tarih alanları geçersiz');
  if (expires <= released || expires - released > MAX_VALID_DAYS * DAY) fail('BAD_MANIFEST', 'Geçerlilik süresi geçersiz');
  if (released > now + DAY) fail('BAD_MANIFEST', 'Yayın tarihi gelecekte');
  if (now > expires) fail('EXPIRED', 'Güncelleme bildiriminin süresi dolmuş');
  if (!Array.isArray(m.files) || !m.files.length || m.files.length > 64) fail('BAD_MANIFEST', 'Dosya listesi geçersiz');
  const files = m.files.map((f) => {
    if (!f || typeof f !== 'object') fail('BAD_MANIFEST', 'Dosya girdisi geçersiz');
    if (!PLATFORMS.includes(f.platform) || !ARCHS.includes(f.arch) || !KINDS.includes(f.kind)) fail('BAD_MANIFEST', 'Dosya platformu geçersiz');
    if (typeof f.name !== 'string' || !NAME_RE.test(f.name) || f.name.includes('..')) fail('BAD_MANIFEST', 'Dosya adı geçersiz');
    if (!Number.isInteger(f.size) || f.size <= 0 || f.size > MAX_FILE_BYTES) fail('BAD_MANIFEST', 'Dosya boyutu geçersiz');
    if (typeof f.sha256 !== 'string' || !HEX64.test(f.sha256)) fail('BAD_MANIFEST', 'SHA-256 özeti geçersiz');
    let u;
    try { u = new URL(String(f.url)); } catch { fail('BAD_MANIFEST', 'İndirme adresi geçersiz'); }
    if (u.protocol !== 'https:' || u.username || u.password) fail('BAD_MANIFEST', 'İndirme adresi https olmalı');
    return { platform: f.platform, arch: f.arch, kind: f.kind, name: f.name, url: u.href, size: f.size, sha256: f.sha256 };
  });
  const origins = [];
  if (m.origins != null) {
    if (!Array.isArray(m.origins) || m.origins.length > MAX_ORIGINS) fail('BAD_MANIFEST', 'İndirme kökenleri geçersiz');
    for (const o of m.origins) {
      let u = null;
      try { u = new URL(String(o)); } catch { /* aşağıda reddedilir */ }
      if (typeof o !== 'string' || !u || u.protocol !== 'https:' || u.origin !== o || o.includes('*')) fail('BAD_MANIFEST', 'İndirme kökeni yalın https kökeni olmalı');
      if (!origins.includes(o)) origins.push(o);
    }
  }
  let notes = '';
  if (typeof m.notes === 'string') notes = m.notes.slice(0, 20000);
  else if (m.notes && typeof m.notes === 'object') { notes = {}; for (const [k, v] of Object.entries(m.notes)) if (/^[a-z]{2}(-[A-Z]{2})?$/.test(k) && typeof v === 'string') notes[k] = v.slice(0, 20000); }
  return { schema: m.schema, product: m.product, channel: m.channel, version: m.version, minVersion: m.minVersion || null,
    released: new Date(released).toISOString(), expires: new Date(expires).toISOString(), notes, origins, files };
}

/** Bir dosyanın indirilebileceği kökenler: kendi adresi + manifestin imzalı yönlendirme kökenleri */
function downloadOrigins(manifest, file) {
  return [...new Set([new URL(file.url).origin, ...(manifest.origins || [])])];
}

/** Dosyanın SHA-256 özeti (akışla; ana süreci kilitlemez, dosyayı belleğe almaz) */
function hashFile(fs, crypto, file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

// ---------------------------------------------------------------- karar
/** Bu kurulum için uygun dosya: platform + mimari + paket türü (taşınabilir / AppImage ortam değişkeninden) */
function selectFile(manifest, { platform, arch, env = {} }) {
  const prefs = platform === 'win32' ? (env.PORTABLE_EXECUTABLE_DIR ? ['portable', 'zip'] : ['nsis'])
    : platform === 'darwin' ? ['dmg', 'zip']
      : platform === 'linux' ? (env.APPIMAGE ? ['AppImage'] : ['deb', 'AppImage']) : [];
  for (const kind of prefs) {
    const f = manifest.files.find((x) => x.platform === platform && x.arch === arch && x.kind === kind);
    if (f) return f;
  }
  return null;
}

/**
 * Doğrulanmış manifestten karar: {available, reason?, file?}
 * state.lastReleased: daha önce kabul edilen en yeni manifestin yayın zamanı (geri alma koruması)
 */
function decide(manifest, { current, channel, platform, arch, env = {}, state = {} }) {
  if (manifest.channel !== channel) return { available: false, reason: 'channel' };
  const last = state && state[channel] && Date.parse(state[channel].released);
  if (Number.isFinite(last) && Date.parse(manifest.released) < last) return { available: false, reason: 'rollback' };
  const cmp = compareVersions(manifest.version, current);
  if (!(cmp > 0)) return { available: false, reason: 'uptodate' };
  if (manifest.minVersion && compareVersions(current, manifest.minVersion) < 0) return { available: false, reason: 'minVersion' };
  const file = selectFile(manifest, { platform, arch, env });
  if (!file) return { available: false, reason: 'noFile' };
  return { available: true, file };
}

// ---------------------------------------------------------------- indirme (akış + SHA-256)
/**
 * Electron net.request ile indir; her yönlendirme allowedUrl'den geçer, boyut aşılırsa kesilir, sonunda özet denetlenir.
 * fs: node:fs, crypto: node:crypto. dest yazılmadan önce dest + '.part' kullanılır; hata olursa .part silinir.
 * @returns {Promise<{path, size, sha256}>}
 */
function downloadVerified({ net, fs, crypto, url, dest, size, sha256, allowedUrl, onProgress = () => {}, timeoutMs = 30 * 60000, idleMs = 60000, maxRedirects = 5 }) {
  return new Promise((resolve, reject) => {
    const part = dest + '.part';
    let done = false, hops = 0, got = 0, out = null, timer = null, idle = null, req = null;
    const hash = crypto.createHash('sha256');
    const rmPart = () => { try { fs.rmSync(part, { force: true }); } catch { /* yok */ } };
    // Yarım dosya silindikten SONRA hata bildirilir: dosya henüz açılıyorken kesilirse 'close'dan önce yeniden oluşurdu
    const cleanup = (then) => { const fin = () => { rmPart(); then(); }; if (!out || out.closed) fin(); else { out.once('close', fin); out.destroy(); } };
    const bad = (code, msg) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(idle); try { req && req.abort(); } catch { /* yok */ } cleanup(() => reject(new UpdateError(code, msg))); };
    // bağlantı koptu ama işletim sistemi hata vermedi (kablo çekildi, Wi-Fi değişti): idleMs boyunca veri gelmezse bırakılır
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => bad('NET', 'Sunucudan yanıt gelmiyor'), idleMs); idle.unref?.(); };
    if (!/^https:\/\//i.test(String(url)) || !allowedUrl(url)) { reject(new UpdateError('NOT_ALLOWED', 'İndirme adresi çıkış izin listesinde değil')); return; }
    try { req = net.request({ url, method: 'GET', redirect: 'manual', credentials: 'omit', useSessionCookies: false, cache: 'no-store' }); } catch (err) { reject(new UpdateError('NET', String(err && err.message || err))); return; }
    req.on('redirect', (_status, _m, next) => {
      if (++hops > maxRedirects) return bad('REDIRECTS', 'Çok fazla yönlendirme');
      if (!/^https:\/\//i.test(String(next)) || !allowedUrl(next)) return bad('NOT_ALLOWED', 'Yönlendirilen adres çıkış izin listesinde değil');
      req.followRedirect();
    });
    req.on('response', (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) return bad('HTTP', 'Sunucu yanıtı: HTTP ' + res.statusCode);
      try { out = fs.createWriteStream(part, { flags: 'w', mode: 0o600 }); } catch (err) { return bad('FS', String(err && err.message || err)); }
      out.on('error', (err) => bad('FS', String(err && err.message || err)));
      res.on('data', (c) => {
        if (done) return;
        alive();
        got += c.length;
        if (got > size) return bad('SIZE', 'İndirilen dosya bildirilen boyuttan büyük');
        hash.update(c);
        out.write(c);
        onProgress({ received: got, total: size });
      });
      res.on('end', () => {
        if (done) return;
        out.once('close', () => { // dosya kapandıktan sonra: açık dosyayı yeniden adlandırmak Windows'ta reddedilebilir
          if (done) return;
          const sum = hash.digest('hex');
          if (got !== size) return bad('SIZE', 'İndirilen dosyanın boyutu uyuşmuyor');
          if (sum !== sha256) return bad('HASH', 'İndirilen dosyanın SHA-256 özeti uyuşmuyor');
          try { fs.rmSync(dest, { force: true }); fs.renameSync(part, dest); } catch (err) { return bad('FS', String(err && err.message || err)); }
          done = true; clearTimeout(timer); clearTimeout(idle);
          resolve({ path: dest, size: got, sha256: sum });
        });
        out.end();
      });
      res.on('error', (err) => bad('NET', String(err && err.message || err)));
      res.on('aborted', () => bad('NET', 'Bağlantı koptu'));
    });
    req.on('error', (err) => bad('NET', String(err && err.message || err)));
    timer = setTimeout(() => bad('TIMEOUT', 'İndirme zaman aşımına uğradı'), timeoutMs);
    if (timer.unref) timer.unref();
    alive();
    req.end();
  });
}

// ---------------------------------------------------------------- SHA256SUMS
/** GNU coreutils biçimi ("<hex>  <ad>"), adlara göre sıralı */
function formatSums(entries) {
  return entries.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((e) => `${e.sha256}  ${e.name}`).join('\n') + '\n';
}
function parseSums(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!m || m[2].includes('/') || m[2].includes('\\') || m[2].includes('..')) throw new UpdateError('BAD_SUMS', 'SHA256SUMS satırı geçersiz: ' + line.slice(0, 120));
    out.push({ sha256: m[1], name: m[2] });
  }
  return out;
}

/** Sürüm dosyası adı → {platform, arch, kind} (package.json artifactName desenleri) ya da null */
function classifyArtifact(name) {
  const arch = /arm64/.test(name) ? 'arm64' : /x64|amd64|x86_64/.test(name) ? 'x64' : null;
  if (!arch) return null;
  if (/-Setup-.*\.exe$/i.test(name)) return { platform: 'win32', arch, kind: 'nsis' };
  if (/-Portable-.*\.exe$/i.test(name)) return { platform: 'win32', arch, kind: 'portable' };
  if (/-win\.zip$/i.test(name)) return { platform: 'win32', arch, kind: 'zip' };
  if (/\.dmg$/i.test(name)) return { platform: 'darwin', arch, kind: 'dmg' };
  if (/-mac\.zip$/i.test(name)) return { platform: 'darwin', arch, kind: 'zip' };
  if (/\.AppImage$/.test(name)) return { platform: 'linux', arch, kind: 'AppImage' };
  if (/\.deb$/i.test(name)) return { platform: 'linux', arch, kind: 'deb' };
  return null;
}

module.exports = {
  ENVELOPE_SCHEMA, MANIFEST_SCHEMA, PRODUCT, CHANNELS, KINDS, PLATFORMS, ARCHS, MAX_ENVELOPE_BYTES, MAX_FILE_BYTES, MAX_VALID_DAYS,
  UpdateError, parseVersion, compareVersions,
  publicKeyFromRaw, rawPublicKey, keyIdOf, loadTrustedKeys,
  signEnvelope, verifyEnvelope, validateManifest, selectFile, decide, downloadVerified, downloadOrigins, hashFile,
  formatSums, parseSums, classifyArtifact,
};
