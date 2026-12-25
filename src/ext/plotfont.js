// r5-plot: çizdirme yazı tipleri. Helvetica'nın basamadığı karakterler (Kiril, Arapça, Çince…) için sistem yazı tipi seçimi;
// PUBLISH (src/ext/publish.js) ve pdf.js plotPdf / plotPdfMulti / plotPage (EXT.autoPlotFont) ortak kullanır. Ağ erişimi yok.
import { registry as EXT } from '../ext-api.js';
import { t } from '../i18n.js';
import { parseTTF, EmbeddedFont } from '../ttf.js';
import { jobChars, missingOf, pickFonts, imageFromDataUrl } from '../plot/publish.js';
import { fallbackFonts } from '../plot/basefont.js';
import { SvgFont } from '../plot/svgfont.js';

const desk = () => (typeof window !== 'undefined' && window.desktop ? window.desktop : null);
export const FONT_PREF = 'vc.publish.font';
const EXTRA_FONTS = 60;
let auto = []; // oturumda otomatik seçilenler [{font, label}]
const NONE = new Set(); // hiçbir sistem yazı tipinde bulunmayan karakterler: her çizdirmede bütün dosyalar yeniden okunmasın
export const resetAutoFont = () => { auto = []; NONE.clear(); };

/** Masaüstü: sistem yazı tipleri listesi (öncelikli önde) */
export async function systemFonts() {
  const dk = desk();
  if (!dk?.call) return [];
  try { return (await dk.call('fonts', 'list', null)) || []; } catch { return []; }
}
export function fontFromBytes(bytes, label) {
  const f = parseTTF(bytes);
  if (!f.embeddable) throw new Error(t('{name} yazı tipinin lisansı PDF\'e gömmeye izin vermiyor', { name: f.family || label }));
  return { font: f, label: `${f.family || label}` };
}
export async function readSystemFont(entry) {
  const r = await desk().call('fonts', 'read', { id: entry.id });
  if (!r?.bytes) throw new Error(t('Yazı tipi okunamadı: {name}', { name: entry.name }));
  return fontFromBytes(r.bytes, entry.name);
}
/**
 * Otomatik seçim: çizimdeki Latin dışı karakterleri (needed) kapsayan ilk yazı tipi; tek yazı tipi yetmiyorsa kalanlar için
 * başkaları da eklenir. Sıra: kullanıcı tercihi, geniş kapsamlı bilinen dosyalar, diğerleri. needed boşsa ilk gömülebilir.
 * @returns {Promise<{font, label}[]>}
 */
export async function autoFonts(needed) {
  const none = [...needed].filter((ch) => NONE.has(ch));
  if (none.length) { needed = new Set([...needed].filter((ch) => !NONE.has(ch))); if (!needed.size && auto.length) return auto; }
  if (auto.length && !missingOf(auto.map((x) => x.font), needed).length) return auto;
  const list = await systemFonts();
  let pref = null;
  try { pref = localStorage.getItem(FONT_PREF); } catch { /* yok */ }
  const isPref = (x) => `sys:${x.file}` === pref;
  const rest = list.filter((x) => !isPref(x));
  const got = await pickFonts([...list.filter(isPref), ...rest.filter((x) => x.rank < 100), ...(needed.size ? rest.filter((x) => !(x.rank < 100)).slice(0, EXTRA_FONTS) : [])], needed, readSystemFont);
  if (list.length) for (const ch of got.uncovered || []) NONE.add(ch);
  if (got.length) auto = got;
  return got;
}
/** Seçilen yazı tipleri → pdf.js o.font (bir iş için yeni gömme kümeleri) */
export const embedAll = (list) => list.map((x, i) => new EmbeddedFont(x.font, i ? `FU${i}` : 'FU'));

/**
 * pdf.js çağırır: sayfalarda o.font verilmemişse. svg: önizleme / SVG / sistem yazıcısı.
 * @returns {Promise<{fonts: object[] | null, missing: string}>}  missing: "?" basılacak karakterler
 */
export async function autoPlotFont(pages, { svg = false } = {}) {
  const needed = jobChars(pages);
  if (!needed.size) return { fonts: null, missing: '' };
  let list = [];
  try { list = await autoFonts(needed); } catch (err) { console.warn('Çizdirme yazı tipi', err); }
  if (svg) return { fonts: [new SvgFont(list.map((x) => x.font))], missing: '' };
  // sistem yazı tiplerinde olmayanlar (web'de hepsi): gömülü Liberation, sonra tuval; yalnız SHX glifiyle basılanlar aranabilirlik içindir
  const more = await fallbackFonts(missingOf(list.map((x) => x.font), needed)), fonts = [...(list.length ? embedAll(list) : []), ...more.fonts];
  return { fonts: fonts.length ? fonts : null, missing: more.missing.filter((ch) => !needed.drawn?.has(ch)).join('') };
}
EXT.autoPlotFont = autoPlotFont;

/** Altlık resim (data: / blob:) → {w, h, rgb | rgba | jpeg}. PLOT, önizleme, PUBLISH, proje paketi ve görüntüleyici çıktısı kullanır */
export async function resolveImage(src) {
  const direct = imageFromDataUrl(src);
  if (direct) return direct;
  if (typeof Image === 'undefined' || typeof document === 'undefined') return null;
  if (!/^(data:image\/|blob:)/i.test(String(src))) return null; // yalnız yerel kaynak (ağdan görüntü çekilmez)
  const img = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  if (!img?.naturalWidth) return null;
  const k = Math.min(1, 4096 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return { w, h, rgba: new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer) };
}
EXT.resolvePlotImage = resolveImage;
