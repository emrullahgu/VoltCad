// Saf mantık: yaşam döngüsü, yenileme onayı, kısmi iade, fatura bağdaştırıcısı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSITIONS, canTransition, transition, newSubscription, startTrial, extendTrial, applySnapshot, entitlementFor } from '../src/lifecycle.js';
import { requiresRenewalConsent, renewalSchedule, dueRenewalActions, recordRenewalDecision } from '../src/renewal.js';
import { computeRefund, validateRefundAmount } from '../src/refunds.js';
import { isValidTckn, isValidVkn, validateBuyer, buildInvoiceDraft, buildRefundDraft, issueInvoiceForPayment, MemoryInvoiceProvider, assertInvoiceProvider, PLACEHOLDER_TCKN } from '../src/invoice/adapter.js';
import { loadPriceTable } from '../src/prices.js';
import { DEFAULT_POLICY } from '../src/config.js';
import { DAY_MS, addMonths, minorToDecimal, decimalToMinor } from '../src/util.js';

const code = (c) => (e) => e.code === c;
const T = Date.parse('2027-01-10T00:00:00Z');
const policy = { ...DEFAULT_POLICY };
const table = loadPriceTable();

const activeYearly = (over = {}) => Object.assign(newSubscription({ userId: 'u1', provider: 'paddle', plan: 'pro', interval: 'yearly', currency: 'USD', status: 'active', at: T }), { providerSubscriptionId: 'sub_x', periodStart: T, periodEnd: addMonths(T, 12) }, over);

// ── yaşam döngüsü ──

test('geçiş tablosu: izinli ve yasak geçişler', () => {
  assert.deepEqual(Object.keys(TRANSITIONS), ['trialing', 'active', 'past_due', 'canceled']);
  assert.ok(canTransition('trialing', 'active'));
  assert.ok(canTransition('active', 'past_due'));
  assert.ok(canTransition('past_due', 'active'));
  assert.ok(canTransition('past_due', 'canceled'));
  assert.ok(!canTransition('canceled', 'active'));
  assert.ok(!canTransition('active', 'trialing'));
  const s = activeYearly();
  transition(s, 'canceled', { at: T + 1, reason: 'x' });
  assert.throws(() => transition(s, 'active', { at: T + 2, reason: 'y' }), code('E_TRANSITION'));
  assert.equal(s.canceledAt, T + 1);
  assert.equal(s.history.at(-1).to, 'canceled');
});

test('past_due: başlangıç kaydı ve düzelince temizlenmesi', () => {
  const s = activeYearly();
  transition(s, 'past_due', { at: T + 5, reason: 'payment_failed' });
  assert.equal(s.pastDueSince, T + 5);
  transition(s, 'active', { at: T + 6, reason: 'payment_succeeded' });
  assert.equal(s.pastDueSince, null);
});

test('kartsız deneme 30 gün, bir kez 14 gün uzar', () => {
  const s = startTrial({ userId: 'u', table, at: T });
  assert.equal(s.status, 'trialing');
  assert.equal(s.provider, 'none');
  assert.equal(s.trialEnd, T + 30 * DAY_MS);
  extendTrial(s, { table, at: T + DAY_MS });
  assert.equal(s.trialEnd, T + 44 * DAY_MS);
  assert.throws(() => extendTrial(s, { table, at: T + 2 * DAY_MS }), code('E_TRIAL'));
});

test('applySnapshot: eski olay yok sayılır, geçersiz geçiş fırlatmaz', () => {
  const s = activeYearly();
  assert.equal(applySnapshot(s, { status: 'past_due' }, { at: T + 10, occurredAt: T + 10 }).applied, true);
  assert.equal(s.status, 'past_due');
  assert.deepEqual(applySnapshot(s, { status: 'active' }, { at: T + 11, occurredAt: T + 5 }), { applied: false, reason: 'stale' });
  assert.equal(s.status, 'past_due');
  transition(s, 'canceled', { at: T + 12, reason: 'x' });
  const r = applySnapshot(s, { status: 'active' }, { at: T + 13, occurredAt: T + 13 });
  assert.equal(r.applied, false);
  assert.equal(s.status, 'canceled');
});

