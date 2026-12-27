// rc.7 kapanış düzeltmeleri: pano, boyutlandırma, jeneratör, rapor, asistan ve yangın kuralında kanıtlanmamış "uygun" ve yanlış "uygun değil"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { newPanel, examplePanel, computeProject, panelStatus, panelEntities, rowStatus, rowIssues } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { commitNet, currentModel, netOf } from '../src/ext/netmodel.js';
import { runDimension } from '../src/ext/dimension.js';
import { applyDimension, dimensionCsv } from '../src/net/dimension.js';
import { genLoadsFromPanels, genLoadsSign } from '../src/ext/losses.js';
import { evaluate, createContext } from '../src/rules.js';
import { electricalReport } from '../src/elreport.js';
import { panelSchedule } from '../src/agent/tools/elec-panel.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, syncPanel } from '../src/electrical.js';
import { driftFor, driftNote, scheduleDrift } from '../src/autocircuit.js';
import { normalizeFireRule, checkRow } from '../src/rules/fire.js';
import { tccChartModel } from '../src/tcc/chart.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { analyzePvElec, elecVerdict, elecWorst } from '../src/pv/elecdesign.js';
import { buildPvSld } from '../src/pv/sld.js';
import '../src/ext/cabinet.js';

console.warn = () => {};
const SRC = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
const TR2 = (bus) => ({ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus, role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 630, uk: 6, Pk: 6.5 } });
const pano = (name, x, circuits) => ({ ...newPanel(), name, supply: x?.parent ? '' : 'trafo', ks: 1, Icn: 50, method: 'E', ...x, circuits });
const yuk = (no, P, L, S, x = {}) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase: '3F', P, cos: 1, L, S, cable: S ? `NYY 5x${S}` : 'NYY', curve: 'B', In: 0, ...x });
const hat = (S, L, x = {}) => ({ cable: S >= 35 ? `NYY 4x${S}` : `NYY 5x${S}`, S, Spe: S, L, mat: 'Cu', ...x });
function proje(list, source = SRC, net = null) {
  const P = { cur: 0, ext: {}, source, list }, c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  if (net) { commitNet(normalizeNet(net), 'a'); const n = netOf(); n.modes = suggestModes(currentModel()); commitNet(n, 'm'); }
  const m = () => computeProject(P.list, P.source);
  return { P, m, st: (n) => panelStatus(P.list.find((p) => p.name === n), m().get(n)), F: () => evaluate({ doc: c.doc, project: P }).findings };
}
class Belge { constructor() { this.L = []; Belge.son = this; return new Proxy(this, { get: (o, k) => (k in o ? o[k] : k === 'then' ? undefined : () => 0) }); } para(s) { this.L.push(String(s)); } heading(s) { this.L.push('# ' + s); } kv(a) { for (const [k, v] of a) this.L.push(`${k}: ${v}`); } build() { return new Uint8Array(1); } }
const rapor = async (O) => { await electricalReport(O.P.list, {}, O.P.source, { Doc: Belge }); return Belge.son.L; };

test('paralel trafoların altında ışınsal beslenen tali panoda yalnız kendi talep akımı geçerlidir', () => {
  const list = () => [pano('ADP', { feeder: hat(240, 5) }, [yuk('1', 60, 20, 50, { curve: 'C', In: 100 })]), pano('T1', { parent: 'ADP', mainIn: 40, feeder: hat(10, 40) }, [yuk('1', 27.5, 10, 10, { In: 40 })])];
  for (const net of [null, { system: 'TN-S', sources: [TR2('ADP')] }]) {
    const O = proje(list(), SRC, net), r = O.m().get('T1');
    assert.equal(O.st('T1').status, 'ok'); assert.equal(O.st('ADP').status, 'ok'); assert.equal(r.warnMain, false);
    const v = O.m().get('ADP').rows.find((x) => x.virtual), d = runDimension({}).rows.find((x) => x.no === '→T1');
    assert.ok(Math.abs(v.Imax - (27500 / 3) / 230) < 0.01); assert.ok(Math.abs(d.criteria.c4.pct - v.pct) < 0.01, `${d.criteria.c4.pct} ${v.pct}`);
    assert.ok(!O.F().some((f) => f.code === 'DIM.C1'));
  }
});

