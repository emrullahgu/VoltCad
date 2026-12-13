// Ağ çözücü istemcisi (Dalga 2e-3): söz (Promise) API'si + işçi yoksa ana iş parçacığında yedek. Saf mantık, DOM yok.
// İşçi: src/net/solver.worker.js · İşlemler: src/net/solverops.js · Belge: docs/features/netsolver.md
//
//   const S = createSolver();                 // tarayıcı / Electron: modül işçisi; Node (testler) ya da hata: satır içi
//   const { R, S: sum } = await S.run('lf', { net, solver: 'ybus' });
//   S.terminate();
// İşçi çökerse ya da kurulamazsa bekleyen istekler satır içi yedekle yeniden çalıştırılır (sonuç aynı kod).
import { t, getLang, getOutLang } from '../i18n.js';
let inlineOps = null;
const loadInline = () => (inlineOps ||= import('./solverops.js'));

/** Satır içi (ana iş parçacığı) çalıştırma */
export async function runInline(op, payload) {
  const m = await loadInline();
  // işçiyle aynı davranış: sonuç yapılandırılmış klonla kopyalanır (çağıran sonuç üzerinde değişiklik yapabilir)
  const r = await m.runOp(op, payload);
  return typeof structuredClone === 'function' ? structuredClone(r) : r;
}

/**
 * Çözücü oluşturur.
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function, inlineBelow?: (op, payload) => boolean, timeout?: number}} o
 *   worker: false → her zaman satır içi · WorkerImpl: test / özel ortam için Worker yapıcısı (new WorkerImpl(url, opts))
 *   inlineBelow: true dönerse istek işçiye gönderilmez (küçük ağlarda kopyalama maliyetinden kaçınmak için)
 *   timeout: ms (0 = sınırsız); aşılırsa söz reddedilir
 * @returns {{run(op, payload, o?): Promise, terminate(), mode: 'worker'|'inline', pending: number}}
 */
export function createSolver({ worker = 'auto', WorkerImpl = null, inlineBelow = null, timeout = 0 } = {}) {
  let w = null, seq = 0, dead = false;
  const pend = new Map();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      // Vite yalnız "new Worker(new URL(...), …)" kalıbını paketler; özel yapıcıya düz ad verilir
      w = WorkerImpl ? new WorkerImpl('solver.worker.js', { type: 'module', name: 'voltcad-solver' })
        : new Worker(new URL('./solver.worker.js', import.meta.url), { type: 'module', name: 'voltcad-solver' });
    } catch { w = null; }
  }
  const fallbackAll = () => {
    const list = [...pend.values()];
    pend.clear();
    w = null;
    for (const p of list) { clearTimeout(p.t); runInline(p.op, p.payload).then(p.resolve, p.reject); }
  };
  if (w) {
    w.onmessage = (e) => {
      const { id, ok, result, error } = e.data || {};
      const p = pend.get(id);
      if (!p) return;
      pend.delete(id); clearTimeout(p.t);
      if (ok) p.resolve(result);
      else { const err = new Error(error?.message || t('Çözücü hatası')); err.name = error?.name || 'Error'; p.reject(err); }
    };
    w.onerror = (e) => { try { e?.preventDefault?.(); } catch { /* yok say */ } try { w?.terminate?.(); } catch { /* yok say */ } fallbackAll(); };
  }
  const api = {
    get mode() { return w ? 'worker' : 'inline'; },
    get pending() { return pend.size; },
    run(op, payload = {}, { transfer = [] } = {}) {
      if (dead) return Promise.reject(new Error(t('Çözücü kapatıldı')));
      if (!w || (inlineBelow && inlineBelow(op, payload))) return runInline(op, payload);
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const p = { op, payload, resolve, reject, t: null };
        if (timeout > 0) p.t = setTimeout(() => { pend.delete(id); reject(new Error(t('Çözücü zaman aşımı ({timeout} ms): {op}', { timeout, op }))); }, timeout);
        pend.set(id, p);
        try { w.postMessage({ id, op, payload, i18n: { lang: getLang(), out: getOutLang() } }, transfer); } catch (err) { pend.delete(id); clearTimeout(p.t); runInline(op, payload).then(resolve, reject); void err; }
      });
    },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const p of pend.values()) { clearTimeout(p.t); p.reject(new Error(t('Çözücü kapatıldı'))); }
      pend.clear();
    },
  };
  return api;
}

let shared = null;
/** Paylaşılan çözücü (ilk çağrıda kurulur). Küçük yük akışları (< 300 düğüm) satır içi çalışır. */
export function sharedSolver() {
  return (shared ||= createSolver({ inlineBelow: (op, p) => op === 'lf' && (p?.net?.nodes?.length || 0) < 300 }));
}
