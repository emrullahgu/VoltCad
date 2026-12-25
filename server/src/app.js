// Uygulama birleştirici: yapılandırma → bağımlılıklar (depo, denetim kaydı, özetleyici, anahtarlar, hız sınırı, e-posta)
// → yönlendirici. createApp() saf kurulumdur (ağ dinlemez); dinleme server/src/main.js'te. Testler createApp + http.createServer
// ile loopback üzerinde çalışır (dış hizmet yok).
import { createRouter, readBody, parseCookies, send, HttpError, SECURITY_HEADERS } from './http.js';
import { createStore } from './store.js';
import { createAuditLog } from './audit.js';
import { createHasher } from './passwords.js';
import { createRateLimiter, createLockout, DEFAULT_RULES } from './ratelimit.js';
import { createEntitlements } from './entitlements.js';
import { createTeams } from './teams.js';
import * as accounts from './accounts.js';
import * as oauth from './oauth.js';
import crypto from 'node:crypto';
import { registerPages } from './pages.js';
import { safeEqual, sha256Hex, rateIp } from './util.js';
import { createSealer } from './seal.js';
import { createOutbox } from './outbox.js';
import { createStorageClient } from './storage-client.js';
import { createLegal } from './legal.js';

/**
 * Geliştirme e-posta göndericisi: dış hizmete gitmez, son `max` iletiyi kutuda tutar (testler ve VOLTCAD_DEV).
 * log: iletinin tamamını (bağlantı dâhil) yazar; yalnız loopback geliştirme kipinde verilir (server/src/main.js).
 */
export function createOutboxMailer({ log = null, max = 200 } = {}) {
  const outbox = [];
  return { outbox, async send(m) { outbox.push({ ...m, at: Date.now() }); if (outbox.length > max) outbox.splice(0, outbox.length - max); log?.(`[e-posta] ${m.kind} → ${m.to}: ${m.subject}\n${m.text || ''}`); } };
}

/**
 * config:
 *   issuer          https://hesap.ornek.com (sonunda / yok) — belirteçlerin iss'i ve sayfa kökeni
 *   keyset          createKeyset(...) (zorunlu)
 *   webOrigins      CORS izinli web kökenleri (ör. ['https://app.voltcad.com'])
 *   webRedirects    voltcad-web istemcisinin yönlendirme adresleri
 *   secureCookies   true: __Host- önekli Secure çerez (üretim); false yalnız loopback geliştirme
 *   trustProxy      true: X-Forwarded-For'un SON adresi (ters vekilin eklediği) istemci IP'si sayılır; öncekiler istemcinin
 *                   uydurabileceği değerlerdir. Yalnız tek bir güvenilir ters vekil arkasında açın.
 *   dataKey         depodaki gizli alanların (TOTP sırrı) şifreleme anahtarı, base64url 32 bayt. dataFile varken zorunlu.
 *   adminToken      yönetici uç noktaları için (yoksa kapalı). Ortam değişkeninden gelir; karşılaştırma özet üzerinden.
 *   dataFile        JSON anlık görüntü dosyası (yoksa yalnız bellek)
 *   passwordCost    'default' | 'test'
 *   privacyUrl      KVKK aydınlatma metni, termsUrl hizmet koşulları (https). Kayıt sayfasında bağlanır; geliştirme dışında
 *                   zorunludur (server/src/config.js)
 *   storage         {url, serviceToken}: bulut depo hizmetinin servis uçları (hesap silme, ekipten çıkarma). Yoksa depo bağlı değildir.
 *   securityContact security.txt "Contact" (RFC 9116)
 */
