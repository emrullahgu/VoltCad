// Çözücü işlemleri (Dalga 2e-3) — işçide (src/net/solver.worker.js) ve işçi yokken ana iş parçacığında (src/net/solver.js)
// AYNI kodla çalışır. Saf mantık, DOM yok. Belge: docs/features/netsolver.md
//
// Mesaj API: {op, payload} → sonuç (yapılandırılmış klonlanabilir: düz nesne, dizi, Map, Float64Array; işlev YOK).
//   'ping'   → {ok: true, ops: [...]}
//   'lf'     {net, opts?: {maxIt, tol, diversity}, solver?: 'sweep'|'ybus', vdRef?} → {R, S}
//            net: loadflow.js buildLfNetwork(...).net (düz veri) — R ve S solveLoadFlow / summarize çıktısıdır.
//   'solve'  {A: CSC, b: {re, im} | {re: number[], im: number[]}, ordering?, pivotTol?} → {x: {re: Float64Array, im}, stats}
//   'bench'  {sizes?, meshFrac?, lf?, lfMax?} → synth.js runBench satırları (AGCOZUCU "Ölç"; sentetik, KURGUSAL ağlar)
//   'zbus'   {n, branches: [[i, j, R, X]] (j < 0: şönt), diag?: number[] | 'all', pairs?: [[i, j]], cols?: number[]}
//            → {diag: [[i, R, X]], pairs: [[i, j, R, X]], cols: [[j, Float64Array re, Float64Array im]], stats} | {singular: true}
// Sonraki birimler (2e-4 'harm', 2e-5 'mstart', 2e-10) işlemlerini registerSolverOp ile ekler ve modüllerini bu dosyanın
// sonunda içe aktarır (işçi yalnız bu dosyayı yükler).
import { solveLoadFlow, summarize } from './loadflow.js';
import { solveLoadFlowY } from './lfybus.js';
import { SparseBuilder, luFactor, luSolve, zbusView, SingularError } from './sparse.js';
import { CVec } from './cplx.js';
import { runBench } from './synth.js';
import { t } from '../i18n.js';

const OPS = new Map();
/** İşlem kaydı: fn(payload) → sonuç | Promise */
export function registerSolverOp(name, fn) { OPS.set(String(name), fn); return () => { if (OPS.get(String(name)) === fn) OPS.delete(String(name)); }; }
export const solverOps = () => [...OPS.keys()];

/** İşlemi çalıştırır (bilinmeyen işlem → Error) */
export async function runOp(op, payload) {
  const fn = OPS.get(String(op));
  if (!fn) throw new Error(t('Bilinmeyen çözücü işlemi: {op}', { op }));
  return fn(payload ?? {});
}

const toVec = (b, n) => {
  if (b instanceof CVec) return b;
  if (Array.isArray(b)) return CVec.from(b);
  const v = new CVec(n);
  if (b?.re) v.re.set(b.re);
  if (b?.im) v.im.set(b.im);
  return v;
};

registerSolverOp('ping', () => ({ ok: true, ops: solverOps() }));

registerSolverOp('lf', ({ net, opts = {}, solver = 'sweep', vdRef = 'lv' }) => {
  if (!net || !Array.isArray(net.nodes)) throw new Error('lf: net (nodes, sources, branches, loads) gerekli');
  const R = (solver === 'ybus' ? solveLoadFlowY : solveLoadFlow)(net, opts);
  const u1 = new Map((net.loads || []).filter((l) => l.conn !== '3F').map((l) => [l.node, l.Unom]));
  const S = summarize(R, { vdRef, U0: (k) => u1.get(k) ?? null });
  return { R, S };
});

registerSolverOp('solve', ({ A, b, ordering = 'amd', pivotTol = 0.1 }) => {
  if (!A || !A.colPtr) throw new Error('solve: CSC matris (A) gerekli');
  const F = luFactor(A, { ordering, pivotTol });
  const x = luSolve(F, toVec(b, A.n));
  return { x: { re: x.re, im: x.im }, stats: F.stats };
});

registerSolverOp('zbus', ({ n, branches = [], diag = [], pairs = [], cols = [], ordering = 'amd' }) => {
  const B = new SparseBuilder(n);
  for (const [i, j, R, X] of branches) B.addImpedance(i, j, { R, X });
  let Z;
  try { Z = zbusView(luFactor(B.toCSC(), { ordering })); } catch (err) { if (err instanceof SingularError) return { singular: true }; throw err; }
  const di = diag === 'all' ? Array.from({ length: n }, (_, i) => i) : diag;
  return {
    diag: di.map((i) => { const z = Z.diag(i); return [i, z.R, z.X]; }),
    pairs: pairs.map(([i, j]) => { const z = Z.get(i, j); return [i, j, z.R, z.X]; }),
    cols: cols.map((j) => { const c = Z.col(j); return [j, c.re, c.im]; }),
    stats: Z.stats,
  };
});

registerSolverOp('bench', (o) => runBench(o));
