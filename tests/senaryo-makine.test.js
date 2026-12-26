// Uçtan uca makine resmi: kamalı mil ve kaynaklı braket; sonra gerçek projelerdeki değişiklikler (yuvarlatma, esnetme, ölçek, stil, ayna,
// parçala / birleştir, birim, DXF / DWG değişimi). Beklenen sayılar elle bulunur; her değişiklikten sonra aynı değeri gösteren yerler karşılaştırılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { validate } from './_senaryo-denetim.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { dsState, normalizeStyle } from '../src/dimstyle.js';
import { commitStyles } from '../src/ext/dimstyle.js';
import { brokenCount } from '../src/dimassoc.js';
import { buildMLeader, normalizeStyle as notStili } from '../src/mleader.js';
import { buildTable } from '../src/ext/table.js';
import { tableInsert } from '../src/table/geom.js';
import { revolveCommand, solidInfo } from '../src/ext/solid3d.js';
import { section2dCommand } from '../src/ext/section3d.js';
import { planeFromLine2D } from '../src/section3d.js';

const env = await createEnv();
const enc = (s) => new TextEncoder().encode(s);
/** Ölçülerin ekranda yazan metinleri (çizim sırasıyla) */
const yazi = (doc) => doc.order.map((id) => doc.items.get(id)).filter((i) => i.e.type === 'DIMENSION').map((i) => i.prims.filter((p) => p.t === 'text').map((p) => p.str).join('|'));
const kopuk = (doc) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'DIMENSION').map((e) => brokenCount(e._dassoc));
const kose = (e) => e.vertices.map((v) => [+v.x.toFixed(6) + 0, +v.y.toFixed(6) + 0]);
async function ac(doc, bicim) {
  if (bicim === 'vcad') { const d = new CadDocument(); d.loadNative(decodeVcad(encodeVcad(doc.toNative({})).data).obj, 'x.vcad'); return d; }
  if (bicim === 'R12') return openDocument(env, 'x.dxf', enc(writeDxf(doc))).doc;
  if (bicim === 'DWG') { const lost = {}, r = await writeDwgFromDxf(writeDxf2004(doc, { ...DWG_DXF_OPTS, lost }), { lib: env.lib, backend: env.hasFork ? 'wasm' : 'js', dwgType: 0, fork: await env.newFork(), lost }); return openDocument(env, 'x.dwg', r.bytes).doc; }
  return openDocument(env, 'x.dxf', enc(writeDxf2004(doc, { version: bicim }))).doc;
}
function kur() {
  const c = cizim(), { doc, ed } = c;
  doc.units = 4; Object.assign(ed.r.view, { s: 3, cx: 60, cy: 40 });
  const stil = (ad, v) => { const w = structuredClone(dsState(doc)); w.tbl[ad] = normalizeStyle({ ...(w.tbl[ad] || w.tbl.Standard), ...v }, ad); w.cur = ad; return commitStyles(ed, doc, w, { touched: [ad] }); };
  stil('MAKINE', { DIMTXT: 3.5, DIMASZ: 3, DIMDEC: 2 });
  return { c, doc, ed, stil };
}
/** 100×40 plaka; üst kenar ve sağ kenar ölçülü */
function plaka() {
  const k = kur();
  k.c.go('PL', '0,0', '100,0', '100,40', '0,40', 'C', 'DLI', '0,40', '100,40', '50,60', 'DLI', '100,0', '100,40', '120,20');
  assert.deepEqual(yazi(k.doc), ['100', '40']);
  return k;
}

test('yuvarlatılan köşeden sonra plakanın öbür ölçüleri kendi köşesinde kalır; kesilen köşe kopuk işaretlenir; geri al / yinele', () => {
  const { c, doc } = plaka();
  c.go('F', 'R', '5', [50, 0], [100, 20]);
  assert.equal(c.last('LWPOLYLINE').vertices.length, 5);
  assert.deepEqual(yazi(doc), ['100', '40']); assert.deepEqual(kopuk(doc), [0, 1]);
  c.go('U'); assert.deepEqual(kopuk(doc), [0, 0]); c.go('REDO'); assert.deepEqual(yazi(doc), ['100', '40']); c.go('U');
  // bağ sürüyor: bütün köşeler yuvarlatılınca da değer değişmez, tek köşe eklenince esnetme izlenir
  c.go('PE', [50, 0], 'E', 'I', '50,-10', 'X', ''); assert.equal(c.last('LWPOLYLINE').vertices.length, 5);
  assert.deepEqual(yazi(doc), ['100', '40']); assert.deepEqual(kopuk(doc), [0, 0]);
  c.go('STRETCH', 'C', '90,-20', '130,50', '', '0,0', '15,0');
  assert.deepEqual(yazi(doc), ['115', '40']);
});