export function createApp(config, { mailer = createOutboxMailer(), now = () => Date.now(), store = null, log = () => {}, fetch = globalThis.fetch, legal = createLegal({ now }) } = {}) {
  if (!config?.issuer || !/^https?:\/\/[^/]+$/.test(config.issuer)) throw new Error('issuer gerekli (ör. https://hesap.ornek.com, sonunda / olmadan)');
  if (!config.keyset) throw new Error('keyset gerekli');
  if (config.dataFile && !config.dataKey) throw new Error('dataFile için dataKey gerekli (VOLTCAD_DATA_KEY): TOTP sırları düz metin saklanmaz');
  const st = store || createStore({ file: config.dataFile || null, now, log });
  const ctx = {
    config: { webOrigins: [], webRedirects: [], secureCookies: true, trustProxy: false, ...config },
    store: st,
    audit: createAuditLog({ now, entries: st.auditEntries() }),
    hasher: createHasher({ cost: config.passwordCost || 'default' }),
    keyset: config.keyset,
    sealer: createSealer(config.dataKey || crypto.randomBytes(32)),
    limiter: createRateLimiter({ ...DEFAULT_RULES, ...(config.rateRules || {}) }, { now }),
    lockout: createLockout({ now }),
    mailer, now, log, legal,
    billing: null, // server/src/billing-bridge.js bağlar
  };
  ctx.outbox = createOutbox(ctx);
  if (config.storage) {
    const depo = createStorageClient({ ...config.storage, fetch });
    ctx.outbox.register('storage.eraseUser', (p) => depo.eraseUser(p.userId));
    ctx.outbox.register('storage.removeTeamMember', (p) => depo.removeTeamMember(p.teamId, p.userId));
  }
  ctx.clients = oauth.defaultClients(ctx.config.webRedirects);
  ctx.entitlements = createEntitlements(ctx);
  ctx.teams = createTeams(ctx);

  const r = createRouter();
  const wrap = (fn) => async (req, res) => { const out = await fn(ctx, req, res); if (out && !res.headersSent) send(res, out.status || 200, out.body ?? {}); };
  const E = ctx.entitlements, T = ctx.teams;

  // OIDC / OAuth
  r.get('/.well-known/openid-configuration', wrap(() => ({ body: oauth.discovery(ctx) })));
  r.get('/.well-known/jwks.json', wrap(() => ({ body: ctx.keyset.jwks() })));
  r.get('/.well-known/security.txt', (req, res) => send(res, 200, `Contact: ${ctx.config.securityContact || 'mailto:security@invalid.example'}\nExpires: ${new Date(now() + 300 * 86400000).toISOString()}\nPreferred-Languages: tr, en\nCanonical: ${ctx.config.issuer}/.well-known/security.txt\n`, { 'Cache-Control': 'max-age=86400' }));
  // canlılık: ters vekil ve izleme için (sürüm ya da iç durum göstermez)
  r.get('/healthz', (req, res) => send(res, 200, { ok: true }));
  r.get('/oauth/authorize', wrap(oauth.authorize));
  r.post('/oauth/login', wrap(oauth.login));
  r.post('/oauth/token', wrap(oauth.token));
  r.post('/oauth/revoke', wrap(oauth.revoke));
  r.get('/oauth/userinfo', wrap((c, req) => { const { user } = accounts.requireUser(c, req); return { body: { sub: user.id, email: user.email, email_verified: !!user.emailVerified, name: user.name || undefined } }; }));

  // tarayıcı sayfaları (kayıt, doğrulama, parola sıfırlama, davet)
  registerPages(r, ctx);

  // hesap
  r.post('/v1/accounts', wrap(accounts.register));
  r.post('/v1/accounts/verify', wrap(accounts.verifyEmail));
  r.post('/v1/accounts/verify/resend', wrap(accounts.resendVerification));
  r.post('/v1/accounts/password/forgot', wrap(accounts.forgotPassword));
  r.post('/v1/accounts/password/reset', wrap(accounts.resetPassword));
  r.get('/v1/me', wrap(accounts.me));
  r.post('/v1/mfa/totp/enroll', wrap(accounts.mfaEnroll));
  r.post('/v1/mfa/totp/confirm', wrap(accounts.mfaConfirm));
  r.post('/v1/mfa/totp/disable', wrap(accounts.mfaDisable));
  r.post('/v1/mfa/totp/recovery', wrap(accounts.mfaRecovery));
  r.get('/v1/account/export', wrap(accounts.exportData));
  r.post('/v1/account/legal', wrap(accounts.acceptLegal));
  r.post('/v1/account/delete', wrap(accounts.deleteAccount));
  r.post('/v1/account/consents/marketing', wrap(accounts.setMarketingConsent));

  // yetki
  r.post('/v1/entitlements/activate', wrap((c, req) => E.activate(req)));
  r.post('/v1/entitlements/refresh', wrap((c, req) => E.refresh(req)));
  r.post('/v1/entitlements/service-token', wrap((c, req) => E.serviceToken(req)));
  r.get('/v1/devices', wrap((c, req) => E.listDevices(req)));
  r.del('/v1/devices/:id', wrap((c, req) => E.deactivate(req)));
  r.get('/v1/revocations', wrap(() => E.revocations()));
  r.post('/v1/trial/start', wrap((c, req) => E.trialStart(req)));
  r.post('/v1/trial/extend', wrap((c, req) => E.trialExtend(req)));

  // ekip
  r.post('/v1/teams', wrap((c, req) => T.create(req)));
  r.post('/v1/teams/invites/accept', wrap((c, req) => T.accept(req)));
  r.get('/v1/teams/:id', wrap((c, req) => T.get(req)));
  r.post('/v1/teams/:id/invites', wrap((c, req) => T.invite(req)));
  r.del('/v1/teams/:id/invites/:inviteId', wrap((c, req) => T.cancelInvite(req)));
  r.del('/v1/teams/:id/members/:userId', wrap((c, req) => T.removeMember(req)));
  r.patch('/v1/teams/:id/members/:userId', wrap((c, req) => T.setRole(req)));

  // yönetici (elle abonelik atama; ödeme birimi bağlıysa abonelikler server/src/billing-bridge.js ile gelir; adminToken yoksa kapalı)
  ctx.isAdmin = (bearer) => { const want = ctx.config.adminToken; return !!want && !!bearer && safeEqual(sha256Hex(bearer), sha256Hex(want)); };
  const requireAdmin = (req) => { if (!ctx.isAdmin(req.bearer)) throw new HttpError(403, 'forbidden'); };
  r.post('/v1/admin/subscriptions', wrap((c, req) => { requireAdmin(req); const u = E.applySubscription(req.body); return { body: { user: u.id, subscription: u.grant } }; }));
  r.post('/v1/admin/teams/:id/subscription', wrap((c, req) => { requireAdmin(req); return { body: T.applyTeamSubscription({ teamId: req.params.id, seats: req.body.seats, until: req.body.until }) }; }));
  r.get('/v1/admin/audit/verify', wrap((c, req) => { requireAdmin(req); return { body: ctx.audit.verify() }; }));

  function clientIp(req) {
    if (ctx.config.trustProxy) { const xf = String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim(); if (xf) return xf; }
    return req.socket?.remoteAddress || '';
  }
  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin || !ctx.config.webOrigins.includes(origin)) return false;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
    res.setHeader('Access-Control-Max-Age', '600');
    return true;
  }

  const mounts = [];
  /** Aynı kökende başka bir yönlendirici (ödeme): kendi gövdesini okur; hız sınırı, CORS ve HSTS burada uygulanır */
  const mount = (prefix, fn) => { mounts.push({ prefix, fn }); };
  const mountOf = (p) => mounts.find((x) => p === x.prefix || p.startsWith(x.prefix + '/'));

  async function handler(req, res) {
    const ip = clientIp(req);
    try {
      if (ctx.config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
      let url;
      try { url = new URL(req.url, ctx.config.issuer); } catch { throw new HttpError(400, 'invalid_request'); }
      const mounted = mountOf(url.pathname);
      const isApi = !!mounted || url.pathname.startsWith('/v1/') || url.pathname === '/oauth/token' || url.pathname === '/oauth/revoke' || url.pathname === '/oauth/userinfo' || url.pathname.startsWith('/.well-known/');
      if (isApi) cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204, SECURITY_HEADERS); res.end(); return; }
      if (!ctx.limiter.hit('global', rateIp(ip)).ok) throw new HttpError(429, 'rate_limited');
      if (mounted) { if (!(await mounted.fn(req, res))) throw new HttpError(404, 'not_found'); return; }
      const m = r.match(req.method, url.pathname);
      if (!m) throw new HttpError(404, 'not_found');
      if (m.methodNotAllowed) throw new HttpError(405, 'method_not_allowed');
      const body = ['POST', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : {};
      const auth = String(req.headers.authorization || '');
      const rq = { method: req.method, path: url.pathname, query: url.searchParams, params: m.params, body, headers: req.headers, ip, cookies: parseCookies(req.headers.cookie), bearer: /^Bearer [A-Za-z0-9._~+/=-]+$/.test(auth) ? auth.slice(7) : null };
      await m.handler(rq, res);
    } catch (err) {
      if (err instanceof HttpError) {
        const h = {};
        if (err.status === 401 && err.extra?.www) h['WWW-Authenticate'] = err.extra.www;
        if (err.status === 429) h['Retry-After'] = '60';
        const { www, ...extra } = err.extra || {};
        send(res, err.status, { error: err.error, ...(err.description ? { error_description: err.description } : {}), ...extra }, h);
      } else {
        log('[hata]', err?.stack || err);
        send(res, 500, { error: 'server_error' });
      }
    }
  }

  // süresi geçen kod / oturum / belirteç kayıtları birikmesin (süreci ayakta tutmaz)
  const sweep = () => { st.sweep(); if (accounts.purgeUnverified(ctx)) st.persist(ctx.audit); };
  const sweeper = setInterval(sweep, 10 * 60000);
  sweeper.unref?.();
  // teslim edilemeyen işler (depo / ödeme kapalıydı) zamanı gelince yeniden denenir
  const outboxTimer = setInterval(() => {
    ctx.outbox.flush().catch((err) => log('[iş kutusu]', err?.message || err));
    ctx.billing?.flushNotices?.().catch((err) => log('[ödeme bildirimi]', err?.message || err));
  }, 30000);
  outboxTimer.unref?.();
  return { handler, ctx, sweep, mount, stop: () => { clearInterval(sweeper); clearInterval(outboxTimer); } };
}
