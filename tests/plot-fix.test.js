// Ü4 (u4-plot) düzeltmeleri: çizimler arası sızıntı, pafta kâğıt birimi / kapsamı / kenar boşluğu, PLOTSETTINGS ölçeği ve
// bayrakları, inceleme modu yolları, "Pencere <" iptali, -PLOT AutoCAD sırası, DXF NoPlot (290), LIMITS, denetim karakterleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
import { plotPage } from '../src/pdf.js';
import { dxfNoPlotLayers, applyDxfPlotFlags } from '../src/plot/dxfplot.js';
import { normalizePageSetup, layoutDefault, currentPageSetup, setCurrentPageSetup, putNamedPageSetup, setDocPageSetups, namedPageSetups, pageSetupToPlotSettings, pageSetupFromPlotSettings, marginsFromMedia, marginsToMedia, layoutUnitsOf } from '../src/plot/pagesetup.js';
import { pdfOptions, plotLayout, plotWindow, drawingLimits, layoutLimitsOf } from '../src/plot/plotcalc.js';
import { pageToSvg } from '../src/plot/svg.js';
import { plotSteps, initialState, nextStep, stepSpec, applyAnswer } from '../src/plot/cmdline.js';
import { readInput } from '../src/prompt.js';
import { registry, setHost } from '../src/ext-api.js';
import { REVIEW_DENY } from '../src/review/mode.js';
import * as plot from '../src/ext/plot.js';
import * as review from '../src/ext/review.js'; // gerçek süzgeç: editor.run sarılır

const LINE = (layer, x1 = 100, y1 = 50) => ({ type: 'LINE', layer, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const db = (over = {}) => ({ layers: [{ name: '0', colorIndex: 7, plotFlag: 1 }], blocks: [], entities: [LINE('0')], header: { INSUNITS: 4 }, ...over });
const near = (a, b, eps = 1e-6) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < eps), `${a} ≠ ${b}`);
const VP = (x, y, w, h) => ({ type: 'VIEWPORT', viewportCenter: { x, y }, width: w, height: h, displayCenter: { x: 0, y: 0 }, viewHeight: h });

/** Pafta bağlamı (plotContext çıktısı biçiminde) */
function layoutCtx(doc, L, unitMm = 1) {
  if (!doc.layouts.includes(L)) doc.layouts.push(L);
  const pd = doc.paperDoc(L);
  return { doc, modelDoc: doc, unitMm, layoutName: L.name, layout: { name: L.name, limits: layoutLimitsOf(L, pd), paperDoc: pd, viewports: L.viewports } };
}

// ---------------------------------------------------------------- sahte arayüz
class El {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag; this.style = {}; this.kids = []; this.ls = {}; this.value = attrs.value ?? ''; this.checked = !!attrs.checked; this.text = '';
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) this.addEventListener(k.slice(2), v); else if (k !== 'style') this[k] = v;
    this.append(...kids);
  }
  append(...k) { this.kids.push(...k.filter((x) => x != null)); if (this.tag === 'select') { const o = this.options; const s = o.find((x) => x.selected) || o[0]; if (s && !o.some((x) => x.value === this.value)) this.value = s.value; else if (o.find((x) => x.selected)) this.value = o.find((x) => x.selected).value; } }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  get options() { const out = []; const w = (e) => { for (const c of e.kids || []) { if (c?.tag === 'option') out.push(c); else if (c?.kids) w(c); } }; w(this); return out; }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); }
  fire(t) { for (const f of this.ls[t] || []) f({ preventDefault() {}, target: this }); }
  click() { this.fire('click'); }
  setAttribute(k, v) { this[k] = v; } focus() {} select() {}
  get txt() { return this.kids.map((k) => (typeof k === 'string' ? k : k?.txt || '')).join(''); }
  find(pred) { for (const k of this.kids) { if (!(k instanceof El)) continue; if (pred(k)) return k; const r = k.find(pred); if (r) return r; } return null; }
  button(txt) { return this.find((e) => e.tag === 'button' && e.txt === txt); }
}
globalThis.document ||= { createElementNS: (_n, tag) => new El(tag), getElementById: () => null };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function makeHost(doc) {
  const log = { msgs: [], dlgs: [], runs: [], saved: [] };
  const editor = {
    tool: null, sel: new Set(), doc,
    setPrompt(p) { if (this.tool) this.tool.prompt = p; },
    run(name) {
      log.runs.push(name);
      this.cancel();
      const n = registry.commands[name] || name;
      if (registry.actions[n]) return registry.actions[n]();
      if (registry.tools[n]) { this.tool = registry.tools[n](this); this.tool.name = n; return undefined; }
      if (name === 'PLOT') return host.app.plotDialog();
      return undefined;
    },
    finishTool() { this.tool = null; },
    cancel() { const t = this.tool; if (t) { t.cancel?.(); this.tool = null; } },
  };
  const host = {
    app: { message: (m, bad) => log.msgs.push([m, !!bad]), fileName: 'a.dwg', inLayout: false }, editor, modelDoc: doc, doc, renderer: { viewRect: () => [0, 0, 10, 10] }, unitMm: () => 1,
    h: (tag, attrs, ...kids) => new El(tag, attrs || {}, kids.flat()),
    openDlg(build) { return new Promise((res) => { const f = new El('form'); const d = { f, open: true }; log.dlgs.push(d); build(f, res, () => { d.open = false; }); d.title = f.find((e) => e.tag === 'h2')?.txt; }); },
    async saveBlob(name, blob) { log.saved.push({ name, blob }); return name; },
  };
  setHost(host);
  return { host, editor, log, dlg: () => log.dlgs.at(-1) };
}

