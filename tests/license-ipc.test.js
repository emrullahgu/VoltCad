// Ü6 hesap-yetki ana süreç modülü (electron/ipc/license.cjs): şifreli önbellek, cihaz kimliği, RFC 8252 loopback giriş.
// Electron başlatılmaz; safeStorage ve shell sahtedir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const lic = require('../electron/ipc/license.cjs');
const { createHub } = require('../electron/ipc/_hub.cjs');

function fakeSafeStorage({ available = true, backend = 'gnome_libsecret' } = {}) {
  const key = 0x5a;
  return {
    isAsyncEncryptionAvailable: async () => available,
    getSelectedStorageBackend: () => backend,
    encryptStringAsync: async (s) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ key)),
    decryptStringAsync: async (b) => ({ result: Buffer.from(Buffer.from(b).map((x) => x ^ key)).toString('utf8'), shouldReEncrypt: false }),
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-lic-'));

test('şifreli önbellek: kaydet / yükle / sil; dosyada düz metin yok; Linux basic_text diske yazmaz', async () => {
  const dir = tmp();
  try {
    const v = lic.createLicenseVault({ safeStorage: fakeSafeStorage(), dir, platform: 'win32' });
    assert.deepEqual(await v.load(), { data: null });
    const data = JSON.stringify({ v: 1, token: 'eyJ.gizli.belirtec', session: { refresh: 'yenileme-gizli' } });
    assert.deepEqual(await v.save(data), { saved: true });
    const raw = fs.readFileSync(path.join(dir, lic.CACHE_FILE), 'utf8');
    assert.ok(!raw.includes('yenileme-gizli') && !raw.includes('eyJ.gizli'), 'diskte düz metin yok');
    assert.equal((await v.load()).data, data);
    assert.equal((await v.status()).hasCache, true);
    v.clear();
    assert.deepEqual(await v.load(), { data: null });
    await assert.rejects(v.save(''), /geçersiz/);
    const linux = lic.createLicenseVault({ safeStorage: fakeSafeStorage({ backend: 'basic_text' }), dir, platform: 'linux' });
    assert.equal((await linux.status()).reason, 'BASIC_TEXT');
    await assert.rejects(linux.save(data), (e) => e.code === 'NO_KEYRING');
    assert.equal(fs.existsSync(path.join(dir, lic.CACHE_FILE)), false);
    const none = lic.createLicenseVault({ safeStorage: fakeSafeStorage({ available: false }), dir, platform: 'darwin' });
    await assert.rejects(none.save(data), (e) => e.code === 'NO_KEYRING');
    // bozuk dosya
    fs.writeFileSync(path.join(dir, lic.CACHE_FILE), '{bozuk');
    assert.deepEqual(await v.load(), { data: null });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('cihaz kimliği: kalıcı, yalnız özet döner, ham kimlik oluşturucuya gitmez', () => {
  const dir = tmp();
  try {
    const v = lic.createLicenseVault({ safeStorage: fakeSafeStorage(), dir });
    const a = v.deviceId().device, b = v.deviceId().device;
    assert.equal(a, b);
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, lic.DEVICE_FILE), 'utf8')).id;
    assert.notEqual(raw, a);
    const other = lic.createLicenseVault({ safeStorage: fakeSafeStorage(), dir: tmp() });
    assert.notEqual(other.deviceId().device, a);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('RFC 8252 loopback: 127.0.0.1 dinleyici, yalnız hesap sunucusunun /oauth/authorize adresi açılır, geri dönüş yakalanır', async () => {
  const opened = [];
  const auth = lic.createLoopbackAuth({ openExternal: async (u) => { opened.push(u); } });
  await assert.rejects(auth.start({ issuer: 'http://evil.example' }), /geçersiz/);
  const f = await auth.start({ issuer: 'https://hesap.test' });
  assert.match(f.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  const good = new URL('https://hesap.test/oauth/authorize');
  for (const [k, v] of Object.entries({ redirect_uri: f.redirectUri, code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', client_id: 'voltcad-desktop' })) good.searchParams.set(k, v);
  const bad1 = new URL(good); bad1.host = 'evil.example';
  const bad2 = new URL(good); bad2.searchParams.set('redirect_uri', 'http://127.0.0.1:1/callback');
  const bad3 = new URL(good); bad3.pathname = '/logout';
  const bad4 = new URL(good); bad4.searchParams.set('code_challenge_method', 'plain');
  for (const b of [bad1, bad2, bad3, bad4]) await assert.rejects(auth.open({ id: f.id, url: b.toString() }), /eşleşmiyor/);
  assert.equal(opened.length, 0);
  await auth.open({ id: f.id, url: good.toString() });
  assert.equal(opened.length, 1);
  const waiting = auth.wait({ id: f.id });
  const port = new URL(f.redirectUri).port;
  const nf = await fetch(`http://127.0.0.1:${port}/baska`);
  assert.equal(nf.status, 404);
  const res = await fetch(`${f.redirectUri}?code=kod123&state=st&iss=${encodeURIComponent('https://hesap.test')}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await res.text(), /Giriş tamamlandı/);
  assert.deepEqual(await waiting, { code: 'kod123', state: 'st', iss: 'https://hesap.test', error: '', error_description: '' });
  await assert.rejects(fetch(f.redirectUri), 'dinleyici kapandı');
  assert.deepEqual(await auth.wait({ id: f.id }), { code: 'kod123', state: 'st', iss: 'https://hesap.test', error: '', error_description: '' });
  // vazgeç ve zaman aşımı
  const g = await auth.start({ issuer: 'http://127.0.0.1:8787' });
  const gw = auth.wait({ id: g.id });
  auth.cancel({ id: g.id });
  assert.equal((await gw).error, 'cancelled');
  const quick = lic.createLoopbackAuth({ openExternal: async () => {}, timeoutMs: 30 });
  const q = await quick.start({ issuer: 'https://hesap.test' });
  assert.equal((await quick.wait({ id: q.id })).error, 'timeout');
  assert.equal((await auth.wait({ id: 'f'.repeat(32) })).error, 'no_flow');
});

test('hub kaydı: ad alanı ve şemalar', async () => {
  const dir = tmp();
  try {
    lic._reset();
    const hub = createHub({ handle() {} }, { userData: () => dir, safeStorage: fakeSafeStorage(), shell: { openExternal: async () => {} }, platform: 'win32' }, { isTrustedSender: () => true, log() {} });
    hub.use(lic, 'license.cjs');
    assert.deepEqual(hub.methods('license').sort(), ['authCancel', 'authOpen', 'authStart', 'authWait', 'clear', 'deviceId', 'load', 'save', 'status'].sort());
    const saved = await hub.call({}, 'license', 'save', { data: '{"v":1}' });
    assert.equal(saved.ok, true, saved.error);
    const loaded = await hub.call({}, 'license', 'load', null);
    assert.equal(loaded.value.data, '{"v":1}');
    const big = await hub.call({}, 'license', 'save', { data: 'x'.repeat(40000) });
    assert.equal(big.ok, false, 'şema boyut sınırı');
    const badId = await hub.call({}, 'license', 'authWait', { id: '../x' });
    assert.equal(badId.ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('loopback: yabancı state girişi bozmaz, bozuk istek satırı süreci düşürmez', async () => {
  const net = await import('node:net');
  const auth = lic.createLoopbackAuth({ openExternal: async () => {} });
  const f = await auth.start({ issuer: 'https://hesap.test' });
  const u = new URL('https://hesap.test/oauth/authorize');
  for (const [k, v] of Object.entries({ redirect_uri: f.redirectUri, state: 'dogru', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' })) u.searchParams.set(k, v);
  await auth.open({ id: f.id, url: u.toString() });
  const port = Number(new URL(f.redirectUri).port);
  const raw = await new Promise((resolve, reject) => { const c = net.connect(port, '127.0.0.1', () => c.end('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')); let b = ''; c.on('data', (d) => { b += d; }); c.on('close', () => resolve(b)); c.on('error', reject); });
  assert.match(raw, /^HTTP\/1\.1 404/);
  assert.equal((await fetch(`${f.redirectUri}?error=access_denied&state=sahte`)).status, 400);
  assert.equal((await fetch(`${f.redirectUri}?code=k&state=dogru`)).status, 200);
  assert.equal((await auth.wait({ id: f.id })).code, 'k');
});
