// Arazi yüzeyi (src/pv/terrain.js, docs/features/pvterrain.md): kot, kapsama, güzergâh, ufuk ve yüz kaynaklı üçgen ağı; elle hesaplanmış değerler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG, buildTin, makeTin, tinToFrame, zAt, triAt, groundUnder, drape, horizonTan, tinStats, suggestMaxEdge, orient2d, incircle, outliers } from '../src/pv/terrain.js';
import { arrayFrame } from '../src/pv/layout.js';
import { tablePlane, planePoint } from '../src/pv/tableplane.js';

const R2D = 180 / Math.PI, yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const rasgele = (r = 1) => () => (r = (r * 48271) % 2147483647) / 2147483647;
/** Izgara ağı: xs × ys köşe, z = f(x, y); oyna: iç köşelerin rastgele kayması; ters: üçgenlerin yarısı saat yönünde verilir */
function ag(xs, ys, f, { yer = [0, 0, 0], oyna = 0, flag, r = rasgele() } = {}) {
  const X = [], Y = [], Z = [], T = [], ny = ys.length;
  xs.forEach((x0, i) => ys.forEach((y0, j) => {
    const ic = i > 0 && j > 0 && i < xs.length - 1 && j < ny - 1, x = x0 + (ic ? (r() - 0.5) * oyna : 0), y = y0 + (ic ? (r() - 0.5) * oyna : 0);
    X.push(x); Y.push(y); Z.push(f(x, y) + yer[2]);
    if (i && j) { const a = (i - 1) * ny + j - 1, b = a + ny, c = b + 1, d = a + 1; if ((i + j) % 2) T.push(a, b, c, a, d, c); else T.push(a, b, d, b, d, c); }
  }));
  return makeTin(X, Y, Z, T, { org: [yer[0], yer[1]], flag });
}
const dizi = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
/** Yavaş ama açık denetim: bütün üçgenlere bakar */
function kaba(tin, x, y) {
  const px = x - tin.org[0], py = y - tin.org[1];
  for (let t = 0; t < tin.tri.length / 3; t++) {
    const [a, b, c] = tin.tri.subarray(3 * t, 3 * t + 3), { X, Y, Z } = tin, d = (X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]);
    const u = ((px - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (py - Y[a])) / d, v = ((X[b] - X[a]) * (py - Y[a]) - (px - X[a]) * (Y[b] - Y[a])) / d;
    if (u >= -1e-12 && v >= -1e-12 && u + v <= 1 + 1e-12) return Z[a] + u * (Z[b] - Z[a]) + v * (Z[c] - Z[a]);
  }
  return NaN;
}

test('tek üçgen: kot, eğim, bakı', () => {
  for (const tri of [[0, 1, 2], [0, 2, 1]]) {
    const T = makeTin([0, 10, 0], [0, 0, 10], [100, 101, 102], tri);
    yakin(zAt(T, 3, 4), 101.1, 1e-12);
    const gx = zAt(T, 1, 0) - zAt(T, 0, 0), gy = zAt(T, 0, 1) - zAt(T, 0, 0);
    yakin(gx, 0.1, 1e-12); yakin(gy, 0.2, 1e-12);
    yakin((Math.atan2(-gx, -gy) * R2D + 360) % 360, 206.565, 1e-3);
    yakin(tinStats(T).max, 22.361, 1e-3); yakin(tinStats(T).area, 50, 1e-12);
    for (const [x, y] of [[0, 0], [10, 0], [0, 10], [5, 5], [5, 0]]) assert.equal(triAt(T, x, y), 0, 'köşe ve kenar içeridedir');
    for (const [x, y] of [[5.001, 5], [-0.001, 5], [50, 50], [NaN, 1], [1, Infinity]]) { assert.ok(Number.isNaN(zAt(T, x, y))); assert.equal(triAt(T, x, y), -1); }
  }
});

test('kot: hücre araması bütün üçgenlere bakmakla aynı; uzaktaki tek yüz aramayı bozmaz', () => {
  const r = rasgele(7), f = (x, y) => 950 + 0.06 * y + 3 * Math.sin(x / 9) * Math.cos(y / 7), T = ag(dizi(0, 80, 20), dizi(0, 60, 15), f, { oyna: 3, yer: [482000, 4420000, 0] });
  for (let i = 0; i < 3000; i++) {
    const x = 482000 - 5 + r() * 90, y = 4420000 - 5 + r() * 70, a = zAt(T, x, y), b = kaba(T, x, y);
    if (Number.isNaN(b)) assert.ok(Number.isNaN(a), `${x} ${y}`); else yakin(a, b, 1e-6);
  }
  // 4.400 km ötede yanlış bir yüz
  const X = [...T.X, -482000, -481990, -482000], Y = [...T.Y, -4420000, -4420000, -4419990], n = T.X.length, U = makeTin(X, Y, [...T.Z, 5, 5, 5], [...T.tri, n, n + 1, n + 2], { org: T.org });
  for (let i = 0; i < 300; i++) { const x = 482000 + r() * 80, y = 4420000 + r() * 60; assert.equal(zAt(U, x, y), zAt(T, x, y)); }
  assert.equal(zAt(U, 2, 2), 5);
  let enCok = 0;
  for (let c = 0; c + 1 < U.grid.start.length; c++) enCok = Math.max(enCok, U.grid.start[c + 1] - U.grid.start[c]);
  assert.ok(enCok < 60, `bir hücrede ${enCok} üçgen`);
});

test('kullanılamaz (uzun kenarlı) üçgen: kot yok, kapsama yok, güzergâhta boşluk, ufukta yok; ortak kenar kullanılabilir', () => {
  const T = ag([0, 10, 20], [0, 10], (x) => x, { flag: [0, 0, FLAG.long, FLAG.long | FLAG.flat] });
  yakin(zAt(T, 5, 5), 5, 1e-12); yakin(zAt(T, 10, 4), 10, 1e-9); assert.ok(Number.isNaN(zAt(T, 15, 5)));
  assert.ok(T.flag[triAt(T, 15, 5)] & FLAG.long, 'neden bilinsin diye numara döner');
  const g = groundUnder(T, [[5, 2], [15, 2], [15, 8], [5, 8]], 0, 0);
  yakin(g.cover, 0.5, 1e-12); yakin(g.max, 10, 1e-12); assert.ok(g.flags & FLAG.long);
  const d = drape(T, [[0, 5], [20, 5]]);
  yakin(d.gap, 10, 1e-6); yakin(d.plan, 20, 1e-12); yakin(d.len, 10 * Math.SQRT2 + 10, 1e-6);
  yakin(horizonTan(T, 0, 5, 0, 1, 0), 1, 1e-8);
  assert.equal(horizonTan(T, 12, 5, 0, 1, 0), -Infinity);
  const s = tinStats(T);
  assert.equal(s.m, 4); assert.equal(s.longN, 2); yakin(s.longPct, 50, 1e-9); yakin(s.area, 100, 1e-9); assert.equal(s.zMax, 10);
});

