// Eğimli arazide yerleşim (src/pv/terrainlayout.js, docs/features/pvterrain.md): oturtma, sıra adımı, denetimler, kablo; elle hesaplanmış ve
// bağımsız ışın izlemeyle denetlenmiş değerler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutTerrain, seatTable, makeCtx, criterionSuns, rowMargin, tableChecks, legClasses, gradeHint, terrainRoute, terrainSummary, chebyshev, whyKey, whyText } from '../src/pv/terrainlayout.js';
import { layoutArray, arrayFrame } from '../src/pv/layout.js';
import { assignStrings } from '../src/pv/cabling.js';
import { shadingPitch } from '../src/pv/rowshade.js';
import { declinationOn, winterSolstice } from '../src/pv/sun.js';
import { FLAG, makeTin, zAt, horizonTan } from '../src/pv/terrain.js';
import { planePoint, planeZ, slopeRun, sunLocal } from '../src/pv/tableplane.js';

const D2R = Math.PI / 180, yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const dizi = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
/** Izgara ağı, z = f(x, y); don: köşeler verilmeden önce dünyaya taşınır; at: üçgen atma ölçütü (ortası) */
function ag(xs, ys, f, { don = (p) => p, at = null, flag = null } = {}) {
  const P = [], T = [], G = [], ny = ys.length;
  xs.forEach((x, i) => ys.forEach((y, j) => {
    P.push([...don([x, y]), f(x, y)]);
    if (i && j) {
      if (at?.((xs[i - 1] + x) / 2, (ys[j - 1] + y) / 2)) return;
      const a = (i - 1) * ny + j - 1, b = a + ny;
      T.push(a, b, b + 1, a, b + 1, a + 1); const q = flag ? flag((xs[i - 1] + x) / 2, (ys[j - 1] + y) / 2) : 0; G.push(q, q);
    }
  }));
  const ox = Math.floor(P[0][0]), oy = Math.floor(P[0][1]);
  return makeTin(P.map((p) => p[0] - ox), P.map((p) => p[1] - oy), P.map((p) => p[2]), T, { org: [ox, oy], flag: G });
}
const duzlem = (gx, gy, z = 100, x = [-60, 400], y = [-60, 400]) => ag(x, y, (a, b) => z + gx * a + gy * b);
const dikdortgen = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
/** Tek parça 10 × 4 m masa: elle hesapla karşılaştırmak için */
const M4 = { length: 10, width: 4, Pmax_W: 1000 }, TEK = { module: M4, orient: 'landscape', nCols: 1, nRows: 1, lat: 39, setback: 0 };
const MOD = { length: 2.278, width: 1.134, Pmax_W: 550 };
const LIM = { tauMax: 15, guMax: 20, gvMax: 20, cMin: 0.6, footF: 0.6, footR: 2.6, legMin: 0.4, legMax: 3, stepMax: 0.6, kinkMax: 6 }, ENV = { zErr: 0.05, state: true, supportSpacing: 2.5 };
/** Güneş tam karşıda, yükseltisi derece olan tek ölçüt anı */
const ogle = (derece) => ({ from: 12, to: 12, lat: 90 - derece + declinationOn(winterSolstice(45, 2026)) });
const dalgali = (x, y) => 950 + 0.06 * y + 0.03 * x + 6 * Math.sin(x / 40) * Math.cos(y / 35) + 0.8 * Math.sin(x / 13 + y / 17);

test('Chebyshev doğrusu', () => {
  const q = chebyshev([0, 2, 4, 6], [0, 0.3, 0.3, 0.6]);
  yakin(q.slope, 0.075, 1e-12); yakin(q.range, 0.15, 1e-12);
  assert.deepEqual(chebyshev([0, 5], [1, 2]), { slope: 0.2, range: 0 });
  // bütün nokta çiftlerinin eğimleriyle karşılaştırma
  let r = 5; const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 300; k++) {
    const n = 2 + Math.floor(rnd() * 9), u = Array.from({ length: n }, (_, i) => i + 0.5 * rnd()), z = u.map(() => 950 + 2 * rnd());
    let en = n === 2 ? 0 : Infinity;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const m = (z[j] - z[i]) / (u[j] - u[i]), d = u.map((x, l) => z[l] - m * x); en = Math.min(en, Math.max(...d) - Math.min(...d)); }
    const c = chebyshev(u, z), d = u.map((x, l) => z[l] - c.slope * x);
    yakin(c.range, en, 1e-9); yakin(Math.max(...d) - Math.min(...d), c.range, 1e-9);
  }
});

test('oturtma: eğik düzlemde eksen, eğim, azimut ve ayak boyları', () => {
  const G = { ...LIM, legMin: null }, C = makeCtx(TEK, G, { zErr: 0 }), s = seatTable(duzlem(0.05, -0.1), { u0: 3, v0: 7, cols: 1 }, C);
  yakin(s.tau, 2.862405, 1e-6); yakin(s.pw, 9.987523, 1e-6); yakin(s.gu, 0.05, 1e-12); yakin(s.gv, -0.1, 1e-12); yakin(s.gMax, Math.hypot(0.05, 0.1), 1e-12);
  const f = s.legs.filter((l) => l.e === 'f'), r = s.legs.filter((l) => l.e === 'r');
  assert.equal(f.length, 5); // ⌈10 / 2,5⌉ + 1
  for (const l of f) yakin(l.len, 0.940134, 1e-6); for (const l of r) yakin(l.len, 2.073914, 1e-6);
  for (const l of s.legs) { yakin(planeZ(s.plane, l.u, l.v) - zAt(duzlem(0.05, -0.1), l.u, l.v), l.len, 1e-9); }
  yakin(s.clear, 0.6, 1e-9);
  const L = layoutTerrain({ ...TEK, boundary: dikdortgen(10.6, 5), optimize: false }, duzlem(0.05, -0.1), G, { zErr: 0, state: true });
  yakin(L.tables[0].tilt, 25.152864, 1e-6); yakin(L.tables[0].az, 186.112598, 1e-6); yakin(L.tables[0].w, 9.987523, 1e-6);
  for (const [gy, on, arka] of [[0, 0.88, 1.812], [0.1, 0.82, 1.552], [-0.1, 0.94, 2.072]]) {
    const q = seatTable(duzlem(0, gy), { u0: 0, v0: 0, cols: 1 }, C);
    yakin(q.legs[0].len, on, 5e-4); yakin(q.legs.at(-1).len, arka, 5e-4); assert.equal(q.tau, 0);
  }
});

