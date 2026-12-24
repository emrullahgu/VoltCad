// Electron ana süreç: Windows / macOS / Linux davranışı (sahte electron modülü + taklit edilen process.platform).
// Gerçek macOS / Linux yerine burada sınanır: macOS 'open-file' ('ready'den önce de), 'second-instance' argv'si (Türkçe
// karakterli / boşluklu yollar, file:// adresleri, göreli yollar), son pencere kapanınca çıkış, macOS rol tabanlı menü,
// app:// yol çözümü (dizin dışına çıkma) ve vclock dışlama kırmada sabit bağlantı desteklemeyen dosya sistemi.
// Not: taklit edilen platformda dosya sistemi ve yerel path modülü yine çalışılan makinenindir; yol biçimi farkları
// (path.posix / path.win32) saf işlevlerde ayrıca sınanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Module, { createRequire } from 'node:module';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const P = require('../electron/platform.cjs');
const V = require('../electron/vclock.cjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Dosya eşzamansız okunur: beklenen sonuç gelene dek (en çok 5 sn) yoklar */
async function same(get, want, msg) {
  for (let i = 0; i < 250; i++) { try { assert.deepEqual(get(), want); return; } catch { await wait(20); } }
  assert.deepEqual(get(), want, msg);
}
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-plat-'));

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
/** fn süresince process.platform taklit edilir (main.cjs platformu yüklemede okur; dinleyiciler de bu sürede çağrılır) */
async function withPlatform(name, fn) {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: name });
  try { return await fn(); } finally { Object.defineProperty(process, 'platform', realPlatform); }
}

function loadMain(tmp, { argv = null } = {}) {
  const handlers = {}, ons = {}, appEvents = {}, windows = [], menus = [];
  const ctl = { quit: 0, ready: null, setMenu: [], prompts: [], promptAnswer: 1 };
  const readyP = new Promise((r) => { ctl.ready = r; });
  function FakeWindow(opts) {
    const w = {
      opts, events: {}, wcEvents: {}, sent: [], destroyed: false, focused: 0,
      loadURL() {}, on: (ev, f) => { w.events[ev] = f; }, isDestroyed: () => w.destroyed, setTitle() {}, isMinimized: () => false,
      restore() {}, show() {}, focus() { w.focused++; },
      webContents: { on: (ev, f) => { w.wcEvents[ev] = f; }, setWindowOpenHandler() {}, send: (ch, payload) => w.sent.push({ ch, payload }) },
      // pencere kapanır: Electron sırasıyla 'closed' ve (son pencereyse) app 'window-all-closed' yayar
      close() { w.destroyed = true; w.events.closed?.(); appEvents['window-all-closed']?.(); },
      // sayfa yüklenir, ardından src/main.js abone olup desktop.rendererReady() ile hazır bildirir
      load() { w.wcEvents['did-start-loading']?.(); w.wcEvents['did-finish-load']?.(); ons['renderer-ready']?.({ sender: w.webContents }); },
    };
    windows.push(w);
    return w;
  }
  const fake = {
    app: {
      isPackaged: true, getName: () => 'VoltCAD Viewer', getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true,
      quit() { ctl.quit++; }, on: (ev, f) => { appEvents[ev] = f; }, whenReady: () => readyP,
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers, () => windows.at(-1)?.webContents), on: appIpc(ons, () => windows.at(-1)?.webContents) },
    dialog: { showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 1 }), showMessageBoxSync: (_w, o) => { ctl.prompts.push(o); return ctl.promptAnswer; }, showErrorBox() {} },
    BrowserWindow: FakeWindow, shell: {}, net: {},
    Menu: { setApplicationMenu: (m) => ctl.setMenu.push(m), buildFromTemplate: (t) => { menus.push(t); return { template: t }; } },
  };
  const orig = Module._load;
  const origArgv = process.argv;
  if (argv) process.argv = argv;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  const ready = async () => { ctl.ready(); await wait(5); process.argv = origArgv; };
  return { handlers, ons, appEvents, windows, menus, ctl, ready, restoreArgv: () => { process.argv = origArgv; } };
}
const opened = (w) => w.sent.filter((s) => s.ch === 'open-file').map((s) => s.payload.path);
const ev = () => ({ prevented: false, preventDefault() { this.prevented = true; } });

