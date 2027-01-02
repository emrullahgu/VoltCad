// Linux'ta eski sürümün sabit anahtarla ('v10') yazdığı, yani korumasız kayıt: okunur, kullanıcıya söylenir, anahtarlık açılınca
// yeniden şifrelenir; açılmazsa eski kayıt durur (anahtar sessizce kaybolmaz). electron/ipc/secrets.cjs, license.cjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const secrets = require('../electron/ipc/secrets.cjs');
const lic = require('../electron/ipc/license.cjs');

const enc = (tag, x) => Buffer.from(tag + Buffer.from(x, 'utf8').toString('hex'));
function fakeStore(tag, backend = 'gnome_libsecret') {
  const s = {
    tag, sealed: 0,
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (x) => { s.sealed++; return enc(s.tag, x); },
    decryptStringAsync: async (b) => ({ result: Buffer.from(Buffer.from(b).toString('latin1').slice(3), 'hex').toString('utf8'), shouldReEncrypt: false }),
    getSelectedStorageBackend: () => backend,
  };
  return s;
}
const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-k2-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const IDS = ['anthropic', 'openai'];
function eskiKasa(tag = 'v10') {
  const dir = tmp(), entries = {};
  for (const provider of IDS) {
    const b = { origin: `https://api.${provider}.com`, auth: 'bearer' };
    entries[provider] = { ...b, at: 1, blob: enc(tag, JSON.stringify({ v: 1, provider, key: 'sk-' + provider, ...b })).toString('base64') };
  }
  fs.writeFileSync(path.join(dir, secrets.FILE_NAME), JSON.stringify({ v: 1, entries }));
  return dir;
}
const vault = (ss, dir, platform = 'linux') => secrets.createVault({ safeStorage: ss, file: path.join(dir, secrets.FILE_NAME), platform });
const tags = (dir) => Object.values(JSON.parse(fs.readFileSync(path.join(dir, secrets.FILE_NAME), 'utf8')).entries).map((e) => Buffer.from(e.blob, 'base64').toString('latin1').slice(0, 3));

test('anahtarlık açılıyorsa korumasız kayıtlar açılışta yeniden şifrelenir ve söylenir', async () => {
  const dir = eskiKasa(), ss = fakeStore('v11'), v = vault(ss, dir), [a, b] = await Promise.all([v.status(), v.status()]);
  assert.deepEqual([a.persistent, a.weak, a.fixed, b.fixed], [true, undefined, 2, 2]);
  assert.deepEqual(tags(dir), ['v11', 'v11']);
  assert.equal(ss.sealed, 2);
  for (const id of IDS) assert.equal((await vault(fakeStore('v11'), dir).resolve(id)).key, 'sk-' + id);
  assert.equal((await vault(fakeStore('v11'), dir).status()).fixed, undefined, 'sonraki açılışta yeniden söylenmez');
});

test('anahtarlık açılmıyorsa eski kayıt silinmez, durum korumasız olduğunu söyler', async () => {
  for (const ss of [fakeStore('v10'), fakeStore('v10', 'basic_text')]) {
    const dir = eskiKasa(), v = vault(ss, dir), st = await v.status();
    assert.deepEqual([st.persistent, st.weak, st.stored], [false, 2, 2]);
    assert.deepEqual(tags(dir), ['v10', 'v10']);
    for (const id of IDS) assert.equal((await v.resolve(id)).key, 'sk-' + id);
    assert.ok(ss.sealed <= 2, 'parola penceresi her anahtarda yeniden açılmaz');
    // sonradan anahtarlık açılır ve kullanıcı bir anahtar saklarsa öbürü de düzelir
    if (ss.getSelectedStorageBackend() === 'basic_text') continue;
    ss.tag = 'v11';
    await v.store({ provider: 'anthropic', key: 'sk-yeni', origin: 'https://api.anthropic.com', auth: 'bearer' });
    assert.deepEqual(tags(dir), ['v11', 'v11']);
    assert.equal((await v.status()).weak, undefined);
  }
});

test('yeniden şifrelenirken değiştirilen ya da silinen kayıt ezilmez', async () => {
  const dir = eskiKasa(), ss = fakeStore('v11'), v = vault(ss, dir), sifrele = ss.encryptStringAsync;
  ss.encryptStringAsync = async (x) => { v.remove('anthropic'); return sifrele(x); };
  await v.status();
  assert.deepEqual(v.list().map((x) => x.provider), ['openai']);
});

test("Windows ve macOS'ta 'v10' olağandır", async () => {
  const dir = eskiKasa(), ss = fakeStore('v10'), st = await vault(ss, dir, 'win32').status();
  assert.deepEqual([st.persistent, st.weak, ss.sealed], [true, undefined, 0]);
});

test('lisans önbelleği: aynı kural', async () => {
  const yaz = () => { const d = tmp(); fs.writeFileSync(path.join(d, lic.CACHE_FILE), JSON.stringify({ v: 1, at: 1, blob: enc('v10', '{"t":1}').toString('base64') })); return d; };
  const tag = (d) => Buffer.from(JSON.parse(fs.readFileSync(path.join(d, lic.CACHE_FILE), 'utf8')).blob, 'base64').toString('latin1').slice(0, 3);
  const d1 = yaz(), d2 = yaz(), d3 = yaz();
  assert.deepEqual(await lic.createLicenseVault({ safeStorage: fakeStore('v11'), dir: d1, platform: 'linux' }).load(), { data: '{"t":1}' });
  assert.equal(tag(d1), 'v11');
  assert.deepEqual(await lic.createLicenseVault({ safeStorage: fakeStore('v10'), dir: d2, platform: 'linux' }).load(), { data: '{"t":1}', weak: true });
  assert.equal(tag(d2), 'v10');
  assert.deepEqual(await lic.createLicenseVault({ safeStorage: fakeStore('v10'), dir: d3, platform: 'darwin' }).load(), { data: '{"t":1}' });
});
