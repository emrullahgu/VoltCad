// Oda modeli (src/light/room.js): kurulum, doğrulama, açıklık bağlama, duvar parçaları, yamalar (alan korunumu),
// 3B ağ, hesap yüzeyleri, oda indeksi, UF yaklaşığı (enerji korunumu), görünürlük, tanım kodlama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildRoom, cleanRing, signedArea, perimeter, attachToWall, wallPieces, walls, roomIndex, roomStats, toPatches, toMeshData, toThree,
  calcSurfaces, lumenFromRoom, equivalentRect, utilisationFactor, windowsOf, occluder, isConvex, triangulate, clipRingRect,
  sanitizeRoomDef, encodeRoomDef, decodeRoomDef, encodeOpeningDef, decodeOpeningDef, encodeObstacleDef, decodeObstacleDef, dxfLength,
  classifyOpeningBlock, orientedFootprint, DEFAULT_RHO, OPENING_DEFAULTS,
} from '../src/light/room.js';
import { evalSurface, loopsArea } from '../src/light/calcsurf.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import { boxFormFactors } from '../src/light/glare.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const RECT = [0, 0, 6, 0, 6, 4, 0, 4];
const sample = () => buildRoom({
  ring: RECT, def: { n: 'Ofis', H: 3, wp: 0.8 },
  openings: [{ p0: [1, 0], p1: [3, 0], def: { k: 'w' } }, { p0: [6, 1], p1: [6, 2], def: { k: 'd', t: 2.2 } }],
  obstacles: [{ ring: [1, 1, 2, 1, 2, 2, 1, 2], def: { h: 2, n: 'Dolap' } }, { ring: [3, 2, 5, 2, 5, 3, 3, 3], def: { h: 0.75, rho: 0.3 } }],
});

test('halka temizleme: CW → CCW, çakışık / kapanış köşeleri atılır, geçersiz halka hata', () => {
  const r = cleanRing([0, 0, 0, 4, 0, 4, 6, 4, 6, 0, 0, 0]);
  assert.equal(r.length, 8);
  assert.ok(signedArea(r) > 0);
  assert.deepEqual(cleanRing([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]), [0, 0, 1, 0, 1, 1]);
  assert.throws(() => cleanRing([0, 0, 1, 1]), /3 farklı köşe/);
  assert.throws(() => cleanRing([0, 0, 1, 0, 2, 0]), /alan/);
  assert.throws(() => cleanRing([0, 0, NaN, 0, 1, 1]), /geçersiz/);
});

test('oda kurulumu: varsayılanlar, açıklıklar duvara bağlanır, engeller içeri alınır', () => {
  const { room, warnings } = sample();
  assert.deepEqual(warnings, []);
  assert.equal(room.name, 'Ofis');
  assert.deepEqual(room.rho, { ...DEFAULT_RHO });
  assert.equal(room.wallRho.length, 4);
  assert.equal(room.openings.length, 2);
  const [w, d] = room.openings;
  assert.equal(w.wall, 0); near(w.offset, 1); near(w.w, 2); near(w.sill, OPENING_DEFAULTS.window.sill); near(w.head, OPENING_DEFAULTS.window.head); near(w.tau, OPENING_DEFAULTS.window.tau);
  assert.equal(d.kind, 'door'); assert.equal(d.wall, 1); near(d.offset, 1); near(d.w, 1); near(d.head, 2.2); near(d.tau, 0);
  assert.equal(room.obstacles.length, 2);
  // CW girilen oda da aynı duvar numaralarını CCW sırasında verir
  const cw = buildRoom({ ring: [0, 0, 0, 4, 6, 4, 6, 0], openings: [{ p0: [1, 0], p1: [3, 0] }] }).room;
  assert.equal(cw.openings[0].wall, 0);
});

