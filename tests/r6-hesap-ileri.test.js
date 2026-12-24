// r6 hesap-ileri: ileri elektrik hesaplarında geçerlilik sınırları ve bağımsız el hesabı denetimleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transformerIssue, transformerZ, projectShortCircuit, cFactor } from '../src/sc60909.js';
import { ieee80 } from '../src/earthgrid.js';
import { riskR1, protectionSelection, sampleInput } from '../src/lightning/risk.js';
import { stokesArc } from '../src/arcflash/dcarc.js';
import { compInputError, detuned, resonance } from '../src/compensation.js';
import { t4Ground, rateCable } from '../src/mvcable/iec60287.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { evaluatePair } from '../src/tcc/coord.js';
import { analyze } from '../src/harmonics.js';
import { sizeBattery } from '../src/dc/battery.js';
import { upsAutonomy } from '../src/dc/ups.js';
import { xfModel } from '../src/net/unbal.js';
import { CURVES, idmtTime, trafoCalc } from '../src/mvprot.js';
import { busbarForces, MU0 } from '../src/busbar-calc.js';
import { busbarCheck } from '../src/thermal.js';
import { applyRule } from '../src/demand.js';

const near = (a, b, tol = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1e-12, Math.abs(b)), `${m} ${a} ≉ ${b}`);

test('cmin (IEC 60909-0:2016 Tablo 1): +%10 → 0,90, +%6 → 0,95, 1 kV üstü 1,00', () => {
  assert.equal(cFactor(400).cmin, 0.9); assert.equal(cFactor(400, { tol: 6 }).cmin, 0.95); assert.equal(cFactor(34500).cmin, 1);
});

test('trafo etiketi: Pk ile uk bağdaşmıyorsa (W/kW karışıklığı) ya da uk ≥ %100 ise hesap yapılmaz', () => {
  // 1000 kVA, uk %6: uR sınırı 60 kW
  assert.equal(transformerIssue({ Sr: 1000, uk: 6, Pk: 10 }), null);
  assert.equal(transformerIssue({ Sr: 1000, uk: 6, Pk: 10000 }), 'Pk');
  assert.equal(transformerIssue({ Sr: 1000, uk: 600, Pk: 10 }), 'uk');
  assert.equal(transformerIssue({ Sr: '', uk: 6 }), null, 'eksik veri ayrı durumdur');
  assert.equal(transformerZ({ Sr: 1000, uk: 6, Pk: 60 }), null);
  assert.equal(projectShortCircuit({ Sr: 1000, uk: 6, Pk: 10000, Ur: 400 }, []), null);
});

test('IEEE 80: geçerlilik aralığı dışında "güvenli" denmez; GPR ≤ Edokunma ise ağ denklemleri gerekmez', () => {
  const ok = { rho: 100, rhoS: 2500, hs: 0.1, h: 0.5, d: 0.01, ts: 0.5, Lx: 70, Ly: 70, mode: 'D', D: 7, nR: 20, Lr: 7.5, igMode: 'direct', IG: 600, weight: 50 };
  const a = ieee80(ok);
  assert.ok(a.ok, a.errors?.join()); assert.equal(a.safe, true); assert.equal(a.undetermined, false);
  // D = 2 m ≤ 2,5 m (n = 36 > 25) → Em/Es kanıt değildir
  const b = ieee80({ ...ok, D: 2, IG: 1500 });
  assert.equal(b.rangeEm, false);
  assert.equal(b.checks.gpr, false); assert.equal(b.checks.touch, true); assert.equal(b.safe, false); assert.equal(b.undetermined, true);
  // küçük akım: GPR ≤ Edokunma → yine güvenli
  const c = ieee80({ ...ok, D: 2, IG: 50 });
  assert.equal(c.checks.gpr, true); assert.equal(c.safe, true);
  // ts aralık dışı: izin verilen gerilim kanıt değildir
  const d = ieee80({ ...ok, IG: 5, ts: 5 });
  assert.equal(d.safe, false); assert.equal(d.undetermined, true);
});

