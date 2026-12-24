// r5-plot: pafta pencereleri çizdirmede — hedef noktası, burulma, dikdörtgen olmayan kırpma, kapalı pencere, sınır çizgisi; PDF ayrıştırılarak ölçülür.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { plotPdf } from '../src/pdf.js';
import { vpToPaper, vpDisplayCenter, vpModelCenter } from '../src/plot/vpview.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { readPdf, streams, drawn, checkXref, len } from './fixtures/pdfread.mjs';
import { FX, openDxf, openBuf, full, recsOf, typ, g, audit } from './fixtures/u2-10a.mjs';

const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const LAY = (name, o = {}) => [name, { name, color: '#ffffff', off: false, frozen: false, locked: false, lt: 'CONTINUOUS', ...o }];
function sheet(vp, ents = [], paper = []) {
  const d = new CadDocument(); d.units = 4;
  d.layers.set(...LAY('PENCERE', { color: '#ff0000' })); d.layers.set(...LAY('Defpoints'));
  for (const e of ents) d._insert(e);
  d.layouts = [{ name: 'P1', tab: 1, entities: paper, viewports: [{ type: 'VIEWPORT', layer: 'Defpoints', status: 2, viewportId: 2, statusBitFlags: 0, ...vp }] }];
  d.reindex();
  return d;
}
const plot = async (d, o = {}) => {
  const L = d.layouts[0], r = await plotPdf(d.paperDoc(L), { window: [0, 0, 420, 297], paper: 'A3', landscape: true, scaleN: 1, unitMm: 1, margin: 0, noFrame: true, lineMm: 0.25, useLw: true, title: null, layout: { viewports: L.viewports, modelDoc: d }, ...o });
  assert.equal(checkXref(r.bytes), null);
  return { pdf: await readPdf(r.bytes), ops: drawn(streams(r.bytes)[0]) };
};
const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const VP = { viewportCenter: { x: 200, y: 150 }, width: 200, height: 100, displayCenter: { x: 0, y: 0 }, viewHeight: 5000 }; // 1:50

test('Pencere hedefi (17) konuma eklenir; 5 m çizgi 1:50\'de 100 mm', async () => {
  const d = sheet({ ...VP, displayCenter: { x: 100, y: 0 }, targetPoint: { x: 10000, y: 20000, z: 0 } }, [line(10100, 20000, 15100, 20000)]);
  const { ops } = await plot(d), l = ops.find((o) => o.op === 'S').pts[0];
  near(len(l), 100, 0.01); near(l[0][0], 200); near(l[0][1], 150);
});

test('Burulma (51): çizgi, yazı ve kırpma birlikte döner; ölçek değişmez; katlanan nesneler atlanmaz', async () => {
  const tw = 30, d = sheet({ ...VP, twistAngle: tw, targetPoint: { x: 1000, y: 500, z: 0 }, displayCenter: { x: 0, y: 0 } },
    [line(1000, 500, 5000, 500), { type: 'TEXT', layer: '0', startPoint: { x: 1000, y: 500 }, endPoint: { x: 0, y: 0 }, text: 'DONUK', textHeight: 250, rotation: 0 },
      line(1000 + 4900 * Math.cos(-0.5236), 500 + 4900 * Math.sin(-0.5236), 1000 + 4950 * Math.cos(-0.5236), 500 + 4950 * Math.sin(-0.5236))]); // yalnız burulmuş görünüşte pencerenin sağ ucunda
  const { ops, pdf } = await plot(d), S = ops.filter((o) => o.op === 'S');
  const l = S[0].pts[0];
  near(len(l), 80, 0.01); near(l[0][0], 200); near(l[0][1], 150); near((Math.atan2(l[1][1] - l[0][1], l[1][0] - l[0][0]) * 180) / Math.PI, 30, 0.01);
  const T = pdf.pages[0].items.find((x) => x.str === 'DONUK');
  near(T.a, 30, 0.1); near(T.x, 200, 0.05); near(T.y, 150, 0.05);
  assert.equal(S.length, 2); near(S[1].pts[0][0][0], 298, 0.1); near(S[1].pts[0][0][1], 150, 0.1);
  const p = vpToPaper(d.layouts[0].viewports[0], 5000, 500); near(p[0], l[1][0]); near(p[1], l[1][1]);
  // diyalogdaki model merkezi ↔ görüntü merkezi
  const v = d.layouts[0].viewports[0]; v.displayCenter = vpDisplayCenter(v, 1234, -56);
  const m = vpModelCenter(v); near(m[0], 1234, 1e-6); near(m[1], -56, 1e-6);
});

