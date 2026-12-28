// Ölçekli vektörel PDF çıktı (plot). Harici kütüphane kullanmaz.
// Yazı tipi: Helvetica ölçülü Liberation Sans alt kümesi gömülür (src/plot/basefont.js), Türkçe glifler /Differences ile (cp1254 konumları).
import { withVpLayers } from './vplayers.js'; // u2-10a
import { visualText } from './plot/bidi.js'; // r5-plot: Arapça / İbranice
import { layoutShx, shxEnabled } from './shx/registry.js'; // r5-plot: SHX yazı tek çizgili çizdirilir
import { vpView, vpClipRings, vpBorderPrims } from './plot/vpview.js'; // r5-plot; hesap layout/vp.js'ten (r6-pafta)
import { displayColor, hexToRgb } from './colors.js';
import { textWidth } from './geometry.js';
import { displayModes, displayPrims } from './dispmode.js'; // FILL / QTEXT
import { unitToMeter } from './calc.js';
import { ltypeTextsFor } from './textltype.js';
import { registry as EXT } from './ext-api.js';
import { gradientPaint, pdfShading } from './hatchpat.js';
import { plotHatchSegments } from './hatchplot.js';
import { formatN, fitScaleText } from './scalelist.js';
import { t, tOut } from './i18n.js';
import { baseFonts, baseFontParts, scanBase } from './plot/basefont.js';
import { outputNote } from './drawlimit.js'; // Ü7 O-2
import { annoViewOf, viewportN, unitMmOf } from './annoscale.js'; // anno/annoscale
import { pdfImageOf, grayOf as oleGray } from './ole/pdfimage.js'; // u2-2-ole-onizleme: OLE önizleme resimleri ve gerçek renkler
import { makeStyler, pdfFillPattern, isObjColor } from './plotstyle/model.js'; // Ü4.4 çizim stili tablosu (CTB/STB)
import { isPlotLayer, viaSome } from './plot/noplot.js';
import { clipInf } from './infline.js'; // XLINE / RAY
import { smoothArcs } from './plot/smooth.js';

export const PAPERS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
const PT = 72 / 25.4; // mm -> pt

// Unicode -> cp1254 bayt (WinAnsi + Türkçe farkları)
const TR = { 'Ğ': 0xd0, 'İ': 0xdd, 'Ş': 0xde, 'ğ': 0xf0, 'ı': 0xfd, 'ş': 0xfe };
const W1252 = { '′': 0x27, '″': 0x22, '−': 0x2d, '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, '‹': 0x8b, 'Œ': 0x8c, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, '›': 0x9b, 'œ': 0x9c, 'Ÿ': 0x9f };
// Adobe Symbol yazı tipindeki karşılıklar (Helvetica'da olmayan işaretler)
const SYM = { 'α': 0x61, 'β': 0x62, 'γ': 0x67, 'δ': 0x64, 'Δ': 0x44, 'ε': 0x65, 'η': 0x68, 'θ': 0x71, 'λ': 0x6c, 'μ': 0x6d, 'π': 0x70, 'ρ': 0x72, 'σ': 0x73, 'Σ': 0x53, 'τ': 0x74,
  'φ': 0x66, 'ϕ': 0x6a, 'Φ': 0x46, 'ω': 0x77, 'Ω': 0x57, '√': 0xd6, '≤': 0xa3, '≥': 0xb3, '≈': 0xbb, '≠': 0xb9, '∞': 0xa5, '→': 0xae, '←': 0xac, '∑': 0xe5 };
const esc = (c) => (c === 0x28 || c === 0x29 || c === 0x5c ? '\\' + String.fromCharCode(c) : c < 0x20 || c > 0x7e ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c));
// ZapfDingbats karşılıkları (uygunluk işaretleri; yalnız opts.ding ile — sayfaya /F4 kaynağı eklenmelidir: buildPdf pages[i].dingbats)
export const DING = { '✓': 0x33, '✔': 0x34, '✗': 0x37, '✘': 0x38 };
/** Metni Helvetica / Symbol (/ ZapfDingbats) parçalarına ayırıp PDF metin operatörleri üretir */
export function textOps(s, fs, bold = false, { ding = false } = {}) {
  const runs = [];
  for (const ch of s) {
    const sym = ding && DING[ch] !== undefined ? 2 : SYM[ch] !== undefined ? 1 : 0;
    const last = runs[runs.length - 1];
    if (last && last.sym === sym) last.s += ch; else runs.push({ sym, s: ch });
  }
  return runs.map((r) => r.sym === 2 ? `/F4 ${n(fs)} Tf (${[...r.s].map((ch) => esc(DING[ch])).join('')}) Tj`
    : r.sym ? `/F2 ${n(fs)} Tf (${[...r.s].map((ch) => esc(SYM[ch])).join('')}) Tj` : `/${bold ? 'F3' : 'F1'} ${n(fs)} Tf (${encText(r.s)}) Tj`).join(' ');
}
function encText(s) {
  let out = '';
  for (const ch of s) {
    let c = TR[ch] ?? W1252[ch];
    if (c == null) { const u = ch.codePointAt(0); c = u < 256 && !(u >= 0x80 && u < 0xa0) && ![0xd0, 0xdd, 0xde, 0xf0, 0xfd, 0xfe].includes(u) ? u : 0x3f; }
    if (c === 0x28 || c === 0x29 || c === 0x5c) out += '\\' + String.fromCharCode(c);
    else if (c < 0x20 || c > 0x7e) out += '\\' + c.toString(8).padStart(3, '0');
    else out += String.fromCharCode(c);
  }
  return out;
}

const n = (v) => (Math.abs(v) < 1e-9 ? '0' : (+(v > 1e12 ? 1e12 : v < -1e12 ? -1e12 : v).toFixed(3)).toString()); // üslü yazım (1e+21) PDF'te geçersizdir
const n5 = (v) => (Math.abs(v) < 5e-6 ? '0' : (+v.toFixed(5)).toString().replace(/^(-?)(\d)e-5$/, '$10.0000$2')); // dönüşüm katsayısı: uzun yazıda 0,1 mm kaymasın
/** Ü4.1 / u4-plot: SVG çevirici (src/plot/svg.js) metin kodlamasını geri çözmek için */
export const PDF_ENC = Object.freeze({ TR, W1252, SYM, DING });
/** Ü4.1: katman yazdırılır mı — "Yazdırma" bayrağı kapalı (L.plot === false) ya da Defpoints katmanı ÇİZİLMEZ (AutoCAD gibi) */
export { isPlotLayer };
/** Ü4.1: gri tonlama (grayscale) — algısal parlaklık (Rec. 601) */
export function grayOf(hex) {
  const [r, g, b] = hexToRgb(hex);
  const v = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
  return '#' + v.toString(16).padStart(2, '0').repeat(3);
}

/** Karakter Helvetica (cp1254 + Türkçe farkları) ya da Symbol ile yazılabiliyor mu (yoksa encText "?" basar) */
export function hasBuiltinGlyph(ch) {
  if (TR[ch] !== undefined || W1252[ch] !== undefined || SYM[ch] !== undefined) return true;
  const u = ch.codePointAt(0);
  return u < 256 && !(u >= 0x80 && u < 0xa0) && ![0xd0, 0xdd, 0xde, 0xf0, 0xfd, 0xfe].includes(u);
}
/** Dizgide yerleşik yazı tiplerinin basamadığı (gömülü Unicode yazı tipi gerektiren) karakter var mı */
export const needsUnicodeFont = (s) => { for (const ch of String(s ?? '')) if (!hasBuiltinGlyph(ch)) return true; return false; };

/**
 * Ü4.6: Saydamlık (0..1 örtücülük). Nesne saydamlığı DXF 440 biçiminde (0x02000000 | alfa) ya da libredwg'nin DWG
 * biçiminde (transparencyType 2/3 + alfa baytı) ise o; değilse katman saydamlığı (%0..90). ByLayer / ByBlock → katman.
 * Paketlenmemiş küçük alfa (< 20; AutoCAD'in en düşüğü 25 = %90) alfa değil, eski ayrıştırıcının verdiği tür baytıdır
 * (önceki sürümlerle kaydedilmiş .vcad'lerde 2 bulunur) → yok sayılır, nesne neredeyse görünmez basılmaz.
 */
export function primAlpha(e, layer) {
  const et = e?.transparency;
  if (typeof et === 'number' && (et & 0x02000000)) return Math.max(0, Math.min(1, (et & 0xff) / 255));
  if (typeof et === 'number' && (e.transparencyType === 3 || e.transparencyType === 2) && et >= 20 && et <= 255) return et / 255;
  const lt = +layer?.transparency || 0;
  return lt > 0 ? 1 - Math.min(90, lt) / 100 : 1;
}

