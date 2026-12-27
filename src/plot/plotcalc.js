// Ü4.1 / Ü4.3 / Ü4.5 (u4-plot): yazdırma hesapları — saf mantık, DOM yok. Ayrıntı: docs/features/plot.md
//   plotWindow(doc, setup, ctx)        çizim alanı penceresi (Display / Extents / Limits / Window / Layout / View)
//   drawingLimits(doc)                 LIMMIN / LIMMAX (yoksa null)
//   layoutExtents(pd, viewports)        pafta içeriği: kâğıt nesneleri ∪ görünüm pencereleri
//   plotLayout(setup, win, unitMm)     kâğıt, yazdırılabilir alan, etkin çizim dikdörtgeni, ölçek, uyarılar (kısmi önizleme)
//   pdfOptions(doc, setup, ctx)        pdf.js plotPdf / plotPage seçenekleri
//   plotStyleFor(name)                 yerleşik / kayıtlı çizim stili tablosu → {colorMode, plotStyle}
import { paperById, orientedSize } from './papers.js';
import { isPlotLayer, viaSome } from './noplot.js';
import { layoutSheet, paperUnitMm, resolvePaperUnits } from './pagesetup.js';
import { registry as EXT } from '../ext-api.js';
import { builtinTables, makeStyler } from '../plotstyle/model.js';

/** Cihazın yazdırılamayan kenar boşluğu (mm): dosya cihazları tam taşma (0), yazıcılar 5 mm */
export function deviceMargins(device) {
  return device && String(device).startsWith('printer:') || device === 'system' ? [5, 5, 5, 5] : [0, 0, 0, 0];
}
export const FRAME_MARGIN = 10, TITLE_H = 18;

const pt2 = (p) => (Array.isArray(p) ? [+p[0], +p[1]] : p && typeof p === 'object' ? [+p.x, +p.y] : [NaN, NaN]);
/** Model LIMMIN/LIMMAX (DWG/DXF başlığı ya da .vcad header). Geçersizse null. */
export function drawingLimits(doc) {
  const h = doc?.header || {};
  const a = pt2(h.LIMMIN ?? h.$LIMMIN), b = pt2(h.LIMMAX ?? h.$LIMMAX);
  if (![...a, ...b].every(Number.isFinite) || !(b[0] > a[0] && b[1] > a[1])) return null;
  return [a[0], a[1], b[0], b[1]];
}

/**
 * Çizim alanı penceresi. ctx: {viewRect?: [..], layout?: {limits, name, viewports}, views?: Map(ad → [x0,y0,x1,y1])}
 * Paftada (ctx.layout) "Tümü" görünüm pencerelerini de kapsar (doc: kâğıt belgesi).
 * Dönüş {win, area, note?} — note: istenen alan kullanılamadı, yerine konan alan (ör. 'limits-missing').
 */
export function plotWindow(doc, setup, ctx = {}) {
  const ext = () => (ctx.layout ? layoutExtents(doc, ctx.layout.viewports) : typeof doc?.extents === 'function' ? doc.extents() : null);
  switch (setup.area) {
    case 'layout': if (ctx.layout?.limits) return { win: ctx.layout.limits, area: 'layout' }; return { win: ext(), area: 'extents', note: 'layout-missing' };
    case 'display': if (ctx.viewRect) return { win: ctx.viewRect, area: 'display' }; return { win: ext(), area: 'extents', note: 'display-missing' };
    case 'window': if (setup.window) return { win: setup.window, area: 'window' }; return { win: ext(), area: 'extents', note: 'window-missing' };
    case 'limits': { const l = ctx.layout ? ctx.layout.limits : drawingLimits(doc); if (l) return { win: l, area: 'limits' }; return { win: ext(), area: 'extents', note: 'limits-missing' }; }
    case 'view': { const v = setup.view && ctx.views?.get?.(setup.view); if (v) return { win: v, area: 'view' }; return { win: ctx.viewRect || ext(), area: ctx.viewRect ? 'display' : 'extents', note: 'view-missing' }; }
    default: return { win: ext(), area: 'extents' };
  }
}

/** Kâğıt kenar boşlukları [sol, alt, sağ, üst] mm: ayar → cihaz; çerçeve/antet açıkken en az 10 mm (paftada antet çizilmez, payı da yoktur) */
export function plotMargins(setup, inLayout = false) {
  const base = setup.margins || deviceMargins(setup.device);
  return setup.frame || (setup.titleBlock && !inLayout) ? base.map((v) => Math.max(v, FRAME_MARGIN)) : base.slice();
}