test('masa altı: düzlem zeminde kesin en büyük, tepe ve kırık masa kenarında yakalanır, yarım kapsama yarım yazılır', () => {
  const T = ag(dizi(-20, 40, 12), dizi(-20, 40, 12), (x, y) => 100 + 0.05 * x - 0.1 * y, { oyna: 3 }), q = [[1, 2], [11, 2], [10.8, 5.6], [0.8, 5.6]];
  for (const Q of [q, [...q].reverse()]) {
    const g = groundUnder(T, Q, 0.05, -0.1), [x0, y0] = Q[0];
    yakin(g.cover, 1, 1e-12); yakin(g.max, 100 + 0.05 * x0 - 0.1 * y0, 1e-11); yakin(g.gMax, Math.hypot(0.05, 0.1), 1e-10); assert.equal(g.flags, 0);
    const h = groundUnder(T, Q, 0, 0); yakin(h.max, 100 + 0.55 - 0.2, 1e-11); // en yüksek köşe (11, 2)
  }
  // masanın ortasında 0,7 m tümsek: köşelere bakmak kaçırır
  const S = makeTin([-10, 10, 10, -10, 0], [-10, -10, 10, 10, 0], [0, 0, 0, 0, 0.7], [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);
  yakin(groundUnder(S, [[-5, -2], [5, -2], [5, 2], [-5, 2]], 0, 0).max, 0.7, 1e-15);
  // sırt masa kenarını keser: y = 0 sırtı, masa y 0…4 (en büyük kenarda), eğim düşülünce de
  const K = makeTin([-10, 10, -10, 10, -10, 10], [-10, -10, 0, 0, 10, 10], [0, 0, 1, 1, 0, 0], [0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4]);
  yakin(groundUnder(K, [[-3, -1], [3, -1], [3, 3], [-3, 3]], 0, 0.05).max, 1 - 0.05, 1e-12);
  // arazi kenarı
  yakin(groundUnder(S, [[8, 0], [12, 0], [12, 4], [8, 4]], 0, 0).cover, 0.5, 1e-12);
  yakin(groundUnder(S, [[-10, -10], [10, -10], [10, 10], [-10, 10]], 0, 0).cover, 1, 1e-12, 'arazi kenarına tam değen masa');
  const yok = groundUnder(S, [[20, 0], [24, 0], [24, 4], [20, 4]], 0, 0);
  assert.equal(yok.cover, 0); assert.ok(Number.isNaN(yok.max) && Number.isNaN(yok.gMax), 'veri yoksa sayı yok');
  for (const k of [[[0, 0], [1, 0], [1, 0], [0, 0]], [[0, 0], [NaN, 0], [1, 1], [0, 1]], []]) { const g = groundUnder(S, k, 0, 0); assert.equal(g.cover, 0); assert.ok(Number.isNaN(g.max)); }
  assert.ok(Number.isNaN(groundUnder(S, q, NaN, 0).max));
});

test('masa altı: dalgalı zeminde sık örneklemeden küçük değil, ondan yalnız örnek aralığı kadar büyük; düz üçgen bildirilir', () => {
  const r = rasgele(3), f = (x, y) => 5 + Math.sin(x / 3) + Math.cos(y / 4), fl = new Uint8Array(2 * 20 * 20).fill(FLAG.flat), A = ag(dizi(0, 60, 20), dizi(0, 60, 20), f, { oyna: 2 }), B = ag(dizi(0, 60, 20), dizi(0, 60, 20), f, { flag: fl });
  for (let k = 0; k < 40; k++) {
    const m = tablePlane({ u0: 5 + r() * 40, v0: 5 + r() * 40, z0: 0, W: 10, L: 4, beta: 25, tau: (r() - 0.5) * 12 }), Q = [[0, 0], [10, 0], [10, 4], [0, 4]].map(([s, t]) => planePoint(m, s, t)), g = groundUnder(A, Q, m.pu, m.pv);
    let mx = -Infinity;
    for (let i = 0; i <= 100; i++) for (let j = 0; j <= 40; j++) { const p = planePoint(m, i / 10, j / 10); mx = Math.max(mx, zAt(A, p[0], p[1]) - m.pu * (p[0] - m.u0) - m.pv * (p[1] - m.v0)); }
    yakin(g.cover, 1, 1e-9); assert.ok(g.max >= mx - 1e-9 && g.max <= mx + 0.1, `${g.max} ${mx}`);
  }
  assert.equal(groundUnder(B, [[1, 1], [9, 1], [9, 4], [1, 4]], 0, 0).flags, FLAG.flat);
});

test('arazi üzerindeki boy: %10 çıkış ve %20 iniş, dikdörtgen çevre, ters yön, kenar boyunca, boşluk', () => {
  const f = (x) => (x <= 60 ? 0.1 * x : 6 - 0.2 * (x - 60)), T = ag([0, 13, 60, 71, 100], [-5, 0, 6], f), yol = [[0, 1], [100, 1]];
  const d = drape(T, yol);
  yakin(d.len, 101.091, 5e-4); yakin(d.len, 60 * Math.hypot(1, 0.1) + 40 * Math.hypot(1, 0.2), 1e-6); assert.equal(d.plan, 100); assert.equal(d.gap, 0);
  assert.deepEqual([d.pts[0], d.pts.at(-1)].map((p) => p.slice(0, 2)), yol); yakin(d.pts[0][2], 0, 1e-9); yakin(d.pts.at(-1)[2], -2, 1e-9);
  assert.ok(d.pts.some((p) => Math.abs(p[0] - 60) < 1e-6 && Math.abs(p[2] - 6) < 1e-6), 'kırık noktasından geçer');
  yakin(drape(T, [...yol].reverse()).len, d.len, 1e-9);
  yakin(drape(T, [[0, 0], [100, 0]]).len, d.len, 1e-6, 'üçgen kenarı boyunca'); yakin(drape(T, [[0, 6], [100, 6]]).len, d.len, 1e-6, 'arazi kenarı boyunca');
  // 100 × 50 dikdörtgen, uzun kenarda %8: 2·100·√1,0064 + 100 = 300,639
  const D = ag(dizi(0, 100, 7), dizi(0, 50, 5), (x) => 0.08 * x, { oyna: 4 }), c = drape(D, [[0, 0], [100, 0], [100, 50], [0, 50], [0, 0]]);
  yakin(c.len, 300.639, 5e-4); assert.equal(c.plan, 300); assert.equal(c.gap, 0);
  // arazinin 3 m gerisinden başlar, 7 m ilerisinde biter
  const g = drape(T, [[-3, 1], [107, 1]]);
  yakin(g.gap, 10, 1e-6); yakin(g.len, d.len + 10, 1e-6); assert.ok(Number.isNaN(g.pts[0][2]) && Number.isNaN(g.pts.at(-1)[2]));
  const o = drape(T, [[0, 50], [30, 50]]); assert.equal(o.gap, 30); assert.equal(o.len, 30);
  assert.deepEqual(drape(T, []), { pts: [], plan: 0, len: 0, gap: 0 }); assert.equal(drape(T, [[10, 1]]).pts.length, 1); assert.equal(drape(T, [[10, 1], [10, 1]]).len, 0);
  const n = drape(T, [[0, 1], [NaN, 1]]); assert.ok(Number.isNaN(n.len) && Number.isNaN(n.plan) && Number.isNaN(n.gap), 'bozuk güzergâh 0 m sayılmaz');
  // istinat duvarı: x = 5'te 2 m basamak (düşey yüz alınmamış), boya eklenir
  const W = makeTin([0, 5, 5, 0, 5, 10, 10, 5], [0, 0, 5, 5, 0, 0, 5, 5], [0, 0, 0, 0, 2, 2, 2, 2], [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  yakin(drape(W, [[0, 2], [10, 2]]).len, 12, 1e-6);
});

test('ufuk: tepe, sırt, başlangıç uzaklığı; her üçgene bakmakla aynı', () => {
  // 100 m ötede 12 m tepe → 6,843°
  const T = ag([-10, 0, 90, 100, 110, 200], [-50, 0, 50], (x) => (x === 100 ? 12 : 0));
  yakin(Math.atan(horizonTan(T, 0, 3, 0, 1, 0)) * R2D, 6.843, 0.05);
  yakin(horizonTan(T, 0, 3, 0, 1, 0), 0.12, 1e-9); yakin(horizonTan(T, 0, 3, 0, 5, 0), 0.12, 1e-9, 'yön birim değilse birime çevrilir');
  yakin(horizonTan(T, 0, 3, 2, 1, 0), 0.1, 1e-9);
  yakin(horizonTan(T, 0, 3, 0, 1, 0, { from: 110 }), 0, 1e-12);
  yakin(horizonTan(T, 0, 3, 5, 1, 0, { from: 110 }), -5 / 200, 1e-9, 'alçakta kalan zemin eksi açı verir');
  assert.equal(horizonTan(T, 0, 3, 0, 1, 0, { from: 201 }), -Infinity); assert.equal(horizonTan(T, 300, 3, 0, 1, 0), -Infinity);
  yakin(horizonTan(T, 300, 3, 0, -1, 0), 0.06, 1e-9, 'gözlem noktası arazi dışında olabilir');
  assert.equal(horizonTan(T, 100, 3, 5, 1, 0), Infinity, 'zeminin altındaki nokta hiçbir yönü görmez');
  assert.ok(Number.isNaN(horizonTan(T, 0, 3, NaN, 1, 0)) && Number.isNaN(horizonTan(T, 0, 3, 0, 0, 0)));
  // 20 m önde 10 m sırt, göz 0,6 m: tan = 9,4 / 20
  yakin(horizonTan(ag([-50, 50], [-60, -21, -20, -19, 60], (x, y) => (y === -20 ? 10 : 0)), 0, 0, 0.6, 0, -1), 0.47, 1e-9);
  const r = rasgele(5), A = ag(dizi(0, 200, 25), dizi(0, 200, 25), (x, y) => 20 * Math.sin(x / 25) * Math.cos(y / 31), { oyna: 5 });
  for (let k = 0; k < 60; k++) {
    const x = r() * 200, y = r() * 200, z = zAt(A, x, y) + 0.6, a = r() * 7, dx = Math.cos(a), dy = Math.sin(a), h = horizonTan(A, x, y, z, dx, dy, { from: 4 });
    let mx = -Infinity;
    for (let s = 4; s < 290; s += 0.05) { const q = zAt(A, x + s * dx, y + s * dy); if (!Number.isNaN(q)) mx = Math.max(mx, (q - z) / s); }
    if (mx === -Infinity) continue;
    assert.ok(h >= mx - 1e-9 && h <= mx + 0.02, `${h} ${mx}`);
  }
});

test('dizi çerçevesi ve UTM kaydırması: aynı üçgenler, aynı kot, kapsama, boy ve ufuk (1e-6)', () => {
  const f = (x, y) => 5 + 0.08 * x - 0.03 * y + Math.sin(x / 8), yap = (yer) => ag(dizi(0, 60, 12), dizi(0, 50, 10), f, { oyna: 2, yer }), A = yap([0, 0, 0]), B = yap([500000, 4400000, 1000]);
  const F = arrayFrame(165, 127), C = tinToFrame(B, F);
  assert.deepEqual([...C.tri], [...B.tri]); assert.deepEqual([...C.Z], [...B.Z]); assert.deepEqual([...C.flag], [...B.flag]);
  const Q = [[20, 20], [29, 22], [28, 26], [19, 24]], w = (p) => [p[0] + 500000, p[1] + 4400000], yon = [0.6, 0.8], uv = F.toLocal(yon);
  const a = groundUnder(A, Q, 0, 0), b = groundUnder(B, Q.map(w), 0, 0), c = groundUnder(C, Q.map((p) => F.toLocal(w(p))), 0, 0);
  for (const g of [b, c]) { yakin(g.cover, a.cover, 1e-6); yakin(g.max - 1000, a.max, 1e-6); yakin(g.gMax, a.gMax, 1e-6); }
  yakin(zAt(B, ...w([31.3, 17.9])) - 1000, zAt(A, 31.3, 17.9), 1e-6); yakin(zAt(C, ...F.toLocal(w([31.3, 17.9]))) - 1000, zAt(A, 31.3, 17.9), 1e-6);
  const y = [[2, 3], [55, 30], [10, 48]], la = drape(A, y).len; yakin(drape(B, y.map(w)).len, la, 1e-6); yakin(drape(C, y.map((p) => F.toLocal(w(p)))).len, la, 1e-6);
  const h = horizonTan(A, 5, 5, 6, ...yon); yakin(horizonTan(B, ...w([5, 5]), 1006, ...yon), h, 1e-6); yakin(horizonTan(C, ...F.toLocal(w([5, 5])), 1006, ...uv), h, 1e-6);
  const s = tinStats(A), t = tinStats(B); for (const k of Object.keys(s)) yakin(t[k] - (/^z/.test(k) ? 1000 : 0), s[k], 1e-6, k);
  // arazinin dört köşesi döndürülmüş çerçevede de içeridedir
  for (const p of [[0, 0], [60, 0], [60, 50], [0, 50], [30, 0]]) assert.ok(triAt(C, ...F.toLocal(w(p))) >= 0, String(p));
});

test('özet: alan ağırlıklı eğim, düz ve uzun üçgen payı, ortanca kenar ve en uzun kenar önerisi', () => {
  // 0…30 düz, 30…40 %10, 40…50 %40; genişlik 10
  const f = (x) => (x <= 30 ? 0 : x <= 40 ? (x - 30) * 0.1 : 1 + (x - 40) * 0.4), T = ag([0, 30, 40, 50], [0, 10], f), s = tinStats(T);
  assert.equal(s.n, 8); assert.equal(s.m, 6); yakin(s.area, 500, 1e-9); assert.equal(s.zMin, 0); yakin(s.zMax, 5, 1e-12);
  yakin(s.p50, 0, 1e-9); yakin(s.p95, 40, 1e-9); yakin(s.max, 40, 1e-9); assert.equal(s.flatPct, 0); assert.equal(s.longN, 0);
  // eğriden gelen düz üçgenin %0'ı ölçüm değildir: eğim özetine girmez, payı ayrıca yazılır
  const U = ag([0, 30, 40, 50], [0, 10], f, { flag: [1, 1, 0, 0, 0, 0] }), u = tinStats(U);
  yakin(u.flatPct, 60, 1e-9); yakin(u.p50, 10, 1e-9); yakin(u.p95, 40, 1e-9);
  const H = tinStats(ag([0, 10], [0, 10], () => 5, { flag: [1, 1] })); assert.deepEqual([H.p50, H.p95, H.max, H.flatPct], [null, null, null, 100]);
  const L = tinStats(ag([0, 10], [0, 10], () => 5, { flag: [2, 2] })); assert.deepEqual([L.area, L.zMin, L.zMax, L.p50, L.longPct], [0, null, null, null, 100]);
  // kare ağda kenarların 2/3'ü 7 m, 1/3'ü köşegen: ortanca 7, öneri 5 × 7 = 35
  const K = ag(dizi(0, 70, 10), dizi(0, 70, 10), () => 0); yakin(tinStats(K).medEdge, 7, 1e-9); assert.equal(suggestMaxEdge(K), 35);
  assert.equal(suggestMaxEdge(ag(dizi(0, 123.4, 10), dizi(0, 123.4, 10), () => 0)), 62);
});

const yuz = (list, o = {}) => buildTin({ pts: Float64Array.from(list.flat(2)), kind: new Uint8Array(list.length * 3).fill(5), segs: new Int32Array(0), faces: Int32Array.from(list.flatMap((_, i) => [3 * i, 3 * i + 1, 3 * i + 2])) }, o);
const kume = (tin) => Array.from({ length: tin.tri.length / 3 }, (_, t) => [...tin.tri.subarray(3 * t, 3 * t + 3)].map((i) => [tin.X[i] + tin.org[0], tin.Y[i] + tin.org[1], tin.Z[i]].map((x) => x.toFixed(4)).join(' ')).sort().join('|')).sort();

test('yüz kaynağı: üçgenler aynen alınır, ortak köşeler birleşir, sıra sonucu değiştirmez', () => {
  const [a, b, c, d] = [[482000.123, 4420000.456, 950], [482010, 4420000, 951], [482010, 4420010, 953], [482000, 4420010, 952]], L = [[a, b, c], [a, c, d]], r = yuz(L);
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []); assert.deepEqual(r.issues, { dup: 0, conflicts: [], crossings: [], vertical: 0, overlap: 0 });
  assert.equal(r.tin.X.length, 4); assert.deepEqual(r.tin.org, [482000, 4420000]); assert.deepEqual([...r.tin.flag], [0, 0]);
  assert.deepEqual(kume(r.tin), L.map((t) => t.map((p) => p.map((x) => x.toFixed(4)).join(' ')).sort().join('|')).sort());
  assert.deepEqual(kume(yuz([[d, c, a], [c, b, a]]).tin), kume(r.tin));
  yakin(zAt(r.tin, 482010, 4420005), 952, 1e-6);
  // 4 mm'lik çizim aralığı kapanır ve sayılır
  const q = yuz([[a, b, c], [[a[0] + 0.004, a[1], 950.003], c, d]]); assert.equal(q.issues.dup, 1); assert.equal(q.tin.X.length, 4);
  // en uzun kenar sınırı yüz kaynağında uygulanmaz
  assert.deepEqual([...yuz(L, { maxEdge: 1 }).tin.flag], [0, 0]);
});

test('yüz kaynağı: düşey ve üst üste yüz sayılır, aynı yerde farklı kot bildirilir, karar verilince uygulanır', () => {
  const kare = (x, z) => [[[x, 0, z], [x + 10, 0, z], [x + 10, 10, z]], [[x, 0, z], [x + 10, 10, z], [x, 10, z]]], duvar = [[[10, 0, 0], [10, 10, 0], [10, 10, 2]], [[10, 0, 0], [10, 10, 2], [10, 0, 2]]];
  const r = yuz([...kare(0, 0), ...duvar, ...kare(10, 2)]);
  assert.equal(r.ok, true); assert.equal(r.issues.vertical, 2); assert.equal(r.issues.overlap, 0); assert.equal(r.tin.tri.length / 3, 4);
  assert.equal(r.issues.conflicts.length, 2); assert.deepEqual(r.issues.conflicts.map((c) => [c.x, c.y, c.z]), [[10, 0, [0, 2]], [10, 10, [0, 2]]]); assert.ok(r.issues.conflicts.every((c) => c.i.length === 2));
  for (const [rule, z] of [['mean', 1], ['max', 2], ['min', 0]]) { const q = yuz([...kare(0, 0), ...duvar, ...kare(10, 2)], { dupRule: rule }); yakin(zAt(q.tin, 10, 5), z, 1e-9, rule); assert.equal(q.issues.conflicts.length, 2, 'karar verilse de listede kalır'); assert.equal(q.issues.vertical, 2); }
  const o = yuz([...kare(0, 0), ...kare(5, 1)]); assert.equal(o.ok, true); assert.ok(o.issues.overlap >= 1);
  assert.equal(yuz([...kare(0, 0), kare(0, 0)[0]]).issues.overlap, 1, 'iki kez çizilmiş yüz');
  assert.equal(yuz([...kare(0, 0), ...kare(10, 0), ...kare(20, 0)]).issues.overlap, 0);
  // T birleşimi: komşu yüzün kenarı ikiye bölünmüş, üst üste değil
  assert.equal(yuz([...kare(0, 0), [[10, 0, 0], [20, 0, 0], [10, 5, 0]], [[10, 5, 0], [20, 0, 0], [10, 10, 0]]]).issues.overlap, 0);
});

test('yüz kaynağı: karışık, boş, bozuk ve hepsi düşey kaynakta yüzey kurulmaz', () => {
  const pts = Float64Array.from([0, 0, 0, 10, 0, 0, 0, 10, 0, 5, 5, 5]), f = Int32Array.from([0, 1, 2]), bos = new Int32Array(0);
  const red = (r, re) => { assert.equal(r.ok, false); assert.equal(r.tin, null); assert.equal(r.errors.length, 1); assert.match(r.errors[0], re); assert.ok(r.issues); };
  red(buildTin({ pts, kind: Uint8Array.from([5, 5, 5, 1]), segs: bos, faces: f }), /hem yüzey hem nokta/);
  red(buildTin({ pts, kind: Uint8Array.from([5, 5, 5, 5]), segs: Int32Array.from([0, 1]), faces: f }), /hem yüzey hem nokta/);
  red(buildTin({ pts: new Float64Array(0), kind: new Uint8Array(0), segs: bos, faces: bos }), /yok/);
  red(yuz([[[0, 0, 0], [10, 0, NaN], [0, 10, 0]]]), /geçersiz/);
  red(buildTin({ pts, kind: new Uint8Array(4).fill(5), segs: bos, faces: Int32Array.from([0, 1, 9]) }), /geçersiz/);
  red(yuz([[[0, 0, 0], [10, 0, 0], [10, 0, 5]]]), /düşey/);
});

// ---------------- nokta, eğri ve kırık hattan üçgenleme ----------------
const TUR = { point: 1, contour: 2, brk: 3, text: 4, face: 5 };
/** P: [x, y, z, tür?]; S: nokta çiftleri */
const nokta = (P, S = [], o = {}) => buildTin({ pts: Float64Array.from(P.flatMap((p) => p.slice(0, 3))), kind: Uint8Array.from(P, (p) => p[3] ?? TUR.point), segs: Int32Array.from(S.flat()), faces: new Int32Array(0) }, o);
const karistir = (a, r) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const izgara = (x) => BigInt(Math.round(x * 1e4));
const yon = (T, a, b, c) => { const [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap((i) => [izgara(T.X[i]), izgara(T.Y[i])]), d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); return d > 0n ? 1 : d < 0n ? -1 : 0; };
const cember = (T, a, b, c, d) => {
  const [p, q, r] = [a, b, c].map((i) => { const x = izgara(T.X[i]) - izgara(T.X[d]), y = izgara(T.Y[i]) - izgara(T.Y[d]); return [x, y, x * x + y * y]; });
  const v = p[2] * (q[0] * r[1] - r[0] * q[1]) + q[2] * (r[0] * p[1] - p[0] * r[1]) + r[2] * (p[0] * q[1] - q[0] * p[1]);
  return v > 0n ? 1 : v < 0n ? -1 : 0;
};
/** Bağımsız denetim: üçgenler ters değil, alanları kabuğu tam doldurur, kısıt olmayan her kenar Delaunay koşulunu sağlar. Kenar haritasını verir */
function denetle(T, serbest = () => true) {
  const m = T.tri.length / 3, E = new Map();
  let alan = 0n;
  for (let k = 0; k < m; k++) for (let e = 0; e < 3; e++) {
    const [a, b, c] = [0, 1, 2].map((i) => T.tri[3 * k + ((e + i) % 3)]);
    if (!e) { assert.equal(yon(T, a, b, c), 1); alan += (izgara(T.X[b]) - izgara(T.X[a])) * (izgara(T.Y[c]) - izgara(T.Y[a])) - (izgara(T.Y[b]) - izgara(T.Y[a])) * (izgara(T.X[c]) - izgara(T.X[a])); }
    assert.ok(!E.has(`${a},${b}`), 'bir kenarın bir yanında tek üçgen'); E.set(`${a},${b}`, c);
  }
  const s = [...T.X.keys()].sort((a, b) => T.X[a] - T.X[b] || T.Y[a] - T.Y[b]), yari = (l) => { const h = []; for (const p of l) { while (h.length > 1 && yon(T, h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } return h.slice(0, -1); }, H = [...yari(s), ...yari(s.reverse())];
  let kabuk = 0n;
  H.forEach((a, i) => { const b = H[(i + 1) % H.length]; kabuk += izgara(T.X[a]) * izgara(T.Y[b]) - izgara(T.X[b]) * izgara(T.Y[a]); });
  assert.equal(alan, kabuk, 'üçgenlerin alanı kabuğun alanıdır');
  for (const [k, c] of E) {
    const [a, b] = k.split(',').map(Number), d = E.get(`${b},${a}`);
    if (d === undefined || a > b || !serbest(a, b)) continue;
    const q = cember(T, a, b, c, d), kucuk = [a, b, c, d].sort((i, j) => T.X[i] - T.X[j] || T.Y[i] - T.Y[j])[0];
    assert.ok(q < 0 || (q === 0 && (kucuk === a || kucuk === b)), `Delaunay değil: ${k} ${q}`);
  }
  return E;
}
const bul = (T, x, y) => { for (let i = 0; i < T.X.length; i++) if (Math.hypot(T.X[i] + T.org[0] - x, T.Y[i] + T.org[1] - y) < 6e-5) return i; return -1; };
/** Doğru parçası boydan boya üçgen kenarlarından mı geçiyor; kenar anahtarlarını verir */
function boyunca(T, E, [x0, y0], [x1, y1], e = 2e-4) {
  const L = Math.hypot(x1 - x0, y1 - y0), on = [];
  for (let i = 0; i < T.X.length; i++) { const x = T.X[i] + T.org[0] - x0, y = T.Y[i] + T.org[1] - y0, s = (x * (x1 - x0) + y * (y1 - y0)) / L; if (Math.abs(x * (y1 - y0) - y * (x1 - x0)) / L < e && s > -e && s < L + e) on.push([s, i]); }
  on.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let i = 1; i < on.length; i++) { const a = on[i - 1][1], b = on[i][1]; assert.ok(E.has(`${a},${b}`) || E.has(`${b},${a}`), `kısıt kopuk: ${x0} ${y0} – ${x1} ${y1}, ${on[i][0]} m`); out.push(`${a},${b}`, `${b},${a}`); }
  yakin(on[0][0], 0, e); yakin(on.at(-1)[0], L, e);
  return out;
}

test('yüklemler: işaret ve kesinlik', () => {
  assert.equal(orient2d(0, 0, 10, 0, 0, 10), 100, 'y yukarı, saat yönü tersi artı'); assert.equal(orient2d(0, 0, 0, 10, 10, 0), -100); assert.equal(orient2d(0, 0, 5, 5, 9, 9), 0);
  const c = (x, y) => incircle(0, 0, 10, 0, 0, 10, x, y);
  assert.deepEqual([c(9, 9), c(11, 11), c(10, 10)], [1800, -2200, 0]);
  // büyük tamsayılarda BigInt ile aynı işaret (çember üzerinde ve bir birim yanında)
  const r = rasgele(11), isaret = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
  for (const B of [1e4, 1e6, 1e8, 1e11]) for (let i = 0; i < 200; i++) {
    const n = () => Math.floor((r() - 0.5) * B), [cx, cy, u, v] = [n(), n(), n(), n()], P = [[cx + u, cy + v], [cx - v, cy + u], [cx - u, cy - v], [cx + v + (i % 3) - 1, cy - u]], T = { X: P.map((p) => p[0] / 1e4), Y: P.map((p) => p[1] / 1e4) };
    if (P.some((p) => p.some((q) => Math.round((q / 1e4) * 1e4) !== q))) continue;
    assert.equal(isaret(incircle(...P[0], ...P[1], ...P[2], ...P[3])), cember(T, 0, 1, 2, 3), `${B} ${P}`);
    const Q = [[cx, cy], [cx + u, cy + v], [cx + 3 * u, cy + 3 * v + (i % 3) - 1]]; T.X = Q.map((p) => p[0] / 1e4); T.Y = Q.map((p) => p[1] / 1e4);
    if (Q.every((p) => p.every((q) => Math.round((q / 1e4) * 1e4) === q))) assert.equal(isaret(orient2d(...Q.flat())), yon(T, 0, 1, 2));
  }
});

test('noktalardan yüzey: tek üçgen değerleri, Delaunay, kabuk tam dolar, sıra sonucu değiştirmez', () => {
  const u = nokta([[0, 0, 100], [10, 0, 101], [0, 10, 102]]); assert.equal(u.ok, true); yakin(zAt(u.tin, 3, 4), 101.1, 1e-12); yakin(tinStats(u.tin).max, 22.361, 1e-3);
  const r = rasgele(21), P = [];
  for (let i = 0; i < 700; i++) { const x = r() * 90, y = r() * 60; P.push([482000 + x, 4420000 + y, 950 + 0.1 * x + 0.2 * y]); }
  for (let i = 0; i < 60; i++) P.push([482000 + (i % 10) * 3, 4420000 + Math.floor(i / 10) * 3, 950 + 0.3 * (i % 10) + 0.6 * Math.floor(i / 10)]); // aynı çember ve aynı doğru üzerinde olanlar
  const a = nokta(P); assert.equal(a.ok, true); assert.deepEqual(a.issues.conflicts, []); denetle(a.tin);
  assert.deepEqual([...new Set(a.tin.flag)], [0]);
  for (let i = 0; i < 200; i++) { const x = 5 + r() * 80, y = 5 + r() * 50; yakin(zAt(a.tin, 482000 + x, 4420000 + y), 950 + 0.1 * x + 0.2 * y, 5e-5); }
  for (let k = 0; k < 3; k++) assert.deepEqual(kume(nokta(karistir(P, r)).tin), kume(a.tin));
  // UTM kaydırması üçgenleri değiştirmez
  const b = nokta(P.map((p) => [p[0] + 18000, p[1] - 20000, p[2] + 50])); assert.deepEqual([...b.tin.tri], [...a.tin.tri]);
});

test('noktalardan yüzey: aynı çemberdeki dörtlüde köşegen en küçük (x, y) köşesinden', () => {
  const P = []; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 6; j++) P.push([i * 5, j * 5, i + j]);
  const T = nokta(P).tin; assert.equal(T.tri.length / 3, 96); denetle(T);
  const E = new Set(); for (let i = 0; i < T.tri.length; i++) E.add(`${T.tri[i]},${T.tri[i % 3 === 2 ? i - 2 : i + 1]}`);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 6; j++) { const a = bul(T, i * 5, j * 5), c = bul(T, i * 5 + 5, j * 5 + 5); assert.ok(E.has(`${a},${c}`) && E.has(`${c},${a}`)); }
  // düzgün 12 köşeli tam sayılı çember
  const c = [[5, 0], [4, 3], [3, 4], [0, 5], [-3, 4], [-4, 3], [-5, 0], [-4, -3], [-3, -4], [0, -5], [3, -4], [4, -3]].map(([x, y]) => [x + 5, y + 5, 0]), q = nokta(karistir(c, rasgele(2))).tin; denetle(q);
  assert.equal(q.tri.length / 3, 10); for (let k = 0; k < 10; k++) assert.ok([...q.tri.subarray(3 * k, 3 * k + 3)].includes(bul(q, 0, 5)));
});

test('kırık hat: üçgen kenarı olur; köşeden geçen bölünür, üst üste çizilen bir kez alınır, kalan yüzey Delaunay kalır', () => {
  const r = rasgele(31), P = [], S = [];
  for (let i = 0; i < 400; i++) P.push([r() * 100, r() * 100, 5]);
  const hat = (A, B) => { P.push([...A, 5, TUR.brk], [...B, 5, TUR.brk]); S.push([P.length - 2, P.length - 1]); };
  hat([2, 50], [98, 52]); hat([10, 3], [12, 48]); hat([50, 60], [90, 95]); hat([50, 60], [20, 97]);
  P.push([40, 20, 5], [50, 20, 5]); hat([30, 20], [70, 20]); hat([45, 20], [60, 20]); hat([70, 20], [30, 20]); // iki noktanın üstünden, üst üste, ters yönde
  const a = nokta(P, S); assert.equal(a.ok, true); assert.deepEqual(a.issues.crossings, []);
  const T = a.tin, E = denetle(T, () => false), K = new Set(S.flatMap(([i, j]) => boyunca(T, E, P[i], P[j])));
  denetle(T, (i, j) => !K.has(`${i},${j}`));
  assert.equal(T.X.length, P.length - 3, 'ortak uçlar dışında köşe eklenmez, atılmaz');
  const b = nokta([...P].reverse(), S.map(([i, j]) => [P.length - 1 - j, P.length - 1 - i]).reverse()); assert.deepEqual(kume(b.tin), kume(T));
  // sırt: kısıt yokken köşegen sırtı keser, varken kesmez
  const C = [[0, 0, 0], [30, 0, 0], [0, 10, 0], [30, 10, 0], [0, 5, 3, 3], [30, 5, 3, 3]], z = (S1) => zAt(nokta(C, S1).tin, 15, 5);
  yakin(z([[4, 5]]), 3, 1e-9);
});

test('kesişen kırık hatlar: kesişme noktası eklenir; kotlar uyuşmuyorsa bildirilir', () => {
  const X = (dz) => nokta([[0, 0, 10, 3], [20, 20, 12, 3], [0, 20, 10 + dz, 3], [20, 0, 12 + dz, 3]], [[0, 1], [2, 3]]);
  const a = X(0); assert.deepEqual(a.issues.crossings, []); assert.equal(a.tin.X.length, 5); assert.equal(a.tin.tri.length / 3, 4); yakin(zAt(a.tin, 10, 10), 11, 1e-9);
  assert.deepEqual(X(0.009).issues.crossings, []);
  const b = X(1); assert.equal(b.ok, true); assert.equal(b.issues.crossings.length, 1); const c = b.issues.crossings[0];
  yakin(c.x, 10, 1e-4); yakin(c.y, 10, 1e-4); assert.deepEqual([c.z1, c.z2].map((z) => +z.toFixed(6)).sort(), [11, 12]);
  // başka kottaki noktanın tam üstünden geçen hat da aynı yerde iki kottur
  const d = nokta([[0, 0, 10, 3], [20, 0, 10, 3], [10, 0, 14], [10, 9, 10], [10, -9, 10]], [[0, 1]]); assert.equal(d.issues.crossings.length, 1); assert.deepEqual([d.issues.crossings[0].z1, d.issues.crossings[0].z2].sort(), [10, 14]);
  // ızgara biçiminde 30 × 30 hat, düzlem üzerinde: 900 kesişme, hepsi uyumlu
  const f = (x, y) => 100 + 0.05 * x - 0.03 * y, P = [], S = [], put = (x, y) => P.push([x, y, f(x, y), 3]) - 1;
  for (let i = 0; i < 30; i++) { S.push([put(3 * i + 1.37, 0), put(3 * i + 2.911, 100)], [put(0, 3 * i + 1.1), put(100, 3 * i + 2.73)]); }
  const g = nokta(P, S); assert.equal(g.ok, true); assert.deepEqual(g.issues.crossings, []); assert.equal(g.tin.X.length, 120 + 900);
  const E = denetle(g.tin, () => false); for (const [i, j] of S) boyunca(g.tin, E, P[i], P[j]);
  for (let i = 0; i < g.tin.X.length; i++) yakin(g.tin.Z[i], f(g.tin.X[i] + g.tin.org[0], g.tin.Y[i] + g.tin.org[1]), 1e-4);
});

test('eğri kaynağı: düz üçgen işaretlenir; uzun kenarda kısıt sayılmaz', () => {
  // y = 0, 10, 20 eğrileri: 950, 951, 952; üstteki eğri kendi içinde kıvrılır (üç köşesi aynı eğriden)
  const P = [], S = [], egri = (L, z) => { L.forEach(([x, y], i) => { P.push([x, y, z, TUR.contour]); if (i) S.push([P.length - 2, P.length - 1]); }); };
  egri([[0, 0], [15, 0], [30, 0], [45, 0]], 950); egri([[0, 10], [15, 10], [30, 10], [45, 10]], 951); egri([[0, 20], [20, 20], [20, 34], [25, 34], [25, 20], [45, 20]], 952);
  const a = nokta(P, S), T = a.tin; assert.equal(a.ok, true);
  assert.ok(T.flag[triAt(T, 22.5, 30)] & FLAG.flat, 'kıvrımın içi düz'); assert.equal(T.flag[triAt(T, 22, 5)], 0); assert.ok(tinStats(T).flatPct > 0);
  yakin(zAt(T, 22, 5), 950.5, 1e-9);
  // eğri üstüne düşen aynı kotlu nokta düz üçgeni gizlemez; kotu farklı nokta gizler
  const F = (z, x = 22.5) => { const q = nokta([...P, [x, 34, z]], S).tin; return q.flag[triAt(q, 22.4, 33.9)] & FLAG.flat; };
  assert.equal(F(952), FLAG.flat); assert.equal(F(952.004), FLAG.flat, 'tol içindeki fark eğim ölçümü değildir');
  assert.equal(nokta([[0, 0, 5], [10, 0, 5], [0, 10, 5]]).tin.flag[0], 0, 'ölçülmüş düzlük düz üçgen sayılmaz');
  // en uzun kenar: kısıt kenarı 40 m, sınır 15 m
  const K = [[0, 0, 0, 3], [40, 0, 0, 3], [20, 10, 0]]; assert.equal(nokta(K, [[0, 1]], { maxEdge: 23 }).tin.flag[0], 0); assert.equal(nokta(K, [], { maxEdge: 23 }).tin.flag[0], FLAG.long); assert.equal(nokta(K, [[0, 1]], { maxEdge: 22 }).tin.flag[0], FLAG.long); assert.equal(nokta(K).tin.flag[0], 0);
  // iki ayrı ölçüm bölgesi: arası veri değildir
  const B = []; for (const x of [0, 200]) for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) B.push([x + 5 * i, 5 * j, 3]);
  const n = nokta(B, [], { maxEdge: 25 }).tin; assert.ok(Number.isNaN(zAt(n, 110, 12))); yakin(zAt(n, 12, 12), 3, 1e-12); assert.equal(suggestMaxEdge(nokta(B).tin), 25);
});

