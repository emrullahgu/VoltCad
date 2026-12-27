// Uçtan uca iki proje: 1) cetvel → tek hat → SEMAURET → tel no → pano yerleşimi → sanal kablolama → malzeme listesi;
// 2) elle çizilmiş kumanda sayfaları (buton + kontaktör + klemens + kablo). Şema, pano, klemens planı ve malzeme listesinin
// düzenleme / kopya / silme / geri al / yeniden açma sonrasında birbirini tutması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { setHost } from '../src/ext-api.js';
import { newUid } from '../src/uid.js';
import { generate, circuitsFromPanels, resolveMacro, normalizeCircuit } from '../src/schemgen.js';
import { panelEntities, computeProject } from '../src/panel.js';
import { collectDevices, checkDevices, planNumbering, getTag, followerAssign, assignmentChanges } from '../src/devtag.js';
import { buildSchemNet, netFindings } from '../src/schemnet.js';
import { crossrefFindings } from '../src/crossref.js';
import { schemModel, schemRows, ercFindings } from '../src/schemrules.js';
import { planWireNumbers } from '../src/wirenum.js';
import { buildReport, normalizeForm } from '../src/reports.js';
import { analyzeCabinet, bomRows } from '../src/cabinet.js';
import { schemForPanel, schemConsistency, doorPlacements } from '../src/cabinet/schemdev.js';
import { evaluate } from '../src/rules.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/schemgen.js';
import '../src/ext/plcpages.js';
import '../src/ext/refdes.js';
import '../src/ext/devices.js';
import { runWireNumbering } from '../src/ext/schemnet.js';
import { computeFor } from '../src/ext/vwire.js';
import { cabinetOf, analyzeFor } from '../src/ext/cabinet.js';
import { refdesFromLibredwg } from '../src/refdesdxf.js';
import * as PLC from '../src/plc.js';
import { generatePages, scanPages } from '../src/plc/pages.js';
import { scanGenerated } from '../src/schemgen.js';
import { makeProject, INS } from './schemnet-fixture.js';

const near = (a, b) => Math.abs(a - b) < 1e-6;
const panel = (name, circuits, o = {}) => ({ name, U: 400, U1: 230, ks: 0.8, x: 0.08, method: 'C', ambient: 30, group: 1, feeder: { cable: 'NYY 5x25', L: 20, S: 25, mat: 'Cu' }, circuits, ...o });
const project1 = () => [
  panel('MCC1', [
    { no: '1', desc: 'Pompa 1', kind: 'motor', phase: '3F', P: 2.2, cos: 0.82, L: 30, cable: 'NYY-J 4x2,5', S: 2.5, curve: 'D' },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 15, cos: 0.85, L: 40, cable: 'NYY-J 7x10', S: 10, curve: 'D' },
    { no: '3', desc: 'Kompresör', kind: 'motor', phase: '3F', P: 55, cos: 0.86, L: 25, cable: '2XY 4x35', S: 35, curve: 'D' },
    { no: '4', desc: 'Priz', kind: 'priz', phase: 'L2', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', rcd: true },
  ], { mainRcd: 300 }),
  panel('TP2', [{ no: '1', desc: 'Aydınlatma', kind: 'ayd', phase: 'L1', P: 1, cos: 0.95, L: 20, cable: 'NYM 3x1,5', S: 1.5 }], { parent: 'MCC1' }),
  panel('TP3', [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L3', P: 2, cos: 0.95, L: 20, cable: 'NYM 3x2,5', S: 2.5 }], { parent: 'MCC1' }),
];
const toasts = [];
function host(doc, cur, list = [], ext = {}) {
  const project = { list, cur: 0, source: null, ext };
  const H = { modelDoc: doc, doc: cur, renderer: { request() {} }, toast: (m) => toasts.push(m), editor: { sel: new Set(), run() {} }, app: {}, project: () => project, saveProject() {}, unitMm: () => 1 };
  setHost(H);
  return H;
}
const bomForm = normalizeForm({ name: 'bom', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }, { field: 'tags' }], options: { maxTags: 500 } }).form;
const bom = (doc) => buildReport(bomForm, { doc, data: doc.vcRefdes }).rows;
/** Projenin dört belgesi: cihazlar, klemens planı, teller, malzeme listesi, pano etiketleri */
function snap(doc, list) {
  const rows = schemRows(schemModel(doc));
  const cab = list ? list.map((pn) => { const res = computeProject(list).get(pn.name); return analyzeCabinet({ pn, res, cab: {}, schem: schemForPanel(doc, pn, list) }).pack.placed.map((p) => p.tag).sort(); }) : null;
  return {
    devs: collectDevices(doc, doc.vcRefdes).map((d) => `${d.space}|${d.full}|${d.e.name}`).sort(),
    terms: rows.terminals.map((r) => `${r.strip}:${r.no}|${r.inner}|${r.outer}|${r.cable}`).sort(),
    wires: rows.wires.map((r) => `${r.no}|${r.uid}`).sort(),
    bom: bom(doc).map((r) => `${r.description}|${r.qty}|${r.tags}`).sort(), cab,
  };
}
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function viaDxf(src) {
  const buf = Buffer.from(writeDxf2004(src), 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries,
    blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: raw.entities,
    layouts: (raw.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    refdes: refdesFromLibredwg(raw.objects) }, 'geri.dxf');
  return doc;
}
const viaNative = (doc) => { const d2 = new CadDocument(); d2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 't.vcad'); return d2; };

