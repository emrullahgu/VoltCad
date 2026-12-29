// Dinamik motor hızlanması (src/net/motordyn.js) — kapalı biçim / sayısal integral doğrulamaları, yol vericiler, ağ modelinde etüt.
// Tüm veriler KURGUSALDIR (gerçek motor / yük / üretici verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import { motorData, runMotorStart } from '../src/net/motorstart.js';
import {
  buildMotorModel, loadTorqueFn, simulateStart, theveninProvider, accelIntegral, klossAccelTime, fitDoubleCage, cageState, cageZ,
  normalizeMdSettings, normalizeMotorDyn, runDynamicStart, motorDynCsv, decimate, polesFromSpeed, syncSpeed, interp, corrAt, lineState,
  MD_DEFAULTS,
} from '../src/net/motordyn.js';
import { buildNetModel } from '../src/net/model.js';
import { newPanel } from '../src/panel.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const UPH = 400 / SQ3;
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
const md30 = (extra = {}) => motorData({ P: 30, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.35, tlr: 2.2, ...extra }, { Unom: 400, conn: '3F' });

test('yardımcılar: kutup sayısı, senkron hız, ara değer, ayar normalize', () => {
  assert.equal(polesFromSpeed(1470), 4);
  assert.equal(polesFromSpeed(2950), 2);
  assert.equal(polesFromSpeed(980), 6);
  assert.equal(polesFromSpeed(1750, 60), 4);
  assert.ok(Math.abs(syncSpeed(50, 4) - 50 * Math.PI) < 1e-12);
  assert.equal(interp([0, 1, 2], [0, 10, 0], 0.5), 5);
  assert.equal(interp([0, 1], [3, 4], -1), 3);
  const st = normalizeMdSettings({ dt: 5, endFrac: 1.2, f: 60, load: { type: 'xyz' }, motors: { 'A/1': { J: 2, poles: 5, load: { type: 'const', t0: 0.5 } }, 'A/2': {} }, keys: ['A/1', 'A/1', ''] });
  assert.equal(st.dt, MD_DEFAULTS.dt);
  assert.equal(st.endFrac, MD_DEFAULTS.endFrac);
  assert.equal(st.f, 60);
  assert.equal(st.load.type, 'quad');
  assert.deepEqual(st.keys, ['A/1']);
  assert.deepEqual(st.motors['A/1'], { J: 2, load: { type: 'const', t0: 0.5 } });
  assert.equal(st.motors['A/2'], undefined, 'boş motor verisi saklanmaz');
  assert.deepEqual(normalizeMotorDyn({ ckt: { Ro: 0.1, Xo: 0.5, R1: -1 }, curve: [{ n: 0, T: 2 }] }), { ckt: { Ro: 0.1, Xo: 0.5 } });
});

test('sert şebeke, tek kafes (R1 = 0, Xm yok), TL = 0: hızlanma süresi Kloss kapalı biçimiyle ±%1', () => {
  // Tm = 3·U²/ωs · (R/s)/((R/s)² + X²) = 2·Tk/(s/sk + sk/s), Tk = 3U²/(2·ωs·X), sk = R/X
  const Ro = 0.12, Xo = 0.6, J = 1.5;
  const md = md30();
  const mdl = buildMotorModel(md, { ckt: { Ro, Xo }, J, poles: 4, sN: 0.02 }, normalizeMdSettings({}));
  assert.equal(mdl.kind, 'ckt');
  const ws = mdl.ws, Tk = (3 * UPH * UPH) / (2 * ws * Xo), sk = Ro / Xo;
  // devre momenti Kloss biçimine eşit
  for (const s of [1, 0.5, 0.2, 0.05]) assert.ok(rel(mdl.state(s, UPH).T, (2 * Tk) / (s / sk + sk / s)) < 1e-12);
  const TL = loadTorqueFn({ type: 'const', t0: 0, tn: 0 }, mdl);
  for (const endFrac of [0.9, 0.95]) {
    const sim = simulateStart({ mdl, TL, provider: theveninProvider({ E: UPH }), opts: { dt: 0.002, endFrac } });
    assert.equal(sim.status, 'ok');
    const tA = klossAccelTime({ J, ws, Tk, sk, sEnd: 1 - endFrac });
    assert.ok(rel(sim.tAcc, tA) < 0.01, `${sim.tAcc} ~ ${tA}`);
    assert.ok(rel(sim.tAcc, tA) < 1e-3, 'RK4 + doğrusal geçiş ara değeri: fiilen ‰ düzeyinde');
    // sert şebekede uç gerilimi sabit
    assert.ok(sim.samples.U.every((u) => Math.abs(u - 100) < 1e-9));
  }
});

