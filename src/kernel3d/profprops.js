// Eğri kenarlı profilden (yaylı polyline, daire, elips, bölge) dik ekstrüzyon ve döndürmenin kesin kütle özellikleri.
// Üçgen ağı yayı kirişle örnekler; buradaki değerler gerçek yay / elips üzerinden hesaplanır. DOM yok.
//   ∫∫ u^a·r^b dA = ∮ u^(a+1)/(a+1)·r^b dr (Green); kenar başına 16 noktalı Gauss–Legendre, yaylar en çok 45° dilimle
//   (düz kenarda polinom, yayda ~1e-15 göreli hata). Döndürme: hacim = θ·∫r dA (Pappus), yan yüz = θ·∮r ds.
import { regionLoops, isNativeRegion, combineLoops, loopArea, reverseLoop, OPS } from '../region.js';
import { getElevation, isProfile } from '../model3d.js';
import { ringArea } from './mesh.js';
import { pointInRing } from './rings.js';

const TAU = Math.PI * 2;
// 16 noktalı Gauss–Legendre: kökler Newton ile bir kez bulunur
const GL = (() => {
  const n = 16, out = [];
  for (let i = 0; i < n; i++) {
    let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5)), d = 1;
    for (let k = 0; k < 50; k++) {
      let p0 = 1, p1 = x;
      for (let j = 2; j <= n; j++) [p0, p1] = [p1, ((2 * j - 1) * x * p1 - (j - 1) * p0) / j];
      d = (n * (x * p1 - p0)) / (x * x - 1);
      const s = p1 / d; x -= s;
      if (Math.abs(s) < 1e-16) break;
    }
    out.push([(x + 1) / 2, 1 / ((1 - x * x) * d * d)]); // [0, 1] aralığı
  }
  return out;
})();

/** Kenar: {n: dilim, at(t) → [x, y, dx/dt, dy/dt]}, t ∈ [0, 1] */
const line = (p, q) => ({ n: 1, p, q, at: (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, q[0] - p[0], q[1] - p[1]] });
/** C + M·cos a + m·sin a, a: a0 → a0 + w (daire yayı ya da elips) */
const conic = (C, M, m, a0, w) => ({
  n: Math.max(1, Math.ceil(Math.abs(w) / (Math.PI / 4))), curved: { C, M, m, a0, w },
  at: (t) => { const a = a0 + w * t, c = Math.cos(a), s = Math.sin(a); return [C[0] + M[0] * c + m[0] * s, C[1] + M[1] * c + m[1] * s, w * (m[0] * c - M[0] * s), w * (m[1] * c - M[1] * s)]; },
});
const arcOf = (p, q, b) => {
  const th = 4 * Math.atan(b), dx = q[0] - p[0], dy = q[1] - p[1], ch = Math.hypot(dx, dy), r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2), R = Math.abs(r);
  const C = [(p[0] + q[0]) / 2 - (h * dy) / ch, (p[1] + q[1]) / 2 + (h * dx) / ch];
  return conic(C, [R, 0], [0, R], Math.atan2(p[1] - C[1], p[0] - C[0]), th);
};
const loopEdges = (v) => v.map((p, i) => { const q = v[(i + 1) % v.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-15 ? null : Math.abs(p[2]) < 1e-9 ? line(p, q) : arcOf(p, q, p[2]); }).filter(Boolean);

/** Profilin kesin kenar halkaları [{edges, sign: +1 dış / −1 delik}] ve taban Z'si; desteklenmeyen nesnede null */
export function exactLoops(e) {
  const fx = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  let L;
  if (e.type === 'CIRCLE') L = [[conic([fx * e.center.x, e.center.y], [e.radius, 0], [0, e.radius], 0, TAU)]];
  else if (e.type === 'ELLIPSE') {
    const M = e.majorAxisEndPoint, k = (e.axisRatio || 1) * fx; // profile.js ile aynı küçük eksen
    return { z: e.center.z || 0, loops: [{ sign: 1, edges: [conic([e.center.x, e.center.y], [M.x, M.y], [-M.y * k, M.x * k], 0, TAU)] }] };
  } else if (isNativeRegion(e)) L = regionLoops(e).map((lp) => loopEdges(lp.map((p) => [p.x, p.y, +(p.b ?? p.bulge ?? 0) || 0])));
  else if (isProfile(e)) {
    let v = (e.vertices || []).filter((q) => !(q.flag & 16));
    if (!(e.flag & 1)) v = v.slice(0, -1);
    L = [loopEdges(v.map((q) => [fx * q.x, q.y, fx * (q.bulge || 0)]))];
  } else return null;
  L = L.filter((x) => x.length);
  const ring = L.map((E) => E.flatMap((x) => Array.from({ length: x.curved ? x.n * 8 : 1 }, (_, i) => x.at(i / (x.curved ? x.n * 8 : 1)).slice(0, 2)))), area = ring.map((r) => Math.abs(ringArea(r)));
  const loops = L.map((edges, i) => {
    const p = edges[0].at(0.5);
    let d = 0;
    ring.forEach((r, j) => { if (j !== i && area[j] > area[i] && pointInRing(p, r)) d++; });
    return { edges, sign: d % 2 ? -1 : 1 };
  });
  return { z: isNativeRegion(e) ? +e.elevation || 0 : getElevation(e) || 0, loops };
}

/** Yerel (u, r) eksenlerinde momentler: M(a, b) = ∫∫ u^a r^b dA, çevre, ∮ r ds, r aralığı */
function moments(loops, o, u, w) {
  const M = {}, KEYS = []; let per = 0, rds = 0, lo = Infinity, hi = -Infinity;
  for (let a = 0; a <= 3; a++) for (let b = 0; a + b <= 3; b++) { KEYS.push([a, b]); M[a + ',' + b] = 0; }
  for (const { edges, sign } of loops) {
    const m = KEYS.map(() => 0);
    for (const E of edges) for (let k = 0; k < E.n; k++) for (const [x, wt] of GL) {
      const [px, py, dx, dy] = E.at((k + x) / E.n), W = wt / E.n, X = px - o[0], Y = py - o[1];
      const U = X * u[0] + Y * u[1], R = X * w[0] + Y * w[1], dR = (dx * w[0] + dy * w[1]) * W, ds = Math.hypot(dx, dy) * W;
      per += ds; rds += Math.abs(R) * ds; lo = Math.min(lo, R); hi = Math.max(hi, R);
      KEYS.forEach(([a, b], i) => { m[i] += (U ** (a + 1) / (a + 1)) * R ** b * dR; });
    }
    const s = sign * (m[0] < 0 ? -1 : 1);
    KEYS.forEach(([a, b], i) => { M[a + ',' + b] += s * m[i]; });
  }
  return { M: (a, b) => M[a + ',' + b], per, rds, lo, hi };
}
const centerOf = (loops) => loops[0].edges[0].at(0);
/** Kutu: düz kenar uçları, koniklerin eksenlere teğet noktaları */
function boxOf(loops) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); };
  for (const { edges } of loops) for (const E of edges) {
    add(E.at(0)); add(E.at(1));
    if (E.curved) for (const k of [0, 1]) for (const h of [0, Math.PI]) {
      const { M, m, a0, w } = E.curved;
      let t = (Math.atan2(m[k], M[k]) + h - a0) / w; const per = TAU / Math.abs(w);
      t -= Math.floor(t / per) * per;
      if (t <= 1) add(E.at(t));
    }
  }
  return b;
}
const curvedLoops = (loops) => loops.some((l) => l.edges.some((x) => x.curved));