test('oturtma: tümsek örneklenmez, kesin bulunur; açıklık ve belirsizlik payı; arazi eksikse null', () => {
  // masanın ortasında 2 m genişlikte, köşelere ve ayaklara değmeyen 1 m tümsek
  const T = ag([-10, 4, 5, 6, 20], [-10, 1, 1.6, 2.2, 20], (x, y) => (x === 5 && y === 1.6 ? 101 : 100)), C = makeCtx(TEK, { ...LIM, legMin: null }, { zErr: 0.1 }), s = seatTable(T, { u0: 0, v0: 0, cols: 1 }, C);
  yakin(planeZ(s.plane, 5, 1.6), 101.7, 1e-9); // tümsek + 0,6 + 0,1
  assert.equal(seatTable(ag([-10, 20], [-10, 3], () => 0), { u0: 0, v0: 0, cols: 1 }, C), null); // arkası arazi dışında
  assert.equal(seatTable(ag([-10, 20], [-10, 20], () => 0, { flag: () => FLAG.long }), { u0: 0, v0: 0, cols: 1 }, C), null);
});

test('basamaklı kip: ayak bandı aşılır, ipucu iki yana eşit düzeltme verir', () => {
  const prm = { ...TEK, module: { length: 9, width: 4 }, tilt: 0, boundary: dikdortgen(9, 4), optimize: false, align: 'left' }, G = { ...LIM, follow: 'step', cMin: null, legMin: 0.5, legMax: 1.2, pad: 2 }, env = { zErr: 0, state: true, supportSpacing: 3 };
  const T = duzlem(0.1, 0), L = layoutTerrain(prm, T, G, env), q = L.tables[0];
  assert.equal(q.tau, 0);
  q.legs.filter((l) => l.e === 'f').forEach((l, i) => yakin(l.len, 1.4 - 0.3 * i, 1e-9));
  assert.deepEqual(q.legs.slice(0, 4).map((l) => l.ok), [false, true, true, true]);
  assert.equal(q.state, false); assert.equal(L.terrain.state, false);
  const w = q.why.find((x) => x.code === 'LEG'); yakin(w.value, 1.4, 1e-9); assert.equal(w.limit, 1.2);
  const h = gradeHint(q, G);
  yakin(h.dz, -0.1, 1e-9); yakin(h.cut[3], 0.1, 1e-9); yakin(h.fill[0], 0.1, 1e-9); yakin(h.cutSum, 0.2, 1e-9); yakin(h.fillSum, 0.2, 1e-9); // ön ve arka ayak
  const S = terrainSummary(L, T, { G, zErr: 0 });
  assert.deepEqual(S.hint, { n: 1, max: 0.1, cut: 0.4, fill: 0.4 });
  assert.equal(terrainSummary(L, T, { G: { ...G, pad: null } }).hint.cut, null);
  // izleyen kipte hepsi 0,5: sorun kalmaz
  const I = layoutTerrain(prm, T, { ...G, follow: 'row' }, env).tables[0];
  for (const l of I.legs) yakin(l.len, 0.5, 1e-9);
  assert.equal(gradeHint(I, G), null);
  // alt kenar açıklığı girilmişse ipucu masayı onun altına indirmez
  const A = layoutTerrain(prm, T, { ...G, cMin: 0.5 }, env).tables[0], ha = gradeHint(A, { ...G, cMin: 0.5 });
  assert.equal(ha.dz, 0); yakin(ha.fillSum, 0.4, 1e-9); assert.equal(ha.cutSum, 0);
});

test('sıra adımı: eğimli yamaçta kapalı formül, kırılan zeminde sıra yerleri', () => {
  const p = { ...TEK, ...ogle(20), boundary: dikdortgen(10, 60), optimize: false }, G = { follow: 'step', cMin: 0 };
  const adim = (T) => layoutTerrain(p, T, G, { zErr: 0, state: true }).rows.map((r) => r.v0);
  for (const [gy, d] of [[0, 8.27], [0.1, 6.487], [-0.1, 11.403]]) {
    const v = adim(duzlem(0, gy)), a = Math.atan(gy), kapali = (4 * Math.sin(45 * D2R) * Math.cos(a)) / Math.sin(20 * D2R + a);
    yakin(kapali, d, 1e-3); assert.ok(v.length > 4);
    for (let i = 1; i < v.length; i++) yakin(v[i] - v[i - 1], kapali, 3e-3, `eğim ${gy}`);
  }
  const v = adim(ag([-5, 40], [-5, 8, 80], (x, y) => 100 + Math.max(0, y - 8) * 0.1));
  [0, 8.2116, 14.699, 21.186].forEach((b, i) => yakin(v[i], b, 3e-3));
  // zemin güneş açısından dik alçalıyor: gölgesiz konum yok
  const L = layoutTerrain(p, duzlem(0, -0.4), G, { zErr: 0, state: true });
  assert.equal(L.rows.length, 1); assert.match(L.notes.join('\n'), /5\d m boyunca seçilen saatlerde gölgesiz konum yok/);
});

