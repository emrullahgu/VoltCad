// Ortak BVH (src/geom/bvh.js), işçi protokolü / istemci (src/geom/bvhservice.js) ve radyozitenin isteğe bağlı ortak BVH'si
// (src/light/radiosity.js bvh: 'shared'). Kabul (Dalga 3 planı §2.1 bvhcommon): 10⁵ üçgenli sahnede 10⁴ ışın kaba kuvvetle
// aynı isabet; düzlem–ağ kesişimi kapalı çoklu çizgi; radyozite sonuçları ortak BVH ile ≤ 1e-9 göreli aynı; işçi iletileri
// Transferable ile kopyasız.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import os from 'node:os';
import {
  buildBVH, raycast, raycastBatch, raycastBrute, segmentBlocked, closestPoint, closestPointBrute, intersectPlane, toPlane2D, ringArea2D,
  bvhTransferables, reviveBVH, bvhStats, toTriangleSoup, weldVertices, planeBasis, createBVH, registerBackend, backends,
} from '../src/geom/bvh.js';
import { createBvhHandler, createBvhClient } from '../src/geom/bvhservice.js';
import { solveRoom, patchValues, gatherAt, makeBVH, bvhRaycast, segmentBlocked as radBlocked, rng, createFormFactors, packPatches, solvePatches, occluderTriangles } from '../src/light/radiosity.js';
import { buildRoom, toPatches } from '../src/light/room.js';
import { prepareScene } from '../src/light/illum.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a} (tol ${tol})`);

/** mulberry32 */
function prng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** UV küresi (indeksli): kapalı 2-manifold */
function sphere(cx, cy, cz, r, nu = 32, nv = 16) {
  const pos = [], idx = [];
  pos.push(cx, cy, cz + r); // kutup 0
  for (let j = 1; j < nv; j++) {
    const th = (Math.PI * j) / nv;
    for (let i = 0; i < nu; i++) { const ph = (2 * Math.PI * i) / nu; pos.push(cx + r * Math.sin(th) * Math.cos(ph), cy + r * Math.sin(th) * Math.sin(ph), cz + r * Math.cos(th)); }
  }
  pos.push(cx, cy, cz - r);
  const S = pos.length / 3 - 1, ring = (j, i) => 1 + (j - 1) * nu + (i % nu);
  for (let i = 0; i < nu; i++) idx.push(0, ring(1, i), ring(1, i + 1));
  for (let j = 1; j < nv - 1; j++) for (let i = 0; i < nu; i++) { const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i), d = ring(j + 1, i + 1); idx.push(a, c, d, a, d, b); }
  for (let i = 0; i < nu; i++) idx.push(S, ring(nv - 1, i + 1), ring(nv - 1, i));
  return { pos: Float64Array.from(pos), idx: Uint32Array.from(idx) };
}
/** Torus (R büyük, r küçük yarıçap), z ekseni etrafında */
function torus(R, r, nu = 48, nv = 24) {
  const pos = [], idx = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const u = (2 * Math.PI * i) / nu, v = (2 * Math.PI * j) / nv;
    pos.push((R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v));
  }
  const id = (i, j) => (i % nu) * nv + (j % nv);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) idx.push(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i, j + 1));
  return toTriangleSoup(Float64Array.from(pos), Uint32Array.from(idx));
}
/** Eksen hizalı kutu (12 üçgen, dışa bakan) */
function boxTris(x0, y0, z0, x1, y1, z1) {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return Float64Array.from(f.flatMap((t) => t.flatMap((k) => v[k])));
}
const concat = (...a) => { const n = a.reduce((s, x) => s + x.length, 0); const o = new Float64Array(n); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };

// ------------------------------------------------------------------ 10⁵ üçgen, 10⁴ ışın: kaba kuvvetle aynı isabet

