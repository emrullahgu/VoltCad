// Ödeme ve abonelik hizmeti: webhook işleme, ödeme başlatma, iptal, yenileme onayı, iade, zamanlanmış işler, yetki özeti.
// Ağ çağrıları yalnız verilen sağlayıcı istemcileri üzerinden yapılır (testlerde sahte fetch). Bildirimler (e-posta vb.)
// gönderilmez, bildirim kutusuna (outbox) yazılır; hesap sunucusu bunları kendi e-posta kanalıyla iletir.
import { BillingError, DAY_MS, randomId } from './util.js';
import { verifyPaddleSignature, normalizePaddleEvent, paddleSubscriptionSnapshot } from './webhooks/paddle.js';
import { verifyIyzicoSignature, normalizeIyzicoEvent, iyzicoEventKey, iyzicoSubscriptionSnapshot } from './webhooks/iyzico.js';
import { newSubscription, startTrial, extendTrial, transition, applySnapshot, entitlementFor, canTransition } from './lifecycle.js';
import { dueRenewalActions, recordRenewalDecision } from './renewal.js';
import { computeRefund, validateRefundAmount } from './refunds.js';
import { quote, providerForCurrency } from './prices.js';
import { assertInvoiceProvider, issueInvoiceForPayment, buildRefundDraft } from './invoice/adapter.js';
import { decimalToMinor } from './util.js';

const header = (headers, name) => {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined;
  const v = headers[name.toLowerCase()] ?? headers[name];
  return Array.isArray(v) ? v[0] : v;
};

export class BillingService {
  /**
   * @param {object} o
   * @param {ReturnType<import('./config.js').loadBillingConfig>} o.config
   * @param {object} o.table fiyat tablosu
   * @param {import('./store.js').MemoryStore} o.store
   * @param {{ paddle?: import('./providers/paddle.js').PaddleClient, iyzico?: import('./providers/iyzico.js').IyzicoClient }} [o.providers]
   * @param {object} [o.invoiceProvider] e-Arşiv/e-Fatura bağdaştırıcısı (invoice/adapter.js arayüzü)
   * @param {(userId:string)=>Promise<object|null>} [o.billingProfile] fatura alıcı bilgisi (hesap sunucusu sağlar)
   * @param {(userId:string, ent:object)=>void|Promise<void>} [o.onEntitlementChange] yetki belirtecini yenilemek için (Ü6.2)
   * @param {()=>number} [o.now]
   */
  constructor({ config, table, store, providers = {}, invoiceProvider = null, billingProfile = null, onEntitlementChange = null, now = Date.now }) {
    this.config = config;
    this.policy = config.policy;
    this.table = table;
    this.store = store;
    this.providers = providers;
    this.invoice = invoiceProvider ? assertInvoiceProvider(invoiceProvider) : null;
    this.billingProfile = billingProfile;
    this.onEntitlementChange = onEntitlementChange;
    this.now = now;
  }

  // ───────────────────────── yardımcılar ─────────────────────────

