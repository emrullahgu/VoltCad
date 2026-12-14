// Harmonik çözücü işlemleri (Dalga 2e-4) — işçide (src/net/solver.worker.js bu dosyayı içe aktarır) ve satır içinde
// (src/ext/harmflow.js içe aktarınca ana iş parçacığında da kayıtlı olur) AYNI kodla çalışır. Saf mantık, DOM yok.
// Mesaj API (src/net/solverops.js ile aynı biçim; yük düz veridir — buildHarmNetwork çıktısı):
//   'harm'       {hnet}                                       → solveHarmonicFlow sonucu
//   'harmscan'   {hnet, from?, to?, step?, nodes?, seq?}      → frequencyScan sonucu
//   'harmfilter' {hnet, node, base?, hnList?, Qlist, type?, target?} → filterSearch sonucu (ızgara araması)
import { registerSolverOp } from './solverops.js';
import { solveHarmonicFlow, frequencyScan, filterSearch } from './harmflow.js';
import { t } from '../i18n.js';

const need = (p) => { if (!p?.hnet || !Array.isArray(p.hnet.nodes)) throw new Error(t('harmonik ağı (hnet) gerekli')); return p.hnet; };

registerSolverOp('harm', (p) => solveHarmonicFlow(need(p)));
registerSolverOp('harmscan', (p) => { const { hnet, ...o } = p; need(p); return frequencyScan(hnet, o); });
registerSolverOp('harmfilter', (p) => { const { hnet, ...o } = p; need(p); return filterSearch(hnet, o); });
