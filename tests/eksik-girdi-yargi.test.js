// Eksik kablo / bara kanalı verisi ve girilmemiş motor kst değeri: arıza simülasyonu, ark parlaması, harmonik akış,
// dengesiz akış ve pano cetveli "uygun" diyemez; kabul edilen değer adıyla bildirilir. Örnek ağ KURGUSALDIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, rowIssues } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { simulateFault, scanFaults, faultCsv, scanCsv } from '../src/net/faultsim.js';
import { runArcStudy, normalizeState, iacCheck, arcCsv, defaultBusCfg } from '../src/arcflash/study.js';
import { runHarmonicStudy } from '../src/net/harmflow.js';
import { harmflowCsv, harmflowReport } from '../src/net/harmreport.js';
import { harmflowFindings } from '../src/rules/harmflow.js';
import { runUnbalanced } from '../src/net/unbalrun.js';
import { unbalCsv } from '../src/net/unbal.js';
import { normalizeBuswayType, buswayFromRecord, buswayCheck, buswayXKnown, SAMPLE_TYPES } from '../src/net/busway.js';
import { buswayXUnknown } from '../src/net/eksikboy.js';
import { sizeGenerator, motorAssumed } from '../src/net/sources.js';
import { runDynamicStart, motorDynCsv } from '../src/net/motordyn.js';
import { runFlicker, normalizeFlkSettings, flickerCsv } from '../src/net/flicker.js';
import { flickerRows } from '../src/ext/motordyn.js';

const src = { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, Skq: 500 };
const proje = ({ kok = 20, tali = 30, kst, bw } = {}) => {
  const AP = { ...newPanel(), name: 'AP', supply: 'trafo', mainIn: 400, mainKind: 'MCCB', feeder: { cable: 'NYY', L: kok, S: 240, mat: 'Cu' }, circuits: [{ no: 1, desc: 'Motor', kind: 'motor', phase: '3F', P: 15, cos: 0.85, eta: 0.9, kst, L: 25, S: 6, cable: 'NYY', In: 32, curve: 'D', start: 'DOL' }] };
  const TP = { ...newPanel(), name: 'TP', parent: 'AP', feeder: bw ? { L: tali, busway: bw } : { cable: 'NYY', L: tali, S: 35, mat: 'Cu' }, circuits: [{ no: 1, desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.95, L: 15, S: 2.5, cable: 'NYM', In: 16, curve: 'B' }] };
  const list = [AP, TP], project = { list, source: src };
  return { list, project, M: buildNetModel({ project, net: null }) };
};
const { X: _x, ...XSIZ } = SAMPLE_TYPES[1];

test('arıza simülasyonu: eksik besleme boyunda seçicilik ve temizleme kontrol edilemedi, adıyla bildirilir', () => {
  const kos = (o) => { const p = proje(o); return { p, R: simulateFault(p.M, 'P:TP', { project: p.project }), S: scanFaults(p.M, { project: p.project }) }; };
  const tam = kos({}), e = kos({ tali: '' });
  const c0 = tam.R.cases.find((c) => c.first), c1 = e.R.cases.find((c) => c.first);
  assert.ok(c0 && c1);
  assert.deepEqual(c0.cableMissing, []); assert.notEqual(c0.cleared, null);
  assert.deepEqual(c1.cableMissing, ['TP']); assert.equal(c1.selective, null); assert.equal(c1.cleared, null);
  assert.ok(e.R.findings.some((f) => f.code === 'ARIZA.VERI' && /TP/.test(f.message) && /üst sınır/.test(f.message)));
  assert.ok(!e.R.findings.some((f) => f.code === 'ARIZA.SECICILIK'));
  assert.match(faultCsv(e.p.M, e.R), /≤ .*kA[\s\S]*kontrol edilemedi/); assert.doesNotMatch(faultCsv(tam.p.M, tam.R), /kontrol edilemedi|≤/);
  assert.ok(e.S.counts.unchecked > tam.S.counts.unchecked); assert.match(scanCsv(e.p.M, e.S), /kontrol edilemedi/);
});

