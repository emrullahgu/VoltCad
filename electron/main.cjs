// VoltCad — masaüstü kabuğu (Electron): Windows, macOS ve Linux
// İşletim sistemine bağlı kararlar (komut satırı / Finder ile dosya açma, menü, simge, app:// yol çözümü) electron/platform.cjs içinde.
const electron = require('electron');
const { app, BrowserWindow, dialog, ipcMain: rawIpcMain, protocol, net, shell, Menu, session } = electron;
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const plat = require('./platform.cjs');
plat.pinUserData(app); // ad yıldan yıla değişir, kullanıcı klasörü aynı kalır (profil denetimi ve tek örnek kilidinden önce)
const restoreName = plat.holdSecretName(app); // macOS / Linux parola kasası kaydı; görünen ad 'ready'de geri konur
// Ana süreç metinleri: src/locales/<dil>/*.json ile aynı katalog (çıkarıcı işareti: from 'i18n')
const i18n = require('./i18n.cjs');
const { t, tc } = i18n;
// Ü0 güvenlik (electron/security.cjs): gezinme / pencere kilidi (Y-1), düz IPC kanallarında gönderen denetimi (Y-2),
// varsayılan-ret izin işleyicisi (O-3). Aşağıdaki ipcMain.handle/on çağrıları bu sarmalayıcıdan geçer.
const sec = require('./security.cjs');
const ipcMain = sec.guardIpc(rawIpcMain, { getWin: () => win });

const PLATFORM = process.platform; // yüklemede bir kez okunur (testler platformu taklit eder)

const DIST = path.join(__dirname, '..', 'dist');
let win = null;
let state = { dirty: false, ask: false, title: plat.APP_NAME };
const openQueue = []; // açılmayı bekleyen yollar (komut satırı, ikinci örnek, Finder)

// app:// protokolü: WASM ve ES modüllerinin file:// kısıtlamalarına takılmadan yüklenmesi için
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true } }]); // codeCache: V8 derleme önbelleği (sonraki açılışlar hızlanır)

/** argv'den açılacak dosyalar (Windows / Linux: ilk örnek process.argv, sonrakiler 'second-instance'); cwd göreli yollar için */
const fileArgs = (argv, cwd) => plat.filesFromArgv(argv, { skip: app.isPackaged ? 1 : 2, cwd, platform: PLATFORM });
const fileio = require('./fileio.cjs'), winstate = require('./winstate.cjs'); // okuma hataları; pencere yerleşimi

// ---------- Güvenilir yollar ----------
// Oluşturucu (renderer) süreci diske yalnız kullanıcının bir dosya penceresinde seçtiği, dosya ilişkilendirmesiyle / komut
// satırından açtığı ya da daha önce bu yollarla açılıp kaydedilmiş yollara yazabilir ve "son dosyalar"dan okuyabilir.
// Liste userData/trusted-paths.json içinde saklanır. Başka bir yol için kaydetme isteği gelirse sessizce yazılmaz,
// kullanıcıya kaydetme penceresi gösterilir.
const TRUST_MAX = 200;
const OPEN_EXT = /\.(dwg|dxf|dwt|vcad|pdf|lsp|dcl|scr|csv|txt|png|jpe?g|webp|bmp)$/i;
const SAVE_EXT = /\.(dwg|dxf|vcad|svg|png|pdf|csv|lsp|scr|txt|json)$/i;
const keyOf = (p) => plat.pathKey(p, PLATFORM);
let trusted = null;
const trustFile = () => path.join(app.getPath('userData'), 'trusted-paths.json');
function loadTrusted() {
  if (trusted) return trusted;
  trusted = new Map();
  try { for (const p of JSON.parse(fs.readFileSync(trustFile(), 'utf8'))) if (typeof p === 'string') trusted.set(keyOf(p), p); } catch { /* ilk çalışma */ }
  return trusted;
}
function trust(p, { dir = true } = {}) {
  if (!p) return;
  if (dir) rememberDir(p);
  const t = loadTrusted(), k = keyOf(p);
  t.delete(k); t.set(k, path.resolve(p));
  if (t.size > TRUST_MAX) { const open = new Set([...openPaths()].map(keyOf)); for (const q of [...t.keys()]) { if (t.size <= TRUST_MAX) break; if (q !== k && !open.has(q)) t.delete(q); } } // açık çizim düşerse kaydedilemezdi
  // atomik: disk dolu / elektrik kesintisi listeyi boşaltmasın
  try { fs.mkdirSync(path.dirname(trustFile()), { recursive: true }); savesafe.safeWrite(fs, trustFile(), JSON.stringify([...t.values()]), { backup: false }); } catch { /* yok say */ }
}
const isTrusted = (p) => typeof p === 'string' && loadTrusted().has(keyOf(p));

// ---------- Dosya penceresi başlangıç klasörü ----------
// Electron 43+: defaultPath verilmeyen aç / kaydet pencereleri İndirilenler'de açılır, son klasör hatırlanmaz.
// Son kullanılan klasör burada tutulur (açılışta güvenilir listedeki en yeni dosyanın klasörü; yoksa Belgeler).
let recentDir = null;
function rememberDir(p) { try { if (typeof p === 'string' && p) recentDir = path.dirname(path.resolve(p)); } catch { /* yok say */ } }
// Klasör denetimi eşzamansız ve süre sınırlıdır (plat.dirExists): kopuk ağ sürücüsü ana süreci dondurmaz.
async function startDir() {
  let trustedLast = null, fallback = null;
  try { for (const v of loadTrusted().values()) trustedLast = v; } catch { /* yok */ }
  try { fallback = app.getPath('documents'); } catch { /* yok */ }
  return plat.dialogDir({ recent: recentDir, trustedLast, fallback, exists: (d) => plat.dirExists(d), platform: PLATFORM });
}

