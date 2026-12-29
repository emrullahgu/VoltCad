// Abonelik yaşam döngüsü: trialing → active → past_due → canceled. Saf mantık (ağ ve depo yok).
//
//   trialing ──ödeme──▶ active ──ödeme başarısız──▶ past_due ──ödeme düzeldi──▶ active
//      │                  │                            │
//      └──────────────────┴────────────────────────────┴──▶ canceled (son durum; yeniden abonelik = yeni kayıt)
//
// Deneme kartsızdır ve sağlayıcısızdır (provider 'none'); satın almada aynı kayıt sağlayıcıya bağlanıp active olur.
import { BillingError, DAY_MS, addMonths, randomId } from './util.js';

export const STATES = Object.freeze(['trialing', 'active', 'past_due', 'canceled']);

export const TRANSITIONS = Object.freeze({
  trialing: Object.freeze(['active', 'past_due', 'canceled']),
  active: Object.freeze(['past_due', 'canceled']),
  past_due: Object.freeze(['active', 'canceled']),
  canceled: Object.freeze([]),
});

export function canTransition(from, to) {
  return from === to || (TRANSITIONS[from] || []).includes(to);
}

/** Durum değiştirir ve geçmişe yazar. Geçersiz geçişte E_TRANSITION. Aynı duruma geçiş geçmişe yazılmaz. */
export function transition(sub, to, { at, reason, eventId = null }) {
  if (!STATES.includes(to)) throw new BillingError('E_TRANSITION', `bilinmeyen durum: ${to}`);
  if (!canTransition(sub.status, to)) throw new BillingError('E_TRANSITION', `${sub.status} → ${to} geçişi yok`, { status: 409 });
  if (sub.status === to) return sub;
  sub.history.push({ at, from: sub.status, to, reason, eventId });
  sub.status = to;
  sub.updatedAt = at;
  if (to === 'past_due') sub.pastDueSince = at;
  if (to === 'active') sub.pastDueSince = null;
  if (to === 'canceled') { sub.canceledAt = at; sub.cancelReason = reason; }
  return sub;
}

export function newSubscription({ userId, provider = 'none', plan, interval = null, currency = null, seats = 1, status, at, trialEnd = null, founder = false }) {
  if (!userId) throw new BillingError('E_USER', 'kullanıcı gerekli');
  return {
    id: randomId('sub_'),
    userId,
    provider,
    providerSubscriptionId: null,
    providerCustomerId: null,
    plan,
    interval,
    currency,
    seats,
    founder,
    founderUntil: null, // kurucu fiyatının son günü (ilk dönem başı + founderDiscount.months)
    founderSwitchedAt: null, // sağlayıcıda liste fiyatına geçildiği an (sonraki tahsilattan geçerli)
    supersededProviderIds: [], // plan geçişinde yerini yenisine bırakan sağlayıcı abonelik kimlikleri
    status,
    createdAt: at,
    updatedAt: at,
    trialEnd,
    trialExtensions: 0,
    periodStart: null,
    periodEnd: null,
    pendingPayment: false, // sağlayıcıda açıldı ama hiç ödenmedi: erişim verilmez, saatlik iş yeniden okur
    cancelAtPeriodEnd: false,
    cancelRequestedAt: null,
    canceledAt: null,
    cancelReason: null,
    pastDueSince: null,
    lastEventAt: null,
    renewal: null,
    history: [{ at, from: null, to: status, reason: 'created', eventId: null }],
  };
}

/** Kartsız deneme başlatır (plan tablosundaki gün sayısıyla). */
export function startTrial({ userId, table, at }) {
  const days = table.trial.days;
  return newSubscription({ userId, plan: table.trial.plan || 'pro', status: 'trialing', at, trialEnd: at + days * DAY_MS });
}

/** Denemeyi bir kez uzatır (14 gün). */
export function extendTrial(sub, { table, at }) {
  if (sub.status !== 'trialing' || sub.provider !== 'none') throw new BillingError('E_TRIAL', 'yalnız süren kartsız deneme uzatılır', { status: 409 });
  if (sub.trialExtensions >= (table.trial.maxExtensions ?? 1)) throw new BillingError('E_TRIAL', 'deneme zaten uzatıldı', { status: 409 });
  sub.trialEnd = Math.max(sub.trialEnd || at, at) + table.trial.extensionDays * DAY_MS;
  sub.trialExtensions += 1;
  sub.history.push({ at, from: 'trialing', to: 'trialing', reason: 'trial_extended', eventId: null });
  sub.updatedAt = at;
  return sub;
}

/**
 * Sağlayıcı anlık görüntüsünü yerel kayda uygular. Eski olay (lastEventAt'tan önce) yok sayılır.
 * Geçersiz geçiş fırlatmaz; `{ applied:false, reason }` döner (webhook yolu sağlayıcıyı yeniden denemeye zorlamasın).
 */