test('tek hat: tali pano çıkışları ve ana KAK baraya oturur', () => {
  const list = project1(), doc = new CadDocument();
  const { entities, res } = panelEntities(doc, list[0], [0, 0], 2.5, list);
  assert.equal(res.rows.length, 6);
  const bus = entities.find((e) => e.lineweight === 13);
  const onBus = entities.filter((e) => e.type === 'LINE' && near(e.startPoint.x, e.endPoint.x) && near(e.startPoint.y, bus.startPoint.y) && e.endPoint.y < e.startPoint.y);
  assert.equal(onBus.length, 6);
  for (const l of onBus) assert.ok(l.startPoint.x > bus.startPoint.x && l.startPoint.x < bus.endPoint.x, 'çıkış bara üzerinde');
  assert.equal(entities.filter((e) => e.name === 'VC_KAK').length, 2, 'ana KAK + devre 4');
  // besleme hattı kesintisiz: şalter → KAK → bara
  const feed = entities.filter((e) => e.type === 'LINE' && near(e.endPoint.y, bus.startPoint.y) && e.startPoint.y > e.endPoint.y);
  assert.equal(feed.length, 1);
});

test('SEMAURET: tek fazlı ve KAK\'lı devre doğru kutupla çizilir; şema bulgusuz', () => {
  const c = (o) => normalizeCircuit({ panel: 'P', no: '1', load: 'priz', ...o });
  assert.equal(resolveMacro(c({ phase: '3F' })).macro.name, 'SEMAURET Besleme');
  assert.match(resolveMacro(c({ phase: 'L2' })).macro.name, /L2$/);
  assert.match(resolveMacro(c({ phase: '3F', rcd: true })).macro.name, /3F KAK$/);
  for (const phase of ['L1', 'L2', 'L3', '3F']) for (const rcd of [false, true]) {
    const doc = new CadDocument(), list = [panel('P', [{ no: '1', desc: 'x', kind: 'priz', phase, rcd, P: 2, cos: 0.9, L: 10, S: 2.5, cable: 'NYM' }])];
    assert.deepEqual(generate(doc, { circuits: circuitsFromPanels(list), panels: '*' }).warnings, []);
    const T = schemRows(schemModel(doc)).terminals;
    assert.deepEqual(T.map((r) => r.potential), phase === '3F' ? ['L1', 'L2', 'L3', 'N', 'PE'] : [phase, 'N', 'PE'], `${phase} ${rcd}`);
    assert.deepEqual(crossrefFindings(doc), []);
    const sn = buildSchemNet(doc);
    assert.deepEqual([...netFindings(sn), ...ercFindings(sn)].filter((f) => f.severity === 'error').map((f) => f.message), []);
    assert.equal(collectDevices(doc, doc.vcRefdes).filter((d) => d.letters === 'F').length, rcd ? 2 : 1);
  }
});

