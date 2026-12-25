// Electron 45 yükseltmesi: kırıcı değişikliklere karşı korunan değişmezler. Electron başlatılmaz; ana süreç sahte
// electron modülüyle yüklenir, geri kalanı kaynak / package.json / iş akışı metni üzerinde saf denetimlerdir.
// - 43: defaultPath verilmeyen aç / kaydet pencereleri İndirilenler'de açılır → son klasörü kendimiz veririz
// - 44: macOS 12, Windows ia32, Linux armv7l desteği kalktı → mac en az 13.0, yalnız x64 / arm64 hedefleri
// - 45: korumalı (sandbox) preload'da Buffer / setImmediate / Node modül taklitleri yok; window.open çocuğu açanla aynı
//       sandbox durumunda değilse ayrı süreçte açılır (window.open null döner) → ana pencere sandbox: true kalmalı
// - 42: electron artık postinstall'da inmiyor; ELECTRON_SKIP_BINARY_DOWNLOAD desteklenmiyor
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './_env.js';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const plat = require('../electron/platform.cjs');

// ---------------------------------------------------------------- saf yardımcılar
test('dialogDir: oturumdaki son klasör → güvenilir listedeki en yeni dosyanın klasörü → Belgeler; olmayan klasör atlanır', async () => {
  const W = 'win32';
  const has = (set) => (d) => set.has(d);
  assert.equal(await plat.dialogDir({ recent: 'C:\\a', trustedLast: 'D:\\b\\x.dwg', fallback: 'C:\\Docs', exists: has(new Set(['C:\\a', 'D:\\b'])), platform: W }), 'C:\\a');
  assert.equal(await plat.dialogDir({ recent: 'C:\\gone', trustedLast: 'D:\\b\\x.dwg', fallback: 'C:\\Docs', exists: has(new Set(['D:\\b'])), platform: W }), 'D:\\b');
  assert.equal(await plat.dialogDir({ recent: null, trustedLast: 'D:\\gone\\x.dwg', fallback: 'C:\\Docs', exists: has(new Set()), platform: W }), 'C:\\Docs');
  assert.equal(await plat.dialogDir({ trustedLast: '/home/u/cad/plan.dxf', exists: () => true, platform: 'linux' }), '/home/u/cad');
  assert.equal(await plat.dialogDir({}), undefined); // hiçbiri yok: Electron'un varsayılanı
});

test('dialogDir: exists eşzamansız olabilir (Promise döndüren denetim beklenir)', async () => {
  const later = (set) => (d) => new Promise((r) => setTimeout(() => r(set.has(d)), 5));
  assert.equal(await plat.dialogDir({ recent: 'C:\\gone', trustedLast: 'D:\\b\\x.dwg', fallback: 'C:\\Docs', exists: later(new Set(['D:\\b'])), platform: 'win32' }), 'D:\\b');
});

test('dirExists: eşzamansız stat; klasör → true, dosya / hata → false; yanıt gecikirse süre dolunca false (ana süreç beklemez)', async () => {
  const dir = { isDirectory: () => true }, file = { isDirectory: () => false };
  assert.equal(await plat.dirExists('C:\\a', { stat: async () => dir }), true);
  assert.equal(await plat.dirExists('C:\\a\\x.dwg', { stat: async () => file }), false);
  assert.equal(await plat.dirExists('Z:\\yok', { stat: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } }), false);
  assert.equal(await plat.dirExists('Z:\\yok', { stat: () => { throw new Error('eşzamanlı hata'); } }), false);
  const t0 = Date.now();
  assert.equal(await plat.dirExists('\\\\kopuk\\pay', { stat: () => new Promise(() => {}), timeoutMs: 50 }), false); // asılı SMB
  assert.ok(Date.now() - t0 < 1000);
  // gerçek dosya sistemi
  assert.equal(await plat.dirExists(tmpDir()), true);
  assert.equal(await plat.dirExists(path.join(tmpDir(), 'olmayan-klasor-xyz')), false);
});

