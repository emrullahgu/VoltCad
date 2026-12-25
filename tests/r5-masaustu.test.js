// Masaüstü: pencere yerleşimi, çoklu dosya açma, okuma / yazma hataları, bütün sekmelerin izlenmesi, çöken arayüz süreci.
// Ayrıntı: docs/features/masaustu.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const W = require('../electron/winstate.cjs'), IO = require('../electron/fileio.cjs'), S = require('../electron/savesafe.cjs'), V = require('../electron/vclock.cjs'), P = require('../electron/platform.cjs');
const { createWatcher } = require('../electron/filewatch.cjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await wait(15); } return fn(); };
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-r5-'));
const err = (code) => Object.assign(new Error(code), { code });

// ---------- pencere yerleşimi ----------
const D1 = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const D2 = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
test('pencere: ikinci ekrandaki yer ve büyütülmüş durum korunur; ekran yoksa görünür yere taşınır', () => {
  const b = { x: 2100, y: 80, width: 1500, height: 1000 };
  assert.deepEqual(W.placeWindow({ bounds: b, maximized: true }, [D1, D2]), { ...b, maximized: true, fullscreen: false });
  const r = W.placeWindow({ bounds: b, display: { id: 2, bounds: D2.bounds } }, [D1]); // ikinci ekran çıkarıldı
  assert.ok(W.titleVisible(r, D1.workArea));
  assert.deepEqual([r.width, r.height], [1500, 1000]);
  // başlık çubuğu ekranın üstünde kalan pencere tutulamaz
  assert.ok(W.placeWindow({ bounds: { x: 100, y: -500, width: 1200, height: 900 } }, [D1]).y >= 0);
  // büyütülmüş pencere başka ekrana geçirilmiş: olağan sınırlar birincide kalsa da o ekranda açılır
  const m = W.placeWindow({ bounds: { x: 50, y: 50, width: 1200, height: 800 }, maximized: true, display: { id: 9, bounds: D2.bounds } }, [D1, D2]);
  assert.ok(W.titleVisible(m, D2.workArea));
});
test('pencere: ilk açılış, küçük ekran, bozuk kayıt', () => {
  const small = { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 680 } };
  for (const saved of [null, {}, { bounds: { x: NaN } }, { bounds: { x: 1, y: 1, width: -5, height: 2 } }, { bounds: 'x' }]) {
    const r = W.placeWindow(saved, [small]);
    assert.deepEqual([r.x, r.y, r.width, r.height, r.maximized], [0, 0, 1280, 680, false]);
  }
  assert.equal(W.placeWindow({ bounds: { x: 0, y: 0, width: 3000, height: 2000 } }, [small]).width, 1280);
  assert.deepEqual(W.placeWindow(null, []), { width: 1400, height: 900, maximized: false, fullscreen: false });
  const dir = tmpDir();
  assert.equal(W.read(fs, dir), null);
  fs.writeFileSync(path.join(dir, W.FILE), '{bozuk'); assert.equal(W.read(fs, dir), null);
  assert.ok(W.write(fs, dir, { bounds: D1.bounds })); assert.deepEqual(W.read(fs, dir), { bounds: D1.bounds });
  assert.deepEqual(fs.readdirSync(dir), [W.FILE]);
});

