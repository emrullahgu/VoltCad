// Dengesiz 3 faz yük akışı, aşama 1 (src/net/unbal.js, src/net/unbalrun.js; model.js faz bağlantısı / hat tanımı).
// Doğrulama: IEEE 4 düğüm (YNyn0 / Dyn1, dengeli / dengesiz) ve IEEE 13 düğüm yayımlanmış düğüm gerilimleri (±%0,5 kabul ölçütü;
// gerçekleşen fark çok daha küçüktür), mevcut yük akışıyla (src/net/loadflow.js) aynı veride aynı sonuç, kapalı biçim elle hesaplar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import {
  solveUnbalanced, summarizeUnbal, fromLfNetwork, loadElements, loadCurrents4, elementCurrent, xfModel, normConn, normPhases, ubFindings,
  normalizeUbSettings, unbalCsv, UB_RULES,
} from '../src/net/unbal.js';
import { runUnbalanced } from '../src/net/unbalrun.js';
import { zabcFromSeq } from '../src/net/linecalc.js';
import { solveLoadFlow, summarize, runLoadFlow } from '../src/net/loadflow.js';
import { buildNetModel, normalizeNet, serializeNet, isEmptyNet, emptyNet, normLineSpec, normLoadConn, PHASE_CONNS } from '../src/net/model.js';
import { ieee4Net, ieee13Net } from './unbal1-build.js';
import { IEEE4, IEEE13_EXPECTED } from './unbal1-fixtures.js';
import { buildingProject, panel } from './netmodel-fixtures.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// ---------------------------------------------------------------- IEEE 4 düğüm
for (const conn of ['YNyn0', 'Dyn1']) for (const ld of ['bal', 'unbal']) {
  test(`IEEE 4 düğüm ${conn} ${ld === 'bal' ? 'dengeli' : 'dengesiz'} yük: düğüm gerilimleri yayımlanmış sonuçla ±%0,5 (gerçekleşen ≤ %0,05)`, () => {
    const R = solveUnbalanced(ieee4Net(conn, ld));
    assert.ok(R.converged);
    const S = summarizeUnbal(R);
    const exp = IEEE4.expected[`${conn}-${ld}`];
    for (const k of ['2', '3', '4']) {
      const n = S.nodes.get(k);
      const ll = conn === 'Dyn1' && k === '2';
      exp[`n${k}`].forEach(([V, a], i) => {
        const m = ll ? n.ll[i] : n.mag[i], g = ll ? n.llAng[i] : n.ang[i];
        const e = Math.abs(m - V) / V;
        assert.ok(e < 5e-3, `düğüm ${k}${'abc'[i]}: ${m.toFixed(1)} V ≠ ${V} V`);
        assert.ok(e < 5e-4, `düğüm ${k}${'abc'[i]}: sıkı tolerans ${m.toFixed(1)} V / ${V} V`);
        assert.ok(angDiff(g, a) < 0.1, `düğüm ${k}${'abc'[i]} açı ${g.toFixed(2)}° ≠ ${a}°`);
      });
    }
    // dengesiz yükte VUF > dengeli yükte
    if (ld === 'unbal') assert.ok(S.nodes.get('4').vuf > 2, `VUF ${S.nodes.get('4').vuf}`);
  });
}

test('IEEE 4 düğüm: Dyn1 YG tarafı akımlarında sıfır bileşen yok; YNyn0 AG nötr akımı Kron tn ile raporlanır', () => {
  const S = summarizeUnbal(solveUnbalanced(ieee4Net('Dyn1', 'unbal')));
  const b = S.branches.get('L12');
  assert.ok(b.Ires < 1e-6 * Math.max(...b.mag), `|ΣI| ${b.Ires}`);
  const S2 = summarizeUnbal(solveUnbalanced(ieee4Net('YNyn0', 'unbal')));
  const l34 = S2.branches.get('L34');
  assert.ok(l34.In > 1 && l34.In < l34.Ires, `nötr iletken ${l34.In} A, toplam dönüş ${l34.Ires} A (fark topraktan)`);
  assert.equal(S2.nodes.get('4').grounded, true);
});

