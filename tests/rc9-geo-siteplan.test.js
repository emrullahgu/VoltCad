// rc.9 vaziyet planı: yerleşim, kuzey, koordinat ağı, ölçek çubuğu, parsel yazıları, yapı yaklaşma alanı, sınıra uzaklık.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/geo/siteplan.js';
import { projectionOf } from '../src/geo/crs.js';
import { findCrossings, pointInRing, signedArea } from '../src/geo/common.js';
import { measureParcel } from '../src/geo/parcel.js';

const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (sınır ${tol})`);
const nearPt = (p, q, tol, m) => { near(p[0], q[0], tol, m); near(p[1], q[1], tol, m); };
const E = 500000, N = 4300000;
const ring = (points, hole = false) => ({ points: points.map(([x, y]) => [E + x, N + y]), hole, part: 0 });
const place = (o = {}) => { const r = S.makePlacement({ crs: 'TUREF/TM33', origin: [E, N], unit: 'm', ...o }); assert.equal(r.ok, true, r.problem); return r.placement; };
function rng(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

// ------------------------------------------------------------------ yerleşim ve kuzey
test('yerleşim: üç birim, dönüklük, iki yön, kayıt JSON\'dan aynen geri gelir', () => {
  nearPt(S.toDrawing(place({ unit: 'mm' }), [E + 1.5, N - 2]), [1500, -2000], 0); nearPt(S.toDrawing(place({ unit: 'cm', at: [10, 20] }), [E + 1, N]), [110, 20], 0);
  assert.deepEqual(S.toDrawing(place({ rotation: 90 }), [E + 3, N + 1]), [-1, 3], '90° tam değer, saat yönünün tersine');
  assert.deepEqual(S.toDrawing(place({ unit: 'cm' }), [E, N, 2.5]), [0, 0, 250]);
  for (const unit of ['mm', 'cm', 'm']) for (const rotation of [0, 17.3, -90, 180, 271, 720]) {
    const pl = place({ unit, rotation, at: [123.4, -55] }), p = [E + 812.345, N - 77.001, 912.5], b = S.toGrid(pl, S.toDrawing(pl, p));
    nearPt(b, p, 2e-9); near(b[2], p[2], 1e-9);
    const again = S.readPlacement(JSON.parse(JSON.stringify(pl))); assert.deepEqual(again.placement, pl); assert.ok(Object.isFrozen(again.placement));
  }
  assert.equal(S.toDrawing(place(), [E, N]).length, 2); assert.equal(S.placeRings(place({ unit: 'cm' }), [ring([[1, 0], [2, 0], [2, 1]], true)])[0].hole, true);
});
test('yerleşim: geçersiz girdi ve tanınmayan kayıt reddedilir', () => {
  const code = (o) => { const r = S.makePlacement({ crs: 'TUREF/TM33', origin: [E, N], unit: 'm', ...o }); assert.equal(r.ok, false); assert.ok(r.problem); return r.code; };
  assert.equal(code({ crs: 'WGS84' }), 'crs'); assert.equal(code({ crs: 'WEBMERC' }), 'crs'); assert.equal(code({ crs: 'yok' }), 'crs');
  assert.equal(code({ origin: [NaN, 0] }), 'origin'); assert.equal(code({ origin: ['5', 1] }), 'origin'); assert.equal(code({ at: null }), 'origin');
  for (const unit of ['inch', undefined, null, 'constructor']) assert.equal(S.makePlacement({ origin: [0, 0], unit }).code, 'unit');
  assert.equal(code({ rotation: Infinity }), 'rotation');
  for (const r of [null, {}, { ...place(), version: 2 }, { ...place(), kind: 'x' }]) assert.equal(S.readPlacement(r).code, 'record');
  assert.equal(S.readPlacement({ ...place(), unit: 'ft' }).code, 'unit');
  assert.deepEqual(S.suggestOrigin([[486123.4, 4412345], [486323, 4412545], [NaN, 1]]), [486200, 4412400]); assert.equal(S.suggestOrigin([]), null);
});
test('kuzey: coğrafi kuzey, meridyenin çizimdeki doğrultusuyla aynı', () => {
  const P = projectionOf('TUREF/TM33');
  for (const [lat, lon] of [[39, 34.4], [39, 31.6], [37, 33]]) for (const rotation of [0, 25, -130]) {
    const at = P.forward(lat, lon), pl = place({ rotation, unit: 'mm', origin: at }), n = S.northArrow(pl), a = S.toDrawing(pl, P.forward(lat - 1e-4, lon)), b = S.toDrawing(pl, P.forward(lat + 1e-4, lon)), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    nearPt(n.true.dir, [(b[0] - a[0]) / L, (b[1] - a[1]) / L], 1e-8, `${lat} ${lon} ${rotation}`);
    const g = S.toDrawing(pl, [at[0], at[1] + 1]); nearPt(n.grid.dir, [g[0] / 1000, g[1] / 1000], 1e-6);
  }
  const at = P.forward(39, 34.4), pl = place({ origin: at, rotation: S.rotationForTrueNorth('TUREF/TM33', at) }); near(S.northArrow(pl).true.angle, 90, 1e-12);
  assert.ok(S.northArrow(place({ origin: at })).true.angle > 90, 'orta meridyenin doğusunda coğrafi kuzey grid kuzeyinin batısındadır');
  const u = S.northArrow(place({ crs: null })); assert.equal(u.true, null); assert.equal(u.convergence, null); assert.match(u.texts[1], /kontrol edilemedi/); assert.equal(u.grid.angle, 90);
  assert.equal(S.rotationForTrueNorth('WGS84', [33, 39]), null); assert.equal(S.northArrow(place(), [9e9, 0]).true, null);
});

// ------------------------------------------------------------------ ağ ve çubuk
test('koordinat ağı: yuvarlak adım, çarpı sayısı, etiketler', () => {
  assert.deepEqual([[1000, 100], [500, 50], [200, 20], [2500, 250], [250, 25], [2000, 200], [5000, 500]].map(([s]) => S.roundStep(s / 10)), [100, 50, 20, 250, 25, 200, 500]);
  assert.ok(Number.isNaN(S.roundStep(0))); assert.ok(Number.isNaN(S.roundStep(NaN)));
  const pl = place({ unit: 'cm', origin: [486200, 4412400] }), g = S.coordinateGrid({ placement: pl, scale: 1000, window: [-21000, -14850, 21000, 14850] });
  assert.equal(g.step, 100); assert.deepEqual([g.crosses.length, g.lines.length, g.labels.length], [5 * 3, 0, 5 + 3]); // 420 × 297 m
  assert.deepEqual([...new Set(g.crosses.map((c) => c.x))], [486000, 486100, 486200, 486300, 486400]);
  for (const c of g.crosses) { nearPt(S.toGrid(pl, c.at), [c.x, c.y], 1e-6); for (const [a, b] of c.segments) near(Math.hypot(b[0] - a[0], b[1] - a[1]), 500, 1e-6, '5 mm × 1000 = 5 m'); }
  const x = g.labels.find((l) => l.axis === 'x'); assert.equal(x.text, 'Y=486000'); assert.equal(x.angle, 90); assert.deepEqual(x.at, [-20000, -14850]); assert.equal(g.labels.find((l) => l.axis === 'y').text, 'X=4412300');
  const l = S.coordinateGrid({ placement: pl, scale: 1000, window: [-21000, -14850, 21000, 14850], style: 'line', step: 0.5 + 99.5 }); assert.equal(l.lines.length, 8); assert.equal(l.crosses.length, 0);
});
test('koordinat ağı: dönük yerleşimde çizgiler pencerede kalır ve değerleri doğrudur', () => {
  const pl = place({ rotation: 33, unit: 'mm' }), w = [-150000, -90000, 170000, 110000], g = S.coordinateGrid({ placement: pl, scale: 500, window: w, style: 'line' });
  assert.ok(g.lines.length > 8);
  for (const q of g.lines) for (const p of [q.from, q.to]) {
    near(S.toGrid(pl, p)[q.axis === 'x' ? 0 : 1], q.value, 1e-6); assert.ok(p[0] >= w[0] - 1e-3 && p[0] <= w[2] + 1e-3 && p[1] >= w[1] - 1e-3 && p[1] <= w[3] + 1e-3);
    assert.ok([p[0] - w[0], p[0] - w[2], p[1] - w[1], p[1] - w[3]].some((d) => Math.abs(d) < 1e-3), 'uç, pencere kenarında');
  }
  const c = S.coordinateGrid({ placement: pl, scale: 500, window: w }); let want = 0;
  for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) { const q = S.toDrawing(pl, [E + 50 * i, N + 50 * j]); if (q[0] >= w[0] && q[0] <= w[2] && q[1] >= w[1] && q[1] <= w[3]) want++; }
  assert.equal(c.crosses.length, want); assert.ok(c.labels.every((q) => q.angle > -90 && q.angle <= 90));
});
test('koordinat ağı ve ölçek çubuğu: sınırlar ve geçersiz girdi', () => {
  const o = { placement: place(), scale: 1000, window: [0, 0, 1000, 1000] };
  assert.equal(S.coordinateGrid({ ...o, step: 0.001 }).code, 'count'); assert.equal(S.coordinateGrid({ ...o, step: 1e-300 }).code, 'count'); assert.equal(S.coordinateGrid({ ...o, step: -1 }).code, 'step');
  assert.equal(S.coordinateGrid({ ...o, scale: 0 }).code, 'window'); assert.equal(S.coordinateGrid({ ...o, window: [0, 0, 0, 1] }).code, 'window'); assert.equal(S.coordinateGrid({ ...o, window: [0, 0, NaN, 1] }).code, 'window');
  const b = S.scaleBar({ scale: 500, unit: 'cm' }); assert.deepEqual([b.step, b.length, b.width], [10, 50, 5000]); assert.deepEqual(b.labels.map((l) => l.text), ['0', '10', '20', '30', '40', '50 m']);
  assert.deepEqual(b.boxes[1], { box: [1000, 0, 2000, 100], filled: false });
  assert.deepEqual(S.scaleBar({ scale: 25000, unit: 'm' }).labels.map((l) => l.text), ['0', '500', '1000', '1500', '2000', '2500 m']);
  assert.equal(S.scaleBar({ scale: 100000, unit: 'm' }).labels.at(-1).text, '10 km'); assert.equal(S.scaleBar({ scale: 5, unit: 'mm' }).labels[1].text, '0,1');
  for (let s = 1; s < 1e6; s = s * 1.37 + 1) { const q = S.scaleBar({ scale: s, unit: 'm' }), mm = q.length / s * 1000; assert.ok(mm >= 50 && mm <= 100.001, `1:${s} → ${mm} mm`); assert.equal(q.boxes.length, q.labels.length - 1); }
  assert.equal(S.scaleBar({ scale: NaN, unit: 'm' }).code, 'scale'); assert.equal(S.scaleBar({ scale: 100 }).code, 'unit');
});

// ------------------------------------------------------------------ yazılar
test('parsel yazısı: kaynaklar ayrı, eksik değerde yargı yok', () => {
  const kinds = (r) => r.lines.map((l) => l.kind).join(' '), line = (r, k) => r.lines.find((l) => l.kind === k).text;
  const a = S.parcelLabel({ ada: 101, parsel: '7', deedArea: 1234.5, area: 1236 });
  assert.equal(a.title, '101/7'); near(a.difference, 1.5, 1e-9); assert.equal(a.status, 'unchecked'); assert.equal(line(a, 'deed'), 'Tapu alanı (girilen): 1.234,50 m²'); assert.equal(line(a, 'difference'), 'Alan farkı: +1,50 m² (+0,12 %)'); assert.match(line(a, 'status'), /kontrol edilemedi/);
  assert.equal(S.parcelLabel({ deedArea: 100, area: 98, tolerance: 2 }).status, 'within'); const over = S.parcelLabel({ deedArea: 100, area: 98, tolerance: 1.5 }); assert.equal(over.status, 'over'); assert.match(line(over, 'difference'), /-2,00 m²/);
  for (const o of [{ area: 5 }, { deedArea: 5 }, { deedArea: '5', area: 5, tolerance: 9 }, { deedArea: 0, area: 5 }, { deedArea: NaN, area: 5 }, {}]) { const r = S.parcelLabel(o); assert.equal(r.difference, null); assert.equal(r.status, 'unchecked'); assert.match(line(r, 'difference'), /kontrol edilemedi/); assert.equal(kinds(r), 'deed area difference'); }
  assert.equal(S.parcelLabel({ parsel: 7 }).title, 'Parsel 7'); assert.equal(S.parcelLabel({ ada: 1, parsel: ' ' }).title, 'Ada 1'); assert.match(line(S.parcelLabel({ area: 12345678.9, areaKind: 'ellipsoid' }), 'area'), /elipsoit.*12\.345\.678,90/);
});
test('yazı yeri: sınıra en uzak nokta, delikten kaçar', () => {
  const sq = ring([[0, 0], [10, 0], [10, 10], [0, 10]]); nearPt(S.labelPoint([sq]).at, [E + 5, N + 5], 0.05); near(S.labelPoint([sq]).radius, 5, 0.02);
  const h = S.labelPoint([sq, ring([[3, 3], [3, 7], [7, 7], [7, 3]], true)]); assert.ok(Math.hypot(h.at[0] - E - 5, h.at[1] - N - 5) > 2.8); near(h.radius, 3 / (1 + Math.SQRT1_2), 0.02, 'dış köşe ile delik köşesi arasındaki daire');
  const L = S.labelPoint([ring([[0, 0], [30, 0], [30, 4], [4, 4], [4, 40], [0, 40]])]); near(L.radius, 4 / (1 + Math.SQRT1_2), 0.06, 'L köşesinin iç teğet dairesi: r = 4 / (1 + √2/2)');
  const big = S.labelPoint([{ ...sq, part: 0 }, { ...ring([[100, 0], [150, 0], [150, 50], [100, 50]]), part: 1 }]); nearPt(big.at, [E + 125, N + 25], 0.1);
  near(S.labelPoint([ring([[0, 0], [1000, 0], [1000, 0.01], [0, 0.01]])]).radius, 0.005, 0.005); assert.equal(S.labelPoint([ring([[0, 0], [1, 1], [2, 2]])]), null); assert.equal(S.labelPoint([]), null);
});
test('kenar yazıları: dışarıda / içeride, okunur açı, halka yönünden bağımsız', () => {
  const sq = [[0, 0], [20, 0], [20, 10], [0, 10]], hole = [[5, 3], [8, 3], [8, 6], [5, 6]];
  for (const pts of [sq, [...sq].reverse()]) for (const rotation of [0, 100]) for (const inside of [false, true]) {
    const rings = [ring(pts), ring(hole, true)], pl = place({ unit: 'mm', rotation }), l = S.sideLabels(rings, { placement: pl, scale: 200, inside });
    assert.equal(l.length, 8);
    for (const q of l) {
      const p = S.toGrid(pl, q.at), inP = pointInRing(p, rings[0].points) > 0 && pointInRing(p, rings[1].points) < 0; assert.equal(inP, inside); assert.ok(q.angle > -90 && q.angle <= 90);
    }
    assert.deepEqual(l.slice(0, 4).map((q) => q.text).sort(), ['10,00', '10,00', '20,00', '20,00']);
  }
  const u = S.sideLabels([ring([[0, 0], [0, 0], [3, 4], [0, 4]])], { placement: place({ crs: null }), scale: 100, kind: 'ellipsoid' }); assert.equal(u.length, 3); assert.equal(u[0].text, 'kontrol edilemedi');
  near(S.sideLabels([ring(sq)], { placement: place(), scale: 100 })[0].at[1], -0.2, 1e-9, '2 mm × 100');
});
test('köşe tablosu: Y sağa, X yukarı; numara halkadan halkaya sürer', () => {
  const v = S.vertexTable([ring([[0, 0], [20, 0], [20, 10], [0, 10]]), ring([[5, 3], [8, 3], [8, 6]], true)]);
  assert.deepEqual(v.columns.slice(0, 3), ['Köşe no', 'Y (sağa)', 'X (yukarı)']); assert.equal(v.rows.length, 7); assert.deepEqual(v.rows[0].cells, ['1', '500000,00', '4300010,00', '1-2', '20,00']);
  assert.deepEqual(v.rows.map((r) => r.no), ['1', '2', '3', '4', '5', '6', '7']); assert.equal(v.rows[3].cells[3], '4-1'); assert.equal(v.rows[6].cells[3], '7-5'); assert.equal(v.rows[4].ring, 2);
});

// ------------------------------------------------------------------ yapı yaklaşma alanı
const all = (rings, d) => rings.map((r) => r.points.map(() => d));
const area = (r) => { assert.equal(r.status, 'ok', r.message); return r.area; };
/** Noktanın kenara gerçek uzaklığı */
const dist = (p, s) => { const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1], u = Math.max(0, Math.min(1, ((p[0] - s.from[0]) * dx + (p[1] - s.from[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p[0] - s.from[0] - u * dx, p[1] - s.from[1] - u * dy); };
/** Kural: kenar yalnız iç tarafındaki (ya da ucunun ötesindeki) noktayı etkiler. ccw: iç taraf solda */
const gapTo = (p, s, ccw) => { const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1], px = p[0] - s.from[0], py = p[1] - s.from[1], u = (px * dx + py * dy) / (dx * dx + dy * dy), side = (dx * py - dy * px) * (ccw ? 1 : -1); return u > 0 && u < 1 && side < 0 ? Infinity : dist(p, s); };
const within = (p, rings) => rings.reduce((v, r) => (pointInRing(p, r.points) > 0 ? !v : v), false);

test('yaklaşma: elle hesaplanan alanlar', () => {
  const r = [ring([[0, 0], [20, 0], [20, 30], [0, 30]])];
  near(area(S.setbackArea(r, [[5, 3, 4, 2]])), 15 * 21, 1e-6); near(area(S.setbackArea(r, all(r, 0))), 600, 1e-6); near(area(S.setbackArea([ring([...r[0].points].map(([x, y]) => [x - E, y - N]).reverse())], [[4, 3, 5, 2]])), 15 * 21, 1e-6, 'saat yönünde yazılmış sınır');
  const L = [ring([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]])]; // iç köşe (10, 10)
  near(area(S.setbackArea(L, all(L, 2))), 26 * 6 + 6 * 20, 1e-6); near(area(S.setbackArea(L, all(L, 2), { corners: 'round' })), 26 * 6 + 6 * 20 + (4 - Math.PI), 1e-3, 'iç köşede çeyrek daire');
  const T = [ring([[0, 0], [40, 0], [40, 30], [15, 30]])], want = (() => { // dışbükey: yarı düzlemlerin kesişimi
    const p = T[0].points, d = [5, 1, 3, 2]; let q = p.map((a) => a.slice());
    p.forEach((a, i) => { const b = p[(i + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], h = (v) => (v[0] - a[0]) * n[0] + (v[1] - a[1]) * n[1] - d[i], o = []; q.forEach((v, k) => { const w = q[(k + 1) % q.length], hv = h(v), hw = h(w); if (hv >= 0) o.push(v); if (hv * hw < 0) o.push([v[0] + (w[0] - v[0]) * hv / (hv - hw), v[1] + (w[1] - v[1]) * hv / (hv - hw)]); }); q = o; });
    return Math.abs(signedArea(q));
  })();
  near(area(S.setbackArea(T, [[5, 1, 3, 2]])), want, 1e-5);
});
test('yaklaşma: delik, parçalara ayrılma, delikli sonuç, kalmayan alan', () => {
  const r = [ring([[0, 0], [40, 0], [40, 40], [0, 40]]), ring([[18, 18], [18, 22], [22, 22], [22, 18]], true)], s = S.setbackArea(r, all(r, 3));
  near(area(s), 34 * 34 - 100, 1e-5); assert.deepEqual(s.pieces[0].rings.map((q) => q.hole), [false, true]); near(measureParcel(s.pieces[0]).planeArea, s.area, 1e-5, 'parça, ölçü işlevlerine olduğu gibi verilir');
  near(area(S.setbackArea(r, all(r, 3), { corners: 'round' })), 34 * 34 - (16 + 4 * 12 + 9 * Math.PI), 5e-3);
  const H = [ring([[0, 0], [10, 0], [10, 8], [20, 8], [20, 0], [30, 0], [30, 20], [20, 20], [20, 12], [10, 12], [10, 20], [0, 20]])], h = S.setbackArea(H, all(H, 2.5));
  assert.equal(h.pieces.length, 2); near(h.area, 2 * 5 * 15, 1e-5); assert.match(h.message, /2 parça/); assert.ok(h.pieces.every((p) => p.rings.length === 1));
  const n = S.setbackArea([r[0]], all([r[0]], 21)); assert.equal(n.status, 'none'); assert.equal(n.area, 0); assert.deepEqual(n.pieces, []); assert.match(n.message, /kalmıyor/);
  assert.equal(S.setbackArea([r[0]], all([r[0]], 20)).status, 'none', 'tam orta çizgi: alan yok');
});
test('yaklaşma: boş girdi "kontrol edilemedi", geçersiz girdi ve bozuk sınır hata', () => {
  const r = [ring([[0, 0], [20, 0], [20, 30], [0, 30]])];
  for (const v of [null, undefined, '']) { const u = S.setbackArea(r, [[5, v, 4, 2]]); assert.equal(u.status, 'unchecked'); assert.equal(u.area, null); assert.deepEqual(u.missing, [{ ring: 0, side: 1 }]); assert.match(u.message, /kontrol edilemedi/); assert.deepEqual(u.pieces, []); }
  assert.equal(S.setbackArea(r).missing.length, 4);
  for (const v of [-1, NaN, Infinity, '3']) { const u = S.setbackArea(r, [[5, 3, v, 2]]); assert.equal(u.status, 'error'); assert.match(u.message, /3\. kenar/); }
  const bow = [ring([[0, 0], [10, 10], [10, 0], [0, 11]])]; assert.match(S.setbackArea(bow, all(bow, 1)).message, /kendini kesiyor/); assert.equal(S.setbackArea([], []).status, 'error');
  const many = [ring(Array.from({ length: 601 }, (_, i) => [50 * Math.cos(i * Math.PI / 300.5), 50 * Math.sin(i * Math.PI / 300.5)]))]; assert.match(S.setbackArea(many, all(many, 1)).message, /601.*600/);
  const dup = [ring([[0, 0], [20, 0], [20, 0], [20, 30], [0, 30]])]; assert.equal(S.setbackSides(dup).length, 4); near(area(S.setbackArea(dup, [[5, null, 3, 4, 2]])), 15 * 21, 1e-6, 'sıfır uzunluklu kenara mesafe sorulmaz');
});
/** p'den s kenarının en yakın yerine düz giden yol parselin içinde mi: kenarın arkasından gelmez ve hiçbir kenarı kesmez */
const reaches = (p, s, sides, ccw) => {
  const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1], w = ((p[0] - s.from[0]) * dx + (p[1] - s.from[1]) * dy) / (dx * dx + dy * dy), v = Math.max(0, Math.min(1, w));
  if (w > 0 && w < 1 && (dx * (p[1] - s.from[1]) - dy * (p[0] - s.from[0])) * (ccw ? 1 : -1) < 0) return false;
  const q = [s.from[0] + v * dx - p[0], s.from[1] + v * dy - p[1]];
  return !sides.some((e) => { const r = [e.to[0] - e.from[0], e.to[1] - e.from[1]], o = [e.from[0] - p[0], e.from[1] - p[1]], den = q[0] * r[1] - q[1] * r[0], u = (o[0] * r[1] - o[1] * r[0]) / den, t = (o[0] * q[1] - o[1] * q[0]) / den; return u > 0 && u < 1 - 1e-7 && t >= 0 && t <= 1; });
};
/** Sonuç köşesinin 1 mm yakınındaki, parçanın içinde kalan noktalar (köşenin kendisi bir kenar doğrusunun üstünde olabilir) */
const nudge = (p, rings) => Array.from({ length: 16 }, (_, i) => [p[0] + 1e-3 * Math.cos(i * Math.PI / 8), p[1] + 1e-3 * Math.sin(i * Math.PI / 8)]).filter((v) => within(v, rings));
test('yaklaşma: rastgele içbükey parsellerde sonuç, noktasal uzaklık kuralıyla aynı', () => {
  const u = rng(20261228);
  let ok = 0, none = 0, split = 0;
  for (let k = 0; k < 250; k++) {
    const n = 4 + Math.floor(u() * 14), a0 = u() * 6, pts = Array.from({ length: n }, (_, i) => { const a = a0 + 2 * Math.PI * (i + 0.8 * u()) / n, r = (k % 3 ? 1 : 0.35) * (8 + 40 * u()); return [r * Math.cos(a), r * Math.sin(a)]; });
    if (findCrossings([pts]).hits.length) continue;
    const rings = [ring(k % 2 ? pts : [...pts].reverse())], d = [pts.map(() => (u() < 0.15 ? 0 : u() < 0.5 ? 3 : 10 * u()))], sides = S.setbackSides(rings), ccw = signedArea(rings[0].points) > 0, slackAt = (p) => Math.min(...sides.map((s) => gapTo(p, s, ccw) - d[0][s.side])), breaks = (p, tol) => sides.some((s) => dist(p, s) - d[0][s.side] < -tol && reaches(p, s, sides, ccw));
    const round = S.setbackArea(rings, d, { corners: 'round' }), sharp = S.setbackArea(rings, d);
    for (const s of [round, sharp]) assert.ok(s.status === 'ok' || s.status === 'none', `${k}: ${s.message}`);
    round.status === 'ok' ? ok++ : none++; if (round.pieces.length > 1) split++;
    assert.ok(sharp.area <= round.area + 1e-6, `${k}: dolgu alanı büyütemez`);
    const inPiece = (s, p) => s.pieces.some((q) => within(p, q.rings));
    for (let i = 0; i < 300; i++) {
      const p = [E + 100 * (u() - 0.5), N + 100 * (u() - 0.5)], slack = within(p, rings) ? slackAt(p) : -1;
      if (slack > 0.003) assert.ok(inPiece(round, p), `${k}: ${p} boşuna çıkarılmış, pay ${slack}`);
      if (inPiece(round, p)) assert.ok(within(p, rings) && !breaks(p, 3e-5), `${k}: ${p} sınıra yakın`);
      if (inPiece(sharp, p)) assert.ok(within(p, rings) && !breaks(p, 3e-5), `${k}: sivri köşede uzaklık korunmuyor`);
    }
    for (const s of [round, sharp]) for (const q of s.pieces) for (const r of q.rings) for (const p of r.points) assert.ok(nudge(p, q.rings).every((v) => !breaks(v, 1.1e-3)), `${k}: köşe sınırdan yakın`);
  }
  assert.ok(ok > 80 && none > 5 && split > 10, `${ok} ${none} ${split}`);
});
test('yaklaşma: ölçülmüş parselin neredeyse doğrusal köşeleri, sivri çıkıntı, değen halka', () => {
  const e = [[0, 0], [10, 0.001], [20, 0], [30, -0.002], [40, 0], [40, 30], [0, 30]], r = [ring(e)]; near(area(S.setbackArea(r, [[5, 5, 5, 5, 3, 3, 3]])), 34 * 22, 0.05);
  near(area(S.setbackArea(r, [[5, 4, 5, 4, 3, 3, 3]])), 34 * 22, 34, 'farklı mesafeli komşu kenarlar uzatmayla şişmez');
  const spike = [ring([[0, 0], [50, 0], [50, 0.2], [20, 1], [20, 20], [0, 20]])], s = S.setbackArea(spike, all(spike, 1)); assert.equal(s.pieces.length, 1); near(s.area, 18 * 18, 1.5);
  const touch = [ring([[0, 0], [30, 0], [30, 30], [0, 30]]), ring([[15, 0], [10, 10], [20, 10]], true)]; assert.equal(S.setbackArea(touch, all(touch, 2)).status, 'ok');
});
test('hız: 600 kenarlı parselde yaklaşma alanı', () => {
  const r = [ring(Array.from({ length: 600 }, (_, i) => { const a = i * Math.PI / 300, q = 200 + 20 * Math.sin(9 * a) + (i % 2); return [q * Math.cos(a), q * Math.sin(a)]; }))], t0 = performance.now(), s = S.setbackArea(r, [r[0].points.map((_, i) => 3 + (i % 5))]), ms = performance.now() - t0;
  assert.equal(s.status, 'ok', s.message); assert.ok(ms < 5000, `${ms} ms`);
});

// ------------------------------------------------------------------ sınıra uzaklık
test('uzaklık: nokta, çizgi, bina; en yakın yer ve istenen değer', () => {
  const r = [ring([[0, 0], [20, 0], [20, 30], [0, 30]]), ring([[8, 8], [8, 12], [12, 12], [12, 8]], true)], at = (...p) => p.map(([x, y]) => [E + x, N + y]);
  const [pole, cable, out, cut, box, hole, bad] = S.borderDistances(r, [
    { name: 'Direk', points: at([4, 5]), required: 3 }, { name: 'Kablo', points: at([5, 25], [15, 14]), required: 2.5 }, { points: at([-3, -4]), required: 5 }, { points: at([10, 25], [10, 35]) },
    { name: 'Trafo', points: at([14, 20], [19, 20], [19, 25], [14, 25]), closed: true, required: 1.5 }, { points: at([10, 10]) }, { points: [[NaN, 1]], required: 1 }]);
  near(pole.distance, 4, 1e-9); nearPt(pole.at, [E, N + 5], 1e-9); assert.equal(pole.status, 'ok'); assert.equal(pole.where, 'inside'); assert.deepEqual([pole.ring, pole.side], [0, 3]); assert.match(pole.text, /içinde, sınıra 4,00 m; istenen 3,00 m sağlanıyor/);
  near(cable.distance, dist([E + 12, N + 12], { from: at([5, 25])[0], to: at([15, 14])[0] }), 1e-9, 'deliğin köşesi'); assert.equal(cable.ring, 1); nearPt(cable.at, [E + 12, N + 12], 1e-9);
  near(out.distance, 5, 1e-9); assert.equal(out.where, 'outside'); assert.equal(out.status, 'ok');
  assert.equal(cut.where, 'crosses'); assert.equal(cut.distance, 0); assert.equal(cut.status, 'unchecked'); nearPt(cut.at, [E + 10, N + 30], 1e-9); assert.match(cut.text, /kontrol edilemedi/);
  near(box.distance, 1, 1e-9); assert.equal(box.status, 'short'); assert.match(box.text, /sağlanmıyor/); assert.equal(hole.where, 'outside', 'deliğin içi parsel değildir'); assert.equal(bad.distance, null); assert.equal(bad.status, 'unchecked');
});
