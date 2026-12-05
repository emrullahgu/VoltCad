// Katı çekirdeği (kernel3d) — saf JavaScript BSP ağaçlı boolean (yedek çekirdek). Saf mantık, DOM yok.
// Manifold (manifold-3d, WASM) yüklenemediğinde kullanılır (bkz. manifold-backend.js). Yöntem: bağlantı düzlemi bölme ağacı
// (BSP) ile çokgen kırpma — Naylor/Thibault "BSP ağaçlarıyla küme işlemleri" fikri; Evan Wallace csg.js (MIT) düzenindeki
// union / subtract / intersect sırası örnek alınmış, kod yeniden yazılmıştır (yinelemeli; derin özyineleme yok).
// BSP çıktısı T-kavşaklı çokgenlerdir; su geçirmez ağ için son işlem: (1) toleranslı köşe kaynağı, (2) T-kavşak onarımı
// (her çokgen kenarının iç bölgesine düşen köşeler kenara eklenir), (3) kulak kırpma ile üçgenleme (sıfır alanlı üçgen
// üretmeden), (4) yön ve kapalılık denetimi. Sınırlar: eş düzlemli parçalar birleştirilmez (üçgen sayısı artar);
// kayan nokta toleransı göreli 1e-9 (ağlar işlem öncesi ortak merkeze ötelenir).
import { makeMesh, meshBBox, makeWelder, checkClosed, orientOutward, translateMesh } from './mesh.js';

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
      if (!node.n) { node.n = ps[0].n.slice(); node.w = ps[0].w; }
      const f = [], b = [];
      for (const p of ps) split(node.n, node.w, eps, p, node.polys, node.polys, f, b);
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

/** Her çokgen kenarının iç bölgesine (tol içinde) düşen köşeleri kenara ekler */
function fixTJunctions(loops, P, tol) {
  const nV = P.length / 3;
  if (!nV) return loops;
  // eksen başına sıralı köşe dizileri: kenar kutusunun en dar ekseninde ikili aramayla aday
  const ord = [0, 1, 2].map((k) => { const a = new Uint32Array(nV); for (let i = 0; i < nV; i++) a[i] = i; return a.sort((x, y) => P[x * 3 + k] - P[y * 3 + k]); });
  const lower = (k, v) => { const a = ord[k]; let lo = 0, hi = nV; while (lo < hi) { const mid = (lo + hi) >> 1; if (P[a[mid] * 3 + k] < v) lo = mid + 1; else hi = mid; } return lo; };
  const memo = new Map(); // "küçük,büyük" → küçük→büyük yönünde sıralı ara köşeler
  const onEdge = (i, j) => {
    const lo0 = Math.min(i, j), hi0 = Math.max(i, j), key = lo0 * nV + hi0;
    let base = memo.get(key);
    if (!base) {
      base = edgeHits(lo0, hi0);
      memo.set(key, base);
    }
    return i < j || !base.length ? base : base.slice().reverse();
  };
  const edgeHits = (i, j) => {
    let hit = [];
    {
      const a = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], b = [P[j * 3], P[j * 3 + 1], P[j * 3 + 2]];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const lo = [0, 1, 2].map((k) => Math.min(a[k], b[k]) - tol), hi = [0, 1, 2].map((k) => Math.max(a[k], b[k]) + tol);
      let k = 0;
      for (let q = 1; q < 3; q++) if (hi[q] - lo[q] < hi[k] - lo[k]) k = q;
      if (L2 > 0) {
        for (let s = lower(k, lo[k]); s < nV; s++) {
          const v = ord[k][s];
          if (P[v * 3 + k] > hi[k]) break;
          if (v === i || v === j) continue;
          const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
          if (x < lo[0] || x > hi[0] || y < lo[1] || y > hi[1] || z < lo[2] || z > hi[2]) continue;
          const t = ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / L2;
          if (t <= 0 || t >= 1) continue;
          const px = a[0] + d[0] * t - x, py = a[1] + d[1] * t - y, pz = a[2] + d[2] * t - z;
          if (px * px + py * py + pz * pz <= tol * tol) hit.push([t, v]);
        }
        hit.sort((p, q) => p[0] - q[0]);
      }
    }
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

/** Genel ağ onarımı: kaynak + T-kavşak + yeniden üçgenleme + yön (ör. earcut'un atladığı doğrusal köşeler) */
export function healMesh(m, tol) {
  if (!tol) { const b = meshBBox(m); tol = b ? Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) * 1e-9 : 1e-12; }
  const polys = meshToPolys(m, tol);
  return orientOutward(polysToMesh(polys, tol));
}

/**
 * Boolean işlem (saf JS BSP).
 * @param {'union'|'subtract'|'intersect'} kind
 * @param {{pos, tri}[]} meshes  union/intersect: hepsi; subtract: ilk ağdan diğerleri çıkarılır
 * @returns {{mesh, closed: boolean, check}}
 */
export function csgBoolean(kind, meshes) {
  if (!meshes.length) throw new Error('Boolean için katı yok');
  // ortak merkeze öteleme + göreli tolerans
  const bb = meshes.map(meshBBox).filter(Boolean);
  if (!bb.length) throw new Error('Boş katı');
  const B = [Math.min(...bb.map((b) => b[0])), Math.min(...bb.map((b) => b[1])), Math.min(...bb.map((b) => b[2])), Math.max(...bb.map((b) => b[3])), Math.max(...bb.map((b) => b[4])), Math.max(...bb.map((b) => b[5]))];
  const c = [(B[0] + B[3]) / 2, (B[1] + B[4]) / 2, (B[2] + B[5]) / 2];
  const size = Math.hypot(B[3] - B[0], B[4] - B[1], B[5] - B[2]) || 1;
  const eps = size * 1e-9, tol = size * 4e-9;
  const local = meshes.map((m) => translateMesh(m, -c[0], -c[1], -c[2]));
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
    } else throw new Error('Bilinmeyen boolean işlemi: ' + kind);
    // ara sonuç düz çokgen listesinden yeniden kurulur (ağaç dengesi + sonraki işlenen için temiz düğümler)
    acc = new Bsp(a.all(), eps);
  }
  let mesh = polysToMesh(acc.all(), tol);
  mesh = orientOutward(mesh);
  mesh = translateMesh(mesh, c[0], c[1], c[2]);
  const check = checkClosed(mesh);
  return { mesh, closed: check.closed, check };
}
