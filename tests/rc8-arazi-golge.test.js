// Eğimli arazide gölge (src/pv/terrainshade.js, docs/features/pvterrain.md): elle ve ikinci yöntemle (ışın izleme) bulunmuş değerler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shadedFractionDz, shadowPolygon, unionArea, tauGroups, buildShade } from '../src/pv/terrainshade.js';
import { tablePlane, planePoint, sunLocal } from '../src/pv/tableplane.js';
import { makeTin } from '../src/pv/terrain.js';
import { arrayFrame, layoutArray } from '../src/pv/layout.js';
import { shadedFraction } from '../src/pv/rowshade.js';
import { rowDiffuseLoss } from '../src/pv/yield.js';
import { sunFromSolarTime } from '../src/pv/sun.js';

const D = Math.PI / 180, yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
/** Elle kurulmuş yerleşim: list = [{u, v, z, W, L, beta, tau, cols}] */
function yerlesim(list, { beta = 25, L = 4, W = 10, cols = 5, terrain = { state: true, holes: { ground: 0 } } } = {}) {
  const modules = [], tables = list.map((o, id) => {
    const plane = tablePlane({ u0: o.u ?? 0, v0: o.v, z0: o.z ?? 0, W: o.W ?? W, L: o.L ?? L, beta, tau: o.tau ?? 0 }), n = o.cols ?? cols, ids = [];
    for (let k = 0; k < n; k++) { ids.push(modules.length); modules.push({ id: modules.length, table: id }); }
    return { id, plane, cols: n, lanes: 1, modules: ids };
  });
  return { tables, modules, terrain };
}
const alan = (nr, nc, { p = 7.35, W = 10, ara = 0.5, z = () => 0, tau = () => 0 } = {}) => Array.from({ length: nr * nc }, (_, i) => { const u = (i % nc) * (W + ara), v = Math.floor(i / nc) * p; return { u, v, z: z(u, v), tau: tau(u, v), W }; });
const duzTin = (f = () => 0, r = 200) => makeTin([-r, r, r, -r], [-r, -r, r, r], [f(-r, -r), f(r, -r), f(r, r), f(-r, r)], [0, 1, 2, 0, 2, 3]);
/** İkinci yöntem: masadaki nokta ağından güneşe ışın */
function isin(B, As, s, ns = 200, nt = 200) {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let c = 0;
  for (let i = 0; i < ns; i++) for (let j = 0; j < nt; j++) {
    const p = planePoint(B, ((i + 0.5) / ns) * B.W, ((j + 0.5) / nt) * B.L);
    if (As.some((A) => {
      const q = dot(s, A.N), P0 = [A.u0, A.v0, A.z0];
      if (Math.abs(q) < 1e-12) return false;
      const k = dot(P0.map((x, l) => x - p[l]), A.N) / q;
      if (k <= 1e-9) return false;
      const w = p.map((x, l) => x + k * s[l] - P0[l]), a = dot(w, A.A), b = dot(w, A.D);
      return a >= 0 && a <= A.W && b >= 0 && b <= A.L;
    })) c++;
  }
  return c / ns / nt;
}

test('2B gölgeli oran: kot ve eğim farkı', () => {
  for (const [h, b2, e] of [[0, 25, 0.39602], [0.5, 25, 0.20818], [-0.5, 25, 0.58386], [0.3, 20, 0.31751]]) yakin(shadedFractionDz(4, 25, 4, b2, 6, h, 15), e, 5e-6, `h ${h}`);
  yakin(shadedFractionDz(4, 25, 4, 25, 6, 1, 10), 0.1166, 5e-5); yakin(shadedFractionDz(4, 25, 4, 25, 12, -1, 10), 0.5210, 5e-5);
  // pvlib shaded_fraction1d belge örnekleri 1, 3, 4 (Anderson ve Jensen 2024)
  yakin(shadedFractionDz(2, 30, 2, 30, 3, 0, Math.atan(Math.tan(10 * D) / Math.cos(45 * D)) / D), 0.477556947, 1e-9);
  yakin(shadedFractionDz(1.4, 30, 1.4, 30, 3, -3 * Math.tan(7 * D), 10), 0.824217686, 1e-9);
  yakin(shadedFractionDz(1.4, 30, 1.4, 30, 3, 3 * Math.tan(7 * D), 10), 0.018002567, 1e-9);
  for (let ap = 1; ap < 90; ap += 4) yakin(shadedFractionDz(4, 25, 4, 25, 6, 0, ap), shadedFraction(4, 25, 6, ap, 180, 180), 1e-12, `αp ${ap}`);
  assert.equal(shadedFractionDz(4, 25, 4, 25, 0.1, -9, 5), 1); assert.equal(shadedFractionDz(4, 25, 4, 0, 6, 0, 0), 0);
});