test('düz arazi: masa, modül, adım ve kablo düz hesapla aynı', () => {
  const T = duzlem(0, 0), S = shadingPitch({ L: 4, tilt: 25, azimuth: 180, lat: 39, from: 10, to: 14 });
  yakin(S.pitch, 7.350384004898, 1e-9);
  yakin(layoutTerrain({ ...TEK, boundary: dikdortgen(110, 60) }, T, {}, {}).rows[1].pitch, S.pitch, 1e-9);
  for (const ek of [{}, { pitchMode: 'gcr', gcr: 0.4 }, { pitchMode: 'manual', pitch: 9 }, { lat: -39, azimuth: 0 }, { azimuth: 165, northDeg: 100, pitchMode: 'manual', pitch: 8 }, { fireRun: 40, fireWidth: 6, pitchMode: 'manual', pitch: 8 }]) {
    const p = { boundary: dikdortgen(131, 77), module: MOD, lat: 39, ...ek }, a = layoutArray(p), b = layoutTerrain(p, T, { cont: false }, { zErr: 0, state: true });
    assert.equal(b.tables.length, a.tables.length); assert.equal(b.modules.length, a.modules.length); assert.ok(a.modules.length > 1000);
    a.modules.forEach((m, i) => { const n = b.modules[i]; for (const k of ['id', 'table', 'row', 'lane', 'col']) assert.equal(n[k], m[k]); for (const k of ['u', 'v', 'u0', 'v0', 'w', 'd']) yakin(n[k], m[k], 1e-9); for (let q = 0; q < 4; q++) yakin(Math.hypot(n.corners[q][0] - m.corners[q][0], n.corners[q][1] - m.corners[q][1]), 0, 1e-9); });
    a.tables.forEach((q, i) => { const n = b.tables[i]; assert.deepEqual([n.id, n.row, n.col, n.cols, n.lanes, n.modules], [q.id, q.row, q.col, q.cols, q.lanes, q.modules]); yakin(n.W, q.w, 1e-12); });
    for (const k of ['modules', 'tables', 'rows', 'kWp', 'boundaryArea', 'moduleArea']) assert.equal(b.totals[k], a.totals[k]);
    assert.deepEqual(b.totals.tableSizes, a.totals.tableSizes); yakin(b.totals.planCoverage, a.totals.planCoverage, 1e-12); assert.deepEqual(b.frame, a.frame);
    if (!ek.fireRun) for (const r of b.rows.slice(1)) yakin(r.pitch, a.pitch.pitch, 1e-9);
    const rt = terrainRoute(T, b), H = { u: 60, v: 50 }, man = (x, y) => Math.abs(x.u - y.u) + Math.abs(x.v - y.v);
    for (const pattern of ['serpentine', 'leapfrog', 'row']) for (const s of assignStrings(a, { ns: 16, stringsPerMppt: 2, mppts: 12, nInv: 1 }, { pattern }).strings) {
      for (let i = 1; i < s.modules.length; i++) { const x = s.modules[i - 1], y = s.modules[i]; const p = a.modules[x], q = a.modules[y]; yakin(rt(b.modules[x], b.modules[y], 'jumper').len, Math.abs(p.u - q.u) + slopeRun(a, p, q), 1e-9); }
      const h = rt(b.modules[s.modules[0]], H, 'home'); yakin(h.len, man(a.modules[s.modules[0]], H), 1e-9); assert.equal(h.gap, 0);
    }
  }
});

/** Yana gx eğimli, sonsuz uzun sıra: üst kenar ile arkadaki alt kenar aynı doğrultuda yükselir → Δv = H / (ta − gx·sh) */
const golge = (gx) => 4 * Math.cos(25 * D2R) + Math.max(...criterionSuns(TEK, 4, 25).suns.map((s) => (4 * Math.sin(25 * D2R) * Math.hypot(1, gx)) / (s.ta - Math.abs(gx) * Math.abs(s.sh))));
test('yana eğimli yamaçta adım masa sayısıyla büyümez; alt ve üst kenarda aralık korunur', () => {
  const adim = (n, gx) => { const L = layoutTerrain({ ...TEK, boundary: dikdortgen(n * 10.5 + 0.2, 45), optimize: false }, duzlem(gx, 0), { cMin: 0 }, { zErr: 0, state: true }); assert.equal(L.rows[0].tables.length, n); return L; };
  const a = adim(20, 0.05), b = adim(34, 0.05), c = adim(20, -0.05);
  const k = golge(0.05); yakin(k, 7.6036, 1e-3); assert.ok(a.rows[1].pitch >= k - 2e-3 && a.rows[1].pitch < k + 0.07, String(a.rows[1].pitch)); // fark: masalar arası boşluk kapalı sayılır
   yakin(b.rows[1].pitch, a.rows[1].pitch, 5e-3); yakin(c.rows[1].pitch, a.rows[1].pitch, 5e-3);
  for (const L of [a, c]) for (const q of L.tables) if (q.col) { const o = L.tables[q.id - 1], alt = q.u0 - o.u0 - o.w, ust = alt + q.plane.shear - o.plane.shear; assert.ok(Math.min(alt, ust) >= 0.5 - 1e-9 && Math.min(alt, ust) < 0.501, `${alt} ${ust}`); yakin(q.nb[0].step, 0.5 * 0.05, 1e-3); yakin(q.nb[0].kink, 0, 1e-6); }
});

/** Bağımsız denetim: B'nin 5 × 5 noktasından güneşe giden ışın öndeki bir masayı deliyor mu */
function isinla(L, azimuth, shade, ayni = false) {
  const golgeli = new Set(), G = shade.samples.filter((s) => s.elevation > 0).map((s) => sunLocal(s.elevation, s.azimuth, azimuth));
  for (const B of L.tables) for (let i = 0; i < 25; i++) {
    const P = planePoint(B.plane, (B.W * (i % 5)) / 4, (B.plane.L * Math.floor(i / 5)) / 4);
    for (const A of L.tables) {
      if (ayni ? A.row !== B.row || A === B : A.row >= B.row || B.v0 - A.v0 > 45) continue;
      const m = A.plane, N = m.N;
      for (const g of G) {
        const c = g[0] * N[0] + g[1] * N[1] + g[2] * N[2], k = ((m.u0 - P[0]) * N[0] + (m.v0 - P[1]) * N[1] + (m.z0 - P[2]) * N[2]) / c;
        if (!(k > 1e-6)) continue;
        const q = [P[0] + k * g[0] - m.u0, P[1] + k * g[1] - m.v0, P[2] + k * g[2] - m.z0], x = q[0] * m.A[0] + q[2] * m.A[2], y = q[0] * m.D[0] + q[1] * m.D[1] + q[2] * m.D[2];
        if (x > 1e-3 && x < m.W - 1e-3 && y > 1e-3 && y < m.L - 2e-3) golgeli.add(B.id);
      }
    }
  }
  return golgeli;
}
test('dalgalı arazi: gölgesiz denen masaya ışın izlemede gölge düşmez; sıralar olabildiğince yakındır', () => {
  const T = ag(dizi(-40, 200, 40), dizi(-40, 200, 40), dalgali), p = { boundary: dikdortgen(130, 130), module: MOD, lat: 39, optimize: false };
  const cs = criterionSuns(p, 4.576, 25), a = layoutTerrain(p, T, LIM, ENV);
  assert.ok(a.tables.length > 90); assert.ok(a.tables.every((q) => q.crit === true && q.critBy === null)); assert.equal(isinla(a, 180, cs.shade).size, 0);
  assert.ok(a.pitch.max - a.pitch.min > 0.5); assert.ok(a.pitch.min <= a.pitch.mean && a.pitch.mean <= a.pitch.max); yakin(a.pitch.gcrMin, 4.576 / a.pitch.max, 1e-12);
  // her sıranın yeri ölçüte dayanır: en az bir masada pay küçüktür
  for (const r of a.rows.slice(1)) assert.ok(Math.min(...r.tables.map((i) => a.tables[i].critMargin ?? Infinity)) < 0.01, `sıra ${r.index}`);
  // sabit dar adımda gölge alanlar bulunur: ışın izlemenin gölgeli dediği hiçbir masa gölgesiz sayılmaz
  const b = layoutTerrain({ ...p, pitchMode: 'manual', pitch: 9.5 }, T, LIM, ENV), g = isinla(b, 180, cs.shade);
  assert.ok(g.size > 5); for (const i of g) assert.equal(b.tables[i].crit, false, `masa ${i}`);
  assert.equal(b.terrain.stats.crit.n, b.tables.filter((q) => q.crit === false).length); assert.ok(b.terrain.stats.crit.table <= g.size * 1.15, `${b.terrain.stats.crit.table} / ${g.size}`);
  for (const L of [a, b]) for (const q of L.tables) {
    for (const [i, c] of q.corners.entries()) yakin(planeZ(q.plane, c[0], c[1]), q.cornersZ[i], 1e-9);
    // açıklık: masanın altında rastgele noktalar
    for (let k = 0; k < 20; k++) { const [u, v, z] = planePoint(q.plane, q.W * ((k * 0.37) % 1), 4.576 * ((k * 0.61) % 1)); assert.ok(z - zAt(T, u, v) >= 0.65 - 1e-9); }
  }
});

