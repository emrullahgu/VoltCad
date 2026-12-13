// Seyrek karmaşık çözücü (src/net/cplx.js, src/net/sparse.js), Y-bus yük akışı (src/net/lfybus.js) ve Z-bus arka ucu
// (src/net/sczbus.js setZbusBackend). Doğruluk ölçütü: yoğun Gauss eleme (src/net/cmatrix.js) ve mevcut çözücüler
// (geri/ileri süpürme, pivotsuz LDLᵀ) ile aynı sonuç. Tüm ağlar KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import { CVec, cdiv, cmul, toC, toRX, admittance, axpy, normInf, maxAbsDiff, nearC, allFinite } from '../src/net/cplx.js';
import {
  SparseBuilder, fromDense, toDense, fromSparseY, spmv, symPattern, rcm, minDegree, ordering, luFactor, luSolve, refactor, sparseSolve,
  residual, zbusView, zSolveLU, SingularError, cscToCsr,
} from '../src/net/sparse.js';
import { SparseY, zSolve, zSolveLDL, setZbusBackend } from '../src/net/sczbus.js';
import { solveLoadFlow, summarize, runLoadFlow, normalizeLfSettings, LF_SOLVERS } from '../src/net/loadflow.js';
import { solveLoadFlowY } from '../src/net/lfybus.js';
import { buildNetModel } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const E0 = 400 / SQ3;

/** Belirlenimci sözde rasgele (LCG) */
function rng(seed = 1) { let s = seed >>> 0; return () => { s = (1664525 * s + 1013904223) >>> 0; return s / 4294967296; }; }

/** Rasgele seyrek karmaşık matris (köşegen baskın değil; pivotlama gerekebilir) */
function randomSparse(n, density, seed) {
  const r = rng(seed), B = new SparseBuilder(n), D = X.zeros(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i !== j && r() > density) continue;
    const re = r() * 2 - 1, im = r() * 2 - 1;
    B.add(i, j, re, im); D[i][j] = C(re, im);
  }
  return { A: B.toCSC(), D };
}

/** Sentetik Y-bus: radyal ağaç + isteğe bağlı göz dalları + kaynak şöntü (R, X > 0) */
function synthYbus(n, { meshes = 0, seed = 7 } = {}) {
  const r = rng(seed), Y = new SparseY(n), B = new SparseBuilder(n);
  const br = (i, j, z) => { Y.addBranch(i, j, z); B.addImpedance(i, j, z); };
  for (let i = 1; i < n; i++) br(Math.floor(r() * i), i, { R: 0.01 + r() * 0.2, X: 0.005 + r() * 0.05 });
  for (let m = 0; m < meshes; m++) { const a = Math.floor(r() * n), b = Math.floor(r() * n); if (a !== b) br(a, b, { R: 0.05 + r() * 0.3, X: 0.01 + r() * 0.05 }); }
  br(0, -1, { R: 0.001, X: 0.01 });
  return { Y, A: B.toCSC() };
}

test('cplx: aritmetik, dönüştürücüler, vektör işlemleri', () => {
  const [mr, mi] = cmul(3, 4, 1, -2);
  assert.deepEqual([mr, mi], [11, -2]);
  const [dr, di] = cdiv(11, -2, 1, -2);
  assert.ok(Math.abs(dr - 3) < 1e-15 && Math.abs(di - 4) < 1e-15);
  assert.ok(cdiv(1, 0, 0, 0).every(Number.isNaN));
  // Smith yöntemi: büyük / küçük ölçek taşmaz
  const [br2, bi2] = cdiv(1e300, 1e300, 1e300, 1e300);
  assert.ok(Math.abs(br2 - 1) < 1e-12 && Math.abs(bi2) < 1e-12);
  assert.deepEqual(toC({ R: 1, X: 2 }), { re: 1, im: 2 });
  assert.deepEqual(toRX({ re: 1, im: 2 }), { R: 1, X: 2 });
  assert.deepEqual(toC(5), { re: 5, im: 0 });
  assert.equal(admittance({ R: 0, X: 0 }), null);
  const y = admittance({ R: 3, X: 4 });
  assert.ok(nearC({ re: y[0], im: y[1] }, { re: 0.12, im: -0.16 }));
  const v = CVec.from([C(1, 1), { R: 2, X: 0 }, 3]);
  axpy(v, 0, 1, CVec.unit(3, 0)); // + j·e0
  assert.ok(nearC(v.get(0), C(1, 2)));
  assert.equal(normInf(v), 3);
  assert.equal(maxAbsDiff(v, v.copy()), 0);
  assert.ok(allFinite(v));
  v.set(1, NaN);
  assert.ok(!allFinite(v));
});