/** Dik ekstrüzyon; düz kenarlı profilde null (ağ değerleri zaten kesin) */
export function extrudeProps(e, h) {
  const x = exactLoops(e);
  if (!x || !curvedLoops(x.loops)) return null;
  const o = centerOf(x.loops), { M, per } = moments(x.loops, o, [1, 0], [0, 1]), A = M(0, 0), H = Math.abs(h);
  if (!(A > 0)) return null;
  const cx = M(1, 0) / A, cy = M(0, 1) / A, V = A * H, b = boxOf(x.loops);
  const xx = (M(2, 0) - A * cx * cx) * H, yy = (M(0, 2) - A * cy * cy) * H, xy = (M(1, 1) - A * cx * cy) * H, zz = (V * H * H) / 12;
  return {
    volume: V, area: 2 * A + per * H, centroid: [o[0] + cx, o[1] + cy, x.z + h / 2],
    inertia: [yy + zz, -xy, 0, -xy, xx + zz, 0, 0, 0, xx + yy], bbox: [b[0], b[1], Math.min(x.z, x.z + h), b[2], b[3], Math.max(x.z, x.z + h)],
  };
}

/**
 * Döndürme profili uygun mu — gerçek eğriler üzerinden, bölüm sayısından bağımsız (kaba çokgen ekseni kesen yayı kaçırır).
 * 'cross': bir halka ekseni keser · 'overlap': eksenin iki yanındaki parçalar aynı hacmi iki kez süpürür · null: uygun
 */
