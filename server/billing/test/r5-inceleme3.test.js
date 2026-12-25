// Üçüncü bağımsız inceleme: ödemesinden önce gelen iade / ters ibraz ve sağlayıcının kabul etmediği iptalden sonra çekilen yenileme. Ağ yok.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeService, fixtureText, TEST_ENV } from './helpers.js';
import { signPaddle } from '../src/webhooks/paddle.js';

const USER = 'u_paddle_1', T = Date.parse('2027-01-10T10:00:05Z'), DAY = 86400000;
const SUB = JSON.parse(fixtureText('paddle/subscription.created.json')).data, TXN = JSON.parse(fixtureText('paddle/transaction.completed.json')).data;
const iso = (t) => new Date(t).toISOString();
let n = 0;

function world(cancel = { json: { data: { status: 'canceled' } } }) {
  const c = makeService({ now: T, policy: { resyncFromApi: false }, routes: { [`POST /subscriptions/${SUB.id}/cancel`]: cancel, [`GET /subscriptions/${SUB.id}`]: { json: { data: SUB } } } });
  c.send = (name, mutate, id = `evt_inc3_${++n}`) => {
    const o = JSON.parse(fixtureText(`paddle/${name}.json`));
    Object.assign(o, { event_id: id, occurred_at: iso(c.clock.t) });
    mutate?.(o);
    const raw = JSON.stringify(o);
    return c.service.handleWebhook('paddle', Buffer.from(raw), { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(c.clock.t / 1000)) });
  };
  c.sub = async () => (await c.store.findSubscriptionsByUser(USER))[0];
  c.audits = async (k) => (await c.store.listAudit()).filter((a) => a.kind === k).length;
  return c;
}

test('ödeme bildiriminden önce gelen iade ve ters ibraz kaybolmaz: 503 döner, yinelenince işlenir', async () => {
  for (const [action, status] of [['refund', 'active'], ['chargeback', 'canceled']]) {
    const c = world();
    const adj = (o) => { Object.assign(o.data, { id: 'adj_erken', action, status: 'approved', transaction_id: TXN.id, subscription_id: SUB.id }); o.data.totals.total = TXN.details.totals.grand_total; };
    await c.send('subscription.created');
    await assert.rejects(c.send('adjustment.updated', adj, 'evt_erken'), (e) => e.code === 'E_RETRY' && e.status === 503);
    await c.send('transaction.completed');
    await c.send('adjustment.updated', adj, 'evt_erken');
    const sub = await c.sub();
    assert.equal(sub.status, status);
    const r = await c.service.refund({ actor: { userId: 'a', isAdmin: true }, subscriptionId: sub.id, mode: 'full', idempotencyKey: 'k' });
    assert.deepEqual([r.status, r.amount], ['skipped', 0], `${action}: aynı para ikinci kez iade edilmez`);
  }
  // abonelik dışı işlemin iadesi sonsuza dek yinelenmez
  const r = await world().send('adjustment.updated', (o) => { Object.assign(o.data, { transaction_id: 'txn_baska', subscription_id: null }); });
  assert.equal(r.status, 200);
});

test('sağlayıcı iptali kabul etmeden yeni dönemi çekerse yönetici denetimde görür; ödenen dönem kullanılır, iptal yinelenir', async () => {
  const c = world({ status: 400, json: { error: { code: 'subscription_locked_renewal' } } });
  await c.send('subscription.created');
  await c.send('transaction.completed');
  const sub = await c.sub(), end = sub.periodEnd;
  c.clock.t = end - 10 * 60000;
  assert.equal((await c.service.cancel({ actor: { userId: USER }, subscriptionId: sub.id })).providerSync, 'pending');
  // önceki dönemin geciken ödeme bildirimi uyarı doğurmaz
  await c.send('transaction.completed', (o) => { o.data.id = 'txn_eski'; });
  assert.equal(await c.audits('payment_after_cancel'), 0);
  c.clock.t = end + 30000;
  await c.send('transaction.completed', (o) => { o.data.id = 'txn_yeni'; o.data.billing_period = { starts_at: iso(end), ends_at: iso(end + 365 * DAY) }; });
  assert.equal(await c.audits('payment_after_cancel'), 1);
  c.fetch.routes[`POST /subscriptions/${SUB.id}/cancel`] = { json: { data: { status: 'active' } } };
  await c.service.runDueJobs();
  const s = await c.sub();
  assert.deepEqual([s.status, s.cancelAtPeriodEnd, s.providerCancelPending, s.periodEnd], ['active', true, null, end + 365 * DAY]);
});
