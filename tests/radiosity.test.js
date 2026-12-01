// Radyozite Aşama A (src/light/radiosity.js): analitik biçim çarpanları (Howell C-11 / C-14 ve ötelenmiş genel biçimler),
// nokta–çokgen biçim çarpanı, BVH ışın testleri, kapalılık / karşılıklılık, ilerlemeli çözümün doğrusal sistem çözümüyle ve
// integral küre (kapalı boşluk) analitik sonucuyla karşılaştırılması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ffParallel, ffPerpendicular, ffParallelEqual, ffPerpCommonEdge, pointPolygonFF, clipPolygonPlane, buildBVH, bvhRaycast, segmentBlocked,
  packPatches, rectPairFF, createFormFactors, solvePatches, cavityIndirect, rng, onb, polygonTriangles, measureWeight,
} from '../src/light/radiosity.js';
import { buildRoom, toPatches } from '../src/light/room.js';
import { boxFormFactors } from '../src/light/glare.js';
import { measureSpec } from '../src/light/illum.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a} (tol ${tol})`);
const rel = (a, b, r, msg = '') => near(a, b, Math.abs(b) * r, msg);

/** Alan ortalamalı nokta–çokgen sayısal integrali (orta nokta kuralı) — paralel / dik dikdörtgen referansı */
function numericFF(rect1, n1, poly2, k = 120) {
  const [o, a, b] = rect1;
  let s = 0;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
    const u = (i + 0.5) / k, v = (j + 0.5) / k;
    const p = [o[0] + a[0] * u + b[0] * v, o[1] + a[1] * u + b[1] * v, o[2] + a[2] * u + b[2] * v];
    s += pointPolygonFF(p, n1, poly2);
  }
  return s / (k * k);
}

test('analitik paralel dikdörtgen: Howell C-11 kapalı biçimi ve glare.js ile aynı', () => {
  for (const [a, b, c] of [[1, 1, 1], [2, 3, 1.5], [6, 4, 2.2], [0.25, 0.25, 3]]) {
    const F = ffParallel(0, a, 0, b, 0, a, 0, b, c);
    rel(F, ffParallelEqual(a, b, c), 1e-9, `${a}×${b}/${c}`);
    rel(F, boxFormFactors(a, b, c).F[0][2], 1e-9, 'glare.js boxFormFactors');
  }
  near(ffParallel(0, 1, 0, 1, 0, 1, 0, 1, 1), 0.19982, 5e-5, 'birim küp karşılıklı yüzler (tablo değeri ≈ 0,1998)');
});

test('analitik dik dikdörtgen: ortak kenarlı Howell C-14 ve birim küp (0,2000)', () => {
  for (const [w, h, l] of [[1, 1, 1], [2, 1.2, 3], [0.5, 2, 1]]) rel(ffPerpendicular(0, w, 0, l, 0, h, 0, l), ffPerpCommonEdge(w, h, l), 1e-9, `${w}/${h}/${l}`);
  near(ffPerpendicular(0, 1, 0, 1, 0, 1, 0, 1), 0.20004, 5e-5, 'birim küp komşu yüzler');
  // küp: 1 karşı + 4 komşu = 1 (kapalılık)
  near(ffParallel(0, 1, 0, 1, 0, 1, 0, 1, 1) + 4 * ffPerpendicular(0, 1, 0, 1, 0, 1, 0, 1), 1, 1e-9, 'küp kapalılık');
});