// ---------- hata iletileri ----------
test('okuma: geçici kilitte yeniden dener; kalıcı hatada anlaşılır ileti ve kod', async () => {
  let n = 0;
  const f = await IO.readFileFor('/a/pano ı.dxf', { pause: 1, fsp: { readFile: async () => { if (++n < 3) throw err('EBUSY'); return Buffer.from('tamam'); } } });
  assert.equal(Buffer.from(f.data).toString(), 'tamam'); assert.equal(f.name, 'pano ı.dxf');
  await assert.rejects(IO.readFileFor('/a/b.dwg', { pause: 1, fsp: { readFile: async () => { throw err('EBUSY'); } } }), (e) => e.code === 'EBUSY' && /başka bir program/.test(e.message));
  await assert.rejects(IO.readFileFor(path.join(tmpDir(), 'yok.dwg')), (e) => e.code === 'ENOENT' && /bulunamadı/.test(e.message));
  for (const c of ['ENOSPC', 'EROFS', 'EACCES', 'READONLY', 'ETIMEDOUT', 'UNKNOWN', 'EMFILE', 'EISDIR', 'ENAMETOOLONG']) assert.doesNotMatch(IO.explain(err(c), { write: true }), new RegExp(c), c);
  assert.equal(IO.explain(new Error('özel')), 'özel');
});
test('salt okunur işaretli dosyanın üzerine yazılmaz; yarım kalan yerinde kopyalama eski içeriği geri koyar', () => {
  const dir = tmpDir(), f = path.join(dir, 'ro.dxf');
  fs.writeFileSync(f, 'eski'); fs.chmodSync(f, 0o444);
  assert.equal(IO.writable(fs, f), false);
  assert.throws(() => S.safeWrite(fs, f, 'yeni'), (e) => e.code === 'READONLY');
  assert.equal(fs.readFileSync(f, 'utf8'), 'eski');
  assert.deepEqual(fs.readdirSync(dir), ['ro.dxf']);
  fs.chmodSync(f, 0o644); assert.equal(IO.writable(fs, f), true); assert.equal(IO.writable(fs, path.join(dir, 'yok')), true);
  // yeniden adlandırma reddediliyor, yerinde kopya yarıda doluyor
  for (const backup of [true, false]) {
    let copies = 0;
    const bad = { ...fs, renameSync: (a, b) => { if (path.basename(b) === 'ro.dxf') throw err('EBUSY'); return fs.renameSync(a, b); },
      copyFileSync: (a, b) => { if (path.basename(b) === 'ro.dxf' && ++copies === 1) { fs.writeFileSync(b, 'ye'); throw err('ENOSPC'); } return fs.copyFileSync(a, b); } };
    assert.throws(() => S.safeWrite(bad, f, 'yepyeni içerik', { backup }), (e) => e.code === 'ENOSPC');
    assert.equal(fs.readFileSync(f, 'utf8'), 'eski', String(backup));
    assert.deepEqual(fs.readdirSync(dir).filter((x) => x.includes('vctmp')), []);
  }
});

// ---------- komut satırı ----------
test('filesFromArgv: birden çok dosya, yineleme, sıra, UNC', () => {
  const a = ['x.exe', '--flag', 'C:\\İş\\a 1.dwg', '\\\\SUNUCU\\Ortak\\Ç\\b.dxf', 'c:\\iş\\A 1.DWG'.replace('iş', 'İş'), 'not.exe', 'kat.vcad'];
  assert.deepEqual(P.filesFromArgv(a, { platform: 'win32', cwd: 'D:\\p' }), ['C:\\İş\\a 1.dwg', '\\\\SUNUCU\\Ortak\\Ç\\b.dxf', 'D:\\p\\kat.vcad']);
  assert.deepEqual(P.filesFromArgv(null), []);
});

// ---------- izleme ----------
function watchRig(extra = {}) {
  const ev = [];
  const w = createWatcher({ fsp: fs.promises, statOf: V.statOf, sameStat: V.sameStat, keyOf: (p) => P.pathKey(p), emit: (e) => ev.push(e), interval: 25, settle: 40, timeout: 200, ...extra });
  return { w, ev };
}
test('izleme: etkin ve arka plandaki çizimler; kendi kaydımız sayılmaz; listeden çıkan bırakılır', async () => {
  const dir = tmpDir(), [a, b, c] = ['a', 'b ı', 'c'].map((n) => path.join(dir, n + '.dxf'));
  for (const f of [a, b, c]) fs.writeFileSync(f, '1');
  const { w, ev } = watchRig();
  try {
    assert.equal((await w.setCurrent(a)).size, 1);
    w.setBackground([b, c]); assert.equal(w.size(), 3); await wait(80);
    fs.writeFileSync(b, 'dış'); await until(() => ev.length);
    assert.deepEqual(ev.map((e) => [e.kind, e.path]), [['changed', b]]);
    fs.writeFileSync(a, 'kendi'); w.wrote(a, V.statOf(fs.statSync(a))); await wait(200); assert.equal(ev.length, 1);
    fs.unlinkSync(c); await until(() => ev.length > 1); assert.equal(ev[1].kind, 'deleted'); assert.equal(ev[1].path, c);
    w.setBackground([]); assert.equal(w.size(), 1); assert.ok(w.isCurrent(a));
    await w.setCurrent(null); assert.equal(w.size(), 0); assert.equal(await w.info(), null);
  } finally { w.stop(); }
});
test('izleme: kopuk ağ "silindi" sayılmaz, bir kez bildirilir; geri gelince değişiklik bulunur; yanıtsız dosya öbürlerini durdurmaz', async () => {
  const st = (n) => ({ mtimeMs: n, size: n, isDirectory: () => true });
  let mode = 'ok', ver = 1, hung = 0;
  const { w, ev } = watchRig({ fsp: { stat: async (p) => {
    if (/asili/.test(p)) { if (mode !== 'ok') { hung++; return new Promise(() => {}); } return st(1); }
    if (mode === 'off') throw err('ENOENT'); // klasör de bulunamıyor
    return st(ver);
  } }, timeout: 60 });
  try {
    await w.setCurrent('/ag/a.dwg'); w.setBackground(['/ag/asili.dwg']); await wait(60);
    mode = 'off'; await until(() => ev.length >= 2); await wait(300);
    assert.deepEqual(ev.map((e) => e.kind), ['unreachable', 'unreachable']);
    assert.equal(hung, 1, 'yanıt vermeyen dosyaya üst üste istek gönderilmez');
    mode = 'on'; ver = 2; await until(() => ev.length === 3);
    assert.equal(ev[2].kind, 'changed');
  } finally { w.stop(); }
});

