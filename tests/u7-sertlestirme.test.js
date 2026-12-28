// Ü7 güvenlik sertleştirme: imzalı güncelleme kanalı (electron/updater.cjs, electron/ipc/update.cjs, src/update/client.js),
// sürüm imzalama (tools/release-sign.mjs), Electron fuse denetimi (tools/build-electron.mjs), prototip kirliliği (O-1, D-4),
// blok açılımı bütçesi (O-2), CI sertleştirme (O-6), SECURITY.md + security.txt (RFC 9116).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../electron/updater.cjs');
const updateIpc = require('../electron/ipc/update.cjs');
const { createHub } = require('../electron/ipc/_hub.cjs');
const root = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

const NOW = Date.parse('2026-12-22T12:00:00Z');
const DAY = 86400000;
function keypair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const raw = U.rawPublicKey(crypto, publicKey);
  return { privateKey, publicKey, raw, kid: U.keyIdOf(crypto, raw) };
}
const K = keypair();
const trusted = (k = K) => U.loadTrustedKeys(crypto, [{ kid: k.kid, publicKey: k.raw }]);
const BODY = Buffer.from('VOLTCAD-SETUP-TEST-' + 'x'.repeat(5000));
const BODY_SHA = crypto.createHash('sha256').update(BODY).digest('hex');
function manifest(over = {}) {
  return {
    schema: U.MANIFEST_SCHEMA, product: U.PRODUCT, channel: 'stable', version: '0.9.0',
    released: new Date(NOW - DAY).toISOString(), expires: new Date(NOW + 20 * DAY).toISOString(), notes: { tr: 'Türkçe notlar', en: 'English notes' },
    files: [
      { platform: 'win32', arch: 'x64', kind: 'nsis', name: 'VoltCAD-Viewer-Setup-0.9.0-x64.exe', url: 'https://dl.example.test/VoltCAD-Viewer-Setup-0.9.0-x64.exe', size: BODY.length, sha256: BODY_SHA },
      { platform: 'win32', arch: 'x64', kind: 'portable', name: 'VoltCAD-Viewer-Portable-0.9.0-x64.exe', url: 'https://dl.example.test/p.exe', size: 10, sha256: 'a'.repeat(64) },
      { platform: 'linux', arch: 'x64', kind: 'AppImage', name: 'VoltCAD-Viewer-0.9.0-x86_64-linux.AppImage', url: 'https://dl.example.test/a.AppImage', size: 10, sha256: 'b'.repeat(64) },
      { platform: 'darwin', arch: 'arm64', kind: 'dmg', name: 'VoltCAD-Viewer-0.9.0-arm64-mac.dmg', url: 'https://dl.example.test/m.dmg', size: 10, sha256: 'c'.repeat(64) },
    ],
    ...over,
  };
}
const envelope = (m = manifest(), k = K) => JSON.stringify(U.signEnvelope(crypto, m, k.privateKey, k.kid));

// ------------------------------------------------------------------ sürüm karşılaştırma
test('compareVersions: SemVer sırası, ön sürüm, geçersiz', () => {
  assert.equal(U.compareVersions('0.9.0', '0.8.1'), 1);
  assert.equal(U.compareVersions('0.8.1', '0.8.1'), 0);
  assert.equal(U.compareVersions('1.0.0-beta.2', '1.0.0-beta.10'), -1);
  assert.equal(U.compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(U.compareVersions('1.0.0-alpha', '1.0.0-alpha.1'), -1);
  assert.ok(Number.isNaN(U.compareVersions('v1', '1.0.0')));
  assert.equal(U.parseVersion('01.0.0'), null);
});

// ------------------------------------------------------------------ zarf doğrulama
test('imzalı zarf: doğru anahtarla doğrulanır, manifest temizlenir', () => {
  const r = U.verifyEnvelope(crypto, envelope(), trusted(), { now: NOW });
  assert.equal(r.kid, K.kid);
  assert.equal(r.manifest.version, '0.9.0');
  assert.equal(r.manifest.files.length, 4);
  assert.match(r.payloadSha256, /^[0-9a-f]{64}$/);
});

test('imzalı zarf: kurcalama, yanlış anahtar, alg, kid, anahtarsız derleme ve süre reddedilir', () => {
  const codeOf = (fn) => { try { fn(); } catch (e) { return e.code; } return 'OK'; };
  const env = JSON.parse(envelope());
  // içerik değişti (imza tutmaz)
  const m2 = manifest({ version: '9.9.9' });
  const tampered = { ...env, payload: Buffer.from(JSON.stringify(m2)).toString('base64') };
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, tampered, trusted(), { now: NOW })), 'BAD_SIGNATURE');
  // başka anahtarla imzalanmış ama kid aynı
  const other = keypair();
  const forged = U.signEnvelope(crypto, manifest(), other.privateKey, K.kid);
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, forged, trusted(), { now: NOW })), 'BAD_SIGNATURE');
  // bilinmeyen kid
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, JSON.parse(envelope(manifest(), other)), trusted(), { now: NOW })), 'UNKNOWN_KEY');
  // alg değiştirilemez (RFC 8725)
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, { ...env, alg: 'none' }, trusted(), { now: NOW })), 'BAD_ALG');
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, { ...env, alg: 'HS256' }, trusted(), { now: NOW })), 'BAD_ALG');
  // güvenilir anahtar yoksa kapalı başarısız
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, env, new Map(), { now: NOW })), 'NO_KEYS');
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, env, U.loadTrustedKeys(crypto, require('../electron/update-keys.cjs').KEYS), { now: NOW })), 'NO_KEYS');
  // süresi geçmiş
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, env, trusted(), { now: NOW + 30 * DAY })), 'EXPIRED');
  // anahtarın süresi dolmuş
  const old = U.loadTrustedKeys(crypto, [{ kid: K.kid, publicKey: K.raw, notAfter: new Date(NOW - DAY).toISOString() }]);
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, env, old, { now: NOW })), 'KEY_EXPIRED');
  // çok büyük / bozuk
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, 'x'.repeat(U.MAX_ENVELOPE_BYTES + 1), trusted(), { now: NOW })), 'TOO_BIG');
  assert.equal(codeOf(() => U.verifyEnvelope(crypto, '{', trusted(), { now: NOW })), 'BAD_ENVELOPE');
});

