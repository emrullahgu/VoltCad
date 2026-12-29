// VoltCAD çok dilli arayüz (i18n) çekirdeği — saf modül, DOM gerektirmez (node:test ile sınanır).
//
// gettext biçimi: ileti kimliği TÜRKÇE KAYNAK METNİN KENDİSİDİR. Çağrı yerleri okunur kalır, çevirisi olmayan
// her dizgi Türkçe görünür (güvenli geri dönüş). Ayrıntılar: docs/features/i18n.md
//
//   t('Dosya aç')                                  → arayüz dilinde
//   t('{n} nesne seçildi', { n: 5 })               → {ad} yer tutucuları doldurulur
//   tn('{n} nesne', '{n} nesne', n)                → çoğul (Intl.PluralRules); Türkçede sayıyla tekil kullanılır
//   tc('menü', 'Aç')                               → bağlamlı kısa sözcük (msgctxt; anahtar "bağlam\u0004metin")
//   tOut('METRAJ / KEŞİF ÖZETİ')                  → ÇİZİME / PDF'e / CSV'ye yazılan metin: belgenin "çıktı dili"
//
// Katalog: src/locales/<dil>/<grup>.json  { "Türkçe kaynak": "çeviri", ... }  (Türkçe katalog gerekmez)
// Çoğul girdi: { "{n} nesne": { "one": "{n} object", "other": "{n} objects" } }
//
// Dil değişikliği: desteklenen yol "yeniden yüklemede uygulanır" (setLang kalıcı kaydeder; DIL komutu yeniden
// yükleme önerir). setLang ayrıca window'a 'voltcad:lang' olayı yayar ve onLangChange dinleyicilerini çağırır;
// canlı yeniden çizim isteyen paneller bunu dinleyebilir, ama bu zorunlu değildir.

export const STORAGE_KEY = 'voltcad.lang';
export const SOURCE_LANG = 'tr';
const CTX = '\u0004';

/**
 * Bilinen diller (katalogu yüklenebilenler availableLanguages() ile listelenir). Yeni dil: buraya ekleyin + src/locales/<kod>/
 *  autoDetect: kayıtlı tercih yokken navigator.language ile KENDİLİĞİNDEN seçilebilir mi. Çevirisi tamamlanmamış dil
 *              false kalmalı: aksi halde İngilizce Windows'taki Türk kullanıcı istemeden yarı çevrilmiş arayüz görür.
 *  complete:   arayüz metinlerinin (neredeyse) tamamı çevrildi mi. false iken <html lang> kaynak dilde (tr) kalır,
 *              çünkü görünen metnin çoğu Türkçe geri dönüştür (CSS text-transform:uppercase 'i' → 'İ' için lang'e bakar).
 *  Çevirisi tamamlanan diller (2026-12) ikisi de true. Çeviriler yapay zekâ ile yapıldı; anadili konuşan gözden geçirmeli.
 */
export const LANGS = [
  { code: 'tr', name: 'Türkçe', english: 'Turkish', dir: 'ltr', numLocale: 'tr-TR', autoDetect: true, complete: true },
  { code: 'en', name: 'English', english: 'English', dir: 'ltr', numLocale: 'en-US', autoDetect: true, complete: true },
  { code: 'de', name: 'Deutsch', english: 'German', dir: 'ltr', numLocale: 'de-DE', autoDetect: true, complete: true },
  { code: 'fr', name: 'Français', english: 'French', dir: 'ltr', numLocale: 'fr-FR', autoDetect: true, complete: true },
  { code: 'es', name: 'Español', english: 'Spanish', dir: 'ltr', numLocale: 'es-ES', autoDetect: true, complete: true },
  { code: 'it', name: 'Italiano', english: 'Italian', dir: 'ltr', numLocale: 'it-IT', autoDetect: true, complete: true },
  { code: 'pt-BR', name: 'Português (Brasil)', english: 'Portuguese (Brazil)', dir: 'ltr', numLocale: 'pt-BR', autoDetect: true, complete: true },
  { code: 'pl', name: 'Polski', english: 'Polish', dir: 'ltr', numLocale: 'pl-PL', autoDetect: true, complete: true },
  { code: 'ru', name: 'Русский', english: 'Russian', dir: 'ltr', numLocale: 'ru-RU', autoDetect: true, complete: true },
  { code: 'ar', name: 'العربية', english: 'Arabic', dir: 'rtl', numLocale: 'ar-u-nu-latn', autoDetect: true, complete: true },
  { code: 'zh-CN', name: '简体中文', english: 'Chinese (Simplified)', dir: 'ltr', numLocale: 'zh-CN', autoDetect: true, complete: true },
  { code: 'ja', name: '日本語', english: 'Japanese', dir: 'ltr', numLocale: 'ja-JP', autoDetect: true, complete: true },
  { code: 'ko', name: '한국어', english: 'Korean', dir: 'ltr', numLocale: 'ko-KR', autoDetect: true, complete: true },
  { code: 'az', name: 'Azərbaycanca', english: 'Azerbaijani', dir: 'ltr', numLocale: 'az-Latn-AZ', autoDetect: false, complete: false },
];

