// Ü6.6 ücretsiz web görüntüleyici: ayrı Vite derleme hedefi. `npm run build:viewer` → dist-viewer/ (index.html,
// sw.js, varlıklar). Ayrıntı: docs/features/web-goruntuleyici.md; barındırma: docs/hosting/viewer/.
//
// Tam düzenleyiciden farkları (bütün kararlar saf modüllerde, testli: tests/web-viewer.test.js):
//   - giriş viewer.html → src/viewer/boot.js (kalıcı inceleme modu: src/viewer/app.js);
//   - src/main.js'teki eklenti glob'u, dosya değiştirilmeden, düzenleme / hesap eklentilerini dışlayacak biçimde
//     yeniden yazılır (src/viewer/manifest.js rewriteExtGlob); derleme sonunda paket içeriği denetlenir ve dışlanan
//     bir modül pakete girmişse derleme DURUR (bundleViolations);
//   - public/ altındaki sözleşme metinleri (legal/) çıktıya ve çevrimdışı önbellek planına girmez (VIEWER_EXCLUDED_PUBLIC);
//   - dar CSP <meta> olarak eklenir (src/viewer/csp.js); özel alan adı yer tutucusu (%VIEWER_DOMAIN%) ortam
//     değişkeninden doldurulur;
//   - dil katalogları dil başına tek, süzülmüş parçaya indirgenir (tools/viewer-locales.mjs);
//   - PWA bildirimi görüntüleyiciye uyarlanır (.vcad ilişkilendirmesi yok; viewerWebManifest);
//   - GPL-3 yükümlülükleri: LICENSE.txt ve THIRD-PARTY.txt pakete eklenir (tools/viewer-notices.mjs), Hakkında
//     penceresi yayımlanan sürümün kaynak kodunu gösterir (VITE_VIEWER_SOURCE_URL);
//   - yer tutucu ayar kalmışsa uyarı yazar; VITE_VIEWER_RELEASE=1 ile derleme DURUR (yayın derlemesi böyle yapılmalı);
//   - çıktıdaki viewer.html, alan adının kökünde sunulmak üzere index.html adını alır.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { defineConfig, loadEnv } from 'vite';
import preloadMain from './tools/vite-preload-main.mjs';
import { serviceWorker } from './vite.config.js';
import { viewerLocales } from './tools/viewer-locales.mjs';
import { rewriteExtGlob, dropElReport, dropPanelUi, viewerImports, lateViolations, startupChunks, orphanWorkers, bundleViolations, viewerWebManifest, isExcludedPublic, VIEWER_EXCLUDED_EXT, VIEWER_EXCLUDED_PUBLIC } from './src/viewer/manifest.js';
import { removeEmbindCodegen, removeGlobalFallback, codegenViolations } from './src/viewer/noeval.js';
import { injectCsp } from './src/viewer/csp.js';
import { makeViewerConfig, placeholdersInUse } from './src/viewer/config.js';
import { LICENSE_FILE, NOTICES_FILE } from './src/viewer/dialogs.js';
import { thirdPartyNotices } from './tools/viewer-notices.mjs';

const ROOT = path.resolve('.').replace(/\\/g, '/') + '/', MAIN = ROOT + 'src/main.js';

/** new Function kullanan WASM yapıştırıcıları (libredwg, planegcs) CSP'ye uygun kapanışlara çevrilir; işçilerde de çalışır. */
export function noEvalPlugin() {
  return {
    name: 'voltcad-viewer-noeval',
    enforce: 'pre',
    transform(code, id) {
      if (!/\.[cm]?js(?:$|\?)/.test(String(id))) return null;
      const out = removeEmbindCodegen(code) ?? removeGlobalFallback(code);
      return out == null ? null : { code: out, map: null };
    },
    // pdf.js işçisi dönüştürülmeden, dosya olarak yayılır
    generateBundle(_o, bundle) {
      for (const [f, o] of Object.entries(bundle)) if (o.type === 'asset' && /\.m?js$/.test(f)) { const out = removeGlobalFallback(typeof o.source === 'string' ? o.source : Buffer.from(o.source).toString('utf8')); if (out != null) o.source = out; }
    },
  };
}

/** Kısıt çözücüsü (PlaneGCS, 0,5 MB) yalnız düzenlemede kullanılır (src/ext/constraints2.js startGcs): içe aktarmaları kaldırılır. */
function noSolver() {
  return {
    name: 'voltcad-viewer-nosolver',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/(?:ext\/constraints2|gcs-adapter)\.js$/.test(String(id).replace(/\\/g, '/'))) return null;
      const out = code.replace(/import\('@salusoft89\/planegcs[^']*'\)/g, "Promise.reject(new Error('PlaneGCS yok'))");
      if (out === code) this.error('web görüntüleyici: PlaneGCS içe aktarması bulunamadı (vite.config.viewer.js noSolver)');
      return { code: out, map: null };
    },
    // dosya yine de yayılıyor (hiçbir parça başvurmaz): çevrimdışı plandan ÖNCE silinir
    generateBundle: { order: 'post', handler(_o, bundle) { for (const f of Object.keys(bundle)) if (/(^|\/)planegcs-[^/]*\.wasm$/.test(f)) delete bundle[f]; } },
  };
}