// ---------------------------------------------------------------- çizimler arası sızıntı
test('aynı CadDocument’a ikinci çizim yüklenince ilkinin sayfa ayarları kalmaz (DWG/DXF, yeni çizim, .vcad)', () => {
  const doc = new CadDocument();
  makeHost(doc);
  const A0 = { paper: 'A0', scale: 50, title: { project: 'Müşteri A', drawing: '', author: 'X' } };
  doc.load(db(), 'a.dwg');
  setCurrentPageSetup(doc, null, A0); putNamedPageSetup(doc, 'X', A0);
  doc.load(db(), 'b.dwg');
  assert.equal(currentPageSetup(doc, null).paper, 'A3'); assert.equal(currentPageSetup(doc, null).title.project, '');
  assert.deepEqual(namedPageSetups(doc), []);
  // ikinci dosyanın kendi ayarı varsa yalnız o kalır
  setCurrentPageSetup(doc, null, A0); putNamedPageSetup(doc, 'X', A0);
  doc.load(db({ layouts: [{ name: 'P1', pageName: '', printer: 'None', plotFlags: 16, paperSize: 'ISO_full_bleed_A1_(841.00_x_594.00_MM)', paperW: 841, paperH: 594, plotType: 5, scaleType: 16 }] }), 'c.dwg');
  assert.deepEqual(Object.keys(doc._pageSetups.current), ['P1']); assert.deepEqual(doc._pageSetups.named, {});
  putNamedPageSetup(doc, 'X', A0);
  doc.loadNative(new CadDocument().toNative(), 'd.vcad');
  assert.equal(doc._pageSetups, undefined);
});

// ---------------------------------------------------------------- pafta birimi, kapsam, kenar boşluğu
test('pafta 1:1 INSUNITS’ten bağımsız: mm pafta metre ve inç çizimde de 1 mm = 1 kâğıt birimi; inç pafta 25,4', async () => {
  for (const units of [1, 4, 6]) {
    const doc = new CadDocument(); doc.units = units;
    const L = { name: 'P', min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [LINE('0', 420, 297)], viewports: [] };
    const P = pdfOptions(doc, layoutDefault({ paper: 'A3' }), layoutCtx(doc, L, units === 6 ? 1000 : 25.4));
    near(P.layout.rect, [0, 0, 420, 297]); assert.equal(P.layout.clipped, false, `INSUNITS ${units}`);
    const pg = await plotPage(P.doc, P.opts);
    assert.ok(Math.abs(pg.k - 1) < 1e-9);
    assert.match(pg.content, /0 0 m 1190\.551 841\.89 l S/);
  }
  const doc = new CadDocument(); doc.units = 1;
  const L = { name: 'US', min: { x: 0, y: 0 }, max: { x: 17, y: 11 }, entities: [LINE('0', 17, 11)], viewports: [] };
  const ctx = layoutCtx(doc, L, 25.4);
  assert.equal(layoutUnitsOf(doc, 'US'), 'in');
  const P = pdfOptions(doc, { ...currentPageSetup(doc, 'US'), paper: 'ANSI_B' }, ctx);
  near(P.layout.rect, [0, 0, 431.8, 279.4]); assert.equal(P.unitMm, 25.4);
});

