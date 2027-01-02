// VoltCAD masaüstü kabuğu — işletim sistemine (Windows / macOS / Linux) bağlı saf yardımcılar.
// Electron'a bağımlı değildir: yol modülü (path.win32 / path.posix), platform adı ve fs.existsSync dışarıdan verilebilir;
// böylece Windows'ta çalışan testler macOS / Linux davranışını da sınar (bkz. tests/electron-platform.test.js).
'use strict';
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { t, tc } = require('./i18n.cjs'); // menü / soru metinleri (çıkarıcı işareti: from 'i18n')

/** Ürünün görünen adı (package.json productName ve src/config.js ile aynı; tests/ad2027.test.js denetler) */
const APP_NAME = 'VoltCad 2027';

/** Komut satırından / dosya ilişkilendirmesinden / Finder'dan açılabilen dosyalar */
const ARG_EXT = /\.(dwg|dxf|vcad|pdf|lsp|scr)$/i;

// Çalışılan platform için yerel path; başka bir platform sorulursa (testte saf işlev denetimi) onun path çeşidi
const pathFor = (platform) => (!platform || platform === process.platform ? path : platform === 'win32' ? path.win32 : path.posix);

/**
 * Bağımsız değişken listesinden (process.argv ya da 'second-instance' argv'si) açılacak dosyaları bulur (yinelenenler bir kez).
 *  - Windows Gezgini ve macOS/Linux kabukları yolu düz metin verir; Linux masaüstü ortamları (.desktop "Exec=… %U")
 *    file:// adresi de verebilir: url.fileURLToPath ile çözülür (Türkçe karakter / boşluk yüzde-kodlu gelir).
 *  - Göreli yol, o örneğin çalışma klasörüne göre çözülür (ikinci örnekte 'second-instance' workingDirectory'si).
 *  - Chromium / Electron anahtarları ("--allow-file-access…", macOS "-psn_…") atlanır.
 * opts: {skip, cwd, exists, platform, ext}
 */
function filesFromArgv(argv, { skip = 1, cwd = process.cwd(), exists = () => true, platform = process.platform, ext = ARG_EXT } = {}) {
  if (!Array.isArray(argv)) return [];
  const P = pathFor(platform), out = new Map();
  for (const raw of argv.slice(skip)) {
    if (typeof raw !== 'string' || !raw || raw.startsWith('-') || raw.includes('\0')) continue;
    let p = raw;
    if (/^file:\/\//i.test(p)) {
      try { p = fileURLToPath(p, { windows: P.sep === '\\' }); } catch { continue; }
    }
    if (!ext.test(p)) continue;
    p = P.resolve(typeof cwd === 'string' && cwd ? cwd : process.cwd(), p);
    try { if (exists(p) && !out.has(pathKey(p, platform))) out.set(pathKey(p, platform), p); } catch { /* erişilemiyor: sıradakine bak */ }
  }
  return [...out.values()];
}
/** İlk dosya ya da null */
const fileFromArgv = (argv, opts) => filesFromArgv(argv, opts)[0] || null;

/**
 * Güvenilir yol anahtarı: Windows'ta büyük/küçük harf duyarsız; macOS'ta Unicode NFC (HFS+ / Finder adları NFD verebilir:
 * "Masaüstü" iki farklı bayt dizisiyle gelebilir); Linux'ta yol olduğu gibi.
 */
function pathKey(p, platform = process.platform) {
  const r = pathFor(platform).resolve(String(p));
  if (platform === 'win32') return r.toLowerCase();
  if (platform === 'darwin') return r.normalize('NFC');
  return r;
}

/**
 * app:// isteğini dist klasöründeki dosya yoluna çevirir; klasör dışına çıkan (.., %2e%2e, %5c, sürücü harfi, UNC),
 * bozuk yüzde-kodlu ya da NUL içeren istekler için null. Önek karşılaştırması ("dist" ↔ "dist-baska") yerine
 * path.relative kullanılır.
 */