test('ters çevrilen ve kırpılan açık polyline: ölçüler köşesini, kırpılan uçtaki ölçü yeni ucu izler', () => {
  const { c, doc } = kur();
  c.go('PL', '0,0', '100,0', '100,40', '0,40', '-50,40', '', 'DLI', '100,40', '-50,40', '20,60', 'DLI', '100,0', '100,40', '120,20', 'DLI', '0,0', '100,0', '50,-20');
  c.go('REVERSE', [50, 0], ''); assert.deepEqual(yazi(doc), ['150', '40', '100']);
  c.go('STRETCH', 'C', '90,30', '130,50', '', '0,0', '0,10'); assert.deepEqual(yazi(doc), ['150', '50', '100']); c.go('U', 'U');
  c.go('L', '30,-10', '30,10', '', 'TR', [15, 0], ''); // 0…30 gider
  assert.deepEqual(yazi(doc), ['150', '40', '70']); assert.deepEqual(kopuk(doc), [0, 0, 0]);
});

test('delik aralığı merkeze bağlanır: eksen çizgisi uzatılınca değişmez', () => {
  const { c, doc } = kur();
  c.go('C', '20,20', '6', 'C', '100,20', '6', 'L', '10,20', '30,20', '', 'L', '90,20', '110,20', '', 'DLI', 'CEN', [26, 20], 'CEN', [106, 20], '60,-15');
  c.go('LENGTHEN', 'DE', '10', [29, 20], ''); assert.deepEqual(yazi(doc), ['80']);
  c.go('M', [106, 20], '', '0,0', '5,0'); assert.deepEqual(yazi(doc), ['85']);
});

test('döndürülen ve aynalanan görünüş: çeyrekten çeyreğe çap ve yay ucuna verilen ölçü değerini korur, bağı sürer', () => {
  for (const [op, n] of [[['RO', 'ALL', '', '0,0', '90'], 1], [['RO', 'ALL', '', '0,0', '30'], 3], [['MI', 'ALL', '', '50,0', '60,10', 'Y'], 1]]) {
    const { c, doc } = kur();
    c.go('C', '0,0', '20', 'DLI', 'QUA', [-20, 0], 'QUA', [20, 0], '0,40');
    for (let i = 0; i < n; i++) c.go(...op);
    assert.deepEqual(yazi(doc), ['40'], op.join(' '));
    const { x, y } = c.last('CIRCLE').center; c.go('SC', `${x + 20 * Math.SQRT1_2},${y + 20 * Math.SQRT1_2}`, '', `${x},${y}`, '2'); assert.deepEqual(yazi(doc), ['80'], op.join(' '));
  }
  const { c, doc } = kur(); // R20 çeyrek yay + 60'lık çizgi: 60 − 20 = 40
  c.go('A', 'C', '0,0', '20,0', 'A', '90', 'L', '0,0', '60,0', '', 'DLI', 'END', [20, 0], 'END', [60, 0], '40,-20', 'DLI', 'END', [0, 20], 'END', [60, 0], '30,50');
  c.go('MI', 'ALL', '', '100,0', '100,10', 'Y'); assert.deepEqual(yazi(doc), ['40', '60']);
});

test('polyline yayı ve kısa yay: yarıçap ve merkez ölçüsü nesneyi izler', () => {
  const { c, doc } = kur();
  c.go('PL', '0,0', '100,0', 'A', '@0,40', 'L', '0,40', 'C', 'DRA', [120, 20], '140,40', 'DLI', '0,0', 'CEN', [120, 20], '50,-20');
  assert.deepEqual(yazi(doc), ['R20', '100']);
  c.go('SC', [50, 0], '', '0,0', '2'); assert.deepEqual(yazi(doc), ['R40', '200']);
  const k = kur(); // R100, 20°: merkez yayın kutusunun dışında
  k.c.go('A', 'C', '0,0', '100,0', 'A', '20', 'DRA', [100 * Math.cos(0.17), 100 * Math.sin(0.17)], '120,30');
  k.c.go('SC', [100 * Math.cos(0.17), 100 * Math.sin(0.17)], '', '0,0', '2'); assert.deepEqual(yazi(k.doc), ['R200']);
});

