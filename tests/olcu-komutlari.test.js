// Ölçü komutları AutoCAD istem sırası ve seçenekleriyle — src/commands/dims.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dimValue } from '../src/smartdim.js';
import { tess } from '../src/geometry.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const dims = (c) => c.all('DIMENSION');
const vals = (c) => dims(c).map((e) => +dimValue(e).toFixed(4));
const texts = (c, e) => { const o = []; tess(e, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: c.doc.blocks, depth: 0 }, o); return o.filter((p) => p.t === 'text').map((p) => p.str); };

test('DIMLINEAR: konum yönü belirler; H V R T; komut tek ölçüde biter, Enter yineler', () => {
  const c = cizim(), two = ['0,0', '100,40'];
  c.go('DLI', ...two, '50,60');
  assert.equal(c.ed.tool, null);
  c.go('', ...two, '120,20', 'DLI', ...two, 'V', '50,60', 'DLI', ...two, 'H', '120,20', 'DLI', ...two, 'R', '30', '50,60');
  assert.deepEqual(vals(c).slice(0, 4), [100, 40, 40, 100]);
  near(dimValue(c.last('DIMENSION')), 100 * Math.cos(Math.PI / 6) + 40 * 0.5);
  c.go('DLI', ...two, 'T', '2x<> TIP', '50,-20');
  assert.equal(c.last('DIMENSION').text, '2x<> TIP');
  assert.deepEqual(texts(c, c.last('DIMENSION')), ['2x100 TIP']);
});

test('Enter ile nesne seçilir: çizgi, daire (çap), polyline parçası', () => {
  const c = cizim();
  c.go('L', '0,0', '100,40', '', 'DLI', '', [50, 20], '50,60', 'DAL', '', [50, 20], '50,60');
  assert.deepEqual(vals(c), [100, 107.7033]);
  c.go('C', '200,0', '20', 'DLI', '', [214.14, 14.14], '200,40', 'DLI', '', [214.14, 14.14], '240,0', 'DAL', '', [214.14, 14.14], '230,40');
  assert.deepEqual(vals(c).slice(2), [40, 40, 40]);
  c.go('REC', '300,0', '350,30', 'DLI', '', [325, 0], '325,-20');
  assert.equal(vals(c).at(-1), 50);
});

test('yarıçap, çap, yay uzunluğu; yanlış nesne ölçü üretmez', () => {
  const c = cizim();
  c.go('L', '0,0', '100,0', '', 'DRA', [50, 0]);
  assert.equal(dims(c).length, 0); assert.ok(c.ed.tool);
  c.ed.cancel?.();
  const d = cizim();
  d.go('C', '0,0', '20', 'DRA', [14.14, 14.14], '30,30', 'DDI', [14.14, 14.14], '30,30', 'A', 'C', '200,0', '210,0', '200,10', 'DAR', [207.07, 7.07], '215,15');
  assert.deepEqual(vals(d).slice(0, 2), [20, 40]); near(dimValue(d.last('DIMENSION')), Math.PI * 5);
});

test('DIMANGULAR: çizgiler (dört dilim), Çeyrek, köşe + iki nokta, yay, daire', () => {
  const c = cizim();
  c.go('L', '0,0', '100,0', '', 'L', '0,0', '100,100', '');
  c.go('DAN', [60, 0], [50, 50], '40,15', 'DAN', [60, 0], [50, 50], '-10,40', 'DAN', [60, 0], [50, 50], 'Q', '-10,40', '40,15');
  assert.deepEqual(vals(c), [45, 135, 135]);
  c.go('DAN', '', '0,0', '10,0', '0,10', '-20,-20');
  assert.equal(vals(c).at(-1), 270);
  c.go('C', '300,0', '20', 'DAN', [314.14, 14.14], '300,20', '320,40');
  near(vals(c).at(-1), 45, 0.05);
  c.go('DAN', '', '0,0', '10,0', '0,10', 'T', '<> TIP', '20,20');
  assert.deepEqual(texts(c, c.last('DIMENSION')), ['90° TIP']);
});

test('DIMCONTINUE ve DIMBASELINE son ölçüden sürer', () => {
  const c = cizim();
  c.go('DLI', '0,0', '30,0', '0,20', 'DCO', '50,0', '90,0', '', '');
  assert.deepEqual(vals(c), [30, 20, 40]);
  c.go('DLI', '0,0', '30,0', '0,-20', 'DBA', '50,0', '90,0', '', '');
  assert.deepEqual(vals(c).slice(3), [30, 50, 90]);
});

test('DIMORDINATE X/Y verisi; stil yokken yazı yüksekliği yakınlaştırmayla değişmez', () => {
  const c = cizim();
  c.go('DOR', '10,20', '30,21', 'DOR', '10,20', 'X', '30,21');
  assert.deepEqual(vals(c), [20, 10]);
  const h = dims(c)[0]._dimTxt;
  c.ed.r.view.s = 0.1;
  c.go('DLI', '0,0', '30,0', '0,20');
  assert.equal(c.last('DIMENSION')._dimTxt, h);
});

test('DONUT: iç çap, dış çap, merkezler; büyük-küçük sırası önemsiz', () => {
  const c = cizim();
  c.go('DO', '10', '5', '0,0', '20,0', '');
  assert.equal(c.ed.tool, null);
  assert.deepEqual(c.all('LWPOLYLINE').map((e) => e.constantWidth), [2.5, 2.5]);
});

test('DIMORDINATE döndürülmüş UCS: değer UCS koordinatıdır, yazı UCS eksenlerinde; DÖNDÜR ve DXF 51 korur', () => {
  const c = cizim(), a = Math.PI / 6; c.ed.ucs = { o: [100, 0], a };
  c.go('DOR', '30,40', 'X', '30,60', 'DOR', '30,40', '50,40');
  assert.deepEqual(vals(c), [30, 40]); assert.deepEqual(dims(c).map((e) => texts(c, e)[0]), ['30', '40']);
  const o = []; tess(dims(c)[1], { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: c.doc.blocks, depth: 0 }, o);
  const l = o.find((p) => p.t === 'pl').pts; near((l[3] - l[1]) / (l[2] - l[0]), Math.tan(a));
  c.go('DCO', '30,70', '', ''); near(dimValue(c.last('DIMENSION')), 70);
  c.go('RO', 'ALL', '', '0,0', '20'); assert.deepEqual(vals(c), [30, 40, 70]);
  assert.match(Buffer.from(writeDxf2004(c.doc)).toString('latin1'), /\r\n 51\r\n-50(\.0*)?\r\n/); // 51: − (30° + 20°)
});
