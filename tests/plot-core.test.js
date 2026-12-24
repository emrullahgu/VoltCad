// Ü4.1–Ü4.3, Ü4.5 (u4-plot): yazdırma çekirdeği — NoPlot/Defpoints, kâğıt kataloğu, sayfa ayarı modeli ve PLOTSETTINGS
// eşlemesi, yerleşim (ölçek / ofset / kırpma), PDF→SVG, -PLOT sırası, Electron yazdırma IPC doğrulaması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CadDocument } from '../src/document.js';
import { plotPage, plotPdf, isPlotLayer, grayOf } from '../src/pdf.js';
import { PAPER_CATALOG, paperById, orientedSize, canonicalMediaName, paperFromMediaName, smallestIsoFor } from '../src/plot/papers.js';
import {
  defaultPageSetup, normalizePageSetup, layoutDefault, currentPageSetup, setCurrentPageSetup, putNamedPageSetup, namedPageSetups,
  docPageSetups, setDocPageSetups, pageSetupToPlotSettings, pageSetupFromPlotSettings, PS_FLAGS,
} from '../src/plot/pagesetup.js';
import { plotWindow, plotLayout, pdfOptions, drawingLimits, plotStyleFor, outputName, layoutLimitsOf, deviceMargins } from '../src/plot/plotcalc.js';
import { contentToSvg, pageToSvg, tokenizeContent, decodeText, isSafePlotSvg, printHtml } from '../src/plot/svg.js';
import { plotSteps, initialState, nextStep, stepSpec, applyAnswer } from '../src/plot/cmdline.js';
import { readInput, keywordConflicts } from '../src/prompt.js';
import { registry, registerPlotStyleTable } from '../src/ext-api.js';
import { REVIEW_DENY } from '../src/review/mode.js';

const require = createRequire(import.meta.url);

function sampleDoc() {
  const doc = new CadDocument();
  doc.units = 4; // mm
  doc.addLayer('GORUNUR', '#ff0000');
  doc.addLayer('NP', '#00ff00', { plot: false });
  doc.addLayer('Defpoints', '#ffffff');
  doc.addEntities('örnek', [
    { type: 'LINE', layer: 'GORUNUR', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 500, z: 0 } },
    { type: 'LINE', layer: 'NP', startPoint: { x: 0, y: 500, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } },
    { type: 'LINE', layer: 'Defpoints', startPoint: { x: 500, y: 0, z: 0 }, endPoint: { x: 500, y: 500, z: 0 } },
  ]);
  return doc;
}
const strokes = (content) => (content.match(/ S$/gm) || []).length + (content.match(/ S\n/g) || []).length;

test('Ü4.1: NoPlot ve Defpoints katmanları yazdırılmaz; plotHidden ile tanı amaçlı çizilir', async () => {
  assert.equal(isPlotLayer('Defpoints', {}), false);
  assert.equal(isPlotLayer('DEFPOINTS', null), false);
  assert.equal(isPlotLayer('A', { plot: false }), false);
  assert.equal(isPlotLayer('A', { plot: true }), true);
  assert.equal(isPlotLayer('A', undefined), true);
  const doc = sampleDoc();
  const base = { window: [0, 0, 1000, 500], paper: 'A3', landscape: true, scaleN: null, mono: true, lineMm: 0.18, useLw: false, noFrame: true };
  const pg = await plotPage(doc, base);
  const all = await plotPage(doc, { ...base, plotHidden: true });
  const lines = (c) => (c.match(/ l S/g) || []).length;
  assert.equal(lines(pg.content), 1, 'yalnız görünür katman çizilmeli');
  assert.equal(lines(all.content), 3);
});

