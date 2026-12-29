// OG/AG koruma koordinasyonu (src/mvprot.js): IEC 60255-151 / IEEE C37.112 eğrileri, kademeler, nokta tabloları,
// AG kesici bantları, IEC 60076-5 trafo noktaları, Dyn akım çarpanları, CTI kontrolü ve "TMS öner".
// Beklenen değerler elle hesaplanmıştır (adımlar yorumlarda).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVES, baseTime, idmtTime, effMult, primaryA, relayStages, relayTime, stageTime, parsePoints, interpLogLog, pointsCurves, deviceTime,
  lvcbTime, trafoCalc, devicePairs, seenByUp, pairCases, coordinatePair, suggestTms, coordinate, trafoChecks, newDevice, exampleState,
  DYN_FACTOR, SQ3,
} from '../src/mvprot.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const C = CURVES;

/** Basit röle: I> (IDMT ya da DT) + isteğe bağlı I>> */
function relay({ U = 11, curve = 'IEC-SI', Is = 100, tms = 0.1, mode = 'idmt', t = '', I2 = null, mul = 'TMS', e = null, gt = 1.1, gd = 20 } = {}) {
  const r = newDevice('relay');
  Object.assign(r, { name: 'R', U, setMode: 'prim' });
  Object.assign(r.ph.I1, { on: true, mode, curve, Is, tms, t, mul, gt, gd });
  if (I2) Object.assign(r.ph.I2, { on: true, ...I2 });
  if (e) Object.assign(r.e.I1, { on: true, ...e });
  return r;
}

test('IEC 60255-151 denklem (1): görevdeki örnekler', () => {
  // IEC SI, TMS 0,1, I/Is = 10: 10^0,02 = e^(0,02·ln10) = 1,0471285 → t = 0,1·0,14/0,0471285 = 0,29706 s
  near(idmtTime(C['IEC-SI'], 10, 0.1), 0.2970598624, 1e-9);
  // IEC VI, TMS 0,5, I/Is = 5: t = 0,5·13,5/(5 − 1) = 1,6875 s
  near(idmtTime(C['IEC-VI'], 5, 0.5), 1.6875, 1e-12);
  // IEC EI, TMS 1, I/Is = 10: 80/(100 − 1) = 0,80808 s
  near(idmtTime(C['IEC-EI'], 10, 1), 80 / 99, 1e-12);
  // LTI, TMS 1, I/Is = 2: 120/(2 − 1) = 120 s
  near(idmtTime(C['IEC-LTI'], 2, 1), 120, 1e-12);
});

test('IEEE C37.112-1996 Tablo 1 sabitleri (c sabiti dahil) ve TD = 5 ≙ TMS = 1', () => {
  assert.deepEqual([C['IEEE-MI'].k, C['IEEE-MI'].c, C['IEEE-MI'].a], [0.0515, 0.114, 0.02]);
  assert.deepEqual([C['IEEE-VI'].k, C['IEEE-VI'].c, C['IEEE-VI'].a], [19.61, 0.491, 2]);
  assert.deepEqual([C['IEEE-EI'].k, C['IEEE-EI'].c, C['IEEE-EI'].a], [28.2, 0.1217, 2]);
  // MI, M = 10: 0,0515/0,0471285 + 0,114 = 1,092756 + 0,114 = 1,206756 s
  near(baseTime(C['IEEE-MI'], 10), 1.2067559, 1e-6);
  // VI, M = 5: 19,61/24 + 0,491 = 1,308083 s ; EI, M = 5: 28,2/24 + 0,1217 = 1,2967 s
  near(baseTime(C['IEEE-VI'], 5), 19.61 / 24 + 0.491, 1e-12);
  near(baseTime(C['IEEE-EI'], 5), 1.2967, 1e-12);
  // C37.112 Ek A Tablo A-1 (5 numaralı kadran, M = 5): EI ölçümü 1,30 s — Tablo 1 eğrisiyle %0,3 içinde
  assert.ok(Math.abs(baseTime(C['IEEE-EI'], 5) - 1.30) / 1.30 < 0.005);
  // TD çarpanı: TMS = TD/5
  near(effMult({ tms: 5, mul: 'TD' }), 1, 1e-15);
  near(effMult({ tms: 0.3, mul: 'TMS' }), 0.3, 1e-15);
});

