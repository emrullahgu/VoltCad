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

/** Kapalı halkanın iki kenarı birbirini kesiyor mu (yalnız gerçek kesişme; köşede ya da kenarda değme sayılmaz) */
export function selfCrosses(r) {
  const n = r.length, o = r[0];
  if (n < 4) return false;
  let far = 0, ext = 0;
  for (const p of r) { far = Math.max(far, Math.abs(p[0]), Math.abs(p[1])); ext = Math.max(ext, Math.abs(p[0] - o[0]), Math.abs(p[1] - o[1])); }
  const tol = Math.max(ext * 1e-9, far * 4e-15); // UTM koordinatının yuvarlaması kesişme sayılmaz
  const S = r.map((a, i) => { const b = r[(i + 1) % n]; return { a, b, L: Math.hypot(b[0] - a[0], b[1] - a[1]) * tol, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) }; }).sort((p, q) => p.x0 - q.x0);
  const side = (s, p) => { const v = (s.b[0] - s.a[0]) * (p[1] - s.a[1]) - (s.b[1] - s.a[1]) * (p[0] - s.a[0]); return v > s.L ? 1 : v < -s.L ? -1 : 0; };
  for (let i = 0; i < n; i++) for (let j = i + 1, s = S[i]; j < n && S[j].x0 <= s.x1; j++) {
    const q = S[j];
    if (q.y0 <= s.y1 && s.y0 <= q.y1 && side(s, q.a) * side(s, q.b) < 0 && side(q, s.a) * side(q, s.b) < 0) return true;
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
