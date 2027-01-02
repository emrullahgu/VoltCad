// İkinci denetçinin kablo / şalter seçimi bulguları. Beklenen değerler formülden elle bulundu (hesap yorumlarda), programdan alınmadı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computePanel, computeProject, sizeCircuits } from '../src/panel.js';
import { izCorrected } from '../src/ampacity.js';
import * as AMP from '../src/ampacity.js';
import { voltageDrop } from '../src/calc.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { protectionCheck, rcdSelectivity } from '../src/net/protection.js';
import { circuitPlan } from '../src/datagrid.js';

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const devre = (o) => ({ no: '1', desc: '', kind: 'diger', phase: '3F', P: 10, cos: 0.9, L: 10, curve: 'C', In: 0, ...o });
const boyut = (list, { checkOnly = false, ...settings } = {}) => dimensionProject({ list, source: null }, { settings, checkOnly });
const clone = (x) => JSON.parse(JSON.stringify(x));

test('boruda / kapalı kanalda (A, B) merdiven ya da tek sıra katsayısı kullanılmaz', () => {
  // B1, 4 mm² PVC, 3 yüklü: 28 A. 9 devre, B.52.17 satır 1: 0,50 → 14 A < 20 A
  const pn = { ...newPanel(), method: 'B1', groupMode: 'ladder', group: 9, circuits: [devre({ P: 15, cable: 'NYY 5x4', S: 4, In: 20 })] };
  const r = computePanel(pn).rows[0];
  near(r.kg, 0.5, 1e-9); near(r.IzC, 14); assert.equal(r.okIz, false);
  for (const method of ['A1', 'B1', 'B2']) for (const groupMode of ['layer', 'tray', 'ladder'])
    near(izCorrected(4, { ins: 'PVC', method, loaded: 3, ambient: 30, group: 9, groupMode }).kg, 0.5, 1e-9);
  // E yönteminde seçilen düzen geçerli kalır
  assert.ok(izCorrected(4, { ins: 'PVC', method: 'E', loaded: 3, ambient: 30, group: 9, groupMode: 'ladder' }).kg > 0.5);
});

test('negatif ya da sıfır devre sayısı paralel kabloyla geçerli sayıya dönmez', () => {
  for (const group of [-2, 0]) {
    const pn = { ...newPanel(), method: 'C', circuits: [devre({ P: 90, cable: '4x(5x50)', S: 50, n: 4, In: 200 })] };
    pn.group = group;
    const r = computePanel(pn).rows[0];
    if (group) { assert.deepEqual(r.izMiss, ['group']); assert.equal(r.okIz, null); } else assert.notEqual(r.okIz === true && r.kg === 1, true);
  }
});

test('elle girilen gömülü kg, paralel kablo eklenince "uygun" vermez; yeniden girilince verir', () => {
  const pn = { ...newPanel(), name: 'P', method: 'D2', group: 2, kgBuried: 0.75, ambient: 30, groundTemp: 20, circuits: [devre({ P: 350, L: 10, cable: 'N2XY 4x95', S: 95, In: 630 })] };
  const list = [pn], R = boyut(list, { scope: 'all' }), s = R.rows[0];
  assert.ok(s.to.n > 1);
  assert.equal(s.criteria.c1.status, 'unchecked');
  applyDimension({ list }, R);
  const r = computePanel(list[0]).rows[0];
  assert.ok(r.izMiss.includes('kgN')); assert.equal(r.okIz, null);
  // kg yeni sayı için yeniden girildi (başka değer): denetlenir
  const p2 = clone(list[0]); p2.kgBuried = 0.6;
  assert.ok(!computePanel(p2).rows[0].izMiss?.includes('kgN'));
  // aynı değer yeniden yazıldı
  const p3 = clone(list[0]); AMP.unmarkKg(p3.circuits[0], 0.75);
  assert.equal(p3.circuits[0].kgFor, undefined);
  assert.ok(!computePanel(p3).rows[0].izMiss?.includes('kgN'));
});

test('veri tablosunda kablo adıyla paralel sayısı artınca da kg sorulur, geri alma alanı kaldırır', () => {
  const list = [{ ...newPanel(), name: 'P', method: 'D2', group: 2, kgBuried: 0.75, circuits: [devre({ P: 60, cable: 'NYY 5x95', S: 95, In: 100 })] }];
  const p = circuitPlan({ list }, [{ key: 'x', row: { pi: 0, ci: 0 }, fields: { cable: { to: '3x(5x95)' } } }]);
  assert.equal(p.errors.length, 0);
  assert.match(JSON.stringify(p.patches), /"kgFor":\{"n":1,"kg":\[0\.75\]\}/);
});

