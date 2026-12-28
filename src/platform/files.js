// Platform dosya katmanı (Dalga 4C pwa-dosya) — saf mantık, DOM yok (düğümde test edilir: tests/pwa-dosya.test.js).
// Belge: docs/features/pwa-dosya.md
//
// Arka uç seçimi (yetenek matrisi):
//   açma   : electron (window.desktop) → fsa (showOpenFilePicker) → input (<input type=file>, mevcut yol)
//   kaydet : electron → fsa (showSaveFilePicker; "Kaydet" aynı tutamağa yazar) → share (iOS: Paylaş sayfası) → download (<a download>)
// Masaüstü (Electron) yolu src/main.js'te olduğu gibi kalır; bu modül yalnız web yolunda kullanılır.
//
// Standartlar: WICG File System Access (showOpenFilePicker / showSaveFilePicker, FileSystemFileHandle.createWritable,
// queryPermission/requestPermission), WHATWG File System (OPFS: navigator.storage.getDirectory), W3C Web Share Level 2
// (navigator.share({files}), navigator.canShare), W3C Web Share Target (manifest share_target, POST multipart/form-data).
//
// Gizlilik (KVKK, plan §6 K-M8): son dosyaların yerel kopyası YALNIZ açık rızayla tutulur (varsayılan kapalı); rıza geri
// alınınca bütün kopyalar silinir. Kopyalar bu cihazda (OPFS) kalır, hiçbir yere gönderilmez. Web Share kullanıcının her
// seferinde kendisinin başlattığı bir işletim sistemi paylaşımıdır (ağ çağrısı değildir, çıkış kapısından geçmez).

/** Bilinen uzantıların MIME türleri (seçici `accept` ve Blob türü için) */
export const MIME = Object.freeze({
  dxf: 'application/dxf', dwg: 'application/acad', vcad: 'application/x-voltcad', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif', pdf: 'application/pdf',
  csv: 'text/csv', txt: 'text/plain', lsp: 'text/plain', dcl: 'text/plain', scr: 'text/plain', json: 'application/json',
  ifc: 'application/x-step', step: 'application/step', stp: 'application/step', zip: 'application/zip', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
});
/** "Aç" seçicisinin varsayılan türleri (DWG/DXF/VCAD) */
export const OPEN_EXTS = Object.freeze(['dwg', 'dxf', 'vcad']);
/** Son dosyalara kopyalanabilen türler ve sınırlar */
export const RECENT_EXTS = Object.freeze(['dwg', 'dxf', 'vcad']);
export const RECENT_MAX = 8;
export const RECENT_MAX_FILE = 50 * 1024 * 1024; // tek dosya ≤ 50 MiB
export const RECENT_MAX_TOTAL = 200 * 1024 * 1024; // toplam ≤ 200 MiB
/** Paylaşım hedefi (share_target) sınırları ve önbellek adı */
export const SHARE_CACHE = 'voltcad-share';
export const SHARE_PARAM = 'share-target';
export const SHARE_MAX_FILES = 8;
export const SHARE_MAX_BYTES = 200 * 1024 * 1024;

