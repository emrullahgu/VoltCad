// Uçtan uca küçük klinik: grup 0 / 1 / 2 mekânlar, IT bölümü, KGK ve jeneratör, röntgen, yangın pompası, paralel kablo; sonra gerçek projelerdeki
// değişiklikler. Beklenen sayılar buradaki el bağıntılarıyla bulunur. 710 kuralları programda yoktur: hiçbir çıktı bu devrelere "uygun" diyemez.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { validate, dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, tagPanel, isLoadSymbol, syncPanel } from '../src/electrical.js';
import { auditInstallation, scheduleDrift } from '../src/autocircuit.js';
import { newPanel, computeProject, panelStatus, rowStatus, rowIssues, panelEntities, panelCsv, setPanelNet } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { protectionCheck, altSourcePanels } from '../src/net/protection.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { runMotorStart } from '../src/net/motorstart.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { dimensionProject } from '../src/net/dimension.js';
import { analyze as harmonik } from '../src/harmonics.js';
import { electricalReport } from '../src/elreport.js';
import { dropCircuitData } from '../src/panelkeys.js';
import { isMedicalText } from '../src/medical.js';
import { computeAll, genLoadsFromPanels, genLoadsSign } from '../src/ext/losses.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const c = (no, desc, kind, phase, P, cos, L, cable, S, x = {}) => ({ no, desc, kind, phase, P, cos, L, cable, S, curve: 'B', In: 0, rcd: kind !== 'motor', rcdIdn: 30, rcdType: 'A', ...x });
const pano = (name, parent, cable, S, L, circuits, x = {}) => ({ ...newPanel(), name, parent, ks: 1, Ik3: '', Icn: 15, supply: parent ? '' : 'trafo', feeder: { cable, S, L, mat: 'Cu' }, circuits, ...x });
const klinik = () => ({ cur: 0, ext: {}, source: { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 }, list: [
  pano('ADP', '', '4x120', 120, 20, [c('1', 'Röntgen', 'diger', '3F', 60, 0.9, 30, 'NYY 5x70', 70, { curve: 'D', In: 125, rcd: false }), c('2', 'Yangın pompası', 'motor', '3F', 11, 0.86, 40, 'NHXMH 5x10', 10, { curve: 'D', eta: 0.9, kst: 6 })], { Icn: 25, mainKind: 'MCCB', feeder: { cable: 'NYY 4x120', S: 120, Spe: 120, n: 2, L: 20, mat: 'Cu' } }),
  pano('KGK-P', 'ADP', 'NYY 5x25', 25, 15, [c('1', 'Acil aydınlatma', 'aydinlatma', 'L1', 0.5, 0.95, 25, 'NYM 3x1,5', 1.5), c('2', 'Sunucu', 'diger', 'L2', 3, 0.95, 20, 'NYM 3x4', 4)]),
  pano('G2', 'KGK-P', 'NYY 5x10', 10, 20, [c('1', 'Ameliyathane priz', 'priz', 'L1', 2, 0.9, 15, 'NYM 3x2,5', 2.5, { rcd: false }), c('2', 'Ameliyat lambası', 'aydinlatma', 'L2', 0.5, 0.95, 12, 'NYM 3x1,5', 1.5, { rcd: false })], { sys: 'IT', med: '2' }),
  pano('G1', 'ADP', 'NYY 5x10', 10, 20, [c('1', 'Oda 3 priz', 'priz', 'L1', 2, 0.9, 15, 'NYM 3x2,5', 2.5), c('2', 'Aydınlatma', 'aydinlatma', 'L2', 0.5, 0.95, 12, 'NYM 3x1,5', 1.5)], { med: '1' }),
  pano('G0', 'ADP', 'NYY 5x6', 6, 20, [c('1', 'Bekleme priz', 'priz', 'L3', 1.5, 0.9, 15, 'NYM 3x2,5', 2.5)], { med: '0' }),
  pano('IDARI', 'ADP', 'NYY 5x6', 6, 25, [c('1', 'Büro priz', 'priz', 'L2', 1.5, 0.9, 15, 'NYM 3x2,5', 2.5)]),
] });
const NET = () => ({ system: 'TN-S', sources: [{ id: 'JEN', kind: 'gen', bus: 'ADP', params: { Sr: 250 } }, { id: 'KGK', kind: 'ups', bus: 'KGK-P', params: { Sr: 20 } }], modes: [
  { id: 'N', name: 'Normal', kind: 'normal', sw: {} }, { id: 'J', name: 'Jeneratör', kind: 'emergency', sw: { 'M:ADP': 'open', 'Q:JEN': 'closed' } }, { id: 'K', name: 'KGK', kind: 'emergency', sw: { 'B:ADP/→KGK-P': 'open', 'Q:KGK': 'closed' } }] });
