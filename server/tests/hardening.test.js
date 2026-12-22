// Sertleştirme testleri: gerçek tarayıcı davranışı (CSP, Origin), hız sınırı kaçışı, durağan şifreleme, cihaz sınırı, iptal.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, req, pkce, registerAndVerify, loginDesktop, lastMail, deviceHash, clock, signupLegal } from './_helpers.js';
import { createSealer } from '../src/seal.js';
import { rateIp } from '../src/util.js';
import { formCsp } from '../src/http.js';
import { verifyJws, createKeyset, generateKeySpec } from '../src/keys.js';
import { createApp } from '../src/app.js';
import { totp } from '../src/totp.js';
import { SERVICE_TYP } from '../src/entitlements.js';

const DAY = 86400000;
const authUrl = (extra = {}) => '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: 'voltcad-desktop', redirect_uri: 'http://127.0.0.1:54321/callback', scope: 'openid', state: 's', code_challenge: pkce().challenge, code_challenge_method: 'S256', ...extra });
const hidden = (html) => ({ req: /name="req" value="([^"]+)"/.exec(html)?.[1], csrf: /name="csrf" value="([^"]+)"/.exec(html)?.[1] });
const claimsOf = (tok) => JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString());
const withServer = (opts, fn) => async () => { const s = await startServer(opts); try { await fn(s); } finally { await s.close(); } };

test('giriş formunun CSP\'si loopback dönüşüne izin verir (Chromium form-action yönlendirmede de uygulanır)', withServer({}, async (s) => {
  const page = await req(s.base, 'GET', authUrl());
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' http:\/\/127\.0\.0\.1:54321;/);
  assert.equal(page.headers.get('referrer-policy'), 'same-origin', 'aksi hâlde tarayıcı Origin: null gönderir');
  assert.match(formCsp('http://[::1]:9/callback'), /form-action 'self' http:;/);
  assert.match(formCsp('https://app.test/auth/callback'), /form-action 'self' https:\/\/app\.test;/);
}));

test('giriş CSRF: yabancı köken ve "null" reddedilir', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'csrf@ornek.com');
  for (const origin of ['https://evil.example', 'null']) {
    const h = hidden((await req(s.base, 'GET', authUrl())).text);
    const r = await req(s.base, 'POST', '/oauth/login', { form: { ...h, email: 'csrf@ornek.com', password: pw }, headers: { origin } });
    assert.equal(r.status, 403, origin);
    assert.equal((await req(s.base, 'POST', '/forgot', { form: { email: 'csrf@ornek.com' }, headers: { origin } })).status, 403);
  }
  const h = hidden((await req(s.base, 'GET', authUrl())).text);
  assert.equal((await req(s.base, 'POST', '/oauth/login', { form: { ...h, email: 'csrf@ornek.com', password: pw }, headers: { origin: s.base } })).status, 302);
}));

test('açık tarayıcı oturumunda masaüstüne kod onaysız verilmez (RFC 8252 §8.6); hesap değiştirilebilir', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'sso@ornek.com');
  const cookie = (await loginDesktop(s, 'sso@ornek.com', pw)).cookie.split(';')[0];
  let page = await req(s.base, 'GET', authUrl(), { cookie });
  assert.equal(page.status, 200, 'yönlendirme yok');
  assert.match(page.text, /sso@ornek\.com/);
  assert.doesNotMatch(page.text, /type="password"/);
  // çerezsiz "devam" işe yaramaz
  let r = await req(s.base, 'POST', '/oauth/login', { form: { ...hidden(page.text), action: 'continue' } });
  assert.equal(r.status, 200);
  assert.match(r.text, /type="password"/);
  page = await req(s.base, 'GET', authUrl(), { cookie });
  r = await req(s.base, 'POST', '/oauth/login', { form: { ...hidden(page.text), action: 'continue' }, cookie });
  assert.equal(r.status, 302);
  assert.ok(new URL(r.headers.get('location')).searchParams.get('code'));
  page = await req(s.base, 'GET', authUrl(), { cookie });
  r = await req(s.base, 'POST', '/oauth/login', { form: { ...hidden(page.text), action: 'switch' }, cookie });
  assert.match(r.text, /type="password"/);
  assert.match((await req(s.base, 'GET', authUrl(), { cookie })).text, /type="password"/, 'eski oturum kapandı');
}));

