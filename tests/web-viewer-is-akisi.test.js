// Web görüntüleyici: AutoCAD iş akışları komut satırından uçtan uca (paftada ölçüm, büyük koordinat, yazdır / bul / pafta komutları).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { Editor, fmt, COMMANDS } from '../src/editor.js';
import { entityInfo } from '../src/modify2.js';
import { spaceUnits, viewportSpan } from '../src/spaceunits.js';
import { fmtNum } from '../src/prompt.js';
import { setLang, addCatalog, numLocale } from '../src/i18n.js';
import { setCurrentPageSetup, layoutDefault } from '../src/plot/pagesetup.js';
import { areaText } from '../src/units.js';
import { measureGeomTool } from '../src/ext/geomtools.js';
import { viewerCommand, installViewerCommands } from '../src/viewer/commands.js';
import { createPdfOpener, validPages } from '../src/viewer/pdfopen.js';
import { parsePageRange } from '../src/pdfimport2.js';
import { viewPdfJob } from '../src/ext/reviewprint.js';
import { printViewer } from '../src/viewer/print.js';

const line = (x1, y1, x2, y2, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
/** 1:50 pencere: kâğıtta (100,100) merkezli 100×80 mm, modelde (2000,1000) merkezli; units: INSUNITS */
function mk({ units = 4, k = 50, ents = [line(0, 0, 4000, 2000)], view = {}, limits = [0, 0, 420, 297] } = {}) {
  const doc = new CadDocument();
  doc.load({ header: { INSUNITS: units }, layers: [{ name: '0' }, { name: 'GIZLI', off: true }], blocks: [], entities: ents }, 'a.dxf');
  const vp = { viewportCenter: { x: 100, y: 100 }, displayCenter: { x: 2000, y: 1000 }, width: 100, height: 80, viewHeight: 80 * k, ...view };
  doc.layouts = [{ name: 'Zemin Kat', entities: [], viewports: [vp] }, { name: 'ÇATI', entities: [], viewports: [] }];
  const r = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 4, cx: 100, cy: 100 }, W: 800, H: 600, layout: null,
    viewRect: () => [0, 0, 420, 297], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const msgs = [], errs = [], calls = [];
  const app = { renderer: r, doc, inLayout: false, layoutIndex: -1, message: (m, e) => (e ? errs : msgs).push(m), prompt() {}, onTool() {}, showTab: (n) => calls.push('tab:' + n),
    setLayout(i) { calls.push('layout:' + i); app.inLayout = i >= 0; app.layoutIndex = i; r.layout = i < 0 ? null : { paperDoc: doc.paperDoc(doc.layouts[i]), viewports: doc.layouts[i].viewports, limits }; } };
  const ed = new Editor(app);
  return { H: { app, editor: ed, renderer: r, modelDoc: doc, toast: (m) => errs.push(m) }, doc, app, ed, msgs, errs, calls };
}
const type = (ed, ...s) => { for (const x of s) ed.input(x); };

test('sayılar üstel yazılmaz: ülke koordinatı, 1 km üstü mesafe ve mm² alan son basamağına kadar okunur', () => {
  assert.equal(fmtNum(4415234.567), '4.415.234,567'); // istemdeki varsayılan değer
  assert.equal(fmtNum(-0.00001), '0');
  const { ed, msgs } = mk();
  ed.run('ID'); type(ed, '500123.4567,4415234.567');
  assert.equal(msgs.at(-1), 'X = 500.123,4567   Y = 4.415.234,567   Z = 0');
  ed.run('AREA'); type(ed, '0,0', '4321,0', '4321,3000', '0,3000', '');
  assert.equal(msgs.at(-1), 'Alan: 12.963.000 mm² (12,963 m²)  |  Çevre: 14.642 mm'); // 4321 · 3000; 2 · 7321
  ed.run('DIST'); type(ed, '0,0', '3000000,4000000.5');
  assert.match(msgs.at(-1), /^Mesafe: 5\.000\.000,4 mm/);
  ed.run('AREA'); type(ed, '0,0', '2000000,0', '2000000,1000000', '0,1000000', '');
  assert.match(msgs.at(-1), /\(2\.000\.000 m²\)/); // √(3e6² + 4000000,5²) = 5000000,400
});