test('sarp ve kırık arazilerde ışın izlemenin gölgeli bulduğu masa hiç kaçmaz', () => {
  let r = 11; const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 8; k++) {
    const A = 2 + rnd() * 18, a = 14 + rnd() * 50, b = 14 + rnd() * 50, gx = (rnd() - 0.5) * 0.3, gy = (rnd() - 0.6) * 0.5, sev = k % 3 ? 0 : 5, azimuth = 180 + ((k % 3) - 1) * 15;
    const T = ag(dizi(-40, 160, 50), dizi(-40, 160, 50), (x, y) => 300 + gx * x + gy * y + A * Math.sin(x / a) * Math.cos(y / b) + (x + 0.5 * y > 80 ? sev : 0), { at: k % 4 === 3 ? (x, y) => Math.hypot(x - 60, y - 50) < 18 : null });
    const p = { boundary: [[0, 0], [110, 8], [120, 90], [60, 110], [-10, 80]], module: MOD, lat: 39, azimuth, pitchMode: k % 2 ? 'manual' : 'shade', pitch: 9, optimize: false }, L = layoutTerrain(p, T, { ...LIM, tauMax: 30, pitchMax: k === 6 ? 14 : null, follow: k % 5 === 2 ? 'step' : 'row' }, ENV);
    assert.ok(L.ok && L.tables.length, `${k}`);
    const g = isinla(L, azimuth, criterionSuns(p, 4.576, 25).shade), n = L.tables.filter((q) => q.critBy === 'table').length;
    for (const i of g) assert.equal(L.tables[i].critBy, 'table', `${k}: masa ${i}`);
    if (k % 2) assert.ok(n <= g.size + 4, `${k}: ${n} / ${g.size}`); else assert.equal(n, 0, `${k}`);
  }
});

test('gölge yan kenardan da gelir', () => {
  // A'nın üst kenarı B'nin tümüyle sağında kalır, ışın yan kenardan girer
  const C = makeCtx(TEK, { cMin: 0 }, { zErr: 0 }), T = duzlem(0, 0), A = seatTable(T, { u0: 14, v0: 0, cols: 1 }, C), B = seatTable(T, { u0: 0, v0: 5, cols: 1 }, C), sira = [{ v0: 0, vt: A.vt, zt: A.zt, tables: [A] }];
  const gol = (sh, ta) => rowMargin(B, sira, [{ ta, sh }]).margin;
  assert.ok(gol(1.2, 0.1) < 0); // B'nin sağ ucu üst kenar hizasında 11,65'te, 4 m daha önde 14'ü geçer
  assert.equal(gol(0.2, 0.1), Infinity); assert.equal(gol(-1.2, 0.1), Infinity);
  assert.ok(!(gol(1.2, 1) < 0)); // güneş yüksek: yan kenarın üstünden geçer
});

test('yarıküre, kaydırma ve döndürme', () => {
  const f = (x, y) => 100 + 0.08 * y + 0.03 * x + 2 * Math.sin(x / 25) * Math.cos(y / 30), p = { boundary: dikdortgen(100, 80), module: MOD, lat: 39 }, xs = dizi(-30, 130, 32), ys = dizi(-30, 110, 28);
  const a = layoutTerrain(p, ag(xs, ys, f), LIM, ENV);
  const ayni = (b, e, m) => { assert.equal(b.tables.length, a.tables.length, m); a.tables.forEach((q, i) => { yakin(b.tables[i].tau, q.tau, 1e-3, m); assert.equal(b.tables[i].state, q.state, m); }); a.rows.forEach((r, i) => { if (i) yakin(b.rows[i].pitch, r.pitch, e, m); }); };
  // güney yarıküre: 180° döndürülmüş saha
  ayni(layoutTerrain({ ...p, lat: -39, azimuth: 0, boundary: p.boundary.map(([x, y]) => [-x, -y]) }, ag(xs, ys, f, { don: ([x, y]) => [-x, -y] }), LIM, ENV), 1e-3, 'güney');
  const kay = ([x, y]) => [x + 500000, y + 4400000];
  ayni(layoutTerrain({ ...p, boundary: p.boundary.map(kay) }, ag(xs, ys, (x, y) => f(x, y) + 1000, { don: kay }), LIM, ENV), 1e-5, 'kaydırma');
  const c = Math.cos(37 * D2R), s = Math.sin(37 * D2R), don = ([x, y]) => [x * c - y * s, x * s + y * c];
  ayni(layoutTerrain({ ...p, northDeg: 127, boundary: p.boundary.map(don) }, ag(xs, ys, f, { don }), LIM, ENV), 1e-5, 'döndürme');
  // kuzeye bakan dizinin azimut aralığı 0 çevresindedir
  const g = layoutTerrain({ ...p, lat: -39, azimuth: 0, boundary: p.boundary.map(([x, y]) => [-x, -y]) }, ag(xs, ys, f, { don: ([x, y]) => [-x, -y] }), LIM, ENV).terrain.stats.az;
  assert.ok(g[0] > 300 && g[1] < 60, String(g));
});

