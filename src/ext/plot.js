// Ü4.1–Ü4.3, Ü4.5 (u4-plot): AutoCAD tipi yazdırma. Saf mantık src/plot/*.js; belge docs/features/plot.md
//   PLOT / PRINT / YAZDIR / Ctrl+P   yazdırma diyaloğu (cihaz, kâğıt, alan, ölçek, kaydırma, yön, stil, gölgeleme, kısmi önizleme)
//   -PLOT / -YAZDIR                  komut satırı sırası (betik / LISP uyumlu)
//   PAGESETUP / SAYFAAYARI           sayfa ayarı yöneticisi (adlandırılmış ayarlar, geçerli paftaya ata)
//   PREVIEW / ONIZLEME / ÖNİZLEME    tam önizleme (kâğıda giden vektörel çizim)
// Sayfa ayarları belgede saklanır (.vcad 'pagesetups'); DXF/DWG için src/plot/pagesetup.js eşleme işlevleri.
// Çekirdekteki eski "Ölçekli PDF" diyaloğu (src/main.js plotDialog) app.plotDialog üzerinden devralınır.
import { registerCommand, registerAction, registerTool, registerMenuItem, registerNativeHook, registerLoadHook, registerInit, getHost, plotStyleTables, toolPrompt, promptTool, readInput } from '../ext-api.js';
import { t, getOutLang, numLocale } from '../i18n.js';
import { plotPdf, plotPage } from '../pdf.js';
import { unitToMeter } from '../calc.js';
import { formatN } from '../scalelist.js';
import { PAPER_CATALOG, paperById, orientedSize, CUSTOM_MIN, CUSTOM_MAX } from '../plot/papers.js';
import {
  normalizePageSetup, currentPageSetup, setCurrentPageSetup, namedPageSetups, putNamedPageSetup, docPageSetups, sanitizeStore, setDocPageSetups,
  pageSetupFromPlotSettings, AREAS, SHADE, QUALITY,
} from '../plot/pagesetup.js';
import { pdfOptions, plotLayout, plotWindow, outputName, layoutLimitsOf, drawingLimits } from '../plot/plotcalc.js';
import { pageToSvg } from '../plot/svg.js';
import { deviceList, deviceKind, printSvg } from '../plot/devices.js';
import { plotSteps, initialState, nextStep, stepSpec, applyAnswer } from '../plot/cmdline.js';
import { scalePicker } from './scalelist.js';
import { isMod } from '../platform.js';

const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };
const baseName = (H) => String(H?.app?.fileName || docOf(H)?.name || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');

// ---------------------------------------------------------------- belge kalıcılığı
registerNativeHook({
  key: 'pagesetups',
  save: (doc) => (doc?._pageSetups ? sanitizeStore(doc._pageSetups) : undefined),
  load: (doc, data) => { if (doc) { delete doc._pageSetups; if (data) setDocPageSetups(doc, data); } },
});

// DWG/DXF yükleme: katman "Yazdırma" bayrağı (libredwg plotFlag) ve — okuyucu verirse — pafta sayfa ayarları
registerLoadHook((db, doc) => {
  if (!doc) return;
  for (const l of db?.layers || []) {
    const L = doc.layers.get(l?.name);
    if (!L) continue;
    if (l.plotFlag === 0 || l.plotFlag === false || l.plot === false) L.plot = false;
  }
  const unitMm = unitToMeter(doc.units) * 1000;
  let st = null;
  for (const lay of db?.layouts || []) {
    const src = lay?.plotSettings || (lay && ('plotFlags' in lay || 'pageName' in lay) ? lay : null);
    if (!src || !lay.name) continue;
    st = st || docPageSetups(doc);
    st.current[/^model$/i.test(lay.name) ? 'Model' : lay.name] = pageSetupFromPlotSettings(src, { unitMm: /^model$/i.test(lay.name) ? unitMm : 1 });
  }
  if (st) setDocPageSetups(doc, st);
});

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
  const viewRect = !name && !cur ? r?.viewRect?.() : !name ? null : cur && cur.name === name ? r?.viewRect?.() : null;
  return {
    doc, layout, layoutName: layout?.name || null, modelDoc: doc, viewRect,
    unitMm: H?.unitMm ? H.unitMm() : unitToMeter(doc?.units) * 1000,
    layoutUnitMm: layout ? unitToMeter(layout.paperDoc.units) * 1000 || 1 : 1,
    layouts: (doc?.layouts || []).map((l) => l.name),
    title: { date: new Date().toLocaleDateString(numLocale(getOutLang())) },
  };
}

