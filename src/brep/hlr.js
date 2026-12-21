// Kesin (B-rep) gizli çizgi kaldırma ve kesit — teknik resim görünüşleri (brep-drawing-views, Dalga 4C).
// Belge: docs/features/brep-views.md
//
// İki katman:
//   1) OCCT köprüsü (async; s = src/brep/runtime.js withScope kapsamı): projectEdges (HLRBRep), sectionPlane, curveData,
//      getNurbsCurveData — adlar occt-wasm 5.27.0 dist/index.d.ts'de doğrulandı. Kenarlar analitik kalır: daire CIRCLE,
//      yay ARC, elips ELLIPSE, B-spline SPLINE olarak çıkar (çokgen değil).
//   2) Saf son işlem (DOM yok, OCCT gerekmez; node --test ile sınanır):
//      - dikiş (seam) kenarları: silindir/koni/küre/simit yüzünün kendine dikildiği kenar HLR'de "keskin" gelir. Dikiş
//        görünüşte siluet üzerindeyse siluete çevrilir, yüzün ortasındaysa atılır (gerçek bir kenar değildir),
//      - görünüşe dik duran dairelerin izdüşümü (B-spline olarak gelir) doğruya indirgenir,
//      - görünür bir çizginin üstüne düşen gizli parça atılır (ör. arka kenarın ön kenarla çakışan izdüşümü),
//      - doğrudaş / eş daireli parçalar birleştirilir (ikiye bölünmüş kenar tek LINE, tam tur yaylar tek CIRCLE olur).
//
// İlkel biçimi (görünüş düzleminde, model birimi, ölçeksiz; x = (p − o)·u, y = (p − o)·v):
//   {t:'line', a:[x,y], b:[x,y]} | {t:'circle', c:[x,y], r} | {t:'arc', c, r, a0, a1} (saat yönü tersine, radyan, a0 < a1)
//   {t:'ellipse', c, m:[mx,my] (büyük yarı eksen vektörü), ratio, a0, a1} | {t:'spline', degree, knots, poles:[[x,y]], weights}
//   {t:'poly', pts:[[x,y]…], closed}
// Görünüş öğesi: {vis: boolean, kind: 'outline'|'sharp'|'smooth', g: ilkel}
import { hlrBasis } from '../hlr.js';

const TAU = Math.PI * 2;
const V3 = (p) => ({ x: +p[0], y: +p[1], z: +p[2] });
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const arr3 = (v) => (Array.isArray(v) ? v.map(Number) : [+v.x, +v.y, +v.z]);

/** HLR sınıfları (occt-wasm ProjectionData alanları) → {vis, kind} */
export const HLR_CLASSES = Object.freeze({
  visibleOutline: { vis: true, kind: 'outline' },
  visibleSharp: { vis: true, kind: 'sharp' },
  visibleSmooth: { vis: true, kind: 'smooth' },
  hiddenOutline: { vis: false, kind: 'outline' },
  hiddenSharp: { vis: false, kind: 'sharp' },
  hiddenSmooth: { vis: false, kind: 'smooth' },
});

/** Görünüş tabanı (src/hlr.js ile aynı: ağ ve kesin yol aynı u, v, w'yi kullanır) */
export const viewBasisFor = (dir, up = [0, 0, 1]) => hlrBasis(dir, up);

// ------------------------------------------------------------------ saf geometri yardımcıları

/** Açıyı [a0, a0 + 2π) aralığına getirir */
export const normAngle = (a, a0 = 0) => { let x = (a - a0) % TAU; if (x < 0) x += TAU; return a0 + x; };

/** Yay: a1 ∈ (a0, a0 + 2π]; neredeyse tam tursa daire */
export function normArc(g, tolAng = 1e-9) {
  const a0 = normAngle(g.a0);
  let a1 = normAngle(g.a1, a0);
  if (a1 - a0 <= tolAng) a1 += TAU;
  if (a1 - a0 >= TAU - tolAng) return { t: 'circle', c: g.c, r: g.r };
  return { t: 'arc', c: g.c, r: g.r, a0, a1 };
}