/** Kaba kuvvet, worker_threads ile paylaşımlı bellekte paralel (her ışın tüm üçgenlere karşı; aynı aritmetik, aynı eşitlik kuralı) */
async function bruteParallel(tris, rays) {
  const m = tris.length / 9, k = rays.length / 6;
  const sT = new Float64Array(new SharedArrayBuffer(tris.length * 8)); sT.set(tris);
  const sR = new Float64Array(new SharedArrayBuffer(rays.length * 8)); sR.set(rays);
  const outT = new Float64Array(new SharedArrayBuffer(k * 8)), outI = new Int32Array(new SharedArrayBuffer(k * 4));
  const nW = Math.max(1, Math.min(8, (os.availableParallelism?.() ?? os.cpus().length) - 1));
  const code = `
    const { workerData, parentPort } = require('node:worker_threads');
    const { T, Rr, oT, oI, r0, r1, m } = workerData;
    for (let r = r0; r < r1; r++) {
      const ox = Rr[6*r], oy = Rr[6*r+1], oz = Rr[6*r+2], dx = Rr[6*r+3], dy = Rr[6*r+4], dz = Rr[6*r+5];
      let bt = Infinity, best = -1;
      for (let t = 0, o = 0; t < m; t++, o += 9) {
        const e1x = T[o+3]-T[o], e1y = T[o+4]-T[o+1], e1z = T[o+5]-T[o+2];
        const e2x = T[o+6]-T[o], e2y = T[o+7]-T[o+1], e2z = T[o+8]-T[o+2];
        const px = dy*e2z-dz*e2y, py = dz*e2x-dx*e2z, pz = dx*e2y-dy*e2x;
        const det = e1x*px+e1y*py+e1z*pz;
        if (Math.abs(det) < 1e-18) continue;
        const inv = 1/det;
        const sx = ox-T[o], sy = oy-T[o+1], sz = oz-T[o+2];
        const u = (sx*px+sy*py+sz*pz)*inv;
        if (u < -1e-12 || u > 1+1e-12) continue;
        const qx = sy*e1z-sz*e1y, qy = sz*e1x-sx*e1z, qz = sx*e1y-sy*e1x;
        const v = (dx*qx+dy*qy+dz*qz)*inv;
        if (v < -1e-12 || u+v > 1+1e-12) continue;
        const h = (e2x*qx+e2y*qy+e2z*qz)*inv;
        if (h > 1e-9 && h < bt) { bt = h; best = t; }
      }
      oT[r] = bt; oI[r] = best;
    }
    parentPort.postMessage(1);`;
  const per = Math.ceil(k / nW);
  await Promise.all(Array.from({ length: nW }, (_, w) => new Promise((res, rej) => {
    const W = new Worker(code, { eval: true, workerData: { T: sT, Rr: sR, oT: outT, oI: outI, r0: w * per, r1: Math.min(k, (w + 1) * per), m } });
    W.once('message', () => { W.terminate(); res(); }); W.once('error', rej);
  })));
  return { t: outT, tri: outI };
}

