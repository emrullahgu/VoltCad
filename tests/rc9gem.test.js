// İkinci dış incelemenin (rc.9) doğrulanan bulguları: yerleşim, kayıp satırları, çapraz kontrol, cihaz bağlama, PLC, TCC aralığı, IFC / 3B, yol parıltısı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { newPanel, examplePanel, computePanel } from '../src/panel.js';
import { devicesFromPanel, mccbTypical } from '../src/cabinet.js';
import { lossExtras } from '../src/cabinet/checks.js';
import { cabinet3dBoxes, VIEW_LAYERS } from '../src/cabinet/views.js';
import { crossCheck } from '../src/crosscheck/index.js';
import { sampleDoc, line, text, put } from '../src/samples/common.js';
import { panelSample } from '../src/samples/panel.js';
import { recordEtuRanges, newTccDevice, normalizeTccDevice, tripModel } from '../src/tcc/devices.js';
import * as P from '../src/plc.js';
import { scanPages } from '../src/plc/pages.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { setAttr, projectModel } from '../src/devices.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import { untarFind } from '../src/brep/fetcher.js';
import { parseStep } from '../src/ifc/step.js';
import { createGeometry } from '../src/ifc/geom.js';
import { underlayEntities } from '../src/ifc/underlay.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { summaryText, scanDocAcis } from '../src/acis/doc.js';
import { pickVertex } from '../src/model3d.js';
import { collect3D } from '../src/view3d.js';
import { normalizeTedasProfile, junctionClass } from '../src/road/classes.js';
import { computeLuminance, luminanceAt } from '../src/road/en13201-3.js';
import { validateTable } from '../src/road/rtable.js';
import { defaultRoad, layoutRoad, prepareRoadScene } from '../src/road/model.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';
import { box } from '../src/kernel3d/mesh.js';

const { resolveTarget, assignFunctions } = await import('../src/ext/devices.js');
const PX = await import('../src/ext/plcpages.js');
const cabExt = await import('../src/ext/cabinet.js');
const vw = await import('../src/ext/vwire.js');
const { solidMassProps } = await import('../src/ext/solid3d.js');
const ifcExt = await import('../src/ext/ifc.js');
await import('../src/ext/section3d.js');
await import('../src/ext/fields.js');

