// LAYOUT SAveas: tek paftayı (antet, pencereler, sayfa ayarı, kullandığı tanımlar) boş modelli ayrı bir çizim yapar. DOM yok.
// Dosya "Şablondan pafta" ile yeniden alınır. Belge: docs/features/pafta.md
import { CadDocument } from '../document.js';
import { copyLayout } from '../content.js';
import { upName } from '../vplayers.js';

export function layoutTemplateDoc(doc, L) {
  const d = new CadDocument();
  d.units = doc.units; d.ltscale = doc.ltscale; d.psltscale = doc.psltscale;
  if (doc._dimStyles) d._dimStyles = structuredClone(doc._dimStyles);
  // pencerede donuk / geçersiz kılınan katmanlar: şablonu alan çizimde de aynı adlı katmana uygulanır
  for (const v of L.viewports || []) for (const n of [...(v.frozenLayers || []), ...Object.keys(v.layerOvr || {})]) {
    const [key, y] = [...doc.layers].find(([k]) => upName(k) === upName(n)) || []; // geçersiz kılma anahtarı büyük harftir
    if (!y || d.layers.has(key)) continue;
    const { uid, handle, ...rec } = structuredClone(y); void uid; void handle;
    d.layers.set(key, rec);
    const lt = String(rec.lt || '').toUpperCase(), def = lt && !d.ltypes.has(lt) && doc.ltypes.get(lt);
    if (def) d.ltypes.set(lt, structuredClone(def));
  }
  copyLayout(d, doc, L, L.name);
  for (const e of d.layouts[0].entities) if (e._dassoc?.r?.some((x) => x?.v)) delete e._dassoc; // şablonda model yok: modele bağlı ölçü bağsız kalır
  const page = doc._pageSetups?.current?.[L.name];
  if (page) d._pageSetups = { v: 1, named: {}, current: { [L.name]: structuredClone(page) } };
  return d;
}
export const templateFileName = (L, docName = 'cizim') => `${String(docName).replace(/\.[^.]+$/, '')}_${L.name}`.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120) + '.dxf';
