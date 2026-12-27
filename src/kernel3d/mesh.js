// Katı çekirdeği (kernel3d) — üçgen ağı yardımcıları. Saf mantık, DOM yok; işçide ve ana iş parçacığında çalışır.
// Ağ: { pos: Float64Array [x,y,z,…], tri: Uint32Array [a,b,c,…] } — üçgenler dışarıdan bakınca saat yönünün tersine
// (sağ el kuralı: normal dışa). Ayrıntı: docs/features/kernel3d.md
//   meshVolume / meshArea / meshBBox / meshCentroid   diverjans teoremiyle hacim (V = Σ a·(b×c) / 6) ve kütle merkezi
//   checkClosed                                       su geçirmezlik: her yönlü kenarın tam bir ters eşi var mı
//   weld / orientOutward / dropDegenerate             kaynak (aynı köşe), tutarlı yön (BFS) + dışa dönük işaret
//   encodeMesh / decodeMesh                           'vcm1:' + base64(deflate(başlık + Float64 köşe + Uint32 üçgen))
//   box / cylinder / extrudeRings / revolveRing       ilkel katılar ve profil katıları (su geçirmez üretilir)
//   featureEdges / polyfaceChunks / xfMesh            plan çizimi, DXF POLYFACE parçaları, 2B afin dönüşüm (_xf)
import { deflateSync } from 'three/examples/jsm/libs/fflate.module.js';
import { inflateLimited, INFLATE_LIMITS } from '../inflatesafe.js';
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'; // yalnız üçgenleyici: three.js'in tamamı ilk yüklemeye girmez
import { Vector2 } from 'three/src/math/Vector2.js';
import { bytesToBase64, base64ToBytes } from '../vcadfile.js';
import { N_ } from '../i18n.js';

export const MESH_PREFIX = 'vcm1:';
const TAU = Math.PI * 2;

/** Dizi/typed dizi → ağ nesnesi (kopyalamadan, gerekirse tür çevirerek) */
export function makeMesh(pos, tri) {
  return {
    pos: pos instanceof Float64Array ? pos : Float64Array.from(pos || []),
    tri: tri instanceof Uint32Array ? tri : Uint32Array.from(tri || []),
  };
}
export const triCount = (m) => (m?.tri?.length || 0) / 3;
export const vertCount = (m) => (m?.pos?.length || 0) / 3;

