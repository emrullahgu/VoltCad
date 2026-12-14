import { defineConfig } from 'vite';
import preloadMain from './tools/vite-preload-main.mjs'; // i18n/core: boot.js → main.js modulepreload
import copyLocales from './tools/vite-locales.mjs'; // i18n/misc: Electron ana süreci için dist/locales/<dil>/*.json
import { OCCT_CACHE_NAME } from './src/brep/manifest.js'; // occt-runtime: kalıcı OCCT önbelleği adı

// occt-runtime (Dalga 4): OCCT yapıştırıcısı (public/wasm/occt/<sürüm>/) SW ön-önbellek listesine GİRMEZ; WASM zaten
// kurulumda/public'te yok, ilk kullanımda onayla indirilir (src/brep/manifest.js). wasm/occt/ istekleri sürümden bağımsız,
// kalıcı OCCT_CACHE_NAME önbelleğinden sunulur ve yeni sürüm etkinleşince SİLİNMEZ (indirilen modül çevrimdışı kalır).
export const SW_PRECACHE_EXCLUDE = /(^|\/)wasm\/occt\//;
/** Ön-önbellek listesi (harita dosyaları ve wasm/occt/ hariç) */
export function swAssetList(files, extra = ['./', 'index.html', 'favicon.svg', 'icon-512.png', 'manifest.webmanifest']) {
  return [...new Set([...extra, ...files])].filter((f) => !f.endsWith('.map') && !SW_PRECACHE_EXCLUDE.test(f));
}
/** service worker kaynağı */
export function swSource(assets, version) {
  return `// VoltCAD service worker (otomatik üretildi)
const CACHE = 'voltcad-${version}';
const OCCT_CACHE = ${JSON.stringify(OCCT_CACHE_NAME)};
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== OCCT_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/wasm/occt/')) {
    // OCCT yapıştırıcısı: sürümlü yol, kalıcı önbellek (önce önbellek); ön-önbellekte yok
    e.respondWith(caches.open(OCCT_CACHE).then((c) => c.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request).then((res) => {
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }))));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true, ignoreVary: true }).then((r) => r || fetch(e.request).then((res) => {
    if (res.ok && u.pathname.startsWith(new URL('./', self.registration.scope).pathname)) { const cp = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
    return res;
  }).catch(() => caches.match('index.html'))));
});
`;
}

// Derleme sonunda tüm dosyaları önbelleğe alan service worker üretir (web sürümünün çevrimdışı çalışması için)
function serviceWorker() {
  return {
    name: 'voltcad-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const src = swSource(swAssetList(Object.keys(bundle)), Date.now().toString(36));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

// base './' : hem GitHub Pages alt dizininde hem Electron app:// protokolünde çalışır
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
  plugins: [serviceWorker(), preloadMain(), copyLocales()],
});
