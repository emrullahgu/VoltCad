// PWA kabuğu (Dalga 4B pwa-kabuk): katmanlı önbellek planı, ilk ziyaret bütçesi, güncelleme/kurulum kararları ve
// service worker kaynağı. Saf modül: DOM yok, Node'da (tests/pwa-plan.test.js) ve vite.config.js içinden kullanılır.
// Belge: docs/features/pwa.md
//
// Katmanlar (W3C Service Workers, Cache API):
//  - core  : kurulumda (install) atomik olarak ön-önbelleğe alınır. Kabuk + uygulama kodu; ilk açılıştan sonra çevrimdışı açılış.
//  - lazy  : gruplara ayrılır (locale:<dil>, dwg, pdf, wasm). İlk kullanımda önbelleğe girer; kullanıcı
//            "Çevrimdışı için indir" ile önceden indirebilir. Kullanılan gruplar yeni sürüm kurulurken yeniden indirilir.
//  - occt  : B-rep (OCCT) yapıştırıcısı ön-önbellekte YOKTUR; sürümden bağımsız kalıcı önbellekte durur (occt-runtime).
// Sessiz skipWaiting yoktur: yeni sürüm bekler, sayfa "Yeni sürüm hazır — yenile" bildirimiyle kullanıcı onayı ister.

/** Ön-önbellekten ve gruplardan tamamen çıkarılan yollar */
export const SW_PRECACHE_EXCLUDE = /(^|\/)wasm\/occt\//;
/** Hiçbir listeye girmeyenler: kaynak haritaları, SW'nin kendisi, plan raporu, Electron'a özel düz JSON kataloglar, belge/kaynak metinleri,
 *  pdf.js Asya karakter tabloları (web görüntüleyici: 168 küçük dosya; kullanılan, istendiğinde önbelleğe girer) */