const LANGS_INITIAL = LANGS.map((l) => ({ ...l }));
let lang = SOURCE_LANG;
let outLangResolver = null;   // () => 'tr' | 'en' | ...  (ext/language.js: etkin belgenin çıktı dili)
let outLangFixed = null;      // setOutLang ile sabitlenen (sınama / belge yokken)
const catalogs = Object.create(null);     // dil → { kaynak: çeviri }
const loaders = Object.create(null);      // dil → [() => Promise<object>]
const loaded = Object.create(null);       // dil → Promise (bir kez yüklenir)
const listeners = new Set();

// ------------------------------------------------------------------ katalog yönetimi

/** Dil meta verisini kaydet/güncelle (ör. ileride { code:'ar', name:'العربية', dir:'rtl' }) */
export function registerLanguage(meta) {
  if (!meta?.code) return;
  const i = LANGS.findIndex((l) => l.code === meta.code);
  const m = { dir: 'ltr', numLocale: meta.code, autoDetect: false, complete: false, english: meta.name, ...meta };
  if (i >= 0) LANGS[i] = { ...LANGS[i], ...meta }; else LANGS.push(m);
}

export function langInfo(code = lang) {
  return LANGS.find((l) => l.code === code) || { code, name: code, english: code, dir: 'ltr', numLocale: code, autoDetect: false, complete: false };
}

/** Kataloğu birleştir (aynı anahtar: sonraki kazanır). Boş dizgi "çevrilmedi" sayılır. */
export function addCatalog(code, obj) {
  if (!code || !obj || typeof obj !== 'object') return;
  const c = catalogs[code] || (catalogs[code] = Object.create(null));
  catalogRev++;
  for (const [k, v] of Object.entries(obj)) if (!k.startsWith('//')) c[k] = v;
}

/** Tembel katalog yükleyicisi (src/locales/index.js import.meta.glob ile kaydeder) */
export function registerCatalogLoader(code, fn) {
  if (!code || typeof fn !== 'function') return;
  (loaders[code] || (loaders[code] = [])).push(fn);
  delete loaded[code];
}

/** Dilin tüm kataloglarını yükle (bir kez). Türkçe için hiçbir şey yapmaz. */
export function ensureLanguage(code) {
  if (!code || code === SOURCE_LANG) return Promise.resolve();
  if (loaded[code]) return loaded[code];
  const fns = loaders[code] || [];
  // Kataloglar birlikte iner ama KAYIT SIRASIYLA eklenir: aynı anahtar iki grupta farklı çevrilmişse sonuç iniş hızına bağlı olmasın
  loaded[code] = Promise.all(fns.map((f) => Promise.resolve().then(f).catch((err) => {
    try { console.warn('i18n: katalog yüklenemedi', code, err); } catch { /* yok say */ }
    return null;
  }))).then((mods) => { for (const m of mods) if (m) addCatalog(code, m.default ?? m); });
  return loaded[code];
}

export function hasLanguage(code) { return code === SOURCE_LANG || !!loaders[code] || !!catalogs[code]; }

