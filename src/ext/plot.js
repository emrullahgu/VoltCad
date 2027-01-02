// Ü4.1–Ü4.3, Ü4.5 (u4-plot): AutoCAD tipi yazdırma. Saf mantık src/plot/*.js; belge docs/features/plot.md
//   PLOT / PRINT / YAZDIR / Ctrl+P   yazdırma diyaloğu (cihaz, kâğıt, alan, ölçek, kaydırma, yön, stil, gölgeleme, kısmi önizleme)
//   -PLOT / -YAZDIR                  komut satırı sırası (AutoCAD sırası; betik / LISP)
//   LIMITS / SINIRLAR                çizim (model) ya da pafta sınırları — "Sınırlar" yazdırma alanı
//   PAGESETUP / SAYFAAYARI           sayfa ayarı yöneticisi (adlandırılmış ayarlar, geçerli paftaya ata)
//   PREVIEW / ONIZLEME / ÖNİZLEME    tam önizleme (kâğıda giden vektörel çizim)
// Sayfa ayarları belgede saklanır (.vcad 'pagesetups'); DXF/DWG için src/plot/pagesetup.js eşleme işlevleri.
// Çekirdekteki eski "Ölçekli PDF" diyaloğu (src/main.js plotDialog) app.plotDialog üzerinden devralınır.
import { registerCommand, registerAction, registerTool, registerMenuItem, registerNativeHook, registerLoadHook, registerInit, getHost, plotStyleTables, plotStyleNames, toolPrompt, promptTool, readInput, getSysvar, registerDocState, registry } from '../ext-api.js';
import { t, tn, getOutLang, numLocale, tc } from '../i18n.js';
import { sayi } from '../karar.js';
import { nothingToPlot } from '../help/advice.js';
import { plotPdf, plotPage } from '../pdf.js';
import { unitToMeter } from '../calc.js';
import { formatN } from '../scalelist.js';
import { PAPER_CATALOG, paperById, orientedSize, CUSTOM_MIN, CUSTOM_MAX } from '../plot/papers.js';
import {
  normalizePageSetup, currentPageSetup, setCurrentPageSetup, namedPageSetups, putNamedPageSetup, docPageSetups, sanitizeStore, setDocPageSetups,
  pageSetupFromPlotSettings, AREAS, SHADE, QUALITY, PS_FLAGS,
} from '../plot/pagesetup.js';
import { pageFromRecord } from '../dxf/tableprops.js';
import { pdfOptions, plotLayout, plotWindow, outputName, layoutLimitsOf, drawingLimits } from '../plot/plotcalc.js';
import { pageToSvg } from '../plot/svg.js';
import { applyTableRename } from './plotstyles.js'; // 'plotstyle' kancası sayfa ayarlarından önce çalışır
import './plotfont.js'; // Kiril, Arapça, Çince… için yazı tipi (EXT.autoPlotFont)
import { deviceList, deviceKind, printSvg } from '../plot/devices.js';
import { plotSteps, initialState, nextStep, stepSpec, applyAnswer } from '../plot/cmdline.js';
import { scalePicker } from './scalelist.js';
import { isMod } from '../platform.js';
import { enterRuns } from '../ui/dialogs.js';

const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };
/** İnceleme modunda (salt okunur) yazdırma ve sayfa ayarı kapalıdır (src/ext/review.js ile aynı kural) */
function readOnly() {
  let on = false;
  try { on = Number(getSysvar('VCREVIEW', 0)) === 1; } catch { /* değişken yok */ }
  if (on) say(t('İnceleme modunda kaydetme ve yazdırma kapalı: önce moddan çıkın (INCELE)'), true);
  return on;
}
const baseName = (H) => String(H?.app?.fileName || docOf(H)?.name || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');

// ---------------------------------------------------------------- belge kalıcılığı
registerNativeHook({
  key: 'pagesetups',
  save: (doc) => (doc?._pageSetups ? sanitizeStore(doc._pageSetups) : undefined),
  load: (doc, data) => { if (doc) { resetDoc(doc); if (data) { setDocPageSetups(doc, data); applyTableRename(doc); } } },
});
// LIMMIN / LIMMAX .vcad başlığında yazılmaz (toNative yalnız INSUNITS verir): "Sınırlar" alanı için ayrıca saklanır
registerNativeHook({
  key: 'limits',
  save: (doc) => drawingLimits(doc) || undefined,
  load: (doc, v) => { if (doc) putLimits(doc, Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) ? v : null); },
});
function putLimits(doc, v) {
  doc.header = doc.header || {};
  if (v) { doc.header.LIMMIN = { x: v[0], y: v[1] }; doc.header.LIMMAX = { x: v[2], y: v[3] }; } else { delete doc.header.LIMMIN; delete doc.header.LIMMAX; }
}
/** Yeni çizim yüklendi: aynı CadDocument yeniden kullanılır — önceki çizimin sayfa ayarları ve diyalog durumu taşınmaz */
function resetDoc(doc) {
  delete doc._pageSetups;
  loadSeq++;
  const cur = docOf();
  if (!cur || cur === doc) { pendingWindow = null; pick = null; lastSetup = null; }
}

// DWG/DXF yükleme: katman "Yazdırma" bayrağı (libredwg plotFlag) ve — okuyucu verirse — pafta sayfa ayarları
registerLoadHook((db, doc) => {
  if (!doc) return;
  resetDoc(doc);
  // LibreDWG DXF'te grup 290 yokken de plotFlag = 0 verir: yalnız src/plot/dxfplot.js düzelttiyse güvenilir
  const trust = !/\.dxf$/i.test(String(doc.name || '')) || !!db?.dxfPlotFlags;
  for (const l of db?.layers || []) {
    const L = doc.layers.get(l?.name);
    if (!L || !trust) continue;
    if (l.plotFlag === 0 || l.plotFlag === false || l.plot === false) L.plot = false;
  }
  loadPageSetups(db, doc);
});
/** Dosyadaki sayfa ayarları → doc._pageSetups (şablon paftası alınırken de: contentsrc.js) */
export function loadPageSetups(db, doc) {
  const unitMm = unitToMeter(doc.units) * 1000;
  const st = docPageSetups(doc); // boş depo
  let n = 0;
  for (const lay of db?.layouts || []) {
    const src = lay?.plotSettings || (lay && ('plotFlags' in lay || 'pageName' in lay) ? lay : null);
    if (!src || !lay.name) continue;
    const isModel = /^model$/i.test(lay.name);
    st.current[isModel ? 'Model' : lay.name] = Array.isArray(src) ? pageFromRecord({ pairs: src, x: lay.plotX }, { unitMm, isModel }) : pageSetupFromPlotSettings(src, isModel ? { unitMm } : { paperSpace: true });
    n++;
  }
  for (const p of db?.pageSetups || []) { // adlandırılmış ayarlar (bayrak 1024: model)
    const isModel = !!((parseInt(p.pairs.find((x) => x[0] === 70)?.[1], 10) || 0) & PS_FLAGS.MODEL);
    st.named[p.name] = { ...pageFromRecord(p, { unitMm, isModel }), model: isModel };
    n++;
  }
  if (n) setDocPageSetups(doc, st);
}