// ---------- Dosya kilidi (checkout) ve dış değişiklik izleme ----------
// Kilit dosyası yalnız açık çizimin YANINA (<çizim>.vclock) ve yalnız güvenilir yollar için yazılır/silinir;
// oluşturucu süreç kilit yolunu kendisi veremez (bkz. electron/vclock.cjs, tests/checkout-ipc.test.js).
const vclock = require('./vclock.cjs');
const ME = vclock.identity({
  user: (() => { try { return require('node:os').userInfo().username; } catch { return process.env.USERNAME || process.env.USER; } })(),
  machine: require('node:os').hostname(), pid: process.pid, session: require('node:crypto').randomUUID(), app: 'VoltCAD',
});
const heldLocks = new Map(); // keyOf(çizim) → çizim yolu (bu oturumun kilitleri)
let beatTimer = null, lastBeat = 0;
const beatSeen = new Map();  // başkalarının kalp atışı gözlemi (oturum → son beat): saat farkında canlı kilit bayat sayılmasın
const lockTarget = (p) => (vclock.isLockable(p) && isTrusted(p) ? path.resolve(p) : null);
const lockReply = (r) => ({ status: r.status, state: r.state, reason: r.reason, own: !!r.own, again: !!r.again, error: r.error, info: r.info || null, desc: r.info ? vclock.describe(r.info) : '', tookOver: r.tookOver || null, tookOverDesc: r.tookOver ? vclock.describe(r.tookOver) : '' });
function sendFileEvent(ev) { try { if (win && !win.isDestroyed()) win.webContents.send('file-event', ev); } catch { /* pencere kapanıyor */ } }
function heartbeat() {
  lastBeat = Date.now();
  for (const [k, p] of heldLocks) {
    const r = vclock.refresh(fs, p, ME);
    if (r.status === 'lost') { heldLocks.delete(k); sendFileEvent({ kind: 'lock-lost', path: p, info: r.info || null, desc: r.info ? vclock.describe(r.info) : t('Kilit dosyası bozuldu veya başkası tarafından değiştirildi') }); }
  }
  if (!heldLocks.size && beatTimer) { clearInterval(beatTimer); beatTimer = null; }
}
function startBeat() { if (!beatTimer) { beatTimer = setInterval(heartbeat, vclock.BEAT_MS); beatTimer.unref?.(); } }
function releaseAllLocks() { for (const p of heldLocks.values()) vclock.release(fs, p, ME); heldLocks.clear(); releaseAllDwl(); }
function statNow(p) { try { return vclock.statOf(fs.statSync(p)); } catch { return null; } }
// Etkin çizim ve arka plandaki sekmelerin dosyaları birlikte izlenir (electron/filewatch.cjs)
const watcher = require('./filewatch.cjs').createWatcher({ fsp: fs.promises, statOf: vclock.statOf, sameStat: vclock.sameStat, keyOf, emit: sendFileEvent });
/** Kendi kaydımız dış değişiklik sayılmaz */
const noteSelfWrite = (p) => watcher.wrote(p, statNow(p));
/** Kaydetme penceresinin sormadığı durumda var olan dosya için onay; true: yazılabilir */
async function overwriteOk(target) {
  if (!fs.existsSync(target)) return true;
  const q = await dialog.showMessageBox(win, { type: 'warning', buttons: [t('Üzerine yaz'), t('İptal')], defaultId: 1, cancelId: 1, noLink: true, title: t('Kaydet'), message: t('{path} zaten var. Üzerine yazılsın mı?', { path: target }) });
  return q.response === 0;
}
/** Linux (GTK) penceresi var olan adı sormadan verir, uzantıyı da kendisi ekleyebilir: her var olan hedef sorulur. Windows ve macOS penceresi kendisi sorar */
const linuxOverwriteOk = async (target) => PLATFORM !== 'linux' || overwriteOk(target);
/** Uzantısı tanınan ad: "Kat 1.5" adında noktadan sonrası uzantı değildir */
const hasKnownExt = (p, filters) => SAVE_EXT.test(p) || (Array.isArray(filters) && filters.some((f) => f?.extensions?.some?.((x) => p.toLowerCase().endsWith('.' + String(x).toLowerCase()))));
/** Kilitli hedefin yerine yeni ad: Linux penceresi uzantı eklemezse kilitli dosyanınki eklenir (içerik onun türündedir). Vazgeçilirse null */
async function saveElsewhere(target, filters) {
  const s = await dialog.showSaveDialog(win, { title: t('Farklı kaydet'), defaultPath: target, filters: Array.isArray(filters) ? filters : undefined });
  if (s.canceled || !s.filePath) return null;
  const p = PLATFORM === 'linux' && !hasKnownExt(s.filePath, filters) ? s.filePath + path.extname(target) : s.filePath;
  return (await linuxOverwriteOk(p)) ? p : null;
}
/**
 * Kaydetme hedefi başkasının geçerli kilidindeyse: uyarı + "Farklı kaydet…" penceresi; vazgeçilirse null.
 * Dönüş {target, approved}: approved, kullanıcının "Yine de kaydet" dediği bayat kilittir. Bu yalnız bir ön denetimdir
 * (soru sorulurken kilit tutulmaz); asıl karar yazma anında vclock.guardedWrite içinde yeniden verilir.
 */
async function checkoutGuard(target, filters) {
  for (let i = 0; target && i < 5; i++) {
    if (!vclock.isLockable(target)) return { target, approved: null };
    let info = vclock.readLock(fs, vclock.lockPathFor(target));
    let c = vclock.classify(info, ME, { seen: beatSeen, key: path.resolve(target) });
    const dw = c.state !== 'foreign' && dwlForeign(target); // Ü2.8: AutoCAD'in açık tuttuğu .dwl → başkası düzenliyor
    if (dw) { info = savesafe.dwlAsLockInfo(dw); c = { state: 'foreign', autocad: true }; }
    if (c.state === 'stale' && c.reason === 'zaman aşımı' && !c.own) {
      // kalp atışı eski: sahibi kapanmış olabilir ama saati bizimkinden gerideyse hâlâ çalışıyor da olabilir — sor
      const r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: [t('Yine de kaydet'), t('Farklı kaydet…'), t('İptal')], defaultId: 1, cancelId: 2, noLink: true, title: t('Eski dosya kilidi'),
        message: t('{name} için eski bir kilit var.', { name: path.basename(target) }),
        detail: t('{desc}\n\nKilit sahibinin programı uzun süredir yanıt vermiyor görünüyor; ancak bilgisayarların saatleri farklıysa hâlâ çalışıyor olabilir. Üzerine yazmak onun çalışmasını bozabilir.', { desc: vclock.describe(info) }),
      });
      if (r.response === 0) return { target, approved: info };
      if (r.response !== 1) return null;
      target = await saveElsewhere(target, filters);
      if (!target) return null;
      continue;
    }
    if (c.state !== 'foreign') return { target, approved: null };
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: [t('Farklı kaydet…'), t('İptal')], defaultId: 0, cancelId: 1, noLink: true, title: t('Dosya kilitli'),
      message: t('{name} başka biri tarafından düzenleniyor.', { name: path.basename(target) }),
      detail: c.autocad // Ü2.8: AutoCAD'in kilidi devralınamaz (AutoCAD'de de yok); çizim AutoCAD'de kapatılmalı
        ? t('{desc}\n\nÇizim AutoCAD\'de açık. Üzerine yazmak onun çalışmasını bozabilir. Farklı bir adla kaydedin ya da önce çizimi AutoCAD\'de kapatın.', { desc: vclock.describe(info) })
        : t('{desc}\n\nÜzerine yazmak onun çalışmasını bozabilir. Farklı bir adla kaydedin ya da önce kilidi devralın (DOSYAKILIDI komutu).', { desc: vclock.describe(info) }),
    });
    if (r.response !== 0) return null;
    target = await saveElsewhere(target, filters);
    if (!target) return null;
  }
  return null;
}

// ---------- Kayıt güvenliği (Ü2.8): .bak + atomik yazma, AutoCAD .dwl/.dwl2 uyumu (electron/savesafe.cjs) ----------
// Kilit alınan çizimin yanına AutoCAD'in "kimde açık" dosyaları yazılır (.dwl Windows'ta dışlayıcı açık tutulur: AutoCAD
// silemez → "kullanımda" der); kilit bırakılınca silinir. AutoCAD'in tuttuğu .dwl, VoltCAD kilidi gibi "başkası düzenliyor" sayılır.
const savesafe = require('./savesafe.cjs');
const heldDwl = new Map(); // keyOf(çizim) → {dwl, dwl2, fd}
const ownDwl = (p) => { for (const h of heldDwl.values()) if (keyOf(h.dwl) === keyOf(p)) return true; return false; };
function dwlHeld(target) {
  try { const s = savesafe.dwlStatus(fs, path.resolve(target), { isOwn: ownDwl }); return s.state === 'foreign' ? s : null; } catch { return null; }
}
/** AutoCAD'in (ya da bilinmeyen bir programın) tuttuğu .dwl; başka bir VoltCAD'in .dwl'si sayılmaz — onu .vclock anlatır */
function dwlForeign(target) { const s = dwlHeld(target); return s && s.app !== 'VoltCAD' ? s : null; }
/** .dwl yaz ve tut; dönüş true (tutuluyor) | false (yazılamadı) | null (başkası tutuyor, dokunulmadı) */
function dwlTake(t) {
  if (heldDwl.has(keyOf(t))) return true;
  if (dwlHeld(t)) return null;
  const h = savesafe.dwlHold(fs, t, ME, { onError: (e) => console.warn('.dwl yazılamadı:', t, e && e.code) });
  if (h) heldDwl.set(keyOf(t), h);
  return !!h;
}
function dwlRelease(t) { const k = keyOf(t); savesafe.dwlDrop(fs, heldDwl.get(k)); heldDwl.delete(k); }
function releaseAllDwl() { for (const h of heldDwl.values()) savesafe.dwlDrop(fs, h); heldDwl.clear(); }

