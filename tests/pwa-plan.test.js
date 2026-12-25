// pwa-kabuk (Dalga 4B): katmanlı önbellek planı, ilk ziyaret bütçesi, onaylı güncelleme, manifest/ikonlar, SW davranışı.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  classifyAsset, buildPlan, budgetReport, firstVisitBytes, localeOf, baseName, swSource, shouldNotifyUpdate, shouldCheckUpdate, shouldReloadOnControllerChange,
  installMode, warmGroups, statusRows, fmtMB, sortGroupIds, FIRST_VISIT_BUDGET, META_CACHE_NAME, SHELL_FILES,
} from '../src/pwa/plan.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const L = (lang, name) => `C:/x/VoltCad/src/locales/${lang}/${name}.json`;

// ------------------------------------------------------------------ sınıflama

test('baseName: karma son eki atılır', () => {
  assert.equal(baseName('assets/main-C0ccpsM8.js'), 'main.js');
  assert.equal(baseName('assets/pdf.worker.min-CIqJB0yW.mjs'), 'pdf.worker.min.mjs');
  assert.equal(baseName('assets/libredwg-web-D0Cr3eB0.wasm'), 'libredwg-web.wasm');
  assert.equal(baseName('wasm/libredwg-write.wasm'), 'libredwg-write.wasm');
});

test('localeOf: yalnız tümü aynı dilin katalog modülüyse dil kodu', () => {
  assert.equal(localeOf([L('en', 'core'), L('en', 'net')]), 'en');
  assert.equal(localeOf([L('pt-BR', 'ext-a')]), 'pt-BR');
  assert.equal(localeOf(['\0' + L('ru', 'pv') + '?import']), 'ru');
  assert.equal(localeOf([L('en', 'core'), L('de', 'core')]), null);
  assert.equal(localeOf([L('en', 'core'), 'C:/x/VoltCad/src/main.js']), null);
  assert.equal(localeOf([]), null);
  assert.equal(localeOf(undefined), null);
});

test('classifyAsset: çekirdek / isteğe bağlı gruplar / dışarıda kalanlar doğru sınıflanır', () => {
  const c = (fileName, moduleIds) => classifyAsset({ fileName, moduleIds });
  // çekirdek: kabuk + uygulama kodu + DXF ayrıştırıcı işçisi + 3B
  for (const f of ['index.html', './', 'manifest.webmanifest', 'favicon.svg', 'assets/index-BLmc4CfC.js', 'assets/main-C0ccpsM8.js',
    'assets/index-YY2H4Cp_.css', 'assets/parser.worker-Cr7OyhTr.js', 'assets/three.module-CF7XY1AW.js', 'icons/icon-192.png']) {
    assert.deepEqual(c(f), { tier: 'core', group: null }, f);
  }
  // yerelleştirme parçası (ad kod parçasına benzese de modül yolu belirler)
  assert.deepEqual(c('assets/ext-c-CyLL3wTA.js', [L('en', 'ext-c')]), { tier: 'lazy', group: 'locale:en' });
  assert.deepEqual(c('assets/core-AbCdEfGh.js', [L('zh-CN', 'core')]), { tier: 'lazy', group: 'locale:zh-CN' });
  // isteğe bağlı ikililer
  assert.deepEqual(c('assets/libredwg-web-D0Cr3eB0.wasm'), { tier: 'lazy', group: 'dwg' });
  assert.deepEqual(c('wasm/libredwg-write.wasm'), { tier: 'lazy', group: 'dwg' });
  assert.deepEqual(c('wasm/libredwg-write.mjs'), { tier: 'lazy', group: 'dwg' });
  assert.deepEqual(c('assets/dwgwriter.worker-CF2DJcnQ.js'), { tier: 'lazy', group: 'dwg' });
  assert.deepEqual(c('assets/pdf.worker.min-CIqJB0yW.mjs'), { tier: 'lazy', group: 'pdf' });
  assert.deepEqual(c('assets/pdf-B6WRkujM.js'), { tier: 'lazy', group: 'pdf' });
  assert.deepEqual(c('assets/planegcs-DNpN9qS7.wasm'), { tier: 'core', group: null }, 'açılışta yüklenir → çekirdek');
  assert.deepEqual(c('assets/other-ABCDEFGH.wasm'), { tier: 'lazy', group: 'wasm' });
  // ext modülü pdfimport2 ana pakettedir; adı "pdf" ile başlayan kod parçası pdf grubuna kaçmaz
  assert.deepEqual(c('assets/pdfimport2-ABCDEFGH.js'), { tier: 'core', group: null });
  // dışarıda: OCCT (kalıcı ayrı önbellek), haritalar, SW, rapor, Electron'a özel düz JSON katalog, belge/kaynak metinleri
  for (const f of ['wasm/occt/5.27.0/index.js', 'wasm/occt/5.27.0/occt-wasm.wasm', 'assets/main-C0ccpsM8.js.map', 'sw.js', 'pwa-plan.json',
    'locales/en/core.json', 'wasm/README.md', 'wasm/libredwg-write.SOURCE.txt']) {
    assert.deepEqual(c(f), { tier: 'skip', group: null }, f);
  }
});

