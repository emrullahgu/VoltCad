// Savunma amaçlı güvenlik ve dayanıklılık: kaybolan yenileme yanıtı, yarışlar, kilit, e-posta hatası, günlükte gizli değer,
// kimlik nesnesi (IDOR) taraması, yol ve başlık enjeksiyonu, disk hatası, tek komutla yerel ortam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer, req, registerAndVerify, loginDesktop, lastMail, clock, deviceHash } from './_helpers.js';
import { createStore } from '../src/store.js';
import { cleanLine } from '../src/util.js';
import { totp } from '../src/totp.js';

const wide = { capacity: 10000, perMs: 1 };
const RULES = { login_account: wide, login_ip: wide, register_ip: wide, email_send: wide, mfa: wide, token: wide, entitlement: wide, global: wide };
const withServer = (o, fn) => async () => { const s = await startServer({ ...o, config: { rateRules: RULES, ...(o.config || {}) } }); try { await fn(s); } finally { await s.close(); } };
const refresh = (s, t) => req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t, client_id: 'voltcad-desktop' } });
const user = (s, email) => s.ctx.store.userByEmail(email);

test('yenileme yanıtı ağda kaybolursa kullanıcı oturumdan atılmaz; ulaşmayan çift sonradan kullanılırsa aile kapanır', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'ag@ornek.com');
  const t = await loginDesktop(s, 'ag@ornek.com', pw);
  const lost = (await refresh(s, t.refresh_token)).json; // istemciye ulaşmadı
  s.now.advance(30_000);
  const again = await refresh(s, t.refresh_token);
  assert.equal(again.status, 200);
  assert.equal((await req(s.base, 'GET', '/v1/me', { token: lost.access_token })).status, 401, 'ulaşmayan erişim belirteci düşer');
  assert.equal((await req(s.base, 'GET', '/v1/me', { token: again.json.access_token })).status, 200);
  assert.equal((await refresh(s, lost.refresh_token)).status, 400);
  assert.equal((await req(s.base, 'GET', '/v1/me', { token: again.json.access_token })).status, 401, 'iki kopya kullanıldı: aile kapanır');
}));

test('yenileme hoşgörüsü süreli ve yeni belirteç kullanılınca biter', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'ag2@ornek.com');
  let t = await loginDesktop(s, 'ag2@ornek.com', pw);
  await refresh(s, t.refresh_token);
  s.now.advance(2 * 60_000 + 1);
  assert.equal((await refresh(s, t.refresh_token)).status, 400, 'süre doldu');
  t = await loginDesktop(s, 'ag2@ornek.com', pw);
  const n = (await refresh(s, t.refresh_token)).json;
  await req(s.base, 'GET', '/v1/me', { token: n.access_token });
  assert.equal((await refresh(s, t.refresh_token)).status, 400, 'yanıt ulaşmıştı: yeniden kullanım');
}));

test('yenileme hoşgörüsü bir kezdir: aynı eski belirteç üçüncü kez gelirse aile kapanır', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'ag3@ornek.com');
  const t = await loginDesktop(s, 'ag3@ornek.com', pw);
  await refresh(s, t.refresh_token);
  s.now.advance(10_000);
  const second = await refresh(s, t.refresh_token);
  assert.equal(second.status, 200);
  s.now.advance(10_000);
  assert.equal((await refresh(s, t.refresh_token)).status, 400);
  assert.equal((await req(s.base, 'GET', '/v1/me', { token: second.json.access_token })).status, 401);
}));

test('parola sıfırlama sürerken eski parolayla giriş geçmez; kilit yeni parolayla açılır; sahibine bildirilir', withServer({}, async (s) => {
  const email = 'yaris@ornek.com', pw = await registerAndVerify(s, email);
  const { hasher } = s.ctx, verify = hasher.verify;
  let entered, release;
  const inVerify = new Promise((r) => { entered = r; }), gate = new Promise((r) => { release = r; });
  hasher.verify = async (...a) => { const ok = await verify(...a); entered(); await gate; return ok; };
  const login = loginDesktop(s, email, pw);
  await inVerify;
  hasher.verify = verify;
  await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email } });
  assert.equal((await req(s.base, 'POST', '/v1/accounts/password/reset', { body: { token: lastMail(s.mailer, 'reset', email).token, password: 'yepyeni-uzun-parola-7' } })).status, 200);
  release();
  assert.ok((await login).failed, 'eski parola doğrulaması sıfırlamadan sonra oturum açamaz');
  assert.match(lastMail(s.mailer, 'password_changed', email).text, /siz yapmadıysanız/);

  for (let i = 0; i < 10; i++) await loginDesktop(s, email, 'yanlis-parola-xx');
  assert.equal(s.ctx.lockout.locked(email), true);
  await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email } });
  await req(s.base, 'POST', '/v1/accounts/password/reset', { body: { token: lastMail(s.mailer, 'reset', email).token, password: 'yepyeni-uzun-parola-8' } });
  assert.ok((await loginDesktop(s, email, 'yepyeni-uzun-parola-8')).access_token);
}));

