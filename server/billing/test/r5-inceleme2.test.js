// İkinci bağımsız inceleme: kart değişikliği işlemi, sırasız "past_due", kaçırılan ödeme bildirimi ve reddedilen iade. Ağ yok.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeService, fixtureText, TEST_ENV } from './helpers.js';
import { signPaddle } from '../src/webhooks/paddle.js';

const USER = 'u_paddle_1', T = Date.parse('2027-01-10T10:00:05Z'), DAY = 86400000;
const LIVE = JSON.parse(fixtureText('paddle/subscription.created.json')).data;
const iso = (t) => new Date(t).toISOString();
let n = 0;

async function paidSub({ resync = false } = {}) {
  const live = structuredClone(LIVE);
  const c = makeService({ now: T, policy: { resyncFromApi: resync }, routes: {
    [`GET /subscriptions/${LIVE.id}`]: () => ({ json: { data: live } }),
    [`POST /subscriptions/${LIVE.id}/cancel`]: { json: { data: { status: 'canceled' } } },
    'POST /adjustments': { json: { data: { id: 'adj_1', status: 'pending_approval' } } },
  } });
  c.live = live;
  c.send = (name, mutate) => {
    const o = JSON.parse(fixtureText(`paddle/${name}.json`));
    Object.assign(o, { event_id: `evt_inc2_${++n}`, occurred_at: iso(c.clock.t) });
    mutate?.(o);
    const raw = JSON.stringify(o);
    return c.service.handleWebhook('paddle', Buffer.from(raw), { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(c.clock.t / 1000)) });
  };
  c.sub = async () => (await c.store.findSubscriptionsByUser(USER))[0];
  c.kinds = async (k) => (await c.store.listOutbox()).filter((m) => m.kind === k).length;
  c.audits = async (k) => (await c.store.listAudit()).filter((a) => a.kind === k).length;
  c.cancels = () => c.fetch.calls.filter((x) => x.key.endsWith('/cancel')).length;
  await c.send('subscription.created');
  await c.send('transaction.completed');
  assert.equal((await c.sub()).status, 'active');
  c.clock.t += 30 * DAY;
  return c;
}
const pastDue = (o) => { o.event_type = 'subscription.past_due'; o.data.status = 'past_due'; };
const cardChange = (o) => { Object.assign(o.data, { id: 'txn_kart', origin: 'subscription_payment_method_change', billing_period: null }); Object.assign(o.data.details.totals, { total: '0', grand_total: '0' }); };

test('kart değiştirme işlemi ödeme sayılmaz: makbuz gitmez, hemen iptalde iade gerçek ödemeden hesaplanır', async () => {
  const c = await paidSub(), sub = await c.sub(), pay = (await c.store.listPayments(sub.id))[0];
  await c.send('transaction.completed', cardChange);
  assert.equal((await c.store.listPayments(sub.id)).length, 1);
  assert.equal(await c.kinds('payment_receipt'), 1);
  c.clock.t = pay.periodStart + 100 * DAY;
  const r = await c.service.cancel({ actor: { userId: USER }, subscriptionId: sub.id, when: 'now' });
  // el hesabı: 365 günün 100 günü kullanıldı, kullanılan pay yukarı yuvarlanır
  assert.deepEqual([r.refund.paymentId, r.refund.amount], [pay.id, pay.amount - Math.ceil((pay.amount * 100) / 365)]);
});

test('reddedilen yeni kart ya da ek işlem, sağlayıcıda etkin olan aboneliği gecikmeye düşürmez ve iptal ettirmez', async () => {
  const c = await paidSub();
  await c.send('transaction.payment_failed', cardChange);
  assert.equal((await c.sub()).status, 'active', 'yeniden okuma kapalıyken de');
  const d = await paidSub({ resync: true });
  await d.send('transaction.payment_failed', (o) => { o.data.origin = 'subscription_charge'; });
  assert.equal(await d.audits('payment_failed_unconfirmed'), 1);
  d.clock.t += 15 * DAY;
  await d.service.runDueJobs();
  assert.deepEqual([(await d.sub()).status, d.cancels(), await d.kinds('payment_failed')], ['active', 0, 0]);
});

test('ödenemeyen yenileme: olaylar hangi sırayla gelirse gelsin müşteri tam bir kez uyarılır', async () => {
  for (const order of [['s', 'p'], ['p', 's']]) for (const resync of [false, true]) {
    const c = await paidSub({ resync });
    c.live.status = 'past_due';
    for (const x of order) await (x === 's' ? c.send('subscription.created', pastDue) : c.send('transaction.payment_failed'));
    assert.deepEqual([(await c.sub()).status, await c.kinds('payment_failed')], ['past_due', 1], `${order} ${resync}`);
  }
});

