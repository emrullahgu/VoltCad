// Ajan API anahtarlarının saklanma ilkesi ve web kasası (saf mantık, DOM yok; node --test ile sınanır).
// Ayrıntı: docs/features/agent-keys-privacy.md · Masaüstü kasası: electron/ipc/secrets.cjs · Arayüz: src/ext/agent-settings.js
//
// İlke: anahtar HİÇBİR ZAMAN düz metin olarak saklanmaz.
//   MASAÜSTÜ  İşletim sistemi kasası (Electron safeStorage, ASENKRON API: encryptStringAsync / decryptStringAsync —
//             senkron yöntemler Electron 46'da kalkıyor). Linux'ta arka uç 'basic_text' ya da 'unknown' ise (anahtarlık
//             yok) anahtar DİSKE YAZILMAZ, yalnız oturum boyunca ana süreç belleğinde durur ve kullanıcı uyarılır.
//   WEB       Varsayılan: yalnız sayfa belleği (sekme kapanınca silinir). Kullanıcı AÇIKÇA isterse ("bu tarayıcıda
//             hatırla") anahtar AES-256-GCM ile şifrelenir; şifre anahtarı dışa aktarılamaz (extractable:false) bir
//             CryptoKey olarak IndexedDB'de durur. SINIR: aynı kökende çalışan betik (XSS) ya da tarayıcı profilini ele
//             geçiren biri çözebilir; bu yüzden önerilmez ve varsayılan kapalıdır (plan §4).

import { t } from '../i18n.js';

/** Masaüstü kasa durumundan arayüz kararı. status: secrets.status yanıtı ya da null (web). */
export function persistPolicy({ desktop = false, status = null, webOptIn = false } = {}) {
  if (desktop) {
    if (status && status.persistent) return { mode: 'vault', persistent: true, warn: '' };
    const reason = status?.reason || 'NO_ENCRYPTION';
    // NO_VAULT: 'secrets' IPC ad alanı bu derlemede yüklü değil (ör. paketlenmiş uygulamada modül eksik) — şifreleme
    // yokluğundan ayrı gösterilir ki kullanıcı yanlışlıkla "işletim sistemi şifrelemesi yok" sanmasın
    const warn = reason === 'BASIC_TEXT' ? 'basic_text' : reason === 'NO_VAULT' ? 'no_vault' : 'no_encryption';
    return { mode: 'session', persistent: false, warn };
  }
  return webOptIn ? { mode: 'web-encrypted', persistent: true, warn: 'web' } : { mode: 'memory', persistent: false, warn: '' };
}

/**
 * Kalıcı anahtar kayıtlarını oturum anahtarlarıyla uyumlu tutan sıralı eşitleyici (saf mantık; arayüz bağımlılıkları enjekte).
 *   list()               → Promise<[{provider, origin, auth}]>   kalıcı kayıtlar (anahtarsız)
 *   removePersisted(id)  → Promise                               kalıcı kaydı sil (oturum anahtarına dokunmaz)
 *   bindingOf(id)        → {origin, auth} | null                 sağlayıcının güncel bağı (silinmişse null)
 *   isSet(id)            → bool                                  oturum anahtarı şu an girili mi (değişiklik anında okunur)
 *   onStaleReplaced(id)                                          kalıcı ESKİ anahtar, kasa dışından girilen yeni anahtar yüzünden silindi
 * Kurallar:
 *   - Bütün işler TEK zincirde sırayla çalışır (eşzamanlı istek düşürülmez; sağlayıcı silme / adres değişikliği kaçmaz).
 *   - persist(id, fn) sürerken id için tetiklenen değişiklik / uzlaştırma o kaydı atlar (yeni kaydedilen anahtar silinmez);
 *     "sürüyor mu" bilgisi iş KUYRUĞA girdiği anda yakalanır.
 *   - changed(id): anahtar persist dışından değiştiyse (ör. AJANSAGLAYICI) ve kalıcı kayıt varsa kayıt silinir; yoksa yeniden
 *     başlatınca eski (belki iptal edilmiş) anahtar geri gelirdi.
 *   - Uzlaştırma yalnız kalıcı kaydı siler; oturum anahtarını temizlemez (bağ değişince sağlayıcı yöneticisi zaten temizler).
 */
export function createKeySync({ list, removePersisted, bindingOf, isSet = () => false, onStaleReplaced = () => {} } = {}) {
  let chain = Promise.resolve();
  const persisting = new Map(); // id → sürmekte olan persist sayısı
  const run = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  const same = (b, it) => !!b && b.origin === it.origin && b.auth === it.auth;
  const snapshot = () => new Set(persisting.keys());
  async function reconcileNow(id, skip) {
    const items = (await list()) || [];
    for (const it of items) {
      if (id != null && it.provider !== id) continue;
      if (skip.has(it.provider)) continue;
      if (!same(bindingOf(it.provider), it)) await removePersisted(it.provider);
    }
  }
  return {
    /** Sağlayıcı silindiyse ya da adresi / şeması değiştiyse kalıcı anahtarı sil (id yoksa hepsi) */
    reconcile(id = null) { const skip = snapshot(); return run(() => reconcileNow(id, skip)); },
    /** Oturum anahtarı değişti (keys.onChange) */
    changed(id = null) {
      const skip = snapshot();
      const wasSet = id != null && !!isSet(id);
      return run(async () => {
        if (id != null && !skip.has(id)) {
          const items = (await list()) || [];
          if (items.some((x) => x.provider === id)) {
            await removePersisted(id);
            if (wasSet) { try { onStaleReplaced(id); } catch { /* bildirim hatası */ } }
            return;
          }
        }
        await reconcileNow(id, skip);
      });
    },
    /** Anahtarı kaydet: fn zincirde çalışır; sürerken id için gelen değişiklikler kaydı silmez */
    persist(id, fn) {
      persisting.set(id, (persisting.get(id) || 0) + 1);
      return run(async () => {
        try { return await fn(); } finally {
          const n = (persisting.get(id) || 1) - 1;
          if (n > 0) persisting.set(id, n); else persisting.delete(id);
        }
      });
    },
    /** Kuyruk boşalınca çözülür (testler / kapanış) */
    idle: () => chain,
  };
}

