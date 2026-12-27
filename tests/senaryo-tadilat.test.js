// Tadilat projesi: başka programın çizimi açılır, temizlenir, mevcut / sökülecek / yeni cihazlar ayrılır, yeni devreler mevcutlardan sonra
// numaralanır, iki pafta basılır; sonra mimar yeni plan yollar, duvar taşınır, çizim öbür programa geri gider. Beklenen sayılar elle bulunmuştur.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { compareInventories } from '../src/dwg/selfcheck.js';
import { r12Report, lossLines } from '../src/savefmt.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, syncPanel } from '../src/electrical.js';
import { newItemId } from '../src/itemid.js';
import { routeEntities, scheduleDrift, usedNumbers, suggestStartNo, loadItems, planCircuits, circuitNumbers, autoCircuitChanges, auditInstallation, driftNote } from '../src/autocircuit.js';
import { unitToMeter } from '../src/calc.js';
import { newPanel, computeProject, rowStatus, panelCsv } from '../src/panel.js';
import { costQuantities } from '../src/boqcost.js';
import { isWire } from '../src/schemnet.js';
import { ops } from '../src/ext/layouts.js';
import { listStates } from '../src/layerstates.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { panelLocation, collectCircuits, tagPanel } from '../src/electrical.js';
import { commitWithPanels } from '../src/autocircuit.js';
import { pubOps } from './fixtures/d6-pafta.mjs';
import { projectBoq } from '../src/boq.js';
import { loadXref, buildXrefContent } from '../src/xref.js';
import { _xrefInternals as X } from '../src/ext/xref.js';
import { compareDocs, statsOf } from '../src/compare.js';
import { parseDrawing } from '../src/parsecore.js';

const env = await createEnv();
const YOL = '..\\mimar\\zemin.dwg';
const T1254 = new TextDecoder('windows-1254'), KOD = new Map();
for (let i = 0; i < 256; i++) KOD.set(T1254.decode(Uint8Array.of(i)), i);
const cp1254 = (s) => Uint8Array.from([...s].map((k) => KOD.get(k) ?? 63));
const utf8 = (s) => new TextEncoder().encode(s);
const ac = (bytes) => openDocument(env, 'yabanci.dxf', bytes).doc;