  #provider(name) {
    const p = this.providers[name];
    if (!p) throw new BillingError('E_PROVIDER_DISABLED', `${name} yapılandırılmamış`, { status: 503 });
    return p;
  }

  async #audit(kind, data) {
    await this.store.appendAudit({ at: this.now(), kind, ...data });
  }

  async #notify(kind, sub, data = {}) {
    await this.store.appendOutbox({ id: randomId('msg_'), at: this.now(), kind, userId: sub.userId, subscriptionId: sub.id, data });
  }

  async #save(sub) {
    const saved = await this.store.saveSubscription(sub);
    if (this.onEntitlementChange) {
      try { await this.onEntitlementChange(sub.userId, await this.entitlement(sub.userId)); } catch (e) { await this.#audit('entitlement_hook_failed', { subscriptionId: sub.id, error: e.code || e.message }); }
    }
    return saved;
  }

  async #ownedSub(subscriptionId, actor) {
    const sub = await this.store.getSubscription(subscriptionId);
    if (!sub || (!actor?.isAdmin && sub.userId !== actor?.userId)) throw new BillingError('E_NOT_FOUND', 'abonelik yok', { status: 404 });
    return sub;
  }

  #currentPrice(sub) {
    try {
      return quote(this.table, { plan: sub.plan, interval: sub.interval, currency: sub.currency, seats: sub.seats, founder: false }).amount;
    } catch { return null; }
  }

  // ───────────────────────── deneme ─────────────────────────

  async startTrial(userId) {
    const subs = await this.store.findSubscriptionsByUser(userId);
    if (subs.some((s) => s.status !== 'canceled')) throw new BillingError('E_EXISTS', 'süren abonelik var', { status: 409 });
    if (subs.some((s) => s.history.some((h) => h.to === 'trialing'))) throw new BillingError('E_TRIAL_USED', 'deneme hakkı kullanıldı', { status: 409 });
    const sub = startTrial({ userId, table: this.table, at: this.now() });
    await this.#save(sub);
    await this.#audit('trial_started', { subscriptionId: sub.id, userId });
    return sub;
  }

  async extendTrial(userId) {
    const sub = (await this.store.findSubscriptionsByUser(userId)).find((s) => s.status === 'trialing' && s.provider === 'none');
    if (!sub) throw new BillingError('E_TRIAL', 'süren deneme yok', { status: 409 });
    extendTrial(sub, { table: this.table, at: this.now() });
    await this.#save(sub);
    await this.#audit('trial_extended', { subscriptionId: sub.id, userId });
    return sub;
  }

  // ───────────────────────── ödeme başlatma ─────────────────────────

  /**
   * Barındırılan ödeme sayfasını başlatır. Kart verisi sunucuya gelmez.
   * @param {{ userId:string, plan:string, interval:string, currency:string, seats?:number, founder?:boolean, buyer?:object }} a
   *   buyer: iyzico'nun zorunlu müşteri alanları (name, surname, email, gsmNumber, identityNumber, billingAddress) — saklanmaz
   */
  async createCheckout({ userId, plan, interval, currency, seats = 1, founder = false, buyer = null }) {
    if (!userId) throw new BillingError('E_USER', 'kullanıcı gerekli', { status: 401 });
    const providerName = providerForCurrency(this.table, currency);
    const q = quote(this.table, { plan, interval, currency, seats, founder });
    const subs = await this.store.findSubscriptionsByUser(userId);
    if (subs.some((s) => s.provider !== 'none' && (s.status === 'active' || s.status === 'past_due' || s.status === 'trialing') && !s.cancelAtPeriodEnd)) {
      throw new BillingError('E_EXISTS', 'süren ücretli abonelik var', { status: 409 });
    }
    const refs = this.config.planRefs[providerName] || {};
    const founderKey = `${plan}:${interval}:founder`;
    const baseKey = `${plan}:${interval}`;
    let ref = q.founder ? refs[founderKey] : refs[baseKey];
    let discountId = null;
    if (q.founder && !ref && providerName === 'paddle' && this.config.paddle.discountFounder) { ref = refs[baseKey]; discountId = this.config.paddle.discountFounder; }
    if (!ref) throw new BillingError('E_CONFIG', `${providerName} için ${q.founder ? founderKey : baseKey} tanımlı değil`, { status: 503 });
    const p = this.#provider(providerName);
    let out;
    if (providerName === 'paddle') {
      out = await p.createCheckout({ priceId: ref, quantity: q.seats, userId, plan, interval, founder: q.founder, discountId });
    } else {
      out = await p.createCheckout({ pricingPlanReferenceCode: ref, customer: buyer });
      await this.store.putIdempotent(`iyzico-token:${out.token}`, { userId, plan, interval, founder: q.founder, at: this.now() });
    }
    await this.#audit('checkout_created', { userId, provider: providerName, plan, interval, currency, seats: q.seats, founder: q.founder });
    return { ...out, quote: q };
  }

  /** iyzico ödeme formu geri çağrısı: token → abonelik referansı → yerel kayıt */
  async completeIyzicoCheckout(token) {
    const pending = await this.store.getIdempotent(`iyzico-token:${token}`);
    if (!pending) throw new BillingError('E_NOT_FOUND', 'bilinmeyen ödeme oturumu', { status: 404 });
    const p = this.#provider('iyzico');
    const result = await p.getCheckoutResult(token);
    if (!result?.referenceCode) throw new BillingError('E_PROVIDER', 'abonelik referansı yok', { status: 502 });
    await this.store.putIdempotent(`iyzico-sub:${result.referenceCode}`, pending);
    const sub = await this.#syncIyzico(result.referenceCode, { eventId: `checkout:${token}`, occurredAt: this.now() });
    return sub;
  }

  // ───────────────────────── webhook ─────────────────────────

  /**
   * @param {'paddle'|'iyzico'} provider
   * @param {Buffer|string} rawBody
   * @param {object} headers
   * @returns {Promise<{ status:number, body:object }>}
   */
  async handleWebhook(provider, rawBody, headers) {
    const nowMs = this.now();
    let key;
    let events;
    if (provider === 'paddle') {
      verifyPaddleSignature(rawBody, header(headers, 'paddle-signature'), this.config.paddle.webhookSecrets, { nowMs, toleranceSec: this.policy.paddleToleranceSec });
      const evt = parseJson(rawBody);
      events = normalizePaddleEvent(evt, this.config.planRefs.paddle);
      key = `paddle:${evt.event_id}`;
    } else if (provider === 'iyzico') {
      const body = parseJson(rawBody);
      verifyIyzicoSignature(body, header(headers, 'x-iyz-signature-v3'), { secretKey: this.config.iyzico.secretKey, merchantId: this.config.iyzico.merchantId, nowMs, toleranceSec: this.policy.iyzicoToleranceSec });
      events = [normalizeIyzicoEvent(body)];
      key = iyzicoEventKey(body);
    } else {
      throw new BillingError('E_NOT_FOUND', 'bilinmeyen sağlayıcı', { status: 404 });
    }
    if (!(await this.store.claimEvent(key, nowMs))) {
      await this.#audit('webhook_duplicate', { provider, key });
      return { status: 200, body: { ok: true, duplicate: true } };
    }
    try {
      const results = [];
      for (const e of events) results.push(await this.#applyEvent(e));
      await this.store.completeEvent(key, results);
      await this.#audit('webhook_processed', { provider, key, types: events.map((e) => e.type) });
      return { status: 200, body: { ok: true, results } };
    } catch (err) {
      await this.store.releaseEvent(key);
      await this.#audit('webhook_failed', { provider, key, error: err.code || err.message });
      throw err;
    }
  }

  async #applyEvent(e) {
    switch (e.type) {
      case 'ignored': return { type: e.type, reason: e.reason };
      case 'subscription.sync':
        if (e.provider === 'paddle') {
          let snap = e.snapshot;
          if (this.policy.resyncFromApi && this.providers.paddle) snap = paddleSubscriptionSnapshot(await this.providers.paddle.getSubscription(snap.providerSubscriptionId), this.config.planRefs.paddle);
          if (!snap.userId) snap.userId = e.snapshot.userId;
          const sub = await this.#upsertFromSnapshot('paddle', snap, e);
          return { type: e.type, subscriptionId: sub?.id || null, status: sub?.status || null };
        } else {
          const sub = await this.#syncIyzico(e.providerSubscriptionId, e);
          return { type: e.type, subscriptionId: sub?.id || null, status: sub?.status || null };
        }
      case 'payment.succeeded': return this.#onPaymentSucceeded(e);
      case 'payment.failed': return this.#onPaymentFailed(e);
      case 'refund.updated': return this.#onRefundUpdated(e);
      default: return { type: 'ignored', reason: e.type };
    }
  }

  async #syncIyzico(referenceCode, e) {
    const d = await this.#provider('iyzico').getSubscription(referenceCode);
    const snap = iyzicoSubscriptionSnapshot(d, { nowMs: this.now(), planRefs: this.config.planRefs.iyzico });
    const pending = await this.store.getIdempotent(`iyzico-sub:${referenceCode}`);
    if (pending) { snap.userId = pending.userId; snap.plan ||= pending.plan; snap.interval ||= pending.interval; snap.founder ||= !!pending.founder; }
    const sub = await this.#upsertFromSnapshot('iyzico', snap, e);
    if (sub) {
      // Başarılı siparişlerden kaydedilmemiş olanları ödeme olarak işle (webhook kaçırıldıysa da yakalanır)
      for (const o of snap.orders || []) {
        if (o.status !== 'SUCCESS') continue;
        await this.#recordPayment(sub, {
          provider: 'iyzico', providerPaymentId: o.paymentId || o.referenceCode, orderReferenceCode: o.referenceCode,
          amount: decimalToMinor(o.price), currency: o.currency || 'TRY', periodStart: o.startPeriod, periodEnd: o.endPeriod, eventId: e.eventId,
        });
      }
    }
    return sub ? this.store.getSubscription(sub.id) : null;
  }

  async #upsertFromSnapshot(provider, snap, e) {
    const at = this.now();
    let sub = await this.store.findSubscriptionByProviderId(provider, snap.providerSubscriptionId);
    if (!sub) {
      if (!snap.userId) {
        await this.#audit('orphan_subscription', { provider, providerSubscriptionId: snap.providerSubscriptionId });
        return null;
      }
      const trial = (await this.store.findSubscriptionsByUser(snap.userId)).find((s) => s.provider === 'none' && s.status === 'trialing');
      if (trial) {
        sub = trial;
        sub.provider = provider;
        sub.history.push({ at, from: 'trialing', to: 'trialing', reason: 'trial_converted', eventId: e.eventId });
      } else {
        sub = newSubscription({ userId: snap.userId, provider, plan: snap.plan, interval: snap.interval, currency: snap.currency, seats: snap.seats, status: snap.status === 'trialing' ? 'trialing' : 'active', at, founder: snap.founder });
      }
      sub.providerSubscriptionId = snap.providerSubscriptionId;
    }
    // Dönem sonu iptali istenmiş abonelik sağlayıcıda erken "canceled" görünebilir (iyzico iptali anında etkilidir):
    // ödenmiş dönem bitene kadar yerel durum korunur.
    let s = snap;
    if (snap.status === 'canceled' && sub.cancelAtPeriodEnd && sub.periodEnd != null && at < sub.periodEnd) s = { ...snap, status: null };
    // Deneme sağlayıcıya bağlandıysa ve sağlayıcı ödeme bekliyorsa (PENDING → null) deneme olarak kalır
    const r = applySnapshot(sub, s, { at, eventId: e.eventId, occurredAt: e.occurredAt ?? null });
    if (!r.applied) await this.#audit('snapshot_skipped', { subscriptionId: sub.id, reason: r.reason, eventId: e.eventId });
    await this.#save(sub);
    return sub;
  }

  async #recordPayment(sub, p) {
    const existing = await this.store.findPaymentByProviderId(p.provider, p.providerPaymentId);
    if (existing) return { payment: existing, created: false };
    const at = this.now();
    const payment = {
      id: randomId('pay_'), subscriptionId: sub.id, userId: sub.userId, provider: p.provider,
      providerPaymentId: p.providerPaymentId, providerItemId: p.providerItemId || null, orderReferenceCode: p.orderReferenceCode || null,
      amount: p.amount, currency: p.currency, periodStart: p.periodStart ?? null, periodEnd: p.periodEnd ?? null,
      paidAt: at, eventId: p.eventId || null, invoice: null,
    };
    if (this.invoice) {
      try {
        const buyer = this.billingProfile ? await this.billingProfile(sub.userId) : null;
        payment.invoice = await issueInvoiceForPayment({ provider: this.invoice, payment, sub, buyer, vatRate: this.table.vat?.TRY?.rate ?? 0.2 });
      } catch (err) {
        payment.invoice = { status: 'failed', error: err.code || 'E_INVOICE' };
        await this.#audit('invoice_failed', { paymentId: payment.id, error: err.code || err.message });
      }
    } else if (p.provider === 'iyzico') {
      payment.invoice = { status: 'pending_provider' };
    }
    await this.store.savePayment(payment);
    await this.#notify('payment_receipt', sub, { paymentId: payment.id, amount: payment.amount, currency: payment.currency, invoice: payment.invoice ? { status: payment.invoice.status, number: payment.invoice.number || null } : null });
    return { payment, created: true };
  }

  async #onPaymentSucceeded(e) {
    let sub = await this.store.findSubscriptionByProviderId(e.provider, e.providerSubscriptionId);
    if (e.provider === 'iyzico') {
      sub = await this.#syncIyzico(e.providerSubscriptionId, e);
      if (!sub) return { type: e.type, ignored: 'orphan' };
      if (sub.status === 'past_due' || sub.status === 'trialing') { transition(sub, 'active', { at: this.now(), reason: 'payment_succeeded', eventId: e.eventId }); await this.#save(sub); }
      return { type: e.type, subscriptionId: sub.id, status: sub.status };
    }
    if (!sub && this.providers.paddle) {
      const snap = paddleSubscriptionSnapshot(await this.providers.paddle.getSubscription(e.providerSubscriptionId), this.config.planRefs.paddle);
      sub = await this.#upsertFromSnapshot('paddle', snap, e);
    }
    if (!sub) throw new BillingError('E_RETRY', 'abonelik henüz bilinmiyor; sağlayıcı yeniden denesin', { status: 503 });
    const { payment, created } = await this.#recordPayment(sub, e);
    sub = await this.store.getSubscription(sub.id);
    if (e.periodEnd != null && (sub.periodEnd == null || e.periodEnd > sub.periodEnd)) {
      sub.renewal = sub.periodEnd != null && e.periodEnd > sub.periodEnd ? null : sub.renewal;
      sub.periodStart = e.periodStart ?? sub.periodStart;
      sub.periodEnd = e.periodEnd;
    }
    if (sub.status === 'past_due' || sub.status === 'trialing') transition(sub, 'active', { at: this.now(), reason: 'payment_succeeded', eventId: e.eventId });
    await this.#save(sub);
    return { type: e.type, subscriptionId: sub.id, paymentId: payment.id, created };
  }

  async #onPaymentFailed(e) {
    let sub = await this.store.findSubscriptionByProviderId(e.provider, e.providerSubscriptionId);
    if (e.provider === 'iyzico') sub = await this.#syncIyzico(e.providerSubscriptionId, e);
    if (!sub) return { type: e.type, ignored: 'orphan' };
    if (canTransition(sub.status, 'past_due') && sub.status !== 'past_due') {
      transition(sub, 'past_due', { at: this.now(), reason: 'payment_failed', eventId: e.eventId });
      await this.#save(sub);
      await this.#notify('payment_failed', sub, { graceDays: this.policy.pastDueGraceDays });
    }
    return { type: e.type, subscriptionId: sub.id, status: sub.status };
  }

  async #onRefundUpdated(e) {
    let r = e.providerRefundId ? await this.store.findRefundByProviderId(e.provider, e.providerRefundId) : null;
    if (!r && e.provider === 'iyzico' && e.providerPaymentId) {
      const pay = await this.store.findPaymentByProviderId('iyzico', e.providerPaymentId);
      if (pay) r = (await this.store.listRefunds(pay.id)).find((x) => x.status === 'pending') || null;
    }
    if (!r) return { type: e.type, ignored: 'unknown_refund' };
    if (r.status === e.status) return { type: e.type, refundId: r.id, status: r.status };
    r.status = e.status;
    r.updatedAt = this.now();
    if (r.status === 'completed') await this.#issueRefundDocument(r);
    await this.store.saveRefund(r);
    return { type: e.type, refundId: r.id, status: r.status };
  }

  async #issueRefundDocument(refund) {
    if (refund.provider !== 'iyzico' || !this.invoice || refund.invoice) return;
    const pay = await this.store.getPayment(refund.paymentId);
    if (!pay?.invoice?.documentId) { refund.invoice = { status: 'no_original' }; return; }
    try {
      const draft = buildRefundDraft({ original: pay.invoice, refund, vatRate: this.table.vat?.TRY?.rate ?? 0.2 });
      const doc = await this.invoice.issueRefund(pay.invoice, draft);
      refund.invoice = { status: 'issued', documentId: doc.documentId, number: doc.number, kind: doc.kind };
    } catch (err) {
      refund.invoice = { status: 'failed', error: err.code || 'E_INVOICE' };
    }
  }

  // ───────────────────────── iptal (md. 22–24) ─────────────────────────

  /** Sağlayıcıda iptal; hata olursa kayıt "bekliyor" işaretlenir ve zamanlanmış iş yeniden dener (iptal kullanıcıya zorlaşmaz). */
  async #providerCancel(sub, mode) {
    if (sub.provider === 'none' || !sub.providerSubscriptionId) { sub.providerCancelPending = null; return 'none'; }
    try {
      const p = this.#provider(sub.provider);
      if (sub.provider === 'paddle') await p.cancelSubscription(sub.providerSubscriptionId, mode === 'now' ? 'immediately' : 'next_billing_period');
      else await p.cancelSubscription(sub.providerSubscriptionId);
      sub.providerCancelPending = null;
      return 'done';
    } catch (err) {
      sub.providerCancelPending = mode;
      await this.#audit('provider_cancel_failed', { subscriptionId: sub.id, error: err.code || err.message });
      return 'pending';
    }
  }

  /**
   * Tek adımlı iptal. Kullanıcıyı elde tutma adımı yok (md. 23).
   * @param {{ actor:{userId:string,isAdmin?:boolean}, subscriptionId:string, when?:'period_end'|'now', refund?:'auto'|'none', reason?:string }} a
   */
  async cancel({ actor, subscriptionId, when = 'period_end', refund = 'auto', reason = 'user_canceled' }) {
    if (when !== 'period_end' && when !== 'now') throw new BillingError('E_CANCEL', 'when period_end ya da now olmalı');
    const sub = await this.#ownedSub(subscriptionId, actor);
    if (sub.status === 'canceled') return { subscription: sub, alreadyCanceled: true };
    const at = this.now();
    let providerSync;
    let refundResult = null;
    if (sub.provider === 'none') {
      transition(sub, 'canceled', { at, reason });
      providerSync = 'none';
    } else if (when === 'period_end') {
      if (sub.cancelAtPeriodEnd) return { subscription: sub, alreadyScheduled: true };
      sub.cancelAtPeriodEnd = true;
      sub.cancelRequestedAt = at;
      sub.cancelReason = reason;
      providerSync = await this.#providerCancel(sub, 'period_end');
      sub.history.push({ at, from: sub.status, to: sub.status, reason: 'cancel_scheduled', eventId: null });
    } else {
      providerSync = await this.#providerCancel(sub, 'now');
      transition(sub, 'canceled', { at, reason });
    }
    await this.#save(sub);
    if (when === 'now' && refund !== 'none' && sub.provider !== 'none') {
      try {
        refundResult = await this.refund({ actor: { ...actor, isAdmin: true }, subscriptionId: sub.id, mode: 'policy', reason: 'cancel_prorata', idempotencyKey: `cancel-refund:${sub.id}` });
      } catch (err) {
        refundResult = { status: 'failed', error: err.code || err.message };
        await this.#audit('cancel_refund_failed', { subscriptionId: sub.id, error: err.code || err.message });
      }
    }
    // Kalıcı veri saklayıcıyla teyit (e-posta) — hesap sunucusu outbox'tan gönderir
    await this.#notify('cancel_confirmation', sub, { when, effectiveAt: when === 'now' ? at : sub.periodEnd, refund: refundResult ? { amount: refundResult.amount ?? 0, status: refundResult.status } : null });
    await this.#audit('canceled', { subscriptionId: sub.id, when, actor: actor?.isAdmin ? 'admin' : 'user', providerSync });
    return { subscription: await this.store.getSubscription(sub.id), providerSync, refund: refundResult };
  }

  /** Dönem sonu iptalinden vazgeçme (yalnız Paddle; iyzico'da iptal geri alınamaz, yeniden abone olunur) */
  async resume({ actor, subscriptionId }) {
    const sub = await this.#ownedSub(subscriptionId, actor);
    if (!sub.cancelAtPeriodEnd || sub.status === 'canceled') throw new BillingError('E_RESUME', 'geri alınacak iptal yok', { status: 409 });
    if (sub.provider !== 'paddle') throw new BillingError('E_RESUME_UNSUPPORTED', 'bu sağlayıcıda iptal geri alınamaz; yeniden abone olun', { status: 409 });
    await this.#provider('paddle').removeScheduledChange(sub.providerSubscriptionId);
    sub.cancelAtPeriodEnd = false;
    sub.cancelRequestedAt = null;
    sub.cancelReason = null;
    sub.providerCancelPending = null;
    sub.history.push({ at: this.now(), from: sub.status, to: sub.status, reason: 'cancel_undone', eventId: null });
    await this.#save(sub);
    return sub;
  }

  // ───────────────────────── yenileme onayı (md. 13) ─────────────────────────

  async renewalDecision({ actor, subscriptionId, decision, textVersion, channel = 'account' }) {
    const sub = await this.#ownedSub(subscriptionId, actor);
    const now = this.now();
    if (sub.renewal?.periodEnd === sub.periodEnd && sub.renewal?.decision === 'granted' && decision === 'grant') return { subscription: sub, renewal: sub.renewal, unchanged: true };
    const r = recordRenewalDecision(sub, { decision, now, policy: this.policy, channel, textVersion });
    let providerSync = null;
    if (r.decision === 'declined') {
      sub.cancelAtPeriodEnd = true;
      sub.cancelRequestedAt = now;
      sub.cancelReason = 'renewal_declined';
      providerSync = await this.#providerCancel(sub, 'period_end');
    }
    await this.#save(sub);
    await this.#notify(r.decision === 'granted' ? 'renewal_consent_granted' : 'renewal_consent_declined', sub, { periodEnd: sub.periodEnd, renewalPrice: r.renewalPrice, textVersion: r.textVersion });
    await this.#audit('renewal_decision', { subscriptionId: sub.id, decision: r.decision });
    return { subscription: sub, renewal: r, providerSync };
  }

  // ───────────────────────── iade ─────────────────────────

  /**
   * Kısmi ya da tam iade. Yönetici işlemidir (kullanıcı iptal ederken 'policy' kipinde dolaylı çağrılır).
   * @param {{ actor:{isAdmin:boolean}, subscriptionId:string, paymentId?:string, mode?:'policy'|'amount'|'full', amount?:number, reason?:string, idempotencyKey:string }} a
   */
  async refund({ actor, subscriptionId, paymentId = null, mode = 'policy', amount = null, reason = 'requested_by_customer', idempotencyKey }) {
    if (!actor?.isAdmin) throw new BillingError('E_FORBIDDEN', 'iade yetkisi yok', { status: 403 });
    if (!idempotencyKey || String(idempotencyKey).length > 200) throw new BillingError('E_IDEMPOTENCY', 'Idempotency-Key gerekli');
    const idemKey = `refund:${idempotencyKey}`;
    const prior = await this.store.getIdempotent(idemKey);
    if (prior) return { ...prior, replayed: true };
    const sub = await this.#ownedSub(subscriptionId, actor);
    const payments = await this.store.listPayments(sub.id);
    const pay = paymentId ? payments.find((p) => p.id === paymentId) : payments[payments.length - 1];
    if (!pay) throw new BillingError('E_REFUND', 'iade edilecek ödeme yok', { status: 409 });
    const prev = (await this.store.listRefunds(pay.id)).filter((r) => r.status !== 'rejected').reduce((a, r) => a + r.amount, 0);
    let amt;
    let rule;
    if (mode === 'amount') { amt = validateRefundAmount(amount, { paid: pay.amount, alreadyRefunded: prev }); rule = 'manual'; }
    else if (mode === 'full') { amt = pay.amount - prev; rule = 'full'; }
    else if (mode === 'policy') { const c = computeRefund(pay, { now: this.now(), alreadyRefunded: prev, policy: this.policy }); amt = c.amount; rule = c.rule; }
    else throw new BillingError('E_REFUND', 'mode policy, amount ya da full olmalı');
    if (amt <= 0) {
      const res = { status: 'skipped', amount: 0, rule, paymentId: pay.id };
      await this.store.putIdempotent(idemKey, res);
      return res;
    }
    const p = this.#provider(pay.provider);
    const full = amt === pay.amount && prev === 0;
    const pr = pay.provider === 'paddle'
      ? await p.refund({ transactionId: pay.providerPaymentId, itemId: pay.providerItemId, amount: amt, full, reason })
      : await p.refund({ paymentId: pay.providerPaymentId, amount: amt, currency: pay.currency });
    const refund = {
      id: randomId('ref_'), subscriptionId: sub.id, paymentId: pay.id, provider: pay.provider, providerRefundId: pr.providerRefundId,
      amount: amt, currency: pay.currency, status: pr.status, reason, rule, createdAt: this.now(), updatedAt: this.now(), invoice: null,
    };
    if (refund.status === 'completed') await this.#issueRefundDocument(refund);
    await this.store.saveRefund(refund);
    const res = { status: refund.status, amount: amt, rule, refundId: refund.id, paymentId: pay.id, currency: pay.currency };
    await this.store.putIdempotent(idemKey, res);
    await this.#notify('refund_issued', sub, { amount: amt, currency: pay.currency, status: refund.status });
    await this.#audit('refund_created', { subscriptionId: sub.id, refundId: refund.id, amount: amt, rule });
    return res;
  }

  // ───────────────────────── zamanlanmış işler ─────────────────────────

  /** Saatlik çalıştırılır: deneme bitişi, dönem sonu iptali, ödeme gecikmesi, yenileme onayı, bekleyen sağlayıcı iptalleri. */
  async runDueJobs() {
    const now = this.now();
    const summary = { trialExpired: 0, periodEnded: 0, dunningCanceled: 0, consentRequested: 0, consentReminded: 0, consentExpired: 0, providerCancelRetried: 0 };
    for (const sub of await this.store.listSubscriptions()) {
      if (sub.status === 'canceled') continue;
      let changed = false;
      if (sub.providerCancelPending) {
        const r = await this.#providerCancel(sub, sub.providerCancelPending);
        if (r === 'done') { summary.providerCancelRetried++; changed = true; }
      }
      if (sub.status === 'trialing' && sub.provider === 'none' && sub.trialEnd != null && now >= sub.trialEnd) {
        transition(sub, 'canceled', { at: now, reason: 'trial_expired' });
        await this.#notify('trial_expired', sub);
        summary.trialExpired++;
        changed = true;
      } else if (sub.cancelAtPeriodEnd && sub.periodEnd != null && now >= sub.periodEnd) {
        transition(sub, 'canceled', { at: now, reason: sub.cancelReason || 'period_end' });
        summary.periodEnded++;
        changed = true;
      } else if (sub.status === 'past_due' && sub.pastDueSince != null && now - sub.pastDueSince >= this.policy.pastDueCancelDays * DAY_MS) {
        await this.#providerCancel(sub, 'now');
        transition(sub, 'canceled', { at: now, reason: 'dunning_exhausted' });
        await this.#notify('subscription_ended_unpaid', sub);
        summary.dunningCanceled++;
        changed = true;
      } else {
        for (const a of dueRenewalActions(sub, { now, policy: this.policy, renewalPrice: this.#currentPrice(sub) })) {
          changed = true;
          if (a.action === 'request') { summary.consentRequested++; await this.#notify('renewal_consent_request', sub, { periodEnd: a.periodEnd, deadline: a.deadline, renewalPrice: a.renewalPrice, currency: sub.currency, textVersion: this.policy.consentTextVersion }); }
          if (a.action === 'remind') { summary.consentReminded++; await this.#notify('renewal_consent_reminder', sub, { periodEnd: a.periodEnd, deadline: a.deadline, renewalPrice: a.renewalPrice, currency: sub.currency }); }
          if (a.action === 'expire') {
            summary.consentExpired++;
            sub.cancelAtPeriodEnd = true;
            sub.cancelRequestedAt = now;
            sub.cancelReason = 'renewal_consent_missing';
            await this.#providerCancel(sub, 'period_end');
            await this.#notify('renewal_not_consented', sub, { periodEnd: a.periodEnd });
          }
        }
      }
      if (changed) await this.#save(sub);
    }
    await this.store.pruneEvents(now - this.policy.eventRetentionDays * DAY_MS);
    return summary;
  }

  // ───────────────────────── okuma ─────────────────────────

  async subscriptionsFor(userId) {
    return this.store.findSubscriptionsByUser(userId);
  }

  /** Kullanıcının etkin yetki özeti (en iyi abonelik: önce süren, sonra en yeni) */
  async entitlement(userId) {
    const subs = await this.store.findSubscriptionsByUser(userId);
    const now = this.now();
    let best = null;
    for (const s of subs) {
      const ent = entitlementFor(s, { now, policy: this.policy });
      if (ent.active && (!best || !best.active || (ent.validUntil ?? Infinity) > (best.validUntil ?? Infinity))) best = ent;
      else if (!best) best = ent;
    }
    return best || entitlementFor(null, { now, policy: this.policy });
  }
}

function parseJson(raw) {
  try {
    return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
  } catch {
    throw new BillingError('E_PAYLOAD', 'gövde JSON değil');
  }
}