// ---------- ana süreç ----------
function loadMain(tmp, { argv, state, answer = 0 } = {}) {
  const H = {}, on = {}, app = {}, wins = [], box = [];
  fs.mkdirSync(path.join(tmp, 'ud'), { recursive: true });
  if (state) fs.writeFileSync(path.join(tmp, 'ud', W.FILE), JSON.stringify(state));
  const disp = [D1, D2];
  function Win(opts) {
    const w = { opts, ev: {}, wc: {}, sent: [], max: false, reloads: 0, shown: opts.show !== false, bounds: { x: opts.x ?? 0, y: opts.y ?? 0, width: opts.width, height: opts.height },
      loadURL() {}, on: (e, f) => { w.ev[e] = f; }, isDestroyed: () => false, isMinimized: () => false, setTitle() {}, show() { w.shown = true; }, focus() {}, close() {},
      setBounds(b) { w.bounds = b; }, getBounds: () => w.bounds, getNormalBounds: () => w.bounds, maximize() { w.max = true; }, isMaximized: () => w.max, isFullScreen: () => false,
      webContents: { on: (e, f) => { w.wc[e] = f; }, setWindowOpenHandler() {}, send: (ch, p) => w.sent.push([ch, p]), reload() { w.reloads++; } } };
    wins.push(w); return w;
  }
  const fake = {
    app: { isPackaged: true, getName: () => 'VoltCAD Viewer', getPath: () => path.join(tmp, 'ud'), requestSingleInstanceLock: () => true, quit() {}, on: (e, f) => { app[e] = f; }, whenReady: () => Promise.resolve(), recent: [], addRecentDocument(p) { this.recent.push(p); }, setAppUserModelId(x) { this.aumid = x; } },
    screen: { getPrimaryDisplay: () => D1, getAllDisplays: () => disp, getDisplayMatching: () => D2 },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} }, BrowserWindow: Win, shell: {}, net: {}, session: { defaultSession: { webRequest: { onBeforeRequest() {} } } },
    ipcMain: { handle: appIpc(H, () => wins.at(-1)?.webContents), on: appIpc(on, () => wins.at(-1)?.webContents) },
    dialog: { showMessageBox: async (_w, o) => { box.push(o); return { response: answer }; } },
    Menu: { setApplicationMenu() {}, buildFromTemplate: (t) => t },
  };
  const load = Module._load, old = process.argv;
  process.argv = argv || ['x.exe'];
  Module._load = function (r, ...a) { return r === 'electron' ? fake : load.call(this, r, ...a); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = load; }
  // başlatma süresince require('electron') pencere açılırken de çağrılır
  const start = async () => { Module._load = function (r, ...a) { return r === 'electron' ? fake : load.call(this, r, ...a); }; try { await until(() => wins.length); } finally { Module._load = load; process.argv = old; } return wins[0]; };
  return { H, on, app, wins, box, fake, start };
}
const opened = (w) => w.sent.filter(([c]) => c === 'open-file').map(([, p]) => p.path);