// ---------------------------------------------------------------- bağlam
/** Yazdırma bağlamı: layoutName null → model; verilirse o pafta (sekmeye geçmeden) */
export function plotContext(H = getHost(), layoutName = undefined) {
  const doc = docOf(H);
  const r = H?.renderer;
  const cur = H?.app?.inLayout && r?.layout ? r.layout : null;
  const name = layoutName === undefined ? cur?.name || null : layoutName && layoutName !== 'Model' ? layoutName : null;
  let layout = null;
  if (name) {
    if (cur && cur.name === name) layout = cur;
    else {
      const L = (doc?.layouts || []).find((x) => x.name === name);
      if (L && typeof doc.paperDoc === 'function') { const pd = doc.paperDoc(L); layout = { name: L.name, limits: layoutLimitsOf(L, pd), paperDoc: pd, viewports: L.viewports || [] }; }
    }
  }
  const viewRect = liveViewRect(H, name);
  return {
    doc, layout, layoutName: layout?.name || null, modelDoc: doc, viewRect,
    unitMm: H?.unitMm ? H.unitMm() : unitToMeter(doc?.units) * 1000,
    layouts: (doc?.layouts || []).map((l) => l.name),
    title: plotDate(),
  };
}
/** Ekrandaki alanın görünür dikdörtgeni; name (null → model) ekranda değilse null */
export function liveViewRect(H, name) {
  const cur = H?.app?.inLayout && H.renderer?.layout ? H.renderer.layout.name : null;
  return cur === (name || null) ? H?.renderer?.viewRect?.() || null : null;
}
/** Antet tarihi (çıktı dilinde); PUBLISH de kullanır */
export const plotDate = () => ({ date: new Date().toLocaleDateString(numLocale(getOutLang())) });

const styleTableNames = () => {
  const seen = new Set();
  return ['monochrome.ctb', 'grayscale.ctb', ...plotStyleTables().map((x) => x.name), ...plotStyleNames()].filter((n) => { const k = String(n).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
};

// ---------------------------------------------------------------- çizdirme
let lastSetup = null; // "<Önceki yazdırma>"
/** İstenen alan / stil kullanılamadıysa uyarı metinleri (diyalog, -PLOT, PREVIEW ve app.plotSetup.run aynı metni verir) */
export function plotNotes(P, s) {
  const out = [];
  const note = { 'limits-missing': () => t('⚠ Çizimde sınır (LIMITS) yok — çizimin kapsamı yazdırılır.'), 'window-missing': () => t('⚠ Pencere seçilmedi — çizimin kapsamı yazdırılır. Alan seçmek için PLOT penceresinde "Pencere <" düğmesine basın.'), 'display-missing': () => t('⚠ Bu pafta ekranda değil — paftanın kapsamı yazdırılır. Ekran alanı için önce pafta sekmesine geçin.'),
    'view-missing': () => t('⚠ Adlandırılmış görünüm alanı desteklenmiyor ("{n}") — onun yerine ekran ya da çizimin kapsamı yazdırılır.', { n: s.view }),
  }[P.note];
  if (P.layout?.clipped || P.clipped || P.note === 'sheet-clipped') out.push(t('⚠ Çizim yazdırılabilir alana sığmıyor; kenarlar kırpılır.'));
  if (note) out.push(note());
  if (P.styleMissing) out.push(t('⚠ "{n}" çizim stili tablosu yüklü değil — renkli yazdırılır.', { n: s.styleTable }));
  return out;
}
/**
 * Dosyayı kaydeder. file: -PLOT'ta yazılan ad ya da yol. Masaüstünde daha önce onaylanmış yola diyalogsuz yazılır; yeni
 * yolda kaydetme penceresi bu yolla açılır (electron/main.cjs güvenlik kuralı). Dönüş false: kullanıcı vazgeçti.
 */
async function savePlotFile(H, name, blob, type, filters, file) {
  const own = file ? file.split(/[\\/]/).pop() : name;
  const d = typeof window !== 'undefined' ? window.desktop : null;
  if (file && file !== own && d?.isDesktop && typeof d.saveFile === 'function') {
    const p = await d.saveFile({ defaultName: own, path: file, data: new Uint8Array(await blob.arrayBuffer()), filters, backup: false });
    return p || false;
  }
  return (await H.saveBlob(own, blob, type, filters)) === null ? false : own;
}
/**
 * Ayara göre çizer: PDF/SVG dosyası ya da yazıcı. toFile: yazıcı yerine dosyaya (PDF) yaz; file: dosya adı / yolu.
 * Dönüş Promise<boolean>
 */
export async function runPlot(setup, ctx, H = getHost(), { copies = 1, toFile = false, file = null } = {}) {
  if (readOnly()) return false;
  const s = normalizePageSetup(setup), asked = normalizePageSetup(setup);
  if (!s.title.drawing) s.title.drawing = baseName(H);
  // açılmamış paftadaki ya da daha yüklenmemiş altlık beklenir; çizimin kapsamı PDF'in boyuna da bağlıdır
  const lost = await registry.imagesNote?.(ctx.modelDoc || ctx.doc, [ctx.layout ? ctx.layoutName ?? ctx.layout.name : null]);
  const P = pdfOptions(ctx.doc, s, ctx);
  if (!P.win) { say(t('Yazdırılacak alan yok'), true); return false; }
  // uyarılar sonuç iletisinde yinelenir: kayıt penceresi açıkken ekrandaki ileti kaybolur
  const warns = [], warn = (m) => { if (m) { warns.push(m); say(m, true); } }, done = (m) => say([m, ...new Set(warns)].join('\n'), warns.length > 0);
  warn(lost);
  lastSetup = asked; // boş çizim adı boş kalır: çizim başka adla kaydedilirse yeni ad basılır
  [...plotNotes(P, s), registry.staleDrawing?.()].forEach(warn);
  P.opts.onMissing = (chars) => warn(missingFont(chars));
  const cancelled = () => { say(t('Yazdırma iptal edildi')); return false; };
  const base = s.title.drawing || baseName(H);
  try {
    say(t('Yazdırılıyor…'));
    if (s.device === 'pdf' || (toFile && s.device !== 'svg')) {
      const { bytes, scaleText } = await plotPdf(P.doc, { ...P.opts, ocg: s.pdfLayers, docTitle: ctx.layoutName ? `${base} - ${ctx.layoutName}` : base });
      if (!(await savePlotFile(H, outputName(base, s, 'pdf', ctx.layoutName), new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }], file))) return cancelled();
      done(t('PDF hazır: {paper} {scaleText}', { paper: paperById(s.paper, s.custom)?.label || s.paper, scaleText }));
      return true;
    }
    const pg = await plotPage(P.doc, P.opts);
    const wmm = (pg.W * 25.4) / 72, hmm = (pg.H * 25.4) / 72;
    const svg = pageToSvg(pg, { widthMm: wmm, heightMm: hmm, onSkipped: (n) => warn(imgSkipped(n)) });
    if (s.device === 'svg') {
      if (!(await savePlotFile(H, outputName(base, s, 'svg', ctx.layoutName), new Blob([svg], { type: 'image/svg+xml' }), 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }], file))) return cancelled();
      done(t('SVG hazır: {scaleText}', { scaleText: pg.scaleText }));
      return true;
    }
    const r = await printSvg(svg, { device: s.device, widthMm: wmm, heightMm: hmm, copies, title: base });
    if (!r.ok) return cancelled();
    done(r.how === 'printer' ? t('Yazıcıya gönderildi: {name}', { name: s.device.slice(8) }) : r.how === 'system' ? t('Yazıcıya gönderildi') : t('Yazdırma diyaloğu açıldı'));
    return true;
  } catch (err) {
    console.error(err);
    say(t('Yazdırma başarısız: {msg}', { msg: err?.message || String(err) }), true);
    return false;
  }
}

