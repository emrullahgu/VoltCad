// r5/plot + r6/pafta + r5/senaryo-cizim: pafta penceresinin tek motoru (src/layout) çizdirme, DXF ve MSPACE ile birlikte sınanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { CadDocument } from '../src/document.js';
import { lib } from './fixtures/u2-10a.mjs';
import { Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
import { plotPage } from '../src/pdf.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { vpView, vpClipRings } from '../src/plot/vpview.js';
import { vpScaleN } from '../src/layout/vp.js';
import { makeViewport, applyScale } from '../src/ext/paper.js';
import { viewportGen } from '../src/layout/vpdraw.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const VP = (x, over) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x, y: 100, z: 0 }, width: 80, height: 80, viewHeight: 8000, displayCenter: { x: 0, y: 0 }, targetPoint: { x: 0, y: 0, z: 0 }, status: 2, ...over });
const pdf = async (d) => { const P = layoutPage(d, d.layouts[0]), g = await plotPage(P.doc, { ...P.opts, keepContent: true }); return g.content; };

test('kırpma + kapalı + dönük pencere: PDF ve DXF gidiş-dönüşünden sonraki PDF aynı görünümü çizer', async () => {
  const d = new CadDocument(); d.units = 4;
  d.addEntities('m', [line(-3000, 0, 3000, 0)]);
  const ring = { type: 'LWPOLYLINE', uid: 'sinir', layer: '0', flag: 1, vertices: [[60, 60], [140, 60], [100, 140]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [ring], viewports: [VP(100, { clipUid: 'sinir', twistAngle: 30 }), VP(200, { off: true }), VP(300)] }];
  d.paperDoc(d.layouts[0]);
  const check = async (doc) => {
    const s = await pdf(doc);
    assert.equal((s.match(/h W\* n/g) || []).length, 1, 'kırpma'); assert.equal((s.match(/ re W n/g) || []).length, 3, 'kâğıt + iki açık pencere');
    const cm = /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) [-\d.]+ [-\d.]+ cm/.exec(s).slice(1).map(Number);
    near(cm[0], Math.cos(Math.PI / 6), 1e-6); near(cm[1], Math.sin(Math.PI / 6), 1e-6);
  };
  await check(d);
  const q = new CadDocument(); q.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', new TextEncoder().encode(writeDxf2004(d)).buffer), 'a.dxf');
  const v = q.layouts[0].viewports;
  assert.equal(v.length, 3); near(v[0].twistAngle, 30); assert.deepEqual(v.map((x) => vpView(x).off), [false, true, false]);
  assert.equal(vpClipRings(v[0], q.paperDoc(q.layouts[0])).length, 1);
  await check(q);
  v[0].clipUid = null; // VPCLIP Sil: dosyadaki eski 340 bağı geri gelmez
  assert.equal(vpClipRings(v[0], q.paperDoc(q.layouts[0])), null);
});

test('inç kâğıtlı pafta: yeni pencere, ölçek komutu ve çizdirme aynı 1:N ölçeğini kullanır', async () => {
  const c = cizim(), { doc, app } = c; doc.units = 1; // inç
  doc.addEntities('m', [line(0, 0, 480, 0)]);
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 17, y: 11 }, entities: [], viewports: [] }];
  app.setLayout(0); c.go('MV', '1,1', '16,10');
  const vp = doc.layouts[0].viewports[0]; near(vp.viewHeight / vp.height, 50); // 480 / 15 = 32 → standart 1:50
  assert.match(c.msg, /1:50/);
  assert.ok(applyScale(vp, 48)); near(vp.viewHeight / vp.height, 48);
  const xs = [...(await pdf(doc)).matchAll(/([\d.]+) ([\d.]+) m ([\d.]+) \2 l S/g)].map((m) => +m[3] - +m[1]);
  assert.ok(xs.some((w) => Math.abs(w - 720) < 0.01), `480 inç 1:48'de 10 inç = 720 pt: ${xs}`);
  // mm modelli çizimde inç kâğıt (sayfa ayarı): 1:50 → 1 kâğıt inçine 1270 mm
  const M = new CadDocument(); M.units = 4; near(vpScaleN(makeViewport([0, 0, 10, 10], M, 1 / 25.4, [50]), 1 / 25.4), 50);
});

test('ekran çizimi dilimlidir: pencere içeriği ara verince belgenin katmanları yerindedir, kırpma bütün halkaları kullanır', () => {
  const d = new CadDocument(); d.addEntities('m', [line(0, 0, 10, 10)]);
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [VP(100, { frozenLayers: ['0'] })] }];
  const L = d.layouts[0], calls = [], ctx = new Proxy({}, { get: (o, k) => (...a) => { calls.push([k, ...a]); }, set: () => true });
  const r = { doc: d, layout: { L, name: 'P1', paperDoc: d.paperDoc(L), viewports: L.viewports }, drawTo() { assert.fail('bölünemez çizim'); }, *drawGen() { let dl = yield; calls.push('a'); dl = yield; calls.push('b'); void dl; } };
  const layers = d.layers, g = viewportGen(r, ctx, 800, 600, { cx: 100, cy: 100, s: 1 }, L.viewports[0], true, {});
  g.next(); let n = 0; while (!g.next(0).done) { n++; assert.equal(d.layers, layers); }
  assert.ok(n >= 2); assert.ok(calls.includes('a') && calls.includes('b'));
});

test('MSPACE: son girilen pencere yeniden açılır; pencere başka yoldan değişirse görünüm uyar ve çıkışta fazladan adım yazılmaz', () => {
  const c = cizim(); c.go('REC', '0,0', '6000,4000', 'LO', 'N', 'P', 'MV', '20,20', '120,100', 'MV', '150,20', '250,100');
  const [ilk, , son] = c.doc.layouts[0].viewports, r = c.app.renderer;
  c.go('MS'); assert.equal(c.app.mspace, son);
  c.app.enterMspace(ilk); c.go('PS', 'MS'); assert.equal(c.app.mspace, ilk);
  assert.ok(applyScale(ilk, 100)); r.paperView(); near(ilk.viewHeight / ilk.height, 100);
  c.go('PS'); const pd = c.ed.doc, n = pd.undoStack.length;
  c.go('U'); near(ilk.viewHeight / ilk.height, 20); assert.equal(pd.undoStack.length, n - 1);
  c.go('MS', 'PS'); assert.equal(pd.undoStack.length, n - 1);
});