/** Seçilebilir diller (Türkçe + katalogu olanlar), yerel adlarıyla */
export function availableLanguages() {
  const set = new Set([SOURCE_LANG, ...Object.keys(loaders), ...Object.keys(catalogs)]);
  const known = LANGS.filter((l) => set.has(l.code));
  for (const c of set) if (!known.some((l) => l.code === c)) known.push(langInfo(c));
  return known.map((l) => ({ code: l.code, name: l.name, english: l.english, dir: l.dir }));
}

// ------------------------------------------------------------------ dil seçimi

export function getLang() { return lang; }
export function dir(code = lang) { return langInfo(code).dir === 'rtl' ? 'rtl' : 'ltr'; }
export function isRtl(code = lang) { return dir(code) === 'rtl'; }
/**
 * <html lang> için dil: kaynak dil ya da 'complete' işaretli dil ise kendisi, değilse kaynak dil (tr). Yarı çevrilmiş
 * arayüzde metnin çoğu Türkçe geri dönüş olduğundan sayfa tr kalır; applyDom çevrilen yaprak öğelere kendi lang'ini koyar.
 * (dir() ayrıca uygulanır: RTL dil seçilince sayfa yönü her durumda değişir.)
 */
export function htmlLang(code = lang) { return code === SOURCE_LANG || langInfo(code).complete ? code : SOURCE_LANG; }

function defaultStorage() { try { return globalThis.localStorage || null; } catch { return null; } }

export function storedLang(storage = defaultStorage()) {
  try { const v = storage?.getItem(STORAGE_KEY); return v || null; } catch { return null; }
}

/** navigator.language → dil kodu: 'tr*' → tr; autoDetect'li birebir/temel kod; yoksa en (autoDetect'liyse); yoksa tr */
export function detectLang(navLang, available = availableLanguages().map((l) => l.code)) {
  const s = String(navLang || '').toLowerCase().replace('_', '-');
  if (!s || s.startsWith('tr')) return SOURCE_LANG;
  const base = s.split('-')[0];
  // kodlar büyük/küçük harf duyarsız eşlenir (pt-br → pt-BR); yalnız temel kod verilirse aynı tabanlı ilk dil (pt → pt-BR, zh → zh-CN)
  const auto = (c) => available.includes(c) && langInfo(c).autoDetect !== false;
  const exact = available.find((c) => c.toLowerCase() === s && auto(c));
  if (exact) return exact;
  const byBase = available.find((c) => c.toLowerCase() === base && auto(c)) || available.find((c) => c.toLowerCase().split('-')[0] === base && auto(c));
  if (byBase) return byBase;
  if (auto('en')) return 'en';
  return SOURCE_LANG;
}

/**
 * Başlangıç: dili belirle (açık > kayıtlı > navigator.language) ve kataloğunu yükle.
 * Kayıtlı tercih yoksa (ilk çalıştırma; Electron'da navigator.language = uygulama yereli) tespit edilen dil KAYDEDİLMEZ,
 * böylece sistem dili değişirse izlenir.
 */
export async function initI18n({ lang: forced, storage = defaultStorage(), navigatorLanguage } = {}) {
  let code = forced || storedLang(storage);
  if (!code || !hasLanguage(code)) {
    const nav = navigatorLanguage ?? (typeof navigator !== 'undefined' ? (navigator.languages?.[0] || navigator.language) : '');
    code = detectLang(nav);
  }
  lang = hasLanguage(code) ? code : SOURCE_LANG;
  await ensureLanguage(lang);
  return lang;
}

/**
 * Arayüz dilini değiştir ve kalıcı kaydet. Çalışan arayüz kendiliğinden yenilenmez (yeniden yükleme önerilir);
 * 'voltcad:lang' olayı ve onLangChange dinleyicileri yine de bildirilir. Dönüş: dil değişti mi.
 */
export function setLang(code, { storage = defaultStorage(), persist = true } = {}) {
  if (!code) return false;
  if (persist) { try { storage?.setItem(STORAGE_KEY, code); } catch { /* yok say */ } }
  if (code === lang) return false;
  const prev = lang;
  lang = code;
  ensureLanguage(code).then(() => {
    for (const fn of listeners) { try { fn(code, prev); } catch (err) { try { console.warn(err); } catch { /* yok say */ } } }
    try {
      if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') globalThis.dispatchEvent(new globalThis.CustomEvent('voltcad:lang', { detail: { lang: code, prev } }));
    } catch { /* yok say */ }
  });
  return true;
}

