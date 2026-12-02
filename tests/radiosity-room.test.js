// Radyozite oda çözümü (src/light/radiosity.js solveRoom): armatürlü kapalı kutu (integral küre), lümen yöntemi ve UF
// yaklaşığıyla karşılaştırma (src/lighting.js, src/light/room.js), final gather (kosinüs ağırlıklı / kesin / Ez), hesap yüzeyleri
// (Etoplam = Edir + Eind), kontrol grupları ve sahne süperpozisyonu, döndürülmüş / içbükey / engelli odalar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  solveRoom, gatherAt, gatherPoints, evalSurfaceRadiosity, utilisationFromRadiosity, surfaceSummary, kindSummary, patchValues, energyBalance,
  cavityIndirect, autoPatchSize, pointInSolution, solvePatches, serializeScene, normalizeGroups, occluderTriangles,
  roomFingerprint, sceneSignature, sceneScale, serializeSolution, restoreSolution,
} from '../src/light/radiosity.js';
import { buildRoom, utilisationFactor, calcSurfaces, toPatches } from '../src/light/room.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import { evalSurface, horizontalSurface } from '../src/light/calcsurf.js';
import { lumenCalc } from '../src/lighting.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a} (tol ${tol})`);
const rel = (a, b, r, msg = '') => near(a, b, Math.abs(b) * r, msg);
const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
/** Lambert dağılımlı aşağı ışıklık: I(γ) = I0·cos γ (γ ≤ 90°), Φ = π·I0 */
function cosPh(I0) {
  const g = [], v = [];
  for (let a = 0; a <= 180; a += 5) { g.push(a); v.push(a <= 90 ? I0 * Math.cos((a * Math.PI) / 180) : 0); }
  return { format: 'elle', sym: 'rot', planes: [{ a: 0, v }], pa: [0], gAngles: g, absolute: true, info: {}, warnings: [] };
}
const TYPES = [{ id: 'iso', ph: isoAbs(1000) }, { id: 'cos', ph: cosPh(1000) }];
const scene = (pts, typeId = 'iso') => prepareScene(pts.map(([x, y, z]) => ({ x, y, z, typeId })), TYPES);
const box = (X, Y, H, def = {}) => buildRoom({ ring: [0, 0, X, 0, X, Y, 0, Y], def: { H, wp: 0, ...def } }).room;

test('armatürlü kapalı kutu (integral küre benzeri): Σ A·E_dir ≈ 4π·I, ortalama E_ind = Φ·ρ/(A·(1 − ρ)), enerji dengesi', () => {
  const room = box(4, 3, 3, { rc: 0.5, rw: 0.5, rf: 0.5 });
  const sol = solveRoom(room, scene([[2, 1.5, 1.5]]), { maxSize: 0.5, eps: 1e-5 });
  const bal = energyBalance(sol);
  rel(bal.direct, 4 * Math.PI * 1000, 0.015, 'doğrudan akı (yama merkezi örneklemesi)');
  near(bal.error, 0, 1e-6, 'emilen = doğrudan');
  let s = 0, A = 0;
  for (const x of surfaceSummary(sol)) { s += x.area * x.Eind; A += x.area; }
  near(A, 2 * 12 + 14 * 3, 1e-9, 'yüzey alanı');
  rel(s / A, cavityIndirect(bal.direct, A, 0.5), 1e-5, 'alan ortalaması');
  rel(s / A, cavityIndirect(4 * Math.PI * 1000, A, 0.5), 0.015, '4πI ile');
  assert.equal(sol.stats.generalPairs, 0);
  near(sol.stats.closure.min, 1, 1e-6); near(sol.stats.closure.max, 1, 1e-6);
});

test('final gather: düzgün alanda her yönde E = M (kosinüs ağırlıklı ve küre örneklemesi, Ez = πL)', () => {
  const room = box(3, 3, 3, { rc: 0.6, rw: 0.6, rf: 0.6 });
  // armatürsüz çözümün yamalarına düzgün E_dir verilir → her yamada M = ρ·E/(1 − ρ)
  const sol = solveRoom(room, [], { maxSize: 0.5 });
  const E0 = 200;
  const res = solvePatches(sol.patches, [new Float64Array(sol.N).fill(E0)], { eps: 1e-7 });
  Object.assign(sol, { Edir: res.Edir, Eind: res.Eind, M: res.M });
  const M = (0.6 * E0) / (1 - 0.6); // M = ρ·(E_dir + E_ind), E_ind = ρ·E/(1 − ρ)
  for (const p of [[1.5, 1.5, 1.5], [0.4, 2.6, 0.3], [2.9, 0.2, 2.8]]) {
    rel(gatherAt(sol, p, 'Eh', { rays: 64 })[0], M, 1e-3, 'Eh');
    rel(gatherAt(sol, p, 'Eh_down', { rays: 64 })[0], M, 1e-3, 'Eh↓');
    rel(gatherAt(sol, p, 'Ez', { rays: 1024 })[0], M, 0.03, 'Ez');
    rel(gatherAt(sol, p, 'Eh', { method: 'exact' })[0], M, 0.01, 'kesin');
  }
});