test('sonlu masada gölge çokgeni ve ışın izleme', () => {
  const A = tablePlane({ u0: 0, v0: 0, z0: 0, W: 10, L: 4, beta: 25 }), B = tablePlane({ u0: 0, v0: 6, z0: 0, W: 10, L: 4, beta: 25 }), s = sunLocal(20, 225, 180), P = shadowPolygon(B, A, s);
  yakin(unionArea([P]) / 40, 0.0940827, 5e-8); yakin(Math.min(...P.map((p) => p[0])), 2.85192, 1e-5); yakin(Math.max(...P.map((p) => p[1])), 0.52648, 1e-5);
  assert.equal(shadowPolygon(A, B, s), null); assert.equal(shadowPolygon(B, A, sunLocal(20, 0, 180)), null); // arkadaki masa; güneş arkada
  // rastgele çiftler: eğik eksen, kot farkı, her yönden güneş
  let x = 7, dolu = 0;
  const R = (a, b) => a + (b - a) * ((x = (x * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 90; i++) {
    const beta = R(5, 45), mk = (u, v, z) => tablePlane({ u0: u, v0: v, z0: z, W: R(5, 12), L: R(2, 5), beta, tau: R(-10, 10) }), b = mk(0, 0, 0), a = mk(R(-8, 8), R(-9, -3), R(-1.5, 1.5)), q = sunLocal(R(3, 60), 180 + R(-85, 85), 180);
    const p = shadowPolygon(b, a, q), f = p ? unionArea([p]) / (b.W * b.L) : 0;
    if (q[0] * b.N[0] + q[1] * b.N[1] + q[2] * b.N[2] <= 0.02) continue;
    if (f > 0.02) dolu++;
    yakin(f, isin(b, [a], q, 120, 120), 0.004, `çift ${i}`);
  }
  assert.ok(dolu >= 10, String(dolu));
});

test('birleşim alanı: örtüşen, ayrık, içteki ve kesişen çokgenler', () => {
  const k = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  assert.equal(unionArea([]), 0);
  yakin(unionArea([k(0, 0, 4, 2), k(2, 1, 4, 2)]), 14, 1e-12); yakin(unionArea([k(0, 0, 1, 1), k(5, 5, 2, 1)]), 3, 1e-12);
  yakin(unionArea([k(0, 0, 4, 4), k(1, 1, 1, 1), k(0, 0, 4, 4)]), 16, 1e-12); yakin(unionArea([k(0, 0, 2, 2), k(2, 0, 2, 2)]), 8, 1e-12);
  yakin(unionArea([[[0, 0], [2, 0], [0, 2]], [[0, 0], [2, 0], [2, 2]]]), 3, 1e-12); // çapraz kesişen iki üçgen
});

test('bütün öndeki sıralar birlikte: ikinci sıra gölgeyi belirleyebilir, alanlar toplanmaz', () => {
  // A2 (d 12, h −1), A1 (d 6, h +1): B'nin alt kenarı kot 0
  const L = yerlesim([{ u: -200, v: 0, z: 1, W: 410 }, { u: -200, v: 6, z: -1, W: 410 }, { u: 0, v: 12, z: 0 }]), S = buildShade(L, null, { azimuth: 180, beta: 25 });
  const s = sunLocal(10, 180, 180), P = [L.tables[0], L.tables[1]].map((a) => shadowPolygon(L.tables[2].plane, a.plane, s));
  yakin(unionArea([P[0]]) / 40, 0.5210, 5e-5); yakin(unionArea([P[1]]) / 40, 0.1166, 5e-5); yakin(unionArea(P) / 40, 0.5210, 5e-5);
  assert.equal(S.noTin, true);
  // yalnız B'de modül varken grup değeri B'nindir
  L.tables[0].modules = []; L.tables[1].modules = [];
  yakin(buildShade(L, null, { azimuth: 180, beta: 25 }).direct(10, 180).fs[0], 0.5210, 5e-5);
});

test('çok masalı alan: gölge yüzeyi ışın izlemeyle aynı (dalgalı zemin, eğik eksen, alçak ve yandan güneş)', () => {
  const g = (u, v) => 0.06 * v + 0.03 * u + 3 * Math.sin(u / 30) * Math.cos(v / 25), L = yerlesim(alan(4, 4, { z: g, tau: (u, v) => Math.atan((g(u + 10, v) - g(u, v)) / 10) / D })), S = buildShade(L, null, { azimuth: 180, beta: 25 });
  for (const [el, az] of [[1.3, 118], [4, 127], [8, 245], [15, 180], [22, 214]]) {
    const s = sunLocal(el, az, 180), r = S.direct(el, az);
    let beklenen = 0;
    for (const B of L.tables) if (s[0] * B.plane.N[0] + s[1] * B.plane.N[1] + s[2] * B.plane.N[2] > 1e-9) beklenen += isin(B.plane, L.tables.filter((a) => a !== B).map((a) => a.plane), s, 60, 60) / 16;
    yakin(S.groups.reduce((q, x, k) => q + x.w * r.fs[k], 0), beklenen, 0.004, `${el}° ${az}°`);
    r.fs.forEach((f, k) => assert.ok(r.blk[k] >= f - 1e-6 && r.blk[k] <= 1 + 1e-12, 'kapanan hücre gölgeden az olamaz'));
  }
});

test('düz ve uzun sırada bugünkü iki boyutlu gölgeyle aynı', () => {
  const L = yerlesim([0, 1, 2, 3].map((r) => ({ u: r === 3 ? 0 : -4000, v: 6 * r, W: r === 3 ? 10 : 8010 })));
  for (const x of L.tables.slice(0, 3)) x.modules = [];
  const S = buildShade(L, duzTin(() => -1), { azimuth: 180, beta: 25 });
  for (const [el, az] of [[3, 180], [6, 150], [10, 200], [15, 180], [20, 230], [40, 180]]) { const r = S.direct(el, az); yakin(r.fs[0], shadedFraction(4, 25, 6, el, az, 180), 1e-9, `${el} ${az}`); assert.equal(r.hill[0], 0); }
  yakin(S.diff[0], rowDiffuseLoss(4, 25, 6, 20), 1e-9);
});

test('gök yaygını: öndeki sıranın kotu; önünde masa yoksa 0', () => {
  for (const [h, e] of [[0, 0.07085], [0.6, 0.03126], [-0.6, 0.11733]]) {
    const L = yerlesim([{ u: -50, v: 0, W: 110 }, { u: 0, v: 6, z: h }]);
    L.tables[0].modules = [];
    yakin(buildShade(L, null, { azimuth: 180, beta: 25 }).diff[0], e, 0.001, `h ${h}`);
  }
  assert.equal(buildShade(yerlesim([{ v: 0 }]), null, { azimuth: 180, beta: 25 }).diff[0], 0);
  const cukur = yerlesim([{ u: -50, v: 0, z: -40, W: 110 }, { u: 0, v: 6 }]); // çok alçaktaki sıra kazanç ya da kayıp yazmaz
  cukur.tables[0].modules = [];
  assert.equal(buildShade(cukur, null, { azimuth: 180, beta: 25 }).diff[0], 0);
});

test('baypas hücreleri: masa başına sayılır, ortalama orandan değil', () => {
  // önünde sıra olmayan masa f = 0; öndeki geniş sıra ile f = 0,40 → nb 2'de kapanan pay 0 ve 0,5, ortalama 0,25
  const L = yerlesim([{ u: -200, v: 0, W: 400 }, { u: 0, v: 6 }, { u: 5000, v: 6 }]);
  L.tables[0].modules = [];
  const r = buildShade(L, null, { nb: 2, azimuth: 180, beta: 25 }).direct(15, 180);
  yakin(r.fs[0], 0.39602 / 2, 5e-6); yakin(r.blk[0], 0.25, 1e-12);
  yakin(buildShade(L, null, { nb: 1, azimuth: 180, beta: 25 }).direct(15, 180).blk[0], 0.5, 1e-12);
  // sonlu ön masa, güneş yandan: gölge u = 2,852'den başlar → 5 sütunun ilki açık
  const M = yerlesim([{ v: 0 }, { v: 6 }]);
  M.tables[0].modules = [];
  yakin(buildShade(M, null, { nb: 2, azimuth: 180, beta: 25 }).direct(20, 225).blk[0], 4 / 10, 1e-12);
});

test('yakın arazi: tepe güneşi kapatınca direkt yoktur, masa gölgesi ayrıca sayılmaz', () => {
  // 100 m güneyde, doğu-batı uzanan 12 m sırt: ufuk 6,843°
  const T = makeTin([-3000, 3000, 3000, -3000, 3000, -3000], [-100, -100, 100, 100, -160, -160], [12, 12, 12, 12, 0, 0].map((z, i) => (i === 2 || i === 3 ? 0 : z)), [0, 1, 4, 0, 4, 5]);
  const L = yerlesim([{ u: -5, v: -7 }, { u: -5, v: 0 }]), S = buildShade(L, T, { azimuth: 180, beta: 25 });
  L.tables[0].modules = [];
  const S2 = buildShade(L, T, { azimuth: 180, beta: 25 });
  assert.equal(S2.direct(6.843 - 0.05, 180).hill[0], 1); assert.equal(S2.direct(6.843 + 0.05, 180).hill[0], 0);
  assert.equal(S2.direct(6.7, 180).fs[0], 0); assert.equal(S2.direct(6.7, 180).blk[0], 0); assert.ok(S2.direct(6.9, 180).fs[0] > 0.3);
  assert.equal(S2.direct(3, 0).hill[0], 0); // kuzeyde arazi verisi yok: engel uydurulmaz
  for (const S3 of [S, S2]) for (const [el, az] of [[6.5, 178], [7, 182]]) { const r = S3.at(el, az); assert.ok(r.hill[0] + r.fs[0] <= 1 + 1e-12 && r.hill[0] >= 0); }
  const gece = S.at(-2, 180);
  assert.equal(gece.hill[0], 1); assert.equal(gece.fs[0], 0);
});

test('ayna: eksen eğimi ve güneş azimutu yansıyınca aynı gölge', () => {
  const a = alan(3, 3, { z: (u, v) => 0.04 * u + 0.03 * v, tau: () => 2.29 }), b = a.map((o) => ({ ...o, u: -o.u - o.W * Math.cos(2.29 * D), z: o.z + o.W * Math.sin(2.29 * D), tau: -2.29 }));
  const S = buildShade(yerlesim(a), null, { nb: 2, azimuth: 180, beta: 25 }), T = buildShade(yerlesim(b), null, { nb: 2, azimuth: 180, beta: 25 });
  for (const [el, d] of [[3, 40], [8, -55], [14, 10], [25, 30]]) { const p = S.direct(el, 180 + d), q = T.direct(el, 180 - d); yakin(p.fs[0], q.fs[0], 1e-9); yakin(p.blk[0], q.blk[0], 1e-9); }
  yakin(S.diff[0], T.diff[0], 1e-9);
});

test('kaydırma, dönük kuzey ve güney yarıküre: aynı gölge', () => {
  const g = (u, v) => 0.05 * u + 0.08 * v + 14 * Math.exp(-(((u - 20) / 15) ** 2) - ((v + 40) / 12) ** 2), N = 24, uv = [], tri = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) { uv.push([-60 + i * 7, -90 + j * 7]); if (i < N && j < N) { const k = i * (N + 1) + j; tri.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2); } }
  const kur = (azimuth, kuzey, [dx, dy, dz]) => {
    const F = arrayFrame(azimuth, kuzey), O = F.toLocal([dx, dy]), w = uv.map(([u, v]) => F.toWorld(u, v));
    const L = yerlesim(alan(4, 4, { z: (u, v) => g(u, v) + 0.6, tau: (u, v) => Math.atan((g(u + 10, v) - g(u, v)) / 10) / D }).map((o) => ({ ...o, u: o.u + O[0], v: o.v + O[1], z: o.z + dz })));
    return buildShade({ ...L, frame: F }, makeTin(w.map((p) => p[0]), w.map((p) => p[1]), uv.map(([u, v]) => g(u, v) + dz), tri, { org: [dx, dy] }), { azimuth, beta: 25 });
  };
  const A = kur(180, 90, [0, 0, 0]);
  let tepe = 0;
  for (const [az, kuzey, d] of [[180, 90, [500000, 4400000, 1000]], [180, 127, [500000, 4400000, 1000]], [0, 90, [0, 0, 0]], [165, 53, [482000, 4420000, 900]]]) {
    const B = kur(az, kuzey, d);
    assert.equal(B.groups.length, A.groups.length);
    for (const [el, q] of [[2, -50], [6, 0], [9, 15], [13, -20], [25, 40]]) { const a = A.direct(el, 180 + q), b = B.direct(el, az + q); tepe += a.hill[0]; for (const k of ['hill', 'fs', 'blk']) a[k].forEach((x, i) => yakin(b[k][i], x, 1e-6, `${az} ${kuzey} ${el} ${q} ${k}`)); }
    A.diff.forEach((x, i) => yakin(B.diff[i], x, 1e-6));
  }
  assert.ok(tepe > 0);
});