test('10⁵ üçgenli sahne, 10⁴ ışın: en yakın isabet (üçgen ve t) kaba kuvvetle bire bir aynı', { timeout: 180000 }, async () => {
  const R = prng(11);
  const S = sphere(50, 50, 50, 20, 64, 32); // 64·32·2 − 2·64 = 3968 üçgen, kapalı
  const sph = toTriangleSoup(S.pos, S.idx);
  const m = 100000 - sph.length / 9;
  const cloud = new Float64Array(9 * m);
  for (let i = 0; i < m; i++) {
    const c = [R() * 100, R() * 100, R() * 100];
    for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) cloud[9 * i + 3 * v + a] = c[a] + (R() - 0.5) * 1.2;
  }
  const tris = concat(sph, cloud);
  assert.equal(tris.length / 9, 100000);
  const B = buildBVH(tris);
  const st = bvhStats(B);
  assert.equal(st.triangles, 100000);
  assert.ok(st.maxLeaf <= 8 && st.depth < 64, `derinlik ${st.depth}, yaprak ${st.maxLeaf}`);
  const k = 10000, rays = new Float64Array(6 * k);
  for (let r = 0; r < k; r++) {
    const o = [R() * 110 - 5, R() * 110 - 5, R() * 110 - 5];
    // ışınların yarısı küreye doğru (kesin isabet), yarısı rastgele yön
    const d = r % 2 ? [50 - o[0] + (R() - 0.5) * 10, 50 - o[1] + (R() - 0.5) * 10, 50 - o[2] + (R() - 0.5) * 10] : [R() - 0.5, R() - 0.5, R() - 0.5];
    rays.set([...o, ...d], 6 * r);
  }
  const res = raycastBatch(B, rays);
  const ref = await bruteParallel(tris, rays);
  let hits = 0, bad = 0;
  for (let r = 0; r < k; r++) {
    if (res.tri[r] !== ref.tri[r] || (ref.tri[r] >= 0 && res.t[r] !== ref.t[r])) bad++;
    if (ref.tri[r] >= 0) hits++;
  }
  assert.equal(bad, 0, `${bad} ışında fark`);
  assert.ok(hits > 6000, `isabet sayısı ${hits}`);
  // tek ışın API'si toplu sonuçla aynı; ayrıntılar tutarlı
  for (let r = 0; r < 200; r++) {
    const o = [rays[6 * r], rays[6 * r + 1], rays[6 * r + 2]], d = [rays[6 * r + 3], rays[6 * r + 4], rays[6 * r + 5]];
    const h = raycast(B, o, d);
    assert.equal(h ? h.tri : -1, res.tri[r]);
    if (h) {
      near(Math.hypot(...h.normal), 1, 1e-12);
      assert.ok(h.u >= -1e-12 && h.v >= -1e-12 && h.u + h.v <= 1 + 1e-12);
      const bf = raycastBrute(tris, o, d);
      assert.equal(bf.tri, h.tri); assert.equal(bf.t, h.t);
    }
  }
});

test('ışın seçenekleri: tmax, anyHit, ön / arka yüz, doğru parçası engeli, kimlikler', () => {
  const T = boxTris(0, 0, 0, 1, 1, 1);
  const ids = Int32Array.from({ length: 12 }, (_, i) => 100 + (i >> 1));
  const B = buildBVH(T, { ids });
  const h = raycast(B, [0.5, 0.5, -1], [0, 0, 1]);
  near(h.t, 1, 1e-12); assert.equal(h.id, 100); near(h.normal[2], -1, 1e-12, 'alt yüz dışa (−z) bakar');
  assert.equal(raycast(B, [0.5, 0.5, -1], [0, 0, 1], { tmax: 0.5 }), null);
  near(raycast(B, [0.5, 0.5, -1], [0, 0, 1], { side: 'back' }).t, 2, 1e-12, 'yalnız arka yüz: üst yüzün içi');
  near(raycast(B, [0.5, 0.5, -1], [0, 0, 1], { side: 'front' }).t, 1, 1e-12);
  assert.ok(raycast(B, [0.5, 0.5, -1], [0, 0, 1], { anyHit: true }));
  assert.equal(segmentBlocked(B, [0.5, 0.5, -1], [0.5, 0.5, 0.5]), true);
  assert.equal(segmentBlocked(B, [0.5, 0.5, -1], [0.5, 0.5, -0.1]), false);
  assert.equal(segmentBlocked(buildBVH(new Float64Array(0)), [0, 0, 0], [1, 1, 1]), false);
  assert.equal(raycast(buildBVH([]), [0, 0, 0], [1, 0, 0]), null);
  // indeksli giriş üçgen çorbasıyla aynı
  const S = sphere(0, 0, 0, 1, 12, 6);
  const B1 = buildBVH(S.pos, { index: S.idx }), B2 = buildBVH(toTriangleSoup(S.pos, S.idx));
  const R = prng(3);
  for (let i = 0; i < 100; i++) {
    const o = [R() * 4 - 2, R() * 4 - 2, R() * 4 - 2], d = [R() - 0.5, R() - 0.5, R() - 0.5];
    assert.deepEqual(raycast(B1, o, d), raycast(B2, o, d));
  }
});