/** Başka programın çizimi: kod sayfası 1254, çizim birimi yok (ölçüler m), Türkçe katman / blok adları, bulunmayan yazı tipi, dış referans */
function yabanci({ r12 = false, duvar = 5, ek = '' } = {}) {
  const o = [], p = (...a) => { for (let i = 0; i < a.length; i += 2) if (!r12 || ![100, 330].includes(a[i])) o.push(String(a[i]), String(a[i + 1])); };
  let h = 0x100; const H = () => (h++).toString(16).toUpperCase();
  p(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, r12 ? 'AC1009' : 'AC1015', 9, '$DWGCODEPAGE', 3, 'ANSI_1254', 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES');
  const tablo = (ad, sub, kayit) => { p(0, 'TABLE', 2, ad, 5, H(), 100, 'AcDbSymbolTable', 70, kayit.length); for (const [n, ...x] of kayit) p(0, ad, 5, H(), 100, 'AcDbSymbolTableRecord', 100, sub, 2, n, ...x); p(0, 'ENDTAB'); };
  tablo('LTYPE', 'AcDbLinetypeTableRecord', (r12 ? ['Continuous'] : ['ByBlock', 'ByLayer', 'Continuous']).map((n) => [n, 70, 0, 3, '', 72, 65, 73, 0, 40, 0]));
  tablo('LAYER', 'AcDbLayerTableRecord', [['0', 7], ['DUVAR-MİMARİ', 8], ['ELK_PRİZ_MEVCUT', 1], ['ELK_AYDINLATMA', 3], ['Şema Notları', 2], ['BOŞ KATMAN ğüşıöç', 6]].map(([n, k]) => [n, 70, 0, 62, k, 6, 'Continuous']));
  tablo('STYLE', 'AcDbTextStyleTableRecord', [['Standard', 'txt'], ['MIMARI', 'ozelfont.shx']].map(([n, f]) => [n, 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 2.5, 3, f, 4, '']));
  const br = {};
  if (!r12) { p(0, 'TABLE', 2, 'BLOCK_RECORD', 5, '1', 100, 'AcDbSymbolTable', 70, 5); for (const n of ['*Model_Space', '*Paper_Space', 'PRİZ-ESKİ', 'ARMATUR_60', 'MIMARI-ZEMIN']) p(0, 'BLOCK_RECORD', 5, br[n] = H(), 100, 'AcDbSymbolTableRecord', 100, 'AcDbBlockTableRecord', 2, n); p(0, 'ENDTAB'); }
  p(0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS');
  const nesne = (t, katman, ic, sub, ...x) => p(0, t, 5, H(), 330, br[ic], 100, 'AcDbEntity', 8, katman, 100, sub, ...x);
  const cizgi = (l, ic, a, b, c, d) => nesne('LINE', l, ic, 'AcDbLine', 10, a, 20, b, 30, 0, 11, c, 21, d, 31, 0);
  const blok = (n, bayrak, govde = null, yol = null) => { nesne('BLOCK', '0', n, 'AcDbBlockBegin', 2, n, 70, bayrak, 10, 0, 20, 0, 30, 0, 3, n, ...(yol ? [1, yol] : [])); govde?.(); nesne('ENDBLK', '0', n, 'AcDbBlockEnd'); };
  if (!r12) { blok('*Model_Space', 0); blok('*Paper_Space', 0); }
  blok('PRİZ-ESKİ', 0, () => { nesne('CIRCLE', '0', 'PRİZ-ESKİ', 'AcDbCircle', 10, 0, 20, 0, 30, 0, 40, 0.1); cizgi('0', 'PRİZ-ESKİ', -0.1, 0, 0.1, 0); });
  blok('ARMATUR_60', 0, () => cizgi('0', 'ARMATUR_60', -0.3, -0.3, 0.3, 0.3));
  blok('MIMARI-ZEMIN', 4, null, YOL);
  p(0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const M = '*Model_Space', ekle = (n, l, x, y) => nesne('INSERT', l, M, 'AcDbBlockReference', 2, n, 10, x, 20, y, 30, 0);
  for (const q of [[0, 0, 10, 0], [10, 0, 10, 8], [10, 8, 0, 8], [0, 8, 0, 0], [duvar, 0, duvar, 8]]) cizgi('DUVAR-MİMARİ', M, ...q);
  for (const [x, y] of [[1, 0.1], [3, 0.1], [duvar - 0.1, 2], [duvar - 0.1, 4]]) ekle('PRİZ-ESKİ', 'ELK_PRİZ_MEVCUT', x, y);
  for (const [x, y] of [[2.5, 2], [2.5, 6], [7.5, 4]]) ekle('ARMATUR_60', 'ELK_AYDINLATMA', x, y);
  nesne('TEXT', 'Şema Notları', M, 'AcDbText', 10, 1, 20, 9, 30, 0, 40, 0.25, 1, `Mevcut linye ğüşıöçĞÜŞİÖÇ${ek}`, 7, 'MIMARI', 100, 'AcDbText');
  ekle('MIMARI-ZEMIN', '0', 0, 0);
  p(0, 'ENDSEC'); if (!r12) p(0, 'SECTION', 2, 'OBJECTS', 0, 'DICTIONARY', 5, 'C', 100, 'AcDbDictionary', 0, 'ENDSEC'); p(0, 'EOF');
  return cp1254(o.join('\r\n') + '\r\n');
}

/** Mimarın zemin planı (m): dış duvar 10 × 8, bölme duvarı x = duvar; gerçek dosya gibi yazılıp okunur */
function mimarDosya(duvar = 5, units = 6) {
  const d = new CadDocument(); d.units = units; d.addLayer('DUVAR', '#808080');
  d.addEntities('m', [[0, 0, 10, 0], [10, 0, 10, 8], [10, 8, 0, 8], [0, 8, 0, 0], [duvar, 0, duvar, 8]].map(([a, b, x, y]) => ({ type: 'LINE', layer: 'DUVAR', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x, y, z: 0 } })));
  return utf8(writeDxf2004(d));
}
const mimar = (duvar) => buildXrefContent(openDocument(env, 'zemin.dxf', mimarDosya(duvar)).db, 'MIMARI-ZEMIN');

let sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { if (sonHost) setHost(sonHost); });

test('R12 dosyasındaki dış referansın yolu okunur; R12 kaydı dış referansı yolu ve bayrağıyla, içeriksiz yazar', () => {
  const ref = (d) => { const x = d.blocks.get('MIMARI-ZEMIN')?._xref; return x && [x.path, x.overlay, x.status]; };
  for (const r12 of [false, true]) {
    const d = ac(yabanci({ r12 })); assert.deepEqual(ref(d), [YOL, false, 'unresolved'], `R12: ${r12}`);
    assert.ok(d.layers.has('ELK_PRİZ_MEVCUT') && d.layers.has('BOŞ KATMAN ğüşıöç'));
    assert.ok([...d.items.values()].some((i) => i.e.type === 'TEXT' && i.e.text === 'Mevcut linye ğüşıöçĞÜŞİÖÇ'));
    for (const yaz of [writeDxf2004, writeDxf]) assert.deepEqual(ref(ac(utf8(yaz(d)))), [YOL, false, 'unresolved'], yaz.name);
  }
  // yüklü referans: "AD|KATMAN" adları AutoCAD'de yalnız dış referansa bağımlı kayıt olarak geçerlidir
  const d = ac(yabanci()); d.units = 0;
  assert.ok(!lossLines(r12Report(d)).changed.some((s) => s.includes('MIMARI-ZEMIN')));
  loadXref(d, 'MIMARI-ZEMIN', mimar(), { path: YOL });
  assert.equal(d.blocks.get('MIMARI-ZEMIN').entities.length, 5);
  const t = writeDxf(d);
  assert.ok(t.includes('  2\r\nMIMARI-ZEMIN|DUVAR\r\n 70\r\n    48\r\n')); assert.ok(!t.includes('  8\r\nMIMARI-ZEMIN|DUVAR\r\n'));
  assert.ok(lossLines(r12Report(d)).changed.some((s) => s.includes('MIMARI-ZEMIN')), 'içeriğin yazılmadığı kaydetmeden önce söylenir');
});

const sembol = (doc, name, x, y, layer, ozn = {}, olcek = 1) => {
  ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: olcek, yScale: olcek, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
  for (const [k, v] of Object.entries(ozn)) setAttr(doc, e, k, v);
  return e;
};

test('birimsiz çizim: güzergâh boyu mm sayılıp gerilim düşümü "uygun" gösterilmez', () => {
  const kur = (units) => {
    const doc = new CadDocument(); doc.units = units;
    doc.addEntities('x', [sembol(doc, 'VC_PRIZ_TOPRAKLI', 60, 0, '0', { PANO: 'TP', DEVRE: '1', GUC: '3000' }), ...routeEntities('TP/1', [[0, 0], [60, 0]], { cable: 'NYM 3x2,5' }), { type: 'LINE', layer: 'E-TAVA', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 7, y: 0, z: 0 } }]);
    const pn = { ...newPanel(), name: 'TP', circuits: [] }, r = syncPanel(pn, doc, unitToMeter(units));
    return { doc, pn, r, row: computeProject([pn]).get('TP').rows[0] };
  };
  // metre çiziminde 60 m: ΔU = 2·L·I·(R·cosφ + X·sinφ), I = 3000/(230·0,9) = 14,49 A → %e ≈ 4,9 (sınır 3)
  const m = kur(6); assert.equal(m.pn.circuits[0].L, 60); assert.ok(m.row.pct > 4 && m.row.pct < 6); assert.equal(rowStatus(m.pn, m.row), 'bad');
  const b = kur(0), [c] = b.pn.circuits;
  assert.equal(c.L, 0); assert.equal(b.row.pct, null); assert.equal(rowStatus(b.pn, b.row), 'unchecked');
  assert.ok(b.r.changes.some((x) => x.includes('UNITS')));
  c.L = 60; const r2 = syncPanel(b.pn, b.doc, unitToMeter(0)); // elle girilen boy silinmez, çizimle fark sayılmaz
  assert.equal(c.L, 60); assert.deepEqual(scheduleDrift(b.doc, [b.pn], { unitM: unitToMeter(0) }), []); assert.ok(r2.changes.some((x) => x.includes('UNITS')));
  assert.ok(costQuantities([b.pn], b.doc).issues.some((x) => x.includes('UNITS')) && !costQuantities([m.pn], m.doc).issues.some((x) => x.includes('UNITS')));
  b.doc.units = 6; syncPanel(b.pn, b.doc, unitToMeter(6)); assert.equal(c.L, 60); // birim seçilince aynı sonuç
});

