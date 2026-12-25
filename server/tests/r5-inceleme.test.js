// İnceleme turunda bulunan kusurların sınamaları: sık istekte diske yazma, MFA kapanmışken yarım giriş, e-posta değişikliği.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, req, registerAndVerify, loginDesktop, lastMail, signupLegal, deviceHash } from './_helpers.js';
import { startWorld, acceptAll, BUYER } from './_world.js';
import { createStore } from '../src/store.js';
import { totp } from '../src/totp.js';
import { purchase } from '../../src/license/purchase.js';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const withServer = async (fn) => { const s = await startServer(); try { await fn(s); } finally { await s.close(); } };
const form = (s, p, f) => req(s.base, 'POST', p, { form: f, headers: { origin: s.base } });

test('sürekli istek altında da diske yazılır (bekleyen yazım ertelenmez)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-r5i-')), file = path.join(dir, 'h.json');
  try {
    const st = createStore({ file });
    for (let i = 0; i < 40 && !fs.existsSync(file); i++) { st.put('users', `u${i}`, { id: `u${i}` }); st.persist({ list: () => [] }); await wait(10); }
    assert.ok(fs.existsSync(file), '400 ms boyunca 10 ms arayla değişiklik: dosya yazılmış olmalı');
    st.put('users', 'son', { id: 'son' }); st.persist();
    for (let i = 0; i < 100 && st.pendingWrite(); i++) await wait(10);
    assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).users.son, 'yazımdan sonraki değişiklik de yazılır');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

async function enableMfa(s, access) {
  const en = await req(s.base, 'POST', '/v1/mfa/totp/enroll', { token: access });
  const r = await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token: access, body: { code: totp(en.json.secret, s.now()) } });
  assert.equal(r.status, 200, r.text);
  return { secret: en.json.secret, codes: r.json.recovery_codes };
}

test('kod beklenirken iki adımlı doğrulama kapatılırsa giriş 500 vermez, baştan istenir', () => withServer(async (s) => {
  const email = 'mfa@ornek.com', pw = await registerAndVerify(s, email), t = await loginDesktop(s, email, pw);
  const { codes } = await enableMfa(s, t.access_token);
  const half = await loginDesktop(s, email, pw);
  assert.ok(half.mfaPage);
  assert.equal((await form(s, '/account/mfa', { email, password: pw, otp: codes[0], action: 'disable' })).status, 200);
  const r = await req(s.base, 'POST', '/oauth/login', { form: { req: half.reqId, csrf: half.csrf, otp: '123456' } });
  assert.equal(r.status, 400);
  assert.match(r.text, /yeniden giriş yapın/);
  assert.equal((await req(s.base, 'POST', '/oauth/login', { form: { req: half.reqId, csrf: half.csrf, email, password: pw } })).status, 302, 'aynı sayfadan parolayla giriş');
}));

test('silinemeyen hesapta kurtarma kodu harcanmaz', () => withServer(async (s) => {
  const email = 'sahip@ornek.com', pw = await registerAndVerify(s, email), t = await loginDesktop(s, email, pw);
  const { codes } = await enableMfa(s, t.access_token);
  const u = s.ctx.store.userByEmail(email);
  s.ctx.store.put('teams', 't_1', { id: 't_1', name: 'Ekip', owner: u.id, members: { [u.id]: 'owner', u_baska: 'member' }, seats: 3, until: s.now() + 1e9 });
  const r = await form(s, '/account/delete', { email, password: pw, otp: codes[0], confirm: 'DELETE' });
  assert.equal(r.status, 400);
  assert.match(r.text, /sahipliği devredin/);
  assert.equal(u.mfa.recovery.length, codes.length);
}));

const ask = (s, email, password, new_email, otp = '') => form(s, '/account/email', { email, password, otp, new_email });
const confirm = (s, token, password) => form(s, '/account/email/confirm', { token, password });

