// Uçtan uca altyapı senaryosu: iki trafo köşkü, AG dağıtım kutuları, 14 direkli iki sokak aydınlatma devresi, 1:500 vaziyet planı (metre, harita
// koordinatı). Beklenen değerler buradaki el bağıntılarıyla bulunur; her proje değişikliğinden sonra aynı değeri gösteren yerler karşılaştırılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { cizim } from './_senaryo.js';
import { newId } from '../src/editor.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { tagPanel, getAttr, setAttr, panelLocation, syncPanel, routeLengths } from '../src/electrical.js';
import { loadItems, planCircuits, autoCircuitChanges, commitWithPanels, auditInstallation, driftLines, driftNote } from '../src/autocircuit.js';
import { labelUpdates } from '../src/routelabel.js';
import { unitToMeter } from '../src/calc.js';
import { isWire, wirePoints } from '../src/schemnet.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { projectBoq } from '../src/boq.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { suggestModes } from '../src/net/opmodes.js';
import { scAnalyze, panelNetSc } from '../src/net/shortcircuit.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { buildNetGraph } from '../src/netgraph.js';
import { costQuantities } from '../src/boqcost.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { parseDrawing } from '../src/parsecore.js';
import { applyCableText, setSection } from '../src/cabletext.js';
import { computeProject, newPanel, rowStatus, rowIssues, panelStatus, panelCsv, setPanelNet, setPanelSc } from '../src/panel.js';
import { applyCable } from '../src/catalog.js';
import { applyDimension, dimensionProject } from '../src/net/dimension.js';
import { CadDocument } from '../src/document.js';

/** DXF metnini programın okuyucusuyla açar */
let lib = null;
async function ac(txt) {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  lib ||= await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const d = new CadDocument(), u = typeof txt === 'string' ? Buffer.from(txt, 'latin1') : txt;
  d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', new Uint8Array(u).slice().buffer), 'k.dxf'); return d;
}
const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);

// ---------------------------------------------------------------- pano verisi
const devre = (no, desc, kind, phase, P, cos, L, cable, S, x = {}) => ({ no, desc, kind, phase, P, cos, L, cable, S, curve: 'C', In: 0, rcd: false, ...x });
const pano = (name, parent, cable, S, Spe, L, circuits, x = {}) => ({ ...newPanel(), name, parent, ks: 1, Icn: 25, method: 'D1', supply: parent ? '' : 'trafo', limit: 5, limitLight: 5, feeder: { cable, S, Spe, L, mat: 'Cu' }, circuits, ...x });
const villalar = (n) => Array.from({ length: n }, (_, i) => devre(String(i + 1), `Villa ${i + 1}`, 'diger', '3F', 9, 0.95, 40 + 10 * i, 'NYY 5x10', 10));
const altyapi = () => ({ cur: 0, source: { SkQ: 350, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 }, list: [
  pano('K1', '', 'NYY 4x185', 185, 185, 8, []), pano('SDK1', 'K1', 'NYY 3x95+50', 95, 50, 180, villalar(4), { ks: 0.6 }), pano('SDK2', 'K1', 'NYY 3x70+35', 70, 35, 120, villalar(3), { ks: 0.6 }), pano('AYD', 'K1', 'NYY 4x16', 16, 16, 5, []),
  pano('K2', '', 'NYY 4x185', 185, 185, 8, []), pano('SDK3', 'K2', 'NYY 3x120+70', 120, 70, 240, villalar(4), { ks: 0.6 }), pano('SDK4', 'K2', 'NYY 3x70+35', 70, 35, 80, villalar(3), { ks: 0.6 }),
  pano('ORTAK', 'K2', 'NYY 4x35', 35, 35, 90, [devre('1', 'Hidrofor', 'motor', '3F', 7.5, 0.85, 60, 'NYY 4x10', 10, { curve: 'D', eta: 0.88, kst: 6 }), devre('2', 'Terfi pompası', 'motor', '3F', 15, 0.86, 45, 'NYY 4x16', 16, { curve: 'D', eta: 0.9, kst: 6 })])] });
const ad = (P, n) => P.list.find((p) => p.name === n);

