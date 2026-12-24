// Radyozite Aşama A (Dalga 2d-L9): oda yamalarında dolaylı aydınlık düzeyi — ilerlemeli iyileştirme (progressive refinement),
// analitik dikdörtgen biçim çarpanları, nokta–çokgen biçim çarpanı + ışın örneklemeli görünürlük (kendi BVH'miz), hesap
// noktalarında final gather. Saf mantık: DOM, three.js ve dış bağımlılık yok. İşçi: src/light/radiosity.worker.js; UI:
// src/ext/radiosity.js. Belge: docs/features/radiosity.md
//
// Model (birim: metre, dünya koordinatı; yamalar src/light/room.js toPatches çıktısı):
//   Lambert yüzeyler. Yama i: alan A_i, yansıtma ρ_i, doğrudan aydınlık düzeyi E_dir,i (src/light/illum.js, yama merkezinde,
//   yüzey normali yönünde, engellerle görünürlük), çıkış yoğunluğu (exitance) M_i [lm/m²], parıltı L_i = M_i / π [cd/m²].
//     M_i = ρ_i · (E_dir,i + E_ind,i),   E_ind,i = Σ_j F_ij · M_j          (karşılıklılık: A_i·F_ij = A_j·F_ji)
//   F_ij: i'den çıkan ışık akısının j'ye ulaşan kesri (biçim çarpanı, view/form factor). Kapalı odada Σ_j F_ij = 1 (kapalılık
//   kuralı); seçenekle (enclosure) her satır bu kurala ölçeklenir → enerji korunumu yuvarlama düzeyinde sağlanır.
//
// İlerlemeli iyileştirme (Cohen, Chen, Wallace, Greenberg 1988): en büyük ateşlenmemiş akıya (A_i·ΔM_i) sahip yama ateşlenir:
//     her j için  ΔE_j = ΔM_i · A_i · F_ij / A_j,  E_ind,j += ΔE_j,  M_j += ρ_j·ΔE_j,  ΔM_j += ρ_j·ΔE_j;  ΔM_i = 0.
//   Durma: ateşlenmemiş toplam akı < ε · ilk yansıyan akı (varsayılan ε = 0,001 → %0,1). Kalan akı "ortam terimi" ile
//   (Cohen ve diğ. 1988) düzgün dağıtılır: E_amb = Σ A·ΔM / (A_top · (1 − ρ̄)), ρ̄ = alan ağırlıklı ortalama yansıtma.
//   Kontrol grupları birlikte (vektör olarak) çözülür: aynı biçim çarpanı satırı tüm gruplara uygulanır; sahne sonucu
//   doğrusal toplamdır E = Σ_g k_g · E_g (kaynak terimine göre doğrusal).
//
// Biçim çarpanları:
//   (a) Analitik (Aşama A, kutu oda): iki dikdörtgen yama paralel (karşılıklı) ya da dik ve kenarları ortak eksenlere hizalı
//       ise köşe toplamı bağıntıları (Howell katalogu C-11 / C-14'ün genel ötelenmiş biçimi; Gross ve diğ. 1981, Ehlert ve
//       Smith 1993): F_12 = 1/A_1 · Σ_{i,j,k,l ∈ {1,2}} (−1)^(i+j+k+l) · G(…)
//         paralel (aralık z):   G(x, y) = 1/(2π) · [ x·√(y²+z²)·atan(x/√(y²+z²)) + y·√(x²+z²)·atan(y/√(x²+z²)) − z²/2·ln(x²+y²+z²) ]
//                                x = ξ_k − x_i, y = η_l − y_j
//         dik (ortak eksen y):  G = 1/(2π) · [ (y−η)·r·atan((y−η)/r) − ¼·(r² − (y−η)²)·ln(r² + (y−η)²) ],  r² = x² + ξ²
//                                x: 1. yamanın kesişim doğrusuna uzaklığı, ξ: 2. yamanınki, η: 2. yamanın doğru boyunca konumu
//   (b) Genel (çokgen yamalar, döndürülmüş oda, eğik yüzey): alıcı noktadan çokgene nokta–çokgen biçim çarpanı (Lambert'in
//       kontur integrali, Nusselt benzeşimi): F_dA→A = 1/(2π) · Σ_k θ_k · n̂·(R_k × R_k+1)/|R_k × R_k+1|; çokgen önce alıcının
//       yarım uzayına kırpılır. Yakın yamalarda alıcı alt noktalarda ortalanır. Engel ya da içbükey oda varsa görünürlük, iki
//       yamanın alt noktaları arasındaki ışınların engellenmeyen kesridir (BVH + Möller–Trumbore ışın–üçgen testi).
//
// Final gather (hesap noktası p, yüzey normali n): kosinüs ağırlıklı yarım küre örneklemesinde
//     E_ind(p) = π · ortalama(L) = ortalama(M_çarpılan yama)              (Lambert yüzeylerden gelen parıltı)
//   Diğer ölçü türlerinde (Ez, Esz, Ehs, E_göz) tüm küre düzgün örneklenir: E = 4π · ortalama(L · f(ω)), f illum.js nokta kaynak
//   ölçü çarpanıyla aynıdır (Ez: sin ε / π …). Örnekler katmanlı (stratified) ve tohumlu (tekrarlanabilir). 'exact' yöntemi
//   normal türü ölçülerde Σ_j M_j·F_p→j (nokta–çokgen, görünürlükle) toplamını kullanır.
//
// Doğrulama (tests/radiosity*.test.js; docs/features/radiosity.md): analitik biçim çarpanları (Howell C-11 / C-14), kapalı kutuda
// kapalılık Σ F = 1, düzgün ρ'lu kapalı kutuda integral küre (integrating sphere / cavity) sonucu E_ind = ρ·E/(1 − ρ) ve
// alan ortalaması E_ind = Φ·ρ / (A·(1 − ρ)), lümen yöntemi (src/lighting.js) / UF yaklaşığı (src/light/room.js) ile kutu oda
// karşılaştırması. CIE 171:2006 test durumları belgede planlanmıştır (CIE verisi kopyalanmaz).
import { toPatches, occluder, isConvex, triangulate, walls, pointInRing, signedArea } from './room.js';
import { illuminanceAt, measureSpec } from './illum.js';
import { surfaceGrid, surfaceMeasure, surfaceStats, loopsArea, horizontalSurface } from './calcsurf.js';
import { hashStr, encodeF32, decodeF32 } from './scenes.js';
import { buildBVH as buildSharedBVH, raycast as sharedRaycast } from '../geom/bvh.js';
import { N_, t } from '../i18n.js';

const PI = Math.PI, TWO_PI = 2 * Math.PI;

/** Varsayılan çözüm seçenekleri */
export const RADIOSITY_DEFAULTS = Object.freeze({
  maxSize: 0, // yama kenarı [m]; 0 → otomatik: min(0,25, d/20), yama sayısı maxPatches'i aşmayacak şekilde büyütülür
  maxPatches: 2500,
  eps: 1e-3, // durma ölçütü: ateşlenmemiş akı / ilk yansıyan akı
  maxShots: 0, // 0 → 40·N
  enclosure: true, // satırları kapalılık kuralına (Σ F = 1) ölçekle
  ambient: true, // kalan ateşlenmemiş akıyı ortam terimiyle dağıt
  analytic: true, // uygun dikdörtgen çiftlerinde analitik biçim çarpanı
  rays: 256, // final gather ışın sayısı (nokta başına)
  gather: 'mc', // 'mc' kosinüs ağırlıklı örnekleme | 'exact' nokta–çokgen toplamı (yalnız normal türü ölçüler)
  seed: 12345,
  cacheFloats: 8e6, // biçim çarpanı satır önbelleği (Float32 eleman sayısı)
  visRays: 4, // engel varken yama çifti başına görünürlük ışını
  bvh: 'own', // 'own' bu dosyanın BVH'si | 'shared' ortak BVH (src/geom/bvh.js; aynı ışın testi, sonuç aynı)
});

// ------------------------------------------------------------------ küçük vektör yardımcıları

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const norm = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** Birim n için dik iki eksen (sağ el: t × b = n) */
export function onb(n) {
  const a = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t = norm(cross(a, n));
  const b = cross(n, t);
  return { t, b };
}

/** Tohumlu sözde rastgele sayı üreteci (mulberry32) → [0, 1) */
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ analitik biçim çarpanları

function Gpar(x, y, z) {
  const z2 = z * z;
  const sy = Math.sqrt(y * y + z2), sx = Math.sqrt(x * x + z2);
  let v = 0;
  if (sy > 0) v += x * sy * Math.atan(x / sy);
  if (sx > 0) v += y * sx * Math.atan(y / sx);
  const s = x * x + y * y + z2;
  if (s > 0) v -= 0.5 * z2 * Math.log(s);
  return v / TWO_PI;
}

/**
 * Paralel, karşılıklı iki eksen hizalı dikdörtgen arası biçim çarpanı F_12 (1: x1..x2 × y1..y2, z = 0; 2: ξ1..ξ2 × η1..η2,
 * z = c). Köşe toplamı bağıntısı (Howell C-11'in ötelenmiş genel biçimi).
 */
