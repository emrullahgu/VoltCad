// Ü2.4 resim verisinin belgeye bağlanması ve DXF yazım kancaları (DOM yok; src/ext/geomtools.js içe aktarır).
// doc._raster = {vars: RASTERVARIABLES {frame, quality, units, h} | null, unused: kullanılmayan IMAGEDEF'ler, removed?: ayrılan tanımların tutamaçları}
import { registerDxfWriter, registerDxfFinalizer, registerLoadHook, registerNativeHook } from '../ext-api.js';
import { imageDxfWriter, imageDxfFinalizer } from './dxfimage.js';

registerDxfWriter(imageDxfWriter);
registerDxfFinalizer(imageDxfFinalizer);
registerLoadHook((db, doc) => {
  const r = db?.raster;
  doc._raster = r && (r.vars || r.unused?.length) ? { vars: r.vars || null, unused: r.unused || [] } : null;
});
registerNativeHook({
  key: 'raster',
  save: (doc) => (doc?._raster ? doc._raster : undefined),
  load: (doc, v) => { doc._raster = v && typeof v === 'object' ? { vars: v.vars && typeof v.vars === 'object' ? v.vars : null, unused: Array.isArray(v.unused) ? v.unused.filter((d) => d && typeof d.path === 'string') : [], removed: Array.isArray(v.removed) ? v.removed : undefined } : null; },
});
