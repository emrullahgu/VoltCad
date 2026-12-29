// Ortak BVH (sınırlayıcı kutu hiyerarşisi) ve ışın / yakın nokta / düzlem kesişimi sorguları (Dalga 3, bvhcommon).
// Saf mantık: DOM, three.js ve dış bağımlılık yok; tüm veriler tipli dizilerdir → işçiye (src/geom/bvhworker.js) kopyasız
// (Transferable) aktarılır. Tüketiciler: radyozite (src/light/radiosity.js, isteğe bağlı), ileride çakışma, FV yakın gölge,
// kesit / FLATSHOT ve IFC kat kesiti. Belge: docs/features/bvhcommon.md
//
// Neden kendi uygulamamız: plan three-mesh-bvh (MIT) sarmalayıcısı öngörür; bu dal package.json'a dokunamadığı için
// (paralel birleştirme kuralı) aynı API kavramlarını (build / raycast / closestPoint / shapecast benzeri düzlem kesişimi)
// bağımsız olarak yazdık. three-mesh-bvh eklendiğinde registerBackend ile arka uç olarak takılabilir (bkz. belge §7).
//
// Yapı (düz diziler, düğüm k):
//   bounds  Float64Array(6·K)  [minx, miny, minz, maxx, maxy, maxz] (her yöne `pad` kadar şişirilmiş, tutucu)
//   left    Int32Array(K)      iç düğümde sol çocuk; sağ çocuk right[k]; yaprakta −1
//   start, count Int32Array(K) yaprakta order[start … start+count) üçgenleri
//   order   Int32Array(m)      üçgen sırası; tris Float64Array(9·m) üçgen çorbası (köşe xyz × 3); ids Int32Array(m) sahip no
// Kurulum: kutulanmış yüzey alanı sezgiseli (binned SAH, 16 kutu; MacDonald ve Booth 1990, Wald 2007), en çok `leafSize`
// üçgenli yapraklar. Işın–üçgen: Möller–Trumbore (1997), çift yüzlü; eşit t'de küçük üçgen no'su kazanır (kaba kuvvetle
// bire bir aynı sonuç için belirlenimci kural).
import { N_ } from '../i18n.js';
const BINS = 16;

/** Üçgen çorbasını (9·m) ya da konum + indeks dizisini Float64Array üçgen çorbasına çevirir */
export function toTriangleSoup(positions, index = null) {
  if (!index) return positions instanceof Float64Array ? positions : Float64Array.from(positions);
  const m = Math.floor(index.length / 3);
  const out = new Float64Array(9 * m);
  for (let t = 0; t < 3 * m; t++) {
    const v = index[t];
    out[3 * t] = positions[3 * v]; out[3 * t + 1] = positions[3 * v + 1]; out[3 * t + 2] = positions[3 * v + 2];
  }
  return out;
}

/**
 * BVH kurar.
 * @param {Float64Array|Float32Array|number[]} positions üçgen çorbası (9·m) ya da index verilirse köşe konumları (3·n)
 * @param {{index?: ArrayLike<number>, ids?: ArrayLike<number>, leafSize?: number, pad?: number}} o
 *   ids: üçgen başına sahip numarası (ör. yama no); verilmezse üçgen no'su döner.
 * @returns {object} BVH (yalnız tipli diziler ve sayılar: structuredClone / postMessage ile taşınabilir)
 */