test('ele geçmiş erişim belirteciyle parola denemesi hesabı kilitler', withServer({}, async (s) => {
  const email = 'deneme@ornek.com', pw = await registerAndVerify(s, email);
  const { access_token: token } = await loginDesktop(s, email, pw);
  const del = (password) => req(s.base, 'POST', '/v1/account/delete', { token, body: { confirm: 'DELETE', password } });
  for (let i = 0; i < 10; i++) assert.equal((await del('yanlis-parola-xx')).status, 403);
  assert.equal((await del(pw)).status, 423);
  assert.ok(user(s, email));
}));

test('davet e-postası gidemezse koltuk dolu görünmez ve yeniden denenebilir; adlardaki satır sonu temizlenir', withServer({}, async (s) => {
  const pw = await registerAndVerify(s, 'patron@ornek.com');
  const { access_token: token } = await loginDesktop(s, 'patron@ornek.com', pw);
  const tm = (await req(s.base, 'POST', '/v1/teams', { token, body: { name: 'Pano\r\nBcc: kurban@ornek.com\u202e' } })).json;
  assert.equal(tm.name, 'Pano Bcc: kurban@ornek.com');
  s.app.ctx.teams.applyTeamSubscription({ teamId: tm.id, seats: 3, until: s.now() + 1e9 });
  const { send } = s.mailer;
  s.mailer.send = async () => { throw new Error('gönderici kapalı'); };
  const invite = () => req(s.base, 'POST', `/v1/teams/${tm.id}/invites`, { token, body: { email: 'uye@ornek.com' } });
  const bad = await invite();
  assert.deepEqual([bad.status, bad.json.error], [503, 'mail_failed']);
  s.mailer.send = send;
  assert.equal((await req(s.base, 'GET', `/v1/teams/${tm.id}`, { token })).json.seats_used, 1);
  assert.equal((await invite()).status, 201);
  assert.ok(!/[\r\n]/.test(lastMail(s.mailer, 'invite').subject));
  assert.equal(cleanLine('  a\tb\u2028c  ', 4), 'a b');
}));

test('IDOR taraması: başka kullanıcının cihaz, ekip, davet kimliğiyle hiçbir uç veri vermez ya da değiştirmez', withServer({}, async (s) => {
  const mk = async (email, dev) => {
    const { access_token: token } = await loginDesktop(s, email, await registerAndVerify(s, email));
    await req(s.base, 'POST', '/v1/trial/start', { token, body: {} });
    await req(s.base, 'POST', '/v1/entitlements/activate', { token, body: { device: deviceHash(dev), device_name: 'Bilgisayar' } });
    return token;
  };
  const a = await mk('a@ornek.com', 'a'), b = await mk('b@ornek.com', 'b');
  const team = (await req(s.base, 'POST', '/v1/teams', { token: a, body: { name: 'A ekibi' } })).json;
  s.app.ctx.teams.applyTeamSubscription({ teamId: team.id, seats: 3, until: s.now() + 1e9 });
  const inv = (await req(s.base, 'POST', `/v1/teams/${team.id}/invites`, { token: a, body: { email: 'c@ornek.com' } })).json;
  const dev = (await req(s.base, 'GET', '/v1/devices', { token: a })).json.devices[0].id;
  const uid = user(s, 'a@ornek.com').id;
  const before = JSON.stringify([s.ctx.store.all('devices'), s.ctx.store.all('teams'), s.ctx.store.all('invites')]);
  for (const [m, p, body] of [
    ['DELETE', `/v1/devices/${dev}`], ['GET', `/v1/teams/${team.id}`], ['POST', `/v1/teams/${team.id}/invites`, { email: 'x@ornek.com' }],
    ['DELETE', `/v1/teams/${team.id}/invites/${inv.id}`], ['DELETE', `/v1/teams/${team.id}/members/${uid}`], ['PATCH', `/v1/teams/${team.id}/members/${uid}`, { role: 'owner' }],
    ['POST', '/v1/admin/subscriptions', { email: 'b@ornek.com', plan: 'pro', until: 9e12 }], ['GET', '/v1/admin/audit/verify'],
  ]) {
    for (const token of [b, null]) {
      const r = await req(s.base, m, p, { token, ...(body ? { body } : {}) });
      assert.ok([401, 403, 404].includes(r.status), `${m} ${p} → ${r.status}`);
      assert.ok(!r.text.includes('a@ornek.com') && !r.text.includes('c@ornek.com'));
    }
  }
  assert.equal(JSON.stringify([s.ctx.store.all('devices'), s.ctx.store.all('teams'), s.ctx.store.all('invites')]), before);
}));

