// Uçtan uca dünya: hesap + ödeme sunucusu, bulut depo sunucusu ve SAHTE ödeme sağlayıcıları, hepsi aynı süreçte ve yalnız
// 127.0.0.1 üzerinde gerçek HTTP ile. Dış ağ, gerçek anahtar ve gerçek para yok. Bütün hizmetler tek oynatılabilir saati kullanır.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startServer, clock, registerAndVerify, loginDesktop, deviceHash } from './_helpers.js';
import { createBillingBridge } from '../src/billing-bridge.js';
import { createBilling, MemoryStore, MemoryInvoiceProvider, signPaddle } from '../billing/src/index.js';
import { createFromConfig } from '../storage/src/index.js';
import { readConfig } from '../storage/src/config.js';
import { nodeVerifier } from '../../src/store/trust.js';
import { createLicenseManager, memoryStorage } from '../../src/license/manager.js';
import { createAccountApi } from '../../src/license/api.js';
import { syncEntitlement } from '../../src/license/sync.js';
import { createServiceTokenSource } from '../../src/license/servicetoken.js';
import { createCloudClient } from '../../src/cloud/client.js';
import { createCloudSession } from '../../src/cloud/session.js';
import { LEGAL_DOCS } from '../../src/legal/texts.generated.js';
import { createAcceptanceStore, acceptanceProof, pickDocs, fillOrder, orderFields, WAIVER_DOC, WAIVER_TEXT } from '../../src/legal/model.js';

export const DAY = 86400000;
export const SERVICE_SECRET = 'deneme-servis-belirteci-0123456789abcdef';
const verifiers = [nodeVerifier(crypto)];
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const wide = { capacity: 10000, perMs: 1000 };
const RULES = { login_account: wide, login_ip: wide, register_ip: wide, email_send: wide, mfa: wide, token: wide, entitlement: wide, global: wide };

const BILLING_ENV = {
  BILLING_MODE: 'sandbox', PADDLE_API_KEY: 'sahte-paddle-anahtari', PADDLE_WEBHOOK_SECRET: 'sahte-paddle-sirri',
  PADDLE_PRICE_PRO_YEARLY: 'pri_pro_y', PADDLE_PRICE_TEAM_YEARLY: 'pri_team_y', PADDLE_PRICE_STANDARD_MONTHLY: 'pri_std_m',
  IYZICO_API_KEY: 'sahte-iyzico-anahtari', IYZICO_SECRET_KEY: 'sahte-iyzico-sirri', IYZICO_MERCHANT_ID: '10000001',
  IYZICO_CALLBACK_URL: 'https://hesap.test/billing/iyzico/callback', IYZICO_PLAN_STANDARD_MONTHLY: 'plan-std-m',
};

const listen = (server, port = 0) => new Promise((r) => { server.listen(port, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)); });
const close = (server) => new Promise((r) => { server.close(r); server.closeAllConnections?.(); });

/** Sahte Paddle + iyzico: abonelik durumunu tutar, çağrıları kaydeder. state.down: bağlantıyı keser (hizmet kapalı), state.pending: iyzico ödemeyi bekletir */
async function fakeProviders(now) {
  const calls = [], subs = new Map(), iyzico = new Map(), tokens = new Map();
  const state = { down: false };
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    if (state.down) { req.socket.destroy(); return; }
    const u = new URL(req.url, 'http://x'), body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, path: u.pathname, body });
    const send = (json, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    let m;
    if (req.method === 'POST' && u.pathname === '/transactions') { send({ data: { id: `txn_${++n}`, checkout: { url: `https://sandbox-odeme.test/${n}` } } }); return; }
    if ((m = /^\/subscriptions\/([^/]+)$/.exec(u.pathname))) { send({ data: subs.get(m[1]) }); return; }
    if ((m = /^\/subscriptions\/([^/]+)\/cancel$/.exec(u.pathname))) {
      const s = subs.get(m[1]);
      if (body.effective_from === 'immediately') s.status = 'canceled';
      else s.scheduled_change = { action: 'cancel', effective_at: s.current_billing_period.ends_at };
      send({ data: s });
      return;
    }
    if (u.pathname === '/v2/subscription/checkoutform/initialize') {
      const token = `iyz-token-${++n}`;
      tokens.set(token, body);
      send({ status: 'success', token, checkoutFormContent: '<div id="iyzipay-checkout-form"></div>' });
      return;
    }
    if ((m = /^\/v2\/subscription\/checkoutform\/([^/]+)$/.exec(u.pathname))) {
      const referenceCode = `iyz-sub-${m[1]}`, t = now();
      iyzico.set(referenceCode, { referenceCode, pricingPlanReferenceCode: tokens.get(m[1]).pricingPlanReferenceCode, customerReferenceCode: 'c1', subscriptionStatus: 'ACTIVE', startDate: t,
        orders: [{ referenceCode: `ord-${n}`, price: 1649, currencyCode: 'TRY', startPeriod: t, endPeriod: t + 31 * DAY, orderStatus: 'SUCCESS', paymentAttempts: [{ paymentId: 21000000 + n, paymentStatus: 'SUCCESS' }] }] });
      if (state.pending) { const d = iyzico.get(referenceCode); Object.assign(d, { subscriptionStatus: 'PENDING', later: d.orders, orders: [] }); }
      send({ status: 'success', data: { referenceCode } });
      return;
    }
    if ((m = /^\/v2\/subscription\/subscriptions\/([^/]+)\/cancel$/.exec(u.pathname))) { iyzico.get(m[1]).subscriptionStatus = 'CANCELED'; send({ status: 'success' }); return; }
    if ((m = /^\/v2\/subscription\/subscriptions\/([^/]+)$/.exec(u.pathname))) { send({ status: 'success', data: iyzico.get(m[1]) }); return; }
    send({ error: { code: 'not_found' } }, 404);
  });
  const url = await listen(server);
  return { url, calls, subs, iyzico, state, close: () => close(server) };
}