test('parçala ve yeniden birleştir: ölçüler yeni polyline’a bağlı kalır', () => {
  const { c, doc } = kur();
  c.go('PL', '0,0', '100,0', '100,40', '0,40', 'C', 'F', 'R', '5', 'P', [50, 0], 'DLI', '0,20', '100,20', '50,60', 'DRA', [98.54, 38.54], '115,60');
  c.go('X', [50, 0], ''); assert.deepEqual(kopuk(doc), [0, 0]);
  c.go('J', [50, 0], [50, 40], [0, 20], [100, 20], [1.46, 1.46], [98.54, 1.46], [98.54, 38.54], [1.46, 38.54], '');
  assert.equal(c.all('LWPOLYLINE').length, 1); assert.equal(c.all('LINE').length, 0); assert.deepEqual(kopuk(doc), [0, 0]);
  c.go('SC', [50, 0], '', '0,0', '2'); assert.deepEqual(yazi(doc), ['200', 'R10']);
});

test('koordinat ölçüsü: Orijin seçeneği yeni UCS’yi ve öbür alanı bozmaz', () => {
  const { c, doc } = kur();
  c.go('DOR', 'O', '300,0', '320,10', '320,-30', 'DOR', '340,10', '340,-30'); assert.deepEqual(yazi(doc), ['20', '40']);
  c.go('UCS', '500,0', '', 'DOR', '20,10', '20,-30'); assert.deepEqual(yazi(doc), ['20', '40', '20']);
});

test('iki çizgi arası açı: konum çizginin tam uzantısındayken de 180°’yi geçmez, aynası aynı değeri gösterir', () => {
  const { c, doc } = kur();
  c.go('L', '0,80', '105,80', '120,65', '', 'DAN', [60, 80], [112.5, 72.5], '90,95'); // 45° pah; konum pahın uzantısında
  const d = yazi(doc)[0]; assert.ok(['45°', '135°'].includes(d), d); // iki komşu dilimin sınırı
  c.go('MI', 'ALL', '', '0,-50', '10,-50', 'N'); assert.deepEqual(yazi(doc), [d, d]);
});

test('kısıtlı plaka: köşe yuvarlatılınca, ters çevrilince ve köşe eklenince şekil bozulmaz', () => {
  const { c, doc } = kur();
  c.go('PL', '0,0', '100,0', '100,40', '0,40', 'C');
  const id = doc.order[0]; for (const [type, s] of [['HOR', 0], ['VER', 1], ['HOR', 2], ['VER', 3]]) doc.addConstraint({ type, a: { id, s } });
  doc.addConstraint({ type: 'LEN', a: { id, s: 2 }, value: 100 });
  c.go('F', 'R', '5', [50, 0], [100, 20]);
  assert.deepEqual(kose(c.last('LWPOLYLINE')), [[0, 0], [95, 0], [100, 5], [100, 40], [0, 40]]);
  assert.deepEqual(doc.constraints.map((k) => [k.type, k.a.s]), [['HOR', 0], ['VER', 2], ['HOR', 3], ['VER', 4], ['LEN', 3]]);
  c.go('U'); assert.deepEqual(doc.constraints.map((k) => k.a.s), [0, 1, 2, 3, 2]); c.go('REDO'); assert.deepEqual(doc.constraints.map((k) => k.a.s), [0, 2, 3, 4, 3]);
  // uzunluğu kısıtlı kenar kısalırsa uzunluk kısıtı kalkar ve söylenir
  c.go('F', 'R', '5', [50, 40], [100, 20]);
  assert.deepEqual(doc.constraints.map((k) => k.type), ['HOR', 'VER', 'HOR', 'VER']); assert.ok(c.msgs.some(([m]) => /^Kaldırılan kısıt sayısı: 1/.test(m)));
  assert.deepEqual(kose(c.last('LWPOLYLINE')), [[0, 0], [95, 0], [100, 5], [100, 35], [95, 40], [0, 40]]);
  c.go('REVERSE', [50, 0], ''); assert.deepEqual(doc.extents().map((v) => Math.round(v) + 0), [0, 0, 100, 40]);
});