test('proje 1: cetvel → şema → pano → tel → malzeme listesi aynı etiketleri taşır', async () => {
  const list = project1(), doc = new CadDocument();
  const g = generate(doc, { circuits: circuitsFromPanels(list), panels: '*' });
  assert.deepEqual(g.warnings, []);
  const H = host(doc, doc, list);
  const wn = runWireNumbering({ scheme: 'sequential', place: 'wire' });
  assert.ok(wn.wires > 60);
  const ck = checkDevices(collectDevices(doc, doc.vcRefdes));
  assert.deepEqual([ck.duplicates.length, ck.mismatch.length, ck.missing.length, ck.invalid.length], [0, 0, 0, 0], 'kendi ürettiği şemada etiket bulgusu yok');

  // klemens planında motorun / sürücünün kendi uçları yok
  const rows = schemRows(schemModel(doc));
  assert.ok(rows.terminals.every((r) => r.dt.startsWith('-X')), rows.terminals.map((r) => r.dt).join());

  // pano: şemadaki her kutu yerleşimde, ana şalter kontaktörün etiketini almaz
  for (const pn of list) cabinetOf(pn);
  const A = analyzeFor(list[0]);
  const tags = A.pack.placed.map((p) => p.tag);
  assert.equal(new Set(tags).size, tags.length, `yinelenen pano etiketi: ${tags.filter((x, i) => tags.indexOf(x) !== i)}`);
  assert.equal(A.pack.placed.find((p) => p.key === 'main').tag, '-Q0');
  assert.deepEqual(schemConsistency({ md: doc, pn: list[0], schem: A.schem, A }).map((f) => f.code), ['PANO.KAPIYOK']);
  cabinetOf(list[0]).door.push(...doorPlacements(A.schem, A.enc, []));
  const A2 = analyzeFor(list[0]);
  assert.deepEqual(schemConsistency({ md: doc, pn: list[0], schem: A2.schem, A: A2 }), []);
  assert.ok(bomRows(A2).some((r) => /Kontaktör/.test(r.item)), 'pano malzemesinde kontaktör');

  // sanal kablolama: motor bağlantısı pano içi tel sayılmaz
  const V = computeFor(list[0], doc, {});
  assert.ok(!V.R.findings.some((f) => /-M\d/.test(f.message)));

  // malzeme listesi: her cihaz bir kez, klemens adedi = klemens planı
  const B = bom(doc);
  const devTags = collectDevices(doc, doc.vcRefdes).map((d) => d.full).sort();
  assert.deepEqual(B.filter((r) => !/^Klemens/.test(r.description)).flatMap((r) => r.tagList).sort(), devTags);
  assert.equal(B.filter((r) => /^Klemens/.test(r.description)).reduce((s, r) => s + r.qty, 0), rows.terminals.length);

  // yeniden açma: .vcad ve DXF
  const S0 = snap(doc, list);
  assert.deepEqual(snap(viaNative(doc), list), S0);
  assert.deepEqual(snap(viaDxf(doc), list), S0);

  // cetvel değişikliği şemaya karşı bildirilir
  list[0].circuits[0].P = 5.5; list[0].circuits.push({ no: '5', desc: 'Yeni', kind: 'priz', phase: 'L1', P: 1, cos: 1, L: 5, S: 2.5, cable: 'NYM' });
  let C = schemConsistency({ md: doc, pn: list[0], schem: schemForPanel(doc, list[0], list) });
  assert.deepEqual(C.map((f) => f.code).sort(), ['PANO.SEMAESKI', 'PANO.SEMAYOK']);
  assert.match(C.find((f) => f.code === 'PANO.SEMAESKI').message, /5,5 kW/);
  list[0].circuits.pop(); list[0].circuits[0].P = 2.2;
  const cut = list[0].circuits.splice(3, 1);
  C = schemConsistency({ md: doc, pn: list[0], schem: schemForPanel(doc, list[0], list) });
  assert.deepEqual(C.map((f) => f.code), ['PANO.SEMAESKI']);
  const ev = evaluate({ doc, project: H.project() });
  assert.ok((ev.findings || ev.messages || []).some((f) => f.code === 'PANO.SEMAESKI'), 'MESAJLAR');
  list[0].circuits.push(...cut);

  // silme + geri al
  const pd = doc.paperDoc(doc.layouts.find((L) => L._vcSchem));
  const coil = [...pd.items.entries()].find(([, it]) => it.e.name === 'VC_BOBIN' && getTag(it.e, 'DT') === '-K1');
  pd.commit('SİL', [{ id: coil[0], before: structuredClone(coil[1].e), after: null }]);
  const S1 = snap(doc, list);
  assert.ok(!S1.bom.some((x) => /-K1\b/.test(x)) && !S1.cab[0].includes('-K1'));
  pd.undo();
  assert.deepEqual(snap(doc, list), S0);
});

