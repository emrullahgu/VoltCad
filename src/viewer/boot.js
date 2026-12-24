// Ü6.6 ücretsiz web görüntüleyici giriş noktası (viewer.html). src/boot.js ile aynı sıra: önce dil kataloğu, sonra
// görüntüleyici kilidi (src/viewer/app.js: registerInit kancası uygulama kurulmadan ÖNCE kaydedilmeli), en son
// uygulama kabuğu (src/main.js; eklenti glob'u görüntüleyici derlemesinde daraltılır: src/viewer/manifest.js).
import { initI18n, dir, htmlLang } from '../i18n.js';
import '../locales/index.js';
import { installDropGuard } from '../dropguard.js';
import { clearRecovery } from './recovery.js';
import { applyTheme } from '../ui/theme.js';

applyTheme();

installDropGuard();

try {
  await initI18n();
  const root = document.documentElement;
  root.lang = htmlLang();
  root.dir = dir();
} catch (err) {
  console.warn('i18n başlatılamadı; Türkçe ile devam ediliyor', err);
}
await clearRecovery();
await import('./app.js');
await import('../main.js');
