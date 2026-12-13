// Electron ana süreç i18n: src/i18n.js ile aynı katalogları (src/locales/<dil>/*.json) okur, aynı t()/tn() arayüzünü sunar.
// Türkçe kaynak metin ileti kimliğidir; katalogda çevirisi olmayan metin Türkçe kalır.
// Katalog yeri: geliştirmede src/locales/<dil>/*.json (önce denenir: eski bir dist/ derlemesi güncel kataloğu gölgelemesin),
// paketlenmiş uygulamada (src/ pakete girmez) dist/locales/<dil>/*.json (tools/vite-locales.mjs derlemede kopyalar). Dil, oluşturucudan IPC 'i18n:set' ile gelir (electron/preload.cjs);
// gelene dek kaynak dil (tr) kullanılır — oluşturucu da kayıtlı tercih yokken Türkçe açılır (en autoDetect:false).
const path = require('node:path');
const fs = require('node:fs');

const SOURCE_LANG = 'tr';
const CTX = '\u0004';
let lang = SOURCE_LANG;
let catalog = null; // lang için birleştirilmiş katalog
const listeners = new Set();
let roots = [path.join(__dirname, '..', 'src', 'locales'), path.join(__dirname, '..', 'dist', 'locales')];

function loadCatalog(code, fsx = fs) {
  if (code === SOURCE_LANG) return null;
  for (const root of roots) {
    const dir = path.join(root, code);
    let names;
    try { names = fsx.readdirSync(dir); } catch { continue; }
    const cat = Object.create(null);
    for (const n of names.filter((x) => x.endsWith('.json') && !x.startsWith('_')).sort()) {
      try {
        const obj = JSON.parse(fsx.readFileSync(path.join(dir, n), 'utf8'));
        for (const [k, v] of Object.entries(obj)) if (!k.startsWith('//') && v != null && v !== '') cat[k] = v;
      } catch { /* bozuk katalog: atla */ }
    }
    return cat;
  }
  return null;
}

/** Etkin dili ayarla (IPC 'i18n:set'). Geçersiz kod yok sayılır. Değiştiyse true. */
function setLang(code, { fsx = fs } = {}) {
  if (typeof code !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(code)) return false;
  if (code === lang && (code === SOURCE_LANG || catalog)) return false;
  lang = code;
  catalog = loadCatalog(code, fsx);
  for (const fn of listeners) { try { fn(lang); } catch { /* yok say */ } }
  return true;
}
const getLang = () => lang;
const onLangChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

function interpolate(s, params) {
  if (!params || typeof s !== 'string' || s.indexOf('{') < 0) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) && params[k] != null ? String(params[k]) : m));
}
function lookup(key) {
  if (lang === SOURCE_LANG || !catalog) return undefined;
  const v = catalog[key];
  return v == null || v === '' ? undefined : v;
}
/** Arayüz metni (diyalog, menü, ileti) */
function t(msg, params) {
  const v = lookup(msg);
  const s = v === undefined ? msg : typeof v === 'string' ? v : (v.other ?? v.one ?? msg);
  return interpolate(String(s), params);
}
/** Bağlamlı metin: anahtar "bağlam\u0004metin" */
function tc(context, msg, params) {
  const v = lookup(context + CTX + msg);
  return interpolate(v === undefined ? msg : typeof v === 'string' ? v : (v.other ?? msg), params);
}
/** Çoğul: tn(tekil, çoğul, n, params) ya da tn(metin, n, params) */
function tn(singular, plural, n, params) {
  if (typeof plural === 'number') { params = n; n = plural; plural = undefined; }
  const p = { n, ...(params || {}) };
  const v = lookup(singular);
  if (v !== undefined) {
    if (typeof v === 'string') return interpolate(v, p);
    let cat = 'other';
    try { cat = new Intl.PluralRules(lang).select(Number(n)); } catch { /* yok */ }
    return interpolate(String(v[cat] ?? v.other ?? v.one ?? singular), p);
  }
  return interpolate(Number(n) === 1 || plural == null ? singular : plural, p);
}

/** Sınama: katalog köklerini değiştir / sıfırla */
function _setRoots(list) { roots = list; }
function _reset() { lang = SOURCE_LANG; catalog = null; listeners.clear(); }

module.exports = { SOURCE_LANG, setLang, getLang, onLangChange, t, tc, tn, interpolate, loadCatalog, _setRoots, _reset };
