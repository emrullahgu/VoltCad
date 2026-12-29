// Masaüstü kabuğu incelemesi: kilitli hedefe kayıt, uzun ad, yarım kalan ayar dosyası, .sv$ sırası, yeniden başlatma sonrası
// kilit, çift çökme sorusu, uzantısız ad. Ayrıntı: docs/features/masaustu.md
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const S = require('../electron/savesafe.cjs'), V = require('../electron/vclock.cjs'), A = require('../electron/ipc/savesafe.cjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await wait(10); } return fn(); };
const err = (code) => Object.assign(new Error(code), { code });
const dirs = [], tmpDir = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vc-bulgu-m-'))); dirs.push(d); return d; };
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

// ---------------------------------------------------------------- kayıt
test('başka programın tuttuğu dosya: hedefe hiç yazılamadıysa "bozuldu" denmez, artık kopya bırakılmaz', () => {
  const dir = tmpDir(), f = path.join(dir, 'pafta ı.pdf'); fs.writeFileSync(f, 'eski');
  const held = { ...fs, renameSync: (a, b) => { if (b === f) throw err('EPERM'); return fs.renameSync(a, b); }, copyFileSync: (a, b) => { if (b === f) throw err('EBUSY'); return fs.copyFileSync(a, b); } };
  let e; try { S.safeWrite(held, f, 'yeni'); } catch (x) { e = x; }
  assert.equal(e?.code, 'EBUSY'); assert.equal(e.kept, undefined);
  assert.match(S.ioMessage((s) => s, e), /başka bir programda açık/); assert.doesNotMatch(S.ioMessage((s) => s, e), /bozuldu/);
  assert.deepEqual(fs.readdirSync(dir), ['pafta ı.pdf']); assert.equal(fs.readFileSync(f, 'utf8'), 'eski');
});
test('yerinde kopya: eski içeriğin kopyası, yeni içerik diske işlendikten sonra silinir', () => {
  const dir = tmpDir(), f = path.join(dir, 'a.dxf'); fs.writeFileSync(f, 'eski');
  const log = [], fds = new Map();
  const io = { ...fs, renameSync: (a, b) => { if (b === f) throw err('EBUSY'); return fs.renameSync(a, b); },
    openSync: (p, ...a) => { const h = fs.openSync(p, ...a); fds.set(h, p); return h; }, fsyncSync: (h) => { log.push('fsync ' + path.basename(fds.get(h))); return fs.fsyncSync(h); },
    unlinkSync: (p) => { log.push('sil'); return fs.unlinkSync(p); } };
  assert.equal(S.safeWrite(io, f, 'yeni', { backup: false }).atomic, false);
  assert.equal(fs.readFileSync(f, 'utf8'), 'yeni');
  assert.ok(log.includes('fsync a.dxf')); assert.ok(log.indexOf('fsync a.dxf') < log.indexOf('sil'));
  // diske işlenemedi (disk arızası sürüyor): eski içerik geri konur, kayıt başarılı sayılmaz; geri konan da işlenemediğinden işlenmiş kopya kalır
  fs.writeFileSync(f, 'eski');
  const io2 = { ...io, fsyncSync: (h) => { if (path.basename(fds.get(h)) === 'a.dxf') throw err('EIO'); return fs.fsyncSync(h); } };
  assert.throws(() => S.safeWrite(io2, f, 'yeni', { backup: false }), (e) => e.code === 'EIO');
  assert.equal(fs.readFileSync(f, 'utf8'), 'eski'); assert.deepEqual(fs.readdirSync(dir), ['a.dxf', 'a_onceki.dxf']); assert.equal(fs.readFileSync(path.join(dir, 'a_onceki.dxf'), 'utf8'), 'eski');
});
test('çok uzun dosya adı: işletim sisteminin izin verdiği ad kaydedilir ve kilidi yenilenir', () => {
  const dir = tmpDir(), f = path.join(dir, 'p'.repeat(236) + '.dxf'); fs.writeFileSync(f, 'eski'); // 240 karakter
  assert.equal(S.safeWrite(fs, f, 'yeni').atomic, true); assert.equal(fs.readFileSync(f, 'utf8'), 'yeni');
  assert.equal(fs.readFileSync(f + '.bak', 'utf8'), 'eski');
  const me = V.identity({ user: 'u', machine: 'm', pid: process.pid, session: 's' });
  assert.equal(V.acquire(fs, f, me).status, 'acquired'); assert.equal(V.refresh(fs, f, me).status, 'ok'); assert.equal(V.release(fs, f, me), true);
  assert.equal(fs.readdirSync(dir).length, 2);
});
test('260 karakteri aşan, boşluklu ve Türkçe klasör yolu: kayıt, yedek ve kilit çalışır', () => {
  let d = tmpDir(); for (let i = 0; i < 5; i++) d = path.join(d, 'Şantiye ğüıöç ' + 'k'.repeat(50));
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'İç tesisat.dxf'); assert.ok(f.length > 300); fs.writeFileSync(f, 'eski');
  assert.equal(S.safeWrite(fs, f, 'yeni').atomic, true); assert.equal(fs.readFileSync(f + '.bak', 'utf8'), 'eski');
  const me = V.identity({ user: 'u', machine: 'm', pid: process.pid, session: 's' });
  assert.equal(V.acquire(fs, f, me).status, 'acquired'); assert.equal(V.release(fs, f, me), true);
});