test('eksik arazi: masa konmaz, yer sayılır, sonuç kontrol edilemedi', () => {
  const p = { boundary: dikdortgen(130, 100), module: MOD, lat: 39 }, tam = layoutTerrain(p, duzlem(0, 0), LIM, ENV);
  assert.equal(tam.terrain.state, true); assert.equal(tam.terrain.ok, tam.tables.length);
  const yari = layoutTerrain(p, duzlem(0, 0, 100, [-60, 70], [-60, 400]), LIM, ENV);
  assert.ok(yari.tables.length < tam.tables.length && yari.tables.length > 30); assert.equal(yari.terrain.state, null); assert.equal(yari.terrain.bad, 0);
  assert.equal(yari.holes.length, yari.terrain.holes.ground); assert.equal(yari.tables.length + yari.holes.length, tam.tables.length); // yer tutar, arkasındaki kaymaz
  assert.ok(yari.holes.every((h) => h.why === 'ground' && h.corners.length === 4 && h.u0 + h.w > 70)); assert.ok(yari.tables.every((q) => q.u0 + q.w <= 70 + 1e-6 && q.state === true));
  // arkası arazisiz: yer bandı düz adımla sayılır, şişmez
  const on = layoutTerrain({ ...p, optimize: false }, duzlem(0, 0, 100, [-60, 400], [-60, 30]), LIM, ENV), tam0 = layoutTerrain({ ...p, optimize: false }, duzlem(0, 0), LIM, ENV);
  assert.ok(Math.abs(on.tables.length + on.holes.length - tam0.tables.length) <= 11, `${on.tables.length} + ${on.holes.length} / ${tam0.tables.length}`);
  const yok = layoutTerrain(p, duzlem(0, 0, 100, [500, 600], [500, 600]), LIM, ENV);
  assert.equal(yok.ok, false); assert.match(yok.errors[0], /arazi verisi yok/); assert.equal(yok.tables.length, 0);
  assert.equal(layoutTerrain(p, null, LIM, ENV).ok, false); assert.equal(layoutTerrain(p, duzlem(0, 0), LIM, { ...ENV, state: false }).ok, false);
  assert.match(layoutTerrain({ ...p, mount: 'inplane' }, duzlem(0, 0), LIM, ENV).errors[0], /Çatı düzleminde montaj/);
  assert.deepEqual(layoutTerrain({ ...p, setback: null, module: {} }, duzlem(0, 0), LIM, ENV).errors, layoutArray({ ...p, setback: null, module: {} }).errors);
  // sınıra hiç masa sığmıyor: uygun denmez
  const kucuk = layoutTerrain({ ...p, boundary: dikdortgen(3, 3) }, duzlem(0, 0), LIM, ENV); assert.equal(kucuk.ok, true); assert.equal(kucuk.terrain.state, null);
});

test('boş, eksi ve olanaksız sınır hiçbir zaman uygun vermez', () => {
  const p = { boundary: dikdortgen(60, 30), module: MOD, lat: 39 }, T = duzlem(0.02, 0.03), run = (G, env = {}) => layoutTerrain(p, T, { ...LIM, ...G }, { ...ENV, ...env });
  assert.equal(run({}).terrain.state, true);
  const beklenen = { tauMax: 'TAU:limit', guMax: 'GU:limit', gvMax: 'GV:limit', cMin: 'CLR:limit', footF: 'LEG:foot', footR: 'LEG:foot', legMin: 'LEG:limit', legMax: 'LEG:limit', stepMax: 'STEP:limit', kinkMax: 'KINK:limit' };
  for (const [k, w] of Object.entries(beklenen)) for (const v of [null, '', undefined]) { const L = run({ [k]: v }); assert.equal(L.terrain.state, null, k); assert.equal(L.terrain.ok, 0, k); assert.deepEqual(Object.keys(L.terrain.stats.why), [w]); }
  const z = run({}, { zErr: null }); assert.equal(z.terrain.ok, 0); assert.deepEqual(Object.keys(z.terrain.stats.why).sort(), ['CLR:zErr', 'LEG:zErr']);
  const s = run({}, { state: null }); assert.equal(s.terrain.ok, 0); assert.deepEqual(s.terrain.stats.why, { 'SURF:surf': s.tables.length });
  for (const k of [...Object.keys(beklenen), 'pitchMax', 'legClass', 'drive', 'pad', 'compact']) for (const v of [-1, 'abc', 1e9]) { const L = run({ [k]: v }); assert.equal(L.ok, false, `${k} ${v}`); assert.ok(L.errors.length); assert.equal(L.terrain, null); }
  for (const G of [{ legMin: 2, legMax: 1 }, { footF: 2.6, footR: 0.6 }, { footF: 1, footR: 1 }, { footR: 4.5 }, { pitchMax: 3 }, { footF: null, footR: 0 }]) assert.equal(run(G).ok, false, JSON.stringify(G));
  assert.equal(run({}, { zErr: -1 }).ok, false);
  // basamak denetimi kapalıysa söylenir; basamaklı kipte eksen sınırı sorulmaz
  const k = run({ cont: false, stepMax: null, kinkMax: null }); assert.equal(k.terrain.state, true); assert.ok(k.notes.includes('Masalar arası basamak ve kırılma denetimi yapılmadı (kullanıcı kapattı)'));
  assert.equal(run({ follow: 'step', tauMax: null }).terrain.stats.why['TAU:limit'], undefined);
});