export const PLAN_IGNORE = [/\.map$/, /^viewer-report\.json$/, /^pdfcmaps\//, /(^|\/)sw\.js$/, /(^|\/)pwa-plan\.json$/, /^locales\//, /\.(md|txt)$/i, SW_PRECACHE_EXCLUDE];
/** Her zaman çekirdekte olan kabuk dosyaları (public/ içeriği paket listesinde görünmez) */
export const SHELL_FILES = Object.freeze([
  './', 'index.html', 'manifest.webmanifest', 'favicon.svg', 'voltcad-yazi.svg', 'voltcad-logo.svg',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon-180.png',
]);
/** İlk ziyaret bütçesi (bayt). Ölçüm yöntemi: docs/features/pwa.md §Ölçüm */
export const FIRST_VISIT_BUDGET = 8_000_000;
/** Meta önbelleği (kullanılan gruplar); sürümden bağımsızdır, etkinleşmede silinmez */
export const META_CACHE_NAME = 'voltcad-pwa-meta';
/** Kaynak dil: katalog indirmez */
export const SOURCE_LANG = 'tr';

/**
 * İsteğe bağlı (lazy) grup kuralları. Dosyanın karma (hash) son eki atılmış temel adına uygulanır; ilk eşleşen kazanır.
 * Yerelleştirme parçaları ayrıca modül yollarından tanınır (localeOf).
 */
export const LAZY_RULES = Object.freeze([
  { group: 'dwg', test: /^libredwg[^/]*\.(wasm|m?js)$/ },        // DWG okuma (libredwg-web) ve yazma (public/wasm/libredwg-write.*)
  { group: 'dwg', test: /^dwgwriter\.worker\.m?js$/ },
  { group: 'pdf', test: /^pdf(\.worker)?(\.min)?\.m?js$/ },          // pdf.js (PDF içe aktarma)
  { group: 'pdf', test: /^(openjpeg|jbig2|qcms_bg)\.wasm$/ },          // pdf.js resim çözücüleri (web görüntüleyici: pdfwasm/)
  { group: 'pdf', test: /^LiberationSans-[^/]*\.ttf$/ },               // PDF çıktısına gömülen temel yazı tipi (src/plot/basefont.js)
  { group: 'wasm', test: /\.wasm$/ },                                 // diğer WebAssembly ikilileri
]);

/** Grup sırası (arayüzde ve raporda) */
const GROUP_ORDER = ['dwg', 'pdf', '3b', 'ek', 'wasm'];
/** Web görüntüleyici: 3B görünümün çizim motoru açılışta yüklenmez (main.js dinamik alır); çevrimdışı önbelleğe ilk kullanımda girer */
const VIEWER_3D = /^(three\.(core|module)|view3d)\.js$/;
/** Web görüntüleyici: adında worker geçen işçiler (katı, kesit, seçim ağacı) açılışta çalışmaz */
const VIEWER_WORKER = /worker(-[\w-]+)?\.js$/;

/**
 * İsteğe bağlı kurallardan önce bakılan çekirdek istisnaları: açılışta zaten yüklenen ikililer. PlaneGCS (kısıt çözücü)
 * main.js başlarken indirilir; ilk ziyarette SW henüz denetlemediği için yakalanmaz, çekirdekte olmazsa çevrimdışı
 * açılışta yedek çözücüye düşülür (2026-12-20, Playwright çevrimdışı denemesinde görüldü).
 */
export const CORE_RULES = Object.freeze([/^planegcs[^/]*\.wasm$/]);

/** 'assets/main-C0ccpsM8.js' → 'main.js'; 'wasm/libredwg-write.wasm' → 'libredwg-write.wasm' */
export function baseName(fileName) {
  const b = String(fileName || '').split('/').pop();
  return b.replace(/-[A-Za-z0-9_-]{8}(?=\.[a-z0-9]+$)/i, '');
}

/** Modül yollarının hepsi src/locales/<dil>/*.json ise dil kodunu, değilse null döndürür */
export function localeOf(moduleIds) {
  if (!Array.isArray(moduleIds) || !moduleIds.length) return null;
  let code = null;
  for (const id of moduleIds) {
    const m = /[\\/]src[\\/]locales[\\/]([^\\/]+)[\\/][^\\/]+\.json(\?.*)?$/.exec(String(id).replace(/\0/g, ''));
    if (!m || (code && code !== m[1])) return null;
    code = m[1];
  }
  return code;
}

function ignored(fileName) { return PLAN_IGNORE.some((re) => re.test(fileName)); }

/**
 * Tek varlığı sınıflar.
 * @param {{fileName:string, moduleIds?:string[], late?:boolean}} entry late: görüntüleyicide açılışta yüklenmeyen parça
 * @returns {{tier:'core'|'lazy'|'skip', group:string|null}}
 */
export function classifyAsset(entry, { viewer = false } = {}) {
  const fileName = String(entry?.fileName || '');
  if (!fileName || ignored(fileName)) return { tier: 'skip', group: null };
  if (SHELL_FILES.includes(fileName)) return { tier: 'core', group: null };
  const lang = localeOf(entry.moduleIds);
  if (lang) return { tier: 'lazy', group: 'locale:' + lang };
  const b = baseName(fileName);
  if (viewer && b === 'parser.worker.js') return { tier: 'lazy', group: 'dwg' };
  if (viewer && VIEWER_3D.test(b)) return { tier: 'lazy', group: '3b' };
  if (CORE_RULES.some((re) => re.test(b))) return { tier: 'core', group: null };
  const late = viewer && (entry.late || VIEWER_WORKER.test(b));
  // kendi PDF yazıcımızın (src/pdf.js) parçası da 'pdf-….js' adını alabilir; açılışta gerekir, pdf.js değildir
  const own = Array.isArray(entry.moduleIds) && entry.moduleIds.length > 0 && !entry.moduleIds.some((id) => /[\\/]node_modules[\\/]/.test(String(id)));
  for (const r of LAZY_RULES) if (r.test.test(b) && !(own && r.group === 'pdf')) return { tier: 'lazy', group: r.group };
  if (late) return { tier: 'lazy', group: 'ek' }; // komutla yüklenen parçalar; ilk çizim açılınca önbelleğe alınır (src/viewer/app.js)
  return { tier: 'core', group: null };
}

/**
 * Önbellek planı.
 * @param {Array<{fileName:string, size?:number, moduleIds?:string[]}>} entries paket + public dosyaları
 * @param {{shell?:string[]}} [opts] kabuk dosyaları ('./' dışındakiler yalnız entries içinde varsa alınır)
 * @returns {{core:string[], coreBytes:number, groups:Object<string,{files:string[], bytes:number}>, sizes:Object<string,number>}}
 */
export function buildPlan(entries, { shell = SHELL_FILES, viewer = false } = {}) {
  const sizes = Object.create(null);
  const core = [];
  const groups = Object.create(null);
  const seen = new Set();
  const add = (list, f) => { if (!seen.has(f)) { seen.add(f); list.push(f); } };
  // Kabuk dosyası pakette/public'te yoksa listeye girmez: cache.addAll tek bir 404'te bütün kurulumu düşürür.
  const present = new Set((entries || []).map((e) => e && e.fileName));
  for (const f of shell) if (!ignored(f) && (f === './' || present.has(f))) add(core, f);
  for (const e of entries || []) {
    if (!e || !e.fileName) continue;
    sizes[e.fileName] = Math.max(0, Number(e.size) || 0);
    if (seen.has(e.fileName)) continue;
    const c = classifyAsset(e, { viewer });
    if (c.tier === 'skip') continue;
    if (c.tier === 'core') add(core, e.fileName);
    else add((groups[c.group] || (groups[c.group] = { files: [], bytes: 0 })).files, e.fileName);
  }
  if (sizes['index.html'] != null && sizes['./'] == null) sizes['./'] = 0; // './' ile index.html aynı yanıttır; iki kez sayılmaz
  const sum = (l) => l.reduce((s, f) => s + (sizes[f] || 0), 0);
  for (const g of Object.values(groups)) { g.files.sort(); g.bytes = sum(g.files); }
  const ordered = Object.create(null);
  for (const id of sortGroupIds(Object.keys(groups))) ordered[id] = groups[id];
  return { core, coreBytes: sum(core), groups: ordered, sizes };
}

/** Grup kimliklerini kararlı sıraya koyar: dwg, pdf, wasm, sonra locale:* alfabetik */
export function sortGroupIds(ids) {
  const rank = (id) => { const i = GROUP_ORDER.indexOf(id); return i >= 0 ? i : (id.startsWith('locale:') ? 100 : 50); };
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Dilin ilk ziyarette indirdiği bayt: çekirdek + (kaynak dil değilse) o dilin katalog parçaları (boot.js hepsini bekler) */
export function firstVisitBytes(plan, lang = SOURCE_LANG, sizeOf = null) {
  const sz = (f) => (sizeOf ? sizeOf(f) : plan.sizes[f]) || 0;
  let n = plan.core.reduce((s, f) => s + sz(f), 0);
  const g = lang && lang !== SOURCE_LANG ? plan.groups['locale:' + lang] : null;
  if (g) n += g.files.reduce((s, f) => s + sz(f), 0);
  return n;
}

/**
 * İlk ziyaret bütçesi raporu.
 * Ölçüt (kabul): ağdan inen bayt — her dilde gzip'li çekirdek + o dilin katalogları ≤ bütçe (gzipSizes verildiyse).
 * Sıkıştırılmamış toplamlar (raw) bilgi olarak raporlanır; gzipSizes yoksa ölçüt kaynak dilde (tr) ham çekirdektir.
 * @param {object} plan buildPlan çıktısı
 * @param {{budget?:number, gzipSizes?:Object<string,number>}} [opts] gzipSizes yoksa yalnız ham ölçüt değerlendirilir
 */
export function budgetReport(plan, { budget = FIRST_VISIT_BUDGET, gzipSizes = null } = {}) {
  const langs = [SOURCE_LANG, ...Object.keys(plan.groups).filter((g) => g.startsWith('locale:')).map((g) => g.slice(7))];
  const raw = Object.create(null);
  const gz = gzipSizes ? Object.create(null) : null;
  for (const l of langs) {
    raw[l] = firstVisitBytes(plan, l);
    if (gz) gz[l] = firstVisitBytes(plan, l, (f) => (gzipSizes[f] ?? plan.sizes[f]));
  }
  const worst = (o) => Object.entries(o).reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0]);
  const [worstRawLang, worstRaw] = worst(raw);
  const [worstGzipLang, worstGzip] = gz ? worst(gz) : [null, null];
  const lazyBytes = Object.values(plan.groups).reduce((s, g) => s + g.bytes, 0);
  const okRaw = raw[SOURCE_LANG] <= budget;
  const okGzip = gz ? worstGzip <= budget : true;
  return {
    budget, coreBytes: plan.coreBytes, lazyBytes, totalBytes: plan.coreBytes + lazyBytes,
    raw, gzip: gz, worstRawLang, worstRaw, worstGzipLang, worstGzip, ok: gz ? okGzip : okRaw, okRaw, okGzip,
  };
}

