// PLOT ile PUBLISH aynı paftayı aynı kâğıda, aynı yere basar; dışarı taşan nesne ikisini de kaydırmaz.
import './_env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { currentPageSetup } from '../src/plot/pagesetup.js';
import { pdfOptions, layoutLimitsOf } from '../src/plot/plotcalc.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { plotPage } from '../src/pdf.js';

const lineOn = async ({ doc, opts }) => {
  const p = await plotPage(doc, opts), m = /([\d.-]+) ([\d.-]+) m ([\d.-]+) ([\d.-]+) l S/.exec(p.content);
  return [p.w ?? p.W, p.h ?? p.H, ...m.slice(1)].map((v) => +(v * 25.4 / 72).toFixed(1));
};
async function both(lim, [x0, y0, x1, y1]) {
  const d = new CadDocument();
  d.layouts.push({ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: lim[0], y: lim[1] }, viewports: [], entities: [{ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } }] });
  const L = d.layouts[0], pd = d.paperDoc(L), limits = layoutLimitsOf(L, pd), s = currentPageSetup(d, 'P');
  const P = pdfOptions(d, s, { layout: { name: 'P', limits, paperDoc: pd, viewports: [] }, modelDoc: d });
  const plot = await lineOn(P), pub = await lineOn(layoutPage(d, L));
  assert.deepEqual(plot, pub, `${lim} ${x1}×${y1}`);
  return { plot, warnings: P.layout.warnings };
}
test('PLOT ve PUBLISH aynı kâğıdı ve yeri verir', async () => {
  assert.deepEqual((await both([420, 297], [1, 1, 419, 296])).plot, [420, 297, 1, 1, 419, 296]);
  assert.deepEqual((await both([210, 297], [1, 1, 209, 296])).plot, [210, 297, 1, 1, 209, 296]);
  await both([300, 200], [1, 1, 299, 199]);
});
test('kâğıdın dışına taşan nesne paftayı kaydırmaz ve kâğıdı büyütmez; kesildiği uyarılır', async () => {
  const r = await both([420, 297], [1, 1, 500, 290]);
  assert.deepEqual(r.plot, [420, 297, 1, 1, 500, 290]); assert.ok(r.warnings.includes('clipped'));
  assert.deepEqual((await both([420, 297], [-20, 1, 400, 296])).plot, [420, 297, -20, 1, 400, 296]);
});
