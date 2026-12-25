// IEC 81346 başvuru tanımlayıcıları (reference designation, "cihaz kodu"): ayrıştırma, biçimlendirme, doğrulama,
// karşılaştırma ve yapı mirası — saf mantık, DOM yok. Arayüz: src/ext/refdes.js · Belge: docs/features/refdes.md
//
// Model (IEC 81346-1 yön kavramı; madde numaraları belgede):
//   Tek düzeyli tanımlayıcı = önek işareti + kod; kod harf kodu ve/veya sayıdır (ör. "-F3", "=AYD", "+TP1").
//   Önekler: "=" işlev yönü, "-" ürün yönü, "+" konum yönü. Proje yapısında yaygın iki ek önek "==" (üst işlev / işlev grubu)
//   ve "++" (tesis yeri), belge türü için "&" (IEC 61355 belge türü kodu) ve bağlantı noktası için ":" (IEC 61666) desteklenir.
//   Çok düzeyli tanımlayıcı aynı yönün tek düzeylilerinin art arda yazılmasıdır: "=A1=B2"; aynı önek yerine nokta da
//   kabul edilir: "=A1.B2" (ikisi de aynı nesneyi gösterir; biçimlendirmede seçilir).
//   Harf kodları IEC 81346-2 sınıflarıdır (data/iec81346-2.json): ilk harf ana sınıf, ikinci harf alt sınıf.
// Bu modül yalnız sözdizimini denetler; kodların anlamını (hangi cihaza hangi harf) kullanıcı ve proje belirler.
import TABLE from '../data/iec81346-2.json' with { type: 'json' };
import { t, N_ } from './i18n.js';

/** Önekler (uzun önce: "==" / "++" tek "=" / "+"dan önce denenir) */
export const PREFIXES = ['==', '++', '=', '+', '&', '-'];
/** Yapı (sayfa/cihaz mirası) önekleri: ürün ve bağlantı noktası hariç */
export const STRUCT_PREFIXES = ['==', '=', '++', '+', '&'];
/** Varsayılan yön sırası (biçimlendirme ve karşılaştırma) */
export const DEFAULT_ORDER = ['==', '=', '++', '+', '&', '-'];
export const ASPECT_NAMES = {
  '==': t('Üst işlev (işlev grubu)'), '=': t('İşlev'), '++': t('Tesis yeri'), '+': t('Konum (montaj yeri)'), '&': t('Belge türü'), '-': t('Ürün (cihaz)'), ':': t('Bağlantı noktası'),
};
/** Kısa alan adları (veri kaydı ve öznitelik eşlemesi için) */
export const ASPECT_KEYS = { '==': 'fg', '=': 'fn', '++': 'site', '+': 'loc', '&': 'doc', '-': 'prod' };
export const KEY_ASPECT = Object.fromEntries(Object.entries(ASPECT_KEYS).map(([p, k]) => [k, p]));

const PREFIX_CHARS = new Set(['=', '+', '-', '&', ':']);
const LEVEL_STRICT = /^[A-Z0-9]+$/;
const LEVEL_LOOSE = /^[A-Z0-9ÇĞİÖŞÜ_]+$/;
const TERMINAL_RE = /^[A-Za-z0-9._/]+$/;

// ---------------------------------------------------------------- sınıf tablosu

