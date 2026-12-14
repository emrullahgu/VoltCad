// Ad alanlı IPC düzeni (electron/ipc/_hub.cjs): sahte ipcMain ile kayıtsız ad alanı / yöntem, şema dışı yük, gönderen
// denetimi; electron/ipc/*.cjs yükleyicisi; main.cjs'in mevcut düz kanalları değişmeden kaydettiği. docs/features/privacy.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './_env.js';

const require = createRequire(import.meta.url);
const { createHub, validate } = require('../electron/ipc/_hub.cjs');
const egress = require('../electron/ipc/egress.cjs');
const HERE = path.dirname(fileURLToPath(import.meta.url));

function fakeIpcMain() {
  const handlers = {};
  return { handlers, handle: (ch, fn) => { handlers[ch] = fn; }, on() {} };
}
const APP = { senderFrame: { url: 'app://local/index.html' } };
const EVIL = { senderFrame: { url: 'https://evil.example/' } };

function demoHub(opts = {}) {
  const ipc = fakeIpcMain();
  const sent = [];
  const hub = createHub(ipc, { tag: 'ctx' }, { send: (ch, d) => sent.push([ch, d]), log: () => {}, ...opts });
  hub.use({
    ns: 'demo',
    register(api, ctx) {
      api.handle('echo', { type: 'object', required: ['s'], props: { s: { type: 'string', maxLength: 10 }, n: { type: 'integer', min: 0, max: 5 }, b: { type: ['bytes', 'null'], maxLength: 4 } } }, async (p) => ({ ...p, ctx: ctx.tag }));
      api.handle('noarg', null, async (p) => p);
      api.handle('boom', null, async () => { throw Object.assign(new Error('patladı'), { code: 'X' }); });
      api.handle('ping', { type: 'null' }, async () => { api.emit('pong', { ok: 1 }); return 'p'; });
    },
  });
  hub.attach();
  return { ipc, hub, sent };
}

test('kayıtlı yöntem: zarf {ok, value}; bağlam modüle verilir', async () => {
  const { ipc } = demoHub();
  const call = ipc.handlers['vc:call'];
  assert.equal(typeof call, 'function', "tek kanal 'vc:call'");
  assert.deepEqual(await call(APP, 'demo', 'echo', { s: 'merhaba', n: 2 }), { ok: true, value: { s: 'merhaba', n: 2, ctx: 'ctx' } });
  assert.deepEqual(await call(APP, 'demo', 'noarg'), { ok: true, value: null });
  assert.deepEqual(await call(APP, 'demo', 'echo', { s: 'x', b: new Uint8Array([1, 2]) }), { ok: true, value: { s: 'x', b: new Uint8Array([1, 2]), ctx: 'ctx' } });
});

test('kayıtsız ad alanı / yöntem ve şema dışı yük reddedilir; işleyici çalışmaz', async () => {
  let ran = 0;
  const ipc = fakeIpcMain();
  const hub = createHub(ipc, {}, { log: () => {} });
  hub.use({ ns: 'demo', register(api) { api.handle('set', { type: 'object', required: ['v'], props: { v: { type: 'string', enum: ['a', 'b'] } } }, async () => { ran++; return true; }); } });
  hub.attach();
  const call = ipc.handlers['vc:call'];
  const bad = async (...a) => { const r = await call(APP, ...a); assert.equal(r.ok, false, JSON.stringify(a)); return r.code; };
  assert.equal(await bad('yok', 'set', { v: 'a' }), 'NO_NS');
  assert.equal(await bad('__proto__', 'set', { v: 'a' }), 'NO_NS');
  assert.equal(await bad(42, 'set', { v: 'a' }), 'NO_NS');
  assert.equal(await bad('demo', 'yok', { v: 'a' }), 'NO_METHOD');
  assert.equal(await bad('demo', 'constructor', { v: 'a' }), 'NO_METHOD');
  assert.equal(await bad('demo', 'set', { v: 'c' }), 'SCHEMA');            // enum dışı
  assert.equal(await bad('demo', 'set', {}), 'SCHEMA');                    // zorunlu alan eksik
  assert.equal(await bad('demo', 'set', { v: 'a', fazla: 1 }), 'SCHEMA');  // bilinmeyen alan
  assert.equal(await bad('demo', 'set', { v: 1 }), 'SCHEMA');              // tür yanlış
  assert.equal(await bad('demo', 'set', 'a'), 'SCHEMA');                   // nesne değil
  assert.equal(await bad('demo', 'set', ['a']), 'SCHEMA');
  assert.equal(await bad('demo', 'set', null), 'SCHEMA');
  assert.equal(await bad('demo', 'set', JSON.parse('{"v":"a","__proto__":{"x":1}}')), 'SCHEMA');
  assert.equal(ran, 0, 'şema dışı yükte işleyici çalışmamalı');
  const ok = await call(APP, 'demo', 'set', { v: 'b' });
  assert.deepEqual(ok, { ok: true, value: true });
  assert.equal(ran, 1);
  // güvenilmeyen gönderen
  assert.equal((await call(EVIL, 'demo', 'set', { v: 'a' })).code, 'SENDER');
  assert.equal((await call({}, 'demo', 'set', { v: 'a' })).code, 'SENDER');
  assert.equal(ran, 1);
});

