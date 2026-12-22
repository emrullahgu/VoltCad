// iyzico abonelik (v2 subscription) API istemcisi — yalnız sandbox: https://sandbox-api.iyzipay.com
//
// Kimlik doğrulama (IYZWSv2, iyzico "Authentication" belgesi):
//   randomKey  = zaman + rastgele
//   signature  = HMAC-SHA256(secretKey, randomKey + uriPath + istekGövdesi)  (onaltılık)
//   Authorization: "IYZWSv2 " + base64("apiKey:" + apiKey + "&randomKey:" + randomKey + "&signature:" + signature)
//   x-iyzi-rnd: randomKey
// Kart verisi sunucumuza gelmez: ödeme iyzico'nun barındırdığı abonelik ödeme formunda alınır (checkoutFormContent).
// iyzico kayıtlı satıcı değildir: KDV ve e-Arşiv/e-Fatura VoltCAD'in sorumluluğundadır (invoice/adapter.js).
import { randomBytes } from 'node:crypto';
import { BillingError, hmacHex, minorToDecimal, randomId } from '../util.js';
import { assertSandboxUrl } from '../config.js';
import { planSupportedByProvider } from '../prices.js';
import { requestJson } from './http.js';

export function iyzicoAuthHeaders({ apiKey, secretKey, uriPath, body, randomKey }) {
  const rnd = randomKey || `${Date.now()}${randomBytes(4).toString('hex')}`;
  const payload = rnd + uriPath.split('?')[0] + (body == null ? '' : body);
  const signature = hmacHex(secretKey, payload);
  const auth = Buffer.from(`apiKey:${apiKey}&randomKey:${rnd}&signature:${signature}`, 'utf8').toString('base64');
  return { authorization: `IYZWSv2 ${auth}`, 'x-iyzi-rnd': rnd };
}

export class IyzicoClient {
  /** @param {{ apiKey: import('../util.js').Secret, secretKey: import('../util.js').Secret, baseUrl:string, callbackUrl?:string }} cfg */
  constructor(cfg, { fetch: fetchImpl = globalThis.fetch } = {}) {
    this.baseUrl = assertSandboxUrl(cfg.baseUrl);
    this.apiKey = cfg.apiKey;
    this.secretKey = cfg.secretKey;
    this.callbackUrl = cfg.callbackUrl || '';
    this.fetch = fetchImpl;
    this.name = 'iyzico';
  }

