// Ü0 güvenlik acil düzeltmeleri, Electron tarafı (electron/security.cjs + electron/main.cjs; sahte electron modülü)
//   Y-1 gezinme / pencere kilidi · Y-2 IPC gönderen denetimi ve print-image / set-state yük sınırı · O-3 izin işleyicisi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { tmpDir } from './_env.js';
import { APP_FRAME } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const S = require('../electron/security.cjs');
const tick = () => new Promise((r) => setTimeout(r, 5));

/** Olay işleyicilerini toplayan sahte webContents */
function fakeWc(url = 'app://local/index.html') {
  const wc = { ev: {}, openHandler: null, url, sent: [] };
  wc.on = (n, f) => { (wc.ev[n] ||= []).push(f); };
  wc.setWindowOpenHandler = (f) => { wc.openHandler = f; };
  wc.getURL = () => wc.url;
  wc.send = (ch, d) => wc.sent.push([ch, d]);
  /** olay yay; preventDefault çağrıldı mı */
  wc.emit = (n, ...a) => { let prevented = false; const e = { preventDefault: () => { prevented = true; } }; for (const f of wc.ev[n] || []) f(e, ...a); return prevented; };
  return wc;
}

// ---------------------------------------------------------------- saf yardımcılar
test('isAppUrl: yalnız app://local ve altı; benzer adlar ve başka şemalar hayır', () => {
  for (const u of ['app://local', 'app://local/', 'app://local/index.html', 'app://local/docs/a.html#x']) assert.equal(S.isAppUrl(u), true, u);
  for (const u of ['app://localhost/', 'app://local.evil/', 'app://locale/x', 'file:///C:/x.html', 'https://local/', 'about:blank', '', null, 5]) assert.equal(S.isAppUrl(u), false, String(u));
  assert.equal(S.isExternalUrl('https://voltcad.example/yardim'), true);
  assert.equal(S.isExternalUrl('http://x.example/'), true);
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'app://local/', 'ms-settings:', 'smb://a/b', 'kötü']) assert.equal(S.isExternalUrl(u), false, u);
});