// ------------------------------------------------------------------ güncelleme ve kurulum kararları (sayfa tarafı)

/**
 * "Yeni sürüm hazır" bildirimi gösterilmeli mi? Yalnız sayfa zaten bir SW tarafından denetleniyorsa (ilk kurulum değil)
 * ve bekleyen (installed/waiting) bir işçi varsa.
 * @param {{controller:boolean, waiting:boolean, installingState?:string|null, dismissedVersion?:string|null, version?:string|null}} s
 */
export function shouldNotifyUpdate(s) {
  if (!s || !s.controller) return false;
  const ready = !!s.waiting || s.installingState === 'installed';
  if (!ready) return false;
  return !(s.version && s.dismissedVersion && s.version === s.dismissedVersion);
}

/**
 * Denetleyici (controllerchange) değişince sayfa yenilenmeli mi?
 * - Sayfa açılışta zaten denetleniyorduysa (hadController) ya da kullanıcı bu sekmede "Yenile" dediyse (updateRequested): evet.
 *   Yeni SW eski `voltcad-<sürüm>` önbelleğini siler; yenilenmeyen sayfa eski kodla kalır ve isteğe bağlı eski parçaları
 *   (dwg, pdf, wasm, dil) artık bulamaz.
 * - İlk ziyarette clients.claim() ile ilk kez denetime girme (ikisi de false): yenileme yok (sayfa zaten güncel kodu çalıştırır).
 * - Web görüntüleyicide başka sekme "Yenile" dediyse ve bu sekmede çizim açıksa (keepOpen): yenileme yok; çizim habersiz kapanmaz,
 *   yerine "yenileyin" şeridi gösterilir (src/ext/pwa.js).
 * - Yenileme zaten başladıysa (reloading): tekrar yok.
 * @param {{hadController?:boolean, updateRequested?:boolean, reloading?:boolean}} s
 */