const near = (a, b, tol = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} beklenen ${b}, bulunan ${a}`);
const host = (o = {}) => { const H = { renderer: { request() {} }, toast() {}, editor: { sel: new Set(), run() {} }, app: {}, project: () => ({ list: [], ext: {} }), saveProject() {}, unitMm: () => 1, renderLayers() {}, ...o }; setHost(H); return H; };

test('pano yerleşimi: kaydı seçilmemiş kompakt şalter çıkışı montaj plakasında, kendi gövdesiyle', () => {
  const pn = { ...newPanel(), name: 'ADP', circuits: [{ no: '1', desc: 'Kompresör', P: 90, phase: '3F', cos: 0.85, S: 95, In: 160, L: 20, cable: 'NYY 4x95' }, { no: '2', desc: 'Pompa', P: 5, phase: '3F', cos: 0.85, S: 6, In: 25, devKind: 'MCCB', L: 20, cable: 'NYY 5x6' }, { no: '3', desc: 'Priz', P: 2, phase: 'L1', S: 2.5, In: 16, L: 10, cable: 'NYM 3x2,5' }] };
  const d = devicesFromPanel(pn, computePanel(pn), {}), by = (no) => d.find((x) => x.key === `c:${no}`);
  for (const [no, In] of [['1', 160], ['2', 25]]) {
    const x = by(no), [W, Hh, D] = mccbTypical(In);
    assert.deepEqual([x.kind, x.mount, x.modules, x.w, x.h, x.d], ['MCCB', 'plate', null, W, Hh, D], no);
    assert.match(x.bom, /^MCCB 3K/);
  }
  assert.deepEqual([by('3').kind, by('3').mount, by('3').modules], ['MCB', 'rail', 1]);
});

test('ısıl kayıp: kaybı girilmemiş çok adetli ek cihazın her adedi ayrı satırdır', () => {
  const cab = { extra: [{ name: 'Kontaktör', modules: 2, qty: 4 }, { tag: '-T1', name: 'Trafo', qty: 1 }, { name: 'Röle', qty: 2, Pv: 3 }] };
  const r = lossExtras(cab, null);
  assert.deepEqual(r.filter((x) => x.eksik).map((x) => [x.key, x.label]), [['e:0:0', '-K1.1 Kontaktör'], ['e:0:1', '-K1.2 Kontaktör'], ['e:0:2', '-K1.3 Kontaktör'], ['e:0:3', '-K1.4 Kontaktör'], ['e:1:0', '-T1 Trafo']]);
  assert.deepEqual(r.filter((x) => x.P === 3).map((x) => x.key), ['e:2:0', 'e:2:1']);
});

test('çapraz kontrol: şemada yazan ana KAK PANO\'da yoksa güvenlik çelişkisidir; ikisinde de yoksa madde açılmaz', () => {
  const doc = sampleDoc('kak', 4, [['Y', '#ffffff'], ['C', '#888888']]), T = (q, x, y, h = 2.5) => put(doc, [text('Y', q, x, y, h, 0)]), L = (...a) => put(doc, [line('C', ...a)]);
  const R = [['1', 'Salon priz', 2], ['2', 'Mutfak priz', 2], ['3', 'Oda priz', 1.5], ['4', 'Fırın', 3]];
  T('DP-1 TEK HAT ŞEMASI', 0, 330, 4); L(0, 300, 105, 300); L(10, 300, 10, 320); T('ANA ŞALTER 3x63 A + KAK 4P 300 mA A', 12, 312);
  R.forEach((r, i) => { const x = 10 + i * 25; L(x, 300, x, 240); T('C16', x + 1.5, 285); T('3x2,5', x + 1.5, 270); T(`${r[2]} kW`, x + 1.5, 260); T(r[0], x, 234); });
  const pano = (o = {}, c0 = {}) => [{ ...newPanel(), name: 'DP-1', mainIn: 63, circuits: R.map(([no, desc, P], i) => ({ no, desc, P, phase: `L${i % 3 + 1}`, cos: 1, S: 2.5, cable: 'NYM 3x2,5', In: 16, curve: 'C', L: 10, rcd: false, ...(i ? {} : c0) })), ...o }];
  const run = (list, d = doc) => crossCheck(d, { panels: list }).items.filter((x) => x.field === 'mainRcd');
  assert.deepEqual(run(pano({ mainRcd: 300, mainRcdType: 'A' })).map((x) => x.outcome), ['same']);
  const hit = run(pano({ mainRcd: null }));
  assert.deepEqual(hit.map((x) => [x.outcome, x.severity]), [['conflict', 1]]);
  assert.match(crossCheck(doc, { panels: pano({ mainRcd: null }) }).conflicts.find((x) => x.field === 'mainRcd').message, /300 mA.*yok/);
  // aynı değer linye KAK'ı olarak PANO'da varsa yazı grup KAK'ı olabilir: çelişki denmez
  assert.ok(run(pano({ mainRcd: null }, { rcd: true, rcdIdn: 300, rcdType: 'A' })).every((x) => x.outcome !== 'conflict'));
  const { doc: d2, panels } = panelSample(); // örnek projede ana KAK yok: yeni madde çıkmaz
  assert.equal(run(panels.list, d2).length, 0);
});

test('TCC: gecikme ayarı 0 s\'den başlayan kaydın tsd aralığı düşmez', () => {
  const rec = { id: 'u', kind: 'ACB', electrical: { In: [1000] }, trip: { kind: 'ETU', params: { Ir: [0.4, 1], tr: 10, Isd: 5, tsd: [0, 0.1, 0.2, 0.4], Ii: null } } };
  const a = recordEtuRanges(rec);
  assert.deepEqual(a.tsd, [0, 0.4]);
  const d = newTccDevice('ETU-LSIG', { In: 1000, settings: { Ir: 1, tr: 10, Isd: 5, tsd: 0, Ii: null } });
  d.parametric.assumedSet = a;
  const m = tripModel(normalizeTccDevice(d));
  assert.ok(m.tmax(8000) >= 0.4, `en geç ${m.tmax(8000)} s`); assert.ok(m.tmin(8000) < 0.05);
  d.parametric.assumedSet = { Isd: [0, 10] }; assert.equal(normalizeTccDevice(d).parametric.assumedSet, undefined, 'yalnız gecikme 0 olabilir');
});

test('PLC: aynı yuvada aynı türden iki kart her adres şablonunda bulunur; işlemci + giriş bir yuvada olabilir', () => {
  let m = P.addStation(P.emptyModel(), { name: 'A1' });
  const s = m.stations[0].uid;
  m = P.addCard(m, s, { kind: 'CPU', slot: 1 }); m = P.addCard(m, s, { kind: 'DI', slot: 1, channels: 16 }); m = P.addCard(m, s, { kind: 'DI', slot: 2, channels: 16 });
  const slots = () => P.plcFindings(m).filter((f) => f.code === 'PLC.SLOT');
  assert.equal(slots().length, 0);
  m = P.updateCard(m, m.cards[2].uid, { slot: 1 });
  assert.equal(slots().length, 1); assert.match(slots()[0].message, /R0\.S1/);
  m.template = 'rack-slot'; assert.equal(slots().length, 1, 'yuva adresli şablonda bir kez');
});

test('PLCGERIOKU: etkin sayfada geri al bütün işlemi geri alır', () => {
  let m = P.addStation(P.emptyModel(), { name: 'A1', dt: '-A1' });
  m = P.addCard(m, m.stations[0].uid, { kind: 'DI', channels: 16, dt: '-K10' });
  m = P.setPoint(m, { card: m.cards[0].uid, ch: 0 }, { symbol: 'ESKI', comment: 'x' });
  const md = new CadDocument(); md.vcPlc = m;
  const H = host({ modelDoc: md, doc: md });
  PX.runPages({}, H);
  const pd = md.paperDoc(scanPages(md)[0].L);
  H.doc = pd; // kullanıcı kart sayfasında
  const rows = P.assignmentRows(md.vcPlc), r = rows.find((x) => x.symbol === 'ESKI');
  const csv = `Sembol;Adres;Açıklama\nYENI;${r.address};x\n`;
  const pre = PX.previewReconcile(csv, H);
  assert.ok(pre.ops.length && pre.pages.texts);
  PX.applyReconcile(pre, H);
  const syms = () => md.vcPlc.points.map((p) => p.symbol);
  assert.ok(syms().includes('YENI'));
  pd.undo();
  assert.ok(syms().includes('ESKI'), 'geri al: model'); assert.ok([...pd.items.values()].some((it) => JSON.stringify(it.e).includes('ESKI')), 'geri al: sayfa');
  pd.redo(); assert.ok(syms().includes('YENI'));
});

test('KONTAKATA: yazılan yapı öneki korunur, başka yapıdaki aynı numaraya bağlanmaz', () => {
  const doc = new CadDocument();
  for (const n of ['VC_BOBIN', 'VC_KONTAK_NO']) ensureSymbolBlock(doc, n);
  const INS = (name, x, at = {}) => { const e = { type: 'INSERT', layer: 'E', colorIndex: 256, name, insertionPoint: { x, y: 200, z: 0 }, xScale: 10, yScale: 10, rotation: 0 }; for (const [k, v] of Object.entries(at)) setAttr(e, k, v); return e; };
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [INS('VC_BOBIN', 50, { DT: '-K1', ISLEV: '=AYD' }), INS('VC_KONTAK_NO', 150)] });
  setSheet(ensureData(doc), 'P1', { pageNo: '1' });
  host({ modelDoc: doc, doc: doc.paperDoc(doc.layouts[0]) });
  const m = projectModel(doc);
  assert.equal(resolveTarget('-K1', m).dev.full, '=AYD-K1', 'yapı yazılmadıysa tek eşleşme');
  assert.equal(resolveTarget('=ayd-k1', m).dev.full, '=AYD-K1');
  for (const s of ['=KUM-K1', '=KUM-K2']) {
    const r = resolveTarget(s, m);
    assert.equal(r.dev, undefined, s); assert.deepEqual(r.struct.aspects, { '=': ['KUM'] });
    for (const [d, ch] of assignFunctions(m.unassigned, r, m)) d.commit('x', ch);
    assert.ok(projectModel(doc).devices.some((d) => d.full === s), s);
    doc.paperDoc(doc.layouts[0]).undo();
  }
});

test('pano raporu: adı değişen panonun yerleşim bölümü uid ile bulunur; 3B kapı cihazı kapı katmanındadır', () => {
  const pn = { ...examplePanel(), uid: 'u-1' }, project = { list: [pn], ext: {} };
  host({ project: () => project });
  cabExt.cabinetOf(pn).report = true;
  pn.name = 'YENI-AD';
  const log = [], D = { heading: (s) => log.push(s), para() {}, kv() {}, table() {}, space() {} };
  cabExt.reportSection(D, { list: project.list, issues: [] });
  assert.ok(log.some((s) => /YENI-AD/.test(s)), log.join());
  const VM = { enc: { W: 400, H: 600, D: 200 }, plate: { x: 20, y: 20, W: 360, H: 560, u0: 0, u1: 2 }, rails: [], ducts: [], devices: [], door: [{ key: 'd', tag: '-P1', label: 'x', x: 10, y: 10, w: 96, h: 96, u0: 150, u1: 210 }] };
  assert.equal(cabinet3dBoxes(VM).find((b) => b.key === 'd' || b.tag === '-P1').layer, VIEW_LAYERS.door);
});

test('TELLISTESI: durumu olmayan pano seçilince de hesaplanır; "constructor" adlı pano etkin sayılmaz', () => {
  const a = examplePanel(), b = { ...examplePanel(), name: 'TP-2' }, c = { ...examplePanel(), name: 'constructor' };
  const project = { list: [a, b, c], ext: { vwire: { panels: { [a.name]: { enabled: true, settings: {} } } } } }, doc = new CadDocument();
  host({ project: () => project, modelDoc: doc, doc });
  assert.deepEqual(vw._test.activePanels(project).map((p) => p.name), [a.name]);
  assert.deepEqual(vw._test.resultsFor({ project, doc }).map((x) => x.pn.name), [a.name]);
  assert.deepEqual(vw._test.resultsFor({ project, doc, wirePanel: 'TP-2' }).map((x) => x.pn.name), ['TP-2']);
});

test('UPDATEFIELD Model\'de alan yokken paftadaki alanları sayar', () => {
  const doc = new CadDocument();
  doc.layouts.push({ name: 'P1', tab: 1, entities: [{ type: 'TEXT', layer: '0', colorIndex: 256, text: '%<PAFTAADI>%', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 2 }], viewports: [] });
  doc.paperDoc(doc.layouts[0]);
  const msgs = [], app = { message: (m, bad) => msgs.push([m, !!bad]) }, ed = { doc, sel: new Set(), app, r: { request() {} } };
  host({ modelDoc: doc, doc, app, editor: ed, toast: app.message });
  registry.actions.updatefield(ed, app);
  assert.match(msgs.at(-1)[0], /^1 alan güncellendi/); assert.equal(msgs.at(-1)[1], false);
});

test('OCCT kurulum arşivi: eksi boyutlu kayıt sonsuz döngüye girmez', () => {
  const tar = new Uint8Array(2048), put = (s, o) => { for (let i = 0; i < s.length; i++) tar[o + i] = s.charCodeAt(i); };
  put('package/a', 0); put('-1000', 124); put('0', 156);
  // sonsuz döngüyü sınamak için subarray çağrıları sayılır
  let n = 0; const sub = tar.subarray.bind(tar); tar.subarray = (...a) => { if (++n > 50) throw new Error('döngü'); return sub(...a); };
  assert.equal(untarFind(tar, 'package/b'), null);
});

test('IFC: ters yönlü kırpılmış doğru Trim1\'den başlar; duvarı bütünüyle kesen boşlukta duvar çizilmez', () => {
  const M = parseStep(['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;', '#1=IFCCARTESIANPOINT((0.,0.));', '#2=IFCDIRECTION((1.,0.));', '#3=IFCVECTOR(#2,1.);', '#4=IFCLINE(#1,#3);', '#5=IFCCARTESIANPOINT((10.,0.));',
    '#6=IFCTRIMMEDCURVE(#4,(#5),(#1),.F.,.CARTESIAN.);', '#7=IFCTRIMMEDCURVE(#4,(IFCPARAMETERVALUE(10.)),(IFCPARAMETERVALUE(0.)),.F.,.PARAMETER.);', 'ENDSEC;', 'END-ISO-10303-21;'].join('\n'));
  const G = createGeometry(M);
  for (const ref of [6, 7]) assert.deepEqual(G.curve2D({ ref }).map((p) => p[0]), [10, 0], `#${ref}`);
  const wall = (voids) => underlayEntities({ items: [{ cat: 'wall', gid: 'a', type: 'IFCWALL', rings: [{ closed: true, pts: [0, 0, 1, 0, 1, 0.2, 0, 0.2] }], voids }] }, { model: 'm', storey: 's', k: 1000 });
  assert.equal(wall([[-0.1, -0.1, 1.1, -0.1, 1.1, 0.3, -0.1, 0.3]]).ents.length, 0);
  assert.equal(wall([[0.4, -0.1, 0.6, -0.1, 0.6, 0.3, 0.4, 0.3]]).ents.length, 2); assert.equal(wall([]).ents.length, 1);
});

