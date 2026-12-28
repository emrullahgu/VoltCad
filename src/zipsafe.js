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

/** Girdinin bellekte tutacağı yer. fflate sıkıştırılmadan saklanan girdide bildirilen boyuta bakmaz, arşivdeki bayt sayısını kopyalar */
export const entryBytes = (f) => Math.max(f.originalSize || 0, f.compression === 0 ? f.size || 0 : 0);

/**
 * @param {Uint8Array} u8
 * @param {{what?: string, onBadCrc?: (name: string) => void, keep?: (name: string) => boolean, maxEntries?: number, maxEntryBytes?: number, maxTotalBytes?: number}} o
 *   big: {name, maxBytes, maxRatio} — yalnız bu adlı girdi maxEntryBytes'ı aşabilir ve toplama sayılmaz; sıkıştırma oranı bombaya
 *   özgü düzeydeyse (> maxRatio) olağan sınır geçerlidir (ör. çok büyük çizimin project.json'u)
 *   keep: yalnız gereken girdiler açılır (atlanan girdiler toplam boyuta sayılmaz, girdi sayısına sayılır)
 * @returns {Record<string, Uint8Array>} prototipsiz nesne (Object.create(null)); '__proto__' adlı girdi açılmaz (Ü7: prototip
 *   kirliliği — fflate sonucu düz nesneye yazar, bu ad nesnenin prototipini değiştiriyordu)
 *   Açılan iki girdinin adı aynıysa biri ötekini sessizce silerdi: bozuk sağlama gibi ele alınır (hata ya da onBadCrc).
 * @throws {Error} girdinin sağlaması tutmuyorsa (onBadCrc verilmediyse) ya da sınır aşılırsa (açma başlamadan / o girdiden önce)
 */
export function unzipLimited(u8, o = {}) {
  const what = o.what || t('Arşiv');
  const maxEntries = o.maxEntries ?? ZIP_LIMITS.maxEntries, maxEntry = o.maxEntryBytes ?? ZIP_LIMITS.maxEntryBytes, maxTotal = o.maxTotalBytes ?? ZIP_LIMITS.maxTotalBytes;
  let n = 0, total = 0;
  const crcs = centralCrcs(u8), want = new Map(); // want: açılan ad → beklenen sağlama; aynı ad yinelenirse sonuncusu (fflate ile aynı)
  // Ü7 D-4: sonuç prototipsiz sözlük (files['constructor'] gibi aramalar kalıtılan üyeye düşmez)
  const out = dict(unzipSync(u8, {
    filter: (f) => {
      if (++n > maxEntries) throw new ZipLimitError(t('{what}: çok fazla girdi (> {max})', { what, max: maxEntries }));
      if (f.name.endsWith('/')) return false;
      if (isUnsafeKey(f.name)) return false; // Ü7 D-4: "__proto__" adlı girdi sonuç nesnesinin prototipini değiştiremez
      if (o.keep && !o.keep(f.name)) return false;
      if (want.has(f.name)) {
        if (!o.onBadCrc) throw new Error(t('{what}: "{name}" adlı girdi birden çok kez var', { what, name: f.name }));
        o.onBadCrc(f.name);
      }
      want.set(f.name, crcs[n - 1]);
      const size = entryBytes(f);
      if (o.big && f.name === o.big.name && size > maxEntry && size <= o.big.maxBytes && size <= (f.size || 0) * o.big.maxRatio) return true;
      if (size > maxEntry) throw new ZipLimitError(t('{what}: "{name}" açılınca çok büyük ({size} MB > {max} MB)', { what, name: f.name, size: Math.ceil(size / MB), max: Math.round(maxEntry / MB) }));
      total += size;
      if (total > maxTotal) throw new ZipLimitError(t('{what}: açılmış toplam boyut sınırı aşıldı (> {max} MB)', { what, max: Math.round(maxTotal / MB) }));
      return true;
    },
  }));
  // fflate CRC denetlemez: bit kayması sessizce yanlış veri verirdi (r6 bozuk-dosya). Sağlaması okunamayan girdi de sağlam sayılmaz
  for (const [name, crc] of want) {
    if (crc32(out[name]) === crc) continue;
    if (!o.onBadCrc) throw new Error(t('{what}: "{name}" bozuk (sağlama toplamı tutmuyor)', { what, name }));
    o.onBadCrc(name);
  }
  return out;
}
let crcTable = null;
export function crc32(b) {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[i] = c; } }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
/** Merkezi dizindeki sağlamalar, girdi sırasıyla (fflate süzgeci aynı sırayla çağırır). Dizinin yeri fflate ile aynı biçimde bulunur; okunamayan girdiden sonrası yoktur */
function centralCrcs(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), m = [];
  let e = u8.length - 22; const min = Math.max(0, u8.length - 65557);
  while (e >= min && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < min) return m;
  let p = dv.getUint32(e + 16, true);
  if (e >= 20 && dv.getUint32(e - 20, true) === 0x07064b50) { // ZIP64: asıl dizin sonu kaydı başka yerdedir
    const z = dv.getUint32(e - 12, true);
    if (z + 56 <= u8.length && dv.getUint32(z, true) === 0x06064b50) p = dv.getUint32(z + 48, true);
  }
  while (p + 46 <= u8.length && dv.getUint32(p, true) === 0x02014b50) {
    m.push(dv.getUint32(p + 16, true));
    p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return m;
}
/** Sınır aşımı (bozuk arşivden ayırt etmek için) */
export class ZipLimitError extends Error { constructor(m) { super(m); this.name = 'ZipLimitError'; } }
