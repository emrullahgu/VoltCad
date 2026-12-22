// Ortam değişkenlerinden yapılandırma (saf: süreç, dosya ve ağ yok) — server/src/main.js kullanır, sınanabilir.
// Geliştirme dışında eksik yapılandırma SESSİZCE geçilmez: e-posta gönderici yoksa doğrulama / sıfırlama / davet iletileri
// kaybolurdu; aydınlatma metni ve hizmet koşulları adresi yoksa kayıt sayfası KVKK md. 10 bilgisini veremezdi.
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const httpsUrl = (s) => { try { const u = new URL(String(s)); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch { return null; } };
const isLoopback = (s) => { try { return ['127.0.0.1', '[::1]', 'localhost'].includes(new URL(String(s)).hostname); } catch { return false; } };

/** Dönüş: {billing, legalDraftOk, dev, port, host, mailerModule, config (createApp'e, keyset hariç), errors: [metin]} — errors boş değilse başlatılmaz */
export function configFromEnv(env = {}) {
  const errors = [];
  const dev = env.VOLTCAD_DEV === '1';
  const port = Number(env.VOLTCAD_PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('VOLTCAD_PORT geçersiz');
  const issuer = env.VOLTCAD_ISSUER || (dev ? `http://127.0.0.1:${port}` : '');
  // geliştirme kipi doğrulama bağlantılarını konsola yazar ve Secure çerez kullanmaz: yalnız bu bilgisayarda
  if (dev && !isLoopback(issuer)) errors.push('VOLTCAD_DEV=1 yalnız loopback VOLTCAD_ISSUER ile kullanılır (127.0.0.1)');
  if (!dev && !/^https:\/\/[^/]+$/.test(issuer)) errors.push('VOLTCAD_ISSUER gerekli (https://…, sonunda / olmadan)');
  if (!dev && !env.VOLTCAD_ENT_KEYS) errors.push('VOLTCAD_ENT_KEYS tanımlı değil (imza anahtar kümesi; geliştirme için VOLTCAD_DEV=1)');
  const url = (name) => {
    const v = env[name] ? httpsUrl(env[name]) : null;
    if (env[name] && !v) errors.push(`${name} https adresi olmalı`);
    else if (!v && !dev) errors.push(`${name} gerekli (kayıt sayfasında bağlanır)`);
    return v;
  };
  const privacyUrl = url('VOLTCAD_PRIVACY_URL'), termsUrl = url('VOLTCAD_TERMS_URL');
  // bulut depo hizmeti: hesap silinince / üye çıkarılınca depodaki veri ve erişim de kapanır. İkisi birlikte verilir.
  let storage = null;
  if (env.VOLTCAD_STORAGE_URL || env.VOLTCAD_STORAGE_SERVICE_TOKEN) {
    const u = httpsUrl(env.VOLTCAD_STORAGE_URL) || (dev && isLoopback(env.VOLTCAD_STORAGE_URL) ? env.VOLTCAD_STORAGE_URL : null);
    if (!u) errors.push('VOLTCAD_STORAGE_URL https adresi olmalı');
    if (String(env.VOLTCAD_STORAGE_SERVICE_TOKEN || '').length < 32) errors.push('VOLTCAD_STORAGE_SERVICE_TOKEN en az 32 karakter olmalı (depo hizmetindeki STORAGE_SERVICE_TOKEN ile aynı)');
    storage = { url: u, serviceToken: env.VOLTCAD_STORAGE_SERVICE_TOKEN };
  }
  // ödeme birimi yalnız sandbox'tır ve veritabanı bağdaştırıcısı yoktur: ayrı dosyada tutulur
  const billing = env.VOLTCAD_BILLING === '1' ? { dataFile: env.VOLTCAD_BILLING_DATA_FILE || null } : null;
  if (billing && !dev && !billing.dataFile) errors.push('VOLTCAD_BILLING_DATA_FILE gerekli (ödeme kayıtları yalnız bellekte tutulamaz)');
  const mailerModule = env.VOLTCAD_MAILER_MODULE || null;
  if (!dev && !mailerModule) errors.push('VOLTCAD_MAILER_MODULE gerekli (createMailer(env) dışa aktaran modül): yoksa doğrulama, sıfırlama ve davet e-postaları gönderilemez');
  return {
    billing, legalDraftOk: dev || env.VOLTCAD_LEGAL_DRAFT === '1',
    dev, port, host: dev ? '127.0.0.1' : (env.VOLTCAD_HOST || '127.0.0.1'), mailerModule, errors,
    config: {
      issuer, privacyUrl, termsUrl, storage,
      webOrigins: list(env.VOLTCAD_WEB_ORIGINS), webRedirects: list(env.VOLTCAD_WEB_REDIRECTS),
      secureCookies: !dev, trustProxy: env.VOLTCAD_TRUST_PROXY === '1',
      dataKey: env.VOLTCAD_DATA_KEY || null, adminToken: env.VOLTCAD_ADMIN_TOKEN || null, dataFile: env.VOLTCAD_DATA_FILE || null,
      securityContact: env.VOLTCAD_SECURITY_CONTACT || undefined,
    },
  };
}