test('üzerinden geçilmiş mevcut linyenin (sembolsüz TP/1, TP/2) numarası yeni devreye verilmez, güzergâhı silinmez', () => {
  const doc = new CadDocument(); doc.units = 6; const pn = { ...newPanel(), name: 'TP', circuits: [] };
  doc.addEntities('mevcut', [...routeEntities('TP/1', [[0, 0], [5, 0]], { cable: 'NYM 3x2,5' }), ...routeEntities('TP/2', [[0, 0], [0, 5]], { cable: 'NYM 3x1,5' }), ...routeEntities('TP-2/3', [[0, 1], [0, 5]])]);
  const ids = doc.addEntities('yeni', [[3, 3], [4, 3], [8, 1]].map(([x, y]) => sembol(doc, 'VC_PRIZ_TOPRAKLI', x, y, '0')));
  assert.equal(suggestStartNo(doc, pn, 'TP'), '3'); // başka panonun (TP-2) 3 numarası karışmaz
  const { items } = loadItems(doc, ids, { VC_PRIZ_TOPRAKLI: 300 }), plan = planCircuits(items, [0, 0], { limits: { priz: { maxCount: 2 } } }), plansiz = new Set(ids);
  const dagit = (bas) => { const u = usedNumbers(doc, pn, 'TP', plansiz); circuitNumbers(bas, plan.length, (n) => u.hard.has(n)).forEach((n, i) => { plan[i].no = n; }); return autoCircuitChanges(doc, plan, { pano: 'TP', start: [0, 0], newId: newItemId, textHeight: 0.2 }).changes; };
  let ch = dagit('1'); assert.deepEqual(plan.map((c) => c.no), ['3', '4']); assert.ok(!ch.some((c) => c.before && !c.after));
  doc.commit('AUTODEVRE', ch);
  ch = dagit('3'); assert.deepEqual(plan.map((c) => c.no), ['3', '4'], 'yeniden dağıtılan devre kendi numarasını kullanabilir');
});

