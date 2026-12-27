// Ü4.4 Çizim stili tablosu modeli: renge bağlı (CTB, ACI 1..255 başına bir stil) ve adlandırılmış (STB) tablolar,
// VoltCAD'in kendi yazdığı varsayılan tablolar ve çizdirme sırasında uygulama (renk, tarama/yoğunluk, gri ton,
// çizgi kalınlığı, sabit çizgi tipi, çizgi ucu / birleşimi, dolgu deseni). SAF MANTIK (DOM yok).
// Belge: docs/features/plotstyles.md — dosya biçimi src/plotstyle/format.js
//
// Stil alanları (CTB/STB dosyasındaki adlarla):
//   color        int32; -1 ya da 0xC3FFFFFF (AutoCAD'in ikinci "nesne rengi" kodu, ezdxf OBJECT_COLOR2) = nesne rengi, aksi hâlde 0xC2RRGGBB (gerçek renk). 0xC3……II biçimi ACI indeksi olarak okunur.
//   colorPolicy  bit 0: titreme (dither; vektör çıktıda etkisiz), bit 1: gri tona çevir
//   screen       0..100 mürekkep yoğunluğu (100 = tam renk, 0 = beyaz)
//   linetype     0..30 sabit (kâğıt ölçekli) çizgi tipi, 31 = nesne çizgi tipi
//   lineweight   lineweights[] indeksi; 0 ya da tablo değeri 0 / aralık dışı = nesne kalınlığı
//   endStyle     0 düz, 1 kare, 2 yuvarlak, 3 elmas, 4 = nesne     joinStyle 0 sivri, 1 kesik, 2 yuvarlak, 3 elmas, 5 = nesne
//   fill         64 dolu, 65 dama, 66 kafes, 67 baklava, 68 yatay, 69 sola eğik, 70 sağa eğik, 71 kare nokta, 72 dikey, 73 = nesne
import { ACI, hexToRgb, nearestAci } from '../colors.js';

export const OBJ = Object.freeze({ COLOR: -1, LINETYPE: 31, LINEWEIGHT: 0, END: 4, JOIN: 5, FILL: 73 });
/** AutoCAD'in standart kalınlık tablosu (mm) — dosyada custom_lineweight_table olarak taşınır */
export const LINEWEIGHTS_MM = Object.freeze([0, 0.05, 0.09, 0.1, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.53, 0.6, 0.65, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11]);

// Sabit çizgi tipleri: kâğıt üzerinde mm (pozitif çizgi, negatif boşluk, 0 nokta). Desen uzunlukları bizim seçimimizdir
// (ISO 128-20 oranlarına yakın); adlar AutoCAD'in listesindeki sırayla eşleşir.
const D = (...a) => Object.freeze(a);
export const FIXED_LINETYPES = Object.freeze([
  { name: 'Solid', pattern: null },
  { name: 'Dashed', pattern: D(6, -3) },
  { name: 'Dotted', pattern: D(0, -1.5) },
  { name: 'Dash Dot', pattern: D(6, -2, 0, -2) },
  { name: 'Short Dash', pattern: D(3, -2) },
  { name: 'Medium Dash', pattern: D(6, -2) },
  { name: 'Long Dash', pattern: D(12, -3) },
  { name: 'Short Dash X2', pattern: D(3, -1.5, 3, -4) },
  { name: 'Medium Dash X2', pattern: D(6, -1.5, 6, -4) },
  { name: 'Long Dash X2', pattern: D(12, -1.5, 12, -4) },
  { name: 'Medium Long Dash', pattern: D(9, -3) },
  { name: 'Medium Dash Short Dash Short Dash', pattern: D(6, -1.5, 2, -1.5, 2, -1.5) },
  { name: 'Long Dash Short Dash', pattern: D(12, -2, 3, -2) },
  { name: 'Long Dash Dot Dot', pattern: D(12, -2, 0, -2, 0, -2) },
  { name: 'Long Dash Dot', pattern: D(12, -2, 0, -2) },
  { name: 'Medium Dash Dot Short Dash Dot', pattern: D(6, -1.5, 0, -1.5, 2, -1.5, 0, -1.5) },
  { name: 'Sparse Dot', pattern: D(0, -4) },
  { name: 'ISO Dash', pattern: D(12, -3) },
  { name: 'ISO Dash Space', pattern: D(12, -18) },
  { name: 'ISO Long Dash Dot', pattern: D(24, -3, 0.5, -3) },
  { name: 'ISO Long Dash Double Dot', pattern: D(24, -3, 0.5, -3, 0.5, -3) },
  { name: 'ISO Long Dash Triple Dot', pattern: D(24, -3, 0.5, -3, 0.5, -3, 0.5, -3) },
  { name: 'ISO Dot', pattern: D(0.5, -3) },
  { name: 'ISO Long Dash Short Dash', pattern: D(24, -3, 6, -3) },
  { name: 'ISO Long Dash Double Short Dash', pattern: D(24, -3, 6, -3, 6, -3) },
  { name: 'ISO Dash Dot', pattern: D(12, -3, 0.5, -3) },
  { name: 'ISO Double Dash Dot', pattern: D(12, -3, 12, -3, 0.5, -3) },
  { name: 'ISO Dash Double Dot', pattern: D(12, -3, 0.5, -3, 0.5, -3) },
  { name: 'ISO Double Dash Double Dot', pattern: D(12, -3, 12, -3, 0.5, -3, 0.5, -3) },
  { name: 'ISO Dash Triple Dot', pattern: D(12, -3, 0.5, -3, 0.5, -3, 0.5, -3) },
  { name: 'ISO Double Dash Triple Dot', pattern: D(12, -3, 12, -3, 0.5, -3, 0.5, -3, 0.5, -3) },
]);
export const END_STYLES = Object.freeze(['butt', 'square', 'round', 'diamond']); // 4 = nesne
export const JOIN_STYLES = Object.freeze(['miter', 'bevel', 'round', 'diamond']); // 5 = nesne
export const FILL_STYLES = Object.freeze({ 64: 'solid', 65: 'checkerboard', 66: 'crosshatch', 67: 'diamonds', 68: 'horizontal', 69: 'slantLeft', 70: 'slantRight', 71: 'squareDots', 72: 'vertical' });