test('tel etiketi teli izler: taşı, sil, kopyala, böl, geri al', () => {
  const { doc, pd1 } = makeProject();
  host(doc, pd1);
  runWireNumbering({ scheme: 'sequential', place: 'wire' });
  const labels = () => [...pd1.items.entries()].filter(([, it]) => it.e._wno != null).map(([id, it]) => ({ id, e: it.e }));
  const [wid, wit] = [...pd1.items.entries()].find(([, it]) => it.e.type === 'LINE' && it.e._wire?.no);
  const L0 = labels();
  const lab = L0.find((l) => l.e._wno === wit.e.uid);
  const shift = (e, dx, dy) => { const c = structuredClone(e); for (const k of ['startPoint', 'endPoint']) c[k] = { ...c[k], x: c[k].x + dx, y: c[k].y + dy }; return c; };
  // taşı
  pd1.commit('TAŞI', [{ id: wid, before: structuredClone(wit.e), after: shift(wit.e, 100, 7) }]);
  let now = pd1.items.get(lab.id).e;
  assert.ok(near(now.startPoint.x, lab.e.startPoint.x + 100) && near(now.startPoint.y, lab.e.startPoint.y + 7));
  pd1.undo();
  assert.ok(near(pd1.items.get(lab.id).e.startPoint.x, lab.e.startPoint.x));
  // elle kaydırılmış etiket ötelenir, yerini kaybetmez
  pd1.commit('TAŞI', [{ id: lab.id, before: structuredClone(lab.e), after: shift(lab.e, 3, 3) }]);
  pd1.commit('TAŞI', [{ id: wid, before: structuredClone(pd1.items.get(wid).e), after: shift(pd1.items.get(wid).e, 10, 0) }]);
  now = pd1.items.get(lab.id).e;
  assert.ok(near(now.startPoint.x, lab.e.startPoint.x + 13) && near(now.startPoint.y, lab.e.startPoint.y + 3));
  pd1.undo(); pd1.undo();
  // tel + etiket birlikte taşınınca iki kez ötelenmez
  pd1.commit('TAŞI', [{ id: wid, before: structuredClone(pd1.items.get(wid).e), after: shift(pd1.items.get(wid).e, 10, 0) }, { id: lab.id, before: structuredClone(pd1.items.get(lab.id).e), after: shift(pd1.items.get(lab.id).e, 10, 0) }]);
  assert.ok(near(pd1.items.get(lab.id).e.startPoint.x, lab.e.startPoint.x + 10));
  pd1.undo();
  // sil
  pd1.commit('SİL', [{ id: wid, before: structuredClone(pd1.items.get(wid).e), after: null }]);
  assert.ok(!pd1.items.has(lab.id));
  pd1.undo();
  assert.equal(labels().length, L0.length);
  // kopya: etiket kopyaya bağlanır
  const w2 = { ...shift(wit.e, 0, -90), uid: newUid() }, l2 = { ...shift(lab.e, 0, -90), uid: newUid() };
  pd1.commit('KOPYALA', [{ id: 9e8, before: null, after: w2 }, { id: 9e8 + 1, before: null, after: l2 }]);
  assert.equal(pd1.items.get(9e8 + 1).e._wno, pd1.items.get(9e8).e.uid);
  assert.equal(pd1.items.get(lab.id).e._wno, wit.e.uid);
  pd1.undo();
  // böl: her parçanın etiketi olur
  const a = wit.e.startPoint, b = wit.e.endPoint, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: 0 };
  pd1.commit('KES', [{ id: wid, before: structuredClone(pd1.items.get(wid).e), after: { ...structuredClone(wit.e), endPoint: m } }, { id: 9e8, before: null, after: { ...structuredClone(wit.e), startPoint: m, uid: newUid() } }]);
  assert.equal(labels().length, L0.length + 1);
  assert.ok(labels().some((l) => l.e._wno === pd1.items.get(9e8).e.uid));
  pd1.undo();
  assert.equal(labels().length, L0.length);
});

