// Test yardımcıları: sunucuyu 127.0.0.1:0 üzerinde başlatır (dış hizmet yok), oynatılabilir saat, PKCE, çerezli istemci.
import http from 'node:http';
import crypto from 'node:crypto';
import { createApp, createOutboxMailer } from '../src/app.js';
import { createLegal } from '../src/legal.js';
import { createKeyset, generateKeySpec } from '../src/keys.js';

const legalKit = createLegal();
/** Kayıt için geçerli kabul kanıtı (istemcideki requireAcceptance('signup') çıktısıyla aynı biçim) */
export const signupLegal = (at = new Date(Date.UTC(2027, 0, 10)).toISOString()) => ({ format: 'voltcad-legal-proof', v: 1, docs: legalKit.flow('signup').map((d) => ({ id: d.id, version: d.version, hash: d.hash, at, action: d.kind === 'notice' ? 'ack' : 'accept', context: 'signup', lang: 'tr' })) });
/** Kayıt sayfasındaki onay kutuları (işaretli) */
export const signupBoxes = () => Object.fromEntries(legalKit.flow('signup').map((d) => [`legal_${d.id}`, `${d.version}:${d.hash}`]));

export function clock(start = Date.UTC(2027, 0, 10, 9, 0, 0)) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  now.set = (v) => { t = v; };
  return now;
}

export async function startServer({ now = clock(), keys = [generateKeySpec('test-1')], config = {}, deps = {} } = {}) {
  const keyset = createKeyset(keys);
  const mailer = createOutboxMailer();
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const app = createApp({ issuer: base, keyset, secureCookies: false, passwordCost: 'test', adminToken: 'admin-test-token', webOrigins: ['https://app.test'], webRedirects: ['https://app.test/auth/callback'], ...config }, { mailer, now, ...deps });
  server.on('request', app.handler);
  return {
    base, app, ctx: app.ctx, mailer, now, keys, keyset,
    close: () => app.stop() || new Promise((r) => server.close(r)),
  };
}

export async function req(base, method, path, { body, form, token, headers = {}, cookie } = {}) {
  const h = { ...headers };
  let payload;
  if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  if (token) h.authorization = `Bearer ${token}`;
  if (cookie) h.cookie = cookie;
  const res = await fetch(base + path, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, headers: res.headers, text, json };
}

export function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export const lastMail = (mailer, kind, to) => [...mailer.outbox].reverse().find((m) => m.kind === kind && (!to || m.to === to));

/** Kayıt + doğrulama + (isteğe bağlı) giriş → {access, refresh, id_token} */
export async function registerAndVerify(s, email, password = 'dogru-at-pil-zımba-42') {
  await req(s.base, 'POST', '/v1/accounts', { body: { email, password, legal: signupLegal() } });
  const m = lastMail(s.mailer, 'verify', email);
  await req(s.base, 'POST', '/v1/accounts/verify', { body: { token: m.token, password } });
  return password;
}

export async function loginDesktop(s, email, password, { otp = null, port = 54321, scope = 'openid email offline_access entitlements' } = {}) {
  const { verifier, challenge } = pkce();
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const q = new URLSearchParams({ response_type: 'code', client_id: 'voltcad-desktop', redirect_uri: redirectUri, scope, state: 'st-123', code_challenge: challenge, code_challenge_method: 'S256', nonce: 'n-1' });
  const page = await req(s.base, 'GET', `/oauth/authorize?${q}`);
  const reqId = /name="req" value="([^"]+)"/.exec(page.text)?.[1];
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.text)?.[1];
  let r = await req(s.base, 'POST', '/oauth/login', { form: { req: reqId, csrf, email, password } });
  if (r.status === 200 && /name="otp"/.test(r.text)) {
    if (!otp) return { mfaPage: r, reqId, csrf };
    r = await req(s.base, 'POST', '/oauth/login', { form: { req: reqId, csrf, otp: typeof otp === 'function' ? otp() : otp } });
  }
  if (r.status !== 302) return { failed: r };
  const loc = new URL(r.headers.get('location'));
  const code = loc.searchParams.get('code');
  const tok = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: 'voltcad-desktop', code_verifier: verifier } });
  return { ...tok.json, location: loc, code, verifier, redirectUri, cookie: r.headers.get('set-cookie') };
}

export const deviceHash = (seed) => crypto.createHash('sha256').update('voltcad-device-v1:' + seed).digest('base64url');