// ---------- macOS ----------
test('macOS: "ready"den önce gelen open-file bekletilir, pencere açılınca açılır; argv onu ezmez', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'Masaüstü proje');
  fs.mkdirSync(dir);
  const f = path.join(dir, 'şçğ pano İ.dxf');
  const other = path.join(tmp, 'argv.dxf');
  fs.writeFileSync(f, 'A'); fs.writeFileSync(other, 'B');
  await withPlatform('darwin', async () => {
    const M = loadMain(tmp, { argv: ['/Applications/VoltCAD Viewer.app/Contents/MacOS/VoltCAD Viewer', other] });
    assert.equal(typeof M.appEvents['open-file'], 'function');
    const e = ev();
    M.appEvents['open-file'](e, f); // Finder çift tık: uygulama henüz hazır değil
    assert.equal(e.prevented, true);
    assert.equal(M.windows.length, 0, 'ready öncesi pencere açılmaz');
    await M.ready();
    assert.equal(M.windows.length, 1);
    assert.deepEqual(opened(M.windows[0]), [], 'oluşturucu yüklenmeden gönderilmez');
    M.windows[0].load();
    await same(() => opened(M.windows[0]), [f]);
    assert.equal(M.windows[0].opts.icon, undefined, 'macOS: paket simgesi kullanılır');
    // uygun olmayan uzantı yok sayılır
    M.appEvents['open-file'](ev(), path.join(dir, 'not.exe'));
    await same(() => opened(M.windows[0]), [f]);
  });
});

test('macOS: son pencere kapanınca çıkılmaz; kilitler bırakılır; Dock (activate) ve open-file yeni pencere açar', async () => {
  const tmp = tmpDir();
  const f = path.join(tmp, 'ofis planı.dxf'), g = path.join(tmp, 'ikinci çizim.vcad');
  fs.writeFileSync(f, 'A'); fs.writeFileSync(g, 'B');
  await withPlatform('darwin', async () => {
    const M = loadMain(tmp);
    await M.ready();
    const w1 = M.windows[0];
    w1.load();
    M.appEvents['open-file'](ev(), f); // Dock'a bırakma (pencere açıkken)
    await same(() => opened(w1), [f]);
    assert.equal(w1.focused > 0, true);
    assert.equal((await M.handlers['lock-acquire']({}, f)).status, 'acquired');
    assert.equal(fs.existsSync(V.lockPathFor(f)), true);
    w1.close();
    assert.equal(M.ctl.quit, 0, 'macOS: uygulama açık kalır');
    assert.equal(fs.existsSync(V.lockPathFor(f)), false, 'pencere kapanınca çizimin kilidi bırakılır');
    M.appEvents.activate();
    assert.equal(M.windows.length, 2);
    M.appEvents.activate(); // pencere varken yenisi açılmaz
    assert.equal(M.windows.length, 2);
    M.windows[1].close();
    M.appEvents['open-file'](ev(), g); // pencere yokken Finder'dan dosya
    assert.equal(M.windows.length, 3);
    M.windows[2].load();
    await same(() => opened(M.windows[2]), [g]);
  });
});

