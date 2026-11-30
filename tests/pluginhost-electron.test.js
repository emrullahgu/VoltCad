// Masaüstü eklenti klasörü (electron/plugins.cjs) ve "Eklentiler" IPC'leri (sahte electron modülüyle):
// listeleme, kimlikten türetilen hedef, onaysız kurulum / kaldırma yok, klasör dışına çıkış yok, Node imza doğrulama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const plugfs = require('../electron/plugins.cjs');
const man = (x = {}) => JSON.stringify({ id: 'tr.ornek.klasor', name: 'Klasör', version: '1.0.0', apiVersion: 1, ...x });

test('plugins.cjs: listeleme — geçerli, hatalı, gizli ve imzalı klasörler', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-plug-'));
  try {
    const mk = (d, files) => { fs.mkdirSync(path.join(root, d)); for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(root, d, n), t); };
    mk('tr.ornek.klasor', { 'manifest.json': man(), 'main.js': 'kod', 'signature.json': '{"alg":"ed25519"}' });
    mk('bozuk', { 'main.js': 'x' });
    mk('kacis', { 'manifest.json': man({ main: '../../x.js' }) });
    mk('.gizli', { 'manifest.json': man(), 'main.js': 'x' });
    fs.writeFileSync(path.join(root, 'dosya.txt'), 'x');
    const l = plugfs.listPlugins(fs, root).sort((a, b) => a.dir.localeCompare(b.dir));
    assert.deepEqual(l.map((x) => x.dir), ['bozuk', 'kacis', 'tr.ornek.klasor']);
    assert.ok(l[0].error);
    assert.match(l[1].error, /main/);
    assert.equal(l[2].code, 'kod');
    assert.equal(l[2].signature, '{"alg":"ed25519"}');
    assert.equal(l[2].path, path.join(root, 'tr.ornek.klasor'));
    assert.deepEqual(plugfs.listPlugins(fs, path.join(root, 'yok')), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('plugins.cjs: kurulum kimlikten türetilen klasöre, güncelleme yerinde; geçersiz istekler reddedilir', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-plug-'));
  try {
    const p = plugfs.installPlugin(fs, root, { id: 'tr.ornek.klasor', manifest: man(), code: 'v1' });
    assert.equal(p, path.join(root, 'tr.ornek.klasor'));
    assert.equal(fs.readFileSync(path.join(p, 'main.js'), 'utf8'), 'v1');
    plugfs.installPlugin(fs, root, { id: 'tr.ornek.klasor', manifest: man({ main: 'giris.js' }), code: 'v2' });
    assert.equal(fs.readFileSync(path.join(p, 'giris.js'), 'utf8'), 'v2');
    assert.equal(fs.existsSync(path.join(p, 'main.js')), false); // eski sürüm tümüyle değişti
    assert.deepEqual(fs.readdirSync(root), ['tr.ornek.klasor']); // geçici / yedek klasör kalmadı
    assert.throws(() => plugfs.installPlugin(fs, root, { id: '../kotu', manifest: man({ id: '../kotu' }), code: 'x' }), /kimliği/);
    assert.throws(() => plugfs.installPlugin(fs, root, { id: 'tr.ornek.baska', manifest: man(), code: 'x' }), /uyuşmuyor/);
    assert.throws(() => plugfs.installPlugin(fs, root, { id: 'tr.ornek.klasor', manifest: man({ main: '..\\x.js' }), code: 'x' }), /main/);
    assert.throws(() => plugfs.installPlugin(fs, root, { id: 'tr.ornek.klasor', manifest: man({ main: 'manifest.json' }), code: 'x' }), /main/);
    assert.throws(() => plugfs.installPlugin(fs, root, { id: 'tr.ornek.klasor', manifest: man(), code: 'x'.repeat(plugfs.LIM.code + 1) }), /büyük/);
    assert.throws(() => plugfs.installPlugin(fs, root, null), /Geçersiz/);
    // kaldırma: yalnız kök altındaki klasör adı
    assert.throws(() => plugfs.removePlugin(fs, root, '..'), /Geçersiz/);
    assert.throws(() => plugfs.removePlugin(fs, root, 'a/b'), /Geçersiz/);
    assert.throws(() => plugfs.removePlugin(fs, root, '..\\x'), /Geçersiz/);
    assert.equal(plugfs.removePlugin(fs, root, 'yok'), false);
    assert.equal(plugfs.removePlugin(fs, root, 'tr.ornek.klasor'), true);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

function loadMain(tmp) {
  const handlers = {};
  const ctl = { response: 1, msgs: [], opened: [] };
  const fake = {
    app: { isPackaged: false, getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => false, quit() {}, on() {}, whenReady: () => new Promise(() => {}) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: (n, f) => { handlers[n] = f; }, on() {} },
    dialog: { showMessageBox: async (_w, o) => { ctl.msgs.push(o); return { response: ctl.response }; }, showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    BrowserWindow: function () {}, shell: { openPath: async (p) => { ctl.opened.push(p); return ''; } }, Menu: { setApplicationMenu() {} }, net: {},
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  return { handlers, ctl };
}

test('IPC: kurulum ve kaldırma ana süreçte onay ister; iptalde diske dokunulmaz; listeleme ve doğrulama', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-plugipc-'));
  try {
    const { handlers, ctl } = loadMain(tmp);
    const root = path.join(tmp, 'userData', 'plugins');
    const req = { id: 'tr.ornek.klasor', manifest: man(), code: 'kod' };
    ctl.response = 1; // İptal
    assert.deepEqual(await handlers['plugins-install']({}, req), { ok: false, canceled: true });
    assert.equal(fs.existsSync(path.join(root, 'tr.ornek.klasor')), false);
    assert.match(ctl.msgs[0].message, /kurulsun mu/);
    ctl.response = 0; // Kur
    const r = await handlers['plugins-install']({}, req);
    assert.equal(r.ok, true);
    assert.equal(r.path, path.join(root, 'tr.ornek.klasor'));
    assert.match((await handlers['plugins-install']({}, req)) && ctl.msgs.at(-1).message, /güncellensin/);
    // geçersiz istek pencere açmadan reddedilir
    const n = ctl.msgs.length;
    assert.equal((await handlers['plugins-install']({}, { id: '../x', manifest: '{}', code: '' })).ok, false);
    assert.equal(ctl.msgs.length, n);
    const l = await handlers['plugins-list']({});
    assert.equal(l.root, root);
    assert.deepEqual(l.plugins.map((p) => p.dir), ['tr.ornek.klasor']);
    // kaldırma: yol dışı ad reddedilir, iptal edilirse silinmez
    assert.equal((await handlers['plugins-remove']({}, '../userData')).ok, false);
    assert.equal((await handlers['plugins-remove']({}, path.join(root, 'tr.ornek.klasor'))).ok, false); // tam yol kabul edilmez
    ctl.response = 1;
    assert.equal((await handlers['plugins-remove']({}, 'tr.ornek.klasor', 'Klasör')).canceled, true);
    assert.ok(fs.existsSync(path.join(root, 'tr.ornek.klasor')));
    ctl.response = 0;
    assert.equal((await handlers['plugins-remove']({}, 'tr.ornek.klasor', 'Klasör')).ok, true);
    assert.equal(fs.existsSync(path.join(root, 'tr.ornek.klasor')), false);
    // imza doğrulama
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
    const msg = Buffer.from('VOLTCAD-PLUGIN-v1\n{}\nabc');
    const sig = crypto.sign(null, msg, privateKey).toString('base64');
    assert.equal(await handlers['plugins-verify']({}, { message: msg.toString('base64'), signature: sig, publicKey: raw }), true);
    assert.equal(await handlers['plugins-verify']({}, { message: Buffer.from('x').toString('base64'), signature: sig, publicKey: raw }), false);
    await handlers['plugins-reveal']({});
    assert.deepEqual(ctl.opened, [root]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
