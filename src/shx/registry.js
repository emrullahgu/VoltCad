// SHX yazı tipi kaydı, çözümleme (FONTALT / yazı tipi eşleme), karakter → şekil kodu eşlemesi ve yazı dizilimi.
// Saf mantık, DOM yok (Path2D üretimi çizicide). Ayrıntı: docs/features/shx-fonts.md
//
// Çözümleme sırası (style yazı tipi dosyası, ör. "romans.shx"):
//   1) kullanıcının yüklediği SHX (aynı taban ad)          via 'file'
//   2) kullanıcı eşlemesi (eksik yazı tipi diyaloğu)        via 'map'   (hedef: yüklü SHX ya da '*builtin')
//   3) FONTALT (yüklüyse)                                   via 'alt'
//   4) yerleşik tek çizgili yazı tipi                       via 'builtin'
// Büyük yazı tipi (bigfont) için 1–2 uygulanır; bulunamazsa çift baytlı karakterler ana yazı tipinden / yerleşikten çizilir.
// TrueType stilleri için eşleme: dosya adı (ör. "opensans-light.ttf") → CSS aile adı (ttf eşlemesi).
import { parseShx, decodeShape } from './parse.js';
import { BUILTIN_FONT } from './builtin.js';

export const BUILTIN_KEY = '*builtin';
const fonts = new Map(); // taban ad (küçük harf, uzantısız) → yazı tipi nesnesi
const meta = new Map();  // taban ad → {file, size, source}
let fontAlt = 'simplex.shx';
let fontMap = { shx: {}, ttf: {} };
let enabled = true;
let version = 1;
const listeners = new Set();

const bump = () => { version++; layoutCache.clear(); setCache.clear(); for (const fn of listeners) { try { fn(version); } catch { /* dinleyici hatası */ } } };
/** Değişiklik dinleyicisi (yazı tipi yüklendi, eşleme / FONTALT değişti); kaldırma işlevi döner */
export function onShxChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const shxVersion = () => version;

/** "C:\\Fonts\\RomanS.SHX" → "romans" (SHX için uzantı atılır; uzantısız ad SHX sayılır) */
export function shxKey(file) {
  const b = String(file || '').trim().toLowerCase().split(/[\\/]/).pop();
  return b.replace(/\.shx$/, '');
}
/** TrueType eşleme anahtarı: küçük harf dosya adı (uzantılı) */
export const ttfKey = (file) => String(file || '').trim().toLowerCase().split(/[\\/]/).pop();

/** SHX baytlarını ayrıştırıp kaydeder; ad dosya adıdır. Dönüş: yazı tipi nesnesi (hatalıysa ShxError fırlar) */
export function registerShx(file, bytes, source = 'user') {
  const font = parseShx(bytes);
  const key = shxKey(file);
  if (!key) throw new Error('empty font name');
  font.file = key + '.shx';
  fonts.set(key, font);
  meta.set(key, { file: font.file, size: bytes.byteLength ?? bytes.length, source, kind: font.kind, name: font.name, shapes: font.defs.size });
  bump();
  return font;
}
export function unregisterShx(file) { const k = shxKey(file); if (fonts.delete(k)) { meta.delete(k); bump(); return true; } return false; }
export const loadedShx = () => [...meta.values()].sort((a, b) => a.file.localeCompare(b.file));
export const hasShx = (file) => fonts.has(shxKey(file));
export const getShx = (file) => fonts.get(shxKey(file)) || null;