function evalNurbs(g, u) {
  const p = g.degree, U = g.knots, P = g.poles, W = g.weights;
  const n = P.length - 1;
  let k = p;
  while (k < n && u >= U[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= p; j++) {
    const i = Math.min(Math.max(k - p + j, 0), n);
    const w = W ? W[i] : 1;
    d.push([P[i][0] * w, P[i][1] * w, w]);
  }
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = k - p + j;
      const den = U[i + p - r + 1] - U[i];
      const a = den > 0 ? (u - U[i]) / den : 0;
      for (let q = 0; q < 3; q++) d[j][q] = (1 - a) * d[j - 1][q] + a * d[j][q];
    }
  }
  const w = d[p][2] || 1;
  return [d[p][0] / w, d[p][1] / w];
}

/** İlkelden örnek noktalar (uçlar dahil) */
export function samplePrim(g, n = 16) {
  switch (g.t) {
    case 'line': { const out = []; for (let i = 0; i <= n; i++) { const s = i / n; out.push([g.a[0] + (g.b[0] - g.a[0]) * s, g.a[1] + (g.b[1] - g.a[1]) * s]); } return out; }
    case 'circle': case 'arc': {
      const a0 = g.t === 'circle' ? 0 : g.a0, a1 = g.t === 'circle' ? TAU : g.a1;
      const out = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); out.push([g.c[0] + g.r * Math.cos(a), g.c[1] + g.r * Math.sin(a)]); } return out;
    }
    case 'ellipse': {
      const mx = g.m[0], my = g.m[1], nx = -my * g.ratio, ny = mx * g.ratio;
      const out = []; for (let i = 0; i <= n; i++) { const a = g.a0 + (g.a1 - g.a0) * (i / n); const c = Math.cos(a), s = Math.sin(a); out.push([g.c[0] + mx * c + nx * s, g.c[1] + my * c + ny * s]); } return out;
    }
    case 'spline': {
      const U = g.knots, u0 = U[g.degree], u1 = U[U.length - 1 - g.degree];
      const out = []; for (let i = 0; i <= n; i++) out.push(evalNurbs(g, u0 + (u1 - u0) * (i / n))); return out;
    }
    case 'poly': return g.closed && g.pts.length ? [...g.pts, g.pts[0]] : g.pts.slice();
    default: return [];
  }
}

const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  let s = L2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
  s = Math.max(0, Math.min(1, s));
  return Math.hypot(p[0] - a[0] - dx * s, p[1] - a[1] - dy * s);
};
/** Noktanın çoklu çizgiye uzaklığı */
export function polyDist(p, pts) {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, segDist(p, pts[i], pts[i + 1]));
  if (pts.length === 1) d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]);
  return d;
}
/** Noktanın ilkele uzaklığı (doğru ve daire/yay kesin; diğerleri 96 parçalı örnekle) */
export function primDist(p, g) {
  if (g.t === 'line') return segDist(p, g.a, g.b);
  if (g.t === 'circle') return Math.abs(Math.hypot(p[0] - g.c[0], p[1] - g.c[1]) - g.r);
  if (g.t === 'arc') {
    const a = normAngle(Math.atan2(p[1] - g.c[1], p[0] - g.c[0]), g.a0);
    if (a <= g.a1) return Math.abs(Math.hypot(p[0] - g.c[0], p[1] - g.c[1]) - g.r);
    const e0 = [g.c[0] + g.r * Math.cos(g.a0), g.c[1] + g.r * Math.sin(g.a0)], e1 = [g.c[0] + g.r * Math.cos(g.a1), g.c[1] + g.r * Math.sin(g.a1)];
    return Math.min(Math.hypot(p[0] - e0[0], p[1] - e0[1]), Math.hypot(p[0] - e1[0], p[1] - e1[1]));
  }
  return polyDist(p, samplePrim(g, 96));
}

/** Noktalar aynı doğru üzerindeyse (tol içinde) uç noktaları en uzak iki noktayı veren doğru parçası, değilse null */
export function collinearSpan(pts, tol) {
  if (pts.length < 2) return null;
  let a = pts[0], b = pts[0], best = 0;
  for (const p of pts) { const d = Math.hypot(p[0] - a[0], p[1] - a[1]); if (d > best) { best = d; b = p; } }
  if (!(best > tol)) return null;
  const dx = (b[0] - a[0]) / best, dy = (b[1] - a[1]) / best;
  let t0 = 0, t1 = best;
  for (const p of pts) {
    const ex = p[0] - a[0], ey = p[1] - a[1];
    if (Math.abs(ex * dy - ey * dx) > tol) return null;
    const s = ex * dx + ey * dy; if (s < t0) t0 = s; if (s > t1) t1 = s;
  }
  return { t: 'line', a: [a[0] + dx * t0, a[1] + dy * t0], b: [a[0] + dx * t1, a[1] + dy * t1] };
}

