// Tarayıcı sayfaları (kayıt, doğrulama, parola sıfırlama) ve kalıcı veri dosyası
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, req, lastMail, loginDesktop, signupLegal, signupBoxes } from './_helpers.js';
import { keysetFromEnv, generateKeySpec } from '../src/keys.js';

test('kayıt sayfası → doğrulama sayfası (GET değiştirmez, POST doğrular) → giriş; parola sıfırlama sayfası', async () => {
  const s = await startServer();
  try {
    let r = await req(s.base, 'GET', '/signup');
    assert.equal(r.status, 200);
    assert.match(r.text, /name="marketing_consent"/);
    r = await req(s.base, 'POST', '/signup', { form: { email: 'kemal@ornek.com', password: 'kisa' } });
    assert.equal(r.status, 400);
    assert.match(r.text, /en az 10 karakter/);
    r = await req(s.base, 'POST', '/signup', { form: { email: 'kemal@ornek.com', password: 'kemalin-uzun-parolasi', ...signupBoxes(), marketing_consent: '1' }, headers: { origin: 'https://evil.example' } });
    assert.equal(r.status, 403, 'başka kökenden form');
    r = await req(s.base, 'POST', '/signup', { form: { email: 'kemal@ornek.com', password: 'kemalin-uzun-parolasi', ...signupBoxes(), marketing_consent: '1' }, headers: { origin: s.base } });
    assert.equal(r.status, 200);
    const u = s.ctx.store.userByEmail('kemal@ornek.com');
    assert.equal(u.consents.marketing.granted, true);
    const tok = lastMail(s.mailer, 'verify', 'kemal@ornek.com').token;
    r = await req(s.base, 'GET', `/verify?token=${tok}`);
    assert.equal(r.status, 200);
    assert.equal(u.emailVerified, false, 'GET belirteci harcamaz');
    assert.match(r.text, new RegExp(`value="${tok}"`));
    r = await req(s.base, 'POST', '/verify', { form: { token: tok, password: 'kemalin-uzun-parolasi' } });
    assert.equal(r.status, 200);
    assert.equal(u.emailVerified, true);
    r = await req(s.base, 'POST', '/verify', { form: { token: tok, password: 'kemalin-uzun-parolasi' } });
    assert.equal(r.status, 400);
    assert.match(r.text, /geçersiz/);
    // giriş sayfasında kayıt ve parola bağlantıları
    const login = await loginDesktop(s, 'kemal@ornek.com', 'kemalin-uzun-parolasi');
    assert.ok(login.access_token);
    // sıfırlama
    r = await req(s.base, 'POST', '/forgot', { form: { email: 'kemal@ornek.com' } });
    assert.equal(r.status, 200);
    const rt = lastMail(s.mailer, 'reset', 'kemal@ornek.com').token;
    r = await req(s.base, 'GET', `/reset?token=${rt}`);
    assert.match(r.text, /name="password"/);
    r = await req(s.base, 'POST', '/reset', { form: { token: rt, password: 'kemalin-yeni-parolasi' } });
    assert.equal(r.status, 200);
    assert.ok((await loginDesktop(s, 'kemal@ornek.com', 'kemalin-yeni-parolasi')).access_token);
    r = await req(s.base, 'GET', '/invite?token=abc');
    assert.match(r.text, /EKIPKATIL/);
    // sayfalardaki kullanıcı girdisi kaçışlı
    r = await req(s.base, 'POST', '/signup', { form: { email: '"><script>x</script>@a.co', password: 'k' } });
    assert.ok(!r.text.includes('<script>x'));
  } finally { await s.close(); }
});

test('veri dosyası: kapanıp açılınca hesap ve denetim kaydı korunur; gizli değer düz metin yazılmaz', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-acc-'));
  const file = path.join(dir, 'data.json');
  const keys = [generateKeySpec('k-1')];
  try {
    const dataKey = Buffer.alloc(32, 7).toString('base64url');
    const s = await startServer({ keys, config: { dataFile: file, dataKey } });
    await req(s.base, 'POST', '/v1/accounts', { body: { email: 'kalici@ornek.com', password: 'kalici-uzun-parola', legal: signupLegal() } });
    s.ctx.store.flush(s.ctx.audit);
    await s.close();
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(!raw.includes('kalici-uzun-parola'));
    const s2 = await startServer({ keys, config: { dataFile: file, dataKey } });
    try {
      assert.ok(s2.ctx.store.userByEmail('kalici@ornek.com'));
      assert.ok(s2.ctx.audit.list().some((e) => e.type === 'account.register'));
      assert.equal(s2.ctx.audit.verify().ok, true);
    } finally { await s2.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ortam değişkeninden anahtar kümesi', () => {
  assert.equal(keysetFromEnv({}), null);
  assert.throws(() => keysetFromEnv({ VOLTCAD_ENT_KEYS: '{bozuk' }), /JSON/);
  const ks = keysetFromEnv({ VOLTCAD_ENT_KEYS: JSON.stringify([generateKeySpec('env-1')]) });
  assert.equal(ks.active.kid, 'env-1');
});
