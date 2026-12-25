// Katı çekirdeği (kernel3d) — saf JavaScript BSP ağaçlı boolean (yedek çekirdek). Saf mantık, DOM yok.
// Manifold (manifold-3d, WASM) yüklenemediğinde kullanılır (bkz. manifold-backend.js). Yöntem: bağlantı düzlemi bölme ağacı
// (BSP) ile çokgen kırpma — Naylor/Thibault "BSP ağaçlarıyla küme işlemleri" fikri; Evan Wallace csg.js (MIT) düzenindeki
// union / subtract / intersect sırası örnek alınmış, kod yeniden yazılmıştır (yinelemeli; derin özyineleme yok).
// BSP çıktısı T-kavşaklı çokgenlerdir; su geçirmez ağ için son işlem: (1) toleranslı köşe kaynağı, (2) T-kavşak onarımı
// (her çokgen kenarının iç bölgesine düşen köşeler kenara eklenir), (3) kulak kırpma ile üçgenleme (sıfır alanlı üçgen
// üretmeden), (4) yön ve kapalılık denetimi, (5) eş düzlemli bölge birleştirme (mergeCoplanar: BSP'nin böldüğü yüzler
// delikli çokgen olarak yeniden üçgenlenir; zincirleme boolean'larda üçgen sayısı katlanarak büyümez).
// Kayan nokta toleransı göreli 1e-9 (ağlar işlem öncesi ortak merkeze ötelenir).
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'; // yalnız üçgenleyici: three.js'in tamamı ilk yüklemeye girmez
import { Vector2 } from 'three/src/math/Vector2.js';
import { makeMesh, meshBBox, makeWelder, checkClosed, orientOutward, translateMesh, meshVolume, meshArea, triCount } from './mesh.js';
import { localBoolean, separateSheets } from './localcsg.js';
import { N_ } from '../i18n.js';

const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;

class Poly {
  constructor(v, n, w) { this.v = v; this.n = n; this.w = w; } // v: [[x,y,z]…], düzlem n·p = w
  flip() { this.v.reverse(); this.n = [-this.n[0], -this.n[1], -this.n[2]]; this.w = -this.w; }
}

function split(n, w, eps, poly, cf, cb, f, b) {
  const V = poly.v, L = V.length;
  let pt = 0;
  const ty = new Uint8Array(L);
  for (let i = 0; i < L; i++) {
    const t = n[0] * V[i][0] + n[1] * V[i][1] + n[2] * V[i][2] - w;
    const k = t < -eps ? BACK : t > eps ? FRONT : COPLANAR;
    pt |= k; ty[i] = k;
  }
  if (pt === COPLANAR) { (n[0] * poly.n[0] + n[1] * poly.n[1] + n[2] * poly.n[2] > 0 ? cf : cb).push(poly); return; }
  if (pt === FRONT) { f.push(poly); return; }
  if (pt === BACK) { b.push(poly); return; }
  const fv = [], bv = [];
  for (let i = 0; i < L; i++) {
    const j = (i + 1) % L, ti = ty[i], tj = ty[j], vi = V[i], vj = V[j];
    if (ti !== BACK) fv.push(vi);
    if (ti !== FRONT) bv.push(vi);
    if ((ti | tj) === SPANNING) {
      const den = n[0] * (vj[0] - vi[0]) + n[1] * (vj[1] - vi[1]) + n[2] * (vj[2] - vi[2]);
      const t = (w - (n[0] * vi[0] + n[1] * vi[1] + n[2] * vi[2])) / den;
      const v = [vi[0] + (vj[0] - vi[0]) * t, vi[1] + (vj[1] - vi[1]) * t, vi[2] + (vj[2] - vi[2]) * t];
      fv.push(v); bv.push(v);
    }
  }
  if (fv.length >= 3) f.push(new Poly(fv, poly.n, poly.w));
  if (bv.length >= 3) b.push(new Poly(bv, poly.n, poly.w));
}

class Node {
  constructor() { this.n = null; this.w = 0; this.front = null; this.back = null; this.polys = []; }
}