// ---------------------------------------------------------------- IEEE 13 düğüm
const check13 = (S, tolPu, tolAng) => {
  let worst = 0;
  for (const [k, ex] of Object.entries(IEEE13_EXPECTED)) {
    const n = S.nodes.get(k);
    assert.ok(n?.energized, k);
    ex.forEach((e, i) => {
      if (!e) { assert.equal(n.mag[i], null, `${k}${'abc'[i]} fazı olmamalı`); return; }
      const d = Math.abs(n.pu[i] - e[0]) / e[0];
      worst = Math.max(worst, d);
      assert.ok(d < tolPu, `${k}${'abc'[i]}: ${n.pu[i].toFixed(4)} pu ≠ ${e[0]}`);
      assert.ok(angDiff(n.ang[i], e[1]) < tolAng, `${k}${'abc'[i]} açı ${n.ang[i].toFixed(2)}° ≠ ${e[1]}°`);
    });
  }
  return worst;
};
test('IEEE 13 düğüm (yayılı yük yarı yarıya uçlarda): tüm düğüm gerilimleri ±%0,5 (gerçekleşen ≤ %0,05), açılar ±0,1°', () => {
  const R = solveUnbalanced(ieee13Net({ dist: 'half' }));
  assert.ok(R.converged);
  assert.deepEqual(R.issues, []);
  const S = summarizeUnbal(R);
  const w = check13(S, 5e-3, 0.1);
  assert.ok(w < 5e-4, `en büyük fark ${w}`);
  // yayımlanmış dal akımlarından örnekler (A): 671–692, 692–675, 684–652, 684–611, 632–645
  const I = (id) => S.branches.get(id).mag;
  const near = (a, b, t = 5e-3) => Math.abs(a - b) / b < t;
  const i692 = I('671-692'), i675 = I('692-675');
  assert.ok(near(i692[0], 229.11) && near(i692[1], 69.61) && near(i692[2], 178.38), `671–692 ${i692}`);
  assert.ok(near(i675[0], 205.33) && near(i675[1], 69.59) && near(i675[2], 124.07), `692–675 ${i675}`);
  assert.ok(near(I('684-652')[0], 63.08), `684–652 ${I('684-652')}`);
  assert.ok(near(I('684-611')[2], 71.15));
  assert.ok(near(I('632-645')[1], 143.02) && near(I('632-645')[2], 65.21));
  assert.equal(I('632-645')[0], 0);
  // regülatör çıkışı = (1 + 0,00625·kademe)
  const rg = S.nodes.get('RG60');
  assert.ok(Math.abs(rg.pu[0] - 1.0625) < 1e-9 && Math.abs(rg.pu[2] - 1.06875) < 1e-9);
});

test('IEEE 13 düğüm: yayılı yük 1/3 noktasında ve Carson + Kron ile türetilmiş hat matrisleriyle de ±%0,5', () => {
  check13(summarizeUnbal(solveUnbalanced(ieee13Net({ dist: 'third' }))), 5e-3, 0.2);
  check13(summarizeUnbal(solveUnbalanced(ieee13Net({ dist: 'half', fromGeometry: true }))), 5e-3, 0.2);
  check13(summarizeUnbal(solveUnbalanced(ieee13Net({ dist: 'mid', shunt: false }))), 5e-3, 0.2);
});

test('IEEE 13 düğüm: güç dengesi (kaynak = yük + kayıp), VUF ve CSV', () => {
  const S = summarizeUnbal(solveUnbalanced(ieee13Net({ dist: 'half' })));
  const t = S.totals;
  assert.ok(Math.abs(t.Psrc - (t.Pload + t.Ploss)) < 1e-6 * t.Psrc, `${t.Psrc} ≠ ${t.Pload} + ${t.Ploss}`);
  assert.ok(Math.abs(t.Qsrc - (t.Qload + t.Qloss)) < 1e-6 * Math.abs(t.Qsrc));
  assert.ok(S.nodes.get('671').vuf > 1, 'IEEE 13 güçlü dengesiz');
  assert.equal(S.nodes.get('684').vuf, null, '2 fazlı düğümde VUF yok');
  const csv = unbalCsv({ S, issues: [], mode: { name: 'IEEE 13' } });
  assert.ok(csv.startsWith('﻿VoltCAD dengesiz yük akışı'));
  assert.ok(/675;abc;/.test(csv));
});