/** Dil değişikliği dinleyicisi; dönüş: kaldırıcı */
export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ------------------------------------------------------------------ çeviri

/** {ad} yer tutucularını doldur; params'ta olmayanlar olduğu gibi kalır. */
export function interpolate(s, params) {
  if (!params || typeof s !== 'string' || s.indexOf('{') < 0) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) && params[k] != null ? String(params[k]) : m));
}

function lookup(code, key) {
  if (code === SOURCE_LANG) return undefined;
  const v = catalogs[code]?.[key];
  if (v == null || v === '') return undefined;
  return v;
}

function translateIn(code, msg, params) {
  const v = lookup(code, msg);
  const s = v === undefined ? msg : typeof v === 'string' ? v : (v.other ?? v.one ?? msg);
  return interpolate(String(s), params);
}

const pluralRules = new Map();
export function pluralCategory(n, code = lang) {
  let pr = pluralRules.get(code);
  if (!pr) { try { pr = new Intl.PluralRules(code); } catch { pr = new Intl.PluralRules('en'); } pluralRules.set(code, pr); }
  return pr.select(Number(n));
}

function pluralIn(code, singular, plural, n, params) {
  if (typeof plural === 'number') { params = n; n = plural; plural = undefined; }
  const p = { n, ...(params || {}) };
  const v = lookup(code, singular);
  if (v !== undefined) {
    if (typeof v === 'string') return interpolate(v, p);
    const cat = pluralCategory(n, code);
    return interpolate(String(v[cat] ?? v.other ?? v.one ?? singular), p);
  }
  // Türkçe kaynak: sayıyla tekil kullanılır ("5 nesne"); plural verilmişse 1 dışındaki sayılarda o seçilir
  const src = Number(n) === 1 || plural == null ? singular : plural;
  return interpolate(src, p);
}

/** Dilin yüklü kataloğu (anahtar: Türkçe kaynak); yalnız okunur — src/i18nout.js */
export function catalogOf(code) { return catalogs[code] || null; }
let catalogRev = 0;
/** Katalog eklendikçe artar (türetilmiş dizinlerin tazeliği) */
export function catalogRevision() { return catalogRev; }
/** Arayüz metni */
/** Ortama göre değişen metinler (masaüstü): Map(kaynak metin → yerine geçen kaynak metin). Yalnız arayüz metni t(); null kaldırır */
let variants = null;
export function setTextVariants(map) { variants = map || null; }
export function t(msg, params) { const s = translateIn(lang, variants?.get(msg) ?? msg, params); if (trace && (params || s !== msg)) trace.set(s, [msg, params || {}]); return s; }
/**
 * İşçide (katalog yok) t() ile üretilmiş, değerleri yerine konmuş ileti ana iş parçacığında çevrilebilsin: fn çalışırken t() çağrıları
 * izlenir; pack(metin) → {msg, params} (params'taki iletiler de), izlenmemiş metin → {msg: metin}. Ana tarafta unpackMessage çevirir.
 */
let trace = null;
export function withMessageTrace(fn) {
  const own = trace = new Map();
  const pack = (v, depth = 0) => { const k = own.get(v); return !k || depth > 4 ? { msg: v } : { msg: k[0], params: Object.fromEntries(Object.entries(k[1]).map(([n, x]) => [n, own.has(x) ? pack(x, depth + 1) : x])) }; };
  try { return fn(pack); } finally { trace = null; }
}
export function unpackMessage(m) {
  if (!m || typeof m !== 'object') return t(String(m ?? ''));
  return t(m.msg, m.params && Object.fromEntries(Object.entries(m.params).map(([n, x]) => [n, x && typeof x === 'object' ? unpackMessage(x) : x])));
}
/**
 * "Burada çevirme, yalnız işaretle" (gettext N_). Web worker'lar ve ana iş parçacığında çevrilecek veri tabloları için:
 * worker kendi i18n örneğine sahiptir, katalog orada YÜKLENMEZ, t() orada hep Türkçe döner. Worker iletisi
 * N_('Dosya okunamadı …') ile işaretlenir (çıkarıcı anahtarı toplar), ana iş parçacığı gösterirken t(ileti) çağırır.
 */
