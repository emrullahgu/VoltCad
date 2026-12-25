// Ödeme ve abonelik hizmeti: webhook işleme, ödeme başlatma, iptal, yenileme onayı, iade, zamanlanmış işler, yetki özeti.
// Ağ çağrıları yalnız verilen sağlayıcı istemcileri üzerinden yapılır (testlerde sahte fetch). Bildirimler (e-posta vb.)
// gönderilmez, bildirim kutusuna (outbox) yazılır; hesap sunucusu bunları kendi e-posta kanalıyla iletir.
import { BillingError, DAY_MS, addMonths, randomId } from './util.js';
import { verifyPaddleSignature, normalizePaddleEvent, paddleSubscriptionSnapshot } from './webhooks/paddle.js';
import { verifyIyzicoSignature, normalizeIyzicoEvent, iyzicoEventKey, iyzicoSubscriptionSnapshot } from './webhooks/iyzico.js';
import { newSubscription, startTrial, extendTrial, transition, applySnapshot, entitlementFor, canTransition } from './lifecycle.js';
import { dueRenewalActions, recordRenewalDecision, renewalSchedule } from './renewal.js';
import { computeRefund, validateRefundAmount } from './refunds.js';
import { quote, providerForCurrency, founderOffer, planSupportedByProvider } from './prices.js';
import { assertInvoiceProvider, issueInvoiceForPayment, buildRefundDraft } from './invoice/adapter.js';
import { decimalToMinor } from './util.js';
import { ORDER_TTL_MS, newOrderNo, buyerFields, orderFieldsFor } from './orders.js';

/** Belgesi henüz düzenlenmemiş ödeme ve iadeler; zamanlanmış iş yeniden dener */
const INVOICE_PENDING = Object.freeze(['pending', 'pending_profile', 'pending_provider', 'failed']);
const REFUND_DOC_PENDING = Object.freeze(['pending_provider', 'no_original', 'failed']);
/** Ödenen tutardan düşülmeyen (para çıkmamış) iadeler. 'processing' ve 'unknown' düşülür: para çıkmış olabilir. */
const REFUND_VOID = Object.freeze(['rejected', 'failed']);
/** iyzico ve Paddle takvimleri birkaç saat/gün kayabilir: kurucu süresinin sonu bu payla karşılaştırılır */
const FOUNDER_SLACK_MS = 3 * DAY_MS;
/** Bu süreden uzun 'işleniyor' kalan webhook kaydı yarıda ölmüş sürecindir: sağlayıcının yeniden denemesi onu devralır */
const EVENT_LEASE_MS = 10 * 60_000;
/** Tarayıcı ödeme formundan dönmediyse sonuç bu süre boyunca iyzico'ya sorulur; ilk dakikalarda kullanıcı hâlâ formdadır */
const LOST_CALLBACK_MS = 3 * DAY_MS;
const LOST_CALLBACK_WAIT_MS = 5 * 60_000;
/** Sonuçlanmış iade, geciken 'pending' bildirimiyle geri açılmaz */
const REFUND_FINAL = Object.freeze(['completed', 'rejected', 'failed']);

/** Sağlayıcı isteği kesin reddetti mi. Zaman aşımı, 5xx ve okunamayan yanıtta işlem yapılmış olabilir → false. */
function definitelyRejected(err) {
  if (!(err instanceof BillingError)) return false;
  if (err.code === 'E_PROVIDER_UNREACHABLE') return false;
  if (err.code === 'E_PROVIDER') return Number(err.detail?.http) < 500;
  return true;
}

const lockKeyOf = (sub) => (sub.providerSubscriptionId ? `sub:${sub.provider}:${sub.providerSubscriptionId}` : `sub:${sub.id}`);

/** En yeni dönemin ödemesi. paidAt bildirimin geldiği andır: geciken eski dönem bildirimi sona düşebilir */
const latestPeriod = (payments) => payments.reduce((a, p) => (a && (p.periodStart ?? p.paidAt) < (a.periodStart ?? a.paidAt) ? a : p), null);

