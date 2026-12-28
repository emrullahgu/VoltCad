/**
 * Dış referans (XREF) bloğu mu ya da olabilir mi. Kesin: oturumda eklenen (_xref), BLOCK_RECORD bayrağı 4 (xref) / 8 (overlay),
 * "xref|ad" bağımlı adı. Olası: dosyadan okunmuş (handle var), bayrağı bilinmeyen (eski ayrıştırıcı / eski .vcad) ve içi boş blok —
 * çözümlenmemiş XREF tam böyle görünür; AutoCAD AUDIT / PURGE XREF eklemelerini ve tanımlarını silmez, biz de dokunmayız.
 */
export const isXrefBlock = (b) => !!(b && (b._xref || (b.flags & 12) || String(b.name || '').includes('|')
  || (b.flags === undefined && b.handle != null && !(b.entities || []).length && !/^\*/.test(String(b.name || '')))));
