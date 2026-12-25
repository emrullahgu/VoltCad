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
//   VOLTCAD_STORAGE_URL, VOLTCAD_STORAGE_SERVICE_TOKEN  bulut depo hizmetinin adresi ve servis belirteci (hesap silme, ekipten
//                         çıkarma çağrıları; server/storage STORAGE_SERVICE_TOKEN ile aynı değer)
//   VOLTCAD_BILLING=1     ödeme birimi (server/billing, YALNIZ sandbox) aynı kökende /billing/* altında; değişkenleri server/README.md
//   VOLTCAD_BILLING_DATA_FILE  ödeme kayıtları (JSON dosyası; geliştirme dışında zorunlu)
//   VOLTCAD_LEGAL_DRAFT=1 yasal metinler taslakken geliştirme dışında başlatmaya izin (kapalı sınama ortamı); canlıda KULLANILMAZ
//   VOLTCAD_TRUST_PROXY=1 ters vekil arkasında · VOLTCAD_SECURITY_CONTACT security.txt iletişim adresi
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp, createOutboxMailer } from './app.js';
import { configFromEnv } from './config.js';
import { createLegal } from './legal.js';
import { createBillingBridge } from './billing-bridge.js';
import { keysetFromEnv, createKeyset, generateKeySpec } from './keys.js';
import { installShutdown } from './shutdown.js';

const env = process.env;
const { dev, port, host, mailerModule, config, billing: billingConfig, legalDraftOk, errors } = configFromEnv(env);
const legal = createLegal();
if (!legalDraftOk && legal.issues().length) errors.push(`yasal metinler yayına hazır değil (${legal.issues().length} sorun; node tools/build-legal.mjs --release)`);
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

if (!config.storage) console.warn('[yapılandırma] bulut depo hizmeti bağlı değil: hesap silme ve ekipten çıkarma depoya bildirilmez');
const app = createApp({ ...config, keyset }, { mailer, legal, log: console.error });
if (billingConfig) {
  const { createBilling, FileStore, MemoryStore } = await import('../billing/src/index.js');
  const bridge = createBillingBridge(app);
  const billing = createBilling({ env, legal, store: billingConfig.dataFile ? new FileStore(path.resolve(billingConfig.dataFile)) : new MemoryStore(), ...bridge.options });
  bridge.attach(billing);
  const jobs = async () => { try { await billing.service.runDueJobs(); await bridge.reconcile(); } catch (err) { console.error('[ödeme işleri]', err?.code || err?.message || err); } };
  await jobs();
  setInterval(jobs, 3_600_000).unref();
  console.log('[ödeme] sandbox, sağlayıcılar:', JSON.stringify(billing.ready));
}
const { handler } = app;
// yavaş gönderen istemci bağlantıyı tutamasın
const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 15_000 }, handler);
installShutdown({ server, steps: [() => app.stop(), () => app.ctx.outbox.idle(), () => app.ctx.store.flush(app.ctx.audit)] });
server.on('error', (err) => { console.error('[dinleme]', err.code || err.message, `${host}:${port}`); process.exit(1); });
server.listen(port, host, () => console.log(`VoltCAD hesap sunucusu: ${config.issuer} (dinleme ${host}:${port})`));
