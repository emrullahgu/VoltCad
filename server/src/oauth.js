// OAuth 2.1 (draft-ietf-oauth-v2-1) yetkilendirme kodu + PKCE (yalnız S256) ve OpenID Connect Core 1.0.
//   - Masaüstü uygulaması: "native" genel istemci, RFC 8252 loopback yönlendirme: http://127.0.0.1:{port}/callback ya da
//     http://[::1]:{port}/callback; port her seferinde değişebilir (§7.3), "localhost" adı kabul edilmez (§8.3).
//   - Web uygulaması: "web" genel istemci, yönlendirme adresleri TAM eşleşir (OAuth 2.1 §2.3.1).
//   - Kod tek kullanımlık (5 dk: masaüstünde kullanıcı gönderim önizlemesini onaylayana kadar; RFC 6749 en çok 10 dk); ikinci kullanımda o koddan çıkan bütün belirteçler iptal edilir (RFC 6749 §4.1.2).
//   - Yenileme belirteci her kullanımda döner; eskisi yeniden kullanılırsa aile toptan iptal edilir (OAuth 2.1 §4.3.1,
//     RFC 9700 §4.14.2). Erişim belirteci opaktır (15 dk), sunucuda yalnız özeti durur.
//   - Tarayıcıda açık oturum varken masaüstü istemcisine kod SESSİZCE verilmez (RFC 8252 §8.6: yerel bir program istemciyi
//     taklit edebilir): kullanıcı "devam et" onayı verir ya da başka hesaba geçer.
//   - Yetkilendirme yanıtında iss parametresi (RFC 9207). id_token EdDSA ile imzalanır (JWKS'teki anahtarla).
import { HttpError, html, redirect, escapeHtml, requireSameOrigin, formCsp } from './http.js';
import { authenticate, verifySecondFactor } from './accounts.js';
import { signJws } from './keys.js';
import { randomToken, sha256Hex, sha256, b64u, safeEqual, newId, rateIp, MINUTE, DAY } from './util.js';

export const CODE_TTL = 5 * MINUTE;
export const ACCESS_TTL = 15 * MINUTE;
export const REFRESH_TTL = 30 * DAY;
export const REFRESH_ABSOLUTE = 90 * DAY;
/** Yanıtı ağda kaybolan yenileme bu süre içinde aynı belirteçle yinelenebilir (yalnız yeni çift hiç kullanılmamışsa) */
export const REFRESH_RETRY = 2 * MINUTE;
export const AUTH_REQUEST_TTL = 10 * MINUTE;
export const SESSION_TTL = 12 * 60 * MINUTE;
const SCOPES = ['openid', 'email', 'profile', 'offline_access', 'entitlements'];
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

/** Varsayılan istemciler (yapılandırmayla genişletilir) */
export function defaultClients(webRedirects = []) {
  return {
    'voltcad-desktop': { id: 'voltcad-desktop', type: 'native', name: 'VoltCAD Masaüstü' },
    'voltcad-web': { id: 'voltcad-web', type: 'web', name: 'VoltCAD Web', redirectUris: webRedirects },
  };
}

/** RFC 8252 §7.3 loopback yönlendirme denetimi (port serbest, yol sabit) */
export function isLoopbackRedirect(uri) {
  let u;
  try { u = new URL(String(uri)); } catch { return false; }
  if (u.protocol !== 'http:' || u.username || u.password || u.hash) return false;
  if (u.hostname !== '127.0.0.1' && u.hostname !== '[::1]') return false;
  return u.pathname === '/callback';
}
export function redirectAllowed(client, uri) {
  if (!client) return false;
  if (client.type === 'native') return isLoopbackRedirect(uri);
  return Array.isArray(client.redirectUris) && client.redirectUris.includes(String(uri));
}

const clientOf = (ctx, id) => (Object.hasOwn(ctx.clients, String(id)) ? ctx.clients[id] : null);

const s256 = (verifier) => b64u(sha256(Buffer.from(verifier, 'ascii')));

function withParams(uri, params) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, String(v));
  return u.toString();
}