test('macOS: uygulama menüsü ilk sırada ve rol tabanlı; Düzen menüsünde geri al / kes / kopyala / yapıştır / tümünü seç', async () => {
  const tmp = tmpDir();
  await withPlatform('darwin', async () => {
    const M = loadMain(tmp);
    await M.ready();
    assert.equal(M.menus.length, 1);
    const t = M.menus[0];
    assert.equal(t[0].role, 'appMenu');
    const appRoles = t[0].submenu.map((i) => i.role).filter(Boolean);
    for (const r of ['about', 'hide', 'hideOthers', 'unhide', 'quit']) assert.ok(appRoles.includes(r), r);
    const edit = t.find((m) => m.role === 'editMenu');
    assert.ok(edit);
    const editRoles = edit.submenu.map((i) => i.role);
    for (const r of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']) assert.ok(editRoles.includes(r), r);
    assert.ok(t.some((m) => m.role === 'windowMenu'));
    // paketli uygulamada geliştirici araçları menüde yok
    assert.equal(JSON.stringify(t).includes('toggleDevTools'), false);
    assert.deepEqual(M.ctl.setMenu, [{ template: t }]);
    // özel adres şeması kayıtlı değil: open-url dinlenmez
    assert.equal(M.appEvents['open-url'], undefined);
  });
  const dev = P.menuTemplate('darwin', { isPackaged: false });
  assert.ok(JSON.stringify(dev).includes('toggleDevTools'));
  // menü öğelerinde elle verilmiş hızlandırıcı varsa CmdOrCtrl kullanır (Windows'a özgü "Ctrl+" yok)
  for (const m of dev) for (const i of m.submenu) if (i.accelerator) assert.match(i.accelerator, /^CmdOrCtrl\+/);
});

// ---------- Windows / Linux ----------
for (const plat of ['win32', 'linux']) {
  test(`${plat}: menü çubuğu yok, son pencere kapanınca çıkılır, pencere simgesi yalnız Linux'ta verilir`, async () => {
    const tmp = tmpDir();
    await withPlatform(plat, async () => {
      const M = loadMain(tmp);
      await M.ready();
      assert.deepEqual(M.menus, []);
      assert.deepEqual(M.ctl.setMenu, [null]);
      if (plat === 'linux') {
        assert.equal(typeof M.windows[0].opts.icon, 'string', 'Linux pencere simgesi açıkça verilmeli');
        assert.ok(fs.existsSync(M.windows[0].opts.icon));
      } else assert.equal(M.windows[0].opts.icon, undefined, "Windows: exe'ye gömülü çok boyutlu .ico kullanılır");
      M.windows[0].close();
      assert.equal(M.ctl.quit, 1);
    });
  });

  test(`${plat}: ilk örnek argv ve second-instance (Türkçe / boşluklu / göreli / file:// yollar) aynı açma yoluna gider`, async () => {
    const tmp = tmpDir();
    const sub = path.join(tmp, 'Müşteri Projeleri', 'Şube 2');
    fs.mkdirSync(sub, { recursive: true });
    const first = path.join(sub, 'ana pano.dwg');
    const rel = path.join(sub, 'kat planı ı İ.dxf');
    const viaUrl = path.join(sub, 'ğüşöç proje.vcad');
    for (const p of [first, rel, viaUrl]) fs.writeFileSync(p, 'X');
    await withPlatform(plat, async () => {
      const exe = plat === 'win32' ? 'C:\\Program Files\\VoltCAD Viewer\\VoltCAD Viewer.exe' : '/opt/VoltCAD Viewer/voltcad-viewer';
      const M = loadMain(tmp, { argv: [exe, '--allow-file-access-from-files', first] });
      await M.ready();
      const w = M.windows[0];
      w.load();
      await same(() => opened(w), [first]);
      // ikinci örnek: Chromium anahtarları atlanır, göreli yol ikinci örneğin çalışma klasörüne göre çözülür
      M.appEvents['second-instance']({}, [exe, '--original-process-start-time=1', path.relative(sub, rel)], sub);
      // Linux masaüstü ortamı (.desktop %U) file:// adresi verir; yüzde-kodlu Türkçe karakter ve boşluk çözülür
      M.appEvents['second-instance']({}, [exe, pathToFileURL(viaUrl).href], '/');
      await same(() => opened(w), [first, rel, viaUrl]);
      assert.ok(w.focused >= 2, 'ikinci örnekte pencere öne gelir');
      // dosyasız ikinci örnek: yalnız odak; var olmayan / desteklenmeyen dosya açılmaz
      M.appEvents['second-instance']({}, [exe], tmp);
      M.appEvents['second-instance']({}, [exe, path.join(sub, 'yok.dxf'), path.join(sub, 'resim.exe')], tmp);
      assert.equal(opened(w).length, 3);
      // açılan dosyalar güvenilir listeye girer: kaydetme sorusuz yapılabilir (open-path ile okunur)
      assert.equal((await M.handlers['open-path']({}, viaUrl)).name, path.basename(viaUrl));
      assert.equal(M.windows.length, 1);
    });
  });
}

// ---------- Saf işlevler: path.posix / path.win32 ----------
test('fileFromArgv: POSIX ve Windows yol biçimleri, file:// çözümü, anahtarlar', () => {
  const seen = new Set(['/home/emre/Masaüstü/pano A.dxf', '/home/emre/işler/kat 1.dwg', 'C:\\Users\\Emre\\Masaüstü\\Şema 1.vcad', '\\\\SUNUCU\\Ortak\\Proje Ç\\a.dxf']);
  const exists = (p) => seen.has(p);
  assert.equal(P.fileFromArgv(['/usr/bin/voltcad', '--no-sandbox', 'file:///home/emre/Masa%C3%BCst%C3%BC/pano%20A.dxf'], { platform: 'linux', exists }), '/home/emre/Masaüstü/pano A.dxf');
  assert.equal(P.fileFromArgv(['/usr/bin/voltcad', 'kat 1.dwg'], { platform: 'linux', cwd: '/home/emre/işler', exists }), '/home/emre/işler/kat 1.dwg');
  assert.equal(P.fileFromArgv(['VoltCAD', '-psn_0_123', '../işler/kat 1.dwg'], { platform: 'darwin', cwd: '/home/emre/Masaüstü', exists }), '/home/emre/işler/kat 1.dwg');
  assert.equal(P.fileFromArgv(['x.exe', 'C:\\Users\\Emre\\Masaüstü\\Şema 1.vcad'], { platform: 'win32', exists }), 'C:\\Users\\Emre\\Masaüstü\\Şema 1.vcad');
  assert.equal(P.fileFromArgv(['x.exe', 'file:///C:/Users/Emre/Masa%C3%BCst%C3%BC/%C5%9Eema%201.vcad'], { platform: 'win32', exists }), 'C:\\Users\\Emre\\Masaüstü\\Şema 1.vcad');
  assert.equal(P.fileFromArgv(['x.exe', '\\\\SUNUCU\\Ortak\\Proje Ç\\a.dxf'], { platform: 'win32', exists }), '\\\\SUNUCU\\Ortak\\Proje Ç\\a.dxf');
  // geçersiz file:// (POSIX'te uzak makine), NUL, desteklenmeyen uzantı, yok
  assert.equal(P.fileFromArgv(['v', 'file://uzak/a.dxf', '/a\0.dxf', '/home/emre/a.txt', '/yok.dxf'], { platform: 'linux', exists }), null);
  assert.equal(P.fileFromArgv(null), null);
  // skip: geliştirmede "electron ." iki öğe atlanır
  assert.equal(P.fileFromArgv(['electron', '/home/emre/işler/kat 1.dwg'], { platform: 'linux', skip: 2, exists }), null);
});

test('pathKey: Windows büyük/küçük harf, macOS Unicode NFC, Linux olduğu gibi', () => {
  const nfc = '/Users/emre/Masaüstü/şema.dxf', nfd = nfc.normalize('NFD');
  assert.notEqual(nfc, nfd);
  assert.equal(P.pathKey(nfd, 'darwin'), P.pathKey(nfc, 'darwin'));
  assert.notEqual(P.pathKey(nfd, 'linux'), P.pathKey(nfc, 'linux'));
  assert.notEqual(P.pathKey('/a/Pano.dxf', 'linux'), P.pathKey('/a/pano.dxf', 'linux'));
  assert.equal(P.pathKey('C:\\A\\Pano.DXF', 'win32'), P.pathKey('c:/a/pano.dxf', 'win32'));
});

test('resolveAppPath: app:// istekleri dist dışına çıkamaz (POSIX ve Windows)', () => {
  const cases = [['linux', '/opt/VoltCAD Viewer/resources/app.asar/dist'], ['darwin', '/Applications/VoltCAD Viewer.app/Contents/Resources/app.asar/dist'], ['win32', 'C:\\Users\\Emre\\Masaüstü\\VoltCAD\\dist']];
  for (const [plat, dist] of cases) {
    const J = plat === 'win32' ? path.win32 : path.posix;
    const R = (u) => P.resolveAppPath(dist, u, plat);
    assert.equal(R('app://local/'), J.join(dist, 'index.html'), plat);
    assert.equal(R('app://local/index.html'), J.join(dist, 'index.html'));
    assert.equal(R('app://local/assets/a%20b%C3%BC.js'), J.join(dist, 'assets', 'a bü.js'));
    assert.equal(R('app://local/wasm/libredwg.wasm'), J.join(dist, 'wasm', 'libredwg.wasm'));
    // önek tuzağı: ".../dist" ile ".../dist-baska" (eski startsWith denetimi bunu geçiriyordu)
    assert.equal(R('app://local/..%2Fdist-baska%2Fx.js'), null, plat);
    assert.equal(R('app://local/assets/..%2F..%2F..%2Fetc%2Fpasswd'), null);
    // %2e%2e bölümleri URL çözümlemesinde zaten kökte durdurulur: sonuç dist içinde kalır
    const inside = (r) => r !== null && !J.relative(dist, r).startsWith('..') && !J.isAbsolute(J.relative(dist, r));
    for (const u of ['app://local/%2e%2e/dist-baska/x.js', 'app://local/%2E%2E/%2E%2E/etc/passwd', 'app://local/a/%2e%2e/%2e%2e/x', 'app://local/%2e%2e']) assert.ok(inside(R(u)), u);
    assert.equal(R('app://local/x%00.js'), null);
    assert.equal(R('app://local/%E0%A4%A'), null); // bozuk yüzde kodu
    assert.equal(R('bozuk'), null);
    assert.equal(R('app://local/..%2F..%2Fx'), null);
    // dosya adı ".." ile başlayabilir (dizin dışı değildir)
    assert.equal(R('app://local/..notlar.txt'), J.join(dist, '..notlar.txt'));
  }
  // Windows: ters bölü, sürücü harfi ve UNC
  const wd = 'C:\\app\\dist';
  for (const u of ['app://local/..%5C..%5Cwindows%5Cwin.ini', 'app://local/%5C%5Csunucu%5Cpay%5Cx', 'app://local/C:%5Cx']) {
    const r = P.resolveAppPath(wd, u, 'win32');
    assert.ok(r === null || path.win32.relative(wd, r).split('\\')[0] !== '..', u);
  }
  assert.equal(P.resolveAppPath(wd, 'app://local/..%5C..%5Cwindows%5Cwin.ini', 'win32'), null);
});

test('iconPath ve quitOnAllClosed', () => {
  const have = new Set(['/opt/v/dist/icon-512.png']);
  assert.equal(P.iconPath('/opt/v', { platform: 'linux', exists: (p) => have.has(p) }), '/opt/v/dist/icon-512.png');
  assert.equal(P.iconPath('/opt/v', { platform: 'linux', exists: () => true }), '/opt/v/build/icon.png');
  assert.equal(P.iconPath('/opt/v', { platform: 'linux', exists: () => false }), undefined);
  assert.equal(P.iconPath('/x', { platform: 'darwin', exists: () => true }), undefined);
  assert.equal(P.iconPath('C:\\x', { platform: 'win32', exists: () => true }), undefined);
  assert.equal(P.quitOnAllClosed('darwin'), false);
  assert.equal(P.quitOnAllClosed('linux'), true);
  assert.equal(P.quitOnAllClosed('win32'), true);
  assert.equal(P.menuTemplate('win32'), null);
  assert.equal(P.menuTemplate('linux'), null);
});

test('vclock: sabit bağlantı desteklenmeyen dosya sisteminde (FAT/SMB) kırma sırasında alınan yeni dışlama geri konur', () => {
  const dir = tmpDir();
  const dwg = path.join(dir, 'usb pano.dxf');
  fs.writeFileSync(dwg, 'X');
  const mp = V.mutexPathFor(dwg);
  const host = os.hostname();
  const dead = `999999.abc.1@${host}`;           // çökmüş sahip (aynı makine, süreç yok)
  const fresh = `${process.pid}.def.${Date.now()}@${host}`; // arada alan canlı süreç
  fs.writeFileSync(mp, dead);
  const noLink = {
    ...fs,
    linkSync: () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); },
    renameSync: (a, b) => { if (a === mp && String(b).endsWith('.old')) fs.writeFileSync(mp, fresh); return fs.renameSync(a, b); },
  };
  const alive = (pid) => pid !== 999999;
  let ran = false;
  const r = V.withMutex(noLink, dwg, () => { ran = true; }, { waitMs: 120, alive });
  assert.equal(ran, false, 'başkasının yeni dışlaması varken çalışılmaz');
  assert.deepEqual(r, { ok: false, error: 'EBUSY' });
  assert.equal(fs.readFileSync(mp, 'utf8'), fresh, 'yeni sahibin dışlaması geri konur');
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.old')), []);
});