test('kablo değişince önceki kablonun elle girilen Iz değeri ve katalog kaydı kalmaz', () => {
  // bakır 3x95+50 için üretici tablosundan 238 A; kablo alüminyum 3x50+25 yapılınca bu akım artık geçerli değildir
  const P = altyapi(), f = ad(P, 'SDK1').feeder; Object.assign(f, { Iz: 238, In: 200, devKind: 'MCCB', Ii: 2000, cableCatalogId: 'nyy-95' });
  const satir = () => computeProject(P.list, P.source).get('K1').rows.find((r) => r.no === '→SDK1');
  assert.equal(satir().okIz, true);
  const old = f.cable; f.cable = 'NAYY 3x50+25'; applyCableText(f, old);
  assert.deepEqual([f.S, f.Spe, f.mat, f.Iz, f.cableCatalogId], [50, 25, 'Al', undefined, undefined]);
  assert.equal(satir().okIz, null, 'eski kablonun akımıyla uygun denmez');
  assert.notEqual(rowStatus(ad(P, 'K1'), satir()), 'ok');
  // aynı kablo yeniden yazılırsa ya da ada yalnız gerilim eklenirse değerler kalır
  const ayni = { cable: 'NAYY 4x150', S: 150, mat: 'Al', Iz: 250, cableCatalogId: 'k' };
  applyCableText(ayni, 'NAYY 4x150'); assert.deepEqual([ayni.Iz, ayni.cableCatalogId], [250, 'k']);
  ayni.cable = 'NAYY 4x150 0,6/1 kV'; applyCableText(ayni, 'NAYY 4x150'); assert.deepEqual([ayni.Iz, ayni.cableCatalogId], [250, 'k']);
  // yalıtım değişti (XLPE → PVC): kesit ve malzeme aynı kalsa da Iz küçülür
  const yal = { cable: 'NAYY 4x150', S: 150, mat: 'Al', Iz: 300 }; applyCableText(yal, 'NA2XY 4x150'); assert.equal(yal.Iz, undefined);
  // paralel kablodan biri kalktı: elle girilen toplam akım artık geçerli değil
  const par = { cable: 'NAYY 4x150', S: 150, n: 2, mat: 'Al', Iz: 500 }; applyCableText(par, '2x(NAYY 4x150)'); assert.deepEqual([par.n, par.Iz], [undefined, undefined]);
  const kay = { cable: 'NAYY 4x150', S: 150, n: 2, mat: 'Al', cableCatalogId: 'k' }; applyCableText(kay, '2x(NAYY 4x150)'); assert.equal(kay.cableCatalogId, 'k', 'kablo aynı, yalnız sayısı değişti');
  // kesit listeden seçilince; aynı kesit yeniden seçilince kalır
  const s = { cable: 'NAYY 4x150', S: 150, mat: 'Al', Iz: 250, cableCatalogId: 'k' }; setSection(s, 150); assert.equal(s.Iz, 250); setSection(s, 95); assert.deepEqual([s.Iz, s.cableCatalogId], [undefined, undefined]);
  // yeni kablo için önce Iz, sonra ad yazılması: ilk ad boşsa girilen Iz o kablonundur
  const yeni = { cable: 'NAYY 4x150', S: '', Iz: 250 }; applyCableText(yeni, ''); assert.equal(yeni.Iz, 250);
});

test('katalogdan ya da BOYUTLANDIR ile kablo değişince eski Iz ve eski katalog kaydı silinir', () => {
  const rec = { id: 'al-50', kind: 'CABLE', series: 'NAYY', electrical: { S_mm2: 50, mat: 'Al', cores: [4] } };
  const c = { cable: 'NYY 4x95', S: 95, mat: 'Cu', phase: '3F', Iz: 238 }, ch = [];
  applyCable(c, rec, {}, ch); assert.deepEqual([c.S, c.mat, c.Iz, c.cableCatalogId], [50, 'Al', undefined, 'al-50']);
  assert.ok(ch.some((x) => x.field === 'Iz' && x.from === 238 && x.to === null), 'silinen değer bildirilir');
  c.Iz = 110; applyCable(c, rec, {}, ch); assert.equal(c.Iz, 110, 'aynı kaydın yeniden uygulanması değeri silmez');
  // eski kayıt kalsaydı katalog eşitleme eski kesiti geri yazar, kablo listesi eski kabloyu sayardı
  const pn = pano('K1', '', 'NYY 4x185', 185, 185, 8, [devre('1', 'Villa', 'diger', '3F', 9, 0.95, 40, 'NYY 5x10', 10, { cableCatalogId: 'nyy-10' })]);
  applyDimension({ list: [pn] }, { changes: [{ pano: 'K1', no: '1', index: 0, to: { S: 16, n: 1, Spe: 16, SN: 16 } }] });
  assert.deepEqual([pn.circuits[0].S, pn.circuits[0].cable, pn.circuits[0].cableCatalogId], [16, 'NYY 5x16', undefined]);
});

/** Köşk kaldırılır (PANO "Panoyu sil"): çıkışları öbür köşke bağlanır */
const koskTasi = (P, silinen, yeni) => { for (const p of P.list) if (p.parent === silinen) p.parent = yeni; P.list.splice(P.list.indexOf(ad(P, silinen)), 1); };
const S_KVA = 1 / 0.95; // villalar cos φ 0,95