/** BSP ağacı (yinelemeli işlemler) */
class Bsp {
  constructor(polys, eps) { this.eps = eps; this.root = new Node(); if (polys?.length) this.build(polys); }
  nodes() { const out = [], st = [this.root]; while (st.length) { const n = st.pop(); out.push(n); if (n.front) st.push(n.front); if (n.back) st.push(n.back); } return out; }
  build(polys) {
    const eps = this.eps, st = [[this.root, polys]];
    while (st.length) {
      const [node, ps] = st.pop();
      if (!ps.length) continue;
      // düzlemi veren çokgen doğrudan düğüme konur: art arda işlemlerde köşesi kendi düzleminden eps'ten çok sapan şerit, bölünerek
      // alt düğüme geçer ve ağaç bellek bitene kadar büyürdü
      let i0 = 0;
      if (!node.n) { node.n = ps[0].n.slice(); node.w = ps[0].w; node.polys.push(ps[0]); i0 = 1; }
      const f = [], b = [];
      for (let i = i0; i < ps.length; i++) split(node.n, node.w, eps, ps[i], node.polys, node.polys, f, b);
      if (f.length) st.push([node.front ||= new Node(), f]);
      if (b.length) st.push([node.back ||= new Node(), b]);
    }
  }
  /** Bu katının içinde kalan parçaları atar (kopya değil, yeni dizi döner) */
  clipPolys(polys) {
    const eps = this.eps, out = [], st = [[this.root, polys]];
    while (st.length) {
      const [node, ps] = st.pop();
      if (!node.n) { for (const p of ps) out.push(p); continue; }
      const f = [], b = [];
      for (const p of ps) split(node.n, node.w, eps, p, f, b, f, b);
      if (f.length) { if (node.front) st.push([node.front, f]); else for (const p of f) out.push(p); }
      if (b.length && node.back) st.push([node.back, b]);
    }
    return out;
  }
  clipTo(other) { for (const n of this.nodes()) n.polys = other.clipPolys(n.polys); }
  invert() {
    for (const n of this.nodes()) {
      for (const p of n.polys) p.flip();
      if (n.n) { n.n = [-n.n[0], -n.n[1], -n.n[2]]; n.w = -n.w; }
      const t = n.front; n.front = n.back; n.back = t;
    }
  }
  all() { const out = []; for (const n of this.nodes()) for (const p of n.polys) out.push(p); return out; }
}