// Eşlenmiş sürücü ↔ ağ yolu: dosya başka bir yolla zaten açıksa açık olan yol kullanılır → o sekmeye geçilir (electron/samefile.cjs)
const { sameOpenFile } = require('./samefile.cjs');
const openPaths = () => new Set([...watcher.paths(), ...heldLocks.values()]);
async function readForRenderer(p) { return fileio.readFileFor((await sameOpenFile(fs.promises, p, openPaths(), { keyOf })) || p); }

let asking = false; // Ü5.9: soru oluşturucuya bırakıldı ve henüz yanıt / durum gelmedi
let quitting = false, closeAsQuit = false; // Ü2.5: "kaydet ve kapat" uygulamadan çıkışla başladıysa çıkış sürdürülür
let discarding = null; // "Kaydetmeden çık" seçildi: oluşturucu o çizimin kurtarma kaydını siler; bu sürede kapanış yeniden sorulmaz (süre dolunca ya da çökmede sıfırlanır)
function endDiscard() { for (const x of discarding || []) clearTimeout(x); discarding = null; }
function closeWindow() { if (closeAsQuit) app.quit(); else if (hasWin()) win.close(); return true; }
let rendererReady = false;
let appReady = false;
const hasWin = () => !!win && !(typeof win.isDestroyed === 'function' && win.isDestroyed());
/**
 * Tek açma yolu: Windows / Linux komut satırı (process.argv), ikinci örnek ('second-instance') ve macOS 'open-file'
 * (Finder çift tık, Dock'a bırakma — 'ready'den ÖNCE de gelebilir) hepsi buraya gelir. Pencere / oluşturucu hazır
 * değilse yol bekletilir ve oluşturucu 'renderer-ready' bildirdiğinde açılır; macOS'ta pencere kapalıyken gelen dosya
 * için pencere açılır.
 * Not: 'did-finish-load' yeterli DEĞİL — src/boot.js dil kataloğunu bekleyip main.js'i dinamik içe aktarır; sayfa
 * yüklendiğinde desktop.onOpenFile henüz abone olmamış olabilir ve ipcRenderer iletileri biriktirmez (dosya güvenilir
 * listeye eklenir ama çizim gösterilmezdi). Hazır sinyali src/main.js'in sonunda desktop.rendererReady() ile gelir.
 */
function sendOpen(list) {
  for (const p of [].concat(list || [])) if (p && !openQueue.some((q) => keyOf(q) === keyOf(p))) openQueue.push(p); // Gezgin'de seçilen her dosya ayrı süreçle gelir: hepsi sıraya girer
  if (!openQueue.length) return;
  if (!hasWin() || !rendererReady) { if (appReady && !hasWin()) createWindow(); return; }
  return pumpOpen();
}
let pumping = false;
async function pumpOpen() {
  if (pumping) return;
  pumping = true;
  const bad = [];
  try {
    while (openQueue.length && hasWin() && rendererReady) {
      const p = openQueue[0], slow = setTimeout(() => sendFileEvent({ kind: 'opening', path: p }), 700); // yavaş ağ: kullanıcı beklediğini bilsin
      let f = null;
      try { f = await readForRenderer(p); } catch (e) { bad.push(`${path.basename(p)}: ${e.message}\n${p}`); } finally { clearTimeout(slow); }
      if (f && (!hasWin() || !rendererReady)) break; // sayfa yeniden yükleniyor: sırada kalır
      openQueue.shift();
      if (!f) continue;
      trust(f.path); recentDoc(p);
      win.webContents.send('open-file', f);
    }
  } finally { pumping = false; }
  // showErrorBox ana süreci kilitlerdi (izleme, kilit kalp atışı, sıradaki dosyalar durur)
  if (bad.length) Promise.resolve().then(() => dialog.showMessageBox(win, { type: 'error', buttons: [t('Tamam')], noLink: true, title: plat.APP_NAME, message: t('Dosya açılamadı'), detail: bad.slice(0, 10).join('\n\n') })).catch((e) => console.warn('Dosya açılamadı:', bad, e && e.message));
}
/** Windows atlama listesi / macOS "Son Açılanlar". Geliştirme kipinde kullanıcının listesine yazılmaz. */
function recentDoc(p) { if (app.isPackaged && savesafe.isDrawing(p)) { try { app.addRecentDocument(path.resolve(p)); } catch { /* desteklenmiyor */ } } }
function focusWin() {
  if (!hasWin()) return;
  try { if (win.isMinimized()) win.restore(); if (typeof win.show === 'function') win.show(); win.focus(); } catch { /* pencere kapanıyor */ }
}

const { createHangGuard, createErrorSink } = require('./hang.cjs');
let hang = null, restarting = false;

/** Kapanmakta olan önceki süreç profil kilitlerini tutuyorsa sayfa kısa bir süre bekletilir (pencere görünür); aksi hâlde yerel ayarlar bu oturumda boş gelirdi */
let storageFree = false, localLoaded = false;
const profileBusy = (local) => { try { return process.versions.electron ? profileGuard.storageBusy(fs, app.getPath('userData'), { local }) : false; } catch { return false; } };
function loadWhenFree(w, left = 20) {
  if (w !== win || !hasWin()) return;
  if (!localLoaded && left && profileBusy(true)) { setTimeout(() => loadWhenFree(w, left - 1), 50); return; }
  localLoaded = true;
  w.loadURL('app://local/index.html')?.catch?.(() => {}); // hata 'did-fail-load'da ele alınır
}
// Oluşturucu IndexedDB'yi açmadan önce sorar. Bir kez serbest görüldükten sonra kilidi tutan bu süreçtir: artık bakılmaz
ipcMain.handle('storage-free', () => (storageFree ||= !profileBusy(false)));