const ad = (P, n) => P.list.find((p) => p.name === n);
const st = (P, n) => panelStatus(ad(P, n), computeProject(P.list, P.source).get(n));

let sonHost, prevNet = null;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } prevNet = setPanelNet(null); });
after(() => { setPanelNet(null); prevNet?.(); if (sonHost) setHost(sonHost); });
const agla = (net, fn) => { const off = setPanelNet(() => net); try { return fn(); } finally { off(); } };

/** Aynı değeri gösteren yerler birbiriyle uyuşur */
function tutarli(P, where, doc = null) {
  const m = computeProject(P.list, P.source), B = projectBoq(P.list, doc, P.source).rows;
  assert.deepEqual(B.map((r) => [r.item, r.qty]).sort(), costQuantities(P.list, doc, P.source).rows.map((r) => [r.item, r.qty]).sort(), `${where}: METRAJ = MALIYET`);
  const L = P.list.reduce((s, p) => s + p.feeder.L * (p.feeder.n || 1) + p.circuits.reduce((q, r) => q + r.L * (r.n || 1), 0), 0);
  near(B.filter((r) => r.unit === 'm').reduce((s, r) => s + r.qty, 0), L, 1e-6, `${where}: kablo boyu n·L`);
  for (const p of P.list) for (const k of P.list.filter((x) => x.parent === p.name)) near(m.get(p.name).rows.find((r) => r.no === '→' + k.name).P, m.get(k.name).Pt, 2e-3, `${where}: ${k.name}`);
  for (const r of dimensionProject(P, { checkOnly: true, sc: () => null }).rows) if (!r.virtual) near(r.criteria.c4.pct ?? 0, m.get(r.pano).rows[r.index].pct ?? 0, 1e-9, `${where}: ${r.pano}/${r.no} %e`);
  return m;
}

test('klinik: talep, paralel ana besleme ve röntgen düşümü el hesabıyla aynı', () => {
  const P = klinik(), m = tutarli(P, 'ilk');
  near(m.get('KGK-P').Pt, 0.5 + 3 + 2.5, 1e-9);
  near(m.get('ADP').Pt, 60 + 11 / 0.9 + 6 + 2.5 + 1.5 + 1.5, 1e-9);
  const vd = (p, cos, L, S, n = 1) => (100 * p * 1000 * (L / (56 * S * n) + (0.08 * L / 1000 / n) * Math.tan(Math.acos(cos)))) / 400 ** 2;
  near(m.get('ADP').feed.pct, vd(m.get('ADP').Pt, m.get('ADP').cos, 20, 120, 2), 1e-9);
  near(m.get('ADP').rows[0].pct, vd(60, 0.9, 30, 70), 1e-9);
  near(m.get('ADP').rows[0].I, 60000 / (Math.sqrt(3) * 400 * 0.9), 1e-9);
});

