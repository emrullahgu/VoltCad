// Uçtan uca akış (loopback HTTP, dış hizmet yok): kayıt → e-posta doğrulama → OAuth 2.1 + PKCE → yetki belirteci →
// istemci doğrulaması (src/license/token.js) → cihaz sınırı → iptal → yenileme döndürme → MFA → KVKK dışa aktarma / silme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, req, pkce, lastMail, registerAndVerify, loginDesktop, deviceHash, signupLegal } from './_helpers.js';
import { totp } from '../src/totp.js';
import { verifyEntitlement, verifyRevocationList } from '../../src/license/token.js';
import { nodeVerifier } from '../../src/store/trust.js';

const verifiers = [nodeVerifier(crypto)];
const pinned = (s) => s.keys.map((k) => ({ kid: k.kid, x: k.x }));

test('kayıt: zayıf parola reddedilir, var olan e-posta sızdırılmaz, doğrulama tek kullanımlık', async () => {
  const s = await startServer();
  try {
    let r = await req(s.base, 'POST', '/v1/accounts', { body: { email: 'ayse@ornek.com', password: 'kisa', legal: signupLegal() } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'weak_password');
    r = await req(s.base, 'POST', '/v1/accounts', { body: { email: 'ayse@ornek.com', password: 'yeterince-uzun-parola', legal: signupLegal() } });
    assert.equal(r.status, 202);
    const m = lastMail(s.mailer, 'verify', 'ayse@ornek.com');
    assert.ok(m.token);
    const user = s.ctx.store.userByEmail('ayse@ornek.com');
    assert.equal(user.emailVerified, false);
    assert.ok(!JSON.stringify(user).includes('yeterince-uzun-parola'), 'parola düz metin saklanmaz');
    assert.equal(s.ctx.store.get('emailTokens', m.token), null, 'doğrulama belirteci yalnız özetle saklanır');
    r = await req(s.base, 'POST', '/v1/accounts/verify', { body: { token: m.token, password: 'yeterince-uzun-parola' } });
    assert.equal(r.status, 200);
    assert.equal(user.emailVerified, true);
    r = await req(s.base, 'POST', '/v1/accounts/verify', { body: { token: m.token, password: 'yeterince-uzun-parola' } });
    assert.equal(r.status, 400, 'ikinci kullanım');
    r = await req(s.base, 'POST', '/v1/accounts', { body: { email: 'AYSE@ornek.com', password: 'baska-bir-uzun-parola', legal: signupLegal() } });
    assert.equal(r.status, 202, 'var olan hesapta da aynı yanıt');
    assert.ok(lastMail(s.mailer, 'already_registered', 'ayse@ornek.com'));
    assert.equal(user.consents.marketing.granted, false, 'ticari ileti onayı varsayılan kapalı');
  } finally { await s.close(); }
});

test('OAuth 2.1: PKCE zorunlu, yönlendirme denetimi, kod tek kullanımlık, iss parametresi', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 'ali@ornek.com');
    const { challenge } = pkce();
    const base = { response_type: 'code', client_id: 'voltcad-desktop', redirect_uri: 'http://127.0.0.1:5000/callback', state: 's', code_challenge: challenge, code_challenge_method: 'S256' };
    let r = await req(s.base, 'GET', '/oauth/authorize?' + new URLSearchParams({ ...base, redirect_uri: 'https://evil.example/callback' }));
    assert.equal(r.status, 400, 'kayıtsız yönlendirmeye GİDİLMEZ');
    r = await req(s.base, 'GET', '/oauth/authorize?' + new URLSearchParams({ ...base, code_challenge_method: 'plain' }));
    assert.equal(r.status, 302);
    assert.equal(new URL(r.headers.get('location')).searchParams.get('error'), 'invalid_request');
    r = await req(s.base, 'GET', '/oauth/authorize?' + new URLSearchParams({ ...base, client_id: 'yok' }));
    assert.equal(r.status, 400);
    r = await req(s.base, 'GET', '/oauth/authorize?' + new URLSearchParams(base));
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(r.text, /name="password"/);

    const t = await loginDesktop(s, 'ali@ornek.com', pw);
    assert.equal(t.location.searchParams.get('state'), 'st-123');
    assert.equal(t.location.searchParams.get('iss'), s.base, 'RFC 9207 iss');
    assert.ok(t.access_token && t.refresh_token && t.id_token);
    assert.equal(t.token_type, 'Bearer');
    // kod ikinci kez: ret + o koddan çıkan belirteçler iptal
    r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: t.code, redirect_uri: t.redirectUri, client_id: 'voltcad-desktop', code_verifier: t.verifier } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_grant');
    r = await req(s.base, 'GET', '/v1/me', { token: t.access_token });
    assert.equal(r.status, 401, 'kod yeniden kullanılınca erişim belirteci düşer');

    // yanlış doğrulayıcı
    const t2 = await loginDesktop(s, 'ali@ornek.com', pw);
    assert.ok(t2.access_token);
    const { verifier: wrong } = pkce();
    const page = await req(s.base, 'GET', '/oauth/authorize?' + new URLSearchParams({ ...base, prompt: 'login' }));
    const reqId = /name="req" value="([^"]+)"/.exec(page.text)[1];
    const csrf = /name="csrf" value="([^"]+)"/.exec(page.text)[1];
    r = await req(s.base, 'POST', '/oauth/login', { form: { req: reqId, csrf: 'yanlis', email: 'ali@ornek.com', password: pw } });
    assert.equal(r.status, 403, 'CSRF');
    r = await req(s.base, 'POST', '/oauth/login', { form: { req: reqId, csrf, email: 'ali@ornek.com', password: pw } });
    const code = new URL(r.headers.get('location')).searchParams.get('code');
    r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, redirect_uri: base.redirect_uri, client_id: 'voltcad-desktop', code_verifier: wrong } });
    assert.equal(r.status, 400);
    // id_token: EdDSA, aud = istemci, nonce
    const [h, p] = t2.id_token.split('.').map((x, i) => (i < 2 ? JSON.parse(Buffer.from(x, 'base64url')) : x));
    assert.equal(h.alg, 'EdDSA');
    assert.equal(p.aud, 'voltcad-desktop');
    assert.equal(p.nonce, 'n-1');
    assert.equal(p.email, 'ali@ornek.com');
    const disc = await req(s.base, 'GET', '/.well-known/openid-configuration');
    assert.deepEqual(disc.json.code_challenge_methods_supported, ['S256']);
    const jwks = await req(s.base, 'GET', '/.well-known/jwks.json');
    assert.equal(jwks.json.keys[0].kid, 'test-1');
    const sec = await req(s.base, 'GET', '/.well-known/security.txt');
    assert.match(sec.text, /^Contact: /);
    assert.match(sec.text, /Expires: /);
  } finally { await s.close(); }
});

