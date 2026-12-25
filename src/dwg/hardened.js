// LibreDWG (WASM) dönüştürücüsünü bozuk dosyaya karşı sağlamlaştırır (Ü7 fuzz). DOM yok.
// node_modules değiştirilmez: lib'den türetilen bir nesne üzerinde yalnız iki uç yöntem sarılır.
//   1) Tek bir bozuk varlık (ör. köşe çizgi dizisi olmayan MLINE) dönüştürücüde TypeError atıyor, dosyanın TAMAMI
//      açılmıyordu. Son dönüştürülen varlık izlenir; hata olursa o varlık atlanıp dönüşüm yinelenir ve atlananlar bildirilir.
//   2) Sahiplik zinciri (get_next_owned_entity) bozuk dosyada döngüsel olabilir: dizi bellek bitene dek büyür. Bir blokta
//      gezilen varlık sayısı dosyadaki nesne sayısını aşarsa zincir kesilir.
//   3) Dizi boyu dosyadan gelir (ör. SPLINE num_ctrl_pts = 1,7 milyar, işaretçi NULL): dizi okuyucular boş işaretçide ve
//      WASM belleğine sığmayan boyda boş dizi döndürür (eskiden JS yığını bitip işçi çöküyordu). Geometrisi böyle boş kalan
//      varlık sayısı ayrıca döner (damaged): kullanıcı özgün dosyanın üzerine kaydetmeden önce bilmeli.
//   4) ATTDEF varsayılan değeri (default_value): dönüştürücü okuyup atıyor, yazı nesnesini 'text_value' alanından yeniden kuruyor
//      (ATTDEF'te o alan yok). Aynı varlığın 'text_value' isteği okunan varsayılanla yanıtlanır.
//   5) Yükselme (thickness): LINE, CIRCLE, ARC, POINT … alanının türü (BT) okuyucuda yok, değer boş gelir; alan bellekten okunur.
//   6) Nesnenin ByBlock / Continuous çizgi tipi DWG'de tutamaçla değil bayrakla (ltype_flags 1 / 2) saklanır; ad boş gelirse bayraktan konur.
import { N_ } from '../i18n.js';

/** dizi okuyucu → öğe başına en az bayt (WASM belleğindeki C yapısı; bilinmeyen yapılar için güvenli alt sınır 4) */
const ELEM = { unsigned_char: 1, signed_char: 1, uint16_t: 2, int16_t: 2, uint32_t: 4, int32_t: 4, uint64_t: 8, int64_t: 8, double: 8, point2d: 16, point3d: 24, point4d: 32,
  object_ref: 4, object_ref_ptr: 4, wchar_string: 4, ltype_dash: 4, table_cell: 4, hatch_defline: 4, hatch_path: 4, hatch_gradient_color: 4, mline_vertex: 4 };
/** Sağlam dosyada da boş işaretçi + sabit boyla çağrılan okuyucular (dönüştürücü gradyan olmasa da 1–2 renk, kırpma süzgecinde hep 12 sayılık matris ister) */
const NULL_OK = new Set(['hatch_gradient_color']);
/** WASM belleğinin boyu okunamıyorsa üst sınır (bayt): bir dizinin gerçekçi en büyük boyu */
const FALLBACK_HEAP = 256 * 1024 * 1024;
const heapBytes = (lib) => lib.wasmInstance?.HEAPU8?.length || FALLBACK_HEAP;

/** Atlanabilecek en çok bozuk varlık (her atlama dönüşümü baştan yapar; daha bozuk dosya anlamlı biçimde açılamaz) */
export const MAX_BAD_ENTITIES = 24;

/**
 * lib.convert(ptr) yerine kullanılır.
 * @returns {{db: object, skipped: number, damaged: number}} skipped: okunamadığı için atlanan varlık sayısı; damaged: açılan ama
 *   dizi verisi (köşe, denetim noktası, hücre …) okunamadığı için boş kalan nesne sayısı (en az)
 */
