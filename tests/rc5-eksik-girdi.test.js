// rc5 denemesi: istenen denetimin girdisi eksikken sonuç "uygun" görünüyordu.
//   BARAKUVVET (ısıl kontrol, mesnet) · HARMONIK satırı eksik → BOYUTLANDIR · DC ortak dal kesme kapasitesi · EULUMDAT lamba seti uyarısı ·
//   PDF devre satırı (cetvel çizimle uyumsuz)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, registry } from './_diyalog.js';
import { busbarForces, summaryText } from '../src/busbar-calc.js';
import { busbarFindings } from '../src/rules/busbar.js';
import { reportSection } from '../src/ext/busbar.js';
import '../src/ext/harmonics.js';
import { runDimension } from '../src/ext/dimension.js';
import { projectHarmonicProfiles, DEFAULTS as HARM } from '../src/harmonics.js';
import { getHarmonics, getHarmonicThdi } from '../src/ext-api.js';
import { newPanel } from '../src/panel.js';
import { defaultState, newSource, runShortCircuit } from '../src/dc/study.js';
import { parseLdt } from '../src/photometry.js';
import { writeIes } from '../src/light/ieswrite.js';
import { typeRecord } from '../src/light/lightreport.js';
import { typeInfo } from '../src/ext/photometry.js';
import { ldtText, G19 } from './photometry-fixtures.js';
import { electricalReport } from '../src/elreport.js';
import { readPdf, allText } from './_pdfread.js';

// ---------------------------------------------------------------- BARAKUVVET
const BAR = { ipFrom: 'manual', barFrom: 'manual', ip: 20, a: 0.1, l: 0.4, b: 40, d: 10, n: 1 };
const isil = (o) => ({ on: true, Ith: '', Ik: '', Tk: 1, thetaB: 65, thetaE: 200, ...o });
const pencere = async (s) => {
  const pn = { ...newPanel(), name: 'ADP', Ik3: '', Icn: '' };
  const H = setup([pn]); H.project().ext = { busbar: { panels: { ADP: s } } };
  return (await openDialog(H, () => registry.actions.busbarforce())).querySelector('[data-bb="verdict"]').textContent;
};
const rapor = (s) => {
  const pn = { ...newPanel(), name: 'ADP', Ik3: '', Icn: '' };
  const H = setup([pn]); H.project().ext = { busbar: { panels: { ADP: { ...s, report: true } } } };
  const out = [], ctx = { issues: [], findings: [] };
  reportSection({ heading() {}, table() {}, para: (x) => out.push(x) }, ctx);
  return { text: out.join('\n'), ...ctx };
};

test('bara kuvveti: istenen ısıl kontrol yapılamadıysa sonuç "kontrol edilemedi"', async () => {
  const r = busbarForces({ ...BAR, Fsupport: 1e5, thermal: isil() });
  assert.equal(r.okMain, true); assert.equal(r.pass, null); assert.match(r.missing.join(), /Ith/);
  assert.equal(busbarForces({ ...BAR, Fsupport: 1e5, thermal: isil({ Ith: 10 }) }).pass, true);
  assert.equal(busbarForces({ ...BAR, Fsupport: 1e5, thermal: isil({ Ith: 500 }) }).pass, false);
  assert.equal(busbarForces({ ...BAR, Fsupport: 1, thermal: isil() }).pass, false, 'sağlanmayan denetim önceliklidir');
  // süre silinince sessizce 1 s alınmaz
  const T = busbarForces({ ...BAR, Fsupport: 1e5, thermal: isil({ Ith: 10, Tk: '' }) });
  assert.equal(T.pass, null); assert.match(T.missing.join(), /Tk/);
  // sıcaklık silinince sessizce 65 / 200 °C alınmaz; alan hiç yoksa (eski kayıt) varsayılan geçerlidir
  for (const o of [{ thetaB: '' }, { thetaE: '' }]) { const X = busbarForces({ ...BAR, Fsupport: 1e5, thermal: isil({ Ith: 10, ...o }) }); assert.equal(X.pass, null); assert.match(X.missing.join(), /θb/); }
  assert.equal(busbarForces({ ...BAR, Fsupport: 1e5, thermal: { on: true, Ith: 10 } }).pass, true);
  // istenmeyen ısıl kontrol sonucu etkilemez
  assert.equal(busbarForces({ ...BAR, Fsupport: 1e5, thermal: isil({ on: false }) }).pass, true);

  const v = await pencere({ ...BAR, Fsupport: 1e5, thermal: isil() });
  assert.match(v, /^KONTROL EDİLEMEDİ/); assert.match(v, /Ith/); assert.doesNotMatch(v, /^UYGUN/);
  assert.match(await pencere({ ...BAR, Fsupport: 1e5, thermal: isil({ Ith: 10 }) }), /^UYGUN —/);
  assert.match(await pencere({ ...BAR, Fsupport: 1, thermal: isil() }), /^UYGUN DEĞİL —.*ısıl dayanım kontrol edilemedi/);
});

