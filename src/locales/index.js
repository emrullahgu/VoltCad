// Katalog yükleyicileri (yalnız Vite ortamı: import.meta.glob). src/locales/<dil>/<grup>.json dosyaları TEMBEL
// yüklenir: Türkçe kullanıcı hiçbir katalog indirmez; diğer diller ilk açılışta (boot.js) beklenir.
// '_' ile başlayan dosyalar (ör. _missing.json çıkarıcı raporu) pakete girmez.
import { registerCatalogLoader } from '../i18n.js';

const mods = import.meta.glob(['./*/*.json', '!./*/_*.json'], { import: 'default' });
for (const [path, load] of Object.entries(mods)) {
  const m = /^\.\/([^/]+)\/([^/]+)\.json$/.exec(path);
  if (m && !m[2].startsWith('_')) registerCatalogLoader(m[1], load);
}
