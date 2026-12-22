// Ü1.10 inceleme düzeltmeleri: başlık değişkenlerinin geri okunması, dizi kopyalarının kimliği, polyline genişlikleri,
// ESNET ön seçimi, BİRLEŞTİR grupları, ÇİZGİ geri al, DAİRE çap önizlemesi, köşe teğeti, DİKDÖRTGEN Alan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument, transformEntity } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { gv, sv, DRAWING_HEADER_VARS } from '../src/cmdvars.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { SYSVARS } from '../src/sysvars.js';
import '../src/ext/actrec.js';
import '../src/ext/arrays.js';
import '../src/ext/trimmodes.js';
import { joinEntities, cornerPolyline, breakEntity, trimEntity } from '../src/modify.js';
import { reverseEntity } from '../src/modify2.js';
import { joinGroups, breakAt, fitCurvePoly } from '../src/cmdgeom.js';
import { rotate, scale } from '../src/geometry.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const arc = (x, y, r, a, b) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: (a * Math.PI) / 180, endAngle: (b * Math.PI) / 180 });
/** köşe: [x, y, başlangıç genişliği, bitiş genişliği] */
const poly = (pts, { closed = false, w = 0 } = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: w, vertices: pts.map(([x, y, a, b]) => ({ x, y, bulge: 0, ...(a || b ? { startWidth: a || 0, endWidth: b || 0 } : {}) })) });
const xy = (e) => e.vertices.map((v) => [+v.x.toFixed(6), +v.y.toFixed(6)]);
const ws = (e) => e.vertices.map((v) => [+(v.startWidth || 0).toFixed(6), +(v.endWidth || 0).toFixed(6)]);

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, -y], toWorld: (x, y) => [x, -y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [];
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt: (p) => { app.last = p; }, onTool() {}, showText: () => true };
  const ed = new Editor(app);
  const R = {
    ed, doc, ids, msgs, app,
    go(...s) { for (const x of s) if (typeof x === 'string') ed.input(x); else ed.tool.onPoint(x); return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
    e: (id) => doc.items.get(id)?.e,
    /** Boşta seçim hareketi (dünya koordinatı): a → b sürükleme ya da tıklama */
    pick(a, b = a) { ed.local = (e) => e.p; ed.pointers ||= new Map(); ed.cursor = b; ed.drag = { kind: 'select', start: [a[0], -a[1]], cur: b, shift: false }; ed.onUp({ p: [b[0], -b[1]], pointerId: 1, button: 0 }); return R; },
  };
  return R;
}

// ---------------------------------------------------------------- başlık değişkenleri
const VALS = { FILLETRAD: 7, CHAMFERA: 2, CHAMFERB: 3, CHAMFERC: 4, CHAMFERD: 30, PLINEWID: 1.5, PDMODE: 35, PDSIZE: -3, MIRRTEXT: 1, PELLIPSE: 0, SPLINETYPE: 5, SPLINESEGS: 12 };
// PELLIPSE standart DXF başlığında yoktur ve yazılmaz (DWG de DXF çıktısından üretilir): .vcad'de saklanır
const lib = await LibreDwg.create();
const parse = (name, buf) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf);
const withVals = () => { const d = new CadDocument(); d.addEntities('x', [line(0, 0, 1, 1)]); for (const [k, v] of Object.entries(VALS)) sv({ doc: d, app: {} }, k, v); return d; };

test('komut değişkenleri DXF yaz → parseDrawing → gv() turunda korunur', () => {
  assert.deepEqual([...DRAWING_HEADER_VARS].sort(), Object.keys(VALS).sort());
  const text = writeDxf2004(withVals()), doc = new CadDocument();
  doc.load(parse('a.dxf', new TextEncoder().encode(text)), 'a.dxf');
  for (const [k, v] of Object.entries(VALS)) assert.equal(gv({ doc, app: {} }, k), v, k);
  // aralık dışı değer yok sayılır, varsayılan kullanılır
  const bad = parse('a.dxf', new TextEncoder().encode(text.replace(/(\$PDMODE\s*\n\s*70\s*\n\s*)35/, '$17')));
  assert.equal(bad.header.PDMODE, undefined); assert.equal(bad.header.FILLETRAD, 7);
});
test('komut değişkenleri DWG başlığından okunur', () => {
  const r = writeDwgFromDxf(writeDxf2004(withVals()), { lib, backend: 'js', dwgType: Dwg_File_Type.DWG });
  const doc = new CadDocument(); doc.load(parse('a.dwg', r.data ?? r.bytes ?? r), 'a.dwg');
  for (const [k, v] of Object.entries(VALS)) assert.equal(gv({ doc, app: {} }, k), v, k);
});