const refundView = (r) => ({ status: r.status, amount: r.amount, rule: r.rule, refundId: r.id, paymentId: r.paymentId, currency: r.currency });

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
   * @param {{verify:Function, filled:Function}} [o.legal] yasal onay doğrulayıcısı (server/src/legal.js createLegal). Yoksa satış açılmaz
   * @param {(a:{userId:string,plan:string,seats:number})=>string|null} [o.purchaseProblem] satın alma ön koşulu (ör. ekip sahipliği): hata kodu
   * @param {()=>number} [o.now]
   */
  constructor({ config, table, store, providers = {}, invoiceProvider = null, billingProfile = null, onEntitlementChange = null, legal = null, purchaseProblem = null, now = Date.now }) {
    this.config = config;
    this.policy = config.policy;
    this.table = table;
    this.store = store;
    this.providers = providers;
    this.invoice = invoiceProvider ? assertInvoiceProvider(invoiceProvider) : null;
    this.billingProfile = billingProfile;
    this.onEntitlementChange = onEntitlementChange;
    this.legal = legal;
    this.purchaseProblem = purchaseProblem;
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

  /**
   * Aynı aboneliği değiştiren işlemleri sıraya koyar (çift tıklama, webhook + kullanıcı, iki sunucu süreci). Kilit
   * depodadır; kira süresi dolarsa düşer. Alınamazsa: 'busy' → 409, 'retry' → 503 (sağlayıcı yeniden dener), 'skip' → atla.
   */
  async #withLock(key, fn, { onBusy = 'busy' } = {}) {
    const until = Date.now() + (onBusy === 'skip' ? 0 : this.policy.lockWaitMs);
    let token;
    while (!(token = await this.store.acquireLock(key, this.policy.lockTtlMs))) {
      if (Date.now() >= until) {
        if (onBusy === 'skip') return undefined;
        if (onBusy === 'retry') throw new BillingError('E_RETRY', 'abonelikte başka işlem sürüyor; sağlayıcı yeniden denesin', { status: 503 });
        throw new BillingError('E_IN_PROGRESS', 'abonelikte başka işlem sürüyor', { status: 409 });
      }
      await new Promise((r) => { setTimeout(r, 20); });
    }
    try { return await fn(); } finally { await this.store.releaseLock(key, token); }
  }

  async #save(sub) {
    if (sub.founder && sub.founderUntil == null && sub.periodStart != null) sub.founderUntil = addMonths(sub.periodStart, this.table.founderDiscount?.months ?? 12);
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

  /**
   * Sağlayıcının bir sonraki dönemde GERÇEKTEN çekeceği tutar. Kurucu fiyatlı abonelik sağlayıcıda liste fiyatına
   * geçirilmediyse sonraki tahsilat hâlâ kurucu fiyatıdır; onay metni de bunu göstermelidir.
   */
  #nextCharge(sub) {
    try {
      return quote(this.table, { plan: sub.plan, interval: sub.interval, currency: sub.currency, seats: sub.seats, founder: !!sub.founder && !sub.founderSwitchedAt }).amount;
    } catch { return null; }
  }

  /** Kurucu indirimi hakkı: satış penceresi açık ve kullanıcının daha önce ücretli aboneliği olmamış */
  async founderEligible(userId) {
    if (!founderOffer(this.table, this.now()).open) return false;
    return !(await this.store.findSubscriptionsByUser(userId)).some((s) => s.provider !== 'none');
  }

  /**
   * Kurucu süresi (ilk 12 ay) dolduktan sonraki ilk tahsilat liste fiyatından olsun diye planı önceden değiştirir.
   * Kullanıcıya yenileme fiyatı bildirildiyse o dönem için artık değiştirilmez: onaylanan tutar çekilen tutardır.
   */
  async #endFounderPrice(sub, now) {
    if (!sub.founder || sub.founderSwitchedAt || sub.founderUntil == null || sub.status !== 'active' || sub.cancelAtPeriodEnd || sub.periodEnd == null) return false;
    if (sub.periodEnd < sub.founderUntil - FOUNDER_SLACK_MS) return false; // sonraki tahsilat hâlâ indirimli dönemde
    if (now >= sub.periodEnd || now < sub.periodEnd - this.policy.founderSwitchDays * DAY_MS) return false;
    const r = sub.renewal;
    if (r && r.periodEnd === sub.periodEnd && (r.requestedAt || r.decision)) return false;
    try {
      const ref = this.config.planRefs[sub.provider]?.[`${sub.plan}:${sub.interval}`];
      if (!ref) throw new BillingError('E_CONFIG', 'liste fiyatı planı tanımlı değil', { status: 503 });
      const out = await this.#provider(sub.provider).changePlanNextPeriod(sub.providerSubscriptionId, ref, sub.seats);
      if (out.providerSubscriptionId !== sub.providerSubscriptionId) {
        sub.supersededProviderIds = [...(sub.supersededProviderIds || []), sub.providerSubscriptionId];
        sub.providerSubscriptionId = out.providerSubscriptionId;
      }
    } catch (err) {
      await this.#audit('founder_switch_failed', { subscriptionId: sub.id, error: err.code || err.message });
      return false;
    }
    sub.founderSwitchedAt = now;
    sub.history.push({ at: now, from: sub.status, to: sub.status, reason: 'founder_price_ended', eventId: null });
    await this.#notify('founder_discount_ending', sub, { effectiveAt: sub.periodEnd, nextPrice: this.#nextCharge(sub), currency: sub.currency });
    return true;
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
   * Yasal onayı DENETLEMEZ: HTTP yolu yalnız startCheckout() üzerinden gelir.
   */
  async createCheckout({ userId, plan, interval, currency, seats = 1, founder = false, buyer = null }) {
    const { providerName, q, ref, discountId } = await this.#planCheckout({ userId, plan, interval, currency, seats, founder });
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

  /** Bu alım yapılabilir mi ve hangi fiyatla (dış çağrı ve kayıt yok) */
  async #planCheckout({ userId, plan, interval, currency, seats = 1, founder = false }) {
    if (!userId) throw new BillingError('E_USER', 'kullanıcı gerekli', { status: 401 });
    const providerName = providerForCurrency(this.table, currency);
    const q = quote(this.table, { plan, interval, currency, seats, founder });
    // iyzico aboneliğinde adet yok: koltuklu plan tek koltuk fiyatından çekilirdi
    if (!planSupportedByProvider(this.table, plan, providerName)) throw new BillingError('E_PLAN_PROVIDER', `${plan} planı ${currency} ile satılmıyor`, { status: 409 });
    // İstemcinin bayrağı yalnız istektir. Hak yoksa sessizce liste fiyatına geçilmez: kullanıcı beklemediği tutarı ödemesin
    if (q.founder && !(await this.founderEligible(userId))) throw new BillingError('E_FOUNDER_INELIGIBLE', 'kurucu indirimi hakkı yok', { status: 409 });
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
    return { providerName, q, ref, discountId };
  }

  /**
   * 1. adım: siparişi hazırla. Fiyatı, KDV'yi ve sipariş numarasını SUNUCU yazar; istemci bu alanlarla yasal metinleri gösterir
   * (src/ext/legal.js requireAcceptance('checkout', {order})). Dönüş: {order (metin alanları), expiresAt}
   */
  async createOrder({ userId, email = '', plan, interval, currency, seats = 1, founder = false, buyer = null }) {
    if (!userId) throw new BillingError('E_USER', 'kullanıcı gerekli', { status: 401 });
    const { providerName, q } = await this.#planCheckout({ userId, plan, interval, currency, seats, founder });
    this.#provider(providerName);
    const problem = await this.purchaseProblem?.({ userId, plan, seats: q.seats });
    if (problem) throw new BillingError(problem, 'satın alma koşulu sağlanmıyor', { status: 409 });
    const now = this.now();
    const no = newOrderNo(now);
    const fields = orderFieldsFor({ no, now, plan, interval, provider: providerName, quote: q, table: this.table, buyer: buyerFields(buyer, email) });
    await this.store.saveOrder({ no, userId, status: 'draft', createdAt: now, expiresAt: now + ORDER_TTL_MS, request: { plan, interval, currency, seats: q.seats, founder: q.founder }, amount: q.amount, fields, acceptance: null, checkout: null });
    return { order: fields, expiresAt: now + ORDER_TTL_MS };
  }

  /**
   * 2. adım: onay kanıtını doğrula ve ödeme sayfasını aç. Metin özetleri istemciden alınmaz, siparişin sunucudaki kaydından yeniden
   * hesaplanır; onay kaydı sağlayıcı çağrısından ÖNCE yazılır. Sipariş bir kez kullanılır (sağlayıcı kesin reddederse yeniden denenebilir).
   */
  async startCheckout({ userId, email = '', orderNo, proof, buyer = null }) {
    if (!this.legal) throw new BillingError('E_CONFIG', 'yasal onay doğrulayıcısı bağlı değil', { status: 503 });
    const order = typeof orderNo === 'string' ? await this.store.getOrder(orderNo) : null;
    if (!order || order.userId !== userId) throw new BillingError('E_NOT_FOUND', 'sipariş yok', { status: 404 });
    if (order.status !== 'draft') throw new BillingError('E_ORDER_USED', 'sipariş kullanılmış', { status: 409 });
    const stale = () => new BillingError('E_ORDER_STALE', 'sipariş güncel değil; yeniden hazırlayın', { status: 409 });
    if (this.now() >= order.expiresAt) throw stale();
    // ödeme kuruluşuna giden alıcı, sözleşmede görünen alıcıyla aynı olmalı
    if (JSON.stringify(buyerFields(buyer, email)) !== JSON.stringify(order.fields.alici)) throw stale();
    // aradaki fiyat, hak ya da abonelik değişikliği: onaylanan tutar çekilecek tutardır
    const { q } = await this.#planCheckout({ userId, ...order.request });
    if (q.amount !== order.amount) throw stale();
    const problem = await this.purchaseProblem?.({ userId, plan: order.request.plan, seats: q.seats });
    if (problem) throw new BillingError(problem, 'satın alma koşulu sağlanmıyor', { status: 409 });
    let acceptance;
    try { acceptance = this.legal.verify('checkout', proof, { order: order.fields }); } catch (err) {
      if (err?.name !== 'LegalError') throw err;
      await this.#audit('legal_rejected', { userId, orderNo, reason: err.code, ids: err.ids });
      throw new BillingError(err.code === 'legal_required' ? 'E_LEGAL_REQUIRED' : 'E_LEGAL_MISMATCH', err.message, { status: 409, detail: { ids: err.ids } });
    }
    if (!(await this.store.claimIdempotent(`order:${orderNo}`, { at: this.now() }))) throw new BillingError('E_ORDER_USED', 'sipariş kullanılmış', { status: 409 });
    await this.store.saveOrder({ ...order, status: 'accepted', acceptance });
    let out;
    try {
      out = await this.createCheckout({ userId, ...order.request, buyer: buyer?.email || !email ? buyer : { ...buyer, email } });
    } catch (err) {
      // para bu adımda çıkmaz (yalnız ödeme sayfası açılır): aynı sipariş yeniden denenebilir, onay kaydı durur
      await this.store.saveOrder({ ...order, status: 'draft', acceptance });
      await this.store.releaseIdempotent(`order:${orderNo}`);
      throw err;
    }
    await this.store.saveOrder({ ...order, status: 'accepted', acceptance, checkout: { provider: out.provider, ref: out.transactionId || out.token || null, at: this.now() } });
    // Kalıcı veri saklayıcıyla teslim (Mesafeli Sözleşmeler Yön. md. 6): e-posta kanalı metinleri orderDocuments() ile alır
    await this.store.appendOutbox({ id: randomId('msg_'), at: this.now(), kind: 'contract_documents', userId, subscriptionId: null, data: { orderNo } });
    return { ...out, orderNo };
  }

  /** Onaylanmış siparişin metinleri (doldurulmuş Türkçe asıllar) ve onay kaydı */
  async orderDocuments({ actor, orderNo }) {
    const o = await this.store.getOrder(orderNo);
    if (!o || (!actor?.isAdmin && o.userId !== actor?.userId) || !o.acceptance) throw new BillingError('E_NOT_FOUND', 'sipariş yok', { status: 404 });
    // metin sonradan değiştiyse onaylanan sürüm yeniden üretilemez: özet uyuşmazlığı açıkça bildirilir
    const docs = (this.legal?.filled('checkout', o.fields) || []).map((d) => ({ ...d, current: o.acceptance.docs.some((a) => a.id === d.id && a.version === d.version) }));
    return { orderNo, order: o.fields, acceptance: o.acceptance, documents: docs };
  }

  // ───────────────────────── hesap sunucusu ─────────────────────────

  /** Kullanıcının bütün aboneliklerinin yetki özeti (köprü: server/src/billing-bridge.js) */
  async entitlements(userId) {
    const now = this.now();
    return (await this.store.findSubscriptionsByUser(userId)).map((s) => entitlementFor(s, { now, policy: this.policy }));
  }

  async subscriberIds() { return [...new Set((await this.store.listSubscriptions()).map((s) => s.userId))]; }

  /**
   * Hesap silindi: süren aboneliklerin yenilenmesi durdurulur (dönem sonu iptali; sağlayıcıya ulaşılamazsa saatlik iş yineler) ve
   * onaylanmamış siparişler silinir. Kendiliğinden iade YAPILMAZ. Fatura, ödeme ve onaylı sipariş kayıtları yasal süre boyunca
   * kalır. Yinelenebilir.
   */
  async closeUser(userId) {
    let closed = 0;
    for (const s of await this.store.findSubscriptionsByUser(userId)) {
      if (s.status === 'canceled' || s.cancelAtPeriodEnd) continue;
      await this.cancel({ actor: { userId, isAdmin: true }, subscriptionId: s.id, when: 'period_end', refund: 'none', reason: 'account_deleted' });
      closed++;
    }
    for (const o of await this.store.listOrdersByUser(userId)) if (o.status === 'draft') await this.store.saveOrder({ ...o, expiresAt: 0 });
    await this.store.pruneOrders(this.now());
    return { ok: true, closed };
  }

  /** KVKK md. 11: kullanıcının ödeme birimindeki kayıtları */
  async exportUser(userId) {
    const subs = await this.store.findSubscriptionsByUser(userId);
    const payments = (await Promise.all(subs.map((s) => this.store.listPayments(s.id)))).flat();
    const refunds = (await Promise.all(payments.map((p) => this.store.listRefunds(p.id)))).flat();
    return {
      subscriptions: subs.map((s) => ({ id: s.id, plan: s.plan, interval: s.interval, currency: s.currency, seats: s.seats, status: s.status, provider: s.provider, period_end: s.periodEnd, created_at: s.createdAt, renewal: s.renewal ? { period_end: s.renewal.periodEnd, decision: s.renewal.decision, evidence: s.renewal.evidence } : null })),
      payments: payments.map((p) => ({ amount: p.amount, currency: p.currency, paid_at: p.paidAt, invoice: p.invoice?.number || null })),
      refunds: refunds.map((r) => ({ amount: r.amount, currency: r.currency, status: r.status, created_at: r.createdAt, document: r.invoice?.number || null })),
      orders: (await this.store.listOrdersByUser(userId)).map((o) => ({ no: o.no, status: o.status, created_at: o.createdAt, fields: o.fields, acceptance: o.acceptance })),
    };
  }

  /** iyzico ödeme formu geri çağrısı: token → abonelik referansı → yerel kayıt */
  async completeIyzicoCheckout(token) {
    const pending = await this.store.getIdempotent(`iyzico-token:${token}`);
    if (!pending) throw new BillingError('E_NOT_FOUND', 'bilinmeyen ödeme oturumu', { status: 404 });
    const p = this.#provider('iyzico');
    const result = await p.getCheckoutResult(token);
    if (!result?.referenceCode) throw new BillingError('E_PROVIDER', 'abonelik referansı yok', { status: 502 });
    await this.store.putIdempotent(`iyzico-sub:${result.referenceCode}`, pending);
    const sub = await this.#withLock(await this.#lockKeyFor('iyzico', result.referenceCode), () => this.#syncIyzico(result.referenceCode, { eventId: `checkout:${token}` }));
    if (sub) await this.store.putIdempotent(`iyzico-token:${token}`, { ...pending, doneAt: this.now() });
    return sub;
  }

  /**
   * Kullanıcı ödedi ama tarayıcı geri dönmedi (sekme kapandı, bağlantı koptu, o an iyzico'ya ulaşılamadı). Webhook aboneliğin
   * kime ait olduğunu taşımaz; bağ yalnız ödeme formunun belirtecindedir. Sonuçlanmamış formlar burada yeniden sorulur.
   */
  async #recoverIyzicoCheckouts(now, summary) {
    if (!this.providers.iyzico) return;
    for (const o of await this.store.listCheckouts('iyzico', now - LOST_CALLBACK_MS)) {
      const token = o.checkout.ref;
      const pending = await this.store.getIdempotent(`iyzico-token:${token}`);
      if (!pending || pending.doneAt || now - o.checkout.at < LOST_CALLBACK_WAIT_MS) continue;
      try {
        const sub = await this.completeIyzicoCheckout(token);
        if (!sub) continue;
        summary.checkoutsRecovered++;
        await this.#audit('checkout_recovered', { subscriptionId: sub.id, orderNo: o.no });
      } catch (err) {
        // ödenmemiş form olağandır; yalnız ulaşılamama dışındaki beklenmeyen hata kayda geçer
        if (!(err instanceof BillingError)) await this.#audit('checkout_recover_failed', { orderNo: o.no, error: err.message });
      }
    }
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
    if (!(await this.store.claimEvent(key, nowMs, EVENT_LEASE_MS))) {
      // Başka istek hâlâ işliyor: 200 dönülürse ve o istek düşerse olay kaybolurdu; sağlayıcı yeniden denesin
      if ((await this.store.getEvent(key))?.state === 'processing') throw new BillingError('E_RETRY', 'olay işleniyor; sağlayıcı yeniden denesin', { status: 503 });
      await this.#audit('webhook_duplicate', { provider, key });
      return { status: 200, body: { ok: true, duplicate: true } };
    }
    try {
      const results = [];
      for (const e of events) {
        const lock = await this.#eventLockKey(e);
        results.push(lock ? await this.#withLock(lock, () => this.#applyEvent(e), { onBusy: 'retry' }) : await this.#applyEvent(e));
      }
      await this.store.completeEvent(key, results);
      await this.#audit('webhook_processed', { provider, key, types: events.map((e) => e.type) });
      return { status: 200, body: { ok: true, results } };
    } catch (err) {
      await this.store.releaseEvent(key);
      await this.#audit('webhook_failed', { provider, key, error: err.code || err.message });
      throw err;
    }
  }

  async #lockKeyFor(provider, providerSubscriptionId) {
    const sub = await this.store.findSubscriptionByProviderId(provider, providerSubscriptionId);
    return sub ? lockKeyOf(sub) : `sub:${provider}:${providerSubscriptionId}`;
  }

  async #eventLockKey(e) {
    if (e.type === 'ignored') return null;
    const psid = e.providerSubscriptionId || e.snapshot?.providerSubscriptionId;
    if (psid) return this.#lockKeyFor(e.provider, psid);
    const pay = e.providerPaymentId ? await this.store.findPaymentByProviderId(e.provider, e.providerPaymentId) : null;
    const sub = pay ? await this.store.getSubscription(pay.subscriptionId) : null;
    return sub ? lockKeyOf(sub) : null;
  }

  async #applyEvent(e) {
    switch (e.type) {
      case 'ignored': return { type: e.type, reason: e.reason };
      case 'subscription.sync':
        if (e.provider === 'paddle') {
          const live = await this.#readPaddle(e.snapshot.providerSubscriptionId), snap = live || e.snapshot;
          if (!snap.userId) snap.userId = e.snapshot.userId;
          const before = await this.store.findSubscriptionByProviderId('paddle', snap.providerSubscriptionId);
          // API'den okunmayan gecikmiş "past_due": sonradan içinde bulunulan dönem ödenmiş; eski durum ve dönem uygulanmaz, müşteri uyarılmaz
          if (!live && before?.status === 'active' && snap.status === 'past_due' && snap.providerStatus !== 'paused' && e.occurredAt != null && e.occurredAt < (before.lastPaidAt ?? 0) && before.periodEnd > this.now()) {
            await this.#audit('past_due_stale', { subscriptionId: before.id, eventId: e.eventId });
            return { type: e.type, subscriptionId: before.id, status: before.status, ignored: 'stale' };
          }
          const sub = await this.#upsertFromSnapshot('paddle', snap, e);
          // "past_due" olayı ödeme hatasından önce gelebilir: müşteri yine uyarılır (sonraki payment.failed ikinci kez uyarmaz)
          if (before && before.status !== 'past_due' && sub.status === 'past_due' && snap.providerStatus !== 'paused') await this.#notify('payment_failed', sub, { graceDays: this.policy.pastDueGraceDays });
          return { type: e.type, subscriptionId: sub?.id || null, status: sub?.status || null };
        } else {
          const sub = await this.#syncIyzico(e.providerSubscriptionId, e);
          return { type: e.type, subscriptionId: sub?.id || null, status: sub?.status || null };
        }
      case 'payment.succeeded': return this.#onPaymentSucceeded(e);
      case 'payment.failed': return this.#onPaymentFailed(e);
      case 'refund.updated': return this.#onRefundUpdated(e);
      case 'chargeback': return this.#onChargeback(e);
      default: return { type: 'ignored', reason: e.type };
    }
  }

  /** Paddle aboneliğinin API'deki şimdiki hâli; yeniden okuma kapalıysa null */
  async #readPaddle(id) {
    if (!this.policy.resyncFromApi || !this.providers.paddle) return null;
    return paddleSubscriptionSnapshot(await this.providers.paddle.getSubscription(id), this.config.planRefs.paddle);
  }

  /**
   * iyzico aboneliğini API'den okur ve yerel kayda uygular. Durum, ödemeler ve SIRA yalnız bu okumadan gelir: webhook
   * gövdesindeki iyziEventTime imzalı değildir, bu yüzden sıralamada okuma anı kullanılır.
   */
  async #syncIyzico(referenceCode, e) {
    const readAt = this.now();
    const d = await this.#provider('iyzico').getSubscription(referenceCode);
    const snap = iyzicoSubscriptionSnapshot(d, { nowMs: readAt, planRefs: this.config.planRefs.iyzico });
    const existing = await this.store.findSubscriptionByProviderId('iyzico', referenceCode);
    let sub;
    if (existing && existing.providerSubscriptionId !== referenceCode) {
      // Plan geçişinde yerini yeni referansa bırakmış kayıt: durumu (UPGRADED) uygulanmaz, ödemeleri yine işlenir
      await this.#audit('superseded_reference', { subscriptionId: existing.id, eventId: e.eventId });
      sub = existing;
    } else {
      if (existing && snap.providerStatus === 'UPGRADED') {
        // Yeni referansı bilinmeyen plan geçişi (yanıt kaybolmuş olabilir): erişim kesilmez, elle bakılır
        snap.status = null;
        await this.#audit('upgraded_unlinked', { subscriptionId: existing.id, eventId: e.eventId });
      }
      // Gecikmiş abonelik ancak süren dönemin siparişi başarılıysa düzelir (ACTIVE + bekleyen sipariş yetmez)
      if (existing?.status === 'past_due' && snap.status === 'active' && !snap.currentPaid) snap.status = null;
      const pending = await this.store.getIdempotent(`iyzico-sub:${referenceCode}`);
      if (pending) { snap.userId = pending.userId; snap.plan ||= pending.plan; snap.interval ||= pending.interval; snap.founder ||= !!pending.founder; }
      sub = await this.#upsertFromSnapshot('iyzico', snap, { ...e, occurredAt: readAt });
      if (sub?.status === 'past_due' && existing?.status !== 'past_due') await this.#notify('payment_failed', sub, { graceDays: this.policy.pastDueGraceDays });
    }
    if (!sub) return null;
    // Başarılı siparişlerden kaydedilmemiş olanları ödeme olarak işle (webhook kaçırıldıysa da yakalanır)
    for (const o of snap.orders || []) {
      if (o.status !== 'SUCCESS') continue;
      await this.#recordPayment(sub, {
        provider: 'iyzico', providerPaymentId: o.paymentId || o.referenceCode, orderReferenceCode: o.referenceCode,
        amount: decimalToMinor(o.price), currency: o.currency || 'TRY', periodStart: o.startPeriod, periodEnd: o.endPeriod, eventId: e.eventId,
      });
    }
    return this.store.getSubscription(sub.id);
  }

  async #upsertFromSnapshot(provider, snap, e) {
    const at = this.now();
    let sub = await this.store.findSubscriptionByProviderId(provider, snap.providerSubscriptionId);
    const isNew = !sub;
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
      await this.#warnDuplicate(sub, snap);
    }
    // İlk ödemesi görülmemiş yeni abonelik yetki vermez. Bir kez ödenen kayıt bir daha bu duruma dönmez.
    const awaiting = snap.awaitingPayment ?? snap.status == null;
    if (!awaiting) sub.pendingPayment = false;
    else if (isNew) sub.pendingPayment = true;
    // Dönem sonu iptali istenmiş abonelik sağlayıcıda erken "canceled" görünebilir (iyzico iptali anında etkilidir):
    // ödenmiş dönem bitene kadar yerel durum korunur.
    let s = snap;
    if (snap.status === 'canceled' && sub.cancelAtPeriodEnd && !sub.pendingPayment && at < (sub.periodEnd ?? snap.periodEnd ?? 0)) s = { ...snap, status: null };
    // Deneme sağlayıcıya bağlandıysa ve sağlayıcı ödeme bekliyorsa (PENDING → null) deneme olarak kalır
    const r = applySnapshot(sub, s, { at, eventId: e.eventId, occurredAt: e.occurredAt ?? null });
    if (!r.applied) await this.#audit('snapshot_skipped', { subscriptionId: sub.id, reason: r.reason, eventId: e.eventId });
    await this.#save(sub);
    return sub;
  }

  /** İki ödeme sayfası açılıp ikisi de ödenmiş: ikisi de tahsil edilir. Kendiliğinden iptal ya da iade yapılmaz; kullanıcı ve yönetici uyarılır */
  async #warnDuplicate(sub, snap) {
    if (snap.status === 'canceled') return;
    const other = (await this.store.findSubscriptionsByUser(sub.userId)).find((s) => s.id !== sub.id && s.provider !== 'none' && s.status !== 'canceled' && !s.cancelAtPeriodEnd);
    if (!other) return;
    await this.#audit('duplicate_subscription', { subscriptionId: sub.id, otherId: other.id });
    await this.#notify('duplicate_subscription', sub, { otherPlan: other.plan, otherInterval: other.interval });
  }

  async #recordPayment(sub, p) {
    const existing = await this.store.findPaymentByProviderId(p.provider, p.providerPaymentId);
    if (existing) return { payment: existing, created: false };
    const at = this.now();
    const payment = {
      id: randomId('pay_'), subscriptionId: sub.id, userId: sub.userId, provider: p.provider,
      providerPaymentId: p.providerPaymentId, providerItemId: p.providerItemId || null, orderReferenceCode: p.orderReferenceCode || null,
      amount: p.amount, currency: p.currency, periodStart: p.periodStart ?? null, periodEnd: p.periodEnd ?? null,
      paidAt: at, eventId: p.eventId || null,
      // Belge açıklaması geç düzenlense de satış anındaki planı göstersin
      plan: sub.plan, interval: sub.interval, seats: sub.seats,
      invoice: p.provider === 'iyzico' ? { status: 'pending', attempts: 0 } : null,
    };
    // Ödeme belgeden ÖNCE yazılır: süreç arada ölürse belge aynı ödeme kimliğiyle (aynı draftId) yeniden denenir
    await this.store.savePayment(payment);
    // İptal istendi ama sağlayıcı kabul etmedi (Paddle yenilemeden önceki 30 dakikada kilitlidir) ve yeni dönem çekildi: müşteriye
    // "yeniden ücret alınmaz" denmişti. Ödenen dönemin erişimi kalır; iade yönetici kararıdır. (Biten Paddle aboneliği: #onPaymentSucceeded)
    const asked = sub.providerCancelPending ? sub.cancelRequestedAt ?? sub.canceledAt : null;
    if (asked != null && payment.periodStart >= asked && !(p.provider === 'paddle' && sub.status === 'canceled')) await this.#audit('payment_after_cancel', { subscriptionId: sub.id, paymentId: payment.id, amount: payment.amount });
    await this.#issueInvoice(payment, sub);
    await this.#notify('payment_receipt', sub, { paymentId: payment.id, amount: payment.amount, currency: payment.currency, invoice: payment.invoice ? { status: payment.invoice.status, number: payment.invoice.number || null } : null });
    return { payment, created: true };
  }

  /** Ödemenin satış belgesini düzenler ya da neden beklediğini yazar. Aynı ödeme için draftId sabittir. */
  async #issueInvoice(payment, sub) {
    const prev = payment.invoice;
    const meta = { attempts: (prev?.attempts || 0) + 1, lastAttemptAt: this.now(), ...(prev?.warnedAt ? { warnedAt: prev.warnedAt } : {}) };
    if (!this.invoice) {
      if (payment.provider !== 'iyzico') return;
      payment.invoice = { status: 'pending_provider', ...meta };
    } else {
      try {
        const buyer = payment.provider === 'iyzico' && this.billingProfile ? await this.billingProfile(payment.userId) : null;
        const planInfo = { plan: payment.plan ?? sub.plan, interval: payment.interval ?? sub.interval, seats: payment.seats ?? sub.seats };
        const r = await issueInvoiceForPayment({ provider: this.invoice, payment, sub: planInfo, buyer, vatRate: this.table.vat?.TRY?.rate ?? 0.2 });
        payment.invoice = { ...r, ...meta };
      } catch (err) {
        payment.invoice = { status: 'failed', error: err.code || 'E_INVOICE', ...meta };
        await this.#audit('invoice_failed', { paymentId: payment.id, error: err.code || err.message });
      }
    }
    await this.store.savePayment(payment);
  }

  /** Düzenlenememiş satış ve iade belgelerini yeniden dener; yasal süre yaklaşırken bir kez uyarır. */
  async #retryInvoices(now, summary) {
    for (const p0 of await this.store.listPaymentsByInvoiceStatus(INVOICE_PENDING)) {
      const sub = await this.store.getSubscription(p0.subscriptionId);
      if (sub) await this.#withLock(lockKeyOf(sub), () => this.#retryPaymentInvoice(p0.id, sub, now, summary), { onBusy: 'skip' });
    }
    // Özgün belgeler yukarıda düzenlendi; bekleyen iade belgeleri aynı turda çıkabilir
    for (const r0 of await this.store.listRefundsByInvoiceStatus(REFUND_DOC_PENDING)) {
      const sub = await this.store.getSubscription(r0.subscriptionId);
      if (!sub) continue;
      await this.#withLock(lockKeyOf(sub), async () => {
        const r = await this.store.getRefund(r0.id);
        if (r.status !== 'completed' || !REFUND_DOC_PENDING.includes(r.invoice?.status)) return;
        await this.#issueRefundDocument(r);
        await this.store.saveRefund(r);
        if (r.invoice.status === 'issued') summary.refundDocsIssued++;
      }, { onBusy: 'skip' });
    }
  }

  async #retryPaymentInvoice(paymentId, sub, now, summary) {
    const pay = await this.store.getPayment(paymentId);
    if (!INVOICE_PENDING.includes(pay.invoice?.status)) return;
    await this.#issueInvoice(pay, sub);
    if (pay.invoice.status === 'issued') {
      summary.invoicesIssued++;
      await this.#notify('invoice_issued', sub, { paymentId: pay.id, number: pay.invoice.number, kind: pay.invoice.kind });
      return;
    }
    const deadline = pay.paidAt + this.policy.invoiceDeadlineDays * DAY_MS;
    if (pay.invoice.warnedAt || !INVOICE_PENDING.includes(pay.invoice.status) || now < deadline - this.policy.invoiceWarnDays * DAY_MS) return;
    pay.invoice.warnedAt = now;
    await this.store.savePayment(pay);
    await this.#audit('invoice_deadline_near', { paymentId: pay.id, status: pay.invoice.status, deadline });
    if (pay.invoice.status === 'pending_profile') await this.#notify('billing_profile_required', sub, { paymentId: pay.id, deadline });
    summary.invoiceWarnings++;
  }

  async #onPaymentSucceeded(e) {
    if (e.provider === 'iyzico') {
      // Olay yalnız tetikleyicidir: etkinleşme kararı #syncIyzico'nun API'den okuduğu duruma aittir
      const s = await this.#syncIyzico(e.providerSubscriptionId, e);
      return s ? { type: e.type, subscriptionId: s.id, status: s.status } : { type: e.type, ignored: 'orphan' };
    }
    let sub = await this.store.findSubscriptionByProviderId(e.provider, e.providerSubscriptionId);
    if (!sub && this.providers.paddle) {
      const snap = paddleSubscriptionSnapshot(await this.providers.paddle.getSubscription(e.providerSubscriptionId), this.config.planRefs.paddle);
      sub = await this.#upsertFromSnapshot('paddle', snap, e);
    }
    if (!sub) throw new BillingError('E_RETRY', 'abonelik henüz bilinmiyor; sağlayıcı yeniden denesin', { status: 503 });
    const { payment, created } = await this.#recordPayment(sub, e);
    sub = await this.store.getSubscription(sub.id);
    if (e.occurredAt != null) sub.lastPaidAt = Math.max(sub.lastPaidAt ?? 0, e.occurredAt);
    if (sub.status === 'canceled') {
      // Yerelde bitmiş abonelikten para çekilmiş: sağlayıcıdaki iptal işlememiş. Yeniden iptal edilir; iade yönetici kararıdır
      if (created && (e.occurredAt ?? this.now()) > (sub.canceledAt ?? 0)) {
        await this.#audit('payment_after_cancel', { subscriptionId: sub.id, paymentId: payment.id, amount: payment.amount });
        await this.#providerCancel(sub, 'now');
      }
      await this.#save(sub);
      return { type: e.type, subscriptionId: sub.id, paymentId: payment.id, created };
    }
    sub.pendingPayment = false;
    if (e.periodEnd != null && (sub.periodEnd == null || e.periodEnd > sub.periodEnd)) {
      sub.renewal = sub.periodEnd != null && e.periodEnd > sub.periodEnd ? null : sub.renewal;
      sub.periodStart = e.periodStart ?? sub.periodStart;
      sub.periodEnd = e.periodEnd;
    }
    // Geciken eski ödeme bildirimi sonraki başarısızlığı silmez; içinde bulunulan dönemi karşılayan ödeme her durumda düzeltir
    const now = this.now();
    const covers = e.periodEnd != null && e.periodEnd > now && (e.periodStart ?? 0) <= now;
    const stale = e.occurredAt != null && sub.lastFailedAt != null && e.occurredAt < sub.lastFailedAt && !covers;
    if (sub.status === 'trialing' || (sub.status === 'past_due' && !stale)) transition(sub, 'active', { at: now, reason: 'payment_succeeded', eventId: e.eventId });
    await this.#save(sub);
    return { type: e.type, subscriptionId: sub.id, paymentId: payment.id, created };
  }

  async #onPaymentFailed(e) {
    if (e.provider === 'iyzico') {
      const s = await this.#syncIyzico(e.providerSubscriptionId, e);
      if (!s) return { type: e.type, ignored: 'orphan' };
      // API ödemeyi başarısız göstermiyorsa gövdeye güvenilmez; yalnız denetime yazılır
      if (s.status !== 'past_due') await this.#audit('payment_failed_unconfirmed', { subscriptionId: s.id, status: s.status, eventId: e.eventId });
      return { type: e.type, subscriptionId: s.id, status: s.status };
    }
    const sub = await this.store.findSubscriptionByProviderId(e.provider, e.providerSubscriptionId);
    if (!sub) return { type: e.type, ignored: 'orphan' };
    // Sırasız gelen bildirim: bu başarısızlıktan SONRA ödeme alınmış ya da sağlayıcı aboneliği etkin göstermiş
    const known = Math.max(sub.lastPaidAt ?? 0, sub.status === 'active' ? sub.lastEventAt ?? 0 : 0);
    if (e.occurredAt != null && e.occurredAt < known) {
      await this.#audit('payment_failed_stale', { subscriptionId: sub.id, eventId: e.eventId });
      return { type: e.type, subscriptionId: sub.id, status: sub.status, ignored: 'stale' };
    }
    // Her başarısız işlem yenileme değildir (kart değiştirme, ek ücret): sağlayıcı aboneliği etkin gösteriyorsa gecikme sayılmaz.
    // Yenileme gerçekten başarısızsa Paddle ayrıca subscription.past_due gönderir.
    const live = sub.status === 'active' ? await this.#readPaddle(e.providerSubscriptionId) : null;
    if (live?.status === 'active') {
      await this.#audit('payment_failed_unconfirmed', { subscriptionId: sub.id, status: sub.status, eventId: e.eventId });
      return { type: e.type, subscriptionId: sub.id, status: sub.status, ignored: 'unconfirmed' };
    }
    const later = e.occurredAt != null && e.occurredAt > (sub.lastFailedAt ?? 0);
    if (later) sub.lastFailedAt = e.occurredAt;
    if (canTransition(sub.status, 'past_due') && sub.status !== 'past_due') {
      transition(sub, 'past_due', { at: this.now(), reason: 'payment_failed', eventId: e.eventId });
      await this.#save(sub);
      await this.#notify('payment_failed', sub, { graceDays: this.policy.pastDueGraceDays });
    } else if (later) await this.#save(sub);
    return { type: e.type, subscriptionId: sub.id, status: sub.status };
  }

  /** İade / ters ibraz, ait olduğu ödemenin bildiriminden önce geldi: atlanırsa kaybolur (çift iade, bitmeyen erişim); sağlayıcı yeniden denesin */
  async #awaitPayment(e) {
    if (e.provider !== 'paddle' || !e.providerSubscriptionId || !e.providerPaymentId || (await this.store.findPaymentByProviderId('paddle', e.providerPaymentId))) return;
    throw new BillingError('E_RETRY', 'ödeme henüz bilinmiyor; sağlayıcı yeniden denesin', { status: 503 });
  }

  async #onRefundUpdated(e) {
    let r = e.providerRefundId ? await this.store.findRefundByProviderId(e.provider, e.providerRefundId) : null;
    if (!r && e.provider === 'iyzico' && e.providerPaymentId) {
      const pay = await this.store.findPaymentByProviderId('iyzico', e.providerPaymentId);
      if (pay) r = (await this.store.listRefunds(pay.id)).find((x) => x.status === 'pending') || null;
    }
    if (!r && e.provider === 'paddle' && e.providerPaymentId && e.providerRefundId) {
      // Yanıtı kaybolmuş iade: aynı işlemde aynı tutarlı, sonucu bilinmeyen tek kayıt bu olayla eşleşir
      const pay = await this.store.findPaymentByProviderId('paddle', e.providerPaymentId);
      const cand = pay ? (await this.store.listRefunds(pay.id)).filter((x) => !x.providerRefundId && ['unknown', 'processing'].includes(x.status) && x.amount === e.amount) : [];
      if (cand.length === 1) {
        r = cand[0];
        r.providerRefundId = e.providerRefundId;
        await this.store.putIdempotent(r.idemKey, refundView({ ...r, status: e.status }));
      }
    }
    if (!r && e.provider === 'paddle' && e.providerRefundId && e.amount > 0) {
      // Sağlayıcının panelinden yapılmış iade: kaydedilir ki sonraki iade hesabı ödenen tutarı aşmasın
      const pay = e.providerPaymentId ? await this.store.findPaymentByProviderId('paddle', e.providerPaymentId) : null;
      if (pay) {
        r = await this.store.saveRefund({
          id: randomId('ref_'), subscriptionId: pay.subscriptionId, paymentId: pay.id, provider: 'paddle', providerRefundId: e.providerRefundId, amount: e.amount, currency: e.currency || pay.currency,
          status: e.status, reason: 'provider_panel', rule: 'provider_panel', idemKey: `refund:panel:${e.providerRefundId}`, createdAt: this.now(), updatedAt: this.now(), invoice: null,
        });
        await this.#audit('refund_external', { subscriptionId: pay.subscriptionId, refundId: r.id, amount: r.amount, status: r.status });
        return { type: e.type, refundId: r.id, status: r.status };
      }
    }
    if (!r) await this.#awaitPayment(e);
    if (!r) return { type: e.type, ignored: 'unknown_refund' };
    if (r.status === e.status || (e.status === 'pending' && REFUND_FINAL.includes(r.status))) return { type: e.type, refundId: r.id, status: r.status };
    r.status = e.status;
    r.updatedAt = this.now();
    await this.store.saveRefund(r);
    if (r.idemKey) await this.store.putIdempotent(r.idemKey, refundView(r)); // aynı anahtarla yineleyen yönetici güncel sonucu görür
    if (r.status === 'completed') { await this.#issueRefundDocument(r); await this.store.saveRefund(r); }
    // müşteriye "işleme alındı" denmişti ama para dönmedi: yönetici görmeli
    if (r.status === 'rejected') await this.#audit('refund_rejected', { subscriptionId: r.subscriptionId, refundId: r.id, amount: r.amount });
    return { type: e.type, refundId: r.id, status: r.status };
  }

  /** Ters ibraz iade kaydına yazılır (aynı para ikinci kez iade edilmesin). Reddedilmiş kayıt geciken bildirimle açılmaz. Dönüş: son durum */
  async #recordChargeback(pay, e) {
    if (!e.providerRefundId) return e.status;
    const r = await this.store.findRefundByProviderId(e.provider, e.providerRefundId);
    if (r && (r.status === e.status || r.status === 'rejected')) return r.status;
    const at = this.now();
    await this.store.saveRefund(r ? { ...r, status: e.status, updatedAt: at } : {
      id: randomId('ref_'), subscriptionId: pay.subscriptionId, paymentId: pay.id, provider: e.provider, providerRefundId: e.providerRefundId, amount: e.amount, currency: e.currency || pay.currency,
      status: e.status, reason: 'chargeback', rule: 'chargeback', idemKey: `refund:chargeback:${e.providerRefundId}`, createdAt: at, updatedAt: at, invoice: null,
    });
    return e.status;
  }

  /** Kart sahibinin bankası parayı geri aldı: o ödemenin dönemi sürüyorsa erişim biter ve sağlayıcıda yenileme durur */
  async #onChargeback(e) {
    const pay = e.providerPaymentId ? await this.store.findPaymentByProviderId(e.provider, e.providerPaymentId) : null;
    const sub = pay ? await this.store.getSubscription(pay.subscriptionId) : null;
    if (!sub) await this.#awaitPayment(e);
    if (!sub) return { type: e.type, ignored: 'orphan' };
    const status = await this.#recordChargeback(pay, e);
    await this.#audit(status === 'rejected' ? 'chargeback_rejected' : 'chargeback', { subscriptionId: sub.id, paymentId: pay.id, amount: e.amount, eventId: e.eventId });
    // itiraz reddedildi: abonelik sürer. Daha önce bittiyse kendiliğinden açılmaz (sağlayıcıda da iptal edildi); yönetici denetimde görür
    if (status === 'rejected') return { type: e.type, subscriptionId: sub.id, status: sub.status };
    if (sub.status === 'canceled' || (pay.periodEnd != null && pay.periodEnd <= this.now())) return { type: e.type, subscriptionId: sub.id, status: sub.status };
    await this.#providerCancel(sub, 'now');
    transition(sub, 'canceled', { at: this.now(), reason: 'chargeback', eventId: e.eventId });
    await this.#save(sub);
    await this.#notify('subscription_ended_chargeback', sub);
    return { type: e.type, subscriptionId: sub.id, status: sub.status };
  }

  async #issueRefundDocument(refund) {
    if (refund.provider !== 'iyzico' || refund.invoice?.status === 'issued') return;
    if (!this.invoice) { refund.invoice = { status: 'pending_provider' }; return; }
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
      // Önceki denemenin yanıtı kaybolmuş ya da sağlayıcı aboneliği kendisi bitirmiş olabilir: zaten iptalse iş bitmiştir
      if (err.code !== 'E_PROVIDER_UNREACHABLE' && (await this.#canceledAtProvider(sub, mode))) { sub.providerCancelPending = null; return 'done'; }
      sub.providerCancelPending = mode;
      await this.#audit('provider_cancel_failed', { subscriptionId: sub.id, error: err.code || err.message });
      return 'pending';
    }
  }

  async #canceledAtProvider(sub, mode) {
    try {
      const d = await this.#provider(sub.provider).getSubscription(sub.providerSubscriptionId);
      const s = sub.provider === 'paddle' ? paddleSubscriptionSnapshot(d, this.config.planRefs.paddle) : iyzicoSubscriptionSnapshot(d, { nowMs: this.now(), planRefs: this.config.planRefs.iyzico });
      return s.status === 'canceled' || (mode === 'period_end' && s.cancelAt != null);
    } catch { return false; }
  }

  /**
   * Tek adımlı iptal. Kullanıcıyı elde tutma adımı yok (md. 23).
   * @param {{ actor:{userId:string,isAdmin?:boolean}, subscriptionId:string, when?:'period_end'|'now', refund?:'auto'|'none', reason?:string }} a
   */
  async cancel({ actor, subscriptionId, when = 'period_end', refund = 'auto', reason = 'user_canceled' }) {
    if (when !== 'period_end' && when !== 'now') throw new BillingError('E_CANCEL', 'when period_end ya da now olmalı');
    const key = lockKeyOf(await this.#ownedSub(subscriptionId, actor));
    return this.#withLock(key, () => this.#cancelLocked({ actor, subscriptionId, when, refund, reason }));
  }

  async #cancelLocked({ actor, subscriptionId, when, refund, reason }) {
    const sub = await this.#ownedSub(subscriptionId, actor); // kilit altında yeniden okunur: ikinci istek iptali görür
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
        refundResult = await this.#refundLocked({ actor: { ...actor, isAdmin: true }, subscriptionId: sub.id, mode: 'policy', reason: 'cancel_prorata', idempotencyKey: `cancel-refund:${sub.id}` });
      } catch (err) {
        refundResult = { status: err.code === 'E_REFUND_UNKNOWN' ? 'unknown' : 'failed', error: err.code || err.message };
        await this.#audit('cancel_refund_failed', { subscriptionId: sub.id, error: err.code || err.message });
      }
    }
    // Kalıcı veri saklayıcıyla teyit (e-posta) — hesap sunucusu outbox'tan gönderir
    await this.#notify('cancel_confirmation', sub, { when, effectiveAt: when === 'now' ? at : sub.periodEnd, refund: refundResult ? { amount: refundResult.amount ?? 0, status: refundResult.status } : null });
    await this.#audit('canceled', { subscriptionId: sub.id, when, actor: actor?.isAdmin ? 'admin' : 'user', providerSync });
    return { subscription: await this.store.getSubscription(sub.id), providerSync, refund: refundResult };
  }

  /** Sağlayıcıdaki dönem sonu iptalini kaldırır ve yerel kaydı temizler (yalnız Paddle; iyzico'da iptal geri alınamaz) */
  async #undoScheduledCancel(sub) {
    if (sub.provider !== 'paddle') throw new BillingError('E_RESUME_UNSUPPORTED', 'bu sağlayıcıda iptal geri alınamaz; yeniden abone olun', { status: 409 });
    await this.#provider('paddle').removeScheduledChange(sub.providerSubscriptionId);
    sub.cancelAtPeriodEnd = false;
    sub.cancelRequestedAt = null;
    sub.cancelReason = null;
    sub.providerCancelPending = null;
    sub.history.push({ at: this.now(), from: sub.status, to: sub.status, reason: 'cancel_undone', eventId: null });
  }

  /**
   * Dönem sonu iptalinden vazgeçme (yalnız Paddle; iyzico'da iptal geri alınamaz, yeniden abone olunur).
   * Yıllık planda onay penceresi açıksa vazgeçmek yenilemeyi kabul etmektir: gösterilen metnin sürümü istenir ve açık onay
   * kanıta yazılır (md. 13). Son günden sonra vazgeçilemez.
   */
  async resume({ actor, subscriptionId, textVersion, channel = 'account_resume' }) {
    const key = lockKeyOf(await this.#ownedSub(subscriptionId, actor));
    return this.#withLock(key, async () => {
      const sub = await this.#ownedSub(subscriptionId, actor);
      if (!sub.cancelAtPeriodEnd || sub.status === 'canceled') throw new BillingError('E_RESUME', 'geri alınacak iptal yok', { status: 409 });
      if (sub.provider !== 'paddle') throw new BillingError('E_RESUME_UNSUPPORTED', 'bu sağlayıcıda iptal geri alınamaz; yeniden abone olun', { status: 409 });
      const now = this.now();
      let granted = null;
      const window = sub.interval === 'yearly' && sub.periodEnd != null ? renewalSchedule(sub, this.policy) : null;
      if (window && now >= window.requestAt) {
        if (now < window.deadline && !textVersion) throw new BillingError('E_CONSENT_REQUIRED', 'yenileme onayı gerekli', { status: 409 });
        granted = recordRenewalDecision(sub, { decision: 'grant', now, policy: this.policy, channel, textVersion, renewalPrice: this.#nextCharge(sub) });
      }
      await this.#undoScheduledCancel(sub);
      await this.#save(sub);
      if (granted) {
        await this.#notify('renewal_consent_granted', sub, { periodEnd: sub.periodEnd, renewalPrice: granted.renewalPrice, textVersion: granted.textVersion });
        await this.#audit('renewal_decision', { subscriptionId: sub.id, decision: granted.decision });
      }
      return sub;
    });
  }

  // ───────────────────────── yenileme onayı (md. 13) ─────────────────────────

  /** Hesap sayfası için: onay penceresi, sonraki tahsilat tutarı ve metin sürümü. Yıllık olmayan ya da bitmiş abonelikte null */
  renewalInfo(sub) {
    if (sub.interval !== 'yearly' || sub.periodEnd == null || sub.status === 'canceled' || sub.provider === 'none') return null;
    const now = this.now(), w = renewalSchedule(sub, this.policy), cur = sub.renewal?.periodEnd === sub.periodEnd ? sub.renewal : null;
    const closed = now >= w.deadline || cur?.decision === 'expired';
    return { open: now >= w.requestAt && !closed, closed, deadline: w.deadline, periodEnd: sub.periodEnd, price: cur?.renewalPrice ?? this.#nextCharge(sub), textVersion: cur?.textVersion ?? this.policy.consentTextVersion, decision: cur?.decision ?? null };
  }

  /** Yıllık yenileme kararı. Ret dönem sonu iptalini ister; sonradan (son günden önce) verilen onay o iptali geri alır. */
  async renewalDecision({ actor, subscriptionId, decision, textVersion, channel = 'account' }) {
    const key = lockKeyOf(await this.#ownedSub(subscriptionId, actor));
    return this.#withLock(key, () => this.#renewalDecisionLocked({ actor, subscriptionId, decision, textVersion, channel }));
  }

  async #renewalDecisionLocked({ actor, subscriptionId, decision, textVersion, channel }) {
    const sub = await this.#ownedSub(subscriptionId, actor);
    const now = this.now();
    if (!sub.cancelAtPeriodEnd && sub.renewal?.periodEnd === sub.periodEnd && sub.renewal?.decision === 'granted' && decision === 'grant') return { subscription: sub, renewal: sub.renewal, unchanged: true };
    const r = recordRenewalDecision(sub, { decision, now, policy: this.policy, channel, textVersion, renewalPrice: this.#nextCharge(sub) });
    let providerSync = null;
    if (r.decision === 'granted' && sub.cancelAtPeriodEnd) {
      // Onay kaydı ile gerçek yenileme aynı olsun: iptal geri alınamıyorsa (iyzico) hata döner ve onay KAYDEDİLMEZ
      await this.#undoScheduledCancel(sub);
      providerSync = 'done';
    } else if (r.decision === 'declined' && !sub.cancelAtPeriodEnd) {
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
    const key = lockKeyOf(await this.#ownedSub(subscriptionId, actor));
    return this.#withLock(key, () => this.#refundLocked({ actor, subscriptionId, paymentId, mode, amount, reason, idempotencyKey }));
  }

  /**
   * Para çıkaran çağrıdan ÖNCE hem Idempotency-Key atomik olarak ayrılır hem iade satırı ('processing') yazılır: aynı
   * anahtarlı ikinci istek sağlayıcıya gitmez, başka anahtarlı istek de tutarı düşülmüş görür. Sağlayıcı kesin reddederse
   * anahtar bırakılır. Sonuç belirsizse (zaman aşımı, 5xx) para çıkmış olabilir: anahtar bırakılmaz, kayıt 'unknown' olur
   * ve yönetici sağlayıcı panelinden bakıp resolveRefund ile kapatır.
   */
  async #refundLocked({ actor, subscriptionId, paymentId = null, mode = 'policy', amount = null, reason, idempotencyKey }) {
    const idemKey = `refund:${idempotencyKey}`;
    const prior = await this.store.getIdempotent(idemKey);
    if (prior?.state === 'unknown') throw new BillingError('E_REFUND_UNKNOWN', 'önceki denemenin sonucu belirsiz', { status: 409, detail: { refundId: prior.refundId } });
    if (prior?.state) throw new BillingError('E_IN_PROGRESS', 'bu iade işleniyor', { status: 409, detail: { refundId: prior.refundId } });
    if (prior) return { ...prior, replayed: true };
    const sub = await this.#ownedSub(subscriptionId, actor);
    const payments = await this.store.listPayments(sub.id);
    const pay = paymentId ? payments.find((p) => p.id === paymentId) : latestPeriod(payments);
    if (!pay) throw new BillingError('E_REFUND', 'iade edilecek ödeme yok', { status: 409 });
    const prev = (await this.store.listRefunds(pay.id)).filter((r) => !REFUND_VOID.includes(r.status)).reduce((a, r) => a + r.amount, 0);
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
    const refund = {
      id: randomId('ref_'), subscriptionId: sub.id, paymentId: pay.id, provider: pay.provider, providerRefundId: null,
      amount: amt, currency: pay.currency, status: 'processing', reason, rule, idemKey, createdAt: this.now(), updatedAt: this.now(), invoice: null,
    };
    if (!(await this.store.claimIdempotent(idemKey, { state: 'processing', refundId: refund.id }))) throw new BillingError('E_IN_PROGRESS', 'bu iade işleniyor', { status: 409 });
    await this.store.saveRefund(refund);
    const full = amt === pay.amount && prev === 0;
    let pr;
    try {
      pr = pay.provider === 'paddle'
        ? await p.refund({ transactionId: pay.providerPaymentId, itemId: pay.providerItemId, amount: amt, full, reason })
        : await p.refund({ paymentId: pay.providerPaymentId, amount: amt, currency: pay.currency });
    } catch (err) {
      const rejected = definitelyRejected(err);
      refund.status = rejected ? 'failed' : 'unknown';
      refund.updatedAt = this.now();
      await this.store.saveRefund(refund);
      if (rejected) await this.store.releaseIdempotent(idemKey);
      else await this.store.putIdempotent(idemKey, { state: 'unknown', refundId: refund.id });
      await this.#audit(rejected ? 'refund_failed' : 'refund_unknown', { subscriptionId: sub.id, refundId: refund.id, amount: amt, error: err.code || err.message });
      if (rejected) throw err;
      throw new BillingError('E_REFUND_UNKNOWN', 'iade sonucu belirsiz; sağlayıcı panelinden denetlenmeli', { status: 502, cause: err, detail: { refundId: refund.id } });
    }
    refund.providerRefundId = pr.providerRefundId;
    return this.#finishRefund(refund, sub, pr.status);
  }

  /** İade sonucunu yazar: önce para kaydı ve anahtar, sonra belge ve bildirim */
  async #finishRefund(refund, sub, status) {
    refund.status = status;
    refund.updatedAt = this.now();
    const res = refundView(refund);
    await this.store.saveRefund(refund);
    await this.store.putIdempotent(refund.idemKey, res);
    if (status === 'completed') { await this.#issueRefundDocument(refund); await this.store.saveRefund(refund); }
    await this.#notify('refund_issued', sub, { amount: refund.amount, currency: refund.currency, status });
    await this.#audit('refund_created', { subscriptionId: sub.id, refundId: refund.id, amount: refund.amount, rule: refund.rule });
    return res;
  }

  /**
   * Sonucu belirsiz kalmış iadeyi yönetici kapatır (sağlayıcı panelinde baktıktan sonra).
   * @param {{ actor:{isAdmin:boolean}, refundId:string, outcome:'completed'|'failed', providerRefundId?:string }} a
   */
  async resolveRefund({ actor, refundId, outcome, providerRefundId = null }) {
    if (!actor?.isAdmin) throw new BillingError('E_FORBIDDEN', 'iade yetkisi yok', { status: 403 });
    if (outcome !== 'completed' && outcome !== 'failed') throw new BillingError('E_REFUND', 'outcome completed ya da failed olmalı');
    const r0 = await this.store.getRefund(refundId);
    const sub = r0 ? await this.store.getSubscription(r0.subscriptionId) : null;
    if (!sub) throw new BillingError('E_NOT_FOUND', 'iade yok', { status: 404 });
    return this.#withLock(lockKeyOf(sub), async () => {
      const r = await this.store.getRefund(refundId);
      if (r.status !== 'unknown' && r.status !== 'processing') throw new BillingError('E_REFUND', 'iade zaten sonuçlanmış', { status: 409 });
      await this.#audit('refund_resolved', { refundId, outcome, by: actor.userId || null });
      if (providerRefundId) r.providerRefundId = String(providerRefundId).slice(0, 128);
      if (outcome === 'completed') return this.#finishRefund(r, sub, 'completed');
      r.status = 'failed';
      r.updatedAt = this.now();
      await this.store.saveRefund(r);
      await this.store.releaseIdempotent(r.idemKey);
      return refundView(r);
    });
  }

  // ───────────────────────── zamanlanmış işler ─────────────────────────

  /**
   * Saatlik çalıştırılır: deneme bitişi, dönem sonu iptali, ödeme gecikmesi, kurucu fiyatının bitişi, yenileme onayı,
   * bekleyen sağlayıcı iptalleri, kaçırılmış iyzico olayları, düzenlenememiş belgeler.
   */
  async runDueJobs() {
    const now = this.now();
    const summary = {
      trialExpired: 0, periodEnded: 0, dunningCanceled: 0, consentRequested: 0, consentReminded: 0, consentExpired: 0, providerCancelRetried: 0,
      founderEnded: 0, resynced: 0, invoicesIssued: 0, invoiceWarnings: 0, refundDocsIssued: 0, checkoutsRecovered: 0,
    };
    await this.#recoverIyzicoCheckouts(now, summary);
    for (const s of await this.store.listSubscriptions()) {
      if (s.status === 'canceled' && !s.providerCancelPending) continue;
      // O an başka işlem sürüyorsa bu abonelik sonraki turda işlenir
      await this.#withLock(lockKeyOf(s), () => this.#runSubscriptionJobs(s.id, now, summary), { onBusy: 'skip' });
    }
    await this.#retryInvoices(now, summary);
    await this.store.pruneOrders(now);
    await this.store.pruneEvents(now - this.policy.eventRetentionDays * DAY_MS);
    return summary;
  }

  async #runSubscriptionJobs(id, now, summary) {
    let sub = await this.store.getSubscription(id);
    if (!sub) return;
    if (sub.status === 'canceled') {
      // Yerelde bitti ama sağlayıcıya iletilemedi: iletilene kadar yinelenir, yoksa kart çekilmeye devam eder
      if (sub.providerCancelPending && (await this.#providerCancel(sub, 'now')) === 'done') { summary.providerCancelRetried++; await this.#save(sub); }
      return;
    }
    let changed = false;
    let resyncFailed = false;
    // iyzico durumu yalnız API'den alınır; webhook kaçtıysa ya da API o an geriden geldiyse burada düzelir
    const unread = sub.pendingPayment || (!sub.cancelAtPeriodEnd && (sub.status === 'past_due' || (sub.status === 'active' && (sub.periodEnd == null || now >= sub.periodEnd))));
    if (sub.provider === 'iyzico' && sub.providerSubscriptionId && unread) {
      try {
        sub = (await this.#syncIyzico(sub.providerSubscriptionId, { eventId: 'job:resync' })) || sub;
        summary.resynced++;
      } catch (err) {
        resyncFailed = true;
        await this.#audit('resync_failed', { subscriptionId: sub.id, error: err.code || err.message });
      }
      if (sub.status === 'canceled') return;
    }
    const unpaidTooLong = () => sub.status === 'past_due' && sub.pastDueSince != null && now - sub.pastDueSince >= this.policy.pastDueCancelDays * DAY_MS;
    if (sub.provider === 'paddle' && sub.providerSubscriptionId && !sub.cancelAtPeriodEnd && unpaidTooLong()) {
      // Ödenmiş aboneliği kaçırılmış bildirim yüzünden iptal etme: son karardan önce sağlayıcının şimdiki durumu okunur
      try {
        const snap = await this.#readPaddle(sub.providerSubscriptionId);
        if (snap?.status && snap.status !== 'past_due') { sub = await this.#upsertFromSnapshot('paddle', snap, { eventId: 'job:resync', occurredAt: now }); summary.resynced++; }
      } catch (err) {
        resyncFailed = true;
        await this.#audit('resync_failed', { subscriptionId: sub.id, error: err.code || err.message });
      }
      if (sub.status === 'canceled') {
        // Sağlayıcı ödenmeyen aboneliği kendisi bitirmiş, bildirimi kaçmış: müşteri yine haber alır
        await this.#notify('subscription_ended_unpaid', sub);
        summary.dunningCanceled++;
        return;
      }
    }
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
    } else if (!resyncFailed && unpaidTooLong()) {
      await this.#providerCancel(sub, 'now');
      transition(sub, 'canceled', { at: now, reason: 'dunning_exhausted' });
      await this.#notify('subscription_ended_unpaid', sub);
      summary.dunningCanceled++;
      changed = true;
    } else {
      if (await this.#endFounderPrice(sub, now)) { summary.founderEnded++; changed = true; }
      for (const a of dueRenewalActions(sub, { now, policy: this.policy, renewalPrice: this.#nextCharge(sub) })) {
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
