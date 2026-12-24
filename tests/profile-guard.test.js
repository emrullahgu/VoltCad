// Profil sürüm kilidi (electron/profile-guard.cjs + electron/main.cjs): daha yeni Electron'un kullandığı profil eski
// sürümle açılmaz (kardeş klasör + soru), eski / işaretsiz profil yeni ana sürümden önce yedeklenir, işaret dosyası
// başarılı açılıştan sonra yazılır. Sahte electron modülü + geçici klasörler; gerçek Electron başlatılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const G = require('../electron/profile-guard.cjs');
const i18n = require('../electron/i18n.cjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-prof-'));
const silent = { warn() {}, info() {} };
const E45 = { electron: '45.7.0', chrome: '144.0.7559.60' };
const E39 = { electron: '39.2.4', chrome: '142.0.7444.59' };

function makeProfile(dir, { marker = null, idb = true, ls = true } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  if (idb) { fs.mkdirSync(path.join(dir, 'IndexedDB', 'app_local_0.indexeddb.leveldb'), { recursive: true }); fs.writeFileSync(path.join(dir, 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log'), 'kurtarma-verisi'); }
  if (ls) { fs.mkdirSync(path.join(dir, 'Local Storage', 'leveldb'), { recursive: true }); fs.writeFileSync(path.join(dir, 'Local Storage', 'leveldb', 'CURRENT'), 'MANIFEST-000001'); }
  if (marker) fs.writeFileSync(path.join(dir, G.MARKER), JSON.stringify(marker));
  return dir;
}
const markerOf = (v, appVersion = '0.9.0') => ({ appVersion, electronVersion: v.electron, chromeVersion: v.chrome, schema: 1, lastWrite: '2026-12-01T00:00:00.000Z' });
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// ---------- saf yardımcılar ----------
test('major / compare / siblingPath', () => {
  assert.equal(G.major('45.7.0'), 45);
  assert.equal(G.major('v39'), 39);
  assert.equal(G.major(''), null);
  assert.equal(G.major(undefined), null);
  const run39 = G.runningInfo({ versions: E39, appVersion: '0.8.1' });
  assert.equal(G.compare(markerOf(E45), run39), 'newer');
  assert.equal(G.compare(markerOf(E39), G.runningInfo({ versions: E45 })), 'older');
  assert.equal(G.compare(markerOf(E39), run39), 'same');
  // aynı Electron ana sürümü, daha yeni Chromium (ör. yama derlemesi): yine "daha yeni"
  assert.equal(G.compare({ electronVersion: '39.0.0', chromeVersion: '143.0.0' }, run39), 'newer');
  assert.equal(G.compare(null, run39), 'unknown');
  assert.equal(G.compare(markerOf(E45), G.runningInfo({ versions: {} })), 'unknown');
  assert.equal(G.siblingPath('C:\\Users\\a\\AppData\\Roaming\\VoltCAD Viewer\\', 39), 'C:\\Users\\a\\AppData\\Roaming\\VoltCAD Viewer-v39');
  assert.equal(G.siblingPath('/home/a/.config/VoltCAD Viewer', 39), '/home/a/.config/VoltCAD Viewer-v39');
});

test('readMarker: yok / bozuk / geçerli', () => {
  const d = tmpDir();
  assert.equal(G.readMarker(fs, d).status, 'missing');
  fs.writeFileSync(path.join(d, G.MARKER), '{bozuk');
  assert.equal(G.readMarker(fs, d).status, 'corrupt');
  fs.writeFileSync(path.join(d, G.MARKER), JSON.stringify({ appVersion: '1' }));
  assert.equal(G.readMarker(fs, d).status, 'corrupt', 'electronVersion yoksa geçersiz');
  fs.writeFileSync(path.join(d, G.MARKER), JSON.stringify(markerOf(E45)));
  const r = G.readMarker(fs, d);
  assert.equal(r.status, 'ok');
  assert.equal(r.marker.electronVersion, '45.7.0');
});

test('decide: daha yeni → sor (kardeş klasör); eski / yok + veri → yedek; boş profil ya da aynı sürüm → yedek yok', () => {
  const run39 = G.runningInfo({ versions: E39 }), run45 = G.runningInfo({ versions: E45 });
  const a = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E45) });
  const da = G.decide(fs, a, run39);
  assert.equal(da.action, 'ask');
  assert.equal(da.sibling, a + '-v39');

  const b = makeProfile(path.join(tmpDir(), 'p'), { marker: markerOf(E39) });
  const db = G.decide(fs, b, run45);
  assert.deepEqual([db.action, db.cmp, db.backup, db.backupFrom], ['proceed', 'older', true, 39]);

  const c = makeProfile(path.join(tmpDir(), 'p'));
  const dc = G.decide(fs, c, run45);
  assert.deepEqual([dc.action, dc.cmp, dc.backup, dc.backupFrom], ['proceed', 'unknown', true, null], 'işaretsiz eski profil (koruma öncesi sürüm) de yedeklenir');

  const e = makeProfile(path.join(tmpDir(), 'p'), { idb: false, ls: false });
  assert.equal(G.decide(fs, e, run45).backup, false, 'ilk çalışma: yedeklenecek veri yok');

  const f = makeProfile(path.join(tmpDir(), 'p'), { marker: markerOf(E45) });
  assert.deepEqual([G.decide(fs, f, run45).action, G.decide(fs, f, run45).backup], ['proceed', false]);

  assert.equal(G.decide(fs, f, G.runningInfo({ versions: {} })).action, 'skip', 'Electron dışı (düz Node): dokunulmaz');
});

