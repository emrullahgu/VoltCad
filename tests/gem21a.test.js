// Kablo ve şalter seçimi: ikinci denetçinin gerilim_kesit bulguları ve aynı türden onarımlar (gem21a)
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computePanel, computeProject, sizeCircuits, panelCsv } from '../src/panel.js';
import { izCorrected, markKg } from '../src/ampacity.js';
import { voltageDrop } from '../src/calc.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { protectionCheck, rcdSelectivity } from '../src/net/protection.js';
import { circuitPlan } from '../src/datagrid.js';
import { cableSize } from '../src/agent/tools/elec-size.js';

const pano = (o = {}, c = []) => ({ ...newPanel(), name: 'ADP', ...o, circuits: c });
const devre = (o) => ({ no: '1', desc: 'd', kind: 'diger', phase: '3F', cos: 0.9, L: 10, curve: 'C', ...o });
const boy = (list, settings = {}) => dimensionProject({ list, source: null }, { settings });
const ilk = (R) => R.rows[0];
const yakin = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m ?? ''} ${a} ≠ ${b}`);

test('1: boruda / kanalda (A, B) tek sıra düzeni seçilse de kg demet satırıdır', () => {
  for (const method of ['A1', 'B1', 'B2']) for (const groupMode of ['layer', 'tray', 'ladder']) {
    const o = { ins: 'PVC', method, loaded: 3, ambient: 30, group: 9 };
    const a = izCorrected(4, { ...o, groupMode }), b = izCorrected(4, { ...o, groupMode: 'bunch' });
    assert.equal(a.kg, b.kg, `${method} ${groupMode}`);
    assert.equal(a.kg, 0.5);
  }
  const pn = pano({ method: 'B1', groupMode: 'ladder', group: 9 }, [devre({ P: 15, S: 4, cable: 'NYY 5x4', In: 20 })]);
  const r = computePanel(pn).rows[0];
  yakin(r.IzC, 14, 0.01); // 28 · 0,50
  assert.equal(r.okIz, false);
  assert.equal(ilk(boy([pn])).criteria.c1.status === 'bad' || ilk(boy([pn])).to.S > 4, true);
});

test('1: havada tek sıra düzenleri (E, F, C) değişmez', () => {
  assert.ok(izCorrected(16, { ins: 'PVC', method: 'E', loaded: 3, ambient: 30, group: 9, groupMode: 'ladder' }).kg > 0.5);
});

test('2: paralel kablo eklenince elle girilen kg (B.52.18/19) yeni sayı için doğrulanmış sayılmaz', () => {
  const pn = pano({ method: 'D2', group: 2, kgBuried: 0.75 }, [devre({ P: 350, S: 95, cable: 'N2XY 4x95', In: 630 })]);
  const R = boy([pn]), r = ilk(R);
  assert.ok(r.to.n > 1);
  assert.equal(r.criteria.c1.status, 'unchecked');
  assert.notEqual(r.status, 'ok');
  applyDimension({ list: [pn], source: null }, R);
  const p = computePanel(pn).rows[0];
  assert.deepEqual(p.izMiss, ['kgN']);
  assert.notEqual(p.okIz, true);
  // yeniden çalıştırma ve kayıt / açma unutturmaz
  const pn2 = JSON.parse(JSON.stringify(pn));
  assert.equal(ilk(boy([pn2])).criteria.c1.status, 'unchecked');
  // yeni katsayı girilince denetim döner
  pn2.kgBuried = 0.6;
  assert.ok(!computePanel(pn2).rows[0].izMiss?.length);
});

test('2: kg girildiğinde paralel kablolar zaten varsa uyarı yoktur', () => {
  const pn = pano({ method: 'D2', group: 2, kgBuried: 0.75 }, [devre({ P: 200, S: 150, n: 2, cable: '2x(N2XY 4x150)', In: 400 })]);
  assert.ok(!computePanel(pn).rows[0].izMiss?.length);
  const c = {}; markKg(c, [pano({ method: 'C', kgBuried: 0.75 })], 1);
  assert.deepEqual(c.kgFor, { n: 1, kg: [0.75] }); // gömülü değil ama döşeme sonradan gömülü seçilebilir
});

test('2: DEVRELER listesinde paralel sayısı artınca da kg yeniden istenir', () => {
  const pn = pano({ method: 'D2', group: 2, kgBuried: 0.75 }, [devre({ P: 200, S: 150, cable: 'N2XY 4x150', In: 400 })]);
  const plan = circuitPlan({ list: [pn] }, [{ key: 'k', row: { pi: 0, ci: 0 }, fields: { cable: { to: '2x(N2XY 4x150)' } } }]);
  assert.equal(plan.errors.length, 0);
  assert.match(JSON.stringify(plan), /kgFor/);
});

test('3: HARMONIK satırı olmadan girilen THDi3 ile şalter etkin akımdan küçük seçilmez', () => {
  const pn = pano({}, [devre({ P: 13, cos: 0.94, S: 6, cable: 'NYY 5x6', In: 0, thd3: 45 })]);
  const r = ilk(boy([pn], { sizeDevice: true }));
  const Irms = (13000 / (Math.sqrt(3) * 400 * 0.94)) * Math.hypot(1, 0.45); // 21,9 A
  assert.ok(Irms > 20);
  assert.equal(r.In, 25);
  // şalter değiştirilmiyorsa "uygun" denmez, bilinmediği söylenir
  const e = ilk(boy([pano({}, [devre({ P: 13, cos: 0.94, S: 6, cable: 'NYY 5x6', In: 20, thd3: 45 })])], { sizeDevice: false }));
  assert.equal(e.In, 20);
  assert.equal(e.criteria.c1.status, 'unchecked');
  // THDi3 yokken şalter değişmez
  assert.equal(ilk(boy([pano({}, [devre({ P: 13, cos: 0.94, S: 6, cable: 'NYY 5x6', In: 20 })])])).criteria.c1.status, 'ok');
});

test('4: hiçbir kesit akımı taşımıyorsa KESİT düğmesi kabloyu küçültmez', () => {
  const pn = pano({ method: 'C' }, [devre({ P: 320, cos: 0.95, L: 5, S: 120, cable: 'NYY 5x120', In: 500 })]);
  sizeCircuits(pn, false);
  assert.ok(+pn.circuits[0].S >= 120, `S = ${pn.circuits[0].S}`);
  // boyu girilmemiş devre de küçülmez (gerilim düşümü bilinmiyor)
  const q = pano({ method: 'C' }, [devre({ P: 5, L: 0, S: 16, cable: 'NYY 5x16', In: 16 })]);
  sizeCircuits(q, false);
  assert.equal(+q.circuits[0].S, 16);
  // eksiksiz devrede küçültme sürer
  const k = pano({ method: 'C' }, [devre({ P: 5, L: 5, S: 16, cable: 'NYY 5x16', In: 16 })]);
  sizeCircuits(k, false);
  assert.ok(+k.circuits[0].S < 16);
});

test('4: kablo kesiti aracı sağlanamayan ölçütte kesit önermez', () => {
  const r = cableSize({ P_kW: 320, cos_phi: 0.95, L_m: 5, In_A: 500, phase: '3F' });
  assert.equal(r.S_ampacity_mm2, null);
  assert.equal(r.S_recommended_mm2, null);
});

test('5: bir ölçüt hiçbir kesitle sağlanmıyorsa kablo bugünkünden küçük seçilmez', () => {
  const pn = pano({ sys: 'TT', Ra: 10, method: 'C', limit: 1.5 }, [devre({ P: 25, L: 1100, S: 240, cable: 'NYY 5x240', In: 50, rcd: true, rcdIdn: 30 })]);
  const r = ilk(boy([pn], { onlyIncrease: false, maxParallel: 1 }));
  assert.equal(r.criteria.c4.status, 'bad');
  assert.ok(r.to.S * r.to.n >= 240, `${r.to.n}x${r.to.S}`);
});

test('7: dengeli yükte şalter sınırında yuvarlama farkı uyarı vermez, gerçek aşım verir', () => {
  const pn = (P, mainIn = 32) => pano({ U: 400, U1: 230, ks: 1, mainIn }, [devre({ P, cos: 1, S: 10, cable: 'NYY 5x10', In: 32 })]);
  assert.equal(computePanel(pn(22.1)).warnMain, false); // 31,90 A
  assert.equal(computePanel(pn(22.3)).warnMain, true); // 32,19 A
  // dengesiz yükte en yüklü faz (P / 230) geçerlidir: 7,37 kW → 32,04 A
  const tek = pano({ U: 400, U1: 230, ks: 1, mainIn: 32 }, [devre({ phase: 'L1', P: 7.37, cos: 1, S: 10, cable: 'NYM 3x10', In: 40 })]);
  assert.equal(computePanel(tek).warnMain, true);
  // üst panodaki besleme satırı ve BOYUTLANDIR aynı yargıyı verir
  for (const [P, kotu] of [[22.1, false], [22.3, true]]) {
    const alt = { ...pn(P), name: 'TP', parent: 'ADP', feeder: { cable: 'NYY 5x10', S: 10, L: 10, In: 32 } }, ust = pano({ ks: 1 }, []);
    const v = computeProject([ust, alt], null).get('ADP').rows.find((x) => x.virtual);
    assert.equal(!!v.warnIn, kotu, `PANO ${P}`);
    const b = boy([ust, alt]).rows.find((x) => x.virtual);
    assert.equal(b.criteria.c1.status === 'bad', kotu, `BOYUTLANDIR ${P}`);
  }
});

test('8: ana KAK\'ı olmayan tali panonun devreleri üstteki ana KAK ile sınanır', () => {
  const list = (S) => [
    pano({ mainRcd: 300, mainRcdS: S }, []),
    { ...pano({}, [devre({ no: '1', phase: 'L1', kind: 'priz', P: 1, S: 2.5, cable: 'NYM 3x2,5', In: 16, rcd: true, rcdIdn: 30 }), devre({ no: '2', phase: 'L2', kind: 'priz', P: 1, S: 2.5, cable: 'NYM 3x2,5', In: 16, rcd: true, rcdIdn: 30 })]), name: 'TP-1', parent: 'ADP', feeder: { cable: 'NYY 5x10', S: 10, L: 10 } },
  ];
  const bul = (l) => (protectionCheck({ list: l, source: null }).issues ?? protectionCheck({ list: l, source: null })).filter((x) => x.code === 'PROT.RCDSEL');
  const u = bul(list(false));
  assert.equal(u.length, 1); // devre başına değil, pano başına bir ileti
  assert.match(u[0].message, /TP-1.*ADP.*1, 2/);
  assert.equal(bul(list(true)).length, 0);
});

test('8: arka arkaya iki S tipi KAK seçici değildir', () => {
  assert.equal(rcdSelectivity({ IdN: 300, S: true }, { IdN: 100, S: true }).ok, false);
  assert.equal(rcdSelectivity({ IdN: 300, S: true }, { IdN: 100, S: false }).ok, true);
  assert.equal(rcdSelectivity({ IdN: 300, S: true }, { IdN: 30, S: false }).ok, true);
});

test('9: geçersiz gruplama sayısı paralel kabloyla geçerli sayıya dönmez', () => {
  for (const group of [-2, -1, 0.5, 2.5]) {
    const pn = pano({ group, method: 'C' }, [devre({ P: 100, S: 50, n: 4, cable: '4x(NYY 5x50)', In: 200 })]);
    const r = computePanel(pn).rows[0];
    assert.deepEqual(r.izMiss, ['group'], String(group));
    assert.equal(r.okIz, null);
    assert.notEqual(ilk(boy([pn])).criteria.c1.status, 'ok');
  }
});

test('10: cosφ = 0 yalnız tepkin düşümü verir', () => {
  const a = voltageDrop({ phase: 3, U: 400, I: 100, cosphi: 0, L: 100, S: 50, x: 0.08 });
  yakin(a.dU, Math.sqrt(3) * 100 * 0.08 * 0.1, 1e-6);
  yakin(a.P ?? 0, 0, 1e-9);
  const bos = voltageDrop({ phase: 3, U: 400, I: 100, cosphi: '', L: 100, S: 50, x: 0.08 }), bir = voltageDrop({ phase: 3, U: 400, I: 100, cosphi: 1, L: 100, S: 50, x: 0.08 });
  yakin(bos.dU, bir.dU, 1e-9);
});

test('besleme: her uç kendi döşeme yöntemiyle; PANO ve BOYUTLANDIR aynı Iz′', () => {
  for (const [m1, m2] of [['E', 'B2'], ['B2', 'E'], ['C', 'E'], ['E', 'C']]) for (const [g1, g2] of [[6, 2], [2, 6]]) {
    const ust = pano({ method: m1, group: g1, groupMode: m1 === 'E' ? 'ladder' : 'bunch', ks: 1 }, []);
    const alt = { ...pano({ method: m2, group: g2, groupMode: m2 === 'E' ? 'ladder' : 'bunch', ks: 1 }, [devre({ P: 10, S: 6, cable: 'NYY 5x6', In: 20 })]), name: 'TP', parent: 'ADP', feeder: { cable: 'NYY 5x35', S: 35, L: 10, In: 32 } };
    const p = computeProject([ust, alt], null).get('ADP').rows.find((x) => x.virtual), b = boy([ust, alt]).rows.find((x) => x.virtual);
    assert.equal(b.to.S, 35);
    yakin(b.criteria.c1.Iz, p.IzC, 1e-6, `${m1}/${m2} ${g1}/${g2}`);
  }
});

test('küçültme, önce sağlanan devreyi çözümsüz bırakmaz', () => {
  const motor = (no, P, cos, S, L) => devre({ no, kind: 'motor', P, eta: 0.9, cos, kst: 6.5, L, S, cable: `NYY 4x${S}`, curve: 'D', In: 0 });
  const ust = pano({ name: 'AGP', supply: 'trafo', ks: 0.8, Icn: 25, mainKind: 'MCCB' }, [motor('1', 30, 0.86, 35, 45)]);
  const alt = { ...pano({ supply: 'trafo', ks: 0.75, Icn: 25, mainKind: 'MCCB' }, [motor('1', 45, 0.87, 70, 30), motor('2', 15, 0.85, 16, 40), motor('3', 7.5, 0.83, 10, 55)]), name: 'MCC', parent: 'AGP', feeder: { cable: 'NYY 4x150+70', L: 60, S: 150, Spe: 70, mat: 'Cu', method: 'E' } };
  const source = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
  const calis = (o) => dimensionProject({ list: structuredClone([{ ...ust, name: 'AGP', feeder: { cable: '2x(4x185)', L: 20, S: 185, Spe: 95, n: 2, mat: 'Cu', method: 'E' } }, alt]), source }, { settings: o });
  const once = calis({}), sonra = calis({ onlyIncrease: false });
  assert.ok(once.rows.every((x) => x.status !== 'bad'));
  assert.deepEqual(sonra.rows.filter((x) => x.status === 'bad').map((x) => `${x.pano}/${x.no}`), []);
  assert.ok(sonra.converged);
});

test('CSV döşeme düzenini hesabın kullandığı gibi yazar', () => {
  const pn = (groupMode) => pano({ method: 'B1', groupMode, group: 4 }, [devre({ P: 5, S: 6, cable: 'NYY 5x6', In: 16 })]);
  const a = pn('ladder'), b = pn('bunch');
  assert.equal(panelCsv(a), panelCsv(b));
});