// ---------------------------------------------------------------- otomatik kayıt
test('.sv$: çizimin adı değişince eski otomatik kayıt, yenisi yazılmadan silinmez', () => {
  const root = path.join(tmpDir(), 'autosave'); let full = false;
  const io = { ...fs, openSync: (p, ...a) => { if (full) throw err('ENOSPC'); return fs.openSync(p, ...a); } };
  const st = A.createAutosaveStore({ fs: io, root }), key = 'abcdef123456';
  const { file } = st.write({ key, name: 'a.dwg', bytes: new Uint8Array([1]) });
  full = true; assert.throws(() => st.write({ key, name: 'b.dwg', bytes: new Uint8Array([2]) }), (e) => e.code === 'ENOSPC');
  assert.deepEqual([...st.read({ file }).bytes], [1]);
  full = false; const b = st.write({ key, name: 'b.dwg', bytes: new Uint8Array([2]) });
  assert.deepEqual(fs.readdirSync(root).sort(), [b.file, b.file + '.json']);
});

// ---------------------------------------------------------------- kilit
test('kilit: bilgisayar yeniden başladıysa önceki oturumun kilidi, süreç numarası yeniden kullanılsa da bayattır', () => {
  const me = V.identity({ user: 'u', machine: 'M', pid: process.pid, session: 'yeni' }), boot = Date.now() - os.uptime() * 1000;
  const lock = (user, beat) => V.makeInfo({ ...me, user, session: 'eski' }, 'a.dwg', beat); // pid canlı: bu süreç
  const on = (i, age) => V.classify(i, me, { now: Date.parse(i.beat) + age });
  assert.deepEqual([on(lock('u', boot - 60000), 120000)].map((c) => [c.state, c.reason, c.own]), [['stale', 'süreç kapalı', true]]);
  assert.equal(on(lock('u', Date.now()), 1000).state, 'foreign', 'açılıştan sonra yazılmış kilit canlıdır');
  assert.equal(on(lock('baska', boot - 60000), 120000).state, 'foreign', 'başka kullanıcının kilidi yalnız süre ile bayatlar');
});