export function ffParallel(x1, x2, y1, y2, xi1, xi2, e1, e2, c) {
  const A1 = (x2 - x1) * (y2 - y1);
  if (!(A1 > 0) || !(xi2 > xi1) || !(e2 > e1)) return 0;
  if (!(c > 0)) return 0;
  const X = [x1, x2], Y = [y1, y2], XI = [xi1, xi2], E = [e1, e2];
  let s = 0;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) for (let l = 0; l < 2; l++) {
    s += ((i + j + k + l) & 1 ? -1 : 1) * Gpar(XI[k] - X[i], E[l] - Y[j], c);
  }
  return Math.max(0, s / A1);
}

function Gperp(x, y, eta, xi) {
  const r2 = x * x + xi * xi, d = y - eta, r = Math.sqrt(r2);
  let v = 0;
  if (r > 0) v += d * r * Math.atan(d / r);
  const s = r2 + d * d;
  if (s > 0) v -= 0.25 * (r2 - d * d) * Math.log(s);
  return v / TWO_PI;
}

/**
 * Dik iki dikdörtgen arası biçim çarpanı F_12. Ortak eksen y (kesişim doğrusu boyunca). 1: kesişim doğrusuna uzaklık
 * x1..x2 (≥ 0), doğru boyunca y1..y2; 2: doğruya uzaklık ξ1..ξ2 (≥ 0), doğru boyunca η1..η2. (Howell C-14 genel biçimi.)
 */
export function ffPerpendicular(x1, x2, y1, y2, xi1, xi2, e1, e2) {
  const A1 = (x2 - x1) * (y2 - y1);
  if (!(A1 > 0) || !(xi2 > xi1) || !(e2 > e1)) return 0;
  const X = [x1, x2], Y = [y1, y2], XI = [xi1, xi2], E = [e1, e2];
  let s = 0;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) for (let l = 0; l < 2; l++) {
    s += ((i + j + k + l) & 1 ? -1 : 1) * Gperp(X[i], Y[j], E[l], XI[k]);
  }
  return Math.max(0, s / A1);
}

/** Eşit, karşı karşıya iki dikdörtgen (a × b, aralık c) — Howell C-11 kapalı biçimi (ffParallel ile aynı sonucu verir) */
export function ffParallelEqual(a, b, c) {
  if (!(a > 0 && b > 0)) return 0;
  if (!(c > 0)) return 1;
  const X = a / c, Y = b / c, X2 = X * X, Y2 = Y * Y, s1 = Math.sqrt(1 + Y2), s2 = Math.sqrt(1 + X2);
  return (2 / (PI * X * Y)) * (0.5 * Math.log(((1 + X2) * (1 + Y2)) / (1 + X2 + Y2)) + X * s1 * Math.atan(X / s1) + Y * s2 * Math.atan(Y / s2) - X * Math.atan(X) - Y * Math.atan(Y));
}

/** Ortak kenarlı dik iki dikdörtgen (genişlik w ve h, ortak kenar l) — Howell C-14 kapalı biçimi (F: w yüzeyinden h'ye) */
export function ffPerpCommonEdge(w, h, l) {
  if (!(w > 0 && h > 0 && l > 0)) return 0;
  const H = h / l, W = w / l, H2 = H * H, W2 = W * W, HW = Math.sqrt(H2 + W2);
  const t = Math.log((((1 + W2) * (1 + H2)) / (1 + W2 + H2)) * Math.pow((W2 * (1 + W2 + H2)) / ((1 + W2) * (W2 + H2)), W2) * Math.pow((H2 * (1 + H2 + W2)) / ((1 + H2) * (H2 + W2)), H2));
  return (1 / (PI * W)) * (W * Math.atan(1 / W) + H * Math.atan(1 / H) - HW * Math.atan(1 / HW) + 0.25 * t);
}

// ------------------------------------------------------------------ nokta – çokgen biçim çarpanı

