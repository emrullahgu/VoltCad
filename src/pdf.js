// Ölçekli vektörel PDF çıktı (plot). Harici kütüphane kullanmaz.
// Yazı tipi: PDF standart Helvetica + Türkçe glifler için /Differences (cp1254 konumları).
import { displayColor, hexToRgb } from './colors.js';
import { textWidth } from './geometry.js';
import { unitToMeter } from './calc.js';
import { ltypeTextsFor } from './textltype.js';
import { registry as EXT } from './ext-api.js';
import { patternSegments, gradientPaint, pdfShading } from './hatchpat.js';
import { formatN } from './scalelist.js';
import { tOut } from './i18n.js';
import { annoViewOf, viewportN, unitMmOf } from './annoscale.js'; // anno/annoscale
import { pdfImageOf, grayOf as oleGray } from './ole/pdfimage.js'; // u2-2-ole-onizleme: OLE önizleme resimleri ve gerçek renkler
import { makeStyler, pdfFillPattern, isObjColor } from './plotstyle/model.js'; // Ü4.4 çizim stili tablosu (CTB/STB)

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

const n = (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(3)).toString());
/** Ü4.1 / u4-plot: SVG çevirici (src/plot/svg.js) metin kodlamasını geri çözmek için */
export const PDF_ENC = Object.freeze({ TR, W1252, SYM, DING });
/** Ü4.1: katman yazdırılır mı — "Yazdırma" bayrağı kapalı (L.plot === false) ya da Defpoints katmanı ÇİZİLMEZ (AutoCAD gibi) */
export const isPlotLayer = (name, L) => !(L?.plot === false || /^defpoints$/i.test(String(name ?? '')));
/** Ü4.1: gri tonlama (grayscale) — algısal parlaklık (Rec. 601) */
export function grayOf(hex) {
  const [r, g, b] = hexToRgb(hex);
  const v = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
  return '#' + v.toString(16).padStart(2, '0').repeat(3);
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
 * @param {boolean} [o.plotHidden] true: NoPlot/Defpoints katmanları da çizilir (yalnız tanı amaçlı)
 * @param {number} [o.unitMm] 1 çizim biriminin mm karşılığı (verilmezse doc.units). Paftada kâğıt birimi: 1 ya da 25,4 (INSUNITS'ten bağımsız)
 * @param {boolean} [o.paperLast] pafta: kâğıt alanı nesneleri pencerelerden SONRA çizilir
 * @param {object|null} [o.plotStyle] Ü4.4 çizim stili tablosu (src/plotstyle/model.js makeTable kaydı ya da makeStyler sonucu).
 *        Verilmezse (undefined) EXT.plotStyleFor(doc, o) sorulur (src/ext/plotstyles.js: çizimin etkin tablosu); null = tablo yok; işlev ((p, ctx) => ({color?, lw?}|null)) = basit stil kancası (Ü4.1).
 *        Tablo varken o.mono yok sayılır: renk, yoğunluk, gri ton, kalınlık, sabit çizgi tipi, uç/birleşim ve dolgu tablodan gelir.
 * @returns {Promise<{bytes:Uint8Array, scaleText:string}>}
 */
async function pageContent(doc, o) {
  for (const fn of EXT.plotHooks || []) { try { fn(doc, o); } catch (err) { console.warn('Çizdirme kancası hatası', err); } } // ör. alanların (FIELD) güncellenmesi
  let [PW, PH] = Array.isArray(o.paperSize) && o.paperSize[0] > 0 && o.paperSize[1] > 0 ? [Math.max(o.paperSize[0], o.paperSize[1]), Math.min(o.paperSize[0], o.paperSize[1])] : PAPERS[o.paper] || PAPERS.A3;
  if (!o.landscape) [PW, PH] = [PH, PW];
  const margin = o.margin ?? 10, titleH = o.title ? 18 : 0;
  const mg = Array.isArray(o.margins) && o.margins.length === 4 && o.margins.every(Number.isFinite) ? o.margins.map((v) => Math.max(0, v)) : [margin, margin, margin, margin];
  const ax0 = mg[0], ay0 = mg[1] + titleH, ax1 = PW - mg[2], ay1 = PH - mg[3]; // çizim alanı (mm, alt-sol orijin)
  const [x0, y0, x1, y1] = o.window;
  const w = Math.max(1e-9, x1 - x0), h = Math.max(1e-9, y1 - y0);
  const unitMm = o.unitMm > 0 ? +o.unitMm : unitToMeter(doc.units) * 1000;
  let k; // kâğıt mm / çizim birimi (pencere içinde yeniden atanır)
  if (o.scaleN) k = unitMm / o.scaleN;
  else k = Math.min((ax1 - ax0) / w, (ay1 - ay0) / h) * (1 - Math.max(0, Math.min(0.5, o.fitPad ?? (o.layout ? 0 : 0.04)))); // varsayılan %4 kenar payı
  const scaleText = o.scaleN ? formatN(o.scaleN) : `~1:${Math.round(unitMm / k)}`;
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
  const shadings = []; // sayfa kaynakları: gradyan gölgelemeleri
  const rgb = (hex) => hexToRgb(hex).map((v) => n(v / 255)).join(' ');
  const cmode = o.colorMode || (o.mono ? 'mono' : 'color');
  let sty = null; // geçerli ilkelin çizim stili (o.plotStyle işlev ise)
  // u2-2-ole-onizleme: tc (OLE önizlemesinin gerçek rengi) çizim stiliyle değişmez; siyah-beyaz ve gri kipte griye indirgenir
  const colorOf = (p) => (p.tc ? (cmode === 'color' ? p.tc : oleGray(p.tc)) : st ? PS.color(st, displayColor(p.color || layerCol(p.layer), false)) : sty?.color ? sty.color : cmode === 'mono' ? '#000000' : cmode === 'gray' ? grayOf(displayColor(p.color || layerCol(p.layer), false)) : displayColor(p.color || layerCol(p.layer), false));
  const images = [], imgBySrc = new Map(); // u2-2-ole-onizleme: sayfa görüntü XObject'leri (buildPdf pages[i].images)
  let monoGs = false; // u2-2-ole-onizleme-fix: siyah-beyaz JPEG örtüsü için /GSmono grafik durumu gerekli mi
  const setStroke = (hex) => { if (hex !== curStroke) { ops.push(`${rgb(hex)} RG`); curStroke = hex; } };
  const setFill = (hex) => { if (hex !== curFill) { ops.push(`${rgb(hex)} rg`); curFill = hex; } };
  const setW = (mm) => { if (Math.abs(mm - curW) > 1e-6) { ops.push(`${n(mm * PT)} w`); curW = mm; } };
  const setDash = (arr) => { const s = arr ? `[${arr.map(n).join(' ')}] 0 d` : '[] 0 d'; if (s !== curDash) { ops.push(s); curDash = s; } };
  let inWin = (b) => !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1);

  const lwk = o.lwScale > 0 ? o.lwScale : 1;
  const LWT = (p) => {
    if (st) { const v = PS.lineweight(st); if (v != null) return v * lwk; }
    if (sty?.lw > 0) return sty.lw * lwk;
    if (!o.useLw && !st) return o.lineMm * lwk; // tablo uygulanırken nesne kalınlıkları her zaman çizdirilir (AutoCAD gibi)
    const L = doc.layers.get(p.layer);
    const v = p.lw ?? L?.lw;
    return (v == null ? o.lineMm : Math.max(0.05, v / 100)) * lwk;
  };
  let ltk = null; // PSLTSCALE=1 iken pafta penceresinde desen ölçeği: kâğıt k (pencere ölçeğinden bağımsız)
  const ltDef = (p) => { const name = p.lt ?? doc.layers.get(p.layer)?.lt; return name ? doc.ltypes.get(name) : null; };
  const dashPt = (p) => {
    if (st) { const d = PS.dash(st); if (d !== undefined) return d && d.map((v) => v * PT); } // sabit (kâğıt) çizgi tipi
    const L = doc.layers.get(p.layer);
    const name = p.lt ?? L?.lt;
    if (!name || name === 'CONTINUOUS' || name === 'BYLAYER' || name === 'BYBLOCK') return null;
    const def = doc.ltypes.get(name);
    if (!def?.total) return null;
    const f = (doc.ltscale || 1) * (p.lts || 1) * (ltk ?? k) * PT;
    if (def.total * f < 1.5) return null;
    const arr = [];
    for (const v of def.pattern) { const len = v > 0 ? v * f : v === 0 ? 0.3 : -v * f; const kind = v >= 0 ? 'd' : 'g'; if (arr.length && arr.at(-1).k === kind) arr.at(-1).v += len; else arr.push({ k: kind, v: len }); }
    if (arr[0]?.k === 'g') { arr.push(arr.shift()); if (arr.length > 1 && arr.at(-2).k === 'g') arr.at(-2).v += arr.pop().v; } // boşlukla başlayan desen: boşluklar birleşir
    if (arr.length % 2) arr.push({ k: 'g', v: 0 });
    return arr.map((a) => a.v);
  };

  const emitText = (p, col) => {
    const size = p.h * k * PT * 1.0; // yazı yüksekliği ≈ büyük harf yüksekliği
    if (size < 0.8) return;
    setFill(col);
    const fs = size / 0.718; // Helvetica büyük harf yüksekliği ≈ 0.718 em
    const wdt = textWidth(p.str, size) * (p.wf || 1);
    let dx = p.ha === 'center' ? -wdt / 2 : p.ha === 'right' ? -wdt : 0;
    let dy = p.va === 'middle' ? -size / 2 : p.va === 'top' ? -size : p.va === 'bottom' ? size * 0.25 : 0;
    const c = Math.cos(p.rot), si = Math.sin(p.rot), wf = p.wf || 1, tk = Math.tan(p.obl || 0);
    const tx = X(p.x) + dx * c - dy * si, ty = Y(p.y) + dx * si + dy * c;
    // Tm = döndürme · [wf tan(eğiklik); 0 1] — genişlik faktörü ve eğiklik (eğim açısı genişlikten bağımsız)
    ops.push(`BT ${n(c * wf)} ${n(si * wf)} ${n(c * tk - si)} ${n(si * tk + c)} ${n(tx)} ${n(ty)} Tm ${textOps(p.str, fs)} ET`);
  };
  // Ü4.4: CTB araması için nesnenin ACI indeksi (renkten giden arama 10/50/…/255'i 1..7'den ayıramaz). İpucu yalnız
  // ilkelin rengiyle tutarlıysa kullanılır (makeStyler.resolve denetler): varlığın kendi colorIndex'i, ilkel katman
  // rengindeyse katmanın aci/colorIndex alanı (document.js load yalnız ikiz indekslerde yazar).
  const aciHint = (D, e, p) => {
    if (!PS || PS.kind !== 'ctb') return undefined;
    if (p.color) { const ci = e?.colorIndex; return ci >= 1 && ci <= 255 && e.type !== 'INSERT' ? ci : undefined; } // blok içi varlıkların indeksi bilinmez
    const L = D.layers.get(p.layer);
    return L?.aci ?? L?.colorIndex;
  };
  const drawDoc = (D, annoView = annoViewOf(D)) => { // anno/annoscale: ANNOALLVISIBLE / pencere ölçeği (görüntü dönüşümü)
  const noPlot = new Set();
  if (!o.plotHidden) for (const [name, L] of D.layers || []) if (!isPlotLayer(name, L)) noPlot.add(name);
  for (const id of D.order) {
    let it = D.items.get(id);
    if (!it?.bbox) continue;
    if (annoView && it.e?._anno) { const v = annoView(it); if (!v?.bbox) continue; if (v !== it) it = { id, e: it.e, prims: v.prims, bbox: v.bbox }; }
    if (!inWin(it.bbox)) continue;
    for (const p of it.prims) {
      if (!D.primVisible(p) || p.infinite || p.oleFrame) continue; // u2-2-ole-onizleme: OLE çerçevesi çizdirilmez (AutoCAD OLEFRAME=2)
      if (noPlot.size && noPlot.has(p.layer)) continue; // Ü4.1: NoPlot / Defpoints
      if (p.t === 'img') { // u2-2-ole-onizleme: yalnız OLE önizleme resimleri (altlık resimler eskisi gibi çizdirilmez)
        if (!p.ole) continue;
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
      sty = styleHook ? styleHook(p, { doc: D, layer: D.layers.get(p.layer) || null }) || null : null;
      st = PS ? PS.resolve({ hex: p.color || (D.layers.get(p.layer)?.color || '#ffffff'), aci: aciHint(D, it.e, p), layer: p.layer, styleName: p.plotStyle ?? it.e?.plotStyle }) : null;
      const col = colorOf(p);
      if (p.t === 'pl') {
        setStroke(col); setW(p.width ? Math.max(LWT(p), p.width * k) : LWT(p)); setDash(dashPt(p)); if (PS) setCapJoin();
        const s = [];
        if (p.point) { s.push(`${n(X(p.pts[0]))} ${n(Y(p.pts[1]))} m ${n(X(p.pts[0]) + 0.2)} ${n(Y(p.pts[1]))} l`); }
        else {
          let lx = NaN, ly = NaN;
          for (let i = 0; i < p.pts.length; i += 2) {
            const x = X(p.pts[i]), y = Y(p.pts[i + 1]);
            if (i && Math.abs(x - lx) < 0.05 && Math.abs(y - ly) < 0.05 && i < p.pts.length - 2) continue;
            s.push(`${n(x)} ${n(y)} ${i ? 'l' : 'm'}`); lx = x; ly = y;
          }
          if (p.closed) s.push('h');
        }
        ops.push(s.join(' ') + ' S');
        // karmaşık çizgi tipi: gömülü yazılar (desen evresi ekrandaki ile aynı)
        if (curDash !== '[] 0 d' && ltDef(p)?.elems) for (const q of ltypeTextsFor(p, ltDef(p), (doc.ltscale || 1) * (p.lts || 1) * (ltk ?? k) / k, doc.textStyles)) emitText({ ...q, ha: 'left', va: 'alphabetic' }, col);
      } else if (p.t === 'fill' || p.t === 'wipe') {
        const path = p.rings.map((r) => { const s = []; for (let i = 0; i < r.length; i += 2) s.push(`${n(X(r[i]))} ${n(Y(r[i + 1]))} ${i ? 'l' : 'm'}`); return s.join(' ') + ' h'; }).join(' ');
        if (p.t === 'wipe') { setFill('#ffffff'); ops.push(path + ' f'); continue; } // WIPEOUT: kâğıt rengiyle örter (çizim sırası korunur)
        if (p.gradient && !(st && !isObjColor(st.color))) { // gradyan: sınırla kırpılmış PDF gölgelemesi (ShadingType 2/3, src/hatchpat.js pdfShading); tablo sabit renk verirse düz dolgu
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
        const lines = hatchSegments(p, k);
        if (!lines.length) continue;
        setStroke(col); setW(Math.min(LWT(p), 0.13)); setDash(null);
        ops.push(`q ${path} W* n`);
        const s = [];
        for (const [ax, ay, bx, by] of lines) s.push(`${n(X(ax))} ${n(Y(ay))} m ${n(X(bx))} ${n(Y(by))} l`);
        ops.push(s.join(' ') + ' S Q');
        curStroke = ''; curW = -1; curDash = ''; curFill = ''; curCap = null; curJoin = null;
      } else if (p.t === 'text') emitText(p, col);
    }
  }
  };
  if (!o.paperLast) drawDoc(doc);
  // pafta (layout): model pencereleri kırpılarak ölçekli çizilir
  for (const vp of o.layout?.viewports || []) {
    const vs = vp.height / vp.viewHeight;
    if (!(vs > 0)) continue;
    const save = { X, Y, k, inWin };
    const k0 = save.k;
    const Xp = (x) => (cxp + (x - cxw) * k0) * PT, Yp = (y) => (cyp + (y - cyw) * k0) * PT; // kâğıt -> pt (sabit ölçek)
    const c = vp.viewportCenter, dc = vp.displayCenter;
    X = (mx) => Xp(c.x + (mx - dc.x) * vs); Y = (my) => Yp(c.y + (my - dc.y) * vs);
    k = save.k * vs;
    ltk = o.layout.modelDoc?.psltscale === 0 ? null : save.k;
    const mw = vp.width / vs / 2, mh = vp.height / vs / 2;
    const mx0 = dc.x - mw, mx1 = dc.x + mw, my0 = dc.y - mh, my1 = dc.y + mh;
    inWin = (b) => !(b[2] < mx0 || b[0] > mx1 || b[3] < my0 || b[1] > my1);
    const px0 = Xp(c.x - vp.width / 2), py0 = Yp(c.y - vp.height / 2), px1 = Xp(c.x + vp.width / 2), py1 = Yp(c.y + vp.height / 2);
    ops.push(`q ${n(px0)} ${n(py0)} ${n(px1 - px0)} ${n(py1 - py0)} re W n`);
    curStroke = ''; curFill = ''; curW = -1; curDash = ''; curCap = null; curJoin = null;
    drawDoc(o.layout.modelDoc, annoViewOf(o.layout.modelDoc, { vpN: viewportN(vp, unitMmOf(o.layout.modelDoc) / (o.unitMm > 0 ? o.unitMm : 1)) }));
    ops.push('Q');
    curStroke = ''; curFill = ''; curW = -1; curDash = ''; curCap = null; curJoin = null;
    ({ X, Y, k, inWin } = save);
    ltk = null;
  }
  if (o.paperLast) drawDoc(doc); // Ü4.3: "kâğıt alanını en son çiz"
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
    const cols = [[ml, tOut('PROJE'), t.project || ''], [ml + fw * 0.38, tOut('PAFTA / ÇİZİM'), t.drawing || ''], [ml + fw * 0.66, tOut('ÖLÇEK'), scaleText], [ml + fw * 0.76, tOut('TARİH'), t.date || ''], [ml + fw * 0.88, tOut('ÇİZEN'), t.author || '']];
    cols.forEach(([x, lab, val], i) => {
      if (i) ops.push(`${n(x * PT)} ${n(mb * PT)} m ${n(x * PT)} ${n((mb + titleH) * PT)} l S`);
      ops.push(`BT /F1 ${n(2.2 * PT / 0.72)} Tf ${n((x + 2) * PT)} ${n((mb + titleH - 5) * PT)} Td (${encText(lab)}) Tj ET`);
      ops.push(`BT /F1 ${n(3.5 * PT / 0.72)} Tf ${n((x + 2) * PT)} ${n((mb + 4) * PT)} Td (${encText(String(val).slice(0, 60))}) Tj ET`);
    });
  }
  if (o.upsideDown) ops.push('Q');
  const content = ops.join('\n');
  const stream = await deflate(new TextEncoder().encode(latin1Safe(content)));
  for (const im of images) if (im.filter !== 'DCT') { const z = await deflate(im.data); im.data = z.data; im.filter = z.filter; } // u2-2-ole-onizleme
  return { W: PW * PT, H: PH * PT, stream, scaleText, shadings, content: o.keepContent ? latin1Safe(content) : undefined, k, scaleN: o.scaleN || unitMm / k, ...(images.length ? { images } : {}), ...(monoGs ? { extGState: '/GSmono << /BM /Saturation >>' } : {}) };
}

export async function plotPdf(doc, o) {
  const pg = await pageContent(doc, o);
  return { bytes: buildPdf([pg], o.title?.drawing || 'VoltCAD'), scaleText: pg.scaleText };
}

/** Ü4.3 / Ü4.5 (u4-plot): tek sayfa + çözülmemiş içerik akışı (SVG önizleme / OS yazdırma için; src/plot/svg.js) */
export async function plotPage(doc, o) { return pageContent(doc, { ...o, keepContent: true }); }

/** Çok sayfalı PDF (PUBLISH): pages = [{doc, opts}] ; pdfOpts: buildPdf seçenekleri (outline) */
export async function plotPdfMulti(pages, title = 'VoltCAD', pdfOpts = {}) {
  return buildPdf(await plotPages(pages), title, pdfOpts);
}
/** Çizdirilmiş sayfa nesneleri (buildPdf girdisi) — rapor kitabında rapor sayfalarıyla birleştirmek için */
export async function plotPages(pages) {
  const out = [];
  for (const p of pages) out.push(await pageContent(p.doc, p.opts));
  return out;
}

/** Desen çizgilerini halkalarla çift-tek kuralına göre kırpar (PDF ve DXF için ortak) */
export function hatchSegments(p, k = 1, maxLines = 20000) {
  // kesikli desenler (DXF 49), adalar ve sağlam tepe noktası kuralı: src/hatchpat.js (k·adım < 0,05 mm aile atlanır)
  if (!p.lines?.length) return [];
  return patternSegments(p.rings, p.lines, { k, minStep: 0.05, maxLines, maxSegs: maxLines * 4 });
}

const latin1Safe = (s) => s.replace(/[^\x00-\x7f]/g, '?');

export async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return { data: bytes, filter: '' };
  const cs = new CompressionStream('deflate');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return { data: new Uint8Array(buf), filter: '/Filter /FlateDecode ' };
}

/** PDF metin dizgisi (UTF-16BE, BOM'lu onaltılık) — yer imi başlığı */
const pdfUtf16 = (s) => `<FEFF${[...String(s ?? '')].flatMap((c) => { const u = c.codePointAt(0); return u > 0xffff ? [0xd800 + ((u - 0x10000) >> 10), 0xdc00 + ((u - 0x10000) & 0x3ff)] : [u]; }).map((u) => u.toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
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
 */
export function buildPdf(pages, title, opts = {}) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let pos = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  push('%PDF-1.4\n%VoltCAD\n');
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
  const imgs = pages.map((pg) => (Array.isArray(pg.images) ? pg.images.filter(okImg) : []).map((im) => ({ im, num: next++, smask: im.alpha?.data?.length ? next++ : 0 })));
  const dingNum = pages.some((pg) => pg.dingbats) ? next++ : 0;
  const visible = (nodes) => nodes.reduce((c, x) => c + 1 + (x.o.open !== false ? visible(x.kids) : 0), 0);
  obj(1, `<< /Type /Catalog /Pages 2 0 R${olRoot ? ` /Outlines ${olRoot} 0 R /PageMode /UseOutlines` : ''} >>`);
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla] >> >>');
  obj(4, `<< /Title <FEFF${[...title].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('').toUpperCase()}> /Creator (VoltCAD) /Producer (VoltCAD) >>`);
  obj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>');
  obj(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla] >> >>');
  pages.forEach((pg, i) => {
    const pn = first + i * 2, cn = pn + 1;
    const an = annots[i].length ? ` /Annots [${annots[i].map((a) => `${a.num} 0 R`).join(' ')}]` : '';
    const xo = imgs[i].length ? ` /XObject << ${imgs[i].map((x) => `/${x.im.name} ${x.num} 0 R`).join(' ')} >>` : '';
    const f4 = pg.dingbats && dingNum ? ` /F4 ${dingNum} 0 R` : '';
    obj(pn, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pg.W)} ${n(pg.H)}] /Resources << /Font << /F1 3 0 R /F2 5 0 R /F3 6 0 R${f4} >>${pg.shadings?.length ? ` /Shading << ${pg.shadings.join(' ')} >>` : ''}${xo}${pg.extGState ? ` /ExtGState << ${pg.extGState} >>` : ''} >> /Contents ${cn} 0 R${an} >>`);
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
  for (const list of imgs) for (const { im, num, smask } of list) {
    const dct = im.filter === 'DCT';
    const filt = dct ? '/Filter /DCTDecode ' : String(im.filter || '');
    obj(num, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.w | 0} /Height ${im.h | 0} /ColorSpace /${im.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8${smask ? ` /SMask ${smask} 0 R` : ''} /Length ${im.data.length} ${filt}>>\nstream\n`); push(im.data); push('\nendstream'); });
    if (smask) obj(smask, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.w | 0} /Height ${im.h | 0} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${im.alpha.data.length} ${String(im.alpha.filter || '')}>>\nstream\n`); push(im.alpha.data); push('\nendstream'); });
  }
  if (dingNum) obj(dingNum, '<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>');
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