test('tıbbi mekân: 710 kuralları denetlenmez, hiçbir çıktı "uygun" demez; tıbbi olmayan pano etkilenmez', async () => {
  const P = klinik(), IMD = (n) => st(P, n).level.some((q) => q.code === 'PROT.IT_IMD');
  // TN panodan beslenen IT bölümünde yalıtım izleme yoksa PANO da KURALDENETIM gibi kesin uygunsuz der
  assert.equal(st(P, 'G2').status, 'bad'); assert.ok(IMD('G2') && !IMD('G1')); ad(P, 'G2').imd = true; assert.ok(!IMD('G2'));
  for (const n of ['G0', 'G1', 'G2', 'ADP']) assert.equal(st(P, n).status, 'unchecked', n);
  assert.equal(st(P, 'IDARI').status, 'ok'); // karşılaştırma: aynı değerlerle tıbbi olmayan pano
  const m = computeProject(P.list, P.source);
  for (const n of ['G0', 'G1', 'G2']) for (const r of m.get(n).rows) { assert.equal(rowStatus(ad(P, n), r), 'unchecked'); assert.match(rowIssues(ad(P, n), r).map((i) => i.text).join(), new RegExp(`grup ${n[1]}.*60364-7-710`)); }
  for (const n of ['G0', 'G1']) { const s = panelCsv(ad(P, n), P.list, P.source); assert.doesNotMatch(s, /Denetim: UYGUN(?! DEĞİL)/); assert.match(s, /60364-7-710/); }
  const d = new CadDocument(), yazi = panelEntities(d, ad(P, 'G1'), [0, 0], 10, P.list, P.source).entities.map((e) => e.text).join('\n');
  assert.match(yazi, /KONTROL EDİLEMEDİ/); assert.doesNotMatch(yazi, /Denetim: UYGUN(?! DEĞİL)/);
  const A = auditInstallation(d, P); assert.ok(A.uncheckedRows.some((r) => r.pano === 'G1' && r.no === '1' && r.issues.some((i) => /710/.test(i.text))));
  const satir = []; class Doc { constructor() { return new Proxy(this, { get: (_t, k) => (k === 'build' ? async () => satir : k === 'then' ? undefined : (...a) => { satir.push(JSON.stringify(a)); }) }); } }
  await electricalReport(P.list, {}, P.source, { Doc }); const rapor = satir.join('\n');
  assert.match(rapor, /60364-7-710/); assert.doesNotMatch(rapor, /koşulları sağlanmaktadır/);
  // röntgen açıklamadan tanınır; kullanıcı "tıbbi değil" diyebilir
  ad(P, 'ADP').med = 'no'; assert.equal(st(P, 'ADP').status, 'ok');
});

test('tıbbi mekân sözcükleri 13 dilde tanınır; benzer sözcükler tıbbi sayılmaz', () => {
  for (const s of ['AMELİYATHANE 1', 'Hasta odası priz', 'Yoğun bakım', 'Röntgen', 'KLİNİK', 'Operating room 2', 'X-ray', 'Patient room', 'OP-Saal', 'Krankenzimmer', 'Bloc opératoire', 'Hôpital', 'Quirófano', 'Rayos X', 'Sala operatoria', 'Ospedale', 'Centro cirúrgico', 'UTI leito 3', 'Sala operacyjna', 'Szpital', 'Операционная', 'Рентген', 'غرفة العمليات', 'الأشعة', '手术室', 'X光机', '手術室', 'レントゲン', '수술실', '엑스레이']) assert.ok(isMedicalText(s), s);
  for (const s of ['Büro priz', 'Araç muayene istasyonu', 'Alumbrado hasta la puerta', 'Hospitality suite', 'Операционная система', 'إضاءة طبيعية', 'クリーンルーム', 'Muhasebe', 'Klima', 'Meditation room', 'Kule vinç', 'Surge arrester', '']) assert.ok(!isMedicalText(s), s);
});