export function N_(msg) { return msg; }
/** Bağlamlı (msgctxt) arayüz metni: anahtar "bağlam\u0004metin"; çeviri yoksa metnin kendisi */
export function tc(context, msg, params) {
  const v = lookup(lang, context + CTX + msg);
  return interpolate(v === undefined ? msg : typeof v === 'string' ? v : (v.other ?? msg), params);
}
/** Çoğul: tn(tekil, çoğul, n, params) ya da tn(metin, n, params); {n} her zaman doldurulur */
export function tn(singular, plural, n, params) { return pluralIn(lang, singular, plural, n, params); }

// ------------------------------------------------------------------ çıktı dili (çizim / rapor / dışa aktarım)

export function setOutLangResolver(fn) { outLangResolver = typeof fn === 'function' ? fn : null; }
export function setOutLang(code) { outLangFixed = code || null; if (code) ensureLanguage(code); }
/** fn'i (eşzamanlı) verilen çıktı diliyle çalıştırır: belge için üretilen grafik pencerede arayüz dilinde gösterilirken */
export function withOutLang(code, fn) {
  const prev = outLangFixed;
  outLangFixed = code;
  try { return fn(); } finally { outLangFixed = prev; }
}
/** Belgeye yazılan metinlerin dili: sabitlenmiş > belge ayarı > 'tr' (eski çizimler Türkçe kalır) */
export function getOutLang() {
  if (outLangFixed) return outLangFixed;
  try { const v = outLangResolver?.(); if (v) return v; } catch { /* yok say */ }
  return SOURCE_LANG;
}
/** Çizime / PDF'e / CSV'ye yazılan metin (arayüz dili değişince DEĞİŞMEZ; belgenin çıktı dili) */
export function tOut(msg, params) { return translateIn(getOutLang(), msg, params); }
export function tnOut(singular, plural, n, params) { return pluralIn(getOutLang(), singular, plural, n, params); }
export function tcOut(context, msg, params) {
  const v = lookup(getOutLang(), context + CTX + msg);
  return interpolate(v === undefined ? msg : typeof v === 'string' ? v : (v.other ?? msg), params);
}

// ------------------------------------------------------------------ sayı biçimi

/** Dilin sayı yereli (toLocaleString için). Göç: toLocaleString('tr-TR', …) → toLocaleString(numLocale(), …) */
export function numLocale(code = lang) { return langInfo(code).numLocale || code; }
export function decimalSep(code = lang) {
  try { return (1.5).toLocaleString(numLocale(code)).replace(/\d/g, '').charAt(0) || '.'; } catch { return '.'; }
}

const numFormats = new Map();
/**
 * (+v).toLocaleString(yerel, { maximumFractionDigits: digits, useGrouping: group }) ile aynı yazı; biçimleyici bir kez kurulur.
 * toLocaleString seçenekle her çağrıda yeni biçimleyici kurar (~40 µs): 3000 devrelik projede BOYUTLANDIR bu yüzden 30 sn uzuyordu.
 * group verilmezse yerelin kuralı geçer (es / pl: 1234, 12.345); true her zaman gruplar.
 */
export function localeNum(v, locale, digits, group) {
  const k = `${locale}|${digits}|${group}`;
  let f = numFormats.get(k);
  if (!f) numFormats.set(k, f = new Intl.NumberFormat(locale, { maximumFractionDigits: digits, useGrouping: group }));
  return f.format(Math.abs(v) < 0.5 / 10 ** digits ? 0 : +v); // "-0" yazılmaz
}