test('kısıtlı görünüş döndürülür, aynalanır, ters çevrilir: boylar ve bağlantılar korunur', () => {
  const uc = (e) => [e.startPoint, e.endPoint].map((p) => [Math.round(p.x * 1e4) / 1e4 + 0, Math.round(p.y * 1e4) / 1e4 + 0]);
  const L = () => {
    const k = kur(); k.c.go('L', '0,0', '100,0', '100,40', ''); const [a, b] = k.doc.order;
    k.doc.addConstraint({ type: 'HOR', a: { id: a } }); k.doc.addConstraint({ type: 'COIN', a: { id: a, k: 'p1' }, b: { id: b, k: 'p0' } }); k.doc.addConstraint({ type: 'DY', a: { id: b }, value: 40 });
    return k;
  };
  let k = L(); k.c.go('RO', 'ALL', '', '0,0', '90');
  assert.deepEqual(k.c.all('LINE').map(uc), [[[0, 0], [0, 100]], [[0, 100], [-40, 100]]]); assert.deepEqual(k.doc.constraints.map((c) => c.type), ['VER', 'COIN', 'DX']);
  k.c.go('U'); assert.deepEqual(k.doc.constraints.map((c) => c.type), ['HOR', 'COIN', 'DY']);
  k.c.go('RO', 'ALL', '', '0,0', '30'); assert.deepEqual(k.doc.constraints.map((c) => c.type), ['COIN']); assert.ok(k.c.msgs.some(([m]) => /^Kaldırılan kısıt sayısı: 2/.test(m)));
  assert.deepEqual(k.c.all('LINE').map((e) => Math.round(Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y) * 1e4) / 1e4), [100, 40]);
  k = L(); k.c.go('DLI', '0,0', '100,40', '50,60', 'REVERSE', [50, 0], '');
  assert.deepEqual(k.c.all('LINE').map(uc), [[[100, 0], [0, 0]], [[100, 0], [100, 40]]]); assert.deepEqual(yazi(k.doc), ['100']);
  k = kur(); k.c.go('A', 'C', '0,0', '20,0', 'A', '90', 'L', '20,0', '60,0', ''); // yay başı – çizgi başı çakışık
  k.doc.addConstraint({ type: 'COIN', a: { id: k.doc.order[0], k: 'p0' }, b: { id: k.doc.order[1], k: 'p0' } });
  k.c.go('MI', 'ALL', '', '0,-50', '10,-50', 'Y'); assert.deepEqual(uc(k.c.last('LINE')), [[20, -100], [60, -100]]);
});

test('paftadaki 2:1 ayrıntı ölçüsü: modelde yuvarlatma, geri alma, ters çevirme ve esnetmeden sonra doğru değer; ileti ölçüyle aynı', async () => {
  const { c, doc, ed } = kur();
  c.go('PL', '0,0', '100,0', '100,40', '0,40', 'C', '-LAYOUT', 'N', 'A3', 'LO', 'S', 'A3', 'MS', 'Z', '2XP', 'PS');
  const v = doc.layouts[0].viewports[0], k = (x, y) => [v.viewportCenter.x + (x - v.displayCenter.x) * 2, v.viewportCenter.y + (y - v.displayCenter.y) * 2].map((q) => q.toFixed(8)).join();
  c.go('DLI', k(0, 40), k(100, 40), k(50, 55)); assert.equal(c.msg, 'Ölçü yazısı = 100');
  c.go('DLI', k(100, 0), k(100, 40), k(120, 20)); assert.equal(c.msg, 'Ölçü yazısı = 40');
  const pd = ed.doc; c.go('MODEL');
  c.go('F', 'R', '5', [50, 0], [100, 20]); assert.deepEqual(yazi(pd), ['100', '40']); assert.deepEqual(kopuk(pd), [0, 1]);
  c.go('U'); assert.deepEqual(yazi(pd), ['100', '40']); assert.deepEqual(kopuk(pd), [0, 0]);
  c.go('REVERSE', [50, 0], ''); assert.deepEqual(yazi(pd), ['100', '40']);
  c.go('STRETCH', 'C', '90,-10', '130,50', '', '0,0', '15,0'); assert.deepEqual(yazi(pd), ['115', '40']);
  for (const b of ['vcad', 'AC1032']) { const d = await ac(doc, b); assert.deepEqual(yazi(d.paperDoc(d.layouts.find((l) => l.name === 'A3'))), ['115', '40'], b); }
});

