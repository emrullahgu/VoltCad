// Ü2.2 OLE önizleme — PDF çıktısı yardımcıları: 'img' ilkelinin veri URL'sinden PDF görüntü XObject'i ve gri ton rengi.
// Desteklenen veri URL'leri: data:image/bmp (src/ole/preview.js imageSrc üretir; her BMP türü parseDib ile) ve
// data:image/jpeg (3 bileşenli JPEG olduğu gibi DCTDecode). PNG çözücü yok: PNG önizleme PDF'te atlanır (ekranda görünür).
import { parseDib } from './dib.js';
import { jpegInfo } from './preview.js';

const fromBase64 = (b64) => { const s = atob(b64); const u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; };

/**
 * @param {string} src veri URL'si
 * @param {string} name XObject adı (ör. Im0)
 * @param {object} [o]
 * @param {boolean} [o.mono] siyah-beyaz: BMP tek bileşenli gri (DeviceGray, gray: true) olur; JPEG renkli kalır, çağıran
 *   desatüre örtüyle griye indirir (u2-2-ole-onizleme-fix)
 * @returns {{name:string, w:number, h:number, data:Uint8Array, filter:string, gray?:boolean}|null} buildPdf pages[i].images öğesi (filter: '' ya da 'DCT')
 */
export function pdfImageOf(src, name, { mono = false } = {}) {
  try {
    const m = /^data:image\/(bmp|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(src ?? ''));
    if (!m) return null;
    const bytes = fromBase64(m[2]);
    if (m[1] === 'jpeg') {
      const i = jpegInfo(bytes);
      return i && i.comps === 3 && i.w > 0 && i.h > 0 ? { name, w: i.w, h: i.h, data: bytes, filter: 'DCT' } : null;
    }
    if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
    const img = parseDib(bytes.subarray(14));
    if (!img) return null;
    if (!mono) return { name, w: img.w, h: img.h, data: img.rgb, filter: '' };
    const g = new Uint8Array(img.w * img.h), c = img.rgb;
    for (let i = 0, j = 0; i < g.length; i++, j += 3) g[i] = Math.round(0.299 * c[j] + 0.587 * c[j + 1] + 0.114 * c[j + 2]);
    return { name, w: img.w, h: img.h, data: g, filter: '', gray: true };
  } catch { return null; }
}

/** '#rrggbb' → aynı parlaklıkta gri (siyah-beyaz çizdirme) */
export function grayOf(hex) {
  const v = parseInt(String(hex).slice(1, 7), 16);
  if (!Number.isFinite(v)) return '#000000';
  const y = Math.round(0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255));
  const h = y.toString(16).padStart(2, '0');
  return `#${h}${h}${h}`;
}
