// Eklenti mağazası istemcisi — saf mantık (DOM yok; ağ YALNIZ enjekte edilen çıkış kapısıyla). Ayrıntı:
// docs/features/eklenti-magazasi.md "Mağaza istemcisi". Geçmiş ve geri alma: src/store/history.js.
//
// Görev: güven üst verisini ve katalogu indirmek, doğrulamak (store-trust verifyRepository), uyumlu sürümü çözmek,
// paketi indirip doğrulamak (boyut, SHA-256, manifest ↔ katalog, yayımcı imzası, iptal), kurulum / güncelleme / geri
// alma planı çıkarmak ve geçmişi tutmak. Eklentiyi YÜKLEMEZ: dönen {manifest, code} plugin-host'a çağıran (store-ui,
// store-electron) verir; yükleme kararı decideLoad'dadır.
//
// Gizlilik (KVKK, plan §6 K-S5 ve K-P1): çevrimiçi katalog denetimi VARSAYILAN KAPALI. enabled() false iken ya da çıkış
// kapısında hedefin rızası yokken HİÇBİR istek yapılmaz (rıza istemcinin içinde sorulmaz; arayüz sorar). Bütün istekler
// egress-gate'ten (src/privacy/egress.js) geçer, iki hedefle: 'store.catalog' (katalog kökeni) ve 'store.packages'
// (katalog kökeni + doğrulanmış katalogdaki paket kökenleri). İstekler GET'tir, gövde taşımaz; çizim verisi gönderilmez.
// Otomatik güncelleme YOKTUR: checkUpdates yalnız bildirir, güncelleme kullanıcı onayıyla update() ile yapılır.
//
// HTTP (RFC 9110, RFC 9111): timestamp isteği koşulludur (If-None-Match / If-Modified-Since, RFC 9110 §13.1.2–13.1.3);
// 304 Not Modified (RFC 9110 §15.4.5) gelince saklanan kopya YENİDEN doğrulanır (süre geçmişse dondurma saldırısı olarak
// reddedilir). Ara önbellek bayat kopya vermesin diye "Cache-Control: no-cache" gönderilir (RFC 9111 §5.2.1.4). Boyut
// sınırı önce Content-Length'e (RFC 9110 §8.6) göre, sonra okunan bayta göre uygulanır; yönlendirme varsayılan olarak
// izlenmez (redirect: 'error').
//
// TUF istemci iş akışı (TUF 1.0.x §5): kök zinciri (N+1, N+2 … 404'e dek) → timestamp → katalog. Doğrulama sırası ve
// kalıcılık kuralları verifyRepository'dedir; kök ve durum tek atomik yazımla saklanır.
import { canonicalJson, sha256Hex, parsePluginPackage, checkSignature, SUPPORTED_API_VERSIONS } from '../plugin-host.js';
import { verifyRepository, revocationStatus, readTrustJson, DEFAULT_VERIFIERS, TRUST_LIMITS, isExpired } from './trust.js';
import { selectTrustAnchor, pinnedRoot } from './root-keys.js';
import { CATALOG_LIMITS, catalogDigest, catalogKeyId, checkPackageBytes, checkManifestAgainstEntry, checkVersionCompat,
  selectCompatibleVersion, parseRfc3339 } from './catalog.js';
import * as semver from './semver.js';
import { emptyHistory, normHistory, installedRecord, recordInstall, recordRollback, recordRemove, referencedPackages,
  permissionDiff, planRollback as historyPlanRollback } from './history.js';
import { t } from '../i18n.js';

export { permissionDiff };

/** Çıkış kapısı hedef kimlikleri */
export const STORE_TARGETS = Object.freeze({ catalog: 'store.catalog', packages: 'store.packages' });
/** İndirme sınırları (bayt). Katalog sınırı katalog biçiminin metin sınırıyla aynıdır; paket sınırı katalogdaki "size". */
export const STORE_LIMITS = Object.freeze({
  rootBytes: 512 * 1024, timestampBytes: 64 * 1024, catalogBytes: CATALOG_LIMITS.textBytes, rootChain: TRUST_LIMITS.rootChain,
});
/**
 * Depo düzeni (taban adrese göre göreli yollar). TUF'taki "N.root.json" adlandırması; katalog tek dosyadır, sürümünü ve
 * özetini timestamp sabitler. store-publisher-tools'un ürettiği düzenle aynı olmalı (doğrulanmalı: K-S1 kesinleşince).
 */
export const DEFAULT_LAYOUT = Object.freeze({
  root: (n) => `${n}.root.json`,
  timestamp: () => 'timestamp.json',
  catalog: () => 'catalog.json',
});
/** Kalıcı depolama anahtarları */
export const STORAGE_KEYS = Object.freeze({ trust: 'store.trust', cache: 'store.cache', history: 'store.history' });
/** Onay adları (plan.requires) */
export const CONFIRMATIONS = Object.freeze(['permissions', 'publisher', 'downgrade']);

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const issue = (code, path, message) => Object.freeze({ code, path, message });
const enc = new TextEncoder();

/** İstemci hatası (yalnız programlama / yapılandırma hatalarında fırlatılır; beklenen ret sonuç nesnesiyle döner) */
export class StoreError extends Error {
  constructor(code, message) { super(message); this.name = 'StoreError'; this.code = code; }
}

// ---------------------------------------------------------------- adres ve hedefler

/**
 * Mağaza taban adresi: HTTPS (ya da yerel deneme için loopback http), kimlik bilgisi / sorgu / parça yok, "/" ile biter.
 * Dönüş: normalleştirilmiş href ya da null.
 */
export function normBaseUrl(url) {
  let u;
  try { u = new URL(String(url ?? '')); } catch { return null; }
  const loop = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loop))) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.href;
}

const originOf = (href) => { try { return new URL(href).origin; } catch { return null; } };

