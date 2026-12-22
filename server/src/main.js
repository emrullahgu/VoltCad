// Hesap sunucusu giriş noktası. Üretim dağıtımı YOKTUR (plan §8.3: şirket, alan adı ve KMS kararları bekliyor).
// Ortam değişkenleri (gizli değerler yalnız ortamdan; dosyaya / depoya yazılmaz; denetim: server/src/config.js):
//   VOLTCAD_ISSUER        https://hesap.ornek.com (zorunlu; geliştirmede http://127.0.0.1:8787)
//   VOLTCAD_ENT_KEYS      imza anahtar kümesi JSON (server/src/keys.js). Geliştirmede yoksa ve VOLTCAD_DEV=1 ise geçici
//                         anahtar üretilir (yeniden başlatınca değişir) ve sunucu yalnız 127.0.0.1'e bağlanır.
//   VOLTCAD_MAILER_MODULE createMailer(env) → {send({to, kind, subject, text})} dışa aktaran modülün yolu (geliştirme dışında
//                         zorunlu). Geliştirmede ileti, bağlantısıyla birlikte konsola yazılır.
//   VOLTCAD_PRIVACY_URL   KVKK aydınlatma metni · VOLTCAD_TERMS_URL hizmet koşulları (https; geliştirme dışında zorunlu)
//   VOLTCAD_WEB_ORIGINS   virgülle ayrılmış CORS kökenleri · VOLTCAD_WEB_REDIRECTS virgülle ayrılmış web yönlendirme adresleri
//   VOLTCAD_ADMIN_TOKEN   yönetici uç noktaları (yoksa kapalı) · VOLTCAD_DATA_FILE JSON anlık görüntü · VOLTCAD_PORT (8787)
//   VOLTCAD_DATA_KEY      depodaki TOTP sırlarının şifreleme anahtarı (base64url 32 bayt; VOLTCAD_DATA_FILE varken zorunlu)
//   VOLTCAD_TRUST_PROXY=1 ters vekil arkasında · VOLTCAD_SECURITY_CONTACT security.txt iletişim adresi
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp, createOutboxMailer } from './app.js';
import { configFromEnv } from './config.js';
import { keysetFromEnv, createKeyset, generateKeySpec } from './keys.js';

const env = process.env;
const { dev, port, host, mailerModule, config, errors } = configFromEnv(env);
if (errors.length) { for (const m of errors) console.error('[yapılandırma]', m); process.exit(1); }

let keyset = keysetFromEnv(env);
if (!keyset) {
  keyset = createKeyset([generateKeySpec('dev-' + Date.now().toString(36))]);
  console.warn('[geliştirme] geçici imza anahtarı üretildi; JWKS:', JSON.stringify(keyset.jwks()));
}
let mailer;
if (mailerModule) {
  const m = await import(pathToFileURL(path.resolve(mailerModule)).href);
  mailer = await m.createMailer?.(env);
  if (typeof mailer?.send !== 'function') { console.error('[yapılandırma] VOLTCAD_MAILER_MODULE: createMailer(env) bir {send} nesnesi döndürmeli'); process.exit(1); }
} else mailer = createOutboxMailer({ log: console.log });

const { handler } = createApp({ ...config, keyset }, { mailer, log: console.error });
http.createServer(handler).listen(port, host, () => console.log(`VoltCAD hesap sunucusu: ${config.issuer} (dinleme ${host}:${port})`));
