// İnceleme bulgularının geri dönüş testleri: iyzico durumu yalnız API'den, eşzamanlı iade/iptal, koltuklu TL planı,
// kurucu indirimi, yenileme onayı ile gerçek yenilemenin tutarlılığı, geç düzenlenen belgeler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeService, fixture, fixtureText, TEST_ENV } from './helpers.js';
import { signIyzico } from '../src/webhooks/iyzico.js';
import { signPaddle } from '../src/webhooks/paddle.js';
import { BillingService } from '../src/service.js';
import { MemoryInvoiceProvider } from '../src/invoice/adapter.js';
import { publicPriceList, founderOffer, loadPriceTable } from '../src/prices.js';
import { BillingError, DAY_MS } from '../src/util.js';

const code = (c) => (e) => e.code === c;
const kinds = async (store) => (await store.listOutbox()).map((m) => m.kind);
const audits = async (store) => (await store.listAudit()).map((m) => m.kind);
const admin = { userId: 'admin', isAdmin: true };

// ───────────── iyzico kurulumu ─────────────
const REF = 'a4f1b9d2-vctest-0000-0000-000000000001';
const SUB = `GET /v2/subscription/subscriptions/${REF}`;
const CANCEL = `POST /v2/subscription/subscriptions/${REF}/cancel`;
const UPGRADE = `POST /v2/subscription/subscriptions/${REF}/upgrade`;
const REFUND = 'POST /v2/payment/refund';
const T_PAID = Date.parse('2027-01-10T12:00:00Z');
const OK = { json: { status: 'success' } };
const buyer = { name: 'Deneme', surname: 'Kullanıcı', email: 'deneme@example.invalid' };
const user = { userId: 'u_iyz_1' };

function deliver(service, body) {
  return service.handleWebhook('iyzico', JSON.stringify(body), { 'x-iyz-signature-v3': signIyzico(body, TEST_ENV.IYZICO_SECRET_KEY, TEST_ENV.IYZICO_MERCHANT_ID) });
}

async function iyzico({ routes = {}, api = fixture('iyzico/api.subscription.active.json'), checkout = {}, ...opts } = {}) {
  const ctx = makeService({
    now: T_PAID,
    routes: {
      'POST /v2/subscription/checkoutform/initialize': { json: { status: 'success', token: 'tok-vctest-0001' } },
      'GET /v2/subscription/checkoutform/tok-vctest-0001': fixture('iyzico/api.checkout.result.json'),
      [SUB]: api, [CANCEL]: OK, ...routes,
    },
    ...opts,
  });
  await ctx.service.createCheckout({ userId: 'u_iyz_1', plan: 'standard', interval: 'monthly', currency: 'TRY', buyer, ...checkout });
  const sub = await ctx.service.completeIyzicoCheckout('tok-vctest-0001');
  return { ...ctx, sub };
}

// ───────────── 1: iyzico durumu yalnız API'den ─────────────

test('iyzico: imzasız alanları değiştirilmiş failure gövdesi, API ACTIVE iken aboneliği geciktirmez ve iptal ettirmez', async () => {
  const { service, store, sub, clock, fetch } = await iyzico();
  const forged = fixture('iyzico/subscription.order.failure.json');
  delete forged.iyziReferenceCode;
  for (let i = 0; i < 3; i++) {
    clock.t += DAY_MS;
    const r = await deliver(service, { ...forged, iyziEventTime: clock.t });
    assert.equal(r.body.duplicate, undefined, 'tekrar kaydı bu gövdeyi elemez; koruma API okumasıdır');
    assert.equal((await store.getSubscription(sub.id)).status, 'active');
  }
  assert.ok((await audits(store)).includes('payment_failed_unconfirmed'));
  assert.ok(!(await kinds(store)).includes('payment_failed'));
  clock.t += 15 * DAY_MS;
  assert.equal((await service.runDueJobs()).dunningCanceled, 0);
  assert.equal(fetch.calls.filter((c) => c.key === CANCEL).length, 0);
});

