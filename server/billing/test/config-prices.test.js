import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { loadBillingConfig, assertSandboxUrl, providerReadiness } from '../src/config.js';
import { loadPriceTable, validatePriceTable, quote, founderPrice, splitVat, publicPriceList, providerForCurrency } from '../src/prices.js';
import { iyzicoPricingPlanPayloads } from '../src/providers/iyzico.js';
import { TEST_ENV } from './helpers.js';

const code = (c) => (e) => e.code === c;

test('canlı kip kapalı: BILLING_MODE=live ve canlı uç noktalar reddedilir', () => {
  assert.throws(() => loadBillingConfig({ BILLING_MODE: 'live' }), code('E_LIVE_DISABLED'));
  assert.throws(() => assertSandboxUrl('https://api.paddle.com'), code('E_LIVE_DISABLED'));
  assert.throws(() => assertSandboxUrl('https://api.iyzipay.com'), code('E_LIVE_DISABLED'));
  assert.throws(() => assertSandboxUrl('http://sandbox-api.paddle.com'), code('E_LIVE_DISABLED'));
  assert.throws(() => loadBillingConfig({}, { paddle: { baseUrl: 'https://evil.example' } }), code('E_LIVE_DISABLED'));
  assert.equal(assertSandboxUrl('https://sandbox-api.iyzipay.com/v2/x'), 'https://sandbox-api.iyzipay.com');
  assert.equal(assertSandboxUrl('http://127.0.0.1:9999'), 'http://127.0.0.1:9999');
});

test('sırlar JSON, String ve inspect çıktısında görünmez', () => {
  const cfg = loadBillingConfig(TEST_ENV);
  const dump = JSON.stringify(cfg) + String(cfg.paddle.apiKey) + inspect(cfg, { depth: 5 });
  for (const v of [TEST_ENV.PADDLE_API_KEY, TEST_ENV.PADDLE_WEBHOOK_SECRET, TEST_ENV.IYZICO_API_KEY, TEST_ENV.IYZICO_SECRET_KEY]) {
    assert.ok(!dump.includes(v), `sızdı: ${v}`);
  }
  assert.equal(cfg.paddle.apiKey.reveal(), TEST_ENV.PADDLE_API_KEY);
  assert.deepEqual(providerReadiness(cfg), { paddle: true, iyzico: true });
  assert.deepEqual(providerReadiness(loadBillingConfig({})), { paddle: false, iyzico: false });
});

test('plan referansları ortamdan okunur; politika ortamdan ayarlanır ve denetlenir', () => {
  const cfg = loadBillingConfig({ ...TEST_ENV, BILLING_FULL_REFUND_DAYS: '3', PADDLE_WEBHOOK_SECRET: 'a, b' });
  assert.equal(cfg.planRefs.iyzico['pro:yearly:founder'], '9a8b7c6d-vctest-plan-pro-yearly-founder');
  assert.equal(cfg.planRefs.paddle['standard:monthly'], 'pri_01jvcteststdmonthly00000001');
  assert.equal(cfg.policy.fullRefundDays, 3);
  assert.equal(cfg.paddle.webhookSecrets.length, 2);
  assert.equal(cfg.policy.resyncFromApi, true);
  assert.equal(loadBillingConfig({ BILLING_RESYNC: '0' }).policy.resyncFromApi, false);
  assert.throws(() => loadBillingConfig({ BILLING_PAST_DUE_GRACE_DAYS: '-1' }), code('E_CONFIG'));
  assert.throws(() => loadBillingConfig({ BILLING_CONSENT_DEADLINE_DAYS: '40' }), code('E_CONFIG'));
});

