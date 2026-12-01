// FV yerleşimi (src/pv/layout.js): sınır, kenar payı, engel, yol, yangın geçidi, adım modları ve sayılar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutArray, arrayFrame, freeIntervals, pointInRing, ringArea, cleanRing, rowPitch } from '../src/pv/layout.js';
import { tableDims } from '../src/pv/rowshade.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b} (±${tol})`);
const rectR = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
// basit düzen: modül 2 × 1 m dikey, masa 5 × 1 (5 m × 2 m), yatay (eğim 0), elle adım 4 m
const BASE = {
  module: { length: 2, width: 1, Pmax_W: 500 }, orient: 'portrait', nCols: 5, nRows: 1, gapX: 0, gapY: 0, tableGap: 0,
  mount: 'flat', tilt: 0, azimuth: 180, northDeg: 90, pitchMode: 'manual', pitch: 4, minAisle: 0,
  setback: 0, clearance: 0, align: 'start', fillPartial: false, optimize: false,
};
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const segSeg = (a, b, c, d) => Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
const rectRingDist = (q, r) => { let m = Infinity; for (let i = 0; i < 4; i++) for (let j = 0; j < r.length; j++) m = Math.min(m, segSeg(q[i], q[(i + 1) % 4], r[j], r[(j + 1) % r.length])); return m; };

test('dikdörtgen sınır, pay yok: 3 sıra × 4 masa = 60 modül; sayılar ve kWp', () => {
  const r = layoutArray({ ...BASE, boundary: rectR(0, 0, 20, 10) });
  assert.ok(r.ok, r.errors.join());
  assert.equal(r.totals.rows, 3);
  assert.equal(r.totals.tables, 12);
  assert.equal(r.totals.modules, 60);
  assert.equal(r.totals.kWp, 30);
  assert.deepEqual(r.totals.tableSizes, { '5×1': 12 });
  // güneye bakan dizi: sıralar kuzeye (v = +y) doğru, ilk sıra güney kenarında
  assert.deepEqual(r.rows.map((x) => +x.v0.toFixed(9)), [0, 4, 8]);
  const m0 = r.modules[0];
  assert.deepEqual(m0.corners.map((p) => p.map((v) => +v.toFixed(9))), [[0, 0], [1, 0], [1, 2], [0, 2]]);
  near(r.totals.gcr, 0.5, 1e-12);
});

test('kenar payı 1 m: 2 sıra × 3 masa; tüm modüller sınırdan ≥ 1 m', () => {
  const B = rectR(0, 0, 20, 10);
  const r = layoutArray({ ...BASE, boundary: B, setback: 1 });
  assert.equal(r.totals.rows, 2);
  assert.equal(r.totals.modules, 30);
  for (const m of r.modules) assert.ok(rectRingDist(m.corners, B) >= 1 - 1e-9);
});

test('engel: payıyla birlikte modüllerden uzak; içine modül düşmez', () => {
  const B = rectR(0, 0, 30, 20), O = rectR(12, 7, 16, 11);
  const r = layoutArray({ ...BASE, boundary: B, obstacles: [O], clearance: 0.5, align: 'center', fillPartial: true, minCols: 1 });
  assert.ok(r.totals.modules > 0);
  for (const m of r.modules) {
    assert.ok(rectRingDist(m.corners, O) >= 0.5 - 1e-9, 'engel payı');
    assert.ok(!pointInRing(m.center, O));
  }
  const free = layoutArray({ ...BASE, boundary: B, align: 'center', fillPartial: true, minCols: 1 });
  assert.ok(free.totals.modules > r.totals.modules);
});

test('içbükey (L biçimli) sınır: girinti bölgesine masa konmaz; pay her yerde sağlanır', () => {
  const B = [[0, 0], [30, 0], [30, 10], [12, 10], [12, 25], [0, 25]];
  const r = layoutArray({ ...BASE, boundary: B, setback: 0.7, fillPartial: true, minCols: 1, optimize: true });
  assert.ok(r.totals.modules > 0);
  for (const m of r.modules) {
    for (const c of m.corners) assert.ok(pointInRing(c, B) || rectRingDist(m.corners, B) >= 0.7 - 1e-9);
    assert.ok(rectRingDist(m.corners, B) >= 0.7 - 1e-9);
    assert.ok(!(m.center[0] > 12 && m.center[1] > 10), 'girintide modül');
  }
  near(ringArea(B), 30 * 10 + 12 * 15, 1e-9);
});

