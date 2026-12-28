// LibreDWG (WASM) dönüştürücüsünü bozuk dosyaya karşı sağlamlaştırır (Ü7 fuzz). DOM yok.
// node_modules değiştirilmez: lib'den türetilen bir nesne üzerinde yalnız birkaç uç yöntem sarılır.
//   1) Tek bir bozuk varlık (ör. köşe çizgi dizisi olmayan MLINE) dönüştürücüde TypeError atıyor, dosyanın TAMAMI
//      açılmıyordu. Son dönüştürülen varlık izlenir; hata olursa o varlık atlanıp dönüşüm yinelenir ve atlananlar bildirilir.
//   2) Sahiplik zinciri (get_next_owned_entity) bozuk dosyada döngüsel olabilir: dizi bellek bitene dek büyür. Bir blokta
//      gezilen varlık sayısı dosyadaki nesne sayısını aşarsa zincir kesilir.
//   3) Dizi boyu dosyadan gelir (ör. SPLINE num_ctrl_pts = 1,7 milyar, işaretçi NULL): dizi okuyucular boş işaretçide ve
//      WASM belleğine sığmayan boyda boş dizi döndürür (eskiden JS yığını bitip işçi çöküyordu). Geometrisi böyle boş kalan
//      varlık sayısı ayrıca döner (damaged): kullanıcı özgün dosyanın üzerine kaydetmeden önce bilmeli.
//   4) ATTDEF varsayılan değeri (default_value): dönüştürücü okuyup atıyor, yazı nesnesini 'text_value' alanından yeniden kuruyor
//      (ATTDEF'te o alan yok). Aynı varlığın 'text_value' isteği okunan varsayılanla yanıtlanır.
import { N_ } from '../i18n.js';

/** dizi okuyucu → öğe başına en az bayt (WASM belleğindeki C yapısı; bilinmeyen yapılar için güvenli alt sınır 4) */
const ELEM = { unsigned_char: 1, signed_char: 1, uint16_t: 2, int16_t: 2, uint32_t: 4, int32_t: 4, uint64_t: 8, int64_t: 8, double: 8, point2d: 16, point3d: 24, point4d: 32,
  object_ref: 4, object_ref_ptr: 4, wchar_string: 4, ltype_dash: 4, table_cell: 4, hatch_defline: 4, hatch_path: 4, hatch_gradient_color: 4, mline_vertex: 4 };
/** Sağlam dosyada da boş işaretçi + sabit boyla çağrılan okuyucular (dönüştürücü gradyan olmasa da 1–2 renk, kırpma süzgecinde hep 12 sayılık matris ister) */
const NULL_OK = new Set(['hatch_gradient_color']);
/** WASM belleğinin boyu okunamıyorsa üst sınır (bayt): bir dizinin gerçekçi en büyük boyu */
const FALLBACK_HEAP = 256 * 1024 * 1024;
const heapBytes = (lib) => lib.wasmInstance?.HEAPU8?.length || FALLBACK_HEAP;

/**
 * lib.dwg_read_data gibi okur ama LibreDWG hata kodunu da verir (sarmalayıcı onu yalnız konsola yazar): kritik kodla (≥ 128) dönen
 * çizim EKSİKTİR. @returns {{ptr, error: number}}
 */