test('yinelenen nokta: tol içinde birleşir ve sayılır; farklı kot bildirilir, kural uygulanır', () => {
  const P = [[0, 0, 1], [10, 0, 1], [0, 10, 1], [10, 10, 1], [10.004, 10.003, 1.002]], a = nokta(P); assert.equal(a.tin.X.length, 4); assert.equal(a.issues.dup, 1); assert.deepEqual(a.issues.conflicts, []);
  assert.equal(nokta([...P.slice(0, 4), P[0]]).tin.X.length, 4);
  const Q = [...P.slice(0, 4), [5, 5, 2], [5, 5, 4]], b = nokta(Q); assert.equal(b.ok, true); assert.deepEqual(b.issues.conflicts, [{ x: 5, y: 5, z: [2, 4], i: [4, 5] }]);
  for (const [dupRule, z] of [['mean', 3], ['max', 4], ['min', 2]]) { const c = nokta(Q, [], { dupRule }); yakin(zAt(c.tin, 5, 5), z, 1e-12, dupRule); assert.equal(c.issues.conflicts.length, 1); assert.equal(c.tin.X.length, 5); }
  assert.equal(nokta(P, [], { tol: NaN }).ok, true);
});

test('yüzey kurulamayan nokta kaynağı: neden yazılır, sayı uydurulmaz', () => {
  const red = (r, re) => { assert.equal(r.ok, false); assert.equal(r.tin, null); assert.equal(r.errors.length, 1); assert.match(r.errors[0], re); assert.ok(r.issues); };
  red(nokta([[0, 0, 1], [5, 5, 1]]), /doğru üzerinde/); red(nokta([[0, 0, 1], [5, 5, 1], [7, 7, 3], [482000, 482000, 2]]), /doğru üzerinde/); red(nokta([[0, 0, 1], [0, 0, 1], [0, 0.001, 1]]), /doğru üzerinde/);
  red(nokta([[0, 0, 1], [5, NaN, 1], [7, 0, 3], [8, 8, 8]]), /geçersiz.*1|1.*geçersiz/); red(nokta([[0, 0, Infinity], [5, 0, 1], [7, 9, 3]]), /geçersiz/); red(nokta([[0, 0, 0], [1e300, 0, 1], [7, 9, 3]]), /geçersiz/);
  red(nokta([[0, 0, 1], [5, 0, 1], [7, 9, 3]], [[0, 7]]), /geçersiz/); red(nokta([[0, 0, 1], [5, 0, 1], [7, 9, 3]], [[0]]), /geçersiz/);
});

