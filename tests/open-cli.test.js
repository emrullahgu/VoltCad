// Komut satırı / dosya ilişkilendirmesi / ikinci örnek / macOS open-file ile açılan dosya gösterilmiyordu: ana süreç
// 'open-file' iletisini 'did-finish-load' anında gönderiyordu, oysa src/boot.js dil kataloğunu bekleyip main.js'i sonradan
// içe aktarır — desktop.onOpenFile henüz abone değildi, ipcRenderer iletiyi biriktirmez, yol yalnız güvenilir listeye
// ekleniyordu. Artık ileti oluşturucunun 'renderer-ready' sinyaline (src/main.js sonu: desktop.rendererReady()) kadar bekler.
// Sahte electron modülü; oluşturucu tarafı preload köprüsünün davranışıyla taklit edilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Dosya eşzamansız okunur: beklenen sonuç gelene dek (en çok 5 sn) yoklar */
async function same(get, want, msg) {
  for (let i = 0; i < 250; i++) { try { assert.deepEqual(get(), want); return; } catch { await wait(20); } }
  assert.deepEqual(get(), want, msg);
}
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-cli-'));
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
async function withPlatform(name, fn) {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: name });
  try { return await fn(); } finally { Object.defineProperty(process, 'platform', realPlatform); }
}

/**
 * main.cjs'yi sahte electron ile yükler. Her pencerenin "oluşturucusu" preload gibi davranır: subscribe() ile
 * desktop.onOpenFile aboneliği kurulur (ondan önce gelen 'open-file' iletileri kaybolur — gerçek ipcRenderer gibi),
 * ready() desktop.rendererReady() çağrısıdır.
 */
function loadMain(tmp, { argv = null, packaged = true } = {}) {
  const ons = {}, appEvents = {}, windows = [], trustedFile = path.join(tmp, 'userData', 'trusted-paths.json');
  let readyResolve;
  const readyP = new Promise((r) => { readyResolve = r; });
  function FakeWindow() {
    const w = {
      events: {}, wcEvents: {}, lost: [], shown: [], subscribed: false, destroyed: false,
      loadURL() {}, on: (ev, f) => { w.events[ev] = f; }, isDestroyed: () => w.destroyed, setTitle() {}, isMinimized: () => false,
      restore() {}, show() {}, focus() {},
      webContents: {
        on: (ev, f) => { w.wcEvents[ev] = f; }, setWindowOpenHandler() {},
        send: (ch, payload) => { if (ch !== 'open-file') return; (w.subscribed ? w.shown : w.lost).push(payload.path); },
      },
      startLoad() { w.subscribed = false; w.wcEvents['did-start-loading']?.(); },
      finishLoad() { w.wcEvents['did-finish-load']?.(); },
      subscribe() { w.subscribed = true; },
      ready(sender = w.webContents) { ons['renderer-ready']?.({ sender }); },
    };
    windows.push(w);
    return w;
  }
  const fake = {
    app: {
      isPackaged: packaged, getName: () => 'VoltCAD Viewer', getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true,
      quit() {}, on: (ev, f) => { appEvents[ev] = f; }, whenReady: () => readyP,
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle() {}, on: appIpc(ons, () => windows.at(-1)?.webContents) },
    dialog: { showErrorBox: (t, m) => { throw new Error(`${t}: ${m}`); } },
    BrowserWindow: FakeWindow, shell: {}, net: {}, session: { defaultSession: { webRequest: { onBeforeRequest() {} } } },
    Menu: { setApplicationMenu() {}, buildFromTemplate: (t) => ({ t }) },
  };
  const orig = Module._load, origArgv = process.argv;
  if (argv) process.argv = argv;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  const appReady = async () => { readyResolve(); await wait(5); process.argv = origArgv; };
  const trusted = () => { try { return JSON.parse(fs.readFileSync(trustedFile, 'utf8')); } catch { return []; } };
  return { ons, appEvents, windows, appReady, trusted };
}