/** Katalog hedefi (egress-gate registerEgressTarget tanımı) */
export function catalogTargetSpec(baseUrl) {
  const b = normBaseUrl(baseUrl);
  if (!b) throw new StoreError('E_CONFIG', t('Geçersiz mağaza adresi: {url}', { url: String(baseUrl ?? '').slice(0, 120) }));
  return {
    id: STORE_TARGETS.catalog, label: t('Eklenti mağazası kataloğu'), origins: [originOf(b)], kind: 'store', scope: 'global',
    purpose: t('İmzalı eklenti kataloğunu ve güven üst verisini indirir. Çizim ya da proje verisi gönderilmez.'),
  };
}

/** Paket hedefi: katalog kökeni + verilen paket kökenleri (sıralı, tekil) */
export function packageTargetSpec(baseUrl, origins = []) {
  const b = normBaseUrl(baseUrl);
  if (!b) throw new StoreError('E_CONFIG', t('Geçersiz mağaza adresi: {url}', { url: String(baseUrl ?? '').slice(0, 120) }));
  const set = new Set([originOf(b)]);
  for (const o of origins) { const x = originOf(o); if (x && x.startsWith('https://')) set.add(x); }
  return {
    id: STORE_TARGETS.packages, label: t('Eklenti mağazası paketleri'), origins: [...set].sort(), kind: 'store', scope: 'global',
    purpose: t('Seçtiğiniz eklentinin paketini indirir. Çizim ya da proje verisi gönderilmez.'),
  };
}

/** Doğrulanmış katalog dizinindeki paket kökenleri (sıralı, tekil) */
export function packageOrigins(index) {
  const set = new Set();
  for (const pl of index?.plugins?.values?.() || []) for (const ve of pl.versions || []) { const o = originOf(ve.url); if (o) set.add(o); }
  return [...set].sort();
}

// ---------------------------------------------------------------- HTTP yardımcıları

/** Yanıt başlığı (fetch Headers, düz nesne ya da yok) — büyük/küçük harf duyarsız */
export function getHeader(res, name) {
  const h = res?.headers;
  if (!h) return null;
  if (typeof h.get === 'function') { const v = h.get(name); return v == null ? null : String(v); }
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === want) return v == null ? null : String(v);
  return null;
}

/**
 * Yanıt gövdesini en çok max bayt oku. Sıra: Content-Length (fazlaysa hiç okunmaz) → akış (sınır aşılınca kesilir) →
 * arrayBuffer → ham gövde (masaüstü taşıması {body: Uint8Array}). Dönüş: { ok, bytes } | { ok: false, code: 'E_SIZE', got }
 */
export async function readLimited(res, max) {
  const cl = getHeader(res, 'content-length');
  if (cl != null && /^\d+$/.test(cl.trim()) && Number(cl) > max) {
    try { await res.body?.cancel?.(); } catch { /* yok say */ }
    return { ok: false, code: 'E_SIZE', got: Number(cl) };
  }
  const body = res?.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) { try { await reader.cancel(); } catch { /* yok say */ } return { ok: false, code: 'E_SIZE', got: total }; }
      parts.push(value);
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.byteLength; }
    return { ok: true, bytes: out };
  }
  let bytes;
  if (typeof res?.arrayBuffer === 'function') bytes = new Uint8Array(await res.arrayBuffer());
  else if (body instanceof Uint8Array) bytes = body;
  else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
  else if (typeof body === 'string') bytes = enc.encode(body);
  else if (body == null) bytes = new Uint8Array(0);
  else return { ok: false, code: 'E_FORMAT', got: 0 };
  if (bytes.length > max) return { ok: false, code: 'E_SIZE', got: bytes.length };
  return { ok: true, bytes };
}

/** Önbellek kaydı için koşullu istek başlıkları (RFC 9110 §13.1.2 If-None-Match, §13.1.3 If-Modified-Since) */
export function conditionalHeaders(entry) {
  const h = {};
  if (entry?.etag) h['If-None-Match'] = entry.etag;
  if (entry?.lastModified) h['If-Modified-Since'] = entry.lastModified;
  return h;
}

const decodeText = (bytes) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; } };

// ---------------------------------------------------------------- kurulum planı (saf)

const revokedSet = (revocations) => new Set(Array.isArray(revocations?.versions) ? revocations.versions : []);

/**
 * Kurulum / güncelleme planı (ağ yok). index: doğrulanmış katalog dizini (validateCatalog / verifyRepository index'i).
 *   version: belirli sürüm (verilmezse en yüksek uyumlu sürüm); installed: kurulu kayıt (history) | null;
 *   revocations: { versions, keys } (birleştirilmiş iptaller).
 * Dönüş: { ok, errors, warnings, id, plugin, publisher, version (katalog sürüm girdisi), from, diff, publisherChanged,
 *          downgrade, requires[], digest, rejected }
 *   requires: 'permissions' (yeni izin / ağ kökeni; ilk kurulumda bütün izinler), 'publisher' (yayımcı değişti — AYRI onay),
 *             'downgrade' (kurulu sürümden eski sürüm kuruluyor).
 *   digest: planın özeti; onay bu özete bağlanır (onay gösterildikten sonra katalog değişirse eski onay geçmez).
 */