test('kuplajla başka panonun yükünü taşıyan besleme: %e ve Σ%e de modun akımıyla; rapor nedenini doğru yazar', async () => {
  const net = { system: 'TN-S', sources: [TR2('B')], couplings: [{ id: 'K1', name: 'KUPLAJ', a: 'A1', b: 'B1', normal: 'open' }] };
  const bes = () => hat(70, 200, { In: 100, curve: 'B', sizeLock: true });
  const O = proje([pano('A', { limit: 2, mainKind: 'MCCB', feeder: hat(240, 5) }, [yuk('1', 10, 10, 6)]), pano('B', { limit: 2, mainKind: 'MCCB', feeder: hat(240, 5) }, [yuk('1', 10, 10, 6)]),
    pano('A1', { parent: 'A', mainIn: 100, mainCurve: 'B', feeder: bes() }, [yuk('1', 28, 10, 16)]), pano('B1', { parent: 'B', mainIn: 100, mainCurve: 'B', feeder: bes() }, [yuk('1', 28, 10, 16)])], SRC, net);
  const M = O.m(), v = M.get('A').rows.find((x) => x.virtual), d = runDimension({}).rows.find((x) => x.no === '→A1'), el = (100 * Math.sqrt(3) * v.Imax * 200) / (56 * 70 * 400);
  assert.ok(v.loadMode && v.Imax > 80); assert.ok(Math.abs(v.pct - el) < 0.01, `${v.pct} ${el}`); assert.ok(Math.abs(v.pct - d.criteria.c4.pct) < 1e-6);
  assert.equal(rowStatus(O.P.list[0], v), 'bad'); assert.ok(M.get('A1').cumFeed >= v.pct); assert.ok(Math.abs(M.get('A1').cumFeed - d.criteria.c4.cum) < 0.05);
  const L = await rapor(O); assert.ok(!L.some((s) => /sağlanmaktadır/.test(s))); assert.ok(L.some((s) => /^Ib = .* A \(işletme modu: .*kuplaj kapalı/.test(s)));
  assert.ok(!L.some((s) => /tek fazlı yüklerin dağılımıyla/.test(s) && s.includes('98,2')));
});

test('BOYUTLANDIR tali pano beslemesinde iki ucun küçük Iz değerini kullanır ve kesiti büyütür', () => {
  const O = proje([pano('ADP', { feeder: hat(35, 5) }, [yuk('1', 10, 10, 6)]), pano('T1', { parent: 'ADP', ambient: 45, group: 3, feeder: hat(10, 20, { curve: 'B' }) }, [yuk('1', 30, 5, 25)])]);
  const v = () => O.m().get('ADP').rows[1], d = runDimension({});
  assert.ok(Math.abs(v().IzC - 60 * 0.79 * 0.7) < 0.01); assert.equal(rowStatus(O.P.list[0], v()), 'bad'); assert.equal(O.st('T1').status, 'bad', 'tali panonun kendi sonucu da');
  const r = d.rows.find((x) => x.no === '→T1'); assert.equal(r.changed, true); assert.equal(r.to.S, 25);
  applyDimension(O.P, d); assert.equal(rowStatus(O.P.list[0], v()), 'ok'); assert.ok(Math.abs(v().IzC - runDimension({}).rows.find((x) => x.no === '→T1').criteria.c1.Iz) < 1e-6);
});

test('besleme kablosunun bir ucunda düzeltme girdisi eksikse iki uçta da Iz′ kanıtlanmış sayılmaz', () => {
  const O = proje([pano('ADP', { ambient: 45, group: 9, feeder: hat(95, 5) }, [yuk('1', 10, 10, 16)]), pano('T1', { parent: 'ADP', method: 'D2', group: 3, feeder: hat(50, 20, { In: 25 }) }, [yuk('1', 10, 5, 25)])]);
  const v = O.m().get('ADP').rows[1], a = O.m().get('T1').feedAmp; assert.equal(a.kgMissing, true); assert.equal(a.okIz, null); assert.equal(v.okIz, null); assert.equal(runDimension({}).rows.find((x) => x.no === '→T1').criteria.c1.status, 'unchecked'); assert.notEqual(rowStatus(O.P.list[0], v), 'ok');
});

test('kesiti girilmemiş devre: BOYUTLANDIR kesit seçip yazar; seçemiyorsa hiçbir ölçüt "uygun" değildir', () => {
  const O = proje([pano('ADP', { feeder: hat(25, 5) }, [yuk('1', 3, 10, ''), yuk('2', 10, 10, 6)])]);
  assert.equal(rowStatus(O.P.list[0], O.m().get('ADP').rows[0]), 'unchecked');
  let d = runDimension({}); assert.deepEqual([d.rows[0].changed, d.rows[0].from.S, d.rows[0].to.S], [true, null, 1.5]);
  assert.match(dimensionCsv(d).split('\r\n')[1], /"—";"1,5"/);
  O.P.list[0].circuits[0].sizeLock = true; d = runDimension({});
  assert.deepEqual(Object.values(d.rows[0].criteria).map((c) => c.status), ['unchecked', 'unchecked', 'unchecked', 'unchecked']); assert.equal(d.rows[0].changed, false); assert.equal(d.rows[0].status, 'unchecked');
  assert.match(dimensionCsv(d).split('\r\n')[1], /"—";"—"/);
  delete O.P.list[0].circuits[0].sizeLock; applyDimension(O.P, runDimension({})); assert.equal(O.P.list[0].circuits[0].S, 1.5); assert.equal(rowStatus(O.P.list[0], O.m().get('ADP').rows[0]), 'ok');
});

test('jeneratör yük listesi sürücünün giriş güç katsayısını PANO ile aynı kullanır; değişince liste eski sayılır', () => {
  const p = (pf) => [pano('MCC', { feeder: hat(240, 5) }, ['1', '2'].map((no) => ({ no, desc: 'Pompa', kind: 'motor', phase: '3F', P: 75, eta: 0.94, cos: 0.87, kst: 7, start: 'VFD', ...(pf ? { pfIn: pf } : {}), L: 20, S: 95, Spe: 50, cable: 'NYY 3x95+50', curve: 'C', In: 0 })))];
  proje(p()); const a = genLoadsFromPanels(p(), computeProject(p(), SRC)), b = genLoadsFromPanels(p(0.7), computeProject(p(0.7), SRC)), kVA = (l) => l.reduce((s, x) => s + x.kW / x.eta / x.cos, 0), r = computeProject(p(0.7), SRC).get('MCC');
  assert.ok(Math.abs(kVA(b) - 228) < 0.1); assert.ok(Math.abs(kVA(b) - r.Pt / r.cos) < 0.1); assert.ok(kVA(a) < 184); assert.notEqual(genLoadsSign(a), genLoadsSign(b));
});

test('elle girilen Ik3 hesaplanandan küçükse seçicilik "tam" olmaz', () => {
  const sev = (Ik3) => { const p = examplePanel(); Object.assign(p, { Ze: 0.1, Ik3, Icn: 36, mainIn: 400, mainKind: 'MCCB', mainIi: 4000 }); Object.assign(p.feeder, { L: 20, S: 240, cable: 'NYY 4x240' }); return computeProject([p], { ...SRC, Sr: 1000 }).get(p.name).rows.map((r) => r.sel.level); };
  assert.deepEqual(sev(3), sev('')); assert.ok(sev(3).every((x) => x === 'kısmi'));
  assert.ok(sev(60).every((x) => x === 'kısmi'));
});

test('olanaksız Ze ya da faz gerilimi: pano "uygun" değildir; boyu girilmemiş beslemede Ik3 üst sınır yazılır', () => {
  const st = (x) => { const p = Object.assign(examplePanel(), { Ze: 0.3, Ik3: 5 }, x); return panelStatus(p, computeProject([p]).get(p.name)); };
  assert.equal(st({}).status, 'ok'); assert.equal(st({ U: 690, U1: 400 }).level.some((q) => q.code === 'PNL.PDATA'), false); assert.equal(st({ U: 230, U1: 230 }).level.some((q) => q.code === 'PNL.PDATA'), false);
  for (const x of [{ Ze: 0.0003 }, { U1: 400 }]) { const s = st(x); assert.equal(s.status, 'unchecked'); assert.ok(s.level.some((q) => q.code === 'PNL.PDATA')); }
  const p = Object.assign(examplePanel(), { Ze: '', Ik3: '', Icn: 20 }); Object.assign(p.feeder, { cable: 'NYY 4x50', S: 50, L: '' });
  const icn = () => panelStatus(p, computeProject([p], { ...SRC, Sr: 1000 }).get(p.name)).level.find((q) => q.code === 'PNL.ICN');
  assert.match(icn().text, /Ik3 üst sınırdır/); p.feeder.L = 20; assert.equal(icn(), undefined);
});

test('cetvel çizimle uyumsuzlaşınca yerleştirilmiş şema eski sayılır, asistan "uygun" demez', () => {
  const doc = new CadDocument(); doc.units = 4;
  const ekle = (id, x, no, W) => { const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); const e = { type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }; setAttr(doc, e, 'PANO', 'TP-1'); setAttr(doc, e, 'DEVRE', no); setAttr(doc, e, 'GUC', W); doc.commit('ekle', [{ id, before: null, after: e }]); };
  const pn = { ...newPanel(), name: 'TP-1', ks: 1, supply: 'trafo', Ze: 0.2, Ik3: 4, Icn: 6, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits: [] }, list = [pn], project = { cur: 0, ext: {}, source: null, list };
  for (const no of ['1', '2']) { ekle(`${no}a`, 0, no, '300'); ekle(`${no}b`, 1000, no, '300'); doc.commit('g', [{ id: `${no}r`, before: null, after: { type: 'LWPOLYLINE', layer: 'E-LINYE', _circuit: `TP-1/${no}`, flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10000, y: 0, bulge: 0 }] } }]); }
  syncPanel(pn, doc, 0.001, { extraPct: 0, vertical: 0, autoPhase: true, panels: ['TP-1'] });
  setHost({ ...getHost(), modelDoc: doc, doc, project: () => project, saveProject() {} });
  const not = () => driftNote(driftFor(scheduleDrift(doc, list, { unitM: 0.001 }), list, pn)), eski = () => evaluate(createContext({ doc, project }), {}).findings.filter((f) => f.code === 'PANO.CIZIMESKI').length;
  assert.equal(not(), ''); doc.addEntities('tek', panelEntities(doc, pn, [50000, 50000], 100, list).entities);
  assert.equal(eski(), 0); let a = panelSchedule(project, { panel: 'TP-1' }, doc); assert.deepEqual([a.panel.status, ...a.rows.map((r) => r.verdict)], ['ok', 'ok', 'ok']);
  ekle('yeni', 5, '2', '3000'); assert.ok(not());
  assert.equal(eski(), 1); a = panelSchedule(project, { panel: 'TP-1' }, doc); assert.deepEqual([a.panel.status, ...a.rows.map((r) => r.verdict)], ['unchecked', 'unchecked', 'unchecked']);
  assert.ok(a.uyarilar.some((w) => /çizimle uyumlu değil/.test(w))); assert.equal(panelSchedule(project, {}, doc).panels[0].unchecked_rows, 2);
});