test('sert şebeke, uydurulmuş çift kafes + karesel yük: süre ∫J/(Tm − TL)dω ile ±%1', () => {
  const md = md30();
  const mdl = buildMotorModel(md, { J: 2, nN: 1470, tk: 2.8 }, normalizeMdSettings({}));
  assert.equal(mdl.kind, 'dcage');
  const TL = loadTorqueFn({ type: 'quad', t0: 0.1, tn: 0.9 }, mdl);
  const sim = simulateStart({ mdl, TL, provider: theveninProvider({ E: UPH }), opts: { dt: 0.005 } });
  assert.equal(sim.status, 'ok');
  const tI = accelIntegral({ J: 2, Tm: (w) => mdl.state(1 - w / mdl.ws, UPH).T, TL, wEnd: sim.wEnd });
  assert.ok(rel(sim.tAcc, tI) < 0.01, `${sim.tAcc} ~ ${tI}`);
  // kararlı nokta: Tm = TL, kayma ≈ sN mertebesinde
  assert.ok(Math.abs(sim.last.T - sim.last.TL) < 1e-3 * mdl.Tn);
  assert.ok(sim.last.s > 0 && sim.last.s < 0.05);
  // ilk an: Tm = tLR·Tn (etiket noktasına düzeltilmiş)
  assert.ok(rel(sim.first.T, 2.2 * mdl.Tn) < 1e-9);
  assert.ok(rel(sim.first.I, md.ILR) < 1e-9, 'ilk akım = kilitli rotor akımı');
});

test('çift kafes uydurma: Z(1) = Z_LR tam; moment düzeltmesi etiket noktalarında', () => {
  const md = md30();
  const f = fitDoubleCage({ Un: 400, Sin: md.Sin, cosN: 0.85, eta: 0.92, sN: 0.02, kst: 7, cosst: 0.35, tlr: 2.2, tk: 2.8 });
  assert.ok(f.ok, `uyum hatası ${f.err}`);
  const Z1 = cageZ(f.par, 1).Z;
  assert.ok(rel(X.abs(Z1), md.ZLR) < 1e-9);
  assert.ok(Math.abs(Z1.re / X.abs(Z1) - 0.35) < 1e-9);
  for (const k of ['R1', 'X1', 'Xm', 'Ro', 'Xo', 'Ri', 'Xi']) assert.ok(f.par[k] >= 0, k);
  // anma momenti ve reaktif güç yakın (devre), düzeltme çarpanı noktaları
  assert.ok(Math.abs(f.res.TN - 1) < 0.05);
  const mdl = buildMotorModel(md, { nN: 1470, tk: 2.8 }, normalizeMdSettings({}));
  assert.ok(rel(mdl.state(mdl.sN, UPH).T, mdl.Tn) < 1e-9);
  assert.ok(rel(mdl.state(1, UPH).T, 2.2 * mdl.Tn) < 1e-9);
  assert.ok(rel(mdl.state(mdl.fit.res.sk, UPH).T, 2.8 * mdl.Tn) < 1e-9);
  assert.equal(corrAt(null, 0.5), 1);
  // T ∝ U²
  assert.ok(rel(mdl.state(0.3, 0.8 * UPH).T, 0.64 * mdl.state(0.3, UPH).T) < 1e-12);
  // devre durumu: akım = U/|Z|
  const cs = cageState(f.par, 0.5, UPH, mdl.ws);
  assert.ok(rel(cs.I, UPH / X.abs(cageZ(f.par, 0.5).Z)) < 1e-12);
});

test('üretici eğrisi modeli: s = 1 empedansı kst ve cos φst ile; moment (U/Un)²', () => {
  const md = md30();
  const curve = [{ n: 0, T: 2.2, I: 7, cos: 0.35 }, { n: 0.5, T: 2.0, I: 6.3, cos: 0.4 }, { n: 0.85, T: 2.8, I: 4.5, cos: 0.6 }, { n: 0.98, T: 1, I: 1, cos: 0.85 }, { n: 1, T: 0, I: 0.35, cos: 0.1 }];
  const mdl = buildMotorModel(md, { curve, J: 2, nN: 1470 }, normalizeMdSettings({}));
  assert.equal(mdl.kind, 'curve');
  const s1 = mdl.state(1, UPH);
  assert.ok(rel(X.abs(s1.Z), md.ZLR) < 1e-9);
  assert.ok(rel(s1.T, 2.2 * mdl.Tn) < 1e-12);
  assert.ok(rel(mdl.state(1, 0.9 * UPH).T, 0.81 * 2.2 * mdl.Tn) < 1e-12);
  const TL = loadTorqueFn({ type: 'quad', t0: 0.1, tn: 0.9 }, mdl);
  const sim = simulateStart({ mdl, TL, provider: theveninProvider({ E: UPH }) });
  assert.equal(sim.status, 'ok');
  const tI = accelIntegral({ J: 2, Tm: (w) => mdl.state(1 - w / mdl.ws, UPH).T, TL, wEnd: sim.wEnd });
  assert.ok(rel(sim.tAcc, tI) < 0.01, `${sim.tAcc} ~ ${tI}`);
});

