// Kaydedilemeyen dosya sessiz kalmaz: saveBlob'u bekleyip hatasını yakalamayan çağrılarda (düğme, menü, komut) hata
// 'unhandledrejection' olarak buraya düşer ve kullanıcıya söylenir. Hatayı kendisi yazan çağrılar ikinci ileti almaz.
import { t } from './i18n.js';
import { ipcMessage } from './ipcmsg.js';

const failed = new WeakSet();
/** Kayıt işini çalıştırır; hatası işaretlenip yeniden fırlatılır */
export async function trackSave(work) {
  try { return await work(); } catch (err) {
    const e = err && typeof err === 'object' ? err : new Error(String(err));
    failed.add(e); throw e;
  }
}
/** Yakalanmamış kayıt hatalarını bildirir (win: pencere ya da EventTarget) */
export function watchSaveFailures(win, toast) {
  win?.addEventListener?.('unhandledrejection', (ev) => {
    if (!ev.reason || typeof ev.reason !== 'object' || !failed.has(ev.reason)) return;
    ev.preventDefault?.(); console.warn('Dosya kaydedilemedi', ev.reason);
    toast(t('Dosya kaydedilemedi: {msg}', { msg: ipcMessage(ev.reason) }), true);
  });
}
