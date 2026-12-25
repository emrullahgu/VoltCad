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