// ---------------------------------------------------------------- kısmi önizleme (SVG, DOM)
const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}) { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; }
/** Kâğıt, yazdırılabilir alan (kesikli) ve çizimin yeri (mavi) — AutoCAD "kısmi önizleme" */
export function partialPreviewEl(lay, size = 180) {
  const s = size / Math.max(lay.W, lay.H);
  const W = lay.W * s, Hh = lay.H * s;
  const root = svgEl('svg', { width: Math.ceil(W + 8), height: Math.ceil(Hh + 8), viewBox: `-4 -4 ${W + 8} ${Hh + 8}`, role: 'img', 'aria-label': t('Kısmi önizleme') });
  const Y = (y) => Hh - y * s;
  const rect = (b, attrs) => svgEl('rect', { x: b[0] * s, y: Y(b[3]), width: Math.max(0.5, (b[2] - b[0]) * s), height: Math.max(0.5, (b[3] - b[1]) * s), ...attrs });
  root.append(svgEl('rect', { x: 2, y: 2, width: W, height: Hh, fill: 'rgba(0,0,0,.25)' }), svgEl('rect', { x: 0, y: 0, width: W, height: Hh, fill: '#fff', stroke: '#888', 'stroke-width': 0.5 }));
  const turn = (b) => (lay.upsideDown ? [lay.W - b[2], lay.H - b[3], lay.W - b[0], lay.H - b[1]] : b); // ters çıktı kâğıt ortasında 180° döner
  root.append(rect(turn(lay.printable), { fill: 'none', stroke: '#999', 'stroke-dasharray': '3 2', 'stroke-width': 0.6 }));
  if (lay.rect) root.append(rect(turn(lay.rect), { fill: lay.clipped ? 'rgba(220,60,60,.25)' : 'rgba(40,110,220,.22)', stroke: lay.clipped ? '#d33' : '#2a6edc', 'stroke-width': 0.8 }));
  return root;
}

// ---------------------------------------------------------------- PLOT / sayfa ayarı diyaloğu
/**
 * mode 'plot': PLOT diyaloğu (Tamam = çizdir); mode 'setup': sayfa ayarı düzenleme (Tamam = onResult(ayar)).
 * Pencere seçimi / önizleme diyaloğu kapatıp yeniden açar; onResult bu geçişlerde taşınır. Dönüş Promise<ayar | null>.
 */