test('GT eşiği ve GD üzerinde sabit süre (denklem 2)', () => {
  // M = 1,05 < GT = 1,1 → çalışmaz
  assert.equal(idmtTime(C['IEC-SI'], 1.05, 0.1, { gt: 1.1, gd: 20 }), Infinity);
  assert.equal(idmtTime(C['IEC-SI'], 1, 1), Infinity);
  // M = 40 > GD = 20 → t = 0,1·0,14/(20^0,02 − 1) = 0,014/0,0617457 = 0,226736 s
  near(idmtTime(C['IEC-SI'], 40, 0.1, { gt: 1.1, gd: 20 }), 0.014 / (20 ** 0.02 - 1), 1e-12);
  near(idmtTime(C['IEC-SI'], 40, 0.1, { gt: 1.1, gd: 20 }), 0.226736, 1e-6);
  // etkin aralık uyarısı: SI'de M = 1,5 < 2 ; LTI'de M = 8 > 7
  const sI = relayStages(relay({ Is: 100 })).stages[0];
  assert.equal(stageTime(sI, 150).out, true);
  assert.equal(stageTime(sI, 500).out, false);
  const sL = relayStages(relay({ curve: 'IEC-LTI', Is: 100, tms: 1 })).stages[0];
  assert.equal(stageTime(sL, 800).out, true);
  near(stageTime(sL, 800).t, 120 / 7, 1e-12); // 120/(8 − 1)
});

test('ayar girişi: sekonder akım × AT oranı; kademe doğrulama', () => {
  const r = newDevice('relay');
  Object.assign(r, { name: 'R1', U: 34.5, setMode: 'sec', ct: { p: 400, s: 5 }, ect: { p: 50, s: 1 } });
  // 1,2 A sek. × 400/5 = 96 A birincil ; toprak: çekirdek dengeli AT 50/1 → 0,2 A × 50 = 10 A
  near(primaryA(r, 1.2), 96, 1e-12);
  near(primaryA(r, 0.2, 'e'), 10, 1e-12);
  Object.assign(r.ph.I1, { Is: 1.2, tms: 0.1 });
  Object.assign(r.e.I1, { on: true, mode: 'dt', Is: 0.2, t: 0.4 });
  const { stages, errors } = relayStages(r);
  assert.deepEqual(errors, []);
  assert.deepEqual(stages.map((s) => [s.name, s.Ip]), [['I>', 96], ['I0>', 10]]);
  // AT oranı eksik → hata
  const bad = relayStages({ ...r, ct: { p: '', s: 5 } });
  assert.ok(bad.errors.some((e) => /I> akım ayarı veya AT oranı/.test(e)));
  // GT/GD uyarıları
  const w = relayStages(relay({ gt: 1.4, gd: 10 })).warns;
  assert.equal(w.length, 2);
});

test('röle: en kısa kademe süresi; faz kademeleri faz akımıyla, toprak kademeleri 3I0 ile', () => {
  const r = relay({ Is: 100, tms: 0.1, I2: { Is: 800, t: 0.05 }, e: { mode: 'dt', Is: 20, t: 0.5 } });
  // 1000 A: I> 0,29706 s, I>> 0,05 s → 0,05 s (I>>)
  const a = relayTime(r, 1000, 0);
  assert.equal(a.stage, 'I>>'); near(a.t, 0.05, 1e-12);
  // 500 A: I>> yok; I> M = 5 → 0,1·0,14/(5^0,02 − 1) = 0,014/0,0327129 = 0,427966 s
  near(relayTime(r, 500, 0).t, 0.014 / (5 ** 0.02 - 1), 1e-12);
  // 50 A faz (I> altında) + 3I0 = 50 A → I0> 0,5 s
  const e = relayTime(r, 50, 50);
  assert.equal(e.stage, 'I0>'); near(e.t, 0.5, 1e-12);
  assert.equal(relayTime(r, 50, 0).t, Infinity);
});

