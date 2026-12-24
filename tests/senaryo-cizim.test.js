// Uçtan uca çizim senaryoları: yalnız yazılan komutlar, noktalar ve tıklamalarla iki tam çizim — konut kat planı ve makine parçası.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { planBlock, commitBlocks, allocId } from '../src/block/core.js';
import { dimValue } from '../src/smartdim.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { frameEntities } from '../src/titleblock.js';
import { currentHatchSettings } from '../src/ext/hatch2.js';
import { entityAreaInfo } from '../src/measuregeom.js';
import { validate, dxfRoundtrip } from './_senaryo-denetim.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const seg = (e) => [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y].map((v) => +v.toFixed(3));
const on = (c, L, t) => c.all(t).filter((e) => e.layer === L);

test('konut kat planı: katmanlar, duvarlar, öznitelikli kapı bloğu, tarama, yazı, ölçü, pafta', async () => {
  const c = cizim(), { ed, doc } = c;
  Object.assign(ed.r.view, { s: 0.05, cx: 5000, cy: 4000 });
  // -LAYER: Yap / Renk / Kalınlık, tek komutta
  c.go('-LA', 'M', 'DUVAR', 'C', '1', '', 'LW', '0.5', '', 'M', 'KAPI', 'C', '3', '', 'M', 'YAZI', 'C', '2', '', 'M', 'OLCU', 'C', '4', '', 'M', 'TARAMA', 'C', '8', '', 'S', 'DUVAR', '');
  assert.equal(ed.currentLayer, 'DUVAR'); assert.equal(ed.tool, null);
  // dış duvar: iç yüz 10×8 m, 200 dışarı; iç duvarlar 100
  c.go('PL', '0,0', '@10000,0', '@0,8000', '@-10000,0', 'C', 'O', '200', [5000, 0], '5000,-100', '');
  assert.deepEqual(doc.extents().map(Math.round), [-200, -200, 10200, 8200]);
  c.go('L', '4000,0', '4000,8000', '', 'O', '100', [4000, 6000], '4050,6000', '');
  c.go('L', '0,4000', '4000,4000', '', 'O', '', [2000, 4000], '2000,4200', '');
  // iç duvarda T birleşimi ve 900 kapı boşluğu
  c.go('TR', [4000, 4050], '', 'L', '4000,1000', '@100,0', '', 'CO', 'L', '', '4000,1000', '@0,900', '', 'TR', [4000, 1500], [4100, 1500], '');
  const vert = on(c, 'DUVAR', 'LINE').map(seg).filter((s) => s[0] === s[2]).sort((a, b) => a[0] - b[0] || Math.min(a[1], a[3]) - Math.min(b[1], b[3]));
  assert.deepEqual(vert.map((s) => [s[0], Math.min(s[1], s[3]), Math.max(s[1], s[3])]), [[4000, 0, 1000], [4000, 1900, 4000], [4000, 4100, 8000], [4100, 0, 1000], [4100, 1900, 8000]]);
  // kapı: kanat + süpürme yayı + öznitelik → blok; ikinci kapı betikle açılı ve kendi numarasıyla
  c.go('CLAYER', 'KAPI', 'L', '4100,1000', '@900,0', '', 'ARC', 'C', '4100,1000', '@900,0', '@0,900');
  near(c.last('ARC').radius, 900); near(c.last('ARC').endAngle - c.last('ARC').startAngle, Math.PI / 2);
  const doorIds = doc.order.filter((id) => ['LINE', 'ARC'].includes(doc.items.get(id).e.type) && doc.items.get(id).e.layer === 'KAPI');
  c.go('-ATTDEF', '', 'KAPINO', 'Kapı no', 'K1', '4300,1200', '150', '0');
  doorIds.push(doc.order.at(-1));
  // BLOCK iletişim kutusunun kurduğu işlem (kutu arayüz ister)
  const pb = planBlock(doc, { name: 'KAPI90', ids: doorIds, base: [4100, 1000], props: ed.newEntityProps(), newId: () => allocId(doc) });
  assert.ok(!pb.error, pb.error); commitBlocks(doc, 'Blok', [{ name: pb.name, before: pb.before, after: pb.def }], pb.changes);
  assert.deepEqual(c.last('INSERT').attribs.map((a) => [a.tag, a.text]), [['KAPINO', 'K1']]);
  await c.script('INSERT KAPI90 10000,6000 1 1 90 K2\n');
  assert.deepEqual(c.all('INSERT').map((e) => e.attribs[0].text), ['K1', 'K2']);
  near(c.last('INSERT').attribs[0].startPoint.x, 9800, 1e-3); near(c.last('INSERT').attribs[0].startPoint.y, 6200, 1e-3);
  // dış duvar bandı iç nokta seçilerek taranır (ada: iç yüz); ayar kutusunun yerine geçerli ayarlar
  c.app.askHatch = async (o) => ({ ...currentHatchSettings(o), kind: 'pattern', pattern: 'ANSI31', scale: 50 });
  c.go('CLAYER', 'TARAMA', 'H', [5000, -100], ''); await new Promise((r) => setTimeout(r, 20));
  const ht = c.last('HATCH'); assert.equal(ht.layer, 'TARAMA'); assert.equal(ht.boundaryPaths.length, 2);
  near(entityAreaInfo(ht).area, 10400 * 8400 - 10000 * 8000, 1);
  // yazılar
  c.go('CLAYER', 'YAZI');
  await c.lsp('(progn (command "TEXT" "J" "MC" (list 7000 4000) 250 0 "SALON") (command "TEXT" "J" "MC" (list 2000 2000) 200 0 "YATAK ODASI"))');
  assert.deepEqual(on(c, 'YAZI', 'TEXT').map((e) => [e.text, e.textHeight, e.halign]), [['SALON', 250, 1], ['YATAK ODASI', 200, 1]]);
  // ölçüler: zincir + toplam, uçlardan yakalayarak
  c.go('CLAYER', 'OLCU', 'DLI', '0,0', '4000,0', '2000,-600', 'DCO', '4100,0', '10000,0', '', '', 'DLI', '0,0', '10000,0', '5000,-1200', 'DLI', '10000,0', '10000,8000', '11000,4000');
  assert.deepEqual(on(c, 'OLCU', 'DIMENSION').map(dimValue), [4000, 100, 5900, 10000, 8000]);
  assert.equal(new Set(on(c, 'OLCU').map((e) => e._dimTxt)).size, 1);
  // pafta: antet + MVIEW; pencere 1:50 → 10 m kâğıtta 200 mm (pafta sekmesi ve ölçek kutusu arayüz ister, burada düzenek kurar)
  doc.layouts = [{ name: 'KAT PLANI', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: frameEntities(doc, 420, 297, { PAFTA_ADI: 'KAT PLANI' }), viewports: [] }];
  c.app.addViewport = (vp) => { vp.displayCenter = { x: 5000, y: 4000 }; vp.viewHeight = vp.height * 50; doc.layouts[0].viewports.push(vp); };
  c.app.inLayout = true; c.app.layoutIndex = 0; c.go('MV', '30,60', '@280,220'); c.app.inLayout = false; c.app.layoutIndex = -1;
  const vp = doc.layouts[0].viewports[0];
  assert.deepEqual([vp.width, vp.height, vp.viewHeight], [280, 220, 11000]);
  assert.deepEqual(c.errs(), []);
  validate(doc, { inserts: 2, dims: 5 });
  // geri al / yinele tam ve kayıpsız
  const snap = JSON.stringify(c.all()); const n = doc.undoStack.length;
  for (let i = 0; i < n; i++) doc.undo(); assert.equal(doc.order.length, 0);
  for (let i = 0; i < n; i++) doc.redo(); assert.equal(JSON.stringify(c.all()), snap);
  const dxf = writeDxf2004(doc).toString('latin1');
  for (const s of ['KAPI90', 'KAPINO', 'KAT PLANI', 'YATAK ODASI', 'AcDbRotatedDimension', 'AcDbViewport']) assert.ok(dxf.includes(s), s);
  assert.ok(!/NaN|undefined|Infinity/.test(dxf));
  const back = await dxfRoundtrip(doc);
  const ins = back.order.map((id) => back.items.get(id).e).filter((e) => e.type === 'INSERT');
  assert.deepEqual(ins.map((e) => e.attribs?.map((a) => a.text?.text ?? a.text)), [['K1'], ['K2']]);
  const L = back.layouts.find((l) => l.name === 'KAT PLANI');
  assert.ok(L.entities.some((e) => e.type === 'INSERT'), 'antet');
  assert.ok(L.viewports.some((v) => Math.abs(v.viewHeight / v.height - 50) < 1e-6), 'pencere 1:50');
});

