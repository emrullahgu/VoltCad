// OCCT WASM çalışma zamanı istemcisi: tembel yükleme, onaylı tek seferlik indirme, yerel önbellek, işçi + satır içi yedek.
// Saf mantık, DOM yok (tarayıcı API'leri varsayılan olarak globalThis'ten alınır, hepsi enjekte edilebilir).
// Belge: docs/features/brep-runtime.md
//
//   import { getBrepRuntime } from '../brep/runtime.js';
//   const rt = getBrepRuntime();
//   const r = await rt.tryEnsure();            // indirme SORMADAN: önbellekte yoksa {ok:false, error} → ağ (mesh) yoluna düş
//   if (r.ok) {
//     const v = await rt.withScope(async () => { const b = await rt.call('makeBox', 20, 20, 20); return rt.call('getVolume', b); });
//   }
//   await rt.ensure({ interactive: true });    // yalnız kullanıcı eylemiyle: onay diyaloğu (configure({consent})) → indir
//
// Tutamaçlar (ShapeHandle = sayı) çekirdek örneğine özeldir; `generation` değişirse (işçi çöktü, terminate, yeniden yükleme)
// eski tutamaçlar geçersizdir — kalıcı veri BRep/STEP metni olarak saklanmalıdır (brep-solid-model).
import { BrepRuntimeError, BREP_ERR, fromWire } from './errors.js';
import { OCCT_VERSION, OCCT_CACHE_KEY, OCCT_WASM, OCCT_SOURCES, OCCT_SIGNATURE, downloadSummary, glueBaseFor } from './manifest.js';
import { detectWasmFeatures, validateBinary } from './caps.js';
import { fetchPinnedWasm, sha256Hex, wasmFromFile } from './fetcher.js';
import { pickStore, pruneStore } from './store.js';
import { initKernel, createDispatcher, toWire } from './host.js';

const now = () => (globalThis.performance?.now ? performance.now() : Date.now());

function defaultWorker() {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'voltcad-occt' });
}
function defaultKernelFactory(a) {
  if (!a.glueBase) throw new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: 'glueBase' });
  return initKernel(a);
}
function defaultGlueBase() {
  const base = globalThis.document?.baseURI || globalThis.location?.href;
  return base ? glueBaseFor(base) : null;
}

/**
 * @param {object} o
 * @param {object}   [o.store]        önbellek (store.js; varsayılan pickStore())
 * @param {Function} [o.fetchImpl]    indirme için fetch
 * @param {object[]} [o.sources]      sabit kaynaklar (manifest.js)
 * @param {(summary)=>Promise<boolean>} [o.consent]  onay diyaloğu; yoksa indirme YAPILMAZ
 * @param {{allow:(origin)=>any, grant:Function, revoke:Function}} [o.egress]  çıkış kapısı (egress-link.js); yoksa yerel tek seferlik
 * @param {string}   [o.glueBase]     public/wasm/occt/<sürüm>/ mutlak adresi
 * @param {boolean|'auto'} [o.worker] false → hep satır içi
 * @param {Function} [o.WorkerImpl]   () => Worker benzeri (testler)
 * @param {number}   [o.timeout]      istek başına ms (0 = yok)
 * @param {Function} [o.caps]         () => detectWasmFeatures() sonucu
 * @param {Function} [o.validate]     (bytes) => bool (motor ikiliyi derleyebilir mi)
 * @param {Function} [o.kernelFactory] ({glueBase, wasm}) => Promise<OcctKernel> (satır içi; testler)
 * @param {Function} [o.verifySignature] (bytes, {signature, version}) => Promise<boolean> — mağaza güven zinciri kancası
 * @param {Function} [o.onEvent]      (type, data) — 'state' | 'progress' | 'fallback'
 */
