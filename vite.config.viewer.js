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
//   - PWA bildirimi görüntüleyiciye uyarlanır (.vcad ilişkilendirmesi yok; viewerWebManifest);
//   - çıktıdaki viewer.html, alan adının kökünde sunulmak üzere index.html adını alır.
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import preloadMain from './tools/vite-preload-main.mjs';
import { serviceWorker } from './vite.config.js';
import { rewriteExtGlob, bundleViolations, viewerWebManifest, VIEWER_EXCLUDED_EXT } from './src/viewer/manifest.js';
import { removeEmbindCodegen, codegenViolations } from './src/viewer/noeval.js';
import { injectCsp } from './src/viewer/csp.js';
import { safeDomain, safeHttpsUrl, DOMAIN_PLACEHOLDER, PRO_URL_PLACEHOLDER, CONTACT_PLACEHOLDER, placeholdersInUse } from './src/viewer/config.js';

const MAIN = path.resolve('src/main.js').replace(/\\/g, '/');

/** new Function kullanan WASM yapıştırıcıları (libredwg, planegcs) CSP'ye uygun kapanışlara çevrilir; işçilerde de çalışır. */
export function noEvalPlugin() {
  return {
    name: 'voltcad-viewer-noeval',
    enforce: 'pre',
    transform(code, id) {
      if (!/\.[cm]?js(?:$|\?)/.test(String(id))) return null;
      const out = removeEmbindCodegen(code);
      return out == null ? null : { code: out, map: null };
    },
  };
}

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
        for (const [name, o] of Object.entries(bundle)) {
          if (!/\.m?js$/.test(name)) continue;
          const cg = codegenViolations(o.type === 'chunk' ? o.code : String(o.source));
          if (cg.length) this.error(`web görüntüleyici: ${name} çalışma anında kod üretiyor (CSP 'unsafe-eval' ister): ${cg.slice(0, 5).join(', ')} (src/viewer/noeval.js)`);
        }
        const html = bundle['viewer.html'];
        if (html) { delete bundle['viewer.html']; this.emitFile({ type: 'asset', fileName: 'index.html', source: html.source }); }
        // public/ kopyasının yerine geçer (Vite public klasörünü paketten önce yazar)
        this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: viewerWebManifest(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8')) });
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
  worker: { format: 'es', plugins: () => [noEvalPlugin()] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    outDir: 'dist-viewer',
    emptyOutDir: true,
    rollupOptions: { input: { viewer: path.resolve('viewer.html') } },
  },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
  // sıra önemli: viewerPlugin generateBundle (post) viewer.html → index.html adını, serviceWorker'dan ÖNCE değiştirir
  plugins: [noEvalPlugin(), viewerPlugin(), serviceWorker(), preloadMain()],
});