/** İlkelin kaba boyu (örnekle) */
export function primLength(g) {
  if (g.t === 'line') return Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]);
  if (g.t === 'circle') return TAU * g.r;
  if (g.t === 'arc') return (g.a1 - g.a0) * g.r;
  const s = samplePrim(g, 48); let L = 0;
  for (let i = 1; i < s.length; i++) L += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  return L;
}

/** Eğri ilkel izdüşümde doğruya dönmüşse (görünüşe dik daire, elips, B-spline) LINE'a indirger */
export function simplifyPrim(g, tol) {
  if (g.t === 'line' || g.t === 'circle' || g.t === 'arc') return g;
  if (g.t === 'ellipse' && !(g.ratio * Math.hypot(g.m[0], g.m[1]) > tol)) return collinearSpan(samplePrim(g, 64), tol) || g;
  if (g.t === 'ellipse' && Math.abs(g.ratio - 1) < 1e-12) {
    const r = Math.hypot(g.m[0], g.m[1]); const off = Math.atan2(g.m[1], g.m[0]);
    return normArc({ t: 'arc', c: g.c, r, a0: g.a0 + off, a1: g.a1 + off });
  }
  const pts = g.t === 'spline' ? [...samplePrim(g, 64), ...g.poles] : samplePrim(g, 64);
  return collinearSpan(pts, tol) || g;
}

// ------------------------------------------------------------------ dikiş (seam) kenarları

/**
 * Dikiş kenarlarını yeniden sınıflar. seams: [{pts: [[x,y]…] (görünüş düzleminde), outline: boolean}].
 * Örnekleri bir dikişin üstünde kalan 'sharp' öğe: dikiş silüetteyse kind = 'outline', değilse atılır.
 */
export function applySeams(items, seams, tol) {
  if (!seams?.length) return items;
  const out = [];
  for (const it of items) {
    if (it.kind !== 'sharp') { out.push(it); continue; }
    const S = samplePrim(it.g, 8);
    const hit = seams.find((sm) => sm.pts.length && S.every((p) => polyDist(p, sm.pts) <= tol));
    if (!hit) out.push(it);
    else if (hit.outline) out.push({ ...it, kind: 'outline' });
  }
  return out;
}

// ------------------------------------------------------------------ doğru ve daire aralık cebri

function lineKey(g) {
  let dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1];
  const L = Math.hypot(dx, dy);
  dx /= L; dy /= L;
  if (dx < -1e-12 || (Math.abs(dx) <= 1e-12 && dy < 0)) { dx = -dx; dy = -dy; }
  const off = g.a[0] * dy - g.a[1] * dx; // dik uzaklık (işaretli)
  const t0 = g.a[0] * dx + g.a[1] * dy, t1 = g.b[0] * dx + g.b[1] * dy;
  return { dx, dy, off, t0: Math.min(t0, t1), t1: Math.max(t0, t1) };
}
const sameLine = (k, q, tol) => Math.abs(k.dx * q.dy - k.dy * q.dx) * Math.max(Math.abs(k.t1), Math.abs(k.t0), Math.abs(q.t1), Math.abs(q.t0), 1) <= tol && Math.abs(k.off - q.off) <= tol;
const lineFrom = (k, t0, t1) => ({ t: 'line', a: [k.dx * t0 + k.dy * k.off, k.dy * t0 - k.dx * k.off], b: [k.dx * t1 + k.dy * k.off, k.dy * t1 - k.dx * k.off] });

/** Aralık birleşimi [[a,b]…] (tol boşlukları kapatılır) */
export function unionIv(iv, tol = 0) {
  const s = iv.filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of s) { const L = out[out.length - 1]; if (L && x[0] <= L[1] + tol) L[1] = Math.max(L[1], x[1]); else out.push([x[0], x[1]]); }
  return out;
}
/** [a,b] − birleşim(cut) */
export function subtractIv(a, b, cut, tol = 0) {
  let parts = [[a, b]];
  for (const [c0, c1] of unionIv(cut, tol)) {
    const next = [];
    for (const [p0, p1] of parts) {
      if (c1 <= p0 + tol || c0 >= p1 - tol) { next.push([p0, p1]); continue; }
      if (c0 > p0 + tol) next.push([p0, c0]);
      if (c1 < p1 - tol) next.push([c1, p1]);
    }
    parts = next;
  }
  return parts.filter((x) => x[1] - x[0] > tol);
}

