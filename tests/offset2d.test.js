// OFFSET (offset2d.js): yayları koruyan, kendini kesmeyen polyline ötelemesi (CavalierContours yöntemi)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offsetPline, offsetEntities, plineSide, entityDistance, plineFromEntity, arcGeom, GAP } from '../src/offset2d.js';
import { offsetEntity } from '../src/modify.js';

const TAU = Math.PI * 2;
const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const P = (pts, closed = false) => ({ v: pts.map(([x, y, b = 0]) => ({ x, y, b })), closed });
const LW = (pts, closed = false, extra = {}) => ({ type: 'LWPOLYLINE', layer: 'A', colorIndex: 3, flag: closed ? 1 : 0, ...extra, vertices: pts.map(([x, y, bulge = 0]) => ({ x, y, bulge })) });

// ---- bağımsız (testte yazılmış) geometri: parça örnekleri ve en kısa uzaklık
function segs(pl) {
  const n = pl.v.length, out = [];
  for (let i = 0; i < (pl.closed ? n : n - 1); i++) {
    const p = pl.v[i], q = pl.v[(i + 1) % n];
    out.push(p.b ? { p, q, g: arcGeom(p.x, p.y, q.x, q.y, p.b) } : { p, q, g: null });
  }
  return out;
}
const at = (s, t) => (s.g ? [s.g.cx + s.g.r * Math.cos(s.g.a0 + s.g.sw * t), s.g.cy + s.g.r * Math.sin(s.g.a0 + s.g.sw * t)] : [s.p.x + (s.q.x - s.p.x) * t, s.p.y + (s.q.y - s.p.y) * t]);
function distTo(pl, x, y) {
  let best = Infinity;
  for (const s of segs(pl)) {
    if (!s.g) {
      const dx = s.q.x - s.p.x, dy = s.q.y - s.p.y, l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((x - s.p.x) * dx + (y - s.p.y) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(s.p.x + dx * u - x, s.p.y + dy * u - y));
    } else {
      const { cx, cy, r, a0, sw } = s.g, a = Math.atan2(y - cy, x - cx);
      const dl = sw > 0 ? (((a - a0) % TAU) + TAU) % TAU : (((a0 - a) % TAU) + TAU) % TAU;
      if (dl <= Math.abs(sw)) best = Math.min(best, Math.abs(Math.hypot(x - cx, y - cy) - r));
      best = Math.min(best, Math.hypot(x - s.p.x, y - s.p.y), Math.hypot(x - s.q.x, y - s.q.y));
    }
  }
  return best;
}
const samples = (pl, k = 16) => segs(pl).flatMap((s) => Array.from({ length: k + 1 }, (_, i) => at(s, i / k)));
/** Yay ötelemesinde (OFFSETGAPTYPE=1) sonucun her noktası özgüne tam |d| uzaktadır */
function assertExactOffset(orig, res, d, tol = 1e-7) {
  for (const r of res) for (const [x, y] of samples(r)) { const dd = distTo(orig, x, y); assert.ok(near(dd, Math.abs(d), tol), `uzaklık ${dd} ≠ ${Math.abs(d)} @ (${x}, ${y})`); }
}
function assertAtLeast(orig, res, d, tol = 1e-7) {
  for (const r of res) for (const [x, y] of samples(r)) { const dd = distTo(orig, x, y); assert.ok(dd >= Math.abs(d) - tol, `uzaklık ${dd} < ${Math.abs(d)} @ (${x}, ${y})`); }
}
/** Sonuç polyline kendini kesmiyor (örnek çokgen üzerinden, komşu parçalar hariç) */
function assertNoSelfX(pl) {
  const pts = samples(pl, 24);
  const segsP = [];
  for (let i = 0; i + 1 < pts.length; i++) if (Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) > 1e-12) segsP.push([pts[i], pts[i + 1]]);
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const m = segsP.length;
  for (let i = 0; i < m; i++) for (let j = i + 2; j < m; j++) {
    if (pl.closed && i === 0 && j === m - 1) continue;
    const [a, b] = segsP[i], [c, d] = segsP[j];
    const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
    assert.ok(!(((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12))), `kendini kesiyor: ${i}/${j}`);
  }
}
function area(pl) { // bulge'lı kapalı polyline alanı (işaretli)
  let A = 0;
  for (const s of segs(pl)) {
    A += (s.p.x * s.q.y - s.q.x * s.p.y) / 2;
    if (s.g) A += (s.g.r * s.g.r * (s.g.sw - Math.sin(s.g.sw))) / 2 * Math.sign(1);
  }
  return A;
}
const R = (x0, y0, x1, y1) => P([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
const xy = (r) => r.v.map((v) => [Math.round(v.x * 1e9) / 1e9, Math.round(v.y * 1e9) / 1e9]);

test('dikdörtgen dışa: keskin köşe (OFFSETGAPTYPE=0, varsayılan) — köşe sayısı ve sırası korunur', () => {
  const res = offsetPline(R(0, 0, 10, 10), -1);
  assert.equal(res.length, 1);
  assert.equal(res[0].closed, true);
  assert.deepEqual(xy(res[0]), [[-1, -1], [11, -1], [11, 11], [-1, 11]]);
  assert.ok(res[0].v.every((v) => v.b === 0));
});

test('dikdörtgen dışa: yay birleşimi (OFFSETGAPTYPE=1) — köşelerde R=d yaylar, her nokta tam d uzakta', () => {
  const o = R(0, 0, 10, 10), res = offsetPline(o, -2, { gapType: GAP.ARC });
  assert.equal(res.length, 1);
  assert.equal(res[0].v.length, 8);
  assert.equal(res[0].v.filter((v) => near(Math.abs(v.b), Math.tan(Math.PI / 8))).length, 4);
  assertExactOffset(o, res, 2);
  assert.ok(near(area(res[0]), 100 + 4 * 10 * 2 + Math.PI * 4, 1e-9), String(area(res[0])));
});

test('dikdörtgen dışa: pah (OFFSETGAPTYPE=2) — pah doğrusu köşeye d uzaklıkta', () => {
  const o = R(0, 0, 10, 10), res = offsetPline(o, -1, { gapType: GAP.CHAMFER });
  assert.equal(res.length, 1);
  assert.equal(res[0].v.length, 8);
  assertAtLeast(o, res, 1);
  // sol alt pah: (−1, y) ile (x, −1) arasında, (0,0)'a uzaklığı 1
  const v = res[0].v, k = v.findIndex((p) => near(p.y, -1) && p.x < 0);
  assert.ok(k >= 0);
  const a = v[(k - 1 + v.length) % v.length], b = v[k];
  const dd = Math.abs(a.x * b.y - a.y * b.x) / Math.hypot(b.x - a.x, b.y - a.y);
  assert.ok(near(dd, 1, 1e-9), String(dd));
});

test('dikdörtgen içe ve aşırı içe öteleme: 10×10 içinde d=4 → 2×2; d=5 ve d=6 → sonuç yok', () => {
  const o = R(0, 0, 10, 10);
  const r4 = offsetPline(o, 4);
  assert.equal(r4.length, 1);
  assert.deepEqual(xy(r4[0]), [[4, 4], [6, 4], [6, 6], [4, 6]]);
  assert.deepEqual(offsetPline(o, 5), []);
  assert.deepEqual(offsetPline(o, 6), []);
  assert.deepEqual(offsetPline(o, 60, { gapType: 1 }), []);
});

test('yaylı polyline (yuvarlatılmış dikdörtgen): dışa yarıçap büyür, içe küçülür, bulge korunur', () => {
  const b = Math.tan(Math.PI / 8); // 90° yay
  const o = P([[2, 0], [18, 0, b], [20, 2], [20, 8, b], [18, 10], [2, 10, b], [0, 8], [0, 2, b]], true);
  for (const gap of [0, 1, 2]) {
    const out = offsetPline(o, -1, { gapType: gap });
    assert.equal(out.length, 1);
    assert.equal(out[0].v.length, 8); // teğet sürekli: boşluk yok, ek köşe yok
    assert.equal(out[0].v.filter((v) => near(v.b, b)).length, 4);
    assertExactOffset(o, out, 1);
    const inn = offsetPline(o, 1.5, { gapType: gap });
    assert.equal(inn.length, 1);
    assertExactOffset(o, inn, 1.5);
    assert.equal(inn[0].v.filter((v) => near(v.b, b)).length, 4);
  }
  // içe d > köşe yarıçapı: yaylar çöker, keskin köşeli dikdörtgen kalır
  const deep = offsetPline(o, 3);
  assert.equal(deep.length, 1);
  assert.deepEqual(xy(deep[0]).sort(), [[3, 3], [17, 3], [17, 7], [3, 7]].sort());
  assertExactOffset(o, deep, 3, 1e-6);
});

test('daire (2 yaylı kapalı polyline) ve yay–doğru karışık açık polyline', () => {
  const c = P([[10, 0, 1], [-10, 0, 1]], true);
  const out = offsetPline(c, -5);
  assert.equal(out.length, 1);
  assertExactOffset(c, out, 5);
  const inn = offsetPline(c, 4);
  assertExactOffset(c, inn, 4);
  assert.deepEqual(offsetPline(c, 10), []);
  assert.deepEqual(offsetPline(c, 12), []);
  const open = P([[0, 0], [10, 0, 1], [10, 10], [0, 10]]); // C şekli: sağda yarım daire
  for (const d of [-2, 2, 4.9]) {
    const r = offsetPline(open, d, { gapType: 1 });
    assert.ok(r.length >= 1);
    assertExactOffset(open, r, d);
    r.forEach(assertNoSelfX);
  }
});

test('slot (dambıl) içe ötelemede iki parçaya ayrılır', () => {
  // sol 30×10 blok, ortada 10 genişlik 2 yükseklik boyun, sağ 30×10 blok
  const o = P([[0, 0], [30, 0], [30, 4], [40, 4], [40, 0], [70, 0], [70, 10], [40, 10], [40, 6], [30, 6], [30, 10], [0, 10]], true);
  const r = offsetPline(o, 2);
  assert.equal(r.length, 2);
  const boxes = r.map((p) => { const xs = p.v.map((v) => v.x), ys = p.v.map((v) => v.y); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(boxes.map((b) => b.map((x) => Math.round(x * 1e9) / 1e9)), [[2, 2, 28, 8], [42, 2, 68, 8]]);
  r.forEach((p) => { assert.equal(p.closed, true); assert.equal(p.v.length, 4); });
  assertAtLeast(o, r, 2);
  const ra = offsetPline(o, 2, { gapType: GAP.ARC }); // yay birleşiminde boyun ağzında içbükey yaylar kalır
  assert.equal(ra.length, 2);
  assertExactOffset(o, ra, 2);
  // boyun yarı genişliğinden küçük öteleme: tek parça
  const r1 = offsetPline(o, 0.5);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].v.length, 12);
  // yaylı slot (iki yarım daire uçlu yuva + daraltılmış bel): yay birleşimiyle de iki parça
  const b = 1;
  const slot = P([[0, 0], [10, 0], [12, 4], [14, 4], [16, 0], [26, 0, b], [26, 10], [16, 10], [14, 6], [12, 6], [10, 10], [0, 10, b]], true);
  const rs = offsetPline(slot, 2.5, { gapType: 1 });
  assert.equal(rs.length, 2);
  assertExactOffset(slot, rs, 2.5);
  rs.forEach((p) => { assert.equal(p.closed, true); assert.ok(p.v.some((v) => Math.abs(v.b) > 0.5)); assertNoSelfX(p); });
});

test('açık polyline: iki tarafa, köşe sayısı ve uçlar', () => {
  const o = P([[0, 0], [10, 0], [10, 10]]);
  const left = offsetPline(o, 1); // sol = iç köşe
  assert.equal(left.length, 1);
  assert.equal(left[0].closed, false);
  assert.deepEqual(xy(left[0]), [[0, 1], [9, 1], [9, 10]]);
  const right = offsetPline(o, -1); // dış köşe: keskin
  assert.deepEqual(xy(right[0]), [[0, -1], [11, -1], [11, 10]]);
  const rArc = offsetPline(o, -1, { gapType: 1 });
  assert.equal(rArc[0].v.length, 4);
  assertExactOffset(o, rArc, 1);
  // içe büyük öteleme: kısa kollar tükenir → sonuç yok
  assert.deepEqual(offsetPline(P([[0, 0], [2, 0], [2, 2]]), 5), []);
});

test('kendini kesme temizliği: dar U, zikzak ve kendini kesen girdi', () => {
  // dar U: iç ötelemede ham öteleme kendini keser; geçersiz döngü atılır
  const u = P([[0, 10], [0, 0], [3, 0], [3, 10]]);
  for (const gap of [0, 1]) {
    const r = offsetPline(u, 1, { gapType: gap });
    r.forEach(assertNoSelfX);
    assertAtLeast(u, r, 1);
    assert.equal(r.length, 1);
    assert.deepEqual(xy(r[0]), [[1, 10], [1, 1], [2, 1], [2, 10]]);
    const r2 = offsetPline(u, 1.6, { gapType: gap }); // 3 genişlikte 1.6 iç öteleme: dip kaybolur, iki kol kalır
    r2.forEach(assertNoSelfX);
    assertAtLeast(u, r2, 1.6);
  }
  // zikzak, kısa kollar ve geri dönüşler
  const z = P([[0, 0], [5, 3], [6, 0], [7, 3], [12, 0], [12.5, 4], [6, 8], [0, 4]]);
  for (const d of [-0.7, 0.7, 1.5, -2.2]) for (const gap of [0, 1, 2]) {
    const r = offsetPline(z, d, { gapType: gap });
    assert.ok(r.length >= 1, `d=${d} gap=${gap} ${JSON.stringify(r)}`);
    r.forEach(assertNoSelfX);
    if (gap === 1) assertExactOffset(z, r, d, 1e-6); else assertAtLeast(z, r, d, 1e-6);
  }
  // kendini kesen kapalı girdi (sekiz): sonuçlar yine geçerli
  const eight = P([[0, 0], [10, 10], [10, 0], [0, 10]], true);
  const r8 = offsetPline(eight, 0.5, { gapType: 1 });
  assert.ok(r8.length >= 1);
  assertExactOffset(eight, r8, 0.5, 1e-6);
});

test('180° geri dönüş ve yinelenen köşeler', () => {
  const o = P([[0, 0], [10, 0], [10, 0], [5, 0]]); // yinelenen köşe + geri dönüş
  const r = offsetPline(o, 1, { gapType: 1 });
  assert.equal(r.length, 1);
  assertExactOffset(o, r, 1);
  assert.ok(r[0].v.some((v) => near(Math.abs(v.b), 1))); // uçta yarım daire
  const r0 = offsetPline(o, 1);
  assertAtLeast(o, r0, 1);
});

test('yay üzerinde 180°den büyük açıklık: yönlü açıklık doğru kırpılır', () => {
  // 270° yay + kiriş: kapalı "pacman" benzeri şekil
  const b = Math.tan((1.5 * Math.PI) / 4);
  const o = P([[10, 0, b], [0, -10], [0, 0]], true);
  for (const d of [-1, 1, 3]) {
    const r = offsetPline(o, d, { gapType: 1 });
    assert.ok(r.length >= 1);
    assertExactOffset(o, r, d, 1e-6);
    r.forEach(assertNoSelfX);
  }
});

test('büyük koordinatlar (UTM) ve ölçek bağımsızlığı', () => {
  const X = 512345.678, Y = 4412345.123;
  const o = P([[X, Y], [X + 0.03, Y], [X + 0.03, Y + 0.01], [X, Y + 0.01]], true);
  const r = offsetPline(o, 0.002);
  assert.equal(r.length, 1);
  assert.ok(near(r[0].v[0].x, X + 0.002, 1e-9) && near(r[0].v[0].y, Y + 0.002, 1e-9));
  assert.deepEqual(offsetPline(o, 0.006), []);
});

// ---- neredeyse teğet köşeler (yuvarlanmış bulge / koordinatlar): kırılma ~1e-7..1e-4 rad
const rrect = (b, x9 = 9) => P([[1, 0], [x9, 0, b], [10, 1], [10, 4, b], [9, 5], [1, 5, b], [0, 4], [0, 1, b]], true);

test('neredeyse teğet köşe: yuvarlanmış bulge ile yuvarlatılmış dikdörtgen her iki yöne tek, 8 köşeli halka verir', () => {
  for (const b of [Math.tan(Math.PI / 8), 0.41421356, 0.4142, 0.414214]) {
    const o = rrect(b);
    for (const d of [0.5, 0.2, 0.99, -0.5, -1, -2]) for (const gapType of [0, 1]) {
      const r = offsetPline(o, d, { gapType });
      assert.equal(r.length, 1, `b=${b} d=${d} g=${gapType}: ${r.length} sonuç`);
      assert.ok(r[0].closed);
      assert.equal(r[0].v.length, 8, `b=${b} d=${d} g=${gapType}: ${r[0].v.length} köşe`);
      assert.equal(r[0].v.filter((v) => v.b).length, 4); // dört köşe yayı korunur
      assertAtLeast(o, r, d, 1e-6);
      if (gapType === 1) assertExactOffset(o, r, d, 1e-6);
      assertNoSelfX(r[0]);
    }
  }
});

test('neredeyse teğet köşe: 1e-7 kaydırılmış köşe noktası (dışa ve içe)', () => {
  const o = rrect(Math.tan(Math.PI / 8), 9 + 1e-7);
  for (const d of [-0.5, 0.5, -2]) {
    const r = offsetPline(o, d, { gapType: 1 });
    assert.equal(r.length, 1, `d=${d}`);
    assert.equal(r[0].v.length, 8, `d=${d}: ${r[0].v.length} köşe`);
    assertExactOffset(o, r, d, 1e-6);
  }
});

test('neredeyse teğet köşe: açık polyline tek parça, geri adım ve ters taraf kırıntısı yok', () => {
  const o = { v: [{ x: 0, y: 0, b: 0 }, { x: 9, y: 0, b: 0.4142 }, { x: 10, y: 1, b: 0 }, { x: 10, y: 5, b: 0 }], closed: false };
  for (const d of [0.5, -0.5]) {
    const r = offsetPline(o, d);
    assert.equal(r.length, 1, `d=${d}: ${r.length} parça`);
    assert.equal(r[0].v.length, 4);
    assertExactOffset(o, r, d, 1e-6);
    // x yalnız ileri gider (yay çeyreği ve dikey doğru dahil): geri adım yok
    for (let i = 1; i < r[0].v.length; i++) assert.ok(r[0].v[i].x >= r[0].v[i - 1].x - 1e-9, `geri adım @${i}`);
    assert.ok(near(r[0].v[0].x, 0) && near(r[0].v[0].y, d) && near(r[0].v[3].x, 10 - d) && near(r[0].v[3].y, 5));
  }
  // iki yayın neredeyse teğet buluştuğu S eğrisi
  const b = 0.4142, s = P([[0, 0], [5, 0, b], [6, 1, -b], [7, 2], [12, 2]]);
  for (const d of [0.2, -0.2, 0.9, -0.9]) {
    const r = offsetPline(s, d, { gapType: 1 });
    assert.equal(r.length, 1, `S d=${d}`);
    assert.equal(r[0].v.length, 5, `S d=${d}: ${r[0].v.length} köşe`);
    assertExactOffset(s, r, d, 1e-6);
  }
});

test('neredeyse teğet köşe: UTM konumunda döndürülmüş, mikrometreye yuvarlanmış yuvarlatılmış dikdörtgen', () => {
  const b0 = Math.tan(Math.PI / 8);
  let n = 0;
  for (let k = 0; k < 20; k++) for (const rr of [37, 50, 63, 77]) {
    const W = 1000, H = 600, a = k * 0.157, c = Math.cos(a), sn = Math.sin(a);
    const loc = [[rr, 0], [W - rr, 0, b0], [W, rr], [W, H - rr, b0], [W - rr, H], [rr, H, b0], [0, H - rr], [0, rr, b0]];
    const o = P(loc.map(([x, y, bb = 0]) => [+(5e5 + x * c - y * sn).toFixed(6), +(4e6 + x * sn + y * c).toFixed(6), bb]), true);
    for (const d of [10, -10, 25, -25]) {
      const r = offsetPline(o, d);
      assert.equal(r.length, 1, `k=${k} r=${rr} d=${d}`);
      assert.equal(r[0].v.length, 8, `k=${k} r=${rr} d=${d}: ${r[0].v.length} köşe`);
      assertAtLeast(o, r, d, 1e-5);
      n++;
    }
  }
  assert.equal(n, 320);
});

test('taraf belirleme: kapalıda iç/dış, açıkta sol/sağ, köşede açıortay', () => {
  const sq = R(0, 0, 10, 10); // CCW
  assert.equal(plineSide(sq, 5, 5).side, 1);
  assert.equal(plineSide(sq, -3, -3).side, -1); // köşeye en yakın, dışarıda
  assert.equal(plineSide(sq, 0.5, 0.4).side, 1);
  assert.ok(near(plineSide(sq, 5, 13).dist, 3));
  const cw = P([[0, 0], [0, 10], [10, 10], [10, 0]], true);
  assert.equal(plineSide(cw, 5, 5).side, -1);
  const open = P([[0, 0], [10, 0]]);
  assert.equal(plineSide(open, 5, 2).side, 1);
  assert.equal(plineSide(open, 5, -2).side, -1);
});

test('varlık arayüzü: LWPOLYLINE özellikleri, kapalı bayrak, POLYLINE2D → LWPOLYLINE, çok parça', () => {
  const e = LW([[0, 0], [10, 0], [10, 10], [0, 10]], true, { constantWidth: 0.5, lineType: 'DASHED', handle: 'AB', flag: 1 | 128 });
  const [o] = offsetEntities(e, 1, 20, 5);
  assert.equal(o.type, 'LWPOLYLINE');
  assert.equal(o.flag, 1 | 128);
  assert.equal(o.layer, 'A'); assert.equal(o.colorIndex, 3); assert.equal(o.lineType, 'DASHED'); assert.equal(o.constantWidth, 0.5);
  assert.equal(o.handle, undefined);
  assert.deepEqual(o.vertices.map((v) => [v.x, v.y]), [[-1, -1], [11, -1], [11, 11], [-1, 11]]);
  const [inn] = offsetEntities(e, 1, 5, 5);
  assert.deepEqual(inn.vertices.map((v) => [v.x, v.y]), [[1, 1], [9, 1], [9, 9], [1, 9]]);
  const p2 = { type: 'POLYLINE2D', layer: '0', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 5, y: 0, flag: 16 }, { x: 10, y: 0 }] };
  const [q] = offsetEntities(p2, 2, 5, 5);
  assert.equal(q.type, 'LWPOLYLINE');
  assert.deepEqual(q.vertices.map((v) => [v.x, v.y]), [[0, 2], [10, 2]]);
  const dumb = LW([[0, 0], [30, 0], [30, 4], [40, 4], [40, 0], [70, 0], [70, 10], [40, 10], [40, 6], [30, 6], [30, 10], [0, 10]], true);
  assert.equal(offsetEntities(dumb, 2, 15, 5).length, 2);
  assert.deepEqual(offsetEntities(dumb, 6, 15, 5), []);
});

