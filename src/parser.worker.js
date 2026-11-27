// DWG/DXF ayrıştırma işçisi: libredwg (WASM) arayüzü kilitlenmeden arka planda çalışır.
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from './normalize.js';
import { groupsFromLibredwg } from './groups.js';

let libPromise = null;
function getLib() {
  // WASM yolu Vite tarafından (import.meta.url) çözülür
  if (!libPromise) libPromise = LibreDwg.create();
  return libPromise;
}

self.onmessage = async (ev) => {
  const { id, name, buffer } = ev.data;
  if (id === 0) { getLib().catch(() => {}); return; } // önden yükleme
  try {
    const lib = await getLib();
    const isDxf = /\.dxf$/i.test(name);
    const ptr = lib.dwg_read_data(buffer, isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
    if (ptr == null) throw new Error('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya).');
    let version = '';
    try { version = String(lib.dwg_get_version_type(ptr)?.name ?? ''); } catch { /* yok say */ }
    const db = lib.convert(ptr);
    lib.dwg_free(ptr);
    normalizeLibredwg(db); // LWPOLYLINE kapalı bayrağı: DWG 512 -> DXF 1
    const out = {
      header: { INSUNITS: db.header?.INSUNITS, ACADVER: db.header?.ACADVER, LTSCALE: db.header?.LTSCALE, DIMSCALE: db.header?.DIMSCALE, DIMTXT: db.header?.DIMTXT, DIMASZ: db.header?.DIMASZ },
      layers: db.tables.LAYER.entries,
      ltypes: db.tables.LTYPE.entries,
      blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({
        name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle,
      })),
      layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
      entities: db.entities,
      groups: groupsFromLibredwg(db.objects), // adlandırılmış gruplar (ACAD_GROUP)
      version,
    };
    self.postMessage({ id, ok: true, db: out });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