/** Ağ → çokgenler (sıfır alanlı üçgenler atılır) */
function meshToPolys(m, eps) {
  const P = m.pos, T = m.tri, out = [];
  for (let i = 0; i < T.length; i += 3) {
    const a = [P[T[i] * 3], P[T[i] * 3 + 1], P[T[i] * 3 + 2]], b = [P[T[i + 1] * 3], P[T[i + 1] * 3 + 1], P[T[i + 1] * 3 + 2]], c = [P[T[i + 2] * 3], P[T[i + 2] * 3 + 1], P[T[i + 2] * 3 + 2]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    if (!(l > eps * eps)) continue;
    const n = [nx / l, ny / l, nz / l];
    // düzlem sabiti üç köşenin ortalamasından (yuvarlama hatası dengelenir)
    const w = (n[0] * (a[0] + b[0] + c[0]) + n[1] * (a[1] + b[1] + c[1]) + n[2] * (a[2] + b[2] + c[2])) / 3;
    out.push(new Poly([a, b, c], n, w));
  }
  return out;
}

/**
 * Çokgenler → su geçirmez üçgen ağı (kaynak, T-kavşak onarımı, kulak kırpma).
 * @param {Poly[]|{v, n}[]} polys  düzlemsel dışbükey (ya da en azından basit) çokgenler
 * @param {number} tol  kaynak / kavşak toleransı
 */
export function polysToMesh(polys, tol) {
  const W = makeWelder(tol);
  let loops = [];
  for (const p of polys) {
    const ids = [];
    for (const v of p.v) { const id = W.add(v[0], v[1], v[2]); if (ids[ids.length - 1] !== id) ids.push(id); }
    while (ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
    if (ids.length >= 3) loops.push({ ids, n: p.n });
  }
  const P = W.pos;
  loops = fixTJunctions(loops, P, tol);
  const tri = [];
  for (const L of loops) earClip(L.ids, L.n, P, tol, tri);
  return makeMesh(W.positions(), tri);
}

/** Noktaların kutu ağacı: bir doğru parçasının tol yakınından geçtiği yapraklardaki noktalar */
function pointTree(P) {
  const n = P.length / 3, ix = Uint32Array.from({ length: n }, (_, i) => i);
  const make = (lo, hi) => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let s = lo; s < hi; s++) for (let k = 0; k < 3; k++) { const v = P[ix[s] * 3 + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
    if (hi - lo <= 8) return { b, lo, hi };
    let k = 0;
    for (let q = 1; q < 3; q++) if (b[q + 3] - b[q] > b[k + 3] - b[k]) k = q;
    ix.subarray(lo, hi).sort((x, y) => P[x * 3 + k] - P[y * 3 + k]);
    const m = (lo + hi) >> 1;
    return { b, l: make(lo, m), r: make(m, hi) };
  };
  const root = n ? make(0, n) : null;
  return {
    nearSegment(a, d, tol, fn) {
      const st = root ? [root] : [];
      while (st.length) {
        const q = st.pop(), b = q.b;
        let t0 = 0, t1 = 1;
        for (let k = 0; k < 3 && t0 <= t1; k++) {
          const lo = b[k] - 2 * tol - a[k], hi = b[k + 3] + 2 * tol - a[k];
          if (d[k] === 0) { if (lo > 0 || hi < 0) t1 = -1; continue; }
          const u = lo / d[k], v = hi / d[k];
          t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
        }
        if (t0 > t1) continue;
        if (q.l) st.push(q.l, q.r); else for (let s = q.lo; s < q.hi; s++) fn(ix[s]);
      }
    },
  };
}

/** Her çokgen kenarının iç bölgesine (tol içinde) düşen köşeleri kenara ekler */
function fixTJunctions(loops, P, tol) {
  const nV = P.length / 3;
  if (!nV) return loops;
  // karşı yönlü eşi tam olan kenarda T-kavşağı yoktur: yalnız eşsiz kenarlar aranır (şerit üçgen sonradan atılır, sayılmaz)
  const cnt = new Map();
  const thin = ([a, b, c]) => {
    const u = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]), v = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) <= 2 * tol * Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]));
  };
  for (const { ids } of loops) if (ids.length > 3 || !thin(ids)) for (let k = 0; k < ids.length; k++) { const q = ids[k] * nV + ids[(k + 1) % ids.length]; cnt.set(q, (cnt.get(q) || 0) + 1); }
  let T = null;
  const memo = new Map(); // "küçük,büyük" → küçük→büyük yönünde sıralı ara köşeler
  const onEdge = (i, j) => {
    const lo0 = Math.min(i, j), hi0 = Math.max(i, j), key = lo0 * nV + hi0;
    let base = memo.get(key);
    if (!base) {
      base = cnt.get(lo0 * nV + hi0) === cnt.get(hi0 * nV + lo0) ? [] : edgeHits(lo0, hi0);
      memo.set(key, base);
    }
    return i < j || !base.length ? base : base.slice().reverse();
  };
  const edgeHits = (i, j) => {
    const a = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], d = [P[j * 3] - a[0], P[j * 3 + 1] - a[1], P[j * 3 + 2] - a[2]], L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const hit = [];
    if (L2 > 0) (T ||= pointTree(P)).nearSegment(a, d, tol, (v) => {
      if (v === i || v === j) return;
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      const t = ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / L2;
      if (t <= 0 || t >= 1) return;
      const px = a[0] + d[0] * t - x, py = a[1] + d[1] * t - y, pz = a[2] + d[2] * t - z;
      if (px * px + py * py + pz * pz <= tol * tol) hit.push([t, v]);
    });
    hit.sort((p, q) => p[0] - q[0]);
    return hit.map((h) => h[1]);
  };
  for (const L of loops) {
    const ids = L.ids, out = [];
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k], j = ids[(k + 1) % ids.length];
      out.push(i);
      for (const v of onEdge(i, j)) if (out[out.length - 1] !== v) out.push(v);
    }
    while (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
    L.ids = out;
  }
  return loops.filter((L) => L.ids.length >= 3);
}