const CLASS = new Map();
for (const c of TABLE.siniflar || []) CLASS.set(c.kod, { ...c, level: 1 });
for (const c of TABLE.altSiniflar || []) CLASS.set(c.kod, { ...c, level: 2 });
/** Sınıf adlarının çeviri anahtarları (data/iec81346-2.json "ad" alanları; rapor tOut, arayüz t ile çevirir) */
export const CLASS_NAMES = [
  N_('Birden çok ana amaçlı nesne'), N_('Algılama / ölçme'), N_('Depolama'), N_('Işınım / ısı verme'), N_('Doğrudan koruma'),
  N_('Akış başlatma / üretme'), N_('Yeni ürün üretme'), N_('Sinyal / bilgi işleme'), N_('Mekanik hareket enerjisi'), N_('Bilgi sunma'),
  N_('Denetimli anahtarlama / değiştirme'), N_('Sınırlama / kararlı tutma'), N_('Elle işlemi sinyale çevirme'), N_('Tür korunarak dönüştürme'), N_('Konumda tutma'),
  N_('Malzeme işleme'), N_('Bir yerden başka yere iletme'), N_('Bağlama'), N_('Elektrik enerjisini kapasitif depolama'), N_('Işık üretme (aydınlatma)'),
  N_('Aşırı gerilime karşı koruma'), N_('Aşırı akıma karşı koruma'), N_('Elektrik enerjisi üretme'), N_('Elektrik sinyali işleme'), N_('Elektrik motoruyla hareket'),
  N_('Görsel gösterge / ölçü değeri sunma'), N_('Elektrik enerjisini anahtarlama / değiştirme'), N_('Elektrik enerjisini ayırma'), N_('Devreyi topraklama'), N_('Elle işlemi elektrik sinyaline çevirme'),
  N_('Elektrik enerjisini dönüştürme (trafo)'), N_('Alçak gerilim enerjisi iletme'), N_('Sinyal iletme'), N_('Elektrik enerjisi bağlantısı'),
];
const UNUSED = new Set(TABLE.kullanilmaz || []);
const RESERVED = new Set(TABLE.ayrilmis || []);

/** Sınıf tablosu (salt okunur kopya): {classes: [{kod, ad, not}], subclasses: [{kod, ust, ad}], note} */
export function classTable() {
  return {
    classes: (TABLE.siniflar || []).map((c) => ({ ...c })),
    subclasses: (TABLE.altSiniflar || []).map((c) => ({ ...c })),
    unused: [...UNUSED], reserved: [...RESERVED], note: TABLE.altSiniflarNot || '', source: TABLE.kaynak || '',
  };
}
/**
 * Harf kodunun sınıf bilgisi. Proje kodları (extra: [{kod, ad, ust?}]) tabloyu tamamlar.
 * @returns {{kod, ad, not?, ust?, level, project?}|null}
 */
export function classInfo(letters, extra = null) {
  const k = String(letters ?? '').toUpperCase();
  if (!k) return null;
  const own = Array.isArray(extra) ? extra.find((x) => String(x?.kod ?? '').toUpperCase() === k) : null;
  if (own) return { ...own, kod: k, level: k.length >= 2 ? 2 : 1, project: true };
  return CLASS.has(k) ? { ...CLASS.get(k) } : null;
}
/** Ana sınıf harfi geçerli mi ('ok' | 'unused' | 'reserved' | 'unknown') */
export function letterStatus(ch) {
  const c = String(ch ?? '').toUpperCase().charAt(0);
  if (!c || !/[A-Z]/.test(c)) return 'unknown';
  if (UNUSED.has(c)) return 'unused';
  if (RESERVED.has(c)) return 'reserved';
  return CLASS.has(c) ? 'ok' : 'unknown';
}

// ---------------------------------------------------------------- yardımcılar

/** Türkçe büyük harf (i → İ değil: kodlar Latin; "i" → "I") — ı/i ikilisi kod yazımında sık hata */
export function upCode(s) {
  return String(s ?? '').replace(/[a-zçğıöşü]/g, (c) => ({ ç: 'Ç', ğ: 'Ğ', ı: 'I', ö: 'Ö', ş: 'Ş', ü: 'Ü' }[c] || c.toUpperCase()));
}
/** "QA12" → {letters: 'QA', number: 12, digits: '12', rest: ''} ; "12" → {letters: '', number: 12} ; "AYD" → {letters: 'AYD', number: null} */
export function splitCode(level) {
  const m = /^([A-ZÇĞİÖŞÜ_]*)(\d*)(.*)$/.exec(String(level ?? ''));
  if (!m) return { letters: '', number: null, digits: '', rest: String(level ?? '') };
  return { letters: m[1], number: m[2] ? parseInt(m[2], 10) : null, digits: m[2], rest: m[3] };
}
/** Doğal sıralama (sayı parçaları sayısal): "F2" < "F10" */
const COLLATOR = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' }); // tek nesne: seçenekli localeCompare büyük sıralamada çok yavaştır
export const natural = (a, b) => COLLATOR.compare(String(a ?? ''), String(b ?? ''));