/** Daire/yay → [0, 2π) içinde açı aralıkları */
function arcIv(g) {
  if (g.t === 'circle') return [[0, TAU]];
  const a0 = normAngle(g.a0), a1 = a0 + (g.a1 - g.a0);
  return a1 <= TAU ? [[a0, a1]] : [[a0, TAU], [0, a1 - TAU]];
}
const sameCircle = (g, h, tol) => Math.hypot(g.c[0] - h.c[0], g.c[1] - h.c[1]) <= tol && Math.abs(g.r - h.r) <= tol;
/** [0, 2π) açı aralıklarından ilkeller (sarmalayan iki parça tek yaya birleşir) */
function arcsFromIv(c, r, iv, tolA) {
  const u = unionIv(iv, tolA);
  if (u.length === 1 && u[0][0] <= tolA && u[0][1] >= TAU - tolA) return [{ t: 'circle', c, r }];
  if (u.length >= 2 && u[0][0] <= tolA && u[u.length - 1][1] >= TAU - tolA) {
    const last = u.pop(); u[0] = [last[0], u[0][1] + TAU];
  }
  return u.filter((x) => x[1] - x[0] > tolA).map(([a0, a1]) => ({ t: 'arc', c, r, a0, a1 }));
}

const KIND_RANK = { outline: 3, sharp: 2, smooth: 1 };

/**
 * Görünüş öğelerini temizler: indirgeme, kısa parçaları atma, görünürle çakışan gizliyi atma, doğrudaş/eş daireli
 * parçaları birleştirme. Aynı görünürlükteki çakışan öğelerde silüet > keskin > yumuşak önceliği korunur.
 * @param {{vis, kind, g}[]} items
 * @param {number} tol uzunluk toleransı (model birimi)
 */
export function cleanupItems(items, tol) {
  const tolA = 1e-9;
  const simp = [];
  for (const it of items) {
    const g = simplifyPrim(it.g, tol);
    if (!g || !(primLength(g) > tol)) continue;
    simp.push({ ...it, g });
  }
  const out = [];
  // doğrular: görünürlük başına grupla; gizli doğrulardan görünür doğrudaş aralıklar çıkarılır
  const lines = simp.filter((x) => x.g.t === 'line').map((x) => ({ ...x, k: lineKey(x.g) }));
  const groups = [];
  for (const L of lines) {
    let gp = groups.find((G) => sameLine(G.k, L.k, tol));
    if (!gp) { gp = { k: L.k, vis: [], hid: [] }; groups.push(gp); }
    (L.vis ? gp.vis : gp.hid).push(L);
  }
  for (const G of groups) {
    const visIv = G.vis.map((L) => [L.k.t0, L.k.t1]);
    for (const [arr, isVis] of [[G.vis, true], [G.hid, false]]) {
      if (!arr.length) continue;
      const kind = arr.reduce((b, L) => (KIND_RANK[L.kind] > KIND_RANK[b] ? L.kind : b), arr[0].kind);
      let iv = unionIv(arr.map((L) => [L.k.t0, L.k.t1]), tol);
      if (!isVis) iv = iv.flatMap(([a, b]) => subtractIv(a, b, visIv, tol));
      for (const [a, b] of iv) if (b - a > tol) out.push({ vis: isVis, kind, g: lineFrom(G.k, a, b) });
    }
  }
  // daireler ve yaylar
  const arcs = simp.filter((x) => x.g.t === 'circle' || x.g.t === 'arc');
  const cg = [];
  for (const A of arcs) {
    let gp = cg.find((G) => sameCircle(G.g, A.g, tol));
    if (!gp) { gp = { g: A.g, vis: [], hid: [] }; cg.push(gp); }
    (A.vis ? gp.vis : gp.hid).push(A);
  }
  for (const G of cg) {
    const r = G.g.r, tA = Math.max(tolA, tol / Math.max(r, 1e-300));
    const visIv = G.vis.flatMap((A) => arcIv(A.g));
    for (const [arr, isVis] of [[G.vis, true], [G.hid, false]]) {
      if (!arr.length) continue;
      const kind = arr.reduce((b, A) => (KIND_RANK[A.kind] > KIND_RANK[b] ? A.kind : b), arr[0].kind);
      let iv = unionIv(arr.flatMap((A) => arcIv(A.g)), tA);
      if (!isVis) iv = iv.flatMap(([a, b]) => subtractIv(a, b, visIv, tA));
      for (const g of arcsFromIv(G.g.c, r, iv, tA)) out.push({ vis: isVis, kind, g });
    }
  }
  // diğerleri (elips, spline, çoklu çizgi): örnekleri bir görünür öğenin üstünde kalan gizli öğe atılır
  const rest = simp.filter((x) => x.g.t !== 'line' && x.g.t !== 'circle' && x.g.t !== 'arc');
  const visAll = [...out.filter((x) => x.vis), ...rest.filter((x) => x.vis)];
  for (const it of rest) {
    if (!it.vis) {
      const S = samplePrim(it.g, 12);
      if (visAll.some((v) => S.every((p) => primDist(p, v.g) <= tol))) continue;
    }
    out.push(it);
  }
  return out;
}

