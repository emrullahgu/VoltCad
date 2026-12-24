// node:http için ödeme yönlendiricisi. Kimlik doğrulama hesap sunucusundan (Ü6.1) `authenticate(req)` ile gelir;
// verilmezse kimlik isteyen bütün uçlar 401 döner. Webhook uçları kimlik istemez, imza ister.
//
//   GET  /billing/prices                               kamuya açık fiyat listesi
//   POST /billing/webhooks/paddle                      Paddle-Signature
//   POST /billing/webhooks/iyzico                      X-IYZ-SIGNATURE-V3
//   POST /billing/iyzico/callback                      iyzico ödeme formu dönüşü (token)
//   GET  /billing/me                                   abonelikler + yetki özeti            (kimlik)
//   POST /billing/trial | /billing/trial/extend        kartsız deneme                        (kimlik)
//   POST /billing/orders                               siparişi hazırla (metin alanları)     (kimlik)
//   GET  /billing/orders/:no/documents                 onaylanan metinler ve onay kaydı      (kimlik)
//   POST /billing/checkout                             yasal onay kanıtıyla ödeme başlat     (kimlik)
//   POST /billing/subscriptions/:id/cancel             tek adımlı iptal                      (kimlik)
//   POST /billing/subscriptions/:id/resume             dönem sonu iptalinden vazgeç (Paddle) (kimlik)
//   POST /billing/subscriptions/:id/renewal-consent    yıllık yenileme onayı / reddi          (kimlik)
//   POST /billing/subscriptions/:id/refund             kısmi/tam iade, Idempotency-Key       (yönetici)
//   POST /billing/refunds/:id/resolve                  sonucu belirsiz iadeyi kapat          (yönetici)
//   POST /billing/jobs/run                             zamanlanmış işleri elle çalıştır      (yönetici)
import { BillingError } from './util.js';
import { publicPriceList } from './prices.js';