test('kaydedilmemiş değişiklik sorusu: Kaydet / kaydetmeden / İptal; Kaydet önce oluşturucuya kaydettirir, sonra kapatır', async () => {
  for (const plat of ['darwin', 'win32', 'linux']) {
    const tmp = tmpDir();
    await withPlatform(plat, async () => {
      const M = loadMain(tmp);
      await M.ready();
      const w = M.windows[0];
      const e0 = ev();
      w.events.close(e0); // değişiklik yok: soru sorulmaz
      assert.equal(M.ctl.prompts.length, 0);
      assert.equal(e0.prevented, false);
      M.ons['set-state']({}, { dirty: true });
      M.ctl.promptAnswer = 2;
      const e1 = ev();
      w.events.close(e1);
      assert.equal(e1.prevented, true, 'İptal: pencere kapanmaz');
      const o = M.ctl.prompts[0];
      if (plat === 'darwin') {
        assert.match(o.message, /Pencere kapanmadan önce kaydedilsin mi\?$/);
        assert.equal(o.buttons[1], 'Kaydetmeden kapat');
        assert.doesNotMatch(o.message + o.buttons.join(' '), /çık/);
      } else {
        assert.match(o.message, /Çıkmadan önce kaydedilsin mi\?$/);
        assert.equal(o.buttons[1], 'Kaydetmeden çık');
      }
      assert.equal(o.buttons[0], 'Kaydet');
      assert.equal(o.cancelId, 2);
      const saves = () => w.sent.filter((x) => x.ch === 'file-event' && x.payload.kind === 'save-close').length;
      assert.equal(saves(), 0, 'İptal kayıt başlatmaz');
      M.ctl.promptAnswer = 0;
      const e3 = ev();
      w.events.close(e3);
      assert.equal(e3.prevented, true, 'Kaydet: önce kayıt, pencere açık kalır');
      assert.equal(saves(), 1);
      M.ctl.promptAnswer = 1;
      const e2 = ev();
      w.events.close(e2);
      assert.equal(e2.prevented, false, 'Kaydetmeden kapat / çık: kapanır');
    });
  }
  // kayıt bitti: closeWindow pencereyi kapatır; kapanış uygulamadan çıkışla başladıysa çıkış sürer
  const M = loadMain(tmpDir());
  await M.ready();
  const call = (m) => M.handlers['vc:call']({ sender: M.windows[0].webContents }, 'savesafe', m, null);
  M.ons['set-state']({}, { dirty: true });
  M.appEvents['before-quit']?.();
  M.ctl.promptAnswer = 0;
  M.windows[0].events.close(ev());
  M.ons['set-state']({}, { dirty: false });
  const q = M.ctl.quit;
  assert.equal((await call('closeWindow')).ok, true);
  assert.equal(M.ctl.quit, q + 1);
  assert.deepEqual(P.closePrompt('darwin').buttons, ['Kaydet', 'Kaydetmeden kapat', 'İptal']);
});

