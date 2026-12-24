// İnceleme turunda bulunan kusurlar: sırasız iade bildirimi, koltuk üst sınırı, onay metni sürümü, döküm, günlük. Ağ yok.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeService, fixtureText, TEST_ENV } from './helpers.js';
import { signPaddle } from '../src/webhooks/paddle.js';
import { quote, loadPriceTable, MAX_SEATS } from '../src/prices.js';
import { recordRenewalDecision } from '../src/renewal.js';
import { createBillingHandler } from '../src/http.js';

const USER = 'u_paddle_1', T = Date.parse('2027-01-10T10:00:05Z');
const code = (c) => (e) => e.code === c;
let n = 0;
function deliver(c, name, mutate) {
  const o = JSON.parse(fixtureText(`paddle/${name}.json`));
  o.event_id = `evt_inc_${++n}`;
  mutate?.(o);
  const raw = JSON.stringify(o);
  return c.service.handleWebhook('paddle', Buffer.from(raw), { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(c.clock.t / 1000)) });
}

test('Paddle iadesi: geciken "bekliyor" bildirimi sonuçlanmış iadeyi geri açmaz; dökümde iade ve onay kanıtı var', async () => {
  const c = makeService({ now: T });
  await deliver(c, 'subscription.created');
  await deliver(c, 'transaction.completed');
  const pay = (await c.store.listPayments((await c.store.findSubscriptionsByUser(USER))[0].id))[0];
  const adj = (id, status) => deliver(c, 'adjustment.updated', (o) => { Object.assign(o.data, { id, action: 'refund', status, transaction_id: pay.providerPaymentId }); o.data.totals.total = '1000'; });
  const status = async () => (await c.store.listRefunds(pay.id)).map((r) => r.status);
  await adj('adj_1', 'approved');
  assert.deepEqual(await status(), ['completed']);
  await adj('adj_1', 'pending_approval');
  assert.deepEqual(await status(), ['completed']);
  await adj('adj_2', 'pending_approval');
  await adj('adj_2', 'rejected');
  await adj('adj_2', 'pending_approval');
  assert.deepEqual(await status(), ['completed', 'rejected']);
  const x = await c.service.exportUser(USER);
  assert.deepEqual(x.refunds.map((r) => [r.amount, r.status]), [[1000, 'completed'], [1000, 'rejected']]);
  assert.ok('renewal' in x.subscriptions[0]);
});

test('koltuk üst sınırı: etkinleşemeyecek sipariş satılmaz', () => {
  const table = loadPriceTable(), q = (seats) => quote(table, { plan: 'team', interval: 'yearly', currency: 'USD', seats });
  assert.equal(q(MAX_SEATS).seats, MAX_SEATS);
  for (const s of [MAX_SEATS + 1, 1e15, Infinity]) assert.throws(() => q(s), code('E_SEATS'), String(s));
});

test('yenileme onayı metin sürümü olmadan kanıta yazılmaz; ret sürüm istemez', () => {
  const { config: { policy } } = makeService();
  const sub = () => ({ id: 's', provider: 'paddle', interval: 'yearly', status: 'active', periodEnd: T + 10 * 86400000 });
  assert.throws(() => recordRenewalDecision(sub(), { decision: 'grant', now: T, policy }), code('E_CONSENT_TEXT'));
  assert.equal(recordRenewalDecision(sub(), { decision: 'grant', now: T, policy, textVersion: policy.consentTextVersion }).decision, 'granted');
  assert.equal(recordRenewalDecision(sub(), { decision: 'decline', now: T, policy }).decision, 'declined');
});

test('beklenmeyen hata 500 döner, ayrıntı sızmaz ama günlüğe yazılır', async () => {
  const c = makeService(), lines = [];
  c.service.subscriptionsFor = async () => { throw new Error('iç ayrıntı'); };
  const h = createBillingHandler(c.service, { authenticate: async () => ({ userId: 'u' }), log: (...a) => lines.push(a.join(' ')) });
  const s = http.createServer(h);
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
  try {
    const r = await fetch(`http://127.0.0.1:${s.address().port}/billing/me`);
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { error: 'E_INTERNAL' });
    assert.match(lines.join('\n'), /\/billing\/me .*iç ayrıntı/);
  } finally { s.closeAllConnections(); s.close(); }
});

