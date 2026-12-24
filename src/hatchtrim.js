// Tarama budama (TRIM) — DOM yok. Belge: docs/features/tarama-sinir.md
// Tıklanan noktayı saran, taramanın kendi sınırı ve kesici kenarların kurduğu bölge taramadan çıkarılır (yaylar tam).
import { bulgePts } from './geometry.js';
import { pickRegion } from './gaptol.js';
import { hatchLoops, subtractRegion } from './hatchgeom.js';
import { regionWinding } from './region.js';
import { dropAssoc } from './hatchassoc.js';

/**
 * @param {object} doc
 * @param {{id:number, e:object, bbox:number[]}} it tarama öğesi
 * @param {{ids?:Set<number>|null}} o ids: seçili kesici kenarlar (null: tüm görünür nesneler)
 * @returns {{after:object, removed:number}|{none:'outside'|'nocut'|'all'}} after: budanmış, ilişkisiz tarama
 */
export function trimHatchAt(doc, it, x, y, { ids = null } = {}) {
  const e = it.e;
  if (e.extrusionDirection?.z < -0.5) return { none: 'nocut' };
  const L = hatchLoops(e);
  if (!L.length || !regionWinding(L, x, y)) return { none: 'outside' };
  const self = { id: -1, e: { type: 'HATCH' }, bbox: it.bbox, prims: L.map((lp) => ({ t: 'pl', pts: bulgePts(lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b })), true), closed: true })) };
  const mine = new Set(self.prims);
  // başka taramalar kesici değildir
  const ok = (id) => id !== it.id && (!ids || ids.has(id)) && doc.items.get(id)?.e?.type !== 'HATCH';
  const proxy = {
    items: { get: (id) => (id === -1 ? self : doc.items.get(id)) },
    query: (...a) => [-1, ...[...doc.query(...a)].filter(ok)],
    isVisible: (q) => q === self || doc.isVisible(q),
    primVisible: (p) => mine.has(p) || doc.primVisible(p),
    extents: () => it.bbox,
  };
  const b = it.bbox, m = 0.01 * Math.max(b[2] - b[0], b[3] - b[1]);
  const reg = pickRegion(proxy, x, y, [b[0] - m, b[1] - m, b[2] + m, b[3] + m], { islands: true });
  if (!reg || reg.tooMany) return { none: 'nocut' };
  const r = subtractRegion(e, reg);
  if (!r.paths) return { none: 'all' };
  if (!(r.removed > 0)) return { none: 'nocut' };
  const after = { ...dropAssoc(e), boundaryPaths: r.paths, numberOfBoundaryPaths: r.paths.length, hatchStyle: 0 };
  return { after, removed: r.removed };
}