test('e-posta değişikliği: yeni adres ve parola kanıtlanınca geçer, oturumlar kapanır, deneme yinelenemez', () => withServer(async (s) => {
  const pw = await registerAndVerify(s, 'eski@ornek.com'), t = await loginDesktop(s, 'eski@ornek.com', pw), id = s.ctx.store.userByEmail('eski@ornek.com').id;
  assert.equal((await req(s.base, 'POST', '/v1/trial/start', { token: t.access_token, body: { device: deviceHash('a') } })).status, 200);
  assert.equal((await ask(s, 'eski@ornek.com', 'yanlis-parola-123', 'yeni@ornek.com')).status, 400);
  assert.equal((await ask(s, 'eski@ornek.com', pw, 'bozuk')).status, 400);
  assert.equal((await ask(s, 'eski@ornek.com', pw, 'ESKI@ornek.com')).status, 400, 'aynı adres');
  assert.equal(lastMail(s.mailer, 'email_change'), undefined);
  assert.equal((await ask(s, 'eski@ornek.com', pw, 'yeni@ornek.com')).status, 200);
  await wait(5);
  const { token } = lastMail(s.mailer, 'email_change', 'yeni@ornek.com');
  assert.ok(lastMail(s.mailer, 'email_change_requested', 'eski@ornek.com'), 'eski adres uyarılır');
  assert.ok(s.ctx.store.userByEmail('eski@ornek.com'), 'onaya kadar değişmez');
  const page = await req(s.base, 'GET', `/account/email/confirm?token=${token}`);
  assert.equal(page.status, 200);
  assert.ok(s.ctx.store.userByEmail('eski@ornek.com'), 'GET değiştirmez');
  assert.equal((await confirm(s, token, 'baskasinin-parolasi')).status, 400, 'bağlantı tek başına yetmez');
  await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email: 'eski@ornek.com' } });
  assert.equal((await confirm(s, token, pw)).status, 200);
  assert.equal(s.ctx.store.userByEmail('yeni@ornek.com').id, id);
  assert.equal(s.ctx.store.filter('emailTokens', (x) => x.user === id).length, 0, 'eski adresteki sıfırlama bağlantısı da düşer');
  assert.equal((await req(s.base, 'GET', '/v1/me', { token: t.access_token })).status, 401);
  assert.equal((await confirm(s, token, pw)).status, 400, 'bağlantı bir kez kullanılır');
  assert.ok((await loginDesktop(s, 'yeni@ornek.com', pw)).access_token);
  assert.ok((await loginDesktop(s, 'eski@ornek.com', pw)).failed);
  s.now.advance(3600_000); // hız sınırları
  const pw2 = await registerAndVerify(s, 'eski@ornek.com'), t2 = await loginDesktop(s, 'eski@ornek.com', pw2);
  assert.equal((await req(s.base, 'POST', '/v1/trial/start', { token: t2.access_token, body: { device: deviceHash('b') } })).status, 409, 'eski adresle ikinci deneme yok');
  assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('@ornek.com'), 'denetim kaydında adres yok');
  assert.equal(s.ctx.audit.verify().ok, true);
}));

test('e-posta değişikliği: dolu adres sızdırılmaz ve alınamaz; doğrulanmamış kayıt adresi tutmaz', () => withServer(async (s) => {
  const pw = await registerAndVerify(s, 'a@ornek.com'); await registerAndVerify(s, 'dolu@ornek.com');
  const free = await ask(s, 'a@ornek.com', pw, 'bos@ornek.com'), taken = await ask(s, 'a@ornek.com', pw, 'dolu@ornek.com');
  await wait(5);
  assert.deepEqual([taken.status, taken.text], [free.status, free.text]);
  assert.equal(lastMail(s.mailer, 'email_change', 'dolu@ornek.com'), undefined);
  assert.equal((await confirm(s, lastMail(s.mailer, 'email_change', 'bos@ornek.com').token, pw)).status, 400, 'yalnız son istek geçerli');
  // istek ile onay arasında adresle hesap açılmış
  await ask(s, 'a@ornek.com', pw, 'yaris@ornek.com'); await wait(5);
  const race = lastMail(s.mailer, 'email_change', 'yaris@ornek.com').token;
  await registerAndVerify(s, 'yaris@ornek.com');
  assert.equal((await confirm(s, race, pw)).status, 400);
  assert.equal(s.ctx.store.filter('users', (u) => u.email === 'yaris@ornek.com').length, 1);
  // kimsenin doğrulamadığı kayıt
  await req(s.base, 'POST', '/v1/accounts', { body: { email: 'kapan@ornek.com', password: 'saldirgan-parola-42', legal: signupLegal() } });
  await ask(s, 'a@ornek.com', pw, 'kapan@ornek.com'); await wait(5);
  assert.equal((await confirm(s, lastMail(s.mailer, 'email_change', 'kapan@ornek.com').token, pw)).status, 200);
  assert.equal(s.ctx.store.filter('users', (u) => u.email === 'kapan@ornek.com').length, 1);
}));

