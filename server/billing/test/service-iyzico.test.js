// iyzico uçtan uca: ödeme formu, geri çağrı, webhook + API'den yeniden okuma, e-Arşiv, iptal, iade, ödeme gecikmesi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeService, fixture, TEST_ENV } from './helpers.js';
import { signIyzico } from '../src/webhooks/iyzico.js';
import { hmacHex, DAY_MS } from '../src/util.js';

const code = (c) => (e) => e.code === c;
const REF = 'a4f1b9d2-vctest-0000-0000-000000000001';
const SUB_PATH = `GET /v2/subscription/subscriptions/${REF}`;
const T_PAID = Date.parse('2027-01-10T12:00:00Z');

function deliver(service, body) {
  const raw = JSON.stringify(body);
  return service.handleWebhook('iyzico', Buffer.from(raw), { 'x-iyz-signature-v3': signIyzico(body, TEST_ENV.IYZICO_SECRET_KEY, TEST_ENV.IYZICO_MERCHANT_ID) });
}

const buyer = {
  name: 'Deneme', surname: 'Kullanıcı', email: 'deneme@example.invalid', gsmNumber: '+905000000000', identityNumber: '10000000146',
  billingAddress: { contactName: 'Deneme Kullanıcı', city: 'Ankara', country: 'Turkey', address: 'Örnek Mah. 1', zipCode: '06000' },
};

/** Deneme → iyzico ödeme formu → geri çağrı → etkin abonelik */
async function purchased(extraRoutes = {}, opts = {}) {
  const routes = {
    'POST /v2/subscription/checkoutform/initialize': { json: { status: 'success', token: 'tok-vctest-0001', checkoutFormContent: '<script>/*iyzico*/</script>', tokenExpireTime: 1800 } },
    'GET /v2/subscription/checkoutform/tok-vctest-0001': fixture('iyzico/api.checkout.result.json'),
    [SUB_PATH]: fixture('iyzico/api.subscription.active.json'),
    ...extraRoutes,
  };
  const ctx = makeService({ now: Date.parse('2027-01-10T09:00:00Z'), routes, ...opts });
  await ctx.service.startTrial('u_iyz_1');
  const co = await ctx.service.createCheckout({ userId: 'u_iyz_1', plan: 'standard', interval: 'monthly', currency: 'TRY', buyer });
  ctx.clock.t = T_PAID;
  const sub = await ctx.service.completeIyzicoCheckout('tok-vctest-0001');
  return { ...ctx, co, sub };
}

test('ödeme formu: IYZWSv2 imzalı istek, plan referansı, geri çağrı adresi; kart verisi yok', async () => {
  const { co, fetch } = await purchased();
  assert.equal(co.provider, 'iyzico');
  assert.equal(co.token, 'tok-vctest-0001');
  assert.equal(co.quote.amount, 164900);
  const init = fetch.calls.find((c) => c.key === 'POST /v2/subscription/checkoutform/initialize');
  assert.equal(init.body.pricingPlanReferenceCode, TEST_ENV.IYZICO_PLAN_STANDARD_MONTHLY);
  assert.equal(init.body.callbackUrl, TEST_ENV.IYZICO_CALLBACK_URL);
  assert.ok(!('card' in init.body) && !('paymentCard' in init.body));
  const rnd = init.headers['x-iyzi-rnd'];
  const auth = Buffer.from(init.headers.authorization.slice(8), 'base64').toString();
  assert.equal(auth, `apiKey:${TEST_ENV.IYZICO_API_KEY}&randomKey:${rnd}&signature:${hmacHex(TEST_ENV.IYZICO_SECRET_KEY, rnd + '/v2/subscription/checkoutform/initialize' + init.rawBody)}`);
});

