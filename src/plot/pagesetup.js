// Ü4.2 (u4-plot): sayfa ayarı (page setup) modeli — saf mantık, DOM yok. Ayrıntı: docs/features/plot.md
//
// Sayfa ayarı AutoCAD PLOTSETTINGS karşılığıdır. Belgede saklanır (doc._pageSetups):
//   { v: 1, named: { 'Ad': ayar, … },  current: { 'Model': ayar, '<pafta adı>': ayar, … } }
// .vcad'de registerNativeHook('pagesetups') ile (src/ext/plot.js); DXF/DWG'de dosya uyumluluğu birimi aşağıdaki
// belgelenmiş kancayla bağlar:
//   pageSetupToPlotSettings(ayar, {unitMm, isModel, paperSpace}) → [[kod, değer], …]  AcDbPlotSettings alt sınıf grupları
//   pageSetupFromPlotSettings(gruplar | nesne, {unitMm, paperSpace}) → ayar     (src/dwg/r2000.js LAYOUT nesnesi
//                                                                                {pageName, printer, plotFlags, mLeft, plotOrigin …} de olur)
//   docPageSetups(doc) / setDocPageSetups(doc, veri)                            belge kapsamı (yükleme / yazma)

import { paperById, canonicalMediaName, paperFromMediaName, orientedSize, sheetForSize } from './papers.js';
import { layoutLimitsIn } from './plotcalc.js';
import { isImperial } from '../units.js';

export const AREAS = Object.freeze(['display', 'extents', 'limits', 'window', 'layout', 'view']);
export const SHADE = Object.freeze(['asDisplayed', 'wireframe', 'hidden', 'rendered']);
export const QUALITY = Object.freeze(['draft', 'preview', 'normal', 'presentation', 'maximum', 'custom']);
/** Yerleşik çizim stili tabloları (Ü4.4 CTB/STB birimi kullanıcı tablolarını registerPlotStyleTable ile ekler) */
export const BUILTIN_STYLE_TABLES = Object.freeze(['', 'monochrome.ctb', 'grayscale.ctb']);

/** Varsayılan sayfa ayarı (model: çerçeve + antet + %4 pay — eski VoltCAD davranışı) */
export function defaultPageSetup(over = {}) {
  return normalizePageSetup({
    name: '', device: 'pdf', paper: 'A3', custom: null, units: 'mm', landscape: true, upsideDown: false,
    area: 'extents', window: null, view: '', scale: 'fit', lwScale: false, center: true, offset: [0, 0],
    styleTable: 'monochrome.ctb', plotStyles: true, plotLw: true, lineMm: 0.18, paperspaceLast: false, hidePaperspace: false,
    shade: 'asDisplayed', quality: 'normal', dpi: 300, frame: true, titleBlock: true, fitPad: 0.04, margins: null,
    title: { project: '', drawing: '', author: '' }, ...over,
  });
}

const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const str = (v, max = 255) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, max);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const box = (w) => (Array.isArray(w) && w.length === 4 && w.every(Number.isFinite) && w[2] > w[0] && w[3] > w[1] ? w.map(Number) : null);