test('hız sınırı: uydurma X-Forwarded-For ve IPv6 /64 içinde adres değiştirme sınırı aşamaz', withServer({ config: { trustProxy: true, rateRules: { login_ip: { capacity: 3, perMs: 3600000 } } } }, async (s) => {
  const attempt = async (xff, i) => {
    const h = hidden((await req(s.base, 'GET', authUrl(), { headers: { 'x-forwarded-for': xff } })).text);
    return (await req(s.base, 'POST', '/oauth/login', { form: { ...h, email: `yok${i}@ornek.com`, password: 'x' }, headers: { 'x-forwarded-for': xff } })).status;
  };
  const a = [], b = [];
  for (let i = 0; i < 4; i++) { a.push(await attempt(`10.0.0.${i}, 203.0.113.9`, i)); b.push(await attempt(`2001:db8:1:2::${i + 1}`, 'v6' + i)); }
  assert.deepEqual(a, [200, 200, 200, 429]);
  assert.deepEqual(b, [200, 200, 200, 429]);
  assert.equal(rateIp('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(rateIp('2001:0db8:0:0:1::5'), rateIp('2001:db8::9'));
  assert.notEqual(rateIp('2001:db8:0:1::1'), rateIp('2001:db8:0:2::1'));
}));

test('kilit hesabın var olduğunu göstermez', withServer({ config: { rateRules: { login_ip: { capacity: 1000, perMs: 1 }, login_account: { capacity: 1000, perMs: 1 } } } }, async (s) => {
  await registerAndVerify(s, 'var@ornek.com');
  const run = async (email) => { const out = []; for (let i = 0; i < 11; i++) { const h = hidden((await req(s.base, 'GET', authUrl())).text); out.push((await req(s.base, 'POST', '/oauth/login', { form: { ...h, email, password: 'yanlis' } })).status); } return out; };
  const known = await run('var@ornek.com');
  assert.equal(known.at(-1), 423);
  assert.deepEqual(await run('hic-yok@ornek.com'), known);
}));

test('aynı adresle eşzamanlı kayıt tek hesap açar', withServer({}, async (s) => {
  const body = { email: 'yaris@ornek.com', password: 'uzun-bir-parola-1', legal: signupLegal() };
  await Promise.all([1, 2, 3].map(() => req(s.base, 'POST', '/v1/accounts', { body })));
  assert.equal(s.ctx.store.filter('users', (u) => u.email === body.email).length, 1);
}));

test('parola sıfırlama: zayıf parola bağlantıyı harcamaz; başarı diğer bağlantıları da düşürür', withServer({}, async (s) => {
  await registerAndVerify(s, 'sifir@ornek.com');
  await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email: 'sifir@ornek.com' } });
  const first = lastMail(s.mailer, 'reset').token;
  await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email: 'sifir@ornek.com' } });
  const second = lastMail(s.mailer, 'reset').token;
  const reset = (token, password) => req(s.base, 'POST', '/v1/accounts/password/reset', { body: { token, password } });
  assert.equal((await reset(second, 'kisa')).json.error, 'weak_password');
  assert.equal((await reset(second, 'yeterince-uzun-parola')).status, 200);
  assert.equal((await reset(second, 'yeterince-uzun-parola')).json.error, 'invalid_token');
  assert.equal((await reset(first, 'baska-uzun-parola')).json.error, 'invalid_token');
}));