test('paftada "Tümü" görünüm pencerelerini kapsar (yalnız pencereli pafta boş sayılmaz)', () => {
  const doc = new CadDocument();
  const ctx = layoutCtx(doc, { name: 'P', entities: [], viewports: [VP(210, 150, 300, 200)] });
  const s = normalizePageSetup({ area: 'extents' });
  assert.deepEqual(plotWindow(ctx.layout.paperDoc, s, ctx).win, [60, 50, 360, 250]);
  for (const area of ['display', 'window']) assert.deepEqual(plotWindow(ctx.layout.paperDoc, normalizePageSetup({ area }), ctx).win, [60, 50, 360, 250]);
  const c2 = layoutCtx(doc, { name: 'Q', entities: [LINE('0', 20, 10)], viewports: [VP(210, 150, 300, 200)] });
  assert.deepEqual(plotWindow(c2.layout.paperDoc, s, c2).win, [0, 0, 360, 250]);
});

test('yazıcı kenar boşluklu AutoCAD paftası: kâğıt (0,0) yazdırılabilir köşede; ortala kâğıda göre; kaydırma eklenir', async () => {
  const lim = [-7.5, -20, 412.5, 277];
  const s = layoutDefault({ margins: [7.5, 20, 7.5, 20], center: false });
  const l = plotLayout(s, lim, 1);
  near(l.rect, [0, 0, 420, 297]); assert.equal(l.clipped, false);
  near(plotLayout({ ...s, center: true }, lim, 1).rect, [0, 0, 420, 297]);
  near(plotLayout({ ...s, offset: [3, 4] }, lim, 1).rect, [3, 4, 423, 301]);
  assert.equal(plotLayout({ ...s, offset: [3, 4] }, lim, 1).clipped, true);
  const doc = new CadDocument();
  const P = pdfOptions(doc, s, layoutCtx(doc, { name: 'P', min: { x: -7.5, y: -20 }, max: { x: 412.5, y: 277 }, entities: [LINE('0', 100, 100)], viewports: [] }));
  const pg = await plotPage(P.doc, P.opts);
  assert.match(pg.content, new RegExp(`${(7.5 * 72 / 25.4).toFixed(2)}\\d? ${(20 * 72 / 25.4).toFixed(2)}\\d? m`)); // kâğıt 0,0 → 7,5 / 20 mm
});

// ---------------------------------------------------------------- PLOTSETTINGS
test('PLOTSETTINGS ölçeği: metre model, inç model, pafta; 75 = 16 yalnız 1 kâğıt birimi = 1 çizim birimi iken', () => {
  const M = (s, o) => Object.fromEntries(pageSetupToPlotSettings(s, o));
  const STD = 16;
  // metre model gerçek 1:1 → 1 mm = 0,001 m
  const m1 = M({ scale: 1 }, { unitMm: 1000 });
  assert.equal(m1[75], 0); assert.equal(m1[70] & STD, 0); assert.ok(Math.abs(m1[143] - 0.001) < 1e-15); assert.ok(Math.abs(m1[147] - 1000) < 1e-9);
  assert.ok(Math.abs(pageSetupFromPlotSettings(Object.entries(m1).map(([k, v]) => [+k, v]), { unitMm: 1000 }).scale - 1) < 1e-9);
  assert.equal(pageSetupFromPlotSettings([[70, STD], [75, 16], [72, 1]], { unitMm: 1000 }).scale, 1000);
  assert.equal(M({ scale: 1000 }, { unitMm: 1000 })[75], 16);
  // inç model 1/4" = 1' → 1:48
  const q = [[142, 0.25], [143, 12], [72, 0], [70, 0]];
  assert.ok(Math.abs(pageSetupFromPlotSettings(q, { unitMm: 25.4 }).scale - 48) < 1e-9);
  const w = M({ scale: 48, units: 'in' }, { unitMm: 25.4 });
  assert.equal(w[72], 0); assert.ok(Math.abs(w[143] - 48) < 1e-9);
  // pafta: çizim birimi = kâğıt birimi
  assert.equal(pageSetupFromPlotSettings([[70, STD], [75, 16], [72, 0]], { paperSpace: true }).scale, 1);
  assert.equal(M({ scale: 1, units: 'in' }, { paperSpace: true })[75], 16);
  assert.equal(M({ scale: 2, units: 'in' }, { paperSpace: true })[143], 2);
  assert.equal(pageSetupFromPlotSettings([[70, STD], [75, 0]], {}).scale, 'fit');
});

