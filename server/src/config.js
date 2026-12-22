// Ortam değişkenlerinden yapılandırma (saf: süreç, dosya ve ağ yok) — server/src/main.js kullanır, sınanabilir.
// Geliştirme dışında eksik yapılandırma SESSİZCE geçilmez: e-posta gönderici yoksa doğrulama / sıfırlama / davet iletileri
// kaybolurdu; aydınlatma metni ve hizmet koşulları adresi yoksa kayıt sayfası KVKK md. 10 bilgisini veremezdi.
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const httpsUrl = (s) => { try { const u = new URL(String(s)); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch { return null; } };
const isLoopback = (s) => { try { return ['127.0.0.1', '[::1]', 'localhost'].includes(new URL(String(s)).hostname); } catch { return false; } };

/** Dönüş: {dev, port, host, mailerModule, config (createApp'e, keyset hariç), errors: [metin]} — errors boş değilse başlatılmaz */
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
  const mailerModule = env.VOLTCAD_MAILER_MODULE || null;
  if (!dev && !mailerModule) errors.push('VOLTCAD_MAILER_MODULE gerekli (createMailer(env) dışa aktaran modül): yoksa doğrulama, sıfırlama ve davet e-postaları gönderilemez');
  return {
    dev, port, host: dev ? '127.0.0.1' : (env.VOLTCAD_HOST || '127.0.0.1'), mailerModule, errors,
    config: {
      issuer, privacyUrl, termsUrl,
      webOrigins: list(env.VOLTCAD_WEB_ORIGINS), webRedirects: list(env.VOLTCAD_WEB_REDIRECTS),
      secureCookies: !dev, trustProxy: env.VOLTCAD_TRUST_PROXY === '1',
      dataKey: env.VOLTCAD_DATA_KEY || null, adminToken: env.VOLTCAD_ADMIN_TOKEN || null, dataFile: env.VOLTCAD_DATA_FILE || null,
      securityContact: env.VOLTCAD_SECURITY_CONTACT || undefined,
    },
  };
}