function resolveAppPath(dist, reqUrl, platform = process.platform) {
  const P = pathFor(platform);
  let u;
  try { u = new URL(String(reqUrl)); } catch { return null; }
  if (u.protocol !== 'app:' || u.host !== 'local') return null; // tek köken: app://local (app://baska/ içerik vermez)
  let rel;
  try { rel = decodeURIComponent(u.pathname); } catch { return null; }
  if (rel.includes('\0')) return null;
  if (rel === '/' || rel === '') rel = '/index.html';
  const root = P.resolve(dist);
  const full = P.join(root, rel);
  const r = P.relative(root, full);
  if (!r || r === '..' || r.startsWith('..' + P.sep) || P.isAbsolute(r)) return null;
  return full;
}

/**
 * Pencere simgesi — yalnız Linux'ta verilir (geliştirmede build/icon.png, paketli uygulamada dist/icon-512.png).
 * macOS uygulama paketinin (.icns), Windows exe'ye gömülü çok boyutlu .ico simgesini kullanır: Windows'ta tek bir
 * 512 px PNG verilirse başlık çubuğu / görev çubuğu / Alt-Tab simgesi küçültülmüş PNG olur.
 */
function iconPath(appDir, { exists = () => true, platform = process.platform } = {}) {
  if (platform !== 'linux') return undefined;
  const P = pathFor(platform);
  for (const c of [P.join(appDir, 'build', 'icon.png'), P.join(appDir, 'dist', 'icon-512.png')]) {
    try { if (exists(c)) return c; } catch { /* yok */ }
  }
  return undefined;
}

/**
 * Uygulama menüsü şablonu. Windows / Linux: null (menü çubuğu yok — Ctrl+C/V/Z metin alanlarında Chromium tarafından
 * işlenir). macOS: menüsüz uygulamada Cmd+C/V/X/A/Z metin kutularında ÇALIŞMAZ ve Cmd+Q olmaz; bu yüzden rol tabanlı
 * en küçük menü kurulur (uygulama menüsü ilk sırada). Çizim kısayolları (Cmd+O/S/P/Z…) oluşturucuda karşılanır ve
 * preventDefault edilir; menü öğesi olarak tekrarlanmaz (çift çalışmasın).
 */
function menuTemplate(platform = process.platform, { appName = APP_NAME, isPackaged = true } = {}) {
  if (platform !== 'darwin') return null;
  const view = [
    { role: 'resetZoom', label: t('Gerçek boyut') }, { role: 'zoomIn', label: t('Yakınlaştır') }, { role: 'zoomOut', label: t('Uzaklaştır') },
    { type: 'separator' }, { role: 'togglefullscreen', label: t('Tam ekran') },
  ];
  if (!isPackaged) view.unshift({ role: 'reload', label: t('Yeniden yükle') }, { role: 'toggleDevTools', label: t('Geliştirici araçları') }, { type: 'separator' });
  return [
    {
      label: appName, role: 'appMenu', submenu: [
        { role: 'about', label: t('{app} hakkında', { app: appName }) }, { type: 'separator' },
        { role: 'services', label: t('Hizmetler') }, { type: 'separator' },
        { role: 'hide', label: t('{app} uygulamasını gizle', { app: appName }) }, { role: 'hideOthers', label: t('Diğerlerini gizle') }, { role: 'unhide', label: t('Tümünü göster') },
        { type: 'separator' }, { role: 'quit', label: t('{app} uygulamasından çık', { app: appName }) },
      ],
    },
    { label: t('Dosya'), role: 'fileMenu', submenu: [{ role: 'recentDocuments', label: t('Son dosyalar'), submenu: [{ role: 'clearRecentDocuments', label: t('Listeyi temizle') }] }, { type: 'separator' }, { role: 'close', label: t('Pencereyi kapat') }] },
    {
      label: tc('menü', 'Düzen'), role: 'editMenu', submenu: [
        { role: 'undo', label: t('Geri al') }, { role: 'redo', label: t('Yinele') }, { type: 'separator' },
        { role: 'cut', label: t('Kes') }, { role: 'copy', label: t('Kopyala') }, { role: 'paste', label: t('Yapıştır') },
        { role: 'pasteAndMatchStyle', label: t('Yapıştır ve stili eşle') }, { role: 'delete', label: t('Sil') }, { role: 'selectAll', label: t('Tümünü seç') },
      ],
    },
    { label: t('Görünüm'), submenu: view },
    {
      label: t('Pencere'), role: 'windowMenu', submenu: [
        { role: 'minimize', label: t('Küçült') }, { role: 'zoom', label: t('Yakınlaştır/Uzaklaştır') }, { type: 'separator' }, { role: 'front', label: t('Tümünü öne getir') },
      ],
    },
  ];
}

