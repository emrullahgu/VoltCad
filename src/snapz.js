// Yakalanan noktanın kotu (AutoCAD OSNAPZ = 0): Z saklayan çizim araçlarına (tool.snapZ) yakalanan nesnenin Z'si verilir.
// Kanca src/ext/solid3dcmds.js'te takılır (görüntüleyici paketinde yok). Taşı / kopyala ve elektrik araçları bilerek dışarıda: karışık kotlu altlıkta nesneler sezilmeden düşey kaymasın.
import { getElevation } from './model3d.js';
import { isTiltedOcs } from './ocs.js';

/** Noktalar dizisinin (kapalı olabilir) x,y'den geçen parçasındaki kot; üzerinde değilse null */
export function pathZ(pts, x, y, eps, closed = false) {
  const n = pts.length;
  for (const p of pts) if (Math.hypot(p.x - x, p.y - y) <= eps) return p.z || 0;
  for (let i = 0; i + 1 < n + (closed ? 1 : 0); i++) {
    const a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    if (!(L2 > 0)) continue;
    const u = ((x - a.x) * dx + (y - a.y) * dy) / L2;
    if (u < 0 || u > 1 || Math.hypot(a.x + dx * u - x, a.y + dy * u - y) > eps) continue;
    return (a.z || 0) + ((b.z || 0) - (a.z || 0)) * u;
  }
  return null;
}
/** Nesnenin x,y noktasındaki kotu; bilinemiyorsa null */
export function zAt(e, x, y, eps, blocks) {
  switch (e.type) {
    case 'LINE': return pathZ([e.startPoint, e.endPoint], x, y, eps);
    case 'POLYLINE3D': return pathZ(e.vertices || [], x, y, eps, !!(e.flag & 1));
    case '3DFACE': return pathZ([e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean), x, y, eps, true);
    case 'XLINE': case 'RAY': return e.firstPoint?.z || 0;
    case 'SPLINE': {
      const P = [...(e.fitPoints || []), ...(e.controlPoints || [])], z = P[0]?.z || 0;
      return P.every((p) => (p.z || 0) === z) ? z : pathZ([...(e.fitPoints || []), ...(e.controlPoints || []).filter((p, i, a) => !i || i === a.length - 1)], x, y, eps);
    }
    case 'INSERT': {
      if (isTiltedOcs(e)) return null;
      const on = Math.hypot(e.insertionPoint.x - x, e.insertionPoint.y - y) <= eps;
      return on || (blocks?.get(e.name)?.entities || []).every((q) => !getElevation(q)) ? getElevation(e) : null; // içi kotlu blok: yalnız ekleme noktası bilinir
    }
    default: return isTiltedOcs(e) ? null : getElevation(e);
  }
}
/** Yakalanan p'ye [x, y, z]; kot bulunamazsa ya da 0 iken geçerli yükseklik de 0 ise p olduğu gibi */
export function snappedZ(ed, p, elevation = 0) {
  const [x, y] = p, doc = ed.doc, eps = 1e-9 * (1 + Math.abs(x) + Math.abs(y)) + 1e-6;
  let line = null, mine = false;
  for (const id of doc.query(x - eps, y - eps, x + eps, y + eps)) {
    const it = doc.items.get(id);
    if (!it || !doc.isVisible(it) || ed.tool?.skipSnapIds?.has(id)) continue;
    const own = ed.snapsOf(it).some((s) => Math.hypot(s.x - x, s.y - y) <= eps);
    if (!own && line != null) continue;
    const z = zAt(it.e, x, y, eps, doc.blocks);
    if (z == null) continue;
    if (own && z === elevation) { line = z; break; } // aynı noktada geçerli yükseklikte nesne de var: üstüne düşen tek kotlu nesne düz planı bozmasın
    if (own && mine) continue;
    line = z; mine = own; // own: yakalama noktası bu nesnenin kendisinin; değilse yalnız üzerinden geçiyor (kesişim, en yakın)
  }
  return line == null || !(line || elevation) ? p : [x, y, line];
}