test('iyzico: success gövdesi, API UNPAID iken aboneliği etkinleştirmez', async () => {
  const { service, store, sub, clock, fetch } = await iyzico();
  fetch.routes[SUB] = fixture('iyzico/api.subscription.unpaid.json');
  clock.t = Date.parse('2027-02-10T10:06:00Z');
  await deliver(service, fixture('iyzico/subscription.order.failure.json'));
  assert.equal((await store.getSubscription(sub.id)).status, 'past_due');
  const replay = { ...fixture('iyzico/subscription.order.success.json'), iyziReferenceCode: 'x-1', iyziEventTime: clock.t };
  const r = await deliver(service, replay);
  assert.equal(r.body.results[0].status, 'past_due');
});

test('iyzico: ACTIVE ama süren dönemin siparişi FAILED → past_due; bekleyen sipariş düzeltmez, SUCCESS düzeltir', async () => {
  const { service, store, sub, clock, fetch } = await iyzico();
  const api = fixture('iyzico/api.subscription.unpaid.json');
  api.data.subscriptionStatus = 'ACTIVE';
  fetch.routes[SUB] = api;
  clock.t = Date.parse('2027-02-10T10:06:00Z');
  await deliver(service, fixture('iyzico/subscription.order.failure.json'));
  let s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'past_due');
  const since = s.pastDueSince;
  api.data.orders[1].orderStatus = 'WAITING';
  clock.t += DAY_MS;
  await service.runDueJobs();
  s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'past_due');
  assert.equal(s.pastDueSince, since, 'gecikme sayacı sıfırlanmaz');
  api.data.orders[1].orderStatus = 'SUCCESS';
  api.data.orders[1].paymentAttempts = [{ paymentId: 21000002, paymentStatus: 'SUCCESS' }];
  clock.t += DAY_MS;
  assert.equal((await service.runDueJobs()).resynced, 1, 'webhook kaçsa da iş düzeltir');
  s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'active');
  assert.equal((await store.listPayments(sub.id)).length, 2);
});

test('iyzico: gövdedeki ileri tarihli iyziEventTime sonraki gerçek olayları "eski" yapmaz', async () => {
  const { service, store, sub, clock, fetch } = await iyzico();
  await deliver(service, { ...fixture('iyzico/subscription.order.success.json'), iyziReferenceCode: 'f-1', iyziEventTime: clock.t + 290_000 });
  const cancelled = fixture('iyzico/api.subscription.active.json');
  cancelled.data.subscriptionStatus = 'CANCELED';
  fetch.routes[SUB] = cancelled;
  clock.t += 1000;
  await deliver(service, { ...fixture('iyzico/subscription.order.success.json'), iyziReferenceCode: 'f-2', iyziEventTime: clock.t });
  assert.equal((await store.getSubscription(sub.id)).status, 'canceled');
});

test('gecikmiş abonelik, iyzico okunamıyorken kesin iptal edilmez', async () => {
  const { service, store, sub, clock, fetch } = await iyzico({ api: fixture('iyzico/api.subscription.active.json') });
  fetch.routes[SUB] = fixture('iyzico/api.subscription.unpaid.json');
  clock.t = Date.parse('2027-02-10T10:06:00Z');
  await deliver(service, fixture('iyzico/subscription.order.failure.json'));
  delete fetch.routes[SUB];
  clock.t += 20 * DAY_MS;
  assert.equal((await service.runDueJobs()).dunningCanceled, 0);
  assert.equal((await store.getSubscription(sub.id)).status, 'past_due');
});

// ───────────── 2: eşzamanlı iade ve iptal ─────────────

const slowRefund = () => new Promise((r) => { setTimeout(() => r({ json: { status: 'success', paymentTransactionId: 'pt-1' } }), 60); });

