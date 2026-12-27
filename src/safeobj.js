// Ü7 O-1: prototip kirliliğine karşı sözlük yardımcıları (saf, DOM yok). Ayrıntı: docs/features/guvenlik-sertlestirme.md
//
// Sorun: kullanıcı / dosya kaynaklı bir ad (pano adı "__proto__", "constructor" …) düz nesnede anahtar olarak kullanılınca
//   s.panels[ad] Object.prototype'u ya da Object işlevini döndürür; üstüne yazılan alanlar BÜTÜN nesnelere sızar.
// Çözüm: ad → değer sözlükleri prototipsiz (Object.create(null)) tutulur; dosyadan gelen JSON'da "__proto__" anahtarı atılır.
// JSON.stringify prototipsiz nesneyi düz nesne gibi yazar; .vcad biçimi değişmez.

/** Tehlikeli anahtarlar: düz nesnede prototip zincirine ulaşır */
export const UNSAFE_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const UNSAFE = new Set(UNSAFE_KEYS);
export const isUnsafeKey = (k) => UNSAFE.has(String(k));

/**
 * Prototipsiz sözlük: o zaten prototipsizse aynısı döner (kalıcı başvuru korunur), değilse kendi alanları kopyalanır.
 * Kopyalamada "__proto__" kendi alanı da (JSON.parse onu kendi alanı yapar) sıradan anahtar olarak taşınır.
 */
export function dict(o) {
  if (o && typeof o === 'object' && !Array.isArray(o) && Object.getPrototypeOf(o) === null) return o;
  const out = Object.create(null);
  if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o)) out[k] = o[k];
  return out;
}

/** Yalnız kendi alanı (kalıtılan Object.prototype üyeleri değil) */
export const own = (o, k) => (o != null && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Kaydedilen veri aynı mı: anahtar sırası sayılmaz (silinip geri konan kayıt sona eklenir), dizi sırası sayılır; undefined alan yok sayılır */
const byKey = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((q) => [q, v[q]])) : v);
export const sameData = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b) || JSON.stringify(a, byKey) === JSON.stringify(b, byKey);

/** JSON.parse canlandırıcısı: "__proto__" anahtarını atar (iç içe her düzeyde). Başka canlandırıcıyla zincirlenebilir. */
export function protoSafeReviver(next = null) {
  return function reviver(k, v) {
    if (k === '__proto__') return undefined;
    return next ? next.call(this, k, v) : v;
  };
}

/**
 * JSON metni "__proto__" anahtarı içerebilir mi? Anahtar düz yazılmışsa metinde aynen geçer; değilse en az bir harfi
 * (_ p r o t) \uXXXX kaçışıyla yazılmış olmalıdır. false → canlandırıcısız JSON.parse güvenlidir.
 */
export const mayHoldProtoKey = (s) => s.includes('__proto__') || (s.includes('\\u00') && /\\u00(?:5f|70|72|6f|74)/i.test(s));

/** Var olan nesne ağacından "__proto__" kendi alanlarını derinlemesine siler (yerinde); silinen sayısını döndürür */
export function stripProtoKeys(o, depth = 0, seen = new Set()) {
  if (!o || typeof o !== 'object' || depth > 64 || seen.has(o)) return 0;
  seen.add(o);
  let n = 0;
  if (Object.prototype.hasOwnProperty.call(o, '__proto__') && !Array.isArray(o)) { delete o.__proto__; n++; }
  for (const k of Object.keys(o)) n += stripProtoKeys(o[k], depth + 1, seen);
  return n;
}