/**
 * @param {import('./document.js').CadDocument} doc
 * @param {object} o
 * @param {number[]} o.window [x0,y0,x1,y1] çizim koordinatı
 * @param {string} o.paper A4..A0
 * @param {boolean} o.landscape
 * @param {number|null} o.scaleN 1:N (null = sığdır)
 * @param {boolean} o.mono siyah-beyaz
 * @param {number} o.lineMm varsayılan çizgi kalınlığı (mm)
 * @param {boolean} o.useLw nesne çizgi kalınlıklarını kullan
 * @param {object} [o.title] {project, drawing, author, date}
 * @param {(p)=>number[]|null} o.dashFor (renderer.dashFor benzeri, birim başına desen)
 * Ü4.1 / Ü4.3 / Ü4.5 (u4-plot; hepsi isteğe bağlı, verilmezse eski çıktı — yalnız NoPlot/Defpoints artık çizilmez):
 * @param {number[]} [o.paperSize] [a, b] mm özel kâğıt (PAPERS yerine; yön o.landscape ile)
 * @param {number[]} [o.margins] [sol, alt, sağ, üst] mm (o.margin yerine; yazdırılabilir alan)
 * @param {number} [o.fitPad] sığdırmada kenar payı oranı (varsayılan model 0.04, pafta 0)
 * @param {boolean} [o.center] false: pencerenin sol-alt köşesi yazdırılabilir alanın köşesine + o.offset (mm)
 * @param {number[]} [o.offset] [dx, dy] mm çizim kaydırma (center false iken)
 * @param {boolean} [o.upsideDown] sayfayı 180° döndür
 * @param {number} [o.lwScale] çizgi kalınlığı çarpanı (scale lineweights)
 * @param {'color'|'mono'|'gray'} [o.colorMode] renk kipi (o.mono = 'mono')
 * @param {boolean} [o.plotHidden] true: NoPlot/Defpoints katmanları da çizilir (PUBLISH "Çizdirilmeyen katmanları atla" kapalıyken)
 * @param {number} [o.unitMm] 1 çizim biriminin mm karşılığı (verilmezse doc.units). Paftada kâğıt birimi: 1 ya da 25,4 (INSUNITS'ten bağımsız)
 * @param {boolean} [o.paperLast] pafta: kâğıt alanı nesneleri pencerelerden SONRA çizilir
 * @param {object|null} [o.plotStyle] Ü4.4 çizim stili tablosu (src/plotstyle/model.js makeTable kaydı ya da makeStyler sonucu).
 *        Verilmezse (undefined) EXT.plotStyleFor(doc, o) sorulur (src/ext/plotstyles.js: çizimin etkin tablosu); null = tablo yok; işlev ((p, ctx) => ({color?, lw?}|null)) = basit stil kancası (Ü4.1).
 *        Tablo varken o.mono yok sayılır: renk, yoğunluk, gri ton, kalınlık, sabit çizgi tipi, uç/birleşim ve dolgu tablodan gelir.
 * @returns {Promise<{bytes:Uint8Array, scaleText:string}>}
 */