test('elle girilen THDi3: şalter etkin akıma göre seçilir', () => {
  // Ib = 13000/(√3·400·0,94) = 19,96 A; I3/I1 = 0,45 → I1·√(1+0,45²) = 21,89 A; I3/Irms = 0,45 → 19,96/√(1−0,45²) = 22,35 A. 20 A yetmez, sonraki 25 A
  const pn = { ...newPanel(), name: 'P', method: 'C', circuits: [devre({ P: 13, cos: 0.94, L: 10, cable: 'NYY 5x16', S: 16, In: 0, thd3: 45 })] };
  const s = boyut([pn], { sizeDevice: true }).rows[0];
  assert.equal(s.In, 25);
  const e = boyut([{ ...clone(pn), circuits: [{ ...pn.circuits[0], In: 20 }] }], { sizeDevice: false }).rows[0];
  assert.equal(e.In, 20); assert.equal(e.criteria.c1.status, 'unchecked');
});

test('gereken kesit bulunamıyorsa kablo küçültülmez (PANO)', () => {
  const pn = { ...newPanel(), method: 'C', circuits: [devre({ P: 320, cos: 0.95, L: 5, cable: 'NYY 5x120', S: 120, In: 500 })] };
  assert.deepEqual(sizeCircuits(pn, false), []);
  assert.equal(pn.circuits[0].S, 120);
  // her girdi tamamken küçültme sürer
  const q = { ...newPanel(), method: 'C', circuits: [devre({ P: 5, L: 10, cable: 'NYY 5x35', S: 35, In: 16 })] };
  assert.equal(sizeCircuits(q, false).length, 1); assert.ok(q.circuits[0].S < 35);
});

test('gerilim düşümü hiçbir kesitle sağlanmıyorsa kablo küçültülmez (BOYUTLANDIR)', () => {
  const pn = { ...newPanel(), name: 'P', sys: 'TT', Ra: 10, limit: 1.5, method: 'C', circuits: [devre({ P: 25, L: 1100, cable: 'NYY 5x240', S: 240, In: 50, rcd: true, rcdIdn: 30 })] };
  // 240 mm² ile √3·40,1·(0,0818·0,9 + 0,088·0,44)/400 ≈ %1,9 > %1,5: en büyük kesit de yetmez
  const s = boyut([pn], { onlyIncrease: false, maxParallel: 1 }).rows[0];
  assert.ok(s.to.S * s.to.n >= 240, `${s.to.n}x${s.to.S}`);
  assert.equal(s.criteria.c4.status, 'bad');
});

test('besleme kablosu küçültülünce alt devre ölçüt dışında kalmaz', () => {
  // önce bütün ölçütler sağlanıyor: küçültme hiçbir devreyi "uygun değil" yapamaz
  const mk = () => [
    { ...newPanel(), name: 'ADP', Ze: 0.05, Ik3: 10, method: 'C', circuits: [devre({ P: 5, L: 10, cable: 'NYY 5x6', S: 6, In: 16 })] },
    { ...newPanel(), name: 'TP', parent: 'ADP', method: 'C', feeder: { cable: 'NYY 5x95', S: 95, L: 120, mat: 'Cu' }, circuits: [devre({ P: 45, L: 60, curve: 'C', cable: 'NYY 5x50', S: 50, In: 80 })] },
  ];
  const once = boyut(mk(), { checkOnly: true, onlyIncrease: true });
  const iyi = new Set(once.rows.filter((r) => r.ok && !r.changed).map((r) => `${r.pano}/${r.no}`));
  assert.ok(iyi.size > 0);
  for (const r of boyut(mk(), { onlyIncrease: false }).rows) if (iyi.has(`${r.pano}/${r.no}`)) assert.ok(r.ok, `${r.pano}/${r.no}`);
});

