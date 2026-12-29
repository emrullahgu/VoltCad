// Ağ tabanlı gizli çizgi kaldırma (HLR) — FLATSHOT / DUZGORUNUS (Dalga 3B, section3d). Saf mantık: DOM yok; işçide
// (src/hlrworker.js) ya da satır içinde (Node testleri, işçi yoksa) aynı kod çalışır. Belge: docs/features/section3d.md §4
//
// Girdi: üçgen çorbası (görünür yüzeyler, örtücü) + bağımsız tel parçaları (LINE, kalınlıksız polyline…: örtülür ama
// örtmez) + bakış yönü ve yukarı vektörü (dik izdüşüm).
// Kenar adayları (üçgenlerden; sarım yönünden bağımsız):
//   - sınır kenarı (tek üçgende) ve manifold olmayan kenar (≥3 üçgen),
//   - özellik kenarı: komşu iki yüz normali arasındaki açı > featureAngle (varsayılan 30°; eş düzlemli köşegenler atılır),
//   - siluet: izdüşümde komşu iki üçgenin üçüncü köşeleri kenarın AYNI yanında (yüzey izdüşümde katlanıyor).
// Görünürlük: her kenar izdüşümde, önünde kalabilecek üçgenlerle (görünüş koordinatlarında kurulan ortak BVH üzerinde
//   kutu sorgusu) karşılaştırılır; üçgenin 2B içinde (kenarlardan eps2 kadar dışa genişletilmiş) kalan ve üçgen düzleminin kenardan
//   epsZ kadar öne geçtiği parametre aralıkları gizlidir (derinlik farkı kenar boyunca doğrusal → kapalı biçimde çözülür).
//   Gizli aralıklar birleştirilir (eps2 boşlukları kapatılır: bitişik iki üçgen arasındaki köşegende boşluk kalmaz);
//   tümleyen görünürdür.
// Son işlem: aynı doğru üzerinde çakışan / bitişen parçalar birleştirilir; görünür bir parçayla çakışan gizli kısım atılır
//   (ör. arka kenarın ön kenarla aynı yere düşen izdüşümü); uçları ortak parçalar çoklu çizgiye zincirlenir.
// Plan belgesi three-edge-projection ProjectionGenerator (MIT) önerir; package.json'a dokunulamadığı için (paralel
// birleştirme kuralı) aynı yöntem ortak BVH (src/geom/bvh.js) üzerine bağımsız olarak yazıldı.
import { buildBVH, weldVertices } from './geom/bvh.js';
import { viewBasis } from './section3d.js';
import { t } from './i18n.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Hazır görünüşler: bakış yönü (gözden sahneye) ve yukarı */
export const NAMED_VIEWS = {
  front: { dir: [0, 1, 0], up: [0, 0, 1], label: t('Ön') },
  back: { dir: [0, -1, 0], up: [0, 0, 1], label: t('Arka') },
  left: { dir: [1, 0, 0], up: [0, 0, 1], label: t('Sol') },
  right: { dir: [-1, 0, 0], up: [0, 0, 1], label: t('Sağ') },
  top: { dir: [0, 0, -1], up: [0, 1, 0], label: t('Üst') },
  bottom: { dir: [0, 0, 1], up: [0, 1, 0], label: t('Alt') },
  iso: { dir: [1, 1, -1], up: [0, 0, 1], label: t('İzometrik (GB)') },
  isoNE: { dir: [-1, -1, -1], up: [0, 0, 1], label: t('İzometrik (KD)') },
};

/** Görünüş tabanı: u sağ, v yukarı, w göze doğru (= −dir) */
export function hlrBasis(dir, up = [0, 0, 1]) {
  const l = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(l > 0)) throw new Error(t('Gizli çizgiler: bakış yönü sıfır'));
  return viewBasis([-dir[0] / l, -dir[1] / l, -dir[2] / l], up);
}