test('grup 1 mekân grup 2 olur: IT bölümü yalıtım izleme ve kendi döngü empedansı olmadan uygun sayılmaz, KAK istenmez', () => {
  const P = klinik(), g = ad(P, 'G1'), imd = () => protectionCheck(P).filter((x) => x.code === 'PROT.IT_IMD').map((x) => x.refs.panel);
  assert.deepEqual(imd(), ['G2'], 'TN panodan beslenen IT bölümü'); ad(P, 'G2').imd = true; assert.deepEqual(imd(), []);
  g.med = '2'; g.sys = 'IT'; for (const r of g.circuits) r.rcd = false;
  assert.deepEqual(imd(), ['G1']);
  let r = computeProject(P.list, P.source).get('G1');
  assert.deepEqual([r.Ze, r.zeDerived], [null, false], 'Ze ayırma trafosunun üzerinden türetilmez');
  assert.ok(r.rows.every((x) => x.loopMiss === 'Ze' && x.cumMiss === 'sep' && rowStatus(g, x) === 'unchecked')); assert.match(st(P, 'G1').level.map((q) => q.text).join(), /ayırma trafosu/);
  assert.ok(!rowIssues(g, r.rows[0]).some((i) => i.kind === 'rcd'), 'tıbbi IT priz devresine KAK önerilmez');
  g.med = 'no'; assert.ok(rowIssues(g, computeProject(P.list, P.source).get('G1').rows[0]).some((i) => i.kind === 'rcd')); g.med = '2';
  // aynı sonuç BOYUTLANDIR'da
  assert.deepEqual(dimensionProject(P, { checkOnly: true, sc: () => null }).rows.filter((x) => x.pano === 'G1').map((x) => x.criteria.c3.status), ['unchecked', 'unchecked']);
  // ikinci IT panosu Ze'yi ilkinden türetir: 2·Ia·Zs ≤ U; ikinci panoda IMD aranmaz
  g.Ze = 0.2; g.imd = true; P.list.push(pano('G1-B', 'G1', 'NYY 5x6', 6, 10, [c('1', 'Priz', 'priz', 'L1', 1, 0.9, 10, 'NYM 3x2,5', 2.5, { rcd: false })], { med: '2' }));
  r = computeProject(P.list, P.source).get('G1-B'); near(r.Ze, 0.2 + Math.hypot((1.2 * 10 / 56) * (2 / 6), (2 * 0.08 * 10) / 1000), 1e-9); assert.equal(r.rows[0].loop.ok, true); assert.deepEqual(imd(), []); assert.ok(!st(P, 'G1-B').level.some((q) => q.code === 'PROT.IT_IMD'), 'IT bölümünün içindeki panoda aranmaz');
  tutarli(P, 'grup 2');
});

test('jeneratör ve KGK beslemesi: PANO yalnız trafo ile hesaplanan kesmeye "uygun" demez; küçük jeneratörde BOYUTLANDIR, yük akışı ve kalkış uyarır', () => {
  const P = klinik(); for (const p of P.list) p.med = 'no'; ad(P, 'G2').sys = ''; for (const r of ad(P, 'G2').circuits) r.rcd = true;
  assert.equal(st(P, 'ADP').status, 'ok');
  const net = normalizeNet(NET()), sc = (proj) => scAnalyze(buildNetModel({ project: proj, net })), dim = () => dimensionProject(P, { checkOnly: true, net, sc }).rows.find((r) => r.pano === 'ADP' && r.no === '1').criteria.c3.status;
  assert.equal(dim(), 'bad'); // D125: Ia = 20·125 = 2500 A; jeneratörde Ik1 min bunun altında
  agla(net, () => {
    const q = st(P, 'ADP'); assert.equal(q.status, 'unchecked'); assert.ok(q.unk.includes('1')); assert.match(q.level.map((x) => x.text).join(), /başka kaynak/);
    assert.ok(!st(P, 'G1').unk.includes('1'), 'KAK ile kesme (Zs·IΔn ≤ U0) kaynak değişince de sağlanır');
  });
  assert.deepEqual([...altSourcePanels(P.list, { sources: [{ kind: 'ups', bus: 'P:kgk-p' }] })], ['KGK-P', 'G2']);
  assert.deepEqual([...altSourcePanels(P.list, { sources: [{ kind: 'pv', bus: 'ADP' }] })], []);
  assert.deepEqual([...altSourcePanels(P.list, { sources: [{ kind: 'gen', bus: 'X' }], couplings: [{ a: 'X', b: 'G0' }, { a: 'IDARI', b: 'X', dir: 'a2b' }] })], ['G0']);
  // jeneratör 250 → 60 kVA
  const yuk = (Sr) => { const N = NET(); N.sources[0].params.Sr = Sr; const M = buildNetModel({ project: P, net: N }), m = computeProject(P.list, P.source), mode = M.net.modes[1]; return { lf: runLoadFlow({ M, mode, panelRes: m }), ms: runMotorStart({ M, mode, panelRes: m }) }; };
  const a = yuk(250), b = yuk(60); assert.ok(!a.lf.issues.some((i) => i.code === 'sourceOverload')); assert.equal(a.ms.cases[0].ok, true);
  const S = b.lf.S.sources.get('SRC:JEN'); assert.ok(S.loading > 130); near(S.loading, (100 * S.kVA) / 60, 1e-9); assert.ok(b.lf.issues.some((i) => i.code === 'sourceOverload')); assert.equal(b.ms.cases[0].ok, false);
});

