// LibreDWG (WASM) dönüştürücüsünü bozuk dosyaya karşı sağlamlaştırır (Ü7 fuzz). DOM yok.
// node_modules değiştirilmez: lib'den türetilen bir nesne üzerinde yalnız iki uç yöntem sarılır.
//   1) Tek bir bozuk varlık (ör. köşe çizgi dizisi olmayan MLINE) dönüştürücüde TypeError atıyor, dosyanın TAMAMI
//      açılmıyordu. Son dönüştürülen varlık izlenir; hata olursa o varlık atlanıp dönüşüm yinelenir ve atlananlar bildirilir.
//   2) Sahiplik zinciri (get_next_owned_entity) bozuk dosyada döngüsel olabilir: dizi bellek bitene dek büyür. Bir blokta
//      gezilen varlık sayısı dosyadaki nesne sayısını aşarsa zincir kesilir.
import { N_ } from '../i18n.js';

/** Atlanabilecek en çok bozuk varlık (her atlama dönüşümü baştan yapar; daha bozuk dosya anlamlı biçimde açılamaz) */
export const MAX_BAD_ENTITIES = 24;

/**
 * lib.convert(ptr) yerine kullanılır.
 * @returns {{db: object, skipped: number}} skipped: okunamadığı için atlanan varlık sayısı
 */
export function convertHardened(lib, ptr, { maxBad = MAX_BAD_ENTITIES } = {}) {
  const bad = new Set();
  let last = null, budget = 0, cut = false, nObj = null;
  const L = Object.create(lib);
  L.dwg_object_to_entity = (p) => { if (bad.has(p)) return 0; last = p; return lib.dwg_object_to_entity(p); };
  L.get_first_owned_entity = (o) => { budget = nObj ??= Math.max(1, lib.dwg_get_num_objects(ptr) || 0); return lib.get_first_owned_entity(o); };
  L.get_next_owned_entity = (o, p) => { if (--budget < 0) { cut = true; return 0; } return lib.get_next_owned_entity(o, p); };
  for (;;) {
    last = null;
    try {
      const db = L.convert(ptr);
      if (L.decoder) lib.decoder = L.decoder; // convert() kod sayfası çözücüsünü örneğe yazar; sonraki lib çağrıları da onu kullanır
      return { db, skipped: bad.size + (cut ? 1 : 0) };
    } catch (err) {
      // yalnız dönüştürücünün JS hataları: WASM kapanı (RuntimeError) sonrası bellek güvenilmez, yineleme yapılmaz
      const js = err instanceof TypeError || err instanceof RangeError;
      if (!js) throw err;
      if (last == null || bad.has(last) || bad.size >= maxBad) throw new Error(N_('Dosya okunamadı (desteklenmeyen sürüm veya bozuk dosya).'));
      bad.add(last);
    }
  }
}
