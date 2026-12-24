// Desen taramasının çıktı parçaları (PDF, SVG, R12 DXF, EXPLODE) — DOM yok. Belge: docs/features/tarama-sinir.md
// Kural: tarama çıktıda hiçbir zaman yarım kalmaz ya da kaybolmaz. Parça bütçesi aşılırsa önce kesikler düz çizgiye, sonra
// çizgiler seyreltilir (her 2., 4. … çizgi; açı ve evre korunur); kâğıtta minStep'ten sık aile thin aralığına seyreltilir.
import { familySegments } from './hatchpat.js';

/**
 * @param {{rings:number[][], lines:object[]}} p tarama ilkeli
 * @param {object} o
 * @param {number} o.k mm / birim (kâğıt) — aralık eşikleri k ile çarpılır
 * @param {number[]|null} o.clip [x0,y0,x1,y1] görünür pencere (birim): yalnız içindeki parçalar
 * @param {number} o.minStep bundan sık aile (k·adım) seyreltilir; 0: hiç
 * @param {number} o.minPeriod kesik periyodu bundan kısaysa düz çizgi; 0: hiç
 * @param {number} o.maxSegs aile başına parça bütçesi
 * @returns {{segs:number[][], thinned:boolean}} thinned: desenin bir bölümü bütçe ya da aralık yüzünden sadeleştirildi
 */
export function plotHatchSegments(p, { k = 1, clip = null, minStep = 0.05, thin = 0.2, minPeriod = 0.1, maxLines = 50000, maxSegs = 300000 } = {}) {
  const out = [];
  let thinned = false;
  for (const L of p?.lines || []) {
    const ox = L.offset?.x || 0, oy = L.offset?.y || 0, a = L.angle || 0, step = Math.abs(-Math.sin(a) * ox + Math.cos(a) * oy) * k;
    if (!(step > 0) || !Number.isFinite(step)) { thinned = true; continue; }
    let m = step < minStep ? Math.ceil(thin / step) : 1;
    const period = (L.dashes || L.dashLengths || []).reduce((s, v) => s + Math.abs(v), 0) * k;
    let dashed = period >= minPeriod;
    for (let n = 0; n < 40; n++) {
      const segs = [], r = familySegments(p.rings, m > 1 ? { ...L, offset: { x: ox * m, y: oy * m } } : L, { dashed, maxLines, maxSegs, out: segs, clip });
      if (r.skipped === 'dense' || r.skipped === 'precision') { m *= Math.max(2, Math.ceil(r.lines / maxLines)); continue; }
      if (r.skipped) { thinned = true; break; }
      if (r.truncated) { if (dashed) { dashed = false; thinned = true; } else m *= 2; continue; }
      if (r.simplified) thinned = true;
      for (const s of segs) out.push(s);
      break;
    }
    if (m > 1) thinned = true;
  }
  return { segs: out, thinned };
}
