// rc.9 parsel ölçüleri: elipsoit alanı bağımsız yöntemlerle (∬ dA / k², ∬ M N cosφ), köşe numarası, öznitelik adları; çeviriler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../src/geo/parcel.js';
import * as C from '../src/geo/crs.js';
import { findCrossings, signedArea, pointInRing } from '../src/geo/common.js';
import { extractCalls, checkCatalog } from '../tools/i18n-extract.mjs';
import { LANGS } from '../src/i18n.js';

const D = Math.PI / 180, near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (fark ${Math.abs(a - b)}, sınır ${tol})`);
const poly = (points, ...holes) => ({ rings: [{ points, hole: false, part: 0 }, ...holes.map((h) => ({ points: h, hole: true, part: 0 }))] });

test('elipsoit alanı (TM): üçgenler üzerinde ∬ 1/k² ile aynı', () => {
  for (const [id, e0] of [['TUREF/TM33', 620000], ['ED50/UTM36', 340000], ['TUREF/TM33/Z', 11380000]]) for (const L of [40, 5000, 60000]) {
    const p = [[0, 0], [1, 0.1], [1.2, 0.9], [0.5, 0.6], [-0.1, 1.1]].map(([x, y]) => [e0 + L * x, 4350000 + L * y]), pr = C.projectionOf(id), m = 30;
    let s = 0; // ilk köşeden işaretli yelpaze; her üçgen m² eş parçaya bölünür, kenar ortaları kuralı (2. derece kesin)
    for (let i = 1; i + 1 < p.length; i++) {
      const u = [(p[i][0] - p[0][0]) / m, (p[i][1] - p[0][1]) / m], v = [(p[i + 1][0] - p[0][0]) / m, (p[i + 1][1] - p[0][1]) / m], a = (u[0] * v[1] - u[1] * v[0]) / 2;
      const w = (q, r) => { const [la, lo] = pr.inverse(p[0][0] + q * u[0] + r * v[0], p[0][1] + q * u[1] + r * v[1]); return pr.factors(la, lo).scale ** -2; };
      for (let q = 0; q < m; q++) for (let r = 0; q + r < m; r++) {
        s += a / 3 * (w(q + 0.5, r) + w(q, r + 0.5) + w(q + 0.5, r + 0.5));
        if (q + r < m - 1) s += a / 3 * (w(q + 0.5, r + 1) + w(q + 1, r + 0.5) + w(q + 0.5, r + 0.5));
      }
    }
    near(P.ellipsoidRingArea(id, p), s, Math.max(1e-5, 1e-10 * s), `${id} ${L} m`);
    near(P.ellipsoidRingArea(id, [...p].reverse()), -s, Math.max(1e-5, 1e-10 * s));
  }
});
test('elipsoit alanı (coğrafi): enlem-boylam dikdörtgeninde ∬ M N cosφ ile aynı; bütün elipsoit', () => {
  for (const id of ['TUREF', 'ED50', 'WGS84']) for (const d of [0.001, 1]) {
    const la = 39, lo = 32, r = [[lo, la], [lo + d, la], [lo + d, la + d], [lo, la + d]], el = C.crsOf(id).ellipsoid, n = 2000, h = d / n;
    let s = 0;
    for (let i = 0; i <= n; i++) { const { M, N } = C.curvature(el, la + i * h); s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * M * N * Math.cos((la + i * h) * D); }
    s *= h * D / 3 * d * D;
    near(P.ellipsoidRingArea(id, r), s, 1e-6 + 1e-11 * s, id);
  }
  const { a, b, e } = C.ELLIPSOIDS.GRS80, total = 2 * Math.PI * a * a + Math.PI * b * b / e * Math.log((1 + e) / (1 - e)); // elipsoit yüzeyi (kapalı biçim)
  const strips = [-180, -90, 0, 90].reduce((q, x) => q + P.ellipsoidRingArea('TUREF', [[x, -90], [x + 90, -90], [x + 90, 90], [x, 90]]), 0);
  near(strips / total, 1, 1e-12);
});
test('aynı parsel iki sistemde aynı elipsoit alanını ve uzunluğu verir', () => {
  const a = [[560000, 4400000], [560080, 4400010], [560070, 4400075], [559990, 4400050]], g = a.map((p) => C.toGeodetic('TUREF/TM33', ...p)), b = g.map((q) => C.fromGeodetic('TUREF/UTM36/Z', ...q)), d = g.map(([la, lo]) => [lo, la]);
  const m = (p, crs) => P.measureParcel(poly(p), { crs, planeCrs: crs === 'TUREF' ? 'TUREF/TM33' : null });
  const [x, y, z] = [m(a, 'TUREF/TM33'), m(b, 'TUREF/UTM36/Z'), m(d, 'TUREF')];
  near(x.ellipsoidArea, y.ellipsoidArea, 1e-4); near(x.ellipsoidArea, z.ellipsoidArea, 0.01, 'kenar tanımı farkı'); near(x.planeArea, z.planeArea, 1e-4); near(x.planeArea, Math.abs(signedArea(a)), 1e-9);
  assert.ok(Math.abs(y.planeArea - x.planeArea) > 1, 'UTM düzlem alanı 0,9996² ile küçülür');
  x.sides.forEach((s, i) => { near(s.ellipsoid, y.sides[i].ellipsoid, 1e-6); near(s.ellipsoid, z.sides[i].ellipsoid, 1e-6); near(s.plane, Math.hypot(a[(i + 1) % 4][0] - a[i][0], a[(i + 1) % 4][1] - a[i][1]), 1e-9); });
  near(x.planePerimeter, x.sides.reduce((s, q) => s + q.plane, 0), 1e-9);
  // meridyen boyunca uzunluk = yay (M'nin orta değeri)
  near(P.ellipsoidLength('TUREF', [33, 39], [33, 39.001]), C.curvature(C.ELLIPSOIDS.GRS80, 39.0005).M * 0.001 * D, 1e-6);
});
test('ölçü: delik düşülür; bilinmeyen sistem ve eksik parametre açıkça null', () => {
  const o = [[500000, 4300000], [500100, 4300000], [500100, 4300100], [500000, 4300100]], h = [[500010, 4300010], [500020, 4300010], [500020, 4300020], [500010, 4300020]];
  const m = P.measureParcel(poly(o, h), { crs: 'TUREF/TM33' });
  assert.equal(m.planeArea, 9900); near(m.ellipsoidArea, 9900, 0.001); assert.equal(m.sides.length, 8); assert.deepEqual(m.notes, []);
  const u = P.measureParcel(poly(o));
  assert.equal(u.units, null); assert.equal(u.planeArea, 10000); assert.equal(u.ellipsoidArea, null); assert.equal(u.sides[0].ellipsoid, null); assert.equal(u.notes.length, 1);
  const g = P.measureParcel(poly([[33, 39], [33.001, 39], [33, 39.001]]), { crs: 'WGS84' });
  assert.equal(g.planeArea, null); assert.ok(g.ellipsoidArea > 4000 && g.notes.length === 1);
  const e = P.measureParcel(poly(o), { crs: 'ED50/TM33', planeCrs: 'TUREF/TM33' });
  assert.equal(e.planeArea, null); assert.deepEqual(e.notes, ['dönüşüm parametresi yok']); near(e.ellipsoidArea, 10000, 0.001);
});
test('köşe numaraları: kuzeybatıdan saat yönünde; seçenekler', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]], xy = (l) => l.map((q) => `${q.no}:${q.x},${q.y}`).join(' ');
  assert.equal(xy(P.numberVertices(sq)), '1:0,10 2:10,10 3:10,0 4:0,0'); assert.equal(xy(P.numberVertices([...sq].reverse())), '1:0,10 2:10,10 3:10,0 4:0,0');
  assert.equal(xy(P.numberVertices(sq, { direction: 'ccw', prefix: 'K', from: 5 })), 'K5:0,10 K6:0,0 K7:10,0 K8:10,10');
  assert.equal(xy(P.numberVertices(sq, { start: 'first', direction: 'file' })), '1:0,0 2:10,0 3:10,10 4:0,10');
  assert.deepEqual(P.numberVertices([]), []);
  assert.deepEqual(P.removeDuplicateVertices([[0, 0], [0, 0], [1, 0], [1, 1], [0, 0]]), { points: [[0, 0], [1, 0], [1, 1]], removed: 2 });
});
test('öznitelik adları: kural gösterilir, bilinmeyen null, çelişki bildirilir', () => {
  const r = P.recogniseParcel({ 'Ada No': 101, PARSELNUMA: ' 7 ', 'İL': 'Ankara', 'İLÇE ADI': 'Çankaya', Mahalle: 'Kızılay', ilgi: 'x', ADALET: 3 });
  assert.deepEqual([r.ada.value, r.parsel.value, r.il.value, r.ilce.value, r.mahalle.value], ['101', '7', 'Ankara', 'Çankaya', 'Kızılay']);
  assert.match(r.ada.rule, /"Ada No"/); assert.match(r.parsel.rule, /10 harfte/); assert.deepEqual(r.conflicts, []);
  const p = P.recogniseParcel({ 'Ada/Parsel': '12/34' }); assert.equal(p.ada.value, '12'); assert.equal(p.parsel.value, '34'); assert.equal(P.recogniseParcel({ 'Ada/Parsel': 'yok' }).ada, null);
  const c = P.recogniseParcel({ Ada: 1, AdaNo: 2 }); assert.equal(c.ada, null); assert.match(c.conflicts[0], /Ada = 1; AdaNo = 2/);
  for (const q of [{}, null, { name: '101/7', aciklama: 'ada 5' }, { ada: '' }, { ada: null }]) { const n = P.recogniseParcel(q); assert.equal(n.ada, null); assert.equal(n.parsel, null); }
  assert.equal(P.recogniseParcel({ ILCE: 'a' }).ilce.value, 'a'); assert.equal(P.recogniseParcel({ ILCE: 'a' }).il, null);
});
test('kesişme denetimi: bütün çiftlerin kaba kuvvet denetimiyle aynı', () => {
  let s = 42; const u = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let k = 0; k < 40; k++) {
    const n = 25, p = Array.from({ length: n }, () => [500000 + 100 * u(), 4300000 + 100 * u()]), want = new Set();
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) if (!(i === 0 && j === n - 1)) {
      const [a, b, c, d] = [p[i], p[i + 1], p[j], p[(j + 1) % n]];
      if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) want.add(`${i} ${j}`);
    }
    const got = new Set(findCrossings([p], { maxHits: 1e6 }).hits.map((h) => { assert.equal(h.kind, 'cross'); return [h.a[1], h.b[1]].sort((x, y) => x - y).join(' '); }));
    assert.deepEqual([...got].sort(), [...want].sort());
  }
  assert.equal(findCrossings([[[0, 0], [1, 1], [1, 0], [0, 1]], [[5, 5], [6, 6], [6, 5], [5, 6]]], { maxHits: 1 }).finished, false);
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual([[0, 5], [1, 5], [11, 5], [10, 10], [-1, 10]].map((q) => pointInRing(q, sq)), [0, 1, -1, 0, -1]);
});
test('tek geçişli TM hesabı: rastgele parsellerde inverse ve factors ile kurulan integralle aynı', () => {
  let s = 11; const u = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, G = [[0.5 - Math.sqrt(0.15), 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(0.15), 5 / 18]];
  const zone = (el, la) => { const q = Math.sin(la * D); return el.b * el.b / 2 * (q / (1 - el.e2 * q * q) + Math.atanh(el.e * q) / el.e); }, tm = C.SYSTEMS.filter((c) => c.kind === 'tm');
  for (let k = 0; k < 400; k++) {
    const c = tm[k % tm.length], el = c.ellipsoid, pr = C.projectionOf(c), R = [1, 50, 2000, 40000][k % 4], n = 3 + Math.floor(12 * u()), [x, y] = pr.forward(k % 9 ? 36 + 6 * u() : 80 * u(), c.cm + (k % 9 ? 4 : 50) * (u() - 0.5));
    const p = Array.from({ length: n }, (_, i) => { const a = 2 * Math.PI * i / n, q = R * (0.3 + 0.7 * u()); return [x + q * Math.cos(a), y + q * Math.sin(a)]; }), S0 = zone(el, pr.inverse(...p[0])[0]);
    let sum = 0;
    const sides = p.map((a, i) => {
      const b = p[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), m = Math.max(1, Math.ceil(L / 10000));
      let q = 0;
      for (let j = 0; j < m; j++) for (const [g, w] of G) {
        const v = (j + g) / m, [la, lo] = pr.inverse(a[0] + v * dx, a[1] + v * dy), f = pr.factors(la, lo), e = f.convergence * D;
        q += w / m / f.scale; sum += (zone(el, la) - S0) * (dx * Math.cos(e) + dy * Math.sin(e)) / (f.scale * C.curvature(el, la).N * Math.cos(la * D)) * w / m;
      }
      return L * q;
    });
    const r = P.measureParcel(poly(p), { crs: c.id });
    near(r.ellipsoidArea, Math.abs(sum), 1e-6 + 1e-10 * Math.abs(sum), `${c.id} ${R} m`); near(P.ellipsoidRingArea(c, p), -sum, 1e-6 + 1e-10 * Math.abs(sum));
    assert.deepEqual(r.sides.map((q) => [q.ring, q.from, q.to]), p.map((_, i) => [1, i + 1, (i + 1) % n + 1])); assert.equal(r.sides, r.sides);
    sides.forEach((L, i) => { near(r.sides[i].ellipsoid, L, 1e-9 + 1e-13 * L); near(P.ellipsoidLength(c, p[i], p[(i + 1) % n]), L, 1e-9 + 1e-13 * L); });
  }
  // menzil dışı: uzunluk da alan da sayı değil
  const far = P.measureParcel(poly([[9e9, 0], [9e9 + 1, 0], [9e9, 1]]), { crs: 'TUREF/TM33' }); assert.equal(far.ellipsoidArea, null); assert.equal(far.sides[0].ellipsoid, null); assert.equal(far.planeArea, 0.5);
});
test('hız: 100 000 köşeli parselin ölçüleri bir saniyenin altında', () => {
  const n = 100000, p = Array.from({ length: n }, (_, i) => [500000 + 5000 * Math.cos(2 * Math.PI * i / n), 4300000 + 5000 * Math.sin(2 * Math.PI * i / n)]), t0 = performance.now();
  const m = P.measureParcel(poly(p), { crs: 'TUREF/TM33' }), ms = performance.now() - t0;
  near(m.planeArea, Math.PI * 25e6, 1); assert.ok(ms < 1000, `${ms} ms`);
});
test('çeviriler: 12 dilde bütün iletiler, yer tutucular eksiksiz', () => {
  const dir = new URL('../src/geo/', import.meta.url), used = new Map();
  for (const f of fs.readdirSync(dir)) for (const c of extractCalls(fs.readFileSync(new URL(f, dir), 'utf8'))) { assert.ok(!c.dynamic, `${f}:${c.line}`); used.set(c.key, { plural: false }); }
  const langs = fs.readdirSync(new URL('../src/locales/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.equal(langs.length, 12); assert.ok(langs.every((l) => LANGS.some((q) => q.code === l)));
  for (const l of langs) {
    const r = checkCatalog(used, JSON.parse(fs.readFileSync(new URL(`../src/locales/${l}/rc9-geo.json`, import.meta.url), 'utf8')));
    assert.deepEqual([r.missing, r.stale, r.empty, r.mismatch], [[], [], [], []], l);
  }
});