test('ana süreç: komut satırındaki bütün dosyalar ve hazır olmadan gelen ikinci örnekler sırayla açılır; açılamayan tek iletide söylenir', async () => {
  const tmp = tmpDir(), f = (n) => path.join(tmp, n), names = ['kat 1 ş.dxf', 'İki.dwg', 'üç.vcad', 'dört.dxf'];
  for (const n of names) fs.writeFileSync(f(n), n);
  const M = loadMain(tmp, { argv: ['x.exe', f(names[0]), f('yok ğ.dwg'), f(names[1])] }), w = await M.start();
  for (const n of [names[2], names[3], names[0]]) M.app['second-instance']({}, ['x.exe', f(n)], tmp); // Gezgin'de çoklu seçim: her dosya ayrı süreç
  assert.deepEqual(opened(w), []);
  M.on['renderer-ready']({});
  await until(() => opened(w).length === 4 && M.box.length);
  assert.deepEqual(opened(w), names.map(f));
  assert.equal(M.box.length, 1); assert.match(M.box[0].detail, /yok ğ\.dwg: Dosya bulunamadı/);
  assert.deepEqual(M.fake.app.recent, names.map(f), 'atlama listesi');
  if (process.platform === 'win32') assert.equal(M.fake.app.aumid, 'tr.voltcad.viewer');
});
test('ana süreç: pencere son yerinde ve büyütülmüş açılır, kapanırken yeri yazılır; çöken arayüz yeniden başlatılır', async () => {
  const tmp = tmpDir(), b = { x: 2000, y: 100, width: 1300, height: 900 };
  const M = loadMain(tmp, { state: { bounds: b, maximized: true } }), w = await M.start();
  assert.equal(w.opts.x, 2000); assert.equal(w.opts.show, false); assert.ok(w.max && w.shown);
  w.max = false; w.bounds = { ...b, x: 2222 };
  w.ev.close({ preventDefault() {} });
  const s = W.read(fs, path.join(tmp, 'ud'));
  assert.equal(s.bounds.x, 2222); assert.equal(s.maximized, false); assert.equal(s.display.id, 2);
  // Windows oturumu kapanıyor
  let held = 0; const e = { preventDefault() { held++; } };
  w.ev['query-session-end'](e); assert.equal(held, 0);
  M.on['set-state']({}, { dirty: true }); w.ev['query-session-end'](e);
  assert.equal(held, 1); assert.deepEqual(w.sent.at(-1), ['file-event', { kind: 'flush' }]);
  const quiet = console.error; console.error = () => {};
  try { w.wc['render-process-gone']({}, { reason: 'oom', exitCode: 1 }); await until(() => w.reloads); } finally { console.error = quiet; }
  assert.equal(w.reloads, 1); assert.match(M.box[0].detail, /Bellek yetmedi/);
});
test('ana süreç: bırakılan dosya yoluyla açılır ve kaydedilebilir; salt okunur hedef anlaşılır iletiyle reddedilir', async () => {
  const tmp = tmpDir(), a = path.join(tmp, 'bırak.dxf'), other = path.join(tmp, 'x.ies');
  fs.writeFileSync(a, 'eski'); fs.writeFileSync(other, 'x');
  const M = loadMain(tmp); await M.start();
  assert.equal(await M.H['open-dropped']({}, other), null);
  assert.equal(await M.H['open-dropped']({}, 'göreli.dxf'), null);
  assert.match((await M.H['open-dropped']({}, path.join(tmp, 'yok.dxf'))).error, /bulunamadı/);
  assert.equal((await M.H['open-dropped']({}, a)).path, a);
  assert.equal(await M.H['save-file']({}, { path: a, data: 'yeni' }), a);
  assert.equal(fs.readFileSync(a, 'utf8'), 'yeni');
  fs.chmodSync(a, 0o444);
  await assert.rejects(M.H['save-file']({}, { path: a, data: 'olmaz' }), /salt okunur/);
  assert.equal(fs.readFileSync(a, 'utf8'), 'yeni');
  assert.equal((await M.H['lock-acquire']({}, a)).writable, false);
  await M.H['lock-release']({}, a); fs.chmodSync(a, 0o644);
  fs.unlinkSync(a);
  assert.equal(await M.H['open-path']({}, a), null);
  assert.match((await M.H['open-path']({}, a, { why: true })).error, /bulunamadı/);
});

