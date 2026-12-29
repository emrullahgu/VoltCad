// Nesnelerin 3B dönüşümü (3DMOVE, 3DROTATE, 3DSCALE, 3DALIGN, MIRROR3D ve Z'li TAŞI/KOPYALA) — saf mantık, DOM yok.
// Belge: docs/features/model3d.md · Matris: 3×4 satır düzeni (src/kernel3d/solids.js)
//   Uzay nesneleri (çizgi, nokta, 3DFACE, 3B polyline, spline, VSOLID) her dönüşümü alır.
//   Düz (2B) nesneler yalnız Z ekseni korunan dönüşümü alır: eğik düzleme yatırılmış 2B nesne bu programda çizilemez,
//   bu yüzden atlanır ve sayısı bildirilir (sessizce bozulmaz).
import { transformEntity } from './document.js';
import { freshIdentity } from './dxfident.js';
import { newId } from './editor.js';
import { getElevation, setElevation } from './model3d.js';
import { isNativeRegion } from './region.js';
import { isSolid, solidWorldMesh, setAnalytic, styleProps } from './kernel3d/api.js';
import { encodeMesh } from './kernel3d/mesh.js';
import { apply3, applyVec3, isPlanar3, similarity3, xf3Mesh, xf3Props } from './kernel3d/solids.js';
import { hasBrep, dropBrep } from './brep/entity.js';
import { transformProps } from './brep/massprop.js';
import { isAcisSolid, solidOf } from './acis/solid.js';
import { isPolyMeshEntity, polyMeshWorld } from './acis/doc.js';
import { registry } from './ext-api.js';
import { t, tn } from './i18n.js';

const clone = (o) => structuredClone(o);
const pt = (p, M) => { if (!p || typeof p.x !== 'number') return; const q = apply3(M, p.x, p.y, +p.z || 0); p.x = q[0]; p.y = q[1]; p.z = q[2]; };
const vec = (p, M) => { if (!p || typeof p.x !== 'number') return; const q = applyVec3(M, p.x, p.y, +p.z || 0); p.x = q[0]; p.y = q[1]; p.z = q[2]; };

function spatial(e, M) {
  switch (e.type) {
    case 'LINE':
      if (e.thickness && !isPlanar3(M)) return false;
      pt(e.startPoint, M); pt(e.endPoint, M); if (e.thickness) e.thickness *= M[10];
      return true;
    case 'POINT': if (e.thickness && !isPlanar3(M)) return false; pt(e.position, M); if (e.thickness) e.thickness *= M[10]; return true;
    case '3DFACE': for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) pt(e[k], M); return true;
    case 'POLYLINE3D': for (const v of e.vertices || []) pt(v.vertex || v, M); return true;
    case 'SPLINE':
      for (const p of [...(e.controlPoints || []), ...(e.fitPoints || [])]) pt(p, M);
      vec(e.startTangent, M); vec(e.endTangent, M);
      return true;
    default: return false;
  }
}

/** Katının ağını dönüştürür: kimlik, geçmiş ve özellikler kalır; B-rep (yeni konuma taşınamaz) düşer */
function solid(e, M, planar) {
  const s2 = Math.sqrt(Math.abs(M[0] * M[5] - M[1] * M[4]));
  if (planar && Math.abs(M[11]) === 0 && Math.abs(M[10] - s2) <= 1e-12 * s2) { transformEntity(e, [M[0], M[4], M[1], M[5], M[3], M[7]]); return e; }
  const x = e.history?.params?.exact, mk = x?.mk, before = e.mesh;
  const props = x?.props ? xf3Props(transformProps(x.props, e._xf || null), M) : null;
  const out = dropBrep(e);
  out.mesh = encodeMesh(xf3Mesh(solidWorldMesh(e), M));
  delete out._xf;
  return x ? setAnalytic(out, mk && before && props?.area != null ? props : null) : out;
}

/**
 * Tek nesne (kopyası üzerinde çağrılır). Dönüş: {e, state}: 'ok' | 'noz' (Z bileşeni bu türde saklanmaz: yalnız XY uygulandı) |
 * 'raw' (ACIS katısı / ham ağ yükseklikte ya da eğik dönüşüm almaz: nesne değişmedi) | 'tilt' (eğik düzleme yatırılamaz: nesne değişmedi)
 */
