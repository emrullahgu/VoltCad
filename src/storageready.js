// Masaüstü: önceki süreç (kapanıyor ya da çöktü) ya da güvenlik yazılımı profil dosyalarını birkaç saniye tutabilir.
//   - IndexedDB klasörü kilitliyse açma "Internal error opening backing store" ile düşer; sonraki deneme başarılı olabilir.
//   - Kota veritabanı (WebStorage/QuotaManager) kilitliyken dokunulursa Chromium IndexedDB'yi SÜREÇ BOYUNCA kapatır
//     ("Internal error."); yeniden denemek işe yaramaz. Bu yüzden önce ana sürece dosyaların serbest olup olmadığı sorulur
//     (electron/profile-guard.cjs storageBusy) ve serbest kalmadan depoya dokunulmaz.
// Pencere depoyu beklemez: boot.js denemeyi başlatır, depoyu kullanan modüller açmadan önce idbReady() bekler.
// Denemeler biterse depo bu oturumda kapalı kalır: hiçbir kayıt okunmaz, silinmez, üzerine yazılmaz.

/**
 * Depo açılana dek artan aralıkla dener.
 * probe: () → Promise<boolean> dosyalar serbest mi (yoksa doğrudan denenir); değilse depoya hiç dokunulmaz.
 * @returns {Promise<boolean>} depo açıldı mı
 */
export async function waitForStorage(idb = globalThis.indexedDB, { limit = 60000, pause = 100, grow = 1.6, maxPause = 8000, answer = 10000, name = 'voltcad-hazir', probe = null } = {}) {
  if (!idb) return false;
  const end = Date.now() + limit;
  const once = () => new Promise((res) => {
    let late = false;
    const x = setTimeout(() => { late = true; res(false); }, Math.max(1, Math.min(answer, end - Date.now())));
    const done = (ok) => { clearTimeout(x); if (!late) res(ok); };
    try {
      const r = idb.open(name);
      r.onsuccess = () => { try { r.result.close(); } catch { /* yok say */ } done(true); };
      r.onerror = (e) => { e?.preventDefault?.(); done(false); };
    } catch { done(false); }
  });
  const free = async () => { try { return !probe || (await probe()) !== false; } catch { return true; } };
  for (let last = false; ;) {
    if (await free() && await once()) return true;
    const left = end - Date.now();
    if (last || left <= 0) return false;
    if (left <= pause) last = true;
    await new Promise((r) => setTimeout(r, Math.min(pause, left)));
    pause = Math.min(maxPause, pause * grow);
  }
}

let gate = null, state = 'ready';
/** boot.js (masaüstü): denemeyi başlatır; dönüş beklenmez */
export function startStorage(idb = globalThis.indexedDB, o = {}) {
  state = 'wait';
  gate = waitForStorage(idb, o).then((ok) => { state = ok ? 'ready' : 'off'; return ok; });
  return gate;
}
/** 'ready' | 'wait' (deneniyor) | 'off' (bu oturumda açılamadı). Tarayıcıda her zaman 'ready' */
export const storageState = () => state;
/** Depo kullanılabilir olunca true, denemeler bittiyse false */
export const idbReady = () => gate || Promise.resolve(true);
/** idbReady; açılamadıysa hata verir (depo açan işlevler için) */
export async function needStorage() { if (!(await idbReady())) throw new Error('IndexedDB kapalı'); }
