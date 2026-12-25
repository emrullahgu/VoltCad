// Kullanıcı SHX dosyalarının deposu ve tembel yükleme. DOM'a dokunmaz; IndexedDB / masaüstü köprüsü enjekte edilir.
// Ayrıntı: docs/features/shx-fonts.md
//
//   idbShxStore(indexedDB)        web (ve masaüstü) yüklemeleri: veritabanı 'voltcad-shx', depo 'fonts' {name, bytes, at}
//   desktopShxStore(desktop)      Electron: kullanıcının seçtiği klasör (electron/ipc/shxfonts.cjs)
//   memoryShxStore()              testler
//   createShxLoader({stores, register}) → {refresh(), available(), ensure(keys) → yüklenen adlar}
// Yükleme yalnız GEREKEN yazı tipleri içindir (belge stilleri, FONTALT, eşleme hedefleri): büyük klasörler belleği doldurmaz.
import { shxKey } from './registry.js';
import { needStorage } from '../storageready.js';

const MAX_BYTES = 16 << 20;
const NAME_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,128}\.shx$/i;
/** Dosya adı geçerli bir SHX adı mı (yol ayırıcı ve denetim karakteri yok) */
export const validShxName = (n) => typeof n === 'string' && NAME_RE.test(n);

export function memoryShxStore() {
  const m = new Map();
  return {
    kind: 'memory',
    async list() { return [...m.values()].map((v) => ({ name: v.name, size: v.bytes.length })); },
    async read(name) { return m.get(String(name).toLowerCase())?.bytes || null; },
    async put(name, bytes) { if (!validShxName(name)) throw new Error('invalid name'); m.set(name.toLowerCase(), { name, bytes: new Uint8Array(bytes) }); return true; },
    async remove(name) { return m.delete(String(name).toLowerCase()); },
  };
}

export function idbShxStore(idb = globalThis.indexedDB, dbName = 'voltcad-shx') {
  if (!idb) return null;
  let dbp = null;
  const open = () => (dbp ||= needStorage().then(() => new Promise((res, rej) => {
    const r = idb.open(dbName, 1);
    r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains('fonts')) db.createObjectStore('fonts', { keyPath: 'key' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  })));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('fonts', mode);
      const st = t.objectStore('fonts');
      let out;
      Promise.resolve(fn(st, (v) => { out = v; })).catch(rej);
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  };
  return {
    kind: 'idb',
    async list() {
      return tx('readonly', (st, set) => { const r = st.getAll(); r.onsuccess = () => set((r.result || []).map((v) => ({ name: v.name, size: v.bytes?.byteLength || 0 }))); });
    },
    async read(name) {
      return tx('readonly', (st, set) => { const r = st.get(String(name).toLowerCase()); r.onsuccess = () => { const b = r.result?.bytes; set(b ? new Uint8Array(b) : null); }; });
    },
    async put(name, bytes) {
      if (!validShxName(name)) throw new Error('invalid name');
      if (!(bytes?.byteLength > 0) || bytes.byteLength > MAX_BYTES) throw new Error('invalid size');
      const copy = new Uint8Array(bytes).buffer.slice(0);
      return tx('readwrite', (st, set) => { st.put({ key: name.toLowerCase(), name, bytes: copy, at: Date.now() }); set(true); });
    },
    async remove(name) { return tx('readwrite', (st, set) => { st.delete(String(name).toLowerCase()); set(true); }); },
  };
}

export function desktopShxStore(desktop = globalThis.window?.desktop) {
  if (!desktop || typeof desktop.call !== 'function') return null;
  const call = (m, p = null) => desktop.call('shxfonts', m, p);
  return {
    kind: 'folder',
    list: async () => { try { return (await call('list')) || []; } catch { return []; } },
    read: async (name) => { try { const b = await call('read', { name }); return b ? new Uint8Array(b) : null; } catch { return null; } },
    folder: async () => { try { return (await call('folder'))?.dir || null; } catch { return null; } },
    pickFolder: async () => (await call('pickFolder'))?.dir || null,
    clearFolder: async () => call('clearFolder'),
  };
}

/**
 * Tembel yükleyici. stores: depo dizisi (öncelik sırası: ilk bulunan kazanır). register(ad, bayt): src/shx/registry.js
 * registerShx (ayrıştırma hatası fırlatabilir; o dosya atlanır ve failed listesine girer).
 */
export function createShxLoader({ stores = [], register, isLoaded = () => false }) {
  let index = null; // anahtar → {store, name, size}
  const failed = new Map(); // anahtar → hata iletisi
  async function refresh() {
    const idx = new Map();
    for (const st of stores.filter(Boolean)) {
      let list = [];
      try { list = await st.list(); } catch { list = []; }
      for (const f of list || []) { if (!validShxName(f?.name)) continue; const k = shxKey(f.name); if (!idx.has(k)) idx.set(k, { store: st, name: f.name, size: f.size | 0 }); }
    }
    index = idx;
    return idx;
  }
  async function available() { if (!index) await refresh(); return [...index.values()].map((v) => ({ name: v.name, size: v.size, source: v.store.kind })); }
  /** Gereken anahtarları (taban ad) yükler; dönüş: yeni yüklenen dosya adları */
  async function ensure(keys) {
    if (!index) await refresh();
    const done = [];
    for (const k0 of new Set([...keys].map(shxKey).filter(Boolean))) {
      if (isLoaded(k0) || failed.has(k0)) continue;
      const f = index.get(k0);
      if (!f) continue;
      try {
        const bytes = await f.store.read(f.name);
        if (!bytes) continue;
        register(f.name, bytes, f.store.kind);
        done.push(f.name);
      } catch (e) { failed.set(k0, String(e?.code || e?.message || e)); }
    }
    return done;
  }
  return { refresh, available, ensure, failed, get stores() { return stores; } };
}