/** Kulak kırpma (çokgen düzleminde 2B izdüşüm); sıfır alanlı kulak üretmez. Takılırsa yelpazeyle tamamlar. */
function earClip(ids, n, P, tol, out) {
  // izdüşüm: normalin en büyük bileşeni atılır; yön korunur
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  const [u, v] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [2, 0];
  const sgn = (az >= ax && az >= ay ? n[2] : ax >= ay ? n[0] : n[1]) >= 0 ? 1 : -1;
  const X = (i) => P[i * 3 + u], Y = (i) => P[i * 3 + v] * sgn;
  let poly = ids.slice();
  const area2 = (a, b, c) => (X(b) - X(a)) * (Y(c) - Y(a)) - (Y(b) - Y(a)) * (X(c) - X(a));
  // yinelenen köşe (aynı numara iki kez) içeren çokgen: önce ikiye ayrılır
  const seen = new Map();
  for (let k = 0; k < poly.length; k++) {
    const id = poly[k];
    if (seen.has(id)) {
      const s = seen.get(id);
      const inner = poly.slice(s, k), outer = poly.slice(0, s).concat(poly.slice(k));
      earClip(inner, n, P, tol, out);
      earClip(outer, n, P, tol, out);
      return;
    }
    seen.set(id, k);
  }
  const eps = tol * tol;
  let guard = poly.length * poly.length + 10;
  while (poly.length > 3 && guard-- > 0) {
    const m = poly.length;
    let cut = -1;
    for (let k = 0; k < m && cut < 0; k++) {
      const a = poly[(k + m - 1) % m], b = poly[k], c = poly[(k + 1) % m];
      if (area2(a, b, c) <= eps) continue; // içbükey ya da doğrusal
      let inside = false;
      for (let q = 0; q < m && !inside; q++) {
        const p = poly[q];
        if (p === a || p === b || p === c) continue;
        const d1 = area2(a, b, p), d2 = area2(b, c, p), d3 = area2(c, a, p);
        if (d1 >= -eps && d2 >= -eps && d3 >= -eps) inside = true;
      }
      if (!inside) cut = k;
    }
    if (cut < 0) break;
    const a = poly[(cut + m - 1) % m], b = poly[cut], c = poly[(cut + 1) % m];
    out.push(a, b, c);
    poly.splice(cut, 1);
  }
  if (poly.length === 3) { if (Math.abs(area2(poly[0], poly[1], poly[2])) > eps) out.push(poly[0], poly[1], poly[2]); return; }
  // takıldı (sayısal olarak doğrusal kalan köşeler): kalan çokgen sıfır alanlıysa atılır, değilse yelpaze
  let tot = 0;
  for (let k = 1; k + 1 < poly.length; k++) tot += area2(poly[0], poly[k], poly[k + 1]);
  if (Math.abs(tot) <= eps * poly.length) return;
  for (let k = 1; k + 1 < poly.length; k++) if (Math.abs(area2(poly[0], poly[k], poly[k + 1])) > eps) out.push(poly[0], poly[k], poly[k + 1]);
}