function sessionCookieName(ctx) { return ctx.config.secureCookies ? '__Host-vc_sid' : 'vc_sid'; }
function sessionUser(ctx, req) {
  const sid = req.cookies[sessionCookieName(ctx)];
  if (!sid) return null;
  const s = ctx.store.get('sessions', sha256Hex(sid));
  if (!s || s.exp < ctx.now()) return null;
  const user = ctx.store.get('users', s.user);
  return user && !user.deletedAt && user.emailVerified ? user : null;
}
function newSessionCookie(ctx, user) {
  const sid = randomToken();
  ctx.store.put('sessions', sha256Hex(sid), { user: user.id, at: ctx.now(), exp: ctx.now() + SESSION_TTL });
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(SESSION_TTL / 1000)}`];
  if (ctx.config.secureCookies) attrs.push('Secure');
  return `${sessionCookieName(ctx)}=${sid}; ${attrs.join('; ')}`;
}

function loginPage(ctx, ar, { error = '', email = '', mfa = false, known = null } = {}) {
  const e = escapeHtml;
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VoltCAD — Giriş</title><style>body{font:15px system-ui,sans-serif;max-width:360px;margin:8vh auto;padding:0 16px;color:#1d2430}
input{display:block;width:100%;box-sizing:border-box;margin:4px 0 12px;padding:8px;font:inherit}button{padding:8px 16px;font:inherit}
.err{color:#b00020}.muted{color:#5b6573;font-size:13px}</style></head><body>
<h1>VoltCAD</h1><p class="muted">${e(ctx.clients[ar.client]?.name || ar.client)} hesabınıza erişmek istiyor. / wants to access your account.</p>
${error ? `<p class="err" role="alert">${e(error)}</p>` : ''}
<form method="post" action="/oauth/login" autocomplete="on">
<input type="hidden" name="req" value="${e(ar.id)}"><input type="hidden" name="csrf" value="${e(ar.csrf)}">
${known ? `<p>Açık oturum / Signed in as: <b>${e(known.email)}</b></p>
<p><button type="submit" name="action" value="continue">Bu hesapla devam et / Continue</button></p>
<p><button type="submit" name="action" value="switch">Başka hesapla giriş / Use another account</button></p></form>` : `${mfa ? `<label>Doğrulama kodu / Authentication code<input name="otp" inputmode="numeric" autocomplete="one-time-code" required autofocus></label>
<p class="muted">Kimlik doğrulayıcı uygulamadaki 6 haneli kod ya da bir kurtarma kodu.</p>`
    : `<label>E-posta / Email<input name="email" type="email" autocomplete="username" value="${e(email)}" required autofocus></label>
<label>Parola / Password<input name="password" type="password" autocomplete="current-password" required></label>`}
<button type="submit">Giriş / Sign in</button></form>`}
<p class="muted"><a href="/signup">Hesap oluştur</a> · <a href="/forgot">Parolamı unuttum</a></p>
<p class="muted">Bu sayfa VoltCAD hesap sunucusundadır; parolanız uygulamaya gönderilmez.</p></body></html>`;
}

const showLogin = (ctx, res, status, ar, opts) => html(res, status, loginPage(ctx, ar, opts), { 'Content-Security-Policy': formCsp(ar.redirectUri) });