/** Yazdırma alanının ekrandaki adı (Yazdır penceresi ve sayfa ayarı özeti aynı adı yazar) */
const areaName = (k, paper) => ({ layout: t('Pafta'), extents: t('Kapsam (extents)'), display: t('Ekran (display)'), limits: paper ? t('Sınırlar (kâğıt)') : t('Sınırlar (limits)'), window: t('Pencere') })[k] || k;
export function plotDialog(H = getHost(), { mode = 'plot', setup = null, ctx = null, title = null, onResult = null, copies: copies0 = 1 } = {}) {
  const doc = docOf(H);
  if (!doc) { say(t('Açık çizim yok'), true); return Promise.resolve(null); }
  if (mode === 'plot' && !doc.items?.size && !(doc.layouts || []).length) { say(nothingToPlot(), true); return Promise.resolve(null); }
  if (readOnly()) return Promise.resolve(null);
  const c = ctx || plotContext(H);
  let s = normalizePageSetup(setup || currentPageSetup(doc, c.layoutName));
  if (!c.layout && s.area === 'layout') s.area = 'extents';
  if (pendingWindow) { s.window = pendingWindow; s.area = 'window'; pendingWindow = null; }
  const stale = registry.staleDrawing?.() || '';
  const autoName = baseName(H); // boş çizim adı yerine gösterilir, ayara yazılmaz (Farklı kaydet'ten sonra eski ad basılmasın)
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const sel = (opts, val, onch) => { const e = h('select', {}, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l))); if (onch) e.addEventListener('change', onch); return e; };
    const chk = (v, label) => { const i = h('input', { type: 'checkbox', checked: !!v }); return { i, el: h('label', { class: 'chk' }, i, label) }; };
    const numIn = (v, w = 70, step = 'any') => h('input', { type: 'number', step, value: String(v), style: `width:${w}px` });
    // --- sayfa ayarı adı
    const named = namedPageSetups(doc);
    const psSel = sel([['', t('<Yok>')], ...(lastSetup ? [['@prev', t('<Önceki yazdırma>')]] : []), ...named.map((x) => ['n:' + x.name, x.name])], s.name ? 'n:' + s.name : '');
    psSel.addEventListener('change', () => {
      const v = psSel.value;
      const src = v === '@prev' ? lastSetup : v.startsWith('n:') ? named.find((x) => x.name === v.slice(2)) : null;
      if (src) { s = normalizePageSetup({ ...src, window: src.window || s.window }); fill(); }
    });
    // --- cihaz
    const dev = sel([[s.device, s.device === 'pdf' ? t('VoltCAD PDF (vektörel dosya)') : s.device]], s.device);
    deviceList().then((list) => {
      if (!list.some((d) => d.id === s.device)) list.push({ id: s.device, label: s.device.startsWith('printer:') ? t('{name} (bulunamadı)', { name: s.device.slice(8) }) : s.device });
      dev.replaceChildren(...list.map((d) => h('option', { value: d.id, selected: d.id === s.device }, d.label)));
      syncDev();
    }).catch(() => {});
    const copies = numIn(copies0, 60, '1'), nCopies = () => Math.max(1, Math.min(99, Math.round(+copies.value || 1))); copies.min = '1'; copies.max = '99';
    const copiesLab = h('label', {}, t('Kopya sayısı'), copies);
    const syncDev = () => { const k = deviceKind(dev.value); copiesLab.style.display = k === 'printer' || k === 'system' ? '' : 'none'; };
    dev.addEventListener('change', () => { s.device = dev.value; syncDev(); upd(); });
    // --- kâğıt
    const groups = ['ISO', 'ANSI', 'ARCH', 'US'];
    const paper = h('select', {}, ...groups.map((g) => h('optgroup', { label: g }, ...PAPER_CATALOG.filter((p) => p.group === g).map((p) => h('option', { value: p.id }, p.label)))),
      h('option', { value: 'CUSTOM' }, t('Özel boyut…')));
    const cw = numIn(s.custom?.[0] ?? 500), chh = numIn(s.custom?.[1] ?? 700);
    cw.min = chh.min = String(CUSTOM_MIN); cw.max = chh.max = String(CUSTOM_MAX);
    const customRow = h('span', { style: 'display:inline-flex;gap:4px;align-items:center' }, cw, '×', chh, 'mm');
    // --- alan
    const areaOpts = () => [...(c.layout ? ['layout'] : []), 'extents', 'display', 'limits', 'window'].map((k) => [k, k === 'window' && s.window ? t('Pencere ✓') : areaName(k, c.layout)]);
    const area = sel(areaOpts(), s.area);
    const winBtn = h('button', { class: 'btn small', type: 'button', title: t('Çizimde iki köşe seçin') }, t('Pencere <'));
    winBtn.addEventListener('click', () => { if (!oku()) { area.value = s.area; return; } resolve(null); close(); pickWindow(H, { setup: s, mode, title, onResult, layoutName: c.layoutName }); });
    // --- kaydırma
    const center = chk(s.center, t('Çizimi ortala'));
    const ox = numIn(s.offset[0]), oy = numIn(s.offset[1]);
    // --- ölçek
    const fitC = chk(s.scale === 'fit', t('Kâğıda sığdır'));
    const picker = scalePicker(H, { N: s.scale === 'fit' ? 1 : s.scale, fit: false, onChange: () => { if (picker.read()) fitC.i.checked = false; upd(); } }); // ölçek seçen kullanıcı sığdırmadan vazgeçmiştir: kutu 1:50 derken sığdırılmış çıktı basılmaz
    const lwScale = chk(s.lwScale, t('Çizgi kalınlıklarını ölçekle'));
    const fitPad = numIn(Math.round(s.fitPad * 1000) / 10, 60); fitPad.min = '0'; fitPad.max = '25';
    // --- stil
    const tables = [...new Set(['', ...styleTableNames(), s.styleTable])];
    const style = sel(tables.map((n) => [n, n || t('Yok (renkli)')]), s.styleTable);
    const plotStyles = chk(s.plotStyles, t('Çizim stilleriyle yazdır'));
    // --- gölgeleme
    const shade = sel([['asDisplayed', t('Görüntülendiği gibi')], ['wireframe', t('Tel kafes')], ['hidden', t('Gizli çizgi')], ['rendered', t('Kaplamalı / gölgeli')]], s.shade);
    const quality = sel(QUALITY.map((q) => [q, { draft: t('Taslak'), preview: t('Önizleme'), normal: t('Normal'), presentation: t('Sunum'), maximum: t('En yüksek'), custom: t('Özel') }[q]]), s.quality);
    const dpi = numIn(s.dpi, 70, '1');
    // --- seçenekler
    const plotLw = chk(s.plotLw, t('Nesne çizgi kalınlıklarıyla yazdır'));
    const lineMm = numIn(s.lineMm, 60, '0.01');
    const psLast = chk(s.paperspaceLast, t('Kâğıt alanını en son çiz'));
    const transp = chk(s.transparency, t('Saydamlığı yazdır'));
    const pdfLay = chk(s.pdfLayers, t('PDF katmanları'));
    const hidePs = chk(s.hidePaperspace, t('Kâğıt alanı nesnelerini gizle'));
    const frame = chk(s.frame, t('Çerçeve'));
    const tblock = chk(s.titleBlock, t('Antet'));
    const proj = h('input', { value: s.title.project, placeholder: t('Proje adı') }), drw = h('input', { value: s.title.drawing || autoName, placeholder: t('Pafta / çizim') }), auth = h('input', { value: s.title.author, placeholder: t('Çizen / kontrol') });
    // --- yön
    const orient = sel([['1', tc('kağıt yönü', 'Yatay')], ['0', tc('kağıt yönü', 'Dikey')]], s.landscape ? '1' : '0');
    const upside = chk(s.upsideDown, t('Ters çevir (180°)'));
    // --- bilgi + kısmi önizleme
    const pv = h('div', { style: 'min-width:190px;min-height:140px;display:flex;align-items:center;justify-content:center' });
    const info = h('p', { class: 'muted', style: 'max-width:420px' });
    const kagitEksik = () => {
      if (paper.value !== 'CUSTOM') return '';
      const bos = [[cw, t('genişlik')], [chh, t('yükseklik')]].filter(([el]) => { const v = sayi(el.value); return v == null || v < CUSTOM_MIN || v > CUSTOM_MAX; }).map(([, l]) => l);
      return bos.length ? t('Özel kâğıt ölçüsü girilmedi ya da sınır dışında: {alanlar} ({min}–{max} mm)', { alanlar: bos.join(', '), min: CUSTOM_MIN, max: CUSTOM_MAX }) : '';
    };
    /** Alanlar → s. Özel kâğıt ölçüsü eksikse s değişmez ve false döner (başka kâğıda düşülmez) */
    const read = () => {
      if (kagitEksik()) return false;
      s = normalizePageSetup({
        ...s, device: dev.value || s.device, paper: paper.value, custom: paper.value === 'CUSTOM' ? [+cw.value, +chh.value] : null,
        area: area.value, center: center.i.checked, offset: [sayi(ox.value) ?? s.offset[0], sayi(oy.value) ?? s.offset[1]],
        scale: fitC.i.checked ? 'fit' : (picker.read()?.N ?? s.scale), lwScale: lwScale.i.checked, fitPad: sayi(fitPad.value) == null ? s.fitPad : +fitPad.value / 100,
        styleTable: style.value, plotStyles: plotStyles.i.checked, shade: shade.value, quality: quality.value, dpi: +dpi.value || 300,
        plotLw: plotLw.i.checked, lineMm: +lineMm.value || 0.18, transparency: transp.i.checked, pdfLayers: pdfLay.i.checked, paperspaceLast: psLast.i.checked, hidePaperspace: hidePs.i.checked,
        frame: frame.i.checked, titleBlock: tblock.i.checked, landscape: orient.value === '1', upsideDown: upside.i.checked,
        title: { project: proj.value, drawing: drw.value === autoName ? '' : drw.value, author: auth.value },
      });
      return true;
    };
    const oku = () => { const ok = read(); if (!ok) H.toast?.(kagitEksik(), true); return ok; };
    const fill = () => {
      paper.value = s.paper; cw.value = String(s.custom?.[0] ?? 500); chh.value = String(s.custom?.[1] ?? 700);
      area.replaceChildren(...areaOpts().map(([v, l]) => h('option', { value: v, selected: v === s.area }, l)));
      center.i.checked = s.center; ox.value = String(s.offset[0]); oy.value = String(s.offset[1]);
      fitC.i.checked = s.scale === 'fit'; if (s.scale !== 'fit') picker.setN(s.scale);
      lwScale.i.checked = s.lwScale; fitPad.value = String(Math.round(s.fitPad * 1000) / 10);
      if (![...style.options].some((o) => o.value === s.styleTable)) style.append(h('option', { value: s.styleTable }, s.styleTable));
      style.value = s.styleTable; plotStyles.i.checked = s.plotStyles; shade.value = s.shade; quality.value = s.quality; dpi.value = String(s.dpi);
      plotLw.i.checked = s.plotLw; lineMm.value = String(s.lineMm); transp.i.checked = s.transparency; pdfLay.i.checked = s.pdfLayers; psLast.i.checked = s.paperspaceLast; hidePs.i.checked = s.hidePaperspace;
      frame.i.checked = s.frame; tblock.i.checked = s.titleBlock; orient.value = s.landscape ? '1' : '0'; upside.i.checked = s.upsideDown;
      proj.value = s.title.project; drw.value = s.title.drawing || autoName; auth.value = s.title.author;
      if (![...dev.options].some((o) => o.value === s.device)) dev.append(h('option', { value: s.device }, s.device));
      dev.value = s.device;
      upd();
    };
    const upd = () => {
      if (!read()) { customRow.style.display = 'inline-flex'; pv.replaceChildren(); info.textContent = kagitEksik(); return; }
      for (const [el, v] of [[ox, s.offset[0]], [oy, s.offset[1]], [fitPad, Math.round(s.fitPad * 1000) / 10]]) if (el.value === '') el.value = String(v); // boş alan 0 değildir
      customRow.style.display = s.paper === 'CUSTOM' ? 'inline-flex' : 'none';
      ox.disabled = oy.disabled = s.center;
      picker.el.style.opacity = s.scale === 'fit' ? '0.5' : '1';
      quality.disabled = dpi.disabled = s.shade === 'asDisplayed' || s.shade === 'wireframe';
      const P = pdfOptions(c.doc, s, c);
      const lay = P.layout;
      pv.replaceChildren(partialPreviewEl(lay));
      const um = P.unitMm;
      const lines = [];
      if (P.win) lines.push(t('Alan: {w} × {hh} mm (gerçek)', { w: fmtMm((P.win[2] - P.win[0]) * um), hh: fmtMm((P.win[3] - P.win[1]) * um) }));
      lines.push(t('Kâğıt: {w} × {hh} mm · yazdırılabilir {pw} × {ph} mm', { w: fmtMm(lay.W), hh: fmtMm(lay.H), pw: fmtMm(lay.printable[2] - lay.printable[0]), ph: fmtMm(lay.printable[3] - lay.printable[1]) }));
      if (Number.isFinite(lay.N)) lines.push(s.scale === 'fit' ? t('Sığdırma ölçeği ≈ {n}', { n: formatN(lay.N) }) : t('Ölçek {n} (sığdırma ≈ {f})', { n: formatN(s.scale), f: formatN(lay.fitN) }));
      lines.push(...plotNotes(P, s), ...(stale ? [stale] : []));
      if (s.shade !== 'asDisplayed' && s.shade !== 'wireframe') lines.push(t('Not: "Gizli çizgi" ve "Kaplamalı / gölgeli" ile yazdırma henüz yok; tel kafes yazdırılır.'));
      if (lay.lwFactor !== 1) lines.push(t('Çizgi kalınlığı çarpanı: {k}', { k: fmtFactor(lay.lwFactor) }));
      info.textContent = lines.join(' · ');
    };
    for (const el of [paper, cw, chh, area, center.i, ox, oy, fitC.i, lwScale.i, fitPad, style, plotStyles.i, shade, quality, dpi, plotLw.i, lineMm, transp.i, pdfLay.i, psLast.i, hidePs.i, frame.i, tblock.i, orient, upside.i])
      el.addEventListener('change', upd);
    area.addEventListener('change', () => { if (area.value === 'window' && !s.window) winBtn.click(); });
    const nameIn = h('input', { maxlength: '255', style: 'width:150px;display:none', placeholder: t('Ayar adı') });
    const addNamed = () => {
      if (nameIn.style.display === 'none') { nameIn.value = s.name || t('Ayar{n}', { n: named.length + 1 }); nameIn.style.display = ''; nameIn.focus(); nameIn.select(); return; }
      const nm = nameIn.value.trim();
      if (!oku() || !nm) return;
      const rec = putNamedPageSetup(doc, nm, { ...s, model: !c.layoutName });
      named.splice(0, named.length, ...namedPageSetups(doc));
      psSel.append(h('option', { value: 'n:' + nm }, nm)); psSel.value = 'n:' + nm; s = normalizePageSetup({ ...s, name: rec?.name || nm });
      nameIn.style.display = 'none';
      say(t('"{n}" sayfa ayarı eklendi', { n: nm }));
    };
    enterRuns(addNamed, nameIn);
    const applyLayout = () => { if (!oku()) return; setCurrentPageSetup(doc, c.layoutName, s); say(t('Sayfa ayarı {name} için kaydedildi', { name: c.layoutName || 'Model' })); };
    const preview = () => { if (!oku()) return; resolve(null); close(); fullPreview(H, s, c, { mode, title, onResult, copies: nCopies() }); };
    const okBtn = async () => {
      if (!oku()) return;
      if (mode === 'setup') { resolve(s); close(); try { onResult?.(s); } catch (err) { console.warn(err); } return; }
      resolve(s); close();
      await runPlot(s, c, H, { copies: nCopies() });
    };
    const row = (...k) => h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap;align-items:end' }, ...k);
    const sec = (tt) => h('div', { class: 'section-title' }, tt);
    const lab = (tt, el) => h('label', {}, tt, el);
    paper.value = s.paper;
    f.append(h('h2', {}, title || (mode === 'setup' ? t('Sayfa ayarı') : t('Yazdır (PLOT)') + (c.layoutName ? ` — ${c.layoutName}` : ' — Model'))),
      h('div', { style: 'display:flex;gap:16px;flex-wrap:wrap' },
        h('div', { style: 'flex:1;min-width:360px' },
          sec(t('Sayfa ayarı')), row(lab(t('Ad'), psSel), nameIn, h('button', { class: 'btn small', type: 'button', onclick: addNamed }, t('Ekle…'))),
          sec(t('Yazıcı / çizici')), row(lab(t('Cihaz'), dev), copiesLab),
          sec(t('Kâğıt boyutu')), row(lab(t('Kâğıt'), paper), customRow, lab(t('Yön'), orient), upside.el),
          sec(t('Yazdırma alanı')), row(lab(t('Ne yazdırılsın'), area), winBtn),
          sec(t('Yazdırma kaydırması (yazdırılabilir alanın köşesinden)')), row(center.el, lab('X (mm)', ox), lab('Y (mm)', oy)),
          sec(t('Yazdırma ölçeği')), row(fitC.el, picker.el), row(lwScale.el, lab(t('Sığdırma payı (%)'), fitPad)),
          sec(t('Çizim stili tablosu (kalem atamaları)')), row(style, plotStyles.el),
          sec(t('Gölgeli görünüm seçenekleri')), row(lab(t('Gölgeli yazdırma'), shade), lab(t('Kalite'), quality), lab('DPI', dpi)),
          sec(t('Yazdırma seçenekleri')), row(plotLw.el, lab(t('Varsayılan çizgi kalınlığı (mm)'), lineMm)), row(transp.el, pdfLay.el), row(psLast.el, hidePs.el),
          row(frame.el, tblock.el), row(proj, drw, auth)),
        h('div', { style: 'width:210px' }, sec(t('Kısmi önizleme')), pv, info)),
      h('div', { class: 'actions' },
        ...(mode === 'plot' ? [h('button', { class: 'btn', type: 'button', onclick: applyLayout, title: t('Bu ayarları geçerli paftanın / modelin sayfa ayarı olarak kaydet') }, t('Sayfa ayarına kaydet'))] : []),
        h('button', { class: 'btn', type: 'button', onclick: preview }, t('Önizleme…')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: okBtn }, mode === 'setup' ? t('Tamam') : t('Yazdır'))));
    syncDev();
    fill();
  });
}
const tick = () => new Promise((r) => setTimeout(r, 30));
export const fmtMm = (v) => (+v).toLocaleString(numLocale(), { maximumFractionDigits: 1, useGrouping: false });
export const fmtFactor = (v) => (+v).toLocaleString(numLocale(), { maximumSignificantDigits: 3, useGrouping: false });