test('jeneratör yük listesi panolardan doldurulduktan sonra röntgen değişirse eski sonuç işaretlenir', () => {
  const P = klinik(); setHost({ app: {}, project: () => P, saveProject() {}, modelDoc: null, doc: null });
  const loads = genLoadsFromPanels(P.list, computeProject(P.list, P.source)); P.ext.losses = { gen: { loads, from: genLoadsSign(loads) } };
  let G = computeAll().gen; assert.ok(!G.stale);
  // el hesabı: Σ P/η/cosφ (ks = 1), % 80 yüklenme
  const S = (60 / 0.9 + 11 / 0.9 / 0.86 + [[0.5, 3, 0.95, 0.95], [2, 0.5, 0.9, 0.95], [2, 0.5, 0.9, 0.95]].reduce((s, [p, q, x, y]) => s + (p + q) / ((p * x + q * y) / (p + q)), 0) + 3 / 0.9);
  near(G.Scont, S / 0.8, 2e-3);
  ad(P, 'ADP').circuits[0].P = 90; G = computeAll().gen; assert.equal(G.stale, true); assert.match(G.warnings.join(), /Panolardan doldur/);
  delete P.ext.losses.gen.from; assert.ok(!computeAll().gen.stale, 'elle yazılan liste karşılaştırılmaz');
});

test('KGK ikiye çıkar: harmonik akımlar iki kat, THDi aynı; paralel kablo metrajda n·L', () => {
  const s = (n) => harmonik({ Un: 400, f: 50, src: 'sk', Sk: 10, loads: [{ name: 'ADP/→KGK-P', n, mode: 'I', I1: 30, cos: 1, spec: 'table', pct: { 3: 10, 5: 30, 7: 12 } }], sum: 'arith', cableOf: 'total' });
  const a = s(1), b = s(2); assert.deepEqual([a.errors, b.errors], [[], []]); near(b.I1, 2 * a.I1, 1e-9); near(b.THDi, a.THDi, 1e-9); near(a.THDi, 100 * Math.hypot(0.1, 0.3, 0.12), 1e-6);
  const P = klinik(), q = () => projectBoq(P.list, null, P.source).rows.find((r) => r.item === 'NYY 5x25').qty, once = q();
  ad(P, 'KGK-P').feeder.n = 2; assert.equal(q(), 2 * once); tutarli(P, 'KGK ×2');
});