test('sparse: kurulum (CSC/CSR, yoğun dönüşüm, matris-vektör) ve sıralamalar birer permütasyon', () => {
  const { A, D } = randomSparse(12, 0.25, 3);
  const back = toDense(A);
  for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) assert.ok(nearC(back[i][j], D[i][j], 0, 0));
  const x = Array.from({ length: 12 }, (_, i) => C(i + 1, -i));
  const y1 = spmv(A, x), y2 = X.matVec(D, x);
  for (let i = 0; i < 12; i++) assert.ok(nearC(y1.get(i), y2[i], 1e-14));
  const R = cscToCsr(A);
  assert.equal(R.rowPtr[12], A.colPtr[12]);
  assert.deepEqual(toDense(fromDense(D)).map((r) => r.map((z) => z.re)), D.map((r) => r.map((z) => z.re)));
  const adj = symPattern(A);
  for (const p of [rcm(adj), minDegree(adj), ordering(A, 'natural'), ordering(A, 'amd'), ordering(A, 'rcm')]) {
    assert.equal(p.length, 12);
    assert.deepEqual([...p].sort((a, b) => a - b), [...Array(12).keys()]);
  }
  assert.throws(() => new SparseBuilder(2).add(2, 0, 1), RangeError);
});

test('sparse LU: rasgele seyrek matrisler yoğun Gauss ile aynı (pivotlama, üç sıralama), artık küçük', () => {
  for (const [n, dens, seed] of [[5, 0.5, 1], [20, 0.15, 2], [60, 0.05, 3], [120, 0.03, 4]]) {
    const { A, D } = randomSparse(n, dens, seed);
    const b = Array.from({ length: n }, (_, i) => C(Math.sin(i), Math.cos(3 * i)));
    const ref = X.solve(D, b);
    for (const ord of ['amd', 'rcm', 'natural']) {
      const F = luFactor(A, { ordering: ord });
      const x = luSolve(F, b);
      for (let i = 0; i < n; i++) assert.ok(nearC(x.get(i), ref[i], 1e-8, 1e-10), `n=${n} ${ord} i=${i}`);
      assert.ok(residual(A, x, b) < 1e-12, `artık n=${n} ${ord}`);
    }
    // saf kısmi pivotlama (τ = 1) da aynı sonucu verir
    const x1 = sparseSolve(A, b, { pivotTol: 1 });
    for (let i = 0; i < n; i++) assert.ok(nearC(x1.get(i), ref[i], 1e-8, 1e-10));
  }
});

test('sparse LU: sıfır köşegen pivot satır değişimi gerektirir; tekil matris SingularError', () => {
  // [[0, 1], [1, 0]] — köşegen sıfır, satır pivotlama zorunlu
  const A = fromDense([[C(0), C(1)], [C(1), C(0)]]);
  const x = sparseSolve(A, [C(2, 1), C(3)], { ordering: 'natural' });
  assert.ok(nearC(x.get(0), C(3)) && nearC(x.get(1), C(2, 1)));
  const S = fromDense([[C(1, 1), C(2, 2)], [C(2, 2), C(4, 4)]]);
  assert.throws(() => luFactor(S), (e) => e instanceof SingularError && e.step === 1);
  // tamamen boş sütun
  const B = new SparseBuilder(3); B.add(0, 0, 1); B.add(1, 1, 1);
  assert.throws(() => luFactor(B.toCSC()), SingularError);
});