test('Ü4.1: çerçeve/antet/pay seçenekleri, ofset (ortalama kapalı), ters çevirme, kalınlık çarpanı, gri tonlama', async () => {
  const doc = sampleDoc();
  const base = { window: [0, 0, 1000, 500], paper: 'A3', landscape: true, scaleN: 10, mono: false, lineMm: 0.5, useLw: false };
  const framed = await plotPage(doc, { ...base, title: { project: 'P', drawing: 'D' } });
  assert.match(framed.content, / re S/); // çerçeve
  assert.match(framed.content, /\(PROJE\) Tj/);
  const bare = await plotPage(doc, { ...base, noFrame: true, margins: [0, 0, 0, 0] });
  assert.doesNotMatch(bare.content, / re S/);
  // 1:10, ortalama kapalı, ofset 5,7 mm: (0,0) noktası kâğıtta (5, 7) mm = 14.173, 19.843 pt
  const off = await plotPage(doc, { ...base, noFrame: true, margins: [0, 0, 0, 0], center: false, offset: [5, 7] });
  assert.match(off.content, /14\.173 19\.843 m/);
  const up = await plotPage(doc, { ...base, noFrame: true, upsideDown: true });
  assert.match(up.content, /^q -1 0 0 -1 1190\.551 841\.89 cm/);
  assert.match(up.content, /Q$/);
  const lw = await plotPage(doc, { ...base, noFrame: true, lwScale: 2 });
  assert.match(lw.content, new RegExp(`${+(1.0 * 72 / 25.4).toFixed(3)} w`)); // 0,5 mm × 2
  const fit = await plotPage(doc, { ...base, scaleN: null, noFrame: true, margins: [0, 0, 0, 0], fitPad: 0 });
  assert.ok(Math.abs(fit.k - 0.42) < 1e-9, `k=${fit.k}`); // 420 mm / 1000
  assert.equal(grayOf('#ff0000'), '#4c4c4c');
  const gray = await plotPage(doc, { ...base, noFrame: true, colorMode: 'gray' });
  assert.match(gray.content, /0\.298 0\.298 0\.298 RG/);
  const custom = await plotPage(doc, { ...base, noFrame: true, paperSize: [500, 700], landscape: false });
  assert.equal(Math.round(custom.W * 25.4 / 72), 500);
  assert.equal(Math.round(custom.H * 25.4 / 72), 700);
  const sty = await plotPage(doc, { ...base, noFrame: true, plotStyle: () => ({ color: '#0000ff', lw: 1 }) });
  assert.match(sty.content, /0 0 1 RG/);
});

test('kâğıt kataloğu: ISO/ANSI/ARCH, yön, özel boyut, kanonik ortam adı gidiş-dönüşü', () => {
  assert.ok(PAPER_CATALOG.length >= 25);
  assert.deepEqual(orientedSize(paperById('A3'), true), [420, 297]);
  assert.deepEqual(orientedSize(paperById('A3'), false), [297, 420]);
  assert.ok(Math.abs(paperById('ANSI_D').h - 863.6) < 1e-9);
  assert.equal(paperById('CUSTOM', [5, 5]), null);
  assert.deepEqual([paperById('CUSTOM', [700, 500]).w, paperById('CUSTOM', [700, 500]).h], [500, 700]);
  assert.equal(canonicalMediaName(paperById('A3')), 'ISO_full_bleed_A3_(420.00_x_297.00_MM)');
  assert.equal(canonicalMediaName(paperById('ANSI_B'), { landscape: false }), 'ANSI_full_bleed_B_(11.00_x_17.00_Inches)');
  assert.equal(canonicalMediaName(paperById('LETTER'), { landscape: false }), 'Letter_(8.50_x_11.00_Inches)');
  for (const id of ['A0', 'A4', 'B2', 'ANSI_A', 'ANSI_E', 'ARCH_D', 'ARCH_E1', 'LETTER', 'TABLOID']) {
    const p = paperById(id);
    assert.equal(paperFromMediaName(canonicalMediaName(p)).id, id, id);
    assert.equal(paperFromMediaName(canonicalMediaName(p, { fullBleed: false, landscape: false })).id, id, id);
  }
  assert.equal(paperFromMediaName('ISO_A1_(841.00_x_594.00_MM)').id, 'A1');
  const c = paperFromMediaName('UserDefinedMetric_(1000.00_x_600.00_MM)');
  assert.deepEqual(c, { id: 'CUSTOM', custom: [600, 1000], landscape: true });
  assert.equal(paperFromMediaName(''), null);
  assert.deepEqual(smallestIsoFor(400, 280), { id: 'A3', landscape: true });
});

