// Çoklu platform masaüstü kabuğu: macOS 'open-file' olayı, macOS asgari menüsü (⌘C/⌘V/⌘Q rolleri),
// Linux AppImage'ın %U ile verdiği file:// argümanları. Electron sahte nesnelerle yüklenir; process.platform taklit edilir
// (bu makinede macOS/Linux yok — gerçek Finder / masaüstü davranışı burada denenemez).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const A = require('../electron/openargs.cjs');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-plat-'));
const tick = () => new Promise((r) => setTimeout(r, 0));

function withPlatform(p, fn) {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...desc, value: p });
  return Promise.resolve().then(fn).finally(() => Object.defineProperty(process, 'platform', desc));
}

/** main.cjs'yi sahte electron ile yükler; whenReady elle çözülür (macOS'ta open-file hazır olmadan önce gelebilir) */
function loadMain(tmp, { argv } = {}) {
  const appOn = {}, wcOn = {}, sent = [], menus = [], calls = { focus: 0, restore: 0 };
  let ready;
  const readyP = new Promise((r) => { ready = r; });
  const fakeWin = {
    loadURL() {}, on() {}, isDestroyed: () => false, setTitle() {}, isMinimized: () => true,
    restore() { calls.restore++; }, focus() { calls.focus++; },
    webContents: { on: (n, f) => { wcOn[n] = f; }, setWindowOpenHandler() {}, send: (ch, d) => sent.push([ch, d]) },
  };
  const fake = {
    app: {
      isPackaged: false, getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true, quit() {},
      on: (n, f) => { appOn[n] = f; }, whenReady: () => readyP,
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle() {}, on() {} },
    dialog: { showErrorBox: (t, m) => { throw new Error(`${t}: ${m}`); } },
    BrowserWindow: function () { return fakeWin; }, shell: {}, net: {},
    Menu: { setApplicationMenu: (m) => menus.push(m), buildFromTemplate: (tpl) => ({ tpl }) },
  };
  const orig = Module._load, origArgv = process.argv;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  return {
    appOn, sent, menus, calls,
    async start() { // hazır olayı: menü + argv; ardından pencere yüklenir
      if (argv) process.argv = argv;
      try { ready(); await tick(); await tick(); } finally { process.argv = origArgv; }
      wcOn['did-finish-load']();
    },
    openFile(p) { let prevented = false; appOn['open-file']({ preventDefault: () => { prevented = true; } }, p); return prevented; },
    opened: () => sent.filter(([ch]) => ch === 'open-file').map(([, d]) => d.path),
  };
}

test('macOS: menü null değil; uygulama + Düzen + Pencere rolleri (⌘C/⌘V/⌘A/⌘Z, ⌘Q)', () => withPlatform('darwin', async () => {
  const M = loadMain(tmpDir());
  await M.start();
  assert.equal(M.menus.length, 1);
  assert.deepEqual(M.menus[0].tpl.map((m) => m.role), ['appMenu', 'editMenu', 'windowMenu']);
}));

for (const p of ['win32', 'linux']) {
  test(`${p}: uygulama menüsü gizli kalır (null)`, () => withPlatform(p, async () => {
    const M = loadMain(tmpDir());
    await M.start();
    assert.deepEqual(M.menus, [null]);
  }));
}

test('macOS: uygulama hazır olmadan gelen open-file saklanır, pencere yüklenince açılır (argv ile ezilmez)', () => withPlatform('darwin', async () => {
  const tmp = tmpDir();
  const f = path.join(tmp, 'pano.dwg'); fs.writeFileSync(f, 'X');
  const M = loadMain(tmp, { argv: [process.execPath, 'main.cjs', '-psn_0_12345'] });
  assert.equal(M.openFile(f), true, 'preventDefault çağrılmalı');
  assert.deepEqual(M.opened(), []);
  await M.start();
  assert.deepEqual(M.opened(), [f]);
}));

test('macOS: çalışırken gelen open-file pencereyi öne alır ve dosyayı gönderir; uygun olmayanlar yok sayılır', () => withPlatform('darwin', async () => {
  const tmp = tmpDir();
  const a = path.join(tmp, 'a.dxf'), b = path.join(tmp, 'b.vcad'), exe = path.join(tmp, 'x.app');
  fs.writeFileSync(a, 'A'); fs.writeFileSync(b, 'B'); fs.writeFileSync(exe, 'E');
  const M = loadMain(tmp);
  await M.start();
  M.openFile(a);
  assert.deepEqual(M.opened(), [a]);
  assert.equal(M.calls.restore, 1); assert.equal(M.calls.focus, 1);
  assert.equal(M.openFile(exe), true); // olay yine tüketilir ama dosya açılmaz
  M.openFile(path.join(tmp, 'yok.dwg'));
  M.openFile(undefined);
  M.openFile(b);
  assert.deepEqual(M.opened(), [a, b]);
}));

test('Linux AppImage (%U): file:// argümanı yerel yola çevrilip açılır; second-instance argv de', () => withPlatform('linux', async () => {
  const tmp = tmpDir();
  const f = path.join(tmp, 'boşluklu ad.dxf'); fs.writeFileSync(f, 'X');
  const g = path.join(tmp, 'ikinci.dwg'); fs.writeFileSync(g, 'Y');
  const M = loadMain(tmp, { argv: [process.execPath, 'main.cjs', '--no-sandbox', url.pathToFileURL(f).href] });
  await M.start();
  assert.deepEqual(M.opened(), [f]);
  M.appOn['second-instance']({}, [process.execPath, 'main.cjs', url.pathToFileURL(g).href]);
  assert.deepEqual(M.opened(), [f, g]);
}));