test('main.cjs: dosya penceresi başlangıç klasörü eşzamanlı stat yapmaz (startDir async, plat.dirExists kullanır)', () => {
  const src = read('electron/main.cjs');
  const m = src.match(/async function startDir\(\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'startDir async olmalı');
  assert.doesNotMatch(m[0], /statSync|existsSync/);
  assert.match(m[0], /plat\.dirExists/);
  const calls = (src.match(/startDir\(\)/g) || []).length - 1; // bildirim hariç
  assert.equal((src.match(/await startDir\(\)/g) || []).length, calls, 'her çağrı await ile yapılmalı');
  assert.equal(calls, 3);
});

test('dialogDefaultPath: yalnız dosya adı klasöre eklenir; dizin parçaları ve ../ atılır', () => {
  assert.equal(plat.dialogDefaultPath('C:\\Proje', '..\\..\\yeni.vcad', 'win32'), 'C:\\Proje\\yeni.vcad');
  assert.equal(plat.dialogDefaultPath('C:\\Proje', '../../yeni.vcad', 'win32'), 'C:\\Proje\\yeni.vcad');
  assert.equal(plat.dialogDefaultPath('/home/u/cad', '../../etc/x.dxf', 'linux'), '/home/u/cad/x.dxf');
  assert.equal(plat.dialogDefaultPath('/home/u/cad', undefined, 'darwin'), '/home/u/cad');
  assert.equal(plat.dialogDefaultPath(undefined, 'a.dxf', 'linux'), 'a.dxf');
  assert.equal(plat.dialogDefaultPath(undefined, undefined, 'linux'), undefined);
});

// ---------------------------------------------------------------- ana süreç (sahte electron)
function loadMain(tmp, { documents } = {}) {
  const handlers = {};
  const ctl = { opens: [], saves: [], opened: null, chosen: null };
  const fake = {
    app: {
      isPackaged: false, requestSingleInstanceLock: () => false, quit() {}, on() {}, whenReady: () => new Promise(() => {}),
      getPath: (k) => (k === 'documents' ? documents : path.join(tmp, 'userData')),
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers), on() {} },
    dialog: {
      showOpenDialog: async (_w, o) => { ctl.opens.push(o); return ctl.opened ? { canceled: false, filePaths: [ctl.opened] } : { canceled: true, filePaths: [] }; },
      showSaveDialog: async (_w, o) => { ctl.saves.push(o); return ctl.chosen ? { canceled: false, filePath: ctl.chosen } : { canceled: true }; },
      showMessageBox: async () => ({ response: 1 }),
    },
    BrowserWindow: function () {}, shell: {}, Menu: { setApplicationMenu() {} }, net: {},
  };
  const id = require.resolve('../electron/main.cjs');
  delete require.cache[id];
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  try { require(id); } finally { Module._load = orig; delete require.cache[id]; }
  return { handlers, ctl };
}

test('Electron 43+: açma / kaydetme / KİMDE pencereleri son kullanılan klasörde açılır (İndirilenler değil)', async () => {
  const tmp = tmpDir('vc-e45-');
  const docs = path.join(tmp, 'Belgeler');
  fs.mkdirSync(docs);
  const { handlers, ctl } = loadMain(tmp, { documents: docs });
  // ilk açılış: hiçbir dosya yok → Belgeler
  await handlers['open-file']({}, null);
  assert.equal(ctl.opens.at(-1).defaultPath, docs);
  // bir çizim açılınca sonraki pencereler onun klasöründe açılır
  const projDir = path.join(tmp, 'proje');
  fs.mkdirSync(projDir);
  const dwg = path.join(projDir, 'pano.dxf');
  fs.writeFileSync(dwg, '0\nEOF\n');
  ctl.opened = dwg;
  assert.equal((await handlers['open-file']({}, null)).name, 'pano.dxf');
  ctl.opened = null;
  await handlers['open-file']({}, null);
  assert.equal(ctl.opens.at(-1).defaultPath, projDir);
  await handlers['lock-whohas']({});
  assert.equal(ctl.opens.at(-1).defaultPath, projDir);
  // yalnız ad verilen kaydetme: ad son klasöre eklenir, dizin parçaları atılır
  await handlers['save-file']({}, { defaultName: '../../rapor.pdf', data: 'x' });
  assert.equal(ctl.saves.at(-1).defaultPath, path.join(projDir, 'rapor.pdf'));
  // başka klasöre kaydedilince o klasör hatırlanır
  const outDir = path.join(tmp, 'cikti');
  fs.mkdirSync(outDir);
  ctl.chosen = path.join(outDir, 'rapor.pdf');
  assert.equal(await handlers['save-file']({}, { defaultName: 'rapor.pdf', data: 'x' }), ctl.chosen);
  await handlers['open-file']({}, null);
  assert.equal(ctl.opens.at(-1).defaultPath, outDir);
});