function fixture() {
  return [
    { fileName: 'index.html', size: 30_000 },
    { fileName: 'manifest.webmanifest', size: 1_000 },
    { fileName: 'favicon.svg', size: 300 },
    { fileName: 'icons/icon-192.png', size: 2_000 },
    { fileName: 'assets/index-AAAAAAAA.js', size: 33_000, moduleIds: ['/r/src/boot.js'] },
    { fileName: 'assets/main-BBBBBBBB.js', size: 4_800_000, moduleIds: ['/r/src/main.js'] },
    { fileName: 'assets/parser.worker-CCCCCCCC.js', size: 275_000 },
    { fileName: 'assets/libredwg-web-DDDDDDDD.wasm', size: 7_850_000 },
    { fileName: 'wasm/libredwg-write.wasm', size: 4_500_000 },
    { fileName: 'assets/pdf.worker.min-EEEEEEEE.mjs', size: 1_270_000 },
    { fileName: 'assets/core-FFFFFFFF.js', size: 120_000, moduleIds: [L('en', 'core')] },
    { fileName: 'assets/net-GGGGGGGG.js', size: 200_000, moduleIds: [L('en', 'net')] },
    { fileName: 'assets/core-HHHHHHHH.js', size: 150_000, moduleIds: [L('ru', 'core')] },
    { fileName: 'assets/main-BBBBBBBB.js.map', size: 9_000_000 },
    { fileName: 'wasm/occt/5.27.0/index.js', size: 100_000 },
    { fileName: 'locales/en/core.json', size: 110_000 },
  ];
}

test('buildPlan: çekirdek listesi, grup boyutları, eksik kabuk dosyası atlanır, sıra kararlı', () => {
  const p = buildPlan(fixture());
  assert.equal(p.core[0], './');
  assert.ok(p.core.includes('index.html'));
  assert.ok(p.core.includes('assets/main-BBBBBBBB.js'));
  assert.ok(p.core.includes('assets/parser.worker-CCCCCCCC.js'));
  assert.ok(p.core.includes('icons/icon-192.png'));
  // pakette olmayan kabuk dosyaları (icon-512.png, maskable…) listeye girmez: addAll tek 404'te kurulumu düşürürdü
  assert.ok(!p.core.includes('icon-512.png'));
  assert.ok(!p.core.includes('icons/maskable-512.png'));
  assert.ok(!p.core.some((f) => f.endsWith('.map') || f.includes('wasm/occt') || f.startsWith('locales/')));
  assert.equal(new Set(p.core).size, p.core.length, 'tekrar yok');
  assert.deepEqual(Object.keys(p.groups), ['dwg', 'pdf', 'locale:en', 'locale:ru']);
  assert.deepEqual(p.groups.dwg.files, ['assets/libredwg-web-DDDDDDDD.wasm', 'wasm/libredwg-write.wasm']);
  assert.equal(p.groups.dwg.bytes, 12_350_000);
  assert.equal(p.groups['locale:en'].bytes, 320_000);
  // './' ve index.html aynı yanıt: bir kez sayılır
  assert.equal(p.coreBytes, 30_000 + 1_000 + 300 + 2_000 + 33_000 + 4_800_000 + 275_000);
  // hiçbir dosya iki katmanda birden yok
  const lazy = Object.values(p.groups).flatMap((g) => g.files);
  assert.ok(!lazy.some((f) => p.core.includes(f)));
});