export function buildBVH(positions, { index = null, ids = null, leafSize = 4, pad = -1 } = {}) {
  const tris = toTriangleSoup(positions, index);
  const m = Math.floor(tris.length / 9);
  const leaf = Math.max(1, Math.min(64, leafSize | 0));
  // üçgen kutuları ve ağırlık merkezleri
  const tb = new Float64Array(6 * m), cen = new Float64Array(3 * m);
  let maxAbs = 0;
  for (let t = 0; t < m; t++) {
    const o = 9 * t;
    for (let a = 0; a < 3; a++) {
      const x = tris[o + a], y = tris[o + 3 + a], z = tris[o + 6 + a];
      const lo = Math.min(x, y, z), hi = Math.max(x, y, z);
      tb[6 * t + a] = lo; tb[6 * t + 3 + a] = hi;
      cen[3 * t + a] = (x + y + z) / 3;
      const ab = Math.max(Math.abs(lo), Math.abs(hi));
      if (ab > maxAbs) maxAbs = ab;
    }
  }
  const PAD = pad >= 0 ? pad : 1e-9 * Math.max(1, maxAbs);
  const order = new Int32Array(m);
  for (let t = 0; t < m; t++) order[t] = t;
  const cap = Math.max(1, 2 * m);
  let bounds = new Float64Array(6 * cap);
  let left = new Int32Array(cap), right = new Int32Array(cap), start = new Int32Array(cap), count = new Int32Array(cap);
  let K = 0, depth = 0;
  const binCnt = new Int32Array(BINS), binB = new Float64Array(6 * BINS), rA = new Float64Array(BINS), rN = new Int32Array(BINS);
  const area = (x0, y0, z0, x1, y1, z1) => { const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0; return dx > 0 || dy > 0 || dz > 0 ? 2 * (dx * dy + dy * dz + dz * dx) : 0; };
  // yığın: [düğüm, s, e, derinlik]
  const stack = [];
  const newNode = (s, e) => {
    const k = K++;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = s; i < e; i++) {
      const b = 6 * order[i];
      if (tb[b] < x0) x0 = tb[b]; if (tb[b + 1] < y0) y0 = tb[b + 1]; if (tb[b + 2] < z0) z0 = tb[b + 2];
      if (tb[b + 3] > x1) x1 = tb[b + 3]; if (tb[b + 4] > y1) y1 = tb[b + 4]; if (tb[b + 5] > z1) z1 = tb[b + 5];
    }
    bounds[6 * k] = x0 - PAD; bounds[6 * k + 1] = y0 - PAD; bounds[6 * k + 2] = z0 - PAD;
    bounds[6 * k + 3] = x1 + PAD; bounds[6 * k + 4] = y1 + PAD; bounds[6 * k + 5] = z1 + PAD;
    left[k] = -1; right[k] = -1; start[k] = s; count[k] = e - s;
    return k;
  };
  if (m > 0) {
    stack.push(newNode(0, m), 0, m, 1);
    while (stack.length) {
      const d = stack.pop(), e = stack.pop(), s = stack.pop(), k = stack.pop();
      if (d > depth) depth = d;
      const n = e - s;
      if (n <= leaf) continue;
      // ağırlık merkezi kutusu
      let c0 = [Infinity, Infinity, Infinity], c1 = [-Infinity, -Infinity, -Infinity];
      for (let i = s; i < e; i++) {
        const c = 3 * order[i];
        for (let a = 0; a < 3; a++) { const v = cen[c + a]; if (v < c0[a]) c0[a] = v; if (v > c1[a]) c1[a] = v; }
      }
      let ax = 0;
      if (c1[1] - c0[1] > c1[ax] - c0[ax]) ax = 1;
      if (c1[2] - c0[2] > c1[ax] - c0[ax]) ax = 2;
      const ext = c1[ax] - c0[ax];
      let mid;
      if (!(ext > 0)) {
        mid = (s + e) >> 1; // tüm merkezler aynı: ortadan böl
      } else {
        const sc = BINS / ext;
        const binOf = (t) => { const b = Math.floor((cen[3 * t + ax] - c0[ax]) * sc); return b < 0 ? 0 : b >= BINS ? BINS - 1 : b; };
        binCnt.fill(0);
        for (let b = 0; b < BINS; b++) { binB[6 * b] = binB[6 * b + 1] = binB[6 * b + 2] = Infinity; binB[6 * b + 3] = binB[6 * b + 4] = binB[6 * b + 5] = -Infinity; }
        for (let i = s; i < e; i++) {
          const t = order[i], b = binOf(t), q = 6 * t, p = 6 * b;
          binCnt[b]++;
          for (let a = 0; a < 3; a++) { if (tb[q + a] < binB[p + a]) binB[p + a] = tb[q + a]; if (tb[q + 3 + a] > binB[p + 3 + a]) binB[p + 3 + a] = tb[q + 3 + a]; }
        }
        // sağdan birikimli alanlar
        let X0 = Infinity, Y0 = Infinity, Z0 = Infinity, X1 = -Infinity, Y1 = -Infinity, Z1 = -Infinity, cnt = 0;
        for (let b = BINS - 1; b > 0; b--) {
          const p = 6 * b;
          if (binCnt[b]) {
            X0 = Math.min(X0, binB[p]); Y0 = Math.min(Y0, binB[p + 1]); Z0 = Math.min(Z0, binB[p + 2]);
            X1 = Math.max(X1, binB[p + 3]); Y1 = Math.max(Y1, binB[p + 4]); Z1 = Math.max(Z1, binB[p + 5]);
          }
          cnt += binCnt[b];
          rA[b] = cnt ? area(X0, Y0, Z0, X1, Y1, Z1) : 0; rN[b] = cnt;
        }
        let best = Infinity, bestB = -1;
        X0 = Y0 = Z0 = Infinity; X1 = Y1 = Z1 = -Infinity; cnt = 0;
        for (let b = 0; b < BINS - 1; b++) {
          const p = 6 * b;
          if (binCnt[b]) {
            X0 = Math.min(X0, binB[p]); Y0 = Math.min(Y0, binB[p + 1]); Z0 = Math.min(Z0, binB[p + 2]);
            X1 = Math.max(X1, binB[p + 3]); Y1 = Math.max(Y1, binB[p + 4]); Z1 = Math.max(Z1, binB[p + 5]);
          }
          cnt += binCnt[b];
          if (!cnt || !rN[b + 1]) continue;
          const cost = cnt * area(X0, Y0, Z0, X1, Y1, Z1) + rN[b + 1] * rA[b + 1];
          if (cost < best) { best = cost; bestB = b; }
        }
        if (bestB < 0) mid = (s + e) >> 1;
        else {
          // yerinde bölüntü: bin ≤ bestB sola
          let i = s, j = e - 1;
          while (i <= j) {
            if (binOf(order[i]) <= bestB) i++;
            else { const tmp = order[i]; order[i] = order[j]; order[j] = tmp; j--; }
          }
          mid = i;
          if (mid === s || mid === e) mid = (s + e) >> 1;
        }
      }
      if (K + 2 > cap) { // olmaz (2m − 1 düğüm) ama güvenlik
        const grow = (A, n2) => { const B2 = new A.constructor(n2); B2.set(A); return B2; };
        bounds = grow(bounds, bounds.length * 2); left = grow(left, left.length * 2); right = grow(right, right.length * 2);
        start = grow(start, start.length * 2); count = grow(count, count.length * 2);
      }
      const L = newNode(s, mid), R = newNode(mid, e);
      left[k] = L; right[k] = R; count[k] = 0;
      stack.push(R, mid, e, d + 1, L, s, mid, d + 1);
    }
  }
  return {
    kind: 'vcbvh', v: 1, m, nodes: K, depth, pad: PAD,
    tris, ids: ids ? Int32Array.from(ids) : null, order,
    bounds: bounds.slice(0, 6 * K), left: left.slice(0, K), right: right.slice(0, K), start: start.slice(0, K), count: count.slice(0, K),
  };
}