/** İşaretli hacim (kapalı, dışa dönük ağda pozitif). İntegral ilk köşeye göre alınır: UTM ölçeğinde duyarlık korunur. */
export function meshVolume(m) {
  const P = m.pos, T = m.tri;
  if (!T.length) return 0;
  const o = T[0] * 3, ox = P[o], oy = P[o + 1], oz = P[o + 2];
  let v = 0;
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3;
    const ax = P[a] - ox, ay = P[a + 1] - oy, az = P[a + 2] - oz, bx = P[b] - ox, by = P[b + 1] - oy, bz = P[b + 2] - oz, cx = P[c] - ox, cy = P[c + 1] - oy, cz = P[c + 2] - oz;
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

/** Toplam yüzey alanı */
export function meshArea(m) {
  const P = m.pos, T = m.tri;
  let s = 0;
  for (let i = 0; i < T.length; i += 3) s += triArea(P, T[i], T[i + 1], T[i + 2]);
  return s;
}
function triArea(P, a, b, c) {
  a *= 3; b *= 3; c *= 3;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** [xmin, ymin, zmin, xmax, ymax, zmax] (boş ağ: null) */
export function meshBBox(m) {
  const P = m.pos;
  if (!P.length) return null;
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
  return b;
}

/** Hacim merkezi (kapalı ağ; hacim ≈ 0 ise kutu merkezi) */
export function meshCentroid(m) { return meshMass(m).centroid; }

/**
 * Hacim, kütle merkezi ve merkeze göre atalet tensörü (ρ = 1; Ixx = ∫(y²+z²) dV, köşe dışı −∫xy dV — src/brep/massprop.js
 * ile aynı tanım). Dörtyüzlü toplamı ilk köşeye göre alınır, tensör paralel eksenle merkeze taşınır.
 * @returns {{volume, centroid: number[], inertia: number[]|null}}
 */
export function meshMass(m) {
  const P = m.pos, T = m.tri, o = T.length ? T[0] * 3 : 0, O = [P[o] || 0, P[o + 1] || 0, P[o + 2] || 0];
  let v = 0;
  const s = [0, 0, 0], q = [0, 0, 0, 0, 0, 0]; // ∫x, ∫y, ∫z · ∫xx, yy, zz, xy, yz, zx
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3;
    const A = [P[a] - O[0], P[a + 1] - O[1], P[a + 2] - O[2]], B = [P[b] - O[0], P[b + 1] - O[1], P[b + 2] - O[2]], C = [P[c] - O[0], P[c + 1] - O[1], P[c + 2] - O[2]];
    const d = (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
    v += d;
    const S = [A[0] + B[0] + C[0], A[1] + B[1] + C[1], A[2] + B[2] + C[2]];
    for (let k = 0; k < 3; k++) {
      s[k] += (d * S[k]) / 4;
      const j = (k + 1) % 3;
      q[k] += (d * (S[k] * S[k] + A[k] * A[k] + B[k] * B[k] + C[k] * C[k])) / 20;
      q[3 + k] += (d * (S[k] * S[j] + A[k] * A[j] + B[k] * B[j] + C[k] * C[j])) / 20;
    }
  }
  if (Math.abs(v) < 1e-300) { const b = meshBBox(m); return { volume: v, centroid: b ? [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2] : [0, 0, 0], inertia: null }; }
  const c = s.map((x) => x / v);
  const xx = q[0] - v * c[0] * c[0], yy = q[1] - v * c[1] * c[1], zz = q[2] - v * c[2] * c[2];
  const xy = q[3] - v * c[0] * c[1], yz = q[4] - v * c[1] * c[2], zx = q[5] - v * c[2] * c[0];
  return { volume: v, centroid: c.map((x, k) => x + O[k]), inertia: [yy + zz, -xy, -zx, -xy, xx + zz, -yz, -zx, -yz, xx + yy] };
}

/**
 * Su geçirmezlik denetimi. closed: her yönlü kenar (a→b) için aynı sayıda (b→a) var ve hiçbir yönlü kenar iki kez yok
 * (yönlendirilebilir, sınırsız 2-manifold; Manifold kütüphanesinin "NoError" koşuluna karşılık gelir).
 * @returns {{closed, boundary, nonManifold, degenerate, edges}}
 */
export function checkClosed(m) {
  const T = m.tri, nV = vertCount(m);
  const cnt = new Map();
  let degenerate = 0;
  const key = (a, b) => a * nV + b;
  for (let i = 0; i < T.length; i += 3) {
    const t = [T[i], T[i + 1], T[i + 2]];
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) { degenerate++; continue; }
    for (let k = 0; k < 3; k++) { const kk = key(t[k], t[(k + 1) % 3]); cnt.set(kk, (cnt.get(kk) || 0) + 1); }
  }
  let boundary = 0, nonManifold = 0;
  for (const [kk, c] of cnt) {
    const a = Math.floor(kk / nV), b = kk - a * nV;
    const r = cnt.get(key(b, a)) || 0;
    if (c > 1) nonManifold++;
    if (r !== c) boundary++;
  }
  return { closed: T.length > 0 && boundary === 0 && nonManifold === 0 && degenerate === 0, boundary, nonManifold, degenerate, edges: cnt.size / 2 };
}

/** Toleransla köşe kaynağı (uzamsal karma, 27 komşu hücre); yinelenen köşeli üçgenler atılır */
export function weld(m, tol = 0) {
  const P = m.pos, T = m.tri, n = vertCount(m);
  if (!tol) { const b = meshBBox(m); tol = b ? Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) * 1e-9 : 0; }
  const W = makeWelder(tol);
  const map = new Uint32Array(n);
  for (let i = 0; i < n; i++) map[i] = W.add(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
  const tri = [];
  for (let i = 0; i < T.length; i += 3) {
    const a = map[T[i]], b = map[T[i + 1]], c = map[T[i + 2]];
    if (a !== b && b !== c && a !== c) tri.push(a, b, c);
  }
  return makeMesh(W.positions(), tri);
}

/** Artımlı köşe kaynakçısı: add(x,y,z) → köşe numarası (tol içindeki ilk köşe yeniden kullanılır) */
export function makeWelder(tol) {
  const cell = tol > 0 ? tol * 64 : 0; // çoğu nokta tek hücreye bakar; sınıra tol'dan yakınsa komşu hücrelere de
  const grid = new Map(), pos = [], F = new Float64Array(3), U = new Uint32Array(F.buffer);
  const mix = (i, j, k) => (Math.imul(i | 0, 73856093) ^ Math.imul(j | 0, 19349663) ^ Math.imul(k | 0, 83492791));
  const bits = (x, y, z) => { F[0] = x + 0; F[1] = y + 0; F[2] = z + 0; let h = 17; for (let q = 0; q < 6; q++) h = Math.imul(h ^ U[q], 0x01000193) ^ (h >>> 13); return h; };
  const find = (h, x, y, z) => {
    const L = grid.get(h);
    if (L) for (const id of L) { const q = id * 3; if (Math.abs(pos[q] - x) <= tol && Math.abs(pos[q + 1] - y) <= tol && Math.abs(pos[q + 2] - z) <= tol) return id; }
    return -1;
  };
  return {
    add(x, y, z) {
      let kk;
      if (tol > 0) {
        const f = Math.floor;
        kk = mix(f(x / cell), f(y / cell), f(z / cell));
        let id = find(kk, x, y, z);
        if (id >= 0) return id;
        const i0 = f((x - tol) / cell), i1 = f((x + tol) / cell), j0 = f((y - tol) / cell), j1 = f((y + tol) / cell), k0 = f((z - tol) / cell), k1 = f((z + tol) / cell);
        if (i0 !== i1 || j0 !== j1 || k0 !== k1) for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) { id = find(mix(i, j, k), x, y, z); if (id >= 0) return id; }
      } else {
        kk = bits(x, y, z);
        const id = find(kk, x, y, z);
        if (id >= 0) return id;
      }
      const id = pos.length / 3;
      pos.push(x, y, z);
      const L = grid.get(kk);
      if (L) L.push(id); else grid.set(kk, [id]);
      return id;
    },
    get count() { return pos.length / 3; },
    pos,
    positions: () => Float64Array.from(pos),
  };
}

