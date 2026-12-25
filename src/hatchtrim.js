// Tarama budama (TRIM) — DOM yok. Belge: docs/features/tarama-sinir.md
// Tıklanan noktayı saran, taramanın kendi sınırı ve kesici kenarların kurduğu bölge taramadan çıkarılır (yaylar tam).
import { bulgePts } from './geometry.js';
import { pickRegion } from './gaptol.js';
import { regionFromSegments, ringArea } from './boundtools.js';
import { collectBoundary, splitExact, exactVertices, vertsArea } from './exactbound.js';
import { hatchLoops, subtractRegion, loopsToPaths } from './hatchgeom.js';
import { regionWinding, loopArea } from './region.js';
import { dropAssoc } from './hatchassoc.js';

/**
 * Kırpma aynı düzlemsel grafta yapılır: taramanın yönlü sınır kenarlarından tıklanan yüzün kenarları düşülür, yüzün taramayı
 * bölen kenarları ters yönde eklenir. İki halkanın boolean farkı alınmaz: elips/spline sınırın yay parçalı kopyası kesici
 * eğriden ~10⁻⁶ ayrıdır ve bu iplik boşluklarda fark işlemi komşu parçaları da silebiliyordu.
 * @returns {{paths:object[]|null, removed:number}|null} null: çözülemedi
 */
function trimInGraph(L, segs, reg, eps0) {
  const { V, track } = reg.G, D = new Map(), key = (u, v) => u * V.length + v; // yönlü kenar → [u, v]
  const add = (u, v) => { if (!D.delete(key(v, u))) D.set(key(u, v), [u, v]); };
  for (const [u, v] of track) add(u, v);
  const vid = new Map(V.map((p, i) => [p[0] + ',' + p[1], i]));
  for (const r of reg.rawRings) for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length, u = vid.get(r[i] + ',' + r[i + 1]), v = vid.get(r[j] + ',' + r[j + 1]);
    if (u === undefined || v === undefined) return null;
    if (!D.delete(key(u, v))) add(v, u);
  }
  const from = new Map();
  for (const [u, v] of D.values()) { const l = from.get(u); if (l) l.push(v); else from.set(u, [v]); }
  const curves = segs.filter((s) => s.c), A0 = L.reduce((s, lp) => s + loopArea(lp), 0), loops = [];
  for (const [u0, l0] of from) while (l0.length) {
    const ring = [];
    let u = u0, v = l0.pop();
    for (;;) {
      ring.push(V[u][0], V[u][1]);
      if (v === u0) break;
      const l = from.get(v);
      if (!l?.length) return null; // zincir kapanmadı
      // bölge solda kalacak şekilde: gelinen yönün tersinden saat yönünde ilk çıkış
      const back = Math.atan2(V[u][1] - V[v][1], V[u][0] - V[v][0]);
      let bi = 0, bd = Infinity;
      for (let k = 0; k < l.length; k++) { let d = back - Math.atan2(V[l[k]][1] - V[v][1], V[l[k]][0] - V[v][0]); while (d <= 1e-12) d += 2 * Math.PI; if (d < bd) { bd = d; bi = k; } }
      const w = l.splice(bi, 1)[0];
      u = v; v = w;
    }
    if (ring.length < 6) continue;
    let P = 0;
    for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; P += Math.hypot(ring[j] - ring[i], ring[j + 1] - ring[i + 1]); }
    if (Math.abs(ringArea(ring)) <= Math.max(1e-9 * A0, 4e-6 * Math.sqrt(A0) * P)) continue; // iplik artığı
    loops.push(exactVertices(simplifyLine(ring), curves, eps0).map((p) => ({ x: p.x, y: p.y, b: p.bulge })));
  }
  const A1 = loops.reduce((s, lp) => s + loopArea(lp), 0);
  if (!(A1 >= -1e-9 * A0 && A1 <= A0 * (1 + 1e-6))) return null;
  return { paths: loops.length && A1 > 1e-9 * A0 ? loopsToPaths(loops) : null, removed: A0 - A1 };
}
/** Aynı doğru üstündeki ara köşeler atılır (eğri kirişleri korunur: dönüş açısı büyüktür) */
function simplifyLine(r) {
  const out = [], n = r.length;
  for (let i = 0; i < n; i += 2) {
    const a = (i - 2 + n) % n, b = (i + 2) % n, ux = r[i] - r[a], uy = r[i + 1] - r[a + 1], vx = r[b] - r[i], vy = r[b + 1] - r[i + 1];
    if (Math.abs(ux * vy - uy * vx) <= 1e-11 * Math.hypot(ux, uy) * Math.hypot(vx, vy) && ux * vx + uy * vy > 0) continue;
    out.push(r[i], r[i + 1]);
  }
  return out.length >= 6 ? out : r;
}

/**
 * @param {object} doc
 * @param {{id:number, e:object, bbox:number[]}} it tarama öğesi
 * @param {{ids?:Set<number>|null}} o ids: seçili kesici kenarlar (null: tüm görünür nesneler)
 * @returns {{after:object, removed:number}|{none:'outside'|'nocut'|'all'|'many'}} after: budanmış, ilişkisiz tarama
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
  const R = [b[0] - m, b[1] - m, b[2] + m, b[3] + m], eps = Math.hypot(R[2] - R[0], R[3] - R[1]) * 1e-9;
  const raw = collectBoundary(proxy, R, 40000), segs = raw && splitExact(raw, eps), g = segs && regionFromSegments(segs, x, y, { minEps: eps, trackId: -1 });
  let r = g && !g.tooMany ? trimInGraph(L, segs, g, g.G.eps) : null;
  if (!r) { // çok kalabalık: bölge yerel aranır, boolean fark
    const reg = pickRegion(proxy, x, y, R, { islands: true });
    if (reg?.tooMany) return { none: 'many' }; // çözülemedi: "kesici yok" denmez
    if (!reg) return { none: 'nocut' };
    r = subtractRegion(e, reg);
  }
  if (!r.paths) return { none: 'all' };
  if (!(r.removed > 0)) return { none: 'nocut' };
  const after = { ...dropAssoc(e), boundaryPaths: r.paths, numberOfBoundaryPaths: r.paths.length, hatchStyle: 0 };
  return { after, removed: r.removed };
}