test('LIST: yaylı kapalı polyline alanı ve çevresi büyük koordinatta da tam', () => {
  const v = [{ x: 500000, y: 4400000, bulge: 1 }, { x: 500010, y: 4400000, bulge: 1 }]; // çap 10 daire
  const s = entityInfo({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: v }, (x) => x.toFixed(4)).join('\n');
  assert.ok(s.includes((25 * Math.PI).toFixed(4)) && s.includes((10 * Math.PI).toFixed(4)), s);
});

test('paftada ölçüm: kâğıt birimi mm, aynı pencerede modeldeki uzunluk ve alan da verilir', () => {
  const { app, ed, msgs } = mk({ units: 6, k: 0.05 }); // metre çizimi, 1:50
  app.setLayout(0);
  assert.equal(ed.unitName(), 'mm', 'metre çizimindeki pafta metre değildir');
  ed.run('DIST'); type(ed, '80,100', '120,130'); // 50 mm kâğıt → 2,5 m
  assert.equal(msgs.at(-1), 'Mesafe: 50 mm  |  ΔX: 40  ΔY: 30  |  Açı: 36,87°  |  Modelde: 2,5 m');
  ed.run('AREA'); type(ed, '80,80', '120,80', '120,120', '80,120', ''); // 40×40 mm → 2×2 m
  assert.equal(msgs.at(-1), 'Alan: 1.600 mm²  |  Çevre: 160 mm  |  Modelde alan: 4 m²   çevre: 8 m');
  ed.tool = measureGeomTool(ed); ed.tool.onPoint([80, 100]); ed.tool.onPoint([120, 130]);
  assert.match(msgs.at(-1), /Mesafe: 50 mm .*Modelde: 2,5 m$/);
  ed.cancel(true);
  ed.run('DIST'); type(ed, '80,100', '300,100'); // pencerenin dışına çıkan ölçüm yalnız kâğıttadır
  assert.doesNotMatch(msgs.at(-1), /Modelde/);
  app.setLayout(-1);
  ed.run('DIST'); type(ed, '0,0', '3,4');
  assert.equal(msgs.at(-1), 'Mesafe: 5 m  |  ΔX: 3  ΔY: 4  |  Açı: 53,13°');
});

test('paftada ölçüm: birim PLOT ile aynı kuraldan (sayfa ayarı, sınırlar); plan olmayan, kapalı ve kırpılmış pencerede model değeri verilmez', () => {
  const inch = (d) => Object.assign(d.layouts[0], { min: { x: 0, y: 0 }, max: { x: 17, y: 11 }, viewports: [] });
  const a = mk({ units: 1 }); inch(a.doc); a.app.setLayout(0);
  assert.equal(a.ed.unitName(), 'in');
  const m = mk({ units: 4 }); inch(m.doc); setCurrentPageSetup(m.doc, 'Zemin Kat', layoutDefault({ units: 'in' })); m.app.setLayout(0);
  assert.equal(spaceUnits(m.ed.doc), 1, 'mm çizimde sayfa ayarı inç olan pafta');
  assert.equal(areaText(m.ed.doc, 2, spaceUnits(m.ed.doc)), '2 in²');
  setCurrentPageSetup(m.doc, 'Zemin Kat', layoutDefault({ units: 'mm' })); assert.equal(m.ed.unitName(), 'mm', 'sayfa ayarı değişince birim de değişir');
  a.ed.doc.addEntities('t', [line(0, 0, 420, 297)]); assert.equal(a.ed.unitName(), 'mm', 'içerik mm kâğıt boyunda');
  const none = mk({ units: 0 }); none.app.setLayout(0); assert.equal(none.ed.unitName(), 'mm', 'birimsiz çizimin paftası');
  const P = [[100, 100], [110, 100]], span = (view) => { const b = mk({ view }); b.app.setLayout(0); return viewportSpan(b.ed, P); };
  assert.equal(span({}).k, 50); assert.equal(span({ twistAngle: 30 }).k, 50);
  assert.equal(span({ viewDirection: { x: 1, y: 1, z: 1 } }), null);
  assert.equal(span({ off: true }), null, 'kapalı pencere');
  const tri = mk({ view: { clipUid: 'T' } }); tri.doc.layouts[0].entities = [{ type: 'LWPOLYLINE', layer: '0', uid: 'T', flag: 1, vertices: [{ x: 50, y: 60 }, { x: 105, y: 60 }, { x: 105, y: 140 }, { x: 50, y: 140 }] }]; tri.app.setLayout(0);
  assert.equal(viewportSpan(tri.ed, P), null, 'kırpma sınırının dışı'); assert.equal(viewportSpan(tri.ed, [[60, 100], [100, 100]]).k, 50);
  assert.equal(span({ viewHeight: 0 }), null); assert.equal(span({ viewHeight: undefined }), null);
});

