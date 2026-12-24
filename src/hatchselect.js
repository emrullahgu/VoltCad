// HATCH "Nesne seç" (AutoCAD Select objects): seçili çizgi, yay, bölge, blok … nesnelerinin kapattığı alanlar — DOM yok.
// Belge: docs/features/tarama-sinir.md · çağıran: src/ext/hatch3.js
// Kapalı polyline/daire gibi nesneler ayrı yoldan (nesne sınırı) gelir; burada yalnız seçilenler sınır sayılır.
import { collectBoundary, splitExact } from './exactbound.js';
import { planarGraph, faceCycles } from './boundtools.js';
import { bridgeSegments } from './gaptol.js';
import { interiorPoint, pointInRing } from './hatchpat.js';
import { sourceView } from './hatchregen.js';
import { findRegionAt } from './hatchassoc.js';

export const MAX_FACES = 2000;

/**
 * Seçili nesnelerin en dıştaki yüzleri (adalarıyla, ada derinliği işaretli).
 * @param {object[]} items belge öğeleri ({id, e, prims, bbox})
 * @returns {{regions:{outer, islands, texts, seed}[], tooMany?:boolean}}
 */
export function regionsOfObjects(items, { gapTol = 0 } = {}) {
  const view = sourceView(items.filter((it) => it?.prims && (it.bbox || it.inf))), ext = view.extents();
  if (!ext) return { regions: [] };
  const m = 0.01 * Math.max(ext[2] - ext[0], ext[3] - ext[1]) + gapTol, R = [ext[0] - m, ext[1] - m, ext[2] + m, ext[3] + m];
  const raw = collectBoundary(view, R, 120000);
  if (!raw) return { regions: [], tooMany: true };
  if (raw.length < 2) return { regions: [] };
  const eps = Math.hypot(R[2] - R[0], R[3] - R[1]) * 1e-9, segs = splitExact(raw, eps);
  const G = planarGraph(gapTol > 0 ? segs.concat(bridgeSegments(segs, gapTol, eps)) : segs, eps), cycles = faceCycles(G), tiny = (G.eps * 1e3) ** 2;
  const out = cycles.filter((c) => c.area < -tiny); // bileşenlerin dış çevresi
  const top = (c) => !out.some((o) => o.comp !== c.comp && -o.area > Math.abs(c.area) && pointInRing(c.ring[0], c.ring[1], o.ring));
  const topComps = new Set(out.filter(top).map((c) => c.comp));
  const faces = cycles.filter((c) => c.area > tiny && topComps.has(c.comp));
  if (faces.length > MAX_FACES) return { regions: [], tooMany: true };
  const regions = [];
  for (const f of faces) {
    const isl = out.filter((c) => c.comp !== f.comp && pointInRing(c.ring[0], c.ring[1], f.ring)).map((c) => c.ring);
    const seed = interiorPoint([f.ring, ...isl]);
    const reg = seed && findRegionAt(view, seed[0], seed[1], { gapTol, nested: true, view: R });
    if (reg?.outer) { reg.seed = seed; regions.push(reg); }
  }
  return { regions };
}