test('Electron 43+: yeniden başlatınca son klasör güvenilir listeden gelir; silinmiş klasör yerine Belgeler', async () => {
  const tmp = tmpDir('vc-e45b-');
  const docs = path.join(tmp, 'Belgeler');
  const projDir = path.join(tmp, 'proje');
  fs.mkdirSync(docs); fs.mkdirSync(projDir);
  const f = path.join(projDir, 'a.vcad');
  fs.writeFileSync(f, '{}');
  { const { handlers, ctl } = loadMain(tmp, { documents: docs }); ctl.opened = f; await handlers['open-file']({}, null); }
  // "yeniden başlatma": modül yeniden yüklenir, oturum belleği boş; userData/trusted-paths.json kalır
  let m = loadMain(tmp, { documents: docs });
  await m.handlers['open-file']({}, null);
  assert.equal(m.ctl.opens.at(-1).defaultPath, projDir);
  fs.rmSync(projDir, { recursive: true, force: true });
  m = loadMain(tmp, { documents: docs });
  await m.handlers['open-file']({}, null);
  assert.equal(m.ctl.opens.at(-1).defaultPath, docs);
});

// ---------------------------------------------------------------- kaynak değişmezleri
test('güvenlik: her BrowserWindow sandbox: true; ana pencere contextIsolation açık, nodeIntegration kapalı', () => {
  const src = read('electron/main.cjs') + read('electron/ipc/plot.cjs');
  const prefs = [...src.matchAll(/webPreferences:\s*\{([^}]*)\}/g)].map((m) => m[1]);
  assert.ok(prefs.length >= 2, 'ana pencere + yazdırma penceresi');
  for (const p of prefs) {
    assert.match(p, /sandbox:\s*true/);
    assert.doesNotMatch(p, /nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false/);
  }
  assert.ok(prefs.some((p) => /contextIsolation:\s*true/.test(p) && /nodeIntegration:\s*false/.test(p) && /preload:/.test(p)));
  // Electron 45: window.open çocuğu açanla aynı sandbox durumunda kalmalı, yoksa printCanvas null alır
  assert.doesNotMatch(src, /overrideBrowserWindowOptions/);
  assert.doesNotMatch(src, /sandbox:\s*false/);
});

test('Electron 45: korumalı preload yalnız electron modülünü ister; Buffer / setImmediate / clearImmediate / events kullanmaz', () => {
  const src = read('electron/preload.cjs').replace(/\/\/.*$/gm, '');
  const reqs = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(reqs)], ['electron']);
  assert.doesNotMatch(src, /\bBuffer\b|\bsetImmediate\b|\bclearImmediate\b/);
  // ipcRenderer artık yerel EventEmitter: statik yardımcılar (once / listenerCount / init) yok
  assert.doesNotMatch(src, /EventEmitter\.|events\.once|\bonce\(\s*ipcRenderer/);
});

test('package.json: electron 45, electron-builder ≥ 26.18.1 (electron_wer.dll), mac ≥ 13.0, yalnız 64 bit hedefler', () => {
  const pkg = JSON.parse(read('package.json'));
  const major = (v) => Number(String(v).replace(/^[^\d]*/, '').split('.')[0]);
  assert.equal(major(pkg.devDependencies.electron), 45);
  const [bMaj, bMin, bPat] = pkg.devDependencies['electron-builder'].replace(/^[^\d]*/, '').split('.').map(Number);
  assert.ok(bMaj > 26 || (bMaj === 26 && (bMin > 18 || (bMin === 18 && bPat >= 1))), 'electron-builder ^26.18.1');
  assert.equal(pkg.build.mac.minimumSystemVersion, '13.0');
  assert.match(pkg.engines.node, />=\s*22\.12/);
  for (const os of ['win', 'mac', 'linux']) {
    for (const t of pkg.build[os].target) for (const a of t.arch) assert.ok(['x64', 'arm64'].includes(a), `${os}/${t.target}: ${a}`);
  }
  for (const s of Object.values(pkg.scripts)) assert.doesNotMatch(s, /--ia32|--armv7l/);
});

test('iş akışları ve belgeler: ELECTRON_SKIP_BINARY_DOWNLOAD artık yok (Electron 42+ desteklemiyor)', () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  for (const f of fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) assert.doesNotMatch(read(path.join('.github', 'workflows', f)), /ELECTRON_SKIP_BINARY_DOWNLOAD/, f);
  for (const f of ['README.md', 'docs/features/platforms.md']) assert.doesNotMatch(read(f), /ELECTRON_SKIP_BINARY_DOWNLOAD\s*=/, f); // anılabilir, önerilemez
});
