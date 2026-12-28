// Yük akışı (src/net/loadflow.js) + karmaşık yardımcılar (src/net/cmatrix.js)
// Doğrulama: elle hesap (kapalı biçim), bağımsız düğüm (nodal) çözümü ve IEEE tarzı düzgün yüklü radyal fider (kurgusal veri).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import {
  solveLoadFlow, summarize, loadCurrents, cableImpedance, cableR20, rAtTheta, sourceModel, normalizeLfSettings, runLoadFlow, lossAdapter,
  loadFlowCsv, approxDrop, busSk, IEC60228_R20, LF_DEFAULTS,
} from '../src/net/loadflow.js';
import { buildNetModel } from '../src/net/model.js';
import { networkLosses, neutralCurrent } from '../src/losses.js';
import { voltageDrop } from '../src/calc.js';
import { examplePanel, computeProject } from '../src/panel.js';
import { buildingProject, buildingNet, panel } from './netmodel-fixtures.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const E0 = 400 / SQ3;
const near = (a, b, rel = 1e-6, abs = 1e-9) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));
const nearC = (a, b, rel = 1e-6) => X.abs(X.sub(a, b)) <= rel * Math.max(1, X.abs(a), X.abs(b));
const src = (id = 'S', E = E0, Z = C()) => ({ id, E, Z });

test('cmatrix: temel işlemler, çözüm ve simetrili bileşenler', () => {
  const a = C(3, 4), b = C(1, -2);
  assert.ok(nearC(X.mul(a, b), C(11, -2)));
  assert.ok(nearC(X.mul(X.div(a, b), b), a));
  assert.equal(X.abs(a), 5);
  const M = [[C(4, 1), C(1)], [C(2), C(3, -1)]];
  const x = [C(1, 1), C(-2, 0.5)];
  const sol = X.solve(M, X.matVec(M, x));
  assert.ok(nearC(sol[0], x[0]) && nearC(sol[1], x[1]));
  const I = X.matMul(M, X.invert(M));
  assert.ok(nearC(I[0][0], C(1)) && nearC(I[0][1], C(0)) && nearC(I[1][1], C(1)));
  assert.throws(() => X.solve([[C(1), C(2)], [C(2), C(4)]], [C(1), C(1)]), /Ağ çözülemedi/);
  // dengeli üçlü: yalnız pozitif bileşen
  const V = [0, -120, 120].map((d) => X.polarDeg(230, d));
  const [v0, v1, v2] = X.sequence(V);
  assert.ok(X.abs(v0) < 1e-9 && near(X.abs(v1), 230) && X.abs(v2) < 1e-9);
  assert.ok(X.unbalancePct(V) < 1e-9);
});

test('R(θ) ve IEC 60228 tablosu; katalog önceliği; kablo faz / nötr empedansı', () => {
  assert.equal(cableR20(16, 'Cu').R20, 1.15);
  assert.equal(cableR20(16, 'Cu').src, 'IEC 60228');
  assert.equal(cableR20(95, 'Al').R20, 0.32);
  assert.ok(near(cableR20(16, 'Cu', { rMode: 'rho' }).R20, 17.241 / 16));
  assert.equal(cableR20(16, 'Cu', { R20: 1.2 }).src, 'katalog');
  assert.ok(near(rAtTheta(1.15, 55, 'Cu'), 1.15 * (1 + 0.00393 * 35)));
  const z = cableImpedance({ L: 100, S: 16, mat: 'Cu' }, { theta: 55, x: 0.08 });
  assert.ok(near(z.Z.re, 1.15 * (1 + 0.00393 * 35) * 0.1));
  assert.ok(near(z.Z.im, 0.008));
  assert.ok(nearC(z.Z, z.Zn));
  // paralel kablo ve indirgenmiş nötr
  const z2 = cableImpedance({ L: 100, S: 95, SN: 50, n: 2, mat: 'Cu' }, { theta: 20, x: 0.08 });
  assert.ok(near(z2.Z.re, 0.193 * 0.1 / 2));
  assert.ok(near(z2.Zn.re, 0.387 * 0.1 / 2));
  // katalog araması
  const z3 = cableImpedance({ L: 1000, S: 16, cableCatalogId: 'k1' }, { theta: 20, lookup: (id) => (id === 'k1' ? { R20: 1.0, X: 0.1 } : null) });
  assert.ok(near(z3.Z.re, 1.0) && near(z3.Z.im, 0.1) && z3.src === 'katalog');
  assert.equal(cableImpedance({ L: 0, S: 16 }).ok, false);
});