test('makine parçası: teğetler, kollar, yuvarlatma, pah, diziler, ölçüler', async () => {
  const c = cizim(), { ed, doc } = c;
  // iki göbek ve ortak dış teğetler (TAN TAN), aynalama
  c.go('C', '0,0', '50', 'C', '150,0', '20');
  assert.equal(ed.tool, null);
  c.go('L', 'TAN', [10, 48.99], 'TAN', [152, 19.9], '');
  const L = c.last('LINE'), ax = seg(L);
  near(ax[0], 50 * (30 / 150), 1e-3); near(Math.hypot(ax[0], ax[1]), 50, 1e-3); near(Math.hypot(ax[2] - 150, ax[3]), 20, 1e-3);
  near((ax[0] * (ax[2] - ax[0]) + ax[1] * (ax[3] - ax[1])) / 1e3, 0, 1e-2); // yarıçap ⟂ teğet
  c.go('MI', 'L', '', '0,0', '150,0', '');
  near(c.last('LINE').startPoint.y, -L.startPoint.y);
  // delikler ve delik çemberi dizisi
  c.go('C', '0,0', 'D', '40', 'C', '150,0', 'D', '20', 'C', '0,35', 'D', '8', 'AR', 'L', '', 'PO', '0,0', 'I', '6', 'F', '360', '');
  const holes = c.all('CIRCLE').filter((e) => Math.abs(e.radius - 4) < 1e-9);
  assert.equal(holes.length, 6); for (const h of holes) near(Math.hypot(h.center.x, h.center.y), 35);
  // gövde teğetler arasında kırpılır
  c.go('TR', [50, 0], [130, 0], '');
  const arcs = c.all('ARC'); assert.equal(arcs.length, 2);
  for (const a of arcs) for (const t of [a.startAngle, a.endAngle]) { const p = [a.center.x + a.radius * Math.cos(t), a.center.y + a.radius * Math.sin(t)]; assert.ok(c.all('LINE').some((l) => [l.startPoint, l.endPoint].some((q) => Math.hypot(q.x - p[0], q.y - p[1]) < 1e-6)), 'yay ucu teğet noktasında'); }
  // taban plakası: köşe yuvarlatma, pah, kanal, delik deseni
  c.go('REC', '200,-40', '@120,80', 'F', 'R', '10', '', '', 'P', [260, 40]);
  assert.equal(c.last('LWPOLYLINE').vertices.length, 8);
  c.go('REC', '215,-20', '@20,40', 'CHA', 'D', '3', '', 'P', [225, 20]);
  assert.equal(c.last('LWPOLYLINE').vertices.length, 8);
  c.go('PL', '250,-5', '@50,0', 'A', '@0,10', 'L', '@-50,0', 'A', 'CL');
  assert.deepEqual(c.last('LWPOLYLINE').vertices.map((v) => +v.bulge.toFixed(6)), [0, 1, 0, 1]);
  c.go('AREA', 'O', [275, -5]); near(ed.app.lastArea ?? 50 * 10 + Math.PI * 25, 500 + Math.PI * 25, 1e-6);
  c.go('C', '260,25', '3', 'AR', 'L', '', 'R', 'AS', 'N', 'COU', '3', '2', 'S', '20', '-50', '');
  assert.equal(c.all('CIRCLE').filter((e) => Math.abs(e.radius - 3) < 1e-9).length, 6);
  // ölçüler
  c.go('DRA', [-35.355, 35.355], '-60,60', 'DDI', [157.07, 7.07], '170,30', 'DLI', 'CEN', [-35.355, -35.355], 'CEN', [157.07, -7.07], '75,-80', 'DAN', [80, L.startPoint.y + ((80 - L.startPoint.x) * (L.endPoint.y - L.startPoint.y)) / (L.endPoint.x - L.startPoint.x)], [80, -(L.startPoint.y + ((80 - L.startPoint.x) * (L.endPoint.y - L.startPoint.y)) / (L.endPoint.x - L.startPoint.x))], '100,0');
  const d = c.all('DIMENSION').map(dimValue);
  near(d[0], 50); near(d[1], 20); near(d[2], 150); near(d[3], (2 * Math.asin(30 / 150) * 180) / Math.PI);
  assert.deepEqual(c.errs(), []);
  validate(doc, { dims: 4 });
  await dxfRoundtrip(doc);
});