async function pageContent(doc, o) {
  plotHooks(doc, o);
  let [PW, PH] = Array.isArray(o.paperSize) && o.paperSize[0] > 0 && o.paperSize[1] > 0 ? [Math.max(o.paperSize[0], o.paperSize[1]), Math.min(o.paperSize[0], o.paperSize[1])] : PAPERS[o.paper] || PAPERS.A3;
  if (!o.landscape) [PW, PH] = [PH, PW];
  const margin = o.margin ?? 10, titleH = o.title ? 18 : 0;
  const mg = Array.isArray(o.margins) && o.margins.length === 4 && o.margins.every(Number.isFinite) ? o.margins.map((v) => Math.max(0, v)) : [margin, margin, margin, margin];
  const ax0 = mg[0], ay0 = mg[1] + titleH, ax1 = PW - mg[2], ay1 = PH - mg[3]; // çizim alanı (mm, alt-sol orijin)
  const unitMm = o.unitMm > 0 ? +o.unitMm : unitToMeter(doc.units) * 1000;
  const [x0, y0, x1, y1] = o.window || [0, 0, PW / unitMm, PH / unitMm]; // çizilecek nesne yok (boş model / pafta): boş sayfa
  const w = Math.max(1e-9, x1 - x0), h = Math.max(1e-9, y1 - y0);
  let k; // kâğıt mm / çizim birimi (pencere içinde yeniden atanır)
  if (o.scaleN) k = unitMm / o.scaleN;
  else k = Math.min((ax1 - ax0) / w, (ay1 - ay0) / h) * (1 - Math.max(0, Math.min(0.5, o.fitPad ?? (o.layout ? 0 : 0.04)))); // varsayılan %4 kenar payı
  const scaleText = o.scaleN ? formatN(o.scaleN) : fitScaleText(unitMm / k);
  const off = Array.isArray(o.offset) ? [+o.offset[0] || 0, +o.offset[1] || 0] : [0, 0];
  const cxw = (x0 + x1) / 2, cyw = (y0 + y1) / 2;
  // center false: pencerenin sol-alt köşesi yazdırılabilir alanın köşesine (+ kaydırma) gelir (AutoCAD plot offset)
  const cxp = o.center === false ? ax0 + off[0] + (w * k) / 2 : (ax0 + ax1) / 2, cyp = o.center === false ? ay0 + off[1] + (h * k) / 2 : (ay0 + ay1) / 2;
  let X = (x) => (cxp + (x - cxw) * k) * PT, Y = (y) => (cyp + (y - cyw) * k) * PT;

  const ops = [];
  if (o.upsideDown) ops.push(`q -1 0 0 -1 ${n(PW * PT)} ${n(PH * PT)} cm`); // ters çevir (180°)
  ops.push('1 J 1 j');
  // kırpma: çizim alanı
  ops.push(`q ${n(ax0 * PT)} ${n(ay0 * PT)} ${n((ax1 - ax0) * PT)} ${n((ay1 - ay0) * PT)} re W n`);
  // Ekran / Pencere / Sınırlar alanı: kâğıtta yer kalsa da alanın dışı çizdirilmez (AutoCAD)
  if (o.clipWindow) ops.push(`${n(X(x0))} ${n(Y(y0))} ${n(X(x1) - X(x0))} ${n(Y(y1) - Y(y0))} re W n`);
  let vbox = o.clipWindow ? [x0, y0, x1, y1] : [cxw + (ax0 - cxp) / k, cyw + (ay0 - cyp) / k, cxw + (ax1 - cxp) / k, cyw + (ay1 - cyp) / k]; // görünen çizim kutusu (tarama çizgileri)
  const layerCol = (name) => doc.layers.get(name)?.color || '#ffffff';
  let curStroke = '', curFill = '', curW = -1, curDash = '', curCap = 1, curJoin = 1;
  // Ü4.4: çizim stili tablosu (CTB/STB) — st: geçerli ilkelin stili (drawDoc döngüsünde atanır)
  const styleHook = typeof o.plotStyle === 'function' ? o.plotStyle : null; // Ü4.1 basit stil kancası
  let PS = styleHook ? null : o.plotStyle;
  if (PS === undefined) { try { PS = EXT.plotStyleFor ? EXT.plotStyleFor(doc, o) : null; } catch (err) { console.warn('Çizim stili tablosu', err); PS = null; } }
  if (PS && typeof PS.resolve !== 'function') PS = PS.styles ? makeStyler(PS) : null;
  let st = null;
  const setCapJoin = () => {
    const J = (st && PS.cap(st)) ?? 1, jn = (st && PS.join(st)) ?? 1;
    if (J !== curCap) { ops.push(`${J} J`); curCap = J; }
    if (jn !== curJoin) { ops.push(`${jn} j`); curJoin = jn; }
  };
  const capJoin = (v) => { if (v !== curCap) { ops.push(`${v} J`); curCap = v; } if (v !== curJoin) { ops.push(`${v} j`); curJoin = v; } };
  const shadings = []; // sayfa kaynakları: gradyan gölgelemeleri
  // Ü4.6: PDF katmanları (OCG, katman başına), saydamlık (ExtGState), raster görüntü (IMAGE / OLE önizlemesi) ve gömülü font
  const ocgs = [], ocByKey = new Map(), extG = new Map(), imgReq = [], fontRes = new Set();
  let curOc = null, curAlpha = 1;
  const closeOc = () => { if (curOc) { ops.push('EMC'); curOc = null; } };
  const setOc = (layer) => {
    if (!o.ocg) return;
    const key = `${o.ocgGroup ?? ''}\u0000${layer ?? '0'}`;
    let res = ocByKey.get(key);
    if (!res) { res = `OC${ocgs.length}`; ocByKey.set(key, res); ocgs.push({ res, key, name: String(layer ?? '0'), group: o.ocgGroup ?? '' }); }
    if (res === curOc) return;
    closeOc(); ops.push(`/OC /${res} BDC`); curOc = res;
  };
  const setAlpha = (a) => {
    a = Math.round(Math.max(0, Math.min(1, a)) * 100);
    if (a === curAlpha) return;
    const nm = `GA${a}`;
    if (!extG.has(nm)) extG.set(nm, `/${nm} << /Type /ExtGState /CA ${n(a / 100)} /ca ${n(a / 100)} >>`);
    ops.push(`/${nm} gs`); curAlpha = a;
  };
  curAlpha = 100;
  const rgb = (hex) => hexToRgb(hex).map((v) => n(v / 255)).join(' ');
  const cmode = o.colorMode || (o.mono ? 'mono' : 'color');
  let sty = null; // geçerli ilkelin çizim stili (o.plotStyle işlev ise)
  // u2-2-ole-onizleme: tc (OLE önizlemesinin gerçek rengi) çizim stiliyle değişmez; siyah-beyaz ve gri kipte griye indirgenir
  const colorOf = (p) => (p.tc ? (cmode === 'color' ? p.tc : oleGray(p.tc)) : st ? PS.color(st, displayColor(p.color || layerCol(p.cl ?? p.layer), false)) : sty?.color ? sty.color : cmode === 'mono' ? '#000000' : cmode === 'gray' ? grayOf(displayColor(p.color || layerCol(p.cl ?? p.layer), false)) : displayColor(p.color || layerCol(p.cl ?? p.layer), false));
  const images = [], imgBySrc = new Map(); // u2-2-ole-onizleme: sayfa görüntü XObject'leri (buildPdf pages[i].images)
  let monoGs = false; // u2-2-ole-onizleme-fix: siyah-beyaz JPEG örtüsü için /GSmono grafik durumu gerekli mi
  const setStroke = (hex) => { if (hex !== curStroke) { ops.push(`${rgb(hex)} RG`); curStroke = hex; } };
  const setFill = (hex) => { if (hex !== curFill) { ops.push(`${rgb(hex)} rg`); curFill = hex; } };
  const setW = (mm) => { if (Math.abs(mm - curW) > 1e-6) { ops.push(`${n(mm * PT)} w`); curW = mm; } };
  const setDash = (arr) => { const s = arr ? `[${arr.map(n).join(' ')}] 0 d` : '[] 0 d'; if (s !== curDash) { ops.push(s); curDash = s; } };
  let winBox = [x0, y0, x1, y1]; // çizdirilen model dikdörtgeni (XLINE / RAY buna kırpılır)
  let inWin = (b) => !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1);

  const lwk = o.lwScale > 0 ? o.lwScale : 1;
  const LWT = (p) => {
    if (st) { const v = PS.lineweight(st); if (v != null) return v * lwk; }
    if (sty?.lw > 0) return sty.lw * lwk;
    if (!o.useLw && !st) return o.lineMm * lwk; // tablo uygulanırken nesne kalınlıkları her zaman çizdirilir (AutoCAD gibi)
    const L = doc.layers.get(p.wl ?? p.layer);
    const v = p.lw ?? L?.lw;
    return (v == null || v < 0 ? o.lineMm : Math.max(0.05, v / 100)) * lwk;
  };
  let ltk = null; // PSLTSCALE=1 iken pafta penceresinde desen ölçeği: kâğıt k (pencere ölçeğinden bağımsız)
  const lts = (o.layout?.modelDoc || doc).ltscale || 1; // LTSCALE çizimindir (pafta belgesindeki kopya eski kalabilir)
  const ltDef = (p) => { const name = p.lt ?? doc.layers.get(p.tl ?? p.layer)?.lt; return name ? doc.ltypes.get(name) : null; };
  /** Desen boyu (çizim birimi): sonsuz doğrunun kesikleri baz noktasından sayılır */
  const dashUnits = (p) => (ltDef(p)?.total > 0 ? (ltDef(p).total * lts * (p.lts || 1) * (ltk ?? k)) / k : 0);
  const dashPt = (p) => {
    if (st) { const d = PS.dash(st); if (d !== undefined) return d && d.map((v) => v * PT); } // sabit (kâğıt) çizgi tipi
    const L = doc.layers.get(p.tl ?? p.layer);
    const name = p.lt ?? L?.lt;
    if (!name || name === 'CONTINUOUS' || name === 'BYLAYER' || name === 'BYBLOCK') return null;
    const def = doc.ltypes.get(name);
    if (!def?.total) return null;
    const f = lts * (p.lts || 1) * (ltk ?? k) * PT;
    if (def.total * f < 1.5) return null;
    const arr = [];
    for (const v of def.pattern) { const len = v > 0 ? v * f : v === 0 ? 0.3 : -v * f; const kind = v >= 0 ? 'd' : 'g'; if (arr.length && arr.at(-1).k === kind) arr.at(-1).v += len; else arr.push({ k: kind, v: len }); }
    if (arr[0]?.k === 'g') { arr.push(arr.shift()); if (arr.length > 1 && arr.at(-2).k === 'g') arr.at(-2).v += arr.pop().v; } // boşlukla başlayan desen: boşluklar birleşir
    if (arr.length % 2) arr.push({ k: 'g', v: 0 });
    return arr.map((a) => a.v);
  };

  // Ü4.6: gömülü Unicode yazı tipleri (src/ttf.js EmbeddedFont; önizlemede src/plot/svgfont.js SvgFont). Dizi: karakter ilk bulunduğu yazı tipiyle basılır
  const EFA = (Array.isArray(o.font) ? o.font : [o.font]).filter((f) => f && typeof f.encode === 'function'), EFS = EFA;
  /** Yazının Tf/Tj işleçleri ve genişliği (pt). size: büyük harf yüksekliği, fs: Helvetica punto */
  // Gömülen temel yazı tipinin (Liberation) büyük harfi Helvetica'nınkinden alçaktır: punto büyütülür, genişlik Tz ile aynı kalır
  const BK = o.keepContent ? null : await baseFonts(), bk = BK ? 0.718 / (BK.regular.capHeight / BK.regular.unitsPerEm) : 1;
  const baseOps = (s, fs, bold) => (bk === 1 ? textOps(s, fs, bold) : `${n(100 / bk)} Tz ${textOps(s, fs * bk, bold)} 100 Tz`);
  const textBody = (str, size, fs = size / 0.718, bold = false, hidden = false) => {
    const EFS = hidden ? EFA.filter((f) => !f.type3) : EFA; // Type 3 yazı tipi görünmez kipte (3 Tr) de boyanır
    const bw = bold ? 1.06 : 1; // Helvetica-Bold ≈ %6 geniş
    if (!EFS.length || !(o.fontMode === 'always' || needsUnicodeFont(str))) return { body: baseOps(str, fs, bold), w: textWidth(str, size) * bw };
    let runs = [];
    if (EFS[0].svg) runs = [{ f: EFS[0], s: String(str), u: null }]; // biçimlendirme ve sıra tarayıcıda
    else for (const x of visualText(str)) { // gömülü yazı tipinde olan karakterler bir koşu, olmayanlar Helvetica / Symbol koşusu
      let c = x.ch, f = EFS.find((q) => q.has(c)) || null;
      if (!f && x.b) { c = x.b2 ? x.b2 + x.b : x.b; f = EFS.find((q) => q.has(x.b)) || null; } // sunum biçimi yok: yalın harf
      if (!f && /\s/.test(c)) { f = EFS.find((q) => q.has(' ')) || null; if (f) c = ' '; }
      const last = runs[runs.length - 1], cs = [...c], us = cs.length > 1 ? cs : [x.u];
      if (last && last.f === f) { last.s += c; last.u.push(...us); } else runs.push({ f, s: c, u: us });
    }
    let w = 0;
    const body = runs.map((r) => {
      if (!r.f) { w += textWidth(r.s, size) * bw; return baseOps(r.s, fs, bold); }
      const efs = size / r.f.capRatio; w += r.f.widthEm(r.s) * efs; fontRes.add(r.f.res);
      return `/${r.f.res} ${n(efs)} Tf ${r.f.encode(r.s.replace(/\s/g, ' '), r.u)} Tj`;
    }).join(' ');
    return { body, w };
  };
  /** SHX stili: ekrandaki gibi tek çizgili glifler (nesnenin çizgi kalınlığıyla) + aranabilir görünmez yazı */
  const emitShx = (p, col, size) => {
    const L = layoutShx(p.sx, p.bx, p.str);
    const q = size / L.above, w = L.width * q, wf = p.wf || 1, tk = Math.tan(p.obl || 0), c = Math.cos(p.rot), si = Math.sin(p.rot);
    const dx = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0, dy = p.va === 'top' ? -size : p.va === 'middle' ? -size / 2 : p.va === 'bottom' ? L.below * q : 0;
    const x0 = X(p.x), y0 = Y(p.y);
    const at = (x, y) => { const v = y * q + dy, u = (x * q + dx) * wf + tk * v; return `${n(x0 + u * c - v * si)} ${n(y0 + u * si + v * c)}`; };
    setStroke(col); setW(LWT(p)); setDash(null); if (PS) setCapJoin(); else capJoin(1);
    const s = [];
    for (const g of L.paths) for (let i = 0; i < g.length; i += 2) s.push(`${at(g[i], g[i + 1])} ${i ? 'l' : 'm'}`);
    if (s.length) ops.push(s.join(' ') + ' S');
    if (EFS[0]?.svg) return;
    const T = textBody(p.str, size, undefined, false, true), k1 = T.w > 0 ? (w / T.w) * wf : wf; // görünmez yazı çizgilerle aynı genişliğe yayılır
    ops.push(`BT 3 Tr ${n5(c * k1)} ${n5(si * k1)} ${n5(c * tk - si)} ${n5(si * tk + c)} ${at(0, 0)} Tm ${T.body} 0 Tr ET`);
  };
  const emitText = (p, col) => {
    const size = p.h * k * PT * 1.0; // yazı yüksekliği ≈ büyük harf yüksekliği
    if (!(size >= 0.05) || ![p.x, p.y, p.rot || 0].every(Number.isFinite)) return; // küçük yazı da basılır (PDF'te yakınlaştırılınca okunur)
    // SHX'te bulunmayan (ekranda "?" olan) Unicode karakterler varsa ve TrueType yazı tipi kapsıyorsa yazı onunla basılır
    if (p.sx && shxEnabled() && !(EFS.length && needsUnicodeFont(p.str) && layoutShx(p.sx, p.bx, p.str).missing && [...p.str].every((ch) => /\s/.test(ch) || hasBuiltinGlyph(ch) || EFS.some((f) => f.has(ch))))) { emitShx(p, col, size); return; }
    setFill(col);
    const T = textBody(p.str, size, undefined, !!p.fb); // Helvetica büyük harf yüksekliği ≈ 0.718 em
    const wdt = T.w * (p.wf || 1);
    let dx = p.ha === 'center' ? -wdt / 2 : p.ha === 'right' ? -wdt : 0;
    let dy = p.va === 'middle' ? -size / 2 : p.va === 'top' ? -size : p.va === 'bottom' ? size * 0.25 : 0;
    const c = Math.cos(p.rot), si = Math.sin(p.rot), wf = p.wf || 1, tk = Math.tan(p.obl || 0) + (p.fi ? 0.2126 : 0); // italik: Helvetica-Oblique gibi 12° eğik
    const tx = X(p.x) + dx * c - dy * si, ty = Y(p.y) + dx * si + dy * c;
    // Tm = döndürme · [wf tan(eğiklik); 0 1] — genişlik faktörü ve eğiklik (eğim açısı genişlikten bağımsız)
    ops.push(`BT ${n5(c * wf)} ${n5(si * wf)} ${n5(c * tk - si)} ${n5(si * tk + c)} ${n(tx)} ${n(ty)} Tm ${T.body} ET`);
  };
  // Ü4.4: CTB araması için nesnenin ACI indeksi (renkten giden arama 10/50/…/255'i 1..7'den ayıramaz). İpucu yalnız
  // ilkelin rengiyle tutarlıysa kullanılır (makeStyler.resolve denetler): varlığın kendi colorIndex'i, ilkel katman
  // rengindeyse katmanın aci/colorIndex alanı (document.js load yalnız ikiz indekslerde yazar).
  const aciHint = (D, e, p) => {
    if (!PS || PS.kind !== 'ctb') return undefined;
    if (p.color) { const ci = e?.colorIndex; return ci >= 1 && ci <= 255 && e.type !== 'INSERT' ? ci : undefined; } // blok içi varlıkların indeksi bilinmez
    const L = D.layers.get(p.cl ?? p.layer);
    return L?.aci ?? L?.colorIndex;
  };
  // POINT işareti (PDMODE / PDSIZE; renderer.js pointMark ile aynı biçim). PDSIZE ≤ 0: çizim alanı / pencere yüksekliğinin yüzdesi
  let ptH = h * k * PT;
  const pointPath = (s, x, y, mode, size) => {
    const m = mode & 31, r = (size > 0 ? size * k * PT : ((size < 0 ? -size : 5) / 100) * ptH) / 2;
    const seg = (a, b, c, d) => s.push(`${n(x + a)} ${n(y + b)} m ${n(x + c)} ${n(y + d)} l`);
    if (m === 0) seg(0, 0, 0.2, 0); // nokta: kalınlık çapında
    else if (m === 2) { seg(-r, 0, r, 0); seg(0, -r, 0, r); } else if (m === 3) { seg(-r, -r, r, r); seg(-r, r, r, -r); } else if (m === 4) seg(0, 0, 0, r / 2);
    if (mode & 32) { for (let i = 0; i < 36; i++) s.push(`${n(x + (r / 2) * Math.cos((i * Math.PI) / 18))} ${n(y + (r / 2) * Math.sin((i * Math.PI) / 18))} ${i ? 'l' : 'm'}`); s.push('h'); }
    if (mode & 64) s.push(`${n(x - r / 2)} ${n(y - r / 2)} m ${n(x + r / 2)} ${n(y - r / 2)} l ${n(x + r / 2)} ${n(y + r / 2)} l ${n(x - r / 2)} ${n(y + r / 2)} l h`);
  };
  const drawDoc = (D, annoView = annoViewOf(D)) => { // anno/annoscale: ANNOALLVISIBLE / pencere ölçeği (görüntü dönüşümü)
  const noPlot = new Set(), dMode = displayModes(D), offPlot = (n) => noPlot.size > 0 && noPlot.has(n);
  if (!o.plotHidden) for (const [name, L] of D.layers || []) if (!isPlotLayer(name, L)) noPlot.add(name);
  for (const id of D.order) {
    let it = D.items.get(id);
    if (!(it?.bbox || it?.inf) || D._isoHidden?.has(id)) continue; // HIDEOBJECTS: gizli nesne çizdirilmez
    if (annoView && it.e?._anno) { const v = annoView(it); if (!(v?.bbox || (v && it.inf))) continue; if (v !== it) it = { id, e: it.e, prims: v.prims, bbox: v.bbox, inf: it.inf }; }
    if (offPlot(it.e?.layer) || (it.e && o.skipLayer?.(it.e.layer, D))) continue; // blok başvurusunun (ölçü, tablo…) kendi katmanı yazdırılmıyorsa içindekiler de (AutoCAD)
    const shown = it.bbox && inWin(it.bbox);
    if (!shown && !it.inf) continue;
    for (let p of dMode ? displayPrims(it.prims, dMode, it.e?.type) : it.prims) {
      const inf = p.infinite;
      if (inf ? !(p = clipInf(p, winBox, dashUnits(p))) : !shown) continue;
      if (!D.primVisible(p) || p.oleFrame || p.noplot) continue; // u2-2-ole-onizleme: OLE çerçevesi çizdirilmez (AutoCAD OLEFRAME=2)
      if (offPlot(p.layer) || viaSome(p, offPlot)) continue; // Ü4.1: NoPlot / Defpoints (iç içe bloğun katmanı da)
      if (o.skipLayer && (o.skipLayer(p.layer, D) || viaSome(p, (l) => o.skipLayer(l, D)))) continue; // Ü4.6: yayınlama süzgeci (ör. çizdirilmeyen katmanlar)
      sty = styleHook ? styleHook(p, { doc: D, layer: D.layers.get(p.layer) || null }) || null : null;
      st = PS ? PS.resolve({ hex: p.color || (D.layers.get(p.cl ?? p.layer)?.color || '#ffffff'), aci: aciHint(D, it.e, p), layer: p.layer, styleName: p.plotStyle ?? it.e?.plotStyle }) : null;
      const col = colorOf(p);
      setOc(p.layer);
      { // altlık resmin kendi soluklaştırması "Saydamlığı çizdir" kapalıyken de geçerlidir (AutoCAD resim Fade gibi); yoksa altındaki çizimi örterdi
        const al = o.transparency ? primAlpha(it.e, D.layers.get(p.layer)) : 1;
        setAlpha(p.t === 'img' ? Math.min(al, p.alpha ?? 1) : al);
      }
      if (p.t === 'img' && p.ole) { // u2-2-ole-onizleme: OLE önizleme resimleri
        let im = imgBySrc.get(p.src);
        if (im === undefined) { im = pdfImageOf(p.src, `Im${images.length}`, { mono: cmode !== 'color' }); imgBySrc.set(p.src, im); if (im) images.push(im); }
        if (!im) continue;
        const ox = X(p.o[0]), oy = Y(p.o[1]);
        const cm = `${n(X(p.o[0] + p.u[0] * p.W) - ox)} ${n(Y(p.o[1] + p.u[1] * p.W) - oy)} ${n(X(p.o[0] + p.v[0] * p.H) - ox)} ${n(Y(p.o[1] + p.v[1] * p.H) - oy)} ${n(ox)} ${n(oy)} cm`;
        ops.push(`q ${cm} /${im.name} Do Q`);
        // u2-2-ole-onizleme-fix: siyah-beyazda renkli kalan JPEG (DCT) resmin üstüne Saturation karışımlı gri örtü: alttaki
        // renkler aynı parlaklıkta griye iner (ISO 32000-1 §11.3.5.3). BMP zaten DeviceGray çıkar.
        if (cmode !== 'color' && im.filter === 'DCT') { monoGs = true; ops.push(`q ${cm} /GSmono gs 0.5 g 0 0 1 1 re f Q`); curFill = ''; }
        continue;
      }
      if (p.t === 'img') { // raster görüntü: birim kare → piksel eksenleri (çözümleme sayfa sonunda; olmazsa yalnız çerçeve kalır)
        if (o.images === false || !p.src) continue;
        const { o: q0, u, v, W, H } = p;
        const x0 = X(q0[0]), y0 = Y(q0[1]);
        const nm = `Px${imgReq.length}`;
        imgReq.push({ name: nm, src: p.src, prim: p, at: ops.length });
        let cl = ''; // Ü2.4: kırpma bölgeleri (tek–çift, kesişim)
        for (const rings of p.clips || []) cl += rings.map((r) => { let s = ''; for (let i = 0; i < r.length; i += 2) s += `${n(X(r[i]))} ${n(Y(r[i + 1]))} ${i ? 'l' : 'm'} `; return `${s}h `; }).join('') + 'W* n ';
        ops.push(`q ${cl}${n(X(q0[0] + u[0] * W) - x0)} ${n(Y(q0[1] + u[1] * W) - y0)} ${n(X(q0[0] + v[0] * H) - x0)} ${n(Y(q0[1] + v[1] * H) - y0)} ${n(x0)} ${n(y0)} cm /${nm} Do Q`);
        continue;
      }
      if (p.t === 'pl') {
        if (inf) ops.push(`q ${n(X(winBox[0]))} ${n(Y(winBox[1]))} ${n(X(winBox[2]) - X(winBox[0]))} ${n(Y(winBox[3]) - Y(winBox[1]))} re W n`); // desen bazdan başlar: pencere dışına taşan başlangıç kesilir
        const lwt = LWT(p), wide = p.width * k > lwt; // genişlikli polyline: uçlar düz, köşeler gönyeli (AutoCAD); çizgi kalınlığı değil geometri
        setStroke(col); setW(wide ? p.width * k : lwt); setDash(dashPt(p)); if (wide) capJoin(0); else if (PS) setCapJoin(); else capJoin(1);
        const s = [];
        if (p.point) { pointPath(s, X(p.pts[0]), Y(p.pts[1]), +D.header?.PDMODE || 0, +D.header?.PDSIZE || 0); if (!s.length) continue; }
        else {
          const pts = smoothArcs(p.pts, k); // büyük yarıçaplı yay kâğıtta çokgen görünmesin
          let lx = NaN, ly = NaN;
          for (let i = 0; i < pts.length; i += 2) {
            const x = X(pts[i]), y = Y(pts[i + 1]);
            if (!Number.isFinite(x + y)) continue; // bozuk koordinat dosyayı geçersiz kılmasın
            if (s.length && Math.abs(x - lx) < 0.05 && Math.abs(y - ly) < 0.05 && i < pts.length - 2) continue;
            s.push(`${n(x)} ${n(y)} ${s.length ? 'l' : 'm'}`); lx = x; ly = y;
          }
          if (!s.length) continue;
          if (p.closed) s.push('h');
        }
        ops.push(s.join(' ') + ' S');
        // karmaşık çizgi tipi: gömülü yazılar (desen evresi ekrandaki ile aynı)
        if (curDash !== '[] 0 d' && ltDef(p)?.elems) for (const q of ltypeTextsFor(p, ltDef(p), lts * (p.lts || 1) * (ltk ?? k) / k, doc.textStyles)) emitText({ ...q, ha: 'left', va: 'alphabetic' }, col);
        if (inf) { ops.push('Q'); curStroke = ''; curW = -1; curDash = ''; curFill = ''; curCap = null; curJoin = null; }
      } else if (p.t === 'fill' || p.t === 'wipe') {
        if (p.wd || !p.rings.every((r) => r.every(Number.isFinite))) continue; // wd: ardından aynı genişlikte çizilen polyline (saydamken iki kat koyu olmasın)
        const rings = p.rings.map((r) => smoothArcs(r, k)), path = rings.map((r) => { const s = []; for (let i = 0; i < r.length; i += 2) s.push(`${n(X(r[i]))} ${n(Y(r[i + 1]))} ${i ? 'l' : 'm'}`); return s.join(' ') + ' h'; }).join(' ');
        if (p.t === 'wipe') { setFill('#ffffff'); ops.push(path + ' f'); continue; } // WIPEOUT: kâğıt rengiyle örter (çizim sırası korunur)
        if (p.gradient && (st ? isObjColor(st.color) : cmode !== 'mono')) { // gradyan: sınırla kırpılmış PDF gölgelemesi (ShadingType 2/3, src/hatchpat.js pdfShading); tablo sabit renk verirse ya da siyah-beyazda düz dolgu
          const sh = pdfShading(gradientPaint(p.rings, p.gradient), X, Y, st ? !!(st.colorPolicy & 2) : cmode !== 'color');
          if (sh) { const nm = `Sh${shadings.length}`; shadings.push(`/${nm} ${sh}`); ops.push(`q ${path} W* n /${nm} sh Q`); continue; }
        }
        const pat = !p.hatch && st ? PS.fill(st) : null;
        if (pat) { // Ü4.4: tablo dolgu deseni (kâğıt ölçekli), sınırla kırpılır
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (const r of p.rings) for (let i = 0; i < r.length; i += 2) { const x = X(r[i]), y = Y(r[i + 1]); if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
          const body = Number.isFinite(bx0) ? pdfFillPattern(pat, [bx0, by0, bx1, by1], PT, n) : '';
          if (body) { ops.push(`q ${path} W* n ${rgb(col)} RG`, body, 'Q'); curStroke = ''; curW = -1; curDash = ''; curFill = ''; curCap = null; curJoin = null; }
          continue;
        }
        if (!p.hatch) { setFill(col); ops.push(path + ' f*'); continue; }
        // desen: sınır içine kırpılmış çizgiler
        if (denseHatch(p, k)) { setFill(col); ops.push(path + ' f*'); continue; } // çizgiler kâğıtta birleşir: dolu alan (kaybolmaz)
        const lines = plotHatchSegments(rings.some((r, i) => r !== p.rings[i]) ? { ...p, rings } : p, { k, clip: vbox }).segs; // yalnız görünen kısım; bütçe aşılırsa seyreltilir (hatchplot.js)
        if (!lines.length) continue;
        setStroke(col); setW(LWT(p)); setDash(null); // AutoCAD: tarama çizgileri de nesne / katman kalınlığıyla
        if (PS) setCapJoin(); else capJoin(1);
        if (curCap !== 1 && lines.some((q) => q[0] === q[2] && q[1] === q[3])) capJoin(1); // desen noktası (sıfır boy) yalnız yuvarlak uçla görünür
        ops.push(`q ${path} W* n`);
        const s = [];
        for (const [ax, ay, bx, by] of lines) s.push(`${n(X(ax))} ${n(Y(ay))} m ${n(X(bx))} ${n(Y(by))} l`);
        ops.push(s.join(' ') + ' S Q');
        curStroke = ''; curW = -1; curDash = ''; curFill = ''; curCap = null; curJoin = null;
      } else if (p.t === 'text') emitText(p, col);
      else if (p.t && EXT.pdfPrimEmitters?.[p.t]) { // Ü4.6: eklenti ilkel türü (ör. OLE nesnesi) — işlev PDF işleçleri döndürür
        try { const r = EXT.pdfPrimEmitters[p.t](p, { X, Y, k, PT, n, color: col, mono: o.mono }); if (typeof r === 'string' && r) { ops.push(r); curStroke = ''; curW = -1; curDash = ''; curFill = ''; } } catch (err) { console.warn('PDF ilkel kancası hatası', err); }
      }
    }
  }
  };
  if (!o.paperLast) drawDoc(doc);
  closeOc();
  // pafta (layout): model pencereleri kırpılarak ölçekli çizilir
  for (const vp of o.layout?.viewports || []) {
    const V = vpView(vp);
    if (!V || V.off) continue;
    const vs = V.vs;
    const save = { X, Y, k, inWin, ptH, vbox, winBox }, alpha0 = curAlpha;
    ptH = vp.height * k * PT;
    const k0 = save.k;
    const Xp = (x) => (cxp + (x - cxw) * k0) * PT, Yp = (y) => (cyp + (y - cyw) * k0) * PT; // kâğıt -> pt (sabit ölçek)
    const c = vp.viewportCenter;
    X = (mx) => Xp(c.x + (mx - V.m[0]) * vs); Y = (my) => Yp(c.y + (my - V.m[1]) * vs);
    k = save.k * vs;
    ltk = o.layout.modelDoc?.psltscale === 0 ? null : save.k;
    const [mx0, my0, mx1, my1] = winBox = vbox = V.box;
    inWin = (b) => !(b[2] < mx0 || b[0] > mx1 || b[3] < my0 || b[1] > my1);
    const px0 = Xp(c.x - vp.width / 2), py0 = Yp(c.y - vp.height / 2), px1 = Xp(c.x + vp.width / 2), py1 = Yp(c.y + vp.height / 2);
    ops.push(`q ${n(px0)} ${n(py0)} ${n(px1 - px0)} ${n(py1 - py0)} re W n`);
    const cr = vpClipRings(vp, doc); // dikdörtgen olmayan pencere (VPCLIP)
    if (cr) ops.push(`${cr.map((q) => { const r = smoothArcs(q, k0); const s = []; for (let i = 0; i < r.length; i += 2) s.push(`${n(Xp(r[i]))} ${n(Yp(r[i + 1]))} ${i ? 'l' : 'm'}`); return s.join(' ') + ' h'; }).join(' ')} W* n`);
    if (V.tw) { // burulmuş görünüm: içerik pencere merkezi çevresinde döndürülür (yazı, görüntü, desen ve kırpma birlikte)
      const ct = Math.cos(V.tw), sn = Math.sin(V.tw), qx = Xp(c.x), qy = Yp(c.y);
      ops.push(`${[ct, sn, -sn, ct, qx - ct * qx + sn * qy, qy - sn * qx - ct * qy].map((v) => v.toFixed(8).replace(/\.?0+$/, '').replace(/^-0$/, '0')).join(' ')} cm`); // üstel yazım (1e-8) PDF'te geçersizdir
    }
    curStroke = ''; curFill = ''; curW = -1; curDash = ''; curCap = null; curJoin = null;
    // u2-10a: pencerede donuk / geçersiz kılınan katmanlar (katman rengi ve kalınlığı doc'tan da okunur: ikisi birlikte)
    withVpLayers(o.layout.modelDoc, vp, () => withVpLayers(doc === o.layout.modelDoc ? null : doc, vp, () => drawDoc(o.layout.modelDoc, annoViewOf(o.layout.modelDoc, { vpN: viewportN(vp, unitMmOf(o.layout.modelDoc) / (o.unitMm > 0 ? o.unitMm : 1)), vp }))));
    closeOc();
    ops.push('Q');
    curStroke = ''; curFill = ''; curW = -1; curDash = ''; curCap = null; curJoin = null; curAlpha = alpha0;
    ({ X, Y, k, inWin, ptH, vbox, winBox } = save);
    ltk = null;
  }
  // pencere sınırları: AutoCAD gibi pencerenin kendi katmanında çizdirilir (Defpoints / yazdırılmayan katmanda görünmez)
  for (const vp of o.layout?.viewports || []) {
    const prims = vpBorderPrims(vp, doc), p = prims[0]?.pts;
    if (p) drawDoc({ order: [0], items: new Map([[0, { e: vp, prims, bbox: [p[0], p[1], p[4], p[5]] }]]), layers: doc.layers, primVisible: (q) => doc.primVisible(q) }, null);
  }
  if (o.paperLast) drawDoc(doc); // Ü4.3: "kâğıt alanını en son çiz"
  closeOc();
  ops.push('Q');
  sty = null;
  st = null;
  // çerçeve + antet
  ops.push('0 0 0 RG 0 0 0 rg [] 0 d');
  const [ml, mb, mr, mt] = mg, fw = PW - ml - mr;
  if (!o.noFrame) ops.push(`${n(0.5 * PT)} w ${n(ml * PT)} ${n(mb * PT)} ${n(fw * PT)} ${n((PH - mb - mt) * PT)} re S`);
  if (o.title) {
    const t = o.title;
    ops.push(`${n(0.35 * PT)} w ${n(ml * PT)} ${n((mb + titleH) * PT)} m ${n((PW - mr) * PT)} ${n((mb + titleH) * PT)} l S`);
    const cols = [t.project || '', t.drawing || '', scaleText, t.date || '', t.author || ''].map((v, i) => [ml + fw * [0, 0.38, 0.66, 0.76, 0.88][i], titleLabels()[i], v]);
    // sığmayan yazı küçülür: komşu hücreye taşmaz (dikey A4'te tarih sütunu 22,8 mm, 3,5 mm'lik tarih yazısı ≈ 24 mm)
    const fitBody = (s, mm, room) => { const q = (z) => textBody(s, z * PT * 0.718 / 0.72, z * PT / 0.72), B = q(mm), max = room * PT; return B.w > max ? q(mm * (max / B.w)).body : B.body; };
    cols.forEach(([x, lab, val], i) => {
      const room = (cols[i + 1]?.[0] ?? PW - mr) - x - 3;
      if (i) ops.push(`${n(x * PT)} ${n(mb * PT)} m ${n(x * PT)} ${n((mb + titleH) * PT)} l S`);
      ops.push(`BT ${n((x + 2) * PT)} ${n((mb + titleH - 5) * PT)} Td ${fitBody(lab, 2.2, room)} ET`);
      ops.push(`BT ${n((x + 2) * PT)} ${n((mb + 4) * PT)} Td ${fitBody([...String(val)].slice(0, 60).join(''), 3.5, room)} ET`);
    });
  }
  const note = outputNote([doc, o.layout?.modelDoc]);
  if (note) ops.push(`0.8 0 0 rg BT ${n((mg[0] + 4) * PT)} ${n((PH - mg[3] - 7) * PT)} Td ${textBody(note, 4 * PT * 0.718, 4 * PT).body} ET 0 0 0 rg`);
  if (o.upsideDown) ops.push('Q');
  for (const im of images) if (im.filter !== 'DCT') for (const r of [im, im.alpha]) if (r) { const z = await deflate(r.data); r.data = z.data; r.filter = z.filter; } // u2-2-ole-onizleme
  if (imgReq.length) { // Ü4.6: görüntü çözümleme (src → {w, h, rgb|rgba|jpeg}); aynı kaynak bir kez gömülür
    const bySrc = new Map();
    for (const r of imgReq) {
      const ik = r.prim.adj ? `${r.src}|${r.prim.adj.b}|${r.prim.adj.c}|${r.prim.adj.f}|${r.prim.adj.mono || 0}` : r.src; // Ü2.4: aynı dosya, farklı parlaklık
      if (!bySrc.has(ik)) {
        let img = null;
        for (const fn of r.prim.raster ? [...(EXT.pdfImageResolvers || []), o.resolveImage] : [o.resolveImage, ...(EXT.pdfImageResolvers || []), EXT.resolvePlotImage]) {
          if (typeof fn !== 'function') continue;
          try { img = await fn(r.src, r.prim); } catch (err) { console.warn('PDF görüntü çözümleme hatası', err); img = null; }
          if (img) break;
        }
        const rec = img ? await pdfImageRecord(`Pi${bySrc.size}`, img) : null;
        bySrc.set(ik, rec);
        if (rec) images.push(rec);
      }
      const rec = bySrc.get(ik);
      ops[r.at] = rec ? ops[r.at].replace(`/${r.name} Do`, `/${rec.name} Do`) : '';
    }
  }
  // PDF birimi 1/72 inç ve sayfa en çok 14400 birim (5080 mm): daha büyük rulo kâğıtta /UserUnit (PDF 1.6)
  const uu = o.keepContent ? 1 : Math.max(1, Math.ceil((Math.max(PW, PH) * PT) / 14400));
  if (uu > 1) { ops.unshift(`q ${(1 / uu).toFixed(8)} 0 0 ${(1 / uu).toFixed(8)} 0 0 cm`); ops.push('Q'); }
  const content = ops.filter((x) => x !== '').join('\n');
  const stream = await deflate(new TextEncoder().encode(latin1Safe(content)));
  const baseUse = scanBase(content);
  const pg = { W: PW * PT, H: PH * PT, stream, scaleText, shadings, content: o.keepContent ? latin1Safe(content) : undefined, k, scaleN: o.scaleN || unitMm / k };
  if (baseUse) pg.baseUse = baseUse;
  if (uu > 1) { pg.W /= uu; pg.H /= uu; pg.userUnit = uu; }
  if (monoGs) pg.extGState = '/GSmono << /BM /Saturation >>';
  if (ocgs.length) pg.ocgs = ocgs;
  if (extG.size) pg.extG = [...extG.values()];
  if (images.length) pg.images = images;
  if (fontRes.size) pg.fontRes = [...fontRes];
  if (EFS[0]?.svg) pg.fontFamily = EFS[0].family;
  return pg;
}

