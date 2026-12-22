// Ü6.6 ücretsiz web görüntüleyici: ayrı Vite derleme hedefi. `npm run build:viewer` → dist-viewer/ (index.html,
// sw.js, varlıklar). Ayrıntı: docs/features/web-goruntuleyici.md; barındırma: docs/hosting/viewer/.
//
// Tam düzenleyiciden farkları (bütün kararlar saf modüllerde, testli: tests/web-viewer.test.js):
//   - giriş viewer.html → src/viewer/boot.js (kalıcı inceleme modu: src/viewer/app.js);
//   - src/main.js'teki eklenti glob'u, dosya değiştirilmeden, düzenleme / hesap eklentilerini dışlayacak biçimde
//     yeniden yazılır (src/viewer/manifest.js rewriteExtGlob); derleme sonunda paket içeriği denetlenir ve dışlanan
//     bir modül pakete girmişse derleme DURUR (bundleViolations);
//   - dar CSP <meta> olarak eklenir (src/viewer/csp.js); özel alan adı yer tutucusu (%VIEWER_DOMAIN%) ortam
//     değişkeninden doldurulur;
//   - çıktıdaki viewer.html, alan adının kökünde sunulmak üzere index.html adını alır.
import path from 'node:path';
import { defineConfig } from 'vite';
import preloadMain from './tools/vite-preload-main.mjs';
import { serviceWorker } from './vite.config.js';
import { rewriteExtGlob, bundleViolations, VIEWER_EXCLUDED_EXT } from './src/viewer/manifest.js';
import { injectCsp } from './src/viewer/csp.js';
import { safeDomain, safeHttpsUrl, DOMAIN_PLACEHOLDER, PRO_URL_PLACEHOLDER, CONTACT_PLACEHOLDER, placeholdersInUse } from './src/viewer/config.js';

const MAIN = path.resolve('src/main.js').replace(/\\/g, '/');

/** Görüntüleyici derleme eklentisi (dışa açık: test sahte paketle çağırır). */
export function viewerPlugin({ domain = process.env.VITE_VIEWER_DOMAIN } = {}) {
  const host = safeDomain(domain, DOMAIN_PLACEHOLDER);
  return {
    name: 'voltcad-viewer',
    enforce: 'pre',
    transform(code, id) {
      if (String(id).replace(/\\/g, '/').replace(/[?#].*$/, '') !== MAIN) return null;
      return { code: rewriteExtGlob(code), map: null };
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) { return injectCsp(html).split('%VIEWER_DOMAIN%').join(host); },
    },
    generateBundle: {
      order: 'post',
      handler(_opts, bundle) {
        const ids = [];
        for (const o of Object.values(bundle)) if (o.type === 'chunk') ids.push(...(o.moduleIds || Object.keys(o.modules || {})));
        const bad = bundleViolations(ids);
        if (bad.length) this.error(`web görüntüleyici paketine dışlanan eklenti girdi: ${bad.join(', ')} (src/viewer/manifest.js)`);
        const html = bundle['viewer.html'];
        if (html) { delete bundle['viewer.html']; this.emitFile({ type: 'asset', fileName: 'index.html', source: html.source }); }
        this.emitFile({ type: 'asset', fileName: 'viewer-report.json', source: JSON.stringify({ excluded: VIEWER_EXCLUDED_EXT, modules: ids.length, domain: host }, null, 1) });
        const ph = placeholdersInUse({
          domain: host, proUrl: safeHttpsUrl(process.env.VITE_VIEWER_PRO_URL, PRO_URL_PLACEHOLDER), contact: process.env.VITE_VIEWER_CONTACT || CONTACT_PLACEHOLDER,
        });
        if (ph.length) this.warn(`web görüntüleyici yer tutucularla derlendi; yayından önce ayarlayın: ${ph.join(', ')}`);
      },
    },
  };
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    outDir: 'dist-viewer',
    emptyOutDir: true,
    rollupOptions: { input: { viewer: path.resolve('viewer.html') } },
  },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
  // sıra önemli: viewerPlugin generateBundle (post) viewer.html → index.html adını, serviceWorker'dan ÖNCE değiştirir
  plugins: [viewerPlugin(), serviceWorker(), preloadMain()],
});
