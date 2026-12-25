// r5-plot ikinci inceleme: özellik birleşimleri — nokta deseni + kalın polyline, boş sayfa, çizgi tipi yazıları, saydam kalın çizgi, LTSCALE paftada, kopyalanan pafta, inç kâğıt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { plotPdf, plotPage, plotPdfMulti } from '../src/pdf.js';
import { pageToSvg } from '../src/plot/svg.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { setCurrentPageSetup, defaultPageSetup, layoutDefault, layoutUnitMm } from '../src/plot/pagesetup.js';
import { publishJob, jobChars } from '../src/plot/publish.js';
import { vpClipRings } from '../src/plot/vpview.js';
import { importDefs } from '../src/content.js';
import { SYSVARS } from '../src/sysvars.js';
import { contextFor } from '../src/fields.js';
import { readPdf, streams, drawn, checkXref } from './fixtures/pdfread.mjs';
import { openDxf, full } from './fixtures/u2-10a.mjs';

const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const wide = (o = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 0, constantWidth: 3, vertices: [{ x: 60, y: 10 }, { x: 100, y: 10 }], ...o });
const square = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }];
const dots = { type: 'HATCH', layer: '0', patternName: 'DOTS', solidFill: 0, hatchStyle: 0, boundaryPaths: [{ type: 2, flag: 3, isClosed: true, hasBulge: false, vertices: square }], definitionLines: [{ angle: 0, base: { x: 0, y: 0 }, offset: { x: 1, y: 2 }, dashLengths: [0, -2] }] };
const mk = (...e) => { const d = new CadDocument(); d.units = 4; d.addEntities('t', e); return d; };
const O = { window: [0, 0, 297, 210], paper: 'A4', landscape: true, scaleN: 1, unitMm: 1, margin: 0, noFrame: true, lineMm: 0.25, useLw: true, title: null };
const VP = { type: 'VIEWPORT', layer: '0', status: 2, viewportId: 2, statusBitFlags: 0, viewportCenter: { x: 100, y: 100 }, width: 80, height: 80, displayCenter: { x: 0, y: 0 }, viewHeight: 80 };
const content = async (d, o) => streams((await plotPdf(d, { ...O, ...o })).bytes)[0];

test('Nokta deseni, düz uçlu kalın polyline\'dan sonra da yuvarlak uçla basılır (sıfır boylu çizgi düz uçta görünmez)', async () => {
  const c = await content(mk(wide(), dots));
  const cap = [...c.slice(0, c.indexOf('W* n')).matchAll(/^(\d) J$|^(\d) J 1 j$/gm)].at(-1);
  assert.equal(cap[1], '1');
  assert.match(c, /^0 J$/m, 'polyline düz uçlu kalır');
});

test('Saydam kalın polyline bir kez basılır (üst üste binip koyulaşmaz)', async () => {
  const c = await content(mk(wide({ transparency: 0x02000080 })), { transparency: true }), ops = drawn(c);
  assert.equal(ops.length, 1); assert.equal(ops[0].op, 'S'); near(ops[0].w, 3, 0.001); assert.equal(ops[0].gs, '/GA50');
});

test('Nesnesi olmayan model ve pafta (alan Tümü) yayını durdurmaz: boş sayfa çıkar', async () => {
  const d = new CadDocument(); d.units = 4; d.layouts = [{ name: 'P', tab: 1, entities: [], viewports: [] }];
  setCurrentPageSetup(d, null, defaultPageSetup()); setCurrentPageSetup(d, 'P', layoutDefault({ area: 'extents', paper: 'A4', landscape: false }));
  const sh = (layout) => ({ sheet: { id: 'x', src: 'current', layout, label: 'x', include: true, setup: {} }, doc: d });
  const b = await plotPdfMulti(publishJob([sh(null), sh('P')], {}).pages);
  assert.equal(checkXref(b), null);
  const p = (await readPdf(b)).pages; assert.equal(p.length, 2); near(p[0].w, 420); near(p[1].w, 210); near(p[1].h, 297);
});

test('Çizgi tipine gömülü Kiril yazı için de yazı tipi istenir; çizilmeyen katmandaki sayılmaz', async () => {
  const d = mk(line(0, 50, 200, 50, { layer: 'BORU' }));
  d.ltypes.set('GAZ', { name: 'GAZ', pattern: [10, -8], total: 18, elems: [{ len: 10, flag: 0 }, { len: -8, flag: 2, text: 'ГАЗ', s: 2.5, r: 0, x: -7, y: -1 }] });
  d.layers.get('BORU').lt = 'GAZ';
  assert.deepEqual([...jobChars([{ doc: d, opts: O }])].sort(), [...'ГАЗ'].sort());
  assert.equal(jobChars([{ doc: d, opts: O }]).drawn.size, 0);
  assert.match(pageToSvg(await plotPage(d, O)), />ГАЗ</);
  let miss = ''; const r = await plotPdf(d, { ...O, onMissing: (m) => { miss = m; } });
  assert.equal(miss, '', 'sistem yazı tipi yoksa Liberation gömülür'); assert.ok((await readPdf(r.bytes)).pages[0].text.includes('ГАЗ'));
  assert.equal(jobChars([{ doc: d, opts: { ...O, skipLayer: (l) => l === 'BORU' } }]).size, 0);
});