// ---------------------------------------------------------------- ayrıştırma

/**
 * Tanımlayıcıyı tek düzeyli parçalara böler (sıra korunur).
 * @returns {{tokens: {prefix, value}[], terminal: string|null, errors: {code, text}[], warnings: {code, text}[]}}
 */
export function tokenize(input) {
  const errors = [], warnings = [];
  let s = String(input ?? '');
  if (/\s/.test(s)) { warnings.push({ code: 'BOSLUK', text: t('Boşluklar atıldı') }); s = s.replace(/\s+/g, ''); }
  const tokens = [];
  let terminal = null, i = 0;
  if (s && !PREFIX_CHARS.has(s[0])) errors.push({ code: 'ONEK_YOK', text: t('"{code}" bir önekle (=, +, -, &, :) başlamalı', { code: s }) });
  while (i < s.length) {
    if (s[i] === ':') {
      const term = s.slice(i + 1);
      if (terminal != null) errors.push({ code: 'IKI_BAGLANTI', text: t('Birden çok bağlantı noktası (:)') });
      else if (!term) errors.push({ code: 'BOS_BAGLANTI', text: t('Bağlantı noktası boş (:)') });
      else if (term.includes(':')) errors.push({ code: 'IKI_BAGLANTI', text: t('Birden çok bağlantı noktası (:)') });
      else if (!TERMINAL_RE.test(term)) errors.push({ code: 'BAGLANTI_KARAKTER', text: t('Bağlantı noktasında geçersiz karakter: "{text}"', { text: term }) });
      terminal = term || null;
      break;
    }
    const p = PREFIXES.find((x) => s.startsWith(x, i));
    if (!p) { // önek dışı başlangıç: ilk önekine kadar atla (hata yukarıda bildirildi)
      let j = i; while (j < s.length && !PREFIX_CHARS.has(s[j])) j++;
      i = j; continue;
    }
    let j = i + p.length;
    while (j < s.length && !PREFIX_CHARS.has(s[j])) j++;
    const body = s.slice(i + p.length, j);
    if (!body) errors.push({ code: 'BOS_DUZEY', text: t('"{prefix}" önekinden sonra kod yok', { prefix: p }) });
    else for (const lv of body.split('.')) tokens.push({ prefix: p, value: lv });
    i = j;
  }
  return { tokens, terminal, errors, warnings };
}

/**
 * IEC 81346 tanımlayıcısını ayrıştırır ve doğrular.
 * @param {string} input  ör. "==P1=AYD.A2++B1+TP1-QA3:2"
 * @param {{strict?: boolean, classes?: {kod, ad}[]}} opt  strict: kodlarda yalnız A–Z ve 0–9 (Türkçe harf hata olur)
 * @returns {{ok: boolean, aspects: Object<string, string[]>, seq: {prefix, value}[], terminal: string|null, errors, warnings}}
 *   aspects: önek → düzeyler (ör. {'=': ['AYD','A2'], '-': ['QA3']}); seq: yazıldığı sıradaki tek düzeyliler
 */