function createWindow() {
  const screen = electron.screen, dataDir = app.getPath('userData'); // screen yalnız 'ready'den sonra kullanılabilir
  const place = winstate.placeWindow(winstate.read(fs, dataDir), winstate.displaysOf(screen));
  win = new BrowserWindow({
    ...(Number.isFinite(place.x) ? { x: place.x, y: place.y } : {}), width: place.width, height: place.height, minWidth: winstate.MIN.width, minHeight: winstate.MIN.height,
    show: !place.maximized, ...(place.fullscreen ? { fullscreen: true } : {}), // açıkça false verilirse macOS tam ekran düğmesini kapatır
    backgroundColor: '#14171c',
    title: plat.APP_NAME,
    // Yalnız Linux'ta pencere simgesi açıkça verilir; Windows exe'ye gömülü .ico'yu, macOS uygulama paketinin .icns'ini kullanır
    icon: plat.iconPath(path.join(__dirname, '..'), { exists: (p) => fs.existsSync(p), platform: PLATFORM }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false, enableBlinkFeatures: 'LangAttributeAwareFormControlUI' /* sayı kutusu ayracı arayüz diliyle: src/ui/numinput.js */ }, // pencere arkada / küçültülmüşken açılan, kaydedilen çizim durmasın
  });
  rendererReady = false;
  try {
    if (Number.isFinite(place.x) && !place.fullscreen) win.setBounds({ x: place.x, y: place.y, width: place.width, height: place.height }); // farklı ölçekli ikinci ekranda kurucu ölçüsü sapar
    if (place.maximized) { win.maximize(); win.show(); }
  } catch { /* sınama penceresi */ }
  const savePlace = winstate.track(win, { fs, dir: dataDir, screen });
  win.on('page-title-updated', (e) => e.preventDefault()); // başlığı 'set-state' verir; sayfanın web başlığı ("Online DWG / DXF…") görev çubuğunda görünmez
  let failed = 0; // sayfa yüklenemediyse (dosya geçici olarak kilitli, güvenlik yazılımı tarıyor) boş pencere kalmaz: yeniden denenir
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (isMain === false || code === -3 || !hasWin()) return; // -3: yeni gezinme öncekini kesti
    console.error('[pencere] sayfa yüklenemedi:', code, desc);
    if (failed++ < 3) setTimeout(() => { if (hasWin()) win.loadURL('app://local/index.html')?.catch?.(() => {}); }, 1000);
  });
  loadWhenFree(win);
  // yeniden yükleme / gezinme: yeni sayfa abone olana kadar dosyalar bekletilir ('renderer-ready' IPC'si aşağıda)
  win.webContents.on('did-start-loading', () => { rendererReady = false; });
  require('./crashguard.cjs').guardWindow({ win, quiet: true, // r6: pencere çöktü; soruları rendererGone ve hang.cjs sorar (ikisi birden sorunca ikinci yanıt yeniden açılan çizimi kapatıyordu)
    onLost() { watcher.stop(); releaseAllLocks(); require('./ipc/savesafe.cjs').releaseOwn(); rendererReady = false; asking = false; state = { dirty: false, ask: false, title: plat.APP_NAME }; } });
  win.webContents.on('did-finish-load', () => { if (!profileLoadRefreshed) { profileLoadRefreshed = true; writeProfileMarker(); } }); // profil işaretçisi (profile-lock); dosya açma 'renderer-ready' ile
  // Y-1: app://local/ dışına gezinme yok, window.open her zaman ret (http/https dış tarayıcıda açılır), <webview> yok
  sec.lockWebContents(win.webContents, { openExternal: (u) => shell.openExternal(u) });
  win.on('focus', () => { watcher.poll(); if (heldLocks.size && Date.now() - lastBeat > 60000) heartbeat(); }); // odakta: dış değişiklik + kilit kaybı
  win.webContents.on('render-process-gone', (_e, d) => rendererGone(d));
  // Windows oturumu kapanıyor: kaydedilmemiş çizim varken kapanış bekletilir, kurtarma kaydı hemen yazılır
  win.on('query-session-end', (e) => { if (state.dirty) { e?.preventDefault?.(); sendFileEvent({ kind: 'flush' }); } });
  // Oluşturucu takıldıysa X düğmesi işlemez: bekle / yeniden başlat / kapat sorulur (electron/hang.cjs)
  hang = createHangGuard({ win, dialog, lossy: () => state.dirty,
    restart: () => { restarting = true; try { win.webContents.forcefullyCrashRenderer(); } catch { restarting = false; } },
    close: () => { savePlace(); const quit = quitting || closeAsQuit; win.destroy(); if (quit) app.quit(); } });
  win.on('close', (e) => {
    savePlace();
    hang.probe();
    if (!state.dirty || discarding) return;
    const quit = quitting; quitting = false;
    // Ü5.9: birden çok (ya da arka planda) kaydedilmemiş çizim: her biri için uygulama sorar. Oluşturucu yanıt vermezse ikinci denemede aşağıdaki pencere açılır
    if (state.ask && !asking) { asking = true; e.preventDefault(); closeAsQuit = quit; sendFileEvent({ kind: 'save-close', ask: true }); return; }
    const r = dialog.showMessageBoxSync(win, plat.closePrompt(PLATFORM));
    if (r === 1 && (state.ask || !rendererReady)) { quitting = quit; return; } // kaydetmeden; birden çok çizim yanıtsız kaldıysa kurtarma kayıtları durur
    if (r === 1) { // yalnız ekrandaki çizim kaydedilmemiş: önce kurtarma kaydı silinir, 'savesafe' closeWindow kapatır; yanıt gelmezse 3 sn sonra yine kapanır
      e.preventDefault(); closeAsQuit = quit;
      discarding = [setTimeout(closeWindow, 3000), setTimeout(endDiscard, 10000)];
      sendFileEvent({ kind: 'discard-close' });
      return;
    }
    e.preventDefault();
    // Ü2.5: önce kaydet — oluşturucu kaydı bitirince 'savesafe' ad alanından closeWindow çağırır (vazgeçerse pencere açık kalır)
    closeAsQuit = r === 0 && quit;
    if (r === 0) sendFileEvent({ kind: 'save-close' });
  });
  // Pencere kapandı (macOS'ta uygulama açık kalır): çizim artık açık değil — kilitler bırakılır, izleme durur,
  // sonraki 'open-file' / 'activate' yeni pencere açar
  const self = win;
  win.on('closed', () => {
    if (win !== self) return;
    watcher.stop(); releaseAllLocks(); endDiscard();
    win = null; hang = null; restarting = false; rendererReady = false; asking = false; state = { dirty: false, ask: false, title: plat.APP_NAME };
  });
}

/** Arayüz süreci çöktü (bellek bitti, sürücü hatası): boş pencere yerine soru; yeniden açılınca kurtarma kayıtları sunulur */
async function rendererGone(d) {
  if (!hasWin() || d?.reason === 'clean-exit') return;
  hang?.wake(); endDiscard();
  console.error('[pencere] oluşturucu süreci sonlandı:', d && d.reason, d && d.exitCode);
  rendererReady = false; asking = false; state = { ...state, dirty: false, ask: false };
  watcher.stop(); releaseAllLocks();
  if (restarting) { restarting = false; win.webContents.reload(); return; } // yanıt vermeyen pencerede kullanıcı istedi
  const r = await dialog.showMessageBox(win, {
    type: 'error', buttons: [t('Yeniden başlat'), t('Kapat')], defaultId: 0, cancelId: 1, noLink: true, title: plat.APP_NAME,
    message: t('Çizim penceresi beklenmedik biçimde durdu.'),
    detail: (d?.reason === 'oom' ? t('Bellek yetmedi.') + ' ' : '') + t('Yeniden başlatınca kaydedilmemiş çizimler için son kurtarma kaydı sunulur (yaklaşık bir dakika öncesine kadar).'),
  });
  if (!hasWin()) return;
  if (r.response === 0) win.webContents.reload(); else win.close();
}

function buildMenu() {
  const tpl = plat.menuTemplate(PLATFORM, { appName: (typeof app.getName === 'function' && app.getName()) || plat.APP_NAME, isPackaged: app.isPackaged });
  Menu.setApplicationMenu(tpl && typeof Menu.buildFromTemplate === 'function' ? Menu.buildFromTemplate(tpl) : null);
}

// ---------- Profil sürüm kilidi (electron/profile-guard.cjs, docs/features/platforms.md) ----------
// 'ready'den ve tek örnek kilidinden ÖNCE: daha yeni Electron/Chromium'un kullandığı profil bu (eski) sürümle açılmaz —
// userData kardeş klasöre çevrilir ve 'ready'de kullanıcıya sorulur. Kilit (requestSingleInstanceLock) userData'ya bağlı
// olduğundan karar ondan önce verilir; yedek ise kilit alındıktan sonra (iki örnek aynı anda kopyalamasın) alınır.
const profileGuard = require('./profile-guard.cjs');
const profileGate = (() => {
  try { return profileGuard.prepare({ app, fsx: fs, i18n }); } catch (err) { console.error('Profil sürüm denetimi başarısız', err); return { action: 'fail', error: err }; }
})();
let profileMarkerWritten = false, profileLoadRefreshed = false;
/**
 * İşaret dosyasını yaz / güncelle. İlk yazım 'ready'de, soru yanıtlandıktan sonra ve ilk pencere / loadURL'den ÖNCE
 * yapılır (Chromium depolamayı yeni ana sürümle açmadan): uygulama ilk sayfa yüklenmeden çökse bile işaret yeni sürümü
 * gösterir. Sonraki çağrılar (ilk 'did-finish-load', dil değişimi) yalnız lastWrite / lang tazeler.
 */