test('çift tıklanan "hemen iptal" (iki ayrı hizmet örneği, aynı depo): tek iptal, tek iade', async () => {
  const ctx = await iyzico({ routes: { [REFUND]: slowRefund } });
  const { service, store, sub, clock, fetch, config, table, invoiceProvider } = ctx;
  const other = new BillingService({ config, table, store, providers: service.providers, invoiceProvider, now: () => clock.t });
  clock.t += 5 * DAY_MS;
  const rs = await Promise.all([service, other, service].map((s) => s.cancel({ actor: user, subscriptionId: sub.id, when: 'now' })));
  assert.equal(rs.filter((r) => r.alreadyCanceled).length, 2);
  assert.equal(fetch.calls.filter((c) => c.key === REFUND).length, 1);
  assert.equal(fetch.calls.filter((c) => c.key === CANCEL).length, 1);
  const [pay] = await store.listPayments(sub.id);
  assert.equal((await store.listRefunds(pay.id)).length, 1);
});

test('aynı Idempotency-Key ile eşzamanlı iadeler bir kez; farklı anahtarlar toplamda ödeneni aşamaz', async () => {
  const { service, store, sub, fetch } = await iyzico({ routes: { [REFUND]: slowRefund } });
  const ask = (k, amount) => service.refund({ actor: admin, subscriptionId: sub.id, mode: 'amount', amount, idempotencyKey: k });
  const same = await Promise.all([ask('k1', 100000), ask('k1', 100000)]);
  assert.equal(same[0].refundId, same[1].refundId);
  assert.equal(fetch.calls.filter((c) => c.key === REFUND).length, 1);
  const diff = await Promise.allSettled([ask('k2', 60000), ask('k3', 60000)]);
  assert.deepEqual(diff.map((d) => d.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(diff.find((d) => d.status === 'rejected').reason.code, 'E_REFUND');
  const [pay] = await store.listPayments(sub.id);
  assert.equal((await store.listRefunds(pay.id)).reduce((a, r) => a + r.amount, 0), 160000);
});

test('kilit kirası düşse bile ayrılmış anahtar ve iade satırı ikinci sağlayıcı çağrısını önler', async () => {
  const { service, sub, fetch } = await iyzico({ routes: { [REFUND]: slowRefund }, policy: { lockTtlMs: 0 } });
  const ask = (k) => service.refund({ actor: admin, subscriptionId: sub.id, mode: 'full', idempotencyKey: k });
  const first = ask('k1');
  await new Promise((r) => { setTimeout(r, 20); });
  await assert.rejects(ask('k1'), code('E_IN_PROGRESS'));
  assert.equal((await ask('k2')).status, 'skipped', 'işlenen iade tutardan düşülür');
  assert.equal((await first).amount, 164900);
  assert.equal(fetch.calls.filter((c) => c.key === REFUND).length, 1);
});

test('sağlayıcı kesin reddederse anahtar bırakılır ve yeniden denenebilir', async () => {
  const { service, sub, fetch } = await iyzico({ routes: { [REFUND]: { json: { status: 'failure', errorCode: '5093' } } } });
  const ask = () => service.refund({ actor: admin, subscriptionId: sub.id, mode: 'full', idempotencyKey: 'k1' });
  await assert.rejects(ask(), code('E_PROVIDER'));
  fetch.routes[REFUND] = { json: { status: 'success', paymentTransactionId: 'pt-2' } };
  const r = await ask();
  assert.equal(r.status, 'completed');
  assert.equal(r.replayed, undefined);
  assert.equal(r.amount, 164900);
});

test('zaman aşımında iade sonucu belirsizdir: yeniden çağrılmaz, tutar ayrılır, yönetici sonuçlandırır', async () => {
  const { service, store, sub, fetch } = await iyzico({ routes: { [REFUND]: () => { throw new Error('aborted'); } } });
  const ask = (k = 'k1') => service.refund({ actor: admin, subscriptionId: sub.id, mode: 'full', idempotencyKey: k });
  let refundId;
  await assert.rejects(ask(), (e) => { refundId = e.detail.refundId; return e.code === 'E_REFUND_UNKNOWN'; });
  fetch.routes[REFUND] = { json: { status: 'success', paymentTransactionId: 'pt-3' } };
  await assert.rejects(ask(), code('E_REFUND_UNKNOWN'));
  assert.equal((await ask('k2')).status, 'skipped');
  assert.equal(fetch.calls.filter((c) => c.key === REFUND).length, 1);
  await assert.rejects(service.resolveRefund({ actor: user, refundId, outcome: 'completed' }), code('E_FORBIDDEN'));
  assert.equal((await service.resolveRefund({ actor: admin, refundId, outcome: 'completed' })).status, 'completed');
  assert.equal((await ask()).replayed, true);
  assert.equal((await store.getRefund(refundId)).invoice.status, 'issued');
  await assert.rejects(service.resolveRefund({ actor: admin, refundId, outcome: 'failed' }), code('E_REFUND'));
});

// ───────────── 3: koltuklu plan TL ile satılmaz ─────────────

test('Team TL (iyzico) ile satılmaz: iyzico çağrılmaz; fiyat listesi satılan para birimini bildirir', async () => {
  const { service, fetch, table } = makeService({ env: { ...TEST_ENV, IYZICO_PLAN_TEAM_YEARLY: 'team-y' } });
  await assert.rejects(service.createCheckout({ userId: 'u1', plan: 'team', interval: 'yearly', currency: 'TRY', seats: 5, buyer }), (e) => e.code === 'E_PLAN_PROVIDER' && e.status === 409);
  assert.equal(fetch.calls.length, 0);
  assert.deepEqual(publicPriceList(table).plans.team.checkoutCurrencies, ['USD']);
  assert.deepEqual(publicPriceList(table).plans.pro.checkoutCurrencies, ['TRY', 'USD']);
});

// ───────────── 4: kurucu indirimi ─────────────

const FOUNDER_CHECKOUT = { plan: 'pro', interval: 'yearly', founder: true };
function founderApi() {
  const api = fixture('iyzico/api.subscription.active.json');
  api.data.pricingPlanReferenceCode = TEST_ENV.IYZICO_PLAN_PRO_YEARLY_FOUNDER;
  api.data.orders[0].price = 29399;
  api.data.orders[0].endPeriod = Date.parse('2028-01-10T10:00:00Z');
  return api;
}

test('kurucu indirimi: pencere dışında ya da eski müşteriye verilmez; liste fiyatına sessizce geçilmez', async () => {
  const offer = founderOffer(loadPriceTable(), T_PAID);
  assert.equal(offer.open, true);
  assert.equal(offer.until, Date.parse('2027-12-21T00:00:00Z'));
  const late = makeService({ now: offer.until });
  await assert.rejects(late.service.createCheckout({ userId: 'u1', currency: 'TRY', buyer, ...FOUNDER_CHECKOUT }), code('E_FOUNDER_INELIGIBLE'));
  assert.equal(late.fetch.calls.length, 0);
  const { service, sub, clock } = await iyzico({ api: founderApi(), checkout: FOUNDER_CHECKOUT, routes: { [REFUND]: OK } });
  assert.equal(await service.founderEligible('u_iyz_1'), false);
  clock.t += DAY_MS;
  await service.cancel({ actor: user, subscriptionId: sub.id, when: 'now' });
  await assert.rejects(service.createCheckout({ userId: 'u_iyz_1', currency: 'TRY', buyer, ...FOUNDER_CHECKOUT }), code('E_FOUNDER_INELIGIBLE'));
});

test('kurucu süresi dolunca iyzico liste planına geçirilir; onay metnindeki tutar sonraki tahsilattır', async () => {
  const NEW = 'a4f1b9d2-vctest-0000-0000-000000000099';
  const { service, store, sub, clock, fetch } = await iyzico({ api: founderApi(), checkout: FOUNDER_CHECKOUT, routes: { [UPGRADE]: { json: { status: 'success', data: { referenceCode: NEW } } } } });
  assert.equal(sub.founder, true);
  assert.equal(sub.founderUntil, Date.parse('2028-01-10T10:00:00Z'));
  clock.t = sub.periodEnd - 36 * DAY_MS;
  assert.equal((await service.runDueJobs()).founderEnded, 0);
  clock.t = sub.periodEnd - 30 * DAY_MS;
  const sum = await service.runDueJobs();
  assert.equal(sum.founderEnded, 1);
  assert.equal(sum.consentRequested, 1);
  const up = fetch.calls.find((c) => c.key === UPGRADE).body;
  assert.equal(up.newPricingPlanReferenceCode, TEST_ENV.IYZICO_PLAN_PRO_YEARLY);
  assert.equal(up.upgradePeriod, 'NEXT_PERIOD');
  const req = (await store.listOutbox()).find((m) => m.kind === 'renewal_consent_request');
  assert.equal(req.data.renewalPrice, 4899900);
  // Eski referansın UPGRADED durumu aboneliği bitirmez
  const old = founderApi();
  old.data.subscriptionStatus = 'UPGRADED';
  fetch.routes[SUB] = old;
  await deliver(service, { ...fixture('iyzico/subscription.order.success.json'), iyziReferenceCode: 'up-1', iyziEventTime: clock.t });
  const s = await store.getSubscription(sub.id);
  assert.equal(s.status, 'active');
  assert.equal(s.providerSubscriptionId, NEW);
  assert.equal((await store.listSubscriptions()).length, 1);
});

test('liste planına geçilemezse onay metni gerçek (kurucu) tahsilatı gösterir ve o dönem artık değiştirilmez', async () => {
  const { service, store, sub, clock, fetch } = await iyzico({ api: founderApi(), checkout: FOUNDER_CHECKOUT });
  clock.t = sub.periodEnd - 30 * DAY_MS;
  await service.runDueJobs();
  assert.ok((await audits(store)).includes('founder_switch_failed'));
  assert.equal((await store.listOutbox()).find((m) => m.kind === 'renewal_consent_request').data.renewalPrice, 2939900);
  fetch.routes[UPGRADE] = { json: { status: 'success', data: {} } };
  clock.t += DAY_MS;
  assert.equal((await service.runDueJobs()).founderEnded, 0);
});

// ───────────── 5: yenileme onayı ile gerçek yenileme ─────────────

const P = 'sub_01jvctest0000000000000001';
const pUser = { userId: 'u_paddle_1' };
const TEXT = 'yenileme-onayi/1';
async function paddleYearly({ mutate, ...opts } = {}) {
  const ctx = makeService({ now: Date.parse('2027-01-10T10:00:05Z'), routes: { [`POST /subscriptions/${P}/cancel`]: { json: { data: {} } }, [`PATCH /subscriptions/${P}`]: { json: { data: {} } } }, ...opts });
  for (const name of ['subscription.created', 'transaction.completed']) {
    const o = JSON.parse(fixtureText(`paddle/${name}.json`));
    mutate?.(o, name);
    const raw = JSON.stringify(o);
    await ctx.service.handleWebhook('paddle', raw, { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(ctx.clock.t / 1000)) });
  }
  const [sub] = await ctx.store.findSubscriptionsByUser('u_paddle_1');
  return { ...ctx, sub };
}
const patches = (fetch) => fetch.calls.filter((c) => c.key === `PATCH /subscriptions/${P}`);

test('ret sonra onay (son günden önce): Paddle iptali geri alınır, abonelik sürer', async () => {
  const { service, store, clock, sub, fetch } = await paddleYearly();
  clock.t = sub.periodEnd - 20 * DAY_MS;
  const decide = (decision) => service.renewalDecision({ actor: pUser, subscriptionId: sub.id, decision, textVersion: TEXT });
  await decide('decline');
  const r = await decide('grant');
  assert.equal(r.renewal.decision, 'granted');
  assert.equal(r.renewal.renewalPrice, 104900, 'istek gönderilmeden verilen onayda da tutar kanıttadır');
  assert.deepEqual(patches(fetch).map((c) => c.body), [{ scheduled_change: null }]);
  const s = await store.getSubscription(sub.id);
  assert.equal(s.cancelAtPeriodEnd, false);
  assert.deepEqual(s.renewal.evidence.map((e) => e.kind), ['declined', 'granted']);
});

test('ret sonra onay: sağlayıcı iptali geri almazsa onay kaydedilmez', async () => {
  const { service, store, clock, sub, fetch } = await paddleYearly();
  clock.t = sub.periodEnd - 20 * DAY_MS;
  await service.renewalDecision({ actor: pUser, subscriptionId: sub.id, decision: 'decline' });
  fetch.routes[`PATCH /subscriptions/${P}`] = { status: 500, json: { error: { code: 'x' } } };
  await assert.rejects(service.renewalDecision({ actor: pUser, subscriptionId: sub.id, decision: 'grant', textVersion: TEXT }), code('E_PROVIDER'));
  const s = await store.getSubscription(sub.id);
  assert.equal(s.renewal.decision, 'declined');
  assert.equal(s.cancelAtPeriodEnd, true);
});

test('iyzico: ret geri alınamaz; onay reddedilir ve kanıtta ret kalır', async () => {
  const api = founderApi();
  api.data.pricingPlanReferenceCode = TEST_ENV.IYZICO_PLAN_PRO_YEARLY;
  const { service, store, clock, sub } = await iyzico({ api, checkout: { plan: 'pro', interval: 'yearly' } });
  clock.t = sub.periodEnd - 20 * DAY_MS;
  await service.renewalDecision({ actor: user, subscriptionId: sub.id, decision: 'decline' });
  await assert.rejects(service.renewalDecision({ actor: user, subscriptionId: sub.id, decision: 'grant', textVersion: TEXT }), code('E_RESUME_UNSUPPORTED'));
  assert.equal((await store.getSubscription(sub.id)).renewal.decision, 'declined');
});

test('ret sonra vazgeçme (resume): açık onay ister ve kanıta yazar; son günden sonra reddedilir', async () => {
  const { service, store, clock, sub, fetch } = await paddleYearly();
  clock.t = sub.periodEnd - 20 * DAY_MS;
  await service.renewalDecision({ actor: pUser, subscriptionId: sub.id, decision: 'decline' });
  await assert.rejects(service.resume({ actor: pUser, subscriptionId: sub.id }), code('E_CONSENT_REQUIRED'));
  await assert.rejects(service.resume({ actor: pUser, subscriptionId: sub.id, textVersion: 'eski/0' }), code('E_CONSENT_TEXT'));
  assert.equal(patches(fetch).length, 0);
  const s = await service.resume({ actor: pUser, subscriptionId: sub.id, textVersion: TEXT });
  assert.equal(s.cancelAtPeriodEnd, false);
  assert.equal(s.renewal.decision, 'granted');
  assert.equal(s.renewal.channel, 'account_resume');
  await service.renewalDecision({ actor: pUser, subscriptionId: sub.id, decision: 'decline' });
  clock.t = sub.periodEnd - DAY_MS;
  await assert.rejects(service.resume({ actor: pUser, subscriptionId: sub.id, textVersion: TEXT }), code('E_CONSENT_LATE'));
  assert.equal((await store.getSubscription(sub.id)).cancelAtPeriodEnd, true);
});

test('Paddle kurucu fiyatı: yenilemeden önce liste fiyatına tahsilatsız geçilir', async () => {
  const { service, store, clock, sub, fetch } = await paddleYearly({ mutate: (o, name) => { if (name === 'subscription.created') o.data.custom_data.voltcad.founder = true; } });
  assert.equal(sub.founder, true);
  clock.t = sub.periodEnd - 30 * DAY_MS;
  assert.equal((await service.runDueJobs()).founderEnded, 1);
  assert.deepEqual(patches(fetch)[0].body, { items: [{ price_id: TEST_ENV.PADDLE_PRICE_PRO_YEARLY, quantity: 1 }], discount: null, proration_billing_mode: 'do_not_bill' });
  assert.equal((await store.listOutbox()).find((m) => m.kind === 'renewal_consent_request').data.renewalPrice, 104900);
});

// ───────────── 6: geç düzenlenen belgeler ─────────────

const PROFILE = { type: 'individual', name: 'Deneme Kullanıcı', taxId: '10000000146', address: 'Örnek Mah. 1', city: 'Ankara', country: 'TR' };

test('profil sonradan gelince iş satış ve iade belgesini düzenler; bir kez', async () => {
  let profile = null;
  const { service, store, sub, clock, invoiceProvider } = await iyzico({ billingProfile: async () => profile, routes: { [REFUND]: { json: { status: 'success', paymentTransactionId: 'pt-9' } } } });
  await service.refund({ actor: admin, subscriptionId: sub.id, mode: 'amount', amount: 1000, idempotencyKey: 'k' });
  let [pay] = await store.listPayments(sub.id);
  assert.equal(pay.invoice.status, 'pending_profile');
  assert.equal((await store.listRefunds(pay.id))[0].invoice.status, 'no_original');
  assert.equal((await service.runDueJobs()).invoicesIssued, 0);
  profile = PROFILE;
  clock.t += 3_600_000;
  const sum = await service.runDueJobs();
  assert.equal(sum.invoicesIssued, 1);
  assert.equal(sum.refundDocsIssued, 1);
  [pay] = await store.listPayments(sub.id);
  assert.equal(pay.invoice.status, 'issued');
  assert.equal(invoiceProvider.documents.get(pay.invoice.documentId).draft.lines[0].description, 'VoltCAD standard abonelik hizmeti (aylık)');
  assert.equal((await store.listRefunds(pay.id))[0].invoice.status, 'issued');
  assert.ok((await kinds(store)).includes('invoice_issued'));
  assert.equal((await service.runDueJobs()).invoicesIssued, 0);
  assert.equal(invoiceProvider.documents.size, 2);
});

test('entegratör belgeyi kesip yanıtı kaybolursa yeniden denemede ikinci belge kesilmez (iptal edilmiş abonelikte de)', async () => {
  const { service, store, sub, clock, invoiceProvider } = await iyzico({ billingProfile: async () => null, routes: { [REFUND]: { json: { status: 'success' } } } });
  service.billingProfile = async () => PROFILE;
  const issue = MemoryInvoiceProvider.prototype.issue;
  invoiceProvider.issue = async (d) => { await issue.call(invoiceProvider, d); throw new BillingError('E_TIMEOUT'); };
  await service.runDueJobs();
  let [pay] = await store.listPayments(sub.id);
  assert.equal(pay.invoice.status, 'failed');
  delete invoiceProvider.issue;
  await service.cancel({ actor: user, subscriptionId: sub.id, when: 'now', refund: 'none' });
  clock.t += 3_600_000;
  assert.equal((await service.runDueJobs()).invoicesIssued, 1);
  [pay] = await store.listPayments(sub.id);
  assert.equal(pay.invoice.attempts, 3);
  assert.equal(invoiceProvider.documents.size, 1);
});

test('yasal süre yaklaşırken bir kez uyarılır; entegratör yokken de belge beklemede kalır', async () => {
  const { service, store, clock } = await iyzico({ billingProfile: async () => null });
  clock.t += 4 * DAY_MS;
  assert.equal((await service.runDueJobs()).invoiceWarnings, 0);
  clock.t += DAY_MS;
  assert.equal((await service.runDueJobs()).invoiceWarnings, 1);
  assert.equal((await service.runDueJobs()).invoiceWarnings, 0);
  assert.ok((await kinds(store)).includes('billing_profile_required'));
  assert.ok((await audits(store)).includes('invoice_deadline_near'));

  const none = await iyzico({ invoice: false });
  assert.equal((await none.store.listPayments(none.sub.id))[0].invoice.status, 'pending_provider');
  none.service.invoice = new MemoryInvoiceProvider();
  assert.equal((await none.service.runDueJobs()).invoicesIssued, 1);
});