test('sınırda 230 V / 400 V yuvarlaması yanlış uyarı vermez, gerçek aşım uyarır', () => {
  // 22100/(√3·400) = 31,90 A ≤ 32 A; 22100/(3·230) = 32,03 A
  const mk = (P, x = {}) => ({ ...newPanel(), name: 'P', U: 400, U1: 230, ks: 1, mainIn: 32, circuits: [devre({ P, cos: 1, cable: 'NYY 5x10', S: 10, In: 32 })], ...x });
  assert.equal(computePanel(mk(22.1)).warnMain, false);
  assert.equal(computePanel(mk(22.3)).warnMain, true); // 32,19 A
  // besleme satırı da aynı yargıyı verir
  const ust = (P) => computeProject([{ ...newPanel(), name: 'A', ks: 1, circuits: [] }, mk(P, { name: 'T', parent: 'A', feeder: { cable: 'NYY 5x10', S: 10, L: 5, In: 32 } })], null).get('A').rows.find((r) => r.virtual);
  assert.equal(ust(22.1).warnIn, false); assert.equal(ust(22.3).warnIn, true);
  // tek fazlı yük: hat akımı P/230'dur, uyarı kalır
  const tek = computePanel(mk(0, { circuits: ['L1', 'L2', 'L3'].map((phase, i) => devre({ no: String(i + 1), phase, P: 22.1 / 3, cos: 1, cable: 'NYM 3x10', S: 10, In: 40 })) }));
  assert.equal(tek.warnMain, true);
});

test('KAK seçiciliği: ana KAK\'ı olmayan alt pano ve iki S tipi', () => {
  const alt = { ...newPanel(), name: 'TP', parent: 'ADP', circuits: [devre({ phase: 'L1', P: 2, cable: 'NYM 3x2,5', S: 2.5, In: 16, rcd: true, rcdIdn: 30 })] };
  const say = (ust) => protectionCheck({ list: [{ ...newPanel(), name: 'ADP', circuits: [], ...ust }, clone(alt)], source: null }).filter((x) => x.code === 'PROT.RCDSEL');
  const b = say({ mainRcd: 300, mainRcdS: false });
  assert.equal(b.length, 1); assert.match(b[0].text || b[0].message, /ADP/);
  assert.equal(say({ mainRcd: 300, mainRcdS: true }).length, 0);
  assert.equal(say({ mainRcd: '' }).length, 0);
  // S tipi seçicilik alttaki KAK'ın gecikmesiz olmasına dayanır
  assert.equal(rcdSelectivity({ IdN: 300, S: true }, { IdN: 100, S: true }).ok, false);
  assert.equal(rcdSelectivity({ IdN: 300, S: true }, { IdN: 100, S: false }).ok, true);
});

test('cos φ = 0 girilince 1 sayılmaz', () => {
  // √3·100·(0,08·0,1)·sin φ(=1) = 1,3856 V
  const r = voltageDrop({ phase: 3, U: 400, I: 100, cosphi: 0, L: 100, S: 50, x: 0.08 });
  near(r.dU, 1.3856, 0.001); near(r.P ?? 0, 0, 1e-6);
});

test('besleme Iz′: her uç kendi döşemesiyle, PANO ile BOYUTLANDIR aynı', () => {
  // üst uç E, 4 devre demet (0,65); alt uç B2, 3 devre demet (0,70): üst ucun katsayısı alt ucun B2 değeriyle çarpılmaz
  const list = [
    { ...newPanel(), name: 'ADP', method: 'E', group: 4, groupMode: 'bunch', Ze: 0.3, circuits: [] },
    { ...newPanel(), name: 'TP1', parent: 'ADP', method: 'B2', group: 3, groupMode: 'bunch', feeder: { cable: 'NYY 5x16', S: 16, L: 10, mat: 'Cu' }, circuits: [devre({ P: 20, cable: 'NYY 5x16', S: 16, In: 40 })] },
  ];
  // BOYUTLANDIR satırının yazdığı Iz, PANO'nun besleme satırındakiyle aynı
  for (const [a, b] of [['E', 'B2'], ['B2', 'E'], ['D2', 'C'], ['C', 'E']]) {
    const l = clone(list); l[0].method = a; l[1].method = b; l[0].kgBuried = 0.8; l[0].ambient = 35;
    const p = computeProject(clone(l), null).get('ADP').rows.find((r) => r.virtual);
    const s = boyut(l, { checkOnly: true }).rows.find((r) => r.virtual);
    if (s.to.S === 16 && s.to.n === 1) near(s.criteria.c1.Iz, p.IzC, 1e-6);
    else assert.fail(`${a}/${b}: kesit değişti`);
  }
});