test('firstVisitBytes / budgetReport: kaynak dil katalog indirmez; diğer diller çekirdek + kendi katalogları', () => {
  const p = buildPlan(fixture());
  assert.equal(firstVisitBytes(p, 'tr'), p.coreBytes);
  assert.equal(firstVisitBytes(p, 'en'), p.coreBytes + 320_000);
  assert.equal(firstVisitBytes(p, 'xx'), p.coreBytes, 'katalogu olmayan dil');
  const gzipSizes = Object.fromEntries(Object.entries(p.sizes).map(([f, n]) => [f, Math.round(n / 4)]));
  const r = budgetReport(p, { gzipSizes });
  assert.equal(r.budget, FIRST_VISIT_BUDGET);
  assert.equal(r.raw.tr, p.coreBytes);
  assert.equal(r.worstRawLang, 'en');
  assert.equal(r.worstGzipLang, 'en');
  assert.ok(r.okRaw && r.okGzip && r.ok);
  // kabul ölçütü gzip: ham toplam bütçeyi aşsa da ağdan inen bayt bütçe içindeyse geçer
  const rawOver = budgetReport(p, { budget: 5_000_000, gzipSizes });
  assert.equal(rawOver.okRaw, false);
  assert.equal(rawOver.ok, true);
  assert.equal(r.lazyBytes, Object.values(p.groups).reduce((s, g) => s + g.bytes, 0));
  // bütçe aşımı yakalanır
  const tight = budgetReport(p, { budget: 1_000_000, gzipSizes });
  assert.equal(tight.okGzip, false);
  assert.equal(tight.ok, false);
  assert.equal(budgetReport(p, { budget: 5_000_000 }).ok, false, 'gzip yoksa ham ölçüt');
  const noGz = budgetReport(p);
  assert.equal(noGz.gzip, null);
  assert.equal(noGz.okGzip, true);
  // bugünkü düz liste (her şey ön-önbellekte) ile karşılaştırma: katmanlı plan ilk ziyareti küçültür
  const flat = fixture().filter((e) => classifyAsset(e).tier !== 'skip').reduce((s, e) => s + e.size, 0);
  assert.ok(firstVisitBytes(p, 'ru') < flat / 2);
});

test('sortGroupIds: dwg, pdf, wasm, sonra diller alfabetik', () => {
  assert.deepEqual(sortGroupIds(['locale:ru', 'wasm', 'locale:de', 'pdf', 'x', 'dwg']),
    ['dwg', 'pdf', 'wasm', 'x', 'locale:de', 'locale:ru']);
});

// ------------------------------------------------------------------ güncelleme / kurulum kararları

test('shouldNotifyUpdate: yalnız denetlenen sayfada bekleyen işçi varken; ilk kurulumda bildirim yok', () => {
  assert.equal(shouldNotifyUpdate({ controller: true, waiting: true }), true);
  assert.equal(shouldNotifyUpdate({ controller: true, waiting: false, installingState: 'installed' }), true);
  assert.equal(shouldNotifyUpdate({ controller: true, waiting: false, installingState: 'installing' }), false);
  assert.equal(shouldNotifyUpdate({ controller: false, waiting: true }), false, 'ilk kurulum');
  assert.equal(shouldNotifyUpdate({ controller: true, waiting: true, version: 'b', dismissedVersion: 'b' }), false);
  assert.equal(shouldNotifyUpdate({ controller: true, waiting: true, version: 'c', dismissedVersion: 'b' }), true);
  assert.equal(shouldNotifyUpdate(null), false);
});

test('shouldReloadOnControllerChange: ilk claim yenilemez; güncelleme (sonradan "Yenile" dahil) yeniler', () => {
  // İlk ziyaret: clients.claim() ile ilk kez denetime girme → yenileme yok
  assert.equal(shouldReloadOnControllerChange({ hadController: false, updateRequested: false, reloading: false }), false);
  // İlk ziyarette açılan sekme sonra "Yenile" dedi (hadController açılışta false idi) → yenile
  assert.equal(shouldReloadOnControllerChange({ hadController: false, updateRequested: true, reloading: false }), true);
  // Açılışta denetlenen sayfa (başka sekmeden güncelleme dahil) → yenile
  assert.equal(shouldReloadOnControllerChange({ hadController: true, updateRequested: false, reloading: false }), true);
  // Yenileme sürüyor → tekrar yok
  assert.equal(shouldReloadOnControllerChange({ hadController: true, updateRequested: true, reloading: true }), false);
  // Görüntüleyicide çizim açık: başka sekmenin güncellemesi yenilemez, bu sekmede istenen yeniler
  assert.equal(shouldReloadOnControllerChange({ hadController: true, updateRequested: false, reloading: false, keepOpen: true }), false);
  assert.equal(shouldReloadOnControllerChange({ hadController: true, updateRequested: true, reloading: false, keepOpen: true }), true);
  assert.equal(shouldReloadOnControllerChange(null), false);
});

