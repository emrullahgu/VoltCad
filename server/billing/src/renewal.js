// Yıllık planda yenileme onayı (Abonelik Sözleşmeleri Yönetmeliği md. 13; plan §2.5, sahip kararı 4).
//
// Belirli süreli (yıllık) aboneliğe otomatik uzatma konmaz. Kurgu:
//   T-30 gün  : onay isteği (yeni dönem fiyatı ve metin sürümüyle) — bildirim kutusuna yazılır
//   T-7 gün   : hatırlatma (onay/ret yoksa)
//   T-2 gün   : son gün. Açık onay yoksa abonelik dönem sonunda biter: sağlayıcıda dönem sonu iptali istenir,
//               böylece sağlayıcı yeni dönemi tahsil etmez. Sessizlik onay sayılmaz.
// Aylık plan belirsiz sürelidir; onay gerekmez (her an cezasız fesih md. 22 ile korunur).
// Onay kanıtı (zaman, metin sürümü, dönem sonu, fiyat, kanal) kayıtta kalır.
// [AVUKAT] metin ve sürelerin son hâli avukat onayına bağlıdır; süreler yapılandırmadan değişir.
import { BillingError, DAY_MS } from './util.js';

export function requiresRenewalConsent(sub) {
  return sub.interval === 'yearly' && (sub.status === 'active' || sub.status === 'past_due') && !sub.cancelAtPeriodEnd && sub.periodEnd != null && sub.provider !== 'none';
}

export function renewalSchedule(sub, policy) {
  const end = sub.periodEnd;
  return {
    requestAt: end - policy.consentRequestDays * DAY_MS,
    reminderAt: end - policy.consentReminderDays * DAY_MS,
    deadline: end - policy.consentDeadlineDays * DAY_MS,
    periodEnd: end,
  };
}

/** Bu dönem için onay kaydı (yoksa oluşturur) */
function ensureRenewal(sub, policy) {
  if (!sub.renewal || sub.renewal.periodEnd !== sub.periodEnd) {
    const s = renewalSchedule(sub, policy);
    sub.renewal = { periodEnd: s.periodEnd, deadline: s.deadline, requestedAt: null, remindedAt: null, decision: null, decidedAt: null, textVersion: policy.consentTextVersion, renewalPrice: null, channel: null, evidence: [] };
  }
  return sub.renewal;
}

/**
 * Zamanı gelen onay adımlarını hesaplar ve kayda işler. Yan etkiler (bildirim, sağlayıcı iptali) çağırana döner.
 * @returns {Array<{ action:'request'|'remind'|'expire', subscriptionId:string, deadline:number, periodEnd:number }>}
 */
export function dueRenewalActions(sub, { now, policy, renewalPrice = null }) {
  if (!requiresRenewalConsent(sub)) return [];
  const s = renewalSchedule(sub, policy);
  if (now < s.requestAt) return [];
  const r = ensureRenewal(sub, policy);
  if (r.decision === 'granted' || r.decision === 'declined') return [];
  const out = [];
  if (now >= s.deadline) {
    r.decision = 'expired';
    r.decidedAt = now;
    r.evidence.push({ at: now, kind: 'deadline_passed' });
    out.push({ action: 'expire', subscriptionId: sub.id, deadline: s.deadline, periodEnd: s.periodEnd });
    return out;
  }
  if (!r.requestedAt) {
    r.requestedAt = now;
    r.renewalPrice = renewalPrice;
    r.evidence.push({ at: now, kind: 'requested', textVersion: r.textVersion, renewalPrice });
    out.push({ action: 'request', subscriptionId: sub.id, deadline: s.deadline, periodEnd: s.periodEnd, renewalPrice });
  } else if (!r.remindedAt && now >= s.reminderAt) {
    r.remindedAt = now;
    r.evidence.push({ at: now, kind: 'reminded' });
    out.push({ action: 'remind', subscriptionId: sub.id, deadline: s.deadline, periodEnd: s.periodEnd, renewalPrice: r.renewalPrice });
  }
  return out;
}

/**
 * Kullanıcının kararı. Onay son günden sonra verilemez (abonelik dönem sonunda biter; yeniden abone olunur).
 * @param {'grant'|'decline'} decision
 */
export function recordRenewalDecision(sub, { decision, now, policy, channel = 'account', textVersion, renewalPrice = null }) {
  if (sub.interval !== 'yearly') throw new BillingError('E_CONSENT', 'yalnız yıllık plan yenileme onayı ister', { status: 409 });
  if (sub.status === 'canceled') throw new BillingError('E_CONSENT', 'abonelik sona ermiş', { status: 409 });
  if (decision !== 'grant' && decision !== 'decline') throw new BillingError('E_CONSENT', 'karar grant ya da decline olmalı');
  if (sub.periodEnd == null) throw new BillingError('E_CONSENT', 'dönem bilgisi yok', { status: 409 });
  const s = renewalSchedule(sub, policy);
  if (now < s.requestAt) throw new BillingError('E_CONSENT_EARLY', 'onay penceresi henüz açılmadı', { status: 409 });
  const r = ensureRenewal(sub, policy);
  if (r.decision === 'expired' || now >= s.deadline) throw new BillingError('E_CONSENT_LATE', 'onay süresi geçti', { status: 409 });
  // kanıt "şu metni onayladı" der: onayda sürümü istemci belirtmelidir, sunucu onun adına doldurmaz
  if (textVersion ? textVersion !== r.textVersion : decision === 'grant') throw new BillingError('E_CONSENT_TEXT', 'onay metni sürümü güncel değil', { status: 409 });
  r.renewalPrice ??= renewalPrice; // istek gönderilmeden verilen kararda da kanıtta gerçek sonraki tahsilat bulunur
  r.decision = decision === 'grant' ? 'granted' : 'declined';
  r.decidedAt = now;
  r.channel = channel;
  r.evidence.push({ at: now, kind: r.decision, textVersion: r.textVersion, channel, renewalPrice: r.renewalPrice });
  return r;
}