/** Sıfır alanlı (tol² altında) ve yinelenen köşeli üçgenleri atar */
export function dropDegenerate(m, tol = 0) {
  const P = m.pos, T = m.tri, out = [];
  const lim = tol * tol;
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i], b = T[i + 1], c = T[i + 2];
    if (a === b || b === c || a === c) continue;
    if (lim > 0 && triArea(P, a, b, c) <= lim) continue;
    out.push(a, b, c);
  }
  return out.length === T.length ? m : makeMesh(P, out);
}

/**
 * Tutarlı yön: kenar komşuluğunda BFS ile her bileşenin üçgenleri aynı yöne çevrilir, ardından her bileşen
 * işaretli hacmi pozitif olacak biçimde (dışa dönük) çevrilir. Manifold olmayan kenarlar komşuluk sayılmaz.
 */
export function orientOutward(m) {
  const T = Uint32Array.from(m.tri), nT = T.length / 3, nV = vertCount(m);
  const edgeMap = new Map(); // yönsüz kenar → [üçgen…]
  const ek = (a, b) => (a < b ? a * nV + b : b * nV + a);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const kk = ek(T[t * 3 + k], T[t * 3 + (k + 1) % 3]);
    let L = edgeMap.get(kk); if (!L) edgeMap.set(kk, (L = [])); L.push(t);
  }
  const hasDir = (t, a, b) => { for (let k = 0; k < 3; k++) if (T[t * 3 + k] === a && T[t * 3 + (k + 1) % 3] === b) return true; return false; };
  const flip = (t) => { const x = T[t * 3 + 1]; T[t * 3 + 1] = T[t * 3 + 2]; T[t * 3 + 2] = x; };
  const comp = new Int32Array(nT).fill(-1);
  let nc = 0;
  for (let s = 0; s < nT; s++) {
    if (comp[s] >= 0) continue;
    comp[s] = nc;
    const q = [s];
    while (q.length) {
      const t = q.pop();
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3];
        const L = edgeMap.get(ek(a, b));
        if (!L || L.length !== 2) continue;
        const u = L[0] === t ? L[1] : L[0];
        if (comp[u] >= 0) continue;
        if (hasDir(u, a, b)) flip(u); // komşu aynı yönde geçiyorsa ters çevrilir
        comp[u] = nc; q.push(u);
      }
    }
    nc++;
  }
  // bileşen başına hacim işareti
  // (bileşenin ilk köşesine göre: UTM koordinatında küçük gövdenin işareti yuvarlamada kaybolmasın)
  const vol = new Float64Array(nc), P = m.pos, org = new Int32Array(nc).fill(-1);
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    if (org[comp[t]] < 0) org[comp[t]] = a;
    const o = org[comp[t]], ax = P[a] - P[o], ay = P[a + 1] - P[o + 1], az = P[a + 2] - P[o + 2], bx = P[b] - P[o], by = P[b + 1] - P[o + 1], bz = P[b + 2] - P[o + 2], cx = P[c] - P[o], cy = P[c + 1] - P[o + 1], cz = P[c + 2] - P[o + 2];
    vol[comp[t]] += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  // iç içe kabuklar (boşluk): bir bileşen diğerinin içindeyse yönü ters olmalı — kapsayıcı kabuk sayısının paritesi
  const sign = new Int8Array(nc).fill(1);
  if (nc > 1) {
    const comps = [];
    for (let c = 0; c < nc; c++) comps.push([]);
    for (let t = 0; t < nT; t++) comps[comp[t]].push(t);
    for (let c = 0; c < nc; c++) {
      const t0 = comps[c][0], p0 = T[t0 * 3] * 3;
      const pt = [P[p0], P[p0 + 1], P[p0 + 2]];
      let depth = 0;
      for (let d = 0; d < nc; d++) if (d !== c && pointInTris(pt, P, T, comps[d])) depth++;
      sign[c] = depth % 2 ? -1 : 1;
    }
  }
  for (let t = 0; t < nT; t++) { const c = comp[t]; if (vol[c] * sign[c] < 0) flip(t); }
  return makeMesh(m.pos, T);
}