test('pwa.js: "Yenile" SKIP_WAITING öncesi updateRequested kurar; controllerchange saf karara bağlı ve hadController güncellenir', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/ext/pwa.js'), 'utf8');
  const i = src.indexOf('updateRequested = true;');
  const j = src.indexOf("postMessage({ type: 'SKIP_WAITING' })");
  assert.ok(i > 0 && j > i, 'updateRequested SKIP_WAITING gönderilmeden önce true olmalı');
  assert.match(src, /shouldReloadOnControllerChange\(\{ hadController, updateRequested, reloading, keepOpen: !!\(registry\.viewerOpen && H\(\)\?\.app\?\.fileName\) \}\)/);
  assert.match(src, /hadController = true;/);
  assert.doesNotMatch(src, /if \(!hadController \|\| reloading\) return;/);
});

test('shouldCheckUpdate: 60 dk aralık', () => {
  assert.equal(shouldCheckUpdate(0, 1000), true);
  assert.equal(shouldCheckUpdate(NaN, 1000), true);
  assert.equal(shouldCheckUpdate(1000, 1000 + 59 * 60e3), false);
  assert.equal(shouldCheckUpdate(1000, 1000 + 60 * 60e3), true);
  assert.equal(shouldCheckUpdate(1000, 1500, 400), true);
});

test('installMode', () => {
  assert.equal(installMode({ desktop: true, hasPrompt: true }), 'desktop');
  assert.equal(installMode({ standalone: true, hasPrompt: true }), 'installed');
  assert.equal(installMode({ secure: false, hasPrompt: true }), 'insecure');
  assert.equal(installMode({ secure: true, hasPrompt: true }), 'prompt');
  assert.equal(installMode({ secure: true, ios: true }), 'ios-manual');
  assert.equal(installMode({ secure: true }), 'unsupported');
  assert.equal(installMode(), 'unsupported');
});

test('warmGroups / statusRows / fmtMB', () => {
  const p = buildPlan(fixture());
  assert.deepEqual(warmGroups(p, 'tr'), []);
  assert.deepEqual(warmGroups(p, 'en'), ['locale:en']);
  assert.deepEqual(warmGroups(p, 'ja'), []);
  assert.deepEqual(warmGroups(null, 'ja'), ['locale:ja']);
  assert.deepEqual(statusRows({ groups: [
    { id: 'dwg', bytes: 10, files: 2, cached: 2 }, { id: 'pdf', bytes: 5, files: 2, cached: 1 },
    { id: 'locale:en', bytes: 3, files: 24, cached: 0 }, { id: 'x', files: 0 }] }).map((r) => r.state), ['full', 'partial', 'none', 'empty']);
  assert.deepEqual(statusRows(null), []);
  assert.equal(fmtMB(7_683_835, 'en'), '7.7 MB');
  assert.equal(fmtMB(0, 'en'), '0.0 MB');
});

// ------------------------------------------------------------------ service worker kaynağı ve davranışı

test('swSource: sessiz skipWaiting yok; skipWaiting yalnız SKIP_WAITING iletisinde; OCCT ve meta önbelleği silinmez', () => {
  const p = buildPlan(fixture());
  const src = swSource(p.core, 'v1', { groups: p.groups, coreBytes: p.coreBytes, occtCacheName: 'voltcad-occt' });
  assert.doesNotThrow(() => new Function(src), 'geçerli JS');
  const install = /addEventListener\('install'[\s\S]*?\n\}\);/.exec(src)[0];
  assert.ok(!install.includes('skipWaiting'), 'kurulumda skipWaiting yok');
  const calls = src.match(/self\.skipWaiting\(\)/g) || [];
  assert.equal(calls.length, 1);
  assert.match(src, /if \(d\.type === 'SKIP_WAITING'\) \{ self\.skipWaiting\(\); return; \}/);
  assert.match(src, /k !== CACHE && k !== OCCT_CACHE && k !== META/);
  assert.ok(src.includes(JSON.stringify(META_CACHE_NAME)));
  const assets = JSON.parse(/const ASSETS = (\[.*?\]);/.exec(src)[1]);
  assert.deepEqual(assets, p.core);
  const groups = JSON.parse(/const GROUPS = (\{.*?\});/.exec(src)[1]);
  assert.deepEqual(Object.keys(groups), Object.keys(p.groups));
  assert.ok(!JSON.stringify(groups).includes('wasm/occt'));
});

