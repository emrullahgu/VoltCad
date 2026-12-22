// Ödeme yapılandırması. Sırlar YALNIZ ortam değişkenlerinden okunur ve `Secret` ile sarılır (günlüğe düşmez).
// Bu yapı yalnız SANDBOX kipinde çalışır: canlı uç noktalar bilerek kapalıdır (BILLING_MODE=live → E_LIVE_DISABLED).
// Canlıya geçiş şirket, sözleşmeler, avukat/mali müşavir onayı ve ayrı bir kod değişikliği ister (server/README.md).
import { BillingError, Secret } from './util.js';

export const SANDBOX_HOSTS = Object.freeze({
  paddle: 'https://sandbox-api.paddle.com',
  iyzico: 'https://sandbox-api.iyzipay.com',
});

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const ALLOWED_HOSTS = new Set(['sandbox-api.paddle.com', 'sandbox-api.iyzipay.com']);

/** Yalnız sağlayıcıların sandbox ana makineleri ve yerel test sunucuları kabul edilir. */
export function assertSandboxUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new BillingError('E_CONFIG', `geçersiz adres: ${url}`); }
  const host = u.hostname.startsWith('[') ? u.hostname : u.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host) || LOCAL_HOSTS.has(`[${host}]`)) return u.origin;
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(host)) {
    throw new BillingError('E_LIVE_DISABLED', `yalnız sandbox uç noktalarına izin var: ${u.origin}`, { status: 500 });
  }
  return u.origin;
}

export const DEFAULT_POLICY = Object.freeze({
  /** Ödeme başarısız olduktan sonra erişimin sürdüğü gün */
  pastDueGraceDays: 7,
  /** Bu kadar gün past_due kalan abonelik sağlayıcıda ve yerelde iptal edilir */
  pastDueCancelDays: 14,
  /** Yıllık planda yenileme onayı isteğinin dönem sonundan kaç gün önce gönderileceği (Abonelik Yön. md. 13) */
  consentRequestDays: 30,
  /** Hatırlatma (dönem sonundan gün) */
  consentReminderDays: 7,
  /** Son onay günü: bu andan sonra onay yoksa abonelik dönem sonunda biter (sağlayıcı tahsil etmeden önce) */
  consentDeadlineDays: 2,
  /** Yenileme onayı metninin sürümü (avukat metni değişince artırılır; kanıtta saklanır) */
  consentTextVersion: 'yenileme-onayi/1',
  /** Paddle-Signature ts için en çok saat farkı (saniye) */
  paddleToleranceSec: 300,
  /** iyzico iyziEventTime için en çok yaş (saniye). İmza zamanı kapsamaz; asıl koruma tekrar kaydı + API'den yeniden okuma */
  iyzicoToleranceSec: 86_400,
  /** Görülen olay kimliklerinin saklanma süresi (gün) */
  eventRetentionDays: 90,
  /** Kısmi iade kuralı: 'prorata' (kullanılmayan tam günler) | 'none' */
  refundPolicy: 'prorata',
  /** İlk ödemeden sonra bu kadar gün içinde iptalde tam iade (0 = yok; dijital hizmette cayma istisnası, md. 15) */
  fullRefundDays: 0,
  /** Kurucu indirimi bitecek dönemde liste fiyatına geçişin dönem sonundan kaç gün önce deneneceği (onay isteğinden önce) */
  founderSwitchDays: 35,
  /** Satış belgesi bu kadar gün içinde düzenlenmiş olmalı; son günden önceki gün sayısında uyarı yazılır [MALİ MÜŞAVİR] */
  invoiceDeadlineDays: 7,
  invoiceWarnDays: 2,
  /** Aynı abonelikte eşzamanlı işlem için en çok bekleme ve kilit kirası (ms) */
  lockWaitMs: 5_000,
  lockTtlMs: 120_000,
  /** Webhook sonrası durumu sağlayıcı API'sinden yeniden oku (plan §2.4) */
  resyncFromApi: true,
  /** İstek gövdesi üst sınırı (bayt) */
  maxBodyBytes: 65_536,
});