test('IEC 62305-2: patlama bölgesinde rp = 1; mevcut YKS\'den zayıf sınıf önerilmez', () => {
  const inp = sampleInput();
  inp.zones = inp.zones.map((z) => ({ ...z, rf: 'ex1', rp: 'auto' }));
  const r = riskR1(inp);
  assert.ok(r.ok); assert.ok(r.zones.every((z) => z.rp === 1)); assert.ok(r.warnings.some((w) => /rp = 1/.test(w)));
  near(r.comp.RB, riskR1({ ...inp, zones: inp.zones.map((z) => ({ ...z, rp: 'none' })) }).comp.RB);
  const s = protectionSelection({ ...inp, RT: 1e-12, measures: { lps: 'II', peb: 'II' } });
  assert.deepEqual(s.trials.map((x) => x.cls), ['II', 'I']);
  const m = protectionSelection({ ...inp, RT: 1e-12, measures: { lps: 'metal', peb: 'I' } });
  assert.deepEqual(m.trials.map((x) => x.cls), ['metal']); assert.equal(m.achieved, false);
});

test('Stokes–Oppenlander: geçiş akımının altında (It = 10 + 0,2·z) sonuç verilmez', () => {
  // 44 V, 0,5 kA, z = 25 mm: 33,35·I^0,12 = 44 − 0,088·I → I ≈ 8,7 A < It = 15 A
  const r = stokesArc({ Vsys_V: 44, Ibf_kA: 0.5, gap_mm: 25, T_s: 1, D_mm: 455 });
  assert.equal(r.ok, false); assert.equal(r.belowTransition, true); near(r.It_A, 15); assert.match(r.errors[0], /Doan/);
  assert.equal(stokesArc({ Vsys_V: 220, Ibf_kA: 10, gap_mm: 25, T_s: 0.2, D_mm: 455 }).ok, true);
});

test('kompanzasyon: girdi reddi, 60 Hz rezonans frekansı, reaktör oranı sınırı', () => {
  const g = { P: 100, c1: 0.75, c2: 0.95, n: 5, p: 0, Un: 400 };
  assert.equal(compInputError(g), null);
  for (const o of [{ P: -5 }, { c1: 0 }, { c1: 85 }, { c2: 1.2 }, { n: 0 }, { p: 100 }, { Un: -400 }]) assert.ok(compInputError({ ...g, ...o }), JSON.stringify(o));
  near(resonance(25, 250).fr, 500); near(resonance(25, 250, undefined, 60).fr, 600);
  assert.equal(detuned({ p: 0 }), null); assert.equal(detuned({ p: 100 }), null);
});

const C240 = { cores: 1, mat: 'Cu', S: 240, dc: 18.4, R20: 0.0754, ks: 1, kp: 1, ins: 'XLPE', ti: 6.9, screen: { mat: 'Cu', type: 'wire', A: 25, t: 0.8 }, t3: 2.5, jacket: 'PE', U0: 12, U: 20 };
test('IEC 60287: metal olmayan bitişik borularda T4 Kennelly (ρ/2π·[ln 2u + 2 ln u]), metal borudan büyük', () => {
  const o = { rho: 1, L: 1, De: 0.16, formation: 'trefoil' };
  const n = t4Ground({ ...o, metallic: false }), m = t4Ground(o);
  const u = 2 / 0.16;
  near(n.T4, (Math.log(2 * u) + 2 * Math.log(u)) / (2 * Math.PI), 0.03, 'T4 metal olmayan');
  near(m.T4, 1.5 / Math.PI * (Math.log(2 * u) - 0.63), 1e-12, 'T4 metal');
  assert.ok(n.T4 > m.T4);
  const inst = { install: 'duct', formation: 'trefoil', bonding: 'both', L: 1, rhoSoil: 1, theta0: 20, Di: 100, Do: 110 };
  const p = rateCable(C240, { ...inst, duct: 'PE' });
  assert.ok(p.ok, p.errors?.join()); assert.match(p.T4method, /metal olmayan/); assert.equal(p.T3k, 1);
});

