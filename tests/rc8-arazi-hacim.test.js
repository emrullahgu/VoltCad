// İki arazi yüzeyi arasındaki kazı ve dolgu (src/pv/terrain.js volumeBetween, docs/features/pvterrain.md): elle ve sayısal integralle bulunan değerler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG, buildTin, makeTin, tinToFrame, zAt, volumeBetween } from '../src/pv/terrain.js';
import { arrayFrame } from '../src/pv/layout.js';

const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const rasgele = (r = 1) => () => (r = (r * 48271) % 2147483647) / 2147483647;
const uc = (z, o = {}) => makeTin([0, 10, 0], [0, 0, 10], z, [0, 1, 2], o);
const yuzey = (P, o) => { const r = buildTin({ pts: Float64Array.from(P.flat()), kind: new Uint8Array(P.length).fill(1), segs: new Int32Array(0), faces: new Int32Array(0) }, o); assert.equal(r.ok, true); return r.tin; };
const kare = (x0, y0, a, f, yer = [0, 0]) => yuzey([[x0, y0], [x0 + a, y0], [x0 + a, y0 + a], [x0, y0 + a]].map(([x, y]) => [x + yer[0], y + yer[1], f(x, y)]));
const dalga = (r, n, L, f, yer = [0, 0]) => { const P = [[0, 0], [L, 0], [L, L], [0, L]]; while (P.length < n) P.push([r() * L, r() * L]); return yuzey(P.map(([x, y]) => [x + yer[0], y + yer[1], f(x, y)])); };

test('üçgen prizma: 50 m² üçgende dört işaret durumu', () => {
  for (const [d, dolgu, kazi] of [[[1, 1, 1], 50, 0], [[1, -1, -1], 4.1667, 20.8333], [[0.6, -0.3, -0.9], 2.6667, 12.6667], [[1, 0, -1], 8.3333, 8.3333], [[-1, -1, -1], 0, 50], [[0, 0, 0], 0, 0], [[-1, 1, 1], 20.8333, 4.1667]])
    for (const s of [0, 1, 2]) {
      const q = [0, 1, 2].map((i) => d[(i + s) % 3]), v = volumeBetween(uc([100, 103, 98]), uc([100 + q[0], 103 + q[1], 98 + q[2]]));
      yakin(v.fill, dolgu, 5e-5, String(q)); yakin(v.cut, kazi, 5e-5, String(q)); yakin(v.net, v.fill - v.cut, 1e-12); yakin(v.net, (50 * (d[0] + d[1] + d[2])) / 3, 1e-9); yakin(v.area, 50, 1e-9); assert.equal(v.uncovered, 0);
    }
});

test('ayrı üçgenlenmiş iki yüzey: sayısal integralle aynı, yön değişince kazı ve dolgu yer değiştirir', () => {
  const r = rasgele(5), A = dalga(r, 60, 40, (x, y) => 950 + Math.sin(x / 6) + 0.05 * y), B = dalga(r, 45, 40, (x, y) => 950.2 + Math.cos(y / 7) + 0.03 * x), v = volumeBetween(A, B), w = volumeBetween(B, A);
  yakin(v.cut, w.fill, 1e-8); yakin(v.fill, w.cut, 1e-8); yakin(v.net, -w.net, 1e-8); yakin(v.area, 1600, 1e-7); assert.equal(v.uncovered, 0);
  let kazi = 0, dolgu = 0; const n = 800, h = 40 / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = (i + 0.5) * h, y = (j + 0.5) * h, d = zAt(B, x, y) - zAt(A, x, y); if (d > 0) dolgu += d * h * h; else kazi -= d * h * h; }
  yakin(v.fill, dolgu, 0.02); yakin(v.cut, kazi, 0.02);
  // UTM ve ayrı kökler
  const c = [482000, 4420000], r2 = rasgele(5), A2 = dalga(r2, 60, 40, (x, y) => 950 + Math.sin(x / 6) + 0.05 * y, c), B2 = dalga(r2, 45, 40, (x, y) => 950.2 + Math.cos(y / 7) + 0.03 * x, c), u = volumeBetween(A2, B2);
  yakin(u.cut, v.cut, 1e-6); yakin(u.fill, v.fill, 1e-6); assert.equal(u.uncovered, 0);
  const F = arrayFrame(165, 127), d = volumeBetween(tinToFrame(A2, F), tinToFrame(B2, F)); yakin(d.cut, v.cut, 1e-6); yakin(d.fill, v.fill, 1e-6); assert.equal(d.uncovered, 0, 'döndürülmüş çerçevede kenar yuvarlaması eksik alan sayılmaz');
});