test('şema ayrıntıları, boyut sınırı, işleyici hatası, olay gönderimi', async () => {
  const { ipc, sent } = demoHub();
  const call = ipc.handlers['vc:call'];
  assert.equal((await call(APP, 'demo', 'echo', { s: 'x'.repeat(11) })).code, 'SCHEMA');
  assert.equal((await call(APP, 'demo', 'echo', { s: 'x', n: 1.5 })).code, 'SCHEMA');
  assert.equal((await call(APP, 'demo', 'echo', { s: 'x', n: 6 })).code, 'SCHEMA');
  assert.equal((await call(APP, 'demo', 'echo', { s: 'x', b: new Uint8Array(5) })).code, 'SCHEMA');
  assert.equal((await call(APP, 'demo', 'noarg', { a: 1 })).code, 'SCHEMA', 'şemasız yöntem yalnız boş yük alır');
  const big = await call(APP, 'demo', 'echo', { s: 'x', b: new Uint8Array(2 << 20) });
  assert.equal(big.code, 'TOO_BIG');
  const boom = await call(APP, 'demo', 'boom');
  assert.deepEqual(boom, { ok: false, code: 'X', error: 'patladı' });
  await call(APP, 'demo', 'ping', null);
  assert.deepEqual(sent, [['vc:event', { ns: 'demo', event: 'pong', data: { ok: 1 } }]]);
  assert.equal(validate({ type: 'array', maxItems: 2, items: { type: 'string' } }, ['a', 'b', 'c']), 'yük: çok fazla öğe');
  assert.equal(validate({ type: 'object', additional: { type: 'string' } }, { a: 'x', b: 'y' }), null);
  assert.match(validate({ type: 'object', additional: { type: 'string' } }, { a: 1 }), /metin/);
});

test('modül kaydı: geçersiz / yinelenen ad alanı ve yöntem reddedilir', () => {
  const hub = createHub(fakeIpcMain(), {}, { log: () => {} });
  assert.throws(() => hub.use({ ns: 'Kötü Ad', register() {} }));
  assert.throws(() => hub.use({ ns: 'x' }));
  hub.use({ ns: 'x', register(api) { api.handle('a', null, async () => 1); assert.throws(() => api.handle('a', null, async () => 2)); assert.throws(() => api.handle('b-c', null, async () => 2)); } });
  assert.throws(() => hub.use({ ns: 'x', register() {} }), /iki kez/);
  assert.deepEqual(hub.namespaces(), ['x']);
  assert.deepEqual(hub.methods('x'), ['a']);
});