test('açma sırası: art arda gelen dosyalar geliş sırasıyla ve teker teker açılır; hata sırayı durdurmaz', async () => {
  const { serialQueue } = await import('../src/openqueue.js');
  const q = serialQueue(), done = [];
  let live = 0, most = 0;
  const job = (n, ms, bad) => q(async () => { most = Math.max(most, ++live); await wait(ms); live--; done.push(n); if (bad) throw new Error(n); return n; });
  const r = await Promise.allSettled([job('a', 30), job('b', 1, true), job('c', 1)]);
  assert.deepEqual(done, ['a', 'b', 'c']); assert.equal(most, 1);
  assert.deepEqual(r.map((x) => x.status), ['fulfilled', 'rejected', 'fulfilled']); assert.equal(r[2].value, 'c');
});
test('pencere arkadayken zamanlayıcılar kısılmaz (açma / kurtarma kaydı durmasın)', async () => {
  const M = loadMain(tmpDir()), w = await M.start();
  assert.equal(w.opts.webPreferences.backgroundThrottling, false);
  assert.equal(w.opts.webPreferences.sandbox, true);
});
test('pencere başlığı: sayfanın web başlığı görev çubuğuna yazılmaz', async () => {
  const M = loadMain(tmpDir()), w = await M.start();
  let stop = 0;
  w.ev['page-title-updated']({ preventDefault() { stop++; } });
  assert.equal(stop, 1);
});
test('güncelleme indirmesi: veri kesilirse (kablo çekildi) uzun süre asılı kalmaz, yarım dosya silinir', async () => {
  const U = require('../electron/updater.cjs'), { EventEmitter } = await import('node:events'), crypto = await import('node:crypto');
  const dir = tmpDir(), dest = path.join(dir, 'kur.exe');
  const run = (feed) => {
    const req = Object.assign(new EventEmitter(), { abort() {}, followRedirect() {}, end() { setTimeout(() => { const res = Object.assign(new EventEmitter(), { statusCode: 200 }); req.emit('response', res); feed(res); }, 1); } });
    return U.downloadVerified({ net: { request: () => req }, fs, crypto, url: 'https://a.test/x', dest, size: 100, sha256: '0'.repeat(64), allowedUrl: () => true, idleMs: 60 });
  };
  await assert.rejects(run((res) => res.emit('data', Buffer.alloc(10))), (e) => e.code === 'NET');
  await assert.rejects(run((res) => { res.emit('data', Buffer.alloc(10)); res.emit('aborted'); }), (e) => e.code === 'NET');
  assert.deepEqual(fs.readdirSync(dir), [], 'hata bildirildiğinde yarım dosya silinmiştir');
});
test('Windows kurulumu: dosya türü adları package.json ile aynı; sahip korunur, kaldırınca varsayılan temizlenir', () => {
  const nsh = fs.readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8');
  const fa = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).build.fileAssociations;
  const listed = [...nsh.matchAll(/!insertmacro (?:\$\{DO\}|vcForget) "(\w+)" "([^"]+)"/g)].map((m) => m.slice(1, 3));
  assert.deepEqual(listed.sort(), fa.map((x) => [x.ext, x.name]).sort());
  for (const m of ['customInit', 'customInstall', 'customUnInstall']) assert.match(nsh, new RegExp('!macro ' + m + '\\r?\\n'));
});
test('aynı dosya iki yolla: açık olan yol kullanılır; kopya, sabit bağlantı ve yanıtsız sürücü ayrı sayılır', async () => {
  const { sameOpenFile } = require('../electron/samefile.cjs');
  const tmp = tmpDir(), real = path.join(tmp, 'gerçek'), alias = path.join(tmp, 'takma'), copy = path.join(tmp, 'kopya');
  for (const d of [real, copy]) fs.mkdirSync(d);
  fs.symlinkSync(real, alias, 'junction');
  const f = path.join(real, 'Şalt.dxf'), g = path.join(alias, 'Şalt.dxf'), c = path.join(copy, 'Şalt.dxf');
  fs.writeFileSync(f, 'x'); fs.copyFileSync(f, c); const s = fs.statSync(f); fs.utimesSync(c, s.atime, s.mtime);
  const same = (p, open, fsp = fs.promises) => sameOpenFile(fsp, p, open, { keyOf: path.resolve, timeout: 50 });
  assert.equal(await same(g, [c, f]), f);
  assert.equal(await same(f, [f]), null); assert.equal(await same(c, [f]), null); assert.equal(await same(g, []), null);
  assert.equal(await same(path.join(tmp, 'yok', 'Şalt.dxf'), [f]), null);
  assert.equal(await same(g, [f], { stat: () => new Promise(() => {}) }), null);
  fs.linkSync(f, path.join(copy, 'b.dxf')); assert.equal(await same(g, [f]), null, 'sabit bağlantı');
  // ana süreç: izlenen dosya takma yolla gelirse açık yolu gönderilir; Farklı kaydet penceresinde takma yol seçilirse yazılmaz
  fs.unlinkSync(path.join(copy, 'b.dxf'));
  const M = loadMain(tmp), w = await M.start();
  M.on['renderer-ready']({}); M.app['second-instance']({}, ['x.exe', f], tmp);
  await until(() => opened(w).length === 1); await M.H['watch-file']({}, f);
  try {
    M.app['second-instance']({}, ['x.exe', g], tmp); await until(() => opened(w).length === 2);
    assert.deepEqual(opened(w), [f, f]);
    M.fake.dialog.showSaveDialog = async () => ({ filePath: g });
    assert.equal(await M.H['save-file']({}, { data: 'olmaz', avoid: [f] }), null);
    assert.match(M.box.at(-1).message, /başka bir sekmede açık/); assert.equal(fs.readFileSync(f, 'utf8'), 'x');
  } finally { await M.H['watch-file']({}, null); }
});
test('kurtarma: çöken süreç depoyu hâlâ tutuyorsa yeniden denenir; hiç açılmazsa söylenir', async () => {
  const { _test } = await import('../src/ext/filetabs.js');
  let n = 0; const rec = { name: 'a.dxf', time: 1, vcad: '{}' };
  const idb = (bad) => ({ keys: async () => { if (++n <= bad) throw new Error('kilitli'); return ['rec:eski:1']; }, get: async () => rec });
  assert.deepEqual((await _test.readOrphans(idb(2), 3, 1)).map((r) => r.key), ['rec:eski:1']);
  n = 0; await assert.rejects(_test.readOrphans(idb(9), 3, 1), /kilitli/); assert.equal(n, 3);
});
test('depo hazır mı: önceki süreç dosyaları bırakana dek beklenir; süre dolarsa uygulama yine açılır', async () => {
  const { waitForStorage } = await import('../src/storageready.js');
  const fake = (bad) => { let n = 0, closed = 0; return { get n() { return n; }, get closed() { return closed; }, open() { const r = {}; setTimeout(() => (++n <= bad ? r.onerror({ preventDefault() {} }) : ((r.result = { close() { closed++; } }), r.onsuccess())), 1); return r; } }; };
  const a = fake(2); assert.equal(await waitForStorage(a, { pause: 1 }), true); assert.equal(a.n, 3); assert.equal(a.closed, 1);
  assert.equal(await waitForStorage(fake(1e9), { limit: 60, pause: 5 }), false);
  assert.equal(await waitForStorage({ open: () => ({}) }, { limit: 30, pause: 5 }), false, 'yanıtsız depo');
  assert.equal(await waitForStorage(null), false);
});
test('katalog: açılışta okunamayan kullanıcı kütüphanesinin üzerine yazılmaz', async () => {
  const { S, initLibrary, flushLibrary } = await import('../src/ext/catalog.js'), { memoryLibrary } = await import('../src/catalog.js');
  let saved = 0, bad = true;
  const lib = { ...memoryLibrary(), load: async () => { if (bad) throw new Error('kilitli'); return null; }, save: async () => { saved++; } };
  const warn = console.warn; console.warn = () => {};
  try { await initLibrary(lib); } finally { console.warn = warn; }
  await flushLibrary(); assert.equal(saved, 0); assert.equal(S.libUnread, true);
  bad = false; await initLibrary(lib); await flushLibrary(); assert.equal(saved, 1);
});
test('tek örnek: açık program yanıt verince kapanır; çöken süreç kilidi bırakınca program açılır', async () => {
  const I = require('../electron/instance.cjs'), dir = tmpDir(), token = '12345678-1234-1234-1234-123456789abc', o = { fs, dir, token, ackWait: 30, pause: 2 };
  let n = 0;
  assert.equal(await I.waitForLock({ ...o, request: () => ++n >= 3 }), 'locked'); assert.equal(n, 3);
  assert.equal(await I.waitForLock({ ...o, limit: 50, request: () => false }), 'timeout');
  assert.equal(I.acknowledge(fs, dir, { ack: '../kötü' }), false); assert.equal(I.acknowledge(fs, dir, undefined), false);
  setTimeout(() => I.acknowledge(fs, dir, { ack: token }), 40);
  n = 0; assert.equal(await I.waitForLock({ ...o, request: () => { n++; return false; } }), 'open'); assert.ok(n <= 3);
  // ana süreç: ikinci örneğin işaretini yanıtlar
  const tmp = tmpDir(), M = loadMain(tmp); await M.start();
  M.app['second-instance']({}, ['x.exe'], tmp, { ack: token });
  assert.equal(fs.readFileSync(path.join(tmp, 'ud', I.FILE), 'utf8'), token);
});