test('yerleşimin gerçek çerçevesi (yalnız açı) ile arazi yerel koordinata çevrilir', () => {
  // layoutArray / layoutTerrain frame alanında işlev yoktur: {thetaU, face, azimuth, northDeg}
  const O = [482000, 4420000], cerceve = layoutArray({ boundary: [[0, 0], [60, 0], [60, 60], [0, 60]].map((p) => [p[0] + O[0], p[1] + O[1]]), module: { length: 2.278, width: 1.134 }, tilt: 25, azimuth: 165, northDeg: 127, setback: 0, pitchMode: 'gcr', gcr: 0.5 }).frame;
  assert.equal(cerceve.azimuth, 165); assert.equal('toLocal' in cerceve, false);
  const F = arrayFrame(165, 127), [u, v] = F.toLocal(O), w = [[-3000, -100, 12], [3000, -100, 12], [3000, -90, -1], [-3000, -90, -1], [3000, 100, -1], [-3000, 100, -1]].map(([a, b, z]) => [...F.toWorld(u + a, v + b), z]);
  const tin = makeTin(w.map((p) => p[0] - O[0]), w.map((p) => p[1] - O[1]), w.map((p) => p[2]), [0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5], { org: O });
  const L = { ...yerlesim([{ u: u - 5, v }]), frame: cerceve }, S = buildShade(L, tin, { azimuth: 165, beta: 25 });
  // güneyde 100 m ötede 12 m sırt: ufuk 6,843°
  assert.equal(S.noTin, false); assert.equal(S.direct(6.79, 165).hill[0], 1); assert.equal(S.direct(6.89, 165).hill[0], 0);
  // başka yön ya da eğimle çağrı gölgeyi sessizce yanlış hesaplamaz
  assert.throws(() => buildShade(L, tin, { azimuth: 180, beta: 25 }), /farklı/); assert.throws(() => buildShade(L, tin, { azimuth: 165, beta: 20 }), /farklı/);
  assert.equal(buildShade(L, tin, { azimuth: 165 - 360, beta: 25 }).groups.length, 1);
});