/** Öğelerin 2B sınırları [x0, y0, x1, y1] ya da null */
export function itemsExtents(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    for (const [x, y] of samplePrim(it.g, 32)) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

// ------------------------------------------------------------------ kesit halkaları (saf)

/** İlkelin başlangıç ve bitiş noktaları (daire: tek noktalı kapalı) */
export function primEnds(g) {
  if (g.t === 'line') return [g.a, g.b];
  if (g.t === 'arc') return [[g.c[0] + g.r * Math.cos(g.a0), g.c[1] + g.r * Math.sin(g.a0)], [g.c[0] + g.r * Math.cos(g.a1), g.c[1] + g.r * Math.sin(g.a1)]];
  if (g.t === 'circle') { const p = [g.c[0] + g.r, g.c[1]]; return [p, p]; }
  const s = samplePrim(g, 2); return [s[0], s[s.length - 1]];
}

/**
 * Kesit ilkellerini uç uca zincirler. @returns {{segs: {g, rev: boolean}[], closed: boolean}[]}
 */
export function chainLoops(prims, tol) {
  const used = new Array(prims.length).fill(false);
  const loops = [];
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
  for (let i = 0; i < prims.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const g0 = prims[i];
    if (g0.t === 'circle' || (g0.t === 'poly' && g0.closed) || (g0.t === 'ellipse' && g0.a1 - g0.a0 >= TAU - 1e-9)) { loops.push({ segs: [{ g: g0, rev: false }], closed: true }); continue; }
    const segs = [{ g: g0, rev: false }];
    const [start] = primEnds(g0);
    let end = primEnds(g0)[1];
    let grew = true;
    while (grew && !near(end, start)) {
      grew = false;
      for (let j = 0; j < prims.length; j++) {
        if (used[j]) continue;
        const [a, b] = primEnds(prims[j]);
        if (near(a, end)) { segs.push({ g: prims[j], rev: false }); end = b; used[j] = true; grew = true; break; }
        if (near(b, end)) { segs.push({ g: prims[j], rev: true }); end = a; used[j] = true; grew = true; break; }
      }
    }
    loops.push({ segs, closed: near(end, start) });
  }
  return loops;
}

/**
 * Kapalı halka → bulge'lı köşeler [{x, y, bulge}] (HATCH / LWPOLYLINE). Yay: bulge = ±tan(süpürme/4); daire iki yarım yay
 * (bulge 1); elips / spline / çoklu çizgi örneklenir.
 */
export function loopVertices(loop) {
  const out = [];
  for (const { g, rev } of loop.segs) {
    if (g.t === 'circle') {
      out.push({ x: g.c[0] + g.r, y: g.c[1], bulge: 1 }, { x: g.c[0] - g.r, y: g.c[1], bulge: 1 });
      continue;
    }
    if (g.t === 'line') { const p = rev ? g.b : g.a; out.push({ x: p[0], y: p[1], bulge: 0 }); continue; }
    if (g.t === 'arc') {
      const b = Math.tan((g.a1 - g.a0) / 4);
      const [s0, s1] = primEnds(g);
      const p = rev ? s1 : s0;
      out.push({ x: p[0], y: p[1], bulge: rev ? -b : b });
      continue;
    }
    // son nokta bir sonraki parçanın başlangıcıdır (kapalı tek parça: ilk noktaya döner)
    const pts = g.t === 'poly' ? (g.closed ? [...g.pts, g.pts[0]] : g.pts.slice()) : samplePrim(g, 48);
    if (rev) pts.reverse();
    for (const p of pts.slice(0, -1)) out.push({ x: p[0], y: p[1], bulge: 0 });
  }
  return out;
}

/** Bulge'lı kapalı halkanın işaretli alanı (saat yönü tersine pozitif; yay kesmeleri kesin) */
export function loopArea(verts) {
  let A = 0;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const p = verts[i], q = verts[(i + 1) % n];
    A += (p.x * q.y - q.x * p.y) / 2;
    const b = p.bulge || 0;
    if (b) {
      const c = Math.hypot(q.x - p.x, q.y - p.y);
      const th = 4 * Math.atan(b); // işaretli süpürme
      const r = c / (2 * Math.sin(Math.abs(th) / 2));
      A += Math.sign(th) * (r * r / 2) * (Math.abs(th) - Math.sin(Math.abs(th)));
    }
  }
  return A;
}