test('final gather: kosinüs ağırlıklı örnekleme kesin nokta–çokgen toplamıyla %2 içinde; tekrarlanabilir', () => {
  const room = box(5, 4, 3, { rc: 0.7, rw: 0.5, rf: 0.2 });
  const sol = solveRoom(room, scene([[1.5, 1.5, 2.9], [3.5, 2.5, 2.9]], 'cos'), { maxSize: 0.5 });
  for (const p of [[2.5, 2, 0.85], [0.6, 0.6, 0.85], [4.5, 3.5, 1.2]]) {
    const mc = gatherAt(sol, p, 'Eh', { rays: 1024 })[0], ex = gatherAt(sol, p, 'Eh', { method: 'exact' })[0];
    rel(mc, ex, 0.02, `nokta ${p}`);
    assert.equal(gatherAt(sol, p, 'Eh', { rays: 256 })[0], gatherAt(sol, p, 'Eh', { rays: 256 })[0], 'aynı tohum aynı sonuç');
  }
  assert.ok(pointInSolution(sol, [2, 2, 1]));
  assert.ok(!pointInSolution(sol, [6, 2, 1]));
  assert.ok(pointInSolution(sol, [0, 2, 1]), 'duvar üzerinde');
});

test('kutu oda: radyozite UF ↔ UF yaklaşığı (room.js) %3 içinde; lümen yöntemi Ē (lighting.js) radyozite Ē_wp ile tutarlı', () => {
  const cases = [[0, 0.7, 0.5, 0.2], [0.8, 0.7, 0.5, 0.2], [0.8, 0.8, 0.7, 0.3]];
  for (const [wp, rc, rw, rf] of cases) {
    const room = buildRoom({ ring: [0, 0, 6, 0, 6, 4, 0, 4], def: { H: 3, wp, rc, rw, rf } }).room;
    const sc = scene([[1.5, 1, 3], [4.5, 1, 3], [1.5, 3, 3], [4.5, 3, 3]], 'cos');
    const sol = solveRoom(room, sc, { maxSize: 0.5 });
    const lampFlux = 4 * Math.PI * 1000;
    const uf = utilisationFromRadiosity(room, sol, sc, { lampFlux, spacing: 0.5, rays: 64 });
    const ap = utilisationFactor(room, sc);
    rel(uf.UF, ap.UF, 0.03, `UF (wp ${wp}, ρ ${rc}/${rw}/${rf})`);
    // lümen yöntemi: radyozite UF'si ile N = 4 armatürde Ē = N·Φ·UF·MF/A = radyozite Ē_wp
    const lm = lumenCalc({ ring: room.ring, toM: 1, H: 3, wp, E: uf.Em, phi: Math.PI * 1000, UF: uf.UF, MF: 1 });
    assert.equal(lm.N, 4);
    rel(lm.Eavg, uf.Em, 1e-9, 'lümen Ē');
    assert.ok(uf.EmIndirect > 0 && uf.EmDirect > 0);
  }
});

test('hesap yüzeyi: E_toplam = E_dir + E_ind; doğrudan pay calcsurf.evalSurface ile aynı; duvar / tavan E_ind > 0', () => {
  const room = box(6, 4, 3, { wp: 0.8 });
  const sc = scene([[2, 2, 2.9], [4, 2, 2.9]], 'cos');
  const sol = solveRoom(room, sc, { maxSize: 0.5 });
  const surfs = calcSurfaces(room);
  for (const s of surfs) {
    const d = evalSurface(s, sc);
    const r = evalSurfaceRadiosity(s, sol, sc, { rays: 64 });
    assert.equal(r.engine, 'radiosity');
    assert.equal(r.values.length, d.values.length);
    for (let k = 0; k < d.values.length; k++) {
      near(r.direct[k], d.values[k], 1e-9, `${s.name} doğrudan`);
      near(r.values[k], r.direct[k] + r.indirect[k], 1e-9);
    }
    assert.ok(r.statsIndirect.Em > 0, `${s.name} dolaylı > 0`);
    assert.equal(r.outside, 0);
  }
  // tavan yalnız aşağı ışıklıkla doğrudan ~0: dolaylı ile Em > 0 (EN 12464-1 tavan Em denetimi radyozite gerektirir)
  const ceil = evalSurfaceRadiosity(surfs[1], sol, sc, { rays: 64 });
  near(ceil.statsDirect.Em, 0, 1e-6);
  assert.ok(ceil.stats.Em > 10);
  const ks = kindSummary(sol);
  assert.ok(ks.ceiling.E > 10 && ks.wall.E > ks.ceiling.E * 0.5 && ks.floor.Edir > 0);
});