test('oda kurulumu: uyarılar (bağlanamayan / çakışan açıklık, oda dışı / tavanı aşan engel, wp ≥ H, olmayan duvar ρ)', () => {
  const { room, warnings } = buildRoom({
    ring: RECT, def: { H: 2.5, wp: 0.8, wr: { 1: 0.3, 9: 0.2 } },
    openings: [{ p0: [1, 2], p1: [2, 2] }, { p0: [1, 0], p1: [3, 0] }, { p0: [2, 0.05], p1: [4, 0.05], def: { k: 'w' } }, { p0: [1, 0], p1: [2, 0], def: { k: 'w', t: 5 } }],
    obstacles: [{ ring: [10, 10, 11, 10, 11, 11], def: { h: 1 } }, { ring: [1, 1, 2, 1, 2, 2], def: { z: 1, h: 3 } }, { ring: [1, 1, 2, 1, 2, 2], def: { z: 3, h: 1 } }],
  });
  assert.ok(warnings.some((w) => /bağlanamadı/.test(w)));
  assert.ok(warnings.some((w) => /çakışıyor/.test(w)));
  assert.ok(warnings.some((w) => /oda dışında/.test(w)));
  assert.ok(warnings.some((w) => /tavana kırpıldı/.test(w)));
  assert.ok(warnings.some((w) => /tavanın üstünde/.test(w)));
  assert.ok(warnings.some((w) => /Duvar 10 yok/.test(w)));
  assert.equal(room.openings.length, 1);
  near(room.wallRho[1], 0.3); near(room.wallRho[0], DEFAULT_RHO.wall);
  near(room.obstacles[0].h, 1.5);
  const r2 = buildRoom({ ring: RECT, def: { H: 3, wp: 3.5 } });
  assert.equal(r2.room.wp, 0.85); // sanitize: wp ≥ H atılır → varsayılan
  const r3 = buildRoom({ ring: RECT, def: { H: 0.5 } });
  assert.ok(r3.warnings.some((w) => /Çalışma düzlemi/.test(w)));
  assert.equal(r3.room.wp, 0);
});

test('açıklık bağlama: en yakın duvar, izdüşüm duvar boyuna kırpılır, tolerans dışı null', () => {
  const r = cleanRing(RECT);
  const a = attachToWall(r, [[-0.5, 0.1], [2, 0.1]], { tol: 0.2 });
  assert.equal(a.wall, 0); near(a.offset, 0); near(a.w, 2); near(a.dist, 0.1);
  assert.equal(attachToWall(r, [[2, 1], [3, 1]], { tol: 0.2 }), null);
  const b = attachToWall(r, [[5.9, 3.5], [5.9, 3.9]], { tol: 0.2 }); // köşede: en yakın duvar (x = 6)
  assert.equal(b.wall, 1);
});

test('duvar parçaları: açıklıklar çıkarılır, toplam alan = brüt − açıklık, bitişik sütunlar birleşir', () => {
  const rects = wallPieces(6, 3, [{ offset: 1, w: 2, sill: 0.9, head: 2.1 }, { offset: 4, w: 1, sill: 0, head: 2.1 }]);
  const A = rects.reduce((s, r) => s + (r.u1 - r.u0) * (r.v1 - r.v0), 0);
  near(A, 18 - 2 * 1.2 - 1 * 2.1, 1e-9);
  for (const r of rects) assert.ok(r.u1 > r.u0 && r.v1 > r.v0);
  // açıklıksız duvar tek parça
  assert.deepEqual(wallPieces(5, 3, []), [{ u0: 0, u1: 5, v0: 0, v1: 3 }]);
  // üst bant (lento üstü) iki açıklık boyunca birleşir: [1,3] ve [4,5] arasında farklı → en az 6 parça
  assert.ok(rects.length >= 5);
});