test('asistan pano düzeyi sonucu da bildirir', () => {
  const q = Object.assign(examplePanel(), { Ze: 0.3, Ik3: 5, sys: 'IT' }), c = panelSchedule({ list: [q], source: null }, {});
  assert.equal(c.panels[0].status, 'bad'); assert.ok(c.uyarilar.some((w) => /yalıtım izleme/.test(w)));
});

test('süre yazmayan yangın sınıfı süre kuralını karşılamış sayılmaz', () => {
  const rule = normalizeFireRule({ cats: { 'yangin-pompasi': { required: true, minMinutes: 90, system: false } }, verified: true }), f = (fireClass) => checkRow({ no: '1', desc: 'Yangın pompası', fireClass, cable: 'NHXH', L: 30, S: 10 }, rule, { label: 'AP/1' });
  assert.deepEqual(f('PH90'), []); assert.equal(f('PH30')[0].severity, undefined);
  for (const c of ['IEC60331', 'EN50200']) { assert.equal(f(c).length, 1); assert.equal(f(c)[0].severity, 'unchecked'); assert.match(f(c)[0].message, /90 dk gereksinimi kontrol edilemedi/); }
});

test('eğrisi girilmemiş gG sigorta grafikte ve çizimde hata değil, sınır değerleriyle değerlendirildiği bilgisiyle yazılır', () => {
  const g = (In, x) => newTccDevice('FUSE', { In, name: `gG ${In}`, ...x }), yazi = (d) => tccChartModel({ devices: [d] }).legend.map((x) => x.label).join();
  assert.match(yazi(g(160)), /IEC 60269 gG sınır değerleriyle/); assert.doesNotMatch(yazi(g(160)), /Sigorta eğrisi yok/);
  assert.match(yazi(g(7)), /Sigorta eğrisi yok/);
});