test('kaynak modeli: trafo uk / Pk, kademe, şebeke S"kQ, jeneratör ideal', () => {
  const t = sourceModel({ srcKind: 'trafo', params: { Sr: 630, uk: 6, Pk: 6.5, Ur: 400 } }, { tap: 2.5 });
  const ZT = 0.06 * 400 * 400 / 630e3, RT = 6500 * 160000 / (630e3 ** 2);
  assert.ok(near(t.Z.re, RT));
  assert.ok(near(Math.hypot(t.Z.re, t.Z.im), ZT));
  assert.ok(near(t.E, E0 * 1.025));
  const g = sourceModel({ srcKind: 'grid', params: { Un: 400, SkQmax: 10, RX: 0.1 } });
  assert.ok(near(X.abs(g.Z), 400 * 400 / 10e6));
  assert.ok(near(g.Z.re / g.Z.im, 0.1));
  const ge = sourceModel({ srcKind: 'gen', params: { Ur: 400, Sr: 250, xd2: 12 } }, { Uop: 102 });
  assert.equal(X.abs(ge.Z), 0);
  assert.ok(near(ge.E, E0 * 1.02));
  assert.ok(sourceModel({ srcKind: 'trafo', params: { Sr: 630, uk: 6 } }).issues.some((s) => /Pk/.test(s)));
});

test('elle hesap 1: dengeli 3F sabit empedans yük — V = E·ZY/(ZY + Zk) (kapalı biçim)', () => {
  const Zk = C(0.05, 0.02);
  const P = 50, Q = 30; // kW, kvar (400 V'ta)
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }], sources: [src()], branches: [{ id: 'k', a: 'S', b: 'A', Z: Zk }],
    loads: [{ id: 'y', node: 'A', conn: '3F', P, Q, model: 'Z', Unom: 400 }] };
  const R = solveLoadFlow(net);
  assert.ok(R.converged);
  const ZY = X.div(C(400 * 400), X.conj(C(P * 1e3, Q * 1e3))); // yıldız eşdeğeri (faz başına)
  const Va = X.div(X.mul(C(E0), ZY), X.add(ZY, Zk));
  assert.ok(nearC(R.V.get('A')[0], Va, 1e-6), `${X.fmtPolar(R.V.get('A')[0], 4)} ≠ ${X.fmtPolar(Va, 4)}`);
  // nötr akımı yok (üçgen eşdeğeri)
  assert.ok(X.abs(R.Ibr.get('A')[3]) < 1e-9);
  const S = summarize(R);
  assert.ok(near(S.branches.get('k').loss.P, 3 * X.abs2(R.Ibr.get('A')[0]) * Zk.re, 1e-9));
});

test('elle hesap 2: 1F sabit güç yük — V = E − (Zf + Zn)·conj(S/V) kalıntısı ve tüketilen güç', () => {
  const Zf = C(0.3, 0.02), Zn = C(0.3, 0.02);
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }], sources: [src()], branches: [{ id: 'k', a: 'S', b: 'A', Z: Zf, Zn }],
    loads: [{ id: 'y', node: 'A', conn: 'L2', P: 3, Q: 1, model: 'P', Unom: 230 }] };
  const R = solveLoadFlow(net, { tol: 1e-10 });
  assert.ok(R.converged);
  const V = R.V.get('A');
  const U = X.sub(V[1], V[3]);
  const I = X.conj(X.div(C(3000, 1000), U));
  const E = X.polarDeg(E0, -120);
  const resid = X.sub(X.sub(E, X.mul(X.add(Zf, Zn), I)), U);
  assert.ok(X.abs(resid) < 1e-5, `kalıntı ${X.abs(resid)}`);
  const S = summarize(R);
  assert.ok(near(S.loads.get('y').P, 3, 1e-6) && near(S.loads.get('y').Q, 1, 1e-6));
  assert.ok(near(S.branches.get('k').In, X.abs(I), 1e-6), 'nötr akımı = faz akımı');
  // güç dengesi: kaynak = yük + kayıp
  assert.ok(near(S.totals.Psrc, S.totals.Pload + S.totals.Ploss, 1e-6));
});