test('proje 2: aynı DT\'li NO + NC buton tek cihaz; kopyası çakışma; DTNUM ve DTATA yan işlevleri taşır', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [
    INS('VC_BUTON_NO', 0, 0, { DT: '-S1', BN: '13-14' }), INS('VC_BUTON_NC', 0, 40, { DT: '-S1', BN: '21-22' }), INS('VC_LAMBA', 0, 80, { DT: '-S1', BN: 'X1-X2' }),
    INS('VC_BOBIN', 100, 0, { DT: '-Q1', BN: 'A1-A2', KONTAKLAR: '3P+1NO' }), INS('VC_KONTAK_NO', 100, 50, { DT: '-Q1', BN: '13-14' }), INS('VC_KLEMENS', 200, 0, { DT: '-X1', BN: '1' }),
  ]);
  let devs = collectDevices(doc, null);
  let ck = checkDevices(devs);
  assert.equal(ck.duplicates.length, 0); assert.equal(ck.mismatch.length, 0); assert.equal(ck.ok, 2);
  assert.equal(bom(doc).reduce((s, r) => s + r.qty, 0), 3, 'buton + kontaktör + klemens');
  // DTATA: bobin adı değişince kontak izler
  const coil = devs.find((d) => d.e.name === 'VC_BOBIN');
  const f = followerAssign(devs, collectDevices(doc, null, { subordinates: true }), coil, '-Q7');
  assert.deepEqual(f.map((x) => [x.dev.e.name, x.dt]), [['VC_KONTAK_NO', '-Q7']]);
  // kopya
  doc.addEntities('kopya', [INS('VC_BUTON_NO', 500, 0, { DT: '-S1', BN: '13-14' }), INS('VC_BUTON_NC', 500, 40, { DT: '-S1', BN: '21-22' })]);
  devs = collectDevices(doc, null); ck = checkDevices(devs);
  assert.deepEqual(ck.duplicates.map((x) => [x.full, x.items.length]), [['-S1', 2]]);
  const plan = planNumbering(devs, { mode: 'dupes', scope: 'project', followers: collectDevices(doc, null, { subordinates: true }) });
  assert.deepEqual(plan.assign.map((x) => [x.dev.e.name, x.dev.e.insertionPoint.x, x.dt]), [['VC_BUTON_NO', 500, '-S2'], ['VC_BUTON_NC', 500, '-S2']]);
  for (const [d, ch] of assignmentChanges(plan.assign)) d.commit('DTNUM', ch);
  assert.equal(checkDevices(collectDevices(doc, null)).duplicates.length, 0);
  // tümünü yeniden numaralama öğeleri dağıtmaz, sayacı 1'den başlatır
  const all = planNumbering(collectDevices(doc, null), { mode: 'all', scope: 'project', start: 5 });
  assert.deepEqual(new Set(all.assign.filter((x) => x.dev.letters === 'S').map((x) => x.dt)), new Set(['-S5', '-S6']));
});

test('proje 2: kopyalanan devrenin tel numarası "koru" kipinde yenilenir; kablo ve klemens malzeme listesinde', async () => {
  const { doc, pd1 } = makeProject();
  host(doc, pd1);
  runWireNumbering({ scheme: 'sequential', place: 'wire' });
  const src = [...pd1.items.values()].find((it) => it.e._wire?.no).e;
  pd1.addEntities('kopya', [{ ...structuredClone(src), uid: newUid(), startPoint: { x: 1000, y: 1000, z: 0 }, endPoint: { x: 1000, y: 1050, z: 0 }, type: 'LINE', vertices: undefined }]);
  const sn = buildSchemNet(doc);
  const p = planWireNumbers(sn, { scheme: 'sequential', keep: true });
  const nos = [...p.numbers.values()];
  assert.equal(new Set(nos).size, nos.length, 'her sinyal ayrı numara');
  assert.equal(p.renewed, 1);
  assert.equal([...p.wires].find(([w]) => w.uid === src.uid)[1], src._wire.no, 'özgün telin numarası değişmez');
  const S0 = snap(doc);
  assert.deepEqual(snap(viaNative(doc)), S0);
  assert.deepEqual(snap(viaDxf(doc)), S0);
});

