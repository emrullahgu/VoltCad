// Koordinat söz dizimi, LASTPOINT ve teğet daireler — gerçek düzenleyiciyle (tests/_senaryo.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoord, coordPoint, coordNum, fractionNum } from '../src/cmdline/coord.js';
import { tangentCircle, tangentCircles, tangentTo, through } from '../src/tangentcircle.js';
import { cizim } from './_senaryo.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const pt = (p, q, e = 1e-9) => { near(p[0] ?? p.x, q[0], e); near(p[1] ?? p.y, q[1], e); };
const line = (e) => [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y];

test('sayılar: ondalık, işaret, üstel, kesir; bozuk sayı NaN', () => {
  assert.deepEqual(['10', '+10', '-.5', '1e3', '1/2', '1-1/2', '-1-1/2'].map(coordNum), [10, 10, -0.5, 1000, 0.5, 1.5, -1.5]);
  for (const s of ['1.5.2', '', '-', '1/0', '2-', 'x', '1,5']) assert.ok(Number.isNaN(coordNum(s)), s);
  assert.equal(fractionNum('3/4'), 0.75); assert.equal(fractionNum('5'), null);
});

test('koordinat biçimleri', () => {
  assert.equal(parseCoord('1.5.2,3'), null); assert.equal(parseCoord('5'), null); assert.equal(parseCoord('1,2,3,4'), null);
  assert.deepEqual(coordPoint(parseCoord('1,5;2,5')), [1.5, 2.5]);
  assert.deepEqual(coordPoint(parseCoord('@1,2,3'), { base: [10, 10, 5] }), [11, 12, 8]);
  assert.deepEqual(coordPoint(parseCoord('@'), { base: [4, 5] }), [4, 5]);
  assert.deepEqual(coordPoint(parseCoord('#3,4'), { base: [4, 5] }), [3, 4]);
  pt(coordPoint(parseCoord('@10<90'), { base: [1, 1] }), [1, 11]);
  const s = coordPoint(parseCoord('10<0<90')); near(s[0], 0); near(s[2], 10);
});

test('bozuk koordinat NaN geometri üretmez', () => {
  const c = cizim();
  c.go('L', '0,0', '1.5.2,3', '10,0', '');
  assert.equal(c.all('LINE').length, 1);
  assert.deepEqual(line(c.last('LINE')), [0, 0, 10, 0]);
});

test('ilk nokta isteminde @ son noktaya (LASTPOINT) göredir; belge başına ayrı', () => {
  const c = cizim();
  c.go('L', '10,10', '20,20', '', 'L', '@5,0', '@0,5', '', 'C', '@', '3');
  assert.deepEqual(line(c.last('LINE')), [25, 20, 25, 25]);
  pt(c.last('CIRCLE').center, [25, 25]);
  c.go('L', '@10<90', '@1,0', '');
  pt(line(c.last('LINE')), [25, 35]);
});

test('eksi doğrudan mesafe ters yöne; <açı fare oynamadan da yönü verir', () => {
  const c = cizim();
  c.go('L', '0,0', '<30', '10', '');
  pt(line(c.last('LINE')).slice(2), [10 * Math.cos(Math.PI / 6), 5]);
  c.go('L', '0,0'); c.move([50, 0]); c.go('-5', '');
  pt(line(c.last('LINE')).slice(2), [-5, 0]);
});

test('CIRCLE 3P + TAN TAN TAN: üçgenin iç çemberi ve üç daireye teğet', () => {
  const c = cizim();
  c.go('L', '0,0', '100,0', '0,100', 'C', 'C', '3P', 'TAN', [50, 0], 'TAN', [0, 50], 'TAN', [50, 50]);
  near(c.last('CIRCLE').radius, 100 / (2 + Math.SQRT2), 1e-9);
  const k = [[0, 0, 5], [40, 0, 8], [15, 30, 6]].map(([x, y, r]) => ({ t: 'circ', c: [x, y], r, p: [x, y] }));
  const all = tangentCircles(k);
  assert.equal(all.length, 8);
  for (const q of all) for (const { c: o, r } of k) { const d = Math.hypot(q.c[0] - o[0], q.c[1] - o[1]); assert.ok(Math.min(Math.abs(d - q.r - r), Math.abs(d - Math.abs(q.r - r))) < 1e-7); }
});