test('vite.config.js: swSource sarmalayıcısı OCCT önbellek adını verir; eklenti katmanlı planı kullanır', async () => {
  const { swSource: viteSw } = await import(pathToFileURL(path.join(ROOT, 'vite.config.js')).href);
  const { OCCT_CACHE_NAME } = await import('../src/brep/manifest.js');
  const src = viteSw(['./'], 'v9');
  assert.ok(src.includes(`const OCCT_CACHE = ${JSON.stringify(OCCT_CACHE_NAME)};`));
  const cfg = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8');
  assert.match(cfg, /buildPlan\(entries\)/);
  assert.match(cfg, /order: 'post'/);
});

/** Küçük Cache Storage + SW küresel ortamı taklidi */
function makeSwEnv({ scope = 'https://ex.test/app/', network = {} } = {}) {
  const stores = new Map();
  const keyOf = (r, ignoreSearch) => { const u = new URL(typeof r === 'string' ? r : r.url, scope + 'sw.js'); return ignoreSearch ? u.origin + u.pathname : u.href; };
  class FakeCache {
    constructor() { this.m = new Map(); }
    async match(r, o = {}) { const k = keyOf(r, !!o.ignoreSearch); for (const [kk, v] of this.m) if ((o.ignoreSearch ? kk.split('?')[0] : kk) === k) return v.clone(); return undefined; }
    async put(r, res) { this.m.set(keyOf(r), res); }
    async add(r) { const req = typeof r === 'string' ? new Request(new URL(r, scope).href) : r; env.modes.push(req.cache); env.byUrl.set(req.url, req.cache); const res = await env.fetch(req); if (!res.ok) throw new Error('bad'); this.m.set(keyOf(r), res); }
    async addAll(list) { for (const r of list) await this.add(typeof r === 'string' ? new URL(r, scope).href : r); }
    async keys() { return [...this.m.keys()].map((u) => new Request(u)); }
    async delete(r, o = {}) { const k = keyOf(r, !!o.ignoreSearch); let hit = false; for (const kk of [...this.m.keys()]) if ((o.ignoreSearch ? kk.split('?')[0] : kk) === k) { this.m.delete(kk); hit = true; } return hit; }
  }
  const caches = {
    async open(n) { if (!stores.has(n)) stores.set(n, new FakeCache()); return stores.get(n); },
    async keys() { return [...stores.keys()]; },
    async delete(n) { return stores.delete(n); },
    async match(r) { for (const c of stores.values()) { const x = await c.match(r); if (x) return x; } return undefined; },
  };
  const listeners = {};
  const fetched = [];
  const env = {
    fetched, stores, listeners, modes: [], byUrl: new Map(),
    offline: false,
    async fetch(req) {
      const url = typeof req === 'string' ? req : req.url;
      fetched.push(url);
      if (env.offline) throw new TypeError('offline');
      const body = network[new URL(url).pathname];
      return body == null ? new Response('nf', { status: 404 }) : new Response(body, { status: 200 });
    },
  };
  const self = {
    registration: { scope },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: () => { env.skipped = (env.skipped || 0) + 1; return Promise.resolve(); },
    clients: { claim: () => Promise.resolve() },
  };
  env.self = self;
  env.caches = caches;
  return env;
}
function loadSw(src, env) {
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', 'location', 'Response', src)(env.self, env.caches, env.fetch, new URL(env.self.registration.scope), Response);
}
async function fire(env, type, extra = {}) {
  const waits = [];
  let responded = null;
  const ev = { waitUntil: (p) => waits.push(p), respondWith: (p) => { responded = p; }, ...extra };
  env.listeners[type](ev);
  const res = responded ? await responded : undefined;
  await Promise.all(waits);
  for (let i = 0; i < 3; i++) await Promise.all(waits.slice()); // respondWith içinde eklenen waitUntil'ler
  return res;
}
const fakeReq = (url, mode = 'cors') => ({ url, method: 'GET', mode });

