// Kısmi iade hesabı (plan §2.5 "kısmi iade politikası"). Saf mantık.
//
// Kural 'prorata': dönemin kullanılmayan TAM günleri oranında, en küçük birime aşağı yuvarlanır (müşteri aleyhine
// fazladan kuruş tutulmaz: toplam ödenen − kullanılan; kullanılan yukarı yuvarlanır). Önceki iadeler düşülür.
// fullRefundDays > 0 ise ilk ödemeden sonra o süre içinde tam iade.
import { BillingError, DAY_MS } from './util.js';

/**
 * @param {{ amount:number, periodStart:number, periodEnd:number, paidAt?:number }} payment
 * @param {{ now:number, alreadyRefunded?:number, policy:{ refundPolicy:string, fullRefundDays:number } }} opts
 * @returns {{ amount:number, unusedDays:number, totalDays:number, rule:string }}
 */
export function computeRefund(payment, { now, alreadyRefunded = 0, policy }) {
  const remaining = payment.amount - alreadyRefunded;
  if (remaining <= 0) return { amount: 0, unusedDays: 0, totalDays: 0, rule: 'none' };
  if (policy.fullRefundDays > 0 && payment.paidAt != null && now - payment.paidAt <= policy.fullRefundDays * DAY_MS) {
    return { amount: remaining, unusedDays: null, totalDays: null, rule: 'full_window' };
  }
  if (policy.refundPolicy !== 'prorata') return { amount: 0, unusedDays: 0, totalDays: 0, rule: 'none' };
  const { periodStart, periodEnd } = payment;
  if (periodStart == null || periodEnd == null || periodEnd <= periodStart) throw new BillingError('E_REFUND', 'ödeme dönemi bilinmiyor');
  const totalDays = Math.max(1, Math.round((periodEnd - periodStart) / DAY_MS));
  const usedDays = Math.min(totalDays, Math.max(0, Math.ceil((now - periodStart) / DAY_MS)));
  const unusedDays = totalDays - usedDays;
  const used = Math.ceil((payment.amount * usedDays) / totalDays);
  const amount = Math.max(0, Math.min(remaining, payment.amount - used));
  return { amount, unusedDays, totalDays, rule: 'prorata' };
}

/** Elle girilen kısmi tutarı denetler */
export function validateRefundAmount(amount, { paid, alreadyRefunded = 0 }) {
  if (!Number.isInteger(amount) || amount <= 0) throw new BillingError('E_REFUND', 'iade tutarı pozitif tamsayı (kuruş/sent) olmalı');
  if (amount > paid - alreadyRefunded) throw new BillingError('E_REFUND', 'iade ödenen tutarı aşamaz', { status: 409 });
  return amount;
}
