// İnceleme bulgularının testleri: başkasının adresini önceden kapma, kimlik doğrulayıcısı kaybı, abonelik bitişi, ekip iadesi,
// deneme tekrarı, kod süresi, kayıt sayfası yasal bağlantıları, hassas işlem sayfaları, üretim yapılandırması.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, req, lastMail, registerAndVerify, loginDesktop, deviceHash, pkce, signupLegal } from './_helpers.js';
import { totp } from '../src/totp.js';
import { configFromEnv } from '../src/config.js';
import { createApp, createOutboxMailer } from '../src/app.js';
import { createKeyset, generateKeySpec } from '../src/keys.js';
import { UNVERIFIED_TTL, TRIAL_MARK_TTL } from '../src/accounts.js';

const DAY = 86400000;
const PW = 'saldirganin-uzun-parolasi', MINE = 'gercek-sahibin-parolasi';
const RULES = { register_ip: { capacity: 100, perMs: 1000 }, email_send: { capacity: 100, perMs: 1000 }, mfa: { capacity: 100, perMs: 1000 }, login_account: { capacity: 100, perMs: 1000 } };
const withServer = (config, fn) => async () => { const s = await startServer({ config: { rateRules: RULES, ...config } }); try { await fn(s); } finally { await s.close(); } };
const claimsOf = (tok) => JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString());
const register = (s, email, password, extra = {}) => req(s.base, 'POST', '/v1/accounts', { body: { email, password, legal: signupLegal(), ...extra } });
const verify = (s, token, password) => req(s.base, 'POST', '/v1/accounts/verify', { body: { token, password } });
async function enableMfa(s, email, pw) {
  const { access_token: token } = await loginDesktop(s, email, pw);
  const { secret } = (await req(s.base, 'POST', '/v1/mfa/totp/enroll', { token })).json;
  const codes = (await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token, body: { code: totp(secret, s.now()) } })).json.recovery_codes;
  return { token, secret, codes };
}

test('önceden kapma: doğrulanmamış hesap oturum açamaz; saldırganın bağlantısı onun parolasıyla doğrulanmaz', withServer({}, async (s) => {
  const email = 'kurban@ornek.com';
  await register(s, email, PW, { name: 'Saldırgan', marketing_consent: true });
  const evil = lastMail(s.mailer, 'verify', email).token;
  assert.equal((await loginDesktop(s, email, PW)).failed.status, 403);
  // sahibi saldırganın tetiklediği bağlantıyı açar: parolayı bilmediği için hesap doğrulanmaz, bağlantı da harcanmaz
  assert.equal((await verify(s, evil, MINE)).json.error, 'invalid_credentials');
  assert.equal((await verify(s, evil)).json.error, 'invalid_credentials');
  assert.equal(s.ctx.store.userByEmail(email).emailVerified, false);
  // sahibi kendi kaydını açar, saldırgan araya yeniden kayıt sokar: sahibin bağlantısı KENDİ parolasıyla çalışır
  await register(s, email, MINE);
  const mine = lastMail(s.mailer, 'verify', email).token;
  await register(s, email, PW, { marketing_consent: true });
  assert.equal(s.ctx.store.filter('users', (u) => u.email === email).length, 1);
  assert.equal((await verify(s, mine, MINE)).status, 200);
  assert.ok((await loginDesktop(s, email, MINE)).access_token);
  assert.ok((await loginDesktop(s, email, PW)).failed, 'saldırganın parolası geçersiz');
  assert.equal((await verify(s, evil, PW)).json.error, 'invalid_token', 'diğer bağlantılar düştü');
  const u = s.ctx.store.userByEmail(email);
  assert.equal(u.consents.marketing.granted, false, 'onay da kayda aittir');
  assert.equal(u.name, '');
}));

test('önceden kapma: parola sıfırlama ilk kanıtsa önceki MFA, cihaz ve onay düşer; doğrulanmış hesapta MFA korunur', withServer({}, async (s) => {
  const email = 'kurban2@ornek.com';
  await register(s, email, PW, { marketing_consent: true });
  const u = s.ctx.store.userByEmail(email);
  // eski sürümden kalmış veri: doğrulanmadan açılmış MFA ve cihaz
  Object.assign(u.mfa, { enabled: true, secret: s.ctx.sealer.seal('JBSWY3DPEHPK3PXP', u.id) });
  s.ctx.store.put('devices', 'd_x', { id: 'd_x', user: u.id, hash: deviceHash('evil'), active: true, createdAt: 0 });
  s.ctx.store.put('accessTokens', 'x', { user: u.id, exp: s.now() + DAY });
  const reset = async (password) => { await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email } }); return req(s.base, 'POST', '/v1/accounts/password/reset', { body: { token: lastMail(s.mailer, 'reset', email).token, password } }); };
  assert.equal((await reset(MINE)).status, 200);
  assert.ok((await loginDesktop(s, email, MINE)).access_token, 'sahibi saldırganın TOTP adımına takılmaz');
  assert.equal(s.ctx.store.filter('devices', (d) => d.user === u.id).length, 0);
  assert.equal(u.consents.marketing.granted, false);
  await enableMfa(s, email, MINE);
  assert.equal((await reset('ucuncu-uzun-parola')).status, 200);
  assert.ok((await loginDesktop(s, email, 'ucuncu-uzun-parola')).mfaPage, 'e-posta erişimi tek başına MFA\'yı kaldırmaz');
}));