test('nokta tablosu: ayrıştırma (ondalık virgül) ve log-log enterpolasyon', () => {
  const p = parsePoints('# yorum\n1000;0,1\n100 10\n\n300\t1,2');
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.pts, [[100, 10], [300, 1.2], [1000, 0.1]]);
  assert.ok(parsePoints('100;10\n200;20').errors.some((e) => /süre azalmalı/.test(e)));
  assert.ok(parsePoints('abc').errors.length === 1);
  const pts = [[100, 10], [1000, 0.1]];
  // I = √(100·1000) = 316,228 A → t = √(10·0,1) = 1 s (log-log ortası)
  near(interpLogLog(pts, Math.sqrt(1e5)), 1, 1e-12);
  near(interpLogLog(pts, 100), 10, 1e-12);
  assert.equal(interpLogLog(pts, 50), Infinity); // eğrinin altında: çalışmaz
  assert.equal(interpLogLog(pts, 2000), null); // aralık dışı
  // sigorta: alt rolde toplam açma, üst rolde en küçük erime
  const fu = { kind: 'fuse', name: 'F', U: 11, ptsMax: '100;10\n1000;0,1', ptsMin: '100;5\n1000;0,05' };
  near(deviceTime(fu, Math.sqrt(1e5), 0, 'down').t, 1, 1e-12);
  near(deviceTime(fu, Math.sqrt(1e5), 0, 'up').t, 0.5, 1e-12); // √(5·0,05)
  assert.match(deviceTime(fu, 5000, 0, 'down').reason, /eğri aralığı dışında/);
  assert.ok(pointsCurves({ name: 'X', ptsMax: '100;1' }).errors.length);
});

test('AG kesici: IEC 60898-1 / 60947-2 noktaları (selectivity.js bantları)', () => {
  const mcb = { kind: 'lvcb', name: 'C16', U: 0.4, type: 'MCB', curve: 'C', In: 16 };
  // alt rol (en geç): ≥ 10·In = 160 A → t < 0,1 s üst sınırı ; < 1,45·In = 23,2 A → açmaz
  near(lvcbTime(mcb, 200, 'down').t, 0.1, 1e-12);
  assert.equal(lvcbTime(mcb, 20, 'down').t, Infinity);
  // 1,45·In = 23,2 A (3600 s) ile 2,55·In = 40,8 A (60 s) arasında log-log: √(23,2·40,8) A → √(3600·60) = 464,76 s
  near(lvcbTime(mcb, Math.sqrt(23.2 * 40.8), 'down').t, Math.sqrt(3600 * 60), 1e-6);
  // üst rol (en erken): ≥ 5·In = 80 A → 0 (ani) ; < 1,13·In = 18,08 A → açmaz
  assert.equal(lvcbTime(mcb, 85, 'up').t, 0);
  assert.equal(lvcbTime(mcb, 18, 'up').t, Infinity);
  const mccb = { kind: 'lvcb', name: 'M', U: 0.4, type: 'MCCB', In: 250, Ii: 2500, tb: '' };
  // MCCB ani: üst rol 0,8·Ii = 2000 A'den itibaren 0 s; alt rol 1,2·Ii = 3000 A üstünde üretici süresi gerekir
  assert.equal(lvcbTime(mccb, 2100, 'up').t, 0);
  assert.equal(lvcbTime(mccb, 3500, 'down').t, null);
  near(lvcbTime({ ...mccb, tb: 0.03 }, 3500, 'down').t, 0.03, 1e-12);
  assert.equal(lvcbTime(mccb, 1500, 'down').t, null); // ısıl bölge üreticiye özgü
});

