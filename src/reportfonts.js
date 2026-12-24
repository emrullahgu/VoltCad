// Rapor PDF'leri için sistem yazı tipi seçimi — saf mantık, DOM yok (kabuk: src/ext/reportfont.js, düzen: src/pdftext.js).
import { parseTTF } from './ttf.js';
import { isWide, hasRtl } from './pdftext.js';

// Helvetica ile aynı ölçüdeki yüzler önde: rapordaki Latin metinle birlikte tek yazı tipi gibi görünür
const LATIN = ['arial.ttf', 'LiberationSans-Regular.ttf', 'segoeui.ttf', 'tahoma.ttf', 'DejaVuSans.ttf', 'NotoSans-Regular.ttf', 'FreeSans.ttf', 'arialuni.ttf', 'Arial Unicode.ttf'];
// Aynı Han karakteri dile göre farklı çizilir: belge dilinin yazı tipi önde
const CJK = {
  ja: ['YuGothR.ttc', 'meiryo.ttc', 'msgothic.ttc'], ko: ['malgun.ttf', 'gulim.ttc'], zh: ['msyh.ttc', 'simsun.ttc', 'simhei.ttf'],
  any: ['msyh.ttc', 'YuGothR.ttc', 'malgun.ttf', 'arialuni.ttf', 'Arial Unicode.ttf', 'NotoSansCJK-Regular.ttc', 'msjh.ttc', 'simsun.ttc', 'meiryo.ttc', 'msgothic.ttc', 'DroidSansFallbackFull.ttf', 'wqy-microhei.ttc'],
};

/** Aday sırası: gereken karakterlerin yazısına ve belge diline göre */
export function orderFonts(list, needed, lang = '') {
  const wide = [...needed].some((ch) => isWide(ch.codePointAt(0)));
  const latin = [...needed].some((ch) => !isWide(ch.codePointAt(0)) || hasRtl(ch));
  const pref = [...(latin ? LATIN : []), ...(wide ? [...(CJK[String(lang).slice(0, 2)] || []), ...CJK.any] : [])].map((x) => x.toLowerCase());
  const rank = (f) => { const i = pref.indexOf(String(f.file).toLowerCase()); return i >= 0 ? i : 1000 + (f.rank ?? 100); };
  return [...(list || [])].sort((a, b) => rank(a) - rank(b));
}

/**
 * Gereken karakterleri kapsayana dek en çok max yazı tipi seçer; yalnız yeni karakter kapsayan ve lisansı gömmeye izin
 * veren yazı tipleri alınır.
 * @param {object[]} list  desktop fonts.list kayıtları  @param {Set<string>} needed
 * @param {(entry) => Promise<Uint8Array | null>} read
 * @returns {Promise<{fonts: object[], missing: string[]}>}
 */
export async function chooseFonts(list, needed, read, { lang = '', max = 4, tries = 80, first = [] } = {}) {
  const left = new Set(needed), fonts = [];
  const take = (f) => { let hit = 0; for (const ch of [...left]) if (f.gid(ch)) { left.delete(ch); hit++; } if (hit) fonts.push(f); };
  for (const f of first) if (left.size && f?.embeddable) take(f);
  for (const e of orderFonts(list, needed, lang).slice(0, tries)) {
    if (!left.size || fonts.length >= max) break;
    let f = null;
    try { const b = await read(e); f = b ? parseTTF(b) : null; } catch { f = null; }
    if (f?.embeddable) take(f);
  }
  return { fonts, missing: [...left] };
}