test('applySnapshot: yeni dönem yenileme onayı kaydını sıfırlar; planlı iptal işaretlenir', () => {
  const s = activeYearly({ renewal: { periodEnd: addMonths(T, 12), decision: 'granted' } });
  applySnapshot(s, { periodEnd: addMonths(T, 24), cancelAt: null }, { at: T });
  assert.equal(s.renewal, null);
  applySnapshot(s, { cancelAt: addMonths(T, 24) }, { at: T });
  assert.equal(s.cancelAtPeriodEnd, true);
});

test('yetki özeti: deneme, etkin, ödeme gecikmesi süresi, iptal', () => {
  const trial = startTrial({ userId: 'u', table, at: T });
  assert.equal(entitlementFor(trial, { now: T, policy }).plan, 'pro');
  assert.equal(entitlementFor(trial, { now: T + 31 * DAY_MS, policy }).active, false);
  const s = activeYearly();
  assert.equal(entitlementFor(s, { now: T + DAY_MS, policy }).active, true);
  transition(s, 'past_due', { at: T + 2 * DAY_MS, reason: 'f' });
  assert.equal(entitlementFor(s, { now: T + 8 * DAY_MS, policy }).active, true);
  assert.equal(entitlementFor(s, { now: T + 10 * DAY_MS, policy }).active, false);
  // dönem sonu iptali: gecikme payı (1 gün) yok, accessUntil ile aynı an; iptal edilmemişte pay sürer
  for (const iptal of [true, false]) {
    const c = activeYearly(); c.cancelAtPeriodEnd = iptal;
    for (const now of [c.periodEnd - 1, c.periodEnd, c.periodEnd + DAY_MS - 1, c.periodEnd + DAY_MS]) { const x = entitlementFor(c, { now, policy }); assert.equal(x.active, now < x.accessUntil, `${iptal} ${now - c.periodEnd}`); }
  }
  const team = activeYearly({ plan: 'team', seats: 4 });
  const e = entitlementFor(team, { now: T, policy });
  assert.equal(e.plan, 'pro');
  assert.equal(e.sourcePlan, 'team');
  assert.equal(e.seats, 4);
  assert.equal(entitlementFor(null, { now: T, policy }).active, false);
});

// ── yenileme onayı (md. 13) ──

test('aylık plan ve dönem sonu iptali olan yıllık plan onay istemez', () => {
  assert.equal(requiresRenewalConsent(activeYearly()), true);
  assert.equal(requiresRenewalConsent(activeYearly({ interval: 'monthly' })), false);
  assert.equal(requiresRenewalConsent(activeYearly({ cancelAtPeriodEnd: true })), false);
  assert.equal(requiresRenewalConsent(activeYearly({ provider: 'none' })), false);
});

test('onay takvimi: istek T-30, hatırlatma T-7, son gün T-2; sessizlik onay sayılmaz', () => {
  const s = activeYearly();
  const sch = renewalSchedule(s, policy);
  assert.equal(sch.periodEnd - sch.requestAt, 30 * DAY_MS);
  assert.deepEqual(dueRenewalActions(s, { now: sch.requestAt - 1, policy }), []);
  const a1 = dueRenewalActions(s, { now: sch.requestAt, policy, renewalPrice: 104900 });
  assert.equal(a1[0].action, 'request');
  assert.equal(a1[0].renewalPrice, 104900);
  assert.deepEqual(dueRenewalActions(s, { now: sch.requestAt + DAY_MS, policy }), []);
  assert.equal(dueRenewalActions(s, { now: sch.reminderAt, policy })[0].action, 'remind');
  assert.deepEqual(dueRenewalActions(s, { now: sch.reminderAt + 1, policy }), []);
  const a3 = dueRenewalActions(s, { now: sch.deadline, policy });
  assert.equal(a3[0].action, 'expire');
  assert.equal(s.renewal.decision, 'expired');
  assert.deepEqual(s.renewal.evidence.map((e) => e.kind), ['requested', 'reminded', 'deadline_passed']);
  assert.throws(() => recordRenewalDecision(s, { decision: 'grant', now: sch.deadline + 1, policy }), code('E_CONSENT_LATE'));
});

