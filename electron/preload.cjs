// Masaüstü köprüsü: yalnızca dar ve güvenli bir API açılır
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  openFile: (filters) => ipcRenderer.invoke('open-file', filters),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  saveFile: (opts) => ipcRenderer.invoke('save-file', opts),
  setState: (s) => ipcRenderer.send('set-state', s),
  printImage: (dataUrl, title) => ipcRenderer.invoke('print-image', { dataUrl, title }),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_e, f) => cb(f)),
  // dosya kilidi (checkout) ve dış değişiklik algılama — yalnız açık çizimin yolu verilir, kilit yolu ana süreçte türetilir
  acquireLock: (p, opts) => ipcRenderer.invoke('lock-acquire', p, { force: !!(opts && opts.force) }),
  releaseLock: (p) => ipcRenderer.invoke('lock-release', p),
  queryLock: (p) => ipcRenderer.invoke('lock-query', p),
  whoHas: () => ipcRenderer.invoke('lock-whohas'),
  watchFile: (p) => ipcRenderer.invoke('watch-file', p),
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
});