test('IEC 60076-5:2006 4.1.2: I = U/(√3·(Zt+Zs)), 2 s', () => {
  const t = trafoCalc({ Sr: 1600, U1: 34.5, U2: 0.4, uk: 6, SkQ: '', conn: 'Dyn', inrushK: 12, inrushT: 0.1, tk: '' });
  // Zt = 6·34,5²/(100·1,6) = 44,634375 Ω ; I = 34,5/(√3·44,634375) kA = 0,446261 kA = Ir1·100/uk
  near(t.Zt, 44.634375, 1e-12);
  near(t.Ith1, 446.261, 1e-3);
  near(t.Ith1, (t.Ir1 * 100) / 6, 1e-9);
  near(t.Ir1, 1600 / (SQ3 * 34.5), 1e-12); // 26,7757 A
  near(t.Ith2, (t.Ith1 * 34.5) / 0.4, 1e-9); // 38 490 A
  assert.equal(t.tk, 2);
  near(t.inrush.I, 12 * t.Ir1, 1e-12);
  // şebeke 500 MVA: Zs = 34,5²/500 = 2,3805 Ω → I = 34,5/(√3·47,014875) = 34,5/81,43207 kA = 423,666 A
  const s = trafoCalc({ Sr: 1600, U1: 34.5, U2: 0.4, uk: 6, SkQ: 500 });
  near(s.Zs, 2.3805, 1e-12);
  near(s.Ith1, 423.666, 1e-3);
  assert.equal(trafoCalc({ Sr: 1600, U1: 34.5, U2: '', uk: 6 }), null);
});

test('Dyn: AG arızasının OG hat akımı (S&C 240-110 Tablo III: 1,0 / 1,15 / 0,58)', () => {
  near(DYN_FACTOR['2F'], 1.1547, 1e-4); near(DYN_FACTOR['1F'], 0.57735, 1e-5);
  // 20 kA AG 3 faz → OG 34,5 kV: 20000·0,4/34,5 = 231,884 A
  near(seenByUp('3F', 20000, 0.4, 34.5, 'Dyn').Iph, 231.884, 1e-3);
  // faz-faz akımı = (√3/2)·20 kA = 17 320,5 A → OG en büyük faz 2/√3 katı → yine 231,884 A
  near(seenByUp('2F', 20000 * SQ3 / 2, 0.4, 34.5, 'Dyn').Iph, 231.884, 1e-3);
  // faz-toprak 20 kA → OG faz 231,884/√3 = 133,878 A, 3I0 = 0 (üçgen sargı)
  const g = seenByUp('1F', 20000, 0.4, 34.5, 'Dyn');
  near(g.Iph, 133.878, 1e-3); assert.equal(g.Ie, 0);
  // aynı gerilim: toprak arızasında 3I0 = If
  assert.deepEqual(seenByUp('1F', 500, 11, 11, 'none'), { Iph: 500, Ie: 500 });
  // tanımsız bağlantı: yalnız 3 faz
  assert.equal(seenByUp('2F', 1000, 0.4, 11, 'other'), null);
  near(seenByUp('3F', 1000, 0.4, 10, 'other').Iph, 40, 1e-12);
});

test('çiftler: trafo kaydı gerilim değişimini ve bağlantıyı belirler', () => {
  const r1 = relay({ U: 34.5 }), r2 = relay({ U: 0.4 }), r3 = relay({ U: 0.4 });
  const tr = { ...newDevice('trafo'), U1: 34.5, U2: 0.4, conn: 'Dyn' };
  const p = devicePairs([r1, tr, r2, r3]);
  assert.equal(p.length, 2);
  assert.equal(p[0].conn, 'Dyn'); assert.equal(p[0].trafo, tr);
  assert.equal(p[1].conn, 'none');
  assert.equal(devicePairs([r1, r2])[0].conn, 'other');
  assert.deepEqual(pairCases({ Imax: 1000, Imin: 700, IminType: '2F', Ie: '' }).map((c) => [c.key, c.F]), [['max', '3F'], ['min', '2F']]);
});