/**
 * Kaydedilmemiş değişiklik sorusu. macOS'ta pencereyi kapatmak (Cmd+W / kırmızı düğme) uygulamadan çıkmaz:
 * "çıkılsın mı" yerine "kapatılsın mı" denir (Cmd+Q'da da pencere kapanır, ifade yine doğrudur).
 */
function closePrompt(platform = process.platform) {
  const mac = platform === 'darwin';
  return {
    type: 'warning', buttons: [t('Kaydet'), mac ? t('Kaydetmeden kapat') : t('Kaydetmeden çık'), t('İptal')], defaultId: 0, cancelId: 2, noLink: true, // Ü2.5: yanıt 0 kaydet, 1 kaydetmeden, 2 iptal
    title: t('Kaydedilmemiş değişiklikler'),
    message: mac ? t('Çizimde kaydedilmemiş değişiklikler var. Pencere kapanmadan önce kaydedilsin mi?') : t('Çizimde kaydedilmemiş değişiklikler var. Çıkmadan önce kaydedilsin mi?'),
  };
}

/** Son pencere kapanınca uygulama kapansın mı: macOS'ta hayır (Dock'ta kalır, 'activate' ile yeni pencere açılır). */
const quitOnAllClosed = (platform = process.platform) => platform !== 'darwin';

/**
 * Dosya penceresinin başlangıç klasörü. Electron 43'ten beri defaultPath verilmeyen aç / kaydet pencereleri İndirilenler'de
 * açılır ve işletim sistemi son klasörü artık hatırlamaz; bu yüzden klasörü kendimiz seçeriz:
 * bu oturumda en son kullanılan klasör → güvenilir listedeki en yeni dosyanın klasörü (kalıcı) → Belgeler.
 * Var olmayan (silinmiş / bağlantısı kopmuş) klasör atlanır. exists eşzamansız olabilir (Promise döndürebilir);
 * ana süreç onu dirExists ile verir ki kopuk ağ sürücüsü ana iş parçacığını kilitlemesin.
 */
async function dialogDir({ recent = null, trustedLast = null, fallback = null, exists = () => true, platform = process.platform } = {}) {
  const P = pathFor(platform);
  for (const d of [recent, trustedLast ? P.dirname(trustedLast) : null]) {
    if (typeof d === 'string' && d && (await exists(d))) return d;
  }
  return typeof fallback === 'string' && fallback ? fallback : undefined;
}

/**
 * Klasör var mı — eşzamansız ve süre sınırlı. Bağlantısı kopmuş eşlenmiş / UNC ağ sürücüsünde stat SMB zaman aşımına
 * kadar (saniyeler, bazen onlarca saniye) bekleyebilir; statSync bu sürede ana süreci (IPC, giriş) dondururdu.
 * fs.promises.stat iş parçacığı havuzunda çalışır; timeoutMs içinde yanıt gelmezse klasör "yok" sayılır.
 */
function dirExists(d, { stat = require('node:fs').promises.stat, timeoutMs = 1500 } = {}) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  const check = Promise.resolve().then(() => stat(d)).then((st) => !!st && st.isDirectory(), () => false);
  return Promise.race([check, timeout]).finally(() => clearTimeout(timer));
}