test('en yakın nokta: kaba kuvvetle aynı uzaklık; üçgen bölgeleri; maxDist', () => {
  const R = prng(5);
  const m = 5000, tris = new Float64Array(9 * m);
  for (let i = 0; i < 9 * m; i++) tris[i] = R() * 20;
  const B = buildBVH(tris, { leafSize: 6 });
  for (let k = 0; k < 400; k++) {
    const p = [R() * 30 - 5, R() * 30 - 5, R() * 30 - 5];
    const a = closestPoint(B, p), b = closestPointBrute(tris, p);
    assert.equal(a.dist, b.dist);
    near(Math.hypot(a.point[0] - p[0], a.point[1] - p[1], a.point[2] - p[2]), a.dist, 1e-12);
  }
  const one = buildBVH([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  closestPoint(one, [0.2, 0.2, 3]).point.forEach((v, i) => near(v, [0.2, 0.2, 0][i], 1e-15)); // iç
  assert.deepEqual(closestPoint(one, [-1, -1, 0]).point, [0, 0, 0]); // köşe
  assert.deepEqual(closestPoint(one, [0.5, -2, 0]).point, [0.5, 0, 0]); // kenar
  const e = closestPoint(one, [1, 1, 0]).point; near(e[0], 0.5, 1e-15); near(e[1], 0.5, 1e-15); // hipotenüs
  assert.equal(closestPoint(one, [0.2, 0.2, 3], { maxDist: 2 }), null);
});

// ------------------------------------------------------------------ düzlem kesişimi

const isClosedLoop = (pl) => {
  if (!pl.closed || pl.points.length < 3) return false;
  for (let i = 0; i < pl.points.length; i++) {
    const a = pl.points[i], b = pl.points[(i + 1) % pl.points.length];
    if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) return false;
  }
  return true;
};

test('düzlem–kutu: tek kapalı halka, kesit alanı tam; yüzeyle çakışan ve değen düzlemler', () => {
  const B = buildBVH(boxTris(0, 0, 0, 2, 3, 4));
  const r = intersectPlane(B, { normal: [0, 0, 1], point: [0, 0, 1.3] });
  assert.equal(r.polylines.length, 1); assert.equal(r.closed, 1); assert.equal(r.open, 0);
  assert.ok(isClosedLoop(r.polylines[0]));
  near(Math.abs(ringArea2D(r.toPlane2D(r.polylines[0].points))), 6, 1e-12);
  for (const p of r.polylines[0].points) near(p[2], 1.3, 1e-12);
  // eğik düzlem (köşegen): kapalı, alan = 2·3·4 kutusunun x + y = 2,5 kesiti = (√2 ile) ölçekli dikdörtgen değil ama kapalı
  const d = intersectPlane(B, { normal: [1, 1, 0.3], point: [1, 1.5, 2] });
  assert.equal(d.closed, 1); assert.ok(isClosedLoop(d.polylines[0]));
  // üst yüzle çakışan düzlem: üst çevre (2·3 dikdörtgen); alt yüze yalnız değen düzlem: çizgi yok (bkz. belge kuralı)
  const top = intersectPlane(B, { normal: [0, 0, 1], constant: 4 });
  assert.equal(top.closed, 1); near(Math.abs(ringArea2D(top.toPlane2D(top.polylines[0].points))), 6, 1e-12);
  assert.equal(intersectPlane(B, { normal: [0, 0, 1], constant: 0 }).polylines.length, 0);
  assert.equal(intersectPlane(B, { normal: [0, 0, 1], constant: 9 }).polylines.length, 0);
  assert.throws(() => intersectPlane(B, { normal: [0, 0, 0] }), /sıfır/);
});

test('düzlem–küre (köşe halkasından geçen dahil) ve torus: kapalı çoklu çizgiler, beklenen halka sayısı', () => {
  const S = sphere(1, 2, 3, 5, 40, 20);
  const B = buildBVH(S.pos, { index: S.idx });
  for (const z of [3, 3.7, 3 + 5 * Math.cos(Math.PI * 5 / 20), 7.9, -1.5]) {
    const r = intersectPlane(B, { normal: [0, 0, 1], point: [0, 0, z] });
    assert.equal(r.polylines.length, 1, `z=${z}`); assert.ok(isClosedLoop(r.polylines[0]), `z=${z} kapalı`);
    const rad = Math.sqrt(25 - (z - 3) ** 2);
    for (const p of r.polylines[0].points) assert.ok(Math.hypot(p[0] - 1, p[1] - 2) <= rad + 1e-9);
    // 40-gen içine çizili: alan, daire alanının cos(π/40)… arasında
    const A = Math.abs(ringArea2D(r.toPlane2D(r.polylines[0].points)));
    assert.ok(A <= Math.PI * rad * rad && A > 0.8 * Math.PI * rad * rad, `alan ${A}`);
  }
  const T = buildBVH(torus(4, 1));
  const h = intersectPlane(T, { normal: [0, 0, 1], constant: 0.2 });
  assert.equal(h.closed, 2, 'yatay kesit: iç ve dış halka'); assert.equal(h.open, 0);
  h.polylines.forEach((p) => assert.ok(isClosedLoop(p)));
  const v = intersectPlane(T, { normal: [0, 1, 0], constant: 0.01 });
  assert.equal(v.closed, 2, 'eksenden geçen dikey kesit: iki daire');
  const none = intersectPlane(T, { normal: [0, 0, 1], constant: 1.5 });
  assert.equal(none.polylines.length, 0);
  // iki ayrık kutu → iki halka; parçalar Float64Array(6·s)
  const two = buildBVH(concat(boxTris(0, 0, 0, 1, 1, 1), boxTris(3, 0, 0, 4, 1, 1)));
  const r2 = intersectPlane(two, { normal: [0, 0, 1], constant: 0.5 });
  assert.equal(r2.closed, 2); assert.equal(r2.segments.length % 6, 0);
  assert.equal(r2.segments.length / 6, r2.polylines.reduce((s, p) => s + p.points.length, 0));
});

test('açık ağ (tek yüz şeridi) açık çoklu çizgi verir; toleranslı kaynak', () => {
  // düzlemsel olmayan şerit: ortak kenarı düzlemi kesen iki üçgen
  const strip = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 1, 1]);
  const r = intersectPlane(buildBVH(strip), { normal: [0, 0, 1], constant: 0.5 });
  assert.equal(r.open, 1); assert.equal(r.closed, 0);
  assert.equal(r.polylines[0].points.length, 3);
  // köşeleri 1e-12 kaydırılmış kutu: toleranssız kaynakta açık uçlar, toleranslıda kapalı
  const T = boxTris(0, 0, 0, 1, 1, 1);
  for (let i = 9; i < T.length; i += 18) T[i] += 1e-12;
  const B = buildBVH(T);
  const tight = intersectPlane(B, { normal: [1, 0.2, 0.3], constant: 0.6 });
  const welded = intersectPlane(B, { normal: [1, 0.2, 0.3], constant: 0.6 }, { weldTol: 1e-9 });
  assert.equal(welded.closed, 1); assert.equal(welded.open, 0);
  assert.ok(tight.open + tight.closed >= 1);
  const W = weldVertices(boxTris(0, 0, 0, 1, 1, 1));
  assert.equal(W.count, 8);
  const pb = planeBasis([0, 0, 2]);
  assert.deepEqual(pb.u, [1, 0, 0]); assert.deepEqual(pb.v, [0, 1, 0]);
  assert.deepEqual(toPlane2D([[3, 4, 5]], pb, 5), [3, 4]);
});