test('varlık arayüzü: OCS (Z−) polyline, LINE/ARC/CIRCLE kendi türünde', () => {
  const e = LW([[0, 0], [10, 0], [10, 10], [0, 10]], true, { extrusionDirection: { x: 0, y: 0, z: -1 } }); // WCS'de x ters
  const [o] = offsetEntities(e, 1, -5, 5); // içe
  const xs = o.vertices.map((v) => v.x).sort((a, b) => a - b);
  assert.ok(near(xs[0], -9) && near(xs[3], -1));
  assert.equal(o.extrusionDirection.z, 1);
  const [l] = offsetEntities({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } }, 2, 3, -1);
  assert.equal(l.type, 'LINE'); assert.ok(near(l.startPoint.y, -2));
  const [c] = offsetEntities({ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 5 }, 2, 1, 0);
  assert.equal(c.type, 'CIRCLE'); assert.ok(near(c.radius, 3));
  assert.deepEqual(offsetEntities({ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 5 }, 5, 1, 0), []);
  const [a] = offsetEntities({ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 5, startAngle: 0, endAngle: Math.PI }, 1, 0, 9);
  assert.equal(a.type, 'ARC'); assert.ok(near(a.radius, 6));
  // çekirdek algoritma çizgi/yay/daireyi de polyline olarak öteler
  const pc = plineFromEntity({ type: 'CIRCLE', center: { x: 1, y: 2 }, radius: 3 });
  const rc = offsetPline(pc, -1);
  assertExactOffset(pc, rc, 1);
  const pa = plineFromEntity({ type: 'ARC', center: { x: 0, y: 0 }, radius: 5, startAngle: 0, endAngle: 1.5 * Math.PI });
  assertExactOffset(pa, offsetPline(pa, 2), 2);
  assertExactOffset(pa, offsetPline(pa, -2), 2);
});