test('köşk kaldırılıp yükü öbür köşke geçince trafo aşırı yükü PANO, CSV, kural ve raporda söylenir', async () => {
  const P = altyapi(); P.source.Sr = 160; ad(P, 'ORTAK').circuits = []; for (const n of ['SDK1', 'SDK2', 'SDK3', 'SDK4']) ad(P, n).ks = 1;
  const yargi = (n) => panelStatus(ad(P, n), computeProject(P.list, P.source).get(n));
  // el hesabı: köşk başına 7 villa × 9 kW = 63 kW, 66,3 kVA; ikisi birden 126 kW, 132,6 kVA ≤ 160
  let r = computeProject(P.list, P.source); near(r.get('K1').trafo.S, 14 * 9 * S_KVA, 2e-3); near(r.get('K1').trafo.P, 126, 1e-3);
  assert.ok(!yargi('K1').level.some((q) => /TRAFO/.test(q.code)));
  koskTasi(P, 'K2', 'K1'); near(computeProject(P.list, P.source).get('K1').trafo.S, 132.63, 2e-3);
  // kalan köşkün trafosu 125 kVA: 126 kW > 125 → kesin; 130 kVA: yalnız görünür güç aşıyor → kompanzasyona bağlı
  P.source.Sr = 125; let q = yargi('K1'); assert.equal(q.status, 'bad'); assert.ok(q.level.some((x) => x.code === 'PNL.TRAFO' && x.bad));
  assert.match(panelCsv(ad(P, 'K1'), P.list, P.source), /UYGUN DEĞİL[^\n]*Trafo aşırı yüklü/);
  assert.ok(auditInstallation(new CadDocument(), P).badRows.some((b) => b.issues.some((i) => i.kind === 'PNL.TRAFO')));
  const { evaluate } = await import('../src/rules.js');
  assert.ok(evaluate({ doc: null, project: P }, { packs: ['panel'] }).findings.some((f) => f.code === 'PNL.TRAFO' && f.severity === 'error'));
  const { electricalReport } = await import('../src/elreport.js'); let yazi = '';
  const { PdfDoc } = await import('../src/pdfdoc.js');
  class Doc extends PdfDoc { para(s, ...x) { yazi += `${s} | `; return super.para(s, ...x); } }
  await electricalReport(P.list, { project: 'Altyapı' }, P.source, { Doc }); assert.match(yazi, /K1: Trafo aşırı yüklü/);
  P.source.Sr = 130; q = yargi('K1'); assert.ok(q.level.some((x) => x.code === 'PNL.TRAFOQ' && !x.bad)); assert.notEqual(q.status, 'ok');
  // trafo girilmemişse uydurulmaz
  P.source.Sr = ''; assert.equal(computeProject(P.list, P.source).get('K1').trafo, undefined);
});

test('ikinci trafo ağ modelinde tanımlıysa her köşkün yükü ayrı sayılır', () => {
  const P = altyapi(); P.source.Sr = 100; ad(P, 'ORTAK').circuits = []; for (const n of ['SDK1', 'SDK2', 'SDK3', 'SDK4']) ad(P, n).ks = 1;
  const kod = () => panelStatus(ad(P, 'K1'), computeProject(P.list, P.source).get('K1')).level.map((x) => x.code);
  assert.ok(kod().includes('PNL.TRAFO'));
  const off = setPanelNet(() => ({ sources: [{ id: 'TR2', kind: 'mvtrafo', role: 'normal', bus: 'K2' }, { id: 'JEN', kind: 'gen', role: 'backup', bus: 'ORTAK' }] }));
  try { const r = computeProject(P.list, P.source); near(r.get('K1').trafo.S, 7 * 9 * S_KVA, 2e-3); assert.equal(r.get('K2').trafo, undefined); assert.ok(!kod().some((c) => /TRAFO/.test(c))); } finally { off(); }
});