test('geri çağrı: deneme kaydı iyzico aboneliğine bağlanır, ödeme ve e-Arşiv belgesi oluşur', async () => {
  const { sub, store, invoiceProvider, service } = await purchased();
  assert.equal(sub.status, 'active');
  assert.equal(sub.provider, 'iyzico');
  assert.equal(sub.plan, 'standard');
  assert.equal(sub.interval, 'monthly');
  assert.ok(sub.history.some((h) => h.reason === 'trial_converted'));
  assert.equal((await store.findSubscriptionsByUser('u_iyz_1')).length, 1, 'yeni kayıt açılmadı');
  const [pay] = await store.listPayments(sub.id);
  assert.equal(pay.amount, 164900);
  assert.equal(pay.providerPaymentId, 21000001);
  assert.equal(pay.invoice.status, 'issued');
  assert.equal(pay.invoice.kind, 'e-arsiv');
  const doc = invoiceProvider.documents.get(pay.invoice.documentId);
  assert.deepEqual(doc.draft.totals, { net: 137417, vat: 27483, gross: 164900 });
  // Ödeme deposunda TCKN tutulmaz
  assert.ok(!JSON.stringify(await store.listPayments(sub.id)).includes('10000000146'));
  assert.ok(!JSON.stringify(await store.listSubscriptions()).includes('10000000146'));
  const ent = await service.entitlement('u_iyz_1');
  assert.equal(ent.plan, 'standard');
  assert.equal(ent.trial, false);
});

test('order.success webhook: durum API\'den okunur, ödeme tekrar kaydedilmez, aynı olay tekrar işlenmez', async () => {
  const { service, store, sub, fetch } = await purchased();
  const before = fetch.calls.filter((c) => c.key === SUB_PATH).length;
  const r = await deliver(service, fixture('iyzico/subscription.order.success.json'));
  assert.equal(r.status, 200);
  assert.equal(fetch.calls.filter((c) => c.key === SUB_PATH).length, before + 1, 'API yeniden okundu');
  assert.equal((await store.listPayments(sub.id)).length, 1);
  const dup = await deliver(service, fixture('iyzico/subscription.order.success.json'));
  assert.equal(dup.body.duplicate, true);
});

test('webhook imzası yanlışsa API çağrılmaz, durum değişmez', async () => {
  const { service, fetch } = await purchased();
  const n = fetch.calls.length;
  const body = fixture('iyzico/subscription.order.success.json');
  await assert.rejects(service.handleWebhook('iyzico', JSON.stringify(body), { 'x-iyz-signature-v3': 'ab'.repeat(32) }), code('E_SIG_INVALID'));
  await assert.rejects(service.handleWebhook('iyzico', 'bozuk{', { 'x-iyz-signature-v3': 'ab' }), code('E_PAYLOAD'));
  assert.equal(fetch.calls.length, n);
});

test('order.failure → past_due; 14 gün sonra sağlayıcıda iptal ve canceled', async () => {
  const { service, store, sub, clock, fetch } = await purchased({ [`POST /v2/subscription/subscriptions/${REF}/cancel`]: { json: { status: 'success' } } });
  fetch.routes[SUB_PATH] = fixture('iyzico/api.subscription.unpaid.json');
  clock.t = Date.parse('2027-02-10T10:06:00Z');
  await deliver(service, fixture('iyzico/subscription.order.failure.json'));
  let s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'past_due');
  assert.equal((await store.listPayments(sub.id)).length, 1, 'başarısız sipariş ödeme sayılmaz');
  clock.t += 13 * DAY_MS;
  await service.runDueJobs();
  assert.equal((await store.getSubscription(sub.id)).status, 'past_due');
  clock.t += 2 * DAY_MS;
  const sum = await service.runDueJobs();
  assert.equal(sum.dunningCanceled, 1);
  s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'canceled');
  assert.equal(s.cancelReason, 'dunning_exhausted');
  assert.ok(fetch.calls.some((c) => c.key === `POST /v2/subscription/subscriptions/${REF}/cancel`));
});

test('dönem sonu iptali: iyzico anında iptal etse de erişim ödenmiş dönem sonuna kadar sürer', async () => {
  const cancelled = fixture('iyzico/api.subscription.active.json');
  cancelled.data.subscriptionStatus = 'CANCELED';
  const { service, store, sub, clock, fetch } = await purchased({ [`POST /v2/subscription/subscriptions/${REF}/cancel`]: { json: { status: 'success' } } });
  const r = await service.cancel({ actor: { userId: 'u_iyz_1' }, subscriptionId: sub.id });
  assert.equal(r.providerSync, 'done');
  fetch.routes[SUB_PATH] = cancelled;
  await deliver(service, { ...fixture('iyzico/subscription.order.success.json'), iyziReferenceCode: 'resync-1' });
  let s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'active');
  assert.equal((await service.entitlement('u_iyz_1')).active, true);
  clock.t = s.periodEnd + 1;
  await service.runDueJobs();
  s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'canceled');
  await assert.rejects(service.resume({ actor: { userId: 'u_iyz_1' }, subscriptionId: sub.id }), code('E_RESUME'));
});

