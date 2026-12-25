// Mühendislik incelemesi düzeltmeleri (0.8.1): yalıtım sınıfı, %e sınırları, motor verimi, IEC 60909'dan Ze,
// KAK tipi, E/F/D döşeme, seçicilik, Dwight, ETTY / EPDK kontrolleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insulationOf, izTable, izCorrected, tempFactor, groupFactor, loopCheck, minSectionForIn } from '../src/ampacity.js';
import { examplePanel, computePanel, computeProject, rowLimits, rowIssues, kindOf, rcdLabel, ampCheck, motorCheck } from '../src/panel.js';
import { networkZ, transformerZ, sourceLoopZ, cableLoopZ, add, mag } from '../src/sc60909.js';
import { selectivity, levelText } from '../src/selectivity.js';
import { rodResistance, rodResistanceDwight } from '../src/calc.js';
import { reactiveCheck, cosForRatio } from '../src/compensation.js';
import { ieee80 } from '../src/earthgrid.js';
import { DEFAULTS as EG } from '../src/ext/earthgrid.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('1 — H05RN/H07RN 60 °C kauçuk: XLPE sayılmaz, Iz elle istenir', () => {
  assert.equal(insulationOf('H07RN-F 3x2,5'), 'R60');
  assert.equal(insulationOf('H05RN-F 3G1,5'), 'R60');
  assert.equal(insulationOf('N2XH 3x2,5'), 'XLPE');
  const pn = examplePanel();
  const c = { no: '9', desc: 'Seyyar', phase: 'L1', P: 1, cos: 1, L: 10, cable: 'H07RN-F 3x2,5', S: 2.5, curve: 'B', In: 16 };
  const a = ampCheck(pn, c, 2, 16);
  assert.equal(a.IzC, null); assert.equal(a.needIz, true); assert.equal(a.ins, 'R60');
  pn.circuits = [c];
  const row = computePanel(pn).rows[0];
  assert.ok(rowIssues(pn, row).some((i) => i.kind === 'IzEl'));
  c.Iz = 20; // üretici tablosundan
  const row2 = computePanel(pn).rows[0];
  assert.equal(row2.okIz, true);
  assert.ok(!rowIssues(pn, row2).some((i) => i.kind === 'IzEl'));
});

test('2 — devre türüne göre %e sınırı ve besleme şekline göre Σ%e', () => {
  const pn = examplePanel();
  assert.equal(kindOf({ desc: '12 armatür' }), 'aydinlatma');
  assert.equal(kindOf({ desc: 'Hidrofor pompası' }), 'motor');
  assert.equal(kindOf({ desc: '3 priz' }), 'priz');
  assert.equal(kindOf({ desc: 'Fırın' }), 'diger');
  assert.deepEqual(rowLimits(pn, { kind: 'aydinlatma' }), { kind: 'aydinlatma', lim: 1.5, limT: 6.5 });
  assert.deepEqual(rowLimits(pn, { kind: 'motor' }), { kind: 'motor', lim: 3, limT: 8 });
  assert.deepEqual(rowLimits({ ...pn, supply: 'sayac' }, { kind: 'priz' }), { kind: 'priz', lim: 1.5, limT: 1.5 });
  assert.deepEqual(rowLimits({ ...pn, supply: '' }, { kind: 'priz' }), { kind: 'priz', lim: 1.5, limT: null });
  assert.equal(rowLimits({ ...pn, limitTotal: 4 }, { kind: 'motor' }).limT, 4);
  // aydınlatma devresi %1,5'e göre denetlenir: 0,8 kW, 1,5 mm², 40 m → %e = 200·800·40/(56·1,5·230²) = 1,44 … 45 m → 1,62
  pn.circuits = [{ no: '1', desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 0.8, cos: 1, L: 45, S: 1.5, cable: 'NYM 3x1,5', curve: 'B', rcd: true }];
  const r = computePanel(pn).rows[0];
  near(r.pct, (200 * 800 * 45) / (56 * 1.5 * 230 * 230), 1e-9);
  assert.equal(r.lim, 1.5);
  assert.ok(rowIssues(pn, r).some((i) => i.kind === 'e'));
  assert.equal(r.Se, 2.5);
  // tali pano besleme şeklini kök panodan alır
  const ana = examplePanel(); ana.name = 'ADP'; ana.supply = 'sayac';
  const tp = examplePanel(); tp.name = 'TP'; tp.parent = 'ADP'; tp.supply = 'trafo';
  const m = computeProject([ana, tp]);
  assert.equal(m.get('TP').supply, 'sayac');
  assert.equal(m.get('TP').rows.find((x) => x.kind === 'aydinlatma').limT, 1.5);
});