  async #call(method, path, bodyObj) {
    if (!this.apiKey?.present || !this.secretKey?.present) throw new BillingError('E_CONFIG', 'IYZICO_API_KEY / IYZICO_SECRET_KEY tanımlı değil', { status: 500 });
    const body = bodyObj == null ? null : JSON.stringify(bodyObj);
    const headers = iyzicoAuthHeaders({ apiKey: this.apiKey.reveal(), secretKey: this.secretKey.reveal(), uriPath: path, body });
    const { status, json } = await requestJson(this.fetch, { method, url: this.baseUrl + path, headers, body });
    if (!json || json.status !== 'success') {
      throw new BillingError('E_PROVIDER', `iyzico: ${json?.errorCode || status}`, { status: 502, detail: { provider: 'iyzico', http: status, code: json?.errorCode || null } });
    }
    return json;
  }

  /**
   * Abonelik ödeme formunu başlatır. `customer` alanları (ad, TCKN, adres) iyzico'nun zorunlu alanlarıdır; burada
   * yalnız iletilir, saklanmaz ve günlüğe yazılmaz.
   */
  async createCheckout({ pricingPlanReferenceCode, customer, conversationId = randomId('vc_'), locale = 'tr' }) {
    if (!this.callbackUrl) throw new BillingError('E_CONFIG', 'IYZICO_CALLBACK_URL tanımlı değil', { status: 500 });
    if (!customer?.email) throw new BillingError('E_BUYER', 'alıcı bilgisi eksik');
    const json = await this.#call('POST', '/v2/subscription/checkoutform/initialize', {
      locale, conversationId, callbackUrl: this.callbackUrl, pricingPlanReferenceCode,
      subscriptionInitialStatus: 'ACTIVE', customer,
    });
    return { provider: 'iyzico', token: json.token, checkoutFormContent: json.checkoutFormContent || null, tokenExpireTime: json.tokenExpireTime || null, conversationId };
  }

  /** Ödeme formu sonucu (geri çağrıda gelen token ile) → abonelik referansı */
  async getCheckoutResult(token) {
    const json = await this.#call('GET', `/v2/subscription/checkoutform/${encodeURIComponent(token)}`);
    return json.data;
  }

  async getSubscription(referenceCode) {
    const json = await this.#call('GET', `/v2/subscription/subscriptions/${encodeURIComponent(referenceCode)}`);
    return json.data;
  }

  /** iyzico iptali anında etkilidir (sonraki tahsilat yapılmaz); ödenmiş dönemin sonuna kadar erişimi yerel kayıt sürdürür. */
  async cancelSubscription(referenceCode) {
    await this.#call('POST', `/v2/subscription/subscriptions/${encodeURIComponent(referenceCode)}/cancel`, {});
    return { ok: true };
  }

  /**
   * Sonraki dönemden geçerli plan değişikliği (kurucu fiyatından liste fiyatına). iyzico yeni bir abonelik referansı
   * üretebilir; dönen kimlik yerel kayda yazılır. Aynı ürün ve aynı ödeme aralığındaki planlar arasında çalışır.
   */
  async changePlanNextPeriod(referenceCode, pricingPlanReferenceCode) {
    const json = await this.#call('POST', `/v2/subscription/subscriptions/${encodeURIComponent(referenceCode)}/upgrade`, {
      newPricingPlanReferenceCode: pricingPlanReferenceCode, upgradePeriod: 'NEXT_PERIOD', useTrial: false, resetRecurrenceCount: false,
    });
    return { providerSubscriptionId: json.data?.referenceCode || referenceCode };
  }

  /** Ödeme kimliği üzerinden (kısmi) iade. Tutar en küçük birimde verilir. */
  async refund({ paymentId, amount, currency = 'TRY', ip = '127.0.0.1', conversationId = randomId('vc_r_') }) {
    if (!paymentId) throw new BillingError('E_REFUND', 'iyzico iadesi için ödeme kimliği gerekir');
    const json = await this.#call('POST', '/v2/payment/refund', {
      locale: 'tr', conversationId, paymentId: String(paymentId), price: minorToDecimal(amount), currency, ip,
    });
    return { providerRefundId: json.paymentTransactionId || json.paymentId || conversationId, status: 'completed' };
  }
}

/**
 * Fiyat tablosundan iyzico sandbox'ında oluşturulacak fiyatlandırma planı gövdeleri (ağ çağrısı yok).
 * Ürün: POST /v2/subscription/products; plan: POST /v2/subscription/products/{ürünRef}/pricing-plans.
 * Kurucu indirimi iyzico'da ayrı plan olarak tanımlanır (IYZICO_PLAN_<PLAN>_<DÖNEM>_FOUNDER). Koltuk başına planlar
 * (Team) üretilmez: iyzico aboneliğinde adet yoktur, plan tek koltuk fiyatından çekilirdi.
 */
export function iyzicoPricingPlanPayloads(table, { founderPrice } = {}) {
  const out = [];
  for (const plan of ['standard', 'pro', 'team']) {
    const p = table.plans[plan];
    if (!planSupportedByProvider(table, plan, 'iyzico')) continue;
    for (const interval of ['monthly', 'yearly']) {
      const amount = p.prices?.TRY?.[interval];
      if (!Number.isInteger(amount)) continue;
      const variants = [{ founder: false, amount }];
      if (founderPrice && table.founderDiscount?.enabled) variants.push({ founder: true, amount: founderPrice(amount, table.founderDiscount.percent) });
      for (const v of variants) {
        out.push({
          env: `IYZICO_PLAN_${plan.toUpperCase()}_${interval.toUpperCase()}${v.founder ? '_FOUNDER' : ''}`,
          body: {
            locale: 'tr',
            name: `VoltCAD ${plan} ${interval === 'yearly' ? 'yıllık' : 'aylık'}${v.founder ? ' kurucu' : ''}`,
            price: minorToDecimal(v.amount),
            currencyCode: 'TRY',
            paymentInterval: interval === 'yearly' ? 'YEARLY' : 'MONTHLY',
            paymentIntervalCount: 1,
            trialPeriodDays: 0,
            planPaymentType: 'RECURRING',
          },
        });
      }
    }
  }
  return out;
}