// ---------------------------------------------------------------- yazdırma, yanıt vermeyen pencere, ana süreç hatası
test('yazdırma: büyük görüntü dosyadan yüklenir; vazgeçme hata değildir; hata nedeniyle söylenir; gizli pencere ve geçici dosya kalmaz', async () => {
  const { printHtmlFile } = require('../electron/ipc/plot.cjs');
  const run = async (answer, load = null) => {
    let file, closed = false, size = 0;
    class BW { constructor() { this.webContents = { print: (_o, cb) => cb(...answer) }; } async loadFile(f) { file = f; size = fs.statSync(f).size; if (load) throw load; } close() { closed = true; } }
    let r; try { r = await printHtmlFile({ BrowserWindow: BW, fs, os: require('node:os') }, 'x'.repeat(5e6), {}); } catch (e) { r = e; }
    assert.ok(closed && !fs.existsSync(file) && !fs.existsSync(path.dirname(file)));
    assert.equal(size, 5e6);
    return r;
  };
  assert.deepEqual(await run([true, '']), { ok: true });
  assert.deepEqual(await run([false, 'Print job canceled']), { ok: false, canceled: true });
  assert.match((await run([false, 'Invalid printer settings'])).message, /Yazıcıya ulaşılamıyor/);
  assert.match((await run([false, 'Print job failed'])).message, /kabul etmedi \(Print job failed\)/);
  assert.match((await run([true], new Error('yüklenemedi'))).message, /yüklenemedi/);
});
test('yanıt vermeyen pencere: kapatınca sorulur; kendine gelirse soru kapanır; bekle denince hemen yeniden sorulmaz', async () => {
  const { createHangGuard, SNOOZE } = require('../electron/hang.cjs');
  const ev = {}, box = [], did = [];
  let clock = 1e6, wakeJs = null, gone = false;
  const win = { on: (e, f) => { ev[e] = f; }, isDestroyed: () => gone, webContents: { executeJavaScript: () => new Promise((r) => { wakeJs = r; }) } };
  const dialog = { showMessageBox: (_w, o) => new Promise((res) => { box.push({ o, res }); o.signal.addEventListener('abort', () => res({ response: 0 })); }) };
  const g = createHangGuard({ win, dialog, lossy: () => true, restart: () => did.push('restart'), close: () => did.push('close'), now: () => clock });
  const answer = async (n) => { box.at(-1).res({ response: n }); await wait(5); };
  ev.unresponsive(); ev.unresponsive();
  assert.equal(box.length, 1, 'tek soru'); assert.match(box[0].o.detail, /kurtarma kaydı/);
  await answer(0); ev.unresponsive(); assert.equal(box.length, 1, 'bekle: hemen yeniden sorulmaz');
  let p = g.probe(20); await until(() => box.length === 2); await answer(2); assert.equal(await p, false); // kapatma denemesi beklemez
  clock += SNOOZE + 1; ev.unresponsive(); await answer(1);
  assert.deepEqual(did, ['close', 'restart']);
  ev.unresponsive(); ev.responsive(); await wait(5); assert.ok(box.at(-1).o.signal.aborted);
  p = g.probe(20); await until(() => box.length === 5); wakeJs(1); await p; assert.ok(box.at(-1).o.signal.aborted, 'geç yanıt soruyu kapatır');
  assert.equal(did.length, 2);
  p = g.probe(20); gone = true; await p; assert.equal(box.length, 5, 'pencere kapandıysa sorulmaz');
});
test('ana süreç: takılan oluşturucu yeniden başlatılınca ikinci soru sorulmaz', async () => {
  const M = loadMain(tmpDir(), { answer: 1 }), w = await M.start();
  let killed = 0; w.webContents.forcefullyCrashRenderer = () => { killed++; w.wc['render-process-gone']({}, { reason: 'killed', exitCode: 1 }); };
  const quiet = console.error; console.error = () => {};
  try { w.ev.unresponsive(); await until(() => w.reloads); } finally { console.error = quiet; }
  assert.equal(killed, 1); assert.equal(M.box.length, 1); assert.equal(w.reloads, 1);
});
test('ana süreç hatası: günlüğe yazılır, oturumda bir kez söylenir, günlük sınırsız büyümez', async () => {
  const { createErrorSink } = require('../electron/hang.cjs');
  const dir = tmpDir(), box = [], sink = createErrorSink({ fs, dir: () => dir, show: async (o) => { box.push(o); } }), f = path.join(dir, 'hata.log');
  sink(new Error('birinci')); sink('ikinci');
  assert.equal(box.length, 1); assert.ok(box[0].detail.includes(f));
  assert.match(fs.readFileSync(f, 'utf8'), /birinci[\s\S]*ikinci/);
  fs.writeFileSync(f, 'x'.repeat(300 * 1024)); sink(new Error('üç'));
  assert.ok(fs.statSync(f).size < 10000 && fs.existsSync(f + '.1'));
});

