// Ü6.6 ücretsiz web görüntüleyici: uygulama kabuğunun otomatik kurtarma kaydını (src/main.js: IndexedDB 'voltcad' / 'kv' /
// 'recovery') uygulama başlamadan siler. Görüntüleyici çizimi saklamaz (keepDocClean, src/review/mode.js); bu adım
// önceki bir sürümden kalmış kaydı da temizler ve "Kurtarılabilir çizim bulundu" sorusunu önler. Kabuk da her dosya
// açılışında aynı kaydı siler. Görüntüleyici kendi alan adında yayımlanmalıdır: aynı kaynakta (origin) çalışan tam
// düzenleyicinin kurtarma kaydı da silinirdi.

/** @returns {Promise<boolean>} silindi mi. Hata / kilit / zaman aşımı açılışı durdurmaz. */
export function clearRecovery(idb = globalThis.indexedDB, { timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    if (!idb) { resolve(false); return; }
    const timer = setTimeout(() => resolve(false), timeoutMs);
    let db = null;
    const end = (ok) => { clearTimeout(timer); try { db?.close(); } catch { /* yok say */ } resolve(ok); };
    try {
      const r = idb.open('voltcad', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv'); // main.js ile aynı şema
      r.onerror = () => end(false);
      r.onblocked = () => end(false);
      r.onsuccess = () => {
        db = r.result;
        try {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').delete('recovery');
          tx.oncomplete = () => end(true);
          tx.onerror = tx.onabort = () => end(false);
        } catch { end(false); }
      };
    } catch { end(false); }
  });
}