test('Ü4.2: sayfa ayarı modeli — doğrulama, belge deposu, adlandırılmış ayarlar', () => {
  const d = defaultPageSetup();
  assert.equal(d.paper, 'A3'); assert.equal(d.scale, 'fit'); assert.equal(d.frame, true); assert.equal(d.fitPad, 0.04);
  const bad = normalizePageSetup({ paper: 'ZZZ', scale: -3, area: 'x', window: [5, 5, 1, 1], offset: ['a', 2], dpi: 1e9, margins: [1, 2] });
  assert.equal(bad.paper, 'A3'); assert.equal(bad.scale, 'fit'); assert.equal(bad.area, 'extents'); assert.equal(bad.window, null);
  assert.deepEqual(bad.offset, [0, 2]); assert.equal(bad.dpi, 2400); assert.equal(bad.margins, null);
  const L = layoutDefault();
  assert.equal(L.area, 'layout'); assert.equal(L.scale, 1); assert.equal(L.frame, false);
  const doc = sampleDoc();
  assert.equal(currentPageSetup(doc, null).area, 'extents');
  assert.equal(currentPageSetup(doc, 'Pafta1').area, 'layout');
  setCurrentPageSetup(doc, 'Pafta1', { ...L, paper: 'A1', scale: 2 });
  assert.equal(currentPageSetup(doc, 'Pafta1').paper, 'A1');
  assert.equal(doc.dirty, true);
  putNamedPageSetup(doc, 'B', { paper: 'A4' });
  putNamedPageSetup(doc, 'A', { paper: 'A2' });
  assert.deepEqual(namedPageSetups(doc).map((x) => x.name), ['A', 'B']);
  putNamedPageSetup(doc, 'B', null);
  assert.deepEqual(namedPageSetups(doc).map((x) => x.name), ['A']);
  // .vcad gidiş-dönüşü (registerNativeHook verisi JSON'dan geçer)
  const data = JSON.parse(JSON.stringify(docPageSetups(doc)));
  const doc2 = new CadDocument();
  setDocPageSetups(doc2, data);
  assert.equal(currentPageSetup(doc2, 'Pafta1').paper, 'A1');
  assert.equal(namedPageSetups(doc2)[0].paper, 'A2');
  setDocPageSetups(doc2, { named: {}, current: {} });
  assert.equal(doc2._pageSetups, undefined);
});

test('Ü4.2: PLOTSETTINGS grupları gidiş-dönüşü (DXF/DWG kancası) ve DWG okuyucu nesnesi', () => {
  const s = normalizePageSetup({ name: 'Ayar1', device: 'printer:HP LaserJet', paper: 'ANSI_B', landscape: true, upsideDown: true, area: 'window', window: [10, 20, 300, 400],
    scale: 50, center: false, offset: [3, 4], styleTable: 'monochrome.ctb', lwScale: true, plotLw: true, shade: 'hidden', quality: 'presentation', dpi: 600, margins: [5, 6, 7, 8] });
  const g = pageSetupToPlotSettings(s, { unitMm: 1 });
  const m = Object.fromEntries(g);
  assert.equal(m[1], 'Ayar1'); assert.equal(m[2], 'HP LaserJet'); assert.equal(m[4], 'ANSI_full_bleed_B_(11.00_x_17.00_Inches)');
  assert.equal(m[73], 3); // ANSI ortamı dikey → yatay + ters = 90° + 180°
  assert.equal(m[74], 4); assert.equal(m[143], 50); assert.equal(m[142], 1);
  assert.ok(m[70] & PS_FLAGS.SCALE_LW); assert.ok(!(m[70] & PS_FLAGS.CENTERED)); assert.ok(!(m[70] & PS_FLAGS.STD_SCALE));
  const back = pageSetupFromPlotSettings(g, { unitMm: 1 });
  for (const k of ['name', 'device', 'paper', 'landscape', 'upsideDown', 'area', 'scale', 'center', 'styleTable', 'lwScale', 'plotLw', 'shade', 'quality', 'dpi']) assert.deepEqual(back[k], s[k], k);
  assert.deepEqual(back.window, s.window); assert.deepEqual(back.offset, s.offset); assert.deepEqual(back.margins, s.margins);
  // metre çizim birimi: 1:100 → 143 = 0,1
  const gm = Object.fromEntries(pageSetupToPlotSettings({ scale: 100 }, { unitMm: 1000 }));
  assert.ok(Math.abs(gm[143] - 0.1) < 1e-12);
  assert.equal(pageSetupFromPlotSettings(pageSetupToPlotSettings({ scale: 100 }, { unitMm: 1000 }), { unitMm: 1000 }).scale, 100);
  // sığdır + ISO A3 yatay (AutoCAD şablonundaki gibi)
  const fit = Object.fromEntries(pageSetupToPlotSettings(defaultPageSetup(), { isModel: true }));
  assert.equal(fit[75], 0); assert.ok(fit[70] & PS_FLAGS.STD_SCALE); assert.ok(fit[70] & PS_FLAGS.MODEL); assert.equal(fit[73], 0); assert.equal(fit[44], 420);
  // src/dwg/r2000.js LAYOUT nesnesi alan adları
  const dwg = pageSetupFromPlotSettings({ pageName: '', printer: 'DWG To PDF.pc3', plotFlags: 4 | 16, mLeft: 0, mBottom: 0, mRight: 0, mTop: 0, paperW: 841, paperH: 594, paperSize: 'ISO_full_bleed_A1_(841.00_x_594.00_MM)',
    plotOrigin: { x: 0, y: 0 }, paperUnits: 1, plotRotation: 0, plotType: 5, winMin: { x: 0, y: 0 }, winMax: { x: 0, y: 0 }, realUnits: 1, drawUnits: 1, styleSheet: 'acad.ctb', scaleType: 16 });
  assert.equal(dwg.paper, 'A1'); assert.equal(dwg.area, 'layout'); assert.equal(dwg.scale, 1); assert.equal(dwg.device, 'pdf'); assert.equal(dwg.styleTable, 'acad.ctb'); assert.equal(dwg.landscape, true);
  assert.equal(dwg.frame, false);
});