/**
 * Eş düzlemli bölge birleştirme (BSP parçalanmasını geri alır). Kapalı, dışa dönük ağda kenar komşuluğuyla bağlı ve aynı
 * düzlemde (tüm köşeler tohum üçgenin düzlemine ≤ tol) kalan üçgenler tek bölge sayılır; bölgenin sınır halkaları
 * (dış + delikler) çıkarılır, bölge içi köşeler atılır, yalnız iki bölgeye değen ve sınırda doğrusal kalan köşeler
 * (ör. kesici düzlemlerinin plaka kenarında bıraktığı noktalar) halkadan çıkarılır, halkalar earcut (three.js ShapeUtils)
 * ile delikli olarak yeniden üçgenlenir. Sonuç polysToMesh'ten geçer (kaynak + T-kavşak onarımı: komşu bölgede kalan
 * bir köşe karşı kenara yeniden eklenir), böylece su geçirmezlik korunur. Bölge düzeyinde alan, ağ düzeyinde kapalılık
 * ve hacim denetlenir; tutmazsa ilgili bölge (ya da tüm ağ) özgün üçgenleriyle kalır.
 * @param {{pos, tri}} m  kapalı, dışa dönük ağ
 * @param {number} tol  düzlem / kaynak toleransı
 * @returns {{pos, tri}}
 */
export function mergeCoplanar(m, tol) {
  const P = m.pos, T = m.tri, nT = T.length / 3, nV = P.length / 3;
  if (nT < 4 || !checkClosed(m).closed) return m;
  if (!tol) { const b = meshBBox(m); tol = b ? Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) * 4e-9 : 1e-12; }
  const N = new Float64Array(nT * 3), A = new Float64Array(nT);
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    A[t] = l / 2;
    if (l > 0) { N[t * 3] = nx / l; N[t * 3 + 1] = ny / l; N[t * 3 + 2] = nz / l; }
  }
  // yönlü kenar → üçgen
  const edge = new Map();
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) edge.set(T[t * 3 + k] * nV + T[t * 3 + (k + 1) % 3], t);
  // bölgeler: tohum üçgenin düzlemine göre taşma (sapma birikmez)
  const grp = new Int32Array(nT).fill(-1), groups = [];
  for (let s = 0; s < nT; s++) {
    if (grp[s] >= 0) continue;
    const g = groups.length, list = [s];
    grp[s] = g;
    const n = [N[s * 3], N[s * 3 + 1], N[s * 3 + 2]], q = T[s * 3] * 3;
    const w = n[0] * P[q] + n[1] * P[q + 1] + n[2] * P[q + 2];
    const flat = A[s] > 0;
    for (let h = 0; h < list.length && flat; h++) {
      const t = list[h];
      for (let k = 0; k < 3; k++) {
        const u = edge.get(T[t * 3 + (k + 1) % 3] * nV + T[t * 3 + k]);
        if (u === undefined || grp[u] >= 0 || !(A[u] > 0)) continue;
        if (n[0] * N[u * 3] + n[1] * N[u * 3 + 1] + n[2] * N[u * 3 + 2] <= 0.5) continue;
        let ok = true;
        for (let j = 0; j < 3 && ok; j++) { const p = T[u * 3 + j] * 3; ok = Math.abs(n[0] * P[p] + n[1] * P[p + 1] + n[2] * P[p + 2] - w) <= tol; }
        if (ok) { grp[u] = g; list.push(u); }
      }
    }
    groups.push({ tris: list, n });
  }
  if (groups.length === nT) return m; // birleşecek bölge yok
  // köşe başına değen bölge sayısı (en çok 3'e kadar ayırt edilir)
  const vg = new Int32Array(nV * 3).fill(-1), vgc = new Uint8Array(nV);
  for (let t = 0; t < nT; t++) {
    const g = grp[t];
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k];
      if (vgc[v] >= 3) continue;
      let seen = false;
      for (let j = 0; j < vgc[v]; j++) if (vg[v * 3 + j] === g) seen = true;
      if (!seen) { vg[v * 3 + vgc[v]] = g; vgc[v]++; }
    }
  }
  const V = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const polys = [];
  const keep = (list) => { for (const t of list) polys.push({ v: [V(T[t * 3]), V(T[t * 3 + 1]), V(T[t * 3 + 2])], n: [N[t * 3], N[t * 3 + 1], N[t * 3 + 2]] }); };
  for (const G of groups) {
    if (G.tris.length < 2) { keep(G.tris); continue; }
    const loops = groupLoops(G, grp, edge, T, nV);
    if (!loops) { keep(G.tris); continue; }
    const tris = triangulateRegion(loops, G.n, P, vgc, tol);
    let a0 = 0, a1 = 0;
    for (const t of G.tris) a0 += A[t];
    if (tris) for (const [a, b, c] of tris) a1 += triArea3(a, b, c);
    if (!tris || Math.abs(a1 - a0) > 1e-9 * Math.max(a0, tol * tol) + tol * tol * 16) { keep(G.tris); continue; }
    for (const [a, b, c] of tris) polys.push({ v: [a, b, c], n: G.n });
  }
  const out = orientOutward(polysToMesh(polys, tol));
  const v0 = meshVolume(m), v1 = meshVolume(out);
  if (!checkClosed(out).closed || Math.abs(v1 - v0) > 1e-9 * Math.abs(v0) + 4 * tol * meshArea(m) || triCount(out) >= nT) return m;
  return out;
}