/** Üçgen çorbasını görünüş koordinatlarına (x = p·u, y = p·v, z = p·w; büyük z göze yakın) çevirir. o: çıkarılacak yerel başlangıç */
export function toViewCoords(tris, B, o = [0, 0, 0]) {
  const out = new Float64Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    const p = [tris[i] - o[0], tris[i + 1] - o[1], tris[i + 2] - o[2]];
    out[i] = dot(p, B.u); out[i + 1] = dot(p, B.v); out[i + 2] = dot(p, B.w);
  }
  return out;
}

/**
 * Kenar adayları (görünüş koordinatlarında): [x0,y0,z0,x1,y1,z1, …] ve tür sayıları.
 * @param {Float64Array} V görünüş koordinatlı üçgen çorbası
 */
export function candidateEdges(V, { featureAngle = 30, tol = 0 } = {}) {
  const m = Math.floor(V.length / 9);
  const { vid } = weldVertices(V, tol);
  // kaynaklı köşe → temsilci konum
  const rep = new Map();
  for (let i = 0; i < 3 * m; i++) if (!rep.has(vid[i])) rep.set(vid[i], i);
  const N = new Float64Array(3 * m);
  const ok = new Uint8Array(m);
  for (let t = 0; t < m; t++) {
    const o = 9 * t;
    const ux = V[o + 3] - V[o], uy = V[o + 4] - V[o + 1], uz = V[o + 5] - V[o + 2];
    const vx = V[o + 6] - V[o], vy = V[o + 7] - V[o + 1], vz = V[o + 8] - V[o + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
    const a = vid[3 * t], b = vid[3 * t + 1], c = vid[3 * t + 2];
    if (!(l > 0) || a === b || b === c || a === c) continue;
    ok[t] = 1; N[3 * t] = x / l; N[3 * t + 1] = y / l; N[3 * t + 2] = z / l;
  }
  const E = new Map(); // "a,b" → {a, b, tris: [[t, k3]]}
  for (let t = 0; t < m; t++) {
    if (!ok[t]) continue;
    for (let k = 0; k < 3; k++) {
      const a = vid[3 * t + k], b = vid[3 * t + ((k + 1) % 3)], third = vid[3 * t + ((k + 2) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let e = E.get(key);
      if (!e) E.set(key, (e = { a: Math.min(a, b), b: Math.max(a, b), tris: [] }));
      e.tris.push([t, third]);
    }
  }
  const cosLim = Math.cos((featureAngle * Math.PI) / 180);
  const P = (v) => { const i = rep.get(v); return [V[3 * i], V[3 * i + 1], V[3 * i + 2]]; };
  const out = [];
  const kinds = { boundary: 0, feature: 0, silhouette: 0 };
  for (const e of E.values()) {
    let kind = null;
    if (e.tris.length !== 2) kind = 'boundary';
    else {
      const [[s, c1], [t, c2]] = e.tris;
      const cs = N[3 * s] * N[3 * t] + N[3 * s + 1] * N[3 * t + 1] + N[3 * s + 2] * N[3 * t + 2];
      if (Math.abs(cs) < cosLim) kind = 'feature'; // |cos|: tutarsız sarımda da açı doğru (eş düzlem → |cos| = 1)
      else {
        // izdüşümde katlanma: üçüncü köşeler kenarın aynı yanında
        const A = P(e.a), Bp = P(e.b), C1 = P(c1), C2 = P(c2);
        const ex = Bp[0] - A[0], ey = Bp[1] - A[1];
        const s1 = ex * (C1[1] - A[1]) - ey * (C1[0] - A[0]), s2 = ex * (C2[1] - A[1]) - ey * (C2[0] - A[0]);
        const L2 = ex * ex + ey * ey;
        const lim = 1e-12 * L2 * Math.max(1, Math.hypot(C1[0] - A[0], C1[1] - A[1]), Math.hypot(C2[0] - A[0], C2[1] - A[1]));
        const f1 = Math.abs(s1) > lim, f2 = Math.abs(s2) > lim; // f: yüz görüşe paralel değil; biri paralelse kenar o yüzün izidir
        if (L2 > 0 && (f1 && f2 ? s1 * s2 > 0 : f1 || f2)) kind = 'silhouette';
      }
    }
    if (!kind) continue;
    kinds[kind]++;
    const A = P(e.a), Bp = P(e.b);
    out.push(A[0], A[1], A[2], Bp[0], Bp[1], Bp[2]);
  }
  return { edges: out, kinds };
}

/** Aralık birleşimi (sıralı, gap ≤ tolT olanlar birleşir) */
function unionIntervals(iv, tolT) {
  if (!iv.length) return [];
  iv.sort((a, b) => a[0] - b[0]);
  const out = [iv[0].slice()];
  for (let i = 1; i < iv.length; i++) {
    const last = out[out.length - 1];
    if (iv[i][0] <= last[1] + tolT) { if (iv[i][1] > last[1]) last[1] = iv[i][1]; } else out.push(iv[i].slice());
  }
  return out;
}

/**
 * Bir kenarın (görünüş koordinatlarında) bir üçgen tarafından gizlenen parametre aralığı ya da null.
 * Üçgen 2B'de eps2 kadar içe alınır (eps2 < 0: |eps2| kadar dışa genişletilir); derinlik farkı > epsZ olmalı.
 */
function hiddenBy(T, o, ax, ay, az, bx, by, bz, eps2, epsZ) {
  const x0 = T[o], y0 = T[o + 1], z0 = T[o + 2], x1 = T[o + 3], y1 = T[o + 4], z1 = T[o + 5], x2 = T[o + 6], y2 = T[o + 7], z2 = T[o + 8];
  const area2 = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const scale = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(x2 - x0), Math.abs(y2 - y0), 1e-300);
  if (Math.abs(area2) <= Math.abs(eps2) * scale) return null; // görüşe paralel (izdüşümü çizgi) üçgen örtmez
  const sg = area2 > 0 ? 1 : -1;
  let t0 = 0, t1 = 1;
  const X = [x0, x1, x2], Y = [y0, y1, y2];
  for (let k = 0; k < 3; k++) {
    const px = X[k], py = Y[k], qx = X[(k + 1) % 3], qy = Y[(k + 1) % 3];
    const ex = qx - px, ey = qy - py, el = Math.hypot(ex, ey);
    if (!(el > 0)) return null;
    // iç tarafa uzaklık (sg ile CCW'ye çevrilmiş): f(t) = sg·cross(e, p(t) − p0)/|e| − eps2 ≥ 0
    const fa = (sg * (ex * (ay - py) - ey * (ax - px))) / el - eps2;
    const fb = (sg * (ex * (by - py) - ey * (bx - px))) / el - eps2;
    if (fa < 0 && fb < 0) return null;
    if (fa < 0) t0 = Math.max(t0, fa / (fa - fb));
    else if (fb < 0) t1 = Math.min(t1, fa / (fa - fb));
    if (t0 >= t1) return null;
  }
  // üçgen düzlemi derinliği z = z0 + α(x − x0) + β(y − y0)
  const al = ((z1 - z0) * (y2 - y0) - (z2 - z0) * (y1 - y0)) / area2;
  const be = ((x1 - x0) * (z2 - z0) - (x2 - x0) * (z1 - z0)) / area2;
  const g = (x, y, z) => z0 + al * (x - x0) + be * (y - y0) - z - epsZ; // > 0: üçgen önde
  const ga = g(ax + (bx - ax) * t0, ay + (by - ay) * t0, az + (bz - az) * t0);
  const gb = g(ax + (bx - ax) * t1, ay + (by - ay) * t1, az + (bz - az) * t1);
  if (ga <= 0 && gb <= 0) return null;
  if (ga >= 0 && gb >= 0) return [t0, t1];
  const tc = t0 + ((t1 - t0) * ga) / (ga - gb);
  return ga > 0 ? [t0, tc] : [tc, t1];
}

/**
 * Gizli çizgi hesabı.
 * @param {{tris: ArrayLike<number>, lines?: ArrayLike<number>, dir: number[], up?: number[], featureAngle?: number,
 *          hidden?: boolean}} input  tris: dünya üçgen çorbası; lines: dünya tel parçaları [x0,y0,z0,x1,y1,z1 …]
 * @returns {{visible: number[][], hidden: number[][], visibleChains: {pts: number[][], closed: boolean}[],
 *            hiddenChains: {pts, closed}[], basis, stats}}  parçalar 2B görünüş koordinatlarında [x0, y0, x1, y1]
 */
export function computeHLR(input) {
  const { dir, up = [0, 0, 1], featureAngle = 30, hidden: wantHidden = true } = input;
  const B = hlrBasis(dir, up);
  const tris = input.tris instanceof Float64Array ? input.tris : Float64Array.from(input.tris || []);
  const lines = input.lines ? Array.from(input.lines) : [];
  // hesap yerel başlangıçta yapılır: UTM ölçeğinde izdüşüm yuvarlaması ve ona göre büyütülen toleranslar siluet / gizli ayrımını bozardı
  const src = tris.length >= 3 ? tris : lines, O = [0, 1, 2].map((k) => Math.round(+src[k]) || 0);
  const V = toViewCoords(tris, B, O);
  // ölçek ve toleranslar
  let maxAbs = 0, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const grow = (x, y, z) => { if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z; if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z; };
  for (let i = 0; i < V.length; i += 3) grow(V[i], V[i + 1], V[i + 2]);
  const LV = [];
  for (let i = 0; i + 5 < lines.length; i += 6) {
    const a = [lines[i] - O[0], lines[i + 1] - O[1], lines[i + 2] - O[2]], b = [lines[i + 3] - O[0], lines[i + 4] - O[1], lines[i + 5] - O[2]];
    const s = [dot(a, B.u), dot(a, B.v), dot(a, B.w), dot(b, B.u), dot(b, B.v), dot(b, B.w)];
    LV.push(...s); grow(s[0], s[1], s[2]); grow(s[3], s[4], s[5]);
  }
  const diag = Number.isFinite(lo[0]) ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 1;
  for (const v of [...lo, ...hi]) if (Number.isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v));
  const far = Math.max(...O.map(Math.abs)); // girdinin kendi yuvarlaması (yerel başlangıç bunu gidermez)
  const size = Math.max(diag, 1e-9 * maxAbs, 1e-12);
  const eps2 = Math.max(size * 1e-7, maxAbs * 1e-12, far * 1e-14), epsZ = Math.max(size * 1e-6, maxAbs * 1e-11, far * 1e-13), minLen = size * 1e-6;
  const cand = candidateEdges(V, { featureAngle, tol: size * 1e-9 });
  const E = cand.edges.concat(LV);
  const nTri = V.length / 9;
  const bvh = nTri ? buildBVH(V, { leafSize: 4 }) : null;
  const vis = [], hid = [];
  const stack = [];
  for (let i = 0; i + 5 < E.length; i += 6) {
    const ax = E[i], ay = E[i + 1], az = E[i + 2], bx = E[i + 3], by = E[i + 4], bz = E[i + 5];
    const L2 = Math.hypot(bx - ax, by - ay);
    if (!(L2 > minLen)) continue; // izdüşümü nokta
    const iv = [];
    if (bvh) {
      const ex0 = Math.min(ax, bx), ex1 = Math.max(ax, bx), ey0 = Math.min(ay, by), ey1 = Math.max(ay, by), ez = Math.min(az, bz);
      const Bd = bvh.bounds, Lc = bvh.left, Rc = bvh.right, S = bvh.start, C = bvh.count, O = bvh.order, T = bvh.tris;
      stack.length = 0; stack.push(0);
      while (stack.length) {
        const k = stack.pop(), b = 6 * k;
        if (Bd[b] > ex1 || Bd[b + 3] < ex0 || Bd[b + 1] > ey1 || Bd[b + 4] < ey0 || Bd[b + 5] <= ez + epsZ) continue;
        if (Lc[k] < 0) {
          for (let j = S[k], e = S[k] + C[k]; j < e; j++) {
            // üçgen ε₂ kadar DIŞA genişletilir: arkadaki kenar öndeki eş düzlemli iki üçgenin ortak köşegeni üzerine
            // düşerse de örtülür (içe almak onu iki üçgenin de dışında bırakıyordu); kendi üçgenindeki / önündeki kenarı
            // derinlik testi (ε_z) korur
            const r = hiddenBy(T, 9 * O[j], ax, ay, az, bx, by, bz, -eps2, epsZ);
            if (r) iv.push(r);
          }
        } else stack.push(Lc[k], Rc[k]);
      }
    }
    const tolT = (4 * eps2) / L2;
    const H = unionIntervals(iv, tolT);
    const seg = (t0, t1, out) => { if ((t1 - t0) * L2 > minLen) out.push([ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1]); };
    let t = 0;
    for (const [h0, h1] of H) { seg(t, Math.max(t, h0), vis); if (wantHidden) seg(Math.max(0, h0), Math.min(1, h1), hid); t = Math.max(t, h1); }
    seg(t, 1, vis);
  }
  const merged = mergeSegments(vis, wantHidden ? hid : [], { tol: Math.max(eps2 * 10, size * 1e-7) });
  const tolC = Math.max(eps2 * 10, size * 1e-7);
  const vc = chainSegments(merged.visible, tolC), hc = chainSegments(merged.hidden, tolC), ou = dot(O, B.u), ov = dot(O, B.v);
  if (ou || ov) {
    for (const L of [merged.visible, merged.hidden]) for (const q of L) { q[0] += ou; q[1] += ov; q[2] += ou; q[3] += ov; }
    for (const L of [vc, hc]) for (const c of L) c.pts = c.pts.map((q) => [q[0] + ou, q[1] + ov]);
  }
  return {
    visible: merged.visible, hidden: merged.hidden,
    visibleChains: vc, hiddenChains: hc,
    basis: B,
    stats: { triangles: nTri, candidates: E.length / 6, ...cand.kinds, wires: LV.length / 6 },
  };
}

/**
 * Doğrudaş parçaları birleştirir; görünürle çakışan gizli kısımları atar.
 * @returns {{visible: number[][], hidden: number[][]}}
 */
export function mergeSegments(vis, hid, { tol = 1e-9 } = {}) {
  const items = [];
  // yerel başlangıç: büyük koordinatta (UTM) açı gürültüsü × koordinat, aynı doğrudaki parçaların ρ'sunu ayırıyordu
  const o = vis[0] || hid[0] || [0, 0], ox = o[0], oy = o[1];
  const add = (s, cls) => {
    let x0 = s[0] - ox, y0 = s[1] - oy, x1 = s[2] - ox, y1 = s[3] - oy;
    let dx = x1 - x0, dy = y1 - y0;
    const l = Math.hypot(dx, dy);
    if (!(l > tol)) return;
    if (dx < 0 || (Math.abs(dx) <= 1e-12 * l && dy < 0)) { [x0, y0, x1, y1] = [x1, y1, x0, y0]; dx = -dx; dy = -dy; }
    let th = Math.atan2(dy, dx); // (−π/2, π/2]
    if (th <= -Math.PI / 2 + 1e-7) th += Math.PI; // eşik kümeleme toleransı: UTM gürültüsü düşey parçayı −π/2 yanında bırakıyordu
    const ux = Math.cos(th), uy = Math.sin(th);
    const rho = -uy * x0 + ux * y0;
    // th π kadar dolandıysa (dx ≈ −0 gürültüsüyle yer değiştirilmiş düşey parça) uçların sırası ters döner: aralığı sırala
    let s0 = ux * x0 + uy * y0, s1 = ux * x1 + uy * y1;
    if (s0 > s1) [s0, s1] = [s1, s0];
    items.push({ th, rho, s0, s1, cls, ux, uy });
  };
  for (const s of vis) add(s, 0);
  for (const s of hid) add(s, 1);
  // açıya göre kümele (π dolanımı: −π/2 ve π/2 aynı doğrultu → ikisi de π/2'ye normalize edildi)
  items.sort((a, b) => a.th - b.th);
  const out = { visible: [], hidden: [] };
  let i = 0;
  while (i < items.length) {
    let j = i + 1;
    while (j < items.length && items[j].th - items[j - 1].th <= 1e-7) j++;
    const grp = items.slice(i, j).sort((a, b) => a.rho - b.rho);
    let k = 0;
    while (k < grp.length) {
      let q = k + 1;
      while (q < grp.length && grp[q].rho - grp[q - 1].rho <= tol) q++;
      emitLine(grp.slice(k, q), tol, out);
      k = q;
    }
    i = j;
  }
  for (const L of [out.visible, out.hidden]) for (const s of L) { s[0] += ox; s[1] += oy; s[2] += ox; s[3] += oy; }
  return out;
}

function emitLine(G, tol, out) {
  const ux = G[0].ux, uy = G[0].uy;
  const rho = G.reduce((s, g) => s + g.rho, 0) / G.length;
  const V = unionIntervals(G.filter((g) => g.cls === 0).map((g) => [g.s0, g.s1]), tol);
  let H = unionIntervals(G.filter((g) => g.cls === 1).map((g) => [g.s0, g.s1]), tol);
  // gizliden görünürü çıkar
  for (const [v0, v1] of V) {
    const nh = [];
    for (const [h0, h1] of H) {
      if (h1 <= v0 + tol || h0 >= v1 - tol) { nh.push([h0, h1]); continue; }
      if (h0 < v0 - tol) nh.push([h0, v0]);
      if (h1 > v1 + tol) nh.push([v1, h1]);
    }
    H = nh;
  }
  const pt = (s) => [ux * s - uy * rho, uy * s + ux * rho];
  for (const [a, b] of V) if (b - a > tol) out.visible.push([...pt(a), ...pt(b)]);
  for (const [a, b] of H) if (b - a > tol) out.hidden.push([...pt(a), ...pt(b)]);
}

/** Uçları ortak (tolerans içinde) parçaları çoklu çizgiye zincirler (derece 2 düğümlerde) */
export function chainSegments(segs, tol = 1e-9) {
  const keyOf = new Map();
  const pts = [];
  const inv = 1 / tol;
  const vidOf = (x, y) => {
    const cx = Math.round(x * inv), cy = Math.round(y * inv);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const id = keyOf.get(`${cx + a},${cy + b}`);
      if (id !== undefined && Math.hypot(pts[id][0] - x, pts[id][1] - y) <= tol) return id;
    }
    const id = pts.length; pts.push([x, y]); keyOf.set(`${cx},${cy}`, id); return id;
  };
  const S = segs.map((s) => [vidOf(s[0], s[1]), vidOf(s[2], s[3])]).filter(([a, b]) => a !== b);
  const adj = new Map();
  S.forEach(([a, b], k) => { for (const v of [a, b]) { let L = adj.get(v); if (!L) adj.set(v, (L = [])); L.push(k); } });
  const used = new Uint8Array(S.length);
  const out = [];
  const extend = (ch) => {
    for (;;) {
      const v = ch[ch.length - 1];
      const L = adj.get(v);
      if (L.length !== 2) return;
      const k = L.find((q) => !used[q]);
      if (k === undefined) return;
      used[k] = 1;
      ch.push(S[k][0] === v ? S[k][1] : S[k][0]);
      if (ch[ch.length - 1] === ch[0]) return;
    }
  };
  // önce derecesi 2 olmayan uçlardan başla
  const order = [...adj.keys()].sort((a, b) => (adj.get(a).length === 2) - (adj.get(b).length === 2));
  for (const v0 of order) {
    for (const k0 of adj.get(v0)) {
      if (used[k0]) continue;
      used[k0] = 1;
      const ch = [v0, S[k0][0] === v0 ? S[k0][1] : S[k0][0]];
      extend(ch);
      const closed = ch.length > 3 && ch[0] === ch[ch.length - 1];
      out.push({ pts: (closed ? ch.slice(0, -1) : ch).map((i) => pts[i].slice()), closed });
    }
  }
  return out;
}