test('yerleşim: alan seçimi (Display/Extents/Limits/Window/Layout), ölçek, kırpma uyarısı, kalınlık çarpanı', () => {
  const doc = sampleDoc();
  const s = (o) => normalizePageSetup({ ...defaultPageSetup(), frame: false, titleBlock: false, ...o });
  assert.deepEqual(plotWindow(doc, s({ area: 'display' }), { viewRect: [1, 2, 3, 4] }).win, [1, 2, 3, 4]);
  assert.equal(plotWindow(doc, s({ area: 'limits' }), {}).note, 'limits-missing');
  doc.header = { LIMMIN: { x: 0, y: 0 }, LIMMAX: { x: 420, y: 297 } };
  assert.deepEqual(drawingLimits(doc), [0, 0, 420, 297]);
  assert.deepEqual(plotWindow(doc, s({ area: 'limits' }), {}).win, [0, 0, 420, 297]);
  assert.equal(plotWindow(doc, s({ area: 'window' }), {}).note, 'window-missing');
  assert.equal(plotWindow(doc, s({ area: 'layout' }), {}).note, 'layout-missing');
  assert.deepEqual(plotWindow(doc, s({ area: 'layout' }), { layout: { limits: [0, 0, 10, 10] } }).win, [0, 0, 10, 10]);
  // 1:1, A4 dikey, 0 kenar: 1000 mm genişlik sığmaz → kırpılır
  const big = plotLayout(s({ paper: 'A4', landscape: false, scale: 1 }), [0, 0, 1000, 500], 1);
  assert.equal(big.clipped, true); assert.ok(big.warnings.includes('clipped'));
  const ok = plotLayout(s({ paper: 'A3', scale: 10 }), [0, 0, 1000, 500], 1);
  assert.equal(ok.clipped, false); assert.deepEqual(ok.rect.map((v) => +v.toFixed(3)), [160, 123.5, 260, 173.5]);
  const off = plotLayout(s({ paper: 'A3', scale: 10, center: false, offset: [5, 7] }), [0, 0, 1000, 500], 1);
  assert.deepEqual(off.rect.map((v) => +v.toFixed(3)), [5, 7, 105, 57]);
  const fit = plotLayout(s({ scale: 'fit', fitPad: 0 }), [0, 0, 1000, 500], 1);
  assert.ok(Math.abs(fit.N - 1000 / 420) < 1e-9);
  assert.equal(plotLayout(s({ scale: 2, lwScale: true }), [0, 0, 10, 10], 1).lwFactor, 0.5);
  assert.equal(plotLayout(s({ scale: 2 }), [0, 0, 10, 10], 1).lwFactor, 1);
  // yazıcı kenar boşluğu, çerçeve 10 mm, antet 18 mm
  assert.deepEqual(deviceMargins('printer:X'), [5, 5, 5, 5]);
  const tb = plotLayout(normalizePageSetup({ device: 'printer:X', frame: true, titleBlock: true }), [0, 0, 10, 10], 1);
  assert.deepEqual(tb.printable, [10, 10, 410, 287]); assert.deepEqual(tb.area, [10, 28, 410, 287]);
  assert.equal(outputName('Kat/1', s({ paper: 'A1', scale: 50 })), 'Kat_1_A1_1-50.pdf');
  assert.equal(outputName('x', s({ scale: 0.5 }), 'svg'), 'x_A3_2-1.svg');
});

