// Dalga 3B "busbar" inceleme düzeltmeleri (d3b/busbar-fix) — regresyon testleri.
//   1) Klasik proje zinciri (sc60909.projectShortCircuit, panel.js computeProject) bara kanalı beslemesini tanır (ağ modeliyle aynı Ik3)
//   2) Sürekli kirişte γ: düzgün yükün uyardığı simetrik mod (frekans denklemlerinin bağımsız sayısal kökleriyle)
//   3) Plastik esasta β = 0,73 (ankastre–basit, sürekli kiriş)
//   4) Bağımsız doğrulama: orta iletken kuvvetinin zaman alanında doğrudan (Biot–Savart, DC bileşenli akımlar) en büyüğü ↔ Fm3 bağıntısı
//   5) SDOF dinamik yanıt başarımı (önbellek + yarı statik bölgede kısaltılmış benzetim) ve sonucun değişmemesi
//   6) Yatık bara kaydında alt iletken açıklığı = bara kalınlığı
// Örnek proje ve bara kanalı tipleri KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTS, MU0, busbarForces, dynamicResponse, barFromThermal, panelBusbarInput } from '../src/busbar-calc.js';
import { projectShortCircuit, feederBuswayZ } from '../src/sc60909.js';
import { SAMPLE_TYPES, buswayRefFromType, projectBusways, buswayZ, normBuswayRef } from '../src/net/busway.js';
import { newPanel, computeProject } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { budget } from './_env.js';