/** Ayarı doğrular / tamamlar (bilinmeyen alanlar atılır; bozuk değer varsayılana döner) */
export function normalizePageSetup(s) {
  const o = s && typeof s === 'object' ? s : {};
  const custom = Array.isArray(o.custom) && o.custom.length === 2 && o.custom.every((v) => +v > 0) ? o.custom.map(Number) : null;
  let paper = str(o.paper || 'A3', 32).toUpperCase();
  if (!paperById(paper, custom)) paper = 'A3';
  const scale = o.scale === 'fit' || o.scale == null ? 'fit' : +o.scale > 0 && +o.scale < 1e9 ? +o.scale : 'fit';
  const off = Array.isArray(o.offset) ? [num(o.offset[0], 0), num(o.offset[1], 0)] : [0, 0];
  const t = o.title && typeof o.title === 'object' ? o.title : {};
  const margins = Array.isArray(o.margins) && o.margins.length === 4 && o.margins.every((v) => Number.isFinite(+v) && +v >= 0 && +v < 500) ? o.margins.map(Number) : null;
  return {
    name: str(o.name, 255),
    device: str(o.device || 'pdf', 300) || 'pdf',
    paper, custom: paper === 'CUSTOM' ? custom : null,
    units: o.units === 'in' ? 'in' : 'mm', ...(o.units === 'in' && o.unitsSet === true ? { unitsSet: true } : {}), // unitsSet: inç kullanıcı tarafından seçildi (-PLOT); dosyadan okunan inç kodu kuşkuludur (resolvePaperUnits)
    landscape: o.landscape !== false, upsideDown: !!o.upsideDown,
    area: pick(o.area, AREAS, 'extents'), window: box(o.window), view: str(o.view, 255),
    scale, lwScale: !!o.lwScale, center: o.center !== false, offset: off,
    styleTable: str(o.styleTable ?? '', 255), plotStyles: o.plotStyles !== false, plotLw: o.plotLw !== false,
    lineMm: Math.max(0.01, Math.min(5, num(o.lineMm, 0.18))),
    transparency: !!o.transparency, pdfLayers: o.pdfLayers !== false, paperspaceLast: !!o.paperspaceLast, hidePaperspace: !!o.hidePaperspace,
    shade: pick(o.shade, SHADE, 'asDisplayed'), quality: pick(o.quality, QUALITY, 'normal'), dpi: Math.max(50, Math.min(2400, Math.round(num(o.dpi, 300)))),
    frame: o.frame !== false, titleBlock: o.titleBlock !== false, fitPad: Math.max(0, Math.min(0.25, num(o.fitPad, 0.04))), margins,
    title: { project: str(t.project, 120), drawing: str(t.drawing, 120), author: str(t.author, 120) },
    ...(typeof o.model === 'boolean' ? { model: o.model } : {}), // yalnız adlandırılmış ayarda: model mi pafta mı (grup 70, bit 1024)
  };
}
/** Adlandırılmış ayar model ayarı mı; tür kayıtlı değilse (eski .vcad) çizim alanından tahmin edilir */
export const isModelSetup = (s) => (typeof s?.model === 'boolean' ? s.model : s?.area !== 'layout');
/** Geçerli (sekmeye ait) ayar: türü sekme belirler, işaret taşımaz */
const currentOf = (s) => { const { model, ...o } = normalizePageSetup(s); return o; };

/** Kâğıt birimi mm karşılığı: PLOTSETTINGS 72 = 0 (inç) → 25,4; 1 (mm) → 1 */
export const paperUnitMm = (setup) => (setup?.units === 'in' ? 25.4 : 1);

/**
 * Kayıtlı sayfa ayarı olmayan paftanın kâğıt birimi: okuyucu PLOTSETTINGS vermediğinde pafta sınırlarından tahmin edilir —
 * inç/ayak birimli çizimde ve kâğıt ≤ 70 birimse inç (en küçük mm kâğıdı A5 210 birim genişliktedir), yoksa mm.
 */
export function layoutUnitsOf(doc, layoutName) {
  const L = (doc?.layouts || []).find((x) => x.name === layoutName);
  if (!L?.min || !L?.max || !isImperial(doc.units)) return 'mm';
  const m = Math.max(L.max.x - L.min.x, L.max.y - L.min.y);
  return m > 0 && m <= 70 ? 'in' : 'mm';
}

/**
 * Paftada 1 kâğıt biriminin mm karşılığı (sayfa ayarı; yoksa sınırlardan tahmin). INSUNITS yalnız modeli ilgilendirir.
 * lim: basılacak pencere [x0, y0, x1, y1]. Kayıtlı ayar yokken pafta sınırları güncellenmemişse (ör. 12 × 9) ama içerik mm kâğıt boyundaysa mm.
 */
export function layoutUnitMm(doc, layoutName, lim = null) {
  const stored = docPageSetups(doc).current[layoutName];
  if (!stored && lim && Math.max(lim[2] - lim[0], lim[3] - lim[1]) >= 200) return 1;
  return paperUnitMm(resolvePaperUnits(doc, layoutName, stored || { units: layoutUnitsOf(doc, layoutName) }));
}
/**
 * Pafta ayarının kâğıt birimi (PLOT, önizleme, PUBLISH ve ölçek yazıları ortak kullanır): seçilmemiş (dosyadan gelen) inç, paftanın
 * sınırları 70 birimden büyükse unutulmuş 72 = 0 kodudur → mm. Kullanıcının seçtiği inç (unitsSet) değişmez.
 */