export function extOfName(name) { const m = /\.([^./\\]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
export function mimeForName(name, fallback = 'application/octet-stream') { return MIME[extOfName(name)] || fallback; }

/**
 * Ortamdan yetenekler. env = {desktop, win (window benzeri), nav (navigator benzeri), ios, standalone}
 * Yalnız var olup olmadığına bakılır; hiçbir API çağrılmaz.
 */
export function detectFileCaps(env = {}) {
  const win = env.win || {};
  const nav = env.nav || win.navigator || {};
  let topLevel = true;
  try { topLevel = !win.top || win.top === win.self || win.top === win; } catch { topLevel = false; } // kökenler arası çerçeve
  const secure = win.isSecureContext !== false;
  const fsa = !!(secure && topLevel);
  return {
    desktop: !!env.desktop,
    secure,
    fsaOpen: fsa && typeof win.showOpenFilePicker === 'function',
    fsaSave: fsa && typeof win.showSaveFilePicker === 'function',
    share: secure && typeof nav.share === 'function',
    canShareFiles: secure && typeof nav.share === 'function' && typeof nav.canShare === 'function',
    launchQueue: !!win.launchQueue,
    // OPFS yalnız ana iş parçacığında FileSystemFileHandle.createWritable de varsa kullanılır (opfsBlobs.put onunla yazar).
    // Eski Safari/WebKit'te OPFS vardı ama createWritable yoktu (yalnız işçide createSyncAccessHandle; Safari 26 ile
    // eklendi — sürüm doğrulanmalı): o tarayıcılarda son dosyalar menüsü gösterilmez, her yazma sessizce düşmez.
    opfs: secure && typeof nav.storage?.getDirectory === 'function' && hasCreateWritable(win),
    caches: secure && !!win.caches,
    ios: !!env.ios,
    standalone: !!env.standalone,
  };
}

/** FileSystemFileHandle.prototype.createWritable var mı? (OPFS'e ana iş parçacığından yazma) */
export function hasCreateWritable(win) {
  try { const P = win?.FileSystemFileHandle?.prototype; return !!P && typeof P.createWritable === 'function'; } catch { return false; }
}

/** Açma arka ucu: 'electron' | 'fsa' | 'input' */
export function chooseOpenBackend(caps) {
  if (caps?.desktop) return 'electron';
  if (caps?.fsaOpen) return 'fsa';
  return 'input';
}

/**
 * Kaydetme arka ucu: 'electron' | 'fsa' | 'share' | 'download'.
 * iOS'ta (Safari ve ana ekran uygulaması) indirme bağlantısı güvenilir değildir; dosya paylaşımı varsa Paylaş sayfası kullanılır.
 * prefer: 'share' → paylaşım destekleniyorsa her platformda paylaş (PAYLAS komutu).
 */
export function chooseSaveBackend(caps, { prefer = null } = {}) {
  if (caps?.desktop && prefer !== 'share') return 'electron';
  if (prefer === 'share' && caps?.canShareFiles) return 'share';
  if (caps?.fsaSave) return 'fsa';
  if (caps?.ios && caps?.canShareFiles) return 'share';
  return 'download';
}

/** Yetenek matrisi satırları (DOSYAPLATFORM görünümü için): [{key, ok}] */
export function capabilityRows(caps) {
  return ['fsaOpen', 'fsaSave', 'canShareFiles', 'launchQueue', 'opfs', 'caches'].map((key) => ({ key, ok: !!caps?.[key] }));
}

/** Uzantı listesini normalleştirir: '.DXF, dwg' | ['dxf'] | [{extensions:[…]}] → ['dxf', 'dwg'] */
export function normalizeExts(spec) {
  const out = [];
  const add = (e) => { const x = String(e || '').trim().replace(/^\*?\./, '').toLowerCase(); if (x && /^[a-z0-9]+$/.test(x) && !out.includes(x)) out.push(x); };
  if (typeof spec === 'string') spec.split(',').forEach(add);
  else if (Array.isArray(spec)) for (const it of spec) { if (typeof it === 'string') add(it); else for (const e of it?.extensions || []) add(e); }
  return out;
}
/** <input accept> değeri: ['dxf','dwg'] → '.dxf,.dwg' */
export function acceptAttr(spec) { return normalizeExts(spec).map((e) => '.' + e).join(','); }

/**
 * File System Access seçici türleri. filters: Electron biçimi [{name, extensions}] ya da uzantı listesi.
 * Aynı MIME altında birden çok uzantı birleştirilir. Bilinmeyen uzantı 'application/octet-stream' altına girer.
 */
export function pickerTypes(filters, describe = (exts) => exts.map((e) => e.toUpperCase()).join(' / ')) {
  const groups = Array.isArray(filters) && filters.length && typeof filters[0] === 'object'
    ? filters.map((f) => ({ name: f?.name, exts: normalizeExts(f?.extensions || []) }))
    : [{ name: null, exts: normalizeExts(filters) }];
  const out = [];
  for (const g of groups) {
    if (!g.exts.length || g.exts.includes('*')) continue;
    const accept = {};
    for (const e of g.exts) (accept[MIME[e] || 'application/octet-stream'] ||= []).push('.' + e);
    out.push({ description: String(g.name || describe(g.exts)), accept });
  }
  return out;
}

/** İptal (kullanıcı seçiciyi / paylaşımı kapattı) mı? */
export function isAbort(err) { return !!err && (err.name === 'AbortError' || err.code === 20); }

/** Tutamağa yazma izni: verilmişse true; yoksa ister (requestPermission kullanıcı jesti gerektirir) */
export async function ensureWritable(handle) {
  if (!handle) return false;
  const opts = { mode: 'readwrite' };
  try {
    if (typeof handle.queryPermission === 'function' && (await handle.queryPermission(opts)) === 'granted') return true;
    if (typeof handle.requestPermission === 'function') return (await handle.requestPermission(opts)) === 'granted';
  } catch { return false; }
  return typeof handle.queryPermission !== 'function'; // izin API'si yoksa (eski uygulama) yazmayı dene
}

/** Tutamağa yazar (createWritable → write → close; hata olursa abort) */
export async function writeToHandle(handle, data) {
  const w = await handle.createWritable();
  try { await w.write(data); await w.close(); } catch (err) { try { await w.abort?.(); } catch { /* yok say */ } throw err; }
}

/** data (string | Uint8Array | ArrayBuffer | Blob) → Blob benzeri (BlobCtor enjekte) */
export function toBlob(data, type, BlobCtor = globalThis.Blob) {
  if (BlobCtor && data instanceof BlobCtor) return data;
  return new BlobCtor([data], { type: type || 'application/octet-stream' });
}

/**
 * Dosya hizmeti. env = {caps, win, nav, Blob, File, download(name, data, type)}
 *   pickOpen({accept}) → {file, handle} | null (iptal) | undefined (bu arka uçta seçici yok: çağıran <input> yoluna düşer)
 *   save({name, data, type, filters, key, reuse, prefer}) → {how, name} | null (iptal)
 *       key + reuse: aynı anahtarla son seçilen tutamağa diyalogsuz yazılır (FSA "Kaydet" = aynı dosya; masaüstü savePath gibi)
 *   forget(key?) → kayıtlı kaydetme tutamağını unutur (yeni çizim açılınca)
 */
export function createFileService(env) {
  const caps = env.caps || {};
  const win = env.win || {};
  const nav = env.nav || {};
  const saveHandles = new Map();
  const Blob_ = env.Blob || globalThis.Blob;
  const File_ = env.File || globalThis.File;

  async function pickOpen({ accept = OPEN_EXTS, multiple = false } = {}) {
    if (chooseOpenBackend(caps) !== 'fsa') return undefined;
    let handles;
    try {
      const types = pickerTypes(normalizeExts(accept));
      handles = await win.showOpenFilePicker({ id: 'voltcad-open', multiple, excludeAcceptAllOption: false, ...(types.length ? { types } : {}) });
    } catch (err) { if (isAbort(err)) return null; throw err; }
    const handle = handles?.[0];
    if (!handle) return null;
    const files = [];
    for (const h of handles) files.push({ file: await h.getFile(), handle: h });
    return multiple ? { ...files[0], files } : files[0];
  }

  async function shareData({ name, data, type }) {
    const file = new File_([data], name, { type: type || mimeForName(name) });
    const payload = { files: [file], title: name };
    if (typeof nav.canShare === 'function' && !nav.canShare(payload)) throw Object.assign(new Error('share-unsupported'), { code: 'SHARE_UNSUPPORTED' });
    try { await nav.share(payload); } catch (err) { if (isAbort(err)) return null; throw err; }
    return { how: 'share', name };
  }

  async function save({ name, data, type, filters = null, key = null, reuse = false, prefer = null, retype = null, into = null } = {}) {
    type = type || mimeForName(name);
    const backend = chooseSaveBackend(caps, { prefer });
    if (backend === 'fsa') {
      let handle = into || (reuse && key ? saveHandles.get(key) : null);
      if (handle && !(await ensureWritable(handle))) handle = null;
      if (!handle) {
        const ext = extOfName(name);
        const types = pickerTypes(filters || (ext ? [ext] : []));
        try {
          handle = await win.showSaveFilePicker({ id: 'voltcad-save', suggestedName: name, ...(types.length ? { types } : {}) });
        } catch (err) {
          if (isAbort(err)) return null;
          // Seçici açılamadı (ör. kullanıcı jesti süresi doldu): indirmeye düş
          env.download?.(name, data, type);
          return { how: 'download', name, fallback: true };
        }
        // seçicide .dxf yerine .vcad (ya da tersi) seçildi: içerik uyana dek yazılmaz (src/savedrawing.js)
        const got = extOfName(handle.name || '');
        if (retype && got !== retype && (got === 'vcad' || got === 'dxf')) return { how: 'retype', name: handle.name, handle };
      }
      if (await env.taken?.(handle)) return null; // başka sekmede açık dosya (Ü5.9)
      await writeToHandle(handle, toBlob(data, type, Blob_));
      if (key) saveHandles.set(key, handle);
      return { how: 'fsa', name: handle.name || name };
    }
    if (backend === 'share') {
      try { return await shareData({ name, data, type }); } catch (err) {
        if (prefer === 'share') throw err;
        env.download?.(name, data, type); // paylaşım reddedildi: indirmeye düş
        return { how: 'download', name, fallback: true };
      }
    }
    env.download?.(name, data, type);
    return { how: 'download', name };
  }

  return {
    caps,
    openBackend: () => chooseOpenBackend(caps),
    saveBackend: (o) => chooseSaveBackend(caps, o),
    pickOpen, save,
    share: (o) => shareData(o),
    savedName: (key) => saveHandles.get(key)?.name || null,
    // Ü5.9 / Ü5.7: "Kaydet" tutamakları çizim sekmesiyle taşınır; açılan dosyanın tutamağı onaydan sonra kayıt hedefi olur
    handleFor: (key) => saveHandles.get(key) || null,
    setHandle(key, handle) { if (handle) saveHandles.set(key, handle); else saveHandles.delete(key); },
    handles: () => [...saveHandles],
    setHandles(list) { saveHandles.clear(); for (const [k, h] of list || []) saveHandles.set(k, h); },
    forget(key) { if (key == null) saveHandles.clear(); else saveHandles.delete(key); },
  };
}

// ------------------------------------------------------------------ dosya kimliği (tarayıcı klasör yolunu vermez)

async function sumOf(data) {
  try {
    const u8 = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? await data.arrayBuffer() : data;
    return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', u8)), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; } // güvenli olmayan bağlam: içerikle tanınmaz
}
const sameHandle = async (a, b) => { try { return !!(a && b && await a.isSameEntry(b)); } catch { return false; } };
export const FILE_IDS_MAX = 500;
/**
 * Aynı adlı iki dosyayı ayıran kalıcı kimlik. Tutamak varsa (Chromium) dosyanın kendisiyle, yoksa ad + içerikle tanınır.
 * Kayıtlar bu tarayıcıda durur: [{id, name, handle?, sums}] (yeniden eskiye). kv = {get(), put(liste)}
 * shortcut: tutamaksız tarayıcıda içeriği birebir aynı, aynı adlı iki dosya tek dosya sayılır; tarayıcı klasör bilgisi verirse ayrılır
 */
export function createFileIds({ get, put: write, wait = 3000, newId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('') }) {
  let queue = Promise.resolve();
  const serial = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  async function find(list, { name, handle, sum }) {
    if (handle) for (const r of list) if (r.name === name && await sameHandle(r.handle, handle)) return r;
    return list.find((r) => r.name === name && !r.handle && sum && r.sums.includes(sum)) || null;
  }
  const add = (r, sum) => { if (sum && !r.sums.includes(sum)) r.sums = [sum, ...r.sums].slice(0, 8); };
  /** Depo yanıt vermeyebilir (tarayıcı IndexedDB'yi açamaz ve hata da bildirmez): dosya açma ve kaydetme onu bekleyip durmaz */
  const within = (p) => { let tm; return Promise.race([p, new Promise((_, no) => { tm = setTimeout(() => no(new Error('IndexedDB yanıt vermiyor')), wait); })]).finally(() => clearTimeout(tm)); };
  const read = async () => { try { return (await within(get())) || []; } catch (err) { console.warn('Dosya kimliği', err); return null; } }; // null: depo okunamadı, üzerine yazılmaz
  const store = async (list, r) => { if (list) try { await within(write([r, ...list.filter((x) => x !== r)].slice(0, FILE_IDS_MAX))); } catch (err) { console.warn('Dosya kimliği', err); } };
  return {
    /** Açılan dosya → {id, others}. others: aynı adlı BAŞKA dosya olduğu kesin bilinen kimlikler. İçerik özeti hemen alınır (tampon sonra işçiye aktarılır) */
    open({ name, handle = null, data }) {
      const s = sumOf(data);
      return serial(async () => {
        const sum = await s, all = await read(), list = all || [], r = (await find(list, { name, handle, sum })) || { id: newId(), name, handle: null, sums: [] };
        if (handle) r.handle = handle;
        add(r, sum);
        await store(all, r);
        return { id: r.id, others: handle ? list.filter((x) => x !== r && x.handle && x.name === name && x.id !== r.id).map((x) => x.id) : [] };
      });
    },
    /** Yazılan dosya → kimliği. İndirilen dosya çizimin kimliğini sürdürür; başka bir dosyaya yazıldıysa o dosyanınki */
    saved({ id = null, name, handle = null, data }) {
      const s = sumOf(data);
      return serial(async () => {
        const sum = await s, all = await read(), list = all || [];
        const r = (handle ? await find(list, { name, handle, sum: null }) : list.find((x) => x.id === id && x.name === name)) || { id: (!handle && id) || newId(), name, handle, sums: [] };
        add(r, sum);
        await store(all, r);
        return r.id;
      });
    },
  };
}

// ------------------------------------------------------------------ son dosyalar (rızalı yerel kopya, K-M8)

/**
 * Eşzamanlı kopya: ArrayBuffer / TypedArray verisinin baytları HEMEN kopyalanır. openAny tamponu çözümleme işçisine
 * aktarır (postMessage transfer → tampon ayrılır, byteLength 0); kopya ilk await'ten önce alınmazsa son dosyaya 0 bayt
 * yazılırdı. string → UTF-8 baytları; Blob değişmezdir, olduğu gibi döner.
 */
export function snapshotBytes(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof ArrayBuffer) return data.slice(0);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  return data;
}

/** Rıza değeri: true | false | null (sorulmadı = kapalı) */
export function consentOn(v) { return v === true || v === 'yes'; }

/** Son dosyaya kopyalanabilir mi? → {ok, reason?: 'consent'|'type'|'size'} */
export function recentEligible({ name, size }, consent) {
  if (!consentOn(consent)) return { ok: false, reason: 'consent' };
  if (!RECENT_EXTS.includes(extOfName(name))) return { ok: false, reason: 'type' };
  if (!(size >= 0) || size > RECENT_MAX_FILE) return { ok: false, reason: 'size' };
  return { ok: true };
}

/** Kısa, çakışmasız depolama anahtarı (yalnız [a-z0-9-]) */
export function recentKey(name, time, id = '') {
  let hsh = 2166136261;
  for (const ch of String(name) + (id || '')) { hsh ^= ch.codePointAt(0); hsh = Math.imul(hsh, 16777619) >>> 0; }
  return 'r' + Number(time).toString(36) + '-' + hsh.toString(36);
}

/**
 * Listeye ekler (aynı dosyanın eski kaydı çıkar: ad ve dosya kimliği; başka klasördeki aynı adlı çizimin kopyası kalır), sınırları uygular. Dönüş: {list, evicted: [kayıt]}
 * list: [{key, name, size, time}] (yeniden eskiye)
 */
export function addRecent(list, entry, { max = RECENT_MAX, maxTotal = RECENT_MAX_TOTAL } = {}) {
  const prev = Array.isArray(list) ? list : [];
  const same = (x) => x.name === entry.name && (x.id || null) === (entry.id || null);
  const evicted = prev.filter(same);
  let next = [entry, ...prev.filter((x) => !same(x))];
  let total = next.reduce((s, x) => s + (x.size || 0), 0);
  while (next.length > 1 && (next.length > max || total > maxTotal)) { const x = next.pop(); evicted.push(x); total -= x.size || 0; }
  return { list: next, evicted };
}

/** Kayıtlı listeyi doğrular (bozuk girdiler atılır) */
export function sanitizeRecent(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => x && typeof x.key === 'string' && /^[a-z0-9-]{1,64}$/.test(x.key) && typeof x.name === 'string' && x.name.length <= 255
    && Number.isFinite(x.size) && Number.isFinite(x.time)).slice(0, RECENT_MAX);
}

/**
 * Son dosyalar deposu. opts = {meta: {get(), set(v)} (liste ve rıza; ör. localStorage), blobs: {put(key, data), get(key), del(key), clear()}}
 * Rıza kapalıyken hiçbir şey yazılmaz; rıza kapatılınca bütün kopyalar silinir.
 * Yarış güvenliği: remember / remove / clear / setConsent'in depolama işleri tek bir kuyrukta sırayla çalışır. Rıza
 * kapatma meta'ya HEMEN yazılır; kopya yazımı sürerken rıza geri alınırsa remember yazdığı kopyayı siler ve listeye
 * eklemez (rıza asla remember içinden yeniden açılmaz). Liste her zaman yazımdan SONRA taze okunur (eş zamanlı iki
 * remember birbirinin kaydını ezmez).
 */
export function createRecentStore({ meta, blobs, now = () => Date.now() }) {
  const read = () => { const v = meta.get() || {}; return { consent: v.consent === true ? true : v.consent === false ? false : null, list: sanitizeRecent(v.list) }; };
  const write = (s) => meta.set({ consent: s.consent, list: s.list });
  let queue = Promise.resolve();
  const serial = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  const dropAll = async (keys) => { try { await blobs.clear(); } catch { for (const k of keys) { try { await blobs.del(k); } catch { /* yok say */ } } } };
  return {
    state: read,
    consent: () => read().consent,
    list: () => read().list,
    async setConsent(on) {
      const s = read();
      if (on) { write({ consent: true, list: s.list }); return; }
      write({ consent: false, list: [] }); // hemen: sonraki remember'lar rızayı kapalı görür
      await serial(() => dropAll(s.list.map((x) => x.key)));
    },
    remember(name, data, fileId = null) { // fileId: dosya kimliği ya da sözü (createFileIds)
      const s0 = read();
      const size = data?.byteLength ?? data?.size ?? 0;
      const el = recentEligible({ name, size }, s0.consent);
      if (!el.ok) return Promise.resolve(el);
      const bytes = snapshotBytes(data); // eşzamanlı: tampon sonradan işçiye aktarılsa da kopya sağlam kalır
      return serial(async () => {
        if (read().consent !== true) return { ok: false, reason: 'consent' };
        const time = now(), id = await fileId;
        const entry = { key: recentKey(name, time, id), name: String(name), size, time, ...(id ? { id } : {}) };
        await blobs.put(entry.key, bytes);
        const s = read(); // yazım sürerken rıza geri alınmış olabilir
        if (s.consent !== true) { try { await blobs.del(entry.key); } catch { /* yok say */ } return { ok: false, reason: 'consent' }; }
        const { list, evicted } = addRecent(s.list, entry);
        write({ consent: s.consent, list });
        for (const x of evicted) if (x.key !== entry.key) { try { await blobs.del(x.key); } catch { /* yok say */ } }
        return { ok: true, entry };
      });
    },
    async load(key) { const x = read().list.find((r) => r.key === key); if (!x) return null; const data = await blobs.get(key); return data ? { name: x.name, data, id: x.id || null } : null; },
    remove(key) {
      return serial(async () => { const s = read(); write({ consent: s.consent, list: s.list.filter((x) => x.key !== key) }); try { await blobs.del(key); } catch { /* yok say */ } });
    },
    clear() {
      return serial(async () => { const s = read(); write({ consent: s.consent, list: [] }); await dropAll(s.list.map((x) => x.key)); });
    },
  };
}

/**
 * OPFS (WHATWG File System) blob arka ucu: kök dizin altında `voltcad-recent/` klasörü.
 * root: () => Promise<FileSystemDirectoryHandle> (navigator.storage.getDirectory)
 */
export function opfsBlobs(root, dirName = 'voltcad-recent') {
  const dir = async () => (await root()).getDirectoryHandle(dirName, { create: true });
  return {
    async put(key, data) { const fh = await (await dir()).getFileHandle(key, { create: true }); await writeToHandle(fh, data); },
    async get(key) { try { const f = await (await (await dir()).getFileHandle(key)).getFile(); return await f.arrayBuffer(); } catch { return null; } },
    async del(key) { try { await (await dir()).removeEntry(key); } catch { /* yok */ } },
    async clear() { try { await (await root()).removeEntry(dirName, { recursive: true }); } catch { /* yok */ } },
  };
}

// ------------------------------------------------------------------ paylaşım hedefi (Web Share Target)

/** URL'de paylaşım hedefi dönüşü var mı? → dosya sayısı (yoksa -1) */
export function shareTargetCount(search) {
  const p = new URLSearchParams(String(search || ''));
  if (!p.has(SHARE_PARAM)) return -1;
  const n = Number(p.get(SHARE_PARAM));
  return Number.isInteger(n) && n >= 0 ? Math.min(n, SHARE_MAX_FILES) : 0;
}
/** Paylaşım parametresi çıkarılmış arama dizgesi ('' ya da '?a=b') */
export function stripShareParam(search) {
  const p = new URLSearchParams(String(search || ''));
  p.delete(SHARE_PARAM);
  const s = p.toString();
  return s ? '?' + s : '';
}
/** Paylaşılan dosya adı başlığı → güvenli ad (yol ayraçları ve denetim karakterleri atılır) */
export function sharedFileName(header, i = 0) {
  let n = '';
  try { n = decodeURIComponent(String(header || '')); } catch { n = String(header || ''); }
  // eslint-disable-next-line no-control-regex
  n = n.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return n || `paylasilan-${i + 1}`;
}

/** Uzantısız paylaşılan dosyanın (Android içerik kimliği) türü ilk baytlardan → 'dwg' | 'dxf' | 'pdf' | null */
export function sniffDrawingExt(data) {
  const s = String.fromCharCode(...new Uint8Array(data).subarray(0, 1024));
  if (/^AC10\d\d/.test(s)) return 'dwg';
  if (s.includes('%PDF-')) return 'pdf';
  return /^AutoCAD Binary DXF|^(?:\xef\xbb\xbf)?\s*(?:999\r?\n[^\n]*\n\s*)*0\r?\n\s*SECTION/.test(s) ? 'dxf' : null;
}

/** Manifest share_target girdisi (public/manifest.webmanifest ile aynı tutulur; test eşitliği denetler) */
export const SHARE_TARGET_MANIFEST = Object.freeze({
  action: './?' + SHARE_PARAM + '=1',
  method: 'POST',
  enctype: 'multipart/form-data',
  params: {
    title: 'title', text: 'text', url: 'url',
    files: [{ name: 'files', accept: ['.dwg', '.dxf', '.vcad', 'application/acad', 'application/x-dwg', 'image/vnd.dwg', 'application/dxf', 'image/vnd.dxf', 'application/x-voltcad'] }],
  },
});

/**
 * SW'ye eklenen paylaşım hedefi alıcısı (vite.config.js swSource sarmalayıcısı üretilen sw.js'in SONUNA ekler).
 * Kapsam içindeki `?share-target` POST isteği: form dosyaları SHARE_CACHE önbelleğine konur, sayfa `?share-target=<n>`
 * adresine 303 ile yönlenir; sayfa (src/ext/pwafiles.js) dosyaları önbellekten alıp açar ve önbelleği boşaltır.
 * Ağ isteği yapılmaz; dosyalar cihazda kalır.
 * Güvenlik: yalnız gezinme (mode 'navigate') POST'ları alınır; Fetch Metadata başlığı açıkça 'cross-site'/'same-site'
 * diyorsa (başka sitenin formu) dosya alınmadan uygulama köküne yönlenilir. SW'ye gelen isteklerde Sec-Fetch-* başlığı
 * bulunmayabilir ve işletim sistemi paylaşımında 'none' beklenir (doğrulanmalı); asıl koruma sayfadaki onaydır:
 * paylaşılan dosya kullanıcı "Aç" demeden açılmaz ve kopyalanmaz (src/ext/pwafiles.js consumeShareTarget).
 * Önbellek geçicidir: sayfa her yüklenişte boşaltır; SW güncellemesi (pwa-kabuk activate) de siler.
 */
export function shareTargetSwSource() {
  return `
// --- pwa-dosya: Web Share Target alıcısı (otomatik üretildi: src/platform/files.js shareTargetSwSource) ---
const SHARE_CACHE = ${JSON.stringify(SHARE_CACHE)};
const SHARE_PARAM = ${JSON.stringify(SHARE_PARAM)};
const SHARE_MAX_FILES = ${SHARE_MAX_FILES};
const SHARE_MAX_BYTES = ${SHARE_MAX_BYTES};
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'POST') return;
  const u = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname) || !u.searchParams.has(SHARE_PARAM)) return;
  if (req.mode !== 'navigate') return;
  const site = (req.headers && req.headers.get && req.headers.get('sec-fetch-site')) || '';
  if (site === 'cross-site' || site === 'same-site') { e.respondWith(Response.redirect(scope.href, 303)); return; }
  e.respondWith((async () => {
    let n = 0;
    try {
      const fd = await req.formData();
      const c = await caches.open(SHARE_CACHE);
      for (const k of await c.keys()) await c.delete(k);
      let total = 0;
      for (const f of fd.getAll('files')) {
        if (n >= SHARE_MAX_FILES) break;
        if (!f || typeof f !== 'object' || typeof f.name !== 'string') continue;
        total += f.size || 0;
        if (total > SHARE_MAX_BYTES) break;
        await c.put(new Request(new URL('__share/' + n, scope).href), new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-voltcad-name': encodeURIComponent(f.name) } }));
        n++;
      }
    } catch (_) { /* bozuk form: boş dönüş */ }
    return Response.redirect(new URL('./?' + SHARE_PARAM + '=' + n, scope).href, 303);
  })());
});
`;
}

// ------------------------------------------------------------------ açılan dosyanın üzerine kaydetme (Ü5.7)

/** Dosya durumu: diskte başkası değiştirdi mi (File: lastModified + size) */
export const fileStamp = (f) => (f && Number.isFinite(f.lastModified) ? { t: f.lastModified, size: f.size } : null);
/**
 * Tutamağın gösterdiği dosya bilinen durumdan farklı mı → 'same' | 'changed' | 'missing'. Bilinen durum yoksa 'same'
 * sayılır (denetlenemez).
 */
export async function diskState(handle, stamp) {
  let f;
  try { f = await handle.getFile(); } catch (err) { return err?.name === 'NotFoundError' ? 'missing' : 'same'; } // izin yoksa yazarken sorulur
  const now = fileStamp(f);
  return !stamp || !now || (now.t === stamp.t && now.size === stamp.size) ? 'same' : 'changed';
}