// ---------------------------------------------------------------- kapalı biçim
test('tek hat + sabit empedanslı yıldız yük: kapalı biçim; dengeli yükte nötr akımı 0, VUF 0', () => {
  const E = 230, Zl = C(0.1, 0.05), Pn = 3000;
  const Zabc = [[Zl, C(), C()], [C(), Zl, C()], [C(), C(), Zl]];
  const net = {
    nodes: [{ id: 'S', Un: 400 }, { id: 'B', Un: 400 }], source: { node: 'S', E },
    branches: [{ id: 'L', from: 'S', to: 'B', Z: Zabc }],
    loads: [{ id: 'Y', node: 'B', conn: 'abc', wiring: 'Y', model: 'Z', P: 3 * Pn / 1e3, Q: 0, Unom: E }],
  };
  const S = summarizeUnbal(solveUnbalanced(net));
  const Rl = (E * E) / Pn;
  const V = X.abs(X.div(C(E * Rl), X.add(C(Rl), Zl)));
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(S.nodes.get('B').mag[i] - V) < 1e-6);
  assert.ok(S.nodes.get('B').vuf < 1e-9);
  assert.ok(S.branches.get('L').Ires < 1e-9);
  // simetrili bileşen hattı + dengeli yük: karşılıklı empedansa rağmen VUF 0
  const net2 = { ...net, branches: [{ id: 'L', from: 'S', to: 'B', Z: zabcFromSeq(C(0.1, 0.05), C(0.4, 0.2)) }] };
  assert.ok(summarizeUnbal(solveUnbalanced(net2)).nodes.get('B').vuf < 1e-9);
});

test('tek fazlı yük, açık nötr (4 telli): nötr akımı = faz akımı, nötr kayması, VUF > 0', () => {
  const Z = C(0.2, 0.08), Zn = C(0.3, 0.08);
  const Z4 = X.zeros(4); for (let i = 0; i < 3; i++) Z4[i][i] = Z; Z4[3][3] = Zn;
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'B', Un: 400 }], source: { node: 'S', E: 230 }, branches: [{ id: 'L', from: 'S', to: 'B', Z4 }], loads: [{ id: 'L1', node: 'B', conn: 'a', model: 'PQ', P: 5, Q: 1 }] };
  const S = summarizeUnbal(solveUnbalanced(net));
  const b = S.branches.get('L'), n = S.nodes.get('B');
  assert.ok(Math.abs(b.In - b.mag[0]) < 1e-9 && b.mag[1] < 1e-12);
  assert.ok(n.VnMag > 1, `Vn ${n.VnMag}`);
  assert.ok(n.mag[1] > 230 && n.mag[0] < 230, 'yüksüz fazlarda gerilim yükselir (nötr kayması)');
  assert.ok(n.vuf > 0.5);
  assert.equal(n.grounded, false);
  // yük gücü sabit
  assert.ok(Math.abs(S.loads.get('L1').P - 5) < 1e-6);
});

test('yük modelleri ve elemanları: Y/D, faz-faz, ZIP', () => {
  const V = [X.polarDeg(230, 0), X.polarDeg(230, -120), X.polarDeg(230, 120), C()];
  assert.deepEqual(loadElements({ conn: 'abc', P: 9 }).map((e) => [e.p, e.q]), [[0, 1], [1, 2], [2, 0]]);
  assert.deepEqual(loadElements({ conn: 'abc', wiring: 'Y', P: 9 }).map((e) => [e.p, e.q]), [[0, 3], [1, 3], [2, 3]]);
  assert.deepEqual(loadElements({ conn: 'ca', P: 1 }).map((e) => [e.p, e.q]), [[2, 0]]);
  assert.equal(loadElements({ conn: 'b', P: 1 }, 400)[0].Un, 400 / SQ3);
  assert.equal(loadElements({ conn: 'ab', P: 1 }, 400)[0].Un, 400);
  const I = loadCurrents4({ conn: 'abc', wiring: 'D', P: 30, Q: 0 }, V);
  assert.ok(X.abs(X.add(X.add(I[0], I[1]), I[2])) < 1e-9, 'üçgen: sıfır bileşen yok');
  assert.ok(Math.abs(X.abs(I[0]) - 30000 / (SQ3 * 230 * SQ3)) < 1e-6);
  const S = C(1000, 500), U = X.polarDeg(200, 10);
  assert.ok(Math.abs(X.abs(elementCurrent('I', U, S, 230)) - X.abs(S) / 230) < 1e-9);
  assert.ok(Math.abs(X.abs(elementCurrent('Z', U, S, 230)) - (X.abs(S) * 200) / 230 / 230) < 1e-9);
  assert.ok(X.near(X.mul(U, X.conj(elementCurrent('PQ', U, S, 230))), S, 1e-9));
});

