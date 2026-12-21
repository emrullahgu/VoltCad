// OCCT WASM çalışma zamanı — sabitlenmiş sürüm, kaynak adresleri ve bütünlük özetleri. Saf veri, DOM yok.
// Belge: docs/features/brep-runtime.md · Kopyalama/denetim aracı: tools/occt-kopyala.mjs
//
// Dağıtım kararı (Dalga 4 §6 K-B2): WASM kuruluma ve public/'e GÖMÜLMEZ. İlk kullanımda kullanıcı onayıyla (boyut gösterilir)
// aşağıdaki sabit adreslerden indirilir, SHA-256 ile doğrulanır, yerel önbelleğe yazılır ve sonra çevrimdışı kullanılır.
// Yalnız küçük JS yapıştırıcısı (Emscripten glue + MIT/Apache TypeScript cephesi) ve lisans metinleri
// public/wasm/occt/<sürüm>/ altında uygulamayla gelir; WASM ile birebir aynı derlemeden kopyalanır (sha256 aşağıda).
//
// Sürüm yükseltme: package.json devDependencies'teki occt-wasm sürümünü değiştirin, `node tools/occt-kopyala.mjs` çalıştırın
// (glue + lisans dosyalarını kopyalar ve buraya yazılacak özetleri basar), sonra `node tools/occt-kopyala.mjs --check`.

export const OCCT_PACKAGE = 'occt-wasm';
export const OCCT_VERSION = '5.27.0';
/** npm lisans alanı (doğrulandı 2026-12-14): sarmalayıcı MIT/Apache-2.0, derlenmiş OCCT LGPL-2.1 + OCCT istisnası */
export const OCCT_LICENSE = '(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0';
export const OCCT_UPSTREAM = 'https://github.com/andymai/occt-wasm';

/** İndirilen ikili: package/dist/occt-wasm.wasm */
export const OCCT_WASM = Object.freeze({
  file: 'occt-wasm.wasm',
  size: 21517804,
  sha256: 'b57f8cb0e6c4ff33d69f589c6cae048eeba6283d3107490a4fa759ca185dfc1f',
  // Gerektirdiği WASM istisna önermesi: 'legacy' (try/catch/delegate, Emscripten -fwasm-exceptions). Doğrulandı (Node 24):
  // --no-experimental-wasm-legacy-eh ile ikili doğrulanmaz, --no-experimental-wasm-exnref ile doğrulanır. caps.js buna bakar.
  eh: 'legacy',
});

/**
 * Sabit kaynaklar (sırayla denenir). Hepsi değişmez (immutable) sürüm adresidir; içerik her durumda OCCT_WASM.sha256 ile denetlenir.
 *  - npm: kayıt defterinin tarball'ı (≈ 7,1 MB gzip; npm'in yayımladığı sha512 bütünlüğü de denetlenir), içinden WASM çıkarılır.
 *  - jsdelivr / unpkg: aynı npm paketinin ham WASM dosyası (21,5 MB, sıkıştırılmamış) — yalnız npm erişilemezse.
 */
export const OCCT_SOURCES = Object.freeze([
  Object.freeze({
    id: 'npm', kind: 'tgz',
    url: 'https://registry.npmjs.org/occt-wasm/-/occt-wasm-5.27.0.tgz',
    size: 7075214,
    integrity: 'sha512-SCLZ4UGf6eddPxf7fodgm+v9d9lodTDm5c3chyzTre6bAXEH48qn6V2QeVnKUeYGyvPl97XYwoBFne5b0Mr/RQ==',
    member: 'package/dist/occt-wasm.wasm',
  }),
  Object.freeze({ id: 'jsdelivr', kind: 'raw', url: 'https://cdn.jsdelivr.net/npm/occt-wasm@5.27.0/dist/occt-wasm.wasm', size: 21517804 }),
  Object.freeze({ id: 'unpkg', kind: 'raw', url: 'https://unpkg.com/occt-wasm@5.27.0/dist/occt-wasm.wasm', size: 21517804 }),
]);