test('Windows soğuk başlangıç: "VoltCAD Viewer.exe" dosya.dwg — sayfa yüklendi ama abonelik yokken gönderilmez, hazır sinyalinde gösterilir', () => withPlatform('win32', async () => {
  const tmp = tmpDir();
  const f = path.join(tmp, 'Masaüstü proje', 'şçğ pano İ.dwg');
  fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, 'AC1015');
  const M = loadMain(tmp, { argv: ['C:\\Program Files\\VoltCAD Viewer\\VoltCAD Viewer.exe', f] });
  assert.ok(M.ons['renderer-ready'], "ana süreç 'renderer-ready' dinler");
  await M.appReady();
  const w = M.windows[0];
  w.startLoad();
  w.finishLoad(); // eski hata: ileti burada gidiyor, boot.js main.js'i henüz içe aktarmadığından kayboluyordu
  assert.deepEqual(w.lost, [], 'abonelikten önce ileti gönderilmez');
  assert.deepEqual(w.shown, []);
  await wait(5); // boot.js: dil kataloğu + main.js içe aktarımı
  w.subscribe();
  w.ready();
  await same(() => w.shown, [f], 'çizim gösterilir');
  assert.deepEqual(w.lost, []);
  assert.ok(M.trusted().includes(f), 'yol güvenilir listede');
  w.ready(); // ikinci sinyal aynı dosyayı yeniden açmaz
  await same(() => w.shown, [f]);
}));

test('İkinci örnek: başlangıç sürerken gelen dosya bekletilir; hazırken gelen hemen gösterilir', () => withPlatform('win32', async () => {
  const tmp = tmpDir();
  const a = path.join(tmp, 'a.dxf'), b = path.join(tmp, 'b.dwg'), exe = 'C:\\VoltCAD\\VoltCAD Viewer.exe';
  fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B');
  const M = loadMain(tmp, { argv: [exe] });
  await M.appReady();
  const w = M.windows[0];
  w.startLoad(); w.finishLoad();
  M.appEvents['second-instance']({}, [exe, a], tmp); // dosya ilişkilendirmesiyle çift tık, pencere henüz hazır değil
  assert.deepEqual(w.lost, []);
  w.subscribe(); w.ready();
  await same(() => w.shown, [a]);
  M.appEvents['second-instance']({}, [exe, 'b.dwg'], tmp); // göreli yol: ikinci örneğin çalışma dizinine göre
  await same(() => w.shown, [a, b]);
}));

test('Yeniden yükleme: yeni sayfa hazır olana kadar dosya bekletilir; yabancı göndericinin hazır sinyali yok sayılır', () => withPlatform('win32', async () => {
  const tmp = tmpDir();
  const a = path.join(tmp, 'a.dxf'), exe = 'C:\\VoltCAD\\VoltCAD Viewer.exe';
  fs.writeFileSync(a, 'A');
  const M = loadMain(tmp, { argv: [exe] });
  await M.appReady();
  const w = M.windows[0];
  w.startLoad(); w.finishLoad(); w.subscribe(); w.ready();
  w.startLoad(); // Ctrl+R / gezinme: abonelik gitti
  M.appEvents['second-instance']({}, [exe, a], tmp);
  assert.deepEqual(w.lost, [], 'yeniden yükleme sırasında gönderilmez');
  w.finishLoad(); w.subscribe();
  w.ready({ other: true }); // başka bir webContents (ör. yardım penceresi) ana pencere adına hazır diyemez
  assert.deepEqual(w.shown, []);
  w.ready();
  await same(() => w.shown, [a]);
}));

test('macOS: hazır olmadan gelen open-file ve argv yok — hazır sinyalinde gösterilir', () => withPlatform('darwin', async () => {
  const tmp = tmpDir();
  const f = path.join(tmp, 'ofis.dxf');
  fs.writeFileSync(f, 'A');
  const M = loadMain(tmp, { argv: ['/Applications/VoltCAD Viewer.app/Contents/MacOS/VoltCAD Viewer', '-psn_0_1'] });
  M.appEvents['open-file']({ preventDefault() {} }, f);
  await M.appReady();
  const w = M.windows[0];
  w.startLoad(); w.finishLoad();
  assert.deepEqual(w.lost, []);
  w.subscribe(); w.ready();
  await same(() => w.shown, [f]);
}));

test('Köprü ve oluşturucu: preload rendererReady açar, src/main.js aboneliğin ardından çağırır', () => {
  const pre = fs.readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(pre, /rendererReady:\s*\(\)\s*=>\s*ipcRenderer\.send\('renderer-ready'\)/);
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const sub = main.indexOf('desktop?.onOpenFile?.('), rdy = main.indexOf('desktop?.rendererReady?.()');
  assert.ok(sub > 0 && rdy > sub, 'hazır sinyali abonelikten sonra');
  const mc = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  assert.doesNotMatch(mc, /'did-finish-load',[^\n]*sendOpen/, "did-finish-load'da dosya gönderilmez");
});