test('mil: zincir, taban, koordinat, tolerans, ikinci birim; stil, inç, esnetme ve bütün dosya biçimleri', async () => {
  const { c, doc, stil } = kur(), son = () => yazi(doc).at(-1);
  // Ø40×60, Ø50×80, Ø35×40; kama yuvası 14×50
  c.go('PL', '0,-20', '0,20', '60,20', '60,25', '140,25', '140,17.5', '180,17.5', '180,-17.5', '140,-17.5', '140,-25', '60,-25', '60,-20', 'C', 'PL', '82,-7', '@36,0', 'A', '@0,14', 'L', '@-36,0', 'A', 'CL');
  c.go('DLI', '0,-20', '60,-20', '30,-45', 'DCO', '140,-25', '180,-17.5', '', '', 'DLI', '0,20', '60,20', '30,40', 'DBA', '140,25', '180,17.5', '', '', 'DOR', '180,0', '180,-60', 'DLI', '75,0', '125,0', '100,70');
  assert.deepEqual(yazi(doc), ['60', '80', '40', '60', '140', '180', '180', '50']);
  c.go('DLI', '180,-17.5', '180,17.5', 'T', '%%c<> k6', '200,0', 'DOV', 'DIMTOL', '1', 'DIMTP', '0.018', 'DIMTM', '-0.002', 'DIMTDEC', '3', '', [200, -4], '');
  assert.equal(son(), 'Ø35|+0,018|+0,002| k6');
  assert.equal(stil('MAKINE', { DIMALT: 1, DIMALTD: 2 }), 9); // 60 / 25,4 = 2,362 · 35 / 25,4 = 1,378 · 0,018 / 25,4 = 0,0007
  assert.equal(yazi(doc)[0], '60 [2,36]'); assert.equal(son(), 'Ø35|+0,018|+0,002| [1,38|+0,001|0,000|] k6');
  stil('INC', { DIMLFAC: 1 / 25.4, DIMDEC: 3, DIMALT: 1, DIMALTF: 25.4, DIMALTD: 1, DIMPOST: '<>"', DIMAPOST: '[] mm' });
  c.go('DLI', '0,20', '180,17.5', '90,90'); assert.equal(son(), '7,087" [180,0 mm]');
  c.go('STRETCH', 'C', '150,-65', '215,100', '', '0,0', '10,0');
  assert.deepEqual(yazi(doc), ['60 [2,36]', '80 [3,15]', '50 [1,97]', '60 [2,36]', '140 [5,51]', '190 [7,48]', '190 [7,48]', '50 [1,97]', 'Ø35|+0,018|+0,002| [1,38|+0,001|0,000|] k6', '7,48" [190,0 mm]']);
  validate(doc, { dims: 10 }); assert.deepEqual(c.errs(), []);
  for (const b of ['vcad', 'AC1032', 'AC1018', 'AC1015', 'DWG']) { const d = await ac(doc, b); assert.deepEqual(yazi(d), yazi(doc), b); assert.equal(d.units, 4, b); }
  const r12 = await ac(doc, 'R12'), T = r12.order.map((id) => r12.items.get(id).e).filter((e) => e.type === 'TEXT').map((e) => e.text).join(' ');
  for (const s of ['60', '[7,48]', '+0,018', '7,48"']) assert.ok(T.includes(s), `R12: ${s} — ${T}`);
});

