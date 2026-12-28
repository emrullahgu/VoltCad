// rc.9 koordinat sistemleri: sayılar bağımsız ikinci yöntemle (serisiz karmaşık Newton + meridyen yayı integrali) denetlenir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/geo/crs.js';

const { ELLIPSOIDS: EL } = C, D = Math.PI / 180;
const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (fark ${Math.abs(a - b)}, sınır ${tol})`);
const dms = (d, m, s) => d + m / 60 + s / 3600;

// ---- karmaşık sayılarla SERİSİZ Transverse Mercator: ψ(φ) = q + iλ çözülür, sonra N + iE = ∫ M(φ) dφ
const cx = (re, im = 0) => ({ re, im });
const add = (a, b) => cx(a.re + b.re, a.im + b.im), sub = (a, b) => cx(a.re - b.re, a.im - b.im);
const mul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re), k = (a, s) => cx(a.re * s, a.im * s);
const div = (a, b) => { const q = b.re ** 2 + b.im ** 2; return cx((a.re * b.re + a.im * b.im) / q, (a.im * b.re - a.re * b.im) / q); };
const csin = (a) => cx(Math.sin(a.re) * Math.cosh(a.im), Math.cos(a.re) * Math.sinh(a.im));
const ccos = (a) => cx(Math.cos(a.re) * Math.cosh(a.im), -Math.sin(a.re) * Math.sinh(a.im));
const clog = (a) => cx(Math.log(Math.hypot(a.re, a.im)), Math.atan2(a.im, a.re));
const catanh = (a) => k(sub(clog(add(cx(1), a)), clog(sub(cx(1), a))), 0.5);
const csqrt = (a) => { const r = Math.sqrt(Math.hypot(a.re, a.im)), h = Math.atan2(a.im, a.re) / 2; return cx(r * Math.cos(h), r * Math.sin(h)); };
const GL = [[0.1488743389816312, 0.2955242247147529], [0.4333953941292472, 0.2692667193099963], [0.6794095682990244, 0.2190863625159820], [0.8650633666889845, 0.1494513491505806], [0.9739065285171717, 0.0666713443086881]];
function exactTM(el, lat, dlon) {
  const psi = (f) => { const s = csin(f); return sub(catanh(s), k(catanh(k(s, el.e)), el.e)); };
  const w = (f) => { const s = csin(f); return sub(cx(1), k(mul(s, s), el.e2)); };
  const target = cx(psi(cx(lat * D)).re, dlon * D);
  let f = cx(lat * D, dlon * D * Math.cos(lat * D));
  for (let i = 0; i < 50; i++) { const d = div(mul(sub(target, psi(f)), mul(w(f), ccos(f))), cx(1 - el.e2)); f = add(f, d); if (Math.hypot(d.re, d.im) < 1e-16) break; }
  const M = (z) => { const q = w(z); return div(cx(el.a * (1 - el.e2)), mul(q, csqrt(q))); };
  let sum = cx(0);
  const parts = 40;
  for (let i = 0; i < parts; i++) for (const [x, wt] of GL) for (const sg of [-1, 1]) sum = add(sum, k(M(k(f, (i + 0.5 + sg * x / 2) / parts)), wt / 2 / parts));
  return mul(sum, f); // re = kuzey, im = doğu (k0 = 1)
}

test('Gauss-Legendre ağırlıkları (sınama aracının kendisi)', () => near(GL.reduce((s, g) => s + 2 * g[1], 0), 2, 1e-15));

test('TM ileri: serisiz ikinci yöntemle 1 µm içinde aynı (üç elipsoit, 3° ve 6° dilim)', () => {
  let worst = 0;
  for (const el of Object.values(EL)) for (const lat of [0.5, 35.8, 39, 41.3, 42.1, 60]) for (const dl of [0, 0.4, -1.5, 1.75, 3, -3.25]) {
    const q = exactTM(el, lat, dl), [e, n] = C.transverseMercator(el, { cm: 33 }).forward(lat, 33 + dl);
    worst = Math.max(worst, Math.abs(e - 500000 - q.im), Math.abs(n - q.re));
  }
  assert.ok(worst < 1e-6, `en büyük fark ${worst} m`);
});

test('orta meridyende kuzey değeri = meridyen yayının sayısal integrali', () => {
  for (const el of Object.values(EL)) {
    const n = 20000, h = 40 * D / n; // Simpson
    let s = 0;
    for (let i = 0; i <= n; i++) s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * C.curvature(el, i * h / D).M;
    near(C.transverseMercator(el, { cm: 30 }).forward(40, 30)[1], s * h / 3, 1e-6, el.id);
  }
});

test('gidiş dönüş dilim içinde 0,1 mm altında (bütün TM sistemleri)', () => {
  let worst = 0;
  for (const s of C.SYSTEMS.filter((q) => q.kind === 'tm')) for (let lat = 35.5; lat <= 42.5; lat += 0.7) for (let dl = -s.width / 2; dl <= s.width / 2; dl += s.width / 8) {
    const lon = s.cm + dl, [x, y] = C.fromGeodetic(s, lat, lon), [a, b] = C.toGeodetic(s, x, y);
    worst = Math.max(worst, Math.abs(a - lat) * 111e3, Math.abs(b - lon) * 111e3);
    const [x2, y2] = C.fromGeodetic(s, a, b);
    worst = Math.max(worst, Math.hypot(x2 - x, y2 - y));
  }
  assert.ok(worst < 1e-7, `en büyük fark ${worst} m`);
});

test('yakınsama ve ölçek: sonlu farklarla aynı', () => {
  for (const id of ['TUREF/TM33', 'TUREF/UTM36', 'ED50/UTM35/Z', 'ED50/TM30/Z']) {
    const s = C.crsOf(id), P = C.projectionOf(s), h = 1e-4;
    for (const lat of [36, 39.5, 42]) for (const dl of [-1.4, -0.2, 0, 0.9, 1.5]) {
      const lon = s.cm + dl, { M, N } = C.curvature(s.ellipsoid, lat), f = P.factors(lat, lon);
      const n1 = P.forward(lat + h, lon), n0 = P.forward(lat - h, lon), e1 = P.forward(lat, lon + h), e0 = P.forward(lat, lon - h);
      const dn = [n1[0] - n0[0], n1[1] - n0[1]], de = [e1[0] - e0[0], e1[1] - e0[1]];
      near(Math.hypot(...dn) / (2 * h * D * M), f.scale, 2e-9, 'kuzey ölçeği'); near(Math.hypot(...de) / (2 * h * D * N * Math.cos(lat * D)), f.scale, 2e-9, 'doğu ölçeği');
      // coğrafi kuzey, gridde yakınsama kadar batıya (saat yönünün tersine) yatar
      near(Math.atan2(-dn[0], dn[1]) / D, f.convergence, 1e-7, 'yakınsama');
    }
    assert.ok(P.factors(39, s.cm + 1).convergence > 0 && P.factors(39, s.cm - 1).convergence < 0);
    near(P.factors(39, s.cm).scale, s.k0, 1e-14);
  }
});

test('coğrafi <-> yer merkezli: gidiş dönüş, elipsoit denklemi, eksen ve kutup', () => {
  for (const el of Object.values(EL)) {
    for (const lat of [-89.9, -41, 0, 1e-9, 36.2, 41.9, 89.999, 90]) for (const h of [-100, 0, 1500, 9000]) {
      const [X, Y, Z] = C.geodeticToGeocentric(el, lat, 32.85, h), g = C.geocentricToGeodetic(el, X, Y, Z);
      near(g.lat, lat, 1e-13 * 90, 'enlem'); near(g.h, h, 5e-9, 'yükseklik'); if (lat < 90) near(g.lon, 32.85, 1e-12, 'boylam');
      if (h === 0) near((X * X + Y * Y) / el.a ** 2 + Z * Z / el.b ** 2, 1, 1e-14);
    }
    assert.ok(Number.isNaN(C.geocentricToGeodetic(el, 0, 0, 0).lat));
  }
});

// Aşağıdaki yayımlanmış noktalar BELLEKTEN yazıldı (ağ yok); hesap onlarla son basamağa kadar uyuşuyor.
test('yayımlanmış örnek: Ordnance Survey, "A guide to coordinate systems in Great Britain", Ek C (TM ileri)', () => {
  const a = 6377563.396, b = 6356256.909, f = 1 - b / a, e2 = f * (2 - f);
  const airy = { a, b, f, e2, e: Math.sqrt(e2), ep2: e2 / (1 - e2), n: f / (2 - f) }, k0 = 0.9996012717;
  const M0 = C.transverseMercator(airy, { cm: -2, k0, fe: 0 }).forward(49, -2)[1];
  const [E, N] = C.transverseMercator(airy, { cm: -2, k0, fe: 400000, fn: -100000 - M0 }).forward(dms(52, 39, 27.2531), dms(1, 43, 4.5177));
  near(E, 651409.903, 0.002); near(N, 313177.270, 0.002);
});
test('yayımlanmış örnek: IOGP Guidance Note 7-2 (yer merkezli ve Web Mercator)', () => {
  const [X, Y, Z] = C.geodeticToGeocentric(EL.WGS84, dms(53, 48, 33.82), dms(2, 7, 46.38), 73);
  near(X, 3771793.968, 0.001); near(Y, 140253.342, 0.001); near(Z, 5124304.349, 0.001);
  const [x, y] = C.webMercator.forward(dms(24, 22, 54.433), -dms(100, 20, 0));
  near(x, -11169055.58, 0.01); near(y, 2800000, 0.01);
});

test('Web Mercator: gidiş dönüş, ölçek sonlu farkla, karolar', () => {
  const [x, y] = C.webMercator.forward(39.9, 32.8), [a, b] = C.webMercator.inverse(x, y);
  near(a, 39.9, 1e-13); near(b, 32.8, 1e-13);
  const h = 1e-4, { M, N } = C.curvature(EL.WGS84, 39.9), f = C.webMercator.factors(39.9);
  near((C.webMercator.forward(39.9 + h, 0)[1] - C.webMercator.forward(39.9 - h, 0)[1]) / (2 * h * D * M), f.scaleN, 1e-8);
  near(C.webMercator.forward(39.9, h)[0] / (h * D * N * Math.cos(39.9 * D)), f.scaleE, 1e-9);
  assert.deepEqual(C.tileOf(0.1, 0.1, 1), { x: 1, y: 0, z: 1 });
  for (const z of [0, 5, 17]) { const q = C.tileOf(39.9, 32.8, z), [x0, y0, x1, y1] = C.tileBounds(q.x, q.y, z); assert.ok(x0 <= x && x < x1 && y0 <= y && y < y1); }
  near(C.tileBounds(0, 0, 0)[0], -20037508.342789244, 1e-6);
});

test('sistem listesi: dilimler, önek, EPSG', () => {
  assert.equal(new Set(C.SYSTEMS.map((s) => s.id)).size, C.SYSTEMS.length);
  const codes = C.SYSTEMS.filter((s) => s.epsg).map((s) => s.epsg);
  assert.equal(new Set(codes).size, codes.length);
  const p = C.fromGeodetic('TUREF/TM33', 39, 33.4), z = C.fromGeodetic('TUREF/TM33/Z', 39, 33.4);
  near(z[0] - p[0], 11e6, 1e-8); near(z[1], p[1], 0);
  assert.equal(C.crsFromEpsg(5255).id, 'TUREF/TM33'); assert.equal(C.crsFromEpsg('23036').id, 'ED50/UTM36'); assert.equal(C.crsFromEpsg(5271).id, 'TUREF/TM33/Z');
  assert.equal(C.crsFromEpsg(99999), null); assert.equal(C.crsFromEpsg(null), null); assert.equal(C.crsOf('yok'), null);
  assert.equal(C.crsOf('TUREF/UTM36').epsg, null);
  assert.ok(Number.isNaN(C.toGeodetic('yok', 1, 2)[0]) && Number.isNaN(C.fromGeodetic('TUREF/TM33', 91, 33)[0]) && Number.isNaN(C.fromGeodetic('TUREF/TM33', 39, 120)[0]) && Number.isNaN(C.toGeodetic('TUREF/TM33', 9e6, 4e6)[0]));
});

test('tahmin: aday listesi verir, karar vermez', () => {
  const ids = (g) => g.candidates.map((c) => c.crs + (c.swapped ? '*' : ''));
  const tm = C.fromGeodetic('TUREF/TM33', 39.9, 32.8);
  const g = C.guessCrs([tm]);
  assert.equal(ids(g).filter((x) => /^TUREF\/TM\d+$/.test(x)).length, 7, 'öneksiz 3° değerde bütün dilimler aday kalır');
  assert.ok(ids(g).includes('ED50/TM33') && g.note && g.candidates.every((c) => c.reasons.length));
  const pre = C.guessCrs([C.fromGeodetic('TUREF/TM33/Z', 39.9, 32.8)]);
  assert.deepEqual(ids(pre).sort(), ['ED50/TM33/Z', 'TUREF/TM33/Z']);
  assert.ok(ids(C.guessCrs([[tm[1], tm[0]]])).every((x) => x.endsWith('*')), 'ters eksen bildirilir');
  assert.ok(ids(C.guessCrs([tm], { near: { lat: 39.9, lon: 32.8 } })).every((x) => /33|36/.test(x)));
  assert.deepEqual(ids(C.guessCrs([[29, 41]])), ['TUREF', 'ED50', 'WGS84']);
  assert.ok(ids(C.guessCrs([[38, 37]])).includes('WGS84*'), 'iki sıra da olanaklıysa ikisi de aday');
  assert.deepEqual(ids(C.guessCrs([C.webMercator.forward(39, 33)])), ['WEBMERC']);
  for (const bad of [[], null, [[1, 1]], [[NaN, 2]]]) { const q = C.guessCrs(bad); assert.equal(q.candidates.length, 0); assert.ok(q.note); }
});

test('hız: 100 000 nokta gidiş dönüş bir saniyenin altında', () => {
  const P = C.projectionOf('TUREF/TM30'), t0 = performance.now();
  let s = 0;
  for (let i = 0; i < 100000; i++) { const g = P.inverse(400000 + i, 4300000 + i); s += P.forward(g[0], g[1])[0]; }
  const ms = performance.now() - t0;
  assert.ok(ms < 1000 && s > 0, `${ms} ms`);
});