test('kontrol grupları: grup başına çözüm doğrusal; sahne düzeyleri E = Σ k_g·E_g', () => {
  const room = box(5, 3, 3, { rc: 0.7, rw: 0.5, rf: 0.3 });
  const gA = scene([[1.25, 1.5, 2.9]], 'cos'), gB = scene([[3.75, 1.5, 2.9]], 'cos');
  const sol = solveRoom(room, [{ id: 'A', name: 'Pencere tarafı', scene: gA }, { id: 'B', scene: gB }], { maxSize: 0.5, eps: 1e-6 });
  const all = solveRoom(room, [...gA, ...gB], { maxSize: 0.5, eps: 1e-6 });
  assert.equal(sol.G, 2); assert.equal(all.G, 1);
  assert.deepEqual(sol.groups.map((g) => g.id), ['A', 'B']);
  const sum = patchValues(sol), one = patchValues(all);
  for (let i = 0; i < sol.N; i += 5) rel(sum.E[i], one.E[i], 5e-4, `yama ${i}`); // farklı ateşleme sırası: ε düzeyinde fark
  const half = patchValues(sol, { A: 0.5, B: 1 }), a = patchValues(sol, { A: 1, B: 0 }), b = patchValues(sol, { A: 0, B: 1 });
  for (let i = 0; i < sol.N; i += 7) near(half.E[i], 0.5 * a.E[i] + b.E[i], 1e-9);
  const p = [2.5, 1.5, 0.8];
  const gp = gatherPoints(sol, [p], 'Eh', { rays: 128 });
  near(gp[0] + gp[1], gatherAt(sol, p, 'Eh', { rays: 128 })[0] + gatherAt(sol, p, 'Eh', { rays: 128 })[1], 1e-9);
  const s = horizontalSurface({ loops: [room.ring], z: 0.8 });
  const r = evalSurfaceRadiosity(s, sol, [{ id: 'A', scene: gA }, { id: 'B', scene: gB }], { rays: 64, levels: { A: 0, B: 1 } });
  for (let k = 0; k < r.values.length; k++) near(r.values[k], r.perGroup[1].direct[k] + r.perGroup[1].indirect[k], 1e-9);
});

test('döndürülmüş oda (genel nokta–çokgen yöntemi): eksen hizalı odayla aynı sonuç (%3)', () => {
  const th = 0.5, c = Math.cos(th), s = Math.sin(th);
  const R = (x, y) => [x * c - y * s, x * s + y * c];
  const ring = [[0, 0], [5, 0], [5, 3], [0, 3]].flatMap(([x, y]) => R(x, y));
  const def = { H: 3, wp: 0.8, rc: 0.7, rw: 0.5, rf: 0.2 };
  const r0 = buildRoom({ ring: [0, 0, 5, 0, 5, 3, 0, 3], def }).room, r1 = buildRoom({ ring, def }).room;
  const L = [[1.5, 1.5], [3.5, 1.5]];
  const s0 = solveRoom(r0, scene(L.map(([x, y]) => [x, y, 2.9]), 'cos'), { maxSize: 0.5 });
  const s1 = solveRoom(r1, scene(L.map(([x, y]) => [...R(x, y), 2.9]), 'cos'), { maxSize: 0.5 });
  assert.ok(s1.stats.generalPairs > 0, 'genel yöntem kullanıldı');
  near(energyBalance(s1).error, 0, 1e-6);
  const k0 = kindSummary(s0), k1 = kindSummary(s1);
  for (const k of ['floor', 'ceiling', 'wall']) rel(k1[k].Eind, k0[k].Eind, 0.03, k);
  for (const [x, y] of [[2.5, 1.5], [1, 1]]) {
    const a = gatherAt(s0, [x, y, 0.8], 'Eh', { method: 'exact' })[0], b = gatherAt(s1, [...R(x, y), 0.8], 'Eh', { method: 'exact' })[0];
    rel(b, a, 0.03, `nokta ${x},${y}`);
  }
});