test('Thevenin kaynağı: uç gerilimi E·|Z|/|Z + Zth|; yol vericiler (YD, AT, SS, VFD)', () => {
  const md = md30();
  const mdl = buildMotorModel(md, { J: 2, nN: 1470, tk: 2.8 }, normalizeMdSettings({}));
  const TL = loadTorqueFn({ type: 'quad', t0: 0.1, tn: 0.8 }, mdl);
  const Zth = C(0.01, 0.03);
  const prov = theveninProvider({ E: UPH, Zth });
  const dol = simulateStart({ mdl, TL, provider: prov });
  const Z1 = mdl.state(1, 1).Z;
  const Uexp = (UPH * X.abs(Z1)) / X.abs(X.add(Z1, Zth));
  assert.ok(rel(dol.first.U, (100 * Uexp) / UPH) < 1e-9);
  const yd = simulateStart({ mdl, TL, method: 'YD', provider: prov });
  const at = simulateStart({ mdl, TL, method: 'AT', opts: { a: 0.65 }, provider: prov });
  const ss = simulateStart({ mdl, TL, method: 'SS', opts: { Ilim: 3 * md.In }, provider: prov });
  const vfd = simulateStart({ mdl, TL, method: 'VFD', provider: prov });
  for (const s of [dol, yd, at, ss, vfd]) assert.equal(s.status, 'ok');
  // yıldız: hat akımı ≈ 1/3 (zayıf şebekede biraz farklı), moment ≈ 1/3
  assert.ok(Math.abs(yd.first.I / dol.first.I - 1 / 3) < 0.02);
  assert.ok(yd.first.T < dol.first.T / 2.5);
  assert.ok(yd.events.some((e) => e.kind === 'switch'));
  assert.ok(Math.abs(at.first.I / dol.first.I - 0.65 ** 2) < 0.03);
  // yumuşak yol verici: hat akımı sınırı aşmaz (köprülemeye kadar)
  const iBy = ss.events.find((e) => e.kind === 'bypass');
  for (let i = 0; i < ss.samples.t.length; i++) if (!iBy || ss.samples.t[i] < iBy.t - 1e-9) assert.ok(ss.samples.I[i] <= 3 * md.In * (1 + 1e-6));
  assert.ok(ss.tAcc > dol.tAcc);
  // çevirici: akım anma mertebesinde, gerilim neredeyse sabit
  assert.ok(vfd.peak.I < 2 * md.In);
  assert.ok(vfd.Umin > dol.Umin);
  // lineState: DOL yükü sabit empedans
  const ls = lineState(mdl, { method: 'DOL', phase: 'run' }, 0, 0, { E: UPH, Zth: C(), Ut: UPH });
  assert.equal(ls.spec.type, 'Z');
});

test('durma ve dönmeme: yük momenti büyük', () => {
  const md = md30();
  const mdl = buildMotorModel(md, { J: 2, nN: 1470, tk: 2.8 }, normalizeMdSettings({}));
  const prov = theveninProvider({ E: UPH });
  const no = simulateStart({ mdl, TL: loadTorqueFn({ type: 'const', t0: 2.5, tn: 2.5 }, mdl), provider: prov });
  assert.equal(no.status, 'noStart');
  assert.equal(no.tAcc, null);
  // sabit 1,9·Tn: kalkış momenti (2,2) yeter ama çukur / devrilme sonrası değil → durur ya da çok uzar
  const st = simulateStart({ mdl, TL: loadTorqueFn({ type: 'lin', t0: 1.0, tn: 2.9 }, mdl), provider: prov });
  assert.equal(st.status, 'stall');
  assert.ok(st.last.n > 0);
});