test('güç girdiler: yıldız, karşılıklı dişli dizi, uzaktaki tek nokta, çok yakın kesişmeler; biter ve ya doğru yüzey ya açık hata verir', () => {
  const r = rasgele(41), sina = (P, S, ad) => { const t0 = performance.now(), a = nokta(P, S); assert.ok(performance.now() - t0 < 20000, ad); if (a.ok) { const E = denetle(a.tin, () => false); assert.ok(E.size); } else { assert.equal(a.tin, null); assert.match(a.errors[0], /Kırık hatlar üçgenlenemedi: .+; .+ çevresini düzeltin/, ad); } return a; };
  const yildiz = [[0, 0, 0, 3]], ys = []; for (let i = 0; i < 4000; i++) { const a = r() * 7, l = 10 + r() * 90; yildiz.push([l * Math.cos(a), l * Math.sin(a), 0, 3]); ys.push([0, i + 1]); }
  assert.equal(sina(yildiz, ys, 'yıldız').ok, true);
  const dis = [[-1, 0, 0, 3], [2001, 0, 0, 3]]; for (let i = 0; i < 4000; i++) dis.push([r() * 2000, (i % 2 ? 1 : -1) * (0.01 + r() * r() * 3), 0]);
  const d = sina(dis, [[0, 1]], 'dişli'); assert.equal(d.ok, true); boyunca(d.tin, denetle(d.tin, () => false), dis[0], dis[1]);
  // tek hat, iki yayın arasından bütün köşegenleri keser: çevirme işi köşegen sayısının karesiyle büyümez
  const yay = [[-1, 0, 0, 3], [801, 0, 0, 3]]; for (let i = 0; i < 12000; i++) yay.push([i / 15, (i % 2 ? 1 : -1) * (1e-3 + ((i / 15 - 400) / 400) ** 2 * 50), 0]); assert.equal(sina(yay, [[0, 1]], 'yay').ok, true);
  const uzak = []; for (let i = 0; i < 2000; i++) uzak.push([482000 + r() * 50, 4420000 + r() * 50, 1]); uzak.push([0, 0, 0]); const u = sina(uzak, [], 'uzak'); assert.equal(u.ok, true); assert.equal(u.tin.X.length, 2001);
  // 0,1 mm ızgarada neredeyse aynı doğrular
  const P = [], S = []; for (let i = 0; i < 60; i++) { P.push([r() * 0.003, r() * 0.5 + 0.02 * i, 0, 3], [10 + r() * 0.003, r() * 0.5 + 0.02 * i, 0, 3]); S.push([2 * i, 2 * i + 1]); } sina(P, S, 'yakın');
  const K = [], KS = []; for (let i = 0; i < 40; i++) { K.push([r() * 0.03, r() * 0.03, 0, 3], [r() * 0.03, r() * 0.03, 0, 3]); KS.push([2 * i, 2 * i + 1]); } sina(K, KS, 'üç santimetrelik yumak');
  // santimetrelik yumak: 300 hat, kesişmeler 0,1 mm ızgarada üst üste biner; yüzey yine kurulur
  const C = [], CS = []; for (let i = 0; i < 300; i++) { C.push([482000 + r() * 0.03, 4420000 + r() * 0.03, 0, 3], [482000 + r() * 0.03, 4420000 + r() * 0.03, 0, 3]); CS.push([2 * i, 2 * i + 1]); }
  const c = nokta(C, CS, { tol: 0 }); assert.equal(c.ok, true); denetle(c.tin, () => false);
  // sınırı (300.000 kesişme) aşan yumak: yüzey yerine, yeri okunur yazılmış hata
  const D = [], DS = []; for (let i = 0; i < 2500; i++) { D.push([482000 + r() * 0.9, 4420000 + r() * 0.9, 0, 3], [482000 + r() * 0.9, 4420000 + r() * 0.9, 0, 3]); DS.push([2 * i, 2 * i + 1]); }
  const e = nokta(D, DS, { tol: 0 }); assert.equal(e.ok, false); assert.equal(e.tin, null); assert.match(e.errors[0], /^Kırık hatlar üçgenlenemedi: 48200[01](,\d+)?; 442000[01](,\d+)? çevresini düzeltin$/);
  // 1.500 rastgele uzun hat: yaklaşık 260 bin kesişme
  const H = [], HS = []; for (let i = 0; i < 1500; i++) { H.push([r() * 1000, r() * 1000, 0, 3], [r() * 1000, r() * 1000, 0, 3]); HS.push([2 * i, 2 * i + 1]); } sina(H, HS, 'yumak');
});