function triArea3(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** Bölgenin sınır halkaları (yönlü sınır kenarları zincirlenir). Sıkışık köşe (iki çıkış kenarı) varsa null. */
function groupLoops(G, grp, edge, T, nV) {
  const g = grp[G.tris[0]], next = new Map();
  for (const t of G.tris) {
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3];
      const u = edge.get(b * nV + a);
      if (u !== undefined && grp[u] === g) continue;
      if (next.has(a)) return null;
      next.set(a, b);
    }
  }
  const loops = [], used = new Set();
  for (const s of next.keys()) {
    if (used.has(s)) continue;
    const L = [];
    let v = s;
    while (!used.has(v)) { used.add(v); L.push(v); v = next.get(v); if (v === undefined) return null; }
    if (v !== s || L.length < 3) return null;
    loops.push(L);
  }
  return loops.length ? loops : null;
}

/** Düzlemsel bölge halkalarını (dış + delik) earcut ile üçgenler; [[a,b,c]…] (3B noktalar, normal yönünde) ya da null */
function triangulateRegion(loops, n, P, vgc, tol) {
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  const [u, v] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [2, 0];
  const sgn = (az >= ax && az >= ay ? n[2] : ax >= ay ? n[0] : n[1]) >= 0 ? 1 : -1;
  const X = (i) => P[i * 3 + u], Y = (i) => P[i * 3 + v] * sgn;
  // iki bölgeye değen, sınırda doğrusal köşeler atılır (komşu bölgede kalırsa polysToMesh T-kavşak onarımı geri ekler)
  const tol2 = tol * tol;
  const slim = loops.map((L) => {
    const out = [];
    for (let k = 0; k < L.length; k++) {
      const p = L[(k + L.length - 1) % L.length], c = L[k], q = L[(k + 1) % L.length];
      if (vgc[c] === 2) {
        const dx = P[q * 3] - P[p * 3], dy = P[q * 3 + 1] - P[p * 3 + 1], dz = P[q * 3 + 2] - P[p * 3 + 2];
        const ex = P[c * 3] - P[p * 3], ey = P[c * 3 + 1] - P[p * 3 + 1], ez = P[c * 3 + 2] - P[p * 3 + 2];
        const L2 = dx * dx + dy * dy + dz * dz, t = L2 > 0 ? (ex * dx + ey * dy + ez * dz) / L2 : -1;
        const cx = ey * dz - ez * dy, cy = ez * dx - ex * dz, cz = ex * dy - ey * dx;
        if (t > 0 && t < 1 && (cx * cx + cy * cy + cz * cz) / L2 <= tol2) continue;
      }
      out.push(c);
    }
    return out.length >= 3 ? out : L;
  });
  const area = (L) => { let s = 0; for (let k = 0; k < L.length; k++) { const a = L[k], b = L[(k + 1) % L.length]; s += X(a) * Y(b) - X(b) * Y(a); } return s / 2; };
  const inside = (x, y, L) => {
    let c = false;
    for (let k = 0, j = L.length - 1; k < L.length; j = k++) {
      const xi = X(L[k]), yi = Y(L[k]), xj = X(L[j]), yj = Y(L[j]);
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const outers = [], holes = [];
  for (const L of slim) { const s = area(L); if (Math.abs(s) <= tol2) continue; (s > 0 ? outers : holes).push({ L, s: Math.abs(s), holes: [] }); }
  if (!outers.length) return null;
  for (const H of holes) {
    // deliğin içinde olduğu en küçük dış halka (deliğin bir köşesinin yerine kenar orta noktası: dokunan köşeler yanıltmasın)
    const a = H.L[0], b = H.L[1], x = (X(a) + X(b)) / 2, y = (Y(a) + Y(b)) / 2;
    let best = null;
    for (const O of outers) if ((!best || O.s < best.s) && inside(x, y, O.L)) best = O;
    if (!best) return null;
    best.holes.push(H.L);
  }
  const res = [];
  for (const O of outers) {
    const all = O.L.concat(...O.holes);
    const contour = O.L.map((i) => new Vector2(X(i), Y(i)));
    const hs = O.holes.map((L) => L.map((i) => new Vector2(X(i), Y(i))));
    const faces = ShapeUtils.triangulateShape(contour, hs);
    if (contour.length !== O.L.length || hs.some((h, k) => h.length !== O.holes[k].length)) return null;
    for (const [a, b, c] of faces) {
      const ia = all[a], ib = all[b], ic = all[c];
      const s = (X(ib) - X(ia)) * (Y(ic) - Y(ia)) - (Y(ib) - Y(ia)) * (X(ic) - X(ia));
      if (s === 0) continue;
      const pa = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]], pb = [P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], pc = [P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]];
      res.push(s > 0 ? [pa, pb, pc] : [pa, pc, pb]);
    }
  }
  return res;
}

