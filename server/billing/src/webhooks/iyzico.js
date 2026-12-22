// iyzico webhook'ları: X-IYZ-SIGNATURE-V3 doğrulaması ve ortak olaylara çevirme.
//
// iyzico imzası ham gövdeyi değil, seçili alanların birleştirilmesini imzalar (HMAC-SHA256, anahtar = gizli anahtar,
// onaltılık). Üç biçim (iyzico geliştirici belgeleri, "Webhook" > "X-IYZ-SIGNATURE-V3"):
//   abonelik : merchantId + secretKey + iyziEventType + subscriptionReferenceCode + orderReferenceCode + customerReferenceCode
//   HPP/CF   : secretKey + iyziEventType + iyziPaymentId + token + paymentConversationId + status
//   API      : secretKey + iyziEventType + paymentId + paymentConversationId + status
// İmza iyziEventTime ve iyziReferenceCode alanlarını KAPSAMAZ. Geçerli imzalı tek bir gövdeyi elinde tutan biri bu iki
// alanı değiştirip hem tekrar kaydını hem yaş sınırını aşabilir; ikisi yalnız sıradan tekrarları eler, güvenlik sınırı
// değildir. Asıl koruma: webhook yalnız "bu aboneliği yeniden oku" tetikleyicisidir. Durum, ödeme ve olay sırası
// gövdeden değil yalnız iyzico API'sinden okunan anlık görüntüden alınır (service.js #syncIyzico; plan §2.4).
import { BillingError, hmacHex, safeEqualHex, toMs } from '../util.js';

export function iyzicoSignatureMessage(body, secretKey, merchantId) {
  const s = (v) => (v == null ? '' : String(v));
  if (body.subscriptionReferenceCode) {
    return s(merchantId) + secretKey + s(body.iyziEventType) + s(body.subscriptionReferenceCode) + s(body.orderReferenceCode) + s(body.customerReferenceCode);
  }
  if (body.token) {
    return secretKey + s(body.iyziEventType) + s(body.iyziPaymentId) + s(body.token) + s(body.paymentConversationId) + s(body.status);
  }
  return secretKey + s(body.iyziEventType) + s(body.paymentId) + s(body.paymentConversationId) + s(body.status);
}

export function signIyzico(body, secretKey, merchantId) {
  return hmacHex(secretKey, iyzicoSignatureMessage(body, secretKey, merchantId));
}

/**
 * @param {object} body ayrıştırılmış gövde
 * @param {string} header X-IYZ-SIGNATURE-V3
 * @param {{ secretKey: import('../util.js').Secret, merchantId: string, nowMs:number, toleranceSec:number }} opts
 */
export function verifyIyzicoSignature(body, header, { secretKey, merchantId, nowMs, toleranceSec }) {
  if (!secretKey?.present) throw new BillingError('E_CONFIG', 'IYZICO_SECRET_KEY tanımlı değil', { status: 500 });
  if (typeof header !== 'string' || !header) throw new BillingError('E_SIG_MISSING', 'X-IYZ-SIGNATURE-V3 yok', { status: 401 });
  if (!body || typeof body !== 'object' || typeof body.iyziEventType !== 'string') throw new BillingError('E_PAYLOAD', 'iyzico olayı beklenen biçimde değil');
  if (body.subscriptionReferenceCode && merchantId && String(body.merchantId) !== String(merchantId)) {
    throw new BillingError('E_SIG_INVALID', 'üye işyeri kimliği tutmadı', { status: 401 });
  }
  const expected = signIyzico(body, secretKey.reveal(), merchantId);
  if (!safeEqualHex(header, expected)) throw new BillingError('E_SIG_INVALID', 'imza tutmadı', { status: 401 });
  const t = toMs(body.iyziEventTime);
  if (t != null && toleranceSec > 0 && nowMs - t > toleranceSec * 1000) throw new BillingError('E_SIG_STALE', 'olay çok eski', { status: 401 });
  if (t != null && t - nowMs > 300_000) throw new BillingError('E_SIG_STALE', 'olay zamanı gelecekte', { status: 401 });
  return true;
}

/** Tekrar kaydı anahtarı: iyziReferenceCode varsa o, yoksa alanların birleşimi */
export function iyzicoEventKey(body) {
  const ref = body.iyziReferenceCode || [body.iyziEventType, body.subscriptionReferenceCode || body.paymentId || body.iyziPaymentId, body.orderReferenceCode || body.token || '', body.iyziEventTime || ''].join('|');
  return `iyzico:${ref}`;
}

