// Ölçünün ölçtüğü değer (DXF 42, vla-get-Measurement): dosyadan gelen değer ya da VoltCAD ölçüsünün geometrisinden hesap.
// Uzunluk çizim biriminde, açı radyandır; DIMLFAC uygulanmaz (AutoCAD'deki gibi ham değer).
import { dimGeometry } from './geometry.js';
import { ordLocal } from './dim/draw.js';
import { dimInfo, dimValue } from './smartdim.js';

const TAU = 2 * Math.PI, turn = (a) => ((a % TAU) + TAU) % TAU;

export function dimMeasure(e) {
  if (!e._native) return Number(e.measurement) || (dimInfo(e)?.kind === 'ord' ? dimValue(e) : 0); // koordinat ölçüsünde DXF 42 yazılmayabilir
  const c = e.centerPoint, p = e.arcPoint, q = e.firstPoint, at = (o) => Math.atan2(o.y - c.y, o.x - c.x), r = (o) => Math.hypot(o.x - c.x, o.y - c.y);
  switch (e._kind) {
    case 'rad': return e.radius ?? r(p);
    case 'dia': return 2 * (e.radius ?? r(p));
    case 'ord': { const l = ordLocal(e, q); return e._axis === 'Y' ? l.y : l.x; }
    case 'arclen': return r(q) * (turn(at(p) - at(q)) || TAU);
    case 'ang': { const sw = turn(at(p) - at(q)); return turn(at(e.textPoint || p) - at(q)) > sw ? TAU - sw : sw; } // konumun bulunduğu taraf
    default: return e.subDefinitionPoint1 && e.subDefinitionPoint2 ? dimGeometry(e).meas : Number(e.measurement) || 0;
  }
}