const styleTableNames = () => ['monochrome.ctb', 'grayscale.ctb', ...plotStyleTables().map((x) => x.name)];

// ---------------------------------------------------------------- çizdirme
let lastSetup = null; // "<Önceki çizim>"
/** Ayara göre çizer: PDF/SVG dosyası ya da yazıcı. Dönüş Promise<boolean> */
export async function runPlot(setup, ctx, H = getHost(), { copies = 1 } = {}) {
  const s = normalizePageSetup(setup);
  if (!s.title.drawing) s.title.drawing = baseName(H);
  const P = pdfOptions(ctx.doc, s, ctx);
  if (!P.win) { say(t('Yazdırılacak alan yok'), true); return false; }
  lastSetup = s;
  const base = s.title.drawing || baseName(H);
  try {
    say(t('Yazdırılıyor…'));
    if (s.device === 'pdf') {
      const { bytes, scaleText } = await plotPdf(P.doc, P.opts);
      await H.saveBlob(outputName(base, s, 'pdf'), new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
      say(t('PDF hazır: {paper} {scaleText}', { paper: paperById(s.paper, s.custom)?.label || s.paper, scaleText }));
      return true;
    }
    const pg = await plotPage(P.doc, P.opts);
    const wmm = (pg.W * 25.4) / 72, hmm = (pg.H * 25.4) / 72;
    const svg = pageToSvg(pg, { widthMm: wmm, heightMm: hmm });
    if (s.device === 'svg') {
      await H.saveBlob(outputName(base, s, 'svg'), new Blob([svg], { type: 'image/svg+xml' }), 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]);
      say(t('SVG hazır: {scaleText}', { scaleText: pg.scaleText }));
      return true;
    }
    const r = await printSvg(svg, { device: s.device, widthMm: wmm, heightMm: hmm, copies, title: base });
    say(r.how === 'printer' ? t('Yazıcıya gönderildi: {name}', { name: s.device.slice(8) }) : t('Yazdırma diyaloğu açıldı'));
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
  root.append(rect(lay.printable, { fill: 'none', stroke: '#999', 'stroke-dasharray': '3 2', 'stroke-width': 0.6 }));
  if (lay.rect) root.append(rect(lay.rect, { fill: lay.clipped ? 'rgba(220,60,60,.25)' : 'rgba(40,110,220,.22)', stroke: lay.clipped ? '#d33' : '#2a6edc', 'stroke-width': 0.8 }));
  return root;
}

// ---------------------------------------------------------------- PLOT / sayfa ayarı diyaloğu
/**
 * mode 'plot': PLOT diyaloğu (Tamam = çizdir); mode 'setup': sayfa ayarı düzenleme (Tamam = onResult(ayar)).
 * Pencere seçimi / önizleme diyaloğu kapatıp yeniden açar; onResult bu geçişlerde taşınır. Dönüş Promise<ayar | null>.
 */
export function plotDialog(H = getHost(), { mode = 'plot', setup = null, ctx = null, title = null, onResult = null } = {}) {
  const doc = docOf(H);
  if (!doc) { say(t('Açık çizim yok'), true); return Promise.resolve(null); }
  if (mode === 'plot' && !doc.items?.size && !(doc.layouts || []).length) { say(t('Yazdırılacak çizim yok'), true); return Promise.resolve(null); }
  const c = ctx || plotContext(H);
  let s = normalizePageSetup(setup || pendingSetup || currentPageSetup(doc, c.layoutName));
  pendingSetup = null;
  if (!c.layout && s.area === 'layout') s.area = 'extents';
  if (pendingWindow) { s.window = pendingWindow; s.area = 'window'; pendingWindow = null; }
  if (!s.title.drawing) s.title.drawing = baseName(H);
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const sel = (opts, val, onch) => { const e = h('select', {}, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l))); if (onch) e.addEventListener('change', onch); return e; };
    const chk = (v, label) => { const i = h('input', { type: 'checkbox', checked: !!v }); return { i, el: h('label', { class: 'chk' }, i, label) }; };
    const numIn = (v, w = 70, step = 'any') => h('input', { type: 'number', step, value: String(v), style: `width:${w}px` });
    // --- sayfa ayarı adı
    const named = namedPageSetups(doc);
    const psSel = sel([['', t('<Yok>')], ...(lastSetup ? [['@prev', t('<Önceki çizim>')]] : []), ...named.map((x) => ['n:' + x.name, x.name])], s.name ? 'n:' + s.name : '');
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
    const copies = numIn(1, 60, '1'); copies.min = '1'; copies.max = '99';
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
    const areaOpts = () => [...(c.layout ? [['layout', t('Pafta')]] : []), ['extents', t('Tümü (extents)')], ['display', t('Ekran (display)')], ['limits', c.layout ? t('Sınırlar (kâğıt)') : t('Sınırlar (limits)')], ['window', s.window ? t('Pencere ✓') : t('Pencere')]];
    const area = sel(areaOpts(), s.area);
    const winBtn = h('button', { class: 'btn small', type: 'button', title: t('Çizimde iki köşe seçin') }, t('Pencere <'));
    winBtn.addEventListener('click', () => { read(); pendingSetup = s; pendingMode = { mode, title, onResult }; resolve(null); close(); H.editor.run('plotwin'); });
    // --- kaydırma
    const center = chk(s.center, t('Çizimi ortala'));
    const ox = numIn(s.offset[0]), oy = numIn(s.offset[1]);
    // --- ölçek
    const fitC = chk(s.scale === 'fit', t('Kâğıda sığdır'));
    const picker = scalePicker(H, { N: s.scale === 'fit' ? 1 : s.scale, fit: false, onChange: () => upd() });
    const lwScale = chk(s.lwScale, t('Çizgi kalınlıklarını ölçekle'));
    const fitPad = numIn(Math.round(s.fitPad * 1000) / 10, 60); fitPad.min = '0'; fitPad.max = '25';
    // --- stil
    const tables = [...new Set(['', ...styleTableNames(), s.styleTable])];
    const style = sel(tables.map((n) => [n, n || t('Yok (renkli)')]), s.styleTable);
    const plotStyles = chk(s.plotStyles, t('Çizim stilleriyle yazdır'));
    // --- gölgeleme
    const shade = sel([['asDisplayed', t('Görüntülendiği gibi')], ['wireframe', t('Tel kafes')], ['hidden', t('Gizli çizgi')], ['rendered', t('Tarama / gölgeli')]], s.shade);
    const quality = sel(QUALITY.map((q) => [q, { draft: t('Taslak'), preview: t('Önizleme'), normal: t('Normal'), presentation: t('Sunum'), maximum: t('En yüksek'), custom: t('Özel') }[q]]), s.quality);
    const dpi = numIn(s.dpi, 70, '1');
    // --- seçenekler
    const plotLw = chk(s.plotLw, t('Nesne çizgi kalınlıklarıyla yazdır'));
    const lineMm = numIn(s.lineMm, 60, '0.01');
    const psLast = chk(s.paperspaceLast, t('Kâğıt alanını en son çiz'));
    const hidePs = chk(s.hidePaperspace, t('Kâğıt alanı nesnelerini gizle'));
    const frame = chk(s.frame, t('Çerçeve'));
    const tblock = chk(s.titleBlock, t('Antet'));
    const proj = h('input', { value: s.title.project, placeholder: t('Proje adı') }), drw = h('input', { value: s.title.drawing, placeholder: t('Pafta / çizim') }), auth = h('input', { value: s.title.author, placeholder: t('Çizen / kontrol') });
    // --- yön
    const orient = sel([['1', t('Yatay')], ['0', t('Dikey')]], s.landscape ? '1' : '0');
    const upside = chk(s.upsideDown, t('Ters çevir (180°)'));
    // --- bilgi + kısmi önizleme
    const pv = h('div', { style: 'min-width:190px;min-height:140px;display:flex;align-items:center;justify-content:center' });
    const info = h('p', { class: 'muted', style: 'max-width:420px' });
    const read = () => {
      s = normalizePageSetup({
        ...s, device: dev.value || s.device, paper: paper.value, custom: paper.value === 'CUSTOM' ? [+cw.value, +chh.value] : null,
        area: area.value, center: center.i.checked, offset: [+ox.value || 0, +oy.value || 0],
        scale: fitC.i.checked ? 'fit' : (picker.read()?.N ?? s.scale), lwScale: lwScale.i.checked, fitPad: (+fitPad.value || 0) / 100,
        styleTable: style.value, plotStyles: plotStyles.i.checked, shade: shade.value, quality: quality.value, dpi: +dpi.value || 300,
        plotLw: plotLw.i.checked, lineMm: +lineMm.value || 0.18, paperspaceLast: psLast.i.checked, hidePaperspace: hidePs.i.checked,
        frame: frame.i.checked, titleBlock: tblock.i.checked, landscape: orient.value === '1', upsideDown: upside.i.checked,
        title: { project: proj.value, drawing: drw.value, author: auth.value },
      });
    };
    const fill = () => {
      paper.value = s.paper; cw.value = String(s.custom?.[0] ?? 500); chh.value = String(s.custom?.[1] ?? 700);
      area.replaceChildren(...areaOpts().map(([v, l]) => h('option', { value: v, selected: v === s.area }, l)));
      center.i.checked = s.center; ox.value = String(s.offset[0]); oy.value = String(s.offset[1]);
      fitC.i.checked = s.scale === 'fit'; if (s.scale !== 'fit') picker.setN(s.scale);
      lwScale.i.checked = s.lwScale; fitPad.value = String(Math.round(s.fitPad * 1000) / 10);
      if (![...style.options].some((o) => o.value === s.styleTable)) style.append(h('option', { value: s.styleTable }, s.styleTable));
      style.value = s.styleTable; plotStyles.i.checked = s.plotStyles; shade.value = s.shade; quality.value = s.quality; dpi.value = String(s.dpi);
      plotLw.i.checked = s.plotLw; lineMm.value = String(s.lineMm); psLast.i.checked = s.paperspaceLast; hidePs.i.checked = s.hidePaperspace;
      frame.i.checked = s.frame; tblock.i.checked = s.titleBlock; orient.value = s.landscape ? '1' : '0'; upside.i.checked = s.upsideDown;
      proj.value = s.title.project; drw.value = s.title.drawing; auth.value = s.title.author;
      if (![...dev.options].some((o) => o.value === s.device)) dev.append(h('option', { value: s.device }, s.device));
      dev.value = s.device;
      upd();
    };
    const upd = () => {
      read();
      customRow.style.display = s.paper === 'CUSTOM' ? 'inline-flex' : 'none';
      ox.disabled = oy.disabled = s.center;
      picker.el.style.opacity = s.scale === 'fit' ? '0.5' : '1';
      quality.disabled = dpi.disabled = s.shade === 'asDisplayed' || s.shade === 'wireframe';
      const P = pdfOptions(c.doc, s, c);
      const lay = P.layout;
      pv.replaceChildren(partialPreviewEl(lay));
      const um = s.area === 'layout' ? c.layoutUnitMm : c.unitMm;
      const lines = [];
      if (P.win) lines.push(t('Alan: {w} × {hh} mm (gerçek)', { w: fmtMm((P.win[2] - P.win[0]) * um), hh: fmtMm((P.win[3] - P.win[1]) * um) }));
      lines.push(t('Kâğıt: {w} × {hh} mm · yazdırılabilir {pw} × {ph} mm', { w: fmtMm(lay.W), hh: fmtMm(lay.H), pw: fmtMm(lay.printable[2] - lay.printable[0]), ph: fmtMm(lay.printable[3] - lay.printable[1]) }));
      if (Number.isFinite(lay.N)) lines.push(s.scale === 'fit' ? t('Sığdırma ölçeği ≈ {n}', { n: formatN(lay.N) }) : t('Ölçek {n} (sığdırma ≈ {f})', { n: formatN(s.scale), f: formatN(lay.fitN) }));
      if (lay.clipped) lines.push(t('⚠ Çizim yazdırılabilir alana sığmıyor; kenarlar kırpılır.'));
      if (P.note === 'limits-missing') lines.push(t('⚠ Çizimde sınır (LIMITS) yok — tümü yazdırılır.'));
      if (P.note === 'window-missing') lines.push(t('⚠ Pencere seçilmedi — tümü yazdırılır.'));
      if (P.styleMissing) lines.push(t('⚠ "{n}" çizim stili tablosu yüklü değil — renkli yazdırılır.', { n: s.styleTable }));
      if (s.shade !== 'asDisplayed' && s.shade !== 'wireframe') lines.push(t('Not: gölgeli / gizli çizgi yazdırması henüz yok; tel kafes yazdırılır.'));
      if (lay.lwFactor !== 1) lines.push(t('Çizgi kalınlığı çarpanı: {k}', { k: fmtMm(lay.lwFactor) }));
      info.textContent = lines.join(' · ');
    };
    for (const el of [paper, cw, chh, area, center.i, ox, oy, fitC.i, lwScale.i, fitPad, style, plotStyles.i, shade, quality, dpi, plotLw.i, lineMm, psLast.i, hidePs.i, frame.i, tblock.i, orient, upside.i])
      el.addEventListener('change', upd);
    area.addEventListener('change', () => { if (area.value === 'window' && !s.window) winBtn.click(); });
    const nameIn = h('input', { maxlength: '255', style: 'width:150px;display:none', placeholder: t('Ayar adı') });
    const addNamed = () => {
      if (nameIn.style.display === 'none') { nameIn.value = s.name || t('Ayar{n}', { n: named.length + 1 }); nameIn.style.display = ''; nameIn.focus(); nameIn.select(); return; }
      read();
      const nm = nameIn.value.trim();
      if (!nm) return;
      const rec = putNamedPageSetup(doc, nm, s);
      named.splice(0, named.length, ...namedPageSetups(doc));
      psSel.append(h('option', { value: 'n:' + nm }, nm)); psSel.value = 'n:' + nm; s = normalizePageSetup({ ...s, name: rec?.name || nm });
      nameIn.style.display = 'none';
      say(t('"{n}" sayfa ayarı eklendi', { n: nm }));
    };
    const applyLayout = () => { read(); setCurrentPageSetup(doc, c.layoutName, s); say(t('Sayfa ayarı {name} için kaydedildi', { name: c.layoutName || 'Model' })); };
    const preview = () => { read(); pendingSetup = s; pendingMode = { mode, title, onResult, reopen: true }; resolve(null); close(); fullPreview(H, s, c); };
    const okBtn = async () => {
      read();
      if (mode === 'setup') { resolve(s); close(); try { onResult?.(s); } catch (err) { console.warn(err); } return; }
      resolve(s); close();
      await runPlot(s, c, H, { copies: Math.max(1, Math.min(99, Math.round(+copies.value || 1))) });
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
          sec(t('Yazdırma seçenekleri')), row(plotLw.el, lab(t('Varsayılan çizgi kalınlığı (mm)'), lineMm)), row(psLast.el, hidePs.el),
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
const fmtMm = (v) => String(+(+v).toFixed(1)).replace('.', ',');
let pendingSetup = null, pendingWindow = null, pendingMode = null;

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
export async function fullPreview(H = getHost(), setup = null, ctx = null) {
  const c = ctx || plotContext(H);
  const s = normalizePageSetup(setup || currentPageSetup(docOf(H), c.layoutName));
  if (!s.title.drawing) s.title.drawing = baseName(H);
  const P = pdfOptions(c.doc, s, c);
  if (!P.win) { say(t('Yazdırılacak alan yok'), true); return null; }
  let svg;
  try { const pg = await plotPage(P.doc, P.opts); svg = pageToSvg(pg, { widthMm: (pg.W * 25.4) / 72, heightMm: (pg.H * 25.4) / 72 }); } catch (err) { console.error(err); say(t('Önizleme oluşturulamadı: {msg}', { msg: err.message }), true); return null; }
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const { h } = H;
  const [Wmm, Hmm] = orientedSize(paperById(s.paper, s.custom) || paperById('A3'), s.landscape);
  const res = await H.openDlg((f, resolve, close) => {
    let z = 0; // 0 = sığdır
    const img = h('img', { src: url, alt: t('Yazdırma önizlemesi'), style: 'display:block;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.45);margin:auto' });
    const pane = h('div', { style: 'width:min(86vw,1100px);height:min(72vh,800px);overflow:auto;background:#5a5f66;padding:16px;box-sizing:border-box' }, img);
    const zl = h('span', { class: 'muted' });
    const apply = () => {
      if (!z) { const k = Math.min((pane.clientWidth - 40) / Wmm, (pane.clientHeight - 40) / Hmm) || 1; img.style.width = `${Wmm * k}px`; img.style.height = `${Hmm * k}px`; zl.textContent = t('Sığdır'); }
      else { img.style.width = `${Wmm * z * 3.78}px`; img.style.height = `${Hmm * z * 3.78}px`; zl.textContent = `${Math.round(z * 100)} %`; }
    };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Yazdırma önizlemesi') + ` — ${paperById(s.paper, s.custom)?.label || s.paper}, ${s.scale === 'fit' ? t('sığdır') : formatN(s.scale)}`),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, b('−', () => { z = Math.max(0.1, (z || 0.5) / 1.25); apply(); }), b('+', () => { z = Math.min(8, (z || 0.5) * 1.25); apply(); }), b(t('Sığdır'), () => { z = 0; apply(); }), b('1:1', () => { z = 1; apply(); }), zl),
      pane,
      h('div', { class: 'actions' }, b(t('Kapat'), () => { resolve('close'); close(); }, 'btn'), b(t('Yazdır'), () => { resolve('plot'); close(); }, 'btn primary')));
    setTimeout(apply, 0);
  });
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  const back = pendingMode?.reopen ? pendingMode : null;
  pendingMode = null;
  if (res === 'plot') { pendingSetup = null; await runPlot(s, c, H); return 'plot'; }
  if (back) { pendingSetup = s; plotDialog(H, { mode: back.mode, title: back.title, ctx: c, onResult: back.onResult }); }
  return res;
}