/** Çokgeni (köşe listesi [[x,y,z]…]) n·(x − p) ≥ 0 yarım uzayına kırpar (Sutherland–Hodgman) */
export function clipPolygonPlane(V, p, n, eps = 1e-12) {
  const out = [];
  const m = V.length;
  for (let k = 0; k < m; k++) {
    const a = V[k], b = V[(k + 1) % m];
    const da = (a[0] - p[0]) * n[0] + (a[1] - p[1]) * n[1] + (a[2] - p[2]) * n[2];
    const db = (b[0] - p[0]) * n[0] + (b[1] - p[1]) * n[1] + (b[2] - p[2]) * n[2];
    const ia = da >= eps, ib = db >= eps;
    if (ia) out.push(a);
    if (ia !== ib) {
      const t = (eps - da) / (db - da);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

/**
 * Diferansiyel alandan (nokta p, birim normal n) düzlemsel çokgene biçim çarpanı F_dA→A (görünürlük hariç). Çokgen önce
 * p'nin ön yarım uzayına kırpılır. Lambert kontur integrali.
 */
export function pointPolygonFF(p, n, V) {
  const C = clipPolygonPlane(V, p, n);
  if (C.length < 3) return 0;
  let s = 0;
  const m = C.length;
  for (let k = 0; k < m; k++) {
    const a = C[k], b = C[(k + 1) % m];
    const ax = a[0] - p[0], ay = a[1] - p[1], az = a[2] - p[2];
    const bx = b[0] - p[0], by = b[1] - p[1], bz = b[2] - p[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const lc = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (lc < 1e-15) continue;
    const th = Math.atan2(lc, ax * bx + ay * by + az * bz);
    s += (th * (cx * n[0] + cy * n[1] + cz * n[2])) / lc;
  }
  return Math.min(1, Math.abs(s) / TWO_PI);
}

// ------------------------------------------------------------------ BVH (sınırlayıcı kutu ağacı) ve ışın testleri

/**
 * Üçgen kümesi için BVH. tris: Float64Array (9·m: üç köşe xyz), ids: Int32Array (m; üçgenin sahibi, ör. yama no).
 * Düğüm başına en çok 4 üçgen; en uzun eksende ortanca bölme.
 */
export function buildBVH(tris, ids = null) {
  const m = Math.floor(tris.length / 9);
  const order = new Int32Array(m);
  const cen = new Float64Array(3 * m);
  for (let i = 0; i < m; i++) {
    order[i] = i;
    for (let a = 0; a < 3; a++) cen[3 * i + a] = (tris[9 * i + a] + tris[9 * i + 3 + a] + tris[9 * i + 6 + a]) / 3;
  }
  const bmin = [], bmax = [], left = [], right = [], start = [], count = [];
  const box = (s, e) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let k = s; k < e; k++) {
      const t = order[k];
      for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) {
        const c = tris[9 * t + 3 * v + a];
        if (c < lo[a]) lo[a] = c; if (c > hi[a]) hi[a] = c;
      }
    }
    return [lo, hi];
  };
  const build = (s, e) => {
    const id = left.length;
    const [lo, hi] = box(s, e);
    bmin.push(lo[0] - 1e-9, lo[1] - 1e-9, lo[2] - 1e-9); bmax.push(hi[0] + 1e-9, hi[1] + 1e-9, hi[2] + 1e-9);
    left.push(-1); right.push(-1); start.push(s); count.push(e - s);
    if (e - s <= 4) return id;
    let ax = 0;
    const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    if (ext[1] > ext[ax]) ax = 1; if (ext[2] > ext[ax]) ax = 2;
    const part = Array.from(order.subarray(s, e)).sort((p, q) => cen[3 * p + ax] - cen[3 * q + ax]);
    order.set(part, s);
    const mid = (s + e) >> 1;
    count[id] = 0;
    left[id] = build(s, mid);
    right[id] = build(mid, e);
    return id;
  };
  if (m > 0) build(0, m);
  return {
    tris, ids: ids || null, order, m,
    bmin: Float64Array.from(bmin), bmax: Float64Array.from(bmax),
    left: Int32Array.from(left), right: Int32Array.from(right), start: Int32Array.from(start), count: Int32Array.from(count),
  };
}

/** Işın–kutu kesişimi [tmin, tmax] içinde mi (eğik ışın, ters yön önceden hesaplı) */
function hitBox(B, nd, ox, oy, oz, ix, iy, iz, tmin, tmax) {
  let t0 = tmin, t1 = tmax;
  let a = (B.bmin[3 * nd] - ox) * ix, b = (B.bmax[3 * nd] - ox) * ix;
  if (a > b) { const c = a; a = b; b = c; }
  if (a > t0) t0 = a; if (b < t1) t1 = b;
  if (t0 > t1) return false;
  a = (B.bmin[3 * nd + 1] - oy) * iy; b = (B.bmax[3 * nd + 1] - oy) * iy;
  if (a > b) { const c = a; a = b; b = c; }
  if (a > t0) t0 = a; if (b < t1) t1 = b;
  if (t0 > t1) return false;
  a = (B.bmin[3 * nd + 2] - oz) * iz; b = (B.bmax[3 * nd + 2] - oz) * iz;
  if (a > b) { const c = a; a = b; b = c; }
  if (a > t0) t0 = a; if (b < t1) t1 = b;
  return t0 <= t1;
}

/** Möller–Trumbore (çift yüzlü): t ya da −1 */
function hitTri(T, t, ox, oy, oz, dx, dy, dz) {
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
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

/**
 * Işın (o + t·d) en yakın çarpma: {t, tri, id} ya da null. tmin < t < tmax. anyHit: ilk çarpmada dön (gölge testi).
 */
export function bvhRaycast(B, o, d, { tmin = 1e-9, tmax = Infinity, anyHit = false } = {}) {
  if (!B || !B.m) return null;
  if (B.kind === 'vcbvh') { // ortak BVH (src/geom/bvh.js)
    const h = sharedRaycast(B, o, d, { tmin, tmax, anyHit });
    return h ? { t: h.t, tri: h.tri, id: h.id } : null;
  }
  const ix = 1 / d[0], iy = 1 / d[1], iz = 1 / d[2];
  const stack = [0];
  let best = null, bt = tmax;
  while (stack.length) {
    const nd = stack.pop();
    if (!hitBox(B, nd, o[0], o[1], o[2], ix, iy, iz, tmin, bt)) continue;
    if (B.left[nd] < 0) {
      for (let k = B.start[nd], e = B.start[nd] + B.count[nd]; k < e; k++) {
        const t = B.order[k];
        const h = hitTri(B.tris, t, o[0], o[1], o[2], d[0], d[1], d[2]);
        if (h > tmin && h < bt) {
          bt = h; best = { t: h, tri: t, id: B.ids ? B.ids[t] : t };
          if (anyHit) return best;
        }
      }
    } else { stack.push(B.left[nd], B.right[nd]); }
  }
  return best;
}

/** a → b doğru parçası engelleniyor mu (uçlar hariç) */
export function segmentBlocked(B, a, b) {
  if (!B || !B.m) return false;
  return !!bvhRaycast(B, a, [b[0] - a[0], b[1] - a[1], b[2] - a[2]], { tmin: 1e-7, tmax: 1 - 1e-7, anyHit: true });
}

/**
 * Engel / yama BVH'si kurar: mode 'shared' → ortak BVH (src/geom/bvh.js, SAH), aksi halde bu dosyanın ortanca bölmeli
 * BVH'si. İkisi de aynı Möller–Trumbore testini kullanır; bvhRaycast / segmentBlocked her ikisini kabul eder.
 */
export function makeBVH(tris, ids = null, mode = 'own') {
  return mode === 'shared' ? buildSharedBVH(tris, { ids }) : buildBVH(tris, ids);
}

/** Düzlemsel çokgeni (köşe listesi, normal n) üçgenlere böler: düz dizi [x,y,z × 3]… */
export function polygonTriangles(V, n) {
  if (V.length < 3) return [];
  if (V.length === 3) return [V[0], V[1], V[2]];
  const { t, b } = onb(n);
  const flat = [];
  for (const v of V) flat.push(dot(v, t), dot(v, b));
  let idx = triangulate(flat);
  if (!idx.length) { idx = []; for (let k = 1; k + 1 < V.length; k++) idx.push(0, k, k + 1); }
  return idx.map((i) => V[i]);
}

// ------------------------------------------------------------------ yamalar

const KIND_CODES = ['floor', 'ceiling', 'wall', 'opening', 'obstacle', 'other'];

/**
 * Yamaları sıkıştırılmış biçime çevirir (işçiye aktarılabilir tipli diziler).
 * @param {object[]} patches room.toPatches(...).patches ya da {center, normal, area, rho, verts, kind?, surf?}[]
 */
export function packPatches(patches) {
  const n = patches.length;
  const center = new Float64Array(3 * n), normal = new Float64Array(3 * n), area = new Float64Array(n), rho = new Float64Array(n);
  const kind = new Uint8Array(n), vOff = new Int32Array(n + 1);
  const surf = new Array(n);
  let nv = 0;
  for (const p of patches) nv += p.verts.length;
  const verts = new Float64Array(3 * nv);
  let k = 0;
  patches.forEach((p, i) => {
    const nn = norm(p.normal);
    for (let a = 0; a < 3; a++) { center[3 * i + a] = p.center[a]; normal[3 * i + a] = nn[a]; }
    area[i] = p.area; rho[i] = Math.max(0, Math.min(0.999, +p.rho || 0));
    const kc = KIND_CODES.indexOf(p.kind);
    kind[i] = kc >= 0 ? kc : KIND_CODES.length - 1;
    surf[i] = p.surf || p.kind || '';
    vOff[i] = k;
    for (const v of p.verts) { verts[3 * k] = v[0]; verts[3 * k + 1] = v[1]; verts[3 * k + 2] = v[2]; k++; }
  });
  vOff[n] = k;
  return { n, center, normal, area, rho, kind, surf, vOff, verts };
}

const kindName = (c) => KIND_CODES[c] || 'other';

/** Yama köşeleri [[x,y,z]…] */
function vertsOf(P, i) {
  const out = [];
  for (let k = P.vOff[i]; k < P.vOff[i + 1]; k++) out.push([P.verts[3 * k], P.verts[3 * k + 1], P.verts[3 * k + 2]]);
  return out;
}

/** Dikdörtgen yama bilgisi {o, a, b, la, lb} ya da null */
function rectInfo(V) {
  if (V.length !== 4) return null;
  const e1 = sub(V[1], V[0]), e3 = sub(V[3], V[0]);
  const l1 = len(e1), l3 = len(e3);
  if (!(l1 > 1e-12 && l3 > 1e-12)) return null;
  if (Math.abs(dot(e1, e3)) > 1e-9 * l1 * l3) return null;
  const v2 = add(V[0], add(e1, e3));
  if (len(sub(v2, V[2])) > 1e-9 * (l1 + l3)) return null;
  return { o: V[0], a: scale(e1, 1 / l1), b: scale(e3, 1 / l3), la: l1, lb: l3, corners: V };
}

const parallelAxes = (u, v) => Math.abs(Math.abs(dot(u, v)) - 1) < 1e-9;

/** İki köşe kümesinin bir eksen üzerindeki izdüşüm aralığı */
function range(V, ax, off = 0) {
  let lo = Infinity, hi = -Infinity;
  for (const v of V) { const s = dot(v, ax) - off; if (s < lo) lo = s; if (s > hi) hi = s; }
  return [lo, hi];
}

/**
 * Analitik dikdörtgen biçim çarpanı F_ij (i'den j'ye), uygulanamıyorsa null. ni, nj yama normalleri (ön yüz yönü).
 */
export function rectPairFF(Ri, ni, Rj, nj) {
  if (!Ri || !Rj) return null;
  const c = dot(ni, nj);
  if (Math.abs(c + 1) < 1e-9) { // paralel, karşılıklı
    const z = dot(sub(Rj.o, Ri.o), ni);
    if (!(z > 1e-12)) return 0;
    if (!(parallelAxes(Ri.a, Rj.a) || parallelAxes(Ri.a, Rj.b))) return null;
    const X = Ri.a, Y = cross(ni, X);
    const [x1, x2] = range(Ri.corners, X), [y1, y2] = range(Ri.corners, Y);
    const [k1, k2] = range(Rj.corners, X), [e1, e2] = range(Rj.corners, Y);
    return ffParallel(x1, x2, y1, y2, k1, k2, e1, e2, z);
  }
  if (Math.abs(c - 1) < 1e-9) return 0; // aynı yöne bakan paralel düzlemler birbirini görmez
  if (Math.abs(c) < 1e-9) { // dik
    const Y = norm(cross(ni, nj));
    const okI = parallelAxes(Ri.a, Y) || parallelAxes(Ri.b, Y), okJ = parallelAxes(Rj.a, Y) || parallelAxes(Rj.b, Y);
    if (!okI || !okJ) return null;
    const dI = dot(Ri.o, ni), dJ = dot(Rj.o, nj);
    // i'nin kesişim doğrusuna uzaklığı nj yönünde, j'ninki ni yönünde ölçülür
    const [x1, x2] = range(Ri.corners, nj, dJ), [xi1, xi2] = range(Rj.corners, ni, dI);
    const tol = 1e-9;
    if (x2 <= tol || xi2 <= tol) return 0; // biri ötekinin arkasında
    if (x1 < -tol || xi1 < -tol) return null; // düzlemi kesiyor: genel yönteme bırak
    const [y1, y2] = range(Ri.corners, Y), [e1, e2] = range(Rj.corners, Y);
    return ffPerpendicular(Math.max(0, x1), x2, y1, y2, Math.max(0, xi1), xi2, e1, e2);
  }
  return null;
}

/** Yama alt noktaları (alan ortalaması için): dikdörtgende k×k hücre merkezi, çokgende merkez + (merkez+köşe)/2 */
function subPoints(c, V, R, k) {
  if (k <= 1) return [c];
  if (R) {
    const out = [];
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) out.push(add(R.o, add(scale(R.a, (R.la * (i + 0.5)) / k), scale(R.b, (R.lb * (j + 0.5)) / k))));
    return out;
  }
  return [c, ...V.map((v) => scale(add(c, v), 0.5))];
}

// ------------------------------------------------------------------ engeller (görünürlük)

/**
 * Odanın engelleyici üçgenleri: engel prizmaları (üst, alt, yanlar) ve içbükey odada duvarlar.
 * @returns {{tris: Float64Array, m: number}}
 */
export function occluderTriangles(room) {
  const out = [];
  const push3 = (a, b, c) => out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const zF = room.zF || 0;
  for (const b of room.obstacles || []) {
    const r = b.ring, n = r.length / 2;
    const zb = zF + b.z0, zt = zF + b.z0 + b.h;
    const idx = triangulate(r);
    for (let k = 0; k < idx.length; k += 3) {
      const P = (i, z) => [r[2 * idx[k + i]], r[2 * idx[k + i] + 1], z];
      push3(P(0, zt), P(1, zt), P(2, zt));
      push3(P(0, zb), P(1, zb), P(2, zb));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a0 = [r[2 * i], r[2 * i + 1], zb], a1 = [r[2 * j], r[2 * j + 1], zb], b1 = [r[2 * j], r[2 * j + 1], zt], b0 = [r[2 * i], r[2 * i + 1], zt];
      push3(a0, a1, b1); push3(a0, b1, b0);
    }
  }
  if (!isConvex(room.ring)) {
    const zC = zF + room.H;
    for (const w of walls(room)) {
      const a0 = [w.p0[0], w.p0[1], zF], a1 = [w.p1[0], w.p1[1], zF], b1 = [w.p1[0], w.p1[1], zC], b0 = [w.p0[0], w.p0[1], zC];
      push3(a0, a1, b1); push3(a0, b1, b0);
    }
  }
  return { tris: Float64Array.from(out), m: out.length / 9 };
}

// ------------------------------------------------------------------ biçim çarpanı motoru

/**
 * Biçim çarpanı satır üreticisi. row(i) → Float32Array(N): i'den çıkan akının her j'ye ulaşan kesri F_ij (kapalılık
 * ölçeklemesi seçenekle). Ham satırlar karşılıklılıkla (A_i·F_ij = A_j·F_ji) önbellekten tamamlanır.
 */
export function createFormFactors(P, { occluders = null, analytic = true, enclosure = true, cacheFloats = RADIOSITY_DEFAULTS.cacheFloats, visRays = 4, bvh = 'own' } = {}) {
  const N = P.n;
  const V = [], R = [], C = [], Nn = [], size = [];
  for (let i = 0; i < N; i++) {
    V.push(vertsOf(P, i));
    R.push(rectInfo(V[i]));
    C.push([P.center[3 * i], P.center[3 * i + 1], P.center[3 * i + 2]]);
    Nn.push([P.normal[3 * i], P.normal[3 * i + 1], P.normal[3 * i + 2]]);
    size.push(Math.sqrt(P.area[i]));
  }
  const occ = occluders && occluders.m ? makeBVH(occluders.tris, null, bvh) : null;
  const visPts = new Array(N);
  const vpts = (i) => visPts[i] || (visPts[i] = subPoints(C[i], V[i], R[i], 2).slice(0, Math.max(1, visRays)).map((q) => add(q, scale(Nn[i], 1e-4))));
  const maxRows = Math.max(1, Math.floor(cacheFloats / Math.max(1, N)));
  const raw = new Map(); // i → Float32Array (A_i·F_ij ham, karşılıklılıkla simetrik)
  const rowSum = new Float64Array(N).fill(NaN);
  const stats = { analyticPairs: 0, generalPairs: 0, rows: 0, closureMin: Infinity, closureMax: -Infinity, closureSum: 0 };

  function visibility(i, j) {
    if (!occ) return 1;
    const a = vpts(i), b = vpts(j);
    const m = Math.max(a.length, b.length);
    let ok = 0;
    for (let k = 0; k < m; k++) if (!segmentBlocked(occ, a[k % a.length], b[(k + 1) % b.length])) ok++;
    return ok / m;
  }
  /** A_i·F_ij (ham, görünürlük dahil) */
  function pairK(i, j) {
    if (i === j) return 0;
    const ni = Nn[i], nj = Nn[j];
    // tamamen arkada kalan çiftler
    let front = false;
    for (const v of V[j]) if (dot(sub(v, C[i]), ni) > 1e-9) { front = true; break; }
    if (!front) return 0;
    front = false;
    for (const v of V[i]) if (dot(sub(v, C[j]), nj) > 1e-9) { front = true; break; }
    if (!front) return 0;
    let K = null;
    if (analytic) {
      const F = rectPairFF(R[i], ni, R[j], nj);
      if (F != null) { K = P.area[i] * F; stats.analyticPairs++; }
    }
    if (K == null) {
      // alıcı j'nin (alt) noktalarından i çokgenine nokta–çokgen biçim çarpanı, F_ji → K = A_j·F_ji
      const d = len(sub(C[i], C[j]));
      const near = d < 2 * (size[i] + size[j]);
      const pts = subPoints(C[j], V[j], R[j], near ? 3 : 1);
      let s = 0;
      for (const q of pts) {
        if (dot(sub(q, C[i]), ni) <= 1e-12) continue; // i'nin arkasında
        s += pointPolygonFF(q, nj, V[i]);
      }
      K = (P.area[j] * s) / pts.length;
      stats.generalPairs++;
    }
    if (K > 0 && occ) K *= visibility(i, j);
    return K;
  }
  function rawRow(i) {
    let r = raw.get(i);
    if (r) return r;
    r = new Float32Array(N);
    let s = 0;
    for (let j = 0; j < N; j++) {
      const rj = raw.get(j);
      const K = rj ? rj[i] : pairK(i, j);
      r[j] = K; s += K;
    }
    stats.rows++;
    const cl = s / P.area[i];
    rowSum[i] = cl;
    if (cl < stats.closureMin) stats.closureMin = cl;
    if (cl > stats.closureMax) stats.closureMax = cl;
    stats.closureSum += cl;
    if (raw.size < maxRows) raw.set(i, r);
    return r;
  }
  /** F_ij satırı (kesir) */
  function row(i) {
    const r = rawRow(i);
    const out = new Float32Array(N);
    const sc = enclosure && rowSum[i] > 1e-6 ? 1 / (rowSum[i] * P.area[i]) : 1 / P.area[i];
    for (let j = 0; j < N; j++) out[j] = r[j] * sc;
    return out;
  }
  return { row, rawRow, closure: (i) => (Number.isNaN(rowSum[i]) ? (rawRow(i), rowSum[i]) : rowSum[i]), stats, occ, cached: () => raw.size, N };
}

// ------------------------------------------------------------------ doğrudan bileşen (yamalar)

/** illum.js sahnesindeki armatürlerin hazırlanmış verisini işçiye aktarılabilir düz nesneye çevirir */
export function serializeScene(scene) {
  return (scene || []).map((L) => ({ x: L.x, y: L.y, z: L.z, R: Array.from(L.R), s: L.s, ph: L.ph, k: L.k, emitL: L.emitL || 0, emitW: L.emitW || 0, emitMax: L.emitMax || 0, w: L.w }));
}

/**
 * Yama merkezlerinde (normal yönünde, yüzeyden 1 mm içeride) doğrudan aydınlık düzeyi. Armatüre yakın yamalarda (uzaklık
 * < 3·yama boyutu) alt noktalarda ortalanır.
 * @returns {Float64Array}
 */
export function directOnPatches(P, scene, { visible = null } = {}) {
  const N = P.n;
  const out = new Float64Array(N);
  if (!scene?.length) return out;
  for (let i = 0; i < N; i++) {
    const c = [P.center[3 * i], P.center[3 * i + 1], P.center[3 * i + 2]], n = [P.normal[3 * i], P.normal[3 * i + 1], P.normal[3 * i + 2]];
    const m = { kind: 'n', n, label: 'En' };
    const sz = Math.sqrt(P.area[i]);
    const c1 = add(c, scale(n, 1e-3));
    const far = [];
    let s = 0, sub = null;
    // örnekleme kararı armatür başınadır: grup ayrıştırması (Σ grup = tümü) tam doğrusal kalır
    for (const L of scene) {
      if (Math.hypot(L.x - c[0], L.y - c[1], L.z - c[2]) >= 3 * sz) { far.push(L); continue; }
      if (!sub) { const V = vertsOf(P, i); sub = subPoints(c, V, rectInfo(V), 3).map((q) => add(q, scale(n, 1e-3))); }
      let e = 0;
      for (const q of sub) e += illuminanceAt([L], q, m, { visible });
      s += e / sub.length;
    }
    if (far.length) s += illuminanceAt(far, c1, m, { visible });
    out[i] = s;
  }
  return out;
}

// ------------------------------------------------------------------ ilerlemeli çözüm

/**
 * İlerlemeli iyileştirme çözücüsü (üretici: adım adım ilerleme verir). Edir: grup başına Float64Array(N) dizisi.
 * yield {phase:'shoot', shots, unshot (kesir), rows}
 */
export function* solveSteps(P, Edir, o = {}) {
  const opt = { ...RADIOSITY_DEFAULTS, ...o };
  const N = P.n, G = Edir.length;
  const FF = o.formFactors || createFormFactors(P, { occluders: o.occluders, analytic: opt.analytic, enclosure: opt.enclosure, cacheFloats: opt.cacheFloats, visRays: opt.visRays, bvh: opt.bvh });
  const Eind = new Float64Array(N * G), M = new Float64Array(N * G), U = new Float64Array(N * G);
  const Ed = new Float64Array(N * G);
  let total0 = 0;
  const unshotOf = new Float64Array(N); // A_i·Σ_g U_ig
  for (let i = 0; i < N; i++) {
    let u = 0;
    for (let g = 0; g < G; g++) {
      const e = Math.max(0, Edir[g][i] || 0);
      Ed[i * G + g] = e;
      const m = P.rho[i] * e;
      M[i * G + g] = m; U[i * G + g] = m; u += m;
    }
    unshotOf[i] = P.area[i] * u;
    total0 += unshotOf[i];
  }
  let remaining = total0, shots = 0;
  const maxShots = opt.maxShots > 0 ? opt.maxShots : 40 * N + 100;
  const target = opt.eps * total0;
  let t0 = Date.now();
  while (total0 > 0 && remaining > target && shots < maxShots) {
    let bi = -1, bu = 0;
    for (let i = 0; i < N; i++) if (unshotOf[i] > bu) { bu = unshotOf[i]; bi = i; }
    if (bi < 0) break;
    const row = FF.row(bi);
    const Ai = P.area[bi];
    for (let j = 0; j < N; j++) {
      const f = row[j];
      if (!(f > 0)) continue;
      const k = (Ai * f) / P.area[j], rj = P.rho[j];
      let du = 0;
      for (let g = 0; g < G; g++) {
        const dE = U[bi * G + g] * k;
        if (!dE) continue;
        Eind[j * G + g] += dE;
        const dM = rj * dE;
        M[j * G + g] += dM; U[j * G + g] += dM; du += dM;
      }
      unshotOf[j] += P.area[j] * du;
      remaining += P.area[j] * du;
    }
    remaining -= unshotOf[bi];
    for (let g = 0; g < G; g++) U[bi * G + g] = 0;
    unshotOf[bi] = 0;
    shots++;
    if (Date.now() - t0 > 25) { t0 = Date.now(); yield { phase: 'shoot', shots, unshot: total0 > 0 ? remaining / total0 : 0, rows: FF.stats.rows }; }
  }
  // ortam terimi: kalan ateşlenmemiş akı düzgün dağıtılır
  let Atot = 0, rhoA = 0;
  for (let i = 0; i < N; i++) { Atot += P.area[i]; rhoA += P.rho[i] * P.area[i]; }
  const rhoBar = Atot > 0 ? rhoA / Atot : 0;
  const ambient = new Float64Array(G);
  if (opt.ambient && remaining > 0 && Atot > 0) {
    for (let g = 0; g < G; g++) {
      let s = 0;
      for (let i = 0; i < N; i++) s += P.area[i] * U[i * G + g];
      ambient[g] = s / (Atot * Math.max(1e-6, 1 - rhoBar));
      for (let i = 0; i < N; i++) { Eind[i * G + g] += ambient[g]; M[i * G + g] += P.rho[i] * ambient[g]; }
    }
  }
  const st = FF.stats;
  return {
    Edir: Ed, Eind, M, G, N,
    stats: {
      shots, rows: st.rows, unshot: total0 > 0 ? remaining / total0 : 0, total0, converged: remaining <= target, ambient: Array.from(ambient), rhoBar,
      analyticPairs: st.analyticPairs, generalPairs: st.generalPairs, cachedRows: FF.cached(),
      closure: st.rows ? { min: st.closureMin, max: st.closureMax, mean: st.closureSum / st.rows } : null,
    },
  };
}

/** Eşzamanlı çözüm (testler / küçük modeller) */
export function solvePatches(P, Edir, o = {}) {
  const it = solveSteps(P, Edir, o);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    o.onProgress?.(r.value);
    if (o.isCancelled?.()) throw cancelError();
  }
}

