// Ağ çözücü işçisi (Dalga 2e-3): ağır yük akışı / Z-bus / seyrek çözümleri ana iş parçacığı dışında çalıştırır.
// İstemci: src/net/solver.js (createSolver; işçi yoksa aynı işlemler ana iş parçacığında). Belge: docs/features/netsolver.md
// Protokol: gelen {id, op, payload} → giden {id, ok: true, result} | {id, ok: false, error: {name, message}}
import { runOp } from './solverops.js';
import './harmops.js'; // 2e-4: 'harm', 'harmscan', 'harmfilter' (solverops değerlendirildikten sonra kayıt olur)

self.onmessage = async (e) => {
  const { id, op, payload } = e.data || {};
  try {
    const result = await runOp(op, payload);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: { name: err?.name || 'Error', message: String(err?.message || err) } });
  }
};