test('örtüşmeyen alan yazılır; hiç örtüşme yoksa hacim yoktur', () => {
  const A = kare(0, 0, 20, () => 5), B = kare(10, 0, 20, () => 7, [0, 0]), v = volumeBetween(A, B);
  yakin(v.fill, 400, 1e-8); assert.equal(v.cut, 0); yakin(v.area, 200, 1e-8); yakin(v.uncovered, 400, 1e-8, 'iki yandaki 200’er m²');
  const y = volumeBetween(A, kare(100, 0, 20, () => 7)); assert.equal(y.area, 0); yakin(y.uncovered, 800, 1e-9); for (const k of ['cut', 'fill', 'net']) assert.ok(Number.isNaN(y[k]), 'veri yoksa sayı yok');
  // uzun kenarlı üçgen veri değildir
  const U = makeTin([0, 20, 20, 0], [0, 0, 20, 20], [7, 7, 7, 7], [0, 1, 2, 0, 2, 3], { flag: [0, FLAG.long] }), q = volumeBetween(A, U); yakin(q.fill, 400, 1e-8); yakin(q.area, 200, 1e-8); yakin(q.uncovered, 200, 1e-8);
});

test('sınır içinde hacim: içbükey, ters yönlü, kapatılmış, kendini kesen; dışarı taşan parça örtüşmeyen alandır', () => {
  const yer = [482000, 4420000], r = rasgele(9), A = dalga(r, 200, 100, (x) => 10 + 0.01 * x, yer), B = dalga(r, 150, 100, (x) => 11 + 0.01 * x, yer), w = (L) => L.map(([x, y]) => [x + yer[0], y + yer[1]]);
  const L = [[10, 10], [60, 10], [60, 30], [30, 30], [30, 70], [10, 70]]; // 50·20 + 20·40 = 1800
  for (const R of [L, [...L].reverse(), [...L, L[0]]]) { const v = volumeBetween(A, B, w(R)); yakin(v.area, 1800, 1e-5); yakin(v.fill, 1800, 1e-3); assert.equal(v.cut, 0); assert.equal(v.uncovered, 0); }
  const d = volumeBetween(A, B, w([[90, 40], [120, 40], [120, 60], [90, 60]])); yakin(d.area, 200, 1e-5); yakin(d.uncovered, 400, 1e-5);
  const k = volumeBetween(A, B, w([[20, 20], [40, 40], [40, 20], [20, 40]])); yakin(k.area, 200, 1e-5, 'kelebek: iki üçgen'); assert.equal(k.uncovered, 0);
  const t = volumeBetween(A, B, w([[0, 0], [100, 0], [100, 100], [0, 100]])); assert.equal(t.uncovered, 0, 'arazi kenarına tam oturan sınır'); yakin(t.area, 10000, 1e-4);
  for (const R of [[], w([[1, 1], [2, 2]]), w([[1, 1], [5, 5], [9, 9]]), [[NaN, 1], [2, 5], [7, 1]]]) { const v = volumeBetween(A, B, R); for (const q of ['cut', 'fill', 'net', 'area', 'uncovered']) assert.ok(Number.isNaN(v[q]), 'geçersiz sınırda sonuç yok'); }
});

test('çok köşeli sınır: yığın taşmaz', () => {
  const A = kare(0, 0, 20, () => 5), B = kare(0, 0, 20, () => 7), R = [[2, 2], [12, 2], [12, 12], [2, 12]], L = Array.from({ length: 200000 }, (_, i) => R[Math.floor(i / 50000)]), v = volumeBetween(A, B, L);
  yakin(v.area, 100, 1e-6); yakin(v.fill, 200, 1e-6);
});