test('braket: 2:1 ayrıntı kopyası kendi stiliyle asıl ölçüyü gösterir; delik dizileri, poz balonları, parça listesi, aynalama ve dosya biçimleri', async () => {
  const { c, doc, ed, stil } = kur();
  c.go('PL', '0,0', '120,0', '120,65', '105,80', '0,80', 'C', 'C', '20,20', 'D', '12', 'AR', 'L', '', 'R', 'AS', 'N', 'COU', '2', '2', 'S', '80', '40', '', 'C', '60,55', 'D', '5', 'AR', 'L', '', 'PO', '60,40', 'I', '6', 'F', '360', '');
  const delik = (r) => c.all('CIRCLE').filter((e) => Math.abs(e.radius - r) < 1e-9);
  assert.deepEqual(delik(6).map((e) => [e.center.x, e.center.y]), [[20, 20], [100, 20], [20, 60], [100, 60]]);
  assert.equal(delik(2.5).length, 6); for (const e of delik(2.5)) assert.ok(Math.abs(Math.hypot(e.center.x - 60, e.center.y - 40) - 15) < 1e-9);
  c.go('DLI', 'CEN', [26, 20], 'CEN', [106, 20], '60,-15', 'DAL', '120,65', '105,80', '125,85', 'DDI', [26, 20], 'T', '4x <>', '45,35');
  assert.deepEqual(yazi(doc), ['80', '21,21', '4x Ø12']); // √(15² + 15²) = 21,213
  c.go('CP', 'ALL', '', '0,0', '300,0', '', 'SC', 'C', '460,120', '280,-40', '', '300,0', '2'); assert.deepEqual(yazi(doc).slice(3), ['160', '42,43', '4x Ø24']);
  stil('DETAY 2:1'.replace(':', '-'), { ...doc._dimStyles.tbl.MAKINE, DIMLFAC: 0.5 });
  ed.sel.clear(); doc.order.filter((id) => doc.items.get(id).e.type === 'DIMENSION').slice(3).forEach((id) => ed.sel.add(id));
  c.go('-DIMSTYLE', 'A'); ed.sel.clear(); assert.deepEqual(yazi(doc), ['80', '21,21', '4x Ø12', '80', '21,21', '4x Ø12']);
  // poz balonu, kaynak notu, parça listesi
  const props = ed.newEntityProps(), h0 = 3.5, N = (o) => buildMLeader({ props, h0, blocks: doc.blocks, ...o });
  doc.blocks.set('POZ', { name: 'POZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'CIRCLE', layer: '0', colorIndex: 0, center: { x: 0, y: 0, z: 0 }, radius: 1 }, { type: 'ATTDEF', layer: '0', colorIndex: 0, tag: 'NO', prompt: 'Poz', flags: 0, text: { text: '1', startPoint: { x: -0.3, y: -0.4, z: 0 }, textHeight: 0.8, styleName: 'Standard' } }] });
  doc.addEntities('not', [N({ leaders: [[[30, 80]]], landing: [50, 95], text: 'a5 KAYNAK', style: { h: 3.5 }, styleName: 'Standard' }), N({ leaders: [[[120, 30]]], landing: [140, 50], text: '', attrs: { NO: '7' }, style: notStili({ kind: 'block', block: 'POZ' }, 'POZ'), styleName: 'POZ' })]);
  doc.addEntities('liste', [tableInsert(doc, buildTable(doc, { style: 'Standard', h: 3.5, colW: 20, grid: [['Poz', 'Ad', 'Adet'], ['7', 'Nervür t=8', '2'], ['8', 'Cıvata M12×40', '=2*2']] }), [150, 160], props)]);
  const metin = (d) => d.order.map((id) => d.items.get(id)).flatMap((i) => i.prims.filter((p) => p.t === 'text').map((p) => `${p.str} @${p.x.toFixed(1)},${p.y.toFixed(1)} h${p.h.toFixed(2)}`)).sort();
  for (const s of ['a5 KAYNAK', '7', 'Cıvata M12×40', '4']) assert.ok(metin(doc).some((x) => x.startsWith(s + ' @')), s);
  c.go('MI', 'ALL', '', '0,-200', '10,-200', 'N'); assert.equal(metin(doc).filter((x) => x.startsWith('Nervür t=8 ')).length, 2);
  assert.deepEqual(yazi(doc).slice(0, 6), yazi(doc).slice(6)); validate(doc); assert.deepEqual(c.errs(), []);
  for (const b of ['vcad', 'AC1032', 'AC1015', 'DWG', 'R12']) assert.deepEqual(metin(await ac(doc, b)), metin(doc), b);
});

test('mil katısı: hacim ve eksen kesitinin alanı elle bulunan değerdir', async () => {
  const { c, doc } = kur();
  c.go('PL', '0,0', '0,20', '60,20', '60,25', '140,25', '140,17.5', '180,17.5', '180,0', 'C');
  const r = await revolveCommand(doc, [doc.order[0]], [0, 0], [180, 0], 360, { segments: 96 }); assert.ok(r.ok, r.msg);
  const V = Math.PI * (20 ** 2 * 60 + 25 ** 2 * 80 + 17.5 ** 2 * 40); assert.ok(Math.abs(solidInfo(doc.items.get(r.ids[0]).e).volume / V - 1) < 1e-9);
  const k = await section2dCommand(doc, planeFromLine2D([-10, 0], [190, 0]), { insert: [0, -80] }); assert.ok(k.ok, k.msg);
  assert.ok(Math.abs(k.res.area - (40 * 60 + 50 * 80 + 35 * 40)) < 1e-6);
  c.go('DLI', '0,-80', '180,-80', '90,-90'); assert.equal(c.msg, 'Ölçü yazısı = 180');
});
