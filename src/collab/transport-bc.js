// Ortak çalışma: aynı makine aktarımı (HTML BroadcastChannel) — saf mantık, DOM yok. Ayrıntı: docs/features/collab-transport.md
//
// Aynı kökenden (origin) açılmış sekmeler / Electron pencereleri arasında şifreli çerçeveleri taşır. Veri makineden ÇIKMAZ:
// BroadcastChannel yalnız aynı tarayıcı profilindeki aynı kökenli bağlamlara iletir (HTML Living Standard, "Broadcasting to
// other browsing contexts"). Bu yüzden çıkış kapısına (src/privacy/egress.js) kayıt gerekmez; ağ aktarımları (collab-lan-host)
// kapıdan geçer.
//
// Kanal adı: 'voltcad-collab/v1/' + konu. Konu oda sırrından HKDF ile türetilir (crypto.js deriveRoomKeys); sırrı açığa
// vurmaz, ama sırrı bilmeyen bir sekme aynı kanala hiç katılamaz. Kanal yalnız ikili çerçeve taşır; başka tür ileti atılır.
// Gönderen kendi iletisini almaz (BroadcastChannel kuralı) — aktarım arayüzünün istediği davranış.
import { t } from '../i18n.js';

export const BC_PREFIX = 'voltcad-collab/v1/';
const TOPIC_RE = /^[0-9a-f]{32}$/;

/** BroadcastChannel bu ortamda var mı (tarayıcı, Electron, Node 18+) */
export function broadcastAvailable(Impl = globalThis.BroadcastChannel) { return typeof Impl === 'function'; }

/**
 * BroadcastChannel aktarımı.
 *   topic  deriveRoomKeys(...).topic (32 onaltılık hane) ya da keys nesnesinin kendisi
 *   Impl   BroadcastChannel kurucusu (sınama için değiştirilebilir)
 * Dönüş: aktarım arayüzü {kind: 'bc', channel, send, onMessage, onStatus, close}. Kurulunca açıktır ('open' olayı
 * yayınlanmaz; sağlayıcı kurulurken kendisi selam verir). close() sonrası send sessizce yok sayılır.
 */
export function createBroadcastTransport(topic, { Impl = globalThis.BroadcastChannel } = {}) {
  const tp = typeof topic === 'string' ? topic : topic?.topic;
  if (!TOPIC_RE.test(String(tp))) throw new TypeError(t('Ortak çalışma: geçersiz kanal konusu'));
  if (!broadcastAvailable(Impl)) throw new Error(t('Ortak çalışma: bu ortamda BroadcastChannel yok'));
  const name = BC_PREFIX + tp;
  const ch = new Impl(name);
  const listeners = new Set(), status = new Set();
  let open = true;
  const fire = (set, v) => { for (const cb of set) { try { cb(v); } catch { /* alıcı hatası kanalı bozmaz */ } } };
  ch.onmessage = (ev) => {
    if (!open) return;
    const d = ev?.data;
    const bytes = d instanceof Uint8Array ? d : d instanceof ArrayBuffer ? new Uint8Array(d) : null;
    if (bytes) fire(listeners, bytes); // ikili olmayan veri (başka uygulama, eski sürüm) sessizce atılır
  };
  ch.onmessageerror = () => fire(status, 'error');
  return {
    kind: 'bc',
    channel: name,
    send(bytes) {
      if (!open) return;
      if (!(bytes instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: ileti yükü ikili olmalı'));
      ch.postMessage(bytes); // yapılandırılmış kopya: alıcı kendi kopyasını alır
    },
    onMessage(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    onStatus(cb) { status.add(cb); return () => status.delete(cb); },
    close() {
      if (!open) return;
      open = false;
      try { ch.close(); } catch { /* yok say */ }
      fire(status, 'closed');
      listeners.clear(); status.clear();
    },
  };
}