test('sparse LU: radyal Y-bus en küçük derece sıralamasında dolgusuz; gözlü ağda doğruluk', () => {
  const { A } = synthYbus(400, { meshes: 0, seed: 11 });
  const F = luFactor(A, { ordering: 'amd' });
  // ağaçta L ve U yalnız A'nın köşegen dışı elemanları kadar (dolgu yok)
  assert.equal(F.stats.nnzL + F.stats.nnzU, A.colPtr[A.n] - A.n);
  const G = luFactor(A, { ordering: 'natural' });
  assert.ok(G.stats.nnzL + G.stats.nnzU >= F.stats.nnzL + F.stats.nnzU);
  const { A: Am } = synthYbus(300, { meshes: 40, seed: 12 });
  const b = Array.from({ length: 300 }, (_, i) => C(i % 7 === 0 ? 1 : 0, i % 5 === 0 ? -0.5 : 0));
  const ref = X.solve(toDense(Am), b);
  const x = sparseSolve(Am, b);
  for (let i = 0; i < 300; i++) assert.ok(nearC(x.get(i), ref[i], 1e-9, 1e-12));
});

test('sparse LU: faktör yeniden kullanımı (refactor) — aynı örüntü yeni değerler; örüntü dışı eleman reddedilir', () => {
  const { A } = synthYbus(150, { meshes: 15, seed: 21 });
  const F = luFactor(A);
  // değerleri ölçekle ve köşegene küçük şönt ekle (aynı örüntü) — ör. farklı sıcaklıkta R
  const B = { ...A, re: A.re.map((v, p) => v * 1.3 + (A.rowIdx[p] === colOf(A, p) ? 0.01 : 0)), im: A.im.map((v) => v * 0.9) };
  assert.equal(refactor(F, B), true);
  const b = Array.from({ length: 150 }, (_, i) => C(1, i / 150));
  const x = luSolve(F, b), ref = sparseSolve(B, b);
  for (let i = 0; i < 150; i++) assert.ok(nearC(x.get(i), ref.get(i), 1e-10));
  // örüntü dışı eleman
  const Bl = new SparseBuilder(150);
  for (let j = 0; j < 150; j++) for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) Bl.add(A.rowIdx[p], j, A.re[p], A.im[p]);
  let far = -1;
  for (let i = 1; i < 150 && far < 0; i++) if (!hasEntry(A, i, 0)) far = i;
  Bl.add(far, 0, 1, 1);
  const F2 = luFactor(A);
  assert.equal(refactor(F2, Bl.toCSC()), false);
});
function colOf(A, p) { let j = 0; while (A.colPtr[j + 1] <= p) j++; return j; }
function hasEntry(A, i, j) { for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) if (A.rowIdx[p] === i) return true; return false; }

test('Z-bus görünümü: LU, pivotsuz LDLᵀ ve yoğun ters ile aynı (köşegen, transfer, sütun); yüzen bileşen null', () => {
  const { Y, A } = synthYbus(80, { meshes: 10, seed: 31 });
  const Zl = zSolveLDL(Y), Zu = zSolveLU(Y), inv = X.invert(toDense(A));
  for (const [i, j] of [[0, 0], [5, 5], [79, 79], [3, 40], [40, 3], [10, 70]]) {
    const ref = { R: inv[i][j].re, X: inv[i][j].im };
    assert.ok(nearC(Zu.get(i, j), ref, 1e-9), `LU Z${i},${j}`);
    assert.ok(nearC(Zl.get(i, j), ref, 1e-9), `LDL Z${i},${j}`);
  }
  const c = Zu.col(7);
  assert.ok(nearC({ re: c.re[12], im: c.im[12] }, inv[12][7], 1e-9));
  assert.ok(nearC(Zu.diag(33), inv[33][33], 1e-9));
  assert.equal(Zu.backend, 'lu');
  // şöntsüz (yüzen) ağaç: tekil
  const F = new SparseY(3);
  F.addBranch(0, 1, { R: 1, X: 1 }); F.addBranch(1, 2, { R: 1, X: 2 });
  assert.equal(zSolveLU(F), null);
  assert.equal(zSolveLDL(F), null);
  // fromSparseY: köşegen dışı simetrik
  const Ac = fromSparseY(Y);
  assert.equal(Ac.colPtr[80], A.colPtr[80]);
});