/** BVH'nin aktarılabilir tamponları (postMessage transfer listesi) */
export function bvhTransferables(B) {
  return [...new Set([B.tris, B.ids, B.order, B.bounds, B.left, B.right, B.start, B.count].filter(Boolean).map((a) => a.buffer))];
}

/** Yapılandırılmış klondan gelen düz nesneyi BVH olarak doğrular (alanlar zaten tipli dizidir) */
export function reviveBVH(o) {
  if (!o || o.kind !== 'vcbvh') throw new Error(N_('Görünürlük hesabının verisi geçersiz'));
  for (const k of ['tris', 'order', 'bounds', 'left', 'right', 'start', 'count']) if (!ArrayBuffer.isView(o[k])) throw new Error(`BVH alanı eksik: ${k}`);
  return o;
}

// ------------------------------------------------------------------ ışın sorgusu

/**
 * Möller–Trumbore (çift yüzlü). t ya da −1. Toleranslar src/light/radiosity.js ile aynıdır (sonuç eşdeğerliği için).
 * @param {Float64Array} T üçgen çorbası
 */
export function hitTriangle(T, t, ox, oy, oz, dx, dy, dz, uv = null) {
  const o = 9 * t;
  const e1x = T[o + 3] - T[o], e1y = T[o + 4] - T[o + 1], e1z = T[o + 5] - T[o + 2];
  const e2x = T[o + 6] - T[o], e2y = T[o + 7] - T[o + 1], e2z = T[o + 8] - T[o + 2];
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-18) return -1;
  const inv = 1 / det;
  const sx = ox - T[o], sy = oy - T[o + 1], sz = oz - T[o + 2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < -1e-12 || u > 1 + 1e-12) return -1;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -1e-12 || u + v > 1 + 1e-12) return -1;
  if (uv) { uv[0] = u; uv[1] = v; uv[2] = det; }
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

/** Işın–kutu giriş parametresi (kesişmiyorsa Infinity) */
function boxEntry(Bd, k, ox, oy, oz, ix, iy, iz, tmin, tmax) {
  const b = 6 * k;
  let t0 = tmin, t1 = tmax;
  let a = (Bd[b] - ox) * ix, c = (Bd[b + 3] - ox) * ix;
  if (a > c) { const w = a; a = c; c = w; }
  if (a > t0) t0 = a; if (c < t1) t1 = c;
  if (t0 > t1) return Infinity;
  a = (Bd[b + 1] - oy) * iy; c = (Bd[b + 4] - oy) * iy;
  if (a > c) { const w = a; a = c; c = w; }
  if (a > t0) t0 = a; if (c < t1) t1 = c;
  if (t0 > t1) return Infinity;
  a = (Bd[b + 2] - oz) * iz; c = (Bd[b + 5] - oz) * iz;
  if (a > c) { const w = a; a = c; c = w; }
  if (a > t0) t0 = a; if (c < t1) t1 = c;
  return t0 <= t1 ? t0 : Infinity;
}

let STACK = new Int32Array(256);
const SCR = { t: 0 };

/**
 * Çekirdek ışın sorgusu: en yakın (ya da anyHit'te ilk) çarpan üçgen no'su, yoksa −1. Çarpma t'si SCR.t'ye yazılır.
 * side: 0 çift yüzlü, 1 yalnız ön yüz (det > 0, sağ el köşe sırası), −1 yalnız arka yüz.
 */