/** Nokta, verilen üçgen kümesinin (kapalı kabuk) içinde mi — +X yönlü ışın, kesişim sayısı paritesi (hafif eğik ışın) */
function pointInTris(p, P, T, list) {
  const dx = 1, dy = 1.2345e-4, dz = 2.3456e-5;
  let n = 0;
  for (const t of list) {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
    const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
    const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-300) continue;
    const f = 1 / det, sx = p[0] - P[a], sy = p[1] - P[a + 1], sz = p[2] - P[a + 2];
    const u = f * (sx * hx + sy * hy + sz * hz);
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = f * (dx * qx + dy * qy + dz * qz);
    if (v < 0 || u + v > 1) continue;
    if (f * (e2x * qx + e2y * qy + e2z * qz) > 0) n++;
  }
  return n % 2 === 1;
}

/** Kapalı ağın ortak kenarla bağlı kabukları (her biri dışa dönük ayrı ağ) */
export function splitShells(m) {
  const T = m.tri, nT = T.length / 3, nV = vertCount(m), up = Int32Array.from({ length: nT }, (_, i) => i), first = new Map(), out = new Map();
  const find = (x) => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3], kk = a < b ? a * nV + b : b * nV + a, o = first.get(kk);
    if (o === undefined) first.set(kk, t); else up[find(t)] = find(o);
  }
  for (let t = 0; t < nT; t++) {
    const r = find(t); let s = out.get(r); if (!s) out.set(r, (s = { pos: [], tri: [], at: new Map() }));
    for (let k = 0; k < 3; k++) { const v = T[t * 3 + k]; let i = s.at.get(v); if (i === undefined) { s.at.set(v, (i = s.at.size)); s.pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]); } s.tri.push(i); }
  }
  return [...out.values()].map((s) => orientOutward(makeMesh(s.pos, s.tri)));
}

/** Ağları tek ağda birleştirir (köşe numaraları kaydırılır; kaynak yapılmaz) */
export function concatMeshes(list) {
  let nv = 0, nt = 0;
  for (const m of list) { nv += m.pos.length; nt += m.tri.length; }
  const pos = new Float64Array(nv), tri = new Uint32Array(nt);
  let pv = 0, pt = 0;
  for (const m of list) {
    pos.set(m.pos, pv);
    const off = pv / 3;
    for (let i = 0; i < m.tri.length; i++) tri[pt + i] = m.tri[i] + off;
    pv += m.pos.length; pt += m.tri.length;
  }
  return { pos, tri };
}

// ---------------------------------------------------------------- 2B afin dönüşüm (_xf)
/**
 * VSOLID'in _xf matrisi (document.js transformEntity: TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA; [a,b,c,d,e,f] — x' = a·x + c·y + e,
 * y' = b·x + d·y + f) ağa uygulanır. Z, düzlemsel benzerlik ölçeğiyle (√|det|) ölçeklenir; aynada (det < 0) üçgen yönü çevrilir.
 * zOff: ek Z ötelemesi (blok ekleme yüksekliği).
 */
export function xfMesh(m, xf, zOff = 0) {
  if (!xf && !zOff) return m;
  const [a, b, c, d, e, f] = xf || [1, 0, 0, 1, 0, 0];
  const det = a * d - b * c, s = Math.sqrt(Math.abs(det)) || 1;
  const P = m.pos, Q = new Float64Array(P.length);
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1];
    Q[i] = a * x + c * y + e; Q[i + 1] = b * x + d * y + f; Q[i + 2] = P[i + 2] * s + zOff;
  }
  let T = m.tri;
  if (det < 0) { T = Uint32Array.from(T); for (let i = 0; i < T.length; i += 3) { const x = T[i + 1]; T[i + 1] = T[i + 2]; T[i + 2] = x; } }
  return { pos: Q, tri: T };
}

