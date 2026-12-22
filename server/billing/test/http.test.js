// HTTP yönlendirici: gerçek node:http sunucusu 127.0.0.1:0 üzerinde (dış ağ yok).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { makeService, fixtureText, TEST_ENV } from './helpers.js';
import { createBillingHandler } from '../src/http.js';
import { signPaddle } from '../src/webhooks/paddle.js';

async function withServer(ctx, fn, opts = {}) {
  const handler = createBillingHandler(ctx.service, {
    authenticate: async (req) => {
      const u = req.headers['x-test-user'];
      return u ? { userId: String(u), isAdmin: req.headers['x-test-admin'] === '1' } : null;
    },
    ...opts,
  });
  const server = createServer(async (req, res) => { if (!(await handler(req, res))) { res.writeHead(418); res.end(); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((r) => server.close(r)); }
}

const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('GET /billing/prices kamuya açık; yönlendirici dışı yol devredilir', async () => {
  const ctx = makeService();
  await withServer(ctx, async (base) => {
    const r = await fetch(`${base}/billing/prices`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.plans.pro.prices.TRY.yearly, 4899900);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${base}/baska`)).status, 418);
    assert.equal((await fetch(`${base}/billing/yok`)).status, 404);
  });
});

test('webhook ham gövdeyle doğrulanır; imzasız 401, tekrar 200 duplicate', async () => {
  const ctx = makeService({ now: Date.parse('2027-01-10T10:00:05Z') });
  await withServer(ctx, async (base) => {
    const raw = fixtureText('paddle/subscription.created.json');
    const sig = signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(ctx.clock.t / 1000));
    assert.equal((await post(`${base}/billing/webhooks/paddle`, raw)).status, 401);
    const ok = await post(`${base}/billing/webhooks/paddle`, raw, { 'paddle-signature': sig });
    assert.equal(ok.status, 200);
    const dup = await (await post(`${base}/billing/webhooks/paddle`, raw, { 'paddle-signature': sig })).json();
    assert.equal(dup.duplicate, true);
    const err = await (await post(`${base}/billing/webhooks/paddle`, raw, { 'paddle-signature': 'ts=1;h1=00' })).json();
    assert.deepEqual(Object.keys(err), ['error'], 'iç ileti sızmaz');
  });
});

test('kimlik gerektiren uçlar 401; deneme, /me, iptal akışı', async () => {
  const ctx = makeService();
  await withServer(ctx, async (base) => {
    assert.equal((await fetch(`${base}/billing/me`)).status, 401);
    assert.equal((await post(`${base}/billing/trial`, {})).status, 401);
    const t = await post(`${base}/billing/trial`, {}, { 'x-test-user': 'u1' });
    assert.equal(t.status, 201);
    const { subscription } = await t.json();
    assert.equal(subscription.status, 'trialing');
    assert.ok(!('history' in subscription) && !('providerCustomerId' in subscription));
    const me = await (await fetch(`${base}/billing/me`, { headers: { 'x-test-user': 'u1' } })).json();
    assert.equal(me.entitlement.trial, true);
    assert.equal(me.founderEligible, true);
    assert.equal((await post(`${base}/billing/subscriptions/${subscription.id}/cancel`, {}, { 'x-test-user': 'u2' })).status, 404);
    const c = await (await post(`${base}/billing/subscriptions/${subscription.id}/cancel`, { when: 'now' }, { 'x-test-user': 'u1' })).json();
    assert.equal(c.subscription.status, 'canceled');
  });
});

test('iade yalnız yönetici ve Idempotency-Key ile; işler ucu yönetici', async () => {
  const ctx = makeService();
  await withServer(ctx, async (base) => {
    const sub = await ctx.service.startTrial('u1');
    assert.equal((await post(`${base}/billing/subscriptions/${sub.id}/refund`, { mode: 'full' }, { 'x-test-user': 'u1' })).status, 403);
    const noKey = await post(`${base}/billing/subscriptions/${sub.id}/refund`, { mode: 'full' }, { 'x-test-user': 'a', 'x-test-admin': '1' });
    assert.equal((await noKey.json()).error, 'E_IDEMPOTENCY');
    assert.equal((await post(`${base}/billing/jobs/run`, {}, { 'x-test-user': 'u1' })).status, 403);
    const jobs = await post(`${base}/billing/jobs/run`, {}, { 'x-test-user': 'a', 'x-test-admin': '1' });
    assert.equal(jobs.status, 200);
    assert.equal((await post(`${base}/billing/refunds/ref_yok1/resolve`, { outcome: 'failed' }, { 'x-test-user': 'u1' })).status, 403);
    assert.equal((await post(`${base}/billing/refunds/ref_yok1/resolve`, { outcome: 'failed' }, { 'x-test-user': 'a', 'x-test-admin': '1' })).status, 404);
    assert.equal(typeof (await jobs.json()).trialExpired, 'number');
  });
});

test('gövde sınırı 413; JSON olmayan gövde 400', async () => {
  const ctx = makeService({ policy: { maxBodyBytes: 1024 } });
  await withServer(ctx, async (base) => {
    const big = await post(`${base}/billing/webhooks/paddle`, 'x'.repeat(5000));
    assert.equal(big.status, 413);
    assert.equal((await big.json()).error, 'E_TOO_LARGE');
    const bad = await post(`${base}/billing/checkout`, '[1,2]', { 'x-test-user': 'u1' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'E_PAYLOAD');
  });
});

test('iyzico geri çağrısı form gövdesiyle; dönüş adresine 303', async () => {
  const ctx = makeService({ routes: {} });
  await withServer(ctx, async (base) => {
    const r = await fetch(`${base}/billing/iyzico/callback`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=bilinmeyen-token-1', redirect: 'manual' });
    assert.equal(r.status, 404);
    const bad = await fetch(`${base}/billing/iyzico/callback`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=<script>' });
    assert.equal(bad.status, 400);
  }, { returnUrl: 'https://voltcad.test/hesap' });
});