test('sınır aşımı, kısılan eksen, belirsizlik bandı, düz üçgen', () => {
  const p = { boundary: dikdortgen(60, 30), module: MOD, lat: 39 }, run = (T, G, env = {}) => layoutTerrain(p, T, { ...LIM, ...G }, { ...ENV, ...env });
  const e = run(duzlem(0.12, 0.09), { guMax: 10, gvMax: 8 }); assert.deepEqual(e.terrain.stats.why, { GU: e.tables.length, GV: e.tables.length }); assert.equal(e.terrain.state, false); yakin(e.tables[0].why[0].value, 12, 1e-6);
  assert.equal(run(duzlem(0.1, 0.08), { guMax: 10, gvMax: 8 }).terrain.state, true); // eşitlik uygundur
  const c = run(duzlem(0.12, 0), { tauMax: 2 }); assert.ok(c.tables.every((q) => Math.abs(q.tau - 2) < 1e-9)); assert.equal(c.terrain.stats.clipped, c.tables.length); assert.match(c.notes.join('\n'), /2(,0)?° sınırında tutuldu/); assert.equal(c.terrain.stats.why.TAU, undefined);
  // ayak: arka 1,862 (0,65 + 2,6·tan 25°)
  const ayak = (legMax, G = {}) => run(duzlem(0, 0), { legMax, ...G }).tables[0]; yakin(ayak(3).legs.at(-1).len, 1.8624, 1e-3);
  assert.equal(ayak(1.92).state, true); assert.equal(ayak(1.88).state, null); assert.equal(ayak(1.88).why[0].cause, 'near'); assert.equal(ayak(1.82).state, null); assert.equal(ayak(1.8).state, false);
  assert.equal(ayak(1.8, { legMin: null }).state, false); // bilinen sınır kesin aşılıyor
  const L = run(ag(dizi(-10, 90, 20), dizi(-10, 60, 14), () => 100, { flag: (x) => (x > 30 ? FLAG.flat : 0) }), {});
  assert.ok(L.terrain.ok > 0 && L.terrain.unknown > 0); assert.equal(L.terrain.state, null);
  for (const q of L.tables) { const d = q.legs.some((l) => l.flat); if (d) assert.deepEqual(q.why.map(whyKey), ['GU:flat', 'GV:flat', 'LEG:flat', 'CLR:clrFlat']); else if (!q.flat) assert.equal(q.state, true); }
  assert.equal(run(ag(dizi(-10, 90, 20), dizi(-10, 60, 14), (x) => 100 + 0.3 * x, { flag: () => FLAG.flat }), {}).terrain.stats.why.GU > 0, true); // aşım düz üçgende de uygun değildir
  assert.equal(whyText('GU'), 'sıra boyunca zemin eğimi sınırı aşıyor'); assert.equal(whyText('LEG:limit'), 'ayak boyu: sınır girilmedi'); assert.equal(whyText('SURF:surf'), 'arazi yüzeyi onay bekliyor');
});

test('komşu masalar: basamak, kırılma; uygun olmayan masayı yerleştirmeme', () => {
  // x = 30'da 1,2 m şev: basamaklı kipte komşular arası fark
  const T = ag([-10, 30, 30.4, 90], [-10, 60], (x) => (x > 30.2 ? 101.2 : 100)), p = { boundary: dikdortgen(72, 12), module: MOD, lat: 39, optimize: false }, G = { ...LIM, follow: 'step', guMax: 30, legMax: 4 };
  const L = layoutTerrain(p, T, G, ENV); assert.ok(L.terrain.stats.why.STEP >= 2); assert.ok(L.terrain.stats.step[1] > 0.6); assert.equal(L.terrain.state, false);
  const S = layoutTerrain(p, T, { ...G, skipBad: true }, ENV); assert.ok(S.terrain.holes.bad > 0); assert.equal(S.tables.length + S.holes.length, L.tables.length); assert.equal(S.terrain.bad, 0); assert.equal(S.terrain.state, true);
  S.tables.forEach((q, i) => assert.equal(q.id, i)); S.modules.forEach((m, i) => { assert.equal(m.id, i); assert.ok(S.tables[m.table].modules.includes(i)); });
  // kırılma: vadi
  const V = layoutTerrain({ ...p, boundary: dikdortgen(50, 12) }, ag([-10, 25, 90], [-10, 60], (x) => 100 + 0.15 * Math.abs(x - 25)), { ...LIM, legMax: 6 }, ENV); assert.ok(V.terrain.stats.why.KINK > 0); assert.ok(V.terrain.stats.kink[1] > 6);
  // geçidin iki yanındaki masalar bitişik sayılmaz
  const F = layoutTerrain({ ...p, fireRun: 24, fireWidth: 6 }, T, G, ENV); assert.ok(F.tables.some((q) => q.col && q.nb.length === 1 && F.tables[q.id - 1].nb.length <= 1));
});

test('yangın geçidi iki yönde, eğik masada da en az genişliğinde; girintili sınır ve engel', () => {
  const T = ag(dizi(-40, 200, 40), dizi(-40, 200, 40), dalgali), L6 = [[0, 0], [150, 0], [150, 60], [70, 60], [70, 140], [0, 140]], engel = [[30, 20], [45, 20], [45, 40], [30, 40]];
  for (const G of [LIM, { ...LIM, follow: 'step', legMax: 6 }]) {
    const p = { boundary: L6, obstacles: [engel], paths: [{ pts: [[-5, 75], [80, 75]], width: 5 }], module: MOD, lat: 39, fireRun: 36, fireWidth: 6, optimize: false }, L = layoutTerrain(p, T, G, ENV);
    assert.ok(L.tables.length > 40);
    const ic = ([x, y]) => x >= 1 - 1e-6 && y >= 1 - 1e-6 && ((x <= 149 + 1e-6 && y <= 59 + 1e-6) || (x <= 69 + 1e-6 && y <= 139 + 1e-6));
    for (const q of L.tables) { assert.ok(q.corners.every(ic)); const x = q.corners.map((c) => c[0]), y = q.corners.map((c) => c[1]); assert.ok(Math.max(...x) <= 29.5 + 1e-6 || Math.min(...x) >= 45.5 - 1e-6 || Math.max(...y) <= 19.5 + 1e-6 || Math.min(...y) >= 40.5 - 1e-6); assert.ok(Math.max(...y) <= 72.5 + 1e-6 || Math.min(...y) >= 77.5 - 1e-6); }
    const blok = (list) => { let a = null, son = null; for (const [x, w] of list) { if (son == null || x - son >= 6 - 1e-6) a = x; son = x + w; assert.ok(son - a <= 36 + 1e-6, `blok ${son - a}`); } };
    blok(L.rows.map((r) => [r.v0, L.pitch.footDepth])); for (const r of L.rows) { blok(r.tables.map((i) => [L.tables[i].u0, L.tables[i].w])); blok(r.tables.map((i) => [L.tables[i].u0 + L.tables[i].plane.shear, L.tables[i].w])); }
  }
  // yol gölge adımından bağımsız: yoldan sonra ilk uygun yer
  const Y = layoutTerrain({ boundary: dikdortgen(80, 60), module: MOD, lat: 39, optimize: false, paths: [{ pts: [[-5, 22], [85, 22]], width: 6 }] }, duzlem(0, 0), { cont: false }, {}); assert.ok(Y.rows.some((r) => r.v0 >= 25 - 1e-9 && r.v0 < 25.003), String(Y.rows.map((r) => r.v0)));
  assert.match(layoutTerrain({ boundary: dikdortgen(80, 60), module: MOD, lat: 39, fireRun: 5, fireWidth: 3 }, duzlem(0, 0), {}, {}).errors[0], /kesintisiz blok sınırını/);
});

