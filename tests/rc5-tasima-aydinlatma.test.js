// rc.5: AYDINLATMA her tuşta hesaplar; Φ yazılırken ("3" → "3200") program donmaz ve olağan odada sonuç eskisiyle birebir aynıdır (src/lighting.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lumenCalc, gridLayout } from '../src/lighting.js';
import { budget } from './_env.js';

const O = { toM: 1, H: 3, wp: 0.85, susp: 0, E: 500, P: 36, UF: 0.6, MF: 0.8 };
const inside = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
/** rc.4'teki kaba kuvvet araması (başvuru) */
function reference(ring, [x0, y0, x1, y1], N) {
  const L = x1 - x0, W = y1 - y0, maxN = Math.max(4, N * 3 + 4);
  let best = null, bestScore = Infinity;
  for (let nx = 1; nx <= maxN; nx++) for (let ny = 1; ny <= maxN && nx * ny <= maxN * 2; ny++) {
    const sx = L / nx, sy = W / ny, points = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5); if (inside(x, y, ring)) points.push([x, y]); }
    if (points.length < N) continue;
    const q = Math.max(sx / sy, sy / sx), s = points.length + (q > 1.67 ? 1000 : 0) + (q - 1) * 0.1;
    if (s < bestScore) { bestScore = s; best = { points, nx, ny, sx, sy }; }
    break;
  }
  return best;
}
const box = (r) => { const x = r.filter((_, i) => !(i % 2)), y = r.filter((_, i) => i % 2); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
const rot = (r, a) => r.map((_, i) => (i % 2 ? r[i - 1] * Math.sin(a) + r[i] * Math.cos(a) : r[i] * Math.cos(a) - r[i + 1] * Math.sin(a)));

test('ızgara: rasgele odalarda sonuç eski aramayla birebir aynı', () => {
  let seed = 7, compared = 0;
  const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const shapes = [(w, h) => [0, 0, w, 0, w, h, 0, h], (w, h) => [0, 0, w, 0, w, h * 0.4, w * 0.4, h * 0.4, w * 0.4, h, 0, h], (w, h) => [0, 0, w, 0, w, h, w * 0.7, h, w * 0.7, h * 0.3, w * 0.3, h * 0.3, w * 0.3, h, 0, h], (w, h) => [0, 0, w, h * 0.1, w * 0.9, h, w * 0.1, h * 0.8], (w) => [0, 0, w, 0, w, 1.5, 0, 1.5]];
  for (let i = 0; i < 600; i++) {
    const k = R() < 0.3 ? 1000 : 1, off = R() < 0.5 ? 0 : R() * 4e6;
    let ring = shapes[i % 5]((2 + R() * 30) * k, (1.5 + R() * 20) * k);
    if (R() < 0.4) ring = rot(ring, R() * Math.PI);
    ring = ring.map((v) => v + off);
    const N = 1 + Math.floor(R() ** 2 * 100), want = reference(ring, box(ring), N);
    if (!want) continue; // eski arama yerleşim bulamıyordu (0 armatür)
    assert.deepEqual(gridLayout(ring, box(ring), N), want, `${N} ${ring}`); compared++;
  }
  assert.ok(compared > 500, String(compared));
});

test('AYDINLATMA: Φ yazılırken donmaz; olanaksız adet sonuç yerine uyarı verir', () => {
  const round = Array.from({ length: 400 }, (_, i) => (i % 2 ? 5.65 * Math.sin(((i - 1) / 400) * 2 * Math.PI) : 5.65 * Math.cos((i / 400) * 2 * Math.PI)));
  const t0 = performance.now();
  for (const ring of [[0, 0, 10, 0, 10, 10, 0, 10], round]) for (const phi of [20, 32, 320, 3200]) {
    const r = lumenCalc({ ...O, ring, phi });
    assert.deepEqual(r.errors, []); assert.ok(r.n >= r.N && r.Eavg >= 500);
  }
  assert.ok(performance.now() - t0 < budget(1500), `${performance.now() - t0} ms`); // önce: yalnız kare odada 10 lm için 28 s
  const r = lumenCalc({ ...O, ring: [0, 0, 10, 0, 10, 10, 0, 10], phi: 3 }); // N = 34 723
  assert.equal(r.errors.length, 1); assert.equal(r.N, null); assert.deepEqual(r.points, []);
});

test('L, U ve artı biçimli koridorda da Φ yazılırken donmaz', () => {
  const L = [0, 0, 30, 0, 30, 3, 3, 3, 3, 30, 0, 30], U = [0, 0, 40, 0, 40, 30, 37, 30, 37, 3, 3, 3, 3, 30, 0, 30], plus = [17, 0, 23, 0, 23, 17, 40, 17, 40, 23, 23, 23, 23, 40, 17, 40, 17, 23, 0, 23, 0, 17, 17, 17];
  const t0 = performance.now();
  for (const ring of [L, U, plus]) for (const N of [2000, 5000]) assert.ok(gridLayout(ring, box(ring), N).points.length >= N);
  assert.ok(performance.now() - t0 < budget(3000), `${performance.now() - t0} ms`); // önce: L koridorda N = 5000 için 13 s
});

test('dış ölçüsünün küçük bölümünü dolduran eğik koridorda armatür sayısı 0 çıkmaz', () => {
  for (const ring of [[0, 0, 60, 60, 59, 61, -1, 1], [0, 0, 100, 0, 100, 1, 1, 1, 1, 100, 0, 100]]) {
    const r = lumenCalc({ ...O, ring, phi: 3000 });
    assert.ok(r.n >= r.N && r.Eavg >= 500, `${r.n} / ${r.N}`);
    assert.ok(r.points.every(([x, y]) => inside(x, y, ring)));
  }
});