function writeProfileMarker() {
  if (!profileGate.running || profileGate.action === 'skip' || profileGate.action === 'fail') return;
  try { if (profileGuard.writeMarker(fs, app.getPath('userData'), profileGate.running, { lang: i18n.getLang() })) profileMarkerWritten = true; } catch { /* yok say */ }
}

// Windows: görev çubuğu grubu ve atlama listesi, kurulum kısayolunun kimliğiyle (package.json build.appId) eşleşmeli
if (PLATFORM === 'win32' && app.isPackaged) { try { app.setAppUserModelId('tr.voltcad.viewer'); } catch { /* yok */ } }
const instance = require('./instance.cjs'), ackToken = require('node:crypto').randomUUID();
const askLock = () => app.requestSingleInstanceLock({ ack: ackToken });
const gotLock = profileGate.action !== 'fail' && askLock();
if (profileGate.action === 'fail') {
  // karar verilemedi (ör. userData değiştirilemedi): profil riske atılmaz
  try { dialog.showErrorBox(t('Profil sürüm uyuşmazlığı'), t('Kullanıcı profili güvenle açılamadı; VoltCAD kapatılıyor.\n\n{error}', { error: String((profileGate.error && profileGate.error.message) || profileGate.error) })); } catch { /* yok */ }
  app.quit();
} else if (gotLock) run();
else if (PLATFORM !== 'win32') app.quit(); // macOS / Linux: ölü sürecin kilidi kendiliğinden geçersizdir
else instance.waitForLock({ background: true, request: askLock, fs, dir: app.getPath('userData'), token: ackToken }).then((r) => { if (r === 'locked') run(); else app.quit(); }); // önceki süreç çöktüyse kilidi bırakması beklenir
function run() {
  let started = false; // pencere açılmadan düşen hata: süreç penceresiz ve sessiz kalmasın — hata.log'a yazılır, gösterilir, program kapanır
  const onError = createErrorSink({ fs, dir: () => app.getPath('userData'), show: (o) => (hasWin() ? dialog.showMessageBox(win, o) : Promise.resolve(dialog.showMessageBox(o)).finally(() => { if (!started) app.quit(); })) });
  if (process.versions.electron) process.on('uncaughtException', onError);
  // eski / işaretsiz profil: yeni ana sürümle ilk kullanımdan önce IndexedDB + Local Storage yedeği
  try { profileGuard.runBackup(fs, profileGate); } catch (err) { console.error('Profil yedeği alınamadı', err); }
  app.on('second-instance', (_e, argv, workingDirectory, data) => {
    instance.acknowledge(fs, app.getPath('userData'), data);
    const list = fileArgs(argv, workingDirectory);
    focusWin();
    if (list.length) sendOpen(list);
    else if (appReady && !hasWin()) createWindow();
  });
  // macOS: Finder / Dock dosyaları argv ile değil bu olayla gelir; 'ready'den önce gelirse sendOpen bekletir
  app.on('open-file', (e, p) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof p !== 'string' || !plat.ARG_EXT.test(p)) return;
    const full = path.resolve(p);
    if (!fs.existsSync(full)) return; // silinmiş / taşınmış dosya: sessizce yok sayılır
    focusWin();
    sendOpen(full);
  });
  // Özel adres şeması (setAsDefaultProtocolClient) kayıtlı değil: 'open-url' bilerek dinlenmiyor
  app.on('activate', () => { if (appReady && !hasWin()) createWindow(); }); // macOS Dock simgesi

  app.whenReady().then(() => {
    restoreName();
    if (profileGate.action === 'ask') {
      // profil daha yeni bir sürümle kullanılmış: asıl profil açılmadı (userData kardeş klasörde); sessizce devam edilmez
      const r = dialog.showMessageBoxSync(profileGuard.newerProfileDialog(t, profileGate));
      if (r !== 1) { app.quit(); return; }
    }
    // işaretin sürüm alanları Chromium depolamaya (IndexedDB) bu ana sürümle dokunmadan önce yazılır
    writeProfileMarker();
    if (!profileMarkerWritten && profileGate.running && profileGate.action !== 'skip' && profileGate.action !== 'fail') console.warn('[profil] Profil işaret dosyası yazılamadı:', app.getPath('userData'));
    protocol.handle('app', (req) => {
      const full = plat.resolveAppPath(DIST, req.url, PLATFORM);
      if (!full) return new Response('Forbidden', { status: 403 });
      // var olan dosya bir an okunamazsa (güvenlik yazılımı tarıyor) sayfa boş kalmasın: üç kez daha denenir
      const read = (left) => net.fetch(pathToFileURL(full).toString()).catch((err) => { if (!left || !fs.existsSync(full)) throw err; return new Promise((r) => setTimeout(r, 250)).then(() => read(left - 1)); });
      return read(3).then(async (res) => {
        if (full.toLowerCase().endsWith('.wasm')) return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'application/wasm', 'x-content-type-options': 'nosniff' } });
        // Electron başlık politikası: <meta> CSP ile aynı (electron/ipc/egress.cjs CSP_POLICY)
        if (full.toLowerCase().endsWith('.html')) return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': egressIpc.CSP_POLICY, 'x-content-type-options': 'nosniff' } });
        return res;
      }, () => new Response('Not found', { status: 404 }));
    });
    // Çıkış kapısı: izin listesi dışındaki http/https/ws/wss isteği kesilir (electron/ipc/egress.cjs, docs/features/privacy.md)
    try { egressIpc.installFilter(session.defaultSession); } catch (err) { console.error('Çıkış süzgeci kurulamadı', err); }
    // Ü0 (Y-1, O-3): sonradan açılan her webContents da kilitlenir; izin istekleri varsayılan ret
    try { sec.installAppGuards(app, { openExternal: (u) => shell.openExternal(u) }); sec.installPermissionHandlers(session.defaultSession); sec.disableSpellcheck(session.defaultSession); } catch (err) { console.error('Güvenlik işleyicileri kurulamadı', err); }
    // Windows / Linux: menü çubuğu yok. macOS: rol tabanlı en küçük menü (Cmd+C/V/Q için şart)
    buildMenu();
    i18n.onLangChange(() => { if (profileMarkerWritten) writeProfileMarker(); }); // açılış iletişim kutusu sonraki açılışta aynı dilde
    i18n.onLangChange(buildMenu); // dil değişince (IPC 'i18n:set') macOS menüsü yeni dilde yeniden kurulur
    // macOS / Linux: bilgisayar kapanıyor — kurtarma kaydı hemen yazılır, sonra kaydetme sorusu (Windows: 'query-session-end')
    try { electron.powerMonitor?.on('shutdown', (e) => { if (!state.dirty) return; e?.preventDefault?.(); sendFileEvent({ kind: 'flush' }); setTimeout(() => app.quit(), 1500); }); } catch { /* desteklenmiyor */ }
    appReady = true;
    // Kendi dosyalarımız önde; 'ready'den önce gelen ikinci örnek dosyaları da sırada kalır (biri öbürünü düşürmez).
    // macOS: 'open-file' önceden geldiyse argv'ye bakılmaz (dosyalar orada olayla gelir)
    const early = openQueue.splice(0), own = PLATFORM === 'darwin' && early.length ? [] : fileArgs(process.argv, process.cwd());
    for (const p of [...own, ...early]) if (!openQueue.some((q) => keyOf(q) === keyOf(p))) openQueue.push(p);
    createWindow();
    started = true;
  }).catch((err) => { console.error('Açılış başarısız', err); onError(err); });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (plat.quitOnAllClosed(PLATFORM)) app.quit(); });
  app.on('will-quit', () => { watcher.stop(); releaseAllLocks(); });
  process.on('exit', releaseAllLocks);
}