// ---------------------------------------------------------------- "Pencere <"
let pendingWindow = null; // çekirdek 'plotwin' (setPlotWindow → hemen plotDialog)
let loadSeq = 0;          // yükleme sayacı: seçim sürerken başka çizim açıldı mı
let pick = null;          // başlatılmakta olan pencere seçimi: yalnız 'plotwinpick' aracı devralır
registerDocState({ key: 'plot', save: () => lastSetup, restore: (doc, st) => { lastSetup = st || null; pendingWindow = null; pick = null; loadSeq++; } }); // Ü5.9: "<Önceki yazdırma>" ayarı ve pencere seçimi çizimindir
/** Diyaloğu kapatıp iki köşe sorar; bitince ya da Esc ile diyalog aynı ayarlarla yeniden açılır (AutoCAD) */
function pickWindow(H, back) {
  pick = back;
  H.editor.run('plotwinpick');
  pick = null; // araç başlamadıysa (ör. komut engellendi) durum geride kalmaz
}
registerTool('plotwinpick', (ed) => {
  const H = getHost(), doc = docOf(H);
  const back = pick || { setup: null, mode: 'plot', title: null, onResult: null, layoutName: plotContext(H).layoutName };
  pick = null;
  const seq = loadSeq;
  let done = false, a = null;
  const reopen = (win) => {
    const c = plotContext(H);
    const s = back.setup || currentPageSetup(doc, c.layoutName);
    return plotDialog(H, { mode: back.mode, title: back.title, onResult: back.onResult, ctx: c, setup: win ? { ...s, window: win, area: 'window' } : s.area === 'window' && !s.window ? { ...s, area: c.layout ? 'layout' : 'extents' } : s });
  };
  const title = t('YAZDIRMA PENCERESİ');
  return promptTool(ed, {
    start: (tool) => toolPrompt(ed, tool, t('İlk köşeyi belirtin'), { title, inputKind: 'point', onPoint: (p) => {
      a = p;
      toolPrompt(ed, tool, t('Karşı köşeyi belirtin'), { title, inputKind: 'point', onPoint: (q) => {
        const w = [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[0], q[0]), Math.max(a[1], q[1])];
        if (!(w[2] > w[0] && w[3] > w[1])) { say(t('Pencere boş olamaz.'), true); return true; }
        done = true; ed.finishTool(); reopen(w); return true;
      }, onEnter: () => true });
      return true;
    }, onEnter: () => { done = true; ed.finishTool(); reopen(null); return true; } }),
    base: () => a,
    cancel() { // Esc: diyalog geri gelir. Başka komut başladıysa, çizim ya da sekme değiştiyse seçim durumu atılır
      if (done) return;
      done = true;
      setTimeout(() => {
        if (ed.tool || docOf(H) !== doc || loadSeq !== seq || plotContext(H).layoutName !== back.layoutName || document.getElementById('dlg')?.open) return;
        reopen(null);
      }, 0);
    },
    preview(ctx, r, c) {
      if (!a) return;
      const pts = [a, [c[0], a[1]], c, [a[0], c[1]], a].map((p) => (r.toScreen ? r.toScreen(p[0], p[1]) : [0, 0]));
      ctx.save(); ctx.setLineDash([6, 4]); ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); ctx.restore();
    },
  });
});

