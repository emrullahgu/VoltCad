// Pafta → çizdirme sayfası {doc, opts} (r5-plot). PUBLISH, tüm paftalar PDF'i, proje paketi ve rapor kitabı aynı hesabı kullanır.
// Ayrıntı: docs/features/publish.md
//
// Paftanın sayfa ayarı (PAGESETUP) kayıtlıysa AutoCAD gibi o kullanılır (PLOT ile aynı sonuç: pdfOptions). Yoksa kâğıt, paftanın
// boyutundan (güvenilir değilse içeriğinden) seçilir. Kâğıt alanı kâğıt birimindedir (mm / inç); INSUNITS yalnız modeli ilgilendirir.
import { pdfOptions, layoutLimitsOf, layoutLimitsIn } from './plotcalc.js';
import { docPageSetups, normalizePageSetup, layoutUnitMm, layoutSheet, resolvePaperUnits } from './pagesetup.js';
import { sheetForSize, paperById } from './papers.js';

/** Sekmenin KAYITLI sayfa ayarı (layoutName null → Model); yoksa null */
export function storedPageSetup(doc, layoutName) {
  const s = docPageSetups(doc).current[layoutName || 'Model'];
  return s ? normalizePageSetup(s) : null;
}

/** Adlandırılmış sayfa ayarı (büyük/küçük harf duyarsız); yoksa null */
export function namedSetup(doc, name) {
  const nm = docPageSetups(doc).named, k = name && Object.keys(nm).find((x) => x.toLowerCase() === String(name).toLowerCase());
  return k ? normalizePageSetup(nm[k]) : null;
}

/**
 * Paftada 1 kâğıt biriminin mm karşılığı, yayınlanan sayfayla (layoutPage) aynı: kayıtlı ayar yoksa pafta sınırları yerine
 * gerçek içerik sınırları kullanılır. Pencere ölçeği yazıları, alanlar ve ön denetim bunu kullanır.
 */
export function layoutPageUnitMm(doc, name) {
  const u = layoutUnitMm(doc, name), L = u === 1 || docPageSetups(doc).current[name] ? null : (doc?.layouts || []).find((x) => x.name === name); // içerik yalnız inçten mm'ye çevirebilir
  if (!L || typeof doc.paperDoc !== 'function') return u;
  return layoutUnitMm(doc, name, layoutLimitsIn(doc, L));
}

/** Sayfa listesindeki seçimler (kâğıt / yön / ölçek 'auto' değilse) kayıtlı ayarın yerine geçer */
export function overrideSetup(s, { paper = 'auto', orient = 'auto', scale = 'auto' } = {}) {
  const o = { ...s };
  if (paper !== 'auto' && paperById(paper)) { o.paper = paper; o.custom = null; o.margins = null; }
  if (orient !== 'auto') o.landscape = orient === 'landscape';
  if (scale !== 'auto') o.scale = scale;
  return normalizePageSetup(o);
}

/** Sabit ölçekli içerik (gerçek mm) kâğıdın çizim alanına (mm) sığmıyor mu */
export const overflows = (w, h, scaleN, pw, ph) => scaleN > 0 && (w / scaleN > pw + 0.5 || h / scaleN > ph + 0.5);
/** İçeriğe (mm) göre kâğıt (papers.js sheetForSize); paperSize: pdf.js A serisi dışındaki kâğıtların ölçüsünü bilmez */
function autoPaper(w, h) {
  const { paper, custom, landscape } = sheetForSize(w, h), p = custom ? { w: custom[0], h: custom[1] } : paperById(paper);
  return { paper, landscape, paperSize: [p.w, p.h] };
}

/**
 * Pafta sayfası. o: {named: adlandırılmış ayar (paftanınkinin yerine), over: {paper, orient, scale}, usePageSetup (varsayılan true), base: kayıtlı ayar yoksa renk / kalınlık seçenekleri}
 * viewRect: pafta ekrandaysa görünür alan ("Ekran"). Dönüş {doc, opts, setup: kullanılan kayıtlı ayar | null, styleMissing, note: kullanılamayan alan (plotWindow) ya da 'sheet-clipped': kâğıdın dışına taşan nesne kesilir, clipped: sayfada bir yer kesiliyor (kayıtlı ayarda da)}
 */
export function layoutPage(doc, L, { over = {}, usePageSetup = true, base = {}, named = '', viewRect = null } = {}) {
  const pd = doc.paperDoc(L), limits = layoutLimitsOf(L, pd), viewports = L.viewports || [];
  const stored = namedSetup(doc, named) || (usePageSetup ? storedPageSetup(doc, L.name) : null);
  if (stored) {
    const setup = overrideSetup(resolvePaperUnits(doc, L.name, stored), over);
    const P = pdfOptions(doc, setup, { layout: { name: L.name, limits, paperDoc: pd, viewports }, modelDoc: doc, viewRect });
    return { doc: P.doc, opts: P.opts, setup, styleMissing: P.styleMissing, note: P.note, clipped: P.layout.clipped };
  }
  const unitMm = layoutUnitMm(doc, L.name, limits); // güncellenmemiş inç sınırlı mm paftası metrelerce büyük sayılmaz
  const sheet = layoutSheet(L, limits, unitMm) || limits; // PLOT'un kâğıdı (pagesetup.js currentPageSetup): dışarı taşan nesne kâğıdı büyütmez
  const w = (sheet[2] - sheet[0]) * unitMm, h = (sheet[3] - sheet[1]) * unitMm;
  const pp = over.paper && over.paper !== 'auto' ? { paper: over.paper, landscape: w >= h } : autoPaper(w, h);
  if (over.orient && over.orient !== 'auto') pp.landscape = over.orient === 'landscape';
  const [a, b] = pp.paperSize || (({ w: x, h: y }) => [x, y])(paperById(pp.paper));
  const [PW, PH] = pp.landscape ? [b, a] : [a, b];
  const scaleN = typeof over.scale === 'number' ? over.scale : over.scale === 'fit' ? null : w <= PW + 0.5 && h <= PH + 0.5 ? 1 : null;
  const cut = limits.some((v, i) => (i < 2 ? sheet[i] - v : v - sheet[i]) * unitMm > 0.01);
  return { doc: pd, opts: { mono: false, lineMm: 0.25, useLw: true, ...base, ...pp, unitMm, window: sheet, scaleN, margin: 0, noFrame: true, paperLast: true, layout: { viewports, modelDoc: doc }, title: null }, setup: null, styleMissing: false, clipped: cut || overflows(w, h, scaleN, PW, PH), ...(cut ? { note: 'sheet-clipped' } : {}) };
}