// ------------------------------------------------------------------ aktarım, işçi protokolü, istemci

test('aktarım: BVH tamponları structuredClone transfer ile kopyasız taşınır; yeniden canlanan BVH aynı sonucu verir', () => {
  const S = sphere(0, 0, 0, 2, 24, 12);
  const B = buildBVH(S.pos, { index: S.idx });
  const ref = raycast(B, [5, 0.1, 0.2], [-1, 0, 0]);
  const tr = bvhTransferables(B);
  assert.equal(tr.length, 7, 'ids yok: 7 tampon');
  const moved = structuredClone(B, { transfer: tr });
  assert.equal(B.tris.byteLength, 0, 'kaynak tampon devredildi (kopya yok)');
  const R2 = reviveBVH(moved);
  assert.deepEqual(raycast(R2, [5, 0.1, 0.2], [-1, 0, 0]), ref);
  assert.throws(() => reviveBVH({ kind: 'x' }), /geçersiz/);
});

/** Süreç içi sahte modül işçisi: iletiler structuredClone + transfer listesiyle taşınır (tarayıcı postMessage semantiği) */
class FakeWorker {
  constructor(url, opts) {
    this.url = url; this.opts = opts; this.transfers = [];
    this.handler = createBvhHandler((msg, tr = []) => {
      this.transfers.push({ type: msg.type, buffers: tr });
      const c = structuredClone(msg, { transfer: tr });
      for (const b of tr) assert.equal(b.byteLength, 0, 'işçi yanıt tamponu devredildi');
      setTimeout(() => this.onmessage?.({ data: c }), 0);
    });
  }
  postMessage(m, tr = []) { const c = structuredClone(m, { transfer: tr }); setTimeout(() => this.handler({ data: c }), 0); }
  terminate() { this.dead = true; }
}