/** Basit ad sorma (askName yoksa) */
function askName(H, label, def) {
  if (typeof H.app?.askName === 'function') return H.app.askName(label, def);
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const inp = h('input', { value: def || '', autofocus: true, maxlength: '255' });
    f.append(h('h2', {}, label), inp, h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn primary', type: 'submit', onclick: (e) => { e.preventDefault(); const v = inp.value.trim(); resolve(v || null); close(); } }, t('Tamam'))));
  });
}

// ---------------------------------------------------------------- tam önizleme
/** Tam önizleme: kâğıda giden vektörel çizim (SVG; <img> içinde — betik çalışmaz) */
export async function fullPreview(H = getHost(), setup = null, ctx = null, back = null) {
  if (readOnly()) return null;
  let res = null;
  try { res = await previewDlg(H, setup, ctx, !!back, back?.copies); } finally {
    // diyalogdan gelindiyse ona dönülür (önizleme açılamasa da); "Yazdır" PLOT diyaloğunu bitirir, sayfa ayarı düzenlemesini bitirmez
    if (back && (res !== 'plot' || back.mode === 'setup')) plotDialog(H, { mode: back.mode, title: back.title, ctx, setup, onResult: back.onResult, copies: back.copies });
  }
  return res;
}
const missingFont = (chars) => t('Yazı tipinde bulunmayan karakterler "?" basıldı: {list}. Bu karakterleri içeren bir yazı tipi seçin.', { list: [...chars].slice(0, 20).join(' ') + ([...chars].length > 20 ? ' …' : '') });
const imgSkipped = (n) => tn('{n} resim çok büyük olduğu için çıktıya eklenemedi; PDF çıktısı kullanın', n); // Ü2.4
async function previewDlg(H, setup, ctx, wait, copies = 1) {
  const c = ctx || plotContext(H);
  const asked = setup || currentPageSetup(docOf(H), c.layoutName), s = normalizePageSetup(asked);
  if (!s.title.drawing) s.title.drawing = baseName(H);
  await registry.imagesReady?.(c.modelDoc || c.doc).catch(() => []); // eksik altlık çizdirirken söylenir
  const P = pdfOptions(c.doc, s, c);
  if (!P.win) { say(t('Yazdırılacak alan yok'), true); return null; }
  for (const m of [...plotNotes(P, s), registry.staleDrawing?.()]) if (m) say(m, true);
  let svg;
  try { const pg = await plotPage(P.doc, P.opts); svg = pageToSvg(pg, { widthMm: (pg.W * 25.4) / 72, heightMm: (pg.H * 25.4) / 72, onSkipped: (n) => say(imgSkipped(n), true) }); } catch (err) { console.error(err); say(t('Önizleme oluşturulamadı: {msg}', { msg: err.message }), true); return null; }
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  if (wait) await tick(); // kapanan diyaloğun 'close' olayı yeni diyaloğu çözmesin
  const { h } = H;
  const [Wmm, Hmm] = orientedSize(paperById(s.paper, s.custom) || paperById('A3'), s.landscape);
  const dlg = document.getElementById('dlg');
  dlg?.classList.add('wide'); // dar pencerede sayfanın yalnız sol yanı görünüyor, Sığdır görünmeyen genişliğe göre hesaplıyordu
  const res = await H.openDlg((f, resolve, close) => {
    let z = 0; // 0 = sığdır
    const img = h('img', { src: url, alt: t('Yazdırma önizlemesi'), style: 'display:block;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.45);margin:auto' });
    const pane = h('div', { style: 'width:100%;height:min(72vh,800px);overflow:auto;background:#5a5f66;padding:16px;box-sizing:border-box' }, img);
    const zl = h('span', { class: 'muted' });
    const apply = () => {
      if (!z) { const k = Math.min((pane.clientWidth - 40) / Wmm, (pane.clientHeight - 40) / Hmm) || 1; img.style.width = `${Wmm * k}px`; img.style.height = `${Hmm * k}px`; zl.textContent = tc('kâğıt', 'Sığdır'); }
      else { img.style.width = `${Wmm * z * 3.78}px`; img.style.height = `${Hmm * z * 3.78}px`; zl.textContent = `${Math.round(z * 100)} %`; }
    };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Yazdırma önizlemesi') + ` — ${paperById(s.paper, s.custom)?.label || s.paper}, ${s.scale === 'fit' ? t('sığdır') : formatN(s.scale)}`),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, b('−', () => { z = Math.max(0.1, (z || 0.5) / 1.25); apply(); }), b('+', () => { z = Math.min(8, (z || 0.5) * 1.25); apply(); }), b(tc('kâğıt', 'Sığdır'), () => { z = 0; apply(); }), b('1:1', () => { z = 1; apply(); }), zl),
      pane,
      h('div', { class: 'actions' }, b(t('Kapat'), () => { resolve('close'); close(); }, 'btn'), b(t('Yazdır'), () => { resolve('plot'); close(); }, 'btn primary')));
    setTimeout(apply, 0);
  }).finally(() => dlg?.classList.remove('wide'));
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  if (res === 'plot') await runPlot(asked, c, H, { copies });
  return res;
}