test('teğet daire büyük koordinatta da kesindir; nokta karışımı', () => {
  const O = 5e6, L = (a, b) => ({ type: 'LINE', startPoint: { x: a[0] + O, y: a[1] + O }, endPoint: { x: b[0] + O, y: b[1] + O } });
  const q = tangentCircle([tangentTo(L([0, 0], [100, 0]), [O + 50, O]), tangentTo(L([0, 0], [0, 100]), [O, O + 50]), through([O + 20, O + 10])]);
  near(q.r, 50, 1e-6); pt(q.c, [O + 50, O + 50], 1e-6);
  assert.equal(tangentCircle([through([0, 0]), through([1, 0]), through([2, 0])]), null);
});

test('nesne seçme isteminde çalışan yakalama imleci merkeze kaydırmaz (OFFSET, TTR, FILLET)', () => {
  const c = cizim();
  c.go('C', '200,0', '20', 'O', '5', [214, 14.2], [300, 0], '');
  assert.deepEqual(c.all('CIRCLE').map((e) => e.radius), [20, 25]);
  c.go('C', '300,0', '20', 'C', 'T', [217, -18.2], [286, 14.2], '60');
  assert.equal(c.last('CIRCLE').radius, 60);
});

test('CIRCLE 2N TAN TAN: doğru dairenin merkezinden geçse de çözülür; büyük koordinatta kesin', () => {
  for (const [picks, x] of [[['TAN', [0, 3], 'TAN', [10, 0]], 5], [['TAN', [-10, 0], 'TAN', [0, 3]], -5]]) {
    const c = cizim().go('C', '0,0', '10', 'L', '0,-20', '0,20', '', 'C', '2P', ...picks);
    near(c.last('CIRCLE').radius, 5); pt([c.last('CIRCLE').center.x, c.last('CIRCLE').center.y], [x, 0]);
  }
  const d = cizim().go('L', '5000000,0', '5000100,0', '', 'C', '5000050,50', '10', 'C', '2P', 'TAN', [5000050, 0], 'TAN', [5000050, 60]);
  near(d.last('CIRCLE').radius, 30);
});

test('yazılan END / MID / QUA nesnenin herhangi bir yerine tıklanınca bulunur (AutoCAD); sürekli yakalama değişmez', () => {
  const son = (k, p, ...ciz) => { const c = cizim(); Object.assign(c.ed.r.view, { s: 20, cx: 0, cy: 0 }); c.go(...ciz, 'L', k, p); assert.deepEqual(c.errs(), []); return c.ed.tool.pts?.at(-1) ?? c.ed.lastPoint; };
  const P = (p, x, y) => { near(p[0], x); near(p[1], y); };
  P(son('END', [2, 0], 'L', '0,0', '10,0', ''), 0, 0);
  P(son('END', [7, 0], 'L', '0,0', '10,0', ''), 10, 0);
  P(son('MID', [2, 0], 'L', '0,0', '10,0', ''), 5, 0);
  P(son('MID', [10, 1], 'REC', '0,0', '10,6'), 10, 3); // tıklanan kenarın ortası
  P(son('QUA', [3 * Math.cos(1), 3 * Math.sin(1)], 'C', '0,0', '3'), 0, 3);
  P(son('MID', [5 * Math.cos(0.3), 5 * Math.sin(0.3)], 'A', 'C', '0,0', '5,0', '0,5'), 5 * Math.SQRT1_2, 5 * Math.SQRT1_2);
  // spline çizim parçalarıyla değil kendi uçlarıyla
  P(son('END', [0.4, 0], 'SPL', '0,0', '5,0', '10,0', ''), 0, 0);
  // boşa tıklama: nokta alınmaz, ileti düzgün
  const c = cizim().go('L', 'END', [50, 50]);
  assert.match(c.msg, /^Uç noktası bulunamadı/);
  // sürekli END uzaktan çekmez
  const d = cizim(); Object.assign(d.ed.r.view, { s: 20, cx: 0, cy: 0 }); d.go('L', '0,0', '10,0', '', 'L', [2, 0]);
  P(d.ed.lastPoint, 2, 0);
});