/** GET /oauth/authorize */
export function authorize(ctx, req, res) {
  const q = Object.fromEntries(req.query);
  const client = clientOf(ctx, q.client_id);
  // istemci ya da yönlendirme adresi geçersizse YÖNLENDİRİLMEZ (açık yönlendirici olmamak için)
  if (!client) throw new HttpError(400, 'invalid_client', 'Bilinmeyen istemci');
  if (!redirectAllowed(client, q.redirect_uri)) throw new HttpError(400, 'invalid_request', 'Yönlendirme adresi kayıtlı değil');
  const back = (error, description) => redirect(res, withParams(q.redirect_uri, { error, error_description: description, state: q.state, iss: ctx.config.issuer }));
  if (q.response_type !== 'code') return back('unsupported_response_type', 'Yalnız response_type=code');
  if (q.code_challenge_method !== 'S256' || !CHALLENGE_RE.test(String(q.code_challenge || ''))) return back('invalid_request', 'PKCE S256 gerekli');
  const scope = String(q.scope || 'openid').split(/\s+/).filter(Boolean);
  if (scope.some((s) => !SCOPES.includes(s))) return back('invalid_scope', 'Bilinmeyen kapsam');
  if (q.state && String(q.state).length > 512) return back('invalid_request', 'state çok uzun');
  const ar = { id: randomToken(24), csrf: randomToken(24), client: client.id, redirectUri: q.redirect_uri, scope: scope.join(' '), state: q.state || '', nonce: String(q.nonce || '').slice(0, 256), challenge: q.code_challenge, exp: ctx.now() + AUTH_REQUEST_TTL, pendingUser: null };
  const user = q.prompt === 'login' ? null : sessionUser(ctx, req);
  if (user && client.type !== 'native') return finish(ctx, req, res, ar, user, null);
  if (user) ar.knownUser = user.id;
  ctx.store.put('authRequests', ar.id, ar);
  return showLogin(ctx, res, 200, ar, { known: user });
}

function finish(ctx, req, res, ar, user, cookie) {
  if (!user.emailVerified) throw new HttpError(403, 'email_unverified', 'Önce e-posta adresinizi doğrulayın');
  const code = randomToken();
  ctx.store.put('codes', sha256Hex(code), { client: ar.client, redirectUri: ar.redirectUri, user: user.id, scope: ar.scope, nonce: ar.nonce, challenge: ar.challenge, exp: ctx.now() + CODE_TTL, used: false, family: newId('f_'), authTime: Math.floor(ctx.now() / 1000) });
  ctx.store.del('authRequests', ar.id);
  ctx.audit.append('oauth.code_issued', { actor: user.id, ip: req.ip, details: { client: ar.client } });
  return redirect(res, withParams(ar.redirectUri, { code, state: ar.state, iss: ctx.config.issuer }), cookie ? { 'Set-Cookie': cookie } : {});
}

/** POST /oauth/login (giriş formu) */
export async function login(ctx, req, res) {
  const ar = ctx.store.get('authRequests', String(req.body.req || ''));
  if (!ar || ar.exp < ctx.now()) return html(res, 400, '<!doctype html><p>Oturum isteğinin süresi doldu; uygulamadan yeniden giriş yapın.</p>');
  if (!safeEqual(req.body.csrf, ar.csrf)) throw new HttpError(403, 'csrf');
  // saldırganın kendi giriş isteğini kurbanın tarayıcısına göndertmesi (giriş CSRF'i) köken denetimiyle durur
  requireSameOrigin(req, ctx.config.issuer);
  if (ar.knownUser) {
    const user = sessionUser(ctx, req);
    const same = user && user.id === ar.knownUser;
    ar.knownUser = null;
    if (same && req.body.action === 'continue') return finish(ctx, req, res, ar, user, null);
    if (same && req.body.action === 'switch') ctx.store.del('sessions', sha256Hex(req.cookies[sessionCookieName(ctx)]));
    return showLogin(ctx, res, 200, ar);
  }
  try {
    if (ar.pendingUser) {
      const user = ctx.store.get('users', ar.pendingUser);
      if (!user || ar.pendingExp < ctx.now()) { ar.pendingUser = null; return showLogin(ctx, res, 400, ar, { error: 'Süre doldu; yeniden giriş yapın.' }); }
      // iki adımlı doğrulama bu arada başka yerden kapatılmış: doğrulanacak sır kalmadı, giriş baştan yapılır
      if (!user.mfa.enabled) { ar.pendingUser = null; return showLogin(ctx, res, 400, ar, { error: 'İki adımlı doğrulama ayarınız değişti; yeniden giriş yapın.' }); }
      verifySecondFactor(ctx, user, req.body.otp, req.ip);
      ctx.lockout.success(user.email);
      ctx.audit.append('login.success', { actor: user.id, ip: req.ip, details: { mfa: true } });
      return finish(ctx, req, res, ar, user, newSessionCookie(ctx, user));
    }
    const r = await authenticate(ctx, { email: req.body.email, password: req.body.password, otp: req.body.otp, ip: req.ip });
    if (r.mfaRequired) {
      ar.pendingUser = r.pendingUserId; ar.pendingExp = ctx.now() + 5 * MINUTE;
      return showLogin(ctx, res, 200, ar, { mfa: true });
    }
    return finish(ctx, req, res, ar, r.user, newSessionCookie(ctx, r.user));
  } catch (err) {
    if (err instanceof HttpError && ([401, 423, 429].includes(err.status) || err.error === 'email_unverified')) {
      return showLogin(ctx, res, err.status === 401 ? 200 : err.status, ar, { error: err.description || 'Giriş başarısız', email: String(req.body.email || '').slice(0, 254), mfa: !!ar.pendingUser });
    }
    throw err;
  }
}