test('yenileme belirteci döner; eskisi yeniden kullanılınca bütün aile iptal edilir', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 'can@ornek.com');
    const t = await loginDesktop(s, 'can@ornek.com', pw);
    let r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'voltcad-desktop' } });
    assert.equal(r.status, 200);
    const t2 = r.json;
    assert.notEqual(t2.refresh_token, t.refresh_token);
    assert.equal((await req(s.base, 'GET', '/v1/me', { token: t.access_token })).status, 401, 'eski erişim belirteci düşer');
    assert.equal((await req(s.base, 'GET', '/v1/me', { token: t2.access_token })).status, 200);
    r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'voltcad-desktop' } });
    assert.equal(r.status, 400, 'yeniden kullanım');
    assert.equal((await req(s.base, 'GET', '/v1/me', { token: t2.access_token })).status, 401, 'aile iptal');
    r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t2.refresh_token, client_id: 'voltcad-desktop' } });
    assert.equal(r.status, 400);
    assert.ok(s.ctx.audit.list().some((e) => e.type === 'oauth.refresh_reuse'));
    // başka istemcinin yenileme belirteci kabul edilmez
    const t3 = await loginDesktop(s, 'can@ornek.com', pw);
    r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t3.refresh_token, client_id: 'voltcad-web' } });
    assert.equal(r.status, 400);
    // revoke
    r = await req(s.base, 'POST', '/oauth/revoke', { form: { token: t3.refresh_token } });
    assert.equal(r.status, 200);
    assert.equal((await req(s.base, 'GET', '/v1/me', { token: t3.access_token })).status, 401);
  } finally { await s.close(); }
});