test('yakın arazi: öndeki sırt güneşi kapatırsa ilk sıra gölgesiz sayılmaz; hızlı süzgeç kesin aramayla aynı', () => {
  const sirt = ag([-300, 400], [-60, -22, -20, -18, 200], (x, y) => (y === -20 ? 110 : 100)), p = { boundary: dikdortgen(60, 40), module: MOD, lat: 39, optimize: false, setback: 0 }, L = layoutTerrain(p, sirt, LIM, ENV);
  assert.equal(L.tables[0].crit, false); assert.equal(L.tables[0].critBy, 'hill'); assert.equal(L.terrain.stats.crit.table, 0); assert.ok(L.terrain.stats.crit.hill >= L.rows[0].tables.length); assert.equal(L.tables.at(-1).crit, true);
  assert.equal(layoutTerrain(p, duzlem(0, 0), LIM, ENV).terrain.stats.crit.n, 0);
  const T = ag(dizi(-60, 220, 56), dizi(-60, 220, 56), (x, y) => 100 + 14 * Math.sin(x / 21) * Math.cos(y / 19) + 0.02 * x), D = layoutTerrain({ ...p, boundary: dikdortgen(150, 150), pitchMode: 'manual', pitch: 14 }, T, LIM, ENV), S = criterionSuns(p, 4.576, 25).suns;
  let n = 0;
  for (const q of D.tables) {
    const kapali = [0, 0.5, 1].some((f) => { const P = planePoint(q.plane, f * q.W, 0); return S.some((s) => horizonTan(T, P[0], P[1], P[2], s.sh, -1) > s.ta / Math.hypot(1, s.sh) + 1e-9); });
    if (kapali) { n++; assert.equal(q.crit, false); } else assert.notEqual(q.critBy, 'hill');
  }
  assert.ok(n > 5 && n < D.tables.length / 2, String(n));
});

test('adım üst sınırı: gölge alan masa boş bırakılır ve sayılır; enlem yoksa gölge kontrol edilemedi', () => {
  const p = { boundary: dikdortgen(150, 90), module: MOD, lat: 39, optimize: false }, T = ag([-60, 60, 64, 400], [-60, 400], (x, y) => 100 - (x > 62 ? 0.12 * (y + 60) : 0)), a = layoutTerrain(p, T, LIM, ENV), b = layoutTerrain(p, T, { ...LIM, pitchMax: 10 }, ENV);
  assert.ok(a.pitch.max > 10); assert.ok(b.terrain.holes.shade > 0); assert.ok(b.rows.slice(1).every((r) => r.pitch <= 10 + 1e-9)); assert.ok(b.tables.every((q) => q.critBy !== 'table')); assert.equal(b.holes.filter((h) => h.why === 'shade').length, b.terrain.holes.shade);
  assert.ok(b.tables.some((q) => q.pitchV > 10)); // önü boş kalan masanın gerçek adımı büyür
  const y = layoutTerrain({ ...p, boundary: dikdortgen(50, 90) }, duzlem(0, -0.12), { ...LIM, pitchMax: 10 }, ENV); assert.match(y.notes.join('\n'), /m boyunca sıra konmadı/); assert.ok(y.rows.length > 1 && y.tables.every((q) => q.crit));
  const e = layoutTerrain({ ...p, lat: null, pitchMode: 'manual', pitch: 9 }, T, LIM, ENV); assert.equal(e.ok, true); assert.ok(e.tables.every((q) => q.crit === null && q.critMargin === null)); assert.equal(e.terrain.stats.crit, null); assert.match(e.notes.join('\n'), /kontrol edilemedi/);
  assert.equal(layoutTerrain({ ...p, lat: null }, T, LIM, ENV).ok, false);
});

test('kablo: aynı masada eğik boy, masalar arasında kot farkı, ana hatta arazi boyu ve boşluk', () => {
  const T = duzlem(0.1, 0.05, 100, [-60, 60], [-60, 400]), L = layoutTerrain({ boundary: dikdortgen(55, 40), module: MOD, lat: 39 }, T, LIM, ENV), rt = terrainRoute(T, L), q = L.tables[1], m = q.modules.map((i) => L.modules[i]);
  yakin(rt(m[0], m[9], 'jumper').len, 9 * (1.134 + 0.02), 1e-9); yakin(rt(m[0], m[9], 'jumper').len, Math.abs(m[9].u - m[0].u) / Math.cos(q.tau * D2R), 1e-9);
  // şeritler masa düzleminde modül boyu + boşluk kadar aralıklı; plandaki yana kayma bunun içindedir (rc.9'a kadar plandaki |Δu|/cos τ + |Δv| = 2,18 m bekleniyordu)
  const du10 = Math.abs(m[10].u - m[0].u); assert.ok(du10 > 0.05); yakin(rt(m[0], m[10], 'jumper').len, 2.278 + 0.02, 1e-9);
  const n = L.modules[L.tables[2].modules[0]], du = n.u - m[9].u; yakin(rt(m[9], n, 'jumper').len, Math.hypot(du, 0.1 * du), 1e-6);
  const h = rt(m[0], { u: m[0].u + 20, v: m[0].v + 10 }, 'home'); yakin(h.len, 20 * Math.hypot(1, 0.1) + 10 * Math.hypot(1, 0.05), 1e-9); assert.ok(h.pts.length >= 3 && h.pts.every((p) => Number.isFinite(p[2])));
  const g = rt(m[0], { u: 80, v: m[0].v }, 'home'); yakin(g.gap, 20, 1e-6); yakin(g.len, (60 - m[0].u) * Math.hypot(1, 0.1) + 20, 1e-6);
  // modül köşeleri ve ortası masa düzleminde
  for (const x of L.modules) { const p = L.tables[x.table].plane, [u, v] = arrayFrame(180, 90).toLocal(x.center3); yakin(planeZ(p, u, v), x.center3[2], 1e-9); yakin(u, x.u, 1e-9); }
});

