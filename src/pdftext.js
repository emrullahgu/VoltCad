// Rapor PDF'lerinde Unicode metin: genişlik kestirimi, satır kırma, Arapça harf birleştirme, sağdan sola sıralama ve
// yazı tipi seçimi — saf mantık, DOM yok. Düzen motoru: src/pdfdoc.js; yazı tipini sağlayan eklenti: src/ext/reportfont.js.
//
// Helvetica / Symbol'ün basabildiği metin eskisi gibi yazılır. Basamadığı karakter içeren metin (Lehçe, Kiril, Arapça,
// Çince …) sayfaya yer tutucu olarak konur; yazı tipi belge kapatılırken (PdfDoc.render, eşzamansız) seçilir. Düzen
// kestirilen genişlikle yapılır; gerçek genişlik kestirimi aşarsa metin yatayda sıkıştırılır, böylece komşu hücreye taşmaz.
//
//   setPdfFontProvider(async (needed: Set<string>, {lang}) => TrueTypeFont[])   öncelik sırasıyla
//   setPdfTextRasterizer(({text, bold, color, rtl, px}) => {w, h, rgba, base} | null)   px: piksel / em; base: taban çizgisinin alttan yüksekliği (px)
//   setPdfMissingListener((chars: string[]) => void)   hiçbir yolla basılamayan karakterler
import { hasBuiltinGlyph, DING, textOps } from './pdf.js';
import { EmbeddedFont } from './ttf.js';

let provider = null, rasterizer = null, onMissing = null;
export function setPdfFontProvider(fn) { provider = typeof fn === 'function' ? fn : null; }
export function setPdfTextRasterizer(fn) { rasterizer = typeof fn === 'function' ? fn : null; }
export function setPdfMissingListener(fn) { onMissing = typeof fn === 'function' ? fn : null; }
/** Karakterleri kapsayan yazı tipleri (sağlayıcı yoksa / hata verirse boş) */
export async function pdfFontsFor(needed, { lang = '' } = {}) {
  if (!needed.size || !provider) return [];
  try { return (await provider(needed, { lang })) || []; } catch (err) { try { console.warn('PDF: yazı tipi sağlanamadı', err); } catch { /* yok say */ } return []; }
}
export function notifyMissing(chars) { try { onMissing?.([...chars]); } catch { /* yok say */ } }

/** Karakter gömülü yazı tipi olmadan basılabiliyor mu */
export const isPlainChar = (ch) => hasBuiltinGlyph(ch) || DING[ch] !== undefined;
export const needsFont = (s) => { for (const ch of String(s ?? '')) if (!isPlainChar(ch) && !INVISIBLE.test(ch)) return true; return false; };

// ---------------------------------------------------------------- genişlik (1/1000 em)

const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// U+00A0–00FF
const L1 = [278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 537, 333, 333, 333, 365, 556, 834, 834, 834, 611,
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 549, 611, 556, 556, 556, 556, 500, 556, 500];
// U+0400–045F (Kiril)
const CY = [667, 667, 865, 542, 719, 667, 278, 278, 500, 1057, 1010, 854, 583, 722, 635, 719, 667, 656, 667, 542, 677, 667, 923, 604, 719, 719, 583, 656, 833, 722, 778, 719,
  667, 722, 611, 635, 760, 667, 740, 667, 917, 938, 792, 885, 656, 719, 1010, 722, 556, 573, 531, 365, 583, 556, 669, 458, 559, 559, 438, 583, 688, 552, 556, 542,
  556, 500, 458, 500, 823, 500, 573, 521, 802, 823, 625, 719, 521, 510, 750, 542, 556, 556, 556, 365, 510, 500, 222, 278, 222, 906, 813, 556, 438, 559, 500, 552];
