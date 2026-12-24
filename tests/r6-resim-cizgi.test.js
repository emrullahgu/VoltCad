// r6: taranmış resimden çizgi çıkarma (saf)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vectorize, otsu } from '../src/raster/vectorize.js';

const blank = (w, h) => ({ w, h, rgba: new Uint8Array(w * h * 4).fill(255) });
const dot = (m, x, y, r, v = 20) => { for (let j = Math.ceil(y - r); j <= y + r; j++) for (let i = Math.ceil(x - r); i <= x + r; i++) if (i >= 0 && j >= 0 && i < m.w && j < m.h && Math.hypot(i - x, j - y) <= r) m.rgba.fill(v, (j * m.w + i) * 4, (j * m.w + i) * 4 + 3); };
const line = (m, x0, y0, x1, y1, r = 1.5) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2); for (let i = 0; i <= n; i++) dot(m, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, r); };
const ends = (p) => [p[0], p[p.length - 1]].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const close = (a, b, e = 3) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= e, `${a} ≠ ${b}`);

test('kesişen iki kalın çizgi iki düz çizgi olur, orta hattında', () => {
  const m = blank(200, 120); line(m, 10, 60, 190, 60, 2); line(m, 100, 10, 100, 110, 2); dot(m, 30, 20, 1);
  const r = vectorize(m); assert.equal(r.lines.length, 2, JSON.stringify(r.lines));
  const H = r.lines.find((p) => Math.abs(ends(p)[0][0] - ends(p)[1][0]) > 100), V = r.lines.find((p) => p !== H);
  close(ends(H)[0], [10, 60]); close(ends(H)[1], [190, 60]); assert.equal(H.length, 2); assert.equal(V.length, 2);
});
test('dikdörtgen kapalı kalır, eğik çizgi iki noktaya iner, gürültü ve soluk leke alınmaz', () => {
  const m = blank(300, 200); line(m, 20, 20, 120, 20); line(m, 120, 20, 120, 90); line(m, 120, 90, 20, 90); line(m, 20, 90, 20, 20); line(m, 150, 180, 290, 100);
  for (let i = 0; i < 60; i++) dot(m, (i * 37) % 300, 110 + ((i * 53) % 60), 0.5, 230);
  const r = vectorize(m, { tol: 1.5 }); assert.equal(r.lines.length, 2);
  const c = r.lines.find((p) => p.length > 2); close(c[0], c[c.length - 1], 0.01); assert.ok(c.length <= 9, `${c.length} köşe`);
  const s = r.lines.find((p) => p.length === 2); close(ends(s)[0], [150, 180]); close(ends(s)[1], [290, 100]);
});
test('maske, boş resim, sınır ve eşik', () => {
  const m = blank(100, 50); line(m, 0, 25, 99, 25);
  const r = vectorize(m, { mask: (x) => x < 50 }); close(ends(r.lines[0])[1], [49, 25]);
  assert.deepEqual(vectorize(blank(20, 20), { threshold: 100 }).lines, []); assert.equal(vectorize({ w: 1e5, h: 1e5, rgba: [] }), null);
  const g = new Uint8Array(100).fill(200); g.fill(10, 0, 20); assert.ok(otsu(g) >= 10 && otsu(g) < 200);
});