test('oda indeksi: k = 2A/(hm·P), dikdörtgende L·W/(hm(L+W)); lümen yöntemiyle uyumlu', () => {
  const { room } = buildRoom({ ring: RECT, def: { H: 3, wp: 0.8, su: 0.2 } });
  const hm = 3 - 0.8 - 0.2;
  near(roomIndex(room), (6 * 4) / (hm * 10), 1e-12);
  near(roomIndex(room, { hm: 1 }), 2.4, 1e-12);
  const lm = lumenFromRoom(room, { E: 500, phi: 4000, UF: 0.6, MF: 0.8 });
  near(lm.k, lm.kBox, 1e-12); // dikdörtgende iki formül aynı
  near(lm.A, 24, 1e-12);
  assert.equal(lm.N, Math.ceil((500 * 24) / (4000 * 0.6 * 0.8)));
  // L biçimli oda: genel formül sınır kutusundan farklı
  const L = buildRoom({ ring: [0, 0, 6, 0, 6, 2, 2, 2, 2, 6, 0, 6], def: { H: 3, wp: 0.8 } }).room;
  near(roomIndex(L), (2 * 20) / (2.2 * 24), 1e-12);
  assert.throws(() => roomIndex(buildRoom({ ring: RECT, def: { H: 1, wp: 0.8, su: 0.3 } }).room), /hm/);
});

test('özet ölçüler: alanlar, pencere oranı, alan ağırlıklı duvar ρ', () => {
  const { room } = sample();
  const s = roomStats(room);
  near(s.A, 24); near(s.P, 20); near(s.V, 72);
  near(s.windowArea, 2 * 1.2); near(s.doorArea, 1 * 2.2); near(s.openingArea, 2.4 + 2.2);
  near(s.glazingRatio, 2.4 / 24);
  near(s.obstacleFootprint, 1 + 2); near(s.obstacleVolume, 2 + 1.5);
  const exp = (0.5 * (60 - 4.6) + 0.1 * 2.4 + 0.4 * 2.2) / 60;
  near(s.rhoWallEff, exp, 1e-12);
});

test('toPatches: yüzey alanları korunur, yama boyutu sınırı, normaller içe, engel yüzleri', () => {
  const { room } = sample();
  const { patches, surfaces } = toPatches(room, 0.5);
  const area = (pred) => patches.filter(pred).reduce((s, p) => s + p.area, 0);
  near(area((p) => p.kind === 'floor'), 24 - 1 - 2, 1e-9); // zemindeki iki engelin izi çıkarılır
  near(area((p) => p.kind === 'ceiling'), 24, 1e-9); // tavana değen engel yok
  near(area((p) => p.kind === 'wall') + area((p) => p.kind === 'opening'), 20 * 3, 1e-9);
  near(area((p) => p.kind === 'opening'), 4.6, 1e-9);
  // engeller: dolap (h 2): üst 1 + yanlar 4·2; masa (h 0,75): üst 2 + yanlar 6·0,75
  near(area((p) => p.obstacle === 0), 1 + 8, 1e-9);
  near(area((p) => p.obstacle === 1), 2 + 4.5, 1e-9);
  for (const p of patches) {
    assert.ok(p.area > 0);
    near(Math.hypot(...p.normal), 1, 1e-12);
    // her yamanın köşeleri maxSize'tan küçük kutuda (çapraz ≤ √2·0,5)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const v of p.verts) { x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]); y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[1]); z0 = Math.min(z0, v[2]); z1 = Math.max(z1, v[2]); }
    assert.ok(x1 - x0 <= 0.5 + 1e-9 && y1 - y0 <= 0.5 + 1e-9 && z1 - z0 <= 0.5 + 1e-9, `${p.surf} yama boyutu`);
  }
  // duvar yamaları içe bakar (oda merkezine doğru)
  for (const p of patches.filter((q) => q.kind === 'wall')) {
    const c = [3 - p.center[0], 2 - p.center[1]];
    assert.ok(c[0] * p.normal[0] + c[1] * p.normal[1] > 0, p.surf);
  }
  assert.ok(patches.filter((p) => p.kind === 'ceiling').every((p) => p.normal[2] === -1));
  assert.ok(surfaces.find((s) => s.surf === 'opening:0').area > 0);
  assert.throws(() => toPatches(room, 0), /Yama boyutu/);
  assert.throws(() => toPatches(room, 0.001), /Çok fazla yama/);
  // L biçimli oda: döşeme alanı = çokgen alanı (konkav kırpma)
  const L = buildRoom({ ring: [0, 0, 6, 0, 6, 2, 2, 2, 2, 6, 0, 6] }).room;
  near(toPatches(L, 0.7).patches.filter((p) => p.kind === 'floor').reduce((s, p) => s + p.area, 0), 20, 1e-9);
});