test('bara kuvveti: denetlenmeyen mesnet sonuç satırında adıyla yazılır; geçersiz dayanım sonucu belirsiz yapar', async () => {
  const s = { ...BAR, thermal: isil({ on: false }) };
  assert.match(summaryText(busbarForces(s)), /mesnet kontrol edilemedi/);
  assert.match(await pencere(s), /mesnet kontrol edilemedi/);
  assert.match(rapor(s).text, /mesnet kontrol edilemedi/);
  assert.doesNotMatch(summaryText(busbarForces({ ...s, Fsupport: 1e5 })), /denetlenmedi/);
  for (const Fsupport of [0, -5]) { const r = busbarForces({ ...s, Fsupport }); assert.equal(r.pass, null); assert.equal(r.missing.length, 1); }
});

test('bara kuvveti: rapor ve kural bulgusu da "kontrol edilemedi" der', () => {
  const s = { ...BAR, Fsupport: 1e5, thermal: isil() };
  const R = rapor(s);
  assert.match(R.text, /KONTROL EDİLEMEDİ/); assert.doesNotMatch(R.text, /UYGUN/);
  assert.ok(R.findings.some((f) => f.severity === 'unchecked' && /ADP/.test(f.message)));
  const pn = { ...newPanel(), name: 'ADP', Ik3: '', Icn: '' };
  const F = busbarFindings({ list: [pn], ext: { busbar: { panels: { ADP: s } } } });
  assert.deepEqual(F.map((f) => f.code), ['BARA.VERI']); assert.match(F[0].message, /Ith/);
  assert.deepEqual(busbarFindings({ list: [pn], ext: { busbar: { panels: { ADP: { ...s, thermal: isil({ Ith: 10 }) } } } } }), []);
});

// ---------------------------------------------------------------- HARMONIK → BOYUTLANDIR
const yuk = (o) => ({ name: 'Yük', n: 1, mode: 'I', I1: 100, P: '', cos: 1, spec: 'table', pct: { 3: 20, 5: 10 }, ...o });
const devre = (no, o = {}) => ({ no, desc: 'Yük', kind: 'diger', phase: '3F', P: 60, cos: 0.9, L: 10, cable: 'NYY 5x50', S: 50, curve: 'C', In: 125, rcd: false, ...o });
function boyut(loads, circuits = [devre('1'), devre('2')], over = {}, harm = {}) {
  const pn = { ...newPanel(), name: 'TP-1', method: 'C', Ze: 0.05, Ik3: 6, Icn: 10, supply: 'trafo', feeder: { cable: 'NYY 5x120', L: 5, S: 120, mat: 'Cu' }, circuits };
  const H = setup([pn]); if (loads) H.project().ext = { harmonics: { ...structuredClone(HARM), ...harm, loads } };
  const R = runDimension({ onlyIncrease: true, ...over });
  return Object.fromEntries(R.rows.filter((r) => !r.virtual).map((r) => [r.no, r]));
}
const metin = (r) => r.criteria.c1.lines.join('\n');

