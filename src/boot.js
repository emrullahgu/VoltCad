// Giriş noktası (index.html): önce arayüz dilinin kataloğunu yükler, sonra uygulamayı (main.js) başlatır.
// Böylece modül düzeyindeki t('…') çağrıları da doğru dilde değerlendirilir. Hata olursa Türkçe ile devam edilir.
import { initI18n, dir, htmlLang, setTextVariants } from './i18n.js';
import './locales/index.js';
import { installDropGuard } from './dropguard.js';
import { waitForStorage } from './storageready.js';
import { DESKTOP_TEXT } from './masaustu-metin.js';
import { applyTheme } from './ui/theme.js';

applyTheme(); // COLORTHEME: dil kataloğu beklenmeden

// Ü0 güvenlik (Y-1): işlenmeyen dosya bırakma sayfayı o dosyaya götürmesin (uygulama yüklenmeden önce kurulur)
installDropGuard();
const storage = globalThis.desktop ? waitForStorage() : null; // dil kataloğuyla koşut

if (globalThis.desktop) setTextVariants(DESKTOP_TEXT);
if (globalThis.desktop) {
  // Web sayfasının başlığı ("Online DWG / DXF…") masaüstünde görünmez
  document.querySelector('title')?.removeAttribute('data-i18n');
  document.title = 'VoltCad 2026';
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
if (storage && !(await storage)) console.warn('IndexedDB açılamadı; kurtarma ve kütüphane kayıtları bu oturumda okunamayabilir');
await import('./main.js');