test('elle hesap 3: nötr akımı = |Ia + Ib + Ic| (losses.js neutralCurrent ile aynı, eşit cos φ)', () => {
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }], sources: [src()], branches: [{ id: 'k', a: 'S', b: 'A', Z: C() }],
    loads: [['L1', 4], ['L2', 2], ['L3', 1]].map(([p, P], i) => ({ id: `y${i}`, node: 'A', conn: p, P, Q: P * Math.tan(Math.acos(0.9)), model: 'Z', Unom: E0 })) };
  const R = solveLoadFlow(net);
  const I = R.Ibr.get('A');
  const m = [0, 1, 2].map((c) => X.abs(I[c]));
  assert.ok(near(m[0], 4000 / 0.9 / E0, 1e-9));
  assert.ok(near(X.abs(I[3]), neutralCurrent(m[0], m[1], m[2]), 1e-9));
});

test('elle hesap 4: zayıf gözlü ağ — düğüm (nodal) çözümüyle aynı; göz dalı akımı', () => {
  // S —Z1— A —Z3— B —Z2— S ; B'de dengeli 3F sabit empedans yük (doğrusal → kesin çözüm)
  const Z1 = C(0.02, 0.01), Z2 = C(0.05, 0.02), Z3 = C(0.03, 0.01);
  const net = { nodes: ['S', 'A', 'B'].map((id) => ({ id, Un: 400 })), sources: [src()],
    branches: [{ id: 'b1', a: 'S', b: 'A', Z: Z1 }, { id: 'b2', a: 'S', b: 'B', Z: Z2 }, { id: 'b3', a: 'A', b: 'B', Z: Z3 }],
    loads: [{ id: 'y', node: 'B', conn: '3F', P: 80, Q: 40, model: 'Z', Unom: 400 }] };
  const R = solveLoadFlow(net, { tol: 1e-12, maxIt: 200 });
  assert.ok(R.converged);
  assert.equal(R.links.length, 1);
  const ZY = X.div(C(160000), X.conj(C(80e3, 40e3)));
  const y = (z) => X.inv(z);
  // [y1+y3, −y3; −y3, y2+y3+yL]·[VA; VB] = [y1·E; y2·E]
  const Y = [[X.add(y(Z1), y(Z3)), X.neg(y(Z3))], [X.neg(y(Z3)), X.add(X.add(y(Z2), y(Z3)), y(ZY))]];
  const [VA, VB] = X.solve(Y, [X.scale(y(Z1), E0), X.scale(y(Z2), E0)]);
  assert.ok(nearC(R.V.get('A')[0], VA, 1e-7), `${X.fmtPolar(R.V.get('A')[0], 5)} ≠ ${X.fmtPolar(VA, 5)}`);
  assert.ok(nearC(R.V.get('B')[0], VB, 1e-7));
  const S = summarize(R);
  const Iab = X.div(X.sub(VA, VB), Z3);
  assert.equal(R.links[0].id, 'b3');
  assert.ok(nearC(S.branches.get('b3').I[0], Iab, 1e-6));
  assert.ok(S.branches.get('b3').link);
});

test('elle hesap 5: farklı EMK\'lı iki paralel kaynak — dolaşım akımı (E1 − E2)/(Z1 + Z2)', () => {
  const Z1 = C(0.002, 0.01), Z2 = C(0.003, 0.012);
  const net = { nodes: [{ id: 'T1', Un: 400 }, { id: 'T2', Un: 400 }], sources: [src('T1', E0 * 1.025, Z1), src('T2', E0, Z2)],
    branches: [{ id: 'k', a: 'T1', b: 'T2', Z: C() }], loads: [] };
  const R = solveLoadFlow(net, { tol: 1e-12 });
  assert.ok(R.converged);
  const S = summarize(R);
  const I = X.div(C(E0 * 0.025), X.add(Z1, Z2));
  assert.ok(nearC(S.branches.get('k').I[0], I, 1e-6));
  assert.ok(X.abs(S.branches.get('k').I[3]) < 1e-9, 'dengeli dolaşımda nötr akımı yok');
});

