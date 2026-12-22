// DWG yerinde kayıt (Ü2.6) — açılışta özgün DWG baytlarını saklama kararı. Bağımlılıksız (ayrıştırma işçisi içe aktarır).
// Yalnız yerinde kaydı desteklenen sürümler için bayt kopyası tutulur; diğerlerinde yalnız sürüm (kullanıcı bildirimi için).

/** Baytları tutulan sürümler (save.js INPLACE_VERSIONS ile aynı) */
export const SOURCE_VERSIONS = ['AC1015', 'AC1024', 'AC1027', 'AC1032'];
/** Bu boyutun üstündeki dosyalarda kopya tutulmaz (bellek); yerinde kayıt yerine yedek yazıcı kullanılır */
export const SOURCE_MAX_BYTES = 128 * 1024 * 1024;

/** DWG tamponundan kaynak kaydı: {version, bytes?, size, tooBig?} (DWG değilse null) */
export function dwgSourceOf(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (u8.length < 0x100) return null;
  let v = ''; for (let i = 0; i < 6; i++) v += String.fromCharCode(u8[i]);
  if (!/^AC10\d\d$/.test(v)) return null;
  const out = { version: v, size: u8.length };
  if (!SOURCE_VERSIONS.includes(v)) return out;
  if (u8.length > SOURCE_MAX_BYTES) { out.tooBig = true; return out; }
  out.bytes = u8.slice();
  return out;
}
