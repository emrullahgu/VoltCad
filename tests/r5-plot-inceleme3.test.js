// r5-plot üçüncü inceleme: komut katmanından uçtan uca — kayıtlı ayarı olmayan paftanın kâğıdı, tabloda olmayan Defpoints, desteklenmeyen görünüm alanı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/plot.js';
import { currentPageSetup, normalizePageSetup, setCurrentPageSetup, layoutDefault, pageSetupToPlotSettings, pageSetupFromPlotSettings } from '../src/plot/pagesetup.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { readPdf, streams, drawn } from './fixtures/pdfread.mjs';
import { openDxf, full } from './fixtures/u2-10a.mjs';

const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const sheet = (W, H, entities = [], viewports = [], units = 4) => {
  const d = new CadDocument(); d.units = units; d.addEntities('t', [line(0, 0, 100, 0)]);
  d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: W, y: H }, entities, viewports }];
  return d;
};
/** Paftadayken gerçek Editor ile komut: yanıtlar sırayla verilir ('' = Enter) */
async function run(d, cmd, answers) {
  const msgs = [], saved = [], L = d.layouts[0];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 50, 50], toScreen: (x, y) => [x, -y], toWorld: (x, y) => [x, -y], request() {}, requestOverlay() {},
    layout: { name: 'P', limits: [L.min.x, L.min.y, L.max.x, L.max.y], paperDoc: d.paperDoc(L), viewports: L.viewports } };
  const app = { renderer, doc: d, fileName: 'a.dwg', inLayout: true, message: (m) => msgs.push(m), prompt() {}, onTool() {}, showText: () => true };
  const ed = new Editor(app);
  setHost({ app, editor: ed, modelDoc: d, doc: d, renderer, unitMm: () => 1, saveBlob: async (n, b) => { saved.push(new Uint8Array(await b.arrayBuffer())); return n; } });
  ed.run(cmd);
  for (const a of answers) if (a === '') ed.tool.finish(); else ed.input(a);
  for (let i = 0; i < 400 && !msgs.some((m) => /hazır|başarısız|iptal/.test(m)); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(saved.length, 1, msgs.join(' / '));
  return { msgs, page: (await readPdf(saved[0])).pages[0], ops: drawn(streams(saved[0])[0]) };
}

test('Kayıtlı sayfa ayarı olmayan pafta -PLOT\'ta kendi kâğıdına 1:1 basılır (A1 pafta A3\'e kırpılmaz)', async () => {
  for (const [W, H, id] of [[841, 594, 'A1'], [210, 297, 'A4'], [1500, 600, 'CUSTOM'], [707, 500, 'B2']]) {
    const d = sheet(W, H, [line(10, 10, W - 10, H - 10)]);
    assert.equal(currentPageSetup(d, 'P').paper, id);
    const { page, ops } = await run(d, '-PLOT', ['', '', '', '', '', '', '']);
    near(page.w, W, 0.02, id); near(page.h, H);
    const [a, b] = ops[0].pts[0]; near(a[0], 10); near(a[1], 10); near(b[0], W - 10); near(b[1], H - 10);
  }
  const d = sheet(841, 594); setCurrentPageSetup(d, 'P', layoutDefault({ paper: 'A4' }));
  assert.equal(currentPageSetup(d, 'P').paper, 'A4', 'kayıtlı ayar değişmez');
});

test('İnç kâğıtlı 11 × 8,5 pafta: PLOT ve PUBLISH aynı mektup sayfası', async () => {
  const d = sheet(11, 8.5, [line(1, 1, 2, 1)], [], 1);
  const s = currentPageSetup(d, 'P'); assert.deepEqual([s.paper, s.units, s.landscape], ['ANSI_A', 'in', true]);
  const { page, ops } = await run(d, '-PLOT', ['', '', '', '', '', '', '']);
  near(page.w, 279.4); near(page.h, 215.9); near(ops[0].pts[0][0][0], 25.4); near(ops[0].pts[0][1][0], 50.8);
  const P = layoutPage(d, d.layouts[0]).opts; assert.deepEqual([P.paper, P.scaleN, P.paperSize.map((v) => +v.toFixed(1))], ['ANSI_A', 1, [215.9, 279.4]]);
});

test('Defpoints katman tablosunda olmasa da pencere çerçevesi basılmaz', async () => {
  const vp = { type: 'VIEWPORT', layer: 'Defpoints', status: 2, viewportId: 2, statusBitFlags: 0, viewportCenter: { x: 200, y: 150 }, width: 200, height: 100, displayCenter: { x: 50, y: 0 }, viewHeight: 100 };
  const d = sheet(420, 297, [], [vp]); assert.equal(d.layers.has('Defpoints'), false);
  const { ops } = await run(d, '-PLOT', ['', '', '', '', '', '', '']);
  assert.equal(ops.length, 1); near(ops[0].pts[0][1][0] - ops[0].pts[0][0][0], 100);
});

test('Dosyadan gelen "görünüm" alanı sessizce başka alanla değiştirilmez: uyarılır', async () => {
  const d = sheet(420, 297, [line(0, 0, 40, 0)]);
  setCurrentPageSetup(d, 'P', normalizePageSetup({ ...layoutDefault(), area: 'view', view: 'KAT1' }));
  const { msgs } = await run(d, '-PLOT', ['', '', '', '', '', '', '']);
  assert.ok(msgs.some((m) => /KAT1/.test(m) && /görünüm/.test(m)), msgs.join(' / '));
});

test('AutoCAD dosyasından okunan sayfa ayarında "Varsayılan" kalınlıktaki nesne 0,25 mm basılır; VoltCAD ayarının kalınlığı dosyada korunur', async () => {
  const g = pageSetupToPlotSettings(layoutDefault({ lineMm: 0.4 }), { paperSpace: true });
  const s = pageSetupFromPlotSettings(g, { paperSpace: true }); assert.equal(s.lineMm, 0.25);
  const d = sheet(420, 297, [line(0, 0, 40, 0), line(0, 9, 40, 9, { lineweight: 50 })]); setCurrentPageSetup(d, 'P', s);
  const { ops } = await run(d, '-PLOT', ['', '', '', '', '', '', '']);
  near(ops[0].w, 0.25, 0.001); near(ops[1].w, 0.5, 0.001);
  setCurrentPageSetup(d, 'P', layoutDefault({ lineMm: 0.4 }));
  assert.equal(openDxf(full(d))._pageSetups.current.P.lineMm, 0.4);
});

test('Kayıtsız paftanın kâğıdı: pafta belgesi kurulmaz, unutulmuş inç sınırlı mm pafta mm kalır, kâğıttan 0,5 mm büyük pafta kırpılmaz', () => {
  const d = sheet(841, 594); currentPageSetup(d, 'P'); assert.equal(d.layouts[0]._doc, undefined);
  const e = sheet(12, 9, [line(0, 0, 420, 297)], [], 1), s = currentPageSetup(e, 'P'); assert.deepEqual([s.units, s.paper], ['mm', 'A3']);
  const b = sheet(420.8, 297); assert.equal(currentPageSetup(b, 'P').paper, 'A2');
  const P = layoutPage(b, b.layouts[0]).opts; assert.deepEqual([P.paper, P.scaleN], ['A2', 1]);
});

test('Defpoints katmanındaki kâğıt nesnesi basılmaz', async () => {
  const d = sheet(420, 297, [line(5, 5, 50, 5, { layer: 'Defpoints' }), line(5, 9, 50, 9)]);
  const { ops } = await run(d, '-PLOT', ['', '', '', '', '', '', '']); assert.equal(ops.length, 1);
});