/** Ağı öteler (dx, dy, dz) */
export function translateMesh(m, dx, dy, dz) {
  const Q = Float64Array.from(m.pos);
  for (let i = 0; i < Q.length; i += 3) { Q[i] += dx; Q[i + 1] += dy; Q[i + 2] += dz; }
  return { pos: Q, tri: m.tri };
}

// ---------------------------------------------------------------- sıkıştırılmış saklama
const MAGIC = 0x314d4356; // 'VCM1' (küçük uçlu)
const cache = new Map(); // dizgi → ağ (son kullanılan 64)
/** Ağ → 'vcm1:' + base64(deflate(16 bayt başlık + Float64 köşeler + Uint32 üçgenler)); kayıpsız (Float64) */
export function encodeMesh(m) {
  const nV = vertCount(m), nT = triCount(m);
  const buf = new ArrayBuffer(16 + nV * 24 + nT * 12);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, nV, true); dv.setUint32(8, nT, true); dv.setUint32(12, 0, true);
  const f = new Float64Array(buf, 16, nV * 3);
  f.set(m.pos);
  const t = new Uint32Array(buf, 16 + nV * 24, nT * 3);
  t.set(m.tri);
  if (!LE) { // büyük uçlu platform: baytlar küçük uçluya çevrilir (dosya biçimi küçük uçludur)
    for (let i = 0; i < nV * 3; i++) dv.setFloat64(16 + i * 8, m.pos[i], true);
    for (let i = 0; i < nT * 3; i++) dv.setUint32(16 + nV * 24 + i * 4, m.tri[i], true);
  }
  const s = MESH_PREFIX + bytesToBase64(deflateSync(new Uint8Array(buf), { level: 6 }));
  remember(s, m);
  return s;
}
const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
function remember(s, m) {
  cache.set(s, m);
  if (cache.size > 64) cache.delete(cache.keys().next().value);
}
/** 'vcm1:…' → ağ (önbellekli; dönen ağ değiştirilmemelidir). Bozuk veri: Error */
export function decodeMesh(s) {
  if (typeof s !== 'string' || !s.startsWith(MESH_PREFIX)) throw new Error(N_('Katı ağı verisi yok ya da tanınmıyor'));
  const hit = cache.get(s);
  if (hit) { cache.delete(s); cache.set(s, hit); return hit; }
  let bytes;
  try { bytes = inflateLimited(base64ToBytes(s.slice(MESH_PREFIX.length)), INFLATE_LIMITS.mesh); } catch (err) { throw new Error('Katı ağı verisi bozuk: ' + (err?.message || err)); }
  if (bytes.length < 16) throw new Error(N_('Katı ağı verisi kısa'));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error(N_('Katı ağı biçimi tanınmıyor'));
  const nV = dv.getUint32(4, true), nT = dv.getUint32(8, true);
  if (bytes.length !== 16 + nV * 24 + nT * 12) throw new Error(N_('Katı ağı verisi eksik'));
  const pos = new Float64Array(nV * 3), tri = new Uint32Array(nT * 3);
  for (let i = 0; i < nV * 3; i++) pos[i] = dv.getFloat64(16 + i * 8, true);
  for (let i = 0; i < nT * 3; i++) { const v = dv.getUint32(16 + nV * 24 + i * 4, true); if (v >= nV) throw new Error(N_('Katı ağında geçersiz köşe numarası')); tri[i] = v; }
  const m = { pos, tri };
  remember(s, m);
  return m;
}

// ---------------------------------------------------------------- ilkeller
/** Eksenlere hizalı kutu (köşeler sıralanır) */
export function box(x0, y0, z0, x1, y1, z1) {
  [x0, x1] = [Math.min(x0, x1), Math.max(x0, x1)]; [y0, y1] = [Math.min(y0, y1), Math.max(y0, y1)]; [z0, z1] = [Math.min(z0, z1), Math.max(z0, z1)];
  return extrudeRings([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], z0, z1 - z0);
}

/** Z eksenli silindir (seg kenarlı düzgün çokgen tabanlı) */
export function cylinder(cx, cy, z0, r, h, seg = 48) {
  const ring = [];
  for (let i = 0; i < seg; i++) { const a = (TAU * i) / seg; ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return extrudeRings([ring], z0, h);
}

/** 2B halka alanı (işaretli; CCW pozitif) */
export function ringArea(r) {
  let s = 0;
  const [ox, oy] = r[0] || [0, 0]; // ilk köşeye göre: UTM koordinatında küçük halkanın alanı ve yönü yuvarlamada kaybolmasın
  for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; s += (p[0] - ox) * (q[1] - oy) - (q[0] - ox) * (p[1] - oy); }
  return s / 2;
}

