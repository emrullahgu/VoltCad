// Seyrek çözücü ölçüm planı (Dalga 2e-3; araştırma belgesi 2.2.3: "10⁴ baraya kadar 100 ms" iddiası ölçüme dönüştürülür).
// Sentetik (KURGUSAL) radyal ve gözlü Y-bus'lar için ayrıştırma / çözüm süresi, dolgu; yük akışı süpürme ↔ Y-bus.
// Ayrıca küçük boyutlarda yoğun Gauss elemeyle (src/net/cmatrix.js) doğruluk ve süre karşılaştırması.
// Kullanım:  node tools/bench/sparse.mjs [boyutlar=100,1000,10000] [göz oranı=0.05]
// Süreler makineye bağlıdır; docs/features/netsolver.md tablosu bu betikle üretilmiştir.
import { performance } from 'node:perf_hooks';
import { runBench, synthYbusBranches } from '../../src/net/synth.js';
import { SparseBuilder, luFactor, luSolve, toDense } from '../../src/net/sparse.js';
import { CVec } from '../../src/net/cplx.js';
import * as X from '../../src/net/cmatrix.js';

const sizes = (process.argv[2] || '100,1000,10000').split(',').map((s) => Math.max(2, Math.round(+s))).filter(Number.isFinite);
const meshFrac = Number.isFinite(+process.argv[3]) ? +process.argv[3] : 0.05;

console.log(`Seyrek LU + yük akışı (göz oranı ${meshFrac}) — Node ${process.version}`);
console.table(runBench({ sizes, meshFrac }));

// yoğun karşılaştırma (n ≤ 400: yoğun O(n³) büyük boyutta anlamsız)
const rows = [];
for (const n of [50, 100, 200, 400]) {
  const B = new SparseBuilder(n);
  for (const [i, j, R, Xx] of synthYbusBranches(n, { meshes: Math.round(n * meshFrac), seed: n })) B.addImpedance(i, j, { R, X: Xx });
  const A = B.toCSC();
  const b = Array.from({ length: n }, (_, i) => X.C(i % 3 === 0 ? 1 : 0, 0));
  let t = performance.now();
  const x = luSolve(luFactor(A), CVec.from(b));
  const ts = performance.now() - t;
  const D = toDense(A);
  t = performance.now();
  const y = X.solve(D, b);
  const td = performance.now() - t;
  let err = 0;
  for (let i = 0; i < n; i++) err = Math.max(err, X.abs(X.sub(x.get(i), y[i])) / Math.max(1e-30, X.abs(y[i])));
  rows.push({ n, sparseMs: +ts.toFixed(2), denseMs: +td.toFixed(2), maxRelErr: err.toExponential(2) });
}
console.log('Seyrek ↔ yoğun Gauss (aynı sistem)');
console.table(rows);
