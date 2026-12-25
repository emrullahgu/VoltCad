// Boyutlandırma motoru (2c-8) — el hesaplarıyla doğrulama. src/net/dimension.js, src/net/protection.js
import { test } from 'node:test';
import assert from 'node:assert';
import { examplePanel, computePanel, computeProject, sizeCircuits, setSizingEngine } from '../src/panel.js';
import {
  dimensionProject, applyDimension, sizePanelCircuits, peTable, peAdiabatic, iaFor, deviceOf, modelOf, letThrough, conventionalI2,
  normalizeDimSettings, serializeDimSettings, cableLabel, candidateList, dimensionCsv, dimensionPack, scopePanels, kValues,
} from '../src/net/dimension.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { voltageDrop } from '../src/calc.js';
import { evaluate } from '../src/rules.js';

/** Kablo döngü empedansı |R + jX|: R = 1,2·L/(56·n)·(1/S + 1/SPE), X = 2·0,08·L/(1000·n) (faz + PE) */
const zc = (L, S, Spe = S, n = 1) => Math.hypot((1.2 * L) / (56 * n) * (1 / S + 1 / Spe), (2 * 0.08 * L) / 1000 / n);
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`);
/** Tek devreli kök pano */
function panel(c, o = {}) {
  const pn = examplePanel();
  Object.assign(pn, { name: 'ADP', ks: 1, method: 'C', ambient: 30, group: 1, supply: 'trafo', Ze: 0.2, Ik3: '', feeder: { cable: 'NYY 5x16', L: 0, S: 16, mat: 'Cu' }, ...o });
  pn.circuits = [{ no: '1', desc: 'Yük', kind: 'diger', phase: '3F', P: 10, cos: 0.9, L: 10, cable: 'NYY 5x1,5', S: 1.5, curve: 'C', In: 0, rcd: false, ...c }];
  return pn;
}
const run = (list, settings = {}, extra = {}) => dimensionProject({ list, source: null }, { settings, ...extra });
const row0 = (R) => R.rows.find((r) => !r.virtual);

test('boyutlandırma: PE Tablo 54.2 ve adyabatik kesit', () => {
  assert.deepStrictEqual([1.5, 10, 16, 25, 35, 50, 95, 120, 240].map(peTable), [1.5, 10, 16, 16, 16, 25, 50, 70, 120]);
  near(peAdiabatic(115 * 115 * 2.5 * 2.5, 115), 2.5); // S = √(I²t)/k
  const k = kValues({ mat: 'Cu', ins: 'PVC' });
  assert.equal(k.k, 115); assert.equal(k.kpe, 115);
  assert.equal(kValues({ mat: 'Cu', ins: 'XLPE', peSeparate: true }).kpe, 176);
});

test('boyutlandırma: Ia(t) — MCB ani açma üst sınırı, TM Ii + %20', () => {
  assert.equal(iaFor(modelOf(deviceOf({ curve: 'B', InUsed: 16 })), 0.4), 80);
  assert.equal(iaFor(modelOf(deviceOf({ curve: 'C', InUsed: 16 })), 0.4), 160);
  assert.equal(iaFor(modelOf(deviceOf({ curve: 'D', InUsed: 13 })), 5), 260);
  // TM 200 A, Ir = 1, Ii = 10: 0,4 s için ısıl bölge 15·(1200/I)² ≤ 0,4 → I ≥ 7348 A > Ii·1,2 = 2400 A → Ia = 2400 A
  const tm = modelOf(deviceOf({ InUsed: 200 }));
  assert.equal(tm.model, 'TM-60947');
  near(iaFor(tm, 0.4), 2400, 2e-3);
  // 5 s: 15·(1200/I)² ≤ 5 → I = 1200·√3 = 2078,5 A (< 2400 A)
  near(iaFor(tm, 5), 1200 * Math.sqrt(3), 2e-3);
  assert.equal(conventionalI2(modelOf(deviceOf({ curve: 'B', InUsed: 16 }))).I2, 1.45 * 16);
  near(conventionalI2(tm).I2, 1.3 * 200);
});

test('boyutlandırma: geçirilen enerji — t ≥ 0,1 s Ik²·t, t < 0,1 s cihaz verisi ya da denetlenemedi', () => {
  const m = modelOf(deviceOf({ curve: 'B', InUsed: 16 }));
  const lt = letThrough(m, {}, 60); // 3,75·In: ısıl bölge
  assert.ok(lt.t >= 0.1 && isFinite(lt.t));
  near(lt.i2t, 60 * 60 * lt.t);
  const fast = letThrough(m, {}, 6000);
  assert.equal(fast.i2t, null); assert.equal(fast.basis, 'yok');
  assert.equal(letThrough(m, { i2t: 12000 }, 6000).i2t, 12000);
  assert.equal(letThrough(m, {}, 6000, { fallback: true }).basis, 'kabul');
});

test('boyutlandırma ölçüt 1: aşırı yük belirler (3F 30 kW, C50 → 10 mm²)', () => {
  // Ib = 30000/(√3·400·0,9) = 48,11 A → In = 50 A; Iz (C, PVC, 3 yüklü): 6 mm² 41 A < 50, 10 mm² 57 A ≥ 50
  const pn = panel({ P: 30, L: 10 });
  const R = run([pn]);
  const r = row0(R);
  near(r.Ib, 30000 / (Math.sqrt(3) * 400 * 0.9));
  assert.equal(r.In, 50);
  assert.equal(r.to.S, 10);
  assert.equal(r.governing, 'c1');
  assert.equal(r.criteria.c1.Iz, 57);
  assert.equal(r.criteria.c1.status, 'ok');
  // ölçüt 3: Zb = Ze = 0,2 Ω; Zkablo = |0,042857 + j0,0016| = 0,042887; Ik1 = 0,9·230/0,242887 ≈ 852,2 A ≥ 10·50
  near(r.criteria.c3.Ik1, (0.9 * 230) / (0.2 + zc(10, 10)), 1e-9);
  assert.equal(r.criteria.c3.status, 'ok');
  // %e = 100·√3·I·(R cosφ + X sinφ)/U
  const I = r.Ib, Rr = 10 / 560, X = 0.08 * 10 / 1000;
  near(r.criteria.c4.pct, (100 * Math.sqrt(3) * I * (Rr * 0.9 + X * Math.sqrt(1 - 0.81))) / 400, 1e-9);
  assert.equal(r.cable, 'NYY 5x10');
  assert.ok(R.converged);
});

test('boyutlandırma ölçüt 3: otomatik kesme belirler (1F B16, 80 m, Ze 0,8 Ω → 2,5 mm²); KAK ile 1,5 kalır', () => {
  // Ia = 5·16 = 80 A; Ik1 ≥ 80 → Zkablo ≤ 0,9·230/80 − 0,8 = 1,7875 → 1,2·80/56·(2/S) ≤ 1,7875 → S ≥ 1,918 → 2,5 mm²
  const c = { phase: 'L1', P: 0.5, cos: 1, L: 80, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 16 };
  const R = run([panel(c, { Ze: 0.8 })]);
  const r = row0(R);
  assert.equal(r.Ia, 80);
  assert.equal(r.to.S, 2.5);
  assert.equal(r.governing, 'c3');
  near(r.criteria.c3.Ik1, (0.9 * 230) / (0.8 + zc(80, 2.5)), 1e-9);
  assert.equal(r.tA.t, 0.4); // Tablo 41.1, TN, U0 = 230 V
  // KAK 30 mA: 411.4.5 Zs·IΔn ≤ U0 → 1,5 mm² yeterli
  const R2 = run([panel({ ...c, rcd: true, rcdIdn: 30, rcdType: 'A' }, { Ze: 0.8 })]);
  const r2 = row0(R2);
  assert.equal(r2.to.S, 1.5);
  assert.ok(r2.criteria.c3.viaRcd);
});

test('boyutlandırma ölçüt 4: gerilim düşümü belirler (3F 10 kW, 150 m, B20 → 6 mm²)', () => {
  const pn = panel({ P: 10, L: 150, curve: 'B' }, { Ze: 0.1 });
  const r = row0(run([pn]));
  assert.equal(r.In, 20);
  assert.equal(r.to.S, 6);
  assert.equal(r.governing, 'c4');
  const vd = (S) => voltageDrop({ phase: 3, U: 400, I: r.Ib, cosphi: 0.9, L: 150, S, mat: 'Cu', x: 0.08 }).pct;
  assert.ok(vd(4) > 3 && vd(6) <= 3);
  near(r.criteria.c4.pct, vd(6));
  // el hesabı: R = 150/(56·6), X = 0,08·0,15
  near(vd(6), (100 * Math.sqrt(3) * r.Ib * ((150 / 336) * 0.9 + 0.012 * Math.sqrt(0.19))) / 400, 1e-9);
});

test('boyutlandırma: paralel kablo (300 kW → TM 500 A, 2×185 mm²; gruplamada 2 devre)', () => {
  // Ib = 481,1 A → In = 500; tek kablo ≤ 240 mm² (403 A) yetmez; n = 2: kg(2) = 0,8 → 2·0,8·Iz0 ≥ 500 → Iz0 ≥ 312,5 → 185 mm² (341 A)
  const pn = panel({ P: 300, L: 20, cable: 'NYY 5x95', S: 95 }, { Ze: 0.01 });
  const r = row0(run([pn]));
  assert.equal(r.In, 500);
  assert.equal(r.deviceModel, 'TM-60947');
  assert.deepStrictEqual([r.to.n, r.to.S], [2, 185]);
  near(r.criteria.c1.Iz, 2 * 341 * 0.8);
  assert.equal(r.criteria.c1.iz.group, 2);
  assert.equal(r.cable, 'NYY 5x185 (2 paralel)');
  // uygulama + panel.js paralel desteği: Iz' = n·Iz·kθ·kg, %e yarıya iner
  const P = { list: [pn], source: null };
  applyDimension(P, run([pn]));
  assert.equal(pn.circuits[0].n, 2);
  const res = computePanel(pn);
  near(res.rows[0].IzC, 2 * 341 * 0.8);
  const one = computePanel({ ...pn, circuits: [{ ...pn.circuits[0], n: 1 }] });
  near(res.rows[0].pct, one.rows[0].pct / 2, 1e-9);
});

test('boyutlandırma: harmonik (Ek E 2009, THDi3 %40 → nötr esaslı, k = 0,86)', () => {
  // Ib ≈ 30 A, In = 32; harmoniksiz 4 mm² (32 A) yeter. I3 = 0,4·Ib, IN = 3·I3 = 1,2·Ib; Iesas = IN/0,86 = 41,85 A > 41 (6 mm²) → 10 mm²
  const base = row0(run([panel({ P: 18.7, L: 5 })]));
  assert.equal(base.to.S, 4);
  const r = row0(run([panel({ P: 18.7, L: 5, thd3: 40 })]));
  assert.equal(r.annex.basis, 'neutral');
  assert.equal(r.annex.k, 0.86);
  near(r.annex.Isize, (3 * 0.4 * r.Ib) / 0.86);
  assert.equal(r.to.S, 10);
  assert.equal(r.governing, 'c1');
});

test('boyutlandırma ölçüt 2: cihaz I²t verisi kesiti belirler (B16, Ik maks 9 kA → 2,5 mm²)', () => {
  const tcc = newTccDevice('MCB-60898', { In: 16, curve: 'B' });
  tcc.letThrough = { i2t: [[1000, 5000], [10000, 40000]] };
  // 9 kA'de log-log ara değer: 5000·8^(ln 9/ln 10) ≈ 36 360 A²s > 115²·1,5² = 29 756 → 1,5 yetmez; 2,5: 82 656 ≥
  const pn = panel({ phase: 'L1', P: 1, cos: 1, L: 10, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 16, tcc }, { Ze: 0.05, Ik3: 9 });
  const r = row0(run([pn]));
  const exp = Math.exp(Math.log(5000) + (Math.log(9000 / 1000) / Math.log(10)) * Math.log(8));
  const st = r.criteria.c2.checks.find((c) => c.where === 'start');
  assert.equal(st.lt.basis, 'veri');
  near(st.lt.i2t, exp, 1e-9);
  assert.equal(r.to.S, 2.5);
  assert.equal(r.governing, 'c2');
});

test('boyutlandırma: kilit, yalnız büyüt, kapsam, PE tablo kipi, kablo adı', () => {
  const pn = panel({ P: 30, L: 10, sizeLock: true });
  const r = row0(run([pn]));
  assert.equal(r.to.S, 1.5); assert.ok(r.locked); assert.ok(!r.ok); assert.equal(r.criteria.c1.status, 'bad');
  assert.equal(run([pn]).changes.length, 0);
  // yalnız büyüt: büyük kesit korunur; kapalıysa küçülür
  const big = panel({ P: 2, L: 10, S: 16, cable: 'NYY 5x16' });
  assert.equal(row0(run([big])).to.S, 16);
  assert.equal(row0(run([big], { onlyIncrease: false })).to.S, 1.5);
  // PE tablo kipi: 95 mm² → 50
  const pe = row0(run([panel({ P: 150, L: 10, S: 95, cable: 'NYY 5x95' })], { peMode: 'table', onlyIncrease: false }));
  assert.equal(pe.to.Spe, peTable(pe.to.S));
  assert.equal(cableLabel('NYY 5x95', true, { S: 95, n: 1, Spe: 50, SN: 95 }), 'NYY 4x95+50');
  assert.equal(cableLabel('NYM 3x1,5', false, { S: 2.5 }), 'NYM 3x2,5');
  assert.equal(cableLabel('Özel kablo', false, { S: 2.5 }), 'Özel kablo');
  // kapsam
  const a = panel({}), b = { ...panel({}), name: 'TP', parent: 'ADP' }, c = { ...panel({}), name: 'TP2', parent: 'TP' };
  const st = normalizeDimSettings({ scope: 'subtree', panel: 'TP' });
  assert.deepStrictEqual([...scopePanels([a, b, c], st)].sort(), ['TP', 'TP2']);
  assert.deepStrictEqual([...scopePanels([a, b, c], normalizeDimSettings({ scope: 'panel', panel: 'TP' }))], ['TP']);
  // aday listesi: n = 1 için ≤ 240, n > 1 için ≥ 50
  const L = candidateList(normalizeDimSettings({}));
  assert.ok(!L.some((x) => x.n === 1 && x.S > 240) && !L.some((x) => x.n > 1 && x.S < 50));
  assert.equal(serializeDimSettings({}), undefined);
  assert.equal(serializeDimSettings({ maxParallel: 2 }).maxParallel, 2);
});

test('boyutlandırma: tali pano besleme hattı ve yineleme (uygula → yeniden hesapta değişiklik yok)', () => {
  const root = panel({ P: 2, L: 10 }, { Ze: 0.05 });
  const sub = { ...panel({ P: 60, L: 10, S: 1.5 }), name: 'TP', parent: 'ADP', Ze: '' };
  sub.feeder = { cable: 'NYY 5x6', L: 40, S: 6, mat: 'Cu', curve: 'C' };
  const P = { list: [root, sub], source: null };
  const R = dimensionProject(P, {});
  const fr = R.rows.find((r) => r.virtual);
  assert.equal(fr.child, 'TP');
  assert.ok(fr.to.S > 6);
  assert.ok(R.converged);
  const done = applyDimension(P, R);
  assert.ok(done.some((d) => d.no === '→TP'));
  assert.equal(sub.feeder.S, fr.to.S);
  // tali panonun Ze'si yeni besleme kesitinden türetilir
  const res = computeProject(P.list, null);
  near(res.get('TP').Ze, 0.05 + Math.hypot((1.2 * 40) / (56 * sub.feeder.S) * 2, 2 * 0.08 * 40 / 1000), 1e-9);
  const R2 = dimensionProject(P, {});
  assert.equal(R2.changes.length, 0);
  assert.equal(R2.iterations, 1);
  const csv = dimensionCsv(R2);
  assert.ok(csv.startsWith('﻿"Pano"') && csv.includes('Belirleyici'));
  assert.ok(R.selectivity.length > 0 && R.selectivity.every((s) => ['tam', 'kısmi', 'yok', 'bilinmiyor'].includes(s.level)));
});

test('boyutlandırma: kısa devre sağlayıcısı (bara Ik1min → Zb), TT ve IT', () => {
  const pn = panel({ phase: 'L1', P: 1, cos: 1, L: 30, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 }, { Ze: '' });
  const sc = () => ({ buses: [{ id: 'P:ADP', Ik3max: 10000, Ik1max: 9000, Ik1min: 2000 }] });
  const r = row0(dimensionProject({ list: [pn], source: null }, { sc }));
  const Zb = (0.9 * 230) / 2000;
  near(r.criteria.c3.Ik1, (0.9 * 230) / (Zb + zc(30, 2.5)), 1e-9);
  assert.equal(r.IkmaxStart, 10000);
  assert.match(r.ikFrom, /kısa devre/);
  // TT, KAK 30 mA, RA = 100 Ω → 3 V ≤ 50 V
  const tt = panel({ phase: 'L1', P: 1, cos: 1, L: 30, S: 2.5, cable: 'NYM 3x2,5', rcd: true, rcdIdn: 30 }, { sys: 'TT', Ra: 100 });
  const rt = row0(run([tt]));
  assert.equal(rt.tA.t, 0.2); // Tablo 41.1 TT, 230 V
  assert.equal(rt.criteria.c3.status, 'ok');
  assert.ok(rt.criteria.c3.lines.some((l) => /RA·IΔn = 100 × 0,03 = 3 V/.test(l)));
  const tt2 = panel({ phase: 'L1', P: 1, cos: 1, L: 30, S: 2.5, cable: 'NYM 3x2,5', rcd: true, rcdIdn: 300 }, { sys: 'TT', Ra: 200 });
  assert.equal(row0(run([tt2], { onlyIncrease: true })).criteria.c3.status, 'bad');
  // IT ikinci arıza: 2·Ia·Zs ≤ U (N yok) — B16: Ia = 80 A, Ze 0,5 Ω
  const it = panel({ phase: '3F', P: 2, L: 20, S: 2.5, cable: 'NYY 5x2,5', curve: 'B', In: 16 }, { sys: 'IT', Ze: 0.5 });
  const ri = row0(run([it]));
  const Zs = 0.5 + zc(20, 2.5);
  assert.ok(ri.criteria.c3.lines.some((l) => l.includes('IT ikinci arıza')));
  assert.equal(ri.criteria.c3.status, 2 * 80 * Zs <= 400 ? 'ok' : 'bad');
});

test('boyutlandırma: panel.js sizeCircuits devri — motor bağlı değilken eski sonuç, bağlıyken motor', () => {
  const mk = () => { const p = examplePanel(); p.circuits[3].L = 200; return p; };
  const ref = mk();
  const old = sizeCircuits(ref);
  // motor bağlı, ama null dönerse eski yol
  setSizingEngine(() => null);
  const p1 = mk();
  assert.deepStrictEqual(sizeCircuits(p1), old);
  assert.deepStrictEqual(p1.circuits, ref.circuits);
  // motor: aynı dönüş biçimi
  setSizingEngine((pn, inc) => sizePanelCircuits(pn, inc));
  try {
    const p2 = mk();
    const ch = sizeCircuits(p2);
    assert.ok(Array.isArray(ch));
    for (const x of ch) assert.ok('no' in x && 'from' in x && 'to' in x);
    const mot = ch.find((x) => x.no === '4');
    assert.ok(mot && +mot.to >= +old.find((x) => x.no === '4').to);
  } finally { setSizingEngine(null); }
  const p3 = mk();
  assert.deepStrictEqual(sizeCircuits(p3), old);
});

test('boyutlandırma: kural paketi — mevcut kesitlerle DIM bulguları', () => {
  const pn = panel({ P: 30, L: 10 }); // 1,5 mm² / C50: aşırı yük yetersiz
  const pack = dimensionPack();
  const r = evaluate({ project: { list: [pn], source: null } }, { packList: [pack] });
  const f = r.findings.find((x) => x.code === 'DIM.C1');
  assert.ok(f);
  assert.equal(f.severity, 'dimfail');
  assert.equal(f.refs.panel, 'ADP'); assert.equal(f.refs.circuit, '1');
  assert.equal(pn.circuits[0].S, 1.5); // denetim projeyi değiştirmez
});