export function parseRefdes(input, opt = {}) {
  const { strict = false, classes = null } = opt;
  const raw = String(input ?? '').trim();
  const tk = tokenize(raw.includes(':') ? upCode(raw.slice(0, raw.indexOf(':'))) + raw.slice(raw.indexOf(':')) : upCode(raw));
  const errors = [...tk.errors], warnings = [...tk.warnings];
  if (!raw) errors.push({ code: 'BOS', text: t('Tanımlayıcı boş') });
  const aspects = {};
  let last = null;
  const closed = new Set();
  for (const tok of tk.tokens) {
    if (tok.prefix !== last) {
      if (closed.has(tok.prefix)) warnings.push({ code: 'KARISIK_YON', text: t('"{prefix}" yönü ardışık değil; düzeyler birleştirildi', { prefix: tok.prefix }) });
      if (last) closed.add(last);
      last = tok.prefix;
    }
    const v = tok.value;
    if (!v) { errors.push({ code: 'BOS_DUZEY', text: t('"{prefix}" yönünde boş düzey (iki nokta yan yana)', { prefix: tok.prefix }) }); continue; }
    if (!LEVEL_LOOSE.test(v)) errors.push({ code: 'KARAKTER', text: t('"{prefix}{level}": yalnız harf ve rakam kullanılabilir', { prefix: tok.prefix, level: v }) });
    else if (!LEVEL_STRICT.test(v)) (strict ? errors : warnings).push({ code: 'OZEL_KARAKTER', text: t('"{prefix}{level}": Türkçe harf / alt çizgi uluslararası değişimde sorun çıkarabilir', { prefix: tok.prefix, level: v }) });
    (aspects[tok.prefix] ||= []).push(v);
  }
  // ürün yönü: harf kodu IEC 81346-2 sınıfı mı
  for (const lv of aspects['-'] || []) {
    const { letters } = splitCode(lv);
    if (!letters) continue; // yalnız sayı (ör. -1) kabul edilir
    const st = letterStatus(letters[0]);
    if (st === 'unused') errors.push({ code: 'HARF_KULLANILMAZ', text: t('"-{code}": {letter} harfi sınıf kodunda kullanılmaz (1 ve 0 ile karışır)', { code: lv, letter: letters[0] }) });
    else if (st === 'reserved') warnings.push({ code: 'HARF_AYRILMIS', text: t('"-{code}": {letter} harfi IEC 81346-2\'de ayrılmış (tanımsız) sınıftır', { code: lv, letter: letters[0] }) });
    else if (st === 'unknown') warnings.push({ code: 'HARF_BILINMIYOR', text: t('"-{code}": {letter} bilinen bir sınıf harfi değil', { code: lv, letter: letters[0] }) });
    else if (letters.length > 3) warnings.push({ code: 'HARF_UZUN', text: t('"-{code}": sınıf kodu en çok 3 harf olmalı', { code: lv }) });
    else if (letters.length >= 2 && !classInfo(letters, classes)) warnings.push({ code: 'ALT_SINIF', text: t('"-{code}": {letters} alt sınıfı tabloda yok (proje kodu olarak ekleyebilirsiniz)', { code: lv, letters }) });
  }
  return { ok: errors.length === 0, aspects, seq: tk.tokens, terminal: tk.terminal, errors, warnings };
}

/** Kısa doğrulama: {ok, errors: string[], warnings: string[]} */
export function validateRefdes(input, opt = {}) {
  const r = parseRefdes(input, opt);
  return { ok: r.ok, errors: r.errors.map((x) => x.text), warnings: r.warnings.map((x) => x.text) };
}

// ---------------------------------------------------------------- biçimlendirme

/**
 * Ayrıştırılmış yapıyı yazar.
 * @param {{aspects, terminal?}} p
 * @param {{order?: string[], style?: 'prefix'|'dot', only?: string[], skip?: string[]}} opt
 *   style 'prefix': "=A1=B2"; 'dot': "=A1.B2" (varsayılan)
 */
export function formatRefdes(p, opt = {}) {
  const { order = DEFAULT_ORDER, style = 'dot', only = null, skip = null } = opt;
  const asp = p?.aspects || {};
  const keys = [...order, ...Object.keys(asp).filter((k) => !order.includes(k))];
  let out = '';
  for (const k of keys) {
    if (only && !only.includes(k)) continue;
    if (skip && skip.includes(k)) continue;
    const lv = (asp[k] || []).filter(Boolean);
    if (!lv.length) continue;
    out += style === 'prefix' ? lv.map((v) => k + v).join('') : k + lv.join('.');
  }
  if (p?.terminal && (!only || only.includes(':')) && !(skip && skip.includes(':'))) out += ':' + p.terminal;
  return out;
}
/** Ayrıştır + yeniden yaz (büyük harf, tek biçim); geçersizse null */
export function normalizeRefdes(input, opt = {}) {
  const p = parseRefdes(input, opt);
  return p.ok ? formatRefdes(p, opt) : null;
}
/** Yapı kısmı (ürün ve bağlantı noktası hariç) ör. "=AYD+TP1" */
export const structurePart = (p, opt = {}) => formatRefdes(p, { ...opt, only: STRUCT_PREFIXES });
/** Tek yönün yazımı (önekli): aspectText(p, '+') → "+TP1" */
export const aspectText = (p, prefix, style = 'dot') => formatRefdes(p, { style, only: [prefix] });