test('doğrulanmamış hesap 7 gün sonra silinir; doğrulanmış ve abonelikli hesap kalır', withServer({}, async (s) => {
  await register(s, 'a@ornek.com', PW);
  await registerAndVerify(s, 'b@ornek.com');
  await register(s, 'c@ornek.com', PW);
  s.ctx.entitlements.applySubscription({ email: 'c@ornek.com', plan: 'pro', until: s.now() + 90 * DAY });
  s.now.advance(UNVERIFIED_TTL - 1000);
  await register(s, 'd@ornek.com', PW);
  s.app.sweep();
  assert.ok(s.ctx.store.userByEmail('a@ornek.com'));
  s.now.advance(2000);
  s.app.sweep();
  assert.equal(s.ctx.store.userByEmail('a@ornek.com'), null);
  for (const e of ['b', 'c', 'd']) assert.ok(s.ctx.store.userByEmail(e + '@ornek.com'), e);
  assert.equal(s.ctx.audit.verify().ok, true);
}));

test('kimlik doğrulayıcı kaybı: kurtarma koduyla MFA kapatma, kod yenileme ve hesap silme (KVKK)', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'kayip@ornek.com');
  const { token, codes } = await enableMfa(s, 'kayip@ornek.com', pw);
  const post = (path, body) => req(s.base, 'POST', path, { token, body });
  let r = await post('/v1/mfa/totp/recovery', { password: pw, code: 'yanlis' });
  assert.equal(r.status, 400, '401 değil: istemci oturumu yenilemesin');
  assert.equal(r.json.error, 'invalid_otp');
  r = await post('/v1/mfa/totp/recovery', { password: pw, code: codes[0] });
  assert.equal(r.status, 200);
  const fresh = r.json.recovery_codes;
  assert.equal(fresh.length, 10);
  assert.equal((await post('/v1/mfa/totp/disable', { password: pw, code: codes[1] })).status, 400, 'eski kodlar geçersiz');
  assert.equal((await req(s.base, 'GET', '/v1/me', { token })).json.recovery_codes_left, 10);
  assert.equal((await post('/v1/account/delete', { password: pw, confirm: 'DELETE' })).json.error, 'invalid_otp', 'kodsuz silinmez');
  assert.equal((await post('/v1/mfa/totp/disable', { password: pw, code: fresh[0] })).status, 200);
  const again = await enableMfa(s, 'kayip@ornek.com', pw);
  assert.equal((await req(s.base, 'POST', '/v1/account/delete', { token: again.token, body: { password: pw, code: again.codes[3], confirm: 'DELETE' } })).status, 200);
  assert.equal(s.ctx.store.userByEmail('kayip@ornek.com'), null);
}));

test('abonelik bitişi: eksik, 0, dizgi ve NaN reddedilir (süre vermez); geçmiş zaman biter', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'bitis@ornek.com');
  const { access_token: token } = await loginDesktop(s, 'bitis@ornek.com', pw);
  const teamId = (await req(s.base, 'POST', '/v1/teams', { token, body: { name: 'T' } })).json.id;
  const { entitlements: E, teams: T } = s.ctx;
  const until = s.now() + 30 * DAY;
  E.applySubscription({ email: 'bitis@ornek.com', plan: 'pro', until });
  for (const bad of [undefined, null, 0, -5, NaN, Infinity, '2026-01-01T00:00:00Z', String(until)]) {
    const is = (e) => e.status === 400 && e.error === 'invalid_until';
    assert.throws(() => E.applySubscription({ email: 'bitis@ornek.com', plan: 'pro', until: bad }), is, String(bad));
    assert.throws(() => T.applyTeamSubscription({ teamId, seats: 3, until: bad }), is, String(bad));
  }
  assert.equal(s.ctx.store.userByEmail('bitis@ornek.com').subscription.until, until, 'hatalı istek kaydı değiştirmez');
  assert.equal(s.ctx.store.get('teams', teamId).seats, 0);
  assert.equal((await req(s.base, 'POST', '/v1/admin/subscriptions', { token: 'admin-test-token', body: { email: 'bitis@ornek.com', plan: 'pro' } })).json.error, 'invalid_until');
  E.applySubscription({ email: 'bitis@ornek.com', plan: 'pro', until: s.now() - 1 });
  assert.equal((await req(s.base, 'GET', '/v1/me', { token })).json.plan, 'free');
  E.applySubscription({ email: 'bitis@ornek.com', plan: 'free' });
}));