test('sağlayıcı iptali başarısızsa iptal yine kabul edilir; zamanlanmış iş yeniden dener', async () => {
  const { service, store, sub, fetch } = await purchased({ [`POST /v2/subscription/subscriptions/${REF}/cancel`]: { status: 500, json: { status: 'failure', errorCode: '1' } } });
  const r = await service.cancel({ actor: { userId: 'u_iyz_1' }, subscriptionId: sub.id });
  assert.equal(r.providerSync, 'pending');
  assert.equal((await store.getSubscription(sub.id)).providerCancelPending, 'period_end');
  fetch.routes[`POST /v2/subscription/subscriptions/${REF}/cancel`] = { json: { status: 'success' } };
  const sum = await service.runDueJobs();
  assert.equal(sum.providerCancelRetried, 1);
  assert.equal((await store.getSubscription(sub.id)).providerCancelPending, null);
});

test('kısmi iade: iyzico v2 refund, tutar ondalık, e-Arşiv iade belgesi', async () => {
  const { service, store, sub, fetch, invoiceProvider } = await purchased({ 'POST /v2/payment/refund': { json: { status: 'success', paymentId: '21000001', paymentTransactionId: 'pt-1' } } });
  const r = await service.refund({ actor: { userId: 'admin', isAdmin: true }, subscriptionId: sub.id, mode: 'amount', amount: 50000, idempotencyKey: 'r-1', reason: 'goodwill' });
  assert.equal(r.status, 'completed');
  const call = fetch.calls.find((c) => c.key === 'POST /v2/payment/refund').body;
  assert.equal(call.price, '500.00');
  assert.equal(call.paymentId, '21000001');
  assert.equal(call.currency, 'TRY');
  const [pay] = await store.listPayments(sub.id);
  const [ref] = await store.listRefunds(pay.id);
  assert.equal(ref.invoice.status, 'issued');
  const doc = invoiceProvider.documents.get(ref.invoice.documentId);
  assert.equal(doc.draft.type, 'IADE');
  assert.equal(doc.draft.originalDocumentId, pay.invoice.documentId);
});

test('alıcı profili yoksa belge "pending_profile" olarak bekler', async () => {
  const { store, sub } = await purchased({}, { billingProfile: async () => null });
  const [pay] = await store.listPayments(sub.id);
  assert.equal(pay.invoice.status, 'pending_profile');
});

test('kurucu indirimli yıllık plan iyzico\'da ayrı plan referansıyla başlar', async () => {
  const routes = { 'POST /v2/subscription/checkoutform/initialize': { json: { status: 'success', token: 'tok-f-0000001' } } };
  const { service, fetch } = makeService({ routes });
  const out = await service.createCheckout({ userId: 'u2', plan: 'pro', interval: 'yearly', currency: 'TRY', founder: true, buyer });
  assert.equal(out.quote.amount, 2939900);
  assert.equal(fetch.calls[0].body.pricingPlanReferenceCode, TEST_ENV.IYZICO_PLAN_PRO_YEARLY_FOUNDER);
  const base = await service.createCheckout({ userId: 'u3', plan: 'pro', interval: 'yearly', currency: 'TRY', buyer });
  assert.equal(base.quote.amount, 4899900);
  assert.equal(fetch.calls[1].body.pricingPlanReferenceCode, TEST_ENV.IYZICO_PLAN_PRO_YEARLY);
  await assert.rejects(service.createCheckout({ userId: 'u4', plan: 'pro', interval: 'yearly', currency: 'TRY' }), code('E_BUYER'));
});

test('süren ücretli abonelik varken ikinci ödeme başlatılamaz; bilinmeyen token reddedilir', async () => {
  const { service } = await purchased();
  await assert.rejects(service.createCheckout({ userId: 'u_iyz_1', plan: 'pro', interval: 'monthly', currency: 'USD' }), code('E_EXISTS'));
  await assert.rejects(service.completeIyzicoCheckout('tok-yok-00000'), code('E_NOT_FOUND'));
});

