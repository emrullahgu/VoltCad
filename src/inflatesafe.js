// Sınırlı deflate açma: proje dosyasının (.vcad) JSON'unda base64 olarak duran sıkıştırılmış alanlar (katı ağı, hesap alanı,
// fotometri, armatür ağı, senaryo) zipsafe.js sınırından geçmez; bir kaç MB'lık metin gigabaytlara açılabilir ve sekmeyi
// çökertir. Açılmış boyut sınırı aşılınca Error. Saf, DOM yok. Ayrıntı: docs/features/guvenlik-sertlestirme.md
import { Inflate, inflateSync } from 'three/examples/jsm/libs/fflate.module.js';

const MB = 1024 * 1024;
/** Alan başına varsayılan sınırlar (açılmış bayt) */
export const INFLATE_LIMITS = Object.freeze({ mesh: 512 * MB, field: 256 * MB, photometry: 64 * MB, luminaire: 32 * MB });
const MAX_RATIO = 1032; // deflate'in kuramsal en büyük oranı
const CHUNK = 16384; // sıkıştırılmış parça: adım başına en çok ~17 MB açılır

/** Ham deflate → Uint8Array; çıktı max baytı aşarsa Error('inflate-limit'). Bozuk veride fflate hatası. */
export function inflateLimited(bytes, max) {
  if (bytes.length * MAX_RATIO <= max) return inflateSync(bytes); // aşması olanaksız: hızlı yol
  const parts = [];
  let total = 0, done = false;
  const inf = new Inflate((chunk, final) => {
    total += chunk.length;
    if (total > max) throw new Error('inflate-limit');
    if (chunk.length) parts.push(chunk);
    done = done || final;
  });
  for (let i = 0; i < bytes.length && !done; i += CHUNK) inf.push(bytes.subarray(i, i + CHUNK), i + CHUNK >= bytes.length);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
