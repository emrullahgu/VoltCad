// Paddle uçtan uca: örnek webhook yükleri imzalanıp hizmete verilir; Paddle API'si sahte fetch ile (ağ yok).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeService, fixture, fixtureText, TEST_ENV } from './helpers.js';
import { signPaddle } from '../src/webhooks/paddle.js';
import { DAY_MS } from '../src/util.js';

const code = (c) => (e) => e.code === c;
const SECRET = TEST_ENV.PADDLE_WEBHOOK_SECRET;

function deliver(service, clock, name, { mutate, at } = {}) {
  let raw = fixtureText(`paddle/${name}.json`);
  if (mutate) { const o = JSON.parse(raw); mutate(o); raw = JSON.stringify(o); }
  if (at != null) clock.t = at;
  const ts = Math.floor(clock.t / 1000);
  return service.handleWebhook('paddle', Buffer.from(raw), { 'paddle-signature': signPaddle(raw, SECRET, ts) });
}

const T_CREATED = Date.parse('2027-01-10T10:00:05Z');

async function activePaddle(opts = {}) {
  const ctx = makeService({ now: T_CREATED, ...opts });
  await deliver(ctx.service, ctx.clock, 'subscription.created');
  await deliver(ctx.service, ctx.clock, 'transaction.completed');
  const [sub] = await ctx.store.findSubscriptionsByUser('u_paddle_1');
  return { ...ctx, sub };
}

test('subscription.created + transaction.completed → etkin abonelik, ödeme kaydı, yetki', async () => {
  const { service, store, sub, entCalls, invoiceProvider } = await activePaddle();
  assert.equal(sub.status, 'active');
  assert.equal(sub.plan, 'pro');
  assert.equal(sub.interval, 'yearly');
  assert.equal(sub.currency, 'USD');
  assert.equal(sub.providerSubscriptionId, 'sub_01jvctest0000000000000001');
  assert.equal(sub.periodEnd, Date.parse('2028-01-10T10:00:00Z'));
  const pays = await store.listPayments(sub.id);
  assert.equal(pays.length, 1);
  assert.equal(pays[0].amount, 104900);
  assert.equal(pays[0].providerItemId, 'txnitm_01jvctest0000000000000001');
  assert.equal(pays[0].invoice.status, 'skipped', 'Paddle kayıtlı satıcı: e-Arşiv düzenlenmez');
  assert.equal(invoiceProvider.documents.size, 0);
  const ent = await service.entitlement('u_paddle_1');
  assert.equal(ent.active, true);
  assert.equal(ent.plan, 'pro');
  assert.ok(entCalls.length >= 2, 'yetki değişikliği bildirildi');
  const outbox = await store.listOutbox();
  assert.ok(outbox.some((m) => m.kind === 'payment_receipt'));
});

test('aynı olay iki kez gelirse bir kez işlenir (idempotency)', async () => {
  const { service, store, clock, sub } = await activePaddle();
  const r = await deliver(service, clock, 'transaction.completed');
  assert.equal(r.body.duplicate, true);
  assert.equal((await store.listPayments(sub.id)).length, 1);
  const audit = await store.listAudit();
  assert.ok(audit.some((a) => a.kind === 'webhook_duplicate'));
});

test('farklı event_id ile aynı işlem yeniden gelse de ödeme bir kez kaydedilir', async () => {
  const { service, store, clock, sub } = await activePaddle();
  await deliver(service, clock, 'transaction.completed', { mutate: (o) => { o.event_id = 'evt_baska'; } });
  assert.equal((await store.listPayments(sub.id)).length, 1);
});

test('imzası bozuk ya da eski webhook durumu değiştirmez', async () => {
  const { service, store, clock } = makeService({ now: T_CREATED });
  const raw = fixtureText('paddle/subscription.created.json');
  const ts = Math.floor(clock.t / 1000);
  await assert.rejects(service.handleWebhook('paddle', raw, { 'paddle-signature': signPaddle(raw, 'yanlis-sir', ts) }), code('E_SIG_INVALID'));
  await assert.rejects(service.handleWebhook('paddle', raw, { 'paddle-signature': signPaddle(raw, SECRET, ts - 3600) }), code('E_SIG_STALE'));
  await assert.rejects(service.handleWebhook('paddle', raw, {}), code('E_SIG_MISSING'));
  assert.equal((await store.listSubscriptions()).length, 0);
  assert.equal(await store.getEvent('paddle:evt_01jvctest0000000000000001'), undefined);
});

