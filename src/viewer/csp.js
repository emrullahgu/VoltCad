// Ü6.6 ücretsiz web görüntüleyici: içerik güvenliği politikası (CSP) ve barındırma güvenlik başlıkları (saf mantık).
// Tek kaynak: viewer.html'e derlemede <meta> olarak eklenir (vite.config.viewer.js) ve barındırma örnekleri
// (docs/hosting/viewer/Caddyfile, docs/hosting/viewer/nginx.conf) aynı dizeyi taşır; test sapmayı yakalar
// (tests/web-viewer.test.js). Ayrıntı: docs/features/web-goruntuleyici.md §Barındırma.
//
// İlke: görüntüleyici dosyaları yalnız tarayıcıda işler; hiçbir dış sunucuya bağlanmaz (analitik, yazı tipi CDN'i,
// yapay zekâ sağlayıcısı, eklenti deposu YOK). connect-src yalnız 'self' (yerel dil katalogları, WASM, işçiler)
// ve blob:/data: (tarayıcı içi dosya verisi). Tam düzenleyicinin index.html politikasından farkı: yapay zekâ
// sağlayıcıları, eklenti depoları, yerel ağ (127.0.0.1 / ws:) ve GitHub adresleri çıkarıldı.

/** Görüntüleyici CSP yönergeleri (sıra korunur). */
export const VIEWER_CSP = Object.freeze({
  'default-src': ["'self'"],
  // 'wasm-unsafe-eval': DWG okuyucu (libredwg) WebAssembly derlemesi; eval / inline betik YOK
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  'worker-src': ["'self'", 'blob:'],
  // arayüz satır içi stil kullanır (diyaloglar, dinamik konum); betik değil
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'", 'data:', 'blob:'],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
  // yalnız HTTP başlığında geçerli (meta etiketinde tarayıcı yok sayar): tıklama hırsızlığına (clickjacking) karşı
  'frame-ancestors': ["'none'"],
  'upgrade-insecure-requests': [],
});

/** <meta http-equiv> içinde geçersiz olan yönergeler (CSP3: frame-ancestors, report-uri, sandbox). */
const HEADER_ONLY = new Set(['frame-ancestors', 'report-uri', 'report-to', 'sandbox']);

/**
 * CSP dizesi.
 * @param {{meta?: boolean}} [o] meta: true → yalnız <meta> etiketinde geçerli yönergeler
 */
export function cspString({ meta = false } = {}) {
  return Object.entries(VIEWER_CSP)
    .filter(([k]) => !(meta && HEADER_ONLY.has(k)))
    .map(([k, v]) => (v.length ? `${k} ${v.join(' ')}` : k))
    .join('; ');
}

/** HSTS: 2 yıl, alt alan adları; preload listesine başvuru alan adı sahibinin kararıdır (belgeye bakın). */
export const HSTS_VALUE = 'max-age=63072000; includeSubDomains';

/**
 * Barındırma sunucusunun her yanıta eklemesi gereken başlıklar. Analitik / izleme başlığı yoktur.
 * @returns {Array<[string, string]>}
 */
export function securityHeaders({ hsts = true } = {}) {
  const h = [
    ['Content-Security-Policy', cspString()],
    ['X-Content-Type-Options', 'nosniff'],
    ['Referrer-Policy', 'no-referrer'],
    ['X-Frame-Options', 'DENY'],
    ['Cross-Origin-Opener-Policy', 'same-origin'],
    ['Cross-Origin-Resource-Policy', 'same-origin'],
    ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), interest-cohort=(), browsing-topics=()'],
  ];
  if (hsts) h.unshift(['Strict-Transport-Security', HSTS_VALUE]);
  return h;
}

/** viewer.html'deki yer tutucu meta etiketini derlemede gerçek CSP ile değiştirir. */
export const CSP_PLACEHOLDER = '%VIEWER_CSP%';
export function injectCsp(html) {
  const s = String(html ?? '');
  if (!s.includes(CSP_PLACEHOLDER)) throw new Error('web görüntüleyici: viewer.html CSP yer tutucusu (' + CSP_PLACEHOLDER + ') yok');
  return s.split(CSP_PLACEHOLDER).join(cspString({ meta: true }));
}