function castCore(B, ox, oy, oz, dx, dy, dz, tmin, tmax, anyHit, side) {
  if (!B || !B.m) return -1;
  const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  const Bd = B.bounds, L = B.left, R = B.right, S = B.start, C = B.count, O = B.order, T = B.tris;
  if (STACK.length < 2 * B.depth + 8) STACK = new Int32Array(2 * B.depth + 64);
  const st = STACK;
  let sp = 0, bt = tmax, best = -1;
  const uv = side ? new Float64Array(3) : null;
  if (boxEntry(Bd, 0, ox, oy, oz, ix, iy, iz, tmin, bt) === Infinity) return -1;
  st[sp++] = 0;
  while (sp) {
    const k = st[--sp];
    if (L[k] < 0) {
      for (let i = S[k], e = S[k] + C[k]; i < e; i++) {
        const t = O[i];
        const h = hitTriangle(T, t, ox, oy, oz, dx, dy, dz, uv);
        if (h > tmin && (h < bt || (h === bt && t < best))) {
          if (side && (side > 0 ? !(uv[2] > 0) : !(uv[2] < 0))) continue;
          bt = h; best = t;
          if (anyHit) { SCR.t = bt; return best; }
        }
      }
      continue;
    }
    // eşit t'li çarpmaları kaçırmamak için kutu sınaması bt dahil yapılır (≤)
    const a = L[k], b = R[k];
    const ta = boxEntry(Bd, a, ox, oy, oz, ix, iy, iz, tmin, bt), tb = boxEntry(Bd, b, ox, oy, oz, ix, iy, iz, tmin, bt);
    if (ta === Infinity) { if (tb !== Infinity) st[sp++] = b; }
    else if (tb === Infinity) st[sp++] = a;
    else if (ta <= tb) { st[sp++] = b; st[sp++] = a; }
    else { st[sp++] = a; st[sp++] = b; }
  }
  SCR.t = bt;
  return best;
}

/**
 * Işın (o + t·d) sorgusu. d birim olmak zorunda değildir (t, d'nin katı cinsindendir).
 * @param {object} B buildBVH çıktısı @param {number[]} o @param {number[]} d
 * @param {{tmin?:number, tmax?:number, anyHit?:boolean, side?:'double'|'front'|'back'}} opt
 * @returns {{t:number, tri:number, id:number, point:number[], u:number, v:number, normal:number[]}|null}
 */
export function raycast(B, o, d, { tmin = 1e-9, tmax = Infinity, anyHit = false, side = 'double' } = {}) {
  const sd = side === 'front' ? 1 : side === 'back' ? -1 : 0;
  const tri = castCore(B, o[0], o[1], o[2], d[0], d[1], d[2], tmin, tmax, anyHit, sd);
  if (tri < 0) return null;
  return hitInfo(B, tri, SCR.t, o, d);
}