export function transformEntity3(e, M) {
  const planar = isPlanar3(M);
  if (isSolid(e)) return { e: solid(e, M, planar), state: 'ok' };
  if (spatial(e, M)) return { e, state: 'ok' };
  if (isAcisSolid(e) || isPolyMeshEntity(e)) { // ham verili katı / ağ yalnız XY'de taşınır (_xf): yarım uygulanan dönüşüm yerine nesne olduğu gibi kalır
    const s = Math.sqrt(Math.abs(M[0] * M[5] - M[1] * M[4]));
    if (!planar || M[11] !== 0 || Math.abs(M[10] - s) > 1e-12 * s) return { e, state: 'raw' };
  }
  if (!planar) return { e, state: 'tilt' };
  const region = isNativeRegion(e), z0 = region ? +e.elevation || 0 : getElevation(e);
  transformEntity(e, [M[0], M[4], M[1], M[5], M[3], M[7]]);
  const s2 = Math.sqrt(Math.abs(M[0] * M[5] - M[1] * M[4])) || 1, cz = M[10];
  if (typeof e.thickness === 'number' && e.thickness) e.thickness *= cz;
  if (e.type === 'INSERT' && cz < 0) e.zScale = -(e.zScale ?? 1);
  const flat = Math.abs(M[11]) === 0 && Math.abs(Math.abs(cz) - s2) <= 1e-12 * s2;
  if (z0 == null) return { e, state: flat ? 'ok' : 'noz' };
  const z = cz * z0 + M[11];
  if (region) e.elevation = z; else if (z !== z0) setElevation(e, z);
  return { e, state: 'ok' };
}

/**
 * Belge komutu: tek geri alma adımı. copy: kopya üretir (kaynak kalır).
 * @returns {{ok, ids, n, tilt, noz, brep, note}}  note: atlanan / kısmen uygulanan nesneler için ileti eki
 */
export function transform3Command(doc, label, ids, M, { copy = false } = {}) { return transformMany3Command(doc, label, ids, [M], { copy }); }

/** Aynı nesnelere birden çok dönüşüm (3DARRAY: her matris için bir kopya) — tek geri alma adımı */
export function transformMany3Command(doc, label, ids, Ms, { copy = true } = {}) {
  const changes = [], out = [], skip = new Set(), rawSkip = new Set(), flatZ = new Set();
  let brep = 0;
  for (const M of Ms) for (const id of ids) {
    const it = doc.items.get(id);
    if (!it) continue;
    const had = hasBrep(it.e), r = transformEntity3(clone(it.e), M);
    if (r.state === 'tilt') { skip.add(id); continue; }
    if (r.state === 'raw') { rawSkip.add(id); continue; }
    if (r.state === 'noz') flatZ.add(id);
    if (had && !hasBrep(r.e)) brep++;
    if (copy) { const nid = newId(); changes.push({ id: nid, before: null, after: freshIdentity(doc, r.e) }); out.push(nid); } else { changes.push({ id, before: clone(it.e), after: r.e }); out.push(id); }
  }
  if (changes.length) doc.commit(label, changes);
  const tilt = skip.size, noz = flatZ.size;
  const note = (tilt ? tn(' — {n} 2B nesne eğik düzleme yatırılamadığı için atlandı', tilt) : '')
    + (noz ? tn(' — {n} nesnenin türü yükseklik saklamıyor: yalnız XY uygulandı', noz) : '')
    + (rawSkip.size ? tn(' — {n} ACIS katısı / ağ nesnesi yalnız XY düzleminde taşınabilir, atlandı: önce CONVTOSOLID', rawSkip.size) : '')
    + (brep ? tn(' — {n} katının kesin B-rep verisi korunamadı (ağ katısı olarak kaldı)', brep) : '');
  return { ok: changes.length > 0, ids: out, n: changes.length, tilt, noz, brep, note };
}
export { similarity3 };

/**
 * Blok parçalama (src/explodez.js): katı / ağ içeriğinin M altındaki parçaları. Katı ve ağ olmayanda undefined. Z'si XY ölçeğiyle
 * uyumlu ise nesne olduğu gibi taşınır; değilse ACIS katısı VSOLID'e, ham ağ 3DFACE'lere çevrilir (ham veri Z / eğim almaz).
 * Çevrilemeyen ACIS katısında null.
 */
export function explodeSolidXf3(be, M) {
  const acis = isAcisSolid(be), mesh = !acis && isPolyMeshEntity(be);
  if (!acis && !mesh && !isSolid(be)) return undefined;
  const e = clone(be); delete e.handle;
  if (!acis && !mesh) return [solid(e, M, isPlanar3(M) && similar2(M))];
  if (similar2(M)) { const r = transformEntity3(e, M); if (r.state !== 'raw') return [r.e]; }
  if (acis) { try { return [solid(clone(solidOf(be)), M, false)]; } catch { return null; } }
  const w = polyMeshWorld(be);
  if (!w) return null;
  const { pos, tri } = xf3Mesh(w, M), st = styleProps(be), c = (i) => ({ x: pos[3 * tri[i]], y: pos[3 * tri[i] + 1], z: pos[3 * tri[i] + 2] }), out = [];
  for (let i = 0; i < tri.length; i += 3) out.push({ type: '3DFACE', ...st, corner1: c(i), corner2: c(i + 1), corner3: c(i + 2), corner4: c(i + 2) });
  return out;
}
/** XY bölümü benzerlik mi (eşit ölçek, dönme, ayna) */
const similar2 = (M) => { const a = Math.hypot(M[0], M[4]), b = Math.hypot(M[1], M[5]); return Math.abs(a - b) <= 1e-9 * a && Math.abs(M[0] * M[1] + M[4] * M[5]) <= 1e-9 * a * b; };
registry.solidXf3 = explodeSolidXf3;
