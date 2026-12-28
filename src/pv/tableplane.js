// Masa düzlemi (eğimli arazi): saf geometri. Yerel çerçeve arrayFrame ile aynıdır: u sıra boyunca, v arkaya, z yukarı; metre, açı derece.
// Belge: docs/features/pvterrain.md
// Masa noktası P(s, t) = P0 + s·A + t·D; s: eksen boyunca 0…W, t: eğim yönünde 0…L (ikisi de eğik uzunluk).
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/** @param {{u0:number, v0:number, z0:number, W:number, L:number, beta:number, tau:number}} o beta, tau derece; tau > 0: +u yönünde yükselir */
export function tablePlane({ u0, v0, z0, W, L, beta, tau = 0 }) {
  const b = beta * D2R, a = tau * D2R, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const N = [-sa * cb, -sb, ca * cb];
  return { u0, v0, z0, W, L, beta, tau, A: [ca, 0, sa], D: [-sa * sb, cb, ca * sb], N, pu: sa / ca, pv: sb / (ca * cb), planW: W * ca, planD: L * cb, shear: -L * sa * sb };
}
/** Masa üzerindeki nokta [u, v, z] */
export const planePoint = (m, s, t) => [m.u0 + s * m.A[0] + t * m.D[0], m.v0 + t * m.D[1], m.z0 + s * m.A[2] + t * m.D[2]];
/**
 * İki modül arasındaki köprü kablosunun eğim yönündeki boyu [m]: planda |Δv|, masanın (çatı düzleminde bütün yüzeyin) üstünde kalan bölümü eğik
 * uzunluğuyla. Masalar arasındaki geçiş planda kalır. @param {object} layout layoutArray ya da layoutTerrain sonucu @param {object} a, b modüller
 */
export function slopeRun(layout, a, b) {
  const lo = Math.min(a.v, b.v), hi = Math.max(a.v, b.v), A = layout.tables[a.table], B = layout.tables[b.table];
  const on = (v0, v1) => Math.max(0, Math.min(hi, v1) - Math.max(lo, v0));
  const over = layout.pitch?.mode === 'inplane' ? hi - lo : on(A.v0, A.v0 + A.d) + (A === B ? 0 : on(B.v0, B.v0 + B.d) - on(Math.max(A.v0, B.v0), Math.min(A.v0 + A.d, B.v0 + B.d)));
  return hi - lo + over * (1 / Math.cos((A.plane?.beta ?? layout.pitch.tilt) * D2R) - 1);
}
/** Düzlemin (u, v) noktasındaki kotu */
export const planeZ = (m, u, v) => m.z0 + m.pu * (u - m.u0) + m.pv * (v - m.v0);
/** Gerçek eğim ve azimut (K = 0, saat yönü): cos β' = cos τ·cos β; Δγ = atan2(sin τ·cos β, sin β) */
export function planeAngles(beta, tau, azimuth) {
  const b = beta * D2R, a = tau * D2R;
  const g = b === 0 && a === 0 ? 0 : Math.atan2(Math.sin(a) * Math.cos(b), Math.sin(b)) * R2D;
  return { tilt: Math.acos(Math.min(1, Math.cos(a) * Math.cos(b))) * R2D, az: (((azimuth + g) % 360) + 360) % 360 };
}
/** Güneşe doğru birim vektör, yerel çerçevede (dizi −v yönüne bakar) */
export function sunLocal(elev, sunAz, azimuth) {
  const e = elev * D2R, g = (sunAz - azimuth) * D2R;
  return [-Math.cos(e) * Math.sin(g), -Math.cos(e) * Math.cos(g), Math.sin(e)];
}
/** Birim karelik modül bloğu için INSERT alanları (metre): (s, t) sol alt köşe, w × d gerçek boy. W: arrayFrame().toWorld, ocsAxes: src/ocs.js */
export function moduleInsert(m, s, t, w, d, toWorld, ocsAxes) {
  const vec = (q) => { const o = toWorld(0, 0), p = toWorld(q[0], q[1]); return [p[0] - o[0], p[1] - o[1], q[2]]; };
  const p = planePoint(m, s, t), [x, y] = toWorld(p[0], p[1]), n = vec(m.N), a = vec(m.A), o = ocsAxes({ x: n[0], y: n[1], z: n[2] });
  const on = (q, e) => q[0] * e.x + q[1] * e.y + q[2] * e.z, P = [x, y, p[2]];
  return { insertionPoint: { x: on(P, o.x), y: on(P, o.y), z: on(P, o.n) }, xScale: w, yScale: d, zScale: 1, rotation: Math.atan2(on(a, o.y), on(a, o.x)), extrusionDirection: { x: n[0], y: n[1], z: n[2] } };
}