/**
 * Raster görüntü → buildPdf görüntü kaydı. img: {w, h, rgb: Uint8Array (w·h·3)} | {w, h, rgba} | {w, h, jpeg: Uint8Array}.
 * RGBA'da saydamlık yumuşak maske (SMask) olur; tamamen opaksa maske yazılmaz. Geçersiz girdi → null.
 */
export async function pdfImageRecord(name, img) {
  if (!img || !(img.w > 0 && img.h > 0)) return null;
  if (img.jpeg?.length) return { name, w: img.w, h: img.h, data: img.jpeg, filter: 'DCT' };
  const n0 = img.w * img.h;
  let rgb = img.rgb?.length === n0 * 3 ? img.rgb : null, a = null;
  if (!rgb) {
    if (img.rgba?.length !== n0 * 4) return null;
    rgb = new Uint8Array(n0 * 3); a = new Uint8Array(n0);
    let opaque = true;
    for (let i = 0; i < n0; i++) { rgb[i * 3] = img.rgba[i * 4]; rgb[i * 3 + 1] = img.rgba[i * 4 + 1]; rgb[i * 3 + 2] = img.rgba[i * 4 + 2]; a[i] = img.rgba[i * 4 + 3]; if (a[i] !== 255) opaque = false; }
    if (opaque) a = null;
  }
  const z = await deflate(rgb);
  const out = { name, w: img.w, h: img.h, data: z.data, filter: z.filter };
  if (a) { const za = await deflate(a); out.alpha = { data: za.data, filter: za.filter }; }
  return out;
}