test('backupStorage: IndexedDB + Local Storage kopyalanır, son 3 yedek kalır, ilgisiz klasörlere dokunulmaz', () => {
  const ud = makeProfile(path.join(tmpDir(), 'p'), { marker: markerOf(E39) });
  const bdir = path.join(ud, G.BACKUP_DIR);
  fs.mkdirSync(path.join(bdir, 'elle-alinan'), { recursive: true });
  const results = [];
  for (let i = 0; i < 4; i++) results.push(G.backupStorage(fs, ud, { fromMajor: 39, now: new Date(Date.UTC(2026, 11, 20 + i, 10, 0, 0)), log: silent }));
  assert.ok(results.every((r) => r.status === 'done'));
  const first = results[0].dir;
  assert.match(path.basename(first), /^2026-12-20T10-00-00-000Z-from-e39$/);
  const left = fs.readdirSync(bdir).sort();
  assert.deepEqual(left, ['2026-12-21T10-00-00-000Z-from-e39', '2026-12-22T10-00-00-000Z-from-e39', '2026-12-23T10-00-00-000Z-from-e39', 'elle-alinan']);
  assert.deepEqual(results[3].pruned, ['2026-12-20T10-00-00-000Z-from-e39']);
  const last = results[3].dir;
  assert.equal(fs.readFileSync(path.join(last, 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log'), 'utf8'), 'kurtarma-verisi');
  assert.equal(fs.readFileSync(path.join(last, 'Local Storage', 'leveldb', 'CURRENT'), 'utf8'), 'MANIFEST-000001');
  assert.equal(fs.existsSync(path.join(last, G.BACKUP_DIR)), false, 'yedek kendi içine kopyalanmaz');
  // özgün veri yerinde
  assert.equal(fs.readFileSync(path.join(ud, 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log'), 'utf8'), 'kurtarma-verisi');
});

test('backupStorage: sınırdan büyükse günlüğe yazıp atlar; veri yoksa boş; bilinmeyen sürüm etiketi', () => {
  const ud = makeProfile(path.join(tmpDir(), 'p'));
  const logs = [];
  const r = G.backupStorage(fs, ud, { fromMajor: 39, maxBytes: 10, log: { warn: (m) => logs.push(m), info() {} } });
  assert.equal(r.status, 'too-large');
  assert.equal(fs.existsSync(path.join(ud, G.BACKUP_DIR)), false);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Yedek atlandı/);
  assert.equal(G.backupStorage(fs, makeProfile(path.join(tmpDir(), 'p'), { idb: false, ls: false }), { log: silent }).status, 'empty');
  const u = G.backupStorage(fs, ud, { fromMajor: null, log: silent });
  assert.equal(u.status, 'done');
  assert.match(path.basename(u.dir), /-from-unknown$/);
  assert.equal(G.BACKUP_MAX_BYTES, 500 * 1024 * 1024);
});

test('dirSize erken durur; writeMarker atomik yazar ve geri okunur', () => {
  const ud = makeProfile(path.join(tmpDir(), 'p'));
  assert.equal(G.dirSize(fs, path.join(ud, 'IndexedDB')), 'kurtarma-verisi'.length);
  assert.equal(G.dirSize(fs, path.join(ud, 'IndexedDB'), 3), 4);
  const m = G.writeMarker(fs, ud, G.runningInfo({ versions: E45, appVersion: '0.8.1' }), { now: new Date('2026-12-21T08:00:00Z'), lang: 'en' });
  assert.deepEqual(readJson(path.join(ud, G.MARKER)), { appVersion: '0.8.1', electronVersion: '45.7.0', chromeVersion: '144.0.7559.60', schema: 1, lastWrite: '2026-12-21T08:00:00.000Z', lang: 'en' });
  assert.equal(m.schema, G.SCHEMA);
  assert.equal(fs.existsSync(path.join(ud, G.MARKER + '.tmp')), false);
});

test('iletişim kutusu: varsayılan ve iptal "Çık"; Türkçe ve İngilizce (electron/i18n.cjs kataloğu)', () => {
  const info = { marker: markerOf(E45, '0.9.0'), running: G.runningInfo({ versions: E39 }), userData: '/u/VoltCAD Viewer', sibling: '/u/VoltCAD Viewer-v39' };
  const tr = G.newerProfileDialog(i18n.t, info);
  assert.deepEqual(tr.buttons, ['Çık', 'Ayrı profille aç']);
  assert.equal(tr.defaultId, 0);
  assert.equal(tr.cancelId, 0);
  assert.match(tr.detail, /Electron 45\.7\.0/);
  assert.match(tr.detail, /VoltCAD Viewer-v39/);
  assert.match(tr.detail, /siler/);
  try {
    i18n.setLang('en');
    const en = G.newerProfileDialog(i18n.t, info);
    assert.deepEqual(en.buttons, ['Quit', 'Open with a separate profile']);
    assert.match(en.message, /newer version of VoltCAD/);
    assert.match(en.detail, /Electron 39\.2\.4/);
    assert.match(en.detail, /VoltCAD Viewer-v39/);
  } finally { i18n._reset(); }
});

// ---------- electron/main.cjs ile birlikte (sahte electron) ----------
const realVersions = Object.getOwnPropertyDescriptor(process, 'versions');
function loadMain(userData, { versions, lock = true, answer = 0 } = {}) {
  const ctl = { order: [], quit: 0, prompts: [], setPath: [], ready: null, userData };
  const readyP = new Promise((r) => { ctl.ready = r; });
  const windows = [], appEvents = {};
  function FakeWindow(opts) {
    // pencere kurulurken (loadURL / IndexedDB'den önce) profildeki işaret dosyasının durumu
    let markerAtCtor = null;
    try { markerAtCtor = JSON.parse(fs.readFileSync(path.join(ctl.userData, G.MARKER), 'utf8')); } catch { /* yok */ }
    const w = { opts, markerAtCtor, events: {}, wcEvents: {}, sent: [], destroyed: false, loadURL() {}, on: (ev, f) => { w.events[ev] = f; }, isDestroyed: () => w.destroyed, setTitle() {},
      webContents: { on: (ev, f) => { w.wcEvents[ev] = f; }, setWindowOpenHandler() {}, send: (ch, payload) => w.sent.push({ ch, payload }) },
      load() { w.wcEvents['did-finish-load']?.(); } };
    windows.push(w);
    return w;
  }
  const fake = {
    app: {
      isPackaged: true, getName: () => 'VoltCAD Viewer', getVersion: () => '0.8.1',
      getPath: (n) => (n === 'userData' ? ctl.userData : path.join(userData, '..', n)),
      setPath: (n, p) => { ctl.order.push('setPath'); ctl.setPath.push([n, p]); if (n === 'userData') ctl.userData = p; },
      requestSingleInstanceLock: (d) => { ctl.order.push('lock'); if (!lock) fs.writeFileSync(path.join(ctl.userData, 'instance-ack'), d.ack); return lock; }, // çalışan program işareti yanıtlar (electron/instance.cjs)
      quit() { ctl.quit++; }, on: (ev, f) => { appEvents[ev] = f; }, whenReady: () => readyP,
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle() {}, on() {} },
    dialog: {
      showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 1 }),
      showMessageBoxSync: (a, b) => { const o = b || a; ctl.order.push('dialog'); ctl.prompts.push(o); return answer; }, showErrorBox() {},
    },
    BrowserWindow: FakeWindow, shell: {}, net: {},
    Menu: { setApplicationMenu() {}, buildFromTemplate: (t) => ({ template: t }) },
  };
  const orig = Module._load;
  const origErr = console.error, origWarn = console.warn, origInfo = console.info;
  Object.defineProperty(process, 'versions', { ...realVersions, value: { ...process.versions, ...versions } });
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  console.warn = () => {}; console.info = () => {};
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; Object.defineProperty(process, 'versions', realVersions); console.error = origErr; console.warn = origWarn; console.info = origInfo; }
  const ready = async () => { console.warn = () => {}; console.error = () => {}; try { ctl.ready(); await wait(5); } finally { console.warn = origWarn; console.error = origErr; } }; // sahte electron'da oturum yok: çıkış süzgeci uyarısı susturulur
  return { ctl, windows, appEvents, ready };
}

test('main: daha yeni profil — kilitten önce kardeş klasöre geçilir, "Çık" seçilince pencere açılmaz, asıl profil değişmez', async () => {
  const ud = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E45) });
  const before = fs.readFileSync(path.join(ud, G.MARKER), 'utf8');
  try {
    const M = loadMain(ud, { versions: E39, answer: 0 });
    assert.deepEqual(M.ctl.setPath, [['userData', ud + '-v39']]);
    assert.deepEqual(M.ctl.order, ['setPath', 'lock'], 'userData tek örnek kilidinden önce değişir');
    assert.equal(M.windows.length, 0);
    await M.ready();
    assert.equal(M.ctl.prompts.length, 1, 'sessizce devam edilmez');
    assert.deepEqual(M.ctl.prompts[0].buttons, ['Çık', 'Ayrı profille aç']);
    assert.equal(M.ctl.quit, 1);
    assert.equal(M.windows.length, 0, 'Çık: pencere açılmaz');
    assert.equal(fs.readFileSync(path.join(ud, G.MARKER), 'utf8'), before, 'asıl işaret dosyası değişmez');
    assert.equal(fs.existsSync(path.join(ud, G.BACKUP_DIR)), false);
    assert.equal(fs.readFileSync(path.join(ud, 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log'), 'utf8'), 'kurtarma-verisi');
  } finally { i18n._reset(); }
});

test('main: daha yeni profil — "Ayrı profille aç": pencere açılır, işaret yalnız kardeş klasöre yazılır; dil işaretten gelir', async () => {
  const ud = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: { ...markerOf(E45), lang: 'en' } });
  const before = fs.readFileSync(path.join(ud, G.MARKER), 'utf8');
  try {
    const M = loadMain(ud, { versions: E39, answer: 1 });
    await M.ready();
    assert.deepEqual(M.ctl.prompts[0].buttons, ['Quit', 'Open with a separate profile'], 'iletişim kutusu son kullanılan dilde');
    assert.equal(M.ctl.quit, 0);
    assert.equal(M.windows.length, 1);
    assert.equal(M.windows[0].markerAtCtor?.electronVersion, '39.2.4', 'kardeş profilin işareti pencereden önce yazılır');
    M.windows[0].load();
    const m = readJson(path.join(ud + '-v39', G.MARKER));
    assert.equal(m.electronVersion, '39.2.4');
    assert.equal(m.appVersion, '0.8.1');
    assert.equal(fs.readFileSync(path.join(ud, G.MARKER), 'utf8'), before, 'asıl profilin işareti eski sürümle ezilmez');
  } finally { i18n._reset(); }
});