// ---------------------------------------------------------------- diziler
test('polar, yol ve ilişkisiz dikdörtgen dizide kopyaların öznitelikleri yeni kimlik alır', () => {
  const ins = () => ({ type: 'INSERT', ...B, name: 'S', handle: 'AA0', uid: 'U0', insertionPoint: { x: 10, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0,
    attribs: [{ type: 'ATTRIB', tag: 'T', handle: 'AAA', uid: 'U1', layer: '0', text: { text: '1', startPoint: { x: 10, y: 0 }, textHeight: 1, rotation: 0 } }] });
  for (const cmd of [['ARRAYPOLAR', '0,0', 'I', '3', ''], ['ARRAYPATH', [50, 50], 'I', '3', ''], ['ARRAYRECT', 'AS', 'N', 'COU', '3', '1', '']]) {
    const r = rig([ins(), line(0, 50, 100, 50)]);
    r.doc.blocks.set('S', { name: 'S', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)] });
    r.sel(r.ids[0]).go(...cmd);
    const I = r.all('INSERT'), A = I.flatMap((e) => e.attribs);
    assert.equal(I.length, 3, cmd[0]);
    for (const list of [A.map((a) => a.handle), I.map((e) => e.handle)]) { assert.ok(list.every(Boolean), cmd[0]); assert.equal(new Set(list).size, 3, cmd[0]); }
    assert.equal(A.filter((a) => a.uid === 'U1').length, 1, cmd[0]); assert.equal(new Set(I.map((e) => e.uid)).size, 3, cmd[0]);
  }
  SYSVARS.set('ARRAYASSOCIATIVITY', 1);
});

// ---------------------------------------------------------------- genişlikler
test('JOIN genişlikleri korur: ortak sabit genişlik, farklı genişlikler, ters eklenen değişen genişlik', () => {
  const same = joinEntities([poly([[0, 0], [10, 0]], { w: 2 }), poly([[10, 0], [10, 10]], { w: 2 }), line(10, 10, 0, 10)]).entity;
  assert.equal(same.constantWidth, 2); assert.ok(same.vertices.every((v) => v.startWidth == null));
  const mix = joinEntities([poly([[0, 0], [10, 0]], { w: 2 }), poly([[20, 0, 4, 1], [10, 0]]), line(20, 0, 30, 0)]).entity;
  assert.deepEqual(xy(mix), [[0, 0], [10, 0], [20, 0], [30, 0]]); assert.equal(mix.constantWidth, 0);
  assert.deepEqual(ws(mix), [[2, 2], [1, 4], [0, 0], [0, 0]]);
});
test('BREAK ve TRIM değişen genişliği orantılı böler', () => {
  const p = () => poly([[0, 0, 0, 4], [10, 0, 4, 4], [20, 0]]);
  const [a, b] = breakEntity(p(), [5, 0], [15, 0]);
  assert.deepEqual(ws(a), [[0, 2], [0, 0]]); assert.equal(b.constantWidth, 4, 'kalan parça sabit genişlikte');
  const h = breakAt(p(), [2.5, 0]); assert.deepEqual(ws(h[0])[0], [0, 1]); assert.deepEqual(ws(h[1]), [[1, 4], [4, 4], [0, 0]]);
  const doc = new CadDocument(), [id] = doc.addEntities('x', [p(), line(5, -5, 5, 5)]);
  assert.deepEqual(ws(trimEntity(doc, id, 2, 0).add[0]), [[2, 4], [4, 4], [0, 0]]);
  assert.equal(breakEntity(poly([[0, 0], [10, 0]], { w: 3 }), [4, 0], [6, 0])[1].constantWidth, 3);
});
test('FILLET / CHAMFER Polyline: yay ve pah komşu genişliği alır', () => {
  const t = poly([[0, 0, 0, 4], [10, 0, 4, 4], [10, 10]]);
  const f = cornerPolyline(t, 'fillet', 2).e;
  assert.equal(f.vertices.length, 4); assert.deepEqual(ws(f), [[0, 3.2], [3.2, 4], [4, 4], [0, 0]]);
  assert.deepEqual(ws(cornerPolyline(t, 'chamfer', 5, 1).e), [[0, 2], [2, 4], [4, 4], [0, 0]]);
  assert.equal(cornerPolyline(poly([[0, 0], [10, 0], [10, 10]], { w: 2 }), 'fillet', 2).e.constantWidth, 2);
  const c = cornerPolyline(poly([[0, 0, 0, 4], [10, 0], [10, 10]], { closed: true }), 'chamfer', 1, 1, 1).e;
  assert.deepEqual(ws(c), [[0, 3.6], [3.6, 0], [0, 0], [0, 0]]);
});
test('REVERSE genişlikleri parçalarıyla taşır; ölçekleme değişen genişliği de ölçekler', () => {
  const o = poly([[0, 0, 0, 4], [10, 0, 2, 2], [20, 0]]), r = reverseEntity(o);
  assert.deepEqual(ws(r), [[2, 2], [4, 0], [0, 0]]);
  assert.deepEqual(ws(reverseEntity(r)), ws(o));
  const c = reverseEntity(poly([[0, 0, 1, 2], [10, 0, 3, 4], [10, 10, 5, 6]], { closed: true }));
  assert.deepEqual(xy(c), [[10, 10], [10, 0], [0, 0]]); assert.deepEqual(ws(c), [[4, 3], [2, 1], [6, 5]]);
  transformEntity(o, scale(2, 2)); assert.deepEqual(ws(o), [[0, 8], [4, 4], [0, 0]]);
});