test('bağlantı grupları: boşta Dyn11 AG 30° ileri, Dyn1 30° geri, YNyn0 aynı faz; oran ve kademe', () => {
  const mk = (conn, tapPct = 0) => ({ nodes: [{ id: 'H', Un: 10000 }, { id: 'L', Un: 400 }], source: { node: 'H', E: 10000 / SQ3 }, branches: [{ id: 'T', from: 'H', to: 'L', kind: 'xf', xf: { conn, Sn: 630, Uh: 10000, Ul: 400, uk: 6, Pk: 6.5, tapPct } }], loads: [] });
  const ang = (conn) => summarizeUnbal(solveUnbalanced(mk(conn))).nodes.get('L');
  assert.ok(angDiff(ang('Dyn11').ang[0], 30) < 1e-9);
  assert.ok(angDiff(ang('Dyn1').ang[0], -30) < 1e-9);
  assert.ok(angDiff(ang('YNyn0').ang[0], 0) < 1e-9);
  assert.ok(Math.abs(ang('Dyn11').mag[0] - 400 / SQ3) < 1e-9);
  assert.ok(Math.abs(summarizeUnbal(solveUnbalanced(mk('Dyn11', 2.5))).nodes.get('L').mag[0] - 1.025 * 400 / SQ3) < 1e-9);
  const T = xfModel({ conn: 'Dyn11', Sn: 630, Uh: 10000, Ul: 400, uk: 6, Pk: 6.5 });
  assert.ok(Math.abs(X.abs(T.Zt) - 0.06 * 400 * 400 / 630e3) < 1e-12);
  assert.throws(() => xfModel({ Sn: 0 }), /eksik/);
  // AG'de tek fazlı yük → Dyn YG hattında iki faz akımı, sıfır bileşen yok
  const net = mk('Dyn11'); net.loads.push({ id: 'x', node: 'L', conn: 'a', P: 10, Q: 0 });
  const S = summarizeUnbal(solveUnbalanced(net));
  const Ih = S.branches.get('T');
  assert.ok(Ih.mag[0] > 10, 'AG akımı');
  const Iin = [0, 1, 2].map((c) => X.abs(S.nodes.get('L') ? solveUnbalanced(net).Isrc[c] : C()));
  assert.ok(Iin[0] > 0.1 && Iin[1] > 0.1 && Iin[2] < 1e-9, `YG akımları ${Iin}`);
});