test('işçi istemcisi (sahte işçi): build / raycast / closest / plane / stats / drop; girdi ve çıktı tamponları kopyasız', async () => {
  let made = null;
  const C = createBvhClient({ WorkerImpl: class extends FakeWorker { constructor(u, o) { super(u, o); made = this; } } });
  assert.equal(C.mode, 'worker'); assert.equal(made.opts.type, 'module');
  const T = boxTris(0, 0, 0, 1, 1, 1), ref = T.slice();
  const b = await C.build('kutu', T, { ids: Int32Array.from({ length: 12 }, (_, i) => i >> 1) });
  assert.equal(T.byteLength, 0, 'konum tamponu işçiye devredildi');
  assert.equal(b.stats.triangles, 12);
  const rays = Float64Array.from([0.5, 0.5, -1, 0, 0, 1, 5, 5, 5, 1, 0, 0]);
  const r = await C.raycast('kutu', rays);
  assert.equal(rays.byteLength, 0);
  assert.ok(r.t instanceof Float64Array); near(r.t[0], 1, 1e-12); assert.equal(r.id[0], 0); assert.equal(r.tri[1], -1); assert.equal(r.t[1], Infinity);
  const last = made.transfers.at(-1);
  assert.equal(last.buffers.length, 3, 'sonuç dizileri transfer listesinde');
  const c = await C.closest('kutu', Float64Array.from([0.5, 0.5, 3]));
  near(c.dist[0], 2, 1e-12);
  const p = await C.plane('kutu', { normal: [0, 0, 1], constant: 0.5 });
  assert.equal(p.closed, 1); assert.ok(p.polylines[0].points instanceof Float64Array);
  assert.deepEqual(await C.keys(), ['kutu']);
  assert.equal((await C.stats('kutu')).triangles, 12);
  // ana iş parçacığında kurulmuş BVH'yi yükleme, BVH'yi geri alma
  await C.load('ikinci', buildBVH(ref.slice()));
  const back = await C.build('ucuncu', ref.slice(), { returnBVH: true });
  assert.equal(back.bvh.kind, 'vcbvh');
  assert.deepEqual(raycast(back.bvh, [0.5, 0.5, -1], [0, 0, 1]).t, 1);
  assert.equal(await C.drop('kutu'), true);
  await assert.rejects(C.raycast('kutu', Float64Array.from([0, 0, 0, 1, 0, 0])), /bulunamadı/);
  C.terminate();
  assert.ok(made.dead);
  await assert.rejects(C.keys(), /kapatıldı/);
});