export function planInstall(index, id, { version = null, appVersion, apiVersions = SUPPORTED_API_VERSIONS, includePrerelease = false, installed = null, revocations = null } = {}) {
  const errors = [], warnings = [];
  const base = { ok: false, errors, warnings, id, plugin: null, publisher: null, version: null, from: installed, diff: null, publisherChanged: false, downgrade: false, requires: [], digest: null, rejected: [] };
  if (!index?.plugins) { errors.push(issue('E_NO_CATALOG', 'catalog', t('Doğrulanmış katalog yok'))); return base; }
  const plugin = index.plugins.get(id);
  if (!plugin) { errors.push(issue('E_NOT_FOUND', 'id', t('Katalogda böyle bir eklenti yok: {id}', { id: String(id).slice(0, 80) }))); return base; }
  const publisher = index.publishers.get(plugin.publisher) || null;
  if (!publisher) { errors.push(issue('E_PUBLISHER', 'publisher', t('Yayımcı katalogda yok: {publisher}', { publisher: plugin.publisher }))); return { ...base, plugin }; }
  const revoked = revokedSet(revocations);
  const opts = { appVersion, apiVersions, includePrerelease, revoked, pluginId: id };
  let ve = null, rejected = [];
  if (version != null) {
    ve = (plugin.versions || []).find((v) => semver.valid(v.version) && semver.valid(version) && semver.eq(v.version, version)) || null;
    if (!ve) { errors.push(issue('E_NOT_FOUND', 'version', t('Katalogda {id}@{version} yok', { id, version: String(version) }))); return { ...base, plugin, publisher }; }
    // açıkça istenen sürümde ön sürüm kabul edilir; geri çekilmiş ve iptal edilmiş sürüm yine reddedilir
    const c = checkVersionCompat(ve, { ...opts, includePrerelease: true });
    if (!c.ok) {
      rejected = [{ version: ve.version, reasons: c.reasons }];
      const isRev = c.reasons.some((r) => r.code === 'revoked');
      errors.push(issue(isRev ? 'E_REVOKED' : 'E_INCOMPATIBLE', 'version', c.reasons.map((r) => r.message).join('; ')));
      return { ...base, plugin, publisher, version: ve, rejected };
    }
  } else {
    const s = selectCompatibleVersion(plugin, opts);
    ve = s.version; rejected = s.rejected;
    if (!ve) { errors.push(issue('E_INCOMPATIBLE', 'version', t('{id} için bu VoltCAD sürümüne uyumlu sürüm yok', { id }))); return { ...base, plugin, publisher, rejected }; }
  }
  if (installed && installed.version === ve.version && installed.sha256 === ve.sha256) {
    errors.push(issue('E_ALREADY', 'version', t('{id}@{version} zaten kurulu', { id, version: ve.version })));
    return { ...base, plugin, publisher, version: ve, rejected };
  }
  const diff = permissionDiff(installed, ve);
  const publisherChanged = !!installed && installed.publisher !== plugin.publisher;
  const downgrade = !!installed && semver.lt(ve.version, installed.version);
  const requires = [];
  if (diff.escalated) requires.push('permissions');
  if (publisherChanged) requires.push('publisher');
  if (downgrade) requires.push('downgrade');
  if (diff.readAndNetwork) warnings.push(issue('W_READ_NETWORK', 'permissions', t('Bu eklenti çizimi okuyabilir ve ağa çıkabilir: izinli kökenlere çizim verisi gönderebilir')));
  if (ve.yanked) warnings.push(issue('W_YANKED', 'version', t('Yayımcı bu sürümü geri çekti')));
  const digest = sha256Hex(canonicalJson({
    id, version: ve.version, sha256: ve.sha256, size: ve.size, publisher: plugin.publisher,
    permissions: [...ve.permissions].sort(), network: [...(ve.network || [])].sort(), from: installed ? installed.version : null,
  }));
  return { ok: true, errors, warnings, id, plugin, publisher, version: ve, from: installed, diff, publisherChanged, downgrade, requires, digest, rejected };
}

/**
 * Planın eksik onayları. confirm: { plan: digest, permissions?: true, publisher?: true, downgrade?: true }.
 * Özet eşleşmezse (eski plan) gereken bütün onaylar eksik sayılır. Dönüş: eksik onay adları.
 */
export function missingConfirmations(plan, confirm = {}) {
  const req = plan?.requires || [];
  if (!req.length) return [];
  if (!isObj(confirm) || confirm.plan !== plan.digest) return req.slice();
  return req.filter((r) => confirm[r] !== true);
}

// ---------------------------------------------------------------- bellek içi depolar (sınama ve web yedeği)

/** Anahtar-değer deposu: async get(key) / set(key, value). Değerler JSON kopyasıyla saklanır. */
export function createMemoryStorage(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    async get(key) { return m.has(key) ? JSON.parse(m.get(key)) : null; },
    async set(key, value) { m.set(key, JSON.stringify(value)); },
    dump() { return Object.fromEntries([...m].map(([k, v]) => [k, JSON.parse(v)])); },
  };
}
/** Paket deposu (SHA-256 → bayt): async get / put / delete */
export function createMemoryPackageStore() {
  const m = new Map();
  return {
    async get(sha) { const b = m.get(sha); return b ? b.slice() : null; },
    async put(sha, bytes) { m.set(sha, new Uint8Array(bytes)); },
    async delete(sha) { m.delete(sha); },
    keys: () => [...m.keys()],
  };
}

// ---------------------------------------------------------------- istemci

/**
 * Mağaza istemcisi.
 *   baseUrl      mağaza taban adresi (K-S1 kararı bekleniyor; varsayılan YOK)
 *   appVersion   VoltCAD sürümü (SemVer, zorunlu); apiVersions: desteklenen eklenti API sürümleri
 *   egress       çıkış kapısı: { send(req) → yanıt, register?(spec) → kaldır, hasConsent?(id) → bool }
 *                (createEgressGate örneği ya da ext-api egressSend / registerEgressTarget / getEgressGate sarmalayıcısı)
 *   enabled      () → bool: "çevrimiçi katalog denetimi" ayarı (K-S5, varsayılan KAPALI)
 *   storage      async get/set anahtar-değer deposu (güven durumu, önbellek, geçmiş)
 *   packages     async get/put/delete paket deposu (SHA-256 → bayt; geri alma için)
 *   pinned       sabitlenmiş kök (root-keys pinnedRoot()); imported: içe aktarılan kök ya da onu veren (async) işlev
 *   verifiers    Ed25519 doğrulayıcıları (trust DEFAULT_VERIFIERS; masaüstü ana süreci nodeVerifier)
 *   layout       depo düzeni (DEFAULT_LAYOUT); conditional: koşullu timestamp isteği (varsayılan true)
 *   followRedirects  paket ve üst veri isteğinde yönlendirme izlensin mi (varsayılan false)
 */
