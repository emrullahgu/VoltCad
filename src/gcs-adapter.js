// PlaneGCS (FreeCAD Sketcher çözücüsü) için ince adaptör — saf mantık, DOM yok.
//
// Kaynak: @salusoft89/planegcs 1.3.0 — FreeCAD src/Mod/Sketcher/App/planegcs'in WebAssembly derlemesi ve
// GcsWrapper sarmalayıcısı (LGPL-2.0-or-later; FreeCAD planegcs LGPL-2.1-or-later). Kod kopyalanmaz; paket
// bağımlılık olarak tembel yüklenir (dinamik import) ve yalnız genel API'si kullanılır:
//   GcsWrapper.push_primitives_and_params → solve(DogLeg) → apply_solution, gcs.dof(),
//   get_gcs_conflicting_constraints / get_gcs_redundant_constraints (FreeCAD System::diagnose — rank gösteren QR).
//
// Yükleme: loadGcs() eşzamansızdır (WASM). Yüklenene ya da yükleme başarısız olana kadar src/constraints.js
// Gauss–Seidel yedek çözücüsünü kullanır. Tarayıcıda .wasm yolu Vite '?url' ile verilir (src/ext/constraints2.js),
// Node'da (testler) paket kendi yanındaki planegcs.wasm dosyasını okur.

let state = 'idle';        // 'idle' | 'loading' | 'ready' | 'failed' | 'disabled'
let wrapper = null;
let mod = null;            // paket modülü (Algorithm, SolveStatus …)
let lastError = null;
let loading = null;
const listeners = new Set();

/** PlaneGCS hazır mı (eşzamanlı çözüm yapılabilir mi) */
export const gcsReady = () => state === 'ready' && !!wrapper;

/** Durum bilgisi: {state, error} */
export const gcsStatus = () => ({ state, error: lastError ? String(lastError?.message || lastError) : null });

/** Hazır olunca (ya da başarısız olunca) çağrılır; dönüş: aboneliği kaldıran fonksiyon */
export function onGcsState(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = () => { for (const f of listeners) { try { f(gcsStatus()); } catch { /* yok say */ } } };

/**
 * PlaneGCS'i tembel yükler. Birden çok çağrı aynı sözü (promise) paylaşır.
 * @param {{wasmUrl?: string, importer?: () => Promise<object>}} opts  wasmUrl: tarayıcıda .wasm adresi
 * @returns {Promise<boolean>} hazırsa true
 */
export function loadGcs(opts = {}) {
  if (state === 'ready') return Promise.resolve(true);
  if (state === 'disabled') return Promise.resolve(false);
  if (loading) return loading;
  state = 'loading'; lastError = null;
  loading = (async () => {
    try {
      const m = await (opts.importer ? opts.importer() : import('@salusoft89/planegcs'));
      const module = await m.init_planegcs_module(opts.wasmUrl ? { locateFile: () => opts.wasmUrl } : undefined);
      const gcs = new module.GcsSystem();
      const w = new m.GcsWrapper(gcs, module);
      try { w.debug_mode = m.DebugMode?.NoDebug ?? 0; } catch { /* eski sürüm */ }
      mod = m; wrapper = w; state = 'ready';
      notify();
      return true;
    } catch (err) {
      lastError = err; wrapper = null; state = 'failed';
      notify();
      return false;
    } finally { loading = null; }
  })();
  return loading;
}

/** Testler / kullanıcı tercihi: PlaneGCS'i devre dışı bırak (yedek çözücü kullanılır) ya da yeniden etkinleştir */
export function setGcsEnabled(on) {
  if (!on) { state = 'disabled'; notify(); return; }
  if (state === 'disabled') state = wrapper ? 'ready' : 'idle';
  notify();
}

const ALG_DOGLEG = 2;
let oomLimit = Infinity;   // belleğin yetmediği görülen en küçük taslak boyutu (ilkel sayısı)
/** PlaneGCS'e gönderilen taslak boyutu sınırı (ilkel sayısı; Infinity: sınırsız). n verilirse ayarlar (0: sınırı kaldır) */
export function gcsSizeLimit(n) { if (n !== undefined) oomLimit = n > 0 ? n : Infinity; return oomLimit; }
const OK = new Set([0, 1]); // SolveStatus.Success, Converged

/**
 * Bir PlaneGCS taslağını çözer (eşzamanlı). primitives: planegcs ilkel nesneleri (geometri önce, sonra kısıtlar).
 * @param {object[]} primitives
 * @param {{apply?: boolean, maxIter?: number, algorithm?: number}} opts  apply=false: yalnız teşhis (çözüm geometriye aktarılmaz); algorithm: 0 BFGS, 1 LM, 2 DogLeg (varsayılan)
 * @returns {{ok:boolean, status:number, dof:number, conflicting:string[], redundant:string[], partial:string[], values: Map<string, object>|null}|null}
 *          values: id → çözülmüş ilkel (yalnız ok ve apply ise). PlaneGCS hazır değilse null.
 */
export function solveSketch(primitives, opts = {}) {
  if (!gcsReady()) return null;
  // WASM belleği sınırlıdır: büyük taslak (yüzlerce çizgi) 'Aborted(OOM)' ile düşer. Düştüğü boyut hatırlanır; o boyut ve
  // üstündeki taslaklar hiç denenmez (her denemede ~0,2 s kaybediliyordu) — çağıran yedek çözücüye geçer.
  if (primitives.length >= oomLimit) return { ok: false, status: -1, dof: -1, conflicting: [], redundant: [], partial: [], values: null, error: 'OOM', oom: true };
  const w = wrapper;
  try {
    w.clear_data();
    if (opts.maxIter) { try { w.set_max_iterations(opts.maxIter); } catch { /* yok say */ } }
    w.push_primitives_and_params(primitives);
    const status = w.solve(opts.algorithm ?? mod?.Algorithm?.DogLeg ?? ALG_DOGLEG);
    let dof = -1;
    try { dof = w.gcs.dof(); } catch { /* yok say */ }
    const conflicting = safeList(() => w.get_gcs_conflicting_constraints());
    const redundant = safeList(() => w.get_gcs_redundant_constraints());
    const partial = safeList(() => w.get_gcs_partially_redundant_constraints());
    const ok = OK.has(status);
    let values = null;
    if (ok && opts.apply !== false) {
      w.apply_solution();
      values = new Map();
      for (const p of w.sketch_index.get_primitives()) values.set(p.id, p);
    }
    return { ok, status, dof, conflicting, redundant, partial, values };
  } catch (err) {
    lastError = err;
    const error = String(err?.message || err), oom = /OOM|out of memory/i.test(error);
    if (oom) oomLimit = Math.min(oomLimit, primitives.length);
    return { ok: false, status: -1, dof: -1, conflicting: [], redundant: [], partial: [], values: null, error, oom };
  } finally {
    try { w.clear_data(); } catch { /* yok say */ }
  }
}

function safeList(fn) { try { const a = fn(); return Array.isArray(a) ? a.filter((x) => x != null).map(String) : []; } catch { return []; } }
