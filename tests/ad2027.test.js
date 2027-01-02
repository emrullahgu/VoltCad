// Ürün adı VoltCad 2027: ad her yerde aynı, kullanıcı verisi ve kimlik eski yerinde
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const P = require('../electron/platform.cjs'), I = require('../electron/instance.cjs');
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const NAME = 'VoltCad 2027', VIEWER = 'VoltCAD Viewer', OLD = 'VoltCad 2026';
const pkg = JSON.parse(rd('package.json'));
const roaming = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-ad2027-'));
const profile = (dir, text = 'x') => { fs.mkdirSync(path.join(dir, 'IndexedDB'), { recursive: true }); fs.writeFileSync(path.join(dir, 'voltcad-profile.json'), text); };
/** Electron gibi: getPath('userData') varsayılan klasörü oluşturur */
function fakeApp(root, { name = NAME, userData = null } = {}) {
  let ud = userData; const names = [];
  return {
    names, getName: () => name, setName: (n) => { name = n; names.push(n); },
    getPath: (k) => { if (k === 'appData') return root; if (ud) return ud; const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); return d; },
    setPath: (k, v) => { assert.equal(k, 'userData'); ud = v; },
  };
}
const chosen = (root, o, fsx) => { const a = fakeApp(root, o); const r = P.pinUserData(a, fsx); return [r, path.basename(a.getPath('userData'))]; };

test('ad: paket, pencere, web sayfası, bildirim, Linux menüsü ve dosya adları aynı; eski ad kalmadı', () => {
  assert.equal(pkg.productName, NAME); assert.equal(pkg.build.productName, NAME); assert.equal(P.APP_NAME, NAME);
  assert.match(rd('src/config.js'), new RegExp(`APP_NAME = '${NAME}'`));
  assert.equal(pkg.build.linux.desktop.entry.Name, NAME); assert.ok(pkg.build.linux.description.includes(NAME)); assert.ok(pkg.build.dmg.title.startsWith(NAME));
  for (const k of ['win', 'nsis', 'portable', 'mac', 'linux']) assert.match(pkg.build[k].artifactName, /^VoltCad-2027-/, k);
  for (const f of ['package.json', 'index.html', 'public/manifest.webmanifest', 'src/config.js', 'src/main.js', 'src/boot.js', 'README.md', '.github/workflows/ci.yml', '.github/workflows/release.yml',
    'electron/main.cjs', 'electron/hang.cjs', 'electron/crashguard.cjs']) assert.doesNotMatch(rd(f), /VoltCad[ -]2026/, f);
  for (const f of ['index.html', 'public/manifest.webmanifest']) assert.ok(rd(f).includes(NAME), f);
  assert.equal(/class="brand-year">([^<]*)</.exec(rd('index.html'))[1], '2027', 'üst şeritte logonun yanındaki yıl');
});
test('ad: sayfa başlığının 12 çevirisi yeni anahtarla duruyor', () => {
  const key = /<title data-i18n="([^"]+)"/.exec(rd('index.html'))[1]; assert.ok(key.startsWith(NAME));
  const langs = fs.readdirSync(new URL('../src/locales/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'tr').map((d) => d.name);
  assert.equal(langs.length, 12);
  for (const l of langs) { const v = JSON.parse(rd(`src/locales/${l}/core.json`))[key]; assert.ok(v && v.startsWith(NAME) && v !== key, l); }
});
test('kimlik: uygulama ve güncelleme kimliği, dosya türleri değişmedi; yılsız program dosyası ve Linux klasörü', () => {
  assert.equal(pkg.name, 'voltcad-viewer'); assert.equal(pkg.build.appId, 'tr.voltcad.viewer'); assert.equal(pkg.build.nsis.guid, undefined, 'kimlik appId\'den türer');
  assert.equal(pkg.build.linux.executableName, 'voltcad-viewer'); assert.equal(pkg.build.extraMetadata.desktopName, 'voltcad-viewer.desktop');
  assert.equal(require('../electron/updater.cjs').PRODUCT, 'voltcad-viewer'); assert.match(rd('electron/main.cjs'), /setAppUserModelId\('tr\.voltcad\.viewer'\)/);
  assert.equal(pkg.build.win.executableName, 'VoltCad'); // kurulum klasörü denetimi "VoltCad 2026" yolunda bu adı arar: iç içe klasör açılmaz, açık eski program bulunur
  for (const s of ['dist:linux', 'dist:all']) assert.match(pkg.scripts[s], /-c\.productName=VoltCad /);
  assert.match(rd('src/lispmore.js'), /'Software\\\\VoltCAD\\\\2026'/, 'AutoLISP programlarının saklı ayar yolu: ad değil, kimlik');
  const U = require('../electron/updater.cjs');
  for (const [n, kind] of [['VoltCad-2027-Setup-0.9.0-x64.exe', 'nsis'], ['VoltCad-2027-Portable-0.9.0-x64.exe', 'portable'], ['VoltCad-2026-Setup-0.9.0-x64.exe', 'nsis']]) assert.equal(U.classifyArtifact(n).kind, kind);
});
test('kurulum: eski program dosyasına elle bağlanmış "Birlikte aç" kaydı yeni dosyaya çevrilir, yalnız kurulum klasöründe', () => {
  const nsh = rd('build/installer.nsh'), m = nsh.slice(nsh.indexOf('!macro vcMoveOpenWith'), nsh.indexOf('!macro customInstall'));
  assert.ok(m.includes('${if} $R9 == `"$INSTDIR\\${OLDEXE}" "%1"`')); assert.ok(m.includes('`"$appExe" "%1"`'));
  const c = nsh.slice(nsh.indexOf('!macro customInstall'), nsh.indexOf('!macro customUnInstall'));
  for (const e of [`${OLD}.exe`, `${VIEWER}.exe`]) assert.ok(c.includes(`vcMoveOpenWith "${e}"`), e);
});
test('kurulum: seçilen klasörde başka dosyalar varsa alt klasör açılır (güncelleme ve kaldırma kurulum klasörünün tamamını siler)', () => {
  const nsh = rd('build/installer.nsh'), m = nsh.slice(nsh.indexOf('!macro customPageAfterChangeDir'));
  const body = m.slice(0, m.indexOf('!macroend'));
  assert.match(body, /!undef MUI_PAGE_CUSTOMFUNCTION_PRE\s+!define MUI_PAGE_CUSTOMFUNCTION_PRE vcInstFilesPre/);
  assert.match(body, /InstallLocation[\s\S]*\$\{if\} \$R9 != \$INSTDIR[\s\S]*DirState[\s\S]*StrCpy \$INSTDIR "\$INSTDIR\\\$\{APP_FILENAME\}"[\s\S]*Call instFilesPre/);
  // dayanılan şablon: işlev adı ve kancanın yeri değişirse burada görülsün
  const tpl = rd('node_modules/app-builder-lib/templates/nsis/assistedInstaller.nsh');
  assert.ok(tpl.indexOf('!define MUI_PAGE_CUSTOMFUNCTION_PRE instFilesPre') < tpl.indexOf('!insertmacro customPageAfterChangeDir'));
  assert.ok(tpl.indexOf('!insertmacro customPageAfterChangeDir') < tpl.indexOf('!insertmacro MUI_PAGE_INSTFILES'));
});

