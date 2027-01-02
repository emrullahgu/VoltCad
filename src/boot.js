// Giriş noktası (index.html): önce arayüz dilinin kataloğunu yükler, sonra uygulamayı (main.js) başlatır.
// Böylece modül düzeyindeki t('…') çağrıları da doğru dilde değerlendirilir. Hata olursa Türkçe ile devam edilir.
import { initI18n, dir, htmlLang, setTextVariants } from './i18n.js';
import './locales/index.js';
import { installDropGuard } from './dropguard.js';
import { startStorage } from './storageready.js';
import { DESKTOP_TEXT } from './masaustu-metin.js';
import { applyTheme } from './ui/theme.js';
import { APP_NAME } from './config.js';

applyTheme(); // COLORTHEME: dil kataloğu beklenmeden

// Ü0 güvenlik (Y-1): işlenmeyen dosya bırakma sayfayı o dosyaya götürmesin (uygulama yüklenmeden önce kurulur)
installDropGuard();
if (globalThis.desktop) setTextVariants(DESKTOP_TEXT);
if (globalThis.desktop) {
  // Depo arka planda denenir, pencere beklemez (src/storageready.js)
  startStorage(undefined, { probe: globalThis.desktop.storageFree }).then((ok) => { if (!ok) console.warn('IndexedDB açılamadı; kurtarma ve kütüphane kayıtları bu oturumda kapalı'); });
  // Web sayfasının başlığı ("Online DWG / DXF…") masaüstünde görünmez
  document.querySelector('title')?.removeAttribute('data-i18n');
  document.title = APP_NAME;
}

try {
  await initI18n();
  const root = document.documentElement;
  // Yarı çevrilmiş dilde sayfa lang="tr" kalır (Türkçe geri dönüş metni + text-transform:uppercase → 'İ'); bkz. htmlLang
  root.lang = htmlLang();
  root.dir = dir();
} catch (err) {
  console.warn('i18n başlatılamadı; Türkçe ile devam ediliyor', err);
}
await import('./main.js');