test('ötelenmiş paralel ve dik dikdörtgenler sayısal integralle %1 içinde; toplamsallık ve karşılıklılık', () => {
  // paralel: 1 → z = 0 düzleminde, 2 → z = 0,7'de, ötelenmiş
  const Fp = ffParallel(0, 1, 0, 1, 1.5, 2.5, 0.3, 0.8, 0.7);
  const Np = numericFF([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [0, 0, 1], [[1.5, 0.3, 0.7], [2.5, 0.3, 0.7], [2.5, 0.8, 0.7], [1.5, 0.8, 0.7]]);
  rel(Fp, Np, 0.01, 'paralel ötelenmiş');
  // karşılıklılık A1·F12 = A2·F21
  const F21 = ffParallel(1.5, 2.5, 0.3, 0.8, 0, 1, 0, 1, 0.7);
  rel(1 * Fp, 0.5 * F21, 1e-9, 'karşılıklılık');
  // dik: 1 → z = 0 (x 0,5..1,5), 2 → x = 0 düzleminde (y 0,4..2, z 0,2..0,9)
  const Fq = ffPerpendicular(0.5, 1.5, 0, 1, 0.2, 0.9, 0.4, 2);
  const Nq = numericFF([[0.5, 0, 0], [1, 0, 0], [0, 1, 0]], [0, 0, 1], [[0, 0.4, 0.2], [0, 2, 0.2], [0, 2, 0.9], [0, 0.4, 0.9]]);
  rel(Fq, Nq, 0.01, 'dik ötelenmiş');
  // toplamsallık: 2. yüzeyi ikiye bölmek
  rel(ffPerpendicular(0.5, 1.5, 0, 1, 0.2, 0.9, 0.4, 1.1) + ffPerpendicular(0.5, 1.5, 0, 1, 0.2, 0.9, 1.1, 2), Fq, 1e-9, 'toplamsallık');
});

test('nokta–çokgen biçim çarpanı: dev kare → 1, merkez üstündeki kare analitik değer, yarım uzay kırpması', () => {
  near(pointPolygonFF([0, 0, 0], [0, 0, 1], [[-1e4, -1e4, 1], [1e4, -1e4, 1], [1e4, 1e4, 1], [-1e4, 1e4, 1]]), 1, 1e-3, 'sonsuz düzlem');
  // köşesi noktanın üstünde, a × b dikdörtgen, h yükseklikte: F = 1/(2π)·[A/√(1+A²)·atan(B/√(1+A²)) + B/√(1+B²)·atan(A/√(1+B²))]
  const a = 1.2, b = 0.7, h = 0.9, A = a / h, B = b / h;
  const ref = (1 / (2 * Math.PI)) * ((A / Math.sqrt(1 + A * A)) * Math.atan(B / Math.sqrt(1 + A * A)) + (B / Math.sqrt(1 + B * B)) * Math.atan(A / Math.sqrt(1 + B * B)));
  rel(pointPolygonFF([0, 0, 0], [0, 0, 1], [[0, 0, h], [a, 0, h], [a, b, h], [0, b, h]]), ref, 1e-9, 'köşe dikdörtgen');
  // noktanın düzlemini kesen çokgen: yalnız ön yarısı sayılır
  const wall = [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]];
  const half = [[1, -1, 0], [1, 1, 0], [1, 1, 1], [1, -1, 1]];
  rel(pointPolygonFF([0, 0, 0], [0, 0, 1], wall), pointPolygonFF([0, 0, 0], [0, 0, 1], half), 1e-6, 'kırpma');
  assert.equal(clipPolygonPlane([[0, 0, -1], [1, 0, -1], [1, 1, -1]], [0, 0, 0], [0, 0, 1]).length, 0);
  assert.equal(pointPolygonFF([0, 0, 0], [0, 0, 1], [[0, 0, -1], [1, 0, -1], [1, 1, -1]]), 0, 'arkadaki çokgen');
});

test('BVH: rastgele üçgenlerde en yakın çarpma kaba kuvvetle aynı; doğru parçası engel testi', () => {
  const R = rng(7);
  const m = 300;
  const tris = new Float64Array(9 * m);
  for (let i = 0; i < m; i++) {
    const c = [R() * 10, R() * 10, R() * 10];
    for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) tris[9 * i + 3 * v + a] = c[a] + (R() - 0.5);
  }
  const B = buildBVH(tris);
  const brute = (o, d) => {
    let best = Infinity, id = -1;
    for (let t = 0; t < m; t++) {
      const one = buildBVH(tris.slice(9 * t, 9 * t + 9));
      const h = bvhRaycast(one, o, d);
      if (h && h.t < best) { best = h.t; id = t; }
    }
    return id < 0 ? null : { t: best, id };
  };
  for (let k = 0; k < 40; k++) {
    const o = [R() * 10, R() * 10, -2], d = [R() - 0.5, R() - 0.5, 1];
    const a = bvhRaycast(B, o, d), b = brute(o, d);
    assert.equal(!!a, !!b);
    if (a) { near(a.t, b.t, 1e-9); assert.equal(a.id, b.id); }
  }
  const wall = buildBVH(Float64Array.from([1, -1, -1, 1, 1, -1, 1, 0, 1]));
  assert.equal(segmentBlocked(wall, [0, 0, 0], [2, 0, 0]), true);
  assert.equal(segmentBlocked(wall, [0, 0, 0], [0.9, 0, 0]), false);
  assert.equal(segmentBlocked(wall, [0, 0, 0], [2, 0, 3]), false, 'üçgenin üstünden geçer');
});