test('içbükey (L) oda ve engel: görünürlük, enerji korunumu, engelin gölgesi', () => {
  const L = buildRoom({ ring: [0, 0, 6, 0, 6, 3, 3, 3, 3, 6, 0, 6], def: { H: 3, wp: 0.8, rc: 0.7, rw: 0.5, rf: 0.3 } }).room;
  assert.ok(occluderTriangles(L).m > 0, 'içbükey odada duvarlar engel');
  const sL = solveRoom(L, scene([[1.5, 1.5, 2.9]], 'cos'), { maxSize: 0.5 });
  near(energyBalance(sL).error, 0, 1e-6);
  // kolun ucundaki (5,5 değil; 1,5 / 5) nokta doğrudan ışığı görür, köşeden dönen (5, 1,5) nokta da (iç köşe 3,3)
  assert.ok(gatherAt(sL, [1.5, 5, 0.8], 'Eh', { rays: 256 })[0] > 0);
  // engel (masa): altındaki döşeme yaması doğrudan ışık almaz ama dolaylı alır
  const room = buildRoom({ ring: [0, 0, 4, 0, 4, 4, 0, 4], def: { H: 3, wp: 0.8 }, obstacles: [{ ring: [1, 1, 3, 1, 3, 3, 1, 3], def: { h: 0.05, z: 0.7 } }] }).room;
  const sol = solveRoom(room, scene([[2, 2, 2.9]], 'cos'), { maxSize: 0.5 });
  near(energyBalance(sol).error, 0, 1e-6);
  const P = sol.patches;
  let under = -1;
  for (let i = 0; i < P.n; i++) if (P.surf[i] === 'floor' && Math.abs(P.center[3 * i] - 2.25) < 0.01 && Math.abs(P.center[3 * i + 1] - 2.25) < 0.01) under = i;
  assert.ok(under >= 0);
  near(sol.Edir[under], 0, 1e-9, 'masa altı doğrudan');
  assert.ok(sol.Eind[under] > 0, 'masa altı dolaylı');
  const pts = [[2, 2, 0.3]];
  assert.ok(gatherPoints(sol, pts, 'Eh', { rays: 256 })[0] > 0);
});

test('otomatik yama boyutu, grup normalleştirme, sahne serileştirme', () => {
  const r = box(6, 4, 3);
  assert.equal(autoPatchSize(r), 0.25);
  assert.equal(autoPatchSize(r, { maxSize: 0.4 }), 0.4);
  const big = box(40, 30, 6);
  const s = autoPatchSize(big, { maxPatches: 2500 });
  assert.ok(s > 0.25);
  const n = toPatches(big, s).patches.length;
  assert.ok(n <= 2500 * 1.2, `yama sayısı ${n}`);
  const sc = scene([[1, 1, 2]]);
  assert.equal(normalizeGroups(sc)[0].id, 'all');
  const ser = serializeScene(sc);
  assert.ok(!('inst' in ser[0]) && !('type' in ser[0]));
  near(illuminanceAt(ser, [1, 1, 0], 'Eh'), illuminanceAt(sc, [1, 1, 0], 'Eh'), 1e-12);
  assert.doesNotThrow(() => structuredClone(ser));
});

test('parmak izi, imza ve saklama: MF ölçeği, bayatlama, Float32 geri yükleme', () => {
  const room = box(4, 3, 3, { wp: 0.8 });
  const sc = scene([[1, 1, 2.9], [3, 2, 2.9], [9, 9, 2.9]], 'cos');
  const s0 = sceneSignature(sc, room.ring);
  assert.equal(s0.n, 2, 'oda dışı armatür imzaya girmez');
  const half = sc.map((L) => ({ ...L, k: L.k * 0.5 }));
  near(sceneScale(s0, sceneSignature(half, room.ring)), 0.5, 1e-12);
  const moved = sc.map((L, i) => (i ? L : { ...L, x: L.x + 0.1 }));
  assert.equal(sceneScale(s0, sceneSignature(moved, room.ring)), null);
  const one = sc.map((L, i) => ({ ...L, k: i ? L.k : L.k * 2 }));
  assert.equal(sceneScale(s0, sceneSignature(one, room.ring)), null, 'tek armatürün akısı değişti');
  const r2 = box(4, 3, 3, { wp: 0.8, rw: 0.4 });
  assert.notEqual(roomFingerprint(room), roomFingerprint(r2));
  assert.equal(roomFingerprint(room), roomFingerprint(box(4, 3, 3, { wp: 0.8 })));
  const sol = solveRoom(room, sc, { maxSize: 0.5 });
  const data = JSON.parse(JSON.stringify(serializeSolution(sol, { roomFp: roomFingerprint(room) })));
  const back = restoreSolution(data, room);
  assert.equal(back.N, sol.N);
  for (let i = 0; i < sol.N; i += 9) near(back.M[i], sol.M[i], 1e-4 * Math.max(1, sol.M[i]));
  near(gatherAt(back, [2, 1.5, 0.8], 'Eh', { rays: 64 })[0], gatherAt(sol, [2, 1.5, 0.8], 'Eh', { rays: 64 })[0], 1e-3);
  assert.equal(restoreSolution(data, r2), null, 'oda değişti');
  assert.equal(restoreSolution({ ...data, Edir: 'bozuk' }, room), null);
});