/**
 * Halkaların uzunluk toleransı (boyutun 1e-12'si; koordinatın kendi yuvarlamasından küçük değil) ve en küçük geçerli alanı.
 * Boyut mutlak koordinattan alınmaz: UTM metre çiziminde birkaç milimetrelik profil de geçerlidir.
 */
export function ringTol(rings) {
  let far = 1e-300, ext = 1e-300;
  const o = rings[0]?.[0] || [0, 0];
  for (const r of rings) for (const p of r) { far = Math.max(far, Math.abs(p[0]), Math.abs(p[1])); ext = Math.max(ext, Math.abs(p[0] - o[0]), Math.abs(p[1] - o[1])); }
  return { tol: Math.max(ext * 1e-12, far * 1e-15), area: Math.max(ext * ext * 1e-18, ext * far * 1e-15) };
}

/** Halkayı temizler: kapanış tekrarı, ardışık çakışan ve doğrusal köşeler atılır */
export function cleanRing(r, tol = 1e-9) {
  let pts = r.map((p) => [+p[0], +p[1]]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const same = (a, b) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
  const out = [];
  for (const p of pts) if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  pts = out;
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      if (Math.abs(cr) / L <= tol) { pts.splice(i, 1); changed = true; break; }
    }
  }
  return pts;
}

/**
 * Profil katısı: rings[0] dış halka, sonrakiler delikler ([x,y] dizileri; yön önemsiz, normalleştirilir).
 * Z = z0 tabanından h yüksekliğe (h < 0: aşağı). Kapaklar three.js ShapeUtils (earcut) ile üçgenlenir.
 * @returns ağ (su geçirmez, dışa dönük) — profil geçersizse Error
 */
export function extrudeRings(rings, z0, h) {
  if (!(Math.abs(h) > 0)) throw new Error(N_('Yükseklik sıfır olamaz'));
  const lim = ringTol(rings);
  let rs = rings.map((r) => cleanRing(r, lim.tol)).filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > lim.area);
  if (!rs.length) throw new Error(N_('Profil geçersiz (alan sıfır)'));
  rs = rs.map((r, i) => ((ringArea(r) > 0) === (i === 0) ? r : r.slice().reverse())); // dış CCW, delik CW
  const za = h > 0 ? z0 : z0 + h, zb = h > 0 ? z0 + h : z0;
  const pos = [], tri = [];
  const base = [];
  let n = 0;
  for (const r of rs) { base.push(n); for (const p of r) pos.push(p[0], p[1], za); n += r.length; }
  for (const r of rs) for (const p of r) pos.push(p[0], p[1], zb);
  // kapaklar (earcut: dış + delikler; dönüş üçgen köşeleri birleşik numaralarla)
  const [ox, oy] = rs[0][0], v2 = (p) => new Vector2(p[0] - ox, p[1] - oy); // yerel: earcut alan işaretini mutlak koordinattan hesaplar
  const contour = rs[0].map(v2);
  const holes = rs.slice(1).map((r) => r.map(v2));
  const faces = ShapeUtils.triangulateShape(contour, holes);
  if (!faces.length) throw new Error(N_('Profil üçgenlenemedi'));
  for (const [a, b, c] of faces) {
    // ShapeUtils üçgenleri dış halkanın yönünde (CCW) döndürür; alan işaretine göre güvenceye alınır
    const A = flatIdx(a), B = flatIdx(b), C = flatIdx(c);
    const ccw = (pos[B * 3] - pos[A * 3]) * (pos[C * 3 + 1] - pos[A * 3 + 1]) - (pos[B * 3 + 1] - pos[A * 3 + 1]) * (pos[C * 3] - pos[A * 3]) > 0;
    if (ccw) { tri.push(A, C, B); tri.push(A + n, B + n, C + n); } else { tri.push(A, B, C); tri.push(A + n, C + n, B + n); }
  }
  // yanlar: dış halka CCW → dışa dönük dörtgen (a, b, b', a')
  rs.forEach((r, k) => {
    const s = base[k], L = r.length;
    for (let i = 0; i < L; i++) {
      const a = s + i, b = s + (i + 1) % L;
      tri.push(a, b, b + n, a, b + n, a + n);
    }
  });
  return makeMesh(pos, tri);
}
function flatIdx(i) { return i; } // ShapeUtils numaraları dış halka + delikler sırasıyla birleşik dizidir (pos ile aynı)

/**
 * Döndürme katısı: XY düzlemindeki kapalı halka, XY düzlemindeki bir eksen (p0 noktası, d yönü) etrafında angle radyan
 * döndürülür (0 < angle ≤ 2π). Profil eksenin tek tarafında olmalıdır (eksen üzerindeki köşeler tek köşeye indirgenir).
 * Kısmi açıda iki uç kapak eklenir. seg: tam tur için bölüm sayısı (açıyla orantılı).
 */
