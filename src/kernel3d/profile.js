// Katı çekirdeği (kernel3d) — 2B nesneden katı profili (halkalar). Saf mantık, DOM yok.
//   Kapalı LWPOLYLINE / 2B POLYLINE (yaylı), CIRCLE: model3d.profileOf (OCS Z=−1 aynası dahil)
//   ELLIPSE (tam), REGION (yerel bölge; birden çok dış halka ve delik): halkalar dış + delik gruplarına ayrılır
// Dönüş: {groups: [[dış, delik…]…] ([x,y] dizileri), z: taban yüksekliği (WCS)} ya da null. Kendini kesen polyline'da hata atar.
import { profileOf, isProfile } from '../model3d.js';
import { isNativeRegion, regionLoops } from '../region.js';
import { groupRings, pointInRing, selfCrosses } from './rings.js';
import { t } from '../i18n.js';

export { groupRings, pointInRing };

const TAU = Math.PI * 2;

/** Yaylı halka ({x,y,b}) → [x,y] noktaları (tam daire başına seg bölüm) */
export function flattenBulgeLoop(loop, seg = 64) {
  const out = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n], b = +(p.b ?? p.bulge ?? 0) || 0;
    out.push([p.x, p.y]);
    if (Math.abs(b) < 1e-12) continue;
    const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
    if (ch < 1e-15) continue;
    const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
    const cx = (p.x + q.x) / 2 - (h * dy) / ch, cy = (p.y + q.y) / 2 + (h * dx) / ch;
    const a0 = Math.atan2(p.y - cy, p.x - cx), R = Math.abs(r);
    const k = Math.max(2, Math.ceil((Math.abs(th) / TAU) * seg));
    for (let j = 1; j < k; j++) { const a = a0 + (th * j) / k; out.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]); }
  }
  return out;
}

/** Katı profili olabilir mi */
export const isSolidProfile = (e) => isProfile(e) || isNativeRegion(e) || (e?.type === 'ELLIPSE' && isFullEllipse(e));
function isFullEllipse(e) { const s = e.startAngle ?? 0, q = e.endAngle ?? TAU; return Math.abs(Math.abs(q - s) - TAU) < 1e-9 || (Math.abs(s) < 1e-12 && Math.abs(q) < 1e-12); }

/** Kapalı polyline kendini kesiyor mu. Yaylıda ince bölümle doğrulanır: birbirine yakın iki yayın kirişleri kesişebilir */
function crossed(e, p, segments) {
  if (e.type === 'CIRCLE') return false;
  const V = (e.vertices || []).filter((q) => !(q.flag & 16)), r = p ? p.pts : flattenBulgeLoop(V, segments);
  if (!r.length || !selfCrosses(r)) return false;
  return !V.some((v) => v.bulge) || selfCrosses(flattenBulgeLoop(V, 2048));
}

/** Nesneden profil grupları ve taban Z'si */
export function solidProfileOf(e, { segments = 64 } = {}) {
  if (!e) return null;
  if (isProfile(e)) {
    const p = profileOf(e, { segments });
    if (crossed(e, p, segments)) throw new Error(t('Profil kendini kesiyor: kesişen kenarları düzeltin'));
    if (!p) return null;
    return { groups: [[p.pts.map((q) => [q[0], q[1]])]], z: p.z || 0 };
  }
  if (isNativeRegion(e)) {
    const rings = regionLoops(e).map((lp) => flattenBulgeLoop(lp, segments));
    const groups = groupRings(rings);
    return groups.length ? { groups, z: +e.elevation || 0 } : null;
  }
  if (e.type === 'ELLIPSE' && isFullEllipse(e)) {
    // küçük eksen = N × büyük eksen · oran (N = ekstrüzyon yönü; Z = −1 ise yön döner)
    const c = e.center, M = e.majorAxisEndPoint, k = (e.axisRatio || 1) * (e.extrusionDirection?.z < -0.5 ? -1 : 1);
    const ring = [];
    const n = Math.max(8, Math.ceil(segments / 4) * 4);
    for (let i = 0; i < n; i++) { const a = (TAU * i) / n; ring.push([c.x + M.x * Math.cos(a) - M.y * k * Math.sin(a), c.y + M.y * Math.cos(a) + M.x * k * Math.sin(a)]); }
    return { groups: [[ring]], z: c.z || 0 };
  }
  return null;
}