export function readFile(lib, buffer, type, isDxf) {
  const wi = lib.wasmInstance, fn = isDxf ? 'dxf_read_file' : 'dwg_read_file';
  if (!wi?.FS || typeof wi[fn] !== 'function') return { ptr: lib.dwg_read_data(buffer, type), error: 0 };
  const file = isDxf ? 'tmp.dxf' : 'tmp.dwg';
  try {
    wi.FS.writeFile(file, buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
    const r = wi[fn](file), error = r?.error | 0;
    if (error & OUTOFMEM) { try { wi.dwg_abandon?.(r.data); } catch { /* yok say */ } throw new Error(N_('Çizim belleğe sığmadı; dosya çok büyük ya da bozuk.')); }
    return { ptr: r?.data || null, error };
  } finally { if (wi.FS.analyzePath(file, false).exists) wi.FS.unlink(file); }
}
const OUTOFMEM = 8192;

/** Atlanabilecek en çok bozuk varlık (her atlama dönüşümü baştan yapar; daha bozuk dosya anlamlı biçimde açılamaz) */
export const MAX_BAD_ENTITIES = 24;

/**
 * lib.convert(ptr) yerine kullanılır.
 * @param {{maxBad?: number, dwg?: boolean, linked?: boolean}} [o] dwg: çizgi tipi bayrakları okunur (DXF'te ad yazılıdır); linked: R13–R2000 DWG (varlıklar bağlı listededir): öznitelik tanımlarının sırası onarılır
 * @returns {{db: object, skipped: number, damaged: number}} skipped: okunamadığı için atlanan varlık sayısı; damaged: açılan ama
 *   dizi verisi (köşe, denetim noktası, hücre …) okunamadığı için boş kalan nesne sayısı (en az)
 */
export function convertHardened(lib, ptr, { maxBad = MAX_BAD_ENTITIES, dwg = false, linked = false } = {}) {
  const bad = new Set(), damaged = new Set();
  let last = null, budget = 0, cut = false, nObj = null;
  const L = Object.create(lib);
  L.dwg_object_to_entity = (p) => { if (bad.has(p)) return 0; last = p; return lib.dwg_object_to_entity.call(L, p); };
  // 4) SPLINE bayrağı: LibreDWG 'splineflags' alanı DXF 70 değildir (bit 0: uydurma yöntemi); AutoCAD DWG'sindeki açık uydurma eğrisi
  //    kapalı görünüyordu. DXF 70 (1 kapalı, 2 periyodik, 4 rasyonel, 8 düzlemsel) ayrı alanlardan kurulur; R2013+ kapalılık: splineflags bit 2.
  // 5) ATTDEF: kitaplık varsayılan değeri (default_value) okuyup atar, yazıyı yalnız TEXT'te bulunan text_value'dan alır: değer kaybolurdu
  let defOf = null, defVal;
  L.dwg_dynapi_entity_data = (p, f) => {
    if (f === 'text_value' && defOf !== null && p === defOf) return defVal ?? '';
    const g = (k) => lib.dwg_dynapi_entity_data.call(L, p, k); // this = L: metin bu dosyanın kod sayfasıyla çözülür (lib.decoder önceki dosyanındır)
    if (f === 'default_value') { defOf = p; defVal = g(f); return defVal; }
    if (f !== 'splineflags') return g(f);
    return 8 | (g('closed_b') || g(f) & 4 ? 1 : 0) | (g('periodic') ? 2 : 0) | (g('rational') || g('weighted') ? 4 : 0);
  };
  L.get_first_owned_entity = (o) => { budget = nObj ??= Math.max(1, lib.dwg_get_num_objects(ptr) || 0); return lib.get_first_owned_entity.call(L, o); };
  L.get_next_owned_entity = (o, p) => { if (--budget < 0) { cut = true; return 0; } return lib.get_next_owned_entity.call(L, o, p); };
  // DWG'de ByBlock ve Continuous çizgi tipi tutamaçla değil 2 bitlik bayrakla yazılır; kitaplık ikisini de ByLayer sanır
  const flagLt = new Map(); // varlık tutamacı → çizgi tipi adı
  if (dwg) L.dwg_object_entity_get_ltype_object_ref = (p) => {
    const r = lib.dwg_object_entity_get_ltype_object_ref.call(L, p);
    if (!r?.handleref?.value && last) {
      const f = Number(lib.dwg_dynapi_common_data(lib.dwg_object_to_entity_tio(last), 'ltype_flags'));
      if (f === 1 || f === 2) flagLt.set(lib.dwg_object_entity_get_handle_object(p).value.toString(16).toUpperCase(), f === 1 ? 'ByBlock' : 'Continuous');
    }
    return r;
  };
  for (const [k, size] of Object.entries(ELEM)) {
    const f = `dwg_ptr_to_${k}_array`;
    if (typeof lib[f] === 'function') L[f] = (p, n) => {
      if (!(n > 0)) return [];
      if (!p || n * size > heapBytes(lib)) { if (p || !(NULL_OK.has(k) || (k === 'double' && n === 12))) damaged.add(last ?? f); return []; }
      return lib[f].call(L, p, n) || [];
    };
  }
  for (;;) {
    last = null; damaged.clear(); flagLt.clear();
    try {
      const db = L.convert(ptr);
      if (L.decoder) lib.decoder = L.decoder; // convert() kod sayfası çözücüsünü örneğe yazar; sonraki lib çağrıları da onu kullanır
      if (flagLt.size) for (const list of [db.entities, ...(db.tables?.BLOCK_RECORD?.entries || []).map((b) => b.entities)]) for (const e of list || []) for (const x of e.attribs?.length ? [e, ...e.attribs] : [e]) if (!x.lineType && flagLt.has(x.handle)) x.lineType = flagLt.get(x.handle);
      if (linked) fixAttdefOrder(lib, ptr, db);
      return { db, skipped: bad.size + (cut ? 1 : 0), damaged: damaged.size };
    } catch (err) {
      // dönüştürme WASM belleğini yalnız okur: okuma kapanı (RuntimeError) da o varlık atlanarak aşılabilir
      if (!(err instanceof TypeError || err instanceof RangeError || err instanceof WebAssembly.RuntimeError)) throw err;
      if (last == null || bad.has(last) || bad.size >= maxBad) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya). KURTAR komutuyla deneyin ya da dosyayı AutoCAD\'de DXF 2004 olarak kaydedip açın.'));
      bad.add(last);
    }
  }
}