test('manifest denetimi: http adresi, uzun geçerlilik, yol içeren ad, yanlış ürün reddedilir', () => {
  const codeOf = (m) => { try { U.validateManifest(m, { now: NOW }); } catch (e) { return e.code; } return 'OK'; };
  assert.equal(codeOf(manifest()), 'OK');
  const f0 = manifest().files[0];
  assert.equal(codeOf(manifest({ files: [{ ...f0, url: 'http://dl.example.test/a.exe' }] })), 'BAD_MANIFEST');
  assert.equal(codeOf(manifest({ files: [{ ...f0, name: '../../evil.exe' }] })), 'BAD_MANIFEST');
  assert.equal(codeOf(manifest({ files: [{ ...f0, sha256: 'zz' }] })), 'BAD_MANIFEST');
  assert.equal(codeOf(manifest({ product: 'baska' })), 'BAD_MANIFEST');
  assert.equal(codeOf(manifest({ expires: new Date(NOW + 200 * DAY).toISOString() })), 'BAD_MANIFEST');
  assert.equal(codeOf(manifest({ channel: 'nightly' })), 'BAD_MANIFEST');
});

test('karar: yalnız daha yeni sürüm, geri alma koruması, en düşük sürüm, paket türü seçimi', () => {
  const m = U.validateManifest(manifest(), { now: NOW });
  const base = { current: '0.8.1', channel: 'stable', platform: 'win32', arch: 'x64' };
  assert.equal(U.decide(m, base).file.kind, 'nsis');
  assert.equal(U.decide(m, { ...base, env: { PORTABLE_EXECUTABLE_DIR: 'C:\\x' } }).file.kind, 'portable');
  assert.equal(U.decide(m, { ...base, platform: 'linux', env: { APPIMAGE: '/x' } }).file.kind, 'AppImage');
  assert.equal(U.decide(m, { ...base, platform: 'darwin', arch: 'arm64' }).file.kind, 'dmg');
  assert.equal(U.decide(m, { ...base, platform: 'darwin', arch: 'x64' }).reason, 'noFile');
  assert.equal(U.decide(m, { ...base, current: '0.9.0' }).reason, 'uptodate');
  assert.equal(U.decide(m, { ...base, current: '1.0.0' }).reason, 'uptodate', 'eski sürüme inilmez');
  assert.equal(U.decide(m, { ...base, channel: 'beta' }).reason, 'channel');
  assert.equal(U.decide(m, { ...base, state: { stable: { released: new Date(NOW).toISOString() } } }).reason, 'rollback');
  const mm = U.validateManifest(manifest({ minVersion: '0.8.5' }), { now: NOW });
  assert.equal(U.decide(mm, base).reason, 'minVersion');
});

// ------------------------------------------------------------------ indirme (sahte Electron net)
function fakeNet(routes) {
  const log = [];
  return {
    log,
    request({ url }) {
      const req = new EventEmitter();
      let cur = url;
      req.end = () => setImmediate(() => step());
      req.abort = () => { req.aborted = true; };
      req.followRedirect = () => setImmediate(() => step());
      function step() {
        if (req.aborted) return;
        log.push(cur);
        const r = routes[cur];
        if (!r) { req.emit('error', new Error('yok: ' + cur)); return; }
        if (r.redirect) { const next = r.redirect; cur = next; req.emit('redirect', 302, 'GET', next); return; }
        const res = new EventEmitter();
        res.statusCode = r.status || 200;
        req.emit('response', res);
        const body = r.body || Buffer.alloc(0);
        setImmediate(() => { for (let i = 0; i < body.length; i += 1024) res.emit('data', body.subarray(i, i + 1024)); res.emit('end'); });
      }
      return req;
    },
  };
}
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-u7-'));