// ---------------------------------------------------------------- inceleme bulguları
test('tek örnek: aynı anda gelen ikinci örneklerin işaretleri birbirini ezmez', async () => {
  const I = require('../electron/instance.cjs'), dir = tmpDir(), id = (n) => `12345678-1234-1234-1234-1234567890a${n}`;
  for (const n of [1, 2, 3]) I.acknowledge(fs, dir, { ack: id(n) });
  for (const n of [1, 2, 3]) assert.equal(await I.waitForLock({ fs, dir, token: id(n), ackWait: 30, pause: 2, limit: 50, request: () => assert.fail('yeniden istenmemeli') }), 'open');
  for (let i = 0; i < 200; i++) I.acknowledge(fs, dir, { ack: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}` });
  assert.ok(fs.statSync(path.join(dir, I.FILE)).size < 4000, 'dosya büyümez');
});
test('ana süreç: hazır olmadan gelen dosya, kendi komut satırı dosyasını düşürmez', async () => {
  const tmp = tmpDir(), a = path.join(tmp, 'ilk ş.dxf'), b = path.join(tmp, 'ikinci.dxf');
  for (const f of [a, b]) fs.writeFileSync(f, 'x');
  const M = loadMain(tmp, { argv: ['x.exe', a] });
  M.app['second-instance']({}, ['x.exe', b], tmp);
  const w = await M.start(); M.on['renderer-ready']({});
  await until(() => opened(w).length === 2);
  assert.deepEqual(opened(w), [a, b]);
  assert.equal('fullscreen' in w.opts, false, 'macOS: açıkça false tam ekran düğmesini kapatır');
});
test('yanıt vermeyen pencere: çıkış sırasında "Kapat" uygulamayı da kapatır', async () => {
  const M = loadMain(tmpDir(), { answer: 2 }), w = await M.start();
  let quits = 0, gone = 0; M.fake.app.quit = () => { quits++; }; w.destroy = () => { gone++; };
  M.on['set-state']({}, { dirty: true, ask: true });
  M.app['before-quit'](); w.ev.close({ preventDefault() {} });
  w.ev.unresponsive(); await until(() => gone);
  assert.deepEqual([gone, quits], [1, 1]);
});
test('yanıt vermeyen pencere: kapatma sorusu ana süreci uzun beklettiyse sağlam pencere için sorulmaz', async () => {
  const { createHangGuard } = require('../electron/hang.cjs');
  let asked = 0;
  const win = { on() {}, isDestroyed: () => false, webContents: { executeJavaScript: () => new Promise((r) => setImmediate(() => setImmediate(r))) } };
  const g = createHangGuard({ win, dialog: { showMessageBox: async () => { asked++; return { response: 0 }; } }, lossy: () => true, restart() {}, close() {} });
  await wait(1); // zamanlayıcı evresindeyiz: yanıt, süresi dolan zamanlayıcıdan sonra işlenir
  const p = g.probe(20);
  for (const end = Date.now() + 60; Date.now() < end;);
  assert.equal(await p, true); assert.equal(asked, 0);
});
test('yerinde kopya yarıda kalır ve eski içerik geri konamazsa eski sürümün yeri kullanıcıya söylenir', () => {
  for (const backup of [true, false]) {
    const dir = tmpDir(), f = path.join(dir, 'çizim 1.dxf'); fs.writeFileSync(f, 'eski');
    const bad = { ...fs, renameSync: (a, b) => { if (b === fs.realpathSync(f)) throw err('EBUSY'); return fs.renameSync(a, b); },
      copyFileSync: (a, b) => { if (path.basename(b) === 'çizim 1.dxf') { fs.writeFileSync(b, 'ye'); throw err('ENOSPC'); } return fs.copyFileSync(a, b); } };
    let e; try { S.safeWrite(bad, f, 'yepyeni içerik', { backup }); } catch (x) { e = x; }
    assert.equal(e?.code, 'ENOSPC');
    assert.equal(fs.readFileSync(e.kept, 'utf8'), 'eski');
    assert.ok(IO.friendly(e, { write: true }).message.includes(e.kept));
  }
});
