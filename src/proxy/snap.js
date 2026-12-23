// Ü2.7: proxy / özel nesne grafiğinin kesin yakalama şekilleri (merkez, çeyrek, teğet, dik, kesişim). src/snaps.js itemShapes'e tek
// satırla bağlanır (docs/features/proxy-grafik.md "Yakalama"); bağlı değilken uç / orta / en yakın, çizilen ilkellerden çalışır.
import { entityShapes, transformShape } from '../snaps.js';
import { proxyEntities, proxyDisplay } from './display.js';

const NO_SHAPE = new Set(['TEXT', 'HATCH', 'SOLID', 'POINT']);
/** [{sh}] (dünya koordinatı) ya da null (grafik yok, kırpılmış, PROXYSHOW ≠ 1 ya da çok büyük: çağıran ilkelleri kullanır) */
export function proxyShapes(e, max = 5000) {
  if (!e?._pass?.raw || proxyDisplay.show !== 1) return null;
  const list = proxyEntities(e);
  if (!list?.length || list.length > max) return null;
  const out = [];
  for (const x of list) {
    if (x._pclip) return null;
    if (NO_SHAPE.has(x.type)) continue;
    const S = entityShapes(x);
    if (!S || out.length + S.length > max) return null;
    for (const s of S) { const sh = e._xf ? transformShape(s, e._xf) : s; if (sh) out.push({ sh }); }
  }
  return out.length ? out : null;
}