// ---------------------------------------------------------------- ağ modeli
function motorProject({ L = 120, gen = false } = {}) {
  const p = newPanel(); p.feeder.L = 30; // yeni panoda besleme boyu boştur
  p.name = 'ADP';
  p.circuits = [
    { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.3, tlr: 2.0, L, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50 },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 11, eta: 0.9, cos: 0.85, kst: 6.5, cosst: 0.35, L: 60, cable: 'NYY 4x4', S: 4, curve: 'D', In: 25, start: 'YD' },
    { no: '3', desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 2, cos: 0.95, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ];
  const project = { list: [p], source: { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } };
  const net = gen ? { version: 1, sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', params: { Sr: 100, Ur: 400 }, sw: { id: 'M:ADP', normal: 'closed' } }] } : null;
  return { project, M: buildNetModel({ project, net }) };
}

test('ağ modeli: kalkış başında çökme statik kalkışla (2e-5) aynı — motor ucu ve baralar, DOL ve YD', () => {
  const { M } = motorProject();
  const S = runMotorStart({ M });
  // tam17b: fan yıldızda 0,85·ns'ye ulaşamaz; geçişi girilen zaman rölesi (3 s) yapar
  const D = runDynamicStart({ M, settings: { motors: { 'ADP/1': { J: 1.2, nN: 1475, tk: 2.6 }, 'ADP/2': { ydTime: 3 } } } });
  assert.equal(D.results.length, 2);
  for (const r of D.results) {
    const c = S.cases.find((x) => x.key === r.key);
    assert.ok(Math.abs(r.dip0 - c.motorsAt[0].dip) < 1e-9, `${r.key}: ${r.dip0} = ${c.motorsAt[0].dip}`);
    assert.ok(Math.abs(r.term0 - c.motorsAt[0].Ust) < 1e-9);
    for (const b of r.buses) {
      const cb = c.buses.find((x) => x.id === b.id);
      assert.ok(Math.abs(b.dip0 - cb.dip) < 1e-9, `${b.name}: ${b.dip0} = ${cb.dip}`);
      assert.ok(b.Sk > 0);
    }
    assert.ok(r.sim.solves.length > 5, 'ağ birden çok kez çözüldü');
  }
  const pump = D.results.find((r) => r.key === 'ADP/1');
  assert.equal(pump.sim.status, 'ok');
  assert.ok(pump.sim.tAcc > 0.2 && pump.sim.tAcc < 5);
  // hızlandıkça gerilim toparlanır
  assert.ok(pump.buses[0].end > pump.buses[0].U[0]);
  // fan YD: geçiş olayı ve geçişte ikinci çökme
  const fan = D.results.find((r) => r.key === 'ADP/2');
  assert.ok(fan.sim.events.some((e) => e.kind === 'switch'));
  assert.ok(D.issues.some((i) => i.code === 'mdAssumed' && /Fan/.test(i.text)));
  const csv = motorDynCsv(D);
  assert.match(csv, /Zaman serisi: ADP\/1/);
  assert.ok(csv.startsWith('﻿'));
});

test('ağ modeli: her adımda çözüm (netTol = 0) ile eşikli çözüm aynı sonuca yakın; Y-bus çözücüsü', () => {
  const { M } = motorProject();
  const base = { motors: { 'ADP/1': { J: 1.2, nN: 1475, tk: 2.6 } }, keys: ['ADP/1'] };
  const a = runDynamicStart({ M, settings: { ...base, netTol: 0 } }).results[0];
  const b = runDynamicStart({ M, settings: base }).results[0];
  assert.ok(a.sim.solves.length >= a.sim.samples.t.length - 1);
  assert.ok(b.sim.solves.length < a.sim.solves.length);
  assert.ok(rel(a.sim.tAcc, b.sim.tAcc) < 0.005, `${a.sim.tAcc} ~ ${b.sim.tAcc}`);
  const y = runDynamicStart({ M, lfSettings: { solver: 'ybus' }, settings: base }).results[0];
  assert.ok(rel(y.sim.tAcc, b.sim.tAcc) < 1e-4, `${y.sim.tAcc} ~ ${b.sim.tAcc}`);
});

test('ağ modeli: jeneratör beslemeli — x′d arkasında sabit E′, çökme statikle aynı; bulgular', () => {
  const { M } = motorProject({ L: 0, gen: true });
  const ms = { sources: { G1: { xdp: 30 } } };
  const S = runMotorStart({ M, settings: ms });
  const D = runDynamicStart({ M, msSettings: ms, settings: { keys: ['ADP/1', 'YOK/1'], motors: { 'ADP/1': { J: 1, tlrMax: 0.05 } } } });
  const r = D.results[0];
  const c = S.cases.find((x) => x.key === 'ADP/1');
  assert.ok(Math.abs(r.dip0 - c.motorsAt[0].dip) < 1e-9);
  assert.ok(D.gen.length === 1);
  assert.ok(D.issues.some((i) => i.code === 'mdUnknown'));
  assert.ok(D.issues.some((i) => i.code === 'mdThermal'));
});

test('seyreltme: uçlar ve tepe akım korunur', () => {
  const n = 1000;
  const s = { t: [], I: [], U: [] };
  for (let i = 0; i < n; i++) { s.t.push(i); s.I.push(i === 377 ? 99 : 1); s.U.push(i === 611 ? 50 : 100); }
  const d = decimate(s, 50);
  assert.ok(d.t.length <= 54);
  assert.equal(d.t[0], 0);
  assert.equal(d.t[d.t.length - 1], n - 1);
  assert.ok(d.I.includes(99) && d.U.includes(50));
  assert.equal(decimate({ t: [1], I: [1], U: [1] }, 10).t.length, 1);
});