test('downloadVerified: boyut + SHA-256 denetimi, izin listesi dışı yönlendirme kesilir, .part temizlenir', async () => {
  const dir = tmpdir();
  try {
    const url = 'https://dl.example.test/a.exe';
    const allowed = (u) => u.startsWith('https://dl.example.test/');
    const dest = path.join(dir, 'a.exe');
    const ok = await U.downloadVerified({ net: fakeNet({ [url]: { body: BODY } }), fs, crypto, url, dest, size: BODY.length, sha256: BODY_SHA, allowedUrl: allowed });
    assert.equal(ok.sha256, BODY_SHA);
    assert.deepEqual(fs.readFileSync(dest), BODY);
    const bad = (routes, over = {}) => U.downloadVerified({ net: fakeNet(routes), fs, crypto, url, dest: path.join(dir, 'b.exe'), size: BODY.length, sha256: BODY_SHA, allowedUrl: allowed, ...over }).then(() => 'OK', (e) => e.code);
    assert.equal(await bad({ [url]: { body: Buffer.concat([BODY, Buffer.from('x')]) } }), 'SIZE');
    const flipped = Buffer.from(BODY); flipped[0] ^= 1;
    assert.equal(await bad({ [url]: { body: flipped } }), 'HASH');
    assert.equal(await bad({ [url]: { redirect: 'https://kotu.example.test/a.exe' } }), 'NOT_ALLOWED');
    assert.equal(await bad({ [url]: { status: 404 } }), 'HTTP');
    assert.equal(await bad({}, { url: 'http://dl.example.test/a.exe' }), 'NOT_ALLOWED');
    assert.equal(fs.existsSync(path.join(dir, 'b.exe')), false);
    assert.equal(fs.existsSync(path.join(dir, 'b.exe.part')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ IPC hizmeti (hub üzerinden)
function service({ allow = true, dialogResponse = 0, onDialog = null, version = '0.8.1', keys = [{ kid: K.kid, publicKey: K.raw }] } = {}) {
  const dir = tmpdir();
  const opened = [], shown = [], events = [];
  let quit = false;
  const url = manifest().files[0].url;
  const svc = updateIpc.createUpdateService({
    crypto, fs, net: fakeNet({ [url]: { body: BODY } }),
    dialog: { showMessageBox: async (_w, o) => { await onDialog?.(o, dir); return { response: dialogResponse }; } }, shell: { openPath: async (p) => { opened.push(p); return ''; }, showItemInFolder: (p) => shown.push(p) },
    app: { getVersion: () => version, quit: () => { quit = true; } }, getWin: () => null, keys, feed: 'https://updates.example.test/desktop',
    userData: dir, platform: 'win32', arch: 'x64', env: {}, allowedUrl: () => allow, emit: (ev, d) => events.push([ev, d]), now: () => NOW,
  });
  return { svc, dir, opened, shown, events, isQuit: () => quit, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('güncelleme hizmeti: denetle → indir → onayla → kur; kendiliğinden indirme yok', async () => {
  const s = service();
  try {
    assert.equal(s.svc.info().keys, 1);
    assert.equal(s.svc.info().channel, 'stable');
    await assert.rejects(() => s.svc.download(), (e) => e.code === 'NO_PENDING');
    await assert.rejects(() => s.svc.install(), (e) => e.code === 'NOT_DOWNLOADED');
    const r = s.svc.verify({ envelope: envelope() });
    assert.equal(r.available, true);
    assert.equal(r.file.kind, 'nsis');
    assert.equal(s.svc.status().downloaded, null, 'denetim indirme başlatmaz');
    await s.svc.download();
    assert.ok(s.events.some(([ev]) => ev === 'progress'));
    assert.ok(fs.existsSync(path.join(s.dir, 'updates', 'VoltCAD-Viewer-Setup-0.9.0-x64.exe')));
    const ins = await s.svc.install();
    assert.deepEqual(ins, { started: true, quitting: true });
    assert.equal(s.opened.length, 1);
    // geri alma koruması kalıcı: daha eski tarihli manifest reddedilir
    const older = s.svc.verify({ envelope: envelope(manifest({ released: new Date(NOW - 5 * DAY).toISOString() })) });
    assert.equal(older.reason, 'rollback');
  } finally { s.done(); }
});

test('güncelleme hizmeti: kullanıcı vazgeçerse kurulmaz; değişen dosya açılmaz; izin listesi dışı indirilmez', async () => {
  const s = service({ dialogResponse: 1 });
  try {
    s.svc.verify({ envelope: envelope() });
    await s.svc.download();
    assert.deepEqual(await s.svc.install(), { started: false });
    assert.equal(s.opened.length, 0);
    fs.appendFileSync(path.join(s.dir, 'updates', 'VoltCAD-Viewer-Setup-0.9.0-x64.exe'), 'x');
    await assert.rejects(() => s.svc.install(), (e) => e.code === 'HASH');
  } finally { s.done(); }
  const n = service({ allow: false });
  try {
    n.svc.verify({ envelope: envelope() });
    await assert.rejects(() => n.svc.download(), (e) => e.code === 'NOT_ALLOWED');
  } finally { n.done(); }
  const z = service({ keys: [] });
  try { assert.throws(() => z.svc.verify({ envelope: envelope() }), (e) => e.code === 'NO_KEYS'); } finally { z.done(); }
});

test('kurulum onayı açıkken değiştirilen dosya açılmaz; onay penceresinde indirilen sürümün adı var', async () => {
  let msg = '';
  const s = service({ onDialog: (o, dir) => { msg = o.message; fs.appendFileSync(path.join(dir, 'updates', 'VoltCAD-Viewer-Setup-0.9.0-x64.exe'), 'kötü'); } });
  try {
    s.svc.verify({ envelope: envelope() });
    await s.svc.download();
    await assert.rejects(() => s.svc.install(), (e) => e.code === 'HASH');
    assert.match(msg, /0\.9\.0/);
    assert.equal(s.opened.length, 0);
    assert.equal(s.svc.status().downloaded, null);
  } finally { s.done(); }
});

test('güncelleme hizmeti: indirme sürerken kanal değişmez / yeniden denetlenmez; kanal değişince eski dosya sunulmaz', async () => {
  const s = service();
  try {
    s.svc.verify({ envelope: envelope() });
    const p = s.svc.download();
    for (const fn of [() => s.svc.setChannel({ channel: 'beta' }), () => s.svc.verify({ envelope: envelope() }), () => s.svc.discard()]) assert.throws(fn, (e) => e.code === 'BUSY');
    await p;
    assert.equal(s.svc.status().downloaded.version, '0.9.0');
    assert.equal(s.svc.status().downloaded.channel, 'stable');
    assert.ok(s.events.some(([ev, d]) => ev === 'state' && d.downloading) && s.events.filter(([ev]) => ev === 'state').at(-1)[1].downloaded);
    s.svc.setChannel({ channel: 'beta' });
    assert.deepEqual(s.svc.status(), { pending: null, downloaded: null, downloading: false });
    await assert.rejects(() => s.svc.install(), (e) => e.code === 'NOT_DOWNLOADED');
  } finally { s.done(); }
});

test('imzalı yönlendirme kökenleri: yalın https kökeni zorunlu; listede olmayan kökene izin listesinde olsa bile gidilmez', async () => {
  const code = (origins) => { try { U.validateManifest(manifest({ origins }), { now: NOW }); } catch (e) { return e.code; } return 'OK'; };
  assert.equal(code(['https://cdn.example.test']), 'OK');
  for (const bad of [['http://cdn.example.test'], ['https://cdn.example.test/yol'], ['https://*.example.test'], 'https://x.test', [5], Array(9).fill('https://a.test')]) assert.equal(code(bad), 'BAD_MANIFEST', JSON.stringify(bad));
  const url = manifest().files[0].url;
  const run = async (origins) => {
    const dir = tmpdir();
    try {
      const svc = updateIpc.createUpdateService({ crypto, fs, net: fakeNet({ [url]: { redirect: 'https://cdn.example.test/a' }, 'https://cdn.example.test/a': { body: BODY } }), dialog: {}, shell: {},
        app: { getVersion: () => '0.8.1' }, keys: [{ kid: K.kid, publicKey: K.raw }], feed: '', userData: dir, platform: 'win32', arch: 'x64', env: {}, allowedUrl: () => true, emit() {}, now: () => NOW });
      svc.verify({ envelope: envelope(manifest({ origins })) });
      return await svc.download().then(() => 'OK', (e) => e.code);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  assert.equal(await run([]), 'NOT_ALLOWED');
  assert.equal(await run(['https://cdn.example.test']), 'OK');
});

test('update IPC modülü: hub şemaları; oluşturucu indirme adresi veremez', async () => {
  const hub = createHub({ handle() {} }, { app: { getVersion: () => '0.8.1', getPath: () => os.tmpdir() }, net: {}, dialog: {}, shell: {}, getWin: () => null, userData: () => os.tmpdir() }, { isTrustedSender: () => true, log() {} });
  hub.use(updateIpc, 'update.cjs');
  assert.deepEqual(hub.methods('update').sort(), ['discard', 'download', 'info', 'install', 'setChannel', 'status', 'verify']);
  const r = await hub.call({}, 'update', 'download', { url: 'https://kotu.example/x.exe' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'SCHEMA');
  const big = await hub.call({}, 'update', 'verify', { envelope: 'x'.repeat(U.MAX_ENVELOPE_BYTES + 10) });
  assert.equal(big.ok, false);
  const ch = await hub.call({}, 'update', 'setChannel', { channel: 'nightly' });
  assert.equal(ch.code, 'SCHEMA');
  const info = await hub.call({}, 'update', 'info', null);
  assert.equal(info.ok, true);
  assert.equal(info.value.keys, 0, 'depodaki derlemede anahtar yok: kapalı başarısız');
  assert.match(read('electron/main.cjs'), /require\('\.\/ipc\/update\.cjs'\)/);
});

// ------------------------------------------------------------------ oluşturucu yardımcıları
test('src/update/client.js: kanal adresi, çıkış hedefi, notlar, hata iletileri', async () => {
  const C = await import('../src/update/client.js');
  assert.equal(C.channelUrl('https://u.example.test/desktop/', 'beta'), 'https://u.example.test/desktop/beta.json');
  assert.equal(C.channelUrl('http://u.example.test', 'stable'), null);
  assert.equal(C.channelUrl('https://u.example.test?x=1', 'stable'), null);
  assert.equal(C.channelUrl('https://u.example.test', 'nightly'), null);
  const spec = C.updateTargetSpec('https://u.example.test/d', ['https://cdn.example.test', 'http://kotu', 'https://u.example.test']);
  assert.deepEqual(spec.origins, ['https://u.example.test', 'https://cdn.example.test']);
  assert.equal(spec.id, C.UPDATE_TARGET_ID);
  assert.equal(spec.consent, undefined, 'rıza varsayılan: gerekli');
  assert.equal(C.notesFor({ tr: 'a', en: 'b' }, 'en-US'), 'b');
  assert.equal(C.notesFor({ tr: 'a' }, 'de'), 'a');
  assert.match(C.errorMessage('NO_KEYS'), /kendini güncelleyemez/);
  assert.match(C.progressText({ received: 512, total: 1024 }), /%50/);
});

test('appupdate komutu kayıtlı ve inceleme modunda sınıflanmış', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/appupdate.js');
  for (const k of ['GUNCELLEME', 'GÜNCELLEME', 'APPUPDATE', 'UPDATECHECK']) assert.equal(registry.commands[k], 'appupdate', k);
  const { classifyCommand } = await import('../src/review/mode.js');
  assert.equal(classifyCommand('appupdate'), 'allow');
  const src = read('src/ext/appupdate.js');
  assert.ok(!/\bfetch\s*\(/.test(src), 'ağ isteği yalnız egressSend ile');
  assert.ok(!/setInterval|registerInit/.test(src), 'kendiliğinden denetim yok');
});

// ------------------------------------------------------------------ sürüm imzalama aracı
test('tools/release-sign.mjs: SHA256SUMS, ayrık imza, doğrulama ve imzalı manifest', async () => {
  const R = await import('../tools/release-sign.mjs');
  const dir = tmpdir();
  try {
    fs.writeFileSync(path.join(dir, 'VoltCAD-Viewer-Setup-0.9.0-x64.exe'), BODY);
    fs.writeFileSync(path.join(dir, 'VoltCAD-Viewer-0.9.0-x86_64-linux.AppImage'), 'appimage');
    fs.writeFileSync(path.join(dir, 'latest.yml'), 'yok sayılır');
    const entries = R.writeSums(dir);
    assert.deepEqual(entries.map((e) => e.name), ['VoltCAD-Viewer-0.9.0-x86_64-linux.AppImage', 'VoltCAD-Viewer-Setup-0.9.0-x64.exe']);
    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8');
    assert.match(sums, new RegExp(`^${BODY_SHA}  VoltCAD-Viewer-Setup-0.9.0-x64.exe$`, 'm'));
    const pem = K.privateKey.export({ format: 'pem', type: 'pkcs8' });
    const key = R.loadSigningKey({ VOLTCAD_RELEASE_SIGNING_KEY: pem });
    const der = K.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    assert.equal(U.rawPublicKey(crypto, R.loadSigningKey({ VOLTCAD_RELEASE_SIGNING_KEY: der })), K.raw);
    assert.equal(R.loadSigningKey({}), null);
    R.signSums(dir, key, K.kid);
    assert.equal(fs.readFileSync(path.join(dir, 'SHA256SUMS.sig')).length, 64);
    assert.deepEqual(R.verifyRelease(dir, K.raw), []);
    assert.ok(R.verifyRelease(dir, keypair().raw).some((p) => /imzası geçersiz/.test(p)));
    fs.appendFileSync(path.join(dir, 'VoltCAD-Viewer-0.9.0-x86_64-linux.AppImage'), '!');
    assert.ok(R.verifyRelease(dir, K.raw).some((p) => /özet uyuşmuyor/.test(p)));
    const m = R.buildManifest(dir, { channel: 'beta', baseUrl: 'https://dl.example.test/v0.9.0', version: '0.9.0-beta.1', now: NOW });
    assert.equal(m.files.find((f) => f.kind === 'nsis').url, 'https://dl.example.test/v0.9.0/VoltCAD-Viewer-Setup-0.9.0-x64.exe');
    const env = U.signEnvelope(crypto, m, key, K.kid);
    assert.equal(U.verifyEnvelope(crypto, env, trusted(), { now: NOW }).manifest.version, '0.9.0-beta.1');
    assert.deepEqual(m.origins, []);
    const gh = R.buildManifest(dir, { channel: 'stable', baseUrl: 'https://github.com/o/r/releases/download/v0.9.0', version: '0.9.0', now: NOW, origins: ['https://ayna.example.test'] });
    assert.deepEqual(gh.origins, ['https://ayna.example.test', ...R.GITHUB_ASSET_ORIGINS], 'GitHub Releases yönlendirme kökenleri kendiliğinden');
    assert.throws(() => R.buildManifest(dir, { channel: 'stable', baseUrl: 'http://x.example', version: '1.0.0' }), /https/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('classifyArtifact: package.json artifactName desenleri', () => {
  assert.deepEqual(U.classifyArtifact('VoltCAD-Viewer-Setup-0.9.0-x64.exe'), { platform: 'win32', arch: 'x64', kind: 'nsis' });
  assert.deepEqual(U.classifyArtifact('VoltCAD-Viewer-Portable-0.9.0-x64.exe'), { platform: 'win32', arch: 'x64', kind: 'portable' });
  assert.deepEqual(U.classifyArtifact('VoltCAD-Viewer-0.9.0-x64-win.zip'), { platform: 'win32', arch: 'x64', kind: 'zip' });
  assert.deepEqual(U.classifyArtifact('VoltCAD-Viewer-0.9.0-arm64-mac.dmg'), { platform: 'darwin', arch: 'arm64', kind: 'dmg' });
  assert.deepEqual(U.classifyArtifact('VoltCAD-Viewer-0.9.0-amd64-linux.deb'), { platform: 'linux', arch: 'x64', kind: 'deb' });
  assert.equal(U.classifyArtifact('latest.yml'), null);
  assert.throws(() => U.parseSums('abc  ../x'), /geçersiz/);
});

// ------------------------------------------------------------------ Electron fuse'ları
test('Electron fuse yapılandırması ve tel denetimi (Y-4)', async () => {
  const B = await import('../tools/build-electron.mjs');
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(B.checkFuseConfig(pkg.build.electronFuses), []);
  assert.equal(pkg.build.asar !== false, true, 'OnlyLoadAppFromAsar için asar açık olmalı');
  assert.ok(B.checkFuseConfig({ ...pkg.build.electronFuses, runAsNode: true }).some((p) => /RunAsNode/.test(p)));
  assert.deepEqual(B.checkFuseConfig(null), ['build.electronFuses yok']);
  const good = [48, 49, 48, 48, 49, 49, 48, 48];
  assert.deepEqual(B.checkFuseWire(good), []);
  const bad = good.slice(); bad[0] = 49; bad[4] = 114;
  const p = B.checkFuseWire(bad);
  assert.ok(p.some((x) => /RunAsNode/.test(x)) && p.some((x) => /kaldırılmış/.test(x)));
  assert.match(pkg.scripts['verify:fuses'], /--verify-fuses/);
  const exe = B.electronBinaryFor(path.join('r', 'win-unpacked', 'resources', 'app.asar'), { readdir: () => ['Uninstall VoltCAD.exe', 'VoltCAD Viewer.exe', 'resources'], exists: () => false });
  assert.equal(exe, path.join('r', 'win-unpacked', 'VoltCAD Viewer.exe'));
  assert.equal(B.electronBinaryFor(path.join('r', 'mac', 'VoltCAD Viewer.app', 'Contents', 'Resources', 'app.asar')), path.join('r', 'mac', 'VoltCAD Viewer.app'));
});

// ------------------------------------------------------------------ O-1 / D-4: prototip kirliliği
test('safeobj: prototipsiz sözlük, "__proto__" canlandırıcısı ve derin temizlik', async () => {
  const S = await import('../src/safeobj.js');
  const d = S.dict(JSON.parse('{"__proto__": {"x": 1}, "a": 2}'));
  assert.equal(Object.getPrototypeOf(d), null);
  assert.equal(d.a, 2);
  assert.equal(d.constructor, undefined);
  d.__proto__ = { polluted: true };
  assert.equal(({}).polluted, undefined);
  assert.equal(S.dict(d), d, 'prototipsiz sözlük aynı başvuru');
  const o = JSON.parse('{"a": {"__proto__": {"p": 1}, "b": [ {"__proto__": 1} ]}}', S.protoSafeReviver());
  assert.equal(Object.prototype.hasOwnProperty.call(o.a, '__proto__'), false);
  const o2 = JSON.parse('{"a": {"__proto__": {"p": 1}}}');
  assert.equal(S.stripProtoKeys(o2), 1);
  assert.equal(S.own({}, 'constructor'), undefined);
  assert.equal(S.own({ k: 1 }, 'k'), 1);
});

test('.vcad: JSON\'daki "__proto__" anahtarı atılır; zip\'te "__proto__" girdisi ve "constructor" araması zararsız', async () => {
  const { decodeVcad } = await import('../src/vcadfile.js');
  const { obj } = decodeVcad('{"v":2,"ext":{"cabinet":{"panels":{"__proto__":{"polluted":true}}}}}');
  assert.equal(Object.prototype.hasOwnProperty.call(obj.ext.cabinet.panels, '__proto__'), false);
  assert.equal(({}).polluted, undefined);
  const { zipSync, strToU8 } = await import('three/examples/jsm/libs/fflate.module.js');
  const { unzipLimited } = await import('../src/zipsafe.js');
  const files = unzipLimited(zipSync({ '__proto__': strToU8('x'), 'a.json': strToU8('{}') }));
  assert.equal(Object.getPrototypeOf(files), null);
  assert.equal(files.constructor, undefined);
  assert.deepEqual(Object.keys(files), ['a.json']);
});

test('.vcad: kaçışlı "__proto__" da atılır; canlandırıcı yalnız gerektiğinde çalışır', async () => {
  const { mayHoldProtoKey } = await import('../src/safeobj.js');
  const { decodeVcad } = await import('../src/vcadfile.js');
  const U4 = (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0');
  const forms = ['__proto__', [...'__proto__'].map(U4).join(''), ...[...'__proto__'].map((c, i, a) => a.slice(0, i).join('') + U4(c) + a.slice(i + 1).join('')), '__p' + U4('r').toUpperCase().replace('U', 'u') + 'o' + U4('t').toUpperCase().replace('U', 'u') + 'o__', '__pr' + U4('o').toUpperCase().replace('\\U', '\\u') + 'to__'];
  for (const f of forms) {
    const txt = `{"v":2,"ext":{"a":{"${f}":{"polluted":true},"b":1}}}`;
    assert.ok(Object.hasOwn(JSON.parse(txt).ext.a, '__proto__'), f + ' gerçekten bu anahtar');
    assert.equal(mayHoldProtoKey(txt), true, f);
    const { obj } = decodeVcad(txt);
    assert.equal(Object.hasOwn(obj.ext.a, '__proto__'), false, f);
    assert.equal(obj.ext.a.b, 1);
  }
  assert.equal(mayHoldProtoKey('{"ad":"Pano \\u011f \\n proto _x_","t":"\\u0041"}'), false, 'olağan metin hızlı yoldan');
});

test('pano yerleşimi: "__proto__" ve "constructor" adlı pano Object.prototype\'u kirletmez (O-1)', async () => {
  const { setHost } = await import('../src/ext-api.js');
  const { examplePanel } = await import('../src/panel.js');
  const cab = await import('../src/ext/cabinet.js');
  const views = await import('../src/ext/cabviews.js');
  const p1 = examplePanel(); p1.name = '__proto__';
  const p2 = examplePanel(); p2.name = 'constructor';
  const project = { list: [p1, p2], cur: 0, source: null, ext: { cabinet: { schema: 1, panels: JSON.parse('{"__proto__": {"mode": "x"}}') } } };
  setHost({ project: () => project, toast() {}, h: () => ({}) });
  try {
    const a = cab.cabinetOf(p1);
    const b = cab.cabinetOf(p2);
    assert.ok(a && b && a !== b);
    assert.notEqual(a, Object.prototype);
    assert.notEqual(b, Object);
    assert.equal(Object.prototype.uid, undefined);
    assert.equal(Object.uid, undefined);
    assert.equal(({}).mode, undefined);
    const st = views.panelState(p2);
    assert.ok(Array.isArray(st.holes));
    assert.equal(Object.holes, undefined);
    assert.equal(JSON.parse(JSON.stringify(project.ext.cabinet)).panels.constructor !== undefined, true, '.vcad biçimi: prototipsiz sözlük düz nesne gibi yazılır');
  } finally { setHost(null); }
});

// ------------------------------------------------------------------ O-2: blok açılımı bütçesi
test('tess: üstel blok dallanması ve dev MINSERT bütçeyle sınırlı (O-2)', async () => {
  const G = await import('../src/geometry.js');
  const I = [1, 0, 0, 1, 0, 0];
  const blocks = new Map();
  blocks.set('B0', { basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }], startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }] });
  for (let i = 1; i <= 12; i++) blocks.set('B' + i, { basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 8 }, (_, k) => ({ type: 'INSERT', name: 'B' + (i - 1), layer: '0', insertionPoint: { x: k, y: 0 } })) });
  const pass = G.newTessPass();
  const out = [];
  const t0 = Date.now();
  G.tess({ type: 'INSERT', name: 'B12', layer: '0', insertionPoint: { x: 0, y: 0 } }, { m: I, layer: null, color: null, blocks, depth: 0, pass }, out); // 8^12 ≈ 6,9e10 çağrı olurdu
  assert.ok(Date.now() - t0 < 20000, 'bütçe olmadan bitmezdi');
  assert.ok(out.length <= G.TESS_LIMITS.ref);
  assert.ok(pass.used <= G.TESS_LIMITS.ref);
  assert.equal(pass.truncated, true);
  // kayıt verilmese de başvuru sınırı geçerli
  const out1 = [];
  G.tess({ type: 'INSERT', name: 'B12', layer: '0', insertionPoint: { x: 0, y: 0 } }, { m: I, layer: null, color: null, blocks, depth: 0 }, out1);
  assert.equal(out1.length, out.length);
  const grid = G.newTessPass();
  const out2 = [];
  G.tess({ type: 'INSERT', name: 'B0', layer: '0', insertionPoint: { x: 0, y: 0 }, rowCount: 1e6, columnCount: 1e6, rowSpacing: 1, columnSpacing: 1 }, { m: I, layer: null, color: null, blocks, depth: 0, pass: grid }, out2);
  assert.equal(grid.truncated, true);
  assert.equal(G.minsertGrid({ rowCount: 1e6, columnCount: 1e6 }).clamped, true);
  assert.ok(out2.length <= G.TESS_LIMITS.minsert);
  // olağan çizim etkilenmez
  const out3 = [];
  G.tess({ type: 'INSERT', name: 'B2', layer: '0', insertionPoint: { x: 0, y: 0 } }, { m: I, layer: null, color: null, blocks, depth: 0 }, out3);
  assert.equal(out3.length, 64);
});

/** 8 dallı, 12 düzeyli blok zinciri + boş blok */
function bombBlocks() {
  const list = [{ name: 'BOS', basePoint: { x: 0, y: 0 }, entities: [] }, { name: 'B0', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }] }];
  for (let i = 1; i <= 12; i++) list.push({ name: 'B' + i, basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 8 }, (_, k) => ({ type: 'INSERT', name: 'B' + (i - 1), layer: '0', insertionPoint: { x: k, y: 0 } })) });
  return list;
}
const ins = (name, over = {}) => ({ type: 'INSERT', name, layer: '0', insertionPoint: { x: 0, y: 0 }, ...over });
const primsOf = (doc) => { let n = 0; for (const it of doc.items.values()) n += it.prims.length; return n; };

test('çizim düzeyi bütçe: çok sayıda üst düzey INSERT toplamda sınırlı, kesilenler bildirilir (O-2)', async () => {
  const G = await import('../src/geometry.js');
  const { CadDocument } = await import('../src/document.js');
  const db = { header: {}, layers: [], blocks: bombBlocks(), entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 5, y: 5 } }, ins('B1'), ...Array.from({ length: 100 }, () => ins('B12')), ins('B2')] };
  const doc = new CadDocument();
  const t0 = Date.now();
  doc.load(db, 'bomba.dxf');
  assert.ok(Date.now() - t0 < 60000);
  assert.ok(doc.tessUsed <= G.TESS_LIMITS.doc);
  assert.ok(primsOf(doc) <= G.TESS_LIMITS.doc, 'başvuru başına değil toplam sınır');
  const items = [...doc.items.values()];
  assert.equal(doc.truncated.has(items[1]), false, 'bütçe bitmeden açılan başvuru tam');
  assert.equal(items[1].prims.length, 8);
  assert.equal(doc.truncated.size, 101, 'kesilen her başvuru işaretli (sonraki masum başvuru dahil)');
  // bomba silinip yeniden kurulunca (REGEN) kalan başvurular tam çizilir
  doc.commit('sil', items.filter((it) => it.e.name === 'B12').map((it) => ({ id: it.id, before: it.e, after: null })));
  doc.rebuildAll();
  assert.equal(doc.truncated.size, 0);
  assert.equal(items.at(-1).prims.length, 64);
  assert.equal(doc.tessUsed, items[1].cost + items.at(-1).cost);
  // içi boş blokların dev dizileri de bütçeden düşer (kopya başına)
  const e = new CadDocument();
  const t1 = Date.now();
  e.load({ header: {}, layers: [], blocks: bombBlocks(), entities: Array.from({ length: 2000 }, () => ins('BOS', { rowCount: 1000, columnCount: 1000 })) }, 'bos.dxf');
  assert.ok(Date.now() - t1 < 60000);
  assert.ok(e.truncated.size > 1900);
  // olağan büyük dizi (400 × 500 modül) artık eksiksiz
  const g = new CadDocument();
  g.load({ header: {}, layers: [], blocks: bombBlocks(), entities: [ins('B0', { rowCount: 400, columnCount: 500, rowSpacing: 2, columnSpacing: 2 })] }, 'ges.dxf');
  assert.equal(primsOf(g), 200000);
  assert.equal(g.truncated.size, 0);
});

test('işçi geometrisi: kesilme durumu ve harcama ana tarafa taşınır, sonuç işçisiz yükleme ile aynı', async () => {
  const { packGeometry, attachPrebuilt, geomStats } = await import('../src/perfworker.js');
  const { CadDocument } = await import('../src/document.js');
  const db = () => ({ header: {}, layers: [], blocks: bombBlocks(), entities: [ins('B2'), ins('B12'), ins('B12'), ins('B12'), ins('B12'), ins('B1')] });
  const a = new CadDocument(); a.load(db(), 'a.dxf');
  const d = db();
  assert.ok(attachPrebuilt(d, packGeometry(db()).g));
  const b = new CadDocument(); b.load(d, 'a.dxf');
  assert.equal(geomStats().taken, 6);
  const sum = (x) => [...x.items.values()].map((it) => [it.prims.length, it.cost || 0, x.truncated.has(it)]);
  assert.deepEqual(sum(b), sum(a));
  assert.equal(b.tessUsed, a.tessUsed);
  assert.ok(b.truncated.size >= 2);
});

test('3B sahne: dev MINSERT ve çok sayıda dallanan başvuru bütçeyle sınırlı; Z ölçekli kopya paylaşılır (O-2)', async () => {
  const { collect3D, VIEW3D_LIMITS } = await import('../src/view3d.js');
  const blocks = new Map(bombBlocks().map((b) => [b.name, b]));
  const mini = (ents) => { const items = new Map(ents.map((e, i) => [i, { id: i, e }])); return { items, order: [...items.keys()], blocks, layers: new Map() }; };
  const t0 = Date.now();
  const r = collect3D(mini([ins('B0', { rowCount: 1e6, columnCount: 1e6, rowSpacing: 1, columnSpacing: 1 }), ...Array.from({ length: 100 }, () => ins('B12', { zScale: 2 })), { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }]), () => '#fff');
  assert.ok(Date.now() - t0 < 60000);
  assert.ok(r.stats.segs + r.stats.faces <= VIEW3D_LIMITS.docParts + 1);
  assert.ok(r.stats.truncated >= 100);
  const ok = collect3D(mini([ins('B2', { zScale: 3 }), ins('B0', { rowCount: 20, columnCount: 30, rowSpacing: 1, columnSpacing: 1 })]), () => '#fff');
  assert.equal(ok.stats.segs, 64 + 600);
  assert.equal(ok.stats.truncated, 0);
});

test('eksik çizim sessiz kalmaz: uyarı metni, PDF onayı ve çıktı üzerindeki not', async () => {
  const { CadDocument } = await import('../src/document.js');
  const { truncationInfo, truncationMessage } = await import('../src/drawlimit.js');
  const { exportSvg } = await import('../src/exporters.js');
  const { plotPdf } = await import('../src/pdf.js');
  const { setHost } = await import('../src/ext-api.js');
  await import('../src/ext/tesslimit.js');
  const doc = new CadDocument();
  // açılım sınırı aşımı az ilkelle: içi boş bloğun dizisi + bir çizgi
  doc.load({ header: {}, layers: [], blocks: bombBlocks(), entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 100 } }, ins('BOS', { rowCount: 3000, columnCount: 1000 })] }, 'x.dxf');
  const info = truncationInfo([doc, null, doc]);
  assert.deepEqual(info, { n: 1, names: ['BOS'], more: 0 });
  assert.match(truncationMessage(info), /EKSİK.*BOS/);
  assert.match(exportSvg(doc), /vc-eksik-cikti.*EKSİK ÇIKTI/);
  const asked = [];
  let answer = false;
  setHost({ modelDoc: doc, doc, h: () => ({}), toast() {}, confirm: async (title, text) => { asked.push(title + ' ' + text); return answer; } });
  try {
    const o = { window: [0, 0, 100, 100], paper: 'A4', landscape: true, scaleN: null, mono: true, lineMm: 0.25, useLw: false };
    await assert.rejects(() => plotPdf(doc, o), /çizim eksik/);
    answer = true;
    assert.ok((await plotPdf(doc, o)).bytes.length > 500);
    assert.equal(asked.length, 2);
    assert.match(asked[0], /BOS/);
    // eksiksiz çizimde soru ve not yok
    const full = new CadDocument();
    full.load({ header: {}, layers: [], blocks: bombBlocks(), entities: [ins('B2')] }, 'y.dxf');
    await plotPdf(full, o);
    assert.equal(asked.length, 2);
    assert.ok(!/vc-eksik-cikti/.test(exportSvg(full)));
  } finally { setHost(null); }
});