export function revolveFault(e, p0, p1, angle) {
  const x = exactLoops(e);
  if (!x) return null;
  const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), w = [-(p1[1] - p0[1]) / L, (p1[0] - p0[0]) / L];
  const dist = (p) => (p[0] - p0[0]) * w[0] + (p[1] - p0[1]) * w[1], side = [];
  for (const { edges } of x.loops) {
    let lo = Infinity, hi = -Infinity;
    const add = (p) => { const d = dist(p); lo = Math.min(lo, d); hi = Math.max(hi, d); };
    for (const E of edges) {
      add(E.at(0)); add(E.at(1));
      if (!E.curved) continue;
      const { M, m, a0, w: sw } = E.curved, per = TAU / Math.abs(sw);
      for (const h of [0, Math.PI]) { // eksene teğet noktalar
        let s = (Math.atan2(m[0] * w[0] + m[1] * w[1], M[0] * w[0] + M[1] * w[1]) + h - a0) / sw;
        s -= Math.floor(s / per) * per;
        if (s <= 1) add(E.at(s));
      }
    }
    if (Math.min(-lo, hi) > 1e-6 * (hi - lo)) return 'cross';
    side.push(hi > -lo);
  }
  // aynı yandaki parçalar ayrıktır; karşı yandakiler yarım turdan sonra birbirinin yerine gelir
  if (!isNativeRegion(e) || Math.abs(angle) <= Math.PI * (1 + 1e-9) || side.every((s) => s === side[0])) return null;
  const all = regionLoops(e).filter((lp) => loopEdges(lp.map((p) => [p.x, p.y, p.b])).length), A = all.filter((_, i) => side[i]);
  const B = all.filter((_, i) => !side[i]).map((lp) => reverseLoop(lp.map((p) => { const d = 2 * dist([p.x, p.y]); return { x: p.x - d * w[0], y: p.y - d * w[1], b: -p.b }; })));
  const area = (l) => Math.abs(l.reduce((s, lp) => s + loopArea(lp), 0));
  return area(combineLoops(A, B, OPS.INTERSECT)) > 1e-6 * Math.min(area(A), area(B)) ? 'overlap' : null;
}

/** Döndürme (eksen p0→p1, XY düzleminde; açı radyan, sağ el kuralı). Profil ekseni kesiyorsa null */
export function revolveProps(e, p0, p1, angle) {
  const x = exactLoops(e);
  if (!x) return null;
  const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), u = [(p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L];
  const c0 = centerOf(x.loops), k = (c0[0] - p0[0]) * u[0] + (c0[1] - p0[1]) * u[1], o = [p0[0] + u[0] * k, p0[1] + u[1] * k]; // eksende, profile yakın orijin
  let w = [-u[1], u[0]], m = moments(x.loops, o, u, w);
  if (m.hi <= -m.lo) { w = [u[1], -u[0]]; m = moments(x.loops, o, u, w); }
  const { M } = m, tol = 1e-9 * Math.max(Math.abs(m.lo), Math.abs(m.hi));
  if (m.lo < -tol || !(M(0, 1) > 0)) return null;
  const full = Math.abs(angle) >= TAU - 1e-9, a = full ? 0 : Math.min(0, angle), b = full ? TAU : Math.max(0, angle), th = b - a;
  const C = full ? 0 : Math.sin(b) - Math.sin(a), S = full ? 0 : Math.cos(a) - Math.cos(b), s2 = full ? 0 : (Math.sin(2 * b) - Math.sin(2 * a)) / 4, CS = full ? 0 : (Math.sin(b) ** 2 - Math.sin(a) ** 2) / 2;
  const V = th * M(0, 1), n = [0, 0, u[0] * w[1] - u[1] * w[0]]; // n = u × w
  const c = [M(1, 1) * th / V, (M(0, 2) * C) / V, (M(0, 2) * S) / V];
  const q = [[M(2, 1) * th, M(1, 2) * C, M(1, 2) * S], [0, M(0, 3) * (th / 2 + s2), M(0, 3) * CS], [0, 0, M(0, 3) * (th / 2 - s2)]];
  const E3 = [[u[0], u[1], 0], [w[0], w[1], 0], n], I = new Array(9).fill(0);
  let tr = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const v = q[Math.min(i, j)][Math.max(i, j)] - V * c[i] * c[j];
    if (i === j) tr += v;
    for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) I[r * 3 + s] -= v * E3[i][r] * E3[j][s];
  }
  for (const d of [0, 4, 8]) I[d] += tr;
  const W = [0, 1, 2].map((r) => c[0] * E3[0][r] + c[1] * E3[1][r] + c[2] * E3[2][r]);
  return { volume: V, area: th * m.rds + (full ? 0 : 2 * M(0, 0)), centroid: [o[0] + W[0], o[1] + W[1], x.z + W[2]], inertia: I, bbox: null };
}

/** Ağ hacmiyle kaba tutarlılık: kendini kesen / onarılmış profilde kesin değer kullanılmaz */
export const agrees = (p, meshVol) => (p && Math.abs(p.volume - Math.abs(meshVol)) <= 0.12 * p.volume ? p : null);
