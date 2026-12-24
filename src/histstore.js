// Geçmiş deposu soyutlaması (işlem günlüğü "oplog" ve adlandırılmış sürümler "versions") + gzip kodlama.
// Saf mantık; tarayıcıda IndexedDB, testlerde / IndexedDB yokken bellek deposu kullanılır. DOM yok.
//
// Depo arayüzü (tüm yöntemler Promise döner):
//   put(store, key, value)   get(store, key) → değer | undefined   del(store, key)
//   keys(store, prefix)      → önekle başlayan anahtarlar (artan sırada)
//   list(store, prefix)      → [{key, value}] (artan sırada)
// Anahtarlar dizedir; değerler yapılandırılmış kopyalanabilir olmalıdır (IndexedDB kuralı).

import { t } from './i18n.js';
import { decompressLimited, STREAM_LIMITS } from './streamlimit.js';

export const HISTORY_DB = 'voltcad-history';
export const HISTORY_DB_VERSION = 1;
export const STORES = ['oplog', 'versions'];

/** Bellek deposu (testler, IndexedDB'siz ortam): değerler yapılandırılmış kopya ile saklanır */
export function memoryStore() {
  const maps = new Map(STORES.map((s) => [s, new Map()]));
  const m = (s) => { if (!maps.has(s)) maps.set(s, new Map()); return maps.get(s); };
  const sortedKeys = (s, prefix = '') => [...m(s).keys()].filter((k) => k.startsWith(prefix)).sort();
  return {
    kind: 'memory',
    async put(s, k, v) { m(s).set(String(k), structuredClone(v)); },
    async get(s, k) { const v = m(s).get(String(k)); return v === undefined ? undefined : structuredClone(v); },
    async del(s, k) { m(s).delete(String(k)); },
    async keys(s, prefix = '') { return sortedKeys(s, prefix); },
    async list(s, prefix = '') { return sortedKeys(s, prefix).map((key) => ({ key, value: structuredClone(m(s).get(key)) })); },
    /** test yardımcısı: depodaki toplam kayıt */
    size(s) { return m(s).size; },
  };
}

/**
 * IndexedDB deposu. Ayrı veritabanı ("voltcad-history"): main.js'in otomatik kurtarma veritabanına ("voltcad") dokunmaz.
 * idb: indexedDB fabrikası (varsayılan globalThis.indexedDB). Açılamazsa ilk işlemde hata verir.
 */
export function idbStore(idb = globalThis.indexedDB, name = HISTORY_DB) {
  let dbp = null;
  const open = () => {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      try {
        if (!idb) throw new Error(t('IndexedDB kullanılamıyor'));
        const r = idb.open(name, HISTORY_DB_VERSION);
        r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
        r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); dbp = null; }; res(db); };
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error(t('Geçmiş veritabanı başka bir sekmede kilitli')));
      } catch (e) { rej(e); }
    });
    dbp.catch(() => { dbp = null; });
    return dbp;
  };
  const tx = async (s, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(s, mode);
      const st = tx.objectStore(s);
      let req;
      try { req = fn(st); } catch (e) { rej(e); return; }
      tx.oncomplete = () => res(req ? req.result : undefined);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error(t('İşlem iptal edildi (depolama kotası dolmuş olabilir)')));
    });
  };
  const range = (prefix) => (prefix ? IDBKeyRange.bound(prefix, prefix + '￿') : undefined);
  return {
    kind: 'indexeddb',
    put: (s, k, v) => tx(s, 'readwrite', (st) => { st.put(v, String(k)); }),
    get: (s, k) => tx(s, 'readonly', (st) => st.get(String(k))),
    del: (s, k) => tx(s, 'readwrite', (st) => { st.delete(String(k)); }),
    keys: (s, prefix = '') => tx(s, 'readonly', (st) => st.getAllKeys(range(prefix))),
    list: async (s, prefix = '') => {
      const db = await open();
      return new Promise((res, rej) => {
        const out = [];
        const tx = db.transaction(s, 'readonly');
        const q = tx.objectStore(s).openCursor(range(prefix));
        q.onsuccess = () => { const c = q.result; if (c) { out.push({ key: c.key, value: c.value }); c.continue(); } };
        tx.oncomplete = () => res(out);
        tx.onerror = () => rej(tx.error);
      });
    },
  };
}

// ---------------------------------------------------------------- sıkıştırma
/** gzip kullanılabilir mi (CompressionStream: tarayıcı, Electron, Node ≥ 18) */
export const canGzip = () => typeof globalThis.CompressionStream === 'function' && typeof globalThis.DecompressionStream === 'function' && typeof globalThis.Response === 'function';

async function streamBytes(bytes, Ctor) {
  const s = new Blob([bytes]).stream().pipeThrough(new Ctor('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/**
 * Metni saklama biçimine çevirir: {enc: 'gzip', data: Uint8Array} ya da (gzip yoksa / kapalıysa / hata olursa) {enc: 'none', data: string}.
 * opts.compress=false sıkıştırmayı kapatır.
 */
export async function encodeText(str, { compress = true } = {}) {
  const s = String(str ?? '');
  if (compress && canGzip() && typeof Blob === 'function') {
    try { return { enc: 'gzip', data: await streamBytes(new TextEncoder().encode(s), globalThis.CompressionStream), raw: s.length }; } catch { /* düz metne düş */ }
  }
  return { enc: 'none', data: s, raw: s.length };
}

/** encodeText çıktısını metne çevirir (bilinmeyen kodlamada Error) */
export async function decodeText(rec) {
  if (!rec) throw new Error(t('Boş kayıt'));
  if (rec.enc === 'none' || rec.enc == null) return String(rec.data ?? '');
  if (rec.enc === 'gzip') {
    if (!canGzip()) throw new Error(t('Bu ortamda gzip açılamıyor (DecompressionStream yok)'));
    const bytes = rec.data instanceof Uint8Array ? rec.data : new Uint8Array(rec.data);
    try { return new TextDecoder().decode(await decompressLimited(bytes, 'gzip')); } catch (err) {
      if (err?.message !== 'inflate-limit') throw err;
      throw new Error(t('{what}: açılmış toplam boyut sınırı aşıldı (> {max} MB)', { what: t('Sürüm geçmişi'), max: STREAM_LIMITS.data / 1048576 }));
    }
  }
  throw new Error(`Bilinmeyen kodlama: ${rec.enc}`);
}

/** Saklanan kaydın bayt boyutu (yaklaşık) */
export const storedBytes = (rec) => (rec?.data instanceof Uint8Array ? rec.data.byteLength : typeof rec?.data === 'string' ? rec.data.length * 2 : 0);

/**
 * JSON'a güvenli çeviri: BigInt → dize, döngü → null, typed dizi → normal dizi, çok uzun dizeler (ör. gömülü resim
 * data URL'si) maxStr üzerindeyse {$kirpildi: uzunluk} ile değiştirilir (yalnız günlük için; sürümler kırpılmaz).
 */
export function safeJson(v, { maxStr = Infinity } = {}) {
  const stack = []; // atalar: döngü denetimi (paylaşılan ama döngüsüz başvurular korunur)
  return JSON.stringify(v, function (k, x) {
    if (typeof x === 'bigint') return x.toString();
    if (typeof x === 'string' && x.length > maxStr) return { $kirpildi: x.length };
    if (x && typeof x === 'object') {
      if (ArrayBuffer.isView(x)) return Array.from(x);
      while (stack.length && stack[stack.length - 1] !== this) stack.pop();
      if (stack.includes(x)) return null;
      stack.push(x);
    }
    return x;
  });
}
