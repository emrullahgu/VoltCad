// Komut denetimi (bulgu-komut): düzenleme komutlarının komut satırından denemesi. Her sınama düzeltmeden önce kırmızıydı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { gv, sv } from '../src/cmdvars.js';
import '../src/ext/trimmodes.js';
import '../src/ext/offset2d.js';
import '../src/ext/geomtools.js';
import '../src/ext/editcmds.js';
import '../src/ext/arrays.js';
import '../src/ext/klasikcli.js';
import '../src/ext/hatch2.js';
import '../src/ext/hatch3.js';
import '../src/ext/hatchcli.js';

const B = { layer: '0', colorIndex: 256 }, D = Math.PI / 180, DOWN = { x: 0, y: 0, z: -1 };
const line = (a, b, c, d, o = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...o });
const arc = (x, y, r, a, b, o = {}) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: a * D, endAngle: b * D, ...o });
const circ = (x, y, r, o = {}) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r, ...o });
const poly = (v, closed = false, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: v.map(([x, y, b = 0]) => ({ x, y, bulge: b })), ...o });
const near = (a, b, eps = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≈ ${b}`);

function rig(ents = [], { s = 10, cx = 0, cy = 0, layers = [] } = {}) {
  const doc = new CadDocument(); for (const l of layers) doc.ensureLayer ? doc.ensureLayer(l.name) : 0;
  for (const l of layers) doc.layers.set(l.name, { ...doc.layers.get('0'), ...l });
  const ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s, cx, cy }, W: 800, H: 600,
    viewRect: () => [cx - 400 / s, cy - 300 / s, cx + 400 / s, cy + 300 / s], toScreen: (x, y) => [(x - cx) * s + 400, 300 - (y - cy) * s], toWorld: (x, y) => [(x - 400) / s + cx, (300 - y) / s + cy],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const ed = new Editor({ renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, showText: (a, b) => { msgs.push(b); return true; } });
  sv(ed, 'TRIMMODE', 1); sv(ed, 'TRIMEXTENDMODE', 1); sv(ed, 'EDGEMODE', 0); sv(ed, 'FILLETRAD', 0);
  const R = {
    ed, doc, ids, msgs, go(...q) { for (const x of q) ed.input(String(x)); return R; },
    all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !ty || e.type === ty),
    idle() { assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
  };
  return R;
}
const sweep = (e) => ((e.endAngle - e.startAngle) / D % 360 + 360) % 360;

test('JOIN: değen iki çeyrek yay, seçim sırası ne olursa olsun yarım dairedir (tam daire değil)', () => {
  for (const list of [[arc(0, 0, 5, 0, 90), arc(0, 0, 5, 90, 180)], [arc(0, 0, 5, 90, 180), arc(0, 0, 5, 0, 90)]]) {
    const R = rig(list).go('JOIN', 'ALL', '').idle(), e = R.all()[0];
    assert.equal(R.all().length, 1); assert.equal(e.type, 'ARC');
    near(sweep(e), 180); near(Math.sin(e.startAngle), 0); near(Math.cos(e.startAngle), 1);
  }
  // kaynak seçilip öteki sonradan verilince de; ters normalde (aynalanmış çizim) de
  const S = rig([arc(0, 0, 5, 90, 180), arc(0, 0, 5, 0, 90)]).go('JOIN', '-3.53553,3.53553', '3.53553,3.53553', '');
  assert.equal(S.all()[0].type, 'ARC'); near(sweep(S.all()[0]), 180);
  // aradaki boşluk kaynaktan saat yönünün tersine dolar (belgelenmiş AutoCAD kuralı) — değişmedi
  const G = rig([arc(0, 0, 5, 100, 180), arc(0, 0, 5, 0, 90)]).go('JOIN', 'ALL', ''); near(sweep(G.all()[0]), 350);
  // gerçekten tam tur olan yaylar daire olur
  assert.equal(rig([arc(0, 0, 5, 90, 270), arc(0, 0, 5, 270, 90)]).go('JOIN', 'ALL', '').all()[0].type, 'CIRCLE');
});

test('JOIN: ters normalli iki yarım yay daire olunca yerinde kalır', () => {
  const o = { extrusionDirection: DOWN }; // OCS merkezi (-10, 3) → dünya (10, 3)
  const R = rig([arc(-10, 3, 5, 0, 180, o), arc(-10, 3, 5, 180, 0, o)]), b0 = R.doc.items.get(R.ids[0]).bbox;
  R.go('JOIN', 'ALL', '').idle();
  assert.equal(R.all()[0].type, 'CIRCLE');
  const b = R.doc.items.get(R.doc.order[0]).bbox; near((b[0] + b[2]) / 2, (b0[0] + b0[2]) / 2, 0.02); near((b[0] + b[2]) / 2, 10, 0.02);
});

test('JOIN: değen elips yayları seçim sırasından bağımsız yarım elipstir', () => {
  const el = (a, b) => ({ type: 'ELLIPSE', ...B, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 8, y: 0, z: 0 }, axisRatio: 0.5, startAngle: a * D, endAngle: b * D, extrusionDirection: { x: 0, y: 0, z: 1 } });
  const R = rig([el(90, 180), el(0, 90)]).go('JOIN', 'ALL', '').idle();
  assert.equal(R.all().length, 1); near(sweep(R.all()[0]), 180, 1e-4);
});

test('-HATCH: desen açısı geçerli UCS X ekseninden ölçülür (HPANG varsayılanı girilen değerde kalır)', () => {
  const R = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]);
  R.ed.setUcs({ o: [0, 0], a: 30 * D });
  R.go('-HATCH', 'P', 'ANSI31', '1', '15', '#5,2', '').idle(); // iç nokta UCS'de
  const h = R.all('HATCH')[0];
  near(h.patternAngle / D, 45); near(h.definitionLines[0].angle / D, 90); // ANSI31 çizgisi 45°: 45 + 15 + 30
  assert.equal(gv(R.ed, 'HPANG'), 15);
  const W = rig([poly([[0, 0], [10, 0], [10, 10], [0, 10]], true)]).go('-HATCH', 'P', 'ANSI31', '1', '15', '#5,2', ''); // WCS: eskisi gibi
  near(W.all('HATCH')[0].patternAngle / D, 15);
});

const ell = (o = {}) => ({ type: 'ELLIPSE', ...B, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 1000, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI, extrusionDirection: { x: 0, y: 0, z: 1 }, ...o });
test('DIVIDE / MEASURE: noktalar eğrinin üstündedir, kiriş üstünde değil; aralık gerçek yay uzunluğudur', () => {
  const C = rig([circ(0, 0, 1000)], { s: 0.2 }).go('DIVIDE', '1000,0', '7').idle(), P = C.all('POINT').map((e) => e.position);
  assert.equal(P.length, 7);
  P.forEach((p, i) => { near(p.x, 1000 * Math.cos((2 * Math.PI * i) / 7), 1e-6); near(p.y, 1000 * Math.sin((2 * Math.PI * i) / 7), 1e-6); });
  const M = rig([arc(0, 0, 1000, 0, 170)], { s: 0.2 }).go('MEASURE', '1000,0', '1000').idle().all('POINT').map((e) => e.position);
  assert.equal(M.length, 2); M.forEach((p, i) => near(Math.atan2(p.y, p.x), i + 1, 1e-9)); // 1000 birimlik yay = 1 rad
  // yaylı polyline: 10 düz + yarıçapı 5 yarım daire; 10 + 5·(π/2)'de yayın tepesi
  const L = rig([poly([[0, 0], [10, 0, 1], [10, 10]])]).go('DIVIDE', '5,0', '2').all('POINT')[0].position, a = ((10 + 5 * Math.PI) / 2 - 10) / 5;
  near(L.x, 10 + 5 * Math.sin(a), 1e-9); near(L.y, 5 - 5 * Math.cos(a), 1e-9);
});
test('DIVIDE: tam elips n parçaya n noktayla bölünür (ilk nokta kaybolmaz)', () => {
  const P = rig([ell()], { s: 0.2 }).go('DIVIDE', '1000,0', '4').idle().all('POINT').map((e) => e.position);
  assert.deepEqual(P.map((p) => [Math.round(p.x) + 0, Math.round(p.y) + 0]), [[1000, 0], [0, 500], [-1000, 0], [0, -500]]);
});
test('MEASURE: açık spline ve elips yayında da seçime yakın uçtan başlar', () => {
  const spl = { type: 'SPLINE', ...B, degree: 3, flag: 8, controlPoints: [[0, 0], [4, 0], [8, 0], [12, 0]].map(([x, y]) => ({ x, y, z: 0 })), knots: [0, 0, 0, 0, 1, 1, 1, 1], fitPoints: [] };
  const xs = (pick) => rig([spl]).go('MEASURE', pick, '5').idle().all('POINT').map((e) => +e.position.x.toFixed(6));
  assert.deepEqual(xs('1,0'), [5, 10]); assert.deepEqual(xs('11,0'), [7, 2]);
  const e = rig([ell({ majorAxisEndPoint: { x: 10, y: 0, z: 0 }, axisRatio: 1, endAngle: Math.PI })]).go('MEASURE', '-9.95,1', '10').idle().all('POINT')[0].position;
  near(Math.atan2(e.y, e.x), Math.PI - 1, 1e-6);
});

test('kilitli katman: yalnız okuyan seçimler çalışır (BÖL, teğet daire, ALAN, UZUNLUK ölçümü); değiştirenler dokunmaz', () => {
  const k = { layer: 'K' }, o = { layers: [{ name: 'K', locked: true }] };
  assert.equal(rig([line(0, 0, 20, 0, k)], o).go('DIVIDE', '5,0', '2').idle().all('POINT')[0].position.x, 10);
  const T = rig([line(0, 0, 20, 0, k), line(0, 0, 0, 20, k)], o).go('CIRCLE', 'T', '5,0', '0,5', '3').idle().all('CIRCLE')[0];
  near(T.center.x, 3); near(T.center.y, 3);
  const A = rig([circ(0, 0, 5, k)], o).go('AREA', 'O', '5,0').idle(); near(A.ed.app.lastArea, 25 * Math.PI, 1e-6);
  const L = rig([line(0, 0, 20, 0, k)], o).go('LENGTHEN', '5,0'); assert.match(L.msgs.at(-1), /20/);
  const Q = rig([line(0, 0, 20, 0, { ...k, colorIndex: 3 }), line(0, 5, 20, 5), line(0, 9, 20, 9, k)], o).go('MATCHPROP', '5,0', '5,5', '5,9', ''); // kaynak kilitli olabilir, hedef olamaz
  assert.deepEqual(Q.all().map((e) => e.colorIndex), [3, 3, 256]);
  assert.equal(rig([circ(0, 0, 1), line(0, 0, 20, 0, k)], o).go('ARRAYPATH', '1,0', '', '5,0', 'I', '5', '').all('CIRCLE').length, 5);
  L.go('DE', '5', '19,0', ''); assert.equal(L.all()[0].endPoint.x, 20, 'kilitli çizgi uzamaz');
});

test('HATCHPATH: yol boyunca tarama da desen açısını geçerli UCS X ekseninden ölçer', async () => {
  const make = async (u) => {
    const R = rig([line(0, 0, 20, 0)]); if (u) R.ed.ucs = u;
    R.ed.run('HATCHPATH'); const T = R.ed.tool;
    T.settings = { kind: 'pattern', pattern: 'ANSI31', patternName: 'ANSI31', scale: 1, angle: 15, style: 0, assoc: false, separate: false, originMode: 'current' };
    await T.onPoint([10, 0]);
    return R.all('HATCH')[0];
  };
  near((await make(null)).patternAngle / D, 15);
  near((await make({ o: [0, 0], a: 30 * D })).patternAngle / D, 45); // 30 + 15
});

test('LISP (command "-HATCH" …): döndürülmüş UCS\'de desen açısı bir kez döner, iç nokta UCS\'de okunur', async () => {
  const { world } = await import('./r5-lisp-host.mjs'), w = world(); w.add(poly([[0, 0], [10, 0], [10, 10], [0, 10]], true));
  w.editor.ucs = { o: [0, 0], a: 30 * D };
  await w.ev('(command "-HATCH" "_P" "ANSI31" 1 15 \'(5 2) "")');
  const h = w.ents().filter((e) => e.type === 'HATCH');
  assert.equal(h.length, 1); near(h[0].patternAngle / D, 45); // 30 + 15
});

test('JOIN: normalleri ters iki yay dünyadaki yerine göre karşılaştırılır (OCS merkezi aynı diye başka çemberin yayı yutulmaz)', () => {
  const o = { extrusionDirection: DOWN };
  // OCS merkezi ikisinde de (10, 3); ters normalli yay dünyada (-10, 3) çevresindedir
  assert.deepEqual(rig([arc(10, 3, 5, 0, 90), arc(10, 3, 5, 90, 180, o)]).go('JOIN', 'ALL', '').all().map((e) => e.type), ['ARC', 'ARC']);
  // OCS (-10, 3), 0–90° → dünyada (10, 3), 90–180°: 0–90° yayıyla tek yarım daire
  for (const list of [[arc(10, 3, 5, 0, 90), arc(-10, 3, 5, 0, 90, o)], [arc(-10, 3, 5, 0, 90, o), arc(10, 3, 5, 0, 90)]]) {
    const R = rig(list).go('JOIN', 'ALL', '').idle(), e = R.all()[0], b = R.doc.items.get(R.doc.order[0]).bbox;
    assert.equal(R.all().length, 1); assert.equal(e.type, 'ARC'); near(sweep(e), 180);
    [5, 3, 15, 8].forEach((v, i) => near(b[i], v, 0.02));
  }
  // eğik düzlemdeki yay, aynı OCS merkezli düz yayla birleşmez
  assert.equal(rig([arc(0, 0, 5, 0, 90), arc(0, 0, 5, 90, 180, { extrusionDirection: { x: 1, y: 0, z: 0 } })]).go('JOIN', 'ALL', '').all().length, 2);
});

test('betikte KOPYALA: ikinci kopyadan sonra E, SİL değil Çıkış\'tır; ardındaki komut çalışır', async () => {
  const { world } = await import('./r5-lisp-host.mjs'), w = world(); w.add(circ(0, 0, 1));
  await w.script('COPY ALL  0,0 5,0 10,0 E\nLINE 0,0 1,1 \n');
  assert.deepEqual(w.ents('CIRCLE').map((e) => e.center.x), [0, 5, 10]); assert.equal(w.ents('LINE').length, 1);
  await w.script('COPY L  0,0 5,0\nE ALL \n'); // tek kopyadan sonra E: ayrı komut (SİL)
  assert.equal(w.ents().length, 0);
});