test('yardımcılar: dik taban, üçgenleme, ölçü ağırlığı illum.js ile tutarlı', () => {
  const n = [0.3, -0.4, 0.866];
  const l = Math.hypot(...n); const u = n.map((v) => v / l);
  const { t, b } = onb(u);
  near(t[0] * u[0] + t[1] * u[1] + t[2] * u[2], 0, 1e-12); near(Math.hypot(...b), 1, 1e-12);
  assert.equal(polygonTriangles([[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 0.5, 0], [0, 1, 0]], [0, 0, 1]).length, 9, 'içbükey 5 köşe → 3 üçgen');
  near(measureWeight(measureSpec('Eh'), 0, 0, 1), 1, 1e-12);
  near(measureWeight(measureSpec('Ez'), 1, 0, 0), 1 / Math.PI, 1e-12);
  near(measureWeight(measureSpec('Ehs'), 0, 0, 1), 0.5, 1e-12);
});

// ---------------------------------------------------------------- kapalı kutu

const box = (X, Y, H, rho = 0.5, extra = {}) => buildRoom({ ring: [0, 0, X, 0, X, Y, 0, Y], def: { H, wp: 0, rc: rho, rw: rho, rf: rho, ...extra } }).room;

test('kutu odada analitik biçim çarpanları: satır toplamları 1 (kapalılık), karşılıklılık, yalnız analitik çiftler', () => {
  const P = packPatches(toPatches(box(3, 2, 2.5), 0.5).patches);
  const FF = createFormFactors(P, { enclosure: false });
  for (const i of [0, 7, 30, P.n - 1]) {
    const r = FF.row(i);
    let s = 0; for (const v of r) s += v;
    near(s, 1, 1e-6, `satır ${i}`);
  }
  const r3 = FF.row(3), r40 = FF.row(40);
  rel(P.area[3] * r3[40], P.area[40] * r40[3], 1e-5, 'A_i·F_ij = A_j·F_ji');
  assert.equal(FF.stats.generalPairs, 0, 'kutu odada genel yönteme düşülmez');
  assert.ok(FF.stats.analyticPairs > 0);
});

test('rectPairFF: aynı yöne bakan / arkadaki / kesişen çiftler', () => {
  const R = (o, a, b, la, lb) => ({ o, a, b, la, lb, corners: [o, [o[0] + a[0] * la, o[1] + a[1] * la, o[2] + a[2] * la], [o[0] + a[0] * la + b[0] * lb, o[1] + a[1] * la + b[1] * lb, o[2] + a[2] * la + b[2] * lb], [o[0] + b[0] * lb, o[1] + b[1] * lb, o[2] + b[2] * lb]] });
  const floor = R([0, 0, 0], [1, 0, 0], [0, 1, 0], 1, 1);
  const ceilUp = R([0, 0, 1], [1, 0, 0], [0, 1, 0], 1, 1);
  assert.equal(rectPairFF(floor, [0, 0, 1], ceilUp, [0, 0, 1]), 0, 'aynı yön');
  const below = R([0, 0, -1], [1, 0, 0], [0, 1, 0], 1, 1);
  assert.equal(rectPairFF(floor, [0, 0, 1], below, [0, 0, -1]), 0, 'arkada');
  const wallX = R([0, 0, -0.5], [0, 1, 0], [0, 0, 1], 1, 1); // x = 0 düzlemi, z −0,5..0,5 (zemini keser)
  assert.equal(rectPairFF(floor, [0, 0, 1], wallX, [1, 0, 0]), null, 'kesişen: genel yönteme');
  const rot = R([0, 0, 1], [Math.SQRT1_2, Math.SQRT1_2, 0], [-Math.SQRT1_2, Math.SQRT1_2, 0], 1, 1);
  assert.equal(rectPairFF(floor, [0, 0, 1], rot, [0, 0, -1]), null, 'hizasız paralel: genel yönteme');
});