test('setZbusBackend: kısa devre (scAnalyze) LU arka ucuyla aynı sonuç; arka uç kaldırılınca LDLᵀ', () => {
  const M = buildNetModel({ project: buildingProject(), net: { ...buildingNet(), modes: [{ id: 'P', name: 'Paralel', kind: 'parallel', allowParallel: true, sw: { 'Q:K1': 'closed', 'Q:G1': 'closed' } }] } });
  const base = scAnalyze(M);
  let calls = 0;
  const prev = setZbusBackend((Y) => { calls++; return zSolveLU(Y); });
  let lu;
  try { lu = scAnalyze(M); } finally { setZbusBackend(prev); }
  assert.ok(calls > 0);
  assert.equal(lu.buses.length, base.buses.length);
  let compared = 0;
  for (let i = 0; i < base.buses.length; i++) {
    const a = base.buses[i], b = lu.buses[i];
    assert.equal(a.id ?? a.bus, b.id ?? b.bus);
    for (const k of ['Ik3max', 'Ik1max', 'Ik3min', 'Ik1min', 'ip']) {
      if (a[k] == null) { assert.equal(b[k], a[k]); continue; }
      assert.ok(Math.abs(a[k] - b[k]) <= 1e-9 * Math.abs(a[k]), `${a.id ?? a.bus} ${k}: ${a[k]} / ${b[k]}`);
      compared++;
    }
  }
  assert.ok(compared > 5);
  // undefined dönen arka uç yerleşik LDLᵀ'ye düşer
  setZbusBackend(() => undefined);
  try { assert.ok(zSolve(synthYbus(10).Y)); } finally { setZbusBackend(null); }
});

// ---------------------------------------------------------------- Y-bus yük akışı
const near = (a, b, rel = 1e-6, abs = 1e-6) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));
function sameLf(R1, R2, rel = 1e-6, label = '') {
  const S1 = summarize(R1), S2 = summarize(R2);
  for (const [k, n] of S1.nodes) {
    const m = S2.nodes.get(k);
    assert.equal(m.energized, n.energized, `${label} ${k} enerji`);
    if (!n.energized) continue;
    for (let c = 0; c < 3; c++) assert.ok(nearC(n.V[c], m.V[c], rel), `${label} ${k} V${c + 1}: ${X.fmtPolar(n.V[c], 6)} / ${X.fmtPolar(m.V[c], 6)}`);
    assert.ok(X.abs(X.sub(n.Vn, m.Vn)) <= rel * 230, `${label} ${k} Vn`);
  }
  for (const [k, b] of S1.branches) {
    const d = S2.branches.get(k);
    for (let c = 0; c < 4; c++) assert.ok(X.abs(X.sub(b.I[c], d.I[c])) <= Math.max(1e-6, rel * 100 * Math.max(1, b.mag[c])), `${label} dal ${k} I${c}: ${X.fmtPolar(b.I[c], 6)} / ${X.fmtPolar(d.I[c], 6)}`);
  }
  for (const [k, s] of S1.sources) {
    const t = S2.sources.get(k);
    assert.ok(near(s.P, t.P, rel * 100, 1e-6) && near(s.Q, t.Q, rel * 100, 1e-6), `${label} kaynak ${k}: ${s.P}/${t.P} ${s.Q}/${t.Q}`);
  }
  assert.ok(near(S1.totals.Ploss, S2.totals.Ploss, 1e-4, 1e-7), `${label} kayıp ${S1.totals.Ploss} / ${S2.totals.Ploss}`);
}