/** Kaynakların kökenleri (çıkış kapısı izin listesi için) */
export const OCCT_ORIGINS = Object.freeze([...new Set(OCCT_SOURCES.map((s) => new URL(s.url).origin))]);

/**
 * Uygulamayla gelen yapıştırıcı dosyaları (public/wasm/occt/<sürüm>/) ve SHA-256 özetleri. Hepsi WASM ile aynı npm
 * paketinden, değiştirilmeden kopyalanır. index.js = OcctKernel cephesi (MIT OR Apache-2.0), occt-wasm.js = Emscripten glue.
 */
export const OCCT_GLUE_FILES = Object.freeze({
  'index.js': 'dec65a2a7dd0d25c5f83bb27583ce42c879f27bb985ae6d5c2226dda87686336',
  'types.js': '75f213be088e6febb3543b8c36ea82def98b8032fbf33be17405eb45273d61e4',
  'xcaf-document.js': '7d2ef8ae9d79ff6ea9690bffc903eade590100c823a4c2b9f01607d2f406c81f',
  'png.js': 'ed44fb0098ff0a9c6e06e08c6ffe047a05b6b486a0c263f8dc56de4d23671280',
  'svg.js': '27e633f6238fcaf8139eb1be6e2040e50799717d40994fb372845a24b17e2269',
  'font5x7.js': '6dae477aed05ec3f514555e33028ddd87e6554261bf4028b0f6bd68bc257de79',
  'views.js': '604c9d066e640d806291364c65a23164f615947ffd7c28cd086082e552d6f28b',
  'occt-wasm.js': 'ebf29a06da687157608dcaa7afa6b8512cf171f36ab8f43cb920c1bb323e29ea',
});

/** Paketteki lisans/kaynak dosyaları (aynı klasöre kopyalanır; LGPL-2.1 §6 ve OCCT istisnası gereği) */
export const OCCT_LICENSE_FILES = Object.freeze([
  'LICENSE_LGPL_21.txt', 'OCCT_LGPL_EXCEPTION.txt', 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE_RAPIDJSON.txt', 'SOURCE.txt',
]);

/** Uygulama köküne göre yapıştırıcı klasörü (sonunda '/') */
export const OCCT_GLUE_DIR = `wasm/occt/${OCCT_VERSION}/`;
/** Belge tabanına (document.baseURI / dosya URL'si) göre mutlak yapıştırıcı adresi */
export function glueBaseFor(baseURI) { return new URL(OCCT_GLUE_DIR, baseURI).href; }

/** Önbellek anahtarı (sürüm başına bir WASM) */
export const OCCT_CACHE_KEY = `occt-wasm-${OCCT_VERSION}`;
/**
 * Kalıcı Cache Storage adı. Web'de service worker (vite.config.js) bu önbelleği sürüm değişiminde SİLMEZ;
 * hem WASM (yapay https://voltcad.invalid/… anahtarıyla) hem de wasm/occt/ yapıştırıcı dosyaları burada durur.
 */
export const OCCT_CACHE_NAME = 'voltcad-occt-runtime';

/**
 * İmza kancası. Eklenti mağazasının güven zinciri (store-trust, Dalga 4D) geldiğinde buraya yayıncı anahtarı ve
 * WASM imzası eklenir; runtime.js `verifySignature` seçeneğiyle denetler. Bugün null: bütünlük yalnız SHA-256 sabitidir.
 */
export const OCCT_SIGNATURE = null;

/** Onay diyaloğunda gösterilecek özet */
export function downloadSummary(sources = OCCT_SOURCES) {
  const first = sources[0];
  const sizes = sources.map((s) => Number(s.size) || 0);
  return {
    version: OCCT_VERSION,
    downloadBytes: first ? first.size : OCCT_WASM.size,
    // en kötü durum: ilk kaynak erişilemezse yedek kaynaklar ham (sıkıştırılmamış) WASM indirir
    maxDownloadBytes: sizes.length ? Math.max(...sizes) : OCCT_WASM.size,
    installedBytes: OCCT_WASM.size,
    hosts: [...new Set(sources.map((s) => new URL(s.url).host))],
    license: OCCT_LICENSE,
  };
}
