// @voltcad/billing — dışa açık API. Hesap/yetki sunucusu (Ü6.1/Ü6.2) bu modülü kendi HTTP sunucusuna bağlar:
//   const bridge = createBillingBridge(app);                      // server/src/billing-bridge.js
//   const billing = createBilling({ env: process.env, store, invoiceProvider, billingProfile, ...bridge.options });
//   bridge.attach(billing);                                       // /billing/* hesap sunucusunun kökeninde
//   setInterval(() => billing.service.runDueJobs().then(bridge.reconcile), 3_600_000);
import { loadBillingConfig, providerReadiness } from './config.js';
import { loadPriceTable } from './prices.js';
import { PaddleClient } from './providers/paddle.js';
import { IyzicoClient } from './providers/iyzico.js';
import { BillingService } from './service.js';
import { createBillingHandler } from './http.js';
import { MemoryStore } from './store.js';
import { createLegal } from '../../src/legal.js';

export { loadBillingConfig, providerReadiness, assertSandboxUrl, DEFAULT_POLICY, SANDBOX_HOSTS } from './config.js';
export { loadPriceTable, validatePriceTable, quote, founderPrice, founderOffer, planSupportedByProvider, splitVat, publicPriceList, providerForCurrency } from './prices.js';
export { verifyPaddleSignature, signPaddle, normalizePaddleEvent, paddleSubscriptionSnapshot } from './webhooks/paddle.js';
export { verifyIyzicoSignature, signIyzico, normalizeIyzicoEvent, iyzicoSubscriptionSnapshot, iyzicoEventKey } from './webhooks/iyzico.js';
export { PaddleClient } from './providers/paddle.js';
export { IyzicoClient, iyzicoAuthHeaders, iyzicoPricingPlanPayloads } from './providers/iyzico.js';
export { STATES, TRANSITIONS, canTransition, transition, entitlementFor } from './lifecycle.js';
export { requiresRenewalConsent, renewalSchedule, dueRenewalActions, recordRenewalDecision } from './renewal.js';
export { computeRefund, validateRefundAmount } from './refunds.js';
export { MemoryInvoiceProvider, assertInvoiceProvider, buildInvoiceDraft, buildRefundDraft, validateBuyer, isValidTckn, isValidVkn, INVOICE_PROVIDER_METHODS } from './invoice/adapter.js';
export { MemoryStore, FileStore } from './store.js';
export { BillingService } from './service.js';
export { createBillingHandler, publicSub } from './http.js';
export { BillingError, Secret } from './util.js';

/** Hepsi bir arada kurulum. Anahtarı tanımlı olmayan sağlayıcı devre dışı kalır (ilgili uçlar 503). */
export function createBilling({ env = process.env, overrides = {}, store = new MemoryStore(), fetch: fetchImpl = globalThis.fetch, invoiceProvider = null, billingProfile = null, onEntitlementChange = null, purchaseProblem = null, authenticate, trials, returnUrl, now, log = console.error, legal = createLegal(now ? { now } : {}) } = {}) {
  const config = loadBillingConfig(env, overrides);
  const table = loadPriceTable(overrides.priceTablePath);
  const ready = providerReadiness(config);
  const providers = {};
  if (ready.paddle) providers.paddle = new PaddleClient(config.paddle, { fetch: fetchImpl });
  if (ready.iyzico) providers.iyzico = new IyzicoClient(config.iyzico, { fetch: fetchImpl });
  const service = new BillingService({ config, table, store, providers, invoiceProvider, billingProfile, onEntitlementChange, purchaseProblem, legal, ...(now ? { now } : {}) });
  const handler = createBillingHandler(service, { authenticate, trials, log, returnUrl: returnUrl ?? env.BILLING_RETURN_URL ?? '' });
  return { config, table, service, handler, ready };
}
