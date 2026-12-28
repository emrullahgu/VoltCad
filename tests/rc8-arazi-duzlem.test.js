// Eğimli arazide masa düzlemi (src/pv/tableplane.js, docs/features/pvterrain.md): elle hesaplanmış değerler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tablePlane, planePoint, planeZ, planeAngles, sunLocal, moduleInsert } from '../src/pv/tableplane.js';
import { arrayFrame } from '../src/pv/layout.js';
import { ocsAxes, ocsMatrix, ocsApply } from '../src/ocs.js';

const D = Math.PI / 180, yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b}`);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

test('eğim ve azimut: sıra ekseni eğilince masa yana döner', () => {
  // cos β' = cos 5°·cos 25° → 25,463546°; Δγ = atan2(sin 5°·cos 25°, sin 25°) = 10,586779°
  for (const [b, t, g, tilt, az] of [[25, 5, 180, 25.463546, 190.586779], [25, -5, 180, 25.463546, 169.413221], [25, 5, 0, 25.463546, 10.586779], [0, 5, 180, 5, 270], [25, 0, 165, 25, 165], [0, 0, 180, 0, 180], [25, -5, 5, 25.463546, 354.413221]]) {
    const a = planeAngles(b, t, g);
    yakin(a.tilt, tilt, 1e-6, `β ${b} τ ${t}`); yakin(a.az, az, 1e-6, `β ${b} τ ${t} γ ${g}`);
  }
});

test('düzlem: birim ve dik eksenler, plan ölçüleri, kot', () => {
  const m = tablePlane({ u0: 3, v0: 7, z0: 101, W: 10, L: 4, beta: 25, tau: 5 });
  for (const [a, b, x] of [[m.A, m.A, 1], [m.D, m.D, 1], [m.N, m.N, 1], [m.A, m.D, 0], [m.A, m.N, 0], [m.D, m.N, 0]]) yakin(dot(a, b), x, 1e-15);
  assert.ok(m.N[2] > 0 && m.N[1] < 0 && m.N[0] < 0); // öne ve alçak uca bakar
  yakin(m.pu, Math.tan(5 * D), 1e-15); yakin(m.pv, Math.tan(25 * D) / Math.cos(5 * D), 1e-15);
  yakin(m.planW, 10 * Math.cos(5 * D), 1e-14); yakin(m.planD, 4 * Math.cos(25 * D), 1e-14);
  yakin(m.shear, -4 * Math.sin(5 * D) * Math.sin(25 * D), 1e-15);
  for (const [s, t] of [[0, 0], [10, 0], [10, 4], [0, 4], [3.3, 1.7]]) { const p = planePoint(m, s, t); yakin(planeZ(m, p[0], p[1]), p[2], 1e-13); }
  yakin(planePoint(m, 0, 4)[0], 3 + m.shear, 1e-14, 'üst kenar kayması');
  assert.deepEqual(planePoint(m, 0, 0), [3, 7, 101]);
  // eğim yoksa bugünkü düz masa
  const d = tablePlane({ u0: 0, v0: 0, z0: 0, W: 10, L: 4, beta: 25 });
  assert.equal(d.tau, 0); assert.equal(d.pu, 0); assert.equal(d.planW, 10); assert.equal(Math.abs(d.shear), 0); yakin(d.pv, Math.tan(25 * D), 1e-15);
});

test('yönelim: normal ile gerçek eğim ve azimut aynı yönü gösterir (iki yarıküre, dönük kuzey)', () => {
  for (const [g, kuzey] of [[180, 90], [165, 127], [0, 90], [20, 41]]) for (const tau of [-8, 0, 6]) {
    const F = arrayFrame(g, kuzey), m = tablePlane({ u0: 0, v0: 0, z0: 0, W: 10, L: 4, beta: 25, tau }), a = planeAngles(25, tau, g), n = F.toWorld(m.N[0], m.N[1]);
    const yon = (kuzey - a.az) * D; // pusula azimutu → çizim açısı
    yakin(n[0], Math.sin(a.tilt * D) * Math.cos(yon), 1e-14); yakin(n[1], Math.sin(a.tilt * D) * Math.sin(yon), 1e-14); yakin(m.N[2], Math.cos(a.tilt * D), 1e-14);
  }
});

test('güneş yönü: dizi −v yönüne bakar, batıdaki güneş −u tarafındadır', () => {
  const q = (s, b) => s.forEach((x, i) => yakin(x, b[i], 1e-15));
  q(sunLocal(30, 180, 180), [0, -Math.cos(30 * D), 0.5]);
  q(sunLocal(0, 270, 180), [-1, 0, 0]);
  q(sunLocal(0, 90, 180), [1, 0, 0]);
  q(sunLocal(0, 0, 0), [0, -1, 0]); // güney yarıküre: kuzeye bakan dizi
  q(sunLocal(90, 123, 180), [0, 0, 1]);
});

test('eğik modül INSERT\'i: birim karenin dört köşesi 3B\'de ve planda masadaki yerinde', () => {
  const F = arrayFrame(165, 127), [e, n] = F.toLocal([500000.123, 4400000.456]);
  for (const tau of [5, -7, 0]) {
    const m = tablePlane({ u0: e, v0: n, z0: 951.23, W: 10, L: 4, beta: 25, tau }), I = moduleInsert(m, 2.3, 1.74, 1.134, 1.722, F.toWorld, ocsAxes), o = ocsAxes(I.extrusionDirection), M = ocsMatrix({ type: 'INSERT', ...I });
    assert.equal(I.xScale, 1.134); assert.equal(I.yScale, 1.722); assert.equal(I.zScale, 1);
    const c = Math.cos(I.rotation), s = Math.sin(I.rotation);
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const x = I.insertionPoint.x + c * a * I.xScale - s * b * I.yScale, y = I.insertionPoint.y + s * a * I.xScale + c * b * I.yScale, h = I.insertionPoint.z;
      const w = ['x', 'y', 'z'].map((k) => o.x[k] * x + o.y[k] * y + o.n[k] * h), p = planePoint(m, 2.3 + a * 1.134, 1.74 + b * 1.722), [X, Y] = F.toWorld(p[0], p[1]);
      yakin(w[0], X, 5e-9); yakin(w[1], Y, 5e-9); yakin(w[2], p[2], 5e-9);
      const pl = ocsApply(M, [x, y]);
      yakin(pl[0], X, 5e-9, 'plan'); yakin(pl[1], Y, 5e-9, 'plan');
    }
  }
});
