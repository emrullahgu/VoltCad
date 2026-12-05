// Katı çekirdeği işçisi (kernel3d): boolean / ekstrüzyon / döndürme işlemlerini ana iş parçacığı dışında çalıştırır.
// İstemci: src/kernel3d/api.js (createKernel; işçi yoksa aynı işlemler satır içinde). Belge: docs/features/kernel3d.md
// Protokol: gelen {id, op, payload} → giden {id, ok: true, result} | {id, ok: false, error: {name, message}}
// Sonuç ağının tampon bellekleri (Float64Array / Uint32Array) aktarılabilir (Transferable) olarak kopyasız gönderilir.
import { runOp } from './manifold-backend.js';

self.onmessage = async (e) => {
  const { id, op, payload } = e.data || {};
  try {
    const result = await runOp(op, payload);
    const transfer = result?.mesh ? [result.mesh.pos.buffer, result.mesh.tri.buffer] : [];
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: { name: err?.name || 'Error', message: String(err?.message || err) } });
  }
};