/** iyzico olayı → ortak olay (durum sonradan API'den okunur) */
export function normalizeIyzicoEvent(body) {
  const base = { provider: 'iyzico', eventId: iyzicoEventKey(body).slice(7), occurredAt: toMs(body.iyziEventTime), sourceType: body.iyziEventType };
  const type = String(body.iyziEventType);
  if (body.subscriptionReferenceCode) {
    if (type === 'subscription.order.success') {
      return { ...base, type: 'payment.succeeded', providerSubscriptionId: body.subscriptionReferenceCode, orderReferenceCode: body.orderReferenceCode, providerCustomerId: body.customerReferenceCode };
    }
    if (type === 'subscription.order.failure') {
      return { ...base, type: 'payment.failed', providerSubscriptionId: body.subscriptionReferenceCode, orderReferenceCode: body.orderReferenceCode };
    }
    return { ...base, type: 'subscription.sync', providerSubscriptionId: body.subscriptionReferenceCode };
  }
  if (type === 'REFUND' || type === 'REFUND_FAILURE') {
    return { ...base, type: 'refund.updated', providerPaymentId: body.paymentId || body.iyziPaymentId, status: type === 'REFUND' ? 'completed' : 'rejected' };
  }
  return { ...base, type: 'ignored', reason: `abonelik dışı olay: ${type}` };
}

const STATUS = { ACTIVE: 'active', UNPAID: 'past_due', CANCELED: 'canceled', EXPIRED: 'canceled', UPGRADED: 'canceled', PENDING: null };

/**
 * iyzico abonelik ayrıntısı (GET /v2/subscription/subscriptions/{ref} → data) → ortak anlık görüntü.
 * iyzico tarihleri ms cinsindendir.
 */
export function iyzicoSubscriptionSnapshot(d, { nowMs, planRefs = {} } = {}) {
  const orders = Array.isArray(d.orders) ? d.orders : [];
  const ref = d.pricingPlanReferenceCode;
  let planInfo = null;
  for (const [k, v] of Object.entries(planRefs)) {
    if (v === ref) { const [plan, interval, f] = k.split(':'); planInfo = { plan, interval, founder: f === 'founder' }; }
  }
  const trialEnd = toMs(d.trialEndDate);
  let status = STATUS[d.subscriptionStatus] ?? null;
  if (status === 'active' && trialEnd && nowMs != null && nowMs < trialEnd) status = 'trialing';
  if (d.subscriptionStatus === 'PENDING' && trialEnd && nowMs != null && nowMs < trialEnd) status = 'trialing';
  const paid = orders.filter((o) => o.orderStatus === 'SUCCESS').sort((a, b) => (toMs(b.startPeriod) || 0) - (toMs(a.startPeriod) || 0));
  const last = paid[0] || null;
  // Başlamış son dönemin siparişi: aynı ya da sonraki dönemde başarılı sipariş yoksa ve başarısızsa abonelik ödenmemiştir
  const begun = orders.filter((o) => (toMs(o.startPeriod) ?? 0) <= (nowMs ?? Infinity));
  const newest = Math.max(-Infinity, ...begun.map((o) => toMs(o.startPeriod) ?? 0));
  const current = begun.filter((o) => (toMs(o.startPeriod) ?? 0) === newest);
  const currentPaid = current.some((o) => o.orderStatus === 'SUCCESS');
  if (status === 'active' && !currentPaid && current.some((o) => o.orderStatus === 'FAILED')) status = 'past_due';
  return {
    providerSubscriptionId: d.referenceCode,
    providerCustomerId: d.customerReferenceCode || null,
    status,
    currentPaid,
    // Hiç tahsilat yok. ACTIVE dönüp sipariş listesi hiç gelmezse sağlayıcının "etkin" demesine güvenilir
    awaitingPayment: !paid.length && (orders.length > 0 || d.subscriptionStatus === 'PENDING'),
    providerStatus: d.subscriptionStatus,
    plan: planInfo?.plan || null,
    interval: planInfo?.interval || null,
    founder: !!planInfo?.founder,
    seats: 1,
    currency: last?.currencyCode || 'TRY',
    userId: null,
    periodStart: toMs(last?.startPeriod),
    periodEnd: toMs(last?.endPeriod) ?? toMs(d.endDate),
    trialEnd,
    cancelAt: null,
    canceledAt: d.subscriptionStatus === 'CANCELED' ? (toMs(d.endDate) ?? nowMs ?? null) : null,
    orders: orders.map((o) => ({
      referenceCode: o.referenceCode,
      status: o.orderStatus,
      price: o.price,
      currency: o.currencyCode,
      startPeriod: toMs(o.startPeriod),
      endPeriod: toMs(o.endPeriod),
      paymentId: (o.paymentAttempts || []).filter((a) => a.paymentStatus === 'SUCCESS' || a.paymentStatus == null).map((a) => a.paymentId).find(Boolean) || null,
    })),
  };
}