export function resolvePaperUnits(doc, layoutName, setup) {
  if (setup?.units !== 'in' || setup.unitsSet) return setup;
  const L = (doc?.layouts || []).find((x) => x.name === layoutName);
  return L?.min && L?.max && Math.max(L.max.x - L.min.x, L.max.y - L.min.y) > 70 ? { ...setup, units: 'mm' } : setup;
}

/** Pafta (layout) için varsayılan: 1:1, alan = pafta, çerçeve/antet yok, pay yok */
export function layoutDefault(over = {}) {
  return defaultPageSetup({ area: 'layout', scale: 1, frame: false, titleBlock: false, fitPad: 0, paperspaceLast: true, ...over }); // AutoCAD: yeni paftada pencereler önce, kâğıt alanı en son (bayrak 512; ekrandaki sıra)
}

// ---------------------------------------------------------------- belge kapsamı
const MODEL = 'Model';
const emptyStore = () => ({ v: 1, named: {}, current: {} });

/** Belgenin sayfa ayarları deposu (yoksa boş kurulur; belgeye yazılmaz — setDocPageSetups yazar) */
export function docPageSetups(doc) {
  const st = doc?._pageSetups;
  return st && typeof st === 'object' && st.named && st.current ? st : emptyStore();
}

/** Depoyu doğrulayıp belgeye yazar (.vcad yüklemesi, PAGESETUP "Tamam"). Boşsa siler. */
export function setDocPageSetups(doc, data) {
  if (!doc) return null;
  const st = sanitizeStore(data);
  if (!Object.keys(st.named).length && !Object.keys(st.current).length) delete doc._pageSetups; else doc._pageSetups = st;
  return doc._pageSetups || null;
}

export function sanitizeStore(data) {
  const out = emptyStore();
  const d = data && typeof data === 'object' ? data : {};
  const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).slice(0, 20000) : []);
  for (const k of keys(d.named)) { const n = str(k, 255).trim(); if (n) out.named[n] = normalizePageSetup({ ...d.named[k], name: n }); }
  for (const k of keys(d.current)) { const n = str(k, 255).trim(); if (n) out.current[n] = currentOf(d.current[k]); }
  return out;
}

/** Geçerli sayfa ayarı: layoutName (null/'' → Model). Kayıt yoksa uygun varsayılan. */
export function currentPageSetup(doc, layoutName) {
  const key = layoutName || MODEL;
  const st = docPageSetups(doc);
  const cur = st.current[key];
  if (cur) return normalizePageSetup(resolvePaperUnits(doc, layoutName, cur));
  const table = doc?._plotStyle?.table, own = table ? { styleTable: table } : {}; // STYLESMANAGER: çizimin etkin tablosu (src/ext/plotstyles.js)
  return key === MODEL ? defaultPageSetup(own) : layoutDefault({ ...sheetOf(doc, layoutName), ...own });
}
/**
 * Kayıtlı ayarı olmayan paftanın kâğıdı ve birimi: paftanın kendi boyutu (L.min/max); A1 pafta A3'e 1:1 kırpılarak basılmaz. Kâğıt
 * içeriği izlemez (AutoCAD): dışarı taşan pencere ya da kenarda unutulmuş nesne kâğıdı değiştirmez. Dosyada güvenilir boyut yoksa
 * (layoutSheet) varsayılan A3 kalır; PUBLISH böyle paftada içeriğin sığdığı kâğıdı seçer (layoutpage.js layoutPage).
 */
function sheetOf(doc, layoutName) {
  const L = (doc?.layouts || []).find((x) => x.name === layoutName);
  if (!L || typeof doc.paperDoc !== 'function') return { units: layoutUnitsOf(doc, layoutName) };
  const b = layoutLimitsIn(doc, L), mm = layoutUnitMm(doc, layoutName, b);
  const s = layoutSheet(L, b, mm), units = mm === 1 ? 'mm' : 'in';
  return s ? { units, ...sheetForSize((s[2] - s[0]) * mm, (s[3] - s[1]) * mm) } : { units };
}
/**
 * Paftanın güvenilir kâğıt dikdörtgeni (L.min / max); yoksa null: sınır yok, en küçük kâğıttan küçük ya da hiç ayarlanmamış 12 × 9.
 * b: içerik sınırları (layoutLimitsOf), mm: kâğıt biriminin mm karşılığı
 */
