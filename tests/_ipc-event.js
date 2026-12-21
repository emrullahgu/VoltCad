// Sahte electron ipcMain'i için ortak yardımcı (Ü0 Y-2: electron/security.cjs gönderen denetimi).
// Gerçek Electron her IPC olayında gönderen webContents'i (sender) ve çerçeveyi (senderFrame) verir; ana süreç yalnız
// ana pencerenin app://local/ ÜST çerçevesinden gelen çağrıyı kabul eder. Eski sınamalar işleyicileri {} olayıyla
// çağırdığı için kayıt anında sarmalanır: eksik senderFrame uygulama çerçevesiyle, eksik sender o anki ana pencereyle
// doldurulur. Olayda açıkça verilen alanlar korunur (ör. yabancı gönderen sınaması).
// Bu dosya `tests/*.test.js` desenine uymaz; tek başına test olarak çalışmaz.
export const APP_FRAME = Object.freeze({ url: 'app://local/index.html', parent: null });

/** Uygulama sayfasından gelmiş gibi olay; sender verilmezse getSender() (o anki ana pencerenin webContents'i) */
export function appEvent(e, sender) {
  const ev = e && typeof e === 'object' ? e : {};
  return { sender, senderFrame: APP_FRAME, ...ev };
}

/** ipcMain.handle / ipcMain.on sahtesi: store[kanal] = sarmalanmış işleyici */
export function appIpc(store, getSender = () => undefined) {
  return (n, f) => { store[n] = (e, ...a) => f(appEvent(e, getSender()), ...a); };
}