function cancelError() { const e = new Error(N_('Radyozite hesabı iptal edildi')); e.name = 'AbortError'; return e; }

// ------------------------------------------------------------------ oda çözümü (üst düzey)

/** Otomatik yama boyutu: min(0,25 m, d/20), yama sayısı maxPatches'i aşmayacak biçimde büyütülür */
export function autoPatchSize(room, { maxPatches = RADIOSITY_DEFAULTS.maxPatches, maxSize = 0 } = {}) {
  if (maxSize > 0) return maxSize;
  const r = room.ring;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  const d = Math.max(x1 - x0, y1 - y0, room.H);
  let s = Math.min(0.25, d / 20);
  const A = Math.abs(signedArea(r));
  let P = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; P += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); }
  let obs = 0;
  for (const b of room.obstacles || []) { const ra = b.ring; let pp = 0; for (let i = 0; i < ra.length; i += 2) { const j = (i + 2) % ra.length; pp += Math.hypot(ra[j] - ra[i], ra[j + 1] - ra[i + 1]); } obs += 2 * Math.abs(signedArea(ra)) + pp * b.h; }
  const Atot = 2 * A + P * room.H + obs;
  const sMin = Math.sqrt(Atot / maxPatches);
  if (s < sMin) s = Math.ceil(sMin * 100) / 100;
  return s;
}