test('main: eski profil — kilitten sonra ve "ready"den önce yedeklenir; yüklemeden sonra işaret güncellenir', async () => {
  const ud = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E39) });
  try {
    const M = loadMain(ud, { versions: E45 });
    assert.deepEqual(M.ctl.setPath, []);
    const b = fs.readdirSync(path.join(ud, G.BACKUP_DIR));
    assert.equal(b.length, 1, 'ready öncesi yedek alınmış');
    assert.match(b[0], /-from-e39$/);
    assert.ok(fs.existsSync(path.join(ud, G.BACKUP_DIR, b[0], 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log')));
    await M.ready();
    assert.equal(M.ctl.prompts.length, 0, 'eski profil için soru sorulmaz');
    assert.equal(M.windows[0].markerAtCtor?.electronVersion, '45.7.0', 'işaret ilk pencere kurulmadan (IndexedDB açılmadan) yeni ana sürüme çekilir');
    const early = readJson(path.join(ud, G.MARKER)).lastWrite;
    await wait(5);
    M.windows[0].load();
    assert.equal(readJson(path.join(ud, G.MARKER)).electronVersion, '45.7.0');
    assert.notEqual(readJson(path.join(ud, G.MARKER)).lastWrite, early, 'ilk yükleme lastWrite tazeler');
    // ikinci açılış: aynı sürüm — yeni yedek yok
    const M2 = loadMain(ud, { versions: E45 });
    assert.equal(fs.readdirSync(path.join(ud, G.BACKUP_DIR)).length, 1);
    await M2.ready();
    assert.equal(M2.ctl.prompts.length, 0);
  } finally { i18n._reset(); }
});

test('main: ikinci örnek (kilit alınamadı) yedek almaz; Electron sürümü bilinmiyorsa (düz Node) dokunulmaz', async () => {
  const ud = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E39) });
  try {
    const M = loadMain(ud, { versions: E45, lock: false });
    await wait(50);
    assert.equal(M.ctl.quit, 1); assert.equal(M.windows.length, 0);
    assert.equal(fs.existsSync(path.join(ud, G.BACKUP_DIR)), false);
    const ud2 = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E45) });
    const N = loadMain(ud2, { versions: { electron: undefined, chrome: undefined } });
    assert.deepEqual(N.ctl.setPath, []);
    await N.ready();
    assert.equal(N.ctl.prompts.length, 0);
    N.windows[0].load();
    assert.equal(readJson(path.join(ud2, G.MARKER)).lastWrite, '2026-12-01T00:00:00.000Z');
  } finally { i18n._reset(); }
});

