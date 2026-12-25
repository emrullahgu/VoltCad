// PDF temel yazı tipleri (F1 düz, F3 kalın, F2 simge): Helvetica / Symbol görüntüleyicinin yedeğine bırakılmaz, kullanılan karakterler
// Liberation Sans alt kümesi olarak gömülür (bazı görüntüleyicilerin yedeğinde "İ" yok). İçerik akışının kodlaması değişmez: cp1254 baytları
// ve Symbol kodları. Liberation Sans 2.1.5, genişlikleri Helvetica ile aynı; lisans SIL OFL 1.1, belgeye gömülebilir (public/legal/LICENSE_LIBERATION.txt).
import { parseTTF, EmbeddedFont } from '../ttf.js';
import { canvasFonts } from './canvasfont.js';

const URLS = { regular: new URL('./fonts/LiberationSans-Regular.ttf', import.meta.url), bold: new URL('./fonts/LiberationSans-Bold.ttf', import.meta.url) };
async function bytesOf(url) {
  const fs = globalThis.process?.getBuiltinModule?.('node:fs'); // Node (sınama, komut satırı)
  if (fs && url.protocol === 'file:') return new Uint8Array(fs.readFileSync(url));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return new Uint8Array(await r.arrayBuffer());
}
let loading = null;
/** Liberation 2'de U+2011 (bölünmez tire) yoktur: tire glifi basılır, kopyalanan metin U+2011 kalır */
const parse = (b) => { const f = parseTTF(b); if (!f.gid(0x2011)) f.cmap.set(0x2011, f.gid(0x2010) || f.gid('-')); return f; };
/** {regular, bold} ya da null (dosya okunamadı: çıktı eskisi gibi gömülmemiş Helvetica ile yazılır, sonraki çıktıda yeniden denenir) */
export function baseFonts() {
  loading ||= Promise.all([bytesOf(URLS.regular), bytesOf(URLS.bold)]).then(([a, b]) => ({ regular: parse(a), bold: parse(b) }))
    .catch((err) => { console.warn('PDF temel yazı tipi okunamadı', err); loading = null; return null; });
  return loading;
}
/** Sınama: yükleyicinin yerine geçer (null: gerçek dosyalar) */
export const setBaseFonts = (p) => { loading = p; };

const RUN = /\/(F[123]) -?[\d.]+ Tf \(((?:\\[\s\S]|[^\\)])*)\) Tj/g;
/** İçerik akışında F1 / F2 / F3 ile basılan bayt kodları: {F1: Set, F2: Set, F3: Set}. Tanınmayan yazım varsa null (bütün kodlar gömülür) */
export function scanBase(content) {
  const use = { F1: new Set(), F2: new Set(), F3: new Set() };
  let runs = 0;
  for (const [, f, s] of content.matchAll(RUN)) {
    runs++;
    for (const [, oct, ch, one] of s.matchAll(/\\([0-7]{3})|\\([\s\S])|([\s\S])/g)) use[f].add(oct ? parseInt(oct, 8) : (ch ?? one).charCodeAt(0));
  }
  return runs === (content.match(/\/F[123] -?[\d.]+ Tf/g) || []).length ? use : null;
}
const merge = (pages, f, all) => { const s = new Set(); for (const p of pages) for (const c of p.baseUse ? p.baseUse[f] : all) s.add(c); return s; };
const hex = (u) => u.toString(16).toUpperCase().padStart(4, '0');

/**
 * buildPdf opts.base: {F1?, F2?, F3?} — yalnız kullanılanlar. enc: {TR, W1252, SYM} (pdf.js PDF_ENC).
 * Her kayıt: {baseFont, first, last, widths, differences, descriptor, fontFile, toUnicode}
 */
export async function baseFontParts(pages, enc, deflate) {
  const lib = await baseFonts();
  if (!lib) return null;
  const latin = new Map(), sym = new Map();
  for (let c = 0x20; c < 0x100; c++) if (c < 0x7f || c >= 0xa0) latin.set(c, String.fromCharCode(c));
  for (const [ch, c] of Object.entries(enc.W1252)) if (c >= 0x80) latin.set(c, ch);
  for (const [ch, c] of Object.entries(enc.TR)) latin.set(c, ch);
  for (const [ch, c] of Object.entries(enc.SYM)) sym.set(c, ch);
  const out = {};
  for (const [res, font, map] of [['F1', lib.regular, latin], ['F2', lib.regular, sym], ['F3', lib.bold, latin]]) {
    const codes = [...merge(pages, res, map.keys())].filter((c) => map.has(c)).sort((a, b) => a - b);
    if (!codes.length) continue;
    const glyph = (c) => (font.gid(map.get(c)) ? map.get(c) : '?');
    const E = new EmbeddedFont(font, res);
    E.encode(codes.map(glyph).join(''));
    const p = await E.pdfParts(deflate), k = 1000 / font.unitsPerEm, first = codes[0], last = codes.at(-1), has = new Set(codes);
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n${
      Array.from({ length: Math.ceil(codes.length / 100) }, (_, i) => codes.slice(i * 100, i * 100 + 100)).map((b) => `${b.length} beginbfchar\n${b.map((c) => `<${hex(c).slice(2)}> <${hex(map.get(c).codePointAt(0))}>`).join('\n')}\nendbfchar`).join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    const tu = await deflate(new TextEncoder().encode(cmap));
    out[res] = {
      baseFont: p.baseFont, first, last, descriptor: p.descriptor, fontFile: p.fontFile, toUnicode: { data: tu.data, filter: tu.filter },
      widths: Array.from({ length: last - first + 1 }, (_, i) => (has.has(first + i) ? Math.round(font.advance(font.gid(glyph(first + i))) * k) : 0)),
      differences: res === 'F2' ? codes.map((c) => `${c} /uni${hex(glyph(c).codePointAt(0))}`).join(' ') : null,
    };
  }
  return out;
}

/** Sistem yazı tiplerinde bulunmayan karakterler için ek yazı tipleri: önce Liberation (Kiril, Yunan), sonra tuvalde çizilen Type 3 (web: Arapça, Çince…) */
export async function fallbackFonts(missing) {
  const out = [];
  let left = [...missing];
  const lib = left.length ? await baseFonts() : null;
  if (lib && left.some((ch) => lib.regular.gid(ch))) { out.push(new EmbeddedFont(lib.regular, 'FL')); left = left.filter((ch) => !lib.regular.gid(ch)); }
  if (left.length) { const c = canvasFonts(left, 'FC'); out.push(...c.fonts); left = c.missing; }
  return { fonts: out, missing: left };
}