test('SW davranışı: kurulumda çekirdek, ilk kullanımda grup + işaret, yeni sürüm kullanılan grubu yeniden indirir, bekleme atlanmaz', async () => {
  const p = buildPlan(fixture());
  const network = {};
  for (const f of [...p.core, ...Object.values(p.groups).flatMap((g) => g.files)]) network['/app/' + (f === './' ? '' : f)] = 'body:' + f;
  const env = makeSwEnv({ network });
  loadSw(swSource(p.core, 'v1', { groups: p.groups, coreBytes: p.coreBytes }), env);
  await fire(env, 'install');
  assert.equal(env.skipped || 0, 0, 'kurulumda skipWaiting çağrılmaz');
  const v1 = env.stores.get('voltcad-v1');
  assert.equal(v1.m.size, p.core.length, 'yalnız çekirdek');
  const HASHED = /\/assets\/.+-[\w-]{8}\.\w+$/;
  const modesOk = (e) => [...e.byUrl].every(([u, m]) => m === (HASHED.test(u) ? 'default' : 'reload'));
  assert.ok(env.modes.length >= p.core.length && modesOk(env), 'karmasız dosyalar HTTP önbelleğini atlar (reload); karmalılar ikinci kez inmez');
  assert.equal(env.byUrl.get('https://ex.test/app/index.html'), 'reload');
  assert.equal(env.byUrl.get('https://ex.test/app/assets/main-BBBBBBBB.js'), 'default');
  assert.ok(!env.fetched.some((u) => u.includes('libredwg') || u.includes('/assets/core-')), 'isteğe bağlı dosya kurulumda inmez');
  await fire(env, 'activate');

  // DWG ilk kullanım: ağdan gelir, önbelleğe girer, grup "kullanıldı" diye işaretlenir
  const dwgUrl = 'https://ex.test/app/assets/libredwg-web-DDDDDDDD.wasm';
  const r1 = await fire(env, 'fetch', { request: fakeReq(dwgUrl) });
  assert.equal(await r1.text(), 'body:assets/libredwg-web-DDDDDDDD.wasm');
  assert.ok(await v1.match(dwgUrl));
  const used = await (await env.stores.get(META_CACHE_NAME).match('used-groups')).json();
  assert.deepEqual(used, ['dwg']);

  // çevrimdışı: çekirdek ve gezinme önbellekten
  env.offline = true;
  const nav = await fire(env, 'fetch', { request: fakeReq('https://ex.test/app/?file=a.dxf', 'navigate') });
  assert.equal(await nav.text(), 'body:./');
  const main = await fire(env, 'fetch', { request: fakeReq('https://ex.test/app/assets/main-BBBBBBBB.js') });
  assert.equal(await main.text(), 'body:assets/main-BBBBBBBB.js');
  const deep = await fire(env, 'fetch', { request: fakeReq('https://ex.test/app/deep/page', 'navigate') });
  assert.equal(await deep.text(), 'body:index.html', 'önbellekte olmayan gezinme → index.html');
  await assert.rejects(fire(env, 'fetch', { request: fakeReq('https://ex.test/app/assets/pdf.worker.min-EEEEEEEE.mjs') }), 'gezinme olmayan istek index.html ile yanıtlanmaz');
  env.offline = false;

  // OCCT istekleri ayrı kalıcı önbellekte; dış köken ve POST dokunulmaz
  network['/app/wasm/occt/5.27.0/index.js'] = 'occt';
  await fire(env, 'fetch', { request: fakeReq('https://ex.test/app/wasm/occt/5.27.0/index.js') });
  assert.ok(await env.stores.get('voltcad-occt').match('https://ex.test/app/wasm/occt/5.27.0/index.js'));
  assert.equal(await fire(env, 'fetch', { request: fakeReq('https://other.test/x.js') }), undefined);
  assert.equal(await fire(env, 'fetch', { request: { url: 'https://ex.test/app/x', method: 'POST', mode: 'cors' } }), undefined);

  // PWA_CACHE: seçilen grup ilerleme iletileriyle indirilir
  const msgs = [];
  await fire(env, 'message', { data: { type: 'PWA_CACHE', groups: ['locale:en', 'bilinmeyen'] }, ports: [{ postMessage: (m) => msgs.push(m) }] });
  assert.deepEqual(msgs.filter((m) => m.type === 'PWA_PROGRESS').map((m) => m.done), [1, 2]);
  const fin = msgs.find((m) => m.type === 'PWA_CACHED');
  assert.deepEqual(fin.groups, ['locale:en']);
  assert.equal(fin.failed, 0);
  // PWA_PLAN durumu
  const st = [];
  await fire(env, 'message', { data: { type: 'PWA_PLAN' }, ports: [{ postMessage: (m) => st.push(m) }] });
  const byId = Object.fromEntries(st[0].groups.map((g) => [g.id, g]));
  assert.equal(st[0].version, 'v1');
  assert.equal(st[0].coreCached, p.core.length);
  assert.equal(byId.dwg.cached, 1);
  assert.equal(byId['locale:en'].cached, 2);
  assert.equal(byId['locale:ru'].cached, 0);
  assert.equal(byId.dwg.used, true);

  // Yeni sürüm (v2): çekirdek + daha önce kullanılan gruplar (dwg, locale:en) kurulumda; ru inmez. Bekleme atlanmaz.
  const env2 = makeSwEnv({ network });
  env2.stores.set(META_CACHE_NAME, env.stores.get(META_CACHE_NAME));
  env2.stores.set('voltcad-v1', v1);
  env2.stores.set('voltcad-occt', env.stores.get('voltcad-occt'));
  env2.stores.set('eski-baska', new (v1.constructor)());
  loadSw(swSource(p.core, 'v2', { groups: p.groups, coreBytes: p.coreBytes }), env2);
  await fire(env2, 'install');
  assert.equal(env2.skipped || 0, 0);
  const v2 = env2.stores.get('voltcad-v2');
  assert.ok(await v2.match('https://ex.test/app/wasm/libredwg-write.wasm'), 'kullanılan dwg grubu yeniden indirildi');
  assert.ok(modesOk(env2), 'grup yeniden indirmesi de aynı kurala uyar');
  assert.equal(env2.byUrl.get('https://ex.test/app/wasm/libredwg-write.wasm'), 'reload');
  assert.ok(await v2.match('https://ex.test/app/assets/net-GGGGGGGG.js'), 'kullanılan dil grubu');
  assert.equal(await v2.match('https://ex.test/app/assets/core-HHHHHHHH.js'), undefined, 'kullanılmayan dil inmez');
  assert.ok(env2.stores.has('voltcad-v1'), 'etkinleşmeden önce eski önbellek durur');
  // Kullanıcı "Yenile" → SKIP_WAITING → etkinleşme eski sürüm önbelleklerini siler, OCCT ve meta kalır
  await fire(env2, 'message', { data: { type: 'SKIP_WAITING' } });
  assert.equal(env2.skipped, 1);
  await fire(env2, 'activate');
  assert.deepEqual([...env2.stores.keys()].sort(), [META_CACHE_NAME, 'voltcad-occt', 'voltcad-v2'].sort());

  // PWA_FORGET: grup silinir ve işareti kalkar
  const fm = [];
  await fire(env2, 'message', { data: { type: 'PWA_FORGET', groups: ['dwg'] }, ports: [{ postMessage: (m) => fm.push(m) }] });
  assert.equal(fm[0].type, 'PWA_FORGOT');
  assert.equal(await v2.match('https://ex.test/app/wasm/libredwg-write.wasm'), undefined);
  const used2 = await (await env2.stores.get(META_CACHE_NAME).match('used-groups')).json();
  assert.ok(!used2.includes('dwg') && used2.includes('locale:en'));
});