/**
 * Grup tanımları: [{id, name?, scene}] (scene: illum.prepareScene ya da serializeScene çıktısı). Tek sahne verilirse
 * tek grup 'all'.
 */
export function normalizeGroups(groups) {
  if (!groups) return [];
  if (Array.isArray(groups) && groups.length && !('scene' in groups[0])) return [{ id: 'all', name: N_('Tümü'), scene: groups }];
  return groups.map((g, i) => ({ id: String(g.id ?? `g${i}`), name: g.name || String(g.id ?? `Grup ${i + 1}`), scene: g.scene || [] }));
}

/**
 * Oda çözümü (eşzamanlı ya da adım adım). Doğrudan bileşen yamalarda illum.js ile (oda görünürlük işleviyle), ardından
 * ilerlemeli çözüm.
 * @param {object} room src/light/room.js buildRoom çıktısı (metre)
 * @param {{id,name,scene}[]|object[]} groups kontrol grupları ya da tek sahne
 * @returns {Generator} yield ilerleme; dönüş: çözüm nesnesi (bkz. solveRoom)
 */
export function* solveRoomSteps(room, groups, o = {}) {
  const opt = { ...RADIOSITY_DEFAULTS, ...o };
  const t0 = Date.now();
  const size = autoPatchSize(room, opt);
  const { patches } = toPatches(room, size, { maxPatches: Math.max(opt.maxPatches * 4, 1000) });
  const P = packPatches(patches);
  const G = normalizeGroups(groups);
  if (!G.length) G.push({ id: 'all', name: N_('Tümü'), scene: [] });
  const visible = (room.obstacles?.length || !isConvex(room.ring)) ? occluder(room) : null;
  const Edir = [];
  for (let g = 0; g < G.length; g++) {
    Edir.push(directOnPatches(P, G[g].scene, { visible }));
    yield { phase: 'direct', group: g, groups: G.length, unshot: 1 };
  }
  const occluders = occluderTriangles(room);
  const res = yield* solveSteps(P, Edir, { ...opt, occluders });
  return {
    v: 1, engine: 'radiosity',
    room: { id: room.id || '', name: room.name || N_('Oda'), ring: room.ring.slice(), zF: room.zF || 0, H: room.H, wp: room.wp, obstacles: (room.obstacles || []).map((b) => ({ ring: b.ring.slice(), z0: b.z0, h: b.h })) },
    groups: G.map((g) => ({ id: g.id, name: g.name, n: g.scene.length })),
    patchSize: size, patches: P, G: res.G, N: res.N, Edir: res.Edir, Eind: res.Eind, M: res.M,
    stats: { ...res.stats, timeMs: Date.now() - t0, patches: P.n },
    opts: { eps: opt.eps, enclosure: opt.enclosure, ambient: opt.ambient, analytic: opt.analytic, rays: opt.rays, gather: opt.gather, seed: opt.seed, bvh: opt.bvh },
    occluders,
  };
}

/** Eşzamanlı oda çözümü (bkz. solveRoomSteps) */
export function solveRoom(room, groups, o = {}) {
  const it = solveRoomSteps(room, groups, o);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    o.onProgress?.(r.value);
    if (o.isCancelled?.()) throw cancelError();
  }
}

/**
 * Zaman dilimli eşzamansız sürücü: her dilimden sonra olay döngüsüne döner (işçide iptal iletisi alınabilsin diye).
 * @param {Generator} it @param {{onProgress?, isCancelled?, slice?: number}} o
 */
export async function runSteps(it, { onProgress = null, isCancelled = null, slice = 40 } = {}) {
  let t = Date.now();
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    onProgress?.(r.value);
    if (isCancelled?.()) throw cancelError();
    if (Date.now() - t > slice) {
      await new Promise((res) => setTimeout(res, 0));
      if (isCancelled?.()) throw cancelError();
      t = Date.now();
    }
  }
}

// ------------------------------------------------------------------ aktarım (işçi ↔ ana iş parçacığı)

/** Çözümün aktarılabilir tipli dizileri (postMessage transfer listesi) */
export function transferables(sol) {
  const P = sol.patches;
  const list = [sol.Edir, sol.Eind, sol.M, P.center, P.normal, P.area, P.rho, P.kind, P.vOff, P.verts, sol.occluders?.tris].filter(Boolean).map((a) => a.buffer);
  return [...new Set(list)];
}