// ---------------------------------------------------------------- çizim: 1:500 vaziyet planı, metre, harita koordinatı
const X0 = 487000, Y0 = 4412000;
const koy = (R, name, x, y, etiket) => { ensureSymbolBlock(R.doc, name); const e = { type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: X0 + x, y: Y0 + y, z: 0 }, xScale: 1.5, yScale: 1.5, zScale: 1.5, rotation: 0, columnCount: 1, rowCount: 1 }; if (etiket) tagPanel(R.doc, e, etiket); R.doc.addEntities('koy', [e]); return R.doc.order.at(-1); };
/** AUTODEVRE'nin penceresiz karşılığı: src/ext/autocircuit.js ile aynı çağrılar */
function autodevre(R, P, ids, no) {
  const { doc, ed } = R, start = panelLocation(doc, 'AYD'), angle = +ed.ucs?.a || 0, pn = ad(P, 'AYD');
  const { items } = loadItems(doc, ids, new Map([['VC_PROJEKTOR', 150]])), plan = planCircuits(items, start, { limits: { aydinlatma: { maxCount: 7 } }, ortho: true, angle });
  assert.equal(plan.length, 1); plan[0].no = no;
  const rowOf = (p, n) => ad(P, p)?.circuits.find((r) => String(r.no) === String(n)) || null, out = autoCircuitChanges(doc, plan, { pano: 'AYD', start, newId, ortho: true, angle, textHeight: 1.25, rowOf });
  commitWithPanels({ project: () => P, saveProject() {} }, doc, 'AUTODEVRE', out.changes, ['AYD'], (ps) => ps.map((p) => syncPanel(p, doc, unitToMeter(doc.units))));
  // sokak aydınlatması: 4x10 yeraltı kablosu, üç fazlı, B eğrisi
  Object.assign(pn.circuits.find((c) => c.no === no), { cable: 'NYY 4x10', S: 10, phase: '3F', curve: 'B', rcd: false });
  const l = labelUpdates(doc, P.list); if (l.changes.length) doc.commit('etiket', l.changes);
}
const guncelle = (R, P) => commitWithPanels({ project: () => P, saveProject() {} }, R.doc, 'Çizimden güncelle', [], ['AYD'], (ps) => ps.map((p) => syncPanel(p, R.doc, unitToMeter(R.doc.units), { panels: P.list.map((q) => q.name) })));
const denet = (doc, P) => auditInstallation(doc, P, { unitM: unitToMeter(doc.units) });
/** Vaziyet planı: 2 köşk, aydınlatma panosu, yolun iki yanında 30 m aralıklı 7'şer direk */
function plan() {
  const R = cizim(), P = altyapi(); R.doc.units = 6; R.doc.header = { INSUNITS: 6 };
  koy(R, 'VC_ANA_PANO', 0, 0, 'K1'); koy(R, 'VC_ANA_PANO', 400, 0, 'K2'); koy(R, 'VC_TALI_PANO', 5, 0, 'AYD');
  const A = [], B = []; for (let i = 1; i <= 7; i++) { A.push(koy(R, 'VC_PROJEKTOR', 30 * i, 20)); B.push(koy(R, 'VC_PROJEKTOR', 30 * i, -25)); }
  autodevre(R, P, A, '1'); autodevre(R, P, B, '2');
  return { R, P, doc: R.doc, A, B, c: (no) => ad(P, 'AYD').circuits.find((q) => q.no === no) };
}
const temiz = (A, msg) => assert.deepEqual([A.total, A.drift], [0, []], msg);

test('taşınan direk: güzergâh eski yerinde kalınca boy ve gerilim düşümü "uygun" sayılmaz', () => {
  const { R, P, doc, A, c } = plan();
  near(c('1').L, 25 + 20 + 180, 1e-9); near(c('2').L, 25 + 25 + 180, 1e-9); temiz(denet(doc, P), 'yeni plan');
  // son direk 50 m ileri, 30 m yana: gerçek hat 225 + 80 = 305 m
  R.ed.sel.clear(); R.ed.sel.add(A[6]); R.go('MOVE', '0,0', '50,30');
  let D = denet(doc, P);
  assert.deepEqual(D.offRoutes.map((o) => [o.key, o.ids]), [['AYD/1', [A[6]]]]); assert.ok(D.total > 0);
  assert.deepEqual(D.drift.map((d) => [d.pano, d.no, d.off.ids.length]), [['AYD', '1', 1]]);
  guncelle(R, P); D = denet(doc, P); near(c('1').L, 225, 1e-9); assert.equal(D.drift.length, 1, '"Çizimden güncelle" bunu gidermez');
  assert.doesNotMatch(panelCsv(ad(P, 'AYD'), P.list, P.source, { drift: driftNote(D.drift) }), /Denetim: UYGUN(?! DEĞİL)/);
  assert.match(driftLines(D.drift).join(), /1 sembol linye güzergâhının dışında/);
  R.go('U'); R.go('U'); temiz(denet(doc, P), 'geri alındı');
  // DXF'ten açılan çizimde _circuit yoktur; öbür direkler köşede olduğundan yine bulunur
  R.ed.sel.clear(); R.ed.sel.add(A[6]); R.go('MOVE', '0,0', '50,30');
  for (const id of doc.order) delete doc.items.get(id).e._circuit;
  assert.deepEqual(denet(doc, P).offRoutes.map((o) => o.key), ['AYD/1']);
  // güzergâh yeniden çizilince boy gerçek olur
  autodevre(R, P, A, '1'); near(c('1').L, 305, 1e-9); temiz(denet(doc, P), 'yeniden çizildi');
});