const PLAN_REF_RE = /^(IYZICO_PLAN|PADDLE_PRICE)_(STANDARD|PRO|TEAM)_(MONTHLY|YEARLY)(_FOUNDER)?$/;

/**
 * Ortamdan yapılandırma üretir.
 * @param {Record<string,string|undefined>} env
 * @param {object} [overrides] testler ve yerel sahte sunucu için (paddle.baseUrl vb.)
 */
export function loadBillingConfig(env = process.env, overrides = {}) {
  const mode = (env.BILLING_MODE || 'sandbox').toLowerCase();
  if (mode !== 'sandbox') {
    throw new BillingError('E_LIVE_DISABLED', 'bu yapı yalnız sandbox kipinde çalışır (BILLING_MODE=sandbox)', { status: 500 });
  }
  const planRefs = { iyzico: {}, paddle: {} };
  for (const [k, v] of Object.entries(env)) {
    const m = PLAN_REF_RE.exec(k);
    if (!m || !v) continue;
    const key = `${m[2].toLowerCase()}:${m[3].toLowerCase()}${m[4] ? ':founder' : ''}`;
    planRefs[m[1] === 'IYZICO_PLAN' ? 'iyzico' : 'paddle'][key] = String(v).trim();
  }
  const listSecrets = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => new Secret(x));
  const policy = { ...DEFAULT_POLICY, ...(overrides.policy || {}) };
  for (const [envKey, polKey] of [['BILLING_PAST_DUE_GRACE_DAYS', 'pastDueGraceDays'], ['BILLING_PAST_DUE_CANCEL_DAYS', 'pastDueCancelDays'],
    ['BILLING_CONSENT_REQUEST_DAYS', 'consentRequestDays'], ['BILLING_CONSENT_DEADLINE_DAYS', 'consentDeadlineDays'], ['BILLING_FULL_REFUND_DAYS', 'fullRefundDays']]) {
    if (env[envKey] != null && env[envKey] !== '' && !(overrides.policy && polKey in overrides.policy)) {
      const n = Number(env[envKey]);
      if (!Number.isFinite(n) || n < 0) throw new BillingError('E_CONFIG', `${envKey} geçersiz`);
      policy[polKey] = n;
    }
  }
  if (env.BILLING_RESYNC != null && env.BILLING_RESYNC !== '' && !(overrides.policy && 'resyncFromApi' in overrides.policy)) {
    policy.resyncFromApi = !['0', 'false', 'no'].includes(String(env.BILLING_RESYNC).toLowerCase());
  }
  if (policy.founderSwitchDays <= policy.consentRequestDays) policy.founderSwitchDays = policy.consentRequestDays + 5;
  if (policy.consentDeadlineDays >= policy.consentRequestDays) throw new BillingError('E_CONFIG', 'onay son günü istekten önce olamaz');
  const cfg = {
    mode,
    paddle: {
      apiKey: new Secret(env.PADDLE_API_KEY),
      webhookSecrets: listSecrets(env.PADDLE_WEBHOOK_SECRET),
      baseUrl: assertSandboxUrl(overrides.paddle?.baseUrl || SANDBOX_HOSTS.paddle),
      discountFounder: env.PADDLE_DISCOUNT_FOUNDER || null,
    },
    iyzico: {
      apiKey: new Secret(env.IYZICO_API_KEY),
      secretKey: new Secret(env.IYZICO_SECRET_KEY),
      merchantId: env.IYZICO_MERCHANT_ID || '',
      baseUrl: assertSandboxUrl(overrides.iyzico?.baseUrl || SANDBOX_HOSTS.iyzico),
      callbackUrl: env.IYZICO_CALLBACK_URL || '',
    },
    planRefs,
    policy,
  };
  return cfg;
}

/** Hangi sağlayıcı kullanılabilir (anahtarlar tanımlı mı) — sırları açmadan */
export function providerReadiness(cfg) {
  return {
    paddle: cfg.paddle.apiKey.present && cfg.paddle.webhookSecrets.length > 0,
    iyzico: cfg.iyzico.apiKey.present && cfg.iyzico.secretKey.present && !!cfg.iyzico.merchantId,
  };
}
