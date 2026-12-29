// Bulgu 8 — etkileşimli çizim komutlarında yazılan / yakalanan kot (Z) kaybolmaz; ELEVATION yalnız kotu yazılmayan noktaya uygulanır
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getElevation, applyCurrent3D } from '../src/model3d.js';
import { CadDocument } from '../src/document.js';
import { fitSpline } from '../src/cmdgeom.js';
import { SYSVARS } from '../src/sysvars.js';
import { installNewEntityDefaults } from '../src/ext/solid3dcmds.js';
import * as A from '../src/ext/pvterrain.js';
import { setHost, getHost } from '../src/ext-api.js';

const son = (...seq) => { const W = cizim(); W.go(...seq); return W.last(); };
const z3 = (...p) => p.map((q) => q.z);

test('POINT: yazılan kot saklanır; geri al / yinele tek adımdır', () => {
  const W = cizim(), n = W.doc.undoStack.length;
  W.go('POINT', '0,0,100', 'POINT', '50,0,100', 'POINT', '0,40,102');
  assert.deepEqual(W.all('POINT').map((e) => Object.values(e.position)), [[0, 0, 100], [50, 0, 100], [0, 40, 102]]);
  assert.equal(W.doc.undoStack.length, n + 3);
  W.doc.undo(); assert.equal(W.all('POINT').length, 2);
  W.doc.redo(); assert.equal(W.last('POINT').position.z, 102);
  assert.equal(son('POINT', '1,2').position.z, 0);
});

test('LINE: uçların kotu, göreli Z ve Kapat', () => {
  const W = cizim(); W.go('LINE', '0,0,100', '10,0,102', '@0,5,1', 'C');
  assert.deepEqual(W.all('LINE').map((e) => z3(e.startPoint, e.endPoint)), [[100, 102], [102, 103], [103, 100]]);
  W.go('LINE', '', '20,20', ''); // son uçtan sürer
  assert.equal(W.last('LINE').startPoint.z, 100);
});

test('daire, yay, elips, çokgen, dikdörtgen, polyline, halka, bulut: ilk noktanın kotu', () => {
  const D = {
    'CIRCLE yarıçap': ['CIRCLE', '0,0,100', '5'], 'CIRCLE 2N': ['CIRCLE', '2P', '0,0,100', '5,0,100'], 'CIRCLE 3N': ['CIRCLE', '3P', '0,0,100', '5,0,100', '0,5,100'],
    ARC: ['ARC', '0,0,100', '5,5,100', '10,0,100'], 'ARC merkez': ['ARC', 'C', '0,0,100', '5,0,100', '0,5,100'],
    ELLIPSE: ['ELLIPSE', '0,0,100', '10,0,100', '3'], 'ELLIPSE merkez': ['ELLIPSE', 'C', '0,0,100', '10,0,100', '3'],
    POLYGON: ['POLYGON', '5', '0,0,100', 'I', '5'], 'POLYGON kenar': ['POLYGON', '5', 'E', '0,0,100', '5,0,100'], RECTANG: ['RECTANG', '0,0,100', '10,5'],
    PLINE: ['PLINE', '0,0,100', '10,0,102', ''], DONUT: ['DONUT', '1', '2', '0,0,100', ''], REVCLOUD: ['REVCLOUD', 'R', '0,0,100', '100,50'],
    SOLID: ['SOLID', '0,0,100', '10,0,100', '0,5,100', '10,5,100', ''], TEXT: ['TEXT', '0,0,100', '2.5', '0', 'abc', ''], INSERT: null,
  };
  for (const [ad, seq] of Object.entries(D)) if (seq) assert.equal(getElevation(son(...seq)), 100, ad);
  assert.ok(!('elevation' in son('PLINE', '0,0', '10,0', ''))); // kotsuz nokta: eski kayıtla aynı
  for (const s of [['XLINE', '0,0,100', '10,0,100', ''], ['RAY', '0,0,100', '10,0,100', '']]) assert.equal(son(...s).firstPoint.z, 100, s[0]);
});

test('TEXT: ikinci satır ve hizalama noktası da kotludur', () => {
  const W = cizim(); W.go('TEXT', 'MC', '0,0,100', '2.5', '0', 'a', 'b', '');
  assert.deepEqual(W.all('TEXT').map((e) => z3(e.startPoint, e.endPoint)), [[100, 100], [100, 100]]);
});

test('SPLINE: uydurma noktalarının kotu ve eğri z(u) — doğrusal kotta el hesabı', () => {
  // x = 0, 10, 30; z = 100 + x/5: doğal spline doğrusal veriyi aynen üretir → her kontrol noktasında z = 100 + x/5
  const g = fitSpline([[0, 0, 100], [10, 0, 102], [30, 0, 106]]);
  for (const c of g.controlPoints) assert.ok(Math.abs(c.z - (100 + c.x / 5)) < 1e-9);
  const e = son('SPLINE', '0,0,100', '10,0,102', '20,5,104', '');
  assert.deepEqual(z3(...e.fitPoints), [100, 102, 104]);
  assert.ok(Math.abs(e.controlPoints[0].z - 100) < 1e-9 && Math.abs(e.controlPoints.at(-1).z - 104) < 1e-9);
  const k = fitSpline([[0, 0, 5], [10, 0, 5], [10, 10, 5]], { closed: true });
  assert.ok(k.controlPoints.every((c) => Math.abs(c.z - 5) < 1e-9));
  assert.ok(fitSpline([[0, 0], [10, 0], [10, 10]]).controlPoints.every((c) => c.z === 0));
});

