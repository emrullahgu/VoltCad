// Ü2.4 resim verisinin belgeye bağlanması ve DXF yazım kancaları (DOM yok; src/ext/geomtools.js içe aktarır).
// doc._raster = {vars: RASTERVARIABLES {frame, quality, units, h} | null, unused: kullanılmayan IMAGEDEF'ler, removed?: ayrılan tanımların tutamaçları}
import { registerDxfWriter, registerDxfFinalizer, registerLoadHook, registerNativeHook, registry } from '../ext-api.js';
import { rasterState } from './state.js';
import { imageDxfWriter, imageDxfFinalizer } from './dxfimage.js';
import { underlayFrameWriter } from './pdfdwg.js';
import { underlayDxfWriter, underlayDxfFinalizer, enablePdfUnderlays } from './pdfunder.js';

registerDxfWriter(imageDxfWriter);
registerDxfFinalizer(imageDxfFinalizer);
registerDxfWriter(underlayFrameWriter); // r6: DWG R2000: çerçeve + XDATA
registerDxfWriter(underlayDxfWriter); // r6: PDFUNDERLAY + PDFDEFINITION
registerDxfFinalizer(underlayDxfFinalizer);
enablePdfUnderlays(); // yazıcı yüklü: ham PDFUNDERLAY yerel nesneye çevrilebilir
const frame = (doc) => { const f = doc._raster?.vars?.frame; rasterState(doc.blocks).frame = f === 0 || f === 2 ? f : 1; };
/** Dosyanın resim çerçevesi ayarı ve kullanılmayan tanımları (PUBLISH'e eklenen çizimde de çalışır) */
export const loadRasterVars = (db, doc) => {
  const r = db?.raster;
  doc._raster = r && (r.vars || r.unused?.length) ? { vars: r.vars || null, unused: r.unused || [] } : null;
  frame(doc);
};
registerLoadHook(loadRasterVars);
registry.loadRasterVars = loadRasterVars; // import() ile çağrılmaz: kancaların sırası bozulur
registerNativeHook({
  key: 'raster',
  save: (doc) => (doc?._raster ? doc._raster : undefined),
  load: (doc, v) => { doc._raster = v && typeof v === 'object' ? { vars: v.vars && typeof v.vars === 'object' ? v.vars : null, unused: Array.isArray(v.unused) ? v.unused.filter((d) => d && typeof d.path === 'string') : [], removed: Array.isArray(v.removed) ? v.removed : undefined } : null; frame(doc); },
});