test('aykırı nokta: üçgen komşularının düzleminden fark; eğri ve kırık hat noktasına uygulanmaz', () => {
  const S = [[-10, 0, 100], [10, 0, 101], [0, -10, 99.8], [0, 10, 101.2]], a = outliers(nokta([...S, [0, 0, 110.5]]).tin, 8);
  assert.equal(a.length, 1); assert.equal(a[0].i, 4, 'kaynaktaki nokta numarası'); yakin(a[0].r, 10, 1e-9);
  assert.deepEqual(outliers(nokta([...S, [0, 0, 100.9]]).tin, 8), [], '0,5 m altı bildirilmez');
  const r = rasgele(51), P = []; for (let i = 0; i < 15; i++) for (let j = 0; j < 15; j++) P.push([482000 + i * 10 + r(), 4420000 + j * 10 + r(), 900 + i - 0.5 * j + r() * 0.1]);
  assert.deepEqual(outliers(nokta(P).tin, 8), []);
  const B = P.map((p) => [...p]); B[112][2] += 12; B[37][2] -= 9;
  const o = outliers(nokta(B).tin, 8); assert.deepEqual(o.slice(0, 2).map((q) => q.i), [112, 37], 'büyükten küçüğe'); yakin(o[0].r, 12, 0.2); yakin(o[1].r, -9, 0.2);
  assert.ok(o.length < 16, 'yalnız hatalı noktalar ve komşuları');
  for (const k of [TUR.contour, TUR.brk]) { const C = B.map((p) => [...p]); C[112][3] = k; assert.ok(outliers(nokta(C).tin, 8).every((q) => q.i !== 112)); }
  const F = arrayFrame(165, 0); assert.deepEqual(outliers(tinToFrame(nokta(B).tin, F), 8).slice(0, 2).map((q) => q.i), [112, 37], 'dizi çerçevesinde de kaynak numarası');
  // birleşen iki nesnenin ikisi de bildirilir
  assert.deepEqual(outliers(nokta([...B, B[112]]).tin, 8).slice(0, 2).map((q) => q.i).sort((x, y) => x - y), [112, 225]);
});