// ------------------------------------------------------------------ renk kodlaması
/** RGB → dosyadaki int32 (0xC2RRGGBB, işaretli) */
export const rgbToColor = (r, g, b) => (((0xc2 << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)) | 0);
export const hexToColor = (hex) => { const [r, g, b] = hexToRgb(hex); return rgbToColor(r, g, b); };
/** AutoCAD'in ikinci "nesne rengi" kodu: 0xC3FFFFFF (işaretli int32). acad.ctb / monochrome.ctb'de görülür. */
export const OBJ_COLOR2 = -1006632961;
/** Renk değeri "nesne rengini kullan" mı? (-1 ya da 0xC3FFFFFF; eksik değer de nesne rengidir) */
export const isObjColor = (c) => c == null || !Number.isFinite(+c) || (+c | 0) === OBJ.COLOR || (+c | 0) === OBJ_COLOR2;
/** int32 → '#rrggbb' ya da null (nesne rengi) */
export function colorToHex(c) {
  if (isObjColor(c)) return null;
  const v = c >>> 0, type = v >>> 24;
  if (type === 0xc3) return ACI[v & 255] || '#000000'; // ACI indeksli
  return '#' + (v & 0xffffff).toString(16).padStart(6, '0');
}

const clamp = (v, a, b, d) => (Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d);
const clampInt = (v, a, b, d) => Math.trunc(clamp(v, a, b, d));

/** Stil kaydını doğrular / tamamlar (eksik alan = "nesne") */
export function makeStyle(o = {}) {
  const color = isObjColor(o.color) ? OBJ.COLOR : (+o.color | 0);
  const lt = clampInt(o.linetype, 0, 31, OBJ.LINETYPE);
  const end = clampInt(o.endStyle, 0, 4, OBJ.END);
  const join = clampInt(o.joinStyle, 0, 5, OBJ.JOIN);
  const fill = clampInt(o.fill, 64, 73, OBJ.FILL);
  return {
    name: String(o.name ?? '').slice(0, 255), localizedName: String(o.localizedName ?? o.name ?? '').slice(0, 255), description: String(o.description ?? '').slice(0, 1024),
    color, modeColor: Number.isFinite(+o.modeColor) ? (+o.modeColor | 0) : color,
    colorPolicy: clampInt(o.colorPolicy, 0, 255, 1), physicalPen: clampInt(o.physicalPen, 0, 32, 0), virtualPen: clampInt(o.virtualPen, 0, 255, 0),
    screen: clamp(o.screen, 0, 100, 100), patternSize: clamp(o.patternSize, 0, 100, 0.5), linetype: lt, adaptive: o.adaptive !== false,
    lineweight: clampInt(o.lineweight, 0, 255, OBJ.LINEWEIGHT), fill, endStyle: end === 4 || END_STYLES[end] ? end : OBJ.END, joinStyle: join === 5 || JOIN_STYLES[join] ? join : OBJ.JOIN,
  };
}