test('3 — motor: Pel = P/η, verim kabulü uyarısı, kalkış kontrolü', () => {
  const pn = examplePanel();
  pn.circuits = [{ no: 'M', desc: 'Pompa', kind: 'motor', phase: '3F', P: 5.5, eta: 0.89, cos: 0.85, L: 20, S: 4, cable: 'NYY 4x4', curve: 'C', In: 13 }];
  let row = computePanel(pn).rows[0];
  near(row.Pel, 5.5 / 0.89, 1e-12);
  near(row.I, 5500 / 0.89 / (Math.sqrt(3) * 400 * 0.85), 1e-9);
  // C13: ani açmama 5·13 = 65 A < 1,2·7·10,49 = 88 A
  assert.equal(row.motor.ok, false);
  assert.ok(rowIssues(pn, row).some((i) => i.kind === 'motor'));
  pn.circuits[0].curve = 'D'; // 130 A
  row = computePanel(pn).rows[0];
  assert.equal(row.motor.ok, true);
  delete pn.circuits[0].eta;
  row = computePanel(pn).rows[0];
  near(row.Pel, 5.5 / 0.85, 1e-12);
  const w = rowIssues(pn, row).find((i) => i.kind === 'eta');
  assert.ok(w && w.warn);
  // verim panonun kurulu gücüne de yansır
  near(computePanel(pn).Pk, 5.5 / 0.85, 1e-12);
  assert.equal(motorCheck({ I: 10, InUsed: 16, curve: 'D', kst: 6 }).ok, true);
});

test('4 — kök panoda Ze IEC 60909 faz-PE döngüsünden, I"k1min = cmin·U0/Ze', () => {
  const src = { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 };
  const ana = examplePanel(); ana.name = 'ADP'; ana.feeder = { cable: 'NYY 3x240+120', L: 20, S: 240, Spe: 120, mat: 'Cu' };
  const tp = examplePanel(); tp.name = 'TP-1'; tp.parent = 'ADP'; tp.feeder = { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu' };
  const m = computeProject([ana, tp], src);
  // bağımsız hesap
  const ZQ = networkZ({ SkQ: 500, Un: 400, c: 1.1 }), T = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400, cmax: 1.1 });
  const Z1 = { R: ZQ.R + T.RT, X: ZQ.X + T.XT }, Z0 = { R: T.RT, X: T.XT };
  const loop = { R: (2 * Z1.R + Z0.R) / 3, X: (2 * Z1.X + Z0.X) / 3 };
  near(mag(sourceLoopZ(ZQ, T)), mag(loop), 1e-12);
  const fl = { R: 1.2 * 20 / (56 * 240) + 1.2 * 20 / (56 * 120), X: 2 * 0.08 * 20 / 1000 };
  near(mag(cableLoopZ({ L: 20, S: 240, Spe: 120 })), mag(fl), 1e-12);
  const ZeA = mag(add(loop, fl));
  const ra = m.get('ADP');
  assert.equal(ra.zeFrom, 'IEC 60909');
  near(ra.Ze, ZeA, 1e-12);
  near(ra.Ik1min, 0.9 * 230 / ZeA, 1e-9);
  assert.ok(ra.rows.every((r) => r.loop)); // otomatik kesme kontrolü artık yapılıyor
  near(m.scSource.Ik1minBus, 0.9 * (400 / Math.sqrt(3)) / mag(loop), 1e-9);
  // tali pano: üst panonun Ze'si + besleme döngü empedansı (R ve X)
  const rt = m.get('TP-1');
  near(rt.Ze, ZeA + Math.hypot(1.2 * 30 / (56 * 16) * 2, 2 * 0.08 * 30 / 1000), 1e-12);
  assert.equal(rt.zeFrom, 'üst pano');
  // elle girilen Ze önceliklidir
  ana.Ze = 0.05;
  assert.equal(computeProject([ana, tp], src).get('ADP').Ze, 0.05);
});

test('5 — KAK: anma kaçak akımı ve tipi, priz ek koruma denetimi, KAK ile otomatik kesme', () => {
  assert.equal(rcdLabel({ rcd: true, rcdIdn: 300, rcdType: 'B' }), '300 mA B');
  assert.equal(rcdLabel({ rcd: true }), '30 mA A');
  assert.equal(rcdLabel({ rcd: false }), '');
  const pn = examplePanel(); pn.Ze = 0.8;
  pn.circuits = [
    { no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 20, S: 2.5, cable: 'NYM 3x2,5', curve: 'C', In: 16, rcd: false },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 20, S: 2.5, cable: 'NYM 3x2,5', curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' },
  ];
  const [r1, r2] = computePanel(pn).rows;
  // Ze = 0,8: Zs = 0,8 + 2·1,2·20/(56·2,5) = 1,143 Ω; C16 → Zs·Ia = 183 V ≤ 230 V (MCB yeterli)
  assert.ok(rowIssues(pn, r1).some((i) => i.kind === 'rcd'));
  assert.ok(!rowIssues(pn, r2).some((i) => i.kind === 'rcd'));
  pn.Ze = 1.5; // Zs = 1,843 Ω → Zs·Ia = 295 V > 230 V: MCB yetmez, 30 mA KAK ile sağlanır
  const [q1, q2] = computePanel(pn).rows;
  assert.equal(q1.loop.ok, false); assert.equal(q1.loop.viaRcd, false);
  assert.ok(rowIssues(pn, q1).some((i) => i.kind === 'loop'));
  assert.equal(q2.loop.ok, false); assert.equal(q2.loop.viaRcd, true);
  assert.ok(!rowIssues(pn, q2).some((i) => i.kind === 'loop'));
  assert.ok(rowIssues(pn, q2).find((i) => i.kind === 'loopRcd').warn);
  const l = loopCheck({ Ze: 1.5, L: 20, S: 2.5, curve: 'C', In: 16, rcd: { IdN: 30 } });
  near(l.Ikmin, 0.9 * 230 / l.Zs, 1e-12);
  // yeni pano ve otomatik devrelerde aydınlatma da KAK'lı
  assert.ok(examplePanel().circuits.find((c) => c.kind === 'aydinlatma').rcd);
});