// ------------------------------------------------------------------ O-6: CI
test('CI: action\'lar SHA ile sabit, en az yetki, kurulum betikleri kapalı, sürüm imzası ve fuse denetimi', () => {
  for (const f of ['ci.yml', 'release.yml', 'pages.yml']) {
    const s = read('.github/workflows/' + f);
    for (const m of s.matchAll(/uses:\s*([^\s#]+)/g)) {
      if (m[1].startsWith('./')) continue;
      assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]} SHA ile sabitlenmeli`);
    }
    assert.ok(!/npm ci\s*$/m.test(s), `${f}: npm ci --ignore-scripts`);
    assert.match(s, /^permissions:\n {2}contents: read$/m, `${f}: iş akışı geneli salt okunur`);
  }
  // configure-pages Pages API'sini okur: çalıştığı iş pages: read taşır; yazma yetkisi yalnız deploy-pages işinde
  const jobs = Object.fromEntries(read('.github/workflows/pages.yml').replace(/\r\n/g, '\n').split(/^jobs:\n/m)[1].split(/^(?= {2}[a-z-]+:\n)/m).map((b) => [/^ {2}([a-z-]+):/.exec(b)?.[1], b]));
  const cfgJob = Object.values(jobs).find((b) => b.includes('actions/configure-pages@'));
  assert.match(cfgJob, /^ {4}permissions:\n(?: {6}.*\n)*? {6}pages: read$/m);
  assert.match(cfgJob, /^ {6}contents: read$/m, 'iş düzeyi yetki geneli ezer: checkout için contents: read');
  assert.ok(!/pages: write|id-token/.test(cfgJob));
  assert.match(jobs.deploy, /pages: write/);
  assert.match(jobs.deploy, /id-token: write/);
  const rel = read('.github/workflows/release.yml');
  assert.match(rel, /release-sign\.mjs sign/);
  assert.match(rel, /secrets\.VOLTCAD_RELEASE_SIGNING_KEY/);
  assert.match(rel, /attest-build-provenance/);
  assert.match(rel, /verify:fuses/);
  assert.match(read('.github/workflows/ci.yml'), /npm audit --omit=dev --audit-level=high/);
  assert.match(read('.github/workflows/ci.yml'), /ezdxf==\d/);
  assert.ok(fs.existsSync(new URL('.github/dependabot.yml', root)));
});

// ------------------------------------------------------------------ açık bildirme politikası
test('SECURITY.md ve /.well-known/security.txt (RFC 9116)', () => {
  const txt = read('public/.well-known/security.txt');
  const fields = {};
  for (const line of txt.split(/\r?\n/)) { const m = /^([A-Za-z-]+):\s*(.+)$/.exec(line); if (m && !line.startsWith('#')) (fields[m[1]] ||= []).push(m[2]); }
  assert.ok(fields.Contact?.length >= 1, 'Contact zorunlu');
  for (const c of fields.Contact) assert.match(c, /^(https:|mailto:)/);
  assert.equal(fields.Expires?.length, 1, 'Expires tam bir kez');
  const exp = Date.parse(fields.Expires[0]);
  assert.ok(Number.isFinite(exp) && /Z$/.test(fields.Expires[0]));
  assert.ok(exp > Date.parse('2026-12-22T00:00:00Z') && exp - Date.parse('2026-12-22T00:00:00Z') < 366 * DAY, 'Expires bir yıldan kısa');
  assert.match(fields.Policy[0], /SECURITY\.md$/);
  const sec = read('SECURITY.md');
  assert.match(sec, /security\/advisories\/new/);
  assert.match(sec, /SHA256SUMS\.sig/);
});
