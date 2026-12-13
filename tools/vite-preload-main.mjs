// Vite eklentisi (i18n/core): index.html giriş noktası src/boot.js'tir; boot.js katalog yüklendikten sonra
// main.js'i DİNAMİK içe aktarır. Bu, büyük main parçasının indirilmesini boot zincirinin sonuna iter (web/PWA'da
// fazladan bir gidiş-dönüş). Eklenti derlenmiş index.html'e main parçası ve onun statik bağımlılıkları için
// <link rel="modulepreload"> ekler: indirme sayfa açılır açılmaz paralel başlar, DEĞERLENDİRME yine boot.js'teki
// import() ile katalogdan sonra olur (modulepreload modülü çalıştırmaz).
// Yalnız derlemede etkin; geliştirme sunucusunda (modüller tek tek sunulur) gerekmez.

/** Paket içinden `entry` modülünü (ör. 'src/main.js') içeren parçayı ve statik içe aktarımlarını sırayla döndür */
export function preloadChunksFor(bundle, entry) {
  const want = entry.replace(/\\/g, '/');
  const chunks = Object.values(bundle || {}).filter((c) => c && c.type === 'chunk');
  const main = chunks.find((c) => String(c.facadeModuleId || '').replace(/\\/g, '/').endsWith('/' + want));
  if (!main) return [];
  const out = [], seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const c = bundle[file];
    if (!c || c.type !== 'chunk') return;
    out.push(file);
    for (const d of c.imports || []) visit(d);
  };
  visit(main.fileName);
  return out;
}

export default function preloadMain({ entry = 'src/main.js' } = {}) {
  return {
    name: 'voltcad-preload-main',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const files = preloadChunksFor(ctx?.bundle, entry).filter((f) => !html.includes(f));
        return files.map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + f }, injectTo: 'head' }));
      },
    },
  };
}