test('kırpma ve üçgenleme: konkav çokgen alanı korunur', () => {
  const L = [0, 0, 6, 0, 6, 2, 2, 2, 2, 6, 0, 6];
  const t = triangulate(L);
  assert.equal(t.length, 3 * 4);
  let A = 0;
  for (let k = 0; k < t.length; k += 3) {
    const [a, b, c] = [t[k], t[k + 1], t[k + 2]];
    A += ((L[2 * b] - L[2 * a]) * (L[2 * c + 1] - L[2 * a + 1]) - (L[2 * b + 1] - L[2 * a + 1]) * (L[2 * c] - L[2 * a])) / 2;
  }
  near(A, 20, 1e-12);
  near(Math.abs(signedArea(clipRingRect(L, 1, 1, 3, 3))), 4 - 1, 1e-12); // (1..3)×(1..3) içinden (2..3)×(2..3) dışarıda
  assert.deepEqual(clipRingRect(L, 3, 3, 5, 5), []);
});

test('3B ağ: parçalar, alanlar ve ölçek; toThree three.js grubu kurar', () => {
  const { room } = sample();
  const m = toMeshData(room, { scale: 1000 });
  const keys = m.parts.map((p) => p.key);
  for (const k of ['floor', 'ceiling', 'wall:0', 'wall:1', 'window', 'door', 'obstacle:0', 'obstacle:1']) assert.ok(keys.includes(k), k);
  const triArea = (a) => { let s = 0; for (let i = 0; i < a.length; i += 9) { const u = [a[i + 3] - a[i], a[i + 4] - a[i + 1], a[i + 5] - a[i + 2]], v = [a[i + 6] - a[i], a[i + 7] - a[i + 1], a[i + 8] - a[i + 2]]; s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return s; };
  near(triArea(m.parts.find((p) => p.key === 'floor').positions), 24e6, 1);
  near(triArea(m.parts.find((p) => p.key === 'window').positions), 2.4e6, 1);
  const walls = m.parts.filter((p) => p.key.startsWith('wall:')).reduce((s, p) => s + triArea(p.positions), 0);
  near(walls, (60 - 4.6) * 1e6, 10);
  const g = toThree(room, THREE, { scale: 1 });
  assert.ok(g instanceof THREE.Group);
  assert.equal(g.children.length, m.parts.length);
  assert.ok(g.children.every((c) => c.isMesh && c.geometry.attributes.position.count > 0));
  assert.throws(() => toThree(room, null), /THREE/);
});

test('hesap yüzeyleri: çalışma düzlemi (engel deliği), tavan aşağı, duvarlar içe ve açıklık delikli', () => {
  const { room } = sample();
  const S = calcSurfaces(room);
  assert.equal(S.length, 1 + 1 + 4);
  const wp = S[0];
  assert.equal(wp.role, 'room'); near(wp.O[2], 0.8); assert.equal(wp.loops.length, 2); // dolap (0–2 m) çalışma düzlemini keser, masa (0,75) kesmez
  near(loopsArea(wp.loops), 24 - 1, 1e-9);
  assert.equal(wp.edgeBand, 0.5);
  const ceil = S[1];
  near(ceil.N[2], -1); near(ceil.O[2], 3); near(ceil.rho, 0.7);
  const w0 = S[2];
  assert.equal(w0.orient, 'v'); assert.equal(w0.loops.length, 2); near(loopsArea(w0.loops), 18 - 2.4, 1e-9);
  near(w0.N[1], 1, 1e-12); // y = 0 duvarı +y'ye (içe) bakar
  // nokta kaynak oda ortasında: duvar Eperp > 0
  const scene = prepareScene([{ x: 3, y: 2, z: 2.9, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000) }]);
  const r = evalSurface(w0, scene);
  assert.ok(r.stats.Em > 0 && r.stats.Lm > 0);
});