test('rapor: tali pano beslemesinin adı ve eksik girdi sözü', async () => {
  const L = (await rapor(proje([pano('ADP', { feeder: hat(35, 5) }, [yuk('1', 10, 10, 6)]), pano('TP-1', { parent: 'ADP', feeder: hat(10, '') }, [yuk('1', 5, 5, 6)])]))).join('\n');
  assert.match(L, /kontrol edilemeyen devreler: ADP → TP-1/); assert.doesNotMatch(L, /ADP\/ ?→|kontrolü yapılmadı|denetimi yapılmayan devreler/);
});

test('FV şeması pencereden fazlasını söylemez: doğrulanmamış kablo verisi "uyarılarla" yazılır', () => {
  const el = { fuse: { Un: 1100 }, spd: { lps: 'no', dc: { type: '2', Ucpv: 1100, Iscpv: 60, Up: 3.5, lead: 0.3 }, UwInv: 6, Lcable: 8 }, ac: { L: 10, Lspd: 5, spd: { type: '2', Uc: 275, Up: 1.5, lead: 0.3 } }, string: { L: 30 }, main: { L: 40 } };
  const r = analyzePvElec({ id: 'fv-1', name: 'Çatı A', module: MOD, inverter: { ...INV, inputsPerMppt: 2, Isc_max_mppt_A: 40, Imax_mppt_A: 40, Vac_V: 400 }, site: SITE, config: { ns: 18, np: 3, nInv: 1 } }, el, { sit: { lps: false } });
  assert.equal(elecWorst(r), 'info'); assert.match(elecVerdict(r), /uyarılarla/);
  assert.match(buildPvSld(r, { s: 10 }).ents.filter((e) => e.type === 'TEXT').map((e) => e.text).join('|'), /denetimler uygun — UYARILARLA \(GESDC\): PVE\.DATA/);
});