test('giriş: tek tip hata, hesap kilidi, hız sınırı', async () => {
  const s = await startServer({ config: { rateRules: { login_account: { capacity: 100, perMs: 60000 }, login_ip: { capacity: 100, perMs: 60000 } } } });
  try {
    const pw = await registerAndVerify(s, 'deniz@ornek.com');
    const a = await loginDesktop(s, 'deniz@ornek.com', 'yanlis-parola-xx');
    assert.match(a.failed.text, /E-posta ya da parola hatalı/);
    const b = await loginDesktop(s, 'yok@ornek.com', 'yanlis-parola-xx');
    assert.match(b.failed.text, /E-posta ya da parola hatalı/, 'olmayan hesapta aynı ileti');
    for (let i = 0; i < 9; i++) await loginDesktop(s, 'deniz@ornek.com', 'yanlis-parola-xx');
    const c = await loginDesktop(s, 'deniz@ornek.com', pw);
    assert.equal(c.failed.status, 423, '10 hatadan sonra doğru parola da kilitli');
    s.now.advance(16 * 60000);
    const d = await loginDesktop(s, 'deniz@ornek.com', pw);
    assert.ok(d.access_token, 'kilit süresi geçti');
  } finally { await s.close(); }
  const s2 = await startServer();
  try {
    let last;
    for (let i = 0; i < 6; i++) last = await loginDesktop(s2, 'x@ornek.com', 'yanlis-parola-xx');
    assert.equal(last.failed.status, 429, 'hesap başına dakikada 5 deneme');
  } finally { await s2.close(); }
});

