// R5 — Sonsuz doğrular: XLINE (iki yöne) ve RAY (tek yöne). Saf geometri (DOM yok). Ayrıntı: docs/features/xline-ray.md
//
// Sınır kutusu YOKTUR (bbox null; Yakınlaştır–Kapsam bunları yok sayar). Belge öğesi `inf` ile işaretlenir ve uzamsal
// ızgarada her sorguya giren "büyük" kümede durur; kutusuna bakan yerler itemMiss() kullanır.
// İlkel: {t:'pl', pts:[ax,ay,bx,by], infinite:true, ray?:true} — pts yalnız doğruyu tanımlar (uçları çizime ait değildir):
// RAY'de başlangıç pts'nin ilk noktası, XLINE'da baz nokta iki noktanın ortası.

export const isInf = (e) => e?.type === 'XLINE' || e?.type === 'RAY';
export const infBase = (e) => e.firstPoint || e.basePoint || e.position;
export const infDir = (e) => e.unitDirection || e.direction;

/** XLINE / RAY varlığı → {x, y, dx, dy, ray} (dx, dy birim) | null */
export function infEntity(e) {
  const p = infBase(e), d = infDir(e), L = p && d ? Math.hypot(d.x, d.y) : 0;
  return L > 0 && Number.isFinite(L + p.x + p.y) ? { x: p.x, y: p.y, dx: d.x / L, dy: d.y / L, ray: e.type === 'RAY' } : null;
}
/** Sonsuz ilkel → {x, y, dx, dy, ray} | null */
export function infPrim(p) {
  const [ax, ay, bx, by] = p.pts, L = Math.hypot(bx - ax, by - ay);
  if (!(L > 0) || !Number.isFinite(L)) return null;
  const g = { x: ax, y: ay, dx: (bx - ax) / L, dy: (by - ay) / L, ray: !!p.ray };
  if (!p.ray) { g.x = (ax + bx) / 2; g.y = (ay + by) / 2; }
  return g;
}
/** Dikdörtgen içindeki parametre aralığı [t0, t1] (t: bazdan uzaklık) | null */
export function infSpan(g, x0, y0, x1, y1) {
  let t0 = g.ray ? 0 : -Infinity, t1 = Infinity;
  for (const [o, d, lo, hi] of [[g.x, g.dx, x0, x1], [g.y, g.dy, y0, y1]]) {
    if (Math.abs(d) < 1e-15) { if (o < lo || o > hi) return null; continue; }
    const a = (lo - o) / d, b = (hi - o) / d;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1 && Number.isFinite(t0) && Number.isFinite(t1) ? [t0, t1] : null;
}
/**
 * Sonsuz ilkelin dikdörtgene kırpılmışı (sıradan sonlu ilkel) | null. period > 0: başlangıç, bazdan desenin tam katı
 * uzaklığına geri alınır; böylece kesikli çizgi kaydırmada yerinde durur.
 */
export function clipInf(p, rect, period = 0) {
  const g = infPrim(p), s = g && infSpan(g, ...rect);
  if (!s) return null;
  if (period > 0) s[0] = Math.floor(s[0] / period) * period;
  // art: yapay uçlar (1 ilk, 2 son) — ışının kendi başlangıcı gerçektir; boşluk köprüleri yapay uçları birleştirmez
  return { ...p, infinite: undefined, art: (g.ray && s[0] === 0 ? 0 : 1) | 2, pts: [g.x + g.dx * s[0], g.y + g.dy * s[0], g.x + g.dx * s[1], g.y + g.dy * s[1]] };
}
/** İlkel listesi: sonsuz olanlar dikdörtgene kırpılır (görünmeyen düşer), kalanlar aynen (sonsuz yoksa aynı dizi) */
export function clipInfs(prims, rect) {
  if (!prims?.some((p) => p.infinite)) return prims;
  return prims.map((p) => (p.infinite ? clipInf(p, rect) : p)).filter(Boolean);
}
/** Noktanın sonsuz ilkele uzaklığı */
export function infDist(p, x, y) {
  const g = infPrim(p);
  if (!g) return Infinity;
  const t = (x - g.x) * g.dx + (y - g.y) * g.dy;
  return g.ray && t < 0 ? Math.hypot(x - g.x, y - g.y) : Math.abs((x - g.x) * g.dy - (y - g.y) * g.dx);
}
const boxOut = (b, x0, y0, x1, y1) => b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1;
/** Belge öğesi dikdörtgenin tümüyle dışında mı (kutusuz ve sonsuz olmayan öğe: evet) */
export function itemMiss(it, x0, y0, x1, y1) {
  if (it?.bbox && !boxOut(it.bbox, x0, y0, x1, y1)) return false;
  if (!it?.inf) return true;
  return !it.prims.some((p) => { const g = p.infinite && infPrim(p); return g && infSpan(g, x0, y0, x1, y1); });
}

/**
 * Doğrunun [t0, t1] parçası (t: bazdan uzaklık, ±Infinity olabilir) → XLINE / RAY / LINE varlığı; boşsa null.
 * Kırpma, kopma ve yuvarlatmanın ortak dönüşümü: XLINE'ın yarısı RAY, RAY'in kesileni LINE olur (AutoCAD).
 */
export function infPiece(e, t0, t1) {
  const g = infEntity(e);
  if (!g || !(t1 - t0 > 1e-9)) return null;
  const D = infDir(e), kz = (D.z || 0) / Math.hypot(D.x, D.y), L3 = Math.hypot(1, kz); // eğik (3B) doğruda Z de parçaya taşınır
  const z = infBase(e).z || 0, at = (t) => ({ x: g.x + g.dx * t, y: g.y + g.dy * t, z: z + kz * t });
  const { firstPoint, basePoint, position, unitDirection, direction, handle, ...rest } = structuredClone(e);
  const lo = Number.isFinite(t0), hi = Number.isFinite(t1);
  if (lo && hi) return { ...rest, type: 'LINE', startPoint: at(t0), endPoint: at(t1) };
  if (!lo && !hi) return structuredClone(e);
  const k = lo ? 1 : -1;
  return { ...rest, type: 'RAY', firstPoint: at(lo ? t0 : t1), unitDirection: { x: (g.dx * k) / L3, y: (g.dy * k) / L3, z: (kz * k) / L3 } };
}
/** Noktanın doğru üzerindeki parametresi (RAY'de başlangıçtan geriye gitmez) */
export function infParam(e, x, y) {
  const g = infEntity(e);
  if (!g) return NaN;
  const t = (x - g.x) * g.dx + (y - g.y) * g.dy;
  return g.ray ? Math.max(0, t) : t;
}

/** Önizleme çizicileri: sonsuz ilkeller görünüme kırpılır. m: çağıranın ilkellere uygulayacağı dönüşüm (yoksa birim) */
export function forView(prims, r, m = null) {
  if (!prims?.some?.((p) => p.infinite) || !r.viewRect) return prims || [];
  const [x0, y0, x1, y1] = r.viewRect(), px = (x1 - x0) * 0.05, py = (y1 - y0) * 0.05, rect = [x0 - px, y0 - py, x1 + px, y1 + py];
  if (!m) return clipInfs(prims, rect);
  const [a, b, c, d, e, f] = m, det = a * d - b * c, map = (q, fn) => q && { ...q, pts: [...fn(q.pts[0], q.pts[1]), ...fn(q.pts[2], q.pts[3])] };
  if (!det) return prims.filter((p) => !p.infinite);
  return prims.map((p) => (p.infinite ? map(clipInf(map(p, (x, y) => [a * x + c * y + e, b * x + d * y + f]), rect), (x, y) => [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det]) : p)).filter(Boolean);
}
/** Sınır arama bölgesinin genişletilmişi: kırpılan doğrunun yapay uçları bölgenin dışında kalsın */
export function infRegion([x0, y0, x1, y1]) { const w = (x1 - x0) * 2 || 1, h = (y1 - y0) * 2 || 1; return [x0 - w, y0 - h, x1 + w, y1 + h]; }
/** Kutusu olmayan seçimin tutunma noktası: ilk XLINE / RAY'in baz noktası [x, y] | null (pano ve blok baz noktası önerisi) */
export function infAnchor(items) {
  for (const it of items) { const b = isInf(it?.e) && infBase(it.e); if (b && Number.isFinite(b.x + b.y)) return [b.x, b.y]; }
  return null;
}