test('ödeme başarısız → past_due (erişim süre boyunca sürer) → ödeme düzelir → active', async () => {
  const { service, store, clock, sub } = await activePaddle();
  await deliver(service, clock, 'transaction.payment_failed', { at: Date.parse('2028-01-10T10:00:06Z') });
  let s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'past_due');
  assert.equal((await service.entitlement('u_paddle_1')).active, true);
  assert.ok((await store.listOutbox()).some((m) => m.kind === 'payment_failed'));
  await deliver(service, clock, 'transaction.completed', {
    at: Date.parse('2028-01-12T10:00:00Z'),
    mutate: (o) => { o.event_id = 'evt_renew'; o.data.id = 'txn_renew'; o.data.billing_period = { starts_at: '2028-01-10T10:00:00.000Z', ends_at: '2029-01-10T10:00:00.000Z' }; },
  });
  s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'active');
  assert.equal(s.periodEnd, Date.parse('2029-01-10T10:00:00Z'));
  assert.equal((await store.listPayments(sub.id)).length, 2);
});

test('subscription.canceled → canceled; sonra gelen eski olay durumu geri almaz', async () => {
  const { service, store, clock, sub } = await activePaddle();
  await deliver(service, clock, 'subscription.canceled', { at: Date.parse('2028-01-10T10:00:15Z') });
  assert.equal((await store.getSubscription(sub.id)).status, 'canceled');
  await deliver(service, clock, 'subscription.created', { mutate: (o) => { o.event_id = 'evt_late'; } });
  assert.equal((await store.getSubscription(sub.id)).status, 'canceled');
  assert.equal((await service.entitlement('u_paddle_1')).active, false);
});

test('transaction.completed abonelikten önce gelirse API\'den okunur (sıra dışı olay)', async () => {
  const subData = fixture('paddle/subscription.created.json').data;
  const ctx = makeService({ now: T_CREATED, routes: { 'GET /subscriptions/sub_01jvctest0000000000000001': { json: { data: subData } } } });
  await deliver(ctx.service, ctx.clock, 'transaction.completed');
  const [sub] = await ctx.store.findSubscriptionsByUser('u_paddle_1');
  assert.equal(sub.status, 'active');
  assert.equal((await ctx.store.listPayments(sub.id)).length, 1);
  assert.equal(ctx.fetch.calls[0].headers.authorization, `Bearer ${TEST_ENV.PADDLE_API_KEY}`);
});

test('abonelik bilinmiyor ve API okunamıyorsa olay bırakılır; yeniden deneme işlenir', async () => {
  const ctx = makeService({ now: T_CREATED });
  await assert.rejects(deliver(ctx.service, ctx.clock, 'transaction.completed'), (e) => e.status >= 500);
  assert.equal(await ctx.store.getEvent('paddle:evt_01jvctest0000000000000002'), undefined, 'anahtar bırakıldı');
  await deliver(ctx.service, ctx.clock, 'subscription.created');
  const r = await deliver(ctx.service, ctx.clock, 'transaction.completed');
  assert.equal(r.body.duplicate, undefined);
  const [sub] = await ctx.store.findSubscriptionsByUser('u_paddle_1');
  assert.equal((await ctx.store.listPayments(sub.id)).length, 1);
});

test('resyncFromApi: abonelik olayında durum API\'den yeniden okunur', async () => {
  const subData = { ...fixture('paddle/subscription.created.json').data, status: 'past_due' };
  const ctx = makeService({ now: T_CREATED, policy: { resyncFromApi: true }, routes: { 'GET /subscriptions/sub_01jvctest0000000000000001': { json: { data: subData } } } });
  await deliver(ctx.service, ctx.clock, 'subscription.created');
  const [sub] = await ctx.store.findSubscriptionsByUser('u_paddle_1');
  assert.equal(sub.status, 'past_due', 'webhook gövdesi değil API durumu esas');
});