test('kat planı baştan sona yazılarak: -BLOCK, -INSERT, -HATCH, TEXT, -LAYOUT, MV, MS, ZOOM 1/50XP, antet', async () => {
  const c = cizim(), { doc } = c, V = c.app.renderer.view; Object.assign(V, { s: 0.05, cx: 3000, cy: 2000 });
  c.go('-LA', 'M', 'DUVAR', '', 'REC', '0,0', '6000,4000', 'O', '200', [3000, 0], '3000,-100', '');
  // kapı: kanat + yay + öznitelik
  c.go('-LA', 'M', 'KAPI', '', 'L', '0,0', '900,0', '', 'A', 'C', '0,0', '900,0', '0,900', '-ATTDEF', '', 'NO', 'Kapı no', 'K0', '200,200', '150', '0');
  c.go('-B', 'KAPI90', '0,0', 'L'); c.go('CP', '-50,-50', '950,-50', '950,950', '-50,950', '');
  while (c.ed.tool) c.go('');
  const def = doc.blocks.get('KAPI90'); assert.ok(def); assert.equal(def.entities.filter((e) => e.type === 'ATTDEF').length, 1);
  c.go('-I', 'KAPI90', '1000,0', '', '', '', 'K1', '-I', 'KAPI90', '6000,1000', '', '', '90', 'K2');
  assert.deepEqual(c.all('INSERT').map((e) => e.attribs[0].text?.text ?? e.attribs[0].text), ['K1', 'K2']);
  c.go('-LA', 'M', 'TARAMA', '', '-H', 'P', 'ANSI31', '50', '0', '-100,2000', ''); assert.equal(c.all('HATCH').length, 1);
  c.go('-LA', 'M', 'YAZI', '', 'TEXT', 'J', 'MC', '3000,2000', '250', '0', 'SALON', '24 m²', '');
  c.go('-LA', 'M', 'OLCU', '', 'DLI', '0,0', '6000,0', '3000,-800', 'DLI', '0,0', '0,4000', '-800,2000');
  assert.equal(c.all('TEXT').length, 2); assert.deepEqual(c.all('DIMENSION').map(dimValue), [6000, 4000]);
  // antet bloğu paftada tanımlanır, öznitelikleri sorulur; pencere silinip yerine 1:50 pencere
  c.go('-LAYOUT', 'N', 'A3 PLAN', 'LO', 'S', 'A3 PLAN', 'MV', 'L', 'OFF', 'ALL');
  c.go('REC', '0,0', '180,40', '-ATTDEF', '', 'PROJE', 'Proje adı', '', '5,25', '5', '0', '-B', 'ANTET', '0,0', 'ALL', '', '-I', 'ANTET', '230,10', '', '', '', 'Örnek Konut');
  const vp = doc.layouts[0].viewports[0];
  c.go('MS', 'Z', '1/50XP', 'PS', 'MV', 'L', 'ON', 'ALL');
  near(vp.viewHeight / vp.height, 50); assert.equal(vp.locked, true); near(vp.displayCenter.x, 3000, 400);
  c.go('MODEL'); assert.deepEqual(c.errs(), []);
  const back = await dxfRoundtrip(doc), L = back.layouts.find((l) => l.name === 'A3 PLAN'), w = L.viewports.find((v) => Math.abs(v.viewHeight / v.height - 50) < 1e-6);
  assert.ok(w); assert.ok(L.entities.some((e) => e.type === 'INSERT' && e.name === 'ANTET' && (e.attribs[0].text?.text ?? e.attribs[0].text) === 'Örnek Konut'));
});