test('metraj ve maliyet: mimarın dış referansı malzeme sayılmaz; mevcut / sökülecek katmandaki semboller sayıldığı söylenir', () => {
  const doc = ac(yabanci()), list = [{ ...newPanel(), name: 'TP', circuits: [] }];
  doc.addLayer('SÖKÜLECEK', '#ff0000'); doc.addLayer('YENİ', '#00ff00');
  doc.addEntities('x', [sembol(doc, 'VC_SPOT', 1, 1, 'SÖKÜLECEK'), sembol(doc, 'VC_SPOT', 2, 1, 'YENİ')]);
  for (const yuklu of [false, true]) {
    if (yuklu) loadXref(doc, 'MIMARI-ZEMIN', mimar(), { path: YOL });
    const B = projectBoq(list, doc), C = costQuantities(list, doc, null, { nested: true });
    const say = (rows) => rows.filter((r) => /Semboller/.test(r.grp || r.cat)).map((r) => r.qty).sort();
    assert.deepEqual([say(B.rows), say(C.rows)], [[2, 3, 4], [2, 3, 4]]); // 2 spot, 3 armatür, 4 priz; plan yok
    for (const n of [B.notes, C.notes]) { assert.ok(n.some((x) => x.includes('MIMARI-ZEMIN'))); assert.ok(n.some((x) => x.includes('ELK_PRİZ_MEVCUT (4)') && x.includes('SÖKÜLECEK (1)') && !x.includes('YENİ'))); }
  }
});

test('DWG kaydı (iki yazıcı): dış referans boş bloğa dönüşmez; yolu, bindirme bayrağı ve bağımlı katmanı kalır; yitirilirse denetim söyler', async () => {
  const doc = ac(yabanci()); loadXref(doc, 'MIMARI-ZEMIN', mimar(), { path: YOL });
  const yol2 = 'C:\\Şantiye\\ığ\\kat 1.dwg';
  doc.blocks.set('ÜST', { name: 'ÜST', basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: yol2, file: 'kat 1.dwg', overlay: true, status: 'unresolved' } });
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'ÜST', insertionPoint: { x: 3, y: 4, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const metin = writeDxf2004(doc, DWG_DXF_OPTS);
  for (const backend of env.hasFork ? ['js', 'wasm', 'auto'] : ['js']) {
    const r = writeDwgFromDxf(metin, { lib: env.lib, fork: await env.newFork(), backend });
    assert.ok(r.check.ok, `${backend}: ${r.check.errors}`);
    const { doc: b, db } = openDocument(env, 'x.dwg', r.bytes), x = (n) => { const q = b.blocks.get(n)?._xref; return q && [q.path, q.overlay]; };
    assert.deepEqual([x('MIMARI-ZEMIN'), x('ÜST')], [[YOL, false], [yol2, true]], backend);
    assert.equal(b.order.length, doc.order.length, backend);
    assert.ok(db.layers.some((l) => l.name === 'MIMARI-ZEMIN|DUVAR'), backend);
  }
  const bos = { types: {}, handles: new Map(), layers: new Set(), blocks: new Set(['A']), unsupported: {} };
  assert.match(compareInventories({ ...bos, xrefs: new Set(['A']) }, { ...bos, xrefs: new Set() }, {}).errors.join(), /Dış referans.*A/);
});

