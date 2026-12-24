// Zamanlanmış işler: deneme bitişi ve yıllık yenileme onayı (md. 13) hizmet üzerinden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeService, fixtureText, TEST_ENV } from './helpers.js';
import { signPaddle } from '../src/webhooks/paddle.js';
import { DAY_MS } from '../src/util.js';

const code = (c) => (e) => e.code === c;
const CANCEL = 'POST /subscriptions/sub_01jvctest0000000000000001/cancel';

async function yearlyPaddle() {
  const ctx = makeService({ now: Date.parse('2027-01-10T10:00:05Z'), routes: { [CANCEL]: { json: { data: {} } } } });
  for (const name of ['subscription.created', 'transaction.completed']) {
    const raw = fixtureText(`paddle/${name}.json`);
    await ctx.service.handleWebhook('paddle', raw, { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(ctx.clock.t / 1000)) });
  }
  const [sub] = await ctx.store.findSubscriptionsByUser('u_paddle_1');
  return { ...ctx, sub };
}

const kinds = async (store) => (await store.listOutbox()).map((m) => m.kind);

test('deneme süresi dolunca canceled; deneme ikinci kez başlatılamaz', async () => {
  const { service, store, clock } = makeService();
  const t = await service.startTrial('u1');
  await assert.rejects(service.startTrial('u1'), code('E_EXISTS'));
  clock.t += 29 * DAY_MS;
  assert.equal((await service.runDueJobs()).trialExpired, 0);
  await service.extendTrial('u1');
  clock.t += 2 * DAY_MS;
  assert.equal((await service.runDueJobs()).trialExpired, 0, 'uzatma işledi');
  clock.t += 13 * DAY_MS;
  assert.equal((await service.runDueJobs()).trialExpired, 1);
  assert.equal((await store.getSubscription(t.id)).status, 'canceled');
  assert.ok((await kinds(store)).includes('trial_expired'));
  await assert.rejects(service.startTrial('u1'), code('E_TRIAL_USED'));
  assert.equal((await service.entitlement('u1')).active, false);
});

test('yıllık plan: onay gelmezse sağlayıcı yeni dönemi tahsil etmeden abonelik dönem sonunda biter', async () => {
  const { service, store, clock, sub, fetch } = await yearlyPaddle();
  const end = sub.periodEnd;
  clock.t = end - 31 * DAY_MS;
  await service.runDueJobs();
  assert.ok(!(await kinds(store)).includes('renewal_consent_request'));
  clock.t = end - 30 * DAY_MS;
  let sum = await service.runDueJobs();
  assert.equal(sum.consentRequested, 1);
  const req = (await store.listOutbox()).find((m) => m.kind === 'renewal_consent_request');
  assert.equal(req.data.renewalPrice, 104900, 'yeni dönem fiyatı bildirimde');
  assert.equal(req.data.deadline, end - 2 * DAY_MS);
  clock.t = end - 7 * DAY_MS;
  sum = await service.runDueJobs();
  assert.equal(sum.consentReminded, 1);
  clock.t = end - 2 * DAY_MS;
  sum = await service.runDueJobs();
  assert.equal(sum.consentExpired, 1);
  const s = await store.getSubscription(sub.id);
  assert.equal(s.cancelAtPeriodEnd, true);
  assert.equal(s.cancelReason, 'renewal_consent_missing');
  assert.deepEqual(fetch.calls.find((c) => c.key === CANCEL).body, { effective_from: 'next_billing_period' });
  assert.ok((await kinds(store)).includes('renewal_not_consented'));
  await assert.rejects(service.renewalDecision({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, decision: 'grant' }), code('E_CONSENT_LATE'));
  clock.t = end;
  assert.equal((await service.runDueJobs()).periodEnded, 1);
  assert.equal((await store.getSubscription(sub.id)).status, 'canceled');
});

test('yıllık plan: kullanıcı onay verirse iptal yok; yeni dönemde onay sıfırlanır', async () => {
  const { service, store, clock, sub, fetch } = await yearlyPaddle();
  const end = sub.periodEnd;
  clock.t = end - 20 * DAY_MS;
  await service.runDueJobs();
  const r = await service.renewalDecision({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, decision: 'grant', textVersion: 'yenileme-onayi/1' });
  assert.equal(r.renewal.decision, 'granted');
  assert.equal((await service.renewalDecision({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, decision: 'grant' })).unchanged, true);
  clock.t = end - DAY_MS;
  await service.runDueJobs();
  assert.equal(fetch.calls.filter((c) => c.key === CANCEL).length, 0);
  assert.equal((await store.getSubscription(sub.id)).cancelAtPeriodEnd, false);
  assert.ok((await kinds(store)).includes('renewal_consent_granted'));
  // Yenileme ödemesi gelir → yeni dönem, onay kaydı sıfır
  const raw = JSON.stringify({ ...JSON.parse(fixtureText('paddle/transaction.completed.json')), event_id: 'evt_renew2', data: { ...JSON.parse(fixtureText('paddle/transaction.completed.json')).data, id: 'txn_r2', billing_period: { starts_at: '2028-01-10T10:00:00.000Z', ends_at: '2029-01-10T10:00:00.000Z' } } });
  clock.t = end + 60_000;
  await service.handleWebhook('paddle', raw, { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(clock.t / 1000)) });
  const s = await store.getSubscription(sub.id);
  assert.equal(s.periodEnd, Date.parse('2029-01-10T10:00:00Z'));
  assert.equal(s.renewal, null);
  assert.equal(s.status, 'active');
});

test('yıllık plan: kullanıcı reddederse dönem sonu iptali hemen istenir', async () => {
  const { service, store, clock, sub, fetch } = await yearlyPaddle();
  clock.t = sub.periodEnd - 10 * DAY_MS;
  const r = await service.renewalDecision({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, decision: 'decline' });
  assert.equal(r.providerSync, 'done');
  assert.equal(fetch.calls.filter((c) => c.key === CANCEL).length, 1);
  const s = await store.getSubscription(sub.id);
  assert.equal(s.cancelAtPeriodEnd, true);
  assert.equal(s.cancelReason, 'renewal_declined');
  assert.equal(s.status, 'active');
});

test('aylık planda onay isteği gönderilmez', async () => {
  const { service, store, clock, sub } = await yearlyPaddle();
  const s = await store.getSubscription(sub.id);
  s.interval = 'monthly';
  await store.saveSubscription(s);
  clock.t = s.periodEnd - 3 * DAY_MS;
  const sum = await service.runDueJobs();
  assert.equal(sum.consentRequested + sum.consentExpired, 0);
  await assert.rejects(service.renewalDecision({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, decision: 'grant' }), code('E_CONSENT'));
});

test('eski olay kimlikleri saklama süresi sonunda budanır', async () => {
  const { service, store, clock } = await yearlyPaddle();
  assert.ok(await store.getEvent('paddle:evt_01jvctest0000000000000001'));
  clock.t += 91 * DAY_MS;
  await service.runDueJobs();
  assert.equal(await store.getEvent('paddle:evt_01jvctest0000000000000001'), undefined);
});