export function layoutSheet(L, b, mm = 1) {
  const w = L?.min && L.max ? L.max.x - L.min.x : 0, h = L?.min && L.max ? L.max.y - L.min.y : 0;
  if (!(w > 0 && h > 0) || Math.max(w, h) * mm < 209.5 || (w === 12 && h === 9 && b && (b[2] - b[0] > w || b[3] - b[1] > h))) return null;
  return [L.min.x, L.min.y, L.max.x, L.max.y];
}

/** Geçerli sayfa ayarını yazar (belge kirli işaretlenir) */
export function setCurrentPageSetup(doc, layoutName, setup) {
  const st = docPageSetups(doc);
  st.current[layoutName || MODEL] = currentOf(setup);
  setDocPageSetups(doc, st);
  if (doc) doc.dirty = true;
  return st.current[layoutName || MODEL];
}

/** Adlandırılmış ayar ekle / güncelle / sil (setup null → sil) */
export function putNamedPageSetup(doc, name, setup) {
  const n = str(name, 255).trim();
  if (!n) return null;
  const st = docPageSetups(doc);
  if (setup == null) delete st.named[n]; else st.named[n] = normalizePageSetup({ ...setup, name: n });
  setDocPageSetups(doc, st);
  if (doc) doc.dirty = true;
  return st.named[n] || null;
}

export function namedPageSetups(doc) { const st = docPageSetups(doc); return Object.keys(st.named).sort((a, b) => a.localeCompare(b, 'tr')).map((k) => st.named[k]); }

// ---------------------------------------------------------------- DXF / DWG PLOTSETTINGS eşlemesi
// Grup kodları (AcDbPlotSettings; DXF başvurusu "PLOTSETTINGS"): 1 ad, 2 cihaz (pc3), 4 kanonik ortam adı, 6 görünüm adı,
// 40/41/42/43 kenar boşluğu (sol/alt/sağ/üst, mm), 44/45 kâğıt ölçüsü (mm), 46/47 çizim kaydırma (mm),
// 48/49/140/141 pencere köşeleri, 142/143 özel ölçek (kâğıt / çizim birimi), 70 bayraklar, 72 kâğıt birimi
// (0 inç, 1 mm), 73 döndürme (0 yok, 1 90° saat yönü tersi, 2 ters, 3 90° saat yönü), 74 çizim alanı türü
// (0 ekran, 1 sınırlar (extents), 2 limits, 3 görünüm, 4 pencere, 5 pafta), 7 stil tablosu, 75 standart ölçek
// (0 sığdır, 16 1:1), 76 gölgeli çizim kipi, 77 gölgeli çözünürlük düzeyi, 78 özel DPI, 147 ölçek çarpanı.
export const PS_FLAGS = Object.freeze({ VP_BORDERS: 1, SHOW_STYLES: 2, CENTERED: 4, HIDDEN: 8, STD_SCALE: 16, PLOT_STYLES: 32, SCALE_LW: 64, PRINT_LW: 128, PS_LAST: 512, MODEL: 1024 });
const AREA_CODE = { display: 0, extents: 1, limits: 2, view: 3, window: 4, layout: 5 };
const CODE_AREA = ['display', 'extents', 'limits', 'view', 'window', 'layout'];

/** cihaz → pc3 adı (DXF grup 2) */
export function deviceToPc3(device) {
  if (!device || device === 'pdf') return 'DWG To PDF.pc3';
  if (device === 'svg') return 'None';
  if (device.startsWith('printer:')) return device.slice(8);
  return 'None';
}
export function pc3ToDevice(pc3) {
  const s = String(pc3 || '').trim();
  if (!s || /^none(_device)?$/i.test(s)) return 'pdf'; // none_device: AutoCAD'in "hiç seçilmemiş" değeri
  if (/pdf/i.test(s)) return 'pdf';
  if (/\.pc3$/i.test(s)) return 'pdf'; // bilinmeyen çizici yapılandırması → PDF (cihaz listesinde yok)
  return 'printer:' + s.slice(0, 280);
}

/**
 * Kenar boşluklarını ortamın (media) kenarlarından çizimin kâğıt kenarlarına çevirir ([sol, alt, sağ, üst]). rot: grup 73
 * (0 yok, 1 90° saat yönü tersi, 2 180°, 3 90° saat yönü). Ters yön: marginsToMedia.
 */