const MISC = { 'ı': 278, '–': 556, '—': 1000, '‘': 222, '’': 222, '‚': 222, '“': 333, '”': 333, '„': 333, '•': 350, '…': 1000, '‰': 1000, '€': 556, '™': 1000, '′': 191, '″': 355, '−': 584, '‹': 333, '›': 333, 'œ': 944, 'Œ': 1000,
  '→': 987, '←': 987, '≤': 549, '≥': 549, '≈': 549, '≠': 549, '∞': 713, '√': 549, 'Ω': 768, 'μ': 576, 'Σ': 592, '∑': 592, 'Δ': 612, 'α': 631, 'β': 549, 'γ': 411, 'δ': 494, 'ε': 439, 'η': 603, 'θ': 521, 'λ': 549, 'π': 549, 'ρ': 549, 'σ': 603, 'τ': 439, 'φ': 521, 'ϕ': 603, 'Φ': 763, 'ω': 686, '№': 1073 };
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\u061c\ufeff]/;
const MARK = /\p{M}/u;
/** Tam genişlikte (kare) karakterler: CJK, kana, hangul, tam genişlikli biçimler */
export const isWide = (u) => (u >= 0x1100 && u <= 0x115f) || (u >= 0x2e80 && u <= 0xa4cf) || (u >= 0xac00 && u <= 0xd7a3) || (u >= 0xf900 && u <= 0xfaff) || (u >= 0xfe30 && u <= 0xfe6f) || (u >= 0xff00 && u <= 0xff60) || (u >= 0xffe0 && u <= 0xffe6) || (u >= 0x1f300 && u <= 0x3fffd);
const cache = new Map();
function charWidth(ch) {
  const u = ch.codePointAt(0);
  if (u >= 32 && u <= 126) return HW[u - 32];
  if (u >= 0xa0 && u <= 0xff) return L1[u - 0xa0];
  let w = cache.get(u);
  if (w !== undefined) return w;
  if (INVISIBLE.test(ch) || MARK.test(ch)) w = 0;
  else if (DING[ch] !== undefined) w = 760;
  else if (MISC[ch] !== undefined) w = MISC[ch];
  else if (u >= 0x400 && u <= 0x45f) w = CY[u - 0x400];
  else if (isWide(u)) w = 1000;
  else {
    const b = ch.normalize('NFD').codePointAt(0);
    w = b !== u && b >= 32 && b <= 126 ? HW[b - 32] : { 'Ł': 556, 'ł': 222, 'Đ': 722, 'đ': 556, 'Ħ': 722, 'ħ': 556, 'ə': 556, 'Ə': 750 }[ch] ?? 600;
  }
  cache.set(u, w);
  return w;
}
/** Metin genişliği kestirimi (em × 1000) */
export function textUnits(s) { let w = 0; for (const ch of String(s ?? '')) w += charWidth(ch); return w; }

// ---------------------------------------------------------------- satır kırma

