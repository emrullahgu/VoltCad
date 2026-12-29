// Uçtan uca müstakil ev: tek fazlı abonelik → üç faz, 11 → 22 kW araç şarjı, FV ve sonradan batarya, TT → TN-C-S, 45 m uzakta
// bahçe evi, mimarın yeni planı. Hızlı iş: AUTODEVRE, otomatik boyutlandırma ve rapor, varsayılan değerlerle.
// Beklenen değerler buradaki el bağıntılarıyla bulunur; her değişiklikten sonra aynı değeri gösteren yerler karşılaştırılır.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newItemId } from '../src/itemid.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, tagPanel, isLoadSymbol, panelLocation, syncPanel } from '../src/electrical.js';
import { loadItems, planCircuits, autoCircuitChanges, applyCircuitKinds, commitWithPanels, scheduleDrift, auditInstallation, driftNote } from '../src/autocircuit.js';
import { labelDrift, labelUpdates } from '../src/routelabel.js';
import { newPanel, computeProject, panelStatus, rowStatus, panelCsv } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { evaluate } from '../src/rules.js';
import { electricalReport } from '../src/elreport.js';
import { applyDimension } from '../src/net/dimension.js';
import { normalizeNet, buildNetModel } from '../src/net/model.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { runDimension } from '../src/ext/dimension.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeGridConn } from '../src/ext/gridconn.js';
import { commitNet } from '../src/ext/netmodel.js';
import { topology, modesOf, feedPath } from '../src/net/opmodes.js';
import { analyzePvEarthing } from '../src/pv/earthing.js';
import { normalizeElec } from '../src/pv/elecdesign.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const RT3 = Math.sqrt(3);
const c = (no, desc, kind, phase, P, cos, L, cable, S, x = {}) => ({ no, desc, kind, phase, P, cos, L, cable, S, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A', ...x });
const eski = (() => { try { return getHost(); } catch { return null; } })();
after(() => { if (eski) setHost(eski); });

let W, doc, P;
const pano = (n) => P.list.find((p) => p.name === n), m = () => computeProject(P.list, P.source);
const durum = (n) => panelStatus(pano(n), m().get(n));
const kodlar = () => evaluate({ doc, project: P }).findings;
const ev = (circuits = [], x = {}) => ({ cur: 0, source: null, ext: {}, list: [{ ...newPanel(), name: 'EV', ks: 1, Ik3: 4, Ze: 0.3, feeder: { cable: 'NYY 5x16', S: 16, L: 10, mat: 'Cu' }, circuits, ...x }] });
const sarj = (kW, x = {}) => c('9', 'EV şarj ünitesi', 'diger', '3F', kW, 1, 18, 'NYY 5x4', 4, { rcdType: 'B', ...x });
const bahce = (circuits) => ({ ...newPanel(), name: 'BAHCE', parent: 'EV', ks: 1, Ik3: 2, feeder: { cable: 'NYY 5x10', S: 10, L: 45, mat: 'Cu' }, circuits });
function kur(proje) {
  W = cizim(); doc = W.doc; P = proje; doc.units = 5; // cm
  setHost({ ...getHost(), modelDoc: doc, project: () => P, saveProject() {}, unitMm: () => 10 });
}
const ag = (sources, system = 'TN-S') => commitNet(normalizeNet({ system, sources }), 'ağ');
const FV = (bus, Sr = 10) => ({ id: 'FV1', kind: 'pv', name: 'FV', bus, role: 'normal', params: { Ur: 400, Sr, Ilimit: 1.2 } });
const BAT = (bus) => ({ id: 'BAT', kind: 'storage', name: 'Batarya', bus, role: 'normal', params: { Ur: 400, Sr: 5, Ilimit: 1.2 } });
const ins = (name, x, y) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); return { type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 30, yScale: 30, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }; };
/** AUTODEVRE'nin yaptığı iş, varsayılan seçeneklerle */
function autodevre(ids, n) {
  const pn = pano(n), start = panelLocation(doc, n), { items } = loadItems(doc, ids, { VC_SPOT: 100, VC_PRIZ_TOPRAKLI: 300 });
  const plan = planCircuits(items, start, { limits: { aydinlatma: { maxCount: 10 }, priz: { maxCount: 4 } } }); plan.forEach((q, i) => { q.no = String(i + 1); });
  const out = autoCircuitChanges(doc, plan, { pano: n, start, newId: newItemId, textHeight: 10, rowOf: () => null });
  commitWithPanels({ project: () => P, saveProject() {} }, doc, 'AUTODEVRE', out.changes, [n], ([p]) => { const r = syncPanel(p, doc, 0.01, { autoPhase: false, panels: P.list.map((q) => q.name) }); applyCircuitKinds(p, plan, r.added); });
}
/** Aynı değeri gösteren yerler */
function karsilastir(ad) {
  const r = m(), D = runDimension({}), L = computeLoadFlow().L;
  for (const x of D.rows) {
    const q = r.get(x.pano).rows[x.index], k = `${ad} ${x.pano}/${x.no}`;
    assert.ok(x.Ib >= q.I * 0.995, `${k}: BOYUTLANDIR Ib ${x.Ib} < cetvel ${q.I}`);
    if (!x.changed) near(x.criteria.c1.Iz, q.IzC, 1e-9, `${k} Iz`);
  }
  assert.ok(L.converged, ad);
  const sort = (rows) => rows.map((x) => [x.item, x.qty]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  assert.deepEqual(sort(costQuantities(P.list, doc, P.source).rows), sort(projectBoq(P.list, doc, P.source).rows), `${ad}: METRAJ = MALIYET`);
  for (const p of P.list) { // pano penceresi "uygun" diyorsa kural denetimi o panoda kesin uygunsuzluk bulmaz; CSV aynı sonucu yazar
    const st = panelStatus(p, r.get(p.name)).status, hata = kodlar().filter((f) => f.refs.panel === p.name && f.severity === 'error').map((f) => f.code);
    assert.equal(st === 'bad', hata.length > 0, `${ad} ${p.name}: ${st} ↔ ${hata}`);
    assert.equal(/Denetim: UYGUN(?! DEĞİL)/.test(panelCsv(p, P.list, P.source)), st === 'ok', `${ad} ${p.name} CSV`);
  }
  return r;
}

test('proje: AUTODEVRE → üç faz → 22 kW → bahçe evi → yeni plan; her adımda bütün yerler uyuşur, .vcad ve DXF aynı sonucu verir', async () => {
  kur(ev([], { feeder: { cable: 'NYY 3x16', S: 16, L: 10, mat: 'Cu' } }));
  const p = ins('VC_ANA_PANO', 0, 0); tagPanel(doc, p, 'EV');
  const ids = doc.addEntities('ev', [p, ...[1, 2, 3].map((i) => ins('VC_SPOT', 200 * i, 300)), ...[1, 2, 3, 4, 5].map((i) => ins('VC_PRIZ_TOPRAKLI', 200 * i, 100)), ins('VC_DATA', 50, 50), ins('VC_TV', 70, 50)]);
  autodevre(ids.filter((id) => isLoadSymbol(doc.items.get(id).e)), 'EV');
  // 3 × 100 W ve 4 + 1 × 300 W; varsayılan: hepsi L1 (tek fazlı abonelik)
  assert.deepEqual(pano('EV').circuits.map((r) => [r.no, r.P, r.phase]).map((x) => x.join()).sort(), ['1,0.3,L1', '2,1.2,L1', '3,0.3,L1']);
  let r = karsilastir('tek faz').get('EV');
  near(r.Imax, 300 / 230 / 0.95 + 1500 / 230 / 0.9, 1e-9); assert.equal(durum('EV').status, 'ok');
  // üç faz: devreler fazlara dağılır, besleme kablosu eski kalırsa söylenir
  pano('EV').circuits[1].phase = 'L2'; pano('EV').circuits[2].phase = 'L3';
  assert.deepEqual(durum('EV').level.map((q) => q.code), ['PNL.FEEDCABLE']); karsilastir('üç faz, eski kablo');
  pano('EV').feeder.cable = 'NYY 5x16'; karsilastir('üç faz'); assert.equal(durum('EV').status, 'ok');
  // araç şarjı 11 → 22 kW: 16 A → 32 A, 4 mm² (C yöntemi, 32 A) yeter; %e = 100·P·L/(k·S·U²)
  pano('EV').circuits.push(sarj(11));
  near(karsilastir('11 kW').get('EV').rows[3].I, 11000 / RT3 / 400, 1e-9);
  pano('EV').circuits[3].P = 22; r = karsilastir('22 kW').get('EV').rows[3];
  assert.equal(r.InUsed, 32); near(r.pct, (100 * 22000 * 18) / (56 * 4 * 400 ** 2), 1e-9);
  // bahçe evi 45 m: Ze = 0,3 + 1,2·2·45/(56·10) (+ X) Ω
  P.list.push(bahce([c('1', 'Aydınlatma', 'aydinlatma', 'L1', 0.2, 0.95, 12, 'NYM 3x1,5', 1.5), c('2', 'Priz', 'priz', 'L2', 2, 0.9, 10, 'NYM 3x2,5', 2.5)]));
  const b = karsilastir('bahçe').get('BAHCE'); near(b.Ze, 0.3 + Math.hypot((1.2 * 2 * 45) / 560, 2 * 0.08 * 0.045), 1e-9); near(b.Pt, 2.2, 1e-9);
  // otomatik boyutlandırma: etiket cetvelle birlikte yenilenir
  pano('EV').circuits.find((q) => q.no === '2').In = 32; applyDimension(P, runDimension({})); doc.commit('etiket', labelUpdates(doc, P.list).changes);
  assert.deepEqual(labelDrift(doc, P.list), []); karsilastir('boyut'); assert.deepEqual(scheduleDrift(doc, P.list, { unitM: 0.01 }), []);
  W.go('U'); assert.equal(labelDrift(doc, P.list).length, 1); W.go('REDO');
  // kaydet / aç / DXF
  const M = projectBoq(P.list, doc).rows, { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), d2 = new CadDocument(); d2.loadNative(obj, 'x.vcad');
  assert.deepEqual(projectBoq(obj.panels.list, d2).rows, M); assert.deepEqual(projectBoq(P.list, await dxfRoundtrip(doc)).rows, M);
  assert.ok((await electricalReport(P.list, {}, P.source)).length > 5000);
  // mimarın yeni planı: sembolü olmayan çizimle cetvel "uygun" yazmaz
  const yeni = new CadDocument(); yeni.units = 4; const d = scheduleDrift(yeni, P.list, { unitM: 0.001 });
  assert.deepEqual(d.map((x) => `${x.pano}/${x.no}`), ['EV/1', 'EV/2', 'EV/3']);
  assert.match(panelCsv(pano('EV'), P.list, null, { drift: driftNote(d) }), /KONTROL EDİLEMEDİ/); assert.match(projectBoq(P.list, yeni).notes[0], /DİKKAT/);
});

test('araç şarjında A tipi KAK: PANO, CSV, TESISATDENETIM, rapor ve KURALDENETIM aynı sonucu verir', () => {
  kur(ev([sarj(11, { rcdType: 'A' }), c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5)]));
  assert.deepEqual(durum('EV').bad, ['9']); karsilastir('A tipi');
  assert.match(panelCsv(pano('EV'), P.list), /"Uygun değil";"KAK tipi A yetersiz/);
  assert.deepEqual(auditInstallation(doc, P, { unitM: 0.01 }).badRows.map((x) => [x.no, x.issues.length]), [['9', 1]]);
  assert.equal(kodlar().filter((f) => /RCDTYPE|PNL\.PROT/.test(f.code)).length, 1, 'bulgu ikilenmez');
  pano('EV').circuits[0].rcdType = 'B'; assert.equal(durum('EV').status, 'ok'); karsilastir('B tipi');
  // ana KAK A tipi: şarj ünitesinin DC kaçak akımı onu körleştirir (pano düzeyi)
  pano('EV').mainRcd = 300; assert.deepEqual(durum('EV').level.map((q) => q.code), ['PROT.RCDUPTYPE']); karsilastir('ana KAK');
  pano('EV').mainRcdType = 'B'; assert.equal(durum('EV').status, 'ok');
});

test('üç fazlı yük 3 damarlı besleme kablosuyla "uygun" çıkmaz; tek fazlı evde 3 damar doğrudur', () => {
  kur(ev([c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5), c('2', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5)], { feeder: { cable: 'NYY 3x16', S: 16, L: 10, mat: 'Cu' } }));
  assert.equal(durum('EV').status, 'ok');
  pano('EV').circuits[1].phase = 'L2'; assert.equal(durum('EV').status, 'bad'); assert.ok(kodlar().some((f) => f.code === 'PNL.FEEDCABLE'));
  pano('EV').circuits[1].phase = 'L1'; pano('EV').circuits.push(sarj(11)); assert.equal(durum('EV').status, 'bad');
  pano('EV').feeder.cable = 'NYY 4x16'; assert.equal(durum('EV').status, 'ok');
});