const cancelRoute = { [`POST /subscriptions/${JSON.parse(fixtureText('paddle/subscription.created.json')).data.id}/cancel`]: { json: { data: { status: 'canceled' } } } };
async function paidSub() {
  const c = makeService({ now: T, routes: { ...cancelRoute } });
  await deliver(c, 'subscription.created');
  await deliver(c, 'transaction.completed');
  c.sub = async () => (await c.store.findSubscriptionsByUser(USER))[0];
  c.pay = (await c.store.listPayments((await c.sub()).id))[0];
  c.refunds = async () => (await c.store.listRefunds(c.pay.id)).map((r) => [r.rule, r.amount, r.status]);
  c.chargeback = (status, type = 'adjustment.updated') => deliver(c, 'adjustment.updated', (o) => { o.event_type = type; Object.assign(o.data, { id: 'adj_cb', action: 'chargeback', status, transaction_id: c.pay.providerPaymentId }); o.data.totals.total = String(c.pay.amount); });
  c.refund = (mode, key, amount) => c.service.refund({ actor: { userId: 'a', isAdmin: true }, subscriptionId: c.pay.subscriptionId, mode, amount, idempotencyKey: key });
  return c;
}

test('ters ibraz iade kaydına bir kez işlenir: aynı ödeme yeniden iade edilemez', async () => {
  const c = await paidSub();
  await c.chargeback('approved', 'adjustment.created');
  await c.chargeback('approved');
  assert.deepEqual(await c.refunds(), [['chargeback', c.pay.amount, 'completed']]);
  assert.equal((await c.sub()).status, 'canceled');
  assert.equal((await c.refund('full', 'cb-sonrasi')).status, 'skipped');
  await assert.rejects(c.refund('amount', 'cb-sonrasi-2', 100), code('E_REFUND'));
  assert.equal(c.fetch.calls.filter((x) => x.key === 'POST /adjustments').length, 0);
});

test('reddedilen ya da geri çevrilen ters ibraz aboneliği bitirmez ve iade hakkını azaltmaz (sırasız gelse de)', async () => {
  for (const status of ['rejected', 'reversed']) {
    const c = await paidSub();
    await c.chargeback(status);
    await c.chargeback('approved', 'adjustment.created'); // geciken ilk bildirim
    assert.equal((await c.sub()).status, 'active', status);
    assert.deepEqual(await c.refunds(), [['chargeback', c.pay.amount, 'rejected']]);
  }
  const c = await paidSub();
  await c.chargeback('approved', 'adjustment.created');
  await c.chargeback('reversed');
  assert.deepEqual(await c.refunds(), [['chargeback', c.pay.amount, 'rejected']], 'para geri geldi: tutar yeniden iade edilebilir');
});

test('gecikmedeki abonelikte yinelenen başarısızlığın zamanı saklanır: aradaki eski ödeme bildirimi aboneliği açmaz', async () => {
  const c = await paidSub(), day = (d) => `2028-01-${d}T10:00:00Z`;
  const send = (name, d, id) => { c.clock.t = Date.parse(day(d)) + 1000; return deliver(c, name, (o) => { o.occurred_at = day(d); if (id) o.data.id = id; }); };
  await send('transaction.payment_failed', 11);
  await send('transaction.payment_failed', 14);
  assert.equal((await c.sub()).lastFailedAt, Date.parse(day(14)));
  c.clock.t = Date.parse(day(15));
  await deliver(c, 'transaction.completed', (o) => { o.occurred_at = day(12); o.data.id = 'txn_gec'; });
  assert.equal((await c.sub()).status, 'past_due');
});

test('iade varsayılan olarak en yeni dönemin ödemesindendir; geciken eski dönem bildirimi onun yerine geçmez', async () => {
  const c = await paidSub();
  c.clock.t += 60_000;
  await deliver(c, 'transaction.completed', (o) => { o.data.id = 'txn_eski'; o.data.billing_period = { starts_at: '2026-01-10T10:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z' }; });
  c.fetch.routes['POST /adjustments'] = { json: { data: { id: 'adj_yeni', status: 'pending_approval' } } };
  c.clock.t = c.pay.periodStart + 100 * 86400000;
  const r = await c.refund('policy', 'donem-1');
  assert.equal(r.paymentId, c.pay.id);
  // el hesabı: 365 günlük dönemin 100 günü kullanıldı; kullanılan pay yukarı yuvarlanır
  assert.equal(r.amount, c.pay.amount - Math.ceil((c.pay.amount * 100) / 365));
});