// ---------------------------------------------------------------- PAGESETUP yöneticisi
export function pageSetupManager(H = getHost()) {
  const doc = docOf(H);
  if (!doc) { say(t('Açık çizim yok'), true); return Promise.resolve(null); }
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
      det.textContent = t('Cihaz: {d} · Kâğıt: {p} ({o}) · Alan: {a} · Ölçek: {sc} · Stil: {st}', { d: s.device, p: paperById(s.paper, s.custom)?.label || s.paper, o: s.landscape ? t('Yatay') : t('Dikey'), a: s.area, sc: s.scale === 'fit' ? t('sığdır') : formatN(s.scale), st: s.styleTable || t('yok') });
    };
    list.addEventListener('change', show);
    const reopen = () => setTimeout(() => pageSetupManager(H), 30);
    const modify = () => {
      const name = list.value; const s = pick();
      close(); resolve(true);
      plotDialog(H, { mode: 'setup', setup: s, ctx: c, title: t('Sayfa ayarı: {n}', { n: name || key }),
        onResult: (out) => { if (name) putNamedPageSetup(doc, name, out); else setCurrentPageSetup(doc, c.layoutName, out); reopen(); } });
    };
    const create = async () => {
      close(); resolve(true);
      await tick(); // eski diyaloğun kapanma olayı yeni diyaloğu çözmesin
      const nm = await askName(H, t('Yeni sayfa ayarı adı'), t('Ayar{n}', { n: namedPageSetups(doc).length + 1 }));
      if (!nm) { reopen(); return; }
      plotDialog(H, { mode: 'setup', setup: { ...currentPageSetup(doc, c.layoutName), name: nm }, ctx: c, title: t('Yeni sayfa ayarı: {n}', { n: nm }), onResult: (out) => { putNamedPageSetup(doc, nm, out); reopen(); } });
    };
    const setCurrent = () => { const s = pick(); if (s && list.value) { setCurrentPageSetup(doc, c.layoutName, { ...s, name: list.value }); say(t('"{n}" {k} için geçerli', { n: list.value, k: key })); } };
    const del = () => { if (!list.value) return; putNamedPageSetup(doc, list.value, null); render(); };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Sayfa ayarı yöneticisi (PAGESETUP)')),
      h('p', { class: 'muted' }, t('Geçerli: {k}. Sayfa ayarları çizimle (.vcad) kaydedilir.', { k: key })),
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
  const cctx = () => ({ layoutName: ctx.layoutName, layouts: ctx.layouts, devices, styleTables: styleTableNames() });
  const title = '-PLOT';
  const ask = (tool) => {
    i = nextStep(steps, state, i + 1);
    if (i < 0) { finish(); return; }
    const sp = stepSpec(steps[i], state, cctx());
    toolPrompt(ed, tool, sp.text, {
      title, keywords: sp.keywords, default: sp.default, defaultText: sp.defaultText, inputKind: sp.inputKind,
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
    runPlot(state.setup, ctx, H);
  };
  return promptTool(ed, { start: (tool) => ask(tool) });
});