// ---------- inceleme düzeltmeleri ----------
test('main: işleyici ilk "load"dan önce çökse bile işaret yeni ana sürümü gösterir; sonraki eski sürüm profili açmaz', async () => {
  // e39 işaretli profil e45 ile açılır, pencere kurulur ama did-finish-load hiç gelmez (çökme / did-fail-load)
  const ud = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E39) });
  try {
    const M = loadMain(ud, { versions: E45 });
    await M.ready();
    assert.equal(M.windows.length, 1);
    assert.equal(M.windows[0].markerAtCtor?.electronVersion, '45.7.0', 'BrowserWindow kurulmadan önce işaret e45');
    // did-finish-load yok; ardından e39 derlemesi açılır → asıl profil açılmaz, soru sorulur
    const N = loadMain(ud, { versions: E39, answer: 0 });
    assert.deepEqual(N.ctl.setPath, [['userData', ud + '-v39']], 'yükseltilmiş profil eski sürümle açılmaz');
    await N.ready();
    assert.equal(N.ctl.prompts.length, 1);
    assert.equal(N.windows.length, 0);
    assert.equal(readJson(path.join(ud, G.MARKER)).electronVersion, '45.7.0');
  } finally { i18n._reset(); }
});

test('main: işaretsiz profil — işaret pencereden önce yazılır; "Çık" seçilen "daha yeni" durumunda hiçbir işaret yazılmaz', async () => {
  const ud = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'));
  try {
    const M = loadMain(ud, { versions: E45 });
    assert.equal(fs.existsSync(path.join(ud, G.MARKER)), false, "işaret 'ready'den önce yazılmaz (karar / soru bekler)");
    await M.ready();
    assert.equal(M.windows[0].markerAtCtor?.electronVersion, '45.7.0');
    assert.equal(fs.readdirSync(path.join(ud, G.BACKUP_DIR)).length, 1, 'işaretsiz profil yedeklendi');
  } finally { i18n._reset(); }
  const ud2 = makeProfile(path.join(tmpDir(), 'VoltCAD Viewer'), { marker: markerOf(E45) });
  try {
    const M = loadMain(ud2, { versions: E39, answer: 0 });
    await M.ready();
    assert.equal(fs.existsSync(path.join(ud2 + '-v39', G.MARKER)), false, 'Çık: kardeş profile de işaret yazılmaz');
  } finally { i18n._reset(); }
});