test('TOTP sırrı veri dosyasında düz metin durmaz; dataFile anahtarsız açılmaz', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-seal-'));
  const dataFile = path.join(dir, 'db.json'), dataKey = crypto.randomBytes(32).toString('base64url');
  try {
    assert.throws(() => createApp({ issuer: 'http://127.0.0.1:1', keyset: createKeyset([generateKeySpec('k')]), dataFile }), /VOLTCAD_DATA_KEY/);
    const s = await startServer({ config: { dataFile, dataKey } });
    const pw = await registerAndVerify(s, 'mfa@ornek.com');
    const { access_token: token } = await loginDesktop(s, 'mfa@ornek.com', pw);
    const { secret } = (await req(s.base, 'POST', '/v1/mfa/totp/enroll', { token })).json;
    assert.equal((await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token, body: { code: totp(secret, s.now()) } })).status, 200);
    s.ctx.store.flush(s.ctx.audit);
    assert.ok(!fs.readFileSync(dataFile, 'utf8').includes(secret));
    s.now.advance(60000);
    const t2 = await loginDesktop(s, 'mfa@ornek.com', pw, { otp: () => totp(secret, s.now()) });
    assert.ok(t2.access_token, 'şifreli sırla giriş sürer');
    // ele geçmiş erişim belirteciyle parola denemesi sınırlıdır
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await req(s.base, 'POST', '/v1/mfa/totp/disable', { token: t2.access_token, body: { password: 'tahmin' + i, code: '000000' } })).status);
    assert.equal(codes.at(-1), 429);
    await s.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const a = createSealer(crypto.randomBytes(32));
  const x = a.seal('gizli', 'u_1');
  assert.equal(a.open(x, 'u_1'), 'gizli');
  assert.throws(() => a.open(x, 'u_2'), 'başka kullanıcıya taşınamaz');
  assert.throws(() => createSealer('kisa'));
});

test('cihaz sınırı: ücretsizken etkinleştirilen fazla cihaz abonelikten sonra belirteç alamaz', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'cihaz@ornek.com');
  const { access_token: token } = await loginDesktop(s, 'cihaz@ornek.com', pw);
  const ids = [];
  for (let i = 0; i < 4; i++) { ids.push((await req(s.base, 'POST', '/v1/entitlements/activate', { token, body: { device: deviceHash(i) } })).json.device_id); s.now.advance(1000); }
  s.ctx.entitlements.applySubscription({ email: 'cihaz@ornek.com', plan: 'standard', until: s.now() + 365 * DAY });
  const st = async (ep, i) => (await req(s.base, 'POST', `/v1/entitlements/${ep}`, { token, body: { device: deviceHash(i) } })).status;
  assert.deepEqual([await st('refresh', 0), await st('refresh', 1), await st('refresh', 2), await st('activate', 3)], [200, 200, 409, 409]);
  await req(s.base, 'DELETE', `/v1/devices/${ids[0]}`, { token });
  assert.equal(await st('refresh', 2), 200, 'yer açılınca sıradaki cihaz alır');
}));

test('deneme belirteci deneme bitişini aşmaz; kademe düşünce eski belirteç iptal listesine girer', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'dnm@ornek.com');
  await req(s.base, 'POST', '/v1/trial/start', { token: (await loginDesktop(s, 'dnm@ornek.com', pw)).access_token });
  const ends = s.ctx.store.userByEmail('dnm@ornek.com').trial.ends;
  s.now.set(ends - 3600000);
  const { access_token: token } = await loginDesktop(s, 'dnm@ornek.com', pw);
  const act = async () => claimsOf((await req(s.base, 'POST', '/v1/entitlements/activate', { token, body: { device: deviceHash('d') } })).json.token);
  let c = await act();
  assert.equal(c.plan, 'trial');
  assert.equal(c.grace, Math.floor(ends / 1000));
  assert.ok(c.exp <= c.grace);
  s.ctx.entitlements.applySubscription({ email: 'dnm@ornek.com', plan: 'pro', until: s.now() + 60 * DAY });
  c = await act();
  assert.equal(c.grace - c.iat, 14 * 86400, 'ücretli abonelikte tam tolerans');
  s.ctx.entitlements.applySubscription({ email: 'dnm@ornek.com', plan: 'free' });
  const list = claimsOf((await req(s.base, 'GET', '/v1/revocations')).json.list);
  assert.ok(list.jti.includes(c.jti));
}));

