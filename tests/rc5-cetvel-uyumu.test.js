// rc5 denemesi (paket): çizim değişip "Çizimden güncelle" yapılmayınca PANO, rapor, CSV ve ONKONTROL "uygun" diyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup, openDialog, openTab, registry, change } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, syncPanel, routePoints } from '../src/electrical.js';
import { newPanel, exampleCircuits, computeProject, panelStatus, panelCsv, panelEntities } from '../src/panel.js';
import * as AC from '../src/autocircuit.js';
import { createRectArray } from '../src/arrays.js';
import { runPrecheck } from '../src/precheck.js';
import { electricalReport } from '../src/elreport.js';
import { DocxDoc } from '../src/docx.js';
import { readPdf, allText } from './_pdfread.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { decodeVcad } from '../src/vcadfile.js';
import { SAMPLES, buildSample } from '../src/samples/index.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { fileURLToPath } from 'node:url';
import { normalizeLibredwg } from '../src/normalize.js';
import '../src/ext/autocircuit.js';
import '../src/ext/rules.js';
import '../src/ext/messages.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';

const ins = (doc, x, no, W, pano = 'TP-1') => {
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  setAttr(doc, e, 'PANO', pano); setAttr(doc, e, 'DEVRE', no); if (W != null) setAttr(doc, e, 'GUC', W);
  return e;
};
const add = (doc, id, x, no, W, pano) => doc.commit('ekle', [{ id, before: null, after: ins(doc, x, no, W, pano) }]);
const edit = (doc, id, fn) => { const before = doc.items.get(id).e, after = structuredClone(before); fn(after); doc.commit('değiştir', [{ id, before, after }]); };
const erase = (doc, ...ids) => doc.commit('sil', ids.map((id) => ({ id, before: doc.items.get(id).e, after: null })));
const route = (key, len) => ({ type: 'LWPOLYLINE', layer: 'E-LINYE', _circuit: key, flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: len, y: 0, bulge: 0 }] });
const boş = (o = {}) => ({ ...newPanel(), name: 'TP-1', ks: 1, supply: 'trafo', Ze: 0.2, Ik3: 4, Icn: 6, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits: [], ...o });
const sync = (doc, list) => { for (const p of list) syncPanel(p, doc, 0.001, { extraPct: +p.routeExtra || 0, vertical: +p.vertical || 0, autoPhase: true, panels: list.map((q) => q.name) }); };
/** Üç devreli, cetveli çizimden aktarılmış ve her denetimi sağlayan proje */
function kur() {
  const doc = new CadDocument(), pn = boş(), list = [pn];
  doc.units = 4;
  for (const no of ['1', '2', '3']) { add(doc, `${no}a`, 0, no, '300'); add(doc, `${no}b`, 1000, no, '300'); doc.commit('g', [{ id: `${no}r`, before: null, after: route(`TP-1/${no}`, 10000) }]); }
  sync(doc, list);
  return { doc, pn, list };
}
/** Çizimi parser.worker.js'teki okuyucuyla açar */
async function dxfOku(txt) {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const u8 = new TextEncoder().encode(txt), ptr = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), Dwg_File_Type.DXF), db = lib.convert(ptr);
  lib.dwg_free(ptr); normalizeLibredwg(db);
  return { header: { INSUNITS: db.header?.INSUNITS }, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [], blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), layouts: [], entities: db.entities };
}
const drift = (doc, list) => AC.auditInstallation(doc, { list }, { unitM: 0.001 }).drift;
const nos = (doc, list) => drift(doc, list).map((d) => `${d.pano}/${d.no}`);
const pano = async ({ doc, list }) => { const H = setup(list, doc); return (await openDialog(H, panelDialog)).querySelector('.result').textContent; };
const calc = ({ doc, list }) => { const r = runPrecheck({ doc, project: { list, source: null }, profile: 'genel' }); return { ...r.checks.find((c) => c.code === 'PRE.CALC'), items: r.items.filter((i) => i.rule === 'PRE.CALC') }; };
const rapor = async ({ doc, list }) => {
  const o = { drift: drift(doc, list) }, W = unzipSync(await electricalReport(list, {}, null, { ...o, Doc: DocxDoc }));
  return [allText(await readPdf(await electricalReport(list, {}, null, o))), strFromU8(W['word/document.xml']).replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"')].map((s) => s.replace(/\s+/g, ' '));
};
const not = ({ doc, list }) => AC.driftNote(AC.driftFor(drift(doc, list), list, list[0]));
const csv = (p) => panelCsv(p.list[0], p.list, null, { drift: not(p) });
const çizim = (p) => panelEntities(new CadDocument(), p.list[0], [0, 0], 100, p.list, null, { drift: not(p) }).entities.map((e) => e.text).filter(Boolean).join('\n');

/** Çizimi değiştiren, cetveli güncellemeyen işler → farklı görülmesi gereken devreler */
const DEĞİŞİM = {
  'GUC silindi': [({ doc }) => edit(doc, '1a', (e) => setAttr(doc, e, 'GUC', '')), ['TP-1/1']],
  'ilişkili diziyle çoğaltıldı': [({ doc }) => createRectArray(doc, ['1a'], { rows: 1, cols: 4, rowSpacing: 1000, colSpacing: 1000, angle: 0 }, { assoc: true }), ['TP-1/1']],
  'sembol eklendi': [({ doc }) => add(doc, 'yeni', 5, '2', '1000'), ['TP-1/2']],
  'yeni devre eklendi': [({ doc }) => add(doc, 'yeni', 5, '4', '300'), ['TP-1/4']],
  'gücü boş yeni devre': [({ doc }) => add(doc, 'yeni', 5, '4', ''), ['TP-1/4']],
  'sembol silindi': [({ doc }) => erase(doc, '3a'), ['TP-1/3']],
  'devrenin bütün sembolleri silindi': [({ doc }) => erase(doc, '3a', '3b'), ['TP-1/3']],
  'bütün semboller silindi': [({ doc }) => erase(doc, '1a', '1b', '2a', '2b', '3a', '3b'), ['TP-1/1', 'TP-1/2', 'TP-1/3']],
  'güç değişti': [({ doc }) => edit(doc, '2b', (e) => setAttr(doc, e, 'GUC', '900')), ['TP-1/2']],
  'güzergâh uzadı': [({ doc }) => edit(doc, '1r', (e) => { e.vertices[1].x = 14000; }), ['TP-1/1']],
};

test('değişmemiş çizim: her yerde "uygun", hiç uyarı yok', async () => {
  const p = kur();
  assert.equal(panelStatus(p.pn, computeProject(p.list).get('TP-1')).status, 'ok');
  assert.deepEqual(drift(p.doc, p.list), []); assert.equal(not(p), '');
  const s = await pano(p); assert.match(s, /Tüm devreler:.*sağlanıyor/); assert.doesNotMatch(s, /uyumlu değil/);
  assert.equal(calc(p).status, 'pass');
  for (const r of await rapor(p)) { assert.match(r, /koşulları sağlanmaktadır/); assert.doesNotMatch(r, /uyumlu değil/); }
  assert.match(csv(p), /Denetim: UYGUN(?! DEĞİL)/); assert.match(çizim(p), /Denetim: UYGUN(?! DEĞİL)/);
});

for (const [ad, [fn, bekle]] of Object.entries(DEĞİŞİM)) test(`${ad}, cetvel güncellenmedi: hiçbir yerde genel "uygun" yok, pano ve devre yazar`, async () => {
  const p = kur(), önce = JSON.stringify(p.list); fn(p);
  const no = bekle[0].split('/')[1];
  // pencere ve ONKONTROL: gerçek kullanıcı yolu
  const s = await pano(p);
  assert.doesNotMatch(s, /Tüm devreler:/); assert.match(s, /Cetvel çizimle uyumlu değil/); assert.match(s, /"Çizimden güncelle" düğmesine/); assert.match(s, new RegExp(`TP-1: ${no} \\(`));
  const c = calc(p); assert.equal(c.status, 'warn'); assert.ok(c.items.some((i) => i.message.includes(`TP-1: ${no} (`) && /Çizimden güncelle/.test(i.fix)));
  assert.deepEqual(nos(p.doc, p.list), bekle);
  for (const r of await rapor(p)) {
    assert.doesNotMatch(r, /sağlanmaktadır/);
    assert.equal(r.split('Cetvel çizimle uyumlu değil').length - 1, 2, 'özet ve sonuç'); assert.match(r, new RegExp(`TP-1: ${no} \\(`));
  }
  for (const x of [csv(p), çizim(p)]) { assert.doesNotMatch(x, /Denetim: UYGUN/); assert.match(x, /Denetim: KONTROL EDİLEMEDİ — cetvel çizimle uyumlu değil \(TP-1: /); }
  assert.equal(JSON.stringify(p.list), önce, 'karşılaştırma cetveli değiştirmez');
});

test('"Çizimden güncelle" düğmesi uyarıyı kaldırır', async () => {
  const p = kur(); DEĞİŞİM['güç değişti'][0](p);
  const H = setup(p.list, p.doc), f = await openDialog(H, panelDialog), box = f.querySelector('.result');
  assert.match(box.textContent, /uyumlu değil/);
  f.querySelectorAll('button').find((b) => b.textContent === 'Çizimden güncelle').fire('click');
  assert.match(box.textContent, /Tüm devreler:/); assert.doesNotMatch(box.textContent, /uyumlu değil/); assert.equal(p.pn.circuits[1].P, 1.2);
});

test('kesin uygunsuzluk uyarının yanında kalır; satırlarda "uygun" kalmaz', async () => {
  const p = kur(); p.pn.circuits[1].In = 6; p.pn.circuits[1].P = 5;
  const s = await pano(p); assert.match(s, /Uygun olmayan devreler:/); assert.match(s, /uyumlu değil/);
  assert.equal(calc(p).status, 'fail');
  for (const r of await rapor(p)) { assert.match(r, /uygunsuzluk tespit edilmiştir/); assert.match(r, /uyumlu değil/); }
  assert.match(csv(p), /UYGUN DEĞİL — devre 2[^\n]*KONTROL EDİLEMEDİ — cetvel çizimle/);
  const q = kur(), satır = (x) => csv(x).split('\r\n').slice(1, 4); assert.match(satır(q).join('\n'), /UYGUN \(MCB\)/); DEĞİŞİM['güç değişti'][0](q); assert.doesNotMatch(satır(q).join('\n'), /uygun(?! değil)/i); assert.match(satır(q)[0], /Kontrol edilemedi/);
});

test('çizimden bağımsız cetvel uyarı vermez', async () => {
  // sembolsüz çizim ve elle yazılmış devreler
  const elle = { doc: new CadDocument(), list: [boş({ circuits: exampleCircuits() })] }; elle.doc.units = 4;
  assert.deepEqual(drift(elle.doc, elle.list), []); assert.doesNotMatch(await pano(elle), /uyumlu değil/); assert.ok(!calc(elle).items.some((i) => /uyumlu/.test(i.message)));
  // çizimden gelen devrelerin yanına elle yazılan devre; tali pano satırı; güzergâhsız devrede elle L
  const p = kur(); p.pn.circuits.push({ ...exampleCircuits()[0], no: '9' });
  p.list.push(boş({ name: 'TP-2', parent: 'TP-1', circuits: [{ ...exampleCircuits()[1], no: '1' }] }));
  add(p.doc, 'x', 0, '5', '300'); sync(p.doc, [p.pn]); p.pn.circuits.find((c) => c.no === '5').L = 17;
  assert.ok(computeProject(p.list).get('TP-1').rows.some((r) => r.virtual));
  assert.deepEqual(drift(p.doc, p.list), []); assert.doesNotMatch(await pano(p), /uyumlu değil/);
  // uzunluk farkı 0,1 m yuvarlamasının içinde; pano adı yalnız çizimde olan sembol
  edit(p.doc, '1r', (e) => { e.vertices[1].x += 30; }); assert.deepEqual(drift(p.doc, p.list), []);
  // atanmamış sembol cetvelle ilgili değildir
  add(p.doc, 'u', 0, '', '300'); assert.deepEqual(drift(p.doc, p.list), []);
});

test('gücü okunamayan devrede elle onaylanan P uyarı vermez; eksik değişince verir', async () => {
  const p = kur(); edit(p.doc, '1a', (e) => setAttr(p.doc, e, 'GUC', '')); sync(p.doc, p.list);
  assert.deepEqual(drift(p.doc, p.list), [], 'eksik cetvele işlendi: satır kendisi "kontrol edilemedi"');
  assert.doesNotMatch(await pano(p), /Tüm devreler:|uyumlu değil/);
  // kullanıcı P değerini pencerede yazar (_gucEksik = -1)
  const H = setup(p.list, p.doc), f = await openDialog(H, panelDialog), P = f.querySelector('.panel-table').querySelector('tbody').querySelectorAll('input').find((i) => i.value === '0.6');
  await change(P, '0.8'); assert.equal(p.pn.circuits[0].P, 0.8); assert.equal(p.pn.circuits[0]._gucEksik, -1);
  const box = f.querySelector('.result').textContent; assert.match(box, /Tüm devreler:/); assert.doesNotMatch(box, /uyumlu değil/);
  sync(p.doc, p.list); assert.deepEqual(drift(p.doc, p.list), []); assert.equal(calc(p).status, 'pass');
  // blok içindeki yük için onay da geçerlidir
  createRectArray(p.doc, ['2a'], { rows: 1, cols: 3, rowSpacing: 1, colSpacing: 1000, angle: 0 }, { assoc: true }); assert.deepEqual(nos(p.doc, p.list), ['TP-1/2']);
  sync(p.doc, p.list); p.pn.circuits[1].P = 1.2; p.pn.circuits[1]._gucEksik = -1; assert.deepEqual(drift(p.doc, p.list), []);
  // onaydan sonra gücü boş bir sembol daha
  add(p.doc, 'z', 3, '1', ''); assert.deepEqual(nos(p.doc, p.list), ['TP-1/1']); assert.match(await pano(p), /uyumlu değil/);
});

test('bütün sembolleri dizide olan, P değeri onaylı devre: içteki güç ya da güzergâh değişince uyarır', async () => {
  const p = kur(), r = p.pn.circuits[0]; createRectArray(p.doc, ['1a', '1b'], { rows: 1, cols: 3, rowSpacing: 1, colSpacing: 2000, angle: 0 }, { assoc: true });
  const onay = () => { sync(p.doc, p.list); r.P = 1.8; r._gucEksik = -1; assert.deepEqual(drift(p.doc, p.list), []); };
  onay(); assert.match(await pano(p), /Tüm devreler:/); assert.equal(calc(p).status, 'pass');
  sync(p.doc, p.list); assert.deepEqual([r.P, r._gucEksik], [1.8, undefined], 'onay sonraki aktarımda sürer');
  // güzergâh uzadı: uyarır, "Çizimden güncelle" boyu yazar ve onayı bozmaz
  edit(p.doc, '1r', (e) => { e.vertices[1].x = 14000; }); assert.deepEqual(drift(p.doc, p.list).map((d) => d.diffs), [[{ field: 'L', drawing: 14, panel: 10 }]]);
  assert.doesNotMatch(await pano(p), /Tüm devreler:/); assert.equal(AC.auditInstallation(p.doc, { list: p.list }, { unitM: 0.001 }).unsynced[0].key, 'TP-1/1');
  sync(p.doc, p.list); assert.deepEqual([r.L, r.P, r._gucEksik], [14, 1.8, undefined]); assert.deepEqual(drift(p.doc, p.list), []);
  // dizi kaynağındaki GUC değişti
  const iç = [...p.doc.blocks.values()].flatMap((b) => b.entities || []).filter((e) => e.type === 'INSERT' && e.name === 'VC_PRIZ_TOPRAKLI'); assert.equal(iç.length, 2);
  for (const v of ['3000', '']) {
    setAttr(p.doc, iç[0], 'GUC', v); assert.deepEqual(nos(p.doc, p.list), ['TP-1/1'], v || 'boş');
    assert.doesNotMatch(await pano(p), /Tüm devreler:/); assert.equal(calc(p).status, 'warn');
    sync(p.doc, p.list); assert.equal(r._gucEksik, 1.8, 'eski onay geçmez'); onay();
  }
});

test('MESAJLAR: bulgu yokken cetvel eskiyse "tüm kurallar sağlanıyor" yazmaz', async () => {
  const p = kur(), { R } = await import('../src/ext/rules.js');
  Object.assign(R, { findings: [], errors: [], empty: false, everRun: true });
  const çiz = async () => { setup(p.list, p.doc); return (await openTab('messages')).textContent; };
  assert.match(await çiz(), /tüm etkin kurallar sağlanıyor/);
  DEĞİŞİM['güç değişti'][0](p); const s = await çiz(); assert.doesNotMatch(s, /tüm etkin kurallar sağlanıyor/); assert.match(s, /Cetvel çizimle uyumlu değil.*TP-1: 2 \(/);
});

test('besleme ağacı: tali ve üst panodaki fark bu panoyu da etkiler, bağımsız pano etkilenmez', async () => {
  const p = kur(); p.list.push(boş({ name: 'TP-2', parent: 'TP-1' }), boş({ name: 'AYRI' }));
  add(p.doc, 'k', 0, '1', '300', 'TP-2'); add(p.doc, 'm', 0, '1', '300', 'AYRI'); sync(p.doc, p.list); assert.deepEqual(drift(p.doc, p.list), []);
  edit(p.doc, 'k', (e) => setAttr(p.doc, e, 'GUC', '2000'));
  const D = drift(p.doc, p.list), at = (i) => AC.driftFor(D, p.list, p.list[i]).length;
  assert.deepEqual([at(0), at(1), at(2)], [1, 1, 0]);
  assert.match(await pano(p), /TP-2: 1 \(P cetvelde 0,3 kW, çizimde 2 kW\)/);
  p.list[0].parent = 'TP-2'; assert.equal(AC.driftFor(D, p.list, p.list[0]).length, 1, 'besleme döngüsü takılmaz');
});

test('uzun liste kısaltılır, her pano yine yazar', () => {
  const D = Array.from({ length: 12 }, (_, i) => Array.from({ length: 9 }, (__, k) => ({ pano: `P${i + 1}`, no: String(k + 1), diffs: [], missing: true }))).flat();
  const L = AC.driftLines(D); assert.equal(L.length, 9); assert.match(L[0], /^P1: 1 \(.*ve 3 devre daha$/); assert.equal(L[8], 've 4 pano daha');
});

test('TESISATDENETIM: gücü okunamayan devrede "cetvel güncel" bölümü yeşil tik göstermez', async () => {
  const bölüm = async (p, ad) => { const H = setup(p.list, p.doc), f = await openDialog(H, () => registry.actions.installaudit(H.editor, H.app)); const b = f.querySelectorAll('.section-title').find((x) => x.textContent.startsWith(ad)); return [b.textContent.slice(ad.length), b.nextSibling?.textContent ?? b.parentNode.childNodes[b.parentNode.childNodes.indexOf(b) + 1].textContent]; };
  const A = 'Cetvele aktarılmamış / cetveli güncel olmayan devreler', B = 'Cetvelde uygunsuz devreler';
  assert.equal((await bölüm(kur(), A))[0], '✓'); assert.equal((await bölüm(kur(), B))[0], '✓');
  for (const ad of ['GUC silindi', 'gücü boş yeni devre']) {
    const p = kur(); DEĞİŞİM[ad][0](p); if (ad !== 'GUC silindi') sync(p.doc, p.list);
    const [im, yazı] = await bölüm(p, A); assert.equal(im, '?', ad); assert.match(yazı, /karşılaştırılamadı: TP-1\//);
    assert.equal((await bölüm(p, B))[0], '?');
  }
  const p = kur(); createRectArray(p.doc, ['1a', '1b'], { rows: 1, cols: 3, rowSpacing: 1, colSpacing: 2000, angle: 0 }, { assoc: true }); assert.equal((await bölüm(p, A))[0], '?', 'blok içinde');
  const q = kur(); DEĞİŞİM['güç değişti'][0](q); assert.equal((await bölüm(q, A))[0], '1'); assert.match((await bölüm(q, B)).join(' '), /^\? .*uyumlu değil/);
});

test('örnek projeler: uyarı yok; DXF olarak yeniden açılan çizim aynı cetvelle uyumlu', async () => {
  const o = decodeVcad(new Uint8Array(fs.readFileSync(new URL('../public/ornekler/ornek-proje.vcad', import.meta.url)))).obj;
  const aç = (n) => { const doc = new CadDocument(); doc.loadNative(n, 'x.vcad'); return { doc, list: (n.panels || { list: [boş()] }).list }; };
  const { unitToMeter } = await import('../src/calc.js');
  for (const n of [o, ...await Promise.all(SAMPLES.map(async (s) => (await buildSample(s.id)).native))]) { const { doc, list } = aç(structuredClone(n)); assert.deepEqual(AC.scheduleDrift(doc, list, { unitM: unitToMeter(doc.units) }), []); }
  const p = aç(structuredClone(o)), { writeDxf2004 } = await import('../src/dxf2004.js');
  const d2 = new CadDocument(); d2.load(await dxfOku(writeDxf2004(p.doc)), 'x.dxf');
  assert.ok(AC.drawingCircuits(d2, p.list).routes.size === 10); assert.deepEqual(AC.scheduleDrift(d2, p.list, { unitM: 0.001 }), []);
  assert.match(await pano(p), /Tüm devreler:/);
});

test('deneme görevleri 3-4: DEVRE ile atanan üç devrenin cetveli hemen uyumludur', async () => {
  const doc = new CadDocument(), pn = boş({ ...newPanel(), name: 'TP-1', feeder: { ...newPanel().feeder, L: 10 } }), list = [pn], H = { project: () => ({ list }), saveProject() {} }; doc.units = 4;
  const D = [['1', [15, 15, 15, 15, 10, 10, 10, 10]], ['2', Array(7).fill(300)], ['3', Array(4).fill(300)]];
  D.forEach(([no, W], y) => W.forEach((_, i) => add(doc, `s${no}${i}`, i * 700 + y * 130, no, '', '')));
  for (const [no, W] of D) { // main.js circuitAssign: öznitelikler + güzergâh + cetvel tek adımda
    const key = `TP-1/${no}`, pts = W.map((_, i) => { const p = doc.items.get(`s${no}${i}`).e.insertionPoint; return [p.x, p.y]; });
    const ch = [...W.map((w, i) => { const id = `s${no}${i}`, before = doc.items.get(id).e, after = structuredClone(before); setAttr(doc, after, 'PANO', 'TP-1'); setAttr(doc, after, 'DEVRE', no); setAttr(doc, after, 'GUC', String(w)); return { id, before, after }; }),
      ...AC.routeEntities(key, routePoints([-3333, 4567], pts, true), { cable: 'NYM 3x2,5', textHeight: 250 }).map((after, i) => ({ id: `g${no}${i}`, before: null, after }))];
    AC.commitWithPanels(H, doc, key, ch, ['TP-1'], (pns) => sync(doc, pns));
    assert.deepEqual(drift(doc, list), [], key);
  }
  assert.deepEqual(pn.circuits.map((c) => c.P), [0.1, 2.1, 1.2]); assert.doesNotMatch(await pano({ doc, list }), /uyumlu değil/);
  doc.undo(); assert.deepEqual(drift(doc, list), []); doc.redo(); assert.deepEqual(drift(doc, list), []);
});

test('rapor, proje paketi ve çizilen cetvel karşılaştırmayı alır', () => {
  const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('main.js'), /electricalReport\([^;]*drift: scheduleDrift\(doc/); assert.match(src('main.js'), /panelEntities\([^;]*drift: driftNote\(/); assert.match(src('ext/projpack.js'), /electricalReport\([^;]*scheduleDrift\(ctx\.doc/);
});

test('İngilizce arayüz ve belge: düğme adı çevrilir, Türkçe kalmaz', async () => {
  const dir = new URL('../src/locales/en/', import.meta.url);
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));
  try {
    setLang('en', { persist: false }); setOutLang('en');
    const D = [{ pano: 'TP-1', no: '1', diffs: [{ field: 'P', drawing: 1.2, panel: 0.6 }] }, { pano: 'TP-1', no: '2', diffs: [], stale: true }];
    assert.match(AC.driftNote(D), /press "Update from drawing"/); assert.doesNotMatch([AC.driftHead(), ...AC.driftLines(D), AC.driftNote(D)].join(' '), /[ğşıİĞŞ]|cetvel/);
  } finally { setLang('tr', { persist: false }); setOutLang(''); }
});
test('yalnız yedek devreli pano: çizim cetvelden farklı olsa da olmasa da hiçbir yerde "uygun" yazmaz', async () => {
  const yedek = () => { const doc = new CadDocument(), pn = boş(), list = [pn]; doc.units = 4; pn.circuits = [{ ...structuredClone(exampleCircuits()[0]), no: '1', desc: 'Yedek', P: '', L: '' }]; return { doc, pn, list }; };
  for (const farklı of [false, true]) {
    const p = yedek();
    if (farklı) add(p.doc, 'yeni', 5, '4', '300');
    assert.deepEqual(nos(p.doc, p.list), farklı ? ['TP-1/4'] : []);
    assert.equal(panelStatus(p.pn, computeProject(p.list).get('TP-1')).status, 'spare');
    const metin = [await pano(p), csv(p), çizim(p), ...await rapor(p)];
    for (const s of metin) assert.doesNotMatch(s, /Tüm devreler:|Denetim: UYGUN|sağlanmaktadır/);
    for (const s of metin.slice(1, 3)) { assert.match(s, /yalnız yedek devre/); assert.equal(/Çizimden güncelle/.test(s), farklı); }
  }
});