test('R12 olarak gidip gelen çizim: eski POLYLINE nesnesine dönen linye güzergâhı, tava ve tel yine tanınır', () => {
  const doc = new CadDocument(); doc.units = 6; for (const l of ['E-LINYE', 'E-TAVA']) doc.addLayer(l, '#ff5050');
  const tava = { type: 'LWPOLYLINE', layer: 'E-TAVA', colorIndex: 256, flag: 0, vertices: [{ x: 0, y: 5, bulge: 0 }, { x: 4, y: 5, bulge: 0 }, { x: 4, y: 8, bulge: 0 }] };
  doc.addEntities('x', [sembol(doc, 'VC_PRIZ_TOPRAKLI', 9, 4, '0', { PANO: 'TP', DEVRE: '1', GUC: '300' }), ...routeEntities('TP/1', [[0, 0], [9, 0], [9, 4]], { cable: 'NYM 3x2,5', textHeight: 0.2 }), tava]);
  const list = [{ ...newPanel(), name: 'TP', circuits: [] }], boy = (d) => { const pn = structuredClone(list[0]); syncPanel(pn, d, 1); return pn.circuits.map((c) => [c.no, c.P, c.L]); };
  const d = ac(utf8(writeDxf(doc)));
  assert.equal([...d.items.values()].filter((i) => i.e.type === 'POLYLINE2D').length, 2);
  assert.deepEqual([boy(doc), boy(d)], [[['1', 0.3, 13]], [['1', 0.3, 13]]]); // 9 + 4 m
  assert.deepEqual(auditInstallation(d, { list }, { unitM: 1 }).noRoute, []);
  const tavaM = (q) => costQuantities(list, q).rows.filter((r) => r.cat === 'Kanal / boru').map((r) => r.qty);
  assert.deepEqual([tavaM(doc), tavaM(d)], [[7], [7]]); // 4 + 3 m
  assert.ok(isWire([...d.items.values()].find((i) => i.e.type === 'POLYLINE2D').e, () => true));
});

test('duvarla taşınan prizler: ESNET güzergâhı izler; yalnız sembol taşınırsa eski L ile "uygun" denmez, geri alınca düzelir', () => {
  const W = cizim(), { doc } = W; doc.units = 6; for (const l of ['DUVAR', 'E-LINYE']) doc.addLayer(l, '#808080');
  const duvar = { type: 'LINE', layer: 'DUVAR', colorIndex: 256, startPoint: { x: 9, y: -1, z: 0 }, endPoint: { x: 9, y: 9, z: 0 } };
  const [did, pid] = doc.addEntities('x', [duvar, sembol(doc, 'VC_PRIZ_TOPRAKLI', 9, 4, '0', { PANO: 'TP', DEVRE: '1', GUC: '300' }, 0.3), ...routeEntities('TP/1', [[0, 0], [9, 0], [9, 4]], { cable: 'NYM 3x2,5', textHeight: 0.2 })]);
  const list = [{ ...newPanel(), name: 'TP', circuits: [] }]; syncPanel(list[0], doc, 1);
  const fark = () => scheduleDrift(doc, list, { unitM: 1 });
  assert.deepEqual([list[0].circuits[0].L, fark()], [13, []]);
  W.go('STRETCH', 'C', '8,-2', '10,10', '', '0,0', '2,0');
  assert.equal(doc.items.get(did).e.startPoint.x, 11); assert.equal(doc.items.get(pid).e.insertionPoint.x, 11);
  assert.deepEqual(fark().map((d) => d.diffs), [[{ field: 'L', drawing: 15, panel: 13 }]]); // 11 + 4 m
  doc.undo(); assert.deepEqual(fark(), []);
  W.ed.sel.clear(); W.ed.sel.add(did); W.ed.sel.add(pid); W.go('MOVE', '0,0', '20,0'); // güzergâh eski yerinde kalır
  assert.equal(doc.items.get(pid).e.insertionPoint.x, 29);
  assert.deepEqual(fark(), [{ pano: 'TP', no: '1', diffs: [], off: { ids: [pid], panel: false } }]);
  const A = auditInstallation(doc, { list }, { unitM: 1 }); assert.deepEqual(A.offRoutes.map((r) => [r.key, r.ids]), [['TP/1', [pid]]]); assert.ok(A.total > 0);
  const csv = panelCsv(list[0], list, null, { drift: driftNote(fark()) }); assert.ok(/güzergâhından uzakta/.test(csv) && !/Denetim: UYGUN/.test(csv) && !/Çizimden güncelle/.test(csv));
  doc.undo(); assert.deepEqual([fark(), auditInstallation(doc, { list }, { unitM: 1 }).offRoutes], [[], []]);
});