test('SW: isteğe bağlı grup indirilemezse kurulum yine de tamamlanır; çekirdek dosyası 404 ise kurulum düşer', async () => {
  const p = buildPlan(fixture());
  const network = {};
  for (const f of p.core) network['/app/' + (f === './' ? '' : f)] = 'x';
  const env = makeSwEnv({ network });
  const meta = await env.caches.open(META_CACHE_NAME);
  await meta.put('used-groups', new Response(JSON.stringify(['dwg', 'kaldirilmis-grup'])));
  loadSw(swSource(p.core, 'v3', { groups: p.groups }), env);
  await fire(env, 'install'); // dwg dosyaları 404 → en iyi çaba, hata yok
  assert.equal(env.stores.get('voltcad-v3').m.size, p.core.length);
  const env2 = makeSwEnv({ network: {} });
  loadSw(swSource(p.core, 'v4', { groups: p.groups }), env2);
  await assert.rejects(fire(env2, 'install'));
});

// ------------------------------------------------------------------ manifest, ikonlar, index.html, Electron

function pngSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('manifest: .vcad/.dwg/.dxf dosya işleyicisi, 192/512/maskelenebilir ikonlar, kimlik ve kapsam', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
  assert.equal(m.id, './');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.display, 'standalone');
  const exts = m.file_handlers.flatMap((fh) => Object.values(fh.accept).flat());
  for (const e of ['.vcad', '.dwg', '.dxf']) assert.ok(exts.includes(e), e);
  const vcad = m.file_handlers.find((fh) => Object.values(fh.accept).flat().includes('.vcad'));
  assert.ok(Object.keys(vcad.accept).includes('application/x-voltcad'), 'MIME package.json fileAssociations ile aynı');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.build.fileAssociations.some((a) => a.ext === 'vcad' && a.mimeType === 'application/x-voltcad'));
  const sizes = (purpose) => m.icons.filter((i) => (i.purpose || 'any').split(' ').includes(purpose)).map((i) => i.sizes);
  assert.ok(sizes('any').includes('192x192'));
  assert.ok(sizes('any').includes('512x512'));
  assert.ok(sizes('maskable').includes('512x512'));
  for (const ic of m.icons) {
    const f = path.join(ROOT, 'public', ic.src);
    assert.ok(fs.existsSync(f), ic.src);
    if (ic.type === 'image/png') assert.deepEqual(pngSize(f), ic.sizes.split('x').map(Number), ic.src);
  }
  // SHELL_FILES içindeki her public dosyası gerçekten var (eksikse buildPlan sessizce atlar → çevrimdışı ikon olmaz)
  for (const f of SHELL_FILES) if (!['./', 'index.html'].includes(f)) assert.ok(fs.existsSync(path.join(ROOT, 'public', f)), f);
});