const ctbName = (i) => `Color_${i + 1}`;
/**
 * Tablo kaydı: {kind:'ctb'|'stb', name, description, scaleFactor, applyFactor, lwUnits, lineweights[], styles[]}
 * CTB: tam 255 stil (indeks i ↔ ACI i+1). STB: en az bir stil; ilki "Normal" (nesne değerleri) olarak tutulur.
 */
export function makeTable(o = {}) {
  const kind = o.kind === 'stb' ? 'stb' : 'ctb';
  let styles = Array.isArray(o.styles) ? o.styles.map((s) => makeStyle(s)) : [];
  if (kind === 'ctb') {
    styles = styles.slice(0, 255);
    for (let i = styles.length; i < 255; i++) styles.push(makeStyle({ name: ctbName(i) }));
    styles.forEach((s, i) => { if (!s.name) { s.name = ctbName(i); s.localizedName = s.name; } });
  } else {
    styles = styles.filter((s) => s.name);
    if (!styles.length || styles[0].name.toUpperCase() !== 'NORMAL') {
      styles = styles.filter((s) => s.name.toUpperCase() !== 'NORMAL');
      styles.unshift(makeStyle({ name: 'Normal', localizedName: 'Normal' }));
    }
  }
  const lws = Array.isArray(o.lineweights) && o.lineweights.length ? o.lineweights.map((v) => clamp(v, 0, 100, 0)).slice(0, 255) : LINEWEIGHTS_MM.slice();
  const ext = kind === 'stb' ? '.stb' : '.ctb';
  let name = String(o.name || '').replace(/^.*[\\/]/, '').trim().slice(0, 120) || 'adsiz' + ext;
  if (!/\.(ctb|stb)$/i.test(name)) name += ext;
  return {
    kind, name, description: String(o.description ?? '').slice(0, 1024),
    scaleFactor: clamp(o.scaleFactor, 0.01, 1000, 1), applyFactor: !!o.applyFactor, lwUnits: clampInt(o.lwUnits, 0, 1, 0), lineweights: lws, styles,
    ...(o.builtin ? { builtin: true } : {}),
  };
}

export const cloneTable = (T, patch = {}) => makeTable({ ...JSON.parse(JSON.stringify(T)), builtin: false, ...patch });

// ------------------------------------------------------------------ varsayılan tablolar (VoltCAD'in kendi yazdığı, GPL-3.0-or-later)
const BLACK = rgbToColor(0, 0, 0);
function ctb(name, description, fn) {
  const styles = [];
  for (let i = 0; i < 255; i++) styles.push(makeStyle({ name: ctbName(i), ...(fn ? fn(i + 1) : {}) }));
  return makeTable({ kind: 'ctb', name, description, styles, builtin: true });
}
const lwIdx = (mm) => { const i = LINEWEIGHTS_MM.findIndex((v) => Math.abs(v - mm) < 1e-6); return i > 0 ? i : OBJ.LINEWEIGHT; };
// voltcad-kalem.ctb: elektrik projelerinde yaygın "renk = kalem" alışkanlığı (siyah çıktı, renge göre kalınlık)
const PEN = { 1: 0.18, 2: 0.25, 3: 0.35, 4: 0.5, 5: 0.7, 6: 0.13, 7: 0.25, 8: 0.13, 9: 0.09 };
const SCREEN = { 8: 60, 9: 40, 250: 80, 251: 65, 252: 50, 253: 40, 254: 25, 255: 15 };

export function builtinTables() {
  return [
    ctb('monochrome.ctb', 'Tüm renkler siyah (VoltCAD)', () => ({ color: BLACK })),
    ctb('grayscale.ctb', 'Renkler gri tona çevrilir (VoltCAD)', () => ({ colorPolicy: 3 })),
    ctb('voltcad.ctb', 'Nesne renkleri ve kalınlıkları olduğu gibi (VoltCAD)', null),
    ctb('voltcad-kalem.ctb', 'Siyah çıktı, renge göre kalem kalınlığı; 8, 9 ve 250-255 yarı ton (VoltCAD)', (aci) => ({
      color: BLACK, ...(PEN[aci] ? { lineweight: lwIdx(PEN[aci]) } : {}), ...(SCREEN[aci] ? { screen: SCREEN[aci] } : {}),
    })),
    makeTable({
      kind: 'stb', name: 'voltcad.stb', description: 'Adlandırılmış stiller (VoltCAD)', builtin: true,
      styles: [
        { name: 'Normal' },
        { name: 'Siyah', color: BLACK },
        { name: 'Kalın', color: BLACK, lineweight: lwIdx(0.5) },
        { name: 'İnce', color: BLACK, lineweight: lwIdx(0.13) },
        { name: 'Yarı ton', color: BLACK, screen: 50 },
        { name: 'Kesikli', color: BLACK, linetype: 1 },
        { name: 'Gri ton', colorPolicy: 3 },
      ],
    }),
  ];
}

