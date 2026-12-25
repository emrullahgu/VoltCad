// Üçüncü inceleme: AutoCAD iş akışları komut satırından — istem sırası, varsayılanlar, seçenekler (elle hesaplanan sonuçlarla).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { keywordConflicts } from '../src/prompt.js';
import { solidInfo, solidWorldMesh } from '../src/kernel3d/api.js';
import { meshBBox } from '../src/kernel3d/mesh.js';
import { solidProfileOf } from '../src/kernel3d/profile.js';
import { selfCrosses } from '../src/kernel3d/rings.js';
import { apply3 } from '../src/kernel3d/solids.js';
import { KW3_SETS, planeAlign3 } from '../src/ext/solid3dcmds.js';
import { axisOf, solidMassProps } from '../src/ext/solid3d.js';
import '../src/ext/solid3dmore.js';
import '../src/ext/section3d.js';

const B = { layer: '0', colorIndex: 256 };
const rect = (x, y, w, h) => ({ type: 'LWPOLYLINE', ...B, flag: 1, constantWidth: 0, elevation: 0, vertices: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
const line = (a, b) => ({ type: 'LINE', ...B, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
const nr = (a, b, m = '', e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
const nv = (a, b, m, e) => { assert.equal(a.length, b.length, m); b.forEach((v, i) => nr(a[i], v, `${m}[${i}]`, e)); };

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3],
    toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, showText() { return true; } });
  const R = {
    ed, doc, ids, msgs,
    go(...seq) { for (const s of seq) if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    solids: () => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'VSOLID'),
    box: (k = -1) => meshBBox(solidWorldMesh(R.solids().at(k))),
    async idle() { for (let i = 0; i < 600 && ed.tool; i++) await new Promise((r) => setTimeout(r, 5)); assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
  };
  return R;
}

test('yeni seçenek kısaltmaları çakışmaz', () => {
  for (const [k, sets] of Object.entries(KW3_SETS)) for (const s of sets) assert.deepEqual(keywordConflicts(s), [], k);
});

test('BOX / WEDGE Uzunluk seçeneği: uzunluk, genişlik, yükseklik (UCS eksenlerinde)', () => {
  const R = rig();
  R.go('BOX', '1,1', 'L', '10', '5', '3'); nv(R.box(), [1, 1, 0, 11, 6, 3], 'BOX');
  R.go('BOX', 'C', '0,0,0', 'L', '4', '0', '2', '6'); nv(R.box(), [-2, -1, -3, 2, 1, 3], 'BOX merkez; sıfır genişlik yeniden sorulur');
  R.ed.ucs = { o: [100, 0], a: Math.PI / 2 };
  R.go('BOX', '0,0', 'L', '10', '2', '1'); nv(R.box(), [98, 0, 0, 100, 10, 1], 'BOX UCS');
  R.ed.ucs = null;
  R.go('WEDGE', '0,0', 'L', '6', '4', '3'); nr(solidInfo(R.solids().at(-1)).volume, 36, 'WEDGE');
});

test('MIRROR3D: ilk istemde verilen nokta 3 noktanın ilkidir (eskiden iki noktada düşey düzlem kuruluyordu)', () => {
  const R = rig(); R.go('BOX', '0,0', '2,2', '2');
  R.sel(...R.doc.order).go('MIRROR3D', '0,0,5', '1,0,5', '0,1,5', 'N');
  assert.equal(R.solids().length, 2); nv(R.box(), [0, 0, 8, 2, 2, 10], 'z = 5 düzleminde ayna');
  assert.ok(!R.msgs.some((m) => m[1]), JSON.stringify(R.msgs));
});

test('3DMOVE: ikinci noktada Enter ilk noktayı yer değiştirme olarak kullanır (UCS yönünde)', () => {
  const R = rig(); R.go('BOX', '0,0', '2,2', '2');
  R.sel(...R.doc.order).go('3DMOVE', '1,2,3', ''); nv(R.box(), [1, 2, 3, 3, 4, 5], 'dünya');
  R.ed.ucs = { o: [50, 50], a: Math.PI / 2 };
  R.sel(...R.doc.order).go('3DMOVE', '1,0,0', ''); nv(R.box(), [1, 3, 3, 3, 5, 5], 'UCS X = dünya Y');
  assert.equal(R.doc.undoStack.length, 3);
});

test('3DALIGN: AutoCAD sırası (kaynak noktaları, sonra hedef), Devam / Çıkış ve Kopya', () => {
  const R = rig(); R.go('BOX', '0,0', '1,2', '3'); const id = R.doc.order[0];
  R.sel(id).go('3DALIGN', '0,0,0', '1,0,0', '0,1,0', '10,0,0', '10,1,0', '10,0,1'); // x→y, y→z, z→x
  nv(R.box(), [10, 0, 0, 13, 1, 2], 'üç nokta'); R.doc.undo();
  R.sel(id).go('3DALIGN', 'C', '0,0,0', '', '5,5,5', '5,6,5', ''); // UCS X → +Y
  assert.equal(R.solids().length, 2); nv(R.box(), [3, 5, 5, 5, 6, 8], 'kopya'); R.doc.undo();
  R.sel(id).go('3DALIGN', '0,0,0', '', '5,6,7', ''); nv(R.box(), [5, 6, 7, 6, 8, 10], 'yalnız taşıma'); R.doc.undo();
  R.sel(id).go('3DALIGN', '0,0,0', '0,0,0'); assert.ok(R.msgs.at(-1)[1], 'çakışık nokta yeniden sorulur');
  R.go('1,0,0', '2,0,0'); assert.ok(R.msgs.at(-1)[1], 'doğrusal nokta yeniden sorulur');
  R.go('0,1,0', '0,0,0', ''); nv(R.box(), [0, 0, 0, 1, 2, 3], 'aynı yerde');
  assert.equal(R.ed.tool, null);
});

test('3DALIGN matrisi UTM koordinatında duyarlıdır ve ölçeklemez', () => {
  const s = [512345.678, 4456789.123, 850], d = [500000.25, 4400000.5, 12], o = (p, x, y, z) => [p[0] + x, p[1] + y, p[2] + z];
  const M = planeAlign3([s, o(s, 5, 0, 0)], [d, o(d, 0, 20, 0), o(d, 0, 0, 7)]);
  nv(apply3(M, ...o(s, 100, 10, 1)).map((v, i) => v - d[i]), [1, 100, 10], 'x→y, y→z, z→x', 1e-6);
});

test('REVOLVE: X / Y etkin UCS ekseni; Nesne (ve Enter) ile çizgi ya da polyline parçası eksen olur', async () => {
  let R = rig([rect(100, 101, 4, 2)]); R.ed.ucs = { o: [100, 100], a: 0 };
  R.sel(...R.ids).go('REVOLVE', 'X', ''); await R.idle();
  nr(solidInfo(R.solids()[0]).volume, Math.PI * (9 - 1) * 4, 'UCS X');
  for (const kw of ['O', 'N', '']) {
    R = rig([rect(2, 0, 4, 2), line([0, 0], [0, 5])]);
    R.sel(R.ids[0]).go('REVOLVE', kw, [0, 3], ''); await R.idle();
    nr(solidInfo(R.solids()[0]).volume, Math.PI * (36 - 4) * 2, 'Nesne ' + kw);
    assert.ok(R.doc.items.has(R.ids[1]), 'eksen çizgisi kalır');
  }
  // sağ el kuralı: yön, tıklanan uca yakın uçtan ötekine
  assert.deepEqual(axisOf(line([0, 0], [0, 5]), [0, 4]), [[0, 5], [0, 0]]);
  const pl = { type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4, y: 0, bulge: 1 }, { x: 4, y: 4, bulge: 0 }] };
  assert.deepEqual(axisOf(pl, [1, 0], 0.1), [[0, 0], [4, 0]]);
  assert.equal(axisOf(pl, [6, 2], 0.1), null, 'yay parçası eksen olmaz');
});

