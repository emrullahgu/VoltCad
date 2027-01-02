// Linux'ta sistem anahtarlığı açılışta açılmaz: kayıtlı anahtar / lisans yokken iki kasa da (electron/ipc/secrets.cjs, license.cjs)
// safeStorage'a hiç dokunmaz. Gerçek açılış kodu (src/ext/agent-settings.js, src/ext/license.js) gerçek IPC dağıtıcısıyla,
// sahte safeStorage ile çalıştırılır. Ayrıca: parola penceresinde vazgeçme, sabit anahtarlı ('v10') çıktı, paket ayarı.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createHub } = require('../electron/ipc/_hub.cjs');
const secrets = require('../electron/ipc/secrets.cjs');
const lic = require('../electron/ipc/license.cjs');
const agentIpc = require('../electron/ipc/agent.cjs');
const egressIpc = require('../electron/ipc/egress.cjs');

/** tag: Chromium öneki — 'v11' anahtarlık, 'v10' Linux'ta sabit anahtar. calls: kasayı AÇAN çağrılar. */
function fakeStore({ available = true, backend = 'gnome_libsecret', tag = 'v11', reject = false } = {}) {
  const s = {
    calls: [], available, tag, reject,
    isAsyncEncryptionAvailable: async () => { s.calls.push('avail'); return s.available; },
    encryptStringAsync: async (x) => { s.calls.push('enc'); if (s.reject) throw new Error('keyring'); return Buffer.from(s.tag + Buffer.from(x, 'utf8').toString('hex')); },
    decryptStringAsync: async (b) => { s.calls.push('dec'); if (!s.available) throw new Error('keyring'); return { result: Buffer.from(Buffer.from(b).toString('latin1').slice(3), 'hex').toString('utf8'), shouldReEncrypt: false }; },
    getSelectedStorageBackend: () => backend,
  };
  return s;
}
const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-lnx-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const KEY = { provider: 'anthropic', key: 'sk-gizli-anahtar-123', origin: 'https://api.anthropic.com', auth: 'x-api-key' };
const agentVault = (ss, dir, platform = 'linux') => secrets.createVault({ safeStorage: ss, file: path.join(dir, secrets.FILE_NAME), platform });
const licVault = (ss, dir, platform = 'linux') => lic.createLicenseVault({ safeStorage: ss, dir, platform });