test('ayak sınıfı ve kayıt özeti', () => {
  assert.deepEqual(legClasses([0.82, 0.94, 1.552, 2.072], 0.25, 1.5), [{ len: 2.5, n: 2 }, { len: 3.25, n: 1 }, { len: 3.75, n: 1 }]);
  assert.deepEqual(legClasses([1, 1.25], 0.25), [{ len: 1, n: 1 }, { len: 1.25, n: 1 }]); assert.deepEqual(legClasses([1], null), []);
  const T = duzlem(0.02, 0.03), G = { ...LIM, legClass: 0.25, drive: 1.5 }, L = layoutTerrain({ boundary: dikdortgen(60, 30), module: MOD, lat: 39 }, T, G, ENV), S = terrainSummary(L, T, { name: 'Mevcut', key: 'k1', kinds: ['point'], zErr: 0.05, G });
  const bak = (o, yol = '') => { for (const [k, v] of Object.entries(o)) if (typeof v === 'number') assert.ok(Number.isFinite(v), yol + k); else if (v && typeof v === 'object') bak(v, `${yol + k}.`); };
  bak(S); assert.deepEqual(JSON.parse(JSON.stringify(S)), S);
  assert.equal(S.state, true); assert.equal(S.ok, L.tables.length); assert.deepEqual(S.why, {}); assert.deepEqual([S.gu[0], S.gv[1]], [2, 3]); assert.equal(S.legs.reduce((s, x) => s + x.n, 0), S.legN);
  yakin(S.legSum, L.tables.flatMap((q) => q.legs).reduce((s, l) => s + l.len + 1.5, 0), 1e-3); assert.equal(S.hint, null); assert.equal(S.limits.legMax, 3); assert.equal(S.zErr, 0.05); assert.equal(S.src.m, 2);
  assert.equal(tableChecks(L.tables[0], G, ENV).state, true); assert.equal(tableChecks(L.tables[0], {}, {}).state, null);
});

test('aynı sıradaki yüksek masa yandan gölgelerse masa gölgesiz sayılmaz', () => {
  const p = { boundary: dikdortgen(90, 30), module: MOD, lat: 39, optimize: false }, G = { ...LIM, follow: 'step', legMax: 6, guMax: 30 }, shade = criterionSuns(p, 4.576, 25).shade;
  for (const gx of [0.14, -0.14]) {
    const L = layoutTerrain(p, duzlem(gx, 0), G, ENV), g = isinla(L, 180, shade, true), n = L.tables.filter((q) => q.critBy === 'side');
    assert.ok(g.size > 5); for (const i of g) { assert.equal(L.tables[i].crit, false, `masa ${i}`); assert.equal(L.tables[i].critBy, 'side'); }
    assert.ok(n.length <= g.size + 2, `${n.length} / ${g.size}`); assert.equal(L.terrain.stats.crit.side, n.length); assert.equal(L.terrain.stats.crit.n, n.length);
    for (const r of L.rows) assert.equal(L.tables[gx > 0 ? r.tables.at(-1) : r.tables[0]].crit, true); // en yüksek masanın komşusu ondan alçak
  }
  // zemini izleyen kipte aynı yamaçta basamak yok
  const D = layoutTerrain(p, duzlem(0.14, 0), { ...LIM, guMax: 30 }, ENV); assert.equal(isinla(D, 180, shade, true).size, 0); assert.ok(D.tables.every((q) => q.crit === true));
});

test('dalgalı arazide yan yana her masa çifti basamak ve kırılma denetimine girer', () => {
  // eğik masada boşluk birkaç mm büyür: çift bu yüzden denetim dışında kalmaz
  const T = ag(dizi(-40, 200, 40), dizi(-40, 200, 40), dalgali), p = { boundary: dikdortgen(130, 130), module: MOD, lat: 39, optimize: false }, L = layoutTerrain(p, T, { ...LIM, stepMax: null, kinkMax: null }, ENV);
  assert.ok(L.tables.length > 90);
  for (const r of L.rows) r.tables.forEach((i, k) => assert.equal(L.tables[i].nb.length, (k > 0) + (k < r.tables.length - 1), `masa ${i}`));
  assert.equal(L.terrain.stats.why['STEP:limit'], L.tables.length); assert.equal(L.terrain.ok, 0);
});

test('büyük yerleşimin ipucu özeti; sütun sayısı verilmeyen oturtma; boş kalan yerleşim ve ölçüt dışı saatler söylenir', () => {
  const T = duzlem(0, 0), G = { ...LIM, legMax: 1.2, pad: 1 }, p = { boundary: dikdortgen(60, 12), module: MOD, lat: 39, optimize: false }, L = layoutTerrain(p, T, G, ENV), tek = terrainSummary(L, T, { G, zErr: 0.05 }).hint;
  const S = terrainSummary({ ...L, tables: Array.from({ length: 9000 }, () => L.tables[0]) }, T, { G, zErr: 0.05 }).hint; assert.equal(S.n, 9000); assert.equal(S.max, tek.max);
  const C = makeCtx(p, LIM, ENV); assert.deepEqual(seatTable(T, { u0: 1, v0: 1 }, C), seatTable(T, { u0: 1, v0: 1, cols: 10 }, C));
  const B = layoutTerrain(p, T, { ...G, skipBad: true }, ENV); assert.equal(B.tables.length, 0); assert.equal(B.terrain.state, null); assert.ok(B.terrain.holes.bad > 0);
  assert.match(B.notes.join('\n'), /hepsi boş bırakıldı/); assert.doesNotMatch(B.notes.join('\n'), /hiç masa sığmadı/);
  const K = layoutTerrain({ ...p, azimuth: 0, pitchMode: 'gcr' }, T, LIM, ENV); assert.match(K.notes.join('\n'), /güneş dizinin arkasında/);
});