test('LTSCALE / PSLTSCALE pafta açıkken de çizimin değeridir: model, açılmış paftalar ve PDF aynı değeri kullanır', async () => {
  const d = mk(line(-40, 0, 40, 0)); d.ltypes.set('K', { name: 'K', pattern: [4, -2], total: 6 });
  d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 297, y: 210 }, entities: [line(0, 10, 100, 10, { lineType: 'K' })], viewports: [] }];
  const pd = d.paperDoc(d.layouts[0]); d.layers.get('0').lt = 'K';
  SYSVARS.set('LTSCALE', 3, { ctx: { doc: pd } }); SYSVARS.set('PSLTSCALE', 0, { ctx: { doc: pd } });
  assert.deepEqual([d.ltscale, d.psltscale, pd.ltscale], [3, 0, 3]);
  SYSVARS.set('LTSCALE', 2, { ctx: { doc: d } }); assert.equal(pd.ltscale, 2);
  d.ltscale = 5; // pafta kopyası eski kalsa da
  const c = await content(pd, { layout: { viewports: [], modelDoc: d } }), m = /\[([\d.]+) ([\d.]+)\] 0 d/.exec(c);
  near((+m[1] * 25.4) / 72, 20, 0.01); near((+m[2] * 25.4) / 72, 10, 0.01);
});

test('Başka çizimden alınan pafta: kırpma sınırı kopyadaki nesnedir, aynı tutamaçlı yabancı nesneye bağlanmaz', () => {
  const src = () => { const s = mk(); s.layouts = [{ name: 'P', tab: 1, entities: [{ type: 'CIRCLE', layer: '0', handle: 'AB', center: { x: 100, y: 100, z: 0 }, radius: 40 }], viewports: [{ ...VP, handle: 'AC', statusBitFlags: 0x10000, clippingBoundaryId: '0AB' }] }]; setCurrentPageSetup(s, 'P', layoutDefault({ paper: 'A1' })); return s; };
  const d = mk(line(0, 0, 9, 9, { handle: 'AB' })); importDefs(d, src(), 'layouts', ['P']);
  assert.equal(d._pageSetups.current.P.paper, 'A1', 'sayfa ayarı da gelir');
  const L = d.layouts[0]; assert.ok(vpClipRings(L.viewports[0], d.paperDoc(L)));
  const r = openDxf(full(d)), v = r.layouts[0].viewports[0], own = r.layouts[0].entities.find((e) => e.type === 'CIRCLE');
  assert.equal(String(v.clippingBoundaryId).toUpperCase(), String(own.handle).toUpperCase());
  const s = src(); s.layouts[0].viewports[0].clippingBoundaryId = 'FFF'; // sınırı kayıp
  const e = mk(line(0, 0, 9, 9, { handle: 'FFF' })); importDefs(e, s, 'layouts', ['P']);
  assert.equal(e.layouts[0].viewports[0].clippingBoundaryId, undefined); assert.equal(e.layouts[0].viewports[0].statusBitFlags & 0x10000, 0);
});

test('İnç kâğıtlı pafta: 6 inç pencere 288 inç gösterir → 1:48 (alan ölçeği) ve 48 inç çizgi kâğıtta 1 inç', async () => {
  const d = mk(line(0, 0, 48, 0)); d.units = 1;
  d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 11, y: 8.5 }, entities: [], viewports: [{ ...VP, layer: 'Defpoints', viewportCenter: { x: 5, y: 4 }, width: 8, height: 6, viewHeight: 288 }] }];
  d._ensureLayer('Defpoints');
  assert.equal(layoutUnitMm(d, 'P'), 25.4);
  assert.deepEqual(contextFor(d, { layout: d.layouts[0], index: 0 }).scales, [48]);
  const P = layoutPage(d, d.layouts[0]), l = drawn(streams((await plotPdf(P.doc, P.opts)).bytes)[0]).find((o) => o.op === 'S').pts[0];
  near(l[1][0] - l[0][0], 25.4, 0.01);
  setCurrentPageSetup(d, 'P', layoutDefault({ units: 'mm' })); assert.equal(layoutUnitMm(d, 'P'), 1);
});
