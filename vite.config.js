import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { defineConfig } from 'vite';
import preloadMain from './tools/vite-preload-main.mjs'; // i18n/core: boot.js → main.js modulepreload
import copyLocales from './tools/vite-locales.mjs'; // i18n/misc: Electron ana süreci için dist/locales/<dil>/*.json
import helpPages from './tools/vite-help-pages.mjs'; // programdaki yardım sayfaları: dist/yardim/<ad>.md
import { OCCT_CACHE_NAME } from './src/brep/manifest.js'; // occt-runtime: kalıcı OCCT önbelleği adı
import { SW_PRECACHE_EXCLUDE, buildPlan, budgetReport, swSource as pwaSwSource, fmtMB } from './src/pwa/plan.js'; // pwa-kabuk
import { shareTargetSwSource } from './src/platform/files.js'; // pwa-dosya: Web Share Target POST alıcısı

// occt-runtime (Dalga 4): OCCT yapıştırıcısı (public/wasm/occt/<sürüm>/) SW ön-önbellek listesine GİRMEZ; WASM zaten
// kurulumda/public'te yok, ilk kullanımda onayla indirilir (src/brep/manifest.js). wasm/occt/ istekleri sürümden bağımsız,
// kalıcı OCCT_CACHE_NAME önbelleğinden sunulur ve yeni sürüm etkinleşince SİLİNMEZ (indirilen modül çevrimdışı kalır).
export { SW_PRECACHE_EXCLUDE };
/** Ön-önbellek listesi (harita dosyaları ve wasm/occt/ hariç) — eski düz liste; katmanlı plan için src/pwa/plan.js buildPlan */
export function swAssetList(files, extra = ['./', 'index.html', 'favicon.svg', 'icon-512.png', 'manifest.webmanifest']) {
  return [...new Set([...extra, ...files])].filter((f) => !f.endsWith('.map') && !SW_PRECACHE_EXCLUDE.test(f));
}
/** service worker kaynağı (pwa-kabuk: katmanlı önbellek, onaylı güncelleme; şablon src/pwa/plan.js) */
export function swSource(assets, version, opts = {}) {
  // pwa-dosya (Dalga 4C): manifest share_target POST alıcısı şablonun SONUNA eklenir (şablondaki fetch dinleyicisi yalnız GET işler)
  return pwaSwSource(assets, version, { occtCacheName: OCCT_CACHE_NAME, ...opts }) + shareTargetSwSource();
}

/** public/ altındaki dosyalar (göreli, '/' ayraçlı); wasm/occt/ planda zaten atlanır */
function publicFiles(dir) {
  const out = [];
  const walk = (d, rel) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out.push({ fileName: r, size: fs.statSync(path.join(d, e.name)).size, abs: path.join(d, e.name) });
    }
  };
  walk(dir, '');
  return out;
}

// pwa-kabuk (Dalga 4B): derleme sonunda katmanlı önbellek planı çıkarılır (çekirdek: kurulumda; isteğe bağlı gruplar:
// ilk kullanımda / "Çevrimdışı için indir"), sw.js ve ölçüm raporu pwa-plan.json üretilir. Bütçe aşılırsa uyarı verilir.
// Electron SW kaydetmez (src/main.js `!desktop` koşulu), bu yüzden sw.js masaüstünde kullanılmaz.
// skipPublic(göreli yol): çıktıya kopyalanmayan public/ dosyaları önbellek planına da girmez
export function serviceWorker({ skipPublic = () => false, viewer = false, startup = null } = {}) { // Ü6.6: web görüntüleyici derlemesi de kullanır (vite.config.viewer.js)
  let publicDir = 'public';
  return {
    name: 'voltcad-sw',
    apply: 'build',
    configResolved(cfg) { if (cfg.publicDir) publicDir = cfg.publicDir; },
    generateBundle: {
      order: 'post',
      handler(_opts, bundle) {
        const entries = [];
        const data = new Map(), early = startup?.(bundle);
        for (const [fileName, o] of Object.entries(bundle)) {
          const body = o.type === 'chunk' ? o.code : o.source;
          const size = typeof body === 'string' ? Buffer.byteLength(body) : (body?.byteLength || 0);
          entries.push({ fileName, size, moduleIds: o.type === 'chunk' ? (o.moduleIds || Object.keys(o.modules || {})) : undefined, late: !!early && o.type === 'chunk' && !early.has(fileName) });
          data.set(fileName, () => (typeof body === 'string' ? Buffer.from(body) : Buffer.from(body || [])));
        }
        for (const p of publicFiles(publicDir)) if (!bundle[p.fileName] && !skipPublic(p.fileName)) { entries.push({ fileName: p.fileName, size: p.size }); data.set(p.fileName, () => fs.readFileSync(p.abs)); }
        const plan = viewer ? buildPlan(entries, { viewer }) : buildPlan(entries);
        const gzipSizes = {};
        const gz = (f) => {
          if (f === './') { gzipSizes[f] = 0; return; } // index.html ile aynı yanıt
          const read = data.get(f);
          if (read) gzipSizes[f] = zlib.gzipSync(read()).length;
        };
        for (const f of plan.core) gz(f);
        for (const [id, g] of Object.entries(plan.groups)) if (id.startsWith('locale:')) for (const f of g.files) gz(f);
        const report = budgetReport(plan, { gzipSizes });
        const version = Date.now().toString(36);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(plan.core, version, { groups: plan.groups, coreBytes: plan.coreBytes }) });
        this.emitFile({
          type: 'asset', fileName: 'pwa-plan.json',
          source: JSON.stringify({ version, ...report, core: plan.core, groups: Object.fromEntries(Object.entries(plan.groups).map(([k, g]) => [k, { bytes: g.bytes, files: g.files }])) }, null, 1),
        });
        const msg = `PWA önbellek planı: çekirdek ${fmtMB(report.coreBytes)} (${plan.core.length} dosya), isteğe bağlı ${fmtMB(report.lazyBytes)}; `
          + `ilk ziyarette ağdan inen en çok ${fmtMB(report.worstGzip)} gzip (${report.worstGzipLang}; tr ham ${fmtMB(report.raw.tr)}) — bütçe ${fmtMB(report.budget)}`;
        if (report.ok) console.log(msg); else this.warn(msg + ' AŞILDI (docs/features/pwa.md §Ölçüm)');
      },
    },
  };
}

// base './' : hem GitHub Pages alt dizininde hem Electron app:// protokolünde çalışır
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
  plugins: [serviceWorker(), preloadMain(), copyLocales(), helpPages()],
});
