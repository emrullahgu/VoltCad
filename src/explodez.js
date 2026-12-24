// Blok parçalamada (EXPLODE) üçüncü boyut: ekleme noktasının Z'si, zScale, taban noktasının Z'si ve ters OCS — saf mantık.
// XY dönüşümünü modify.js explodeEntity / affine.js yapar; burada WCS z' = k·z + dz ve kalınlık uygulanır. Katı ve ağların Z'si
// XY dönüşümünden ayrılamaz (tek ağ): onları src/xform3d.js'in kaydettiği registry.solidXf3 dönüştürür.
// Belge: docs/features/model3d.md
import { transformEntity } from './document.js';
import { isTiltedOcs, ocsAxes, ocsHeight, normalOf } from './ocs.js';
import { getElevation, setElevation, ocsSign } from './model3d.js';
import { registry as EXT } from './ext-api.js';

const SPATIAL = new Set(['LINE', 'POINT', '3DFACE', 'POLYLINE3D', 'SPLINE']);
const zp = (p, k, dz) => { if (p && typeof p.x === 'number') { const z = k * (+p.z || 0) + dz; if (z !== (+p.z || 0)) p.z = z; } };

/** INSERT'in Z bağıntısı: içerik noktasının WCS z' = k·z + dz */
export function insertZ(e, basePoint) {
  const s = ocsSign(e), k = (e.zScale ?? 1) * s || s;
  return { k, dz: s * (+e.insertionPoint?.z || 0) - k * (+basePoint?.z || 0) };
}

/** Katı / ağ içeriğinin parçaları; başka türde undefined, dönüştürülemiyorsa null. m: XY afini */
export function explodeSolid(be, m, { k, dz }) {
  return EXT.solidXf3?.(be, [m[0], m[2], 0, m[4], m[1], m[3], 0, m[5], 0, 0, k, dz]);
}

/** Eğik düzlemdeki nesneyi WCS Z'de dz kaydırır (üstten görünüşü değişmez) */
function liftTilted(x, dz) {
  if (!dz) return;
  const n = normalOf(x), o = ocsAxes(n), t = x.text && typeof x.text === 'object' ? x.text : null, h = ocsHeight(x) + dz * o.n.z, up = { x: 0, y: 0, z: 1 };
  x.extrusionDirection = { ...up }; if (t?.extrusionDirection) t.extrusionDirection = { ...up };
  transformEntity(x, [1, 0, 0, 1, dz * o.x.z, dz * o.y.z]);
  x.extrusionDirection = { ...n }; if (t?.extrusionDirection) t.extrusionDirection = { ...n };
  for (const p of [x.center, x.insertionPoint, x.corner1, x.corner2, x.corner3, x.corner4, (t || x).startPoint, (t || x).endPoint]) if (p) p.z = h;
  if (!['CIRCLE', 'ARC', 'INSERT', 'SOLID', 'TRACE'].includes(x.type)) x.elevation = h;
}

/** Blok nesnesi be'nin XY'si dönüştürülmüş parçalarına Z'yi uygular (yerinde) */
export function explodeZ(be, parts, { k, dz }) {
  const same = SPATIAL.has(be.type), z0 = same ? 0 : getElevation(be) ?? ocsSign(be) * (+be.elevation || 0), z = k * z0 + dz;
  for (const x of parts) {
    if (isTiltedOcs(x)) { liftTilted(x, dz); continue; } // eğik düzlemin yüksekliği kendi normali boyuncadır: transformEntity koydu
    if (x.type === 'INSERT') { const n = (be.type === 'INSERT' ? be.zScale ?? 1 : 1) * k; if (n !== (x.zScale ?? 1)) x.zScale = n; }
    if (k !== 1 && typeof x.thickness === 'number' && x.thickness) x.thickness *= k;
    if (same && x.type === be.type) {
      for (const n of ['startPoint', 'endPoint', 'position', 'corner1', 'corner2', 'corner3', 'corner4']) zp(x[n], k, dz);
      for (const v of x.type === 'POLYLINE3D' ? x.vertices || [] : []) zp(v.vertex || v, k, dz);
      if (x.type === 'SPLINE') { for (const p of [...(x.controlPoints || []), ...(x.fitPoints || [])]) zp(p, k, dz); zp(x.startTangent, k, 0); zp(x.endTangent, k, 0); }
    } else {
      const now = getElevation(x);
      if (now == null) { if (typeof x.elevation === 'number' || z) x.elevation = ocsSign(x) * z || 0; } else if (now !== z) setElevation(x, z);
    }
  }
  return parts;
}