test('ark parlaması: üst sınır akımla DGUV sınıfı ve iç ark beyanı uygun / aşıldı sayılmaz', () => {
  const kos = (o) => {
    const sc = scAnalyze(proje(o).M);
    const buses = Object.fromEntries(sc.buses.map((b) => [b.id, { ...defaultBusCfg(400), prot: { src: 'manual', t_s: 0.1 } }]));
    return runArcStudy({ sc, state: normalizeState({ settings: { dguv: true }, buses }) });
  };
  const tam = kos({}), e = kos({ tali: '' });
  const tp = (R) => R.buses.find((b) => b.name === 'TP');
  assert.deepEqual(tp(tam).missing, []); assert.deepEqual(tp(e).missing, ['TP']);
  assert.ok(e.issues.some((i) => i.code === 'ARC.DGUV' && i.severity === 'unchecked' && /TP/.test(i.text)));
  assert.match(arcCsv(e), /≤ /); assert.doesNotMatch(arcCsv(tam), /≤ /);
  const cfg = { iac: { Ip_kA: 10, t_s: 0.3 } };
  const ent = (missing) => ({ rows: [{ Ibf_kA: 20, T_ms: 100, kase: 'max', missing, res: { ok: true } }] });
  const kod = (r) => r.findings.map((i) => i.code);
  const kesin = kod(iacCheck(ent([]), cfg)), belirsiz = kod(iacCheck(ent(['TP']), cfg));
  assert.ok(kesin.includes('ARC.IAC.IP'), kesin.join()); assert.ok(!kesin.includes('ARC.IAC.VERI'));
  assert.ok(!belirsiz.includes('ARC.IAC.IP')); assert.ok(belirsiz.includes('ARC.IAC.VERI'));
});

test('harmonik akış: eksik dal yalnız aşağısını, kondansatörlü ağda bütününü belirsiz yapar; aşım kesin kalır', () => {
  const kos = (o, x = {}) => runHarmonicStudy({ M: proje(o).M, lf: false, scan: false, settings: { inj: [{ on: true, name: 'E', bus: 'TP', I1: 5, spec: 'six', cos: 0.95 }], byKind: { priz: 'six', motor: 'six' }, ...x } });
  const tam = kos({}), e = kos({ tali: '' }), by = (S, n) => S.buses.find((b) => b.name === n);
  assert.ok(tam.buses.length >= 2); assert.ok(!tam.issues.some((i) => i.code === 'cableMissing'));
  assert.equal(by(tam, 'TP').okThd, true); assert.equal(by(tam, 'AP').okThd, true);
  assert.equal(by(e, 'TP').okThd, null); assert.deepEqual(by(e, 'TP').missing, ['AP → TP besleme']); assert.equal(by(e, 'AP').okThd, true);
  const f = harmflowFindings(e).find((x) => x.code === 'HFLOW.VERI');
  assert.equal(f.severity, 'unchecked'); assert.match(f.message, /TP/);
  assert.match(harmflowCsv(e), /kontrol edilemedi/); assert.doesNotMatch(harmflowCsv(tam), /kontrol edilemedi/);
  const filters = [{ on: true, name: 'K', bus: 'AP', type: 'cap', Qeff: 20, Ur: 525 }];
  const k = kos({ tali: '' }, { filters });
  assert.equal(k.caps.length, 1); assert.notEqual(k.caps[0].duty.ok, true); assert.notEqual(by(k, 'AP').okThd, true);
  const txt = []; const D = new Proxy({}, { get: (_, m) => (...a) => { txt.push(`${String(m)} ${JSON.stringify(a)}`); } });
  harmflowReport(D, e); assert.match(txt.join('\n'), /kontrol edilemedi/); assert.match(txt.join('\n'), /Kontrol edilemedi/);
});

test('dengesiz akış: eksik kabloda VUF / gerilim bandı kontrol edilemedi; empedansı veren hat tanımında gerek yok', () => {
  const tam = runUnbalanced({ M: proje().M }), p = proje({ tali: '' }), e = runUnbalanced({ M: p.M });
  assert.ok(!tam.issues.some((i) => i.code === 'cableMissing'));
  const i = e.issues.find((x) => x.code === 'cableMissing');
  assert.equal(i.severity, 'unchecked'); assert.match(i.text, /AP → TP besleme; etkilenen: TP$/);
  assert.match(unbalCsv(e), /kontrol edilemedi/); assert.doesNotMatch(unbalCsv(tam), /kontrol edilemedi/);
  const b = [...p.M.branches.values()].find((x) => x.b === 'P:TP');
  b.line = { type: 'seq', L: 30, R1: 0.5, X1: 0.08, R0: 1.5, X0: 0.3 };
  const s = runUnbalanced({ M: p.M });
  assert.ok(!s.issues.some((x) => x.code === 'cableMissing' || x.code === 'noImpedance'), s.issues.map((x) => x.text).join('\n'));
});