export function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    const declared = Number(req.headers?.['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) over = true;
    req.on('data', (c) => {
      if (over) return; // kalan gövde belleğe alınmadan akıtılır; 413 yanıtı gönderilebilsin
      size += c.length;
      if (size > maxBytes) { over = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => (over ? reject(new BillingError('E_TOO_LARGE', 'gövde çok büyük', { status: 413 })) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function send(res, status, body, extraHeaders = {}) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(data);
}

function json(raw) {
  if (!raw.length) return {};
  try { const v = JSON.parse(raw.toString('utf8')); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* aşağıda */ }
  throw new BillingError('E_PAYLOAD', 'gövde JSON nesnesi olmalı');
}

/**
 * @param {import('./service.js').BillingService} service
 * @param {{ authenticate?:(req)=>Promise<{userId:string,isAdmin?:boolean,email?:string}|null>, prefix?:string, returnUrl?:string, trials?:boolean, log?:Function }} [opts]
 *   trials false: deneme hesap sunucusundadır (server/src/billing-bridge.js); buradaki deneme uçları 404
 *   log: beklenmeyen hata (500) günlüğü; istek gövdesi ve kimlik yazılmaz
 * @returns {(req, res) => Promise<boolean>} istek bu yönlendiriciye aitse true
 */
export function createBillingHandler(service, { authenticate = async () => null, prefix = '/billing', returnUrl = '', trials = true, log = () => {} } = {}) {
  const maxBytes = service.policy.maxBodyBytes;
  const subRe = new RegExp(`^${prefix}/subscriptions/([A-Za-z0-9_]{4,64})/(cancel|resume|renewal-consent|refund)$`);
  const refundRe = new RegExp(`^${prefix}/refunds/([A-Za-z0-9_]{4,64})/resolve$`);

  const orderRe = new RegExp(`^${prefix}/orders/([A-Z0-9-]{4,64})/documents$`);

  async function requireUser(req) {
    const u = await authenticate(req);
    if (!u?.userId) throw new BillingError('E_UNAUTHORIZED', 'oturum gerekli', { status: 401 });
    return u;
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (path !== prefix && !path.startsWith(`${prefix}/`)) return false;
    try {
      const m = req.method;
      if (m === 'GET' && path === `${prefix}/prices`) { send(res, 200, publicPriceList(service.table), { 'cache-control': 'public, max-age=300' }); return true; }

      if (m === 'POST' && (path === `${prefix}/webhooks/paddle` || path === `${prefix}/webhooks/iyzico`)) {
        const raw = await readBody(req, maxBytes);
        const r = await service.handleWebhook(path.endsWith('paddle') ? 'paddle' : 'iyzico', raw, req.headers);
        send(res, r.status, r.body);
        return true;
      }

      if (m === 'POST' && path === `${prefix}/iyzico/callback`) {
        const raw = await readBody(req, maxBytes);
        const ct = String(req.headers['content-type'] || '');
        const token = ct.includes('application/json') ? json(raw).token : new URLSearchParams(raw.toString('utf8')).get('token');
        if (!token || !/^[A-Za-z0-9-]{8,128}$/.test(token)) throw new BillingError('E_PAYLOAD', 'token yok');
        const sub = await service.completeIyzicoCheckout(token);
        if (returnUrl) { res.writeHead(303, { location: `${returnUrl}?status=${encodeURIComponent(sub?.status || 'pending')}`, 'cache-control': 'no-store' }); res.end(); }
        else send(res, 200, { ok: true, subscriptionId: sub?.id || null, status: sub?.status || null });
        return true;
      }

      if (m === 'GET' && path === `${prefix}/me`) {
        const u = await requireUser(req);
        send(res, 200, { subscriptions: (await service.subscriptionsFor(u.userId)).map(publicSub), entitlement: await service.entitlement(u.userId), founderEligible: await service.founderEligible(u.userId) });
        return true;
      }

      if (trials && m === 'POST' && path === `${prefix}/trial`) {
        const u = await requireUser(req);
        send(res, 201, { subscription: publicSub(await service.startTrial(u.userId)) });
        return true;
      }
      if (trials && m === 'POST' && path === `${prefix}/trial/extend`) {
        const u = await requireUser(req);
        send(res, 200, { subscription: publicSub(await service.extendTrial(u.userId)) });
        return true;
      }

      if (m === 'POST' && path === `${prefix}/orders`) {
        const u = await requireUser(req);
        const b = json(await readBody(req, maxBytes));
        send(res, 201, await service.createOrder({ userId: u.userId, email: u.email || '', plan: b.plan, interval: b.interval, currency: b.currency, seats: b.seats, founder: !!b.founder, buyer: b.buyer || null }));
        return true;
      }
      const om = m === 'GET' ? orderRe.exec(path) : null;
      if (om) { send(res, 200, await service.orderDocuments({ actor: await requireUser(req), orderNo: om[1] })); return true; }

      if (m === 'POST' && path === `${prefix}/checkout`) {
        const u = await requireUser(req);
        const b = json(await readBody(req, maxBytes));
        const out = await service.startCheckout({ userId: u.userId, email: u.email || '', orderNo: b.orderNo, proof: b.proof, buyer: b.buyer || null });
        send(res, 201, out);
        return true;
      }

      if (m === 'POST' && path === `${prefix}/jobs/run`) {
        const u = await requireUser(req);
        if (!u.isAdmin) throw new BillingError('E_FORBIDDEN', 'yönetici gerekli', { status: 403 });
        send(res, 200, await service.runDueJobs());
        return true;
      }

      const rm = m === 'POST' ? refundRe.exec(path) : null;
      if (rm) {
        const u = await requireUser(req);
        const b = json(await readBody(req, maxBytes));
        send(res, 200, await service.resolveRefund({ actor: u, refundId: rm[1], outcome: b.outcome, providerRefundId: b.providerRefundId || null }));
        return true;
      }

      const sm = m === 'POST' ? subRe.exec(path) : null;
      if (sm) {
        const u = await requireUser(req);
        const b = json(await readBody(req, maxBytes));
        const [, id, action] = sm;
        if (action === 'cancel') {
          const r = await service.cancel({ actor: u, subscriptionId: id, when: b.when || 'period_end', refund: b.refund === 'none' ? 'none' : 'auto' });
          send(res, 200, { ...r, subscription: publicSub(r.subscription) });
        } else if (action === 'resume') {
          send(res, 200, { subscription: publicSub(await service.resume({ actor: u, subscriptionId: id, textVersion: b.textVersion })) });
        } else if (action === 'renewal-consent') {
          const r = await service.renewalDecision({ actor: u, subscriptionId: id, decision: b.decision, textVersion: b.textVersion, channel: 'account' });
          send(res, 200, { ...r, subscription: publicSub(r.subscription) });
        } else {
          const key = req.headers['idempotency-key'];
          const r = await service.refund({ actor: u, subscriptionId: id, paymentId: b.paymentId || null, mode: b.mode || 'policy', amount: b.amount ?? null, reason: b.reason || 'requested_by_customer', idempotencyKey: Array.isArray(key) ? key[0] : key });
          send(res, 200, r);
        }
        return true;
      }

      send(res, 404, { error: 'E_NOT_FOUND' });
      return true;
    } catch (err) {
      const status = err instanceof BillingError ? err.status : 500;
      const code = err instanceof BillingError ? err.code : 'E_INTERNAL';
      if (status === 500) log('[ödeme hatası]', req.method, path, err?.stack || err);
      // Ayrıntı (sağlayıcı hata kodu) yalnız 5xx olmayan ya da sağlayıcı hatalarında döner; iç ileti sızdırılmaz
      send(res, status, { error: code, ...(err?.detail?.code ? { providerCode: err.detail.code } : {}), ...(Array.isArray(err?.detail?.ids) ? { ids: err.detail.ids } : {}), ...(Array.isArray(err?.detail?.fields) ? { fields: err.detail.fields } : {}), ...(err?.detail?.refundId ? { refundId: err.detail.refundId } : {}) });
      return true;
    }
  };
}

/** İstemciye dönen abonelik görünümü (sağlayıcı müşteri kimliği ve iç geçmiş ayrıntısı yok) */
export function publicSub(s) {
  if (!s) return null;
  return {
    id: s.id, plan: s.plan, interval: s.interval, currency: s.currency, seats: s.seats, founder: !!s.founder, founderUntil: s.founderUntil ?? null, status: s.status,
    provider: s.provider, trialEnd: s.trialEnd, trialExtensions: s.trialExtensions, periodStart: s.periodStart, periodEnd: s.periodEnd,
    pendingPayment: !!s.pendingPayment, cancelAtPeriodEnd: !!s.cancelAtPeriodEnd, canceledAt: s.canceledAt, cancelReason: s.cancelReason,
    renewal: s.renewal ? { periodEnd: s.renewal.periodEnd, deadline: s.renewal.deadline, requestedAt: s.renewal.requestedAt, decision: s.renewal.decision, textVersion: s.renewal.textVersion, renewalPrice: s.renewal.renewalPrice } : null,
  };
}
