// D6 pafta denetimi: PLOT (pdfOptions) ve PUBLISH (publishJob) aynı ayarlardan çizilir, PDF akışı okunur.
import assert from 'node:assert/strict';
import { CadDocument } from '../../src/document.js';
import { plotPage, plotPdfMulti } from '../../src/pdf.js';
import { pdfOptions } from '../../src/plot/plotcalc.js';
import { publishJob } from '../../src/plot/publish.js';
import { normalizePageSetup } from '../../src/plot/pagesetup.js';
import { drawn, streams } from './pdfread.mjs';

export const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
export const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
export const model = (ents = [], units = 4) => { const d = new CadDocument(); d.units = units; d.addEntities('t', ents); return d; };
/** Tek paftalı çizim: W × H kâğıt birimi */
export const sheet = (W, H, entities = [], { ents = [], viewports = [], units = 4 } = {}) => {
  const d = model(ents, units);
  d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: W, y: H }, entities, viewports }];
  return d;
};
export const layCtx = (d) => { const L = d.layouts[0]; return { layout: { name: L.name, limits: [L.min.x, L.min.y, L.max.x, L.max.y], paperDoc: d.paperDoc(L), viewports: L.viewports }, modelDoc: d }; };
/** PLOT: ayar → çizilen yollar */
export async function plotOps(d, setup, ctx = {}) {
  const P = pdfOptions(d, normalizePageSetup(setup), { unitMm: 1, ...ctx });
  const pg = await plotPage(P.doc, P.opts);
  return { P, pg, ops: drawn(pg.content), S: drawn(pg.content).filter((o) => o.op === 'S') };
}
/** PUBLISH: tek sayfa → çizilen yollar */
export async function pubOps(d, layout, { setup = {}, options = {}, ...o } = {}) {
  const job = publishJob([{ sheet: { id: 'x', layout, label: layout || 'Model', include: true, setup }, doc: d, group: '', ...(o.entry || {}) }], { options, ...o });
  const bytes = await plotPdfMulti(job.pages, 'x', {}), ops = drawn(streams(bytes)[0]);
  return { job, bytes, ops, S: ops.filter((q) => q.op === 'S') };
}