test('kullanıcı dönem sonunda iptal eder: Paddle next_billing_period, erişim dönem sonuna kadar', async () => {
  const routes = { 'POST /subscriptions/sub_01jvctest0000000000000001/cancel': { json: { data: {} } } };
  const { service, store, clock, sub, fetch } = await activePaddle({ routes });
  const r = await service.cancel({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id });
  assert.equal(r.providerSync, 'done');
  assert.deepEqual(fetch.calls.at(-1).body, { effective_from: 'next_billing_period' });
  let s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'active');
  assert.equal(s.cancelAtPeriodEnd, true);
  assert.ok((await store.listOutbox()).some((m) => m.kind === 'cancel_confirmation'));
  assert.equal((await service.cancel({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id })).alreadyScheduled, true);
  clock.t = s.periodEnd + 1;
  await service.runDueJobs();
  s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'canceled');
  assert.equal(s.cancelReason, 'user_canceled');
});

test('müşteri portalında iptali geri alırsa (iptalden sonraki olay) yerel kayıt güncellenir; eski olay geri almaz', async () => {
  const routes = { 'POST /subscriptions/sub_01jvctest0000000000000001/cancel': { json: { data: {} } } };
  const { service, store, clock, sub } = await activePaddle({ routes });
  clock.t = Date.parse('2027-06-01T00:00:00Z');
  await service.cancel({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id });
  const asUpdated = (id, occurred) => (o) => { o.event_id = id; o.event_type = 'subscription.updated'; o.occurred_at = occurred; };
  await deliver(service, clock, 'subscription.created', { mutate: asUpdated('evt_old_upd', '2027-05-31T00:00:00.000Z') });
  assert.equal((await store.getSubscription(sub.id)).cancelAtPeriodEnd, true, 'iptal isteğinden önceki olay');
  clock.t = Date.parse('2027-06-02T00:00:00Z');
  await deliver(service, clock, 'subscription.created', { mutate: asUpdated('evt_new_upd', '2027-06-02T00:00:00.000Z') });
  const s = await store.getSubscription(sub.id);
  assert.equal(s.cancelAtPeriodEnd, false);
  assert.ok(s.history.some((h) => h.reason === 'cancel_undone_at_provider'));
});

test('başkasının aboneliği iptal edilemez', async () => {
  const { service, sub } = await activePaddle();
  await assert.rejects(service.cancel({ actor: { userId: 'baskasi' }, subscriptionId: sub.id }), code('E_NOT_FOUND'));
});

test('hemen iptal + orantılı kısmi iade: Paddle adjustment, webhook ile tamamlanır', async () => {
  const routes = {
    'POST /subscriptions/sub_01jvctest0000000000000001/cancel': { json: { data: {} } },
    'POST /adjustments': ({ body }) => ({ json: { data: { id: 'adj_01jvctest0000000000000001', status: 'pending_approval', action: body.action } } }),
  };
  const { service, store, clock, sub, fetch } = await activePaddle({ routes });
  clock.t = sub.periodStart + 50 * DAY_MS + 1000;
  const r = await service.cancel({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, when: 'now' });
  assert.equal(r.subscription.status, 'canceled');
  assert.deepEqual(fetch.calls.find((c) => c.key.endsWith('/cancel')).body, { effective_from: 'immediately' });
  const adj = fetch.calls.find((c) => c.key === 'POST /adjustments').body;
  assert.equal(adj.type, 'partial');
  assert.equal(adj.transaction_id, 'txn_01jvctest0000000000000001');
  assert.equal(adj.items[0].item_id, 'txnitm_01jvctest0000000000000001');
  const expected = 104900 - Math.ceil((104900 * 51) / 365);
  assert.equal(adj.items[0].amount, String(expected));
  assert.equal(r.refund.status, 'pending');
  assert.equal(r.refund.amount, expected);
  await deliver(service, clock, 'adjustment.updated');
  const [ref] = await store.listRefunds((await store.listPayments(sub.id))[0].id);
  assert.equal(ref.status, 'completed');
  assert.equal((await service.entitlement('u_paddle_1')).active, false);
});

