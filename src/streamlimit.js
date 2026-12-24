// Sınırlı akışla açma (gzip / deflate): sürüm geçmişi, şifreli bulut zarfı ve seçilen OCCT paketi. Saf, bağımlılıksız.
// Ayrıntı: docs/features/guvenlik-sertlestirme.md
const MB = 1024 * 1024;
/** data: proje arşivinin toplam sınırıyla aynı (zipsafe.js); runtime: OCCT paketi (açılmış ~22 MB) */
export const STREAM_LIMITS = Object.freeze({ data: 1024 * MB, runtime: 256 * MB });

/** DecompressionStream ile açma ('gzip' | 'deflate'); çıktı max baytı aşarsa akış bırakılır ve Error('inflate-limit') */
export async function decompressLimited(bytes, format, max = STREAM_LIMITS.data, DS = globalThis.DecompressionStream) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DS(format)).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { reader.cancel().catch(() => {}); throw new Error('inflate-limit'); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