test('arazi masaların altında değilse yakın arazi bilinmez', () => {
  const uzak = makeTin([5000, 5100, 5100], [0, 0, 100], [0, 0, 0], [0, 1, 2]), L = yerlesim([{ v: 0 }, { v: 7 }]);
  assert.equal(buildShade(L, uzak, { azimuth: 180, beta: 25 }).noTin, true); assert.equal(buildShade(L, duzTin(() => -1), { azimuth: 180, beta: 25 }).noTin, false);
  assert.equal(buildShade(yerlesim([{ v: 0 }, { v: 700 }]), duzTin(() => -1), { azimuth: 180, beta: 25 }).noTin, true); // bir masanın bile
});

test('yönelim grupları: 0,5° genişlik, modül payı, gerçek ortalama eğim', () => {
  const L = yerlesim([{ v: 0, tau: 5, cols: 2 }, { v: 9, tau: 5.1, cols: 6 }, { v: 18, tau: -0.1 }, { v: 27, tau: 0.1 }, { v: 36, tau: -5, cols: 2 }]), G = tauGroups(L.tables, 180, 25);
  assert.deepEqual(G.map((g) => g.tables), [[4], [2, 3], [0, 1]]);
  yakin(G[2].tau, 5.075, 1e-12); yakin(G[1].tau, 0, 1e-12); yakin(G.reduce((s, g) => s + g.w, 0), 1, 1e-12); yakin(G[2].w, 8 / 20, 1e-12);
  yakin(G[0].tilt, 25.463546, 1e-6); yakin(G[0].az, 169.413221, 1e-6);
  const duz = tauGroups(yerlesim([{ v: 0 }]).tables, 165, 25); // düz masada gerçek değerler aynen kalır
  assert.equal(duz.length, 1); assert.equal(duz[0].az, 165); yakin(duz[0].tilt, 25, 1e-12);
});