/** Çarpma ayrıntısı (barisentrik u, v, nokta, birim geometrik normal) */
function hitInfo(B, tri, t, o, d) {
  const uv = new Float64Array(3);
  hitTriangle(B.tris, tri, o[0], o[1], o[2], d[0], d[1], d[2], uv);
  const T = B.tris, q = 9 * tri;
  const e1 = [T[q + 3] - T[q], T[q + 4] - T[q + 1], T[q + 5] - T[q + 2]], e2 = [T[q + 6] - T[q], T[q + 7] - T[q + 1], T[q + 8] - T[q + 2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return {
    t, tri, id: B.ids ? B.ids[tri] : tri, u: uv[0], v: uv[1],
    point: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], normal: [n[0] / l, n[1] / l, n[2] / l],
  };
}

/** a → b doğru parçası engelleniyor mu (uçlar hariç; radiosity.js segmentBlocked ile aynı tanım) */
export function segmentBlocked(B, a, b, { eps = 1e-7 } = {}) {
  if (!B || !B.m) return false;
  return castCore(B, a[0], a[1], a[2], b[0] - a[0], b[1] - a[1], b[2] - a[2], eps, 1 - eps, true, 0) >= 0;
}

/**
 * Toplu ışın sorgusu (işçi için). rays: Float64Array(6·k) [ox, oy, oz, dx, dy, dz]…
 * @returns {{t: Float64Array, tri: Int32Array, id: Int32Array}} çarpmayan ışında t = Infinity, tri = id = −1
 */
export function raycastBatch(B, rays, { tmin = 1e-9, tmax = Infinity, anyHit = false, side = 'double' } = {}) {
  const k = Math.floor(rays.length / 6);
  const sd = side === 'front' ? 1 : side === 'back' ? -1 : 0;
  const t = new Float64Array(k), tri = new Int32Array(k), id = new Int32Array(k);
  for (let r = 0; r < k; r++) {
    const q = 6 * r;
    const h = castCore(B, rays[q], rays[q + 1], rays[q + 2], rays[q + 3], rays[q + 4], rays[q + 5], tmin, tmax, anyHit, sd);
    if (h < 0) { t[r] = Infinity; tri[r] = -1; id[r] = -1; } else { t[r] = SCR.t; tri[r] = h; id[r] = B.ids ? B.ids[h] : h; }
  }
  return { t, tri, id };
}

/** Kaba kuvvet referansı (testler): tüm üçgenler, aynı eşitlik kuralı */
export function raycastBrute(tris, o, d, { tmin = 1e-9, tmax = Infinity } = {}) {
  const m = Math.floor(tris.length / 9);
  let bt = tmax, best = -1;
  for (let t = 0; t < m; t++) {
    const h = hitTriangle(tris, t, o[0], o[1], o[2], d[0], d[1], d[2]);
    if (h > tmin && (h < bt || (h === bt && t < best))) { bt = h; best = t; }
  }
  return best < 0 ? null : { t: bt, tri: best };
}

// ------------------------------------------------------------------ en yakın nokta

/**
 * Noktaya üçgen üzerindeki en yakın nokta (Voronoi bölgeleri: köşe, kenar, iç; barisentrik yöntem — Ericson 2005 §5.1.5
 * yaklaşımı yeniden türetildi). out = [x, y, z]; dönüş: uzaklık².
 */
export function closestOnTriangle(T, t, px, py, pz, out) {
  const q = 9 * t;
  const ax = T[q], ay = T[q + 1], az = T[q + 2];
  const abx = T[q + 3] - ax, aby = T[q + 4] - ay, abz = T[q + 5] - az;
  const acx = T[q + 6] - ax, acy = T[q + 7] - ay, acz = T[q + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const set = (x, y, z) => { out[0] = x; out[1] = y; out[2] = z; const dx = px - x, dy = py - y, dz = pz - z; return dx * dx + dy * dy + dz * dz; };
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return set(ax, ay, az); // A köşesi
  const bpx = px - T[q + 3], bpy = py - T[q + 4], bpz = pz - T[q + 5];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return set(T[q + 3], T[q + 4], T[q + 5]); // B köşesi
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return set(ax + abx * v, ay + aby * v, az + abz * v); } // AB kenarı
  const cpx = px - T[q + 6], cpy = py - T[q + 7], cpz = pz - T[q + 8];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return set(T[q + 6], T[q + 7], T[q + 8]); // C köşesi
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return set(ax + acx * w, ay + acy * w, az + acz * w); } // AC kenarı
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { // BC kenarı
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return set(T[q + 3] + (T[q + 6] - T[q + 3]) * w, T[q + 4] + (T[q + 7] - T[q + 4]) * w, T[q + 5] + (T[q + 8] - T[q + 5]) * w);
  }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; // iç bölge
  return set(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w);
}

