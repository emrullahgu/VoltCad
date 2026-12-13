// Çözücü işçisi istemcisi (src/net/solver.js) ve işlemler (src/net/solverops.js): Node'da satır içi yedek; protokol
// sahte bir Worker ile (yapılandırılmış klon + zaman uyumsuz mesaj) sınanır. Ağlar KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSolver, runInline, sharedSolver } from '../src/net/solver.js';
import { runOp, registerSolverOp, solverOps } from '../src/net/solverops.js';
import { solveLoadFlow, summarize } from '../src/net/loadflow.js';
import { synthLfNet, synthYbusBranches, runBench } from '../src/net/synth.js';
import { SparseBuilder, toDense } from '../src/net/sparse.js';
import * as X from '../src/net/cmatrix.js';

/** solver.worker.js ile aynı protokolü uygulayan sahte işçi */
class FakeWorker {
  constructor(url, opts) {
    this.url = url; this.opts = opts; this.onmessage = null; this.onerror = null; this.sent = 0; this.terminated = false;
    FakeWorker.last = this;
  }
  postMessage(msg) {
    this.sent++;
    const data = structuredClone(msg);
    setTimeout(async () => {
      if (this.terminated) return;
      if (FakeWorker.crash) { this.onerror?.({ message: 'çöktü', preventDefault() {} }); return; }
      if (FakeWorker.silent) return;
      let out;
      try { out = { id: data.id, ok: true, result: await runOp(data.op, data.payload) }; } catch (err) { out = { id: data.id, ok: false, error: { name: err.name, message: err.message } }; }
      this.onmessage?.({ data: structuredClone(out) });
    }, 0);
  }
  terminate() { this.terminated = true; }
}

test('işlem kaydı: ping, bilinmeyen işlem, kayıt / kaldırma', async () => {
  const p = await runOp('ping');
  assert.equal(p.ok, true);
  for (const k of ['ping', 'lf', 'solve', 'zbus', 'bench']) assert.ok(p.ops.includes(k), k);
  await assert.rejects(() => runOp('yok'), /Bilinmeyen çözücü işlemi/);
  const off = registerSolverOp('kare', ({ x }) => x * x);
  assert.equal(await runOp('kare', { x: 7 }), 49);
  off();
  assert.ok(!solverOps().includes('kare'));
});

test('Node: işçi yok → satır içi; lf sonucu doğrudan çözümle aynı (sweep ve ybus)', async () => {
  const S = createSolver();
  assert.equal(S.mode, 'inline');
  const net = synthLfNet(60, { meshes: 4, seed: 3 });
  const ref = summarize(solveLoadFlow(net));
  for (const solver of ['sweep', 'ybus']) {
    const { R, S: sum } = await S.run('lf', { net, solver });
    assert.ok(R.converged);
    for (const [k, n] of ref.nodes) if (n.energized) assert.ok(X.abs(X.sub(n.V[0], sum.nodes.get(k).V[0])) < 1e-5, `${solver} ${k}`);
  }
  await assert.rejects(() => S.run('lf', {}), /net/);
  S.terminate();
  await assert.rejects(() => S.run('ping'), /kapatıldı/);
  assert.equal(sharedSolver(), sharedSolver());
});

test('sahte işçi: protokol (id eşleme, eşzamanlı istekler, hata iletimi), solve ve zbus işlemleri', async () => {
  FakeWorker.crash = false; FakeWorker.silent = false;
  const S = createSolver({ WorkerImpl: FakeWorker });
  assert.equal(S.mode, 'worker');
  assert.equal(FakeWorker.last.opts.type, 'module');
  // eşzamanlı istekler
  const B = new SparseBuilder(30);
  for (const [i, j, R, Xx] of synthYbusBranches(30, { meshes: 5, seed: 2 })) B.addImpedance(i, j, { R, X: Xx });
  const A = B.toCSC();
  const b = { re: Array.from({ length: 30 }, (_, i) => i % 3), im: Array.from({ length: 30 }, () => 0.5) };
  const [s1, z1, p1] = await Promise.all([
    S.run('solve', { A, b }),
    S.run('zbus', { n: 30, branches: synthYbusBranches(30, { meshes: 5, seed: 2 }), diag: [0, 7], pairs: [[3, 9]], cols: [4] }),
    S.run('ping'),
  ]);
  assert.equal(p1.ok, true);
  const ref = X.solve(toDense(A), b.re.map((r, i) => X.C(r, b.im[i])));
  for (let i = 0; i < 30; i++) assert.ok(X.abs(X.sub(X.C(s1.x.re[i], s1.x.im[i]), ref[i])) < 1e-9);
  const inv = X.invert(toDense(A));
  assert.ok(Math.abs(z1.diag[1][1] - inv[7][7].re) < 1e-9 && Math.abs(z1.pairs[0][3] - inv[3][9].im) < 1e-9);
  assert.ok(z1.cols[0][1] instanceof Float64Array);
  assert.ok(Math.abs(z1.cols[0][1][12] - inv[12][4].re) < 1e-9);
  // hata iletimi
  await assert.rejects(() => S.run('yok'), (e) => /Bilinmeyen/.test(e.message));
  // tekil Z-bus
  const sing = await S.run('zbus', { n: 2, branches: [[0, 1, 1, 1]] });
  assert.equal(sing.singular, true);
  // küçük istek satır içi (işçiye gönderilmez)
  const S2 = createSolver({ WorkerImpl: FakeWorker, inlineBelow: (op) => op === 'ping' });
  const before = FakeWorker.last.sent;
  await S2.run('ping');
  assert.equal(FakeWorker.last.sent, before);
  S.terminate(); S2.terminate();
});

test('sahte işçi: çökme → bekleyen istekler satır içi yedekle tamamlanır; zaman aşımı; kapatma bekleyenleri reddeder', async () => {
  FakeWorker.crash = true; FakeWorker.silent = false;
  const S = createSolver({ WorkerImpl: FakeWorker });
  const r = await S.run('lf', { net: synthLfNet(20, { seed: 4 }) });
  assert.ok(r.R.converged);
  assert.equal(S.mode, 'inline');
  FakeWorker.crash = false; FakeWorker.silent = true;
  const T = createSolver({ WorkerImpl: FakeWorker, timeout: 20 });
  await assert.rejects(() => T.run('ping'), /zaman aşımı/);
  const U = createSolver({ WorkerImpl: FakeWorker });
  const p = U.run('ping');
  assert.equal(U.pending, 1);
  U.terminate();
  await assert.rejects(() => p, /kapatıldı/);
  FakeWorker.silent = false;
  T.terminate();
  // satır içi çalıştırma sonucu klonlanır (çağıran değiştirebilir)
  const a = await runInline('ping'), c = await runInline('ping');
  a.ops.push('x');
  assert.ok(!c.ops.includes('x'));
});

test('ölçüm planı (runBench): satır alanları; yük akışı iki yöntemde yakınsar', () => {
  const rows = runBench({ sizes: [50, 200], lfMax: 200 });
  assert.equal(rows.length, 4);
  for (const r of rows) {
    assert.ok(r.factorMs >= 0 && r.solveMs >= 0 && r.fill >= 1);
    assert.ok(r.lfOk, `n=${r.n} göz=${r.meshes}`);
  }
  assert.equal(rows[0].fill, 1); // radyal: dolgusuz
});