export function setFontAlt(v) { const s = String(v ?? '').trim(); if (s !== fontAlt) { fontAlt = s; bump(); } }
export const getFontAlt = () => fontAlt;
/** Yazı tipi eşlemesi: {shx: {kaynak: hedef}, ttf: {dosya: aile}} — anahtarlar normalleştirilir */
export function setFontMap(m) {
  const out = { shx: {}, ttf: {} };
  for (const [k, v] of Object.entries(m?.shx || {})) { const a = shxKey(k), b = v === BUILTIN_KEY ? v : shxKey(v); if (a && b && a !== b) out.shx[a] = b; }
  for (const [k, v] of Object.entries(m?.ttf || {})) { const a = ttfKey(k), b = String(v || '').trim(); if (a && b) out.ttf[a] = b.slice(0, 120); }
  if (JSON.stringify(out) !== JSON.stringify(fontMap)) { fontMap = out; bump(); }
  return out;
}
export const getFontMap = () => ({ shx: { ...fontMap.shx }, ttf: { ...fontMap.ttf } });
/** Tek çizgili SHX çizimi açık mı (kapalıysa çizici eski TrueType yaklaşımını kullanır) */
export function setShxEnabled(v) { const b = !!v; if (b !== enabled) { enabled = b; bump(); } }
export const shxEnabled = () => enabled;

/** Stil yazı tipi dosyası → {font, via, key} (her zaman bir yazı tipi döner; en son yerleşik) */
export function resolveShx(file) {
  const key = shxKey(file);
  if (fonts.has(key)) return { font: fonts.get(key), via: 'file', key };
  const m = fontMap.shx[key];
  if (m === BUILTIN_KEY) return { font: BUILTIN_FONT, via: 'map', key: BUILTIN_KEY };
  if (m && fonts.has(m)) return { font: fonts.get(m), via: 'map', key: m };
  const alt = shxKey(fontAlt);
  if (alt && fonts.has(alt)) return { font: fonts.get(alt), via: 'alt', key: alt };
  return { font: BUILTIN_FONT, via: 'builtin', key: BUILTIN_KEY };
}
/** Büyük yazı tipi → yazı tipi nesnesi ya da null (yalnız yüklü dosya ya da eşleme) */
export function resolveBigfont(file) {
  const key = shxKey(file);
  if (!key) return null;
  if (fonts.has(key)) return fonts.get(key);
  const m = fontMap.shx[key];
  return m && m !== BUILTIN_KEY && fonts.has(m) ? fonts.get(m) : null;
}
/** TrueType dosyası için kullanıcı eşlemesi (CSS aile adı) ya da null */
export const mappedTtf = (file) => fontMap.ttf[ttfKey(file)] || null;

// ---------------- karakter → şekil kodu ----------------

const decoders = new Map();
function decoderFor(cp) {
  if (!decoders.has(cp)) { let d = null; try { d = new TextDecoder(cp, { fatal: true }); } catch { d = null; } decoders.set(cp, d); }
  return decoders.get(cp);
}
const sbcsMaps = new Map();
/** Tek baytlı kod sayfası ters eşlemesi: karakter → bayt (128–255) */
function sbcsMap(cp) {
  let m = sbcsMaps.get(cp);
  if (m) return m;
  m = new Map();
  const d = decoderFor(cp);
  if (d) for (let b = 128; b < 256; b++) { try { const c = d.decode(Uint8Array.of(b)); if (c.length === 1 && !m.has(c)) m.set(c, b); } catch { /* tanımsız bayt */ } }
  sbcsMaps.set(cp, m);
  return m;
}
/** Büyük yazı tipi kod sayfası tahmini (ad ipuçları; bilinmiyorsa GBK) */
export function bigfontCodepage(font) {
  const n = `${font?.file || ''} ${font?.name || ''}`.toLowerCase();
  if (/big5|chinese?t|cht|tw/.test(n)) return 'big5';
  if (/jis|extfont|@extfont|japan|jpn/.test(n)) return 'shift_jis';
  if (/whg|hangul|kor|ksc/.test(n)) return 'euc-kr';
  return 'gbk';
}
/** Büyük yazı tipindeki çift baytlı kodlar → Unicode karakter eşlemesi (tembel) */
function bigUniMap(font) {
  if (font._uni) return font._uni;
  const m = new Map();
  const d = decoderFor(font.codepage || bigfontCodepage(font));
  if (d) for (const code of font.defs.keys()) {
    if (code < 256) continue;
    try { const c = d.decode(Uint8Array.of(code >> 8, code & 255)); if (c.length === 1 && !m.has(c)) m.set(c, code); } catch { /* geçersiz */ }
  }
  font._uni = m;
  return m;
}

