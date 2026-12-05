// Dalga 3A unbal1 gözden geçirme düzeltmeleri: kompanzasyon kondansatörleri ve açık nötr (4×4) modeli.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import { solveUnbalanced, summarizeUnbal, fromLfNetwork } from '../src/net/unbal.js';
import { runUnbalanced } from '../src/net/unbalrun.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { overheadLine } from '../src/net/linecalc.js';
import { buildNetModel } from '../src/net/model.js';
import { buildingProject } from './netmodel-fixtures.js';

const { C } = X;
const net0 = () => ({ version: 1, system: 'TN-S', grid: { earthing: 'TN-S' } });
const proj1 = () => {
  const proj = buildingProject();
  proj.list = proj.list.filter((p) => p.name !== 'ADP-B' && p.name !== 'TP-2' && p.name !== 'ACIL');
  for (const p of proj.list) for (const c of p.circuits) c.cos = 0.7;
  return proj;
};

test('kompanzasyon (YUKAKISI comp): dengesiz akış aynı kondansatörü içerir; dengeli kablo modelinde mevcut yük akışıyla aynı', () => {
  const M = buildNetModel({ project: proj1(), net: net0() });
  const lfSettings = { comp: [{ bus: 'ADP-A', mode: 'fixed', Qc: 10, on: true, cos2: 0.95 }] };
  const L = runLoadFlow({ M, settings: lfSettings });
  assert.equal(L.comp.length, 1);
  assert.equal(L.comp[0].Qsw, 10);
  const L0 = runLoadFlow({ M });
  const U = runUnbalanced({ M, lfSettings, compare: true });
  assert.ok(U.converged);
  assert.ok(U.net.loads.some((l) => String(l.id).startsWith('CAP:')), 'kondansatör yükü eklendi');
  // kaynak reaktif gücü kompanzasyonlu yük akışıyla aynı (kompanzasyonsuzdan ~10 kVAr düşük)
  assert.ok(Math.abs(U.totals.Qsrc - L.S.totals.Qsrc) < 1e-3, `Qsrc ${U.totals.Qsrc} / ${L.S.totals.Qsrc}`);
  assert.ok(L0.S.totals.Qsrc - U.totals.Qsrc > 8);
  for (const k of ['P:ADP-A', 'P:TP-1']) for (let c = 0; c < 3; c++) assert.ok(Math.abs(U.S.nodes.get(k).mag[c] - L.S.nodes.get(k).mag[c]) < 1e-4, `${k} faz ${c}`);
  assert.ok(U.compare.maxDiffPu < 1e-6);
  // hazır yük akışı sonucu verilirse aynı sonuç
  const U2 = runUnbalanced({ M, mode: L.mode, lfSettings, lf: L });
  assert.ok(Math.abs(U2.totals.Qsrc - U.totals.Qsrc) < 1e-9);
  // otomatik kademe de taşınır
  const auto = { comp: [{ bus: 'ADP-A', mode: 'auto', on: true, cos2: 0.95 }] };
  const La = runLoadFlow({ M, settings: auto });
  const Ua = runUnbalanced({ M, lfSettings: auto });
  assert.ok(La.comp[0].Qsw > 0);
  assert.ok(Math.abs(Ua.totals.Qsrc - La.S.totals.Qsrc) < 1e-3);
});

const oneBranch = (spec) => {
  const Zc = C(0.115, 0.008);
  const lf = {
    nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }],
    sources: [{ id: 'S', E: 230, Z: C() }],
    branches: [{ id: 'SA', a: 'S', b: 'A', Z: Zc, Zn: Zc, meta: { L: 100 } }],
    loads: [{ id: 'z', node: 'A', conn: 'L1', P: 10, Q: 0, model: 'Z', Unom: 230 }],
  };
  const cv = fromLfNetwork(lf, { lines: { SA: spec } });
  const S = summarizeUnbal(solveUnbalanced(cv.net, { tol: 1e-12, maxIt: 300 }));
  const n = S.nodes.get('A');
  return { Uan: X.abs(X.sub(n.V[0], n.V[3] || C())), issues: cv.issues, br: cv.net.branches[0] };
};

test('açık nötr: simetrili bileşen modelinde nötr dönüşü iki kez sayılmaz (uyarı + 3×3)', () => {
  const seq = { type: 'seq', L: 100, R1: 1.15, X1: 0.08, R0: 4.6, X0: 0.32 };
  const k = oneBranch({ ...seq, neutral: 'kron' });
  const o = oneBranch({ ...seq, neutral: 'open' });
  // el hesabı: Zs = (2Z1 + Z0)/3 = 0,23 + j0,016 Ω; sabit empedans R = 230²/10 kW
  const Zs = C(0.23, 0.016), R = (230 * 230) / 10000;
  const Uhand = X.abs(X.div(C(230 * R), X.add(C(R), Zs)));
  assert.ok(Math.abs(k.Uan - Uhand) < 1e-6, `${k.Uan} / ${Uhand}`);
  assert.ok(Math.abs(o.Uan - k.Uan) < 1e-9, `open ${o.Uan} = kron ${k.Uan}`);
  assert.ok(!o.br.Z4);
  assert.ok(o.issues.some((i) => i.code === 'lineSpec' && /açık nötr/.test(i.text)));
});

test('açık nötr: havai hat geometrisinde ilkel Carson 4×4 (kron: false otomatik)', () => {
  const geom = {
    rho: 100,
    phases: [{ ph: 'a', x: 0, y: 9, gmr: 0.0065, r: 0.306 }, { ph: 'b', x: 0.8, y: 9, gmr: 0.0065, r: 0.306 }, { ph: 'c', x: 1.6, y: 9, gmr: 0.0065, r: 0.306 }],
    neutrals: [{ x: 0.4, y: 8, gmr: 0.0035, r: 0.6 }],
  };
  const spec = { type: 'geometry', L: 1000, geom };
  const o = oneBranch({ ...spec, neutral: 'open' });
  const k = oneBranch({ ...spec, neutral: 'kron' });
  const ref = overheadLine({ f: 50, ...geom, kron: false });
  assert.ok(o.br.Z4, '4×4 kuruldu');
  for (const [i, j] of [[0, 0], [0, 3], [3, 3], [1, 2]]) assert.ok(X.abs(X.sub(o.br.Z4[i][j], ref.Z4[i][j])) < 1e-12, `Z4[${i}][${j}] ilkel matris`);
  assert.equal(o.issues.length, 0);
  // açık nötrde düşüm Kron'dan büyük (dönüş akımı toprakla paylaşılmaz)
  assert.ok(o.Uan < k.Uan - 1, `${o.Uan} / ${k.Uan}`);
  // nötrsüz (3 telli) geometride açık nötr istenirse uyarı + 3×3
  const w3 = oneBranch({ ...spec, geom: { ...geom, neutrals: [] }, neutral: 'open' });
  assert.ok(!w3.br.Z4);
  assert.ok(w3.issues.some((i) => i.code === 'lineSpec'));
});