/** Göreli tolerans: kutu köşegeninin 1e-9'u; büyük koordinatta (UTM metre) girdinin kendi yuvarlama hatasından küçük olamaz */
export function toleranceOf(b, k = 1) {
  const size = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) || 1;
  return Math.max(size * 1e-9, Math.max(...b.map(Math.abs)) * 1e-15) * k;
}

/** Genel ağ onarımı: kaynak + T-kavşak + yeniden üçgenleme + yön (ör. earcut'un atladığı doğrusal köşeler) */
export function healMesh(m, tol) {
  if (!tol) { const b = meshBBox(m); tol = b ? toleranceOf(b) : 1e-12; }
  const polys = meshToPolys(m, tol);
  return orientOutward(polysToMesh(polys, tol));
}

/**
 * Boolean işlem (yerleşik çekirdek). Önce yerel kesim (localcsg.js: yalnız kesişen üçgenler bölünür); sonuç kapalı çıkmazsa
 * ya da girdi kapalı değilse BSP ağacı. Bir çizgide değen gövdelerin ortak kenarları ayrılır (separateSheets).
 * @param {'union'|'subtract'|'intersect'} kind
 * @param {{pos, tri}[]} meshes  union/intersect: hepsi; subtract: ilk ağdan diğerleri çıkarılır
 * @param {{merge?: boolean, method?: 'auto'|'bsp'|'local'}} o
 * @returns {{mesh, closed: boolean, check, method}}
 */