// ---------------------------------------------------------------- ESNET ön seçimi
test('STRETCH: kesişen pencere yalnız ürettiği seçim değişmediyse geçerlidir', () => {
  const E = [line(0, 0, 10, 0), line(0, 5, 10, 5)], ends = (r) => [r.e(r.ids[0]).startPoint.y, r.e(r.ids[0]).endPoint.y];
  let r = rig(E).pick([12, 6], [8, -1]); assert.equal(r.ed.sel.size, 2);
  r.go('S', '0,0', '0,3'); assert.deepEqual(ends(r), [0, 3], 'pencere seçimi esner');
  r = rig(E).pick([12, 6], [8, -1]).pick([5, 0]); assert.deepEqual([...r.ed.sel], [r.ids[0]]);
  r.go('S', '0,0', '0,3'); assert.deepEqual(ends(r), [3, 3], 'sonradan tıklanan bütün taşınır');
  r = rig(E).pick([12, 6], [8, -1]); r.doc.transformIds('x', r.ids, [1, 0, 0, 1, 1, 0]);
  r.go('S', '0,0', '0,3'); assert.deepEqual(ends(r), [3, 3], 'pencereden sonra değişen nesne');
  r = rig(E).pick([12, 6], [8, -1]); r.ed.cancel(); r.sel(...r.ids);
  r.go('S', '0,0', '0,3'); assert.deepEqual(ends(r), [3, 3], 'Esc pencereyi unutturur');
});

// ---------------------------------------------------------------- BİRLEŞTİR
test('JOIN: birlikte seçilen nesnelerde sonuç seçim sırasına bağlı değil; gruplar tek adımda birleşir', () => {
  const L = [line(0, 0, 5, 0), line(10, 0, 20, 0), line(20, 0, 20, 10)];
  for (const o of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
    const r = rig(L); r.sel(...o.map((i) => r.ids[i])).go('J');
    assert.equal(r.ed.tool, null); assert.equal(r.all('LWPOLYLINE').length, 1, o.join()); assert.equal(r.all('LINE').length, 1); assert.equal(r.all('LINE')[0].endPoint.x, 5);
  }
  const r = rig([...L, line(0, 50, 5, 50), line(8, 50, 9, 50), arc(0, 99, 5, 0, 60), arc(0, 99, 5, 90, 180)]);
  r.sel(...r.ids).go('J');
  assert.deepEqual(r.all().map((e) => e.type).sort(), ['ARC', 'LINE', 'LINE', 'LWPOLYLINE']); assert.match(r.msgs.at(-1), /6 nesne birleştirildi → 3 nesne.*1 nesne/);
  r.doc.undo(); assert.equal(r.all().length, 7, 'tek geri alma adımı');
  // uç uca iki parça + boşluklu üçüncü: hepsi tek çizgi
  const g = joinGroups([line(0, 0, 3, 0), line(8, 0, 9, 0), line(3, 0, 5, 0)]); assert.equal(g.length, 1); assert.deepEqual([...g[0].used].sort(), [0, 1, 2]); assert.equal(g[0].entity.endPoint.x, 9);
  assert.deepEqual(joinGroups([line(0, 0, 1, 0), line(5, 5, 6, 9)]), []);
  // tek kaynak: kaynağa bağlanmayan nesneler birleştirilmez
  const s = rig(L); s.sel(s.ids[0]).go('J', [15, 0], [20, 5], ''); assert.equal(s.all('LINE').length, 3);
});