export function revolveRing(ring, p0, d, angle = TAU, seg = 48) { return revolveRings([ring], p0, d, angle, seg); }

/** revolveRing'in delikli hâli: rings[0] dış halka, sonrakiler delik (tam turda iç boşluk, kısmi açıda delikli uç kapaklar) */
export function revolveRings(rings, p0, d, angle = TAU, seg = 48) {
  const dl = Math.hypot(d[0], d[1]);
  if (!(dl > 0)) throw new Error(N_('Dönme ekseni geçersiz'));
  const ax = [d[0] / dl, d[1] / dl];
  const nx = [-ax[1], ax[0]]; // eksene dik (XY'de)
  angle = Math.min(TAU, Math.abs(+angle || TAU)) * (angle < 0 ? -1 : 1);
  const full = Math.abs(Math.abs(angle) - TAU) < 1e-12;
  let scale = 1e-12;
  for (const ring of rings) for (const p of ring) scale = Math.max(scale, Math.hypot(p[0] - p0[0], p[1] - p0[1]));
  const bad = (r) => r.length < 3 || Math.abs(ringArea(r)) <= scale * scale * 1e-18;
  let rs = rings.map((ring) => cleanRing(ring.map((p) => [(p[0] - p0[0]) * ax[0] + (p[1] - p0[1]) * ax[1], (p[0] - p0[0]) * nx[0] + (p[1] - p0[1]) * nx[1]]), scale * 1e-12));
  if (bad(rs[0])) throw new Error(N_('Profil geçersiz (alan sıfır)'));
  rs = rs.filter((r, i) => !i || !bad(r));
  const tol = scale * 1e-9;
  let rmin = Infinity, rmax = -Infinity;
  for (const p of rs[0]) { if (p[1] < rmin) rmin = p[1]; if (p[1] > rmax) rmax = p[1]; }
  if (rmin < -tol && rmax > tol) throw new Error(N_('Profil dönme eksenini kesiyor (eksenin tek tarafında olmalı)'));
  const side = rmax > tol ? 1 : -1;
  rs = rs.map((r, i) => {
    const q = r.map((p) => [p[0], Math.abs(p[1]) <= tol ? 0 : p[1] * side]); // r ≥ 0
    return (ringArea(q) > 0) === (i === 0) ? q : q.reverse(); // (u, r) düzleminde dış CCW, delik CW
  });
  const uv = rs.flat();
  const nSeg = Math.max(3, Math.ceil((seg * Math.abs(angle)) / TAU));
  const steps = full ? nSeg : nSeg + 1;
  const W = makeWelder(0);
  const idx = []; // idx[k][i]
  const point = (u, r, th) => {
    // P = p0 + u·â + r·side·(cos θ · n̂ + sin θ · ẑ)  (n̂ = ẑ × â; θ > 0: â etrafında sağ el kuralı)
    const c = Math.cos(th), s = Math.sin(th);
    return [p0[0] + u * ax[0] + r * c * nx[0] * side, p0[1] + u * ax[1] + r * c * nx[1] * side, r * s * side];
  };
  const axisIds = new Map();
  for (let k = 0; k < steps; k++) {
    const th = (angle * k) / nSeg;
    idx.push(uv.map(([u, r]) => {
      if (r === 0) { if (!axisIds.has(u)) { const p = point(u, 0, 0); axisIds.set(u, W.add(p[0], p[1], p[2])); } return axisIds.get(u); }
      const p = point(u, r, th);
      return W.add(p[0], p[1], p[2]);
    }));
  }
  const tri = [];
  const add = (a, b, c) => { if (a !== b && b !== c && a !== c) tri.push(a, b, c); };
  for (let k = 0; k < nSeg; k++) {
    const A = idx[k], B = idx[full ? (k + 1) % nSeg : k + 1];
    let o = 0;
    for (const r of rs) {
      for (let i = 0; i < r.length; i++) { const p = o + i, q = o + (i + 1) % r.length; add(A[p], A[q], B[q]); add(A[p], B[q], B[p]); }
      o += r.length;
    }
  }
  if (!full) {
    const faces = ShapeUtils.triangulateShape(rs[0].map((p) => new Vector2(p[0], p[1])), rs.slice(1).map((r) => r.map((p) => new Vector2(p[0], p[1]))));
    const s0 = idx[0], s1 = idx[steps - 1];
    for (const [a, b, c] of faces) { add(s0[a], s0[b], s0[c]); add(s1[a], s1[c], s1[b]); }
  }
  return orientOutward(makeMesh(W.positions(), tri));
}