test('taşınan pano ve elle çizilmiş ortak hat', () => {
  const { R, P, doc } = plan(), pid = doc.order.find((id) => getAttr(doc.items.get(id).e, 'PANO') === 'AYD' && doc.items.get(id).e.name === 'VC_TALI_PANO');
  R.ed.sel.clear(); R.ed.sel.add(pid); R.go('MOVE', '0,0', '-60,0');
  assert.deepEqual(denet(doc, P).offRoutes.map((o) => [o.key, o.off.panel, o.ids]), [['AYD/1', true, [pid]], ['AYD/2', true, [pid]]]); R.go('U'); temiz(denet(doc, P));
  // direklere 3 m uzaktan geçen, elle çizilip etiketlenmiş yol hattı: çıkışlar çizilmemiş olabilir, bildirilmez
  for (const id of [...doc.order]) { const e = doc.items.get(id).e; if (e.type === 'LWPOLYLINE' && e._circuit === 'AYD/1') { delete e._circuit; e.vertices = [[5, 0], [5, 17], [210, 17]].map(([x, y]) => ({ x: X0 + x, y: Y0 + y, bulge: 0 })); } else if (e._circuitLabel === 'AYD/1') { delete e._circuitLabel; e.startPoint = e.endPoint = { x: X0 + 100, y: Y0 + 17.5 }; } }
  const D = denet(doc, P); assert.deepEqual(D.offRoutes, []); assert.deepEqual(D.drift.map((d) => d.no), ['1'], 'boy farkı ayrıca bildirilir');
});

test('R12 DXF: çoklu çizgi POLYLINE olarak açılınca güzergâh boyu, kablo kanalı metrajı ve şema telleri kaybolmaz', async () => {
  const { P, doc, c } = plan();
  // hendekteki kablo kanalı: 210 m (E-KANAL) ve yay parçalı 20 m çaplı yarım daire
  doc.addLayer('E-KANAL', '#00ff00');
  doc.addEntities('hendek', [{ type: 'LWPOLYLINE', layer: 'E-KANAL', colorIndex: 256, flag: 0, vertices: [{ x: X0, y: Y0 - 5, bulge: 0 }, { x: X0 + 210, y: Y0 - 5, bulge: 1 }, { x: X0 + 230, y: Y0 - 5, bulge: 0 }] }]);
  const kanal = (d) => costQuantities(P.list, d, P.source).rows.filter((r) => r.cat === 'Kanal / boru').map((r) => r.qty), beklenen = 210 + Math.PI * 10;
  near(kanal(doc)[0], beklenen, 1e-3);
  doc.addLayer('E-KUMANDA', '#ffffff'); doc.addEntities('tel', [{ type: 'LWPOLYLINE', layer: 'E-KUMANDA', colorIndex: 256, flag: 0, vertices: [[0, 90], [10, 90], [10, 80]].map(([x, y]) => ({ x: X0 + x, y: Y0 + y, bulge: 0 })) }]);
  for (const yaz of [writeDxf2004, writeDxf]) {
    const d = await ac(yaz(doc)), L = routeLengths(d, ['AYD']);
    near(L.get('AYD/1') ?? 0, 225, 1e-6, yaz.name); near(L.get('AYD/2') ?? 0, 230, 1e-6, yaz.name);
    near(kanal(d)[0] ?? 0, beklenen, 1e-3, `${yaz.name} kanal`); temiz(denet(d, P), yaz.name);
    const tel = d.order.map((id) => d.items.get(id).e).filter((e) => isWire(e, (l) => l === 'E-KUMANDA')); assert.equal(tel.length, 1, `${yaz.name} tel`); assert.equal(wirePoints(tel[0]).length, 3);
    // açılan çizimde de çizim–cetvel farkı bulunur
    c('1').L = 100; assert.deepEqual(denet(d, P).drift.map((x) => x.no), ['1']); c('1').L = 225;
    const G = buildNetGraph(d, P); assert.equal(G.nets.filter((n) => /^AYD\/[12]$/.test(n.circuit || '')).length, 2, 'bağlantı grafiği');
  }
});