test('harmonik: eksik ikinci satır geçerli satırı yok saydırmaz ve sonuç "uygun" olmaz', () => {
  const tam = boyut([yuk({ name: 'TP-1/1' })])['1'];
  assert.equal(tam.criteria.c1.status, 'ok'); assert.ok(tam.criteria.c1.IzH > 0);
  const r = boyut([yuk({ name: 'TP-1/1' }), yuk({ name: 'Yük 2', I1: '' })]);
  assert.equal(r['1'].criteria.c1.IzH, tam.criteria.c1.IzH);
  assert.equal(r['1'].criteria.c1.status, 'unchecked'); assert.match(metin(r['1']), /Yük 2/);
  assert.equal(r['2'].criteria.c1.status, 'unchecked', 'adı devre göstermeyen eksik satır bu devrenin de olabilir');
});

test('harmonik: başka devrenin eksik satırı, tek fazlı devre ve elle girilen THDi3 etkilenmez', () => {
  const c = [devre('1'), devre('2'), devre('3', { phase: 'L1', P: 2, S: 2.5, In: 16, cable: 'NYM 3x2,5' }), devre('4', { thd3: 10 })];
  const r = boyut([yuk({ name: 'TP-1/1' }), yuk({ name: 'TP-1/2', I1: '' })], c);
  assert.equal(r['1'].criteria.c1.status, 'ok');
  assert.equal(r['2'].criteria.c1.status, 'unchecked'); assert.match(metin(r['2']), /TP-1\/2/);
  const q = boyut([yuk({ name: '', I1: '' })], c);
  assert.equal(q['1'].criteria.c1.status, 'unchecked');
  assert.equal(q['3'].criteria.c1.status, 'ok'); assert.equal(q['4'].criteria.c1.status, 'ok');
});

test('harmonik: eksik satır varken sağlanmayan koşul "yetersiz" kalır, kesit küçültülmez', () => {
  const kötü = [yuk({ name: 'TP-1/1', pct: { 3: 45 } }), yuk({ name: 'Yük 2', I1: '' })];
  const r = boyut(kötü, [devre('1', { sizeLock: true })])['1'];
  assert.equal(r.criteria.c1.status, 'bad');
  const b = [devre('1', { P: 5, In: 10 })];
  assert.ok(boyut(null, structuredClone(b), { onlyIncrease: false })['1'].to.S < 50);
  assert.equal(boyut([yuk({ name: 'Yük 2', I1: '' })], structuredClone(b), { onlyIncrease: false })['1'].to.S, 50);
});

test('harmonik: ağ verisi eksikse de satır profilleri kullanılır; aynı devrenin iki satırından büyüğü alınır', () => {
  assert.ok(boyut([yuk({ name: 'TP-1/1' })], undefined, {}, { Sn: '', uk: '' })['1'].criteria.c1.IzH > 0);
  const iki = boyut([yuk({ name: 'TP-1/1', pct: { 3: 5 } }), yuk({ name: 'TP-1/1' })])['1'];
  assert.equal(iki.thd3, 20);
});

test('harmonik profilleri: eksik satır ayrı işaretlenir, bara toplamı verilmez', () => {
  const st = { ...structuredClone(HARM), loads: [yuk({ name: 'A', I1: '' }), yuk({ name: 'B' })] };
  const p = projectHarmonicProfiles(st);
  assert.deepEqual(p.map((x) => [x.key, !!x.incomplete]), [['load:0', true], ['load:1', false]]);
  assert.ok(Math.abs(p[1].THDi3n - 20) < 1e-9);
  const H = setup([]); H.project().ext = { harmonics: st };
  assert.equal(getHarmonics().length, 2);
  assert.equal(getHarmonicThdi('bus'), null); assert.equal(getHarmonicThdi('load:0'), null);
});

// ---------------------------------------------------------------- DC ortak dal
test('DC ortak dal, akü + doğrultucu: Ik ile Rc = 0 toplamı arasındaki kesme kapasitesi kontrol edilemedi', () => {
  const run = (Icu) => { const s = defaultState(); s.arc.on = false; Object.assign(s.sc, { Rc_ohm: 0.1, Icu_kA: Icu }); return runShortCircuit(s); };
  const icu = (Icu) => run(Icu).issues.filter((i) => i.code === 'DC.SC.ICU').map((i) => i.severity);
  const T = run(100).sc.total, s0 = defaultState(); s0.arc.on = false;
  const top = runShortCircuit(s0).sc.total.Ik;
  assert.ok(T.Ik < 1700 && top > 3900);
  assert.deepEqual(icu(1.2), ['error']);
  assert.deepEqual(icu(2), ['warning']); assert.deepEqual(icu(3.9), ['warning']);
  assert.deepEqual(icu((top * 1.01) / 1000), []);
  assert.equal(newSource('battery').kind, 'battery');
});

