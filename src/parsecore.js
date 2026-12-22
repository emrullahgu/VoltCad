// DWG/DXF ayrıştırma çekirdeği (DOM yok): src/parser.worker.js ile testler aynı kod yolunu kullanır.
// Yığın güvenliği: tarayıcı işçisinin (Chromium/Electron) yığını Node ana iş parçacığından küçüktür; büyük dizileri
// apply/yayma (...) ile argümana çeviren ya da blok/INSERT ağacını özyinelemeli gezen kod burada kullanılmaz.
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
import { dxfUserInts, dxfHeaderNumbers, SYSVARS } from './sysvars.js'; // d2x/actrec
import { DRAWING_HEADER_VARS } from './cmdvars.js'; // Ü1.10: FILLETRAD, PDMODE… (çizimde saklanan komut değişkenleri)
import { dxfCurrentProps } from './props/dxfcel.js'; // Ü3.6
import { N_ } from './i18n.js';
import { fixLoneCr } from './filename.js';

/**
 * Blok tanımları arasındaki INSERT döngülerini (A→B→A, A→A) yinelemeli DFS ile bulur.
 * blocks: [{name, entities}] — dönüş: döngüdeki blok adları dizileri (ör. [['A','B']]), yoksa [].
 * Çizim yine açılır: geri kenar (atası olan bloğa INSERT) src/geometry.js tess / src/view3d.js collect3D'de atlanır
 * (inBlockChain), böylece kendini birden çok kez ekleyen bloklar üstel açılmaz; döngüler burada uyarı olarak bildirilir.
 */
export function blockCycles(blocks) {
  const kids = new Map();
  for (const b of blocks || []) {
    if (!b?.name) continue;
    const set = new Set();
    for (const e of b.entities || []) if (e && e.type === 'INSERT' && typeof e.name === 'string') set.add(e.name);
    kids.set(b.name, [...set]);
  }
  const state = new Map(); // 1: yığında, 2: bitti
  const cycles = [], seen = new Set();
  for (const root of kids.keys()) {
    if (state.get(root)) continue;
    const stack = [[root, 0]], path = [root];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const ch = kids.get(top[0]) || [];
      if (top[1] >= ch.length) { state.set(top[0], 2); stack.pop(); path.pop(); continue; }
      const c = ch[top[1]++];
      if (!kids.has(c)) continue;
      const st = state.get(c);
      if (st === 1) {
        const cyc = path.slice(path.indexOf(c));
        const key = [...cyc].sort().join('\u0000');
        if (!seen.has(key)) { seen.add(key); cycles.push(cyc); }
      } else if (!st) { state.set(c, 1); stack.push([c, 0]); path.push(c); }
    }
  }
  return cycles;
}

/** DWG başlığındaki komut değişkenleri; convert() bazılarını (PELLIPSE) aktarmadığından doğrudan okunur */
function dwgHeaderNumbers(lib, ptr) {
  const out = {};
  for (const n of DRAWING_HEADER_VARS) { try { const r = lib.dwg_dynapi_header_value(ptr, n); if (r?.success && r.data != null) out[n] = Number(r.data); } catch { /* bu sürümde yok */ } }
  return out;
}

/**
 * libredwg örneği (lib) ile DWG/DXF tamponunu ayrıştırır ve işçinin ana tarafa gönderdiği `db` nesnesini döndürür.
 * consts: { Dwg_File_Type, Dwg_Object_Type } (libredwg-web dışa aktarımları).
 */
export function parseDrawing(lib, consts, name, buffer) {
  const { Dwg_File_Type, Dwg_Object_Type } = consts;
  const isDxf = /\.dxf$/i.test(name);
  if (isDxf) buffer = fixLoneCr(buffer); // tek CR (eski Mac) satır sonları → LF; \r\n ve \n aynen
  const userInts = isDxf ? dxfUserInts(buffer) : null; // d2x/actrec: $USERI1…5 (LibreDWG DXF okuyucusu aktarmıyor)
  const cel = isDxf ? dxfCurrentProps(buffer) : null; // Ü3.6: $CELTYPE, $CELTSCALE, $CELWEIGHT
  const pass = isDxf ? dxfPassFromBuffer(buffer) : null; // d2/dxfpass: bilinmeyen veri (XDATA, uzantı sözlüğü, ham varlık)
  const ptr = lib.dwg_read_data(buffer, isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
  if (ptr == null) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya).'));
  const cmdVars = isDxf ? dxfHeaderNumbers(buffer, DRAWING_HEADER_VARS) : dwgHeaderNumbers(lib, ptr);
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
  for (const [k, v] of Object.entries(cmdVars)) { try { out.header[k] = SYSVARS.normalize(k, v); } catch { /* aralık dışı değer: varsayılan kullanılır */ } }
  if (cel) Object.assign(out.header, cel);
  const cycles = blockCycles(out.blocks);
  if (cycles.length) out.warnings = cycles.map((c) => ({ code: 'blockCycle', blocks: c })); // ana taraf uyarı gösterir
  return out;
}
