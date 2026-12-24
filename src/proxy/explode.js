// Ü2.7: proxy / özel nesne PATLAT — kayıtlı grafikten sıradan varlıklar.
import { proxyEntities } from './display.js';
import { proxyAllows, customInfo } from './custom.js';
import { transformEntity } from '../document.js';

export const proxyNotify = { fn: null }; // ({code, e}) → void: arayüz iletisi

/** Proxy / özel nesneyi grafiğinden sıradan varlıklara patlat; grafik yok ya da silme izni yok → null */
export function explodeProxy(doc, e) {
  if (!customInfo(e)) return null; // AutoCAD'in kendi türleri (3DSOLID, MESH…): kendi patlatıcıları
  const list = proxyEntities(e, doc?.textStyles || null);
  if (!list?.length) return null;
  if (!proxyAllows(e, 'ERASE')) { proxyNotify.fn?.({ code: 'explode', e }); return null; }
  return plainEntities(e, list);
}
/** Grafik varlıklarının bağımsız kopyaları (e._xf uygulanmış) */
export function plainEntities(e, list) {
  return list.map((x) => { const c = structuredClone(x); if (e._xf) transformEntity(c, e._xf); return c; });
}