export function convertHardened(lib, ptr, { maxBad = MAX_BAD_ENTITIES } = {}) {
  const bad = new Set(), damaged = new Set();
  let last = null, budget = 0, cut = false, nObj = null;
  const L = Object.create(lib);
  L.dwg_object_to_entity = (p) => { if (bad.has(p)) return 0; last = p; return lib.dwg_object_to_entity(p); };
  L.get_first_owned_entity = (o) => { budget = nObj ??= Math.max(1, lib.dwg_get_num_objects(ptr) || 0); return lib.get_first_owned_entity(o); };
  L.get_next_owned_entity = (o, p) => { if (--budget < 0) { cut = true; return 0; } return lib.get_next_owned_entity(o, p); };
  let defPtr = null, defVal;
  L.dwg_dynapi_entity_data = (p, name, ...a) => {
    if (name === 'text_value' && p === defPtr) return defVal;
    const v = lib.dwg_dynapi_entity_data(p, name, ...a);
    if (name === 'default_value') { defPtr = p; defVal = v; }
    if (name === 'thickness' && v === undefined && typeof lib.dwg_dynapi_entity_field_offset === 'function') {
      const off = lib.dwg_dynapi_entity_field_offset(p, name), x = off >= 0 ? lib.dwg_ptr_to_double_array(p + off, 1)?.[0] : 0;
      return Number.isFinite(x) && x ? x : v;
    }
    return v;
  };
  const ltFlag = new Map(); // varlık tutamacı → 'ByBlock' | 'Continuous'
  let curH = null;
  if (typeof lib.dwg_object_entity_get_ltype_flags === 'function') {
    L.dwg_object_entity_get_handle_object = (p) => { const h = lib.dwg_object_entity_get_handle_object(p); curH = Number(h?.value); return h; };
    L.dwg_object_entity_get_ltype_object_ref = (p) => {
      const f = Number(lib.dwg_object_entity_get_ltype_flags(p));
      if (curH && (f === 1 || f === 2)) ltFlag.set(curH, f === 1 ? 'ByBlock' : 'Continuous');
      return lib.dwg_object_entity_get_ltype_object_ref(p);
    };
  }
  const fillLt = (list) => { for (const e of list || []) { if (e && !e.lineType && e.handle) { const n = ltFlag.get(parseInt(e.handle, 16)); if (n) e.lineType = n; } if (e?.attribs) fillLt(e.attribs); } };
  for (const [k, size] of Object.entries(ELEM)) {
    const f = `dwg_ptr_to_${k}_array`;
    if (typeof lib[f] === 'function') L[f] = (p, n) => {
      if (!(n > 0)) return [];
      if (!p || n * size > heapBytes(lib)) { if (p || !(NULL_OK.has(k) || (k === 'double' && n === 12))) damaged.add(last ?? f); return []; }
      return lib[f](p, n) || [];
    };
  }
  for (;;) {
    last = null; damaged.clear();
    try {
      const db = L.convert(ptr);
      if (L.decoder) lib.decoder = L.decoder; // convert() kod sayfası çözücüsünü örneğe yazar; sonraki lib çağrıları da onu kullanır
      if (ltFlag.size) { fillLt(db.entities); for (const b of db.tables?.BLOCK_RECORD?.entries || []) fillLt(b.entities); }
      return { db, skipped: bad.size + (cut ? 1 : 0), damaged: damaged.size };
    } catch (err) {
      // dönüştürme WASM belleğini yalnız okur: okuma kapanı (RuntimeError) da o varlık atlanarak aşılabilir
      if (!(err instanceof TypeError || err instanceof RangeError || err instanceof WebAssembly.RuntimeError)) throw err;
      if (last == null || bad.has(last) || bad.size >= maxBad) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya).'));
      bad.add(last);
    }
  }
}