test('6 — E / F / D1 / D2 döşeme: tablolar, toprak sıcaklığı, gruplama düzenleri', () => {
  assert.equal(izTable(16, { ins: 'PVC', method: 'E', loaded: 3 }), 80);
  assert.equal(izTable(2.5, { ins: 'PVC', method: 'E', loaded: 2 }), 30);
  assert.equal(izTable(95, { ins: 'XLPE', method: 'E', loaded: 3 }), 298);
  assert.equal(izTable(10, { ins: 'PVC', method: 'F', loaded: 3 }), null); // F 25 mm²'den başlar
  assert.equal(izTable(240, { ins: 'XLPE', method: 'F', loaded: 3 }), 607);
  assert.equal(izTable(16, { ins: 'PVC', method: 'D1', loaded: 3 }), 64);
  assert.equal(izTable(16, { ins: 'XLPE', method: 'D2', loaded: 3 }), 84);
  assert.equal(tempFactor('PVC', 30, true), 0.89);
  assert.equal(groupFactor(3, 'tray'), 0.82);
  assert.equal(groupFactor(4, 'ladder'), 0.8);
  const d = izCorrected(16, { ins: 'PVC', method: 'D1', loaded: 3, ground: 25, ambient: 45, group: 3 });
  near(d.IzC, 64 * 0.95, 1e-12); // hava sıcaklığı gömülüde kullanılmaz; kg girilmedi → 1
  assert.equal(d.kgMissing, true);
  near(izCorrected(16, { ins: 'PVC', method: 'D1', loaded: 3, kgBuried: 0.7, ksoil: 1.1 }).IzC, 64 * 0.7 * 1.1, 1e-12);
  // delikli tavada E, C'ye göre daha küçük kesit verir: 58 A, 3 yüklü PVC → C: 16 mm², E: 10 mm² (60 A)
  assert.equal(minSectionForIn(57, { ins: 'PVC', method: 'C', loaded: 3 }), 10);
  assert.equal(minSectionForIn(58, { ins: 'PVC', method: 'C', loaded: 3 }), 16);
  assert.equal(minSectionForIn(58, { ins: 'PVC', method: 'E', loaded: 3 }), 10);
});

test('7 — seçicilik: aşırı yük bantları örtüşürse tam değil kısmi', () => {
  // C20 üstte, B16 altta: 1,45·16 = 23,2 > 1,13·20 = 22,6 (örtüşme); ani bölge: 80 < 100
  const s = selectivity({ kind: 'MCB', curve: 'C', In: 20 }, { kind: 'MCB', curve: 'B', In: 16 }, 90);
  assert.equal(s.overload, false);
  assert.equal(s.level, 'kısmi'); assert.equal(s.reason, 'gecikmeli'); assert.ok(s.Is > 22.6 && s.Is < 23.2); // Is, ani açma sınırı (100 A) değil ilk örtüşmedir
  assert.match(levelText(s), /gecikmeli bölgesinde bantlar örtüşüyor/);
  assert.equal(selectivity({ kind: 'MCB', curve: 'C', In: 63 }, { kind: 'MCB', curve: 'B', In: 16 }, 250).level, 'tam');
});

test('8 — Dwight bağıntısı ve basitleştirilmiş çubuk formülü', () => {
  near(rodResistanceDwight(100, 3, 0.02), (100 / (2 * Math.PI * 3)) * (Math.log(1200) - 1), 1e-12);
  const ratio = rodResistance(100, 3, 0.02) / rodResistanceDwight(100, 3, 0.02);
  assert.ok(ratio > 1.03 && ratio < 1.06, String(ratio));
});

test('9 — EPDK reaktif oranları ve ETTY UTp kontrolü', () => {
  const r = reactiveCheck({ Wa: 10000, Wri: 2500, Wrc: 1000 });
  near(r.ri, 25); near(r.rc, 10);
  assert.equal(r.okInd, false); assert.equal(r.okCap, true);
  near(cosForRatio(20), Math.cos(Math.atan(0.2)), 1e-12);
  assert.equal(reactiveCheck({ Wa: 0 }), null);
  const a = ieee80({ ...EG });
  assert.equal(a.UTp, null); assert.equal(a.checks.etty, undefined);
  const b = ieee80({ ...EG, weight: 70, UTp: 100 });
  assert.equal(b.checks.etty, b.Em <= 100);
  assert.equal(b.safe, b.checks.touch && b.checks.step && b.checks.etty);
});
