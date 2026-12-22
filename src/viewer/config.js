// Ü6.6 ücretsiz web görüntüleyici: dağıtım ayarları. Değerler derleme anında ortam değişkenlerinden okunur
// (Vite: VITE_ önekli değişkenler import.meta.env'e gelir); verilmezse aşağıdaki YER TUTUCULAR kullanılır.
// Gizli bilgi yoktur: hepsi herkese açık değerlerdir.
//
//   VITE_VIEWER_DOMAIN      görüntüleyicinin özel alan adı (ör. goruntuleyici.ornek.com.tr) — kanonik bağlantı ve
//                           gizlilik bildirimi için
//   VITE_VIEWER_PRO_URL     "VoltCAD Pro satın al" bağlantısı (https:// zorunlu)
//   VITE_VIEWER_CONTACT     gizlilik / KVKK başvuru adresi (e-posta ya da https:// sayfa)
//   VITE_VIEWER_CONTROLLER  KVKK veri sorumlusu: ünvan ve açık adres (m. 10)
//   VITE_VIEWER_LOG_DAYS    sunucu erişim günlüğünün saklama süresi (gün; isteğe bağlı, sunucu ayarıyla aynı olmalı)
//   VITE_VIEWER_SOURCE_URL  yayımlanan sürümün kaynak kodu (https://; GPL-3 §6). {version} ve {commit} derlemede doldurulur
//   VITE_VIEWER_VERSION / VITE_VIEWER_COMMIT  vite.config.viewer.js package.json ve git'ten doldurur

/** Yer tutucu alan adı (.invalid: gerçek bir adrese asla çözümlenmez; dağıtımda değiştirilmeli). */
export const DOMAIN_PLACEHOLDER = 'goruntuleyici.voltcad.invalid';
export const PRO_URL_PLACEHOLDER = 'https://voltcad.invalid/pro';
export const CONTACT_PLACEHOLDER = 'kvkk@voltcad.invalid';
export const CONTROLLER_PLACEHOLDER = '[VITE_VIEWER_CONTROLLER]';
export const SOURCE_URL_PLACEHOLDER = 'https://voltcad.invalid/kaynak';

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
/** Veri sorumlusu metni: tek satır, 5–300 karakter, işaretleme (< >) yok. */
function safeController(v, fallback) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length >= 5 && s.length <= 300 && !/[<>\u0000-\u001f]/.test(s) ? s : fallback;
}
const token = (v) => { const s = String(v ?? '').trim(); return /^[\w.+-]{1,64}$/.test(s) ? s : ''; };
/** Kaynak bağlantısı: {version} / {commit} doldurulur; değeri bilinmeyen alan içeren bağlantı geçersizdir. */
export function safeSourceUrl(v, { version = '', commit = '' } = {}, fallback = SOURCE_URL_PLACEHOLDER) {
  let s = String(v ?? '').trim();
  for (const [k, x] of Object.entries({ version, commit })) {
    if (!s.includes(`{${k}}`)) continue;
    if (!x) return fallback;
    s = s.split(`{${k}}`).join(x);
  }
  return /[{}]/.test(s) ? fallback : safeHttpsUrl(s, fallback);
}

/** Ortam değişkenlerinden doğrulanmış ayar (derleme ve çalışma anında aynı işlev). */
export function makeViewerConfig(env = {}) {
  const version = token(env.VITE_VIEWER_VERSION), commit = token(env.VITE_VIEWER_COMMIT);
  const days = Number(env.VITE_VIEWER_LOG_DAYS);
  return Object.freeze({
    domain: safeDomain(env.VITE_VIEWER_DOMAIN, DOMAIN_PLACEHOLDER),
    proUrl: safeHttpsUrl(env.VITE_VIEWER_PRO_URL, PRO_URL_PLACEHOLDER),
    contact: safeContact(env.VITE_VIEWER_CONTACT, CONTACT_PLACEHOLDER),
    controller: safeController(env.VITE_VIEWER_CONTROLLER, CONTROLLER_PLACEHOLDER),
    logDays: Number.isInteger(days) && days > 0 && days <= 3650 ? days : null,
    sourceUrl: safeSourceUrl(env.VITE_VIEWER_SOURCE_URL, { version, commit }),
    version, commit,
  });
}

export const VIEWER_CONFIG = makeViewerConfig((typeof import.meta !== 'undefined' && import.meta.env) || {});

/** Yer tutucular hâlâ kullanılıyor mu (derleme uyarısı / VITE_VIEWER_RELEASE=1 ile derleme hatası için). */
export function placeholdersInUse(cfg = VIEWER_CONFIG) {
  const out = [];
  if (cfg.domain === DOMAIN_PLACEHOLDER) out.push('VITE_VIEWER_DOMAIN');
  if (cfg.proUrl === PRO_URL_PLACEHOLDER) out.push('VITE_VIEWER_PRO_URL');
  if (cfg.contact === CONTACT_PLACEHOLDER) out.push('VITE_VIEWER_CONTACT');
  if (cfg.controller === CONTROLLER_PLACEHOLDER) out.push('VITE_VIEWER_CONTROLLER');
  if (cfg.sourceUrl === SOURCE_URL_PLACEHOLDER) out.push('VITE_VIEWER_SOURCE_URL');
  return out;
}