test('pdfOptions: model ve pafta, stil tablosu (yerleşik ve kayıtlı), PDF baytları', async () => {
  const doc = sampleDoc();
  const P = pdfOptions(doc, normalizePageSetup({ styleTable: 'grayscale.ctb', scale: 10, frame: true, titleBlock: true, title: { project: 'X' } }), { unitMm: 1, title: { date: '1.1.2027' } });
  assert.equal(P.opts.colorMode, 'gray'); assert.equal(P.opts.scaleN, 10); assert.equal(P.opts.noFrame, false); assert.equal(P.opts.title.project, 'X'); assert.equal(P.opts.title.date, '1.1.2027');
  const { bytes } = await plotPdf(P.doc, P.opts);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 8)), '%PDF-1.4');
  assert.deepEqual(plotStyleFor('', null), { colorMode: 'color', plotStyle: null });
  assert.equal(plotStyleFor('monochrome.ctb').colorMode, 'mono');
  assert.equal(plotStyleFor('grayscale.ctb', { plotStyles: false }).colorMode, 'color');
  assert.equal(plotStyleFor('yok.ctb').missing, true);
  const off = registerPlotStyleTable({ name: 'Kalem.ctb', styleFor: (p) => (p.layer === 'GORUNUR' ? { color: '#123456', lw: 0.7 } : null) });
  try {
    const st = plotStyleFor('kalem.CTB');
    assert.deepEqual(st.plotStyle({ layer: 'GORUNUR' }, {}), { color: '#123456', lw: 0.7 });
    const pg = await plotPage(doc, pdfOptions(doc, normalizePageSetup({ styleTable: 'Kalem.ctb', frame: false, titleBlock: false }), { unitMm: 1 }).opts);
    assert.match(pg.content, /0\.071 0\.204 0\.337 RG/);
  } finally { off(); }
  assert.equal(registry.plotStyleTables.length, 0);
  assert.throws(() => registerPlotStyleTable({}));
  // pafta: kâğıt belgesi + pencere; pay ve çerçeve yok
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [{ viewportCenter: { x: 210, y: 150 }, width: 300, height: 200, displayCenter: { x: 500, y: 250 }, viewHeight: 1000 }] });
  const L = doc.layouts[0];
  const pd = doc.paperDoc(L);
  const lim = layoutLimitsOf(L, pd);
  assert.deepEqual(lim, [0, 0, 420, 297]);
  const PL = pdfOptions(doc, layoutDefault({ paper: 'A3' }), { layout: { name: 'P1', limits: lim, paperDoc: pd, viewports: L.viewports }, modelDoc: doc, unitMm: 1 });
  assert.equal(PL.doc, pd); assert.equal(PL.opts.fitPad, 0); assert.equal(PL.opts.noFrame, true); assert.equal(PL.opts.title, null); assert.equal(PL.opts.margin, 0);
  assert.equal(PL.layout.clipped, false); assert.equal(PL.layout.N, 1);
  const pgL = await plotPage(PL.doc, PL.opts);
  assert.match(pgL.content, / re W n/); // pencere kırpması
  // paftada "Tümü": kâğıt belgesi + pencereler (model kapsamı değil); kâğıt alanını en son çiz
  const ctxL = { layout: { name: 'P1', limits: lim, paperDoc: pd, viewports: L.viewports }, modelDoc: doc, unitMm: 1 };
  const PE = pdfOptions(doc, normalizePageSetup({ area: 'extents', paperspaceLast: true }), ctxL);
  assert.equal(PE.doc, pd); assert.ok(PE.opts.layout); assert.equal(PE.opts.paperLast, true); assert.equal(PE.opts.title, null);
});