// ------------------------------------------------------------------ sonuç okuma

/** Grup düzeyleri ({gid: k} ya da dizi) → çarpan dizisi */
function levelsOf(sol, levels) {
  const k = new Float64Array(sol.G).fill(1);
  if (Array.isArray(levels) || ArrayBuffer.isView(levels)) { for (let g = 0; g < sol.G; g++) if (Number.isFinite(+levels[g])) k[g] = +levels[g]; }
  else if (levels && typeof levels === 'object') sol.groups.forEach((g, i) => { if (Number.isFinite(+levels[g.id])) k[i] = +levels[g.id]; });
  return k;
}

/** Yama başına toplam (grup düzeyleriyle): {Edir, Eind, E, M, L} Float64Array */
export function patchValues(sol, levels = null) {
  const k = levelsOf(sol, levels);
  const N = sol.N, G = sol.G;
  const Ed = new Float64Array(N), Ei = new Float64Array(N), M = new Float64Array(N), L = new Float64Array(N), E = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let a = 0, b = 0, m = 0;
    for (let g = 0; g < G; g++) { a += k[g] * sol.Edir[i * G + g]; b += k[g] * sol.Eind[i * G + g]; m += k[g] * sol.M[i * G + g]; }
    Ed[i] = a; Ei[i] = b; M[i] = m; L[i] = m / PI; E[i] = a + b;
  }
  return { Edir: Ed, Eind: Ei, E, M, L };
}

/**
 * Yüzey özeti (tavan, duvarlar, döşeme, açıklıklar, engeller): alan ağırlıklı ortalama E_dir, E_ind, E, en küçük/en büyük yama
 * E'si, ortalama L ve Uo (yama değerleri üzerinden; ızgara istatistiği için hesap yüzeyi kullanılmalıdır).
 */
export function surfaceSummary(sol, levels = null) {
  const V = patchValues(sol, levels);
  const P = sol.patches;
  const m = new Map();
  for (let i = 0; i < sol.N; i++) {
    const key = P.surf[i];
    const s = m.get(key) || { surf: key, kind: kindName(P.kind[i]), area: 0, sEd: 0, sEi: 0, sL: 0, Emin: Infinity, Emax: -Infinity, rho: P.rho[i], n: 0 };
    const a = P.area[i];
    s.area += a; s.sEd += a * V.Edir[i]; s.sEi += a * V.Eind[i]; s.sL += a * V.L[i]; s.n++;
    if (V.E[i] < s.Emin) s.Emin = V.E[i]; if (V.E[i] > s.Emax) s.Emax = V.E[i];
    m.set(key, s);
  }
  return [...m.values()].map((s) => {
    const Edir = s.sEd / s.area, Eind = s.sEi / s.area, E = Edir + Eind;
    return { surf: s.surf, kind: s.kind, area: s.area, n: s.n, rho: s.rho, Edir, Eind, E, Emin: s.Emin, Emax: s.Emax, L: s.sL / s.area, Uo: E > 0 ? s.Emin / E : 0 };
  });
}

/** Tür bazında (tavan / duvar / döşeme) alan ağırlıklı ortalama — EN 12464-1 duvar ve tavan Em denetimi için */
export function kindSummary(sol, levels = null) {
  const out = {};
  for (const s of surfaceSummary(sol, levels)) {
    const o = out[s.kind] || (out[s.kind] = { kind: s.kind, area: 0, sE: 0, sEd: 0, sEi: 0, sL: 0, Emin: Infinity, Emax: -Infinity });
    o.area += s.area; o.sE += s.area * s.E; o.sEd += s.area * s.Edir; o.sEi += s.area * s.Eind; o.sL += s.area * s.L;
    o.Emin = Math.min(o.Emin, s.Emin); o.Emax = Math.max(o.Emax, s.Emax);
  }
  for (const o of Object.values(out)) {
    o.E = o.sE / o.area; o.Edir = o.sEd / o.area; o.Eind = o.sEi / o.area; o.L = o.sL / o.area; o.Uo = o.E > 0 ? o.Emin / o.E : 0;
    delete o.sE; delete o.sEd; delete o.sEi; delete o.sL;
  }
  return out;
}

// ------------------------------------------------------------------ final gather

const BVHS = new WeakMap();
/** Çözümün yama BVH'si (önbellekli) */
export function patchBVH(sol) {
  let B = BVHS.get(sol);
  if (B) return B;
  const P = sol.patches;
  const tris = [], ids = [];
  for (let i = 0; i < P.n; i++) {
    const T = polygonTriangles(vertsOf(P, i), [P.normal[3 * i], P.normal[3 * i + 1], P.normal[3 * i + 2]]);
    for (let k = 0; k + 2 < T.length; k += 3) { tris.push(...T[k], ...T[k + 1], ...T[k + 2]); ids.push(i); }
  }
  B = makeBVH(Float64Array.from(tris), Int32Array.from(ids), sol.opts?.bvh);
  BVHS.set(sol, B);
  return B;
}

/** illum.js measureFactor ile aynı ölçü çarpanı f(ω) (ω: noktadan ışık kaynağına birim doğrultu) */
export function measureWeight(m, wx, wy, wz) {
  switch (m.kind) {
    case 'n': { const c = wx * m.n[0] + wy * m.n[1] + wz * m.n[2]; return c > 0 ? c : 0; }
    case 'z': return Math.hypot(wx, wy) / PI;
    case 'sz': { const se = Math.hypot(wx, wy); if (se < 1e-12) return 0; const ca = (wx * m.f[0] + wy * m.f[1]) / se; return (se * (1 + ca)) / PI; }
    case 'hs': return Math.max(0, 1 + wz) / 4;
    case 'eye': { const c = wx * m.n[0] + wy * m.n[1] + wz * m.n[2]; return c > 0 && c >= m.cosHalf - 1e-12 ? c : 0; }
    default: return 0;
  }
}

/** Işın yönünde çarpılan yamanın grup başına çıkış yoğunluğu (arka yüz çarpması: 0) → out'a ağırlıkla eklenir */
function traceInto(sol, B, o, d, w, out) {
  const h = bvhRaycast(B, o, d, { tmin: 1e-7 });
  if (!h) return;
  const P = sol.patches, i = h.id;
  const cn = d[0] * P.normal[3 * i] + d[1] * P.normal[3 * i + 1] + d[2] * P.normal[3 * i + 2];
  if (cn >= 0) return; // arka yüz
  const G = sol.G;
  for (let g = 0; g < G; g++) out[g] += w * sol.M[i * G + g];
}

/**
 * Noktada dolaylı aydınlık düzeyi (grup başına) — final gather.
 * @param {object} sol çözüm @param {number[]} p [x, y, z] @param {object|string} measure illum.measureSpec ya da ad
 * @param {{rays?:number, seed?:number, method?:'mc'|'exact'}} o
 * @returns {Float64Array} G elemanlı
 */
export function gatherAt(sol, p, measure = 'Eh', o = {}) {
  const m = typeof measure === 'string' ? measureSpec(measure) : measure;
  const G = sol.G;
  const out = new Float64Array(G);
  const method = o.method || sol.opts?.gather || 'mc';
  if (method === 'exact' && m.kind === 'n') return gatherExact(sol, p, m.n, out);
  const B = patchBVH(sol);
  const nRays = Math.max(4, Math.round(o.rays || sol.opts?.rays || RADIOSITY_DEFAULTS.rays));
  const s = Math.max(2, Math.round(Math.sqrt(nRays)));
  const R = rng((o.seed ?? sol.opts?.seed ?? 1) ^ Math.round((p[0] * 7919 + p[1] * 104729 + p[2] * 1299709) * 1000));
  if (m.kind === 'n') {
    // kosinüs ağırlıklı yarım küre: E = π·ort(L) = ort(M)
    const n = m.n, { t, b } = onb(n);
    const o0 = add(p, scale(n, 1e-6));
    for (let i = 0; i < s; i++) for (let j = 0; j < s; j++) {
      const u1 = (i + R()) / s, u2 = (j + R()) / s;
      const r = Math.sqrt(u1), ph = TWO_PI * u2;
      const x = r * Math.cos(ph), y = r * Math.sin(ph), z = Math.sqrt(Math.max(0, 1 - u1));
      const d = [t[0] * x + b[0] * y + n[0] * z, t[1] * x + b[1] * y + n[1] * z, t[2] * x + b[2] * y + n[2] * z];
      traceInto(sol, B, o0, d, 1 / (s * s), out);
    }
    return out;
  }
  // tüm küre düzgün: E = 4π · ort(L·f) = 4 · ort(M·f)
  for (let i = 0; i < s; i++) for (let j = 0; j < s; j++) {
    const z = 1 - 2 * ((i + R()) / s), ph = TWO_PI * ((j + R()) / s);
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    const d = [r * Math.cos(ph), r * Math.sin(ph), z];
    const f = measureWeight(m, d[0], d[1], d[2]);
    if (!(f > 0)) continue;
    traceInto(sol, B, p, d, (4 * f) / (s * s), out);
  }
  return out;
}