async function issueTokens(ctx, { user, client, scope, family, nonce = '', authTime = null, absExp = null, prev = null }) {
  const access = randomToken();
  const now = ctx.now();
  ctx.store.put('accessTokens', sha256Hex(access), { user: user.id, client, scope, exp: now + ACCESS_TTL, family });
  const out = { access_token: access, token_type: 'Bearer', expires_in: Math.floor(ACCESS_TTL / 1000), scope };
  const scopes = scope.split(' ');
  if (scopes.includes('offline_access')) {
    const refresh = randomToken();
    const abs = absExp ?? now + REFRESH_ABSOLUTE;
    ctx.store.put('refreshTokens', sha256Hex(refresh), { user: user.id, client, scope, family, used: false, createdAt: now, exp: Math.min(now + REFRESH_TTL, abs), absExp: abs });
    out.refresh_token = refresh;
    if (prev) prev.next = sha256Hex(refresh);
  }
  if (scopes.includes('openid')) {
    const iat = Math.floor(now / 1000);
    const claims = { iss: ctx.config.issuer, sub: user.id, aud: client, iat, exp: iat + 600, ...(authTime ? { auth_time: authTime } : {}), ...(nonce ? { nonce } : {}) };
    if (scopes.includes('email')) Object.assign(claims, { email: user.email, email_verified: !!user.emailVerified });
    if (scopes.includes('profile') && user.name) claims.name = user.name;
    out.id_token = await signJws(ctx.keyset, claims, { typ: 'JWT' });
  }
  // yeni belirteçler oluştuktan sonra yazılır: önce yazılsaydı süreç arada ölünce kullanıcının oturumu düşerdi
  ctx.store.persist(ctx.audit);
  return out;
}

function revokeFamily(ctx, family) {
  for (const name of ['accessTokens', 'refreshTokens']) for (const [k, v] of ctx.store.t[name]) if (v.family === family) ctx.store.del(name, k);
}

/**
 * Yenileme yanıtı istemciye ulaşmamış mı: süre içinde, yeni yenileme belirteci ve yeni erişim belirteci hiç kullanılmamış.
 * Öyleyse kullanıcı oturumdan atılmaz; ulaşmayan çift geçersizleşir ve sonradan kullanılırsa aile yine iptal edilir (RFC 9700 §4.14.2).
 */
function lostResponse(ctx, rt) {
  const child = rt.next && ctx.store.get('refreshTokens', rt.next);
  if (!child || child.used || !(ctx.now() - rt.usedAt <= REFRESH_RETRY)) return false;
  if (ctx.store.find('accessTokens', (a) => a.family === rt.family && a.used)) return false;
  // rt.next bu çifti göstermeyi sürdürür (token(): prev verilmez): rt ikinci kez yinelenirse aile kapanır
  if (rt.exp >= ctx.now()) child.used = true;
  return true;
}