test('PLOTSETTINGS: 512 = kâğıt alanını en son çiz (688); kenar boşlukları grup 73 ile döner', () => {
  const s = pageSetupFromPlotSettings([[70, 688], [75, 16]], { paperSpace: true });
  assert.equal(s.paperspaceLast, true); assert.equal(s.plotLw, true); assert.equal(s.plotStyles, true);
  const f = Object.fromEntries(pageSetupToPlotSettings({ paperspaceLast: true }))[70];
  assert.ok(f & 512); assert.equal(f & 256, 0);
  // saat yönü tersi 90°: çizimin sol kenarı ortamın alt kenarıdır
  assert.deepEqual(marginsFromMedia([1, 2, 3, 4], 1), [2, 3, 4, 1]);
  for (let r = 0; r < 4; r++) assert.deepEqual(marginsToMedia(marginsFromMedia([1, 2, 3, 4], r), r), [1, 2, 3, 4]);
  const rot = pageSetupFromPlotSettings([[40, 5], [41, 17], [42, 6], [43, 18], [44, 210], [45, 297], [73, 1]]);
  assert.equal(rot.landscape, true); assert.deepEqual(rot.margins, [17, 6, 18, 5]);
  for (const o of [{ landscape: false }, { upsideDown: true }, { landscape: false, upsideDown: true }]) {
    const a = normalizePageSetup({ margins: [1, 2, 3, 4], ...o });
    assert.deepEqual(pageSetupFromPlotSettings(pageSetupToPlotSettings(a)).margins, [1, 2, 3, 4]);
  }
});

// ---------------------------------------------------------------- inceleme modu
test('inceleme modu: Ctrl+P ve menü öğeleri komut süzgecinden geçer; diyalog ve çizdirme doğrudan da açılmaz', async () => {
  const doc = new CadDocument(); doc.load(db(), 'a.dwg');
  const { log, host } = makeHost(doc);
  let stopped = 0;
  plot.onPlotKey({ ctrlKey: true, key: 'p', preventDefault() {}, stopImmediatePropagation() { stopped++; } });
  assert.deepEqual(log.runs, ['PLOT']); assert.equal(stopped, 1); assert.equal(log.dlgs.length, 1);
  const items = registry.menu.filter((m) => /PAGESETUP|PREVIEW/.test(m.label));
  assert.equal(items.length, 2);
  for (const it of items) it.run();
  assert.deepEqual(log.runs.slice(1), ['PAGESETUP', 'PREVIEW']);
  await tick(60);
  const n = log.dlgs.length;
  review.setActive(true, { quiet: true });
  try {
    const r = log.runs.length;
    plot.onPlotKey({ ctrlKey: true, key: 'p', preventDefault() {}, stopImmediatePropagation() {} });
    for (const it of items) it.run();
    assert.equal(log.runs.length, r, 'süzgeç komutları çalıştırmaz');
    assert.equal(await host.app.plotDialog(), null);
    assert.equal(await plot.pageSetupManager(), null);
    assert.equal(await plot.fullPreview(), null);
    assert.equal(await plot.runPlot({}, plot.plotContext()), false);
  } finally { review.setActive(false, { quiet: true }); }
  assert.equal(log.dlgs.length, n); assert.equal(log.saved.length, 0);
  for (const c of ['plotwinpick', 'limits']) assert.ok(REVIEW_DENY.includes(c), c);
});