test('yönetici iadesi: Idempotency-Key ile tekrar, üst sınır, yetki', async () => {
  let n = 0;
  const routes = { 'POST /adjustments': () => ({ json: { data: { id: `adj_${++n}`, status: 'approved' } } }) };
  const { service, sub } = await activePaddle({ routes });
  const admin = { userId: 'admin', isAdmin: true };
  await assert.rejects(service.refund({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id, mode: 'amount', amount: 100, idempotencyKey: 'k' }), code('E_FORBIDDEN'));
  await assert.rejects(service.refund({ actor: admin, subscriptionId: sub.id, mode: 'amount', amount: 100 }), code('E_IDEMPOTENCY'));
  const a = await service.refund({ actor: admin, subscriptionId: sub.id, mode: 'amount', amount: 10000, idempotencyKey: 'k1' });
  const b = await service.refund({ actor: admin, subscriptionId: sub.id, mode: 'amount', amount: 10000, idempotencyKey: 'k1' });
  assert.equal(a.refundId, b.refundId);
  assert.equal(b.replayed, true);
  assert.equal(n, 1, 'sağlayıcı bir kez çağrıldı');
  await assert.rejects(service.refund({ actor: admin, subscriptionId: sub.id, mode: 'amount', amount: 94901, idempotencyKey: 'k2' }), code('E_REFUND'));
  const full = await service.refund({ actor: admin, subscriptionId: sub.id, mode: 'full', idempotencyKey: 'k3' });
  assert.equal(full.amount, 94900);
  const none = await service.refund({ actor: admin, subscriptionId: sub.id, mode: 'full', idempotencyKey: 'k4' });
  assert.equal(none.status, 'skipped');
});

test('dönem sonu iptalinden vazgeçme (Paddle)', async () => {
  const routes = {
    'POST /subscriptions/sub_01jvctest0000000000000001/cancel': { json: { data: {} } },
    'PATCH /subscriptions/sub_01jvctest0000000000000001': { json: { data: {} } },
  };
  const { service, sub, fetch } = await activePaddle({ routes });
  await service.cancel({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id });
  const s = await service.resume({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id });
  assert.equal(s.cancelAtPeriodEnd, false);
  assert.deepEqual(fetch.calls.at(-1).body, { scheduled_change: null });
  await assert.rejects(service.resume({ actor: { userId: 'u_paddle_1' }, subscriptionId: sub.id }), code('E_RESUME'));
});

test('Paddle ödeme başlatma: fiyat kimliği, koltuk, custom_data sunucuda', async () => {
  const routes = { 'POST /transactions': { json: { data: { id: 'txn_new', checkout: { url: 'https://sandbox-checkout.paddle.test/txn_new' } } } } };
  const { service, fetch } = makeService({ routes });
  const out = await service.createCheckout({ userId: 'u9', plan: 'team', interval: 'yearly', currency: 'USD', seats: 4 });
  assert.equal(out.checkoutUrl, 'https://sandbox-checkout.paddle.test/txn_new');
  assert.equal(out.quote.amount, 4 * 89900);
  const body = fetch.calls[0].body;
  assert.deepEqual(body.items, [{ price_id: TEST_ENV.PADDLE_PRICE_TEAM_YEARLY, quantity: 4 }]);
  assert.deepEqual(body.custom_data.voltcad, { userId: 'u9', plan: 'team', interval: 'yearly', founder: false });
  await assert.rejects(service.createCheckout({ userId: 'u9', plan: 'pro', interval: 'monthly', currency: 'USD' }), code('E_CONFIG'));
  await assert.rejects(service.createCheckout({ userId: 'u9', plan: 'team', interval: 'yearly', currency: 'USD', seats: 2 }), code('E_SEATS'));
});

test('Paddle API hatası sağlayıcı kodu ile döner, anahtar sızmaz', async () => {
  const routes = { 'POST /transactions': { status: 403, json: { error: { type: 'request_error', code: 'forbidden', detail: 'x' } } } };
  const { service } = makeService({ routes });
  await assert.rejects(service.createCheckout({ userId: 'u9', plan: 'pro', interval: 'yearly', currency: 'USD' }), (e) => {
    assert.equal(e.code, 'E_PROVIDER');
    assert.equal(e.detail.code, 'forbidden');
    assert.ok(!JSON.stringify(e.detail).includes(TEST_ENV.PADDLE_API_KEY));
    return true;
  });
});