/** POST /oauth/token */
export async function token(ctx, req) {
  const b = req.body;
  const client = clientOf(ctx, b.client_id);
  if (!client) throw new HttpError(401, 'invalid_client');
  if (!ctx.limiter.hit('token', `${client.id}|${rateIp(req.ip)}`).ok) throw new HttpError(429, 'rate_limited');
  if (b.grant_type === 'authorization_code') {
    const id = sha256Hex(String(b.code || ''));
    const code = ctx.store.get('codes', id);
    if (!code) throw new HttpError(400, 'invalid_grant', 'Kod geçersiz');
    if (code.used) { revokeFamily(ctx, code.family); ctx.store.del('codes', id); ctx.audit.append('oauth.code_reuse', { actor: code.user, ip: req.ip }); throw new HttpError(400, 'invalid_grant', 'Kod daha önce kullanıldı'); }
    if (code.exp < ctx.now() || code.client !== client.id || code.redirectUri !== b.redirect_uri) throw new HttpError(400, 'invalid_grant', 'Kod eşleşmiyor ya da süresi doldu');
    if (!VERIFIER_RE.test(String(b.code_verifier || '')) || !safeEqual(s256(b.code_verifier), code.challenge)) throw new HttpError(400, 'invalid_grant', 'PKCE doğrulaması başarısız');
    code.used = true;
    const user = ctx.store.get('users', code.user);
    if (!user) throw new HttpError(400, 'invalid_grant');
    ctx.audit.append('oauth.token_issued', { actor: user.id, ip: req.ip, details: { client: client.id } });
    ctx.store.persist(ctx.audit);
    return { body: await issueTokens(ctx, { user, client: client.id, scope: code.scope, family: code.family, nonce: code.nonce, authTime: code.authTime }) };
  }
  if (b.grant_type === 'refresh_token') {
    const id = sha256Hex(String(b.refresh_token || ''));
    const rt = ctx.store.get('refreshTokens', id);
    if (!rt || rt.client !== client.id) throw new HttpError(400, 'invalid_grant', 'Yenileme belirteci geçersiz');
    if (rt.used && !lostResponse(ctx, rt)) { revokeFamily(ctx, rt.family); ctx.audit.append('oauth.refresh_reuse', { actor: rt.user, ip: req.ip }); ctx.store.persist(ctx.audit); throw new HttpError(400, 'invalid_grant', 'Yenileme belirteci yeniden kullanıldı; oturum kapatıldı'); }
    if (rt.exp < ctx.now()) throw new HttpError(400, 'invalid_grant', 'Yenileme belirtecinin süresi doldu');
    const user = ctx.store.get('users', rt.user);
    if (!user) throw new HttpError(400, 'invalid_grant');
    const retry = rt.used;
    if (retry) ctx.audit.append('oauth.refresh_retry', { actor: rt.user, ip: req.ip });
    else Object.assign(rt, { used: true, usedAt: ctx.now() });
    // eski erişim belirteçleri de düşer (aile içinde yalnız en yeni çift geçerli)
    for (const [k, v] of ctx.store.t.accessTokens) if (v.family === rt.family) ctx.store.del('accessTokens', k);
    ctx.store.persist(ctx.audit);
    return { body: await issueTokens(ctx, { user, client: client.id, scope: rt.scope, family: rt.family, absExp: rt.absExp, prev: retry ? null : rt }) };
  }
  throw new HttpError(400, 'unsupported_grant_type');
}

/** POST /oauth/revoke (RFC 7009): bilinmeyen belirteçte de 200 */
export function revoke(ctx, req) {
  const id = sha256Hex(String(req.body.token || ''));
  const rt = ctx.store.get('refreshTokens', id);
  if (rt) { revokeFamily(ctx, rt.family); ctx.audit.append('oauth.revoked', { actor: rt.user, ip: req.ip }); }
  const at = ctx.store.get('accessTokens', id);
  if (at) ctx.store.del('accessTokens', id);
  ctx.store.persist(ctx.audit);
  return { body: {} };
}

/** GET /.well-known/openid-configuration */
export function discovery(ctx) {
  const i = ctx.config.issuer;
  return {
    issuer: i,
    authorization_endpoint: `${i}/oauth/authorize`,
    token_endpoint: `${i}/oauth/token`,
    revocation_endpoint: `${i}/oauth/revoke`,
    userinfo_endpoint: `${i}/oauth/userinfo`,
    jwks_uri: `${i}/.well-known/jwks.json`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['EdDSA'],
    scopes_supported: SCOPES,
    claims_supported: ['sub', 'email', 'email_verified', 'name'],
    authorization_response_iss_parameter_supported: true,
  };
}
