// Varlık geometrisi eksik mi (saf modül, işçide de çalışır). NaN koordinat .vcad'e null yazılır ve çizerken 0 sayılır: nesne yanlış yerde,
// uyarısız görünürdü. DENETLE / KURTAR (src/hygiene.js) ve .vcad okuyucusu (src/vcadrecover.js) aynı kuralı kullanır.

const NEED = { LINE: ['startPoint', 'endPoint'], CIRCLE: ['center'], ARC: ['center'], ELLIPSE: ['center', 'majorAxisEndPoint'], INSERT: ['insertionPoint'], TEXT: ['startPoint'], MTEXT: ['insertionPoint'],
  POINT: ['position'], SOLID: ['corner1', 'corner2', 'corner3'], TRACE: ['corner1', 'corner2', 'corner3'], '3DFACE': ['corner1', 'corner2', 'corner3'] };
const LISTS = ['vertices', 'controlPoints', 'fitPoints', 'boundaryPaths', 'attribs'];
const okPoint = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Türün zorunlu noktası yok ya da sayı değil → alan adı, değilse '' */
export function missingPoint(e) {
  if (e.type === 'ATTDEF') return okPoint((e.text && typeof e.text === 'object' ? e.text : e).startPoint) ? '' : 'startPoint';
  if (Object.hasOwn(NEED, e.type)) return NEED[e.type].find((k) => !okPoint(e[k])) || '';
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D' || e.type === 'POLYLINE3D') return Array.isArray(e.vertices) ? '' : 'vertices';
  return e.type === 'SPLINE' && !e.controlPoints?.length && !e.fitPoints?.length ? 'controlPoints' : '';
}

const PT_SKIP = new Set(['vertices', 'attribs', 'xdata']);
/** Nesnede sonlu olmayan nokta koordinatı var mı (köşeler ayrı denetlenir). nul: null da geçersizdir (.vcad'e yazılan NaN null olur); uygulama verisinde (_…) null "bilinmiyor" demektir */
export function hasBadPoint(o, depth = 0, nul = true) {
  if (!o || typeof o !== 'object' || depth > 8 || ArrayBuffer.isView(o)) return false;
  if (nul && 'x' in o && 'y' in o && (o.x === null || o.y === null || o.z === null)) return true;
  if (('x' in o || 'y' in o) && typeof (o.x ?? o.y) === 'number') {
    for (const k of ['x', 'y', 'z']) if (o[k] !== undefined && typeof o[k] === 'number' && !Number.isFinite(o[k])) return true;
  }
  for (const k of Object.keys(o)) { if (depth === 0 && PT_SKIP.has(k)) continue; const v = o[k]; if (v && typeof v === 'object' && hasBadPoint(v, depth + 1, nul && k[0] !== '_')) return true; }
  return false;
}
/** Bu sayılar olmadan nesne çizilemez: DENETLE siler */
export const SCALAR_DELETE = { CIRCLE: ['radius'], ARC: ['radius', 'startAngle', 'endAngle'], ELLIPSE: ['axisRatio', 'startAngle', 'endAngle'] };
const SCALAR_FIX = { INSERT: ['xScale', 'yScale', 'zScale', 'rotation'], TEXT: ['textHeight', 'rotation'], MTEXT: ['textHeight', 'rotation'] };
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : []);
/** MLINE köşesi {vertex, …} */
export const badVertex = (q) => { const v = q?.vertex || q; return !v || !Number.isFinite(v.x) || !Number.isFinite(v.y) || (v.z !== undefined && !Number.isFinite(v.z)); };
/** Koordinatı, köşesi ya da ölçüsü eksik / geçersiz: açılışta (src/vcadrecover.js) ve DXF kaydında (src/dxf2004.js, src/savefmt.js) bildirilir */
export const brokenGeometry = (e) => !!missingPoint(e) || hasBadPoint(e) || own(SCALAR_DELETE, e.type).some((k) => !Number.isFinite(e[k])) || own(SCALAR_FIX, e.type).some((k) => e[k] !== undefined && !Number.isFinite(e[k]))
  || (Array.isArray(e.vertices) && e.vertices.some((v) => badVertex(v) || (v.bulge !== undefined && !Number.isFinite(v.bulge)))) || (Array.isArray(e.attribs) && e.attribs.some((a) => hasBadPoint(a)));

/** Dosyadan gelen varlık: liste olmayan / içinde boş öğe bulunan listeler onarılır (denetim ve DXF kaydı bunlarda duruyordu). @returns {boolean} geometri eksik */
export function repairLists(e) {
  let bad = brokenGeometry(e);
  for (const k of LISTS) {
    const a = e[k]; if (a == null) continue;
    if (!Array.isArray(a)) { delete e[k]; bad = true; } else if (!a.every((x) => x && typeof x === 'object')) { e[k] = a.filter((x) => x && typeof x === 'object'); bad = true; }
  }
  if (e.layer != null && typeof e.layer !== 'string') e.layer = String(e.layer);
  if (e.lineType != null && typeof e.lineType !== 'string') { delete e.lineType; bad = true; }
  return bad;
}
