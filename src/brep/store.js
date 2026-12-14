// OCCT WASM yerel önbelleği: indirildikten sonra çevrimdışı kullanım için. Arka uçlar (ilk uygun olan seçilir):
//   desktop — Electron userData/occt/<sürüm>/ (electron/ipc/occt.cjs; egress-gate'in electron/ipc yükleyicisi gelince etkin)
//   opfs    — Origin Private File System (tarayıcı, Electron app:// güvenli şema)
//   cache   — Cache Storage (OCCT_CACHE_NAME; service worker bu önbelleği silmez)
//   memory  — yalnız oturum (testler / depolama kapalı)
// Kayıt biçimi: {bytes: Uint8Array, meta: {sha256, modified, source, at, version}}. Saf; DOM API'leri dışarıdan verilebilir.
// Belge: docs/features/brep-runtime.md
import { OCCT_CACHE_NAME } from './manifest.js';

const safeKey = (k) => String(k).replace(/[^A-Za-z0-9._-]/g, '_');

export function memoryStore() {
  const m = new Map();
  return {
    kind: 'memory',
    async get(key) { const r = m.get(key); return r ? { bytes: r.bytes.slice(), meta: { ...r.meta } } : null; },
    async put(key, bytes, meta = {}) { m.set(key, { bytes: new Uint8Array(bytes).slice(), meta: { ...meta } }); },
    async remove(key) { m.delete(key); },
    async keys() { return [...m.keys()]; },
  };
}

/** @param {{getDirectory: Function}} storage navigator.storage */
export function opfsStore(storage = globalThis.navigator?.storage, dirName = 'voltcad-occt') {
  if (!storage || typeof storage.getDirectory !== 'function') return null;
  const dir = async () => (await storage.getDirectory()).getDirectoryHandle(dirName, { create: true });
  const readFile = async (d, name) => {
    try { const fh = await d.getFileHandle(name); return new Uint8Array(await (await fh.getFile()).arrayBuffer()); } catch { return null; }
  };
  const writeFile = async (d, name, bytes) => {
    const fh = await d.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try { await w.write(bytes); await w.close(); } catch (err) { try { await w.abort(); } catch { /* yok say */ } throw err; }
  };
  return {
    kind: 'opfs',
    async get(key) {
      const d = await dir();
      const metaBytes = await readFile(d, safeKey(key) + '.json');
      if (!metaBytes) return null; // meta en son yazılır: meta yoksa yarım kayıt sayılır
      const bytes = await readFile(d, safeKey(key) + '.wasm');
      if (!bytes) return null;
      let meta = {};
      try { meta = JSON.parse(new TextDecoder().decode(metaBytes)); } catch { return null; }
      return { bytes, meta };
    },
    async put(key, bytes, meta = {}) {
      const d = await dir();
      try { await d.removeEntry(safeKey(key) + '.json'); } catch { /* yok */ }
      await writeFile(d, safeKey(key) + '.wasm', bytes);
      await writeFile(d, safeKey(key) + '.json', new TextEncoder().encode(JSON.stringify(meta)));
    },
    async remove(key) {
      const d = await dir();
      for (const ext of ['.json', '.wasm']) { try { await d.removeEntry(safeKey(key) + ext); } catch { /* yok */ } }
    },
    async keys() {
      const d = await dir();
      const out = [];
      if (typeof d.keys === 'function') for await (const n of d.keys()) if (n.endsWith('.json')) out.push(n.slice(0, -5));
      return out;
    },
  };
}

/** @param {CacheStorage} cachesImpl */
export function cacheStore(cachesImpl = globalThis.caches, name = OCCT_CACHE_NAME) {
  if (!cachesImpl || typeof cachesImpl.open !== 'function') return null;
  // Yapay anahtar: .invalid alanı hiçbir zaman çözülmez; Cache API http(s) anahtar ister (app:// desteklenmez)
  const url = (key, ext) => `https://voltcad.invalid/occt/${safeKey(key)}${ext}`;
  return {
    kind: 'cache',
    async get(key) {
      const c = await cachesImpl.open(name);
      const mr = await c.match(url(key, '.json'));
      if (!mr) return null;
      const br = await c.match(url(key, '.wasm'));
      if (!br) return null;
      let meta;
      try { meta = await mr.json(); } catch { return null; }
      return { bytes: new Uint8Array(await br.arrayBuffer()), meta };
    },
    async put(key, bytes, meta = {}) {
      const c = await cachesImpl.open(name);
      await c.delete(url(key, '.json'));
      await c.put(url(key, '.wasm'), new Response(bytes, { headers: { 'content-type': 'application/wasm' } }));
      await c.put(url(key, '.json'), new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
    },
    async remove(key) {
      const c = await cachesImpl.open(name);
      await c.delete(url(key, '.json'));
      await c.delete(url(key, '.wasm'));
    },
    async keys() {
      const c = await cachesImpl.open(name);
      const out = [];
      for (const r of await c.keys()) { const m = /\/occt\/([^/]+)\.json$/.exec(r.url); if (m) out.push(m[1]); }
      return out;
    },
  };
}

/**
 * Electron userData deposu. Köprü: desktop.call(ns, yöntem, yük) — egress-gate birimi (Dalga 4A) preload.cjs'e ekler;
 * ana süreç tarafı electron/ipc/occt.cjs. Köprü yoksa null (opfs/cache'e düşülür).
 */
export function desktopStore(desktop = globalThis.window?.desktop) {
  if (!desktop || typeof desktop.call !== 'function') return null;
  const call = (m, p) => desktop.call('occt', m, p);
  return {
    kind: 'desktop',
    async get(key) {
      const r = await call('get', { key });
      return r && r.bytes ? { bytes: new Uint8Array(r.bytes), meta: r.meta || {} } : null;
    },
    async put(key, bytes, meta = {}) { await call('put', { key, bytes: new Uint8Array(bytes), meta }); },
    async remove(key) { await call('remove', { key }); },
    async keys() { return (await call('keys', {})) || []; },
  };
}

/**
 * Ortama göre en iyi ÇALIŞAN depo. Her aday bir kez denenir (keys()): API'nin varlığı yetmez — ör. Firefox gizli
 * pencerede navigator.storage.getDirectory vardır ama reddeder; masaüstü köprüsünde 'occt' ad alanı kayıtlı olmayabilir.
 * Başarısız olan atlanır (desktop → opfs → cache → memory). Seçilen deponun `kind`'ı onay diyaloğunda gösterilir.
 * @returns {Promise<object>}
 */
export async function pickStore(env = {}) {
  const cands = [
    () => desktopStore(env.desktop ?? globalThis.window?.desktop),
    () => opfsStore(env.storage ?? globalThis.navigator?.storage),
    () => cacheStore(env.caches ?? globalThis.caches),
  ];
  for (const make of cands) {
    let st = null;
    try { st = make(); } catch { st = null; }
    if (!st) continue;
    try { await st.keys(); return st; } catch { /* bu arka uç bu ortamda çalışmıyor: sıradaki */ }
  }
  return memoryStore();
}

/** keep dışındaki eski sürüm kayıtlarını sil (sürüm yükseltmesinden sonra yer açar) */
export async function pruneStore(store, keep, prefix = 'occt-wasm-') {
  if (!store?.keys) return [];
  const removed = [];
  for (const k of await store.keys()) {
    if (k !== keep && k.startsWith(prefix)) { try { await store.remove(k); removed.push(k); } catch { /* yok say */ } }
  }
  return removed;
}
