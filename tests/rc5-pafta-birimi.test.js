// Sınırları güncellenmemiş pafta (inç çizim, 12 × 9 sınır, 420 × 297 mm içerik, kayıtlı sayfa ayarı yok): pencere ölçeği
// yazıları, alanlar, ön denetim ve ekrandaki ek açıklama ölçeği yayınlanan sayfayla (layoutPage) aynı olmalı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import '../src/ext/paper.js';
import { defsFor } from '../src/props/registry.js';
import { layoutPage, layoutPageUnitMm } from '../src/plot/layoutpage.js';
import { setCurrentPageSetup, layoutDefault } from '../src/plot/pagesetup.js';
import { contextFor } from '../src/fields.js';
import { runPrecheck } from '../src/precheck.js';
import { drawMaxView } from '../src/layout/vpdraw.js';

const near = (a, b, m) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.abs(b), `${m}: ${a} ≈ ${b}`);
const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const note = { type: 'TEXT', layer: '0', text: 'A', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 1, _anno: { paper: { h: 2.5 }, scales: ['1:50'], k: 1 } };
/** w × h içerikli pafta; pencere gerçekte 1:50 (u: kâğıt biriminin mm karşılığı) */
function sheet(w, h, u, { max = { x: 12, y: 9 }, setup = null } = {}) {
  const d = new CadDocument(); d.units = 1;
  d.addEntities('t', [note]);
  const vh = h / 3;
  d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max, entities: [line(0, 0, w, 0), line(w, 0, w, h)],
    viewports: [{ type: 'VIEWPORT', layer: '0', status: 2, viewportId: 2, statusBitFlags: 0, viewportCenter: { x: w / 2, y: h / 2 }, width: w / 2, height: vh, displayCenter: { x: 0, y: 0 }, viewHeight: (50 * vh * u) / 25.4 }] }];
  if (setup) setCurrentPageSetup(d, 'P', layoutDefault({ units: setup }));
  return d;
}
/** Dört yolun verdiği ölçekler */
function scales(d) {
  const L = d.layouts[0], vp = L.viewports[0], out = {};
  out.alan = contextFor(d, { layout: L, index: 0 }).scales[0];
  const pre = runPrecheck({ doc: d, project: { list: [], meta: {} }, profile: 'edas' });
  out.onDenetim = pre.items.filter((f) => f.code === 'PRE.SCALE').map((f) => f.message);
  setHost({ app: { inLayout: true, layoutIndex: 0 }, editor: { on() {}, run() {} }, renderer: { layout: { L, name: 'P' } }, modelDoc: d, unitMm: () => 25.4 });
  out.ozellik = defsFor('VIEWPORT', vp).find((p) => p.key === 'vpscale').get(vp);
  let view = null;
  drawMaxView({ doc: d, maxView: { vp, rot: 0, L }, view: {}, drawTo: (c, w, h, v, o) => { view = o.annoView; } }, { save() {}, restore() {} }, 100, 100);
  out.ekranYazisi = !!view([...d.items.values()][0]); // yalnız 1:50'yi destekleyen yazı pencerede görünür
  return out;
}

const CASES = [
  ['güncellenmemiş sınırlı mm paftası', () => sheet(420, 297, 1), 1],
  ['gerçek inç paftası', () => sheet(11, 8.5, 25.4), 25.4],
  ['kayıtlı inç ayarlı pafta', () => sheet(11, 8.5, 25.4, { setup: 'in' }), 25.4],
  ['kayıtlı mm ayarlı, güncellenmemiş sınır', () => sheet(420, 297, 1, { setup: 'mm' }), 1],
  ['sınırları doğru mm paftası', () => sheet(420, 297, 1, { max: { x: 420, y: 297 } }), 1],
];
for (const [name, mk, unit] of CASES) test(`${name}: ölçek yazıları yayınlanan sayfayla aynı`, () => {
  const d = mk(), s = scales(d);
  assert.equal(d.layouts[0]._doc, undefined, 'açılmamış pafta ölçek sorulunca açılmış sayılmaz');
  near(s.alan, 50, 'alan'); assert.deepEqual(s.onDenetim, []); assert.equal(s.ozellik, '1:50'); assert.equal(s.ekranYazisi, true);
  assert.equal(layoutPageUnitMm(d, 'P'), unit);
  assert.equal(layoutPage(d, d.layouts[0]).opts.unitMm, unit);
  assert.equal(layoutPageUnitMm(d, 'P'), unit, 'açılmış pafta (_doc)'); assert.ok(d.layouts[0]._doc);
});