/** Sayfalarda kullanılan gömülü fontların buildPdf parçaları (src/ttf.js EmbeddedFont) */
export async function plotFontParts(pageOpts) {
  const out = [];
  for (const f of new Set(pageOpts.flatMap((o) => o?.font || []).filter((f) => f && typeof f.pdfParts === 'function'))) {
    if (f.used?.size) out.push(await f.pdfParts(deflate));
  }
  return out;
}

/** buildPdf opts.base: sayfalarda kullanılan F1 / F2 / F3 karakterlerinin gömülü alt kümeleri (yüklenemezse null → gömülmemiş Helvetica) */
export const basePdfFonts = (pages) => baseFontParts(pages, PDF_ENC, deflate);

/** Ü7 O-2: çıktı öncesi denetim (ör. sınırda kesilmiş çizim onayı); vazgeçilirse hata */
async function outputAllowed(pages) {
  const docs = [...new Set(pages.flatMap((p) => [p.doc, p.opts?.layout?.modelDoc]).filter(Boolean))];
  for (const fn of EXT.outputGuards || []) if ((await fn(docs, 'pdf')) === false) throw new Error(t('çizim eksik gösterildiği için vazgeçtiniz'));
}
/** Çizdirme kancaları (ör. alanların güncellenmesi): yazı tipi seçiminden de önce çalışır, seçim güncel metne göre olur */
export function plotHooks(doc, o) { for (const fn of EXT.plotHooks || []) { try { fn(doc, o); } catch (err) { console.warn('Çizdirme kancası hatası', err); } } }
/** r5-plot: o.font verilmemiş (undefined) sayfalara, gerekiyorsa sistem yazı tipi seçilir (src/ext/plotfont.js); basılamayan karakterler o.onMissing'e bildirilir */
async function autoFont(pages, svg = false) {
  const want = pages.filter((p) => p.opts.font === undefined);
  if (!want.length || !EXT.autoPlotFont) return pages;
  for (const p of want) plotHooks(p.doc, p.opts);
  let r = null;
  try { r = await EXT.autoPlotFont(want, { svg }); } catch (err) { console.warn('Çizdirme yazı tipi', err); }
  if (!r) return pages;
  if (r.missing) want[0].opts.onMissing?.(r.missing);
  return r.fonts ? pages.map((p) => (want.includes(p) ? { ...p, opts: { ...p.opts, font: r.fonts } } : p)) : pages;
}
/** Antet başlıkları, çıktı dilinde (yazı tipi seçimi de bunları tarar: publish.js jobChars) */
export const titleLabels = () => [tOut('PROJE'), tOut('PAFTA / ÇİZİM'), tOut('ÖLÇEK'), tOut('TARİH'), tOut('ÇİZEN')];
export async function plotPdf(doc, o) {
  await outputAllowed([{ doc, opts: o }]);
  o = (await autoFont([{ doc, opts: o }]))[0].opts;
  const pg = await pageContent(doc, o);
  const fonts = await plotFontParts([o]);
  return { bytes: buildPdf([pg], o.docTitle || o.title?.drawing || 'VoltCAD', { fonts, base: await basePdfFonts([pg]) }), scaleText: pg.scaleText };
}