// AutoCAD standart SHX dosyalarında %%d / %%p / %%c karşılıkları
const SPECIAL = new Map([[0xb0, 127], [0xb1, 128], [0x2300, 129], [0x2205, 129], [0xd8, 129]]);
/**
 * Karakter → bu yazı tipindeki şekil kodu ya da -1. codepage: tek baytlı yazı tipleri için çizim kod sayfası
 * (varsayılan windows-1254: Türkçe; ASCII ve ° ± ortak).
 */
export function shapeCodeFor(font, ch, codepage = 'windows-1254') {
  const cp = ch.codePointAt(0);
  if (font.glyphFn) return font.glyphFn(cp) ? cp : -1;
  if (font.kind === 'bigfont') { const c = bigUniMap(font).get(ch); return c != null ? c : (cp < 128 && font.defs.has(cp) ? cp : -1); }
  if (font.defs.has(cp) && (cp < 128 || font.kind === 'unifont' || cp > 255)) return cp;
  if (font.kind === 'unifont') return -1;
  const sp = SPECIAL.get(cp);
  if (sp != null && font.defs.has(sp)) return sp;
  const b = sbcsMap(codepage).get(ch);
  if (b != null && font.defs.has(b)) return b;
  return font.defs.has(cp) ? cp : -1;
}

// ---------------- dizilim ----------------

const setCache = new Map();
/** Stil (ana, büyük) → {main, big, via} önbellekli */
export function fontSetFor(sx, bx) {
  const k = `${sx || ''}|${bx || ''}`;
  let s = setCache.get(k);
  if (!s) { const r = resolveShx(sx); s = { main: r.font, via: r.via, big: bx ? resolveBigfont(bx) : null }; if (setCache.size < 512) setCache.set(k, s); }
  return s;
}

const layoutCache = new Map();
const LAYOUT_MAX = 6000;
/**
 * Dizeyi çizgilere dizer. Dönüş: {paths: [[x,y,…]], width, above, below, missing} — birimler ana yazı tipinin birimleri
 * (yükseklik = above). Ana yazı tipinde olmayan karakter büyük yazı tipinden, o da yoksa yerleşik yazı tipinden
 * (ana yazı tipinin yüksekliğine ölçeklenerek) alınır; hiçbirinde yoksa '?' çizilir.
 * opts: {codepage, vertical}
 */