test('Y-bus yük akışı = geri/ileri süpürme: radyal, dengesiz 1F yükler, nötr, sabit P/I/Z, eşzamanlılık', () => {
  const Z = (r, x) => C(r, x);
  const net = {
    nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400, ks: 0.8 }, { id: 'B', Un: 400, ks: 0.9 }, { id: 'C', Un: 400 }, { id: 'D', Un: 400 }],
    sources: [{ id: 'S', E: E0, Z: Z(0.002, 0.009) }],
    branches: [
      { id: 'b1', a: 'S', b: 'A', Z: Z(0.01, 0.004), Zn: Z(0.02, 0.004) },
      { id: 'b2', a: 'A', b: 'B', Z: Z(0.05, 0.006) },
      { id: 'b3', a: 'B', b: 'C', Z: Z(0.1, 0.008), Zn: Z(0.15, 0.008) },
      { id: 'b4', a: 'D', b: 'A', Z: Z(0.03, 0.005) },
    ],
    loads: [
      { id: 'l1', node: 'B', conn: 'L1', P: 8, Q: 3, model: 'P', Unom: 230 },
      { id: 'l2', node: 'C', conn: 'L2', P: 5, Q: 1, model: 'I', Unom: 230 },
      { id: 'l3', node: 'C', conn: 'L3', P: 3, Q: 0.5, model: 'Z', Unom: 230 },
      { id: 'l4', node: 'D', conn: '3F', P: 20, Q: 9, model: 'P', Unom: 400 },
      { id: 'l5', node: 'A', conn: 'L1', P: 0, Q: -2, model: 'Z', Unom: 230, fixed: true },
    ],
  };
  for (const diversity of [true, false]) {
    const a = solveLoadFlow(net, { diversity, tol: 1e-10, maxIt: 200 }), b = solveLoadFlowY(net, { diversity, tol: 1e-10, maxIt: 200 });
    assert.ok(a.converged && b.converged, `ks=${diversity}`);
    assert.equal(b.solver, 'ybus');
    sameLf(a, b, 1e-7, `radyal ks=${diversity}`);
  }
});

test('Y-bus yük akışı = süpürme: gözlü ağ, paralel kaynaklar (farklı EMK), sıfır empedanslı kuplaj, ideal kaynak', () => {
  const net = {
    nodes: ['S1', 'S2', 'G', 'A', 'B', 'C', 'K'].map((id) => ({ id, Un: 400 })),
    sources: [
      { id: 'S1', E: E0, Z: C(0.003, 0.012) },
      { id: 'S2', E: E0 * 1.01, Z: C(0.004, 0.015) },
      { id: 'G', E: E0, Z: C() }, // ideal (AVR)
    ],
    branches: [
      { id: 'a', a: 'S1', b: 'A', Z: C(0.01, 0.005) },
      { id: 'b', a: 'S2', b: 'B', Z: C(0.012, 0.005) },
      { id: 'k', a: 'A', b: 'K', Z: C(), Zn: C() }, // sıfır empedans (ağaç dalı)
      { id: 'kb', a: 'K', b: 'B', Z: C(), Zn: C() }, // sıfır empedans (göz dalı)
      { id: 'c1', a: 'A', b: 'C', Z: C(0.04, 0.006) },
      { id: 'c2', a: 'B', b: 'C', Z: C(0.05, 0.007) },
      { id: 'g', a: 'G', b: 'C', Z: C(0.08, 0.01) },
    ],
    loads: [
      { id: 'L1', node: 'C', conn: '3F', P: 60, Q: 25, model: 'P', Unom: 400 },
      { id: 'L2', node: 'A', conn: 'L2', P: 10, Q: 2, model: 'P', Unom: 230 },
      { id: 'L3', node: 'K', conn: 'L3', P: 6, Q: 1, model: 'P', Unom: 230 },
    ],
  };
  const a = solveLoadFlow(net, { tol: 1e-11, maxIt: 400, diversity: false }), b = solveLoadFlowY(net, { tol: 1e-11, maxIt: 400, diversity: false });
  assert.ok(a.converged && b.converged);
  assert.ok(a.links.length >= 2);
  sameLf(a, b, 1e-6, 'gözlü');
  // Y-bus'ta göz KVL kalıntısı sıfır
  assert.ok(b.mismatch < 1e-6);
  assert.ok(b.stats.supernodes < net.nodes.length);
});