test('röntgen başka panoya taşınır: toplam yük ve metraj tutar, eski devrenin ağ ayarı aynı numarayı alan devreye geçmez', () => {
  const P = klinik(), adp = ad(P, 'ADP'), pt = computeProject(P.list, P.source).get('ADP').Pt, net0 = normalizeNet({ switches: { 'B:ADP/1': { normal: 'open', poles: 4 }, 'B:ADP/2': { poles: 3 }, 'M:G1': { poles: 4 } }, loadConn: { 'C:ADP/1': { conn: 'ab' } } });
  P.ext = { faultsim: { devices: { 'B:ADP/1': { tccId: 'x' }, 'B:ADP/2': { tccId: 'y' } } }, motorstart: { sequence: { steps: [{ t: 0, motors: ['ADP/1', 'ADP/2'] }] } } };
  const [rx] = adp.circuits.splice(0, 1), net = dropCircuitData(P, adp, '1', net0);
  assert.deepEqual([Object.keys(net.switches), net.loadConn], [['B:ADP/2', 'M:G1'], {}]); assert.equal(net0.loadConn['C:ADP/1'].conn, 'ab');
  assert.deepEqual(P.ext, { faultsim: { devices: { 'B:ADP/2': { tccId: 'y' } } }, motorstart: { sequence: { steps: [{ t: 0, motors: ['ADP/2'] }] } } });
  assert.equal(dropCircuitData(P, adp, '9', net), net); adp.circuits.push({ ...adp.circuits[0] }); assert.equal(dropCircuitData(P, adp, '2', net), net, 'aynı numaralı satır duruyor'); adp.circuits.pop();
  P.list.push(pano('GORUNTU', 'ADP', 'NYY 5x70', 70, 10, [rx], { mainIn: 125, mainCurve: 'D' }));
  const m = tutarli(P, 'röntgen'); near(m.get('ADP').Pt, pt, 1e-6); assert.equal(m.get('ADP').rows.length, 1 + 5);
  assert.equal(st(P, 'GORUNTU').status === 'ok', false);
});

test('plan: sembollü oda, geri al / yinele, .vcad ve DXF sonrası grup, metraj ve cetvel aynı', async () => {
  const W = cizim(), doc = W.doc, P = klinik(); doc.units = 5;
  const ins = (name, x, y) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); return { type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 30, yScale: 30, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }; };
  const p = ins('VC_TALI_PANO', 0, 0); tagPanel(doc, p, 'G1'); const y = [ins('VC_PRIZ_TOPRAKLI', 200, 0), ins('VC_PRIZ_TOPRAKLI', 400, 0)];
  for (const e of y) { setAttr(doc, e, 'PANO', 'G1'); setAttr(doc, e, 'DEVRE', '1'); setAttr(doc, e, 'GUC', '1000'); }
  const ids = doc.addEntities('oda', [p, ...y]).filter((i) => isLoadSymbol(doc.items.get(i).e)); syncPanel(ad(P, 'G1'), doc, 0.01, {});
  assert.equal(ad(P, 'G1').circuits[0].P, 2); assert.deepEqual(scheduleDrift(doc, P.list, { unitM: 0.01 }), []);
  const B = projectBoq(P.list, doc, P.source).rows; W.ed.sel.clear(); W.ed.sel.add(ids[1]); W.go('ERASE'); assert.equal(scheduleDrift(doc, P.list, { unitM: 0.01 }).length, 1, 'silinen priz: cetvel eski'); W.go('U'); assert.deepEqual(projectBoq(P.list, doc, P.source).rows, B);
  W.go('REDO'); W.go('U'); assert.deepEqual(scheduleDrift(doc, P.list, { unitM: 0.01 }), []);
  const { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), d2 = new CadDocument(); d2.loadNative(obj, 'x.vcad');
  assert.deepEqual(obj.panels.list.map((q) => q.med), P.list.map((q) => q.med)); assert.deepEqual(projectBoq(obj.panels.list, d2, obj.panels.source).rows, B); assert.equal(st(obj.panels, 'G1').status, 'unchecked');
  validate(doc); assert.deepEqual(projectBoq(P.list, await dxfRoundtrip(doc), P.source).rows, B); tutarli(P, 'plan', doc);
});