test('eksik girdi: masa ya da düzlem yoksa sessiz sıfır yerine hata', () => {
  assert.throws(() => buildShade({ tables: [] }, null, { azimuth: 180, beta: 25 }), /masa yok/);
  assert.throws(() => buildShade({ tables: [{ id: 0, modules: [0] }] }, null, { azimuth: 180, beta: 25 }), /düzlemi bilinmiyor/);
  assert.throws(() => buildShade(yerlesim([{ v: 0 }]), null, { beta: 25 }), /düzlemi bilinmiyor/);
});

test('hazırlık: yalnız güneşin geçtiği düğümler, ilerleme sayılı, sonuç tek tek hesapla aynı', () => {
  const L = yerlesim(alan(5, 5)), S = buildShade(L, duzTin(() => -1), { azimuth: 180, beta: 25 }), T = buildShade(L, duzTin(() => -1), { azimuth: 180, beta: 25 });
  const gun = [], sun = { zenith: [], azimuth: [], elevation: [] };
  for (let h = 0; h < 24; h += 0.5) { const s = sunFromSolarTime(39, -23, h); gun.push(s); sun.zenith.push(90 - s.elevation); sun.azimuth.push(s.azimuth); sun.elevation.push(s.elevation); }
  let son = null, adim = 0;
  for (const p of S.prepare(sun)) { son = p; adim++; assert.equal(p.done, adim); }
  assert.equal(son.done, son.total); assert.equal(S.nodes, son.total); assert.ok(son.total > 20 && son.total < 200, String(son.total));
  for (const s of gun) if (s.elevation > 0) { const a = S.at(s.elevation, s.azimuth), b = T.at(s.elevation, s.azimuth); for (const k of ['hill', 'fs', 'blk']) assert.deepEqual(a[k], b[k]); }
  assert.equal(S.nodes, son.total, 'hazırlıktan sonra yeni düğüm hesaplanmaz');
  assert.deepEqual([...S.prepare(sun)], []);
});