test('POLYSOLID: başlangıçta Enter Nesne seçeneğini açar', () => {
  const R = rig([line([0, 0], [10, 0])]);
  R.go('POLYSOLID', 'H', '3', 'W', '1', '', [5, 0]);
  nr(solidInfo(R.solids()[0]).volume, 30);
});

test('FLATSHOT: görünüş ve yerleştirme noktası ardışık yazılınca (betik) seçilen görünüş kullanılır', async () => {
  const R = rig(); R.go('BOX', '0,0', '2,4', '6');
  R.go('FLATSHOT', 'UST', '100,0'); await R.idle();
  const ys = R.doc.order.map((id) => R.doc.items.get(id)).filter((it) => it.e.layer === 'VC-FLATSHOT').flatMap((it) => [it.bbox[1], it.bbox[3]]);
  nr(Math.max(...ys) - Math.min(...ys), 4, 'üst görünüş yüksekliği (önden 6 olurdu)');
});

test('MASSPROP: sıfıra yuvarlanan eksi değer "-0" yazılmaz', () => {
  const R = rig(); R.go('BOX', '0.1,0.2', '1.4,3.3', '0.7'); R.sel(...R.doc.order).go('3DROTATE', '0,0,0', 'X', '90');
  R.sel(...R.doc.order).go('3DROTATE', '0,0,0', 'X', '-90');
  assert.doesNotMatch(solidMassProps(R.doc, R.doc.order), /-0(?![,.\d])/);
});