test('satır içi istemci (işçi yok) ve işçi çökmesi', async () => {
  const C = createBvhClient();
  assert.equal(C.mode, 'inline');
  await C.build('k', boxTris(0, 0, 0, 1, 1, 1));
  const r = await C.raycast('k', [0.5, 0.5, 5, 0, 0, -1]);
  near(r.t[0], 4, 1e-12);
  await assert.rejects(C.plane('yok', { normal: [0, 0, 1] }), /bulunamadı/);
  const h = createBvhHandler(() => {});
  assert.equal(typeof h, 'function');
  let w = null;
  const D = createBvhClient({ WorkerImpl: class { constructor() { w = this; } postMessage() {} terminate() {} } });
  const pr = D.keys();
  w.onerror({ preventDefault() {} });
  await assert.rejects(pr, /yarıda kaldı/);
  assert.equal(D.mode, 'inline');
  assert.deepEqual(await D.keys(), []);
  D.terminate();
});

test('arka uç kaydı: createBVH bilinmeyen adda yerleşik uygulamayı kullanır', () => {
  assert.deepEqual(backends(), ['native']);
  const off = registerBackend('sahte', { build: (p) => ({ n: p.length }) });
  assert.deepEqual(backends(), ['native', 'sahte']);
  assert.equal(createBVH([0, 0, 0, 1, 0, 0, 0, 1, 0], { backend: 'sahte' }).b.n, 9);
  off();
  assert.equal(createBVH([0, 0, 0, 1, 0, 0, 0, 1, 0], { backend: 'sahte' }).kind, 'vcbvh');
});

// ------------------------------------------------------------------ radyozite: ortak BVH ile aynı sonuç

const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
function cosPh(I0) {
  const g = [], v = [];
  for (let a = 0; a <= 180; a += 5) { g.push(a); v.push(a <= 90 ? I0 * Math.cos((a * Math.PI) / 180) : 0); }
  return { format: 'elle', sym: 'rot', planes: [{ a: 0, v }], pa: [0], gAngles: g, absolute: true, info: {}, warnings: [] };
}
const TYPES = [{ id: 'iso', ph: isoAbs(1000) }, { id: 'cos', ph: cosPh(1000) }];
const scene = (pts, typeId = 'iso') => prepareScene(pts.map(([x, y, z]) => ({ x, y, z, typeId })), TYPES);
const relEq = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-300) || a === b, `${msg}: ${a} ≠ ${b}`);

test('radyozite: radiosity.test BVH sınaması ortak BVH ile de geçer (makeBVH shared)', () => {
  const R = rng(7);
  const m = 300, tris = new Float64Array(9 * m);
  for (let i = 0; i < m; i++) { const c = [R() * 10, R() * 10, R() * 10]; for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) tris[9 * i + 3 * v + a] = c[a] + (R() - 0.5); }
  const own = makeBVH(tris, null, 'own'), sh = makeBVH(tris, null, 'shared');
  assert.equal(sh.kind, 'vcbvh');
  for (let k = 0; k < 400; k++) {
    const o = [R() * 10, R() * 10, -2], d = [R() - 0.5, R() - 0.5, 1];
    const a = bvhRaycast(own, o, d), b = bvhRaycast(sh, o, d);
    assert.equal(!!a, !!b);
    if (a) { assert.equal(a.t, b.t); assert.equal(a.id, b.id); }
  }
  const wall = makeBVH(Float64Array.from([1, -1, -1, 1, 1, -1, 1, 0, 1]), null, 'shared');
  assert.equal(radBlocked(wall, [0, 0, 0], [2, 0, 0]), true);
  assert.equal(radBlocked(wall, [0, 0, 0], [0.9, 0, 0]), false);
  assert.equal(radBlocked(wall, [0, 0, 0], [2, 0, 3]), false);
});