/** Noktanın kutuya uzaklığının karesi */
function boxDist2(Bd, k, px, py, pz) {
  const b = 6 * k;
  const dx = px < Bd[b] ? Bd[b] - px : px > Bd[b + 3] ? px - Bd[b + 3] : 0;
  const dy = py < Bd[b + 1] ? Bd[b + 1] - py : py > Bd[b + 4] ? py - Bd[b + 4] : 0;
  const dz = pz < Bd[b + 2] ? Bd[b + 2] - pz : pz > Bd[b + 5] ? pz - Bd[b + 5] : 0;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Ağdaki en yakın nokta.
 * @returns {{point:number[], dist:number, tri:number, id:number}|null} maxDist içinde (sınır dahil: uzaklık ≤ maxDist) yoksa null
 */
export function closestPoint(B, p, { maxDist = Infinity } = {}) {
  if (!B || !B.m) return null;
  const Bd = B.bounds, L = B.left, R = B.right, S = B.start, C = B.count, O = B.order, T = B.tris;
  const px = p[0], py = p[1], pz = p[2];
  let best2 = maxDist === Infinity ? Infinity : maxDist * maxDist, bt = -1;
  const tmp = [0, 0, 0], bp = [0, 0, 0];
  const st = [0];
  while (st.length) {
    const k = st.pop();
    if (boxDist2(Bd, k, px, py, pz) > best2) continue;
    if (L[k] < 0) {
      for (let i = S[k], e = S[k] + C[k]; i < e; i++) {
        const t = O[i];
        const d2 = closestOnTriangle(T, t, px, py, pz, tmp);
        if (d2 < best2 || (d2 === best2 && (bt < 0 || t < bt))) { best2 = d2; bt = t; bp[0] = tmp[0]; bp[1] = tmp[1]; bp[2] = tmp[2]; }
      }
      continue;
    }
    const a = L[k], b = R[k];
    const da = boxDist2(Bd, a, px, py, pz), db = boxDist2(Bd, b, px, py, pz);
    if (da <= db) { if (db <= best2) st.push(b); if (da <= best2) st.push(a); }
    else { if (da <= best2) st.push(a); if (db <= best2) st.push(b); }
  }
  if (bt < 0) return null;
  return { point: bp, dist: Math.sqrt(best2), tri: bt, id: B.ids ? B.ids[bt] : bt };
}

/** Kaba kuvvet en yakın nokta (testler) */
export function closestPointBrute(tris, p) {
  const m = Math.floor(tris.length / 9), tmp = [0, 0, 0];
  let b2 = Infinity, bt = -1, bp = null;
  for (let t = 0; t < m; t++) { const d2 = closestOnTriangle(tris, t, p[0], p[1], p[2], tmp); if (d2 < b2) { b2 = d2; bt = t; bp = tmp.slice(); } }
  return bt < 0 ? null : { point: bp, dist: Math.sqrt(b2), tri: bt };
}

// ------------------------------------------------------------------ düzlem kesişimi (kesit / FLATSHOT / kat kesiti)

/** Düzlem için sağ el taban: u × v = n (2B izdüşüm) */
export function planeBasis(n) {
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  const N = [n[0] / l, n[1] / l, n[2] / l];
  const a = Math.abs(N[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  // u = a × N (yatay düzlemde u = x ekseni olacak biçimde N z'ye yakınsa a = x alınır: u = (a − (a·N)N)/|…|)
  const ad = a[0] * N[0] + a[1] * N[1] + a[2] * N[2];
  let u = [a[0] - ad * N[0], a[1] - ad * N[1], a[2] - ad * N[2]];
  const lu = Math.hypot(u[0], u[1], u[2]); u = [u[0] / lu, u[1] / lu, u[2] / lu];
  const v = [N[1] * u[2] - N[2] * u[1], N[2] * u[0] - N[0] * u[2], N[0] * u[1] - N[1] * u[0]];
  return { n: N, u, v };
}

/** Köşe kaynakları: aynı (tolerans içinde) köşelere aynı no (uzamsal karma, komşu hücre denetimli) */
export function weldVertices(tris, tol = 0) {
  const m = Math.floor(tris.length / 9), nv = 3 * m;
  const vid = new Int32Array(nv);
  const map = new Map();
  let next = 0;
  if (!(tol > 0)) {
    const f = new Float64Array(3), u = new Uint32Array(f.buffer);
    for (let i = 0; i < nv; i++) {
      f[0] = tris[3 * i] + 0; f[1] = tris[3 * i + 1] + 0; f[2] = tris[3 * i + 2] + 0; // −0 → +0
      const key = `${u[0]},${u[1]},${u[2]},${u[3]},${u[4]},${u[5]}`;
      let id = map.get(key);
      if (id === undefined) { id = next++; map.set(key, id); }
      vid[i] = id;
    }
    return { vid, count: next };
  }
  const reps = [];
  const inv = 1 / tol, t2 = tol * tol;
  for (let i = 0; i < nv; i++) {
    const x = tris[3 * i], y = tris[3 * i + 1], z = tris[3 * i + 2];
    const cx = Math.floor(x * inv), cy = Math.floor(y * inv), cz = Math.floor(z * inv);
    let found = -1;
    for (let a = -1; a <= 1 && found < 0; a++) for (let b = -1; b <= 1 && found < 0; b++) for (let c = -1; c <= 1 && found < 0; c++) {
      const lst = map.get(`${cx + a},${cy + b},${cz + c}`);
      if (!lst) continue;
      for (const id of lst) { const r = reps[id]; const dx = r[0] - x, dy = r[1] - y, dz = r[2] - z; if (dx * dx + dy * dy + dz * dz <= t2) { found = id; break; } }
    }
    if (found < 0) {
      found = next++; reps.push([x, y, z]);
      const key = `${cx},${cy},${cz}`;
      const lst = map.get(key); if (lst) lst.push(found); else map.set(key, [found]);
    }
    vid[i] = found;
  }
  return { vid, count: next };
}

/** Düzlem tanımını {n (birim), c} biçimine çevirir: n·x = c */
export function normalizePlane(plane) {
  const n0 = plane.normal || plane.n;
  if (!n0) throw new Error(N_('Düzlem normali gerekli'));
  const l = Math.hypot(n0[0], n0[1], n0[2]);
  if (!(l > 0)) throw new Error(N_('Düzlem normali sıfır'));
  const n = [n0[0] / l, n0[1] / l, n0[2] / l];
  let c;
  if (plane.point || plane.p) { const p = plane.point || plane.p; c = n[0] * p[0] + n[1] * p[1] + n[2] * p[2]; }
  else c = (+plane.constant || +plane.c || 0) / l;
  return { n, c };
}

/**
 * Düzlem–ağ kesişimi. Kural (simgesel pertürbasyon): düzleme uzaklığı |s| ≤ eps olan köşeler düzlemde sayılır ve "pozitif"
 * yana yazılır; kesişim, ağın {s < 0} bölgesinin sınırıdır. Böylece kapalı (2-manifold) ağda sonuç her zaman kapalı
 * çoklu çizgilerdir; düzlemde yatan yüzler ve yalnız değen (s ≥ 0 tarafta kalan) dokunmalar çizgi üretmez.
 * Kesişim noktaları kenar kimliğiyle (kaynaklı köşe no'su çifti) adlandırılır ve kanonik yönde hesaplanır: komşu üçgenler
 * bit düzeyinde aynı noktayı üretir.
 * @param {object} B buildBVH çıktısı
 * @param {{normal:number[], point?:number[], constant?:number}} plane
 * @param {{eps?:number, weldTol?:number}} o
 * @returns {{segments: Float64Array, polylines: {points:number[][], closed:boolean, ids:number[]}[], closed:number, open:number,
 *            basis: {n,u,v}, toPlane2D: Function}}
 */
export function intersectPlane(B, plane, { eps = -1, weldTol = 0 } = {}) {
  const { n, c } = normalizePlane(plane);
  const basis = planeBasis(n);
  const empty = { segments: new Float64Array(0), polylines: [], closed: 0, open: 0, basis, toPlane2D: (P) => toPlane2D(P, basis, c) };
  if (!B || !B.m) return empty;
  const E = eps >= 0 ? eps : Math.max(1e-12, B.pad * 1e-3);
  const T = B.tris;
  const W = weldTol > 0 ? weldVertices(T, weldTol) : (B._weld || (B._weld = weldVertices(T)));
  const vid = W.vid;
  // aday üçgenler (kutusu düzlemi kesen yapraklar)
  const Bd = B.bounds, Lc = B.left, Rc = B.right, S = B.start, C = B.count, O = B.order;
  const cand = [];
  const st = [0];
  while (st.length) {
    const k = st.pop(), b = 6 * k;
    // kutunun düzleme göre en küçük / en büyük işaretli uzaklığı
    let lo = -c, hi = -c;
    for (let a = 0; a < 3; a++) { const p = n[a] * Bd[b + a], q = n[a] * Bd[b + 3 + a]; lo += Math.min(p, q); hi += Math.max(p, q); }
    if (lo > E || hi < -E) continue; // tamamen bir yanda
    if (Lc[k] < 0) { for (let i = S[k], e = S[k] + C[k]; i < e; i++) cand.push(O[i]); } else st.push(Lc[k], Rc[k]);
  }
  cand.sort((a, b) => a - b);
  const sd = (vi) => { const s = n[0] * T[3 * vi] + n[1] * T[3 * vi + 1] + n[2] * T[3 * vi + 2] - c; return Math.abs(s) <= E ? 0 : s; };
  const pts = new Map(); // anahtar → [x, y, z]
  const segA = [], segB = [], segIds = [];
  const pointKey = (ia, ib, sa, sb) => {
    // ia negatif tarafta (sa < 0), ib pozitif/düzlemde (sb ≥ 0)
    const A = vid[ia], Bv = vid[ib];
    if (sb === 0) {
      const key = `v${Bv}`;
      if (!pts.has(key)) pts.set(key, [T[3 * ib], T[3 * ib + 1], T[3 * ib + 2]]);
      return key;
    }
    const lo = A < Bv ? A : Bv, hiK = A < Bv ? Bv : A;
    const key = `e${lo}_${hiK}`;
    if (!pts.has(key)) {
      // kanonik yön: küçük no'lu köşeden büyüğe
      const [i0, s0, i1, s1] = A < Bv ? [ia, sa, ib, sb] : [ib, sb, ia, sa];
      const t = s0 / (s0 - s1);
      pts.set(key, [T[3 * i0] + (T[3 * i1] - T[3 * i0]) * t, T[3 * i0 + 1] + (T[3 * i1 + 1] - T[3 * i0 + 1]) * t, T[3 * i0 + 2] + (T[3 * i1 + 2] - T[3 * i0 + 2]) * t]);
    }
    return key;
  };
  for (const t of cand) {
    const i0 = 3 * t, s = [sd(i0), sd(i0 + 1), sd(i0 + 2)];
    let neg = 0;
    for (let a = 0; a < 3; a++) if (s[a] < 0) neg++;
    if (neg === 0 || neg === 3) continue;
    const keys = [];
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3;
      const na = s[a] < 0, nb = s[b] < 0;
      if (na === nb) continue;
      keys.push(na ? pointKey(i0 + a, i0 + b, s[a], s[b]) : pointKey(i0 + b, i0 + a, s[b], s[a]));
    }
    if (keys.length !== 2 || keys[0] === keys[1]) continue;
    segA.push(keys[0]); segB.push(keys[1]); segIds.push(B.ids ? B.ids[t] : t);
  }
  // çift (yinelenen) kenarları ayıkla: düzlemsel olmayan değme durumlarında aynı parça iki kez gelebilir
  const seen = new Set();
  const adj = new Map();
  const segs = [];
  for (let k = 0; k < segA.length; k++) {
    const a = segA[k], b = segB[k];
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const id = segs.length;
    segs.push([a, b, segIds[k]]);
    (adj.get(a) || adj.set(a, []).get(a)).push(id);
    (adj.get(b) || adj.set(b, []).get(b)).push(id);
  }
  const used = new Uint8Array(segs.length);
  const polylines = [];
  const walk = (startKey, firstSeg) => {
    const keys = [startKey], ids = [];
    let cur = startKey, sId = firstSeg;
    while (sId >= 0 && !used[sId]) {
      used[sId] = 1;
      const [a, b, owner] = segs[sId];
      ids.push(owner);
      cur = a === cur ? b : a;
      keys.push(cur);
      if (cur === startKey) break;
      sId = -1;
      for (const s2 of adj.get(cur)) if (!used[s2]) { sId = s2; break; }
    }
    return { keys, ids };
  };
  // önce açık uçlar (derece 1), sonra halkalar
  const nodes = [...adj.keys()].sort();
  for (const key of nodes) {
    const lst = adj.get(key);
    if (lst.length % 2 === 1) for (const s0 of lst) if (!used[s0]) { const w = walk(key, s0); polylines.push(finish(w, false)); }
  }
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    const w = walk(segs[s0][0], s0);
    polylines.push(finish(w, w.keys.length > 2 && w.keys[0] === w.keys[w.keys.length - 1]));
  }
  function finish(w, closed) {
    const ks = closed ? w.keys.slice(0, -1) : w.keys;
    return { points: ks.map((k) => pts.get(k).slice()), closed, ids: w.ids };
  }
  const segments = new Float64Array(6 * segs.length);
  segs.forEach(([a, b], k) => { const p = pts.get(a), q = pts.get(b); segments.set(p, 6 * k); segments.set(q, 6 * k + 3); });
  let closed = 0;
  for (const p of polylines) if (p.closed) closed++;
  return { segments, polylines, closed, open: polylines.length - closed, basis, toPlane2D: (P) => toPlane2D(P, basis, c) };
}

/** 3B noktaları düzlem tabanına (u, v) izdüşürür: düz dizi [u0, v0, u1, v1 …] */
export function toPlane2D(points, basis, c = 0) {
  const { u, v, n } = basis;
  const o = [n[0] * c, n[1] * c, n[2] * c];
  const out = [];
  for (const p of points) {
    const x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2];
    out.push(x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]);
  }
  return out;
}

