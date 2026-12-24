// Paddle Billing API istemcisi (yalnız sandbox: https://sandbox-api.paddle.com). Kimlik: `Authorization: Bearer <API anahtarı>`.
// Kart verisi sunucumuza gelmez: ödeme Paddle'ın barındırdığı ödeme sayfasında (checkout.url) alınır (PCI DSS SAQ-A).
// Paddle kayıtlı satıcıdır (MoR): faturayı ve vergiyi Paddle keser; VoltCAD bu satışlar için e-Arşiv düzenlemez.
import { BillingError } from '../util.js';
import { assertSandboxUrl } from '../config.js';
import { requestJson } from './http.js';

export class PaddleClient {
  /** @param {{ apiKey: import('../util.js').Secret, baseUrl: string }} cfg */
  constructor(cfg, { fetch: fetchImpl = globalThis.fetch } = {}) {
    this.baseUrl = assertSandboxUrl(cfg.baseUrl);
    this.apiKey = cfg.apiKey;
    this.fetch = fetchImpl;
    this.name = 'paddle';
  }

  async #call(method, path, body) {
    if (!this.apiKey?.present) throw new BillingError('E_CONFIG', 'PADDLE_API_KEY tanımlı değil', { status: 500 });
    const { ok, status, json } = await requestJson(this.fetch, {
      method, url: this.baseUrl + path, body,
      headers: { authorization: `Bearer ${this.apiKey.reveal()}`, 'paddle-version': '1' },
    });
    if (!ok) {
      const err = json?.error || {};
      throw new BillingError('E_PROVIDER', `Paddle: ${err.code || status}`, { status: 502, detail: { provider: 'paddle', http: status, code: err.code || null } });
    }
    return json?.data;
  }

  /**
   * Barındırılan ödeme için işlem oluşturur. custom_data sunucuda konur (istemci değiştiremez).
   * @returns {{ provider:'paddle', transactionId:string, checkoutUrl:string|null }}
   */
  async createCheckout({ priceId, quantity = 1, userId, plan, interval, founder = false, discountId = null, customerId = null }) {
    const body = {
      items: [{ price_id: priceId, quantity }],
      collection_mode: 'automatic',
      custom_data: { voltcad: { userId, plan, interval, founder: !!founder } },
      ...(customerId ? { customer_id: customerId } : {}),
      ...(discountId ? { discount_id: discountId } : {}),
    };
    const d = await this.#call('POST', '/transactions', body);
    return { provider: 'paddle', transactionId: d?.id, checkoutUrl: d?.checkout?.url || null };
  }

  async getSubscription(id) {
    return this.#call('GET', `/subscriptions/${encodeURIComponent(id)}`);
  }

  /** @param {'next_billing_period'|'immediately'} effectiveFrom */
  async cancelSubscription(id, effectiveFrom = 'next_billing_period') {
    return this.#call('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, { effective_from: effectiveFrom });
  }

  /** Dönem sonu iptalini geri alır (kullanıcı vazgeçerse / yenileme onayı verirse) */
  async removeScheduledChange(id) {
    return this.#call('PATCH', `/subscriptions/${encodeURIComponent(id)}`, { scheduled_change: null });
  }

  /** Fiyatı değiştirir ve indirimi kaldırır; o an tahsilat yapılmaz, sonraki yenilemeden geçerlidir. */
  async changePlanNextPeriod(id, priceId, quantity = 1) {
    await this.#call('PATCH', `/subscriptions/${encodeURIComponent(id)}`, { items: [{ price_id: priceId, quantity }], discount: null, proration_billing_mode: 'do_not_bill' });
    return { providerSubscriptionId: id };
  }

  /**
   * İade: Paddle'da "adjustment" (action=refund). Kısmi iadede satır kalemi ve tutar (en küçük birim, dizgi) verilir.
   * Paddle iadeyi önce `pending_approval` durumunda açar; sonuç adjustment.updated webhook'u ile gelir.
   */
  async refund({ transactionId, itemId, amount, full = false, reason }) {
    const body = full
      ? { action: 'refund', type: 'full', transaction_id: transactionId, reason }
      : { action: 'refund', type: 'partial', transaction_id: transactionId, reason, items: [{ item_id: itemId, type: 'partial', amount: String(amount) }] };
    if (!full && !itemId) throw new BillingError('E_REFUND', 'Paddle kısmi iadesi için satır kalemi kimliği gerekir');
    const d = await this.#call('POST', '/adjustments', body);
    return { providerRefundId: d?.id || null, status: d?.status === 'approved' ? 'completed' : 'pending' };
  }
}
