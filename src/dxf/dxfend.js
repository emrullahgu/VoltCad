// DXF dosyasının sonu yerinde mi: yarım inmiş / yarım kopyalanmış dosya. Saf modül, işçide çalışır.
// LibreDWG ortasından kesilmiş DXF'i hata vermeden okur; kesim yerinden sonraki nesneler sessizce eksik kalırdı.
// Her DXF "0 / EOF" çiftiyle biter (Autodesk DXF başvurusu); bu çift yoksa dosya eksiktir.
const CHUNK = 65536;
const latin = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 4096) s += String.fromCharCode.apply(null, u8.subarray(i, i + 4096)); return s; };

/** @param {ArrayBuffer|Uint8Array} buf DXF baytları (metin ya da ikili) → "0 / EOF" çifti yoksa true */
export function dxfTruncated(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const re = latin(u8.subarray(0, 18)) === 'AutoCAD Binary DXF' ? /\0\0EOF\0/ : /(?:^|[\r\n])[ \t]*0[ \t]*(?:\r\n|\r|\n)[ \t]*EOF[ \t]*(?:[\r\n\x1a\0]|$)/;
  // ikili: ENDSEC\0 + kod 0 + EOF\0; tek sıfır yetmez (içeriği "EOF" olan yazının kodu 1 = 01 00)
  // sondan başa: EOF'tan sonra boş satır, Ctrl-Z ya da artık bayt olabilir; parçalar 64 bayt örtüşür
  for (let end = u8.length; end > 0; end -= CHUNK) {
    if (re.test(latin(u8.subarray(Math.max(0, end - CHUNK - 64), end)))) return false;
  }
  return true;
}