// ---------------------------------------------------------------- PAGESETUP yöneticisi
export function pageSetupManager(H = getHost()) {
  const doc = docOf(H);
  if (!doc) { say(t('Açık çizim yok'), true); return Promise.resolve(null); }
  if (readOnly()) return Promise.resolve(null);
  const c = plotContext(H);
  const key = c.layoutName || 'Model';
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const list = h('select', { size: 10, style: 'width:100%' });
    const det = h('p', { class: 'muted' });
    const render = () => {
      const items = namedPageSetups(doc);
      list.replaceChildren(h('option', { value: '' }, `*${key}*`), ...items.map((x) => h('option', { value: x.name }, x.name)));
      list.value = '';
      show();
    };
    const pick = () => (list.value ? namedPageSetups(doc).find((x) => x.name === list.value) : currentPageSetup(doc, c.layoutName));
    const show = () => {
      const s = pick(); if (!s) { det.textContent = ''; return; }
      det.textContent = t('Cihaz: {d} · Kâğıt: {p} ({o}) · Alan: {a} · Ölçek: {sc} · Stil: {st}', { d: { pdf: t('VoltCAD PDF (vektörel dosya)'), svg: t('VoltCAD SVG (vektörel dosya)'), system: t('Sistem yazdırma diyaloğu') }[s.device] || s.device.replace(/^printer:/, ''), p: paperById(s.paper, s.custom)?.label || s.paper, o: s.landscape ? tc('kağıt yönü', 'Yatay') : tc('kağıt yönü', 'Dikey'), a: areaName(s.area, c.layout), sc: s.scale === 'fit' ? t('sığdır') : formatN(s.scale), st: s.styleTable || t('yok') });
    };
    list.addEventListener('change', show);
    const reopen = () => setTimeout(() => pageSetupManager(H), 30);
    const modify = () => {
      const name = list.value; const s = pick();
      close(); resolve(true);
      plotDialog(H, { mode: 'setup', setup: s, ctx: c, title: t('Sayfa ayarı: {n}', { n: name || key }),
        onResult: (out) => { if (name) putNamedPageSetup(doc, name, { ...out, model: s.model }); else setCurrentPageSetup(doc, c.layoutName, out); reopen(); } });
    };
    const create = async () => {
      close(); resolve(true);
      await tick(); // eski diyaloğun kapanma olayı yeni diyaloğu çözmesin
      const nm = await askName(H, t('Yeni sayfa ayarı adı'), t('Ayar{n}', { n: namedPageSetups(doc).length + 1 }));
      if (!nm) { reopen(); return; }
      plotDialog(H, { mode: 'setup', setup: { ...currentPageSetup(doc, c.layoutName), name: nm }, ctx: c, title: t('Yeni sayfa ayarı: {n}', { n: nm }), onResult: (out) => { putNamedPageSetup(doc, nm, { ...out, model: !c.layoutName }); reopen(); } });
    };
    const setCurrent = () => { const s = pick(); if (s && list.value) { setCurrentPageSetup(doc, c.layoutName, { ...s, name: list.value }); say(t('"{n}" {k} için geçerli', { n: list.value, k: key })); } };
    const del = () => { if (!list.value) return; putNamedPageSetup(doc, list.value, null); render(); };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Sayfa ayarı yöneticisi (PAGESETUP)')),
      h('p', { class: 'muted' }, t('Geçerli: {k}. Sayfa ayarları çizimle birlikte kaydedilir (.vcad ve DXF).', { k: key })),
      h('div', { style: 'display:flex;gap:10px' }, h('div', { style: 'flex:1;min-width:280px' }, list),
        h('div', { style: 'display:flex;flex-direction:column;gap:6px;min-width:130px' }, b(t('Geçerli yap'), setCurrent), b(t('Yeni…'), create), b(t('Değiştir…'), modify), b(t('Sil'), del))),
      det,
      h('div', { class: 'actions' }, b(t('Kapat'), () => { resolve(null); close(); }, 'btn')));
    render();
  });
}