test('açılış: kayıt yokken gerçek açılış kodu sistem kasasına hiç dokunmaz (iki kasa)', async () => {
  const ss = fakeStore(), dir = tmp(), ipc = [];
  for (const m of [egressIpc, agentIpc, secrets, lic]) m._reset();
  const hub = createHub({ handle() {} }, { safeStorage: ss, userData: () => dir, platform: 'linux', shell: {}, net: {} }, { isTrustedSender: () => true, send() {} });
  hub.use(egressIpc, 'egress.cjs'); hub.use(agentIpc, 'agent.cjs'); hub.use(secrets, 'secrets.cjs'); hub.use(lic, 'license.cjs');
  const store = new Map();
  const el = () => ({ style: {}, setAttribute() {}, append() {}, appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.location = { origin: 'app://local', pathname: '/', search: '', hash: '', href: 'app://local/' };
  globalThis.document = { getElementById: () => null, createElement: el, head: el(), addEventListener() {}, querySelector: () => null };
  globalThis.window = { addEventListener() {}, desktop: {
    async call(ns, m, p) { ipc.push(`${ns}.${m}`); const r = await hub.call({}, ns, m, p); if (r.ok) return r.value; throw { code: r.code, message: r.error }; },
    on: () => () => {},
  } };
  const { setHost } = await import('../src/ext-api.js');
  const toasts = [];
  setHost({ toast: (m) => toasts.push(m), app: {}, editor: { run() {} } });
  await import('../src/ext/agent-settings.js');
  await import('../src/ext/license.js');
  await new Promise((r) => setTimeout(r, 200));
  for (const c of ['secrets.status', 'secrets.list', 'license.deviceId', 'license.load']) assert.ok(ipc.includes(c), `${c} açılışta çağrılır (${ipc})`);
  const call = (ns, m, p = null) => window.desktop.call(ns, m, p);
  assert.equal((await call('license', 'status')).hasCache, false);
  assert.deepEqual(await call('agent', 'hasKey', { provider: 'anthropic' }), { set: false });
  await call('license', 'clear');
  await call('secrets', 'removeAll');
  assert.deepEqual(ss.calls, [], 'sistem kasası açılmadı');
  assert.deepEqual(toasts, []);
  // kullanıcı anahtar saklayınca açılır ve saklanır
  assert.equal((await call('secrets', 'store', KEY)).stored, true);
  assert.deepEqual(ss.calls, ['avail', 'enc']);
  for (const m of [egressIpc, agentIpc, secrets, lic]) m._reset();
});

test('kayıt yokken durum: anahtarlık varsa saklanabilir, basic_text / unknown yine reddedilir', async () => {
  for (const backend of ['gnome_libsecret', 'basic_text', 'unknown']) {
    const ss = fakeStore({ backend }), dir = tmp(), ok = backend === 'gnome_libsecret';
    const a = await agentVault(ss, dir).status(), l = await licVault(ss, dir).status();
    assert.deepEqual([a.persistent, a.reason, a.available, a.stored], [ok, ok ? '' : 'BASIC_TEXT', null, 0]);
    assert.deepEqual([l.persistent, l.reason, l.hasCache], [ok, ok ? '' : 'BASIC_TEXT', false]);
    assert.deepEqual(ss.calls, []);
  }
});

test('kayıt varken kasa açılır, anahtar ve lisans okunur', async () => {
  const dir = tmp(), w = fakeStore();
  await agentVault(w, dir).store(KEY);
  await licVault(w, dir).save('{"v":1}');
  const ss = fakeStore();
  assert.equal((await agentVault(ss, dir).status()).persistent, true);
  assert.ok(ss.calls.includes('avail'));
  assert.equal((await agentVault(ss, dir).resolve('anthropic')).key, KEY.key);
  assert.deepEqual(await licVault(ss, dir).load(), { data: '{"v":1}' });
});

test("parola penceresinde Vazgeç: hiçbir şey yazılmaz, NO_KEYRING döner, durum 'saklanamıyor' der", async () => {
  // Chromium vazgeçince şifreleme yok diyebilir, hata verebilir ya da sabit anahtara ('v10') düşebilir: üçü de saklanmadı sayılır
  for (const o of [{ available: false }, { reject: true }, { tag: 'v10' }]) {
    const ss = fakeStore(o), dir = tmp(), a = agentVault(ss, dir), l = licVault(ss, dir);
    await assert.rejects(a.store(KEY), (e) => e.code === 'NO_KEYRING' && /diske yazılmadı/.test(e.message));
    await assert.rejects(l.save('{"v":1}'), (e) => e.code === 'NO_KEYRING');
    assert.deepEqual(fs.readdirSync(dir), [], JSON.stringify(o));
    assert.equal((await a.status()).reason, 'NO_ENCRYPTION');
    assert.equal((await l.status()).reason, 'NO_ENCRYPTION');
    assert.equal(await a.resolve('anthropic'), null);
    const n = ss.calls.length;
    await assert.rejects(l.save('{"v":2}'), (e) => e.code === 'NO_KEYRING');
    assert.equal(ss.calls.length, n, 'lisans kaydı aynı oturumda pencereyi yeniden açtırmaz');
  }
});

test('ayar penceresi, vazgeçmeden sonra anahtarın saklanmadığını yazar', () => {
  const src = fs.readFileSync(new URL('../src/ext/agent-settings.js', import.meta.url), 'utf8');
  assert.match(src, /NO_KEYRING[^\n]*t\('Anahtar saklanmadı: sistemin parola kasası açılamadı\./);
});

test('Windows ve macOS: durum kasayı önceki gibi sorar, v10 öneki olağandır, şifreleme hatası aynen geçer', async () => {
  for (const platform of ['win32', 'darwin']) {
    const ss = fakeStore({ tag: 'v10' }), dir = tmp(), a = agentVault(ss, dir, platform), l = licVault(ss, dir, platform);
    assert.deepEqual([(await a.status()).available, (await l.status()).persistent], [true, true]);
    assert.deepEqual(ss.calls, ['avail', 'avail']);
    assert.equal((await a.store(KEY)).stored, true);
    assert.deepEqual(await l.save('{"v":1}'), { saved: true });
    ss.reject = true;
    await assert.rejects(a.store(KEY), /^Error: keyring$/);
    await assert.rejects(l.save('{"v":1}'), /^Error: keyring$/);
  }
});

test("paket: çerez şifrelemesi yalnız Linux'ta kapalı; fuse denetimi platforma göre", async () => {
  const B = await import('../tools/build-electron.mjs');
  const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.electronFuses.enableCookieEncryption, true, 'Windows ve macOS değişmez');
  const cmds = [...Object.values(pkg.scripts).flatMap((s) => s.split('&&')).filter((s) => /electron-builder/.test(s)),
    ...['.github/workflows/ci.yml', '.github/workflows/release.yml'].flatMap((f) => [...read(f).matchAll(/^\s+args: (--(?:win|mac|linux).*)$/gm)].map((m) => m[1]))];
  assert.ok(cmds.filter((c) => c.includes('--linux')).length >= 4);
  for (const c of cmds) assert.equal(c.includes('-c.electronFuses.enableCookieEncryption=false'), c.includes('--linux'), c);
  const on = [48, 49, 48, 48, 49, 49, 48, 48], off = [48, 48, 48, 48, 49, 49, 48, 48];
  assert.deepEqual(B.checkFuseWire(on), []);
  assert.deepEqual(B.checkFuseWire(off, { linux: true }), []);
  assert.equal(B.checkFuseWire(off).length, 1);
  assert.equal(B.checkFuseWire(on, { linux: true }).length, 1);
});