/**
 * editor.js fmt() kuralları (en çok `digits` ondalık; harita koordinatı ve alan okunsun diye ancak ≥1e15 üstel), dil seçilebilir.
 * Varsayılan GRUPLAMASIZ: fmtNum(1234.5) → tr "1234,5", en "1234.5" — parseNum ile her dilde gidiş-dönüş güvenli,
 * düzenlenebilir alanlara bu yazılır. { group: true } yalnız GÖRÜNTÜ içindir (rapor, etiket, durum çubuğu):
 * tr "1.234,5", en "1,234.5" (= fmt). tr'de gruplu "1.234" geri okununca 1.234 olur (bkz. parseNum) — girdiye yazmayın.
 */
export function fmtNum(v, digits = 3, { lang: code = lang, group = false } = {}) {
  if (v == null || v === '') return ''; // boş alan 0 değildir
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  if (Math.abs(n) >= 1e15) return n.toExponential(4);
  return localeNum(+n.toFixed(digits), numLocale(code), digits, group);
}
/**
 * Cümle içinde geçen ad: yalnız ilk harf küçülür ("Etanj priz (IP44)" → "etanj priz (IP44)"); kısaltma (LED, AG) ve
 * Almanca ad olduğu gibi kalır. Çevrilmiş metnin tümüne toLowerCase uygulamayın.
 */
export function lowerFirst(s, code = lang) {
  const x = String(s ?? '');
  return /^de/.test(code) || !/^\p{Lu}\p{Ll}/u.test(x) ? x : x.charAt(0).toLocaleLowerCase(numLocale(code)) + x.slice(1);
}
/** Çıktı dilinde sayı (rapor/çizim metni) */
export function fmtNumOut(v, digits = 3, { group = false } = {}) {
  return fmtNum(v, digits, { group, lang: getOutLang() });
}

/** İleti parametresi sayı, iletinin dilinin ondalık ayırıcısıyla: T iletinin çevirmeni (t ya da tOut); d verilirse sabit basamak ("11,00"). Metin aynen döner */
export function numIn(T, v, d) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return v;
  return (d == null ? String(v) : v.toFixed(d)).replace('.', decimalSep(T === tOut ? getOutLang() : lang));
}

/** Dilin binlik ayırıcısı (tr '.', en ',') */
export function groupSep(code = lang) {
  try { return (1234567).toLocaleString(numLocale(code), { useGrouping: true }).replace(/\d/g, '').charAt(0) || ','; } catch { return ','; }
}

/** Boşlukla ayrılmış rakamlar üçlü binlik grup değil mi ("1 2", "1 2,5")? Boşluk atılınca başka bir sayı okunurdu */
export const brokenDigits = (s) => /[\d.,]\s+[\d.,]/.test(s) && !/^\s*[-+\u2212]?\s*\d{1,3}(?:\s\d{3})+(?:[.,]\d*)?(?:e[-+]?\d+)?\s*$/i.test(s);

/**
 * Kullanıcı girdisinden sayı: ',' ve '.' ikisi de ondalık ayırıcı olabilir (Türk kullanıcı "1,5" yazar).
 *  - ikisi birden varsa SONUNCUSU ondalık, diğeri binlik ("1.234,5" ve "1,234.5" → 1234.5)
 *  - aynı ayırıcı birden çok kez → binlik ("1.234.567" → 1234567); gruplar 3 haneli olmalı, değilse NaN
 *  - tek ayırıcı bir kez → ondalık ("1,5" = "1.5" = 1.5; "1,234" tr'de 1.234). TEK İSTİSNA: ondalığı '.' olan dilde
 *    (en) ',' + tam 3 hane ve 0 ile başlamayan 1–3 haneli tam kısım binliktir ("1,234" → 1234, "12,500" → 12500;
 *    "0,125" ve "1,5" yine ondalık). tr'de "1.234" ondalık kalır: CAD kullanıcısı noktayı ondalık için de yazar.
 *  - boşluk / NBSP / ' / _ binlik olarak atılır; boşluk yalnız üçlü gruplarda ("1 234,5"), "1 2" 12 değildir → NaN; üstel gösterim (1.5e3) desteklenir. Geçersiz → NaN
 *  opts.lang: kuralın dili (varsayılan arayüz dili). fmtNum(x) (gruplamasız) çıktısı her dilde birebir geri okunur.
 */