test('writeMarker tekdüzedir: daha yeni sürümün işareti eski sürümle düşürülmez; aynı / eski işaret güncellenir', () => {
  const ud = makeProfile(path.join(tmpDir(), 'p'), { marker: markerOf(E45) });
  const before = fs.readFileSync(path.join(ud, G.MARKER), 'utf8');
  assert.equal(G.writeMarker(fs, ud, G.runningInfo({ versions: E39, appVersion: '0.8.1' }), { lang: 'en' }), null);
  assert.equal(fs.readFileSync(path.join(ud, G.MARKER), 'utf8'), before);
  // aynı Electron, daha yeni Chromium işareti de düşürülmez
  fs.writeFileSync(path.join(ud, G.MARKER), JSON.stringify({ ...markerOf(E39), chromeVersion: '143.0.0' }));
  assert.equal(G.writeMarker(fs, ud, G.runningInfo({ versions: E39 })), null);
  // eski işaret yükseltilir; bozuk işaret üzerine yazılır
  fs.writeFileSync(path.join(ud, G.MARKER), JSON.stringify(markerOf(E39)));
  assert.equal(G.writeMarker(fs, ud, G.runningInfo({ versions: E45 })).electronVersion, '45.7.0');
  fs.writeFileSync(path.join(ud, G.MARKER), '{bozuk');
  assert.equal(G.writeMarker(fs, ud, G.runningInfo({ versions: E39 })).electronVersion, '39.2.4');
});