const NOT_STORED = () => t('Anahtar bu tarayıcıda saklanamadı (depolama dolu ya da kapalı); yalnız bu oturum için bellekte tutuluyor.');
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;

/**
 * Web kasası (açık rızayla). Bağımlılıklar enjekte edilir:
 *   storage   {get(): object|null, set(object)}   şifreli kayıtlar (ör. localStorage JSON)
 *   keyStore  {load(): Promise<CryptoKey|null>, save(CryptoKey): Promise, clear(): Promise}   (ör. IndexedDB)
 *   subtle    WebCrypto SubtleCrypto (varsayılan globalThis.crypto.subtle)
 * Kayıt biçimi: {v:1, enabled: bool, entries: {kimlik: {origin, auth, iv, ct, at}}}; şifreli içerik
 * JSON {key, origin, auth, id} — bağ (köken + şema) şifrenin içinde de durur, dış kayıt değiştirilerek yeniden bağlanamaz.
 */
export function createWebKeyVault({ storage, keyStore, subtle = globalThis.crypto?.subtle, now = () => Date.now() } = {}) {
  if (!storage || !keyStore || !subtle) throw new Error('web key vault: storage/keyStore/subtle required');
  const read = () => { try { const v = storage.get(); return v && typeof v === 'object' && v.v === 1 ? v : { v: 1, enabled: false, entries: {} }; } catch { return { v: 1, enabled: false, entries: {} }; } };
  const write = (v) => { try { storage.set(v); } catch { /* depolama kapalı */ } };
  let cryptoKey = null;
  async function getKey(create = false) {
    if (cryptoKey) return cryptoKey;
    try { cryptoKey = await keyStore.load(); } catch { cryptoKey = null; }
    if (!cryptoKey && create) {
      cryptoKey = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await keyStore.save(cryptoKey);
    }
    return cryptoKey;
  }
  return {
    enabled: () => read().enabled === true,
    /** Kullanıcı açıkça "bu tarayıcıda hatırla" dedi */
    async enable() {
      const s = read(); s.enabled = true; write(s);
      if (!read().enabled) throw Object.assign(new Error(NOT_STORED()), { code: 'STORAGE' });
      await getKey(true);
    },
    /** Kapat: bütün şifreli kayıtlar ve şifre anahtarı silinir */
    async disable() { write({ v: 1, enabled: false, entries: {} }); cryptoKey = null; try { await keyStore.clear(); } catch { /* yok */ } },
    async put(id, key, { origin = '', auth = '' } = {}) {
      const s = read();
      if (!s.enabled) throw Object.assign(new Error('web key vault disabled'), { code: 'DISABLED' });
      if (!ID_RE.test(String(id))) throw Object.assign(new Error('bad provider id'), { code: 'SCHEMA' });
      const k = String(key ?? '').trim();
      if (!k) { this.remove(id); return; }
      const ck = await getKey(true);
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const pt = enc.encode(JSON.stringify({ id: String(id), key: k, origin: String(origin), auth: String(auth) }));
      const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(String(id)) }, ck, pt));
      s.entries = { ...(s.entries || {}), [id]: { origin: String(origin), auth: String(auth), iv: b64(iv), ct: b64(ct), at: now() } };
      write(s);
      // depolama yazımı sessizce düşebilir: saklanmadıysa söylenir, eski anahtar da kalmaz (yeniden açılışta geri gelmesin)
      if (read().entries?.[id]?.ct !== s.entries[id].ct) { this.remove(id); throw Object.assign(new Error(NOT_STORED()), { code: 'STORAGE' }); }
    },
    /** Çözülmüş kayıt {key, origin, auth} ya da null (kapalı / yok / bozuk / başka kimliğe ait) */
    async take(id) {
      const s = read();
      const e = s.enabled ? s.entries?.[id] : null;
      if (!e) return null;
      const ck = await getKey(false);
      if (!ck) return null;
      try {
        const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv), additionalData: enc.encode(String(id)) }, ck, unb64(e.ct));
        const j = JSON.parse(dec.decode(pt));
        if (j.id !== String(id) || typeof j.key !== 'string') return null;
        return { key: j.key, origin: String(j.origin || ''), auth: String(j.auth || '') };
      } catch { return null; }
    },
    remove(id) { const s = read(); if (s.entries && s.entries[id]) { const e = { ...s.entries }; delete e[id]; s.entries = e; write(s); } },
    /** Anahtarsız liste [{id, origin, auth, at}] */
    list() { const s = read(); return Object.entries(s.entries || {}).map(([id, e]) => ({ id, origin: e.origin, auth: e.auth, at: e.at })); },
  };
}
