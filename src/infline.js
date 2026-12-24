// r6 — Sonsuz ilkeller (XLINE, RAY; geometry.js p.infinite): çizimin sınırlarına katılmazlar (it.bbox null), ama çizilir,
// seçilir ve yakalanırlar (AutoCAD). Saf geometri, DOM yok.
const ALL = Object.freeze([-Infinity, -Infinity, Infinity, Infinity]);

/** Öğenin sınır kutusu olmasa da sonsuz bir çizgisi var mı */
export const isInfinite = (it) => !!it && !it.bbox && !!it.prims?.some((p) => p.infinite);
/** Seçim ve yakalama kutusu: sonsuz çizgide sınırsız (soldan sağa pencere onu hiç kapsamaz), görünmeyen öğede null */
export const pickBox = (it) => it?.bbox || (isInfinite(it) ? ALL : null);

/**
 * Sonsuz ilkelin dikdörtgenden görünen parçası ({...p, pts}) ya da null. Tuval ve PDF çok büyük koordinatta duyarlığını
 * yitirdiği için uçlar kırpılır. period: çizgi tipi deseninin boyu (dünya) — başlangıç desenin katına çekilir ki kaydırırken
 * desen kaymasın.
 */
export function clipInfinite(p, [x0, y0, x1, y1], period = 0) {
  const [ax, ay, bx, by] = p.pts, dx = bx - ax, dy = by - ay, m = Math.max(x1 - x0, y1 - y0) * 0.01;
  let t0 = 0, t1 = 1;
  for (const [d, lo, hi] of [[dx, x0 - m - ax, x1 + m - ax], [dy, y0 - m - ay, y1 + m - ay]]) {
    if (d === 0) { if (lo > 0 || hi < 0) return null; continue; }
    const a = lo / d, b = hi / d;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  if (!(t0 < t1)) return null;
  const u = period / Math.hypot(dx, dy);
  if (u > 0) t0 = Math.floor(t0 / u) * u;
  return { ...p, pts: [ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1] };
}