// ---------------------------------------------------------------- "Pencere <"
test('"Pencere <": seçim ve Esc diyaloğu geri açar; başka komut / yeni çizim sonrası bayat durum kalmaz', async () => {
  const doc = new CadDocument(); doc.load(db(), 'a.dwg');
  const { log, dlg, editor, host } = makeHost(doc);
  const edit = () => plot.plotDialog(host, { mode: 'setup', setup: { paper: 'A1' }, title: 'Ayar1', onResult: (s) => { got = s; } });
  let got = null;
  edit(); dlg().f.button('Pencere <').click();
  assert.equal(dlg().open, false); assert.equal(editor.tool.name, 'plotwinpick');
  editor.tool.onPoint([10, 20]); editor.tool.onPoint([5, 60]);
  assert.equal(log.dlgs.length, 2); assert.equal(dlg().title, 'Ayar1');
  dlg().f.button('Tamam').click();
  assert.deepEqual(got.window, [5, 20, 10, 60]); assert.equal(got.area, 'window'); assert.equal(got.paper, 'A1');
  // Esc: sayfa ayarı diyaloğu geri gelir (AutoCAD); sonraki PLOT temizdir
  edit(); dlg().f.button('Pencere <').click(); editor.cancel(); await tick();
  assert.equal(log.dlgs.length, 4); assert.equal(dlg().title, 'Ayar1');
  dlg().f.button('İptal').click();
  host.app.plotDialog();
  assert.match(dlg().title, /^Yazdır \(PLOT\)/); assert.ok(dlg().f.button('Yazdır'));
  // başka komut başladı: diyalog açılmaz, sonraki PLOT temiz
  edit(); dlg().f.button('Pencere <').click();
  let n = log.dlgs.length;
  editor.run('LIMITS'); await tick();
  assert.equal(log.dlgs.length, n); editor.cancel();
  // yeni çizim yüklendi
  edit(); dlg().f.button('Pencere <').click(); n = log.dlgs.length;
  editor.cancel(); doc.load(db(), 'b.dwg'); await tick();
  assert.equal(log.dlgs.length, n);
  host.app.plotDialog();
  assert.match(dlg().title, /^Yazdır \(PLOT\)/);
});

test('adlandırılmış sayfa ayarı türü: eklenen ayar açık sekmenin türünü alır, düzenlenen ayar türünü korur', async () => {
  const doc = new CadDocument(); doc.load(db(), 'a.dwg');
  const { dlg, host } = makeHost(doc);
  setDocPageSetups(doc, { named: { PT: { paper: 'A2', area: 'extents', model: false } }, current: {} });
  host.app.plotDialog(); // model sekmesi: "Ekle…" iki tıklamalıdır (ad alanı açılır, sonra eklenir)
  dlg().f.button('Ekle…').click(); dlg().f.button('Ekle…').click();
  const added = Object.keys(doc._pageSetups.named).find((n) => n !== 'PT');
  assert.equal(doc._pageSetups.named[added].model, true);
  dlg().f.button('İptal').click();
  plot.pageSetupManager(host);
  const list = dlg().f.find((e) => e.tag === 'select');
  list.value = 'PT'; dlg().f.button('Değiştir…').click();
  dlg().f.button('Tamam').click(); await tick(60);
  assert.equal(doc._pageSetups.named.PT.model, false); assert.equal(doc._pageSetups.named.PT.paper, 'A2');
});

test('önizleme açılamazsa sayfa ayarı diyaloğuna aynı kiple dönülür', async () => {
  const doc = new CadDocument(); doc.load(db({ entities: [] }), 'bos.dwg');
  const { log, host } = makeHost(doc);
  await plot.fullPreview(host, normalizePageSetup({}), plot.plotContext(host), { mode: 'setup', title: 'Ayar2', onResult: null });
  assert.equal(log.dlgs.length, 1); assert.equal(log.dlgs[0].title, 'Ayar2');
  host.app.plotDialog(); // boş çizim: PLOT diyaloğu açılmaz, 'setup' kipi de kalmaz
  assert.equal(log.dlgs.length, 1);
});