test('yakalanan kot: nesnenin Z değeri, eğimli çizgide ara değer; MOVE kotu yakalamaz', () => {
  const kur = () => { const W = cizim(); W.doc.addEntities('x', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 5 }, endPoint: { x: 100, y: 0, z: 9 } }]); return W; };
  let W = kur(); W.go('POINT', 'end', [0.5, 0.5]); assert.deepEqual(W.last('POINT').position, { x: 0, y: 0, z: 5 });
  W = kur(); W.go('POINT', 'mid', [50, 0.5]); assert.deepEqual(W.last('POINT').position, { x: 50, y: 0, z: 7 });
  W = kur(); W.go('LINE', 'end', [0.5, 0.5], '20,20', ''); assert.deepEqual(z3(W.last('LINE').startPoint, W.last('LINE').endPoint), [5, 0]);
  W = kur(); W.go('CIRCLE', 'end', [99.5, 0.5], '3'); assert.equal(W.last('CIRCLE').center.z, 9);
  W = kur(); W.doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  W.go('-INSERT', 'B', 'end', [0.5, 0.5], '1', '1', '0'); assert.equal(W.last('INSERT').insertionPoint.z, 5);
  W = cizim(); W.go('POINT', '0,0,100', 'LINE', 'nod', [0.5, 0.5], '30,30', ''); assert.equal(W.last('LINE').startPoint.z, 100);
  // MOVE yakalanan kotla düşey kaymaz (bilerek)
  W = kur(); W.go('POINT', '40,40'); W.ed.sel.clear(); W.ed.sel.add(W.doc.order.at(-1)); W.go('MOVE', '40,40', 'end', [0.5, 0.5]); assert.deepEqual(W.last('POINT').position, { x: 0, y: 0, z: 0 });
});

test('geçerli ELEVATION yazılan kota eklenmez; kotu yazılmayan nokta onu alır (düzenekte kurulu kancayla)', async () => {
  const add0 = CadDocument.prototype.addEntities;
  const p = (z) => ({ x: 0, y: 0, z });
  assert.equal(applyCurrent3D({ type: 'POINT', position: p(100) }, { elevation: 50 }).position.z, 100);
  assert.equal(applyCurrent3D({ type: 'POINT', position: p(0) }, { elevation: 50 }).position.z, 50);
  assert.deepEqual(z3(...Object.values(applyCurrent3D({ type: 'LINE', startPoint: p(100), endPoint: p(0) }, { elevation: 50 })).slice(1)), [100, 50]);
  assert.equal(applyCurrent3D({ type: 'LWPOLYLINE', vertices: [], elevation: 0 }, { elevation: 50 }).elevation, 0);
  const W = cizim();
  try {
    installNewEntityDefaults(getHost());
    SYSVARS.set('ELEVATION', 50);
    W.go('POINT', '1,2', 'POINT', '1,2,100', 'POINT', '1,2,0', 'LINE', '0,0,100', '5,5', '', 'CIRCLE', '0,0,0', '5', 'PLINE', '0,0,0', '5,5', '', 'PLINE', '0,0', '5,5', '');
    assert.deepEqual(W.all('POINT').map((e) => e.position.z), [50, 100, 0]);
    assert.deepEqual(z3(W.last('LINE').startPoint, W.last('LINE').endPoint), [100, 50]);
    assert.equal(W.last('CIRCLE').center.z, 0);
    assert.deepEqual(W.all('LWPOLYLINE').map(getElevation), [0, 50]);
    await W.script('_POINT 3,3,100\n'); assert.equal(W.last('POINT').position.z, 100);
  } finally { SYSVARS.set('ELEVATION', 0); CadDocument.prototype.addEntities = add0; }
});

test('GESARAZI: elle girilen üç ölçüm noktası sıfır kotlu değil, doğru yüzey verir', () => {
  const W = cizim(), project = { list: [], ext: {} };
  setHost({ ...getHost(), doc: W.doc, modelDoc: W.doc, project: () => project, saveProject() {}, unitMm: () => 1000 });
  W.doc.units = 6;
  W.go('POINT', '0,0,100', 'POINT', '50,0,100', 'POINT', '0,40,102');
  const T = Object.assign(A.newTerrain({ rule: { layers: [W.last('POINT').layer], kinds: ['point'] } }), { maxEdge: 100, zErr: 0.05 });
  const s = A.terrainState(T.id).stats;
  // el hesabı: üçgen alanı 50·40/2 = 1000 m²; kot 100 … 102
  assert.ok(Math.abs(s.area - 1000) < 1e-6); assert.equal(s.zMin, 100); assert.equal(s.zMax, 102);
});