test('IEEE tarzı düzgün yüklü radyal fider (10 bölüm, kurgusal): doğrusal yükte kesin çözüm, yaklaşık formülle karşılaştırma', () => {
  const n = 10, Zs = C(0.0128, 0.008); // her bölüm: 50 m NYY 4x... benzeri (kurgusal)
  const nodes = [{ id: 'S', Un: 400 }], branches = [], loads = [];
  for (let i = 1; i <= n; i++) {
    nodes.push({ id: `N${i}`, Un: 400 });
    branches.push({ id: `b${i}`, a: i === 1 ? 'S' : `N${i - 1}`, b: `N${i}`, Z: Zs });
    loads.push({ id: `y${i}`, node: `N${i}`, conn: '3F', P: 10, Q: 10 * Math.tan(Math.acos(0.9)), model: 'Z', Unom: 400 });
  }
  const R = solveLoadFlow({ nodes, sources: [src()], branches, loads }, { tol: 1e-12, maxIt: 200 });
  assert.ok(R.converged);
  // bağımsız düğüm çözümü (zincir Y matrisi)
  const ZY = X.div(C(160000), X.conj(C(10e3, 10e3 * Math.tan(Math.acos(0.9)))));
  const ys = X.inv(Zs), yl = X.inv(ZY);
  const Y = X.zeros(n), b = Array.from({ length: n }, () => C());
  for (let i = 0; i < n; i++) {
    Y[i][i] = X.add(X.add(ys, i < n - 1 ? ys : C()), yl);
    if (i > 0) Y[i][i - 1] = X.neg(ys);
    if (i < n - 1) Y[i][i + 1] = X.neg(ys);
  }
  b[0] = X.scale(ys, E0);
  const Vn = X.solve(Y, b);
  for (let i = 0; i < n; i++) assert.ok(nearC(R.V.get(`N${i + 1}`)[0], Vn[i], 1e-8), `N${i + 1}`);
  // yaklaşık (doğrusal) formül: uç noktada fazörsel ΔU ile %3 içinde (küçük düşüm)
  const S = summarize(R);
  const dUex = S.nodes.get(`N${n}`).dU[0];
  let ap = 0;
  for (let i = 1; i <= n; i++) {
    const br = S.branches.get(`b${i}`);
    const cos = Math.abs(br.S.re) / X.abs(br.S);
    ap += approxDrop({ I: br.mag[0], R: Zs.re, Xr: Zs.im, cos, three: true, U: 400 });
  }
  assert.ok(dUex > 1 && dUex < 10);
  assert.ok(Math.abs(ap - dUex) / dUex < 0.03, `yaklaşık ${ap} / fazör ${dUex}`);
});

test('sabit akım ve sabit güç modelleri: gerilim düşünce akım / güç davranışı', () => {
  const mk = (model) => solveLoadFlow({ nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }], sources: [src()], branches: [{ id: 'k', a: 'S', b: 'A', Z: C(0.5, 0.05) }],
    loads: [{ id: 'y', node: 'A', conn: '3F', P: 20, Q: 0, model, Unom: 400 }] }, { tol: 1e-10 });
  const P = summarize(mk('P')).loads.get('y'), I = summarize(mk('I')).loads.get('y'), Z = summarize(mk('Z')).loads.get('y');
  assert.ok(near(P.P, 20, 1e-6), 'sabit güç: P = Pn');
  assert.ok(near(Math.max(...I.mag), 20e3 / (SQ3 * 400), 1e-6), 'sabit akım: |I| = Sn/(√3·Un)');
  assert.ok(Z.P < I.P && I.P < P.P, 'Z < I < P (gerilim düşük)');
  // loadCurrents: 1F sabit akım açısı gerilime göre φ geride
  const Iv = loadCurrents({ conn: 'L1', P: 1, Q: 1, model: 'I', Unom: 230 }, [X.polarDeg(220, 10), C(), C(), C()]);
  assert.ok(near(X.argDeg(Iv[0]), 10 - 45, 1e-9));
});