test('aynı noktadan geçen kırık hatlar: yuvarlanan kesişmeler yeni kesişme doğurmaz, yüzey her ölçekte kurulur', () => {
  const r = rasgele(61);
  for (const L of [0.2, 5, 100, 1000]) for (const k of [3, 4, 6, 12]) for (let i = 0; i < 12; i++) {
    const cx = 482000 + r() * L, cy = 4420000 + r() * L, P = [], S = [];
    for (let j = 0; j < k; j++) { const a = r() * Math.PI, u = L * (0.2 + r()), w = L * (0.2 + r()); P.push([cx + u * Math.cos(a), cy + u * Math.sin(a), 5, 3], [cx - w * Math.cos(a), cy - w * Math.sin(a), 5, 3]); S.push([2 * j, 2 * j + 1]); }
    const q = nokta(P, S, { tol: 0 }); assert.equal(q.ok, true, `${L} m, ${k} hat: ${q.errors[0]}`); assert.deepEqual(q.issues.crossings, []);
    const T = q.tin, nb = T.X.reduce((m) => (m.push([]), m), []); for (const e of denetle(T, () => false).keys()) { const [a, b] = e.split(',').map(Number); nb[a].push(b); nb[b].push(a); }
    // uçtan uca, hattan 0,15 mm'den çok ayrılmayan üçgen kenarlarıyla gidilebilir
    for (const [a, b] of S) {
      const A = T.map[a], B = T.map[b], dx = T.X[B] - T.X[A], dy = T.Y[B] - T.Y[A], l = Math.hypot(dx, dy), seen = new Set([A]), ara = [A];
      while (ara.length) for (const w of nb[ara.pop()]) if (!seen.has(w) && Math.abs((T.X[w] - T.X[A]) * dy - (T.Y[w] - T.Y[A]) * dx) / l < 1.5e-4) { seen.add(w); ara.push(w); }
      assert.ok(seen.has(B), `kopuk hat: ${L} m, ${k} hat`);
    }
  }
  // sık ızgarada rastgele hatlar: Delaunay koşulu kısıt dışındaki kenarlarda da sürer
  for (let i = 0; i < 400; i++) {
    const G = [8, 20, 60, 300][i % 4], n = 8 + Math.floor(r() * 40), g = () => Math.floor(r() * (G + 1)) / 1e4, P = Array.from({ length: n }, () => [g(), g(), 5]), S = Array.from({ length: 12 }, () => [Math.floor(r() * n), Math.floor(r() * n)]), q = nokta(P, S, { tol: 0 });
    if (!q.ok) { assert.match(q.errors[0], /doğru üzerinde/); continue; }
    // kısıtlar hattan en çok 0,15 mm ayrılır: ondan uzak bütün kenarlar serbesttir
    const T = q.tin, uz = (v, [a, b]) => { const A = P[a], B = P[b], dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1, x = T.X[v] - A[0], y = T.Y[v] - A[1]; return Math.abs(x * dy - y * dx) / l; };
    denetle(T, (a, b) => !S.some((s) => uz(a, s) < 1.5e-4 && uz(b, s) < 1.5e-4));
  }
});