/** Ü4.3 / Ü4.5 (u4-plot): tek sayfa + çözülmemiş içerik akışı (SVG önizleme / OS yazdırma için; src/plot/svg.js) */
export async function plotPage(doc, o) { o = (await autoFont([{ doc, opts: o }], true))[0].opts; return pageContent(doc, { ...o, keepContent: true }); }

/** Çok sayfalı PDF (PUBLISH): pages = [{doc, opts}] ; pdfOpts: buildPdf seçenekleri (outline) */
export async function plotPdfMulti(pages, title = 'VoltCAD', pdfOpts = {}) {
  const pgs = await plotPages(pages), { fonts } = pgs;
  return buildPdf(pgs, title, { ...pdfOpts, base: await basePdfFonts(pgs), fonts: [...(pdfOpts.fonts || []), ...fonts] });
}
/** Çizdirilmiş sayfa nesneleri (buildPdf girdisi; dizinin fonts alanı: gömülü yazı tipleri) — rapor kitabında rapor sayfalarıyla birleştirmek için */
export async function plotPages(pages) {
  await outputAllowed(pages);
  pages = await autoFont(pages);
  const out = [];
  for (const p of pages) out.push(await pageContent(p.doc, p.opts));
  out.fonts = await plotFontParts(pages.map((p) => p.opts));
  return out;
}