/** Bulge'lı halkayı çokgene açar (iç nokta sınaması için) */
export function loopPolygon(verts, segs = 24) {
  const out = [];
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const p = verts[i], q = verts[(i + 1) % n];
    out.push([p.x, p.y]);
    const b = p.bulge || 0;
    if (!b) continue;
    const th = 4 * Math.atan(b), c = Math.hypot(q.x - p.x, q.y - p.y);
    if (!(c > 0)) continue;
    const r = c / (2 * Math.sin(Math.abs(th) / 2));
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, ux = (q.x - p.x) / c, uy = (q.y - p.y) / c;
    const h = r * Math.cos(Math.abs(th) / 2) * Math.sign(th); // merkez kirişin solunda (CCW yay için)
    const cx = mx - uy * h, cy = my + ux * h;
    const a0 = Math.atan2(p.y - cy, p.x - cx);
    for (let k = 1; k < segs; k++) { const a = a0 + th * (k / segs); out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  return out;
}

function inPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Kapalı halkalardan tarama bölgeleri: iç içelik derinliği çift olan halka dış sınır, içindeki tek derinlikli halkalar
 * delik. @returns {{outer: verts, holes: verts[], area: number}[]}  area: net alan (delikler düşülmüş, kesin)
 */
export function hatchRegions(loops) {
  const L = loops.filter((x) => x.closed).map((x) => {
    let v = loopVertices(x);
    let A = loopArea(v);
    if (A < 0) { v = reverseVerts(v); A = -A; }
    return { v, A, poly: loopPolygon(v) };
  }).filter((x) => x.A > 0);
  const depth = L.map((x, i) => L.filter((o, j) => j !== i && o.A > x.A && inPoly(x.poly[0], o.poly)).length);
  const regs = [];
  L.forEach((x, i) => {
    if (depth[i] % 2) return;
    const holes = L.filter((h, j) => depth[j] === depth[i] + 1 && h.A < x.A && inPoly(h.poly[0], x.poly));
    regs.push({ outer: x.v, holes: holes.map((h) => reverseVerts(h.v)), area: x.A - holes.reduce((s, h) => s + h.A, 0) });
  });
  return regs;
}

/** Bulge'lı halkanın yönünü çevirir (bulge işaretleri ve sırası) */
export function reverseVerts(v) {
  const n = v.length;
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push({ x: v[i].x, y: v[i].y, bulge: -(v[(i - 1 + n) % n].bulge || 0) });
  return out;
}

// ------------------------------------------------------------------ OCCT köprüsü (async)

/**
 * Düzlemsel (z = 0, OCCT projectEdges çıktısı) ya da 3B kenarı görünüş ilkeline çevirir.
 * map: 3B nokta → [x, y] (izdüşüm çıktısında kimlik; kesitte tabana izdüşüm); w: düzlem normali (yay yönü için)
 */
export async function edgeToPrim(s, e, { map = (p) => [p[0], p[1]], w = [0, 0, 1], polySegs = 64 } = {}) {
  const cd = await s.call('curveData', e);
  const P = async (t) => map(arr3(await s.call('curvePointAtParam', e, t)));
  const poly = async () => {
    const pts = [];
    for (let i = 0; i <= polySegs; i++) pts.push(await P(cd.first + (cd.last - cd.first) * (i / polySegs)));
    return { t: 'poly', pts, closed: false };
  };
  switch (cd.kind) {
    case 'line': return { t: 'line', a: await P(cd.first), b: await P(cd.last) };
    case 'circle': {
      const c = map(arr3(cd.center)), r = +cd.radius;
      const sgn = dot3(arr3(cd.axis), w);
      if (Math.abs(Math.abs(sgn) - 1) > 1e-9) return poly(); // daire düzleme eğik: izdüşüm elips → örnek
      if (cd.last - cd.first >= TAU - 1e-9) return { t: 'circle', c, r };
      const p0 = await P(cd.first), p1 = await P(cd.last);
      let a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]), a1 = Math.atan2(p1[1] - c[1], p1[0] - c[0]);
      if (sgn < 0) [a0, a1] = [a1, a0];
      return normArc({ t: 'arc', c, r, a0, a1 });
    }
    case 'ellipse': {
      const sgn = dot3(arr3(cd.axis), w);
      if (Math.abs(Math.abs(sgn) - 1) > 1e-9) return poly();
      const c = map(arr3(cd.center));
      const md = arr3(cd.majorDirection);
      const mEnd = map([arr3(cd.center)[0] + md[0] * cd.majorRadius, arr3(cd.center)[1] + md[1] * cd.majorRadius, arr3(cd.center)[2] + md[2] * cd.majorRadius]);
      const m = [mEnd[0] - c[0], mEnd[1] - c[1]];
      const ratio = cd.minorRadius / cd.majorRadius;
      const full = cd.last - cd.first >= TAU - 1e-9;
      let a0 = full ? 0 : cd.first, a1 = full ? TAU : cd.last;
      if (!full && sgn < 0) [a0, a1] = [-cd.last, -cd.first];
      if (!full) { const b0 = normAngle(a0); a1 = b0 + (a1 - a0); a0 = b0; }
      return { t: 'ellipse', c, m, ratio, a0, a1 };
    }
    default: {
      const nd = cd.bspline || (cd.kind === 'bspline' || cd.kind === 'bezier' ? await s.call('getNurbsCurveData', e).catch(() => null) : null);
      if (!nd || nd.periodic || !Array.isArray(nd.knots)) return poly();
      const knots = [];
      nd.knots.forEach((k, i) => { for (let m = 0; m < (nd.multiplicities?.[i] || 1); m++) knots.push(+k); });
      const np = nd.poles.length / 3;
      const span = Math.abs(knots[knots.length - 1] - knots[0]) || 1;
      // kırpılmış eğri (parametre aralığı düğüm aralığından dar) ya da tutarsız veri → örnek
      if (knots.length !== np + nd.degree + 1 || Math.abs(knots[nd.degree] - cd.first) > 1e-9 * span || Math.abs(knots[knots.length - 1 - nd.degree] - cd.last) > 1e-9 * span) return poly();
      const poles = [];
      for (let i = 0; i < np; i++) poles.push(map([nd.poles[3 * i], nd.poles[3 * i + 1], nd.poles[3 * i + 2]]));
      const weights = nd.rational ? nd.weights.map(Number) : null;
      return { t: 'spline', degree: nd.degree, knots, poles, weights };
    }
  }
}