test('iyzico: ödendi ama tarayıcı geri dönmedi → saatlik iş aboneliği bağlar ve yetki açılır', async () => {
  const w = await startWorld();
  try {
    const c = await w.client('donmeyen@ornek.com');
    const r = await purchase({ api: c.api, choice: { plan: 'standard', interval: 'monthly', currency: 'TRY' }, buyer: BUYER, requireAcceptance: async (ctx, o) => acceptAll(ctx, { ...o, lang: 'tr', now: w.now }) });
    assert.ok(r.checkout.token);
    assert.equal((await w.billing.service.runDueJobs()).checkoutsRecovered, 0, 'kullanıcı hâlâ formda olabilir');
    w.now.advance(10 * 60_000);
    w.providers.state.down = true;
    assert.equal((await w.billing.service.runDueJobs()).checkoutsRecovered, 0);
    w.providers.state.down = false;
    assert.equal((await w.billing.service.runDueJobs()).checkoutsRecovered, 1);
    assert.equal((await w.store.findSubscriptionsByUser(c.userId))[0].status, 'active');
    assert.equal(w.s.ctx.store.get('users', c.userId).subscription.plan, 'standard');
    const n = w.providers.calls.length;
    assert.equal((await w.billing.service.runDueJobs()).checkoutsRecovered, 0);
    assert.equal(w.providers.calls.length, n, 'sonuçlanan form yeniden sorulmaz');
  } finally { await w.close(); }
});

test('ekipsiz abonelik uyarısı saatlik eşitlemede yinelenmez', async () => {
  const w = await startWorld();
  try {
    const c = await w.client('ekipsiz@ornek.com');
    const at = w.now();
    await w.store.saveSubscription({ id: 'sub_x', userId: c.userId, provider: 'paddle', providerSubscriptionId: 'p1', plan: 'team', interval: 'yearly', currency: 'USD', seats: 3, status: 'active', createdAt: at, periodStart: at, periodEnd: at + 1e10, history: [] });
    for (let i = 0; i < 3; i++) assert.equal(await w.bridge.reconcile(), 0);
    assert.equal(w.s.ctx.audit.list().filter((a) => a.type === 'billing.team_unassigned').length, 1);
  } finally { await w.close(); }
});

test('ekipten çıkarılan üyenin kimliği denetim ayrıntısında açık durmaz', () => withServer(async (s) => {
  const pw = await registerAndVerify(s, 'sahip2@ornek.com'), t = await loginDesktop(s, 'sahip2@ornek.com', pw);
  await registerAndVerify(s, 'uye@ornek.com');
  const own = s.ctx.store.userByEmail('sahip2@ornek.com').id, mem = s.ctx.store.userByEmail('uye@ornek.com').id;
  s.ctx.store.put('teams', 't_2', { id: 't_2', name: 'Ekip', owner: own, members: { [own]: 'owner', [mem]: 'member' }, seats: 3, until: s.now() + 1e9 });
  const r = await req(s.base, 'DELETE', `/v1/teams/t_2/members/${mem}`, { token: t.access_token });
  assert.equal(r.status, 200, r.text);
  const rec = s.ctx.audit.list().find((a) => a.type === 'team.member_removed');
  assert.ok(rec.details.member && !JSON.stringify(rec).includes(mem));
}));