test('CTI kontrolü ve "TMS öner" (en küçük TMS, adımına yukarı yuvarlanmış)', () => {
  const up = relay({ Is: 100, tms: 0.1 }), down = relay({ mode: 'dt', Is: 200, t: 0.1 });
  const pair = { up, down, conn: 'none' };
  // 1000 A: t_üst = 0,29706 s, t_alt = 0,1 s → Δt = 0,19706 < 0,3 → UYGUN DEĞİL
  const r = coordinatePair(pair, { Imax: 1000 }, 0.3);
  assert.equal(r.cases[0].status, 'bad'); near(r.cases[0].dt, 0.19706, 1e-5); assert.equal(r.ok, false);
  // gerekli: 0,1 + 0,3 = 0,4 s → TMS ≥ 0,4/(0,14/0,0471285) = 0,4/2,970599 = 0,134653 → adım 0,01: 0,14 ; adım 0,05: 0,15
  const s = suggestTms(pair, r, 0.3, { step: 0.01 });
  near(s.items[0].raw, 0.134653, 1e-6);
  assert.equal(s.items[0].value, 0.14);
  assert.equal(suggestTms(pair, r, 0.3, { step: 0.05 }).items[0].value, 0.15);
  assert.equal(suggestTms(pair, r, 0.3, { step: 0.01, min: 0.2 }).items[0].value, 0.2);
  assert.equal(suggestTms(pair, r, 0.3, { step: 0.01, max: 0.12 }).items[0].over, true);
  // öneri uygulanınca: 0,14·2,970599 = 0,41588 s → Δt = 0,31588 ≥ 0,3
  up.ph.I1.tms = 0.14;
  const r2 = coordinatePair(pair, { Imax: 1000 }, 0.3);
  assert.equal(r2.cases[0].status, 'ok'); near(r2.cases[0].dt, 0.14 * 0.14 / (10 ** 0.02 - 1) - 0.1, 1e-12);
  // TD çarpanıyla (IEEE): TD = 5·TMS
  const ui = relay({ curve: 'IEEE-VI', Is: 100, tms: 1, mul: 'TD' });
  const ri = coordinatePair({ up: ui, down, conn: 'none' }, { Imax: 1000 }, 0.3);
  // VI, M = 10: 19,61/99 + 0,491 = 0,689081 s ; gerekli TMS = 0,4/0,689081 = 0,580484 → TD = 2,90242 → 2,91
  const si = suggestTms({ up: ui, down, conn: 'none' }, ri, 0.3, { step: 0.01 });
  assert.equal(si.items[0].param, 'TD'); near(si.items[0].raw, 5 * 0.4 / (19.61 / 99 + 0.491), 1e-9); assert.equal(si.items[0].value, 2.91);
  // sabit zamanlı I>: en küçük t> = 0,4 s
  const ud = relay({ mode: 'dt', Is: 100, t: 0.2 });
  const sd = suggestTms({ up: ud, down, conn: 'none' }, coordinatePair({ up: ud, down, conn: 'none' }, { Imax: 1000 }, 0.3), 0.3);
  assert.equal(sd.items[0].param, 't'); assert.equal(sd.items[0].value, 0.4);
  // I>> belirleyici → TMS ile sağlanamaz
  const ub = relay({ Is: 100, tms: 0.1, I2: { Is: 500, t: 0.05 } });
  const sb = suggestTms({ up: ub, down, conn: 'none' }, coordinatePair({ up: ub, down, conn: 'none' }, { Imax: 1000 }, 0.3), 0.3);
  assert.equal(sb.blocked.length, 1); assert.equal(sb.blocked[0].stage, 'I>>');
});