test('mimarın yeni sürümü: karşılaştırma yalnız duvarı ve prizlerini bulur; dış referans yenilenir, katman ayarı kalır, birim değişikliği söylenir', async () => {
  assert.deepEqual((({ added, deleted, modified, moved }) => [added, deleted, modified, moved])(statsOf(compareDocs(ac(yabanci()), ac(yabanci({ duvar: 6 }))))), [0, 0, 0, 3]);
  const doc = ac(yabanci()), iletiler = []; doc.units = 6; let dosya = mimarDosya(5);
  const eski = globalThis.window;
  try {
    X.S.dirs = null;
    setHost({ ...getHost(), app: { parseCad: async (n, b) => ({ db: parseDrawing(env.lib, env.consts, n, b) }), message: (m, e) => iletiler.push([m, !!e]), savePath: 'D:\\is\\proje\\ana.dxf' }, editor: { sel: new Set(), doc, run() {} }, get doc() { return doc; }, modelDoc: doc, toast() {}, renderLayers() {}, updateTitle() {}, renderer: { request() {}, requestOverlay() {} }, onActiveDoc() {} });
    // pencere sonradan tanımlanır: setHost eklentilerin süreklilik zamanlayıcılarını başlatmasın
    globalThis.window = { desktop: { openPath: async () => null, call: async (_n, is, a) => (is === 'folders' ? [] : { path: a.paths[0], bytes: dosya }) } };
    const duvarlar = () => doc.blocks.get('MIMARI-ZEMIN').entities.map((e) => e.startPoint.x).sort().join();
    await X.reloadXrefs(['MIMARI-ZEMIN']); assert.equal(duvarlar(), '0,0,10,10,5', JSON.stringify(iletiler));
    doc.layers.get('MIMARI-ZEMIN|DUVAR').color = '#123456'; const adim = doc.undoStack.length;
    dosya = mimarDosya(6); await X.reloadXrefs(['MIMARI-ZEMIN']);
    assert.equal(duvarlar(), '0,0,10,10,6'); assert.equal(doc.layers.get('MIMARI-ZEMIN|DUVAR').color, '#123456'); assert.equal(doc.undoStack.length, adim + 1);
    assert.ok(!iletiler.some(([, e]) => e), JSON.stringify(iletiler));
    doc.undo(); assert.equal(duvarlar(), '0,0,10,10,5'); doc.redo();
    dosya = mimarDosya(6, 4); await X.reloadXrefs(['MIMARI-ZEMIN']); // aynı sayılar, bu kez mm: 1/1000 ölçek gerekir
    assert.ok(iletiler.some(([m, e]) => e && m.includes('m → mm') && m.includes('0,001')), JSON.stringify(iletiler));
  } finally { if (eski === undefined) delete globalThis.window; else globalThis.window = eski; }
});