test('bahçe evindeki FV, besleme hattının akımını ve gerilim düşümünü sıfırlamaz: gece bütün yük şebekeden gelir', () => {
  kur(ev([c('1', 'Priz', 'priz', 'L2', 1.8, 0.9, 12, 'NYM 3x2,5', 2.5)])); P.list.push(bahce([sarj(22, { cable: 'NYY 5x10', S: 10, L: 5 })]));
  const I = 22000 / RT3 / 400, e = (100 * 22000 * 45) / (56 * 10 * 400 ** 2);
  const satir = () => runDimension({}).rows.find((x) => x.no === '→BAHCE');
  for (const [ad, src] of [['FV yok', []], ['FV evde', [FV('EV')]], ['FV bahçede', [FV('BAHCE')]], ['FV + batarya bahçede', [FV('BAHCE'), BAT('BAHCE')]]]) {
    ag(src); const x = satir();
    near(x.Ib, I, 0.03, ad); assert.ok(x.Ib >= I, ad); near(x.criteria.c4.pct, e, 0.03, ad); karsilastir(ad);
    const L = computeLoadFlow().L; near(Math.max(...L.S.branches.get('B:EV/→BAHCE').mag.slice(0, 3)), I, 0.03, ad);
    assert.equal(L.issues.some((i) => i.code === 'genIdle'), src.length > 0, ad); assert.ok(!L.issues.some((i) => /inverterLimit|sourceOverload/.test(i.code)), ad);
  }
  // üretimli durum GESBAGLANTI'dadır: 10 kVA FV, %25 yükte şebekeye güç verir
  ag([FV('BAHCE')]); assert.ok(computeGridConn().A.export.P > 0);
  // şebekesiz adada eviriciyi izleyecek kaynak yoktur: adayı o besler
  const M = buildNetModel({ project: P, net: normalizeNet({ sources: [BAT('EV')], switches: { 'M:EV': { normal: 'open' } } }) }), L = runLoadFlow({ M });
  assert.ok(L.converged); near(Math.max(...L.S.branches.get('B:EV/→BAHCE').mag.slice(0, 3)), I, 0.03, 'ada');
});