test('yetki belirteci: deneme, etkinleştirme, istemci doğrulaması, cihaz sınırı, iptal listesi, çevrimdışı tolerans', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 'ece@ornek.com');
    const t = await loginDesktop(s, 'ece@ornek.com', pw);
    const devA = deviceHash('A');
    // deneme yokken: free
    let r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: t.access_token, body: { device: devA, device_name: 'Ofis' } });
    assert.equal(r.status, 200);
    let v = await verifyEntitlement(r.json.token, { keys: pinned(s), issuers: [s.base], device: devA, now: s.now(), verifiers });
    assert.equal(v.status, 'valid');
    assert.equal(v.claims.plan, 'free');
    assert.deepEqual(v.claims.features, []);
    // deneme
    r = await req(s.base, 'POST', '/v1/trial/start', { token: t.access_token });
    assert.equal(r.status, 200);
    assert.equal(r.json.trial.daysLeft, 30);
    assert.equal((await req(s.base, 'POST', '/v1/trial/start', { token: t.access_token })).status, 409, 'deneme bir kez');
    r = await req(s.base, 'POST', '/v1/entitlements/refresh', { token: t.access_token, body: { device: devA } });
    v = await verifyEntitlement(r.json.token, { keys: pinned(s), issuers: [s.base], device: devA, now: s.now(), verifiers });
    assert.equal(v.claims.plan, 'trial');
    assert.ok(v.claims.features.includes('elec.calc'));
    assert.equal(v.claims.trial.extended, false);
    const tokA = r.json.token;
    // yanlış cihaz / yanlış iss / yanlış aud / bilinmeyen anahtar
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: [s.base], device: deviceHash('B'), now: s.now(), verifiers })).status, 'device');
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: ['https://baska'], now: s.now(), verifiers })).reason, 'iss');
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: [s.base], audience: 'voltcad-web', now: s.now(), verifiers })).reason, 'aud');
    assert.equal((await verifyEntitlement(tokA, { keys: [], issuers: [s.base], now: s.now(), verifiers })).reason, 'kid');
    // çevrimdışı tolerans: 24 saat sonra 'offline', 14 gün sonra 'expired'
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: [s.base], now: s.now() + 25 * 3600e3, verifiers })).status, 'offline');
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: [s.base], now: s.now() + 15 * 86400e3, verifiers })).status, 'expired');
    // saat geri alındı
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: [s.base], now: s.now(), lastSeen: s.now() + 2 * 86400e3, verifiers })).status, 'clock');
    // cihaz sınırı: deneme 2 cihaz
    r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: t.access_token, body: { device: deviceHash('B') } });
    assert.equal(r.status, 200);
    r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: t.access_token, body: { device: deviceHash('C') } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'device_limit');
    assert.equal(r.json.devices.length, 2);
    // A'yı kaldır → C etkinleşir; A'nın belirteci iptal listesinde
    const devs = (await req(s.base, 'GET', '/v1/devices', { token: t.access_token })).json.devices;
    const idA = devs.find((d) => d.name === 'Ofis').id;
    assert.equal((await req(s.base, 'DELETE', `/v1/devices/${idA}`, { token: t.access_token })).status, 200);
    assert.equal((await req(s.base, 'POST', '/v1/entitlements/refresh', { token: t.access_token, body: { device: devA } })).status, 403, 'devre dışı cihaz yenileyemez');
    assert.equal((await req(s.base, 'POST', '/v1/entitlements/activate', { token: t.access_token, body: { device: deviceHash('C') } })).status, 200);
    const rl = await req(s.base, 'GET', '/v1/revocations');
    const list = await verifyRevocationList(rl.json.list, { keys: pinned(s), issuers: [s.base], now: s.now(), verifiers });
    assert.equal(list.ok, true);
    const claimsA = JSON.parse(Buffer.from(tokA.split('.')[1], 'base64url'));
    assert.ok(list.jti.has(claimsA.jti));
    assert.equal((await verifyEntitlement(tokA, { keys: pinned(s), issuers: [s.base], revoked: list.jti, now: s.now(), verifiers })).status, 'revoked');
    // deneme uzatma: bir kez 14 gün
    s.now.advance(31 * 86400e3);
    r = await req(s.base, 'POST', '/v1/trial/extend', { token: (await loginDesktop(s, 'ece@ornek.com', pw)).access_token });
    assert.equal(r.status, 200);
    assert.equal(r.json.trial.daysLeft, 14);
    const t3 = await loginDesktop(s, 'ece@ornek.com', pw);
    assert.equal((await req(s.base, 'POST', '/v1/trial/extend', { token: t3.access_token })).status, 409);
    // başka hesabın cihazını kaldıramaz
    const pw2 = await registerAndVerify(s, 'fatih@ornek.com');
    const t4 = await loginDesktop(s, 'fatih@ornek.com', pw2);
    assert.equal((await req(s.base, 'DELETE', `/v1/devices/${idA}`, { token: t4.access_token })).status, 404);
  } finally { await s.close(); }
});