// ---------- Ad alanlı IPC (Dalga 4) ----------
// electron/ipc/*.cjs modülleri tek kanaldan ('vc:call') çağrılır: yalnız kayıtlı ad alanı / yöntem ve şemaya uyan yük
// kabul edilir (electron/ipc/_hub.cjs). Aşağıdaki düz kanallar bundan bağımsızdır ve değişmez.
const { printHtmlFile } = require('./ipc/plot.cjs');
const ipcHub = require('./ipc/_hub.cjs');
const egressIpc = require('./ipc/egress.cjs');
const hub = ipcHub.createHub(ipcMain.raw, { app, net, dialog, shell, t, getWin: () => win, userData: () => app.getPath('userData'), closeWindow, isTrusted: (p) => isTrusted(p) }, { isTrustedSender: (e) => sec.isTrustedSender(e, () => win) });
hub.loadDir(path.join(__dirname, 'ipc'));
// Ü2.8: paketlenmiş uygulamada (dist-electron/main.cjs) ipc/ klasörü yok — .sv$ deposu statik require ile pakete girer
// Paketlenmiş uygulamada (dist-electron/main.cjs) ipc/ klasörü yok: her modül statik require ile pakete girer ve
// loadDir onu bulamadıysa burada kaydedilir. Yeni electron/ipc/<ad>.cjs eklenirse bu listeye de eklenmeli
// (tests/electron-ipc-bundle.test.js denetler).
const STATIC_IPC = [
  ['egress.cjs', () => require('./ipc/egress.cjs')],
  ['agent.cjs', () => require('./ipc/agent.cjs')],
  ['occt.cjs', () => require('./ipc/occt.cjs')],
  ['secrets.cjs', () => require('./ipc/secrets.cjs')],
  ['savesafe.cjs', () => require('./ipc/savesafe.cjs')],
  ['plot.cjs', () => require('./ipc/plot.cjs')], // Ü4.3 u4-plot: vektörel yazdırma
  ['cmdlog.cjs', () => require('./ipc/cmdlog.cjs')], // Ü1.4: LOGFILEON komut günlüğü
  ['shxfonts.cjs', () => require('./ipc/shxfonts.cjs')], // u2-9-shx-font: kullanıcının SHX klasörü
  ['fonts.cjs', () => require('./ipc/fonts.cjs')], // Ü4.6 PUBLISH: sistem yazı tipi okuma (PDF'e Unicode font gömme)
  ['license.cjs', () => require('./ipc/license.cjs')], // Ü6: hesap ve yetki (şifreli önbellek, RFC 8252 loopback)
  ['update.cjs', () => require('./ipc/update.cjs')], // Ü7 imzalı güncelleme kanalı
  ['clipboard.cjs', () => require('./ipc/clipboard.cjs')], // Ü3.5: yalnız VoltCAD pano biçimini okur
  ['images.cjs', () => require('./ipc/images.cjs')], // Ü2.4: çizimin başvurduğu resim dosyaları (yalnız okuma)
  ['xrefs.cjs', () => require('./ipc/xrefs.cjs')], // çizimin başvurduğu DWG/DXF dış referansları (yalnız okuma)
];
for (const [file, load] of STATIC_IPC) {
  try {
    const mod = load();
    const ns = mod && (mod.ns || mod.default?.ns);
    if (ns && !hub.namespaces().includes(ns)) hub.use(mod, file);
  } catch (err) { console.warn('[ipc] modül yüklenemedi:', file, err && err.message); }
}
hub.attach();