test('silinen köşkün bara ayarı ağ modelinde hayalet bara bırakmaz: ona bağlı trafo ve topraklama noktası bildirilir', () => {
  const P = altyapi(), net = normalizeNet({ buses: [{ name: 'K2', sys: 'TN-C-S' }, { name: 'RMU', extra: true }], sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'Trafo 2', bus: 'K2', params: { SkQmax: 350, Sr: 400, uk: 4 } }], cep: { bus: 'K2' } });
  const kur = () => buildNetModel({ project: P, net }), kod = (M) => M.issues.filter((i) => i.severity === 'error').map((i) => i.code);
  let M = kur(); assert.deepEqual(kod(M), []); assert.equal(M.nodes.get('P:K2').sys, 'TN-C-S');
  koskTasi(P, 'K2', 'K1'); M = kur();
  assert.equal(M.nodes.has('N:K2'), false); assert.equal(M.nodes.has('N:RMU'), true, 'kullanıcının eklediği bara kalır');
  assert.deepEqual(kod(M), ['unknownBus', 'unknownBus']); assert.ok(M.issues.some((i) => /Trafo 2/.test(i.text))); assert.ok(M.issues.some((i) => i.code === 'staleBus'));
});

test('ortak hizmetlerin jeneratörü: şebekede açan koruma jeneratörün küçük arıza akımında kanıtlanmadıysa "uygun" denmez', () => {
  const P = altyapi(), pn = ad(P, 'ORTAK'); let Sr = 60, kind = 'gen', modlu = false;
  const net = () => { const N = normalizeNet({ sources: [{ id: 'JEN', kind, name: 'Jeneratör', bus: 'ORTAK', role: 'backup', params: { Sr } }] }); if (modlu) N.modes = suggestModes(buildNetModel({ project: P, net: N })); return N; };
  const off = setPanelNet(net), off2 = setPanelSc((list, src) => panelNetSc(list, src, net()));
  const al = (n = 'ORTAK') => { const r = computeProject(P.list, P.source).get(n); return { r, st: panelStatus(ad(P, n), r), miss: r.rows.map((x) => x.loopMiss), ok: r.rows.map((x) => x.loop?.okAny ?? null) }; };
  const boyut = (n = 'ORTAK') => { const N = net(), sc = scAnalyze(buildNetModel({ project: P, net: N }), { settings: { motors: 'off' } }); return dimensionProject(P, { checkOnly: true, net: N, sc: () => sc }).rows.filter((x) => x.pano === n).map((x) => x.criteria.c3.status); };
  try {
    // el hesabı: X"d = 0,12·400²/60000 = 0,32 Ω; KG = 1,1/(1 + 0,12·0,6); |Z| = KG·0,32·√(1 + 0,15²); faz-PE döngüsü (2 + 0,5)/3·|Z|
    const Zg = (kVA) => (2.5 / 3) * (1.1 / (1 + 0.12 * 0.6)) * ((0.12 * 400 ** 2) / (kVA * 1000)) * Math.hypot(1, 0.15);
    const hat = (L, S) => Math.hypot((2 * 1.2 * L) / (56 * S), (2 * 0.08 * L) / 1000);
    const yeter = (kVA) => [Zg(kVA) + hat(60, 10), Zg(kVA) + hat(45, 16)].map((Z, i) => Z * [16, 32][i] * 20 <= 230); // D16 ve D32: Ia = 20·In
    // jeneratör modu tanımlı değil: hiçbir devre kanıtlı değildir; PANO ve BOYUTLANDIR aynı sonucu verir
    let q = al(); assert.deepEqual(q.r.rows.map((x) => x.InUsed), [16, 32]); assert.deepEqual(q.miss, ['SRC', 'SRC']); assert.equal(q.st.status, 'unchecked');
    assert.match(q.st.level.find((x) => x.code === 'PNL.LOOPUNK').text, /başka kaynak.*\[Jeneratör\]/); assert.deepEqual(boyut(), ['unchecked', 'unchecked']);
    // jeneratör modu tanımlı: sonuç kesindir
    modlu = true; q = al(); assert.deepEqual(yeter(60), [true, false]); assert.deepEqual([q.miss, q.ok], [[null, null], [true, false]]); assert.equal(q.st.status, 'bad'); assert.deepEqual(q.st.bad, ['2']); assert.deepEqual(boyut(), ['ok', 'bad']);
    near(q.r.Ze, Zg(60), 2e-2, 'panodaki döngü jeneratörünki');
    Sr = 250; assert.deepEqual(yeter(250), [true, true]); q = al(); assert.deepEqual([q.miss, q.ok], [[null, null], [true, true]]); assert.deepEqual(boyut(), ['ok', 'ok']);
    // KAK'lı devre kaynağa bağlı değildir; akımı sınırlı KGK'da KAK'sız devre hiçbir durumda "uygun" olmaz
    modlu = false; Sr = 60; Object.assign(pn.circuits[1], { rcd: true, rcdIdn: 300, rcdType: 'A' }); assert.deepEqual(al().miss, ['SRC', null]); assert.deepEqual(boyut(), ['unchecked', 'ok']);
    kind = 'ups'; assert.deepEqual(al().miss, ['SRC', null]); modlu = true; q = al(); assert.notEqual(q.ok[0], true); assert.notEqual(boyut()[0], 'ok');
    // jeneratörün beslediği alt pano da denetlenir, köşkün öbür panoları etkilenmez
    kind = 'gen'; modlu = false; P.list.push(pano('POMPA', 'ORTAK', 'NYY 4x16', 16, 16, 60, [devre('1', 'Drenaj pompası', 'motor', '3F', 7.5, 0.85, 90, 'NYY 4x10', 10, { curve: 'D', eta: 0.88, kst: 6 })]));
    assert.ok((Zg(60) + hat(60, 16) + hat(90, 10)) * 320 > 230); assert.deepEqual(al('POMPA').miss, ['SRC']); assert.ok(al('SDK4').miss.every((m) => m !== 'SRC'));
    modlu = true; assert.deepEqual(al('POMPA').ok, [false]); assert.deepEqual(boyut('POMPA'), ['bad']);
  } finally { off(); off2(); }
});