/** Desen çizgilerini halkalarla çift-tek kuralına göre kırpar (PDF ve DXF için ortak) */
export function hatchSegments(p, k = 1, opts = {}) {
  return plotHatchSegments(p, { k, ...opts }).segs; // kesikli desenler, adalar, seyreltme: src/hatchplot.js
}
const MIN_STEP = 0.05; // mm (kâğıtta)
/** Çizgileri kâğıtta ayırt edilemeyecek kadar sık (ve boşlukları görünmeyen) desen ailesi var mı */
function denseHatch(p, k) {
  return (p.lines || []).some((L) => {
    const a = L.angle || 0, step = Math.abs(-Math.sin(a) * (L.offset?.x || 0) + Math.cos(a) * (L.offset?.y || 0));
    return step > 0 && step * k < MIN_STEP && (L.dashes || L.dashLengths || []).every((v) => v >= 0 || -v * k < 0.3);
  });
}

const latin1Safe = (s) => s.replace(/[^\x00-\x7f]/g, '?');

export async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return { data: bytes, filter: '' };
  const cs = new CompressionStream('deflate');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return { data: new Uint8Array(buf), filter: '/Filter /FlateDecode ' };
}

const sameBytes = (a, b) => { if (a === b) return true; if (a?.length !== b?.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
/** buildPdf: iki görüntü kaydı aynı XObject olabilir mi (ad dışında her şeyi aynı) */
const sameImg = (a, b) => (a.w | 0) === (b.w | 0) && (a.h | 0) === (b.h | 0) && !a.gray === !b.gray && String(a.filter || '') === String(b.filter || '') && !a.alpha?.data?.length === !b.alpha?.data?.length
  && sameBytes(a.data, b.data) && (!a.alpha?.data?.length || (String(a.alpha.filter || '') === String(b.alpha.filter || '') && sameBytes(a.alpha.data, b.alpha.data)));

/** PDF metin dizgisi (UTF-16BE, BOM'lu onaltılık) — yer imi başlığı */
const pdfUtf16 = (s) => `<FEFF${[...String(s ?? '')].flatMap((c) => { const u = c.codePointAt(0); return u > 0xffff ? [0xd800 + ((u - 0x10000) >> 10), 0xdc00 + ((u - 0x10000) & 0x3ff)] : [u]; }).map((u) => u.toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
/** PDF tarih dizgisi (ISO 32000-1 §7.9.4): (D:YYYYMMDDHHmmSS+HH'mm') — yerel saat dilimiyle */
export function pdfDate(d) {
  const p = (v) => String(v).padStart(2, '0');
  const tz = -d.getTimezoneOffset(), sg = tz >= 0 ? '+' : '-', a = Math.abs(tz);
  return `(D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${sg}${p(Math.floor(a / 60))}'${p(a % 60)}')`;
}
/** URI dizgisi: ASCII dışı yüzde kodlanır; ( ) \ kaçışlanır */
const pdfAscii = (s) => `(${String(s ?? '').replace(/[^\x20-\x7e]/g, (c) => encodeURIComponent(c)).replace(/[()\\]/g, (c) => '\\' + c)})`;

/**
 * PDF dosyası (PDF 1.4). pages = [{W, H, stream, shadings?, links?}] (pt).
 * Gezinme (ISO 32000-1 §12.3.3 belge ana hattı, §12.5.6.5 bağlantı açıklaması, §12.3.2 hedefler):
 *   pages[i].links = [{rect: [x0, y0, x1, y1] (pt), page?: hedef sayfa indeksi, y?: hedef yükseklik (pt), uri?: string}]
 *   opts.outline   = [{title, page, y?, open?, children?: [...]}]  → /Outlines ağacı (yer imleri); katalogda /PageMode /UseOutlines
 * Gezinme verisi yoksa çıktı eskisiyle aynıdır.
 * Görüntü (ISO 32000-1 §8.9 görüntü XObject'i; d2z/lightreport):
 *   pages[i].images = [{name, w, h, data: Uint8Array, filter: '/Filter /FlateDecode ' | '' | 'DCT', alpha?: {data, filter}}]
 *       data: 8 bit DeviceRGB örnekleri (filter boşsa sıkıştırmasız; 'DCT': JPEG dosyası olduğu gibi), alpha: DeviceGray yumuşak maske.
 *       İçerik akışı görüntüyü "/<name> Do" ile çizer. pages[i].dingbats: /F4 ZapfDingbats kaynağı eklenir (textOps ding).
 *   Görüntü ve /F4 yoksa çıktı eskisiyle aynıdır.
 *   pages[i].extGState: '/Ad << … >>' grafik durumu sözlükleri (sayfa /ExtGState kaynağı; u2-2-ole-onizleme-fix). images[i].gray: DeviceGray, 1 bileşen.
 * Ü4.6 PUBLISH:
 *   pages[i].ocgs  = [{res, key, name, group}]  → PDF katmanları (ISO 32000-1 §8.11 isteğe bağlı içerik; PDF 1.5). Aynı key
 *       bütün sayfalarda tek OCG'dir; katalogda /OCProperties, gruplar (çizim adı) /Order'da etiketli alt dizi olur.
 *   pages[i].extG  = ['/GA50 << /Type /ExtGState /CA 0.5 /ca 0.5 >>']  → saydamlık grafik durumları
 *   opts.fonts     = [EmbeddedFont.pdfParts()]   → Type0 / CIDFontType2 (Identity-H) + FontFile2 alt kümesi + ToUnicode;
 *       her sayfanın /Font sözlüğüne /<res> olarak eklenir.
 *   pages[i].fontParts = [EmbeddedFont.pdfParts()]  → yalnız o sayfanın /Font sözlüğüne eklenen gömülü yazı tipleri (raporlar;
 *       aynı kayıt nesnesi birden çok sayfada bir kez yazılır; farklı belgelerin aynı <res> adı çakışmaz)
 *   opts.base      = {F1?, F2?, F3?} (basePdfFonts)  → temel yazı tipleri gömülü TrueType alt kümesi olur; sayfa yalnız var olanları
 *       listeler. pages[i].baseUse (scanBase) yoksa bütün karakterler gömülür. base verilmezse Helvetica / Symbol gömülmeden yazılır.
 *   opts.meta      = {author, subject, keywords, creator, created: Date}  → belge bilgi sözlüğü
 *   Bunlar yoksa çıktı eskisiyle aynıdır.
 */
export function buildPdf(pages, title, opts = {}) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let pos = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  const anyOc = pages.some((pg) => pg.ocgs?.length);
  push(pages.some((pg) => pg.userUnit > 1) ? '%PDF-1.6\n%VoltCAD\n' : anyOc ? '%PDF-1.5\n%VoltCAD\n' : '%PDF-1.4\n%VoltCAD\n');
  const obj = (num, body) => { offsets[num] = pos; push(`${num} 0 obj\n`); if (typeof body === 'function') body(); else push(body); push('\nendobj\n'); };
  // 1 katalog, 2 sayfalar, 3 font F1, 4 bilgi, 5 font F2 (Symbol), 6 font F3 (kalın), 7.. sayfa/içerik çiftleri
  const first = 7;
  const kids = pages.map((_, i) => `${first + i * 2} 0 R`).join(' ');
  // gezinme nesneleri sayfa çiftlerinden sonra numaralanır (önce bağlantı açıklamaları, sonra ana hat)
  let next = first + pages.length * 2;
  const pageRef = (i) => `${first + Math.max(0, Math.min(pages.length - 1, i | 0)) * 2} 0 R`;
  const dest = (i, y) => `[${pageRef(i)} /XYZ null ${Number.isFinite(y) ? n(y) : 'null'} null]`;
  const annots = pages.map((pg) => (pg.links || []).filter((l) => Array.isArray(l?.rect) && l.rect.length === 4 && l.rect.every(Number.isFinite) && (l.uri || (Number.isInteger(l.page) && l.page >= 0 && l.page < pages.length)))
    .map((l) => ({ num: next++, l })));
  const okNode = (o) => o && Number.isInteger(o.page) && o.page >= 0 && o.page < pages.length;
  const olRoot = Array.isArray(opts.outline) && opts.outline.some(okNode) ? next++ : 0;
  const numberOl = (items, parent) => items.filter(okNode).map((o) => {
    const node = { o, num: next++, parent, kids: [] };
    node.kids = numberOl(Array.isArray(o.children) ? o.children : [], node.num);
    return node;
  });
  const olTop = olRoot ? numberOl(opts.outline, olRoot) : [];
  // d2z/lightreport: görüntü XObject'leri ve ZapfDingbats yazı tipi (ana hattan sonra numaralanır)
  const okImg = (im) => im && /^[A-Za-z][A-Za-z0-9]{0,15}$/.test(String(im.name)) && im.w > 0 && im.h > 0 && im.data?.length;
  const drawnImgs = []; // aynı resim (ör. her sayfadaki logo) dosyaya bir kez yazılır
  const imgs = pages.map((pg) => (Array.isArray(pg.images) ? pg.images.filter(okImg) : []).map((im) => {
    const old = drawnImgs.find((x) => sameImg(x.im, im));
    if (old) return { ...old, im, again: true };
    const x = { im, num: next++, smask: im.alpha?.data?.length ? next++ : 0 };
    drawnImgs.push(x);
    return x;
  }));
  const dingNum = pages.some((pg) => pg.dingbats) ? next++ : 0;
  // Ü4.6: OCG'ler (key → nesne no), gömülü fontlar (5 nesne: Type0, CIDFont, tanımlayıcı, FontFile2, ToUnicode)
  const ocNum = new Map(), ocList = [];
  for (const pg of pages) for (const g of pg.ocgs || []) if (g?.key != null && !ocNum.has(g.key)) { ocNum.set(g.key, next++); ocList.push(g); }
  const shared = new Set(Array.isArray(opts.fonts) ? opts.fonts : []);
  const fonts = [...new Set([...shared, ...pages.flatMap((pg) => pg.fontParts || [])])].filter((f) => f && /^[A-Za-z][A-Za-z0-9]{0,15}$/.test(String(f.res)) && (f.fontFile?.data?.length || f.type3))
    .map((f) => (f.type3 ? { f, num: next, tu: next + 1, procs: next + 2, _: (next += 2 + f.type3.procs.length) } : { f, num: next, cid: next + 1, fd: next + 2, ff: next + 3, tu: next + 4, _: (next += 5) }));
  // temel yazı tipleri: F1 → 3, F2 → 5, F3 → 6; tanımlayıcı, dosya ve ToUnicode sonda. Kullanılmayan yazı tipi yazılmaz
  const base = opts.base || null, BASE = [['F1', 3], ['F2', 5], ['F3', 6]].map(([res, num]) => ({ res, num, f: base?.[res] || null, fd: base?.[res] ? (next += 3) - 3 : 0 }));
  const visible = (nodes) => nodes.reduce((c, x) => c + 1 + (x.o.open !== false ? visible(x.kids) : 0), 0);
  let ocProps = '';
  if (ocList.length) {
    const ref = (g) => `${ocNum.get(g.key)} 0 R`;
    const groups = [...new Set(ocList.map((g) => g.group || ''))];
    const order = groups.length > 1 || groups[0]
      ? groups.map((gr) => `[${pdfUtf16(gr)} ${ocList.filter((g) => (g.group || '') === gr).map(ref).join(' ')}]`).join(' ')
      : ocList.map(ref).join(' ');
    ocProps = ` /OCProperties << /OCGs [${ocList.map(ref).join(' ')}] /D << /Name ${pdfUtf16('VoltCAD')} /BaseState /ON /Order [${order}] /ListMode /AllPages >> >>`;
  }
  obj(1, `<< /Type /Catalog /Pages 2 0 R${olRoot ? ` /Outlines ${olRoot} 0 R /PageMode /UseOutlines` : ocList.length ? ' /PageMode /UseOC' : ''}${ocProps} >>`);
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  const LATIN = '208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla';
  const baseObj = ({ num, f, fd }) => obj(num, f ? `<< /Type /Font /Subtype /TrueType /BaseFont /${f.baseFont} /FirstChar ${f.first} /LastChar ${f.last} /Widths [${f.widths.join(' ')}] /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [${f.differences || LATIN}] >> /FontDescriptor ${fd} 0 R /ToUnicode ${fd + 2} 0 R >>` : 'null');
  if (base) baseObj(BASE[0]);
  else obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla] >> >>');
  const m = opts.meta && typeof opts.meta === 'object' ? opts.meta : null;
  const metaStr = m ? ['author', 'subject', 'keywords'].filter((k) => m[k]).map((k) => ` /${k[0].toUpperCase() + k.slice(1)} ${pdfUtf16(String(m[k]).slice(0, 1000))}`).join('')
    + (m.created instanceof Date && Number.isFinite(+m.created) ? ` /CreationDate ${pdfDate(m.created)} /ModDate ${pdfDate(m.created)}` : '') : '';
  obj(4, `<< /Title ${pdfUtf16(title)}${metaStr} /Creator ${m?.creator ? pdfUtf16(String(m.creator).slice(0, 200)) : '(VoltCAD)'} /Producer (VoltCAD) >>`);
  if (base) { baseObj(BASE[1]); baseObj(BASE[2]); } else obj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>');
  if (!base) obj(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla] >> >>');
  pages.forEach((pg, i) => {
    const pn = first + i * 2, cn = pn + 1;
    const an = annots[i].length ? ` /Annots [${annots[i].map((a) => `${a.num} 0 R`).join(' ')}]` : '';
    const xo = imgs[i].length ? ` /XObject << ${imgs[i].map((x) => `/${x.im.name} ${x.num} 0 R`).join(' ')} >>` : '';
    const f4 = (pg.dingbats && dingNum ? ` /F4 ${dingNum} 0 R` : '') + fonts.filter((x) => shared.has(x.f) || pg.fontParts?.includes(x.f)).map((x) => ` /${x.f.res} ${x.num} 0 R`).join('');
    const props = pg.ocgs?.length ? ` /Properties << ${pg.ocgs.filter((g) => ocNum.has(g.key)).map((g) => `/${g.res} ${ocNum.get(g.key)} 0 R`).join(' ')} >>` : '';
    const gsd = [...(pg.extG || []), ...(pg.extGState ? [pg.extGState] : [])];
    const gs = gsd.length ? ` /ExtGState << ${gsd.join(' ')} >>` : '';
    obj(pn, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pg.W)} ${n(pg.H)}]${pg.userUnit > 1 ? ` /UserUnit ${pg.userUnit}` : ''} /Resources << /Font <<${BASE.filter((b) => !base || b.f).map((b) => ` /${b.res} ${b.num} 0 R`).join('')}${f4} >>${pg.shadings?.length ? ` /Shading << ${pg.shadings.join(' ')} >>` : ''}${xo}${props}${gs} >> /Contents ${cn} 0 R${an} >>`);
    obj(cn, () => { push(`<< /Length ${pg.stream.data.length} ${pg.stream.filter}>>\nstream\n`); push(pg.stream.data); push('\nendstream'); });
  });
  for (const list of annots) for (const { num, l } of list) {
    const act = l.uri ? `/A << /S /URI /URI ${pdfAscii(l.uri)} >>` : `/Dest ${dest(l.page, l.y)}`;
    obj(num, `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(n).join(' ')}] /Border [0 0 0] /H /I ${act} >>`);
  }
  if (olRoot) {
    obj(olRoot, `<< /Type /Outlines /First ${olTop[0].num} 0 R /Last ${olTop[olTop.length - 1].num} 0 R /Count ${visible(olTop)} >>`);
    const writeLevel = (nodes) => nodes.forEach((x, i) => {
      const k = x.kids;
      const cnt = k.length ? ` /First ${k[0].num} 0 R /Last ${k[k.length - 1].num} 0 R /Count ${x.o.open !== false ? visible(k) : -visible(k)}` : '';
      obj(x.num, `<< /Title ${pdfUtf16(x.o.title)} /Parent ${x.parent} 0 R${i ? ` /Prev ${nodes[i - 1].num} 0 R` : ''}${i < nodes.length - 1 ? ` /Next ${nodes[i + 1].num} 0 R` : ''}${cnt} /Dest ${dest(x.o.page, x.o.y)} >>`);
      writeLevel(k);
    });
    writeLevel(olTop);
  }
  for (const list of imgs) for (const { im, num, smask, again } of list) {
    if (again) continue;
    const dct = im.filter === 'DCT';
    const filt = dct ? '/Filter /DCTDecode ' : String(im.filter || '');
    obj(num, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.w | 0} /Height ${im.h | 0} /ColorSpace /${im.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8${smask ? ` /SMask ${smask} 0 R` : ''} /Length ${im.data.length} ${filt}>>\nstream\n`); push(im.data); push('\nendstream'); });
    if (smask) obj(smask, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.w | 0} /Height ${im.h | 0} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${im.alpha.data.length} ${String(im.alpha.filter || '')}>>\nstream\n`); push(im.alpha.data); push('\nendstream'); });
  }
  if (dingNum) obj(dingNum, '<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>');
  for (const g of ocList) obj(ocNum.get(g.key), `<< /Type /OCG /Name ${pdfUtf16(g.group ? `${g.group} / ${g.name}` : g.name)} /Usage << /View << /ViewState /ON >> /Print << /PrintState /ON >> >> >>`);
  const fontStreams = (f, ff, tu) => {
    if (ff) obj(ff, () => { push(`<< /Length ${f.fontFile.data.length} /Length1 ${f.fontFile.length1 | 0} ${f.fontFile.filter || ''}>>\nstream\n`); push(f.fontFile.data); push('\nendstream'); });
    obj(tu, () => { push(`<< /Length ${f.toUnicode.data.length} ${f.toUnicode.filter || ''}>>\nstream\n`); push(f.toUnicode.data); push('\nendstream'); });
  };
  for (const { f, fd } of BASE) if (f) { obj(fd, `<< /Type /FontDescriptor ${f.descriptor} /FontFile2 ${fd + 1} 0 R >>`); fontStreams(f, fd + 1, fd + 2); }
  for (const { f, num, cid, fd, ff, tu, procs } of fonts) {
    if (f.type3) {
      const g = f.type3;
      obj(num, `<< /Type /Font /Subtype /Type3 /Name /${f.res} /FontBBox [${g.bbox.join(' ')}] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar ${g.first} /LastChar ${g.last} /Widths [${g.widths.join(' ')}] /Encoding << /Type /Encoding /Differences [${g.procs.map((x) => `${x.code} /g${x.code}`).join(' ')}] >> /CharProcs << ${g.procs.map((x, i) => `/g${x.code} ${procs + i} 0 R`).join(' ')} >> /Resources << >> /ToUnicode ${tu} 0 R >>`);
      fontStreams(f, 0, tu);
      g.procs.forEach((x, i) => obj(procs + i, () => { push(`<< /Length ${x.data.length} ${x.filter || ''}>>\nstream\n`); push(x.data); push('\nendstream'); }));
      continue;
    }
    obj(num, `<< /Type /Font /Subtype /Type0 /BaseFont /${f.baseFont} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${tu} 0 R >>`);
    obj(cid, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${f.baseFont} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fd} 0 R /DW 1000 /W ${f.widths} /CIDToGIDMap /Identity >>`);
    obj(fd, `<< /Type /FontDescriptor ${f.descriptor} /FontFile2 ${ff} 0 R >>`);
    fontStreams(f, ff, tu);
  }
  const total = next;
  const xref = pos;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(pos);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