test('bara kanalı X′: boş alan 0 sayılmaz, yazılmış 0 bilinen değerdir', () => {
  const T = (X) => normalizeBuswayType({ id: 'K', In: 630, R20: 0.1, X });
  for (const v of [undefined, null, '', -1]) { assert.ok(!('X' in T(v)), String(v)); assert.equal(buswayXKnown(T(v)), false); }
  assert.equal(T(0).X, 0); assert.equal(buswayXKnown(T(0)), true); assert.equal(T('0,06').X, 0.06);
  const rec = (X_ohm_km) => buswayFromRecord({ id: 'a', kind: 'BUSWAY', electrical: { In: [630], R20_ohm_km: 0.1, X_ohm_km } });
  assert.equal(buswayXKnown(rec(undefined)), false); assert.equal(rec(0).X, 0);
  assert.deepEqual([{ L: 5, busway: { R20: 1 } }, { L: 5, busway: { R20: 1, X: 0 } }, { L: 0, busway: { R20: 1 } }, { L: 5, S: 4 }].map(buswayXUnknown), [true, false, false, false]);
  const o = { L: 30, Ib: 300, cos: 0.9, U: 400 };
  const bol = buswayCheck({ bw: XSIZ, ...o, duMax: 5 }), dar = buswayCheck({ bw: XSIZ, ...o, duMax: 0.01 }), tam = buswayCheck({ bw: SAMPLE_TYPES[1], ...o, duMax: 5 });
  assert.equal(tam.checks.drop, true); assert.equal(bol.checks.drop, null); assert.ok(bol.missing.includes('X′')); assert.ok(!tam.missing.includes('X′'));
  assert.equal(dar.checks.drop, false); // alt sınır bile aşıyor: kesin
});

test('X′ siz bara kanalı: pano, yük akışı ve kısa devre sonucu adıyla belirsiz', () => {
  const tam = proje({ bw: SAMPLE_TYPES[1] }), e = proje({ bw: XSIZ });
  const lf = (p) => runLoadFlow({ M: p.M }), yuk = (L) => [...L.S.loads.values()].find((l) => l.meta.pano === 'TP');
  assert.equal(yuk(lf(tam)).okVd, true); assert.equal(yuk(lf(e)).okVd, null); assert.match(yuk(lf(e)).missing.join(), /X′/);
  assert.ok(lf(e).issues.some((i) => i.code === 'buswayX' && i.severity === 'unchecked'));
  const b = (p) => scAnalyze(p.M).buses.find((x) => x.name === 'TP');
  assert.deepEqual(b(tam).missing, []); assert.match(b(e).missing.join(), /X′/);
  const satir = (p) => { const r = computeProject(p.list, src).get('AP'); return { row: r.rows.find((x) => x.virtual), pn: p.list[0] }; };
  const a = satir(tam), s = satir(e);
  assert.ok(a.row.pct > 0); assert.ok(!(a.row.missing || []).includes('bwX'));
  assert.ok(s.row.missing.includes('bwX')); assert.equal(s.row.pct, null);
  assert.match(rowIssues(s.pn, s.row).map((x) => x.text).join('\n'), /X′/);
});

