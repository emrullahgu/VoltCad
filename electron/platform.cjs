// VoltCAD masaüstü kabuğu — işletim sistemine (Windows / macOS / Linux) bağlı saf yardımcılar.
// Electron'a bağımlı değildir: yol modülü (path.win32 / path.posix), platform adı ve fs.existsSync dışarıdan verilebilir;
// böylece Windows'ta çalışan testler macOS / Linux davranışını da sınar (bkz. tests/electron-platform.test.js).
'use strict';
const path = require('node:path');
const { fileURLToPath } = require('node:url');

/** Komut satırından / dosya ilişkilendirmesinden / Finder'dan açılabilen dosyalar */
const ARG_EXT = /\.(dwg|dxf|vcad|pdf|lsp|scr)$/i;

// Çalışılan platform için yerel path; başka bir platform sorulursa (testte saf işlev denetimi) onun path çeşidi
const pathFor = (platform) => (!platform || platform === process.platform ? path : platform === 'win32' ? path.win32 : path.posix);

/**
 * Bağımsız değişken listesinden (process.argv ya da 'second-instance' argv'si) açılacak ilk dosyayı bulur.
 *  - Windows Gezgini ve macOS/Linux kabukları yolu düz metin verir; Linux masaüstü ortamları (.desktop "Exec=… %U")
 *    file:// adresi de verebilir: url.fileURLToPath ile çözülür (Türkçe karakter / boşluk yüzde-kodlu gelir).
 *  - Göreli yol, o örneğin çalışma klasörüne göre çözülür (ikinci örnekte 'second-instance' workingDirectory'si).
 *  - Chromium / Electron anahtarları ("--allow-file-access…", macOS "-psn_…") atlanır.
 * opts: {skip, cwd, exists, platform, ext}
 */
function fileFromArgv(argv, { skip = 1, cwd = process.cwd(), exists = () => true, platform = process.platform, ext = ARG_EXT } = {}) {
  if (!Array.isArray(argv)) return null;
  const P = pathFor(platform);
  for (const raw of argv.slice(skip)) {
    if (typeof raw !== 'string' || !raw || raw.startsWith('-') || raw.includes('\0')) continue;
    let p = raw;
    if (/^file:\/\//i.test(p)) {
      try { p = fileURLToPath(p, { windows: P.sep === '\\' }); } catch { continue; }
    }
    if (!ext.test(p)) continue;
    p = P.resolve(typeof cwd === 'string' && cwd ? cwd : process.cwd(), p);
    try { if (exists(p)) return p; } catch { /* erişilemiyor: sıradakine bak */ }
  }
  return null;
}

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
function menuTemplate(platform = process.platform, { appName = 'VoltCAD Viewer', isPackaged = true } = {}) {
  if (platform !== 'darwin') return null;
  const view = [
    { role: 'resetZoom', label: 'Gerçek boyut' }, { role: 'zoomIn', label: 'Yakınlaştır' }, { role: 'zoomOut', label: 'Uzaklaştır' },
    { type: 'separator' }, { role: 'togglefullscreen', label: 'Tam ekran' },
  ];
  if (!isPackaged) view.unshift({ role: 'reload', label: 'Yeniden yükle' }, { role: 'toggleDevTools', label: 'Geliştirici araçları' }, { type: 'separator' });
  return [
    {
      label: appName, role: 'appMenu', submenu: [
        { role: 'about', label: `${appName} hakkında` }, { type: 'separator' },
        { role: 'services', label: 'Hizmetler' }, { type: 'separator' },
        { role: 'hide', label: `${appName} uygulamasını gizle` }, { role: 'hideOthers', label: 'Diğerlerini gizle' }, { role: 'unhide', label: 'Tümünü göster' },
        { type: 'separator' }, { role: 'quit', label: `${appName} uygulamasından çık` },
      ],
    },
    { label: 'Dosya', role: 'fileMenu', submenu: [{ role: 'close', label: 'Pencereyi kapat' }] },
    {
      label: 'Düzen', role: 'editMenu', submenu: [
        { role: 'undo', label: 'Geri al' }, { role: 'redo', label: 'Yinele' }, { type: 'separator' },
        { role: 'cut', label: 'Kes' }, { role: 'copy', label: 'Kopyala' }, { role: 'paste', label: 'Yapıştır' },
        { role: 'pasteAndMatchStyle', label: 'Yapıştır ve biçemi eşle' }, { role: 'delete', label: 'Sil' }, { role: 'selectAll', label: 'Tümünü seç' },
      ],
    },
    { label: 'Görünüm', submenu: view },
    {
      label: 'Pencere', role: 'windowMenu', submenu: [
        { role: 'minimize', label: 'Küçült' }, { role: 'zoom', label: 'Yakınlaştır/Uzaklaştır' }, { type: 'separator' }, { role: 'front', label: 'Tümünü öne getir' },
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
    type: 'warning', buttons: [mac ? 'Kaydetmeden kapat' : 'Kaydetmeden çık', 'İptal'], defaultId: 1, cancelId: 1,
    title: 'Kaydedilmemiş değişiklikler',
    message: `Çizimde kaydedilmemiş değişiklikler var. Yine de ${mac ? 'pencere kapatılsın' : 'çıkılsın'} mı?`,
  };
}

/** Son pencere kapanınca uygulama kapansın mı: macOS'ta hayır (Dock'ta kalır, 'activate' ile yeni pencere açılır). */
const quitOnAllClosed = (platform = process.platform) => platform !== 'darwin';

module.exports = { ARG_EXT, fileFromArgv, pathKey, resolveAppPath, iconPath, menuTemplate, closePrompt, quitOnAllClosed };