test('Dikdörtgen olmayan pencere (340): sınır nesnesiyle kırpılır; kapalı pencere (0x20000) çizilmez', async () => {
  const circ = { type: 'CIRCLE', layer: 'Defpoints', handle: 'AB', center: { x: 200, y: 150, z: 0 }, radius: 50 };
  const d = sheet({ ...VP, width: 100, statusBitFlags: 0x10000, clippingBoundaryId: '00AB' }, [line(-100, 0, 100, 0)], [circ]);
  const { ops } = await plot(d), c = ops.find((o) => o.op === 'S').clip.at(-1)[0];
  for (const q of c) near(Math.hypot(q[0] - 200, q[1] - 150), 50, 0.1);
  assert.ok(c.length > 20);
  d.layouts[0].viewports[0].statusBitFlags = 0x20000;
  assert.equal((await plot(d)).ops.filter((o) => o.op === 'S').length, 0);
});

test('Pencere sınırı kendi katmanında çizdirilir; Defpoints / yazdırılmayan katmanda çizdirilmez', async () => {
  const d = sheet({ ...VP, layer: 'PENCERE', colorIndex: 256, lineweight: 50 }, [line(0, 0, 100, 0)]);
  const { ops } = await plot(d, { ocg: true });
  const b = ops.filter((o) => o.op === 'S').at(-1);
  assert.equal(b.stroke, '1 0 0'); near(b.w, 0.5, 0.001);
  assert.deepEqual([Math.min(...b.pts[0].map((p) => p[0])), Math.max(...b.pts[0].map((p) => p[0])), Math.min(...b.pts[0].map((p) => p[1])), Math.max(...b.pts[0].map((p) => p[1]))].map(Math.round), [100, 300, 100, 200]);
  d.layers.get('PENCERE').plot = false;
  assert.equal((await plot(d)).ops.filter((o) => o.op === 'S').length, 1);
});

test('Burulma ve kırpma sınırı DXF ve DWG okumada gelir, tam yazımda korunur', () => {
  const R = recsOf(FX.txt), vp = R.filter((r) => typ(r) === 'VIEWPORT' && +g(r, 69) > 1)[0], ln = R.find((r) => typ(r) === 'LINE' && r.some((p) => p[0] === 67));
  const h = 'EF0', ci = [[0, 'CIRCLE'], [5, h], [330, g(ln, 330)], [100, 'AcDbEntity'], [67, '1'], [8, '0'], [100, 'AcDbCircle'], [10, '100'], [20, '100'], [30, '0'], [40, '40']];
  R.splice(R.indexOf(ln), 0, ci);
  vp.find((p) => p[0] === 51)[1] = '330.0';
  const i90 = vp.findIndex((p) => p[0] === 90); vp[i90][1] = String(32864 | 0x10000); vp.splice(i90 + 1, 0, [340, h]);
  const txt = R.flat().map(([c, v]) => `${c}\r\n${v}`).join('\r\n') + '\r\n';
  const chk = (d, w) => { const v = d.layouts[0].viewports[0]; near(v.twistAngle, 330, 1e-6, w); assert.equal(String(v.clippingBoundaryId).toUpperCase(), h, w); assert.ok(v.statusBitFlags & 0x10000, w); };
  const d = openDxf(txt); chk(d, 'dxf');
  const out = full(d); audit(out); chk(openDxf(out), 'dxf yeniden');
  const dw = openBuf(Buffer.from(dxfToDwgR2000(full(d, { dwg: true })).bytes), 'k.dwg');
  near(dw.layouts[0].viewports[0].twistAngle, 330, 1e-6, 'dwg');
  assert.ok(dw.layouts[0].viewports[0].clippingBoundaryId, 'dwg sınır');
  const re = openDxf(full(dw)); near(re.layouts[0].viewports[0].twistAngle, 330, 1e-6); assert.ok(re.layouts[0].viewports[0].clippingBoundaryId, 'dwg → dxf sınır');
});

test('Pencerede dondurulan katman yalnız o pencerede çizdirilmez; katman kalınlığı ve rengi pencereye özgü', async () => {
  const d = sheet({ ...VP, viewportCenter: { x: 100, y: 150 }, width: 100, frozenLayers: ['K1'] }, [line(-1000, 0, 1000, 0, { layer: 'K1' }), line(-1000, 500, 1000, 500, { layer: 'K2' })]);
  d.layers.set(...LAY('K1')); d.layers.set(...LAY('K2'));
  d.layouts[0].viewports.push({ type: 'VIEWPORT', layer: 'Defpoints', status: 3, viewportId: 3, statusBitFlags: 0, ...VP, viewportCenter: { x: 300, y: 150 }, width: 100, layerOvr: { K2: { color: '#00ff00', aci: 3, lw: 70 } } });
  const S = (await plot(d)).ops.filter((o) => o.op === 'S'), left = S.filter((o) => o.pts[0][0][0] < 200), right = S.filter((o) => o.pts[0][0][0] > 200);
  assert.equal(left.length, 1); near(left[0].pts[0][0][1], 160); near(left[0].w, 0.25, 0.001);
  assert.equal(right.length, 2); near(right[1].w, 0.7, 0.001); assert.equal(right[1].stroke, '0 1 0');
});