/**
 * Kâğıt yerleşimi (kısmi önizleme ve uyarılar). win: çizim penceresi; unitMm: 1 çizim biriminin mm karşılığı (paftada
 * kâğıt birimi). inLayout: pafta yazdırılıyor (antet payı ayrılmaz).
 * Alan "Pafta" ve ölçek sabitse AutoCAD gibi kâğıt (0,0) noktası yazdırılabilir alanın köşesine (+ kaydırma) oturur: AutoCAD
 * pafta sınırları tüm kâğıttır ve −kenar boşluğundan başlar. "Ortala" açıksa pafta sınırları kâğıdın ortasına gelir.
 * Dönüş {W, H, printable: [x0,y0,x1,y1], area: [..] (antetsiz çizim alanı), rect: [..] (çizimin kâğıttaki yeri),
 *        k (kâğıt mm / çizim birimi), N (etkin 1:N), fitN, clipped, lwFactor, warnings: [kod]}
 */
export function plotLayout(setup, win, unitMm = 1, inLayout = setup.area === 'layout') {
  const paper = paperById(setup.paper, setup.custom) || paperById('A3');
  const [W, H] = orientedSize(paper, setup.landscape);
  const m = plotMargins(setup, inLayout);
  const titleH = setup.titleBlock && !inLayout ? TITLE_H : 0;
  const printable = [m[0], m[1], W - m[2], H - m[3]];
  const area = [m[0], m[1] + titleH, W - m[2], H - m[3]];
  const warnings = [];
  if (!(area[2] > area[0] && area[3] > area[1])) warnings.push('no-area');
  const aw = Math.max(1e-9, area[2] - area[0]), ah = Math.max(1e-9, area[3] - area[1]);
  if (!win) return { W, H, printable, area, rect: null, k: 0, N: NaN, fitN: NaN, clipped: false, lwFactor: 1, warnings: [...warnings, 'no-window'], upsideDown: !!setup.upsideDown };
  const w = Math.max(1e-9, win[2] - win[0]), h = Math.max(1e-9, win[3] - win[1]);
  const um = unitMm > 0 ? unitMm : 1;
  const kFit = Math.min(aw / w, ah / h) * (1 - (setup.area === 'layout' ? 0 : setup.fitPad));
  const k = setup.scale === 'fit' ? kFit : um / setup.scale;
  const fitN = um / kFit;
  const rw = w * k, rh = h * k;
  const off = setup.offset || [0, 0];
  const sheet = setup.area === 'layout' && setup.scale !== 'fit'; // pafta kâğıda göre yerleşir, pencere köşesine göre değil
  const cx = setup.center ? (sheet ? W / 2 : (area[0] + area[2]) / 2) : area[0] + off[0] + rw / 2 + (sheet ? win[0] * k : 0);
  const cy = setup.center ? (sheet ? H / 2 : (area[1] + area[3]) / 2) : area[1] + off[1] + rh / 2 + (sheet ? win[1] * k : 0);
  const rect = [cx - rw / 2, cy - rh / 2, cx + rw / 2, cy + rh / 2];
  const eps = 0.01;
  const lim = sheet ? [0, 0, W, H] : area; // pafta sınırları kenar boşluklarını da içerir: yalnız kâğıttan taşma uyarılır
  const clipped = rect[0] < lim[0] - eps || rect[1] < lim[1] - eps || rect[2] > lim[2] + eps || rect[3] > lim[3] + eps;
  if (clipped) warnings.push('clipped');
  const N = um / k;
  const lwFactor = setup.lwScale ? Math.max(0.01, Math.min(100, 1 / N)) : 1;
  return { W, H, printable, area, rect, k, N, fitN, clipped, lwFactor, warnings, upsideDown: !!setup.upsideDown };
}

const BASIC = new Map(); // monochrome / grayscale: kalınlık, uç ve dolgu kuralı öteki tablolarla aynı (kalınlık nesneden)
const basicStyler = (n) => { if (!BASIC.has(n)) BASIC.set(n, makeStyler(builtinTables().find((T) => T.name.toLowerCase() === `${n}.ctb`))); return BASIC.get(n); };
/** Çizim stili tablosu → renk kipi ve stil kancası. Kayıtlı tablolar (Ü4.4): registerPlotStyleTable */
export function plotStyleFor(name, setup = null, doc = null, layout = null) {
  const n = String(name || '').trim();
  if (setup && setup.plotStyles === false) return { colorMode: 'color', plotStyle: null };
  if (!n) return { colorMode: 'color', plotStyle: null };
  if (/^monochrome\.(ctb|stb)$/i.test(n)) return { colorMode: 'mono', plotStyle: basicStyler('monochrome') };
  if (/^grayscale\.(ctb|stb)$/i.test(n)) return { colorMode: 'gray', plotStyle: basicStyler('grayscale') };
  const tbl = (EXT.plotStyleTables || []).find((x) => String(x.name).toLowerCase() === n.toLowerCase());
  if (tbl && typeof tbl.styleFor === 'function') return { colorMode: tbl.colorMode || 'color', plotStyle: (p, c) => { try { return tbl.styleFor(p, c); } catch { return null; } } };
  // Ü4.4: CTB/STB tablosu (src/ext/plotstyles.js sağlayıcısı)
  let S = null;
  try { S = EXT.plotStyleFor ? EXT.plotStyleFor(doc, { plotTable: n, layout }) : null; } catch { S = null; }
  if (S) return { colorMode: 'color', plotStyle: S };
  return { colorMode: 'color', plotStyle: null, missing: true };
}