test('Through mesafesi: LINE sonsuz doğruya dik, yay/daire radyal, polyline en kısa uzaklık', () => {
  assert.ok(near(entityDistance({ type: 'LINE', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } }, 20, 3), 3));
  assert.ok(near(entityDistance({ type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 5 }, 0, 8), 3));
  assert.ok(near(entityDistance(LW([[0, 0], [10, 0], [10, 10]]), 13, 5), 3));
  assert.ok(near(entityDistance(LW([[0, 0], [10, 0, 1], [10, 10]]), 15, 5), 0));
});

test('modify.js offsetEntity polyline için yeni algoritmayı kullanır (geriye uyum: tek varlık döner)', () => {
  const pl = LW([[0, 0], [10, 0], [10, 10], [0, 10]], true);
  const o = offsetEntity(pl, 1, 20, 5);
  assert.deepEqual(o.vertices.map((v) => [v.x, v.y]), [[-1, -1], [11, -1], [11, 11], [-1, 11]]);
  assert.equal(offsetEntity(pl, 6, 5, 5), null);
  // önceki sürümde yay–doğru birleşiminde boşluk kalıyordu: şimdi uçlar birleşik
  const ad = LW([[0, 0], [10, 0], [15, 5, Math.tan(Math.PI / 8)], [15, 15]]);
  const r = offsetEntity(ad, 1, 5, -5);
  const segPts = segs(plineFromEntity(r));
  for (let i = 0; i + 1 < segPts.length; i++) { const a = at(segPts[i], 1), b = at(segPts[i + 1], 0); assert.ok(near(a[0], b[0], 1e-9) && near(a[1], b[1], 1e-9)); }
  assertAtLeast(plineFromEntity(ad), [plineFromEntity(r)], 1);
});
