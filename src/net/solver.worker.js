// Ağ çözücü işçisi (Dalga 2e-3): ağır yük akışı / Z-bus / seyrek çözümleri ana iş parçacığı dışında çalıştırır.
// İstemci: src/net/solver.js (createSolver; işçi yoksa aynı işlemler ana iş parçacığında). Belge: docs/features/netsolver.md
// Protokol: gelen {id, op, payload, i18n?: {lang, out}} → giden {id, ok: true, result} | {id, ok: false, error: {name, message}}
//
// Dil (docs/features/i18n.md "Web worker'lar"): çözücü modülleri (loadflow, lfybus, harmflow, sparse, …) ana iş parçacığıyla
// ORTAK koddur ve sonuçlarına t() ile çevrilmiş ileti / sayı biçimi yazar. İstemci her mesajda arayüz ve çıktı dilini gönderir;
// işçi kataloğu kendisi yükler ve çözücü modüllerini dil ayarlandıktan SONRA içe aktarır (modül düzeyi sabitler de doğru dilde).
// Arayüz dili yeniden yüklemede değiştiği için ilk mesajın dili yeterlidir; sonraki farklı dil yine uygulanır.
import { getLang, setLang, setOutLang, ensureLanguage } from '../i18n.js';
import '../locales/index.js';

let ops = null;
async function applyI18n(o) {
  if (!o || typeof o !== 'object') return;
  if (o.lang && o.lang !== getLang()) setLang(o.lang, { persist: false, storage: null });
  if (o.out) setOutLang(o.out);
  await Promise.all([o.lang ? ensureLanguage(o.lang) : null, o.out ? ensureLanguage(o.out) : null]);
}
async function loadOps() {
  if (!ops) ops = import('./solverops.js').then(async (m) => { await import('./harmops.js'); return m; }); // 2e-4: 'harm', 'harmscan', 'harmfilter'
  return ops;
}

self.onmessage = async (e) => {
  const { id, op, payload, i18n } = e.data || {};
  try {
    await applyI18n(i18n);
    const { runOp } = await loadOps();
    const result = await runOp(op, payload);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: { name: err?.name || 'Error', message: String(err?.message || err) } });
  }
};