test('paftada AREA nesne, önceden seçim ve MEASUREGEOM aynı birimi ve model değerini verir; alanı olmayan nesne sayılır', () => {
  const { doc, app, ed, msgs } = mk({ units: 6, k: 0.05 });
  const sq = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[80, 80], [120, 80], [120, 120], [80, 120]].map(([x, y]) => ({ x, y })) };
  doc.layouts[0].entities = [sq, line(0, 0, 10, 0)];
  app.setLayout(0);
  const [id, id2] = ed.doc.order, want = /Alan: 1\.600 mm².*Modelde alan: 4 m²   çevre: 8 m/;
  ed.hitTest = () => id;
  ed.run('AREA'); type(ed, 'N'); ed.tool.onPoint([80, 100]);
  assert.match(msgs.at(-1), want);
  ed.tool = measureGeomTool(ed); ed.tool.onValue('L'); ed.tool.onValue('N'); ed.tool.onPoint([80, 100]);
  assert.match(msgs.at(-1), want); ed.cancel(true);
  ed.sel.add(id); ed.sel.add(id2); ed.run('AREA');
  assert.match(msgs.at(-1), want); assert.match(msgs.at(-1), /Alanı olmayan nesne: 1 \(katılmadı\)/);
});

test('istemdeki varsayılan sayı arayüz dilinin ondalık ayırıcısıyla yazılır', () => {
  addCatalog('en', { x: 'x' });
  try { setLang('en', { persist: false }); assert.equal(numLocale().slice(0, 2), 'en'); assert.equal(fmtNum(1234.5), '1,234.5'); } finally { setLang('tr', { persist: false }); }
  assert.equal(fmtNum(2.5), '2,5'); assert.equal(fmtNum(''), '—');
});

test('komut satırı: PLOT / PUBLISH / FIND / HELP / REGEN / MODEL / LAYOUT görüntüleyen karşılığını çalıştırır; düzenleme komutu eşlenmez', () => {
  for (const [c, id] of [['plot', 'print'], ['_PLOT', 'print'], ['PRINT', 'print'], ['YAZDIR', 'print'], ['PUBLISH', 'printall'], ['FIND', 'find'], ['BUL', 'find'], ['?', 'help'], ['HELP', 'help'],
    ['RE', 'regen'], ['REGENALL', 'regen'], ['MODEL', 'model'], ['LAYOUT', 'layout'], ['LO', 'layout']]) assert.equal(viewerCommand(c), id, c);
  for (const c of [...Object.keys(COMMANDS), 'LAYOUTNEW', 'PAGESETUP', 'QSAVE', 'toString', '']) if (COMMANDS[c] !== 'plot') assert.equal(viewerCommand(c), null, c);
  assert.equal(viewerCommand('YZ', { YZ: 'PLOT' }), 'print', 'kullanıcı takma adı');

  const { H, ed, errs, calls } = mk(), old = { ...registry.actions };
  registry.actions.reviewprint = () => calls.push('print'); registry.actions.reviewpublish = () => calls.push('printall');
  try {
    installViewerCommands(H);
    ed.run('PLOT'); ed.run('PUBLISH'); ed.run('FIND');
    ed.run('LAYOUT'); type(ed, 'olmayan');
    assert.match(errs.at(-1), /Pafta bulunamadı: olmayan$/);
    type(ed, 'çatı'); ed.run('LAYOUT'); type(ed, 'zemin kat'); ed.run('MODEL'); ed.run('MODEL');
    assert.deepEqual(calls, ['print', 'printall', 'tab:find', 'layout:1', 'layout:0', 'layout:-1']);
  } finally { registry.actions.reviewprint = old.reviewprint; registry.actions.reviewpublish = old.reviewpublish; }
});