// ---------------------------------------------------------------- bütün proje: her değişiklikten sonra bütün yerler aynı değeri gösterir
const K = { Cu: 56, Al: 35 };
const dusum = (P, cos, L, S, mat = 'Cu') => { const I = (P * 1000) / (Math.sqrt(3) * 400 * cos), R = L / (K[mat] * S), X = (0.08 * L) / 1000; return (100 * Math.sqrt(3) * I * (R * cos + X * Math.sqrt(1 - cos * cos))) / 400; };
const dongu = (L, S, Spe = S, mat = 'Cu') => Math.hypot(((1.2 * L) / K[mat]) * (1 / S + 1 / Spe), (2 * 0.08 * L) / 1000);
/** Son direkte düşüm ve döngü (el hesabı) ↔ cetvel, BOYUTLANDIR, yük akışı, ağ modeli kısa devresi, metraj, maliyet, etiket */
function hepsi(P, doc, bek, msg) {
  const m = computeProject(P.list, P.source), r = m.get('AYD'), ada = (n) => r.rows.find((x) => x.no === n);
  for (const [no, b] of Object.entries(bek)) {
    const x = ada(no); near(x.P, b.P, 1e-9, `${msg} P`); near(x.L, b.L, 1e-9, `${msg} L`);
    near(x.pct, dusum(b.P, 0.95, b.L, b.S, b.mat), 1e-9, `${msg} %e`); near(x.loop.Zs, r.Ze + dongu(b.L, b.S, b.S, b.mat), 1e-9, `${msg} Zs`);
    const et = [...doc.items.values()].map((i) => i.e).find((e) => e._circuitLabel === `AYD/${no}`); assert.ok(et.text.endsWith(x.cable), `${msg} etiket ${et.text} ↔ ${x.cable}`);
  }
  const D = dimensionProject(P, { checkOnly: true, sc: () => null });
  for (const x of D.rows) { const q = m.get(x.pano).rows.find((y) => y.no === x.no); near(x.criteria.c4.pct, q.pct, 1e-9, `${msg} ${x.pano}/${x.no}`); if (q.loop) near(x.criteria.c3.Zs, q.loop.Zs, 1e-9); }
  const M = buildNetModel({ project: P }), sc = scAnalyze(M, { settings: { motors: 'off' } }), lf = runLoadFlow({ M, panelRes: m });
  for (const b of sc.buses) near(b.Ik3max / 1000, m.get(b.id.slice(2)).Ik3, 2e-3, `${msg} ${b.id}`);
  assert.ok(lf.converged); for (const p of P.list) { const k = Math.max(...lf.S.nodes.get(`P:${p.name}`).dU) / m.get(p.name).cumFeedMax; assert.ok(k > 1.05 && k < 1.35, `${msg} ${p.name} yük akışı / cetvel ${k}`); }
  const boq = projectBoq(P.list, doc, P.source).rows, cost = costQuantities(P.list, doc, P.source).rows, L = P.list.reduce((t, p) => t + p.feeder.L + p.circuits.reduce((q, c) => q + c.L, 0), 0);
  near(boq.filter((x) => x.unit === 'm').reduce((t, x) => t + x.qty, 0), L, 1e-9, `${msg} kablo metrajı`);
  for (const x of boq) near(cost.find((y) => y.item === x.item)?.qty ?? NaN, x.qty, 1e-6, `${msg} ${x.item}`);
  assert.equal(boq.find((x) => x.item === 'Projektör').qty, 14, msg); temiz(denet(doc, P), msg);
}