test('backupStorage: sistem saati mevcut yedeklerden gerideyse yeni yedek silinmez (son 3 sınırı korunur)', () => {
  const ud = makeProfile(path.join(tmpDir(), 'p'), { marker: markerOf(E39) });
  const bdir = path.join(ud, G.BACKUP_DIR);
  for (const d of ['2027-01-05T10-00-00-000Z-from-e39', '2027-01-06T10-00-00-000Z-from-e39', '2027-01-07T10-00-00-000Z-from-e39']) fs.mkdirSync(path.join(bdir, d), { recursive: true });
  const r = G.backupStorage(fs, ud, { fromMajor: 39, now: new Date(Date.UTC(2026, 11, 21, 9, 0, 0)), log: silent });
  assert.equal(r.status, 'done');
  assert.ok(fs.existsSync(path.join(r.dir, 'IndexedDB', 'app_local_0.indexeddb.leveldb', '000003.log')), 'yeni yedek yerinde');
  assert.deepEqual(r.pruned, ['2027-01-05T10-00-00-000Z-from-e39']);
  assert.deepEqual(fs.readdirSync(bdir).sort(), ['2026-12-21T09-00-00-000Z-from-e39', '2027-01-06T10-00-00-000Z-from-e39', '2027-01-07T10-00-00-000Z-from-e39']);
  // pruneBackups: keepAlso listede yoksa olağan davranış
  assert.deepEqual(G.pruneBackups(fs, bdir, 2, { keepAlso: 'yok' }), ['2026-12-21T09-00-00-000Z-from-e39']);
});