/** Derlemedeki kaynak değişiklikleri (dil süzgeci de aynısını görür): eklenti glob'u, elektrik hesap raporu, pano ve metraj pencereleri, geç yüklenen / düşürülen içe aktarmalar. */
export function viewerSource(code, file) {
  const out = file === MAIN ? rewriteExtGlob(dropPanelUi(dropElReport(code))) : code;
  return file.startsWith(ROOT) ? viewerImports(out, file.slice(ROOT.length)) : out;
}

/** Başvurulmayan işçi dosyaları çevrimdışı plandan ÖNCE silinir (ör. ışınırlık işçisi: hesap görüntüleyicide yok). */
export function noOrphanWorkers() {
  return {
    name: 'voltcad-viewer-noorphan',
    generateBundle: { order: 'post', handler(_o, bundle) { for (const f of orphanWorkers(bundle)) delete bundle[f]; } },
  };
}

/** pdf.js'in taranmış resim çözücüleri (JBIG2, JPEG 2000, ICC) ve lisansları: yalnız öyle bir PDF açılınca kendi kökenimizden iner. */
export function pdfWasm(dir = path.resolve('node_modules/pdfjs-dist/wasm')) {
  return {
    name: 'voltcad-viewer-pdfwasm',
    generateBundle() {
      for (const f of ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']) this.emitFile({ type: 'asset', fileName: 'pdfwasm/' + f, source: fs.readFileSync(path.join(dir, f)) });
      const lic = fs.readdirSync(dir).filter((f) => /^LICENSE_.*(JBIG2|OPENJPEG|QCMS)$/.test(f)).sort();
      this.emitFile({ type: 'asset', fileName: 'pdfwasm/LICENSE.txt', source: lic.map((f) => `==== ${f} ====\n${fs.readFileSync(path.join(dir, f), 'utf8')}`).join('\n') });
      // Adobe karakter tabloları (BSD): Asya dillerinde gömülü olmayan yazı; tek dosya, yalnız gerekince iner
      const cm = path.join(dir, '../cmaps');
      for (const f of fs.readdirSync(cm).sort()) if (f.endsWith('.bcmap')) this.emitFile({ type: 'asset', fileName: 'pdfcmaps/' + f, source: fs.readFileSync(path.join(cm, f)) });
      this.emitFile({ type: 'asset', fileName: 'pdfcmaps/LICENSE.txt', source: fs.readFileSync(path.join(cm, 'LICENSE'), 'utf8') });
    },
  };
}

/** Sürüm (package.json) ve commit (git; yoksa boş) — ortamda verilmişse o kullanılır. */
export function buildIdentity(env = process.env) {
  let commit = env.VITE_VIEWER_COMMIT || '';
  if (!commit) try { commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* git yok: arşivden derleme */ }
  return { VITE_VIEWER_VERSION: env.VITE_VIEWER_VERSION || JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version, VITE_VIEWER_COMMIT: commit };
}

/** Görüntüleyici derleme eklentisi (dışa açık: test sahte paketle çağırır). */
export function viewerPlugin({ env = process.env } = {}) {
  const cfg = makeViewerConfig(env);
  const host = cfg.domain;
  return {
    name: 'voltcad-viewer',
    enforce: 'pre',
    transform(code, id) {
      const out = viewerSource(code, String(id).replace(/\\/g, '/').replace(/[?#].*$/, ''));
      return out === code ? null : { code: out, map: null };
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
        const early = lateViolations(bundle);
        if (early.length) this.error(`web görüntüleyici: geç yüklenmesi gereken modül ilk yüklemeye girdi: ${early.join(', ')} (src/viewer/manifest.js VIEWER_LATE_MODULES)`);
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
        this.emitFile({ type: 'asset', fileName: LICENSE_FILE, source: fs.readFileSync(path.resolve('LICENSE'), 'utf8') });
        this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: thirdPartyNotices(path.resolve('.'), cfg) });
        const ph = placeholdersInUse(cfg);
        if (ph.length && env.VITE_VIEWER_RELEASE === '1') this.error(`web görüntüleyici yayın derlemesi: ayarlanmamış ya da geçersiz değişken: ${ph.join(', ')} (docs/features/web-goruntuleyici.md §Derleme)`);
        if (ph.length) this.warn(`web görüntüleyici yer tutucularla derlendi; yayından önce ayarlayın: ${ph.join(', ')}`);
      },
    },
    // Vite public/ klasörünü süzmeden kopyalar (paket yazılmadan önce): dışlananlar yazımdan sonra çıktıdan silinir
    writeBundle(opts) {
      if (opts?.dir) for (const d of VIEWER_EXCLUDED_PUBLIC) fs.rmSync(path.join(opts.dir, d), { recursive: true, force: true });
    },
  };
}

export default defineConfig(({ mode }) => {
  // .env dosyaları + ortam değişkenleri: uygulama (import.meta.env) ve eklenti aynı değerleri görür
  const fromEnv = loadEnv(mode, path.resolve('.'), 'VITE_');
  const id = buildIdentity(fromEnv);
  const env = { ...fromEnv, ...id };
  return {
    base: './',
    define: { 'import.meta.env.VOLTCAD_VIEWER': 'true', ...Object.fromEntries(Object.entries(id).map(([k, v]) => [`import.meta.env.${k}`, JSON.stringify(v)])) },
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
    plugins: [noSolver(), noEvalPlugin(), pdfWasm(), viewerPlugin({ env }), noOrphanWorkers(),
      viewerLocales({ entries: ['src/viewer/boot.js', 'viewer.html'], transform: viewerSource }),
      serviceWorker({ skipPublic: isExcludedPublic, viewer: true, startup: startupChunks }), preloadMain()],
  };
});