test('evirici: görünür güç S = √(P² + Q²) ≤ Sr (P girilse de cos φ ayarı Sr içinde kalır)', async () => {
  const { injection, normalizeDg } = await import('../src/net/dergen.js');
  const cfg = normalizeDg({ sources: { a: {} } }).sources.a;
  const i = injection({ srcKind: 'pv', params: { Sr: 100 } }, { ...cfg, P: 100, pf: 0.9, q: 'ind' }, 'maxgen');
  assert.ok(Math.abs(Math.hypot(i.P, i.Q) - 100) < 1e-9);
  assert.ok(Math.abs(i.P - 90) < 1e-9 && i.Q < 0);
});

test('trafo yaşlanması: okunamayan yük ya da ortam değeri 0 sayılmaz, reddedilir', async () => {
  const { simulateCycle } = await import('../src/net/txaging.js');
  const params = { cooling: 'DIST', R: 6, dThetaOr: 55, dThetaHr: 23 };
  assert.ok(simulateCycle({ params, profile: Array(24).fill(1), ambient: 20 }).ok);
  assert.ok(simulateCycle({ params, profile: Array(24).fill(1) }).ok);
  for (const v of ['1.0.0', '', -0.2]) assert.equal(simulateCycle({ params, profile: [...Array(23).fill(1), v], ambient: 20 }).ok, false);
  assert.equal(simulateCycle({ params, profile: Array(24).fill(1), ambient: 'sıcak' }).ok, false);
});

test('TCC: Ik maks alt cihazın alma akımının altındaysa "tam seçici" denmez (A / kA karışıklığı)', () => {
  const up = newTccDevice('MCB-60898', { curve: 'C', In: 63 }), dn = newTccDevice('MCB-60898', { curve: 'C', In: 16 });
  const a = evaluatePair(up, dn, { Ikmax: 6 }); // 6 kA yerine 6 A
  assert.equal(a.level, 'bilinmiyor'); assert.ok(a.notes.length);
  assert.notEqual(evaluatePair(up, dn, { Ikmax: 6000 }).level, 'bilinmiyor');
});

test('harmonik: el hesabı (6 darbe, trafo empedansı) ve okunamayan / aralık dışı girdinin reddi', () => {
  const st = (o = {}, L = {}) => ({ Un: 400, f: 50, src: 'trafo', Sn: 1000, uk: 6, ...o, loads: [{ mode: 'P', P: 100, cos: 0.85, n: 1, spec: '6p', ...L }] });
  const r = analyze(st());
  // I1 = 100e3/(√3·400·0,85); X1 = 0,06·0,16 = 9,6 mΩ; V5 = (I1/5)·5·X1 = I1·X1; 6 darbede (h ≤ 50) 16 mertebenin her biri aynı Vh
  const I1 = 1e5 / (Math.sqrt(3) * 400 * 0.85), v = (I1 * 0.0096) / (400 / Math.sqrt(3));
  near(r.I1, I1); near(r.rows.find((x) => x.h === 5).V, I1 * 0.0096); near(r.THDv, 100 * v * Math.sqrt(16));
  let s = 0; for (const h of [5, 7, 11, 13, 17, 19, 23, 25, 29, 31, 35, 37, 41, 43, 47, 49]) s += 1 / (h * h);
  near(r.THDi, 100 * Math.sqrt(s));
  for (const c of [85, -1, 0, 'x']) assert.equal(analyze(st({}, { cos: c })).ok, false, `cos ${c}`);
  for (const n of [0, -2, 'x']) assert.equal(analyze(st({}, { n })).ok, false, `n ${n}`);
  for (const [k, v2] of [['RX', -1], ['SkQ', 'x'], ['Qc', -5], ['p', '7a'], ['IL', 'x'], ['f', -1], ['PECR', 'x'], ['PLLR', -1]]) assert.equal(analyze(st({ [k]: v2 })).ok, false, k);
  assert.equal(analyze(st({}, { spec: 'table', pct: { 5: -20 } })).ok, false);
  assert.equal(analyze(st({}, { spec: 'table', pct: { 7: '1a' } })).ok, false);
  // boş alan "girilmedi" demektir; ondalık virgül okunur
  assert.equal(analyze(st({ RX: '', SkQ: '', Qc: '', p: '', IL: '', PECR: '' }, { cos: '', n: '' })).ok, true);
  near(analyze(st({}, { cos: '0,85' })).I1, I1);
});