test('IFC kat kesiti: bu sırada başka çizime geçildiyse o çizime yazılmaz', async () => {
  const A = new CadDocument(), B = new CadDocument(), H = host({ modelDoc: A, doc: A });
  A.units = B.units = 4;
  const m = await ifcExt.loadIfc('o.ifc', new TextEncoder().encode(sampleIfc({ schema: 'IFC4', unit: 'mm' }).text)), storey = m.summary.storeys[0].gid;
  const p = ifcExt.cutStorey(m, { storey, H }); H.modelDoc = H.doc = B;
  await assert.rejects(p, /Başka çizime geçildi/); // kesit hesaplanırken geçildi
  await assert.rejects(ifcExt.cutStorey(m, { storey, H }), /Başka çizime geçildi/); // kat penceresi açıkken geçildi
  assert.equal(B.items.size, 0); assert.equal(A.items.size, 0);
  H.modelDoc = H.doc = A; assert.ok((await ifcExt.cutStorey(m, { storey, H })).ents > 0);
});

test('FLATSHOT: görünüş adının hemen ardından verilen nokta istenen görünüşü çizer', async () => {
  const doc = new CadDocument(); doc.addEntities('k', [makeSolidEntity(box(0, 0, 0, 2, 4, 8))]);
  let end; const done = new Promise((r) => { end = r; });
  const ed = { doc, sel: new Set(), app: { message() {}, in3D: false }, setPrompt() {}, finishTool() { end(); }, tool: null, selectionChanged() {} };
  host({ modelDoc: doc, doc, editor: ed, app: ed.app });
  const n0 = doc.items.size, tool = ed.tool = registry.tools.flatshot(ed);
  assert.equal(tool.onValue('UST'), true); tool.onPoint([100, 0]);
  await done; await new Promise((r) => setTimeout(r, 20));
  const pts = [...doc.items.values()].slice(n0).flatMap(({ e }) => [e.startPoint, e.endPoint, ...(e.vertices || [])].filter(Boolean));
  assert.ok(pts.length); near(Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y)), 4, 1e-6, 'üst görünüş derinliği'); // ön görünüşte 8
});