/**
 * Dikiş kenarları (tek yüze iki kez bağlı kenar; silindir/koni/küre/simit/dönel yüz) görünüş düzleminde:
 * [{pts, outline}] — outline: kenar boyunca yüz normali bakış yönüne dik (silüet üzerinde).
 */
export async function seamCurves(s, h, B, origin, { samples = 7 } = {}) {
  const PERIODIC = new Set(['cylinder', 'cone', 'sphere', 'torus', 'revolution']);
  const [edges, faces, anc] = await Promise.all([s.call('getSubShapes', h, 'edge'), s.call('getSubShapes', h, 'face'), s.call('ancestorsIndexed', h, 'edge', 'face')]);
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const o0 = anc.offsets[i], o1 = anc.offsets[i + 1];
    if (o1 - o0 !== 1) continue;
    const f = faces[anc.values[o0]];
    const kind = await s.call('surfaceType', f).catch(() => null);
    if (!PERIODIC.has(kind)) continue;
    const { first, last } = await s.call('curveParameters', edges[i]);
    const pts = [];
    let outline = true;
    for (let k = 0; k < samples; k++) {
      const p = arr3(await s.call('curvePointAtParam', edges[i], first + (last - first) * (k / (samples - 1))));
      const q = sub3(p, origin);
      pts.push([dot3(q, B.u), dot3(q, B.v)]);
      if (outline) {
        try {
          const uv = await s.call('uvFromPoint', f, V3(p));
          const n = arr3(await s.call('surfaceNormal', f, uv.u, uv.v));
          const ln = Math.hypot(n[0], n[1], n[2]);
          if (ln > 0 && Math.abs(dot3(n, B.w)) / ln > 1e-6) outline = false;
        } catch { outline = false; }
      }
    }
    out.push({ pts, outline });
  }
  return out;
}