test('eşzamanlılık: ks bara girişinde (panel.js gibi), devreler tam yükte', () => {
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'P', Un: 400, ks: 0.6 }, { id: 'c1', Un: 400 }, { id: 'c2', Un: 400 }], sources: [src()],
    branches: [{ id: 'f', a: 'S', b: 'P', Z: C() }, { id: 'k1', a: 'P', b: 'c1', Z: C() }, { id: 'k2', a: 'P', b: 'c2', Z: C() }],
    loads: [{ id: 'y1', node: 'c1', conn: '3F', P: 10, Q: 0, model: 'Z', Unom: 400 }, { id: 'y2', node: 'c2', conn: '3F', P: 20, Q: 0, model: 'Z', Unom: 400 }] };
  const S = summarize(solveLoadFlow(net));
  const I1 = S.branches.get('k1').mag[0], I2 = S.branches.get('k2').mag[0], If = S.branches.get('f').mag[0];
  assert.ok(near(I1, 10e3 / (SQ3 * 400), 1e-9) && near(I2, 20e3 / (SQ3 * 400), 1e-9));
  assert.ok(near(If, 0.6 * (I1 + I2), 1e-9));
  const S2 = summarize(solveLoadFlow(net, { diversity: false }));
  assert.ok(near(S2.branches.get('f').mag[0], I1 + I2, 1e-9));
});

test('yakınsamama: aşırı yük bulgu üretir', () => {
  const R = solveLoadFlow({ nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }], sources: [src()], branches: [{ id: 'k', a: 'S', b: 'A', Z: C(1, 0.1) }],
    loads: [{ id: 'y', node: 'A', conn: 'L1', P: 500, Q: 0, model: 'P', Unom: 230 }] }, { maxIt: 30 });
  assert.equal(R.converged, false);
  assert.ok(R.issues.some((i) => i.code === 'lfNotConverged'));
});

test('ayarlar: normalize, varsayılanlar ve kompanzasyon kayıtları', () => {
  const s = normalizeLfSettings({ thetaVd: '70', vdRef: 'x', model: 'Z', models: { motor: 'P', priz: 'Q' }, comp: [{ bus: 'ADP', cos2: 2 }, { bus: '' }], sources: { TR: { tap: -2.5 }, X: {} } });
  assert.equal(s.thetaVd, 70);
  assert.equal(s.vdRef, LF_DEFAULTS.vdRef);
  assert.equal(s.model, 'Z');
  assert.deepEqual(s.models, { motor: 'P' });
  assert.equal(s.comp.length, 1);
  assert.equal(s.comp[0].cos2, 1);
  assert.deepEqual(s.sources, { TR: { tap: -2.5 } });
  assert.equal(normalizeLfSettings(null).thetaVd, 55);
  assert.equal(Object.keys(IEC60228_R20.Cu).length >= 16, true);
});

// ---------------------------------------------------------------- ağ modeli üzerinde
const buildM = (patch = (n) => n, proj = buildingProject()) => ({ proj, M: buildNetModel({ project: proj, net: patch(buildingNet()) }) });

test('model: kurgusal bina normal modda yakınsar; ΔU fazör ~ panel.js Σ%e; kaynak ΔU referansı 0', () => {
  const { proj, M } = buildM();
  const L = runLoadFlow({ M, panelRes: computeProject(proj.list, proj.source) });
  assert.ok(L.converged);
  assert.equal(L.S.sources.size, 3);
  // G1 normalde açık: kaynak düğümü kendi adası, yük yok
  assert.ok(near(L.S.sources.get('SRC:G1').kVA, 0, 1e-9, 1e-9));
  const a = L.S.nodes.get('P:ADP-A');
  assert.ok(a.energized && a.dU.every((v) => v > 0 && v < 2));
  for (const l of L.S.loads.values()) {
    assert.ok(l.energized, l.id);
    assert.ok(l.dU > 0 && l.dU < 6, `${l.id} ${l.dU}`);
    assert.ok(l.dUpanel != null && l.dUapprox != null);
  }
  // dengeli 3F devrede fazörsel ΔU yaklaşık formüle yakın (aynı akım)
  const l = L.S.loads.get('C:ACIL/1');
  assert.ok(Math.abs(l.dU - l.dUapprox) < 0.05, `${l.dU} / ${l.dUapprox}`);
  assert.ok(L.S.nodes.get('TR').dU.every((v) => Math.abs(v) < 1e-9));
  // tek fazlı yükler nötr akımı üretir
  const f = L.S.branches.get('B:ADP-A/→TP-1');
  assert.ok(f.In > 1);
  assert.ok(loadFlowCsv(L).includes('Baralar') && loadFlowCsv(L).includes('Σ%e PANO'));
});