/** 2B sonuç sınırları [minx, miny, maxx, maxy] ya da null */
export function hlrExtents(res) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of [...res.visible, ...res.hidden]) for (let k = 0; k < 4; k += 2) { x0 = Math.min(x0, s[k]); x1 = Math.max(x1, s[k]); y0 = Math.min(y0, s[k + 1]); y1 = Math.max(y1, s[k + 1]); }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

export const FLAT_LAYER = 'VC-FLATSHOT';
export const HIDDEN_LAYER = 'VC-GIZLI';
/** HIDDEN çizgi tipinin bir periyodu (src/document.js DEFAULT_LTYPES.HIDDEN: 6,35 + 3,175) */
const HIDDEN_PERIOD = 9.525;

/**
 * HLR sonucunu 2B varlıklara çevirir: zincirler LWPOLYLINE; görünür → VC-FLATSHOT, gizli → VC-GIZLI (HIDDEN çizgi tipi,
 * çizgi tipi ölçeği sonuç boyutuna göre: bir tire ≈ köşegenin 1/150'si).
 * @param {{insert?: number[], visibleLayer?: string, hiddenLayer?: string}} o insert: sol alt köşenin konacağı nokta
 */
export function flatshotEntities(res, { insert = [0, 0], visibleLayer = FLAT_LAYER, hiddenLayer = HIDDEN_LAYER } = {}) {
  const ext = hlrExtents(res);
  if (!ext) return [];
  const dx = insert[0] - ext[0], dy = insert[1] - ext[1];
  const diag = Math.hypot(ext[2] - ext[0], ext[3] - ext[1]) || 1;
  const lts = Math.max(1e-6, diag / (150 * HIDDEN_PERIOD) * 1.5);
  const pl = (ch, layer, extra = {}) => ({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: ch.closed ? 1 : 0, elevation: 0, ...extra, vertices: ch.pts.map(([x, y]) => ({ x: x + dx, y: y + dy, bulge: 0 })) });
  return [
    ...res.visibleChains.map((ch) => pl(ch, visibleLayer)),
    ...res.hiddenChains.map((ch) => pl(ch, hiddenLayer, { lineType: 'HIDDEN', lineTypeScale: +lts.toPrecision(4) })),
  ];
}