test('döndürülmüş çizim: kuzey açısı ve sınır birlikte döndürülünce sonuç değişmez', () => {
  const a = 30 * Math.PI / 180;
  const rot = (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const r0 = layoutArray({ ...BASE, boundary: rectR(0, 0, 20, 10), setback: 0.5 });
  const r1 = layoutArray({ ...BASE, boundary: rectR(0, 0, 20, 10).map(rot), setback: 0.5, northDeg: 120 });
  assert.equal(r1.totals.modules, r0.totals.modules);
  for (let i = 0; i < r0.modules.length; i++) { const p = rot(r0.modules[i].center), q = r1.modules[i].center; near(p[0], q[0], 1e-6); near(p[1], q[1], 1e-6); }
  // doğuya bakan dizi (azimut 90): sıralar kuzey-güney doğrultusunda, u = kuzey
  const F = arrayFrame(90, 90);
  const u = F.toLocal([0, 1]);
  near(u[0], 1, 1e-12); near(u[1], 0, 1e-12);
});

test('yol çizgisi (açık polyline) genişliğiyle şeridi böler; yangın geçidi kesintisiz bloğu sınırlar', () => {
  const B = rectR(0, 0, 30, 4);
  const path = { pts: [[15, -1], [15, 5]], width: 2 };
  const r = layoutArray({ ...BASE, boundary: B, paths: [path] });
  for (const m of r.modules) assert.ok(Math.abs(m.center[0] - 15) >= 1 + 0.5 - 1e-9 && (m.corners[1][0] <= 14 + 1e-9 || m.corners[0][0] >= 16 - 1e-9));
  assert.equal(r.totals.tables, 4); // [0,14] → 2 masa, [16,30] → 2 masa
  const f = layoutArray({ ...BASE, boundary: rectR(0, 0, 40, 4), fireRun: 12, fireWidth: 2 });
  const tabs = f.tables.filter((t) => t.row === 0).sort((x, y) => x.u0 - y.u0);
  // 5 m masalar: 0, 5 | geçit | 12, 17 | geçit | 24, 29 | geçit | ... kesintisiz blok ≤ 12 m
  const gaps = tabs.slice(1).map((t, i) => +(t.u0 - (tabs[i].u0 + tabs[i].w)).toFixed(9));
  assert.ok(gaps.includes(2) && gaps.every((g) => g === 0 || g === 2), JSON.stringify(gaps));
  let run = tabs[0].w;
  for (let i = 1; i < tabs.length; i++) { run = gaps[i - 1] ? tabs[i].w : run + tabs[i].w; assert.ok(run <= 12 + 1e-9); }
  // v yönünde: 3 m derin sıralarda (adım 4 m) 10 m blok sınırı → arada ≥ 2 m geçit
  const v = layoutArray({ ...BASE, nRows: 1, boundary: rectR(0, 0, 5, 30), fireRun: 10, fireWidth: 3, pitch: 2.5 });
  const v0 = v.rows.map((x) => x.v0);
  const clear = v0.slice(1).map((y, i) => y - (v0[i] + 2));
  assert.ok(clear.some((c) => c >= 3 - 1e-9));
});

test('eksik masayla doldurma ve ortalama', () => {
  const B = rectR(0, 0, 23, 2);
  const a = layoutArray({ ...BASE, boundary: B });
  assert.equal(a.totals.modules, 20);
  const b = layoutArray({ ...BASE, boundary: B, fillPartial: true, minCols: 2 });
  assert.equal(b.totals.modules, 23);
  assert.deepEqual(b.totals.tableSizes, { '5×1': 4, '3×1': 1 });
  const c = layoutArray({ ...BASE, boundary: B, align: 'center' });
  near(c.tables[0].u0, 1.5, 1e-9);
});

test('adım modları: gölge, GCR, çatı düzlemi; en dar geçiş', () => {
  const T = tableDims({ length: 1.722, width: 1.134 }, 'portrait', 10, 2, 0.02, 0.02);
  const s = rowPitch({ mount: 'flat', tilt: 25, pitchMode: 'shade', lat: 39.9, azimuth: 180, minAisle: 0 }, T);
  near(s.pitch, 6.5, 0.02); near(s.footDepth, T.depth * Math.cos(25 * Math.PI / 180), 1e-12);
  const g = rowPitch({ mount: 'flat', tilt: 25, pitchMode: 'gcr', gcr: 0.4, minAisle: 0 }, T);
  near(g.pitch, T.depth / 0.4, 1e-12); near(g.gcr, 0.4, 1e-12);
  const i = rowPitch({ mount: 'inplane', tilt: 30, rowGap: 0.3 }, T);
  near(i.pitch, (T.depth + 0.3) * Math.cos(30 * Math.PI / 180), 1e-12);
  const m = rowPitch({ mount: 'flat', tilt: 25, pitchMode: 'manual', pitch: 1, minAisle: 0.6 }, T);
  near(m.pitch, s.footDepth + 0.6, 1e-12); assert.ok(m.notes.length);
  assert.ok(rowPitch({ mount: 'flat', tilt: 25, pitchMode: 'gcr', gcr: 2 }, T).errors.length);
});

test('eğik çatı (çatı düzleminde): modül plan derinliği = eğik boy·cos(eğim); sıra adımı boşluklu', () => {
  const r = layoutArray({ ...BASE, mount: 'inplane', tilt: 30, rowGap: 0.2, boundary: rectR(0, 0, 10, 10), nRows: 2, gapY: 0.02 });
  const c = Math.cos(30 * Math.PI / 180);
  near(r.modules[0].d, 2 * c, 1e-12);
  near(r.pitch.pitch, (4.02 + 0.2) * c, 1e-12);
  assert.equal(r.pitch.mode, 'inplane');
});

test('hatalı girdiler ve yardımcılar', () => {
  assert.equal(layoutArray({ boundary: [[0, 0], [1, 1]] }).ok, false);
  assert.equal(layoutArray({ boundary: rectR(0, 0, 5, 5), module: {} }).ok, false);
  const empty = layoutArray({ ...BASE, boundary: rectR(0, 0, 3, 3) });
  assert.ok(empty.ok && empty.totals.modules === 0 && empty.notes.length);
  assert.deepEqual(cleanRing([[0, 0], [1, 0], [1, 0], [1, 1], [0, 0]]), [[0, 0], [1, 0], [1, 1]]);
  const geo = { boundary: { pts: rectR(0, 0, 10, 10), margin: 0, closed: true }, obstacles: [{ pts: rectR(4, 4, 6, 6), margin: 0, closed: true }], paths: [], uRange: [-1, 11] };
  assert.deepEqual(freeIntervals(geo, 4.5, 1).map((x) => x.map((v) => +v.toFixed(9))), [[0, 4], [6, 10]]);
  assert.deepEqual(freeIntervals(geo, 0, 2).map((x) => x.map((v) => +v.toFixed(9))), [[0, 10]]);
});