/** Kesin final gather: E = Σ_j M_j · F_p→j (nokta–çokgen, engel görünürlüğüyle) */
function gatherExact(sol, p, n, out) {
  const P = sol.patches, G = sol.G;
  const occ = sol.occluders?.m ? (sol._occB ||= makeBVH(sol.occluders.tris, null, sol.opts?.bvh)) : null;
  for (let i = 0; i < P.n; i++) {
    const c = [P.center[3 * i], P.center[3 * i + 1], P.center[3 * i + 2]], ni = [P.normal[3 * i], P.normal[3 * i + 1], P.normal[3 * i + 2]];
    if (dot(sub(p, c), ni) <= 1e-9) continue; // yama p'ye arkasını dönüyor
    const F = pointPolygonFF(p, n, vertsOf(P, i));
    if (!(F > 0)) continue;
    const vis = occ && segmentBlocked(occ, add(p, scale(n, 1e-6)), add(c, scale(ni, 1e-4))) ? 0 : 1;
    if (!vis) continue;
    for (let g = 0; g < G; g++) out[g] += F * sol.M[i * G + g];
  }
  return out;
}

/** Nokta çözüm odasının içinde mi (plan + kot) */
export function pointInSolution(sol, p, tol = 1e-6) {
  const r = sol.room;
  if (!(p[2] >= r.zF - tol && p[2] <= r.zF + r.H + tol)) return false;
  return pointInRing(r.ring, p[0], p[1]) || onRing(r.ring, p[0], p[1], Math.max(1e-6, tol));
}
/**
 * Armatür / nokta oda planında mı: içinde ya da kenar çizgisi üzerinde (duvara monte armatür duvar çizgisine düşer; çift-tek
 * kuralı sağ/üst kenarı dışarıda sayar). Çözüme alınan armatürler ile imza (sceneSignature) aynı ölçütü kullanmalıdır.
 */
export function inRoomPlan(ring, x, y, tol = 1e-6) {
  return pointInRing(ring, x, y) || onRing(ring, x, y, tol);
}
function onRing(r, x, y, tol) {
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    const ax = r[i], ay = r[i + 1], bx = r[j], by = r[j + 1];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= tol) return true;
  }
  return false;
}

/** Noktalar listesi için dolaylı bileşen (grup başına; düz dizi n·G) */
export function gatherPoints(sol, pts, measure = 'Eh', o = {}) {
  const G = sol.G;
  const out = new Float64Array(pts.length * G);
  pts.forEach((p, k) => {
    const q = Array.isArray(p) ? p : [p.x, p.y, p.z];
    const v = gatherAt(sol, q, measure, o);
    for (let g = 0; g < G; g++) out[k * G + g] = v[g];
  });
  return out;
}

// ------------------------------------------------------------------ hesap yüzeyleri (calcsurf.js) ile birleştirme

/**
 * Hesap yüzeyini radyoziteyle hesaplar: E_toplam = E_dir + E_ind (her ızgara noktasında). Doğrudan bileşen grup sahneleriyle
 * (illum.js), dolaylı bileşen final gather ile. Sahne düzeyleri (levels: {gid: k}) doğrusal toplanır.
 * @param {object} s CalcSurface @param {object} sol çözüm @param {{id, scene}[]|object[]} groups (çözümle aynı sıra)
 * @returns {{grid, values, direct, indirect, perGroup, stats, statsDirect, statsIndirect, measure, area, engine, outside}}
 */
export function evalSurfaceRadiosity(s, sol, groups, o = {}) {
  const G = normalizeGroups(groups);
  const allScene = G.flatMap((g) => g.scene);
  const grid = o.grid || surfaceGrid(s, { ...o, lumPts: o.lumPts ?? allScene.map((L) => [L.x, L.y, L.z]) });
  const m = surfaceMeasure(s, o.measure);
  const k = levelsOf(sol, o.levels);
  const n = grid.pts.length, Gn = sol.G;
  const direct = new Float64Array(n), indirect = new Float64Array(n), values = new Float64Array(n);
  const perGroup = sol.groups.map((g) => ({ id: g.id, direct: new Float64Array(n), indirect: new Float64Array(n) }));
  let outside = 0;
  grid.pts.forEach((p, idx) => {
    const q = [p.x, p.y, p.z];
    for (let g = 0; g < Gn; g++) {
      const sc = G[g]?.scene || [];
      const e = sc.length ? illuminanceAt(sc, q, m, { visible: o.visible || null }) : 0;
      perGroup[g].direct[idx] = e;
      direct[idx] += k[g] * e;
    }
    if (pointInSolution(sol, q, 1e-3)) {
      const v = gatherAt(sol, q, m, o);
      for (let g = 0; g < Gn; g++) { perGroup[g].indirect[idx] = v[g]; indirect[idx] += k[g] * v[g]; }
    } else outside++;
    values[idx] = direct[idx] + indirect[idx];
  });
  return {
    grid, values, direct, indirect, perGroup, measure: m.label, area: loopsArea(s.loops), engine: 'radiosity', outside,
    stats: surfaceStats(values, { rho: s.rho }), statsDirect: surfaceStats(direct, { rho: s.rho }), statsIndirect: surfaceStats(indirect),
  };
}

// ------------------------------------------------------------------ kullanım faktörü (UF) — radyozitenin yan ürünü

/**
 * Çalışma düzleminde UF = Φ_wp / Φ_lamba. Φ_wp = Ē_wp · A (düzlemin tamamı, kenar bandı yok; ızgara aralığı spacing).
 * @param {object} room @param {object} sol @param {object[]|{id, scene}[]} groups çözümdeki gruplar (aynı sıra) ya da tek
 *   sahne (tüm armatürler; doğrudan bileşen ilk gruba yazılır, toplam doğrudur). MF = 1 ile hazırlanmış sahne önerilir.
 * @param {{lampFlux:number, spacing?:number, rays?:number}} o
 */
export function utilisationFromRadiosity(room, sol, groups, { lampFlux, spacing = 0.25, rays = 64, levels = null } = {}) {
  if (!(lampFlux > 0)) throw new Error(N_('Lamba akısı > 0 olmalı'));
  const s = horizontalSurface({ loops: [room.ring], z: (room.zF || 0) + room.wp, role: 'free' });
  const r = evalSurfaceRadiosity(s, sol, groups, { spacing, edgeBand: 0, rays, levels, avoidLum: false });
  const A = Math.abs(signedArea(room.ring));
  return { UF: (r.stats.Em * A) / lampFlux, Em: r.stats.Em, EmDirect: r.statsDirect.Em, EmIndirect: r.statsIndirect.Em, A, lampFlux, n: r.stats.n };
}

// ------------------------------------------------------------------ analitik referanslar (doğrulama)

/**
 * İntegral küre / kapalı boşluk (integrating cavity): kapalı, düzgün yansıtmalı (ρ) bir boşlukta Φ akısı ilk çarpmada
 * yüzeye düşerse dolaylı (karşılıklı yansıma) aydınlık düzeyinin alan ortalaması E_ind = Φ·ρ / (A·(1 − ρ)). Küre için noktasal
 * olarak da geçerlidir (her noktanın küreyi görme çarpanı alanıyla orantılı).
 */
export function cavityIndirect(Phi, A, rho) {
  if (!(A > 0) || !(rho >= 0 && rho < 1)) throw new Error(N_('A > 0 ve 0 ≤ ρ < 1 olmalı'));
  return (Phi * rho) / (A * (1 - rho));
}

/** Çözümün enerji dengesi: emilen + kaçan (açıklıklar) akı ≈ doğrudan akı (kapalı odada) */
export function energyBalance(sol, levels = null) {
  const V = patchValues(sol, levels);
  const P = sol.patches;
  let direct = 0, absorbed = 0, reflected = 0, received = 0;
  for (let i = 0; i < sol.N; i++) {
    const a = P.area[i];
    direct += a * V.Edir[i];
    received += a * V.E[i];
    absorbed += a * (1 - P.rho[i]) * V.E[i];
    reflected += a * V.M[i];
  }
  return { direct, received, absorbed, reflected, error: direct > 0 ? (absorbed - direct) / direct : 0 };
}

// ------------------------------------------------------------------ parmak izi, bayatlama ve saklama (.vcad)

const r6 = (v) => (Number.isFinite(+v) ? Math.round(+v * 1e6) / 1e6 : null);

/** Oda geometrisi + yansıtma + açıklık + engel parmak izi (çözümün geçerliliği için) */
export function roomFingerprint(room) {
  return hashStr(JSON.stringify({
    r: room.ring.map(r6), z: r6(room.zF || 0), H: r6(room.H), wp: r6(room.wp), rho: [r6(room.rho?.ceil), r6(room.rho?.wall), r6(room.rho?.floor)], wr: (room.wallRho || []).map(r6),
    o: (room.openings || []).map((o) => [o.wall, r6(o.offset), r6(o.w), r6(o.sill), r6(o.head), r6(o.tau), r6(o.rho), o.kind]),
    b: (room.obstacles || []).map((b) => [b.ring.map(r6), r6(b.z0), r6(b.h), r6(b.rho)]),
  }));
}