test('electron/ipc/*.cjs yükleyicisi: alt çizgili dosyalar atlanır, bozuk modül diğerlerini durdurmaz', async () => {
  const dir = tmpDir('vc-ipc-');
  fs.writeFileSync(path.join(dir, '_yardimci.cjs'), 'module.exports = { ns: "gizli", register() {} };');
  fs.writeFileSync(path.join(dir, 'aa.cjs'), 'module.exports = { ns: "aa", register(api) { api.handle("hi", null, async () => "aa") } };');
  fs.writeFileSync(path.join(dir, 'bozuk.cjs'), 'module.exports = { ns: "BOZUK" };');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  const logs = [];
  const ipc = fakeIpcMain();
  const hub = createHub(ipc, {}, { log: (...a) => logs.push(a.join(' ')) });
  assert.deepEqual(hub.loadDir(dir), ['aa']);
  assert.equal(logs.length, 1);
  hub.attach();
  assert.deepEqual(await ipc.handlers['vc:call'](APP, 'aa', 'hi', null), { ok: true, value: 'aa' });
  // depodaki gerçek dizin: egress ad alanı yüklenir
  const real = createHub(fakeIpcMain(), {}, { log: () => {} });
  assert.ok(real.loadDir(path.join(HERE, '..', 'electron', 'ipc')).includes('egress'));
  assert.deepEqual(real.methods('egress').sort(), ['fetch', 'setAllow', 'status']);
});

test('egress ad alanı: şema dışı izin listesi / istek reddedilir', async () => {
  egress._reset();
  const ipc = fakeIpcMain();
  const netCalls = [];
  const hub = createHub(ipc, { net: { fetch: async (u) => { netCalls.push(u); return { status: 200, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) }; } } }, { log: () => {} });
  hub.use(egress);
  hub.attach();
  const call = ipc.handlers['vc:call'];
  assert.equal((await call(APP, 'egress', 'setAllow', { patterns: 'https://a.com' })).code, 'SCHEMA');
  assert.equal((await call(APP, 'egress', 'setAllow', { patterns: [{ pattern: 'https://a.com', x: 1 }] })).code, 'SCHEMA');
  assert.equal((await call(APP, 'egress', 'fetch', { url: 'https://a.com/', method: 'TRACE' })).code, 'SCHEMA');
  assert.equal((await call(APP, 'egress', 'fetch', { url: 'https://a.com/', headers: { a: 1 } })).code, 'SCHEMA');
  assert.equal((await call(APP, 'egress', 'fetch', { url: 'https://a.com/' })).code, 'NOT_ALLOWED', 'izin listesi boşken istek yok');
  assert.equal(netCalls.length, 0);
  assert.deepEqual(await call(APP, 'egress', 'setAllow', { patterns: ['https://a.com'] }), { ok: true, value: { patterns: ['https://a.com'] } });
  const r = await call(APP, 'egress', 'fetch', { url: 'https://a.com/x', method: 'POST', body: 'merhaba', headers: { 'content-type': 'text/plain' } });
  assert.equal(r.ok, true);
  assert.equal(r.value.status, 200);
  assert.deepEqual(netCalls, ['https://a.com/x']);
  assert.deepEqual((await call(APP, 'egress', 'status', null)).value.patterns, ['https://a.com']);
  egress._reset();
});

test('main.cjs: düz kanallar değişmeden kayıtlı, vc:call eklendi; preload köprüsü call/on', () => {
  const handlers = {}, onHandlers = {};
  const noop = () => {};
  const fake = {
    app: { requestSingleInstanceLock: () => false, quit: noop, on: noop, whenReady: () => new Promise(noop), isPackaged: false, getPath: () => tmpDir('vc-ud-') },
    BrowserWindow: function () {}, dialog: {}, shell: {}, Menu: {}, net: {}, session: {},
    protocol: { registerSchemesAsPrivileged: noop, handle: noop },
    ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { onHandlers[n] = f; } },
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  try {
    const p = require.resolve('../electron/main.cjs');
    delete require.cache[p];
    require(p);
  } finally { Module._load = orig; }
  for (const ch of ['open-file', 'open-path', 'save-file', 'print-image', 'lock-acquire', 'lock-release', 'lock-query', 'lock-whohas', 'watch-file', 'check-file', 'reload-file', 'plugins-list', 'plugins-install', 'plugins-remove', 'plugins-verify', 'plugins-reveal', 'vc:call']) {
    assert.equal(typeof handlers[ch], 'function', ch);
  }
  assert.equal(typeof onHandlers['set-state'], 'function');
  assert.equal(typeof onHandlers['i18n:set'], 'function');
  const pre = fs.readFileSync(path.join(HERE, '..', 'electron', 'preload.cjs'), 'utf8');
  assert.match(pre, /call: async \(ns, method, payload\) =>/);
  assert.match(pre, /ipcRenderer\.invoke\('vc:call'/);
  assert.match(pre, /on: \(ns, event, cb\) =>/);
});
