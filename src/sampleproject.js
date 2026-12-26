// Örnek proje — saf mantık (DOM yok). Arayüz: src/ext/sampleproject.js · Belge: docs/features/ornek-proje.md
import { decodeVcad, encodeVcad } from './vcadfile.js';
import { newUid } from './uid.js';

/** Sayfaya göreli yol: web'de de masaüstü paketinde de dist/ altında aynı yerdedir */
export const SAMPLE_PATH = 'ornekler/ornek-proje.vcad';

/** Dosya baytları → kendi belge kimliği olan kopya (kurtarma kaydı ve karşılaştırma iki kopyayı karıştırmasın). @returns {{data: ArrayBuffer, uid: string}} */
export function sampleCopy(buffer, lang = 'tr') {
  const { obj } = decodeVcad(new Uint8Array(buffer));
  const uid = newUid();
  const { data } = encodeVcad({ ...obj, uid, ...(lang !== 'tr' ? { docExt: { ...obj.docExt, i18n: { out: lang } } } : {}) }); // rapor dili: örnekte arayüz dili
  const u8 = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return { uid, data: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) };
}