export function marginsFromMedia([l, b, r, t], rot) { return rot === 1 ? [b, r, t, l] : rot === 2 ? [r, t, l, b] : rot === 3 ? [t, l, b, r] : [l, b, r, t]; }
export const marginsToMedia = (m, rot) => marginsFromMedia(m, (4 - rot) & 3);

/**
 * Sayfa ayarı → PLOTSETTINGS grupları. unitMm: 1 model biriminin mm karşılığı (özel ölçek için).
 * Ölçek: VoltCAD N gerçek 1:N'dir; AutoCAD 142/143 = kâğıt birimi / çizim birimi → 143 = N · kâğıtMm / unitMm. Standart
 * ölçek 16 (1 = 1) yalnız bu oran 1 iken yazılır. paperSpace: pafta (1 çizim birimi = 1 kâğıt birimi; unitMm yok sayılır).
 * isModel: model sekmesi (bayrak 1024). Dönüş [[kod, değer], …] (sıra DXF'teki sıradır).
 */
export function pageSetupToPlotSettings(setup, { unitMm = 1, isModel = false, paperSpace = false } = {}) {
  const s = normalizePageSetup(setup);
  const paper = paperById(s.paper, s.custom) || paperById('A3');
  const natural = canonicalLandscape(paper);
  const [mw, mh] = orientedSize(paper, natural); // ortamın kendi yönü
  const rot = (s.landscape === natural ? 0 : 1) + (s.upsideDown ? 2 : 0);
  const m = marginsToMedia(s.margins || [0, 0, 0, 0], rot);
  const w = s.window || [0, 0, 0, 0];
  let flags = (s.center ? PS_FLAGS.CENTERED : 0) | (s.plotStyles ? PS_FLAGS.PLOT_STYLES : 0) | (s.plotLw ? PS_FLAGS.PRINT_LW : 0) |
    (s.lwScale ? PS_FLAGS.SCALE_LW : 0) | (s.paperspaceLast ? PS_FLAGS.PS_LAST : 0) | (s.hidePaperspace ? PS_FLAGS.HIDDEN : 0) | (isModel ? PS_FLAGS.MODEL : 0);
  const fit = s.scale === 'fit';
  const paperMm = paperUnitMm(s);
  let draw = fit || paperSpace ? (fit ? 1 : s.scale) : (s.scale * paperMm) / (unitMm > 0 ? unitMm : 1); // 1 kâğıt birimi = draw çizim birimi
  if (Math.abs(draw - 1) < 1e-9) draw = 1;
  if (draw === 1) flags |= PS_FLAGS.STD_SCALE;
  const shadeCode = Math.max(0, SHADE.indexOf(s.shade));
  return [
    [1, s.name], [2, deviceToPc3(s.device)], [4, canonicalMediaName(paper, { fullBleed: true, landscape: natural })], [6, s.view],
    [40, m[0]], [41, m[1]], [42, m[2]], [43, m[3]], [44, mw], [45, mh], [46, s.offset[0]], [47, s.offset[1]],
    [48, w[0]], [49, w[1]], [140, w[2]], [141, w[3]],
    [142, 1], [143, draw],
    [70, flags], [72, s.units === 'in' ? 0 : 1], [73, rot], [74, AREA_CODE[s.area] ?? 1], [7, s.styleTable],
    [75, !fit && draw === 1 ? 16 : 0], [76, shadeCode], [77, Math.max(0, QUALITY.indexOf(s.quality))], [78, s.dpi],
    [147, 1 / draw], [148, 0], [149, 0],
  ];
}
const canonicalLandscape = (paper) => paper.group === 'ISO' || paper.id === 'CUSTOM' ? true : false; // AutoCAD ISO ortamları yatay, ANSI/ARCH dikey

/**
 * PLOTSETTINGS → sayfa ayarı. src: [[kod, değer], …] ya da DWG okuyucu nesnesi {pageName, printer, plotFlags, mLeft,
 * mBottom, mRight, mTop, paperW, paperH, …} ya da {code: value} sözlüğü. paperSpace: pafta (unitMm = kâğıt birimi).
 */
