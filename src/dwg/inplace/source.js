// DWG yerinde kayıt (Ü2.6) — açılışta özgün DWG baytlarını saklama kararı ve sürüm desteği. Hafif modül (ayrıştırma işçisi ve
// arayüz içe aktarır; yazma motorunu yüklemez).
// Yalnız yerinde kaydı desteklenen sürümler için bayt kopyası tutulur; diğerlerinde yalnız sürüm (kullanıcı bildirimi için).

import { N_, interpolate } from '../../i18n.js';

/** Damga alanı (audit.js): DWG kaydında yerinde yazıcının üretemediği özellik bulunan varlık; değer: özellik adları */
export const RAW_KEY = '_dwgRaw';

/** Sürüm etiketleri */
export const VERSION_LABELS = { AC1012: 'R13', AC1014: 'R14', AC1015: 'R2000', AC1018: 'R2004', AC1021: 'R2007', AC1024: 'R2010', AC1027: 'R2013', AC1032: 'R2018' };
/** Yerinde kayıt desteklenen sürümler (üretim) */
export const INPLACE_VERSIONS = ['AC1015', 'AC1024', 'AC1027', 'AC1032'];
/** Örnek dosyayla sınanmış sürümler; diğerleri kod düzeyinde destekli, örnek dosya yok */
export const INPLACE_TESTED = ['AC1015', 'AC1032'];
/** Baytları tutulan sürümler */
export const SOURCE_VERSIONS = INPLACE_VERSIONS;

/** Sürüm desteği: {ok, version, label, tested?, reason?} (sürüm dizgisi ya da DWG baytları) */
export function inplaceSupport(versionOrBytes) {
  let v = versionOrBytes;
  if (typeof v !== 'string') { v = ''; for (let i = 0; i < 6 && i < (versionOrBytes?.length || 0); i++) v += String.fromCharCode(versionOrBytes[i]); }
  const label = VERSION_LABELS[v] || v;
  if (INPLACE_VERSIONS.includes(v)) return { ok: true, version: v, label, tested: INPLACE_TESTED.includes(v) };
  const reason = v === 'AC1021' ? N_('R2007 (AC1021) dosya yapısı desteklenmiyor')
    : v === 'AC1018' ? N_('R2004 (AC1018) nesne biçimi için yerinde kayıt yok')
      : (v === 'AC1012' || v === 'AC1014') ? N_('R13/R14 için yerinde kayıt yok')
        : interpolate(N_('Tanınmayan DWG sürümü: {version}'), { version: v });
  return { ok: false, version: v, label, reason };
}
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
