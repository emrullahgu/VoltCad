// VoltCAD Viewer — Windows masaüstü kabuğu (Electron)
const { app, BrowserWindow, dialog, ipcMain, protocol, net, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
let win = null;
let state = { dirty: false, title: 'VoltCAD Viewer' };
let pendingFile = null;

// app:// protokolü: WASM ve ES modüllerinin file:// kısıtlamalarına takılmadan yüklenmesi için
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

function fileArg(argv) {
  return argv.slice(app.isPackaged ? 1 : 2).find((a) => /\.(dwg|dxf|vcad|pdf|lsp|scr)$/i.test(a) && fs.existsSync(a)) || null;
}

// ---------- Güvenilir yollar ----------
// Oluşturucu (renderer) süreci diske yalnız kullanıcının bir dosya penceresinde seçtiği, dosya ilişkilendirmesiyle / komut
// satırından açtığı ya da daha önce bu yollarla açılıp kaydedilmiş yollara yazabilir ve "son dosyalar"dan okuyabilir.
// Liste userData/trusted-paths.json içinde saklanır. Başka bir yol için kaydetme isteği gelirse sessizce yazılmaz,
// kullanıcıya kaydetme penceresi gösterilir.
const TRUST_MAX = 200;
const OPEN_EXT = /\.(dwg|dxf|vcad|pdf|lsp|dcl|scr|csv|txt|png|jpe?g|webp|bmp)$/i;
const SAVE_EXT = /\.(dxf|vcad|svg|png|pdf|csv|lsp|scr|txt|json)$/i;
const keyOf = (p) => { const r = path.resolve(String(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };
let trusted = null;
const trustFile = () => path.join(app.getPath('userData'), 'trusted-paths.json');
function loadTrusted() {
  if (trusted) return trusted;
  trusted = new Map();
  try { for (const p of JSON.parse(fs.readFileSync(trustFile(), 'utf8'))) if (typeof p === 'string') trusted.set(keyOf(p), p); } catch { /* ilk çalışma */ }
  return trusted;
}
function trust(p) {
  if (!p) return;
  const t = loadTrusted(), k = keyOf(p);
  t.delete(k); t.set(k, path.resolve(p));
  while (t.size > TRUST_MAX) t.delete(t.keys().next().value);
  try { fs.mkdirSync(path.dirname(trustFile()), { recursive: true }); fs.writeFileSync(trustFile(), JSON.stringify([...t.values()])); } catch { /* yok say */ }
}
const isTrusted = (p) => typeof p === 'string' && loadTrusted().has(keyOf(p));

function readForRenderer(p) {
  const buf = fs.readFileSync(p);
  return { name: path.basename(p), path: p, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
}

let rendererReady = false;
function sendOpen(p) {
  if (!p) return;
  if (!win || !rendererReady) { pendingFile = p; return; }
  try { trust(p); win.webContents.send('open-file', readForRenderer(p)); } catch (e) { dialog.showErrorBox('Dosya açılamadı', String(e.message || e)); }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 800, minHeight: 500,
    backgroundColor: '#14171c',
    title: 'VoltCAD Viewer',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL('app://local/index.html');
  win.webContents.on('did-finish-load', () => { rendererReady = true; if (pendingFile) { const p = pendingFile; pendingFile = null; sendOpen(p); } });
  // Dış bağlantıları varsayılan tarayıcıda aç
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  win.on('close', (e) => {
    if (!state.dirty) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Kaydetmeden çık', 'İptal'], defaultId: 1, cancelId: 1,
      title: 'Kaydedilmemiş değişiklikler', message: 'Çizimde kaydedilmemiş değişiklikler var. Yine de çıkılsın mı?',
    });
    if (r === 1) e.preventDefault();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    sendOpen(fileArg(argv));
  });

  app.whenReady().then(() => {
    protocol.handle('app', (req) => {
      const u = new URL(req.url);
      let rel = decodeURIComponent(u.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const full = path.normalize(path.join(DIST, rel));
      if (!full.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(full).toString()).then(async (res) => {
        if (full.endsWith('.wasm')) return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'application/wasm' } });
        return res;
      });
    });
    Menu.setApplicationMenu(null);
    pendingFile = fileArg(process.argv);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}

// ---------- IPC ----------
ipcMain.handle('open-file', async (_e, filters) => {
  const r = await dialog.showOpenDialog(win, { title: 'Dosya aç', properties: ['openFile'], filters: Array.isArray(filters) && filters.length ? [...filters, { name: 'Tüm dosyalar', extensions: ['*'] }] : [{ name: 'CAD çizimleri', extensions: ['dwg', 'dxf'] }, { name: 'VoltCAD projesi', extensions: ['vcad'] }, { name: 'PDF / LISP / Script / Koordinat / Resim', extensions: ['pdf', 'lsp', 'scr', 'csv', 'txt', 'png', 'jpg', 'jpeg', 'webp'] }, { name: 'Tüm dosyalar', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  trust(r.filePaths[0]);
  return readForRenderer(r.filePaths[0]);
});

// "Son dosyalar": yalnız güvenilir listedeki yollar (kullanıcının daha önce açtığı / kaydettiği dosyalar) okunur
ipcMain.handle('open-path', async (_e, p) => {
  try { if (typeof p === 'string' && OPEN_EXT.test(p) && isTrusted(p) && fs.existsSync(p)) return readForRenderer(p); } catch { /* yok say */ }
  return null;
});

ipcMain.handle('save-file', async (_e, { defaultName, path: p, data, filters }) => {
  let target = typeof p === 'string' && p && isTrusted(p) && SAVE_EXT.test(p) ? p : null;
  if (!target) {
    // yol verilmemiş veya güvenilir değil: kullanıcı onayı (kaydetme penceresi) olmadan yazılmaz
    const safeName = typeof defaultName === 'string' ? path.basename(defaultName) : undefined;
    const def = typeof p === 'string' && p ? path.join(path.dirname(path.resolve(p)), path.basename(p)) : safeName;
    const r = await dialog.showSaveDialog(win, { title: 'Kaydet', defaultPath: def, filters: Array.isArray(filters) ? filters : undefined });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, typeof data === 'string' ? data : Buffer.from(data));
  trust(target);
  return target;
});

ipcMain.on('set-state', (_e, s) => { state = { ...state, ...s }; if (win && s.title) win.setTitle(s.title); });

ipcMain.handle('print-image', async (_e, { dataUrl, title }) => {
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  const html = `<!doctype html><title>${String(title).replace(/[<>&]/g, '')}</title><style>@page{size:A3 landscape;margin:8mm}html,body{margin:0;height:100%}body{display:grid;place-items:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style><img src="${dataUrl}">`;
  await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  pw.webContents.print({ printBackground: true }, () => pw.close());
});