// ---------------------------------------------------------------- ana süreç
/** Electron gibi: bir olayın bütün dinleyicileri çalışır */
function emitter(o) { const m = new Map(); o.on = (k, f) => { if (!m.has(k)) m.set(k, []); m.get(k).push(f); return o; }; o.fire = (k, ...a) => (m.get(k) || []).map((f) => f(...a)); return o; }
async function boot(tmp, { answers = [], platform } = {}) {
  const H = {}, on = {}, app = emitter({}), box = [], wins = [], ud = path.join(tmp, 'ud');
  fs.mkdirSync(ud, { recursive: true });
  function Win() {
    const w = emitter({ loads: 0, closes: 0, loadURL() { w.loads++; }, isDestroyed: () => false, isMinimized: () => false, setTitle() {}, show() {}, focus() {}, close() { w.closes++; }, setBounds() {} });
    w.webContents = emitter({ setWindowOpenHandler() {}, send() {}, reload() { w.loads++; }, forcefullyCrashRenderer() { w.webContents.fire('render-process-gone', {}, { reason: 'killed', exitCode: 1 }); } });
    wins.push(w); return w;
  }
  const fake = {
    app: { isPackaged: false, getName: () => 'VoltCAD Viewer', getPath: () => ud, requestSingleInstanceLock: () => true, quit() {}, on: app.on, whenReady: () => Promise.resolve(), addRecentDocument() {} },
    screen: { getPrimaryDisplay: () => null, getAllDisplays: () => [] }, protocol: { registerSchemesAsPrivileged() {}, handle() {} }, BrowserWindow: Win, shell: {}, net: {}, session: { defaultSession: { webRequest: { onBeforeRequest() {} } } },
    ipcMain: { handle: appIpc(H, () => wins.at(-1)?.webContents), on: appIpc(on, () => wins.at(-1)?.webContents) },
    dialog: { showMessageBox: async (_w, o) => { box.push(o); return { response: answers.length ? answers.shift() : 0 }; } }, Menu: { setApplicationMenu() {} },
  };
  const load = Module._load, argv = process.argv, plat = Object.getOwnPropertyDescriptor(process, 'platform');
  process.argv = ['x.exe', '.'];
  Module._load = function (r, ...a) { return r === 'electron' ? fake : load.call(this, r, ...a); };
  if (platform) Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); await until(() => wins.length); } finally { Module._load = load; process.argv = argv; if (platform) Object.defineProperty(process, 'platform', plat); }
  return { H, on, box, fake, w: wins[0], ud };
}
const quietly = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