// ---------------------------------------------------------------- -PLOT
function drive(answers, { layoutName = null, setup = {}, ctx = {} } = {}) {
  const steps = plotSteps(), st = initialState(setup, layoutName), keys = [];
  const c = { layoutName, layouts: ['P1'], devices: [{ id: 'pdf' }, { id: 'svg' }, { id: 'system' }, { id: 'printer:HP' }], styleTables: ['monochrome.ctb', 'acad.ctb'], pageSetups: [normalizePageSetup({ name: 'Kat A1', paper: 'A1' })], unitMm: 1, ...ctx };
  let i = nextStep(steps, st, 0);
  for (const a of answers) {
    assert.ok(i >= 0, `fazla yanıt: ${a}`);
    keys.push(steps[i].key);
    const r = Array.isArray(a) ? { type: 'point', p: a } : readInput(stepSpec(steps[i], st, c), a);
    const res = applyAnswer(steps[i], st, r, c);
    assert.ok(res.ok, `${steps[i].key}: ${a} → ${JSON.stringify(res)}`);
    i = nextStep(steps, st, i + 1);
  }
  return { st, keys, done: i < 0 };
}
test('-PLOT AutoCAD sırası: bilinen betik yanıt dizileri doğru istemlere gider', () => {
  // model + "DWG To PDF.pc3": gölgelemeden sonra dosya adı, kaydet, çizdir
  const m = drive(['Yes', 'Model', 'DWG To PDF.pc3', 'ISO full bleed A3 (420.00 x 297.00 MM)', 'Millimeters', 'Landscape', 'No', 'Window', [0, 0], [100, 50], 'Fit', 'Center', 'Yes', 'acad.ctb', 'Yes', 'As displayed', '"C:/cikti/kat 1.pdf"', 'No', 'Yes'].map((x) => (typeof x === 'string' && /^(Yes|No|Millimeters|Landscape|Window|Fit|Center|As displayed)$/.test(x) ? '_' + x : x)));
  assert.ok(m.done); assert.equal(m.st.setup.paper, 'A3'); assert.equal(m.st.setup.device, 'pdf'); assert.equal(m.st.file, 'C:/cikti/kat 1.pdf'); assert.equal(m.st.proceed, true); assert.equal(m.st.save, false);
  // pafta: kalınlık ölçeği, önce kâğıt alanı, gizle, dosya adı
  const p = drive(['_Yes', 'P1', 'pdf', 'A3', '_M', '_L', '_No', 'lAyout', '1:1', '0,0', '_Yes', '.', '_Yes', '_Yes', '_No', '_No', 'x', '_No', '_Yes'], { layoutName: 'P1' });
  assert.ok(p.done);
  assert.deepEqual(p.keys.slice(12), ['lw', 'lwScale', 'psFirst', 'hidePs', 'fileName', 'save', 'proceed']);
  assert.equal(p.st.setup.lwScale, true); assert.equal(p.st.setup.paperspaceLast, true); assert.equal(p.st.file, 'x.pdf');
  // kısa yol, yazıcı: sayfa ayarı adı, dosyaya yaz, kaydet
  const k = drive(['', '', 'kat a1', 'HP', '_No', '_Yes', '_Yes']);
  assert.ok(k.done); assert.deepEqual(k.keys, ['detailed', 'layout', 'pageSetup', 'device', 'toFile', 'save', 'proceed']);
  assert.equal(k.st.setup.paper, 'A1'); assert.equal(k.st.save, true); assert.equal(k.st.toFile, false);
  assert.deepEqual(drive(['', '', '', 'HP', '_Yes', 'plt1', '', '']).keys.slice(4, 6), ['toFile', 'fileName']);
  // "=" kâğıt birimi = çizim birimi (metre modelde 1=0.05 → 1:50); ":" gerçek ölçek
  const sc = (v) => drive(['_Yes', '', '', '', '', '', '', '', v], { ctx: { unitMm: 1000 } }).st.setup.scale;
  assert.ok(Math.abs(sc('1=0.05') - 50) < 1e-9); assert.equal(sc('1:50'), 50);
});

test('-PLOT dosya adı kaydetmeye ulaşır; masaüstünde yol köprüye gider; vazgeçilirse "hazır" denmez', async () => {
  const doc = new CadDocument(); doc.load(db(), 'a.dwg');
  const { log, host } = makeHost(doc);
  assert.equal(await plot.runPlot({}, plot.plotContext(host), host, { file: 'kat1.pdf' }), true);
  assert.equal(log.saved[0].name, 'kat1.pdf');
  let req = null;
  globalThis.window = { desktop: { isDesktop: true, saveFile: async (o) => { req = o; return null; } } };
  try {
    log.msgs.length = 0;
    assert.equal(await plot.runPlot({}, plot.plotContext(host), host, { file: 'C:\\cikti\\kat 1.pdf' }), false);
    assert.equal(req.path, 'C:\\cikti\\kat 1.pdf'); assert.equal(req.defaultName, 'kat 1.pdf');
    assert.ok(!log.msgs.some(([m]) => /hazır/.test(m)));
  } finally { delete globalThis.window; }
});

