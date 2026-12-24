// Sınırlı ZIP açma (kötü niyetli / bozuk arşive — "zip bombası" — karşı): girdi sayısı, girdi başına ve toplam açılmış
// boyut, girdiler açılmadan önce merkezi dizindeki bildirilen boyutla (originalSize) denetlenir. fflate unzipSync her
// girdiyi bildirilen boyutta sabit bir tampona açar (tampon büyütülmez), böylece bellek bildirilen boyutla sınırlıdır.
// Aynı yaklaşım: src/light/gldf.js, src/plugin-host.js. DOM'suz.
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { t } from './i18n.js';
import { isUnsafeKey, dict } from './safeobj.js';

const MB = 1024 * 1024;
/** Varsayılan sınırlar: girdi başına 512 MB (V8 dizgi sınırına yakın), toplam 1 GB, 20000 girdi */
export const ZIP_LIMITS = Object.freeze({ maxEntries: 20000, maxEntryBytes: 512 * MB, maxTotalBytes: 1024 * MB });

/**
 * @param {Uint8Array} u8
 * @param {{what?: string, keep?: (name: string) => boolean, maxEntries?: number, maxEntryBytes?: number, maxTotalBytes?: number}} o
 *   big: {name, maxBytes, maxRatio} — yalnız bu adlı girdi maxEntryBytes'ı aşabilir ve toplama sayılmaz; sıkıştırma oranı bombaya
 *   özgü düzeydeyse (> maxRatio) olağan sınır geçerlidir (ör. çok büyük çizimin project.json'u)
 *   keep: yalnız gereken girdiler açılır (atlanan girdiler toplam boyuta sayılmaz, girdi sayısına sayılır)
 * @returns {Record<string, Uint8Array>} prototipsiz nesne (Object.create(null)); '__proto__' adlı girdi açılmaz (Ü7: prototip
 *   kirliliği — fflate sonucu düz nesneye yazar, bu ad nesnenin prototipini değiştiriyordu)
 * @throws {Error} sınır aşılırsa (açma başlamadan / o girdiden önce)
 */
export function unzipLimited(u8, o = {}) {
  const what = o.what || t('Arşiv');
  const maxEntries = o.maxEntries ?? ZIP_LIMITS.maxEntries, maxEntry = o.maxEntryBytes ?? ZIP_LIMITS.maxEntryBytes, maxTotal = o.maxTotalBytes ?? ZIP_LIMITS.maxTotalBytes;
  let n = 0, total = 0;
  // Ü7 D-4: sonuç prototipsiz sözlük (files['constructor'] gibi aramalar kalıtılan üyeye düşmez)
  return dict(unzipSync(u8, {
    filter: (f) => {
      if (++n > maxEntries) throw new ZipLimitError(t('{what}: çok fazla girdi (> {max})', { what, max: maxEntries }));
      if (f.name.endsWith('/')) return false;
      if (isUnsafeKey(f.name)) return false; // Ü7 D-4: "__proto__" adlı girdi sonuç nesnesinin prototipini değiştiremez
      if (o.keep && !o.keep(f.name)) return false;
      const size = f.originalSize || 0;
      if (o.big && f.name === o.big.name && size > maxEntry && size <= o.big.maxBytes && size <= (f.size || 0) * o.big.maxRatio) return true;
      if (size > maxEntry) throw new ZipLimitError(t('{what}: "{name}" açılınca çok büyük ({size} MB > {max} MB)', { what, name: f.name, size: Math.ceil(size / MB), max: Math.round(maxEntry / MB) }));
      total += size;
      if (total > maxTotal) throw new ZipLimitError(t('{what}: açılmış toplam boyut sınırı aşıldı (> {max} MB)', { what, max: Math.round(maxTotal / MB) }));
      return true;
    },
  }));
}
/** Sınır aşımı (bozuk arşivden ayırt etmek için) */
export class ZipLimitError extends Error { constructor(m) { super(m); this.name = 'ZipLimitError'; } }