test('topoloji: göz dalı, ters trafo, eksik faz, çok kaynak bulguları; enerjisiz düğüm', () => {
  const Z = [[C(0.1), C(), C()], [C(), C(0.1), C()], [C(), C(), C(0.1)]];
  const net = {
    nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }, { id: 'B', Un: 400 }, { id: 'Y', Un: 400 }, { id: 'Q', Un: 400 }],
    source: { node: 'S', E: 230 }, sources: [{ node: 'S' }, { node: 'Q' }],
    branches: [
      { id: 'SA', from: 'S', to: 'A', Z }, { id: 'AB', from: 'A', to: 'B', Z, phases: 'b' }, { id: 'SB', from: 'S', to: 'B', Z },
      { id: 'T', from: 'Y', to: 'A', kind: 'xf', xf: { conn: 'Dyn11', Sn: 100, Uh: 400, Ul: 400, uk: 4 } },
    ],
    loads: [{ id: 'la', node: 'A', conn: 'a', P: 1 }, { id: 'lx', node: 'B', conn: 'ab', P: 1 }],
  };
  const R = solveUnbalanced(net);
  const codes = R.issues.map((i) => i.code);
  for (const c of ['mesh', 'reversed', 'multiSource']) assert.ok(codes.includes(c), c);
  assert.ok(!R.energized.has('Y'));
  const S = summarizeUnbal(R);
  assert.equal(S.nodes.get('Y').energized, false);
  // B, SB üzerinden (BFS sırası) abc; AB göz dalı
  assert.ok(S.nodes.get('B').energized);
  assert.throws(() => solveUnbalanced({ nodes: [], branches: [] }), /Kaynak/);
  // eksik faz: tek fazlı dal arkasındaki faz-faz yük
  const net2 = { nodes: [{ id: 'S', Un: 400 }, { id: 'B', Un: 400 }], source: { node: 'S', E: 230 }, branches: [{ id: 'SB', from: 'S', to: 'B', Z, phases: 'b' }], loads: [{ id: 'lx', node: 'B', conn: 'ab', P: 1 }] };
  const R2 = solveUnbalanced(net2);
  assert.ok(R2.issues.some((i) => i.code === 'loadPhase'));
  assert.equal(summarizeUnbal(R2).loads.get('lx').skipped, true);
  assert.equal(summarizeUnbal(R2).nodes.get('B').phases, 'b');
});

test('bağlantı dizgesi normalleştirme', () => {
  assert.equal(normConn('3F'), 'abc');
  assert.equal(normConn('L2'), 'b');
  assert.equal(normConn('L3-L1'), 'ca');
  assert.equal(normConn('ba'), 'ab');
  assert.equal(normConn('ac'), 'ca');
  assert.equal(normConn('L1L2L3'), 'abc');
  assert.equal(normConn('xx'), null);
  assert.equal(normConn('aa'), null);
  assert.equal(normPhases('ca'), 'ac');
  assert.deepEqual(PHASE_CONNS, ['abc', 'a', 'b', 'c', 'ab', 'bc', 'ca']);
});

// ---------------------------------------------------------------- mevcut yük akışıyla eşdeğerlik
test('dengeli durum: aynı ağda mevcut yük akışıyla (solveLoadFlow) aynı gerilimler (1e-9 pu); dengesiz 1F yüklerde de aynı', () => {
  const Zc = C(0.02, 0.008);
  const lf = {
    nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400, ks: 0.8 }, { id: 'B', Un: 400 }, { id: 'C', Un: 400 }],
    sources: [{ id: 'S', E: 400 / SQ3, Z: C(0.003, 0.012) }],
    branches: [{ id: 'SA', a: 'S', b: 'A', Z: Zc, Zn: Zc }, { id: 'AB', a: 'A', b: 'B', Z: X.scale(Zc, 3), Zn: X.scale(Zc, 3) }, { id: 'AC', a: 'A', b: 'C', Z: X.scale(Zc, 5), Zn: X.scale(Zc, 8) }],
    loads: [
      { id: 'm', node: 'B', conn: '3F', P: 30, Q: 15, model: 'P', Unom: 400 },
      { id: 'z', node: 'C', conn: '3F', P: 12, Q: 3, model: 'Z', Unom: 400 },
      { id: 'i', node: 'A', conn: '3F', P: 8, Q: 2, model: 'I', Unom: 400 },
    ],
  };
  const cmp = (net) => {
    const L = summarize(solveLoadFlow(net, { tol: 1e-12, maxIt: 200 }));
    const U = summarizeUnbal(solveUnbalanced(fromLfNetwork(net).net, { tol: 1e-12, maxIt: 200 }));
    let d = 0;
    for (const k of ['A', 'B', 'C']) for (let c = 0; c < 3; c++) d = Math.max(d, X.abs(X.sub(L.nodes.get(k).V[c], U.nodes.get(k).V[c])) / 230);
    return { d, L, U };
  };
  const bal = cmp(lf);
  assert.ok(bal.d < 1e-9, `dengeli fark ${bal.d}`);
  assert.ok(bal.U.nodes.get('B').vuf < 1e-9);
  const un = cmp({ ...lf, loads: [...lf.loads, { id: 'p1', node: 'C', conn: 'L1', P: 6, Q: 1, model: 'P', Unom: 230 }, { id: 'p3', node: 'B', conn: 'L3', P: 2, Q: 0, model: 'Z', Unom: 230 }] });
  assert.ok(un.d < 1e-9, `dengesiz fark ${un.d}`);
  assert.ok(Math.abs(un.L.branches.get('AC').In - un.U.branches.get('AC').In) < 1e-6, 'nötr akımı aynı');
});