test('motor kst: girilmemişse 7 kabulü cetvelde, kısa devrede ve jeneratör hesabında adıyla görünür', () => {
  const bul = (kst) => { const p = proje({ kst }); const row = computeProject(p.list, src).get('AP').rows.find((r) => r.no === 1); return { x: rowIssues(p.list[0], row).filter((i) => i.kind === 'kst'), sc: scAnalyze(p.M, { settings: { motors: 'on' } }).issues.filter((i) => i.code === 'motorAssumed') }; };
  const bos = bul(undefined), dolu = bul(6);
  assert.equal(bos.x.length, 1); assert.equal(bos.x[0].warn, true); assert.match(bos.x[0].text, /kst = 7/);
  assert.equal(bos.sc.length, 1); assert.match(bos.sc[0].text, /AP.*kst = 7/); assert.equal(dolu.x.length, 0); assert.equal(dolu.sc.length, 0);
  assert.deepEqual(motorAssumed({ motor: true, cos: 0.8, eta: 0.9, kst: 6 }), []);
  const m = { name: 'Pompa', kW: 15, cos: 0.85, eta: '', kst: '', motor: true, start: 'DOL' };
  const g = sizeGenerator({ loads: [m] });
  assert.match(g.warnings.join('\n'), /Pompa.*Ist\/In = 7/);
  // kabul 0,9 idi; PANO ve MOTORKALKIS 0,85 kabul ettiği için jeneratör küçük seçiliyordu (senaryo bulgusu 3)
  assert.match(g.warnings.join(), /η = 0,85/); assert.equal(sizeGenerator({ loads: [{ ...m, eta: 0.85, kst: 7 }] }).Sreq, g.Sreq); // kabul değerleri sonucu değiştirmez
  assert.ok(!sizeGenerator({ loads: [{ ...m, eta: 0.9, kst: 7 }] }).warnings.some((w) => /Pompa \(/.test(w)));
});

const motorlu = (deg = () => {}) => {
  const p = proje(), m = { no: 2, desc: 'Pompa', kind: 'motor', phase: '3F', P: 5.5, cos: 0.85, eta: 0.9, kst: 7, L: 25, S: 6, cable: 'NYY', In: 20, curve: 'D', start: 'DOL' };
  p.list[1].circuits.push(m); deg(p.list);
  return { ...p, M: buildNetModel({ project: p.project, net: null }), panelRes: computeProject(p.list) };
};

test('dinamik kalkış ve flicker: eksik dal verisinde "tamamlandı" / "uygun" denmez', () => {
  const kos = (deg) => { const p = motorlu(deg), D = runDynamicStart({ M: p.M, panelRes: p.panelRes, keys: ['TP/2'] }), st = normalizeFlkSettings({}); return { D, F: runFlicker({ rows: flickerRows(D, st, {motors: {}}), settings: st }) }; };
  const tam = kos(), e = kos((l) => { l[1].feeder.L = ''; });
  assert.equal(tam.D.results[0].ok, true); assert.ok(!tam.D.issues.some((i) => i.code === 'cableMissing'));
  assert.equal(e.D.results[0].sim.ok, true); assert.equal(e.D.results[0].ok, null);
  assert.ok(e.D.issues.some((i) => i.code === 'cableMissing' && i.severity === 'unchecked' && /TP/.test(i.text)));
  assert.match(motorDynCsv(e.D), /kontrol edilemedi/); assert.doesNotMatch(motorDynCsv(tam.D), /kontrol edilemedi/);
  assert.ok(e.F.missing.length); assert.notEqual(e.F.ok, true); assert.equal(tam.F.missing.length, 0);
});

test('flicker genel sonucu: kaynak yok, hesaplanamayan motor ya da eksik Si / St → kontrol edilemedi; aşım kesin', () => {
  const r = { name: 'A', d: 0.5, F: 1, perHour: 1 };
  assert.equal(runFlicker({ rows: [r] }).ok, true); assert.equal(runFlicker({ rows: [] }).ok, null);
  const x = runFlicker({ rows: [r], missing: ['M1'] });
  assert.equal(x.ok, null); assert.match(x.issues[0].text, /M1/);
  assert.equal(runFlicker({ rows: [{ ...r, missing: ['TP'] }] }).rows[0].ok, null); assert.match(flickerCsv(runFlicker({ rows: [{ ...r, missing: ['TP'] }] })), /kontrol edilemedi/);
  assert.equal(runFlicker({ rows: [{ ...r, d: 20, missing: ['TP'] }] }).ok, false);
  assert.equal(runFlicker({ rows: [r], settings: { plan: { on: true, Si: 1 } } }).ok, null);
  assert.equal(runFlicker({ rows: [r], settings: { plan: { on: true, Si: 1, St: 10 } } }).ok, true);
});

test('gücü / cos φ\'si girilmemiş yük: yük akışı, harmonik ve kalkış yargısı belirsiz; yedek devre etkilemez', () => {
  const lf = (deg) => { const p = motorlu(deg); return { p, L: runLoadFlow({ M: p.M }) }; };
  const ok = (L) => [...L.S.loads.values()].filter((l) => l.meta?.limT != null).map((l) => l.okVd);
  assert.ok(ok(lf().L).every((v) => v === true));
  for (const k of ['P', 'cos']) {
    const { p, L } = lf((l) => { l[1].circuits[0][k] = ''; });
    assert.ok(ok(L).every((v) => v === null), k); assert.ok(L.issues.some((i) => i.code === 'loadData' && i.severity === 'unchecked' && /TP/.test(i.text)));
    assert.equal(runHarmonicStudy({ M: p.M, lf: false, scan: false, settings: { byKind: { motor: 'six' } } }).buses.find((b) => b.name === 'TP').okThd, null);
    assert.ok(runUnbalanced({ M: p.M }).issues.some((i) => i.code === 'cableMissing'));
  }
  assert.ok(ok(lf((l) => { l[1].circuits.push({ no: 3, desc: 'Yedek', phase: 'L1', P: '', cos: '', L: 10, S: 2.5 }); }).L).every((v) => v === true));
  assert.ok(scAnalyze(motorlu((l) => { l[1].circuits[1].P = ''; }).M).issues.some((i) => i.code === 'motorPower' && i.severity === 'unchecked'));
});

test('iç ark: yalnız süresi yazılmış beyan "beyan yok" bilgisiyle geçmez', () => {
  const ent = { rows: [{ Ibf_kA: 20, T_ms: 100, missing: [], res: { ok: true } }] }, kod = (iac) => iacCheck(ent, { iac }).findings.map((f) => f.code);
  assert.deepEqual(kod({ Ip_kA: '', t_s: '', criteria: '' }), ['ARC.IAC.NODATA']);
  assert.deepEqual(kod({ Ip_kA: '', t_s: 0.3 }), ['ARC.IAC.VERI']); assert.deepEqual(kod({ Ip_kA: -5, t_s: '' }), ['ARC.IAC.VERI']);
});
