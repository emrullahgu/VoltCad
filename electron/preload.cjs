// Masaüstü köprüsü: yalnızca dar ve güvenli bir API açılır
const { contextBridge, ipcRenderer, webUtils } = require('electron');
// Electron'un "Error invoking remote method '…': Error: " öneki kullanıcıya gösterilmez
const plain = (e) => { throw new Error(String(e?.message || e).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')); };

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  openFile: (filters, opts) => ipcRenderer.invoke('open-file', filters, opts).catch(plain),
  dropPath: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } }, // r6: bırakılan resmin yolu (yalnız gerçek dosya nesnesi)
  openPath: (p, opts) => ipcRenderer.invoke('open-path', p, opts),
  // bırakılan dosya: yol yalnız işletim sisteminin verdiği File nesnesinden okunur; sayfanın ürettiği File için boş döner
  openDropped: (file) => { let p = ''; try { p = webUtils.getPathForFile(file); } catch { /* File değil */ } return p ? ipcRenderer.invoke('open-dropped', p) : Promise.resolve(null); },
  clearRecent: () => ipcRenderer.send('recent-clear'),
  saveFile: (opts) => ipcRenderer.invoke('save-file', opts).catch(plain),
  setState: (s) => ipcRenderer.send('set-state', s),
  printImage: (dataUrl, title, landscape) => ipcRenderer.invoke('print-image', { dataUrl, title, landscape }).catch(plain),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_e, f) => cb(f)),
  // oluşturucu hazır: abonelikler kuruldu, ana süreç bekleyen dosyayı (komut satırı / ikinci örnek / Finder) şimdi gönderir
  rendererReady: () => ipcRenderer.send('renderer-ready'),
  storageFree: () => ipcRenderer.invoke('storage-free'), // önceki süreç depo dosyalarını bıraktı mı (src/storageready.js)
  // dosya kilidi (checkout) ve dış değişiklik algılama — yalnız açık çizimin yolu verilir, kilit yolu ana süreçte türetilir
  acquireLock: (p, opts) => ipcRenderer.invoke('lock-acquire', p, { force: !!(opts && opts.force) }),
  releaseLock: (p) => ipcRenderer.invoke('lock-release', p),
  queryLock: (p) => ipcRenderer.invoke('lock-query', p),
  whoHas: () => ipcRenderer.invoke('lock-whohas'),
  watchFile: (p, opts) => ipcRenderer.invoke('watch-file', p, opts), // opts.background: arka plandaki sekmelerin yolları
  checkFile: () => ipcRenderer.invoke('check-file'),
  reloadFile: (p) => ipcRenderer.invoke('reload-file', p),
  onExternalChange: (cb) => ipcRenderer.on('file-event', (_e, ev) => cb(ev)),
  // eklentiler: klasör userData/plugins; kurulum / kaldırma ana süreçte onayla (bkz. electron/plugins.cjs)
  plugins: {
    list: () => ipcRenderer.invoke('plugins-list'),
    install: (req) => ipcRenderer.invoke('plugins-install', req),
    remove: (dir, label) => ipcRenderer.invoke('plugins-remove', dir, label),
    verify: (req) => ipcRenderer.invoke('plugins-verify', req),
    reveal: () => ipcRenderer.invoke('plugins-reveal'),
  },
  // arayüz dili: ana süreç diyalog / menü metinlerini bu dilde gösterir (electron/i18n.cjs)
  setLang: (code) => ipcRenderer.send('i18n:set', String(code || '')),
  // ad alanlı köprü (Dalga 4): electron/ipc/<ns>.cjs modüllerine tek kanal. Ana süreç yalnız kayıtlı ad alanını,
  // yöntemi ve şemaya uyan yükü kabul eder (electron/ipc/_hub.cjs). Hata → {name:'IpcError', code, message} ile ret
  // (contextBridge Error nesnesinin ek alanlarını taşımaz; düz nesne code alanıyla eksiksiz geçer).
  call: async (ns, method, payload) => {
    const r = await ipcRenderer.invoke('vc:call', String(ns), String(method), payload === undefined ? null : payload);
    if (r && r.ok) return r.value;
    throw { name: 'IpcError', code: String((r && r.code) || 'ERROR'), message: String((r && r.error) || 'IPC') };
  },
  // ana süreç olayı (ns + olay adı); dönen işlev aboneliği bırakır
  on: (ns, event, cb) => {
    if (typeof cb !== 'function') return () => {};
    const n = String(ns), ev = String(event);
    const fn = (_e, m) => { if (m && m.ns === n && m.event === ev) { try { cb(m.data); } catch { /* dinleyici hatası */ } } };
    ipcRenderer.on('vc:event', fn);
    return () => ipcRenderer.removeListener('vc:event', fn);
  },
});

// Arayüz dilini ana sürece kendiliğinden bildir: kayıtlı tercih (src/i18n.js STORAGE_KEY) açılışta, DIL komutuyla
// değişince (setLang → window 'voltcad:lang' olayı) yeniden. Tercih yoksa oluşturucu Türkçe açılır; ana süreç de 'tr'.
const LANG_KEY = 'voltcad.lang';
let sentLang = null;
function syncLang() {
  let code = 'tr';
  try { code = (globalThis.localStorage && localStorage.getItem(LANG_KEY)) || 'tr'; } catch { /* depolama kapalı */ }
  if (code === sentLang) return;
  sentLang = code;
  ipcRenderer.send('i18n:set', code);
}
try {
  syncLang();
  globalThis.addEventListener?.('voltcad:lang', syncLang);
  globalThis.addEventListener?.('DOMContentLoaded', syncLang);
} catch { /* yok say */ }