test('PDF → SVG: belirteçler, metin kodlaması, kırpma, ters çevirme, güvenlik denetimi', async () => {
  const toks = tokenizeContent('q 1 0 0 1 0 0 cm [2 1] 0 d (a\\(b\\)\\320) Tj /F2 9 Tf Q');
  assert.deepEqual(toks.map((x) => x.t), ['op', 'num', 'num', 'num', 'num', 'num', 'num', 'op', 'arr', 'num', 'op', 'str', 'op', 'name', 'num', 'op', 'op']);
  assert.equal(decodeText([0x47, 0xd0, 0xdd, 0xde, 0xf0, 0xfd, 0xfe], 'F1'), 'GĞİŞğış');
  assert.equal(decodeText([0x61, 0xd6], 'F2'), 'α√');
  const doc = sampleDoc();
  doc.addEntities('yazı', [{ type: 'TEXT', layer: 'GORUNUR', text: 'Şalter <&> href=x', startPoint: { x: 10, y: 10 }, endPoint: { x: 0, y: 0 }, textHeight: 50, rotation: 0 }]);
  const pg = await plotPage(doc, { window: [0, 0, 1000, 500], paper: 'A3', landscape: true, scaleN: null, mono: true, lineMm: 0.18, useLw: false, title: { project: 'Proje İ', drawing: 'Ç', author: '', date: '' } });
  const svg = pageToSvg(pg);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="420mm" height="297mm" viewBox="0 0 1190\.551 841\.89">/);
  assert.match(svg, /<clipPath id="c0">/);
  assert.match(svg, /Şalter &lt;&amp;&gt; href&#61;x/);
  assert.match(svg, />Proje İ</);
  assert.ok(isSafePlotSvg(svg), 'kendi çıktımız güvenli sayılmalı');
  assert.equal((svg.match(/<g/g) || []).length, (svg.match(/<\/g>/g) || []).length, 'gruplar dengeli');
  assert.equal(isSafePlotSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), false);
  assert.equal(isSafePlotSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="http://x"/></svg>'), false);
  assert.equal(isSafePlotSvg('<html>'), false);
  const up = contentToSvg('q -1 0 0 -1 100 50 cm 0 0 m 10 10 l S Q', 100, 50);
  assert.match(up, /<g transform="matrix\(-1 0 0 -1 100 50\)"><path d="M0 0L10 10"/);
  const html = printHtml(up, 420, 297, 'Başlık <x>');
  assert.match(html, /@page\{size:420mm 297mm;margin:0\}/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /Başlık &lt;x&gt;/);
});

/** -PLOT sırasını metin girdileriyle sürer (Enter = '') */
function drive(answers, { setup = defaultPageSetup(), layoutName = null, ctx = {} } = {}) {
  const steps = plotSteps();
  const st = initialState(setup, layoutName);
  const c = { layoutName, layouts: ['P1'], devices: [{ id: 'pdf' }, { id: 'svg' }, { id: 'system' }, { id: 'printer:HP' }], styleTables: ['monochrome.ctb', 'grayscale.ctb'], ...ctx };
  const log = [];
  let i = nextStep(steps, st, 0);
  for (const a of answers) {
    if (i < 0) break;
    const sp = stepSpec(steps[i], st, c);
    const r = Array.isArray(a) ? { type: 'point', p: a } : readInput(sp, a);
    const res = applyAnswer(steps[i], st, r, c);
    log.push({ key: steps[i].key, res });
    if (res.ok) i = nextStep(steps, st, i + 1);
  }
  return { st, log, done: i < 0 };
}

