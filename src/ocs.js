// Nesne koordinat sistemi (OCS, DXF 210/220/230 normali) — saf mantık, içe aktarımı yok (geometry.js, document.js, dxf2004.js kullanır).
// VoltCAD düzlemi üstten (WCS XY) çizer. Üç durum vardır:
//   normal = +Z            OCS = WCS
//   normal = −Z            aynalı düzlem: WCS x = −OCS x
//   başka (eğik) normal    keyfi eksen algoritması; görünüm düzlemin XY'ye izdüşümüdür
// OCS_TYPES'taki varlıkların koordinatları OCS'dedir; LINE, POINT, ELLIPSE, SPLINE, MTEXT… WCS'dedir (normal yalnız kalınlık / açı yönü).

export const OCS_TYPES = new Set(['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'SOLID', 'TRACE', 'TEXT', 'ATTRIB', 'ATTDEF', 'INSERT', 'HATCH']);

/** Varlığın normali (yazı alanları iç içe olan ATTRIB / ATTDEF dahil) */
export const normalOf = (e) => e?.extrusionDirection || (e?.text && typeof e.text === 'object' ? e.text.extrusionDirection : null) || null;

/** Normal ne +Z ne −Z mi */
export function isTilted(n) {
  if (!n || typeof n.x !== 'number') return false;
  const L = Math.hypot(n.x, n.y, n.z || 0);
  return L > 1e-9 && Math.hypot(n.x, n.y) > 1e-6 * L;
}

const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const unit = (v) => { const L = Math.hypot(v.x, v.y, v.z) || 1; return { x: v.x / L, y: v.y / L, z: v.z / L }; };

/** Keyfi eksen algoritması (DXF başvurusu): {x, y, n} birim eksenler (WCS) */
export function ocsAxes(n0) {
  const n = unit({ x: n0.x || 0, y: n0.y || 0, z: n0.z || 0 });
  const x = unit(Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? cross({ x: 0, y: 1, z: 0 }, n) : cross({ x: 0, y: 0, z: 1 }, n));
  return { x, y: unit(cross(n, x)), n };
}

/** OCS (x, y, h) → üstten görünüm: 2B afin matris [a, b, c, d, tx, ty] */
export function ocsPlan(n, h = 0) {
  const o = ocsAxes(n);
  return [o.x.x, o.x.y, o.y.x, o.y.y, o.n.x * h, o.n.y * h];
}

/** Varlığın düzleminin yüksekliği (OCS z) */
export function ocsHeight(e) {
  switch (e.type) {
    case 'CIRCLE': case 'ARC': return e.center?.z || 0;
    case 'SOLID': case 'TRACE': return e.corner1?.z || 0;
    case 'INSERT': return e.insertionPoint?.z || 0;
    case 'TEXT': case 'ATTRIB': case 'ATTDEF': { const t = e.text && typeof e.text === 'object' ? e.text : e; return t.startPoint?.z ?? t.elevation ?? 0; }
    default: return e.elevation || 0;
  }
}

/**
 * Üstten görünümdeki m dönüşümünün (z ekseni aynı ölçekle) normali n olan düzlemdeki karşılığı.
 * → {mm: OCS içi 2B matris, n: yeni normal, z: (h) => yeni yükseklik}. mm de eşit ölçekli (gerekirse aynalı) dönüşümdür.
 */
export function ocsTransform(n0, m) {
  const sc = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const M = (v) => ({ x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y, z: sc * v.z });
  const a = ocsAxes(n0);
  let n = unit(M(a.n));
  for (const k of ['x', 'y', 'z']) if (Math.abs(n[k]) < 1e-15) n[k] = 0;
  const b = ocsAxes(n), X = M(a.x), Y = M(a.y), T = { x: m[4], y: m[5], z: 0 };
  return { n, mm: [dot(X, b.x), dot(X, b.y), dot(Y, b.x), dot(Y, b.y), dot(T, b.x), dot(T, b.y)], z: (h) => (isTilted(n0) ? sc * h : h) + dot(T, b.n) };
}

/** WCS varlığının (LINE, POINT, ELLIPSE, MTEXT…) eğik normali m ile döner */
export function turnNormal(n0, m) {
  const n = ocsTransform(n0, [m[0], m[1], m[2], m[3], 0, 0]).n;
  return n;
}