/**
 * LibreDWG R13–R2000 sahiplik gezintisinde ATTDEF'leri atlar; dönüştürücü onları sona, son varlık olanı en öne koyar: öznitelik
 * sırası (istem sırası) her aç–kaydet turunda dönerdi. Gerçek sıra varlıkların next_entity bağındadır (nolinks: tutamaç + 1).
 */
function fixAttdefOrder(lib, ptr, db) {
  const hex = (h) => h.toString(16).toUpperCase();
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) {
    const list = b.entities || [];
    if (list.filter((e) => e.type === 'ATTDEF').length < 2) continue;
    try {
      const find = (h) => lib.dwg_resolve_handle_silent(ptr, BigInt(h)), first = lib.get_first_owned_entity(find(Number.parseInt(b.handle, 16)));
      const rank = new Map(), left = new Set(list.map((e) => e.handle));
      for (let o = first, h = first ? Number(lib.dwg_object_get_handle_object(first).value) : 0; o && !rank.has(hex(h)) && lib.dwg_object_get_supertype(o) === 0;) { // 0: varlık
        rank.set(hex(h), rank.size);
        if (left.delete(hex(h)) && !left.size) break;
        const tio = lib.dwg_object_to_entity_tio(o);
        if (!tio) break;
        const ref = Number(lib.dwg_dynapi_common_data(tio, 'nolinks')) ? null : lib.dwg_dynapi_common_data(tio, 'next_entity');
        h = ref === null ? h + 1 : ref ? Number(lib.dwg_ref_get_absref(ref)) : 0;
        o = h ? find(h) : 0;
      }
      if (left.size) continue; // zincir eksik: kitaplığın sırası kalır
      for (const l of new Set([list, db.entities])) {
        const at = [];
        l.forEach((e, i) => { if (rank.has(e.handle)) at.push(i); });
        const sorted = at.map((i) => l[i]).sort((x, y) => rank.get(x.handle) - rank.get(y.handle));
        at.forEach((i, k) => { l[i] = sorted[k]; });
      }
    } catch { /* bağ okunamadı: kitaplığın sırası kalır */ }
  }
}