test('ödeme bildirimi kaçtıysa gecikme iptalinden önce sağlayıcı okunur; ulaşılamazsa iptal ertelenir, gerçekten ödenmediyse iptal edilir', async () => {
  const late = async () => {
    const c = await paidSub({ resync: true });
    c.live.status = 'past_due';
    await c.send('subscription.created', pastDue);
    c.clock.t += 15 * DAY;
    return c;
  };
  const paid = await late();
  paid.live.status = 'active';
  await paid.service.runDueJobs();
  assert.deepEqual([(await paid.sub()).status, paid.cancels()], ['active', 0]);

  const down = await late();
  const route = down.fetch.routes[`GET /subscriptions/${LIVE.id}`];
  down.fetch.routes[`GET /subscriptions/${LIVE.id}`] = { status: 503, json: {} };
  await down.service.runDueJobs();
  assert.deepEqual([(await down.sub()).status, down.cancels(), await down.audits('resync_failed')], ['past_due', 0, 1]);
  down.fetch.routes[`GET /subscriptions/${LIVE.id}`] = route;
  await down.service.runDueJobs();
  assert.deepEqual([(await down.sub()).status, down.cancels()], ['canceled', 1]);
});

test('sağlayıcının reddettiği iade denetime yazılır ve aynı anahtarla yineleme güncel sonucu döner', async () => {
  const c = await paidSub(), sub = await c.sub(), pay = (await c.store.listPayments(sub.id))[0];
  const refund = () => c.service.refund({ actor: { userId: 'a', isAdmin: true }, subscriptionId: sub.id, mode: 'amount', amount: 100, idempotencyKey: 'k1' });
  assert.equal((await refund()).status, 'pending');
  await c.send('adjustment.updated', (o) => { Object.assign(o.data, { id: 'adj_1', action: 'refund', status: 'rejected', transaction_id: pay.providerPaymentId }); o.data.totals.total = '100'; });
  assert.equal(await c.audits('refund_rejected'), 1);
  const again = await refund();
  assert.deepEqual([again.status, again.replayed], ['rejected', true]);
  assert.equal(c.fetch.calls.filter((x) => x.key === 'POST /adjustments').length, 1);
});

test('ödenmeyen aboneliği Paddle kendisi bitirmiş ve bildirimi kaçmışsa müşteri "sona erdi" iletisini bir kez alır', async () => {
  const c = await paidSub({ resync: true });
  c.live.status = 'past_due';
  await c.send('subscription.created', pastDue);
  c.clock.t += 15 * DAY;
  c.live.status = 'canceled';
  const s = await c.service.runDueJobs();
  await c.service.runDueJobs();
  await c.send('subscription.created', (o) => { o.event_type = 'subscription.canceled'; o.data.status = 'canceled'; });
  assert.deepEqual([(await c.sub()).status, s.dunningCanceled, await c.kinds('payment_failed'), await c.kinds('subscription_ended_unpaid'), c.cancels()], ['canceled', 1, 1, 1, 0]);
});

test('yeniden okuma kapalı: yenileme ödendikten sonra gelen eski "past_due" durumu bozmaz, ikinci uyarı göndermez', async () => {
  const c = await paidSub(), end = (await c.sub()).periodEnd;
  c.clock.t = end + 60000;
  await c.send('transaction.payment_failed', (o) => { o.occurred_at = iso(end + 1000); });
  await c.send('transaction.completed', (o) => { o.occurred_at = iso(end + 30000); o.data.id = 'txn_yeni'; o.data.billing_period = { starts_at: iso(end), ends_at: iso(end + 365 * DAY) }; });
  await c.send('subscription.created', (o) => { pastDue(o); o.occurred_at = iso(end + 1500); });
  let s = await c.sub();
  assert.deepEqual([s.status, s.periodEnd, await c.kinds('payment_failed'), await c.audits('past_due_stale')], ['active', end + 365 * DAY, 1, 1]);
  // ödemeden SONRAKİ gerçek gecikme uygulanır ve müşteri uyarılır
  c.clock.t += DAY;
  await c.send('subscription.created', pastDue);
  s = await c.sub();
  assert.deepEqual([s.status, await c.kinds('payment_failed')], ['past_due', 2]);
  // dönemi karşılamayan ödeme (ek ücret) gecikmeyi örtmez
  const d = await paidSub(), bitis = (await d.sub()).periodEnd;
  d.clock.t = bitis + 60000;
  await d.send('transaction.completed', (o) => { o.occurred_at = iso(bitis + 30000); Object.assign(o.data, { id: 'txn_ek', origin: 'subscription_charge', billing_period: null }); });
  await d.send('subscription.created', (o) => { pastDue(o); o.occurred_at = iso(bitis + 1500); });
  assert.deepEqual([(await d.sub()).status, await d.kinds('payment_failed')], ['past_due', 1]);
});
