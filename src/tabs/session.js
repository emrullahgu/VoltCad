// Çizim sekmeleri (Ü5.9) — kurtarma kayıtları ve son oturum listesi. DOM yok; depo dışarıdan verilir (main.js IDB / sahte depo).
//
// Kurtarma: kaydedilmemiş HER sekme için ayrı kayıt ('rec:<oturum>:<sekme>'). Eski tek kayıt ('recovery') da okunur.
// Başka bir VoltCAD penceresi açıkken onun kayıtları kurtarma sayılmaz: oturum canlıyken Web Locks kilidi tutar.
// Son oturum: yalnız dosya yolları / tutamakları (çizim verisi yok) bu cihazda tutulur.

export const REC = 'rec:';
export const LEGACY = 'recovery';
export const HANDLES = 'tabs-handles';
export const PATHS_KEY = 'voltcad.tabs.session';
const LOCK = 'voltcad-window-';
const STALE_MS = 3 * 60000; // Web Locks yoksa: bu kadar süredir tazelenmeyen kayıt sahipsiz sayılır

export const newId = (rand = Math.random) => Math.floor(rand() * 0xffffffff).toString(36).padStart(7, '0');
export const recKey = (sid, tab) => `${REC}${sid}:${tab}`;
export const sessionOf = (key) => (String(key).startsWith(REC) ? String(key).slice(REC.length).split(':')[0] : null);

/** IndexedDB 'kv' deposundaki anahtarlar (idb: main.js IDB nesnesi) */
export async function allKeys(idb) {
  if (idb.keys) return idb.keys();
  const db = await idb.open();
  return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}

/** Bu pencerenin oturumunu canlı işaretler (pencere kapanınca / çökünce tarayıcı kilidi kendiliğinden bırakır) */
export function holdSession(locks, sid) {
  try { locks?.request?.(LOCK + sid, () => new Promise(() => {}))?.catch?.(() => {}); } catch { /* desteklenmiyor */ }
}

/** Sahipsiz kurtarma kayıtları: [{key, name, time, vcad|dxf, path?}] (yeniden eskiye) */
export async function orphanRecords(idb, { sid, locks = null, now = Date.now() } = {}) {
  let live = null;
  try { const q = await locks?.query?.(); if (q) live = new Set([...(q.held || []), ...(q.pending || [])].map((l) => l.name)); } catch { live = null; }
  const out = [];
  for (const key of await allKeys(idb)) {
    const s = sessionOf(key);
    if (key !== LEGACY && !s) continue;
    if (s === sid || (s && live?.has(LOCK + s))) continue;
    const r = await idb.get(key);
    if (!r?.vcad && !r?.dxf) continue;
    if (s && !live && now - r.time < STALE_MS) continue; // başka pencere hâlâ yazıyor olabilir
    out.push({ ...r, key });
  }
  return out.sort((a, b) => b.time - a.time);
}

/** Son oturum listesi: {files: [{path, name}], active}. Bozuk kayıt → boş */
export function parseSession(raw) {
  try {
    const o = JSON.parse(raw || 'null');
    const files = (Array.isArray(o?.files) ? o.files : []).filter((f) => typeof f?.path === 'string' && f.path).slice(0, 30).map((f) => ({ path: f.path, name: String(f.name || '') }));
    return { files, active: typeof o?.active === 'string' ? o.active : null };
  } catch { return { files: [], active: null }; }
}