test('UF yaklaşığı: ρ = 0 → yalnız doğrudan; enerji korunumu; ρ arttıkça UF artar; eşdeğer dikdörtgen', () => {
  const r0 = buildRoom({ ring: RECT, def: { H: 3, wp: 0.8, rc: 0, rw: 0, rf: 0 } }).room;
  const scene = prepareScene([{ x: 3, y: 2, z: 2.9, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000) }]);
  const u0 = utilisationFactor(r0, scene);
  near(u0.lumFlux, 4 * Math.PI * 1000, 4 * Math.PI * 1000 * 0.01);
  near(u0.LOR, 1, 1e-12); // mutlak fotometri: lamba = armatür akısı
  near(u0.indirectWp, 0, 1e-9);
  near(u0.UF, u0.direct / u0.lampFlux, 1e-12);
  near(u0.flux.ceil / u0.lumFlux, 0.5, 0.02); // izotrop: yarısı yukarı
  // ρ eşit (0,5): kapalı kutuda toplam gelen akı = Φ / (1 − ρ)
  const r5 = buildRoom({ ring: RECT, def: { H: 3, wp: 0.8, rc: 0.5, rw: 0.5, rf: 0.5 } }).room;
  const u5 = utilisationFactor(r5, scene);
  const { A } = boxFormFactors(u5.rect.X, u5.rect.Y, 3 - 0.8);
  const inc = [0, 1, 2].map((i) => A[i] * u5.Eind[i]).reduce((a, b) => a + b, 0) + u5.lumFlux;
  near(inc, u5.lumFlux / (1 - 0.5), u5.lumFlux * 1e-9);
  assert.ok(u5.UF > u0.UF);
  const r7 = buildRoom({ ring: RECT, def: { H: 3, wp: 0.8, rc: 0.7, rw: 0.7, rf: 0.5 } }).room;
  assert.ok(utilisationFactor(r7, scene).UF > u5.UF);
  const e = equivalentRect(24, 20); near(e.X, 6, 1e-12); near(e.Y, 4, 1e-12); assert.equal(e.exact, true);
  const c = equivalentRect(Math.PI, 2 * Math.PI); assert.equal(c.exact, false); near(c.X * c.Y, Math.PI, 1e-12);
  assert.throws(() => utilisationFactor(r0, []), /armatür yok/);
});

test('pencere nesnesi: 3B köşeler, alan, dış normal (gün ışığı ile ortak)', () => {
  const { room } = sample();
  const W = windowsOf(room);
  assert.equal(W.length, 1);
  const w = W[0];
  near(w.area, 2.4); assert.deepEqual(w.p0, [1, 0]); assert.deepEqual(w.p1, [3, 0]);
  near(w.nOut[1], -1); near(w.corners[2][2], 2.1);
  assert.equal(windowsOf(room, { kinds: ['window', 'door'] }).length, 2);
});

test('görünürlük: engel arkasındaki nokta gölgede, üstündeki nokta görünür; içbükey oda duvarı', () => {
  const { room } = sample();
  const vis = occluder(room);
  const L = { x: 1.5, y: 1.5, z: 2.9 };
  assert.equal(vis(L, 1.5, 1.5, 2), true); // dolabın tepesi (yüzeyde)
  assert.equal(vis(L, 1.5, 1.5, 0), false); // dolabın altında zemin
  assert.equal(vis(L, 4, 3.5, 0.8), true);
  const scene = prepareScene([{ ...L, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000) }]);
  near(illuminanceAt(scene, [1.5, 1.5, 0], 'Eh', { visible: vis }), 0);
  assert.ok(illuminanceAt(scene, [1.5, 1.5, 0], 'Eh') > 0);
  const Lr = buildRoom({ ring: [0, 0, 6, 0, 6, 2, 2, 2, 2, 6, 0, 6] }).room;
  assert.equal(isConvex(Lr.ring), false); assert.equal(isConvex(room.ring), true);
  const v2 = occluder(Lr);
  assert.equal(v2({ x: 5, y: 1, z: 2.5 }, 1, 5, 0.8), false); // köşenin arkası
  assert.equal(v2({ x: 5, y: 1, z: 2.5 }, 1, 1, 0.8), true);
});