test('tadilat baştan sona: birim, mevcut / sökülecek / yeni katmanlar, numaralama, cetvel, iki pafta, kayıt biçimleri, yirmi adım geri', async () => {
  const W = cizim(), { doc } = W, { db } = openDocument(env, 'yabanci.dxf', yabanci()); doc.load(db, 'yabanci.dxf');
  const P = { cur: 0, source: null, ext: {}, list: [{ ...newPanel(), name: 'TP', circuits: [] }] };
  setHost({ ...getHost(), app: W.app, editor: W.ed, renderer: W.app.renderer, get doc() { return doc; }, modelDoc: doc, project: () => P, saveProject() {}, unitMm: () => 1000, toast: (m, e) => W.msgs.push([m, !!e]), renderLayers() {}, updateTitle() {} });
  const nesneler = (d = doc) => d.order.map((id) => d.items.get(id).e), katmanda = (l) => doc.order.filter((id) => doc.items.get(id).e.layer === l), iz = () => JSON.stringify(doc.order.map((id) => [id, doc.items.get(id).e]));
  const tasi = (ids, l) => { W.ed.sel.clear(); for (const id of ids) W.ed.sel.add(id); W.go('CHPROP', 'LA', l, ''); W.ed.cancel(true); W.ed.sel.clear(); };
  assert.equal(doc.units, 0); W.go('-UNITS', 'T'); assert.equal(doc.units, 6);
  W.go('-LAYER', 'N', 'E-MEVCUT,E-SOKULECEK,E-YENI,E-LINYE', '');
  const bas = iz(), adim0 = doc.undoStack.length;
  // mevcut: 4 priz (2 sökülecek, 2 kalacak), 3 armatür kalacak; her cihaz ayrı adım
  const priz = katmanda('ELK_PRİZ_MEVCUT'), arm = katmanda('ELK_AYDINLATMA'); assert.deepEqual([priz.length, arm.length], [4, 3]);
  priz.forEach((id, i) => tasi([id], i < 2 ? 'E-SOKULECEK' : 'E-MEVCUT')); arm.forEach((id) => tasi([id], 'E-MEVCUT'));
  assert.deepEqual([katmanda('E-SOKULECEK').length, katmanda('E-MEVCUT').length], [2, 5]);
  // mevcut linyenin üzerinden geçilir: TP/1, TP/2
  for (const [k, yol] of [['TP/1', [[0.5, 7.5], [2.5, 7.5], [2.5, 2]]], ['TP/2', [[0.5, 7.5], [4.9, 7.5], [4.9, 2]]]]) doc.addEntities('mevcut linye', routeEntities(k, yol, { textHeight: 0.15 }).map((e) => ({ ...e, layer: 'E-LINYE' })));
  const pano = sembol(doc, 'VC_TALI_PANO', 0.5, 7.5, 'E-YENI', {}, 0.3); tagPanel(doc, pano, 'TP'); doc.addEntities('pano', [pano]);
  const yeni = [['VC_PRIZ_TOPRAKLI', 5.1, 2], ['VC_PRIZ_TOPRAKLI', 5.1, 4], ['VC_PRIZ_TOPRAKLI', 9, 0.2], ['VC_SPOT', 7, 3], ['VC_SPOT', 7, 6]].map(([n, x, y]) => doc.addEntities(n, [sembol(doc, n, x, y, 'E-YENI', {}, 0.3)])[0]);
  const { items } = loadItems(doc, yeni, { VC_PRIZ_TOPRAKLI: 300, VC_SPOT: 20 }), bas0 = panelLocation(doc, 'TP'), plan = planCircuits(items, bas0, { limits: { priz: { maxCount: 4 }, aydinlatma: { maxCount: 10 } } }), u = usedNumbers(doc, P.list[0], 'TP', new Set(yeni));
  circuitNumbers(suggestStartNo(doc, P.list[0], 'TP'), plan.length, (n) => u.hard.has(n) || u.soft.has(n)).forEach((n, i) => { plan[i].no = n; });
  commitWithPanels({ project: () => P, saveProject() {} }, doc, 'AUTODEVRE', autoCircuitChanges(doc, plan, { pano: 'TP', start: bas0, newId: newItemId, textHeight: 0.15 }).changes, ['TP'], (ps) => ps.forEach((p) => syncPanel(p, doc, 1)));
  // el hesabı: aydınlatma 2 × 20 W, (0,5;7,5) → (7;7,5) → (7;3) = 6,5 + 4,5; priz 3 × 300 W, 4,6 + 5,5 + 3,9 + 1,8
  const cetvel = () => P.list[0].circuits.map((c) => [c.no, c.P, c.L]);
  assert.deepEqual(cetvel(), [['3', 0.04, 11], ['4', 0.9, 15.8]]);
  assert.deepEqual(scheduleDrift(doc, P.list, { unitM: 1 }), []);
  const adet = () => projectBoq(P.list, doc).rows.filter((r) => /Semboller/.test(r.grp)).map((r) => r.qty).sort(); assert.deepEqual(adet(), [2, 3, 3, 4]); // spot, armatür, yeni priz, eski priz; pano cetvelden
  // paftalar
  const pafta = (ad, donuk) => { ops.create(ad); assert.equal(W.app.layoutIndex, doc.layouts.findIndex((l) => l.name === ad)); W.go('VPLAYER', 'F', donuk, 'A', ''); W.ed.cancel(true); W.app.setLayout(-1); };
  pafta('SÖKÜM', 'E-YENI,E-LINYE'); pafta('YENİ DURUM', 'E-SOKULECEK');
  W.go('-LAYERSTATE', 'S', 'BASKI', '', ''); W.ed.cancel(true);
  const cizgi = async (d, ad) => (await pubOps(d, ad)).S.length, [sokum, yeniP] = [await cizgi(doc, 'SÖKÜM'), await cizgi(doc, 'YENİ DURUM')];
  assert.ok(sokum > 0 && yeniP > sokum);
  assert.deepEqual(W.errs().filter((m) => !m.includes('MIMARI-ZEMIN')), []); // eksik dış referans haklı olarak bildirilir
  // öbür programa ve geri: nesneler, devreler, güzergâhlar, pencere katmanları, durum ve dış referans aynı
  const ozet = (d) => ({ tur: nesneler(d).map((e) => `${e.type} ${e.layer} ${e.type === 'DIMENSION' ? '' : e.name || ''}`).sort(), birim: d.units, vp: d.layouts.map((l) => [l.name, l.viewports.map((v) => [...(v.frozenLayers || [])].sort())]), durum: listStates(d).map((x) => x.name),
    ref: d.blocks.get('MIMARI-ZEMIN')._xref.path, dev: [...collectCircuits(d).circuits].map(([k, c]) => [k, c.W, c.ids.length]).sort(), fark: scheduleDrift(d, P.list, { unitM: 1 }) });
  const A = ozet(doc); assert.deepEqual(A.dev, [['TP/3', 40, 2], ['TP/4', 900, 3]]); assert.deepEqual(A.vp, [['SÖKÜM', [['E-LINYE', 'E-YENI']]], ['YENİ DURUM', [['E-SOKULECEK']]]]);
  const v = new CadDocument(); v.loadNative(decodeVcad(encodeVcad(doc.toNative({ panels: P })).data).obj, 'x.vcad');
  const dwg = writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork() }); assert.ok(dwg.check.ok);
  for (const [ad, d] of [['vcad', v], ['dxf', ac(utf8(writeDxf2004(doc)))], ['dxf 2018', ac(utf8(writeDxf2004(doc, { version: 'AC1032', patch: false })))], ['dwg', openDocument(env, 'x.dwg', dwg.bytes).doc]]) {
    assert.deepEqual(ozet(d), A, ad); assert.deepEqual([await cizgi(d, 'SÖKÜM'), await cizgi(d, 'YENİ DURUM')], [sokum, yeniP], ad);
  }
  // geri al: pafta ekleme adımı (içinde pencere ayarı yapılmış) bilerek durdurulur, ikinci geri al onu atlar
  const son = iz(), cs = cetvel(), adimlar = doc.undoStack.length - adim0; assert.ok(adimlar >= 16);
  for (let i = 0; i < 60 && doc.undoStack.length > adim0; i++) doc.undo();
  assert.equal(iz(), bas); assert.deepEqual(cetvel(), []);
  while (doc.redoStack.length) doc.redo();
  assert.equal(iz(), son); assert.deepEqual(cetvel(), cs);
});

test('çok paftalı DWG: geçerli olmayan paftaların pencereleri kapalı sayılmaz, gerçekten kapalı pencere kapalı kalır', async () => {
  const doc = new CadDocument(); doc.units = 6;
  doc.addEntities('x', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 5, z: 0 } }]);
  const pencere = (off) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x: 210, y: 148, z: 0 }, width: 400, height: 277, status: 2, viewportId: 0, targetPoint: { x: 0, y: 0, z: 0 }, displayCenter: { x: 5, y: 4 }, twistAngle: 0, viewHeight: 13, off });
  doc.layouts = ['BİR', 'İKİ', 'ÜÇ', 'KAPALI'].map((name, i) => ({ name, tab: i + 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [pencere(i === 3)] }));
  for (const backend of env.hasFork ? ['js', 'wasm'] : ['js']) {
    const d = openDocument(env, 'x.dwg', writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend }).bytes).doc;
    assert.deepEqual(d.layouts.map((l) => [l.name, l.viewports.map((v) => !!v.off)]), [['BİR', [false]], ['İKİ', [false]], ['ÜÇ', [false]], ['KAPALI', [true]]], backend);
  }
});
