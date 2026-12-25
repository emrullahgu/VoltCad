// Dosyadan gelen (blok grafikli) ölçünün ölçtüğü değer: ham kaydın noktalarından; bekleyen dönüşümün (_xf) ölçeği dahil.
// Ekran yazısı (dimblock.js), dimValue, LISP / vla ölçümü, özellikler ve DXF yazımı aynı hesabı kullanır. Saf mantık.

export const planePoint = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y, z: 0 } : null);
const P = planePoint;
const near = (p, q) => p && q && Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6 * Math.max(1, Math.abs(p.x), Math.abs(p.y));

/** Ham kayıttan ölçü alanları (alt sınıf başına ilk değer) — nokta uyuşmuyorsa (nesne düzenlendi) null */
export function rawOf(e) {
  const rec = e._pass?.rec;
  if (!Array.isArray(rec)) return null;
  const v = {};
  let sub = '';
  for (const [c, x] of rec) {
    if (c === 100) { sub = String(x).trim(); continue; }
    if (c >= 1000) break;
    if (!/^AcDb.*Dimension/.test(sub)) continue;
    if (v[c] === undefined) v[c] = x;
  }
  const pt = (c) => (v[c] !== undefined && v[c + 10] !== undefined ? { x: +v[c], y: +v[c + 10], z: 0 } : null);
  if (e.definitionPoint && !near(pt(10), e.definitionPoint)) return null;
  return { v, pt, sub };
}
const cross = (a, b, c, d) => {
  const ux = b.x - a.x, uy = b.y - a.y, wx = d.x - c.x, wy = d.y - c.y, den = ux * wy - uy * wx;
  if (Math.abs(den) < 1e-12 * (Math.hypot(ux, uy) * Math.hypot(wx, wy) || 1)) return null;
  const t = ((c.x - a.x) * wy - (c.y - a.y) * wx) / den;
  return { x: a.x + ux * t, y: a.y + uy * t, z: 0 };
};
/** İki doğrulu açı: X merkezden, konumun bulunduğu bölgeyi sınırlayan uçlar */
export function twoLine(a, b, c, d, loc) {
  const X = cross(a, b, c, d);
  if (!X) return null;
  const dir = (p, q) => { const f = Math.hypot(p.x - X.x, p.y - X.y) >= Math.hypot(q.x - X.x, q.y - X.y) ? p : q; return { x: f.x - X.x, y: f.y - X.y }; };
  const u = dir(a, b), w = dir(c, d), l = { x: loc.x - X.x, y: loc.y - X.y }, den = u.x * w.y - u.y * w.x;
  const s = Math.sign((l.x * w.y - l.y * w.x) / den) || 1, t = Math.sign((u.x * l.y - u.y * l.x) / den) || 1; // konum = s·u + t·w bölgesi
  const p = { x: X.x + u.x * s, y: X.y + u.y * s, z: 0 }, q = { x: X.x + w.x * t, y: X.y + w.y * t, z: 0 };
  return { centerPoint: X, firstPoint: p, arcPoint: q };
}

const TAU = 2 * Math.PI, turn = (a) => ((a % TAU) + TAU) % TAU;
/** Bekleyen dönüşümün (_xf) ölçeği; dönüşüm yoksa 1 */
export const xfScale = (e) => { const m = e?._xf; return m ? Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1 : 1; };
/** Açısal ölçü mü (ölçekle değeri değişmez) */
export const isAngularDim = (e) => e?.type === 'DIMENSION' && [2, 5].includes((e.dimensionType ?? 0) & 15);

/** Ham ölçünün noktalarından değeri (dosyadaki haliyle, _xf'siz; açı radyan, koordinat işaretli); hesaplanamıyorsa null */
function geomOf(e) {
  const nz = e.extrusionDirection?.z ?? 1;
  if (e.type !== 'DIMENSION' || Math.abs(nz) < 0.999) return null; // eğik düzlem: DXF 42 kullanılır
  const raw = rawOf(e), fl = nz < 0 ? -1 : 1, type = e.dimensionType ?? 0, kind = type & 15;
  const def = P(e.definitionPoint), a = P(e.subDefinitionPoint1) || raw?.pt(13), b = P(e.subDefinitionPoint2) || raw?.pt(14), c = raw?.pt(15) || P(e.centerPoint);
  if (kind <= 1) {
    if (!a || !b) return null;
    if (kind === 1) return Math.hypot(b.x - a.x, b.y - a.y);
    const r = raw ? ((+raw.v[50] || 0) * Math.PI) / 180 : e.rotationAngle || e.obliqueAngle || 0; // libredwg-web DXF 50'yi eğikliğe yazar
    return Math.abs((b.x - a.x) * Math.cos(r) * fl + (b.y - a.y) * Math.sin(r));
  }
  if (kind === 3 || kind === 4) return def && c ? Math.hypot(c.x - def.x, c.y - def.y) : null; // 4: merkez – çember, 3: çapın iki ucu
  if (kind === 6) {
    if (!a) return null;
    const o = def || { x: 0, y: 0 }, r = raw ? (-(+raw.v[51] || 0) * Math.PI) / 180 : 0, x = (a.x - o.x) * fl, y = a.y - o.y;
    return type & 64 ? x * Math.cos(r) + y * Math.sin(r) : y * Math.cos(r) - x * Math.sin(r);
  }
  const loc = raw?.pt(16) || P(e.arcPoint), at = (p, o) => Math.atan2(p.y - o.y, p.x - o.x);
  if (kind === 2) {
    const g = a && b && c && def && loc ? twoLine(a, b, c, def, { x: loc.x * fl, y: loc.y }) : null;
    if (!g) return null;
    const d = turn(at(g.arcPoint, g.centerPoint) - at(g.firstPoint, g.centerPoint));
    return Math.min(d, TAU - d);
  }
  if (kind !== 5 || !a || !b || !c) return null;
  const sw = turn(at(b, c) - at(a, c));
  return turn(at(def || b, c) - at(a, c)) > sw ? TAU - sw : sw; // konumun bulunduğu taraf
}

/**
 * Ham ölçünün dosyadaki değeri (_xf'siz, DIMLFAC'sız). DXF 42 geçerlidir; yazılmamışsa (0) ya da DIMLFAC ile çarpılmış
 * yazılmışsa (VoltCAD) noktalardan hesaplanır.
 */
export function fileMeasure(e) {
  const m = Number(e._pass?.snap?.measurement ?? e.measurement) || 0, g = geomOf(e), k = isAngularDim(e) ? 1 : e._pass?.dd?.lfac || 1;
  if (g == null) return m;
  return !m || Math.abs(Math.abs(m) - Math.abs(g) * k) <= 1e-6 * Math.abs(m) ? g : m;
}
/** Ham ölçünün şimdiki değeri: ölçeklenmişse çarpanıyla (açı değişmez) */
export const rawMeasure = (e) => fileMeasure(e) * (isAngularDim(e) ? 1 : xfScale(e));
/** Ölçü yazısında gösterilen değer çifti (DIMLFAC dahil): blok yazısının değeri ve şimdiki değer */
export function shownMeasures(e) {
  const m0 = fileMeasure(e) * (isAngularDim(e) ? 1 : e._pass?.dd?.lfac || 1);
  return { m0, m: isAngularDim(e) ? m0 : m0 * xfScale(e) };
}