// ---------------------------------------------------------------- kayıtlar
registerAction('pagesetup', () => pageSetupManager());
registerAction('plotpreview', () => fullPreview());
registerCommand(['-PLOT', '-PRINT', '-YAZDIR'], '-plot');
registerCommand(['PAGESETUP', 'SAYFAAYARI', 'SAYFAYARI'], 'pagesetup');
registerCommand(['PREVIEW', 'PRE', 'ONIZLEME', 'ÖNİZLEME'], 'plotpreview');
registerMenuItem({ label: t('Sayfa ayarı yöneticisi (PAGESETUP)'), run: () => pageSetupManager() });
registerMenuItem({ label: t('Yazdırma önizlemesi (PREVIEW)'), run: () => fullPreview() });

// PLOT komutu çekirdekte 'plot' → app.plotDialog(); Ctrl+P çekirdekte doğrudan eski diyaloğu açar: yakalama aşamasında devralınır.
registerInit((H) => {
  if (!H?.app) return;
  H.app.plotDialog = () => { const m = pendingMode; pendingMode = null; return plotDialog(H, m && !m.reopen ? { mode: m.mode, title: m.title, onResult: m.onResult } : {}); };
  H.app.setPlotWindow = (w) => { pendingWindow = Array.isArray(w) ? w.slice(0, 4) : null; };
  H.app.plotSetup = { current: (name) => currentPageSetup(docOf(H), name), set: (name, s) => setCurrentPageSetup(docOf(H), name, s), run: (s, name) => runPlot(s, plotContext(H, name), H) };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', (e) => {
      if (!isMod(e) || e.altKey || e.shiftKey || String(e.key).toLowerCase() !== 'p') return;
      if (document.getElementById('dlg')?.open) return;
      e.preventDefault(); e.stopImmediatePropagation();
      H.app.plotDialog();
    }, { capture: true });
  }
});

// Testler için
export const _internal = { plotLayout, plotWindow, drawingLimits, readInput, AREAS, SHADE };