test('üretim ve şarj akımı besleme korumasını aşarsa GESBAGLANTI söyler: cetvel korumayı yalnız yükten seçer', () => {
  kur(ev([])); P.list.push(bahce([c('1', 'Aydınlatma', 'aydinlatma', 'L1', 0.3, 0.95, 12, 'NYM 3x1,5', 1.5)]));
  const bul = (src) => { ag(src); return computeGridConn().A.issues.filter((i) => i.code === 'GEN.FEED'); };
  assert.equal(m().get('BAHCE').main, 6); assert.deepEqual(bul([]), []); assert.deepEqual(bul([FV('BAHCE', 3)]), [], '3 kVA: 4,3 A < 6 A');
  const f = bul([FV('BAHCE', 15)]); // en düşük yük %25; yüksüz fazlarda (L2, L3) akım 15000/(√3·400) = 21,7 A
  assert.deepEqual(f.map((i) => i.data.In), [6, 6]); for (const i of f) near(i.data.I, 15000 / RT3 / 400, 0.02);
  Object.assign(pano('BAHCE'), { mainIn: 25 }); pano('EV').mainIn = 25; assert.deepEqual(bul([FV('BAHCE', 15)]), []);
  pano('BAHCE').mainIn = ''; assert.equal(bul([{ ...BAT('BAHCE'), params: { Ur: 400, Sr: 15 } }]).length, 1, 'batarya');
});

