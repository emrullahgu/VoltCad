// Paddle Billing webhook'ları: imza doğrulama ve sağlayıcıdan bağımsız olaylara çevirme.
//
// İmza (Paddle Billing "Verify webhook signatures"): başlık `Paddle-Signature: ts=<unix sn>;h1=<onaltılık>`.
// İmzalanan ileti `${ts}:${hamGövde}`, anahtar bildirim hedefinin sırrı, HMAC-SHA256. Sır döndürülürken birden çok h1
// gelebilir; herhangi biri tutarsa geçerli. Gövde AYRIŞTIRILMADAN önce, ham bayt üzerinde doğrulanır.
// Tekrar koruması: ts saat farkı sınırı (varsayılan 300 sn) + event_id tekrar kaydı (service.js).
import { BillingError, hmacHex, safeEqualHex, toMs } from '../util.js';

export function parsePaddleSignature(header) {
  if (typeof header !== 'string' || !header) throw new BillingError('E_SIG_MISSING', 'Paddle-Signature yok', { status: 401 });
  let ts = null;
  const h1 = [];
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 'ts') ts = v;
    else if (k === 'h1') h1.push(v);
  }
  if (!ts || !/^\d{1,12}$/.test(ts) || !h1.length) throw new BillingError('E_SIG_MALFORMED', 'Paddle-Signature biçimi bozuk', { status: 401 });
  return { ts: Number(ts), h1 };
}

/**
 * @param {Buffer|string} rawBody
 * @param {string} header
 * @param {import('../util.js').Secret[]} secrets
 * @param {{ nowMs:number, toleranceSec:number }} opts
 */
export function verifyPaddleSignature(rawBody, header, secrets, { nowMs, toleranceSec }) {
  if (!secrets?.length) throw new BillingError('E_CONFIG', 'PADDLE_WEBHOOK_SECRET tanımlı değil', { status: 500 });
  const { ts, h1 } = parsePaddleSignature(header);
  if (Math.abs(nowMs / 1000 - ts) > toleranceSec) throw new BillingError('E_SIG_STALE', 'imza zamanı tolerans dışında', { status: 401 });
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const msg = Buffer.concat([Buffer.from(`${ts}:`, 'utf8'), body]);
  for (const s of secrets) {
    const expected = hmacHex(s.reveal(), msg);
    if (h1.some((h) => safeEqualHex(h, expected))) return { ts };
  }
  throw new BillingError('E_SIG_INVALID', 'imza tutmadı', { status: 401 });
}

/** Test ve yerel geliştirme için imza başlığı üretir. */
export function signPaddle(rawBody, secret, ts) {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  return `ts=${ts};h1=${hmacHex(secret, Buffer.concat([Buffer.from(`${ts}:`), body]))}`;
}

const STATUS = { trialing: 'trialing', active: 'active', past_due: 'past_due', paused: 'past_due', canceled: 'canceled' };

/** Paddle abonelik nesnesi → ortak anlık görüntü */
export function paddleSubscriptionSnapshot(d, planRefs = {}) {
  const item = Array.isArray(d.items) ? d.items[0] : null;
  const priceId = item?.price?.id || null;
  const fromPrice = priceId ? lookupPlanByRef(planRefs, priceId) : null;
  const meta = d.custom_data?.voltcad || {};
  return {
    providerSubscriptionId: d.id,
    providerCustomerId: d.customer_id || null,
    status: STATUS[d.status] || null,
    providerStatus: d.status,
    plan: fromPrice?.plan || meta.plan || null,
    interval: fromPrice?.interval || meta.interval || null,
    founder: fromPrice?.founder || !!meta.founder,
    seats: item?.quantity || 1,
    currency: d.currency_code || null,
    userId: meta.userId || null,
    periodStart: toMs(d.current_billing_period?.starts_at),
    periodEnd: toMs(d.current_billing_period?.ends_at),
    trialEnd: toMs(item?.trial_dates?.ends_at) ?? (d.status === 'trialing' ? toMs(d.next_billed_at) : null),
    cancelAt: d.scheduled_change?.action === 'cancel' ? toMs(d.scheduled_change.effective_at) : null,
    // Paddle anlık görüntüsü planlı değişikliği her zaman taşır: null ise dönem sonu iptali kaldırılmıştır
    scheduleKnown: d.status !== 'canceled',
    canceledAt: toMs(d.canceled_at),
  };
}

