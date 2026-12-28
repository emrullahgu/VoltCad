// Arazi yüzeyi (src/pv/terrain.js, docs/features/pvterrain.md): kot, kapsama, güzergâh, ufuk ve yüz kaynaklı üçgen ağı; elle hesaplanmış değerler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG, buildTin, makeTin, tinToFrame, zAt, triAt, groundUnder, drape, horizonTan, tinStats, suggestMaxEdge } from '../src/pv/terrain.js';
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