const near = (a, b, rel = 0.02, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg} ${a} ≠ ${b} (±${rel * 100}%)`);

function buswayProject({ feederS = undefined } = {}) {
  const adp = Object.assign(newPanel(), { name: 'ADP', feeder: { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu' }, circuits: [] });
  const kat = Object.assign(newPanel(), { name: 'KAT1', parent: 'ADP' });
  kat.feeder = { ...kat.feeder, L: 50, mat: 'Cu', busway: buswayRefFromType(SAMPLE_TYPES[2]) };
  if (feederS === null) delete kat.feeder.S; else if (feederS !== undefined) kat.feeder.S = feederS;
  kat.circuits = [{ no: 1, desc: 'Kanal', phase: '3F', P: 20, cos: 0.9, L: 30, curve: 'C', In: 63, busway: buswayRefFromType(SAMPLE_TYPES[0]) }];
  return { list: [adp, kat], source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400 } };
}

test('düzeltme 1: proje zinciri bara kanalı beslemesini kullanır — ağ modeliyle aynı Ik3, eski kablo verisinden bağımsız', () => {
  const P = buswayProject({ feederS: null });
  const res = computeProject(P.list, P.source);
  const net = scAnalyze(buildNetModel({ project: P })).buses.find((b) => b.id === 'P:KAT1').Ik3max / 1000;
  near(res.get('KAT1').Ik3, net, 0.01, 'computeProject ↔ ağ kısa devresi');
  assert.ok(res.get('KAT1').Ik3 > 5, `Ik3 = ${res.get('KAT1').Ik3} kA (eskiden S = 1 mm² kabulüyle 0,27 kA)`);
  // kesit alanında kablodan kalan değer (16 / 240 mm²) sonucu değiştirmez
  for (const S of [16, 240]) {
    const P2 = buswayProject({ feederS: S });
    near(computeProject(P2.list, P2.source).get('KAT1').Ik3, res.get('KAT1').Ik3, 1e-9, `S = ${S}`);
  }
  // zincir empedansı = üst pano + bara kanalı (20 °C)
  const ch = projectShortCircuit(P.source, P.list);
  const zb = buswayZ(normBuswayRef(P.list[1].feeder.busway, 50), { theta: 20 });
  near(ch.get('KAT1').Z.R, ch.get('ADP').Z.R + zb.R, 1e-9, 'R'); near(ch.get('KAT1').Z.X, ch.get('ADP').Z.X + zb.X, 1e-9, 'X');
  // BARAKUVVET ip (pano alanlarından) artık gerçekçi Ik3'ten
  const inp = panelBusbarInput(P.list[1], res.get('KAT1'), { ipFrom: 'cabinet' });
  assert.ok(inp.input.ip > 1.5 * 5, `ip = ${inp.input.ip} kA`);
  // KAT1 içindeki bara kanalı devresinin kanal başı Ik
  const row = projectBusways(P, res).find((r) => r.where === 'circuit');
  near(row.check.sc.IkStart, res.get('KAT1').Ik3, 0.01, 'IkStart');
  // faz-PE döngüsü (Ze) de bara kanalından: üst pano Ze + |c·(R′+R′pe)·L + j·2·X′·L|
  const lp = feederBuswayZ(P.list[1].feeder, { loop: true });
  near(res.get('KAT1').Ze, res.get('ADP').Ze + Math.hypot(lp.R, lp.X), 1e-9, 'Ze');
  // bara kanalı yoksa eski davranış
  assert.equal(feederBuswayZ({ L: 10, S: 16 }), null);
  assert.equal(feederBuswayZ({ L: 10, busway: { type: 'x' } }), null);
});

/** Bisection ile kök (bağımsız sayısal çözüm) */
function root(fn, lo, hi) {
  let a = lo, b = hi, fa = fn(a);
  for (let i = 0; i < 200; i++) { const m = (a + b) / 2, fm = fn(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } }
  return (a + b) / 2;
}

test('düzeltme 2: sürekli kirişte γ simetrik moddan (frekans denklemleri) — c2 ≈ 2,45, c3 ≈ 3,56', () => {
  // 2 açıklık, simetrik mod: orta mesnette eğim 0 → ankastre–basit frekans denklemi tan λ = tanh λ
  const lFS = root((x) => Math.tan(x) - Math.tanh(x), 3.5, 4.5);
  // ≥ 3 açıklık, iç açıklıklar aynı fazda: mesnetlerde eğim 0 → ankastre–ankastre cos λ·cosh λ = 1
  const lFF = root((x) => Math.cos(x) * Math.cosh(x) - 1, 4.2, 5.2);
  near(SUPPORTS.c2.gamma, (lFS * lFS) / (2 * Math.PI), 1e-5, 'c2');
  near(SUPPORTS.c3.gamma, (lFF * lFF) / (2 * Math.PI), 1e-5, 'c3');
  near(SUPPORTS.c2.gamma, 2.45, 0.005); near(SUPPORTS.c3.gamma, 3.56, 0.005);
  // inceleme örneği: c3, dinamik yöntem — fc ve mesnet kuvveti elle γ = 3,56 ile aynı
  const base = { ip: 60, a: 0.2, l: 0.694, b: 60, d: 10, n: 1, method: 'dynamic', kappa: 1.8, Tk: 0.1 };
  const r = busbarForces({ ...base, support: 'c3' }), rm = busbarForces({ ...base, support: 'c3', gamma: 3.56 });
  near(r.fc, rm.fc, 0.002, 'fc'); near(r.FdB, rm.FdB, 0.01, 'Fd,B');
  assert.ok(r.fc > 70, `fc = ${r.fc}`);
  near(busbarForces({ ...base, support: 'c2' }).fc, busbarForces({ ...base, support: 'c2', gamma: 2.45 }).fc, 0.002, 'c2 fc');
});

test('düzeltme 3: plastik esasta β = 0,73 (ankastre–basit ve sürekli kiriş)', () => {
  for (const k of ['fs', 'c2', 'c3']) near(SUPPORTS[k].betaPl, 0.73, 1e-12, k);
  near(SUPPORTS.ss.betaPl, 1, 1e-12); near(SUPPORTS.ff.betaPl, 0.5, 1e-12);
  const p = { ip: 40, a: 0.2, l: 1, b: 60, d: 10, support: 'fs', basis: 'plastic' };
  const r = busbarForces(p), rm = busbarForces({ ...p, beta: 0.73 });
  near(r.beta, 0.73, 1e-12); near(r.sigmaM, rm.sigmaM, 1e-12);
});

test('düzeltme 4: bağımsız doğrulama — DC bileşenli akımlarla orta iletken kuvvetinin doğrudan en büyüğü ↔ Fm3', () => {
  // ince iletkenler, geniş aralık (am = a): f(t) = (μ0/2π)·i2·(i1 − i3)/a  [N/m] (Biot–Savart, paralel sonsuz iletkenler)
  const Ik = 30e3, a = 2, l = 1, f = 50, w = 2 * Math.PI * f, rx = 0.07;
  const kappa = 1.02 + 0.98 * Math.exp(-3 * rx), tau = 1 / (w * rx);
  const cur = (t, phi, k) => Math.SQRT2 * Ik * (Math.sin(w * t + phi - (k * 2 * Math.PI) / 3) - Math.exp(-t / tau) * Math.sin(phi - (k * 2 * Math.PI) / 3));
  let Fmax = 0;
  for (let ip = 0; ip < 180; ip++) {
    const phi = (ip * Math.PI) / 180;
    for (let t = 0; t <= 0.04; t += 2e-5) { const F = Math.abs((MU0 / (2 * Math.PI)) * cur(t, phi, 1) * (cur(t, phi, 0) - cur(t, phi, 2)) / a) * l; if (F > Fmax) Fmax = F; }
  }
  // program: ip = κ·√2·Ik, ince ve uzak iletken (b, d çok küçük) → am ≈ a
  const ipk = (kappa * Math.SQRT2 * Ik) / 1000;
  const r = busbarForces({ phases: 3, ip: ipk, a, l, b: 1, d: 1, n: 1 });
  assert.equal(r.ok, true, r.errors?.join());
  near(r.am, a, 1e-4, 'am → a');
  // IEC 60865-1 eş. 1 en büyük kuvvetin yaklaşık (güvenli taraf) ifadesidir: doğrudan değerin ±%3 içinde
  near(r.Fm, Fmax, 0.03, 'Fm3 ↔ doğrudan en büyük kuvvet');
});

test('düzeltme 5: SDOF dinamik yanıt — önbellek ve kısaltılmış benzetim sonucu değiştirmez, hızlıdır', () => {
  const o = { fc: 1950, kappa: 1.8, Tk: 1 };
  const full = dynamicResponse({ ...o, full: true });
  let t0 = Date.now();
  const fast = dynamicResponse({ ...o, nPhi: 36 });
  const tFast = Date.now() - t0;
  near(fast.VF, full.VF, 0.002, 'VF');
  assert.ok(fast.Tsim < 1, `Tsim = ${fast.Tsim}`);
  t0 = Date.now();
  const again = dynamicResponse({ ...o, nPhi: 36 });
  assert.ok(Date.now() - t0 < budget(20), 'önbellekten');
  assert.equal(again.VF, fast.VF);
  again.VF = -1; // dönen nesne önbelleği bozmamalı
  assert.equal(dynamicResponse({ ...o, nPhi: 36 }).VF, fast.VF);
  assert.ok(tFast < full.Tsim * 1000 + budget(2000), `süre ${tFast} ms`); // gevşek sınır (CI)
  // rezonans bölgesine yakın (fc/f < 10): süre kısaltılmaz
  assert.equal(dynamicResponse({ fc: 120, kappa: 1.8, Tk: 0.3 }).Tsim, 0.3);
  // inceleme örneği (alt iletkenli, Tk = 1 s) ikinci kez anında
  const p = { ip: 40, a: 0.15, l: 0.12, b: 60, d: 10, n: 2, ls: 0.05, method: 'dynamic', kappa: 1.8, Tk: 1 };
  const r1 = busbarForces(p);
  t0 = Date.now();
  const r2 = busbarForces(p);
  assert.ok(Date.now() - t0 < budget(50));
  assert.equal(r2.FdA, r1.FdA);
});

test('düzeltme 6: yatık bara kaydında alt iletken açıklığı = kalınlık', () => {
  const g = barFromThermal({ size: '60x10', n: 2, flat: true });
  assert.deepEqual([g.b, g.d, g.subAxis, g.gap], [10, 60, 'y', 10]);
  assert.equal(barFromThermal({ size: '60x10', n: 2 }).gap, 10);
  const pn = { name: 'ADP', iec61439: { Icw: 50, tcw: 1 } };
  const { input } = panelBusbarInput(pn, { Ik3: 30, rows: [] }, { a: 0.25, l: 0.6 }, { bus: { size: '60x10', n: 2, flat: true } });
  assert.equal(input.gap, 10);
  const r = busbarForces(input), rOld = busbarForces({ ...input, gap: 60 });
  assert.ok(r.Fs > rOld.Fs, 'kalınlık kadar aralık daha büyük alt iletken kuvveti verir');
  // kullanıcı açıklığı önceliklidir
  assert.equal(panelBusbarInput(pn, { Ik3: 30, rows: [] }, { gap: 25 }, { bus: { size: '60x10', n: 2, flat: true } }).input.gap, 25);
});