// ---------------------------------------------------------------- lamba seti uyarısı
test('EULUMDAT: uyarı seçilen lamba setini ve akısını yazar (pencere, rapor, IES)', () => {
  setup([]);
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes: [G19.map(() => 100)], sets: [{ flux: 1000 }, { flux: 2000 }] }));
  const T = (lampSet) => ({ id: 'A', file: 'a.ldt', ph, lampSet, fluxScale: 1 });
  for (const [sel, var_, yok] of [[0, /1\. set \(1000 lm\)/, /2\. set/], [1, /2\. set \(2000 lm\)/, /1\. set \(/], ['sum', /tüm setler \(3000 lm\)/, /1\. set \(/]]) {
    for (const s of [typeRecord(T(sel)).warnings.join('\n'), typeInfo(T(sel)).textContent, writeIes(ph, { lampSet: sel }).warnings.join('\n')]) { assert.match(s, var_); assert.doesNotMatch(s, yok); }
  }
  assert.equal(ph.warnings.length, 1); assert.match(ph.warnings[0], /1\. set/);
});

// ---------------------------------------------------------------- PDF devre satırı
test('rapor: cetvel çizimle uyumlu değilse devre satırı "Uygun" yazmaz', async () => {
  const pn = (name) => ({ ...newPanel(), name, ks: 1, supply: 'trafo', Ze: 0.2, Ik3: 4, Icn: 6, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits: [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 1, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30 }] });
  const say = async (list, drift) => { const s = allText(await readPdf(await electricalReport(list, {}, null, { drift }))); return [/Uygun(?! değil)/g, /Kontrol edilemedi/g].map((r) => (s.match(r) || []).length); };
  assert.deepEqual(await say([pn('TP-1')], []), [1, 0]);
  const d = [{ pano: 'TP-1', no: '1', diffs: [{ field: 'P', panel: 1, drawing: 2 }] }];
  assert.deepEqual(await say([pn('TP-1')], d), [0, 1]);
  assert.deepEqual(await say([pn('TP-1'), pn('TP-9')], d), [1, 1], 'ayrı beslenen pano etkilenmez');
});

test('harmonik: boş spektrum tablosu "harmonik yok" sayılmaz, açıkça yazılan 0 sayılır', () => {
  const b = [devre('1', { P: 5, In: 10 })];
  for (const pct of [{}, { 3: '' }, undefined]) {
    const r = boyut([yuk({ name: 'TP-1/1', pct })], structuredClone(b), { onlyIncrease: false })['1'];
    assert.equal(r.criteria.c1.status, 'unchecked'); assert.equal(r.to.S, 50);
  }
  assert.equal(boyut([yuk({ name: 'TP-1/1', pct: { 3: 0 } })])['1'].criteria.c1.status, 'ok');
  assert.equal(boyut([yuk({ name: 'TP-1/1', spec: '6p', pct: {} })])['1'].criteria.c1.status, 'ok');
});

test('bara kuvveti: dinamik yanıtta silinen arıza süresi "uygun" bırakmaz, eski kayıtta varsayılan kalır', () => {
  const o = { ...BAR, Fsupport: 1e5, method: 'dynamic' };
  assert.equal(busbarForces({ ...o, Tk: 0.1 }).pass, true);
  for (const Tk of ['', null, 0]) { const r = busbarForces({ ...o, Tk }); assert.equal(r.pass, null); assert.match(r.missing.join(), /Tk \(s\)/); }
  assert.equal(busbarForces(o).pass, true);
  assert.equal(busbarForces({ ...o, method: 'simple', Tk: '' }).pass, true);
});