const singleSourceNet = () => ({ version: 1, system: 'TN-S', grid: { earthing: 'TN-S' } });
test('ağ modelinde runUnbalanced: proje kaynağı, ks, mevcut yük akışıyla aynı (kablo modeli); faz bağlantısı ve hat tanımı etkisi', () => {
  const proj = buildingProject();
  proj.list = proj.list.filter((p) => p.name !== 'ADP-B' && p.name !== 'TP-2' && p.name !== 'ACIL');
  const M = buildNetModel({ project: proj, net: singleSourceNet() });
  const U = runUnbalanced({ M, compare: true });
  assert.ok(U.converged, U.issues.map((i) => i.text).join('; '));
  assert.ok(U.compare.maxDiffPu < 1e-6, `fark ${U.compare.maxDiffPu}`);
  const L = runLoadFlow({ M });
  for (const k of ['P:ADP-A', 'P:TP-1']) for (let c = 0; c < 3; c++) assert.ok(Math.abs(U.S.nodes.get(k).mag[c] - L.S.nodes.get(k).mag[c]) < 1e-4);
  // TP-1 devreleri L1 → nötr akımı > 0, tali besleme nötr akımı raporlanır
  const feed = U.S.branches.get('B:ADP-A/→TP-1');
  assert.ok(feed.In > 1);
  // yük bağlantısı değişikliği: TP-1/2 L2'ye → TP-1 baranın nötr akımı küçülür
  const N2 = { ...singleSourceNet(), loadConn: { 'C:TP-1/2': { conn: 'L2' } } };
  const U2 = runUnbalanced({ M: buildNetModel({ project: proj, net: N2 }) });
  assert.ok(U2.S.branches.get('B:ADP-A/→TP-1').In < feed.In);
  assert.equal(U2.S.loads.get('C:TP-1/2').conn, 'b');
  // hat tanımı: tali besleme simetrili bileşenle (Kron, topraklı nötr)
  const N3 = { ...singleSourceNet(), lines: { 'B:ADP-A/→TP-1': { type: 'seq', L: 40, R1: 0.32, X1: 0.08, R0: 1.28, X0: 0.32 } } };
  const M3 = buildNetModel({ project: proj, net: N3 });
  assert.equal(M3.branches.get('B:ADP-A/→TP-1').line.type, 'seq');
  const U3 = runUnbalanced({ M: M3 });
  assert.equal(U3.S.branches.get('B:ADP-A/→TP-1').meta.lineType, 'seq');
  assert.ok(U3.S.nodes.get('P:TP-1').grounded);
  // trafo olarak modellenen dal (Dyn11): AG fazı 30° döner
  const N4 = { ...singleSourceNet(), lines: { 'B:ADP-A/→TP-1': { xf: { conn: 'Dyn11', Sn: 100, Uh: 400, Ul: 400, uk: 4 } } } };
  const U4 = runUnbalanced({ M: buildNetModel({ project: proj, net: N4 }) });
  assert.ok(angDiff(U4.S.nodes.get('P:TP-1').ang[0] - U4.S.nodes.get('P:ADP-A').ang[0], 30) < 3);
});