test('radyozite: kutu, içbükey (L) ve engelli odada çözüm + final gather ortak BVH ile ≤ 1e-9 göreli aynı', () => {
  const rooms = [
    [buildRoom({ ring: [0, 0, 4, 0, 4, 3, 0, 3], def: { H: 3, wp: 0, rc: 0.5, rw: 0.5, rf: 0.5 } }).room, scene([[2, 1.5, 1.5]])],
    [buildRoom({ ring: [0, 0, 6, 0, 6, 3, 3, 3, 3, 6, 0, 6], def: { H: 3, wp: 0.8, rc: 0.7, rw: 0.5, rf: 0.3 } }).room, scene([[1.5, 1.5, 2.9]], 'cos')],
    [buildRoom({ ring: [0, 0, 4, 0, 4, 4, 0, 4], def: { H: 3, wp: 0.8 }, obstacles: [{ ring: [1, 1, 3, 1, 3, 3, 1, 3], def: { h: 0.05, z: 0.7 } }] }).room, scene([[2, 2, 2.9]], 'cos')],
  ];
  for (const [room, sc] of rooms) {
    const a = solveRoom(room, sc, { maxSize: 0.5 }), b = solveRoom(room, sc, { maxSize: 0.5, bvh: 'shared' });
    assert.equal(a.opts.bvh, 'own'); assert.equal(b.opts.bvh, 'shared');
    assert.equal(a.N, b.N); assert.equal(a.stats.shots, b.stats.shots);
    const A = patchValues(a), Bv = patchValues(b);
    for (let i = 0; i < a.N; i++) { relEq(A.E[i], Bv.E[i], `E[${i}]`); relEq(A.M[i], Bv.M[i], `M[${i}]`); }
    for (const p of [[1, 1, 0.8], [2.2, 1.3, 0.8], [1.5, 5, 0.8], [2, 2, 0.5]]) {
      for (const meas of ['Eh', 'Ez', 'Eh_down']) relEq(gatherAt(a, p, meas, { rays: 256 })[0], gatherAt(b, p, meas, { rays: 256 })[0], `gather ${meas} ${p}`);
      relEq(gatherAt(a, p, 'Eh', { method: 'exact' })[0], gatherAt(b, p, 'Eh', { method: 'exact' })[0], `exact ${p}`);
    }
  }
});

test('radyozite: biçim çarpanı satırları (engelli) ortak BVH ile aynı; ortak BVH yama sahnesinde kaba kuvvete eşit', () => {
  const room = buildRoom({ ring: [0, 0, 5, 0, 5, 4, 0, 4], def: { H: 3, wp: 0.8 }, obstacles: [{ ring: [1, 1, 2, 1, 2, 3, 1, 3], def: { h: 1.2, z: 0 } }, { ring: [3, 1, 4, 1, 4, 2, 3, 2], def: { h: 0.8, z: 0.4 } }] }).room;
  const { patches } = toPatches(room, 0.5);
  const P = packPatches(patches);
  const occ = occluderTriangles(room);
  const F1 = createFormFactors(P, { occluders: occ }), F2 = createFormFactors(P, { occluders: occ, bvh: 'shared' });
  assert.equal(F2.occ.kind, 'vcbvh');
  for (let i = 0; i < P.n; i += 7) { const r1 = F1.row(i), r2 = F2.row(i); for (let j = 0; j < P.n; j++) assert.equal(r1[j], r2[j]); }
  const E = [Float64Array.from({ length: P.n }, (_, i) => (P.kind[i] === 0 ? 300 : 0))];
  const s1 = solvePatches(P, E, { occluders: occ }), s2 = solvePatches(P, E, { occluders: occ, bvh: 'shared' });
  for (let i = 0; i < s1.M.length; i++) relEq(s1.M[i], s2.M[i], `M ${i}`);
});
