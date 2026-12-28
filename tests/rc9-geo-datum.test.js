// rc.9 datum dönüşümü: parametresiz kaydırma yok; işaret kuralı, tam ters, en küçük kareler, uyumsuz nokta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/geo/datum.js';
import * as C from '../src/geo/crs.js';

const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (sınır ${tol})`);
// Uydurma parametreler: gerçek bir dönüşüm DEĞİLDİR, yalnız sınama içindir
const PV = { from: 'ED50', to: 'TUREF', dx: -50, dy: -60, dz: -70, rx: 0.4, ry: -0.3, rz: 0.9, s: 1.5, convention: 'position-vector' };
const shift = D.makeShift7(PV).shift;
function rng(seed) { let s = seed; const u = () => { s = (s * 1103515245 + 12345) % 2147483648; return (s + 0.5) / 2147483648; }; return { u, g: () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()) }; }

test('parametre yoksa sonuç yok; sessiz kaydırma yok', () => {
  for (const [a, b] of [['ED50/TM33', 'TUREF/TM33'], ['TUREF', 'ED50'], ['WGS84', 'ED50/UTM36']]) {
    const r = D.transformPoints([[500000, 4300000]], a, b);
    assert.deepEqual(r, { ok: false, problem: 'dönüşüm parametresi yok' });
  }
  assert.equal(D.transformPoints([[1, 1]], 'ED50', 'TUREF', { shift: {} }).ok, false);
  assert.equal(D.transformPoints([[1, 1]], 'yok', 'TUREF').ok, false);
});

test('kullanıcı parametreleri: eksik, yönsüz ve işaret kuralı verilmemiş girdi reddedilir', () => {
  const bad = (p) => { const r = D.makeShift7({ ...PV, ...p }); assert.equal(r.ok, false); return r.problem; };
  assert.match(bad({ s: undefined }), /: s$/); assert.match(bad({ dx: '12' }), /dx/); assert.match(bad({ rz: NaN }), /rz/);
  assert.match(bad({ convention: undefined }), /işaret kuralı/); bad({ from: undefined }); bad({ to: 'ED50' }); bad({ from: 'WGS84' });
  assert.equal(D.makeShift7().ok, false);
  const three = D.makeShift7({ from: 'ED50', to: 'WGS84', dx: 1, dy: 2, dz: 3 });
  assert.equal(three.ok && three.shift.count, 3); assert.deepEqual(D.geocentricMapper(three.shift)([10, 20, 30]), [11, 22, 33]);
});

test('iki işaret kuralı: ters işaretli dönüklük aynı sonucu verir', () => {
  const cf = D.makeShift7({ ...PV, rx: -0.4, ry: 0.3, rz: -0.9, convention: 'coordinate-frame' }).shift;
  assert.deepEqual(cf, shift);
  const back = D.shiftParameters(shift, 'coordinate-frame');
  near(back.rz, -0.9, 1e-12); near(back.s, 1.5, 1e-9); assert.equal(back.dx, -50);
});

// BELLEKTEN: IOGP Guidance Note 7-2, WGS 72 → WGS 84 örneği (dz = 4,5 m, rz = 0,554″, 0,219 ppm)
test('yayımlanmış örnek: IOGP Guidance Note 7-2, position vector', () => {
  const s = D.makeShift7({ from: 'ED50', to: 'WGS84', dx: 0, dy: 0, dz: 4.5, rx: 0, ry: 0, rz: 0.554, s: 0.219, convention: 'position-vector' }).shift; // sistem adları yalnız yer tutucu
  const q = D.geocentricMapper(s)([3657660.66, 255768.55, 5201382.11]);
  near(q[0], 3657660.78, 0.01); near(q[1], 255778.43, 0.01); near(q[2], 5201387.75, 0.01);
});

test('7 parametre: gidiş dönüş, yükseklik, WGS84 notu, izdüşüm değişimi', () => {
  const pts = [[498000, 4290000, 950], [561234.5, 4400123.4, 12]];
  const f = D.transformPoints(pts, 'ED50/TM33', 'TUREF/TM33', { shift });
  assert.ok(f.ok); assert.ok(Math.hypot(f.points[0][0] - pts[0][0], f.points[0][1] - pts[0][1]) > 5);
  const b = D.transformPoints(f.points, 'TUREF/TM33', 'ED50/TM33', { shift });
  pts.forEach((p, i) => p.forEach((v, k) => near(b.points[i][k], v, 1e-6)));
  const flat = D.transformPoints([[498000, 4290000]], 'ED50/TM33', 'WGS84/UTM36', { shift });
  assert.equal(flat.points[0].length, 2); assert.equal(flat.notes.length, 2, 'yükseklik ve WGS84 notu');
  const same = D.transformPoints([[33, 39]], 'TUREF', 'TUREF/UTM36'); assert.deepEqual(same.notes, []);
  assert.equal(D.transformPoints([[33, 39], [200, 39]], 'TUREF', 'TUREF/TM33').ok, false, 'dilim dışı nokta sessizce geçmez');
});

const net = [[455000, 4381000], [462000, 4379500], [458500, 4390200], [451300, 4388000], [466100, 4386400], [459000, 4384000], [453900, 4376800]];
const helmert = (p, { a, b, x, y }) => { const u = p[0] - 458000, v = p[1] - 4383000; return [x + a * u - b * v, y + b * u + a * v]; };
const H = { a: 1.0000021, b: -0.0000184, x: 457954.12, y: 4382812.87 };

test('düzlem benzerlik: bilinen dönüşüm geri bulunur, ters yön, kapsam dışı uyarısı', () => {
  const pairs = net.map((p, i) => ({ name: `P${i}`, from: p, to: helmert(p, H) }));
  const f = D.fitPlanar(pairs, { from: 'ED50/TM33', to: 'TUREF/TM33' });
  assert.ok(f.ok); near(f.shift.a, H.a, 1e-12); near(f.shift.b, H.b, 1e-12); near(f.rms, 0, 1e-8); assert.equal(f.dof, 10); assert.equal(f.outlier, null);
  near(f.scalePpm, 2.1, 0.001); near(f.rotationSec, -0.0000184 * 206264.806, 1e-4);
  const p = [457000.25, 4382000.75], r = D.transformPoints([p], 'ED50/TM33', 'TUREF/TM33', f), e = helmert(p, H);
  near(r.points[0][0], e[0], 1e-8); near(r.points[0][1], e[1], 1e-8); assert.deepEqual(r.notes, []);
  const b = D.transformPoints(r.points, 'TUREF/TM33', 'ED50/TM33', f); near(b.points[0][0], p[0], 1e-8); near(b.points[0][1], p[1], 1e-8);
  assert.equal(D.transformPoints([[600000, 4382000]], 'ED50/TM33', 'TUREF/TM33', f).notes.length, 1);
});

test('düzlem benzerlik: genel normal denklem çözümüyle aynı (ikinci yöntem)', () => {
  const R = rng(7), pairs = net.map((p) => { const q = helmert(p, H); return { from: p, to: [q[0] + 0.02 * R.g(), q[1] + 0.02 * R.g()] }; });
  const f = D.fitPlanar(pairs, { from: 'ED50/TM33', to: 'TUREF/TM33' });
  // 4x4 normal denklem, Gauss-Jordan; koordinatlar sabit bir noktadan ölçülür
  const A = [], L = [];
  for (const { from: p, to: q } of pairs) { const u = p[0] - 458000, v = p[1] - 4383000; A.push([u, -v, 1, 0], [v, u, 0, 1]); L.push(q[0] - 457954, q[1] - 4382812); }
  const N = [0, 1, 2, 3].map((i) => [...[0, 1, 2, 3].map((j) => A.reduce((s, r) => s + r[i] * r[j], 0)), A.reduce((s, r, k) => s + r[i] * L[k], 0)]);
  for (let i = 0; i < 4; i++) { const d = N[i][i]; N[i] = N[i].map((v) => v / d); for (let j = 0; j < 4; j++) if (j !== i) { const m = N[j][i]; N[j] = N[j].map((v, c) => v - m * N[i][c]); } }
  const X = N.map((r) => r[4]);
  near(f.shift.a, X[0], 1e-12); near(f.shift.b, X[1], 1e-12);
  const vv = A.reduce((s, r, k) => s + (L[k] - r.reduce((q, c, i) => q + c * X[i], 0)) ** 2, 0);
  near(f.rms, Math.sqrt(vv / 7), 1e-8); near(f.s0, Math.sqrt(vv / 10), 1e-8);
});

test('uyumsuz nokta bulunur; yetersiz fazla ölçü açıkça söylenir', () => {
  const R = rng(3), make = (n, badAt) => net.slice(0, n).map((p, i) => { const q = helmert(p, H); return { name: `N${i + 1}`, from: p, to: [q[0] + 0.01 * R.g() + (i === badAt ? 0.6 : 0), q[1] + 0.01 * R.g()] }; });
  const o = { from: 'ED50/TM33', to: 'TUREF/TM33' };
  const f = D.fitPlanar(make(7, 4), o);
  assert.equal(f.outlier.index, 4); assert.equal(f.outlier.name, 'N5'); near(f.outlier.deviation, 0.6, 0.08); assert.ok(f.notes.some((s) => s.includes('N5')));
  const two = D.fitPlanar(make(2), o); assert.equal(two.dof, 0); assert.equal(two.s0, null); assert.equal(two.notes.length, 1);
  const three = D.fitPlanar(make(3, 1), o); assert.equal(three.outlier, null); assert.equal(three.notes.length, 1);
  assert.equal(D.fitPlanar(make(1), o).ok, false); assert.equal(D.fitPlanar([make(1)[0], make(1)[0]], o).ok, false);
  assert.equal(D.fitPlanar(make(3), { from: 'TUREF/TM30', to: 'TUREF/TM33' }).ok, false);
  assert.match(D.fitPlanar([...make(3), { from: [1], to: [2, 3] }], o).problem, /^4\./);
  const swapped = make(4).map((p) => ({ ...p, to: [p.to[1], p.to[0]] })); assert.ok(D.fitPlanar(swapped, o).notes.some((s) => /eksen sırası/.test(s)));
});

test('F dağılımı: kapalı biçim ve sayısal integralle aynı', () => {
  for (const nu of [2, 5, 10]) for (const f of [0.3, 1, 7, 80]) near(D.fTail(f, 2, nu), (1 + 2 * f / nu) ** (-nu / 2), 1e-12);
  // d1 = 3, d2 = 8: yoğunluk f^(1/2) (1 + 3f/8)^(-11/2) ile orantılı; f = u²/(1−u)² değişkeniyle Simpson
  const dens = (f) => Math.sqrt(f) * (1 + 3 * f / 8) ** -5.5, w = (u) => dens((u / (1 - u)) ** 2) * 2 * u / (1 - u) ** 3;
  const simpson = (a, b, n = 20000) => { let s = 0; const h = (b - a) / n; for (let i = 0; i <= n; i++) s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * w(a + i * h); return s * h / 3; };
  const u = Math.sqrt(4) / (1 + Math.sqrt(4)), all = simpson(0, 1 - 1e-6);
  near(D.fTail(4, 3, 8), simpson(u, 1 - 1e-6) / all, 1e-7);
});

const geoNet = [[32.1, 39.2, 900], [33.9, 39.4, 1200], [33.0, 40.6, 700], [31.8, 40.1, 1500], [33.6, 38.7, 1000], [32.7, 39.8, 850], [34.2, 40.2, 400]];
const geoPairs = (R, sigma, badAt = -1, n = 7) => geoNet.slice(0, n).map((p, i) => {
  const q = D.transformPoints([p], 'ED50', 'TUREF', { shift }).points[0], k = 111000;
  return { name: `G${i + 1}`, from: p, to: [q[0] + (sigma * R.g()) / (k * Math.cos(q[1] * Math.PI / 180)), q[1] + (sigma * R.g()) / k + (i === badAt ? 0.8 / k : 0), q[2] + sigma * R.g()] };
});

test('7 parametre uydurma: bilinen parametreler geri bulunur; artıklar ve uyumsuz nokta', () => {
  const o = { from: 'ED50', to: 'TUREF' }, f = D.fitGeocentric(geoPairs(rng(1), 0), o);
  assert.ok(f.ok); const p = D.shiftParameters(f.shift);
  for (const [k, tol] of [['dx', 1e-3], ['dy', 1e-3], ['dz', 1e-3], ['rx', 1e-5], ['ry', 1e-5], ['rz', 1e-5], ['s', 1e-4]]) near(p[k], PV[k], tol, k);
  near(f.rms, 0, 1e-6); assert.equal(f.dof, 14); assert.equal(f.outlier, null);
  const g = D.fitGeocentric(geoPairs(rng(9), 0.01, 2), o);
  assert.equal(g.outlier.name, 'G3'); near(g.outlier.deviation, 0.8, 0.15);
  for (const r of g.residuals) near(Math.hypot(r.ve, r.vn, r.vu), r.v, 1e-9);
  const big = g.residuals[2]; assert.ok(Math.abs(big.vn) > 5 * Math.abs(big.ve), 'kuzey yönündeki hata kuzey artığında görünür');
  // düzlem koordinatlı ortak noktalarla aynı sonuç
  const tm = geoPairs(rng(9), 0.01, 2).map((q) => ({ name: q.name, from: [...C.fromGeodetic('ED50/TM33', q.from[1], q.from[0]), q.from[2]], to: [...C.fromGeodetic('TUREF/TM33', q.to[1], q.to[0]), q.to[2]] }));
  near(D.fitGeocentric(tm, { from: 'ED50/TM33', to: 'TUREF/TM33' }).rms, g.rms, 1e-6);
});
test('7 parametre uydurma: yüksekliksiz, az ve tek doğru üzerindeki noktalar reddedilir', () => {
  const o = { from: 'ED50', to: 'TUREF' }, p = geoPairs(rng(1), 0);
  assert.equal(D.fitGeocentric(p.slice(0, 2), o).ok, false);
  assert.match(D.fitGeocentric(p.map((q, i) => (i === 1 ? { from: q.from.slice(0, 2), to: q.to } : q)), o).problem, /^2\./);
  const X = [0, 1, 2, 3].map((i) => { const g = C.geocentricToGeodetic(C.ELLIPSOIDS.INTL1924, 4e6 + 1000 * i, 2.6e6 + 500 * i, 4e6 - 300 * i); const v = [g.lon, g.lat, g.h]; return { from: v, to: v }; });
  assert.match(D.fitGeocentric(X, o).problem, /tek doğru/);
  assert.equal(D.fitGeocentric(p.slice(0, 3), o).outlier, null);
});

test('yanlış alarm oranı: yalnız gürültülü 400 ağda bildirim yaklaşık %1', () => {
  const R = rng(20261228);
  let a = 0, b = 0;
  for (let i = 0; i < 400; i++) {
    const pairs = net.map((p) => { const q = helmert(p, H); return { from: p, to: [q[0] + 0.05 * R.g(), q[1] + 0.05 * R.g()] }; });
    if (D.fitPlanar(pairs, { from: 'ED50/TM33', to: 'TUREF/TM33' }).outlier) a++;
    if (D.fitGeocentric(geoPairs(R, 0.05), { from: 'ED50', to: 'TUREF' }).outlier) b++;
  }
  assert.ok(a <= 12 && b <= 12, `düzlem ${a}, yer merkezli ${b} / 400`);
});

test('hız: 100 000 nokta ED50 → TUREF bir saniyenin altında', () => {
  const pts = Array.from({ length: 100000 }, (_, i) => [450000 + i, 4300000 + i, 900]), t0 = performance.now();
  assert.ok(D.transformPoints(pts, 'ED50/TM33', 'TUREF/TM33', { shift }).ok);
  const ms = performance.now() - t0; assert.ok(ms < 1000, `${ms} ms`);
});
