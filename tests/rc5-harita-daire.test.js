// rc.5: üç noktadan geçen çember harita koordinatlarında (≈ 500000, 4300000 m). Beklenen değerler elle hesaplıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { circum } from '../src/cmdgeom.js';
import { moveArcEnd } from '../src/hygiene.js';
import { parseStep } from '../src/ifc/step.js';
import { createGeometry } from '../src/ifc/geom.js';

const YER = [[0, 0], [500000, 4300000]];
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b}`);

// b = (0,3; 0,1), c = (0,1; 0,4): D = 2(0,3·0,4 − 0,1·0,1) = 0,22; |b|² = 0,10; |c|² = 0,17
// x = (0,4·0,10 − 0,1·0,17)/0,22 = 0,023/0,22; y = (0,3·0,17 − 0,1·0,10)/0,22 = 0,041/0,22; r = √(x² + y²)
const UC = [[0, 0], [0.3, 0.1], [0.1, 0.4]], MX = 0.023 / 0.22, MY = 0.041 / 0.22, R3 = Math.hypot(MX, MY);
const EPS = 5e-9; // harita koordinatının yuvarlama adımı 9,3e-10 m

test('üç noktadan daire: merkez ve yarıçap harita koordinatında da doğru, seçilen noktalar çember üzerinde', () => {
  for (const [X, Y] of YER) {
    const p = UC.map(([x, y]) => [x + X, y + Y]);
    for (const s of [[0, 1, 2], [1, 2, 0], [2, 1, 0]]) {
      const c = circum(...s.map((i) => p[i]));
      near(c[0] - X, MX, EPS, 'x'); near(c[1] - Y, MY, EPS, 'y'); near(c[2], R3, EPS, 'r');
      for (const q of p) near(Math.hypot(q[0] - c[0], q[1] - c[1]), c[2], EPS, 'nokta çemberde');
    }
  }
});

test('üç noktadan daire: harita koordinatında doğrusal noktalar daire vermez', () => {
  for (const [X, Y] of YER) assert.equal(circum([X, Y], [X + 1.1, Y + 0.7], [X + 2.2, Y + 1.4]), null);
});

test('CIRCLE 3P (komut satırı ve betik), ARC ve PLINE ikinci nokta: harita koordinatı', async () => {
  const [X, Y] = YER[1], P = UC.map(([x, y]) => `${X + x},${Y + y}`);
  const daire = (e, m) => { near(e.center.x - X, MX, EPS, m); near(e.center.y - Y, MY, EPS, m); near(e.radius, R3, EPS, m); };
  daire(cizim().go('C', '3P', ...P).last('CIRCLE'), 'komut');
  const a = cizim(); await a.script(`CIRCLE 3P ${P.join(' ')}\n`); daire(a.last('CIRCLE'), 'betik daire');
  const b = cizim(); await b.script(`ARC ${P.join(' ')}\n`); daire(b.last('ARC'), 'betik yay');
  const c = cizim(); await c.script(`PLINE ${P[0]} A S ${P[1]} ${P[2]}\n\n`);
  // a → b → c saat yönünün tersine; çevre açısı b'de: u = −(0,3; 0,1), v = (−0,2; 0,3), β = atan2(|u×v|, u·v) = atan2(0,11; 0,03); bulge = tan((π − β)/2)
  near(c.last('LWPOLYLINE').vertices[0].bulge, Math.tan((Math.PI - Math.atan2(0.11, 0.03)) / 2), 1e-7, 'bulge');
});

test('Yay ucu taşıma (hijyen): harita koordinatı', () => {
  // merkez (0; 0), r = 1, 0°–90° yay; son uç (−1; 0) noktasına: S(1; 0), orta (√½; √½), E(−1; 0) aynı çemberde
  const [X, Y] = YER[1], e = { type: 'ARC', center: { x: X, y: Y, z: 0 }, radius: 1, startAngle: 0, endAngle: Math.PI / 2 };
  assert.equal(moveArcEnd(e, 1, [X - 1, Y]), true);
  near(e.center.x, X, EPS); near(e.center.y, Y, EPS); near(e.radius, 1, EPS); near(e.endAngle, Math.PI, 1e-8);
});

test('IFC üç noktalı yay (IfcArcIndex): harita koordinatında ara noktalar çember üzerinde', () => {
  // (1; 0) → (√½; √½) → (−1; 0): merkez (0; 0), r = 1
  const [X, Y] = YER[1], h = Math.SQRT1_2, pt = [[1, 0], [h, h], [-1, 0]].map(([x, y]) => `(${(X + x).toFixed(9)},${(Y + y).toFixed(9)})`).join(',');
  const M = parseStep(['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;', `#1=IFCCARTESIANPOINTLIST2D((${pt}));`,
    '#2=IFCINDEXEDPOLYCURVE(#1,(IFCARCINDEX((1,2,3)),IFCLINEINDEX((3,1))),.F.);', '#3=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#2);', 'ENDSEC;', 'END-ISO-10303-21;'].join('\n'));
  const o = createGeometry(M).profile({ ref: 3 })[0].outer;
  assert.ok(o.length > 5);
  for (const [x, y] of o) near(Math.hypot(x - X, y - Y), 1, EPS, 'yarıçap');
});
