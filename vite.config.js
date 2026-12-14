import { defineConfig } from 'vite';
import preloadMain from './tools/vite-preload-main.mjs'; // i18n/core: boot.js → main.js modulepreload
import copyLocales from './tools/vite-locales.mjs'; // i18n/misc: Electron ana süreci için dist/locales/<dil>/*.json

// Derleme sonunda tüm dosyaları önbelleğe alan service worker üretir (web sürümünün çevrimdışı çalışması için)
function serviceWorker() {
  return {
    name: 'voltcad-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const extra = ['./', 'index.html', 'favicon.svg', 'icon-512.png', 'manifest.webmanifest'];
      const version = Date.now().toString(36);
      const src = `// VoltCAD service worker (otomatik üretildi)
const CACHE = 'voltcad-${version}';
const ASSETS = ${JSON.stringify([...new Set([...extra, ...files])])};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true, ignoreVary: true }).then((r) => r || fetch(e.request).then((res) => {
    if (res.ok && u.pathname.startsWith(new URL('./', self.registration.scope).pathname)) { const cp = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
    return res;
  }).catch(() => caches.match('index.html'))));
});
`;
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
