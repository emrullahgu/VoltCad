// Sınırlı ZIP açma (kötü niyetli / bozuk arşive — "zip bombası" — karşı): girdi sayısı, girdi başına ve toplam açılmış
// boyut, girdiler açılmadan önce merkezi dizindeki bildirilen boyutla (originalSize) denetlenir. fflate unzipSync her
// girdiyi bildirilen boyutta sabit bir tampona açar (tampon büyütülmez), böylece bellek bildirilen boyutla sınırlıdır.
// Aynı yaklaşım: src/light/gldf.js, src/plugin-host.js. DOM'suz.
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

const MB = 1024 * 1024;
/** Varsayılan sınırlar: girdi başına 512 MB (V8 dizgi sınırına yakın), toplam 1 GB, 20000 girdi */
export const ZIP_LIMITS = Object.freeze({ maxEntries: 20000, maxEntryBytes: 512 * MB, maxTotalBytes: 1024 * MB });

/**
 * @param {Uint8Array} u8
 * @param {{what?: string, keep?: (name: string) => boolean, maxEntries?: number, maxEntryBytes?: number, maxTotalBytes?: number}} o
 *   keep: yalnız gereken girdiler açılır (atlanan girdiler toplam boyuta sayılmaz, girdi sayısına sayılır)
 * @returns {Record<string, Uint8Array>}
 * @throws {Error} sınır aşılırsa (açma başlamadan / o girdiden önce)
 */
export function unzipLimited(u8, o = {}) {
  const what = o.what || 'Arşiv';
  const maxEntries = o.maxEntries ?? ZIP_LIMITS.maxEntries, maxEntry = o.maxEntryBytes ?? ZIP_LIMITS.maxEntryBytes, maxTotal = o.maxTotalBytes ?? ZIP_LIMITS.maxTotalBytes;
  let n = 0, total = 0;
  return unzipSync(u8, {
    filter: (f) => {
      if (++n > maxEntries) throw new ZipLimitError(`${what}: çok fazla girdi (> ${maxEntries})`);
      if (f.name.endsWith('/')) return false;
      if (o.keep && !o.keep(f.name)) return false;
      const size = f.originalSize || 0;
      if (size > maxEntry) throw new ZipLimitError(`${what}: "${f.name}" açılınca çok büyük (${Math.ceil(size / MB)} MB > ${Math.round(maxEntry / MB)} MB)`);
      total += size;
      if (total > maxTotal) throw new ZipLimitError(`${what}: açılmış toplam boyut sınırı aşıldı (> ${Math.round(maxTotal / MB)} MB)`);
      return true;
    },
  });
}
/** Sınır aşımı (bozuk arşivden ayırt etmek için) */
export class ZipLimitError extends Error { constructor(m) { super(m); this.name = 'ZipLimitError'; } }
