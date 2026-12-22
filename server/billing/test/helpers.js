// Test yardımcıları: örnek yükler, sahte fetch (ağ yok), hizmet kurulumu.
import { readFileSync } from 'node:fs';
import { loadBillingConfig } from '../src/config.js';
import { loadPriceTable } from '../src/prices.js';
import { PaddleClient } from '../src/providers/paddle.js';
import { IyzicoClient } from '../src/providers/iyzico.js';
import { BillingService } from '../src/service.js';
import { MemoryStore } from '../src/store.js';
import { MemoryInvoiceProvider } from '../src/invoice/adapter.js';

export const fixtureText = (p) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');
export const fixture = (p) => JSON.parse(fixtureText(p));

export const TEST_ENV = Object.freeze({
  BILLING_MODE: 'sandbox',
  PADDLE_API_KEY: 'pdl_sdbx_apikey_vctest_not_real',
  PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_vctest_not_a_real_secret',
  PADDLE_PRICE_PRO_YEARLY: 'pri_01jvctestproyearly000000001',
  PADDLE_PRICE_STANDARD_MONTHLY: 'pri_01jvcteststdmonthly00000001',
  PADDLE_PRICE_TEAM_YEARLY: 'pri_01jvctestteamyearly00000001',
  IYZICO_API_KEY: 'sandbox-vctest-api-key-not-real',
  IYZICO_SECRET_KEY: 'sandbox-vctest-secret-key-not-real',
  IYZICO_MERCHANT_ID: '10000001',
  IYZICO_CALLBACK_URL: 'https://voltcad.test/billing/iyzico/callback',
  IYZICO_PLAN_STANDARD_MONTHLY: '9a8b7c6d-vctest-plan-standard-monthly',
  IYZICO_PLAN_PRO_YEARLY: '9a8b7c6d-vctest-plan-pro-yearly',
  IYZICO_PLAN_PRO_YEARLY_FOUNDER: '9a8b7c6d-vctest-plan-pro-yearly-founder',
});

/**
 * Sahte fetch: "METHOD /yol" → işleyici. Çağrılar `calls` dizisine yazılır.
 * İşleyici { status?, json } döner ya da fırlatır.
 */
export function fakeFetch(routes = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || 'GET'} ${u.pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ key, url, headers: init.headers, body, rawBody: init.body ?? null });
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found' }, status: 'failure', errorCode: 'NOT_FOUND' }), { status: 404 });
    const r = typeof h === 'function' ? await h({ body, url: u, headers: init.headers }) : h;
    // { status, json } sarmalayıcısı ya da doğrudan JSON gövdesi (iyzico gövdelerinde "status":"success" alanı vardır)
    const wrapped = r && typeof r === 'object' && 'json' in r;
    return new Response(JSON.stringify(wrapped ? r.json : r), { status: wrapped ? (r.status ?? 200) : 200 });
  };
  fn.calls = calls;
  fn.routes = routes;
  return fn;
}

export const T0 = Date.parse('2027-01-10T12:00:00Z');

export function makeService({ now = T0, routes = {}, policy = {}, invoice = true, billingProfile, env = TEST_ENV } = {}) {
  const clock = { t: now };
  const fetch = fakeFetch(routes);
  const config = loadBillingConfig(env, { policy: { resyncFromApi: false, ...policy } });
  const table = loadPriceTable();
  const store = new MemoryStore();
  const invoiceProvider = invoice ? new MemoryInvoiceProvider({ eInvoiceTaxpayers: ['1234567890'] }) : null;
  const entCalls = [];
  const service = new BillingService({
    config, table, store,
    providers: { paddle: new PaddleClient(config.paddle, { fetch }), iyzico: new IyzicoClient(config.iyzico, { fetch }) },
    invoiceProvider,
    billingProfile: billingProfile ?? (async () => ({ type: 'individual', name: 'Deneme Kullanıcı', taxId: '10000000146', address: 'Örnek Mah. 1', city: 'Ankara', country: 'TR', email: 'deneme@example.invalid' })),
    onEntitlementChange: (userId, ent) => { entCalls.push({ userId, ent }); },
    now: () => clock.t,
  });
  return { service, store, fetch, clock, config, table, invoiceProvider, entCalls };
}