test('ağ modeli: çok kaynaklı ağ aşama 1 dışında (bulgu), kaynak yoksa hata', () => {
  const proj = buildingProject();
  const M = buildNetModel({ project: proj, net: { sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP-B', params: { SkQmax: 500, Sr: 1000, uk: 6 } }], couplings: [{ id: 'K1', a: 'ADP-A', b: 'ADP-B', normal: 'closed' }] } });
  const U = runUnbalanced({ M });
  assert.ok(U.issues.some((i) => i.code === 'multiSource' || i.code === 'mesh'));
  const U0 = runUnbalanced({ M: buildNetModel({ project: { list: [], source: null }, net: null }), mode: { id: 'x', name: 'x', sw: { 'M:YOK': 'open' } } });
  assert.ok(U0.S || U0.issues.some((i) => i.code === 'noSource'));
});

// ---------------------------------------------------------------- model.js kalıcılık
test('model.js: lines / loadConn normalleştirme, gidiş-dönüş, boş veri, eski veriyle uyum', () => {
  assert.deepEqual(emptyNet().lines, {});
  assert.ok(isEmptyNet(normalizeNet({ lines: { x: { foo: 1 } } })), 'bilinmeyen alan atılır');
  const N = normalizeNet({
    lines: { 'B:ADP/1': { type: 'geometry', L: '120', phases: 'L1-L2', geom: { phases: [{ ph: 'a', x: 0, y: 8, gmr: 0.005, r: 0.3 }] }, junk: 5 }, bad: { type: 'yok' } },
    loadConn: { 'C:ADP/1': { conn: 'L3', wiring: 'Y' }, 'C:ADP/2': { conn: 'zz' } },
  });
  assert.deepEqual(N.lines['B:ADP/1'], { phases: 'ab', type: 'geometry', L: 120, geom: { phases: [{ ph: 'a', x: 0, y: 8, gmr: 0.005, r: 0.3 }] } });
  assert.equal(N.lines.bad, undefined);
  assert.deepEqual(N.loadConn, { 'C:ADP/1': { conn: 'c', wiring: 'Y' } });
  assert.ok(!isEmptyNet(N));
  assert.deepEqual(normalizeNet(JSON.parse(JSON.stringify(serializeNet(N)))), N);
  assert.equal(normLineSpec(null), null);
  assert.equal(normLoadConn({}), null);
  assert.deepEqual(normLineSpec({ xf: { conn: 'zz', Sn: '400' } }), { xf: { conn: 'Dyn11', Sn: 400 } });
  // eski (unbal1 öncesi) veri: alanlar yok → boş nesneler, model aynı
  const old = normalizeNet({ system: 'TN-S' });
  assert.deepEqual(old.lines, {}); assert.deepEqual(old.loadConn, {});
  const proj = { list: [panel('ADP', null, [['1', 2, 'L2'], ['2', 4, '3F'], ['3', 1, '']])], source: { SkQ: 500, Sr: 400, uk: 4, Ur: 400 } };
  const M = buildNetModel({ project: proj, net: { loadConn: { 'C:ADP/3': { conn: 'ab' } }, lines: { 'B:ADP/9': { type: 'seq', L: 1 } } } });
  assert.equal(M.nodes.get('C:ADP/1').conn, 'b');
  assert.equal(M.nodes.get('C:ADP/2').conn, 'abc');
  assert.equal(M.nodes.get('C:ADP/3').conn, 'ab');
  assert.equal(M.nodes.get('C:ADP/3').connSet, true);
  assert.ok(M.issues.some((i) => i.code === 'staleLine'));
});

test('bulgular: VUF, gerilim bandı, nötr akımı; ayarlar ve kural kodları', () => {
  const st = normalizeUbSettings({ vufMax: 1, Umin: 95, inRatio: 10, maxIt: 99999 });
  assert.equal(st.maxIt, 1000);
  assert.equal(normalizeUbSettings({}).vufMax, 2);
  const S = summarizeUnbal(solveUnbalanced(ieee4Net('YNyn0', 'unbal')));
  const F = ubFindings(S, st);
  const codes = new Set(F.map((f) => f.code));
  for (const c of ['vuf', 'underVoltage', 'neutral']) assert.ok(codes.has(c), c);
  const allCodes = Object.values(UB_RULES).flat();
  for (const f of F) assert.ok(allCodes.includes(f.code));
  assert.deepEqual(ubFindings(S, st, { isBus: () => false }).filter((f) => f.code === 'vuf'), []);
});
