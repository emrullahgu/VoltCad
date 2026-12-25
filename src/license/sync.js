// Yetki belirtecinin sunucuyla eşitlenmesi — saf mantık (ağ ve yönetici enjekte edilir; tests/license-client.test.js).
//
// Sıra önemlidir: iptal listesi YENİLEMEDEN ÖNCE alınır. Önceden yalnız yeni belirteç alındıktan sonra alınıyordu; yeni jti
// listede hiç olmadığından ve sunucu reddedince (cihaz kaldırılmış) liste hiç okunmadığından iptal istemciye ulaşmıyor,
// kaldırılan cihaz çevrimdışı tolerans boyunca Pro kalıyordu.
import { t } from '../i18n.js';

/** Kullanıcı gönderimi onaylamadıysa (çıkış kapısı) işlem bütünüyle durur; ağ / sunucu hatası listeyi isteğe bağlı kılar */
const userStopped = (err) => err?.code === 'CANCELLED' || err?.code === 'NO_CONSENT';

/** İmzalı iptal listesini al ve uygula. Dönüş: liste uygulandı mı */
export async function syncRevocations({ api, manager }) {
  const r = await api.revocations();
  return r?.list ? manager.setRevocations(r.list) : false;
}

/**
 * Belirteç al (activate: cihazı etkinleştir; değilse yenile), doğrula ve kaydet. Reddedilirse eldeki belirteç de gözden
 * geçirilir: 'device_inactive' → hemen iptal; diğer sunucu retleri → iptal listesi (daha önce alınamadıysa) uygulanır.
 */
export async function syncEntitlement({ api, manager, activate = false, deviceName = '', clientKind = 'desktop' }) {
  const device = manager.state().device;
  if (!device) throw new Error(t('Cihaz kimliği alınamadı'));
  let listed = false;
  if (!activate && manager.token) {
    try { listed = await syncRevocations({ api, manager }); } catch (err) { if (userStopped(err)) throw err; }
  }
  let r;
  try {
    r = activate ? await api.activate({ device, deviceName, clientKind }) : await api.refreshEntitlement({ device });
  } catch (err) {
    if (err?.error === 'device_inactive') await manager.revokeCurrent();
    else if (err?.status >= 400 && err.status < 500 && !listed && manager.token) { try { await syncRevocations({ api, manager }); } catch { /* asıl hata bildirilir */ } }
    throw err;
  }
  if (api.signedIn?.() === false) throw new Error(t('Giriş yapılmadı')); // yanıt beklenirken çıkış yapıldı: yetki geri yazılmaz
  const v = await manager.setToken(r.token);
  if (!v.ok) throw new Error(t('Sunucunun yetki belirteci doğrulanamadı ({reason}). Uygulama sürümünüz güncel mi?', { reason: v.reason }));
  return v;
}