export function layoutShx(sx, bx, str, opts = {}) {
  const key = `${sx || ''}|${bx || ''}|${opts.codepage || ''}|${opts.vertical ? 1 : 0}|${str}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const { main, big } = fontSetFor(sx, bx);
  const res = layoutWith(main, big, str, opts);
  if (layoutCache.size >= LAYOUT_MAX) layoutCache.delete(layoutCache.keys().next().value);
  layoutCache.set(key, res);
  return res;
}

/** Tek dizenin en çok çizgi noktası (Ü7 fuzz: 60 000 noktalı glif × uzun yazı belleği tüketiyordu); aşan karakterler yalnız ilerler */
export const LAYOUT_MAX_POINTS = 1000000;
/** layoutShx'in önbelleksiz çekirdeği (testler doğrudan yazı tipi nesneleriyle çağırır) */
export function layoutWith(main, big, str, opts = {}) {
  const A = main.above || 1;
  const paths = [];
  let x = 0, y = 0, missing = 0, left = LAYOUT_MAX_POINTS;
  const place = (g, k) => {
    for (const p of g.paths) { if ((left -= p.length / 2) < 0) break; const q = new Array(p.length); for (let i = 0; i < p.length; i += 2) { q[i] = x + p[i] * k; q[i + 1] = y + p[i + 1] * k; } paths.push(q); }
    x += g.adv[0] * k; y += g.adv[1] * k;
  };
  for (const ch of String(str ?? '')) {
    if (ch === '\n' || ch === '\r') continue;
    let g = null, k = 1;
    if (big && ch.codePointAt(0) >= 128) { const c = shapeCodeFor(big, ch); if (c > 0) { g = decodeShape(big, c, opts); k = A / (big.above || A); } }
    if (!g) { const c = shapeCodeFor(main, ch, opts.codepage); if (c >= 0) g = decodeShape(main, c, opts); k = 1; }
    if (!g && main !== BUILTIN_FONT) { g = decodeShape(BUILTIN_FONT, ch.codePointAt(0)); k = A / BUILTIN_FONT.above; if (g) missing++; }
    if (!g) {
      missing++;
      const q = shapeCodeFor(main, '?', opts.codepage);
      if (q >= 0) { g = decodeShape(main, q, opts); k = 1; } else { g = decodeShape(BUILTIN_FONT, 63); k = A / BUILTIN_FONT.above; }
    }
    if (g) place(g, k);
  }
  return { paths, width: x, height: y, above: A, below: main.below || 0, missing };
}

/**
 * Belgede kullanılan yazı tiplerinin durumu. styles: Map(ad → stil) (textltype.js parseStyles).
 * Dönüş: [{file, key, kind: 'shx'|'bigfont'|'ttf', styles: [ad], via: 'file'|'map'|'alt'|'builtin'|'none', target}]
 * isTtfAvailable(aile) (isteğe bağlı, DOM'da document.fonts.check): TrueType için kullanılabilirlik.
 */
export function fontReport(styles, { isTtfAvailable = null, familyOf = null } = {}) {
  const rows = new Map();
  const add = (file, kind, styleName) => {
    const key = kind === 'ttf' ? ttfKey(file) : shxKey(file);
    if (!key) return;
    const id = `${kind}:${key}`;
    let r = rows.get(id);
    if (!r) { r = { file: kind === 'ttf' ? key : key + '.shx', key, kind, styles: [], via: 'none', target: '' }; rows.set(id, r); }
    if (styleName && !r.styles.includes(styleName)) r.styles.push(styleName);
  };
  for (const st of styles?.values?.() || []) {
    if (!st || st.shape) continue;
    const f = String(st.font || '').trim();
    if (f) add(f, /\.(ttf|ttc|otf|pfb)$/i.test(f) ? 'ttf' : 'shx', st.name);
    if (st.bigFont) add(st.bigFont, 'bigfont', st.name);
  }
  for (const r of rows.values()) {
    if (r.kind === 'shx') { const s = resolveShx(r.key); r.via = s.via; r.target = s.via === 'builtin' ? BUILTIN_KEY : s.key; }
    else if (r.kind === 'bigfont') { const f = fonts.has(r.key) ? 'file' : resolveBigfont(r.key) ? 'map' : 'none'; r.via = f; r.target = f === 'map' ? fontMap.shx[r.key] : f === 'file' ? r.key : ''; }
    else {
      const m = mappedTtf(r.key);
      if (m) { r.via = 'map'; r.target = m; }
      else {
        const fam = familyOf ? familyOf(r.key) : '';
        r.via = isTtfAvailable && fam ? (isTtfAvailable(fam) ? 'file' : 'none') : 'file';
        r.target = fam || '';
      }
    }
  }
  return [...rows.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.file.localeCompare(b.file));
}
/** Eksik (dosyası bulunamayan) yazı tipleri: SHX'ler yerleşik / FONTALT'a düşenler, büyük yazı tipleri ve sistemde olmayan TrueType'lar */
export const missingFonts = (styles, o) => fontReport(styles, o).filter((r) => r.via === 'none' || r.via === 'builtin' || r.via === 'alt');

/** Testler için: kaydı sıfırla */
export function _resetShx() { fonts.clear(); meta.clear(); fontAlt = 'simplex.shx'; fontMap = { shx: {}, ttf: {} }; enabled = true; bump(); }