test('tanım kodlama: kısa alanlar, ≤ 250 karakter (DXF kaçışlı), geri okuma', () => {
  const def = { n: 'Ofis — kuzey', H: 3.2, wp: 0.75, zf: 0, rc: 0.8, rw: 0.5, rf: 0.2, wr: { 0: 0.3, 2: 0.8 }, ao: 0, mf: 0.67, junk: 5 };
  const t = encodeRoomDef(def);
  const back = decodeRoomDef(t);
  assert.equal(back.junk, undefined);
  assert.deepEqual(back, { n: 'Ofis — kuzey', H: 3.2, wp: 0.75, zf: 0, mf: 0.67, rc: 0.8, rw: 0.5, rf: 0.2, wr: { 0: 0.3, 2: 0.8 }, ao: 0 });
  const long = encodeRoomDef({ n: 'Çok uzun ğüşıöç oda adı '.repeat(4), wr: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i, 0.5])) });
  assert.ok(dxfLength(long) <= 250, `uzunluk ${dxfLength(long)}`);
  assert.ok(decodeRoomDef(long));
  assert.equal(decodeRoomDef('{bozuk'), null);
  assert.equal(sanitizeRoomDef({ rc: 1.2, H: -1 }).rc, undefined);
  assert.deepEqual(decodeOpeningDef(encodeOpeningDef({ k: 'door', s: 0, t: 2.1, tau: 0 })), { k: 'd', s: 0, t: 2.1, tau: 0 });
  assert.deepEqual(decodeOpeningDef(encodeOpeningDef({ k: 'x', s: 2, t: 1 })), { k: 'w', s: 2 });
  assert.deepEqual(decodeObstacleDef(encodeObstacleDef({ z: 0, h: 1.8, rho: 0.4, n: 'Dolap' })), { z: 0, h: 1.8, rho: 0.4, n: 'Dolap' });
  assert.deepEqual(decodeObstacleDef('{}'), { h: 0.75 });
});

test('blok adından açıklık türü ve yönlü iz', () => {
  assert.equal(classifyOpeningBlock('KAPI_90'), 'door');
  assert.equal(classifyOpeningBlock('Door-Single'), 'door');
  assert.equal(classifyOpeningBlock('PENCERE-120'), 'window');
  assert.equal(classifyOpeningBlock('WIN_1'), 'window');
  assert.equal(classifyOpeningBlock('VC_LED_PANEL'), null);
  assert.equal(classifyOpeningBlock('*U12'), null);
  assert.equal(classifyOpeningBlock('ABC_K', { door: '_K$' }), 'door');
  assert.equal(classifyOpeningBlock('ABC_K', { door: '([' }), null); // geçersiz özel desen yok sayılır
  const fp = orientedFootprint([[0, 0], [2, 0], [2, 1], [0, 1]], Math.PI / 2);
  near(Math.abs(signedArea(fp)), 2, 1e-12);
  assert.equal(orientedFootprint([[0, 0], [1, 0]], 0), null);
});

test('duvar listesi: içe normal ve uzunluk; çevre', () => {
  const { room } = sample();
  const W = walls(room);
  assert.equal(W.length, 4);
  near(W[0].L, 6); near(W[1].L, 4);
  assert.deepEqual(W[0].nIn.map((v) => Math.round(v) + 0), [0, 1, 0]);
  assert.deepEqual(W[1].nIn.map((v) => Math.round(v) + 0), [-1, 0, 0]);
  near(perimeter(room.ring), 20);
});