test('yol, prototip ve HTML enjeksiyonu: 4xx ya da kaçışlı çıktı; sunucu düşmez', withServer({}, async (s) => {
  for (const p of ['/legal/..%2f..%2fpackage.json', '/legal/%2e%2e%2f%2e%2e%2fsrc%2fmain.js', '/legal/__proto__.html', '/legal/constructor', '/v1/teams/__proto__', '/%E0%A4%A', '/legal/%00']) {
    const r = await req(s.base, 'GET', p);
    assert.ok(r.status >= 400 && r.status < 500, `${p} → ${r.status}`);
  }
  const x = '"><script>alert(1)</script>';
  for (const p of [`/verify?token=${encodeURIComponent(x)}`, `/reset?token=${encodeURIComponent(x)}`]) assert.ok(!(await req(s.base, 'GET', p)).text.includes('<script>'));
  assert.ok(!(await req(s.base, 'POST', '/signup', { form: { email: x, password: 'x' } })).text.includes('<script>'));
  const r = await req(s.base, 'POST', '/v1/accounts', { body: { email: { $ne: null }, password: ['x'], __proto__: { admin: true } } });
  assert.equal(r.status, 400);
  assert.equal((await req(s.base, 'GET', '/healthz')).json.ok, true);
}));

test('günlükte ve denetimde gizli değer yok (kayıt, giriş, yenileme, sıfırlama, hata)', async () => {
  const lines = [];
  const s = await startServer({ config: { rateRules: RULES }, deps: { log: (...a) => lines.push(a.map(String).join(' ')) } });
  try {
    const email = 'gizli@ornek.com', pw = await registerAndVerify(s, email);
    const t = await loginDesktop(s, email, pw);
    const n = (await refresh(s, t.refresh_token)).json;
    await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email } });
    const reset = lastMail(s.mailer, 'reset', email).token;
    const { send } = s.mailer;
    s.mailer.send = async () => { throw new Error('SMTP reddetti'); };
    await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email } });
    s.mailer.send = send;
    s.ctx.entitlements.revocations = () => { throw new Error('beklenmeyen hata'); };
    assert.equal((await req(s.base, 'GET', '/v1/revocations', { token: n.access_token })).status, 500);
    const all = lines.join('\n') + JSON.stringify(s.ctx.audit.list());
    assert.match(all, /SMTP reddetti/);
    for (const v of [pw, t.access_token, t.refresh_token, n.access_token, n.refresh_token, reset, t.code, t.verifier, 'admin-test-token']) assert.ok(!all.includes(v), v);
    assert.ok(!lines.join('\n').includes(email), 'günlükte e-posta adresi yok');
  } finally { await s.close(); }
});

