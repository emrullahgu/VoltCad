// r5-plot: PUBLISH / tüm paftalar PDF'i paftanın kendi sayfa ayarıyla; kâğıt birimi INSUNITS'ten bağımsız.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { plotPdfMulti, plotPdf } from '../src/pdf.js';
import { pageSpec, publishJob } from '../src/plot/publish.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { normalizePageSetup, setCurrentPageSetup, layoutDefault } from '../src/plot/pagesetup.js';
import { pageXItems, pageFromRecord } from '../src/dxf/tableprops.js';
import { pageSetupToPlotSettings } from '../src/plot/pagesetup.js';
import { pdfOptions } from '../src/plot/plotcalc.js';
import { pageToSvg } from '../src/plot/svg.js';
import { plotPage } from '../src/pdf.js';
import { readPdf, streams, drawn, checkXref, len } from './fixtures/pdfread.mjs';

const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const S = (ops) => ops.filter((o) => o.op === 'S');
const L = (name, w, h) => ({ name, viewports: [], min: { x: 0, y: 0 }, max: { x: w, y: h }, ents: [line(10, 10, 110, 10, { colorIndex: 1 })] });
function mk(units, ...ls) {
  const d = new CadDocument(); d.units = units; d.addEntities('t', [line(0, 0, 50, 0)]);
  d.layouts = ls; const cache = new Map();
  d.paperDoc = (l) => { if (!cache.has(l)) { const p = new CadDocument(); p.units = units; p.addEntities('t', l.ents); cache.set(l, p); } return cache.get(l); };
  return d;
}
const sheet = (layout, setup = {}) => ({ id: 'x', layout, label: layout || 'Model', include: true, setup });
const run = async (d, sheets, options) => {
  const job = publishJob(sheets.map((s) => ({ sheet: s, doc: d, group: '' })), { options });
  const bytes = await plotPdfMulti(job.pages, 'x', { outline: job.outline });
  assert.equal(checkXref(bytes), null);
  return { job, pdf: await readPdf(bytes), ops: streams(bytes).map((c) => { try { return drawn(c); } catch { return []; } }).filter((o) => o.length) };
};

test('Metre birimli çizimde A3 pafta A3 olarak 1:1 yayınlanır (INSUNITS kâğıdı büyütmez)', async () => {
  const { pdf, ops } = await run(mk(6, L('P1', 420, 297)), [sheet('P1')]);
  near(pdf.pages[0].w, 420); near(pdf.pages[0].h, 297); near(len(S(ops[0])[0].pts[0]), 100, 0.001); near(S(ops[0])[0].pts[0][0][0], 10, 0.001);
});

test('A0\'dan büyük pafta küçültülmez: kendi boyutunda sayfa', async () => {
  const { pdf, ops } = await run(mk(4, L('U', 1800, 841)), [sheet('U')]);
  near(pdf.pages[0].w, 1800); near(pdf.pages[0].h, 841); near(len(S(ops[0])[0].pts[0]), 100, 0.001);
});

test('Kayıtlı sayfa ayarı PUBLISH\'te geçerli: kâğıt, ölçek, renk; listedeki seçim önceliklidir; kapatılabilir', async () => {
  const d = mk(4, L('A', 420, 297), L('B', 420, 297));
  setCurrentPageSetup(d, 'A', layoutDefault({ paper: 'A2', landscape: true, scale: 0.5, center: false, styleTable: '', lineMm: 0.4 }));
  let r = await run(d, [sheet('A', { mono: true }), sheet('B', { mono: true })]);
  assert.equal(r.pdf.pages.length, 2);
  near(r.pdf.pages[0].w, 594); near(len(S(r.ops[0])[0].pts[0]), 200, 0.001); near(S(r.ops[0])[0].w, 0.4, 0.001); assert.equal(S(r.ops[0])[0].stroke, '1 0 0');
  near(r.pdf.pages[1].w, 420); assert.equal(S(r.ops[1])[0].stroke, '0 0 0');
  // PLOT ile birebir aynı içerik
  const P = pdfOptions(d, normalizePageSetup(d._pageSetups.current.A), { layout: { name: 'A', limits: [0, 0, 420, 297], paperDoc: d.paperDoc(d.layouts[0]), viewports: [] }, modelDoc: d });
  const plot = drawn(streams((await plotPdf(P.doc, P.opts)).bytes)[0]);
  assert.deepEqual(S(plot)[0].pts, S(r.ops[0])[0].pts);
  r = await run(d, [sheet('A', { paper: 'A1', scale: 1 })]);
  near(r.pdf.pages[0].w, 841); near(len(S(r.ops[0])[0].pts[0]), 100, 0.001);
  r = await run(d, [sheet('A', { mono: true })], { pageSetups: false });
  near(r.pdf.pages[0].w, 420); assert.equal(S(r.ops[0])[0].stroke, '0 0 0');
});

test('İnç kâğıtlı pafta (11×8,5 in) mektup boyutunda; model sayfa ayarı', async () => {
  const d = mk(1, { ...L('ANSI A', 11, 8.5), ents: [line(1, 1, 2, 1)] });
  setCurrentPageSetup(d, 'ANSI A', layoutDefault({ paper: 'ANSI_A', units: 'in', landscape: true }));
  setCurrentPageSetup(d, null, normalizePageSetup({ paper: 'A4', landscape: false, scale: 1, frame: false, titleBlock: false, styleTable: '' }));
  const { pdf, ops } = await run(d, [sheet('ANSI A'), sheet(null)]);
  near(pdf.pages[0].w, 279.4, 0.05); near(len(S(ops[0])[0].pts[0]), 25.4, 0.001);
  near(pdf.pages[1].w, 210); near(len(S(ops[1])[0].pts[0]), 50 * 25.4, 0.01);
  assert.equal(pageSpec(sheet('yok'), d), null);
  assert.equal(layoutPage(d, d.layouts[0]).setup.paper, 'ANSI_A');
});

test('Yüklü olmayan stil tablosu bildirilir', () => {
  const d = mk(4, L('A', 420, 297)); setCurrentPageSetup(d, 'A', layoutDefault({ styleTable: 'firma.ctb' }));
  assert.deepEqual(publishJob([{ sheet: sheet('A'), doc: d }]).stylesMissing, ['firma.ctb']);
});

test('Saydamlık: PLOT varsayılanı kapalı (AutoCAD), açıkken PDF ve önizlemede; ayar dosyada taşınır', async () => {
  const d = mk(4); d.addEntities('t', [line(0, 9, 50, 9, { transparency: 0x02000000 | 127 })]);
  const go = (transparency) => pdfOptions(d, normalizePageSetup({ paper: 'A4', scale: 1, transparency }), { unitMm: 1 });
  assert.doesNotMatch(streams((await plotPdf(d, go(false).opts)).bytes)[0], / gs/);
  assert.match(streams((await plotPdf(d, go(true).opts)).bytes)[0], /\/GA50 gs/);
  assert.match(pageToSvg(await plotPage(d, go(true).opts)), /opacity="0\.5"/);
  const s = normalizePageSetup({ transparency: true, pdfLayers: false });
  const js = pageXItems(s).slice(1).map((x) => x[1]).join('');
  const pairs = Object.entries(pageSetupToPlotSettings(s));
  const b = pageFromRecord({ pairs, x: js }, { isModel: true });
  assert.equal(b.transparency, true); assert.equal(b.pdfLayers, false);
  assert.equal(pageFromRecord({ pairs, x: '{"f":1}' }, {}).pdfLayers, true);
});