export function parseNum(str, { lang: code = lang } = {}) {
  if (typeof str === 'number') return str;
  if (str == null) return NaN;
  str = String(str).replace(/\p{Cf}/gu, ''); // yön imleri: Arapça gösterim eksi sayının önüne koyar
  if (brokenDigits(str)) return NaN;
  let s = String(str).trim().replace(/[\s  '_]/g, '').replace(/^−/, '-');
  if (!s) return NaN;
  const lastC = s.lastIndexOf(','), lastD = s.lastIndexOf('.');
  const groupsOk = (intPart, sep) => {
    const parts = intPart.replace(/^[+-]/, '').split(sep);
    return parts[0].length >= 1 && parts[0].length <= 3 && parts.slice(1).every((p) => /^\d{3}$/.test(p));
  };
  if (lastC >= 0 && lastD >= 0) {
    const decSep = lastC > lastD ? ',' : '.', grpSep = decSep === ',' ? '.' : ',';
    const i = s.lastIndexOf(decSep);
    const intPart = s.slice(0, i), frac = s.slice(i + 1);
    if (intPart.includes(decSep) || !groupsOk(intPart, grpSep)) return NaN;
    s = intPart.split(grpSep).join('') + '.' + frac;
  } else if (lastC >= 0 || lastD >= 0) {
    const sep = lastC >= 0 ? ',' : '.';
    const count = s.split(sep).length - 1;
    if (count > 1) {
      if (!groupsOk(s.replace(/e[+-]?\d+$/i, ''), sep)) return NaN;
      s = s.split(sep).join('');
    } else if (sep === ',' && decimalSep(code) === '.' && groupSep(code) === ',' && /^[+-]?[1-9]\d{0,2},\d{3}$/.test(s)) {
      s = s.replace(',', '');
    } else s = s.replace(sep, '.');
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return NaN;
  return Number(s);
}

// ------------------------------------------------------------------ statik HTML

const DOM_ATTRS = [['data-i18n-title', 'title'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-aria-label', 'aria-label']];
const DOM_SEL = '[data-i18n],[data-i18n-title],[data-i18n-placeholder],[data-i18n-aria-label]';

/**
 * data-i18n="Türkçe metin" (boşsa öğenin kendi metni) → textContent; data-i18n-title / -placeholder / -aria-label →
 * ilgili öznitelik. Yalnız YAPRAK öğelerde kullanın (textContent alt öğeleri siler). Tekrar çağrılabilir (kaynak
 * data-i18n'de saklanır). Dönüş: çevrilen öğe sayısı.
 */
export function applyDom(root, { translate = t, lang: code = lang } = {}) {
  const markLang = htmlLang(code) !== code; // yarı çevrilmiş dil: sayfa lang=tr, çevrilen öğe kendi dilini taşır
  if (!root) return 0;
  const els = [];
  if (typeof root.getAttribute === 'function' && DOM_ATTRS.concat([['data-i18n']]).some(([a]) => root.getAttribute(a) != null)) els.push(root);
  if (typeof root.querySelectorAll === 'function') for (const el of root.querySelectorAll(DOM_SEL)) els.push(el);
  let n = 0;
  for (const el of els) {
    const src = el.getAttribute('data-i18n');
    if (src != null) {
      const key = src || String(el.textContent || '').trim();
      if (key) {
        if (!src && typeof el.setAttribute === 'function') el.setAttribute('data-i18n', key);
        const tr = translate(key);
        el.textContent = tr; n++;
        if (markLang && tr !== key && typeof el.setAttribute === 'function') el.setAttribute('lang', code);
      }
    }
    for (const [da, attr] of DOM_ATTRS) {
      const v = el.getAttribute(da);
      if (v) { el.setAttribute(attr, translate(v)); n++; }
    }
  }
  return n;
}

/** Sınama yardımcısı: durumu sıfırla */
export function _resetI18n() {
  lang = SOURCE_LANG; outLangResolver = null; outLangFixed = null; listeners.clear();
  LANGS.length = 0; LANGS.push(...LANGS_INITIAL.map((l) => ({ ...l })));
  for (const o of [catalogs, loaders, loaded]) for (const k of Object.keys(o)) delete o[k];
}