export async function startWorld() {
  const now = clock(Date.UTC(2027, 0, 10, 9, 0, 0));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-e2e-'));
  const providers = await fakeProviders(now);

  // depo: önce kapı ayrılır (hesap sunucusu adresi bilmeli); anahtar kümesi hesap sunucusunun JWKS çıktısıdır
  const probe = http.createServer();
  const storageUrl = await listen(probe), storagePort = Number(new URL(storageUrl).port);
  await close(probe);
  const s = await startServer({ now, config: { rateRules: RULES, storage: { url: storageUrl, serviceToken: SERVICE_SECRET } } });
  const jwks = await (await fetch(s.base + '/.well-known/jwks.json')).text();
  const cfg = readConfig({ STORAGE_DATA_DIR: path.join(dir, 'depo'), STORAGE_TOKEN_KEYS: jwks, STORAGE_TOKEN_ISSUER: s.base, STORAGE_SERVICE_TOKEN: SERVICE_SECRET });
  let depo = null;
  const storage = {
    url: storageUrl, dir: cfg.dataDir,
    async start() { depo = await createFromConfig(cfg, { now }); await listen(depo.server, storagePort); },
    async stop() { if (depo) await close(depo.server); depo = null; },
    /** Diskteki bütün nesne dosyaları */
    blobs() {
      const root = path.join(cfg.dataDir, 'blobs');
      return fs.existsSync(root) ? fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)) : [];
    },
    meta: () => JSON.parse(fs.readFileSync(path.join(cfg.dataDir, 'meta.json'), 'utf8')),
  };
  await storage.start();

  // ödeme: hesap sunucusunun kökeninde, sahte sağlayıcılara gerçek HTTP ile bağlanır
  const bridge = createBillingBridge(s.app);
  const store = new MemoryStore();
  const billing = createBilling({
    env: BILLING_ENV, overrides: { paddle: { baseUrl: providers.url }, iyzico: { baseUrl: providers.url } }, store, invoiceProvider: new MemoryInvoiceProvider(), now,
    billingProfile: async () => ({ type: 'individual', name: 'Deneme', taxId: '10000000146', address: 'Örnek Mah. 1', city: 'Ankara', country: 'TR', email: 'd@example.invalid' }),
    ...bridge.options,
  });
  bridge.attach(billing);

  let evt = 0;
  /** İmzalı Paddle webhook'u (sağlayıcının yaptığı gibi HTTP ile) */
  function paddleHook(event_type, data) {
    evt++;
    const raw = JSON.stringify({ event_id: `evt_${evt}`, event_type, occurred_at: new Date(now() + evt).toISOString(), data });
    return fetch(s.base + '/billing/webhooks/paddle', { method: 'POST', headers: { 'content-type': 'application/json', 'paddle-signature': signPaddle(raw, BILLING_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(now() / 1000)) }, body: raw });
  }
  /** Kullanıcı sahte ödeme sayfasında ödedi: Paddle aboneliği açar ve iki olay gönderir */
  async function paddlePay({ months = 12 } = {}) {
    const tx = providers.calls.filter((c) => c.path === '/transactions').at(-1).body;
    const id = `sub_p${evt + 1}`, end = new Date(now());
    end.setUTCMonth(end.getUTCMonth() + months);
    const period = { starts_at: new Date(now()).toISOString(), ends_at: end.toISOString() };
    const sub = { id, status: 'active', customer_id: 'ctm_1', currency_code: 'USD', current_billing_period: period, scheduled_change: null, items: [{ quantity: tx.items[0].quantity, price: { id: tx.items[0].price_id } }], custom_data: tx.custom_data };
    providers.subs.set(id, sub);
    const a = await paddleHook('subscription.created', sub);
    const b = await paddleHook('transaction.completed', { id: `txn_done_${id}`, status: 'completed', subscription_id: id, currency_code: 'USD', billing_period: period, details: { totals: { grand_total: '104900', tax: '0' }, line_items: [{ id: 'li_1' }] } });
    return { id, end: end.getTime(), statuses: [a.status, b.status] };
  }
  const iyzicoPay = (token) => fetch(s.base + '/billing/iyzico/callback', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `token=${token}` });

  /** Bir kullanıcının bilgisayarı: gerçek istemci mantığı (lisans yöneticisi, hizmet belirteci, bulut oturumu) */
  async function signedIn(email, password, device = email) {
    const login = await loginDesktop(s, email, password);
    const sent = []; // istemcinin gönderdiği her istek
    const send = async (rq) => { sent.push(rq); return fetch(rq.url, { method: rq.method, headers: rq.headers, body: rq.body ?? undefined, redirect: 'error' }); };
    const manager = createLicenseManager({ config: { issuer: s.base, keys: s.keys.map((k) => ({ kid: k.kid, x: k.x })), mode: 'strict' }, storage: memoryStorage(), deviceHash: async () => deviceHash(device), verifiers, now });
    await manager.init();
    const api = createAccountApi({ issuer: s.base, send, now, onSession: (x) => manager.setSession(x) });
    api.setSession(login);
    const tokens = createServiceTokenSource({ getApi: () => api, manager, now, verifiers });
    const cloud = createCloudClient({ baseUrl: storageUrl, send, token: (o) => tokens.get(o) });
    const session = createCloudSession({ client: cloud, now });
    const sync = (activate = true) => syncEntitlement({ api, manager, activate, deviceName: 'e2e' });
    return { email, password, sent, manager, api, tokens, cloud, session, sync, login, userId: s.ctx.store.userByEmail(email).id };
  }
  const client = async (email) => signedIn(email, await registerAndVerify(s, email));

  return {
    now, s, storage, providers, billing, bridge, store, paddleHook, paddlePay, iyzicoPay, client, signedIn,
    async close() { await storage.stop(); await s.close(); await providers.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** src/ext/legal.js requireAcceptance ile aynı kaydı üretir (pencere olmadan): kullanıcı bütün kutuları işaretledi */
export function acceptAll(context, { order = null, lang = 'tr', now }) {
  const ds = pickDocs(LEGAL_DOCS, lang), store = createAcceptanceStore(null, { now });
  const evidence = (d) => {
    const tr = d.lang === 'tr' ? null : LEGAL_DOCS.find((x) => x.id === d.id && x.lang === 'tr');
    return { context, ...(tr ? { trHash: tr.hash } : {}),
      ...(order && orderFields(d.body).length ? { order: order.no, filledHash: sha(fillOrder(d.body, order)), ...(tr ? { trFilledHash: sha(fillOrder(tr.body, order)) } : {}) } : {}) };
  };
  for (const d of ds.filter((x) => x.requires.includes(context))) store[d.kind === 'notice' ? 'acknowledge' : 'accept'](d, evidence(d));
  const w = ds.find((d) => d.id === WAIVER_DOC);
  if (order) store.waive(w, { ...evidence(w), order: order.no, text: WAIVER_TEXT, textHash: sha(WAIVER_TEXT) });
  return { ok: true, waiver: !!order, proof: acceptanceProof(store, ds), stored: true };
}
export const BUYER = Object.freeze({ name: 'Ayşe', surname: 'Örnek', email: 'ayse@example.invalid', gsmNumber: '+905000000000', identityNumber: '11111111110', billingAddress: { address: 'Örnek Sok. 1', city: 'Ankara', country: 'Türkiye', zipCode: '06000', contactName: 'Ayşe Örnek' } });