/**
 * pdf.js seçenekleri. ctx: {viewRect, layout: {limits, paperDoc, viewports, name} | null, modelDoc, unitMm, title?: {date}}
 * Dönüş {doc (çizilecek belge), opts, layout (plotLayout çıktısı), win, area, note, unitMm (pencerenin birimi)}
 */
export function pdfOptions(doc, setup, ctx = {}) {
  // paftadayken her alan (Tümü / Ekran / Pencere / Sınırlar) kâğıt alanında ölçülür ve pencereler birlikte çizilir (AutoCAD)
  const inLay = !!ctx.layout;
  const isLay = inLay && setup.area === 'layout';
  if (inLay) setup = resolvePaperUnits(ctx.modelDoc || doc, ctx.layout.name, setup);
  const drawDoc = inLay ? ctx.layout.paperDoc : doc;
  let { win, area, note } = plotWindow(drawDoc, setup, ctx);
  const unitMm = inLay ? paperUnitMm(setup) : ctx.unitMm || 1; // pafta: sayfa ayarının kâğıt birimi (INSUNITS model içindir)
  // sabit ölçekli paftada kâğıt yerine oturur: dışarı taşan nesne paftayı kaydırmaz, kesilir ve uyarılır
  const all = win, sheet = isLay && area === 'layout' && setup.scale !== 'fit' ? layoutSheet((ctx.modelDoc || doc)?.layouts?.find((x) => x.name === ctx.layout.name), win, unitMm) : null;
  if (sheet) win = sheet;
  const lay = plotLayout(setup, win, unitMm, inLay);
  const at = (i, j) => lay.rect[j] + (all[i] - sheet[j]) * lay.k; // nesne sınırının kâğıttaki yeri: paftadan taşsa da kâğıda sığan kesilmez
  if (sheet && !lay.clipped && lay.rect && (at(0, 0) < -0.01 || at(1, 1) < -0.01 || at(2, 0) > lay.W + 0.01 || at(3, 1) > lay.H + 0.01)) { lay.clipped = true; lay.warnings.push('clipped'); }
  if (isLay && setup.frame && !lay.clipped && frameCuts(lay, win, drawDoc, ctx.layout.viewports)) { lay.clipped = true; lay.warnings.push('clipped'); }
  const placed = isLay && setup.scale !== 'fit' && lay.rect; // pafta: köşe plotLayout'tan (kâğıt 0,0 kuralı)
  const paper = paperById(setup.paper, setup.custom) || paperById('A3');
  const st = plotStyleFor(setup.styleTable, setup, drawDoc, inLay ? { modelDoc: ctx.modelDoc || doc } : null);
  const showTitle = setup.titleBlock && !inLay;
  const opts = {
    window: win, unitMm, paper: paper.id, paperSize: [paper.w, paper.h], landscape: setup.landscape, upsideDown: setup.upsideDown,
    scaleN: setup.scale === 'fit' ? null : setup.scale, fitPad: isLay ? 0 : setup.fitPad,
    margins: plotMargins(setup, inLay), noFrame: !setup.frame, center: placed ? false : setup.center, offset: placed ? [lay.rect[0] - lay.area[0], lay.rect[1] - lay.area[1]] : setup.offset,
    mono: st.colorMode === 'mono', colorMode: st.colorMode, plotStyle: st.plotStyle, lineMm: setup.lineMm, useLw: setup.plotLw,
    lwScale: lay.lwFactor, transparency: setup.transparency,
    layout: inLay ? { viewports: ctx.layout.viewports, modelDoc: ctx.modelDoc || doc } : null, paperLast: inLay && setup.paperspaceLast,
    clipWindow: area === 'window' || area === 'display' || area === 'limits' || area === 'view',
    title: showTitle ? { project: setup.title.project, drawing: setup.title.drawing || ctx.title?.drawing || '', author: setup.title.author, date: ctx.title?.date || '' } : null,
  };
  if (isLay && !opts.margins.some((v) => v > 0)) opts.margin = 0;
  return { doc: drawDoc, opts, layout: lay, win, area, note, unitMm, styleMissing: !!st.missing };
}