test('çöken ve yanıt vermeyen pencere: tek soru sorulur, pencere bir kez yeniden yüklenir', () => quietly(async () => {
  let M = await boot(tmpDir()), n = M.w.loads;
  M.w.webContents.fire('render-process-gone', {}, { reason: 'crashed', exitCode: 1 }); await wait(30);
  assert.equal(M.box.length, 1, 'çökme'); assert.equal(M.w.loads, n + 1);
  M = await boot(tmpDir(), { answers: [1] }); n = M.w.loads;
  M.w.fire('unresponsive'); await wait(30); // Yeniden başlat
  assert.equal(M.box.length, 1, 'yanıt vermiyor'); assert.equal(M.w.loads, n + 1); assert.equal(M.w.closes, 0);
}));
test('çöken pencere: bu oturumun .sv$ kayıtları serbest bırakılır (kapanışta silinmez)', () => quietly(async () => {
  const M = await boot(tmpDir()), call = (m, p) => M.H['vc:call']({}, 'savesafe', m, p);
  const r = await call('write', { key: 'abcdef123456', name: 'a.dxf', bytes: new Uint8Array([1]) }); assert.ok(r.ok, r.error);
  M.w.webContents.fire('render-process-gone', {}, { reason: 'oom', exitCode: 1 });
  assert.equal((await call('list', null)).value[0].own, false);
}));
test('güvenilir yollar listesi: disk doluyken yazılamazsa eski liste durur', async () => {
  const tmp = tmpDir(), a = path.join(tmp, 'ilk ş.dxf'), b = path.join(tmp, 'ikinci.dxf'); for (const f of [a, b]) fs.writeFileSync(f, 'x');
  const M = await boot(tmp), list = () => JSON.parse(fs.readFileSync(path.join(M.ud, 'trusted-paths.json'), 'utf8'));
  await M.H['open-dropped']({}, a); assert.deepEqual(list(), [a]);
  const { writeFileSync, writeSync } = fs;
  fs.writeFileSync = (p, ...x) => { if (/trusted-paths/.test(p)) { writeFileSync(p, '["'); throw err('ENOSPC'); } return writeFileSync(p, ...x); };
  fs.writeSync = () => { throw err('ENOSPC'); };
  try { assert.equal((await M.H['open-dropped']({}, b)).path, b); } finally { Object.assign(fs, { writeFileSync, writeSync }); }
  assert.deepEqual(list(), [a]);
  await M.H['open-dropped']({}, b); assert.deepEqual(list(), [a, b]);
  assert.deepEqual(fs.readdirSync(M.ud).filter((n) => /vctmp/.test(n)), []);
});
test('güvenilir yollar listesi dolunca açık (izlenen) çizim listeden düşmez', async () => {
  const tmp = tmpDir(), a = path.join(tmp, 'acik.dxf'); fs.writeFileSync(a, 'x');
  const M = await boot(tmp);
  await M.H['open-dropped']({}, a); await M.H['watch-file']({}, a);
  try {
    for (let i = 0; i < 205; i++) { const f = path.join(tmp, `p${i}.dxf`); fs.writeFileSync(f, 'x'); await M.H['open-dropped']({}, f); }
    assert.equal(await M.H['save-file']({}, { path: a, data: 'yeni' }), a); assert.equal(fs.readFileSync(a, 'utf8'), 'yeni');
    assert.equal(JSON.parse(fs.readFileSync(path.join(M.ud, 'trusted-paths.json'), 'utf8')).length, 200);
  } finally { await M.H['watch-file']({}, null); }
});
test('Linux kayıt penceresi: adındaki nokta uzantı sanılmaz ("Kat 1.5" → "Kat 1.5.dxf"); bilinen uzantıya dokunulmaz', async () => {
  const tmp = tmpDir(), M = await boot(tmp, { platform: 'linux' }), filters = [{ name: 'DXF', extensions: ['dxf'] }];
  const save = (n, extra) => { M.fake.dialog.showSaveDialog = async () => ({ filePath: path.join(tmp, n) }); return M.H['save-file']({}, { data: 'x', filters, ...extra }).then((p) => p && path.basename(p)); };
  assert.equal(await save('Kat 1.5'), 'Kat 1.5.dxf'); assert.equal(await save('plan'), 'plan.dxf'); assert.equal(await save('plan 2.DXF'), 'plan 2.DXF');
  assert.equal(await save('liste.csv'), 'liste.csv'); assert.equal(await save('m.ifc', { filters: [{ name: 'IFC', extensions: ['ifc'] }] }), 'm.ifc');
  M.fake.dialog.showMessageBox = async () => ({ response: 1 }); assert.equal(await save('Kat 1.5'), null, 'tamamlanan ad varsa üzerine yazma sorulur');
});
// gerçek programda görüldü (Ubuntu 24.04, GTK penceresi): var olan "Var Olan.dxf" seçilince hiç soru gelmeden eskisinin üzerine yazılıyordu
test('Linux kayıt penceresi var olan dosyayı sormadan verir: üzerine yazma her adda sorulur, vazgeçilince dosya durur; Windows penceresi kendisi sorar', async () => {
  const filters = [{ name: 'DXF', extensions: ['dxf'] }];
  for (const [platform, sorulur] of [['linux', true], ['win32', false]]) {
    const tmp = tmpDir(), f = path.join(tmp, 'Var Olan.dxf'), M = await boot(tmp, { platform }); fs.writeFileSync(f, 'eski');
    let yanit = 1, soru = 0; M.fake.dialog.showSaveDialog = async () => ({ filePath: f }); M.fake.dialog.showMessageBox = async () => { soru++; return { response: yanit }; };
    const save = () => M.H['save-file']({}, { data: 'yeni', filters });
    if (sorulur) { assert.equal(await save(), null); assert.equal(fs.readFileSync(f, 'utf8'), 'eski'); yanit = 0; }
    assert.equal(await save(), f); assert.equal(fs.readFileSync(f, 'utf8'), 'yeni'); assert.equal(soru, sorulur ? 2 : 0, platform);
  }
});
// kilitli dosyada açılan "Farklı kaydet" penceresi de uzantı eklemez: "kopya" uzantısız yazılır, var olan "kopya.dxf" sorulmazdı
test('Linux: kilit uyarısından sonraki Farklı kaydet penceresinde de uzantı tamamlanır ve var olan ad sorulur', async () => {
  const tmp = tmpDir(), f = path.join(tmp, 'kilitli.dxf'), M = await boot(tmp, { platform: 'linux' }); fs.writeFileSync(f, 'eski');
  assert.equal(V.acquire(fs, f, V.identity({ user: 'ayşe', machine: 'başka', pid: 1, session: 'b' })).status, 'acquired');
  const sorular = []; let ad = f, uzerine = 1;
  M.fake.dialog.showSaveDialog = async (_w, o) => ({ filePath: o.title === 'Farklı kaydet' ? path.join(tmp, 'kopya') : ad });
  M.fake.dialog.showMessageBox = async (_w, o) => { sorular.push(o.message); return { response: /kopya\.dxf zaten var/.test(o.message) ? uzerine : 0 }; };
  const save = () => M.H['save-file']({}, { data: 'yeni', filters: [{ name: 'DXF', extensions: ['dxf'] }] });
  assert.equal(await save(), path.join(tmp, 'kopya.dxf')); assert.equal(fs.readFileSync(f, 'utf8'), 'eski'); assert.equal(sorular.some((s) => /kopya/.test(s)), false);
  fs.writeFileSync(path.join(tmp, 'kopya.dxf'), 'başka çizim');
  assert.equal(await save(), null); assert.equal(fs.readFileSync(path.join(tmp, 'kopya.dxf'), 'utf8'), 'başka çizim'); assert.ok(sorular.some((s) => /kopya\.dxf zaten var/.test(s)));
  uzerine = 0; assert.equal(await save(), path.join(tmp, 'kopya.dxf')); assert.equal(fs.existsSync(path.join(tmp, 'kopya')), false);
});