test('hizmet belirteci: kısa ömür, yalnız bilinen hedef, etkin cihaz', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'svc@ornek.com');
  const { access_token: token } = await loginDesktop(s, 'svc@ornek.com', pw);
  s.ctx.entitlements.applySubscription({ email: 'svc@ornek.com', plan: 'pro', until: s.now() + 365 * DAY });
  const call = (body) => req(s.base, 'POST', '/v1/entitlements/service-token', { token, body });
  assert.equal((await call({ audience: 'voltcad-storage', device: deviceHash('x') })).status, 403);
  await req(s.base, 'POST', '/v1/entitlements/activate', { token, body: { device: deviceHash('x') } });
  assert.equal((await call({ audience: 'https://evil', device: deviceHash('x') })).status, 400);
  const r = await call({ audience: 'voltcad-storage', device: deviceHash('x') });
  const v = verifyJws(s.keyset, r.json.token, { typ: SERVICE_TYP });
  assert.equal(v.payload.aud, 'voltcad-storage');
  assert.equal(v.payload.exp - v.payload.iat, 600);
  assert.ok(v.payload.features.includes('cloud.storage'));
  assert.deepEqual([v.payload.v, v.payload.iss, v.payload.seat, v.payload.member], [1, s.base, null, null]);
}));

test('ekip: nesne prototipindeki adlar üye sayılmaz; dolu ekipte davet harcanmaz; bozuk istek 400', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'sahip@ornek.com');
  const { access_token: token } = await loginDesktop(s, 'sahip@ornek.com', pw);
  const tm = (await req(s.base, 'POST', '/v1/teams', { token, body: { name: 'Ekip' } })).json;
  for (const id of ['constructor', '__proto__', 'toString']) {
    assert.equal((await req(s.base, 'PATCH', `/v1/teams/${tm.id}/members/${id}`, { token, body: { role: 'owner' } })).status, 404, id);
    assert.equal((await req(s.base, 'DELETE', `/v1/teams/${tm.id}/members/${id}`, { token })).status, 404, id);
  }
  assert.equal(s.ctx.store.get('teams', tm.id).owner, tm.owner);
  assert.equal((await req(s.base, 'GET', '/v1/teams/%E0%A4%A', { token })).status, 400);
  assert.equal((await req(s.base, 'GET', authUrl({ client_id: 'constructor' }))).json.error, 'invalid_client');
  assert.equal((await req(s.base, 'GET', authUrl(), { cookie: 'vc_sid=%E0%A4%A' })).status, 200);
  s.ctx.teams.applyTeamSubscription({ teamId: tm.id, seats: 3, until: s.now() + 365 * DAY });
  await req(s.base, 'POST', `/v1/teams/${tm.id}/invites`, { token, body: { email: 'uye@ornek.com' } });
  const inv = lastMail(s.mailer, 'invite').token;
  const pw2 = await registerAndVerify(s, 'uye@ornek.com');
  const { access_token: t2 } = await loginDesktop(s, 'uye@ornek.com', pw2);
  s.ctx.store.get('teams', tm.id).seats = 1;
  assert.equal((await req(s.base, 'POST', '/v1/teams/invites/accept', { token: t2, body: { token: inv } })).json.error, 'no_seats');
  s.ctx.store.get('teams', tm.id).seats = 3;
  assert.equal((await req(s.base, 'POST', '/v1/teams/invites/accept', { token: t2, body: { token: inv } })).status, 200);
}));

test('süresi geçen kayıtlar temizlenir', withServer({ now: clock() }, async (s) => {
  await req(s.base, 'GET', authUrl());
  assert.equal(s.ctx.store.all('authRequests').length, 1);
  s.now.advance(DAY);
  s.ctx.store.sweep();
  assert.equal(s.ctx.store.all('authRequests').length, 0);
}));