export function pageSetupFromPlotSettings(src, { unitMm = 1, paperSpace = false } = {}) {
  const g = toMap(src);
  const flags = num(g[70], 0) | 0;
  const media = paperFromMediaName(g[4]);
  let paper = media?.id || 'A3', custom = media?.custom || null;
  const pw = num(g[44], 0), ph = num(g[45], 0);
  if (!media && pw > 0 && ph > 0) { paper = 'CUSTOM'; custom = [Math.min(pw, ph), Math.max(pw, ph)]; }
  const rot = num(g[73], 0) & 3;
  const naturalLand = pw > 0 && ph > 0 ? pw >= ph : media ? media.landscape : true;
  const landscape = rot === 1 || rot === 3 ? !naturalLand : naturalLand;
  const std = num(g[75], 0);
  const n142 = num(g[142], 1), n143 = num(g[143], 1);
  const units = num(g[72], 1) === 0 ? 'in' : 'mm';
  const paperMm = paperUnitMm({ units }), per = paperSpace ? 1 : (unitMm > 0 ? unitMm : 1) / paperMm; // 1 çizim birimi kaç kâğıt birimi
  let scale = 'fit';
  if ((flags & PS_FLAGS.STD_SCALE) && std === 16) scale = per; // 1 kâğıt birimi = 1 çizim birimi
  else if (!((flags & PS_FLAGS.STD_SCALE) && std === 0) && n142 > 0 && n143 > 0) scale = (n143 / n142) * per;
  const w = [num(g[48], 0), num(g[49], 0), num(g[140], 0), num(g[141], 0)];
  const m = marginsFromMedia([num(g[40], 0), num(g[41], 0), num(g[42], 0), num(g[43], 0)], rot);
  const shade = SHADE[num(g[76], 0)] || 'asDisplayed';
  return normalizePageSetup({
    name: g[1] || '', device: pc3ToDevice(g[2]), paper, custom, units,
    landscape, upsideDown: rot >= 2, area: CODE_AREA[num(g[74], 1)] || 'extents', window: box(w), view: g[6] || '',
    scale, center: !!(flags & PS_FLAGS.CENTERED), offset: [num(g[46], 0), num(g[47], 0)],
    styleTable: g[7] || '', plotStyles: !!(flags & PS_FLAGS.PLOT_STYLES), plotLw: !!(flags & PS_FLAGS.PRINT_LW), lwScale: !!(flags & PS_FLAGS.SCALE_LW),
    paperspaceLast: !!(flags & PS_FLAGS.PS_LAST), hidePaperspace: !!(flags & PS_FLAGS.HIDDEN),
    shade, quality: QUALITY[num(g[77], 2)] || 'normal', dpi: num(g[78], 300),
    margins: m.some((v) => v > 0) ? m : null,
    frame: false, titleBlock: false, fitPad: 0, lineMm: 0.25, // dosyadan gelen ayar: AutoCAD gibi yalnız çizim; "Varsayılan" kalınlık LWDEFAULT'un ilk değeri
  });
}

function toMap(src) {
  const g = {};
  if (Array.isArray(src)) { for (const it of src) if (Array.isArray(it) && it.length >= 2 && !(it[0] in g)) g[it[0]] = it[1]; return g; }
  if (!src || typeof src !== 'object') return g;
  if ('pageName' in src || 'printer' in src || 'plotFlags' in src) { // DWG okuyucu (src/dwg/r2000.js) alan adları
    const map = { pageName: 1, printer: 2, paperSize: 4, plotView: 6, mLeft: 40, mBottom: 41, mRight: 42, mTop: 43, paperW: 44, paperH: 45,
      realUnits: 142, drawUnits: 143, plotFlags: 70, paperUnits: 72, plotRotation: 73, plotType: 74, styleSheet: 7, scaleType: 75, shadePlotMode: 76, shadePlotResLevel: 77, shadePlotCustomDpi: 78, scaleFactor: 147 };
    for (const [k, c] of Object.entries(map)) if (src[k] !== undefined) g[c] = src[k];
    if (src.plotOrigin) { g[46] = src.plotOrigin.x; g[47] = src.plotOrigin.y; }
    if (src.winMin) { g[48] = src.winMin.x; g[49] = src.winMin.y; }
    if (src.winMax) { g[140] = src.winMax.x; g[141] = src.winMax.y; }
    return g;
  }
  for (const [k, v] of Object.entries(src)) if (/^\d+$/.test(k)) g[+k] = v;
  return g;
}