// ---------------------------------------------------------------- LIMITS
test('LIMITS: komut, geri al, .vcad gidiş-dönüşü; eksikse -PLOT / app.plotSetup.run da uyarır', async () => {
  const doc = new CadDocument(); doc.load(db(), 'a.dwg');
  const { log, host, editor } = makeHost(doc);
  assert.equal(drawingLimits(doc), null);
  await host.app.plotSetup.run(normalizePageSetup({ area: 'limits' }));
  assert.ok(log.msgs.some(([m]) => /LIMITS/.test(m)));
  editor.run('LIMITS'); editor.tool.onPoint([0, 0]); editor.tool.onPoint([200, 100]);
  assert.deepEqual(drawingLimits(doc), [0, 0, 200, 100]);
  doc.undo(); assert.equal(drawingLimits(doc), null);
  doc.redo(); assert.deepEqual(drawingLimits(doc), [0, 0, 200, 100]);
  const raw = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument(); d2.loadNative(raw, 'x.vcad');
  assert.deepEqual(drawingLimits(d2), [0, 0, 200, 100]);
  assert.equal(plotWindow(d2, normalizePageSetup({ area: 'limits' })).note, undefined);
});

// ---------------------------------------------------------------- DXF NoPlot (290)
test('DXF: grup 290 = 0 katman yazdırılmaz, 290 yoksa yazdırılır; LIMMIN / LIMMAX okunur (LibreDWG ile uçtan uca)', async () => {
  const src = new CadDocument();
  src.addLayer('NP', '#ff0000'); src.addLayer('ŞALT', '#ff0000');
  src.addEntities('x', [LINE('NP'), LINE('ŞALT', 80, 90)]);
  const txt = writeDxf2004(src).replace(/(AcDbLayerTableRecord\r?\n\s*2\r?\nNP\r?\n)/, '$1290\r\n0\r\n');
  const buf = new TextEncoder().encode(txt);
  const r = dxfNoPlotLayers(buf);
  assert.ok(r.names.has('NP')); assert.ok(!r.names.has('0'));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const out = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', buf.buffer);
  assert.ok(out.header.LIMMAX.x > out.header.LIMMIN.x);
  const doc = new CadDocument(); doc.load(out, 'a.dxf');
  assert.equal(doc.layers.get('NP').plot, false);
  assert.notEqual(doc.layers.get('0').plot, false); assert.notEqual(doc.layers.get('ŞALT').plot, false);
  const P = pdfOptions(doc, normalizePageSetup({ frame: false, titleBlock: false }), { unitMm: 1 });
  assert.equal(((await plotPage(P.doc, P.opts)).content.match(/ l S/g) || []).length, 1);
  assert.ok(drawingLimits(doc));
  // düzeltme uygulanmamış DXF verisinde (plotFlag hep 0) bayrağa güvenilmez
  doc.load(db({ layers: [{ name: '0', colorIndex: 7, plotFlag: 0 }] }), 'b.dxf');
  assert.notEqual(doc.layers.get('0').plot, false);
  assert.equal(dxfNoPlotLayers(new TextEncoder().encode('AutoCAD Binary DXF\r\n\u001a\0')), null);
  assert.equal(applyDxfPlotFlags(new Uint8Array(0), { layers: [{ name: 'A', plotFlag: 0 }] }).layers[0].plotFlag, 1);
});

// ---------------------------------------------------------------- SVG, sayı biçimi
test('SVG: denetim karakterli metin geçerli XML üretir; kalınlık çarpanı sıfıra yuvarlanmaz', async () => {
  const doc = new CadDocument();
  doc.addEntities('yazı', [{ type: 'TEXT', layer: '0', text: 'A\u0001B\u001fC', startPoint: { x: 10, y: 10 }, textHeight: 50, rotation: 0 }]);
  const svg = pageToSvg(await plotPage(doc, { window: [0, 0, 400, 200], paper: 'A3', landscape: true, scaleN: null, mono: true, lineMm: 0.18 }));
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(svg, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  assert.match(svg, />A B C</);
  assert.equal(plot.fmtFactor(0.02), '0,02'); assert.equal(plot.fmtMm(215.9), '215,9');
});