test('ekip aboneliği erken biterse kademesi düşen üyelerin belirteçleri iptal edilir', withServer({}, async (s) => {
  const mk = async (email) => { const pw = await registerAndVerify(s, email); const { access_token: token } = await loginDesktop(s, email, pw); return { token, id: s.ctx.store.userByEmail(email).id }; };
  const owner = await mk('sahip@ornek.com'), member = await mk('uye@ornek.com'), outsider = await mk('dis@ornek.com');
  const teamId = (await req(s.base, 'POST', '/v1/teams', { token: owner.token, body: { name: 'T' } })).json.id;
  s.ctx.store.get('teams', teamId).members[member.id] = 'member';
  const until = s.now() + 300 * DAY;
  s.ctx.teams.applyTeamSubscription({ teamId, seats: 3, until });
  s.ctx.entitlements.applySubscription({ userId: outsider.id, plan: 'pro', until });
  const jti = async (u, d) => claimsOf((await req(s.base, 'POST', '/v1/entitlements/activate', { token: u.token, body: { device: deviceHash(d) } })).json.token).jti;
  const ids = [await jti(owner, 'o'), await jti(member, 'm')], other = await jti(outsider, 'x');
  s.ctx.teams.applyTeamSubscription({ teamId, seats: 4, until: until + DAY });
  assert.equal(s.ctx.store.all('revoked').length, 0, 'yenileme / koltuk artışı iptal etmez');
  s.ctx.teams.applyTeamSubscription({ teamId, seats: 4, until: s.now() - 1 });
  for (const j of ids) assert.equal(s.ctx.store.get('revoked', j)?.reason, 'plan_changed');
  assert.equal(s.ctx.store.get('revoked', other), null);
}));

test('deneme: hesap silinip aynı e-postayla yeniden açılınca tekrarlanamaz; işaret süreli ve e-postayı içermez', withServer({}, async (s) => {
  const email = 'tekrar@ornek.com';
  const start = async () => { const pw = await registerAndVerify(s, email); const { access_token: token } = await loginDesktop(s, email, pw); return { pw, token, r: await req(s.base, 'POST', '/v1/trial/start', { token }) }; };
  const del = ({ pw, token }) => req(s.base, 'POST', '/v1/account/delete', { token, body: { password: pw, confirm: 'DELETE' } });
  const a = await start();
  assert.equal(a.r.status, 200);
  assert.equal((await del(a)).status, 200);
  const marks = JSON.stringify([...s.ctx.store.t.trialMarks]);
  assert.equal(s.ctx.store.t.trialMarks.size, 1);
  assert.ok(!marks.includes('tekrar') && !marks.includes('u_'));
  const b = await start();
  assert.equal(b.r.json.error, 'trial_used');
  assert.equal((await req(s.base, 'POST', '/v1/trial/extend', { token: b.token })).status, 409);
  await del(b);
  assert.equal((await start()).r.status, 409, 'ikinci silme işareti kaldırmaz');
  s.now.advance(TRIAL_MARK_TTL + 1000);
  s.app.sweep();
  assert.equal(s.ctx.store.t.trialMarks.size, 0, 'süre sonunda silinir');
}));

test('yetkilendirme kodu: kullanıcı önizlemeyi 4 dakikada onaylasa da geçerli, 5 dakikadan sonra değil', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'yavas@ornek.com');
  const redirect_uri = 'http://127.0.0.1:54321/callback';
  const exchangeAfter = async (ms) => {
    const { verifier, challenge } = pkce();
    const page = await req(s.base, 'GET', '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: 'voltcad-desktop', redirect_uri, scope: 'openid', state: 's', code_challenge: challenge, code_challenge_method: 'S256' }));
    const f = { req: /name="req" value="([^"]+)"/.exec(page.text)[1], csrf: /name="csrf" value="([^"]+)"/.exec(page.text)[1] };
    const r = await req(s.base, 'POST', '/oauth/login', { form: { ...f, email: 'yavas@ornek.com', password: pw } });
    s.now.advance(ms);
    return (await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: new URL(r.headers.get('location')).searchParams.get('code'), redirect_uri, client_id: 'voltcad-desktop', code_verifier: verifier } })).status;
  };
  assert.equal(await exchangeAfter(4 * 60000), 200);
  assert.equal(await exchangeAfter(5 * 60000 + 1000), 400);
}));

