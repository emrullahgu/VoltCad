// Yanıt vermeyen çizim penceresi ve ana süreç hataları.
// Oluşturucu takılırsa (sonsuz döngü, sürücü) Chromium kapatma isteğini de ona sorar: X düğmesi hiçbir şey yapmaz ve kullanıcı
// Görev Yöneticisi'ne kalır. Burada sorulur: bekle, yeniden başlat ya da kapat. Pencere kendine gelirse soru kendiliğinden kapanır.
'use strict';
const path = require('node:path');
const { t } = require('./i18n.cjs'); // çıkarıcı işareti: from 'i18n'
const { APP_NAME } = require('./platform.cjs');

const SNOOZE = 60000; // "Bekle" denince yeniden sormadan önce (kapatma denemesi beklemez)

/**
 * @param {{win, dialog, lossy: () => boolean, restart: () => void, close: () => void, now?}} o
 * lossy: kaydedilmemiş çizim var mı · restart: oluşturucuyu öldürüp sayfayı yeniden yükler · close: pencereyi sormadan kapatır
 */
function createHangGuard({ win, dialog, lossy, restart, close, now = () => Date.now() }) {
  let open = null, quietUntil = 0;
  const wake = () => { open?.abort(); };
  async function ask({ closing = false } = {}) {
    if (open || win.isDestroyed()) return;
    if (!closing && now() < quietUntil) return;
    const ac = open = new AbortController();
    let r = null;
    try {
      r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: [t('Bekle'), t('Yeniden başlat'), t('Kapat')], defaultId: 0, cancelId: 0, noLink: true, signal: ac.signal, title: APP_NAME,
        message: t('Çizim penceresi yanıt vermiyor.'),
        detail: t('Büyük bir işlem sürüyor olabilir; beklerseniz tamamlanabilir.') + (lossy() ? '\n\n' + t('Yeniden başlatınca kaydedilmemiş çizimler için son kurtarma kaydı sunulur (yaklaşık bir dakika öncesine kadar).') : ''),
      });
    } catch { /* soru gösterilemedi */ } finally { open = null; }
    if (ac.signal.aborted || win.isDestroyed()) return; // pencere kendine geldi
    if (r?.response === 1) restart();
    else if (r?.response === 2) close();
    else quietUntil = now() + SNOOZE;
  }
  win.on('unresponsive', () => ask());
  win.on('responsive', wake);
  return {
    ask, wake,
    /** Kapatma isteğinden sonra: oluşturucu süre içinde yaşam belirtisi vermezse sorulur. Kapatma sorusu ana süreci
     *  süreden uzun bekletmiş olabilir: süre dolunca bekleyen yanıtın işlenmesi için kısa bir pay daha verilir */
    async probe(ms = 5000) {
      const wc = win.webContents;
      if (typeof wc?.executeJavaScript !== 'function') return true;
      let timer = null;
      const alive = await Promise.race([wc.executeJavaScript('1').then(() => { wake(); return true; }, () => true), new Promise((r) => { timer = setTimeout(() => { timer = setTimeout(() => r(false), Math.min(ms, 250)); }, ms); })]);
      clearTimeout(timer);
      if (!alive) await ask({ closing: true });
      return alive;
    },
  };
}

const LOG_MAX = 256 * 1024;
/**
 * Ana süreçte yakalanmayan hata: Electron'un İngilizce "A JavaScript error occurred in the main process" penceresi yerine
 * userData/hata.log'a yazılır ve oturumda bir kez söylenir. Günlük makinede kalır.
 */
function createErrorSink({ fs: fsx, dir, show, now = () => new Date() }) {
  let told = false;
  return (err) => {
    const file = path.join(dir(), 'hata.log');
    try {
      let old = 0;
      try { old = fsx.statSync(file).size; } catch { /* yok */ }
      if (old > LOG_MAX) fsx.renameSync(file, file + '.1');
      fsx.appendFileSync(file, `${now().toISOString()} ${String(err?.stack || err)}\n`);
    } catch { /* günlük yazılamıyor */ }
    if (told) return;
    told = true;
    try {
      Promise.resolve(show({ type: 'error', buttons: [t('Tamam')], noLink: true, title: APP_NAME, message: t('Programda beklenmeyen bir hata oluştu.'),
        detail: t('Çiziminizi kaydedip programı yeniden başlatın. Ayrıntı şu dosyaya yazıldı: {path}', { path: file }) })).catch(() => {});
    } catch { /* pencere yok */ }
  };
}
module.exports = { createHangGuard, createErrorSink, SNOOZE };
