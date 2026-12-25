// Varlık geometrisi eksik mi (saf modül, işçide de çalışır). NaN koordinat .vcad'e null yazılır ve çizerken 0 sayılır: nesne yanlış yerde,
// uyarısız görünürdü. DENETLE / KURTAR (src/hygiene.js) ve .vcad okuyucusu (src/vcadrecover.js) aynı kuralı kullanır.

const NEED = { LINE: ['startPoint', 'endPoint'], CIRCLE: ['center'], ARC: ['center'], ELLIPSE: ['center', 'majorAxisEndPoint'], INSERT: ['insertionPoint'], TEXT: ['startPoint'], MTEXT: ['insertionPoint'],
  POINT: ['position'], SOLID: ['corner1', 'corner2', 'corner3'], TRACE: ['corner1', 'corner2', 'corner3'], '3DFACE': ['corner1', 'corner2', 'corner3'] };
const LISTS = ['vertices', 'controlPoints', 'fitPoints', 'boundaryPaths', 'attribs'];
const okPoint = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Türün zorunlu noktası yok ya da sayı değil → alan adı, değilse '' */
export function missingPoint(e) {
  if (Object.hasOwn(NEED, e.type)) return NEED[e.type].find((k) => !okPoint(e[k])) || '';
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D' || e.type === 'POLYLINE3D') return Array.isArray(e.vertices) ? '' : 'vertices';
  return e.type === 'SPLINE' && !e.controlPoints?.length && !e.fitPoints?.length ? 'controlPoints' : '';
}

/** Dosyadan gelen varlık: liste olmayan / içinde boş öğe bulunan listeler onarılır (denetim ve DXF kaydı bunlarda duruyordu). @returns {boolean} geometri eksik */
export function repairLists(e) {
  let bad = !!missingPoint(e);
  for (const k of LISTS) {
    const a = e[k]; if (a == null) continue;
    if (!Array.isArray(a)) { delete e[k]; bad = true; } else if (!a.every((x) => x && typeof x === 'object')) { e[k] = a.filter((x) => x && typeof x === 'object'); bad = true; }
  }
  if (e.layer != null && typeof e.layer !== 'string') e.layer = String(e.layer);
  return bad;
}