test('MASSPROP: canlı ölçüm özet satırında ve toplamda da kullanılır', () => {
  const doc = new CadDocument(), ids = doc.addEntities('k', [makeSolidEntity(box(0, 0, 0, 1, 1, 1)), makeSolidEntity(box(5, 0, 0, 1, 1, 1))]);
  const live = new Map([[ids[0], { volume: 7, area: 19, centroid: [1, 2, 3], bbox: [0, 0, 0, 9, 9, 9], inertia: null, source: 'occt' }]]), txt = solidMassProps(doc, ids, { live });
  assert.match(txt, /Toplam[^\n]*\nHacim: 11\b/); assert.match(txt, /\nHacim: 7\b[^\n]*\nYüzey alanı: 19\b/); assert.match(txt, /X 0 – 9/);
});

test('ACISRAPOR özeti POLYFACE yüzlerini de sayar', () => {
  const vtx = (x, y, z, flag, idx = []) => [[0, 'VERTEX'], [8, '0'], [100, 'AcDbEntity'], [100, 'AcDbVertex'], [10, String(x)], [20, String(y)], [30, String(z)], [70, String(flag)], ...idx.map((q, k) => [71 + k, String(q)])];
  const raw = [[0, 'POLYLINE'], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbPolyFaceMesh'], [66, '1'], [10, '0'], [20, '0'], [30, '0'], [70, '64'], [71, '4'], [72, '2']];
  const sub = [vtx(0, 0, 0, 192), vtx(1, 0, 0, 192), vtx(1, 1, 0, 192), vtx(0, 1, 1, 192), vtx(0, 0, 0, 128, [1, 2, 3]), vtx(0, 0, 0, 128, [1, 3, 4]), [[0, 'SEQEND']]];
  const doc = new CadDocument(); doc.addEntities('m', [{ type: 'POLYLINE', layer: '0', _pass: { raw, sub } }]);
  const r = scanDocAcis(doc);
  assert.deepEqual([r.total.faces, r.total.drawn, r.total.unread], [2, 2, 0]); assert.match(summaryText(r.total), /2\/2 yüz çizildi/);
});

test('3B görünüm: kesitle gizlenen köşe yakalanmaz; bloktaki ByBlock yazı bloğun rengini alır', () => {
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], V = [0, 0, -0.5, 0, 0, 0.5];
  assert.equal(pickVertex(V, I4, 100, 100, 50, 50).i, 0);
  assert.equal(pickVertex(V, I4, 100, 100, 50, 50, 12, Infinity, (p) => p[2] > 0).i, 1);
  const doc = new CadDocument();
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [{ type: 'ELLIPSE', layer: '0', colorIndex: 0, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 2, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI }] });
  doc.addEntities('b', [{ type: 'INSERT', layer: '0', colorIndex: 1, name: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const cols = [...collect3D(doc, (p) => p.color || '#ffffff').lines.keys()];
  assert.equal(cols.length, 1); assert.match(String(cols[0]), /ff0000/i);
});

test('kavşak eşdeğer sınıfı: anahtardaki boşluk kuralı düşürmez', () => {
  const p = normalizeTedasProfile({ kavsak: { esdeger: { ' M3 ': ' C2 ' } } });
  assert.deepEqual(p.junction.equivalence, { M3: 'C2' }); assert.equal(junctionClass(p, ['M3']).from, 'M3');
});

test('yol parıltısı: bakış yönünde tanγ ≤ 12 içindeki bütün armatürler katılır', () => {
  const ph = { format: 't', sym: 'rot', planes: [{ a: 0, v: [1000, 1000, 0] }], pa: [0], gAngles: [0, 89.9, 180], absolute: true, info: {}, warnings: [] }, types = [{ id: 'T', ph }];
  const tb = validateTable({ ad: 's', beta: [0, 180], tanGamma: [0, 12], r: [[700, 100], [700, 100]], dogrulandi: true }, { allowSubsetAxes: true });
  const H = 12, S = 30, R = (rep) => ({ ...defaultRoad(), geometry: { ...defaultRoad().geometry, H, spacing: S }, replicate: rep });
  const L = (rep, o) => computeLuminance(R(rep), types, tb, { MF: 0.8, ...o }).fields[0].observers[0];
  // bağımsız hesap: gözlemci tarafında 5H, önünde fazlasıyla armatür; tablo tanγ > 12'de sıfır
  for (const direction of [1, -1]) {
    const near5 = layoutRoad(R({})).replicate, want = L(direction > 0 ? { before: near5.before, after: 30 } : { before: 30, after: near5.after }, { direction });
    near(L({}, { direction }).Lavg, want.Lavg, 1e-12, `yön ${direction}`); near(L({}, { direction }).Uo, want.Uo, 1e-12);
  }
  const o = L({ count: 3 }, {}), sc = prepareRoadScene(layoutRoad(R({ count: 3 })), types, { MF: 0.8 });
  assert.ok(sc.length === 3 && o.Lavg > 0 && typeof luminanceAt === 'function', 'adedi verilen çoğaltma değişmez');
});