// ---------------------------------------------------------------- -PLOT (komut satırı)
registerTool('-plot', (ed) => {
  const H = getHost();
  const doc = docOf(H);
  let ctx = plotContext(H);
  const state = initialState(currentPageSetup(doc, ctx.layoutName), ctx.layoutName || 'Model');
  state.onLayout = (name) => { ctx = plotContext(H, name); state.setup = currentPageSetup(doc, ctx.layoutName); };
  const steps = plotSteps();
  let i = -1;
  let devices = [{ id: 'pdf' }, { id: 'svg' }, { id: 'system' }];
  deviceList().then((l) => { devices = l; }).catch(() => {});
  const cctx = () => ({ layoutName: ctx.layoutName, layouts: ctx.layouts, devices, styleTables: styleTableNames(), pageSetups: namedPageSetups(doc), unitMm: ctx.unitMm,
    defaultFile: (s) => outputName(s.title.drawing || baseName(H), s, s.device === 'svg' ? 'svg' : 'pdf', ctx.layoutName) });
  const title = '-PLOT';
  const ask = (tool) => {
    i = nextStep(steps, state, i + 1);
    if (i < 0) { finish(); return; }
    const sp = stepSpec(steps[i], state, cctx());
    toolPrompt(ed, tool, sp.text, {
      title, keywords: sp.keywords, default: sp.default, defaultText: sp.defaultText, inputKind: sp.inputKind, spaces: !!sp.spaces,
      onKeyword: (id, kw) => handle(tool, { type: 'keyword', id, kw }),
      onValue: (v) => handle(tool, { type: 'value', value: v }),
      onText: (s) => handle(tool, { type: 'other', text: s }),
      onPoint: (p) => handle(tool, { type: 'point', p }),
      onEnter: () => handle(tool, { type: 'enter' }),
    });
  };
  const handle = (tool, r) => {
    const res = applyAnswer(steps[i], state, r, cctx());
    if (res?.list) { say(res.list.join(', ') || t('(boş)')); return true; }
    if (res?.error) { say(res.error, true); return true; }
    ask(tool);
    return true;
  };
  const finish = () => {
    ed.finishTool();
    if (state.save) setCurrentPageSetup(doc, ctx.layoutName, state.setup);
    if (!state.proceed) { say(t('Yazdırma iptal edildi')); return; }
    if (state.setup.area === 'layout' && !ctx.layout) state.setup.area = 'extents';
    runPlot(state.setup, ctx, H, { toFile: state.toFile, file: state.file });
  };
  return promptTool(ed, { start: (tool) => ask(tool) });
});

// ---------------------------------------------------------------- LIMITS
registerTool('limits', (ed) => {
  const H = getHost(), doc = docOf(H);
  const c = plotContext(H);
  const L = c.layoutName ? (doc.layouts || []).find((x) => x.name === c.layoutName) : null;
  const okL = L?.min && L?.max && L.max.x > L.min.x && L.max.y > L.min.y;
  const cur = (L ? (okL ? [L.min.x, L.min.y, L.max.x, L.max.y] : null) : drawingLimits(doc)) || [0, 0, 420, 297];
  const title = L ? t('PAFTA SINIRLARI') : t('ÇİZİM SINIRLARI');
  const apply = (v) => {
    const before = L ? { min: L.min, max: L.max } : drawingLimits(doc);
    const show = () => { if (L && H.renderer?.layout?.name === L.name) H.renderer.layout.limits = layoutLimitsOf(L, doc.paperDoc(L)); };
    const redo = () => { if (L) { L.min = { x: v[0], y: v[1] }; L.max = { x: v[2], y: v[3] }; } else putLimits(doc, v); show(); };
    const undo = () => { if (L) Object.assign(L, before); else putLimits(doc, before); show(); };
    redo();
    doc.commit(t('Çizim sınırları'), [], { undo, redo });
    ed.finishTool(t('Sınırlar: {a} – {b}', { a: `${v[0]},${v[1]}`, b: `${v[2]},${v[3]}` }));
  };
  return promptTool(ed, { start: (tool) => {
    const second = (a) => {
      const upper = (b) => { if (b[0] > a[0] && b[1] > a[1]) apply([a[0], a[1], b[0], b[1]]); else say(t('Sağ üst köşe sol alt köşeden büyük olmalı.'), true); return true; };
      toolPrompt(ed, tool, t('Sağ üst köşeyi belirtin'), { title, inputKind: 'point', defaultText: `${cur[2]},${cur[3]}`, onPoint: upper, onEnter: () => upper([cur[2], cur[3]]) });
      return true;
    };
    toolPrompt(ed, tool, t('Sol alt köşeyi belirtin'), { title, inputKind: 'point', defaultText: `${cur[0]},${cur[1]}`, onPoint: second, onEnter: () => second([cur[0], cur[1]]) });
  } });
});
registerCommand(['LIMITS', 'SINIRLAR'], 'limits');

// ---------------------------------------------------------------- kayıtlar
registerAction('pagesetup', () => pageSetupManager());
registerAction('plotpreview', () => fullPreview());
registerCommand(['-PLOT', '-PRINT', '-YAZDIR'], '-plot');
registerCommand(['PAGESETUP', 'SAYFAAYARI', 'SAYFAYARI'], 'pagesetup');
registerCommand(['PREVIEW', 'PRE', 'ONIZLEME', 'ÖNİZLEME'], 'plotpreview');
registerMenuItem({ label: t('Sayfa ayarı yöneticisi (PAGESETUP)'), run: () => runCmd('PAGESETUP') });
registerMenuItem({ label: t('Yazdırma önizlemesi (PREVIEW)'), run: () => runCmd('PREVIEW') });

/** Arayüz yolları da komut süzgecinden (editor.run: inceleme modu, UNDEFINE) geçer */
function runCmd(name) { getHost()?.editor?.run(name); }
/** Ctrl/⌘+P (yakalama aşaması): çekirdekteki eski diyalog yerine PLOT komutu */
export function onPlotKey(e) {
  if (!isMod(e) || e.altKey || e.shiftKey || String(e.key).toLowerCase() !== 'p') return;
  if (document.getElementById('dlg')?.open) return;
  e.preventDefault(); e.stopImmediatePropagation();
  runCmd('PLOT');
}

// PLOT komutu çekirdekte 'plot' → app.plotDialog(); Ctrl+P çekirdekte doğrudan eski diyaloğu açar: yakalama aşamasında devralınır.
registerInit((H) => {
  if (!H?.app) return;
  H.app.plotDialog = () => plotDialog(H);
  H.app.setPlotWindow = (w) => { pendingWindow = Array.isArray(w) ? w.slice(0, 4) : null; };
  H.app.plotSetup = { current: (name) => currentPageSetup(docOf(H), name), set: (name, s) => setCurrentPageSetup(docOf(H), name, s), run: (s, name) => runPlot(s, plotContext(H, name), H) };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', onPlotKey, { capture: true });
  }
});

// Testler için
export const _internal = { plotLayout, plotWindow, drawingLimits, readInput, AREAS, SHADE };