test('hat başka kottaki köşenin yanından geçiyor: kesişmede bölünüp 0,1 mm kaysa da, çizimde birkaç mm uzak olsa da bildirilir', () => {
  // üçüncü hat (3, 2) noktasında, 5 m kotunda biter; birinci hat aynı noktadan 5,5 m kotunda geçer ama önce ikinciyle kesişip bölünür
  const q = nokta([[2, 4, 4, 3], [4, 0, 7, 3], [2, 2, 5, 3], [5, 3, 6, 3], [5, 0, 5, 3], [3, 2, 5, 3]], [[0, 1], [2, 3], [4, 5]]);
  assert.ok(q.issues.crossings.some((c) => Math.hypot(c.x - 3, c.y - 2) < 1e-3 && Math.abs(Math.abs(c.z1 - c.z2) - 0.5) < 1e-3), JSON.stringify(q.issues.crossings));
  const y = (d, z) => nokta([[0, 0, 10, 3], [20, 0, 10, 3], [10, d, z], [10, 9, 10], [10, -9, 10]], [[0, 1]]).issues.crossings.length;
  assert.equal(y(0.004, 14), 1); assert.equal(y(-0.004, 14), 1); assert.equal(y(0.004, 10.005), 0); assert.equal(y(0.05, 14), 0, 'tol dışında ayrı yerdir');
});