test('Y-bus yük akışı: ağ modeli üzerinde (runLoadFlow solver = ybus) — normal, kuplaj ve paralel modlar süpürmeyle aynı', () => {
  assert.equal(LF_SOLVERS.ybus, solveLoadFlowY);
  assert.equal(normalizeLfSettings({ solver: 'ybus' }).solver, 'ybus');
  assert.equal('solver' in normalizeLfSettings({}), false);
  assert.equal('solver' in normalizeLfSettings({ solver: 'yok' }), false);
  const modes = [
    { id: 'N', name: 'Normal', kind: 'normal', sw: {} },
    { id: 'K', name: 'Kuplaj', kind: 'coupling', sw: { 'M:ADP-B': 'open', 'Q:K1': 'closed' } },
    { id: 'P', name: 'Paralel', kind: 'parallel', allowParallel: true, sw: { 'Q:K1': 'closed' } },
  ];
  const M = buildNetModel({ project: buildingProject(), net: { ...buildingNet(), modes } });
  for (const m of modes) for (const diversity of [true, false]) {
    const st = { mode: m.id, diversity, tol: 1e-11, maxIt: 300 };
    const a = runLoadFlow({ M, settings: st }), b = runLoadFlow({ M, settings: { ...st, solver: 'ybus' } });
    assert.ok(a.converged && b.converged, `${m.id}`);
    assert.equal(b.R.solver, 'ybus');
    sameLf(a.R, b.R, 1e-6, `${m.id} ks=${diversity}`);
    assert.ok(near(a.totals.Psrc, b.totals.Psrc, 1e-6), `${m.id} Psrc`);
  }
});

test('Y-bus yük akışı: büyük sentetik radyal fider (1000 bara) süpürmeyle aynı; yakınsamama bulgusu', () => {
  const n = 1000, r = rng(5);
  const nodes = [{ id: 'S', Un: 400 }], branches = [], loads = [];
  for (let i = 1; i < n; i++) {
    nodes.push({ id: `n${i}`, Un: 400 });
    const p = i === 1 ? 'S' : `n${1 + Math.floor(r() * (i - 1))}`;
    branches.push({ id: `b${i}`, a: p, b: `n${i}`, Z: C(0.0005 + r() * 0.002, 0.0002 + r() * 0.0005) });
    loads.push({ id: `l${i}`, node: `n${i}`, conn: ['L1', 'L2', 'L3', '3F'][i % 4], P: 0.2 + r(), Q: 0.1 * r(), model: 'P', Unom: i % 4 === 3 ? 400 : 230 });
  }
  const net = { nodes, branches, loads, sources: [{ id: 'S', E: E0, Z: C(0.001, 0.005) }] };
  const a = solveLoadFlow(net, { tol: 1e-10, maxIt: 200 }), b = solveLoadFlowY(net, { tol: 1e-10, maxIt: 200 });
  assert.ok(a.converged && b.converged);
  sameLf(a, b, 1e-6, 'büyük');
  assert.equal(b.stats.factorP.nnzL + b.stats.factorP.nnzU, 2 * (n - 1)); // ağaç: dolgusuz
  const heavy = { ...net, loads: net.loads.map((l) => ({ ...l, P: l.P * 400 })) };
  const h = solveLoadFlowY(heavy, { maxIt: 30 });
  assert.equal(h.converged, false);
  assert.ok(h.issues.some((i) => i.code === 'lfNotConverged'));
});