/** "plan:interval[:founder]" → ref eşlemesinin tersi */
export function lookupPlanByRef(refs, ref) {
  for (const [k, v] of Object.entries(refs || {})) {
    if (v === ref) {
      const [plan, interval, f] = k.split(':');
      return { plan, interval, founder: f === 'founder' };
    }
  }
  return null;
}

const grandTotal = (d) => Number.parseInt(d.details?.totals?.grand_total ?? d.details?.totals?.total ?? '0', 10);
/** Müşterinin kart değiştirirken açılan tutarsız işlem: ne ödeme ne de ödeme hatasıdır (iadede "son ödeme" sanılmasın, abonelik gecikmeye düşmesin) */
const isCardChange = (d) => d.origin === 'subscription_payment_method_change' && !(grandTotal(d) > 0);

/**
 * Paddle olayı → ortak olay listesi.
 * Ortak olaylar: subscription.sync | payment.succeeded | payment.failed | refund.updated | chargeback | ignored
 */
export function normalizePaddleEvent(evt, planRefs = {}) {
  if (!evt || typeof evt !== 'object' || typeof evt.event_id !== 'string' || typeof evt.event_type !== 'string' || !evt.data) {
    throw new BillingError('E_PAYLOAD', 'Paddle olayı beklenen biçimde değil');
  }
  const base = { provider: 'paddle', eventId: evt.event_id, occurredAt: toMs(evt.occurred_at), sourceType: evt.event_type };
  const d = evt.data;
  const type = evt.event_type;
  if (type.startsWith('subscription.')) {
    return [{ ...base, type: 'subscription.sync', snapshot: paddleSubscriptionSnapshot(d, planRefs) }];
  }
  if (type === 'transaction.completed' || type === 'transaction.paid') {
    if (!d.subscription_id) return [{ ...base, type: 'ignored', reason: 'abonelik dışı işlem' }];
    if (type === 'transaction.paid') return [{ ...base, type: 'ignored', reason: 'transaction.completed beklenir' }];
    if (isCardChange(d)) return [{ ...base, type: 'ignored', reason: 'kart değişikliği' }];
    const totals = d.details?.totals || {};
    const line = d.details?.line_items?.[0];
    return [{
      ...base,
      type: 'payment.succeeded',
      providerSubscriptionId: d.subscription_id,
      providerPaymentId: d.id,
      providerItemId: line?.id || null,
      amount: grandTotal(d),
      tax: Number.parseInt(totals.tax ?? '0', 10),
      currency: d.currency_code,
      periodStart: toMs(d.billing_period?.starts_at),
      periodEnd: toMs(d.billing_period?.ends_at),
      origin: d.origin || null,
    }];
  }
  if (type === 'transaction.payment_failed' || type === 'transaction.past_due') {
    if (!d.subscription_id) return [{ ...base, type: 'ignored', reason: 'abonelik dışı işlem' }];
    if (isCardChange(d)) return [{ ...base, type: 'ignored', reason: 'kart değişikliği' }];
    return [{ ...base, type: 'payment.failed', providerSubscriptionId: d.subscription_id, providerPaymentId: d.id }];
  }
  if (type === 'adjustment.created' || type === 'adjustment.updated') {
    if (d.action === 'chargeback') {
      return [{
        ...base, type: 'chargeback', providerRefundId: d.id, providerPaymentId: d.transaction_id, providerSubscriptionId: d.subscription_id || null,
        // reddedildi / geri çevrildi: para satıcıda kaldı ya da geri geldi
        status: d.status === 'rejected' || d.status === 'reversed' ? 'rejected' : 'completed',
        amount: Number.parseInt(d.totals?.total ?? '0', 10), currency: d.currency_code || d.totals?.currency_code || null,
      }];
    }
    if (d.action !== 'refund') return [{ ...base, type: 'ignored', reason: `düzeltme: ${d.action}` }];
    return [{
      ...base,
      type: 'refund.updated',
      providerRefundId: d.id,
      providerPaymentId: d.transaction_id,
      providerSubscriptionId: d.subscription_id || null,
      status: d.status === 'approved' ? 'completed' : d.status === 'rejected' ? 'rejected' : 'pending',
      amount: Number.parseInt(d.totals?.total ?? '0', 10),
      currency: d.currency_code || d.totals?.currency_code || null,
    }];
  }
  return [{ ...base, type: 'ignored', reason: `işlenmeyen olay: ${type}` }];
}