export function csgBoolean(kind, meshes, { merge = true, method = 'auto' } = {}) {
  if (!meshes.length) throw new Error(N_('Boolean için katı yok'));
  if (!['union', 'subtract', 'intersect'].includes(kind)) throw new Error('Bilinmeyen boolean işlemi: ' + kind);
  // ortak merkeze öteleme + göreli tolerans
  const bb = meshes.map(meshBBox).filter(Boolean);
  if (!bb.length) throw new Error(N_('Boş katı'));
  const B = [Math.min(...bb.map((b) => b[0])), Math.min(...bb.map((b) => b[1])), Math.min(...bb.map((b) => b[2])), Math.max(...bb.map((b) => b[3])), Math.max(...bb.map((b) => b[4])), Math.max(...bb.map((b) => b[5]))];
  const c = [(B[0] + B[3]) / 2, (B[1] + B[4]) / 2, (B[2] + B[5]) / 2];
  const eps = toleranceOf(B), tol = eps * 4;
  const local = meshes.map((m) => translateMesh(m, -c[0], -c[1], -c[2]));
  const done = (m, how) => { const mesh = translateMesh(separateSheets(m), c[0], c[1], c[2]), check = checkClosed(mesh); return { mesh, closed: check.closed, check, method: how }; };
  let first = null;
  if (method !== 'bsp' && (method === 'local' || meshes.every((m) => checkClosed(m).closed))) {
    first = done(localChain(kind, local, eps, tol, merge), 'local');
    if (first.closed || !first.mesh.tri.length || method === 'local') return first;
  }
  const second = done(bspBoolean(kind, local, eps, tol, merge), 'bsp');
  const best = !first || second.closed || second.check.boundary + second.check.nonManifold < first.check.boundary + first.check.nonManifold ? second : first;
  return best.closed || !first ? best : wideRetry(kind, local, eps, B, best, done) || best;
}

/**
 * Büyük koordinatta (UTM) art arda işlemlerin biriken yuvarlaması, eş düzlemli olması gereken yüzleri toleranstan biraz fazla ayırır ve
 * sonuç kapanmaz. Kutu köşegeninin 4e-6'sını aşmayan daha geniş toleransla yinelenir; hacmi koruyan kapalı sonuç yoksa null.
 */
function wideRetry(kind, local, eps, B, best, done) {
  const cap = 4e-6 * Math.hypot(B[3] - B[0], B[4] - B[1], B[5] - B[2]), v = meshVolume(best.mesh), area = local.reduce((s, m) => s + meshArea(m), 0);
  for (const k of [300, 1000, 3000]) {
    if (eps * k > cap) break;
    const r = done(localChain(kind, local, eps * k, eps * k * 4, false), 'local');
    if (r.closed && r.mesh.tri.length && Math.abs(meshVolume(r.mesh) - v) <= area * eps * k) return r;
  }
  return null;
}

function localChain(kind, L, eps, tol, merge) {
  let acc = L[0];
  for (let i = 1; i < L.length; i++) {
    const parts = localBoolean(kind, acc, L[i], eps);
    acc = polysToMesh(parts, tol);
    // tolerans sınırında kalan şeritler kenar açabilir: dilimler biraz daha geniş kaynakla yeniden birleştirilir
    for (const k of [3, 10, 30]) {
      const c = checkClosed(acc);
      if (!acc.tri.length || c.boundary + c.degenerate === 0) break;
      const wide = polysToMesh(parts, tol * k);
      if (checkClosed(wide).boundary === 0) acc = wide;
    }
    if (merge) acc = mergeCoplanar(acc, tol);
  }
  return acc;
}

function bspBoolean(kind, local, eps, tol, merge) {
  let acc = new Bsp(meshToPolys(local[0], eps), eps);
  for (let i = 1; i < local.length; i++) {
    const b = new Bsp(meshToPolys(local[i], eps), eps);
    const a = acc;
    if (kind === 'union') {
      a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all());
    } else if (kind === 'subtract') {
      a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert();
    } else if (kind === 'intersect') {
      a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); a.build(b.all()); a.invert();
    }
    // ara sonuç düz çokgen listesinden yeniden kurulur (ağaç dengesi + sonraki işlenen için temiz düğümler);
    // çok işlenenli zincirde eş düzlemli parçalar her adımda birleştirilir (parça sayısı işlem başına katlanmasın)
    if (merge && i + 1 < local.length) acc = new Bsp(meshToPolys(mergeCoplanar(orientOutward(polysToMesh(a.all(), tol)), tol), eps), eps);
    else acc = new Bsp(a.all(), eps);
  }
  let mesh = polysToMesh(acc.all(), tol);
  mesh = orientOutward(mesh);
  if (merge) mesh = mergeCoplanar(mesh, tol);
  return mesh;
}