test('Y-1 lockWebContents: app://local dışına gezinme engellenir, http/https dış tarayıcıya gider, webview eklenemez', () => {
  const opened = [];
  const wc = fakeWc();
  assert.equal(S.lockWebContents(wc, { openExternal: (u) => { opened.push(u); } }), true);
  assert.equal(S.lockWebContents(wc, { openExternal: () => {} }), false, 'ikinci kez kilitlenmez (işleyiciler çoğalmaz)');
  assert.equal(wc.emit('will-navigate', 'app://local/index.html'), false, 'uygulama içi gezinme serbest');
  assert.equal(wc.emit('will-navigate', 'file:///C:/Users/a/Downloads/kotu.html'), true, 'bırakılan HTML dosyasına gezinme yok');
  assert.equal(wc.emit('will-navigate', 'javascript:alert(1)'), true);
  assert.equal(wc.emit('will-redirect', 'https://saldirgan.example/'), true);
  assert.equal(wc.emit('will-navigate', 'https://voltcad.example/yardim'), true);
  assert.deepEqual(opened, ['https://saldirgan.example/', 'https://voltcad.example/yardim'], 'yalnız http/https dış tarayıcıda');
  // Electron yeni sürümlerinde url olay nesnesinde de gelir
  let prevented = false;
  for (const f of wc.ev['will-navigate']) f({ url: 'file:///x.svg', preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(wc.emit('will-attach-webview', {}, {}), true, '<webview> eklenemez');
});

test('Y-1 window.open: her adres reddedilir (preload devralan çocuk pencere yok); http/https dış tarayıcıda', () => {
  const opened = [];
  const wc = fakeWc();
  S.lockWebContents(wc, { openExternal: (u) => opened.push(u) });
  for (const url of ['about:blank', '', 'app://local/index.html', 'file:///C:/x.html', 'blob:app://local/1', 'https://ornek.example/a']) {
    assert.deepEqual(wc.openHandler({ url }), { action: 'deny' }, url);
  }
  assert.deepEqual(opened, ['https://ornek.example/a']);
  // openExternal hata verse de işleyici çökmez
  const wc2 = fakeWc();
  S.lockWebContents(wc2, { openExternal: () => { throw new Error('yok'); } });
  assert.deepEqual(wc2.openHandler({ url: 'https://x.example/' }), { action: 'deny' });
  const wc3 = fakeWc();
  S.lockWebContents(wc3, { openExternal: () => Promise.reject(new Error('yok')) });
  assert.equal(wc3.emit('will-navigate', 'https://x.example/'), true);
});

test('Y-1 installAppGuards: sonradan oluşan her webContents kilitlenir', () => {
  const ev = {};
  assert.equal(S.installAppGuards({ on: (n, f) => { ev[n] = f; } }), true);
  const wc = fakeWc('about:blank');
  ev['web-contents-created']({}, wc);
  assert.equal(wc.emit('will-navigate', 'file:///x.html'), true);
  assert.deepEqual(wc.openHandler({ url: 'about:blank' }), { action: 'deny' });
  assert.equal(S.installAppGuards(null), false);
});

test('Y-2 isTrustedSender: ana pencerenin app://local/ üst çerçevesi; iframe, başka pencere ve başka köken hayır', () => {
  const main = fakeWc(), other = fakeWc();
  const win = { webContents: main, isDestroyed: () => false };
  const getWin = () => win;
  assert.equal(S.isTrustedSender({ sender: main, senderFrame: APP_FRAME }, getWin), true);
  assert.equal(S.isTrustedSender({ sender: main, senderFrame: { url: 'app://local/index.html', parent: { url: 'app://local/index.html' } } }, getWin), false, 'alt çerçeve');
  assert.equal(S.isTrustedSender({ sender: main, senderFrame: { url: 'file:///C:/x.html', parent: null } }, getWin), false, 'başka köken');
  assert.equal(S.isTrustedSender({ sender: other, senderFrame: APP_FRAME }, getWin), false, 'başka webContents');
  assert.equal(S.isTrustedSender({ sender: main }, getWin), false, 'çerçeve bilgisi yok');
  assert.equal(S.isTrustedSender({ sender: main, senderFrame: null }, getWin), false);
  assert.equal(S.isTrustedSender(null, getWin), false);
  assert.equal(S.isTrustedSender({ sender: main, get senderFrame() { throw new Error('çerçeve gitti'); } }, getWin), false);
  // pencere yok / kapanmış: yalnız çerçeve denetimi
  assert.equal(S.isTrustedSender({ senderFrame: APP_FRAME }, () => null), true);
  assert.equal(S.isTrustedSender({ sender: other, senderFrame: APP_FRAME }, () => ({ webContents: main, isDestroyed: () => true })), true);
});

test('Y-2 guardIpc: handle güvenilmeyen gönderende reddeder, on yok sayar; .raw asıl ipcMain', async () => {
  const h = {}, o = {}, logs = [];
  const raw = { handle: (n, f) => { h[n] = f; }, on: (n, f) => { o[n] = f; } };
  const main = fakeWc();
  const ipc = S.guardIpc(raw, { getWin: () => ({ webContents: main }), log: (...a) => logs.push(a.join(' ')) });
  assert.equal(ipc.raw, raw);
  let got = null;
  ipc.handle('open-path', async (_e, p) => `okundu:${p}`);
  ipc.on('set-state', (_e, s) => { got = s; });
  const good = { sender: main, senderFrame: APP_FRAME };
  const iframe = { sender: main, senderFrame: { url: 'app://local/index.html', parent: {} } };
  assert.equal(await h['open-path'](good, 'a.dxf'), 'okundu:a.dxf');
  await assert.rejects(h['open-path'](iframe, 'a.dxf'), new RegExp(S.SENDER_ERROR));
  await assert.rejects(h['open-path']({ sender: fakeWc(), senderFrame: APP_FRAME }, 'a.dxf'), /güvenilmeyen/);
  o['set-state'](iframe, { dirty: true });
  assert.equal(got, null);
  o['set-state'](good, { dirty: true });
  assert.deepEqual(got, { dirty: true });
  assert.equal(logs.length, 3);
});

test('Y-2 printPayload: yalnız base64 PNG/JPEG/WebP data adresi; boyut sınırı; başlık temizlenir', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.deepEqual(S.printPayload({ dataUrl: png, title: 'Pano <A1> & "B"' }), { dataUrl: png, title: 'Pano A1  B' });
  assert.equal(S.printPayload({ dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', title: 5 }).title, '5');
  assert.equal(S.printPayload({ dataUrl: 'data:image/webp;base64,UklGR', title: null }).title, 'VoltCAD');
  for (const bad of [
    'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGgxPg==', 'javascript:alert(1)', 'file:///C:/x.png',
    'data:image/png;base64,AAA" onerror="alert(1)', 'data:image/png,<svg>', 'https://x.example/a.png', 'data:image/png;base64,',
  ]) assert.equal(S.printPayload({ dataUrl: bad, title: 'x' }), null, bad);
  assert.equal(S.printPayload(null), null);
  assert.equal(S.printPayload('data:image/png;base64,AAAA'), null);
  assert.equal(S.printPayload({ dataUrl: 'data:image/png;base64,' + 'A'.repeat(S.PRINT_MAX_BYTES) }), null, 'boyut sınırı');
  const html = S.printHtml(S.printPayload({ dataUrl: png, title: '</title><script>x</script>' }));
  assert.ok(!/<script/i.test(html));
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src 'none'/);
});

test('Y-2 statePatch: yalnız {dirty: mantıksal, title: metin}', () => {
  assert.deepEqual(S.statePatch({ dirty: true, title: 'a.dxf', evil: 1, __proto__: { x: 1 } }), { dirty: true, title: 'a.dxf' });
  assert.deepEqual(S.statePatch({ ask: true }), { ask: true }); assert.deepEqual(S.statePatch({ ask: 1 }), {}); // Ü5.9
  assert.deepEqual(S.statePatch({ dirty: 'evet', title: 7 }), {});
  assert.deepEqual(S.statePatch(null), {});
  assert.deepEqual(S.statePatch([1]), {});
  assert.equal(S.statePatch({ title: 'x'.repeat(1000) }).title.length, 300);
  assert.equal(S.statePatch({ title: 'a\nb' }).title, 'a b');
});

test('O-3 izin işleyicisi: varsayılan ret; uygulamaya yalnız panoya yazma ve tam ekran', () => {
  const ses = {};
  ses.setPermissionRequestHandler = (f) => { ses.req = f; };
  ses.setPermissionCheckHandler = (f) => { ses.check = f; };
  ses.setDevicePermissionHandler = (f) => { ses.dev = f; };
  assert.equal(S.installPermissionHandlers(ses), true);
  const app = fakeWc(), foreign = fakeWc('https://kotu.example/');
  const ask = (wc, perm, details = {}) => { let r; ses.req(wc, perm, (v) => { r = v; }, details); return r; };
  for (const p of ['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'pointerLock', 'openExternal', 'display-capture', 'clipboard-read', 'idle-detection', 'window-management', 'hid', 'serial', 'usb', 'unknown']) {
    assert.equal(ask(app, p, { requestingUrl: 'app://local/index.html' }), false, p);
  }
  assert.equal(ask(app, 'clipboard-sanitized-write', { requestingUrl: 'app://local/index.html' }), true);
  assert.equal(ask(app, 'fullscreen'), true, 'requestingUrl yoksa webContents adresi');
  assert.equal(ask(foreign, 'clipboard-sanitized-write'), false, 'başka köken');
  assert.equal(ask(app, 'clipboard-sanitized-write', { requestingUrl: 'file:///x.html' }), false);
  assert.equal(ses.check(app, 'media', 'app://local', {}), false);
  assert.equal(ses.check(app, 'clipboard-sanitized-write', 'app://local', {}), true);
  assert.equal(ses.check(foreign, 'clipboard-sanitized-write', 'https://kotu.example', {}), false);
  assert.equal(ses.dev({ deviceType: 'hid' }), false);
  // hatalı geri çağırma: yine ret
  let last;
  ses.req(app, 'media', (v) => { last = v; if (v) throw new Error('x'); }, null);
  assert.equal(last, false);
  assert.equal(S.installPermissionHandlers(null), false);
  assert.equal(S.installPermissionHandlers({}), false);
});

// ---------------------------------------------------------------- electron/main.cjs ile birlikte (sahte electron)
function loadMain(tmp) {
  const handlers = {}, ons = {}, appEvents = {}, windows = [], printed = [], external = [];
  const ses = { webRequest: { onBeforeRequest() {} } };
  ses.setPermissionRequestHandler = (f) => { ses.req = f; };
  ses.setPermissionCheckHandler = (f) => { ses.check = f; };
  ses.setDevicePermissionHandler = (f) => { ses.dev = f; };
  function FakeWindow(opts) {
    const wc = fakeWc('app://local/index.html');
    wc.print = (_o, cb) => { printed.push(w); cb?.(true); };
    const w = { opts, wc, webContents: wc, events: {}, urls: [], loadURL: async (u) => { w.urls.push(u); }, loadFile: async (f) => { w.urls.push(fs.readFileSync(f, 'utf8')); w.file = f; }, on: (ev, f) => { w.events[ev] = f; }, isDestroyed: () => false, setTitle: (s) => { w.title = s; }, isMinimized: () => false, close() { w.closed = true; } };
    windows.push(w);
    return w;
  }
  let ready;
  const readyP = new Promise((r) => { ready = r; });
  const fake = {
    app: { isPackaged: true, getName: () => 'VoltCAD Viewer', getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true, quit() {}, on: (n, f) => { appEvents[n] = f; }, whenReady: () => readyP },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { ons[n] = f; } },
    dialog: { showErrorBox() {}, showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 1 }) },
    BrowserWindow: FakeWindow, shell: { openExternal: async (u) => { external.push(u); } }, net: {}, session: { defaultSession: ses },
    Menu: { setApplicationMenu() {}, buildFromTemplate: (t) => ({ t }) },
  };
  const orig = Module._load, origWarn = console.warn;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  const quiet = async (fn) => { console.warn = () => {}; try { return await fn(); } finally { console.warn = origWarn; } };
  return { handlers, ons, appEvents, windows, printed, external, ses, start: async () => { ready(); await tick(); }, quiet };
}

test('main.cjs: ana pencere kilitli, sonraki webContents kilitlenir, izin işleyicisi kurulu (Y-1, O-3)', async () => {
  const M = loadMain(tmpDir('vc-sec-'));
  await M.start();
  const w = M.windows[0];
  assert.ok(w, 'pencere açıldı');
  assert.equal(w.opts.webPreferences.contextIsolation, true);
  assert.equal(w.opts.webPreferences.sandbox, true);
  assert.equal(w.opts.webPreferences.nodeIntegration, false);
  // kenar çubuğuna bırakılan HTML/SVG: gezinme yok (preload'lu file:// sayfası açılmaz)
  assert.equal(w.wc.emit('will-navigate', 'file:///C:/Users/a/Downloads/fatura.html'), true);
  assert.equal(w.wc.emit('will-navigate', 'app://local/index.html'), false);
  assert.deepEqual(w.wc.openHandler({ url: 'about:blank' }), { action: 'deny' }, 'window.open preload devralan pencere açmaz');
  assert.deepEqual(w.wc.openHandler({ url: 'https://voltcad.example/' }), { action: 'deny' });
  await tick();
  assert.deepEqual(M.external, ['https://voltcad.example/']);
  assert.equal(typeof M.appEvents['web-contents-created'], 'function');
  const child = fakeWc('about:blank');
  M.appEvents['web-contents-created']({}, child);
  assert.equal(child.emit('will-navigate', 'file:///x.html'), true);
  // O-3: kamera / mikrofon sessizce açılamaz
  let r;
  M.ses.req(w.wc, 'media', (v) => { r = v; }, { requestingUrl: 'app://local/index.html', mediaTypes: ['video', 'audio'] });
  assert.equal(r, false);
  assert.equal(M.ses.check(w.wc, 'geolocation', 'app://local', {}), false);
});

test('main.cjs: düz IPC kanalları yalnız ana pencerenin uygulama çerçevesinden (Y-2)', async () => {
  const tmp = tmpDir('vc-sec-');
  const M = loadMain(tmp);
  await M.start();
  const w = M.windows[0];
  const good = { sender: w.wc, senderFrame: APP_FRAME };
  const iframe = { sender: w.wc, senderFrame: { url: 'app://local/index.html', parent: { url: 'app://local/index.html' } } };
  const fileFrame = { sender: w.wc, senderFrame: { url: 'file:///C:/Users/a/Downloads/fatura.html', parent: null } };
  const otherWin = { sender: fakeWc(), senderFrame: APP_FRAME };
  // sessizce yazma / okuma kanalları: güvenilmeyen gönderen reddedilir (işleyici hiç çalışmaz)
  for (const ch of ['open-file', 'open-path', 'save-file', 'print-image', 'lock-acquire', 'lock-release', 'lock-query', 'lock-whohas', 'watch-file', 'check-file', 'reload-file', 'plugins-list', 'plugins-install', 'plugins-remove', 'plugins-verify', 'plugins-reveal']) {
    assert.equal(typeof M.handlers[ch], 'function', ch);
    for (const ev of [iframe, fileFrame, otherWin, {}]) await M.quiet(() => assert.rejects(M.handlers[ch](ev, null), /güvenilmeyen gönderen/, ch));
  }
  // güvenilir gönderen: normal davranış (güvenilmeyen yol okunmaz → null)
  assert.equal(await M.handlers['open-path'](good, path.join(tmp, 'yok.dxf')), null);
  // 'on' kanalları: yok sayılır
  M.ons['set-state'](fileFrame, { title: 'ele geçirildi' });
  assert.equal(w.title, undefined);
  M.ons['set-state'](good, { title: 'pano.dxf — VoltCAD', dirty: 'evet', x: 1 });
  assert.equal(w.title, 'pano.dxf — VoltCAD');
  M.ons['renderer-ready'](iframe); // alt çerçeve hazır diyemez
  // ad alanlı köprü: aynı denetim (zarf SENDER)
  const vc = M.handlers['vc:call'];
  assert.equal(typeof vc, 'function');
  assert.equal((await vc(iframe, 'egress', 'status', null)).code, 'SENDER');
  assert.equal((await vc(otherWin, 'egress', 'status', null)).code, 'SENDER');
});

test('main.cjs: print-image yalnız resim data adresi kabul eder; yazdırma penceresi betiksiz ve kilitli (Y-2)', async () => {
  const M = loadMain(tmpDir('vc-sec-'));
  await M.start();
  const w = M.windows[0];
  const good = { sender: w.wc, senderFrame: APP_FRAME };
  for (const dataUrl of ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,AA" onerror="x']) {
    await assert.rejects(M.handlers['print-image'](good, { dataUrl, title: 'x' }), /Yazdırma görüntüsü hazırlanamadı\. PLOT penceresinde "VoltCAD PDF" aygıtını seçip PDF olarak kaydedin\./, dataUrl);
  }
  await assert.rejects(M.handlers['print-image'](good, null), /görüntüsü hazırlanamadı/);
  assert.equal(M.windows.length, 1, 'geçersiz yükte pencere açılmaz');
  await M.handlers['print-image'](good, { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', title: '<b>Pano</b>' });
  const pw = M.windows[1];
  assert.equal(pw.opts.show, false);
  assert.equal(pw.opts.webPreferences.javascript, false);
  assert.equal(pw.opts.webPreferences.sandbox, true);
  assert.equal(pw.wc.emit('will-navigate', 'file:///x'), true, 'yazdırma penceresi de kilitli');
  const html = pw.urls[0];
  assert.ok(pw.closed && !fs.existsSync(pw.file), 'gizli pencere ve geçici dosya kalmaz');
  assert.match(html, /<title>bPano\/b<\/title>/);
  assert.ok(!/<b>/.test(html));
  assert.deepEqual(M.printed, [pw]);
});

test('kaynak: main.cjs düz kanalları sarmalayıcıdan kaydeder, hub ham ipcMain + aynı gönderen denetimiyle', () => {
  const src = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  assert.match(src, /ipcMain: rawIpcMain/);
  assert.match(src, /const ipcMain = sec\.guardIpc\(rawIpcMain/);
  assert.equal((src.match(/rawIpcMain/g) || []).length, 2, 'ham ipcMain yalnız sarmalayıcıya verilir');
  assert.match(src, /createHub\(ipcMain\.raw, [^\n]*isTrustedSender: \(e\) => sec\.isTrustedSender\(e, \(\) => win\)/);
  assert.ok(!/action: 'allow'/.test(src), "window.open 'allow' yok");
  assert.match(src, /sec\.installPermissionHandlers\(session\.defaultSession\)/);
});