/** Tipin içeriği: aynı kodla başka fotometri dosyası ya da ışık yayan alan → başka anahtar */
const typeKey = (x) => {
  const T = x.type, ph = x.ph || T?.ph;
  return [T?.id ?? x.typeId ?? '', T?.hash ?? `${r6(ph?.Imax)}/${r6(ph?.phiLamp)}/${ph?.sym ?? ''}`, r6(x.emitL || 0), r6(x.emitW || 0)].join('/');
};

/**
 * Odadaki armatürlerin imzası: konum, duruş ve tip anahtarlarının özeti (hash) + sıralı akı çarpanları k. Konum / tip
 * değişirse hash değişir; yalnız k'ler aynı oranda değişirse (ör. MF) sonuç ölçeklenebilir (sceneScale).
 */
export function sceneSignature(scene, ring = null) {
  const L = (scene || []).filter((x) => !ring || inRoomPlan(ring, x.x, x.y))
    .map((x) => ({ key: [r6(x.x), r6(x.y), r6(x.z), ...(x.R || []).map(r6), x.s < 0 ? -1 : 1, typeKey(x)].join(','), k: +x.k || 0 }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { hash: hashStr(L.map((x) => x.key).join(';')), k: L.map((x) => x.k), n: L.length };
}

/** İki imza arası ölçek (aynı armatürler, akı çarpanları aynı oranda) ya da null (bayat) */
export function sceneScale(sig0, sig1) {
  if (!sig0 || !sig1 || sig0.hash !== sig1.hash || sig0.k.length !== sig1.k.length) return null;
  let ratio = null;
  for (let i = 0; i < sig0.k.length; i++) {
    const a = sig0.k[i], b = sig1.k[i];
    if (!(a > 0)) { if (b > 0) return null; continue; }
    const r = b / a;
    if (ratio == null) ratio = r;
    else if (Math.abs(r - ratio) > 1e-6 * Math.max(1, Math.abs(ratio))) return null;
  }
  return ratio ?? 1;
}

/** Çözümü saklanabilir biçime çevirir (Float32 + deflate + base64; yama geometrisi saklanmaz — odadan yeniden üretilir) */
export function serializeSolution(sol, meta = {}) {
  return {
    v: 1, roomId: sol.room.id, name: sol.room.name, patchSize: sol.patchSize, N: sol.N, G: sol.G, groups: sol.groups,
    Edir: encodeF32(sol.Edir), Eind: encodeF32(sol.Eind), M: encodeF32(sol.M), stats: sol.stats, opts: sol.opts, ...meta,
  };
}

/** serializeSolution çıktısı + güncel oda → çözüm (yama sayısı / oda parmak izi tutmazsa null) */
export function restoreSolution(data, room) {
  try {
    if (!data || data.v !== 1 || !(data.patchSize > 0) || !(data.N > 0) || !(data.G > 0)) return null;
    if (data.roomFp && data.roomFp !== roomFingerprint(room)) return null;
    const P = packPatches(toPatches(room, data.patchSize, { maxPatches: Math.max(data.N * 4, 1000) }).patches);
    if (P.n !== data.N) return null;
    const n = data.N * data.G;
    const Ed = decodeF32(data.Edir, n), Ei = decodeF32(data.Eind, n), M = decodeF32(data.M, n);
    if (!Ed || !Ei || !M) return null;
    return {
      v: 1, engine: 'radiosity',
      room: { id: room.id || '', name: room.name || N_('Oda'), ring: room.ring.slice(), zF: room.zF || 0, H: room.H, wp: room.wp, obstacles: (room.obstacles || []).map((b) => ({ ring: b.ring.slice(), z0: b.z0, h: b.h })) },
      groups: Array.isArray(data.groups) ? data.groups : [], patchSize: data.patchSize, patches: P, G: data.G, N: data.N,
      Edir: Float64Array.from(Ed), Eind: Float64Array.from(Ei), M: Float64Array.from(M), stats: data.stats || {}, opts: data.opts || {},
      occluders: occluderTriangles(room), roomFp: data.roomFp || null, sig: data.sig || null, at: data.at || null, MF: data.MF ?? null,
    };
  } catch { return null; }
}

// ------------------------------------------------------------------ işçi protokolü ve istemci

/**
 * İşçi ileti işleyicisi (src/light/radiosity.worker.js bunu self.onmessage'a bağlar; testlerde süreç içi kullanılabilir).
 * Gelen: {id, cmd:'solve', room, groups:[{id, name, scene (serializeScene)}], opts} | {id, cmd:'cancel'}
 * Giden: {id, type:'progress', phase, unshot, shots, rows, group, groups} … {id, type:'done', result} |
 *        {id, type:'error', error:{name, message}}
 * @param {(msg: object, transfer?: ArrayBuffer[]) => void} post
 */
export function createWorkerHandler(post) {
  const cancelled = new Set();
  return async function onmessage(e) {
    const msg = e?.data ?? e ?? {};
    const { id, cmd } = msg;
    if (cmd === 'cancel') { cancelled.add(id); return; }
    if (cmd !== 'solve') { post({ id, type: 'error', error: { name: 'Error', message: `Bilinmeyen komut: ${cmd}` } }); return; }
    try {
      const it = solveRoomSteps(msg.room, msg.groups || [], msg.opts || {});
      let last = 0;
      const result = await runSteps(it, {
        onProgress: (p) => { const t = Date.now(); if (t - last > 100) { last = t; post({ id, type: 'progress', ...p }); } },
        isCancelled: () => cancelled.has(id),
      });
      post({ id, type: 'done', result }, transferables(result));
    } catch (err) {
      // msgId + params: parametreli iletiler ana iş parçacığında t(msgId, params) ile çevrilir (işçide katalog yok)
      post({ id, type: 'error', error: { name: err?.name || 'Error', message: String(err?.message || err), msgId: typeof err?.msgId === 'string' ? err.msgId : undefined, params: err?.params && typeof err.params === 'object' ? { ...err.params } : undefined } });
    } finally { cancelled.delete(id); }
  };
}

/**
 * Radyozite çözücü istemcisi: tarayıcı / Electron'da modül işçisi, yoksa (Node testleri) ya da işçi kurulamazsa ana iş
 * parçacığında zaman dilimli yedek. İptal desteklenir.
 *   const S = createRadiositySolver();
 *   const job = S.solve(room, groups, opts, { onProgress });  // job.cancel()
 *   const sol = await job.promise;
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function}} o WorkerImpl: test / özel ortam için Worker yapıcısı
 */
export function createRadiositySolver({ worker = 'auto', WorkerImpl = null } = {}) {
  let w = null, seq = 0, dead = false;
  const jobs = new Map();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      // Vite yalnız "new Worker(new URL(...), …)" kalıbını paketler; özel yapıcıya düz ad verilir
      w = WorkerImpl ? new WorkerImpl('radiosity.worker.js', { type: 'module', name: 'voltcad-radiosity' })
        : new Worker(new URL('./radiosity.worker.js', import.meta.url), { type: 'module', name: 'voltcad-radiosity' });
    } catch { w = null; }
  }
  // satır içi çalışma bir sonraki görevde başlar: solve() iş nesnesini (cancel) ilk ilerleme bildiriminden önce döndürür
  const inline = (job) => setTimeout(() => {
    if (job.cancelled) { job.reject(cancelError()); return; }
    const it = solveRoomSteps(job.room, job.groups, job.opts);
    runSteps(it, { onProgress: job.onProgress, isCancelled: () => job.cancelled }).then(job.resolve, job.reject);
  }, 0);
  if (w) {
    w.onmessage = (e) => {
      const m = e.data || {};
      const job = jobs.get(m.id);
      if (!job) return;
      if (m.type === 'progress') { try { job.onProgress?.(m); } catch { /* yok say */ } return; }
      jobs.delete(m.id);
      if (m.type === 'done') job.resolve(m.result);
      else { const err = new Error(m.error?.msgId ? t(m.error.msgId, m.error.params) : m.error?.message ? t(m.error.message) : t('Radyozite hatası')); err.name = m.error?.name || 'Error'; job.reject(err); }
    };
    w.onerror = (e) => {
      try { e?.preventDefault?.(); } catch { /* yok say */ }
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      const list = [...jobs.values()];
      jobs.clear();
      for (const j of list) if (j.cancelled) j.reject(cancelError()); else inline(j);
    };
  }
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    get pending() { return jobs.size; },
    solve(room, groups, opts = {}, { onProgress = null } = {}) {
      const id = ++seq;
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      const G = normalizeGroups(groups).map((g) => ({ id: g.id, name: g.name, scene: serializeScene(g.scene) }));
      const job = { id, room, groups: G, opts, onProgress, resolve, reject, cancelled: false };
      if (dead) { reject(new Error(t('Çözücü kapatıldı'))); return { id, promise, cancel() {} }; }
      if (w) {
        jobs.set(id, job);
        try { w.postMessage({ id, cmd: 'solve', room, groups: G, opts }); } catch { jobs.delete(id); inline(job); }
      } else inline(job);
      return {
        id, promise,
        cancel() {
          job.cancelled = true;
          if (w && jobs.has(id)) { try { w.postMessage({ id, cmd: 'cancel' }); } catch { /* yok say */ } }
        },
      };
    },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const j of jobs.values()) j.reject(new Error(t('Çözücü kapatıldı')));
      jobs.clear();
    },
  };
}