test('Dyn üzerinden koordinasyon: OG toprak kademesi AG toprak arızasında çalışmaz', () => {
  const up = relay({ U: 34.5, Is: 35, tms: 0.2, e: { mode: 'dt', Is: 1, t: 0.1 } });
  const down = relay({ U: 0.4, mode: 'dt', Is: 2000, t: 0.2 });
  const r = coordinatePair({ up, down, conn: 'Dyn' }, { Ie: 38490 }, 0.3);
  const c = r.cases[0];
  // OG faz akımı = 38490·0,4/34,5/√3 = 257,64 A ; M = 7,361 → 0,2·0,14/(7,361^0,02 − 1) = 0,6874 s ; I0> görmez
  near(c.Iup, 38490 * 0.4 / 34.5 / SQ3, 1e-9);
  assert.equal(c.IupE, 0); assert.equal(c.upStage, 'I>');
  near(c.tup, 0.2 * 0.14 / ((c.Iup / 35) ** 0.02 - 1), 1e-12);
  near(c.tup, 0.6874, 1e-4);
  assert.equal(c.status, 'ok');
  // alt cihaz (2000 A) açmıyor, üst cihaz da görmüyor (1500·0,4/34,5 = 17,4 A < 35 A): arıza kesilmez
  const r2 = coordinatePair({ up, down, conn: 'Dyn' }, { Imax: 1500 }, 0.3);
  assert.equal(r2.cases[0].status, 'bad'); assert.match(r2.cases[0].reason, /üst cihaz da bu akımda açmıyor/);
  assert.equal(r2.ok, false);
  // tanımsız bağlantıda faz-faz değerlendirilmez
  const r3 = coordinatePair({ up, down, conn: 'other' }, { Imin: 30000, IminType: '2F' }, 0.3);
  assert.equal(r3.cases[0].status, 'na'); assert.match(r3.cases[0].reason, /yalnız Dyn/);
});

test('trafo kontrolleri: mıknatıslanma noktasında açmama, ısıl dayanımdan önce açma', () => {
  const r1 = relay({ U: 34.5, Is: 35, tms: 0.2, I2: { Is: 600, t: 0.05 } });
  const tr = { ...newDevice('trafo'), name: 'TR', Sr: 1600, U1: 34.5, U2: 0.4, uk: 6, conn: 'Dyn', inrushK: 12, inrushT: 0.1, tk: 2 };
  const t = trafoChecks(tr, [r1, tr]);
  assert.equal(t.prot, r1);
  assert.equal(t.checks.length, 3);
  // ani akım 12·26,7757 = 321,31 A: M = 9,180 → 0,2·0,14/(9,180^0,02 − 1) = 0,6176 s > 0,1 s → UYGUN
  near(t.checks[0].tdev, 0.6176, 1e-4); assert.equal(t.checks[0].status, 'ok');
  // ısıl 446,26 A, 2 s: M = 12,75 → 0,5361 s ≤ 2 s ; Dyn faz-toprak 446,26/√3 = 257,65 A → 0,6874 s ≤ 2 s
  near(t.checks[1].tdev, 0.5361, 1e-4); assert.equal(t.checks[1].status, 'ok');
  near(t.checks[2].I, 446.261 / SQ3, 1e-3); assert.equal(t.checks[2].status, 'ok');
  // I>> ani akımın altında ayarlanırsa (300 A < 321 A, 0,05 s) → mıknatıslanmada açar: UYGUN DEĞİL
  r1.ph.I2.Is = 300;
  assert.equal(trafoChecks(tr, [r1, tr]).checks[0].status, 'bad');
  // OG koruması yoksa kontrol yapılmaz
  assert.equal(trafoChecks(tr, [tr]).prot, null);
});

test('örnek proje: tüm çiftler değerlendirilir', () => {
  const st = exampleState();
  const c = coordinate(st);
  assert.deepEqual(c.errors, []);
  assert.equal(c.pairs.length, 2);
  assert.equal(c.pairs[0].conn, 'Dyn');
  assert.ok(c.pairs.every((p) => p.ok === true), JSON.stringify(c.pairs.map((p) => p.cases.map((x) => [x.status, x.dt]))));
  assert.equal(c.trafos[0].checks.length, 3);
  assert.ok(c.trafos[0].checks.every((x) => x.status === 'ok'));
});
