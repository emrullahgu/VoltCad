// Tam denetim 19 (1, 2, 3, 8, 9, 10, 14, 15, 19, 20): ark etiketi, KORUMA, bara kuvveti, OG kablo aralığı, örnek yük profili.
// Beklenen sayılar elle hesaptır (gerekçesi yanında), programdan alınmamıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { fmtNum } from '../src/i18n.js';
import { newPanel, computeProject } from '../src/panel.js';
import { DEFAULT_STATE, normalizeBusCfg, runArcStudy, studyBuses, arcCsv, resultRows, RESULT_COLS } from '../src/arcflash/study.js';
import { labelData, labelEntities, staleLabels, arcMarkText, arcMarkSet, arcValsText, arcValsSet } from '../src/arcflash/labels.js';
import { arcRulePack } from '../src/rules/arc.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { newDevice, exampleState, coordinate, coordinatePair, relayStages } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';
import { rateCable } from '../src/mvcable/iec60287.js';
import { cableStudyFindings } from '../src/rules/mvcable.js';
import { busbarForces } from '../src/busbar-calc.js';
import { SAMPLE_PROFILE, isSampleProfile } from '../src/net/txaging.js';
import SAMPLES from '../data/mvcable/ornek-kablolar-kurgusal.json' with { type: 'json' };
import { computeArc } from '../src/ext/arcflash.js';
import { txInput } from '../src/ext/thermeq.js';
import '../src/ext/mvprot.js';
import '../src/ext/busbar.js';

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} ≠ ${b}`);
const bus = (o = {}, un = 400) => Object.assign(normalizeBusCfg({ name: 'B1', Un_V: un, Ibf_kA: 25 }, 400), o);
const study = (b, set = {}, x = {}) => { const st = DEFAULT_STATE(); Object.assign(st.settings, { engineer: 'A. B.' }, set); st.buses = { 'M:1': b }; return runArcStudy({ state: st, ...x }); };
const label = (R) => labelData(R.buses[0], R.settings, { version: 'x', date: '2026-12-29' });
const prot = (src, id, o = {}) => ({ prot: { src, id, t_s: '', ratio: '', tOpen_s: '', ...o } });
const manual = (t_s) => ({ prot: { src: 'manual', id: '', t_s, ratio: '', tOpen_s: '' } });
const fuse = (o) => Object.assign(newDevice('fuse', 1), { id: 'f', name: 'F1', U: 0.4 }, o);
const blocked = (R, re) => { const L = label(R); assert.equal(L.ok, false); assert.match(L.reason, re); assert.ok(R.issues.some((i) => i.code === 'ARC.NOTIME' && i.severity === 'unchecked' && re.test(i.text)), R.issues.map((i) => i.text).join('|')); };

test('1: toplam açma eğrisi yoksa ya da akımı kapsamıyorsa etiket yok, eksik olan yazılır (KORUMA ve TCC)', () => {
  const lo = '1000;0.2\n20000;0.02', hi = '1000;0.8\n20000;0.08';
  blocked(study(bus(prot('mvprot', 'f')), {}, { mv: [fuse({ ptsMin: lo })] }), /toplam açma eğrisi girilmedi/);
  blocked(study(bus(prot('mvprot', 'f')), { capT: true }, { mv: [fuse({ ptsMin: lo })] }), /toplam açma eğrisi girilmedi/); // Ek B sınırı bilinmeyen süreyi örtmez
  blocked(study(bus(prot('mvprot', 'f')), { capT: true }, { mv: [fuse({ ptsMax: '1000;0.8\n5000;0.3' })] }), /eğri aralığı dışında/);
  // toplam açma eğrisi: log-log doğru, eğim = ln(0,8/0,08)/ln(20) = 0,76862; Iarc = 17,26 kA → 0,8·17,26^−0,76862 = 0,0896 s
  const R = study(bus(prot('mvprot', 'f')), {}, { mv: [fuse({ ptsMin: lo, ptsMax: hi })] }), w = R.buses[0].worst;
  near(w.T_ms / 1000, 0.8 * w.Iarc_kA ** -(Math.log(10) / Math.log(20)), 1e-6); assert.equal(label(R).ok, true);
  // en erken eğrideki yazım hatası toplam açmayı etkilemez
  assert.equal(label(study(bus(prot('mvprot', 'f')), {}, { mv: [fuse({ ptsMin: '1000 bozuk', ptsMax: hi })] })).ok, true);
  const tcc = (curves) => { const d = newTccDevice('FUSE', { In: 400, name: 'F2' }); d.curves = { ...d.curves, ...curves }; return d; };
  const a = tcc({ min: [[1000, 0.2], [20000, 0.02]], max: [] }), b = tcc({ min: [], max: [[1000, 0.8], [5000, 0.3]] });
  blocked(study(bus(prot('tcc', a.id)), {}, { tcc: [a] }), /F2: toplam açma eğrisi girilmedi/);
  near(study(bus(prot('tcc', b.id)), {}, { tcc: [b] }).buses[0].worst.T_ms, 300, 1e-6, 'son noktanın ötesinde son noktanın süresi (kısaltılmaz)');
});

test('1: röle ve kesici — eksik kademe, boş gerilim ve üreticiye özgü ısıl bölge etiket üretmez', () => {
  const r = Object.assign(newDevice('relay', 1), { id: 'r', name: 'R1', U: 0.4 });
  Object.assign(r.ph.I1, { mode: 'dt', Is: 50000, t: 0.2 }); Object.assign(r.ph.I2, { on: true, Is: '', t: 0.05 });
  blocked(study(bus(prot('mvprot', 'r', { tOpen_s: 0.05 })), { capT: true }, { mv: [r] }), /I>> akım ayarı geçersiz/);
  r.ph.I2.on = false; Object.assign(r.ph.I1, { Is: 1000 });
  assert.equal(label(study(bus(prot('mvprot', 'r', { tOpen_s: 0.05 })), {}, { mv: [r] })).ok, true);
  r.U = ''; blocked(study(bus(prot('mvprot', 'r', { tOpen_s: 0.05 })), {}, { mv: [r] }), /gerilim \(kV\) girilmedi/);
  // TM 1600 A, Ii = 10·In → 1,2·Ii = 19,2 kA > Iarc: süre ısıl bölgededir; Ii = 5 → 9,6 kA: ani bölge
  const tm = (Ii, x = {}) => Object.assign(newTccDevice('TM-60947', { In: 1600, name: 'Q1', settings: { Ir: 1, Ii } }), x), at = (d) => study(bus(prot('tcc', d.id)), {}, { tcc: [d] });
  blocked(at(tm(10)), /Q1: ısıl bölgedeki açma süresi üreticiye özgüdür/); assert.equal(label(at(tm(5))).ok, true);
  const d = tm(10); d.parametric.t6 = [5, 12]; assert.equal(label(at(d)).ok, true, 'üreticinin 6·Ir süresi girilmiş');
  // MCB C125 AG kesici, 1 kA ark: 2,55·In = 319 A ile 10·In = 1250 A arasında standart süre vermez
  const m = Object.assign(newDevice('lvcb', 1), { id: 'm', name: 'M1', In: 125 });
  const R = study(bus({ ...prot('mvprot', 'm'), Ibf_kA: 1.2 }), {}, { mv: [m] }); assert.equal(label(R).ok, false); assert.match(label(R).reason, /M1: ısıl bölgedeki/);
});

test('2: DGUV gerçek açma süresini alır, IEEE Ek B sınırını değil; açmayan koruma süre vermez', () => {
  const b = (x = {}) => bus({ ...manual(0.1), dguv: { kP: 0.3, kT: '', tk_s: '' }, ...x });
  for (const capT of [false, true]) {
    const R = study(b(), { dguv: true, capT, capT_s: 0.02 });
    // W = kP·√3·Un·Ik3·tk = 0,3·√3·400·25000·0,1 = 519,6 kJ
    near(R.buses[0].dguv.W_LB_kJ, 0.3 * Math.sqrt(3) * 400 * 25000 * 0.1 / 1000, 0.01); assert.equal(R.buses[0].dguv.pick, 'APC2');
    if (capT) near(R.buses[0].worst.T_ms, 20, 1e-9, 'IEEE sonucu kullanıcının sınırında kalır');
  }
  const r = Object.assign(newDevice('relay', 1), { id: 'r', name: 'R1', U: 0.4 }); Object.assign(r.ph.I1, { mode: 'dt', Is: 50000, t: 0.2 });
  const R = study(b(prot('mvprot', 'r', { tOpen_s: 0.05 })), { dguv: true, capT: true }, { mv: [r] });
  assert.equal(R.buses[0].dguv.ok, false); assert.ok(R.issues.some((i) => i.code === 'ARC.DGUV' && i.severity === 'unchecked'));
  // aynı neden, komşu yer: IEC TR 61641 beyan süresi (3 s) 2 s sınırıyla "uygun" sayılmaz
  const Q = study(b({ ...prot('mvprot', 'r', { tOpen_s: 0.05 }), iac: { Ip_kA: 50, t_s: 3, criteria: '' } }), { capT: true }, { mv: [r] });
  assert.ok(Q.issues.some((i) => i.code === 'ARC.IAC.T' && /açmıyor/.test(i.text)));
});

test('2: DGUV süresi en uzun ark senaryosundandır: azaltılmış ark akımında geç açan koruma "APC1 yeterli" vermez', () => {
  // Iarc tam 17,26 kA, azaltılmış 15,06 kA. Ani açma üst sınırı ikisinin ortasında: Ii·1600·(1 + tol) ≈ 16,2 kA → tam 0,05 s, azaltılmış L bölgesi (saniyeler)
  const d = newTccDevice('ETU-LSIG', { In: 1600, name: 'E1', settings: { Ir: 1, tr: 10, Isd: null, Ii: 1 } }); d.parametric.tol.I = [-0.1, 0.1]; d.device.settings.Ii = 16160 / 1600 / 1.1;
  const R = study(bus({ ...prot('tcc', d.id), dguv: { kP: 0.3, kT: '', tk_s: '' } }), { dguv: true }, { tcc: [d] }), g = R.buses[0].dguv, res = R.buses[0].rows[0].res;
  near(res.full.T_ms, 50, 1e-9); assert.ok(res.reduced.T_ms > 1000);
  near(g.W_LB_kJ, 0.3 * Math.sqrt(3) * 400 * 25 * res.reduced.T_ms / 1000, 0.01); assert.equal(g.pick, null); // 0,05 s ile 259,8 kJ: APC1 (158·(457,2/300)² = 367 kJ) yeterli görünürdü
  assert.ok(R.issues.some((i) => i.code === 'ARC.DGUV' && i.severity === 'warning'));
});

test('2: DGUV işletme modları — en büyük enerjili mod yazılır, akımı bilinmeyen mod varken sınıf yeterli sayılmaz', () => {
  const b = (I, x = {}) => ({ buses: new Map([['X', { Un: 400, Ik3: I, ...x }]]) }), r = Object.assign(newDevice('relay', 1), { id: 'r', name: 'R1', U: 0.4 });
  Object.assign(r.ph.I1, { mode: 'dt', Is: 1000, t: 0.45 }); Object.assign(r.ph.I2, { on: true, Is: 10000, t: 0 });
  const run = (gen) => { const st = DEFAULT_STATE(); Object.assign(st.settings, { engineer: 'A', dguv: true }); st.buses = { X: { ...bus(), Ibf_kA: '', Un_V: '', ...prot('mvprot', 'r', { tOpen_s: 0.05 }), dguv: { kP: 0.3, kT: '', tk_s: '' } } };
    return runArcStudy({ state: st, mv: [r], sc: { buses: [{ id: 'X', name: 'X', Un: 400 }], modes: [{ id: 'a', name: 'şebeke' }, { id: 'g', name: 'jeneratör' }], perMode: new Map([['a', { max: b(25000), min: b(22000) }], ['g', gen]]) } }).buses.find((x) => x.id === 'X'); };
  // şebeke: 0,3·√3·400·25000·0,05 = 259,8 kJ; jeneratör (6 kA, ani kademe görmez): 0,3·√3·400·6000·0,5 = 623,5 kJ → APC1 (367 kJ) yetmez, APC2 yeter
  const R = run({ max: b(6000), min: b(4000) }); near(R.dguv.W_LB_kJ, 623.54, 0.01); assert.equal(R.dguv.pick, 'APC2');
  const Q = run({ max: b(0, { infinite: true }), min: b(0, { infinite: true }) }); assert.equal(Q.dguv.ok, false); assert.match(Q.dguv.errors[0], /Ibf belirsiz/);
});

test('1: eğrideki geçersiz nokta son nokta sayılmaz, hesap çökmez', () => {
  const d = newTccDevice('FUSE', { In: 400, name: 'F2' }); d.curves.max = [[1000, 0.8], [5000, 0.3], [90000, 0], null];
  near(study(bus(prot('tcc', d.id)), {}, { tcc: [d] }).buses[0].worst.T_ms, 300, 1e-6);
});

test('3: çizimdeki etiketin bütün basılı güvenlik değerleri denetlenir; eski sürümün etiketi nedensiz eskimez', () => {
  const at = (D, T, o = {}) => study(bus({ D, ...manual(T), ...o })), doc = new CadDocument();
  const A = at(457.2, 0.1); doc.addEntities('etiket', labelEntities(label(A)));
  assert.deepEqual(staleLabels(doc, A), []);
  const B = at(600, 0.154); assert.equal(B.buses[0].worst.E_cal.toFixed(1), A.buses[0].worst.E_cal.toFixed(1), 'enerji aynı yuvarlanır');
  const s = staleLabels(doc, B); assert.equal(s.length, 1); assert.equal(s[0].severity, 'error');
  assert.deepEqual(s[0].diff.filter((d) => 'DAT'.includes(d.k)).map((d) => [d.k, d.was, d.now]), [['D', 457, 600], ['A', 992, 1299], ['T', 0.1, 0.154]]);
  for (const [o, sev] of [[{ approach: { limited_mm: 1000, restricted_mm: 300 } }, 'error'], [{ Un_V: 400 }, null]]) assert.equal(staleLabels(doc, at(457.2, 0.1, o))[0]?.severity ?? null, sev);
  // kısalan süre: etiket fazla gösterir → uyarı
  assert.equal(staleLabels(doc, at(457.2, 0.05))[0].severity, 'warning');
  // DXF: iki alan 255 karakterin altında; geri okununca aynı
  const e = [...doc.items.values()].map((i) => i.e).find((x) => x._arc), q = {};
  assert.ok(arcMarkText(e).length < 255 && arcValsText(e).length < 255);
  arcMarkSet(q, arcMarkText(e)); arcValsSet(q, arcValsText(e)); assert.deepEqual(q._arc, e._arc);
  // rc.7 etiketi öteki değerleri taşımaz: enerji aynıysa eskimiş sayılmaz, değişince sayılır
  delete e._arc.v; assert.equal(arcValsText(e), ''); assert.deepEqual(staleLabels(doc, B), []); assert.equal(staleLabels(doc, at(457.2, 0.2))[0].severity, 'error');
});

test('8: arızayı iki cihaz da kesmiyorsa çift uygun değildir; yedek koruma ancak süresi biliniyorsa yazılır', () => {
  const st = exampleState(), cb = st.devices[3], pin = st.pairs[cb.id], pair = () => coordinate(st).pairs.at(-1);
  pin.Ie = 50; // C63: 1,13·63 = 71 A altında açmaz; ana röle I> 2400 A, I0> kapalı
  let p = pair(); assert.equal(p.ok, false); assert.equal(p.cases[1].status, 'bad'); assert.match(p.cases[1].reason, /arıza akımı kesilmez/);
  const f = protFindings(coordinate(st)); assert.deepEqual(f.filter((x) => x.severity === 'error').map((x) => x.code), ['PROT.CLEAR']); assert.match(f[0].message, /50 A/);
  assert.equal(protFindings(coordinate(st), { report: true }).filter((x) => x.code === 'PROT.CLEAR').length, 1);
  // toprak kademesi 40 A, 0,4 s: arızayı üst cihaz keser
  Object.assign(st.devices[2].e.I1, { on: true, mode: 'dt', Is: 40, t: 0.4 });
  p = pair(); assert.equal(p.cases[1].status, 'na'); assert.equal(p.cases[1].tup, 0.4); assert.match(p.cases[1].reason, /yedek koruma/); assert.equal(p.ok, true);
  assert.equal(protFindings(coordinate(st)).filter((x) => /AG çıkış/.test(x.message)).length, 0);
  // kademesi eksik üst röle ve ilk noktasının altındaki sigorta: açtığı da açmadığı da bilinmez
  Object.assign(st.devices[2].e.I1, { Is: '' }); p = pair(); assert.equal(p.cases[1].status, 'na'); assert.equal(p.ok, null);
  assert.ok(protFindings(coordinate(st)).some((x) => x.severity === 'unchecked' && /AG çıkış, Ik1/.test(x.message)));
  const up = fuse({ ptsMax: '1000;5\n9000;0.5', ptsMin: '900;5\n8000;0.4' });
  assert.equal(coordinatePair({ up, down: { ...cb }, conn: 'none' }, { Imax: 6000, Ie: 50 }, 0).cases[1].unk, true);
});

test('8: çift açmasa da zincirin yukarısındaki cihaz arızayı kesiyorsa "kesilmez" denmez', () => {
  const st = exampleState(), [, , ana, cb] = st.devices, ara = structuredClone(ana); Object.assign(ara, { id: 'ara', name: 'ARA' });
  st.devices.splice(3, 0, ara); st.pairs.ara = { Imax: 6000 }; st.pairs[cb.id] = { Imax: 6000, Ie: 50 };
  const c = () => coordinate(st).pairs.at(-1).cases[1], kod = () => protFindings(coordinate(st)).filter((x) => x.code === 'PROT.CLEAR').length;
  assert.equal(c().status, 'bad'); assert.equal(kod(), 1); // hiçbirinde toprak kademesi yok; OG rölesi Dyn üzerinden 50·0,4/34,5/√3 = 0,33 A görür
  Object.assign(ana.e.I1, { on: true, mode: 'dt', Is: 40, t: 0.4 });
  assert.equal(c().status, 'na'); assert.equal(c().unk, undefined); assert.match(c().reason, /AG ana kesici rölesi 0,4 s içinde keser/); assert.equal(kod(), 0);
  ana.e.I1.Is = 60; assert.equal(c().status, 'bad'); // 50 A < 60 A
  ana.e.I1.Is = ''; assert.equal(c().unk, true); assert.equal(kod(), 0); // kademesi eksik: bilinmez
});

test('9: rölenin en büyük TMS değerini aşan öneri uygulanmaz; aralık dışı ayar "uygun" vermez', () => {
  const st = exampleState(), r = st.devices[2]; r.tmsMax = 0.02;
  // gerekli: t = 0,1 + 0,3 = 0,4 s; VI, M = 6000/2400 = 2,5 → 13,5/1,5 = 9 s → TMS = 0,0444 → 0,05 > 0,02
  let p = coordinate(st).pairs.at(-1); const it = p.sugg.items[0];
  assert.equal(it.value, 0.05); assert.equal(it.over, true); assert.equal(it.max, 0.02);
  assert.equal(p.ok, null); assert.match(p.cases[0].reason, /TMS = 0,3 rölenin ayar aralığı dışında \(— … 0,02\)/); // kayıtlı 0,3 de aralık dışı
  assert.ok(protFindings(coordinate(st)).some((x) => x.code === 'PROT.INPUT' && /ayar aralığı dışında/.test(x.message)));
  r.ph.I1.tms = 0.02; p = coordinate(st).pairs.at(-1); assert.equal(p.ok, false); // 9·0,02 = 0,18 s; 0,18 − 0,1 = 0,08 s < 0,3 s
  const x = protFindings(coordinate(st)).find((q) => q.code === 'PROT.CTI' && /AG çıkış/.test(q.message)); assert.match(x.message, /gereken I> TMS = 0,05, rölenin en büyük değeri 0,02/);
  r.tmsMax = 1; r.tmsMin = 0.05; assert.equal(relayStages(r).range.length, 1); assert.equal(coordinate(st).pairs.at(-1).ok, null, 'en küçük ayar 0,05 yeterli olabilir: aykırılık kesin değil');
  r.ph.I1.tms = 0.3; assert.equal(coordinate(st).pairs.at(-1).ok, true); assert.equal(relayStages(r).range.length, 0);
});

test('14: kablo / boru çapından küçük eksen aralığı hatadır; boş alan bitişik demektir', () => {
  const { id, name, ...c } = SAMPLES.cables.find((x) => x.id === 'ornek-12-20-cu-95'); void id; void name;
  const touch = rateCable(c, {}); near(touch.geom.De, 31.8, 0.05); assert.equal(touch.ok, true); assert.equal(rateCable(c, { s: '' }).I, touch.I);
  for (const formation of ['trefoil', 'flat']) { const r = rateCable(c, { s: 5, formation }); assert.equal(r.ok, false); assert.match(r.errors.join(), /s = 5 mm olanaksız: kablo dış çapından \(31\.8 mm\) küçük/); }
  assert.equal(rateCable(c, { s: 31.8 }).I, touch.I); assert.equal(rateCable(c, { s: 70 }).ok, true);
  const duct = { install: 'duct', ductDi: 50, ductDo: 63 };
  assert.match(rateCable(c, { ...duct, s: 50 }).errors.join(), /boru dış çapından \(63\.0 mm\) küçük/); assert.equal(rateCable(c, { ...duct, s: 63 }).ok, true);
  assert.match(rateCable(c, { install: 'duct', s: 40 }).errors.join(), /Boru çapı girilmedi/);
  const f = cableStudyFindings({ studies: [{ id: 'a', name: 'E1', cable: c, inst: { s: 5 }, Iload: 300 }] });
  assert.deepEqual(f.map((x) => x.severity), ['unchecked']); assert.match(f[0].message, /s = 5 mm olanaksız/);
});

test('19, 20: DC bara AC alanları boşken kaybolmaz; ARKCSV DC sonucunu yöntemiyle yazar', () => {
  const b = bus({ Ibf_kA: '', D: 457.2, dc: { on: true, V: 600, Ibf_kA: 10, T_s: 0.2, box: true, boxFactor: 3 } }, ''), R = study(b);
  // Doan: Iarc = 5 kA; E = 0,01·600·5·0,2/45,72² ·3 … = 0,01·V·Iarc[A]·t/D²[cm] = 0,01·600·5000·0,2/45,72² = 2,870; ×3 = 8,611 cal/cm²
  near(R.buses[0].dc.E_cal, 3 * 0.01 * 600 * 5000 * 0.2 / 45.72 ** 2, 1e-6);
  const row = resultRows(R)[0]; assert.equal(row.length, RESULT_COLS.length);
  assert.deepEqual([row[0], row[1], row[3], row[4], row[7], row[10], row[11], row[13]], ['B1', 'DC', '600', '10,000', '200,0', '8,61', '1225', 'Doan ×3']);
  assert.match(arcCsv(R), /"B1";"DC".*"8,61";"1225";"";"Doan ×3"/);
  b.dc.T_s = ''; const Q = study(b); assert.equal(Q.buses.length, 1); assert.ok(Q.issues.some((i) => i.code === 'ARC.DC' && i.severity === 'unchecked'));
  // AC elle bara: boş Ibf / Un barayı düşürmez, eksik olan yazılır; Un için 400 V varsayılmaz
  assert.equal(studyBuses(null, { buses: { 'M:1': bus({ Ibf_kA: '' }) } }).length, 1);
  assert.deepEqual(study(bus({ Ibf_kA: '' })).issues.map((i) => [i.code, i.severity]), [['ARC.NOSC', 'unchecked']]);
  const U = study(bus(manual(0.1), '')); assert.match(U.issues[0].text, /Un girilmedi/); assert.equal(label(U).ok, false);
  const st = DEFAULT_STATE(); st.buses = { 'M:1': bus({ Ibf_kA: '' }) }; const pack = arcRulePack(() => runArcStudy({ state: st }));
  assert.equal(pack.rules[0].check({}, {})[0].code, 'ARC.NOSC');
});

// ---------------------------------------------------------------- pencereler
let open = null, files = [];
function pencere(P) {
  installDom();
  const calc = new El('div'); calc.id = 'tab-calc'; document.body.append(calc);
  const dlg = new El('div'); dlg.id = 'dlg'; document.body.append(dlg);
  globalThis.DOMParser = class { parseFromString() { return { documentElement: new El('svg') }; } }; document.importNode = (n) => n;
  const doc = new CadDocument(); files = [];
  const H = { h, $: (q) => document.querySelector(q), fmt: fmtNum, toast() {}, modelDoc: doc, doc, project: () => P, saveProject() {}, saveBlob: async (n, d) => { files.push(String(d)); }, unitMm: () => 1,
    openDlg: (fn) => new Promise((res) => { const f = new El('form'); dlg.replaceChildren(f); fn(f, res, () => {}); open = f; }), renderer: { request() {} }, app: { fileName: 'x', message() {} }, editor: { run() {} } };
  setHost(H); return H;
}
const act = (k) => registry.actions[k] ?? registry.actions.get?.(k);
const fld = (k, r = open) => r.querySelectorAll('input').concat(r.querySelectorAll('select')).find((i) => i.getAttribute('data-k') === k);
const olay = (el, k) => { let r; for (const f of el.ls[k] || []) r = f({ target: el, stopPropagation() {} }); return r; };
const yaz = (el, v) => { el.value = String(v); olay(el, 'change'); };

test('10: BARAKUVVET — görünen ip alanı hesabın kullandığı alandır (yeniden açma, tür değişimi, dışarıdan değişen kayıt)', () => {
  const P = { cur: 0, ext: { busbar: { panels: { ADP: { phases: 2, ipFrom: 'manual', barFrom: 'manual', ip2: 30, Fsupport: 100000 } } } }, list: [{ ...newPanel(), name: 'ADP' }], source: null };
  pencere(P); act('busbarforce')();
  const S = P.ext.busbar.panels.ADP, verdict = () => open.querySelectorAll('div').find((d) => d.getAttribute('data-bb') === 'verdict')?.textContent ?? '';
  assert.match(verdict(), /^UYGUN — .*110,9/); assert.equal(fld('ip2').value, '30');
  yaz(fld('phases'), 3); assert.equal(fld('ip2'), undefined); assert.equal(fld('ip').value, ''); assert.equal(verdict(), '', 'ip3 girilmedi: yargı yok');
  yaz(fld('ip'), 60); assert.equal(S.ip, 60); assert.equal(S.ip2, 30);
  yaz(fld('phases'), 2); assert.equal(fld('ip2').value, '30'); yaz(fld('ip2'), 60);
  // F ∝ ip²: 110,93·(60/30)² = 443,7 N/mm² > q·Rp0,2
  assert.match(verdict(), /^UYGUN DEĞİL — .*443,7/); near(busbarForces({ ...S }).sigmaTot, 443.7, 0.1);
  // geri alma / öteki pencere kaydı değiştirdi: sonraki değişiklikte bütün alanlar kayıttan kurulur
  S.ip2 = 30; yaz(fld('kappa'), 1.8); assert.equal(fld('ip2').value, '30'); assert.match(verdict(), /110,9/);
  setHost(null);
});

test('9: KORUMA penceresinde aralık dışı önerinin "Uygula" düğmesi yok', () => {
  const st = exampleState(); st.devices[2].tmsMax = 0.02; const P = { cur: 0, ext: { mvprot: st }, list: [], source: null };
  pencere(P); act('mvprot')();
  const id = st.devices[2].id, has = (a) => open.querySelectorAll('button').concat(open.querySelectorAll('span')).filter((b) => (b.getAttribute(a) || '').startsWith(id)).length;
  assert.equal(has('data-apply'), 0); assert.equal(has('data-over'), 1); assert.match(open.textContent, /CTI sağlanamaz/);
  st.devices[2].ph.I1.tms = 0.05; act('mvprot')(); // önceki sürümde uygulanmış aralık dışı değer: yeşil "uygulanmış" yazılmaz
  assert.equal(has('data-over'), 1); assert.doesNotMatch(open.textContent, /uygulanmış/);
  setHost(null);
});

test('15: örnek yük profili tepe yüke ölçeklenince de örnektir (pencere, CSV, kural)', async () => {
  assert.equal(isSampleProfile(SAMPLE_PROFILE), true); assert.equal(isSampleProfile(SAMPLE_PROFILE.map((v) => v * 0.8)), true);
  assert.equal(isSampleProfile(SAMPLE_PROFILE.map((v, i) => (i < 3 ? 0.3 : v))), true, 'üç saati değişmiş örnek'); assert.equal(isSampleProfile(Array(24).fill(0.9)), false); assert.equal(isSampleProfile([]), false); assert.equal(isSampleProfile(Array(24).fill(0)), false);
  const tx = { enabled: true, useSource: false, Sr: 1000, peakKVA: 1000, input: { profile: SAMPLE_PROFILE.slice(), ambient: 20, params: { cooling: 'ONAN', R: 5, dThetaOr: 60, dThetaHr: '', H: 1.1, gr: 20 }, paper: 'normal', trafoClass: 'dist', loading: 'normal', Dt: 1 } };
  const P = { cur: 0, ext: { thermeq: { studies: [], active: 0, report: false, tx } }, list: [newPanel()], source: null }, H = pencere(P);
  const { evaluate } = await import('../src/rules.js'), kod = () => evaluate({ doc: null, project: P }).findings.filter((f) => f.code === 'TRAFO.ISIL').map((f) => [f.severity, f.message]);
  assert.equal(txInput(tx)._sample, true); assert.deepEqual(kod().map((x) => x[0]), ['unchecked']); assert.match(kod()[0][1], /profil/);
  act('trafoyaslanma')(); const sum = () => open.querySelectorAll('table').find((t) => t.getAttribute('data-tx') === 'sum').textContent;
  assert.equal(sum().split('✓').length - 1, 1, 'yalnız tepe yükten bilinen K sınırı'); assert.match(open.textContent, /yaşlanma kontrol edilemedi: günlük yük profili/);
  await olay(open.querySelectorAll('button').find((b) => b.textContent === 'CSV'), 'click'); assert.match(files[0], /yaşlanma kontrol edilemedi/);
  // tepe yük 1600 kVA: K = 1,6 > 1,5 (Tablo 4, dağıtım trafosu) profil bilinmese de kesindir
  const e = P.ext.thermeq.tx; e.peakKVA = 1600; assert.deepEqual(kod().map((x) => x[0]).sort(), ['error', 'unchecked'].map((s) => (s === 'error' ? 'warning' : s)).sort());
  e.peakKVA = 1000; e.input.profile = SAMPLE_PROFILE.map((v, i) => (i % 2 ? v : v * 0.7)); assert.deepEqual(kod().filter((x) => x[0] !== 'info'), [], 'kullanıcının profili yargı verir');
  void H; setHost(null);
});

test('19: ARKPARLAMA — elle DC barada AC alanı boşaltılınca kart kalır, istenirse silinir', () => {
  const P = { cur: 0, ext: { arcflash: { ...DEFAULT_STATE(), buses: { 'M:1': bus({ dc: { on: true, V: 600, Ibf_kA: 10, T_s: 0.2, box: true, boxFactor: 3 } }) } } }, list: [], source: null };
  pencere(P); act('arcflash')();
  yaz(fld('Ibf_kA'), ''); assert.equal(P.ext.arcflash.buses['M:1'].Ibf_kA, ''); assert.match(open.textContent, /DC: 8,61 cal\/cm²/); assert.equal(computeArc().R.buses.length, 1);
  olay(open.querySelectorAll('button').find((b) => b.getAttribute('data-act') === 'busdel'), 'click'); assert.deepEqual(P.ext.arcflash.buses, {});
  setHost(null);
});
