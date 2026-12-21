// OCCT çekirdek konağı: yapıştırıcıyı (public/wasm/occt/<sürüm>/) yükler, OcctKernel'i doğrulanmış WASM baytlarıyla başlatır
// ve {op, payload} isteklerini çekirdeğe dağıtır. İşçide (worker.js) ve satır içi yedekte AYNI kod çalışır.
// i18n içe aktarmaz (işçide katalog yüklenmez); hatalar düz nesne olarak taşınır, arayüz errors.js ile çevirir.
// Belge: docs/features/brep-runtime.md
import { stepHostOps } from './step-host.js'; // step-io (Dalga 4C): XCAF bileşik işlemleri stepRead / stepWrite

/** Çağrılamayan yöntemler (ham Emscripten nesnelerine erişim ve yaşam döngüsü yalnız konakta) */
export const BLOCKED_METHODS = new Set(['constructor', 'getRawModule', 'getRawKernel', 'releaseAll', 'createXCAFDocument', 'importXCAFFromSTEP']);

/** Hata → postMessage ile taşınabilir düz nesne */
export function toWire(err) {
  if (!err || typeof err !== 'object') return { name: 'Error', message: String(err) };
  const out = { name: err.name || 'Error', message: String(err.message || err) };
  if (err.name === 'BrepRuntimeError') { out.code = err.code; out.params = err.params; }
  if (err.name === 'OcctError') {
    out.occtCode = err.code || null;
    out.operation = err.operation || null;
    if (err.faultyEdges) out.faultyEdges = [...err.faultyEdges];
  }
  return out;
}

/**
 * Sonuçtaki tipli dizilerin tamponları (kopyasız aktarım için; iki düzey derinliğe kadar).
 * exclude: aktarılmayacak tampon (WASM belleği — aktarılırsa çekirdek bozulur; cephe kopya döndürür ama önlem olarak)
 */
export function transferablesOf(result, exclude = null) {
  const out = new Set();
  const add = (b) => { if (b instanceof ArrayBuffer && b !== exclude) out.add(b); };
  const visit = (v, depth) => {
    if (!v || typeof v !== 'object') return;
    if (ArrayBuffer.isView(v)) { add(v.buffer); return; }
    if (v instanceof ArrayBuffer) { add(v); return; }
    if (depth <= 0) return;
    for (const k of Object.keys(v)) visit(v[k], depth - 1);
  };
  visit(result, 2);
  return [...out];
}

/**
 * Yapıştırıcıyı içe aktarıp çekirdeği başlat.
 * @param {{glueBase: string, wasm: Uint8Array|ArrayBuffer, importer?: (url:string)=>Promise<any>, log?: string[]}} o
 *   glueBase: '…/wasm/occt/<sürüm>/' (sonunda '/'); importer: testler için (varsayılan dinamik import)
 */
export async function initKernel({ glueBase, wasm, importer = null, log = null }) {
  const imp = importer || ((u) => import(/* @vite-ignore */ u));
  const [facade, glue] = await Promise.all([imp(glueBase + 'index.js'), imp(glueBase + 'occt-wasm.js')]);
  const factory = glue.default;
  // OCCT stdout'a STEP aktarım istatistikleri basar: konsolu kirletmesin, son satırlar tanı için tutulur
  const sink = (s) => { if (log) { log.push(String(s)); if (log.length > 100) log.shift(); } };
  const createModule = (opts) => factory({ ...opts, print: sink, printErr: sink });
  const bytes = wasm instanceof Uint8Array ? wasm : new Uint8Array(wasm);
  return facade.OcctKernel.init({ createModule, wasm: bytes });
}

/**
 * Çekirdek üzerinde istek dağıtıcı.
 *  op 'call'         {method, args}        → kernel[method](...args)   (BLOCKED_METHODS hariç)
 *  op 'info'         {}                    → {shapeCount, version}
 *  op 'call'         {method, args, scope} → scope verilmişse bu çağrının ürettiği tutamaçlar o kapsama yazılır
 *  op 'scopeOpen'    {scope?}              → kapsam kimliği (number; istemci verirse o — çekirdekler arası tekil)
 *  op 'scopeClose'   {scope}               → YALNIZ bu kapsamın ürettiği tutamaçları bırak (eşzamanlı kapsamlar güvenli)
 *  op 'checkpoint'   {}                    → işaret (number)
 *  op 'releaseSince' {mark}                → bu işaretten sonra üretilen BÜTÜN tutamaçları bırak (başka çağıranlarınki
 *                                            dahil — eşzamanlı kullanımda GÜVENSİZ; withScope bunu kullanmaz)
 *  op 'dispose'      {}                    → çekirdeği kapat
 * Sahiplik: çekirdek tutamaçları artan sayılardır ve her çekirdek çağrısı eşzamanlı (atomik) çalışır; çağrıdan önceki ve
 * sonraki checkpoint() arasındaki kimlikler o çağrının ürettikleridir (ara şekiller dahil; zaten bırakılmışsa yok sayılır).
 * Sonraki birimler (kernel3d-occt-backend, step-io …) bileşik işlemleri buraya `ops` tablosuna ekler (işçide çalışır).
 */
export function createDispatcher(kernel, { version = null } = {}) {
  const scopes = new Map(); // kapsam kimliği → bu kapsamdaki çağrıların ürettiği tutamaçlar
  let scopeSeq = 0;
  const ops = {
    call({ method, args = [], scope = null }) {
      if (typeof method !== 'string' || BLOCKED_METHODS.has(method) || method.startsWith('_') || typeof kernel[method] !== 'function') {
        const e = new Error(method); e.name = 'BrepRuntimeError'; e.code = 'BAD_METHOD'; e.params = { method: String(method) };
        throw e;
      }
      const owned = scope != null ? scopes.get(scope) : null;
      if (!owned) return kernel[method](...args);
      const before = kernel.checkpoint();
      try { return kernel[method](...args); } finally {
        const after = kernel.checkpoint();
        for (let id = before; id < after; id++) owned.add(id);
      }
    },
    scopeOpen({ scope = null } = {}) { const id = scope ?? ++scopeSeq; scopes.set(id, new Set()); return id; },
    scopeClose({ scope }) {
      const owned = scopes.get(scope);
      scopes.delete(scope);
      if (owned) for (const id of owned) { try { kernel.release(id); } catch { /* ara şekil zaten bırakılmış */ } }
      return kernel.shapeCount;
    },
    info() { return { shapeCount: kernel.shapeCount, version }; },
    checkpoint() { return kernel.checkpoint(); },
    releaseSince({ mark }) { kernel.releaseSince(mark); return kernel.shapeCount; },
    dispose() { try { kernel[Symbol.dispose]?.(); } catch { /* yok say */ } return true; },
    ...stepHostOps(kernel), // step-io: stepRead, stepWrite
  };
  return {
    ops,
    /** WASM doğrusal belleğinin tamponu (transferablesOf dışlaması için) */
    heap() { try { return kernel.getRawModule?.()?.HEAPU8?.buffer || null; } catch { return null; } },
    async run(op, payload = {}) {
      const fn = ops[op];
      if (!fn) { const e = new Error(op); e.name = 'BrepRuntimeError'; e.code = 'BAD_METHOD'; e.params = { method: String(op) }; throw e; }
      return fn(payload);
    },
  };
}
