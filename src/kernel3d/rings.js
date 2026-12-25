// Katı çekirdeği (kernel3d) — 2B halka gruplama (profile.js ile solids.js ortak; işçi paketine çizim modülleri girmez).
import { ringArea } from './mesh.js';

/** Nokta halkanın içinde mi (çift-tek kuralı) */
export function pointInRing(pt, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Kapalı halka kendini kesiyor mu (kenar ortasında ya da bir köşeden geçerek karşı tarafa; yalnız değme sayılmaz) */
export function selfCrosses(r) {
  r = r.filter((p, i) => { const q = r[(i + 1) % r.length]; return p[0] !== q[0] || p[1] !== q[1]; });
  const n = r.length, o = r[0];
  if (n < 4) return false;
  let far = 0, ext = 0;
  for (const p of r) { far = Math.max(far, Math.abs(p[0]), Math.abs(p[1])); ext = Math.max(ext, Math.abs(p[0] - o[0]), Math.abs(p[1] - o[1])); }
  const tol = Math.max(ext * 1e-9, far * 4e-15); // UTM koordinatının yuvarlaması kesişme sayılmaz
  const S = r.map((a, i) => { const b = r[(i + 1) % n]; return { i, a, b, L: Math.hypot(b[0] - a[0], b[1] - a[1]) * tol, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }; }).sort((p, q) => p.x0 - q.x0);
  const side = (s, p) => { const v = (s.b[0] - s.a[0]) * (p[1] - s.a[1]) - (s.b[1] - s.a[1]) * (p[0] - s.a[0]); return v > s.L ? 1 : v < -s.L ? -1 : 0; };
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
  // s'nin başlangıç köşesi q'nun üzerindeyse: köşeden geçen iki yol birbirinin öteki tarafına çıkıyor mu
  const through = (s, q) => {
    const P = s.a, before = (s.i + n - 1) % n;
    if (q.i === s.i || q.i === before || same(P, q.b) || side(q, P) || P[0] < q.x0 - tol || P[0] > q.x1 + tol || P[1] < q.y0 - tol || P[1] > q.y1 + tol) return false;
    const u = r[before], v = s.b, a = same(P, q.a) ? r[(q.i + n - 1) % n] : q.a, d = [u, v, a, q.b].map((p) => Math.atan2(p[1] - P[1], p[0] - P[0]));
    const w = d.slice(1).map((x) => (x - d[0] + 4 * Math.PI) % (2 * Math.PI)), near = (x) => Math.min(x, 2 * Math.PI - x) < 1e-7;
    if (w.some(near) || near(Math.abs(w[1] - w[0])) || near(Math.abs(w[2] - w[0]))) return false; // üst üste binen kenar: değme
    return (w[1] < w[0]) !== (w[2] < w[0]);
  };
  for (let i = 0; i < n; i++) for (let j = i + 1, s = S[i]; j < n && S[j].x0 <= s.x1 + tol; j++) {
    const q = S[j];
    if (q.y0 > s.y1 + tol || s.y0 > q.y1 + tol) continue;
    if (side(s, q.a) * side(s, q.b) < 0 && side(q, s.a) * side(q, s.b) < 0) return true;
    if (through(s, q) || through(q, s)) return true;
  }
  return false;
}

/**
 * Halkaları dış halka + delik gruplarına ayırır: iç içelik derinliği çift olan halka dıştır, tek olan en yakın
 * kapsayıcısının deliğidir (yönden bağımsız; ada içinde ada desteklenir).
 */
export function groupRings(rings) {
  const rs = rings.filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > 0);
  const area = rs.map((r) => Math.abs(ringArea(r)));
  const parent = rs.map((r, i) => {
    let best = -1;
    for (let j = 0; j < rs.length; j++) {
      if (j === i || area[j] <= area[i]) continue;
      if (pointInRing(probe(r), rs[j]) && (best < 0 || area[j] < area[best])) best = j;
    }
    return best;
  });
  const depth = rs.map((_, i) => { let d = 0; for (let p = parent[i]; p >= 0; p = parent[p]) d++; return d; });
  const groups = [];
  const gi = new Map();
  rs.forEach((r, i) => { if (depth[i] % 2 === 0) { gi.set(i, groups.length); groups.push([r]); } });
  rs.forEach((r, i) => { if (depth[i] % 2 === 1 && gi.has(parent[i])) groups[gi.get(parent[i])].push(r); });
  return groups;
}
/** Halkanın kesin iç noktası yerine kenar orta noktası yakınında bir nokta (kapsama testi için yeterli) */
function probe(r) { const a = r[0], b = r[1]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