// ---------- openargs: POSIX yolları (Windows'ta da path/url'nin POSIX biçimiyle) ----------
const posix = (files) => ({ exists: (p) => files.includes(p), toPath: (u) => url.fileURLToPath(u, { windows: false }) });

test('openargs: file:// (POSIX, yüzde kodlu) → yol; uzak ana makineli adres reddedilir', () => {
  const o = posix(['/home/u/a b.dwg', '/home/u/çizim.dxf']);
  assert.equal(A.openablePath('file:///home/u/a%20b.dwg', o), '/home/u/a b.dwg');
  assert.equal(A.openablePath(url.pathToFileURL('/home/u/çizim.dxf', { windows: false }).href, o), '/home/u/çizim.dxf');
  assert.equal(A.openablePath('/home/u/a b.dwg', o), '/home/u/a b.dwg');
  assert.equal(A.openablePath('file://sunucu/home/u/a%20b.dwg', o), null); // POSIX'te ana makine adı desteklenmez
  assert.equal(A.openablePath('file:///home/u/yok.dwg', o), null);
  assert.equal(A.openablePath('file:///home/u/a.exe', { ...o, exists: () => true }), null);
  assert.equal(A.openablePath(42, o), null);
});

test('openargs: argv — uygulamanın kendi argümanları atlanır, ilk açılabilir dosya döner', () => {
  const o = posix(['/x/a.dwg', '/x/b.dxf']);
  assert.equal(A.fileFromArgv(['/opt/VoltCAD Viewer/voltcad-viewer', '--no-sandbox', 'file:///x/a.dwg', '/x/b.dxf'], { skip: 1, ...o }), '/x/a.dwg');
  assert.equal(A.fileFromArgv(['/x/a.dwg', 'main.cjs'], { skip: 2, ...o }), null); // atlanan konumdaki dosya sayılmaz
  assert.equal(A.fileFromArgv(['app', '-psn_0_1'], { skip: 1, ...o }), null);
  assert.equal(A.fileFromArgv(null, { skip: 1, ...o }), null);
});

// ---------- Paketleme yapılandırması ve iş akışları (bu makinede macOS/Linux paketi derlenemediği için yapısal denetim) ----------
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('package.json: pencere simgesi app.asar içinde; dosya türü adları (Windows ProgID) korunur, açıklamalar Türkçe', () => {
  const b = pkg.build;
  assert.ok(b.files.includes('build/icon.png'), 'main.cjs BrowserWindow icon: build/icon.png paketlenmeli (Linux pencere simgesi)');
  const fa = Object.fromEntries(b.fileAssociations.map((f) => [f.ext, f]));
  // NSIS 'name' değerini ProgID olarak yazar: değişirse eski kurulumların kayıtları sahipsiz kalır
  assert.deepEqual(Object.fromEntries(Object.entries(fa).map(([k, f]) => [k, f.name])),
    { vcad: 'VoltCAD Projesi', dwg: 'AutoCAD Drawing', dxf: 'Drawing Exchange Format', lsp: 'AutoLISP', scr: 'AutoCAD Script' });
  assert.equal(fa.vcad.description, 'VoltCAD Projesi');
  for (const f of Object.values(fa)) assert.doesNotMatch(f.description || '', /\b(project|drawing|program|script)\b/, `${f.ext}: Gezgin "Tür" sütununda İngilizce görünür`);
  // sistemin dwg/dxf MIME türleri yeniden tanımlanmaz (shared-mime-info'da İngilizce yorum + genel simge ile ezilmesin), yalnız anılır
  assert.equal(fa.dwg.mimeType, undefined); assert.equal(fa.dxf.mimeType, undefined);
  assert.deepEqual(b.linux.mimeTypes, ['image/vnd.dwg', 'image/vnd.dxf']);
  assert.equal(fa.vcad.mimeType, 'application/x-voltcad');
});

let yaml = null;
try { yaml = require('js-yaml'); } catch { /* electron-builder ile gelir; yoksa atlanır */ }
const wf = (n) => yaml.load(fs.readFileSync(new URL(`../.github/workflows/${n}`, import.meta.url), 'utf8'));

test('iş akışları: sürüm paketleri CI\'yı (pdfinfo + Windows C:\\tmp kurulumu dahil) çağırır, kendi başına npm test koşmaz', { skip: !yaml && 'js-yaml yok' }, () => {
  const ci = wf('ci.yml'), rel = wf('release.yml');
  assert.ok('workflow_call' in ci.on);
  const names = ci.jobs.test.steps.map((s) => `${s.name || ''} ${s.run || ''}`);
  assert.ok(names.some((s) => /poppler-utils/.test(s)) && names.some((s) => /brew install poppler/.test(s)) && names.some((s) => /mingw-w64-x86_64-poppler/.test(s) && /C:\\tmp/.test(s)));
  assert.equal(rel.jobs.ci.uses, './.github/workflows/ci.yml');
  assert.equal(rel.jobs.build.needs, 'ci');
  assert.ok(!rel.jobs.build.steps.some((s) => /npm test/.test(s.run || '')));
  assert.equal(rel.jobs.release.needs, 'build');
  assert.ok(!fs.existsSync(new URL('../.github/workflows/windows.yml', import.meta.url)), 'aynı etikette yarışan ikinci iş akışı olmamalı');
});