test('Ü5.9 birden çok kaydedilmemiş çizim: soru oluşturucuda çizim çizim sorulur; yanıt gelmezse işletim sistemi penceresi açılır', async () => {
  const M = loadMain(tmpDir());
  await M.ready();
  const w = M.windows[0], asks = () => w.sent.filter((x) => x.ch === 'file-event' && x.payload.kind === 'save-close' && x.payload.ask === true).length;
  M.ons['set-state']({}, { dirty: true, ask: true });
  const e1 = ev(); w.events.close(e1);
  assert.equal(e1.prevented, true); assert.equal(asks(), 1); assert.equal(M.ctl.prompts.length, 0);
  M.ctl.promptAnswer = 2;
  const e2 = ev(); w.events.close(e2); // oluşturucu yanıt vermedi (kilitli olabilir): kullanıcı pencereyi yine kapatabilmeli
  assert.equal(M.ctl.prompts.length, 1); assert.equal(asks(), 1);
  M.ons['set-state']({}, { dirty: true, ask: true }); w.events.close(ev()); assert.equal(asks(), 2, 'vazgeçildikten sonra yeniden sorulur');
  M.ons['set-state']({}, { dirty: false, ask: false });
  const e4 = ev(); w.events.close(e4); assert.equal(e4.prevented, false);
});

test('pinUserData: ad değişse de varsayılan kullanıcı klasörü aynı kalır; --user-data-dir klasörüne dokunulmaz', () => {
  const mk = (name, userData) => { const set = []; return { set, getName: () => name, getPath: (k) => (k === 'appData' ? path.join('u', 'Roaming') : userData), setPath: (k, v) => set.push([k, v]) }; };
  const a = mk('VoltCad 2026', path.join('u', 'Roaming', 'VoltCad 2026'));
  assert.equal(P.pinUserData(a), true); assert.deepEqual(a.set, [['userData', path.join('u', 'Roaming', 'VoltCAD Viewer')]]);
  const b = mk('VoltCad 2026', path.join('tmp', 'deneme')); assert.equal(P.pinUserData(b), false); assert.deepEqual(b.set, []);
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.build.productName, 'VoltCad 2026'); assert.equal(pkg.build.appId, 'tr.voltcad.viewer', 'aynı kimlik: eski kurulumun üzerine güncellenir');
});