/**
 * Kesin HLR: OCCT projectEdges (HLRBRep) → temizlenmiş görünüş öğeleri.
 * @param {object} s  withScope kapsamı
 * @param {number} h  şekil (dünya koordinatlarında)
 * @param {{basis: {u,v,w}, origin: number[], hidden?: boolean, smooth?: boolean, tol?: number}} o
 * @returns {Promise<{items: {vis, kind, g}[], stats: object}>}
 */
export async function projectExact(s, h, { basis: B, origin = [0, 0, 0], hidden = true, smooth = false, tol = null } = {}) {
  const pd = await s.call('projectEdges', h, V3(origin), V3(B.w), V3(B.u));
  const raw = [];
  const stats = { edges: 0, seams: 0 };
  for (const [key, cls] of Object.entries(HLR_CLASSES)) {
    if (!pd?.[key]) continue; // boş bileşik 0 tutamacıyla gelir
    if (!cls.vis && !hidden) continue;
    if (cls.kind === 'smooth' && !smooth) continue;
    const edges = await s.call('getSubShapes', pd[key], 'edge');
    for (const e of edges) { raw.push({ ...cls, g: await edgeToPrim(s, e) }); stats.edges++; }
  }
  const bb = await s.call('getBoundingBox', h);
  const diag = Math.hypot(bb.xmax - bb.xmin, bb.ymax - bb.ymin, bb.zmax - bb.zmin) || 1;
  const T = tol ?? Math.max(diag * 1e-7, 1e-9);
  const seams = await seamCurves(s, h, B, origin);
  stats.seams = seams.length;
  const items = cleanupItems(applySeams(raw, seams, T * 10), T);
  return { items, stats, tol: T };
}

/**
 * Kesin kesit: OCCT sectionPlane (analitik kenarlar) → düzlem tabanında ilkeller ve tarama bölgeleri.
 * @param {{plane: {n, c}, basis: {u,v,w}, origin: number[], tol?: number}} o  basis.w = ±plane.n
 * @returns {Promise<{prims, loops, regions, area}>}
 */
export async function sectionExact(s, h, { plane, basis: B, origin = [0, 0, 0], tol = null } = {}) {
  const o3 = [plane.n[0] * plane.c, plane.n[1] * plane.c, plane.n[2] * plane.c];
  const sec = await s.call('sectionPlane', h, V3(o3), V3(plane.n));
  const map = (p) => { const q = sub3(p, origin); return [dot3(q, B.u), dot3(q, B.v)]; };
  const edges = sec ? await s.call('getSubShapes', sec, 'edge') : [];
  const prims = [];
  for (const e of edges) prims.push(await edgeToPrim(s, e, { map, w: B.w }));
  const bb = await s.call('getBoundingBox', h);
  const diag = Math.hypot(bb.xmax - bb.xmin, bb.ymax - bb.ymin, bb.zmax - bb.zmin) || 1;
  const T = tol ?? Math.max(diag * 1e-7, 1e-9);
  const loops = chainLoops(prims, T * 10);
  const regions = hatchRegions(loops);
  return { prims, loops, regions, area: regions.reduce((a, r) => a + r.area, 0) };
}

/** Kesit görünüşü için: düzlemin bakana dönük (atılan) tarafını kesip kalan parçayı verir */
export async function cutAway(s, h, plane) {
  const o3 = [plane.n[0] * plane.c, plane.n[1] * plane.c, plane.n[2] * plane.c];
  const hs = await s.call('halfSpace', V3(o3), V3(plane.n));
  return s.call('cut', h, hs);
}

/** Ağ HLR sonucunu (src/hlr.js computeHLR: x = p·u) görünüş öğelerine çevirir (origin çıkarılır) */
export function meshHlrItems(res, B, origin = [0, 0, 0]) {
  const ox = dot3(origin, B.u), oy = dot3(origin, B.v);
  const conv = (ch, vis) => ({ vis, kind: 'sharp', g: { t: 'poly', pts: ch.pts.map(([x, y]) => [x - ox, y - oy]), closed: !!ch.closed } });
  return [...(res.visibleChains || []).map((c) => conv(c, true)), ...(res.hiddenChains || []).map((c) => conv(c, false))];
}