test('kayıt sayfası aydınlatma metni ve hizmet koşullarına bağlanır', withServer({ privacyUrl: 'https://voltcad.test/kvkk', termsUrl: 'https://voltcad.test/kosullar?a=1&b=2' }, async (s) => {
  for (const r of [await req(s.base, 'GET', '/signup'), await req(s.base, 'POST', '/signup', { form: { email: 'x', password: 'y' } })]) {
    assert.match(r.text, /<a href="https:\/\/voltcad\.test\/kvkk"/);
    assert.match(r.text, /<a href="https:\/\/voltcad\.test\/kosullar\?a=1&amp;b=2"/);
  }
}));

test('hassas işlem sayfaları: MFA yönetimi ve hesap silme tarayıcıda; köken denetimi, kurtarma kodu, ekip sahibi', withServer({}, async (s) => {
  const email = 'sayfa@ornek.com', pw = await registerAndVerify(s, email);
  const { codes } = await enableMfa(s, email, pw);
  assert.match((await req(s.base, 'GET', '/account/mfa')).text, /kurtarma kod/);
  const mfa = (form, headers) => req(s.base, 'POST', '/account/mfa', { form: { email, password: pw, ...form }, headers });
  assert.equal((await mfa({ action: 'disable', otp: codes[0] }, { origin: 'https://evil.example' })).status, 403);
  assert.match((await mfa({ action: 'disable' })).text, /iki adımlı doğrulama açık: doğrulama kodunu/);
  let r = await mfa({ action: 'renew', otp: codes[0] });
  const fresh = /<pre>([^<]+)<\/pre>/.exec(r.text)[1].split('\n');
  assert.equal(fresh.length, 10);
  assert.equal((await mfa({ action: 'disable', otp: codes[1] })).status, 400);
  const del = (form) => req(s.base, 'POST', '/account/delete', { form: { email, password: pw, ...form } });
  assert.match((await req(s.base, 'GET', '/account/delete')).text, /1 yıl saklanır/);
  assert.match((await del({ otp: fresh[0] })).text, /onay kutusunu/);
  assert.equal((await del({ confirm: 'DELETE', password: 'yanlis', otp: fresh[0] })).status, 400);
  const u = s.ctx.store.userByEmail(email);
  s.ctx.store.put('teams', 't_1', { id: 't_1', owner: u.id, seats: 3, until: 0, members: { [u.id]: 'owner', u_2: 'member' } });
  assert.match((await del({ confirm: 'DELETE', otp: fresh[1] })).text, /sahipliği devredin/);
  s.ctx.store.del('teams', 't_1');
  r = await del({ confirm: 'DELETE', otp: fresh[2] });
  assert.equal(r.status, 200);
  assert.equal(s.ctx.store.userByEmail(email), null);
}));

test('üretim yapılandırması eksikse açılmaz; geliştirme yalnız loopback; kutu sınırlı ve bağlantıyı yazar', async () => {
  const e = configFromEnv({}).errors.join('\n');
  for (const k of ['ISSUER', 'ENT_KEYS', 'PRIVACY_URL', 'TERMS_URL', 'MAILER_MODULE']) assert.match(e, new RegExp('VOLTCAD_' + k));
  const full = { VOLTCAD_ISSUER: 'https://hesap.test', VOLTCAD_ENT_KEYS: '[]', VOLTCAD_PRIVACY_URL: 'https://v.test/kvkk', VOLTCAD_TERMS_URL: 'https://v.test/kosul', VOLTCAD_MAILER_MODULE: './posta.mjs' };
  assert.deepEqual(configFromEnv(full).errors, []);
  assert.equal(configFromEnv(full).config.secureCookies, true);
  assert.match(configFromEnv({ ...full, VOLTCAD_PRIVACY_URL: 'javascript:alert(1)' }).errors[0], /https/);
  assert.deepEqual(configFromEnv({ VOLTCAD_DEV: '1' }).errors, []);
  assert.equal(configFromEnv({ VOLTCAD_DEV: '1', VOLTCAD_HOST: '0.0.0.0' }).host, '127.0.0.1');
  assert.match(configFromEnv({ VOLTCAD_DEV: '1', VOLTCAD_ISSUER: 'https://hesap.test' }).errors[0], /loopback/);
  const lines = [];
  const m = createOutboxMailer({ log: (x) => lines.push(x), max: 3 });
  for (let i = 0; i < 5; i++) await m.send({ kind: 'verify', to: 'a@b.co', subject: 'k', text: 'http://127.0.0.1/verify?token=' + i });
  assert.deepEqual(m.outbox.map((x) => x.text.at(-1)), ['2', '3', '4']);
  assert.match(lines[4], /verify\?token=4/);
  assert.ok(createApp({ issuer: 'http://127.0.0.1:1', keyset: createKeyset([generateKeySpec('k')]) }).handler);
});