// Satır başında durmaması gereken noktalama (kinsoku shori'nin temel kümesi) ve satır sonunda durmaması gereken açılışlar
const NO_START = /[、。，．・：；？！）］｝」』】〕〉》ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ…%)\]},.:;!?]/;
const NO_END = /[（［｛「『【〔〈《([{]/;
/** Sözcüğü maxU genişliğine böler: CJK karakterleri arasından, olmazsa karakter sınırından (birleşen işaretler ayrılmaz) */
export function breakWord(word, maxU, firstU = maxU, k = 1) {
  const chars = [];
  for (const ch of word) { if (chars.length && charWidth(ch) === 0) chars[chars.length - 1] += ch; else chars.push(ch); }
  const out = [];
  let line = [], w = 0, room = firstU;
  for (const ch of chars) {
    const cw = textUnits(ch) * k;
    while (line.length && w + cw > room) { // yumuşak kırmadan artan parça + yeni harf de taşabilir
      // tercih: / - _ , ; sonrası ya da iki CJK karakteri arası; yoksa tam burası
      let cut = line.length;
      for (let i = line.length; i > Math.max(0, line.length - 24); i--) {
        const a = line[i - 1], b = i < line.length ? line[i] : ch;
        const soft = /[/\\\-_,;|+.]/.test(a) || isWide(a.codePointAt(0)) || isWide(b.codePointAt(0));
        if (soft && !NO_START.test(b) && !NO_END.test(a)) { cut = i; break; }
      }
      out.push(line.slice(0, cut).join(''));
      line = line.slice(cut);
      w = textUnits(line.join('')) * k; room = maxU;
    }
    line.push(ch); w += cw;
  }
  if (line.length) out.push(line.join(''));
  return out;
}
const hasWide = (s) => { for (const ch of s) if (isWide(ch.codePointAt(0))) return true; return false; };
/** Bölünmez boşluk (fr / ru / pl binlik ayırıcısı, "12,5 %"): sayı satır sonunda ikiye ayrılmaz; ancak satıra hiç sığmıyorsa oradan bölünür */
const unglue = (w, lim, k) => { if (!/[\u00a0\u202f]/.test(w)) return [w]; const x = w.replace(/\u202f/g, '\u00a0'); return textUnits(x) * k <= lim ? [x] : x.split(/\u00a0+/).filter(Boolean); };
// Arapça paragrafta satır "400 | V" ya da ayraçlı kısa bağıntının ortasından bölünmesin: bölünen parça ayrı satırda ters yönde okunur
const glueRtl = (s) => s.replace(/[([][^()[\]]{1,48}[)\]]/g, (g) => (hasRtl(g) ? g : g.replace(/ /g, '\u00a0'))).replace(/(\d) (?=[A-Za-zΩµμ°%][A-Za-zΩ°²³]{0,3}(?![\p{L}\p{N}]))/gu, '$1\u00a0');
/** Satır kaydırma (em × 1000 biriminde maxU). Satıra sığmayan sözcük bölünür; CJK metni karakterler arasından kırılır. */
export function wrapUnits(s, maxU, k = 1) {
  const out = [];
  const lim = Math.max(maxU, 1);
  for (const para of String(s ?? '').split('\n')) {
    let line = '', lw = 0;
    const from = out.length, rtl = hasRtl(para);
    for (const word of (rtl ? glueRtl(para) : para).trimEnd().split(/[^\S\u00a0\u202f]+/).flatMap((x) => unglue(x, lim, k))) { // sondaki boşluk boş satır üretmesin
      const ww = textUnits(word) * k, sp = line ? HW[0] * k : 0;
      if (lw + sp + ww <= lim) { line = line ? line + ' ' + word : word; lw += sp + ww; continue; }
      if (ww <= lim && !hasWide(word)) { if (line) out.push(line); line = word; lw = ww; continue; }
      // sığmayan sözcük: CJK ise satırda kalan yerden başlar
      const room = line && hasWide(word) ? lim - lw - sp : 0;
      const parts = room > 1000 * k ? breakWord(word, lim, room, k) : breakWord(word, lim, lim, k);
      if (room > 1000 * k) parts[0] = line + ' ' + parts[0]; else if (line) out.push(line);
      for (let i = 0; i < parts.length - 1; i++) out.push(parts[i]);
      line = parts[parts.length - 1]; lw = textUnits(line) * k;
    }
    out.push(line);
    if (rtl) for (let i = from; i < out.length; i++) out[i] = out[i].replace(/\u00a0/g, ' ');
  }
  return out;
}

// ---------------------------------------------------------------- Arapça harf birleştirme (Unicode sunum biçimleri B/A)

const AR = new Map(); // harf → [yalın, son, baş, orta]
{
  const two = (u, f) => AR.set(u, [f, f + 1, 0, 0]), four = (u, f) => AR.set(u, [f, f + 1, f + 2, f + 3]);
  AR.set(0x621, [0xfe80, 0, 0, 0]);
  for (const [u, f] of [[0x622, 0xfe81], [0x623, 0xfe83], [0x624, 0xfe85], [0x625, 0xfe87], [0x627, 0xfe8d], [0x629, 0xfe93], [0x62f, 0xfea9], [0x630, 0xfeab], [0x631, 0xfead], [0x632, 0xfeaf], [0x648, 0xfeed], [0x649, 0xfeef], [0x698, 0xfb8a]]) two(u, f);
  for (const [u, f] of [[0x626, 0xfe89], [0x628, 0xfe8f], [0x62a, 0xfe95], [0x62b, 0xfe99], [0x62c, 0xfe9d], [0x62d, 0xfea1], [0x62e, 0xfea5], [0x633, 0xfeb1], [0x634, 0xfeb5], [0x635, 0xfeb9], [0x636, 0xfebd], [0x637, 0xfec1], [0x638, 0xfec5], [0x639, 0xfec9], [0x63a, 0xfecd],
    [0x641, 0xfed1], [0x642, 0xfed5], [0x643, 0xfed9], [0x644, 0xfedd], [0x645, 0xfee1], [0x646, 0xfee5], [0x647, 0xfee9], [0x64a, 0xfef1], [0x67e, 0xfb56], [0x686, 0xfb7a], [0x6a9, 0xfb8e], [0x6af, 0xfb92], [0x6cc, 0xfbfc]]) four(u, f);
}
const LAM_ALEF = { 0x622: 0xfef5, 0x623: 0xfef7, 0x625: 0xfef9, 0x627: 0xfefb };
/** Sunum biçimi → kaynak metin (ToUnicode: kopyalama ve arama gerçek harfi verir) */
const SHAPED = new Map();
for (const [u, f] of AR) for (const x of f) if (x) SHAPED.set(x, String.fromCodePoint(u));
for (const [a, f] of Object.entries(LAM_ALEF)) for (const x of [f, f + 1]) SHAPED.set(x, 'ل' + String.fromCodePoint(+a));

/** Arapça harfleri bağlama göre sunum biçimlerine çevirir (mantıksal sırada; lam-elif bitişik) */
export function shapeArabic(s) {
  const c = [...String(s)].map((x) => x.codePointAt(0));
  if (!c.some((u) => AR.has(u))) return String(s);
  const transparent = (u) => (u >= 0x64b && u <= 0x65f) || u === 0x670 || (u >= 0x610 && u <= 0x61a);
  const joinsNext = (u) => u === 0x640 || !!AR.get(u)?.[2], joinsPrev = (u) => u === 0x640 || !!AR.get(u)?.[1];
  const near = (i, d) => { let j = i + d; while (j >= 0 && j < c.length && transparent(c[j])) j += d; return j; };
  let out = '';
  for (let i = 0; i < c.length; i++) {
    const u = c[i], f = AR.get(u);
    if (!f) { out += String.fromCodePoint(u); continue; }
    const p = near(i, -1), prev = p >= 0 && joinsNext(c[p]) && joinsPrev(u);
    if (u === 0x644 && LAM_ALEF[c[i + 1]]) { out += String.fromCodePoint(LAM_ALEF[c[i + 1]] + (prev ? 1 : 0)); i++; continue; }
    const q = near(i, 1), next = q < c.length && joinsPrev(c[q]) && joinsNext(u);
    out += String.fromCodePoint((prev && next ? f[3] : prev ? f[1] : next ? f[2] : f[0]) || f[0]);
  }
  return out;
}

// ---------------------------------------------------------------- çift yönlü sıralama (UAX #9'un gömme denetimsiz alt kümesi)

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
export const hasRtl = (s) => RTL.test(s);
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«', '≤': '≥', '≥': '≤', '‹': '›', '›': '‹' };
// Sağdan sola metnin içindeki Latin parça (sayı + birim, bağıntı, kablo adı) tek birimdir: "400 V (3-ph) / 230 V" bölünmez, içi soldan
// sağa okunur (UAX #9 yalıtımı; arayüzdeki karşılığı src/ui/bidi.js). Eşi parçanın dışında kalan ayraç, çoklu boşluk, uçtaki
// noktalama ve uçtaki karşılaştırma / işlem imi parçaya girmez: temel yöndedir, aynalanır.
const isR = (x) => RTL.test(x) && !/^\p{Nd}/u.test(x);
const EDGE = /^[\s:;,.…=<>≤≥≈≠|•]$/, OPER = /^[-–—+−±×·*/→←~]$/;
/** Sağdan sola satırdaki soldan sağa parçalar: [başlangıç, bitiş) dizin çiftleri */
export function ltrRuns(units) {
  const out = [], n = units.length, has = (i) => /[\p{L}\p{N}]/u.test(units[i]);
  const put = (a, b) => {
    const from = a;
    for (;;) { // "-5", "±10": boşluktan sonra gelen ve sayıya bitişik işaret sayınındır
      const x = units[a];
      if (a >= b || !(EDGE.test(x) || (OPER.test(x) && (/^\s$/.test(units[a + 1] ?? ' ') || (a > 0 && a === from && isR(units[a - 1])))))) break;
      a++;
    }
    while (b > a && (EDGE.test(units[b - 1]) || (OPER.test(units[b - 1]) && /^\s$/.test(units[b - 2] ?? '')))) b--;
    for (let i = a; i < b; i++) if (has(i)) { out.push([a, b]); return; }
  };
  for (let i = 0; i < n; i++) {
    if (isR(units[i])) continue;
    let j = i; while (j < n && !isR(units[j])) j++;
    const cut = new Set(), st = [];
    for (let k = i; k < j; k++) {
      if (/^[([{]$/.test(units[k])) st.push(k); else if (/^[)\]}]$/.test(units[k])) { if (st.length) st.pop(); else cut.add(k); } else if (units[k] === ' ' && (units[k + 1] === ' ' || units[k - 1] === ' ')) cut.add(k);
    }
    for (const k of st) cut.add(k);
    let a = i;
    for (let k = i; k <= j; k++) if (k === j || cut.has(k)) { put(a, k); a = k + 1; }
    i = j - 1;
  }
  return out;
}
const unitsOf = (s) => { const u = []; for (const ch of s) { if (u.length && charWidth(ch) === 0) u[u.length - 1] += ch; else u.push(ch); } return u; }; // birleşen işaretler taban harfiyle birlikte taşınır
/** Soldan sağa parçaları yön yalıtım denetimleriyle (LRI … PDI) sarar: sıralamayı tarayıcının yaptığı görüntü yolu için */
export function isolateRuns(s) {
  if (!hasRtl(s)) return s;
  const u = unitsOf(s);
  for (const [a, b] of ltrRuns(u)) { u[a] = '\u2066' + u[a]; u[b - 1] += '\u2069'; }
  return u.join('');
}
/**
 * Mantıksal sıradaki tek satır → görsel sıra (soldan sağa çizilecek). rtl: satırın temel yönü (verilmezse ilk güçlü harf).
 * Sağdan sola harf yoksa metin aynen döner.
 */
export function visualOrder(s, rtl = null) {
  s = String(s);
  if (!hasRtl(s)) return s;
  const units = unitsOf(s);
  const T = units.map((x) => (/^[\p{Nd}¹²³⁰-₉]/u.test(x) ? 'N' : RTL.test(x) ? 'R' : /^\p{L}/u.test(x) ? 'L' : 'O'));
  const n = T.length;
  const base = (rtl ?? (T.find((x) => x === 'R' || x === 'L') === 'R')) ? 1 : 0;
  if (base) {
    let out = '', at = n;
    const flip = (a, b) => { for (let i = b - 1; i >= a; i--) out += MIRROR[units[i]] || units[i]; };
    for (const [a, b] of ltrRuns(units).reverse()) { flip(b, at); out += units.slice(a, b).join(''); at = a; }
    flip(0, at);
    return out;
  }
  // W4–W5: sayı arasındaki tek ayırıcı ve sayıya bitişik birim işaretleri sayıya katılır
  for (let i = 1; i < n - 1; i++) if (T[i] === 'O' && T[i - 1] === 'N' && T[i + 1] === 'N' && /^[.,:/+\- ]$/.test(units[i])) T[i] = 'N';
  for (let i = 0; i < n; i++) if (T[i] === 'O' && /^[%‰°€$£¥+\-−±#]$/.test(units[i]) && (T[i - 1] === 'N' || T[i + 1] === 'N')) T[i] = 'N';
  // W7: önündeki güçlü harf soldan sağa ise sayı da öyledir
  let strong = 'L';
  for (let i = 0; i < n; i++) { if (T[i] === 'L' || T[i] === 'R') strong = T[i]; else if (T[i] === 'N' && strong === 'L') T[i] = 'L'; }
  // N1–N2: yönsüzler iki yanı aynı yönse o yöne, değilse temel yöne
  const dirOf = (x) => (x === 'L' ? 'L' : 'R');
  for (let i = 0; i < n; i++) {
    if (T[i] !== 'O') continue;
    let j = i; while (j < n && T[j] === 'O') j++;
    const a = i ? dirOf(T[i - 1]) : 'L', b = j < n ? dirOf(T[j]) : 'L';
    const d = a === b ? a : 'L';
    for (let k = i; k < j; k++) T[k] = d === 'L' ? 'L' : 'O';
    if (d === 'R') for (let k = i; k < j; k++) T[k] = 'R';
    i = j - 1;
  }
  const lv = T.map((x) => (x === 'R' ? 1 : x === 'N' ? 2 : 0));
  const u = units.map((x, i) => (lv[i] % 2 && MIRROR[x] ? MIRROR[x] : x));
  const idx = [...units.keys()];
  for (let l = Math.max(...lv); l >= 1; l--) {
    for (let i = 0; i < n; i++) {
      if (lv[idx[i]] < l) continue;
      let j = i; while (j < n && lv[idx[j]] >= l) j++;
      idx.splice(i, j - i, ...idx.slice(i, j).reverse());
      i = j;
    }
  }
  return idx.map((i) => u[i]).join('');
}

// ---------------------------------------------------------------- yazı tipi atama

/** Metnin çizilecek hali: görünmez denetimler atılmış, Arapça birleştirilmiş, görsel sırada */
export function displayText(s, { rtl = null, shape = true } = {}) {
  const x = String(s ?? '').replace(new RegExp(INVISIBLE.source, 'g'), '').normalize('NFC');
  return visualOrder(shape ? shapeArabic(x) : x, rtl);
}

/** Bir belgenin yazı tipleri: gereken karakterlere göre seçilir, kullanılan glifleri toplar */
export class PdfFonts {
  constructor(fonts = [], { rasterize = rasterizer } = {}) {
    this.list = fonts.filter(Boolean).map((f, i) => new EmbeddedFont(f, `FR${i + 1}`));
    this.rasterize = rasterize;
    this.missing = new Set();
    this.rasters = new Map();
  }
  static async load(texts, { lang = '' } = {}) {
    const needed = new Set();
    for (const s of texts) for (const ch of displayText(s)) if (!isPlainChar(ch) && !/\s/.test(ch)) needed.add(ch);
    return new PdfFonts(await pdfFontsFor(needed, { lang }));
  }
  /** Sözcük parçaları: {f: EmbeddedFont | null, s}; hiçbir yazı tipinde olmayan karakter varsa null */
  runs(disp) {
    const out = [];
    const put = (f, s) => { const l = out[out.length - 1]; if (l && l.f === f) l.s += s; else out.push({ f, s }); };
    let bad = false;
    for (const tok of disp.split(/(\s+)/)) {
      if (!tok) continue;
      if (![...tok].some((ch) => !isPlainChar(ch))) { put(null, tok); continue; }
      const whole = this.list.find((f) => [...tok].every((ch) => f.has(ch)));
      if (whole) { put(whole, tok); continue; }
      for (const ch of tok) {
        if (isPlainChar(ch)) { put(null, ch); continue; }
        const f = this.list.find((x) => x.has(ch));
        if (f) put(f, ch); else if (/\s/.test(ch)) put(null, ' '); else if (MARK.test(ch)) continue; else { bad = true; this.missing.add(ch); put(null, '?'); }
      }
    }
    return { runs: out, bad };
  }
  /**
   * Yer tutucu metin → {ops, w (em×1000)} | {raster, …}. bold: kalın yüz gömülmez; dolgu + ince kontur ile kalınlaştırılır.
   * @param {{s, pt, bold, rtl}} t
   */
  layout(t) {
    const before = new Set(this.missing);
    let { runs, bad } = this.runs(displayText(t.s, { rtl: t.rtl }));
    if (bad && this.rasterize) {
      const key = `${t.bold ? 1 : 0}|${t.color || ''}|${t.rtl ? 1 : 0}|${t.s}`;
      let r = this.rasters.get(key);
      if (r === undefined) { try { r = this.rasterize({ text: t.s, bold: !!t.bold, color: t.color || null, rtl: t.rtl ?? null, px: 64 }) || null; } catch { r = null; } this.rasters.set(key, r); }
      if (r) { this.missing = before; return { raster: r, units: (r.w / 64) * 1000 }; }
    }
    if (bad && hasRtl(t.s)) { // sunum biçimleri olmayan yazı tipi: birleşmemiş harfler "?" den iyidir
      const kept = this.missing; this.missing = new Set(before);
      const u = this.runs(displayText(t.s, { rtl: t.rtl, shape: false }));
      if (this.missing.size < kept.size) runs = u.runs; else this.missing = kept;
    }
    let units = 0;
    for (const r of runs) units += r.f ? r.f.widthEm(r.s) * 1000 : textUnits(r.s) * (t.bold ? 1.07 : 1);
    return { runs, units };
  }
  /** Parçaların PDF işleçleri */
  static ops(runs, pt, bold, num) {
    return runs.map((r) => {
      if (!r.f) return textOps(r.s, pt, bold, { ding: true });
      // aynı glifi paylaşan sunum biçimleri kaynak harfe eşlenir (ToUnicode)
      for (const ch of r.s) { const g = r.f.font.gid(ch), src = SHAPED.get(ch.codePointAt(0)); if (g && src && !r.f.used.has(g)) r.f.used.set(g, src); }
      const thick = bold && !(r.f.font.weight >= 600);
      return `${thick ? `2 Tr ${num(pt * 0.03)} w ` : ''}/${r.f.res} ${num(pt)} Tf ${r.f.encode(r.s)} Tj${thick ? ' 0 Tr' : ''}`;
    }).join(' ');
  }
  /** Kullanılan yazı tiplerinin gömme kayıtları (buildPdf pages[i].fontParts) */
  async parts(deflate) {
    const out = [];
    for (const f of this.list) if (f.used.size) out.push(await f.pdfParts(deflate));
    if (this.missing.size && onMissing) { try { onMissing([...this.missing]); } catch { /* yok say */ } }
    return out;
  }
}