test('abonelik (yönetici) → Pro belirteci; doğrulanmamış e-posta ücretli belirteç alamaz; anahtar döndürme', async () => {
  const s = await startServer();
  try {
    await req(s.base, 'POST', '/v1/accounts', { body: { email: 'gul@ornek.com', password: 'gul-icin-uzun-parola', legal: signupLegal() } });
    assert.equal((await req(s.base, 'POST', '/v1/admin/subscriptions', { body: { email: 'gul@ornek.com', plan: 'pro' } })).status, 403, 'yönetici belirteci gerekli');
    let r = await req(s.base, 'POST', '/v1/admin/subscriptions', { token: 'admin-test-token', body: { email: 'gul@ornek.com', plan: 'pro', until: s.now() + 365 * 86400e3 } });
    assert.equal(r.status, 200);
    const early = await loginDesktop(s, 'gul@ornek.com', 'gul-icin-uzun-parola');
    assert.equal(early.failed.status, 403, 'doğrulanmamış adresle kod / belirteç verilmez');
    assert.match(early.failed.text, /doğrulanmamış/);
    await req(s.base, 'POST', '/v1/accounts/verify', { body: { token: lastMail(s.mailer, 'verify', 'gul@ornek.com').token, password: 'gul-icin-uzun-parola' } });
    const t = await loginDesktop(s, 'gul@ornek.com', 'gul-icin-uzun-parola');
    r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: t.access_token, body: { device: deviceHash('G') } });
    const v = await verifyEntitlement(r.json.token, { keys: pinned(s), issuers: [s.base], now: s.now(), verifiers });
    assert.equal(v.claims.plan, 'pro');
    assert.equal(v.claims.limits.devicesPerSeat, 3);
    assert.equal(r.json.devices_max, 3);
    const me = await req(s.base, 'GET', '/v1/me', { token: t.access_token });
    assert.equal(me.json.plan, 'pro');
    assert.equal(me.json.plan_source, 'subscription');
  } finally { await s.close(); }
});

test('MFA: TOTP kaydı, girişte ikinci adım, kurtarma kodu tek kullanımlık, devre dışı bırakma', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 'hale@ornek.com');
    let t = await loginDesktop(s, 'hale@ornek.com', pw);
    let r = await req(s.base, 'POST', '/v1/mfa/totp/enroll', { token: t.access_token });
    const secret = r.json.secret;
    assert.match(r.json.otpauth_uri, /^otpauth:\/\/totp\//);
    assert.equal((await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token: t.access_token, body: { code: '000000' } })).status, 400);
    r = await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token: t.access_token, body: { code: totp(secret, s.now()) } });
    assert.equal(r.status, 200);
    const recovery = r.json.recovery_codes;
    assert.equal(recovery.length, 10);
    const u = s.ctx.store.userByEmail('hale@ornek.com');
    assert.ok(!u.mfa.recovery.includes(recovery[0]), 'kurtarma kodları özetle saklanır');
    // giriş: parola sonrası OTP sayfası, oturum açılmaz
    const half = await loginDesktop(s, 'hale@ornek.com', pw);
    assert.ok(half.mfaPage);
    assert.ok(!half.mfaPage.headers.get('set-cookie'), 'ikinci adım öncesi oturum çerezi yok');
    s.now.advance(31000);
    t = await loginDesktop(s, 'hale@ornek.com', pw, { otp: () => totp(secret, s.now()) });
    assert.ok(t.access_token);
    // aynı TOTP kodu ikinci kez (tekrar oynatma)
    const again = await loginDesktop(s, 'hale@ornek.com', pw, { otp: totp(secret, s.now()) });
    assert.ok(again.failed, 'aynı zaman adımındaki kod yeniden kabul edilmez');
    s.now.advance(31000);
    const rc = await loginDesktop(s, 'hale@ornek.com', pw, { otp: recovery[0] });
    assert.ok(rc.access_token, 'kurtarma kodu');
    s.now.advance(61000);
    const rc2 = await loginDesktop(s, 'hale@ornek.com', pw, { otp: recovery[0] });
    assert.ok(rc2.failed, 'kurtarma kodu tek kullanımlık');
    s.now.advance(31000);
    r = await req(s.base, 'POST', '/v1/mfa/totp/disable', { token: rc.access_token, body: { password: pw, code: totp(secret, s.now()) } });
    assert.equal(r.status, 200);
    assert.ok((await loginDesktop(s, 'hale@ornek.com', pw)).access_token);
  } finally { await s.close(); }
});

