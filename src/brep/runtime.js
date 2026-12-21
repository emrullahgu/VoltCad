// OCCT WASM çalışma zamanı istemcisi: tembel yükleme, onaylı tek seferlik indirme, yerel önbellek, işçi + satır içi yedek.
// Saf mantık, DOM yok (tarayıcı API'leri varsayılan olarak globalThis'ten alınır, hepsi enjekte edilebilir).
// Belge: docs/features/brep-runtime.md
//
//   import { getBrepRuntime } from '../brep/runtime.js';
//   const rt = getBrepRuntime();
//   const r = await rt.tryEnsure();            // indirme SORMADAN: önbellekte yoksa {ok:false, error} → ağ (mesh) yoluna düş
//   if (r.ok) {
//     const v = await rt.withScope(async (s) => { const b = await s.call('makeBox', 20, 20, 20); return s.call('getVolume', b); });
//   }
//   await rt.ensure({ interactive: true });    // yalnız kullanıcı eylemiyle: onay diyaloğu (configure({consent})) → indir
//
// Tutamaçlar (ShapeHandle = sayı) çekirdek örneğine özeldir; `generation` değişirse (işçi çöktü, terminate, yeniden yükleme)
// eski tutamaçlar geçersizdir ve yeni çekirdekte AYNI sayı başka bir şekli gösterebilir. Bu yüzden:
//   - çökme anında işçide bekleyen 'call' istekleri yeniden çalıştırılMAZ, STALE_HANDLE ile reddedilir;
//   - tutamaç tutan çağıran callIn(gen, …) ya da withScope içindeki s.call kullanır: kuşak değiştiyse STALE_HANDLE;
//   - kalıcı veri BRep/STEP metni olarak saklanır ve gerekince yeniden kurulur (brep-solid-model).
import { BrepRuntimeError, BREP_ERR, fromWire } from './errors.js';
import { OCCT_VERSION, OCCT_CACHE_KEY, OCCT_WASM, OCCT_SOURCES, OCCT_SIGNATURE, downloadSummary, glueBaseFor } from './manifest.js';
import { detectWasmFeatures, validateBinary } from './caps.js';
import { fetchPinnedWasm, sha256Hex, wasmFromFile } from './fetcher.js';
import { pickStore, pruneStore, memoryStore } from './store.js';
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
  let epoch = 0; // terminate() sayacı: süren ensure() / kurtarma bunu görünce iptal olur
  let scopeSeq = 0; // kapsam kimlikleri çalışma zamanı boyunca tekil (çekirdek değişse de yeniden kullanılmaz)
  let w = null, wReady = null, seq = 0;
  let inline = null; // dispatcher
  const pend = new Map();

  const emit = (type, data) => {
    try { cfg.onEvent?.(type, data); } catch { /* yok say */ }
    for (const fn of listeners) { try { fn(type, data); } catch { /* yok say */ } }
  };
  const setState = (s, err = null) => { state = s; lastError = err; emit('state', { state: s, error: err }); };
  let storeP = null;
  /** Depo (ilk kullanımda çalıştığı denenerek seçilir: desktop → opfs → cache → memory) */
  const store = async () => {
    if (cfg.store) return cfg.store;
    storeP ||= Promise.resolve(pickStore()).then((st) => (cfg.store ||= st), () => (cfg.store ||= memoryStore()));
    return storeP;
  };
  const terminated = () => new BrepRuntimeError(BREP_ERR.TERMINATED);
  const stale = (gen) => new BrepRuntimeError(BREP_ERR.STALE_HANDLE, { from: gen, to: generation });
  const fetchImpl = () => cfg.fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const glueBase = () => {
    const g = cfg.glueBase || defaultGlueBase();
    if (!g) throw new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: 'glueBase' });
    return g;
  };

  // ---------------------------------------------------------------- önbellek
  async function readCached() {
    let rec = null;
    try { rec = await (await store()).get(cfg.key); } catch { rec = null; }
    if (!rec || !rec.bytes || !rec.bytes.length) return null;
    const want = rec.meta?.modified ? rec.meta.sha256 : cfg.wasm.sha256;
    if (!want || (await sha256Hex(rec.bytes)) !== want) { // bozulmuş / kurcalanmış kayıt kullanılmaz
      try { await (await store()).remove(cfg.key); } catch { /* yok say */ }
      return null;
    }
    return rec;
  }

  async function download() {
    const egress = cfg.egress;
    // egress-gate kuruluysa indirme kapının egressSend yolundan gider (rıza + önizleme + denetim kaydı); yalnız egress-gate
    // API'si hiç yokken doğrudan fetch (egress-link.js wrapFetch)
    const f = egress?.wrapFetch ? egress.wrapFetch(fetchImpl()) : fetchImpl();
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
    try { const st = await store(); await st.put(cfg.key, r.bytes, m); await pruneStore(st, cfg.key); } catch (err) { console.warn('OCCT önbelleğe yazılamadı', err); }
    return { bytes: r.bytes, meta: m };
  }

  // ---------------------------------------------------------------- işçi / satır içi
  function rejectAll(err) {
    const list = [...pend.values()];
    pend.clear();
    for (const p of list) { clearTimeout(p.t); p.reject(err); }
  }

  async function startInline(bytes, ep = epoch) {
    const kernel = await cfg.kernelFactory({ glueBase: safeGlue(), wasm: bytes, version: OCCT_VERSION });
    if (ep !== epoch) { try { kernel?.[Symbol.dispose]?.(); } catch { /* yok say */ } throw terminated(); }
    inline = createDispatcher(kernel, { version: OCCT_VERSION });
    mode = 'inline';
    generation++;
  }
  const safeGlue = () => { try { return glueBase(); } catch { return null; } };

  function post(op, payload, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const p = { op, payload, gen: generation, resolve, reject, t: null };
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

  /** Tutamaç taşımayan (yeni çekirdekte güvenle yeniden çalıştırılabilen) işlemler */
  const REPLAYABLE = new Set(['info', 'checkpoint']);

  let recovering = null;
  /**
   * İşçi çöktü / asıldı: işçiyi kapat, satır içi çekirdeği kur. Bekleyen istekler eski çekirdeğin tutamaçlarını taşıyabilir;
   * yeni çekirdek tutamaçları yine 1'den saydığı için bunlar başka şekilleri gösterir. Bu yüzden yalnız tutamaçsız işlemler
   * (info, checkpoint) yeniden çalıştırılır; 'call', 'scopeOpen', 'scopeClose', 'releaseSince' STALE_HANDLE ile reddedilir
   * (çağıran kayıtlı BRep/STEP verisinden yeniden kurar).
   */
  function crashed(err) {
    if (!w) return;
    const dead = w;
    const ep = epoch;
    w = null; wReady = null;
    try { dead.terminate(); } catch { /* yok say */ }
    const list = [...pend.values()];
    pend.clear();
    for (const p of list) clearTimeout(p.t);
    emit('fallback', { reason: err?.code || BREP_ERR.WORKER_CRASH, error: err });
    recovering = (async () => {
      const rec = await readCached();
      if (ep !== epoch) throw terminated();
      if (!rec) throw new BrepRuntimeError(BREP_ERR.WORKER_CRASH);
      await startInline(rec.bytes, ep);
    })();
    recovering.then(
      () => {
        recovering = null;
        for (const p of list) {
          if (p.op === 'init') { p.resolve({ shapeCount: 0 }); continue; }
          if (!REPLAYABLE.has(p.op)) { p.reject(stale(p.gen)); continue; }
          inline.run(p.op, p.payload).then(p.resolve, (e) => p.reject(fromWire(toWire(e))));
        }
      },
      (e) => {
        recovering = null;
        if (ep === epoch) setState('failed', e); // terminate() sonrası durum terminate'in ('idle')
        for (const p of list) p.reject(ep === epoch ? e : terminated());
      },
    );
  }

  async function start(bytes, ep = epoch) {
    const useWorker = cfg.worker !== false && (cfg.WorkerImpl || typeof Worker !== 'undefined');
    if (useWorker) {
      w = spawnWorker();
      if (w) {
        const copy = bytes.slice(); // aktarılan tampon işçiye geçer; çağıranın baytları bozulmaz
        wReady = post('init', { glueBase: glueBase(), wasm: copy.buffer, version: OCCT_VERSION }, [copy.buffer]);
        try {
          await wReady;
          if (ep !== epoch) throw terminated();
          if (w) { mode = 'worker'; generation++; return; }
          if (recovering) await recovering.catch(() => {});
          if (ep !== epoch) throw terminated();
          if (inline) return; // init sırasında çöktü ve satır içine geçildi
        } catch (err) {
          // terminate() yüklemeyi durdurdu: satır içine DÜŞMEZ, geri düşme olayı yok
          if (ep !== epoch) throw terminated();
          // işçide başlatılamadı (ör. modül işçisi desteklenmiyor) → satır içi
          try { w?.terminate(); } catch { /* yok say */ }
          w = null; wReady = null;
          emit('fallback', { reason: BREP_ERR.LOAD_FAILED, error: err });
        }
      }
    }
    await startInline(bytes, ep);
  }

  // ---------------------------------------------------------------- genel API
  async function ensure({ interactive = false } = {}) {
    if (state === 'ready') return status();
    if (ensuring) return ensuring;
    const ep = epoch;
    const cancelled = () => ep !== epoch;
    let mine = null, settled = false; // eşzamanlı (ilk await'ten önce) biten yükleme 'ensuring'de asılı kalmasın
    mine = (async () => {
      const t0 = now();
      setState('loading');
      try {
        const caps = cfg.caps();
        if (!caps.ok) throw new BrepRuntimeError(BREP_ERR.UNSUPPORTED, { missing: caps.missing.join(', ') });
        const rec = await acquire({ interactive });
        if (cancelled()) throw terminated();
        if (!cfg.validate(rec.bytes)) throw new BrepRuntimeError(BREP_ERR.UNSUPPORTED, { missing: 'validate' });
        meta = rec.meta || null;
        source = meta?.source || null;
        try { await start(rec.bytes, ep); } catch (err) {
          throw err instanceof BrepRuntimeError ? err : new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: String(err?.message || err) }, { cause: err });
        }
        if (cancelled()) throw terminated();
        loadMs = Math.round(now() - t0);
        setState('ready');
        return status();
      } catch (err) {
        // terminate() bu yüklemeyi durdurdu: durum terminate'indir ('idle'), geri düşme iletisi yok
        if (cancelled()) throw err?.code === BREP_ERR.TERMINATED ? err : terminated();
        setState(err?.code === BREP_ERR.UNSUPPORTED ? 'unsupported' : err?.code === BREP_ERR.NO_CONSENT ? 'idle' : 'failed', err);
        // Onay yokluğu sessizdir (ağ yolu uyarısız sürer); diğer nedenlerde arayüz bir kez Türkçe ileti gösterir
        if (err?.code !== BREP_ERR.NO_CONSENT) emit('fallback', { reason: err?.code || BREP_ERR.LOAD_FAILED, error: err });
        throw err;
      } finally {
        settled = true;
        if (mine && ensuring === mine) ensuring = null;
      }
    })();
    if (!settled) ensuring = mine;
    return mine;
  }

  /** Atmayan sürüm: {ok: true, status} | {ok: false, error} — ağ (mesh) yoluna düşmek için */
  async function tryEnsure(opts = {}) {
    try { return { ok: true, status: await ensure(opts) }; } catch (error) { return { ok: false, error }; }
  }

  /** Çekirdek hazır (gerekirse önbellekten yüklenir; çökme kurtarması bitmiş) */
  async function ready() {
    if (state !== 'ready') await ensure({ interactive: false });
    if (recovering) await recovering.catch(() => {});
    if (!w && !inline) await ensure({ interactive: false });
  }

  /**
   * İstek gönder. gen verilirse istek yalnız o çekirdek kuşağında çalışır; kuşak değiştiyse STALE_HANDLE
   * (eski tutamaç yeni çekirdekte başka bir şekli göstermesin).
   */
  async function run(op, payload, { gen = null } = {}) {
    const ep = epoch;
    // hazırsa beklemeden gönder (istek, hemen ardından çağrılan terminate()'ten önce kuyruğa girer)
    if (state !== 'ready' || recovering || (!w && !inline)) {
      await ready();
      if (ep !== epoch) throw terminated(); // beklerken terminate() çağrıldı
    }
    if (gen != null && gen !== generation) throw stale(gen);
    if (w) return post(op, payload);
    if (!inline) throw new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: 'kernel' });
    try { return await inline.run(op, payload); } catch (err) { throw fromWire(toWire(err)); }
  }

  /** Çekirdek yöntemi çağır: call('makeBox', 20, 20, 20). Tutamaç argümanı varsa callIn / withScope tercih edin. */
  const call = (method, ...args) => run('call', { method, args });
  /** Yalnız gen kuşağında çağır (tutamaçlar o kuşakta üretildiyse): kuşak değiştiyse STALE_HANDLE */
  const callIn = (gen, method, ...args) => run('call', { method, args }, { gen });

  /**
   * Kapsam: fn(s) içinde s.call ile üretilen tutamaçlar sonunda bırakılır. Eşzamanlı kapsamlar güvenlidir: her kapsam
   * YALNIZ kendi s.call çağrılarının ürettiği tutamaçları bırakır (host.js sahiplik izleme). rt.call ile üretilenler kapsama
   * ait değildir, bırakılmaz. s.call kapsamın kuşağına bağlıdır: çekirdek değişirse STALE_HANDLE. s.generation: kapsam kuşağı.
   */
  async function withScope(fn) {
    await ready();
    const gen = generation;
    const sid = ++scopeSeq;
    await run('scopeOpen', { scope: sid }, { gen });
    const s = Object.create(api, {
      call: { value: (method, ...args) => run('call', { method, args, scope: sid }, { gen }) },
      generation: { value: gen },
    });
    try { return await fn(s); } finally {
      if (generation === gen) { try { await run('scopeClose', { scope: sid }, { gen }); } catch { /* yok say */ } }
    }
  }

  /** İşçiyi / çekirdeği kapat. Bekleyenler TERMINATED ile reddedilir; sonraki istek yeniden yükler (önbellekten). */
  function terminate() {
    epoch++; // süren ensure() / kurtarma iptal olur (satır içine düşmez, 'ready' olmaz)
    ensuring = null;
    rejectAll(terminated());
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
    const kind = (await store()).kind;
    return rec ? { cached: true, meta: rec.meta || {}, bytes: rec.bytes.length, storeKind: kind } : { cached: false, storeKind: kind };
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
    await (await store()).put(cfg.key, wasm, m);
    terminate();
    return { modified, sha256: sha };
  }

  /** Önbellekteki modülü sil (bir sonraki kullanımda yeniden onay istenir) */
  async function remove() {
    terminate();
    await (await store()).remove(cfg.key);
    meta = null; source = null;
  }

  function configure(patch = {}) {
    for (const k of Object.keys(patch)) if (patch[k] !== undefined) cfg[k] = patch[k];
    return api;
  }

  const api = {
    ensure, tryEnsure, call, callIn, run, withScope, terminate, status, cacheInfo, installFromFile, remove, configure,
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