test('kullanıcı klasörü: yalnız en eski, yalnız 2026, ikisi, hiçbiri', () => {
  const a = roaming(); profile(path.join(a, VIEWER)); assert.deepEqual(chosen(a), [true, VIEWER]);
  const b = roaming(); profile(path.join(b, OLD)); assert.deepEqual(chosen(b), [true, VIEWER], '2026 sürümü de bu klasörü hiç okumadı: iki program her zaman aynı klasörde'); assert.ok(fs.existsSync(path.join(b, OLD, 'voltcad-profile.json')), 'silinmez');
  const c = roaming(); profile(path.join(c, VIEWER)); profile(path.join(c, OLD)); assert.deepEqual(chosen(c), [true, VIEWER], 'bütün 2026 sürümleri buraya yazdı');
  const d = roaming(); assert.deepEqual(chosen(d), [true, VIEWER]);
  assert.deepEqual(fs.readdirSync(d), [], 'yıllı boş klasör bırakılmaz');
});
test('kullanıcı klasörü: 2026 sürümünün boş bıraktığı klasör profil sayılmaz; dolu klasör silinmez', () => {
  const a = roaming(); fs.mkdirSync(path.join(a, OLD)); assert.deepEqual(chosen(a), [true, VIEWER]); assert.ok(fs.existsSync(path.join(a, OLD)));
  const b = roaming(); fs.mkdirSync(path.join(b, NAME)); fs.writeFileSync(path.join(b, NAME, 'not.txt'), 'x'); chosen(b); assert.ok(fs.existsSync(path.join(b, NAME, 'not.txt')));
});
test('kullanıcı klasörü: --user-data-dir dokunulmaz; erişilemeyen asıl profil yerine başkası açılmaz', () => {
  const a = roaming(), own = path.join(a, 'deneme'); profile(path.join(a, VIEWER));
  assert.deepEqual(chosen(a, { userData: own }), [false, 'deneme']);
  profile(path.join(a, OLD));
  const denied = { ...fs, statSync: (p) => { if (String(p).includes(VIEWER)) throw Object.assign(new Error('izin yok'), { code: 'EACCES' }); return fs.statSync(p); } };
  assert.deepEqual(chosen(a, {}, denied), [true, VIEWER]);
  const ro = { ...fs, rmdirSync: () => { throw Object.assign(new Error('salt okunur'), { code: 'EPERM' }); } };
  assert.deepEqual(chosen(a, {}, ro), [true, VIEWER]);
});
test('parola kasası: macOS / Linux\'ta açılışta eski ad, hazır olunca görünen ad; Windows\'ta ad değişmez', () => {
  for (const pl of ['darwin', 'linux']) { const a = fakeApp(roaming()); const back = P.holdSecretName(a, pl); assert.equal(a.getName(), OLD); back(); assert.equal(a.getName(), NAME); }
  const w = fakeApp(roaming()); P.holdSecretName(w, 'win32')(); assert.deepEqual(w.names, []);
});

