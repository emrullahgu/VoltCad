// Çizim penceresi çökerse ya da yanıt vermezse (r6 bozuk-dosya). Belge: docs/features/bozuk-dosya.md
//   - Çökme (bellek bitti, işlem sonlandırıldı…): boş beyaz pencere yerine açıklama ve "Yeniden aç". Çökmeden önce bu oturumun .sv$
//     otomatik kayıtları serbest bırakılır; yoksa program normal kapanınca kaydedilmemiş çalışmanın tek kopyası da silinirdi.
//   - Yanıt vermeme: "Bekle / Zorla yeniden başlat". Pencere kendine gelirse soru kendiliğinden kapanır.
// Durum ve iletişim kutusu dışarıdan verilir; sınamalar: tests/crashguard.test.js
'use strict';
const { APP_NAME } = require('./platform.cjs');

/**
 * @param {{win, dialog, t: Function, onLost: () => void, reload: () => void, close: () => void}} o
 *   quiet: yalnız onLost çağrılır; soruları çağıran sorar (electron/main.cjs rendererGone, electron/hang.cjs)
 *   onLost: çizim artık açık değil (kilitler, izleme, "kaydedilmedi" durumu, .sv$ sahipliği)
 */
function guardWindow({ win, dialog, t, onLost, reload, close, quiet = false }) {
  let asking = null, forced = false;
  win.webContents.on('render-process-gone', async (_e, d) => {
    const reason = (d && d.reason) || '';
    if (reason === 'clean-exit') return;
    console.error('Çizim penceresi kapandı', reason, d && d.exitCode);
    if (asking) asking.abort();
    onLost();
    if (quiet || win.isDestroyed()) return;
    if (forced) { forced = false; reload(); return; }
    const r = await dialog.showMessageBox(win, {
      type: 'error', buttons: [t('Yeniden aç'), t('Kapat')], defaultId: 0, cancelId: 1, noLink: true, title: APP_NAME,
      message: reason === 'oom' ? t('Bellek yetmediği için çizim penceresi kapandı.') : t('Çizim penceresi beklenmedik biçimde kapandı.'),
      detail: t('Diskteki dosyalarınız değişmedi. Kaydedilmemiş çalışmanın son otomatik kaydı saklandı; pencere yeniden açılınca Çizim Kurtarma Yöneticisi ile geri alabilirsiniz.'),
    });
    if (win.isDestroyed()) return;
    if (r.response === 0) reload(); else close();
  });
  if (quiet) return;
  win.on('unresponsive', async () => {
    if (asking || win.isDestroyed()) return;
    const mine = asking = new AbortController();
    let r = null;
    try {
      r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: [t('Bekle'), t('Zorla yeniden başlat')], defaultId: 0, cancelId: 0, noLink: true, title: APP_NAME, signal: mine.signal,
        message: t('Program yanıt vermiyor.'),
        detail: t('Büyük bir işlem sürüyor olabilir; beklerseniz hiçbir şey kaybolmaz. Zorla yeniden başlatırsanız son otomatik kayıttan sonraki değişiklikler kaybolur.'),
      });
    } catch { /* kapandı */ }
    asking = null;
    if (mine.signal.aborted || win.isDestroyed() || !r || r.response !== 1) return;
    forced = true;
    win.webContents.forcefullyCrashRenderer(); // 'render-process-gone' → yeniden yüklenir
  });
  win.on('responsive', () => { if (asking) asking.abort(); });
}

module.exports = { guardWindow };