export function createBrepRuntime(o = {}) {
  const cfg = {
    store: null, fetchImpl: null, sources: OCCT_SOURCES, consent: null, egress: null, glueBase: null,
    worker: 'auto', WorkerImpl: null, timeout: 0, caps: detectWasmFeatures, validate: validateBinary,
    kernelFactory: defaultKernelFactory, verifySignature: null, onEvent: null, wasm: OCCT_WASM, key: OCCT_CACHE_KEY,
    ...o,
  };
  const listeners = new Set();
  let state = 'idle'; // idle | loading | ready | unsupported | failed
  let mode = null; // 'worker' | 'inline'
  let lastError = null, loadMs = null, generation = 0, source = null, meta = null;
  let ensuring = null;
  let w = null, wReady = null, seq = 0;
  let inline = null; // dispatcher
  const pend = new Map();

  const emit = (type, data) => {
    try { cfg.onEvent?.(type, data); } catch { /* yok say */ }
    for (const fn of listeners) { try { fn(type, data); } catch { /* yok say */ } }
  };
  const setState = (s, err = null) => { state = s; lastError = err; emit('state', { state: s, error: err }); };
  const store = () => (cfg.store ||= pickStore());
  const fetchImpl = () => cfg.fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const glueBase = () => {
    const g = cfg.glueBase || defaultGlueBase();
    if (!g) throw new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: 'glueBase' });
    return g;
  };

  // ---------------------------------------------------------------- önbellek
  async function readCached() {
    let rec = null;
    try { rec = await store().get(cfg.key); } catch { rec = null; }
    if (!rec || !rec.bytes || !rec.bytes.length) return null;
    const want = rec.meta?.modified ? rec.meta.sha256 : cfg.wasm.sha256;
    if (!want || (await sha256Hex(rec.bytes)) !== want) { // bozulmuş / kurcalanmış kayıt kullanılmaz
      try { await store().remove(cfg.key); } catch { /* yok say */ }
      return null;
    }
    return rec;
  }

  async function download() {
    const f = fetchImpl();
    const egress = cfg.egress;
    const allowSource = async (src) => {
      const origin = new URL(src.url).origin;
      return egress ? !!(await egress.allow(origin)) : true;
    };
    egress?.grant?.();
    try {
      const r = await fetchPinnedWasm({
        sources: cfg.sources, fetchImpl: f, wasm: cfg.wasm, allowSource,
        onProgress: (p) => emit('progress', p),
      });
      if (cfg.verifySignature && !(await cfg.verifySignature(r.bytes, { signature: OCCT_SIGNATURE, version: OCCT_VERSION }))) {
        throw new BrepRuntimeError(BREP_ERR.SIGNATURE);
      }
      return r;
    } finally {
      egress?.revoke?.();
    }
  }

  async function acquire({ interactive }) {
    let rec = await readCached();
    if (rec) return rec;
    if (!interactive || typeof cfg.consent !== 'function') throw new BrepRuntimeError(BREP_ERR.NO_CONSENT);
    const ok = await cfg.consent(downloadSummary(cfg.sources));
    if (!ok) throw new BrepRuntimeError(BREP_ERR.NO_CONSENT);
    const r = await download();
    const m = { version: OCCT_VERSION, sha256: cfg.wasm.sha256, modified: false, source: r.source, at: new Date().toISOString() };
    try { await store().put(cfg.key, r.bytes, m); await pruneStore(store(), cfg.key); } catch (err) { console.warn('OCCT önbelleğe yazılamadı', err); }
    return { bytes: r.bytes, meta: m };
  }

  // ---------------------------------------------------------------- işçi / satır içi
  function rejectAll(err) {
    const list = [...pend.values()];
    pend.clear();
    for (const p of list) { clearTimeout(p.t); p.reject(err); }
  }

  async function startInline(bytes) {
    const kernel = await cfg.kernelFactory({ glueBase: safeGlue(), wasm: bytes, version: OCCT_VERSION });
    inline = createDispatcher(kernel, { version: OCCT_VERSION });
    mode = 'inline';
    generation++;
  }
  const safeGlue = () => { try { return glueBase(); } catch { return null; } };

  function post(op, payload, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const p = { op, payload, resolve, reject, t: null };
      if (cfg.timeout > 0 && op !== 'init') {
        p.t = setTimeout(() => {
          pend.delete(id);
          reject(new BrepRuntimeError(BREP_ERR.TIMEOUT, { ms: cfg.timeout }));
          crashed(new BrepRuntimeError(BREP_ERR.TIMEOUT, { ms: cfg.timeout })); // asılı işçi: kalanlar satır içinde
        }, cfg.timeout);
      }
      pend.set(id, p);
      try { w.postMessage({ id, op, payload }, transfer); } catch (err) { pend.delete(id); clearTimeout(p.t); reject(fromWire(toWire(err))); }
    });
  }

  function spawnWorker() {
    let wk = null;
    try { wk = cfg.WorkerImpl ? cfg.WorkerImpl() : defaultWorker(); } catch { wk = null; }
    if (!wk) return null;
    wk.onmessage = (e) => {
      const { id, ok, result, error } = e.data || {};
      const p = pend.get(id);
      if (!p) return;
      pend.delete(id);
      clearTimeout(p.t);
      if (ok) p.resolve(result); else p.reject(fromWire(error));
    };
    wk.onerror = (ev) => { try { ev?.preventDefault?.(); } catch { /* yok say */ } crashed(new BrepRuntimeError(BREP_ERR.WORKER_CRASH)); };
    wk.onmessageerror = () => crashed(new BrepRuntimeError(BREP_ERR.WORKER_CRASH));
    return wk;
  }

  let recovering = null;
  /** İşçi çöktü / asıldı: işçiyi kapat, satır içi çekirdeği kur, bekleyen istekleri orada yeniden çalıştır */
  function crashed(err) {
    if (!w) return;
    const dead = w;
    w = null; wReady = null;
    try { dead.terminate(); } catch { /* yok say */ }
    const list = [...pend.values()];
    pend.clear();
    for (const p of list) clearTimeout(p.t);
    emit('fallback', { reason: err?.code || BREP_ERR.WORKER_CRASH, error: err });
    recovering = (async () => {
      const rec = await readCached();
      if (!rec) throw new BrepRuntimeError(BREP_ERR.WORKER_CRASH);
      await startInline(rec.bytes);
    })();
    recovering.then(
      () => { recovering = null; for (const p of list) { if (p.op === 'init') { p.resolve({ shapeCount: 0 }); continue; } inline.run(p.op, p.payload).then(p.resolve, (e) => p.reject(fromWire(toWire(e)))); } },
      (e) => { recovering = null; setState('failed', e); for (const p of list) p.reject(e); },
    );
  }

  async function start(bytes) {
    const useWorker = cfg.worker !== false && (cfg.WorkerImpl || typeof Worker !== 'undefined');
    if (useWorker) {
      w = spawnWorker();
      if (w) {
        const copy = bytes.slice(); // aktarılan tampon işçiye geçer; çağıranın baytları bozulmaz
        wReady = post('init', { glueBase: glueBase(), wasm: copy.buffer, version: OCCT_VERSION }, [copy.buffer]);
        try {
          await wReady;
          if (w) { mode = 'worker'; generation++; return; }
          if (inline) return; // init sırasında çöktü ve satır içine geçildi
        } catch (err) {
          // işçide başlatılamadı (ör. modül işçisi desteklenmiyor) → satır içi
          try { w?.terminate(); } catch { /* yok say */ }
          w = null; wReady = null;
          emit('fallback', { reason: BREP_ERR.LOAD_FAILED, error: err });
        }
      }
    }
    await startInline(bytes);
  }

  // ---------------------------------------------------------------- genel API
  async function ensure({ interactive = false } = {}) {
    if (state === 'ready') return status();
    if (ensuring) return ensuring;
    ensuring = (async () => {
      const t0 = now();
      setState('loading');
      try {
        const caps = cfg.caps();
        if (!caps.ok) throw new BrepRuntimeError(BREP_ERR.UNSUPPORTED, { missing: caps.missing.join(', ') });
        const rec = await acquire({ interactive });
        if (!cfg.validate(rec.bytes)) throw new BrepRuntimeError(BREP_ERR.UNSUPPORTED, { missing: 'validate' });
        meta = rec.meta || null;
        source = meta?.source || null;
        try { await start(rec.bytes); } catch (err) {
          throw err instanceof BrepRuntimeError ? err : new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: String(err?.message || err) }, { cause: err });
        }
        loadMs = Math.round(now() - t0);
        setState('ready');
        return status();
      } catch (err) {
        setState(err?.code === BREP_ERR.UNSUPPORTED ? 'unsupported' : err?.code === BREP_ERR.NO_CONSENT ? 'idle' : 'failed', err);
        // Onay yokluğu sessizdir (ağ yolu uyarısız sürer); diğer nedenlerde arayüz bir kez Türkçe ileti gösterir
        if (err?.code !== BREP_ERR.NO_CONSENT) emit('fallback', { reason: err?.code || BREP_ERR.LOAD_FAILED, error: err });
        throw err;
      } finally {
        ensuring = null;
      }
    })();
    return ensuring;
  }

  /** Atmayan sürüm: {ok: true, status} | {ok: false, error} — ağ (mesh) yoluna düşmek için */
  async function tryEnsure(opts = {}) {
    try { return { ok: true, status: await ensure(opts) }; } catch (error) { return { ok: false, error }; }
  }

  async function run(op, payload) {
    if (state !== 'ready') await ensure({ interactive: false });
    if (recovering) await recovering.catch(() => {});
    if (w) return post(op, payload);
    if (!inline) await ensure({ interactive: false });
    try { return await inline.run(op, payload); } catch (err) { throw fromWire(toWire(err)); }
  }

  /** Çekirdek yöntemi çağır: call('makeBox', 20, 20, 20) */
  const call = (method, ...args) => run('call', { method, args });

  /** fn süresince üretilen bütün tutamaçları sonunda bırak (tutamaç sayısı sabit kalır) */
  async function withScope(fn) {
    const mark = await run('checkpoint', {});
    try { return await fn(api); } finally { try { await run('releaseSince', { mark }); } catch { /* yok say */ } }
  }

  /** İşçiyi / çekirdeği kapat. Bekleyenler TERMINATED ile reddedilir; sonraki istek yeniden yükler (önbellekten). */
  function terminate() {
    rejectAll(new BrepRuntimeError(BREP_ERR.TERMINATED));
    if (w) { try { w.terminate(); } catch { /* yok say */ } }
    w = null; wReady = null;
    if (inline) { try { inline.run('dispose'); } catch { /* yok say */ } }
    inline = null; mode = null;
    if (state === 'ready' || state === 'loading') setState('idle');
    generation++;
  }

  function status() {
    return { state, mode, version: OCCT_VERSION, loadMs, generation, source, modified: !!meta?.modified, error: lastError, storeKind: cfg.store?.kind || null };
  }

  /** Ağ kullanmadan önbellek durumu */
  async function cacheInfo() {
    const rec = await readCached();
    return rec ? { cached: true, meta: rec.meta || {}, bytes: rec.bytes.length, storeKind: store().kind } : { cached: false, storeKind: store().kind };
  }

  /**
   * Yerel dosyadan kur (.tgz npm paketi ya da .wasm). Ağ yok. Sabit özetle eşleşmeyen ikili yalnız allowModified ile kabul edilir
   * (LGPL-2.1 §6: kullanıcı kütüphaneyi değiştirilmiş sürümüyle değiştirebilir) ve durumda "değiştirilmiş" görünür.
   */
  async function installFromFile(bytes, name = '', { allowModified = false } = {}) {
    const wasm = await wasmFromFile(bytes, name);
    if (!cfg.validate(wasm)) throw new BrepRuntimeError(BREP_ERR.UNSUPPORTED, { missing: 'validate' });
    const sha = await sha256Hex(wasm);
    const modified = sha !== cfg.wasm.sha256;
    if (modified && !allowModified) throw new BrepRuntimeError(BREP_ERR.INTEGRITY);
    const m = { version: OCCT_VERSION, sha256: sha, modified, source: 'file', at: new Date().toISOString() };
    await store().put(cfg.key, wasm, m);
    terminate();
    return { modified, sha256: sha };
  }

  /** Önbellekteki modülü sil (bir sonraki kullanımda yeniden onay istenir) */
  async function remove() {
    terminate();
    await store().remove(cfg.key);
    meta = null; source = null;
  }

  function configure(patch = {}) {
    for (const k of Object.keys(patch)) if (patch[k] !== undefined) cfg[k] = patch[k];
    return api;
  }

  const api = {
    ensure, tryEnsure, call, run, withScope, terminate, status, cacheInfo, installFromFile, remove, configure,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get generation() { return generation; },
    get state() { return state; },
    get mode() { return mode; },
    async info() { return run('info', {}); },
    async shapeCount() { return (await run('info', {})).shapeCount; },
  };
  return api;
}

let shared = null;
/** Uygulama geneli tek örnek (src/ext/brepruntime.js onay diyaloğunu ve çıkış kapısını configure ile bağlar) */
export function getBrepRuntime() { return (shared ||= createBrepRuntime()); }
export function configureBrepRuntime(patch) { return getBrepRuntime().configure(patch); }
/** Testler için */
export function _resetBrepRuntime() { try { shared?.terminate(); } catch { /* yok say */ } shared = null; }