test('-PLOT: kısa yol (Enter ile varsayılanlar) ve ayrıntılı yapılandırma', () => {
  const short = drive(['', '', '', '', '', '', '']); // ayrıntı, pafta, sayfa ayarı, cihaz, dosya adı, kaydet, çizdir
  assert.equal(short.done, true);
  assert.equal(short.st.detailed, false); assert.equal(short.st.proceed, true); assert.equal(short.st.setup.device, 'pdf');
  const d = drive(['E', '', 'HP', 'A1', 'M', 'D', 'H', 'P', [0, 0], [100, 50], '1:50', '5,7', 'E', 'grayscale.ctb', 'E', 'T', 'H', 'E', 'E']);
  assert.equal(d.done, true, JSON.stringify(d.log.filter((x) => !x.res.ok)));
  const s = d.st.setup;
  assert.equal(s.device, 'printer:HP'); assert.equal(s.paper, 'A1'); assert.equal(s.landscape, false); assert.equal(s.upsideDown, false);
  assert.equal(s.area, 'window'); assert.deepEqual(s.window, [0, 0, 100, 50]); assert.equal(s.scale, 50); assert.equal(s.center, false); assert.deepEqual(s.offset, [5, 7]);
  assert.equal(s.styleTable, 'grayscale.ctb'); assert.equal(s.plotLw, true); assert.equal(s.shade, 'wireframe');
  assert.equal(d.st.save, true); assert.equal(d.st.proceed, true);
  // İngilizce (evrensel) anahtar sözcükler, özel kâğıt, Sığdır, Ortala, hata ve [?]
  const e = drive(['_Yes', '?', 'Model', 'nope', 'svg', '?', '600x900', '_Millimeters', '_Landscape', '_No', '_Extents', '_Fit', '_Center', '_No', '_No', '_Wireframe', 'C:\\cikti\\kat 1', '_No', '_No']);
  assert.equal(e.st.file, 'C:\\cikti\\kat 1.svg');
  assert.equal(e.done, true);
  assert.deepEqual(e.log.find((x) => x.key === 'layout').res.list, ['Model', 'P1']);
  assert.ok(e.log.find((x) => x.key === 'device' && x.res.error));
  assert.ok(e.log.find((x) => x.key === 'paper' && x.res.list));
  assert.equal(e.st.setup.paper, 'CUSTOM'); assert.deepEqual(e.st.setup.custom, [600, 900]); assert.equal(e.st.setup.scale, 'fit'); assert.equal(e.st.setup.center, true);
  assert.equal(e.st.setup.plotStyles, false); assert.equal(e.st.proceed, false);
  // pafta adı verilince pafta seçeneği (Layout) sunulur
  const steps = plotSteps();
  const st = initialState(layoutDefault(), 'P1'); st.detailed = true;
  const areaStep = steps.find((x) => x.key === 'area');
  assert.ok(stepSpec(areaStep, st, {}).keywords.some((k) => k.id === 'layout'));
  assert.ok(!stepSpec(areaStep, initialState(defaultPageSetup(), null), {}).keywords.some((k) => k.id === 'layout'));
  assert.ok(drive(['E', 'P9']).log[1].res.error);
  // hiçbir adımda kısaltma çakışması yok (pafta bağlamında alan seçenekleri dahil)
  for (const step of steps) {
    const sp = stepSpec(step, st, { layouts: [], devices: [] });
    assert.deepEqual(keywordConflicts(sp.keywords || []), [], step.key);
  }
});

