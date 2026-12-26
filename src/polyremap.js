// Polyline'ın köşe / parça sırası değişince (YUVARLA, PAH, köşe ekle / sil, ters çevir, KIRP) sıra numarasıyla tutulan başvurular — saf mantık.
// Başvuru tutanlar: ilişkisel ölçü (src/dimassoc.js, src/layout/transdim.js) ve kısıtlar (src/document.js).
// Köşe sayısı aynı ve sıra bozulmamışsa sıra numarası geçerlidir (ESNET, TAŞI, tutamaç); yoksa köşe ve parça yerinden bulunur.
// SPDX-License-Identifier: GPL-3.0-or-later

export const isPoly = (e) => /^(LWPOLYLINE|POLYLINE[23]D)$/.test(e?.type || '');
const vert = (v) => v.vertex || v;
const verts = (e) => (e?.vertices || []).map((v) => ({ x: vert(v).x, y: vert(v).y, b: +v.bulge || 0, f: v.flag & 16 }));
const eps = (p) => 1e-9 + 64 * Number.EPSILON * Math.max(Math.abs(p.x), Math.abs(p.y)) + 1e-7;
const same = (p, q) => Math.abs(p.x - q.x) <= eps(p) && Math.abs(p.y - q.y) <= eps(p);

/** before → after değişince sıra numaraları geçersiz mi (köşe sayısı değişti ya da aynı köşeler başka sırada; çizgide uçlar yer değiştirdi) */
export function polyReindexed(before, after) {
  if (before?.type === 'LINE' && after?.type === 'LINE') {
    const { startPoint: a, endPoint: b } = before, { startPoint: c, endPoint: d } = after;
    return !!(a && b && c && d) && same(a, d) && same(b, c) && !same(a, c);
  }
  if (!isPoly(before) || !isPoly(after)) return false;
  const a = verts(before), b = verts(after);
  if (a.length !== b.length) return true;
  if (a.every((p, i) => same(p, b[i]))) return false;
  const left = b.slice();
  return a.every((p) => { const i = left.findIndex((q) => same(p, q)); if (i < 0) return false; left.splice(i, 1); return true; });
}

/**
 * Sırası değişen polyline'da eski köşe ve parçaların yeni yeri. seg: {i, exact}; exact değilse parça kısalmış ya da uzamıştır.
 * Karşılığı olmayan (yuvarlanan köşe, silinen parça) → null
 */
export function polyMap(before, after) {
  const a = verts(before), b = verts(after), n = b.length, last = (after.flag & 1) === 1 ? n : n - 1;
  const v = (i) => { const p = a[i], j = p ? b.findIndex((q) => same(p, q)) : -1; return j < 0 ? null : j; };
  const seg = (i) => {
    const p = a[i], q = a[(i + 1) % a.length];
    if (!p || !q) return null;
    const L = Math.hypot(q.x - p.x, q.y - p.y);
    let part = null, len = 0;
    for (let j = 0; j < last; j++) {
      const r = b[j], s = b[(j + 1) % n];
      if ((same(p, r) && same(q, s) && Math.abs(p.b - r.b) < 1e-9) || (same(p, s) && same(q, r) && Math.abs(p.b + r.b) < 1e-9)) return { i: j, exact: true };
      if (Math.abs(p.b) > 1e-9 || Math.abs(r.b) > 1e-9 || !(L > 0)) continue;
      const ux = (q.x - p.x) / L, uy = (q.y - p.y) / L, off = (w) => Math.abs((w.x - p.x) * uy - (w.y - p.y) * ux), at = (w) => (w.x - p.x) * ux + (w.y - p.y) * uy;
      if (off(r) > 10 * eps(p) || off(s) > 10 * eps(p)) continue;
      const lap = Math.min(L, Math.max(at(r), at(s))) - Math.max(0, Math.min(at(r), at(s)));
      if (lap > len + eps(p)) { len = lap; part = { i: j, exact: false }; } // aynı doğru üzerinde en uzun ortak parça
    }
    return part;
  };
  return { v, seg };
}
