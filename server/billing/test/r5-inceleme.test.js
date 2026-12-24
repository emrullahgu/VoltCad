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
