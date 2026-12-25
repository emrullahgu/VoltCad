// Sınırlı açma: proje dosyasının (.vcad) JSON'unda base64 olarak duran deflate alanları (katı ağı, hesap alanı, fotometri,
// armatür ağı, senaryo), DXF tablo XDATA'sı ve PNG veri akışı zipsafe.js sınırından geçmez: 1 MB'lık metin 1 GB'a açılabilir
// ve sekmeyi çökertir. Açılmış boyut sınırı aşılınca açma o an kesilir (Error). Saf, DOM yok.
// Ayrıntı: docs/features/guvenlik-sertlestirme.md
import { Inflate, inflateSync } from 'three/examples/jsm/libs/fflate.module.js';
import { t } from './i18n.js';

const MB = 1024 * 1024;
/** Alan başına varsayılan sınırlar (açılmış bayt) */
export const INFLATE_LIMITS = Object.freeze({ mesh: 512 * MB, field: 256 * MB, photometry: 64 * MB, luminaire: 32 * MB, table: 64 * MB });
/** Akış sınırları. data: en büyük proje JSON'u (vcadfile.js BIG_JSON) ile aynı; runtime: OCCT paketi (açılmış ~22 MB) */
export const STREAM_LIMITS = Object.freeze({ data: 1536 * MB, runtime: 256 * MB });
const MAX_RATIO = 1032; // deflate'in kuramsal en büyük oranı
const CHUNK = 16384; // sıkıştırılmış parça: adım başına en çok ~17 MB açılır

/** Açılmış boyut sınırı aşıldı (bozuk veriden ayırt etmek için) */
export class InflateLimitError extends Error {
  constructor(max) { super(t('Sıkıştırılmış veri açılınca çok büyük (> {max} MB)', { max: Math.max(1, Math.round(max / MB)) })); this.name = 'InflateLimitError'; }
}
function join(parts, total) {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Ham deflate → Uint8Array; çıktı max baytı aşarsa InflateLimitError. Bozuk veride fflate hatası. */
export function inflateLimited(bytes, max) {
  if (bytes.length * MAX_RATIO <= max) return inflateSync(bytes); // aşması olanaksız: hızlı yol
  const parts = [];
  let total = 0;
  const inf = new Inflate((chunk) => {
    total += chunk.length;
    if (total > max) throw new InflateLimitError(max);
    if (chunk.length) parts.push(chunk);
  });
  for (let i = 0; i < bytes.length; i += CHUNK) inf.push(bytes.subarray(i, i + CHUNK), i + CHUNK >= bytes.length);
  return join(parts, total);
}
/** zlib sarmalı (PNG IDAT) → Uint8Array; sınır inflateLimited ile aynı */
export function unzlibLimited(z, max) {
  if (z.length < 6 || (z[0] & 15) !== 8 || (z[0] >> 4) > 7 || ((z[0] << 8) | z[1]) % 31 || z[1] & 32) throw new Error('zlib');
  return inflateLimited(z.subarray(2, -4), max);
}

/** DecompressionStream ile açma ('gzip' | 'deflate'); çıktı max baytı aşarsa akış bırakılır ve InflateLimitError */
export async function decompressLimited(bytes, format, max = STREAM_LIMITS.data, DS = globalThis.DecompressionStream) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DS(format)).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { reader.cancel().catch(() => {}); throw new InflateLimitError(max); }
    parts.push(value);
  }
  return join(parts, total);
}