/**
 * Yön değerini önekiyle birlikte ayrıştırır: ("+", "TP1.K2") ya da ("+", "+TP1+K2") → ['TP1','K2'].
 * Öneksiz değere önek eklenir; başka yön içeren ya da geçersiz değer [] döner (ör. ("+", "++B1")).
 */
export function aspectLevels(prefix, value) {
  let v = upCode(String(value ?? '').replace(/\s+/g, ''));
  if (!v) return [];
  if (!PREFIX_CHARS.has(v[0])) v = prefix + v;
  const p = parseRefdes(v);
  const keys = Object.keys(p.aspects);
  return p.ok && !p.terminal && keys.length === 1 && keys[0] === prefix ? p.aspects[prefix] : [];
}

// ---------------------------------------------------------------- miras ve karşılaştırma

/**
 * Yapı mirası (sayfa → cihaz): cihazın kendi yönü varsa o, yoksa üst öğeninki kullanılır (yön bazında tam geçersiz kılma).
 * @param {...{aspects}} layers  en genelden en özele (ör. proje varsayılanı, sayfa, cihaz)
 */
export function inherit(...layers) {
  const aspects = {};
  let terminal = null;
  for (const L of layers) {
    if (!L) continue;
    for (const [k, v] of Object.entries(L.aspects || {})) if (Array.isArray(v) && v.length) aspects[k] = [...v];
    if (L.terminal) terminal = L.terminal;
  }
  return { aspects, terminal };
}
/** Bağlama göre kısaltılmış gösterim: bağlamla aynı olan yönler yazılmaz (sayfadaki cihaz etiketinde "-F3") */
export function relativeTo(p, ctx, opt = {}) {
  const asp = {};
  for (const [k, v] of Object.entries(p?.aspects || {})) {
    const c = ctx?.aspects?.[k];
    if (c && c.length === v.length && c.every((x, i) => x === v[i])) continue;
    asp[k] = v;
  }
  return formatRefdes({ aspects: asp, terminal: p?.terminal }, opt);
}
/** İki tanımlayıcıyı yön sırasıyla ve düzeylerde doğal sırayla karşılaştırır (dizgi ya da ayrıştırılmış) */
export function compareRefdes(a, b, order = DEFAULT_ORDER) {
  const A = typeof a === 'string' ? parseRefdes(a) : a, B = typeof b === 'string' ? parseRefdes(b) : b;
  for (const k of order) {
    const x = A?.aspects?.[k] || [], y = B?.aspects?.[k] || [];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (x[i] == null) return -1;
      if (y[i] == null) return 1;
      const c = natural(x[i], y[i]);
      if (c) return c;
    }
  }
  return natural(A?.terminal || '', B?.terminal || '');
}
/** Aynı nesneyi mi gösteriyor (yazım biçiminden bağımsız) */
export function sameRefdes(a, b) {
  const A = typeof a === 'string' ? parseRefdes(a) : a, B = typeof b === 'string' ? parseRefdes(b) : b;
  return formatRefdes(A, { style: 'dot' }) === formatRefdes(B, { style: 'dot' });
}
/** Yapı (önekli dizgi alanları) → ayrıştırılmış nesne: {fg:'P1', fn:'AYD', loc:'TP1', ...} ya da {'=':'AYD'} */
export function fromFields(fields = {}) {
  const aspects = {};
  for (const [k, v] of Object.entries(fields || {})) {
    const pre = KEY_ASPECT[k] || (PREFIXES.includes(k) ? k : null);
    if (!pre || v == null || v === '') continue;
    const lv = aspectLevels(pre, v);
    if (lv.length) aspects[pre] = lv;
  }
  return { aspects, terminal: null };
}
/** Ayrıştırılmış → alan nesnesi {fg, fn, site, loc, doc, prod} (önekli dizgiler; boşlar yazılmaz) */
export function toFields(p, style = 'dot') {
  const out = {};
  for (const [pre, key] of Object.entries(ASPECT_KEYS)) { const t = aspectText(p, pre, style); if (t) out[key] = t; }
  return out;
}