test('yüz kaynağı: sık ve seyrek bölgesi olan ağda örtüşme sayımı donmaz; yüzü kalmamış köşeler nokta sayılmaz', () => {
  const P = [], F = [], ag2 = (x0, L, n) => { const b = P.length / 3; for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) P.push(x0 + (L * i) / n, (L * j) / n, 1); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = b + i * (n + 1) + j; F.push(a, a + n + 1, a + n + 2, a, a + n + 2, a + 1); } };
  ag2(0, 1000, 100); ag2(2000, 10, 210);
  const t0 = performance.now(), q = buildTin({ pts: Float64Array.from(P), faces: Int32Array.from(F) }); assert.equal(q.issues.overlap, 0); assert.ok(performance.now() - t0 < 15000, 'eski yöntemde yaklaşık 40 s');
  ag2(2003, 1, 1); assert.equal(buildTin({ pts: Float64Array.from(P), faces: Int32Array.from(F) }).issues.overlap, 2);
  const D = Float64Array.from([0, 0, 0, 10, 0, 0, 10, 0, 5, 3, 8, 1]);
  for (const [k, re] of [[[5, 5, 5, 5], /düşey/], [[5, 5, 5, 1], /hem yüzey hem nokta/]]) { const b = buildTin({ pts: D, kind: Uint8Array.from(k), faces: new Int32Array(0) }); assert.equal(b.ok, false); assert.equal(b.tin, null); assert.match(b.errors[0], re); }
});