test('model: kademe +%2,5 ve Uop gerilimi yükseltir; θ büyüyünce ΔU artar', () => {
  const { M } = buildM();
  const a = runLoadFlow({ M, settings: { vdRef: 'nominal' } }).S.nodes.get('P:TP-1');
  const b = runLoadFlow({ M, settings: { vdRef: 'nominal', sources: { TR: { tap: 2.5 } } } }).S.nodes.get('P:TP-1');
  assert.ok(b.mag[0] > a.mag[0] * 1.02);
  const c = runLoadFlow({ M, settings: { thetaVd: 20 } }).S.loads.get('C:TP-1/2').dU;
  const d = runLoadFlow({ M, settings: { thetaVd: 70 } }).S.loads.get('C:TP-1/2').dU;
  assert.ok(d > c * 1.15, `${d} / ${c}`);
});

test('model: işletme modu — TR2 açık, kuplaj kapalı: ADP-B TR üzerinden beslenir', () => {
  const { M } = buildM((n) => ({ ...n, modes: [{ id: 'K', name: 'Kuplaj', kind: 'coupling', sw: { 'M:ADP-B': 'open', 'Q:K1': 'closed' } }], activeMode: 'K' }));
  const L = runLoadFlow({ M });
  assert.equal(L.mode.id, 'K');
  assert.ok(L.converged);
  assert.equal(L.S.nodes.get('P:ADP-B').root, 'TR');
  assert.ok(L.S.branches.get('K:K1').mag[0] > 1);
  assert.ok(near(L.S.sources.get('SRC:TR2').kVA, 0, 1e-9, 1e-9));
});

test('model: paralel trafolar (kuplaj kapalı, paralele izinli) — göz çözümü, yük paylaşımı', () => {
  const { M } = buildM((n) => ({ ...n, modes: [{ id: 'P', name: 'Paralel', kind: 'parallel', allowParallel: true, sw: { 'Q:K1': 'closed' } }], activeMode: 'P' }));
  const L = runLoadFlow({ M, settings: { diversity: false } });
  assert.ok(L.converged);
  assert.equal(L.R.links.length, 1);
  const s1 = L.S.sources.get('TR').kVA, s2 = L.S.sources.get('SRC:TR2').kVA;
  assert.ok(s1 > 1 && s2 > 1);
  // eşit trafolar: kuplaj iki ucunda gerilim eşit (KVL kalıntısı ~ 0)
  assert.ok(L.R.mismatch < 1e-4);
});

test('model: kompanzasyon cos φ\'yi hedefe yükseltir, kaynak akımını azaltır; aşırı yükte uyarı', () => {
  const proj = buildingProject();
  for (const p of proj.list) for (const c of p.circuits) c.cos = 0.75;
  const { M } = buildM(undefined, proj);
  const L = runLoadFlow({ M, settings: { comp: [{ bus: 'ADP-A', cos2: 0.95, steps: 5, pattern: '1:2:2', round: 0.5 }] } });
  assert.equal(L.comp.length, 1);
  const c = L.comp[0];
  assert.ok(c.cos1 < 0.8 && c.Qsw > 0 && c.Qsw <= c.Qneed + 1e-9);
  assert.ok(c.cos2got > c.cos1 && c.cos2got <= 0.97, `${c.cos2got}`);
  assert.ok(Math.max(...c.after.I) < Math.max(...c.before.I));
  assert.ok(L.base && L.base.totals.Ploss > L.totals.Ploss);
  // kondansatör sabit empedans: Q ≈ −Qsw·(U/Un)²
  const cap = L.S.loads.get('CAP:P:ADP-A');
  const U = Math.min(...cap.U);
  assert.ok(near(-cap.Q, c.Qsw * (U / 400) ** 2, 0.02));
  assert.ok(c.Sk > 1 && c.rez?.hr > 1);
  // bilinmeyen bara
  const L2 = runLoadFlow({ M, settings: { comp: [{ bus: 'YOK' }] } });
  assert.ok(L2.issues.some((i) => i.code === 'compBus'));
});