// ---------- IPC ----------
// Oluşturucu dosya açma aboneliğini kurdu (src/main.js sonu): bekleyen komut satırı / ikinci örnek / Finder dosyası gönderilir
ipcMain.on('renderer-ready', (e) => {
  if (!hasWin() || (e && e.sender && e.sender !== win.webContents)) return; // yalnız ana pencerenin oluşturucusu
  rendererReady = true;
  return sendOpen();
});
async function openChosen(p) { const f = await readForRenderer(p); trust(f.path); recentDoc(p); return f; }
ipcMain.handle('open-file', async (_e, filters, opts) => {
  const multi = opts?.multi === true; // Ü5.9: her dosya kendi sekmesinde açılır
  const r = await dialog.showOpenDialog(win, { title: t('Dosya aç'), defaultPath: await startDir(), properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters: Array.isArray(filters) && filters.length ? [...filters, { name: t('Tüm dosyalar'), extensions: ['*'] }] : [{ name: t('CAD çizimleri'), extensions: ['dwg', 'dxf', 'dwt'] }, { name: t('VoltCAD projesi'), extensions: ['vcad'] }, { name: t('PDF / LISP / Betik / Koordinat / Resim'), extensions: ['pdf', 'lsp', 'scr', 'csv', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'ncn', 'xyz', 'xml'] }, { name: t('Tüm dosyalar'), extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  if (multi) return Promise.all(r.filePaths.map((p) => openChosen(p).catch((e) => ({ error: String(e.message || e), name: path.basename(p) }))));
  return openChosen(r.filePaths[0]);
});

// "Son dosyalar": yalnız güvenilir listedeki yollar (kullanıcının daha önce açtığı / kaydettiği dosyalar) okunur
// opts.why: okunamazsa null yerine {error} (kullanıcıya nedeni gösterilir)
ipcMain.handle('open-path', async (_e, p, opts) => {
  if (typeof p !== 'string' || !OPEN_EXT.test(p) || !isTrusted(p)) return null;
  try { const f = await readForRenderer(p); trust(p, { dir: false }); return f; } catch (e) { return opts?.why === true ? { error: e.message, missing: e.code === 'ENOENT' } : null; } // kullanılan yol (ör. varsayılan şablon) listenin sonuna geçer: TRUST_MAX onu düşürmez
});
// Pencereye bırakılan dosya: yolu preload, işletim sisteminin verdiği File nesnesinden okur (webUtils.getPathForFile); sayfa yol veremez.
// Böylece bırakılan çizim de kendi dosyasına kaydedilir, kilitlenir ve izlenir. Tanınmayan tür / klasör → null (sayfa içeriği kendisi okur).
ipcMain.handle('open-dropped', async (_e, p) => {
  if (typeof p !== 'string' || !path.isAbsolute(p) || !OPEN_EXT.test(p)) return null;
  try { return await openChosen(p); } catch (e) { return { error: e.message, name: path.basename(p) }; }
});
ipcMain.on('recent-clear', () => { if (app.isPackaged) { try { app.clearRecentDocuments(); } catch { /* desteklenmiyor */ } } });

ipcMain.handle('save-file', (e, req) => saveFile(e, req).catch((err) => { throw err?.code ? fileio.friendly(err, { write: true }) : err; }));
async function saveFile(_e, { defaultName, path: p, data, filters, backup, expect, avoid, keep, retype }) {
  const elsewhere = new Set((Array.isArray(avoid) ? avoid.slice(0, 500) : []).filter((x) => typeof x === 'string' && x)), open = new Set([...elsewhere].map(keyOf)); // Ü5.9: öbür sekmelerde açık dosyalar
  let target = typeof p === 'string' && p && isTrusted(p) && SAVE_EXT.test(p) && savesafe.typeMatches(p, data) ? p : null; // Ü2.6: .dwg'ye yalnız DWG baytları
  // Ü2.6: expect {size, sha256} — oluşturucunun bildiği son disk içeriği. Penceresiz yazımda dosya bundan farklıysa (başkası
  // kaydetmiş) hiçbir şey yazılmaz, {conflict: true} döner. Pencerede seçilen hedefte işletim sisteminin üzerine yazma onayı geçerlidir.
  const guarded = target && expect && typeof expect === 'object' ? keyOf(target) : null;
  if (!target) {
    // yol verilmemiş veya güvenilir değil: kullanıcı onayı (kaydetme penceresi) olmadan yazılmaz
    const safeName = typeof defaultName === 'string' ? path.basename(defaultName) : undefined;
    const def = typeof p === 'string' && p ? path.join(path.dirname(path.resolve(p)), (!savesafe.typeMatches(p, data) && safeName) || path.basename(p)) : plat.dialogDefaultPath(await startDir(), safeName, PLATFORM);
    const r = await dialog.showSaveDialog(win, { title: t('Kaydet'), defaultPath: def, filters: Array.isArray(filters) ? filters : undefined });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
    // Linux penceresi uzantı eklemeyebilir: "plan" → "plan.dxf". Pencere bu adı sormadığı için var olan dosyada üzerine yazma ayrıca sorulur
    const known = hasKnownExt(target, filters);
    const ext = known ? null : (Array.isArray(filters) && filters[0]?.extensions?.[0]);
    const other = retype === 'dxf' ? 'vcad' : retype === 'vcad' ? 'dxf' : null; // çizim kaydı: pencerede öbür biçimin adı da seçilebilir
    const twice = other && target.toLowerCase().endsWith(`.${other}.${retype}`); // Windows, tanımadığı uzantının ardına süzgeçtekini ekler: "ev.vcad" → "ev.vcad.dxf"
    if (twice) target = target.slice(0, -(retype.length + 1));
    else if (typeof ext === 'string' && /^[a-z0-9]{1,8}$/i.test(ext)) target += '.' + ext;
    if ((twice || ext || PLATFORM === 'linux') && !(await overwriteOk(target))) return null;
    // içerik seçilen ada uymuyor: hiçbir şey yazılmaz; oluşturucu doğru içeriği üretip bu yola yeniden kaydeder (yol pencerede seçildi: güvenilir)
    if (other && path.extname(target).toLowerCase() === '.' + other) { trust(target); return { retype: target }; }
  }
  // r6: hasarlı okunan özgün dosya — kullanıcı pencerede onu seçse de üzerine yazılmaz (elindeki tek kopya olabilir)
  const keepKey = typeof keep === 'string' && keep ? keyOf(keep) : null;
  // başkasının kilitlediği dosyanın üzerine yazılmaz: önce sorulur (checkoutGuard), sonra kilit yazma anında
  // süreçler arası dışlama içinde yeniden denetlenir; arada kilit değiştiyse yeniden sorulur
  for (let i = 0; i < 5; i++) {
    const g = await checkoutGuard(target, filters);
    if (!g) return null;
    target = g.target;
    if (keepKey && keyOf(target) === keepKey) {
      await dialog.showMessageBox(win, { type: 'warning', buttons: [t('Tamam')], noLink: true, title: t('Kaydet'), message: t('{name} hasarlı okundu; elinizdeki tek kopya olabileceği için üzerine yazılmaz. Farklı bir ad seçin.', { name: path.basename(target) }) });
      return null;
    }
    if (open.has(keyOf(target)) || await sameOpenFile(fs.promises, target, elsewhere, { keyOf })) { // iki sekme aynı dosyaya bağlanırsa biri öbürünün çalışmasını ezer
      await dialog.showMessageBox(win, { type: 'warning', buttons: [t('Tamam')], noLink: true, title: t('Kaydet'), message: t('{name} başka bir sekmede açık; farklı bir ad seçin.', { name: path.basename(target) }) });
      return null;
    }
    if (!savesafe.typeMatches(target, data)) throw new Error(t('Dosya türü uzantıyla uyuşmuyor: {name}. DWG verisi yalnız .dwg, diğer veriler .dwg dışında bir uzantıyla kaydedilir; hiçbir şey yazılmadı.', { name: path.basename(target) }));
    // Ü2.8: geçici dosya + fsync + yeniden adlandırma; çizimde önce .bak (ISAVEBAK, oluşturucu backup:false verebilir)
    let w = null, disk = null;
    const r = vclock.guardedWrite(fs, target, ME, () => {
      disk = guarded && keyOf(target) === guarded ? savesafe.diskState(fs, target, expect, data) : null;
      if (disk === 'conflict' || disk === 'same') return; // 'same': dosyada zaten bu içerik var (.bak da ezilmez)
      try { w = savesafe.safeWrite(fs, target, typeof data === 'string' ? data : Buffer.from(data), { backup: backup !== false }); } catch (e) {
        console.error('Kayıt', e); throw new Error(savesafe.ioMessage(t, e)); // r6: disk dolu, salt okunur, ağ kopması… Türkçe
      }
    }, { approved: g.approved, seen: beatSeen, key: path.resolve(target) });
    if (r.status === 'error' && /^(ENOSPC|EDQUOT|EROFS|EIO|ENOENT|EACCES|EPERM)$/.test(r.error)) throw new Error(savesafe.ioMessage(t, { code: r.error }));
    if (r.status === 'error') throw new Error(t('Dosya kilidi kontrol edilemedi ({error}); kaydedilmedi.', { error: r.error }));
    if (r.status !== 'written') continue;
    if (disk === 'conflict') return { conflict: true, path: target };
    trust(target); recentDoc(target);
    noteSelfWrite(target);
    // .bak alınamadı ama çizim kaydedildi: oluşturucu uyarı gösterir (src/ext/savesafe.js)
    if (w && w.backupError) sendFileEvent({ kind: 'backup-failed', path: target, bak: savesafe.bakPathFor(target), error: w.backupError });
    return target;
  }
  return null;
}

// arayüz dili (preload kayıtlı tercihi açılışta ve DIL ile değişince gönderir)
ipcMain.on('i18n:set', (_e, code) => { i18n.setLang(code); });

ipcMain.on('set-state', (_e, s0) => { const s = sec.statePatch(s0); asking = false; state = { ...state, ...s }; if (win && s.title) win.setTitle(s.title); if (PLATFORM === 'darwin' && win && s.dirty !== undefined) win.setDocumentEdited?.(s.dirty); });

let printing = false; // aynı anda tek hızlı yazdırma: açık yazdırma penceresinin arkasında ikinci gizli iş kalmasın
ipcMain.handle('print-image', async (_e, req) => {
  const pl = sec.printPayload(req); // Y-2: yalnız data:image/(png|jpeg|webp);base64, boyut sınırlı
  if (!pl) throw new Error(t('Yazdırma görüntüsü hazırlanamadı. PLOT penceresinde "VoltCAD PDF" aygıtını seçip PDF olarak kaydedin.'));
  // Geçici dosyadan yüklenir: Chromium 2 MB'tan uzun data: adresini açmaz (büyük çizimin görüntüsü basılmıyordu)
  if (printing) return { ok: false, busy: true };
  printing = true;
  try { return await printHtmlFile({ BrowserWindow, fs, os: require('node:os'), lock: sec.lockWebContents }, sec.printHtml(pl), { printBackground: true, landscape: pl.landscape !== false }); } finally { printing = false; }
});

// ---------- Dosya kilidi / dış değişiklik IPC ----------
// Hepsi yalnız güvenilir (kullanıcının açtığı/kaydettiği) DWG/DXF/VCAD yollarında çalışır; kilit yolu burada türetilir.
ipcMain.handle('lock-acquire', async (_e, p, opts) => {
  const t = lockTarget(p);
  if (!t) return { status: 'unsupported' };
  if (!fs.existsSync(t)) return { status: 'error', error: 'ENOENT' };
  // Ü2.8: önce VoltCAD kilidi (.vclock) — başka bir VoltCAD tutuyorsa onun bilgisi gösterilir. Yalnız .vclock yoksa / bayatsa
  // AutoCAD'in .dwl'sine bakılır; AutoCAD'in tuttuğu çizim devralınamaz (force da olsa), AutoCAD kapatınca kilit kalkar.
  const c0 = vclock.classify(vclock.readLock(fs, vclock.lockPathFor(t)), ME, { seen: beatSeen, key: t });
  const dw = c0.state !== 'foreign' && c0.state !== 'mine' && dwlForeign(t);
  if (dw) return lockReply({ status: 'locked', state: 'foreign', reason: 'autocad', info: savesafe.dwlAsLockInfo(dw) });
  const r = vclock.acquire(fs, t, ME, { force: !!(opts && opts.force === true), seen: beatSeen, key: t });
  let dwlOk = null;
  if (r.status === 'acquired') { heldLocks.set(keyOf(t), t); startBeat(); dwlOk = dwlTake(t); }
  return { ...lockReply(r), dwl: dwlOk, writable: fileio.writable(fs, t) }; // dwl:false → AutoCAD kullanıcıları çizimin açık olduğunu göremez
});
ipcMain.handle('lock-release', async (_e, p) => {
  const t = lockTarget(p);
  if (!t || !heldLocks.has(keyOf(t))) return false;
  heldLocks.delete(keyOf(t));
  dwlRelease(t);
  return vclock.release(fs, t, ME);
});
function lockStatus(t) {
  const info = vclock.readLock(fs, vclock.lockPathFor(t));
  const c = vclock.classify(info, ME, { seen: beatSeen, key: t });
  const dw = dwlForeign(t); // Ü2.8: AutoCAD kullanıcısı (WHOHAS)
  return { status: 'ok', path: t, state: c.state, reason: c.reason, own: !!c.own, info, desc: info ? vclock.describe(info) : '', held: heldLocks.has(keyOf(t)),
    autocad: dw ? { user: dw.user, machine: dw.machine, time: dw.time, desc: vclock.describe(savesafe.dwlAsLockInfo(dw)) } : null };
}
ipcMain.handle('lock-query', async (_e, p) => { const t = lockTarget(p); return t ? lockStatus(t) : { status: 'unsupported' }; });
// WHOHAS: kullanıcı pencerede bir çizim seçer; yalnız yanındaki kilit okunur (çizim okunmaz, güvenilir listeye girmez)
ipcMain.handle('lock-whohas', async () => {
  const r = await dialog.showOpenDialog(win, { title: t('Kimde? — kilit durumu sorulacak çizim'), defaultPath: await startDir(), properties: ['openFile'], filters: [{ name: t('CAD çizimleri'), extensions: ['dwg', 'dxf', 'vcad'] }, { name: t('Tüm dosyalar'), extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const tgt = path.resolve(r.filePaths[0]);
  rememberDir(tgt);
  return vclock.isLockable(tgt) ? lockStatus(tgt) : { status: 'unsupported', path: tgt };
});
// Dış değişiklik izleme. Aynı yolla yeniden çağırmak diskteki durumu "bilinen" kabul eder; null etkin çizimin izlenmesini bırakır.
// opts.background: arka plandaki sekmelerin dosyaları (tam liste; yalnız bildirim gönderilir, soru sekmesine dönünce sorulur).
const watchable = (p) => typeof p === 'string' && OPEN_EXT.test(p) && isTrusted(p);
ipcMain.handle('watch-file', async (_e, p, opts) => {
  if (Array.isArray(opts?.background)) { watcher.setBackground(opts.background.slice(0, 200).filter(watchable).map((x) => path.resolve(x))); return { ok: true }; }
  if (p == null) { await watcher.setCurrent(null); return { ok: true }; }
  if (!watchable(p)) return { ok: false };
  return { ok: true, stat: await watcher.setCurrent(path.resolve(p)) };
});
ipcMain.handle('check-file', () => watcher.info());
// Diskteki sürümü yeniden yükle: yalnız izlenen dosya, mevcut 'open-file' kanalıyla oluşturucuya gönderilir
ipcMain.handle('reload-file', async (_e, p) => {
  if (typeof p !== 'string' || !OPEN_EXT.test(p) || !isTrusted(p) || !watcher.isCurrent(p)) return false;
  try { win.webContents.send('open-file', await readForRenderer(path.resolve(p))); return true; } catch { return false; }
});

// ---------- Eklentiler (userData/plugins) ----------
// Oluşturucu yalnız listeleyebilir ve imza doğrulatabilir; kurulum / kaldırma ana süreçte kullanıcıya sorularak yapılır,
// hedef klasör eklenti kimliğinden / listelenen klasör adından türetilir (bkz. electron/plugins.cjs, docs/features/pluginhost.md).
const plugfs = require('./plugins.cjs');
const pluginRoot = () => path.join(app.getPath('userData'), 'plugins');
ipcMain.handle('plugins-list', async () => {
  const root = pluginRoot();
  try { fs.mkdirSync(root, { recursive: true }); } catch { /* yok say */ }
  return { root, plugins: plugfs.listPlugins(fs, root) };
});
ipcMain.handle('plugins-install', async (_e, req) => {
  let r;
  try { r = plugfs.checkInstall(req); } catch (err) { return { ok: false, error: String(err.message || err) }; }
  const root = pluginRoot();
  const exists = fs.existsSync(path.join(root, r.id));
  const q = await dialog.showMessageBox(win, {
    type: 'question', buttons: [exists ? t('Güncelle') : tc('güncelleme', 'Kur'), t('İptal')], defaultId: 1, cancelId: 1, noLink: true, title: t('Eklenti kurulumu'),
    message: exists ? t('"{name}" {version} eklentisi güncellensin mi?', { name: r.name, version: r.version }) : t('"{name}" {version} eklentisi kurulsun mu?', { name: r.name, version: r.version }),
    detail: t('Kimlik: {id}\nKlasör: {dir}\n\nEklenti çalıştırılmadan önce istediği izinler ayrıca sorulur.', { id: r.id, dir: path.join(root, r.id) }),
  });
  if (q.response !== 0) return { ok: false, canceled: true };
  try { return { ok: true, path: plugfs.installPlugin(fs, root, req) }; } catch (err) { return { ok: false, error: String(err.message || err) }; }
});
ipcMain.handle('plugins-remove', async (_e, dir, label) => {
  const root = pluginRoot();
  if (typeof dir !== 'string' || dir !== path.basename(dir) || !fs.existsSync(path.join(root, dir))) return { ok: false, error: t('Eklenti klasörü yok') };
  const q = await dialog.showMessageBox(win, {
    type: 'warning', buttons: [t('Kaldır'), t('İptal')], defaultId: 1, cancelId: 1, noLink: true, title: t('Eklentiyi kaldır'),
    message: t('"{name}" eklentisi kaldırılsın mı?', { name: String(label || dir).slice(0, 80) }), detail: t('Silinecek klasör: {dir}', { dir: path.join(root, dir) }),
  });
  if (q.response !== 0) return { ok: false, canceled: true };
  try { return { ok: plugfs.removePlugin(fs, root, dir) }; } catch (err) { return { ok: false, error: String(err.message || err) }; }
});
ipcMain.handle('plugins-verify', async (_e, req) => plugfs.verifyEd25519(require('node:crypto'), req));
ipcMain.handle('plugins-reveal', async () => { const root = pluginRoot(); try { fs.mkdirSync(root, { recursive: true }); } catch { /* yok */ } return shell.openPath(root); });