export function shouldReloadOnControllerChange(s) {
  if (!s || s.reloading || (s.keepOpen && !s.updateRequested)) return false;
  return !!(s.hadController || s.updateRequested);
}

/** Güncelleme denetimi zamanı geldi mi (reg.update çağrısı). Varsayılan aralık 60 dk. */
export function shouldCheckUpdate(lastCheck, now, intervalMs = 60 * 60 * 1000) {
  if (!Number.isFinite(lastCheck) || lastCheck <= 0) return true;
  return now - lastCheck >= intervalMs;
}

/**
 * Kurulum (yükleme) yolu.
 * @param {{standalone?:boolean, hasPrompt?:boolean, ios?:boolean, desktop?:boolean, secure?:boolean}} env
 * @returns {'desktop'|'installed'|'prompt'|'ios-manual'|'insecure'|'unsupported'}
 */
export function installMode(env = {}) {
  if (env.desktop) return 'desktop';
  if (env.standalone) return 'installed';
  if (env.secure === false) return 'insecure';
  if (env.hasPrompt) return 'prompt';
  if (env.ios) return 'ios-manual';
  return 'unsupported';
}

/**
 * Etkin dil için önbelleğe alınacak gruplar (kaynak dil: yok). Plan verilmezse aday döner (SW bilinmeyen grubu yok sayar).
 * Gerekçe: ilk ziyarette katalog parçaları SW sayfayı denetlemeden önce iner ve yakalanmaz; sayfa SW hazır olunca ister.
 */