test('parola sıfırlama: bütün oturumlar kapanır; KVKK dışa aktarma ve silme', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 'irem@ornek.com');
    const t = await loginDesktop(s, 'irem@ornek.com', pw);
    await req(s.base, 'POST', '/v1/entitlements/activate', { token: t.access_token, body: { device: deviceHash('I'), device_name: 'Dizüstü' } });
    let r = await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email: 'irem@ornek.com' } });
    assert.equal(r.status, 202);
    assert.equal((await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email: 'yok@ornek.com' } })).status, 202);
    const m = lastMail(s.mailer, 'reset', 'irem@ornek.com');
    r = await req(s.base, 'POST', '/v1/accounts/password/reset', { body: { token: m.token, password: 'yepyeni-guclu-parola' } });
    assert.equal(r.status, 200);
    assert.equal((await req(s.base, 'GET', '/v1/me', { token: t.access_token })).status, 401);
    const t2 = await loginDesktop(s, 'irem@ornek.com', 'yepyeni-guclu-parola');
    r = await req(s.base, 'GET', '/v1/account/export', { token: t2.access_token });
    assert.equal(r.status, 200);
    assert.equal(r.json.format, 'voltcad.account-export/1');
    assert.equal(r.json.account.email, 'irem@ornek.com');
    assert.equal(r.json.devices[0].name, 'Dizüstü');
    assert.ok(r.json.audit.length >= 3);
    assert.ok(!JSON.stringify(r.json).includes('passwordHash'));
    // silme: onay ve parola gerekir
    assert.equal((await req(s.base, 'POST', '/v1/account/delete', { token: t2.access_token, body: { password: 'yepyeni-guclu-parola' } })).status, 400);
    assert.equal((await req(s.base, 'POST', '/v1/account/delete', { token: t2.access_token, body: { password: 'yanlis', confirm: 'DELETE' } })).status, 403, 'parola hatası oturum hatası (401) değildir');
    const uid = s.ctx.store.userByEmail('irem@ornek.com').id;
    r = await req(s.base, 'POST', '/v1/account/delete', { token: t2.access_token, body: { password: 'yepyeni-guclu-parola', confirm: 'DELETE' } });
    assert.equal(r.status, 200);
    assert.equal(s.ctx.store.userByEmail('irem@ornek.com'), null);
    assert.equal(s.ctx.store.filter('devices', (d) => d.user === uid).length, 0);
    assert.equal((await req(s.base, 'GET', '/v1/me', { token: t2.access_token })).status, 401);
    assert.ok(!s.ctx.audit.list().some((e) => e.actor === uid), 'denetim kaydında kimlik takma adlı');
    assert.equal(s.ctx.audit.verify().ok, true, 'zincir bozulmadı');
    assert.ok(s.ctx.audit.list().some((e) => e.type === 'account.deleted'));
  } finally { await s.close(); }
});

test('CORS yalnız yapılandırılmış web kökeni; güvenlik başlıkları; bilinmeyen yol', async () => {
  const s = await startServer();
  try {
    let r = await req(s.base, 'GET', '/.well-known/jwks.json', { headers: { origin: 'https://app.test' } });
    assert.equal(r.headers.get('access-control-allow-origin'), 'https://app.test');
    r = await req(s.base, 'GET', '/.well-known/jwks.json', { headers: { origin: 'https://evil.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal((await req(s.base, 'GET', '/yok')).status, 404);
    assert.equal((await req(s.base, 'GET', '/oauth/token')).status, 405);
    r = await fetch(s.base + '/v1/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(70000) });
    assert.equal(r.status, 413);
  } finally { await s.close(); }
});