test('kendini kesen profil anlaşılır iletiyle reddedilir (REVOLVE eskiden yanlış hacimli katı veriyordu)', async () => {
  const poly = (v, o = [0, 0]) => ({ type: 'LWPOLYLINE', ...B, flag: 1, elevation: 0, vertices: v.map(([x, y]) => ({ x: x + o[0], y: y + o[1], bulge: 0 })) });
  const star = [0, 2, 4, 1, 3].map((i) => [5 + Math.cos((i * Math.PI * 2) / 5), Math.sin((i * Math.PI * 2) / 5)]);
  for (const v of [star, [[1, 0], [3, 2], [3, 0], [1, 2]], [[1, 0], [5, 4], [5, 0], [1, 2]]]) for (const cmd of [['EXTRUDE', '5'], ['REVOLVE', 'Y', '']]) {
    const R = rig([poly(v)]); R.sel(...R.ids).go(...cmd); await R.idle();
    assert.equal(R.solids().length, 0); assert.ok(R.doc.items.has(R.ids[0]), 'profil kalır');
    assert.match(R.msgs.at(-1)[0], /kendini kesiyor/);
  }
  const R = rig([poly(star), { ...poly([[4, 0], [6, 0], [6, 1], [4, 1]]), elevation: 3 }]); R.sel(...R.ids).go('LOFT'); await R.idle();
  assert.match(R.msgs.at(-1)[0], /kendini kesiyor/);
  // ince hilal: kaba kirişler kesişse de geçerli profil reddedilmez
  const moon = poly([[0, 0], [20, 0]]); moon.vertices[0].bulge = 1; moon.vertices[1].bulge = -0.97;
  assert.ok(solidProfileOf(moon));
  // değme kesişme değildir; UTM koordinatında milimetrik yuvarlak profil geçerli kalır
  assert.equal(selfCrosses([[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [1, 2], [1, 1], [0, 1]]), false);
  assert.equal(selfCrosses(Array.from({ length: 512 }, (_, i) => [512345.678 + 0.001 * Math.cos((i * Math.PI) / 256), 4456789.123 + 0.001 * Math.sin((i * Math.PI) / 256)])), false);
});

test('ALIGN: yazılan Z uygulanır (eskiden sessizce atılıyordu); Z\'siz hizalama değişmez', () => {
  const R = rig(); R.go('BOX', '0,0', '2,2', '2'); const id = R.doc.order[0];
  R.sel(id).go('ALIGN', '0,0,0', '5,5,5', ''); nv(R.box(), [5, 5, 5, 7, 7, 7], 'taşıma'); R.doc.undo();
  R.sel(id).go('ALIGN', '0,0,0', '1,1,1', '2,0,0', '1,1,5', '', 'Y'); // x → z, 2 kat
  nv(R.box().map((v) => v), [-3, 1, 1, 1, 5, 5], 'dönme ve ölçek'); R.doc.undo();
  R.sel(id).go('ALIGN', '0,0', '5,5', ''); nv(R.box(), [5, 5, 0, 7, 7, 2], 'Z\'siz'); assert.equal(R.doc.undoStack.length, 2);
});

test('iki köşeli yaylı kapalı polyline (DONUT, polyline daire) katı profilidir', async () => {
  const pl = (b0, b1, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: 1, elevation: 0, vertices: [{ x: 3, y: 0, bulge: b0 }, { x: 7, y: 0, bulge: b1 }], ...o });
  let R = rig([pl(1, 1)]); R.sel(...R.ids).go('EXTRUDE', '5'); await R.idle(); // r = 2
  let i = solidInfo(R.solids()[0]); assert.ok(i.closed); nr(i.volume, 20 * Math.PI, 'silindir');
  R = rig([pl(1, 1)]); R.sel(...R.ids).go('REVOLVE', 'Y', ''); await R.idle();
  i = solidInfo(R.solids()[0]); assert.ok(i.closed); nr(i.volume, 2 * Math.PI * 5 * 4 * Math.PI, 'simit');
  R = rig([pl(1, 0)]); R.sel(...R.ids).go('EXTRUDE', '1'); await R.idle(); nr(solidInfo(R.solids()[0]).volume, 2 * Math.PI, 'yarım daire');
  // kapanış köşesi yinelenmiş, bayraksız
  const open = pl(1, 1, { flag: 0 }); open.vertices.push({ x: 3, y: 0, bulge: 0 });
  R = rig([open]); R.sel(...R.ids).go('EXTRUDE', '5'); await R.idle(); nr(solidInfo(R.solids()[0]).volume, 20 * Math.PI, 'bayraksız');
  // düz iki köşe alan çevirmez
  R = rig([pl(0, 0)]); R.sel(...R.ids).go('EXTRUDE', '5'); await R.idle(); assert.equal(R.solids().length, 0);
});