test('proje 2: PLC sayfaları şema ağına bağlı; kart ucu klemens sayılmaz, saha gösterimi cihazı yinelemez; tel numarası sayfayı "elle değişmiş" yapmaz', () => {
  const list = [panel('MCC1', [{ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 2.2, cos: 0.82, L: 30, S: 2.5, cable: 'NYY-J 4x2,5', curve: 'D' }])], doc = new CadDocument();
  host(doc, doc, list);
  generate(doc, { circuits: circuitsFromPanels(list), panels: '*' });
  let m = PLC.addStation(PLC.emptyModel(), { name: 'A1', dt: '-A1' });
  for (const [kind, channels] of [['CPU'], ['DI', 16], ['DO', 8], ['AI', 4], ['AO', 4]]) m = PLC.addCard(m, m.stations[0].uid, { kind, ...(channels ? { channels } : {}) });
  const card = (k) => m.cards.find((c) => c.kind === k).uid;
  m = PLC.setPoint(m, { card: card('DI'), ch: 0 }, { symbol: 'M1_CALIS', device: '-Q1' });
  m = PLC.setPoint(m, { card: card('DI'), ch: 1 }, { spare: true });
  m = PLC.setPoint(m, { card: card('DO'), ch: 0 }, { symbol: 'M1_KOMUT', device: '-Q1' });
  PLC.commitModel(doc, m);
  const g = generatePages(doc, { model: m });
  assert.equal(g.pages.length, 4);
  const devs = collectDevices(doc, doc.vcRefdes), ck = checkDevices(devs);
  assert.deepEqual([ck.duplicates.length, ck.missing.length, ck.mismatch.length], [0, 0, 0]);
  assert.deepEqual(crossrefFindings(doc), []);
  const sn = buildSchemNet(doc);
  assert.deepEqual([...netFindings(sn), ...ercFindings(sn)].filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const M = schemModel(doc);
  assert.equal(M.strips.length, 0, 'kart uçları klemens dizisi değil');
  const pins = sn.pins.filter((n) => n.ref === '-A1:1.0' && sn.signalOf(n).wires.length);
  assert.equal(pins.length, 1, 'kanal ucu tele bağlı');
  assert.ok(schemRows(M).wires.some((r) => r.potential === 'L+') && schemRows(M).wires.some((r) => r.potential === 'M'));
  const B = bom(doc);
  assert.equal(B.filter((r) => /^PLC kartı/.test(r.description)).reduce((s, r) => s + r.qty, 0), 5);
  assert.ok(!B.some((r) => /Röle|Klemens/.test(r.description)), B.map((r) => r.description).join());
  runWireNumbering({ scheme: 'sequential', place: 'wire' });
  assert.deepEqual(scanPages(doc).map((p) => p.reason), ['', '', '', '']);
  assert.deepEqual(scanGenerated(doc).map((p) => p.reason), ['']);
  assert.equal(generatePages(doc, { model: m }).removed.length, 4);
  assert.equal(viaDxf(doc).layouts.length, doc.layouts.length);
  assert.deepEqual(bom(viaDxf(doc)).filter((r) => !/^PLC/.test(r.description)), B.filter((r) => !/^PLC/.test(r.description)));
});

test('tek hat: KAK yazısı röle halkasına değmez (halka "0" gibi okunup 30 mA → 030 mA olmasın), komşu çıkışa da taşmaz', () => {
  const doc = new CadDocument(), h = 125;
  const pn = { ...project1()[0], name: 'P', parent: '', mainRcd: '', circuits: ['1', '2'].map((no) => ({ no, desc: 'Priz', kind: 'priz', P: 1, L: 10, S: 2.5, rcd: true, rcdIdn: 300, rcdType: 'AC' })) };
  const ents = panelEntities(doc, pn, [0, 0], h).entities;
  const kak = ents.filter((e) => e.name === 'VC_KAK'), yazi = ents.filter((e) => e.type === 'TEXT' && /^300 mA/.test(e.text) && e.textHeight === h * 0.75);
  assert.equal(kak.length, 2); assert.equal(yazi.length, 2);
  // halka: merkez 0,25, yarıçap 0,1 (symbols.js), sembol boyu 5h → sağ kenar x + 1,75h
  kak.forEach((k, i) => assert.ok(yazi[i].startPoint.x >= k.insertionPoint.x + 1.75 * h + 0.2 * h, `${yazi[i].startPoint.x - k.insertionPoint.x}`));
  assert.ok(yazi[0].startPoint.x + yazi[0].text.length * h * 0.75 * 0.75 < kak[1].insertionPoint.x);
});