/** electron/main.cjs: gerçek adla, kilidi kullanıcı klasörüne bağlı sahte Electron */
function start(root, { name = NAME, argv, locks, env = {} }) {
  const H = {}, ons = {}, app = {}, wins = [], ctl = { quit: 0 };
  let go; const ready = new Promise((r) => { go = r; });
  const base = fakeApp(root, { name });
  function Win(opts) { const w = { opts, sent: [], ev: {}, wc: {}, loadURL() {}, on: (e, f) => { w.ev[e] = f; }, isDestroyed: () => false, isMinimized: () => false, setTitle() {}, restore() {}, show() {}, focus() {},
    webContents: { on: (e, f) => { w.wc[e] = f; }, setWindowOpenHandler() {}, send: (ch, p) => w.sent.push([ch, p]) } }; wins.push(w); return w; }
  const fake = {
    app: { ...base, isPackaged: true, getVersion: () => '0.9.0', quit() { ctl.quit++; }, on: (e, f) => { app[e] = f; }, whenReady: () => ready,
      requestSingleInstanceLock(data) { const k = base.getPath('userData'), cur = locks.get(k); if (cur) { cur['second-instance']({}, argv, root, data); return false; } locks.set(k, app); return true; } },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} }, shell: {}, net: {}, BrowserWindow: Win,
    ipcMain: { handle: appIpc(H, () => wins.at(-1)?.webContents), on: appIpc(ons, () => wins.at(-1)?.webContents) },
    dialog: { showMessageBox: async () => ({ response: 0 }), showMessageBoxSync: () => 0, showErrorBox() {} }, Menu: { setApplicationMenu() {}, buildFromTemplate: (t) => t },
  };
  const orig = Module._load, argv0 = process.argv, env0 = { ...process.env };
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  process.argv = argv; Object.assign(process.env, env);
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; for (const k of Object.keys(env)) { if (k in env0) process.env[k] = env0[k]; else delete process.env[k]; } }
  return { wins, ctl, ons, userData: () => base.getPath('userData'), async ready() { go(); await new Promise((r) => setTimeout(r, 20)); process.argv = argv0; }, done() { process.argv = argv0; } };
}
const until = async (f) => { for (let i = 0; i < 250 && !f(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(f()); };

test('eski ve yeni program birlikte: ikincisi aynı kilide takılır, çift tıklanan çizim açık pencereye gider', async () => {
  for (const [first, second] of [[OLD, NAME], [NAME, OLD]]) {
    const root = roaming(), locks = new Map(), f = path.join(root, 'Şalt.dxf'); fs.writeFileSync(f, 'x'); profile(path.join(root, VIEWER));
    const A = start(root, { name: first, argv: ['a.exe'], locks }); await A.ready();
    A.wins[0].wc['did-finish-load']?.(); A.ons['renderer-ready']({});
    const B = start(root, { name: second, argv: ['b.exe', f], locks }); B.done();
    assert.equal(B.userData(), A.userData()); assert.equal(path.basename(A.userData()), VIEWER);
    await until(() => A.wins[0].sent.some(([c, p]) => c === 'open-file' && p.path === f));
    assert.equal(B.wins.length, 0);
    if (process.platform === 'win32') { assert.match(fs.readFileSync(path.join(A.userData(), I.FILE), 'utf8'), /[0-9a-f-]{36}$/, 'açık program yanıt verdi'); await until(() => B.ctl.quit === 1); }
  }
});
test('"VoltCad 2026" klasöründe profil olsa da eski ve yeni program ayrı profil açmaz', async () => {
  const root = roaming(), locks = new Map(); profile(path.join(root, OLD));
  const A = start(root, { argv: ['a.exe'], locks }); await A.ready();
  const B = start(root, { name: OLD, argv: ['b.exe'], locks }); B.done();
  assert.equal(path.basename(A.userData()), VIEWER); assert.equal(B.userData(), A.userData()); assert.equal(B.wins.length, 0);
});
test('taşınabilir sürüm aynı kullanıcı klasörünü kullanır; pencere başlığı yeni ad', async () => {
  const root = roaming(); profile(path.join(root, VIEWER));
  const A = start(root, { argv: ['a.exe'], locks: new Map(), env: { PORTABLE_EXECUTABLE_DIR: root } }); await A.ready();
  assert.equal(path.basename(A.userData()), VIEWER); assert.equal(A.wins[0].opts.title, NAME);
});