test('ilerlemeli çözüm doğrusal sistemin (Jacobi) çözümüyle aynı (ε = 1e-7)', () => {
  const room = buildRoom({ ring: [0, 0, 2, 0, 2, 1.5, 0, 1.5], def: { H: 2, wp: 0, rc: 0.8, rw: 0.6, rf: 0.3 } }).room;
  const P = packPatches(toPatches(room, 0.5).patches);
  const R = rng(3);
  const Ed = new Float64Array(P.n).map(() => 100 + 400 * R());
  const sol = solvePatches(P, [Ed], { eps: 1e-7, ambient: false });
  // Jacobi: E_ind,j = Σ_i (A_i F_ij / A_j) ρ_i (E_dir,i + E_ind,i)
  const FF = createFormFactors(P);
  const rows = Array.from({ length: P.n }, (_, i) => FF.row(i));
  let Ei = new Float64Array(P.n);
  for (let it = 0; it < 300; it++) {
    const nx = new Float64Array(P.n);
    for (let i = 0; i < P.n; i++) { const Mi = P.rho[i] * (Ed[i] + Ei[i]); for (let j = 0; j < P.n; j++) nx[j] += (P.area[i] * rows[i][j] * Mi) / P.area[j]; }
    Ei = nx;
  }
  for (let j = 0; j < P.n; j++) rel(sol.Eind[j], Ei[j], 1e-4, `yama ${j}`);
  assert.ok(sol.stats.converged);
});

test('integral küre / kapalı boşluk: düzgün E_dir → her yamada E_ind = ρ·E/(1 − ρ) (analitik)', () => {
  for (const rho of [0.2, 0.5, 0.8]) {
    const P = packPatches(toPatches(box(4, 3, 2.6, rho), 0.5).patches);
    const E0 = 300;
    const sol = solvePatches(P, [new Float64Array(P.n).fill(E0)], { eps: 1e-6 });
    const ref = (rho * E0) / (1 - rho);
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < P.n; i++) { mn = Math.min(mn, sol.Eind[i]); mx = Math.max(mx, sol.Eind[i]); }
    rel(mn, ref, 2e-3, `ρ = ${rho} en küçük`);
    rel(mx, ref, 2e-3, `ρ = ${rho} en büyük`);
  }
});

test('kapalı boşluk: düzgün olmayan E_dir — alan ortalaması E_ind = Φ·ρ/(A·(1 − ρ)), enerji korunumu', () => {
  const rho = 0.6;
  const P = packPatches(toPatches(box(5, 3, 3, rho), 0.5).patches);
  const R = rng(11);
  const Ed = new Float64Array(P.n).map(() => 1000 * R() * R());
  let Phi = 0, A = 0;
  for (let i = 0; i < P.n; i++) { Phi += P.area[i] * Ed[i]; A += P.area[i]; }
  const sol = solvePatches(P, [Ed], { eps: 1e-4 });
  let s = 0, absorbed = 0;
  for (let i = 0; i < P.n; i++) { s += P.area[i] * sol.Eind[i]; absorbed += P.area[i] * (1 - P.rho[i]) * (Ed[i] + sol.Eind[i]); }
  rel(s / A, cavityIndirect(Phi, A, rho), 1e-6, 'alan ortalaması');
  rel(absorbed, Phi, 1e-6, 'emilen = gelen');
  assert.throws(() => cavityIndirect(1, 0, 0.5));
  assert.throws(() => cavityIndirect(1, 1, 1));
});

test('ortam terimi: erken durdurulan çözüm de enerjiyi korur ve yakınsamış çözüme yakındır', () => {
  const P = packPatches(toPatches(box(3, 3, 3, 0.7), 0.5).patches);
  const Ed = new Float64Array(P.n);
  for (let i = 0; i < P.n; i++) Ed[i] = P.center[3 * i + 2] < 1e-6 ? 500 : 0; // yalnız döşeme aydınlık
  const full = solvePatches(P, [Ed], { eps: 1e-6 });
  const early = solvePatches(P, [Ed], { eps: 0.05 });
  assert.ok(early.stats.shots < full.stats.shots);
  assert.ok(early.stats.ambient[0] > 0);
  let sF = 0, sE = 0, A = 0;
  for (let i = 0; i < P.n; i++) { sF += P.area[i] * full.Eind[i]; sE += P.area[i] * early.Eind[i]; A += P.area[i]; }
  rel(sE, sF, 1e-3, 'toplam dolaylı akı korunur');
  for (let i = 0; i < P.n; i += 7) rel(early.Eind[i], full.Eind[i], 0.08, `yama ${i}`);
});
