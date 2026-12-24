// Polyline genişliklerinin DXF karşılığı (iki yazıcı da kullanır). Çizimle (geometry.js) aynı öncelik: sabit genişlik → parça
// başına genişlik → POLYLINE'ın varsayılan genişliği.
const num = (x) => (Number.isFinite(+x) ? +x : 0);

/**
 * @param {object} e  LWPOLYLINE / POLYLINE2D
 * @param {object[]} verts  yazılacak köşeler
 * @returns {{constant: number, per: [number, number][]|null}} per: köşe başına [başlangıç, bitiş] (DXF 40/41)
 */
export function polyWidths(e, verts) {
  if (num(e.constantWidth)) return { constant: num(e.constantWidth), per: null };
  if (verts.some((v) => num(v.startWidth) || num(v.endWidth))) return { constant: 0, per: verts.map((v) => [num(v.startWidth), num(v.endWidth)]) };
  const a = num(e.startWidth), b = num(e.endWidth ?? e.startWidth);
  if (!a && !b) return { constant: 0, per: null };
  return a === b ? { constant: a, per: null } : { constant: 0, per: verts.map(() => [a, b]) };
}
