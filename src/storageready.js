// Masaüstü: önceki süreç (kapanıyor ya da çöktü) profil dosyalarını birkaç saniye tutabilir; bu sürede IndexedDB
// "Internal error opening backing store" ile açılmaz ve kurtarma kaydı, katalog, geçmiş boş görünürdü. Uygulama modülleri
// yüklenmeden önce depo bir kez denenir; açılmıyorsa kısa aralıkla yeniden denenir. Süre dolarsa uygulama yine açılır.

/** @returns {Promise<boolean>} depo açıldı mı */
export async function waitForStorage(idb = globalThis.indexedDB, { limit = 10000, pause = 250, name = 'voltcad-hazir' } = {}) {
  if (!idb) return false;
  const end = Date.now() + limit;
  const once = () => new Promise((res) => {
    const x = setTimeout(() => res(false), Math.max(1, end - Date.now()));
    const done = (ok) => { clearTimeout(x); res(ok); };
    try {
      const r = idb.open(name);
      r.onsuccess = () => { try { r.result.close(); } catch { /* yok say */ } done(true); };
      r.onerror = (e) => { e?.preventDefault?.(); done(false); };
    } catch { done(false); }
  });
  for (;;) {
    if (await once()) return true;
    if (Date.now() + pause >= end) return false;
    await new Promise((r) => setTimeout(r, pause));
  }
}