test('sahibi bilinmeyen iyzico aboneliği yetim olarak denetime yazılır, hata vermez', async () => {
  const other = fixture('iyzico/api.subscription.active.json');
  other.data.referenceCode = 'orphan-ref-000000001';
  const { service, store } = makeService({ routes: { 'GET /v2/subscription/subscriptions/orphan-ref-000000001': other } });
  const body = { ...fixture('iyzico/subscription.order.success.json'), subscriptionReferenceCode: 'orphan-ref-000000001', iyziReferenceCode: 'o-1' };
  const r = await deliver(service, body);
  assert.equal(r.status, 200);
  assert.ok((await store.listAudit()).some((a) => a.kind === 'orphan_subscription'));
});

/** Denemesiz satın alma; geri çağrı anında sağlayıcı `d` alanlarını döndürür */
async function boughtWith(d) {
  const active = fixture('iyzico/api.subscription.active.json');
  const ctx = makeService({ now: T_PAID, routes: {
    'POST /v2/subscription/checkoutform/initialize': { json: { status: 'success', token: 'tok-vctest-0001' } },
    'GET /v2/subscription/checkoutform/tok-vctest-0001': fixture('iyzico/api.checkout.result.json'),
    [`POST /v2/subscription/subscriptions/${REF}/cancel`]: { json: { status: 'success' } },
    [SUB_PATH]: { ...active, data: { ...active.data, ...d } },
  } });
  await ctx.service.createCheckout({ userId: 'u_p', plan: 'standard', interval: 'monthly', currency: 'TRY', buyer });
  const sub = await ctx.service.completeIyzicoCheckout('tok-vctest-0001');
  const set = (x) => { ctx.fetch.routes[SUB_PATH] = { ...active, data: { ...active.data, ...x } }; };
  const ent = async () => { const [e] = await ctx.service.entitlements('u_p'); return [e.active, e.plan, e.accessUntil]; };
  return { ...ctx, sub, set, ent, order: active.data.orders[0] };
}

test('ödenmemiş yeni abonelik yetki vermez: PENDING, bekleyen ya da başarısız ilk sipariş; ödeme gelince açılır', async () => {
  const { orders: [o] } = fixture('iyzico/api.subscription.active.json').data;
  const cases = [
    { subscriptionStatus: 'PENDING', orders: [] },
    { subscriptionStatus: 'PENDING', orders: [], endDate: T_PAID + 365 * DAY_MS },
    { subscriptionStatus: 'ACTIVE', orders: [{ ...o, orderStatus: 'WAITING', paymentAttempts: [] }] },
    { subscriptionStatus: 'UNPAID', orders: [{ ...o, orderStatus: 'FAILED', paymentAttempts: [] }] },
  ];
  for (const d of cases) {
    const c = await boughtWith(d);
    assert.deepEqual(await c.ent(), [false, null, null], JSON.stringify(d));
    assert.equal((await c.store.listPayments(c.sub.id)).length, 0);
    await c.service.runDueJobs();
    assert.deepEqual(await c.ent(), [false, null, null], 'saatlik iş de açmaz');
    c.set({});
    assert.equal((await c.service.runDueJobs()).resynced, 1, 'webhook kaçsa da saatlik iş yakalar');
    const s = await c.store.getSubscription(c.sub.id);
    assert.deepEqual(await c.ent(), [true, 'standard', s.periodEnd + DAY_MS]);
    assert.deepEqual([s.status, s.pendingPayment, (await c.store.listPayments(s.id)).length], ['active', false, 1]);
  }
});

test('ödenmemiş abonelikte iptal: sağlayıcı iptali görülünce kapanır; arada ödendiyse dönem sonuna kadar sürer', async () => {
  for (const paid of [false, true]) {
    const c = await boughtWith({ subscriptionStatus: 'PENDING', orders: [] });
    await c.service.cancel({ actor: { userId: 'u_p' }, subscriptionId: c.sub.id });
    c.set({ subscriptionStatus: 'CANCELED', orders: paid ? [c.order] : [] });
    await c.service.runDueJobs();
    const s = await c.store.getSubscription(c.sub.id);
    assert.equal(s.status, paid ? 'active' : 'canceled');
    assert.deepEqual(await c.ent(), paid ? [true, 'standard', s.periodEnd] : [false, null, null]);
  }
});