test('disk yazılamazsa sunucu düşmez, sonra yazar; kapanışta bekleyen değişiklik kaybolmaz', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-disk-')), file = path.join(dir, 'alt', 'hesap.json'), logs = [];
  try {
    fs.writeFileSync(path.join(dir, 'alt'), 'dizin değil'); // yazım ENOTDIR/EEXIST ile başarısız
    const st = createStore({ file: null, now: clock() });
    assert.equal(st.pendingWrite(), false);
    const a = createStore({ file, now: clock(), log: (...x) => logs.push(x.join(' ')) });
    a.put('users', 'u1', { id: 'u1' });
    a.persist({ list: () => [{ seq: 1 }] });
    await new Promise((r) => { const t = setInterval(() => { if (logs.length) { clearInterval(t); r(); } }, 10); });
    assert.equal(a.pendingWrite(), true);
    fs.rmSync(path.join(dir, 'alt'));
    a.flush(); // düzgün kapanış
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual([Object.keys(j.users), j.audit], [['u1'], [{ seq: 1 }]], 'denetim kaydı da son hâliyle yazılır');
    assert.equal(a.pendingWrite(), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const freePort = () => new Promise((r) => { const x = net.createServer().listen(0, '127.0.0.1', () => { const { port } = x.address(); x.close(() => r(port)); }); });
test('tek komutla yerel ortam: açılır, kayıt düzgün kapanışta kalır, yeniden açılınca anahtar aynıdır', { timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-dev-'));
  const env = { ...process.env, VOLTCAD_DEV_DATA: dir, VOLTCAD_PORT: String(await freePort()), STORAGE_PORT: String(await freePort()) };
  const base = `http://127.0.0.1:${env.VOLTCAD_PORT}`;
  const start = () => new Promise((resolve, reject) => {
    const c = fork(fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = '';
    for (const st of [c.stdout, c.stderr]) st.on('data', (b) => { out += b; });
    c.once('message', () => resolve({ stop: () => new Promise((r) => { c.once('exit', r); c.send('shutdown'); }), out: () => out }));
    c.once('exit', (code) => reject(new Error(`dev.mjs kapandı (${code}): ${out}`)));
  });
  try {
    let d = await start();
    const jwks = (await req(base, 'GET', '/.well-known/jwks.json')).text;
    assert.equal((await fetch(`http://127.0.0.1:${env.STORAGE_PORT}/v1/health`)).status, 200);
    assert.equal((await req(base, 'GET', '/account/subscription')).status, 200, 'ödeme birimi bağlı');
    const { signupLegal } = await import('./_helpers.js');
    assert.equal((await req(base, 'POST', '/v1/accounts', { body: { email: 'yerel@ornek.com', password: 'yerel-uzun-parola-1', legal: signupLegal() } })).status, 202);
    assert.equal(await d.stop(), 0); // 50 ms'lik yazım zamanlayıcısı beklenmeden
    assert.match(d.out(), /doğrulama[\s\S]*\/verify\?token=/i);
    assert.match(fs.readFileSync(path.join(dir, 'hesap.json'), 'utf8'), /yerel@ornek\.com/);
    d = await start();
    assert.equal((await req(base, 'GET', '/.well-known/jwks.json')).text, jwks);
    assert.equal(await d.stop(), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('iki adımlı doğrulama açılınca hesap sahibine bildirilir; iletide sır ve kurtarma kodu yok', withServer({}, async (s) => {
  const email = 'mfa-bildirim@ornek.com', { access_token: token } = await loginDesktop(s, email, await registerAndVerify(s, email));
  const { secret } = (await req(s.base, 'POST', '/v1/mfa/totp/enroll', { token, body: {} })).json;
  assert.equal((await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token, body: { code: '000' } })).status, 400);
  assert.equal(lastMail(s.mailer, 'mfa_enabled', email), undefined, 'yanlış kodda bildirim yok');
  const r = await req(s.base, 'POST', '/v1/mfa/totp/confirm', { token, body: { code: totp(secret, s.now()) } });
  assert.equal(r.status, 200, r.text);
  const m = lastMail(s.mailer, 'mfa_enabled', email);
  assert.match(m.text, /siz yapmadıysanız/);
  for (const v of [secret, ...r.json.recovery_codes]) assert.ok(!JSON.stringify(m).includes(v));
}));

test('kapanış: süreç kendiliğinden boşalarak biter, açık tutamaç kalırsa süre dolunca zorla', async () => {
  const run = (keep) => new Promise((resolve) => {
    const src = `import { exitProcess } from ${JSON.stringify(new URL('../src/shutdown.js', import.meta.url).href)};
      ${keep ? 'setInterval(() => {}, 1000);' : ''} process.on('message', () => {}); exitProcess(3, { waitMs: ${keep ? 50 : 60000} });`;
    const c = spawn(process.execPath, ['--input-type=module', '-e', src], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    c.once('exit', resolve);
  });
  assert.deepEqual(await Promise.all([run(false), run(true)]), [3, 3]);
});
