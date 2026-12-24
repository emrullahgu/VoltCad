// Ü7 imzalı güncelleme kanalı: oluşturucu tarafının saf mantığı (DOM yok). Ayrıntı: docs/features/guncelleme.md
// İmza ana süreçte doğrulanır (electron/updater.cjs, electron/ipc/update.cjs); burada yalnız adres, metin ve akış yardımcıları var.
import { t, tn } from '../i18n.js';

export const UPDATE_TARGET_ID = 'app-update';
export const CHANNELS = Object.freeze(['stable', 'beta']);

/** Besleme kökü + kanal → kanal dosyası adresi (yalnız https; aksi null) */
export function channelUrl(feed, channel) {
  if (!CHANNELS.includes(channel)) return null;
  let u;
  try { u = new URL(String(feed || '')); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
  return u.href.replace(/\/+$/, '') + '/' + channel + '.json';
}

/** Besleme adresinin kökeni (çıkış kapısı hedefi için); geçersizse null */
export function feedOrigin(feed) {
  try { const u = new URL(String(feed || '')); return u.protocol === 'https:' ? u.origin : null; } catch { return null; }
}

/** Çıkış kapısı hedef tanımı. İndirme dosyaları manifestte farklı kökende olabilir: extraOrigins ile eklenir. */
export function updateTargetSpec(feed, extraOrigins = []) {
  const o = feedOrigin(feed);
  if (!o) return null;
  const origins = [o, ...extraOrigins.filter((x) => typeof x === 'string' && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(x) && x !== o)];
  return { id: UPDATE_TARGET_ID, label: t('Güncelleme denetimi'), origins, kind: 'update', scope: 'global',
    purpose: t('Yeni sürüm bilgisini ve (onaylarsanız) kurulum dosyasını indirmek için. Çiziminiz, kullanıcı ya da cihaz bilgisi gönderilmez; sunucu yalnız IP adresinizi görür.') };
}

/** Ana süreç / zarf hata kodu → kullanıcı iletisi */
export function errorMessage(code, fallback = '') {
  const M = {
    NO_KEYS: t('Bu derlemede güvenilir güncelleme anahtarı yapılandırılmamış. Güncellemeleri resmî imzalı sürümden alın.'),
    BAD_SIGNATURE: t('Güncelleme bildiriminin imzası geçersiz; bildirim reddedildi.'),
    UNKNOWN_KEY: t('Güncelleme bildirimi tanınmayan bir anahtarla imzalanmış; reddedildi.'),
    KEY_EXPIRED: t('Güncelleme bildirimini imzalayan anahtarın süresi dolmuş.'),
    BAD_ALG: t('Güncelleme bildirimi desteklenmeyen bir imza algoritması kullanıyor.'),
    EXPIRED: t('Güncelleme bildiriminin süresi dolmuş; sunucu güncel değil.'),
    BAD_ENVELOPE: t('Güncelleme bildirimi okunamadı.'),
    BAD_MANIFEST: t('Güncelleme bildiriminin içeriği geçersiz.'),
    TOO_BIG: t('Güncelleme bildirimi çok büyük.'),
    NOT_ALLOWED: t('İndirme adresi izin verilen kaynaklarda değil.'),
    HASH: t('İndirilen dosyanın SHA-256 özeti uyuşmuyor; dosya silindi.'),
    SIZE: t('İndirilen dosyanın boyutu uyuşmuyor; dosya silindi.'),
    HTTP: t('Sunucu dosyayı vermedi.'),
    NET: t('Sunucuya ulaşılamadı. İnternet bağlantınızı denetleyip yeniden deneyin.'),
    TIMEOUT: t('İndirme zaman aşımına uğradı.'),
    NO_PENDING: t('Önce güncelleme denetlenmeli.'),
    NOT_DOWNLOADED: t('Önce güncelleme indirilmeli.'),
    BUSY: t('İndirme ya da kurulum sürüyor; bitmesini bekleyin.'),
    NO_CONSENT: t('Güncelleme denetimi için izin verilmedi; hiçbir şey gönderilmedi.'),
    CANCELLED: t('İptal edildi.'),
  };
  return M[code] || fallback || t('Güncelleme işlemi başarısız.');
}

/** decide() nedeni → kullanıcı iletisi */
export function reasonMessage(reason, { current = '', version = '' } = {}) {
  switch (reason) {
    case 'uptodate': return t('VoltCAD güncel ({current}).', { current });
    case 'rollback': return t('Sunucu daha önce görülenden eski bir bildirim verdi; geri alma saldırısına karşı reddedildi.');
    case 'minVersion': return t('{version} sürümüne bu sürümden doğrudan geçilemez; önce ara sürümü kurun.', { version });
    case 'noFile': return t('{version} sürümü bu işletim sistemi ve paket türü için yayımlanmamış.', { version });
    case 'channel': return t('Bildirim başka bir kanala ait.');
    default: return '';
  }
}

const KB = 1024, MB = KB * 1024;
export function sizeText(n) {
  if (!(n >= 0)) return '';
  if (n < KB) return tn('{n} bayt', '{n} bayt', n);
  if (n < MB) return t('{v} KB', { v: (n / KB).toFixed(1) });
  return t('{v} MB', { v: (n / MB).toFixed(1) });
}
export function progressText({ received = 0, total = 0 } = {}) {
  const pct = total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : 0;
  return t('İndiriliyor: %{pct} ({got} / {total})', { pct, got: sizeText(received), total: sizeText(total) });
}

/** Sürüm notları: metin ya da {tr, en, …} → etkin dilde metin */
export function notesFor(notes, lang = 'tr') {
  if (typeof notes === 'string') return notes;
  if (!notes || typeof notes !== 'object') return '';
  const base = String(lang || 'tr').split('-')[0];
  return notes[lang] || notes[base] || notes.en || notes.tr || Object.values(notes)[0] || '';
}
