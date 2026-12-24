// AutoCAD ilişkili taramasının sınır nesneleri (DXF 71 = 1, yol başına 97 / 330) libredwg belleğinden okunur; DXF ve DWG aynı yol.
// Saf modül: lib dışarıdan verilir. Kullanan: src/parsecore.js · Dönüştürme: src/hatchsource.js · Belge: docs/features/tarama-sinir.md
import { normHandle } from '../dxfident.js';

const MAX_HANDLES = 100000;

/** libredwg belleğinden taramaların sınır nesneleri. dwg_free'den ÖNCE çağrılır. */
export function readHatchSources(lib, ptr, T, db) {
  const want = new Map();
  for (const e of db?.entities || []) if (e?.type === 'HATCH' && e.associativity === 1 && e.boundaryPaths?.length) { const h = normHandle(e.handle); if (h) want.set(h, e); }
  if (!want.size) return 0;
  const size = lib.dwg_dynapi_subclass_size('HATCH_Path'), hex = (v) => normHandle(typeof v === 'bigint' ? v : Number(v));
  const N = lib.dwg_get_num_objects(ptr) || 0;
  let n = 0;
  for (let i = 0; i < N && want.size; i++) {
    const o = lib.dwg_get_object(ptr, i);
    if (!o || lib.dwg_object_get_fixedtype(o) !== T.DWG_TYPE_HATCH) continue;
    const h = hex(lib.dwg_object_get_handle_object(o).value), e = want.get(h);
    if (!e) continue;
    want.delete(h);
    try {
      const tio = lib.dwg_object_to_entity_tio(o), base = Number(lib.dwg_dynapi_entity_data(tio, 'paths')), np = Number(lib.dwg_dynapi_entity_data(tio, 'num_paths'));
      if (!base || np !== e.boundaryPaths.length) continue;
      const src = [];
      for (let k = 0; k < np; k++) {
        const f = (x) => lib.dwg_dynapi_subclass_data(base + k * size, 'HATCH_Path', x);
        const nb = Number(f('num_boundary_handles')) || 0, p = Number(f('boundary_handles')) || 0;
        if (nb < 1 || nb > MAX_HANDLES || !p) break;
        const hs = Array.from(lib.dwg_ptr_to_uint32_t_array(p, nb)).map((r) => (r ? hex(lib.dwg_ref_get_absref(r)) : null));
        if (hs.some((x) => !x)) break;
        src.push(hs);
      }
      if (src.length === np) { e._hsrc = src; n++; } // eksik başvuru: ilişki zaten çözülemez
    } catch { /* bu taramanın ilişkisi okunamadı */ }
  }
  return n;
}