// ------------------------------------------------------------------ uygulama
const aciCache = new Map();
/** Görüntü rengi (#rrggbb) → ACI (1..255); renk ACI tablosunda yoksa en yakını */
export function aciOf(hex) {
  const k = String(hex || '#ffffff').toLowerCase();
  let v = aciCache.get(k);
  if (v === undefined) { v = /^#[0-9a-f]{6}$/.test(k) ? nearestAci(k) : 7; if (aciCache.size > 4096) aciCache.clear(); aciCache.set(k, v); }
  return v;
}

/** CTB stil indeksi (1..255): tutarlı ACI ipucu varsa o, yoksa renkten en yakın ACI */
export function ctbIndex(hex, aci) {
  const a = +aci;
  if (Number.isInteger(a) && a >= 1 && a <= 255 && (hex == null || String(ACI[a]).toLowerCase() === String(hex).toLowerCase())) return a;
  return aciOf(hex);
}

const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
/** Stilin renk kuralını uygular. hex: nesnenin (kâğıt için uyarlanmış) rengi */
export function styledColor(st, hex) {
  let c = colorToHex(st.color) || hex || '#000000';
  let [r, g, b] = hexToRgb(c);
  if (st.colorPolicy & 2) { const y = 0.299 * r + 0.587 * g + 0.114 * b; r = g = b = y; }
  const s = st.screen;
  if (s < 100) { const f = Math.max(0, s) / 100; r = 255 - (255 - r) * f; g = 255 - (255 - g) * f; b = 255 - (255 - b) * f; }
  c = toHex(r, g, b);
  return c;
}
/** Stilin kalınlığı (mm) ya da null (nesne kalınlığı) */
export function styledLineweight(T, st) {
  if (!st || st.lineweight === OBJ.LINEWEIGHT) return null;
  const v = T.lineweights[st.lineweight];
  return Number.isFinite(v) && v > 0 ? v : null;
}
/** Sabit çizgi tipinin kâğıt deseni (mm, PDF dash dizisi: çizgi/boşluk çiftleri) ya da undefined (nesne çizgi tipi) / null (sürekli) */
export function styledDash(T, st) {
  if (!st || st.linetype === OBJ.LINETYPE) return undefined;
  const def = FIXED_LINETYPES[st.linetype];
  if (!def?.pattern) return null;
  const f = T.applyFactor ? T.scaleFactor : 1;
  const arr = [];
  for (const v of def.pattern) {
    const len = v > 0 ? v * f : v === 0 ? 0.01 : -v * f, kind = v >= 0 ? 'd' : 'g';
    if (arr.length && arr[arr.length - 1].k === kind) arr[arr.length - 1].v += len; else arr.push({ k: kind, v: len });
  }
  if (arr.length % 2) arr.push({ k: 'g', v: 0 });
  return arr.map((a) => a.v);
}
/** PDF çizgi ucu (J) / birleşim (j) değeri ya da null (nesne / varsayılan). Elmas → yuvarlak (PDF'te karşılığı yok) */
export const pdfCap = (st) => (!st || st.endStyle === OBJ.END ? null : [0, 2, 1, 1][st.endStyle]);
export const pdfJoin = (st) => (!st || st.joinStyle === OBJ.JOIN ? null : [0, 2, 1, 1][st.joinStyle]);
export const styledFill = (st) => (!st || st.fill === OBJ.FILL || st.fill === 64 ? null : FILL_STYLES[st.fill] || null);

/**
 * Çizdirici: tablo + (STB için) katman → stil adı eşlemesi.
 * resolve({hex, aci, layer, styleName}) → stil kaydı (CTB: ACI'ye göre; STB: nesne stili > katman stili > "Normal")
 * aci: nesnenin bilinen ACI indeksi (1..255). Yedi indeks (10, 50, 90, 130, 170, 210, 255) daha küçük bir indeksle
 * aynı RGB'yi paylaşır (1..7); yalnız renkten giden arama bunlara ulaşamaz. aci, hex ile tutarlıysa (ACI[aci] === hex)
 * kullanılır; tutarsız ya da eksikse renkten en yakın ACI aranır (gerçek renkler).
 */
export function makeStyler(table, { layerStyles = null } = {}) {
  const T = table && table.styles ? table : makeTable(table || {});
  const byName = new Map();
  if (T.kind === 'stb') for (const s of T.styles) byName.set(s.name.toLocaleUpperCase('tr'), s);
  const normal = T.styles[0];
  const ls = layerStyles && typeof layerStyles === 'object' ? layerStyles : {};
  const resolve = ({ hex, aci, layer, styleName } = {}) => {
    if (T.kind === 'ctb') return T.styles[ctbIndex(hex, aci) - 1] || normal;
    const nm = styleName && !/^BY(LAYER|BLOCK)$/i.test(styleName) ? styleName : ls[layer];
    return (nm && byName.get(String(nm).toLocaleUpperCase('tr'))) || normal;
  };
  return {
    table: T, kind: T.kind, resolve,
    color: (st, hex) => styledColor(st, hex),
    lineweight: (st) => styledLineweight(T, st),
    dash: (st) => styledDash(T, st),
    cap: pdfCap, join: pdfJoin, fill: styledFill,
  };
}

// ------------------------------------------------------------------ dolgu desenleri (PDF; kâğıt mm)
// Her desen: çizgi aileleri {ang (derece), step mm, w mm, dash?, cap: 0 düz | 2 kare, stagger?}
const FILL_FAMILIES = {
  checkerboard: [{ ang: 0, step: 1.6, w: 0.8, dash: [0.8, 0.8], stagger: 0.8 }],
  crosshatch: [{ ang: 0, step: 1.6, w: 0.15 }, { ang: 90, step: 1.6, w: 0.15 }],
  diamonds: [{ ang: 45, step: 1.6, w: 0.15 }, { ang: 135, step: 1.6, w: 0.15 }],
  horizontal: [{ ang: 0, step: 1.2, w: 0.4 }],
  vertical: [{ ang: 90, step: 1.2, w: 0.4 }],
  slantLeft: [{ ang: 135, step: 1.2, w: 0.25 }],
  slantRight: [{ ang: 45, step: 1.2, w: 0.25 }],
  squareDots: [{ ang: 0, step: 1.2, w: 0.35, dash: [0.35, 0.85] }],
};
/**
 * Kırpma yolu içinde çizilecek desen operatörleri (çağıran "q <yol> W* n … Q" ile sarar).
 * bboxPt: [x0, y0, x1, y1] (pt), PT: mm → pt katsayısı, fmt: sayı biçimleyici. Çizgi sayısı maxLines ile sınırlı.
 */
export function pdfFillPattern(kind, bboxPt, PT, fmt = (v) => (+v.toFixed(3)).toString(), maxLines = 4000) {
  const fams = FILL_FAMILIES[kind];
  if (!fams) return '';
  const [x0, y0, x1, y1] = bboxPt;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) / 2 + 2;
  const ops = [];
  let count = 0;
  for (const f of fams) {
    const step = f.step * PT, a = (f.ang * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
    ops.push(`${fmt(f.w * PT)} w ${f.dash ? 0 : 2} J${f.dash ? '' : ' [] 0 d'}`); // önceki çizginin kesik deseni desene geçmez
    const nLines = Math.min(Math.ceil((2 * R) / step), maxLines - count);
    if (nLines <= 0) break;
    const segs = [];
    let lastDash = '';
    for (let i = 0; i <= nLines; i++) {
      const o = -R + i * step;
      const px = cx + nx * o, py = cy + ny * o;
      if (f.dash) {
        const ph = f.stagger && i % 2 ? f.stagger * PT : 0;
        const d = `[${f.dash.map((v) => fmt(v * PT)).join(' ')}] ${fmt(ph)} d`;
        if (d !== lastDash) { if (segs.length) { ops.push(segs.join(' ') + ' S'); segs.length = 0; } ops.push(d); lastDash = d; }
      }
      segs.push(`${fmt(px - ux * R)} ${fmt(py - uy * R)} m ${fmt(px + ux * R)} ${fmt(py + uy * R)} l`);
      count++;
    }
    if (segs.length) ops.push(segs.join(' ') + ' S');
    if (f.dash) ops.push('[] 0 d');
  }
  return ops.join('\n');
}
