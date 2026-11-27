// Masaüstü köprüsü: yalnızca dar ve güvenli bir API açılır
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  openFile: () => ipcRenderer.invoke('open-file'),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  saveFile: (opts) => ipcRenderer.invoke('save-file', opts),
  setState: (s) => ipcRenderer.send('set-state', s),
  printImage: (dataUrl, title) => ipcRenderer.invoke('print-image', { dataUrl, title }),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_e, f) => cb(f)),
});