// kabul: yıllık fs ≤ 0,03 puan, yıllık blk ≤ 0,15 puan, tek an fs ≤ 0,06 (0,5° altındaki güneş enerji taşımaz)
for (const [ad, g] of [['düz', () => 0], ['dalgalı', (u, v) => 0.06 * v + 0.03 * u + 3 * Math.sin(u / 30) * Math.cos(v / 25)]]) for (const nb of [1, 2]) {
  test(`ızgara ara değeri, ${ad} arazi, ${nb} blok: yıllık ve tek an farkı`, (c) => {
    const L = yerlesim(alan(12, 12, { z: (u, v) => g(u, v) + 0.6, tau: (u, v) => Math.atan((g(u + 10, v) - g(u, v)) / 10) / D })), S = buildShade(L, null, { nb, azimuth: 180, beta: 25 });
    const top = (a) => S.groups.reduce((s, x, k) => s + x.w * a[k], 0), e = { fs: 0, blk: 0 }, q = { fs: 0, blk: 0 }, mx = { fs: 0, blk: 0 };
    let w = 0;
    for (let m = 0; m < 12; m++) {
      const d = 23.45 * Math.sin((2 * Math.PI * (299 + 30.4 * m)) / 365);
      for (let h = 4.13; h < 20; h += 0.5) {
        const s = sunFromSolarTime(39, d, h);
        if (s.elevation < 0.5) continue;
        const cs = Math.sin(s.elevation * D) * Math.cos(25 * D) - Math.sin(25 * D) * Math.cos(s.elevation * D) * Math.cos(s.azimuth * D);
        if (cs <= 0) continue;
        const W = cs * 800 * (1 - Math.exp(-s.elevation / 8)), a = S.direct(s.elevation, s.azimuth), b = S.at(s.elevation, s.azimuth);
        w += W;
        for (const k of ['fs', 'blk']) { const x = top(a[k]), y = top(b[k]); e[k] += W * x; q[k] += W * y; mx[k] = Math.max(mx[k], Math.abs(x - y)); }
      }
    }
    const f = { fs: (100 * (q.fs - e.fs)) / w, blk: (100 * (q.blk - e.blk)) / w };
    c.diagnostic(`yıllık fs %${((100 * e.fs) / w).toFixed(3)} fark ${f.fs.toFixed(3)}, blk %${((100 * e.blk) / w).toFixed(3)} fark ${f.blk.toFixed(3)}; tek an fs ${mx.fs.toFixed(3)}, blk ${mx.blk.toFixed(3)}`);
    yakin(f.fs, 0, 0.03, 'yıllık fs'); yakin(f.blk, 0, 0.15, 'yıllık blk'); yakin(mx.fs, 0, 0.06, 'tek an fs');
  });
}