test('besleme ağacı: bahçe evindeki FV üst panonun, besleme şalterinin ve topraklama sisteminin yerine geçmez', () => {
  kur(ev([])); P.list.push(bahce([c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5)]));
  const yol = (sources) => { const net = normalizeNet({ grid: { earthing: 'TT' }, sources }), M = buildNetModel({ project: P, net }), T = topology(M, modesOf(M)[0]); return [feedPath(T, 'C:BAHCE/1').map((x) => x.node), T.busSys.get('P:BAHCE'), T.energized.size - sources.length]; };
  const once = yol([]); assert.deepEqual(once.slice(0, 2), [['SRC', 'P:EV', 'P:BAHCE', 'C:BAHCE/1'], 'TT']);
  assert.deepEqual(yol([FV('BAHCE'), BAT('BAHCE')]), once);
});

test('FV / batarya eklenince: şebeke verisi girilmemişse ideal şebekenin akımı panoya girilen Ik3 yerine geçmez', () => {
  kur(ev([c('1', 'Priz', 'priz', 'L2', 1.8, 0.9, 12, 'NYM 3x2,5', 2.5)]));
  ag([FV('EV'), BAT('EV')]); // evirici katkısı 1,2·(10 + 5) kVA/(√3·400 V) = 26 A
  assert.equal(durum('EV').status, 'ok'); assert.equal(m().get('EV').Ik3, 4); karsilastir('FV');
  assert.ok(!computeGridConn().A.issues.some((i) => /^GEN\.ICN/.test(i.code)));
  ag([FV('EV', 200)]); near(m().get('EV').Ik3, 4 + (1.2 * 200) / (RT3 * 400), 1e-3, 'büyük evirici katkısı eklenir');
  pano('EV').Icn = 4.1; assert.equal(durum('EV').status, 'bad');
  // ikinci besleme evirici değilse katkısı bilinmez: ne "uygun" ne "uygun değil"
  pano('EV').Icn = 6; ag([{ id: 'S2', kind: 'grid', name: 'S2', bus: 'EV', role: 'normal', params: { Un: 400 } }]);
  assert.equal(durum('EV').status, 'unchecked'); pano('EV').Icn = 3; assert.equal(durum('EV').status, 'bad', 'girilen Ik3 tek başına aşıyor');
});

