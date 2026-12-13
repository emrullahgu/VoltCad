// DWG/DXF ayrıştırma işçisi: libredwg (WASM) arayüzü kilitlenmeden arka planda çalışır.
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from './normalize.js';
import { groupsFromLibredwg } from './groups.js';
import { refdesFromLibredwg } from './refdesdxf.js'; // d2x/refdes
import { plcFromLibredwg } from './plcdxf.js'; // d2z/plc
import { layerStatesFromLibredwg } from './layerstates.js';
import { enrichTables } from './textltype.js';
import { uidTableFromLibredwg } from './uiddxf.js';
import { dxfPassFromBuffer, extractDwgAcis } from './dxfpass.js';
import { gcFromLibredwg } from './gcdxf.js';
import { xrefInfoFromLibredwg } from './xref.js';
import { dxfUserInts } from './sysvars.js'; // d2x/actrec
import { streamGeometry, stopGeometry, stopAllGeometry } from './perfworker.js';
import { N_ } from './i18n.js';
import { fixLoneCr } from './filename.js'; // d2/perfworker: işçide tesselasyon + kutu + sınırlar

let libPromise = null;
function getLib() {
  // WASM yolu Vite tarafından (import.meta.url) çözülür
  if (!libPromise) libPromise = LibreDwg.create();
  return libPromise;
}

self.onmessage = async (ev) => {
  if (ev.data?.geomStop !== undefined) { stopGeometry(ev.data.geomStop, ev.data.force === true); return; } // d2/perfworker: ana taraf hazır
  const { id, name } = ev.data;
  let { buffer } = ev.data;
  if (id === 0) { getLib().catch(() => {}); return; } // önden yükleme
  stopAllGeometry(); // d2/perfworker: önceki açılışın süren geometri akışı (varsa) durur
  try {
    const lib = await getLib();
    const isDxf = /\.dxf$/i.test(name);
    if (isDxf) buffer = fixLoneCr(buffer); // tek CR (eski Mac) satır sonları → LF; \r\n ve \n aynen
    const userInts = isDxf ? dxfUserInts(buffer) : null; // d2x/actrec: $USERI1…5 (LibreDWG DXF okuyucusu aktarmıyor)
    const pass = isDxf ? dxfPassFromBuffer(buffer) : null; // d2/dxfpass: bilinmeyen veri (XDATA, uzantı sözlüğü, ham varlık)
    const ptr = lib.dwg_read_data(buffer, isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
    if (ptr == null) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya).'));
    let version = '';
    try { version = String(lib.dwg_get_version_type(ptr)?.name ?? ''); } catch { /* yok say */ }
    const db = lib.convert(ptr);
    try { enrichTables(lib, ptr, db, Dwg_Object_Type); } catch { /* STYLE sabit yükseklik / LTYPE stil başvurusu okunamadı */ }
    if (!isDxf) { try { extractDwgAcis(lib, db); } catch { /* ACIS okunamadı */ } } // d2/dxfpass: 3DSOLID SAT (dwg_free öncesi)
    let xref = null;
    try { xref = xrefInfoFromLibredwg(lib, ptr, Dwg_Object_Type, db); } catch { /* dış referans tablosu okunamadı */ }
    lib.dwg_free(ptr);
    normalizeLibredwg(db); // LWPOLYLINE kapalı bayrağı: DWG 512 -> DXF 1
    const out = {
      header: { INSUNITS: db.header?.INSUNITS, ACADVER: db.header?.ACADVER, LTSCALE: db.header?.LTSCALE, DIMSCALE: db.header?.DIMSCALE, DIMTXT: db.header?.DIMTXT, DIMASZ: db.header?.DIMASZ, PSLTSCALE: db.header?.PSLTSCALE },
      layers: db.tables.LAYER.entries,
      ltypes: db.tables.LTYPE.entries,
      styles: db.tables.STYLE?.entries || [],
      dimstyles: db.tables.DIMSTYLE?.entries || [], // ölçü stilleri (standart denetimi, src/standards.js)
      blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({
        name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle,
        flags: Number.isInteger(b.flags) ? b.flags : undefined, // BLOCK_RECORD 70: 4 xref, 8 overlay (HIJYEN XREF koruması)
      })),
      layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
      entities: db.entities,
      groups: groupsFromLibredwg(db.objects), // adlandırılmış gruplar (ACAD_GROUP)
      uids: uidTableFromLibredwg(db.objects), // katman/blok/belge kalıcı UID'leri (VOLTCAD_UID XRECORD)
      refdes: refdesFromLibredwg(db.objects), // d2x/refdes: proje yapısı + sayfa üst verisi (VOLTCAD_REFDES XRECORD)
      plc: plcFromLibredwg(db.objects), // d2z/plc: PLC modeli (VOLTCAD_PLC XRECORD)
      layerStates: layerStatesFromLibredwg(db.objects, db.tables), // katman durumları (ACAD_LAYERSTATES)
      pass, // d2/dxfpass: DXF geçiş verisi (src/dxfpass.js scanDxfPass)
      gc: gcFromLibredwg(db.objects), // kısıtlar + parametre tablosu (VOLTCAD_GC XRECORD)
      version,
      xref, // dış referans blokları: ad, yol (BLOCK 1), bindirme bayrağı ve $INSBASE (src/xref.js)
    };
    for (const k of ['USERI1', 'USERI2', 'USERI3', 'USERI4', 'USERI5', 'USERR1', 'USERR2', 'USERR3', 'USERR4', 'USERR5']) if (db.header?.[k] != null) out.header[k] = db.header[k]; // d2x/actrec: kullanıcı değişkenleri (src/sysvars.js)
    if (userInts) Object.assign(out.header, userInts);
    const geom = ev.data.geom | 0; // d2/perfworker: önce çizim, ardından (ana taraf onu açarken) parça parça geometri
    const ts = performance.now();
    self.postMessage({ id, ok: true, db: out, geom: geom ? 'pending' : undefined, geomMode: geom || undefined });
    if (geom) streamGeometry(id, out, (g, transfer) => self.postMessage({ id, geom: g }, transfer), { wait: geom === 2, ser: performance.now() - ts });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
