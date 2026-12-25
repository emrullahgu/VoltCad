// rc5 denemesi: temiz bir açılışta süreç vardı ama sayfa gelmedi (yeniden üretilemedi). Görülen sessiz yollar: açılış hatası penceresiz
// süreç bırakıyordu; yüklenemeyen sayfa ve bir an okunamayan dosya yeniden denenmiyordu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function start({ windowError = null, fetchFails = 0 } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-acilis-')), log = { quit: 0, boxes: [], loads: 0, fetches: 0 }, wc = {};
  let handler;
  const win = { loadURL() { log.loads++; }, on() {}, isDestroyed: () => false, setTitle() {}, webContents: { on: (n, f) => { wc[n] = f; }, setWindowOpenHandler() {}, send() {} } };
  const fake = {
    app: { isPackaged: false, getPath: () => tmp, requestSingleInstanceLock: () => true, quit() { log.quit++; }, on() {}, whenReady: () => Promise.resolve() },
    protocol: { registerSchemesAsPrivileged() {}, handle: (_s, f) => { handler = f; } }, ipcMain: { handle() {}, on() {} },
    dialog: { showErrorBox() {}, showMessageBox: async (o) => { log.boxes.push(o); return { response: 0 }; } },
    BrowserWindow: function () { if (windowError) throw windowError; return win; }, shell: {}, Menu: { setApplicationMenu() {} },
    net: { fetch: async () => { log.fetches++; if (log.fetches <= fetchFails) throw new Error('EBUSY'); return new Response('<html>'); } },
  };
  const orig = Module._load, err = console.error;
  console.error = () => {};
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); await wait(40); } finally { Module._load = orig; }
  return { log, wc, tmp, handler: () => handler, done: () => { console.error = err; fs.rmSync(tmp, { recursive: true, force: true }); } };
}

test('pencere açılmadan hata olursa günlüğe yazılır, gösterilir ve süreç kapanır', async () => {
  const M = await start({ windowError: new Error('pencere kurulamadı') });
  try {
    assert.equal(M.log.boxes.length, 1); assert.equal(M.log.quit, 1);
    assert.match(fs.readFileSync(path.join(M.tmp, 'hata.log'), 'utf8'), /pencere kurulamadı/);
  } finally { M.done(); }
});
test('sayfa yüklenemezse yeniden denenir; iptal edilen gezinme ve alt çerçeve sayılmaz', async () => {
  const M = await start();
  try {
    assert.equal(M.log.loads, 1); assert.equal(M.log.quit, 0);
    M.wc['did-fail-load']({}, -3, 'ABORTED', '', true); M.wc['did-fail-load']({}, -6, 'X', '', false);
    await wait(1100); assert.equal(M.log.loads, 1);
    M.wc['did-fail-load']({}, -6, 'FILE_NOT_FOUND', '', true);
    await wait(1100); assert.equal(M.log.loads, 2);
  } finally { M.done(); }
});
test('bir an okunamayan program dosyası 404 olmaz', async () => {
  const M = await start({ fetchFails: 2 });
  try {
    const dist = path.join(path.dirname(require.resolve('../electron/main.cjs')), '..', 'dist'), f = path.join(dist, 'index.html'), ex = fs.existsSync;
    fs.existsSync = (p) => (path.resolve(String(p)) === path.resolve(f) ? true : ex(p)); // dist derlenmemiş olabilir
    try { assert.equal((await M.handler()({ url: 'app://local/index.html' })).status, 200); } finally { fs.existsSync = ex; }
    assert.equal(M.log.fetches, 3);
  } finally { M.done(); }
});