// ---------------------------------------------------------------- çizim ve dışa aktarma yardımcıları
/**
 * Özellik kenarları: komşu iki üçgenin normalleri arasındaki açı > angleDeg olan kenarlar ve sınır kenarları
 * (eş düzlemli üçgenler arasındaki iç kenarlar atlanır). Dönüş: [a, b, a, b, …] köşe numaraları.
 */
export function featureEdges(m, angleDeg = 1, contour = false) {
  const P = m.pos, T = m.tri, nV = vertCount(m), nT = T.length / 3;
  const N = new Float64Array(nT * 3);
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z) || 1; N[t * 3] = x / l; N[t * 3 + 1] = y / l; N[t * 3 + 2] = z / l;
  }
  const E = new Map();
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3];
    const kk = a < b ? a * nV + b : b * nV + a;
    let L = E.get(kk); if (!L) E.set(kk, (L = [])); L.push(t);
  }
  const cosLim = Math.cos((angleDeg * Math.PI) / 180), out = [];
  for (const [kk, L] of E) {
    let keep = L.length !== 2;
    if (!keep) { const [s, t] = L; keep = N[s * 3] * N[t * 3] + N[s * 3 + 1] * N[t * 3 + 1] + N[s * 3 + 2] * N[t * 3 + 2] < cosLim; if (!keep && contour) keep = [0, 1, 2].some((k) => { const a = N[s * 3 + k], b = N[t * 3 + k]; return (a > 1e-9) !== (b > 1e-9) && Math.abs(a - b) > 1e-6; }); }
    if (keep) { const a = Math.floor(kk / nV); out.push(a, kk - a * nV); }
  }
  return out;
}

/** Kenar listesi [a,b,…] → zincirler (köşe numarası dizileri; açgözlü birleştirme) */
export function chainEdges(edges) {
  const adj = new Map();
  const n = edges.length / 2, used = new Uint8Array(n);
  for (let i = 0; i < n; i++) for (const v of [edges[i * 2], edges[i * 2 + 1]]) { let L = adj.get(v); if (!L) adj.set(v, (L = [])); L.push(i); }
  const next = (v) => { for (const i of adj.get(v) || []) if (!used[i]) return i; return -1; };
  const out = [];
  for (let s = 0; s < n; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const ch = [edges[s * 2], edges[s * 2 + 1]];
    for (let i = next(ch[ch.length - 1]); i >= 0; i = next(ch[ch.length - 1])) { used[i] = 1; ch.push(edges[i * 2] === ch[ch.length - 1] ? edges[i * 2 + 1] : edges[i * 2]); }
    for (let i = next(ch[0]); i >= 0; i = next(ch[0])) { used[i] = 1; ch.unshift(edges[i * 2] === ch[0] ? edges[i * 2 + 1] : edges[i * 2]); }
    out.push(ch);
  }
  return out;
}

/**
 * DXF POLYFACE parçaları: AutoCAD POLYFACE'te köşe/yüz sayıları (71/72) 16 bitlik; büyük ağ maxV köşeli parçalara bölünür.
 * Eş düzlemli komşu üçgenler arasındaki kenar görünmez işaretlenir (yüz kaydında negatif köşe numarası).
 * @returns [{verts: [[x,y,z]…], faces: [[i,j,k]…] (1 tabanlı; negatif = görünmez kenar başlangıcı)}]
 */
export function polyfaceChunks(m, maxV = 32000, maxF = 32000) {
  const T = m.tri, P = m.pos, nT = T.length / 3;
  const feat = new Set();
  const fe = featureEdges(m, 0.5), nV = vertCount(m);
  for (let i = 0; i < fe.length; i += 2) { const a = fe[i], b = fe[i + 1]; feat.add(a < b ? a * nV + b : b * nV + a); }
  const chunks = [];
  let cur = null, map = null;
  const start = () => { cur = { verts: [], faces: [] }; map = new Map(); chunks.push(cur); };
  start();
  for (let t = 0; t < nT; t++) {
    const tv = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const need = tv.filter((v) => !map.has(v)).length;
    if (cur.verts.length + need > maxV || cur.faces.length + 1 > maxF) start();
    const ids = tv.map((v) => {
      let i = map.get(v);
      if (i === undefined) { i = cur.verts.length + 1; map.set(v, i); cur.verts.push([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]); }
      return i;
    });
    // kenar k: tv[k] → tv[k+1]; görünmezse başlangıç köşesi negatif
    cur.faces.push(ids.map((id, k) => { const a = tv[k], b = tv[(k + 1) % 3]; return feat.has(a < b ? a * nV + b : b * nV + a) ? id : -id; }));
  }
  return chunks.filter((c) => c.faces.length);
}