// ---------------------------------------------------------------- çizim
test('LINE: Geri al son ucu da geri alır; genel U ucu geçersiz kılar', () => {
  const r = rig().go('L', '0,0', '10,0', '20,0', 'U', '', 'L', '', '10,5', '');
  assert.deepEqual(r.all('LINE').map((e) => [e.startPoint.x, e.startPoint.y]), [[0, 0], [10, 0]]);
  const q = rig().go('L', '0,0', '10,0', '', 'U', 'L', ''); assert.match(q.msgs.at(-1), /Devam edilecek çizgi/); q.ed.cancel();
  const s = rig().go('L', '0,0', '10,0', '', 'L', '50,50', '60,50', 'U', 'U', ''); s.ed.cancel();
  s.go('L', '', '10,9', ''); assert.equal(s.all('LINE').at(-1).startPoint.x, 10, 'parça kalmadıysa komuttan önceki uç');
});
test('CIRCLE Çap: önizleme tıklamanın üreteceği dairedir', () => {
  const r = rig().go('C', '0,0', 'D'), arcs = [];
  const ctx = new Proxy({}, { get: (_, k) => (k === 'arc' ? (...a) => arcs.push(a) : k === 'measureText' ? () => ({ width: 1 }) : () => {}), set: () => true });
  r.ed.tool.preview(ctx, r.ed.r, [10, 0]); assert.equal(arcs[0][2], 5 * r.ed.r.view.s); assert.deepEqual(r.ed.tool.base(), [0, 0]);
  r.go([10, 0]); assert.equal(r.all('CIRCLE')[0].radius, 5);
});
test('RECTANG Alan: uzunluk/genişlikten sonra hemen çizilir (döndürülmüş eksenlerde +X/+Y)', () => {
  const r = rig().go('REC', '0,0', 'A', '100', 'L', '10'); assert.equal(r.ed.tool, null);
  assert.deepEqual(xy(r.all()[0]), [[0, 0], [10, 0], [10, 10], [0, 10]]);
  r.go('REC', '0,0', 'R', '90', 'A', '50', 'W', '5'); assert.equal(r.ed.tool, null);
  assert.deepEqual(xy(r.all()[1]).map((p) => p.map((v) => v + 0)), [[0, 0], [0, 10], [-5, 10], [-5, 0]]);
});
test('PEDIT köşe teğeti nesneyle döner, aynalanır ve ters çevrilir', () => {
  const mk = () => { const e = poly([[0, 0], [10, 0], [20, 5]]); e.vertices[0]._tan = Math.PI / 4; return e; };
  const b0 = fitCurvePoly(mk()).vertices.map((v) => v.bulge);
  const e = mk(); transformEntity(e, rotate(Math.PI / 2)); fitCurvePoly(e).vertices.forEach((v, i) => assert.ok(near(v.bulge, b0[i]), `döndür ${i}`));
  const m = mk(); transformEntity(m, [-1, 0, 0, 1, 0, 0]); fitCurvePoly(m).vertices.forEach((v, i) => assert.ok(near(v.bulge, -b0[i]), `aynala ${i}`));
  const R = fitCurvePoly(reverseEntity(mk())).vertices.map((v) => v.bulge).slice(0, -1).reverse();
  R.forEach((b, i) => assert.ok(near(b, -b0[i]), `ters ${i}`));
});
