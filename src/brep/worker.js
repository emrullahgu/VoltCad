// OCCT işçisi: B-rep işlemlerini ana iş parçacığı dışında çalıştırır. İstemci: src/brep/runtime.js (işçi yoksa / çökerse
// aynı host.js kodu satır içinde çalışır). Belge: docs/features/brep-runtime.md
// Protokol:
//   gelen  {id, op: 'init', payload: {glueBase, wasm: ArrayBuffer, version}}  → {id, ok: true, result: {shapeCount}}
//   gelen  {id, op, payload}                                                → {id, ok: true, result} | {id, ok: false, error}
// Sonuçtaki tipli dizilerin tamponları (tessellate ağları vb.) aktarılabilir olarak kopyasız gönderilir.
import { initKernel, createDispatcher, toWire, transferablesOf } from './host.js';

let dispatcher = null;
const log = [];

self.onmessage = async (e) => {
  const { id, op, payload } = e.data || {};
  try {
    let result;
    if (op === 'init') {
      if (dispatcher) { try { await dispatcher.run('dispose'); } catch { /* yok say */ } }
      const kernel = await initKernel({ glueBase: payload.glueBase, wasm: payload.wasm, log });
      dispatcher = createDispatcher(kernel, { version: payload.version || null });
      result = { shapeCount: kernel.shapeCount };
    } else if (op === 'log') {
      result = log.slice();
    } else {
      if (!dispatcher) throw Object.assign(new Error('init'), { name: 'BrepRuntimeError', code: 'LOAD_FAILED', params: { detail: 'init' } });
      result = await dispatcher.run(op, payload);
    }
    self.postMessage({ id, ok: true, result }, transferablesOf(result, dispatcher?.heap()));
  } catch (err) {
    self.postMessage({ id, ok: false, error: toWire(err) });
  }
};
