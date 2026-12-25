// DXF 2007+ (AC1021…) UTF-8 metni LibreDWG'ye verilmeden önce ASCII'ye çevrilir. libredwg-web'in DXF okuyucusu bu sürümlerde de metni
// $DWGCODEPAGE kod sayfasıyla çözer: "ŞALT" → "Å\x9EALT" olurdu. \U+XXXX kaçışı her sürümde doğru okunur. Saf JS, DOM yok.
const HEX = Array.from('0123456789ABCDEF', (c) => c.charCodeAt(0));

/** Geçerli UTF-8 dizisi → kod noktası ve uzunluğu; geçersizse null (bayt olduğu gibi kalır) */
function readSeq(u, i) {
  const a = u[i];
  let n = 0, cp = 0;
  if (a >= 0xc2 && a < 0xe0) { n = 2; cp = a & 0x1f; } else if (a >= 0xe0 && a < 0xf0) { n = 3; cp = a & 0x0f; } else if (a >= 0xf0 && a < 0xf5) { n = 4; cp = a & 0x07; } else return null;
  if (i + n > u.length) return null;
  for (let k = 1; k < n; k++) { const b = u[i + k]; if ((b & 0xc0) !== 0x80) return null; cp = (cp << 6) | (b & 0x3f); }
  return (n === 3 && cp < 0x800) || (n === 4 && (cp < 0x10000 || cp > 0x10ffff)) || (cp >= 0xd800 && cp < 0xe000) ? null : { cp, n };
}

/** İçerik UTF-8 mi: ASCII dışı baytların çoğu geçerli dizi. Tek tük bozuk bayt (ortasından kesilmiş harf) bütün yazıları yanlış çözdürmesin */
export function isUtf8(u) {
  let good = 0, bad = 0;
  for (let i = 0; i < u.length; i++) { if (u[i] < 0x80) continue; const s = readSeq(u, i); if (s) { good++; i += s.n - 1; } else bad++; }
  return good > bad;
}

/** UTF-8 baytları → \U+XXXX kaçışlı baytlar. ASCII dışı karakter yoksa aynı dizi döner */
export function utf8ToEscapes(u) {
  let extra = 0, any = false;
  for (let i = 0; i < u.length; i++) {
    if (u[i] < 0x80) continue;
    const s = readSeq(u, i); if (!s) continue;
    any = true; extra += (s.cp > 0xffff ? 14 : 7) - s.n; i += s.n - 1;
  }
  if (!any) return u;
  const o = new Uint8Array(u.length + extra);
  let p = 0;
  const put = (v) => { o[p++] = 0x5c; o[p++] = 0x55; o[p++] = 0x2b; for (let b = 12; b >= 0; b -= 4) o[p++] = HEX[(v >> b) & 15]; };
  for (let i = 0; i < u.length; i++) {
    const s = u[i] < 0x80 ? null : readSeq(u, i);
    if (!s) { o[p++] = u[i]; continue; }
    if (s.cp > 0xffff) { const v = s.cp - 0x10000; put(0xd800 | (v >> 10)); put(0xdc00 | (v & 0x3ff)); } else put(s.cp);
    i += s.n - 1;
  }
  return o;
}

/**
 * Başındaki UTF-8 imzası (BOM; Not Defteri'nde kaydedilmiş dosya) atılmış DXF. İmza içeriğin UTF-8 olduğunu söyler: R2007 öncesinde metin $DWGCODEPAGE ile
 * çözüleceğinden \U+XXXX yazılır. LibreDWG imzalı ilk satırı tanımayıp hiçbir nesneyi okumuyordu. İmza yoksa aynı tampon.
 */
export function dropBom(buffer) {
  const u = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (u[0] !== 0xef || u[1] !== 0xbb || u[2] !== 0xbf) return buffer;
  const b = u.subarray(3), o = dxfVersionOf(b) >= 'AC1021' ? b : utf8ToEscapes(b);
  return o.slice();
}
const headText = (u, n) => { let s = ''; for (let i = 0; i < n && i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
const dxfVersionOf = (u) => /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(headText(u, 8192))?.[1] || '';

/** DXF tamponu LibreDWG için: sürüm AC1021 ve sonrasıysa (UTF-8) kaçışlı kopya, değilse aynı tampon */
export function dxfForLibredwg(buffer) {
  const u = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let head = ''; for (let i = 0, n = Math.min(u.length, 8192); i < n; i++) head += String.fromCharCode(u[i]);
  if (head.startsWith('AutoCAD Binary DXF') || !((/\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] || '') >= 'AC1021')) return buffer;
  if (u[0] === 0xef && u[1] === 0xbb && u[2] === 0xbf) return utf8ToEscapes(u.subarray(3)); // BOM
  return utf8ToEscapes(u);
}