test('akü / KGK: eksik periyot atlanıp küçük akü seçilmez; sıfır çarpan ve geçersiz bitiş gerilimi reddedilir', () => {
  const p = { chem: 'PbA-VRLA', Cref_Ah: 100, table: [[1, 200], [60, 60], [600, 10]], Tt: 1, DM: 1, AF: 1 };
  const a = sizeBattery({ ...p, periods: [{ A: 30, M: 60 }] });
  near(a.C, (30 * 100) / 60); // C = I·Kt, Kt = 100/60
  assert.equal(sizeBattery({ ...p, periods: [{ A: 30, M: 60 }, { A: 200, M: 0 }] }).ok, false);
  assert.equal(sizeBattery({ ...p, periods: [{ A: 30, M: 60 }, { A: 0, M: 0 }] }).ok, true, 'boş satır yok sayılır');
  assert.equal(sizeBattery({ ...p, periods: [{ A: 30, M: 60 }], random: { A: 50, M: 0 } }).ok, false);
  assert.equal(sizeBattery({ ...p, AF: 0, periods: [{ A: 30, M: 60 }] }).ok, false);
  const u = { P_W: 10000, eta: 0.94, n: 240, C_Ah: 100, H_h: 10, k: 1.2, Vend: 1.75 };
  assert.equal(upsAutonomy(u).ok, true);
  assert.equal(upsAutonomy({ ...u, AF: 0 }).ok, false); assert.equal(upsAutonomy({ ...u, Tt: -1 }).ok, false);
  assert.equal(upsAutonomy({ ...u, Vend: 175 }).ok, false);
  const t = upsAutonomy({ ...u, table: [['a', 1], ['b', 2]] }); assert.equal(t.method, 'peukert'); assert.ok(t.t_min > 0);
});

test('dengesiz akış trafosu: R / X el hesabı; Pk W olarak girilirse model kurulmaz', () => {
  const x = { conn: 'Dyn11', Sn: 1000, Uh: 34500, Ul: 400, uk: 6, Pk: 10 };
  const m = xfModel(x), Zb = 0.16;
  near(m.Zt.re, 0.01 * Zb); near(m.Zt.im, Math.sqrt(0.06 ** 2 - 0.01 ** 2) * Zb); near(m.n, 34500 / (400 / Math.sqrt(3)));
  assert.throws(() => xfModel({ ...x, Pk: 10000 }));
});

test('bağımsız el hesapları: ters zamanlı röle, trafo dayanım akımı, bara kuvveti ve akımı, talep kademeleri', () => {
  // IEC 60255-151 bağıntıları (TMS = 1, M = 10): SI 2,97 s · VI 1,50 s · EI 0,808 s
  for (const [k, v] of [['IEC-SI', 0.14 / (10 ** 0.02 - 1)], ['IEC-VI', 13.5 / 9], ['IEC-EI', 80 / 99]]) near(idmtTime(CURVES[k], 10), v, 1e-9, k);
  // 1600 kVA, 34,5 / 0,4 kV, uk %6, sonsuz şebeke: Ik = In/uk
  const t = trafoCalc({ Sr: 1600, U1: 34.5, U2: 0.4, uk: 6 });
  near(t.Ith2, (1600 / (Math.sqrt(3) * 0.4)) / 0.06);
  // geniş aralıkta am → a: F = μ0/2π·(√3/2)·ip²·l/a
  const b = busbarForces({ phases: 3, ip: 50, a: 1, l: 1, b: 60, d: 10, n: 1, mat: 'Cu' });
  near(b.Fm, (MU0 / (2 * Math.PI)) * (Math.sqrt(3) / 2) * 2.5e9, 3e-3);
  near(busbarCheck({ size: '40x10', n: 1, I: 715, Ta: 35, thetaMax: 65 }).Iallow, 715); // DIN 43671 anma noktası
  // 8 × 5 kW: ilk 10 kW × 1, sonraki 20 kW × 0,5, kalan × 0,2 → 22 kW
  near(applyRule({ method: 'byLoad', basis: 'kW', steps: [{ upTo: 10, factor: 1 }, { upTo: 30, factor: 0.5 }, { upTo: null, factor: 0.2 }] }, Array.from({ length: 8 }, () => ({ P: 5, cos: 1 }))).Pd, 22);
});
