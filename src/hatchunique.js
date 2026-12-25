// Aynı sınırın iki kez seçilmesi (nesne + iç nokta, üst üste çizilmiş iki eş nesne, aynı alana iki tıklama) — DOM yok.
// Çift-tek dolguda eş iki yol birbirini götürür: tarama sıfır alanla "eklendi" görünürdü. Belge: docs/features/tarama-sinir.md
import { pathVertices } from './hatchgeom.js';
import { massProps } from './region.js';
import { boundaryPathOf, ringPath } from './hatchassoc.js';

/** Yolun kimliği: alan, ağırlık merkezi ve merkezî atalet momentleri (yaylar tam; köşe bölünmesinden ve yönden bağımsız) */
function shapeOf(path) {
  const m = path && massProps([pathVertices(path).map((p) => ({ x: p.x, y: p.y, b: p.bulge || 0 }))]);
  if (!m?.centroid) return null;
  const A = Math.abs(m.area), s = Math.sign(m.area), D = Math.hypot(m.bbox[2] - m.bbox[0], m.bbox[3] - m.bbox[1]);
  return { A, D, c: m.centroid, I: [m.Ixc * s, m.Iyc * s, m.Ixyc * s] };
}
const same = (p, q) => {
  if (Math.abs(p.A - q.A) > 1e-5 * p.A) return false;
  const tol = Math.min(1e-5 * p.D, 1e-3 * p.A / p.D);
  return Math.hypot(p.c[0] - q.c[0], p.c[1] - q.c[1]) <= tol && p.I.every((v, k) => Math.abs(v - q.I[k]) <= 1e-5 * p.A * p.D * p.D);
};
/** Şekil listesi: ağırlık merkezinin x'ine göre sıralı, eşi bulan arama (binlerce eş daire de hızlı) */
function index(list) {
  const L = list.filter((x) => x.s).sort((a, b) => a.s.c[0] - b.s.c[0]);
  return (s) => {
    if (!s) return [];
    const x = s.c[0], tol = 1e-5 * s.D;
    let lo = 0, hi = L.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (L[m].s.c[0] < x - tol) lo = m + 1; else hi = m; }
    const out = [];
    for (let i = lo; i < L.length && L[i].s.c[0] <= x + tol; i++) if (same(s, L[i].s)) out.push(L[i].k);
    return out;
  };
}

/**
 * Yinelenen sınırları ayıklar. Aynı dış halkalı bölgelerden ve eş nesnelerden ilki kalır; iç noktadan bulunan bölge, dış halkası
 * olan nesnenin (ve o zaman ada olan nesnelerin) yerine geçer.
 * @param {number[]} ids seçilen nesneler
 * @param {object[]} rings {outer, islands} ya da kurucu halkası (dizi + islands)
 * @returns {{ids:number[], rings:object[]}}
 */
export function uniqueBounds(doc, ids, rings) {
  if (ids.length + rings.length < 2) return { ids: [...ids], rings: [...rings] };
  const O = [...new Set(ids)].map((id, k) => { const e = doc.items.get(id)?.e; return { id, k, s: e ? shapeOf(boundaryPathOf(e)) : null }; });
  const R = rings.map((r, k) => ({ r, k, s: shapeOf(ringPath(r.outer || r)) }));
  const objs = index(O), regs = index(R), drop = new Set();
  const keepR = R.filter((x) => !regs(x.s).some((k) => k < x.k));
  for (const x of O) if (objs(x.s).some((k) => k < x.k)) drop.add(x.k);
  for (const x of keepR) {
    const hit = objs(x.s);
    if (!hit.length) continue;
    for (const k of hit) drop.add(k);
    for (const isl of x.r.islands || []) for (const k of objs(shapeOf(ringPath(isl)))) drop.add(k);
  }
  return { ids: O.filter((x) => !drop.has(x.k)).map((x) => x.id), rings: keepR.map((x) => x.r) };
}
