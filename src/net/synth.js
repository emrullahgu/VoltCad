// Sentetik (KURGUSAL) ağ üreteci ve ölçüm planı (Dalga 2e-3) — saf mantık, DOM yok. Belge: docs/features/netsolver.md
// Kullanan: tests/netsolver*.test.js, tools/bench/sparse.mjs, src/net/solverops.js ('bench' işlemi → AGCOZUCU "Ölç").
// Üretilen ağlar gerçek bir projeyi temsil etmez; yalnız çözücü doğruluğu ve süre ölçümü içindir.
import { C } from './cmatrix.js';
import { SparseBuilder, luFactor, luSolve } from './sparse.js';
import { solveLoadFlow } from './loadflow.js';
import { solveLoadFlowY } from './lfybus.js';
import { CVec } from './cplx.js';

/** Belirlenimci sözde rasgele üreteç (LCG, [0, 1)) */
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => { s = (1664525 * s + 1013904223) >>> 0; return s / 4294967296; }; }

/**
 * Sentetik AG ağı (yük akışı girdisi; loadflow.js solveLoadFlow biçimi): tek kaynak, rasgele ağaç + isteğe bağlı göz dalları,
 * her barada dengesiz (L1/L2/L3/3F) sabit güç yükü. Toplam yük ~ n·0,7 kW (gerilim düşümü makul kalır).
 * @param {number} n bara sayısı (kaynak dahil) @param {{meshes?: number, seed?: number}} o
 */
export function synthLfNet(n, { meshes = 0, seed = 1 } = {}) {
  const r = rng(seed), E0 = 400 / Math.sqrt(3);
  const nodes = [{ id: 'S', Un: 400 }], branches = [], loads = [];
  const scale = Math.max(1, n / 200);
  for (let i = 1; i < n; i++) {
    nodes.push({ id: `n${i}`, Un: 400 });
    const p = i === 1 ? 'S' : `n${1 + Math.floor(r() * (i - 1))}`;
    branches.push({ id: `b${i}`, a: p, b: `n${i}`, Z: C((0.0005 + r() * 0.002) / scale, (0.0002 + r() * 0.0005) / scale) });
    loads.push({ id: `l${i}`, node: `n${i}`, conn: ['L1', 'L2', 'L3', '3F'][i % 4], P: 0.2 + r(), Q: 0.1 * r(), model: 'P', Unom: i % 4 === 3 ? 400 : 230 });
  }
  for (let m = 0; m < meshes; m++) {
    const a = 1 + Math.floor(r() * (n - 1)), b = 1 + Math.floor(r() * (n - 1));
    if (a !== b) branches.push({ id: `g${m}`, a: `n${a}`, b: `n${b}`, Z: C((0.002 + r() * 0.004) / scale, 0.0005 / scale) });
  }
  return { nodes, branches, loads, sources: [{ id: 'S', E: E0, Z: C(0.001 / scale, 0.005 / scale) }] };
}

/** Sentetik Y-bus dalları [[i, j, R, X]] (j = −1: şönt) — radyal ağaç + göz dalları + kaynak şöntü */
export function synthYbusBranches(n, { meshes = 0, seed = 1 } = {}) {
  const r = rng(seed), out = [];
  for (let i = 1; i < n; i++) out.push([Math.floor(r() * i), i, 0.01 + r() * 0.2, 0.005 + r() * 0.05]);
  for (let m = 0; m < meshes; m++) { const a = Math.floor(r() * n), b = Math.floor(r() * n); if (a !== b) out.push([a, b, 0.05 + r() * 0.3, 0.01 + r() * 0.05]); }
  out.push([0, -1, 0.001, 0.01]);
  return out;
}

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/**
 * Ölçüm planı: her boyut için seyrek LU (ayrıştırma + çözüm) ve yük akışı (süpürme / Y-bus) süreleri [ms].
 * Süreler makineye bağlıdır; iddia değil ölçümdür (araştırma belgesi 2.2.3 düzeltmesi).
 * @param {{sizes?: number[], meshFrac?: number, lf?: boolean, lfMax?: number}} o meshFrac: göz dalı / bara oranı
 */
export function runBench({ sizes = [100, 1000, 10000], meshFrac = 0.05, lf = true, lfMax = 2000 } = {}) {
  const rows = [];
  for (const n of sizes) {
    for (const meshes of [0, Math.round(n * meshFrac)]) {
      const B = new SparseBuilder(n);
      for (const [i, j, R, X] of synthYbusBranches(n, { meshes, seed: n + meshes })) B.addImpedance(i, j, { R, X });
      const A = B.toCSC();
      let t = now();
      const F = luFactor(A);
      const tf = now() - t;
      const b = new CVec(n).fill(1, 0);
      t = now();
      luSolve(F, b);
      const ts = now() - t;
      const row = { n, meshes, nnzA: F.stats.nnzA, fill: +F.stats.fill.toFixed(3), factorMs: +tf.toFixed(2), solveMs: +ts.toFixed(3), sweepMs: null, ybusMs: null, lfIt: null };
      if (lf && n <= lfMax) {
        const net = synthLfNet(n, { meshes: Math.min(meshes, 60), seed: n });
        t = now(); const a = solveLoadFlow(net, { maxIt: 100 }); row.sweepMs = +(now() - t).toFixed(2);
        t = now(); const y = solveLoadFlowY(net, { maxIt: 100 }); row.ybusMs = +(now() - t).toFixed(2);
        row.lfIt = `${a.iterations}/${y.iterations}`;
        row.lfOk = a.converged && y.converged;
      }
      rows.push(row);
    }
  }
  return rows;
}