test('ikonlar: boylar, saydamlık ve Windows .ico içeriği (tools/marka-ikonlar.cjs)', () => {
  assert.deepEqual(pngSize(path.join(ROOT, 'public/icons/apple-touch-icon-180.png')), [180, 180]);
  assert.deepEqual(pngSize(path.join(ROOT, 'build/icon.png')), [1024, 1024]);
  // maskelenebilir ve Apple ikonu saydam değil (renk türü 2 = RGB)
  for (const f of ['maskable-512.png', 'apple-touch-icon-180.png']) assert.equal(fs.readFileSync(path.join(ROOT, 'public/icons', f))[25], 2, f);
  const ico = fs.readFileSync(path.join(ROOT, 'build/icon.ico')), sizes = [];
  for (let i = 0; i < ico.readUInt16LE(4); i++) sizes.push(ico[6 + 16 * i] || 256);
  for (const n of [16, 32, 48, 256]) assert.ok(sizes.includes(n), n + ' px');
  for (const f of ['voltcad-logo.svg', 'voltcad-yazi.svg']) assert.match(fs.readFileSync(path.join(ROOT, 'public', f), 'utf8'), /<title>VoltCad</);
});

test('index.html: viewport-fit=cover, apple-touch-icon 180 px, manifest bağlantısı', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/);
  const m = /<link rel="apple-touch-icon" sizes="180x180" href="\.\/([^"]+)"/.exec(html);
  assert.ok(m);
  assert.deepEqual(pngSize(path.join(ROOT, 'public', m[1])), [180, 180]);
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(html, /http-equiv="Content-Security-Policy"/, 'CSP egress-gate biriminde; burada yalnız varlığı denetlenir');
});

test('Electron SW kaydetmez: src/main.js `!desktop` koşulu korunur; ext modülü Node/Electron ortamında etkisiz', async () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.match(main, /if \(!desktop && 'serviceWorker' in navigator[^\n]*\n\s*window\.addEventListener\('load', \(\) => navigator\.serviceWorker\.register\('\.\/sw\.js'\)/);
  const { registry } = await import('../src/ext-api.js');
  const before = registry.menu.length;
  await import('../src/ext/pwa.js');
  assert.equal(registry.commands.PWADURUM, 'pwastatus');
  assert.equal(registry.commands.PWASTATUS, 'pwastatus');
  assert.equal(registry.commands.UYGULAMAYUKLE, 'pwainstall');
  assert.equal(registry.commands.GUNCELLEMEDENETLE, 'pwaupdate');
  assert.equal(typeof registry.actions.pwastatus, 'function');
  assert.equal(registry.menu.length, before, 'service worker olmayan ortamda menü öğesi eklenmez');
});

test('kendi PDF yazıcımızın parçası pdf.js sanılmaz: çekirdekte kalır', () => {
  assert.deepEqual(classifyAsset({ fileName: 'assets/pdf-AAAAAAAA.js', moduleIds: ['D:/x/src/pdf.js', 'D:/x/src/plot/bookfont.js'] }), { tier: 'core', group: null });
  assert.equal(classifyAsset({ fileName: 'assets/pdf-BBBBBBBB.js', moduleIds: ['D:/x/node_modules/pdfjs-dist/build/pdf.mjs'] }).group, 'pdf');
  assert.equal(classifyAsset({ fileName: 'assets/pdf-BBBBBBBB.js' }).group, 'pdf');
});