/** Paftada çerçeve çizim alanını daraltır: kâğıda düşen bir nesne ya da pencere çerçevenin dışına taşıp kesiliyor mu */
function frameCuts(lay, win, pd, viewports) {
  if (!lay.rect) return false;
  const [px0, py0, px1, py1] = lay.printable, e = 0.01;
  const cut = (b) => {
    const x0 = lay.rect[0] + (b[0] - win[0]) * lay.k, y0 = lay.rect[1] + (b[1] - win[1]) * lay.k, x1 = lay.rect[0] + (b[2] - win[0]) * lay.k, y1 = lay.rect[1] + (b[3] - win[1]) * lay.k;
    return x1 > 0 && y1 > 0 && x0 < lay.W && y0 < lay.H && (x0 < px0 - e || y0 < py0 - e || x1 > px1 + e || y1 > py1 + e);
  };
  const prints = (n) => isPlotLayer(n, pd?.layers?.get(n)); // blok başvurusunun katmanı kapalıysa içindekiler yine basılır
  const plots = (n) => { const L = pd?.layers?.get(n); return isPlotLayer(n, L) && !L?.off && !L?.frozen; };
  for (const it of pd?.items?.values?.() || []) if (it.bbox && prints(it.e?.layer ?? '0') && it.prims?.some((p) => !p.infinite && !p.noplot && plots(p.layer) && !viaSome(p, (n) => !prints(n))) && cut(it.bbox)) return true;
  return (viewports || []).some((v) => v.viewportCenter && plots(v.layer ?? '0') && cut([v.viewportCenter.x - v.width / 2, v.viewportCenter.y - v.height / 2, v.viewportCenter.x + v.width / 2, v.viewportCenter.y + v.height / 2]));
}

/** Çıktı dosyası adı: <çizim>[_<pafta>]_<kâğıt>_<ölçek>.<uzantı> (dosya sisteminde güvenli); pafta adı yoksa aynı çizimin paftaları birbirinin üzerine yazılırdı */
export function outputName(base, setup, ext = 'pdf', layout = '') {
  const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80);
  const sc = setup.scale === 'fit' ? 'sigdir' : (setup.scale >= 1 ? `1-${+(+setup.scale).toPrecision(6)}` : `${+(1 / setup.scale).toPrecision(6)}-1`);
  const lay = safe(layout);
  return `${safe(base) || 'cizim'}${lay && lay !== safe(base) ? `_${lay}` : ''}_${safe(setup.paper)}_${sc}.${ext}`;
}

/** Pafta içeriğinin kapsamı: kâğıt alanı nesneleri ∪ görünüm pencereleri (yoksa null) */
export function layoutExtents(pd, viewports, onlyVisible = true) {
  let b = pd?.extents ? pd.extents(onlyVisible) : null;
  for (const vp of viewports || []) {
    if (!vp.viewportCenter) continue;
    const { x, y } = vp.viewportCenter, w = vp.width / 2, h = vp.height / 2;
    if (![x, y, w, h].every(Number.isFinite)) continue;
    b = b ? [Math.min(b[0], x - w), Math.min(b[1], y - h), Math.max(b[2], x + w), Math.max(b[3], y + h)] : [x - w, y - h, x + w, y + h];
  }
  return b;
}

/**
 * Pafta kâğıt sınırları (src/main.js layoutLimits ile aynı kural): kâğıt nesneleri + görünüm pencereleri; pafta
 * sınırları (L.min/max) içeriği kapsıyorsa sınırlar. pd: doc.paperDoc(L).
 */
export function layoutLimitsOf(L, pd) {
  const b = layoutExtents(pd, L?.viewports, false);
  if (L?.min && L?.max && L.max.x > L.min.x && L.max.y > L.min.y) {
    const lim = [L.min.x, L.min.y, L.max.x, L.max.y];
    if (!b || (lim[0] <= b[0] + 1e-6 && lim[1] <= b[1] + 1e-6 && lim[2] >= b[2] - 1e-6 && lim[3] >= b[3] - 1e-6)) return lim;
  }
  return b || [0, 0, 420, 297];
}

/** Paftanın sınırları; açılmamış paftada geçici kopyadan okunur (belge değişmez, layout._doc kurulmaz) */
export function layoutLimitsIn(doc, L) {
  return layoutLimitsOf(L, L._doc || doc.paperDoc({ ...L, entities: structuredClone(L.entities || []), viewports: structuredClone(L.viewports || []) }));
}