test('altyapı projesi baştan sona: LED, alüminyum kablo, köşk kaldırma, birim ve döndürme sonrası bütün sonuçlar aynı', () => {
  const { R, P, doc, A, B, c } = plan();
  hepsi(P, doc, { 1: { P: 1.05, L: 225, S: 10 }, 2: { P: 1.05, L: 230, S: 10 } }, 'kurulum');
  // 150 W sodyum → 60 W LED: cetvel güncellenene kadar uyumsuz, sonra 7 × 60 = 0,42 kW; geri al / yinele ikisini birlikte taşır
  const led = [...A, ...B].map((id) => { const before = structuredClone(doc.items.get(id).e), after = structuredClone(before); setAttr(doc, after, 'GUC', '60'); return { id, before, after }; });
  doc.commit('LED', led); assert.equal(denet(doc, P).drift.length, 2); guncelle(R, P);
  const L1 = { P: 0.42, L: 225, S: 10 }, L2 = { P: 0.42, L: 230, S: 10 }; hepsi(P, doc, { 1: L1, 2: L2 }, 'LED');
  R.go('U'); R.go('U'); hepsi(P, doc, { 1: { ...L1, P: 1.05 }, 2: { ...L2, P: 1.05 } }, 'LED geri'); R.go('REDO'); R.go('REDO'); hepsi(P, doc, { 1: L1, 2: L2 }, 'LED yinele');
  // bakır → alüminyum: 1. devre ve SDK1 beslemesi; Iz tablosu olmadığından üretici değeri girilene dek uygun denmez
  for (const [o, yeni] of [[c('1'), 'NAYY 4x16'], [ad(P, 'SDK1').feeder, 'NAYY 3x150+70']]) { const old = o.cable; o.cable = yeni; applyCableText(o, old); }
  assert.equal(denet(doc, P).labels.length, 1); doc.commit('etiket', labelUpdates(doc, P.list).changes);
  const A1 = { P: 0.42, L: 225, S: 16, mat: 'Al' }; hepsi(P, doc, { 1: A1, 2: L2 }, 'alüminyum');
  assert.equal(rowStatus(ad(P, 'AYD'), computeProject(P.list, P.source).get('AYD').rows[0]), 'unchecked'); c('1').Iz = 74;
  assert.equal(rowStatus(ad(P, 'AYD'), computeProject(P.list, P.source).get('AYD').rows[0]), 'ok');
  // köşk kaldırıldı: toplam talep değişmez, K1'de toplanır
  const Pt = (n) => computeProject(P.list, P.source).get(n).Pt, once = Pt('K1') + Pt('K2'); koskTasi(P, 'K2', 'K1');
  for (const id of [...doc.order]) if (getAttr(doc.items.get(id).e, 'PANO') === 'K2') doc.commit('köşk', [{ id, before: structuredClone(doc.items.get(id).e), after: null }]);
  near(Pt('K1'), once, 1e-3); hepsi(P, doc, { 1: A1, 2: L2 }, 'köşk kaldırıldı');
  // metre → milimetre: ölçekleme ve INSUNITS arasında boylar uyumsuz görünür, sonra aynı
  R.go('SCALE', 'ALL', '', '0,0', '1000'); assert.deepEqual(denet(doc, P).drift.map((d) => d.no), ['1', '2']);
  R.go('INSUNITS', '4'); assert.equal(doc.units, 4); hepsi(P, doc, { 1: A1, 2: L2 }, 'milimetre');
  R.go('ROTATE', 'ALL', '', `${X0 * 1000},${Y0 * 1000}`, '-30'); hepsi(P, doc, { 1: A1, 2: L2 }, 'döndürüldü');
  // .vcad ve DXF
  const N = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data).obj, d = new CadDocument(); d.loadNative(N); hepsi(N.panels, d, { 1: A1, 2: L2 }, '.vcad');
});

test('döndürülmüş UCS ile çizilen güzergâh: boylar UCS eksenlerinde ölçülür', () => {
  const R = cizim(), P = altyapi(); R.doc.units = 6; const a = Math.PI / 6;
  koy(R, 'VC_TALI_PANO', 0, 0, 'AYD'); R.go('UCS', `${X0},${Y0}`, '@10<30', '');
  // direkler UCS'de (40·i, 12): el hesabı 40·7 + 12 = 292 m
  const ids = Array.from({ length: 7 }, (_, i) => { const u = 40 * (i + 1), v = 12; return koy(R, 'VC_PROJEKTOR', u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a)); });
  autodevre(R, P, ids, '1'); near(ad(P, 'AYD').circuits[0].L, 292, 1e-9); temiz(denet(R.doc, P));
  R.go('UCS', 'W'); temiz(denet(R.doc, P)); near(routeLengths(R.doc, ['AYD']).get('AYD/1'), 292, 1e-9);
});