test('Electron plot IPC: şema, SVG doğrulaması, yazdırma seçenekleri, hub kaydı', async () => {
  const mod = require('../electron/ipc/plot.cjs');
  assert.equal(mod.ns, 'plot');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 10 10"></svg>';
  const req = mod.validatePrint({ svg, widthMm: 420, heightMm: 297, printer: 'HP\u0007', copies: 2 });
  assert.equal(req.printer, 'HP'); assert.equal(req.copies, 2);
  assert.throws(() => mod.validatePrint({ svg: '<svg><script/></svg>', widthMm: 420, heightMm: 297 }));
  assert.throws(() => mod.validatePrint({ svg: svg.replace('</svg>', '<script>1</script></svg>'), widthMm: 420, heightMm: 297 }));
  assert.throws(() => mod.validatePrint({ svg, widthMm: 1, heightMm: 297 }));
  const o = mod.printOptions(req);
  assert.deepEqual(o.pageSize, { width: 297000, height: 420000 }); assert.equal(o.landscape, true); assert.equal(o.silent, true); assert.equal(o.deviceName, 'HP');
  assert.equal(mod.printOptions({ ...req, printer: null }).silent, false);
  assert.match(mod.printDoc(req), /@page\{size:420mm 297mm;margin:0\}/);
  // sahte BrowserWindow ile uçtan uca: geçici dosya yazılır, yazdırılır, silinir
  const fs = require('node:fs'), os = require('node:os');
  let loaded = null, printed = null, closed = false;
  class BW { constructor(o) { this.o = o; this.webContents = { print: (opts, cb) => { printed = opts; cb(true); } }; } async loadFile(f) { loaded = f; assert.ok(fs.readFileSync(f, 'utf8').includes(svg)); } close() { closed = true; } }
  const svc = mod.createPlotService({ BrowserWindow: BW, fs, os, getWin: () => ({ webContents: { getPrintersAsync: async () => [{ name: 'HP', displayName: 'HP LJ', isDefault: true }] } }) });
  assert.deepEqual(await svc.printers(), [{ name: 'HP', displayName: 'HP LJ', isDefault: true, description: '' }]);
  assert.deepEqual(await svc.print({ svg, widthMm: 420, heightMm: 297, printer: null }), { ok: true });
  assert.equal(printed.silent, false); assert.equal(closed, true); assert.equal(fs.existsSync(loaded), false);
  const { createHub } = require('../electron/ipc/_hub.cjs');
  const hub = createHub({ handle() {} }, { BrowserWindow: BW, getWin: () => null }, { isTrustedSender: () => true, log() {} });
  hub.use(mod, 'plot.cjs');
  assert.deepEqual(hub.methods('plot').sort(), ['print', 'printers']);
  assert.deepEqual((await hub.call({}, 'plot', 'printers', null)).value, []);
  assert.equal((await hub.call({}, 'plot', 'print', { svg: 1, widthMm: 420, heightMm: 297 })).ok, false);
});

test('inceleme modu: yeni yazdırma komutları sınıflı', () => {
  for (const n of ['-plot', 'pagesetup', 'plotpreview']) assert.ok(REVIEW_DENY.includes(n), n);
});

test('src/ext/plot.js: komut kayıtları, .vcad kancası, DWG katman yazdırma bayrağı ve pafta sayfa ayarı yükleme kancası', async () => {
  await import('../src/ext/plot.js');
  assert.equal(registry.commands['-PLOT'], '-plot');
  assert.equal(registry.commands.PAGESETUP, 'pagesetup');
  assert.equal(registry.commands.PREVIEW, 'plotpreview');
  assert.equal(typeof registry.tools['-plot'], 'function');
  assert.equal(typeof registry.actions.pagesetup, 'function');
  const hook = registry.nativeHooks.find((k) => k.key === 'pagesetups');
  const doc = sampleDoc();
  assert.equal(hook.save(doc), undefined);
  setCurrentPageSetup(doc, null, { paper: 'A2' });
  const saved = JSON.parse(JSON.stringify(hook.save(doc)));
  const doc2 = new CadDocument();
  hook.load(doc2, saved);
  assert.equal(currentPageSetup(doc2, null).paper, 'A2');
  hook.load(doc2, undefined);
  assert.equal(doc2._pageSetups, undefined);
  // yükleme kancası: libredwg plotFlag 0 → L.plot = false; okuyucu PLOTSETTINGS verirse pafta ayarı
  const doc3 = sampleDoc(); doc3.name = 'a.dwg';
  doc3.addLayer('KAPALI', '#fff');
  const db = { layers: [{ name: 'KAPALI', plotFlag: 0 }, { name: 'GORUNUR', plotFlag: 1 }], layouts: [{ name: 'P1', pageName: '', printer: 'None', plotFlags: 16, paperSize: 'ISO_full_bleed_A1_(841.00_x_594.00_MM)', paperW: 841, paperH: 594, plotType: 5, scaleType: 16 }] };
  for (const fn of registry.loadHooks) fn(db, doc3);
  assert.equal(doc3.layers.get('KAPALI').plot, false);
  assert.notEqual(doc3.layers.get('GORUNUR').plot, false);
  assert.equal(currentPageSetup(doc3, 'P1').paper, 'A1');
});
