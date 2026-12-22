// Hesap sunucusu giriş noktası. Üretim dağıtımı YOKTUR (plan §8.3: şirket, alan adı ve KMS kararları bekliyor).
// Ortam değişkenleri (gizli değerler yalnız ortamdan; dosyaya / depoya yazılmaz):
//   VOLTCAD_ISSUER        https://hesap.ornek.com (zorunlu; geliştirmede http://127.0.0.1:8787)
//   VOLTCAD_ENT_KEYS      imza anahtar kümesi JSON (server/src/keys.js). Geliştirmede yoksa ve VOLTCAD_DEV=1 ise geçici
//                         anahtar üretilir (yeniden başlatınca değişir) ve sunucu yalnız 127.0.0.1'e bağlanır.
//   VOLTCAD_WEB_ORIGINS   virgülle ayrılmış CORS kökenleri · VOLTCAD_WEB_REDIRECTS virgülle ayrılmış web yönlendirme adresleri
//   VOLTCAD_ADMIN_TOKEN   yönetici uç noktaları (yoksa kapalı) · VOLTCAD_DATA_FILE JSON anlık görüntü · VOLTCAD_PORT (8787)
//   VOLTCAD_DATA_KEY      depodaki TOTP sırlarının şifreleme anahtarı (base64url 32 bayt; VOLTCAD_DATA_FILE varken zorunlu)
//   VOLTCAD_TRUST_PROXY=1 ters vekil arkasında · VOLTCAD_SECURITY_CONTACT security.txt iletişim adresi
import http from 'node:http';
import { createApp, createOutboxMailer } from './app.js';
import { keysetFromEnv, createKeyset, generateKeySpec } from './keys.js';

const env = process.env;
const dev = env.VOLTCAD_DEV === '1';
const port = Number(env.VOLTCAD_PORT || 8787);
let keyset = keysetFromEnv(env);
if (!keyset) {
  if (!dev) { console.error('VOLTCAD_ENT_KEYS tanımlı değil (geliştirme için VOLTCAD_DEV=1).'); process.exit(1); }
  keyset = createKeyset([generateKeySpec('dev-' + Date.now().toString(36))]);
  console.warn('[geliştirme] geçici imza anahtarı üretildi; JWKS:', JSON.stringify(keyset.jwks()));
}
const issuer = env.VOLTCAD_ISSUER || (dev ? `http://127.0.0.1:${port}` : '');
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const { handler } = createApp({
  issuer, keyset,
  webOrigins: list(env.VOLTCAD_WEB_ORIGINS), webRedirects: list(env.VOLTCAD_WEB_REDIRECTS),
  secureCookies: !dev, trustProxy: env.VOLTCAD_TRUST_PROXY === '1',
  dataKey: env.VOLTCAD_DATA_KEY || null,
  adminToken: env.VOLTCAD_ADMIN_TOKEN || null, dataFile: env.VOLTCAD_DATA_FILE || null,
  securityContact: env.VOLTCAD_SECURITY_CONTACT || undefined,
}, { mailer: createOutboxMailer({ log: dev ? console.log : null }), log: console.error });

const host = dev ? '127.0.0.1' : (env.VOLTCAD_HOST || '127.0.0.1');
http.createServer(handler).listen(port, host, () => console.log(`VoltCAD hesap sunucusu: ${issuer} (dinleme ${host}:${port})`));