export function applySnapshot(sub, snap, { at, eventId = null, occurredAt = null }) {
  if (occurredAt != null && sub.lastEventAt != null && occurredAt < sub.lastEventAt) return { applied: false, reason: 'stale' };
  if (snap.providerSubscriptionId) sub.providerSubscriptionId = snap.providerSubscriptionId;
  if (snap.providerCustomerId) sub.providerCustomerId = snap.providerCustomerId;
  for (const k of ['plan', 'interval', 'currency']) if (snap[k]) sub[k] = snap[k];
  if (snap.seats) sub.seats = snap.seats;
  if (snap.founder) sub.founder = true;
  if (snap.periodStart != null) sub.periodStart = snap.periodStart;
  if (snap.periodEnd != null) {
    if (sub.periodEnd != null && snap.periodEnd > sub.periodEnd) sub.renewal = null; // yeni dönem: onay kaydı sıfırlanır
    sub.periodEnd = snap.periodEnd;
  }
  if (snap.trialEnd != null) sub.trialEnd = snap.trialEnd;
  if (snap.cancelAt != null) { sub.cancelAtPeriodEnd = true; sub.cancelRequestedAt ??= at; }
  else if (snap.scheduleKnown && sub.cancelAtPeriodEnd && !sub.providerCancelPending && occurredAt != null && sub.cancelRequestedAt != null && occurredAt > sub.cancelRequestedAt) {
    // Sağlayıcıda (ör. müşteri portalında) dönem sonu iptali geri alınmış; yalnız iptal isteğinden SONRAKİ olayla
    sub.cancelAtPeriodEnd = false;
    sub.cancelRequestedAt = null;
    sub.cancelReason = null;
    sub.history.push({ at, from: sub.status, to: sub.status, reason: 'cancel_undone_at_provider', eventId });
    // Yenileme onayı yoksa/reddedildiyse, müşterinin sağlayıcıda iptali kendisinin geri alması açık irade olarak kanıta
    // yazılır (md. 13) [AVUKAT]
    const r = sub.renewal;
    if (r && r.periodEnd === sub.periodEnd && r.decision !== 'granted') {
      r.decision = 'granted';
      r.decidedAt = at;
      r.channel = 'provider_portal';
      r.evidence.push({ at, kind: 'granted', channel: 'provider_portal', textVersion: r.textVersion, eventId });
    }
  }
  if (occurredAt != null) sub.lastEventAt = occurredAt;
  sub.updatedAt = at;
  if (snap.status && snap.status !== sub.status) {
    if (!canTransition(sub.status, snap.status)) return { applied: false, reason: `${sub.status} → ${snap.status} geçişi yok` };
    transition(sub, snap.status, { at, reason: `provider:${snap.providerStatus || snap.status}`, eventId });
  }
  return { applied: true };
}

/**
 * Erişimin gerçekten bittiği an (ms) ya da null (abonelik bitmiş, süre yok). Hesap sunucusuna `until` olarak bu gider:
 * süren abonelikte yenileme bildirimi gecikebileceği için bir gün pay vardır; dönem sonu iptali istenmişse pay yoktur.
 */
export function accessUntil(sub, { policy }) {
  if (sub.status === 'trialing') return sub.trialEnd ?? sub.periodEnd ?? null;
  if (sub.pendingPayment) return null;
  if (sub.status === 'past_due') return (sub.pastDueSince ?? sub.updatedAt) + policy.pastDueGraceDays * DAY_MS;
  if (sub.status !== 'active') return null;
  // sağlayıcı ödemeyi bildirip dönemi henüz bildirmediyse adındaki dönem sayılır: ödeyen kullanıcı süresiz ya da yetkisiz kalmaz
  const end = sub.periodEnd ?? nominalPeriodEnd(sub.periodStart ?? sub.createdAt, sub.interval);
  return sub.cancelAtPeriodEnd ? end : end + DAY_MS;
}

/**
 * Yetki özeti: hesap/yetki sunucusu (Ü6.2) imzalı belirteci bundan üretir.
 * past_due'da ödemesiz erişim `pastDueGraceDays` kadar sürer; dönem sonu iptalinde erişim dönem sonuna kadar sürer.
 */
export function entitlementFor(sub, { now, policy }) {
  if (!sub) return { active: false, plan: null, status: 'none', validUntil: null };
  let validUntil = null;
  let active = false;
  if (sub.status === 'trialing') { validUntil = sub.trialEnd ?? sub.periodEnd; active = validUntil == null || now < validUntil; }
  else if (sub.pendingPayment) active = false; // hiç ödenmemiş: past_due ek süresi de yok
  else if (sub.status === 'active') { validUntil = sub.periodEnd; active = validUntil == null || now < (sub.cancelAtPeriodEnd ? validUntil : validUntil + DAY_MS); } // accessUntil ile aynı: dönem sonu iptalinde pay yok
  else if (sub.status === 'past_due') { validUntil = (sub.pastDueSince ?? now) + policy.pastDueGraceDays * DAY_MS; active = now < validUntil; }
  const plan = sub.plan === 'team' || sub.plan === 'education' ? 'pro' : sub.plan;
  return {
    active,
    plan: active ? plan : null,
    sourcePlan: sub.plan,
    seats: sub.seats,
    status: sub.status,
    validUntil,
    accessUntil: accessUntil(sub, { policy }),
    cancelAtPeriodEnd: !!sub.cancelAtPeriodEnd,
    trial: sub.status === 'trialing',
    subscriptionId: sub.id,
  };
}

/** Dönem uzunluğu (ms) — iade hesabında dönem bilgisi eksikse yedek */
export function nominalPeriodEnd(start, interval) {
  return addMonths(start, interval === 'yearly' ? 12 : 1);
}
