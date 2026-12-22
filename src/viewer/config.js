// Ü6.6 ücretsiz web görüntüleyici: dağıtım ayarları. Değerler derleme anında ortam değişkenlerinden okunur
// (Vite: VITE_ önekli değişkenler import.meta.env'e gelir); verilmezse aşağıdaki YER TUTUCULAR kullanılır.
// Gizli bilgi yoktur: alan adı ve satın alma bağlantısı herkese açık değerlerdir.
//
//   VITE_VIEWER_DOMAIN   görüntüleyicinin özel alan adı (ör. goruntuleyici.ornek.com.tr) — kanonik bağlantı ve
//                        gizlilik bildirimi için
//   VITE_VIEWER_PRO_URL  "VoltCAD Pro satın al" bağlantısı (https:// zorunlu)
//   VITE_VIEWER_CONTACT  gizlilik / KVKK başvuru adresi (e-posta ya da https:// sayfa)

const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};

/** Yer tutucu alan adı (.invalid: gerçek bir adrese asla çözümlenmez; dağıtımda değiştirilmeli). */
export const DOMAIN_PLACEHOLDER = 'goruntuleyici.voltcad.invalid';
export const PRO_URL_PLACEHOLDER = 'https://voltcad.invalid/pro';
export const CONTACT_PLACEHOLDER = 'kvkk@voltcad.invalid';

/** https:// bağlantısı mı (satın alma bağlantısı başka şemaya — javascript:, http: — izin vermez). */
export function safeHttpsUrl(v, fallback) {
  const s = String(v ?? '').trim();
  try { const u = new URL(s); if (u.protocol === 'https:') return u.href; } catch { /* yok say */ }
  return fallback;
}
/** Alan adı biçimi (yalnız harf, rakam, tire, nokta). */
export function safeDomain(v, fallback) {
  const s = String(v ?? '').trim().toLowerCase();
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(s) ? s : fallback;
}
function safeContact(v, fallback) {
  const s = String(v ?? '').trim();
  if (/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(s)) return s;
  return safeHttpsUrl(s, fallback);
}

export const VIEWER_CONFIG = Object.freeze({
  domain: safeDomain(env.VITE_VIEWER_DOMAIN, DOMAIN_PLACEHOLDER),
  proUrl: safeHttpsUrl(env.VITE_VIEWER_PRO_URL, PRO_URL_PLACEHOLDER),
  contact: safeContact(env.VITE_VIEWER_CONTACT, CONTACT_PLACEHOLDER),
});

/** Yer tutucular hâlâ kullanılıyor mu (derleme uyarısı için). */
export function placeholdersInUse(cfg = VIEWER_CONFIG) {
  const out = [];
  if (cfg.domain === DOMAIN_PLACEHOLDER) out.push('VITE_VIEWER_DOMAIN');
  if (cfg.proUrl === PRO_URL_PLACEHOLDER) out.push('VITE_VIEWER_PRO_URL');
  if (cfg.contact === CONTACT_PLACEHOLDER) out.push('VITE_VIEWER_CONTACT');
  return out;
}