/** Kaydetme penceresi için önerilen yol: yalnız dosya adı (dizin parçaları atılır) başlangıç klasörüne eklenir. */
function dialogDefaultPath(dir, name, platform = process.platform) {
  const P = pathFor(platform);
  const base = typeof name === 'string' && name ? P.basename(name.replace(/\\/g, '/')) : '';
  if (!dir) return base || undefined;
  return base ? P.join(dir, base) : dir;
}

/**
 * Kullanıcı klasörü (ayarlar, kurtarma kopyaları, eklentiler, lisans). Electron varsayılanı ürün adından türer; ad her yıl
 * değişince boş bir klasör açılır ve her şey kaybolmuş görünürdü. Bu yüzden klasör adı yılsız ve değişmezdir: 0.8'den beri
 * bütün sürümler, yeni kurulum da, "VoltCAD Viewer" kullanır. Eski ve yeni program aynı klasörü paylaştığı için tek örnek
 * kilidi ikisi arasında da geçerlidir. Ad DEĞİŞTİRİLMEZ.
 * Yalnız varsayılan klasör çevrilir; --user-data-dir ile verilen klasöre dokunulmaz.
 */
const DATA_DIR_NAME = 'VoltCAD Viewer';
/** Yedek arama: asıl klasörde profil yokken, içinde gerçekten profil olan bir klasör (eski sürüm bunu açılışta boş oluşturur) */
const OLD_DATA_DIRS = ['VoltCad 2026'];
const PROFILE_FILES = ['voltcad-profile.json', 'IndexedDB', 'Local Storage', 'trusted-paths.json', 'autosave', 'plugins'];
/** Klasörde kullanıcı profili var mı. Okunamayan (izin, kilit) girdi VAR sayılır: erişilemeyen profil yerine başkası açılmaz. */
function hasProfile(fsx, dir) {
  return PROFILE_FILES.some((n) => { try { fsx.statSync(path.join(dir, n)); return true; } catch (e) { return !!e && e.code !== 'ENOENT' && e.code !== 'ENOTDIR'; } });
}
function dataDirName(fsx, appData) {
  if (hasProfile(fsx, path.join(appData, DATA_DIR_NAME))) return DATA_DIR_NAME;
  return OLD_DATA_DIRS.find((n) => hasProfile(fsx, path.join(appData, n))) || DATA_DIR_NAME;
}
function pinUserData(app, fsx = require('node:fs')) {
  try {
    const cur = app.getPath('userData'), name = app.getName(), appData = app.getPath('appData');
    if (name === DATA_DIR_NAME || cur !== path.join(appData, name)) return false;
    app.setPath('userData', path.join(appData, dataDirName(fsx, appData)));
    if (!OLD_DATA_DIRS.includes(name)) { try { fsx.rmdirSync(cur); } catch { /* yok ya da boş değil */ } } // getPath'in oluşturduğu boş klasör (rmdir dolu klasörü silmez)
    return true;
  } catch { return false; }
}

/**
 * macOS Anahtar Zinciri ve Linux parola kasası, safeStorage anahtarını açılıştaki uygulama adıyla saklar. Ad değişince kayıtlı
 * yapay zekâ anahtarı ve lisans oturumu çözülemezdi: 'ready'ye kadar eski ad verilir, dönen işlev görünen adı geri koyar.
 * Windows'ta anahtar kullanıcı klasöründedir (Local State), gerek yoktur.
 */
const SECRET_APP_NAME = 'VoltCad 2026';
function holdSecretName(app, platform = process.platform) {
  if (platform === 'win32' || typeof app.setName !== 'function' || app.getName() !== APP_NAME) return () => {};
  app.setName(SECRET_APP_NAME);
  return () => app.setName(APP_NAME);
}

module.exports = { APP_NAME, SECRET_APP_NAME, holdSecretName, hasProfile, dataDirName, pinUserData, DATA_DIR_NAME, ARG_EXT, filesFromArgv, fileFromArgv, pathKey, resolveAppPath, iconPath, menuTemplate, closePrompt, quitOnAllClosed, dialogDir, dirExists, dialogDefaultPath };