test('onay verilince süre dolumu tetiklenmez; kanıt metin sürümüyle saklanır', () => {
  const s = activeYearly();
  const sch = renewalSchedule(s, policy);
  assert.throws(() => recordRenewalDecision(s, { decision: 'grant', now: sch.requestAt - 1, policy }), code('E_CONSENT_EARLY'));
  dueRenewalActions(s, { now: sch.requestAt, policy });
  assert.throws(() => recordRenewalDecision(s, { decision: 'grant', now: sch.requestAt + 1, policy, textVersion: 'eski/0' }), code('E_CONSENT_TEXT'));
  const r = recordRenewalDecision(s, { decision: 'grant', now: sch.requestAt + 1, policy, textVersion: policy.consentTextVersion, channel: 'account' });
  assert.equal(r.decision, 'granted');
  assert.deepEqual(dueRenewalActions(s, { now: sch.deadline + 1, policy }), []);
  assert.equal(r.evidence.at(-1).textVersion, policy.consentTextVersion);
  assert.throws(() => recordRenewalDecision(activeYearly({ interval: 'monthly' }), { decision: 'grant', now: T, policy }), code('E_CONSENT'));
  assert.throws(() => recordRenewalDecision(s, { decision: 'belki', now: sch.requestAt + 2, policy }), code('E_CONSENT'));
});

// ── kısmi iade ──

test('orantılı iade: kullanılmayan tam günler, kuruş müşteri lehine', () => {
  const pay = { amount: 4899900, periodStart: T, periodEnd: T + 365 * DAY_MS };
  const r = computeRefund(pay, { now: T + 100 * DAY_MS, policy });
  assert.equal(r.rule, 'prorata');
  assert.equal(r.totalDays, 365);
  assert.equal(r.unusedDays, 265);
  assert.equal(r.amount, 4899900 - Math.ceil((4899900 * 100) / 365));
  // Gün içinde kısmi kullanım tam gün sayılır
  assert.equal(computeRefund(pay, { now: T + 100 * DAY_MS + 1, policy }).unusedDays, 264);
  // Önceki iade düşülür, negatif olmaz
  assert.equal(computeRefund(pay, { now: T + 100 * DAY_MS, alreadyRefunded: 4899900, policy }).amount, 0);
  assert.equal(computeRefund(pay, { now: T + 400 * DAY_MS, policy }).amount, 0);
  assert.equal(computeRefund(pay, { now: T, policy }).amount, 4899900);
});

test('tam iade penceresi ve iade kapalı politika', () => {
  const pay = { amount: 164900, periodStart: T, periodEnd: addMonths(T, 1), paidAt: T };
  assert.equal(computeRefund(pay, { now: T + DAY_MS, policy: { ...policy, fullRefundDays: 3 } }).rule, 'full_window');
  assert.equal(computeRefund(pay, { now: T + DAY_MS, policy: { ...policy, refundPolicy: 'none' } }).amount, 0);
  assert.throws(() => computeRefund({ amount: 10 }, { now: T, policy }), code('E_REFUND'));
  assert.equal(validateRefundAmount(100, { paid: 164900 }), 100);
  assert.throws(() => validateRefundAmount(164901, { paid: 164900 }), code('E_REFUND'));
  assert.throws(() => validateRefundAmount(100, { paid: 164900, alreadyRefunded: 164850 }), code('E_REFUND'));
  assert.throws(() => validateRefundAmount(1.5, { paid: 164900 }), code('E_REFUND'));
});

// ── e-Arşiv / e-Fatura ──

test('TCKN ve VKN sağlama denetimi', () => {
  assert.equal(isValidTckn('10000000146'), true);
  assert.equal(isValidTckn('10000000145'), false);
  assert.equal(isValidTckn('01234567890'), false);
  assert.equal(isValidVkn('1234567890'), true);
  assert.equal(isValidVkn('1234567891'), false);
  assert.doesNotThrow(() => validateBuyer({ type: 'individual', name: 'Ad Soyad' }));
  assert.doesNotThrow(() => validateBuyer({ type: 'individual', name: 'Ad Soyad', taxId: PLACEHOLDER_TCKN }));
  assert.throws(() => validateBuyer({ type: 'individual', name: 'Ad Soyad', taxId: '12345678901' }), code('E_BUYER'));
  assert.throws(() => validateBuyer({ type: 'company', name: 'Örnek A.Ş.', taxId: '1234567890' }), code('E_BUYER'));
  assert.throws(() => validateBuyer({ type: 'company', name: 'X', taxId: '1234567890', taxOffice: 'Çankaya' }), code('E_BUYER'));
});