test('REVIEWPUBLISH: dolu ama paftasız çizimde "çizim yok" değil "pafta yok" denir', () => {
  const { H, doc, errs } = mk(); doc.layouts = [];
  assert.equal(printViewer(H, true), false);
  assert.match(errs.at(-1), /^Çizimde pafta yok$/);
});

test('PDF açma: olmayan ya da anlamsız sayfa sessizce 1. sayfa olmaz; boş alan 1. sayfadır', async () => {
  for (const [v, n, ok] of [['1', 5, true], ['', 5, true], ['1-3, 5', 5, true], ['3-', 5, true], ['-2', 5, true], ['*', 5, true], ['tümü', 5, true], ['1 3', 5, true], ['99', 5, false], ['0', 5, false], ['3,99', 5, false], ['7-9', 5, false], ['abc', 5, false], ['-', 5, false], [',', 5, false]]) assert.equal(validPages(v, n), ok, v);
  assert.deepEqual(parsePageRange('1 - 3', 5), [1, 2, 3], 'boşluklu aralık tüm sayfalar değildir');
  const toasts = [], doc = new CadDocument(); doc.load({ header: {}, layers: [], blocks: [], entities: [line(0, 0, 1, 1)] }, 'eski.dxf');
  const engine = { loadPdfjs: async () => ({}), openPdf: async () => ({}), inspectPdf: async () => ({ pages: 5 }), importPdfDoc: () => assert.fail('sayfa çözümlenmemeli'), closePdf: async () => {} };
  const open = createPdfOpener({ hostFn: () => ({ modelDoc: doc, toast: (m) => toasts.push(m) }), engine, ask: async () => '99' });
  assert.equal(await open('a.pdf', new ArrayBuffer(1), {}), false);
  assert.equal(toasts.at(-1), 'Geçersiz sayfa: 99 (1–5)');
  assert.equal(doc.name, 'eski.dxf', 'açık çizim yerinde kalır'); assert.equal(doc.items.size, 1);
});

test('REVIEWPDF: mm çizimde sayfa ayarı inç olan 17×11 pafta gerçek boyunda basılır (17 mm sanılmaz)', async () => {
  const { registry: reg, setHost } = await import('../src/ext-api.js');
  const { doc, app, H } = mk({ units: 4 });
  Object.assign(doc.layouts[0], { min: { x: 0, y: 0 }, max: { x: 17, y: 11 }, viewports: [], entities: [line(0, 0, 17, 11)] });
  setCurrentPageSetup(doc, 'Zemin Kat', layoutDefault({ units: 'in' })); app.setLayout(0);
  Object.assign(H.renderer.layout, { name: 'Zemin Kat', limits: [0, 0, 17, 11] });
  const out = [], toasts = [];
  setHost({ ...H, toast: (m) => toasts.push(m), saveBlob: async (n, b) => out.push([n, new TextDecoder('latin1').decode(await b.arrayBuffer())]) });
  await reg.actions.reviewpdf();
  assert.match(out[0]?.[0] || String(toasts), /_A2.pdf$/); // 431,8 × 279,4 mm, A3'ten (420) geniş: en küçük ISO kâğıt A2
  assert.match(out[0][1], /MediaBox\s*\[\s*0 0 168[34]/);
  assert.equal(viewPdfJob({ inLayout: true, layout: { limits: [0, 0, 17, 11] }, unitMm: 1, paperMm: 25.4 }).scaleText, '1:1');
});