// ------------------------------------------------------------------ işçi istemcisi

/**
 * HLR istemcisi: tarayıcıda modül işçisi (src/hlrworker.js), yoksa / çökerse satır içi (aynı kod).
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function}} o
 */
export function createHlrClient({ worker = 'auto', WorkerImpl = null } = {}) {
  let w = null, seq = 0;
  const pend = new Map();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      w = WorkerImpl ? new WorkerImpl('hlrworker.js', { type: 'module', name: 'voltcad-hlr' })
        : new Worker(new URL('./hlrworker.js', import.meta.url), { type: 'module', name: 'voltcad-hlr' });
    } catch { w = null; }
  }
  const inline = (input) => new Promise((resolve, reject) => { try { resolve(computeHLR(input)); } catch (err) { reject(err); } });
  if (w) {
    w.onmessage = (e) => {
      const { id, ok, result, error } = e.data || {};
      const p = pend.get(id);
      if (!p) return;
      pend.delete(id);
      if (ok) p.resolve(result); else p.reject(new Error(error || t('Gizli çizgiler hesaplanamadı')));
    };
    w.onerror = (e) => {
      try { e?.preventDefault?.(); } catch { /* yok say */ }
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      const list = [...pend.values()]; pend.clear();
      for (const p of list) inline(p.input).then(p.resolve, p.reject);
    };
  }
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    run(input) {
      if (!w) return inline(input);
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pend.set(id, { input, resolve, reject });
        try { w.postMessage({ id, input }); } catch { pend.delete(id); inline(input).then(resolve, reject); }
      });
    },
    terminate() { try { w?.terminate?.(); } catch { /* yok say */ } w = null; for (const p of pend.values()) p.reject(new Error(t('Gizli çizgi hesabı durduruldu'))); pend.clear(); },
  };
}

/** İşçi ileti işleyicisi (src/hlrworker.js ve testler) */
export function handleHlrMessage(data, post) {
  const { id, input } = data || {};
  try { post({ id, ok: true, result: computeHLR(input) }); } catch (err) { post({ id, ok: false, error: String(err?.message || err) }); }
}