export function warmGroups(plan, lang) {
  if (!lang || lang === SOURCE_LANG) return [];
  const id = 'locale:' + lang;
  if (!plan) return [id];
  return plan.groups && plan.groups[id] ? [id] : [];
}

/** SW'nin PWA_PLAN yanıtını arayüz satırlarına dönüştürür */
export function statusRows(status) {
  const rows = [];
  for (const g of status?.groups || []) {
    const files = g.files || 0;
    const cached = Math.min(files, g.cached || 0);
    rows.push({ id: g.id, bytes: g.bytes || 0, files, cached, state: !files ? 'empty' : cached >= files ? 'full' : cached > 0 ? 'partial' : 'none' });
  }
  return rows;
}

/** Bayt → "12,3 MB" benzeri (ondalık MB, 1 hane) */
export function fmtMB(bytes, locale = 'tr') {
  const v = Math.round((Number(bytes) || 0) / 1e5) / 10;
  try { return v.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB'; } catch { return v.toFixed(1) + ' MB'; }
}

// ------------------------------------------------------------------ service worker kaynağı

/**
 * Service worker kaynağı.
 * @param {string[]} assets çekirdek (kurulumda ön-önbellek)
 * @param {string} version sürüm etiketi (önbellek adı)
 * @param {{groups?:Object<string,{files:string[], bytes:number}>, coreBytes?:number, occtCacheName?:string}} [opts]
 */
export function swSource(assets, version, { groups = {}, coreBytes = 0, occtCacheName = 'voltcad-occt' } = {}) {
  const G = Object.create(null);
  const B = Object.create(null);
  for (const [id, g] of Object.entries(groups || {})) { G[id] = g.files; B[id] = g.bytes || 0; }
  return `// VoltCAD service worker (otomatik üretildi: src/pwa/plan.js swSource) — belge: docs/features/pwa.md
const VERSION = ${JSON.stringify(String(version))};
const CACHE = 'voltcad-${version}';
const OCCT_CACHE = ${JSON.stringify(occtCacheName)};
const META = ${JSON.stringify(META_CACHE_NAME)};
const ASSETS = ${JSON.stringify(assets)};
const GROUPS = ${JSON.stringify(G)};
const GROUP_BYTES = ${JSON.stringify(B)};
const CORE_BYTES = ${Number(coreBytes) || 0};
const abs = (p) => new URL(p, self.registration.scope).href;
// HTTP önbelleği atlanır: index.html/manifest/public dosyaları karmasızdır; eski yanıt yeni sürümün önbelleğine girerse
// (ör. GitHub Pages max-age) eski karmalı dosyalara bağlanır ve etkinleşmede eski önbellek silinince çevrimdışı açılış bozulur.
// Vite'ın karmalı dosyaları (assets/ad-XXXXXXXX.uzantı) içerikle ad değiştirir: sayfanın az önce indirdiği kopya kullanılır,
// ilk ziyarette her şey iki kez inmez.
const HASHED = /^assets\\/.+-[\\w-]{8}\\.\\w+$/;
const fresh = (p) => new Request(abs(p), { cache: HASHED.test(p) ? 'default' : 'reload' });
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const GROUP_OF = new Map();
for (const [g, l] of Object.entries(GROUPS)) for (const f of l) GROUP_OF.set(abs(f), g);
let metaQ = Promise.resolve();
async function usedGroups() {
  try { const r = await (await caches.open(META)).match('used-groups'); const v = r ? await r.json() : []; return Array.isArray(v) ? v : []; } catch (_) { return []; }
}
function setUsed(fn) {
  metaQ = metaQ.then(async () => {
    const before = await usedGroups();
    const next = fn(new Set(before));
    if (next.size === before.length && before.every((g) => next.has(g))) return;
    await (await caches.open(META)).put('used-groups', new Response(JSON.stringify([...next]), { headers: { 'content-type': 'application/json' } }));
  }).catch(() => {});
  return metaQ;
}
const markUsed = (gs) => setUsed((s) => { for (const g of gs) s.add(g); return s; });
const unmarkUsed = (gs) => setUsed((s) => { for (const g of gs) s.delete(g); return s; });
async function cacheGroups(gs, onProgress) {
  const c = await caches.open(CACHE);
  const files = [...new Set(gs.flatMap((g) => GROUPS[g] || []))];
  let done = 0, failed = 0;
  for (const f of files) {
    try { if (!(await c.match(abs(f), { ignoreSearch: true }))) await c.add(fresh(f)); } catch (_) { failed++; }
    done++;
    if (onProgress) onProgress({ done, total: files.length, failed });
  }
  return { done, total: files.length, failed };
}
async function status() {
  const c = await caches.open(CACHE);
  const keys = new Set((await c.keys()).map((r) => r.url.split('?')[0]));
  const used = await usedGroups();
  const groups = Object.keys(GROUPS).map((id) => ({ id, bytes: GROUP_BYTES[id] || 0, files: GROUPS[id].length, cached: GROUPS[id].filter((f) => keys.has(abs(f))).length, used: used.includes(id) }));
  return { version: VERSION, coreBytes: CORE_BYTES, coreFiles: ASSETS.length, coreCached: ASSETS.filter((f) => keys.has(abs(f))).length, groups };
}
self.addEventListener('install', (e) => {
  // Çekirdek atomik; daha önce kullanılan isteğe bağlı gruplar en iyi çabayla (başarısızlık kurulumu durdurmaz).
  // Bekleme atlanmaz: yeni sürüm, sayfadaki "Yeni sürüm hazır — yenile" bildirimiyle kullanıcı onayıyla etkinleşir.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map(fresh)))
    .then(() => usedGroups()).then((gs) => cacheGroups(gs.filter((g) => GROUPS[g])).catch(() => {})));
});
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== OCCT_CACHE && k !== META).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('message', (e) => {
  const d = (e.data && typeof e.data === 'object') ? e.data : {};
  const port = e.ports && e.ports[0];
  const reply = (m) => { try { if (port) port.postMessage(m); else if (e.source) e.source.postMessage(m); } catch (_) { /* yok say */ } };
  if (d.type === 'SKIP_WAITING') { self.skipWaiting(); return; } // yalnız kullanıcı "Yenile" dediğinde (src/ext/pwa.js)
  if (d.type === 'PWA_PLAN') { e.waitUntil(status().then((s) => reply(Object.assign({ type: 'PWA_PLAN' }, s)))); return; }
  if (d.type === 'PWA_CACHE') {
    const gs = (Array.isArray(d.groups) ? d.groups : []).filter((g) => GROUPS[g]);
    e.waitUntil(cacheGroups(gs, (p) => reply(Object.assign({ type: 'PWA_PROGRESS' }, p)))
      .then((r) => markUsed(gs).then(() => reply(Object.assign({ type: 'PWA_CACHED', groups: gs }, r)))));
    return;
  }
  if (d.type === 'PWA_FORGET') {
    const gs = (Array.isArray(d.groups) ? d.groups : []).filter((g) => GROUPS[g]);
    e.waitUntil(caches.open(CACHE).then((c) => Promise.all(gs.flatMap((g) => GROUPS[g]).map((f) => c.delete(abs(f), { ignoreSearch: true }))))
      .then(() => unmarkUsed(gs)).then(() => reply({ type: 'PWA_FORGOT', groups: gs })));
  }
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/wasm/occt/')) {
    // OCCT yapıştırıcısı: sürümlü yol, kalıcı önbellek (önce önbellek); ön-önbellekte yok
    e.respondWith(caches.open(OCCT_CACHE).then((c) => c.match(req, { ignoreSearch: true }).then((r) => r || fetch(req).then((res) => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  if (!u.pathname.startsWith(SCOPE_PATH)) return;
  const group = GROUP_OF.get(u.origin + u.pathname);
  e.respondWith(caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true, ignoreVary: true }).then((r) => r || fetch(req).then((res) => {
    if (res.ok) { // opak yanıtlarda ok=false: önbelleğe girmez
      const cp = res.clone();
      e.waitUntil(c.put(req, cp).then(() => (group ? markUsed([group]) : undefined)).catch(() => {}));
    }
    return res;
  }).catch((err) => (req.mode === 'navigate' ? c.match('index.html').then((x) => x || Promise.reject(err)) : Promise.reject(err))))));
});
`;
}