test('pano aşırı gerilim koruması (SPD) metrajda ve maliyette yer alır', () => {
  kur(ev([c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5)], { spd: { type: '2', Up: 1.5, Uc: 275, lead: 0.4 } })); P.list.push(bahce([])); P.list[1].spd = { type: '' };
  assert.deepEqual(projectBoq(P.list, null).rows.filter((r) => /SPD/.test(r.item)).map((r) => [r.item, r.qty]), [['Aşırı gerilim koruma cihazı (SPD) Tip 2', 1]]);
  karsilastir('SPD');
});

test('TT → TN-C-S: pano, FV topraklaması ve AC sistemi aynı sistemi kullanır', () => {
  kur(ev([c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5)], { Ra: 60 })); ag([], 'TT');
  const tasarim = { id: 'f', name: 'Çatı', module: MOD, inverter: INV, site: SITE, config: { ns: 18, np: 1, nInv: 1 } };
  const tt = (elec = null, IdN = 0.03) => { const r = analyzePvEarthing(tasarim, elec, { moduleClass: 'II', inverter: 'iso', isoMonitor: 'yes', tt: { IdN } }, { project: P, sit: { lps: false } }); return [r.elec.ac.sys, r.ok, r.checks.filter((k) => k.code === 'FV.TOPRAK.TT').map((k) => k.ok)]; };
  near(m().get('EV').rows[0].loop.V, 60 * 0.03, 1e-9); assert.equal(durum('EV').status, 'ok');
  assert.deepEqual(tt(), ['TT', true, [true]]); assert.deepEqual(tt(null, 1), ['TT', false, [false]], '60 Ω × 1 A = 60 V > 50 V'); assert.deepEqual(tt(null, null), ['TT', null, [null]]);
  assert.deepEqual(tt({ ac: { sys: 'TN-S' } }), ['TN-S', null, [null]], 'elle kalmış sistem: "uygun" denmez');
  assert.equal(normalizeElec({ ac: { sys: 'TT' } }).ac.sys, 'TT');
  ag([], 'TN-C-S'); assert.equal(m().get('EV').sys, 'TN-C-S'); assert.deepEqual(tt(), ['TN-C-S', true, []]); assert.deepEqual(tt({ ac: { sys: 'TT' } })[1], null);
  assert.ok(m().get('EV').rows[0].loop.Zs > 0.3, 'Zs = Ze + kablo'); karsilastir('TN-C-S');
  // bahçe evi kendi elektroduyla TT kalır: RA girilmeden "uygun" çıkmaz
  P.list.push({ ...bahce([c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5)]), sys: 'TT' });
  assert.equal(durum('BAHCE').status, 'unchecked'); pano('BAHCE').Ra = 100; assert.equal(durum('BAHCE').status, 'ok');
  assert.equal(rowStatus(pano('EV'), m().get('EV').rows[1]), 'ok'); karsilastir('bahçe TT');
});