test('belge taslağı: KDV ayrımı, internet satışı bilgisi, yer tutucu TCKN', () => {
  const d = buildInvoiceDraft({
    payment: { id: 'pay_1', amount: 164900, currency: 'TRY', paidAt: T, periodStart: T, periodEnd: addMonths(T, 1) },
    sub: { plan: 'standard', interval: 'monthly', seats: 1 },
    buyer: { type: 'individual', name: 'Ad Soyad' }, vatRate: 0.2, kind: 'e-arsiv',
  });
  assert.deepEqual(d.totals, { net: 137417, vat: 27483, gross: 164900 });
  assert.equal(d.buyer.taxId, PLACEHOLDER_TCKN);
  assert.equal(d.scenario, 'EARSIVFATURA');
  assert.equal(d.internetSale.paymentAgent, 'iyzico');
  assert.throws(() => buildInvoiceDraft({ payment: { id: 'p', amount: 1, currency: 'USD' }, sub: {}, buyer: { name: 'Ad Soyad' }, vatRate: 0.2, kind: 'e-arsiv' }), code('E_INVOICE'));
  const r = buildRefundDraft({ original: { documentId: 'doc_1', kind: 'e-arsiv' }, refund: { id: 'ref_1', paymentId: 'pay_1', amount: 60000 }, vatRate: 0.2 });
  assert.equal(r.totals.net + r.totals.vat, 60000);
  assert.equal(r.type, 'IADE');
});

test('belge türü seçimi: e-Fatura kayıtlı kurum, bireysel e-Arşiv, Paddle atlanır, profil yoksa bekler', async () => {
  const provider = new MemoryInvoiceProvider({ eInvoiceTaxpayers: ['1234567890'] });
  const sub = { plan: 'pro', interval: 'yearly', seats: 1 };
  const pay = { id: 'p1', amount: 4899900, currency: 'TRY', provider: 'iyzico', paidAt: T };
  const company = { type: 'company', name: 'Örnek Elektrik A.Ş.', taxId: '1234567890', taxOffice: 'Çankaya' };
  assert.equal((await issueInvoiceForPayment({ provider, payment: pay, sub, buyer: company, vatRate: 0.2 })).kind, 'e-fatura');
  const ind = await issueInvoiceForPayment({ provider, payment: { ...pay, id: 'p2' }, sub, buyer: { type: 'individual', name: 'Ad Soyad' }, vatRate: 0.2 });
  assert.equal(ind.kind, 'e-arsiv');
  assert.match(ind.number, /^VCA2026\d{9}$/);
  assert.equal((await issueInvoiceForPayment({ provider, payment: { ...pay, provider: 'paddle', currency: 'USD' }, sub, buyer: company, vatRate: 0.2 })).status, 'skipped');
  assert.equal((await issueInvoiceForPayment({ provider, payment: pay, sub, buyer: null, vatRate: 0.2 })).status, 'pending_profile');
  assert.throws(() => assertInvoiceProvider({ name: 'x', issue() {} }), code('E_INVOICE_PROVIDER'));
  assert.doesNotThrow(() => assertInvoiceProvider(provider));
  const c = await provider.cancel(ind.documentId, 'test');
  assert.equal(c.ok, true);
});

test('tutar biçimleri ve ay ekleme', () => {
  assert.equal(minorToDecimal(164900), '1649.00');
  assert.equal(minorToDecimal(5), '0.05');
  assert.equal(decimalToMinor('1649.0'), 164900);
  assert.equal(decimalToMinor(1649), 164900);
  assert.equal(decimalToMinor('48,99'), 4899);
  assert.throws(() => decimalToMinor('abc'), code('E_AMOUNT'));
  assert.equal(new Date(addMonths(Date.parse('2027-01-31T00:00:00Z'), 1)).toISOString(), '2027-02-28T00:00:00.000Z');
});