test('model: ΔU sınırı aşımı ve kaynak aşırı yükü bulgusu', () => {
  const proj = buildingProject();
  proj.list[2].circuits[0].L = 150; // TP-1/1: 150 m NYM 2,5
  const { M } = buildM(undefined, proj);
  const L = runLoadFlow({ M });
  assert.ok(L.converged);
  assert.ok(L.issues.some((i) => i.code === 'vdLimit' && i.ids.includes('C:TP-1/1')), L.issues.map((i) => i.code).join());
  const p2 = buildingProject();
  p2.source.Sr = 10; p2.source.Pk = 0.25; // TR yalnız ADP-A'yı besler (~14 kVA)
  const L2 = runLoadFlow({ M: buildM(undefined, p2).M });
  assert.ok(L2.issues.some((i) => i.code === 'sourceOverload'), L2.issues.map((i) => i.text).join(' | '));
});

test('KAYIPRAPOR bağlantısı: lossAdapter akımları networkLosses tarafından kullanılır', () => {
  const { proj, M } = buildM();
  const L = runLoadFlow({ M });
  const A = lossAdapter(L, M);
  const res = computeProject(proj.list, proj.source);
  const tp1 = proj.list.find((p) => p.name === 'TP-1');
  const row = res.get('TP-1').rows[0];
  const cur = A.currentOf('circuit', tp1, row);
  assert.equal(cur.length, 2);
  assert.ok(near(cur[0], cur[1], 1e-9), '1F: faz akımı = nötr akımı');
  const adpA = proj.list.find((p) => p.name === 'ADP-A');
  const v = res.get('ADP-A').rows.find((r) => r.virtual);
  assert.equal(A.currentOf('circuit', adpA, v).length, 4);
  assert.equal(A.currentOf('feeder', adpA).length, 4);
  assert.ok(A.transformerKVA > 0);
  const net = networkLosses(proj.list, res, {}, { source: proj.source, currentOf: A.currentOf, transformerKVA: A.transformerKVA });
  assert.equal(net.currentSrc, 'loadflow');
  assert.ok(net.totalW > 0);
  // modelde olmayan satır → null (Ib yedeği)
  assert.equal(A.currentOf('circuit', adpA, { no: '99', phase: '3F' }), null);
});

test('busSk: kaynak + yol empedansından bara kısa devre gücü', () => {
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'A', Un: 400 }], sources: [src('S', E0, C(0, 0.016))], branches: [{ id: 'k', a: 'S', b: 'A', Z: C(0, 0.016) }], loads: [] };
  const R = solveLoadFlow(net);
  assert.ok(near(busSk(R, 'A'), 160000 / 0.032 / 1e6, 1e-9));
});

test('calc.js yaklaşık formülü ile tutarlılık: approxDrop = voltageDrop (aynı R, X, I)', () => {
  const v = voltageDrop({ phase: 3, U: 400, I: 50, cosphi: 0.85, L: 100, S: 16, mat: 'Cu', x: 0.08 });
  const a = approxDrop({ I: 50, R: v.R, Xr: v.X, cos: 0.85, three: true, U: 400 });
  assert.ok(near(a, v.pct, 1e-12));
  const v1 = voltageDrop({ phase: 1, U: 230, I: 10, cosphi: 0.9, L: 30, S: 2.5, mat: 'Cu', x: 0.08 });
  assert.ok(near(approxDrop({ I: 10, R: v1.R, Xr: v1.X, cos: 0.9, three: false, U: 230 }), v1.pct, 1e-12));
});

test('panel fikstürü: tek panolu proje (examplePanel) model üzerinden çözülür', () => {
  const p = examplePanel();
  const proj = { list: [p], source: { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } };
  const M = buildNetModel({ project: proj });
  const L = runLoadFlow({ M, panelRes: computeProject(proj.list, proj.source) });
  assert.ok(L.converged);
  assert.equal(L.S.loads.size, 4);
  const motor = [...L.S.loads.values()].find((l) => l.meta.kind === 'motor');
  assert.ok(near(motor.P, 5.5 / 0.89, 0.01), 'motor: Pel = P/η');
  const fixture = panel('X', null, [['1', 1]]);
  assert.equal(fixture.circuits.length, 1);
});
