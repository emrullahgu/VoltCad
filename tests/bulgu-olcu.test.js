// Ölçü ve ölçü stili bulguları: yeniden açılan ölçüde ölçek / geçersiz kılma, ilişkisel yay ölçüsü, ek açıklama boyu, yakalamalar, bildirimler
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { reopen, dims } from './_dimrt.mjs';
import { tess, I } from '../src/geometry.js';
import { dimMeasure } from '../src/lispdim.js';
import { dsState, applyCurrentChanges } from '../src/dimstyle.js';
import { commitStyles } from '../src/ext/dimstyle.js';
import { defsFor, ctxOf } from '../src/props/registry.js';
import { listText } from '../src/props/list.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { retextDim } from '../src/dimblock.js';
import { dimVarsOf } from '../src/dim/nativize.js';
import { brokenCount } from '../src/dimassoc.js';
import { paperHeight, setPaperHeight, curK } from '../src/annoscale.js';

const near = (a, b, eps = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≠ ${b}`);
/** Ekrandaki / PDF'teki yazılar */
const shown = (e, doc) => { const o = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, styles: doc.textStyles, depth: 0 }, o); return o.filter((p) => p.t === 'text').map((p) => p.str).join('|'); };
const idOf = (c, type) => c.doc.order.filter((i) => c.doc.items.get(i).e.type === type).at(-1);
const sel = (c, ...types) => { c.ed.sel.clear(); for (const t of types) c.ed.sel.add(idOf(c, t)); return c; };
const dim = (c) => dims(c.doc).at(-1);
const measured = (e) => defsFor('DIMENSION', e, ctxOf(null)).find((d) => d.key === 'dimmeas').get(e);
/** Çizilen ölçüyü DOV ile değiştirip DXF 2004 olarak yeniden açar */
async function reopened(vars, build = (c) => c.go('DLI', '0,0', '100,0', '0,10'), style = null) {
  const a = cizim();
  if (style) { const s = dsState(a.doc); Object.assign(s.tbl.Standard, style); }
  build(a);
  if (vars.length) { sel(a, 'DIMENSION').go('DOV', ...vars, ''); }
  const c = cizim();
  await reopen(a.doc, c.doc);
  return { a, c };
}

test('1: sınır ölçüsü yeniden açılıp ölçeklenince iki sınır da yenilenir', async () => {
  const { c } = await reopened(['DIMLIM', '1', 'DIMTP', '1', 'DIMTM', '1']);
  assert.equal(shown(dim(c), c.doc), '101|99');
  sel(c, 'DIMENSION').go('SC', '0,0', '2');
  assert.equal(shown(dim(c), c.doc), '201|199');
  const d = await reopen(c.doc);
  assert.equal(shown(dims(d)[0], d), '201|199');
});

test('1b: sınır + ikinci birim, yuvarlama (DIMRND), öndeki sıfır (DIMZIN 4) ve adlandırılmış stil', async () => {
  const S = { DIMTXT: 2.5, DIMASZ: 2.5 };
  for (const [vars, w0, w1, style] of [
    [['DIMLIM', '1', 'DIMTP', '1', 'DIMTM', '2', 'DIMALT', '1', 'DIMALTF', '2', 'DIMALTD', '0'], ['101', '98', '202', '196'], ['201', '198', '402', '396'], S],
    [['DIMRND', '30'], ['90'], ['210'], S], // 100 → 90, 200 → 210 (30'un katı)
    [['DIMRND', '30'], ['90'], ['210'], null],
    [['DIMLFAC', '0.005', 'DIMDEC', '2', 'DIMZIN', '4'], [',50'], ['1,00'], S],
    [['DIMLFAC', '0.002', 'DIMDEC', '2', 'DIMZIN', '12'], [',2'], [',4'], S],
  ]) {
    const { c } = await reopened(vars, undefined, style), n = (e, d) => shown(e, d).match(/[\d.,]+/g);
    assert.deepEqual(n(dim(c), c.doc), w0, vars.join(' '));
    sel(c, 'DIMENSION').go('SC', '0,0', '2');
    assert.deepEqual(n(dim(c), c.doc), w1, vars.join(' '));
    const d = await reopen(c.doc);
    assert.deepEqual(n(dims(d)[0], d), w1, vars.join(' ') + ' yeniden açma');
  }
  const L = [{ type: 'MTEXT', text: 'TİP.100 [\\S202^196;]' }];
  assert.equal(retextDim(L, { text: '', m: 100 }, { text: '', m: 50 }, { dec: 0 }), true);
  assert.equal(L[0].text, 'TİP.50 [\\S202^196;]');
});

test('2: yay döndürülünce kısmi yay uzunluğu korunur', () => {
  const c = cizim();
  c.go('ARC', '_Center', '0,0', '100,0', '0,100');
  c.go('DIMARC', [70.71068, 70.71068], '_Partial', '100,0', '86.60254,50', '100,100');
  near(dimMeasure(dim(c)), (Math.PI / 6) * 100, 1e-3);
  sel(c, 'ARC').go('RO', '0,0', '90');
  near(dimMeasure(dim(c)), (Math.PI / 6) * 100, 1e-3);
  assert.equal(brokenCount(dim(c)._dassoc), 0);
  near(dim(c).firstPoint.y, 100, 1e-3); near(dim(c).arcPoint.x, -50, 1e-3);
});

test('2b: ölçüyle birlikte aynalanan yayda kısmi ölçü kendi noktasında kalır', () => {
  const c = cizim();
  c.go('ARC', '_Center', '0,0', '100,0', '0,100');
  c.go('DIMARC', [70.71068, 70.71068], '_Partial', '100,0', '86.60254,50', '100,100');
  sel(c, 'ARC', 'DIMENSION').go('MI', '0,0', '0,10', 'E'); // Y eksenine göre: 0° → 180°, 30° → 150°
  near(dimMeasure(dim(c)), (Math.PI / 6) * 100, 1e-3);
  assert.equal(brokenCount(dim(c)._dassoc), 0);
  for (const p of [dim(c).firstPoint, dim(c).arcPoint]) assert.ok(p.x < -86.6 && p.y > -1e-3 && p.y < 50.001, JSON.stringify(p));
});

test('2b: yay ölçüyle birlikte dönünce bir kez döner; nokta yayın dışında kalınca son uzunluk korunur', () => {
  const L = (Math.PI / 6) * 100, make = () => {
    const c = cizim();
    c.go('ARC', '_Center', '0,0', '100,0', '0,100');
    return c.go('DIMARC', [70.71068, 70.71068], '_Partial', '86.60254,50', '50,86.60254', '100,100');
  };
  const a = make();
  sel(a, 'ARC', 'DIMENSION').go('RO', '0,0', '90');
  near(dimMeasure(dim(a)), L, 1e-3); near(dim(a).firstPoint.x, -50, 1e-3); near(dim(a).arcPoint.x, -86.60254, 1e-3); assert.equal(brokenCount(dim(a)._dassoc), 0);
  a.go('U'); near(dim(a).firstPoint.x, 86.60254, 1e-3);
  // yay taşınır ve kısalır: 60° noktası artık yayda değil
  const b = make();
  b.doc.modifyIds('x', [idOf(b, 'ARC')], (e) => { e.center.x += 500; e.endAngle = Math.PI / 4; });
  near(dimMeasure(dim(b)), L, 1e-3); assert.equal(brokenCount(dim(b)._dassoc), 1);
  // ucu uzayan yayda nokta yerinde kalır
  const u = make();
  u.doc.modifyIds('x', [idOf(u, 'ARC')], (e) => { e.startAngle = -0.5; });
  near(dimMeasure(dim(u)), L, 1e-3); near(dim(u).firstPoint.x, 86.60254, 1e-3);
});

test('3: yeniden açılan ölçü ölçeklenince ikinci birim de yenilenir', async () => {
  const { c } = await reopened(['DIMALT', '1', 'DIMALTF', '2', 'DIMALTD', '0']);
  assert.equal(shown(dim(c), c.doc), '100 [200]');
  sel(c, 'DIMENSION').go('SC', '0,0', '2');
  assert.equal(shown(dim(c), c.doc), '200 [400]');
  const d = await reopen(c.doc);
  assert.equal(shown(dims(d)[0], d), '200 [400]');
});

test('4: yeniden açılan ölçüde yazı boyu değişince değer değişmez', async () => {
  const { c } = await reopened(['DIMLFAC', '0.1']);
  assert.equal(shown(dim(c), c.doc), '10');
  sel(c, 'DIMENSION').go('DOV', 'DIMTXT', '4', '');
  assert.equal(shown(dim(c), c.doc), '10');
  assert.equal(dim(c)._dimTxt, 4);
  // sınır ve ikinci birim de değerin parçasıdır
  const o = await reopened(['DIMLIM', '1', 'DIMTP', '1', 'DIMTM', '1', 'DIMALT', '1', 'DIMALTF', '2', 'DIMALTD', '0', 'DIMPOST', 'yak. <> mm']);
  const was = shown(dim(o.c), o.c.doc); assert.match(was, /yak.*101.*99.*mm.*202.*198/);
  sel(o.c, 'DIMENSION').go('DOV', 'DIMTXT', '4', '');
  assert.equal(shown(dim(o.c), o.c.doc), was);
});

test('4b: paftadaki ölçü düzenlenince modelin stilinden değerlerini korur', async () => {
  const c = cizim(); await reopen(cizim().doc, c.doc);
  dsState(c.doc).tbl.PLAN = { ...dsState(c.doc).tbl.Standard, name: 'PLAN', DIMLFAC: 50, DIMTXT: 3 };
  c.doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  const pd = c.doc.paperDoc(c.doc.layouts[0]);
  assert.equal(dimVarsOf(pd, { type: 'DIMENSION', styleName: 'PLAN' }).style.DIMLFAC, 50);
});

test('5: hane sayısı değişince ek açıklamalı ölçünün kâğıt boyu korunur', () => {
  const c = cizim();
  Object.assign(dsState(c.doc).tbl.Standard, { DIMTXT: 2.5, DIMASZ: 2.5 });
  c.go('CANNOSCALE', '1:100', 'DLI', '0,0', '2000,0', '0,500');
  sel(c, 'DIMENSION').go('ANNO', '');
  const e = dim(c); assert.ok(e._anno, 'ek açıklamalı');
  c.doc.modifyIds('h', [idOf(c, 'DIMENSION')], (x) => setPaperHeight(x, 2.5, curK(c.doc), c.doc.blocks));
  const check = (h, asz, m) => { const p = dim(c)._anno.paper; near(paperHeight(dim(c)), h, 1e-6, m); near(dim(c)._dimTxt, h * 100, 1e-6, m); near(p.asz, asz, 1e-6, m); };
  check(2.5, 2.5, 'başlangıç');
  sel(c, 'DIMENSION').go('DOV', 'DIMDEC', '2', ''); check(2.5, 2.5, 'hane'); assert.equal(dim(c)._prec, 2);
  // stildeki ve DOV'daki boy kâğıt boyudur
  sel(c, 'DIMENSION').go('DOV', 'DIMTXT', '5', ''); check(5, 2.5, 'DIMTXT');
  sel(c, 'DIMENSION').go('DOV', 'DIMRND', '10', ''); check(5, 2.5, 'DIMTXT korunur');
  sel(c, 'DIMENSION').go('DOV', 'DIMTSZ', '2', 'DIMSCALE', '50', ''); check(5, 2.5, 'DIMSCALE'); near(dim(c)._dv.DIMTSZ, 200);
  // stil tablosunda değişen boy
  const st = structuredClone(c.doc._dimStyles); Object.assign(st.tbl.Standard, { DIMASZ: 3, DIMDEC: 1 });
  commitStyles(c.ed, c.doc, st, { touched: ['Standard'] }); check(5, 3, 'stil');
  c.go('U'); check(5, 2.5, 'geri al');
  // -DIMSTYLE Uygula: yazının kâğıt boyu nesnenindir, oranlar stilden
  const [x] = applyCurrentChanges(c.doc, [idOf(c, 'DIMENSION')], { units: 4 }); near(x.after._dimTxt, 500); near(x.after._dimAsz, 500);
});

test('6: çizgiler artık kesişmiyorsa kesişime bağlı ölçü yerinde kalır, kopuk işaretlenir', () => {
  const c = cizim();
  c.go('L', '0,0', '100,0', '', 'L', '40,-20', '40,40', '');
  c.go('DLI', '0,0', '40,0', '0,10');
  sel(c, 'LINE').go('M', '0,0', '80,0');
  near(dimMeasure(dim(c)), 40); assert.equal(brokenCount(dim(c)._dassoc), 1);
});

test('6b: çemberle kesişimde izlenen kök kalkınca öteki köke sıçranmaz; elips kesişimi de bağlanır', () => {
  const c = cizim();
  c.go('C', '0,0', '50', 'L', '-80,0', '100,0', '');
  c.go('DLI', '0,-80', '-50,0', '0,100');
  const e0 = dim(c); near(dimMeasure(e0), 50);
  const ref = e0._dassoc?.r[1];
  assert.equal(ref?.s, 'qua', 'çeyrek noktası önce gelir');
  c.doc.modifyIds('x', [idOf(c, 'DIMENSION')], (e) => { e._dassoc.r[1] = { u: c.last('CIRCLE').uid, u2: c.last('LINE').uid, s: 'int' }; });
  c.doc.modifyIds('x', [idOf(c, 'LINE')], (e) => { e.startPoint.x = 0; });
  near(dimMeasure(dim(c)), 50); assert.equal(brokenCount(dim(c)._dassoc), 1);
  const d = cizim();
  d.doc.addEntities('e', [{ type: 'ELLIPSE', layer: '0', colorIndex: 256, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 50, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI }]);
  d.go('L', '30,-60', '30,60', '', 'DLI', '0,-90', '30,20', '0,100');
  assert.equal(dim(d)._dassoc?.r[1]?.s, 'int');
});

test('7: ertelenmiş teğet: dairenin içindeki ikinci nokta kabul edilmez', () => {
  const c = cizim();
  c.go('C', '0,0', '10');
  c.go('L', 'TAN', [10, 0], '5,0');
  assert.equal(c.all('LINE').length, 0);
  c.go('20,0', '');
  const l = c.last('LINE'); near(l.startPoint.x, 5, 1e-6); near(Math.abs(l.startPoint.y), Math.sqrt(75), 1e-6);
  // merkezden çembere her doğru diktir: seçilen nokta kalır
  const d = cizim();
  d.go('C', '0,0', '10', 'L', 'PER', [10, 0], '0,0', '');
  near(d.last('LINE').startPoint.x, 10); near(d.last('LINE').endPoint.x, 0);
});

test('8: pencerede gizli yazının noktası paftada yakalanmaz', () => {
  const c = cizim(), P = (x, y) => ({ x, y, z: 0 });
  c.go('CANNOSCALE', '1:50');
  c.doc.addEntities('t', [{ type: 'TEXT', layer: '0', colorIndex: 256, text: 'ABC', textHeight: 125, startPoint: P(0, 0) }]);
  sel(c, 'TEXT').go('ANNO', '');
  assert.deepEqual(c.last('TEXT')._anno.scales, ['1:50']);
  const vp = { viewportCenter: P(200, 150), width: 200, height: 200, displayCenter: { x: 0, y: 0 }, viewHeight: 20000, viewCenter: { x: 0, y: 0 } };
  c.doc.layouts = [{ name: 'P1', tab: 1, min: P(0, 0), max: P(420, 297), entities: [], viewports: [vp], annoAllVis: 0 }];
  c.app.setLayout(0);
  c.ed.snapFilter = (k) => k === 'ins';
  assert.equal(c.ed.findSnap(200, 150, 5), null, 'gizli yazı');
  c.doc.layouts[0].annoAllVis = 1;
  assert.equal(c.ed.findSnap(200, 150, 5)?.k, 'ins', 'görünür yazı');
});

test('9: Özellikler ve LIST ilişkisel düzenlemeden sonra güncel ölçüyü verir', async () => {
  const { c } = await reopened([], (a) => a.go('L', '0,0', '100,0', '', 'DLI', '0,0', '100,0', '0,10'));
  sel(c, 'LINE').go('SC', '0,0', '2');
  const e = dim(c);
  near(dimMeasure(e), 200); near(measured(e), 200); assert.match(listText([e]), /Ölçülen: 200/);
});

test('10: DXF turunda ham ölçü (42) DIMLFAC ile çarpılmaz', async () => {
  const { a, c } = await reopened(['DIMLFAC', '0.1'], undefined, { DIMTXT: 2.5, DIMASZ: 2.5 });
  near(dimMeasure(dim(a)), 100); near(dimMeasure(dim(c)), 100);
  assert.equal(shown(dim(c), c.doc), '10');
  // stil tablosu kurulu, Standard otomatik: değerler VOLTCAD_n kaydındadır
  const o = await reopened(['DIMLFAC', '0.1'], undefined, {});
  near(dimMeasure(dim(o.c)), 100); assert.equal(shown(dim(o.c), o.c.doc), '10');
  for (const d of [a.doc, o.a.doc, c.doc, o.c.doc]) near(+/AcDbDimension\r?\n[\s\S]*?\n *42\r?\n *(\S+)/.exec(writeDxf2004(d))[1], 100);
});

test('12: kırıklı yarıçap ölçüsü LISP / otomasyonda yarıçapı verir', () => {
  const c = cizim();
  c.go('C', '0,0', '20', 'DIMJOGGED', [20, 0], '10,0', '40,0', '30,10');
  assert.equal(dim(c)._kind, 'jog');
  near(dimMeasure(dim(c)), 20);
});

test('8b: pencere ölçeğindeki temsil yakalanır; şekil yakalaması da gizli nesneyi atlar', () => {
  const c = cizim(), P = (x, y) => ({ x, y, z: 0 });
  c.go('CANNOSCALE', '1:50');
  // sağa hizalı MTEXT kutusu 1:100'de iki kat büyür; blok ek açıklamalı: içindeki çizginin ucu pencerede kayar
  c.doc.blocks.set('OK', { name: 'OK', annotative: true, basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(20, 0) }] });
  c.doc.addEntities('b', [{ type: 'INSERT', name: 'OK', layer: '0', colorIndex: 256, insertionPoint: P(0, 0), xScale: 50, yScale: 50, zScale: 50, rotation: 0, _anno: { paper: { s: 1, sy: 1, sz: 1 }, scales: ['1:50', '1:100'], k: 50 } }]);
  const vp = { viewportCenter: P(200, 150), width: 200, height: 200, displayCenter: { x: 0, y: 0 }, viewHeight: 20000, viewCenter: { x: 0, y: 0 } };
  c.doc.layouts = [{ name: 'P1', tab: 1, min: P(0, 0), max: P(420, 297), entities: [], viewports: [vp], annoAllVis: 0 }];
  c.app.setLayout(0);
  c.ed.snapFilter = (k) => k === 'end';
  assert.ok(c.ed.findSnap(220, 150, 2), '1:100 temsilinin ucu: kâğıtta 20 mm');
  near(c.ed.findSnap(210, 150, 2).x, 200, 1e-9, 'modeldeki 1:50 ucu pencerede yok, çizginin yakın ucu');
  c.doc.modifyIds('x', [idOf(c, 'INSERT')], (e) => { e._anno.scales = ['1:50']; });
  c.ed._shq = null;
  assert.equal(c.ed.findSnap(220, 150, 2), null); assert.equal(c.ed.snapShapes(205, 150, 2).length, 0);
});

test('13: akıllı ölçü iletisi yazılan değeri söyler', () => {
  const c = cizim();
  dsState(c.doc).tbl.Standard.DIMLFAC = 0.1;
  c.go('DIM', '0,0', '100,0', '0,10');
  assert.equal(shown(dim(c), c.doc), '10');
  assert.match(c.msgs.map((m) => m[0]).join('\n'), /Ölçü: 10$/m);
});
