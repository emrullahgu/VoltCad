// Yetki belirteci güven çapası ve hesap sunucusu yapılandırması — saf mantık (DOM ve ağ yok).
//
// DURUM: Üretim anahtar töreni ve alan adı kararı YOK (plan §8.3). PINNED_ENTITLEMENT_KEYS bu yüzden BOŞTUR; uydurma ya da
// deneme anahtarı buraya KONMAZ. Resmî derleme yapılandırması derleme ortamından gelir (Vite):
//   VITE_VOLTCAD_ACCOUNT_URL   hesap sunucusu kökeni (https://…; sonunda / yok)
//   VITE_VOLTCAD_ENT_KEYS      JSON [{kid, x}] (server/tools/genkey.mjs çıktısındaki client_pinned_key)
//   VITE_VOLTCAD_LICENSE_MODE  'strict' | 'honor' | 'off' (varsayılan: sunucu yapılandırılmışsa 'strict', değilse 'off')
// Geliştirici yapılandırması (yalnız LOOPBACK sunucu): localStorage 'voltcad.license.dev' = {"issuer":"http://127.0.0.1:8787",
// "keys":[{kid,x}]}. Uzak bir adres bu yolla AYARLANAMAZ (bir sayfa / eklenti kullanıcıyı sahte sunucuya yönlendiremesin).
//
// Kip (enforcement):
//   off     topluluk / kendi derlemesi (hesap sunucusu yok): bütün özellikler açık, rozet yok. GPL-3 kaynaktan derleyen
//           herkesin aldığı davranış budur.
//   honor   resmî derleme, yumuşak: Pro özelliğinde bilgi + "Yine de devam et"
//   strict  resmî derleme: yetkisiz Pro özelliği açılmaz, yükseltme / deneme önerilir (plan §9 karar 2 "arayüz koruma")

export const PINNED_ENTITLEMENT_KEYS = Object.freeze([]);
export const MODES = Object.freeze(['off', 'honor', 'strict']);

function viteEnv() {
  try { return (import.meta && import.meta.env) || {}; } catch { return {}; }
}

export function isLoopbackOrigin(o) {
  try { const u = new URL(String(o)); return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === 'localhost') && !u.username && !u.password; } catch { return false; }
}
/** Hesap sunucusu kökeni: https ya da loopback http; yol / sorgu kabul edilmez */
export function normIssuer(s) {
  let u;
  try { u = new URL(String(s)); } catch { return null; }
  if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return null;
  if (u.protocol === 'https:' || isLoopbackOrigin(u.origin)) return u.origin;
  return null;
}
function parseKeys(v) {
  if (Array.isArray(v)) return v;
  try { const j = JSON.parse(String(v || '[]')); return Array.isArray(j) ? j : []; } catch { return []; }
}

/**
 * Etkin yapılandırma. env: Vite ortamı (test için verilebilir); dev: localStorage geliştirici kaydı (nesne) ya da null.
 * Dönüş: {issuer, keys, mode, source: 'build'|'dev'|'none'}
 */
export function resolveConfig({ env = viteEnv(), dev = null, pinned = PINNED_ENTITLEMENT_KEYS } = {}) {
  const buildIssuer = normIssuer(env.VITE_VOLTCAD_ACCOUNT_URL || '');
  const buildKeys = [...pinned, ...parseKeys(env.VITE_VOLTCAD_ENT_KEYS)];
  if (buildIssuer) {
    const mode = MODES.includes(env.VITE_VOLTCAD_LICENSE_MODE) ? env.VITE_VOLTCAD_LICENSE_MODE : 'strict';
    return { issuer: buildIssuer, keys: buildKeys, mode, source: 'build' };
  }
  if (dev && typeof dev === 'object' && isLoopbackOrigin(dev.issuer) && normIssuer(dev.issuer)) {
    const mode = MODES.includes(dev.mode) ? dev.mode : 'honor';
    return { issuer: normIssuer(dev.issuer), keys: parseKeys(dev.keys), mode, source: 'dev' };
  }
  return { issuer: null, keys: buildKeys, mode: 'off', source: 'none' };
}