/** Düz 2B halkanın işaretli alanı (pozitif: saat yönü tersi) */
export function ringArea2D(flat) {
  let s = 0;
  const k = flat.length / 2, ox = flat[0], oy = flat[1]; // ilk köşeye göre (harita koordinatı)
  for (let i = 0; i < k; i++) { const j = (i + 1) % k; s += (flat[2 * i] - ox) * (flat[2 * j + 1] - oy) - (flat[2 * j] - ox) * (flat[2 * i + 1] - oy); }
  return s / 2;
}

// ------------------------------------------------------------------ özet

/** BVH istatistikleri (tanı) */
export function bvhStats(B) {
  if (!B || !B.m) return { triangles: 0, nodes: 0, leaves: 0, depth: 0, maxLeaf: 0, bytes: 0 };
  let leaves = 0, maxLeaf = 0;
  for (let k = 0; k < B.nodes; k++) if (B.left[k] < 0) { leaves++; if (B.count[k] > maxLeaf) maxLeaf = B.count[k]; }
  const bytes = bvhTransferables(B).reduce((s, b) => s + b.byteLength, 0);
  return { triangles: B.m, nodes: B.nodes, leaves, depth: B.depth, maxLeaf, bytes };
}

// ------------------------------------------------------------------ arka uç kaydı

const BACKENDS = new Map();
/**
 * Dış BVH arka ucu kaydı (ör. ileride three-mesh-bvh sarmalayıcısı). impl: {build(positions, o) → B', raycast(B', o, d, opt),
 * closestPoint?, intersectPlane?}. Varsayılan yerleşik uygulamadır; kayıt yalnız createBVH'yi etkiler.
 */
export function registerBackend(name, impl) { BACKENDS.set(String(name), impl); return () => BACKENDS.delete(String(name)); }
export function backends() { return ['native', ...BACKENDS.keys()]; }
/** Arka uç seçerek kurulum (bilinmeyen ad → yerleşik) */
export function createBVH(positions, o = {}) {
  const be = o.backend && BACKENDS.get(o.backend);
  if (be) { const b = be.build(positions, o); return { kind: 'backend', backend: o.backend, impl: be, b }; }
  return buildBVH(positions, o);
}
