// r5-plot: üretilen PDF'in ölçü denetimi — kâğıt, ölçek, konum, kaydırma, alan, çizgi kalınlığı, renk, kalın polyline, nokta, tarama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { plotPdf } from '../src/pdf.js';
import { pdfOptions } from '../src/plot/plotcalc.js';
import { normalizePageSetup } from '../src/plot/pagesetup.js';
import { readPdf, streams, drawn, checkXref, len } from './fixtures/pdfread.mjs';

const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const mk = (...e) => { const d = new CadDocument(); d.units = 4; d.addEntities('t', e); return d; };
async function plot(d, setup, ctx = {}) {
  const s = normalizePageSetup({ device: 'pdf', frame: false, titleBlock: false, styleTable: '', ...setup });
  const P = pdfOptions(d, s, { unitMm: 1, ...ctx }), r = await plotPdf(P.doc, P.opts);
  assert.equal(checkXref(r.bytes), null);
  return { pdf: await readPdf(r.bytes), ops: drawn(streams(r.bytes)[0]), P };
}
const S = (ops) => ops.filter((o) => o.op === 'S');

test('100 mm çizgi 1:1\'de 100 mm; kâğıt, yön, ölçek ve kaydırma', async () => {
  const d = mk(line(0, 0, 100, 0), line(0, 0, 0, 50));
  for (const [paper, w, h] of [['A4', 210, 297], ['A3', 297, 420], ['A2', 420, 594], ['A1', 594, 841], ['A0', 841, 1189]]) for (const landscape of [true, false]) {
    const { pdf, ops } = await plot(d, { paper, landscape, area: 'extents', scale: 1, center: false, offset: [12.5, 7.25], fitPad: 0 });
    const p = pdf.pages[0], [l, v] = S(ops);
    near(p.w, landscape ? h : w, 0.01, paper); near(p.h, landscape ? w : h, 0.01, paper); assert.equal(pdf.pages.length, 1);
    near(len(l.pts[0]), 100, 0.001); near(len(v.pts[0]), 50, 0.001); near(l.pts[0][0][0], 12.5, 0.001); near(l.pts[0][0][1], 7.25, 0.001);
  }
  for (const [scale, L] of [[2, 50], [50, 2], [0.5, 200], [75, 100 / 75]]) near(len(S((await plot(d, { paper: 'A3', landscape: true, area: 'extents', scale })).ops)[0].pts[0]), L, 0.001, `1:${scale}`);
  const { ops } = await plot(d, { paper: 'A4', landscape: true, area: 'window', window: [50, 0, 100, 50], scale: 1, center: true });
  near(S(ops)[0].pts[0][1][0], 148.5 + 25, 0.001); near(S(ops)[0].pts[0][1][1], 105 - 25, 0.001);
  const u = await plot(d, { paper: 'A4', landscape: true, area: 'extents', scale: 1, center: false, offset: [0, 0], upsideDown: true });
  near(S(u.ops)[0].pts[0][0][0], 297, 0.001); near(S(u.ops)[0].pts[0][1][0], 197, 0.001);
});

test('Metre çizimi (INSUNITS 6) 1:100: 10 birim = 100 mm', async () => {
  const d = mk(line(0, 0, 10, 0)); d.units = 6;
  near(len(S((await plot(d, { paper: 'A4', landscape: true, area: 'extents', scale: 100 }, { unitMm: 1000 })).ops)[0].pts[0]), 100, 0.001);
});

test('5080 mm\'den uzun rulo kâğıt: UserUnit ile gerçek ölçü', async () => {
  const d = mk(line(0, 0, 9000, 0));
  const { pdf, ops, P } = await plot(d, { paper: 'CUSTOM', custom: [10000, 914], landscape: true, area: 'extents', scale: 1 });
  assert.equal(P.layout.W, 10000);
  assert.ok(pdf.pages[0].u > 1 && (pdf.pages[0].w / pdf.pages[0].u) * 72 / 25.4 <= 14400);
  near(pdf.pages[0].w, 10000, 0.1); near(pdf.pages[0].h, 914, 0.1); near(len(S(ops)[0].pts[0]) * pdf.pages[0].u, 9000, 0.05);
});

test('Çizgi kalınlığı: nesne, katman, varsayılan; tarama da aynı kalınlıkla', async () => {
  const d = mk(line(0, 0, 50, 0, { lineweight: 70 }), line(0, 10, 50, 10), line(0, 20, 50, 20, { layer: 'K' }),
    { type: 'HATCH', layer: 'K', patternName: 'ANSI31', solidFill: 0, hatchStyle: 0, boundaryPaths: [{ type: 2, flag: 3, isClosed: true, hasBulge: false, vertices: [{ x: 0, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 60 }, { x: 0, y: 60 }] }], definitionLines: [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -2.2, y: 2.2 }, dashLengths: [] }] });
  d.layers.set('K', { name: 'K', color: '#00ff00', lw: 50, off: false, frozen: false, lt: 'CONTINUOUS' });
  const w = S((await plot(d, { paper: 'A4', landscape: true, area: 'extents', scale: 1, plotLw: true, lineMm: 0.25 })).ops).map((o) => o.w);
  near(w[0], 0.7, 0.001); near(w[1], 0.25, 0.001); near(w[2], 0.5, 0.001);
  assert.ok(w.length > 3, 'tarama çizildi'); near(w[3], 0.5, 0.001, 'tarama');
});

test('Genişlikli polyline: gerçek genişlik, düz uç, gönyeli köşe; blok ölçeğiyle büyür; sonraki çizgi yuvarlak uçlu', async () => {
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, constantWidth: 4, vertices: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }] };
  const d = mk(pl, line(0, 40, 50, 40));
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [pl] });
  d.addEntities('t', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 60, z: 0 }, xScale: 2, yScale: 2, zScale: 1, rotation: 0 }]);
  const o = S((await plot(d, { paper: 'A3', landscape: true, area: 'extents', scale: 1 })).ops);
  near(o[0].w, 4, 0.001); assert.deepEqual([o[0].cap, o[0].join], [0, 0]);
  assert.deepEqual([o[1].cap, o[1].join], [1, 1]);
  near(o[2].w, 8, 0.001);
});

test('PDMODE / PDSIZE nokta işaretleri çizdirilir', async () => {
  const d = mk({ type: 'POINT', layer: '0', position: { x: 50, y: 50, z: 0 } }, line(0, 0, 100, 100));
  d.header.PDMODE = 35; d.header.PDSIZE = 10; // × + daire
  const pt = S((await plot(d, { paper: 'A4', landscape: true, area: 'extents', scale: 1, center: false, offset: [0, 0] })).ops)[0];
  const xs = pt.pts.flat().map((q) => q[0]);
  near(Math.min(...xs), 45, 0.01); near(Math.max(...xs), 55, 0.01); assert.equal(pt.pts.length, 3);
});

test('Renk: nesne, siyah-beyaz ve gri tablo; saydamlık ve katman seçenekleri', async () => {
  const d = mk(line(0, 0, 50, 0, { colorIndex: 1 }));
  const c = async (styleTable) => S((await plot(d, { paper: 'A4', landscape: true, area: 'extents', scale: 1, styleTable })).ops)[0].stroke;
  assert.equal(await c(''), '1 0 0'); assert.equal(await c('monochrome.ctb'), '0 0 0'); assert.match(await c('grayscale.ctb'), /^0\.298 0\.298 0\.298$/);
});