export function createStoreClient(opts = {}) {
  const {
    appVersion, apiVersions = SUPPORTED_API_VERSIONS, egress, enabled = () => false,
    storage = createMemoryStorage(), packages = createMemoryPackageStore(), pinned = pinnedRoot(), imported = null,
    verifiers = DEFAULT_VERIFIERS, now = () => Date.now(), layout = DEFAULT_LAYOUT, conditional = true, followRedirects = false,
    limits = STORE_LIMITS,
  } = opts;
  const baseUrl = normBaseUrl(opts.baseUrl);
  if (!baseUrl) throw new StoreError('E_CONFIG', t('Geçersiz mağaza adresi: {url}', { url: String(opts.baseUrl ?? '').slice(0, 120) }));
  if (!semver.valid(appVersion)) throw new StoreError('E_CONFIG', t('Uygulama sürümü SemVer değil: {version}', { version: JSON.stringify(appVersion) }));
  if (!egress || typeof egress.send !== 'function') throw new StoreError('E_CONFIG', t('Mağaza istemcisi çıkış kapısı olmadan çalışmaz'));

  const S = {
    loaded: false, trust: null, cache: null, history: emptyHistory(),
    index: null, catalog: null, stale: false, lastErrors: [], requests: 0, packageOrigins: [],
  };
  const unreg = new Map();
  let queue = Promise.resolve();
  /** İşlemleri sıraya koy (aynı anda iki yazım olmasın) */
  const exclusive = (fn) => { const p = queue.then(fn, fn); queue = p.then(() => undefined, () => undefined); return p; };

  const fail = (code, message, extra = {}) => ({ ok: false, code, errors: [issue(code, extra.path || '$', message)], ...extra });
  const failErrors = (code, errors, extra = {}) => ({ ok: false, code, errors, ...extra });

  function registerTarget(spec) {
    if (typeof egress.register !== 'function') return;
    const key = JSON.stringify(spec);
    const prev = unreg.get(spec.id);
    if (prev?.key === key) return;
    try { prev?.off?.(); } catch { /* yok say */ }
    unreg.set(spec.id, { key, off: egress.register(spec) });
  }
  const catSpec = catalogTargetSpec(baseUrl);
  const pkgSpec = () => packageTargetSpec(baseUrl, S.packageOrigins);
  registerTarget(catSpec);
  registerTarget(pkgSpec());
  const consentFor = (id) => (typeof egress.hasConsent === 'function' ? !!egress.hasConsent(id) : false);
  const isEnabled = () => { try { return !!enabled(); } catch { return false; } };

  /** Tek istek: kapıdan geçer, sayılır. Dönüş: yanıt; kapı / ağ hatası StoreError('E_EGRESS'). */
  async function request(target, url, headers = {}, summary = '') {
    S.requests++;
    try {
      return await egress.send({ target, url, method: 'GET', headers, summary, redirect: followRedirects ? 'follow' : 'error' });
    } catch (err) {
      throw Object.assign(new StoreError('E_EGRESS', t('Mağaza isteği gönderilemedi: {message}', { message: String(err?.message || err) })), { egressCode: err?.code || null });
    }
  }

  /** Üst veri dosyası indir. Dönüş: { status: 'ok' | 'not-modified' | 'not-found', bytes?, entry? } ya da StoreError */
  async function fetchMeta(rel, max, { cacheEntry = null, allowMissing = false } = {}) {
    const url = new URL(rel, baseUrl).href;
    const headers = { 'Cache-Control': 'no-cache', ...(conditional && cacheEntry ? conditionalHeaders(cacheEntry) : {}) };
    const res = await request(STORE_TARGETS.catalog, url, headers, t('Mağaza üst verisi: {file}', { file: rel }));
    const status = Number(res?.status) || 0;
    if (status === 304) {
      if (!cacheEntry) throw new StoreError('E_HTTP', t('{file}: sunucu 304 döndü ama saklanan kopya yok', { file: rel }));
      return { status: 'not-modified' };
    }
    if (allowMissing && (status === 404 || status === 410)) return { status: 'not-found' };
    if (status < 200 || status > 299) throw new StoreError('E_HTTP', t('{file}: HTTP {status}', { file: rel, status }));
    const r = await readLimited(res, max);
    if (!r.ok) throw new StoreError(r.code, r.code === 'E_SIZE' ? t('{file}: yanıt sınırı aşıyor ({got} > {max} bayt)', { file: rel, got: r.got, max }) : t('{file}: yanıt okunamadı', { file: rel }));
    return { status: 'ok', bytes: r.bytes, entry: { etag: getHeader(res, 'etag'), lastModified: getHeader(res, 'last-modified') } };
  }

  const resolveImported = async () => (typeof imported === 'function' ? await imported() : imported);
  async function anchor() {
    const st = S.trust?.root && S.trust?.anchorDigest ? { root: S.trust.root, anchorDigest: S.trust.anchorDigest } : null;
    return selectTrustAnchor({ pinned, imported: await resolveImported(), stored: st, verifiers });
  }
  /** Çapaya ait doğrulama durumu (çapa değiştiyse yalnız iptaller korunur: liste yalnız büyür) */
  const stateFor = (an) => {
    if (S.trust && S.trust.anchorDigest === an.anchorDigest && isObj(S.trust.state)) return S.trust.state;
    const rev = S.trust?.state?.revocations;
    return rev ? { revocations: rev } : {};
  };

  function setIndex(res, { stale = false } = {}) {
    S.index = res.index; S.catalog = res.catalog; S.stale = stale;
    S.packageOrigins = packageOrigins(res.index);
    registerTarget(pkgSpec());
  }
  async function persistHistory(h, dropped = null) {
    await storage.set(STORAGE_KEYS.history, h);
    const before = dropped || new Set();
    S.history = h;
    const keep = referencedPackages(h);
    for (const sha of before) if (!keep.has(sha)) { try { await packages.delete(sha); } catch { /* yok say */ } }
  }

  /**
   * Kalıcı durumu oku ve saklanan katalogu AĞSIZ yeniden doğrula. Süresi geçmişse katalog yalnız görüntüleme içindir
   * (stale: true; yeni kurulum ve güncelleme engellenir). Dönüş: status()
   */
  async function load() {
    return exclusive(async () => {
      S.trust = await storage.get(STORAGE_KEYS.trust);
      S.cache = await storage.get(STORAGE_KEYS.cache);
      S.history = normHistory(await storage.get(STORAGE_KEYS.history));
      S.loaded = true;
      S.lastErrors = [];
      if (S.trust && S.cache?.timestamp?.text && S.cache?.catalog?.text) {
        const an = await anchor();
        if (an.ok && S.cache.anchorDigest === an.anchorDigest) {
          const args = { trustedRoot: an.root, rootChain: [], timestamp: S.cache.timestamp.text, catalog: S.cache.catalog.text, state: stateFor(an), verifiers };
          const r = await verifyRepository({ ...args, now: now() });
          if (r.ok) setIndex(r);
          else {
            S.lastErrors = r.errors;
            // yalnız süre dolmuşsa: son başarılı doğrulama anındaki hâliyle görüntüle (kurulum yok)
            const onlyExpired = r.errors.length && r.errors.every((e) => e.code === 'E_EXPIRED');
            if (onlyExpired && Number.isFinite(S.trust.verifiedAt)) {
              const r2 = await verifyRepository({ ...args, now: S.trust.verifiedAt });
              if (r2.ok) setIndex(r2, { stale: true });
            }
          }
        } else if (!an.ok) S.lastErrors = an.errors;
      }
      return status();
    });
  }
  const ensureLoaded = async () => { if (!S.loaded) await load(); };

  /**
   * Çevrimiçi yenileme (TUF §5): kök zinciri → timestamp (koşullu) → katalog → doğrulama → tek yazımla kalıcılık.
   * enabled() false ya da katalog hedefinin rızası yoksa İSTEK YAPILMAZ.
   * Dönüş: { ok, code?, errors, warnings, catalogVersion, notModified, requests (bu çağrıdaki istek sayısı), updates }
   */
  async function refresh() {
    await ensureLoaded();
    return exclusive(async () => {
      const startReq = S.requests;
      const done = (r) => ({ ...r, requests: S.requests - startReq });
      if (!isEnabled()) return done(fail('E_DISABLED', t('Çevrimiçi katalog denetimi kapalı (Ayarlar → Gizlilik)')));
      registerTarget(catSpec);
      if (!consentFor(STORE_TARGETS.catalog)) return done(fail('E_NO_CONSENT', t('Eklenti mağazası kataloğu için rıza verilmedi; istek yapılmadı'), { target: catSpec }));
      const an = await anchor();
      if (!an.ok) { S.lastErrors = an.errors; return done(failErrors('E_NO_ROOT', an.errors)); }
      const cache = S.cache && S.cache.anchorDigest === an.anchorDigest ? S.cache : null;
      // üst veri METİN olarak doğrulanır (katı UTF-8; bozuk kodlama E_FORMAT)
      const asText = (bytes, rel) => { const s = decodeText(bytes); if (s == null) throw new StoreError('E_FORMAT', t('{file}: geçerli UTF-8 değil', { file: rel })); return s; };
      let rootChain = [], tsText = null, catText = null, tsEntry = null, catEntry = null, notModified = false;
      try {
        for (let n = an.root.version + 1, i = 0; i < limits.rootChain; n++, i++) {
          const rel = layout.root(n);
          const r = await fetchMeta(rel, limits.rootBytes, { allowMissing: true });
          if (r.status === 'not-found') break;
          rootChain.push(asText(r.bytes, rel));
        }
        const tsRel = layout.timestamp();
        const ts = await fetchMeta(tsRel, limits.timestampBytes, { cacheEntry: cache?.timestamp || null });
        if (ts.status === 'not-modified') { tsText = cache.timestamp.text; tsEntry = cache.timestamp; notModified = true; }
        else { tsText = asText(ts.bytes, tsRel); tsEntry = { ...ts.entry, text: tsText }; }
        // timestamp'ın gösterdiği özet saklanan katalogla aynıysa katalog yeniden indirilmez (doğrulama yine yapılır)
        const tsParsed = readTrustJson(tsText);
        let cachedDigest = null;
        if (cache?.catalog?.text) { const cp = readTrustJson(cache.catalog.text); if (cp.ok) { try { cachedDigest = catalogDigest(cp.value); } catch { cachedDigest = null; } } }
        const wantDigest = tsParsed.ok ? tsParsed.value?.catalog?.digest : null;
        if (cachedDigest && wantDigest && cachedDigest === wantDigest) { catText = cache.catalog.text; catEntry = cache.catalog; }
        else {
          const catRel = layout.catalog(tsParsed.ok ? tsParsed.value?.catalog?.catalogVersion : null);
          const cat = await fetchMeta(catRel, limits.catalogBytes);
          catText = asText(cat.bytes, catRel); catEntry = { ...cat.entry, text: catText };
          notModified = false;
        }
      } catch (err) {
        if (!(err instanceof StoreError)) throw err;
        S.lastErrors = [issue(err.code, '$', err.message)];
        return done({ ...fail(err.code, err.message), egressCode: err.egressCode || null });
      }
      const res = await verifyRepository({ trustedRoot: an.root, rootChain, timestamp: tsText, catalog: catText, state: stateFor(an), now: now(), verifiers });
      // kök ve durum BİRLİKTE, tek yazımla (verifyRepository kalıcılık kuralı); hata olsa da kök zinciri ilerlemesi saklanır
      if (res.root) {
        const tsExp = res.ok ? parseRfc3339(readTrustJson(tsText).value.expires) : null;
        const trust = {
          anchorDigest: an.anchorDigest, root: res.root, state: res.state,
          verifiedAt: res.ok ? now() : S.trust?.anchorDigest === an.anchorDigest ? S.trust.verifiedAt ?? null : null,
          timestampExpires: res.ok ? tsExp : S.trust?.anchorDigest === an.anchorDigest ? S.trust.timestampExpires ?? null : null,
          catalogExpires: res.ok ? parseRfc3339(res.catalog.expires) : S.trust?.anchorDigest === an.anchorDigest ? S.trust.catalogExpires ?? null : null,
        };
        await storage.set(STORAGE_KEYS.trust, trust);
        S.trust = trust;
      }
      if (!res.ok) {
        S.lastErrors = res.errors;
        return done({ ...failErrors(res.errors[0]?.code || 'E_VERIFY', res.errors), warnings: res.warnings });
      }
      if (tsEntry && catEntry) {
        const c = { anchorDigest: an.anchorDigest, timestamp: tsEntry, catalog: catEntry };
        await storage.set(STORAGE_KEYS.cache, c);
        S.cache = c;
      }
      setIndex(res);
      S.lastErrors = [];
      return done({ ok: true, errors: [], warnings: res.warnings, catalogVersion: res.catalog.catalogVersion, notModified, rotated: res.rotated, updates: updatesNow() });
    });
  }

  const revocations = () => S.trust?.state?.revocations || { versions: [], keys: [] };
  /** Katalog yeni kurulum için yeterince taze mi: doğrulanmış, timestamp ve katalog süresi dolmamış */
  function freshness() {
    const n = now();
    if (!S.index) return { fresh: false, reason: 'E_NO_CATALOG' };
    if (S.stale) return { fresh: false, reason: 'E_STALE' };
    const te = S.trust?.timestampExpires, ce = S.trust?.catalogExpires;
    if (!Number.isFinite(te) || n >= te || !Number.isFinite(ce) || n >= ce) return { fresh: false, reason: 'E_STALE' };
    return { fresh: true, reason: null };
  }
  /** Kurulu kayıtların en yüksek katalog sürümü (daha eski katalogla kurulum engellenir) */
  const maxInstalledCatalog = () => Math.max(0, ...Object.values(S.history.installed).map((r) => r.catalogVersion || 0));

  function status() {
    const f = freshness();
    return {
      enabled: isEnabled(), consent: { catalog: consentFor(STORE_TARGETS.catalog), packages: consentFor(STORE_TARGETS.packages) },
      verified: !!S.index, stale: !f.fresh && !!S.index, fresh: f.fresh,
      catalogVersion: S.catalog?.catalogVersion ?? null, verifiedAt: S.trust?.verifiedAt ?? null,
      timestampExpires: S.trust?.timestampExpires ?? null, catalogExpires: S.trust?.catalogExpires ?? null,
      errors: S.lastErrors.slice(), requests: S.requests, baseUrl,
    };
  }

  function plan(id, o = {}) {
    return planInstall(S.index, id, { appVersion, apiVersions, installed: installedRecord(S.history, id), revocations: revocations(), ...o });
  }

  /** Bildirim için güncelleme listesi (otomatik kurulum YOK) ve iptal edilmiş kurulu sürümler */
  function updatesNow() {
    const out = { available: [], revoked: [], stale: !freshness().fresh };
    if (!S.index) return out;
    for (const rec of Object.values(S.history.installed)) {
      const rv = revocationStatus(revocations(), { id: rec.id, version: rec.version, signerKeyId: rec.signerKeyId, signerPublicKey: rec.signerPublicKey });
      if (rv) out.revoked.push({ id: rec.id, version: rec.version, revoked: rv });
      const pl = S.index.plugins.get(rec.id);
      if (!pl) continue;
      const s = selectCompatibleVersion(pl, { appVersion, apiVersions, revoked: revokedSet(revocations()) });
      if (s.version && semver.gt(s.version.version, rec.version)) {
        const p = plan(rec.id, { version: s.version.version });
        out.available.push({ id: rec.id, from: rec.version, to: s.version.version, requires: p.requires, plan: p });
      }
    }
    return out;
  }

  /** Paketi indir + doğrula. Dönüş: { ok, bytes, manifest, code, signer } ya da hata sonucu */
  async function downloadAndVerify(p) {
    const ve = p.version;
    const res = await request(STORE_TARGETS.packages, ve.url, {}, t('Eklenti paketi: {id}@{version}', { id: p.id, version: ve.version }));
    const st = Number(res?.status) || 0;
    if (st < 200 || st > 299) return fail('E_HTTP', t('Paket indirilemedi: HTTP {status}', { status: st }));
    const r = await readLimited(res, ve.size);
    if (!r.ok) return fail(r.code, r.code === 'E_SIZE' ? t('Paket katalogdaki boyutu ({max} bayt) aşıyor', { max: ve.size }) : t('Paket okunamadı'));
    const pb = checkPackageBytes(r.bytes, ve);
    if (!pb.ok) return failErrors(pb.errors[0].code, pb.errors);
    return verifyPackageBytes(r.bytes, p);
  }

  /** Baytları (SHA ve boyutu tutmuş) paket olarak doğrula: manifest ↔ katalog, yayımcı imzası, iptal */
  async function verifyPackageBytes(bytes, p) {
    const ve = p.version;
    let pkg;
    try { pkg = parsePluginPackage(String(ve.url).split('/').pop() || 'paket', bytes); } catch (err) { return fail('E_PACKAGE', String(err?.message || err)); }
    const mc = checkManifestAgainstEntry(pkg.manifest, { plugin: p.plugin, version: ve, publisher: p.publisher }, { code: pkg.code });
    if (!mc.ok) return failErrors(mc.errors[0].code, mc.errors);
    const sig = await checkSignature(pkg.manifest, pkg.code, p.publisher.keys.map((k) => ({ publicKey: k.publicKey, name: p.publisher.name })), verifiers);
    if (sig.status !== 'valid-trusted') {
      return fail('E_SIGNATURE', sig.status === 'unverifiable' ? t('Paket imzası bu ortamda doğrulanamadı; mağazadan kurulum yapılmaz') : t('Paket imzası geçersiz: {error}', { error: sig.error || sig.status }));
    }
    const signerPublicKey = pkg.manifest.signature.publicKey;
    const signerKeyId = catalogKeyId(signerPublicKey);
    const rv = revocationStatus(revocations(), { id: p.id, version: ve.version, signerKeyId });
    if (rv) return fail('E_REVOKED', rv.reason, { revoked: rv });
    return { ok: true, bytes, manifest: mc.manifest, rawManifest: pkg.manifest, code: pkg.code, signerKeyId, signerPublicKey };
  }

  /**
   * Kur ya da güncelle. o: { version?, confirm?, includePrerelease?, mode?: 'install' | 'update' }
   * Sıra (ağdan ÖNCE): taze katalog → plan → onaylar → etkinlik + paket hedefi rızası; sonra indirme ve doğrulama.
   * Dönüş: { ok, record, manifest, code, bytes, plan, warnings } ya da { ok: false, code, errors, plan?, missing? }
   */
  async function install(id, o = {}) {
    await ensureLoaded();
    return exclusive(async () => {
      const f = freshness();
      if (!f.fresh) return fail(f.reason, f.reason === 'E_NO_CATALOG' ? t('Doğrulanmış katalog yok; önce kataloğu yenileyin') : t('Katalogun süresi dolmuş; yeni kurulum ve güncelleme için kataloğu yenileyin'));
      if (S.catalog.catalogVersion < maxInstalledCatalog()) return fail('E_STALE', t('Katalog, kurulu eklentilerin geldiği katalogdan eski (sürüm {have} < {want}); kurulum engellendi', { have: S.catalog.catalogVersion, want: maxInstalledCatalog() }));
      const p = plan(id, { version: o.version ?? null, includePrerelease: !!o.includePrerelease });
      if (!p.ok && o.mode === 'update' && p.errors[0].code === 'E_ALREADY') return fail('E_NO_UPDATE', t('{id} için daha yeni uyumlu sürüm yok', { id }), { plan: p });
      if (!p.ok) return failErrors(p.errors[0].code, p.errors, { plan: p });
      if (o.mode === 'update' && !(p.from && semver.gt(p.version.version, p.from.version))) return fail('E_NO_UPDATE', t('{id} için daha yeni uyumlu sürüm yok', { id }), { plan: p });
      const missing = missingConfirmations(p, o.confirm);
      if (missing.length) return fail('E_CONFIRM', t('Onay gerekiyor: {list}', { list: missing.join(', ') }), { plan: p, missing });
      if (!isEnabled()) return fail('E_DISABLED', t('Çevrimiçi katalog denetimi kapalı (Ayarlar → Gizlilik)'), { plan: p });
      const spec = pkgSpec();
      registerTarget(spec);
      if (!consentFor(STORE_TARGETS.packages)) return fail('E_NO_CONSENT', t('Eklenti paketlerini indirmek için rıza verilmedi; istek yapılmadı'), { plan: p, target: spec });
      let v;
      try { v = await downloadAndVerify(p); } catch (err) {
        if (!(err instanceof StoreError)) throw err;
        return { ...fail(err.code, err.message, { plan: p }), egressCode: err.egressCode || null };
      }
      if (!v.ok) return { ...v, plan: p };
      const warnings = p.warnings.slice();
      if (p.from && !p.publisherChanged && p.from.signerKeyId && p.from.signerKeyId !== v.signerKeyId) {
        warnings.push(issue('W_SIGNER_CHANGED', 'signature', t('Yayımcı bu sürümü farklı bir anahtarla imzaladı (aynı yayımcı)')));
      }
      const ve = p.version;
      const record = {
        id, version: ve.version, apiVersion: ve.apiVersion, publisher: p.plugin.publisher, signerKeyId: v.signerKeyId, signerPublicKey: v.signerPublicKey,
        permissions: v.manifest.permissions, network: v.manifest.network || [], sha256: ve.sha256, size: ve.size, url: ve.url,
        catalogVersion: S.catalog.catalogVersion, installedAt: now(),
      };
      if (ve.packageHash) record.packageHash = ve.packageHash;
      await packages.put(ve.sha256, v.bytes);
      const before = referencedPackages(S.history);
      const h = recordInstall(S.history, record, { now: now(), action: !p.from ? 'install' : p.downgrade ? 'downgrade' : 'update' });
      await persistHistory(h, before);
      return { ok: true, record: installedRecord(h, id), manifest: v.manifest, rawManifest: v.rawManifest, code: v.code, bytes: v.bytes, plan: p, warnings };
    });
  }

  /** Geri alma planı (ağ yok; son görülen iptallere göre) */
  function rollbackPlan(id, o = {}) {
    return historyPlanRollback(S.history, id, { revocations: revocations(), version: o.version ?? null });
  }
  const rollbackDigest = (p) => sha256Hex(canonicalJson({ id: p.plugin, from: p.from ? p.from.version : null, to: p.target.version, sha256: p.target.sha256 }));

  /**
   * Geri al: yerel paket deposundaki önceki sürüme dön (AĞ YOK). İptal edilmiş sürüm / anahtar reddedilir.
   * o: { version?, confirm?: { plan: digest, permissions?, publisher? } }. Dönüş: install() ile aynı biçim.
   */
  async function rollback(id, o = {}) {
    await ensureLoaded();
    return exclusive(async () => {
      const p0 = rollbackPlan(id, o);
      if (!p0.ok) return failErrors(p0.errors[0].code, p0.errors, { plan: p0, revoked: p0.revoked });
      const p = { ...p0, digest: rollbackDigest(p0) };
      const missing = missingConfirmations(p, o.confirm);
      if (missing.length) return fail('E_CONFIRM', t('Onay gerekiyor: {list}', { list: missing.join(', ') }), { plan: p, missing });
      const tg = p.target;
      const bytes = await packages.get(tg.sha256);
      if (!bytes) return fail('E_MISSING_PACKAGE', t('{id}@{version} paketinin yerel kopyası yok', { id, version: tg.version }), { plan: p });
      if (sha256Hex(bytes) !== tg.sha256) return fail('E_HASH', t('Yerel paket kopyası bozulmuş (SHA-256 tutmuyor)'), { plan: p });
      let pkg;
      try { pkg = parsePluginPackage('paket', bytes); } catch (err) { return fail('E_PACKAGE', String(err?.message || err), { plan: p }); }
      if (pkg.manifest?.id !== id || pkg.manifest?.version !== tg.version) return fail('E_MISMATCH', t('Yerel paket kopyası geçmiş kaydıyla eşleşmiyor'), { plan: p });
      const sig = await checkSignature(pkg.manifest, pkg.code, tg.signerPublicKey ? [{ publicKey: tg.signerPublicKey, name: tg.publisher }] : [], verifiers);
      if (sig.status !== 'valid-trusted') return fail('E_SIGNATURE', t('Yerel paket kopyasının imzası doğrulanamadı'), { plan: p });
      const before = referencedPackages(S.history);
      const h = recordRollback(S.history, id, tg, { now: now() });
      await persistHistory(h, before);
      return { ok: true, record: installedRecord(h, id), rawManifest: pkg.manifest, code: pkg.code, bytes, plan: p, warnings: [] };
    });
  }

  /** Kaldır (geçmiş varsayılan olarak korunur: geri alınabilir). Dönüş: { ok, history } */
  async function remove(id, { keepHistory = true } = {}) {
    await ensureLoaded();
    return exclusive(async () => {
      if (!installedRecord(S.history, id) && keepHistory) return fail('E_NOT_INSTALLED', t('{id} kurulu değil', { id }));
      const before = referencedPackages(S.history);
      const h = recordRemove(S.history, id, { now: now(), keepHistory });
      await persistHistory(h, before);
      return { ok: true, history: h };
    });
  }

  /**
   * Kurulu paketi yerel depodan oku (açılışta yükleme için; AĞ YOK). SHA-256 yeniden denetlenir; iptal durumu
   * decideLoad'a verilmek üzere döner. Dönüş: { ok, record, rawManifest, code, bytes, revoked } ya da hata.
   */
  async function readInstalled(id) {
    await ensureLoaded();
    const rec = installedRecord(S.history, id);
    if (!rec) return fail('E_NOT_INSTALLED', t('{id} kurulu değil', { id }));
    const bytes = await packages.get(rec.sha256);
    if (!bytes) return fail('E_MISSING_PACKAGE', t('{id}@{version} paketinin yerel kopyası yok', { id, version: rec.version }));
    if (sha256Hex(bytes) !== rec.sha256) return fail('E_HASH', t('Yerel paket kopyası bozulmuş (SHA-256 tutmuyor)'));
    let pkg;
    try { pkg = parsePluginPackage('paket', bytes); } catch (err) { return fail('E_PACKAGE', String(err?.message || err)); }
    if (pkg.manifest?.id !== id || pkg.manifest?.version !== rec.version) return fail('E_MISMATCH', t('Yerel paket kopyası geçmiş kaydıyla eşleşmiyor'));
    const revoked = revocationStatus(revocations(), { id, version: rec.version, signerKeyId: rec.signerKeyId, signerPublicKey: rec.signerPublicKey });
    return { ok: true, record: rec, rawManifest: pkg.manifest, code: pkg.code, bytes, revoked };
  }

  return {
    load, refresh, status, install,
    update: (id, o = {}) => install(id, { ...o, mode: 'update' }),
    planInstall: (id, o = {}) => plan(id, o),
    checkUpdates: () => updatesNow(),
    planRollback: (id, o = {}) => { const p = rollbackPlan(id, o); return p.ok ? { ...p, digest: rollbackDigest(p) } : p; },
    rollback, remove, readInstalled,
    history: () => normHistory(S.history),
    installed: () => Object.values(S.history.installed).map((r) => ({ ...r })),
    catalog: () => (S.index ? { catalog: S.catalog, index: S.index, stale: !freshness().fresh } : null),
    revocations: () => ({ versions: revocations().versions.slice(), keys: revocations().keys.slice() }),
    targets: () => [catSpec, pkgSpec()],
    baseUrl,
    /** Kayıtlı çıkış hedeflerini bırak (istemci kapatılırken) */
    dispose() { for (const { off } of unreg.values()) { try { off?.(); } catch { /* yok say */ } } unreg.clear(); },
  };
}

/** Süre yardımcısı (store-ui gösterimi için): RFC 3339 tarihi geçti mi */
export const metadataExpired = (expires, at = Date.now()) => isExpired(expires, at);
