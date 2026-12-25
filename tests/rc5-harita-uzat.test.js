// rc.5: UZAT / KIRP harita koordinatlarında (≈ 500000, 4300000 m). Beklenen değerler elle hesaplıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entityEdges, extendAt, trimAt } from '../src/trimmodes.js';
import { curveOf, nearestParam } from '../src/curves.js';

const YER = [[0, 0], [500000, 4300000]];
const EPS = 5e-9; // harita koordinatının yuvarlama adımı 9,3e-10 m
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b}`);
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const edges = (...list) => { const o = []; for (const e of list) entityEdges({ e, prims: [] }, false, o); return o; };

test('UZAT: ucun 2–5 mm ötesindeki sınır atlanmaz (metre ve milimetre çizim)', () => {
  for (const [X, Y, k] of [[0, 0, 1], [500000, 4300000, 1], [5e8, 4.3e9, 1000]]) for (const gap of [1e-5, 0.002, 0.004, 0.005].map((g) => g * k)) {
    const E = edges(line(X + k + gap, Y - k, X + k + gap, Y + k), line(X + 3 * k, Y - k, X + 3 * k, Y + k));
    const r = extendAt(line(X, Y, X + k, Y), X + 0.9 * k, Y, E);
    near(r.e.endPoint.x - X, k + gap, EPS * k, `boşluk ${gap}`);
  }
});

test('UZAT: ucu zaten sınırda olan nesne aynı sınırda takılmaz, sonrakine uzar', () => {
  for (const [X, Y] of YER) for (let i = 1; i < 60; i++) {
    // eğik sınır (a° ile), önce ona, sonra x = 9'daki düşey sınıra
    const a = (i * 3 * Math.PI) / 180, g = [0.37, 0.61], c = Math.cos(a), s = Math.sin(a), B = 2 + i / 97;
    const obl = line(X + B - c, Y + B * g[1] / g[0] - s, X + B + c, Y + B * g[1] / g[0] + s), dik = line(X + 9, Y - 40, X + 9, Y + 40);
    if (Math.abs(Math.atan2(g[1], g[0]) - a) < 0.02) continue;
    const l = line(X, Y, X + g[0], Y + g[1]), E = edges(obl, dik);
    const r1 = extendAt(l, l.endPoint.x, l.endPoint.y, E).e;
    near(r1.endPoint.x - X, B, 1e-6, `ilk ${i}`);
    near(extendAt(r1, r1.endPoint.x, r1.endPoint.y, E).e.endPoint.x - X, 9, 1e-6, `ikinci ${i}`);
  }
  // teğet daire: ucu değme noktasındaki çizgi (merkez (2; 1), r = 1, y = 0 doğrusuna teğet) dairede takılmaz
  for (const [X, Y] of YER) {
    const E = edges({ type: 'CIRCLE', center: { x: X + 2, y: Y + 1, z: 0 }, radius: 1 }, line(X + 9, Y - 1, X + 9, Y + 1));
    near(extendAt(line(X, Y, X + 2, Y), X + 2, Y, E).e.endPoint.x - X, 9, EPS);
  }
});

test('KIRP: 2–5 mm\'lik parça harita koordinatında da ayrılır', () => {
  for (const [X, Y] of YER) for (const gap of [0.002, 0.004]) {
    const E = edges(line(X + 1 + gap, Y - 1, X + 1 + gap, Y + 1)), l = line(X, Y, X + 1 + 2 * gap, Y);
    near(trimAt(l, X + 0.5, Y, E).add[0].startPoint.x - X, 1 + gap, EPS);
    near(trimAt(l, X + 1 + 1.5 * gap, Y, E).add[0].endPoint.x - X, 1 + gap, EPS);
  }
});

test('KIRP: elipsin elipsle kesişiminde yeni uç kesen eğrinin üzerinde (harita koordinatı)', () => {
  const el = (x, y, a, k, g) => ({ type: 'ELLIPSE', center: { x, y, z: 0 }, majorAxisEndPoint: { x: a * Math.cos(g), y: a * Math.sin(g), z: 0 }, axisRatio: k, startAngle: 0, endAngle: 2 * Math.PI });
  for (const [X, Y] of YER) for (let g = 0; g < 6; g += 0.2) {
    const b = el(X + 0.3, Y + 0.1, 1.2, 0.3, g + 1.3), r = trimAt(el(X, Y, 1, 0.5, g), X + Math.cos(g), Y + Math.sin(g), edges(b));
    assert.ok(r.add.length);
    for (const q of r.add) { const C = curveOf(q); for (const u of [C.t0, C.t1]) near(nearestParam(curveOf(b), ...C.ev(u)).d, 0, 2e-8, `uç ${g}`); }
  }
});