// ---------------------------------------------------------------- işletim sistemi oturumu kapanıyor
test('oturum kapanırken kurtarma deposu kapalıysa etkin çizim hemen .sv$ olarak yazılır; depo açıksa ikinci kopya yazılmaz', async () => {
  const { setHost } = await import('../src/ext-api.js'), { CadDocument } = await import('../src/document.js'), { startStorage } = await import('../src/storageready.js');
  const written = [], subs = [], doc = new CadDocument();
  globalThis.window = { desktop: { onExternalChange: (f) => subs.push(f), call: async (_n, m, v) => { if (m === 'write') written.push(v); return { file: 'x.sv$', dir: 'd' }; } } };
  try {
    await import('../src/ext/savesafe.js');
    setHost({ modelDoc: doc, app: { fileName: 'pano.dxf' }, toast() {}, vcadData: () => doc.toNative({}) });
    const flush = async () => { for (const f of subs) f({ kind: 'flush' }); await wait(60); return written.length; };
    doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }]);
    assert.equal(await flush(), 0, 'depo açık: src/ext/filetabs.js yazar');
    assert.equal(await startStorage(null), false); // depo bu oturumda açılamadı
    assert.equal(await flush(), 1); assert.equal(written[0].name, 'pano.dxf');
    doc.dirty = false; assert.equal(await flush(), 1, 'kaydedilmiş çizim');
  } finally { delete globalThis.window; }
});