test('fiyat tablosu plan §2.3 ile aynı', () => {
  const t = loadPriceTable();
  assert.equal(quote(t, { plan: 'standard', interval: 'monthly', currency: 'TRY' }).amount, 164900);
  assert.equal(quote(t, { plan: 'standard', interval: 'yearly', currency: 'TRY' }).amount, 1299900);
  assert.equal(quote(t, { plan: 'pro', interval: 'monthly', currency: 'TRY' }).amount, 639900);
  assert.equal(quote(t, { plan: 'pro', interval: 'yearly', currency: 'TRY' }).amount, 4899900);
  assert.equal(quote(t, { plan: 'standard', interval: 'monthly', currency: 'USD' }).amount, 3499);
  assert.equal(quote(t, { plan: 'pro', interval: 'yearly', currency: 'USD' }).amount, 104900);
  assert.equal(quote(t, { plan: 'team', interval: 'yearly', currency: 'TRY', seats: 3 }).amount, 3 * 4199900);
  assert.equal(quote(t, { plan: 'team', interval: 'monthly', currency: 'USD', seats: 5 }).amount, 5 * 10900);
  assert.equal(t.trial.days, 30);
  assert.equal(t.trial.extensionDays, 14);
});

test('kurucu indirimi %40, tam birime aşağı: 29.399 TL ve $629', () => {
  const t = loadPriceTable();
  assert.equal(founderPrice(4899900, 40), 2939900);
  assert.equal(founderPrice(104900, 40), 62900);
  const q = quote(t, { plan: 'pro', interval: 'yearly', currency: 'TRY', founder: true });
  assert.equal(q.amount, 2939900);
  assert.equal(q.listAmount, 4899900);
  assert.equal(q.founder, true);
});

test('fiyat hataları: plan, dönem, koltuk, para birimi', () => {
  const t = loadPriceTable();
  assert.throws(() => quote(t, { plan: 'education', interval: 'yearly', currency: 'TRY' }), code('E_PLAN'));
  assert.throws(() => quote(t, { plan: 'pro', interval: 'weekly', currency: 'TRY' }), code('E_INTERVAL'));
  assert.throws(() => quote(t, { plan: 'team', interval: 'yearly', currency: 'TRY', seats: 2 }), code('E_SEATS'));
  assert.throws(() => quote(t, { plan: 'pro', interval: 'yearly', currency: 'EUR' }), code('E_CURRENCY'));
  assert.equal(providerForCurrency(t, 'TRY'), 'iyzico');
  assert.equal(providerForCurrency(t, 'USD'), 'paddle');
  assert.throws(() => providerForCurrency(t, 'GBP'), code('E_CURRENCY'));
});

test('tablo doğrulaması bozuk tutarları yakalar', () => {
  const t = structuredClone(loadPriceTable());
  t.plans.pro.prices.TRY.monthly = 6399.5;
  assert.throws(() => validatePriceTable(t), code('E_PRICE_TABLE'));
  assert.throws(() => validatePriceTable({ schema: 'x' }), code('E_PRICE_TABLE'));
});

test('KDV ayrımı: net + KDV = brüt, %20 dahil', () => {
  for (const g of [164900, 1299900, 639900, 4899900, 2939900, 1, 7]) {
    const s = splitVat(g, 0.2);
    assert.equal(s.net + s.vat, g);
    assert.ok(Math.abs(s.net * 1.2 - g) <= 1);
  }
  assert.deepEqual(splitVat(164900, 0.2), { net: 137417, vat: 27483, gross: 164900, rate: 0.2 });
});

test('kamuya açık fiyat listesi sağlayıcı kimliği içermez', () => {
  const pub = JSON.stringify(publicPriceList(loadPriceTable()));
  assert.ok(!pub.includes('iyzico') && !pub.includes('paddle'));
  assert.ok(pub.includes('"standard"'));
});

test('iyzico fiyatlandırma planı gövdeleri tablodan üretilir', () => {
  const t = loadPriceTable();
  const p = iyzicoPricingPlanPayloads(t, { founderPrice });
  const proY = p.find((x) => x.env === 'IYZICO_PLAN_PRO_YEARLY');
  assert.equal(proY.body.price, '48999.00');
  assert.equal(proY.body.paymentInterval, 'YEARLY');
  assert.equal(p.find((x) => x.env === 'IYZICO_PLAN_PRO_YEARLY_FOUNDER').body.price, '29399.00');
  assert.equal(p.length, 8);
  assert.ok(!p.some((x) => x.env.includes('TEAM')), 'koltuklu plan iyzico planı olarak üretilmez');
});
